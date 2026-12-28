// New chats going to their project by themselves: when it asks, what it asks, and what moves.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { AutoSort, PLACE_SYSTEM, placeAsk, placeFrom, type NewChat, type PlaceProject } from "../src/main/auto-sort";
import type { TidyChoice } from "../src/shared/types";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "auto-sort-"));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
let n = 0;

function app(file = path.join(root, `${++n}.json`)) {
  const s = {
    on: true,
    fresh: false,
    ready: true,
    time: 1_000_000,
    chats: [] as (NewChat & { chosen?: string })[],
    projects: [{ id: "web", label: "Bakery site", folder: "Documents\\bakery", chats: ["Checkout page"] }, { id: "uni", label: "Uni", folder: "Documents\\uni", chats: ["Lab report"] }] as PlaceProject[],
    /** By title: where it says a chat goes ("stay" for where it is); nothing: unsure. */
    answers: {} as Record<string, string>,
    raw: null as string | null,
    problem: null as string | null,
    prompts: [] as string[],
    applied: [] as TidyChoice[],
    told: [] as { text: string; undo: number[] }[],
    during: () => {},
    /** A project that went away while it was being asked. */
    gone: "",
    watched: true,
  };
  const answer = (prompt: string) => {
    const data = JSON.parse(prompt.slice(prompt.lastIndexOf("\n\n") + 2)) as { projects: { key: string; name: string }[]; newChats: { n: number; title: string }[] };
    const news = new Map<string, number[]>();
    const move: object[] = [];
    const stay: number[] = [];
    for (const c of data.newChats) {
      const to = s.answers[c.title];
      if (to === "stay") stay.push(c.n);
      else if (to?.startsWith("new ")) news.set(to.slice(4), [...(news.get(to.slice(4)) ?? []), c.n]);
      else if (to) move.push({ chats: [c.n], to: data.projects.find((p) => p.name === to)?.key ?? "P99" });
    }
    return JSON.stringify({ new: [...news.keys()].map((name, i) => ({ key: `N${i + 1}`, name })), move: [...move, ...[...news.values()].map((chats, i) => ({ chats, to: `N${i + 1}` }))], stay });
  };
  const make = () =>
    new AutoSort({
      file,
      on: () => s.on,
      fresh: () => s.fresh,
      chats: () => (s.ready ? s.chats.map((c) => ({ ...c })) : null),
      chosen: (id) => s.chats.find((c) => c.id === id)?.chosen ?? null,
      projects: () => s.projects,
      said: (id) => [`words of ${id}`],
      worked: async () => [],
      ask: async (system, prompt) => {
        expect(system).toBe(PLACE_SYSTEM);
        s.prompts.push(prompt);
        s.during();
        return s.problem ? { problem: s.problem } : { text: s.raw ?? answer(prompt) };
      },
      apply: (c) => {
        c = { chats: c.chats!.filter((x) => !s.gone || x.projectId !== s.gone) };
        s.applied.push(c);
        for (const x of c.chats!) Object.assign(s.chats.find((y) => y.id === x.chatId)!, { projectId: x.projectId ?? x.newName, chosen: x.projectId ?? x.newName });
        return { ok: true, chats: c.chats!.map((x) => x.chatId), undo: s.applied.length };
      },
      label: (id) => s.projects.find((p) => p.id === id)?.label ?? id,
      watched: () => s.watched,
      tell: (t) => void s.told.push(t),
      log: () => {},
      now: () => s.time,
    });
  let sorter = make();
  const add = (title: string, more: Partial<NewChat & { chosen: string }> = {}) => {
    const c = { id: `id-${title}`, title, projectId: "web", prompts: 1, settled: true, skip: false, never: false, ...more };
    s.chats.push(c);
    return c;
  };
  return { s, add, look: () => sorter.look(), say: () => sorter.say(), again: () => (sorter.again(), sorter.stop()), restart: () => void (sorter = make()), where: (t: string) => s.chats.find((c) => c.title === t)!.projectId };
}
let p: ReturnType<typeof app>;
beforeEach(() => void (p = app()));

describe("a new chat", () => {
  it("what was there before is left as it is; a new one moves, and it is said with its Undo", async () => {
    p.add("Old one");
    p.s.answers = { "Old one": "Uni", "Bridge CAD": "Uni" };
    await p.look();
    expect(p.s.prompts).toHaveLength(0);
    p.add("Bridge CAD");
    await p.look();
    expect([p.where("Old one"), p.where("Bridge CAD")]).toEqual(["web", "uni"]);
    expect(p.s.told).toEqual([{ text: "Put “Bridge CAD” in Uni", undo: [1] }]);
    expect(p.s.prompts[0]).not.toContain("Old one");
    await p.look();
    expect(p.s.prompts).toHaveLength(1);
  });
  it("the list not read yet: nothing counts as there before", async () => {
    p.s.ready = false;
    await p.look();
    p.s.ready = true;
    p.add("Old one");
    await p.look();
    expect(p.s.prompts).toHaveLength(0);
  });
  it("just set up: what's there is new as well", async () => {
    p.s.fresh = true;
    p.add("Bridge CAD");
    p.s.answers = { "Bridge CAD": "Uni" };
    await p.look();
    expect(p.where("Bridge CAD")).toBe("uni");
  });
  it("unsure: asked again when three times as much has been said, three times at most, also after a restart", async () => {
    await p.look();
    const c = p.add("Hi");
    for (const [prompts, asked] of [[1, 1], [1, 1], [2, 1], [3, 2], [8, 2], [9, 3], [80, 3]]) {
      p.s.chats[0].prompts = c.prompts = prompts;
      p.restart();
      await p.look();
      expect([prompts, p.s.prompts.length]).toEqual([prompts, asked]);
    }
    expect(p.s.applied).toHaveLength(0);
  });
  it("one that stays isn't asked about again, and nothing is said", async () => {
    await p.look();
    const c = p.add("Checkout");
    p.s.answers = { Checkout: "stay" };
    await p.look();
    c.prompts = 10;
    await p.look();
    expect([p.s.prompts.length, p.s.told.length]).toEqual([1, 0]);
  });
  it("waits for its reply, and leaves alone what isn't its to sort or what you put somewhere", async () => {
    await p.look();
    const c = p.add("Bridge CAD", { settled: false });
    p.add("Secret", { skip: true });
    p.add("By hand", { chosen: "web" });
    p.add("Empty", { prompts: 0 });
    p.s.answers = { "Bridge CAD": "Uni", Secret: "Uni", "By hand": "Uni", Empty: "Uni" };
    await p.look();
    expect(p.s.prompts).toHaveLength(0);
    p.s.chats[0].settled = c.settled = true;
    await p.look();
    expect(p.s.prompts[0]).not.toMatch(/Secret|By hand|Empty/);
    expect(p.s.applied).toEqual([{ chats: [{ chatId: "id-Bridge CAD", projectId: "uni" }] }]);
  });
  it("made private or put elsewhere while it was being asked: not touched", async () => {
    await p.look();
    p.add("One"), p.add("Two"), p.add("Three");
    p.s.answers = { One: "Uni", Two: "Uni", Three: "Uni" };
    p.s.during = () => ((p.s.chats[0].skip = true), (p.s.chats[1].chosen = "web"));
    await p.look();
    expect(p.s.applied).toEqual([{ chats: [{ chatId: "id-Three", projectId: "uni" }] }]);
  });
  it("undone, it stays where you had it", async () => {
    await p.look();
    p.add("Bridge CAD");
    p.s.answers = { "Bridge CAD": "Uni" };
    await p.look();
    Object.assign(p.s.chats[0], { projectId: "web", chosen: undefined, prompts: 50 });
    p.restart();
    await p.look();
    expect(p.s.prompts).toHaveLength(1);
  });
  it("switched off: nothing is asked; on again, it begins with what's new then", async () => {
    await p.look();
    p.s.on = false;
    p.add("Bridge CAD");
    p.s.answers = { "Bridge CAD": "Uni", "Bridge two": "Uni" };
    await p.look();
    p.s.on = true;
    await p.look();
    expect(p.s.prompts).toHaveLength(0);
    p.add("Bridge two");
    await p.look();
    expect([p.where("Bridge CAD"), p.where("Bridge two")]).toEqual(["web", "uni"]);
  });
  it("switched off while it was being asked: nothing moves", async () => {
    await p.look();
    p.add("Bridge CAD");
    p.s.answers = { "Bridge CAD": "Uni" };
    p.s.during = () => (p.s.on = false);
    await p.look();
    expect(p.s.applied).toHaveLength(0);
  });
  it("an automation's, a server's or another PC's is never one to sort, also when that's forgotten later", async () => {
    await p.look();
    p.add("Bridge CAD", { never: true });
    p.s.answers = { "Bridge CAD": "Uni" };
    await p.look();
    p.s.chats[0].never = false;
    await p.look();
    expect(p.s.prompts).toHaveLength(0);
  });
  it("said when you are there to see it, all of it at once", async () => {
    await p.look();
    p.s.watched = false;
    p.s.answers = { One: "Uni", Two: "Uni" };
    p.add("One");
    await p.look();
    p.add("Two");
    await p.look();
    expect(p.s.told).toEqual([]);
    p.s.watched = true;
    p.say(), p.say();
    expect(p.s.told).toEqual([{ text: "Put 2 new chats in Uni", undo: [1, 2] }]);
  });
  it("its project went away meanwhile: only what did move is said, and it's asked about again", async () => {
    await p.look();
    p.add("One"), p.add("Two", { projectId: "uni" });
    p.s.answers = { One: "Uni", Two: "Bakery site" };
    p.s.gone = "uni";
    await p.look();
    expect(p.s.told).toEqual([{ text: "Put “Two” in Bakery site", undo: [1] }]);
    p.s.gone = "";
    await p.look();
    expect(p.where("One")).toBe("uni");
  });
  it("answers that aren't any don't go on for ever, nor does a limit; restarting doesn't start it over", async () => {
    await p.look();
    p.add("One");
    p.s.raw = "Sorry.";
    const day = async () => {
      for (let i = 0; i < 288; i++) (p.s.time += 5 * 60_000), p.restart(), await p.look();
      return p.s.prompts.length;
    };
    expect([await day(), await day()]).toEqual([3, 3]);
    p.add("Two");
    p.s.raw = null;
    p.s.problem = "Claude’s usage limit is reached";
    const before = p.s.prompts.length;
    expect((await day()) - before).toBeLessThanOrEqual(6);
  });
  it("sixty questions a day at most", async () => {
    await p.look();
    for (let i = 0; i < 80; i++) p.add(`Chat ${i}`), await p.look();
    expect(p.s.prompts).toHaveLength(60);
    p.s.time += 24 * 60 * 60_000;
    await p.look();
    expect(p.s.prompts).toHaveLength(61);
  });
  it("at a limit it counts as no try: again after half an hour", async () => {
    await p.look();
    p.add("Bridge CAD");
    p.s.answers = { "Bridge CAD": "Uni" };
    p.s.problem = "Claude’s usage limit is reached";
    await p.look(), await p.look();
    expect(p.s.prompts).toHaveLength(1);
    p.s.problem = null;
    p.s.time += 31 * 60_000;
    await p.look();
    expect([p.s.prompts.length, p.where("Bridge CAD")]).toEqual([2, "uni"]);
  });
  it("signed in meanwhile: asked again without waiting", async () => {
    await p.look();
    p.add("Bridge CAD");
    p.s.answers = { "Bridge CAD": "Uni" };
    p.s.problem = "No AI is signed in here";
    await p.look();
    p.s.problem = null;
    p.again();
    await p.look();
    expect(p.where("Bridge CAD")).toBe("uni");
  });
  it("nowhere else to go: it isn't asked", async () => {
    p.s.projects = [p.s.projects[0]];
    await p.look();
    p.add("Bridge CAD");
    await p.look();
    expect(p.s.prompts).toHaveLength(0);
  });
});

describe("many at once", () => {
  it("one broken answer doesn't lose an import", async () => {
    await p.look();
    for (let i = 0; i < 20; i++) p.add(`Run ${i}`, { prompts: 40 }), (p.s.answers[`Run ${i}`] = "Uni");
    p.s.raw = '{"move":[{"chats":[1,';
    await p.look();
    p.s.raw = null;
    p.s.time += 31 * 60_000;
    await p.look();
    expect(p.s.chats.every((c) => c.projectId === "uni")).toBe(true);
  });
  it("imported: in parts, new projects for three or more alike, and one message with one Undo", async () => {
    await p.look();
    for (let i = 0; i < 70; i++) p.add(`Run ${i}`, { projectId: "folder:_home" }), (p.s.answers[`Run ${i}`] = i < 60 ? "new Half marathon" : "Bakery site");
    await p.look();
    expect(p.s.prompts).toHaveLength(2);
    expect(p.s.applied[0].chats![0]).toEqual({ chatId: "id-Run 0", newName: "Half marathon" });
    expect(p.s.told).toEqual([{ text: "Sorted 70 new chats into 2 projects", undo: [1, 2] }]);
  });
  it("two alike, or a single chat, never get a project of their own", () => {
    const chat = (i: number) => ({ id: `c${i}`, title: `T${i}`, projectId: "web", said: ["x"] });
    const say = (chats: number[]) => JSON.stringify({ new: [{ key: "N1", name: "Knee" }], move: [{ chats, to: "N1" }] });
    const five = placeAsk(p.s.projects, [1, 2, 3, 4, 5].map(chat));
    expect(placeFrom(say([1, 2]), five)!.moves).toEqual([]);
    expect(placeFrom(say([1, 2, 3]), five)!.moves).toHaveLength(3);
    const one = placeAsk(p.s.projects, [chat(1)]);
    expect(one.prompt).not.toContain('"new"');
    expect(placeFrom(say([1]), one)!.moves).toEqual([]);
  });
  it("keys that aren't there, names no folder can have and the project it is in already are left out", () => {
    const ask = placeAsk(p.s.projects, [1, 2, 3, 4, 5].map((i) => ({ id: `c${i}`, title: `T${i}`, projectId: "web", said: [] })));
    expect(placeFrom(JSON.stringify({ new: [{ key: "N1", name: "a/b" }], move: [{ chats: [1, 2, 3], to: "N1" }, { chats: [4], to: "P9" }, { chats: [5, 5, 99], to: "P2" }, { chats: [5], to: "P1" }, { chats: [1], to: "P1" }] }), ask)).toEqual({ moves: [{ chatId: "c5", projectId: "uni" }], stay: [] });
    expect(placeFrom("no", ask)).toBeNull();
  });
});
