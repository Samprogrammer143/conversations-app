// Projects that are the same on every PC: their names, groups, order and where their folder is, and
// the project you chose for a chat. Kept as edits in the workspace (engine.mjs PROJECT_FIELDS), one
// record a project, field by field, so a rename here and a move there both hold.
//
// A change shows at once and is written down on this PC first (project-edits.json); it goes to the
// engine from there. So nothing is lost when GitHub is out of reach, the app closes, or this PC's
// engine doesn't know projects yet: it goes up when it can.
//
// In a team's workspace others can read what goes up. So nothing is said there of a project until a
// chat they can see is in it: until then it shows on this PC only, and waits. That is decided in
// one place (`ready`), whoever made the change and however long ago.

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { EditsOverlay, ProjectField } from "./edits-overlay";
import { storedEdits, storedProjects, type OpenProjects } from "./index/queries";
import { placeOf as placeUnder } from "./follow/places";
import { NO_PROJECT, isFolderId, type ProjectRecord } from "./projects";
import { gitInfo, isPlace, isRepoAddress, isUuid, projectIdForCwd, projectRecordId, type ProjectFields } from "./sync/repo-read";
import type { TeamView } from "./sync/team-read";

/** The first engine that keeps projects. */
export const PROJECTS_ENGINE = 6;

type Value = string | number | boolean | string[] | null;
/** fill: only where the workspace says nothing yet; any real edit wins over it. */
export interface ProjectOp {
  session: string;
  field: ProjectField | "archived";
  value: Value;
  fill?: boolean;
}

export interface SaveFields {
  name?: string | null;
  group?: string | null;
  order?: number | null;
  place?: string[] | null;
  repo?: string | null;
  shown?: boolean;
  into?: string | null;
}
const FIELD: Record<keyof SaveFields, ProjectField> = { name: "projName", group: "projGroup", order: "projOrder", place: "projPlace", repo: "projRepo", shown: "projShown", into: "projInto" };

/** A folder as names under your own folder, for the same place on another PC; null outside it. */
export function placeOf(folder: string, home: string): string[] | null {
  const at = placeUnder(folder, home);
  return at && isPlace(at) ? at : null;
}

/** A repository's address without a sign-in in it; null when it isn't one another PC could use. */
export function cleanRepo(url: string | null | undefined): string | null {
  const v = String(url ?? "").trim().replace(/^(https?:\/\/)[^/@]*@/i, "$1").replace(/^(ssh:\/\/[^/@:]+):[^/@]*@/i, "$1@").replace(/[?#].*$/, "");
  return isRepoAddress(v) ? v : null;
}

/** Where a project's folder is and its repository, when the folder is really that project's. */
export function factsOf(id: string, folder: string | undefined, home: string, generic: (p: string) => boolean): { place: string[] | null; repo: string | null } {
  return verifiedFacts(id, folder, home, generic) ?? { place: null, repo: null };
}

function verifiedFacts(id: string, folder: string | undefined, home: string, generic: (p: string) => boolean) {
  if (!folder || !fs.existsSync(folder)) return null;
  const at = projectIdForCwd(folder, home);
  if (at.projectId !== id || generic(at.top)) return null;
  return { place: placeOf(at.top, home), repo: cleanRepo(gitInfo(at.top)?.remote) };
}

/** The records with the changes that aren't in the index yet. One that isn't the record of the project it names is left out. */
export function recordsOf(stored: Map<string, ProjectFields>, pending: ReadonlyMap<string, object>): { records: Map<string, ProjectRecord>; raw: Map<string, ProjectFields> } {
  const all = new Map(stored);
  for (const [id, p] of pending) {
    const own = Object.entries(p).filter(([f]) => f.startsWith("proj") && f !== "project");
    if (own.length) all.set(id, { ...all.get(id), ...Object.fromEntries(own) });
  }
  const records = new Map<string, ProjectRecord>();
  const raw = new Map<string, ProjectFields>();
  for (const [at, f] of all) {
    if (!f.projId || projectRecordId(f.projId) !== at) continue;
    raw.set(f.projId, f);
    records.set(f.projId, { id: f.projId, name: f.projName ?? null, group: f.projGroup ?? null, order: f.projOrder ?? null, place: f.projPlace ?? null, repo: f.projRepo ?? null, shown: f.projShown !== false, into: f.projInto ?? null });
  }
  return { records, raw };
}

/**
 * The new order after moving one up or down among its neighbours (its group's, as listed): the two
 * change places, and the places stay the same, so the group itself doesn't move among the others.
 * Empty when there's nowhere to go. `after`: the last place anything has.
 */
export function moveInOrder(list: { id: string; order: number | null }[], id: string, delta: -1 | 1, after = 0): Map<string, number> {
  const from = list.findIndex((x) => x.id === id);
  const to = from + delta;
  const out = new Map<string, number>();
  if (from < 0 || to < 0 || to >= list.length) return out;
  // (Two PCs that each wrote down a list of their own can have given one place twice.)
  const places: number[] = [];
  for (const x of list) {
    const last = places.at(-1);
    const v = x.order ?? Math.max(after, last ?? after) + 1;
    places.push(last !== undefined && v <= last ? last + 1e-6 : v);
  }
  const next = list.slice();
  next.splice(to, 0, ...next.splice(from, 1));
  next.forEach((x, i) => x.order !== places[i] && out.set(x.id, places[i]));
  return out;
}

export interface SharedProjectsDeps {
  file: string;
  overlay: EditsOverlay;
  /** The index, once it's ready. */
  db: () => DatabaseSync | null;
  team: () => TeamView | undefined;
  engineVersion: (again: boolean) => Promise<number>;
  /** The projects and chats others can see (queries.ts openProjects); null while that isn't known. */
  open: () => OpenProjects | null;
  /** Hands edits to the engine, by a file with them. */
  run: (opsFile: string) => Promise<{ ok: boolean; code?: string; err?: string; queued?: boolean }>;
  /** Shown now; saved in the workspace now. */
  changed: (ids: string[]) => void;
  saved: (ops: ProjectOp[], queued: boolean) => void;
  log: (m: string) => void;
}

export class SharedProjects {
  private waiting = new Map<string, ProjectOp>();
  private held = new Set<string>();
  private moved = false;
  private busy: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private tries = 0;
  private stopped = false;

  constructor(private d: SharedProjectsDeps) {
    try {
      const v = JSON.parse(fs.readFileSync(d.file, "utf8")) as { moved?: unknown; waiting?: unknown };
      this.moved = v.moved === true;
      for (const o of Array.isArray(v.waiting) ? (v.waiting as ProjectOp[]) : []) if (isUuid(o?.session) && typeof o.field === "string" && (o.field.startsWith("proj") || o.field === "archived")) this.hold(o);
    } catch {}
    if (this.waiting.size) this.later(5_000);
  }

  /** Whether this PC's own list (settings.json) has been moved over. */
  get movedOver() {
    return this.moved;
  }
  setMovedOver() {
    this.moved = true;
    this.keep();
  }
  get pending() {
    return this.waiting.size;
  }

  private hold(o: ProjectOp) {
    this.waiting.set(`${o.session} ${o.field}`, o);
    // (Held: the index reading GitHub meanwhile doesn't take the change off the screen.)
    if (!this.held.has(o.session)) this.d.overlay.begin(o.session);
    this.held.add(o.session);
    this.d.overlay.apply(o.session, o.field, o.value);
  }

  private keep() {
    const tmp = `${this.d.file}.${process.pid}.tmp`;
    fs.mkdirSync(path.dirname(this.d.file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify({ moved: this.moved, waiting: [...this.waiting.values()] }));
    fs.renameSync(tmp, this.d.file);
  }

  private view() {
    const db = this.d.db();
    return recordsOf(db ? storedProjects(db, this.d.team()) : new Map(), this.d.overlay.pending);
  }
  records(): Map<string, ProjectRecord> {
    return this.view().records;
  }

  /** The project chosen for a chat: an id, NO_PROJECT, "" (worked out again); null when it never was. */
  chosen(chatId: string): string | null {
    const p = this.d.overlay.pending.get(chatId)?.project;
    if (typeof p === "string") return p;
    const db = this.d.db();
    return db ? ((storedEdits(db, chatId, this.d.team()).project as string | null | undefined) ?? null) : null;
  }

  /** Changes what's said of a project, and only what is given. */
  saveProject(id: string, fields: SaveFields, { fill = false } = {}) {
    this.apply(this.opsFor(id, fields, fill));
  }

  private opsFor(id: string, fields: SaveFields, fill: boolean, raw = this.view().raw): ProjectOp[] {
    const session = projectRecordId(id);
    const has = (raw.get(id) ?? {}) as Record<string, unknown>;
    const ops: ProjectOp[] = has.projId ? [] : [{ session, field: "projId", value: id, fill: true }];
    for (const [k, value] of Object.entries(fields) as [keyof SaveFields, Value | undefined][]) {
      const field = FIELD[k];
      if (!field || value === undefined) continue;
      if (fill ? value === null || has[field] !== undefined : JSON.stringify(has[field] ?? null) === JSON.stringify(value)) continue;
      ops.push({ session, field, value, ...(fill ? { fill: true } : {}) });
    }
    return ops.length === 1 && ops[0].field === "projId" && fill ? [] : ops;
  }

  /** Writes down the projects this PC has that the workspace doesn't know (whole) yet; in the order given, after those it knows. */
  fill(list: ({ id: string } & SaveFields)[]) {
    const { raw, records } = this.view();
    let next = Math.max(-1, ...[...records.values()].map((r) => r.order ?? -1));
    this.apply(list.flatMap(({ id, ...f }) => this.opsFor(id, raw.get(id)?.projOrder === undefined ? { ...f, order: ++next } : f, true, raw)));
  }

  /** Puts chats in projects (NO_PROJECT: in none; "": where their folder says). */
  putChats(list: { chatId: string; to: string }[]) {
    this.apply(list.map(({ chatId, to }) => ({ session: chatId, field: "project", value: to })));
  }

  /** Archives chats, or takes them back out: with the rest of what is done to a project, as one change. */
  archiveChats(ids: string[], archived: boolean) {
    this.apply(ids.map((session) => ({ session, field: "archived", value: archived })));
  }

  apply(ops: ProjectOp[]) {
    if (!ops.length) return;
    for (const o of ops) this.hold(o);
    this.keep();
    this.d.changed(ops.map((o) => o.session));
    this.tries = 0;
    this.later(50);
  }

  private later(ms: number) {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, ms);
    this.timer.unref?.();
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  /** Hands what's waiting to the engine. What it can't take now stays, and is tried again. */
  flush(): Promise<void> {
    this.busy ??= this.send().finally(() => (this.busy = null));
    return this.busy;
  }

  /** The chats or the people changed: what was kept back may go now. */
  look() {
    if (this.waiting.size && !this.timer && !this.busy && this.ready().ops.length) this.later(50);
  }

  /**
   * What may go to the workspace now, and which of it (`mine`) only while the workspace is yours
   * alone. In a team's, a project's record goes with a chat in it that the others can see; for one
   * that is there already, also what says nothing new: its place in the list, and what is taken
   * away. The project chosen for a chat goes with the chat (a private one's stays on this PC: the
   * engine sees to that).
   */
  private ready(): { ops: ProjectOp[]; mine: Set<ProjectOp>; unsure: boolean } {
    const all = [...this.waiting.values()];
    const mine = new Set<ProjectOp>();
    if (!all.length) return { ops: all, mine, unsure: false };
    const team = this.d.team();
    const db = this.d.db();
    const stored = db ? storedProjects(db, team) : new Map<string, ProjectFields>();
    const open = this.d.open();
    const idOf = (o: ProjectOp) => (this.waiting.get(`${o.session} projId`)?.value as string | undefined) ?? stored.get(o.session)?.projId;
    const ops = all.filter((o) => {
      if (o.field === "archived") return true;
      const chat = o.field === "project";
      // (Which project it was combined with is said once the others know that one.)
      if (o.field === "projInto" && o.value && o.value !== NO_PROJECT && !open?.projects.has(String(o.value))) {
        mine.add(o);
        return !team?.on;
      }
      if (open?.projects.has(String(chat ? o.value : idOf(o)))) return true;
      if (chat ? !o.value || o.value === NO_PROJECT || open?.chats.has(o.session) : stored.get(o.session)?.projId && (o.value === null || o.field === "projShown" || o.field === "projOrder")) return true;
      // (It can have become a team's without this PC having heard: the engine is told as well.)
      mine.add(o);
      return !team?.on;
    });
    return { ops, mine, unsure: !open && ops.length < all.length };
  }

  private async send() {
    while (!this.stopped) {
      const now = this.ready();
      if (!now.ops.length) return now.unsure ? this.later(15_000) : undefined;
      let version = await this.d.engineVersion(false);
      if (version < PROJECTS_ENGINE) version = await this.d.engineVersion(true);
      const { ops, mine } = this.ready();
      if (!ops.length) continue;
      if (version < PROJECTS_ENGINE || !(await this.hand(ops, mine))) return this.later(Math.min(10 * 60_000, 15_000 * 2 ** this.tries++));
      this.tries = 0;
    }
  }

  /** false: not now. Something in it the engine will never take is dropped, and only that. */
  private async hand(ops: ProjectOp[], mine: ReadonlySet<ProjectOp>): Promise<boolean> {
    const file = path.join(path.dirname(this.d.file), `project-ops-${randomUUID().slice(0, 8)}.json`);
    let r: Awaited<ReturnType<SharedProjectsDeps["run"]>>;
    try {
      fs.writeFileSync(file, JSON.stringify(ops.map((o) => ({ ...o, ...(o.field === "project" && o.value === NO_PROJECT ? { value: null } : {}), ...(mine.has(o) ? { solo: true } : {}) }))));
      r = await this.d.run(file);
    } catch (e) {
      r = { ok: false, err: (e as Error).message };
    } finally {
      fs.rmSync(file, { force: true });
    }
    if (!r.ok && r.code === "invalid") {
      if (ops.length > 1) return (await this.hand(ops.slice(0, ops.length >> 1), mine)) && (await this.hand(ops.slice(ops.length >> 1), mine));
      this.d.log(`a project's ${ops[0].field} can't be saved: ${r.err ?? "refused"}`);
      if (this.waiting.get(`${ops[0].session} ${ops[0].field}`) === ops[0]) this.d.overlay.rollback(ops[0].session, ops[0].field, { had: false, previous: undefined });
    } else if (!r.ok) {
      this.d.log(`projects wait on this PC: ${r.err ?? "the sync engine didn't take them"}`);
      return false;
    }
    for (const o of ops) if (this.waiting.get(`${o.session} ${o.field}`) === o) this.waiting.delete(`${o.session} ${o.field}`);
    const still = new Set([...this.waiting.values()].map((o) => o.session));
    const done = [...new Set(ops.map((o) => o.session))].filter((id) => !still.has(id) && this.held.delete(id));
    for (const id of done) this.d.overlay.end(id);
    this.keep();
    if (r.ok) this.d.saved(ops, !!r.queued);
    else this.d.changed(done);
    return true;
  }
}

/**
 * Which of this PC's projects the workspace is told of by itself: its own list from before
 * (`own`: added here, or only given a name), and those with chats. In a team's workspace, where
 * others can read it, only those with a chat the others can see (`listed` counts no private ones):
 * the rest stays on this PC. In the order the sidebar (`side`) had them before the order was yours
 * to choose: added ones with no chats first, then as they are listed.
 */
export function idsToShare(own: { added: string[]; named: string[] }, listed: { id: string; count: number; away?: boolean }[], team: boolean, side: { id: string; count: number }[] = listed): string[] {
  const there = listed.filter((p) => !p.away && (!team || p.count > 0)).map((p) => p.id);
  const those = new Set(team ? there : [...own.added, ...own.named, ...there]);
  const chats = new Set(side.filter((p) => p.count > 0).map((p) => p.id));
  return [...new Set([...own.added.filter((id) => !chats.has(id)), ...side.map((p) => p.id), ...own.added, ...own.named, ...there])].filter((id) => those.has(id));
}

/** The projects of this PC as the workspace should know them: what's in the sidebar with a folder here. */
export function projectsHere(a: { ids: string[]; names: Record<string, string>; labels: Record<string, string>; folders: Record<string, string>; servers: Record<string, unknown>; home: string; generic: (p: string) => boolean }): ({ id: string } & SaveFields)[] {
  return a.ids
    .filter((id) => id !== NO_PROJECT && !a.servers[id])
    .map((id) => {
      const facts = verifiedFacts(id, a.folders[id], a.home, a.generic);
      const { place, repo } = facts ?? { place: null, repo: null };
      // A verified folder outside home needs its name. A mismatched working directory
      // must never supply a permanent name for a different project.
      const name = a.names[id] ?? (facts && isFolderId(id) && !place && a.labels[id] && a.labels[id] !== id.slice("folder:".length) ? a.labels[id] : null);
      return { id, shown: true, place, repo, name: name?.slice(0, 80) ?? null };
    });
}
