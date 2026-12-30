// Bringing a PC's earlier Claude Code and Codex chats into a workspace (main/import-chats.ts),
// from made-up folders: what's counted, what's copied or converted, and what's left alone.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { zstdCompressSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { cleanTitle, convertCodexSession, importChats, importPlan } from "../src/main/import-chats";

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

const ID5 = "01a2811d-fc5c-7e53-aeee-20df51170081";
const ID6 = "01a2811d-fc5c-7e53-aeee-20df51170082";

/** Codex's own chat list, as its state database keeps it. */
function codexList(home: string, rows: { id: string; file: string; title?: string; name?: string; archived?: boolean; threadSource?: string; typed?: boolean }[]) {
  const db = new DatabaseSync(path.join(home, "state_5.sqlite"));
  db.exec("CREATE TABLE threads (id TEXT, rollout_path TEXT, title TEXT, name TEXT, archived INTEGER, thread_source TEXT, source TEXT, originator TEXT, has_user_event INTEGER)");
  const add = db.prepare("INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  for (const r of rows) add.run(r.id, r.file, r.title ?? "", r.name ?? null, r.archived ? 1 : 0, r.threadSource ?? "user", "vscode", "Codex Desktop", r.typed === false ? 0 : 1);
  db.close();
}

/** Where a chat was written (the project folder's name depends on the system the tests run on). */
const written = (to: string, id: string) => {
  const hit = fs.readdirSync(path.join(to, "projects"), { recursive: true }).map(String).find((f) => f.endsWith(`${id}.jsonl`));
  return hit ? path.join(to, "projects", hit) : path.join(to, "projects", "(none)", `${id}.jsonl`);
};
const packedFile = (sessions: string, id: string) => path.join(sessions, fs.readdirSync(sessions, { recursive: true }).map(String).find((f) => f.endsWith(`${id}.jsonl.zst`))!);
const titleOf = (file: string) => fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((e) => e.type === "ai-title")?.aiTitle;

describe("importing earlier chats", () => {
  it("names chats as Codex does, leaves out what Codex has archived or keeps as a helper, and finds chats kept outside its sessions folder", async () => {
    const root = tmp();
    const home = path.join(root, "codex");
    const sessions = path.join(home, "sessions");
    const named = codexSession(sessions, ID1);
    const tagged = codexSession(sessions, ID2);
    const archived = codexSession(sessions, ID3);
    const helper = codexSession(sessions, ID4);
    const elsewhere = codexSession(path.join(root, "other-place"), ID5);
    const unnamed = codexSession(sessions, ID6);
    fs.writeFileSync(path.join(home, "session_index.jsonl"), line({ id: ID1, thread_name: "Old name" }) + "\n" + line({ id: ID1, thread_name: "Exclusive Gulets SEO" }) + "\n");
    codexList(home, [
      { id: ID1, file: named, title: "List the files" },
      { id: ID2, file: tagged, title: "<realtime_delegation> <input>Exclusive Wallet CRM</input>" },
      { id: ID3, file: archived, name: "Archived one", archived: true },
      { id: ID4, file: helper, threadSource: "subagent" },
      { id: ID5, file: elsewhere, name: "Kept elsewhere" },
      { id: ID6, file: unnamed, title: "# Files mentioned by the user: ## codex-clipboard.png" },
    ]);
    const to = path.join(root, "w");
    expect(await importChats({ toClaudeDir: to, claude: false, codex: true, folders: null, version: "t", from: { codexSessions: sessions } })).toEqual({ claude: 0, codex: 4, skipped: 0 });
    const out = (id: string) => written(to, id);
    expect(titleOf(out(ID1))).toBe("Exclusive Gulets SEO");
    expect(titleOf(out(ID2))).toBe("Exclusive Wallet CRM");
    expect(titleOf(out(ID5))).toBe("Kept elsewhere");
    // No name Codex gave it: the app titles it from what you typed, as before.
    expect(titleOf(out(ID6))).toBeUndefined();
    expect(fs.existsSync(out(ID3)) || fs.existsSync(out(ID4))).toBe(false);
  });

  it("gives a chat brought over earlier its Codex name, once, and never over a title it already has", async () => {
    const root = tmp();
    const home = path.join(root, "codex");
    const sessions = path.join(home, "sessions");
    codexSession(sessions, ID1);
    codexSession(sessions, ID2);
    const to = path.join(root, "w");
    const from = { codexSessions: sessions };
    await importChats({ toClaudeDir: to, claude: false, codex: true, folders: null, version: "t", from });
    const out = (id: string) => written(to, id);
    fs.appendFileSync(out(ID2), line({ type: "custom-title", customTitle: "My own name", sessionId: ID2 }) + "\n");
    fs.writeFileSync(path.join(home, "session_index.jsonl"), line({ id: ID1, thread_name: "Review reported issues" }) + "\n" + line({ id: ID2, thread_name: "Codex's name" }) + "\n");
    expect(await importChats({ toClaudeDir: to, claude: false, codex: true, folders: null, version: "t", from })).toEqual({ claude: 0, codex: 0, skipped: 0 });
    expect(titleOf(out(ID1))).toBe("Review reported issues");
    expect(titleOf(out(ID2))).toBeUndefined();
    await importChats({ toClaudeDir: to, claude: false, codex: true, folders: null, version: "t", from });
    expect(fs.readFileSync(out(ID1), "utf8").match(/"ai-title"/g)).toHaveLength(1);
  });

  it("trusts Codex's list that you typed in a chat (its start may be all a pasted picture), and reads only real session files it names", async () => {
    const root = tmp();
    const home = path.join(root, "codex");
    const sessions = path.join(home, "sessions");
    // A big pasted picture before the first typed message: past what the start of the file shows.
    const late = codexSession(sessions, ID1);
    const rows = fs.readFileSync(late, "utf8").split("\n");
    const picture = line({ timestamp: "2026-12-01T10:00:01.500Z", type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_image", image_url: "data:image/png;base64," + "A".repeat(4_500_000) }] } });
    rows.splice(3, 0, picture);
    fs.writeFileSync(late, rows.join("\n"));
    const unlisted = codexSession(path.join(root, "copy"), ID2);
    fs.copyFileSync(late, unlisted);
    const odd = path.join(root, "notes.jsonl");
    fs.copyFileSync(codexSession(path.join(root, "x"), ID3), odd);
    codexList(home, [
      { id: ID1, file: late, name: "Long screenshot chat" },
      { id: ID3, file: odd, name: "Not a session file" },
    ]);
    fs.writeFileSync(path.join(home, "session_index.jsonl"), line({ id: ID1, thread_name: "Newer name", updated_at: "2026-12-02T00:00:00Z" }) + "\n" + line({ id: ID1, thread_name: "Older name", updated_at: "2026-12-01T00:00:00Z" }) + "\n");
    const plan = await importPlan({ codexSessions: sessions });
    expect(plan.codex?.chats).toBe(1);
    const to = path.join(root, "w");
    expect(await importChats({ toClaudeDir: to, claude: false, codex: true, folders: null, version: "t", from: { codexSessions: sessions } })).toEqual({ claude: 0, codex: 1, skipped: 0 });
    expect(titleOf(written(to, ID1))).toBe("Newer name");
    expect(fs.existsSync(written(to, ID3))).toBe(false);
    // Without Codex's list (or with one that says nothing was typed), the rest of the file is read.
    expect((await importPlan({ codexSessions: path.join(root, "copy") })).codex?.chats).toBe(1);
  });

  it("finds what you typed on the same line as a big pasted picture, with no help from Codex's list", async () => {
    const root = tmp();
    const sessions = path.join(root, "codex", "sessions");
    const file = codexSession(sessions, ID1, { typed: false });
    const rows = fs.readFileSync(file, "utf8").split("\n");
    rows.splice(3, 0, line({ timestamp: "2026-12-01T10:00:01.500Z", type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_image", image_url: "data:image/png;base64," + "A".repeat(5_000_000) }, { type: "input_text", text: "What's wrong with this \"page\"?" }] } }));
    fs.writeFileSync(file, rows.join("\n"));
    expect((await importPlan({ codexSessions: sessions })).codex?.chats).toBe(1);
  });

  it("brings a chat of any size over, written a line at a time, with what it said and its name", async () => {
    const root = tmp();
    const sessions = path.join(root, "codex", "sessions");
    const file = codexSession(sessions, ID1);
    // A long chat: thousands of replies after the first message (several MB of transcript).
    const more = Array.from({ length: 3000 }, (_, i) => line({ timestamp: "2026-12-01T10:01:00.000Z", type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: `Reply ${i} ` + "x".repeat(2000) }] } }));
    fs.appendFileSync(file, more.join("\n") + "\n");
    fs.writeFileSync(path.join(root, "codex", "session_index.jsonl"), line({ id: ID1, thread_name: "A long one" }) + "\n");
    const to = path.join(root, "w");
    expect(await importChats({ toClaudeDir: to, claude: false, codex: true, folders: null, version: "t", from: { codexSessions: sessions } })).toEqual({ claude: 0, codex: 1, skipped: 0 });
    const out = written(to, ID1);
    const rows = fs.readFileSync(out, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    expect(rows[0]).toMatchObject({ type: "ai-title", aiTitle: "A long one" });
    expect(rows.filter((r) => r.type === "assistant").length).toBeGreaterThan(3000);
    expect(JSON.stringify(rows.at(-1))).toContain("Reply 2999");
    // No leftovers from writing it.
    expect(fs.readdirSync(path.dirname(out)).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("reads the chats Codex keeps compressed like any other, each once, whichever name its list has for the file", async () => {
    const root = tmp();
    const home = path.join(root, "codex");
    const sessions = path.join(home, "sessions");
    const pack = (file: string, keep = false) => {
      // (In two pieces, as a file that was added to is.)
      const b = fs.readFileSync(file);
      fs.writeFileSync(`${file}.zst`, Buffer.concat([zstdCompressSync(b.subarray(0, 700)), zstdCompressSync(b.subarray(700))]));
      if (!keep) fs.rmSync(file);
    };
    const plain = codexSession(path.join(root, "plain"), ID1);
    pack(codexSession(sessions, ID1));
    pack(codexSession(sessions, ID2), true); // being compressed right now: both are there
    codexSession(sessions, ID3);
    const old = codexSession(path.join(root, "elsewhere"), ID4);
    pack(old);
    // Nothing typed until after a picture larger than the part of a file that is read first.
    const late = codexSession(sessions, ID5, { typed: false });
    fs.appendFileSync(late, ["A".repeat(6 * 1024 * 1024), ""].map((data) => line({ type: "response_item", payload: { type: "message", role: "user", content: data ? [{ type: "input_image", image_url: data }] : [{ type: "input_text", text: "What is this?" }] } })).join("\n") + "\n");
    pack(late);
    // One that is damaged: left out, and the rest come over.
    const bad = codexSession(sessions, ID6);
    pack(bad);
    const b = fs.readFileSync(`${bad}.zst`);
    fs.writeFileSync(`${bad}.zst`, b.subarray(0, b.length - 60));
    codexList(home, [{ id: ID1, file: path.join(sessions, "gone.jsonl"), name: "Packed" }, { id: ID4, file: old, name: "Elsewhere" }]);
    const from = { codexSessions: sessions, claudeProjects: path.join(root, "none") };
    const to = path.join(root, "to");
    const done = await importChats({ toClaudeDir: to, claude: false, codex: true, folders: null, version: "test", from });
    expect(done).toMatchObject({ codex: 5 });
    expect(fs.existsSync(written(to, ID6))).toBe(false);
    expect(titleOf(written(to, ID1))).toBe("Packed");
    expect(titleOf(written(to, ID4))).toBe("Elsewhere");
    expect(fs.readFileSync(written(to, ID5), "utf8")).toContain("What is this?");
    // Word for word what the same chat gives uncompressed (but for the entries' own ids).
    const said = (e: { type?: string; message?: unknown }) => [e.type, (e.message as { content?: unknown })?.content ?? null].map((x) => JSON.stringify(x).replace(/toolu_\w+|"(id|tool_use_id)":"[^"]*"/g, ""));
    expect((await convertCodexSession(packedFile(sessions, ID1), ID1, "t")).map(said)).toEqual((await convertCodexSession(plain, ID1, "t")).map(said));
    expect(fs.readdirSync(path.dirname(written(to, ID1))).filter((f) => !f.endsWith(".jsonl"))).toEqual([]);
  });

  it("counts a chat once when Codex's list names its file another way (Windows' short and long names)", async () => {
    const root = tmp();
    const home = path.join(root, "codex");
    const sessions = path.join(home, "sessions");
    const file = codexSession(sessions, ID1);
    const elsewhere = path.join(root, "elsewhere", path.basename(file));
    fs.mkdirSync(path.dirname(elsewhere), { recursive: true });
    fs.copyFileSync(file, elsewhere);
    codexList(home, [{ id: ID1, file: elsewhere, name: "Once" }]);
    expect((await importPlan({ codexSessions: sessions }))?.codex?.chats).toBe(1);
  });

  it("keeps an enormous step output short (as every converted step is), so a big chat stays one that syncs", async () => {
    const root = tmp();
    const sessions = path.join(root, "codex", "sessions");
    const file = codexSession(sessions, ID1);
    fs.appendFileSync(file, line({ type: "response_item", payload: { type: "function_call", name: "shell", arguments: JSON.stringify({ command: ["cat", "big.log"] }), call_id: "c9" } }) + "\n" + line({ type: "response_item", payload: { type: "function_call_output", call_id: "c9", output: "START" + "y".repeat(6 * 1024 * 1024) } }) + "\n");
    const entries = await convertCodexSession(file, ID1, "t");
    const out = JSON.stringify(entries.at(-1)?.message?.content);
    expect(out).toContain("START");
    expect(out.length).toBeLessThan(100_000);
  });

  it("cleans Codex's markers out of a title, and gives none for a message Codex wrote itself", () => {
    expect(cleanTitle("<realtime_delegation> <input>Yeah, go on then. Can you check it?")).toBe("Yeah, go on then. Can you check it?");
    expect(cleanTitle("# Files mentioned by the user: ## codex-clipboard.png")).toBe("");
    expect(cleanTitle("x".repeat(300))).toHaveLength(120);
    expect(cleanTitle(null)).toBe("");
  });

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
    const original = path.join(projects, "C--work-site", CL1 + ".jsonl");
    const bytes = fs.readFileSync(original);
    const syncHome = path.join(root, "sync");
    const to = path.join(root, "workspace-claude");
    const from = { claudeProjects: projects, codexSessions: sessions };
    expect(await importChats({ toClaudeDir: to, syncHome, claude: true, codex: true, folders: ["C:\\work\\site"], version: "t", from })).toEqual({ claude: 1, codex: 1, skipped: 0 });
    expect(fs.existsSync(path.join(to, "projects", "C--work-site", `${CL1}.jsonl`))).toBe(true);
    expect(fs.existsSync(path.join(to, "projects", "C--home"))).toBe(false);
    const converted = fs.readdirSync(path.join(to, "projects"), { recursive: true }).map(String).filter((f) => f.endsWith(`${ID1}.jsonl`));
    expect(converted).toHaveLength(1);
    expect(fs.readFileSync(written(to, ID1), "utf8").trim().split("\n").every((l) => l.includes('"type":"ai-title"') || l.includes('"chatImport":true'))).toBe(true);
    expect(fs.readFileSync(codexFile, "utf8")).toBe(before);
    expect(fs.readFileSync(original)).toEqual(bytes);
    expect(fs.readFileSync(written(to, CL1))).toEqual(bytes);
    expect(JSON.parse(fs.readFileSync(path.join(syncHome, "chat-imports.json"), "utf8")).ids).toEqual([CL1]);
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

  it("never brings a private chat, nor what was branched from it, to another workspace", async () => {
    const root = tmp();
    const projects = path.join(root, "claude", "projects");
    const sessions = path.join(root, "codex", "sessions");
    const [secret, open, branch, second, listed] = [1, 2, 3, 4, 5].map((n) => `aaaaaaaa-0000-4000-8000-00000000000${n}`);
    for (const id of [secret, open]) claudeChat(projects, "C--work", id, "C:\\work");
    const branched = (id: string, from: string) => fs.writeFileSync(path.join(projects, "C--work", `${id}.jsonl`), line({ type: "user", cwd: "C:\\work", sessionId: id, forkedFrom: { sessionId: from, messageUuid: secret }, message: { role: "user", content: "hi" } }) + "\n");
    branched(second, branch);
    branched(branch, secret);
    codexSession(sessions, listed);
    codexSession(sessions, ID1);
    const except = new Set([secret, listed]);
    const from = { claudeProjects: projects, codexSessions: sessions };
    const plan = await importPlan(from, undefined, except);
    expect([plan.claude?.chats, plan.codex?.chats]).toEqual([1, 1]);
    const to = path.join(root, "w");
    expect(await importChats({ toClaudeDir: to, claude: true, codex: true, folders: null, version: "t", from, except })).toEqual({ claude: 1, codex: 1, skipped: 0 });
    expect(fs.readdirSync(path.join(to, "projects", "C--work"))).toEqual([`${open}.jsonl`]);
    // Nobody can say which are private: none.
    expect((await importPlan(from, undefined, null)).claude?.chats ?? 0).toBe(0);
    await expect(importChats({ toClaudeDir: path.join(root, "w2"), claude: true, codex: true, folders: null, version: "t", from, except: null })).rejects.toThrow(/private chats/);
    expect(fs.existsSync(path.join(root, "w2"))).toBe(false);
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
