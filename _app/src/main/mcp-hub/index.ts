// Which MCP servers go through the hub, and their hub addresses for a chat's folder (Figma C9).
// A web server from Claude's settings with no key or sign-in setup of its own is shared: Claude
// and Codex both get the hub's address under its name, so one sign-in covers both. A server
// started on this PC (stdio), one with its own key, a headers helper or an app registered by hand,
// one whose sign-in only lets known apps in, or a claude.ai connector stays as it is.

import { sharedServers } from "../codex/mcp";
import { serverId, type McpHub } from "./hub";

let hub: McpHub | null = null;

export function setHub(h: McpHub | null) {
  hub = h;
}

export function currentHub(): McpHub | null {
  return hub;
}

/**
 * The shared web servers for a chat in `cwd`, by name: their hub id and address (none: the hub
 * isn't running). `plugins`: your Claude Code plugins' servers too (for Codex; Claude has its own).
 */
export function hubbedFor(cwd: string, plugins = false): Record<string, { id: string; url: string }> {
  if (!hub) return {};
  const found: { name: string; url: string; headers?: Record<string, string> }[] = [];
  try {
    const shared = sharedServers(cwd, undefined, undefined, { plugins });
    const skip = new Set(shared.hubSkip ?? []);
    for (const [name, s] of Object.entries(shared.servers)) {
      const c = s as { url?: string; http_headers?: Record<string, string> };
      // An address with a query often carries a key or a profile: left as it is.
      if (skip.has(name) || typeof c.url !== "string" || !/^https:\/\//i.test(c.url) || c.url.includes("?") || hub.isDirect(c.url)) continue;
      if (Object.keys(c.http_headers ?? {}).some((h) => /^(authorization|x-api-key|api-key|cookie)$/i.test(h))) continue;
      found.push({ name, url: c.url, headers: c.http_headers });
    }
  } catch {
    return {};
  }
  hub.add(found);
  const out: Record<string, { id: string; url: string }> = {};
  for (const f of found) {
    const id = serverId(f.name, f.url);
    const url = hub.urlFor(id);
    if (url) out[f.name] = { id, url };
  }
  return out;
}

/** Servers through the hub, by name: their hub addresses (Claude's; with `plugins`, Codex's). */
export function hubServers(cwd: string, plugins = false): Record<string, string> {
  return Object.fromEntries(Object.entries(hubbedFor(cwd, plugins)).map(([name, h]) => [name, h.url]));
}

/** Codex's servers with the shared web ones pointed at the hub (the hub adds their headers and sign-in); Codex's own stay its own. */
export function throughHub(servers: Record<string, unknown>, cwd: string): Record<string, unknown> {
  const out: Record<string, unknown> = { ...servers };
  for (const [name, url] of Object.entries(hubServers(cwd, true))) if (out[name]) out[name] = { url };
  return out;
}
