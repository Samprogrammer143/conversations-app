// Which MCP servers go through the hub, and their hub addresses for a chat's folder (Figma C9).
// A web server from Claude's settings with no key of its own (no Authorization header) is shared:
// Claude and Codex both get the hub's address under its name, so one sign-in covers both. A server
// started on this PC (stdio), one with its own key, or a claude.ai connector stays as it is.

import { sharedServers } from "../codex/mcp";
import type { McpHub } from "./hub";

let hub: McpHub | null = null;

export function setHub(h: McpHub | null) {
  hub = h;
}

export function currentHub(): McpHub | null {
  return hub;
}

/** The shared web servers for a chat in `cwd`, by name, with the hub's address for each (none: the hub isn't running). */
export function hubServers(cwd: string): Record<string, string> {
  if (!hub) return {};
  const found: { name: string; url: string; headers?: Record<string, string> }[] = [];
  try {
    for (const [name, s] of Object.entries(sharedServers(cwd).servers)) {
      const c = s as { url?: string; http_headers?: Record<string, string> };
      if (typeof c.url !== "string" || !/^https:\/\//i.test(c.url)) continue;
      if (Object.keys(c.http_headers ?? {}).some((h) => /^(authorization|x-api-key|api-key)$/i.test(h))) continue;
      found.push({ name, url: c.url, headers: c.http_headers });
    }
  } catch {
    return {};
  }
  hub.add(found);
  const out: Record<string, string> = {};
  for (const f of found) {
    const id = hub.byName(f.name, f.url)?.id;
    const url = id ? hub.urlFor(id) : null;
    if (url) out[f.name] = url;
  }
  return out;
}

/** Codex's servers with the shared web ones pointed at the hub (the hub adds their headers and sign-in). */
export function throughHub(servers: Record<string, unknown>, cwd: string): Record<string, unknown> {
  const hubbed = hubServers(cwd);
  const out: Record<string, unknown> = { ...servers };
  for (const [name, url] of Object.entries(hubbed)) if (out[name]) out[name] = { url };
  return out;
}
