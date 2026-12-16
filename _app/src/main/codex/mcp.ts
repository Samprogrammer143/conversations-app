// Connected tools for Codex: the MCP servers you set up for Claude Code, handed to each Codex
// thread when it starts (Settings > Chats > Connected tools), and Codex's own view of them for
// the /mcp panel. A server you signed in to for Claude asks for its own sign-in once for Codex
// (Codex keeps it); servers started as programs share nothing that needs signing in.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { McpServerInfo } from "../../shared/types";

/** What Claude Code's config says of one server (loosely). */
interface ClaudeServer {
  type?: string;
  command?: string;
  args?: unknown;
  env?: unknown;
  url?: string;
  headers?: unknown;
}

/** Codex's shape for one server (config.toml's [mcp_servers.<name>]). */
export interface CodexServer {
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  http_headers?: Record<string, string>;
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const stringMap = (v: unknown): Record<string, string> =>
  v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string")) : {};

/** Claude Code's config file for this workspace: ~/.claude.json, or .claude.json in CLAUDE_CONFIG_DIR. */
export function claudeConfigFile(env: NodeJS.ProcessEnv = process.env): string {
  return env.CLAUDE_CONFIG_DIR ? path.join(env.CLAUDE_CONFIG_DIR, ".claude.json") : path.join(os.homedir(), ".claude.json");
}

/** One server in Codex's shape; null for what Codex can't use (an SSE server, a claude.ai connector). */
export function toCodexServer(c: ClaudeServer): CodexServer | null {
  const type = c.type ?? (c.url ? "http" : "stdio");
  if (type === "stdio" && typeof c.command === "string") {
    const out: CodexServer = { command: c.command, args: strings(c.args) };
    const env = stringMap(c.env);
    if (Object.keys(env).length) out.env = env;
    return out;
  }
  if (type === "http" && typeof c.url === "string") {
    const out: CodexServer = { url: c.url };
    const headers = stringMap(c.headers);
    if (Object.keys(headers).length) out.http_headers = headers;
    return out;
  }
  return null;
}

export interface SharedServers {
  servers: Record<string, CodexServer>;
  /** Servers only Claude can use, by name, with why. */
  claudeOnly: { name: string; why: string }[];
}

/** Path keys in ~/.claude.json's "projects" use forward slashes; compare them case-blind on Windows. */
const sameFolder = (a: string, b: string) => {
  const n = (p: string) => path.resolve(p).replace(/\\/g, "/").replace(/\/+$/, "");
  return process.platform === "win32" ? n(a).toLowerCase() === n(b).toLowerCase() : n(a) === n(b);
};

/**
 * The servers a Claude Code chat in `cwd` would have: yours (user), this project's (local, in
 * ~/.claude.json), and the project's .mcp.json ones you approved, later scopes winning on a name.
 */
export function sharedServers(cwd: string, configFile = claudeConfigFile()): SharedServers {
  let cfg: { mcpServers?: Record<string, ClaudeServer>; projects?: Record<string, { mcpServers?: Record<string, ClaudeServer>; enabledMcpjsonServers?: string[]; disabledMcpjsonServers?: string[]; enableAllProjectMcpServers?: boolean }> } = {};
  try {
    cfg = JSON.parse(fs.readFileSync(configFile, "utf8"));
  } catch {}
  const project = Object.entries(cfg.projects ?? {}).find(([k]) => sameFolder(k, cwd))?.[1];
  let projectFile: Record<string, ClaudeServer> = {};
  try {
    projectFile = JSON.parse(fs.readFileSync(path.join(cwd, ".mcp.json"), "utf8")).mcpServers ?? {};
  } catch {}
  // A project's .mcp.json servers count once you have approved them, as in Claude Code.
  const approved = Object.fromEntries(
    Object.entries(projectFile).filter(([n]) => !project?.disabledMcpjsonServers?.includes(n) && (project?.enableAllProjectMcpServers || project?.enabledMcpjsonServers?.includes(n))),
  );
  const all: Record<string, ClaudeServer> = { ...(cfg.mcpServers ?? {}), ...approved, ...(project?.mcpServers ?? {}) };
  const out: SharedServers = { servers: {}, claudeOnly: [] };
  for (const [name, c] of Object.entries(all)) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(name)) continue;
    const s = toCodexServer(c ?? {});
    if (s) out.servers[name] = s;
    else out.claudeOnly.push({ name, why: (c?.type ?? "") === "sse" ? "uses SSE, which Codex doesn't support" : "isn't a kind Codex can start" });
  }
  return out;
}

/**
 * The panel's rows for a Codex chat: what Codex reports, plus the servers shared from Claude Code
 * it hasn't got yet (they come with the chat's next message: Codex takes them when a thread
 * starts), and the ones only Claude can use, turned off with why.
 */
export function withShared(rows: McpServerInfo[], shared: SharedServers | null): McpServerInfo[] {
  if (!shared) return rows;
  const have = new Set(rows.map((r) => r.name));
  const later = Object.entries(shared.servers)
    .filter(([n]) => !have.has(n))
    .map(([name, s]): McpServerInfo => ({ name, status: "pending", scope: "claude", toolCount: 0, error: "Connects with this chat's next message", transport: s.url ? "http" : "stdio", tools: [] }));
  const claudeOnly = shared.claudeOnly
    .filter((c) => !have.has(c.name))
    .map((c): McpServerInfo => ({ name: c.name, status: "disabled", scope: "claude", toolCount: 0, error: `Claude only: it ${c.why}`, transport: null, tools: [] }));
  return [...rows, ...later, ...claudeOnly];
}

/** Codex's status list → the /mcp panel's rows. */
export function toPanelRows(
  list: { name?: string; runtimeStatus?: string | null; authStatus?: string; tools?: Record<string, { name?: string; description?: string | null } | undefined>; toolsError?: string | null; httpUrl?: string | null; httpOrigin?: string | null; pluginId?: string | null }[],
): McpServerInfo[] {
  return list
    .filter((s) => typeof s.name === "string")
    .map((s) => {
      const tools = Object.values(s.tools ?? {})
        .filter((t): t is { name?: string; description?: string | null } => !!t)
        .map((t) => ({ name: String(t.name ?? ""), description: t.description ?? null }));
      const status: McpServerInfo["status"] =
        s.runtimeStatus === "authenticationRequired" || s.authStatus === "notLoggedIn"
          ? "needs-auth"
          : s.runtimeStatus === "failed"
            ? "failed"
            : s.runtimeStatus === "disabled"
              ? "disabled"
              : s.runtimeStatus === "starting" || s.runtimeStatus === "notStarted"
                ? "pending"
                : tools.length || s.runtimeStatus === "connected"
                  ? "connected"
                  : s.toolsError
                    ? "failed"
                    : "pending";
      return { name: s.name!, status, scope: s.pluginId ? "plugin" : "codex", toolCount: tools.length, error: s.toolsError ?? null, transport: s.httpUrl || s.httpOrigin ? "http" : "stdio", tools };
    });
}
