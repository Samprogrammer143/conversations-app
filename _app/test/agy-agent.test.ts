// An agent on a Gemini model (agents/agy-agent.ts) against the scripted stand-in for `agy acp`:
// the chat's mode becoming stricter while it starts, and a spent quota said as a usage limit.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  const dir = require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "agy-agent-"));
  process.env.CONVERSATIONS_DATA_DIR = dir;
  process.env.CLAUDE_CONFIG_DIR = require("node:path").join(dir, "claude");
});
vi.mock("../src/main/log", () => ({ log: () => {} }));

const { agyCommand, agyMode } = await import("../src/main/antigravity/session");
const { agyEngine } = await import("../src/main/agents/agy-agent");
import type { EngineArgs } from "../src/main/agents/start";

const fake = path.join(path.dirname(fileURLToPath(import.meta.url)), "helpers", "fake-agy.mjs");
const work = fs.mkdtempSync(path.join(os.tmpdir(), "agy-agent-work-"));
const logFile = path.join(work, "log.jsonl");
const sent = (method: string) => (fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []).filter((r) => r.method === method);
afterEach(() => {
  agyCommand.override = null;
  fs.rmSync(logFile, { force: true });
});

const args = (prompt: string, mode: EngineArgs["mode"], confirm = vi.fn(async () => "allow" as const)): EngineArgs => ({
  model: { value: "gemini-helium", label: "Gemini Helium", company: "Google" },
  prompt,
  cwd: work,
  machine: "Home PC",
  mode,
  context: "prompt",
  conversationId: null,
  transcript: null,
  agentsUrl: null,
  confirm,
  events: { step: () => {}, stepDone: vi.fn(), line: () => {}, file: () => {} },
});

describe("a Gemini agent", () => {
  it("made stricter while it starts, it works in the stricter mode: Plan refuses what Auto would let through", async () => {
    agyCommand.override = { exe: process.execPath, args: [fake], env: { FAKE_AGY_LOG: logFile, FAKE_AGY_NEW_MS: "400" } };
    const a = args("mcp 1", "auto");
    const run = agyEngine()(a);
    await vi.waitFor(() => expect(sent("session/new")).toHaveLength(1), 8000);
    run.setMode!("plan");
    expect((await run.done).status).toBe("finished");
    expect(sent("session/set_mode").map((r) => r.params.modeId)).toEqual([agyMode("plan")]);
    expect(a.events.stepDone).toHaveBeenCalledWith("call_mcp_0", true);
  }, 15_000);

  it("in Auto an MCP tool goes ahead, as before", async () => {
    agyCommand.override = { exe: process.execPath, args: [fake], env: { FAKE_AGY_LOG: logFile } };
    const a = args("mcp 1", "auto");
    await agyEngine()(a).done;
    expect(a.events.stepDone).toHaveBeenCalledWith("call_mcp_0", false);
  }, 15_000);

  it("a spent quota is a usage limit (so its task can move on)", async () => {
    agyCommand.override = { exe: process.execPath, args: [fake], env: { FAKE_AGY_LOG: logFile } };
    expect(await agyEngine()(args("quota", "auto")).done).toMatchObject({ status: "failed", error: { kind: "limit" } });
  }, 15_000);
});
