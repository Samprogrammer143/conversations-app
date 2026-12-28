// Skills, commands, Claude's memory, .env files and the like coming to a PC that may have some
// already. Each shared item carries the fingerprints of the versions it has had, so a copy left
// behind on a PC can be told from one that was changed there:
// - the same: nothing to do;
// - an earlier version: brought up to date (the old one kept in a backup, and it can be undone);
// - anything else: this PC keeps its own, and you're asked. Never guessed from dates.

import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

/** An item's files by their path in it ("" for an item that is one file). */
export type ItemFiles = Record<string, Buffer>;

export interface SharedItem {
  /** null: removed on another PC. */
  now: string | null;
  /** Fingerprints of the versions before. */
  before: string[];
}

export type Decision =
  | "nothing"
  /** Not here: it comes. */
  | "bring"
  /** An earlier version is here. */
  | "update"
  /** Only this PC has it, or this PC's is the newer one: it can go to the others. */
  | "offer"
  /** Removed elsewhere, and unchanged here since the PCs last agreed. */
  | "remove"
  /** Two different ones: this PC's stays, and you choose. */
  | "ask";

/** Text files Git and OneDrive change the line endings of, which doesn't make another version. Any other file is compared byte for byte. */
const TEXT = /\.(md|mdx|markdown|txt|json|jsonc|json5|ya?ml|toml|ini|cfg|conf|csv|tsv|xml|html?|css|scss|less|js|mjs|cjs|jsx|ts|mts|cts|tsx|py|rb|pl|php|lua|go|rs|java|kt|swift|c|h|cc|cpp|hpp|cs|sh|bash|zsh|fish|ps1|psm1|bat|cmd|sql|graphql|svg|vue|svelte|tex|rst|adoc|env(\..+)?|gitignore|gitattributes|editorconfig)$/i;
const plain = (name: string, b: Buffer) => (!TEXT.test(name) || b.includes(0) ? b : Buffer.from(b.toString("latin1").replace(/\r\n/g, "\n"), "latin1"));

/** `as`: the item's own name, for one that is a single file. */
export function fingerprint(files: ItemFiles, as = ""): string {
  const h = createHash("sha256");
  for (const name of Object.keys(files).sort()) {
    const body = plain(name || path.basename(as), files[name]);
    h.update(`${Buffer.byteLength(name)}:${name}:${body.length}:`).update(body);
  }
  return h.digest("hex");
}

/**
 * `agreed`: the version this PC and the others last had in common, null on a PC that never
 * synced this (all it has are leftovers).
 */
export function decide(here: string | null, there: SharedItem | null, agreed: string | null): Decision {
  if (!there) return here ? "offer" : "nothing";
  if (here === there.now) return "nothing";
  if (there.now === null) {
    if (!here) return "nothing";
    if (agreed === here) return "remove";
    // Left over from before: it's never removed for you, nor sent back to the PCs that removed it.
    return there.before.includes(here) ? "nothing" : "ask";
  }
  // Removed here since the PCs last agreed: it doesn't come back by itself.
  if (!here) return agreed ? (agreed === there.now ? "nothing" : "ask") : "bring";
  // Changed here only, since the PCs last agreed. (Also when it was put back to an earlier version on purpose.)
  if (agreed !== null && agreed === there.now) return "offer";
  const at = there.before.indexOf(here);
  if (at < 0) return "ask";
  if (agreed === null || agreed === here) return "update";
  // This PC had a newer one than what's here now: a step back you took, not an old copy. (One that
  // isn't in the list any more can't be told, so it's asked about.)
  const had = there.before.indexOf(agreed);
  return had >= 0 && had < at ? "update" : "ask";
}

/** What an item becomes when it changes. */
export function nextShared(there: SharedItem | null, now: string | null): SharedItem {
  if (!there) return { now, before: [] };
  if (there.now === now) return there;
  const before = [...there.before, ...(there.now ? [there.now] : [])].filter((h) => h !== now);
  return { now, before: [...new Set(before)].slice(-200) };
}

/** A list both PCs added to (memory's index): this PC's lines as they are, then the others' it lacks. */
export function joinLines(here: string, there: string): string {
  const eol = here.includes("\r\n") ? "\r\n" : "\n";
  const lines = (s: string) => s.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n");
  const mine = here.trim() ? lines(here) : [];
  const has = new Set(mine.map((l) => l.trim()));
  const more = there.trim() ? lines(there).filter((l) => l.trim() && !has.has(l.trim())) : [];
  return mine.concat(more).join(eol) + eol;
}

// ------------------------------------------------------------ on disk

/** A name from another PC that stays inside the item on Windows and on a Mac. */
export function safeName(name: string): boolean {
  if (name === "") return true;
  if (name.length > 400 || /[\\:*?"<>|\u0000-\u001f]/.test(name)) return false;
  return name.split("/").every((p) => p !== "" && !/^\.{1,2}$/.test(p) && !/[. ]$/.test(p) && !/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(p) && p.toLowerCase() !== ".git");
}

const OWN = [".git", "node_modules"];
/** What says which packages belong in node_modules. */
const LOCKS = ["package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb"];
const MAX_FILES = 2000;
const MAX_BYTES = 50 * 1024 * 1024;
const KEEP_DAYS = 30;

interface Found {
  /** Its files, with "/" between folders. */
  files: { name: string; at: string; size: number; exec: boolean }[];
  /** Folders in it that are only this PC's: installed packages, its git history. */
  own: string[];
}
/** What an item is made of, by looking only (nothing is read before it's known to fit). */
function walkItem(at: string): Found {
  const found: Found = { files: [], own: [] };
  let bytes = 0;
  const walk = (dir: string, rel: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const name = rel ? `${rel}/${e.name}` : e.name;
      if (OWN.includes(e.name) && (e.isDirectory() || e.isSymbolicLink() || e.name === ".git")) {
        found.own.push(name);
        continue;
      }
      if (e.isSymbolicLink()) throw new Error("There's a link to somewhere else in it.");
      if (e.isDirectory()) {
        walk(path.join(dir, e.name), name);
        continue;
      }
      if (!e.isFile() || /^(\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(e.name)) continue;
      const st = fs.lstatSync(path.join(dir, e.name));
      bytes += st.size;
      found.files.push({ name, at: path.join(dir, e.name), size: st.size, exec: (st.mode & 0o111) !== 0 });
      if (bytes > MAX_BYTES || found.files.length > MAX_FILES) throw new Error("It's too big.");
    }
  };
  walk(at, "");
  return found;
}

/**
 * An item as it is here (null: not here). One with nothing in it but installed packages is here
 * too: it has no files, and isn't null. Throws for one that can't be taken whole: a link in it, or too big.
 */
export function readItem(at: string): ItemFiles | null {
  const st = fs.lstatSync(at, { throwIfNoEntry: false });
  if (!st) return null;
  if (st.isSymbolicLink()) throw new Error("It's a link to somewhere else.");
  if (st.isFile()) {
    if (st.size > MAX_BYTES) throw new Error("It's too big.");
    return { "": fs.readFileSync(at) };
  }
  if (!st.isDirectory()) throw new Error("It isn't a file or a folder.");
  const { files, own } = walkItem(at);
  const out: ItemFiles = {};
  let bytes = 0;
  for (const f of files) {
    out[f.name] = fs.readFileSync(f.at);
    // (It may have grown since it was looked at.)
    if ((bytes += out[f.name].length) > MAX_BYTES) throw new Error("It's too big.");
  }
  return files.length || own.length ? out : null;
}

/** Which of an item's files are programs (a Mac's executable bit). Windows has none, so there it's always empty. */
export function programsIn(at: string): string[] {
  if (process.platform === "win32") return [];
  const st = fs.lstatSync(at, { throwIfNoEntry: false });
  if (!st || st.isSymbolicLink()) return [];
  if (st.isFile()) return st.mode & 0o111 ? [""] : [];
  return walkItem(at).files.filter((f) => f.exec).map((f) => f.name).sort();
}

interface Step {
  at: string;
  /** The fingerprint of the one that was there (null: there was none). */
  was: string | null;
  /** Where the one that was there goes. */
  kept: string;
  /** Beside its place, for a moment: the new one, the old one, and one that is being cleared away. */
  staged: string;
  aside: string;
  gone: string;
  /** What Pigeon put there (null: it was removed). */
  put: string | null;
}
interface Note {
  v: 2;
  id: string;
  when: string;
  done: boolean;
  /** Everything was as expected, so places are being changed: before this, none has been. */
  started?: boolean;
  steps: Step[];
}

export interface Change {
  at: string;
  files: ItemFiles | null;
  /** Its fingerprint when it was decided on (null: it wasn't there). */
  expect: string | null;
  /** Which of its files are programs. */
  programs?: string[];
}

const BUSY = "Pigeon is already changing something. Try again in a moment.";
const isThere = (p: string) => !!fs.lstatSync(p, { throwIfNoEntry: false });
/** What is at a place now: its fingerprint, null for nothing, "?" for something that can't be read whole. */
function look(at: string, as = at): string | null {
  try {
    const f = readItem(at);
    // (An empty folder reads as nothing there, but it's in the way of what comes.)
    return f ? fingerprint(f, as) : isThere(at) ? "empty" : null;
  } catch {
    return "?";
  }
}
const isAt = (now: string | null, want: string | null) => now === want || (want === null && now === "empty");

/**
 * Changes made together, each with the old one kept for 30 days. Cut off half way (the PC lost
 * power), the next start puts back what was there: `recover`. `undo` does the same later. Neither
 * ever removes anything but what Pigeon itself put there: whatever else is found in a place by then
 * is kept beside it.
 */
export class Changes {
  constructor(private backups: string) {}

  /**
   * One at a time, in every copy of the app: a database's own lock, which the operating system
   * lets go of if this process ends, and never takes from one that is only slow.
   */
  private alone<T>(busy: T, fn: () => T): T {
    fs.mkdirSync(this.backups, { recursive: true });
    const db = new DatabaseSync(path.join(this.backups, "lock.db"));
    try {
      try {
        db.exec("PRAGMA busy_timeout = 3000; BEGIN EXCLUSIVE");
      } catch {
        return busy;
      }
      return fn();
    } finally {
      db.close();
    }
  }

  private file = (id: string) => path.join(this.backups, id, "changes.json");
  /** Written twice, each with its own sum: a half written one is never believed, nor the only one. */
  private write(n: Note) {
    const body = JSON.stringify(n);
    const text = JSON.stringify({ sum: createHash("sha256").update(body).digest("hex"), body });
    for (const f of [this.file(n.id), `${this.file(n.id)}.copy`]) {
      const fd = fs.openSync(`${f}.tmp`, "w");
      try {
        fs.writeSync(fd, text);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      move(`${f}.tmp`, f);
    }
  }

  /**
   * `expect`: each one's fingerprint when it was decided on. One that has changed since (you, or
   * Claude, wrote to it meanwhile) stops everything, and what was changed before it is put back.
   */
  apply(list: Change[]): { ok: true; id: string } | { ok: false; err: string; changed?: string } {
    const places = list.map((c) => path.resolve(c.at).toLowerCase());
    if (new Set(places).size !== places.length) return { ok: false, err: "The same place twice." };
    if (places.some((a) => places.some((b) => a !== b && a.startsWith(b.endsWith(path.sep) ? b : b + path.sep)))) return { ok: false, err: "One of the places is inside another." };
    for (const c of list) {
      const names = Object.keys(c.files ?? {});
      if (!names.every(safeName)) return { ok: false, err: "A file in it has a name that isn't allowed." };
      // (Two names that are one file on Windows; a file that is also a folder.)
      const low = names.map((n) => n.toLowerCase());
      if (new Set(low).size !== low.length || (names.length > 1 && names.includes("")) || low.some((n) => low.some((m) => m.startsWith(`${n}/`)))) return { ok: false, err: "Two files in it have the same name." };
    }
    try {
      return this.alone<ReturnType<Changes["apply"]>>({ ok: false, err: BUSY }, () => this.change(list));
    } catch (e) {
      return { ok: false, err: (e as Error).message };
    }
  }

  private change(list: Change[]): ReturnType<Changes["apply"]> {
    const id = `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`;
    const note: Note = { v: 2, id, when: new Date().toISOString(), done: false, steps: [] };
    const stop = (at: string) => {
      this.back(note);
      return { ok: false as const, err: "It changed meanwhile.", changed: at };
    };
    try {
      fs.mkdirSync(path.join(this.backups, id), { recursive: true });
      list.forEach((c, i) => {
        // Made whole beside its place first (the same disk, so putting it there is one step).
        const beside = (what: string) => path.join(path.dirname(c.at), `.${path.basename(c.at)}.pigeon-${id.slice(-8)}-${i}${what}`);
        note.steps.push({ at: c.at, was: c.expect, kept: path.join(this.backups, id, String(i)), staged: beside(""), aside: beside("-old"), gone: beside("-gone"), put: c.files ? fingerprint(c.files, c.at) : null });
      });
      this.write(note);
      list.forEach((c, i) => {
        if (!c.files) return;
        const { staged } = note.steps[i];
        fs.mkdirSync(path.dirname(c.at), { recursive: true });
        // (One with no files is a folder all the same.)
        if (!("" in c.files)) fs.mkdirSync(staged, { recursive: true });
        for (const [name, body] of Object.entries(c.files)) {
          const f = name ? path.join(staged, ...name.split("/")) : staged;
          fs.mkdirSync(path.dirname(f), { recursive: true });
          const program = c.programs?.includes(name) || body.subarray(0, 2).toString("latin1") === "#!";
          fs.writeFileSync(f, body, { mode: program ? 0o755 : 0o644 });
        }
      });
      for (const s of note.steps) if (!isAt(look(s.at), s.was)) return stop(s.at);
      note.started = true;
      this.write(note);
      for (const [i, c] of list.entries()) {
        const s = note.steps[i];
        // Looked at again right before it's moved, and once more where nobody writes to it by its name.
        if (!isAt(look(s.at), s.was)) return stop(s.at);
        if (isThere(s.at)) {
          move(s.at, s.aside);
          if (!isAt(look(s.aside, s.at), s.was)) return stop(s.at);
          keep(s);
        }
        if (!c.files) continue;
        if (isThere(s.at)) return stop(s.at);
        move(s.staged, s.at);
        if (s.was !== null && !("" in c.files)) keepOwn(s.kept, s.at);
      }
      note.done = true;
      this.write(note);
      return { ok: true, id };
    } catch (e) {
      const err = (e as Error).message;
      try {
        this.back(note);
      } catch {
        // Tried again at the next start (recover).
      }
      return { ok: false, err };
    }
  }

  /** Puts back what was there. Safe to cut off and start again. Gives what else was found there, under its new name. */
  private back(n: Note): string[] {
    const beside: string[] = [];
    for (const [i, s] of [...n.steps.entries()].reverse()) {
      // (A copy being put back when this was cut off.)
      const again = `${s.staged}-back`;
      clear(again);
      clear(s.gone);
      const now = look(s.at);
      if (s.was !== null && n.started && now !== s.was) {
        // A kept one counts only when what is in it is what was there.
        const aside = look(s.aside, s.at) === s.was;
        if (aside || look(s.kept, s.at) === s.was) {
          if (!aside) copyWhole(s.kept, again);
          if (now !== null) {
            if (now === s.put || now === "empty") this.away(n, i, s);
            else {
              const to = besideName(s.at);
              move(s.at, to);
              beside.push(to);
            }
          }
          move(aside ? s.aside : again, s.at);
        }
      } else if (s.was === null && n.started && s.put && now === s.put && !isThere(s.staged)) this.away(n, i, s);
      clear(s.staged);
      // (Still there only if it isn't what was expected: written to in the moment it was moved.)
      if (isThere(s.aside)) {
        if (!isThere(s.at)) move(s.aside, s.at);
        else if (look(s.aside, s.at) === s.was) clear(s.aside, s.gone);
        else {
          const to = besideName(s.at);
          move(s.aside, to);
          beside.push(to);
        }
      }
    }
    // (The kept copies stay for their 30 days.)
    n.done = true;
    n.steps = [];
    this.write(n);
    return beside;
  }

  /** What Pigeon put there leaves its place. Not deleted: packages may have been installed in it since. */
  private away(n: Note, i: number, s: Step) {
    let to = path.join(this.backups, n.id, `${i}-new`);
    for (let k = 2; isThere(to); k++) to = path.join(this.backups, n.id, `${i}-new-${k}`);
    move(s.at, s.gone);
    try {
      fs.renameSync(s.gone, to);
    } catch {
      copyWhole(s.gone, to);
      clear(s.gone);
    }
  }

  private read(id: string): Note | null {
    for (const f of [this.file(id), `${this.file(id)}.copy`]) {
      try {
        const { sum, body } = JSON.parse(fs.readFileSync(f, "utf8")) as { sum: string; body: string };
        const n = JSON.parse(body) as Note;
        if (createHash("sha256").update(body).digest("hex") === sum && n.v === 2 && n.id === id && Array.isArray(n.steps)) return n;
      } catch {}
    }
    return null;
  }
  private ids(): string[] {
    try {
      return fs.readdirSync(this.backups, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
    } catch {
      return [];
    }
  }

  /** At the start: anything cut off half way is put back as it was, and copies kept for 30 days go. */
  recover(now = Date.now()): number {
    return this.alone(0, () => {
      let cut = 0;
      for (const id of this.ids()) {
        const n = this.read(id);
        if (n && !n.done) {
          this.back(n);
          cut++;
        }
        const when = n ? Date.parse(n.when) : (fs.statSync(path.join(this.backups, id), { throwIfNoEntry: false })?.mtimeMs ?? now);
        if (now - when > KEEP_DAYS * 86_400_000) clear(path.join(this.backups, id));
      }
      return cut;
    });
  }

  /** Puts back what was there. One you've changed since is left alone, and named. `beside`: something that got there meanwhile, under its new name. */
  undo(id: string): { ok: boolean; left: string[]; beside?: string[] } {
    return this.alone<ReturnType<Changes["undo"]>>({ ok: false, left: [] }, () => {
      const n = this.read(id);
      if (!n?.done || !n.steps.length) return { ok: false, left: [] };
      const left: string[] = [];
      n.steps = n.steps.filter((s) => {
        if (look(s.at) === s.put) return true;
        left.push(s.at);
        return false;
      });
      // Written down as not done, so a cut off undo is carried on with at the next start.
      n.done = false;
      this.write(n);
      const beside = this.back(n);
      return { ok: true, left, ...(beside.length ? { beside } : {}) };
    });
  }
}

/** A free name beside a place: "post (kept)", "post (kept 2).md". */
function besideName(at: string): string {
  const ext = path.extname(at);
  const base = at.slice(0, at.length - ext.length);
  for (let k = 1; ; k++) {
    const to = `${base} (kept${k > 1 ? ` ${k}` : ""})${ext}`;
    if (!isThere(to)) return to;
  }
}

/** Removes something of Pigeon's own. `via`: under this name first, so one half removed is never taken for a whole one. */
function clear(at: string, via?: string) {
  if (!isThere(at)) return;
  if (via) {
    move(at, via);
    at = via;
  }
  fs.rmSync(at, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

/** The old one goes to the backups: moved there in one step, or (another disk) copied, checked, and only then removed. */
function keep(s: Step) {
  try {
    fs.renameSync(s.aside, s.kept);
  } catch {
    copyWhole(s.aside, s.kept);
    if (look(s.kept, s.at) !== look(s.aside, s.at)) throw new Error("A copy of what is there couldn't be kept.");
    clear(s.aside, s.gone);
  }
}

/** A copy that is on the disk, not only on its way there, when this returns. */
function copyWhole(from: string, to: string) {
  fs.cpSync(from, to, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
  const files = fs.lstatSync(to).isFile() ? [to] : walkItem(to).files.map((f) => f.at);
  for (const f of files) {
    const fd = fs.openSync(f, "r+");
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  }
}

/**
 * What is only this PC's stays with the item: its git history, and its installed packages when they
 * are the ones the new version wants too. (Others are in the kept copy, and are installed again.)
 */
function keepOwn(old: string, now: string) {
  const wants = (dir: string) => LOCKS.concat("package.json").map((f) => {
    try {
      return plain(f, fs.readFileSync(path.join(dir, f))).toString("base64");
    } catch {
      return "";
    }
  });
  for (const own of walkItem(old).own) {
    const parts = own.split("/");
    const name = parts.pop()!;
    const from = path.join(old, ...parts);
    const to = path.join(now, ...parts);
    if (!fs.lstatSync(to, { throwIfNoEntry: false })?.isDirectory()) continue;
    if (name === "node_modules") {
      const [a, b] = [wants(from), wants(to)];
      // The lockfile decides; without one, what package.json asks for.
      const locked = LOCKS.some((_, i) => a[i] || b[i]);
      if (LOCKS.some((_, i) => a[i] !== b[i]) || (!locked && a.at(-1) !== b.at(-1))) continue;
    }
    fs.cpSync(path.join(from, name), path.join(to, name), { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
  }
}

function move(from: string, to: string) {
  for (let i = 0; ; i++) {
    try {
      return fs.renameSync(from, to);
    } catch (e) {
      if (i >= 10 || !["EPERM", "EBUSY", "EACCES"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50 * (i + 1));
    }
  }
}
