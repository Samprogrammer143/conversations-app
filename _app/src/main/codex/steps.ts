// Codex's items as steps in the Agents panel ("Ran npm test", "Edit src/level.ts"), for the
// agents a chat starts on OpenAI's models and for Codex's own sub-agents.

import type { AgentStep } from "../../shared/types";
import { unwrapShell } from "./history";

/** Codex's file-change items: the files they touch (and where any is moved to). */
function filesIn(item: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const c of (Array.isArray(item.changes) ? item.changes : []) as { path?: unknown; kind?: { move_path?: unknown } }[]) {
    if (typeof c.path === "string") out.push(c.path);
    if (typeof c.kind?.move_path === "string") out.push(c.kind.move_path);
  }
  return out;
}

/** One of Codex's items as a step in the panel, or null for what isn't one. */
export function stepOf(item: Record<string, unknown>, cwd: string): AgentStep | null {
  const id = String(item.id ?? "");
  const rel = (f: string) => {
    const a = f.replace(/\\/g, "/");
    const c = cwd.replace(/\\/g, "/").replace(/\/+$/, "");
    return a.toLowerCase().startsWith(`${c.toLowerCase()}/`) ? a.slice(c.length + 1) : a;
  };
  switch (item.type) {
    case "commandExecution":
      return { id, kind: "command", verb: "Ran", verbNow: "Running", what: unwrapShell(String(item.command ?? "")).split("\n")[0], pending: true, error: false, seconds: null };
    case "fileChange":
      return { id, kind: "edit", verb: "Edit", verbNow: "Editing", what: filesIn(item).map(rel).join(", "), pending: true, error: false, seconds: null };
    case "mcpToolCall":
      return { id, kind: "mcp", verb: String(item.server ?? "Tool"), verbNow: String(item.server ?? "Tool"), what: String(item.tool ?? "").replace(/_/g, " "), pending: true, error: false, seconds: null };
    case "webSearch":
      return { id, kind: "web", verb: "Search", verbNow: "Searching", what: String(item.query ?? ""), pending: true, error: false, seconds: null };
    case "imageGeneration":
      return { id, kind: "other", verb: "Made", verbNow: "Making", what: "an image", pending: true, error: false, seconds: null };
    default:
      return null;
  }
}

/** A finished item that didn't work (declined, failed). */
export const itemFailed = (item: Record<string, unknown>) => ["declined", "failed", "error"].includes(String(item.status ?? "")) || !!item.error;
