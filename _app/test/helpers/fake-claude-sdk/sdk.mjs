// A stand-in for Claude's Agent SDK in end-to-end tests: the app loads it from
// CONVERSATIONS_SDK_DIR instead of the real one, so nothing reaches Claude. It is scripted by
// the message text, and writes the chat's transcript where Claude Code would
// ($CLAUDE_CONFIG_DIR/projects/<folder>/<id>.jsonl), so the window shows the chat as usual.
//   "start <model> <wait|bg> <task>"  calls Pigeon's start_agent tool (the session's
//                                     conversations_agents server) and says what came back
//   "write <path> <text>"             asks to write the file (canUseTool), then writes it
//   "draw <path>"                     writes a PNG there with Write (canUseTool), and says where
//   "phone app"                       calls Pigeon's get_phone_app tool and says what came back
//   "slow"                            works until interrupted
//   "tool stream <n>"                 says a sentence, reads a file, then as "stream <n>"
//   "stream <n>"                      writes n paragraphs bit by bit, in bursts as Claude's arrive
// FAKE_CLAUDE_START_MS: how long it takes to come up, before a chat has its id.
//   anything else                     replies "echo: <text>"
// FAKE_CLAUDE_TIDY: a file with the answer to "Tidy up projects", with names where the real one has keys
// (P:web, C:Chat title); without it that question fails, as when Claude is signed out.
// A query with a plain string prompt is an agent (start_agent's Claude agents): no transcript.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { picture } from "../png.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Channel {
  items = [];
  wake = null;
  done = false;
  push(m) {
    this.items.push(m);
    this.wake?.();
  }
  end() {
    this.done = true;
    this.wake?.();
  }
  async *[Symbol.asyncIterator]() {
    for (;;) {
      while (this.items.length) yield this.items.shift();
      if (this.done) return;
      await new Promise((r) => (this.wake = r));
      this.wake = null;
    }
  }
}

/** Calls an MCP server's tool over streamable HTTP (JSON or an event stream), as Claude Code does. */
async function callTool(url, name, args, signal) {
  const res = await fetch(url, { method: "POST", signal, headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
  const body = await res.text();
  const json = res.headers.get("content-type")?.includes("event-stream") ? body.split("\n").filter((l) => l.startsWith("data: ")).map((l) => l.slice(6)).pop() : body;
  return JSON.parse(json).result;
}

const textOf = (content) => (typeof content === "string" ? content : (content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("\n"));

export function query({ prompt, options = {} }) {
  const out = new Channel();
  const agent = typeof prompt === "string";
  const cwd = options.cwd ?? os.homedir();
  const sessionId = options.resume && !options.forkSession ? options.resume : randomUUID();
  const model = options.model ?? "opus";
  const file = path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), ".claude"), "projects", path.resolve(cwd).replace(/[^A-Za-z0-9]/g, "-"), `${sessionId}.jsonl`);
  // (Carrying on: after the last entry there, as Claude Code does.)
  let last = null;
  if (options.resume && fs.existsSync(file)) for (const l of fs.readFileSync(file, "utf8").split("\n")) last = /"uuid":"([^"]+)"/.exec(l)?.[1] ?? last;
  let started = false;
  let turn = null; // { abort: AbortController, release: () => void }
  const write = (type, message) => {
    if (agent || options.persistSession === false) return;
    const uuid = randomUUID();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, JSON.stringify({ type, uuid, parentUuid: last, sessionId, cwd, timestamp: new Date().toISOString(), entrypoint: "sdk-ts", message }) + "\n");
    last = uuid;
  };
  const assistant = (content) => {
    const message = { role: "assistant", model: model === "opus" ? "claude-opus-5-5" : model, content };
    write("assistant", message);
    out.push({ type: "assistant", message, session_id: sessionId });
  };
  const toolResult = (id, text, isError) => {
    const message = { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: text, is_error: isError }] };
    write("user", message);
    out.push({ type: "user", message, session_id: sessionId });
  };
  const ask = async (toolName, input, id, signal) => (options.canUseTool ? options.canUseTool(toolName, input, { signal, toolUseID: id, suggestions: [] }) : { behavior: "allow", updatedInput: input });

  async function handle(text, content = text) {
    const abort = new AbortController();
    let release;
    const stopped = new Promise((r) => (release = r));
    turn = { abort, release };
    if (!started && !agent) {
      started = true;
      if (!options.resume) await sleep(Number(process.env.FAKE_CLAUDE_START_MS) || 0);
      out.push({ type: "system", subtype: "init", session_id: sessionId, model, permissionMode: options.permissionMode ?? "default", capabilities: [] });
    }
    write("user", { role: "user", content });
    let answer = "";
    try {
      await sleep(30);
      if (String(options.systemPrompt ?? "").startsWith("You look after the list of projects")) {
        const from = process.env.FAKE_CLAUDE_TIDY;
        if (!from || !fs.existsSync(from)) throw new Error("not signed in");
        const data = JSON.parse(text.slice(text.lastIndexOf("\n\n") + 2));
        answer = fs.readFileSync(from, "utf8").replace(/"P:([^"]+)"/g, (_m, n) => JSON.stringify(data.projects.find((p) => p.name === n)?.key ?? "P0")).replace(/"C:([^"]+)"/g, (_m, t) => String([...data.notInAProject, ...data.projects.flatMap((p) => p.about)].find((c) => c.title === t)?.n ?? 0));
        fs.writeFileSync(`${from}.asked`, text);
      } else if (String(options.systemPrompt ?? "").startsWith("You keep the chats in someone's chat app")) {
        // FAKE_CLAUDE_PLACE: {"what a chat says": "the project's name"}; any other chat is unsure.
        const from = process.env.FAKE_CLAUDE_PLACE;
        if (!from || !fs.existsSync(from)) throw new Error("not signed in");
        const data = JSON.parse(text.slice(text.lastIndexOf("\n\n") + 2));
        const to = Object.entries(JSON.parse(fs.readFileSync(from, "utf8")));
        const move = data.newChats.flatMap((c) => to.filter(([says]) => c.wrote.some((w) => w.includes(says))).map(([, name]) => ({ chats: [c.n], to: data.projects.find((p) => p.name === name)?.key, why: "x" })));
        answer = JSON.stringify({ move, stay: [], unsure: [] });
        fs.appendFileSync(`${from}.asked`, `${text}\n`);
      } else if (text.startsWith("start ")) {
        const [, m, how, ...task] = text.split(" ");
        const input = { model: m, prompt: task.join(" "), wait: how !== "bg", name: task.join(" ").split(" ").slice(0, 3).join(" ") };
        const id = `toolu_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
        const name = "mcp__conversations_agents__start_agent";
        assistant([{ type: "tool_use", id, name, input }]);
        const ok = await ask(name, input, id, abort.signal);
        if (ok.behavior !== "allow") {
          toolResult(id, "The user denied this.", true);
          answer = "I wasn't allowed to start it.";
        } else {
          const url = options.mcpServers?.conversations_agents?.url;
          const result = await Promise.race([callTool(url, "start_agent", input, abort.signal), stopped.then(() => null)]);
          if (!result) {
            toolResult(id, "[Request interrupted by user for tool use]", true);
            throw new Error("interrupted");
          }
          const said = result.content?.[0]?.text ?? "";
          toolResult(id, said, !!result.isError);
          answer = `Agent said: ${said.split("\n")[0]}`;
        }
      } else if (text.startsWith("draw ")) {
        const f = text.slice(5).trim();
        const full = path.isAbsolute(f) ? f : path.join(cwd, f);
        const input = { file_path: full, content: "(PNG image data)" };
        const id = `toolu_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
        assistant([{ type: "tool_use", id, name: "Write", input }]);
        const ok = await ask("Write", input, id, abort.signal);
        // (Long enough for the app's live check to see the transcript before and after: as a real one takes.)
        await sleep(2000);
        if (ok.behavior === "allow") {
          fs.mkdirSync(path.dirname(full), { recursive: true });
          fs.writeFileSync(full, picture([180, 142, 173], [136, 192, 208], 520, 360));
          toolResult(id, `File created successfully at: ${full}`, false);
          answer = `Here it is, saved as ${f}.`;
        } else {
          toolResult(id, "The user denied this.", true);
          answer = `I wasn't allowed to draw ${f}.`;
        }
      } else if (text === "phone app") {
        const r = await callTool(options.mcpServers?.conversations_agents?.url, "get_phone_app", {}, abort.signal);
        answer = `Pigeon said: ${r.content?.[0]?.text ?? ""}`;
      } else if (text.startsWith("write ")) {
        const [, f, ...words] = text.split(" ");
        const full = path.isAbsolute(f) ? f : path.join(cwd, f);
        const input = { file_path: full, content: words.join(" ") };
        const id = `toolu_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
        assistant([{ type: "tool_use", id, name: "Write", input }]);
        const ok = await ask("Write", input, id, abort.signal);
        if (ok.behavior === "allow") {
          fs.mkdirSync(path.dirname(full), { recursive: true });
          fs.writeFileSync(full, input.content);
          toolResult(id, `File created successfully at: ${full}`, false);
          answer = `Wrote ${f}.`;
        } else {
          toolResult(id, "The user denied this.", true);
          answer = `I wasn't allowed to write ${f}.`;
        }
      } else if (/^(tool )?stream /.test(text)) {
        const event = (ev) => out.push({ type: "stream_event", event: ev, session_id: sessionId, parent_tool_use_id: null });
        if (text.startsWith("tool ")) {
          const say = "Let me read the file first, then answer.";
          event({ type: "message_start" });
          event({ type: "content_block_start", content_block: { type: "text" } });
          event({ type: "content_block_delta", delta: { type: "text_delta", text: say } });
          await sleep(300);
          const id = `toolu_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
          assistant([{ type: "text", text: say }]);
          assistant([{ type: "tool_use", id, name: "Read", input: { file_path: path.join(cwd, "a.txt") } }]);
          await sleep(300);
          toolResult(id, "some text", false);
          // (Long enough for the app to have read all that from the chat's file.)
          await sleep(1500);
        }
        answer = Array.from({ length: Number(text.split(" ").at(-1)) }, (_, i) => (i % 4 === 2 ? `\`\`\`ts\nconst step${i} = ${i}; // a line of code\nrun(step${i});\n\`\`\`` : i % 4 === 3 ? `- point ${i} a\n- point ${i} b` : `Paragraph ${i} of the streamed reply, with **some bold words** and enough text to wrap over a line or two in the window, as an answer usually does.`)).join("\n\n");
        event({ type: "message_start" });
        event({ type: "content_block_start", content_block: { type: "text" } });
        for (let i = 0; i < answer.length; i += 45) {
          event({ type: "content_block_delta", delta: { type: "text_delta", text: answer.slice(i, i + 45) } });
          await sleep(110);
          if (abort.signal.aborted) throw new Error("interrupted");
        }
      } else if (text === "slow") {
        await stopped;
        throw new Error("interrupted");
      } else answer = `echo: ${text}`;
      assistant([{ type: "text", text: answer }]);
      out.push({ type: "result", subtype: "success", is_error: false, result: answer, num_turns: 1, session_id: sessionId });
    } catch {
      out.push({ type: "result", subtype: "error_during_execution", is_error: true, num_turns: 1, session_id: sessionId, errors: [] });
    } finally {
      turn = null;
    }
  }

  void (async () => {
    if (agent) {
      await handle(prompt);
      out.end();
      return;
    }
    for await (const m of prompt) {
      if (m?.shouldQuery === false) {
        out.push({ type: "result", subtype: "success", num_turns: 0, session_id: sessionId });
        continue;
      }
      // (What the app adds for Claude is a block of its own, kept as Claude Code keeps it.)
      const c = m?.message?.content;
      const note = (b) => b.type === "text" && b.text.startsWith("<system-reminder>");
      if (Array.isArray(c) && c.some(note)) await handle(textOf(c.filter((b) => !note(b))), c);
      else {
        const pictures = Array.isArray(c) ? c.filter((b) => b.type === "image") : [];
        const text = textOf(c);
        await handle(text, pictures.length ? [...pictures, { type: "text", text }] : text);
      }
    }
    out.end();
  })().catch(() => out.end());

  const api = {
    [Symbol.asyncIterator]: () => out[Symbol.asyncIterator](),
    async interrupt() {
      turn?.abort.abort();
      turn?.release();
      return { cancelled: [] };
    },
    close() {
      turn?.abort.abort();
      turn?.release();
      out.end();
    },
    async supportedModels() {
      return [
        { value: "opus", displayName: "Opus 5.5", description: "Most capable", supportsEffort: false },
        { value: "sonnet", displayName: "Sonnet 5.5", description: "Everyday", supportsEffort: false },
      ];
    },
    async supportedCommands() {
      return [];
    },
    async mcpServerStatus() {
      return [];
    },
    async getContextUsage() {
      return { percentage: 3 };
    },
  };
  // Anything else the app asks of a session: nothing to report.
  return new Proxy(api, { get: (t, k) => (k in t ? t[k] : async () => ({})) });
}
