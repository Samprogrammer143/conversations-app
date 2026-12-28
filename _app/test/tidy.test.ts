// What Claude is told of the projects, and what of its answer holds.
import { describe, expect, it } from "vitest";
import { leadsTo } from "../src/main/projects";
import { planFrom, tidyAsk, type TidyChat, type TidyProject } from "../src/main/tidy";

const P = (id: string, label: string, more: Partial<TidyProject> = {}): TidyProject => ({ id, label, folder: `Documents\\${label}`, group: null, ...more });
const C = (id: string, title: string, projectId: string | null, more: Partial<TidyChat> = {}): TidyChat => ({ id, title, projectId, began: `About ${title}`, lastAt: "2026-12-01T10:00:00Z", ...more });
const projects = [P("a", "web"), P("b", "web-old"), P("c", "leftover"), P("d", "Garden", { group: "Personal" }), P("s", "secret"), P("k", "kept", { fixed: true })];
const chats = [C("1", "Checkout", "a"), C("2", "Old checkout", "b"), C("3", "One try", "c"), C("4", "Beds", "d"), C("5", "Hidden", "s", { private: true }), C("6", "Loose", null), C("7", "Loose too", null), C("8", "Hidden loose", null, { private: true }), C("9", "K", "k")];
const counts = new Map([["a", 1], ["b", 1], ["c", 1], ["d", 1], ["s", 1], ["k", 1]]);
const ask = tidyAsk(projects, chats, "all");
const plan = (o: object, only: "all" | "chats" = "all") => planFrom(`Here:\n\`\`\`json\n${JSON.stringify(o)}\n\`\`\``, ask, only, counts)!;
const key = (id: string) => [...ask.projects].find(([, p]) => p.id === id)![0];

describe("what Claude is told", () => {
  it("never a private chat, nor a project with only those", () => {
    expect(ask.prompt).not.toMatch(/Hidden|secret/);
    expect([...ask.projects.values()].map((p) => p.id)).toEqual(["a", "b", "c", "d", "k"]);
    expect([...ask.chats.values()].map((c) => c.id)).toEqual(["6", "7", "1", "2", "3", "4", "9"]);
    // (Sorting only: those in no project.)
    expect([...tidyAsk(projects, chats, "chats").chats.values()].map((c) => c.id)).toEqual(["6", "7"]);
  });
  it("a long message is cut", () => {
    expect(tidyAsk([P("a", "web")], [C("1", "t", "a", { began: "x".repeat(5000) })], "all").prompt.length).toBeLessThan(1500);
  });
});

it("thousands of chats: all of them by their titles while they fit, then the newest, and how many weren't read", () => {
  const some = (n: number, of: number) => Array.from({ length: of }, (_, i) => P(`p${i}`, `Project ${i}`)).flatMap((p, _i, all) => Array.from({ length: n / all.length }, (_, k) => C(`${p.id}-${k}`, `Chat ${k} of it, about a thing`, p.id, { began: "x".repeat(300) })));
  for (const [n, of] of [[2000, 5], [2000, 40]]) {
    const a = tidyAsk(Array.from({ length: of }, (_, i) => P(`p${i}`, `Project ${i}`)), some(n, of), "all");
    expect([a.unread, a.prompt.match(/"title"/g)!.length]).toEqual([0, n]);
  }
  const a = tidyAsk([P("p0", "Big"), P("p1", "Small")], [...some(9000, 1), C("s", "Alone", "p1")], "all");
  const shown = a.prompt.match(/"title"/g)!.length;
  expect(shown + a.unread).toBe(9001);
  expect(shown).toBeGreaterThan(2500);
  expect(a.prompt).toContain("Alone");
  expect(a.prompt.length).toBeLessThan(305_000);
});
it("sorting those in no project: they have the room, not the chats that are in one", () => {
  const all = Array.from({ length: 40 }, (_, i) => P(`p${i}`, `Project ${i}`));
  const inside = all.flatMap((p) => Array.from({ length: 100 }, (_, k) => C(`${p.id}-${k}`, `Chat ${k} of it, about a thing`, p.id)));
  const a = tidyAsk(all, [...inside, ...Array.from({ length: 1000 }, (_, i) => C(`l${i}`, `Loose ${i}`, null))], "chats");
  expect([a.unread, a.prompt.match(/"title":"Loose/g)!.length]).toEqual([0, 1000]);
  expect(a.prompt.match(/"title":"Chat/g)!.length).toBeGreaterThanOrEqual(160);
  // (One alone: each project is still told by plenty of its chats.)
  const one = tidyAsk(all, [...inside, C("l", "Loose", null)], "chats");
  expect(one.prompt.match(/"title":"Chat/g)!.length).toBe(1200);
});
it("a very long list says less of each, and still names them all", () => {
  const many = Array.from({ length: 200 }, (_, i) => P(`p${i}`, `Project ${i}`));
  const said = tidyAsk(many, many.flatMap((p) => Array.from({ length: 20 }, (_, k) => C(`${p.id}-${k}`, `Chat ${k} ${"t".repeat(100)}`, p.id, { began: "x".repeat(500) }))), "all").prompt;
  expect(said.length).toBeLessThan(310_000);
  expect(said).toContain("Project 199");
});

describe("what of the answer holds", () => {
  it("each kind of line", () => {
    const r = plan({ new: [{ key: "N1", name: "Holiday" }], combine: [{ from: [key("b")], to: key("a"), why: "An old copy" }], archive: [{ project: key("c"), why: "Tried once" }], rename: [{ project: key("a"), name: "Web shop", why: "Says what it is" }], chats: [{ chats: [1, 2], to: "N1", why: "Both a trip" }], groups: [{ name: "personal", members: ["N1"] }] });
    expect(r).toEqual({
      combine: [{ projects: [{ id: "b", label: "web-old", count: 1 }], to: "a", reason: "An old copy" }],
      archive: [{ id: "c", label: "leftover", count: 1, reason: "Tried once" }],
      rename: [{ id: "a", label: "web", name: "Web shop", reason: "Says what it is" }],
      chats: [{ why: "claude", projectId: null, newName: "Holiday", reason: "Both a trip", chats: [{ id: "6", title: "Loose" }, { id: "7", title: "Loose too" }] }],
      groups: [{ name: "Personal", ids: [], news: ["Holiday"] }],
    });
  });
  it("never one that must stay, one used twice, or round in a circle", () => {
    const r = plan({ combine: [{ from: [key("k"), key("a")], to: key("b") }, { from: [key("b")], to: key("a") }, { from: [key("c")], to: key("a") }], archive: [{ project: key("k") }, { project: key("a") }, { project: key("b") }], rename: [{ project: key("k"), name: "X" }, { project: key("a"), name: "Y" }] });
    expect(r.combine.map((c) => [c.projects.map((p) => p.id), c.to])).toEqual([[["a"], "b"]]);
    expect(r.archive).toEqual([]);
    expect(r.rename).toEqual([]);
  });
  it("keys that aren't there, names a folder can't have, and a group of one are left out", () => {
    const r = plan({ new: [{ key: "N1", name: "a/b" }, { key: "N2", name: "WEB" }], combine: [{ from: ["P99", key("b")], to: "N2" }, { from: [key("c")], to: "N1" }], rename: [{ project: key("c"), name: "Garden" }], chats: [{ chats: [99, 1], to: "P77" }], groups: [{ name: "Alone", members: [key("a")] }, { name: "Two", members: [key("a"), key("d")] }] });
    // (A "new" one with the name of one that's there is that one.)
    expect(r.combine).toEqual([{ projects: [{ id: "b", label: "web-old", count: 1 }], to: "a", reason: "" }]);
    expect([r.rename, r.chats, r.groups]).toEqual([[], [], []]);
  });
  it("a chat in the wrong project moves, also to none; one that is there already doesn't", () => {
    const at = (id: string) => [...ask.chats].find(([, c]) => c.id === id)![0];
    expect(plan({ chats: [{ chats: [at("1"), at("4")], to: key("d"), why: "Beds" }, { chats: [at("2")], to: "none", why: "One question" }, { chats: [at("6")], to: "none" }] }).chats).toEqual([
      { why: "claude", projectId: "d", reason: "Beds", chats: [{ id: "1", title: "Checkout", from: "a" }] },
      { why: "claude", projectId: "folder:_home", reason: "One question", chats: [{ id: "2", title: "Old checkout", from: "b" }] },
    ]);
  });
  it("one project alone in a new one is a new name for it", () => {
    const r = plan({ new: [{ key: "N1", name: "Uni CAD" }], combine: [{ from: [key("c")], to: "N1", why: "w" }] });
    expect([r.combine, r.rename]).toEqual([[], [{ id: "c", label: "leftover", name: "Uni CAD", reason: "w" }]]);
  });
  it("sorting only sorts; what isn't an answer is none", () => {
    expect(plan({ archive: [{ project: key("c") }], chats: [{ chats: [1], to: key("a") }] }, "chats")).toMatchObject({ archive: [], chats: [{ projectId: "a" }] });
    for (const t of ["", "no", "[1]", "{oops}"]) expect(planFrom(t, ask, "all", counts)).toBeNull();
    expect(planFrom('{"combine":"x","chats":[null,{"chats":5}],"groups":[{"members":3}]}', ask, "all", counts)).toEqual({ combine: [], archive: [], rename: [], chats: [], groups: [] });
  });
});

it("where a combined project leads: on and on, and the same on every PC when two went round in a circle", () => {
  const r = new Map([["a", { into: "b" }], ["b", { into: "c" }], ["x", { into: "y" }], ["y", { into: "x" }], ["z", { into: "y" }]]);
  expect(["a", "b", "c", "x", "y", "z", "q"].map((id) => leadsTo(id, r))).toEqual(["c", "c", "c", "x", "x", "x", "q"]);
});
