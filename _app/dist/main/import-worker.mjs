import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);

// src/main/chat-import/worker.ts
import { parentPort, workerData } from "node:worker_threads";

// src/main/import-chats.ts
import fs5 from "node:fs";
import { randomUUID as randomUUID2 } from "node:crypto";
import { DatabaseSync as DatabaseSync2 } from "node:sqlite";
import fsp from "node:fs/promises";
import path10 from "node:path";

// src/main/codex/history.ts
import { randomUUID } from "node:crypto";
var READ_WHOLE_MAX = 500 * 1024 * 1024;
var READ_ENDS = [64 * 1024 * 1024, 256 * 1024 * 1024, READ_WHOLE_MAX];
var cut = (s, n) => s.length > n ? `${s.slice(0, n)}
[\u2026 ${s.length - n} more characters]` : s;
var HANDOVER_READ_MAX = 16 * 1024 * 1024;
var EntryWriter = class {
  constructor(ctx, parent) {
    this.ctx = ctx;
    this.parent = parent;
  }
  ctx;
  parent;
  get last() {
    return this.parent;
  }
  /** When the next entries happened (an imported chat keeps its own times); null: now. */
  when = null;
  at(iso2) {
    this.when = iso2;
  }
  setModel(model) {
    this.ctx = { ...this.ctx, model };
  }
  base(type) {
    const uuid = randomUUID();
    const e = {
      parentUuid: this.parent,
      isSidechain: false,
      type,
      uuid,
      timestamp: this.when ?? (/* @__PURE__ */ new Date()).toISOString(),
      userType: "external",
      entrypoint: "conversations",
      cwd: this.ctx.cwd,
      sessionId: this.ctx.sessionId,
      version: this.ctx.version,
      codex: { threadId: this.ctx.threadId, model: this.ctx.model }
    };
    this.parent = uuid;
    return e;
  }
  /** Your message, with its images, as Claude Code records one. Not marked as Codex's: it is part of the chat whoever answers. */
  user(text, images = []) {
    const { codex: _, ...e } = this.base("user");
    const content = images.length ? [...images.map((a) => ({ type: "image", source: { type: "base64", media_type: a.mediaType, data: a.data } })), { type: "text", text }] : text;
    return { ...e, message: { role: "user", content }, promptSource: "typed", origin: { kind: "human" } };
  }
  assistantText(text) {
    return { ...this.base("assistant"), message: this.message([{ type: "text", text }], "end_turn") };
  }
  /**
   * A step and its outcome: a tool_use, then the tool_result that answers it. Images it
   * returned (a generated image, an MCP tool's screenshot) go in the result as Claude Code
   * keeps a tool's images, so the chat shows them and Claude reads them later.
   */
  step(name, input, result, isError, toolUseResult, images = []) {
    const id = `toolu_codex_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
    const use = { ...this.base("assistant"), message: this.message([{ type: "tool_use", id, name, input }], "tool_use") };
    const content = images.length ? [{ type: "text", text: cut(result, 2e4) }, ...images.map((a) => ({ type: "image", source: { type: "base64", media_type: a.mediaType, data: a.data } }))] : cut(result, 2e4);
    const res = {
      ...this.base("user"),
      message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content, ...isError ? { is_error: true } : {} }] },
      ...toolUseResult ? { toolUseResult } : {}
    };
    return [use, res];
  }
  /** A step on its own (an imported session: its outcome comes later, maybe after other steps). */
  toolUse(name, input) {
    const id = `toolu_codex_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
    return { id, entry: { ...this.base("assistant"), message: this.message([{ type: "tool_use", id, name, input }], "tool_use") } };
  }
  /** A step's outcome, for one written with toolUse. */
  toolResult(id, result, isError) {
    return { ...this.base("user"), message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: cut(result, 2e4), ...isError ? { is_error: true } : {} }] } };
  }
  message(content, stop) {
    return { model: this.ctx.model, id: `msg_codex_${randomUUID().replace(/-/g, "")}`, type: "message", role: "assistant", content, stop_reason: stop, stop_sequence: null };
  }
};
var MAX_KEPT_IMAGE = 400 * 1024;

// src/main/resume-folder.ts
import path from "node:path";
function encodeCwd(cwd) {
  return path.resolve(cwd).replace(/[^A-Za-z0-9]/g, "-");
}

// src/main/log.ts
import fs3 from "node:fs";
import path3 from "node:path";

// src/main/paths.ts
import fs2 from "node:fs";
import os2 from "node:os";

// src/shared/dirs.ts
import fs from "node:fs";
import os from "node:os";
import path2 from "node:path";
var STORE_MARK = "microsoft-store";
var isStore = () => process.env.PIGEON_STORE_WORKER === "1" || process.windowsStore === true && !!process.resourcesPath && fs.existsSync(path2.join(process.resourcesPath, STORE_MARK));
function localBase() {
  const home = os.homedir();
  if (isStore()) return process.env.PIGEON_STORE_HOME || path2.join(home, ".pigeon");
  if (process.platform === "win32") return process.env.LOCALAPPDATA || path2.join(home, "AppData", "Local");
  if (process.platform === "darwin") return path2.join(home, "Library", "Application Support");
  return process.env.XDG_DATA_HOME || path2.join(home, ".local", "share");
}
var defaultDataDir = () => path2.join(localBase(), "Conversations");

// src/main/paths.ts
var HOME = os2.homedir();
function appDataDir() {
  const base = process.env.CONVERSATIONS_DATA_DIR || defaultDataDir();
  fs2.mkdirSync(base, { recursive: true });
  return base;
}

// src/main/log.ts
var file = null;
function log(scope, message2) {
  try {
    file ??= path3.join(appDataDir(), "app.log");
    try {
      if (fs3.statSync(file).size > 1024 * 1024) fs3.renameSync(file, `${file}.1`);
    } catch {
    }
    fs3.appendFileSync(file, `${(/* @__PURE__ */ new Date()).toISOString()} [${scope}] ${message2}
`);
  } catch {
  }
  if (process.env.CONVERSATIONS_DEBUG) console.log(`[${scope}] ${message2}`);
}

// src/shared/chat-import.ts
var importLabels = {
  claude: "Claude Code",
  codex: "Codex",
  antigravity: "Antigravity",
  orca: "Orca",
  t3: "T3 Code",
  copilot: "GitHub Copilot",
  cursor: "Cursor",
  gemini: "Gemini CLI",
  opencode: "OpenCode",
  jetbrains: "JetBrains AI",
  cline: "Cline",
  roo: "Roo Code",
  kilo: "Kilo Code",
  pi: "Pi",
  amazonq: "Amazon Q Developer",
  continue: "Continue",
  vibe: "Mistral Vibe",
  kiro: "Kiro",
  goose: "Goose",
  zed: "Zed",
  exports: "Exported files"
};
var sourceIds = Object.keys(importLabels);

// src/main/chat-import/sources.ts
import { createHash as createHash3 } from "node:crypto";
import { Worker } from "node:worker_threads";

// src/main/chat-import/databases.ts
import path5 from "node:path";
import { zstdDecompressSync } from "node:zlib";

// src/main/chat-import/reader.ts
import { createHash } from "node:crypto";
import fs4 from "node:fs/promises";
import path4 from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setImmediate } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
var str = (v) => typeof v === "string" ? v : "";
var list = (v) => Array.isArray(v) ? v : [];
function iso(value) {
  if (!value) return "";
  if (typeof value === "string" && /^\d{10,13}$/.test(value)) value = Number(value);
  const d = typeof value === "number" ? new Date(value < 1e11 ? value * 1e3 : value) : new Date(str(value));
  return Number.isFinite(d.getTime()) ? d.toISOString() : "";
}
function folderOf(value) {
  let name = str(value);
  if (/^file:/i.test(name)) {
    try {
      const uri = new URL(name);
      if (uri.hostname) return "";
      name = fileURLToPath(uri);
    } catch {
      return "";
    }
  }
  if (!name || name.length >= 1e3 || /[\0-\x1f]|^[\\/]{2}/.test(name) || !path4.isAbsolute(name)) return "";
  return path4.resolve(name);
}
function textOf(content) {
  if (typeof content === "string") return content;
  return list(content).flatMap((part) => {
    if (typeof part === "string") return [part];
    const type = part?.type ?? part?.kind;
    if (type && !["text", "input_text", "output_text", "markdownContent"].includes(type)) return [];
    if (part?.synthetic || part?.ignored || part?.thought) return [];
    return [str(part?.text ?? part?.Text ?? part?.value ?? part?.data)];
  }).filter(Boolean).join("\n");
}
function message(role, content, when, model) {
  if (role !== "user" && role !== "assistant") return [];
  const text = textOf(content);
  if (!text.trim()) return [];
  return [{ role, text, time: iso(when), model: str(model).slice(0, 150) || void 0 }];
}
function importId(source, key) {
  const bytes = createHash("sha256").update(`pigeon-import\0${source}\0${key}`).digest();
  bytes[6] = bytes[6] & 15 | 128;
  bytes[8] = bytes[8] & 63 | 128;
  const hex = bytes.toString("hex", 0, 16);
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}
var missing = (e) => ["ENOENT", "ENOTDIR"].includes(e.code ?? "");
async function localPath(name) {
  if (!path4.isAbsolute(name) || /^[\\/]{2}/.test(name)) throw new Error("Local paths only");
  const root = path4.parse(name).root;
  let current = root;
  for (const part of path4.relative(root, name).split(path4.sep)) {
    current = path4.join(current, part);
    try {
      const entry = await fs4.lstat(current);
      if (entry.isSymbolicLink()) {
        if (process.platform === "darwin" && ["/var", "/tmp"].includes(current) && await fs4.readlink(current) === "private" + current) continue;
        throw new Error("Linked path");
      }
    } catch (e) {
      if (missing(e)) return;
      throw e;
    }
  }
}
async function children(dir, files = false) {
  try {
    await localPath(dir);
    const entries = await fs4.readdir(dir, { withFileTypes: true });
    return entries.filter((d) => files ? d.isFile() : d.isDirectory()).map((d) => path4.join(dir, d.name)).sort();
  } catch (e) {
    if (missing(e)) return [];
    throw e;
  }
}
async function stat(file2) {
  try {
    await localPath(file2);
    const info = await fs4.lstat(file2);
    return info.isFile() ? info : null;
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
}
var documentLimit = 128 * 1024 * 1024;
async function read(file2) {
  const info = await stat(file2);
  if (!info || info.size > documentLimit) throw new Error("Unavailable or oversized transcript");
  const handle = await fs4.open(file2, "r");
  try {
    const check = async () => {
      const current = await handle.stat();
      if (!current.isFile() || current.dev !== info.dev || current.ino !== info.ino || current.size !== info.size || current.mtimeMs !== info.mtimeMs) throw new Error("Transcript changed");
    };
    await check();
    const bytes = Buffer.allocUnsafe(info.size);
    for (let pos = 0; pos < info.size; ) {
      const { bytesRead } = await handle.read(bytes, pos, info.size - pos, pos);
      if (!bytesRead) throw new Error("Short read");
      pos += bytesRead;
    }
    await check();
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } finally {
    await handle.close();
  }
}
async function metadata(file2) {
  return await stat(file2) ? JSON.parse(await read(file2)) : {};
}
function records(text) {
  return text.split(/\r?\n/).filter((s) => s.trim()).map((s) => JSON.parse(s));
}
function parse(raw) {
  return JSON.parse(raw instanceof Uint8Array ? Buffer.from(raw).toString("utf8") : str(raw));
}
var hasTable = (db, table) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
var Reader = class {
  constructor(source, roots, receive) {
    this.source = source;
    this.roots = roots;
    this.receive = receive;
  }
  source;
  roots;
  receive;
  failures = 0;
  seen = /* @__PURE__ */ new Set();
  pending;
  buffered = 0;
  // Defer publishing until SQLite has closed and the source has been checked.
  // Preview queues contain only small fingerprints. Limit retained text when
  // copying a large selection from one database.
  async whenStable(publish, size = 0) {
    if (!this.pending) return publish();
    this.buffered += size;
    if (this.buffered > documentLimit) throw new Error("Select fewer projects");
    this.pending.push(publish);
  }
  // Isolate damaged records. Never put the exception (potentially containing chat text) in logs.
  async attempt(work) {
    try {
      await work();
      return true;
    } catch {
      this.failures++;
      return false;
    }
  }
  async database(file2, work) {
    return this.attempt(async () => {
      const info = await stat(file2);
      if (!info) return;
      const busy = async () => (await stat(file2 + "-wal"))?.size || (await stat(file2 + "-journal"))?.size;
      if (await busy()) throw new Error("Database busy");
      const db = new DatabaseSync(pathToFileURL(file2).href + "?immutable=1", { readOnly: true, timeout: 250 });
      const pending = this.pending = [];
      this.buffered = 0;
      try {
        db.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; BEGIN");
        await work(db);
      } finally {
        this.pending = void 0;
        db.close();
      }
      const after = await stat(file2);
      if (!after || after.ino !== info.ino || after.dev !== info.dev || after.size !== info.size || after.mtimeMs !== info.mtimeMs || after.ctimeMs !== info.ctimeMs || await busy()) throw new Error("Database changed");
      if (this.buffered > documentLimit) throw new Error("Select fewer projects");
      for (const publish of pending) await this.attempt(publish);
    });
  }
  async add(key, folder, messages, title, time) {
    if (!str(key) || !messages.some((m) => m.role === "user")) return;
    const original = str(key);
    const id = importId(this.source, original);
    if (this.seen.has(id)) return;
    this.seen.add(id);
    const at = iso(time) || messages.find((m) => m.time)?.time || (/* @__PURE__ */ new Date(0)).toISOString();
    const chat = { source: this.source, id, original, folder: folderOf(folder) || this.roots.home, title: str(title), at, messages };
    await this.receive(chat);
    await setImmediate();
  }
};

// src/main/chat-import/databases.ts
async function t3(reader) {
  const known = /* @__PURE__ */ new Set();
  for (const name of ["statev2.sqlite", "state.sqlite"]) {
    const complete = await reader.database(path5.join(reader.roots.home, ".t3", "userdata", name), async (db) => {
      const v2 = hasTable(db, "orchestration_v2_projection_threads");
      const threads = v2 ? "orchestration_v2_projection_threads" : "projection_threads";
      const messages = v2 ? "orchestration_v2_projection_messages" : "projection_thread_messages";
      const select = db.prepare(`SELECT * FROM ${messages} WHERE thread_id=? ORDER BY created_at, rowid`);
      const projects = /* @__PURE__ */ new Map();
      if (hasTable(db, "projection_projects")) {
        for (const row of db.prepare("SELECT * FROM projection_projects").iterate()) projects.set(str(row.project_id), row);
      }
      for (const thread of db.prepare(`SELECT * FROM ${threads}`).iterate()) {
        const id = str(thread.thread_id);
        if (known.has(id)) continue;
        known.add(id);
        const project = projects.get(str(thread.project_id));
        if (thread.archived_at || thread.deleted_at || project?.deleted_at) continue;
        await reader.attempt(async () => {
          const info = v2 ? parse(thread.payload_json) : {};
          if (info.parentThreadId || info.deletedAt || info.archivedAt) return;
          const folder = thread.worktree_path || info.worktreePath || project?.workspace_root || info.workspaceRoot;
          const turns = [];
          for (const row of select.iterate(id)) {
            const payload = v2 ? parse(row.payload_json) : row;
            if (row.is_streaming || payload.streaming || payload.isStreaming) throw new Error("Busy thread");
            turns.push(...message(row.role, payload.text, row.created_at, payload.model || info.modelSelection?.model || thread.model));
          }
          await reader.add(id, folder, turns, thread.title, thread.created_at);
        });
      }
    });
    if (!complete) break;
  }
}
function journal(db, id, epoch) {
  const latest = /* @__PURE__ */ new Map();
  for (const row of db.prepare("SELECT seq, ts, row_json FROM journal_rows WHERE session_id=? AND epoch=? ORDER BY seq").iterate(id, epoch)) {
    const item = parse(row.row_json);
    const key = item.itemId || row.seq;
    if ((latest.get(key)?.revision ?? -1) <= (item.revision ?? 0)) latest.set(key, { observedAt: row.ts, ...item });
  }
  return [...latest.values()];
}
function domain(db, id, epoch) {
  const deleted = hasTable(db, "journal_item_tombstones") ? "AND NOT EXISTS (SELECT 1 FROM journal_item_tombstones t WHERE t.session_id=i.session_id AND t.epoch=i.epoch AND t.item_id=i.item_id AND t.revision>=i.revision)" : "";
  const tails = hasTable(db, "journal_text_tail") ? db.prepare("SELECT text FROM journal_text_tail WHERE session_id=? AND epoch=? AND item_id=? AND seq>? ORDER BY seq") : null;
  const rows = db.prepare(`SELECT * FROM journal_items i WHERE session_id=? AND epoch=? AND coalesce(hidden,0)=0
    ${deleted} ORDER BY sequence, sequence_index, ordinal`);
  return rows.all(id, epoch).map((row) => {
    const tail = tails?.all(id, epoch, row.item_id, row.revision).map((part) => part.text).join("");
    return { ...parse(row.payload_json), tail };
  });
}
async function orca(reader) {
  const known = /* @__PURE__ */ new Set();
  for (const name of ["agent-session-domain.db", "agent-session-journal.db"]) {
    const complete = await reader.database(path5.join(reader.roots.config, "orca", name), async (db) => {
      if (hasTable(db, "agent_session_store_meta")) {
        const prefix = "journal.forgotten-chat:";
        for (const row of db.prepare("SELECT key FROM agent_session_store_meta WHERE key LIKE ?").iterate(prefix + "%")) {
          known.add(str(row.key).slice(prefix.length));
        }
      }
      const modern = hasTable(db, "journal_items");
      const state = modern ? "journal_chat_state" : "journal_sessions";
      const sessions = db.prepare(`SELECT r.session_id, r.record_json, s.epoch FROM agent_session_records r
        LEFT JOIN ${state} s ON s.session_id=r.session_id`);
      for (const row of sessions.iterate()) {
        const id = str(row.session_id);
        if (known.has(id)) continue;
        known.add(id);
        if (!row.epoch) continue;
        await reader.attempt(async () => {
          const meta = parse(row.record_json);
          if (meta.archivedAt || meta.deletedAt || meta.parentSessionId || meta.hidden) return;
          const items = (modern ? domain : journal)(db, id, str(row.epoch));
          const turns = items.flatMap((item) => {
            const body = item.body;
            if (item.hidden || item.deleted || body?.kind !== "message") return [];
            const suffix = body.role === "assistant" ? str(item.tail) : "";
            return message(body.role, textOf(body.blocks) + suffix, item.observedAt, body.model || meta.model);
          });
          await reader.add(id, meta.launchDirectory || meta.cwd || meta.location?.workspaceId, turns, meta.conversationName || meta.title, meta.createdAt);
        });
      }
    });
    if (!complete) break;
  }
}
async function openCode(reader) {
  const name = reader.source === "kilo" ? "kilo" : "opencode";
  await reader.database(path5.join(reader.roots.data, name, name + ".db"), async (db) => {
    const known = /* @__PURE__ */ new Set();
    for (const version of ["session_v2", "session"]) {
      if (!hasTable(db, version)) continue;
      const v2 = version === "session_v2";
      const messages = v2 ? db.prepare("SELECT * FROM session_message WHERE session_id=? ORDER BY seq") : db.prepare("SELECT * FROM message WHERE session_id=? ORDER BY time_created, id");
      const parts = v2 ? null : db.prepare("SELECT data FROM part WHERE message_id=? ORDER BY id");
      for (const row of db.prepare(`SELECT * FROM ${version}`).iterate()) {
        const id = str(row.id);
        if (known.has(id)) continue;
        if (row.parent_id || row.time_archived || row.time_deleted) {
          known.add(id);
          continue;
        }
        await reader.attempt(async () => {
          const turns = [];
          for (const record of messages.iterate(id)) {
            if (record.time_deleted) continue;
            const data = parse(record.data);
            const blocks = parts ? parts.all(record.id).map((p) => parse(p.data)) : data.text ?? data.content;
            turns.push(...message(record.type ?? data.role, blocks, record.time_created, data.modelID || data.model?.modelID));
          }
          if (turns.length) known.add(id);
          await reader.add(id, row.directory, turns, row.title, row.time_created);
        });
      }
    }
    if (!hasTable(db, "session") && !hasTable(db, "session_v2")) throw new Error("Unknown OpenCode version");
  });
}
async function goose(reader) {
  for (const folder of [path5.join(reader.roots.data, "goose"), path5.join(reader.roots.config, "Block", "goose", "data")]) {
    await reader.database(path5.join(folder, "sessions", "sessions.db"), async (db) => {
      const messages = db.prepare("SELECT * FROM messages WHERE session_id=? ORDER BY created_timestamp, id");
      for (const session of db.prepare("SELECT * FROM sessions").iterate()) {
        if (session.session_type && session.session_type !== "user" || session.archived_at || session.deleted_at || session.archived || session.is_archived) continue;
        await reader.attempt(async () => {
          const turns = messages.all(session.id).flatMap((row) => {
            const meta = row.metadata_json ? parse(row.metadata_json) : {};
            if (row.deleted_at || row.hidden || row.user_visible === 0 || meta.userVisible === false || meta.user_visible === false) return [];
            return message(row.role, parse(row.content_json), row.created_timestamp);
          });
          await reader.add(session.id, session.working_dir, turns, session.name || session.description, session.created_at);
        });
      }
    });
  }
}
async function zed(reader) {
  await reader.database(path5.join(reader.roots.local, process.platform === "linux" ? "zed" : "Zed", "threads", "threads.db"), async (db) => {
    for (const row of db.prepare("SELECT * FROM threads").iterate()) {
      if (row.parent_id) continue;
      await reader.attempt(async () => {
        if (row.data_type !== "zstd" && row.data_type !== "json") throw new Error("Unknown encoding");
        const data = parse(row.data_type === "zstd" ? zstdDecompressSync(row.data, { maxOutputLength: documentLimit }) : row.data);
        const turns = list(data.messages).flatMap((m) => {
          if (m.User) return message("user", m.User.content, m.User.timestamp);
          if (m.Agent) return message("assistant", m.Agent.content, m.Agent.timestamp);
          return message(m.role, m.content || m.segments, m.timestamp);
        });
        const folders = row.folder_paths ? parse(row.folder_paths) : data.folder_paths;
        await reader.add(row.id, folders?.[0], turns, row.summary || data.title, row.created_at || row.updated_at);
      });
    }
  });
}

// src/main/chat-import/editors.ts
import path6 from "node:path";
var hosts = ["Code", "Code - Insiders", "VSCodium"];
var dataFile = (file2) => /\.jsonl?$/i.test(file2);
function replayChanges(changes) {
  let state;
  for (const change of changes) {
    if (change.kind === 0) {
      state = change.v;
      continue;
    }
    const keys = change.k;
    if (!state || !Array.isArray(keys) || !keys.length || keys.some((k) => typeof k === "string" ? ["__proto__", "constructor", "prototype"].includes(k) : !Number.isSafeInteger(k) || k < 0)) {
      throw new Error("Invalid edit");
    }
    let current = state;
    for (const k of keys.slice(0, -1)) {
      if (!Object.hasOwn(current, k)) throw new Error("Missing edit target");
      current = current[k];
    }
    const key = keys.at(-1);
    if (Array.isArray(current) && (!Number.isInteger(key) || key > current.length)) throw new Error("Invalid index");
    const parent = current;
    switch (change.kind) {
      case 1:
        parent[key] = change.v;
        break;
      case 2: {
        const before = list(parent[key]);
        const offset = change.i ?? before.length;
        if (!Number.isInteger(offset) || offset < 0 || offset > before.length) throw new Error("Missing edits");
        parent[key] = before.slice(0, offset).concat(list(change.v));
        break;
      }
      case 3:
        delete parent[key];
        break;
      default:
        throw new Error("Unknown edit");
    }
  }
  if (!state) throw new Error("Empty session");
  return state;
}
async function copilotFile(reader, file2, folder) {
  const data = await read(file2);
  const rows = file2.endsWith(".jsonl") ? records(data) : [];
  const key = path6.basename(file2) === "events.jsonl" ? path6.basename(path6.dirname(file2)) : path6.parse(file2).name;
  if (rows[0]?.type) {
    const session = rows.find((r) => r.type === "session.start")?.data ?? {};
    if (session.parentSessionId || session.context?.parentSessionId) return;
    const turns2 = rows.flatMap((row) => {
      if (row.agentId || row.data?.parentToolCallId) return [];
      const role = row.type === "user.message" ? "user" : row.type === "assistant.message" ? "assistant" : null;
      return message(role, row.data?.content, row.timestamp, row.data?.model);
    });
    const title = rows.findLast((r) => r.type === "session.title_changed")?.data?.title;
    await reader.add(session.sessionId || key, session.context?.cwd || folder, turns2, title || session.title, session.startTime);
    return;
  }
  const doc = rows.length ? replayChanges(rows) : JSON.parse(data);
  const turns = list(doc.requests).flatMap((r) => {
    if (!r || r.isHidden || r.isCanceled && !r.message) return [];
    const response = typeof r.response === "string" ? r.response : list(r.response).filter((p) => p && (!p.kind || p.kind === "markdownContent")).map((p) => typeof p === "string" ? p : str(p.value ?? p.content?.value)).join("");
    return [
      ...message("user", r.message?.text ?? r.message, r.timestamp),
      ...message("assistant", response, r.responseTimestamp ?? r.timestamp, r.modelId)
    ];
  });
  await reader.add(doc.sessionId || key, folder || doc.workingDirectory, turns, doc.customTitle, doc.creationDate);
}
async function copilotDir(reader, dir, folder) {
  for (const file2 of (await children(dir, true)).reverse()) {
    if (dataFile(file2)) await reader.attempt(() => copilotFile(reader, file2, folder));
  }
}
async function copilot(reader) {
  for (const dir of await children(path6.join(reader.roots.home, ".copilot", "session-state"))) {
    const events = path6.join(dir, "events.jsonl");
    if (await stat(events)) await reader.attempt(() => copilotFile(reader, events));
  }
  for (const host of hosts) {
    const root = path6.join(reader.roots.config, host, "User");
    for (const user of [root, ...await children(path6.join(root, "profiles"))]) {
      await copilotDir(reader, path6.join(user, "globalStorage", "emptyWindowChatSessions"));
      for (const dir of await children(path6.join(user, "workspaceStorage"))) {
        await reader.attempt(async () => {
          const info = await metadata(path6.join(dir, "workspace.json"));
          const folder = folderOf(info.folder) || path6.dirname(folderOf(info.workspace) || ".");
          await copilotDir(reader, path6.join(dir, "chatSessions"), folderOf(folder));
          await copilotDir(reader, path6.join(dir, "GitHub.copilot-chat", "transcripts"), folderOf(folder));
        });
      }
    }
  }
}
var cursorFolder = (row) => {
  const uri = row.workspaceIdentifier?.uri;
  return folderOf(uri?.fsPath || uri?.external || uri) || folderOf(row.workspaceProjectDir);
};
async function cursor(reader) {
  const user = path6.join(reader.roots.config, "Cursor", "User");
  const projects = /* @__PURE__ */ new Map();
  const headers = /* @__PURE__ */ new Map();
  const excluded = /* @__PURE__ */ new Set();
  let workspaceHeadersComplete = true;
  const hidden = (row) => row?.isArchived || row?.isDraft || row?.isDeleted || row?.parentComposerId || row?.isBestOfNSubcomposer;
  for (const dir of await children(path6.join(user, "workspaceStorage"))) {
    await reader.attempt(async () => {
      const folder = folderOf((await metadata(path6.join(dir, "workspace.json"))).folder);
      if (folder) projects.set(folder.replace(/[^a-z0-9]+/gi, "-").replace(/^-/, "").toLowerCase(), folder);
    });
    const ok = await reader.database(path6.join(dir, "state.vscdb"), async (db) => {
      if (!hasTable(db, "ItemTable")) return;
      const item = db.prepare("SELECT value FROM ItemTable WHERE key='composer.composerData'").get();
      if (!item?.value) return;
      const workspace = await metadata(path6.join(dir, "workspace.json"));
      for (const header of list(parse(item.value).allComposers)) headers.set(header.composerId, { ...header, folder: workspace.folder });
    });
    if (!ok) workspaceHeadersComplete = false;
  }
  const globalReady = await reader.database(path6.join(user, "globalStorage", "state.vscdb"), async (db) => {
    if (!hasTable(db, "cursorDiskKV")) throw new Error("Unknown Cursor store");
    if (hasTable(db, "ItemTable")) {
      const row = db.prepare("SELECT value FROM ItemTable WHERE key='composer.composerHeaders'").get();
      if (row?.value) for (const h of list(parse(row.value).allComposers)) headers.set(h.composerId, h);
    }
    const byKey = db.prepare("SELECT value FROM cursorDiskKV WHERE key=?");
    const byPrefix = db.prepare("SELECT value FROM cursorDiskKV WHERE key >= ? AND key < ? AND value IS NOT NULL ORDER BY rowid");
    const composers = db.prepare("SELECT key, value FROM cursorDiskKV WHERE key GLOB 'composerData:*'");
    for (const row of composers.iterate()) {
      const id = str(row.key).slice("composerData:".length);
      excluded.add(id);
      if (row.value == null) continue;
      await reader.attempt(async () => {
        const h = headers.get(id);
        const meta = parse(row.value);
        if (hidden(h) || hidden(meta)) return;
        if ((headers.size || !workspaceHeadersComplete) && !h) return;
        let folder = folderOf(h?.folder) || cursorFolder(h ?? meta);
        const turns = [];
        const prefix = `bubbleId:${id}:`;
        const order = list(meta.fullConversationHeadersOnly);
        function* orderedBubbles() {
          for (const b of order) yield byKey.get(prefix + b.bubbleId);
        }
        const bubbles = order.length ? orderedBubbles() : byPrefix.iterate(prefix, `bubbleId:${id};`);
        for (const bubble of bubbles) {
          if (!bubble?.value) continue;
          const b = parse(bubble.value);
          if (b.isDeleted || b.isHidden || b.isAgenticBackgroundComposer) continue;
          folder ||= cursorFolder(b);
          turns.push(...message(
            b.type === 1 ? "user" : b.type === 2 ? "assistant" : null,
            b.text || b.rawText,
            b.createdAt || b.timestamp,
            b.modelInfo?.modelName
          ));
        }
        await reader.add(id, folder, turns, h?.name || meta.name, meta.createdAt || h?.createdAt);
      });
    }
  });
  if (!globalReady || !workspaceHeadersComplete) return;
  const cli = path6.join(reader.roots.home, ".cursor");
  const directories = /* @__PURE__ */ new Map();
  for (const workspace of await children(path6.join(cli, "chats"))) {
    await reader.attempt(async () => {
      for (const session of await children(workspace)) directories.set(path6.basename(session), session);
    });
  }
  for (const project of await children(path6.join(cli, "projects"))) {
    const root = path6.join(project, "agent-transcripts");
    const folder = projects.get(path6.basename(project).toLowerCase());
    for (const dir of [root, ...await children(root)]) {
      if (path6.basename(dir) === "subagents") continue;
      for (const file2 of await children(dir, true)) {
        const key = path6.parse(file2).name;
        const header = headers.get(key);
        if (!file2.endsWith(".jsonl") || excluded.has(key) || hidden(header)) continue;
        await reader.attempt(async () => {
          const session = directories.get(key);
          const sidecar = session && path6.join(session, "meta.json");
          if (!header && (!sidecar || !await stat(sidecar))) return;
          const info = sidecar ? await metadata(sidecar) : {};
          if (hidden(info)) return;
          const rows = records(await read(file2));
          const turns = rows.flatMap((r) => {
            const content = textOf(r.message?.content);
            const body = r.role === "user" ? /<user_query>([\s\S]*?)<\/user_query>/.exec(content)?.[1]?.trim() || content : content;
            return message(r.role, body, r.timestamp, r.message?.model);
          });
          await reader.add(
            key,
            folderOf(info.cwd) || folder || folderOf(header?.folder) || cursorFolder(header ?? {}),
            turns,
            header?.name || info.name,
            info.createdAt || (await stat(file2))?.mtimeMs
          );
        });
      }
    }
  }
}
async function tasks(reader) {
  const extension = reader.source === "roo" ? "rooveterinaryinc.roo-cline" : reader.source === "kilo" ? "kilocode.kilo-code" : "saoudrizwan.claude-dev";
  for (const host of [...hosts, "Cursor", "Windsurf"]) {
    const storage = path6.join(reader.roots.config, host, "User", "globalStorage", extension);
    const history = /* @__PURE__ */ new Map();
    await reader.attempt(async () => {
      const index = await metadata(path6.join(storage, "state", "taskHistory.json"));
      for (const task of list(index)) history.set(str(task.id), task);
    });
    for (const dir of await children(path6.join(storage, "tasks"))) {
      await reader.attempt(async () => {
        const id = path6.basename(dir);
        const meta = history.get(id) || await metadata(path6.join(dir, "history_item.json"));
        if (meta.parentTaskId || meta.isDeleted) return;
        const file2 = path6.join(dir, "api_conversation_history.json");
        if (!await stat(file2)) return;
        const rows = list(JSON.parse(await read(file2)));
        const turns = rows.flatMap((r) => {
          const raw = textOf(r.content);
          const text = r.role === "user" ? raw.replace(/<environment_details>[\s\S]*?<\/environment_details>/g, "").replace(/^\s*<task>([\s\S]*?)<\/task>\s*$/, "$1").trim() : raw;
          return message(r.role, text, r.ts || r.timestamp, r.model);
        });
        await reader.add(id, meta.cwd || meta.workspace, turns, meta.task || meta.title, meta.ts || Number(id));
      });
    }
  }
  if (reader.source !== "cline") return;
  for (const dir of await children(path6.join(reader.roots.home, ".cline", "data", "sessions"))) {
    await reader.attempt(async () => {
      const id = path6.basename(dir);
      const meta = await metadata(path6.join(dir, id + ".json"));
      const doc = await metadata(path6.join(dir, id + ".messages.json"));
      const turns = list(doc.messages ?? doc).filter((r) => !r.agentId || r.agentId === "lead").flatMap((r) => message(r.role, r.content, r.timestamp, r.model));
      await reader.add(id, meta.cwd, turns, meta.title, meta.createdAt);
    });
  }
}

// src/main/chat-import/exports.ts
import { createHash as createHash2 } from "node:crypto";
import path7 from "node:path";
function branch(doc) {
  const turns = [];
  const seen = /* @__PURE__ */ new Set();
  let id = doc.current_node;
  while (id) {
    if (seen.has(id) || !Object.hasOwn(doc.mapping, id)) throw new Error("Invalid chat branch");
    seen.add(id);
    const node = doc.mapping[id];
    const m = node.message;
    if (m && !m.metadata?.is_visually_hidden_from_conversation && (!m.recipient || m.recipient === "all") && ["text", "multimodal_text"].includes(m.content?.content_type)) {
      turns.push(...message(m.author?.role, m.content.parts?.filter((part) => typeof part === "string"), m.create_time, m.metadata?.model_slug));
    }
    id = node.parent;
  }
  return turns.reverse();
}
function exportedTurns(doc) {
  if (doc.mapping) return branch(doc);
  return list(doc.chat_messages || doc.messages).flatMap((m) => {
    const role = m.sender === "human" ? "user" : m.sender || m.role;
    return message(role, m.text || m.content, m.created_at || m.timestamp, m.model);
  });
}
function markdown(data) {
  const turns = [];
  let fence = "";
  let role = "";
  let body = [];
  const flush = () => {
    turns.push(...message(role, body.join("\n").trim().replace(/\n---$/, "").trimEnd()));
    body = [];
  };
  for (const line of data.split(/\r?\n/)) {
    const delimiter = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (delimiter) {
      if (!fence) fence = delimiter;
      else if (delimiter.startsWith(fence)) fence = "";
    }
    if (fence) {
      if (role) body.push(line);
      continue;
    }
    const label = /^(?:#{1,4}\s+|\*\*)(User(?: Input)?|Human|You|Assistant|Cursor|Claude|ChatGPT|Gemini|Warp|Cascade|Antigravity|Planner Response|Amazon Q):?(?:\*\*)?\s*$/i.exec(line) ?? /^(USER|AGENT):\s*$/.exec(line);
    if (label) {
      flush();
      role = /^(user( input)?|human|you)$/i.test(label[1]) ? "user" : "assistant";
    } else if (role) body.push(line);
  }
  flush();
  if (!turns.some((m) => m.role === "assistant")) throw new Error("No labelled replies");
  return turns;
}
function aider(data) {
  const sessions = [];
  let fence = "";
  let tool = false;
  for (const line of data.split(/\r?\n/)) {
    const start = !fence && /^# aider chat started at (.+)$/.exec(line);
    if (start) {
      sessions.push({ date: start[1], turns: [] });
      tool = false;
      continue;
    }
    const turns = sessions.at(-1)?.turns;
    if (!turns) continue;
    if (!fence && line.startsWith("#### ")) {
      const prompt = line.slice(5);
      tool = /^(?:\/\w+|!)/.test(prompt);
      if (!tool) turns.push(...message("user", prompt));
      continue;
    }
    if (!turns.length) continue;
    if (!fence && line.startsWith("> ")) tool = true;
    if (tool) {
      if (!line.trim()) tool = false;
      continue;
    }
    const delimiter = /^(\x60{3,}|~{3,})/.exec(line)?.[1];
    if (delimiter) fence = !fence ? delimiter : delimiter.startsWith(fence) ? "" : fence;
    const last = turns.at(-1);
    if (last.role === "assistant") last.text += "\n" + line;
    else turns.push(...message("assistant", line));
  }
  return sessions;
}
async function exportsFromFiles(reader) {
  for (const file2 of reader.roots.exports ?? []) {
    await reader.attempt(async () => {
      const data = await read(file2);
      const name = path7.parse(file2);
      const modified = (await stat(file2))?.mtimeMs;
      const add = async (doc2, turns) => {
        if (!turns.some((m) => m.role === "user")) throw new Error("No readable question");
        const fallback = () => createHash2("sha256").update(JSON.stringify(turns)).digest("hex");
        const key = str(doc2.conversation_id || doc2.uuid || doc2.id) || fallback();
        await reader.add(key, null, turns, doc2.title || doc2.name || name.name, doc2.create_time || doc2.created_at || turns[0]?.time || modified);
      };
      if (name.ext.toLowerCase() === ".md") {
        if (!/^# aider chat started at /m.test(data)) return add({}, markdown(data));
        for (const session of aider(data)) {
          if (session.turns.length) await add({ created_at: session.date, title: session.turns[0].text }, session.turns);
        }
        return;
      }
      const doc = name.ext.toLowerCase() === ".jsonl" ? records(data) : JSON.parse(data);
      if (!Array.isArray(doc)) return add(doc, exportedTurns(doc));
      if (!doc.length) throw new Error("Empty export");
      if (doc[0]?.role || doc[0]?.sender) return add({}, exportedTurns({ messages: doc }));
      for (const chat of doc) await reader.attempt(() => add(chat, exportedTurns(chat)));
    });
  }
}

// src/main/chat-import/files.ts
import path8 from "node:path";
async function pi(reader) {
  const base = path8.join(reader.roots.home, ".pi", "agent", "sessions");
  for (const dir of [base, ...await children(base)]) {
    for (const file2 of await children(dir, true)) {
      if (!file2.endsWith(".jsonl")) continue;
      await reader.attempt(async () => {
        const [header, ...events] = records(await read(file2));
        if (header?.type !== "session") return;
        const parents = new Map(events.map((event) => [event.id, event]));
        let leaf = events.at(-1);
        let chain = events;
        if (leaf?.id && Object.hasOwn(leaf, "parentId")) {
          chain = [];
          while (leaf) {
            if (!parents.delete(leaf.id)) throw new Error("Invalid branch");
            chain.push(leaf);
            if (!leaf.parentId) break;
            leaf = parents.get(leaf.parentId);
            if (!leaf) throw new Error("Missing parent");
          }
          chain.reverse();
        }
        const turns = chain.filter((e) => e.type === "message").flatMap(({ message: m, timestamp }) => message(m.role, m.content, timestamp || m.timestamp, m.model));
        const title = chain.findLast((e) => e.type === "session_info")?.name;
        await reader.add(header.id || path8.parse(file2).name, header.cwd, turns, title, header.timestamp);
      });
    }
  }
}
async function continueChats(reader) {
  const root = path8.join(reader.roots.home, ".continue", "sessions");
  const lookup = /* @__PURE__ */ new Map();
  await reader.attempt(async () => {
    for (const row of list(await metadata(path8.join(root, "sessions.json")))) lookup.set(row.sessionId, row);
  });
  for (const file2 of await children(root, true)) {
    if (!file2.endsWith(".json") || path8.basename(file2) === "sessions.json") continue;
    await reader.attempt(async () => {
      const data = await metadata(file2);
      const meta = lookup.get(data.sessionId);
      const turns = list(data.history).flatMap(({ message: m }) => message(m?.role, m?.content, m?.timestamp, m?.model));
      await reader.add(
        data.sessionId || path8.parse(file2).name,
        data.workspaceDirectory || meta?.workspaceDirectory,
        turns,
        data.title || meta?.title,
        meta?.dateCreated || (await stat(file2))?.mtimeMs
      );
    });
  }
}
async function kiro(reader) {
  const root = path8.join(reader.roots.home, ".kiro", "sessions");
  for (const dir of await children(root)) {
    if (path8.basename(dir) === "cli") {
      for (const file2 of await children(dir, true)) {
        if (!file2.endsWith(".jsonl")) continue;
        await reader.attempt(async () => {
          const meta = await metadata(file2.slice(0, -1));
          const turns = [];
          let last = "";
          for (const { kind, data } of records(await read(file2))) {
            const role = kind === "Prompt" ? "user" : kind === "AssistantMessage" ? "assistant" : null;
            if (!role) continue;
            const text = textOf(data.content);
            if (role === "assistant" && last && last === data.message_id && turns.at(-1)?.role === role) turns.at(-1).text += text;
            else turns.push(...message(role, text, data.meta?.timestamp, data.model));
            last = data.message_id;
          }
          await reader.add(meta.sessionId || path8.parse(file2).name, meta.cwd, turns, meta.title, meta.createdAt);
        });
      }
      continue;
    }
    for (const session of await children(dir)) {
      if (!path8.basename(session).startsWith("sess_")) continue;
      await reader.attempt(async () => {
        const meta = await metadata(path8.join(session, "session.json"));
        const turns = records(await read(path8.join(session, "messages.jsonl"))).flatMap(({ payload, timestamp }) => message(payload?.type, payload?.content, timestamp, meta.model));
        await reader.add(meta.id || path8.basename(session), meta.workspacePaths?.[0], turns, meta.title, meta.createdAt);
      });
    }
  }
}
var entities = { quot: '"', apos: "'", lt: "<", gt: ">", amp: "&" };
function xmlText(value) {
  return value.replace(/&(quot|apos|lt|gt|amp|#\d+|#x[\da-f]+);/gi, (_, key) => entities[key] || String.fromCodePoint(key.startsWith("#x") ? parseInt(key.slice(2), 16) : Number(key.slice(1))));
}
function options(xml) {
  return new Map([...xml.matchAll(/<option\s+name="(\w+)"\s+value="([^"]*)"/g)].map((m) => [m[1], xmlText(m[2])]));
}
async function agentEvents(file2) {
  const [version, ...rows] = (await read(file2)).trim().split(/\r?\n/);
  if (version !== "AUI_EVENTS_V1") throw new Error("Unknown JetBrains event log");
  const turns = [];
  for (const line of rows) {
    const { type, prompt, event } = JSON.parse(Buffer.from(line, "base64").toString("utf8"));
    if (type?.endsWith("ChatSessionUserPromptEvent")) turns.push(...message("user", prompt));
    if (event?.kind?.endsWith("MarkdownBlockUpdatedEvent")) {
      const last = turns.at(-1);
      if (last?.role === "assistant") last.text += str(event.textChunk);
      else turns.push(...message("assistant", event.textChunk));
    }
  }
  return turns;
}
async function jetbrains(reader) {
  for (const ide of await children(path8.join(reader.roots.config, "JetBrains"))) {
    const folders = /* @__PURE__ */ new Map();
    const recent = path8.join(ide, "options", "recentProjects.xml");
    await reader.attempt(async () => {
      if (!await stat(recent)) return;
      for (const entry of (await read(recent)).matchAll(/<entry key="([^"]+)">([\s\S]*?)<\/entry>/g)) {
        const id = /projectWorkspaceId="([^"]+)"/.exec(entry[2])?.[1];
        if (id) folders.set(id, xmlText(entry[1]).replace("$USER_HOME$", reader.roots.home));
      }
    });
    for (const file2 of await children(path8.join(ide, "workspace"), true)) {
      if (!file2.endsWith(".xml")) continue;
      await reader.attempt(async () => {
        const xml = await read(file2);
        if (!xml.includes("ChatSessionStateTemp")) return;
        for (const [chat] of xml.matchAll(/<SerializedChat>[\s\S]*?<\/SerializedChat>/g)) {
          const blocks = /<SerializedChatMessage>[\s\S]*?<\/SerializedChatMessage>/g;
          const meta = options(chat.replace(blocks, ""));
          const id = meta.get("uid");
          if (!id || !/^[\w-]+$/.test(id)) continue;
          const turns = meta.get("chatModelId")?.startsWith("agent_") ? await agentEvents(path8.join(ide, "aia-task-history", id + ".events")) : [...chat.matchAll(blocks)].flatMap(([block]) => {
            const fields = options(block);
            const author = fields.get("author");
            if (author && !["User", "Assistant"].includes(author)) return [];
            return message(author === "Assistant" ? "assistant" : "user", fields.get("displayContent"), fields.get("timestamp"));
          });
          await reader.add(id, folders.get(path8.parse(file2).name), turns, meta.get("text"), meta.get("timestamp") || meta.get("modifiedAt"));
        }
      });
    }
  }
}
async function amazonQ(reader) {
  for (const file2 of await children(path8.join(reader.roots.home, ".aws", "amazonq", "history"), true)) {
    if (!/^chat-history-.*\.json$/.test(path8.basename(file2))) continue;
    await reader.attempt(async () => {
      const doc = await metadata(file2);
      const tabs = list(doc.collections).find((c) => c.name === "tabs");
      if (!tabs) throw new Error("Unknown Amazon Q format");
      for (const tab of list(tabs.data)) {
        if (tab.deleted || tab.archived) continue;
        await reader.attempt(async () => {
          const turns = list(tab.conversations).flatMap((c) => list(c.messages).flatMap((m) => message(m.type === "prompt" ? "user" : m.type === "answer" ? "assistant" : null, m.body, m.timestamp)));
          await reader.add(tab.historyId || tab.conversations[0]?.conversationId, tab.workspaceFolder, turns, tab.title, tab.meta?.created || tab.updatedAt);
        });
      }
    });
  }
}
async function vibe(reader) {
  for (const dir of await children(path8.join(reader.roots.home, ".vibe", "logs", "session"))) {
    await reader.attempt(async () => {
      const meta = await metadata(path8.join(dir, "meta.json"));
      if (meta.archived || meta.parent_session_id) return;
      const turns = records(await read(path8.join(dir, "messages.jsonl"))).flatMap((row) => {
        const m = row.message || row;
        return message(m.role === "model" ? "assistant" : m.role, m.content, row.timestamp || m.timestamp, m.model || meta.config?.active_model);
      });
      await reader.add(meta.session_id || path8.basename(dir), meta.environment?.working_directory || meta.cwd, turns, meta.title, meta.start_time);
    });
  }
}

// src/main/chat-import/google.ts
import path9 from "node:path";
function request(content) {
  const body = /<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/.exec(content)?.[1] ?? content;
  return body.replace(/<(ADDITIONAL_METADATA|USER_SETTINGS_CHANGE)>[\s\S]*?<\/\1>/g, "").trim();
}
async function antigravity(reader) {
  const base = path9.join(reader.roots.home, ".gemini");
  for (const root of await children(base)) {
    if (!/^antigravity(?:[-.].*)?$/i.test(path9.basename(root))) continue;
    const summaries = /* @__PURE__ */ new Map();
    const hidden = /* @__PURE__ */ new Set();
    const folders = /* @__PURE__ */ new Map();
    const cacheReady = await reader.attempt(async () => {
      const data = await metadata(path9.join(root, "cache", "conversation_metadata.json"));
      for (const [key, entry] of Object.entries(data.conversations ?? {})) {
        if (entry.summary) summaries.set(key, entry.summary);
      }
      const recent = await metadata(path9.join(root, "cache", "last_conversations.json"));
      for (const [folder, id] of Object.entries(recent)) folders.set(str(id), folder);
    });
    const summaryReady = await reader.database(path9.join(root, "conversation_summaries.db"), async (db) => {
      for (const row of db.prepare("SELECT conversation_id, title, workspace_uris FROM conversation_summaries").iterate()) {
        summaries.set(str(row.conversation_id), row);
      }
      const columns = db.prepare("PRAGMA table_info(conversation_summaries)").all().map((row) => row.name);
      for (const column of ["parent_conversation_id", "non_top_level", "archived"]) {
        if (!columns.includes(column)) continue;
        for (const row of db.prepare(`SELECT conversation_id FROM conversation_summaries WHERE ${column} NOT IN ('',0)`).iterate()) {
          hidden.add(str(row.conversation_id));
        }
      }
      if (hasTable(db, "conversations_fts")) {
        for (const row of db.prepare("SELECT DISTINCT conversation_id FROM conversations_fts WHERE archived=1").iterate()) hidden.add(str(row.conversation_id));
      }
    });
    if (!cacheReady || !summaryReady) continue;
    for (const dir of await children(path9.join(root, "brain"))) {
      const id = path9.basename(dir);
      const summary = summaries.get(id);
      if (hidden.has(id) || summary?.Archived || summary?.ParentConversationId) continue;
      await reader.attempt(async () => {
        const logs = path9.join(dir, ".system_generated", "logs");
        const full = path9.join(logs, "transcript_full.jsonl");
        const file2 = (await stat(full))?.size ? full : path9.join(logs, "transcript.jsonl");
        if (!await stat(file2)) return;
        const uris = summary?.workspace_uris ? parse(summary.workspace_uris) : summary?.WorkspaceURIs;
        let folder = folderOf(uris?.[0]) || folders.get(id);
        const turns = [];
        for (const row of records(await read(file2))) {
          if (row.source === "USER_EXPLICIT") {
            const content = str(row.content);
            const text = request(content);
            if (/\[Pigeon app\]|^You are running inside Pigeon,/i.test(content) || /^You are running inside Pigeon,/i.test(text)) return;
            const meta = /<ADDITIONAL_METADATA>([\s\S]*?)<\/ADDITIONAL_METADATA>/.exec(content)?.[1];
            if (!folder && meta?.trim().startsWith("{")) folder = folderOf(JSON.parse(meta).cwd);
            turns.push(...message("user", text, row.created_at));
          } else if (row.source === "MODEL" && (!row.type || row.type === "PLANNER_RESPONSE")) {
            turns.push(...message("assistant", row.content, row.created_at, row.model));
          }
        }
        await reader.add(id, folder, turns, summary?.title || summary?.Summary);
      });
    }
  }
}
function replayGemini(data) {
  const [header, ...events] = records(data);
  const messages = /* @__PURE__ */ new Map();
  let n = 0;
  const add = (row) => messages.set(str(row.id) || `#${n++}`, row);
  list(header.messages).forEach(add);
  for (const event of events) {
    if (event.$set) {
      Object.assign(header, { summary: event.$set.summary ?? header.summary });
      list(event.$set.messages).forEach(add);
    } else if (event.$rewindTo) {
      const keys = [...messages.keys()];
      const start = keys.indexOf(event.$rewindTo);
      if (start < 0) throw new Error("Invalid rewind");
      for (const id of keys.slice(start)) messages.delete(id);
    } else if (event.type) add(event);
  }
  return { ...header, messages: [...messages.values()] };
}
async function gemini(reader) {
  const root = path9.join(reader.roots.home, ".gemini");
  const paths = /* @__PURE__ */ new Map();
  await reader.attempt(async () => {
    const config = await metadata(path9.join(root, "projects.json"));
    for (const [folder, key] of Object.entries(config.projects ?? config)) paths.set(str(key), folder);
  });
  for (const dir of await children(path9.join(root, "tmp"))) {
    const marker = path9.join(dir, ".project_root");
    const folder = paths.get(path9.basename(dir)) || await stat(marker) && (await read(marker)).trim();
    for (const file2 of (await children(path9.join(dir, "chats"), true)).reverse()) {
      if (!/^session.*\.jsonl?$/i.test(path9.basename(file2))) continue;
      await reader.attempt(async () => {
        const data = await read(file2);
        const doc = file2.endsWith(".jsonl") ? replayGemini(data) : JSON.parse(data);
        if (doc.kind === "subagent" || doc.parentSessionId) return;
        const turns = list(doc.messages).flatMap((m) => {
          const role = ["gemini", "model"].includes(m.type) ? "assistant" : m.type;
          return message(role, m.displayContent || m.content, m.timestamp, m.model);
        });
        await reader.add(doc.sessionId || path9.parse(file2).name, folder || doc.cwd, turns, doc.summary || doc.title, doc.startTime);
      });
    }
  }
}

// src/main/chat-import/sources.ts
var sources = {
  antigravity,
  orca,
  t3,
  copilot,
  cursor,
  gemini,
  opencode: openCode,
  jetbrains,
  cline: tasks,
  roo: tasks,
  kilo: async (reader) => {
    await reader.attempt(() => tasks(reader));
    await openCode(reader);
  },
  pi,
  amazonq: amazonQ,
  continue: continueChats,
  vibe,
  kiro,
  goose,
  zed,
  exports: exportsFromFiles
};
function fingerprint(chat) {
  const hash = createHash3("sha256").update(JSON.stringify([chat.folder, chat.title, chat.at]));
  for (const m of chat.messages) hash.update(JSON.stringify(m));
  return hash.digest("hex");
}
async function scan(job, save) {
  const result = { chats: /* @__PURE__ */ new Map(), issues: {}, added: [], skipped: 0, writeFailures: 0 };
  const selected = job.write && new Set([...job.write.chosen.values()].map((c) => c.source));
  const remaining = new Set(job.write?.chosen.keys());
  const remember = (id, item) => async () => {
    result.chats.set(id, item);
  };
  const publish = (chat) => async () => {
    try {
      if (await save(chat)) result.added.push(chat.id);
      remaining.delete(chat.id);
    } catch {
      result.writeFailures++;
    }
  };
  for (const source of Object.keys(sources)) {
    if (selected && !selected.has(source)) continue;
    const reader = new Reader(source, job.roots, async (chat) => {
      if (job.exclude.has(chat.id) || job.exclude.has(chat.original.toLowerCase())) return;
      const { id, folder, at } = chat;
      if (!job.write) {
        await reader.whenStable(remember(id, { source, folder, at, stamp: fingerprint(chat) }));
        return;
      }
      const wanted = job.write.chosen.get(id);
      if (!wanted || wanted.stamp !== fingerprint(chat)) return;
      await reader.whenStable(publish(chat), chat.messages.reduce((n, m) => n + 2 * m.text.length, 0));
    });
    await reader.attempt(() => sources[source](reader));
    if (reader.failures) result.issues[source] = reader.failures;
  }
  result.skipped = remaining.size;
  return result;
}
function runInWorker(file2, job) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(file2, { workerData: job });
    worker.once("message", resolve);
    const fail = () => reject(new Error("The chat scan stopped. Try again."));
    worker.once("error", fail);
    worker.once("exit", fail);
  });
}

// src/main/import-chats.ts
function cleanTitle(raw) {
  if (typeof raw !== "string") return "";
  const t = raw.replace(/<\/?[a-z_][a-z0-9_-]*>/gi, " ").replace(/\s+/g, " ").trim();
  if (!t || /^# (Files mentioned by the user|AGENTS\.md)/i.test(t)) return "";
  return t.length > 120 ? `${t.slice(0, 119).trimEnd()}\u2026` : t;
}
var projectDir = (projects, folder) => {
  const enc = encodeCwd(folder);
  return path10.join(projects, enc.length > 200 ? enc.slice(0, 200) : enc);
};
var exists = (e) => e.code === "EEXIST";
async function writeTranscript(c, dest, entries) {
  await fsp.mkdir(path10.dirname(dest), { recursive: true });
  const tmp = `${dest}.${randomUUID2()}.tmp`;
  try {
    const fh = await fsp.open(tmp, "wx");
    let typed = false;
    try {
      let batch = c.title ? JSON.stringify(titleEntry(c.id, c.title)) + "\n" : "";
      for await (const e of entries) {
        if (e.type === "user" && typeof e.message?.content === "string") typed = true;
        batch += JSON.stringify({ ...e, chatImport: true }) + "\n";
        if (batch.length > 1 << 20) {
          await fh.writeFile(batch);
          batch = "";
        }
      }
      if (batch) await fh.writeFile(batch);
    } finally {
      await fh.close();
    }
    if (!typed) return false;
    try {
      await fsp.link(tmp, dest);
    } catch (e) {
      if (exists(e)) throw e;
      try {
        await fsp.copyFile(tmp, dest, fs5.constants.COPYFILE_EXCL);
      } catch (err) {
        if (!exists(err)) await fsp.rm(dest, { force: true }).catch(() => {
        });
        throw err;
      }
    }
    return true;
  } finally {
    await fsp.rm(tmp, { force: true, maxRetries: 3 }).catch((e) => log("app", `import: ${path10.basename(tmp)} left behind: ${e.message}`));
  }
}
var titleEntry = (sessionId, title) => ({ type: "ai-title", aiTitle: title, sessionId });
function* externalEntries(chat, version) {
  const fallback = importLabels[chat.source];
  const writer = new EntryWriter({ sessionId: chat.id, cwd: chat.folder, model: fallback, threadId: "", version }, null);
  let at = chat.at;
  for (const m of chat.messages) {
    at = m.time || at;
    writer.at(at);
    writer.setModel(m.model || fallback);
    const entry = m.role === "user" ? writer.user(m.text) : writer.assistantText(m.text);
    delete entry.codex;
    yield { ...entry, importedFrom: chat.source };
  }
}
async function runImportJob(job, workerFile) {
  if (workerFile) return runInWorker(workerFile, job);
  const write = job.write;
  if (write?.chosen.size) {
    const root = path10.dirname(write.target);
    await fsp.mkdir(root, { recursive: true });
    write.target = path10.join(await fsp.realpath(root), "projects");
  }
  return scan(job, async (chat) => {
    if (!write) return false;
    const dest = path10.join(projectDir(write.target, chat.folder), chat.id + ".jsonl");
    try {
      await localPath(path10.dirname(dest));
      return await writeTranscript({ id: chat.id, title: cleanTitle(chat.title) }, dest, externalEntries(chat, write.version));
    } catch (e) {
      if (exists(e)) return false;
      throw e;
    }
  });
}

// src/main/chat-import/worker.ts
parentPort.postMessage(await runImportJob(workerData));
//# sourceMappingURL=import-worker.mjs.map
