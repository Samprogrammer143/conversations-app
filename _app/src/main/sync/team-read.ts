// The people of a workspace shared by a team, and the chats kept private on this PC, as the
// sync engine writes them (_sync/engine.mjs, "people" and "private chats"). Read only.

import fs from "node:fs";
import path from "node:path";
import { TAG_COLORS, type TagColor } from "../../shared/types";
import { isUuid, readDevices } from "./repo-read";

export interface Person {
  id: string;
  name: string;
  color: TagColor;
}

export interface TeamView {
  /** The workspace is a team's. */
  on: boolean;
  /** Names, people and following show: a team of more than one, and this PC knows whose it is. */
  active: boolean;
  /** Whose PC this is. */
  me: string | null;
  people: Map<string, Person>;
  /** Whose each PC is, by its name in lower case (null: two people's PCs share the name). */
  owners: Map<string, string | null>;
}

export const NO_TEAM: TeamView = { on: false, active: false, me: null, people: new Map(), owners: new Map() };

function readJson<T>(p: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8")) as T;
  } catch {
    return null;
  }
}

/** A name fit for one line of a list (the engine's cleanName). */
export const cleanPersonName = (v: unknown) =>
  typeof v === "string"
    ? v
        .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 40)
    : "";

export function readPeople(repoDir: string): Person[] {
  const dir = path.join(repoDir, "_shared", "people");
  const out: Person[] = [];
  let files: string[] = [];
  try {
    files = fs.readdirSync(dir);
  } catch {}
  for (const f of files) {
    const id = f.endsWith(".json") ? f.slice(0, -5) : null;
    if (!isUuid(id)) continue;
    const p = readJson<{ id?: string; name?: unknown; color?: unknown }>(path.join(dir, f));
    const name = cleanPersonName(p?.name);
    if (p?.id === id && name) out.push({ id, name, color: (TAG_COLORS as readonly unknown[]).includes(p.color) ? (p.color as TagColor) : "grey" });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export function readTeam(repoDir: string, syncDir: string): TeamView {
  const on = readJson<{ team?: unknown }>(path.join(repoDir, "_shared", "team.json"))?.team === true;
  const config = readJson<{ person?: unknown; machine?: unknown }>(path.join(syncDir, "config.json"));
  const me = isUuid(config?.person) ? config.person : null;
  if (!on && !me) return NO_TEAM;
  const people = new Map(readPeople(repoDir).map((p) => [p.id, p]));
  const owners = new Map<string, string | null>();
  for (const d of readDevices(repoDir)) {
    if (!isUuid(d.person)) continue;
    const name = d.name.toLowerCase();
    owners.set(name, owners.has(name) && owners.get(name) !== d.person ? null : d.person);
  }
  if (me && typeof config?.machine === "string") {
    const mine = config.machine.toLowerCase();
    if (!owners.has(mine)) owners.set(mine, me);
  }
  return { on, me, people, owners, active: on && !!me && people.has(me) && people.size > 1 };
}

export interface PrivateChat {
  at?: string;
  edits?: Record<string, unknown>;
  people?: unknown;
  /** Brought in with "Keep on this PC for now": private until you send it to GitHub (Settings > Sync & folders). */
  kept?: boolean;
}

/** The chats kept on this PC only, by id in lower case. null: the list is there and can't be read. */
export function readPrivate(syncDir: string): Record<string, PrivateChat> | null {
  const file = path.join(syncDir, "private.json");
  let any = false;
  for (const p of [file, `${file}.bak`]) {
    if (!fs.existsSync(p)) continue;
    any = true;
    const chats = readJson<{ chats?: unknown }>(p)?.chats;
    if (chats && typeof chats === "object" && !Array.isArray(chats)) return chats as Record<string, PrivateChat>;
  }
  return any ? null : {};
}

/** Who sent what of a chat (people.json beside its transcript). */
export interface Sent {
  startedBy: string | null;
  sent: Record<string, string[]>;
}

export function cleanSent(v: unknown): Sent {
  const p = v as { startedBy?: unknown; sent?: Record<string, unknown> } | null;
  const sent: Record<string, string[]> = {};
  for (const [who, ids] of Object.entries(p?.sent ?? {})) if (isUuid(who) && Array.isArray(ids)) sent[who] = ids.filter((x): x is string => typeof x === "string" && /^[0-9a-f]{8}$/.test(x));
  return { startedBy: isUuid(p?.startedBy) ? p.startedBy : null, sent };
}

export const readSent = (dir: string): Sent => cleanSent(readJson(path.join(dir, "people.json")));

/** Who sent the message with this uuid, as the chat's people.json says. */
export function sentBy(sent: Record<string, string[]>, uuid: string | null | undefined): string | null {
  if (!uuid) return null;
  const at = uuid.slice(0, 8).toLowerCase();
  for (const [who, ids] of Object.entries(sent)) if (ids.includes(at)) return who;
  return null;
}
