// Antigravity's tool calls as transcript steps, in the shapes Claude Code writes, so the chat shows
// them the way it shows Claude's and Codex's: a command as Bash, a file read as Read, an edit as
// Edit or Write with its diff. ACP tells a call's kind (execute, read, edit, search, fetch...);
// anything else keeps Antigravity's own tool name.

import type { Entry, EntryWriter } from "../codex/history";

export interface AcpToolCall {
  toolCallId?: string;
  name?: string;
  title?: string;
  kind?: string;
  status?: string;
  args?: Record<string, unknown>;
  rawInput?: Record<string, unknown>;
  rawOutput?: unknown;
  locations?: { path?: string }[];
  content?: { type?: string; path?: string; oldText?: string | null; newText?: string; content?: { type?: string; text?: string } }[];
}

/** An MCP server's tool, called through Antigravity's call_mcp_tool (seen live: args { ServerName, ToolName, Arguments }). `named`: both names were given. */
export function mcpCallOf(call: AcpToolCall): { server: string; tool: string; args: Record<string, unknown>; named: boolean } | null {
  const a = (call.args ?? call.rawInput ?? {}) as { ServerName?: unknown; ToolName?: unknown; Arguments?: unknown };
  const named = typeof a.ServerName === "string" && !!a.ServerName && typeof a.ToolName === "string" && !!a.ToolName;
  if (call.name !== "call_mcp_tool" && !named) return null;
  return { server: String(a.ServerName || "mcp"), tool: String(a.ToolName || "tool"), args: a.Arguments && typeof a.Arguments === "object" ? (a.Arguments as Record<string, unknown>) : {}, named };
}

export interface PermissionOption {
  optionId?: string;
  kind?: string;
  name?: string;
}

/**
 * The option to answer a permission request with: by its kind (allow_once / allow_always /
 * reject_once / reject_always), the preferred one first; only an option with no kind is matched by
 * its name, and never one that says the opposite ("Don't allow"). Null: none fits.
 */
export function pickOption(options: PermissionOption[], want: "allow" | "reject", prefer: "once" | "always" = "once"): string | null {
  const order = prefer === "once" ? ["once", "always"] : ["always", "once"];
  for (const o of order) {
    const hit = options.find((x) => x.kind === `${want}_${o}`);
    if (hit?.optionId) return hit.optionId;
  }
  const family = options.find((x) => x.kind?.startsWith(want) && x.optionId);
  if (family?.optionId) return family.optionId;
  const says = want === "allow" ? /\b(allow|accept|approve|yes)\b/i : /\b(reject|deny|decline|no)\b/i;
  const negated = /\b(don'?t|do not|not|never|dis)\w*/i;
  const byName = options.find((x) => !x.kind && x.optionId && says.test(`${x.name ?? ""} ${x.optionId}`) && (want === "reject" || !negated.test(x.name ?? "")));
  return byName?.optionId ?? null;
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}\n[… ${s.length - n} more characters]` : s);

/** ACP gives paths as "/C:/Users/..." on Windows: the path as the PC writes it. */
export function plainPath(p: string): string {
  return /^\/[A-Za-z]:\//.test(p) ? p.slice(1).replace(/\//g, "\\") : p;
}

/** What a call returned, as text. */
export function outputText(call: AcpToolCall): string {
  if (typeof call.rawOutput === "string" && call.rawOutput.trim()) return call.rawOutput;
  const parts: string[] = [];
  for (const c of call.content ?? []) if (c.type === "content" && c.content?.type === "text" && c.content.text) parts.push(c.content.text);
  if (parts.length) return parts.join("\n");
  if (call.rawOutput && typeof call.rawOutput === "object" && Object.keys(call.rawOutput as object).length) return JSON.stringify(call.rawOutput);
  return "";
}

/**
 * A line diff of two texts, as unified hunks (" ", "-", "+" lines with three lines of context),
 * for the chat's diff view. Longest-common-subsequence on lines; files too big for that come out
 * as all old lines removed and all new lines added.
 */
export function lineDiff(oldText: string, newText: string, context = 3): { lines: string[] }[] {
  const a = oldText ? oldText.split("\n") : [];
  const b = newText ? newText.split("\n") : [];
  let ops: string[];
  if (a.length * b.length > 4_000_000) ops = [...a.map((l) => `-${l}`), ...b.map((l) => `+${l}`)];
  else {
    const n = a.length, m = b.length;
    const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    ops = [];
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) (ops.push(` ${a[i]}`), i++, j++);
      else if (dp[i + 1][j] >= dp[i][j + 1]) ops.push(`-${a[i++]}`);
      else ops.push(`+${b[j++]}`);
    }
    while (i < n) ops.push(`-${a[i++]}`);
    while (j < m) ops.push(`+${b[j++]}`);
  }
  // Hunks: each change with up to `context` unchanged lines either side; ranges that meet are joined.
  const ranges: [number, number][] = [];
  ops.forEach((op, k) => {
    if (op[0] === " ") return;
    const from = Math.max(0, k - context), to = Math.min(ops.length - 1, k + context);
    const last = ranges[ranges.length - 1];
    if (last && from <= last[1] + 1) last[1] = Math.max(last[1], to);
    else ranges.push([from, to]);
  });
  return ranges.map(([from, to]) => ({ lines: ops.slice(from, to + 1) }));
}

/** One finished tool call → its steps in the transcript. */
export function stepsForCall(w: EntryWriter, call: AcpToolCall): Entry[] {
  const args = call.args ?? call.rawInput ?? {};
  const failed = call.status === "failed";
  const out = cut(outputText(call), 20_000);
  const firstPath = call.locations?.find((l) => l.path)?.path;
  // An MCP tool, written as Claude Code writes one (mcp__server__tool), so the chat shows it as such.
  const mcp = mcpCallOf(call);
  if (mcp) return w.step(`mcp__${mcp.server.replace(/[^A-Za-z0-9_-]/g, "_")}__${mcp.tool.replace(/[^A-Za-z0-9_-]/g, "_")}`, mcp.args, out || (failed ? "It failed." : "Done."), failed);
  switch (call.kind) {
    case "execute": {
      const command = String(args.CommandLine ?? args.command ?? args.Command ?? call.title ?? "");
      return w.step("Bash", { command, description: "Ran by Gemini" }, out || (failed ? "The command failed." : "(no output)"), failed);
    }
    case "read": {
      const file = String(args.Path ?? args.AbsolutePath ?? args.file_path ?? firstPath ?? call.title ?? "");
      return w.step("Read", { file_path: plainPath(file) }, out || "Read the file.", failed);
    }
    case "edit": {
      const diffs = (call.content ?? []).filter((c) => c.type === "diff" && c.path);
      if (!diffs.length) {
        const file = String(args.Path ?? args.TargetFile ?? firstPath ?? "");
        return w.step("Edit", { file_path: plainPath(file) }, out || (failed ? "The change failed." : "Changed the file."), failed);
      }
      return diffs.flatMap((d) => {
        const file = plainPath(d.path!);
        const created = d.oldText === null || d.oldText === undefined;
        const patch = lineDiff(created ? "" : (d.oldText ?? ""), d.newText ?? "");
        const input = created ? { file_path: file, content: cut(d.newText ?? "", 20_000) } : { file_path: file, old_string: cut(d.oldText ?? "", 20_000), new_string: cut(d.newText ?? "", 20_000) };
        return w.step(created ? "Write" : "Edit", input, failed ? `The change to ${file} failed.` : `Changed ${file}`, failed, { type: created ? "create" : "update", filePath: file, structuredPatch: patch });
      });
    }
    case "search":
      return w.step("Grep", { pattern: String(args.Query ?? args.query ?? args.Pattern ?? call.title ?? "") }, out || "Searched.", failed);
    case "fetch":
      return w.step("WebFetch", { url: String(args.Url ?? args.url ?? call.title ?? "") }, out || "Fetched the page.", failed);
    default: {
      const name = (call.name ?? "tool").replace(/[^A-Za-z0-9_-]/g, "_");
      return w.step(name, args, out || (failed ? "It failed." : "Done."), failed);
    }
  }
}

/** What the window says while a call runs ("Running npm test", "Editing files"). */
export function activityFor(call: AcpToolCall): string {
  const args = call.args ?? call.rawInput ?? {};
  const mcp = mcpCallOf(call);
  if (mcp) return `Using ${mcp.server}`;
  switch (call.kind) {
    case "execute": {
      const c = String(args.CommandLine ?? args.command ?? "").split("\n")[0];
      return c && c.length <= 40 ? `Running ${c}` : "Running a command";
    }
    case "edit":
      return "Editing files";
    case "read":
      return "Reading files";
    case "search":
      return "Searching";
    case "fetch":
      return "Reading a web page";
    default:
      return call.title ? `Using ${call.title}`.slice(0, 60) : "Using a tool";
  }
}
