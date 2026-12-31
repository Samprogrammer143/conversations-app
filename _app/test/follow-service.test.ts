import { expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { Follow, followLocation, type KnownProject } from "../src/main/follow";
import { Project } from "../src/main/follow/project";
import { hub, pc, root, TOKEN } from "./helpers/follow-pcs";

/** A whole PC: its projects, and the service over them. */
function whole(name: string, projects: KnownProject[], o: Parameters<typeof pc>[1] & { sharing?: boolean } = {}) {
  const p = pc(name, o);
  const said: string[] = [];
  const working: string[] = [];
  const make = () =>
    new Follow({
      dir: p.dir, store: p.store, gh: p.gh, projects: () => projects, setFolder: (id, f) => (projects.find((x) => x.id === id)!.folder = f), working: () => working,
      pc: () => name, otherPc: () => null, safe: () => true, keys: async () => {}, sharing: () => !!o.sharing, connected: () => true, settled: () => true, home: () => p.home, documents: () => path.join(p.home, "Documents"), shown: (f) => path.relative(p.home, f), changed: () => {}, tell: (t) => said.push(t), log: () => {},
    });
  return { ...p, projects, said, working, follow: make(), again: make };
}
const write = (f: string, s: string) => (fs.mkdirSync(path.dirname(f), { recursive: true }), fs.writeFileSync(f, s));
const at = (dir: string) => path.join(dir, "Documents", "Garden plans");
const G = "folder:garden plans";

it("an imported chat can show a local folder without offering it to transfers or asking another PC", async () => {
  const a = whole("Imported", []);
  const folder = at(a.home);
  const file = path.join(folder, "beds.md");
  expect(followLocation(folder, true)).toEqual({ folder: null });
  write(file, "local");
  expect(followLocation(file, true)).toEqual({ folder: null });
  expect(followLocation(folder, false)).toEqual({ folder });
  a.projects.push({ id: G, label: "Garden plans", ...followLocation(folder, true), quiet: true, repo: null, place: null });
  const make = vi.spyOn(a.store, "make");
  expect(await a.follow.askOther(G)).toEqual({ ok: true });
  expect(make).not.toHaveBeenCalled();
  expect(a.follow.bringList()).toMatchObject([{ from: "here", to: null }]);
  expect((await a.follow.view()).projects[0]).toMatchObject({ hasChatFolder: true, folder: null });
  expect(await a.follow.look(G)).toHaveProperty("err");
  expect(await a.follow.whenHere(G)).toBeNull();
});

it("adds a project, and brings it to another PC in the same place", async () => {
  const a = whole("Home", [{ id: G, label: "Garden plans", folder: null, place: ["Documents", "Garden plans"], repo: null }]);
  a.projects[0].folder = at(a.home);
  write(path.join(at(a.home), "beds.md"), "two beds\n");
  write(path.join(at(a.home), ".env"), `KEY=${TOKEN}\n`);
  await a.follow.count();
  expect((await a.follow.view()).projects[0]).toMatchObject({ state: "off", size: { files: 2, private: 1 } });
  const look = await a.follow.look(G);
  expect(look).toMatchObject({ counts: { ordinary: 1, private: 1, big: 0, out: 0 } });
  // Nothing went anywhere by looking.
  expect((await a.follow.view()).state).toBe("no-store");
  expect(await a.follow.add([{ id: G, choices: {} }])).toEqual({ ok: true });
  await a.follow.sync(G);
  await vi.waitFor(async () => expect((await a.follow.view()).projects[0]).toMatchObject({ state: "saved", why: null }), { timeout: 20_000 });

  const b = whole("Laptop", [{ id: G, label: "Garden plans", folder: null, place: ["Documents", "Garden plans"], repo: null }]);
  await b.follow.view();
  expect(b.follow.bringList()).toMatchObject([{ from: "saved", shown: path.join("Documents", "Garden plans") }]);
  // Something else has the name there: beside it, and that one isn't touched.
  write(path.join(at(b.home), "mine.txt"), "another garden");
  expect(b.follow.bring([G])).toEqual({ ok: true });
  expect(await b.follow.whenHere(G)).toEqual({ folder: `${at(b.home)} 2` });
  expect(fs.readFileSync(path.join(`${at(b.home)} 2`, "beds.md"), "utf8")).toBe("two beds\n");
  expect(fs.readFileSync(path.join(`${at(b.home)} 2`, ".env"), "utf8")).toContain(TOKEN);
  expect(fs.readdirSync(at(b.home))).toEqual(["mine.txt"]);
}, 60_000);

it("never makes one of two projects that only share a name", async () => {
  const a = whole("Home", [{ id: G, label: "Garden plans", folder: null, place: null, repo: null }]);
  a.projects[0].folder = at(a.home);
  write(path.join(at(a.home), "beds.md"), "two beds\n");
  await a.follow.add([{ id: G, choices: {} }]);
  await a.follow.sync(G);
  const b = whole("Laptop", [{ id: G, label: "Garden plans", folder: null, place: null, repo: null }]);
  b.projects[0].folder = at(b.home);
  write(path.join(at(b.home), "novel.md"), "chapter one\n");
  // A record from the other PC isn't a yes for this folder either.
  await b.follow.all();
  await b.follow.sync(G);
  expect(fs.readdirSync(at(b.home))).toEqual(["novel.md"]);
  expect((await b.follow.add([{ id: G, choices: {} }])).err).toMatch(/Another project called Garden plans/);
}, 60_000);

it("carries on with a download after a restart, and holds a message until then", async () => {
  const src = path.join(root, `repo-${Date.now()}`);
  write(path.join(src, "web.js"), "1\n");
  const g = (...x: string[]) => execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@b.c", ...x], { cwd: src });
  g("init", "-q", "-b", "main"), g("add", "."), g("commit", "-qm", "one");
  const id = "local/web";
  const b = whole("Laptop", [{ id, label: "web", folder: null, place: ["Documents", "Work", "web"], repo: src }]);
  fs.mkdirSync(b.dir, { recursive: true });
  fs.writeFileSync(path.join(b.dir, "bringing.json"), JSON.stringify({ [id]: { to: path.join(b.home, "Documents", "Work", "web"), from: "git" } }));
  const f = b.again();
  expect((await f.view()).projects[0].state).toBe("coming");
  // The list of projects comes a moment after the start: that isn't "gone".
  const mine = b.projects.splice(0);
  f.start();
  await new Promise((r) => setTimeout(r, 300));
  b.projects.push(...mine);
  expect(await f.whenHere(id)).toEqual({ folder: path.join(b.home, "Documents", "Work", "web") });
  expect(fs.existsSync(path.join(b.projects[0].folder!, "web.js"))).toBe(true);
  f.stop();
}, 60_000);

it("a project's key files go with the rest of the setup only when that's on, and other PCs hear of work not on GitHub yet", async () => {
  const repo = (home: string) => {
    const dir = path.join(home, "web");
    write(path.join(dir, "web.js"), "1\n");
    write(path.join(dir, ".gitignore"), ".env\n");
    const g = (...x: string[]) => execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@b.c", ...x], { cwd: dir });
    g("init", "-q", "-b", "main"), g("add", "."), g("commit", "-qm", "one");
    return dir;
  };
  const known = (): KnownProject => ({ id: "github.com/alex/web", label: "web", folder: null, place: null, repo: "https://github.com/alex/web" });
  const a = whole("Home", [known()]);
  a.projects[0].folder = repo(a.home);
  write(path.join(a.home, "web", ".env"), `KEY=${TOKEN}\n`);
  await a.store.make();
  await a.follow.all();
  await a.follow.sync(known().id);
  expect((await a.store.read("project")).size).toBe(0);
  const b = whole("Home", [a.projects[0]], { sharing: true });
  Object.assign(b, { store: a.store });
  const on = new Follow({ ...(a.follow as unknown as { h: ConstructorParameters<typeof Follow>[0] }).h, sharing: () => true });
  a.projects[0].quiet = true;
  await on.all();
  await on.sync(known().id);
  expect((await a.store.read("project")).size).toBe(0);
  expect((await a.store.read(`files:${known().id}`)).size).toBe(0);
  a.projects[0].quiet = false;
  await on.all();
  await on.sync(known().id);
  expect([...(await a.store.read("project")).values()][0].value).toMatchObject({ mode: "own", repo: null });
  expect([...(await a.store.read(`files:${known().id}`)).keys()]).toEqual([".env"]);
  const c = whole("Laptop", [known()]);
  expect((await c.follow.view()).projects[0]).toMatchObject({ state: "away", unsaved: { pc: "Home", ahead: 1 } });
  expect(hub).toBeTruthy();
}, 60_000);

it("puts back what was removed, and keeps what was there", async () => {
  const a = whole("Home", [{ id: G, label: "Garden plans", folder: null, place: null, repo: null }]);
  a.projects[0].folder = at(a.home);
  const f = path.join(at(a.home), "beds.md");
  write(f, "old\n");
  await a.follow.add([{ id: G, choices: {} }]);
  const { hashOf } = await import("../src/main/follow/classify");
  const kept = await a.follow.kept.copy(G, f, "beds.md", "changed", false, hashOf(Buffer.from("old\n")));
  write(f, "new\n");
  expect(await a.follow.putBack(kept)).toEqual({ ok: true });
  expect(fs.readFileSync(f, "utf8")).toBe("old\n");
  expect(a.follow.keptOf(G)).toHaveLength(2);
}, 60_000);

it("“I already have it”: your own copy is used, brought up to date, and a wrong folder isn't", async () => {
  const place = ["Documents", "Garden plans"];
  const a = whole("Home", [{ id: G, label: "Garden plans", folder: null, place, repo: null }]);
  a.projects[0].folder = at(a.home);
  write(path.join(at(a.home), "beds.md"), "two beds\n");
  write(path.join(at(a.home), "seeds.md"), "peas\n");
  await a.follow.add([{ id: G, choices: {} }]);
  await a.follow.sync(G);
  const b = whole("Laptop", [{ id: G, label: "Garden plans", folder: null, place, repo: null }]);
  await b.follow.view();
  const own = path.join(b.home, "Old", "Garden plans");
  write(path.join(own, "beds.md"), "two beds\n");
  write(path.join(own, "mine.md"), "only here\n");
  await b.follow.place(G, own);
  await b.follow.bring([G]);
  await b.follow.whenHere(G);
  await b.follow.sync(G);
  // It has a file the project never had: you say it's the same one before anything is joined.
  await vi.waitFor(async () => expect((await b.follow.view()).projects[0]).toMatchObject({ state: "stopped", ask: "same" }), { timeout: 20_000 });
  expect(await b.follow.confirm(G, "same")).toEqual({ ok: true });
  const now = b.projects[0].folder!;
  expect(fs.readFileSync(path.join(now, "beds.md"), "utf8")).toBe("two beds\n");
  expect(fs.readFileSync(path.join(now, "seeds.md"), "utf8")).toBe("peas\n");
  // Whatever was only in the old copy is still there.
  expect(fs.readFileSync(path.join(own, "mine.md"), "utf8")).toBe("only here\n");
  expect(await b.follow.ready(G)).toBeNull();
}, 60_000);

it("half a project isn't here yet: a message waits, and the next try brings the rest", async () => {
  const place = ["Documents", "Garden plans"];
  const a = whole("Home", [{ id: G, label: "Garden plans", folder: null, place, repo: null }]);
  a.projects[0].folder = at(a.home);
  for (let i = 0; i < 5; i++) write(path.join(at(a.home), `f${i}.md`), `${i}\n`);
  await a.follow.add([{ id: G, choices: {} }]);
  await a.follow.sync(G);
  const b = whole("Laptop", [{ id: G, label: "Garden plans", folder: null, place, repo: null }]);
  await b.follow.view();
  const put = (Project.prototype as unknown as { put: (...x: unknown[]) => Promise<boolean> }).put;
  let left = 2;
  (Project.prototype as unknown as { put: unknown }).put = function (this: unknown, ...x: unknown[]) {
    if (!left--) throw new Error("power cut");
    return put.apply(this, x);
  };
  try {
    b.follow.bring([G]);
    expect(await b.follow.ready(G)).toMatchObject({ err: expect.any(String) });
  } finally {
    (Project.prototype as unknown as { put: unknown }).put = put;
  }
  expect(b.projects[0].folder).toBeNull();
  b.follow.bring([G]);
  expect(await b.follow.ready(G)).toBeNull();
  expect(fs.readdirSync(b.projects[0].folder!).length).toBe(5);
}, 60_000);

it("a very big file that was just written to is looked at again in a few minutes, not at the next round", async () => {
  const a = whole("Home", [{ id: G, label: "Garden plans", folder: null, place: null, repo: null }]);
  a.projects[0].folder = at(a.home);
  write(path.join(at(a.home), "beds.md"), "two beds\n");
  const film = path.join(at(a.home), "film.mp4");
  fs.closeSync(fs.openSync(film, "w"));
  fs.truncateSync(film, 51 * 1024 * 1024);
  await a.follow.add([{ id: G, choices: {} }]);
  const again = vi.spyOn(a.follow, "nudge");
  await a.follow.sync(G);
  expect((await a.follow.view()).projects[0].held).toMatchObject([{ path: "film.mp4" }]);
  expect(again.mock.calls.some(([id, ms]) => id === G && ms! > 2 * 60_000 && ms! < 5 * 60_000)).toBe(true);
  a.follow.stop();
}, 60_000);
