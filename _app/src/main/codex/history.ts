// A chat keeps one record whichever company's model answers: Claude Code's transcript
// (the .jsonl file the app already indexes, syncs and shows). When an OpenAI model answers,
// its turns are written into that file in Claude Code's own shape, marked `codex`, so the
// chat list, search, sync, the phone and `claude --resume` all see one conversation, and
// Claude picks it back up with nothing to translate.
//
// This file does the two translations: the transcript as history for Codex (Responses API
// message items, injected into its thread), and Codex's items as transcript entries.

import fs from "node:fs";
import { randomUUID } from "node:crypto";

/** One line of Claude Code's transcript, loosely: only the parts used here. */
export interface Entry {
  type?: string;
  uuid?: string;
  parentUuid?: string | null;
  isSidechain?: boolean;
  isMeta?: boolean;
  sessionId?: string;
  message?: { role?: string; model?: string; content?: unknown };
  /** Written by the app for an OpenAI model's turn. */
  codex?: { threadId: string; model: string };
  [k: string]: unknown;
}

export function readEntries(file: string): Entry[] {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const out: Entry[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      // A line half-written by another program: skipped.
    }
  }
  return out;
}

/** The last entry of the conversation itself (not a side agent's): what a new entry follows. */
export function lastUuid(entries: Entry[]): string | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.uuid && !e.isSidechain && (e.type === "user" || e.type === "assistant" || e.type === "system")) return e.uuid;
  }
  return null;
}

// ------------------------------------------------------------ transcript → Codex

/** A tool's output in the history: enough to follow what happened, not whole files. */
const RESULT_MAX = 1500;
/** The most history handed over at once (about 100,000 tokens): the newest part when longer. */
export const HISTORY_MAX = 400_000;

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}\n[… ${s.length - n} more characters]` : s);

/** A tool_result's text. */
function resultText(c: unknown): string {
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map((b) => (b && typeof b === "object" && (b as { type?: string }).type === "text" ? String((b as { text?: unknown }).text ?? "") : "[image]")).join("\n");
  return "";
}

/** The app's own notes in a user message (linked chats): not part of the conversation. */
const isAppNote = (t: string) => t.startsWith("<referenced-chats>") || t.startsWith("<system-reminder>") || t.startsWith("<local-command") || t.startsWith("<command-");

export interface Turn {
  role: "user" | "assistant";
  text: string;
}

/**
 * The conversation as plain turns: your messages, and the model's replies with each step it
 * took written out ("[Ran Bash] npm test" and what came back). Tools of either company read
 * the same way, so nothing depends on the other side's tool names.
 */
export function toTurns(entries: Entry[]): Turn[] {
  const turns: Turn[] = [];
  const push = (role: Turn["role"], text: string) => {
    if (!text.trim()) return;
    const last = turns[turns.length - 1];
    if (last && last.role === role) last.text += `\n\n${text}`;
    else turns.push({ role, text });
  };
  for (const e of entries) {
    if (e.isSidechain || e.isMeta || (e.type !== "user" && e.type !== "assistant")) continue;
    const c = e.message?.content;
    if (e.type === "user") {
      if (typeof c === "string") {
        if (!isAppNote(c)) push("user", c);
        continue;
      }
      for (const b of (Array.isArray(c) ? c : []) as Record<string, unknown>[]) {
        if (b.type === "text" && typeof b.text === "string" && !isAppNote(b.text)) push("user", b.text);
        else if (b.type === "image") push("user", "[an image]");
        else if (b.type === "tool_result") push("assistant", `[Result${b.is_error ? ", failed" : ""}]\n${cut(resultText(b.content), RESULT_MAX)}`);
      }
    } else {
      for (const b of (Array.isArray(c) ? c : []) as Record<string, unknown>[]) {
        if (b.type === "text" && typeof b.text === "string") push("assistant", b.text);
        else if (b.type === "tool_use") push("assistant", `[Used ${String(b.name)}]\n${cut(JSON.stringify(b.input ?? {}), RESULT_MAX)}`);
      }
    }
  }
  return turns;
}

/** Turns as Responses API items for `thread/inject_items`, the newest HISTORY_MAX characters of them. */
export function toResponseItems(turns: Turn[], max = HISTORY_MAX): unknown[] {
  let total = 0;
  let from = turns.length;
  while (from > 0 && total + turns[from - 1].text.length <= max) total += turns[--from].text.length;
  let kept = turns.slice(from);
  // A newest turn longer than everything allowed still goes in: its end, the part nearest now.
  if (!kept.length && turns.length) {
    const last = turns[turns.length - 1];
    from = turns.length - 1;
    kept = [{ role: last.role, text: `[… its start left out to fit]
${last.text.slice(-max)}` }];
  }
  const items = kept.map((t) => ({ type: "message", role: t.role, content: [{ type: t.role === "user" ? "input_text" : "output_text", text: t.text }] }));
  if (from > 0) items.unshift({ type: "message", role: "user", content: [{ type: "input_text", text: `[Conversations app: the first ${from} turns of this chat are left out to fit; what follows is the rest of it.]` }] });
  return items;
}

/**
 * What to hand Codex before your next message: everything not yet in its thread. That is the
 * whole chat for a new thread, or, for one that has seen it up to `seenUuid`, only the turns
 * added since that weren't its own (Claude's, after a switch back and forth).
 */
export function historyFor(entries: Entry[], seenUuid: string | null, threadId: string | null = null): unknown[] {
  let from = 0;
  if (seenUuid) {
    const i = entries.findIndex((e) => e.uuid === seenUuid);
    if (i < 0) return toResponseItems(toTurns(entries));
    from = i + 1;
  }
  // This thread's own turns it has; anyone else's (Claude, or Codex on another PC) it hasn't.
  return toResponseItems(toTurns(entries.slice(from).filter((e) => !threadId || e.codex?.threadId !== threadId)));
}

// ------------------------------------------------------------ Codex → transcript

export interface EntryContext {
  sessionId: string;
  cwd: string;
  threadId: string;
  model: string;
  version: string;
}

/** Builds entries that follow on from one another, each pointing at the one before. */
export class EntryWriter {
  constructor(
    private ctx: EntryContext,
    private parent: string | null,
  ) {}

  get last() {
    return this.parent;
  }

  /** When the next entries happened (an imported chat keeps its own times); null: now. */
  private when: string | null = null;
  at(iso: string | null) {
    this.when = iso;
  }

  setModel(model: string) {
    this.ctx = { ...this.ctx, model };
  }

  private base(type: string) {
    const uuid = randomUUID();
    const e = {
      parentUuid: this.parent,
      isSidechain: false,
      type,
      uuid,
      timestamp: this.when ?? new Date().toISOString(),
      userType: "external",
      entrypoint: "conversations",
      cwd: this.ctx.cwd,
      sessionId: this.ctx.sessionId,
      version: this.ctx.version,
      codex: { threadId: this.ctx.threadId, model: this.ctx.model },
    };
    this.parent = uuid;
    return e;
  }

  /** Your message, with its images, as Claude Code records one. Not marked as Codex's: it is part of the chat whoever answers. */
  user(text: string, images: { mediaType: string; data: string }[] = []): Entry {
    const { codex: _, ...e } = this.base("user");
    const content = images.length ? [...images.map((a) => ({ type: "image", source: { type: "base64", media_type: a.mediaType, data: a.data } })), { type: "text", text }] : text;
    return { ...e, message: { role: "user", content }, promptSource: "typed", origin: { kind: "human" } };
  }

  assistantText(text: string): Entry {
    return { ...this.base("assistant"), message: this.message([{ type: "text", text }], "end_turn") };
  }

  /** A step and its outcome: a tool_use, then the tool_result that answers it. */
  step(name: string, input: Record<string, unknown>, result: string, isError: boolean, toolUseResult?: unknown): Entry[] {
    const id = `toolu_codex_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
    const use = { ...this.base("assistant"), message: this.message([{ type: "tool_use", id, name, input }], "tool_use") };
    const res = {
      ...this.base("user"),
      message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: cut(result, 20_000), ...(isError ? { is_error: true } : {}) }] },
      ...(toolUseResult ? { toolUseResult } : {}),
    };
    return [use, res];
  }

  /** A step on its own (an imported session: its outcome comes later, maybe after other steps). */
  toolUse(name: string, input: Record<string, unknown>): { entry: Entry; id: string } {
    const id = `toolu_codex_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
    return { id, entry: { ...this.base("assistant"), message: this.message([{ type: "tool_use", id, name, input }], "tool_use") } };
  }

  /** A step's outcome, for one written with toolUse. */
  toolResult(id: string, result: string, isError: boolean): Entry {
    return { ...this.base("user"), message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: cut(result, 20_000), ...(isError ? { is_error: true } : {}) }] } };
  }

  private message(content: unknown[], stop: string) {
    return { model: this.ctx.model, id: `msg_codex_${randomUUID().replace(/-/g, "")}`, type: "message", role: "assistant", content, stop_reason: stop, stop_sequence: null };
  }
}

/** Appends entries to the transcript in one write (a new file for a new chat). */
export function appendEntries(file: string, entries: Entry[]) {
  if (!entries.length) return;
  fs.appendFileSync(file, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
}

// ------------------------------------------------------------ Codex items → steps

/** A unified diff → the transcript's structuredPatch hunks, which the chat draws as a diff. */
export function patchFromDiff(diff: string): { lines: string[] }[] {
  const hunks: { lines: string[] }[] = [];
  let cur: { lines: string[] } | null = null;
  for (const line of diff.split("\n")) {
    if (line.startsWith("@@")) {
      cur = { lines: [] };
      hunks.push(cur);
    } else if (line.startsWith("---") || line.startsWith("+++") || line.startsWith("diff ") || line.startsWith("index ")) continue;
    else if (/^[+\- ]/.test(line)) {
      if (!cur) {
        cur = { lines: [] };
        hunks.push(cur);
      }
      cur.lines.push(line);
    }
  }
  return hunks;
}

export interface CodexFileChange {
  path: string;
  kind: { type: "add" | "delete" | "update"; move_path?: string | null };
  diff: string;
}

/**
 * One Codex item as transcript steps. A command reads as Bash (so the chat shows it as a
 * command, and Claude later reads it as one); a file change as Edit or Write per file, with
 * its diff; an MCP tool call under its server's name. Messages and reasoning are handled by
 * the session itself.
 */
export function stepsFor(w: EntryWriter, item: Record<string, unknown>): Entry[] {
  switch (item.type) {
    case "commandExecution": {
      const status = String(item.status ?? "");
      const declined = status === "declined";
      const out = typeof item.aggregatedOutput === "string" ? item.aggregatedOutput : "";
      const code = typeof item.exitCode === "number" ? item.exitCode : null;
      const result = declined ? "The user declined this command." : `${out}${code !== null && code !== 0 ? `\n[exit code ${code}]` : ""}` || "(no output)";
      return w.step("Bash", { command: unwrapShell(String(item.command ?? "")), description: "Ran by Codex" }, result, declined || (code !== null && code !== 0));
    }
    case "fileChange": {
      const status = String(item.status ?? "");
      const failed = status === "failed" || status === "declined";
      const out: Entry[] = [];
      for (const c of (Array.isArray(item.changes) ? item.changes : []) as CodexFileChange[]) {
        const patch = patchFromDiff(c.diff ?? "");
        const name = c.kind?.type === "add" ? "Write" : "Edit";
        const input = name === "Write" ? { file_path: c.path, content: patch.flatMap((h) => h.lines.filter((l) => l.startsWith("+")).map((l) => l.slice(1))).join("\n") } : { file_path: c.path, diff: cut(c.diff ?? "", 20_000) };
        // (Claude reads the change itself in `diff`: Codex gives a diff, not the before and after.)
        out.push(...w.step(name, input, failed ? `The change to ${c.path} was ${status}.` : `Changed ${c.path}`, failed, { type: c.kind?.type === "add" ? "create" : "update", filePath: c.path, structuredPatch: patch }));
      }
      return out;
    }
    case "mcpToolCall": {
      const server = String(item.server ?? "mcp").replace(/[^A-Za-z0-9_-]/g, "_");
      const tool = String(item.tool ?? "tool").replace(/[^A-Za-z0-9_-]/g, "_");
      const res = item.result as { content?: unknown } | null | undefined;
      const err = item.error as { message?: string } | null | undefined;
      return w.step(`mcp__${server}__${tool}`, (item.arguments as Record<string, unknown>) ?? {}, err?.message ?? resultText(res?.content) ?? "", !!err);
    }
    case "webSearch":
      return w.step("WebSearch", { query: String(item.query ?? "") }, "Searched the web.", false);
    default:
      return [];
  }
}

/** Codex runs commands through a shell ("powershell.exe -Command 'npm test'"): the command itself. */
export function unwrapShell(command: string): string {
  const m = /^"?[^"]*?(?:powershell|pwsh|bash|zsh|sh|cmd)(?:\.exe)?"?\s+(?:-(?:Command|c|lc|NoProfile)\s+)+(?:'([\s\S]*)'|"([\s\S]*)"|([\s\S]*))$/i.exec(command.trim());
  return m ? (m[1] ?? m[2] ?? m[3] ?? command).trim() : command;
}
