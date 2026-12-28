// Connected tools for Codex: the MCP servers you set up for Claude Code, handed to each Codex
// thread when it starts (Settings > Chats > Connected tools), and Codex's own view of them for
// the /mcp panel. A server you signed in to for Claude asks for its own sign-in once for Codex
// (Codex keeps it); servers started as programs share nothing that needs signing in.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { McpServerInfo } from "../../shared/types";

/** What Claude Code's config says of one server (loosely). */
export interface ClaudeServer {
  type?: string;
  command?: string;
  args?: unknown;
  env?: unknown;
  url?: string;
  headers?: unknown;
  /** A command that makes its headers (a key it fetches): the server signs in its own way. */
  headersHelper?: unknown;
  /** An app registered with the server by hand (client id, callback port). */
  oauth?: unknown;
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

/** Thrown for a ${VAR} that isn't set here and has no default: Claude Code would refuse it too. */
class MissingVar extends Error {}

/** ${VAR} and ${VAR:-default}, as Claude Code expands them in its MCP config (Codex doesn't). */
export function expandVars(v: string, env: NodeJS.ProcessEnv = process.env): string {
  return v.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_, name: string, fallback: string | undefined) => {
    const got = env[name];
    if (got !== undefined && got !== "") return got;
    if (fallback !== undefined) return fallback;
    throw new MissingVar(name);
  });
}

const expandAll = (m: Record<string, string>, env: NodeJS.ProcessEnv) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, expandVars(v, env)]));

/**
 * On Windows a command like npx is a .cmd file, which Codex can't start by name: it goes
 * through cmd /c, as Claude Code does. Real programs (.exe, or a full path) start directly.
 */
export function windowsCommand(command: string, args: string[], env: NodeJS.ProcessEnv = process.env, platform = process.platform, exists: (p: string) => boolean = fs.existsSync): { command: string; args: string[] } {
  if (platform !== "win32") return { command, args };
  if (/\.(exe|com)$/i.test(command)) return { command, args };
  if (path.isAbsolute(command) && !/\.(cmd|bat)$/i.test(command)) return { command, args };
  const dirs = (env.PATH ?? env.Path ?? "").split(";").filter(Boolean);
  if (!/\.(cmd|bat)$/i.test(command) && dirs.some((d) => exists(path.join(d, `${command}.exe`)))) return { command, args };
  return { command: "cmd", args: ["/c", command, ...args] };
}

/** One server in Codex's shape; null for what Codex can't use (an SSE server, a claude.ai connector). */
export function toCodexServer(c: ClaudeServer, env: NodeJS.ProcessEnv = process.env, platform = process.platform): CodexServer | null {
  const type = c.type ?? (c.url ? "http" : "stdio");
  if (type === "stdio" && typeof c.command === "string") {
    const run = windowsCommand(expandVars(c.command, env), strings(c.args).map((a) => expandVars(a, env)), env, platform);
    const out: CodexServer = { command: run.command, args: run.args };
    const vars = expandAll(stringMap(c.env), env);
    if (Object.keys(vars).length) out.env = vars;
    return out;
  }
  if (type === "http" && typeof c.url === "string") {
    const out: CodexServer = { url: expandVars(c.url, env) };
    const headers = expandAll(stringMap(c.headers), env);
    if (Object.keys(headers).length) out.http_headers = headers;
    return out;
  }
  return null;
}

/**
 * The project's own folder for a folder inside it: a copy (git worktree) counts as its
 * project, whose settings and approvals are kept under the project's path.
 */
export function projectRoot(cwd: string): string {
  let dir = path.resolve(cwd);
  for (let i = 0; i < 40; i++) {
    const dotgit = path.join(dir, ".git");
    try {
      if (fs.statSync(dotgit).isFile()) {
        const m = fs.readFileSync(dotgit, "utf8").match(/^gitdir:\s*(.+?)\s*$/m);
        if (m) {
          const gitdir = path.resolve(dir, m[1]);
          // A submodule's .git points at its own repository (no commondir): it is its own project.
          const commondir = path.join(gitdir, "commondir");
          if (!fs.existsSync(commondir)) return dir;
          return path.dirname(path.resolve(gitdir, fs.readFileSync(commondir, "utf8").trim()));
        }
      }
      return dir;
    } catch {}
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return path.resolve(cwd);
}

/** The apps you connected in Pigeon itself (connections/store.ts), as servers: every model's, in every folder. */
export const ownApps: { servers: () => Record<string, ClaudeServer> } = { servers: () => ({}) };

export interface SharedServers {
  servers: Record<string, CodexServer>;
  /** Those of them that are Pigeon's own (ownApps). */
  own?: string[];
  /** Servers only Claude can use, by name, with why. */
  claudeOnly: { name: string; why: string }[];
  /** Web servers with their own way of signing in (a headers helper, an app registered by hand): never through the app's hub. */
  hubSkip?: string[];
  /** With `asWritten`: what only Claude Code can connect to, as its config has it. */
  asWritten?: Record<string, ClaudeServer>;
  /** With `asWritten` and `plugins`: the servers that come from a plugin, by name, with the name Claude Code has them under (its sign-in is kept under that one). */
  fromPlugin?: Record<string, string>;
}

/** Path keys in ~/.claude.json's "projects" use forward slashes; compare them case-blind on Windows. */
const sameFolder = (a: string, b: string) => {
  const n = (p: string) => path.resolve(p).replace(/\\/g, "/").replace(/\/+$/, "");
  return process.platform === "win32" ? n(a).toLowerCase() === n(b).toLowerCase() : n(a) === n(b);
};

/**
 * The MCP servers of the Claude Code plugins you have turned on (Figma's, say): each plugin's
 * .mcp.json (or plugin.json's mcpServers), from where it's installed. ${CLAUDE_PLUGIN_ROOT} is
 * its folder, as in Claude Code.
 */
export function pluginServers(claudeDir: string, cwd?: string, ids?: Record<string, string>): Record<string, ClaudeServer> {
  const readJson = (file: string) => {
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      return null;
    }
  };
  // Turned on in your settings, or in the project's (which win), as in Claude Code.
  const root = cwd ? projectRoot(cwd) : null;
  const layers = [path.join(claudeDir, "settings.json"), ...(root ? [path.join(root, ".claude", "settings.json"), path.join(root, ".claude", "settings.local.json")] : [])];
  const enabled: Record<string, unknown> = {};
  for (const f of layers) Object.assign(enabled, readJson(f)?.enabledPlugins ?? {});
  type Install = { installPath?: unknown; scope?: unknown; projectPath?: unknown };
  const installed: Record<string, Install[]> = readJson(path.join(claudeDir, "plugins", "installed_plugins.json"))?.plugins ?? {};
  // A server list: { name: server } or { mcpServers: { name: server } }.
  const listIn = (x: unknown): Record<string, unknown> => {
    if (!x || typeof x !== "object" || Array.isArray(x)) return {};
    const inner = (x as { mcpServers?: unknown }).mcpServers;
    return inner && typeof inner === "object" && !Array.isArray(inner) ? (inner as Record<string, unknown>) : (x as Record<string, unknown>);
  };
  const out: Record<string, ClaudeServer> = {};
  for (const [id, entries] of Object.entries(installed)) {
    if (enabled[id] !== true || !Array.isArray(entries)) continue;
    // Your install, or this project's (one for another project isn't this chat's).
    const mine = entries.filter((e) => e && typeof e.installPath === "string" && (e.scope === "project" || e.scope === "local" ? !!root && typeof e.projectPath === "string" && sameFolder(e.projectPath, root) : true));
    const at = mine.map((e) => e.installPath as string).at(-1);
    if (!at || !path.isAbsolute(at)) continue;
    // plugin.json's list (inline, or a file of its own), then .mcp.json's on top.
    const manifest = readJson(path.join(at, ".claude-plugin", "plugin.json"));
    const listFile = typeof manifest?.mcpServers === "string" ? path.resolve(at, manifest.mcpServers) : null;
    // A list file of its own: only one inside the plugin's folder.
    const inside = !!listFile && !path.relative(at, listFile).startsWith("..") && !path.isAbsolute(path.relative(at, listFile));
    const fromManifest = listFile ? (inside ? listIn(readJson(listFile)) : {}) : listIn(manifest?.mcpServers);
    const list = { ...fromManifest, ...listIn(readJson(path.join(at, ".mcp.json"))) };
    // The folder goes in as JSON text would have it (backslashes, quotes and all).
    const folder = JSON.stringify(at).slice(1, -1);
    for (const [name, raw] of Object.entries(list)) {
      if (!raw || typeof raw !== "object" || out[name]) continue;
      try {
        out[name] = JSON.parse(JSON.stringify(raw).split("${CLAUDE_PLUGIN_ROOT}").join(folder)) as ClaudeServer;
        // (Claude Code's own name for it: plugin:<plugin>:<server>.)
        if (ids) ids[name] = `plugin:${id.split("@")[0]}:${name}`;
      } catch {}
    }
  }
  return out;
}

/**
 * The servers a Claude Code chat in `cwd` would have: yours (user), this project's (local, in
 * ~/.claude.json), and the project's .mcp.json ones you approved, later scopes winning on a name.
 * With `plugins` (for Codex, which has none of its own), your Claude Code plugins' too, below the rest.
 */
export function sharedServers(cwd: string, configFile = claudeConfigFile(), env: NodeJS.ProcessEnv = process.env, { plugins = false, asWritten = false } = {}): SharedServers {
  type Approvals = { enabledMcpjsonServers?: string[]; disabledMcpjsonServers?: string[]; enableAllProjectMcpServers?: boolean };
  let cfg: { mcpServers?: Record<string, ClaudeServer>; projects?: Record<string, Approvals & { mcpServers?: Record<string, ClaudeServer>; disabledMcpServers?: string[] }> } = {};
  try {
    cfg = JSON.parse(fs.readFileSync(configFile, "utf8"));
  } catch {}
  // In its own copy, the project's settings are the project's.
  const root = projectRoot(cwd);
  // The folder itself first, then (in its own copy) the project's.
  const entries = Object.entries(cfg.projects ?? {});
  const project = (entries.find(([k]) => sameFolder(k, cwd)) ?? entries.find(([k]) => sameFolder(k, root)))?.[1];
  const readJson = (file: string) => {
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      return null;
    }
  };
  const projectFile: Record<string, ClaudeServer> = readJson(path.join(cwd, ".mcp.json"))?.mcpServers ?? readJson(path.join(root, ".mcp.json"))?.mcpServers ?? {};
  // Approvals can also live in the project's .claude/settings(.local).json.
  const settings: Approvals[] = [path.join(root, ".claude", "settings.json"), path.join(root, ".claude", "settings.local.json")].map(readJson).filter(Boolean);
  const all3: Approvals[] = [project ?? {}, ...settings];
  const allowAll = all3.some((a) => a.enableAllProjectMcpServers === true);
  const enabled = new Set(all3.flatMap((a) => a.enabledMcpjsonServers ?? []));
  const disabled = new Set(all3.flatMap((a) => a.disabledMcpjsonServers ?? []));
  // A project's .mcp.json servers count once you have approved them, as in Claude Code.
  const approved = Object.fromEntries(Object.entries(projectFile).filter(([n]) => !disabled.has(n) && (allowAll || enabled.has(n))));
  const claudeDir = env.CLAUDE_CONFIG_DIR ?? path.join(path.dirname(configFile), ".claude");
  const ids: Record<string, string> = {};
  const plugged = plugins ? pluginServers(claudeDir, cwd, ids) : {};
  let own: Record<string, ClaudeServer> = {};
  try {
    own = ownApps.servers();
  } catch {}
  const all: Record<string, ClaudeServer> = { ...own, ...plugged, ...(cfg.mcpServers ?? {}), ...approved, ...(project?.mcpServers ?? {}) };
  // Turned off for this project in Claude Code's /mcp: off for Codex too.
  const off = new Set(project?.disabledMcpServers ?? []);
  const out: SharedServers = { servers: {}, claudeOnly: [] };
  for (const [name, c] of Object.entries(all)) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(name) || off.has(name)) continue;
    if (c && (c.headersHelper !== undefined || c.oauth !== undefined)) (out.hubSkip ??= []).push(name);
    if (asWritten && c && (c.type === "sse" || c.headersHelper !== undefined || c.oauth !== undefined)) (out.asWritten ??= {})[name] = c;
    if (c && c === own[name]) {
      // (As it is: a ${…} in it is only text, and what it needs is all there.)
      (out.own ??= []).push(name);
      if (c.url) out.servers[name] = { url: c.url, ...(c.headers ? { http_headers: stringMap(c.headers) } : {}) };
      else if (c.command) out.servers[name] = windowsCommand(c.command, strings(c.args), env);
      continue;
    }
    if (asWritten && ids[name] && c === plugged[name]) (out.fromPlugin ??= {})[name] = ids[name];
    try {
      const s = toCodexServer(c ?? {}, env);
      if (s) out.servers[name] = s;
      else out.claudeOnly.push({ name, why: (c?.type ?? "") === "sse" ? "uses SSE, which Codex doesn't support" : "isn't a kind Codex can start" });
    } catch (e) {
      if (!(e instanceof MissingVar)) throw e;
      out.claudeOnly.push({ name, why: `needs \${${e.message}}, which isn't set for the app` });
    }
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

/** The servers Codex's own config.toml sets up: those win over a shared one of the same name. */
export function codexOwnServers(codexHome: string): Set<string> {
  try {
    const toml = fs.readFileSync(path.join(codexHome, "config.toml"), "utf8");
    const names = new Set<string>();
    // [mcp_servers.x] tables, and dotted keys (mcp_servers.x.command = …).
    for (const m of toml.matchAll(/^\s*\[?\s*mcp_servers\.(?:"([^"]+)"|([A-Za-z0-9_-]+))[\].]/gm)) names.add(m[1] ?? m[2]);
    // An inline table: mcp_servers = { x = { … }, "y" = { … } }.
    // An inline table: mcp_servers = { x = { … }, "y" = { … } }; only its own keys, not nested ones.
    const at = toml.search(/^\s*mcp_servers\s*=\s*\{/m);
    if (at >= 0) {
      let depth = 0;
      let key = "";
      for (let i = toml.indexOf("{", at); i < toml.length; i++) {
        const ch = toml[i];
        if (ch === "{") {
          if (depth === 1 && key.trim()) names.add(key.trim().replace(/\s*=$/, "").trim().replace(/^"|"$/g, ""));
          depth++;
          key = "";
        } else if (ch === "}") {
          if (--depth === 0) break;
        } else if (depth === 1) key = ch === "," ? "" : key + ch;
      }
    }
    return names;
  } catch {
    return new Set();
  }
}

/** The shared servers, less those Codex has its own of. */
export function withoutOwn(servers: Record<string, CodexServer>, own: Set<string>): Record<string, CodexServer> {
  return Object.fromEntries(Object.entries(servers).filter(([n]) => !own.has(n)));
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
