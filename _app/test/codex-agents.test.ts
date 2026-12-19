// Codex and agents, against the scripted stand-in for `codex app-server` (helpers/fake-codex.mjs):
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

describe("an OpenAI agent started by start_agent", () => {
  it("runs on a thread of its own (not saved), writes its file, and answers", async () => {
    start.configureAgents({ models: async () => [{ value: "gpt-6.3-astra", label: "GPT-6.3 Astra", hint: "", current: true, company: "OpenAI" }], settings: () => ({ enabled: true, claude: true, openai: true }), engines: { OpenAI: codexEngine() }, ready: async () => null, urlFor: null });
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

  it("its approvals ask on the chat's card, and a No is respected", async () => {
    const asked: string[] = [];
    start.configureAgents({ models: async () => [{ value: "gpt-6-luna", label: "GPT-6 Luna", hint: "", current: true, company: "OpenAI" }], settings: () => ({ enabled: true, claude: true, openai: true }), engines: { OpenAI: codexEngine() }, ready: async () => null, urlFor: null });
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
    start.configureAgents({ models: async () => [{ value: "opus", label: "Opus 5.5", hint: "", current: true, company: "Anthropic" }], settings: () => ({ enabled: true, claude: true, openai: true }), engines: { Anthropic: claude }, ready: async () => null, urlFor: (k) => server.urlFor(k) });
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
