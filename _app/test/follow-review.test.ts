// What an outside review of "projects on every PC" could break, each as it was broken then
// (src/main/follow): emptied projects, private files in the open, two folders made one.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { Follow, type KnownProject } from "../src/main/follow";
import { mayGoUp } from "../src/main/follow/classify";
import { safePath } from "../src/main/follow/compare";
import { Project, type ProjectRecord } from "../src/main/follow/project";
import { hub, ID, pc, root, saved } from "./helpers/follow-pcs";

vi.setConfig({ testTimeout: 60_000 });
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@b.c", ...a], { cwd, stdio: ["pipe", "pipe", "ignore"] }).toString();
const G = "folder:website";
const known = (folder: string | null = null): KnownProject => ({ id: G, label: "website", folder, place: ["Documents", "website"], repo: null });
const w = (f: string, s: string) => (fs.mkdirSync(path.dirname(f), { recursive: true }), fs.writeFileSync(f, s));
function whole(name: string, files: Record<string, string> | null) {
  const p = pc(name);
  const at = path.join(p.home, "website");
  const projects = [known(files && at)];
  for (const [f, s] of Object.entries(files ?? {})) w(path.join(at, f), s);
  const follow = new Follow({
    dir: p.dir, store: p.store, gh: p.gh, projects: () => projects, setFolder: (id, f) => (projects.find((x) => x.id === id)!.folder = f), working: () => [], pc: () => name, otherPc: () => null, safe: () => true, keys: async () => {}, sharing: () => false, connected: () => true, settled: () => true,
    home: () => p.home, documents: () => path.join(p.home, "Documents"), shown: (f) => f, changed: () => {}, tell: () => {}, log: () => {},
  });
  const fresh = () => ((p.store as unknown as { freshAt: number }).freshAt = 0, follow.refresh(true));
  return { ...p, at, projects, follow, fresh, ls: () => fs.readdirSync(projects[0].folder ?? at).sort(), view: async () => (await follow.view()).projects[0] };
}

describe("nothing is emptied by mistake", () => {
  it("its branch renamed on GitHub, or wound back: nothing here changes until you say so, then it's saved afresh", async () => {
    const a = pc("Home");
    for (let i = 0; i < 30; i++) a.put(`f${i}.md`, `${i}\n`);
    await saved(a);
    await a.sync();
    a.put("f0.md", "newer\n");
    a.put("late.md", "late\n");
    await a.sync();
    const dir = hub.repo("garden-plans").dir;
    git(dir, "branch", "-m", "main", "master");
    expect(await a.sync()).toMatchObject({ did: "stopped", ask: "again", removed: 0 });
    expect(a.ls().length).toBe(31);
    expect(await a.sync({ again: true })).toMatchObject({ did: "synced", up: 0, removed: 0 });
    expect(hub.files("garden-plans").length).toBe(31);
    // Wound back to an earlier version.
    git(dir, "update-ref", "refs/heads/main", "refs/heads/master~1");
    expect(await a.sync()).toMatchObject({ did: "stopped", ask: "again" });
    expect(await a.sync({ again: true })).toMatchObject({ did: "synced", beside: [], removed: 0 });
    expect(hub.read("garden-plans", "f0.md").toString()).toBe("newer\n");
    expect(hub.files("garden-plans")).toEqual(a.ls());
  });
  it("a folder that becomes a project of its own, or a link, stays on the other PCs", async () => {
    const a = pc("Home");
    a.put("notes.md", "n\n");
    for (let i = 0; i < 3; i++) (a.put(`site/p${i}.md`, `s${i}\n`), a.put(`photos/deep/p${i}.md`, `p${i}\n`));
    await saved(a);
    await a.sync();
    const b = pc("Laptop");
    await b.sync();
    const all = b.ls();
    git(path.join(a.folder, "site"), "init", "-q");
    fs.renameSync(path.join(a.folder, "photos"), path.join(a.home, "moved"));
    fs.symlinkSync(path.join(a.home, "moved"), path.join(a.folder, "photos"), "junction");
    await a.sync();
    expect(await b.sync()).toMatchObject({ removed: 0 });
    expect(b.ls()).toEqual(all);
    expect(hub.files("garden-plans").length).toBe(7);
  });
  it("small projects are asked about too, on both sides; moving everything isn't losing it; a yes is asked for once", async () => {
    const a = pc("Home");
    for (let i = 0; i < 20; i++) a.put(`f${i}.md`, `${i}\n`);
    await saved(a);
    await a.sync();
    const b = pc("Laptop");
    await b.sync();
    fs.mkdirSync(path.join(a.folder, "in"));
    for (let i = 0; i < 20; i++) fs.renameSync(path.join(a.folder, `f${i}.md`), path.join(a.folder, "in", `f${i}.md`));
    expect(await a.sync()).toMatchObject({ did: "synced", up: 20 });
    expect(await b.sync()).toMatchObject({ did: "synced", took: 20, removed: 20 });
    // Removed on github.com, by something that isn't Pigeon.
    const wt = path.join(root, `w${Date.now()}`);
    git(root, "clone", "-q", hub.repo("garden-plans").dir, wt);
    git(wt, "rm", "-rq", "in");
    git(wt, "commit", "-qm", "x");
    git(wt, "push", "-q", "origin", "HEAD:main");
    expect(await b.sync()).toMatchObject({ did: "stopped", gone: 20, goneFrom: "there" });
    expect(b.ls().length).toBe(20);
    expect(await b.sync({ allowGone: true })).toMatchObject({ removed: 20 });
    // Your own yes on one PC is enough for the others.
    for (let i = 0; i < 6; i++) b.put(`n${i}.md`, `n${i}\n`);
    await b.sync();
    expect(await a.sync({ allowGone: true })).toMatchObject({ took: 6 });
    for (let i = 0; i < 6; i++) b.rm(`n${i}.md`);
    expect(await b.sync()).toMatchObject({ gone: 6, goneFrom: "here" });
    await b.sync({ allowGone: true });
    expect(await a.sync()).toMatchObject({ did: "synced", removed: 6 });
  });
  it("a locked file whose entry can't be opened, or was taken out by hand, isn't removed", async () => {
    const a = pc("Home");
    a.put("Contract.pdf", "x1");
    a.put("Second.pdf", "x2");
    a.put("p.md", "1\n");
    await saved(a);
    await a.sync();
    const where = (f: string) => (a.store as unknown as { where(k: string, i: string): string }).where(`files:${ID}`, f);
    const wt = path.join(root, `lost${Date.now()}`);
    git(root, "clone", "-q", hub.repo("pigeon-private").dir, wt);
    fs.writeFileSync(path.join(wt, where("Contract.pdf")), "damaged");
    fs.rmSync(path.join(wt, where("Second.pdf")));
    git(wt, "commit", "-qam", "x");
    git(wt, "push", "-q", "origin", "HEAD:main");
    for (let i = 0; i < 2; i++) {
      const r = await a.sync();
      expect(r.waiting.map((x) => x.path).sort()).toEqual(["Contract.pdf", "Second.pdf"]);
      expect(a.ls()).toEqual(["Contract.pdf", "Second.pdf", "p.md"]);
    }
  });
});

describe("what's private stays private", () => {
  it("its repository renamed, and the old name given to a public one: only the renamed one is used", async () => {
    const a = pc("Home");
    a.put("plan.md", "PRIVATEPLAN\n");
    a.put("b.md", "b\n");
    await saved(a);
    await a.sync();
    const r = hub.repo("garden-plans");
    const old = r.dir;
    r.name = "garden-files";
    fs.renameSync(old, `${old}2`);
    r.dir = `${old}2`;
    fs.mkdirSync(old);
    git(old, "init", "-q", "--bare", "--initial-branch=main");
    hub.repos.push({ id: 9999, owner: r.owner, name: "garden-plans", private: false, archived: false, dir: old });
    a.put("plan.md", "PRIVATEPLAN changed\n");
    expect(await a.sync()).toMatchObject({ did: "synced", up: 1, removed: 0 });
    expect(hub.files("garden-plans")).toEqual([]);
    expect(hub.read("garden-files", "plan.md").toString()).toContain("changed");
    expect(a.ls()).toEqual(["b.md", "plan.md"]);
  });
  it("one you locked, changed on two PCs: the copy beside it is locked as well", async () => {
    const a = pc("Home");
    a.put("diary.txt", "SECRETDIARY one\n");
    await saved(a);
    await a.project().choose({ "diary.txt": "private" });
    await a.sync();
    const b = pc("Laptop");
    await b.sync();
    a.put("diary.txt", "SECRETDIARY home\n");
    await a.sync();
    b.put("diary.txt", "SECRETDIARY laptop\n");
    expect((await b.sync()).beside).toEqual(["diary (from Home).txt"]);
    expect(b.ls()).toEqual(["diary (from Home).txt", "diary.txt"]);
    await a.sync();
    expect(a.ls()).toEqual(b.ls());
    expect(hub.files("garden-plans")).toEqual([]);
    expect(hub.everything("garden-plans")).not.toContain("SECRETDIARY");
  });
  it("one you locked or left out, renamed, moved, copied or moved and changed: still so", async () => {
    const a = pc("Home");
    a.put("p/diary.txt", "SECRETDIARY\n");
    a.put("p/out.txt", "LEFTOUT\n");
    a.put("p/story.txt", "SECRETSTORY\n");
    a.put("p/plain.txt", "plain\n");
    await saved(a);
    await a.project().choose({ "p/diary.txt": "private", "p/story.txt": "private", "p/out.txt": "out" });
    await a.sync();
    fs.renameSync(path.join(a.folder, "p"), path.join(a.folder, "q"));
    a.put("q/story.txt", "SECRETSTORY with more\n");
    fs.writeFileSync(path.join(a.folder, "copy.txt"), "SECRETDIARY\n");
    expect(await a.sync()).toMatchObject({ did: "synced" });
    a.put("q/diary.txt", "SECRETDIARY after\n");
    a.put("q/out.txt", "LEFTOUT after\n");
    await a.sync();
    expect(hub.files("garden-plans")).toEqual(["q/plain.txt"]);
    for (const s of ["SECRETDIARY", "SECRETSTORY", "LEFTOUT"]) expect(hub.everything("garden-plans"), s).not.toContain(s);
    expect(hub.everything("pigeon-private")).not.toContain("LEFTOUT");
    const b = pc("Laptop");
    await b.sync();
    expect(b.ls()).toEqual(["copy.txt", "q/diary.txt", "q/plain.txt", "q/story.txt"]);
  });
  it("keys written without quotes are found, in settings, scripts and notes; ordinary words aren't", () => {
    const S = "wJalrXUtnFEMI7K7MDENGbPxRfiCYzz93kd81mQ";
    const up = (f: string, s: string) => mayGoUp(f, Buffer.from(s));
    for (const [f, s] of [
      ["config.yml", `db:\n  password: ${S}\n`], ["deploy.sh", `export AWS_SECRET_ACCESS_KEY=${S}\n`], ["settings.toml", `api_key = ${S}\n`], ["app.properties", `db.password=${S}\n`], ["env.txt", `DB_PASSWORD=${S}\n`], ["site.conf", `STRIPE_SECRET: ${S}\n`], ["run.ps1", `$env:API_KEY=${S}\n`], ["run.ps1", `$env:API_KEY="${S}"\n`],
      ["config.yml", "password: Tulip7\n"], ["a.ts", 'const password = "tulips-1994!"\n'], ["a.md", `my_ghp_${"a1B2".repeat(9)}\n`],
    ]) expect(up(f, s), `${f}: ${s.slice(0, 30)}`).toBe(false);
    for (const [f, s] of [
      ["config.yml", "password: ${DB_PASSWORD}\ntoken: null\nsecret: my-secret-name\n"], ["ci.yml", "token: ${{ secrets.GITHUB_TOKEN }}\n"], ["package.json", '{"js-tokens": "^4.0.0","auth-token":"^3.0.0-beta1"}'], ["a.ts", "const token = readToken2(file1.name)\n"], ["login.ts", 'const l = { password: "auth.login.password", passwordLabel: "Password" }\n'], ["docs.md", "The token: see below. Password: see the wiki\n"], ["i.html", '<input type="password" name="password">'],
    ]) expect(up(f, s), `${f}: ${s.slice(0, 30)}`).toBe(true);
  });
  it("in a project with its own repository, git never offers a locked file, nor the copy beside it", async () => {
    const a = pc("Home");
    fs.mkdirSync(a.folder, { recursive: true });
    git(a.folder, "init", "-q");
    a.put("web.js", "1\n");
    a.put("terms.txt", "deal one\n");
    a.put("big.bin", randomBytes(1_200_000));
    await saved(a, "own");
    await a.project().choose({ "terms.txt": "private", "big.bin": "private" });
    await a.sync();
    expect(git(a.folder, "status", "--porcelain", "-uall").trim()).toBe("?? web.js");
    const b = pc("Laptop");
    fs.mkdirSync(b.folder, { recursive: true });
    git(b.folder, "init", "-q");
    b.put("web.js", "1\n");
    b.put("terms.txt", "deal laptop\n");
    expect((await b.sync()).beside).toEqual(["terms (from Home).txt"]);
    expect(b.has("big.bin")).toBe(true);
    expect(git(b.folder, "status", "--porcelain", "-uall").trim()).toBe("?? web.js");
  });
  it("no name from GitHub is git's own folder, however it's written", () => {
    for (const p of ["GIT~1/hooks/pre-commit", ".git/config", "a/.GIT/x", ".g\u200cit/hooks/x", "git~2"]) expect(safePath(p), p).toBe(false);
    for (const p of [".gitignore", "git/x", "digit~1.txt", "a/\u{1F469}\u200d\u{1F33E}.md"]) expect(safePath(p), p).toBe(true);
  });
});

describe("two folders are never made one", () => {
  const site = (client: string) => Object.fromEntries(["index.html", "style.css", "README.md"].map((f) => [f, `client ${client} ${f}\n`]));
  it("the same name and the same file names, other contents: told apart; your yes joins them", async () => {
    const a = whole("Home", site("A"));
    await a.follow.add([{ id: G, choices: {} }]);
    await a.follow.sync(G);
    const b = whole("Laptop", site("B"));
    await b.follow.all();
    await b.follow.sync(G);
    await a.fresh();
    await a.follow.sync(G);
    expect([a.ls(), b.ls()]).toEqual([Object.keys(site("A")).sort(), Object.keys(site("A")).sort()]);
    expect(await b.view()).toMatchObject({ state: "stopped", ask: "same" });
    // Some of it the same: that's for you to say.
    w(path.join(b.at, "style.css"), "client A style.css\n");
    await b.follow.sync(G);
    expect(await b.view()).toMatchObject({ state: "stopped", ask: "same", why: expect.stringMatching(/Is it the same project\?/) });
    expect(await b.follow.confirm(G, "same")).toEqual({ ok: true });
    expect(b.ls()).toContain("index (from Home).html");
    expect(fs.readFileSync(path.join(b.at, "index.html"), "utf8")).toContain("client B");
  });
  it("stopped, then another folder of that name added on another PC", async () => {
    const a = whole("Home", { "clientA.md": "A\n" });
    await a.follow.add([{ id: G, choices: {} }]);
    await a.follow.sync(G);
    await a.follow.stopSaving(G);
    const b = whole("Laptop", { "clientB.md": "B\n" });
    expect((await b.follow.add([{ id: G, choices: {} }])).err).toMatch(/was saved before/);
    // The one it was goes on where it stopped.
    await a.fresh();
    expect(await a.follow.add([{ id: G, choices: {} }])).toEqual({ ok: true });
    await a.follow.sync(G);
    await vi.waitFor(async () => expect((await a.view()).state).toBe("saved"), { timeout: 20_000 });
    expect([a.ls(), b.ls()]).toEqual([["clientA.md"], ["clientB.md"]]);
  });
  it("another workspace on the same GitHub account has a private repository of its own", async () => {
    const other = { id: "othervault9", key: randomBytes(32) };
    const of = (p: ReturnType<typeof pc>, ws: string) => (((p.store as unknown as { host: { workspace(): string } }).host.workspace = () => ws), p);
    const a = of(pc("Home"), "https://github.com/alex/chats.git");
    expect(await a.store.make()).toBe("ready");
    const b = of(pc("Home-2", { key: other }), "https://github.com/alex/work-chats");
    expect(await b.store.state()).toBe("no-store");
    expect(await b.store.make()).toBe("ready");
    expect(b.store.repo()!.id).not.toBe(a.store.repo()!.id);
    // Its other PC, before it's let in: the right one, waiting for its keys.
    const c = of(pc("Laptop-2", { key: null }), "https://x@github.com/Alex/Work-chats.git");
    expect(await c.store.state()).toBe("no-keys");
    expect(c.store.repo()!.id).toBe(b.store.repo()!.id);
    expect(await of(pc("Laptop", {}), "https://github.com/alex/chats").store.state()).toBe("ready");
  });
});

describe("nothing gets stuck", () => {
  it("counted while it's added: its first files still go up", async () => {
    const a = whole("Home", { "x.md": "A\n" });
    const look = Project.prototype.look;
    let go = () => {};
    const gate = new Promise<void>((r) => (go = r));
    let first = true;
    Project.prototype.look = async function (this: Project, ...z: Parameters<Project["look"]>) {
      const held = first;
      first = false;
      const r = await look.apply(this, z);
      if (held) await gate;
      return r;
    };
    try {
      const counting = a.follow.count();
      await new Promise((r) => setTimeout(r, 200));
      expect(await a.follow.add([{ id: G, choices: {} }])).toEqual({ ok: true });
      go();
      await counting;
    } finally {
      Project.prototype.look = look;
    }
    // Even with nothing remembered on this PC of having added it.
    fs.rmSync(path.join(a.dir, "projects"), { recursive: true, force: true });
    await a.follow.sync(G);
    await vi.waitFor(async () => expect((await a.view()).state).toBe("saved"), { timeout: 20_000 });
    expect(hub.files("website")).toEqual(["x.md"]);
  });
  it("downloaded before its first files are up: it isn't here yet; and the PC that has them can take over", async () => {
    const a = whole("Home", { "x.md": "A\n" });
    await a.follow.add([{ id: G, choices: {} }]);
    a.follow.stop();
    const b = whole("Laptop", null);
    await b.follow.view();
    b.follow.bring([G]);
    expect(await b.follow.whenHere(G)).toMatchObject({ err: expect.stringMatching(/still sending/) });
    expect(b.projects[0].folder).toBeNull();
    // That one never comes back: a third PC with the folder adds it.
    const c = whole("Desk", { "x.md": "A\n" });
    await c.follow.refresh(true);
    expect(await c.follow.add([{ id: G, choices: {} }])).toEqual({ ok: true });
    await c.follow.sync(G);
    // Never by itself: the first one may only be slow.
    await vi.waitFor(async () => expect(await c.view()).toMatchObject({ state: "waiting", ask: "first" }), { timeout: 20_000 });
    expect(await c.follow.confirm(G, "first")).toEqual({ ok: true });
    expect(((await c.store.read("project")).get(G)!.value as ProjectRecord).whole).toBe(true);
    await b.fresh();
    b.follow.bring([G]);
    expect(await b.follow.whenHere(G)).toMatchObject({ folder: expect.any(String) });
    expect(b.ls()).toEqual(["x.md"]);
  });
  it("a log that's always written to, and a read-only file, hold up only themselves", async () => {
    const a = pc("Home");
    a.put("plan.md", "1\n");
    a.put("a.md", "1\n");
    a.put("server.log", "x\n");
    await saved(a);
    await a.sync();
    const b = pc("Laptop");
    await b.sync();
    a.put("plan.md", "2\n");
    a.put("a.md", "2\n");
    const f = path.join(a.folder, "server.log");
    const p = a.project() as unknown as { look(...z: unknown[]): Promise<unknown>; sendUp(z: unknown): Promise<unknown>; sync(): Promise<unknown> };
    const [look, up] = [p.look.bind(p), p.sendUp.bind(p)];
    p.look = (...z) => (fs.appendFileSync(f, "a\n"), look(...z));
    p.sendUp = (z) => (fs.appendFileSync(f, "b\n"), up(z));
    expect(await p.sync()).toMatchObject({ did: "synced", up: 2, waiting: [{ path: "server.log" }] });
    expect(hub.read("garden-plans", "plan.md").toString()).toBe("2\n");
    fs.chmodSync(path.join(b.folder, "a.md"), 0o444);
    b.put("mine.md", "work\n");
    const r = await b.sync();
    if (process.platform === "win32") {
      expect(r).toMatchObject({ did: "waiting", waiting: [{ path: "a.md" }], why: expect.stringMatching(/couldn’t be put here/) });
      expect(b.read("a.md")).toBe("1\n");
      expect(b.kept.list(ID).filter((k) => k.path === "a.md")).toEqual([]);
    }
    expect(b.read("plan.md")).toBe("2\n");
    expect(hub.files("garden-plans")).toContain("mine.md");
    fs.chmodSync(path.join(b.folder, "a.md"), 0o644);
    expect(await b.sync()).toMatchObject({ did: "synced" });
    expect(b.read("a.md")).toBe("2\n");
  });
  it("closing while a message waits for a download ends the wait", async () => {
    const b = whole("Laptop", null);
    const f = b.follow as unknown as { bringing: Map<string, unknown>; fetchNow(id: string): Promise<void> };
    let go = () => {};
    const x = { to: b.home, from: "git", err: null, part: null, left: null, run: new Promise<void>((r) => (go = r)).then(() => f.fetchNow(G)) };
    f.bringing.set(G, x);
    const wait = b.follow.whenHere(G);
    b.follow.stop();
    go();
    expect(await wait).toMatchObject({ err: expect.stringMatching(/closing/) });
  });
});
