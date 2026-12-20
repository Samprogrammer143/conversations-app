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
import { GENERATE_IMAGE } from "../../shared/summary";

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
  if (from > 0) items.unshift({ type: "message", role: "user", content: [{ type: "input_text", text: `[Pigeon app: the first ${from} turns of this chat are left out to fit; what follows is the rest of it.]` }] });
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

  /**
   * A step and its outcome: a tool_use, then the tool_result that answers it. Images it
   * returned (a generated image, an MCP tool's screenshot) go in the result as Claude Code
   * keeps a tool's images, so the chat shows them and Claude reads them later.
   */
  step(name: string, input: Record<string, unknown>, result: string, isError: boolean, toolUseResult?: unknown, images: { mediaType: string; data: string }[] = []): Entry[] {
    const id = `toolu_codex_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
    const use = { ...this.base("assistant"), message: this.message([{ type: "tool_use", id, name, input }], "tool_use") };
    const content = images.length ? [{ type: "text", text: cut(result, 20_000) }, ...images.map((a) => ({ type: "image", source: { type: "base64", media_type: a.mediaType, data: a.data } }))] : cut(result, 20_000);
    const res = {
      ...this.base("user"),
      message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content, ...(isError ? { is_error: true } : {}) }] },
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

/**
 * The most an image kept in the transcript may be, as base64 (about 300 KB of file). The
 * transcript syncs and Claude reads it back, so a bigger one (a full-screen screenshot) is kept
 * as a smaller copy (imageShrink), or left out.
 */
export const MAX_KEPT_IMAGE = 400 * 1024;
/** The most images a chat keeps in its transcript from Codex's steps; later ones are noted as text. */
export const MAX_KEPT_PER_CHAT = 20;

/** Makes a picture smaller to keep (set by the app: Electron's nativeImage); null keeps only those already small enough. */
export const imageShrink: { fn: ((data: Buffer, mediaType: string) => { buf: Buffer; mediaType: string } | null) | null } = { fn: null };

/** How many images a transcript already keeps from steps (tools' results). */
export function keptImageCount(entries: Entry[]): number {
  let n = 0;
  for (const e of entries) {
    const c = e.message?.content;
    if (e.type !== "user" || !Array.isArray(c)) continue;
    for (const b of c as { type?: string; content?: unknown }[]) if (b?.type === "tool_result" && Array.isArray(b.content)) n += (b.content as { type?: string }[]).filter((x) => x?.type === "image").length;
  }
  return n;
}

/** What may still be kept in this chat; stepsFor takes one from it for each image kept. */
export interface ImageBudget {
  left: number;
}

/** An image's type from its first bytes (base64), for images that come without one. */
export function base64Type(data: string): string | null {
  if (data.startsWith("iVBOR")) return "image/png";
  if (data.startsWith("/9j/")) return "image/jpeg";
  if (data.startsWith("R0lGOD")) return "image/gif";
  if (data.startsWith("UklGR")) return "image/webp";
  return null;
}

/** An image to keep in the transcript, from base64 or a data: URL: as it is when small, else a smaller copy; null when it isn't one or can't be made small enough. */
export function keptImage(raw: unknown, mediaType?: unknown): { mediaType: string; data: string } | null {
  if (typeof raw !== "string" || !raw) return null;
  const m = /^data:(image\/[\w.+-]+);base64,/i.exec(raw);
  const data = m ? raw.slice(m[0].length) : raw;
  const type = (m?.[1] ?? (typeof mediaType === "string" && mediaType.startsWith("image/") ? mediaType : null) ?? base64Type(data))?.toLowerCase();
  if (!type || !["image/png", "image/jpeg", "image/gif", "image/webp"].includes(type)) return null;
  if (data.length <= MAX_KEPT_IMAGE) return { mediaType: type, data };
  // (Too big to decode first: 30 MB of base64 is not a picture a tool means to return.)
  if (!imageShrink.fn || data.length > 30 * 1024 * 1024) return null;
  try {
    const small = imageShrink.fn(Buffer.from(data, "base64"), type);
    const out = small?.buf.toString("base64");
    return small && out && out.length <= MAX_KEPT_IMAGE ? { mediaType: small.mediaType, data: out } : null;
  } catch {
    return null;
  }
}

/** Images to keep, as far as the chat's budget goes. */
function withinBudget(images: { mediaType: string; data: string }[], budget: ImageBudget | undefined) {
  if (!budget) return images;
  const kept = images.slice(0, Math.max(0, budget.left));
  budget.left -= kept.length;
  return kept;
}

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
export function stepsFor(w: EntryWriter, item: Record<string, unknown>, budget?: ImageBudget): Entry[] {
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
      // Images it returned (MCP's own shape: { type: "image", data, mimeType }).
      const returned = (Array.isArray(res?.content) ? res.content : []).filter((b): b is { type: string; data?: unknown; mimeType?: unknown } => !!b && typeof b === "object" && (b as { type?: unknown }).type === "image");
      const images = err ? [] : withinBudget(returned.map((b) => keptImage(b.data, b.mimeType)).filter((a): a is { mediaType: string; data: string } => !!a), budget);
      const left = err ? 0 : returned.length - images.length;
      const text = `${err?.message ?? resultText(res?.content) ?? ""}${left ? `\n[${left === 1 ? "An image" : `${left} images`} it returned ${left === 1 ? "isn't" : "aren't"} kept in the chat.]` : ""}`;
      return w.step(`mcp__${server}__${tool}`, (item.arguments as Record<string, unknown>) ?? {}, text, !!err, undefined, images);
    }
    case "imageGeneration": {
      // Codex's own image generation: the file it saved (shown from disk), or the image itself
      // when it came inline and wasn't saved.
      const failure = item.failure as { type?: string } | null | undefined;
      const failed = !!failure || ["failed", "error"].includes(String(item.status ?? ""));
      const saved = typeof item.savedPath === "string" && item.savedPath ? item.savedPath : null;
      const inline = !failed && !saved ? (withinBudget([keptImage(item.result)].filter((a): a is { mediaType: string; data: string } => !!a), budget)[0] ?? null) : null;
      const prompt = typeof item.revisedPrompt === "string" ? item.revisedPrompt : "";
      const result = failed
        ? failure?.type === "usageLimitExceeded"
          ? "The image couldn't be made: the image generation limit was reached."
          : "The image couldn't be made."
        : saved
          ? `Saved the image to ${saved}`
          : inline
            ? "Made the image."
            : "Made the image (it wasn't saved on this computer).";
      // (The saved file is also named in toolUseResult, so the chat shows it without reading the text.)
      return w.step(GENERATE_IMAGE, prompt ? { prompt } : {}, result, failed, saved && !failed ? { type: "image", filePath: saved } : undefined, inline ? [inline] : []);
    }
    case "imageView":
      // It looked at an image file: a Read of it, so the chat shows the image.
      return typeof item.path === "string" && item.path ? w.step("Read", { file_path: item.path }, "Viewed the image.", false) : [];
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
