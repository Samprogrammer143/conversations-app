// What kind of work a tool is, from the tool's own name or kind: never from the words shown.

import type { Doing } from "../../shared/types";

/** Browsers a model can use, by their MCP server's name (this app's own, Claude in Chrome, Playwright…). */
const BROWSER = /browser|chrome|playwright|puppeteer/i;
export const doingOfServer = (server: string): Doing => (BROWSER.test(server) ? "browse" : "other");

const CLAUDE: Record<string, Doing> = {
  Read: "read", Grep: "read", Glob: "read", LS: "read", NotebookRead: "read", WebFetch: "read", WebSearch: "read", ToolSearch: "read",
  Edit: "write", MultiEdit: "write", Write: "write", NotebookEdit: "write",
  Bash: "run", PowerShell: "run", BashOutput: "run", Monitor: "run",
};
/** One of Claude's tools ("Read", "mcp__conversations_browser__navigate"). */
export function doingOfTool(name: string): Doing {
  if (name.startsWith("mcp__")) return doingOfServer(name.split("__")[1] ?? "");
  return Object.hasOwn(CLAUDE, name) ? CLAUDE[name] : "other";
}

/** One of Codex's items. It runs commands to read files too, and says which those are (commandActions). */
export function doingOfItem(item: Record<string, unknown>): Doing {
  switch (item.type) {
    case "commandExecution": {
      const actions = (Array.isArray(item.commandActions) ? item.commandActions : []) as { type?: unknown }[];
      return actions.length && actions.every((a) => a?.type === "read" || a?.type === "listFiles" || a?.type === "search") ? "read" : "run";
    }
    case "fileChange":
      return "write";
    case "webSearch":
      return "read";
    case "mcpToolCall":
      return doingOfServer(String(item.server ?? ""));
    default:
      return "other";
  }
}

/** One of Gemini's calls: ACP's kinds, or the MCP server it goes to. */
export function doingOfCall(kind: string | null | undefined, server: string | null): Doing {
  if (server) return doingOfServer(server);
  switch (kind) {
    case "read":
    case "search":
    case "fetch":
      return "read";
    case "edit":
    case "delete":
    case "move":
      return "write";
    case "execute":
      return "run";
    default:
      return "other";
  }
}
