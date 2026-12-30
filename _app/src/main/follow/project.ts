// One project's files, the same on every PC (Figma P5, P5b, S4b). A sync looks at every file here,
// at what GitHub has, and at what the two last agreed on, and then moves each file by itself.
//
// Two kinds of project:
// - "saved": Pigeon keeps its files. Ordinary ones go to a private repository of its own, private
//   and very big ones, locked, to the one repository for those.
// - "own": it has a repository already. Nothing is ever committed there or pushed; only its key files
//   (.env), and those you lock, travel, locked. (Git is told, in this copy's own list, not to show them.)

import fs from "node:fs";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { Bare, run, type Put, type Tree } from "./bare";
import { BIG, Changed, hashOf, keyFile, type Kind, look, mayGoUp, type OutWhy, type PrivateWhy, walk, type Walked } from "./classify";
import { besideName, compare, type Ids, joinText, safePath, sameName, type Step, tooManyGone } from "./compare";
import { type Kept, rename, whole } from "./kept";
import { bringPieces, type Piece, PieceError, type Releases, sendPieces } from "./pieces";
import { type GitHub, type Repo, Repos, slug } from "./repos";
import { newName, type PersonalStore, seal, type ShelfChange, type ShelfEntry, standingText, unseal } from "./store";

/** "in": not left out (any more), whatever it's a copy of. Whether it's private is still looked at. */
export type Choice = "ordinary" | "private" | "out" | "in";

/** What your PCs share about a project (kind "project", by its id). */
export interface ProjectRecord {
  v: 1;
  name: string;
  mode: "saved" | "own";
  /** Where Pigeon saves its ordinary files. */
  repo: Repo | null;
  /** Your own word on a file, by path; it goes over Pigeon's guess. */
  choices: Record<string, Choice>;
  /** Stopped: no PC saves it any more. */
  off?: boolean;
  /** The PC it was added from: its files are the first ones (thisPc). */
  by?: string;
  /** All of those first files are up. Until then no other PC has it whole. */
  whole?: boolean;
  /** Very big: another PC gets it only when you ask there. */
  huge?: boolean;
  /** About how much it is, for the PCs it comes to by itself (missing: an older Pigeon added it, so it isn't known). */
  bytes?: number;
  /** Saved again in this repository after the one before was gone: the versions of those before that the PC which did it had, newest first (their ids, cut short). */
  after?: string[];
}
const short = (id: string) => id.slice(0, 12);
/** A locked file (kind "files:<project>", by its path). */
interface Locked {
  v: 1;
  /** null: removed. */
  hash: string | null;
  /** The versions before, for telling an old copy from a changed one. */
  before: string[];
  size: number;
  kind: "private" | "big";
  why: PrivateWhy | null;
  exec?: boolean;
  raw?: { name: string; key: string };
  pieces?: Piece[];
  /** The repository its pieces are in: when that's gone, so are they. */
  in?: number;
  /** Removed with your yes, when many were: your other PCs don't ask again. */
  meant?: boolean;
  /** Pieces of versions before, kept 30 days. */
  old?: { at: string; ids: number[] }[];
}
/** A very big file on its way up (kind "coming:<project>"). */
interface Coming {
  size: number;
  /** The PC that sends it (thisPc). */
  by?: string;
}

export interface Seen {
  size: number;
  mtimeMs: number;
  hash: string;
  why: PrivateWhy | null;
  /** You were shown it like this as one that goes up, before the project was added. */
  shown?: boolean;
}
interface State {
  v: 1;
  /** What this PC and GitHub last agreed on. */
  base: Record<string, string>;
  seen: Record<string, Seen>;
  /** How much each ordinary file has added to the repository. */
  churn: Record<string, number>;
  /** Files of this PC's own: never compared again. */
  separate: string[];
  /** Pieces up, of a file still going: sealed. */
  going?: string;
  /** Set once everything has arrived here the first time. */
  arrived?: boolean;
  /** You added it from this very folder, or said it's the same project. */
  mine?: boolean;
  /** Its first files go up from here (false: they don't, whatever the record says). */
  first?: boolean;
  /** GitHub's newest version when it was last looked at: the next one is made on top of it. */
  tip?: string;
  /** The version up to which everything has been taken in here. */
  done?: string;
  /** The files you said may go, until they have. */
  yes?: string[];
  /** Which repository that was. */
  repo?: number;
  /** What was agreed about the repository before this one, and its newest version, until this one is all taken in. */
  old?: { base: Record<string, string>; tip?: string; done?: string; repo?: number };
  /** What was locked then: gone from there without a word isn't "removed". */
  locked: string[];
  /** The files you left out, to know them again under another name. `gone`: that was looked at. */
  outs: Record<string, { size: number; mtimeMs: number; hash?: string; gone?: boolean }>;
}

export interface FileView {
  path: string;
  size: number;
  kind: Kind;
  why: PrivateWhy | null;
  /** You chose it. */
  chosen: boolean;
}
export interface Preview {
  files: FileView[];
  out: { path: string; why: OutWhy; dir: boolean }[];
  /** Files that couldn't be read just now, with the reason. */
  waiting: { path: string; why: string }[];
}

export type Outcome = {
  did: "synced" | "stopped" | "waiting";
  /** Why it stopped or waits, in plain words. */
  why?: string;
  /** Try again by itself after this long (null: only when something changes, or you act). */
  again?: number | null;
  up: number;
  took: number;
  removed: number;
  /** Another PC's version put beside yours. */
  beside: string[];
  /** Key files that differ on two PCs: yours stays until you choose. */
  asks: { path: string; pc: string }[];
  waiting: { path: string; why: string }[];
  /** Files this PC can't hold (a name Windows doesn't take). */
  cant: { path: string; why: string }[];
  /** Very big files another PC is still sending. */
  coming: { path: string; size: number; pc: string }[];
  /** So many files are gone that Pigeon asks first: from this PC, or from GitHub. */
  gone?: number;
  goneFrom?: "here" | "there";
  /** same: is this folder that project? again: GitHub's copy isn't as Pigeon left it, is it saved afresh from here? first: the other PC hasn't sent it yet, does it go up from here? */
  ask?: "same" | "again" | "first";
  /** Locked files here whose locked copy can't be opened any more: this PC's can be saved instead. */
  lost: string[];
  /** Locked now, but earlier versions of them are still in the repository. */
  before: string[];
};

export interface ProjectHost {
  id: string;
  folder: string;
  /** Pigeon's own folder for all of this. */
  dir: string;
  store: PersonalStore;
  gh: GitHub;
  kept: Kept;
  pc(): string;
  /** A chat is working in there: nothing is taken in now. */
  busy(): boolean;
  /** Locked files may go up: there are two ways in (a recovery phrase, or a second PC). */
  safe(): boolean;
  told?(p: { path: string; bytes: number; size: number; way: "up" | "down" }): void;
  signal?: AbortSignal;
  log?(s: string): void;
  /** Tests: smaller. */
  big?: number;
  quietMs?: number;
}

const BATCH = 200 * 1024 * 1024;
const TURNS = 8;
/** Said in a version that takes many files away on purpose, so your other PCs don't ask again. */
const MEANT = "You said these files may go.";
export const SENDING = "Your other PC is still sending its first files.";
export const NOT_SURE = (name: string) => `A project called ${name} is saved from your other PC, and some files here are different. Is it the same project?`;
export const WRITTEN_TO = "It’s being written to.";
export const nothing = (): Omit<Outcome, "did"> => ({ up: 0, took: 0, removed: 0, beside: [], asks: [], waiting: [], cant: [], coming: [], before: [], lost: [] });
const DAY = 24 * 60 * 60_000;
const MUCH = 300 * 1024 * 1024;
const recordOf = (e: ShelfEntry | undefined) => (e ? (e.value as Locked) : null);
export const projectKey = (id: string) => createHash("sha256").update(id).digest("hex").slice(0, 24);

/** This copy of Pigeon, told apart from your others (their names can be the same). */
export function thisPc(dir: string): string {
  const f = path.join(dir, "this-pc");
  try {
    const id = fs.readFileSync(f, "utf8").trim();
    if (/^[0-9a-f]{16}$/.test(id)) return id;
  } catch {}
  const id = randomBytes(8).toString("hex");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(f, id);
  return id;
}

/** Raised to leave a sync with something to say. */
class Stop extends Error {
  constructor(
    message: string,
    readonly again: number | null,
    readonly more: Pick<Outcome, "gone" | "goneFrom" | "ask"> = {},
  ) {
    super(message);
  }
}
/** What GitHub has of one locked file can't be opened. */
class Torn extends Error {}
const TORN = "What GitHub has of it isn’t whole. It comes once the PC that has it is on.";
/** Why one file couldn't be written here just now (null: it's not about that file). `never`: it can't be here at all. */
function notNow(e: unknown): { why: string; never?: boolean } | null {
  if (e instanceof Torn) return { why: TORN };
  if (e instanceof Changed || /^It changed meanwhile/.test((e as Error).message)) return { why: WRITTEN_TO };
  const code = (e as NodeJS.ErrnoException).code ?? "";
  if (["EPERM", "EACCES", "EBUSY", "EROFS", "EISDIR", "ENOTDIR", "ENOTEMPTY", "EEXIST", "ETXTBSY"].includes(code)) return { why: "It’s read-only here, or another program has it open." };
  if (["ENAMETOOLONG", "EINVAL"].includes(code)) return { why: "Its name can’t be used on this PC.", never: true };
  return code === "EFBIG" ? { why: "This disk can’t hold a file that big.", never: true } : null;
}

export class Project {
  readonly key: string;
  private repos: Repos;
  /** Its repository as GitHub says it is now: the only address anything is sent to. */
  private at: Repo | null = null;
  /** Files that changed while they were being sent: they wait for the next sync, and the rest goes. */
  private hold = new Map<string, string>();
  /** Names already written as another PC has them (once: a disk that won't isn't asked again and again). */
  private renamed = new Set<string>();
  private mended = false;
  constructor(private h: ProjectHost) {
    this.key = projectKey(h.id);
    this.repos = new Repos(h.gh);
  }

  private stateFile = () => path.join(this.h.dir, "projects", `${this.key}.json`);
  state(): State {
    const none: State = { v: 1, base: {}, seen: {}, churn: {}, separate: [], locked: [], outs: {} };
    const read = (f: string): State | null => {
      try {
        const s = JSON.parse(fs.readFileSync(f, "utf8")) as State & { folder: string };
        // (The project is in another folder now: what was agreed was about the old one.)
        return s.v === 1 && s.base && path.resolve(s.folder) === path.resolve(this.h.folder) ? { ...none, ...s } : none;
      } catch (e) {
        return (e as NodeJS.ErrnoException).code === "ENOENT" ? none : null;
      }
    };
    // Damaged: the copy before; without either, every file is compared afresh, which loses nothing.
    return read(this.stateFile()) ?? read(`${this.stateFile()}.bak`) ?? none;
  }
  private save(s: State) {
    const f = this.stateFile();
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const tmp = `${f}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ ...s, folder: path.resolve(this.h.folder) }), { mode: 0o600 });
    if (fs.existsSync(f)) fs.copyFileSync(f, `${f}.bak`);
    fs.renameSync(tmp, f);
  }

  async record(): Promise<{ rec: ProjectRecord; rev: number } | null> {
    const e = (await this.h.store.read("project")).get(this.h.id);
    return e ? { rec: e.value as ProjectRecord, rev: e.rev } : null;
  }

  // ------------------------------------------------------------ looking

  /** Which of these git already keeps (a project with its own repository). */
  private async tracked(): Promise<Set<string>> {
    const r = await run(this.h.folder, ["ls-files", "-z"], { env: { GIT_OPTIONAL_LOCKS: "0" } });
    if (!r.ok) throw new Stop("Its own repository couldn’t be read.", 10 * 60_000);
    return new Set(r.out.toString("utf8").split("\0").filter(Boolean));
  }
  /** What the project's own .gitignore says isn't worth keeping. */
  private async ignored(): Promise<(p: string) => boolean> {
    const none = path.join(this.h.dir, "empty.git");
    const ask = async () => {
      await new Bare(none, () => null).ready();
      return run(this.h.folder, [`--git-dir=${none}`, `--work-tree=${this.h.folder}`, "-c", "core.bare=false", "ls-files", "-z", "--others", "--ignored", "--exclude-per-directory=.gitignore", "--directory"]);
    };
    let r = await ask();
    if (!r.ok) {
      // (It's only there to ask with: a damaged one is made again.)
      fs.rmSync(none, { recursive: true, force: true, maxRetries: 3 });
      r = await ask();
    }
    // Never "nothing is ignored" because git couldn't say: what you keep out of it would go up.
    if (!r.ok) throw new Stop("What the project leaves out couldn’t be read.", 10 * 60_000);
    const files = new Set<string>();
    const dirs: string[] = [];
    for (const p of r.out.toString("utf8").split("\0")) if (p.endsWith("/")) dirs.push(p); else if (p) files.add(p);
    return (p) => files.has(p) || dirs.some((d) => p.startsWith(d));
  }

  /** How many files it has and how big they are, without reading them. */
  async measure(): Promise<{ files: number; bytes: number }> {
    const w = await walk(this.h.folder);
    const ignored = await this.ignored();
    const files = w.files.filter((f) => !ignored(f.path) || keyFile(f.path));
    return { files: files.length, bytes: files.reduce((s, f) => s + f.size, 0) };
  }

  /**
   * Every file, and where it goes. Reads only what changed since the last look. `fresh`: files no
   * other PC knows yet; one of those that is a file you locked or left out, moved, renamed or
   * copied, is treated as that one was (`same`: to be written down as your choice for it).
   */
  async look(mode: ProjectRecord["mode"], choices: Record<string, Choice>, s: State, fresh: { is(p: string): boolean; secrets: Set<string> } = { is: () => false, secrets: new Set() }): Promise<Preview & { seen: Map<string, Seen & { exec: boolean }>; same: Record<string, Choice>; ours: Walked["ours"] }> {
    let w: Awaited<ReturnType<typeof walk>>;
    try {
      w = await walk(this.h.folder);
    } catch (e) {
      throw new Stop(fs.existsSync(this.h.folder) ? `A folder in it couldn’t be read (${(e as NodeJS.ErrnoException).code ?? "unknown"}).` : "Its folder isn’t there.", 10 * 60_000);
    }
    const [tracked, ignored] = await Promise.all([mode === "own" ? this.tracked() : new Set<string>(), mode === "saved" ? this.ignored() : () => false]);
    const files: FileView[] = [];
    const out: Preview["out"] = w.out;
    const waiting: Preview["waiting"] = [];
    const seen = new Map<string, Seen & { exec: boolean }>();
    const big = this.h.big ?? BIG;
    const same: Record<string, Choice> = {};
    const paths = new Set(w.files.map((e) => e.path));
    const stamp = (e: { size: number; mtimeMs: number }) => `${e.size}|${e.mtimeMs}`;
    const stamps = new Map<string, Choice>();
    /** The left out ones by size, with what's in them when that's known. */
    const outs = new Map<number, (string | undefined)[]>();
    /** Yours, and gone since the last look: moved, renamed, or removed. */
    const missing: { path: string; stamp: string; hash?: string }[] = [];
    for (const kind of ["out", "private"] as const)
      for (const [p, c] of Object.entries(choices)) {
        const was = c !== kind ? undefined : kind === "out" ? s.outs[p] : s.seen[p];
        if (!was?.size) continue;
        stamps.set(stamp(was), kind);
        if (kind === "out") outs.set(was.size, [...(outs.get(was.size) ?? []), was.hash]);
        if (!paths.has(p) && !s.outs[p]?.gone) missing.push({ path: p, stamp: stamp(was), hash: was.hash });
      }
    /** The new files that are one of yours again: each stands for one that's gone, not for its copies too. */
    const found: { stamp: string; hash?: string }[] = [];
    const strangers: FileView[] = [];
    const staying = new Set<string>();
    /** What's in the private ones here, as it was at the last look and as it is now. */
    const secrets = new Set([...fresh.secrets, ...Object.entries(s.seen).filter(([p, l]) => l.size && choices[p] !== "ordinary" && (l.why || choices[p] === "private")).map(([, l]) => l.hash)]);
    for (const e of w.files) {
      let choice: Choice | undefined = choices[e.path];
      // (You saw it go up, or brought it back: it isn't left out for being the same as one that is.)
      const shown = s.seen[e.path];
      const stays = choice === "in" || (!!shown?.shown && stamp(shown) === stamp(e));
      if (choice === "in") choice = undefined;
      const isNew = !choice && e.size > 0 && fresh.is(e.path) && !tracked.has(e.path);
      if (isNew) {
        const as = stamps.get(stamp(e));
        if (as && !(as === "out" && stays)) (choice = same[e.path] = as), found.push({ stamp: stamp(e) });
      }
      if (choice === "out") {
        const was = s.outs[e.path];
        const hash = was && stamp(was) === stamp(e) ? was.hash : e.size && e.size <= big ? await look(this.h.folder, e).then((l) => l.hash, () => undefined) : undefined;
        s.outs[e.path] = { size: e.size, mtimeMs: e.mtimeMs, ...(hash ? { hash } : {}) };
      }
      if (this.hold.has(e.path)) {
        waiting.push({ path: e.path, why: this.hold.get(e.path)! });
        continue;
      }
      if (mode === "own") {
        // Only keys, and what you lock. What git keeps already is git's.
        if (tracked.has(e.path) || !(choice === "private" || (keyFile(e.path) && choice !== "out"))) continue;
      } else if (choice === "out") {
        out.push({ path: e.path, why: "you", dir: false });
        continue;
      } else if (!choice && ignored(e.path) && !keyFile(e.path)) {
        out.push({ path: e.path, why: "ignored", dir: false });
        continue;
      }
      if (!safePath(e.path)) {
        out.push({ path: e.path, why: "name", dir: false });
        continue;
      }
      let l = s.seen[e.path];
      if (!l || l.size !== e.size || l.mtimeMs !== e.mtimeMs) {
        // (One that's being written all the time waits until it has been quiet.)
        if (e.size > big && Date.now() - e.mtimeMs < (this.h.quietMs ?? 2 * 60_000)) {
          waiting.push({ path: e.path, why: WRITTEN_TO });
          continue;
        }
        try {
          const r = await look(this.h.folder, e);
          l = s.seen[e.path] = { size: e.size, mtimeMs: e.mtimeMs, hash: r.hash, why: r.why };
        } catch (err) {
          const c = (err as NodeJS.ErrnoException).code;
          waiting.push({ path: e.path, why: err instanceof Changed ? WRITTEN_TO : c === "EBUSY" || c === "EPERM" || c === "EACCES" ? "Another program has it open." : "It couldn’t be read." });
          continue;
        }
      }
      if (isNew && !choice) {
        if (!stays && outs.get(e.size)?.some((h) => !h || h === l.hash)) {
          same[e.path] = "out";
          found.push({ stamp: stamp(e), hash: l.hash });
          out.push({ path: e.path, why: "you", dir: false });
          continue;
        }
        if (secrets.has(l.hash)) choice = same[e.path] = "private";
        if (choice) found.push({ stamp: stamp(e), hash: l.hash });
      }
      seen.set(e.path, { ...l, exec: e.exec });
      const isPrivate = choice === "private" || (choice !== "ordinary" && !!l.why) || mode === "own";
      const kind: Kind = e.size > big || (!isPrivate && (s.churn[e.path] ?? 0) > MUCH) ? "big" : isPrivate ? "private" : "ordinary";
      const f: FileView = { path: e.path, size: e.size, kind, why: choice === "private" ? "you" : l.why, chosen: !!choice };
      files.push(f);
      if (isNew && !choice && !l.why) strangers.push(f);
      if (stays) staying.add(e.path);
    }
    // (One that was read after its copy, or changed since the last look.)
    for (const f of files) if (f.size && f.why && choices[f.path] !== "ordinary") secrets.add(seen.get(f.path)!.hash);
    const outNow = new Set(Object.entries(s.outs).filter(([p, o]) => choices[p] === "out" && paths.has(p) && o.hash).map(([, o]) => o.hash!));
    for (const f of strangers) {
      const h = seen.get(f.path)!.hash;
      if (outNow.has(h) && !staying.has(f.path)) {
        same[f.path] = "out";
        files.splice(files.indexOf(f), 1);
        seen.delete(f.path);
        out.push({ path: f.path, why: "you", dir: false });
      } else if (secrets.has(h)) same[f.path] = "private";
    }
    // One of yours is gone, and something new could be it, renamed and changed: not sure, so it's locked.
    if (mode === "saved")
      for (const m of missing) {
        const { basename: name, dirname: dir, extname: ext } = path.posix;
        const named = strangers.filter((f) => sameName(name(f.path)) === sameName(name(m.path)));
        const at = found.findIndex((f) => f.stamp === m.stamp || (!!m.hash && f.hash === m.hash));
        if (at >= 0) found.splice(at, 1);
        if (at >= 0 && !named.length) continue;
        for (const f of named.length ? named : strangers.filter((f) => dir(f.path) === dir(m.path) || (ext(f.path) !== "" && ext(f.path) === ext(m.path)))) same[f.path] ??= "private";
      }
    for (const f of strangers) if (same[f.path] === "private") Object.assign(f, { kind: f.kind === "big" ? "big" : "private", why: "you" });
    const waits = new Set(waiting.map((x) => x.path));
    for (const p of Object.keys(s.seen)) if (!seen.has(p) && !waits.has(p)) delete s.seen[p];
    for (const [p, o] of Object.entries(s.outs)) if (choices[p] !== "out" && same[p] !== "out") delete s.outs[p]; else if (!paths.has(p)) o.gone = true;
    return { files, out, waiting, seen, same, ours: w.ours };
  }

  /** What would go up, for the screen: changes nothing. `before`: it isn't saved yet, and this is what you choose by. */
  async preview(mode: ProjectRecord["mode"], choices: Record<string, Choice> = {}, before = false): Promise<Preview> {
    const s = this.state();
    const { files, out, waiting, seen, same } = await this.look(mode, choices, s, { is: (p) => !(p in s.base), secrets: new Set() });
    // (That took a while, and a sync may have run meanwhile: only what was read is added to what it wrote.)
    const now = this.state();
    for (const p of seen.keys()) {
      const l = (now.seen[p] ??= s.seen[p]);
      if (before && !same[p] && l.hash === s.seen[p].hash) l.shown = true;
    }
    this.save(now);
    return { files, out, waiting };
  }

  /** Everything there was has come down once: from then on it is this PC's own as well. */
  allHere = () => this.state().arrived === true;

  // ------------------------------------------------------------ syncing

  async sync(o: { allowGone?: boolean; again?: boolean; choose?: Record<string, "mine" | "theirs" | "separate"> } = {}): Promise<Outcome> {
    const none: Outcome = { did: "synced", ...nothing() };
    for (let i = 0; i < TURNS; i++) {
      try {
        const r = await this.once(o, none);
        if (r !== "again") return r;
      } catch (e) {
        const said = this.said(e);
        if (said) return { ...none, ...said };
        this.h.log?.(`a project's sync stopped: ${(e as Error).stack}`);
        const full = (e as NodeJS.ErrnoException).code === "ENOSPC" || /no space left/i.test((e as Error).message);
        // (Pigeon's own copy of what GitHub has is damaged: it's fetched afresh, once.)
        if (!full && !this.mended && /Pigeon's copy|What GitHub ha[sd] couldn't be read|The version couldn't be written/.test((e as Error).message)) {
          this.mended = true;
          fs.rmSync(this.bare().dir, { recursive: true, force: true, maxRetries: 3 });
          continue;
        }
        return { ...none, did: "waiting", why: full ? "This disk is full." : "Something went wrong. Pigeon tries again by itself.", again: 5 * 60_000 };
      }
    }
    return { ...none, did: "waiting", why: this.hold.size ? "Its files kept changing while they were being saved." : "Your other PCs kept saving at the same time.", again: 60_000 };
  }
  /** What an error of ours says about how it stands (null: it isn't one of ours). */
  said(e: unknown): Pick<Outcome, "did" | "why" | "again" | "gone" | "goneFrom" | "ask"> | null {
    if (e instanceof Stop) return { did: e.again === null ? "stopped" : "waiting", why: e.message, again: e.again, ...e.more };
    return e instanceof PieceError ? { did: "waiting", why: e.message, again: e.again } : null;
  }

  /**
   * GitHub is asked by the repository's own number before anything is fetched or sent: its old
   * address may be another repository by now, and it must still be yours and private.
   */
  private async open(rec: ProjectRecord): Promise<Bare> {
    const st = await this.repos.standing(rec.repo!, { fresh: true });
    if (st.standing === "gone") throw new Stop("Its copy isn’t on GitHub any more, so nothing here was touched.", null, { ask: "again" });
    if (st.standing !== "yours") throw new Stop(standingText(st.standing), st.standing === "unknown" ? 5 * 60_000 : null);
    this.at = st.repo;
    return this.bare();
  }

  private async once(o: Parameters<Project["sync"]>[0] & object, r: Outcome): Promise<Outcome | "again"> {
    const { store } = this.h;
    // (What was done stays counted when it goes round again; what stands is said afresh.)
    Object.assign(r, { did: "synced", why: undefined, again: undefined, asks: [], waiting: [], cant: [], coming: [], before: [] });
    const st = await store.state();
    if (st !== "ready") throw new Stop(st === "no-keys" ? "This PC needs your keys first." : (store.problem ?? "GitHub couldn’t be reached."), st === "offline" ? 5 * 60_000 : null);
    const got = await this.record();
    if (!got || got.rec.off) throw new Stop("It isn’t saved by Pigeon.", null);
    const { rec } = got;
    const s = this.state();
    // (Made only for a project that has never been here: one whose folder went missing isn't an empty one.)
    if (!s.arrived && !Object.keys(s.base).length) fs.mkdirSync(this.h.folder, { recursive: true });
    let git = this.bare();
    let tip: string | null = null;
    // (Saved in another repository since: what was agreed was about the old one.)
    if (rec.repo && s.repo !== rec.repo.id) {
      if (s.repo) this.setAside(s);
      s.repo = rec.repo.id;
      s.tip = s.done = undefined;
    }
    const last = s.tip;
    let beside: string | null = null;

    if (rec.mode === "saved") {
      if (!rec.repo) throw new Stop("It has no repository yet.", null);
      if (o.again && (await this.repos.standing(rec.repo, { fresh: true })).standing === "gone") {
        // Your yes to a repository that's gone: another one, filled from here.
        const m = await this.repos.make(slug(rec.name), "Files of a project, kept by Pigeon.");
        if (!m.ok) throw new Stop(m.err, 5 * 60_000);
        const { whole: _, after: _a, ...as } = rec;
        const w = await store.write([{ kind: "project", id: this.h.id, value: { ...as, repo: m.repo, by: thisPc(this.h.dir), ...(s.done ? { after: [...new Set([...(await git.versions(s.done)).map(short), ...(rec.after ?? [])])].slice(0, 1000) } : {}) }, expect: got.rev }]);
        if (!w.ok && !w.conflict) throw new Stop(w.err, 5 * 60_000);
        return "again";
      }
      git = await this.open(rec);
      if (this.at!.url !== rec.repo.url) {
        // Renamed on GitHub: written down for your other PCs.
        const w = await store.write([{ kind: "project", id: this.h.id, value: { ...rec, repo: this.at! }, expect: got.rev }]);
        if (!w.ok && !w.conflict) throw new Stop(w.err, 5 * 60_000);
        return "again";
      }
      const f = await git.fetch(this.h.signal);
      if (!f.ok) throw new Stop(f.why === "refused" ? "GitHub didn’t allow it. Sign in again." : "GitHub couldn’t be reached.", 5 * 60_000);
      tip = f.tip;
      // Every version is made on the one before. Anything else (its branch renamed, deleted or wound
      // back) isn't "your files were removed": nothing is touched until you say so.
      if (last && !(tip && (await git.grew(last, tip)))) {
        if (!o.again) throw new Stop("Its copy on GitHub was changed by something other than Pigeon, so nothing here was touched.", null, { ask: "again" });
        // (Its branch is gone, or an older version of it is there: the newest is put back as it was.)
        const back = !tip || (await git.grew(tip, last)) ? await git.push(last, this.h.signal) : null;
        // (Not now: tried again with your next yes, or your other PCs would be asked for nothing.)
        if (back && !back.ok && back.why !== "moved" && back.why !== "gone") throw new Stop(back.why === "refused" ? "GitHub didn’t allow it. Sign in again." : "GitHub couldn’t be reached.", null, { ask: "again" });
        if (back?.ok) tip = last;
        else {
          // (Both went on from one version: what was in that one is what both had.)
          const from = tip && (await git.shared(last, tip));
          const [was, now] = [{ ...s.base }, from ? await git.tree(from) : null];
          const then = now ? await git.tree(last) : null;
          this.setAside(s);
          delete s.old;
          s.done = undefined;
          if (now && then)
            for (const p of new Set([...Object.keys(was), ...now.keys()])) {
              if (s.locked.includes(p)) continue;
              // (One that wasn't as in our newest version yet: what was agreed about it stands.)
              const h = was[p] === then.get(p)?.hash ? now.get(p)?.hash : was[p];
              if (h) s.base[p] = h;
            }
          else if (tip) beside = last;
        }
      }
      s.tip = tip ?? undefined;
    }
    const tree = await git.tree(tip);
    const kind = `files:${this.h.id}`;
    const locked = await store.read(kind);
    // Locked ones that can't be opened now, or that somebody took out of there: not a word from you that they may go.
    const unopened = s.locked.filter((p) => !locked.has(p) && fs.existsSync(path.join(this.h.folder, ...p.split("/"))));
    const lost = unopened.filter((p) => o.choose?.[p] !== "mine");
    s.locked = [...[...locked].filter(([, e]) => recordOf(e)!.hash).map(([p]) => p), ...unopened];
    // Those whose bytes aren't there (any more): what's written about them is all there is.
    const raws = [...locked.values()].some((e) => recordOf(e)!.raw) ? await store.raws() : new Set<string>();
    const torn = (p: string) => {
      const k = recordOf(locked.get(p));
      return !!k?.hash && (k.kind === "big" ? k.in !== undefined && k.in !== store.repo()?.id : !raws.has(k.raw?.name ?? ""));
    };
    const sending = await this.sending(rec, s, git, tip);
    if (sending && !tree.size && !locked.size && !s.mine) throw new Stop(SENDING, 60_000);

    // There: a locked file goes over the same one in the project's repository (it was locked since).
    const there: Ids = new Map();
    const cant: Outcome["cant"] = [];
    const names = new Map<string, string>();
    const add = (p: string, hash: string) => {
      // Never past the project's own folder, whoever wrote it there; and one of two names that are the same file here.
      if (!safePath(p)) return cant.push({ path: p, why: "Its name can’t be used on this PC." });
      const same = names.get(sameName(p));
      if (same && same !== p) return cant.push({ path: p, why: `It has the same name as ${same} here.` });
      names.set(sameName(p), p);
      there.set(p, hash);
    };
    for (const [p, e] of locked) if (recordOf(e)?.hash) add(p, recordOf(e)!.hash!);
    for (const [p, f] of tree) if (!recordOf(locked.get(p))?.hash) add(p, f.hash);

    const secrets = new Set<string>();
    for (const [p, e] of locked) {
      const k = recordOf(e)!;
      const h = k.hash ?? (rec.choices[p] === "private" ? k.before.at(-1) : null);
      if (h && (k.why || k.kind === "private") && rec.choices[p] !== "ordinary") secrets.add(h);
    }
    const seenNow = await this.look(rec.mode, rec.choices, s, { is: (p) => !there.has(p) && !(p in s.base), secrets });
    // What you locked or left out has another name now: written down before anything goes up.
    if (Object.keys(seenNow.same).length) {
      if (!(await this.choose(seenNow.same))) throw new Stop("GitHub couldn’t be reached.", 60_000);
      // (Settled: the next look doesn't miss them once more.)
      this.save({ ...this.state(), seen: s.seen, outs: s.outs });
      return "again";
    }
    const files = new Map(seenNow.files.map((f) => [f.path, f]));
    for (const [p, f] of files) {
      // Locked on another PC stays locked: this one's guess never opens it. Only you do.
      const k = recordOf(locked.get(p));
      if (k?.hash && f.kind === "ordinary" && rec.choices[p] !== "ordinary") Object.assign(f, { kind: k.kind, why: k.why });
      // (So does one whose locked copy is saved again from here.)
      if (unopened.includes(p) && f.kind === "ordinary") Object.assign(f, { kind: "private", why: "you" });
    }
    const here: Ids = new Map([...files.keys()].map((p) => [p, seenNow.seen.get(p)!.hash]));
    for (const p of unopened) if (!lost.includes(p)) there.delete(p), delete s.base[p];

    // It's you who sends the first files, as far as this PC knows. But another PC began as well, and
    // was sooner: these are two folders until you say they're one.
    // (Not once they're all there: what others did since is only that.)
    if (rec.mode === "saved" && !s.arrived && !(rec.whole && rec.by === thisPc(this.h.dir)) && (s.first ?? rec.by === thisPc(this.h.dir))) {
      const others = [...there].some(([p, h]) => s.base[p] !== h && here.get(p) !== h);
      if (others || (rec.by && rec.by !== thisPc(this.h.dir) && !Object.keys(s.base).length)) {
        this.save({ ...s, base: {}, first: false, mine: undefined });
        const is = await this.sameAsHere();
        if (is !== "this") throw is === "nothing-there" ? new Stop(SENDING, 60_000, { ask: "first" }) : new Stop(NOT_SURE(rec.name), null, { ask: "same" });
        this.claim();
        return "again";
      }
    }
    const moved = this.capitals(s, here, there);
    if (moved === "again") return "again";
    const base: Ids = new Map(Object.entries(s.base));
    // Left alone altogether: this PC's own, what can't be read now, and what you left out.
    const alone = new Set([...s.separate, ...lost, ...moved.flatMap((m) => m.both), ...seenNow.waiting.map((x) => x.path), ...cant.map((c) => c.path)]);
    for (const [p, c] of Object.entries(rec.choices)) if (c === "out") alone.add(p);
    // Left out here for a reason of its own (now a project of its own, a link, ignored), with all that
    // was in it: that isn't "removed", and another PC's copy of it doesn't come either.
    const outside = new Set(seenNow.out.map((x) => x.path));
    if (outside.size)
      for (const p of new Set([...base.keys(), ...there.keys()])) for (let at = p; at !== "."; at = path.posix.dirname(at)) if (outside.has(at)) {
        alone.add(p);
        if (at !== p && there.has(p) && !base.has(p)) cant.push({ path: p, why: "A link, or a project of its own, is in the way." });
        break;
      }
    if (rec.mode === "own") for (const p of await this.tracked()) alone.add(p);
    for (const p of alone) for (const m of [here, there, base]) m.delete(p);

    // Another repository now: whose files are the newer ones?
    const old = s.old?.tip && s.old.repo !== rec.repo?.id ? s.old : null;
    if (tip && (old || beside)) {
      const knew = new Set(old ? (rec.after ?? []) : []);
      // The PC that saved it again had all of this one's: what was agreed then holds. It was behind:
      // the newest version it had is what both had. Neither is certain: they're kept beside each other.
      let both: Record<string, string> = {};
      if (old && knew.has(short(old.tip!))) both = old.base;
      else if (old && knew.size && old.done === old.tip) {
        const from = (await git.versions(old.tip!)).find((v) => knew.has(short(v)));
        if (from) both = Object.fromEntries([...(await git.tree(from))].map(([p, f]) => [p, f.hash]));
      }
      for (const [p, h] of here) {
        const t = there.get(p);
        if (!t || t === h || base.has(p) || recordOf(locked.get(p))?.hash) continue;
        if (both[p]) base.set(p, both[p]);
        else if (!knew.size && (await git.everHad(p, beside ?? old!.tip!)).has(t)) base.set(p, t);
      }
    }
    // The very first time here, with something in the folder already: an older copy is told from a changed one.
    if (!s.arrived)
      for (const [p, h] of here) {
        if (base.has(p) || !there.has(p) || there.get(p) === h) continue;
        const k = recordOf(locked.get(p));
        if (k?.before.includes(h) || (!k?.hash && tip && (await git.everHad(p, tip)).has(h))) base.set(p, h);
      }

    const steps = compare(base, here, there);
    // (Moved to another folder isn't gone.)
    const has = [new Set(here.values()), new Set(there.values())];
    // (What you said may go is remembered until it has: the line can drop, or a chat be at work.)
    const goneHere = steps.filter((x) => x.do === "remove-there" && !has[0].has(base.get(x.path)!)).map((x) => x.path);
    let goneThere = steps.filter((x) => x.do === "remove-here" && !has[1].has(x.had) && !recordOf(locked.get(x.path))?.meant).map((x) => x.path);
    if (o.allowGone) s.yes = [...new Set([...(s.yes ?? []), ...goneHere, ...goneThere])];
    const yes = new Set(s.yes);
    const n1 = goneHere.filter((p) => !yes.has(p)).length;
    if (tooManyGone(n1, base.size)) throw new Stop(`${n1} files are gone from this PC. Pigeon waits before removing them from your others.`, null, { gone: n1, goneFrom: "here" });
    goneThere = goneThere.filter((p) => !yes.has(p));
    if (tooManyGone(goneThere.length, base.size) && tip && rec.mode === "saved") {
      const told = await git.takenAway(s.done ?? null, tip, MEANT);
      goneThere = goneThere.filter((p) => !told.has(p));
    }
    if (tooManyGone(goneThere.length, base.size)) throw new Stop(`${goneThere.length} files are gone from GitHub. Pigeon waits before removing them from this PC.`, null, { gone: goneThere.length, goneFrom: "there" });

    let busy = this.h.busy();
    const agreed = (p: string, h: string | null) => {
      if (h) s.base[p] = h;
      else delete s.base[p];
    };
    const besides = r.beside.length;
    const joined = { n: 0 };
    const ups: string[] = [];
    const removes: string[] = [];
    const missed: Outcome["waiting"] = lost.map((p) => ({ path: p, why: "Its locked copy couldn’t be opened, so it stays as it is." }));
    r.lost = lost.filter((p) => files.has(p));
    if (store.broken(kind) > unopened.length) cant.push({ path: "A locked file", why: "What GitHub has of it is damaged. On the PC that has the file, choose “Save this PC’s version”." });
    const before = missed.length;
    /** Those GitHub hasn't got whole: they come by themselves later, and the project is here without them. */
    let halves = 0;
    for (const m of moved) missed.push({ path: m.both[1], why: m.why });
    let noPieces: PieceError | null = null;
    let since = 0;
    for (const x of steps) {
      if (this.h.signal?.aborted) throw new Stop("Stopped.", 60_000);
      if (x.do === "agree") agreed(x.path, here.get(x.path) ?? null);
      else if (x.do === "up") ups.push(x.path);
      else if (x.do === "remove-there") removes.push(x.path);
      // (Asked again each time: a chat may have begun since.)
      else if (busy || (busy = this.h.busy())) continue;
      else if (x.do !== "remove-here" && torn(x.path) && !["mine", "separate"].includes(o.choose?.[x.path] ?? "")) {
        alone.add(x.path);
        missed.push({ path: x.path, why: TORN });
        halves++;
      } else {
        try {
          if (noPieces && x.do !== "remove-here" && recordOf(locked.get(x.path))?.kind === "big") throw noPieces;
          await this.takeIn(x, { git, tree, locked, files, s, r, choose: o.choose?.[x.path], there: there.get(x.path) ?? null, ups, agreed, joined });
        } catch (e) {
          // One file that can't be written now never holds up the others.
          const no = e instanceof PieceError && !this.h.signal?.aborted ? { why: e.message, never: false } : notNow(e);
          if (!no) throw e;
          if (e instanceof PieceError) noPieces = e;
          if (e instanceof Torn) halves++;
          alone.add(x.path);
          (no.never ? cant : missed).push({ path: x.path, why: no.why });
        }
        // (Cut off at any moment, what has arrived counts.)
        if (++since % 50 === 0) this.save(s);
      }
    }
    this.save(s);

    // Moved from one place to the other: locked since, too big since, or opened by you.
    for (const [p, f] of files) {
      if (alone.has(p) || ups.includes(p) || !there.has(p)) continue;
      const at: Kind = recordOf(locked.get(p))?.hash ? recordOf(locked.get(p))!.kind : "ordinary";
      if ((f.kind !== at || torn(p)) && here.get(p) === there.get(p)) ups.push(p);
    }

    r.waiting = [...seenNow.waiting, ...missed];
    r.cant.push(...cant);
    const coming = `coming:${this.h.id}`;
    const byUs = (e: ShelfEntry) => ((e.value as Coming).by ? (e.value as Coming).by === thisPc(this.h.dir) : e.pc === this.h.pc());
    // (One that hasn't moved in two weeks isn't on its way any more.)
    r.coming = [...(await store.read(coming))].filter(([p, e]) => !byUs(e) && !there.has(p) && Date.now() - Date.parse(e.at) < 14 * DAY).map(([p, e]) => ({ path: p, size: (e.value as Coming).size, pc: e.pc }));
    const first = !s.arrived && s.first && rec.mode === "saved" ? got.rev : null;
    const up = await this.sendUp({ rec, git, tip, tree, locked, files, seen: seenNow.seen, s, r, ups, removes, agreed, kind, yes, first });
    if (up === "again") return "again";
    // Said to be on its way from here, and it isn't any more: removed, left out, or small now.
    const over = [...(await store.read(coming))].filter(([p, e]) => byUs(e) && (rec.choices[p] === "out" || (files.has(p) ? files.get(p)!.kind !== "big" || s.base[p] === here.get(p) : !fs.existsSync(path.join(this.h.folder, ...p.split("/"))))));
    if (over.length) await store.write(over.map(([p, e]) => ({ kind: coming, id: p, value: null, expect: e.rev })));
    if (!busy && !sending && missed.length - halves === before) {
      s.arrived = true;
      s.done = s.tip;
      delete s.old;
      // (Halves of downloads that were cut off, and that nothing waits for now.)
      for (const f of seenNow.ours) if (Date.now() - f.mtimeMs > 60 * 60_000) fs.rmSync(path.join(this.h.folder, ...f.path.split("/")), { force: true });
      if (up === "sent") delete s.yes;
    }
    this.save(s);
    if (up === "sent" && rec.mode === "saved" && !rec.whole && (rec.by === thisPc(this.h.dir) || s.first)) {
      // The first files are all there: from now on another PC can have it whole.
      const now = await this.record();
      if (now && !now.rec.off) await store.write([{ kind: "project", id: this.h.id, value: { ...now.rec, whole: true }, expect: now.rev }]);
    }
    // What was joined or put beside yours is new here: it goes up now, not at the next change.
    if (joined.n || r.beside.length > besides) return "again";
    if (busy && (moved.length || steps.some((x) => x.do === "take" || x.do === "remove-here" || x.do === "both"))) return { ...r, did: "waiting", why: "Files from your other PC come in when the chat here has finished.", again: 60_000 };
    if (sending && !s.mine && r.did === "synced") return { ...r, did: "waiting", why: SENDING, again: 60_000 };
    if (noPieces && r.did === "synced") return { ...r, did: "waiting", why: (noPieces as PieceError).message, again: (noPieces as PieceError).again ?? 60 * 60_000 };
    const n = missed.length - before;
    if (n && r.did === "synced") return { ...r, did: "waiting", why: n === 1 ? "A file from your other PC couldn’t be put here yet." : `${n} files from your other PC couldn’t be put here yet.`, again: 5 * 60_000 };
    return r;
  }

  /**
   * Only the capitals of a name (or how its é is written) differ from another PC's, on a disk where
   * that's the same file. Renamed there: renamed here as well. Renamed here: it goes up as that.
   * Answers those that couldn't be renamed now.
   */
  private capitals(s: State, here: Ids, there: Ids): "again" | { both: [string, string]; why: string }[] {
    const mine = new Map([...here.keys()].map((p) => [sameName(p), p]));
    const left: { both: [string, string]; why: string }[] = [];
    let n = 0;
    for (const [to, hash] of there) {
      const from = here.has(to) ? undefined : mine.get(sameName(to));
      if (!from || there.has(from) || s.base[to] === hash) continue;
      const at = path.join(this.h.folder, ...to.split("/"));
      if (!fs.existsSync(at) || !this.within(at)) continue;
      if (this.h.busy() || this.renamed.has(to)) {
        left.push({ both: [from, to], why: "Its name is written in another way on your other PC." });
        continue;
      }
      this.renamed.add(to);
      const [a, b] = [from.split("/"), to.split("/")];
      try {
        for (let i = 0; i < b.length; i++) if (a[i] !== b[i]) fs.renameSync(path.join(this.h.folder, ...b.slice(0, i), a[i]), path.join(this.h.folder, ...b.slice(0, i + 1)));
      } catch (e) {
        const no = notNow(e);
        if (!no) throw e;
        left.push({ both: [from, to], why: no.why });
        continue;
      }
      for (const m of [s.base, s.seen] as Record<string, unknown>[]) if (from in m) (m[to] = m[from]), delete m[from];
      n++;
    }
    if (!n) return left;
    this.save(s);
    return "again";
  }

  /** The PC it was added from hasn't sent all of its first files. (One that never does isn't waited for longer than a day.) */
  private async sending(rec: ProjectRecord, s: State, git: Bare, tip: string | null): Promise<boolean> {
    if (rec.mode !== "saved" || rec.whole || s.arrived || !rec.by || rec.by === thisPc(this.h.dir)) return false;
    if (!tip) return true;
    const at = Number((await run(git.dir, ["log", "-1", "--format=%ct", tip])).out.toString().trim()) * 1000;
    return !(Date.now() - at > 24 * 60 * 60_000);
  }

  /** What was agreed counts no more, only as what it was then. (Locked files are elsewhere: nothing changed for them.) */
  private setAside(s: State) {
    const was: Record<string, string> = {};
    for (const [p, h] of Object.entries(s.base)) if (!s.locked.includes(p)) (was[p] = h), delete s.base[p];
    s.old = { base: { ...s.old?.base, ...was }, ...(s.tip ? { tip: s.tip, done: s.done } : { tip: s.old?.tip, done: s.old?.done }), repo: s.repo };
  }

  private bare() {
    return new Bare(path.join(this.h.dir, "saved", `${this.key}.git`), () => this.at?.url ?? null, () => this.h.gh.gitEnv());
  }

  // ------------------------------------------------------------ what comes in

  private async takeIn(
    x: Step & { do: "take" | "remove-here" | "both" },
    a: { git: Bare; tree: Tree; locked: Map<string, ShelfEntry>; files: Map<string, FileView>; s: State; r: Outcome; choose?: "mine" | "theirs" | "separate"; there: string | null; ups: string[]; agreed: (p: string, h: string | null) => void; joined: { n: number } },
  ): Promise<void> {
    const k = recordOf(a.locked.get(x.path));
    const isLocked = !!k?.hash;
    const at = path.join(this.h.folder, ...x.path.split("/"));
    if (!this.within(at)) {
      a.r.cant.push({ path: x.path, why: "A link is in the way." });
      return;
    }
    if (x.do === "both") {
      const secret = keyFile(x.path) || k?.why === "keys" || a.files.get(x.path)?.why === "keys";
      if (a.choose === "separate") {
        a.s.separate.push(x.path);
        return;
      }
      if (a.choose === "mine") {
        a.ups.push(x.path);
        return;
      }
      if (a.choose !== "theirs") {
        // Two PCs' settings can both be right: yours stays, and you choose. (A copy beside it would be keys in the open.)
        if (secret) {
          a.r.asks.push({ path: x.path, pc: a.locked.get(x.path)?.pc ?? "another PC" });
          return;
        }
        const theirs = isLocked && k!.kind === "big" ? null : await this.bytes(x.path, a);
        const mine = theirs && (a.files.get(x.path)?.size ?? 0) <= 2 * 1024 * 1024 ? await fs.promises.readFile(at).catch(() => null) : null;
        if (theirs && mine && hashOf(mine) === x.had && x.base) {
          const was = await a.git.blob(x.base).catch(() => null);
          const one = was && joinText(was, mine, theirs);
          if (one) {
            await this.put(x.path, at, one, x.had, isLocked, a.tree.get(x.path)?.exec ?? k?.exec);
            // Joined here: it goes up as this PC's change on top of theirs.
            a.agreed(x.path, a.there);
            await this.seenAgain(x.path, at, one, a.s, a.files.get(x.path)?.why ?? null);
            a.r.took++;
            a.joined.n++;
            return;
          }
        }
        // Yours stays in its place; theirs comes beside it, and both go to every PC.
        const beside = besideName(x.path, a.locked.get(x.path)?.pc ?? (await this.lastPc(a.git)), (p) => fs.existsSync(path.join(this.h.folder, ...p.split("/"))) || a.tree.has(p) || a.locked.has(p));
        const to = path.join(this.h.folder, ...beside.split("/"));
        if (isLocked) {
          // As private as the one it's beside: said before it's there, so it can never go up in the open.
          if ((k!.why || k!.kind === "private") && !(await this.choose({ [beside]: "private" }))) throw new Stop("GitHub couldn’t be reached.", 60_000);
          if (!(await this.hidden(beside))) {
            a.r.cant.push({ path: x.path, why: "Its own repository would show the other PC’s version to others, so it wasn’t put there." });
            return;
          }
        }
        if (theirs) await this.put(beside, to, theirs, null, isLocked, k?.exec);
        else await this.bringBig(beside, to, k!, null);
        a.agreed(x.path, a.there);
        a.r.beside.push(beside);
        a.r.took++;
        return;
      }
    }
    if (x.do === "remove-here") {
      if (!(await this.still(at, x.had))) throw new Changed();
      const big = a.files.get(x.path)?.kind === "big";
      await this.h.kept.copy(this.h.id, at, x.path, "removed", a.files.get(x.path)?.kind === "private", x.had, big);
      if (!big) await fs.promises.rm(at);
      delete a.s.seen[x.path];
      a.agreed(x.path, null);
      a.r.removed++;
      return;
    }
    if (isLocked && !(await this.hidden(x.path))) {
      a.r.cant.push({ path: x.path, why: "Its own repository would show it to others, so it wasn’t put there." });
      return;
    }
    if (isLocked && k!.kind === "big") {
      await this.bringBig(x.path, at, k!, x.had);
      a.s.seen[x.path] = { ...stat(at), hash: k!.hash!, why: k!.why };
    } else {
      const b = await this.bytes(x.path, a);
      await this.put(x.path, at, b, x.had, isLocked, isLocked ? k!.exec : a.tree.get(x.path)?.exec);
      await this.seenAgain(x.path, at, b, a.s, isLocked ? (k!.why ?? "you") : null);
    }
    a.agreed(x.path, a.there);
    a.r.took++;
  }

  /** The bytes of a file as GitHub has it, checked. */
  private async bytes(p: string, a: { git: Bare; tree: Tree; locked: Map<string, ShelfEntry> }): Promise<Buffer> {
    const k = recordOf(a.locked.get(p));
    if (!k?.hash) return a.git.blob(a.tree.get(p)!.hash);
    const sealed = await this.h.store.raw(k.raw!.name);
    try {
      const b = unseal(Buffer.from(k.raw!.key, "base64"), sealed, `file|${k.raw!.name}`);
      if (hashOf(b) === k.hash) return b;
    } catch {}
    throw new Torn("A locked file isn't what it says it is.");
  }
  private async lastPc(git: Bare): Promise<string> {
    const r = await run(git.dir, ["log", "-1", "--format=%s", "refs/heads/main"]);
    return /^Saved on (.+)$/.exec(r.out.toString("utf8").trim())?.[1] ?? "another PC";
  }

  /** Nothing on the way there is a link, so it stays inside the project. */
  private within(at: string): boolean {
    for (let d = path.dirname(at); ; d = path.dirname(d)) {
      const st = fs.lstatSync(d, { throwIfNoEntry: false });
      if (path.resolve(d) === path.resolve(this.h.folder)) return !!st;
      if (st && (st.isSymbolicLink() || !st.isDirectory())) return false;
      if (path.dirname(d) === d) return false;
    }
  }
  /** What's there now is still what was decided about. */
  private async still(at: string, had: string | null): Promise<boolean> {
    const st = fs.lstatSync(at, { throwIfNoEntry: false });
    if (!st) return had === null;
    if (!st.isFile() || had === null) return false;
    const h = createHash("sha1").update(`blob ${st.size}\0`);
    for await (const b of fs.createReadStream(at)) h.update(b as Buffer);
    return h.digest("hex") === had;
  }
  private async put(rel: string, at: string, b: Buffer, had: string | null, locked: boolean, exec?: boolean): Promise<void> {
    if (!(await this.still(at, had))) throw new Changed();
    fs.mkdirSync(path.dirname(at), { recursive: true });
    const mode = had ? fs.statSync(at).mode & 0o777 : locked ? 0o600 : exec ? 0o755 : undefined;
    const copy = had && (await this.h.kept.copy(this.h.id, at, rel, "changed", locked, had));
    try {
      await whole(at, b, mode);
    } catch (e) {
      // (It's still there as it was: tried again and again, that would be a copy each time.)
      if (copy && fs.existsSync(at)) this.h.kept.drop(copy);
      throw e;
    }
  }
  private async seenAgain(rel: string, at: string, b: Buffer, s: State, why: PrivateWhy | null) {
    s.seen[rel] = { ...stat(at), hash: hashOf(b), why };
  }
  private async bringBig(rel: string, at: string, k: Locked, had: string | null) {
    const repo = this.h.store.repo()!;
    fs.mkdirSync(path.dirname(at), { recursive: true });
    const part = path.join(path.dirname(at), `.pigeon-${k.hash!.slice(0, 16)}.part`);
    await bringPieces({ gh: this.h.gh, repo, pieces: k.pieces ?? [], size: k.size, hash: k.hash!, part, told: (bytes) => this.h.told?.({ path: rel, bytes, size: k.size, way: "down" }), signal: this.h.signal });
    if (!(await this.still(at, had))) throw new Changed();
    if (had) await this.h.kept.copy(this.h.id, at, rel, "changed", true, had, true);
    await rename(part, at);
  }
  /**
   * A locked file about to be put in a project with its own repository must be one git ignores
   * there, or your next commit could publish it. If it isn't, it's added to the list git keeps for
   * this copy alone (.git/info/exclude): nothing others see changes.
   */
  private async hidden(rel: string): Promise<boolean> {
    if (!fs.existsSync(path.join(this.h.folder, ".git"))) return true;
    const ignored = async () => (await run(this.h.folder, ["check-ignore", "--quiet", "--", rel])).ok;
    if (await ignored()) return true;
    const r = await run(this.h.folder, ["rev-parse", "--git-path", "info/exclude"]);
    if (!r.ok) return false;
    const f = path.resolve(this.h.folder, r.out.toString("utf8").trim());
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const was = fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "";
    fs.writeFileSync(f, `${was}${was && !was.endsWith("\n") ? "\n" : ""}/${rel.replace(/([\\*?[\]!#])/g, "\\$1")}\n`);
    return ignored();
  }

  // ------------------------------------------------------------ what goes up

  private async sendUp(a: {
    rec: ProjectRecord;
    git: Bare;
    tip: string | null;
    tree: Tree;
    locked: Map<string, ShelfEntry>;
    files: Map<string, FileView>;
    seen: Map<string, Seen & { exec: boolean }>;
    s: State;
    r: Outcome;
    ups: string[];
    removes: string[];
    agreed: (p: string, h: string | null) => void;
    kind: string;
    /** What you said may go. */
    yes: Set<string>;
    /** These are the project's first files: the number its record has, which nobody may have changed meanwhile. */
    first: number | null;
  }): Promise<"again" | "sent" | null> {
    const { store } = this.h;
    // Written to since it was looked at (a log, a file a program has open): that one waits, the rest goes.
    a.ups = a.ups.filter((p) => {
      const st = fs.lstatSync(path.join(this.h.folder, ...p.split("/")), { throwIfNoEntry: false });
      const was = a.seen.get(p);
      if (st && was && st.size === was.size && st.mtimeMs === was.mtimeMs) return true;
      if (st) a.r.waiting.push({ path: p, why: WRITTEN_TO });
      return false;
    });
    const of = (k: Kind) => a.ups.filter((p) => a.files.get(p)?.kind === k);
    const changes: ShelfChange[] = [];
    const raw: { name: string; body: () => Promise<Buffer> }[] = [];
    const drop: string[] = [];
    const now = new Date().toISOString();
    const next = (p: string, v: Partial<Locked> & Pick<Locked, "hash" | "size" | "kind" | "why">): Locked => {
      let was = recordOf(a.locked.get(p));
      if (was?.in !== undefined && was.in !== store.repo()?.id) was = { ...was, pieces: undefined, old: undefined };
      const old = (was?.old ?? []).filter((o) => Date.now() - Date.parse(o.at) < 30 * 24 * 60 * 60_000);
      const still = new Set((v.pieces ?? []).map((x) => x.a));
      const left = (was?.pieces ?? []).map((x) => x.a).filter((id) => !still.has(id));
      return { v: 1, before: [...new Set([...(was?.before ?? []), ...(was?.hash ? [was.hash] : [])])].filter((h) => h !== v.hash).slice(-100), ...v, ...(left.length || old.length ? { old: [...old, ...(left.length ? [{ at: now, ids: left }] : [])] } : {}) };
    };
    const lock = (p: string, value: Locked) => {
      const was = recordOf(a.locked.get(p));
      if (was?.raw && was.raw.name !== value.raw?.name) drop.push(was.raw.name);
      changes.push({ kind: a.kind, id: p, value, expect: a.locked.get(p)?.rev ?? 0 });
    };

    // Keys and documents first: whatever happens after, they're never the ones left for the ordinary repository.
    const secret = [...of("private"), ...of("big")];
    if (secret.length && !this.h.safe()) {
      a.r.did = "waiting";
      a.r.why = "Private files go up once you’ve saved a recovery phrase, or a second PC has your keys.";
      a.r.again = null;
      for (const p of secret) a.r.waiting.push({ path: p, why: "Waiting for your recovery phrase." });
    } else {
      // (Those you locked in a project with its own repository: your next commit there leaves them out.)
      for (const p of secret) if (a.rec.choices[p] === "private") await this.hidden(p).catch(() => false);
      for (const p of of("private")) {
        const f = a.seen.get(p)!;
        // (One that keeps changing waits by itself.)
        if (!(await this.sure(p, f.hash).then(() => true, () => false))) {
          a.r.waiting.push({ path: p, why: this.hold.get(p)! });
          continue;
        }
        const name = newName();
        const key = createHash("sha256").update(newName() + newName()).digest();
        raw.push({ name, body: async () => seal(key, await this.sure(p, f.hash), `file|${name}`) });

        lock(p, next(p, { hash: f.hash, size: f.size, kind: "private", why: a.files.get(p)!.why, ...(f.exec ? { exec: true } : {}), raw: { name, key: key.toString("base64") } }));
      }
    }
    for (const p of a.removes) if (recordOf(a.locked.get(p))?.hash) lock(p, next(p, { hash: null, size: 0, kind: recordOf(a.locked.get(p))!.kind, why: recordOf(a.locked.get(p))!.why, ...(a.yes.has(p) ? { meant: true } : {}) }));
    // (Two PCs that both began with it: only one of them gets this through.)
    if (a.first !== null && changes.length) changes.unshift({ kind: "project", id: this.h.id, value: a.rec, expect: a.first });
    try {
      // (In versions of a size that goes through.)
      for (const part of batches(changes, (c) => (c.value as Locked).kind === "private" ? (c.value as Locked).size : 0)) {
        const mine = new Set(part.map((c) => (c.value as Locked).raw?.name));
        const w = await store.commit(part, raw.filter((x) => mine.has(x.name)), drop.filter((d) => part.some((c) => recordOf(a.locked.get(c.id))?.raw?.name === d)));
        if (!w.ok) {
          if (w.conflict) return "again";
          throw new Stop(w.err, 5 * 60_000);
        }
        for (const c of part) {
          if (c.kind !== a.kind) continue;
          a.agreed(c.id, (c.value as Locked).hash);
          if ((c.value as Locked).hash && !a.s.locked.includes(c.id)) a.s.locked.push(c.id);
          a.r.up++;
        }
        this.save(a.s);
      }
    } catch (e) {
      if (e instanceof Changed || /It changed while it was being read/.test((e as Error).message)) return "again";
      throw e;
    }

    const refused = await this.sendOrdinary(a, of("ordinary"));
    if (refused === "again") return "again";
    if (refused) Object.assign(a.r, refused);
    const sent = !refused;
    if (!secret.length || this.h.safe()) for (const p of of("big")) {
      const r = await this.sendBig(p, a, next);
      if (r === "again") return "again";
    }
    return sent ? "sent" : null;
  }

  /** A file's bytes, only if they're still the ones that were looked at. */
  private async sure(p: string, hash: string): Promise<Buffer> {
    const b = await fs.promises.readFile(path.join(this.h.folder, ...p.split("/"))).catch(() => null);
    if (b && hashOf(b) === hash) return b;
    this.hold.set(p, WRITTEN_TO);
    throw new Changed();
  }

  private async sendOrdinary(a: Parameters<Project["sendUp"]>[0], paths: string[]): Promise<Partial<Outcome> | "again" | null> {
    if (a.rec.mode !== "saved") return null;
    const { store } = this.h;
    // Taken out of the ordinary repository: removed here, or locked (by now it's safely in the other one).
    const lockedNow = await store.read(a.kind);
    const out = new Set([...a.removes.filter((p) => a.tree.has(p) && !recordOf(a.locked.get(p))?.hash), ...[...a.tree.keys()].filter((p) => recordOf(lockedNow.get(p))?.hash && a.files.get(p)?.kind !== "ordinary")]);
    for (const [p, c] of Object.entries(a.rec.choices)) if (c === "out" && a.tree.has(p)) out.add(p);
    a.r.before = [...out].filter((p) => recordOf(lockedNow.get(p))?.hash);
    if (!paths.length && !out.size) return null;
    let tip = a.tip;
    let first = true;
    for (const part of paths.length ? batches(paths, (p) => a.files.get(p)!.size) : [[]]) {
      // (Before each: the ones before may have taken hours.)
      const s = await this.repos.standing(a.rec.repo!, { fresh: true });
      if (s.standing !== "yours") return { did: s.standing === "unknown" ? "waiting" : "stopped", why: standingText(s.standing), again: s.standing === "unknown" ? 5 * 60_000 : null };
      this.at = s.repo;
      const left = new Set<string>();
      const wait = (p: string) => {
        left.add(p);
        a.r.waiting.push({ path: p, why: this.hold.get(p)! });
        return null;
      };
      const puts: Put[] = part.map((p) => ({
        path: p,
        exec: a.tree.get(p)?.exec ?? a.seen.get(p)!.exec,
        // Read again, and looked at again: these very bytes are what goes up. (One that changed waits; the rest goes.)
        body: async () => {
          const b = await this.sure(p, a.seen.get(p)!.hash).catch(() => null);
          if (!b) return wait(p);
          if (a.rec.choices[p] === "ordinary" || mayGoUp(p, b)) return b;
          this.hold.set(p, "Pigeon isn’t sure it may go up as it is.");
          return wait(p);
        },
      }));
      if (first) for (const p of out) puts.push({ path: p, body: null });
      const c = await a.git.commit(tip, puts, `Saved on ${this.h.pc()}${first && a.removes.some((p) => a.yes.has(p)) ? `\n\n${MEANT}` : ""}`);
      const went = part.filter((p) => !left.has(p));
      if (!went.length && !(first && out.size)) continue;
      const p = await a.git.push(c, this.h.signal);
      if (!p.ok) {
        if (p.why === "moved") return "again";
        // GitHub found something it takes for a key: that file is locked instead.
        const found = [...p.err.matchAll(/path:\s*(.+?):\d+/g)].map((m) => m[1]).filter((x) => a.files.has(x));
        if (found.length) return (await this.choose(Object.fromEntries(found.map((x) => [x, "private" as const])))) ? "again" : { did: "waiting", why: "GitHub couldn’t be reached.", again: 60_000 };
        return { did: p.why === "gone" ? "stopped" : "waiting", why: p.why === "gone" ? standingText("gone") : p.why === "refused" ? "GitHub didn’t take the files. Pigeon tries again later." : "GitHub couldn’t be reached.", again: p.why === "gone" ? null : p.why === "refused" ? 60 * 60_000 : 5 * 60_000 };
      }
      tip = a.s.tip = c;
      for (const x of went) {
        a.agreed(x, a.seen.get(x)!.hash);
        if (a.files.get(x)!.size > 1024 * 1024) a.s.churn[x] = (a.s.churn[x] ?? 0) + a.files.get(x)!.size;
      }
      if (first) for (const x of out) if (a.removes.includes(x)) a.agreed(x, null);
      first = false;
      a.r.up += went.length;
      this.save(a.s);
    }
    // Opened by you: it's in the ordinary repository now, so the locked one goes.
    const opened = paths.filter((p) => recordOf(lockedNow.get(p))?.hash && a.s.base[p] === a.seen.get(p)!.hash && !this.hold.has(p));
    if (opened.length) {
      const w = await store.commit(opened.map((p) => ({ kind: a.kind, id: p, value: { ...recordOf(lockedNow.get(p))!, hash: null, before: [...recordOf(lockedNow.get(p))!.before, recordOf(lockedNow.get(p))!.hash!], raw: undefined, pieces: undefined }, expect: lockedNow.get(p)!.rev })), [], opened.flatMap((p) => recordOf(lockedNow.get(p))!.raw?.name ?? []));
      if (!w.ok) return w.conflict ? "again" : { did: "waiting", why: w.err, again: 5 * 60_000 };
    }
    return null;
  }

  private async sendBig(p: string, a: Parameters<Project["sendUp"]>[0], next: (p: string, v: Partial<Locked> & Pick<Locked, "hash" | "size" | "kind" | "why">) => Locked): Promise<"again" | null> {
    const { store, gh } = this.h;
    const st = await store.standing();
    if (st.standing !== "yours") throw new Stop(standingText(st.standing), st.standing === "unknown" ? 5 * 60_000 : null);
    const f = a.seen.get(p)!;
    const was = recordOf(a.locked.get(p));
    const repo = store.repo()!;
    const coming = `coming:${this.h.id}`;
    const note = async () => (await store.read(coming)).get(p)?.rev ?? 0;
    // Said first, so your other PCs know it's on its way.
    await store.write([{ kind: coming, id: p, value: { size: f.size, by: thisPc(this.h.dir) } satisfies Coming, expect: await note() }]);
    let going: { repo: number; hash: string; done: Record<number, Piece> } = { repo: repo.id, hash: f.hash, done: {} };
    try {
      const g = JSON.parse(store.openHere(Buffer.from(a.s.going ?? "", "base64"), `going|${this.key}|${p}`).toString("utf8")) as typeof going;
      if (g.hash === f.hash && g.repo === repo.id) going = g;
    } catch {}
    const releases: Releases = {
      get: async () => {
        const v = (await store.read("release")).get("now")?.value as { id: number; count: number; repo?: number } | undefined;
        return v?.repo === repo.id ? v : null;
      },
      set: async (v) => {
        // (Another PC may be counting as well: the next look sees whose it was. A full one is told by GitHub.)
        const had = (await store.read("release")).get("now");
        const same = (had?.value as { id: number } | undefined)?.id === v.id;
        // Written down now and then only: each is a version of its own.
        if (!had || !same || v.count % 25 === 0 || v.count >= 900) await store.write([{ kind: "release", id: "now", value: { ...v, repo: repo.id }, expect: had?.rev ?? 0 }]);
        local = v;
      },
    };
    let local: { id: number; count: number } | null = null;
    const get = releases.get;
    releases.get = async () => local ?? (await get());
    let pieces: Piece[];
    try {
      pieces = await sendPieces({
        gh, repo, releases, file: path.join(this.h.folder, ...p.split("/")), size: f.size, mtimeMs: f.mtimeMs, hash: f.hash, had: (was?.in ?? repo.id) === repo.id ? (was?.pieces ?? []) : [], done: going.done, signal: this.h.signal,
        up: (i, x) => {
          going.done[i] = x;
          a.s.going = store.sealHere(Buffer.from(JSON.stringify(going)), `going|${this.key}|${p}`).toString("base64");
          this.save(a.s);
        },
        told: (bytes) => this.h.told?.({ path: p, bytes, size: f.size, way: "up" }),
      });
    } catch (e) {
      if (e instanceof Changed) {
        a.r.waiting.push({ path: p, why: WRITTEN_TO });
        a.r.did = "waiting";
        a.r.again = 5 * 60_000;
        return null;
      }
      throw e;
    }
    // Only now, with every piece there, is it the file your other PCs get.
    const w = await store.write([
      { kind: a.kind, id: p, value: next(p, { hash: f.hash, size: f.size, kind: "big", why: a.files.get(p)!.why, pieces, in: repo.id }), expect: a.locked.get(p)?.rev ?? 0 },
      { kind: coming, id: p, value: null, expect: await note() },
    ]);
    if (!w.ok) {
      if (w.conflict) return "again";
      throw new Stop(w.err, 5 * 60_000);
    }
    delete a.s.going;
    a.agreed(p, f.hash);
    if (!a.s.locked.includes(p)) a.s.locked.push(p);
    a.r.up++;
    this.save(a.s);
    // (It was an ordinary one until it grew: taken out of there at the next sync.)
    return a.tree.has(p) ? "again" : null;
  }

  /** Your word on files: locked, ordinary, or left out. */
  async choose(c: Record<string, Choice | null>): Promise<boolean> {
    for (let i = 0; i < 5; i++) {
      const got = await this.record();
      if (!got) return false;
      const choices = { ...got.rec.choices };
      for (const [p, v] of Object.entries(c)) if (v) choices[p] = v;
      else delete choices[p];
      const w = await this.h.store.write([{ kind: "project", id: this.h.id, value: { ...got.rec, choices }, expect: got.rev }]);
      if (w.ok) return true;
      if (!w.conflict) return false;
    }
    return false;
  }

  /** This is the folder it was added from (`first`: its first files go up from here), or you said it's the same project: whatever GitHub has is this one's. */
  claim(first = false) {
    this.save({ ...this.state(), mine: true, first });
  }
  /** The other PC never sent it: its first files come from here. Answers why not. */
  async takeOver(choices: Record<string, Choice> = {}): Promise<string | null> {
    for (let i = 0; i < 5; i++) {
      const got = await this.record();
      if (!got) return "It isn’t saved by Pigeon any more.";
      if ((await this.sameAsHere()) !== "nothing-there") return null;
      const { whole: _, ...rec } = got.rec;
      const w = await this.h.store.write([{ kind: "project", id: this.h.id, value: { ...rec, by: thisPc(this.h.dir), choices: { ...rec.choices, ...choices } }, expect: got.rev }]);
      if (w.ok) return this.claim(true), null;
      if (!w.conflict) return w.err;
    }
    return "Your other PCs kept changing it at the same time. Try again in a moment.";
  }

  /**
   * What a folder that's there already is to this project: the same one (older or changed), or
   * something else that has its name. Told by what's in its files, never by their names alone. It's
   * "this" only when every file here was in the project once: two sites from one template have most
   * of their files in common. "part": the same, but only a small part of it. "unsure" is for you to
   * say. `anew`: whatever was agreed before doesn't count.
   */
  async sameAsHere(anew = false): Promise<"empty" | "this" | "part" | "another" | "unsure" | "nothing-there"> {
    let w: Awaited<ReturnType<typeof walk>>;
    try {
      w = await walk(this.h.folder);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return "empty";
      return "another";
    }
    if (!w.files.length && !w.out.length) return "empty";
    const s = this.state();
    if (!anew && (s.arrived || s.mine || Object.keys(s.base).length)) return "this";
    const got = await this.record();
    if (!got?.rec.repo && got?.rec.mode !== "own") return "another";
    const there = new Set<string>();
    const ever = new Set<string>();
    for (const [p, e] of await this.h.store.read(`files:${this.h.id}`)) {
      const k = recordOf(e)!;
      if (k.hash) there.add(p), ever.add(k.hash);
      for (const h of k.before) ever.add(h);
    }
    if (got.rec.mode === "saved") {
      const git = await this.open(got.rec);
      const f = await git.fetch(this.h.signal);
      if (!f.ok) throw new Error("GitHub couldn’t be reached.");
      for (const p of (await git.tree(f.tip)).keys()) there.add(p);
      if (f.tip) for (const h of await git.contents(f.tip)) ever.add(h);
    }
    // (Its first files are still on their way up from the other PC: it can't be told yet.)
    if (!there.size) return got.rec.by === thisPc(this.h.dir) ? "this" : "nothing-there";
    const ignored = got.rec.mode === "saved" ? await this.ignored() : () => false;
    const all = w.files.filter((f) => f.size && got.rec.choices[f.path] !== "out" && (!ignored(f.path) || there.has(f.path)));
    // (Those with a name it has too come first: they tell soonest.)
    all.sort((a, b) => Number(there.has(b.path)) - Number(there.has(a.path)));
    let known = 0;
    let others = 0;
    const read: Record<string, Seen> = {};
    for (const e of all) {
      const had = s.seen[e.path];
      const l = had && had.size === e.size && had.mtimeMs === e.mtimeMs ? had : await look(this.h.folder, e).then((x) => (read[e.path] = { size: e.size, mtimeMs: e.mtimeMs, hash: x.hash, why: x.why }), () => null);
      if (l && ever.has(l.hash)) known++;
      else others++;
      if ((known && others) || others >= 300) break;
    }
    if (Object.keys(read).length) {
      // (Not read again at the next look.)
      const now = this.state();
      for (const [p, x] of Object.entries(read)) now.seen[p] ??= x;
      this.save(now);
    }
    if (!known) return "another";
    if (others) return "unsure";
    return known >= there.size / 2 ? "this" : "part";
  }
}

const stat = (at: string) => {
  const st = fs.statSync(at);
  return { size: st.size, mtimeMs: st.mtimeMs };
};
function batches<T>(list: T[], size: (x: T) => number): T[][] {
  const out: T[][] = [];
  let n = 0;
  for (const x of list) {
    if (!out.length || n + size(x) > BATCH || out[out.length - 1].length >= 5000) {
      out.push([]);
      n = 0;
    }
    out[out.length - 1].push(x);
    n += size(x);
  }
  return out;
}
