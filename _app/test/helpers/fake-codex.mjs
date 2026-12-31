// A stand-in for `codex app-server` in tests: JSON-RPC over stdio, scripted by the message
// text. Every request it gets is appended to $FAKE_CODEX_LOG (one JSON per line).
//   "approve <command>"  asks to run the command, then reports it declined or run
//   "edit <path>"        asks to change a file, then reports the change
//   "slow"               works until interrupted
//   "die"                exits mid-turn, with a command approval waiting
//   "start-agent <model> <wait|bg> <task>"  calls Pigeon's start_agent tool (the thread's
//                        conversations_agents server), as a model would, and says what came back
//   "write <path> <text>" writes a file in the thread's folder, reported as a file change
//   "limit <path>"       writes that file, then the turn fails at the plan's usage limit
//   "draw <path>"        Codex's image generation (saved in $CODEX_HOME/generated_images), then a
//                        command that saves another picture at <path>, and "Here's the pigeon."
//   "spawn [slow]"       Codex's own sub-agent (multi_agent v1): a spawnAgent call, the child
//                        thread starting, a command on it; "slow" keeps it working until interrupted
//   "spawn2"             the same in multi_agent_v2's words (subAgentActivity)
//   "count"              a reply in eight pieces, over five seconds or so
//   "later <command>"    as approve, but asks only after two seconds
//   anything else        replies "echo: <text>"
// FAKE_CODEX_SIGNED_OUT=1: no account. FAKE_CODEX_START_MS: thread/start takes this long.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { picture } from "./png.mjs";

const log = process.env.FAKE_CODEX_LOG;
const send = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const note = (method, params) => send({ method, params });
let nextServerId = 0;
let threads = 0;
// Goals by thread (Persistent mode).
const goals = new Map();
// Each thread's settings (its MCP servers, its folder), as thread/start gave them.
const settings = new Map();
// Tool calls under way, by turn: a Stop aborts them.
const calls = new Map();
let turns = 0;
const waiting = new Map();
const active = new Map();
// Turns Codex has started and not yet completed (a steer is only taken by one of these).
const live = new Set();
// A Stop that arrived before the turn got going: it ends as soon as it does.
const stopAsked = new Set();
const ask = (method, params) =>
  new Promise((resolve) => {
    const id = nextServerId++;
    waiting.set(id, resolve);
    send({ id, method, params });
  });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Calls an MCP server's tool over streamable HTTP, as Codex does (JSON or an event stream). */
async function callTool(url, name, args, signal) {
  const res = await fetch(url, { method: "POST", signal, headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
  const body = await res.text();
  const json = res.headers.get("content-type")?.includes("event-stream") ? body.split("\n").filter((l) => l.startsWith("data: ")).map((l) => l.slice(6)).pop() : body;
  return JSON.parse(json).result;
}

async function runTurn(threadId, turnId, text) {
  await sleep(20);
  note("turn/started", { threadId, turn: { id: turnId } });
  const item = (i) => note("item/completed", { threadId, turnId, item: i });
  if (text.startsWith("start-agent ")) {
    const [, model, how, ...task] = text.split(" ");
    const url = settings.get(threadId)?.config?.mcp_servers?.conversations_agents?.url;
    const args = { model, prompt: task.join(" "), wait: how !== "bg" };
    const id = `mcp-${turnId}`;
    note("item/started", { threadId, turnId, item: { type: "mcpToolCall", id, server: "conversations_agents", tool: "start_agent", arguments: args, status: "inProgress" } });
    const ctl = new AbortController();
    calls.set(turnId, ctl);
    let result = null;
    let error = null;
    try {
      if (!url) throw new Error("no conversations_agents server");
      result = await callTool(url, "start_agent", args, ctl.signal);
    } catch (e) {
      error = { message: String(e.message ?? e) };
    }
    calls.delete(turnId);
    item({ type: "mcpToolCall", id, server: "conversations_agents", tool: "start_agent", arguments: args, status: error ? "failed" : "completed", result, error });
    if (ctl.signal.aborted) {
      live.delete(turnId);
      note("turn/completed", { threadId, turn: { id: turnId, status: "interrupted" } });
      return;
    }
    const said = result?.content?.[0]?.text ?? error?.message ?? "";
    item({ type: "agentMessage", id: `msg-${turnId}`, text: `Agent said: ${said.split("\n")[0]}` });
    live.delete(turnId);
    note("turn/completed", { threadId, turn: { id: turnId, status: "completed" } });
    return;
  }
  if (text.startsWith("draw ")) {
    const file = text.slice(5).trim();
    const cwd = settings.get(threadId)?.cwd ?? process.cwd();
    const saved = path.join(process.env.CODEX_HOME ?? path.join(os.homedir(), ".codex"), "generated_images", threadId, `ig_${turnId}.png`);
    const gen = { type: "imageGeneration", id: `ig-${turnId}`, status: "generating" };
    note("item/started", { threadId, turnId, item: gen });
    // (Long enough for the app's live check to see the transcript before and after: as a real one takes.)
    await sleep(2000);
    fs.mkdirSync(path.dirname(saved), { recursive: true });
    fs.writeFileSync(saved, picture());
    item({ ...gen, status: "completed", revisedPrompt: "A pigeon on a rooftop at dusk", savedPath: saved, result: "" });
    const command = `python make_image.py --out ${file}`;
    note("item/started", { threadId, turnId, item: { type: "commandExecution", id: `cmd-${turnId}`, command } });
    const full = path.isAbsolute(file) ? file : path.join(cwd, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, picture([163, 190, 140], [191, 97, 106], 400, 400));
    item({ type: "commandExecution", id: `cmd-${turnId}`, command, status: "completed", aggregatedOutput: `Saved ${file}\n`, exitCode: 0 });
    item({ type: "agentMessage", id: `msg-${turnId}`, text: `Here's the pigeon. A copy is at ${file}.` });
    live.delete(turnId);
    note("turn/completed", { threadId, turn: { id: turnId, status: "completed" } });
    return;
  }
  if (text === "quota") return note("turn/completed", { threadId, turn: { id: turnId, status: "failed", error: { message: "You've hit your usage limit. Try again later." } } });
  if (text.startsWith("limit ")) {
    const full = `${settings.get(threadId)?.cwd ?? process.cwd()}/${text.split(/\s/)[1]}`;
    const changes = [{ path: full, kind: { type: "add", move_path: null }, diff: "half" }];
    note("item/started", { threadId, turnId, item: { type: "fileChange", id: `patch-${turnId}`, status: "inProgress", changes } });
    fs.writeFileSync(full, "half");
    item({ type: "fileChange", id: `patch-${turnId}`, status: "completed", changes });
    live.delete(turnId);
    note("turn/completed", { threadId, turn: { id: turnId, status: "failed", error: { message: "You've hit your usage limit. Try again later." } } });
    return;
  }
  if (text.startsWith("write ")) {
    const [, file, ...words] = text.split(" ");
    const cwd = settings.get(threadId)?.cwd ?? process.cwd();
    const full = file.match(/^[A-Za-z]:|^\//) ? file : `${cwd}/${file}`;
    const changes = [{ path: full, kind: { type: "add", move_path: null }, diff: words.join(" ") }];
    note("item/started", { threadId, turnId, item: { type: "fileChange", id: `patch-${turnId}`, status: "inProgress", changes } });
    fs.mkdirSync(full.replace(/[\\/][^\\/]*$/, ""), { recursive: true });
    fs.writeFileSync(full, words.join(" "));
    item({ type: "fileChange", id: `patch-${turnId}`, status: "completed", changes });
    item({ type: "agentMessage", id: `msg-${turnId}`, text: `Wrote ${file}.` });
    live.delete(turnId);
    note("turn/completed", { threadId, turn: { id: turnId, status: "completed" } });
    return;
  }
  if (text === "spawn" || text === "spawn slow" || text === "spawn2") {
    const child = `child-${threadId}-${turnId}`;
    const childTurn = `turn-${child}`;
    const v2 = text === "spawn2";
    if (v2) note("item/completed", { threadId, turnId, item: { type: "subAgentActivity", id: `act-${turnId}`, kind: "started", agentThreadId: child, agentPath: "/root/tile-checker", model: "gpt-6-luna" } });
    else {
      const call = { type: "collabAgentToolCall", id: `collab-${turnId}`, tool: "spawnAgent", senderThreadId: threadId, receiverThreadIds: [], prompt: "Check the tiles line up", model: "gpt-6-luna", status: "inProgress", agentsStates: {} };
      note("item/started", { threadId, turnId, item: call });
      note("item/completed", { threadId, turnId, item: { ...call, receiverThreadIds: [child], status: "completed", agentsStates: { [child]: { status: "running", message: null } } } });
    }
    note("thread/started", { thread: { id: child, parentThreadId: threadId, agentNickname: v2 ? null : "Tile checker", model: "gpt-6-luna", source: { subAgent: { thread_spawn: { parent_thread_id: threadId, depth: 1, agent_nickname: "Tile checker" } } } } });
    note("turn/started", { threadId: child, turn: { id: childTurn } });
    note("item/started", { threadId: child, turnId: childTurn, item: { type: "commandExecution", id: `cmd-${child}`, command: "python tools/tile.py --check" } });
    note("item/completed", { threadId: child, turnId: childTurn, item: { type: "commandExecution", id: `cmd-${child}`, command: "python tools/tile.py --check", status: "completed", exitCode: 0 } });
    if (text === "spawn slow") {
      live.add(childTurn);
      await new Promise((r) => active.set(childTurn, r));
      live.delete(childTurn);
      note("turn/completed", { threadId: child, turn: { id: childTurn, status: "interrupted" } });
    } else {
      note("item/completed", { threadId: child, turnId: childTurn, item: { type: "agentMessage", id: `msg-${child}`, text: "The tiles line up." } });
      note("turn/completed", { threadId: child, turn: { id: childTurn, status: "completed" } });
      if (v2) note("item/completed", { threadId, turnId, item: { type: "subAgentActivity", id: `act2-${turnId}`, kind: "completed", agentThreadId: child, agentPath: "/root/tile-checker" } });
      else note("item/completed", { threadId, turnId, item: { type: "collabAgentToolCall", id: `wait-${turnId}`, tool: "wait", senderThreadId: threadId, receiverThreadIds: [child], status: "completed", agentsStates: { [child]: { status: "completed", message: "The tiles line up." } } } });
    }
    item({ type: "agentMessage", id: `msg-${turnId}`, text: "The sub-agent is done." });
    live.delete(turnId);
    note("turn/completed", { threadId, turn: { id: turnId, status: "completed" } });
    return;
  }
  if (text === "count") {
    for (let i = 1; i <= 8; i++) {
      note("item/agentMessage/delta", { threadId, turnId, itemId: "m", delta: `slow ${i} ` });
      await sleep(700);
    }
    item({ type: "agentMessage", id: `msg-${turnId}`, text: "slow 1 slow 2 slow 3 slow 4 slow 5 slow 6 slow 7 slow 8" });
    live.delete(turnId);
    note("turn/completed", { threadId, turn: { id: turnId, status: "completed" } });
    return;
  }
  if (text.startsWith("later ")) await sleep(2000);
  if (text.startsWith("approve ") || text.startsWith("later ")) {
    const command = text.replace(/^\w+ /, "");
    const itemId = `exec-${turnId}`;
    note("item/started", { threadId, turnId, item: { type: "commandExecution", id: itemId, command } });
    const extra = JSON.parse(process.env.FAKE_CODEX_APPROVAL ?? '{"reason":"test"}');
    const r = await ask("item/commandExecution/requestApproval", { threadId, turnId, itemId, command, ...extra });
    const ok = r?.decision === "accept" || r?.decision === "acceptForSession";
    item({ type: "commandExecution", id: itemId, command, status: ok ? "completed" : "declined", aggregatedOutput: ok ? "ran" : null, exitCode: ok ? 0 : null });
  } else if (text.startsWith("edit ")) {
    const file = text.slice(5);
    const changes = [{ path: file, kind: { type: "update", move_path: null }, diff: "@@ -1 +1 @@\n-a\n+b\n" }];
    note("item/started", { threadId, turnId, item: { type: "fileChange", id: `patch-${turnId}`, status: "inProgress", changes } });
    const r = await ask("item/fileChange/requestApproval", { threadId, turnId, itemId: `patch-${turnId}` });
    const ok = r?.decision === "accept" || r?.decision === "acceptForSession";
    item({ type: "fileChange", id: `patch-${turnId}`, status: ok ? "completed" : "declined", changes: [{ path: file, kind: { type: "update", move_path: null }, diff: "@@ -1 +1 @@\n-a\n+b\n" }] });
  } else if (text === "die") {
    void ask("item/commandExecution/requestApproval", { threadId, turnId, itemId: "x", command: "rm -rf /" });
    await sleep(50);
    process.exit(3);
  } else if (text === "slow") {
    if (!stopAsked.has(turnId)) await new Promise((r) => active.set(turnId, r));
    live.delete(turnId);
    note("turn/completed", { threadId, turn: { id: turnId, status: "interrupted" } });
    return;
  }
  note("item/agentMessage/delta", { threadId, turnId, itemId: "m", delta: "echo" });
  item({ type: "agentMessage", id: `msg-${turnId}`, text: `echo: ${text}` });
  live.delete(turnId);
  note("turn/completed", { threadId, turn: { id: turnId, status: "completed" } });
}

readline.createInterface({ input: process.stdin }).on("line", async (line) => {
  const m = JSON.parse(line);
  if (log) fs.appendFileSync(log, JSON.stringify(m) + "\n");
  if (m.id != null && !m.method) {
    waiting.get(m.id)?.(m.result);
    waiting.delete(m.id);
    return;
  }
  const p = m.params ?? {};
  const reply = (result) => send({ id: m.id, result });
  switch (m.method) {
    case "initialize":
      return reply({ codexHome: "fake" });
    case "account/read":
      return reply({ account: process.env.FAKE_CODEX_SIGNED_OUT ? null : { type: "chatgpt", email: "t@example.com", planType: "plus" } });
    case "thread/start": {
      await sleep(Number(process.env.FAKE_CODEX_START_MS ?? 0));
      const id = `thread-${++threads}`;
      settings.set(id, p);
      return reply({ thread: { id } });
    }
    case "thread/resume":
      return reply({ thread: { id: p.threadId } });
    case "thread/inject_items":
    case "thread/unsubscribe":
      return reply({});
    case "turn/start": {
      const turnId = `turn-${++turns}`;
      live.add(turnId);
      reply({ turn: { id: turnId, status: "inProgress" } });
      void runTurn(p.threadId, turnId, p.input?.[0]?.text ?? "");
      return;
    }
    case "thread/goal/set": {
      // A goal (Persistent mode): Codex works two turns towards it by itself, then calls it complete.
      // Paused or resumed: just the new status.
      const goal = { threadId: p.threadId, objective: p.objective ?? goals.get(p.threadId)?.objective ?? "", status: p.status ?? "active", tokenBudget: p.tokenBudget ?? null, tokensUsed: 0, timeUsedSeconds: 0 };
      goals.set(p.threadId, goal);
      // FAKE_CODEX_GOAL_EARLY=1: the goal's first turn starts before the answer to goal/set.
      const early = process.env.FAKE_CODEX_GOAL_EARLY === "1";
      if (!early) {
        reply({ goal });
        note("thread/goal/updated", { threadId: p.threadId, turnId: null, goal });
      } else setTimeout(() => reply({ goal }), 60);
      // FAKE_CODEX_GOAL_IDLE=1: the goal is accepted, and rests (no turn yet).
      if (p.objective && goal.status === "active" && process.env.FAKE_CODEX_GOAL_IDLE !== "1")
        void (async () => {
          for (let step = 1; step <= 2; step++) {
            if (goals.get(p.threadId)?.status !== "active") return;
            const turnId = `turn-${++turns}`;
            live.add(turnId);
            await runTurn(p.threadId, turnId, `goal step ${step}`);
            goal.tokensUsed += 1000;
            note("thread/goal/updated", { threadId: p.threadId, turnId, goal: { ...goal } });
            await sleep(30);
          }
          goal.status = "complete";
          note("thread/goal/updated", { threadId: p.threadId, turnId: null, goal: { ...goal } });
        })();
      return;
    }
    case "thread/goal/clear":
      goals.delete(p.threadId);
      reply({});
      note("thread/goal/cleared", { threadId: p.threadId });
      return;
    case "turn/steer":
      // A message added to the turn that is running (only that turn).
      if (!live.has(p.expectedTurnId)) return send({ id: m.id, error: { code: -32600, message: "no active turn" } });
      reply({ turnId: p.expectedTurnId });
      // Codex takes it in a moment later (its userMessage item); "ignored" ones never are.
      const said = p.input?.[0]?.text ?? "";
      // "silent": Codex reads it and replies, but never reports taking it in.
      if (said.startsWith("silent")) setTimeout(() => {
        const item = { type: "agentMessage", id: "a-" + (nextServerId++), text: "noted" };
        note("item/started", { threadId: p.threadId, turnId: p.expectedTurnId, item });
        note("item/completed", { threadId: p.threadId, turnId: p.expectedTurnId, item });
      }, 20);
      if (!said.startsWith("ignored") && !said.startsWith("silent")) setTimeout(() => note("item/completed", { threadId: p.threadId, turnId: p.expectedTurnId, item: { type: "userMessage", id: "u-" + (nextServerId++), clientId: p.clientUserMessageId ?? null, content: p.input } }), 30);
      return;
    case "turn/interrupt":
      reply({});
      if (p.turnId === "finish") return;
      if (calls.has(p.turnId)) return calls.get(p.turnId).abort();
      if (active.has(p.turnId)) active.get(p.turnId)();
      else stopAsked.add(p.turnId);
      return;
    case "model/list":
      return reply({ data: [{ model: "gpt-6-luna", displayName: "GPT-6-Luna", description: "Fast" }, ...(process.env.FAKE_CODEX_MORE_MODELS ? [{ model: "gpt-6.3-astra", displayName: "GPT-6.3-Astra", description: "Smart" }] : [])] });
    default:
      if (m.id != null) send({ id: m.id, error: { code: -32601, message: `no ${m.method}` } });
  }
});
