// The parts of your setup that are files: skills, commands, and what Claude remembers about each project.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { cwdMatchesFolder, encodeCwd } from "../../resume-folder";
import { readItem, safeName, type ItemFiles } from "../leftover-items";

export interface FoundFile {
  name: string;
  at: string;
  files: ItemFiles;
}
export interface FoundFiles {
  found: FoundFile[];
  left: { name: string; why: string }[];
}

/** Why one can't be read, without its path (that's a name on your PC, and it's shown). */
export function whyNot(e: unknown): string {
  const m = (e as Error).message ?? "";
  if (/link/.test(m)) return "It’s a link to somewhere else.";
  if (/too big/.test(m)) return "It’s too big.";
  return "A file in it can’t be read.";
}

const PROGRAM = /\.(sh|bash|zsh|fish|command|ps1|psm1|bat|cmd|vbs|js|mjs|cjs|jsx|ts|mts|cts|tsx|py|pyw|rb|pl|php|lua|go|rs|swift|applescript|scpt|exe|dll|com|msi|jar|app|dylib|so|bin|wasm)$/i;
/**
 * The files of a skill or command that are programs, by their names and how they begin; also a text
 * that has Claude Code run something as it's read (!`command`, or hooks of its own).
 */
export function runnable(files: ItemFiles, name: string): string[] {
  return Object.keys(files)
    .filter((f) => {
      const b = files[f];
      if (PROGRAM.test(f) || b.subarray(0, 2).toString("latin1") === "#!" || b.subarray(0, 2).toString("latin1") === "MZ" || b.subarray(0, 4).toString("latin1") === "\u007fELF") return true;
      if (!/\.md$/i.test(f || name)) return false;
      const text = b.toString("utf8").replace(/\r\n/g, "\n");
      return /!`[^`\n]+`|^```!/m.test(text) || /^hooks\s*:/m.test(/^\ufeff?---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? "");
    })
    .map((f) => f || name)
    .sort();
}

/** Pigeon's own /push and /pull, which it puts on every PC itself, with that PC's paths in them. */
const isPigeons = (name: string, files: ItemFiles) => /^(push|pull)$/i.test(name) && !!files["SKILL.md"]?.includes("sync.mjs");

/** Everything in the skills or commands folder: each entry is one item. */
export function readFolder(dir: string, kind: "skill" | "command"): FoundFiles {
  const out: FoundFiles = { found: [], left: [] };
  let list: fs.Dirent[];
  try {
    list = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") out.left.push({ name: kind === "skill" ? "Skills" : "Commands", why: "Their folder can’t be read." });
    return out;
  }
  const seen = new Set<string>();
  for (const e of list) {
    if (e.name.startsWith(".")) continue;
    // A skill is a folder; a command a .md file, or a folder of them.
    if (e.isFile() && (kind === "skill" || !/\.md$/i.test(e.name))) continue;
    if (!safeName(e.name)) {
      out.left.push({ name: e.name, why: "Windows can’t have a file with that name." });
      continue;
    }
    if (seen.has(e.name.toLowerCase())) {
      out.left.push({ name: e.name, why: "Another one has the same name but for its capitals." });
      continue;
    }
    seen.add(e.name.toLowerCase());
    const at = path.join(dir, e.name);
    try {
      const files = readItem(at);
      if (files && !(kind === "skill" && isPigeons(e.name, files))) out.found.push({ name: e.name, at, files });
    } catch (err) {
      out.left.push({ name: e.name, why: whyNot(err) });
    }
  }
  return out;
}

/** Where Claude keeps what it remembers about a project, by the project's folder on this PC. */
export function memoryDir(claudeDir: string, folder: string): string | null {
  const name = encodeCwd(folder);
  const all = path.join(claudeDir, "projects");
  if (name.length <= 200) return path.join(all, name, "memory");
  // (A long name is cut, with something of Claude Code's own after it: only one that is there already can be known.)
  try {
    const hits = fs.readdirSync(all).filter((d) => cwdMatchesFolder(folder, d));
    return hits.length === 1 ? path.join(all, hits[0], "memory") : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------ joining memory

const INDEX = "MEMORY.md";
const sum = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const linesOf = (b: Buffer | undefined) => (b?.toString("utf8") ?? "").replace(/\r\n/g, "\n").split("\n");
/** What an entry of the index is about: the file it points to; for any other line, the line itself. */
const about = (line: string) => /\]\(<?([^)>#\s]+\.md)>?(?:#[^)]*)?\)/i.exec(line)?.[1].replace(/^\.\//, "").toLowerCase() ?? line.trim();
const target = (line: string) => /\]\(<?([^)>#\s]+\.md)>?(?:#[^)]*)?\)/i.exec(line)?.[1].replace(/^\.\//, "") ?? null;

/** What both PCs last had: enough to tell who changed what since. */
export interface MemoryBase {
  index: string[];
  files: Record<string, string>;
}
export const memoryBase = (files: ItemFiles): MemoryBase => ({ index: linesOf(files[INDEX]), files: Object.fromEntries(Object.entries(files).filter(([n]) => n !== INDEX).map(([n, b]) => [n, sum(b)])) });

/**
 * Two PCs' memory of one project as one. Yours stays as it is; what only the other one has is
 * added, entry by entry, with the files the entries point to; what you removed since they last
 * agreed stays removed. An entry changed on both: yours stays, and the other's file is put beside it.
 */
export function joinMemory(here: ItemFiles, there: ItemFiles, base: MemoryBase | null, from: string): { files: ItemFiles; both: string[] } {
  const files: ItemFiles = { ...here };
  const both: string[] = [];
  const mine = new Map(Object.keys(here).map((n) => [n.toLowerCase(), n]));
  /** Entries whose file is the other PC's now. */
  const theirs = new Set<string>();
  for (const [name, body] of Object.entries(there)) {
    if (name === INDEX) continue;
    const at = mine.get(name.toLowerCase());
    const was = base?.files[name];
    if (!at) {
      // Removed here since, and not touched there: it stays removed.
      if (was !== undefined && was === sum(body)) continue;
      files[name] = body;
      theirs.add(name.toLowerCase());
    } else if (sum(here[at]) !== sum(body)) {
      if (was !== undefined && was === sum(here[at])) {
        files[at] = body;
        theirs.add(name.toLowerCase());
      } else if (was === undefined || was !== sum(body)) {
        const ext = path.posix.extname(name);
        files[`${name.slice(0, name.length - ext.length)} (from ${from.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").trim().replace(/[. ]+$/, "") || "another PC"})${ext}`] = body;
        both.push(name);
      }
    }
  }
  const raw = here[INDEX];
  const eol = raw?.includes("\r\n") ? "\r\n" : "\n";
  const out = raw ? linesOf(raw) : [];
  while (out.length && !out[out.length - 1].trim()) out.pop();
  const has = new Map<string, number>();
  out.forEach((l, i) => l.trim() && !has.has(about(l)) && has.set(about(l), i));
  const had = new Map((base?.index ?? []).filter((l) => l.trim()).map((l) => [about(l), l.trim()]));
  const names = new Set(Object.keys(files).map((n) => n.toLowerCase()));
  for (const l of linesOf(there[INDEX])) {
    if (!l.trim()) continue;
    const key = about(l);
    const i = has.get(key);
    if (i !== undefined) {
      // The same entry in other words: theirs only if yours is as it was, or its file came from there.
      if (out[i].trim() !== l.trim() && (had.get(key) === out[i].trim() || theirs.has(key))) out[i] = l;
      continue;
    }
    if (had.has(key) && !theirs.has(key)) continue;
    // Never an entry whose file isn't there.
    const to = target(l);
    if (to && !/^[a-z]+:/i.test(to) && !names.has(to.toLowerCase())) continue;
    has.set(key, out.length);
    out.push(l);
  }
  if (out.length) files[INDEX] = Buffer.from(out.join(eol) + eol, "utf8");
  return { files, both };
}

/** What is told apart in Compare: file by file, never what is in them (a skill can hold keys). */
export function compareFiles(here: ItemFiles, there: ItemFiles): { label: string; here: string | null; there: string | null; same: boolean }[] {
  const text = (b: Buffer) => (b.includes(0) ? null : linesOf(b).filter((l, i, a) => l || i < a.length - 1));
  return [...new Set([...Object.keys(here), ...Object.keys(there)])].sort().map((name) => {
    const [a, b] = [here[name], there[name]];
    const say = (x: Buffer | undefined, y: Buffer | undefined) => {
      if (!x) return null;
      const t = text(x);
      if (!t) return `${Math.max(1, Math.round(x.length / 1024))} KB`;
      const other = new Set(y ? (text(y) ?? []) : []);
      const only = t.filter((l) => l.trim() && !other.has(l)).length;
      return `${t.length} ${t.length === 1 ? "line" : "lines"}${y && only ? `, ${only} only here` : ""}`;
    };
    const same = !!a && !!b && JSON.stringify(text(a) ?? sum(a)) === JSON.stringify(text(b) ?? sum(b));
    return { label: name || "The file", here: say(a, b), there: say(b, a)?.replace("only here", "only there") ?? null, same };
  });
}
