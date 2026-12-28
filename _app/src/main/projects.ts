// Projects: folders on this PC whose chats sit together (Figma "First run & projects", A3 to A5).
// A project is in the sidebar from the moment it's added, before its first chat, under its own
// name, with the folder it's in. Its id is the sync's (projectIdForCwd): the repository's address,
// or "folder:<name>" for a folder with no repository.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { projectIdForCwd } from "./sync/repo-read";
import type { OnServer } from "./servers";

export const isFolderId = (id: string) => id.startsWith("folder:") && id !== "folder:_home";

const same = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const inside = (p: string, dir: string) => {
  const rel = path.relative(path.resolve(dir), path.resolve(p));
  return !!rel && !rel.startsWith("..") && !path.isAbsolute(rel);
};

/** A folder as it's shown: from your own folder on ("Documents\Pigeon"), in full outside it. */
export function shownPath(p: string, home = os.homedir()): string {
  if (same(p, home)) return "Your home folder";
  return inside(p, home) ? path.relative(path.resolve(home), path.resolve(p)) : path.resolve(p);
}

/** What the sidebar needs to know about projects, besides their chats. */
export interface ProjectView {
  /** Added on this PC (they show with no chats too), newest first. */
  added: string[];
  /** Folder projects with a row of their own; chats in any other folder aren't in a project. */
  own: Set<string>;
  /** The names shown instead of the one in the id. */
  labels: Record<string, string>;
  /** Those that are folders on your servers. */
  servers?: Record<string, OnServer>;
  /** Those whose files Pigeon keeps on every PC. */
  saved?: Set<string>;
  /** What the workspace keeps of each project, the same on every PC (shared-projects.ts). */
  records?: Map<string, ProjectRecord>;
}

/** A project as the workspace keeps it: its name, group and place in the list go to all your PCs. */
export interface ProjectRecord {
  id: string;
  /** null: its folder's name. */
  name: string | null;
  group: string | null;
  order: number | null;
  /** Where its folder is, as names under your own folder; null: outside it, or not known. */
  place: string[] | null;
  /** Its repository's address, when it has one. */
  repo: string | null;
  /** false: taken off the list. */
  shown: boolean;
  /** Where its chats are instead: the project it was combined with; NO_PROJECT, taken off the list with its chats. */
  into?: string | null;
}

/** Where a project's chats are: the project it was combined with, and that one's in turn; else itself. */
export function leadsTo(id: string, records: ReadonlyMap<string, Pick<ProjectRecord, "into">> | undefined): string {
  const way = [id];
  for (;;) {
    const next = records?.get(way[way.length - 1])?.into;
    if (!next) return way[way.length - 1];
    const at = way.indexOf(next);
    // (Two PCs that each combined them the other way round: every PC picks the same one.)
    if (at >= 0) return way.slice(at).sort()[0];
    way.push(next);
  }
}

/** What a chat's project is when you say it has none. */
export const NO_PROJECT = "folder:_home";

/** A project's folder is one this PC only used for a moment (a temporary folder). */
const isTemp = (p: string) => same(p, os.tmpdir()) || inside(p, os.tmpdir());

export function projectView(a: { added: string[]; names: Record<string, string>; folders: Record<string, string>; generic: (p: string) => boolean; exists?: (p: string) => boolean; servers?: Record<string, OnServer>; records?: Map<string, ProjectRecord> }): ProjectView {
  const exists = a.exists ?? ((p: string) => fs.existsSync(p));
  const stays = (id: string) => leadsTo(id, a.records) === id;
  const records = [...(a.records?.values() ?? [])].filter((r) => r.shown && r.id !== NO_PROJECT && stays(r.id));
  const added = [...a.added.filter(stays), ...records.sort((x, y) => (x.order ?? Infinity) - (y.order ?? Infinity) || x.id.localeCompare(y.id)).map((r) => r.id).filter((id) => !a.added.includes(id))];
  const own = new Set(added.filter(isFolderId));
  const labels: Record<string, string> = {};
  // (One that's only on another PC has its folder's real name there.)
  for (const r of a.records?.values() ?? []) if (isFolderId(r.id) && r.place?.length) labels[r.id] = r.place[r.place.length - 1];
  for (const [id, f] of Object.entries(a.folders)) {
    if (!isFolderId(id)) continue;
    // (The id has the name in small letters, without spaces.)
    labels[id] = path.basename(path.resolve(f)) || id.slice("folder:".length);
    if (!own.has(id) && stays(id) && !a.generic(f) && !isTemp(f) && exists(f)) own.add(id);
  }
  const there: Record<string, string> = {};
  for (const [id, s] of Object.entries(a.servers ?? {})) {
    there[id] = s.name;
    if (!s.gone) own.add(id);
  }
  const given: Record<string, string> = {};
  for (const r of a.records?.values() ?? []) if (r.name) given[r.id] = r.name;
  return { added, own, labels: { ...labels, ...there, ...a.names, ...given }, servers: a.servers, records: a.records };
}

/** Why a name can't be a project's (null: it can). Its folder gets the same name. */
export function nameProblem(name: string): string | null {
  if (!name) return "Give it a name.";
  if (name.length > 80) return "That name is too long.";
  if (/[<>:"/\\|?*\u0000-\u001f]/.test(name)) return 'A name can’t have any of these: \\ / : * ? " < > |';
  if (/^\.+$/.test(name) || /[. ]$/.test(name)) return "A name can’t end with a dot.";
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(name)) return "Windows keeps that name for itself. Choose another.";
  return null;
}

export type Added = { ok: true; id: string; folder: string } | { ok: false; err: string };

/** Makes a new project's empty folder. `known`: where the projects this PC knows are. */
export function createProject(parent: string, rawName: unknown, known: Record<string, string>, labels: Record<string, string>, home = os.homedir()): Added {
  const name = String(rawName ?? "").replace(/\s+/g, " ").trim();
  const problem = nameProblem(name);
  if (problem) return { ok: false, err: problem };
  const folder = path.join(parent, name);
  if (fs.existsSync(folder)) return { ok: false, err: `There’s already a folder called “${name}” there. Choose another name, or open that folder instead.` };
  // Asked before anything is made: the id a folder of that name would get there.
  const at = projectIdForCwd(folder, home);
  if (!same(at.top, folder)) return { ok: false, err: `That place is part of another project (${path.basename(at.top)}). Choose another.` };
  // (One whose folder has gone doesn't keep the name.)
  const other = known[at.projectId];
  if (other && !same(other, folder) && fs.existsSync(other)) return { ok: false, err: `That name is the same as, or too close to, another project’s: “${labels[at.projectId] ?? path.basename(other)}”. Choose another name.` };
  try {
    fs.mkdirSync(folder, { recursive: true });
  } catch (e) {
    return { ok: false, err: `The folder couldn’t be made: ${(e as NodeJS.ErrnoException).code === "EACCES" || (e as NodeJS.ErrnoException).code === "EPERM" ? "there’s no permission to write there" : (e as Error).message}.` };
  }
  return { ok: true, id: at.projectId, folder };
}

/**
 * The project a folder belongs to. `other`: this PC already has that project somewhere else (a second
 * copy of a repository, a folder of the same name, a folder inside it), so a chat there names its folder.
 */
export function projectFor(folder: string, known: Record<string, string>, home = os.homedir()): { id: string; top: string; other: boolean } {
  const { projectId, top } = projectIdForCwd(folder, home);
  const at = known[projectId];
  const there = at && fs.existsSync(at) ? at : top;
  return { id: projectId, top, other: !same(there, folder) };
}
