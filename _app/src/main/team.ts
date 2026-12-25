// Who uses a workspace, and which chats are kept private on this PC. The sync engine writes
// both (`team`, `private` in _sync/sync.mjs); here they are read, kept a moment, and changed.

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { TeamInfo } from "../shared/types";
import { displayRemote } from "./remote-display";
import { repoDir, syncDir } from "./paths";
import { encodeCwd } from "./resume-folder";
import { runEngineSerial } from "./sync/engine-bridge";
import { readDevices, readRepoTranscript } from "./sync/repo-read";
import { readPrivate, readTeam, type TeamView } from "./sync/team-read";

const KEEP_MS = 1500;
let seen: { at: number; view: TeamView } | null = null;
/** This window's workspace: its people, and whose PC this is. */
export function team(): TeamView {
  if (!seen || Date.now() - seen.at > KEEP_MS) seen = { at: Date.now(), view: readTeam(repoDir(), syncDir()) };
  return seen.view;
}
export const forgetTeam = () => void (seen = null);

let secret: { at: number; ids: Set<string> } | null = null;
/** The chats kept private on this PC, ids in lower case. (While the list can't be read: those known before, and those `indexed` says.) */
export function privateIds(indexed: () => string[] = () => []): Set<string> {
  if (secret && Date.now() - secret.at < KEEP_MS) return secret.ids;
  const list = readPrivate(syncDir());
  secret = { at: Date.now(), ids: list ? new Set(Object.keys(list).map((x) => x.toLowerCase())) : new Set([...(secret?.ids ?? []), ...indexed().map((x) => x.toLowerCase())]) };
  return secret.ids;
}
export const forgetPrivate = () => {
  if (secret) secret.at = 0;
};

/** The repository's page on GitHub; null for one that isn't there. */
export function repoPage(remote: string | null | undefined): string | null {
  const at = displayRemote(remote);
  return at && /^[^/\\\s:]+\/[^/\\\s:]+$/.test(at) && /github\.com/i.test(remote ?? "") ? `https://github.com/${at}` : null;
}

export interface TeamChange {
  team?: boolean;
  me?: string;
  name?: string;
  rename?: boolean;
}

/** What the window may ask to change, and nothing else. */
export function checkTeamChange(v: unknown): TeamChange | null {
  if (!v || typeof v !== "object") return null;
  const { team: on, me, name, rename } = v as Record<string, unknown>;
  const out: TeamChange = {};
  if (typeof on === "boolean") out.team = on;
  if (typeof me === "string" && /^[0-9a-f-]{36}$/i.test(me)) out.me = me;
  if (typeof name === "string" && name.trim() && name.length <= 200) out.name = name;
  if (rename === true) out.rename = true;
  return Object.keys(out).length ? out : null;
}

export interface WorkspaceAt {
  syncHome: string;
  claudeDir: string;
  remote: string | null;
}
const envOf = (w: WorkspaceAt | null): Record<string, string> => (w ? { CLAUDE_SYNC_HOME: w.syncHome, CLAUDE_CONFIG_DIR: w.claudeDir } : {});

export async function changeTeam(w: WorkspaceAt | null, change: TeamChange): Promise<{ ok: boolean; err?: string; code?: string }> {
  const data = Buffer.from(JSON.stringify(change), "utf8").toString("base64");
  const r = await runEngineSerial<{ ok: boolean; err?: string; code?: string }>(["team", "--json", "--data", data], { env: envOf(w), timeoutMs: 3 * 60_000 });
  forgetTeam();
  return r.ok ? { ok: true } : { ok: false, code: r.json?.code, err: r.json?.err ?? (r.stderr.split("\n")[0] || "That couldn't be saved") };
}

/** People of a workspace this window isn't in (one just added), or before the index is up. */
export function teamAt(w: WorkspaceAt): Omit<TeamInfo, "supported"> & { fresh: boolean } {
  const repo = path.join(w.syncHome, "repo");
  const view = readTeam(repo, w.syncHome);
  const devices = readDevices(repo);
  let mine = "";
  try {
    mine = String(JSON.parse(fs.readFileSync(path.join(w.syncHome, "config.json"), "utf8")).machine ?? "").toLowerCase();
  } catch {}
  return {
    on: view.on,
    active: view.active,
    me: view.me && view.people.has(view.me) ? { ...view.people.get(view.me)!, me: true } : null,
    people: [...view.people.values()].map((p) => ({ ...p, me: p.id === view.me, count: 0, pcs: devices.filter((d) => view.owners.get(d.name.toLowerCase()) === p.id).map((d) => d.name) })),
    repoUrl: repoPage(w.remote),
    // Nobody else's PC is in it: it has just been made.
    fresh: !view.on && !devices.some((d) => d.name.toLowerCase() !== mine),
  };
}

/**
 * A chat's transcript as a new chat of your own (Figma T9, "Work on a copy"): the same lines
 * under a new id, each saying which it was, so who sent what stays known. Returns the new id.
 */
export function copyTranscript(source: string, id: string, projects: string, folder: string): { id: string; file: string } {
  const next = randomUUID();
  const out: string[] = [];
  for (const line of readRepoTranscript(source).toString("utf8").split("\n")) {
    if (!line.trim()) continue;
    let j: Record<string, unknown>;
    try {
      j = JSON.parse(line);
    } catch {
      continue;
    }
    if (!j || typeof j !== "object" || j.type === "queue-operation") continue;
    if ("sessionId" in j) j.sessionId = next;
    if (typeof j.uuid === "string") j.forkedFrom = { sessionId: id, messageUuid: j.uuid };
    out.push(JSON.stringify(j));
  }
  if (!out.length) throw new Error("There's nothing in this chat to copy yet");
  const dir = path.join(projects, encodeCwd(folder));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${next}.jsonl`);
  fs.writeFileSync(file, out.join("\n") + "\n", { flag: "wx" });
  // (As old as the chat it came from: a file written just now looks like someone using it.)
  const { atime, mtime } = fs.statSync(source);
  if (Date.now() - mtime.getTime() < 10 * 60_000) mtime.setTime(Date.now() - 10 * 60_000);
  fs.utimesSync(file, atime, mtime);
  return { id: next, file };
}
