// Which projects' files follow you, and when each is looked at (the files themselves: project.ts).
// One project at a time, off the chats' own sync: after a reply in it, before a message, when it's
// opened, at the start and every ten minutes. Bringing a project to this PC is here too.

import fs from "node:fs";
import path from "node:path";
import type { BringRow, FollowChoice, FollowLook, FollowProject, FollowView, KeptFile } from "../../shared/follow";
import { Bare, run } from "./bare";
import { BIG, hashOf, type OutWhy, type PrivateWhy } from "./classify";
import { Kept } from "./kept";
import { sameName } from "./compare";
import { type Everyday, EverydayFile, hugeProject } from "./everyday";
import { clearPieces } from "./pieces";
import { planPlaces, syncedBy, tooWide, type Place } from "./places";
import { NOT_SURE, nothing, type Outcome, Project, projectKey, type ProjectRecord, SENDING, thisPc, WRITTEN_TO } from "./project";
import { type GitHub, type Repo, Repos, slug } from "./repos";
import type { PersonalStore } from "./store";
import { bringProject, freeName, lookAt } from "../setup/leftover-projects";

export interface KnownProject {
  id: string;
  label: string;
  /** A local directory that may be used for file transfers. */
  folder: string | null;
  /** An imported chat has a local directory, but cannot authorise any transfers. */
  hasChatFolder?: boolean;
  place: Place | null;
  /** The address of its own repository. */
  repo: string | null;
  /** Only private chats are in it: it's nobody's business, so it's never added by itself. */
  quiet?: boolean;
}
// Keep the inferred path out of the transfer service, including when a different
// PC has already saved this project. A cached path may have disappeared since.
export function followLocation(folder: string | null | undefined, chatOnly: boolean) {
  try {
    if (folder && path.isAbsolute(folder) && fs.statSync(folder).isDirectory())
      return chatOnly ? { folder: null, hasChatFolder: true } : { folder };
  } catch {}
  return { folder: null };
}
const present = (p: KnownProject) => !!p.folder || !!p.hasChatFolder;

export interface FollowHost {
  dir: string;
  store: PersonalStore;
  gh: GitHub;
  /** The projects in the sidebar (none on a server). */
  projects(): KnownProject[];
  setFolder(id: string, folder: string): void;
  /** Where chats are working now. */
  working(): string[];
  pc(): string;
  /** Your other PC: the one this project's chats were on, or the one last seen. */
  otherPc(project?: string): string | null;
  /** In a team: whose PC has this project's files, when only someone else's does. */
  theirPc?(project: string): string | null;
  /** There are two ways to the keys: a recovery phrase, or a second PC. */
  safe(): boolean;
  /** The keys files are locked with, made if this workspace has none yet. Throws with why not. */
  keys(): Promise<void>;
  /** You said the rest of your setup goes to your other PCs: projects' key files with it. */
  sharing(): boolean;
  /** This workspace is kept on GitHub (a new project can be saved there at once). */
  connected(): boolean;
  home(): string;
  documents(): string;
  shown(folder: string): string;
  changed(): void;
  /** The welcome and the setup are behind you. */
  settled(): boolean;
  tell(text: string, project: string | null): void;
  /** Tests: how much is free there. */
  space?(at: string): Promise<number>;
  log(s: string): void;
  /** Tests: sooner. */
  everyMs?: number;
}

interface Now {
  outcome: Outcome | null;
  at: string | null;
  /** When it was last looked at, however that ended. */
  looked: number;
  saving: boolean;
  size: FollowProject["size"];
  counting?: boolean;
  /** Said once, not at every look. */
  told: string;
}
interface Bringing {
  to: string;
  from: "git" | "saved";
  /** It stopped, in words. */
  err: string | null;
  /** It came by itself: no word about it. */
  quiet?: boolean;
}
type Unsaved = { changed: number; ahead: number; at: string };

const EVERY = 10 * 60_000;
const spaceAt = async (at: string) => ((s) => s.bavail * s.bsize)(await fs.promises.statfs(at));
const DAY = 24 * 60 * 60_000;
/** A middling line's upload, until this PC's own is known. */
const PER_SECOND = 2 * 1024 * 1024;
const WHY_PRIVATE: Record<PrivateWhy, string> = { keys: "It has keys in it", document: "It looks like a personal document", people: "It has people’s details in it", unsure: "Pigeon can’t tell what it is", you: "You locked it, or one it may come from" };
const WHY_OUT: Record<OutWhy, string> = {
  made: "A program makes it again",
  ignored: "The project says it isn’t worth keeping",
  link: "It’s a link to somewhere else",
  project: "It’s a project of its own",
  you: "You left it out",
  unreadable: "It couldn’t be read",
  name: "Its name can’t be used on every PC",
};
/** What the other PC said to being asked. */
const noOf = (v: unknown): "big" | "wide" | "off" | null => ((n) => (n === "big" || n === "wide" || n === "off" ? n : null))((v as { no?: unknown } | null)?.no);
const under = (p: string, dir: string) => {
  const rel = path.relative(path.resolve(dir), path.resolve(p));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

const LOST = { gone: "Your private repository isn’t on GitHub any more, so your projects aren’t saved. Pigeon can make it again in Settings > Sync & folders.", changed: "Something other than Pigeon changed your private repository, so your projects aren’t saved. Pigeon can put it right in Settings > Sync & folders." };

export class Follow {
  readonly kept: Kept;
  private repos: Repos;
  private now = new Map<string, Now>();
  private records = new Map<string, ProjectRecord>();
  /** The PC that wrote each of them last. */
  private recordPc = new Map<string, string>();
  /** What was asked of another PC, and what it said. */
  private wanted = new Map<string, { pc: string; no: "big" | "wide" | "off" | null }>();
  private everyday: EverydayFile;
  /** Another of your PCs said yes to all of them. */
  private everywhere = false;
  private unsaved = new Map<string, { pc: string } & Unsaved>();
  private state: FollowView["state"] = "offline";
  private asked = false;
  private queue: { id: string; o: Parameters<Project["sync"]>[0]; done: (() => void)[] }[] = [];
  /** Being looked at now. */
  private running = new Map<string, Promise<void>>();
  /** Those a message has waited for already: the next one doesn't. */
  private waited = new WeakSet<Promise<void>>();
  private toldLost: string | null = null;
  private busy = false;
  private due = new Map<string, NodeJS.Timeout>();
  private timers: NodeJS.Timeout[] = [];
  private bringing = new Map<string, Bringing & { part: number | null; left: number | null; run?: Promise<void>; stop?: AbortController }>();
  private chosen = new Map<string, string>();
  private stopping = new AbortController();
  private cleaned = 0;
  private lookedAt = 0;
  private keyFiles: FollowView["keyFiles"] = null;

  constructor(private h: FollowHost) {
    this.kept = new Kept(path.join(h.dir, "kept"), h.store);
    this.repos = new Repos(h.gh);
    this.everyday = new EverydayFile(path.join(h.dir, "everyday.json"));
    try {
      for (const [id, b] of Object.entries(JSON.parse(fs.readFileSync(this.bringFile(), "utf8")) as Record<string, Bringing>)) if (typeof b.to === "string") this.bringing.set(id, { to: b.to, from: b.from === "git" ? "git" : "saved", err: null, quiet: b.quiet === true, part: null, left: null });
    } catch {}
  }
  private bringFile = () => path.join(this.h.dir, "bringing.json");
  private keepBringing() {
    fs.mkdirSync(this.h.dir, { recursive: true });
    const tmp = `${this.bringFile()}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries([...this.bringing].map(([id, b]) => [id, { to: b.to, from: b.from, err: b.err, quiet: b.quiet }]))));
    fs.renameSync(tmp, this.bringFile());
  }

  /** Nothing is asked of GitHub on a PC that never used this: no store here, and nothing chosen. */
  start() {
    const go = () => void this.all();
    // Private files waited for a second way in: they go as soon as there is one.
    let was = this.h.safe();
    const look = () => {
      const now = this.h.safe();
      if (now && !was) go();
      was = now;
    };
    this.timers.push(setTimeout(go, 20_000), setInterval(go, this.h.everyMs ?? EVERY), setInterval(look, 3000), setInterval(() => void this.often(), this.h.everyMs ? 1000 : 30_000));
    for (const t of this.timers) t.unref?.();
    // (Cut off by a restart: it goes on.)
    for (const id of this.bringing.keys()) void this.fetchOne(id);
  }
  stop() {
    this.stopping.abort();
    for (const t of [...this.timers, ...this.due.values()]) clearTimeout(t);
  }

  private get(id: string): Now {
    let n = this.now.get(id);
    if (!n) this.now.set(id, (n = { outcome: null, at: null, looked: 0, saving: false, size: null, told: "" }));
    return n;
  }
  private known = (id: string) => this.h.projects().find((p) => p.id === id);
  private project(id: string, folder: string, told?: (p: { bytes: number; size: number }) => void, signal: AbortSignal = this.stopping.signal): Project {
    const { h } = this;
    return new Project({
      id, folder, dir: h.dir, store: h.store, gh: h.gh, kept: this.kept, pc: h.pc, safe: h.safe, log: h.log, signal, told,
      busy: () => h.working().some((w) => under(w, folder) || under(folder, w)),
    });
  }

  // ------------------------------------------------------------ what's known

  /** The records, and what other PCs still have to themselves. */
  async refresh(now = false): Promise<FollowView["state"]> {
    this.lookedAt = Date.now();
    this.state = await this.h.store.state(now);
    this.asked = true;
    if (this.state !== "ready") return this.state;
    const read = await this.h.store.read("project");
    this.records = new Map([...read].map(([id, e]) => [id, e.value as ProjectRecord]));
    this.recordPc = new Map([...read].map(([id, e]) => [id, e.pc]));
    this.wanted = new Map([...(await this.h.store.read("wanted"))].map(([id, e]) => [id, { pc: e.pc, no: noOf(e.value) }]));
    this.everywhere = ((await this.h.store.read("everyday")).get("answer")?.value as { yes?: boolean } | undefined)?.yes === true;
    const names: string[] = [];
    let files = 0;
    for (const [id, r] of this.records) {
      if (r.mode !== "own" || r.off) continue;
      const n = [...(await this.h.store.read(`files:${id}`)).values()].filter((e) => (e.value as { hash: string | null }).hash).length;
      if (n) (files += n), names.push(this.known(id)?.label ?? r.name);
    }
    this.keyFiles = files ? { files, projects: names } : null;
    this.unsaved.clear();
    for (const [at, e] of await this.h.store.read("unsaved")) {
      const u = e.value as Unsaved & { project: string };
      const had = this.unsaved.get(u.project);
      if (e.pc === this.h.pc() || (!u.changed && !u.ahead) || (had && had.at > u.at) || !at) continue;
      this.unsaved.set(u.project, { pc: e.pc, changed: u.changed, ahead: u.ahead, at: u.at });
    }
    return this.state;
  }

  async view(): Promise<FollowView> {
    if (!this.asked) await this.refresh().catch(() => undefined);
    return { state: this.state, problem: this.h.store.problem, lost: this.state === "offline" ? this.h.store.lost : null, projects: this.h.projects().map((p) => this.one(p)), everyday: { answer: this.everyday.get().answer, offer: this.offer() }, safe: this.h.safe(), otherPc: this.h.otherPc(), canSaveNew: this.h.connected() && (this.state === "ready" || this.state === "no-store"), keyFiles: this.keyFiles };
  }

  private one(p: KnownProject): FollowProject {
    const n = this.get(p.id);
    const rec = this.records.get(p.id);
    const b = this.bringing.get(p.id);
    const o = n.outcome;
    const saved = rec?.mode === "saved" && !rec.off;
    const own = !!p.repo || (rec?.mode === "own" && !rec.off);
    const state: FollowProject["state"] = b ? (b.err ? "waiting" : "coming") : !p.folder ? (saved || p.repo ? "away" : "only") : saved ? (n.saving || !o ? "saving" : o.did === "synced" ? "saved" : o.did) : own ? "own" : "off";
    return {
      id: p.id,
      label: p.label,
      folder: p.folder && this.h.shown(p.folder),
      hasChatFolder: p.hasChatFolder,
      state,
      why: b?.err ?? (saved || own ? (o?.why ?? null) : null),
      at: n.at,
      size: n.size,
      cannot: p.folder && !saved && !own && tooWide(p.folder, this.h.home()) ? "It holds more than one project, so it can’t be added whole." : null,
      progress: b && !b.err ? { part: b.part, left: b.left } : null,
      asks: o?.asks ?? [],
      gone: o?.gone ?? null,
      goneFrom: o?.goneFrom ?? "here",
      ask: o?.ask ?? null,
      lost: o?.lost ?? [],
      syncedBy: p.folder && !own ? syncedBy(p.folder) : null,
      held: [...(o?.waiting ?? []), ...(o?.cant ?? []), ...(o?.coming ?? []).map((c) => ({ path: c.path, why: `It’s very big, and still on its way from ${c.pc}.` }))].slice(0, 200),
      beside: o?.beside ?? [],
      unsaved: this.unsavedOf(p.id),
      quiet: !!p.quiet,
      unticked: this.everyday.get().left.includes(p.id),
      onlyHere: state === "off" && !!this.h.otherPc(),
      files: this.filesOf(p.id, saved ? rec! : null),
    };
  }
  private filesOf(id: string, saved: ProjectRecord | null): FollowProject["files"] {
    const e = this.everyday.get();
    const w = this.wanted.get(id);
    const came = e.came[id];
    return { pc: came?.pc ?? (saved ? this.recordPc.get(id) : w?.no ? w.pc : null) ?? this.h.otherPc(id), theirs: saved ? null : (this.h.theirPc?.(id) ?? null), asked: !!e.asked[id], sending: !!saved && !saved.whole, no: e.asked[id] && !saved ? (w?.no ?? null) : null, came: came?.files ?? null };
  }
  /** The projects whose files Pigeon keeps. */
  saved = () => new Set([...this.records].filter(([, r]) => r.mode === "saved" && !r.off).map(([id]) => id));
  private unsavedOf(id: string) {
    const u = this.unsaved.get(id);
    return u ? { pc: u.pc, changed: u.changed, ahead: u.ahead } : null;
  }

  /** How many files each has, one project after another: the list is told as each is done. */
  async count(): Promise<void> {
    for (const p of this.h.projects()) {
      const n = this.get(p.id);
      if (!p.folder || p.repo || n.size || n.counting || this.one(p).cannot) continue;
      n.counting = true;
      try {
        // (Every file of 84 GB isn't read only to say how much it is.)
        const m = await this.project(p.id, p.folder).measure();
        if (hugeProject(m)) {
          n.size = { ...m, private: 0, big: 0, minutes: Math.round(m.bytes / PER_SECOND / 60), huge: true };
          continue;
        }
        const v = await this.project(p.id, p.folder).preview("saved");
        const bytes = v.files.reduce((s, f) => s + f.size, 0);
        n.size = { files: v.files.length, bytes, private: v.files.filter((f) => f.why).length, big: v.files.filter((f) => f.kind === "big").length, minutes: Math.round(bytes / PER_SECOND / 60), huge: false };
      } catch (e) {
        this.h.log(`counting ${projectKey(p.id)}: ${(e as Error).message}`);
      } finally {
        n.counting = false;
        this.h.changed();
      }
    }
  }

  async look(id: string, choices?: Record<string, FollowChoice>): Promise<FollowLook | { err: string }> {
    const p = this.known(id);
    if (!p?.folder) return { err: "Its folder isn’t on this PC." };
    const rec = this.records.get(id);
    try {
      const v = await this.project(id, p.folder).preview(p.repo ? "own" : "saved", { ...(rec?.choices ?? {}), ...(choices ?? {}) }, !rec || !!rec.off);
      const count = (k: string) => v.files.filter((f) => f.kind === k).length;
      const cut = (k: string) => v.files.filter((f) => f.kind === k).slice(0, 500);
      return {
        id,
        label: p.label,
        counts: { ordinary: count("ordinary"), private: count("private"), big: count("big"), out: v.out.length },
        bytes: v.files.reduce((s, f) => s + f.size, 0),
        files: [...cut("private"), ...cut("big"), ...cut("ordinary")].map((f) => ({ path: f.path, size: f.size, kind: f.kind, chosen: f.chosen, why: f.why && WHY_PRIVATE[f.why] })),
        out: v.out.slice(0, 500).map((x) => ({ path: x.path, why: WHY_OUT[x.why], yours: x.why === "you" })),
        held: v.waiting.slice(0, 200),
      };
    } catch (e) {
      return { err: (e as Error).message };
    }
  }

  // ------------------------------------------------------------ your choices

  /** The locked place on GitHub, made if there isn't one yet. Answers why not, in words. `quiet`: nothing opens to sign in. */
  async prepare(quiet = false): Promise<string | null> {
    try {
      if (quiet) await this.h.gh.user();
      await this.h.keys();
      const st = await this.h.store.make();
      return st === "ready" ? null : st === "no-keys" ? "Let this PC in from your other PC first, in Settings > PCs & phones." : (this.h.store.problem ?? "GitHub couldn’t be reached. Try again in a moment.");
    } catch (e) {
      return (e as Error).message;
    }
  }

  /** Only what was ticked, once you've seen it. */
  async add(list: { id: string; choices: Record<string, FollowChoice> }[]): Promise<{ ok: boolean; err?: string }> {
    const added: string[] = [];
    try {
      await this.h.keys();
      const st = await this.h.store.make();
      if (st !== "ready") return { ok: false, err: st === "no-keys" ? "Let this PC in from your other PC first, then add projects." : (this.h.store.problem ?? "GitHub couldn’t be reached. Try again in a moment.") };
      await this.refresh();
      for (const { id, choices } of list) {
        const p = this.known(id);
        if (!p?.folder) return { ok: false, err: "Its folder isn’t on this PC." };
        const no = this.one(p).cannot;
        if (no) return { ok: false, err: no };
        const r = await this.addOne(p, choices);
        if (r) return { ok: false, err: r };
        added.push(id);
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, err: (e as Error).message };
    } finally {
      await this.refresh().catch(() => undefined);
      // (Only now are they known as yours to save.)
      for (const id of added) this.nudge(id, 0);
      this.h.changed();
    }
  }
  private async addOne(p: KnownProject, choices: Record<string, FollowChoice>): Promise<string | null> {
    const proj = this.project(p.id, p.folder!);
    for (let i = 0; i < 4; i++) {
      const got = await proj.record();
      if (got && !got.rec.off && got.rec.mode === "saved") {
        // It follows you already, from another PC. Two folders that only share a name never become one.
        const is = await proj.sameAsHere();
        if (is === "another") return `Another project called ${p.label} already follows you from your other PC. Rename this one’s folder, then add it.`;
        // (Not certain, or not sent yet from the other one: you're asked, by syncNow.) What you locked or left out just now holds.
        return Object.keys(choices).length && !(await proj.choose(choices)) ? "GitHub couldn’t be reached. Try again in a moment." : null;
      }
      const mode = p.repo ? "own" : "saved";
      const size = mode === "saved" ? await proj.measure().catch(() => null) : null;
      // Saved before, then stopped: only the same project goes on with what's there.
      let repo: Repo | null = got?.rec.repo ?? null;
      if (repo && mode === "saved") {
        const st = (await this.repos.standing(repo, { fresh: true })).standing;
        if (st === "unknown") return "GitHub couldn’t be reached. Try again in a moment.";
        if (st !== "yours") repo = null;
      }
      const was = mode === "saved" && repo ? await proj.sameAsHere(true) : "nothing-there";
      if (was === "another") return `Another project called ${p.label} was saved before. Rename this one’s folder, then add it.`;
      if (mode === "saved") repo ??= await this.makeRepo(p);
      const w = await this.h.store.write([{ kind: "project", id: p.id, value: { v: 1, name: p.label, mode, repo: mode === "saved" ? repo : null, choices: { ...(got?.rec.choices ?? {}), ...choices }, by: thisPc(this.h.dir), ...(repo && repo.id === got?.rec.repo?.id && got?.rec.whole ? { whole: true } : {}), ...(size ? { bytes: size.bytes, ...(hugeProject(size) ? { huge: true } : {}) } : {}) } satisfies ProjectRecord, expect: got?.rev ?? 0 }]);
      if (w.ok) {
        if (was !== "unsure" && was !== "part") proj.claim(was === "nothing-there");
        fs.rmSync(this.madeFile(p.id), { force: true });
        return null;
      }
      if (!w.conflict) return w.err;
    }
    return "Your other PCs kept changing it at the same time. Try again in a moment.";
  }
  private madeFile = (id: string) => path.join(this.h.dir, `made-${projectKey(id)}.json`);
  /** Written down as soon as it's there, so a try that was cut off doesn't leave a second one. */
  private async makeRepo(p: KnownProject): Promise<Repo> {
    try {
      const had = JSON.parse(fs.readFileSync(this.madeFile(p.id), "utf8")) as Repo;
      if ((await this.repos.standing(had, { fresh: true })).standing === "yours") return had;
    } catch {}
    const m = await this.repos.make(slug(p.label), "Files of a project, kept by Pigeon.");
    if (!m.ok) throw new Error(m.err);
    fs.mkdirSync(this.h.dir, { recursive: true });
    fs.writeFileSync(this.madeFile(p.id), JSON.stringify(m.repo));
    return m.repo;
  }

  /** No PC saves it any more. What's on GitHub, and on each PC, stays. */
  async stopSaving(id: string): Promise<{ ok: boolean; err?: string }> {
    for (let i = 0; i < 4; i++) {
      const e = (await this.h.store.read("project")).get(id);
      if (!e) return { ok: true };
      const w = await this.h.store.write([{ kind: "project", id, value: { ...(e.value as ProjectRecord), off: true }, expect: e.rev }]);
      if (w.ok) {
        await this.refresh();
        this.h.changed();
        return { ok: true };
      }
      if (!w.conflict) return { ok: false, err: w.err };
    }
    return { ok: false, err: "Try again in a moment." };
  }
  async choose(id: string, c: Record<string, FollowChoice | null>): Promise<{ ok: boolean; err?: string }> {
    const p = this.known(id);
    if (!p?.folder) return { ok: false, err: "Its folder isn’t on this PC." };
    if (!(await this.project(id, p.folder).choose(c))) return { ok: false, err: "GitHub couldn’t be reached. Try again in a moment." };
    this.nudge(id, 0);
    return { ok: true };
  }
  async answer(id: string, file: string, how: "mine" | "theirs" | "separate"): Promise<{ ok: boolean; err?: string }> {
    return this.said(id, { choose: { [file]: how } });
  }
  allowGone = (id: string) => this.said(id, { allowGone: true });
  /** Your yes to what it asks: this folder is that project; GitHub's changed copy is saved afresh from here; or its first files go up from here. */
  async confirm(id: string, what: "same" | "again" | "first"): Promise<{ ok: boolean; err?: string }> {
    const p = this.known(id);
    if (!p?.folder) return { ok: false, err: "Its folder isn’t on this PC." };
    if (what === "again") return this.said(id, { again: true });
    if (what === "first") {
      const err = await this.project(id, p.folder).takeOver();
      return err ? { ok: false, err } : this.said(id, {});
    }
    this.project(id, p.folder).claim();
    return this.said(id, {});
  }
  /** Your yes to the private repository being made again, or put right, from this PC. */
  async mend(): Promise<{ ok: boolean; err?: string }> {
    await this.h.gh.user();
    const st = await this.h.store.mend();
    await this.refresh().catch(() => undefined);
    this.h.changed();
    if (st !== "ready") return { ok: false, err: this.h.store.problem ?? "GitHub couldn’t be reached. Try again in a moment." };
    void this.all();
    return { ok: true };
  }
  private async said(id: string, o: Parameters<Project["sync"]>[0]) {
    await this.sync(id, o);
    const r = this.get(id).outcome;
    return r && r.did !== "synced" && r.why ? { ok: false, err: r.why } : { ok: true };
  }

  // ------------------------------------------------------------ when

  /** Everything, one after another. */
  async all(): Promise<void> {
    await this.everything();
    void this.countForOffer();
  }
  private async everything(): Promise<void> {
    try {
      // (You don't use this yet: GitHub is asked now and then only, for what another PC began.)
      if (this.asked && this.state === "no-store" && Date.now() - this.lookedAt < 60 * 60_000) return;
      const st = await this.refresh();
      const lost = st === "offline" ? this.h.store.lost : null;
      if (lost && lost !== this.toldLost) this.h.tell(LOST[lost], null);
      if (lost || st === "ready") this.toldLost = lost;
      if (st !== "ready") return this.h.changed();
      if (this.h.sharing()) await this.shareKeys();
      for (const p of this.h.projects()) if (p.folder && !this.bringing.has(p.id)) this.nudge(p.id, 0);
      if (Date.now() - this.cleaned > DAY) {
        this.cleaned = Date.now();
        await this.clean();
      }
      await this.inTurn(async () => {
        await this.askedHere();
        await this.fetchAsked();
        await this.everyone();
      });
    } catch (e) {
      this.h.log(`projects: ${(e as Error).message}`);
    }
    this.h.changed();
  }

  // ------------------------------------------------------------ every project, by itself (K1)

  private turns: Promise<void> = Promise.resolve();
  /** One look at a time adds projects: two would make two of one. */
  private inTurn(fn: () => Promise<void>): Promise<void> {
    const run = this.turns.then(fn);
    this.turns = run.catch(() => undefined);
    return run;
  }
  private looking = false;
  private counted = false;
  /** Between the looks at everything: what's asked of this PC, and what this PC waits for. */
  private async often() {
    if (this.looking || this.stopping.signal.aborted || !this.h.connected()) return;
    const waits = Object.keys(this.everyday.get().asked).length > 0;
    const gap = this.h.everyMs ? 1000 : waits ? 60_000 : this.state === "ready" ? 2 * 60_000 : 5 * 60_000;
    if (Date.now() - this.lookedAt < gap) return;
    this.looking = true;
    try {
      const was = this.state;
      if ((await this.refresh()) !== "ready") return;
      if (was !== "ready") return void this.all();
      await this.inTurn(async () => {
        await this.askedHere();
        await this.fetchAsked();
      });
    } catch (e) {
      this.h.log(`projects: ${(e as Error).message}`);
    } finally {
      this.looking = false;
      this.h.changed();
    }
  }

  /** Those that could be kept and aren't yet. */
  private candidates() {
    const { left } = this.everyday.get();
    return this.h.projects().filter((p) => p.folder && !p.repo && !p.quiet && !this.records.has(p.id) && !left.includes(p.id) && !this.bringing.has(p.id));
  }
  private can = (p: KnownProject) => !tooWide(p.folder!, this.h.home());
  private mayOffer = () => this.asked && this.h.settled() && this.h.connected() && (this.state === "ready" || this.state === "no-store");
  private offer(): boolean {
    if (this.everyday.get().answer || !this.mayOffer()) return false;
    // (Once all are counted: a list that grows while you read it is no question.)
    return this.counted && this.candidates().some((p) => this.can(p) && !!this.get(p.id).size?.files);
  }
  private async countForOffer() {
    if (this.everyday.get().answer || !this.mayOffer() || !this.candidates().some(this.can)) return;
    await this.count();
    this.counted = true;
    this.h.changed();
  }
  /** Your answer (K1). */
  /** `unticked`: those you saw and left out. */
  async setEveryday(yes: boolean, list: { id: string; choices: Record<string, FollowChoice> }[], unticked: string[] = []): Promise<{ ok: boolean; err?: string }> {
    if (!yes) {
      this.everyday.set({ answer: "no" });
      this.h.changed();
      return { ok: true };
    }
    const ids = list.map((x) => x.id);
    // (An empty one had no tick to take away: it's new once there is something in it.)
    const all = [...unticked, ...this.candidates().filter((p) => !!this.get(p.id).size?.files).map((p) => p.id)];
    // (First of all: whatever goes wrong after this, those stay here.)
    this.everyday.set({ left: [...new Set([...this.everyday.get().left.filter((id) => !ids.includes(id)), ...all.filter((id) => !ids.includes(id))])] });
    if (ids.length) {
      const r = await this.add(list);
      if (!r.ok) return r;
    } else {
      const err = await this.prepare();
      if (err) return { ok: false, err };
    }
    this.everyday.set({ answer: "yes" });
    // (For your other PCs: what follows you comes there by itself.)
    await this.sayYes().catch(() => undefined); // (tried again at each look)
    this.h.changed();
    return { ok: true };
  }
  private async sayYes() {
    const e = (await this.h.store.read("everyday")).get("answer");
    if ((e?.value as { yes?: boolean } | undefined)?.yes === true) return void (this.everywhere = true);
    if ((await this.h.store.write([{ kind: "everyday", id: "answer", value: { yes: true }, expect: e?.rev ?? 0 }])).ok) this.everywhere = true;
    else this.h.log("projects: your yes isn't on GitHub yet, so your other PCs don't know; tried again at the next look");
  }
  /** A new one that stays on this PC. */
  leave(id: string): { ok: boolean } {
    this.everyday.set({ left: [...new Set([...this.everyday.get().left, id])] });
    return { ok: true };
  }
  /** After your yes: new projects are added, and those of your other PCs come. */
  private async everyone() {
    const e = this.everyday.get();
    // (Your yes on another PC lets its projects come here. What goes up from this PC waits for your answer on this one.)
    const { answer } = e;
    const had = new Set(this.everyday.get().had);
    for (const p of this.h.projects()) if (p.folder && this.records.get(p.id)?.mode === "saved") had.add(p.id);
    if (had.size !== e.had.length) this.everyday.set({ had: [...had] });
    if (!this.h.settled()) return;
    if (answer === "yes" || (!answer && this.everywhere)) {
      const come = this.h.projects().filter((p) => {
        const r = this.records.get(p.id);
        return !present(p) && !p.quiet && r?.mode === "saved" && !r.off && r.whole && !r.huge && r.bytes !== undefined && !had.has(p.id) && !this.bringing.has(p.id);
      });
      if (come.length) this.bring(come.map((p) => p.id), true);
    }
    if (!this.h.connected()) return;
    if (answer === "yes" && !this.everywhere) await this.sayYes().catch(() => undefined);
    await this.sizes();
    if (answer !== "yes") return;
    for (const p of this.candidates()) {
      if (this.stopping.signal.aborted) return;
      // (A very big one you were told about isn't counted over and over.)
      if (!this.can(p) || (this.everyday.get().told.includes(p.id) && this.get(p.id).size?.huge)) continue;
      const n = this.get(p.id);
      const m = await this.project(p.id, p.folder!).measure().catch(() => null);
      if (!m?.files) continue;
      if (hugeProject(m)) {
        n.size = { ...m, private: 0, big: 0, minutes: Math.round(m.bytes / PER_SECOND / 60), huge: true };
        const { told } = this.everyday.get();
        if (told.includes(p.id)) continue;
        this.everyday.set({ told: [...told, p.id] });
        this.h.tell(`${p.label} is very big, so it stays only on this PC. Right-click it to keep it on every PC.`, p.id);
        continue;
      }
      await this.addQuietly(p);
    }
  }
  /** One added without you there: nothing opens, and it's tried again at the next look. */
  private async addQuietly(p: KnownProject): Promise<boolean> {
    let err: string | null;
    try {
      err = await this.addOne(p, {});
    } catch (e) {
      err = (e as Error).message;
    }
    if (err) {
      this.h.log(`adding a project: ${err}`);
      return false;
    }
    await this.refresh();
    this.nudge(p.id, 0);
    return true;
  }
  /** Files that come by themselves never fill the disk. */
  private async room(to: string, bytes: number): Promise<boolean> {
    try {
      let at = to;
      while (!fs.existsSync(at) && path.dirname(at) !== at) at = path.dirname(at);
      const s = await (this.h.space ?? spaceAt)(at);
      return s > 10e9 + bytes * 2; // (the files, and Pigeon's own copy of them)
    } catch {
      return false;
    }
  }
  private sizedAt = new Map<string, number>();
  /** How much each saved project is, for your other PCs: once a day, written down when it says something new. */
  private async sizes() {
    for (const p of this.h.projects()) {
      const rec = this.records.get(p.id);
      if (this.stopping.signal.aborted) return;
      if (!p.folder || rec?.mode !== "saved" || rec.off || !rec.whole || Date.now() - (this.sizedAt.get(p.id) ?? 0) < DAY) continue;
      // (Another project of that name, not mixed with the saved one, says nothing about it.)
      if (this.get(p.id).outcome?.did !== "synced") continue;
      const m = await this.project(p.id, p.folder).measure().catch(() => null);
      if (!m) continue;
      this.sizedAt.set(p.id, Date.now());
      const huge = hugeProject(m);
      if (rec.bytes !== undefined && huge === !!rec.huge && m.bytes < rec.bytes * 1.5 + 1e8) continue;
      const got = (await this.h.store.read("project")).get(p.id);
      const now = got?.value as ProjectRecord | undefined;
      if (!got || now?.mode !== "saved" || now.off) continue;
      const { huge: _, ...rest } = now;
      const value: ProjectRecord = { ...rest, bytes: m.bytes, ...(huge ? { huge: true } : {}) };
      if ((await this.h.store.write([{ kind: "project", id: p.id, value, expect: got.rev }])).ok) this.records.set(p.id, value);
      else this.sizedAt.delete(p.id);
    }
  }
  /** Projects with their own repository whose key files (.env) go with the rest of your setup. */
  private async shareKeys() {
    for (const p of this.h.projects()) {
      if (!p.folder || !p.repo || p.quiet || this.records.has(p.id) || tooWide(p.folder, this.h.home())) continue;
      const v = await this.project(p.id, p.folder).preview("own").catch(() => null);
      if (!v?.files.length) continue;
      const w = await this.h.store.write([{ kind: "project", id: p.id, value: { v: 1, name: p.label, mode: "own", repo: null, choices: {} } satisfies ProjectRecord, expect: 0 }]);
      if (w.ok) this.records.set(p.id, { v: 1, name: p.label, mode: "own", repo: null, choices: {} });
    }
  }

  /** Looked at in a moment; several asks close together make one. */
  nudge(id: string, ms = 5000) {
    const t = this.due.get(id);
    if (t) clearTimeout(t);
    const timer = setTimeout(() => {
      this.due.delete(id);
      void this.sync(id);
    }, ms);
    timer.unref?.();
    this.due.set(id, timer);
  }
  /** A reply finished there. */
  replied(folder: string) {
    for (const p of this.h.projects()) if (p.folder && under(folder, p.folder)) this.nudge(p.id);
  }

  sync(id: string, o: Parameters<Project["sync"]>[0] = {}): Promise<void> {
    if (this.stopping.signal.aborted) return Promise.resolve();
    return new Promise((done) => {
      const same = this.queue.find((q) => q.id === id);
      if (same) {
        same.o = { ...same.o, ...o, choose: { ...same.o?.choose, ...o?.choose } };
        same.done.push(done);
      } else if (Object.keys(o ?? {}).length) this.queue.unshift({ id, o, done: [done] });
      else this.queue.push({ id, o, done: [done] });
      void this.work();
    });
  }
  private async work() {
    if (this.busy) return;
    this.busy = true;
    for (let q = this.queue.shift(); q; q = this.queue.shift()) {
      // (One a message waits for may be at it already: never two at once in one project.)
      while (this.running.has(q.id)) await this.running.get(q.id);
      await this.runOne(q.id, q.o);
      for (const d of q.done) d();
    }
    this.busy = false;
  }
  private runOne(id: string, o: Parameters<Project["sync"]>[0]): Promise<void> {
    const it = this.syncNow(id, o)
      .catch((e) => this.h.log(`a project: ${(e as Error).stack}`))
      .finally(() => (this.running.delete(id), (this.get(id).looked = Date.now())));
    this.running.set(id, it);
    return it;
  }
  private async syncNow(id: string, o: Parameters<Project["sync"]>[0]) {
    const p = this.known(id);
    if (!p?.folder || this.stopping.signal.aborted) return;
    const rec = this.records.get(id);
    if (p.repo && this.state === "ready") await this.sayUnsaved(p);
    if (!rec || rec.off) return;
    const n = this.get(id);
    n.saving = true;
    this.h.changed();
    try {
      const proj = this.project(id, p.folder);
      // One with the same name that another PC saves isn't this folder for certain: they're never mixed.
      let is: Awaited<ReturnType<Project["sameAsHere"]>> = "this";
      let stop: ReturnType<Project["said"]> = null;
      if (rec.mode === "saved")
        try {
          is = await proj.sameAsHere();
        } catch (e) {
          stop = proj.said(e);
          if (!stop) throw e;
          // (Your yes to saving it afresh: that's what the sync does.)
          if (o?.again && stop.ask === "again") stop = null;
        }
      const r: Outcome = stop
        ? { ...nothing(), ...stop }
        : is === "another" || is === "unsure" || is === "part"
          ? { ...nothing(), did: "stopped", why: is === "another" ? `Another project called ${p.label} is saved from your other PC. Rename this one’s folder to save it too.` : NOT_SURE(p.label), again: null, ask: "same" }
          : is === "nothing-there"
            ? { ...nothing(), did: "waiting", why: SENDING, again: 60_000, ask: "first" }
            : await proj.sync(o);
      n.outcome = r;
      if (r.did === "synced") n.at = new Date().toISOString();
      // (A very big file is left until nothing has written to it for two minutes: then it's looked at again.)
      const again = r.again ?? (r.again === undefined && r.waiting.some((x) => x.why === WRITTEN_TO) ? 150_000 : null);
      if (again) this.nudge(id, again);
      const say = r.gone ? (r.goneFrom === "there" ? `${r.gone} files of ${p.label} are gone from GitHub. Should they go from this PC too?` : `${r.gone} files are gone from ${p.label} on this PC. Should they go from your other PCs too?`) : r.asks.length ? `${r.asks[0].path} in ${p.label} is different on ${r.asks[0].pc}. Choose which to use.` : r.did === "stopped" ? `${p.label} isn’t being saved. ${r.why}` : r.beside.length ? `You and another PC both changed a file in ${p.label}. Both are kept.` : "";
      if (say && say !== n.told) this.h.tell(say, id);
      n.told = say;
    } catch (e) {
      n.outcome = { ...nothing(), did: "waiting", why: "It didn’t work this time. Pigeon tries again by itself.", again: 5 * 60_000 };
      this.nudge(id, 5 * 60_000);
      throw e;
    } finally {
      n.saving = false;
      this.h.changed();
    }
  }

  /** Work its own repository doesn't have yet, for your other PCs to say so. */
  private async sayUnsaved(p: KnownProject) {
    const git = (args: string[]) => run(p.folder!, args, { env: { GIT_OPTIONAL_LOCKS: "0" }, stallMs: 60_000 });
    const [st, ahead] = await Promise.all([git(["status", "--porcelain=v1", "-z", "--untracked-files=normal"]), git(["rev-list", "--count", "--branches", "--not", "--remotes"])]);
    if (!st.ok || !ahead.ok) return;
    const u = { changed: st.out.toString("utf8").split("\0").filter(Boolean).length, ahead: Number(ahead.out.toString().trim()) || 0 };
    const at = `${projectKey(p.id)}|${this.h.pc()}`;
    const had = (await this.h.store.read("unsaved")).get(at);
    const was = had?.value as Unsaved | undefined;
    // (Each is a version in the private repository: said when it matters, not at every file.)
    const none = (x?: { changed: number; ahead: number }) => !x || (!x.changed && !x.ahead);
    if (none(was) === none(u) && (none(u) || Date.now() - Date.parse(was!.at) < 60 * 60_000)) return;
    await this.h.store.write([{ kind: "unsaved", id: at, value: none(u) ? null : { project: p.id, ...u, at: new Date().toISOString() }, expect: had?.rev ?? 0 }]);
  }

  /** Before a message goes to a chat there: your other PC's files first, if that's quick. */
  async before(id: string, ms = 10_000): Promise<void> {
    const rec = this.records.get(id);
    const n = this.get(id);
    if (!rec || rec.off || this.stopping.signal.aborted || Date.now() - n.looked < 60_000) return;
    // (Not in the line behind another project's hours of upload; and for its own, only the first message waits.)
    const run = this.running.get(id) ?? this.runOne(id, {});
    if (this.waited.has(run)) return;
    this.waited.add(run);
    await Promise.race([run, new Promise((r) => setTimeout(r, ms).unref?.())]);
  }

  /** What nothing needs any more: old copies, old pieces, git's own leftovers. */
  private async clean() {
    this.kept.clear();
    for (const [id, r] of this.records) if (r.repo && fs.existsSync(path.join(this.h.dir, "saved", `${projectKey(id)}.git`))) await new Bare(path.join(this.h.dir, "saved", `${projectKey(id)}.git`), () => null).tidy();
    const repo = this.h.store.repo();
    if (!repo) return;
    const used = new Set<number>();
    for (const e of (await this.h.store.all()).values()) {
      const v = e.value as { pieces?: { a: number }[]; old?: { at: string; ids: number[] }[] };
      for (const p of v.pieces ?? []) used.add(p.a);
      for (const o of v.old ?? []) if (Date.now() - Date.parse(o.at) < 30 * DAY) for (const a of o.ids) used.add(a);
    }
    await clearPieces(this.h.gh, repo, used);
  }

  // ------------------------------------------------------------ bringing projects here

  bringList(): BringRow[] {
    const all = this.h.projects();
    const away = all.filter((p) => !present(p));
    const taken = new Map(all.flatMap((p) => (p.folder ? [[path.resolve(p.folder).toLowerCase(), p.id] as const] : [])));
    const places = planPlaces(away.map((p) => ({ id: p.id, name: p.label, place: p.place })), { home: this.h.home(), documents: this.h.documents(), into: this.into, taken: (f, id) => taken.has(path.resolve(f).toLowerCase()) && taken.get(path.resolve(f).toLowerCase()) !== id });
    return all.map((p): BringRow => {
      const base = { id: p.id, label: p.label, unsaved: this.unsavedOf(p.id) };
      if (p.folder) return { ...base, from: "here", to: p.folder, shown: this.h.shown(p.folder) };
      if (p.hasChatFolder) return { ...base, from: "here", to: null, shown: null };
      const rec = this.records.get(p.id);
      const from = rec && !rec.off && rec.mode === "saved" ? "saved" : p.repo ? "git" : "none";
      const to = from === "none" ? null : (this.chosen.get(p.id) ?? this.bringing.get(p.id)?.to ?? places.get(p.id)!);
      return { ...base, from, to, shown: to && this.h.shown(to) };
    });
  }
  private into: string | null = null;
  /** A local folder was chosen explicitly. A late download mustn't replace it. */
  folderChanged(id: string) {
    this.bringing.get(id)?.stop?.abort();
    if (this.bringing.delete(id)) this.keepBringing();
    this.chosen.delete(id);
    this.now.delete(id);
    this.sizedAt.delete(id);
    this.here(id, null);
    this.seen(id);
    this.h.changed();
  }
  /** You chose a folder: for all of them (null), or one. One that is that project already is used as it is. */
  async place(id: string | null, folder: string): Promise<void> {
    if (id === null) {
      this.into = folder;
      this.chosen.clear();
      return;
    }
    const row = this.bringList().find((r) => r.id === id);
    if (!row) return;
    if (row.from === "here") return void (this.h.setFolder(id, folder), this.h.changed());
    if (row.from === "none") return void (this.h.setFolder(id, folder), this.h.changed());
    // The folder itself, when it's empty or the project; otherwise in it, under its own name.
    const empty = !fs.existsSync(folder) || !fs.readdirSync(folder).length;
    // (Not certain: you chose it, so it's used, and you're asked before any file is touched. Nothing to
    // tell it by yet, as its first files are still on their way up: then by its name.)
    const named = [row.label, path.basename(row.to!)].some((n) => sameName(n) === sameName(path.basename(folder)));
    const is = empty || row.from !== "saved" ? null : await this.project(id, folder).sameAsHere().catch((e: Error) => {
      this.h.log(`a folder: ${e.message}`);
      throw new Error("GitHub couldn’t be reached. Try again in a moment.");
    });
    const mine = empty || (is ? is === "this" || is === "part" || is === "unsure" || (is === "nothing-there" && named) : fs.existsSync(path.join(folder, ".git")));
    // "I already have it": used as it is, and a download under way stops.
    if (mine && !empty) {
      if (row.from === "git" && ["taken", "free"].includes((await lookAt(folder, this.known(id)!.repo!, { fetch: false })).kind)) throw new Error("That folder is another project.");
      this.bringing.get(id)?.stop?.abort();
      this.arrived(id, folder);
      this.nudge(id, 0);
      return;
    }
    this.chosen.set(id, mine ? folder : path.join(folder, path.basename(row.to!)));
    const b = this.bringing.get(id);
    if (!b) return;
    b.stop?.abort();
    this.bringing.delete(id);
    this.bring([id]);
  }

  /** "Download 2 projects": each by itself, and on after a restart. */
  bring(ids: string[], quiet = false): { ok: boolean; err?: string } {
    for (const r of this.bringList()) {
      if (!ids.includes(r.id) || !r.to || (r.from !== "git" && r.from !== "saved")) continue;
      this.bringing.set(r.id, { to: r.to, from: r.from, err: null, quiet, part: null, left: null });
    }
    this.keepBringing();
    for (const id of ids) void this.fetchOne(id);
    this.h.changed();
    return { ok: true };
  }
  private turn: Promise<void> = Promise.resolve();
  private fetchOne(id: string): Promise<void> {
    const b = this.bringing.get(id);
    if (!b) return Promise.resolve();
    if (b.run) return b.run;
    b.err = null;
    // (One at a time: they share the line.)
    b.run = this.turn = this.turn.then(() => this.fetchNow(id)).catch((e) => this.failed(id, (e as Error).message));
    return b.run;
  }
  private failed(id: string, why: string, again: number | null = 5 * 60_000) {
    const b = this.bringing.get(id);
    if (!b) return;
    b.err = why;
    b.run = undefined;
    if (again && !this.stopping.signal.aborted) {
      const t = setTimeout(() => void this.fetchOne(id), again);
      t.unref?.();
      this.timers.push(t);
    }
    this.h.changed();
  }
  private async fetchNow(id: string): Promise<void> {
    // (Just started: which projects there are isn't known yet. That's not the same as this one being gone.)
    for (let i = 0; i < 600 && !this.h.projects().length && !this.stopping.signal.aborted; i++) await new Promise((r) => setTimeout(r, 200));
    const b = this.bringing.get(id);
    const p = this.known(id);
    if (!b || this.stopping.signal.aborted) return;
    if (!this.h.projects().length) return this.failed(id, "Your projects couldn’t be read yet. Pigeon tries again by itself.", 60_000);
    if (!p || present(p)) return this.arrived(id, null);
    // (It comes by itself: only with room for it, looked at as its turn comes. Tried again at the next look.)
    if (b.quiet && !(await this.room(b.to, this.records.get(id)?.bytes ?? 0))) {
      this.bringing.delete(id);
      this.keepBringing();
      return this.h.changed();
    }
    b.stop = new AbortController();
    const signal = AbortSignal.any([b.stop.signal, this.stopping.signal]);
    // (You chose another folder meanwhile.)
    const over = () => signal.aborted || this.bringing.get(id) !== b;
    const began = Date.now();
    let said = 0;
    const far = (part: number) => {
      b.part = part;
      b.left = part > 0.02 ? Math.round(((Date.now() - began) / part) * (1 - part) / 1000) : null;
      if (Date.now() - said > 700) (said = Date.now()), this.h.changed();
    };
    if (b.from === "git") {
      const gh = /^(https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)/i.test(p.repo!);
      let r = await bringProject(b.to, p.repo!, { told: far, signal });
      // The keys this PC lacks for one address: the same repository, with the sign-in it has.
      if (!r.ok && r.why === "failed" && gh && (r.because === "access" || r.because === "gone" || r.because === "other")) r = await bringProject(b.to, `https://github.com/${p.repo!.replace(/^(https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)/i, "")}`, { told: far, signal, env: await this.h.gh.gitEnv() });
      if (over()) return;
      if (!r.ok && r.why === "taken") {
        // Something else has the name: beside it, never over it.
        b.to = r.suggest;
        this.keepBringing();
        return this.fetchNow(id);
      }
      if (!r.ok) {
        const why = { access: "This PC’s sign-in can’t open its repository. Ask its owner for access, or choose the folder if you have it.", gone: "Its repository isn’t there any more, or this account can’t open it.", offline: "It couldn’t be reached. Pigeon tries again by itself.", names: "It has files whose names can’t be used on this PC.", disk: "There isn’t enough room on this disk.", blocked: "Windows didn’t let the files be written there. Choose another folder.", other: "The download didn’t finish. Pigeon tries again by itself." }[r.because];
        this.h.log(`bringing a project: ${r.err}`);
        return this.failed(id, why, r.because === "offline" || r.because === "other" || r.because === "disk" ? 5 * 60_000 : null);
      }
      if (r.missing?.length) this.h.tell(`${p.label} is here, but ${r.missing.includes("lfs") ? "its large files (Git LFS)" : "the projects inside it (submodules)"} still have to be downloaded with git.`, id);
      else if (r.did === "used" && r.note) this.h.tell(`${p.label} was on this PC already, with changes of its own. It was left as it is.`, id);
      this.arrived(id, r.folder);
      // Its key files, locked, come after it.
      this.nudge(id, 0);
      return;
    }
    if ((await this.h.store.state()) !== "ready") return this.failed(id, this.h.store.problem ?? "This PC needs your keys first.", 60_000);
    const is = await this.project(id, b.to).sameAsHere();
    if (is === "another" || is === "unsure" || is === "nothing-there") {
      b.to = freeName(b.to);
      this.keepBringing();
    }
    const proj = this.project(id, b.to, ({ bytes, size }) => far(bytes / Math.max(1, size)), signal);
    const r = await proj.sync();
    if (over()) return;
    this.get(id).outcome = r;
    // (Half of it isn't the project: nothing is sent to a chat there before the rest is in.)
    if (!proj.allHere()) return this.failed(id, r.why ?? "It didn’t finish. Pigeon tries again by itself.", r.again ?? 5 * 60_000);
    this.get(id).at = new Date().toISOString();
    this.arrived(id, b.to);
    if (r.again) this.nudge(id, r.again);
  }
  private arrived(id: string, folder: string | null) {
    // (The PC that let this one in may only now be sending what waited for it: looked at again soon.)
    for (const ms of [60_000, 3 * 60_000]) {
      // (A project with its own repository may only be on the list by then: its key files.)
      const t = setTimeout(() => void this.refresh(true).catch(() => undefined).then(() => this.sync(id)), ms);
      t.unref?.();
      this.timers.push(t);
    }
    const b = this.bringing.get(id);
    this.bringing.delete(id);
    this.chosen.delete(id);
    this.keepBringing();
    if (folder) this.h.setFolder(id, folder);
    this.here(id, folder && (!b?.quiet || !!this.everyday.get().asked[id]) ? folder : null);
    this.h.changed();
  }

  /** Before a message goes to a chat of this project: its files are here, and your other PC's newest too. */
  async ready(id: string): Promise<{ err: string } | null> {
    const r = await this.whenHere(id);
    if (r && "err" in r) return r;
    await this.before(id).catch(() => undefined);
    return null;
  }

  /** A message written while the project is on its way goes once it's here. Null: it isn't coming. */
  async whenHere(id: string): Promise<{ folder: string } | { err: string } | null> {
    for (;;) {
      const b = this.bringing.get(id);
      if (!b) return this.known(id)?.folder ? { folder: this.known(id)!.folder! } : null;
      if (b.err) return { err: b.err };
      if (this.stopping.signal.aborted) return { err: "Pigeon is closing. Send it again when it’s open." };
      await (b.run ?? this.fetchOne(id));
      // (It ended without a word: another try begins, not this one again.)
      if (this.bringing.get(id) === b && !b.err) b.run = undefined;
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  // ------------------------------------------------------------ asked of another PC

  /**
   * "Bring them here" (F1). On GitHub: downloaded. Otherwise the PC that has them is asked, and sends
   * them the next time Pigeon is open there; then they come here by themselves, also after a restart.
   */
  async askOther(id: string): Promise<{ ok: boolean; err?: string }> {
    const p = this.known(id);
    if (!p || present(p)) return { ok: true };
    const st = await this.h.store.make();
    if (st !== "ready" && !p?.repo) return { ok: false, err: st === "no-keys" ? "Let this PC in from your other PC first, in Settings > PCs & phones." : (this.h.store.problem ?? "GitHub couldn’t be reached. Try again in a moment.") };
    await this.refresh();
    const current = this.known(id);
    if (!current || present(current)) return { ok: true };
    const rec = this.records.get(id);
    const saved = rec?.mode === "saved" && !rec.off;
    if (saved ? rec.whole : current.repo) return this.bring([id]);
    if (!saved) {
      const err = await this.ask(id);
      if (err === false) return { ok: true };
      if (err) return { ok: false, err };
    }
    this.everyday.set({ asked: { ...this.everyday.get().asked, [id]: new Date().toISOString() } });
    await this.refresh();
    this.h.changed();
    return { ok: true };
  }
  private async ask(id: string): Promise<string | null | false> {
    const had = (await this.h.store.read("wanted")).get(id);
    const p = this.known(id);
    if (!p || present(p)) return false;
    const w = await this.h.store.write([{ kind: "wanted", id, value: { at: new Date().toISOString() }, expect: had?.rev ?? 0 }]);
    return w.ok ? null : w.err;
  }
  /** Not any more: neither this PC nor the other one does anything about it. */
  async cancelAsk(id: string): Promise<{ ok: boolean; err?: string }> {
    const { [id]: was, ...asked } = this.everyday.get().asked;
    if (was) this.everyday.set({ asked });
    this.h.changed();
    const e = (await this.h.store.read("wanted")).get(id);
    if (e && (e.pc === this.h.pc() || noOf(e.value))) await this.h.store.write([{ kind: "wanted", id, value: null, expect: e.rev }]);
    await this.refresh().catch(() => undefined);
    this.h.changed();
    return { ok: true };
  }
  /** What this PC waits for: here as soon as all of it is on GitHub. */
  private async fetchAsked() {
    for (const [id, at] of Object.entries(this.everyday.get().asked)) {
      const p = this.known(id);
      if (!p || this.bringing.has(id)) continue;
      if (present(p)) {
        const { [id]: _, ...asked } = this.everyday.get().asked;
        this.everyday.set({ asked });
        continue;
      }
      const rec = this.records.get(id);
      if (rec?.mode === "saved" && !rec.off) {
        if (rec.whole) this.bring([id]);
      } else if (!this.wanted.has(id) && Date.now() - Date.parse(at) > DAY) {
        // (An older Pigeon there only told you, and took the note away: once a day it's asked again.)
        if ((await this.ask(id)) === null) this.everyday.set({ asked: { ...this.everyday.get().asked, [id]: new Date().toISOString() } });
      }
    }
  }
  /** What your other PCs asked of this one: you pressed the button there, so it goes, locked where it's private. */
  private async askedHere() {
    for (const [id, e] of await this.h.store.read("wanted")) {
      const p = this.known(id);
      const rec = this.records.get(id);
      if (!p?.folder || e.pc === this.h.pc() || noOf(e.value)) continue;
      const done = (value: { at: string; no: "big" | "wide" | "off" } | null) => this.h.store.write([{ kind: "wanted", id, value, expect: e.rev }]);
      const now = new Date().toISOString();
      if (p.repo || (rec && !rec.off)) {
        await done(null);
        continue;
      }
      // (You stopped it for every PC: it doesn't begin again without you there.)
      if (rec?.off) {
        await done({ at: now, no: "off" });
        this.h.tell(`${e.pc} needs the files of ${p.label}. You stopped saving it, so right-click it here to keep it on every PC.`, id);
        continue;
      }
      if (!this.can(p)) {
        await done({ at: now, no: "wide" });
        this.h.tell(`${e.pc} needs the files of ${p.label}, but that folder holds more than one project, so it can’t go whole.`, id);
        continue;
      }
      const m = await this.project(id, p.folder).measure().catch(() => null);
      if (!m) continue; // (its folder can't be read just now: the next look)
      if (hugeProject(m)) {
        this.get(id).size = { ...m, private: 0, big: 0, minutes: Math.round(m.bytes / PER_SECOND / 60), huge: true };
        await done({ at: now, no: "big" });
        this.h.tell(`${e.pc} needs the files of ${p.label}. They’re very big, so right-click it here to keep it on every PC.`, id);
        continue;
      }
      if (!(await this.addQuietly(p))) continue;
      this.everyday.set({ left: this.everyday.get().left.filter((x) => x !== id) });
      await done(null);
      this.h.tell(`The files of ${p.label} are going to ${e.pc}, as you asked there.`, id);
    }
  }
  /** Just come (F3): said in its chats until your next message. */
  private here(id: string, folder: string | null) {
    const e = this.everyday.get();
    const { [id]: _, ...asked } = e.asked;
    this.everyday.set({ asked, had: [...new Set([...e.had, id])] });
    if (!folder) return;
    const pc = this.filesOf(id, this.records.get(id) ?? null).pc;
    void this.project(id, folder).measure().then(
      ({ files }) => {
        this.everyday.set({ came: { ...this.everyday.get().came, [id]: { files, pc } } });
        this.h.changed();
      },
      () => {},
    );
  }
  /** Your next message in one of its chats: no more to say. */
  seen(id: string) {
    const { [id]: was, ...came } = this.everyday.get().came;
    if (!was) return;
    this.everyday.set({ came });
    this.h.changed();
  }

  // ------------------------------------------------------------ kept copies

  keptOf = (id: string): KeptFile[] => this.kept.list(id).map(({ id, project, path, at, why, size }) => ({ id, project, path, at, why, size }));
  /** Back in its place; what's there now is kept in turn. */
  async putBack(keptId: string): Promise<{ ok: boolean; err?: string }> {
    const k = this.kept.list().find((x) => x.id === keptId);
    const p = k && this.known(k.project);
    if (!k || !p?.folder) return { ok: false, err: "Its project isn’t on this PC any more." };
    try {
      const to = path.join(p.folder, ...k.path.split("/"));
      const now = fs.statSync(to, { throwIfNoEntry: false });
      if (now) {
        // (A very big one is moved there: there may be no room for two, and it can't be read whole.)
        const big = now.size > BIG;
        await this.kept.copy(k.project, to, k.path, "changed", k.locked, big ? "" : hashOf(await fs.promises.readFile(to)), big);
        if (!big) await fs.promises.rm(to);
      }
      await this.kept.putBack(keptId, to);
      this.nudge(k.project, 0);
      return { ok: true };
    } catch (e) {
      return { ok: false, err: (e as Error).message };
    }
  }
}
