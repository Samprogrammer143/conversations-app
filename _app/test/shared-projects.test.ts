// Projects that are the same on every PC: the records, what is asked of the engine, and what waits
// on this PC until it can go.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EditsOverlay } from "../src/main/edits-overlay";
import { openDb } from "../src/main/index/db";
import { Indexer } from "../src/main/index/indexer";
import { NO_PROJECT } from "../src/main/projects";
import { SharedProjects, cleanRepo, factsOf, idsToShare, moveInOrder, placeOf, projectsHere, recordsOf, type ProjectOp } from "../src/main/shared-projects";
import { projectRecordId } from "../src/main/sync/repo-read";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "shared-projects-")));
const home = path.join(root, "home");
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
const CHAT = "aaaaaaaa-0000-4000-8000-000000000001";
const ME = "11111111-0000-4000-8000-000000000001";
const WEB = "github.com/me/web";
const rec = projectRecordId(WEB);

let n = 0;
/** One PC: its index over a repository of its own, and an engine that writes each op in the log. */
function pc(over: { version?: number; team?: boolean; run?: (ops: ProjectOp[]) => { ok: boolean; code?: string; err?: string } } = {}) {
  const dir = path.join(root, `pc${++n}`);
  const repoDir = path.join(dir, "repo");
  fs.mkdirSync(path.join(repoDir, "_state"), { recursive: true });
  const db = openDb(path.join(dir, "index.db"));
  const ix = new Indexer(db, { projectsDir: path.join(dir, "claude"), repoDir, home, thisMachine: "PC" });
  ix.scan();
  // (`projects` and `chats`: what the others in the workspace can see.)
  const s = { version: over.version ?? 6, asked: [] as ProjectOp[][], clock: 0, team: over.team ?? false, known: true, projects: new Set<string>(), chats: new Set<string>() };
  const teamFile = path.join(repoDir, "_shared", "team.json");
  fs.mkdirSync(path.dirname(teamFile), { recursive: true });
  const file = path.join(dir, "project-edits.json");
  const overlay = new EditsOverlay();
  const make = () =>
    new SharedProjects({
      file,
      overlay,
      db: () => db,
      team: () => {
        if (fs.existsSync(teamFile) !== s.team) {
          if (s.team) fs.writeFileSync(teamFile, '{"team":true}');
          else fs.rmSync(teamFile);
          ix.scan();
        }
        return s.team ? { on: true, active: false, me: ME, people: new Map(), owners: new Map() } : undefined;
      },
      open: () => (s.known ? s : null),
      engineVersion: async () => s.version,
      run: async (f) => {
        const ops = JSON.parse(fs.readFileSync(f, "utf8")) as ProjectOp[];
        s.asked.push(ops);
        const r = over.run?.(ops) ?? { ok: true };
        if (r.ok) fs.appendFileSync(path.join(repoDir, "_state", "pc.jsonl"), ops.map((o) => JSON.stringify({ hlc: `${String(o.fill ? 0 : ++s.clock).padStart(15, "0")}-0000-pc`, pc: "PC", at: "2026-12-20T10:00:00.000Z", ...(s.team ? { person: ME } : {}), session: o.session, field: o.field, value: o.value })).join("\n") + "\n");
        return r;
      },
      changed: () => {},
      saved: () => void ix.scan(),
      log: () => {},
    });
  return { s, file, overlay, make, shared: make(), close: () => db.close() };
}

it("a team is told only of projects with a chat it can see", () => {
  const listed = [{ id: WEB, count: 2 }, { id: "folder:only-private", count: 0 }, { id: "folder:elsewhere", count: 3, away: true }];
  expect(idsToShare({ added: ["folder:divorce-papers"], named: [] }, listed, true)).toEqual([WEB]);
  expect(idsToShare({ added: ["folder:divorce-papers", WEB], named: [] }, listed, false)).toEqual(["folder:divorce-papers", WEB, "folder:only-private"]);
});
it("the first order is the one the sidebar had: added ones with no chats, then the busiest", () => {
  const side = [{ id: "folder:busy", count: 500 }, { id: WEB, count: 9 }, { id: "folder:rare", count: 1 }];
  expect(idsToShare({ added: ["folder:new", "folder:rare", "folder:newer"], named: [WEB, "folder:named-once"] }, side, false)).toEqual(["folder:new", "folder:newer", "folder:busy", WEB, "folder:rare", "folder:named-once"]);
  // (One with only private chats isn't told of, and doesn't upset it.)
  expect(idsToShare({ added: [], named: [] }, [{ id: "folder:rare", count: 1 }, { id: WEB, count: 9 }], true, side)).toEqual([WEB, "folder:rare"]);
});

describe("in a team, where others can read it", () => {
  const SECRET = "folder:divorce-papers";
  const said = (a: ReturnType<typeof pc>) => a.s.asked.flat();
  const leaked = (a: ReturnType<typeof pc>) => /divorce/i.test(JSON.stringify(a.s.asked));
  /** Every way a project without a chat the others can see is changed. */
  const ways: Record<string, (s: SharedProjects) => void> = {
    "a name": (s) => s.saveProject(SECRET, { name: "Divorce", shown: true }),
    "a group": (s) => s.saveProject(SECRET, { group: "Divorce", shown: true }),
    "a move": (s) => s.saveProject(SECRET, { order: 3, shown: true }),
    "a new one, with its folder": (s) => s.saveProject(SECRET, { shown: true, order: -1, place: ["Divorce papers"], name: null }),
    "taken off the list": (s) => s.saveProject(SECRET, { shown: false, name: null, group: null }),
    "written down by itself": (s) => s.fill([{ id: SECRET, shown: true, name: "Divorce" }]),
    "a chat put there that hasn't gone up": (s) => s.putChats([{ chatId: CHAT, to: SECRET }]),
  };
  for (const [what, change] of Object.entries(ways))
    it(`nothing is said of it: ${what}`, async () => {
      const a = pc({ team: true });
      change(a.shared);
      const here = JSON.stringify([a.shared.records().get(SECRET), a.shared.chosen(CHAT)]);
      await a.shared.flush();
      expect(said(a)).toEqual([]);
      // It shows here all the same, also after a restart.
      a.shared.stop();
      a.overlay.pending.clear();
      const again = a.make();
      expect(JSON.stringify([again.records().get(SECRET), again.chosen(CHAT)])).toBe(here);
      expect(again.pending).toBeGreaterThan(0);
      // The first chat there that the others can see: up it goes, once.
      a.s.projects.add(SECRET);
      await again.flush();
      expect(leaked(a)).toBe(true);
      expect(again.pending).toBe(0);
      again.stop();
      a.close();
    });

  it("those with a shared chat go at once, and what waits doesn't hold them up or keep trying", async () => {
    const a = pc({ team: true });
    a.s.projects.add(WEB);
    a.shared.fill([{ id: WEB, shown: true }, { id: SECRET, shown: true }]);
    a.shared.saveProject(WEB, { order: 9 });
    await a.shared.flush();
    expect(leaked(a)).toBe(false);
    expect(a.shared.records().get(WEB)?.order).toBe(9);
    expect(a.s.asked).toHaveLength(1);
    // A look when nothing changed asks nothing; when a chat was shared, it goes by itself.
    a.shared.look();
    await new Promise((r) => setTimeout(r, 120));
    expect(a.s.asked).toHaveLength(1);
    a.s.projects.add(SECRET);
    a.shared.look();
    await vi.waitFor(() => expect(leaked(a)).toBe(true));
    a.shared.stop();
    a.close();
  });

  it("a private chat's project is the engine's to keep; one that has gone up goes with its project", async () => {
    const a = pc({ team: true });
    a.s.chats.add(CHAT);
    a.shared.putChats([{ chatId: CHAT, to: SECRET }]);
    a.shared.fill([{ id: SECRET, shown: true }]);
    await a.shared.flush();
    expect(said(a).map((o) => o.field)).toEqual(["project"]);
    a.shared.stop();
    a.close();
  });

  it("changes from before the workspace was a team's, or this PC had one, are kept back too", async () => {
    const a = pc({ version: 0 });
    a.shared.fill([{ id: SECRET, shown: true }]);
    a.shared.saveProject(WEB, { name: "Website" });
    await a.shared.flush();
    a.shared.stop();
    a.overlay.pending.clear();
    Object.assign(a.s, { version: 6, team: true, projects: new Set([WEB]) });
    const b = a.make();
    await b.flush();
    expect(leaked(a)).toBe(false);
    expect(said(a).some((o) => o.value === "Website")).toBe(true);
    // Not a team's any more: it's all yours again.
    a.s.team = false;
    await b.flush();
    expect(leaked(a)).toBe(true);
    b.stop();
    a.close();
  });

  it("the engine is told what is only for a workspace of your own, should it know better", async () => {
    const a = pc({ run: (ops) => (ops.some((o) => (o as { solo?: boolean }).solo) ? { ok: false, code: "team-now" } : { ok: true }) });
    a.s.projects.add(WEB);
    a.shared.saveProject(SECRET, { name: "Divorce" });
    a.shared.saveProject(WEB, { name: "Website" });
    await a.shared.flush();
    expect(a.shared.pending).toBe(4);
    a.s.team = true;
    await a.shared.flush();
    expect(a.s.asked.at(-1)!.map((o) => o.value)).toEqual([WEB, "Website"]);
    a.shared.stop();
    a.close();
  });

  it("while the index isn't ready nothing goes", async () => {
    const a = pc({ team: true });
    a.s.known = false;
    a.shared.saveProject(WEB, { name: "Website" });
    await a.shared.flush();
    expect(said(a)).toEqual([]);
    a.shared.stop();
    a.close();
  });

  it("of one that went up before, only what says nothing new does without a shared chat", async () => {
    const a = pc({ team: true });
    a.s.projects.add(WEB);
    a.shared.saveProject(WEB, { name: "Website", shown: true });
    await a.shared.flush();
    a.s.projects.clear();
    a.shared.saveProject(WEB, { name: "Divorce", order: 4 });
    await a.shared.flush();
    expect(a.s.asked.at(-1)!.map((o) => o.field)).toEqual(["projOrder"]);
    a.shared.saveProject(WEB, { shown: false, name: null });
    await a.shared.flush();
    expect(leaked(a)).toBe(false);
    expect(a.shared.pending).toBe(0);
    a.shared.stop();
    a.close();
  });
});

describe("what is said of a project", () => {
  beforeEach(() => void vi.useRealTimers());
  it("shows at once, goes to the engine once, and stays after the index has read it back", async () => {
    const a = pc();
    a.shared.saveProject(WEB, { name: "Website", group: "Work", order: 2, shown: true });
    expect(a.shared.records().get(WEB)).toMatchObject({ name: "Website", group: "Work", order: 2 });
    expect(a.s.asked).toEqual([]);
    await a.shared.flush();
    expect(a.s.asked).toHaveLength(1);
    expect(a.s.asked[0].map((o) => o.field)).toEqual(["projId", "projName", "projGroup", "projOrder", "projShown"]);
    expect(a.shared.pending).toBe(0);
    a.overlay.pending.clear();
    expect(a.shared.records().get(WEB)).toMatchObject({ id: WEB, name: "Website", group: "Work", order: 2, shown: true });
    // Only what changes is said: the rest stays what another PC made it.
    a.shared.saveProject(WEB, { name: "Website", group: "Personal" });
    await a.shared.flush();
    expect(a.s.asked[1].map((o) => [o.field, o.value])).toEqual([["projGroup", "Personal"]]);
    a.shared.stop();
    a.close();
  });
  it("waits on this PC while the engine doesn't know projects, also through a restart", async () => {
    const a = pc({ version: 5 });
    a.shared.saveProject(WEB, { name: "Website" });
    a.shared.putChats([{ chatId: CHAT, to: WEB }]);
    await a.shared.flush();
    expect(a.s.asked).toEqual([]);
    a.shared.stop();
    a.overlay.pending.clear();
    const again = a.make();
    expect(again.records().get(WEB)?.name).toBe("Website");
    expect(again.chosen(CHAT)).toBe(WEB);
    a.s.version = 6;
    await again.flush();
    expect(a.s.asked).toHaveLength(1);
    expect(again.pending).toBe(0);
    again.stop();
    a.close();
  });
  it("keeps everything when the engine can't now, and drops only what it never will take", async () => {
    let up = false;
    const a = pc({ run: (ops) => (!up ? { ok: false, err: "busy" } : ops.some((o) => o.field === "projGroup") ? { ok: false, code: "invalid" } : { ok: true }) });
    a.shared.saveProject(WEB, { name: "Website", group: "bad", order: 1 });
    await a.shared.flush();
    expect(a.shared.pending).toBe(4);
    up = true;
    await a.shared.flush();
    expect(a.shared.pending).toBe(0);
    expect(a.shared.records().get(WEB)).toMatchObject({ name: "Website", group: null, order: 1 });
    a.shared.stop();
    a.close();
  });
  it("a change made while the last one is on its way isn't lost with it", async () => {
    const a = pc();
    a.shared.saveProject(WEB, { name: "One" });
    const going = a.shared.flush();
    a.shared.saveProject(WEB, { name: "Two" });
    await going;
    await a.shared.flush();
    a.overlay.pending.clear();
    expect(a.shared.records().get(WEB)?.name).toBe("Two");
    a.shared.stop();
    a.close();
  });
  it("moving a PC's own list over adds what isn't there and never replaces", async () => {
    const a = pc();
    a.shared.saveProject(WEB, { name: "From the other PC", order: 0 });
    await a.shared.flush();
    a.shared.fill([{ id: WEB, name: "Mine", shown: true }, { id: "folder:b", name: "B", shown: true }]);
    await a.shared.flush();
    expect(a.shared.records().get(WEB)).toMatchObject({ name: "From the other PC", order: 0 });
    expect(a.shared.records().get("folder:b")).toMatchObject({ name: "B", order: 1 });
    expect(a.s.asked[1].every((o) => o.fill)).toBe(true);
    const before = a.s.asked.length;
    a.shared.fill([{ id: WEB, name: "Mine", shown: true }, { id: "folder:b", name: "B", shown: true }]);
    await a.shared.flush();
    expect(a.s.asked.length).toBe(before);
    a.shared.stop();
    a.close();
  });
  it("a chat's project: one, none, and worked out again", async () => {
    const a = pc();
    expect(a.shared.chosen(CHAT)).toBeNull();
    for (const to of [WEB, NO_PROJECT, ""]) {
      a.shared.putChats([{ chatId: CHAT, to }]);
      expect(a.shared.chosen(CHAT)).toBe(to);
      await a.shared.flush();
      a.overlay.pending.clear();
      expect(a.shared.chosen(CHAT)).toBe(to);
    }
    // (The engine's own word for "in none".)
    expect(a.s.asked.map((o) => o[0].value)).toEqual([WEB, null, ""]);
    a.shared.stop();
    a.close();
  });
  it("a record that isn't the one its project makes is left out", () => {
    const { records } = recordsOf(new Map([[projectRecordId("folder:other"), { projId: WEB, projName: "Taken over" }]]), new Map([[rec, { projId: WEB, projName: "Right" }]]));
    expect([...records.values()].map((r) => r.name)).toEqual(["Right"]);
  });
});

describe("the order", () => {
  const list = [{ id: "a", order: 1 }, { id: "b", order: 5 }, { id: "c", order: 9 }];
  it("one up or down changes places with its neighbour, and nothing else moves", () => {
    expect([...moveInOrder(list, "c", -1)]).toEqual([["c", 5], ["b", 9]]);
    expect([...moveInOrder(list, "a", 1)]).toEqual([["b", 1], ["a", 5]]);
    expect(moveInOrder(list, "a", -1).size + moveInOrder(list, "c", 1).size + moveInOrder(list, "x", 1).size).toBe(0);
  });
  it("works where two have the same place or none", () => {
    const l = [{ id: "a", order: 1 }, { id: "b", order: 1 }, { id: "c", order: null }];
    const to = moveInOrder(l, "c", -1, 7);
    const after = l.map((x) => ({ id: x.id, order: to.get(x.id) ?? x.order! })).sort((x, y) => x.order - y.order);
    expect(after.map((x) => x.id)).toEqual(["a", "c", "b"]);
  });
});

describe("what another PC can use", () => {
  it("never fills a project name from another folder that a chat later visited", () => {
    const folder = path.join(home, "Studio");
    fs.mkdirSync(folder, { recursive: true });
    const id = "folder:drafts";
    const input = { ids: [id], labels: { [id]: "Studio" }, folders: { [id]: folder }, servers: {}, home, generic: () => false };
    expect(projectsHere({ ...input, names: {} })[0]).toMatchObject({ name: null, place: null });
    expect(projectsHere({ ...input, names: { [id]: "My sketches" } })[0].name).toBe("My sketches");
  });
  it("a place under your own folder, never a path of this PC", () => {
    expect(placeOf(path.join(home, "Documents", "web"), home)).toEqual(["Documents", "web"]);
    expect(placeOf(path.join(root, "elsewhere"), home)).toBeNull();
    expect(placeOf(home, home)).toBeNull();
  });
  it("an address without the sign-in in it", () => {
    expect(cleanRepo("https://me:ghp_secret@github.com/me/web.git")).toBe("https://github.com/me/web.git");
    expect(cleanRepo("https://token@github.com/me/web.git?x=1")).toBe("https://github.com/me/web.git");
    expect(cleanRepo("git@github.com:me/web.git")).toBe("git@github.com:me/web.git");
    for (const bad of ["", "C:\\repos\\web.git", "file:///c/web.git", "../web"]) expect(cleanRepo(bad), bad).toBeNull();
  });
  it("is only said of a folder that is that project's", () => {
    const web = path.join(home, "Documents", "web");
    fs.mkdirSync(path.join(web, ".git"), { recursive: true });
    fs.writeFileSync(path.join(web, ".git", "config"), '[remote "origin"]\n\turl = https://me:pw@github.com/me/web.git\n');
    const no = () => false;
    expect(factsOf(WEB, web, home, no)).toEqual({ place: ["Documents", "web"], repo: "https://github.com/me/web.git" });
    expect(factsOf("folder:web", web, home, no)).toEqual({ place: null, repo: null });
    expect(factsOf(WEB, path.join(home, "gone"), home, no)).toEqual({ place: null, repo: null });
    const out = path.join(root, "drive", "Yacht Contract");
    fs.mkdirSync(out, { recursive: true });
    const here = projectsHere({ ids: [WEB, "folder:yacht-contract", NO_PROJECT, "folder:srv"], names: { [WEB]: "Site" }, labels: { "folder:yacht-contract": "Yacht Contract" }, folders: { [WEB]: web, "folder:yacht-contract": out }, servers: { "folder:srv": {} }, home, generic: no });
    expect(here).toEqual([
      { id: WEB, shown: true, place: ["Documents", "web"], repo: "https://github.com/me/web.git", name: "Site" },
      // (No place another PC could show it by: its name goes along.)
      { id: "folder:yacht-contract", shown: true, place: null, repo: null, name: "Yacht Contract" },
    ]);
  });
});
