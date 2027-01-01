import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);

// src/main/index/worker.ts
import { parentPort, workerData } from "node:worker_threads";

// src/main/index/db.ts
import { DatabaseSync } from "node:sqlite";
var SCHEMA_VERSION = 5;
function openDb(file, { readOnly = false } = {}) {
  const db2 = new DatabaseSync(file, { readOnly });
  db2.exec("PRAGMA busy_timeout = 4000");
  if (!readOnly) {
    db2.exec("PRAGMA journal_mode = WAL");
    db2.exec("PRAGMA synchronous = NORMAL");
    migrate(db2);
    addTags(db2);
    addTeam(db2);
    addProjects(db2);
  }
  db2.exec("PRAGMA foreign_keys = OFF");
  return db2;
}
function addTags(db2) {
  const cols = db2.prepare("PRAGMA table_info(edits)").all();
  if (cols.length && !cols.some((c) => c.name === "tags")) db2.exec("ALTER TABLE edits ADD COLUMN tags TEXT");
  db2.exec("CREATE TABLE IF NOT EXISTS tag_defs (id TEXT PRIMARY KEY, name TEXT, color TEXT, deleted INTEGER)");
}
function addTeam(db2) {
  const cols = new Set(db2.prepare("PRAGMA table_info(edits)").all().map((c) => c.name));
  if (!cols.has("pinned_by")) db2.exec("ALTER TABLE edits ADD COLUMN pinned_by TEXT");
  if (!cols.has("private")) db2.exec("ALTER TABLE edits ADD COLUMN private INTEGER");
  db2.exec("CREATE TABLE IF NOT EXISTS personal (person TEXT NOT NULL, conversation_id TEXT NOT NULL, my_pin INTEGER, follow INTEGER, PRIMARY KEY (person, conversation_id)) WITHOUT ROWID");
  db2.exec("CREATE TABLE IF NOT EXISTS senders (conversation_id TEXT PRIMARY KEY, sig TEXT NOT NULL, started_by TEXT, sent TEXT NOT NULL, machines TEXT NOT NULL, uploaded_to TEXT, last_by TEXT, last_ts TEXT)");
}
function addProjects(db2) {
  if (!db2.prepare("PRAGMA table_info(conversations)").all().some((c) => c.name === "chat_import")) {
    db2.exec("ALTER TABLE conversations ADD COLUMN chat_import INTEGER NOT NULL DEFAULT 0");
    db2.exec("UPDATE conversations SET sig = ''");
  }
  for (const t of ["edits", "personal"]) if (!db2.prepare(`PRAGMA table_info(${t})`).all().some((c) => c.name === "project")) db2.exec(`ALTER TABLE ${t} ADD COLUMN project TEXT`);
  db2.exec("CREATE TABLE IF NOT EXISTS project_defs (person TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY (person, id)) WITHOUT ROWID");
}
function migrate(db2) {
  db2.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)");
  const row = db2.prepare("SELECT value FROM meta WHERE key = 'schema'").get();
  const current = Number(row?.value || 0);
  if (current === SCHEMA_VERSION) return;
  const keepState = current > 0 ? safeAll(db2, "SELECT conversation_id, seen_at, seen_last_at FROM local_state") : [];
  const keepApp = current > 0 ? safeAll(db2, "SELECT conversation_id, cwd, created_at FROM app_sessions") : [];
  db2.exec(`
    DROP TABLE IF EXISTS sources;
    DROP TABLE IF EXISTS conversations;
    DROP TABLE IF EXISTS items;
    DROP TABLE IF EXISTS fts;
    DROP TABLE IF EXISTS fts_rows;
    DROP TABLE IF EXISTS fts_title;
    DROP TABLE IF EXISTS fts_vocab;
    DROP TABLE IF EXISTS edits;
    DROP TABLE IF EXISTS local_state;
    DROP TABLE IF EXISTS app_sessions;
    DROP TABLE IF EXISTS machines;
    DROP TABLE IF EXISTS machine_activity;
  `);
  db2.exec(`
    CREATE TABLE sources (
      path TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      size INTEGER NOT NULL,
      mtime_ms INTEGER NOT NULL
    );
    CREATE INDEX sources_conv ON sources(conversation_id);

    CREATE TABLE conversations (
      id TEXT PRIMARY KEY,
      sig TEXT NOT NULL,
      primary_path TEXT,
      local_path TEXT,
      repo_dir TEXT,
      folder_key TEXT,
      project_id TEXT NOT NULL,
      project_label TEXT NOT NULL,
      title TEXT NOT NULL,
      first_prompt TEXT,
      last_prompt TEXT,
      preview TEXT NOT NULL DEFAULT '',
      started_at TEXT,
      last_at TEXT,
      prompts INTEGER NOT NULL DEFAULT 0,
      bytes INTEGER NOT NULL DEFAULT 0,
      last_pc TEXT,
      pcs TEXT NOT NULL DEFAULT '[]',
      cwd TEXT,
      git_branch TEXT,
      model TEXT,
      version TEXT,
      context_tokens INTEGER,
      peak_context_tokens INTEGER NOT NULL DEFAULT 0,
      local_mtime_ms INTEGER,
      item_count INTEGER NOT NULL DEFAULT 0,
      indexed_at TEXT NOT NULL
    );
    CREATE INDEX conversations_last ON conversations(last_at DESC);
    CREATE INDEX conversations_project ON conversations(project_id);

    CREATE TABLE items (
      conversation_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      json TEXT NOT NULL,
      PRIMARY KEY (conversation_id, seq)
    ) WITHOUT ROWID;

    CREATE VIRTUAL TABLE fts USING fts5(body, conversation_id UNINDEXED, seq UNINDEXED, role UNINDEXED, tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3');
    CREATE TABLE fts_rows (conversation_id TEXT NOT NULL, row INTEGER NOT NULL);
    CREATE INDEX fts_rows_conv ON fts_rows(conversation_id);
    CREATE VIRTUAL TABLE fts_title USING fts5(title, conversation_id UNINDEXED, tokenize = 'unicode61 remove_diacritics 2', prefix = '1 2 3');
    CREATE VIRTUAL TABLE fts_vocab USING fts5vocab(fts, 'row');

    CREATE TABLE edits (
      conversation_id TEXT PRIMARY KEY,
      pinned INTEGER,
      title TEXT,
      archived INTEGER,
      deleted INTEGER,
      app INTEGER,
      tags TEXT
    );

    CREATE TABLE tag_defs (
      id TEXT PRIMARY KEY,
      name TEXT,
      color TEXT,
      deleted INTEGER
    );

    CREATE TABLE local_state (
      conversation_id TEXT PRIMARY KEY,
      seen_at TEXT,
      seen_last_at TEXT
    );

    CREATE TABLE app_sessions (
      conversation_id TEXT PRIMARY KEY,
      cwd TEXT,
      created_at TEXT
    );

    CREATE TABLE machines (
      prefix TEXT PRIMARY KEY,
      name TEXT NOT NULL
    );

    CREATE TABLE machine_activity (
      name TEXT PRIMARY KEY,
      last_push_at TEXT
    );
  `);
  const insState = db2.prepare("INSERT OR REPLACE INTO local_state (conversation_id, seen_at, seen_last_at) VALUES (?, ?, ?)");
  for (const r of keepState) insState.run(r.conversation_id, r.seen_at, r.seen_last_at);
  const insApp = db2.prepare("INSERT OR REPLACE INTO app_sessions (conversation_id, cwd, created_at) VALUES (?, ?, ?)");
  for (const r of keepApp) insApp.run(r.conversation_id, r.cwd, r.created_at);
  db2.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', ?)").run(String(SCHEMA_VERSION));
}
function safeAll(db2, sql) {
  try {
    return db2.prepare(sql).all();
  } catch {
    return [];
  }
}
function getMeta(db2, key) {
  const r = db2.prepare("SELECT value FROM meta WHERE key = ?").get(key);
  return r?.value ?? null;
}
function setMeta(db2, key, value) {
  db2.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").run(key, value);
}
function tx(db2, fn) {
  db2.exec("BEGIN IMMEDIATE");
  try {
    const out = fn();
    db2.exec("COMMIT");
    return out;
  } catch (e) {
    try {
      db2.exec("ROLLBACK");
    } catch {
    }
    throw e;
  }
}

// src/main/index/indexer.ts
import fs5 from "node:fs";
import path4 from "node:path";

// src/shared/agent-call.ts
var AGENTS_SERVER = "conversations_agents";
var START_TOOL = "start_agent";
var RESULT_TOOL = "agent_result";
var START_TOOL_NAME = `mcp__${AGENTS_SERVER}__${START_TOOL}`;
var RESULT_TOOL_NAME = `mcp__${AGENTS_SERVER}__${RESULT_TOOL}`;
var FILES = "Files it changed: ";
var ANSWER = "Its answer:";
var HEAD = /^(.+?) (?:(finished) in|(was stopped)(?: by the user)? after|(couldn't finish) after) (.+?) \(agent ([\w-]+)\)\.$/;
var BACKGROUND = /^(.+?) is working in the background \(agent ([\w-]+)\)\.$/;
function readResult(text) {
  if (!text) return null;
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const bg = BACKGROUND.exec(lines[0]);
  if (bg) return { label: bg[1], outcome: "background", took: null, id: bg[2], files: [], answer: null, reason: null };
  const m = HEAD.exec(lines[0]);
  if (!m) return null;
  const outcome = m[2] ? "finished" : m[3] ? "stopped" : "failed";
  const at = lines.indexOf(ANSWER);
  const head = at < 0 ? lines.slice(1) : lines.slice(1, at);
  const files = head.find((l) => l.startsWith(FILES))?.slice(FILES.length).split(", ").filter(Boolean) ?? [];
  const reason = outcome === "failed" ? head.find((l) => l.trim() && !l.startsWith(FILES)) ?? null : null;
  const answer = at < 0 ? null : lines.slice(at + 1).join("\n").trim();
  return { label: m[1], outcome, took: m[5], id: m[6], files, answer: answer && answer !== "(It wrote no answer.)" ? answer : null, reason };
}

// src/shared/inline-images.ts
var IMAGE_EXT = /\.(png|jpe?g|gif|webp)$/i;
var MAX_IMAGES_PER_ITEM = 8;
var MAX_IMAGE_BYTES = 20 * 1024 * 1024;
var MAX_SCAN_CHARS = 64 * 1024;
var MAX_SCAN_LINE = 2e3;
function mediaTypeOf(p) {
  const m = IMAGE_EXT.exec(p);
  if (!m) return null;
  const ext = m[1].toLowerCase();
  return ext === "png" ? "image/png" : ext === "gif" ? "image/gif" : ext === "webp" ? "image/webp" : "image/jpeg";
}
var EXT = "(?:png|jpe?g|gif|webp)";
var END = "(?!\\.?[A-Za-z0-9]|:\\w)";
var PLAIN_CHAR = "[^\\s<>:\"|?*`'()\\[\\]{}]";
var WINDOWS = new RegExp(`(?<![A-Za-z0-9])[A-Za-z]:[\\\\/]${PLAIN_CHAR}*?\\.${EXT}${END}`, "gi");
var WINDOWS_LINE = new RegExp(`(?<=(?:^|\\b(?:to|at|as|into)\\s+|[:=]\\s*))[A-Za-z]:[\\\\/][^<>:"|?*\\r\\n\`']*?\\.${EXT}(?=[.,;!)]?[ \\t]*$)`, "gim");
var PLAIN = new RegExp(`(?<![\\w.:/\\\\~@%-])${PLAIN_CHAR}*[\\w-]\\.${EXT}${END}`, "gi");
var QUOTED = new RegExp(`[\`"']([^\`"'\\r\\n<>|?*]+?\\.${EXT})[\`"']`, "gi");
var MD_IMAGE = /!\[[^\]\r\n]*\]\(\s*(?:<([^>\r\n]+)>|([^)\s]+))(?:\s+["'][^"'\r\n]*["'])?\s*\)/g;
var isRemote = (s) => /^[a-z][a-z0-9+.-]*:\/\//i.test(s) && !/^file:/i.test(s);
function fromFileUrl(s) {
  if (!/^file:/i.test(s)) return s;
  const host = /^file:\/\/([^/]*)/i.exec(s)?.[1] ?? "";
  if (host && host.toLowerCase() !== "localhost") return "";
  let p = s.replace(/^file:(\/\/[^/]*)?/i, "");
  try {
    p = decodeURIComponent(p);
  } catch {
  }
  return /^\/[A-Za-z]:[\\/]/.test(p) ? p.slice(1) : p;
}
function scanText(text) {
  if (!text) return "";
  return text.slice(0, MAX_SCAN_CHARS).split("\n").map((l) => l.length > MAX_SCAN_LINE ? l.slice(0, MAX_SCAN_LINE) : l).join("\n");
}
function findImagePaths(input) {
  const text = scanText(input);
  if (!text || !/\.(png|jpe?g|gif|webp)/i.test(text)) return [];
  const found = [];
  const taken = [];
  const overlaps = (a, b) => taken.some(([s, e]) => a < e && b > s);
  const add = (at, end, raw) => {
    if (overlaps(at, end)) return;
    taken.push([at, end]);
    const p = fromFileUrl(raw.trim());
    if (!p || isRemote(p) || !IMAGE_EXT.test(p) || !isSafeLocalPath(p) || p.startsWith("\\")) return;
    found.push({ at, path: p });
  };
  for (const m of text.matchAll(MD_IMAGE)) add(m.index, m.index + m[0].length, (m[1] ?? m[2] ?? "").trim());
  for (const m of text.matchAll(/\b[a-z][a-z0-9+.-]*:\/\/[^\s<>"'`)\]]+/gi)) {
    if (/^file:/i.test(m[0])) add(m.index, m.index + m[0].length, m[0]);
    else if (!overlaps(m.index, m.index + m[0].length)) taken.push([m.index, m.index + m[0].length]);
  }
  for (const m of text.matchAll(QUOTED)) {
    if (/\s/.test(m[1])) add(m.index, m.index + m[0].length, m[1]);
  }
  for (const re of [WINDOWS_LINE, WINDOWS, PLAIN]) for (const m of text.matchAll(re)) add(m.index, m.index + m[0].length, m[0]);
  found.sort((a, b) => a.at - b.at);
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const f of found) {
    const k = f.path.replace(/\\/g, "/").toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(f.path);
  }
  return out;
}
var MADE_LINE = /\b(?:sav(?:e|ed|ing)|wr(?:ote|itten|ite|iting)|creat(?:e|ed|ing)|generat(?:e|ed|ing)|export(?:ed|ing)?|render(?:ed|ing)?|output|made|copied|moved|downloaded)\b/i;
function findWrittenImagePaths(command, output) {
  const made = scanText(output).split("\n").filter((l) => MADE_LINE.test(l)).join("\n");
  const out = [];
  for (const p of [...findImagePaths(command), ...findImagePaths(made)]) if (!out.some((q) => q.replace(/\\/g, "/").toLowerCase() === p.replace(/\\/g, "/").toLowerCase())) out.push(p);
  return out;
}
var isWindowsPath = (p) => /^[A-Za-z]:[\\/]/.test(p);
var DEVICE = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$|clock\$)$/i;
function isSafeLocalPath(p) {
  if (!p || p.includes("\0")) return false;
  if (/^[\\/]{2}/.test(p)) return false;
  if (p.indexOf(":", isWindowsPath(p) ? 2 : 0) >= 0) return false;
  for (const part of p.split(/[\\/]/)) {
    const name = part.split(".")[0].trim();
    if (DEVICE.test(name)) return false;
  }
  return true;
}
function normalise(p, windows) {
  const sep = windows ? "\\" : "/";
  const s = windows ? p.replace(/\//g, "\\") : p;
  let head = "";
  let rest = s;
  if (windows && /^[A-Za-z]:\\/.test(s)) {
    head = `${s[0].toUpperCase()}:\\`;
    rest = s.slice(3);
  } else if (!windows && s.startsWith("/")) {
    head = "/";
    rest = s.slice(1);
  }
  const parts = [];
  for (const part of rest.split(sep)) {
    if (!part || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return head + parts.join(sep);
}
function normalisePath(p) {
  if (!isSafeLocalPath(p)) return null;
  if (isWindowsPath(p)) return normalise(p, true);
  if (p.startsWith("/") && !p.startsWith("\\")) return normalise(p, false);
  return null;
}
function resolveImagePath(raw, cwd) {
  const p = raw.trim();
  if (!p || !IMAGE_EXT.test(p) || !isSafeLocalPath(p)) return null;
  if (isWindowsPath(p)) return normalise(p, true);
  if (p.startsWith("/")) return normalise(p, false);
  if (p.startsWith("\\") || p.startsWith("~")) return null;
  if (!cwd || !normalisePath(cwd)) return null;
  const windows = isWindowsPath(cwd);
  return normalise(`${cwd}${windows ? "\\" : "/"}${p}`, windows);
}
function imageKey(absPath) {
  return isWindowsPath(absPath) ? absPath.replace(/\//g, "\\").toLowerCase() : absPath;
}

// src/shared/links.ts
var NOTE_HEAD = "<referenced-chats>\nThe user's message links to other conversations of theirs.";

// src/shared/summary.ts
var GENERATE_IMAGE = "GenerateImage";
var plural = (n, one, many) => n === 1 ? one : many.replace("#", String(n));
var cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
var shortLabel = (c, max = 32) => c.label.length <= max ? c.label : null;
var SIGN_IN = "mcp__conversations_browser__browser_sign_in";
var signedIn = (c) => c.name === SIGN_IN && !c.isError && !!c.detail?.startsWith("Signed in to ");
function summariseCalls(calls) {
  const parts = [];
  const signIns = [...new Set(calls.filter(signedIn).map((c) => c.detail))];
  parts.push(...signIns.map((d, i) => i ? `s${d.slice(1)}` : d));
  const done = calls.filter((c) => !c.denied && !c.interrupted && !c.pending && !signedIn(c));
  if (done.length) parts.push(summariseDone(done));
  const stopped = calls.filter((c) => c.denied || c.interrupted);
  if (stopped.length === 1) parts.push(stoppedPhrase(stopped[0]));
  else if (stopped.length) parts.push(stopped.every((c) => c.denied) ? `didn't do ${stopped.length} things you said no to` : `stopped ${stopped.length} things before they finished`);
  const asked = calls.filter((c) => c.pending && !c.denied && !c.interrupted);
  if (asked.length) parts.push(askedPhrase(asked));
  return cap(parts.join(", "));
}
function stoppedPhrase(c) {
  const label = shortLabel(c);
  if (c.interrupted) {
    switch (c.kind) {
      case "command":
        return label ? `stopped ${label}` : "stopped a command";
      case "edit":
        return `stopped editing ${c.label}`;
      case "write":
        return `stopped writing ${c.label}`;
      case "read":
        return `stopped reading ${c.label}`;
      case "mcp":
        return `stopped using ${c.server ?? c.label}`;
      default:
        return `stopped ${c.name}`;
    }
  }
  switch (c.kind) {
    case "command":
      return label ? `didn't run ${label}` : "didn't run a command";
    case "edit":
      return `didn't edit ${c.label}`;
    case "write":
      return `didn't write ${c.label}`;
    case "read":
      return `didn't read ${c.label}`;
    case "web":
      return "didn't open a web page";
    case "mcp":
      return `didn't use ${c.server ?? c.label}`;
    default:
      return `didn't use ${c.name}`;
  }
}
function askedPhrase(calls) {
  const kinds = new Set(calls.map((c) => c.kind));
  const n = calls.length;
  if (kinds.size === 1) {
    const c = calls[0];
    const label = shortLabel(c);
    switch (c.kind) {
      case "command":
        return n === 1 ? label ? `asked to run ${label}` : "asked to run a command" : `asked to run ${n} commands`;
      case "edit":
        return n === 1 ? `asked to edit ${c.label}` : `asked to edit ${n} files`;
      case "write":
        return n === 1 ? `asked to write ${c.label}` : `asked to write ${n} files`;
      case "read":
        return n === 1 ? `asked to read ${c.label}` : `asked to read ${n} files`;
      case "search":
        return "asked to search code";
      case "web":
        return plural(n, "asked to open a web page", "asked to open # web pages");
      case "mcp":
        return `asked to use ${c.server ?? c.label}`;
      case "agent":
        return plural(n, "asked an agent", "asked # agents");
      case "question":
        return "asked you a question";
      case "plan":
        return c.name === "ExitPlanMode" ? "proposed a plan" : "updated the to-do list";
      case "skill":
        return `asked to use the ${c.label} skill`;
      default:
        return `asked to use ${c.name}`;
    }
  }
  return `asked to use ${n} tools`;
}
function summariseDone(calls) {
  const byKind = /* @__PURE__ */ new Map();
  for (const c of calls) {
    const list = byKind.get(c.kind) ?? [];
    list.push(c);
    byKind.set(c.kind, list);
  }
  const parts = [];
  for (const [kind, list] of byKind) {
    const n = list.length;
    const files = new Set(list.map((c) => c.label));
    switch (kind) {
      case "read":
        parts.push(files.size === 1 ? `read ${[...files][0]}` : `read ${files.size} files`);
        break;
      case "search":
        parts.push("searched code");
        break;
      case "edit":
        parts.push(files.size === 1 ? `edited ${[...files][0]}` : `edited ${files.size} files`);
        break;
      case "write": {
        const verb = list.every((c) => c.diff?.created !== false) ? "created" : "wrote";
        parts.push(files.size === 1 ? `${verb} ${[...files][0]}` : `${verb} ${files.size} files`);
        break;
      }
      case "command": {
        const short = list.length === 1 && list[0].label.length <= 28 ? list[0].label : null;
        parts.push(short ? `ran ${short}` : plural(n, "ran a command", "ran # commands"));
        break;
      }
      case "web": {
        const searches = list.filter((c) => c.name === "WebSearch").length;
        const pages = n - searches;
        if (searches) parts.push(plural(searches, "searched the web", "searched the web # times"));
        if (pages) parts.push(plural(pages, "read a web page", "read # web pages"));
        break;
      }
      case "mcp": {
        const servers = [...new Set(list.map((c) => c.server ?? c.label))];
        parts.push(servers.length === 1 ? n === 1 ? `used ${servers[0]}` : `used ${servers[0]} ${n} times` : `used ${servers.slice(0, 2).join(" and ")}${servers.length > 2 ? ` and ${servers.length - 2} more` : ""}`);
        break;
      }
      case "agent":
        parts.push(plural(list.filter((c) => c.name === "Agent" || c.name === "Task").length || n, "asked an agent", "asked # agents"));
        break;
      case "plan":
        parts.push(list.some((c) => c.name === "ExitPlanMode") ? "proposed a plan" : "updated the to-do list");
        break;
      case "skill":
        parts.push(files.size === 1 ? `used the ${[...files][0]} skill` : `used ${files.size} skills`);
        break;
      case "question":
        parts.push("asked you a question");
        break;
      default: {
        const made = list.filter((c) => c.name === GENERATE_IMAGE).length;
        if (made) parts.push(plural(made, "made an image", "made # images"));
        if (n > made) parts.push(plural(n - made, `used ${list.find((c) => c.name !== GENERATE_IMAGE).name}`, "used # tools"));
      }
    }
  }
  if (parts.length <= 3) return parts.join(", ");
  const kinds = [...byKind.keys()];
  const ranked = parts.map((p, i) => ({ p, rank: SIGNIFICANCE.indexOf(kinds[i]) })).sort((a, b) => a.rank - b.rank);
  return `${ranked[0].p}, ${ranked[1].p}, and ${parts.length - 2} more`;
}
var SIGNIFICANCE = ["edit", "write", "command", "question", "mcp", "web", "agent", "plan", "skill", "read", "search", "other"];

// src/main/index/parse.ts
function copied(e) {
  const { sessionId: chat, messageUuid: uuid } = e.forkedFrom ?? {};
  return typeof chat === "string" && typeof uuid === "string" ? { from: { chat, uuid } } : {};
}
var MESSAGE_TYPES = /* @__PURE__ */ new Set(["user", "assistant", "system", "attachment"]);
function splitLines(buf, startOffset = 0) {
  const out = [];
  let start = 0;
  for (; ; ) {
    const nl = buf.indexOf(10, start);
    if (nl === -1) break;
    if (nl > start) {
      const text = buf.toString("utf8", start, nl).replace(/\r$/, "");
      if (text.trim()) out.push({ text, offset: startOffset + start });
    }
    start = nl + 1;
  }
  return out;
}
function parseEntries(buf) {
  const entries = [];
  let i = 0;
  for (const l of splitLines(buf)) {
    let j;
    try {
      j = JSON.parse(l.text);
    } catch {
      continue;
    }
    if (!j || typeof j !== "object") continue;
    j.line = i++;
    j.offset = l.offset;
    entries.push(j);
  }
  return entries;
}
var META_PREFIXES = [NOTE_HEAD, "<command-", "<local-command-", "<system-reminder", "<bash-", "<task-notification", "<user-memory-input", "Base directory for this skill", "Caveat: The messages below", "[Request interrupted"];
var unescapeXml = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
function bashRecord(text) {
  const input = /^\s*<bash-input>([\s\S]*?)<\/bash-input>\s*$/.exec(text);
  if (input) return { command: unescapeXml(input[1]).trim() };
  const output = /^\s*<bash-stdout>([\s\S]*?)<\/bash-stdout>\s*(?:<bash-stderr>([\s\S]*?)<\/bash-stderr>)?\s*$/.exec(text);
  if (output) return { stdout: unescapeXml(output[1]), stderr: unescapeXml(output[2] ?? "") };
  return null;
}
function slashRecord(text) {
  const t = text.trimStart();
  if (!t.startsWith("<command-")) return null;
  const name = /<command-name>\s*\/?([^<\s][^<]*?)\s*<\/command-name>/.exec(t)?.[1];
  if (!name) return null;
  const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(t)?.[1] ?? "";
  return { name, args: unescapeXml(args).trim() };
}
function localOutput(text) {
  const t = text.trim();
  if (!/^<local-command-(stdout|stderr)>/.test(t)) return null;
  const parts = [...t.matchAll(/<local-command-(?:stdout|stderr)>([\s\S]*?)<\/local-command-(?:stdout|stderr)>/g)].map((m) => m[1]);
  return parts.join("\n").replace(/\u001b\[[0-9;]*[A-Za-z]/g, "").trim();
}
function isMetaText(text) {
  const t = text.trimStart();
  if (!t) return true;
  return META_PREFIXES.some((p) => t.startsWith(p));
}
function blocksOf(content) {
  if (Array.isArray(content)) return content.filter((b) => b && typeof b === "object");
  if (typeof content === "string") return [{ type: "text", text: content }];
  return [];
}
function textFromToolResult(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((b) => b && typeof b === "object" && b.type === "text" ? String(b.text ?? "") : "").filter(Boolean).join("\n");
  }
  return "";
}
var clip = (s, n) => s.length > n ? `${s.slice(0, n - 1)}\u2026` : s;
function plainText(md) {
  const code = [];
  return md.replace(/```[\s\S]*?```/g, " ").replace(/`([^`\n]*)`/g, (_, c) => `\uE000${code.push(c) - 1}\uE000`).replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^#{1,6}[ \t]+/gm, "").replace(/^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/gm, " ").replace(/^[ \t]*[-*+][ \t]+/gm, "").replace(/^[ \t]*\d+\.[ \t]+/gm, "").replace(/^[ \t]*(?:>[ \t]?)+/gm, "").replace(/[*~|]/g, "").replace(/(^|[^\p{L}\p{N}\p{M}_])(__?)(?=[^\s_])([^_\n]*[^\s_])\2(?![\p{L}\p{N}\p{M}_]|\.[\p{L}\p{N}])/gu, "$1$3").replace(/\uE000(\d+)\uE000/g, (_, i) => code[Number(i)] ?? "").replace(/\s+/g, " ").trim();
}
function previewOf(md) {
  const plain2 = plainText(md);
  if (plain2.length <= 200) return plain2;
  const tail = plain2.slice(-240);
  const cut = tail.search(/[.!?]\s+[A-Z]/);
  return clip(cut > 0 && cut < 160 ? tail.slice(cut + 2) : plain2, 200);
}
var SERVER_LABELS = [
  [/figma/i, "Figma"],
  [/posthog/i, "PostHog"],
  [/google-ads|googleads/i, "Google Ads"],
  [/analytics/i, "Google Analytics"],
  [/supabase/i, "Supabase"],
  [/claude-in-chrome|chrome-devtools|chrome/i, "Chrome"],
  [/linear/i, "Linear"],
  [/gmail/i, "Gmail"],
  [/slack/i, "Slack"],
  [/todoist/i, "Todoist"],
  [/brevo/i, "Brevo"],
  [/calendar/i, "Google Calendar"],
  [/drive/i, "Google Drive"],
  [/claude_docs|claude-docs/i, "Claude Docs"]
];
function serverLabel(server) {
  for (const [re, label] of SERVER_LABELS) if (re.test(server)) return label;
  return server.replace(/^claude_ai_/, "").replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}
var HIDDEN_TOOLS = /* @__PURE__ */ new Set(["ToolSearch"]);
function baseName(p) {
  const s = String(p).replace(/\\/g, "/").replace(/\/+$/, "");
  const parts = s.split("/");
  return parts.length > 1 ? parts.slice(-2).join("/") : s;
}
function toolKind(name) {
  if (name.startsWith("mcp__")) return "mcp";
  switch (name) {
    case "Read":
    case "NotebookRead":
      return "read";
    case "Grep":
    case "Glob":
    case "LS":
      return "search";
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
      return "edit";
    case "Write":
      return "write";
    case "Bash":
    case "PowerShell":
    case "BashOutput":
    case "KillShell":
    case "KillBash":
    case "Monitor":
      return "command";
    case "WebFetch":
    case "WebSearch":
      return "web";
    case "Agent":
    case "Task":
    case "SendMessage":
    case "TaskStop":
    case "TaskOutput":
      return "agent";
    case "TodoWrite":
    case "TaskCreate":
    case "TaskUpdate":
    case "ExitPlanMode":
    case "EnterPlanMode":
      return "plan";
    case "Skill":
      return "skill";
    case "AskUserQuestion":
      return "question";
    default:
      return "other";
  }
}
function signedInTo(result) {
  try {
    const { site } = JSON.parse(result);
    return typeof site === "string" && site ? `Signed in to ${clip(site, 200)} with your saved password` : null;
  } catch {
    return null;
  }
}
function describeCall(name, input) {
  const str = (k) => typeof input[k] === "string" ? input[k] : "";
  if (name.startsWith("mcp__")) {
    const [, server = "", tool = ""] = name.split("__");
    const label = serverLabel(server);
    return { label, detail: tool.replace(/_/g, " "), server: label };
  }
  switch (name) {
    case "Read":
    case "Write":
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
    case "NotebookRead":
      return { label: baseName(str("file_path") || str("notebook_path")), detail: str("file_path") || str("notebook_path") || null };
    case "Grep":
      return { label: str("pattern"), detail: [str("pattern"), str("path") && `in ${baseName(str("path"))}`].filter(Boolean).join(" ") || null };
    case "Glob":
      return { label: str("pattern"), detail: str("pattern") || null };
    case "Bash":
    case "PowerShell":
      return { label: str("command").split("\n")[0], detail: str("command") || null };
    case "WebFetch":
      return { label: str("url").replace(/^https?:\/\//, "").split("/")[0], detail: str("url") || null };
    case "WebSearch":
      return { label: str("query"), detail: str("query") || null };
    case "Agent":
    case "Task":
      return { label: str("description") || "an agent", detail: str("description") || str("prompt").slice(0, 200) || null };
    case "Skill":
      return { label: str("skill"), detail: str("skill") || null };
    case GENERATE_IMAGE:
      return { label: "an image", detail: str("prompt") || null };
    default:
      return { label: name, detail: null };
  }
}
var MAX_DIFF_LINES = 40;
function diffFromPatch(pathName, patch) {
  if (!Array.isArray(patch)) return null;
  const lines = [];
  let additions = 0;
  let removals = 0;
  let truncated = false;
  patch.forEach((hunk, h) => {
    const hl = hunk.lines;
    if (!Array.isArray(hl)) return;
    if (h > 0 && lines.length) lines.push({ kind: "context", text: "\u2026" });
    for (const raw of hl) {
      const s = String(raw);
      const kind = s.startsWith("+") ? "add" : s.startsWith("-") ? "del" : "context";
      if (kind === "add") additions++;
      if (kind === "del") removals++;
      if (lines.length >= MAX_DIFF_LINES) {
        truncated = true;
        continue;
      }
      lines.push({ kind, text: s.slice(1) });
    }
  });
  if (!lines.length) return null;
  return { path: baseName(pathName), additions, removals, lines, truncated };
}
function diffFromStrings(pathName, oldS, newS) {
  const a = oldS.split("\n");
  const b = newS.split("\n");
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const lines = [];
  if (head > 0) lines.push({ kind: "context", text: a[head - 1] });
  for (const l of a.slice(head, a.length - tail)) lines.push({ kind: "del", text: l });
  for (const l of b.slice(head, b.length - tail)) lines.push({ kind: "add", text: l });
  if (tail > 0) lines.push({ kind: "context", text: a[a.length - tail] });
  const additions = b.length - head - tail;
  const removals = a.length - head - tail;
  const truncated = lines.length > MAX_DIFF_LINES;
  return { path: baseName(pathName), additions, removals, lines: lines.slice(0, MAX_DIFF_LINES), truncated };
}
function diffForCall(name, input, result) {
  const file = String(input.file_path ?? input.notebook_path ?? "");
  const r = result && typeof result === "object" ? result : {};
  if (name === "Edit" || name === "MultiEdit") {
    const fromPatch = diffFromPatch(file, r.structuredPatch);
    if (fromPatch) return fromPatch;
    if (typeof input.old_string === "string" && typeof input.new_string === "string") return diffFromStrings(file, input.old_string, input.new_string);
    if (Array.isArray(input.edits) && input.edits.length) {
      const e = input.edits[0];
      return diffFromStrings(file, String(e.old_string ?? ""), String(e.new_string ?? ""));
    }
    return null;
  }
  if (name === "Write") {
    const fromPatch = diffFromPatch(file, r.structuredPatch);
    if (fromPatch && r.type === "update") return { ...fromPatch, created: false };
    const content = typeof input.content === "string" ? input.content : "";
    const all = content.split("\n");
    const lines = all.slice(0, 12).map((t) => ({ kind: "add", text: t }));
    return { path: baseName(file), additions: all.length, removals: 0, lines, truncated: all.length > 12, created: true };
  }
  return null;
}
function localDate(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function isTypedPrompt(e) {
  if (e.type !== "user" || e.isMeta || e.isCompactSummary || e.isSidechain) return false;
  const c = e.message?.content;
  if (typeof c === "string") return !isMetaText(c);
  if (Array.isArray(c)) {
    if (c.some((b) => b?.type === "tool_result")) return false;
    const text = c.filter((b) => b?.type === "text").map((b) => String(b.text ?? "")).join("\n");
    const hasImage = c.some((b) => b?.type === "image");
    return hasImage || !isMetaText(text);
  }
  return false;
}
function activePath(entries, machineForCwd) {
  const byUuid = /* @__PURE__ */ new Map();
  const children = /* @__PURE__ */ new Map();
  const msgs = [];
  for (const e of entries) {
    if (!MESSAGE_TYPES.has(e.type) || !e.uuid) continue;
    if (e.isSidechain) continue;
    msgs.push(e);
    byUuid.set(e.uuid, e);
  }
  const position = new Map(msgs.map((m, i) => [m, i]));
  const before = (e) => {
    const i = position.get(e);
    return i ? msgs[i - 1] : void 0;
  };
  const parentOf = (e) => {
    if (e.parentUuid) return byUuid.has(e.parentUuid) ? e.parentUuid : before(e)?.uuid ?? null;
    if (e.subtype !== "compact_boundary") return null;
    const logical = e.logicalParentUuid ? byUuid.get(e.logicalParentUuid) : void 0;
    if (logical && logical.line < e.line) return logical.uuid;
    return before(e)?.uuid ?? null;
  };
  for (const e of msgs) {
    const p = parentOf(e);
    if (!p) continue;
    const list = children.get(p) ?? [];
    list.push(e);
    children.set(p, list);
  }
  let leaf;
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i].type === "user" || msgs[i].type === "assistant") {
      leaf = msgs[i];
      break;
    }
  }
  if (!leaf) return { path: msgs, alt: null, forkIndex: -1 };
  let tip = leaf;
  for (; ; ) {
    const kids = (children.get(tip.uuid) ?? []).filter((k) => k.type === "system" || k.type === "attachment");
    if (!kids.length) break;
    tip = kids[kids.length - 1];
  }
  const path5 = [];
  const seen = /* @__PURE__ */ new Set();
  for (let e = tip; e && !seen.has(e.uuid); e = byUuid.get(parentOf(e) ?? "")) {
    seen.add(e.uuid);
    path5.push(e);
  }
  path5.reverse();
  const onPath = new Set(path5.map((e) => e.uuid));
  const pcOf = (list) => machineForCwd(list.find((x) => x.type === "user" || x.type === "assistant")?.cwd);
  for (let i = path5.length - 1; i >= 0; i--) {
    const kids = children.get(path5[i].uuid) ?? [];
    if (kids.length < 2) continue;
    const mainPc = pcOf(path5.slice(i + 1));
    for (const k of kids) {
      if (onPath.has(k.uuid)) continue;
      const branch = collectBranch(k, children);
      if (!branch.some(isTypedPrompt)) continue;
      const altPc = pcOf(branch);
      if (!altPc || !mainPc || altPc === mainPc) continue;
      return { path: path5, alt: branch, forkIndex: i };
    }
  }
  return { path: path5, alt: null, forkIndex: -1 };
}
function collectBranch(start, children) {
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (let e = start; e && !seen.has(e.uuid); ) {
    seen.add(e.uuid);
    out.push(e);
    const kids = children.get(e.uuid) ?? [];
    e = kids[kids.length - 1];
  }
  return out;
}
var withoutNotes = (text) => text.replace(/\[(Image|Document|Attachment) left out of the synced copy\]/g, "");
function parseTranscript(buf, ctx) {
  const entries = parseEntries(buf);
  const info = {
    title: "",
    aiTitle: null,
    customTitle: null,
    firstPrompt: null,
    lastPrompt: null,
    preview: "",
    prompts: 0,
    startedAt: null,
    lastAt: null,
    model: null,
    cwd: null,
    gitBranch: null,
    version: null,
    lastPc: null,
    pcs: [],
    headless: false,
    contextTokens: null,
    peakContextTokens: 0,
    lines: entries.length
  };
  let sawSdk = false;
  let sawInteractive = false;
  let summary = null;
  const pcs = /* @__PURE__ */ new Set();
  for (const e of entries) {
    if (e.timestamp) {
      info.startedAt ??= e.timestamp;
      if (!info.lastAt || e.timestamp > info.lastAt) info.lastAt = e.timestamp;
    }
    if (e.type === "ai-title" && e.aiTitle) info.aiTitle = e.aiTitle;
    else if (e.type === "custom-title" && (e.customTitle || e.title)) info.customTitle = String(e.customTitle || e.title);
    else if (e.type === "summary" && e.summary && !summary) summary = e.summary;
    if (typeof e.version === "string") {
      info.version = e.version;
      if (e.type === "user" || e.type === "assistant") info.chatImport = e.chatImport === true;
    }
    if (typeof e.entrypoint === "string") {
      if (e.entrypoint.startsWith("sdk")) sawSdk = true;
      else sawInteractive = true;
    }
    if (e.type === "assistant" && !e.isSidechain && e.message?.usage && e.message.model !== "<synthetic>") {
      const u = e.message.usage;
      const tokens = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
      if (tokens > 0) {
        info.contextTokens = tokens;
        if (tokens > info.peakContextTokens) info.peakContextTokens = tokens;
      }
    }
    if (MESSAGE_TYPES.has(e.type) && !e.isSidechain) {
      if (typeof e.cwd === "string") info.cwd = e.cwd;
      if (typeof e.gitBranch === "string") info.gitBranch = e.gitBranch;
      const pc = ctx.machineForCwd(e.cwd);
      if (pc) {
        pcs.add(pc);
        if (e.type === "user" || e.type === "assistant") info.lastPc = pc;
      }
    }
  }
  info.pcs = [...pcs];
  info.headless = sawSdk && !sawInteractive;
  const { path: path5, alt, forkIndex } = activePath(entries, ctx.machineForCwd);
  const items = [];
  const fts = [];
  let seq = 0;
  let lastDay = null;
  let lastReply = "";
  let turnModel = null;
  let turnTs = null;
  let turnPc = null;
  let turnDuration = null;
  let turnOpen = false;
  let group = null;
  const callsById = /* @__PURE__ */ new Map();
  const resultIds = /* @__PURE__ */ new Set();
  let openShell = null;
  let openCommand = null;
  const commandOutput = (out) => {
    if (openCommand && openCommand.output === null && out) {
      openCommand.output = clip(out, 2e4);
      fts.push({ seq: openCommand.seq, role: "tool", body: clip(out, 4e3) });
    }
    openCommand = null;
  };
  let firstCommand = null;
  const noteCommand = (typed) => {
    const one = typed.replace(/\s+/g, " ").trim().slice(0, 200);
    firstCommand ??= one;
    info.lastPrompt = one;
  };
  const flushGroup = () => {
    if (!group) return;
    const visible = group.calls;
    if (visible.length) {
      const icons = [];
      for (const c of visible) if (!icons.includes(c.kind)) icons.push(c.kind);
      const diffs = visible.map((c) => c.diff).filter((d) => !!d);
      items.push({ kind: "tools", seq: seq++, uuid: group.uuid, ts: group.ts, summary: "", icons: icons.slice(0, 2), calls: visible, diffs: diffs.slice(0, 3) });
      const toolText = visible.map((c) => [c.name, c.detail, c.resultPreview].filter(Boolean).join(" ")).join("\n");
      if (toolText.trim()) fts.push({ seq: seq - 1, role: "tool", body: clip(toolText, 4e3) });
    }
    group = null;
  };
  let turnImages = /* @__PURE__ */ new Set();
  const pushImage = (into, img, key) => {
    if (into.length >= MAX_IMAGES_PER_ITEM || turnImages.has(key)) return;
    turnImages.add(key);
    into.push(img);
  };
  const pushPath = (into, raw, cwd) => {
    const p = resolveImagePath(raw, cwd);
    const mediaType = p && mediaTypeOf(p);
    if (p && mediaType) pushImage(into, { path: p, mediaType }, imageKey(p));
  };
  const callImages = (hit, r, bi, e, text) => {
    const imgs = hit.call.images ?? [];
    const cwd = e.cwd ?? info.cwd;
    const file = typeof hit.input.file_path === "string" ? hit.input.file_path : typeof hit.input.path === "string" ? hit.input.path : "";
    const own = file ? resolveImagePath(file, cwd) : null;
    (Array.isArray(r.content) ? r.content : []).forEach((b, si) => {
      if (b?.type !== "image" || b.source?.type !== "base64") return;
      const key = `${encodeURIComponent(ctx.sourcePath)}|${e.offset}|${bi}|${si}`;
      pushImage(imgs, { key, mediaType: String(b.source.media_type ?? "image/png"), ...own ? { path: own } : {} }, own ? imageKey(own) : `block:${key}`);
    });
    if (!hit.call.isError) {
      const kind = hit.call.kind;
      if (kind === "write" || kind === "edit" || kind === "read") {
        if (own) pushPath(imgs, own, cwd);
      } else if (hit.call.agent || hit.name === RESULT_TOOL_NAME) {
        const read = readResult(text);
        for (const f of read?.files ?? []) if (IMAGE_EXT.test(f)) pushPath(imgs, f, cwd);
        for (const p of findImagePaths(read?.answer ?? "")) pushPath(imgs, p, cwd);
      } else if (kind === "command" || kind === "mcp" || kind === "other") {
        const made = e.toolUseResult ?? {};
        if (made.type === "image" && typeof made.filePath === "string") pushPath(imgs, made.filePath, cwd);
        for (const p of findWrittenImagePaths(typeof hit.input.command === "string" ? hit.input.command : "", text)) pushPath(imgs, p, cwd);
      }
    }
    if (imgs.length) hit.call.images = imgs;
  };
  const closeTurn = () => {
    turnImages = /* @__PURE__ */ new Set();
    flushGroup();
    if (turnOpen) items.push({ kind: "meta", seq: seq++, ts: turnTs, model: turnModel, pc: turnPc, durationMs: turnDuration });
    turnOpen = false;
    turnModel = null;
    turnTs = null;
    turnPc = null;
    turnDuration = null;
  };
  const addCommand = (slash, e) => {
    closeTurn();
    openShell = null;
    const day = localDate(e.timestamp);
    if (day && day !== lastDay) {
      if (lastDay !== null) items.push({ kind: "day", seq: seq++, date: day });
      lastDay = day;
    }
    openCommand = { kind: "command", seq: seq++, uuid: e.uuid ?? "", ts: e.timestamp ?? null, name: clip(slash.name, 200), args: clip(slash.args, 2e3), output: null, pc: ctx.machineForCwd(e.cwd), ...copied(e) };
    items.push(openCommand);
    const typed = `/${slash.name}${slash.args ? ` ${slash.args}` : ""}`;
    fts.push({ seq: openCommand.seq, role: "prompt", body: typed });
    noteCommand(typed);
  };
  const emitEntries = (list) => {
    for (const e of list) {
      if (e.type === "user") {
        const c = e.message?.content;
        const blocks = blocksOf(c);
        const results = blocks.filter((b) => b.type === "tool_result");
        if (results.length) {
          for (const [bi, r] of blocks.entries()) {
            if (r.type !== "tool_result") continue;
            const hit = callsById.get(String(r.tool_use_id ?? ""));
            if (!hit) continue;
            const text2 = textFromToolResult(r.content);
            hit.call.resultPreview = text2 ? clip(text2.trim(), 600) : null;
            if (hit.call.agent) hit.call.agent.result = text2 ? clip(text2.trim(), 4e4) : null;
            hit.call.isError = r.is_error === true;
            if (hit.name === SIGN_IN && !hit.call.isError) hit.call.detail = signedInTo(text2) ?? hit.call.detail;
            resultIds.add(hit.call.id);
            hit.call.denied = hit.call.isError && /denied|rejected|declined|doesn't want to proceed|said no/i.test(text2);
            hit.call.interrupted = hit.call.isError && !hit.call.denied && /interrupted/i.test(text2);
            const d = diffForCall(hit.name, hit.input, e.toolUseResult);
            if (d && !hit.call.isError) hit.call.diff = d;
            callImages(hit, r, bi, e, text2);
            if (hit.call.kind === "question") {
              const tur = e.toolUseResult ?? {};
              const answer = tur.answers ? Object.values(tur.answers).join("; ") : text2 || null;
              if (hit.call.question) hit.call.question.answer = answer ? clip(answer, 300) : null;
            }
          }
          continue;
        }
        const plain2 = typeof c === "string" ? c : blocks.filter((b) => b.type === "text").map((b) => String(b.text ?? "")).join("");
        const slash = !e.isMeta && !e.isSidechain && !e.isCompactSummary ? slashRecord(plain2) : null;
        if (slash) {
          addCommand(slash, e);
          continue;
        }
        const printed = !e.isSidechain ? localOutput(plain2) : null;
        if (printed !== null) {
          commandOutput(printed);
          continue;
        }
        const bash = !e.isSidechain && !e.isCompactSummary ? bashRecord(typeof c === "string" ? c : blocks.filter((b) => b.type === "text").map((b) => String(b.text ?? "")).join("")) : null;
        if (bash && "command" in bash) {
          closeTurn();
          const day2 = localDate(e.timestamp);
          if (day2 && day2 !== lastDay) {
            if (lastDay !== null) items.push({ kind: "day", seq: seq++, date: day2 });
            lastDay = day2;
          }
          openShell = { kind: "shell", seq: seq++, uuid: e.uuid ?? "", ts: e.timestamp ?? null, command: clip(bash.command, 4e3), stdout: null, stderr: null, pc: ctx.machineForCwd(e.cwd), ...copied(e) };
          items.push(openShell);
          openCommand = null;
          fts.push({ seq: openShell.seq, role: "prompt", body: `! ${bash.command}` });
          noteCommand(`! ${bash.command}`);
          continue;
        }
        if (bash && "stdout" in bash) {
          if (openShell && openShell.stdout === null && openShell.stderr === null) {
            openShell.stdout = clip(bash.stdout, 2e4);
            openShell.stderr = clip(bash.stderr, 8e3);
            const out = [bash.stdout, bash.stderr].join("\n").trim();
            if (out) fts.push({ seq: openShell.seq, role: "tool", body: clip(out, 4e3) });
          }
          openShell = null;
          continue;
        }
        if (!isTypedPrompt(e)) continue;
        openShell = null;
        openCommand = null;
        closeTurn();
        const text = blocks.filter((b) => b.type === "text").map((b) => String(b.text ?? "")).filter((t) => !isMetaText(t)).join("\n\n").trim();
        const images = [];
        blocks.forEach((b, bi) => {
          if (b.type !== "image") return;
          const src = b.source;
          if (src?.type !== "base64") return;
          images.push({ key: `${encodeURIComponent(ctx.sourcePath)}|${e.offset}|${bi}`, mediaType: String(src.media_type ?? "image/png") });
        });
        const day = localDate(e.timestamp);
        if (day && day !== lastDay) {
          if (lastDay !== null) items.push({ kind: "day", seq: seq++, date: day });
          lastDay = day;
        }
        const pc = ctx.machineForCwd(e.cwd);
        items.push({ kind: "user", seq: seq++, uuid: e.uuid ?? "", ts: e.timestamp ?? null, text, images, pc, ...copied(e) });
        if (text) fts.push({ seq: seq - 1, role: "prompt", body: text });
        info.prompts++;
        const one = withoutNotes(text).replace(/\s+/g, " ").trim().slice(0, 200);
        if (one) {
          info.firstPrompt ??= one;
          info.lastPrompt = one;
        }
        lastDay = day ?? lastDay;
        continue;
      }
      if (e.type === "assistant") {
        openCommand = null;
        turnOpen = true;
        turnModel = e.message?.model && e.message.model !== "<synthetic>" ? e.message.model : turnModel;
        turnTs = e.timestamp ?? turnTs;
        turnPc = ctx.machineForCwd(e.cwd) ?? turnPc;
        for (const b of blocksOf(e.message?.content)) {
          if (b.type === "text") {
            const t = String(b.text ?? "").trim();
            if (!t || t === "(no content)") continue;
            flushGroup();
            const images = [];
            for (const p of findImagePaths(t)) pushPath(images, p, e.cwd ?? info.cwd);
            items.push({ kind: "text", seq: seq++, uuid: e.uuid ?? "", ts: e.timestamp ?? null, markdown: t, ...images.length ? { images } : {} });
            fts.push({ seq: seq - 1, role: "reply", body: t });
            lastReply = t;
          } else if (b.type === "tool_use") {
            const name = String(b.name ?? "tool");
            if (HIDDEN_TOOLS.has(name)) continue;
            const input = b.input && typeof b.input === "object" ? b.input : {};
            const d = describeCall(name, input);
            const call = {
              id: String(b.id ?? ""),
              name,
              kind: toolKind(name),
              label: clip(d.label || name, 80),
              detail: d.detail ? clip(d.detail, 2e3) : null,
              resultPreview: null,
              isError: false,
              server: d.server,
              diff: null,
              question: null
            };
            if (name === START_TOOL_NAME) call.agent = { model: String(input.model ?? ""), prompt: clip(String(input.prompt ?? ""), 2e4), name: typeof input.name === "string" ? clip(input.name, 80) : null, wait: input.wait !== false, result: null };
            if (call.kind === "question") {
              const qs = Array.isArray(input.questions) ? input.questions : [];
              call.question = { question: String(qs[0]?.question ?? "A question"), answer: null };
            }
            callsById.set(call.id, { call, input, name });
            group ??= { calls: [], uuid: e.uuid ?? "", ts: e.timestamp ?? null };
            group.calls.push(call);
          }
        }
        continue;
      }
      if (e.type === "attachment") {
        const a = e.attachment ?? {};
        if (a.type !== "queued_command" || (a.commandMode ?? "prompt") !== "prompt" || e.isSidechain || a.isMeta || a.origin && a.origin.kind !== "human") continue;
        const blocks = blocksOf(a.prompt);
        const text = blocks.filter((b) => b.type === "text").map((b) => String(b.text ?? "")).filter((t) => !isMetaText(t)).join("\n\n").trim();
        const images = [];
        blocks.forEach((b, bi) => {
          const src = b.source;
          if (b.type === "image" && src?.type === "base64") images.push({ key: `${encodeURIComponent(ctx.sourcePath)}|${e.offset}|${bi}`, mediaType: String(src.media_type ?? "image/png") });
        });
        if (!text && !images.length) continue;
        openShell = null;
        openCommand = null;
        closeTurn();
        const day = localDate(e.timestamp);
        if (day && day !== lastDay) {
          if (lastDay !== null) items.push({ kind: "day", seq: seq++, date: day });
          lastDay = day;
        }
        items.push({ kind: "user", seq: seq++, uuid: e.uuid ?? "", ts: e.timestamp ?? null, text, images, pc: ctx.machineForCwd(e.cwd), ...copied(e) });
        if (text) fts.push({ seq: seq - 1, role: "prompt", body: text });
        info.prompts++;
        const one = withoutNotes(text).replace(/\s+/g, " ").trim().slice(0, 200);
        if (one) {
          info.firstPrompt ??= one;
          info.lastPrompt = one;
        }
        continue;
      }
      if (e.type === "system") {
        if (e.subtype === "turn_duration" && typeof e.durationMs === "number") turnDuration = e.durationMs;
        else if (e.subtype === "compact_boundary") {
          openCommand = null;
          closeTurn();
          const h = e.pigeonHandoff;
          items.push({ kind: "compact", seq: seq++, ts: e.timestamp ?? null, ...h && typeof h.brief === "string" ? { handoff: { from: String(h.fromLabel ?? "the model"), brief: h.brief } } : {} });
        } else if (e.subtype === "api_error") {
          flushGroup();
          const err = e.error ?? {};
          const msg = err.error?.error?.message ?? null;
          items.push({ kind: "notice", seq: seq++, ts: e.timestamp ?? null, tone: "error", title: `Claude couldn't reach Anthropic${err.status ? ` (error ${err.status})` : ""}`, body: msg });
        } else if (e.subtype === "local_command") {
          const content = String(e.content ?? "");
          const printed = localOutput(content);
          if (printed !== null) commandOutput(printed);
          else {
            const cmd = slashRecord(content);
            if (cmd) addCommand(cmd, e);
          }
        }
      }
    }
  };
  if (alt && forkIndex >= 0) {
    emitEntries(path5.slice(0, forkIndex + 1));
    closeTurn();
    const mainRest = path5.slice(forkIndex + 1);
    const pcOf = (list) => ctx.machineForCwd(list.find((x) => x.type === "user" || x.type === "assistant")?.cwd) ?? "another PC";
    const firstTs = (list) => list.find((x) => x.timestamp)?.timestamp ?? null;
    const parts = [alt, mainRest].sort((a, b) => String(firstTs(a)).localeCompare(String(firstTs(b))));
    const pcsHere = [...new Set(parts.map(pcOf))];
    items.push({ kind: "parts", seq: seq++, ts: firstTs(parts[0]), label: `Continued on ${pcsHere.join(" and ")} at the same time \xB7 both parts kept` });
    parts.forEach((p, i) => {
      items.push({ kind: "part", seq: seq++, ts: firstTs(p), label: `Part ${i + 1} \xB7 ${pcOf(p)}` });
      emitEntries(p);
      closeTurn();
    });
  } else {
    emitEntries(path5);
  }
  closeTurn();
  for (const it of items) {
    if (it.kind !== "tools") continue;
    for (const c of it.calls) if (!resultIds.has(c.id)) c.pending = true;
    it.summary = summariseCalls(it.calls);
  }
  info.customTitle = info.customTitle ?? null;
  info.title = info.customTitle || info.aiTitle || summary || info.firstPrompt || firstCommand || "Untitled conversation";
  info.preview = lastReply ? previewOf(lastReply) : info.lastPrompt ?? "";
  for (let i = path5.length - 1; i >= 0; i--) {
    const m = path5[i].message?.model;
    if (path5[i].type === "assistant" && m && m !== "<synthetic>") {
      info.model = path5[i].importedFrom ? null : m;
      break;
    }
  }
  return { items, info, fts };
}

// src/main/left-out.ts
import fs from "node:fs";
var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function readLeftOut(file) {
  for (const f of [file, `${file}.bak`]) {
    try {
      const { ids } = JSON.parse(fs.readFileSync(f, "utf8"));
      if (Array.isArray(ids)) return new Set(ids.filter((x) => typeof x === "string" && UUID.test(x)));
    } catch {
    }
  }
  return null;
}

// src/main/resume-folder.ts
import fs2 from "node:fs";
import path from "node:path";
function encodeCwd(cwd) {
  return path.resolve(cwd).replace(/[^A-Za-z0-9]/g, "-");
}
function cwdMatchesFolder(cwd, folderName) {
  const enc = encodeCwd(cwd).toLowerCase();
  const name = folderName.toLowerCase();
  return enc === name || enc.length > 200 && name.startsWith(enc.slice(0, 200));
}
var isDir = (p) => {
  try {
    return fs2.statSync(p).isDirectory();
  } catch {
    return false;
  }
};
function recordedCwds(transcript, bytes = 256 * 1024) {
  let text = "";
  try {
    const fd = fs2.openSync(transcript, "r");
    try {
      const size = fs2.fstatSync(fd).size;
      const head = Buffer.alloc(Math.min(bytes, size));
      text = head.toString("utf8", 0, fs2.readSync(fd, head, 0, head.length, 0));
      if (size > bytes) {
        const tail = Buffer.alloc(Math.min(bytes, size - head.length));
        text += "\n" + tail.toString("utf8", 0, fs2.readSync(fd, tail, 0, tail.length, size - tail.length));
      }
    } finally {
      fs2.closeSync(fd);
    }
  } catch {
    return [];
  }
  const out = [];
  for (const m of text.matchAll(/"cwd":"((?:[^"\\]|\\.)*)"/g)) {
    try {
      const c = JSON.parse(`"${m[1]}"`);
      if (typeof c === "string" && c && !out.includes(c)) out.push(c);
    } catch {
    }
  }
  return out;
}
function folderForTranscript(transcript, candidates, exists = isDir) {
  const name = path.basename(path.dirname(transcript));
  const fits = (c) => !!c && cwdMatchesFolder(c, name) && exists(c);
  for (const c of candidates) if (fits(c)) return c;
  const all = [...candidates, ...recordedCwds(transcript)];
  for (const c of all) if (fits(c)) return c;
  for (const c of all) for (const up of ancestors(c)) if (fits(up)) return up;
  return null;
}
function ancestors(p) {
  if (!p || !path.isAbsolute(p)) return [];
  const out = [];
  for (let dir = path.dirname(path.resolve(p)); dir !== path.dirname(dir); dir = path.dirname(dir)) out.push(dir);
  return out;
}

// src/main/sync/repo-read.ts
import crypto from "node:crypto";
import fs3 from "node:fs";
import path2 from "node:path";
import zlib from "node:zlib";
var NOT_PROJECTS = /* @__PURE__ */ new Set(["_sync", "_app", "_devices", "_state", "_tools", "_shared", "_browser"]);
var isProjectFolder = (name) => !name.startsWith(".") && !name.startsWith("C--") && !name.startsWith("-") && !NOT_PROJECTS.has(name);
var UUID2 = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var isUuid = (id) => typeof id === "string" && UUID2.test(id);
function normaliseRemote(url) {
  if (!url) return null;
  const s = String(url).trim();
  if (!s) return null;
  let host = null;
  let rest = null;
  const scheme = s.match(/^([a-z][a-z0-9+.-]*):\/\/(.*)$/i);
  if (scheme && scheme[1].toLowerCase() !== "file") {
    const m = scheme[2].match(/^(?:[^@/]*@)?([^/:?#]+)(?::\d+)?(\/[^?#]*)?/);
    if (m) {
      host = m[1];
      rest = m[2] || "";
    }
  } else if (!scheme) {
    const m = s.match(/^(?:[^@/\\\s]+@)?([A-Za-z0-9.-]+\.[A-Za-z]{2,}|[A-Za-z0-9-]{2,}):(?!\\|\/\/)(.+)$/);
    if (m && !/^[A-Za-z]$/.test(m[1])) {
      host = m[1];
      rest = m[2];
    }
  }
  if (host === null) return s.toLowerCase();
  host = host.toLowerCase().replace(/^www\./, "");
  let parts = String(rest).split("/").filter(Boolean);
  if (parts.length) parts[parts.length - 1] = parts[parts.length - 1].replace(/\.git$/i, "");
  parts = parts.filter(Boolean);
  if (host === "ssh.dev.azure.com" || host === "vs-ssh.visualstudio.com") {
    host = "dev.azure.com";
    if (parts[0]?.toLowerCase() === "v3") parts = parts.slice(1);
  } else if (host.endsWith(".visualstudio.com")) {
    parts = [host.slice(0, -".visualstudio.com".length), ...parts.filter((p) => p.toLowerCase() !== "defaultcollection")];
    host = "dev.azure.com";
  }
  if (host === "dev.azure.com") parts = parts.filter((p) => p.toLowerCase() !== "_git");
  if (!parts.length) return host;
  return `${host}/${parts.join("/")}`.toLowerCase();
}
function projectLabel(projectId) {
  if (projectId === "folder:_home") return "Not in a project";
  if (projectId.startsWith("folder:")) return projectId.slice("folder:".length);
  return projectId.split("/").pop() || projectId;
}
function rootFolderOf(meta) {
  for (const v of Object.values(meta.machines || {})) {
    const name = String(v?.cwd ?? "").split(/[\\/]+/).filter(Boolean).pop() ?? "";
    const key = folderKeyOf(name);
    if (isNameKey(key) && key !== name.toLowerCase()) return { key, name };
  }
  return null;
}
var isNameKey = (key) => /^x-[0-9a-f]{10}$/.test(key);
function readJson(p) {
  try {
    return JSON.parse(fs3.readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}
var placesOf = (meta) => Object.entries(meta.machines || {}).map(([pc, v]) => `${pc}|${String(v?.cwd ?? "").toLowerCase()}`);
function listRemoteSessions(repoDir) {
  const out = [];
  let keys = [];
  try {
    keys = fs3.readdirSync(repoDir, { withFileTypes: true });
  } catch {
    return out;
  }
  const placeRemote = /* @__PURE__ */ new Map();
  for (const d of keys) {
    if (!d.isDirectory() || !isProjectFolder(d.name)) continue;
    const kdir = path2.join(repoDir, d.name);
    let ids = [];
    try {
      ids = fs3.readdirSync(kdir);
    } catch {
      continue;
    }
    for (const id of ids) {
      if (!isUuid(id)) continue;
      const meta = readJson(path2.join(kdir, id, "meta.json"));
      if (!meta || meta.sessionId !== id) continue;
      const remote = normaliseRemote(meta.gitRemote);
      if (remote) {
        const at = String(meta.updatedAt ?? "");
        for (const p of placesOf(meta)) {
          const cur = placeRemote.get(p);
          if (!cur || at > cur.at || at === cur.at && remote < cur.remote) placeRemote.set(p, { remote, at });
        }
      }
      out.push({ ...meta, key: d.name, dir: path2.join(kdir, id), projectId: "", projectLabel: "" });
    }
  }
  for (const s of out) {
    const inherited = placesOf(s).map((p) => placeRemote.get(p)?.remote).filter((r) => !!r).sort()[0];
    s.projectId = normaliseRemote(s.gitRemote) ?? inherited ?? `folder:${s.key}`;
    s.projectLabel = projectLabel(s.projectId);
    const named = s.projectId === "folder:_root" || s.projectId.startsWith("folder:x-") ? rootFolderOf(s) : null;
    if (named && (s.projectId === "folder:_root" || s.projectId === `folder:${named.key}`)) {
      s.projectId = `folder:${named.key}`;
      s.projectLabel = named.name;
    }
  }
  return out;
}
function readDevices(repoDir) {
  const dir = path2.join(repoDir, "_devices");
  const out = [];
  try {
    for (const f of fs3.readdirSync(dir)) {
      if (!f.endsWith(".json")) continue;
      const d = readJson(path2.join(dir, f));
      if (d?.name) out.push({ ...d, slug: f.replace(/\.json$/, "") });
    }
  } catch {
  }
  return out;
}
var FIELDS = /* @__PURE__ */ new Set(["pinned", "title", "archived", "deleted", "app", "tags", "tagName", "tagColor", "tagDeleted"]);
var PERSONAL = /* @__PURE__ */ new Set(["myPin", "follow"]);
var PROJECT = /* @__PURE__ */ new Set(["project", "projId", "projName", "projGroup", "projOrder", "projPlace", "projRepo", "projShown", "projInto"]);
var lineOfText = (v, max) => typeof v === "string" && v.trim().length > 0 && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v);
var isPlace = (v) => Array.isArray(v) && v.length > 0 && v.length <= 40 && v.join("/").length <= 1e3 && v.every((n) => lineOfText(n, 255) && !/[<>:"/\\|?*]/.test(n) && !/[. ]$/.test(n) && !/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(n));
function isRepoAddress(v) {
  if (!lineOfText(v, 400) || /\s/.test(v)) return false;
  const m = v.match(/^(https?|ssh|git):\/\/([^/?#]+)\/[^?#]+$/i);
  if (m) return m[1].toLowerCase() === "ssh" ? /^([^@:]+@)?[^@]+$/.test(m[2]) : !m[2].includes("@");
  return /^([A-Za-z0-9._-]+@)?[A-Za-z0-9.-]{2,}:[^\\:@?#]+$/.test(v) && !v.includes("//");
}
var COLORS = /* @__PURE__ */ new Set(["red", "orange", "yellow", "green", "teal", "blue", "purple", "grey"]);
var validValue = (field, v) => {
  if (v === null) return true;
  if (field === "title") return typeof v === "string" && v.length <= 500;
  if (field === "tags") return Array.isArray(v) && v.length <= 30 && v.every(isUuid);
  if (field === "tagName") return typeof v === "string" && v.trim().length > 0 && v.length <= 40;
  if (field === "tagColor") return typeof v === "string" && COLORS.has(v);
  if (field === "project") return v === "" || lineOfText(v, 400);
  if (field === "projId") return lineOfText(v, 400);
  if (field === "projName") return lineOfText(v, 80);
  if (field === "projGroup") return lineOfText(v, 40);
  if (field === "projOrder") return typeof v === "number" && Number.isFinite(v);
  if (field === "projPlace") return isPlace(v);
  if (field === "projRepo") return isRepoAddress(v);
  if (field === "projInto") return lineOfText(v, 400);
  return typeof v === "boolean";
};
function readAllEdits(repoDir) {
  const best = /* @__PURE__ */ new Map();
  const own = /* @__PURE__ */ new Map();
  const put = (op, who) => {
    const into = who ? own : best;
    const at = who ? `${who} ${op.session}` : op.session;
    const cur = into.get(at) ?? {};
    if (!cur[op.field] || op.hlc > cur[op.field].hlc) cur[op.field] = { value: op.value, hlc: op.hlc, ...typeof op.pc === "string" ? { pc: op.pc } : {} };
    into.set(at, cur);
  };
  const team = readJson(path2.join(repoDir, "_shared", "team.json"))?.team === true;
  const nobodys = [];
  const given = /* @__PURE__ */ new Set();
  const dir = path2.join(repoDir, "_state");
  let files = [];
  try {
    files = fs3.readdirSync(dir).filter((f) => f.endsWith(".jsonl"));
  } catch {
  }
  for (const f of files) {
    let text = "";
    try {
      text = fs3.readFileSync(path2.join(dir, f), "utf8");
    } catch {
      continue;
    }
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      let op;
      try {
        op = JSON.parse(line);
      } catch {
        continue;
      }
      const personal2 = PERSONAL.has(op?.field ?? "") || PROJECT.has(op?.field ?? "") && op.person !== void 0;
      if (!isUuid(op?.session) || !op.field || !(personal2 || FIELDS.has(op.field) || PROJECT.has(op.field)) || typeof op.hlc !== "string" || !validValue(op.field, op.value ?? null)) continue;
      if (personal2 && !isUuid(op.person)) continue;
      const o = op;
      const person = isUuid(op.person) ? op.person : null;
      if (!PROJECT.has(o.field)) put(o, PERSONAL.has(o.field) ? person : null);
      else if (!team) put(o, null);
      else if (!person) nobodys.push(o);
      else {
        given.add(`${o.session} ${o.field} ${o.hlc}`);
        put(o, person);
      }
    }
  }
  if (nobodys.length) {
    const whose = new Map(readDevices(repoDir).map((d) => [d.slug, isUuid(d.person) ? d.person : null]));
    for (const o of nobodys) put(o, given.has(`${o.session} ${o.field} ${o.hlc}`) ? null : whose.get(o.hlc.replace(/^\d+-\d+-/, "")));
  }
  const projects = /* @__PURE__ */ new Map();
  const isRecord = (at, fields) => {
    const its = Object.entries(fields).filter(([k]) => k !== "project" && PROJECT.has(k));
    if (its.length) projects.set(at, Object.fromEntries(its.map(([k, v]) => [k, v.value ?? null])));
    return its.length > 0;
  };
  const out = /* @__PURE__ */ new Map();
  for (const [id, fields] of best) {
    if (isRecord(` ${id}`, fields) && Object.keys(fields).every((k) => PROJECT.has(k) && k !== "project")) continue;
    const e = {};
    for (const [k, v] of Object.entries(fields)) if (k === "project" || !PROJECT.has(k)) e[k] = v.value ?? null;
    if (fields.pinned?.pc) e.pinnedBy = fields.pinned.pc;
    out.set(id, e);
  }
  const personal = /* @__PURE__ */ new Map();
  for (const [at, fields] of own) {
    isRecord(at, fields);
    if (fields.myPin || fields.follow || fields.project) personal.set(at, { ...fields.myPin ? { myPin: fields.myPin.value === true } : {}, ...fields.follow ? { follow: fields.follow.value === true } : {}, ...fields.project ? { project: fields.project.value ?? null } : {} });
  }
  return { edits: out, personal, projects };
}
function gitDirOf(dir) {
  const dotgit = path2.join(dir, ".git");
  try {
    const st = fs3.statSync(dotgit);
    if (st.isDirectory()) return dotgit;
    const m = fs3.readFileSync(dotgit, "utf8").match(/^gitdir:\s*(.+)\s*$/m);
    if (m) return path2.resolve(dir, m[1].trim());
  } catch {
  }
  return null;
}
function gitInfo(start) {
  let dir = path2.resolve(start);
  for (let i = 0; i < 40; i++) {
    const gd = gitDirOf(dir);
    if (gd) {
      let configDir = gd;
      try {
        const common = fs3.readFileSync(path2.join(gd, "commondir"), "utf8").trim();
        if (common) configDir = path2.resolve(gd, common);
      } catch {
      }
      let remote = null;
      try {
        const cfg = fs3.readFileSync(path2.join(configDir, "config"), "utf8");
        const sec = cfg.match(/\[remote "origin"\]([\s\S]*?)(?=\n\[|$)/);
        const url = sec?.[1].match(/^\s*url\s*=\s*(.+?)\s*$/m);
        remote = url ? url[1] : null;
      } catch {
      }
      return { top: dir, remote };
    }
    const up = path2.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}
function folderKeyOf(base) {
  const name = base.toLowerCase();
  const key = name.replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  if (key || !name) return key || "_root";
  return `x-${crypto.createHash("sha256").update(name.normalize("NFC")).digest("hex").slice(0, 10)}`;
}
function projectIdForCwd(cwd, home) {
  const g = gitInfo(cwd);
  const top = g?.top ?? path2.resolve(cwd);
  const key = path2.resolve(top).toLowerCase() === path2.resolve(home).toLowerCase() ? "_home" : folderKeyOf(path2.basename(top));
  const remote = normaliseRemote(g?.remote);
  return { projectId: remote ?? `folder:${key}`, folderKey: key, top };
}
var encodeCwd2 = (cwd) => path2.resolve(cwd).replace(/[^A-Za-z0-9]/g, "-");
var PARTS_FILE = "transcript.parts.json";
var PART_FILE = /^transcript\.\d{3}\.jsonl$/;
function lastPartFile(manifestPath) {
  try {
    const parts = JSON.parse(fs3.readFileSync(manifestPath, "utf8")).parts ?? [];
    const name = String(parts[parts.length - 1]?.file ?? "");
    return PART_FILE.test(name) ? path2.join(path2.dirname(manifestPath), name) : null;
  } catch {
    return null;
  }
}
var REPO_TRANSCRIPT_NAMES = [PARTS_FILE, "transcript.jsonl.gz", "transcript.jsonl"];
function readRepoTranscript(file) {
  if (path2.basename(file) === PARTS_FILE) {
    const manifest = JSON.parse(fs3.readFileSync(file, "utf8"));
    const parts = Array.isArray(manifest.parts) ? manifest.parts : [];
    return Buffer.concat(
      parts.map((p) => {
        const name = String(p?.file ?? "");
        if (!PART_FILE.test(name)) throw new Error(`a part has a name it can't have: ${name}`);
        return fs3.readFileSync(path2.join(path2.dirname(file), name));
      })
    );
  }
  const buf = fs3.readFileSync(file);
  return file.endsWith(".gz") ? zlib.gunzipSync(buf) : buf;
}
var isPackedTranscript = (file) => file.endsWith(".gz") || path2.basename(file) === PARTS_FILE;

// src/main/sync/team-read.ts
import fs4 from "node:fs";
import path3 from "node:path";
function readJson2(p) {
  try {
    return JSON.parse(fs4.readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}
function readPrivate(syncDir) {
  const file = path3.join(syncDir, "private.json");
  let any = false;
  for (const p of [file, `${file}.bak`]) {
    if (!fs4.existsSync(p)) continue;
    any = true;
    const chats = readJson2(p)?.chats;
    if (chats && typeof chats === "object" && !Array.isArray(chats)) return chats;
  }
  return any ? null : {};
}
function cleanSent(v) {
  const p = v;
  const sent = {};
  for (const [who, ids] of Object.entries(p?.sent ?? {})) if (isUuid(who) && Array.isArray(ids)) sent[who] = ids.filter((x) => typeof x === "string" && /^[0-9a-f]{8}$/.test(x));
  return { startedBy: isUuid(p?.startedBy) ? p.startedBy : null, sent };
}
var readSent = (dir) => cleanSent(readJson2(path3.join(dir, "people.json")));
function sentBy(sent, uuid) {
  if (!uuid) return null;
  const at = uuid.slice(0, 8).toLowerCase();
  for (const [who, ids] of Object.entries(sent)) if (ids.includes(at)) return who;
  return null;
}

// src/main/index/indexer.ts
var PROFILE_RE = /^([a-z]:\\users\\[^\\]+)/i;
var POSIX_PROFILE_RE = /^(\/(?:Users|home)\/[^/]+)/;
var profilePrefix = (cwd) => {
  if (!cwd) return null;
  const s = String(cwd);
  const posix = s.match(POSIX_PROFILE_RE)?.[1];
  if (posix) return posix.toLowerCase();
  return s.replace(/\//g, "\\").match(PROFILE_RE)?.[1]?.toLowerCase() ?? null;
};
var Indexer = class {
  // repo folder key -> project id
  constructor(db2, opts2) {
    this.db = db2;
    this.opts = opts2;
  }
  db;
  opts;
  machines = /* @__PURE__ */ new Map();
  // user folder -> PC name
  keyRemote = /* @__PURE__ */ new Map();
  longPrefix = /* @__PURE__ */ new Map();
  /** Which PC wrote an entry, from its working folder's user folder. */
  machineForCwd = (cwd) => {
    const p = profilePrefix(cwd);
    if (!p) return null;
    const hit = this.machines.get(p);
    if (hit) return hit;
    if (!p.includes("~")) return null;
    if (!this.longPrefix.has(p)) {
      let long2 = null;
      try {
        long2 = fs5.realpathSync.native(p).toLowerCase();
      } catch {
      }
      this.longPrefix.set(p, long2);
    }
    const long = this.longPrefix.get(p);
    return long ? this.machines.get(long) ?? null : null;
  };
  learnMachines(remote) {
    const m = /* @__PURE__ */ new Map();
    for (const s of remote) {
      for (const [pc, v] of Object.entries(s.machines || {})) {
        const p = profilePrefix(v?.cwd);
        if (p && !m.has(p)) m.set(p, pc);
      }
    }
    const mine = profilePrefix(this.opts.home);
    if (mine) m.set(mine, this.opts.thisMachine);
    this.machines = m;
    const lastPush = /* @__PURE__ */ new Map();
    for (const s of remote) {
      for (const [pc, v] of Object.entries(s.machines || {})) {
        if (v?.lastPushAt && (!lastPush.has(pc) || v.lastPushAt > lastPush.get(pc))) lastPush.set(pc, v.lastPushAt);
      }
    }
    tx(this.db, () => {
      this.db.exec("DELETE FROM machines");
      const ins = this.db.prepare("INSERT INTO machines (prefix, name) VALUES (?, ?)");
      for (const [p, n] of m) ins.run(p, n);
      this.db.exec("DELETE FROM machine_activity");
      const act = this.db.prepare("INSERT INTO machine_activity (name, last_push_at) VALUES (?, ?)");
      for (const [n, at] of lastPush) act.run(n, at);
    });
    const votes = {};
    for (const s of remote) {
      const r = normaliseRemote(s.gitRemote);
      if (!r) continue;
      const v = votes[s.key] ??= {};
      v[r] = (v[r] || 0) + 1;
    }
    this.keyRemote = new Map(Object.entries(votes).map(([k, v]) => [k, Object.entries(v).sort((a, b) => b[1] - a[1])[0][0]]));
  }
  localSources(remote) {
    const out = [];
    const left = this.opts.leftOutFile ? readLeftOut(this.opts.leftOutFile) : null;
    if (left?.size) for (const s of remote) left.delete(s.sessionId.toLowerCase());
    let dirs = [];
    try {
      dirs = fs5.readdirSync(this.opts.projectsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    } catch {
      return out;
    }
    for (const d of dirs) {
      const dir = path4.join(this.opts.projectsDir, d);
      let files = [];
      try {
        files = fs5.readdirSync(dir).filter((f) => f.endsWith(".jsonl"));
      } catch {
        continue;
      }
      for (const f of files) {
        if (left?.has(f.slice(0, -6).toLowerCase())) continue;
        const p = path4.join(dir, f);
        try {
          const st = fs5.statSync(p);
          out.push({ path: p, id: f.slice(0, -6), kind: "local", size: st.size, mtimeMs: Math.floor(st.mtimeMs) });
        } catch {
        }
      }
    }
    return out;
  }
  repoSources(remote) {
    const out = [];
    for (const s of remote) {
      for (const name of REPO_TRANSCRIPT_NAMES) {
        const p = path4.join(s.dir, name);
        try {
          const st = fs5.statSync(p);
          out.push({ path: p, id: s.sessionId, kind: "repo", size: st.size, mtimeMs: Math.floor(st.mtimeMs), meta: s });
          break;
        } catch {
        }
      }
    }
    return out;
  }
  /** Scans everything; re-reads only what changed. */
  scan({ only } = {}) {
    const t0 = Date.now();
    const { secret, moved } = this.readPrivateChats();
    const remote = listRemoteSessions(this.opts.repoDir).filter((s) => !secret.has(s.sessionId.toLowerCase()));
    this.learnMachines(remote);
    const sources = [...this.localSources(remote), ...this.repoSources(remote)];
    const byId = /* @__PURE__ */ new Map();
    for (const s of sources) {
      const list = byId.get(s.id) ?? [];
      list.push(s);
      byId.set(s.id, list);
    }
    const sorted = this.syncEdits(secret);
    if (!this.db.prepare("SELECT 1 FROM meta WHERE key = 'named-folders'").get()) {
      this.db.prepare("UPDATE conversations SET sig = '' WHERE project_id = 'folder:_root'").run();
      this.db.prepare("INSERT INTO meta (key, value) VALUES ('named-folders', '1')").run();
    }
    const known = new Map(this.db.prepare("SELECT id, sig FROM conversations").all().map((r) => [r.id, r.sig]));
    const changed = [];
    for (const [id, list] of byId) {
      if (only && !only.has(id)) continue;
      const sig = list.map((s) => `${s.kind}:${s.path}:${s.size}:${s.mtimeMs}${s.meta?.chatImport ? ":import" : ""}`).sort().join("|");
      if (known.get(id) === sig) continue;
      try {
        if (this.reindex(id, list, sig)) changed.push(id);
      } catch (e) {
        console.error(`[indexer] ${id}: ${e.message}`);
      }
    }
    const removed = [];
    if (!only) {
      for (const id of known.keys()) {
        if (byId.has(id)) continue;
        this.remove(id);
        removed.push(id);
      }
    }
    const said = /* @__PURE__ */ new Set([...changed, ...removed]);
    for (const id of /* @__PURE__ */ new Set([...moved, ...sorted.chats, ...this.syncSenders(remote, secret)])) if (!said.has(id)) changed.push(id);
    return { changed, removed, total: byId.size, ms: Date.now() - t0, projects: sorted.records };
  }
  /** The chats kept private here, and those that became so or stopped since the last look. */
  readPrivateChats() {
    const before = this.db.prepare("SELECT conversation_id AS id FROM edits WHERE private = 1").all();
    const list = this.opts.syncDir ? readPrivate(this.opts.syncDir) : {};
    if (!list) return { secret: this.secretBefore.size ? this.secretBefore : new Map(before.map((r) => [r.id.toLowerCase(), {}])), moved: [] };
    const secret = new Map(Object.entries(list).map(([id, c]) => [id.toLowerCase(), c ?? {}]));
    this.secretBefore = secret;
    const was = new Set(before.map((r) => r.id.toLowerCase()));
    return { secret, moved: [...before.filter((r) => !secret.has(r.id.toLowerCase())).map((r) => r.id), ...[...secret.keys()].filter((id) => !was.has(id))] };
  }
  secretBefore = /* @__PURE__ */ new Map();
  /** Who sent what in each chat; only in a workspace that is (or was) a team's. The ids it changed for. */
  syncSenders(remote, secret) {
    const known = new Map(this.db.prepare("SELECT conversation_id AS id, sig FROM senders").all().map((r) => [r.id, r.sig]));
    if (!known.size && !fs5.existsSync(path4.join(this.opts.repoDir, "_shared", "team.json"))) return [];
    const sigs = new Map(this.db.prepare("SELECT id, sig FROM conversations WHERE item_count >= 0").all().map((r) => [r.id, r.sig]));
    const changed = [];
    const last = this.db.prepare(`SELECT json FROM items WHERE conversation_id = ? AND (json LIKE '{"kind":"user"%' OR json LIKE '{"kind":"command"%' OR json LIKE '{"kind":"shell"%') ORDER BY seq DESC LIMIT 1`);
    const put = this.db.prepare("INSERT OR REPLACE INTO senders (conversation_id, sig, started_by, sent, machines, uploaded_to, last_by, last_ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
    const rows = [];
    for (const s of remote) {
      const conv = sigs.get(s.sessionId);
      if (conv === void 0) continue;
      const st = fs5.statSync(path4.join(s.dir, "people.json"), { throwIfNoEntry: false });
      rows.push({ id: s.sessionId, sig: `${conv}|${st ? `${st.size}:${st.mtimeMs}` : "-"}|${s.updatedAt ?? ""}`, read: () => readSent(s.dir), machines: Object.keys(s.machines ?? {}), to: s.lastMessageAt ?? null });
    }
    for (const [id, c] of secret) if (sigs.has(id) && c.people) rows.push({ id, sig: `private|${sigs.get(id)}`, read: () => cleanSent(c.people), machines: [], to: null });
    const now = new Set(rows.map((r) => r.id));
    tx(this.db, () => {
      for (const r of rows) {
        if (known.get(r.id) === r.sig) continue;
        const { startedBy, sent } = r.read();
        const json = last.get(r.id)?.json;
        const item = json ? JSON.parse(json) : null;
        put.run(r.id, r.sig, startedBy, JSON.stringify(sent), JSON.stringify(r.machines), r.to, sentBy(sent, item?.uuid), item?.ts ?? null);
        changed.push(r.id);
      }
      const drop = this.db.prepare("DELETE FROM senders WHERE conversation_id = ?");
      for (const id of known.keys()) if (!now.has(id)) drop.run(id);
    });
    return changed;
  }
  lastTimestamp(file, gz) {
    try {
      if (gz) return "";
      const fd = fs5.openSync(file, "r");
      const size = fs5.fstatSync(fd).size;
      const len = Math.min(size, 256 * 1024);
      const buf = Buffer.alloc(len);
      fs5.readSync(fd, buf, 0, len, size - len);
      fs5.closeSync(fd);
      const all = [...buf.toString("utf8").matchAll(/"timestamp":"([^"]+)"/g)];
      return all.length ? all[all.length - 1][1] : "";
    } catch {
      return "";
    }
  }
  standInsRead = { at: -1, map: /* @__PURE__ */ new Map() };
  /** The stand-in folders of folders on your servers, by the name Claude Code gives their chats' folder. */
  standIns() {
    const file = this.opts.serversFile;
    const at = file && fs5.statSync(file, { throwIfNoEntry: false })?.mtimeMs || 0;
    if (at !== this.standInsRead.at) {
      const map = /* @__PURE__ */ new Map();
      try {
        if (at) for (const f of JSON.parse(fs5.readFileSync(file, "utf8")).folders ?? []) map.set(encodeCwd2(f.dir).toLowerCase(), f.dir);
      } catch {
        return map;
      }
      this.standInsRead = { at, map };
    }
    return this.standInsRead.map;
  }
  reindex(id, list, sig) {
    const local = list.filter((s) => s.kind === "local").sort((a, b) => b.size - a.size)[0];
    const repo = list.find((s) => s.kind === "repo");
    let primary = local ?? repo;
    if (local && repo) {
      const lt = this.lastTimestamp(local.path, false);
      const newest = path4.basename(repo.path) === PARTS_FILE ? lastPartFile(repo.path) : null;
      const rt = newest ? this.lastTimestamp(newest, false) : this.lastTimestamp(repo.path, isPackedTranscript(repo.path));
      if (rt > lt) primary = repo;
    }
    const buf = primary.kind === "repo" ? readRepoTranscript(primary.path) : fs5.readFileSync(primary.path);
    const parsed = parseTranscript(buf, { machineForCwd: this.machineForCwd, sourcePath: primary.path });
    const standIn = local ? this.standIns().get(path4.basename(path4.dirname(local.path)).toLowerCase()) : void 0;
    if (standIn) parsed.info.cwd = standIn;
    else if (local) {
      const session = this.db.prepare("SELECT cwd FROM app_sessions WHERE conversation_id = ?").get(id);
      parsed.info.cwd = folderForTranscript(local.path, [session?.cwd, parsed.info.cwd]) ?? parsed.info.cwd;
    }
    const appOwned = !!this.db.prepare("SELECT 1 FROM app_sessions WHERE conversation_id = ? UNION ALL SELECT 1 FROM edits WHERE conversation_id = ? AND app = 1").get(id, id);
    if (parsed.info.prompts === 0 && !appOwned || parsed.info.headless && !appOwned) {
      this.remove(id);
      this.db.prepare("INSERT OR REPLACE INTO conversations (id, sig, project_id, project_label, title, indexed_at, item_count) VALUES (?, ?, '', '', '', ?, -1)").run(id, sig, (/* @__PURE__ */ new Date()).toISOString());
      return false;
    }
    const meta = standIn ? void 0 : repo?.meta;
    let projectId;
    let folderKey = meta?.key ?? null;
    if (meta) projectId = meta.projectId;
    else {
      const cwd = parsed.info.cwd;
      if (cwd && fs5.existsSync(cwd)) {
        const p = projectIdForCwd(cwd, this.opts.home);
        projectId = p.projectId;
        folderKey = p.folderKey;
      } else {
        const key = cwd ? folderKeyOf(path4.basename(cwd)) : "unknown";
        folderKey = key;
        projectId = this.keyRemote.get(key) ?? `folder:${key}`;
      }
    }
    if (folderKey === "_root" && projectId.startsWith("folder:x-")) folderKey = projectId.slice("folder:".length);
    let label = meta && projectId === meta.projectId ? meta.projectLabel : projectLabel(projectId);
    const base = path4.basename(parsed.info.cwd ?? "");
    if (!meta && isNameKey(folderKey ?? "") && folderKeyOf(base) === folderKey) label = base;
    if (projectId.startsWith("folder:") && folderKey && this.keyRemote.has(folderKey)) projectId = this.keyRemote.get(folderKey);
    const lastPc = parsed.info.lastPc ?? repo?.meta?.lastPushedFrom ?? null;
    const pcs = new Set(parsed.info.pcs);
    for (const pc of Object.keys(repo?.meta?.machines ?? {})) pcs.add(pc);
    const now = (/* @__PURE__ */ new Date()).toISOString();
    tx(this.db, () => {
      this.clearContent(id);
      const insItem = this.db.prepare("INSERT INTO items (conversation_id, seq, json) VALUES (?, ?, ?)");
      for (const it of parsed.items) insItem.run(id, it.seq, JSON.stringify(it));
      const insFts = this.db.prepare("INSERT INTO fts (body, conversation_id, seq, role) VALUES (?, ?, ?, ?)");
      const insRow = this.db.prepare("INSERT INTO fts_rows (conversation_id, row) VALUES (?, ?)");
      for (const f of parsed.fts) {
        const r = insFts.run(f.body, id, f.seq, f.role);
        insRow.run(id, Number(r.lastInsertRowid));
      }
      const t = this.db.prepare("INSERT INTO fts_title (title, conversation_id) VALUES (?, ?)").run(parsed.info.title, id);
      insRow.run(id, -Number(t.lastInsertRowid));
      this.db.prepare(
        `INSERT OR REPLACE INTO conversations
           (id, sig, primary_path, local_path, repo_dir, folder_key, project_id, project_label, title, first_prompt, last_prompt, preview,
            started_at, last_at, prompts, bytes, last_pc, pcs, cwd, git_branch, model, version, context_tokens, peak_context_tokens, local_mtime_ms, item_count, indexed_at, chat_import)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        sig,
        primary.path,
        local?.path ?? null,
        repo?.meta?.dir ?? null,
        folderKey,
        projectId,
        projectId === `folder:${folderKey}` ? label : projectLabel(projectId),
        parsed.info.title,
        parsed.info.firstPrompt,
        parsed.info.lastPrompt,
        parsed.info.preview,
        parsed.info.startedAt,
        parsed.info.lastAt,
        parsed.info.prompts,
        buf.length,
        lastPc,
        JSON.stringify([...pcs]),
        parsed.info.cwd,
        parsed.info.gitBranch,
        parsed.info.model,
        parsed.info.version,
        parsed.info.contextTokens,
        parsed.info.peakContextTokens,
        local?.mtimeMs ?? null,
        parsed.items.length,
        now,
        Number(repo?.meta?.chatImport === true || parsed.info.chatImport === true)
      );
      const delSrc = this.db.prepare("DELETE FROM sources WHERE conversation_id = ?");
      delSrc.run(id);
      const insSrc = this.db.prepare("INSERT OR REPLACE INTO sources (path, conversation_id, kind, size, mtime_ms) VALUES (?, ?, ?, ?, ?)");
      for (const s of list) insSrc.run(s.path, id, s.kind, s.size, s.mtimeMs);
    });
    return true;
  }
  clearContent(id) {
    const rows = this.db.prepare("SELECT row FROM fts_rows WHERE conversation_id = ?").all(id);
    const delFts = this.db.prepare("DELETE FROM fts WHERE rowid = ?");
    const delTitle = this.db.prepare("DELETE FROM fts_title WHERE rowid = ?");
    for (const r of rows) (r.row < 0 ? delTitle : delFts).run(Math.abs(r.row));
    this.db.prepare("DELETE FROM fts_rows WHERE conversation_id = ?").run(id);
    this.db.prepare("DELETE FROM items WHERE conversation_id = ?").run(id);
  }
  remove(id) {
    tx(this.db, () => {
      this.clearContent(id);
      this.db.prepare("DELETE FROM conversations WHERE id = ?").run(id);
      this.db.prepare("DELETE FROM sources WHERE conversation_id = ?").run(id);
    });
  }
  /** Every chat's chosen project, and the projects' records, to tell what changed. */
  projectState() {
    const chats = /* @__PURE__ */ new Map();
    for (const r of this.db.prepare("SELECT conversation_id AS id, project AS p, '' AS who FROM edits WHERE project IS NOT NULL UNION ALL SELECT conversation_id, project, person FROM personal WHERE project IS NOT NULL ORDER BY 1, 3").all()) chats.set(r.id, `${chats.get(r.id) ?? ""}|${r.who}=${r.p}`);
    return { chats, records: JSON.stringify(this.db.prepare("SELECT person, id, json FROM project_defs ORDER BY person, id").all()) };
  }
  /** Pins, renames, archive, delete and projects from every PC's log. The chats whose project changed, and whether the projects' own records did. */
  syncEdits(secret = this.readPrivateChats().secret) {
    const { edits, personal, projects } = readAllEdits(this.opts.repoDir);
    const before = this.projectState();
    for (const [id, c] of secret) {
      const e = c.edits ?? {};
      edits.set(id, { ...e, deleted: e.deleted === true, pinnedBy: this.opts.thisMachine });
    }
    tx(this.db, () => {
      this.db.exec("DELETE FROM edits");
      this.db.exec("DELETE FROM tag_defs");
      this.db.exec("DELETE FROM personal");
      this.db.exec("DELETE FROM project_defs");
      const insProject = this.db.prepare("INSERT OR REPLACE INTO project_defs (person, id, json) VALUES (?, ?, ?)");
      for (const [at, f] of projects) insProject.run(...at.split(" "), JSON.stringify(f));
      const chosen = (v) => v === void 0 ? null : v ?? "folder:_home";
      const insOwn = this.db.prepare("INSERT OR REPLACE INTO personal (person, conversation_id, my_pin, follow, project) VALUES (?, ?, ?, ?, ?)");
      const flag = (v) => v === void 0 || v === null ? null : v === true ? 1 : 0;
      for (const [at, e] of personal) {
        const [person, id] = at.split(" ");
        if (!secret.has(id.toLowerCase())) insOwn.run(person, id, flag(e.myPin), flag(e.follow), chosen(e.project));
      }
      for (const [id, c] of secret) if (c.edits && ("myPin" in c.edits || "follow" in c.edits)) insOwn.run("me", id, flag(c.edits.myPin), flag(c.edits.follow), null);
      const ins = this.db.prepare("INSERT INTO edits (conversation_id, pinned, title, archived, deleted, app, tags, pinned_by, private, project) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
      const insTag = this.db.prepare("INSERT INTO tag_defs (id, name, color, deleted) VALUES (?, ?, ?, ?)");
      for (const [id, e] of edits) {
        if (e.tagName !== void 0 || e.tagColor !== void 0 || e.tagDeleted !== void 0) insTag.run(id, e.tagName ?? null, e.tagColor ?? null, e.tagDeleted ? 1 : 0);
        const hidden = secret.has(id.toLowerCase());
        if (!hidden && e.pinned === void 0 && e.title === void 0 && e.archived === void 0 && e.deleted === void 0 && e.app === void 0 && e.tags === void 0 && e.project === void 0) continue;
        ins.run(id, e.pinned === void 0 ? null : e.pinned ? 1 : 0, e.title ?? null, e.archived === void 0 ? null : e.archived ? 1 : 0, e.deleted ? 1 : 0, e.app ? 1 : 0, e.tags?.length ? JSON.stringify(e.tags) : null, e.pinnedBy ?? null, hidden ? 1 : null, chosen(e.project));
      }
      this.db.exec("DELETE FROM conversations WHERE item_count = -1 AND id IN (SELECT conversation_id FROM edits WHERE app = 1)");
    });
    const after = this.projectState();
    return { chats: [.../* @__PURE__ */ new Set([...before.chats.keys(), ...after.chats.keys()])].filter((id) => before.chats.get(id) !== after.chats.get(id)), records: before.records !== after.records };
  }
  /** First run: everything already here counts as read, so only later changes show as Updated. */
  markAllSeen() {
    tx(this.db, () => {
      this.db.exec(`INSERT OR IGNORE INTO local_state (conversation_id, seen_at, seen_last_at)
                    SELECT id, strftime('%Y-%m-%dT%H:%M:%fZ','now'), last_at FROM conversations WHERE item_count >= 0`);
    });
  }
};

// src/main/index/sort.ts
var plain = (p) => p.replace(/[\\/]+/g, "/").replace(/\/+$/, "").toLowerCase();
var underHome = (p) => p.match(/^(?:[a-z]:\/users|\/(?:users|home))\/[^/]+\/(.+)$/)?.[1] ?? null;
var places = /* @__PURE__ */ new WeakMap();
function placesOf2(projects) {
  let at = places.get(projects);
  if (!at) places.set(projects, at = projects.map((p) => ({ id: p.id, folder: p.folder ? plain(p.folder) : null, place: p.place?.length ? plain(p.place.join("/")) : null })));
  return at;
}
function projectOfFile(file, projects) {
  const f = plain(file);
  if (!f || /(^|\/)\.\.(\/|$)/.test(f)) return null;
  const mine = underHome(f);
  let best = null;
  for (const p of placesOf2(projects)) {
    for (const [at, dir] of [[f, p.folder], [mine, p.place]]) {
      if (!at || !dir || !at.startsWith(`${dir}/`)) continue;
      if (!best || dir.length > best.len) best = { id: p.id, len: dir.length };
    }
  }
  return best?.id ?? null;
}
var SCRATCH = /\/appdata\/local\/temp\/|^\/(private\/)?(tmp|var\/folders)\/|\/\.claude\//i;
function foldersOf(files) {
  const count = /* @__PURE__ */ new Map();
  for (const f of new Set(files.map((x) => x.replace(/[\\/]+/g, "/")))) {
    if (SCRATCH.test(f) || !/^([a-z]:)?\//i.test(f)) continue;
    const parts = (f.match(/^(?:[a-z]:\/users|\/(?:users|home))\/[^/]+\/(.+)$/i)?.[1] ?? f).split("/").slice(0, -1);
    if (parts.length) count.set(parts.slice(0, 4).join("/"), (count.get(parts.slice(0, 4).join("/")) ?? 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([d, n]) => `${d.slice(0, 120)} (${n} ${n === 1 ? "file" : "files"})`);
}
function projectByFiles(files, projects) {
  const count = /* @__PURE__ */ new Map();
  const all = new Set(files.map(plain).filter((f) => f && !SCRATCH.test(f)));
  for (const f of all) {
    const id = projectOfFile(f, projects);
    if (id) count.set(id, (count.get(id) ?? 0) + 1);
  }
  const [top] = [...count].sort((a, b) => b[1] - a[1]);
  return top && top[1] / all.size >= 0.75 ? top[0] : null;
}
var COMMON = new Set(
  `the and for you your with that this from have has had not but are was were can could should would will just like get got its it's our out all any one two now new old use used using make made makes how what when where which who why then than them they their there here also only more most some such very into onto over under about after before again still too yes please thanks thank okay want need needs lets let try tried look looks see seen say says said tell show shows give take put way thing things something anything everything nothing really maybe right wrong good better best well much many same other another each every both few first last next back does did done doing being been because while through between without within isn't don't doesn't didn't can't won't i'm i've it'll that's there's what's work works working worked keep going gone come know think sure able instead actually already though whether
  add added adds adding fix fixed fixes fixing change changed changes changing update updated updates updating remove removed delete deleted create created creates creating write written rewrite edit edited check checked checks test tests tested testing run runs running ran build built start started stop open opened close closed find found set sets setup move moved copy help issue issues problem problems error errors bug bugs broken fail fails failed failing file files folder folders code line lines name names list lists page pages text word words button click screen image images picture version step steps part parts question answer read reading send sent today yesterday tomorrow week month year day days time times minute hour claude chatgpt codex gemini pigeon chat chats conversation conversations message messages project projects app apps function component json html css http https www com src index main user users value data info number example`.split(/\s+/)
);
function countedAs(raw) {
  let w = raw.replace(/’/g, "'");
  if (COMMON.has(w)) return null;
  w = w.replace(/'s?$/, "");
  if (w.length > 3 && /[^s]s$/.test(w) && !/(us|is|ss)$/.test(w)) w = w.replace(/ies$/, "y").replace(/s$/, "");
  if (w.length < 3 && !/[^\u0000-\u024f]/.test(w)) return null;
  return w.length > 30 || COMMON.has(w) ? null : w;
}
var seenWords = /* @__PURE__ */ new Map();
var SEEN_MAX = 5e4;
function counted(raw) {
  let w = seenWords.get(raw);
  if (w === void 0) {
    if (seenWords.size >= SEEN_MAX) seenWords.clear();
    seenWords.set(raw, w = countedAs(raw));
  }
  return w;
}
function wordsOf(text) {
  const out = [];
  for (const [raw] of text.normalize("NFKC").toLowerCase().matchAll(new RegExp("\\p{L}[\\p{L}\\p{M}'\u2019]*", "gu"))) {
    const w = counted(raw);
    if (w) out.push(w);
  }
  return out;
}
function counts(c) {
  const v = /* @__PURE__ */ new Map();
  const add = (w, n) => v.set(w, (v.get(w) ?? 0) + n);
  for (const w of wordsOf(c.title)) add(w, 3);
  for (const w of wordsOf(c.words)) add(w, 1);
  return v;
}
function weighed(v, idf) {
  const out = /* @__PURE__ */ new Map();
  let sum = 0;
  for (const [w, n] of v) {
    const x = (1 + Math.log(n)) * idf(w);
    out.set(w, x);
    sum += x * x;
  }
  const len = Math.sqrt(sum) || 1;
  for (const [w, x] of out) out.set(w, x / len);
  return out;
}
var LIKE = 0.22;
var SHARED_WORDS = 3;
var CLEARLY = 2;
var ENOUGH_CHATS = 3;
var THEME_CHATS = 4;
var THEME_WORDS = 60;
var THEMES_MAX = 50;
function* sorting(chats, sorted, projects) {
  const groups = [];
  const put = (why, projectId, c, more = {}) => {
    let g = groups.find((x) => x.why === why && x.projectId === projectId && x.about === more.about);
    if (!g) groups.push(g = { why, projectId, ...more, chats: [] });
    g.chats.push({ id: c.id, title: c.title });
  };
  const known = new Set(projects.map((p) => p.id));
  const byFiles = /* @__PURE__ */ new Map();
  for (const c of chats) {
    const id = projectByFiles(c.files, projects);
    if (id) byFiles.set(c.id, id);
    yield;
  }
  const vectors = /* @__PURE__ */ new Map();
  const df = /* @__PURE__ */ new Map();
  for (const c of [...sorted, ...chats]) {
    if (vectors.has(c.id)) continue;
    const v = counts(c);
    vectors.set(c.id, v);
    for (const w of v.keys()) df.set(w, (df.get(w) ?? 0) + 1);
    yield;
  }
  const total = vectors.size;
  const idf = (w) => Math.log(1 + total / (df.get(w) ?? 1));
  const members = /* @__PURE__ */ new Map();
  const join = (id, chat) => {
    const list = members.get(id);
    if (list) list.push(chat);
    else members.set(id, [chat]);
  };
  for (const c of sorted) if (known.has(c.projectId)) join(c.projectId, c.id);
  for (const [chat, id] of byFiles) join(id, chat);
  const saidIn = /* @__PURE__ */ new Map();
  const inProjects = /* @__PURE__ */ new Map();
  for (const [id, list] of members) {
    const sum = /* @__PURE__ */ new Map();
    const within = /* @__PURE__ */ new Map();
    for (const chat of list) {
      for (const [w, x] of weighed(vectors.get(chat), idf)) {
        sum.set(w, (sum.get(w) ?? 0) + x);
        within.set(w, (within.get(w) ?? 0) + 1);
        inProjects.set(w, (inProjects.get(w) ?? 0) + 1);
      }
      yield;
    }
    if (list.length < ENOUGH_CHATS) continue;
    const label = new Set(wordsOf(projects.find((p) => p.id === id).label));
    const top = [...sum].filter(([w]) => within.get(w) > 1 || label.has(w)).sort((a, b) => b[1] - a[1]).slice(0, 80);
    const len = Math.sqrt(top.reduce((n, [, x]) => n + x * x, 0)) || 1;
    for (const [w, x] of top) {
      const by = saidIn.get(w);
      if (by) by.push({ id, much: x / len });
      else saidIn.set(w, [{ id, much: x / len }]);
    }
  }
  const left = [];
  for (const c of chats) {
    yield;
    const file = byFiles.get(c.id);
    if (file) {
      put("files", file, c);
      continue;
    }
    const scores = /* @__PURE__ */ new Map();
    for (const [w, x] of saidIn.size ? weighed(vectors.get(c.id), idf) : [])
      for (const { id, much } of saidIn.get(w) ?? []) {
        const s = scores.get(id);
        if (s) {
          s.score += x * much;
          s.shared++;
        } else scores.set(id, { id, score: x * much, shared: 1 });
      }
    const [one, two] = [...scores.values()].sort((a, b) => b.score - a.score);
    if (one && one.score >= LIKE && one.shared >= SHARED_WORDS && one.score >= CLEARLY * (two?.score ?? 0)) put("like", one.id, c);
    else left.push(c);
  }
  const labels = new Set(projects.flatMap((p) => wordsOf(p.label)));
  const numbers = /* @__PURE__ */ new Map();
  const said = /* @__PURE__ */ new Map();
  const has = /* @__PURE__ */ new Map();
  const mostSaid = /* @__PURE__ */ new Map();
  for (const c of left) {
    if (c.private) continue;
    let words = [...vectors.get(c.id)].filter(([w]) => df.get(w) > 1);
    if (words.length > THEME_WORDS) words = words.sort((a, b) => b[1] - a[1] || df.get(b[0]) - df.get(a[0]) || (a[0] < b[0] ? -1 : 1)).slice(0, THEME_WORDS);
    said.set(c, words.map(([w]) => numbers.get(w) ?? (numbers.set(w, numbers.size), numbers.size - 1)));
    const most = words.filter(([, n]) => n >= 2).map(([w]) => w);
    mostSaid.set(c, most);
    for (const w of most) {
      const list = has.get(w);
      if (list) list.add(c);
      else has.set(w, /* @__PURE__ */ new Set([c]));
    }
    yield;
  }
  for (const [w, list] of has) if (list.size < THEME_CHATS || labels.has(w)) has.delete(w);
  const tally = new Uint32Array(numbers.size);
  const also = /* @__PURE__ */ new Map();
  const taken = /* @__PURE__ */ new Set();
  for (let n = 0; n < THEMES_MAX; n++) {
    let best = null;
    for (const [w, list2] of [...has].sort((a, b) => b[1].size - a[1].size)) {
      if (list2.size < THEME_CHATS || best && list2.size < best.list.size) break;
      if ((inProjects.get(w) ?? 0) > list2.size * 0.2) continue;
      let k = also.get(w);
      if (k === void 0) {
        also.set(w, k = alsoShared(numbers.get(w), list2));
        yield;
      }
      if (k > 0 && (!best || k > best.also || k === best.also && w.localeCompare(best.w) < 0)) best = { w, list: list2, also: k };
    }
    if (!best) break;
    const list = left.filter((c) => best.list.has(c));
    const more = { about: shownWord(best.w, list), newName: themeName(best.w, list) };
    for (const c of list) {
      put("theme", null, c, more);
      taken.add(c);
      for (const w of mostSaid.get(c)) if (has.get(w)?.delete(c)) also.delete(w);
    }
    yield;
  }
  for (const c of left) if (!taken.has(c)) put("unsure", null, c);
  const rank = { files: 0, like: 1, theme: 2, claude: 2, unsure: 3 };
  return groups.sort((a, b) => rank[a.why] - rank[b.why] || b.chats.length - a.chats.length);
  function alsoShared(w, list) {
    let shared = 0;
    const enough = Math.ceil(list.size / 2);
    for (const c of list) for (const x of said.get(c)) if (++tally[x] === enough && x !== w) shared++;
    for (const c of list) for (const x of said.get(c)) tally[x] = 0;
    return shared;
  }
}
function shownWord(word, list) {
  const n = /* @__PURE__ */ new Map();
  for (const c of list) for (const m of `${c.title} ${c.words}`.matchAll(new RegExp("\\p{L}[\\p{L}\\p{M}'\u2019]*", "gu"))) if (counted(m[0].normalize("NFKC").toLowerCase()) === word) n.set(m[0], (n.get(m[0]) ?? 0) + 1);
  const most = [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? word;
  return most.length > 1 && most === most.toUpperCase() && most !== most.toLowerCase() ? most : most.toLowerCase();
}
function themeName(word, list) {
  const pairs = /* @__PURE__ */ new Map();
  for (const c of list) {
    const here = /* @__PURE__ */ new Set();
    for (const part of `${c.title}
${c.words}`.normalize("NFKC").toLowerCase().split(/[^\p{L}\p{M}'’ ]+/u)) {
      const all = part.split(" ").filter(Boolean);
      for (let i = 0; i + 1 < all.length; i++) {
        const [a, b] = [counted(all[i]), counted(all[i + 1])];
        if (a && b && a !== b && (a === word || b === word)) here.add(`${all[i]} ${all[i + 1]}`);
      }
    }
    for (const p of here) pairs.set(p, (pairs.get(p) ?? 0) + 1);
  }
  const [best] = [...pairs].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const name = best && best[1] >= list.length / 2 ? best[0] : shownWord(word, list);
  return (name.charAt(0).toUpperCase() + name.slice(1)).slice(0, 60);
}
var EDITS = /* @__PURE__ */ new Set(["edit", "write"]);
var WORDS_MAX = 6e3;
function factsFrom(db2) {
  const tools = db2.prepare(`SELECT json FROM items WHERE conversation_id = ? AND json LIKE '{"kind":"tools"%'`);
  const typed = db2.prepare("SELECT f.body FROM fts_rows r JOIN fts f ON f.rowid = r.row WHERE r.conversation_id = ? AND r.row > 0 AND f.role = 'prompt' LIMIT 40");
  return (c, withFiles) => {
    const files = /* @__PURE__ */ new Set();
    if (withFiles)
      for (const { json } of tools.all(c.id)) {
        if (!json.includes('"kind":"edit"') && !json.includes('"kind":"write"')) continue;
        for (const call of JSON.parse(json).calls) if (EDITS.has(call.kind) && call.detail && !call.denied && !call.isError) files.add(call.detail);
      }
    let words = "";
    for (const { body } of typed.all(c.id)) {
      words += `${body}
`;
      if (words.length > WORDS_MAX) break;
    }
    return { ...c, files: [...files], words: words.slice(0, WORDS_MAX) };
  };
}
var AT_ONCE = 40;
async function workedFrom(db2, ids) {
  const facts = factsFrom(db2);
  const out = [];
  let since = performance.now();
  for (const id of ids) {
    const at = foldersOf(facts({ id, title: "" }, true).files);
    if (at.length) out.push([id, at]);
    if (performance.now() - since < AT_ONCE) continue;
    await new Promise((r) => setImmediate(r));
    since = performance.now();
  }
  return out;
}
async function sortFromIndex(db2, ask) {
  const facts = factsFrom(db2);
  let since = performance.now();
  const giveWay = async () => {
    if (performance.now() - since < AT_ONCE) return;
    await new Promise((r) => setImmediate(r));
    since = performance.now();
  };
  const per = /* @__PURE__ */ new Map();
  const sorted = ask.sorted.filter((c) => {
    const n = (per.get(c.projectId) ?? 0) + 1;
    per.set(c.projectId, n);
    return n <= 60;
  });
  const [mine, theirs] = [[], []];
  for (const c of ask.chats) {
    mine.push(facts(c, true));
    await giveWay();
  }
  for (const c of sorted) {
    theirs.push({ ...facts(c, false), projectId: c.projectId });
    await giveWay();
  }
  const work = sorting(mine, theirs, ask.projects);
  for (; ; ) {
    const r = work.next();
    if (r.done) return r.value;
    await giveWay();
  }
}

// src/main/index/worker.ts
var { dbPath, opts } = workerData;
var db = openDb(dbPath);
var indexer = new Indexer(db, opts);
parentPort.on("message", (m) => {
  if (m.type === "sort") {
    const { ask } = m;
    void ("worked" in ask ? workedFrom(db, ask.worked) : sortFromIndex(db, ask)).then(
      (found) => parentPort.postMessage({ type: "sorted", n: m.n, found }),
      (e) => parentPort.postMessage({ type: "sorted", n: m.n, err: String(e.stack || e) })
    );
    return;
  }
  try {
    if (m.type === "scan") {
      const r = indexer.scan({ only: m.only ? new Set(m.only) : void 0 });
      if (!getMeta(db, "initialized")) {
        indexer.markAllSeen();
        setMeta(db, "initialized", (/* @__PURE__ */ new Date()).toISOString());
        parentPort.postMessage({ type: "first-run", total: r.total });
      }
      parentPort.postMessage({ type: "scanned", ...r, reason: m.reason ?? null });
    } else if (m.type === "own") {
      db.prepare("INSERT OR REPLACE INTO app_sessions (conversation_id, cwd, created_at) VALUES (?, ?, ?)").run(m.id, m.cwd, (/* @__PURE__ */ new Date()).toISOString());
      db.prepare("UPDATE conversations SET sig = '' WHERE id = ?").run(m.id);
      const r = indexer.scan({ only: /* @__PURE__ */ new Set([m.id]) });
      parentPort.postMessage({ type: "scanned", ...r, reason: "own" });
    } else if (m.type === "seen-all") {
      indexer.markAllSeen();
    }
  } catch (e) {
    parentPort.postMessage({ type: "error", message: String(e.stack || e) });
  }
});
parentPort.postMessage({ type: "ready" });
//# sourceMappingURL=index-worker.mjs.map
