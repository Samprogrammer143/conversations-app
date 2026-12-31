// What the window asks about projects: made, renamed, grouped, moved, and the sorting with its undo.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { EditsOverlay } from "../src/main/edits-overlay";
import type { SortAsk } from "../src/main/index/sort";
import { registerProjects } from "../src/main/projects-ipc";
import { NO_PROJECT, leadsTo, projectView } from "../src/main/projects";
import { SharedProjects } from "../src/main/shared-projects";
import type { SortGroup } from "../src/shared/types";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "projects-ipc-")));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
const chat = (k: number) => `aaaaaaaa-0000-4000-8000-00000000000${k}`;
const A = "folder:alpha";
const B = "folder:beta";
const SRV = "folder:srv";
let n = 0;

function app() {
  const home = path.join(root, `home${++n}`);
  const documents = path.join(home, "Documents");
  fs.mkdirSync(documents, { recursive: true });
  const overlay = new EditsOverlay();
  const shared = new SharedProjects({ file: path.join(root, `edits${n}.json`), overlay, db: () => null, team: () => undefined, open: () => null, engineVersion: async () => 0, run: async () => ({ ok: false }), changed: () => {}, saved: () => {}, log: () => {} });
  const folders: Record<string, string> = {};
  const picker = { choice: null as string | null, changed: [] as string[] };
  const handlers = new Map<string, (...a: any[]) => any>();
  const chats = [1, 2, 3, 4].map((k) => ({ id: chat(k), title: `Chat ${k}`, own: k === 4 ? A : NO_PROJECT, private: k === 3, keep: false, theirs: false }));
  const now = () => chats.filter((c) => overlay.pending.get(c.id)?.archived !== true).map((c) => ({ id: c.id, title: c.title, private: c.private, keep: c.keep, theirs: c.theirs, projectId: leadsTo(shared.chosen(c.id) || c.own, shared.records()) }));
  const s = { asked: null as SortAsk | null, groups: [] as SortGroup[], server: {} as Record<string, string>, said: { problem: "Claude isn’t signed in" } as { text: string; who: string } | { problem: string }, prompt: "", asks: 0 };
  const view = () => projectView({ added: [SRV], names: s.server, folders, generic: () => false, records: shared.records(), servers: { [SRV]: { id: "s", name: "Server", gone: false } as never } });
  const listed = () => [...view().added.map((id) => ({ id, label: view().labels[id] ?? id, group: shared.records().get(id)?.group ?? null })), { id: NO_PROJECT, label: "Not in a project", group: null }];
  registerProjects({
    handle: (c, fn) => void handlers.set(c, fn),
    shared,
    home: () => home,
    documents: () => documents,
    generic: () => false,
    folders: () => folders,
    setFolder: (id, f) => void (f ? (folders[id] = f) : delete folders[id]),
    view,
    pickFolder: async () => picker.choice,
    folderChanged: (id) => picker.changed.push(id),
    openFolder: async () => ({ ok: true }),
    serverProjects: { add: () => {}, remove: () => {}, rename: (id, name) => void (s.server[id] = name) },
    chats: now,
    listed,
    secretlyUsed: () => new Set(),
    sort: async (ask) => ((s.asked = ask), s.groups),
    worked: async () => [[chat(4), ["Documents/Uni CAD (3 files)"]]],
    ask: async (_system, prompt) => (s.asks++, (s.prompt = prompt), s.said),
    openSort: () => {},
  });
  const ask = (c: string, ...a: unknown[]) => handlers.get(`project:${c}`)!(...a);
  const names = () => listed().map((p) => p.label);
  return { ask, shared, folders, documents, chats, now, s, names, picker, where: (k: number) => now().find((c) => c.id === chat(k))?.projectId };
}
let p: ReturnType<typeof app>;
beforeEach(() => void (p = app()));
const add = (id: string, f: object = {}) => p.shared.saveProject(id, { shown: true, order: p.shared.records().size, ...f });

describe("the list", () => {
  it("changes an existing folder on this PC, following a combination to its destination", async () => {
    add(A, { into: B });
    add(B);
    const old = p.folders[B] = path.join(p.documents, "old");
    const next = path.join(p.documents, "new");
    fs.mkdirSync(old);
    fs.mkdirSync(next);
    p.folders[A] = "unchanged";
    const records = [...p.shared.records()];
    await p.ask("changeFolder", B);
    expect(p.folders[B]).toBe(old);
    p.picker.choice = next;
    expect(await p.ask("changeFolder", A)).toEqual({ ok: true });
    expect(p.folders).toEqual({ [A]: "unchanged", [B]: next });
    expect(p.picker.changed).toEqual([B]);
    expect([...p.shared.records()]).toEqual(records);
  });
  it("rejects a missing project, home, a server or a folder that is too broad", async () => {
    add(A);
    p.picker.choice = p.documents;
    for (const id of [B, NO_PROJECT, SRV, A]) expect((await p.ask("changeFolder", id)).ok).toBe(false);
    expect(p.folders).toEqual({});
    expect(p.picker.changed).toEqual([]);
  });
  it("a new project is said to all PCs, first in the list, with where its folder is", () => {
    add(B);
    const r = p.ask("create", "Summer charters", path.join(p.documents, "Pigeon"));
    expect(r).toEqual({ ok: true, id: "folder:summer-charters" });
    expect(p.shared.records().get(r.id)).toMatchObject({ shown: true, name: null, place: ["Documents", "Pigeon", "Summer charters"] });
    expect(p.shared.records().get(r.id)!.order!).toBeLessThan(p.shared.records().get(B)!.order!);
  });
  it("one that's on another PC is never taken for a new one of its name", () => {
    add("folder:tax", { name: "Tax" });
    expect(p.ask("create", "Tax", path.join(p.documents, "Pigeon"))).toMatchObject({ ok: false, err: expect.stringContaining("on another PC") });
    expect(fs.existsSync(path.join(p.documents, "Pigeon", "Tax"))).toBe(false);
  });
  it("renaming, and an empty name for its folder's own again; a server's is this PC's only", () => {
    add(A, { place: ["Alpha"] });
    p.ask("rename", A, "  First\n one ");
    expect(p.shared.records().get(A)!.name).toBe("First one");
    p.ask("rename", A, " ");
    expect(p.shared.records().get(A)!.name).toBeNull();
    p.ask("rename", SRV, "Box");
    expect(p.s.server).toEqual({ [SRV]: "Box" });
    expect(p.shared.records().has(SRV)).toBe(false);
    expect(p.ask("rename", NO_PROJECT, "x")).toMatchObject({ ok: false });
  });
  it("groups: a name typed another way is the same group; an empty one is refused", () => {
    add(A), add(B);
    p.ask("group", A, "Work");
    p.ask("group", B, " work ");
    expect(p.shared.records().get(B)!.group).toBe("Work");
    expect(p.ask("group", B, "  ")).toMatchObject({ ok: false });
    p.ask("group", B, null);
    expect(p.shared.records().get(B)!.group).toBeNull();
  });
  it("moves one among its own group only", () => {
    add(A, { group: "Work" }), add("folder:mid"), add(B, { group: "Work" });
    p.ask("move", B, -1);
    expect([A, "folder:mid", B].map((id) => p.shared.records().get(id)!.order)).toEqual([2, 1, 0]);
  });
  it("taken off the list on every PC, its folder stays, and its name and group aren't a later one's", () => {
    const r = p.ask("create", "Gone", p.documents);
    p.ask("group", r.id, "Work");
    p.ask("remove", r.id);
    expect(p.names()).not.toContain("Gone");
    expect(fs.existsSync(path.join(p.documents, "Gone"))).toBe(true);
    expect(p.shared.records().get(r.id)).toMatchObject({ shown: false, group: null });
  });
});

describe("sorting", () => {
  const list = [{ chatId: chat(1), projectId: A }, { chatId: chat(2), newName: "Tax return" }];
  it("looks at the chats in no project, and stores nothing", async () => {
    add(A), add("folder:tax", { name: "Tax return" });
    p.s.groups = [{ why: "theme", projectId: null, about: "tax", newName: "Tax return", chats: [{ id: chat(1), title: "x" }] }];
    const before = p.shared.pending;
    const r = await p.ask("sortLook");
    expect(r.total).toBe(3);
    expect(p.s.asked!.chats.map((c) => c.id)).toEqual([chat(1), chat(2), chat(3)]);
    // (A private one says so: no project is named from it.)
    expect(p.s.asked!.chats.map((c) => !!c.private)).toEqual([false, false, true]);
    expect(p.s.asked!.sorted.map((c) => c.projectId)).toEqual([A]);
    // (A server's folder can't hold a chat of this PC's; and a name that's taken isn't offered.)
    expect(p.s.asked!.projects.map((x) => x.id)).toEqual([A, "folder:tax"]);
    expect(r.groups[0].newName).toBeUndefined();
    expect(p.shared.pending).toBe(before);
  });
  it("moves them, makes the new project's empty folder, and one undo puts it all back", () => {
    add(A);
    const r = p.ask("sortApply", list);
    expect(r).toMatchObject({ ok: true, moved: 2 });
    const folder = path.join(p.documents, "Pigeon", "Tax return");
    expect([p.where(1), p.where(2), p.where(3)]).toEqual([A, "folder:tax-return", NO_PROJECT]);
    expect(fs.readdirSync(folder)).toEqual([]);
    expect(p.names()).toContain("Tax return");
    expect(p.ask("sortUndo", r.undo)).toEqual({ ok: true, back: 2, kept: 0 });
    expect([p.where(1), p.where(2)]).toEqual([NO_PROJECT, NO_PROJECT]);
    expect(fs.existsSync(folder)).toBe(false);
    expect(p.names()).not.toContain("Tax return");
    expect(p.ask("sortUndo", r.undo)).toMatchObject({ ok: false });
  });
  it("undo leaves what you changed since, and a folder with something in it", () => {
    add(A), add(B);
    const r = p.ask("sortApply", list);
    const folder = path.join(p.documents, "Pigeon", "Tax return");
    fs.writeFileSync(path.join(folder, "mine.txt"), "x");
    p.shared.putChats([{ chatId: chat(1), to: B }]);
    expect(p.ask("sortUndo", r.undo)).toEqual({ ok: true, back: 1, kept: 1 });
    expect(p.where(1)).toBe(B);
    expect(fs.existsSync(path.join(folder, "mine.txt"))).toBe(true);
  });
  it("a chat that was put in no project on purpose goes back to that", () => {
    add(A);
    p.shared.putChats([{ chatId: chat(1), to: NO_PROJECT }]);
    const r = p.ask("sortApply", list.slice(0, 1));
    p.ask("sortUndo", r.undo);
    expect(p.shared.chosen(chat(1))).toBe(NO_PROJECT);
  });
  it("uses a folder that's there already as it is, and never removes it", () => {
    const folder = path.join(p.documents, "Pigeon", "Tax return");
    fs.mkdirSync(folder, { recursive: true });
    const r = p.ask("sortApply", list.slice(1));
    expect(r).toMatchObject({ ok: true, moved: 1 });
    expect(p.names()).toContain("Tax return");
    p.ask("sortUndo", r.undo);
    expect(fs.existsSync(folder)).toBe(true);
    expect(p.names()).not.toContain("Tax return");
  });
  it("refuses what isn't a list of chats, and projects that aren't there or are a server's", () => {
    expect(p.ask("sortApply", "x")).toMatchObject({ ok: false });
    expect(p.ask("sortApply", [{ chatId: "nope", projectId: A }])).toMatchObject({ ok: false });
    expect(p.ask("sortApply", [{ chatId: chat(1), projectId: "folder:unknown" }, { chatId: chat(2), projectId: SRV }])).toMatchObject({ moved: 0 });
    expect(p.where(1)).toBe(NO_PROJECT);
  });
});

describe("tidying up", () => {
  const rec = (id: string) => p.shared.records().get(id)!;
  const all = () => JSON.stringify([p.now(), p.names(), [A, B].map((id) => ({ ...rec(id) }))]);
  beforeEach(() => {
    add(A, { name: "Alpha" }), add(B, { name: "Beta" });
  });
  it("combining: its chats, and those started there later, are in the other one; one Undo", () => {
    const before = all();
    const r = p.ask("tidyApply", { combine: [{ id: A, to: B }] });
    expect(r).toMatchObject({ ok: true });
    expect(p.where(4)).toBe(B);
    expect(p.names()).not.toContain("Alpha");
    expect(p.ask("sortUndo", r.undo)).toMatchObject({ ok: true });
    expect(all()).toBe(before);
  });
  it("into a new one, renamed, grouped, and a chat moved, all at once; Undo takes the new one away too", () => {
    const before = all();
    const r = p.ask("tidyApply", { combine: [{ id: A, newName: "Uni CAD" }], rename: [{ id: B, name: "Better" }], chats: [{ chatId: chat(1), projectId: B }], groups: [{ name: "Work", ids: [A, B], news: ["Uni CAD"] }] });
    const made = "folder:uni-cad";
    expect([p.where(4), p.where(1), rec(B).name, rec(B).group, rec(made).group, rec(A).group]).toEqual([made, B, "Better", "Work", "Work", null]);
    p.ask("sortUndo", r.undo);
    expect(all()).toBe(before);
    expect(p.names()).not.toContain("Uni CAD");
    expect(fs.existsSync(path.join(p.documents, "Pigeon", "Uni CAD"))).toBe(false);
  });
  it("archiving: its chats are archived and it's off the list; Undo brings both back", () => {
    const before = all();
    const r = p.ask("tidyApply", { archive: [A] });
    expect([p.where(4), p.names().includes("Alpha")]).toEqual([undefined, false]);
    p.ask("sortUndo", r.undo);
    expect(all()).toBe(before);
  });
  it("off the list: its chats are in no project; opened again, it has them back", () => {
    p.ask("tidyApply", { off: [A] });
    expect([p.where(4), p.names().includes("Alpha")]).toEqual([NO_PROJECT, false]);
    p.ask("split", A);
    expect([p.where(4), p.names().includes("Alpha")]).toEqual([A, true]);
  });
  it("plans that don't go together are said, and nothing is changed; never a server's, and nothing of what isn't there", () => {
    const before = all();
    for (const [plan, err] of [
      [{ combine: [{ id: A, to: B }, { id: B, to: A }] }, "each go into the other"],
      [{ combine: [{ id: A, to: B }], off: [B] }, "put away as well"],
      [{ combine: [{ id: A, to: B }], archive: [B] }, "put away as well"],
      [{ chats: [{ chatId: chat(1), projectId: B }], off: [B] }, "put away as well"],
      [{ combine: [{ id: A, to: B }], archive: [A] }, "two different plans"],
      [{ off: [A], archive: [A] }, "two different plans"],
      [{ combine: [{ id: A, newName: "Fresh" }, { id: B, newName: "Fresh" }], archive: [A] }, "two different plans"],
    ] as const) expect(p.ask("tidyApply", plan)).toMatchObject({ ok: false, err: expect.stringContaining(err) });
    expect(all()).toBe(before);
    expect(fs.existsSync(path.join(p.documents, "Pigeon"))).toBe(false);
    expect(p.ask("tidyApply", { combine: [{ id: SRV, to: B }], archive: ["folder:none"], rename: [{ id: B, name: " " }], off: "x" })).toMatchObject({ ok: false });
    expect(p.ask("tidyApply", null)).toMatchObject({ ok: false });
  });
  it("a new name that's one of theirs already, or an empty project's: that one is used", async () => {
    add("folder:uni-cad", { name: "uni-cad" }), add("folder:garden", { name: "Garden" });
    p.chats[0].own = "folder:uni-cad";
    const before = all();
    const r = p.ask("tidyApply", { combine: [{ id: "folder:uni-cad", newName: "Uni CAD" }, { id: A, newName: "Uni CAD" }], chats: [{ chatId: chat(2), newName: "garden" }] });
    expect(r).toMatchObject({ ok: true });
    expect([p.where(1), p.where(4), p.where(2)]).toEqual(["folder:uni-cad", "folder:uni-cad", "folder:garden"]);
    expect(p.names()).toContain("Uni CAD");
    p.ask("sortUndo", r.undo);
    expect(all()).toBe(before);
    // Claude isn't told of an empty one, and may think of the same name.
    p.s.said = { text: JSON.stringify({ new: [{ key: "N1", name: "Garden" }], combine: [{ from: ["P1", "P2"], to: "N1", why: "x" }], chats: [{ chats: [1], to: "N1", why: "y" }] }), who: "ChatGPT" };
    const look = await p.ask("tidyLook");
    expect(look.combine).toMatchObject([{ to: "folder:garden" }]);
    expect(look.combine[0].newName).toBeUndefined();
    expect(look.chats[0]).toMatchObject({ projectId: "folder:garden" });
  });
  it("the name of one combined or taken off before is a new project all the same, and Undo leaves the old one alone", () => {
    add("folder:uni-cad", { name: "Old CAD", into: B }), add("folder:shed", { into: NO_PROJECT });
    const before = JSON.stringify([...p.shared.records()]);
    const r = p.ask("tidyApply", { chats: [{ chatId: chat(1), newName: "Uni CAD" }, { chatId: chat(2), newName: "Shed" }] });
    expect([p.where(1), p.where(2)]).toEqual(["folder:uni-cad-2", "folder:shed-2"]);
    expect(p.names()).toEqual(expect.arrayContaining(["Uni CAD", "Shed"]));
    p.ask("sortUndo", r.undo);
    expect(JSON.stringify([...p.shared.records()].filter(([id]) => !id.endsWith("-2")))).toBe(before);
    expect(p.names()).not.toContain("Shed");
    // Done again: the same.
    expect(p.ask("tidyApply", { chats: [{ chatId: chat(1), newName: "Uni CAD" }] })).toMatchObject({ ok: true });
    expect(p.where(1)).toBe("folder:uni-cad-2");
  });
  it("another change after it doesn't end its Undo; a new project something else was put in stays", () => {
    const r = p.ask("tidyApply", { chats: [{ chatId: chat(1), newName: "Fresh" }], rename: [{ id: B, name: "Better" }] });
    p.ask("tidyApply", { chats: [{ chatId: chat(2), projectId: B }] });
    p.ask("tidyApply", { combine: [{ id: A, to: "folder:fresh" }] });
    expect(p.ask("sortUndo", r.undo)).toMatchObject({ ok: true });
    expect([p.where(1), p.where(2), p.where(4), rec(B).name]).toEqual([NO_PROJECT, B, "folder:fresh", "Beta"]);
    expect(p.names()).toContain("Fresh");
  });
  it("a new project that was combined since stays, so undoing that too brings its chat back in it", () => {
    const one = p.ask("tidyApply", { chats: [{ chatId: chat(1), newName: "Fresh" }] });
    p.ask("tidyApply", { chats: [{ chatId: chat(2), projectId: "folder:fresh" }] });
    const two = p.ask("tidyApply", { combine: [{ id: "folder:fresh", to: B }] });
    p.ask("sortUndo", one.undo), p.ask("sortUndo", two.undo);
    expect(p.where(2)).toBe("folder:fresh");
    expect(p.names()).toContain("Fresh");
  });
  it("one new name typed two ways is one project", () => {
    p.ask("tidyApply", { chats: [{ chatId: chat(1), newName: "Fresh" }, { chatId: chat(2), newName: "fresh" }] });
    expect(p.where(1)).toBe(p.where(2));
  });
  it("a chat in the wrong project is suggested to move, also to no project, and isn't archived with the one it was in", async () => {
    p.s.said = { text: JSON.stringify({ archive: [{ project: "P1", why: "old" }], chats: [{ chats: [3], to: "P2", why: "It’s about Beta" }] }), who: "ChatGPT" };
    p.chats[1].own = B;
    const r = await p.ask("tidyLook");
    expect(p.s.prompt).toContain('"worked in":["Documents/Uni CAD (3 files)"]');
    const n = Number(p.s.prompt.match(/"n":(\d+),"title":"Chat 4"/)![1]);
    p.s.said = { text: JSON.stringify({ archive: [{ project: "P1", why: "old" }], chats: [{ chats: [n], to: "P2", why: "It’s about Beta" }] }), who: "ChatGPT" };
    expect((await p.ask("tidyLook")).chats[0]).toEqual({ why: "claude", projectId: B, reason: "It’s about Beta", chats: [{ id: chat(4), title: "Chat 4", from: A }] });
    expect([r.by, r.who]).toEqual(["ai", "ChatGPT"]);
    const before = all();
    const u = p.ask("tidyApply", { archive: [A], chats: [{ chatId: chat(4), projectId: B }, { chatId: chat(2), projectId: NO_PROJECT }] });
    expect([p.where(4), p.where(2)]).toEqual([B, NO_PROJECT]);
    p.ask("sortUndo", u.undo);
    expect(all()).toBe(before);
  });
  it("a project that got a chat since you were shown the list isn't archived with it", async () => {
    const { look } = await p.ask("tidyLook");
    p.chats.push({ id: chat(5), title: "Chat 5", own: A, private: false, keep: false, theirs: false });
    expect(p.ask("tidyApply", { archive: [A], look })).toMatchObject({ ok: false, err: expect.stringContaining("got another chat") });
    const again = await p.ask("tidyLook");
    expect(p.ask("tidyApply", { archive: [A], look: again.look })).toMatchObject({ ok: true });
  });
  it("nor one that a chat you have elsewhere went to since", async () => {
    const { look } = await p.ask("tidyLook");
    p.ask("sortApply", [{ chatId: chat(1), projectId: A }]);
    expect(p.ask("tidyApply", { archive: [A], look })).toMatchObject({ ok: false, err: expect.stringContaining("got another chat") });
  });
  it("someone else's chat isn't offered to move", async () => {
    p.chats[3].theirs = true;
    await p.ask("tidyLook");
    expect(p.s.prompt).toMatch(/[^,]\{"title":"Chat 4"/);
  });
  it("one with a chat at work or someone else's isn't archived", () => {
    p.chats[3].keep = true;
    expect(p.ask("tidyApply", { archive: [A] })).toMatchObject({ ok: false, err: expect.stringContaining("still running") });
    expect(p.where(4)).toBe(A);
  });
  it("an empty project that something would go in isn't one to take off; opened twice, Claude is asked once", async () => {
    for (const [id, f] of [[B, "b"], ["folder:old", "old"]]) {
      p.folders[id] = path.join(p.documents, f);
      fs.mkdirSync(p.folders[id]);
    }
    add("folder:old", { name: "Old" });
    const real = Date.now;
    Date.now = () => real() + 30 * 24 * 3600_000;
    try {
      p.s.groups = [{ why: "files", projectId: B, chats: [{ id: chat(1), title: "Chat 1" }] }];
      const [one, two] = [p.ask("tidyLook"), p.ask("tidyLook")];
      expect((await one).off.map((x: { id: string }) => x.id)).toEqual(["folder:old"]);
      expect((await two).off).toEqual((await one).off);
      expect(p.s.asks).toBe(1);
    } finally {
      Date.now = real;
    }
  });
  it("Undo leaves what you changed since", () => {
    const r = p.ask("tidyApply", { rename: [{ id: A, name: "One" }, { id: B, name: "Two" }] });
    p.ask("rename", A, "Mine");
    p.ask("sortUndo", r.undo);
    expect([rec(A).name, rec(B).name]).toEqual(["Mine", "Beta"]);
  });
  it("a group renamed to another's name joins it; removed, its projects stay", () => {
    p.ask("group", A, "Work"), p.ask("group", B, "Home");
    p.ask("renameGroup", "Work", " home ");
    expect(rec(A).group).toBe("Home");
    p.ask("renameGroup", "Home", null);
    expect([rec(A).group, rec(B).group]).toEqual([null, null]);
  });
  it("Claude's suggestions, over what the files say for certain; by words when it can't be asked", async () => {
    p.s.groups = [{ why: "files", projectId: B, chats: [{ id: chat(1), title: "Chat 1" }] }, { why: "unsure", projectId: null, chats: [{ id: chat(2), title: "Chat 2" }, { id: chat(3), title: "Chat 3" }] }];
    expect(await p.ask("tidyLook")).toMatchObject({ by: "words", problem: "Claude isn’t signed in", chats: p.s.groups, combine: [] });
    p.s.said = { text: JSON.stringify({ chats: [{ chats: [1], to: "P1", why: "Fits" }] }), who: "ChatGPT" };
    const r = await p.ask("tidyLook");
    expect(p.s.prompt).not.toContain("Chat 3");
    expect(r).toMatchObject({ by: "ai", who: "ChatGPT", chats: [{ why: "files", projectId: B }, { why: "claude", projectId: A, chats: [{ id: chat(2) }] }, { why: "unsure", chats: [{ id: chat(3) }] }] });
  });
});
