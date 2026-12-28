// Which MCP servers go through the hub, and their hub addresses for a chat's folder (Figma C9).
// A web server from Claude's settings with no key or sign-in setup of its own is shared: Claude
// and Codex both get the hub's address under its name, so one sign-in covers both. A server
// started on this PC (stdio), one with its own key, a headers helper or an app registered by hand,
// one whose sign-in only lets known apps in, or a claude.ai connector stays as it is.

import type { GuideCompany } from "../../shared/guide";
import { sharedServers } from "../codex/mcp";
import { serverId, type McpHub } from "./hub";

let hub: McpHub | null = null;

/** Who may use which app, and the apps your accounts hold for the others (connections/service.ts). */
export const access: { off: (c: GuideCompany) => Set<string>; bridges: (c: GuideCompany) => { name: string; id: string }[] } = { off: () => new Set(), bridges: () => [] };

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
      if (shared.own?.includes(name) && c.url && !hub.isDirect(c.url)) {
        // (Added in Pigeon, a key of yours and all: the hub adds it, so no model sees it.)
        found.push({ name, url: c.url, headers: c.http_headers });
        continue;
      }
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

const inChat = (name: string) => name.replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 64);

/** The apps your other accounts hold, by the names a chat has them under. */
function bridged(company: GuideCompany, has: (name: string) => boolean): Record<string, string> {
  if (!hub) return {};
  const off = access.off(company);
  return Object.fromEntries(
    access.bridges(company).flatMap(({ name, id }) => {
      const url = hub!.urlFor(id);
      return url && !off.has(name) && !has(inChat(name)) ? [[inChat(name), url]] : [];
    }),
  );
}

/**
 * Codex's (or Gemini's) servers with the shared web ones pointed at the hub (the hub adds their
 * headers and sign-in), less those you turned off for it, and what your other accounts hold.
 */
export function throughHub(servers: Record<string, unknown>, cwd: string, company: "chatgpt" | "gemini" = "chatgpt"): Record<string, unknown> {
  const out: Record<string, unknown> = { ...servers };
  for (const [name, url] of Object.entries(hubServers(cwd, true))) if (out[name]) out[name] = { url };
  for (const name of access.off(company)) delete out[name];
  for (const [name, url] of Object.entries(bridged(company, (n) => n in out))) out[name] = { url };
  return out;
}

/** What Claude Code is given besides its own: the shared web servers through the hub, the apps you connected in Pigeon, and the tools it may not use. */
export function forClaude(cwd: string): { mcpServers: Record<string, { type: "http"; url: string; headers?: Record<string, string> } | { type: "stdio"; command: string; args: string[] }>; disallowedTools: string[] } {
  const out: ReturnType<typeof forClaude> = { mcpServers: {}, disallowedTools: [] };
  const off = access.off("claude");
  for (const [name, url] of Object.entries(hubServers(cwd))) if (!off.has(name)) out.mcpServers[name] = { type: "http", url };
  try {
    const shared = sharedServers(cwd);
    for (const name of shared.own ?? []) {
      const s = shared.servers[name];
      if (off.has(name) || out.mcpServers[name] || !s) continue;
      if (s.url) out.mcpServers[name] = { type: "http", url: s.url.replace(/#.*$/, ""), ...(s.http_headers ? { headers: s.http_headers } : {}) };
      else if (s.command) out.mcpServers[name] = { type: "stdio", command: s.command, args: s.args ?? [] };
    }
    for (const [name, url] of Object.entries(bridged("claude", (n) => n in shared.servers || n in out.mcpServers))) out.mcpServers[name] = { type: "http", url };
  } catch {}
  if (off.size) {
    let plugins: Record<string, string> = {};
    try {
      plugins = sharedServers(cwd, undefined, undefined, { plugins: true, asWritten: true }).fromPlugin ?? {};
    } catch {}
    // (Its settings' own servers and your account's connectors come by themselves: their tools are kept from it.)
    const tool = (server: string) => `mcp__${server.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
    out.disallowedTools = [...new Set([...off].flatMap((n) => [n.replace(/ \(Claude\)$/, "")]).flatMap((n) => [tool(n), tool(`claude.ai ${n}`), ...(plugins[n] ? [tool(plugins[n])] : [])]))];
  }
  return out;
}
