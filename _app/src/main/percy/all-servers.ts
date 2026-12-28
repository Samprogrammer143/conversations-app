// Every MCP server you have on this PC, for Percy: yours for all projects, and each project's own.
// A name two projects use for different servers gets the project's name after it.
//
// Each goes the way a chat of yours reaches it, so that one sign-in is his too: a shared web server
// through the app's hub; a web server that signs in (and a plugin's) through Claude Code, which
// holds that sign-in; a program on this PC, a server on this PC and one with a key of its own
// directly. Without Claude Code on this PC they all go directly.

import fs from "node:fs";
import type { ClaudeServer, SharedServers } from "../codex/mcp.ts";
import type { OwnServer } from "./apps.ts";

export interface AllServers {
  hub: Record<string, { id: string; url: string }>;
  own: Record<string, OwnServer>;
  claude: Record<string, ClaudeServer>;
  /** The projects one is set up in, by its name here (none: it is yours for all projects). */
  places: Record<string, string[]>;
}
export interface Place {
  cwd: string;
  /** The project's name (null: yours, for all projects). */
  label: string | null;
}

const KEY = /^(authorization|x-api-key|api-key|cookie)$/i;
const onThisPc = (url: string) => {
  try {
    return /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
};

export function allServers(places: Place[], d: { shared: (cwd: string) => SharedServers; hubbed: (cwd: string) => AllServers["hub"]; direct?: (url: string) => boolean; exists?: (p: string) => boolean; /** Claude Code is on this PC. */ claude?: () => boolean }): AllServers {
  const out: AllServers = { hub: {}, own: {}, claude: {}, places: {} };
  const withClaude = d.claude?.() ?? false;
  const seen = new Map<string, string>();
  const taken = new Set<string>();
  const nameFor = (name: string, label: string | null, what: unknown): string | null => {
    const key = `${name}\n${JSON.stringify(what)}`;
    const had = seen.get(key);
    if (had !== undefined) {
      if (label && out.places[had] && !out.places[had].includes(label)) out.places[had].push(label);
      return null;
    }
    let n = name;
    for (let i = 1; taken.has(n); i++) n = `${name} (${label ?? "all projects"}${i > 1 ? ` ${i}` : ""})`;
    taken.add(n);
    seen.set(key, n);
    if (label) out.places[n] = [label];
    return n;
  };
  for (const { cwd, label } of places) {
    if (!(d.exists ?? fs.existsSync)(cwd)) continue;
    let shared: SharedServers;
    try {
      shared = d.shared(cwd);
    } catch {
      continue;
    }
    const hubbed = d.hubbed(cwd);
    const written = shared.asWritten ?? {};
    // (A plugin's web server: your Claude chats have it from the plugin, with a sign-in of its own.)
    const plugged = (name: string) => (withClaude && shared.servers[name]?.url ? shared.fromPlugin?.[name] : undefined);
    for (const [name, h] of Object.entries(hubbed)) {
      if (plugged(name)) continue;
      const n = nameFor(name, label, h.id);
      if (n) out.hub[n] = h;
    }
    for (const [name, c] of Object.entries(written)) {
      if (hubbed[name] && !plugged(name)) continue;
      const n = nameFor(name, label, c);
      if (n) out.claude[plugged(name) ?? n] = c;
    }
    for (const [name, s] of Object.entries(shared.servers)) {
      const plug = plugged(name);
      if ((hubbed[name] && !plug) || written[name]) continue;
      const n = nameFor(name, label, s);
      if (!n) continue;
      const web = s.url ? { type: "http" as const, url: s.url, ...(s.http_headers ? { headers: s.http_headers } : {}) } : null;
      // Claude Code holds its sign-in: a plugin's, one that only lets apps it knows in, and any other
      // on the web that comes with no key of its own.
      const signsIn = !!web && withClaude && !onThisPc(web.url) && !Object.keys(s.http_headers ?? {}).some((h) => KEY.test(h));
      if (web && plug) out.claude[plug] = web;
      else if (web && (d.direct?.(web.url) || signsIn)) out.claude[n] = web;
      else out.own[n] = s.command ? { ...s, cwd } : s;
    }
  }
  return out;
}
