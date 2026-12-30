import { createHash } from "node:crypto";
import path from "node:path";
import { list, message, read, Reader, records, stat, str, type Message, type Row } from "./reader";

// ChatGPT exports include alternate answers, hidden system messages and tool
// calls. Walk only the displayed branch from the current node.
function branch(doc: Row) {
  const turns: Message[] = [];
  const seen = new Set<string>();
  let id = doc.current_node;
  while (id) {
    if (seen.has(id) || !Object.hasOwn(doc.mapping, id)) throw new Error("Invalid chat branch");
    seen.add(id);
    const node = doc.mapping[id];
    const m = node.message;
    if (m && !m.metadata?.is_visually_hidden_from_conversation && (!m.recipient || m.recipient === "all")
      && ["text", "multimodal_text"].includes(m.content?.content_type)) {
      turns.push(...message(m.author?.role, m.content.parts?.filter((part: unknown) => typeof part === "string"), m.create_time, m.metadata?.model_slug));
    }
    id = node.parent;
  }
  return turns.reverse();
}

function exportedTurns(doc: Row) {
  if (doc.mapping) return branch(doc);
  return list(doc.chat_messages || doc.messages).flatMap((m) => {
    const role = m.sender === "human" ? "user" : m.sender || m.role;
    return message(role, m.text || m.content, m.created_at || m.timestamp, m.model);
  });
}

// Accept labelled Markdown (including Cursor's bold headings), never guess
// speakers from unlabelled paragraphs or headings inside pasted code.
function markdown(data: string) {
  const turns: Message[] = [];
  let fence = "";
  let role = "";
  let body: string[] = [];
  const flush = () => {
    turns.push(...message(role, body.join("\n").trim().replace(/\n---$/, "").trimEnd()));
    body = [];
  };
  for (const line of data.split(/\r?\n/)) {
    const delimiter = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (delimiter) {
      if (!fence) fence = delimiter;
      else if (delimiter.startsWith(fence)) fence = "";
    }
    if (fence) {
      if (role) body.push(line);
      continue;
    }
    const label = /^(?:#{1,4}\s+|\*\*)(User(?: Input)?|Human|You|Assistant|Cursor|Claude|ChatGPT|Gemini|Warp|Cascade|Antigravity|Planner Response|Amazon Q):?(?:\*\*)?\s*$/i.exec(line)
      ?? /^(USER|AGENT):\s*$/.exec(line);
    if (label) {
      flush();
      role = /^(user( input)?|human|you)$/i.test(label[1]) ? "user" : "assistant";
    } else if (role) body.push(line);
  }
  flush();
  if (!turns.some((m) => m.role === "assistant")) throw new Error("No labelled replies");
  return turns;
}

// Aider appends multiple sessions to .aider.chat.history.md in each repository.
function aider(data: string) {
  const sessions: { date: string; turns: Message[] }[] = [];
  let fence = "";
  let tool = false;
  for (const line of data.split(/\r?\n/)) {
    const start = !fence && /^# aider chat started at (.+)$/.exec(line);
    if (start) {
      sessions.push({ date: start[1], turns: [] });
      tool = false;
      continue;
    }
    const turns = sessions.at(-1)?.turns;
    if (!turns) continue;
    if (!fence && line.startsWith("#### ")) {
      const prompt = line.slice(5);
      tool = /^(?:\/\w+|!)/.test(prompt);
      if (!tool) turns.push(...message("user", prompt));
      continue;
    }
    if (!turns.length) continue;
    if (!fence && line.startsWith("> ")) tool = true;
    if (tool) {
      if (!line.trim()) tool = false;
      continue;
    }
    const delimiter = /^(\x60{3,}|~{3,})/.exec(line)?.[1];
    if (delimiter) fence = !fence ? delimiter : delimiter.startsWith(fence) ? "" : fence;
    const last = turns.at(-1)!;
    if (last.role === "assistant") last.text += "\n" + line;
    else turns.push(...message("assistant", line));
  }
  return sessions;
}

export async function exportsFromFiles(reader: Reader) {
  for (const file of reader.roots.exports ?? []) {
    await reader.attempt(async () => {
      const data = await read(file);
      const name = path.parse(file);
      const modified = (await stat(file))?.mtimeMs;
      const add = async (doc: Row, turns: Message[]) => {
        if (!turns.some((m) => m.role === "user")) throw new Error("No readable question");
        const fallback = () => createHash("sha256").update(JSON.stringify(turns)).digest("hex");
        const key = str(doc.conversation_id || doc.uuid || doc.id) || fallback();
        await reader.add(key, null, turns, doc.title || doc.name || name.name, doc.create_time || doc.created_at || turns[0]?.time || modified);
      };
      if (name.ext.toLowerCase() === ".md") {
        if (!/^# aider chat started at /m.test(data)) return add({}, markdown(data));
        for (const session of aider(data)) {
          if (session.turns.length) await add({ created_at: session.date, title: session.turns[0].text }, session.turns);
        }
        return;
      }
      const doc = name.ext.toLowerCase() === ".jsonl" ? records(data) : JSON.parse(data);
      if (!Array.isArray(doc)) return add(doc, exportedTurns(doc));
      if (!doc.length) throw new Error("Empty export");
      if (doc[0]?.role || doc[0]?.sender) return add({}, exportedTurns({ messages: doc }));
      for (const chat of doc) await reader.attempt(() => add(chat, exportedTurns(chat)));
    });
  }
}
