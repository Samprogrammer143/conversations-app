// Where a project's folder goes on this PC: the same place as on the other one, counted from your
// own folder (never another PC's full path, which can be another drive or another person's).

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** A place under your own folder, as names: ["Documents", "Work", "web"]. */
export type Place = string[];

const inside = (p: string, dir: string) => {
  const rel = path.relative(dir, p);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};
const real = (p: string): string => {
  // (The nearest part that is there, with its links followed; the rest as written.)
  const rest: string[] = [];
  for (let at = path.resolve(p); ; at = path.dirname(at)) {
    try {
      return path.join(fs.realpathSync.native(at), ...rest);
    } catch {
      if (path.dirname(at) === at) return path.resolve(p);
      rest.unshift(path.basename(at));
    }
  }
};
export const partOk = (n: unknown): n is string => typeof n === "string" && n.length > 0 && n.length <= 120 && !/[\\/:*?"<>|\u0000-\u001f]/.test(n) && !/^\.{1,2}$/.test(n) && !/[. ]$/.test(n) && !/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(n);

/** The folder as a place your other PCs understand (null: it isn't under your own folder). */
export function placeOf(folder: string, home = os.homedir(), env: NodeJS.ProcessEnv = process.env): Place | null {
  const rel = path.relative(path.resolve(home), path.resolve(folder));
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
  let parts = rel.split(path.sep);
  // Documents kept in OneDrive on this PC are plain Documents on another.
  const one = oneDrives(env).map((d) => path.relative(path.resolve(home), d).split(path.sep)).find((o) => o.length === 1 && o[0].toLowerCase() === parts[0].toLowerCase());
  if (one) parts = parts.slice(1);
  return parts.length && parts.every(partOk) ? parts : null;
}

export const oneDrives = (env: NodeJS.ProcessEnv = process.env) => [...new Set([env.OneDrive, env.OneDriveConsumer, env.OneDriveCommercial].filter((x): x is string => !!x).map((x) => path.resolve(x)))];
/** In a folder another program keeps in sync: two at once over the same files make copies of copies. */
export function syncedBy(folder: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const at = real(folder);
  if (oneDrives(env).some((d) => inside(at, real(d)) || inside(at, d))) return "OneDrive";
  const m = /(?:^|[\\/])(Dropbox|Google Drive|My Drive|iCloudDrive|Mobile Documents|CloudStorage)(?:[\\/]|$)/i.exec(at);
  return m ? (/^(mobile documents|iclouddrive)$/i.test(m[1]) ? "iCloud" : /drive|cloudstorage/i.test(m[1]) ? "Google Drive" : "Dropbox") : null;
}

/**
 * Where each project goes. No two get one place, and none goes into another's. `documents`: this
 * PC's own Documents folder (which can be inside OneDrive: then a folder of Pigeon's beside it).
 */
export function planPlaces(want: { id: string; name: string; place: Place | null }[], a: { home?: string; documents: string; env?: NodeJS.ProcessEnv; into?: string | null; taken?: (folder: string, id: string) => boolean }): Map<string, string> {
  const home = path.resolve(a.home ?? os.homedir());
  const usual = syncedBy(a.documents, a.env) ? path.join(home, "Pigeon") : a.documents;
  const out = new Map<string, string>();
  const used: string[] = [];
  const low = (p: string) => path.resolve(p).normalize("NFC").toLowerCase();
  for (const w of want) {
    // (One written down inside OneDrive on another PC: from there on it's the same.)
    const place = w.place && /^onedrive/i.test(w.place[0] ?? "") && w.place.length > 1 ? w.place.slice(1) : w.place;
    const name = nameFor(place?.at(-1) ?? w.name);
    let at = a.into ? path.join(a.into, name) : place?.every(partOk) ? path.join(home, ...place) : path.join(usual, name);
    // (Documents named in the place: this PC's own, wherever Windows has it.)
    if (!a.into && place?.[0]?.toLowerCase() === "documents" && place.length > 1 && place.every(partOk)) at = path.join(usual, ...place.slice(1));
    if (!a.into && (syncedBy(at, a.env) || !inside(path.resolve(at), home) || low(at) === low(home) || at.length > 200)) at = path.join(usual, name);
    const free = (p: string) => !used.some((u) => u === low(p) || inside(low(p), u) || inside(u, low(p))) && !a.taken?.(p, w.id);
    let to = at;
    // (Inside another project's folder no name is free: then the usual place, and at last one beside it.)
    for (let i = 2; !free(to); i++) to = i <= 50 ? `${at} ${i}` : i <= 100 ? path.join(usual, i === 51 ? name : `${name} ${i - 50}`) : path.join(home, "Pigeon projects", `${name} ${i - 100}`);
    
    used.push(low(to));
    out.set(w.id, to);
  }
  return out;
}
const nameFor = (n: string) => {
  const s = n.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "").slice(0, 80);
  return partOk(s) ? s : "Project";
};

/** A folder that is more than a project: nobody means to put all of it anywhere. */
export function tooWide(folder: string, home = os.homedir()): boolean {
  const at = real(folder);
  if (path.dirname(at) === at) return true;
  const h = real(home);
  if (inside(h, at)) return true; // home, or above it
  const from = path.relative(h, at).split(path.sep);
  if (from[0] === ".." || path.isAbsolute(from.join(path.sep))) return /^[a-z]:\\(windows|program files( \(x86\))?|programdata|users)(\\|$)/i.test(at);
  // Hidden folders and AppData are programs' own.
  if (/^(\.|appdata$|library$)/i.test(from[0])) return true;
  const places = /^(documents|desktop|downloads|pictures|music|videos|movies)$/i;
  if (from.length === 1) return places.test(from[0]) || /^onedrive/i.test(from[0]);
  return from.length === 2 && /^onedrive/i.test(from[0]) && places.test(from[1]);
}
