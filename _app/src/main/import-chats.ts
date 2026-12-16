// Bringing a PC's earlier chats into a workspace (Figma W2, the Add a workspace sheet):
// - Claude Code's: copied from this PC's Claude Code folder (~/.claude) into the workspace's own,
//   as they are (they're Claude Code transcripts already).
// - Codex's: each session Codex kept (~/.codex/sessions) written out as a Claude Code transcript,
//   the way the app writes the Codex chats it runs itself, so it shows as a chat, keeps its model,
//   and can be carried on with Claude or Codex.
// Then the workspace's sync uploads them. The originals are never changed.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EntryWriter, type Entry } from "./codex/history";
import { encodeCwd } from "./resume-folder";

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

const MAX_FILE = 200 * 1024 * 1024;

// ------------------------------------------------------------ Claude Code

/** Claude Code's projects folder on this PC (the first workspace's: the one a terminal uses). */
export const claudeProjects = (claudeDir = path.join(os.homedir(), ".claude")) => path.join(claudeDir, "projects");

/** The folder a transcript was had in: its first entry that says so. */
function cwdOf(file: string): string | null {
  try {
    const fd = fs.openSync(file, "r");
    try {
      const buf = Buffer.alloc(64 * 1024);
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      for (const line of buf.toString("utf8", 0, n).split("\n")) {
        const m = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(line);
        if (m) return JSON.parse(`"${m[1]}"`);
      }
    } finally {
      fs.closeSync(fd);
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

function claudeChats(projects: string): ClaudeChat[] {
  const out: ClaudeChat[] = [];
  let dirs: fs.Dirent[] = [];
  try {
    dirs = fs.readdirSync(projects, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const dir = path.join(projects, d.name);
    let folder: string | null = null;
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!f.isFile() || !/^[0-9a-f-]{36}\.jsonl$/i.test(f.name)) continue;
      const file = path.join(dir, f.name);
      const st = fs.statSync(file);
      if (!st.size || st.size > MAX_FILE) continue;
      folder ??= cwdOf(file) ?? d.name;
      out.push({ file, project: d.name, folder, at: st.birthtimeMs || st.mtimeMs });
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

function rollouts(root: string): string[] {
  const out: string[] = [];
  const walk = (d: string, depth: number) => {
    if (depth > 4) return;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (e.isFile() && /^rollout-.*\.jsonl$/.test(e.name)) out.push(p);
    }
  };
  walk(root, 0);
  return out.sort();
}

const firstLine = (file: string) => {
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(256 * 1024);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    return buf.toString("utf8", 0, n).split("\n")[0];
  } finally {
    fs.closeSync(fd);
  }
};

/** A user message Codex adds itself (its environment, AGENTS.md, task notes), not one you typed. */
const injected = (text: string) => /^\s*(<[a-z_-]+[\s>]|# AGENTS\.md)/i.test(text);

/**
 * Codex sessions you had: not the app's own (it already has those as chats), not Codex's own
 * helpers (subagents, reviews), and with at least one message you typed.
 */
function codexChats(root: string): CodexChat[] {
  const out: CodexChat[] = [];
  for (const file of rollouts(root)) {
    try {
      if (fs.statSync(file).size > MAX_FILE) continue;
      const meta = JSON.parse(firstLine(file)) as { type?: string; payload?: Record<string, unknown> };
      const p = meta.payload ?? {};
      if (meta.type !== "session_meta" || typeof p.id !== "string" || !/^[0-9a-f-]{36}$/i.test(p.id)) continue;
      if (p.originator === "conversations") continue;
      if (p.thread_source === "subagent" || p.thread_source === "guardian_review") continue;
      const text = fs.readFileSync(file, "utf8");
      if (!/"role":"user"/.test(text) || !hasTyped(text)) continue;
      out.push({ file, id: p.id.toLowerCase(), folder: typeof p.cwd === "string" ? p.cwd : os.homedir(), at: typeof p.timestamp === "string" ? p.timestamp : new Date(0).toISOString() });
    } catch {}
  }
  return out;
}

function hasTyped(text: string): boolean {
  for (const line of text.split("\n")) {
    if (!line.includes('"role":"user"')) continue;
    try {
      const j = JSON.parse(line);
      if (j.type === "response_item" && j.payload?.type === "message" && j.payload.role === "user" && userText(j.payload.content)) return true;
    } catch {}
  }
  return false;
}

function userText(content: unknown): string {
  if (!Array.isArray(content)) return "";
  const text = content.filter((c) => c && (c.type === "input_text" || c.type === "text") && typeof c.text === "string").map((c) => c.text as string).join("\n").trim();
  return text && !injected(text) ? text : "";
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

/** One Codex session as Claude Code transcript entries: your messages, its replies, and each step it took. */
export function convertCodexSession(file: string, sessionId: string, version: string): Entry[] {
  let cwd = os.homedir();
  let model = "codex";
  const lines = fs.readFileSync(file, "utf8").split("\n");
  for (const line of lines.slice(0, 50)) {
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
  const calls = new Map<string, { name: string; input: Record<string, unknown>; at: string }>();
  const flushCall = (id: string, result: string, at: string) => {
    const c = calls.get(id);
    if (!c) return;
    calls.delete(id);
    w.at(c.at);
    if (SHELL_TOOLS.has(c.name)) {
      const command = Array.isArray(c.input.command) ? (c.input.command as unknown[]).map(String).join(" ") : String(c.input.command ?? c.input.cmd ?? c.input.input ?? "");
      out.push(...w.step("Bash", { command }, result, false));
    } else out.push(...w.step(c.name, c.input, result, false));
    w.at(at);
  };
  for (const line of lines) {
    if (!line.trim()) continue;
    let j: { type?: string; timestamp?: string; payload?: Record<string, unknown> };
    try {
      j = JSON.parse(line);
    } catch {
      continue;
    }
    const p = j.payload ?? {};
    const at = typeof j.timestamp === "string" ? j.timestamp : null;
    w.at(at);
    if (j.type === "turn_context" && typeof p.model === "string" && p.model !== model) {
      model = p.model;
      w.setModel(model);
    }
    if (j.type !== "response_item") continue;
    if (p.type === "message" && p.role === "user") {
      const text = userText(p.content);
      if (text) out.push(w.user(text));
    } else if (p.type === "message" && p.role === "assistant") {
      const text = outputText(p.content);
      if (text) out.push(w.assistantText(text));
    } else if ((p.type === "function_call" || p.type === "custom_tool_call") && typeof p.call_id === "string") {
      calls.set(p.call_id, { name: typeof p.name === "string" ? p.name : "tool", input: p.type === "function_call" ? parseArgs(p.arguments) : { input: String(p.input ?? "") }, at: at ?? new Date().toISOString() });
    } else if ((p.type === "function_call_output" || p.type === "custom_tool_call_output") && typeof p.call_id === "string") {
      const result = typeof p.output === "string" ? p.output : outputText(p.output);
      flushCall(p.call_id, result, at ?? new Date().toISOString());
    }
  }
  for (const id of [...calls.keys()]) flushCall(id, "", new Date().toISOString());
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
export function importPlan(from: { claudeProjects?: string; codexSessions?: string } = {}): ImportPlan {
  return { claude: summary(claudeChats(from.claudeProjects ?? claudeProjects())), codex: summary(codexChats(from.codexSessions ?? codexSessions())) };
}

const projectDir = (projects: string, folder: string) => {
  const enc = encodeCwd(folder);
  return path.join(projects, enc.length > 200 ? enc.slice(0, 200) : enc);
};

/**
 * Brings the chosen chats into a workspace's Claude Code folder (`toClaudeDir`). Only the
 * projects in `folders` (all when null). Chats already there are left as they are.
 */
export function importChats(opts: { toClaudeDir: string; claude: boolean; codex: boolean; folders: string[] | null; version: string; from?: { claudeProjects?: string; codexSessions?: string } }): { claude: number; codex: number } {
  const target = path.join(opts.toClaudeDir, "projects");
  const want = (folder: string) => !opts.folders || opts.folders.some((f) => path.resolve(f).toLowerCase() === path.resolve(folder).toLowerCase());
  const done = { claude: 0, codex: 0 };
  const source = opts.from?.claudeProjects ?? claudeProjects();
  if (opts.claude && path.resolve(source).toLowerCase() !== path.resolve(target).toLowerCase()) {
    for (const c of claudeChats(source)) {
      if (!want(c.folder)) continue;
      const dest = path.join(target, c.project, path.basename(c.file));
      if (fs.existsSync(dest)) continue;
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(c.file, dest);
      // Its subagents' transcripts and saved tool outputs, when it has them.
      const extra = c.file.replace(/\.jsonl$/, "");
      if (fs.existsSync(extra) && fs.statSync(extra).isDirectory()) fs.cpSync(extra, dest.replace(/\.jsonl$/, ""), { recursive: true, force: false, errorOnExist: false });
      done.claude++;
    }
  }
  if (opts.codex) {
    for (const c of codexChats(opts.from?.codexSessions ?? codexSessions())) {
      if (!want(c.folder)) continue;
      const dest = path.join(projectDir(target, c.folder), `${c.id}.jsonl`);
      if (fs.existsSync(dest)) continue;
      const entries = convertCodexSession(c.file, c.id, opts.version);
      if (!entries.some((e) => e.type === "user")) continue;
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
      done.codex++;
    }
  }
  return done;
}
