import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { zstdCompressSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { importId, locations, Reader } from "../src/main/chat-import/reader";
import type { Preview } from "../src/main/chat-import/sources";
import { claudeHandover, historyFor, lastReplyModel, readEntries, toTurns } from "../src/main/codex/history";
import { earlierChats } from "../src/main/first-run/earlier";
import { importChats, importPlan, rankedChatFolders, rememberClaudeImports } from "../src/main/import-chats";
import { parseTranscript } from "../src/main/index/parse";
import { openDb } from "../src/main/index/db";
import { Indexer } from "../src/main/index/indexer";
import { sidebarData } from "../src/main/index/queries";
import type { OtherSource } from "../src/shared/chat-import";

let home: string;
let project: string;
let target: string;
let preview: Preview;
const timestamp = "2026-05-01T12:00:00.000Z";
const json = (value: unknown) => JSON.stringify(value);
const lines = (...rows: unknown[]) => rows.map(json).join("\n") + "\n";

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "migration-"));
  project = path.join(home, "Site A");
  target = path.join(home, "target");
  preview = { roots: locations(home, {}), chats: new Map() };
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const from = () => ({ claudeProjects: path.join(home, "old"), codexSessions: path.join(home, ".codex", "sessions"), preview, destination: target });
const plan = (except = new Set<string>()) => importPlan(from(), undefined, except);
const run = (others: OtherSource[], folders: string[] | null = null, except = new Set<string>()) =>
  importChats({ toClaudeDir: target, claude: false, codex: false, folders, version: "test", from: from(), others, except });
function file(name: string, body: string) {
  const f = path.resolve(home, name);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, body);
  return f;
}
function database(name: string, setup: (db: DatabaseSync) => void) {
  const db = new DatabaseSync(file(name, ""));
  try {
    setup(db);
  } finally {
    db.close();
  }
}
function output(source: OtherSource, key: string) {
  const id = importId(source, key);
  const files = fs.readdirSync(target, { recursive: true }).map(String).filter((f) => f.endsWith(id + ".jsonl"));
  expect(files).toHaveLength(1);
  return path.join(target, files[0]);
}
const texts = (source: OtherSource, key: string) => toTurns(readEntries(output(source, key))).map((m) => m.text);

function agy(id: string, prompt: string, folder = project) {
  const logs = `.gemini/antigravity-cli/brain/${id}/.system_generated/logs/`;
  const input = { source: "USER_EXPLICIT", created_at: timestamp, content: `<USER_REQUEST>${prompt}</USER_REQUEST><ADDITIONAL_METADATA>${json({ cwd: folder })}</ADDITIONAL_METADATA>` };
  const reply = { source: "MODEL", type: "PLANNER_RESPONSE", model: "gemini-3", content: "Answer" };
  file(logs + "transcript.jsonl", lines(input, { ...reply, content: "short" }));
  return file(logs + "transcript_full.jsonl", lines(input, { source: "SYSTEM", content: "secret" }, { ...reply, type: "RUN_COMMAND", content: "output" }, reply));
}

describe("Cross-tool chat migrations", () => {
  it("previews Antigravity once, excludes Pigeon jobs and rechecks project, privacy and content before publishing", async () => {
    const original = agy("first", "Question");
    const before = fs.readFileSync(original);
    agy("second", "Another project", home);
    agy("internal", "wrapper\n[Pigeon app]\nprivate");
    agy("private", "Private");
    agy("changing", "Start");
    agy("blocked", "Private later");
    fs.appendFileSync(agy("damaged", "Partial"), '{"bad":');
    const except = new Set([importId("antigravity", "private")]);
    const p = await plan(except);
    expect(p.others?.antigravity).toMatchObject({ chats: 4, since: timestamp });
    expect(p.issues).toEqual({ antigravity: 1 });
    expect(fs.existsSync(target)).toBe(false);
    agy("changing", "Changed");
    agy("new", "After preview");
    except.add("blocked");
    const result = await run(["antigravity"], [project], except);
    expect(result).toMatchObject({ other: 1, skipped: 2 });
    const f = output("antigravity", "first");
    const entries = readEntries(f);
    expect(entries).toHaveLength(2);
    expect(entries[1].parentUuid).toBe(entries[0].uuid);
    expect(entries[1].codex).toBeUndefined();
    expect(entries[1].message?.model).toBe("gemini-3");
    expect(lastReplyModel(entries)).toBeNull();
    expect(claudeHandover([{ ...entries[0], message: { content: "a".repeat(650000) } }, entries[1]])).toHaveLength(2);
    expect(historyFor(entries, null)).toHaveLength(2);
    const parsed = parseTranscript(fs.readFileSync(f), { machineForCwd: () => null, sourcePath: f });
    expect(parsed.info).toMatchObject({ firstPrompt: "Question", prompts: 1, cwd: project, startedAt: timestamp, model: null });
    expect(texts("antigravity", "first")).toEqual(["Question", "Answer"]);
    expect(fs.readFileSync(original)).toEqual(before);
    fs.appendFileSync(f, "\n");
    const edited = fs.readFileSync(f);
    expect((await run(["antigravity"], [project], except)).other).toBe(0);
    expect(fs.readFileSync(f)).toEqual(edited);
    await plan(except);
    expect(preview.chats.has(importId("antigravity", "first"))).toBe(false);
    expect(fs.readdirSync(path.dirname(f))).toEqual([path.basename(f)]);
  });

  it("uses the latest Orca epoch and revisions, honours forgotten, hidden and deleted records, and includes the streamed tail", async () => {
    const dir = path.join(preview.roots.config, "orca");
    const body = (role: string, text: string) => json({ observedAt: 1750000000000, body: { kind: "message", role, blocks: [{ type: "text", text }] } });
    const records = "CREATE TABLE agent_session_records(session_id, record_json)";
    database(path.join(dir, "agent-session-domain.db"), (db) => {
      db.exec(records);
      db.exec(`CREATE TABLE journal_chat_state(session_id,epoch);
        CREATE TABLE journal_items(session_id,epoch,item_id,ordinal,revision,sequence,sequence_index,hidden,payload_json);
        CREATE TABLE journal_item_tombstones(session_id,epoch,item_id,revision);
        CREATE TABLE journal_text_tail(session_id,epoch,item_id,seq,text);
        CREATE TABLE agent_session_store_meta(key);
        INSERT INTO agent_session_store_meta VALUES ('journal.forgotten-chat:gone');
        INSERT INTO journal_chat_state VALUES ('a','new');
        INSERT INTO journal_item_tombstones VALUES ('a','new','deleted',2);
        INSERT INTO journal_text_tail VALUES ('a','new','answer',3,'!'), ('a','new','answer',1,'old');`);
      db.prepare("INSERT INTO agent_session_records VALUES ('a', ?)").run(json({ launchDirectory: project, conversationName: "Orca title" }));
      const add = db.prepare("INSERT INTO journal_items VALUES ('a',?,?,0,2,?,0,?,?)");
      add.run("new", "user", 1, 0, body("user", "Hello"));
      add.run("old", "stale", 2, 0, body("user", "Stale"));
      add.run("new", "deleted", 3, 0, body("assistant", "Deleted"));
      add.run("new", "hidden", 4, 1, body("assistant", "Hidden"));
      add.run("new", "answer", 5, 0, body("assistant", "Done"));
    });
    database(path.join(dir, "agent-session-journal.db"), (db) => {
      db.exec(records);
      db.exec("CREATE TABLE journal_sessions(session_id,epoch); CREATE TABLE journal_rows(session_id,epoch,seq,ts,row_json)");
      for (const id of ["a", "gone", "legacy"]) {
        db.prepare("INSERT INTO agent_session_records VALUES (?,?)").run(id, json({ cwd: project }));
        db.prepare("INSERT INTO journal_sessions VALUES (?,'v')").run(id);
        for (const revision of [1, 2]) db.prepare("INSERT INTO journal_rows VALUES (?,'v',?,0,?)")
          .run(id, revision, json({ ...JSON.parse(body("user", "Rev " + revision)), revision, itemId: "one" }));
      }
    });
    expect((await plan()).others?.orca?.chats).toBe(2);
    expect((await run(["orca"])).other).toBe(2);
    expect(texts("orca", "a")).toEqual(["Hello", "Done!"]);
    expect(readEntries(output("orca", "a"))[0].aiTitle).toBe("Orca title");
    expect(texts("orca", "legacy")).toEqual(["Rev 2"]);
  });

  it("handles both T3 projections, a migrated thread, archives, busy writes and competing imports", async () => {
    for (const v2 of [false, true]) {
      database(`.t3/userdata/${v2 ? "statev2" : "state"}.sqlite`, (db) => {
        const prefix = v2 ? "orchestration_v2_projection_" : "projection_";
        const messages = prefix + (v2 ? "messages" : "thread_messages");
        db.exec(`CREATE TABLE projection_projects(project_id,workspace_root);
          CREATE TABLE ${prefix}threads(thread_id,project_id,title,archived_at,deleted_at,payload_json);
          CREATE TABLE ${messages}(thread_id,role,created_at,${v2 ? "payload_json" : "text"});`);
        db.prepare("INSERT INTO projection_projects VALUES ('p',?)").run(project);
        for (const id of ["moved", "archived", v2 ? "busy" : "old"]) {
          db.prepare(`INSERT INTO ${prefix}threads VALUES (?,'p',?,?,NULL,'{}')`).run(id, id, v2 && id === "archived" ? timestamp : null);
          db.prepare(`INSERT INTO ${messages} VALUES (?,'user',?,?)`).run(id, timestamp, v2 ? json({ text: "Current", streaming: id === "busy" }) : "Old");
        }
      });
    }
    const p = await plan();
    expect(p.issues).toEqual({ t3: 1 });
    expect(p.others?.t3?.chats).toBe(2);
    const [one, two] = await Promise.all([run(["t3"]), run(["t3"])]);
    expect(one.other! + two.other!).toBe(2);
    expect(texts("t3", "moved")).toEqual(["Current"]);
    expect(texts("t3", "old")).toEqual(["Old"]);
    expect(fs.readdirSync(path.dirname(output("t3", "moved")))).toHaveLength(2);
  });

  it("replays VS Code edits safely and reads Copilot CLI, Cursor headers and Gemini rewinds", async () => {
    const dir = path.join(preview.roots.config, "Code", "User", "workspaceStorage", "a");
    file(path.join(dir, "workspace.json"), json({ folder: pathToFileURL(project).href }));
    const initial = { kind: 0, v: { sessionId: "vs", requests: [{ message: "Old" }] } };
    file(path.join(dir, "chatSessions", "vs.jsonl"), lines(initial,
      { kind: 2, k: ["requests"], i: 0, v: [{ message: { text: "Ask" }, response: [] }] },
      { kind: 1, k: ["requests", 0, "response"], v: [{ value: "Yes" }, { kind: "thinking", value: "private" }] }));
    file(path.join(dir, "chatSessions", "attack.jsonl"), lines(initial, { kind: 1, k: ["__proto__", "tainted"], v: true }));
    file(".copilot/session-state/x/events.jsonl", lines({ type: "session.start", data: { sessionId: "cli", context: { cwd: project } } },
      { type: "user.message", data: { content: "Question" } }, { type: "assistant.message", data: { content: "Reply" } }));
    database(path.join(preview.roots.config, "Cursor", "User", "globalStorage", "state.vscdb"), (db) => {
      db.exec("CREATE TABLE cursorDiskKV(key PRIMARY KEY,value)");
      const put = db.prepare("INSERT INTO cursorDiskKV VALUES (?,?)");
      put.run("composerData:cur", json({ name: "Fix", fullConversationHeadersOnly: [{ bubbleId: "b" }, { bubbleId: "a" }] }));
      put.run("bubbleId:cur:a", json({ type: 2, text: "Two" }));
      put.run("bubbleId:cur:b", json({ type: 1, text: "One", workspaceProjectDir: project }));
    });
    file(".cursor/projects/test/agent-transcripts/cur/cur.jsonl", lines({ role: "user", message: { content: "Duplicate" } }));
    file(".gemini/tmp/p/.project_root", project);
    file(".gemini/tmp/p/chats/session-x.jsonl", lines({ sessionId: "g" },
      { $set: { messages: [{ id: "1", type: "user", content: [{ text: "Start" }] }, { id: "2", type: "gemini", content: "Deleted" }] } },
      { $rewindTo: "2" }, { id: "3", type: "gemini", content: "Final" }));
    const p = await plan();
    expect(p.issues).toEqual({ copilot: 1 });
    expect(Object.hasOwn({}, "tainted")).toBe(false);
    expect((await run(["cursor", "gemini", "copilot"], [project])).other).toBe(4);
    expect(texts("copilot", "vs")).toEqual(["Ask", "Yes"]);
    expect(texts("copilot", "cli")).toEqual(["Question", "Reply"]);
    expect(texts("cursor", "cur")).toEqual(["One", "Two"]);
    expect(texts("gemini", "g")).toEqual(["Start", "Final"]);
  });

  it("maps Cursor CLI sidecars to projects and keeps archived IDE chats out of the CLI fallback", async () => {
    database(path.join(preview.roots.config, "Cursor", "User", "globalStorage", "state.vscdb"), (db) => {
      db.exec("CREATE TABLE cursorDiskKV(key PRIMARY KEY,value); CREATE TABLE ItemTable(key PRIMARY KEY,value)");
      db.prepare("INSERT INTO ItemTable VALUES ('composer.composerHeaders',?)").run(json({ allComposers: [{ composerId: "old", isArchived: true }] }));
    });
    for (const id of ["old", "cli"]) {
      file(`.cursor/chats/workspace/${id}/meta.json`, json({ cwd: project }));
      file(`.cursor/projects/encoded/agent-transcripts/${id}/${id}.jsonl`,
        lines({ role: "user", message: { content: "<user_query>Only this</user_query>" } }, { role: "assistant", message: { content: "Answer" } }));
    }
    expect((await plan()).others?.cursor?.projects).toEqual([{ folder: project, chats: 1 }]);
    expect((await run(["cursor"], [project])).other).toBe(1);
    expect(texts("cursor", "cli")).toEqual(["Only this", "Answer"]);
  });

  it("does not recover deleted Cursor composers from CLI logs or guess when the archive index is busy", async () => {
    const store = path.join(preview.roots.config, "Cursor", "User", "globalStorage", "state.vscdb");
    database(store, (db) => {
      db.exec(`CREATE TABLE cursorDiskKV(key PRIMARY KEY,value); CREATE TABLE ItemTable(key PRIMARY KEY,value);
        INSERT INTO cursorDiskKV VALUES('composerData:deleted','{}'),('composerData:empty',NULL),('composerData:corrupt','{bad');`);
      db.prepare("INSERT INTO ItemTable VALUES ('composer.composerHeaders',?)").run(json({ allComposers: [{ composerId: "hidden", isArchived: true }] }));
    });
    for (const id of ["deleted", "hidden", "empty", "corrupt", "orphan"]) {
      if (id !== "orphan") file(`.cursor/chats/workspace/${id}/meta.json`, json({ cwd: project }));
      file(`.cursor/projects/p/agent-transcripts/${id}.jsonl`, lines({ role: "user", message: { content: "Old" } }));
    }
    const before = await plan();
    expect(before.others?.cursor).toBeUndefined();
    expect(before.issues?.cursor).toBe(1);
    file(".cursor/chats/workspace/cli/meta.json", json({ cwd: project }));
    file(".cursor/projects/p/agent-transcripts/cli.jsonl", lines({ role: "user", message: { content: "CLI" } }));
    file(store + "-wal", "busy");
    const busy = await plan();
    expect(busy.issues?.cursor).toBe(1);
    expect(busy.others?.cursor).toBeUndefined();
  });

  it("filters archived Goose chats and hidden messages", async () => {
    database(path.join(preview.roots.data, "goose", "sessions", "sessions.db"), (db) => {
      db.exec(`CREATE TABLE sessions(id,archived_at); INSERT INTO sessions VALUES ('open',NULL),('old',1);
        CREATE TABLE messages(id,session_id,role,created_timestamp,content_json,metadata_json);`);
      const add = db.prepare("INSERT INTO messages VALUES (?,?,?,?,?,?)");
      for (const id of ["open", "old"]) {
        add.run(1, id, "user", 1000, json([{ text: "Hello" }]), null);
        add.run(2, id, "assistant", 1001, json([{ text: "Hidden" }]), json({ userVisible: false }));
        add.run(3, id, "assistant", 1002, json([{ text: "Visible" }]), json({ userVisible: true }));
      }
    });
    expect((await plan()).others?.goose?.chats).toBe(1);
    expect((await run(["goose"])).other).toBe(1);
    expect(texts("goose", "open")).toEqual(["Hello", "Visible"]);
  });

  it("withholds all pending results if a journal appears during the read", async () => {
    const name = path.join(home, "volatile.db");
    database(name, (db) => db.exec("CREATE TABLE test(id)"));
    const published: string[] = [];
    const reader = new Reader("t3", preview.roots, async () => {});
    const ok = await reader.database(name, async () => {
      await reader.whenStable(async () => { published.push("too early"); });
      file(name + "-wal", "a new write");
    });
    expect(ok).toBe(false);
    expect(published).toEqual([]);
  });

  it("accepts a linked workspace root and refuses a link beneath it", async () => {
    agy("safe", "Question");
    const personal = path.join(home, "personal");
    fs.mkdirSync(personal);
    const kind = process.platform === "win32" ? "junction" : "dir";
    fs.symlinkSync(personal, target, kind);
    await plan();
    expect((await run(["antigravity"])).other).toBe(1);
    expect(texts("antigravity", "safe")).toEqual(["Question", "Answer"]);
    agy("unsafe", "Do not follow", home);
    const outside = path.join(home, "outside");
    fs.mkdirSync(outside);
    fs.symlinkSync(outside, path.join(personal, "projects", home.replace(/[^a-z0-9]/gi, "-").slice(0, 200)), kind);
    await plan();
    expect(await run(["antigravity"])).toMatchObject({ other: 0, writeFailures: 1 });
    expect(fs.readdirSync(outside)).toHaveLength(0);
  });

  it("reads both OpenCode schemas without duplicates or reasoning, plus Kilo, Goose and compressed Zed", async () => {
    for (const key of ["opencode", "kilo"]) database(path.join(preview.roots.data, key, key + ".db"), (db) => {
      db.exec(`CREATE TABLE session(id); CREATE TABLE message(id,session_id,time_created,data);
        CREATE TABLE part(id,message_id,data);
        INSERT INTO session VALUES ('old'),('new');
        INSERT INTO message VALUES ('m','old',1000,'{"role":"user"}');
        INSERT INTO part VALUES (1,'m','{"type":"text","text":"Legacy"}');
        CREATE TABLE session_v2(id); CREATE TABLE session_message(session_id,seq,type,data,time_created);
        INSERT INTO session_v2 VALUES ('new');
        INSERT INTO session_message VALUES ('new',1,'user','{"text":"Hello"}',1000),
          ('new',2,'assistant','{"content":[{"type":"reasoning","text":"Hidden"},{"type":"text","text":"Done"}]}',1001);`);
    });
    database(path.join(preview.roots.data, "goose", "sessions", "sessions.db"), (db) => {
      db.exec(`CREATE TABLE sessions(id); INSERT INTO sessions VALUES ('s');
        CREATE TABLE messages(id, session_id,role,created_timestamp,content_json);
        INSERT INTO messages VALUES (1,'s','user',1000,'[{"type":"text","text":"Question"}]');`);
    });
    database(path.join(preview.roots.local, process.platform === "linux" ? "zed" : "Zed", "threads", "threads.db"), (db) => {
      db.exec("CREATE TABLE threads(id,data_type,data)");
      db.prepare("INSERT INTO threads VALUES ('z','zstd',?)").run(zstdCompressSync(json({ messages: [{ User: { content: [{ Text: "Zed" }] } }] })));
    });
    expect((await plan()).issues).toEqual({});
    expect((await run(["opencode", "kilo", "goose", "zed"])).other).toBe(6);
    expect(texts("opencode", "old")).toEqual(["Legacy"]);
    expect(texts("kilo", "new")).toEqual(["Hello", "Done"]);
    expect(texts("zed", "z")).toEqual(["Zed"]);
    expect(texts("goose", "s")).toEqual(["Question"]);
  });

  it("keeps Pi’s active branch and reads extension tasks, JetBrains, Kiro and Continue", async () => {
    file(".pi/agent/sessions/p/s.jsonl", lines({ type: "session", id: "pi" },
      { type: "message", id: "1", message: { role: "user", content: "First" } },
      { type: "message", id: "2", parentId: "1", message: { role: "assistant", content: "Discarded" } },
      { type: "message", id: "3", parentId: "1", message: { role: "assistant", content: "Kept" } }));
    for (const extension of ["saoudrizwan.claude-dev", "rooveterinaryinc.roo-cline", "kilocode.kilo-code"]) {
      file(path.join(preview.roots.config, "Code", "User", "globalStorage", extension, "tasks", "id", "api_conversation_history.json"),
        json([{ role: "user", content: "<task>Question</task><environment_details>system</environment_details>" }]));
    }
    file(".continue/sessions/s.json", json({ sessionId: "c", history: [{ message: { role: "user", content: "Continue" } }] }));
    file(".kiro/sessions/cli/k.jsonl", lines({ kind: "Prompt", data: { content: [{ kind: "text", data: "Kiro" }] } }));
    file(path.join(preview.roots.config, "JetBrains", "IDE", "workspace", "a.xml"), `<component name="ChatSessionStateTemp">
      <SerializedChat><SerializedChatMessage><option name="displayContent" value="A &amp; B"/></SerializedChatMessage>
      <option name="uid" value="jet"/></SerializedChat></component>`);
    await plan();
    expect((await run(["pi", "cline", "kilo", "roo", "jetbrains", "kiro", "continue"])).other).toBe(7);
    expect(texts("pi", "pi")).toEqual(["First", "Kept"]);
    expect(texts("jetbrains", "jet")).toEqual(["A & B"]);
    expect(texts("roo", "id")).toEqual(["Question"]);
  });

  it("limits file imports to the chosen exports and uses the displayed ChatGPT branch", async () => {
    const node = (role: string, text: string, parent?: string) => ({ parent, message: { author: { role }, content: { content_type: "text", parts: [text] } } });
    preview.roots.exports = [
      file("chats.json", json([{ id: "chat", current_node: "b", mapping: { a: node("user", "Hi"), b: node("assistant", "Hello", "a"), c: node("assistant", "Other", "a") } },
        { uuid: "claude", chat_messages: [{ sender: "human", text: "Hey" }, { sender: "assistant", text: "Hi" }] }])),
      file("other.md", "**User**\nQuestion\n**Cursor**\nAnswer\n~~~\n## User\n~~~"),
      file("bad.json", "{}"),
    ];
    file("unselected.json", json([{ role: "user", content: "Do not import" }]));
    const p = await plan();
    expect(p.issues?.exports).toBe(1);
    expect(p.others?.exports?.chats).toBe(3);
    expect((await run([])).other).toBeUndefined();
    expect((await run(["exports"])).other).toBe(3);
    expect(texts("exports", "chat")).toEqual(["Hi", "Hello"]);
    expect(texts("exports", "claude")).toEqual(["Hey", "Hi"]);
  });

  it("recognises Amazon Q tabs, Vibe logs, Windsurf and Warp Markdown and separate Aider sessions", async () => {
    file(".aws/amazonq/history/chat-history-abc.json", json({ collections: [{ name: "tabs", data: [
      { historyId: "q", title: "Q", conversations: [{ messages: [{ type: "prompt", body: "Hi" }, { type: "answer", body: "Hello" }] }] },
    ] }] }));
    file(".vibe/logs/session/test/meta.json", json({ session_id: "v", environment: { working_directory: project } }));
    file(".vibe/logs/session/test/messages.jsonl", lines({ role: "user", content: "Hi" }, { role: "model", content: "Hello" }));
    preview.roots.exports = [
      file("cascade.md", "### User Input\nHi\n### Planner Response\nHello"),
      file("warp.md", "USER:\nWhy?\n\nAGENT:\nBecause."),
      file(".aider.chat.history.md", "# aider chat started at 2026-01-10 10:10:01\n#### Hi\nAnswer\n# aider chat started at 2026-01-10 10:20:00\n#### Next\nHi"),
    ];
    const p = await plan();
    expect(p.issues).toEqual({});
    expect(p.others?.exports?.chats).toBe(4);
    expect((await run(["exports", "amazonq", "vibe"])).other).toBe(6);
    expect(texts("amazonq", "q")).toEqual(["Hi", "Hello"]);
    expect(texts("vibe", "v")).toEqual(["Hi", "Hello"]);
  });

  it("skips linked transcript directories, including fixed components, and invalid UTF-8", async () => {
    const source = agy("linked", "Outside");
    const logs = path.dirname(source);
    const hidden = path.join(home, "unrelated");
    fs.renameSync(logs, hidden);
    fs.symlinkSync(hidden, logs, process.platform === "win32" ? "junction" : "dir");
    const broken = agy("invalid", "Invalid");
    fs.appendFileSync(broken, Buffer.from([0xff]));
    const p = await plan();
    expect(p.issues?.antigravity).toBe(2);
    expect(p.others?.antigravity).toBeUndefined();
    expect(fs.existsSync(target)).toBe(false);
  });

  it("leaves a database and its journal untouched and never falls back to a stale T3 copy", async () => {
    const schema = `CREATE TABLE projection_threads(thread_id);
      CREATE TABLE projection_thread_messages(thread_id,role,created_at,text);
      INSERT INTO projection_threads VALUES ('one');
      INSERT INTO projection_thread_messages VALUES ('one','user',0,'One');`;
    for (const name of ["statev2", "state"]) database(`.t3/userdata/${name}.sqlite`, (db) => db.exec(schema));
    const wal = file(".t3/userdata/statev2.sqlite-wal", "in progress");
    const dbFile = wal.slice(0, -4);
    const before = fs.readFileSync(dbFile);
    const p = await plan();
    expect(p.issues?.t3).toBe(1);
    expect(p.others?.t3).toBeUndefined();
    expect(fs.readFileSync(dbFile)).toEqual(before);
    expect(fs.readFileSync(wal, "utf8")).toBe("in progress");
    expect(fs.existsSync(dbFile + "-shm")).toBe(false);
  });

  it("rechecks first-run privacy when the user confirms and refuses a damaged privacy file", async () => {
    agy("public", "Here");
    agy("quiet", "Private");
    agy("changed", "Private later");
    const privacy = (ids: string[]) => file("sync/private.json", json({ chats: Object.fromEntries(ids.map((id) => [importId("antigravity", id), {}])) }));
    privacy(["quiet"]);
    const earlier = earlierChats({ claudeDir: target, codexSessions: from().codexSessions, preview, version: "test",
      isChat: () => true, changed: () => {}, syncHome: path.join(home, "sync") });
    expect((await earlier.find())[0].others?.antigravity).toBe(2);
    file("sync/private.json", "broken");
    await expect(earlier.choose([project], ["antigravity"])).rejects.toThrow(/private/);
    expect(fs.existsSync(target)).toBe(false);
    privacy(["quiet", "changed"]);
    await earlier.choose([project], ["antigravity"]);
    const f = output("antigravity", "public");
    expect(fs.readdirSync(path.dirname(f))).toEqual([path.basename(f)]);
  });

  it("does not turn a folder from an imported chat into automatic file sync", async () => {
    agy("first", "Question");
    await plan();
    await run(["antigravity"]);
    const f = output("antigravity", "first");
    const { info } = parseTranscript(fs.readFileSync(f), { machineForCwd: () => null, sourcePath: f });
    const db = new DatabaseSync(":memory:");
    try {
      db.exec(`CREATE TABLE conversations (id, cwd, local_path, chat_import, project_id, item_count, last_at);
        CREATE TABLE edits(conversation_id, private, deleted);
        INSERT INTO edits VALUES ('personal',1,0),('gone',0,1);`);
      const add = db.prepare("INSERT INTO conversations VALUES (?, ?, 'file', ?, 'site', 1, 0)");
      const rows = () => rankedChatFolders(db, home);
      expect(info.chatImport).toBe(true);
      add.run("imported", info.cwd, 1);
      add.run("personal", project, 0);
      add.run("gone", project, 0);
      expect(rows()).toEqual([{ p: "site", cwd: project, chatOnly: 1 }]);
      const cli = "11111111-2222-4333-8444-000000000001";
      rememberClaudeImports(home, [cli]);
      add.run(cli, project, 0);
      expect(rows()[0].chatOnly).toBe(1);
      add.run("active", project, 0);
      expect(rows()[0].chatOnly).toBe(0);
      for (let i = 0; i < 10; i++) add.run("copy" + i, target, 1);
      expect(rows().map((r) => r.cwd)).toEqual([project, target]);
      // (Private chats of your own in a folder, and one in sight elsewhere in the project: the folder stays.)
      db.exec("INSERT INTO edits VALUES ('p2',1,0)");
      const other = db.prepare("INSERT INTO conversations VALUES (?, ?, 'file', ?, 'two', 1, 0)");
      other.run("p2", project, 0), other.run("i2", target, 1);
      expect(rows().filter((r) => r.p === "two").map((r) => r.chatOnly)).toEqual([1, 1]);
      other.run("own2", home, 0);
      expect(Object.fromEntries(rows().filter((r) => r.p === "two").map((r) => [r.cwd, r.chatOnly]))).toEqual({ [project]: 0, [home]: 0, [target]: 1 });
      expect(rows().filter((r) => r.p === "two")[2].cwd).toBe(target);
      // (A damaged list has a second copy beside it; with both gone, nothing counts as your own.)
      file("chat-imports.json", "{");
      expect(rows().some((r) => !r.chatOnly)).toBe(true);
      file("chat-imports.json.bak", "{");
      expect(rows().every((r) => r.chatOnly)).toBe(true);
      expect(() => rememberClaudeImports(home, [cli])).toThrow(/could not be read/);
    } finally {
      db.close();
    }
  });

  it("knows a brought-in chat in the index, also one indexed before that was looked at", async () => {
    agy("first", "Question");
    await plan();
    await run(["antigravity"]);
    const db = openDb(path.join(home, "index.db"));
    try {
      const ix = new Indexer(db, { projectsDir: path.join(target, "projects"), repoDir: path.join(home, "no-repo"), home, thisMachine: "PC" });
      const flag = () => (ix.scan(), (db.prepare("SELECT chat_import AS n FROM conversations").all() as { n: number }[]).map((r) => r.n));
      expect(flag()).toEqual([1]);
      const c = { thisMachine: "PC", now: Date.now(), running: new Set<string>(), pending: new Map() };
      const chats = (noImports?: string[] | null) => sidebarData(db, { ...c, noImports }, [], {}).projects.reduce((n, p) => n + p.count, 0);
      expect([chats(), chats([]), chats(null)]).toEqual([1, 0, 0]);
      // (As an older version left it.)
      db.exec("UPDATE conversations SET chat_import = 0; ALTER TABLE conversations DROP COLUMN chat_import");
      db.close();
      const again = openDb(path.join(home, "index.db"));
      try {
        new Indexer(again, { projectsDir: path.join(target, "projects"), repoDir: path.join(home, "no-repo"), home, thisMachine: "PC" }).scan();
        expect((again.prepare("SELECT chat_import AS n FROM conversations").all() as { n: number }[]).map((r) => r.n)).toEqual([1]);
      } finally {
        again.close();
      }
    } finally {
      try { db.close(); } catch {}
    }
  });

  it("reports only newly written chat ids for sync", async () => {
    agy("a", "Here");
    agy("b", "Elsewhere", home);
    const added = new Set<string>();
    await plan();
    const opts = { toClaudeDir: target, claude: false, codex: false, folders: [project], version: "test", from: from(), others: ["antigravity" as const], added };
    await importChats(opts);
    expect([...added]).toEqual([importId("antigravity", "a")]);
    added.clear();
    await importChats(opts);
    expect(added.size).toBe(0);
  });

  it("shows projects on first run and only brings over selected ones", async () => {
    agy("1", "Here");
    agy("2", "Elsewhere", home);
    const earlier = earlierChats({ claudeDir: target, codexSessions: from().codexSessions, preview, version: "test",
      isChat: () => true, changed: () => {}, syncHome: path.join(home, "sync") });
    expect((await earlier.find()).filter((row) => row.others?.antigravity)).toHaveLength(2);
    await earlier.choose([project], ["antigravity"]);
    expect(texts("antigravity", "1")).toEqual(["Here", "Answer"]);
    expect((await plan()).others?.antigravity?.chats).toBe(1);
  });
});
