// What the window asks about projects: making, opening, naming, grouping and ordering them, and
// sorting the chats that aren't in one (Figma P1, P3, P4). The list itself is the workspace's
// (shared-projects.ts), so it's the same on every PC; only where a folder is stays this PC's own.

import fs from "node:fs";
import path from "node:path";
import type { SortChoice, SortGroup, TidyChoice } from "../shared/types";
import type { SortAsk } from "./index/sort";
import type { PlaceProject } from "./auto-sort";
import { NO_PROJECT, createProject, isFolderId, leadsTo, nameProblem, projectFor, shownPath, type Added, type ProjectView } from "./projects";
import { SharedProjects, factsOf, moveInOrder, placeOf, type SaveFields } from "./shared-projects";
import { projectIdForCwd } from "./sync/repo-read";
import { SYSTEM, planFrom, tidyAsk } from "./tidy";
import { isUuid } from "./validate";
import { tooWide } from "./follow/places";

/** A chat as it is sorted. */
export interface ProjectChat {
  id: string;
  title: string;
  projectId: string;
  private?: boolean;
  /** Its first message, and when it was last written in. */
  began?: string;
  lastAt?: string | null;
  /** Someone else's, or at work now: its project isn't suggested to go away. */
  keep?: boolean;
  /** Someone else's: which project it is in isn't for you to say. */
  theirs?: boolean;
}

export interface ProjectsIpcDeps {
  handle: (channel: string, fn: (...args: any[]) => unknown) => void;
  shared: SharedProjects;
  home: () => string;
  documents: () => string;
  generic: (p: string) => boolean;
  /** Where the projects this PC knows are, by id. */
  folders: () => Record<string, string>;
  setFolder: (id: string, folder: string | null) => void;
  folderChanged: (id: string) => void;
  view: () => ProjectView;
  pickFolder: (opts: { title: string; buttonLabel: string; defaultPath?: string; properties: ("openDirectory" | "createDirectory")[] }) => Promise<string | null>;
  openFolder: (folder: string) => Promise<{ ok: boolean; err?: string }>;
  /** A server's folder as a project: only this PC's (its server is). */
  serverProjects: { add: (id: string) => void; remove: (id: string) => void; rename: (id: string, name: string) => void };
  /** Every chat that isn't archived, newest first. */
  chats: () => ProjectChat[];
  /** The projects in the sidebar's order. */
  /** The projects that private chats under Archived are in. */
  secretlyUsed: () => Set<string>;
  listed: () => { id: string; label: string; group: string | null }[];
  sort: (ask: SortAsk) => Promise<SortGroup[]>;
  /** The folders chats changed files in, by chat. */
  worked: (ids: string[]) => Promise<[string, string[]][]>;
  /** One question to the AI you have, with no tools (ask-ai.ts). */
  ask: (system: string, prompt: string) => Promise<{ text: string; who: string } | { problem: string }>;
  /** The main window, with the sheet that sorts open. */
  openSort: () => void;
}

const isProjectId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 400;
const tidy = (v: unknown, max: number) => String(v ?? "").replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim().slice(0, max);

export function registerProjects(d: ProjectsIpcDeps) {
  const { handle, shared } = d;
  const onServer = (id: string) => !!d.view().servers?.[id];
  const label = (id: string) => d.view().labels[id] ?? id.replace(/^folder:/, "").split("/").pop() ?? id;

  /** In the sidebar from now on, on every PC (one on a server: here). */
  const addProject = (id: string, folder: string | null, more: SaveFields = {}) => {
    if (folder) d.setFolder(id, folder);
    if (onServer(id)) return d.serverProjects.add(id);
    const has = shared.records();
    const facts = factsOf(id, folder ?? d.folders()[id], d.home(), d.generic);
    const known = has.get(id);
    // (The newest first, until you put it elsewhere.)
    const order = known?.shown && known.order !== null ? undefined : Math.min(0, ...[...has.values()].map((r) => r.order ?? 0)) - 1;
    // (Added again: itself again, with the chats of its folder.)
    shared.saveProject(id, { shown: true, ...(known?.into ? { into: null } : {}), order, ...(known?.place ? {} : { place: facts.place ?? undefined }), ...(known?.repo ? {} : { repo: facts.repo ?? undefined }), ...more });
  };

  /** Makes a project with an empty folder of its name. */
  const make = (name: string, parent: string): Added => {
    const folder = path.join(parent, name);
    const id = projectIdForCwd(folder, d.home()).projectId;
    const away = shared.records().get(id);
    if (away?.shown && !(d.folders()[id] && fs.existsSync(d.folders()[id]))) {
      return { ok: false, err: `You already have a project called “${label(id)}”, on another PC. Choose another name.` };
    }
    const r = createProject(parent, name, d.folders(), d.view().labels, d.home());
    if (!r.ok) return r;
    // (A name or group given to an earlier project with the same id isn't this one's. The folder's own
    // name goes along where another PC couldn't tell it.)
    addProject(r.id, r.folder, { name: isFolderId(r.id) && !placeOf(r.folder, d.home()) ? name : null, group: null });
    return r;
  };
  const usualPlace = () => path.join(d.documents(), "Pigeon");

  handle("project:place", async (choose: unknown) => {
    const usual = usualPlace();
    const parent = choose === true ? await d.pickFolder({ title: "Where should the project’s folder go?", buttonLabel: "Use this place", defaultPath: fs.existsSync(usual) ? usual : d.documents(), properties: ["openDirectory", "createDirectory"] }) : usual;
    return parent ? { parent, shown: shownPath(parent) } : null;
  });
  handle("project:create", (name: unknown, parent: unknown) => {
    if (typeof parent !== "string" || parent.length > 1000 || !path.isAbsolute(parent)) return { ok: false, err: "Choose where its folder goes." };
    const r = make(String(name ?? "").replace(/\s+/g, " ").trim(), parent);
    return r.ok ? { ok: true, id: r.id } : r;
  });
  handle("project:open", async () => {
    const folder = await d.pickFolder({ title: "Open a folder as a project", buttonLabel: "Open", properties: ["openDirectory"] });
    if (!folder) return null;
    const known = d.folders();
    const p = projectFor(folder, known, d.home());
    // (A repository whose top is Downloads, the Desktop or home is never remembered as in there.)
    // (Combined with another: a chat there is that one's, in this folder.)
    const into = leadsTo(p.id, shared.records());
    if (into !== p.id && into !== NO_PROJECT) return { id: into, folder };
    const at = known[p.id] && fs.existsSync(known[p.id]) ? null : p.id.startsWith("folder:") || !d.generic(p.top) ? p.top : null;
    addProject(p.id, at);
    return { id: p.id, folder: p.other ? folder : null };
  });
  // Opening another copy for a chat doesn't replace the working folder. This
  // explicit choice does, for this PC alone, without changing the shared list.
  handle("project:changeFolder", async (id: unknown) => {
    const gone = { ok: false, err: "That project isn’t available on this PC." };
    if (!isProjectId(id) || id === NO_PROJECT || onServer(id)) return gone;
    const target = leadsTo(id, shared.records());
    const available = () => target !== NO_PROJECT && !onServer(target) && leadsTo(id, shared.records()) === target && d.listed().some((p) => p.id === target);
    if (!available()) return gone;
    const current = d.folders()[target];
    const folder = await d.pickFolder({
      title: `Change folder for ${label(target)}`, buttonLabel: "Use this folder",
      defaultPath: current && fs.existsSync(current) ? current : undefined, properties: ["openDirectory"],
    });
    if (!folder) return { ok: true };
    if (!available()) return gone;
    if (folder.length > 1000 || !path.isAbsolute(folder) || !fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory() || d.generic(folder) || tooWide(folder, d.home()))
      return { ok: false, err: "Choose the project’s own folder." };
    d.setFolder(target, folder);
    d.folderChanged(target);
    return { ok: true };
  });
  handle("project:rename", (id: unknown, name: unknown) => {
    if (!isProjectId(id) || id === NO_PROJECT || typeof name !== "string") return { ok: false, err: "That name can’t be used." };
    const n = tidy(name, 80);
    if (onServer(id)) d.serverProjects.rename(id, n);
    else shared.saveProject(id, { name: n || null, shown: true });
    return { ok: true };
  });
  handle("project:remove", (id: unknown) => {
    if (!isProjectId(id)) return;
    d.setFolder(id, null);
    if (onServer(id)) d.serverProjects.remove(id);
    else shared.saveProject(id, { shown: false, name: null, group: null });
  });
  handle("project:show", async (id: unknown) => {
    const folder = isProjectId(id) ? d.folders()[id] : null;
    if (isProjectId(id) && onServer(id)) return { ok: false, err: "Its folder is on your server." };
    if (!folder || !fs.existsSync(folder)) return { ok: false, err: "Its folder isn’t there any more." };
    return d.openFolder(folder);
  });
  handle("project:group", (id: unknown, group: unknown) => {
    if (!isProjectId(id) || id === NO_PROJECT) return { ok: false, err: "That project isn’t there any more." };
    const g = group === null ? null : tidy(group, 40);
    if (g === "") return { ok: false, err: "Give the group a name." };
    // (The same group, however it's typed.)
    const same = g && d.listed().find((p) => p.group?.toLowerCase() === g.toLowerCase())?.group;
    shared.saveProject(id, { group: same || g, shown: true });
    return { ok: true };
  });
  handle("project:move", (id: unknown, delta: unknown) => {
    if (!isProjectId(id) || (delta !== 1 && delta !== -1)) return;
    const all = d.listed().filter((p) => p.id !== NO_PROJECT);
    const group = all.find((p) => p.id === id)?.group ?? null;
    const records = shared.records();
    const after = Math.max(0, ...[...records.values()].map((r) => r.order ?? 0));
    for (const [at, order] of moveInOrder(all.filter((p) => p.group === group).map((p) => ({ id: p.id, order: records.get(p.id)?.order ?? null })), id, delta, after)) shared.saveProject(at, { order, shown: true });
  });

  // ---------------------------------------------------------------- sorting and tidying up

  type Was = Pick<SaveFields, "into" | "shown" | "group" | "name">;
  /** One made for this. `folder`: to take away again (none: it was there already); `had`: where this PC had that project before. */
  type Made = { id: string; folder: string; had: string | null };
  /** What "Undo" puts back: each chat's and project's own before, and what it became. */
  type Done = { chats: { chatId: string; before: string; to: string }[]; archived: string[]; projects: { id: string; before: Was; after: Was }[]; made: Made[] };
  // (Each can be undone for itself, whatever you did after it.)
  const done = new Map<number, Done>();
  let sorts = 0;
  /** The one in the list with that name. */
  const called = (name: string) => mine().find((p) => p.label.toLowerCase() === name.toLowerCase());
  const idOf = (folder: string) => projectIdForCwd(folder, d.home()).projectId;
  /** A new project for what goes in it. A folder of that name that's nobody's yet is used as it is; where
   *  the name was another project's once (combined, or taken off), its folder is called "Name 2". */
  const makeNew = (name: string): (Added & { made?: Made }) => {
    const problem = nameProblem(name);
    if (problem) return { ok: false, err: problem };
    const records = shared.records();
    for (let i = 1; i < 100; i++) {
      const own = i === 1 ? name : `${name} ${i}`;
      const folder = path.join(usualPlace(), own);
      const id = idOf(folder);
      const there = fs.existsSync(folder);
      const old = records.get(id);
      const had = d.folders()[id] ?? null;
      const free = !old || (!old.shown && !old.into && !old.name && !there);
      if (!free || onServer(id) || (had && had !== folder && fs.existsSync(had))) continue;
      if (there) addProject(id, folder, { name: own === name ? null : name, group: null });
      else {
        const r = make(own, usualPlace());
        if (!r.ok) return r;
        if (own !== name) shared.saveProject(id, { name });
      }
      return { ok: true, id, folder, made: { id, folder: there ? "" : folder, had } };
    }
    return { ok: false, err: `There are too many projects called “${name}” already. Choose another name.` };
  };
  /** The names Pigeon can give a new project: a folder's, and not one of a project that's there. */
  const freeName = (name: string) => {
    const taken = new Set(d.listed().map((p) => p.label.toLowerCase()));
    return !nameProblem(name) && !taken.has(name.toLowerCase());
  };
  /** The projects in the list, but for a server's: those are this PC's own. */
  const mine = () => d.listed().filter((p) => p.id !== NO_PROJECT && !onServer(p.id));

  /** By files and by words, on this PC (index/sort.ts). A project that was combined with another still says where files are. */
  const guess = (chats: ProjectChat[]): Promise<SortGroup[]> => {
    const unsorted = chats.filter((c) => c.projectId === NO_PROJECT);
    if (!unsorted.length) return Promise.resolve([]);
    const records = shared.records();
    const folders = d.folders();
    const listed = mine();
    const place = (id: string, as: { id: string; label: string }) => {
      const f = folders[id];
      return { ...as, folder: f && !d.generic(f) ? f : null, place: records.get(id)?.place ?? null };
    };
    const projects = [
      ...listed.map((p) => place(p.id, { id: p.id, label: p.label })),
      ...[...records.values()].flatMap((r) => {
        const to = r.into ? listed.find((p) => p.id === leadsTo(r.id, records)) : undefined;
        return to ? [place(r.id, { id: to.id, label: to.label })] : [];
      }),
    ];
    return d.sort({ projects, chats: unsorted.map((c) => ({ id: c.id, title: c.title, ...(c.private ? { private: true } : {}) })), sorted: chats.filter((c) => c.projectId !== NO_PROJECT).map((c) => ({ id: c.id, title: c.title, projectId: c.projectId })) });
  };

  /** Which project each chat was in when the list was last looked at as a whole. */
  let shown = { look: 0, in: new Map<string, string>() };
  /** What the AI suggests, over what the files say for certain; without one, by words. */
  const look = async (only: "chats" | "all") => {
    const chats = d.chats();
    if (only === "all") shown = { look: shown.look + 1, in: new Map(chats.map((c) => [c.id, c.projectId])) };
    const listed = mine();
    const words = (await guess(chats)).map((g) => (g.newName && !freeName(g.newName) ? { ...g, newName: undefined } : g));
    const sure = words.filter((g) => g.why === "files");
    const known = new Map(sure.flatMap((g) => g.chats.map((c) => [c.id, g.projectId!])));
    const counts = new Map<string, number>();
    for (const c of chats) counts.set(c.projectId, (counts.get(c.projectId) ?? 0) + 1);
    const total = counts.get(NO_PROJECT) ?? 0;
    const folders = d.folders();
    const keep = new Set([...(d.view().saved ?? []), ...chats.filter((c) => c.keep).map((c) => c.projectId)]);
    const worked = new Map(await d.worked(chats.filter((c) => !c.private).map((c) => c.id)).catch(() => []));
    const ask = tidyAsk(
      // (One with nothing in it needs no thought.)
      listed.filter((p) => counts.get(p.id)).map((p) => ({ id: p.id, label: p.label, folder: folders[p.id] ? shownPath(folders[p.id], d.home()) : null, group: p.group, fixed: keep.has(p.id) })),
      chats.map((c) => ({ id: c.id, title: c.title, began: c.began ?? "", lastAt: c.lastAt ?? null, private: c.private, worked: worked.get(c.id), stays: c.theirs || known.has(c.id), projectId: known.get(c.id) ?? (c.projectId === NO_PROJECT ? null : c.projectId) })),
      only,
    );
    // (Nothing left to ask about.)
    const answer = ask.chats.size || (only === "all" && ask.projects.size) ? await d.ask(SYSTEM, ask.prompt) : { text: "{}", who: undefined };
    const plan = "text" in answer ? planFrom(answer.text, ask, only, counts) : null;
    if (plan) {
      // (A new one with the name of one that's there, with nothing in it yet, is that one.)
      const there = (x: { newName?: string }) => (x.newName ? called(x.newName)?.id : undefined);
      plan.combine = plan.combine.flatMap((c) => {
        const to = there(c);
        if (!to) return [c];
        const { newName: _, ...rest } = c;
        const projects = c.projects.filter((p) => p.id !== to);
        return projects.length ? [{ ...rest, to, projects }] : [];
      });
      plan.groups = plan.groups.map((g) => ({ ...g, ids: [...new Set([...g.ids, ...g.news.flatMap((n) => called(n)?.id ?? [])])], news: g.news.filter((n) => !called(n)) }));
      plan.chats = plan.chats.map((g) => {
        const to = there(g);
        if (!to) return g;
        const { newName: _, ...rest } = g;
        return { ...rest, projectId: to };
      });
    }
    if (!plan) return { by: "words" as const, who: undefined, unread: 0, problem: "problem" in answer ? answer.problem : `${answer.who} didn’t answer`, total, plan: { combine: [], archive: [], rename: [], groups: [], chats: words } };
    // (Chats whose files are in a project that would be put away don't bring it back.)
    const away = new Set(plan.archive.map((p) => p.id));
    const certain = sure.filter((g) => !away.has(g.projectId!));
    const placed = new Set([...certain, ...plan.chats].flatMap((g) => g.chats.map((c) => c.id)));
    const rest = chats.filter((c) => c.projectId === NO_PROJECT && !placed.has(c.id)).map((c) => ({ id: c.id, title: c.title }));
    plan.chats = [...certain, ...plan.chats, ...(rest.length ? [{ why: "unsure" as const, projectId: null, chats: rest }] : [])];
    return { by: "ai" as const, who: "text" in answer ? answer.who : undefined, unread: ask.unread, total, plan };
  };
  // (Closed and opened again while it is still being asked: the same question.)
  const asking = new Map<string, ReturnType<typeof look>>();
  const suggest = (only: "chats" | "all") => {
    const at = asking.get(only) ?? look(only).finally(() => asking.delete(only));
    asking.set(only, at);
    return at;
  };

  handle("project:sortOpen", () => d.openSort());
  handle("project:sortLook", async () => {
    if (!d.chats().some((c) => c.projectId === NO_PROJECT)) return { total: 0, groups: [], by: "ai" };
    const { by, who, problem, unread, total, plan } = await suggest("chats");
    return { total, groups: plan.chats, by, ...(who ? { who } : {}), ...(unread ? { unread } : {}), ...(problem ? { problem } : {}) };
  });
  handle("project:tidyLook", async () => {
    const { by, who, problem, unread, plan } = await suggest("all");
    const chats = new Set(d.chats().map((c) => c.projectId));
    const folders = d.folders();
    // Nothing in it and nothing about to go in it, and not one you've only just made, or whose files or folder are on another PC.
    const wanted = new Set([...plan.combine.map((c) => c.to), ...plan.chats.map((c) => c.projectId), ...plan.groups.flatMap((g) => g.ids)]);
    const off = mine().filter((p) => {
      const f = folders[p.id];
      if (wanted.has(p.id) || chats.has(p.id) || d.view().saved?.has(p.id) || !f) return false;
      if (d.generic(f)) return true;
      const made = fs.statSync(f, { throwIfNoEntry: false })?.birthtimeMs;
      return made !== undefined && Date.now() - made > 7 * 24 * 60 * 60_000;
    });
    return { by, look: shown.look, ...(who ? { who } : {}), ...(unread ? { unread } : {}), ...(problem ? { problem } : {}), ...plan, off: off.map((p) => ({ id: p.id, label: p.label })) };
  });

  const apply = (choice: TidyChoice): { ok: boolean; err?: string; moved?: number; undo?: number; chats?: string[] } => {
    const some = <T,>(v: T[] | undefined) => (Array.isArray(v) ? v.slice(0, 100_000) : []);
    const isTo = (c: { to?: unknown; newName?: unknown }) => isProjectId(c.to) || typeof c.newName === "string";
    const list = mine();
    const listed = new Set(list.map((p) => p.id));
    const combine = some(choice.combine).filter((c) => listed.has(c?.id) && isTo(c));
    const chats = some(choice.chats).filter((c) => isUuid(c?.chatId) && (isProjectId(c.projectId) || typeof c.newName === "string")).map((c) => ({ id: c.chatId, to: c.projectId, newName: c.newName }));
    const off = some(choice.off).filter((id) => listed.has(id));
    const archive = some(choice.archive).filter((id) => listed.has(id));
    const rename = some(choice.rename).filter((r) => listed.has(r?.id) && tidy(r.name, 80));
    const groups = some(choice.groups).filter((g) => g && tidy(g.name, 40));
    if (![combine, chats, off, archive, rename, groups].some((x) => x.length)) return { ok: false, err: "There’s nothing to change." };

    // Two things at once that don't go together are said, before anything is changed.
    const news = new Map<string, string>();
    const named = new Map<string, string>();
    // (The same name typed another way is the same project.)
    const key = (name: unknown) => tidy(name, 80).toLowerCase();
    const wants = [...new Map([...combine, ...chats].flatMap((c) => (c.to ? [] : [[key(c.newName), tidy(c.newName, 80)] as const]))).values()];
    for (const name of wants) {
      // One that's there with that name; or one of those that go in it, whose folder has that name: it only gets the name.
      const own = called(name)?.id ?? combine.find((c) => !c.to && key(c.newName) === key(name) && c.id === idOf(path.join(usualPlace(), name)))?.id;
      if (own) news.set(key(name), own), called(name) || named.set(own, name);
    }
    const goes = (c: { to?: string; newName?: string }) => c.to ?? news.get(key(c.newName));
    const now = d.chats();
    const away = new Set([...off, ...archive]);
    const twice = [...combine.filter((c) => goes(c) !== c.id).map((c) => c.id), ...away].find((id, i, all) => all.indexOf(id) !== i) ?? off.find((id) => archive.includes(id));
    if (twice) return { ok: false, err: `There are two different plans for “${label(twice)}”. Choose one.` };
    const target = [...combine, ...chats].map(goes).find((id) => id && away.has(id));
    if (target) return { ok: false, err: `“${label(target)}” would get something and be put away as well. Choose one.` };
    // (One that goes elsewhere isn't archived with the project it was in.)
    const moving = new Set(chats.map((c) => c.id));
    const busy = archive.find((id) => now.some((c) => c.projectId === id && c.keep && !moving.has(c.id)));
    if (busy) return { ok: false, err: `“${label(busy)}” has a chat that’s still running or that someone else started, so it can’t be archived.` };
    // (One that came in since you were shown the list, by itself or on another PC.)
    const came = choice.look !== undefined && choice.look === shown.look ? archive.find((id) => now.some((c) => c.projectId === id && !moving.has(c.id) && shown.in.get(c.id) !== id)) : undefined;
    if (came) return { ok: false, err: `“${label(came)}” got another chat since you opened this. Close this and open it again to see it.` };
    const before = shared.records();
    // (Never round in a circle.)
    const leads = new Map([...before.values()].map((r) => [r.id, { into: r.into }]));
    for (const c of combine) {
      const to = goes(c);
      if (!to || to === c.id || !listed.has(to)) continue;
      if (leadsTo(to, leads) === c.id) return { ok: false, err: `“${label(c.id)}” and “${label(to)}” would each go into the other. Choose one.` };
      leads.set(c.id, { into: to });
    }

    const made: Made[] = [];
    for (const name of wants) {
      if (news.has(key(name))) continue;
      // Its folder is made now, empty (as New project does): no files move.
      const r = makeNew(name);
      if (!r.ok) {
        for (const m of made) takeBack(m);
        return { ok: false, err: r.err };
      }
      made.push(r.made!);
      news.set(key(name), r.id);
    }
    const real = (id: string | undefined): id is string => !!id && (listed.has(id) || made.some((m) => m.id === id));

    const changed = new Map<string, Was>();
    const change = (id: string, f: Was) => changed.set(id, { ...changed.get(id), ...f });
    for (const c of combine) {
      const to = goes(c);
      if (real(to) && to !== c.id) change(c.id, { into: to });
    }
    for (const [id, name] of named) if (!changed.has(id)) change(id, { name });
    for (const id of off) if (!changed.has(id)) change(id, now.some((c) => c.projectId === id) ? { into: NO_PROJECT } : { shown: false, group: null });
    const archived: string[] = [];
    for (const id of archive) {
      if (changed.has(id)) continue;
      archived.push(...now.filter((c) => c.projectId === id && !moving.has(c.id)).map((c) => c.id));
      change(id, { shown: false, group: null });
    }
    for (const r of rename) if (!changed.has(r.id)) change(r.id, { name: tidy(r.name, 80) });
    const names = new Map(list.flatMap((p) => (p.group ? [[p.group.toLowerCase(), p.group]] : [])));
    for (const g of groups) {
      const name = names.get(tidy(g.name, 40).toLowerCase()) ?? tidy(g.name, 40);
      for (const id of [...some(g.ids), ...some(g.news).flatMap((n) => news.get(key(n)) ?? [])]) if (real(id) && !changed.get(id)?.into && changed.get(id)?.shown !== false) change(id, { group: name });
    }
    const put = chats.flatMap((c) => {
      const to = goes(c);
      return to === NO_PROJECT || real(to) ? [{ chatId: c.id, to }] : [];
    });

    // (Each project something goes to is one the other PCs know as well.)
    shared.fill([...new Set([...put.map((c) => c.to), ...[...changed].flatMap(([id, f]) => [id, ...(f.into ? [f.into] : [])])])].filter((id) => id !== NO_PROJECT).map((id) => ({ id, shown: true })));
    const projects = [...changed].map(([id, after]) => {
      const was = before.get(id);
      const all = { into: was?.into ?? null, shown: was?.shown ?? true, group: was?.group ?? null, name: was?.name ?? null };
      return { id, after, before: Object.fromEntries(Object.keys(after).map((k) => [k, all[k as keyof Was]])) as Was };
    });
    done.set(++sorts, { chats: put.map((c) => ({ ...c, before: shared.chosen(c.chatId) ?? "" })), archived, projects, made });
    done.delete(sorts - 100);
    for (const p of projects) shared.saveProject(p.id, p.after);
    shared.putChats(put);
    shared.archiveChats(archived, true);
    return { ok: true, moved: put.length, undo: sorts, chats: put.map((c) => c.chatId) };
  };
  handle("project:sortApply", (raw: unknown) => apply({ chats: Array.isArray(raw) ? (raw as SortChoice[]) : [] }));
  handle("project:tidyApply", (raw: unknown) => apply(raw && typeof raw === "object" ? (raw as TidyChoice) : {}));

  /** A project that was only made for this: off the list, and its folder too while it's empty. */
  const takeBack = (m: Made) => {
    d.setFolder(m.id, m.had);
    shared.saveProject(m.id, { shown: false, name: null, group: null });
    try {
      if (m.folder) fs.rmdirSync(m.folder); // (only an empty one goes)
    } catch {}
  };

  const undo = (id: number) => {
    const it = done.get(id);
    if (!it) return null;
    const { chats, archived, projects, made } = it;
    done.delete(id);
    // Only those still where this put them: what you changed since stays as you changed it.
    const back = chats.filter((c) => shared.chosen(c.chatId) === c.to);
    shared.putChats(back.map((c) => ({ chatId: c.chatId, to: c.before })));
    const records = shared.records();
    for (const p of projects) {
      const now = records.get(p.id);
      const still = (Object.keys(p.after) as (keyof Was)[]).filter((k) => (now?.[k] ?? null) === (p.after[k] ?? null));
      shared.saveProject(p.id, Object.fromEntries(still.map((k) => [k, p.before[k]])));
    }
    const visible = new Set(d.chats().map((c) => c.id));
    shared.archiveChats(archived.filter((c) => !visible.has(c)), false);
    // (One that something else was put in since stays, and so does one whose files are kept.)
    const inUse = new Set<string | null | undefined>([...d.chats().map((c) => c.projectId), ...[...shared.records().values()].map((r) => r.into), ...(d.view().saved ?? [])]);
    if (made.length) {
      // (Also what is in it by way of another it was combined with, or what another Undo would bring back.)
      for (const c of d.chats()) inUse.add(shared.chosen(c.id));
      for (const x of done.values()) for (const c of x.chats) inUse.add(c.to).add(c.before);
      for (const r of shared.records().values()) if (r.into) inUse.add(r.id);
    }
    for (const m of made) if (!inUse.has(m.id)) takeBack(m);
    return { back: back.length, kept: chats.length - back.length };
  };
  handle("project:sortUndo", (which: unknown) => {
    // (Several in one go: the last first.)
    const all = (Array.isArray(which) ? which.slice(0, 100).reverse() : [which]).flatMap((id) => undo(id as number) ?? []);
    if (!all.length) return { ok: false, err: "That can’t be undone any more." };
    return { ok: true, back: all.reduce((n, x) => n + x.back, 0), kept: all.reduce((n, x) => n + x.kept, 0) };
  });

  handle("project:split", (id: unknown) => {
    if (!isProjectId(id) || !shared.records().get(id)?.into) return { ok: false, err: "It isn’t combined with another any more." };
    shared.saveProject(id, { into: null, shown: true });
    return { ok: true };
  });
  handle("project:renameGroup", (group: unknown, name: unknown) => {
    const n = name === null ? null : tidy(name, 40);
    if (n === "") return { ok: false, err: "Give the group a name." };
    const all = d.listed();
    // (The name of another group: the two become one.)
    const to = n && (all.find((p) => p.group && p.group !== group && p.group.toLowerCase() === n.toLowerCase())?.group ?? n);
    for (const p of all) if (p.group && p.group === group) shared.saveProject(p.id, { group: to });
    return { ok: true };
  });

  /** The projects a new chat could go to. One with only private chats in it isn't told to anyone. */
  const places = (): PlaceProject[] => {
    const chats = d.chats();
    const folders = d.folders();
    const secret = d.secretlyUsed();
    return mine().flatMap((p) => {
      const inside = chats.filter((c) => c.projectId === p.id);
      const told = inside.filter((c) => !c.private);
      if (!told.length && (inside.length || secret.has(p.id))) return [];
      return [{ id: p.id, label: p.label, folder: folders[p.id] ? shownPath(folders[p.id], d.home()) : null, chats: told.slice(0, 10).map((c) => c.title) }];
    });
  };

  return { addProject, places, apply };
}
