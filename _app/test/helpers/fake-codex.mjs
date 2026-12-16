// A stand-in for `codex app-server` in tests: JSON-RPC over stdio, scripted by the message
// text. Every request it gets is appended to $FAKE_CODEX_LOG (one JSON per line).
//   "approve <command>"  asks to run the command, then reports it declined or run
//   "edit <path>"        asks to change a file, then reports the change
//   "slow"               works until interrupted
//   "die"                exits mid-turn, with a command approval waiting
//   anything else        replies "echo: <text>"
// FAKE_CODEX_SIGNED_OUT=1: no account. FAKE_CODEX_START_MS: thread/start takes this long.
import fs from "node:fs";
import readline from "node:readline";

const log = process.env.FAKE_CODEX_LOG;
const send = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const note = (method, params) => send({ method, params });
let nextServerId = 0;
let threads = 0;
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

async function runTurn(threadId, turnId, text) {
  await sleep(20);
  note("turn/started", { threadId, turn: { id: turnId } });
  const item = (i) => note("item/completed", { threadId, turnId, item: i });
  if (text.startsWith("approve ")) {
    const command = text.slice(8);
    const itemId = `exec-${turnId}`;
    note("item/started", { threadId, turnId, item: { type: "commandExecution", id: itemId, command } });
    const r = await ask("item/commandExecution/requestApproval", { threadId, turnId, itemId, command, reason: "test" });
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
    case "thread/start":
      await sleep(Number(process.env.FAKE_CODEX_START_MS ?? 0));
      return reply({ thread: { id: `thread-${++threads}` } });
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
      if (active.has(p.turnId)) active.get(p.turnId)();
      else stopAsked.add(p.turnId);
      return;
    case "model/list":
      return reply({ data: [{ model: "gpt-6-luna", displayName: "GPT-6-Luna", description: "Fast" }] });
    default:
      if (m.id != null) send({ id: m.id, error: { code: -32601, message: `no ${m.method}` } });
  }
});
