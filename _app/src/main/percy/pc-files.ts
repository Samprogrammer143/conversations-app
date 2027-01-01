// Files on this PC, as Percy may look at them: a text, a picture, or what is in a folder. Only to read,
// and never where programs and people keep passwords, keys and settings. A path is looked at as it really
// is (links followed), and only a drive of this PC counts: a path on another machine would be asked for
// with your sign-in.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { holdsKeys } from "../../percy/policy.ts";
import type { FilePort, Picture } from "./ports.ts";

const NO_KEYS = "That is a place for passwords, keys or settings: you never look there.";
/** A text longer than this isn't one he could use. */
const MOST_BYTES = 20_000_000;
const MOST_PICTURE = 30_000_000;
const MOST_ENTRIES = 200;
const PICTURE = /\.(png|jpe?g|gif|webp|bmp)$/i;

/** Why he doesn't look there, or null. `real`: the path with its links followed. */
export function keptFrom(real: string, own: string[], home = os.homedir()): string | null {
  const under = (dir: string) => {
    const rel = path.relative(dir, real);
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  };
  const parts = real.split(/[\\/]/).filter(Boolean);
  if (holdsKeys(real) || parts.some((p) => p.startsWith(".") && !/^\.(github|vscode|env\.(example|sample|template))$/i.test(p))) return NO_KEYS;
  // (What programs keep about you: sign-ins, browsers, chats. Screenshots and the like land in Temp.)
  const temp = path.join(home, "AppData", "Local", "Temp");
  const rel = path.relative(temp, real);
  // (On a Mac each user's own is /var/folders/…/T.)
  const inTemp = rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel)) || /^(\/private)?\/(var\/folders\/[^/]+\/[^/]+\/T|tmp)(\/|$)/.test(real);
  if (own.some(under) || (!inTemp && [path.join(home, "AppData"), path.join(home, "Library")].some(under))) return NO_KEYS;
  if (/^[a-z]:\\(windows|programdata)(\\|$)/i.test(real) || /^\/(etc|private|var|root|proc|sys)(\/|$)/.test(real) && !inTemp) return "That belongs to the system: you don't look there.";
  return null;
}

export function pcFiles(d: { /** His own, and the app's. */ own: () => string[]; /** A picture, small enough to be shown to a model. */ picture: (file: string) => Picture | null; home?: string }): FilePort {
  const home = d.home ?? os.homedir();
  const followed = (p: string) => {
    try {
      return fs.realpathSync.native(p);
    } catch {
      return p;
    }
  };
  // (Both as given and as they really are: a folder can have a short name, or be a link.)
  const kept = (at: string) => keptFrom(at, d.own(), home) ?? keptFrom(at, d.own().map(followed), followed(home));
  const real = (given: string): string | { err: string } => {
    const p = given.trim().replace(/^["']|["']$/g, "").replace(/^~(?=[\\/]|$)/, home);
    if (/^[\\/]{2}/.test(p) || /^[a-z]{2,}:/i.test(p) || !path.isAbsolute(p) || p.includes("\0")) return { err: "Give the whole path of something on this PC." };
    const as = path.resolve(p);
    try {
      const at = fs.realpathSync.native(as);
      if (/^[\\/]{2}/.test(at)) return { err: "That is on another machine." };
      const no = kept(as) ?? kept(at);
      return no ? { err: no } : at;
    } catch {
      return { err: kept(as) ?? "There is no such file or folder." };
    }
  };
  return {
    open(given, from, max) {
      const file = real(given);
      if (typeof file !== "string") return file;
      try {
        const s = fs.statSync(file);
        if (s.isDirectory()) return { err: "That is a folder." };
        if (!s.isFile()) return { err: "That is no file to read." };
        if (PICTURE.test(file)) {
          const picture = s.size > MOST_PICTURE ? null : d.picture(file);
          return picture ? { picture } : { err: "That picture can’t be opened." };
        }
        if (s.size > MOST_BYTES) return { err: "That file is too long to read." };
        const raw = fs.readFileSync(file);
        const wide = raw[0] === 0xff && raw[1] === 0xfe;
        if (!wide && raw.subarray(0, 8000).includes(0)) return { err: "That isn’t a text or a picture, so it can’t be read here." };
        const text = raw.toString(wide ? "utf16le" : "utf8").replace(/^\ufeff/, "");
        return { text: text.slice(from, from + max), length: text.length };
      } catch (e) {
        return { err: `It can’t be opened (${(e as NodeJS.ErrnoException).code ?? "no reason given"}).` };
      }
    },
    list(given) {
      const dir = real(given);
      if (typeof dir !== "string") return dir;
      try {
        const all = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => !kept(path.join(dir, e.name)));
        const entries = all.flatMap((e) => {
          try {
            const s = fs.statSync(path.join(dir, e.name));
            return [{ name: e.name, folder: s.isDirectory(), size: s.size, at: s.mtimeMs }];
          } catch {
            return [];
          }
        });
        entries.sort((a, b) => b.at - a.at);
        return { entries: entries.slice(0, MOST_ENTRIES), more: Math.max(0, entries.length - MOST_ENTRIES) };
      } catch (e) {
        return { err: (e as NodeJS.ErrnoException).code === "ENOTDIR" ? "That is a file, not a folder." : "It can’t be opened." };
      }
    },
  };
}
