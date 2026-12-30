import path from "node:path";
import { children, folderOf, hasTable, list, message, metadata, parse, read, Reader, records, stat, str, textOf, type Row } from "./reader";

const hosts = ["Code", "Code - Insiders", "VSCodium"];
const dataFile = (file: string) => /\.jsonl?$/i.test(file);

// VS Code compacts its edit log periodically. Replay the final state so removed
// requests and earlier streaming revisions never reappear.
export function replayChanges(changes: Row[]) {
  let state: Row | undefined;
  for (const change of changes) {
    if (change.kind === 0) {
      state = change.v;
      continue;
    }
    const keys = change.k;
    if (!state || !Array.isArray(keys) || !keys.length || keys.some((k) =>
      typeof k === "string" ? ["__proto__", "constructor", "prototype"].includes(k) : !Number.isSafeInteger(k) || k < 0)) {
      throw new Error("Invalid edit");
    }
    let current: Row = state;
    for (const k of keys.slice(0, -1)) {
      if (!Object.hasOwn(current, k)) throw new Error("Missing edit target");
      current = current[k];
    }
    const key = keys.at(-1);
    if (Array.isArray(current) && (!Number.isInteger(key) || key > current.length)) throw new Error("Invalid index");
    const parent: Row = current;
    switch (change.kind) {
      case 1: parent[key] = change.v; break;
      case 2: {
        const before = list(parent[key]);
        const offset = change.i ?? before.length;
        if (!Number.isInteger(offset) || offset < 0 || offset > before.length) throw new Error("Missing edits");
        parent[key] = before.slice(0, offset).concat(list(change.v));
        break;
      }
      case 3: delete parent[key]; break;
      default: throw new Error("Unknown edit");
    }
  }
  if (!state) throw new Error("Empty session");
  return state;
}

async function copilotFile(reader: Reader, file: string, folder?: string) {
  const data = await read(file);
  const rows = file.endsWith(".jsonl") ? records(data) : [];
  const key = path.basename(file) === "events.jsonl" ? path.basename(path.dirname(file)) : path.parse(file).name;
  if (rows[0]?.type) {
    const session = rows.find((r) => r.type === "session.start")?.data ?? {};
    if (session.parentSessionId || session.context?.parentSessionId) return;
    const turns = rows.flatMap((row) => {
      if (row.agentId || row.data?.parentToolCallId) return [];
      const role = row.type === "user.message" ? "user" : row.type === "assistant.message" ? "assistant" : null;
      return message(role, row.data?.content, row.timestamp, row.data?.model);
    });
    const title = rows.findLast((r) => r.type === "session.title_changed")?.data?.title;
    await reader.add(session.sessionId || key, session.context?.cwd || folder, turns, title || session.title, session.startTime);
    return;
  }
  const doc: Row = rows.length ? replayChanges(rows) : JSON.parse(data);
  const turns = list(doc.requests).flatMap((r) => {
    if (!r || r.isHidden || r.isCanceled && !r.message) return [];
    const response = typeof r.response === "string" ? r.response : list(r.response)
      .filter((p) => p && (!p.kind || p.kind === "markdownContent"))
      .map((p) => typeof p === "string" ? p : str(p.value ?? p.content?.value)).join("");
    return [...message("user", r.message?.text ?? r.message, r.timestamp),
      ...message("assistant", response, r.responseTimestamp ?? r.timestamp, r.modelId)];
  });
  await reader.add(doc.sessionId || key, folder || doc.workingDirectory, turns, doc.customTitle, doc.creationDate);
}

async function copilotDir(reader: Reader, dir: string, folder?: string) {
  for (const file of (await children(dir, true)).reverse()) {
    if (dataFile(file)) await reader.attempt(() => copilotFile(reader, file, folder));
  }
}

export async function copilot(reader: Reader) {
  for (const dir of await children(path.join(reader.roots.home, ".copilot", "session-state"))) {
    const events = path.join(dir, "events.jsonl");
    if (await stat(events)) await reader.attempt(() => copilotFile(reader, events));
  }
  for (const host of hosts) {
    const root = path.join(reader.roots.config, host, "User");
    for (const user of [root, ...await children(path.join(root, "profiles"))]) {
      await copilotDir(reader, path.join(user, "globalStorage", "emptyWindowChatSessions"));
      for (const dir of await children(path.join(user, "workspaceStorage"))) {
        await reader.attempt(async () => {
          const info = await metadata(path.join(dir, "workspace.json"));
          const folder = folderOf(info.folder) || path.dirname(folderOf(info.workspace) || ".");
          await copilotDir(reader, path.join(dir, "chatSessions"), folderOf(folder));
          await copilotDir(reader, path.join(dir, "GitHub.copilot-chat", "transcripts"), folderOf(folder));
        });
      }
    }
  }
}

const cursorFolder = (row: Row) => {
  const uri = row.workspaceIdentifier?.uri;
  return folderOf(uri?.fsPath || uri?.external || uri) || folderOf(row.workspaceProjectDir);
};

export async function cursor(reader: Reader) {
  const user = path.join(reader.roots.config, "Cursor", "User");
  const projects = new Map<string, string>();
  const headers = new Map<string, Row>();
  const excluded = new Set<string>();
  let workspaceHeadersComplete = true;
  const hidden = (row?: Row) => row?.isArchived || row?.isDraft || row?.isDeleted || row?.parentComposerId || row?.isBestOfNSubcomposer;
  for (const dir of await children(path.join(user, "workspaceStorage"))) {
    await reader.attempt(async () => {
      const folder = folderOf((await metadata(path.join(dir, "workspace.json"))).folder);
      if (folder) projects.set(folder.replace(/[^a-z0-9]+/gi, "-").replace(/^-/, "").toLowerCase(), folder);
    });
    const ok = await reader.database(path.join(dir, "state.vscdb"), async (db) => {
      if (!hasTable(db, "ItemTable")) return;
      const item = db.prepare("SELECT value FROM ItemTable WHERE key='composer.composerData'").get();
      if (!item?.value) return;
      const workspace = await metadata(path.join(dir, "workspace.json"));
      for (const header of list(parse(item.value).allComposers)) headers.set(header.composerId, { ...header, folder: workspace.folder });
    });
    if (!ok) workspaceHeadersComplete = false;
  }
  const globalReady = await reader.database(path.join(user, "globalStorage", "state.vscdb"), async (db) => {
    if (!hasTable(db, "cursorDiskKV")) throw new Error("Unknown Cursor store");
    if (hasTable(db, "ItemTable")) {
      const row = db.prepare("SELECT value FROM ItemTable WHERE key='composer.composerHeaders'").get();
      if (row?.value) for (const h of list(parse(row.value).allComposers)) headers.set(h.composerId, h);
    }
    const byKey = db.prepare("SELECT value FROM cursorDiskKV WHERE key=?");
    const byPrefix = db.prepare("SELECT value FROM cursorDiskKV WHERE key >= ? AND key < ? AND value IS NOT NULL ORDER BY rowid");
    const composers = db.prepare("SELECT key, value FROM cursorDiskKV WHERE key GLOB 'composerData:*'");
    for (const row of composers.iterate()) {
      // The IDE record is authoritative, even when it is a tombstone or
      // malformed. A CLI transcript cannot establish whether it was hidden.
      const id = str(row.key).slice("composerData:".length);
      excluded.add(id);
      if (row.value == null) continue;
      await reader.attempt(async () => {
        const h = headers.get(id);
        const meta = parse(row.value);
        if (hidden(h) || hidden(meta)) return;
        if ((headers.size || !workspaceHeadersComplete) && !h) return;
        let folder = folderOf(h?.folder) || cursorFolder(h ?? meta);
        const turns = [];
        const prefix = `bubbleId:${id}:`;
        const order = list(meta.fullConversationHeadersOnly);
        function* orderedBubbles() {
          for (const b of order) yield byKey.get(prefix + b.bubbleId);
        }
        const bubbles = order.length ? orderedBubbles() :
          byPrefix.iterate(prefix, `bubbleId:${id};`);
        for (const bubble of bubbles) {
          if (!bubble?.value) continue;
          const b = parse(bubble.value);
          if (b.isDeleted || b.isHidden || b.isAgenticBackgroundComposer) continue;
          folder ||= cursorFolder(b);
          turns.push(...message(b.type === 1 ? "user" : b.type === 2 ? "assistant" : null,
            b.text || b.rawText, b.createdAt || b.timestamp, b.modelInfo?.modelName));
        }
        await reader.add(id, folder, turns, h?.name || meta.name, meta.createdAt || h?.createdAt);
      });
    }
  });
  // Do not resurrect an archived or deleted composer from a stale transcript.
  if (!globalReady || !workspaceHeadersComplete) return;
  // CLI-only installs have no IDE workspace index. Their per-chat sidecar
  // records the real project path, even if the encoded folder name is ambiguous.
  const cli = path.join(reader.roots.home, ".cursor");
  const directories = new Map<string, string>();
  for (const workspace of await children(path.join(cli, "chats"))) {
    await reader.attempt(async () => {
      for (const session of await children(workspace)) directories.set(path.basename(session), session);
    });
  }
  for (const project of await children(path.join(cli, "projects"))) {
    const root = path.join(project, "agent-transcripts");
    const folder = projects.get(path.basename(project).toLowerCase());
    for (const dir of [root, ...await children(root)]) {
      if (path.basename(dir) === "subagents") continue;
      for (const file of await children(dir, true)) {
        const key = path.parse(file).name;
        const header = headers.get(key);
        if (!file.endsWith(".jsonl") || excluded.has(key) || hidden(header)) continue;
        await reader.attempt(async () => {
          const session = directories.get(key);
          const sidecar = session && path.join(session, "meta.json");
          if (!header && (!sidecar || !(await stat(sidecar)))) return;
          const info = sidecar ? await metadata(sidecar) : {};
          if (hidden(info)) return;
          const rows = records(await read(file));
          const turns = rows.flatMap((r) => {
            const content = textOf(r.message?.content);
            const body = r.role === "user" ? /<user_query>([\s\S]*?)<\/user_query>/.exec(content)?.[1]?.trim() || content : content;
            return message(r.role, body, r.timestamp, r.message?.model);
          });
          await reader.add(key, folderOf(info.cwd) || folder || folderOf(header?.folder) || cursorFolder(header ?? {}),
            turns, header?.name || info.name, info.createdAt || (await stat(file))?.mtimeMs);
        });
      }
    }
  }
}

export async function tasks(reader: Reader) {
  const extension = reader.source === "roo" ? "rooveterinaryinc.roo-cline" :
    reader.source === "kilo" ? "kilocode.kilo-code" : "saoudrizwan.claude-dev";
  for (const host of [...hosts, "Cursor", "Windsurf"]) {
    const storage = path.join(reader.roots.config, host, "User", "globalStorage", extension);
    const history = new Map<string, Row>();
    await reader.attempt(async () => {
      const index = await metadata(path.join(storage, "state", "taskHistory.json"));
      for (const task of list(index)) history.set(str(task.id), task);
    });
    for (const dir of await children(path.join(storage, "tasks"))) {
      await reader.attempt(async () => {
        const id = path.basename(dir);
        const meta = history.get(id) || await metadata(path.join(dir, "history_item.json"));
        if (meta.parentTaskId || meta.isDeleted) return;
        const file = path.join(dir, "api_conversation_history.json");
        if (!(await stat(file))) return;
        const rows = list(JSON.parse(await read(file)));
        const turns = rows.flatMap((r) => {
          const raw = textOf(r.content);
          const text = r.role === "user" ? raw.replace(/<environment_details>[\s\S]*?<\/environment_details>/g, "").replace(/^\s*<task>([\s\S]*?)<\/task>\s*$/, "$1").trim() : raw;
          return message(r.role, text, r.ts || r.timestamp, r.model);
        });
        await reader.add(id, meta.cwd || meta.workspace, turns, meta.task || meta.title, meta.ts || Number(id));
      });
    }
  }
  if (reader.source !== "cline") return;
  for (const dir of await children(path.join(reader.roots.home, ".cline", "data", "sessions"))) {
    await reader.attempt(async () => {
      const id = path.basename(dir);
      const meta = await metadata(path.join(dir, id + ".json"));
      const doc = await metadata(path.join(dir, id + ".messages.json"));
      const turns = list(doc.messages ?? doc).filter((r) => !r.agentId || r.agentId === "lead")
        .flatMap((r) => message(r.role, r.content, r.timestamp, r.model));
      await reader.add(id, meta.cwd, turns, meta.title, meta.createdAt);
    });
  }
}
