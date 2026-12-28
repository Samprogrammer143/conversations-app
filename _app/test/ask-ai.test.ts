// Sorting with whichever AI is here: Codex and Antigravity (their stand-ins), and who is asked next.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.CONVERSATIONS_DATA_DIR = require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "ask-ai-"));
});
vi.mock("../src/main/log", () => ({ log: () => {} }));
const { askCodex, askFirst, askGemini, modelFor } = await import("../src/main/ask-ai");
const { codexHub } = await import("../src/main/codex/server");
const { forgetCodexModels } = await import("../src/main/codex/models");
const { agyCommand } = await import("../src/main/antigravity/session");
type Answer = Awaited<ReturnType<typeof askCodex>>;

const dir = path.join(process.env.CONVERSATIONS_DATA_DIR!, "ask");
const helper = (f: string) => path.join(import.meta.dirname, "helpers", f);
const logFile = path.join(process.env.CONVERSATIONS_DATA_DIR!, "log.jsonl");
const sent = (method: string) => fs.readFileSync(logFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((m) => m.method === method).map((m) => m.params);
const codex = (env = {}) => {
  codexHub.stop();
  forgetCodexModels();
  codexHub.command = { exe: process.execPath, args: [helper("fake-codex.mjs")] };
  codexHub.env = { ...process.env, CODEX_HOME: fs.mkdtempSync(path.join(os.tmpdir(), "ask-codex-")), FAKE_CODEX_LOG: logFile, ...env };
};
const agy = (env = {}) => void (agyCommand.override = { exe: process.execPath, args: [helper("fake-agy.mjs")], env: { FAKE_AGY_LOG: logFile, ...env } });
afterEach(() => {
  codexHub.stop();
  agyCommand.override = null;
  fs.rmSync(logFile, { force: true });
});

describe("Codex", () => {
  it("answers, in a thread that isn't kept, with no tools, files, web or servers of yours", async () => {
    codex();
    fs.writeFileSync(path.join(codexHub.env.CODEX_HOME!, "config.toml"), '[mcp_servers.mine]\ncommand = "x"\n');
    expect(await askCodex(dir, "Be brief", "where")).toEqual({ text: "echo: where" });
    const [t] = sent("thread/start");
    expect(t).toMatchObject({ model: "gpt-6-luna", ephemeral: true, sandbox: "read-only", baseInstructions: "Be brief", cwd: dir, config: { web_search: "disabled", project_doc_max_bytes: 0, mcp_servers: { mine: { enabled: false } } } });
    expect(t.config.features).toMatchObject({ shell_tool: false, apps: false, plugins: false });
  });
  it("reaching for a tool ends its turn; a limit and no sign-in are told apart", async () => {
    codex();
    expect(await askCodex(dir, "", "approve dir")).toMatchObject({ kind: "other" });
    expect(await askCodex(dir, "", "quota")).toEqual({ problem: "ChatGPT’s usage limit is reached", kind: "limit" });
    codex({ FAKE_CODEX_SIGNED_OUT: "1" });
    expect(await askCodex(dir, "", "where")).toEqual({ problem: "ChatGPT isn’t signed in", kind: "missing" });
  });
});

describe("Gemini", () => {
  it("answers, with no servers, and is closed after", async () => {
    agy();
    expect(await askGemini(dir, "Be brief", "where")).toEqual({ text: "echo: where" });
    expect(sent("session/new")[0]).toEqual({ cwd: dir, mcpServers: [] });
    expect(sent("session/prompt")[0].prompt[0].text).toContain("Be brief");
  });
  it("reaching for a tool ends its turn; a limit and no sign-in are told apart", async () => {
    agy();
    expect(await askGemini(dir, "", "approve dir")).toMatchObject({ kind: "other" });
    expect(await askGemini(dir, "", "quota")).toEqual({ problem: "Gemini’s usage limit is reached", kind: "limit" });
    agy({ FAKE_AGY_SIGNED_OUT: "1" });
    expect(await askGemini(dir, "", "where")).toEqual({ problem: "Google isn’t signed in", kind: "missing" });
  });
});

describe("who is asked", () => {
  const says = (a: Answer) => async () => a;
  const missing: Answer = { problem: "Claude isn’t signed in", kind: "missing" };
  const limit: Answer = { problem: "Claude’s usage limit is reached", kind: "limit" };
  it("the first that's here", async () => {
    expect(await askFirst([["Anthropic", says(missing)], ["OpenAI", says({ text: "a" })], ["Google", says({ text: "b" })]], "", "", () => true)).toEqual({ text: "a", who: "ChatGPT" });
    expect(await askFirst([["Anthropic", says(missing)], ["OpenAI", says(missing)], ["Google", says({ text: "b" })]], "", "", () => false)).toEqual({ text: "b", who: "Gemini" });
    expect(await askFirst([["Anthropic", says(missing)]], "", "", () => true)).toEqual({ problem: "No AI is signed in here" });
  });
  it("at a limit the next, only while chats may switch then too", async () => {
    const both: Parameters<typeof askFirst>[0] = [["Anthropic", says(limit)], ["OpenAI", says({ text: "a" })]];
    expect(await askFirst(both, "", "", () => true)).toMatchObject({ who: "ChatGPT" });
    expect(await askFirst(both, "", "", () => false)).toEqual({ problem: "Claude’s usage limit is reached" });
    const quiet: Answer = { problem: "Claude didn’t answer", kind: "other" };
    expect(await askFirst([["Anthropic", says(quiet)], ["OpenAI", says({ text: "a" })]], "", "", () => false)).toEqual({ problem: "Claude didn’t answer" });
    expect(await askFirst([["Anthropic", says(limit)], ["OpenAI", says(missing)]], "", "", () => true)).toEqual({ problem: "Claude’s usage limit is reached" });
  });
  it("a model as able as Opus, the newest; else the most capable there is", () => {
    const m = (value: string, label: string, company: "OpenAI" | "Google") => ({ value, label, hint: "", current: true, company });
    const all = [m("gpt-6-luna", "GPT-6 Luna", "OpenAI"), m("gpt-6-sol", "GPT-6 Sol", "OpenAI"), m("gpt-6.3-astra", "GPT-6.3 Astra", "OpenAI"), m("gpt-6.2-sol", "GPT-6.2 Sol", "OpenAI"), m("gemini-carbon", "Gemini Carbon", "Google")];
    expect([modelFor("OpenAI", all), modelFor("Google", all), modelFor("OpenAI", all.slice(0, 1)), modelFor("Google", [])]).toEqual(["gpt-6.2-sol", "gemini-carbon", "gpt-6-luna", null]);
  });
});
