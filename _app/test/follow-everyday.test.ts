// "Keep your projects on every PC?" (Figma K1) and "Bring them here" (F1 to F3), with two pretend PCs
// over one pretend GitHub.
import { expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { Follow, type KnownProject } from "../src/main/follow";
import { bringMade, bringTranscript, isWaiting, waitingFolder } from "../src/main/follow/waiting";
import { pc, TOKEN } from "./helpers/follow-pcs";

function whole(name: string, other: string | null, projects: KnownProject[], o: Parameters<typeof pc>[1] = {}) {
  const p = pc(name, o);
  const said: string[] = [];
  const now = { settled: true, connected: true, listed: true, free: 500e9 };
  const make = () =>
    new Follow({
      dir: p.dir, store: p.store, gh: p.gh, projects: () => (now.listed ? projects : []), space: async () => now.free, setFolder: (id, f) => (projects.find((x) => x.id === id)!.folder = f), working: () => [],
      pc: () => name, otherPc: () => other, safe: () => true, keys: async () => {}, sharing: () => false, connected: () => now.connected, settled: () => now.settled, home: () => p.home, documents: () => path.join(p.home, "Documents"), shown: (f) => path.relative(p.home, f), changed: () => {}, tell: (t) => said.push(t), log: () => {},
    });
  return { ...p, projects, said, now, follow: make(), again: make };
}
type PC = ReturnType<typeof whole>;
const write = (f: string, s: string | Buffer) => (fs.mkdirSync(path.dirname(f), { recursive: true }), fs.writeFileSync(f, s));
const doc = (p: { home: string }, name: string) => path.join(p.home, "Documents", name);
const proj = (label: string): KnownProject => ({ id: `folder:${label.toLowerCase()}`, label, folder: null, place: ["Documents", label], repo: null });
const here = (p: PC, label: string, files: Record<string, string>) => {
  const x = p.projects.find((y) => y.label === label)!;
  x.folder = doc(p, label);
  for (const [f, s] of Object.entries(files)) write(path.join(x.folder, f), s);
};
const of = async (p: PC, label: string) => (await p.follow.view()).projects.find((x) => x.label === label)!;
const saved = (p: PC, label: string) => vi.waitFor(async () => expect((await of(p, label)).state).toBe("saved"), { timeout: 20_000 });
const T = 90_000;

it("asks once, with all counted; your yes keeps those, and new ones by themselves; the unticked one never", async () => {
  const a = whole("Home", "Laptop", [proj("Web"), proj("Brand"), proj("Later"), proj("Diary")]);
  here(a, "Web", { "index.html": "<p>\n", ".env": `KEY=${TOKEN}\n` });
  here(a, "Brand", { "logo.txt": "logo\n" });
  here(a, "Diary", { "day.txt": "one\n" });
  expect((await a.follow.view()).everyday).toEqual({ answer: null, offer: false });
  await a.follow.all();
  await vi.waitFor(async () => expect((await a.follow.view()).everyday.offer).toBe(true), { timeout: 20_000 });
  // Asking sent nothing.
  expect((await a.follow.view()).state).toBe("no-store");
  expect(await of(a, "Web")).toMatchObject({ state: "off", onlyHere: true, size: { files: 2, private: 1, huge: false } });
  expect(await a.follow.setEveryday(true, [{ id: "folder:web", choices: {} }, { id: "folder:brand", choices: {} }])).toEqual({ ok: true });
  expect((await a.follow.view()).everyday).toEqual({ answer: "yes", offer: false });
  await saved(a, "Web");
  expect(await of(a, "Web")).toMatchObject({ onlyHere: false });
  // A new one: nobody presses anything.
  here(a, "Later", { "plan.md": "later\n" });
  await a.follow.all();
  await saved(a, "Later");
  await a.follow.all();
  expect((await of(a, "Diary")).state).toBe("off");
  // One you stopped stays stopped.
  await a.follow.stopSaving("folder:brand");
  await a.follow.all();
  expect((await of(a, "Brand")).state).toBe("off");
  // Still so after a restart.
  a.follow = a.again();
  await a.follow.all();
  expect((await a.follow.view()).everyday).toEqual({ answer: "yes", offer: false });
  expect((await of(a, "Diary")).state).toBe("off");
}, T);

it("“Not now” isn't asked again, and nothing goes up; not before the setup is done or without GitHub either", async () => {
  const a = whole("Home", null, [proj("Web")]);
  here(a, "Web", { "index.html": "x\n" });
  for (const k of ["settled", "connected"] as const) {
    a.now[k] = false;
    await a.follow.all();
    expect((await a.follow.view()).everyday.offer).toBe(false);
    a.now[k] = true;
  }
  await a.follow.all();
  await vi.waitFor(async () => expect((await a.follow.view()).everyday.offer).toBe(true), { timeout: 20_000 });
  await a.follow.setEveryday(false, []);
  await a.follow.all();
  a.follow = a.again();
  await a.follow.all();
  expect((await a.follow.view()).everyday).toEqual({ answer: "no", offer: false });
  expect(await of(a, "Web")).toMatchObject({ state: "off" });
}, T);

it("very big ones, whole folders like Documents, and one only a private chat is in are never added by themselves", async () => {
  const a = whole("Home", "Laptop", [proj("Many"), { ...proj("Documents"), id: "folder:documents" }, { ...proj("Secret"), quiet: true }]);
  here(a, "Many", {});
  for (let i = 0; i < 20_001; i++) fs.writeFileSync(path.join((fs.mkdirSync(a.projects[0].folder!, { recursive: true }), a.projects[0].folder!), `${i}.txt`), "x");
  a.projects[1].folder = path.join(a.home, "Documents");
  here(a, "Secret", { "s.txt": "s\n" });
  await a.follow.setEveryday(true, []);
  a.follow = a.again();
  // (Unticked in the sheet stays so: here they come later.)
  fs.writeFileSync(path.join(a.dir, "everyday.json"), JSON.stringify({ answer: "yes" }));
  a.follow = a.again();
  await a.follow.all();
  await a.follow.all();
  for (const p of (await a.follow.view()).projects) expect(p.state).toBe("off");
  expect(await of(a, "Many")).toMatchObject({ size: { files: 20_001, huge: true } });
  expect((await of(a, "Documents")).cannot).toBeTruthy();
  expect(a.said.filter((s) => /very big/.test(s))).toHaveLength(1);
}, 180_000);

it("on your other PC they come by themselves; a different one of that name there is neither mixed nor touched", async () => {
  const a = whole("Home", "Laptop", [proj("Web"), proj("Notes")]);
  here(a, "Web", { "index.html": "home\n" });
  here(a, "Notes", { "a.md": "from home\n" });
  await a.follow.setEveryday(true, [{ id: "folder:web", choices: {} }, { id: "folder:notes", choices: {} }]);
  await saved(a, "Web");
  await saved(a, "Notes");
  const b = whole("Laptop", "Home", [proj("Web"), proj("Notes")]);
  here(b, "Notes", { "other.md": "another project\n", "a.md": "mine\n" });
  await b.follow.all();
  await vi.waitFor(async () => expect((await of(b, "Web")).state).toBe("saved"), { timeout: 30_000 });
  expect(fs.readFileSync(path.join(doc(b, "Web"), "index.html"), "utf8")).toBe("home\n");
  // It came by itself: no word about it over the message box.
  expect((await of(b, "Web")).files.came).toBeNull();
  await b.follow.sync("folder:notes");
  expect(fs.readFileSync(path.join(doc(b, "Notes"), "a.md"), "utf8")).toBe("mine\n");
  expect(fs.readdirSync(doc(b, "Notes")).sort()).toEqual(["a.md", "other.md"]);
  await a.follow.sync("folder:notes");
  expect(fs.readdirSync(doc(a, "Notes"))).toEqual(["a.md"]);
  // Its folder thrown away on the laptop: it isn't brought back over and over.
  b.projects[0].folder = null;
  fs.rmSync(doc(b, "Web"), { recursive: true });
  await b.follow.all();
  expect((await of(b, "Web")).state).toBe("away");
}, T);

it("“Bring them here”: the PC that has them sends them when it's on, private ones locked, also after a restart here", async () => {
  const a = whole("Home", "Laptop", [proj("Web")]);
  here(a, "Web", { "index.html": "home\n", ".env": `KEY=${TOKEN}\n` });
  const b = whole("Laptop", "Home", [proj("Web")]);
  expect(await of(b, "Web")).toMatchObject({ state: "only", files: { asked: false, pc: "Home" } });
  expect(await b.follow.askOther("folder:web")).toEqual({ ok: true });
  expect(await of(b, "Web")).toMatchObject({ state: "only", files: { asked: true, no: null, came: null } });
  // Pigeon closed and opened here meanwhile.
  b.follow = b.again();
  expect((await of(b, "Web")).files.asked).toBe(true);
  // Home comes on: nobody presses anything there, and its answer to K1 isn't changed by it.
  await a.follow.all();
  expect(a.said.join()).toMatch(/going to Laptop/);
  await saved(a, "Web");
  expect((await a.follow.view()).everyday.answer).toBeNull();
  await b.follow.refresh(true);
  await b.follow.all();
  await vi.waitFor(async () => expect((await of(b, "Web")).files).toMatchObject({ asked: false, came: 2, pc: "Home" }), { timeout: 30_000 });
  expect(fs.readFileSync(path.join(doc(b, "Web"), ".env"), "utf8")).toContain(TOKEN);
  b.follow.seen("folder:web");
  expect((await of(b, "Web")).files.came).toBeNull();
}, T);

it("a yes on your other PC sends nothing up from this one until you're asked here, also when its list comes late", async () => {
  const a = whole("Home", "Laptop", [proj("Web")]);
  here(a, "Web", { "index.html": "home\n" });
  await a.follow.setEveryday(true, [{ id: "folder:web", choices: {} }]);
  await saved(a, "Web");
  const b = whole("Laptop", "Home", [proj("Web"), proj("Diary")]);
  here(b, "Diary", { "day.txt": "mine\n" });
  b.now.listed = false;
  await b.follow.all();
  b.now.listed = true;
  await b.follow.all();
  await b.follow.all();
  await vi.waitFor(async () => expect((await b.follow.view()).everyday).toEqual({ answer: null, offer: true }), { timeout: 20_000 });
  expect((await of(b, "Diary")).state).toBe("off");
  await vi.waitFor(async () => expect((await of(b, "Web")).state).toBe("saved"), { timeout: 30_000 });
}, T);

it("what you saw and left unticked stays here, also one whose first shared chat comes later", async () => {
  const quiet = { ...proj("Diary"), quiet: true };
  const a = whole("Home", "Laptop", [proj("Web"), quiet]);
  here(a, "Web", { "index.html": "home\n" });
  here(a, "Diary", { "day.txt": "mine\n" });
  expect((await of(a, "Diary")).quiet).toBe(true);
  await a.follow.setEveryday(true, [{ id: "folder:web", choices: {} }], ["folder:diary"]);
  a.projects[1].quiet = false;
  await a.follow.all();
  expect(await of(a, "Diary")).toMatchObject({ state: "off", unticked: true });
}, T);

it("a different project of that name on another PC never says how big the saved one is", async () => {
  const a = whole("Home", "Laptop", [proj("Web")]);
  here(a, "Web", { "index.html": "home\n" });
  await a.follow.setEveryday(true, [{ id: "folder:web", choices: {} }]);
  await saved(a, "Web");
  await a.follow.all();
  const size = async () => ((await a.store.read("project")).get("folder:web")!.value as { bytes?: number; huge?: boolean });
  await vi.waitFor(async () => expect((await size()).bytes).toBeGreaterThan(0), { timeout: 20_000 });
  const was = await size();
  const b = whole("Laptop", "Home", [proj("Web")]);
  here(b, "Web", { "other.html": "another one\n" });
  for (let i = 0; i < 20_001; i++) fs.writeFileSync(path.join(b.projects[0].folder!, `${i}.txt`), "x");
  await b.follow.all();
  await vi.waitFor(async () => expect((await of(b, "Web")).state).toBe("stopped"), { timeout: 40_000 });
  await b.follow.all();
  expect(await size()).toEqual(was);
}, T);

it("a chat that came from GitHub too while its stand-in was in use: nothing of either is lost, and it settles", () => {
  const a = whole("Laptop", "Home", []);
  const root = path.join(a.dir, "waiting");
  const [from, to] = [path.join(a.dir, "p", "stand-in"), path.join(a.dir, "p", "real")];
  const m = (...ids: string[]) => ids.map((u) => JSON.stringify({ uuid: u })).join("\n") + "\n";
  const asides = () => (fs.existsSync(path.join(root, "aside")) ? fs.readdirSync(path.join(root, "aside")).length : 0);
  const both = (mine: string, theirs: string | null) => {
    write(path.join(from, "c.jsonl"), mine);
    write(path.join(from, "c", "subagents", "x.jsonl"), "agent\n");
    if (theirs !== null) write(path.join(to, "c.jsonl"), theirs);
    bringTranscript(root, "c", from, to);
    expect(fs.existsSync(from)).toBe(false);
    expect(fs.readFileSync(path.join(to, "c", "subagents", "x.jsonl"), "utf8")).toBe("agent\n");
    return fs.readFileSync(path.join(to, "c.jsonl"), "utf8");
  };
  expect(both(m("1"), null)).toBe(m("1"));
  expect(both(m("1", "2"), m("1"))).toBe(m("1", "2"));
  expect(both(m("1"), m("1", "2", "3"))).toBe(m("1", "2", "3"));
  expect(asides()).toBe(0);
  // Both went on: one stays, the other is kept beside.
  // (The one with the newest message, whatever the files' own times; titles and the like decide nothing.)
  const at = (u: string, t: string) => JSON.stringify({ uuid: u, timestamp: t }) + "\n";
  const newest = `{"type":"mode","mode":"a"}\n${at("1", "2026-01-01")}${at("4", "2026-01-03")}`;
  const older = `{"type":"mode","mode":"b"}\n${at("1", "2026-01-01")}${at("2", "2026-01-02")}`;
  expect(both(newest, older)).toBe(newest);
  expect(asides()).toBe(1);
  expect(both(older, newest)).toBe(newest);
  expect(asides()).toBe(2);
  expect(both(newest, `{"type":"mode","mode":"b"}\n${at("1", "2026-01-01")}`)).toBe(newest);
  expect(asides()).toBe(2);
});

it("files that come by themselves stop when the disk has no room for them, and come once it has", async () => {
  const a = whole("Home", "Laptop", [proj("Web"), proj("Brand")]);
  here(a, "Web", { "index.html": "home\n" });
  here(a, "Brand", { "logo.txt": "logo\n" });
  await a.follow.setEveryday(true, a.projects.map((p) => ({ id: p.id, choices: {} })));
  await saved(a, "Web");
  await saved(a, "Brand");
  const b = whole("Laptop", "Home", [proj("Web"), proj("Brand")]);
  let looks = 0;
  b.now.free = 11e9;
  Object.defineProperty(b.now, "free", { get: () => (looks++ ? 9e9 : 11e9), configurable: true });
  await b.follow.all();
  await vi.waitFor(() => expect(looks).toBe(2), { timeout: 30_000 });
  await new Promise((r) => setTimeout(r, 300));
  expect([await of(b, "Web"), await of(b, "Brand")].map((p) => p.state).filter((s) => s === "away")).toHaveLength(1);
  Object.defineProperty(b.now, "free", { value: 500e9 });
  await b.follow.all();
  await saved(b, "Web");
  await saved(b, "Brand");
}, T);

it("one you stopped saving isn't started again from another PC: you're told there", async () => {
  const a = whole("Home", "Laptop", [proj("Web")]);
  here(a, "Web", { "index.html": "home\n" });
  await a.follow.setEveryday(true, [{ id: "folder:web", choices: {} }]);
  await saved(a, "Web");
  await a.follow.stopSaving("folder:web");
  const b = whole("Laptop", "Home", [proj("Web")]);
  await b.follow.askOther("folder:web");
  await a.follow.refresh(true);
  await a.follow.all();
  expect((await of(a, "Web")).state).toBe("off");
  expect(a.said.join()).toMatch(/You stopped saving it/);
  await b.follow.refresh(true);
  expect((await of(b, "Web")).files).toMatchObject({ asked: true, no: "off" });
}, T);

it("your yes reaches the other PC, also when GitHub couldn't take it at first", async () => {
  const a = whole("Home", "Laptop", [proj("Web")]);
  here(a, "Web", { "index.html": "home\n" });
  const write = a.store.write.bind(a.store);
  let no = true;
  a.store.write = async (c) => (no && c[0].kind === "everyday" ? { ok: false, err: "GitHub couldn’t be reached." } : write(c));
  expect(await a.follow.setEveryday(true, [{ id: "folder:web", choices: {} }])).toEqual({ ok: true });
  await saved(a, "Web");
  expect((await a.store.read("everyday")).size).toBe(0);
  no = false;
  await a.follow.all();
  await vi.waitFor(async () => expect((await a.store.read("everyday")).get("answer")?.value).toEqual({ yes: true }), { timeout: 20_000 });
}, T);

it("Cancel: nothing is sent, and nothing comes", async () => {
  const a = whole("Home", "Laptop", [proj("Web")]);
  here(a, "Web", { "index.html": "home\n" });
  const b = whole("Laptop", "Home", [proj("Web")]);
  await b.follow.askOther("folder:web");
  expect(await b.follow.cancelAsk("folder:web")).toEqual({ ok: true });
  await a.follow.all();
  await b.follow.all();
  expect(await of(a, "Web")).toMatchObject({ state: "off" });
  expect(await of(b, "Web")).toMatchObject({ state: "only", files: { asked: false } });
}, T);

it("a folder with more than one project isn't sent, and both PCs say why", async () => {
  const x = { ...proj("Documents"), id: "folder:documents" };
  const a = whole("Home", "Laptop", [{ ...x }]);
  a.projects[0].folder = path.join(a.home, "Documents");
  write(path.join(a.home, "Documents", "a.txt"), "a");
  const b = whole("Laptop", "Home", [{ ...x }]);
  await b.follow.askOther(x.id);
  await a.follow.all();
  await a.follow.all();
  expect(a.said).toHaveLength(1);
  await b.follow.refresh(true);
  expect(await of(b, "Documents")).toMatchObject({ files: { asked: true, no: "wide", pc: "Home" } });
  await b.follow.cancelAsk(x.id);
  expect((await of(b, "Documents")).files).toMatchObject({ asked: false, no: null });
}, T);

it("what a chat made while waiting goes beside the project's own files, never over one", () => {
  const a = whole("Laptop", "Home", []);
  const root = path.join(a.dir, "waiting");
  const dir = waitingFolder(root, "folder:web", "Web");
  expect(path.basename(dir)).toBe("Web");
  expect(isWaiting(root, dir)).toBe(true);
  expect(isWaiting(root, path.join(a.dir, "waitingx", "Web"))).toBe(false);
  for (const bad of ["../up", "a/b", "CON", ""]) expect(isWaiting(root, waitingFolder(root, `folder:${bad}`, bad))).toBe(true);
  write(path.join(dir, "index.html"), "made\n");
  write(path.join(dir, "same.txt"), "same\n");
  write(path.join(dir, "docs", "new.md"), "new\n");
  write(path.join(dir, "taken", "x.md"), "x\n");
  write(path.join(dir, ".git", "HEAD"), "ref\n");
  write(path.join(dir, "node_modules", "x", "index.js"), "1\n");
  const real = doc(a, "Web");
  write(path.join(real, "index.html"), "real\n");
  write(path.join(real, "same.txt"), "same\n");
  write(path.join(real, "taken"), "a file\n");
  expect(bringMade(root, "folder:web", real)).toBe(3);
  expect(fs.readdirSync(real).filter((f) => /\.pigeon-|node_modules/.test(f))).toEqual([]);
  expect(fs.readFileSync(path.join(real, "index.html"), "utf8")).toBe("real\n");
  expect(fs.readFileSync(path.join(real, "index (made while waiting).html"), "utf8")).toBe("made\n");
  expect(fs.readFileSync(path.join(real, "docs", "new.md"), "utf8")).toBe("new\n");
  expect(fs.readFileSync(path.join(real, "taken"), "utf8")).toBe("a file\n");
  expect(fs.existsSync(path.join(real, ".git"))).toBe(false);
  expect(bringMade(root, "folder:web", real)).toBe(0);
});
