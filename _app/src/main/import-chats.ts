// Bringing a PC's earlier chats into a workspace (Figma W2, the Add a workspace sheet):
// - Claude Code's: copied from this PC's Claude Code folder (~/.claude) into the workspace's own,
//   as they are (they're Claude Code transcripts already).
// - Codex's: each session Codex kept (~/.codex/sessions) written out as a Claude Code transcript,
//   the way the app writes the Codex chats it runs itself, so it shows as a chat, keeps its model,
//   and can be carried on with Claude or Codex.
// Then the workspace's sync uploads them. The originals are never changed, and nothing already
// in the workspace is overwritten. All of it is asynchronous file work, a file at a time, so the
// app stays responsive however many sessions there are.

import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { EntryWriter, type Entry } from "./codex/history";
import { encodeCwd } from "./resume-folder";
import { log } from "./log";

export interface ChatSource {
  /** Chats that would come over (sessions with something said in them). */
  chats: number;
  /** Their projects (folders), with how many chats each, most first. */
  projects: { folder: string; chats: number }[];
  /** The oldest one (ISO), or null with none. */
  since: string | null;
}

export interface ImportPlan {
  claude: ChatSource | null;
  codex: ChatSource | null;
}

/** Larger sessions are left out (a Codex one is read whole to be written out). */
const MAX_CLAUDE_FILE = 200 * 1024 * 1024;
const MAX_CODEX_FILE = 50 * 1024 * 1024;

/** The first lines of a file, read as a stream (never the whole of a large one). */
async function* headLines(file: string, maxBytes = 4 * 1024 * 1024): AsyncGenerator<string> {
  const stream = fs.createReadStream(file, { encoding: "utf8", end: maxBytes - 1 });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of rl) yield line;
  } finally {
    rl.close();
    stream.destroy();
  }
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

async function claudeChats(projects: string): Promise<ClaudeChat[]> {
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
        if (!st || !st.size || st.size > MAX_CLAUDE_FILE) continue;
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
      else if (e.isFile() && /^rollout-.*\.jsonl$/.test(e.name)) out.push(p);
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

/**
 * Codex sessions you had: not the app's own (it already has those as chats: it starts Codex as
 * "conversations"), not Codex's own helpers (subagents, reviews), and with a message you typed.
 * Only the start of each file is read.
 */
async function codexChats(root: string): Promise<CodexChat[]> {
  const out: CodexChat[] = [];
  for (const file of await rollouts(root)) {
    try {
      const st = await fsp.stat(file);
      if (!st.size || st.size > MAX_CODEX_FILE) continue;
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
      if (!meta || !typed || typeof meta.id !== "string" || !/^[0-9a-f-]{36}$/i.test(meta.id)) continue;
      if (meta.originator === "conversations") continue;
      if (meta.thread_source === "subagent" || meta.thread_source === "guardian_review") continue;
      out.push({ file, id: meta.id.toLowerCase(), folder: typeof meta.cwd === "string" ? meta.cwd : os.homedir(), at: typeof meta.timestamp === "string" ? meta.timestamp : new Date(0).toISOString() });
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
export async function convertCodexSession(file: string, sessionId: string, version: string): Promise<Entry[]> {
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
  const out: Entry[] = [];
  const open = new Map<string, string>();
  // A step with no outcome (the turn was stopped, or the session ended): said so before anything
  // else is written, so every step is followed by its outcome as Claude expects.
  const settle = () => {
    for (const id of open.values()) out.push(w.toolResult(id, "(no output: the step was stopped)", true));
    open.clear();
  };
  // Read a line at a time: a long session never sits in memory whole.
  const lines = readline.createInterface({ input: fs.createReadStream(file, { encoding: "utf8" }), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.trim()) continue;
    let j: { type?: string; timestamp?: string; payload?: Record<string, unknown> };
    try {
      j = JSON.parse(line);
    } catch {
      continue;
    }
    const p = j.payload ?? {};
    w.at(typeof j.timestamp === "string" ? j.timestamp : null);
    if (j.type === "turn_context") settle();
    if (j.type === "turn_context" && typeof p.model === "string" && p.model !== model) {
      model = p.model;
      w.setModel(model);
    }
    if (j.type !== "response_item") continue;
    if (p.type === "message" && p.role === "user") {
      const t = userText(p.content);
      if (t) {
        settle();
        out.push(w.user(t));
      }
    } else if (p.type === "message" && p.role === "assistant") {
      const t = outputText(p.content);
      if (t) out.push(w.assistantText(t));
    } else if ((p.type === "function_call" || p.type === "custom_tool_call" || p.type === "local_shell_call") && typeof p.call_id === "string") {
      const name = p.type === "local_shell_call" ? "shell" : typeof p.name === "string" ? p.name : "tool";
      const input = p.type === "function_call" ? parseArgs(p.arguments) : p.type === "local_shell_call" ? ((p.action as Record<string, unknown>) ?? {}) : { input: String(p.input ?? "") };
      const use = SHELL_TOOLS.has(name) ? w.toolUse("Bash", { command: commandOf(input) }) : w.toolUse(name, input);
      out.push(use.entry);
      open.set(p.call_id, use.id);
    } else if ((p.type === "function_call_output" || p.type === "custom_tool_call_output" || p.type === "local_shell_call_output") && typeof p.call_id === "string") {
      const id = open.get(p.call_id);
      if (!id) continue;
      open.delete(p.call_id);
      const r = resultOf(p.output);
      out.push(w.toolResult(id, r.text, r.isError));
    }
  }
  settle();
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

/** What this PC has to bring over (null for a source with nothing). */
export async function importPlan(from: { claudeProjects?: string; codexSessions?: string } = {}): Promise<ImportPlan> {
  const [claude, codex] = await Promise.all([claudeChats(from.claudeProjects ?? claudeProjects()), codexChats(from.codexSessions ?? codexSessions())]);
  return { claude: summary(claude), codex: summary(codex) };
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
 * Brings the chosen chats into a workspace's Claude Code folder (`toClaudeDir`). Only the
 * projects in `folders` (all when null). Chats already there are left as they are.
 */
export async function importChats(opts: { toClaudeDir: string; claude: boolean; codex: boolean; folders: string[] | null; version: string; from?: { claudeProjects?: string; codexSessions?: string } }): Promise<{ claude: number; codex: number; skipped: number }> {
  const target = path.join(opts.toClaudeDir, "projects");
  const want = (folder: string) => !opts.folders || opts.folders.some((f) => path.resolve(f).toLowerCase() === path.resolve(folder).toLowerCase());
  const done = { claude: 0, codex: 0, skipped: 0 };
  // One chat that can't be read (a file another program holds, say) is left out; the rest come over.
  const skip = (file: string, e: unknown) => {
    done.skipped++;
    log("app", `import left out ${path.basename(file)}: ${(e as Error).message}`);
  };
  const source = opts.from?.claudeProjects ?? claudeProjects();
  if (opts.claude && path.resolve(source).toLowerCase() !== path.resolve(target).toLowerCase()) {
    for (const c of await claudeChats(source)) {
      if (!want(c.folder)) continue;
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
      done.claude++;
    }
  }
  if (opts.codex) {
    for (const c of await codexChats(opts.from?.codexSessions ?? codexSessions())) {
      if (!want(c.folder)) continue;
      const dest = path.join(projectDir(target, c.folder), `${c.id}.jsonl`);
      if (await fsp.access(dest).then(() => true, () => false)) continue;
      try {
        const entries = await convertCodexSession(c.file, c.id, opts.version);
        if (!entries.some((e) => e.type === "user")) continue;
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        await fsp.writeFile(dest, entries.map((e) => JSON.stringify(e)).join("\n") + "\n", { flag: "wx" });
      } catch (e) {
        if (!exists(e)) skip(c.file, e);
        continue;
      }
      done.codex++;
    }
  }
  return done;
}
