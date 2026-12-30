import path from "node:path";
import { children, list, message, metadata, read, Reader, records, stat, str, textOf, type Message, type Row } from "./reader";

export async function pi(reader: Reader) {
  const base = path.join(reader.roots.home, ".pi", "agent", "sessions");
  for (const dir of [base, ...await children(base)]) {
    for (const file of await children(dir, true)) {
      if (!file.endsWith(".jsonl")) continue;
      await reader.attempt(async () => {
        const [header, ...events] = records(await read(file));
        if (header?.type !== "session") return;
        // Pi stores a tree. Follow the active leaf instead of mixing discarded branches.
        const parents = new Map(events.map((event) => [event.id, event]));
        let leaf = events.at(-1);
        let chain = events;
        if (leaf?.id && Object.hasOwn(leaf, "parentId")) {
          chain = [];
          while (leaf) {
            if (!parents.delete(leaf.id)) throw new Error("Invalid branch");
            chain.push(leaf);
            if (!leaf.parentId) break;
            leaf = parents.get(leaf.parentId);
            if (!leaf) throw new Error("Missing parent");
          }
          chain.reverse();
        }
        const turns = chain.filter((e) => e.type === "message").flatMap(({ message: m, timestamp }) =>
          message(m.role, m.content, timestamp || m.timestamp, m.model));
        const title = chain.findLast((e) => e.type === "session_info")?.name;
        await reader.add(header.id || path.parse(file).name, header.cwd, turns, title, header.timestamp);
      });
    }
  }
}

export async function continueChats(reader: Reader) {
  const root = path.join(reader.roots.home, ".continue", "sessions");
  const lookup = new Map<string, Row>();
  await reader.attempt(async () => {
    for (const row of list(await metadata(path.join(root, "sessions.json")))) lookup.set(row.sessionId, row);
  });
  for (const file of await children(root, true)) {
    if (!file.endsWith(".json") || path.basename(file) === "sessions.json") continue;
    await reader.attempt(async () => {
      const data = await metadata(file);
      const meta = lookup.get(data.sessionId);
      const turns = list(data.history).flatMap(({ message: m }) => message(m?.role, m?.content, m?.timestamp, m?.model));
      await reader.add(data.sessionId || path.parse(file).name, data.workspaceDirectory || meta?.workspaceDirectory, turns,
        data.title || meta?.title, meta?.dateCreated || (await stat(file))?.mtimeMs);
    });
  }
}

export async function kiro(reader: Reader) {
  const root = path.join(reader.roots.home, ".kiro", "sessions");
  for (const dir of await children(root)) {
    if (path.basename(dir) === "cli") {
      for (const file of await children(dir, true)) {
        if (!file.endsWith(".jsonl")) continue;
        await reader.attempt(async () => {
          const meta = await metadata(file.slice(0, -1));
          const turns: Message[] = [];
          let last = "";
          for (const { kind, data } of records(await read(file))) {
            const role = kind === "Prompt" ? "user" : kind === "AssistantMessage" ? "assistant" : null;
            if (!role) continue;
            const text = textOf(data.content);
            if (role === "assistant" && last && last === data.message_id && turns.at(-1)?.role === role) turns.at(-1)!.text += text;
            else turns.push(...message(role, text, data.meta?.timestamp, data.model));
            last = data.message_id;
          }
          await reader.add(meta.sessionId || path.parse(file).name, meta.cwd, turns, meta.title, meta.createdAt);
        });
      }
      continue;
    }
    for (const session of await children(dir)) {
      if (!path.basename(session).startsWith("sess_")) continue;
      await reader.attempt(async () => {
        const meta = await metadata(path.join(session, "session.json"));
        const turns = records(await read(path.join(session, "messages.jsonl"))).flatMap(({ payload, timestamp }) =>
          message(payload?.type, payload?.content, timestamp, meta.model));
        await reader.add(meta.id || path.basename(session), meta.workspacePaths?.[0], turns, meta.title, meta.createdAt);
      });
    }
  }
}

const entities: Record<string, string> = { quot: '"', apos: "'", lt: "<", gt: ">", amp: "&" };
function xmlText(value: string) {
  return value.replace(/&(quot|apos|lt|gt|amp|#\d+|#x[\da-f]+);/gi, (_, key: string) =>
    entities[key] || String.fromCodePoint(key.startsWith("#x") ? parseInt(key.slice(2), 16) : Number(key.slice(1))));
}

function options(xml: string) {
  return new Map([...xml.matchAll(/<option\s+name="(\w+)"\s+value="([^"]*)"/g)].map((m) => [m[1], xmlText(m[2])]));
}

async function agentEvents(file: string) {
  const [version, ...rows] = (await read(file)).trim().split(/\r?\n/);
  if (version !== "AUI_EVENTS_V1") throw new Error("Unknown JetBrains event log");
  const turns: Message[] = [];
  for (const line of rows) {
    const { type, prompt, event } = JSON.parse(Buffer.from(line, "base64").toString("utf8"));
    if (type?.endsWith("ChatSessionUserPromptEvent")) turns.push(...message("user", prompt));
    if (event?.kind?.endsWith("MarkdownBlockUpdatedEvent")) {
      const last = turns.at(-1);
      if (last?.role === "assistant") last.text += str(event.textChunk);
      else turns.push(...message("assistant", event.textChunk));
    }
  }
  return turns;
}

export async function jetbrains(reader: Reader) {
  for (const ide of await children(path.join(reader.roots.config, "JetBrains"))) {
    const folders = new Map<string, string>();
    const recent = path.join(ide, "options", "recentProjects.xml");
    await reader.attempt(async () => {
      if (!(await stat(recent))) return;
      for (const entry of (await read(recent)).matchAll(/<entry key="([^"]+)">([\s\S]*?)<\/entry>/g)) {
        const id = /projectWorkspaceId="([^"]+)"/.exec(entry[2])?.[1];
        if (id) folders.set(id, xmlText(entry[1]).replace("$USER_HOME$", reader.roots.home));
      }
    });
    for (const file of await children(path.join(ide, "workspace"), true)) {
      if (!file.endsWith(".xml")) continue;
      await reader.attempt(async () => {
        const xml = await read(file);
        if (!xml.includes("ChatSessionStateTemp")) return;
        for (const [chat] of xml.matchAll(/<SerializedChat>[\s\S]*?<\/SerializedChat>/g)) {
          const blocks = /<SerializedChatMessage>[\s\S]*?<\/SerializedChatMessage>/g;
          const meta = options(chat.replace(blocks, ""));
          const id = meta.get("uid");
          if (!id || !/^[\w-]+$/.test(id)) continue;
          const turns = meta.get("chatModelId")?.startsWith("agent_") ?
            await agentEvents(path.join(ide, "aia-task-history", id + ".events")) :
            [...chat.matchAll(blocks)].flatMap(([block]) => {
              const fields = options(block);
              const author = fields.get("author");
              if (author && !["User", "Assistant"].includes(author)) return [];
              return message(author === "Assistant" ? "assistant" : "user", fields.get("displayContent"), fields.get("timestamp"));
            });
          await reader.add(id, folders.get(path.parse(file).name), turns, meta.get("text"), meta.get("timestamp") || meta.get("modifiedAt"));
        }
      });
    }
  }
}

export async function amazonQ(reader: Reader) {
  for (const file of await children(path.join(reader.roots.home, ".aws", "amazonq", "history"), true)) {
    if (!/^chat-history-.*\.json$/.test(path.basename(file))) continue;
    await reader.attempt(async () => {
      const doc = await metadata(file);
      const tabs = list(doc.collections).find((c) => c.name === "tabs");
      if (!tabs) throw new Error("Unknown Amazon Q format");
      for (const tab of list(tabs.data)) {
        if (tab.deleted || tab.archived) continue;
        await reader.attempt(async () => {
          const turns = list(tab.conversations).flatMap((c) => list(c.messages).flatMap((m) =>
            message(m.type === "prompt" ? "user" : m.type === "answer" ? "assistant" : null, m.body, m.timestamp)));
          await reader.add(tab.historyId || tab.conversations[0]?.conversationId, tab.workspaceFolder, turns, tab.title, tab.meta?.created || tab.updatedAt);
        });
      }
    });
  }
}

export async function vibe(reader: Reader) {
  for (const dir of await children(path.join(reader.roots.home, ".vibe", "logs", "session"))) {
    await reader.attempt(async () => {
      const meta = await metadata(path.join(dir, "meta.json"));
      if (meta.archived || meta.parent_session_id) return;
      const turns = records(await read(path.join(dir, "messages.jsonl"))).flatMap((row) => {
        const m = row.message || row;
        return message(m.role === "model" ? "assistant" : m.role, m.content, row.timestamp || m.timestamp, m.model || meta.config?.active_model);
      });
      await reader.add(meta.session_id || path.basename(dir), meta.environment?.working_directory || meta.cwd, turns, meta.title, meta.start_time);
    });
  }
}
