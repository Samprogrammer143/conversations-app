// Claude Code transcripts can be copied directly. Other tools' messages are
// translated to that same format so the index, sync and model handoff can use them.

import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { Readable } from "node:stream";
import { createZstdDecompress } from "node:zlib";
import { EntryWriter, type Entry } from "./codex/history";
import { encodeCwd } from "./resume-folder";
import { log } from "./log";
import { writeLeftOut } from "./left-out";
import { importLabels, type ChatSource, type ImportPlan, type ImportCounts, type ImportSelection } from "../shared/chat-import";
import { runInWorker, scan, type ImportJob, type Preview } from "./chat-import/sources";
import { localPath, type Chat } from "./chat-import/reader";

export type { ChatSource, ImportPlan } from "../shared/chat-import";

interface From {
  claudeProjects?: string;
  codexSessions?: string;
  preview?: Preview;
  destination?: string;
}

// No size limit: a Claude Code chat is copied file to file, and a Codex one is read and written a
// line at a time with its pictures left out, so a chat of any size comes over.

/** Codex keeps an older session compressed (rollout-….jsonl.zst). */
const PACKED = /\.zst$/i;
const ROLLOUT = /^rollout-.*\.jsonl(\.zst)?$/;

/** A file's text as a stream, unpacked when it is compressed; at most `maxBytes` of the text. */
function textOf(file: string, maxBytes = Infinity): Readable {
  if (!PACKED.test(file)) return fs.createReadStream(file, { encoding: "utf8", ...(maxBytes < Infinity ? { end: maxBytes - 1 } : {}) });
  const chunks = async function* () {
    const raw = fs.createReadStream(file);
    const text = createZstdDecompress();
    raw.on("error", (e) => text.destroy(e));
    let left = maxBytes;
    try {
      for await (const c of raw.pipe(text)) {
        yield (c as Buffer).subarray(0, left);
        if ((left -= (c as Buffer).length) <= 0) return;
      }
    } finally {
      raw.destroy();
      text.destroy();
    }
  };
  return Readable.from(chunks(), { objectMode: false }).setEncoding("utf8");
}

/** A stream's lines. One that can't be read to its end (a damaged file) is an error, never a short chat. */
async function* linesOf(stream: Readable): AsyncGenerator<string> {
  let failed: Error | null = null;
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  stream.on("error", (e) => {
    failed = e;
    rl.close();
  });
  try {
    for await (const line of rl) yield line;
    if (failed) throw failed;
  } finally {
    rl.close();
    stream.destroy();
  }
}

/** The first lines of a file, read as a stream (never the whole of a large one). */
async function* headLines(file: string, maxBytes = 4 * 1024 * 1024): AsyncGenerator<string> {
  yield* linesOf(textOf(file, maxBytes));
}

// ------------------------------------------------------------ Claude Code

/** Claude Code's projects folder on this PC (the first workspace's: the one a terminal uses). */
export const claudeProjects = (claudeDir = path.join(os.homedir(), ".claude")) => path.join(claudeDir, "projects");

/** The folder a transcript was had in: its first entry that says so. */
async function cwdOf(file: string): Promise<string | null> {
  try {
    for await (const line of headLines(file, 256 * 1024)) {
      const m = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(line);
      if (m) return JSON.parse(`"${m[1]}"`);
    }
  } catch {}
  return null;
}

interface ClaudeChat {
  file: string;
  project: string;
  folder: string;
  at: number;
}

/** The same folder, however it's written. */
export const sameFolder = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

export async function claudeChats(projects: string): Promise<ClaudeChat[]> {
  const out: ClaudeChat[] = [];
  let dirs: fs.Dirent[] = [];
  try {
    dirs = await fsp.readdir(projects, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const dir = path.join(projects, d.name);
    let folder: string | null = null;
    try {
      for (const f of await fsp.readdir(dir, { withFileTypes: true })) {
        if (!f.isFile() || !/^[0-9a-f-]{36}\.jsonl$/i.test(f.name)) continue;
        const file = path.join(dir, f.name);
        const st = await fsp.stat(file).catch(() => null);
        if (!st || !st.size) continue;
        folder ??= (await cwdOf(file)) ?? d.name;
        out.push({ file, project: d.name, folder, at: st.birthtimeMs || st.mtimeMs });
      }
    } catch {
      // A folder that can't be read (gone meanwhile, no access): the others still count.
    }
  }
  return out;
}

// ------------------------------------------------------------ Codex

/** Codex's sessions folder on this PC (the first workspace's). */
export const codexSessions = (codexHome = path.join(os.homedir(), ".codex")) => path.join(codexHome, "sessions");

interface CodexChat {
  file: string;
  id: string;
  folder: string;
  at: string;
  /** The name Codex shows for it, when it has one. */
  title?: string;
}

/** What Codex's own list says about one of its chats (its state database). */
interface CodexThread {
  file: string | null;
  title: string;
  archived: boolean;
  helper: boolean;
  originator: string;
  typed: boolean;
}

/**
 * A title fit to show: Codex's markers (<realtime_delegation>, <input>) and spacing taken out, and
 * none when what's left is only the start of a message Codex wrote itself.
 */
export function cleanTitle(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const t = raw.replace(/<\/?[a-z_][a-z0-9_-]*>/gi, " ").replace(/\s+/g, " ").trim();
  if (!t || /^# (Files mentioned by the user|AGENTS\.md)/i.test(t)) return "";
  return t.length > 120 ? `${t.slice(0, 119).trimEnd()}…` : t;
}

/** Codex's own list of chats (the newest state_N.sqlite next to its sessions), by id; empty when there's none. */
function codexThreads(codexHome: string): Map<string, CodexThread> {
  const out = new Map<string, CodexThread>();
  let names: string[] = [];
  try {
    names = fs.readdirSync(codexHome).filter((n) => /^state_\d+\.sqlite$/.test(n));
  } catch {
    return out;
  }
  const newest = names.sort((a, b) => Number(b.match(/\d+/)![0]) - Number(a.match(/\d+/)![0]))[0];
  if (!newest) return out;
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(path.join(codexHome, newest), { readOnly: true, timeout: 2000 });
    for (const r of db.prepare("SELECT * FROM threads").all() as Record<string, unknown>[]) {
      if (typeof r.id !== "string") continue;
      const source = `${r.thread_source ?? ""} ${typeof r.source === "string" ? r.source : ""}`;
      const file = typeof r.rollout_path === "string" ? r.rollout_path : "";
      out.set(r.id.toLowerCase(), {
        // Only a Codex session file on this PC (never a network path, never another kind of file).
        file: path.isAbsolute(file) && !/^[\\/]{2}/.test(file) && ROLLOUT.test(path.basename(file)) ? file : null,
        title: cleanTitle(r.name) || cleanTitle(r.title),
        archived: !!r.archived,
        helper: /subagent|guardian/i.test(source),
        originator: typeof r.originator === "string" ? r.originator : "",
        typed: !!r.has_user_event,
      });
    }
  } catch (e) {
    log("app", `import: Codex's chat list couldn't be read (${(e as Error).message}); its session files are used`);
  } finally {
    try {
      db?.close();
    } catch {}
  }
  return out;
}

/** The names you or Codex gave chats (session_index.jsonl), by id: the latest for each. */
function codexNames(codexHome: string): Map<string, string> {
  const out = new Map<string, string>();
  let text = "";
  try {
    text = fs.readFileSync(path.join(codexHome, "session_index.jsonl"), "utf8");
  } catch {
    return out;
  }
  const when = new Map<string, string>();
  for (const l of text.split(/\r?\n/)) {
    try {
      const j = JSON.parse(l) as { id?: unknown; thread_name?: unknown; updated_at?: unknown };
      const name = cleanTitle(j.thread_name);
      if (typeof j.id !== "string" || !name) continue;
      const id = j.id.toLowerCase();
      const at = typeof j.updated_at === "string" ? j.updated_at : "";
      if (at < (when.get(id) ?? "")) continue;
      when.set(id, at);
      out.set(id, name);
    } catch {}
  }
  return out;
}

async function rollouts(root: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (d: string, depth: number) => {
    if (depth > 4) return;
    let entries: fs.Dirent[] = [];
    try {
      entries = await fsp.readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) await walk(p, depth + 1);
      else if (e.isFile() && ROLLOUT.test(e.name)) out.push(p);
    }
  };
  await walk(root, 0);
  return out.sort();
}

/**
 * A user message Codex adds itself (its environment, the project's instructions, notes about
 * its helpers), not one you typed. Only the ones Codex writes: a message of yours that happens
 * to start with a tag (pasted HTML, say) stays.
 */
const INJECTED = /^\s*(<(environment_context|user_instructions|developer_instructions|task-notification|subagent_notification|turn_aborted|permissions[a-z_ ]*|collaboration_mode|user_shell_command)[\s>]|# AGENTS\.md instructions)/i;

function userText(content: unknown): string {
  if (!Array.isArray(content)) return "";
  // Images come as items of their own (and as an <image> marker in text): only what was typed counts.
  const parts = content.filter((c) => c && (c.type === "input_text" || c.type === "text") && typeof c.text === "string" && !/^\s*<\/?image\b/i.test(c.text)).map((c) => c.text as string);
  const text = parts.join("\n").trim();
  return text && !INJECTED.test(text) ? text : "";
}

/** What you typed in one of your messages, found in its line however long (a pasted picture shares it). */
const TYPED = /"type"\s*:\s*"input_text"\s*,\s*"text"\s*:\s*"((?:[^"\\]|\\.)*)"|"text"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,\s*"type"\s*:\s*"input_text"/g;

/** What a session's reading found (by path, with its size and time changed), so a big one is read once. */
const typedSeen = new Map<string, { stamp: string; typed: boolean }>();

/**
 * Whether you typed anything anywhere in a session (its start may be all pasted pictures): read a
 * line at a time, looking only at lines of your messages, and only at the text in them (a picture
 * on the same line is never decoded).
 */
async function typedAnywhere(file: string, st: fs.Stats): Promise<boolean> {
  const stamp = `${st.size}:${st.mtimeMs}`;
  const known = typedSeen.get(file);
  if (known?.stamp === stamp) return known.typed;
  for await (const line of linesOf(textOf(file))) {
    if (!line.includes('"role":"user"') || !line.includes('"type":"response_item"')) continue;
    for (const m of line.matchAll(TYPED)) {
      let text = "";
      try {
        text = JSON.parse(`"${m[1] ?? m[2]}"`) as string;
      } catch {
        continue;
      }
      if (userText([{ type: "input_text", text }])) {
        typedSeen.set(file, { stamp, typed: true });
        return true;
      }
    }
  }
  typedSeen.set(file, { stamp, typed: false });
  return false;
}

/**
 * Codex sessions you had: not the app's own (it already has those as chats: it starts Codex as
 * "conversations"), not Codex's own helpers (subagents, reviews), and with a message you typed.
 * The start of each file is read, and the rest only when nothing typed shows there.
 */
export async function codexChats(root: string): Promise<CodexChat[]> {
  const out: CodexChat[] = [];
  // Codex's own list (what its sidebar shows: names, archived, helpers) where there is one, and the
  // names in its index; the session files are what's read.
  const home = path.dirname(root);
  const threads = codexThreads(home);
  const names = codexNames(home);
  const files = await rollouts(root);
  // The same file can be named two ways on Windows (C:\Users\CODING~1 and its long name): compared as it really is.
  const real = (f: string) => {
    try {
      return fs.realpathSync.native(f).toLowerCase();
    } catch {
      return path.resolve(f).toLowerCase();
    }
  };
  const seen = new Set(files.map(real));
  // A chat Codex lists whose file is kept somewhere else is read from there.
  // (Its list can still name the file as it was before it was compressed.)
  for (const t of threads.values()) {
    const at = t.file && [t.file, `${t.file}.zst`].find((f) => fs.existsSync(f));
    if (at && !seen.has(real(at))) files.push(at);
  }
  // And a chat counts once, however its file was found.
  const counted = new Set<string>();
  for (const file of files) {
    try {
      const st = await fsp.stat(file);
      if (!st.size) continue;
      let meta: Record<string, unknown> | null = null;
      let typed = false;
      for await (const line of headLines(file)) {
        if (!line.trim()) continue;
        let j: { type?: string; payload?: Record<string, unknown> };
        try {
          j = JSON.parse(line);
        } catch {
          continue;
        }
        if (!meta) {
          if (j.type !== "session_meta") break;
          meta = j.payload ?? {};
          continue;
        }
        if (j.type === "response_item" && j.payload?.type === "message" && j.payload.role === "user" && userText(j.payload.content)) {
          typed = true;
          break;
        }
      }
      if (!meta || typeof meta.id !== "string" || !/^[0-9a-f-]{36}$/i.test(meta.id)) continue;
      if (meta.originator === "conversations") continue;
      if (meta.thread_source === "subagent" || meta.thread_source === "guardian_review") continue;
      const id = meta.id.toLowerCase();
      if (counted.has(id)) continue;
      counted.add(id);
      const listed = threads.get(id);
      // Archived in Codex, or one of its helpers there: not a chat you'd look for.
      if (listed && (listed.archived || listed.helper || listed.originator === "conversations")) continue;
      // Something typed in it: at its start, as Codex's list says, or further on (after pasted pictures).
      if (!typed && !listed?.typed && !(await typedAnywhere(file, st))) continue;
      const title = names.get(id) || listed?.title || undefined;
      out.push({ file, id, folder: typeof meta.cwd === "string" ? meta.cwd : os.homedir(), at: typeof meta.timestamp === "string" ? meta.timestamp : new Date(0).toISOString(), ...(title ? { title } : {}) });
    } catch {}
  }
  return out;
}

const outputText = (content: unknown) => (Array.isArray(content) ? content.filter((c) => c && typeof c.text === "string").map((c) => c.text as string).join("\n").trim() : "");

function parseArgs(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "string") return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" ? v : { input: raw };
  } catch {
    return { input: raw };
  }
}

const SHELL_TOOLS = new Set(["shell", "exec_command", "shell_command", "local_shell", "container.exec"]);
const commandOf = (input: Record<string, unknown>) => (Array.isArray(input.command) ? (input.command as unknown[]).map(String).join(" ") : String(input.command ?? input.cmd ?? input.input ?? ""));

/** A tool's output, and whether it failed (a non-zero exit code, where Codex says). */
function resultOf(output: unknown): { text: string; isError: boolean } {
  const raw = typeof output === "string" ? output : outputText(output);
  try {
    const j = JSON.parse(raw) as { output?: unknown; metadata?: { exit_code?: unknown } };
    if (j && typeof j === "object" && "output" in j) return { text: String(j.output ?? ""), isError: typeof j.metadata?.exit_code === "number" && j.metadata.exit_code !== 0 };
  } catch {}
  // Newer Codex says it in the text ("Process exited with code 1", "Exit code: 1").
  const code = /(?:exited with code|^Exit code:)\s*(-?\d+)/im.exec(raw.slice(0, 2000));
  return { text: raw, isError: !!code && Number(code[1]) !== 0 };
}

/**
 * One Codex session as Claude Code transcript entries: your messages, its replies, and each
 * step it took (the step where it was taken, its outcome where it came back), at their own times.
 */
export async function* codexEntries(file: string, sessionId: string, version: string): AsyncGenerator<Entry> {
  let cwd = os.homedir();
  let model = "codex";
  let n = 0;
  for await (const line of headLines(file)) {
    if (++n > 50) break;
    try {
      const j = JSON.parse(line);
      if (j.type === "session_meta" && typeof j.payload?.cwd === "string") cwd = j.payload.cwd;
      if (j.type === "turn_context" && typeof j.payload?.model === "string") {
        model = j.payload.model;
        break;
      }
    } catch {}
  }
  const w = new EntryWriter({ sessionId, cwd, threadId: sessionId, model, version }, null);
  const open = new Map<string, string>();
  // A step with no outcome (the turn was stopped, or the session ended): said so before anything
  // else is written, so every step is followed by its outcome as Claude expects.
  const settle = () => {
    const stopped = [...open.values()].map((id) => w.toolResult(id, "(no output: the step was stopped)", true));
    open.clear();
    return stopped;
  };
  // Read a line at a time: a long session never sits in memory whole.
  for await (const line of linesOf(textOf(file))) {
    if (!line.trim()) continue;
    let j: { type?: string; timestamp?: string; payload?: Record<string, unknown> };
    try {
      j = JSON.parse(line);
    } catch {
      continue;
    }
    const p = j.payload ?? {};
    w.at(typeof j.timestamp === "string" ? j.timestamp : null);
    if (j.type === "turn_context" && typeof p.model === "string" && p.model !== model) {
      model = p.model;
      w.setModel(model);
    }
    if (j.type !== "response_item") continue;
    if (p.type === "message" && p.role === "user") {
      const t = userText(p.content);
      if (t) {
        yield* settle();
        yield w.user(t);
      }
    } else if (p.type === "message" && p.role === "assistant") {
      const t = outputText(p.content);
      if (t) yield w.assistantText(t);
    } else if ((p.type === "function_call" || p.type === "custom_tool_call" || p.type === "local_shell_call") && typeof p.call_id === "string") {
      const name = p.type === "local_shell_call" ? "shell" : typeof p.name === "string" ? p.name : "tool";
      const input = p.type === "function_call" ? parseArgs(p.arguments) : p.type === "local_shell_call" ? ((p.action as Record<string, unknown>) ?? {}) : { input: String(p.input ?? "") };
      const use = SHELL_TOOLS.has(name) ? w.toolUse("Bash", { command: commandOf(input) }) : w.toolUse(name, input);
      yield use.entry;
      open.set(p.call_id, use.id);
    } else if ((p.type === "function_call_output" || p.type === "custom_tool_call_output" || p.type === "local_shell_call_output") && typeof p.call_id === "string") {
      const id = open.get(p.call_id);
      if (!id) continue;
      open.delete(p.call_id);
      const r = resultOf(p.output);
      yield w.toolResult(id, r.text, r.isError);
    }
  }
  yield* settle();
}

/** One Codex session as Claude Code transcript entries, all at once (the import writes them as they come instead). */
export async function convertCodexSession(file: string, sessionId: string, version: string): Promise<Entry[]> {
  const out: Entry[] = [];
  for await (const e of codexEntries(file, sessionId, version)) out.push(e);
  return out;
}

// ------------------------------------------------------------ the plan and the import

const summary = (items: { folder: string; at: string | number }[]): ChatSource | null => {
  if (!items.length) return null;
  const by = new Map<string, number>();
  for (const i of items) by.set(i.folder, (by.get(i.folder) ?? 0) + 1);
  const since = items.map((i) => new Date(i.at).getTime()).filter(Number.isFinite).sort((a, b) => a - b)[0];
  return { chats: items.length, projects: [...by].map(([folder, chats]) => ({ folder, chats })).sort((a, b) => b.chats - a.chats), since: since ? new Date(since).toISOString() : null };
};

/** What this PC has to bring over (null for a source with nothing). `only`: just these Claude Code chats. */
export async function importPlan(from: From = {}, only?: Set<string>, except: Except = new Set()): Promise<ImportPlan> {
  const [claude, codex] = await Promise.all([only && !only.size ? [] : claudeChats(from.claudeProjects ?? claudeProjects()), codexChats(from.codexSessions ?? codexSessions())]);
  const may = await allowedClaudeChats(claude, except);
  const plan: ImportPlan = { claude: summary(only ? may.filter((c) => only.has(idOf(c))) : may), codex: summary(except ? codex.filter((c) => !except.has(c.id)) : []) };
  if (from.preview && except) {
    const exclude = new Set(except);
    if (from.destination) {
      const target = claudeProjects(from.destination);
      // Only names are needed to recognise earlier imports. Avoid opening every
      // transcript again, particularly in the main workspace.
      const dirs = await fsp.readdir(target, { withFileTypes: true }).catch(() => []);
      for (const dir of dirs) {
        if (!dir.isDirectory()) continue;
        const files = await fsp.readdir(path.join(target, dir.name)).catch(() => []);
        for (const name of files) if (/^[0-9a-f-]{36}\.jsonl$/i.test(name)) exclude.add(name.slice(0, -6).toLowerCase());
      }
    }
    const result = await previewOther(from.preview, exclude);
    plan.issues = result.issues;
    plan.others = {};
    const rows = [...result.chats.values()];
    for (const source of new Set(rows.map((c) => c.source))) plan.others[source] = summary(rows.filter((c) => c.source === source))!;
  }
  return plan;
}

/** Chats kept private where they are (ids in lower case), which never go to another workspace. null: the list can't be read, so none may. */
type Except = ReadonlySet<string> | null;
const idOf = (c: ClaudeChat) => path.basename(c.file, ".jsonl").toLowerCase();

/** The chats that may come along: not the private ones, nor what was branched from them. */
export async function allowedClaudeChats(chats: ClaudeChat[], except: Except): Promise<ClaudeChat[]> {
  if (!except) return [];
  if (!except.size) return chats;
  const from = new Map<string, string[]>();
  const secret = new Set(except);
  for (const c of chats) {
    const id = idOf(c);
    if (secret.has(id)) continue;
    try {
      from.set(id, [...(from.get(id) ?? []), ...await forkSources(c.file)]);
    } catch {
      secret.add(id);
    }
  }
  // (A branch of a branch too.)
  for (let more = true; more; ) {
    more = false;
    for (const [id, sources] of from) if (!secret.has(id) && sources.some((s) => secret.has(s))) more = !!secret.add(id);
  }
  return chats.filter((c) => !secret.has(idOf(c)));
}

/** The chats a transcript's lines say they came from; one that can't be read says nothing, and isn't copied either. */
async function forkSources(file: string): Promise<string[]> {
  const out = new Set<string>();
  try {
    for await (const line of linesOf(textOf(file))) {
      if (!line.includes('"forkedFrom"')) continue;
      const id = JSON.parse(line)?.forkedFrom?.sessionId;
      if (typeof id === "string") out.add(id.toLowerCase());
    }
  } catch {
    // A broken fork reference cannot be proved safe to copy.
    throw new Error("Unreadable chat ancestry");
  }
  return [...out];
}

const projectDir = (projects: string, folder: string) => {
  const enc = encodeCwd(folder);
  return path.join(projects, enc.length > 200 ? enc.slice(0, 200) : enc);
};

const exists = (e: unknown) => (e as NodeJS.ErrnoException).code === "EEXIST";

/** A chat's own folder (its subagents' transcripts, saved tool outputs): files only, links never followed. */
async function copyFolder(from: string, to: string) {
  const entries = await fsp.readdir(from, { withFileTypes: true }).catch(() => [] as fs.Dirent[]);
  await fsp.mkdir(to, { recursive: true });
  for (const e of entries) {
    const a = path.join(from, e.name);
    const b = path.join(to, e.name);
    if (e.isDirectory()) await copyFolder(a, b);
    else if (e.isFile()) await fsp.copyFile(a, b, fs.constants.COPYFILE_EXCL).catch((err) => {
      if (!exists(err)) log("app", `import left out ${e.name}: ${(err as Error).message}`);
    });
  }
}

/**
 * Converts a chat straight to its transcript file, a line at a time (memory stays small at
 * any size): written under a name of its own first, then put in place, never over a file already
 * there. False when there was nothing you typed in it. Nothing is ever left behind.
 */
async function writeTranscript(c: { id: string; title?: string }, dest: string, entries: AsyncIterable<Entry> | Iterable<Entry>): Promise<boolean> {
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.${randomUUID()}.tmp`;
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
    // In place in one step; one already there (made meanwhile) stays as it is. A drive without
    // hard links (FAT, some network folders) gets a copy instead, still never over a file.
    try {
      await fsp.link(tmp, dest);
    } catch (e) {
      if (exists(e)) throw e;
      try {
        await fsp.copyFile(tmp, dest, fs.constants.COPYFILE_EXCL);
      } catch (err) {
        // A copy cut short (a full disk): no half a chat left to pass for the whole one next time.
        if (!exists(err)) await fsp.rm(dest, { force: true }).catch(() => {});
        throw err;
      }
    }
    return true;
  } finally {
    // (A temp file antivirus holds a moment is tried again; failing that, it's only noted.)
    await fsp.rm(tmp, { force: true, maxRetries: 3 }).catch((e) => log("app", `import: ${path.basename(tmp)} left behind: ${(e as Error).message}`));
  }
}

/** The name a chat shows (the kind Claude Code writes for a title it made; a rename of yours still wins). */
const titleEntry = (sessionId: string, title: string) => ({ type: "ai-title", aiTitle: title, sessionId });

/** Adds a chat's name to a transcript brought over earlier, unless it has a title already. */
async function nameIfUnnamed(file: string, sessionId: string, title: string) {
  const fh = await fsp.open(file, "r");
  let ends = "";
  let last = "\n";
  try {
    const { size } = await fh.stat();
    const take = async (at: number, n: number) => {
      const b = Buffer.alloc(Math.max(0, Math.min(n, size - at)));
      await fh.read(b, 0, b.length, at);
      return b.toString("utf8");
    };
    const tail = await take(Math.max(0, size - 256 * 1024), 256 * 1024);
    ends = (await take(0, 256 * 1024)) + tail;
    last = tail.slice(-1);
  } finally {
    await fh.close();
  }
  if (/"type":"(ai-title|custom-title)"/.test(ends)) return;
  await fsp.appendFile(file, (last === "\n" ? "" : "\n") + JSON.stringify(titleEntry(sessionId, title)) + "\n");
}

/**
 * Brings the chosen chats into a workspace's Claude Code folder (`toClaudeDir`). Only the
 * projects in `folders` (all when null). Chats already there are left as they are.
 */
export async function importChats(opts: ImportSelection & { toClaudeDir: string; version: string; from?: From; except?: Except; added?: Set<string>; syncHome?: string; onlyCodex?: Set<string>; /** The ids about to be new here, before any of them is. */ beforeCopy?: (ids: string[]) => Promise<void> }): Promise<ImportCounts> {
  const target = path.join(opts.toClaudeDir, "projects");
  const want = (folder: string) => !opts.folders || opts.folders.some((f) => sameFolder(f, folder));
  const done: ImportCounts = { claude: 0, codex: 0, skipped: 0 };
  // One chat that can't be read (a file another program holds, say) is left out; the rest come over.
  const skip = (file: string, e: unknown) => {
    done.skipped++;
    log("app", `import left out ${path.basename(file)}: ${(e as Error).message}`);
  };
  const source = opts.from?.claudeProjects ?? claudeProjects();
  const except = opts.except === undefined ? new Set<string>() : opts.except;
  if (!except) throw new Error("The list of private chats can't be read on this PC, so no chats were brought over.");
  if (opts.claude && path.resolve(source).toLowerCase() !== path.resolve(target).toLowerCase()) {
    const chosen = (await allowedClaudeChats(await claudeChats(source), except)).filter((c) => want(c.folder));
    // Record the provenance before any copy is visible to the index.
    const fresh = chosen.filter((c) => !fs.existsSync(path.join(target, c.project, path.basename(c.file)))).map(idOf);
    if (opts.syncHome) rememberClaudeImports(opts.syncHome, fresh);
    if (fresh.length) await opts.beforeCopy?.(fresh);
    for (const c of chosen) {
      const dest = path.join(target, c.project, path.basename(c.file));
      try {
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        await fsp.copyFile(c.file, dest, fs.constants.COPYFILE_EXCL);
      } catch (e) {
        if (!exists(e)) skip(c.file, e);
        continue;
      }
      // Its own folder (subagents, saved outputs): a file in it that can't be read is only logged.
      const extra = c.file.replace(/\.jsonl$/, "");
      const st = await fsp.lstat(extra).catch(() => null);
      if (st?.isDirectory()) await copyFolder(extra, dest.replace(/\.jsonl$/, "")).catch((e) => log("app", `import: part of ${path.basename(extra)} left out: ${(e as Error).message}`));
      opts.added?.add(idOf(c));
      done.claude++;
    }
  }
  if (opts.codex) {
    const chosen = (await codexChats(opts.from?.codexSessions ?? codexSessions())).filter((c) => want(c.folder) && !except.has(c.id) && (!opts.onlyCodex || opts.onlyCodex.has(c.id)));
    const fresh = chosen.filter((c) => !fs.existsSync(path.join(projectDir(target, c.folder), `${c.id}.jsonl`))).map((c) => c.id);
    if (fresh.length) await opts.beforeCopy?.(fresh);
    for (const c of chosen) {
      const dest = path.join(projectDir(target, c.folder), `${c.id}.jsonl`);
      // Brought over before (with the start of its first message as its title): its Codex name is added.
      if (await fsp.access(dest).then(() => true, () => false)) {
        if (c.title) await nameIfUnnamed(dest, c.id, c.title).catch((e) => log("app", `import: ${path.basename(dest)} kept its title: ${(e as Error).message}`));
        continue;
      }
      try {
        if (!(await writeTranscript(c, dest, codexEntries(c.file, c.id, opts.version)))) continue;
      } catch (e) {
        if (!exists(e)) skip(c.file, e);
        continue;
      }
      opts.added?.add(c.id);
      done.codex++;
    }
  }
  const preview = opts.from?.preview;
  const others = new Set(opts.others);
  if (preview && others.size) {
    const chosen = new Map([...preview.chats].filter(([, c]) => others.has(c.source) && want(c.folder)));
    const fresh = [...chosen].filter(([id, c]) => !fs.existsSync(path.join(projectDir(target, c.folder), `${id}.jsonl`))).map(([id]) => id);
    if (fresh.length) await opts.beforeCopy?.(fresh);
    const result = await runImportJob({ roots: preview.roots, exclude: except, write: { target, version: opts.version, chosen } }, preview.workerFile);
    for (const id of result.added) opts.added?.add(id);
    done.other = result.added.length;
    done.skipped += result.skipped;
    if (result.writeFailures) done.writeFailures = result.writeFailures;
  }
  return done;
}

export async function previewOther(preview: Preview, exclude: ReadonlySet<string>) {
  const result = await runImportJob({ roots: preview.roots, exclude }, preview.workerFile);
  preview.chats = result.chats;
  return result;
}

// Converted transcripts keep their provenance until a new turn is written.
// Claude transcripts must stay byte-for-byte intact, including when selected
// in place on first run. Keep just their IDs locally, outside the sync repo.
function importedClaude(file: string): string[] | null {
  // (Written twice, like the list of chats left out: a damaged one has a second copy beside it.)
  const copies = [file, file + ".bak"].filter((f) => fs.existsSync(f));
  for (const f of copies) {
    try {
      const { ids } = JSON.parse(fs.readFileSync(f, "utf8"));
      if (Array.isArray(ids) && ids.every((id) => typeof id === "string" && /^[a-f0-9-]{36}$/i.test(id))) return ids;
    } catch {}
  }
  return copies.length ? null : [];
}
/** The Claude Code chats copied into this workspace from another (null: the list can't be read). */
export const claudeImportIds = (syncHome: string) => importedClaude(path.join(syncHome, "chat-imports.json"));

export function rememberClaudeImports(syncHome: string, ids: string[]) {
  if (!ids.length) return;
  const file = path.join(syncHome, "chat-imports.json");
  const previous = importedClaude(file);
  if (!previous) throw new Error("The list of imported chats could not be read. No Claude chats were added.");
  writeLeftOut(file, [...previous, ...ids]);
}

// More imported history must never displace the normal working folder of a
// project. A folder learned only from imports is useful for grouping chats,
// but isn't a source for file sync, even when the project exists on another PC.
export function rankedChatFolders(db: DatabaseSync, syncHome: string) {
  const ids = importedClaude(path.join(syncHome, "chat-imports.json"));
  return db.prepare(`WITH chats AS (
    SELECT c.project_id AS p, c.cwd, c.local_path, c.last_at, coalesce(e.private,0) OR coalesce(e.deleted,0) AS hidden,
      (? OR c.chat_import OR lower(c.id) IN (SELECT value FROM json_each(?))) AS imported
    FROM conversations c LEFT JOIN edits e ON c.id=e.conversation_id
    WHERE c.item_count >= 0
  ), byProject AS (
    SELECT *, max(imported) OVER (PARTITION BY p) AS hasImport, max(NOT imported AND NOT hidden) OVER (PARTITION BY p) AS hasOwn FROM chats
  )
  -- (A folder of chats of your own, in a project that has one in sight, stays as it was: only the private ones may be in it.)
  SELECT p, cwd, max(hasImport) AND NOT (max(NOT imported AND NOT hidden) OR (max(hasOwn) AND max(NOT imported))) AS chatOnly
  FROM byProject WHERE local_path IS NOT NULL AND cwd IS NOT NULL GROUP BY p, cwd
  ORDER BY sum(NOT imported) DESC, max(CASE WHEN NOT imported THEN last_at END) DESC,
    count(*) DESC, max(last_at) DESC`).all(Number(!ids), JSON.stringify(ids ?? [])) as
    { p: string; cwd: string; chatOnly: number }[];
}

function* externalEntries(chat: Chat, version: string): Generator<Entry> {
  const fallback = importLabels[chat.source];
  const writer = new EntryWriter({ sessionId: chat.id, cwd: chat.folder, model: fallback, threadId: "", version }, null);
  let at = chat.at;
  for (const m of chat.messages) {
    at = m.time || at;
    writer.at(at);
    writer.setModel(m.model || fallback);
    const entry = m.role === "user" ? writer.user(m.text) : writer.assistantText(m.text);
    // No live Codex thread is linked to a migrated reply.
    delete entry.codex;
    yield { ...entry, importedFrom: chat.source };
  }
}

export async function runImportJob(job: ImportJob, workerFile?: string) {
  if (workerFile) return runInWorker(workerFile, job);
  const write = job.write;
  if (write?.chosen.size) {
    // The configured Claude directory may itself be a dotfiles link. Only
    // trust that root. A linked projects or project subfolder stays blocked.
    const root = path.dirname(write.target);
    await fsp.mkdir(root, { recursive: true });
    write.target = path.join(await fsp.realpath(root), "projects");
  }
  return scan(job, async (chat) => {
    if (!write) return false;
    const dest = path.join(projectDir(write.target, chat.folder), chat.id + ".jsonl");
    try {
      await localPath(path.dirname(dest));
      return await writeTranscript({ id: chat.id, title: cleanTitle(chat.title) }, dest, externalEntries(chat, write.version));
    } catch (e) {
      if (exists(e)) return false;
      throw e;
    }
  });
}
