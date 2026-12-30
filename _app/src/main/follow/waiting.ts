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
/** Copied under another name first: cut off halfway, no half file has the real one. */
function whole(src: string, dest: string) {
  const part = path.join(path.dirname(dest), `.${createHash("sha256").update(dest).digest("hex").slice(0, 12)}.pigeon-part`);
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
