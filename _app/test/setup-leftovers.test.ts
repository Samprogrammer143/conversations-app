// What's already on a PC that joins: projects and items (src/main/setup). Real git, real folders.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { bringProject, clearCutOff, freeName, lookAt } from "../src/main/setup/leftover-projects";
import { Changes, decide, fingerprint, joinLines, nextShared, programsIn, readItem, safeName, type ItemFiles } from "../src/main/setup/leftover-items";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "leftovers-test-")));
afterAll(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
const g = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const put = (f: string, s: string) => (fs.mkdirSync(path.dirname(f), { recursive: true }), fs.writeFileSync(f, s));
const get = (f: string) => fs.readFileSync(f, "utf8");
let n = 0;
let at = "";
let hub = "";
let src = "";
const commit = (dir: string, file: string, body: string) => (put(path.join(dir, file), body), g(dir, "add", "-A"), g(dir, "commit", "-qm", file));
beforeEach(() => {
  at = path.join(root, String(++n));
  fs.mkdirSync(at, { recursive: true });
});
const repositories = () => {
  hub = path.join(at, "hub.git");
  src = path.join(at, "src");
  fs.mkdirSync(hub, { recursive: true });
  g(hub, "init", "-q", "--bare", "--initial-branch=main");
  g(at, "clone", "-q", hub, src);
  g(src, "checkout", "-q", "-B", "main");
  commit(src, "a.txt", "one\n");
  g(src, "push", "-q", "-u", "origin", "main");
};
const docs = () => path.join(at, "Documents");
const place = () => path.join(docs(), "web");
const clone = () => (fs.mkdirSync(docs(), { recursive: true }), g(docs(), "clone", "-q", hub, "web"));
const newer = () => (commit(src, "a.txt", "two\n"), g(src, "push", "-q"));

describe("a project whose place", () => {
  beforeEach(repositories);
  it("is free, or an empty folder: it's downloaded, and nothing else is left there", async () => {
    expect(await bringProject(place(), hub)).toEqual({ ok: true, folder: place(), did: "downloaded" });
    expect(get(path.join(place(), "a.txt")).trim()).toBe("one");
    fs.mkdirSync(path.join(docs(), "web2"));
    expect(await bringProject(path.join(docs(), "web2"), hub)).toMatchObject({ did: "downloaded" });
    expect(fs.readdirSync(docs()).sort()).toEqual(["web", "web2"]);
  });
  it("has an older copy: brought up to date", async () => {
    clone();
    newer();
    expect(await lookAt(place(), hub)).toEqual({ kind: "older", behind: 1 });
    expect(await bringProject(place(), hub)).toMatchObject({ did: "updated" });
    expect(get(path.join(place(), "a.txt")).trim()).toBe("two");
    expect(await bringProject(place(), hub)).toEqual({ ok: true, folder: place(), did: "used" });
  });
  it.each([
    ["a changed file", () => put(path.join(place(), "a.txt"), "mine\n")],
    ["a new file", () => put(path.join(place(), "new.txt"), "mine\n")],
    ["a version GitHub lacks", () => commit(place(), "b.txt", "mine\n")],
    ["one on another branch", () => (g(place(), "checkout", "-qb", "idea"), commit(place(), "b.txt", "mine\n"), g(place(), "checkout", "-q", "main"))],
    ["work put aside", () => (put(path.join(place(), "a.txt"), "mine\n"), g(place(), "stash", "-q"))],
    ["a merge half done", () => put(path.join(place(), ".git", "MERGE_HEAD"), `${g(place(), "rev-parse", "HEAD")}\n`)],
  ])("has a copy with %s: used exactly as it is", async (_w, change) => {
    clone();
    change();
    newer();
    const before = [g(place(), "rev-parse", "HEAD"), g(place(), "status", "--porcelain"), get(path.join(place(), "a.txt"))];
    expect(await bringProject(place(), hub)).toMatchObject({ ok: true, did: "used", note: "own-work" });
    expect([g(place(), "rev-parse", "HEAD"), g(place(), "status", "--porcelain"), get(path.join(place(), "a.txt"))]).toEqual(before);
  });
  it("has this project and GitHub can't be reached: used as it is", async () => {
    clone();
    fs.renameSync(hub, `${hub}.away`);
    expect(await bringProject(place(), hub)).toMatchObject({ did: "used", note: "unchecked" });
  });
  it("has something else: never touched, and another name is offered", async () => {
    put(path.join(place(), "mine.txt"), "mine");
    expect(await bringProject(place(), hub)).toEqual({ ok: false, why: "taken", by: "folder", suggest: `${place()} 2` });
    put(path.join(`${place()} 2`, "x"), "x");
    expect(freeName(place())).toBe(`${place()} 3`);
    g(place(), "init", "-q");
    g(place(), "remote", "add", "origin", "https://github.com/someone/else.git");
    expect(await bringProject(place(), hub)).toMatchObject({ why: "taken", by: "other-project" });
    put(path.join(docs(), "file"), "x");
    expect(await bringProject(path.join(docs(), "file"), hub)).toMatchObject({ why: "taken", by: "file" });
    fs.rmSync(path.join(place(), ".git", "HEAD"));
    expect(await bringProject(place(), hub)).toMatchObject({ why: "taken", by: "unreadable" });
    expect(get(path.join(place(), "mine.txt"))).toBe("mine");
  });
  it("is in a folder that is part of another project: not taken for this one", async () => {
    put(path.join(src, "web", "x.txt"), "x");
    expect(await lookAt(path.join(src, "web"), hub)).toEqual({ kind: "taken", by: "folder" });
  });
  it("had a download cut off: cleared and done again, but never a folder Pigeon didn't make", async () => {
    const cut = path.join(docs(), ".pigeon-download-abc");
    put(path.join(cut, "pigeon.json"), JSON.stringify({ id: "abc", pid: 2 ** 30 }));
    put(path.join(cut, "files", "half.txt"), "half");
    const other = path.join(docs(), ".pigeon-download-mine");
    put(path.join(other, "keep.txt"), "keep");
    expect(await bringProject(place(), hub)).toMatchObject({ did: "downloaded" });
    expect(fs.existsSync(cut)).toBe(false);
    expect(get(path.join(other, "keep.txt"))).toBe("keep");
    // One still going (another Pigeon's) stays.
    put(path.join(cut, "pigeon.json"), JSON.stringify({ id: "abc", pid: process.ppid }));
    expect(clearCutOff(docs())).toBe(0);
  });
  it("can't be downloaded: nothing is left behind", async () => {
    expect(await bringProject(place(), path.join(at, "nowhere.git"))).toMatchObject({ ok: false, why: "failed" });
    expect(fs.readdirSync(docs())).toEqual([]);
  });
});

describe("an item both PCs may have", () => {
  const V = (now: string | null, ...before: string[]) => ({ now, before });
  it.each([
    ["not here", null, V("b", "a"), null, "bring"],
    ["the same", "b", V("b", "a"), null, "nothing"],
    ["an old copy left behind", "a", V("b", "a"), null, "update"],
    ["changed here, never synced", "x", V("b", "a"), null, "ask"],
    ["changed here only, since they agreed", "x", V("b", "a"), "b", "offer"],
    ["changed on both since they agreed", "x", V("b", "a"), "a", "ask"],
    ["only here", "x", null, null, "offer"],
    ["removed elsewhere, a leftover here", "a", V(null, "a"), null, "nothing"],
    ["removed elsewhere, in step here", "a", V(null, "a"), "a", "remove"],
    ["removed elsewhere, changed here", "x", V(null, "a"), "a", "ask"],
    ["removed here", null, V("b", "a"), "b", "nothing"],
    ["removed here, changed elsewhere", null, V("b", "a"), "a", "ask"],
    ["put back to an earlier version here, on purpose", "a", V("b", "a"), "b", "offer"],
    ["put back here, and newer elsewhere", "a", V("c", "a", "b"), "b", "ask"],
    ["an old copy, older still since they agreed", "b", V("c", "a", "b"), "a", "update"],
    ["an old copy, and what they agreed on is long forgotten", "a", V("b", "a"), "z", "ask"],
    ["nowhere", null, null, null, "nothing"],
  ])("%s", (_n, here, there, agreed, want) => expect(decide(here, there, agreed)).toBe(want));

  it("whatever the case, work only this PC has is never replaced or removed without asking", () => {
    const all = [null, "a", "b", "x"];
    for (const here of all) for (const now of all) for (const agreed of all) for (const before of [[], ["a"], ["b"], ["a", "b"]]) {
      const d = decide(here, { now, before: before.filter((h) => h !== now) }, agreed);
      const known = here === null || before.includes(here) || here === now || here === agreed;
      if (!known) expect(["ask", "offer"], JSON.stringify({ here, now, agreed, before })).toContain(d);
      if (d === "remove") expect(here).toBe(agreed);
    }
  });
  it("keeps its earlier versions, so a version that comes back isn't an old one", () => {
    const s = nextShared(nextShared(nextShared(null, "a"), "b"), "a");
    expect(s).toEqual({ now: "a", before: ["b"] });
    expect(nextShared(s, null)).toEqual({ now: null, before: ["b", "a"] });
  });
  it("is the same with Windows' line endings, but not with other bytes", () => {
    const f = (s: string): ItemFiles => ({ "SKILL.md": Buffer.from(s) });
    expect(fingerprint(f("a\r\nb"))).toBe(fingerprint(f("a\nb")));
    expect(fingerprint(f("\0a\r\nb"))).not.toBe(fingerprint(f("\0a\nb")));
    // A signed or packed file without a zero in it is still not text.
    for (const f of ["a.pfx", "sign.sig", "data"]) expect(fingerprint({ [f]: Buffer.from("a\r\nb") }), f).not.toBe(fingerprint({ [f]: Buffer.from("a\nb") }));
    expect(fingerprint({ "": Buffer.from("a\r\nb") }, "x.md")).toBe(fingerprint({ "": Buffer.from("a\nb") }, "x.md"));
    expect(fingerprint({ "": Buffer.from("a\r\nb") }, "x.bin")).not.toBe(fingerprint({ "": Buffer.from("a\nb") }, "x.bin"));
    expect(fingerprint({ ab: Buffer.from("c") })).not.toBe(fingerprint({ a: Buffer.from("bc") }));
  });
  it("memory's index keeps both PCs' lines", () => {
    expect(joinLines("# I\r\n- a\r\n", "# I\n- a\n- b\n")).toBe("# I\r\n- a\r\n- b\r\n");
    expect(joinLines("", "- b\n")).toBe("- b\n");
    expect(joinLines("- a", "")).toBe("- a\n");
  });
  it("takes no name that leaves its folder or that Windows can't have", () => {
    for (const bad of ["../x", "a/../../x", "/x", "C:/x", "a\\b", "a//b", "con", "a/nul.txt", "x.", ".git/config", "a/.GIT/hooks/x"]) expect(safeName(bad), bad).toBe(false);
    for (const good of ["", "SKILL.md", "a/b c/ü.md", ".env.local"]) expect(safeName(good), good).toBe(true);
  });
});

describe("changing items", () => {
  const fp = (p: string) => (readItem(p) ? fingerprint(readItem(p)!) : null);
  const F = (o: Record<string, string>): ItemFiles => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Buffer.from(v)]));
  const c = () => new Changes(path.join(at, "backups"));
  const skill = () => path.join(at, "skills", "post");
  const left = () => fs.readdirSync(path.join(at, "skills"));

  it("replaces a skill whole, keeps the old one and its packages, and can undo it", () => {
    put(path.join(skill(), "SKILL.md"), "old");
    put(path.join(skill(), "gone.md"), "old");
    put(path.join(skill(), "node_modules", "p", "i.js"), "p");
    const r = c().apply([{ at: skill(), files: F({ "SKILL.md": "new", "sub/x.md": "x" }), expect: fp(skill()) }, { at: path.join(at, "skills", "new.md"), files: F({ "": "n" }), expect: null }]);
    expect(r.ok).toBe(true);
    expect(get(path.join(skill(), "SKILL.md"))).toBe("new");
    expect(fs.existsSync(path.join(skill(), "gone.md"))).toBe(false);
    expect(get(path.join(skill(), "node_modules", "p", "i.js"))).toBe("p");
    expect(left().sort()).toEqual(["new.md", "post"]);
    expect(c().undo((r as { id: string }).id)).toEqual({ ok: true, left: [] });
    expect(get(path.join(skill(), "SKILL.md"))).toBe("old");
    expect(get(path.join(skill(), "gone.md"))).toBe("old");
    expect(left()).toEqual(["post"]);
  });
  it("stops before the first change if one was written to meanwhile", () => {
    put(path.join(skill(), "SKILL.md"), "old");
    const was = fp(skill());
    put(path.join(skill(), "SKILL.md"), "just written");
    const r = c().apply([{ at: path.join(at, "skills", "b.md"), files: F({ "": "b" }), expect: null }, { at: skill(), files: F({ "SKILL.md": "new" }), expect: was }]);
    expect(r).toMatchObject({ ok: false, changed: skill() });
    expect(get(path.join(skill(), "SKILL.md"))).toBe("just written");
    expect(left()).toEqual(["post"]);
  });
  it("undo leaves one you changed since alone", () => {
    put(path.join(skill(), "SKILL.md"), "old");
    const r = c().apply([{ at: skill(), files: F({ "SKILL.md": "new" }), expect: fp(skill()) }]) as { id: string };
    put(path.join(skill(), "SKILL.md"), "mine");
    expect(c().undo(r.id)).toEqual({ ok: true, left: [skill()] });
    expect(get(path.join(skill(), "SKILL.md"))).toBe("mine");
  });
  it("cut off at any point, the next start puts everything back", () => {
    for (let stop = 0; stop < 60; stop++) {
      fs.rmSync(path.join(at, "skills"), { recursive: true, force: true });
      fs.rmSync(path.join(at, "backups"), { recursive: true, force: true });
      put(path.join(skill(), "SKILL.md"), "old");
      put(path.join(at, "skills", "z.md"), "z");
      // Every step that writes counts; at `stop` the power goes, for good.
      const real = { w: fs.writeFileSync, ws: fs.writeSync, m: fs.mkdirSync, c: fs.cpSync, r: fs.renameSync, d: fs.rmSync };
      let k = 0;
      const cut = <T extends (...a: never[]) => unknown>(f: T) => ((...a: never[]) => {
        if (k++ >= stop) throw Object.assign(new Error("power"), { code: "POWER" });
        return f(...a);
      }) as unknown as T;
      Object.assign(fs, { writeFileSync: cut(real.w as never), writeSync: cut(real.ws as never), mkdirSync: cut(real.m as never), cpSync: cut(real.c as never), renameSync: cut(real.r as never), rmSync: cut(real.d as never) });
      let ok = false;
      try {
        ok = c().apply([{ at: skill(), files: F({ "SKILL.md": "new" }), expect: null as never }].map((x) => ({ ...x, expect: OLD })).concat([{ at: path.join(at, "skills", "z.md"), files: null as never, expect: Z }, { at: path.join(at, "skills", "n.md"), files: F({ "": "n" }), expect: null as never }])).ok;
      } catch {
      } finally {
        Object.assign(fs, { writeFileSync: real.w, writeSync: real.ws, mkdirSync: real.m, cpSync: real.c, renameSync: real.r, rmSync: real.d });
      }
      c().recover();
      const now = [get(path.join(skill(), "SKILL.md")), fs.existsSync(path.join(at, "skills", "z.md")), fs.existsSync(path.join(at, "skills", "n.md"))];
      // All of it or none of it. (Cut off after the last change was written down, it's done.)
      const NEW = ["new", false, true];
      expect(ok ? [NEW] : [NEW, ["old", true, false]], `cut at ${stop}`).toContainEqual(now);
      expect(left().filter((f) => f.includes("pigeon")), `cut at ${stop}`).toEqual([]);
      if (ok) return;
    }
    throw new Error("never finished");
  });
  const OLD = fingerprint({ "SKILL.md": Buffer.from("old") });
  const Z = fingerprint({ "": Buffer.from("z") });
  it("won't take a link for the item itself", () => {
    put(path.join(at, "real", "SKILL.md"), "r");
    fs.mkdirSync(path.join(at, "skills"), { recursive: true });
    fs.symlinkSync(path.join(at, "real"), skill(), "junction");
    expect(() => readItem(skill())).toThrow(/link/);
    expect(c().apply([{ at: skill(), files: F({ "SKILL.md": "new" }), expect: null }]).ok).toBe(false);
    expect(get(path.join(at, "real", "SKILL.md"))).toBe("r");
  });

  const swap = (r: ReturnType<Changes["apply"]>) => (r as { id: string }).id;
  const journal = () => path.join(at, "backups", fs.readdirSync(path.join(at, "backups")).find((f) => f.startsWith("20"))!);
  /** Runs `fn` with the power going at the n-th move (renames are how places change). */
  const powerCut = (moves: number, fn: () => unknown) => {
    const real = { r: fs.renameSync, w: fs.writeSync, o: fs.openSync, d: fs.rmSync, c: fs.cpSync };
    let k = 0;
    let off = false;
    const dead = <T extends (...a: never[]) => unknown>(f: T, counts = false) => ((...a: never[]) => {
      if (counts && !String(a[0]).includes("changes.json") && k++ >= moves) off = true;
      if (off) throw Object.assign(new Error("power"), { code: "POWER" });
      return f(...a);
    }) as unknown as T;
    Object.assign(fs, { renameSync: dead(real.r as never, true), writeSync: dead(real.w as never), openSync: dead(real.o as never), rmSync: dead(real.d as never), cpSync: dead(real.c as never) });
    try {
      fn();
    } catch {
    } finally {
      Object.assign(fs, { renameSync: real.r, writeSync: real.w, openSync: real.o, rmSync: real.d, cpSync: real.c });
    }
    return off;
  };

  it("after a crash, something you put there meanwhile is kept beside, never removed", () => {
    put(path.join(skill(), "SKILL.md"), "old");
    // The old one is in the backups, the new one not there yet.
    expect(powerCut(2, () => c().apply([{ at: skill(), files: F({ "SKILL.md": "new" }), expect: fp(skill()) }]))).toBe(true);
    expect(fs.existsSync(skill())).toBe(false);
    put(path.join(skill(), "SKILL.md"), "yours, since");
    expect(c().recover()).toBe(1);
    expect(get(path.join(skill(), "SKILL.md"))).toBe("old");
    expect(get(path.join(at, "skills", "post (kept)", "SKILL.md"))).toBe("yours, since");
    expect(c().recover()).toBe(0);
  });
  it("a kept copy that isn't whole is never put in the place of anything", () => {
    put(path.join(skill(), "SKILL.md"), "old");
    powerCut(2, () => c().apply([{ at: skill(), files: F({ "SKILL.md": "new" }), expect: fp(skill()) }]));
    put(path.join(journal(), "0", "SKILL.md"), "o");
    put(path.join(skill(), "SKILL.md"), "yours, since");
    c().recover();
    expect(get(path.join(skill(), "SKILL.md"))).toBe("yours, since");
    expect(left()).toEqual(["post"]);
  });
  it("on another disk the old one is copied and checked before it goes", () => {
    const real = fs.renameSync;
    const other = (from: fs.PathLike, to: fs.PathLike) => {
      if (String(to).startsWith(path.join(at, "backups")) !== String(from).startsWith(path.join(at, "backups"))) throw Object.assign(new Error("another disk"), { code: "EXDEV" });
      real(from, to);
    };
    put(path.join(skill(), "SKILL.md"), "old");
    put(path.join(skill(), "node_modules", "p", "i.js"), "p");
    const cp = fs.cpSync;
    try {
      fs.renameSync = other as never;
      // A copy that comes out wrong: nothing is changed.
      fs.cpSync = ((a: string, b: string, o: never) => (cp(a, b, o), b.includes("backups") && fs.writeFileSync(path.join(b, "SKILL.md"), "ol"))) as never;
      expect(c().apply([{ at: skill(), files: F({ "SKILL.md": "new" }), expect: fp(skill()) }]).ok).toBe(false);
      expect(get(path.join(skill(), "SKILL.md"))).toBe("old");
      fs.cpSync = cp;
      const r = c().apply([{ at: skill(), files: F({ "SKILL.md": "new" }), expect: fp(skill()) }]);
      expect(r.ok).toBe(true);
      expect(get(path.join(skill(), "SKILL.md"))).toBe("new");
      expect(c().undo(swap(r)).ok).toBe(true);
    } finally {
      Object.assign(fs, { renameSync: real, cpSync: cp });
    }
    expect(get(path.join(skill(), "SKILL.md"))).toBe("old");
    expect(get(path.join(skill(), "node_modules", "p", "i.js"))).toBe("p");
    expect(left()).toEqual(["post"]);
  });
  it("one written to while the ones before it were being changed is left, and those are put back", () => {
    const b = path.join(at, "skills", "b.md");
    put(path.join(skill(), "SKILL.md"), "old");
    put(b, "b");
    const real = fs.renameSync;
    try {
      // Claude writes b.md just as the first one is put in its place.
      fs.renameSync = ((from: string, to: string) => (real(from, to), to === skill() && get(path.join(to, "SKILL.md")) === "new" && fs.writeFileSync(b, "written just now"))) as never;
      expect(c().apply([{ at: skill(), files: F({ "SKILL.md": "new" }), expect: fp(skill()) }, { at: b, files: F({ "": "b2" }), expect: fingerprint(F({ "": "b" }), b) }])).toMatchObject({ ok: false, changed: b });
    } finally {
      fs.renameSync = real;
    }
    expect(get(b)).toBe("written just now");
    expect(get(path.join(skill(), "SKILL.md"))).toBe("old");
    expect(left().sort()).toEqual(["b.md", "post"]);
  });
  it("takes no place inside another", () => {
    const r = c().apply([{ at: skill(), files: F({ "SKILL.md": "x" }), expect: null }, { at: path.join(skill(), "sub", "x.md"), files: F({ "": "x" }), expect: null }]);
    expect(r).toEqual({ ok: false, err: "One of the places is inside another." });
    expect(fs.existsSync(path.join(at, "skills"))).toBe(false);
    // (A name that only begins the same isn't inside.)
    expect(c().apply([{ at: skill(), files: F({ "SKILL.md": "x" }), expect: null }, { at: `${skill()}er`, files: F({ "SKILL.md": "x" }), expect: null }]).ok).toBe(true);
  });
  it("waits its turn while another copy of the app is changing things", () => {
    fs.mkdirSync(path.join(at, "backups"), { recursive: true });
    const other = new DatabaseSync(path.join(at, "backups", "lock.db"));
    other.exec("BEGIN EXCLUSIVE");
    const one = [{ at: skill(), files: F({ "SKILL.md": "x" }), expect: null }];
    expect(c().apply(one)).toMatchObject({ ok: false, err: expect.stringMatching(/already/) });
    expect(fs.existsSync(skill())).toBe(false);
    other.close();
    expect(c().apply(one).ok).toBe(true);
  });
  it("a journal damaged in the middle has a second one", () => {
    put(path.join(skill(), "SKILL.md"), "old");
    powerCut(2, () => c().apply([{ at: skill(), files: F({ "SKILL.md": "new" }), expect: fp(skill()) }]));
    fs.writeFileSync(path.join(journal(), "changes.json"), '{"sum":"');
    expect(c().recover()).toBe(1);
    expect(get(path.join(skill(), "SKILL.md"))).toBe("old");
  });
  it("a skill with only its packages left counts as there", () => {
    put(path.join(skill(), "node_modules", "p", "i.js"), "p");
    expect(readItem(skill())).toEqual({});
    expect(c().apply([{ at: skill(), files: F({ "SKILL.md": "new" }), expect: null }])).toMatchObject({ ok: false, changed: skill() });
    expect(fs.existsSync(path.join(skill(), "node_modules", "p", "i.js"))).toBe(true);
    fs.mkdirSync(path.join(at, "skills", "empty"));
    expect(readItem(path.join(at, "skills", "empty"))).toBeNull();
  });
  it("installed packages stay only for the same lockfile, also deeper in", () => {
    for (const d of ["", "tool"]) {
      put(path.join(skill(), d, "package-lock.json"), d);
      put(path.join(skill(), d, "node_modules", "p", "i.js"), "p");
    }
    const r = c().apply([{ at: skill(), files: F({ "package-lock.json": "another", "tool/package-lock.json": "tool" }), expect: fp(skill()) }]);
    expect(r.ok).toBe(true);
    expect(fs.existsSync(path.join(skill(), "node_modules"))).toBe(false);
    expect(fs.existsSync(path.join(skill(), "tool", "node_modules", "p", "i.js"))).toBe(true);
    c().undo(swap(r));
    expect(fs.existsSync(path.join(skill(), "node_modules", "p", "i.js"))).toBe(true);
  });
  it("says which files are programs, and makes them so (a Mac)", () => {
    const run = path.join(skill(), "run.sh");
    const w = vi.spyOn(fs, "writeFileSync");
    expect(c().apply([{ at: skill(), files: F({ "SKILL.md": "s", "run.sh": "echo", "go.py": "#!/usr/bin/env python3" }), expect: null, programs: ["run.sh"] }]).ok).toBe(true);
    const modes = Object.fromEntries(w.mock.calls.map(([f, , o]) => [path.basename(String(f)), (o as { mode?: number })?.mode]));
    w.mockRestore();
    expect(modes).toMatchObject({ "SKILL.md": 0o644, "run.sh": 0o755, "go.py": 0o755 });
    if (process.platform !== "win32") expect(programsIn(skill())).toEqual(["go.py", "run.sh"]);
    else expect(programsIn(skill())).toEqual([]);
    expect(get(run)).toBe("echo");
  });
  it("one that is too big is known by looking, before any of it is read", () => {
    fs.mkdirSync(skill(), { recursive: true });
    fs.truncateSync((fs.writeFileSync(path.join(skill(), "a.bin"), ""), path.join(skill(), "a.bin")), 51 * 1024 * 1024);
    put(path.join(skill(), "SKILL.md"), "s");
    const read = vi.spyOn(fs, "readFileSync");
    expect(() => readItem(skill())).toThrow(/too big/);
    expect(read).not.toHaveBeenCalled();
    read.mockRestore();
  });
  it("kept copies go after 30 days, and not before; never those of something unfinished", () => {
    put(path.join(skill(), "SKILL.md"), "old");
    c().apply([{ at: skill(), files: F({ "SKILL.md": "new" }), expect: fp(skill()) }]);
    const day = 86_400_000;
    c().recover(Date.now() + 29 * day);
    expect(get(path.join(journal(), "0", "SKILL.md"))).toBe("old");
    c().recover(Date.now() + 31 * day);
    expect(fs.readdirSync(path.join(at, "backups"))).toEqual(["lock.db"]);
    expect(get(path.join(skill(), "SKILL.md"))).toBe("new");
  });
  it("undo keeps what was added to what Pigeon brought (packages installed since)", () => {
    const r = c().apply([{ at: skill(), files: F({ "SKILL.md": "new" }), expect: null }]);
    put(path.join(skill(), "node_modules", "p", "i.js"), "p");
    expect(c().undo(swap(r))).toEqual({ ok: true, left: [] });
    expect(fs.existsSync(skill())).toBe(false);
    expect(get(path.join(journal(), "0-new", "node_modules", "p", "i.js"))).toBe("p");
  });
});
