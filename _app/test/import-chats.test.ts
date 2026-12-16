// Bringing a PC's earlier Claude Code and Codex chats into a workspace (main/import-chats.ts),
// from made-up folders: what's counted, what's copied or converted, and what's left alone.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { convertCodexSession, importChats, importPlan } from "../src/main/import-chats";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "import-chats-"));
const line = (o: unknown) => JSON.stringify(o);

function codexSession(dir: string, id: string, opts: { originator?: string; threadSource?: string; cwd?: string; typed?: boolean } = {}) {
  const day = path.join(dir, "2026", "12", "01");
  fs.mkdirSync(day, { recursive: true });
  const cwd = opts.cwd ?? "C:\\work\\site";
  const lines = [
    line({ timestamp: "2026-12-01T10:00:00.000Z", type: "session_meta", payload: { id, timestamp: "2026-12-01T10:00:00.000Z", cwd, originator: opts.originator ?? "codex_cli_rs", source: "cli", thread_source: opts.threadSource ?? "user" } }),
    line({ timestamp: "2026-12-01T10:00:01.000Z", type: "turn_context", payload: { cwd, model: "gpt-6.3" } }),
    line({ timestamp: "2026-12-01T10:00:01.000Z", type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>\n<cwd>x</cwd>\n</environment_context>" }] } }),
    ...(opts.typed === false ? [] : [line({ timestamp: "2026-12-01T10:00:02.000Z", type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "List the files" }] } })]),
    line({ timestamp: "2026-12-01T10:00:03.000Z", type: "response_item", payload: { type: "reasoning", encrypted_content: "x" } }),
    line({ timestamp: "2026-12-01T10:00:04.000Z", type: "response_item", payload: { type: "function_call", name: "shell", arguments: JSON.stringify({ command: ["ls", "-la"] }), call_id: "c1" } }),
    line({ timestamp: "2026-12-01T10:00:05.000Z", type: "response_item", payload: { type: "function_call_output", call_id: "c1", output: "a.txt\nb.txt" } }),
    line({ timestamp: "2026-12-01T10:00:06.000Z", type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Two files: a.txt and b.txt." }] } }),
  ];
  const file = path.join(day, `rollout-2026-12-01T10-00-00-${id}.jsonl`);
  fs.writeFileSync(file, lines.join("\n") + "\n");
  return file;
}

function claudeChat(projects: string, folderName: string, id: string, cwd: string) {
  const dir = path.join(projects, folderName);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), line({ type: "user", cwd, sessionId: id, message: { role: "user", content: "hi" } }) + "\n");
}

const ID1 = "01a2811d-fc5c-7e53-aeee-20df51170077";
const ID2 = "01a2811d-fc5c-7e53-aeee-20df51170078";
const ID3 = "01a2811d-fc5c-7e53-aeee-20df51170079";
const ID4 = "01a2811d-fc5c-7e53-aeee-20df51170080";
const CL1 = "11111111-2222-3333-4444-555555555555";
const CL2 = "11111111-2222-3333-4444-666666666666";

describe("importing earlier chats", () => {
  it("counts Codex sessions you had (not the app's own, Codex's helpers, or ones with nothing typed) and Claude Code's", async () => {
    const root = tmp();
    const sessions = path.join(root, "codex", "sessions");
    codexSession(sessions, ID1);
    codexSession(sessions, ID2, { originator: "conversations" });
    codexSession(sessions, ID3, { threadSource: "subagent" });
    codexSession(sessions, ID4, { typed: false });
    const projects = path.join(root, "claude", "projects");
    claudeChat(projects, "C--work-site", CL1, "C:\\work\\site");
    claudeChat(projects, "C--home", CL2, "C:\\home");
    const plan = await importPlan({ claudeProjects: projects, codexSessions: sessions });
    expect(plan.codex).toMatchObject({ chats: 1, projects: [{ folder: "C:\\work\\site", chats: 1 }], since: "2026-12-01T10:00:00.000Z" });
    expect(plan.claude?.chats).toBe(2);
    expect(plan.claude?.projects.map((p) => p.folder).sort()).toEqual(["C:\\home", "C:\\work\\site"]);
  });

  it("writes a Codex session as a Claude Code transcript: typed messages, the steps, the reply, with their own times", async () => {
    const root = tmp();
    const file = codexSession(root, ID1);
    const entries = await convertCodexSession(file, ID1, "test");
    expect(entries.map((e) => e.type)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(entries[0].message?.content).toBe("List the files");
    expect(JSON.stringify(entries)).not.toContain("environment_context");
    const use = (entries[1].message?.content as { type: string; name: string; input: { command: string } }[])[0];
    expect(use).toMatchObject({ type: "tool_use", name: "Bash", input: { command: "ls -la" } });
    expect(JSON.stringify(entries[2].message?.content)).toContain("a.txt");
    expect(entries[3]).toMatchObject({ codex: { threadId: ID1, model: "gpt-6.3" }, timestamp: "2026-12-01T10:00:06.000Z" });
    // Each entry follows the one before.
    for (let i = 1; i < entries.length; i++) expect(entries[i].parentUuid).toBe(entries[i - 1].uuid);
  });

  it("brings the chosen projects over once, leaving the originals and other projects alone", async () => {
    const root = tmp();
    const sessions = path.join(root, "codex", "sessions");
    const codexFile = codexSession(sessions, ID1);
    const projects = path.join(root, "claude", "projects");
    claudeChat(projects, "C--work-site", CL1, "C:\\work\\site");
    claudeChat(projects, "C--home", CL2, "C:\\home");
    const before = fs.readFileSync(codexFile, "utf8");
    const to = path.join(root, "workspace-claude");
    const from = { claudeProjects: projects, codexSessions: sessions };
    expect(await importChats({ toClaudeDir: to, claude: true, codex: true, folders: ["C:\\work\\site"], version: "t", from })).toEqual({ claude: 1, codex: 1, skipped: 0 });
    expect(fs.existsSync(path.join(to, "projects", "C--work-site", `${CL1}.jsonl`))).toBe(true);
    expect(fs.existsSync(path.join(to, "projects", "C--home"))).toBe(false);
    const converted = fs.readdirSync(path.join(to, "projects"), { recursive: true }).map(String).filter((f) => f.endsWith(`${ID1}.jsonl`));
    expect(converted).toHaveLength(1);
    expect(fs.readFileSync(codexFile, "utf8")).toBe(before);
    // Again: nothing new.
    expect(await importChats({ toClaudeDir: to, claude: true, codex: true, folders: null, version: "t", from })).toEqual({ claude: 1, codex: 0, skipped: 0 });
  });

  it("only the sources asked for", async () => {
    const root = tmp();
    const sessions = path.join(root, "codex", "sessions");
    codexSession(sessions, ID1);
    const projects = path.join(root, "claude", "projects");
    claudeChat(projects, "C--home", CL2, "C:\\home");
    const to = path.join(root, "w");
    expect(await importChats({ toClaudeDir: to, claude: false, codex: true, folders: null, version: "t", from: { claudeProjects: projects, codexSessions: sessions } })).toEqual({ claude: 0, codex: 1, skipped: 0 });
  });

  it("keeps a typed message that starts with a tag, and writes steps where they happened, with failures marked", async () => {
    const root = tmp();
    const day = path.join(root, "2026", "12", "02");
    fs.mkdirSync(day, { recursive: true });
    const rows = [
      { timestamp: "2026-12-02T09:00:00.000Z", type: "session_meta", payload: { id: ID2, cwd: "C:\\x", originator: "codex_cli_rs" } },
      { timestamp: "2026-12-02T09:00:01.000Z", type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "<div>Why is this red?</div>" }] } },
      { timestamp: "2026-12-02T09:00:02.000Z", type: "response_item", payload: { type: "function_call", name: "shell", arguments: JSON.stringify({ command: ["npm", "test"] }), call_id: "a" } },
      { timestamp: "2026-12-02T09:00:03.000Z", type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Running the tests." }] } },
      { timestamp: "2026-12-02T09:00:04.000Z", type: "response_item", payload: { type: "function_call_output", call_id: "a", output: JSON.stringify({ output: "1 failed", metadata: { exit_code: 1 } }) } },
    ];
    const file = path.join(day, `rollout-x-${ID2}.jsonl`);
    fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
    const entries = await convertCodexSession(file, ID2, "t");
    expect(entries[0].message?.content).toBe("<div>Why is this red?</div>");
    const kinds = entries.map((e) => (typeof e.message?.content === "string" ? "text" : (e.message?.content as { type: string }[])[0].type));
    expect(kinds).toEqual(["text", "tool_use", "text", "tool_result"]);
    expect(entries.map((e) => e.timestamp)).toEqual(rows.slice(1).map((r) => r.timestamp));
    expect((entries[3].message?.content as { is_error?: boolean; content: string }[])[0]).toMatchObject({ is_error: true, content: "1 failed" });
  });

  it("gives a stopped step its outcome before the next message, and reads a failure Codex states in words", async () => {
    const root = tmp();
    const rows = [
      { timestamp: "2026-12-03T09:00:00.000Z", type: "session_meta", payload: { id: ID3, cwd: "C:\\x", originator: "codex_cli_rs" } },
      { timestamp: "2026-12-03T09:00:01.000Z", type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Build it" }] } },
      { timestamp: "2026-12-03T09:00:02.000Z", type: "response_item", payload: { type: "function_call", name: "exec_command", arguments: JSON.stringify({ cmd: "npm run build" }), call_id: "s" } },
      { timestamp: "2026-12-03T09:00:03.000Z", type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Stop, try the tests" }] } },
      { timestamp: "2026-12-03T09:00:04.000Z", type: "response_item", payload: { type: "function_call", name: "exec_command", arguments: JSON.stringify({ cmd: "npm test" }), call_id: "t" } },
      { timestamp: "2026-12-03T09:00:05.000Z", type: "response_item", payload: { type: "function_call_output", call_id: "t", output: "Process exited with code 2\nOutput:\n3 failed" } },
    ];
    const file = path.join(root, `rollout-y-${ID3}.jsonl`);
    fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
    const entries = await convertCodexSession(file, ID3, "t");
    const kinds = entries.map((e) => (typeof e.message?.content === "string" ? "text" : (e.message?.content as { type: string }[])[0].type));
    expect(kinds).toEqual(["text", "tool_use", "tool_result", "text", "tool_use", "tool_result"]);
    expect((entries[2].message?.content as { is_error?: boolean }[])[0].is_error).toBe(true);
    expect((entries[5].message?.content as { is_error?: boolean }[])[0].is_error).toBe(true);
  });

  it("leaves out a chat that can't be read and brings the rest", async () => {
    const root = tmp();
    const sessions = path.join(root, "codex", "sessions");
    codexSession(sessions, ID1);
    // A folder named like a session: reading it fails.
    fs.mkdirSync(path.join(sessions, "2026", "12", "01", `rollout-2026-12-01T11-00-00-${ID2}.jsonl`), { recursive: true });
    const projects = path.join(root, "claude", "projects");
    const r = await importChats({ toClaudeDir: path.join(root, "w"), claude: false, codex: true, folders: null, version: "t", from: { claudeProjects: projects, codexSessions: sessions } });
    expect(r.codex).toBe(1);
  });
});
