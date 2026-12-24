// A stand-in for `agy acp` (Antigravity over the Agent Client Protocol) in tests, shaped like the
// real one (agy 1.6.1, seen live): JSON-RPC over stdio, scripted by the prompt's last line.
// Every request and reply it gets is appended to $FAKE_AGY_LOG (one JSON per line).
//   "approve <command>"  a command that asks first; reports it run or declined
//   "edit <path>"        asks to change a file (old text "a\nb", new "a\nc"), then reports the diff
//   "slow"               works until cancelled
//   "quota"              the prompt fails as a spent quota would
//   "die"                exits mid-turn, with an approval waiting
//   "count"              a reply in eight chunks, over five seconds or so
//   "later <command>"    says "First.", then as approve, but only after two seconds
//   anything else        replies "echo: <line>" (in two chunks)
// FAKE_AGY_NEW_MS: session/new takes this long.
// FAKE_AGY_SIGNED_OUT=1: session/new and session/load refuse with "Authentication required".
// Conversations live in memory per process; FAKE_AGY_STORE (a file) keeps them across processes,
// so session/load in a new process replays them, as the real one does.
import fs from "node:fs";
import readline from "node:readline";

const log = process.env.FAKE_AGY_LOG;
const store = process.env.FAKE_AGY_STORE;
const send = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const record = (o) => log && fs.appendFileSync(log, JSON.stringify(o) + "\n");
const update = (sessionId, u) => send({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: u } });

const sessions = store && fs.existsSync(store) ? JSON.parse(fs.readFileSync(store, "utf8")) : {};
const save = () => store && fs.writeFileSync(store, JSON.stringify(sessions));
let nextId = 1;
let myId = 1000;
const waiting = new Map(); // our requests to the app, by id
const running = new Map(); // sessionId -> { cancel() }

const ask = (method, params) =>
  new Promise((resolve) => {
    const id = String(myId++);
    waiting.set(id, resolve);
    send({ jsonrpc: "2.0", id, method, params });
  });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const signedOut = process.env.FAKE_AGY_SIGNED_OUT === "1";

async function prompt(id, p) {
  const sid = p.sessionId;
  const s = sessions[sid];
  if (!s) return send({ jsonrpc: "2.0", id, error: { code: -32002, message: `Session not found: ${sid}` } });
  const text = (p.prompt ?? []).filter((b) => b.type === "text").map((b) => b.text).join("\n");
  s.history.push({ role: "user", text });
  save();
  const line = text.trim().split("\n").pop().trim();
  let cancelled = false;
  running.set(sid, { cancel: () => (cancelled = true) });
  const finish = (stopReason) => {
    running.delete(sid);
    update(sid, { sessionUpdate: "usage_update", used: 12000, size: 1048576 });
    send({ jsonrpc: "2.0", id, result: { stopReason, usage: { inputTokens: 11000, outputTokens: 30, totalTokens: 11030 } } });
  };
  await sleep(10);
  if (line === "quota") return send({ jsonrpc: "2.0", id, error: { code: -32603, message: "Quota exhausted for Gemini Models. Your weekly limit resets 2026-12-28." } });
  if (line === "slow") {
    update(sid, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "thinking" }, messageId: "step-1" });
    while (!cancelled) await sleep(20);
    return finish("cancelled");
  }
  if (line === "count") {
    for (let i = 1; i <= 8; i++) {
      update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `slow ${i} ` }, messageId: "step-1" });
      await sleep(700);
    }
    return finish("end_turn");
  }
  if (line.startsWith("later ")) {
    update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "First." }, messageId: "step-1" });
    await sleep(2000);
  }
  if (line.startsWith("approve ") || line.startsWith("later ") || line === "die") {
    const command = line === "die" ? "rm -rf build" : line.replace(/^\w+ /, "");
    const call = { toolCallId: "call_1", name: "run_command", args: { CommandLine: command }, kind: "execute", title: command, status: "pending" };
    update(sid, { sessionUpdate: "tool_call", ...call, status: "in_progress" });
    if (line === "die") {
      void ask("session/request_permission", { sessionId: sid, toolCall: call, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }, { optionId: "deny", name: "Deny", kind: "reject_once" }] });
      await sleep(100);
      process.exit(1);
    }
    const r = await ask("session/request_permission", { sessionId: sid, toolCall: call, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }, { optionId: "always", name: "Always allow", kind: "allow_always" }, { optionId: "deny", name: "Deny", kind: "reject_once" }] });
    const allowed = r?.outcome?.outcome === "selected" && r.outcome.optionId !== "deny";
    if (r?.outcome?.outcome === "cancelled" || cancelled) return finish("cancelled");
    update(sid, { sessionUpdate: "tool_call_update", toolCallId: "call_1", name: "run_command", status: allowed ? "completed" : "failed", rawOutput: allowed ? `ran ${command}` : "The user declined." });
    update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: allowed ? "Done." : "Not run." }, messageId: "step-3" });
    s.history.push({ role: "assistant", text: allowed ? "Done." : "Not run." });
    save();
    return finish("end_turn");
  }
  if (line.startsWith("mcp ")) {
    // An MCP tool through call_mcp_tool, as agy 1.6.1 sends it (it asks whatever its mode); "mcp N" calls it N times.
    const n = Number(line.slice(4)) || 1;
    for (let i = 0; i < n; i++) {
      const id = `call_mcp_${i}`;
      const call = { toolCallId: id, name: "call_mcp_tool", args: { Arguments: { query: `q${i}` }, ServerName: "posthog", ToolName: "exec" }, kind: "execute", title: "MCP Tool exec", status: "pending" };
      update(sid, { sessionUpdate: "tool_call", ...call, status: "in_progress" });
      const r = await ask("session/request_permission", { sessionId: sid, toolCall: call, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }, { optionId: "deny", name: "Deny", kind: "reject_once" }] });
      const ok = r?.outcome?.outcome === "selected" && r.outcome.optionId === "allow";
      update(sid, { sessionUpdate: "tool_call_update", toolCallId: id, name: "call_mcp_tool", status: ok ? "completed" : "failed", rawOutput: ok ? `rows ${i}` : "denied" });
    }
    update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Checked." }, messageId: "step-9" });
    return finish("end_turn");
  }
  if (line.startsWith("edit ")) {
    const file = line.slice(5);
    const call = { toolCallId: "call_2", name: "replace_file_content", args: { TargetFile: file }, kind: "edit", title: file, status: "pending", locations: [{ path: file }] };
    update(sid, { sessionUpdate: "tool_call", ...call, status: "in_progress" });
    const r = await ask("session/request_permission", { sessionId: sid, toolCall: call, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }, { optionId: "deny", name: "Deny", kind: "reject_once" }] });
    const allowed = r?.outcome?.outcome === "selected" && r.outcome.optionId === "allow";
    update(sid, { sessionUpdate: "tool_call_update", toolCallId: "call_2", status: allowed ? "completed" : "failed", content: allowed ? [{ type: "diff", path: file, oldText: "a\nb", newText: "a\nc" }] : [] });
    update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: allowed ? "Edited." : "Left it." }, messageId: "step-3" });
    return finish("end_turn");
  }
  const reply = `echo: ${line}`;
  update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: reply.slice(0, 6) }, messageId: "step-1" });
  await sleep(5);
  update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: reply.slice(6) }, messageId: "step-1" });
  s.history.push({ role: "assistant", text: reply });
  save();
  finish("end_turn");
  // FAKE_AGY_LATE=1: a chunk that comes after the turn has ended (it must never be written).
  if (process.env.FAKE_AGY_LATE === "1") setTimeout(() => update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "LATE CHUNK" }, messageId: "late" }), 30);
}

const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (raw) => {
  let m;
  try {
    m = JSON.parse(raw);
  } catch {
    return;
  }
  record(m);
  if (m.id !== undefined && !m.method) {
    const w = waiting.get(String(m.id));
    if (w) {
      waiting.delete(String(m.id));
      w(m.result);
    }
    return;
  }
  const { id, method, params = {} } = m;
  switch (method) {
    case "initialize":
      return send({ jsonrpc: "2.0", id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, promptCapabilities: { image: true } }, agentInfo: { name: "Fake Antigravity", version: "0.0.1" } } });
    case "session/new": {
      if (signedOut) return send({ jsonrpc: "2.0", id, error: { code: -32000, message: "Authentication required" } });
      if (process.env.FAKE_AGY_NEW_MS) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.FAKE_AGY_NEW_MS));
      const sid = `sess-${process.pid}-${nextId++}`;
      sessions[sid] = { history: [], cwd: params.cwd, mcpServers: params.mcpServers ?? [] };
      save();
      return send({ jsonrpc: "2.0", id, result: { sessionId: sid, models: { availableModels: [], currentModelId: "gemini-helium-high" }, configOptions: [{ id: "model", options: [{ value: "gemini-helium" }, { value: "gemini-4-hydrogen" }] }] } });
    }
    case "session/load": {
      if (signedOut) return send({ jsonrpc: "2.0", id, error: { code: -32000, message: "Authentication required" } });
      const s = sessions[params.sessionId];
      if (!s) return send({ jsonrpc: "2.0", id, error: { code: -32002, message: `Session not found: ${params.sessionId}` } });
      s.mcpServers = params.mcpServers ?? [];
      // Replays the conversation, as the real one does.
      for (const h of s.history) update(params.sessionId, { sessionUpdate: h.role === "user" ? "user_message_chunk" : "agent_message_chunk", content: { type: "text", text: h.text }, messageId: "replay" });
      return send({ jsonrpc: "2.0", id, result: { sessionId: params.sessionId } });
    }
    case "session/set_mode":
    case "session/set_config_option":
      return send({ jsonrpc: "2.0", id, result: {} });
    case "session/prompt":
      return void prompt(id, params);
    case "session/cancel":
      running.get(params.sessionId)?.cancel();
      return;
    default:
      if (id !== undefined) send({ jsonrpc: "2.0", id, error: { code: -32601, message: `not supported: ${method}` } });
  }
});
