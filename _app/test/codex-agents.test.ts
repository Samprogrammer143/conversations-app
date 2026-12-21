// Codex and agents, against the scripted stand-in for `codex app-server` (helpers/fake-codex.mjs):
// - Codex's own sub-agents (multi_agent v1 and v2) show in the chat's agents, with their steps,
//   and Stop interrupts the sub-agent's turn on its thread;
// - an OpenAI agent started by start_agent runs on its own thread, with its files and answer;
// - a Codex chat calls start_agent through the tool server, as a model would.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  const dir = require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "codex-agents-"));
  process.env.CONVERSATIONS_DATA_DIR = dir;
  process.env.CLAUDE_CONFIG_DIR = require("node:path").join(dir, "claude");
});
vi.mock("../src/main/log", () => ({ log: () => {} }));

const { CodexChatSession } = await import("../src/main/codex/session");
const { codexHub } = await import("../src/main/codex/server");
const start = await import("../src/main/agents/start");
const { codexEngine } = await import("../src/main/agents/codex-agent");
const { startAgentServer } = await import("../src/main/agents/server");
const { readResult } = await import("../src/shared/agent-call");
import type { Engine, EngineOutcome } from "../src/main/agents/start";

const fake = path.join(path.dirname(fileURLToPath(import.meta.url)), "helpers", "fake-codex.mjs");
const work = fs.mkdtempSync(path.join(os.tmpdir(), "codex-agents-work-"));
let logFile = "";
const requests = () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

function useFake() {
  codexHub.stop();
  logFile = path.join(work, `log-${Math.random().toString(36).slice(2)}.jsonl`);
  codexHub.command = { exe: process.execPath, args: [fake] };
  codexHub.env = { ...process.env, FAKE_CODEX_LOG: logFile, FAKE_CODEX_MORE_MODELS: "1" };
}

const session = (mode: "default" | "auto" = "auto") =>
  new CodexChatSession({ cwd: work, claudePath: "claude", machine: "Home PC", model: "gpt-6-luna", permissionMode: mode, transcript: path.join(work, `${Math.random().toString(36).slice(2)}.jsonl`) });

async function until(test: () => boolean, ms = 8000) {
  const t0 = Date.now();
  while (!test()) {
    if (Date.now() - t0 > ms) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
}

beforeEach(() => {
  useFake();
  start.resetAgentsForTests();
});
afterEach(() => codexHub.stop());
afterAll(() => codexHub.stop());

describe("Codex's own sub-agents", () => {
  it("multi_agent v1: a spawned agent shows with OpenAI's mark, its task, its steps and how it ended", async () => {
    const s = session();
    s.start("spawn");
    await until(() => (s.status.agents ?? []).some((a) => a.status === "finished"));
    const a = s.status.agents![0];
    expect(a).toMatchObject({ company: "OpenAI", model: "gpt-6-luna", modelLabel: "GPT-6 Luna", status: "finished", type: "codex_subagent" });
    expect(a.description).toBe("Check the tiles line up");
    const d = s.agentDetail(a.id)!;
    expect(d.brief).toBe("Check the tiles line up");
    expect(d.steps.map((x) => `${x.verb} ${x.what}`)).toEqual(["Ran python tools/tile.py --check"]);
    expect(d.report).toBe("The tiles line up.");
    s.close();
  });

  it("multi_agent v2: subAgentActivity starts and ends the agent, named by its path", async () => {
    const s = session();
    s.start("spawn2");
    await until(() => (s.status.agents ?? []).some((a) => a.status === "finished"));
    expect(s.status.agents![0]).toMatchObject({ description: "tile-checker", company: "OpenAI", status: "finished" });
    s.close();
  });

  it("Stop interrupts the sub-agent's turn on its own thread", async () => {
    const s = session();
    s.start("spawn slow");
    await until(() => (s.status.agents ?? []).some((a) => a.status === "running" && s.agentDetail(a.id)!.steps.length === 1));
    const id = s.status.agents![0].id;
    expect(s.agentsRunning).toBe(true);
    expect(await s.stopAgent(id)).toBe(true);
    await until(() => s.status.agents![0].status === "stopped");
    expect(requests().some((r) => r.method === "turn/interrupt" && r.params.threadId === id)).toBe(true);
    s.close();
  });

  it("Stop is offered once the sub-agent's turn is known, and closing the chat interrupts it", async () => {
    const s = session();
    s.start("spawn slow");
    await until(() => (s.status.agents ?? []).some((a) => a.status === "running" && a.canStop === true));
    const id = s.status.agents![0].id;
    s.close();
    await until(() => requests().some((r) => r.method === "turn/interrupt" && r.params.threadId === id));
    expect(s.status.agents![0].status).toBe("stopped");
  });
});

describe("a sub-agent's turn", () => {
  it("a turn id learnt for a sub-agent already running counts as a change (Stop shows)", async () => {
    const { CodexSubAgents } = await import("../src/main/codex/subagents");
    const subs = new CodexSubAgents(work);
    expect(subs.parentItem({ type: "subAgentActivity", id: "a1", kind: "started", agentThreadId: "child-1", agentPath: "/root/x" })).toBe(true);
    expect(subs.list()[0]).toMatchObject({ status: "running", canStop: false });
    expect(subs.childNote("child-1", "turn/started", { threadId: "child-1", turn: { id: "t1" } })).toBe(true);
    expect(subs.list()[0].canStop).toBe(true);
    expect(subs.childNote("child-1", "turn/started", { threadId: "child-1", turn: { id: "t1" } })).toBe(false);
  });
});

describe("an OpenAI agent started by start_agent", () => {
  it("runs on a thread of its own (not saved), writes its file, and answers", async () => {
    start.configureAgents({ models: async () => [{ value: "gpt-6.3-astra", label: "GPT-6.3 Astra", hint: "", current: true, company: "OpenAI" }], settings: () => ({ enabled: true, claude: true, openai: true, google: true }), engines: { OpenAI: codexEngine() }, ready: async () => null, urlFor: null });
    const h = start.registerAgentHost(() => ({ conversationId: null, cwd: work, machine: "Home PC", callerName: "Claude", mode: "auto", confirm: async () => "allow", transcript: () => null }));
    const r = await start.startAgent(h.key, { model: "gpt-6.3-astra", prompt: "write textures/stone.png grey" }, new AbortController().signal);
    const read = readResult(r.text)!;
    expect(read).toMatchObject({ outcome: "finished", files: ["textures/stone.png"], answer: "Wrote textures/stone.png." });
    expect(fs.readFileSync(path.join(work, "textures", "stone.png"), "utf8")).toBe("grey");
    const startReq = requests().find((x) => x.method === "thread/start");
    expect(startReq.params).toMatchObject({ ephemeral: true, model: "gpt-6.3-astra", cwd: work });
    expect(startReq.params.developerInstructions).toContain("You are an agent started by another model");
    expect(start.agentDetail(read.id!)!.steps[0]).toMatchObject({ verb: "Edit", what: "textures/stone.png" });
  });

  it("its own sub-agent finishing first neither ends it nor becomes its answer", async () => {
    start.configureAgents({ models: async () => [{ value: "gpt-6-luna", label: "GPT-6 Luna", hint: "", current: true, company: "OpenAI" }], settings: () => ({ enabled: true, claude: true, openai: true, google: true }), engines: { OpenAI: codexEngine() }, ready: async () => null, urlFor: null });
    const h = start.registerAgentHost(() => ({ conversationId: null, cwd: work, machine: "Home PC", callerName: "Claude", mode: "auto", confirm: async () => "allow", transcript: () => null }));
    const r = await start.startAgent(h.key, { model: "gpt-6-luna", prompt: "spawn" }, new AbortController().signal);
    const read = readResult(r.text)!;
    expect(read.outcome).toBe("finished");
    expect(read.answer).toBe("The sub-agent is done.");
    // The sub-agent's command is its own, not one of the agent's steps.
    expect(start.agentDetail(read.id!)!.steps).toEqual([]);
  });

  it("its approvals ask on the chat's card, and a No is respected", async () => {
    const asked: string[] = [];
    start.configureAgents({ models: async () => [{ value: "gpt-6-luna", label: "GPT-6 Luna", hint: "", current: true, company: "OpenAI" }], settings: () => ({ enabled: true, claude: true, openai: true, google: true }), engines: { OpenAI: codexEngine() }, ready: async () => null, urlFor: null });
    const h = start.registerAgentHost(() => ({ conversationId: null, cwd: work, machine: "Home PC", callerName: "Claude", mode: "acceptEdits", confirm: async (req) => (asked.push(req.title), "deny"), transcript: () => null }));
    const r = await start.startAgent(h.key, { model: "gpt-6-luna", prompt: "approve npm test" }, new AbortController().signal);
    expect(asked).toEqual(["Allow Luna's agent to run this command?"]);
    expect(readResult(r.text)?.outcome).toBe("finished");
    expect(start.agentDetail(readResult(r.text)!.id!)!.steps[0]).toMatchObject({ verb: "Ran", error: true });
  });
});

describe("a Codex chat calling start_agent", () => {
  it("starts a Claude agent through the tool server and gets its answer; the chat lists the agent", async () => {
    const server = await startAgentServer("test");
    const claudeRuns: string[] = [];
    const claude: Engine = (args) => {
      claudeRuns.push(args.prompt);
      return { done: Promise.resolve<EngineOutcome>({ status: "finished", answer: "Reviewed: one bug." }), stop: () => {} };
    };
    start.configureAgents({ models: async () => [{ value: "opus", label: "Opus 5.5", hint: "", current: true, company: "Anthropic" }], settings: () => ({ enabled: true, claude: true, openai: true, google: true }), engines: { Anthropic: claude }, ready: async () => null, urlFor: (k) => server.urlFor(k) });
    try {
      const s = session();
      s.start("start-agent opus wait Review the branch");
      await until(() => !s.busy && s.status.state === "idle" && claudeRuns.length === 1, 15_000);
      const startReq = requests().find((x) => x.method === "thread/start");
      expect(startReq.params.config.mcp_servers.conversations_agents).toMatchObject({ tool_timeout_sec: 14_400 });
      expect(claudeRuns).toEqual(["Review the branch"]);
      expect(s.status.agents?.[0]).toMatchObject({ company: "Anthropic", modelLabel: "Opus 5.5", status: "finished" });
      const file = (s as unknown as { file: string }).file;
      const said = fs.readFileSync(file, "utf8");
      expect(said).toContain("mcp__conversations_agents__start_agent");
      expect(said).toContain("Opus 5.5 finished in");
      s.close();
    } finally {
      server.close();
    }
  });
});
