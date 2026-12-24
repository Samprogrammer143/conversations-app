// What a server answers, as what it should be. The program there is Pigeon's own, but the machine is
// not this one: a broken or hostile server must not get anything odd into the app. Anything that
// isn't as it should be is left out, or is an error the asker already knows how to show.

import type { ServerInfo, ServerTool } from "../../shared/types";

const TOOLS: ServerTool[] = ["claude", "codex", "agy"];
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const text = (v: unknown, max = 300): string | null => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, max) : null);
/** A whole path from the top, with nothing in it that isn't seen. */
const place = (v: unknown): string | null => (typeof v === "string" && v.startsWith("/") && v.length < 4096 && !/[\u0000-\u001f\u007f]/.test(v) ? v : null);
const odd = () => new Error("The server’s answer made no sense. Try again.");

const tools = (v: unknown) => Object.fromEntries(TOOLS.map((t) => [t, obj(v)[t] === true])) as Record<ServerTool, boolean>;

export function infoOf(v: unknown): { os: string; user: string; home: string; claudeDir: string; tools: Record<ServerTool, boolean>; bypassBlocked: boolean } {
  const r = obj(v);
  const home = place(r.home);
  if (!home) throw odd();
  return { os: text(r.os, 80) ?? "Linux", user: text(r.user, 80) ?? "", home, claudeDir: place(r.claudeDir) ?? `${home}/.claude`, tools: tools(r.tools), bypassBlocked: r.bypassBlocked === true };
}

export function signedInOf(v: unknown): NonNullable<ServerInfo["setup"]["signedIn"]> {
  const r = obj(v);
  return Object.fromEntries(TOOLS.filter((t) => r[t] && typeof r[t] === "object").map((t) => [t, { in: obj(r[t]).in === true, who: text(obj(r[t]).who, 200) }])) as NonNullable<ServerInfo["setup"]["signedIn"]>;
}

export function installedOf(v: unknown): { failed: Partial<Record<ServerTool, string>>; tools: Record<ServerTool, boolean> } {
  const failed = obj(obj(v).failed);
  return { failed: Object.fromEntries(TOOLS.filter((t) => failed[t]).map((t) => [t, text(failed[t]) ?? "It couldn’t be installed."])), tools: tools(obj(v).tools) };
}

export function foldersOf(v: unknown): { path: string; up: string | null; git: boolean; folders: { name: string; git: boolean }[] } {
  const r = obj(v);
  const at = place(r.path);
  if (!at) throw odd();
  const list = Array.isArray(r.folders) ? r.folders.slice(0, 500).map(obj) : [];
  return { path: at, up: place(r.up), git: r.git === true, folders: list.filter((f) => typeof f.name === "string" && f.name && !/[/\u0000-\u001f\u007f]/.test(f.name)).map((f) => ({ name: f.name as string, git: f.git === true })) };
}

export interface Program {
  key: string;
  kind: string;
  busy: boolean;
  waiting: boolean;
  ended: boolean;
  quietMs: number;
}
export const programsOf = (v: unknown): Program[] =>
  (Array.isArray(v) ? v.slice(0, 1000).map(obj) : [])
    .filter((p) => typeof p.key === "string" && /^[\w-]{1,100}$/.test(p.key))
    .map((p) => ({ key: p.key as string, kind: text(p.kind, 20) ?? "", busy: p.busy === true, waiting: p.waiting === true, ended: p.ended === true, quietMs: typeof p.quietMs === "number" && p.quietMs >= 0 ? p.quietMs : 0 }));

export function putOf(v: unknown): { path: string; dir: string } {
  const [p, dir] = [place(obj(v).path), place(obj(v).dir)];
  if (!p || !dir) throw odd();
  return { path: p, dir };
}
