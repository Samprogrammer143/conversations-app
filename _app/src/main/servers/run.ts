// What a chat (or an agent) needs to have its program run on a server instead of this PC.

import { randomUUID } from "node:crypto";
import type { Options, SpawnedProcess } from "@anthropic-ai/claude-agent-sdk";
import { PC } from "../words";
import type { RemoteFolder } from "./index";
import type { RemoteProcess } from "./remote-process";

export const newKey = (engine: string) => `${engine}-${randomUUID()}`;

/** What a model on a server is told about where it is. */
export const onServerNote = (r: RemoteFolder) =>
  [
    `This chat works on the user's own server "${r.server.name}" (${r.server.info?.os ?? "Linux"}), reached over SSH, in ${r.path}. Commands, files and installed programs are the server's, not those of the user's ${PC}.`,
    `Pigeon and its built-in browser run on the user's ${PC}: a page the server offers on localhost isn't reachable from there unless the user forwards the port or it is public.`,
  ].join("\n");

/**
 * Claude Code on the server, for the Agent SDK. `from`: come back to the one that runs there.
 * `before`: done before it starts (the server's copy of the chat is brought up to date).
 */
export function claudeOn(r: RemoteFolder, o: { key: string; from?: "turn"; before?: () => Promise<void>; started?: (p: RemoteProcess) => void }): Pick<Options, "cwd" | "env" | "pathToClaudeCodeExecutable" | "spawnClaudeCodeProcess"> {
  return {
    cwd: r.path,
    env: {},
    pathToClaudeCodeExecutable: "claude",
    spawnClaudeCodeProcess: (s) => {
      // (A program with no ending may be taken for a script, to be run by a JavaScript runtime here.)
      const args = s.command === "claude" ? s.args : s.args.slice(s.args.indexOf("claude") + 1);
      // Only what the SDK itself tells Claude Code: never this PC's own settings, folders or keys.
      const env = Object.fromEntries(Object.entries(s.env).filter((e): e is [string, string] => typeof e[1] === "string" && /^CLAUDE_(CODE|AGENT)_/.test(e[0])));
      const p = r.program({ key: o.key, kind: "claude", tool: "claude", args, cwd: r.path, env, from: o.from }, o.before);
      s.signal.addEventListener("abort", () => p.kill("SIGTERM"), { once: true });
      o.started?.(p);
      return p as unknown as SpawnedProcess;
    },
  };
}

/** One of Pigeon's own tools, as an address the program on the server can use. */
export function offer(r: RemoteFolder, url: string | null | undefined, token?: string) {
  return url ? r.conn.offerTool(url, token) : null;
}

/**
 * A verdict that depends on which files there are: found out first which ones it asks about, then
 * whether the server has them. One that can't be found out counts as there (there is more to lose).
 */
export async function withExists<T>(r: RemoteFolder, judge: (exists: (p: string) => boolean) => T): Promise<T> {
  const asked = new Set<string>();
  judge((p) => (asked.add(p), true));
  if (!asked.size) return judge(() => true);
  const there = new Map(await Promise.all([...asked].slice(0, 50).map(async (p) => [p, await r.exists(p)] as const)));
  return judge((p) => there.get(p) ?? true);
}
