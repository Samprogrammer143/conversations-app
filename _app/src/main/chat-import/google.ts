import path from "node:path";
import { children, folderOf, hasTable, list, message, metadata, parse, read, Reader, records, stat, str, type Row } from "./reader";

function request(content: string) {
  const body = /<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/.exec(content)?.[1] ?? content;
  return body.replace(/<(ADDITIONAL_METADATA|USER_SETTINGS_CHANGE)>[\s\S]*?<\/\1>/g, "").trim();
}

export async function antigravity(reader: Reader) {
  const base = path.join(reader.roots.home, ".gemini");
  for (const root of await children(base)) {
    if (!/^antigravity(?:[-.].*)?$/i.test(path.basename(root))) continue;
    const summaries = new Map<string, Row>();
    const hidden = new Set<string>();
    const folders = new Map<string, string>();
    const cacheReady = await reader.attempt(async () => {
      const data = await metadata(path.join(root, "cache", "conversation_metadata.json"));
      for (const [key, entry] of Object.entries<Row>(data.conversations ?? {})) {
        if (entry.summary) summaries.set(key, entry.summary);
      }
      const recent = await metadata(path.join(root, "cache", "last_conversations.json"));
      for (const [folder, id] of Object.entries(recent)) folders.set(str(id), folder);
    });
    const summaryReady = await reader.database(path.join(root, "conversation_summaries.db"), async (db) => {
      for (const row of db.prepare("SELECT conversation_id, title, workspace_uris FROM conversation_summaries").iterate()) {
        summaries.set(str(row.conversation_id), row);
      }
      const columns = db.prepare("PRAGMA table_info(conversation_summaries)").all().map((row) => row.name);
      for (const column of ["parent_conversation_id", "non_top_level", "archived"]) {
        if (!columns.includes(column)) continue;
        for (const row of db.prepare(`SELECT conversation_id FROM conversation_summaries WHERE ${column} NOT IN ('',0)`).iterate()) {
          hidden.add(str(row.conversation_id));
        }
      }
      if (hasTable(db, "conversations_fts")) {
        for (const row of db.prepare("SELECT DISTINCT conversation_id FROM conversations_fts WHERE archived=1").iterate()) hidden.add(str(row.conversation_id));
      }
    });

    if (!cacheReady || !summaryReady) continue;
    for (const dir of await children(path.join(root, "brain"))) {
      const id = path.basename(dir);
      const summary = summaries.get(id);
      if (hidden.has(id) || summary?.Archived || summary?.ParentConversationId) continue;
      await reader.attempt(async () => {
        const logs = path.join(dir, ".system_generated", "logs");
        const full = path.join(logs, "transcript_full.jsonl");
        const file = (await stat(full))?.size ? full : path.join(logs, "transcript.jsonl");
        if (!(await stat(file))) return;
        const uris = summary?.workspace_uris ? parse(summary.workspace_uris) : summary?.WorkspaceURIs;
        let folder = folderOf(uris?.[0]) || folders.get(id);
        const turns = [];
        for (const row of records(await read(file))) {
          if (row.source === "USER_EXPLICIT") {
            const content = str(row.content);
            const text = request(content);
            // Includes Pigeon's own agent jobs, summaries and Percy, even when the
            // original workspace was private. Exclude the entire session.
            if (/\[Pigeon app\]|^You are running inside Pigeon,/i.test(content) || /^You are running inside Pigeon,/i.test(text)) return;
            const meta = /<ADDITIONAL_METADATA>([\s\S]*?)<\/ADDITIONAL_METADATA>/.exec(content)?.[1];
            if (!folder && meta?.trim().startsWith("{")) folder = folderOf(JSON.parse(meta).cwd);
            turns.push(...message("user", text, row.created_at));
          } else if (row.source === "MODEL" && (!row.type || row.type === "PLANNER_RESPONSE")) {
            turns.push(...message("assistant", row.content, row.created_at, row.model));
          }
        }
        await reader.add(id, folder, turns, summary?.title || summary?.Summary);
      });
    }
  }
}

function replayGemini(data: string) {
  const [header, ...events] = records(data);
  const messages = new Map<string, Row>();
  let n = 0;
  const add = (row: Row) => messages.set(str(row.id) || `#${n++}`, row);
  list(header.messages).forEach(add);
  for (const event of events) {
    if (event.$set) {
      Object.assign(header, { summary: event.$set.summary ?? header.summary });
      list(event.$set.messages).forEach(add);
    } else if (event.$rewindTo) {
      const keys = [...messages.keys()];
      const start = keys.indexOf(event.$rewindTo);
      if (start < 0) throw new Error("Invalid rewind");
      for (const id of keys.slice(start)) messages.delete(id);
    } else if (event.type) add(event);
  }
  return { ...header, messages: [...messages.values()] } as Row;
}

export async function gemini(reader: Reader) {
  const root = path.join(reader.roots.home, ".gemini");
  const paths = new Map<string, string>();
  await reader.attempt(async () => {
    const config = await metadata(path.join(root, "projects.json"));
    for (const [folder, key] of Object.entries(config.projects ?? config)) paths.set(str(key), folder);
  });
  for (const dir of await children(path.join(root, "tmp"))) {
    const marker = path.join(dir, ".project_root");
    const folder = paths.get(path.basename(dir)) || ((await stat(marker)) && (await read(marker)).trim());
    for (const file of (await children(path.join(dir, "chats"), true)).reverse()) {
      if (!/^session.*\.jsonl?$/i.test(path.basename(file))) continue;
      await reader.attempt(async () => {
        const data = await read(file);
        const doc: Row = file.endsWith(".jsonl") ? replayGemini(data) : JSON.parse(data);
        if (doc.kind === "subagent" || doc.parentSessionId) return;
        const turns = list(doc.messages).flatMap((m) => {
          const role = ["gemini", "model"].includes(m.type) ? "assistant" : m.type;
          return message(role, m.displayContent || m.content, m.timestamp, m.model);
        });
        await reader.add(doc.sessionId || path.parse(file).name, folder || doc.cwd, turns, doc.summary || doc.title, doc.startTime);
      });
    }
  }
}
