// A chat you go on with here while its project's files are still on another PC (Figma F1): it works
// in an empty folder of the project's name until they come. Never the project's folder itself: what
// Claude makes there meanwhile is moved beside the real files once they're here, never over one.

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { MADE_DIRS } from "./classify";
import { partOk } from "./places";

export const waitingRoot = (dataDir: string) => path.join(dataDir, "follow", "waiting");

export function isWaiting(root: string, p: string | null | undefined): boolean {
  if (!p) return false;
  const rel = path.relative(path.resolve(root), path.resolve(p));
  return !!rel && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/** The project's own one. */
export const waitingFor = (root: string, id: string) => path.join(root, createHash("sha256").update(id).digest("hex").slice(0, 8));

/** It, made. (Its name is the project's: a chat is in a folder's project by the folder's name.) */
export function waitingFolder(root: string, id: string, label: string): string {
  const own = id.startsWith("folder:") ? id.slice("folder:".length) : label;
  const name = [label, own].find((n) => partOk(n) && (!id.startsWith("folder:") || n.toLowerCase() === own.toLowerCase())) ?? (partOk(own) ? own : "Project");
  const dir = path.join(waitingFor(root, id), name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** What was made while waiting, into the real folder. One whose name is taken there goes beside it. Answers how many. */
export function bringMade(root: string, id: string, to: string): number {
  const own = waitingFor(root, id);
  let n = 0;
  const walk = (from: string, at: string) => {
    for (const e of fs.readdirSync(from, { withFileTypes: true })) {
      const src = path.join(from, e.name);
      const dest = path.join(at, e.name);
      // (A repository begun there stays there: two of them never become one.)
      // (Nor what a tool made and makes again, like node_modules.)
      if (e.isSymbolicLink() || e.name === ".git" || (e.isDirectory() && MADE_DIRS.has(e.name.toLowerCase()))) continue;
      if (e.isDirectory()) {
        // (A file has that name there: the folder goes beside it.)
        const st = fs.lstatSync(dest, { throwIfNoEntry: false });
        walk(src, st && !st.isDirectory() ? free(dest) : dest);
        if (!fs.readdirSync(src).length) fs.rmdirSync(src);
        continue;
      }
      if (!e.isFile()) continue;
      fs.mkdirSync(at, { recursive: true });
      const same = fs.lstatSync(dest, { throwIfNoEntry: false });
      if (!(same?.isFile() && same.size === fs.statSync(src).size && fs.readFileSync(dest).equals(fs.readFileSync(src)))) {
        whole(src, same ? free(dest) : dest);
        n++;
      }
      fs.rmSync(src);
    }
  };
  for (const name of fs.existsSync(own) ? fs.readdirSync(own) : []) if (fs.statSync(path.join(own, name)).isDirectory()) walk(path.join(own, name), to);
  return n;
}
/**
 * A chat's transcript, from its stand-in's folder to the project's. One that is there already (from
 * GitHub meanwhile): the one that holds the other stays, else the newer; the other is set aside.
 */
export function bringTranscript(root: string, id: string, from: string, to: string): { aside: boolean } {
  const src = path.join(from, `${id}.jsonl`);
  const dest = path.join(to, `${id}.jsonl`);
  let kept = false;
  const aside = (p: string) => {
    const dir = path.join(root, "aside");
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(p, free(path.join(dir, `${id}-${path.basename(p)}`)));
    kept = true;
  };
  fs.mkdirSync(to, { recursive: true });
  // (Its agents' files first: once the chat itself has moved, nobody comes back for them.)
  mergeInto(path.join(from, id), path.join(to, id), aside);
  if (!fs.existsSync(dest)) fs.renameSync(src, dest);
  else {
    const [a, b] = [entries(src), entries(dest)];
    const has = (x: Set<string>, y: Set<string>) => [...y].every((e) => x.has(e));
    // (By when their last messages were written: a file's own time says only when it was downloaded.)
    const mine = has(a.ids, b.ids) || (!has(b.ids, a.ids) && a.last >= b.last);
    const [keep, other] = mine ? [a, b] : [b, a];
    if (!has(keep.ids, other.ids)) aside(mine ? dest : src);
    if (mine) fs.renameSync(src, dest);
    else fs.rmSync(src);
  }
  if (!fs.readdirSync(from).length) fs.rmdirSync(from);
  return { aside: kept };
}
/** A transcript's messages, by their ids, and when the last was written. */
function entries(file: string) {
  const ids = new Set<string>();
  let last = "";
  for (const l of fs.readFileSync(file, "utf8").split("\n")) {
    const id = /"uuid":"([^"]+)"/.exec(l)?.[1];
    if (!id) continue;
    ids.add(id);
    const at = /"timestamp":"([^"]+)"/.exec(l)?.[1] ?? "";
    if (at > last) last = at;
  }
  return { ids, last };
}
/** Files that aren't there yet move; of one that is, the longer stays, and the other too when it isn't only its beginning. */
function mergeInto(from: string, to: string, aside: (p: string) => void) {
  if (!fs.existsSync(from)) return;
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const [src, dest] = [path.join(from, e.name), path.join(to, e.name)];
    if (e.isDirectory()) mergeInto(src, dest, aside);
    else if (!fs.existsSync(dest)) fs.renameSync(src, dest);
    else {
      const [a, b] = [fs.readFileSync(src), fs.readFileSync(dest)];
      const [long, short] = a.length > b.length ? [a, b] : [b, a];
      if (!long.subarray(0, short.length).equals(short)) aside(long === a ? dest : src);
      if (long === a) fs.renameSync(src, dest);
      else fs.rmSync(src);
    }
  }
  fs.rmdirSync(from);
}
/** Copied under another name first: cut off halfway, no half file has the real one. */
function whole(src: string, dest: string) {
  const part = path.join(path.dirname(dest), `.pigeon-${createHash("sha256").update(dest).digest("hex").slice(0, 12)}.part`);
  fs.rmSync(part, { force: true });
  try {
    fs.copyFileSync(src, part, fs.constants.COPYFILE_EXCL);
    try {
      fs.linkSync(part, dest); // (never over one that's there)
    } catch (e) {
      // (A disk without links: looked at once more, then moved.)
      if ((e as NodeJS.ErrnoException).code === "EEXIST" || fs.lstatSync(dest, { throwIfNoEntry: false })) throw e;
      fs.renameSync(part, dest);
    }
  } finally {
    fs.rmSync(part, { force: true });
  }
}
function free(p: string): string {
  const { dir, name, ext } = path.parse(p);
  for (let i = 1; ; i++) {
    const to = path.join(dir, `${name} (made while waiting${i > 1 ? ` ${i}` : ""})${ext}`);
    if (!fs.existsSync(to)) return to;
  }
}
