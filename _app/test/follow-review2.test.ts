// What a second outside review could still break in "projects on every PC", and what's close to it
// (src/main/follow): folders made one, private files in the open, and dead ends without a way out.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { Follow, type KnownProject } from "../src/main/follow";
import { mayGoUp } from "../src/main/follow/classify";
import { Project } from "../src/main/follow/project";
import { hub, ID, pc, root, saved } from "./helpers/follow-pcs";

vi.setConfig({ testTimeout: 60_000 });
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@b.c", ...a], { cwd, stdio: ["pipe", "pipe", "ignore"] }).toString();
const G = "folder:website";
const w = (f: string, s: string) => (fs.mkdirSync(path.dirname(f), { recursive: true }), fs.writeFileSync(f, s));
function whole(name: string, files: Record<string, string> | null, repo: string | null = null) {
  const p = pc(name);
  const at = path.join(p.home, "website");
  const said: string[] = [];
  const projects: KnownProject[] = [{ id: G, label: "website", folder: files && at, place: ["Documents", "website"], repo }];
  for (const [f, s] of Object.entries(files ?? {})) w(path.join(at, f), s);
  const working: string[] = [];
  const follow = new Follow({
    dir: p.dir, store: p.store, gh: p.gh, projects: () => projects, setFolder: (id, f) => (projects.find((x) => x.id === id)!.folder = f), working: () => working, pc: () => name, otherPc: () => null, safe: () => true, keys: async () => {}, sharing: () => false, connected: () => true, settled: () => true,
    home: () => p.home, documents: () => path.join(p.home, "Documents"), shown: (f) => f, changed: () => {}, tell: (t) => said.push(t), log: () => {},
  });
  const fresh = () => ((p.store as unknown as { freshAt: number }).freshAt = 0, follow.refresh(true));
  const sync = async () => (await fresh(), follow.sync(G));
  return { ...p, at, projects, said, working, follow, fresh, sync, ls: () => (fs.readdirSync(projects[0].folder ?? at, { recursive: true, withFileTypes: true }) as fs.Dirent[]).filter((e) => e.isFile()).map((e) => e.name).sort(), view: async () => (await follow.view()).projects[0] };
}
const add = { id: G, choices: {} };
/** A repository deleted on github.com. */
const gone = (name: string) => {
  const r = hub.repo(name);
  hub.repos = hub.repos.filter((x) => x !== r);
  fs.renameSync(r.dir, `${r.dir}x`);
  hub.assets.forEach((a, id) => hub.releases.some((x) => x.repo === r.id && x.id === a.release) && hub.assets.delete(id));
};

describe("two folders are never made one", () => {
  const site = (c: string, n = 200) => ({ ...Object.fromEntries(Array.from({ length: n }, (_, i) => [`tpl/t${i}.js`, `template ${i}\n`])), [`client${c}.md`]: `client ${c}\n` });
  it("two sites from one template: asked, however little of it is different", async () => {
    const a = whole("Home", site("A"));
    expect(await a.follow.add([add])).toEqual({ ok: true });
    await a.follow.sync(G);
    const b = whole("Laptop", site("B"));
    await b.sync();
    expect(await b.view()).toMatchObject({ state: "stopped", ask: "same" });
    await a.sync();
    expect(a.ls()).not.toContain("clientB.md");
    expect(b.ls()).not.toContain("clientA.md");
    // Exactly the same as it once was: nothing to ask.
    const c = whole("Desk", Object.fromEntries(Object.entries(site("A")).slice(20)));
    await c.sync();
    expect(await c.view()).toMatchObject({ state: "saved", ask: null });
    expect(c.ls()).toEqual(a.ls());
  });
  it("added on two PCs during the first upload: each keeps its own, whoever is first; your yes joins them", async () => {
    const a = whole("Home", { "clientA.md": "A\n", "index.html": "A\n", "a.pdf": "deal A" });
    const c = whole("Desk", { "clientC.md": "C\n", "index.html": "C\n", "c.pdf": "deal C" });
    const P = Project.prototype as unknown as { sendUp(z: unknown): Promise<unknown> };
    const send = P.sendUp;
    let go = () => {};
    let reached = () => {};
    const gate = new Promise<void>((r) => (go = r));
    const at = new Promise<void>((r) => (reached = r));
    let first = true;
    P.sendUp = async function (z) {
      if (first) {
        first = false;
        reached();
        await gate;
      }
      return send.call(this, z);
    };
    try {
      await a.follow.add([add]);
      await at;
      await c.fresh();
      expect(await c.follow.add([add])).toEqual({ ok: true });
      await c.follow.sync(G);
      await vi.waitFor(async () => expect(await c.view()).toMatchObject({ state: "waiting", ask: "first" }), { timeout: 20_000 });
      expect(await c.follow.confirm(G, "first")).toEqual({ ok: true });
      go();
      await a.sync();
      await a.sync();
      await c.sync();
    } finally {
      P.sendUp = send;
    }
    expect(a.ls()).toEqual(["a.pdf", "clientA.md", "index.html"]);
    expect(c.ls()).toEqual(["c.pdf", "clientC.md", "index.html"]);
    expect(hub.files("website")).toEqual(["clientC.md", "index.html"]);
    expect([...(await c.store.read(`files:${G}`)).keys()]).toEqual(["c.pdf"]);
    expect([(await a.view()).ask, (await c.view()).state]).toEqual(["same", "saved"]);
    expect(await a.follow.confirm(G, "same")).toEqual({ ok: true });
    await c.sync();
    expect(c.ls()).toEqual(a.ls());
    expect(a.ls()).toContain("clientA.md");
  });
  it("“I already have it” while the other PC is still sending: that folder is used, and you're asked", async () => {
    const a = whole("Home", { "x.md": "A\n" });
    await a.follow.add([add]);
    a.follow.stop();
    const b = whole("Laptop", null);
    await b.follow.view();
    const own = path.join(b.home, "mine", "website");
    w(path.join(own, "x.md"), "A\n");
    await b.follow.place(G, own);
    expect(b.projects[0].folder).toBe(own);
    // A folder with another name is where it goes, as ever.
    const d = whole("Desk", null);
    await d.follow.view();
    w(path.join(d.home, "Work", "other.md"), "o\n");
    await d.follow.place(G, path.join(d.home, "Work"));
    expect(d.projects[0].folder).toBeNull();
    expect(d.follow.bringList()[0].to).toBe(path.join(d.home, "Work", "website"));
    // No line: that says nothing about the folder.
    hub.offline = true;
    await expect(d.follow.place(G, path.join(d.home, "Work"))).rejects.toThrow(/couldn’t be reached/);
  });
  it("what you lock while adding one that follows you already holds", async () => {
    const a = whole("Home", { "x.md": "A\n" });
    await a.follow.add([add]);
    await a.follow.sync(G);
    const b = whole("Laptop", { "x.md": "A\n", "diary.txt": "SECRETDIARY\n", "skip.txt": "LEFTOUT\n" });
    expect(await b.follow.add([{ id: G, choices: { "diary.txt": "private", "skip.txt": "out" } }])).toEqual({ ok: true });
    await b.follow.sync(G);
    expect(await b.follow.confirm(G, "same")).toEqual({ ok: true });
    expect(hub.files("website")).toEqual(["x.md"]);
    expect(hub.everything("website")).not.toMatch(/SECRETDIARY|LEFTOUT/);
  });
});

describe("what's private stays private", () => {
  it("one you left out, copied; one you locked, renamed and changed: never in the open", async () => {
    const a = pc("Home");
    a.put("out.txt", "LEFTOUT\n");
    a.put("deep/diary.txt", "SECRETDIARY\n");
    a.put("p.md", "1\n");
    await saved(a);
    await a.project().choose({ "out.txt": "out", "deep/diary.txt": "private" });
    await a.sync();
    fs.writeFileSync(path.join(a.folder, "out copy.txt"), "LEFTOUT\n");
    fs.renameSync(path.join(a.folder, "deep", "diary.txt"), path.join(a.folder, "deep", "journal.md"));
    a.put("deep/journal.md", "SECRETDIARY more\n");
    a.put("else.html", "plain\n");
    await a.project().preview("saved"); // (Looked at by a screen in between.)
    expect(await a.sync()).toMatchObject({ did: "synced" });
    expect(hub.files("garden-plans")).toEqual(["else.html", "p.md"]);
    expect(hub.everything("garden-plans")).not.toMatch(/SECRETDIARY|LEFTOUT/);
    const b = pc("Laptop");
    await b.sync();
    expect(b.ls()).toEqual(["deep/journal.md", "else.html", "p.md"]);
  });
  it("new files with the name of a left-out one that's gone: they reach your other PCs, locked", async () => {
    const a = pc("Home");
    a.put("old/index.js", "old\n");
    a.put("p.md", "1\n");
    await saved(a);
    await a.project().choose({ "old/index.js": "out" });
    await a.sync();
    a.rm("old");
    for (const d of ["a", "b", "c"]) a.put(`${d}/index.js`, `new ${d}\n`);
    await a.sync();
    const b = pc("Laptop");
    await b.sync();
    expect(b.ls()).toEqual(["a/index.js", "b/index.js", "c/index.js", "p.md"]);
    // Later ones have nothing to do with it any more.
    a.put("d/index.js", "new d\n");
    await a.sync();
    expect(hub.files("garden-plans")).toEqual(["d/index.js", "p.md"]);
  });
  it("in a project with its own repository, a new file is never locked for its name", async () => {
    const a = pc("Home");
    a.put("old/terms.txt", "deal\n");
    git(a.folder, "init", "-q");
    await saved(a, "own");
    await a.project().choose({ "old/terms.txt": "private" });
    await a.sync();
    a.rm("old");
    a.put("new/terms.txt", "code\n");
    await a.sync();
    expect(git(a.folder, "status", "--porcelain", "-uall").trim()).toBe("?? new/terms.txt");
  });
  it("what the project ignores is never sent because git couldn't be asked", async () => {
    const a = pc("Home");
    a.put(".gitignore", "local/\n");
    a.put("local/dump.txt", "IGNOREDTHING\n");
    a.put("p.md", "1\n");
    await saved(a);
    await a.sync();
    // Its own little copy is damaged: made again.
    fs.writeFileSync(path.join(a.dir, "empty.git", "HEAD"), "");
    a.put("p.md", "2\n");
    expect(await a.sync()).toMatchObject({ did: "synced", up: 1 });
    // It can't be made at all: nothing goes.
    fs.rmSync(path.join(a.dir, "empty.git"), { recursive: true });
    fs.writeFileSync(path.join(a.dir, "empty.git"), "");
    const ask = Project.prototype as unknown as { ignored(): Promise<unknown> };
    const was = ask.ignored;
    ask.ignored = async function () {
      const rm = vi.spyOn(fs, "rmSync").mockImplementation(() => {});
      try {
        return await was.call(this);
      } finally {
        rm.mockRestore();
      }
    };
    try {
      a.put("p.md", "3\n");
      expect((await a.sync()).did).toBe("waiting");
    } finally {
      ask.ignored = was;
    }
    expect(hub.files("garden-plans")).toEqual([".gitignore", "p.md"]);
    expect(hub.read("garden-plans", "p.md").toString()).toBe("2\n");
  });
  it("keys under any name for one, and in every way they're written; what only looks like it isn't", () => {
    const S = "wJalrXUtnFEMI7K7MDENGbPxRfiCYzz93kd81mQ";
    const up = (f: string, s: string) => mayGoUp(f, Buffer.from(s));
    for (const [f, s] of [
      ["a.ts", `const x = { secretKey: "${S}" }`], ["c.json", `{"secretKey":"${S}"}`], ["a.ts", `encryptionKey: "${S}"`], ["a.ts", `const token = \`${S}\``], ["a.ts", `headers: { Authorization: "Bearer ${S}" }`], ["c.txt", `Authorization: Bearer ${S}\n`], ["c.conf", `aws_secret_access_key = /${S}\n`],
      ["c.yml", "db_pass: Tulip7x9\n"], ["c.yml", "pwd: Tulip7x9\n"], ["c.yml", "password: $Tulip7x9\n"], ["c.yml", "password: Tu(lip7x9\n"], ["a.ts", `fetch("https://x.io/a?api_key=${S}")`], ["a.xml", "<password>Tulip7x9</password>"], ["web.config", '<add key="DbPassword" value="Tulip7x9" />'], ["c.json", `{"signing_key": "${S}"}`],
      ["a.php", "define('DB_PASSWORD', 'Tulip7x9');"], ["a.cs", 'var c = "Server=db;User=me;Password=Tulip7x9;";'], ["a.py", `os.environ["OPENAI_KEY"] = "${S}"`], ["a.ts", `appKey: "${S}"`], ["c.yml", `consumer_key: ${S}\n`], ["c.sh", "curl -s -u me:Tulip7x9 https://x.io\n"],
    ]) expect(up(f, s), `${f}: ${s.slice(0, 40)}`).toBe(false);
    for (const [f, s] of [
      ["c.json", '{"password":null,"token":"string"}'], ["docs.yml", "password: (optional)\n"], ["c.yml", "password: $DB_PASSWORD\npassword: $DB_PASSWORD1\n"], ["c.bat", "set password=%DB_PASS%\n"], ["a.ts", "const pass = passes.length\nconst bypass = { compass: true }\n"], ["a.md", "Basic authentication is on. The bearer of the ticket\n"], ["c.sh", "token=$(cat file)\n"], ["c.yml", "key_path: /home/alex/keys/main\nsecret_key_path: /home/alex/keys/main2\n"], ["a.tsx", '<li key="row-1">Password</li>'], ["a.php", "define('DB_PASSWORD', getenv('DB_PASSWORD'));"], ["c.sh", 'curl -u "$USER:$PASS" https://x.io\ncurl -u name:password https://x.io\n'], ["a.ts", 'const PRIMARY_KEY = "customer_id"\n'],
    ]) expect(up(f, s), `${f}: ${s.slice(0, 40)}`).toBe(true);
  });
});

describe("one left out leaves out only itself", () => {
  const files = { "a/config.json": "{\"same\":1}\n", "b/config.json": "{\"same\":1}\n", "c/config.json": "{\"same\":1}\n" };
  it("the same files you were shown beside it go up, and it can be brought back by itself", async () => {
    const a = whole("Home", files);
    await a.follow.look(G);
    const out = { "a/config.json": "out" as const };
    expect(await a.follow.look(G, out)).toMatchObject({ counts: { ordinary: 2, out: 1 } });
    expect(await a.follow.add([{ id: G, choices: out }])).toEqual({ ok: true });
    await a.sync();
    expect(hub.files("website")).toEqual(["b/config.json", "c/config.json"]);
    // Two of them out, one brought back.
    await a.follow.choose(G, { "b/config.json": "out" });
    await a.sync();
    expect(await a.follow.choose(G, { "a/config.json": "in" })).toEqual({ ok: true });
    await a.sync();
    await a.sync();
    expect(hub.files("website")).toContain("a/config.json");
    expect(await a.follow.look(G)).toMatchObject({ counts: { ordinary: 2, out: 1 } });
  });
  it("a copy made later is left out as well, and the screen says so before it's added", async () => {
    const a = whole("Home", files);
    const out = { "a/config.json": "out" as const };
    // (Never looked at before with nothing left out: nobody saw that the others would go up.)
    const l = await a.follow.look(G, out);
    expect(l).toMatchObject({ counts: { ordinary: 0, out: 3 } });
    await a.follow.add([{ id: G, choices: { ...out, "b/config.json": "in" } }]);
    await a.sync();
    expect(hub.files("website")).toEqual(["b/config.json"]);
    w(path.join(a.at, "later/copy.json"), files["a/config.json"]);
    await a.follow.look(G);
    await a.follow.look(G);
    await a.sync();
    expect(hub.files("website")).toEqual(["b/config.json"]);
  });
  it("brought back never opens what's private", async () => {
    const a = whole("Home", { ".env": "KEY=1\n", "x.md": "x\n" });
    await a.follow.add([{ id: G, choices: { ".env": "out" } }]);
    await a.sync();
    await a.follow.choose(G, { ".env": "in" });
    await a.sync();
    expect(hub.files("website")).toEqual(["x.md"]);
    expect(await a.follow.look(G)).toMatchObject({ counts: { private: 1, out: 0 } });
  });
});

describe("nothing gets stuck", () => {
  it("added while a chat works in it: what your other PC does next is only that", async () => {
    const a = whole("Home", { "keep.md": "k\n", "edit.md": "1\n", "mine.md": "1\n", "drop.md": "d\n" });
    a.working.push(a.at, G);
    await a.follow.add([add]);
    await a.sync();
    const b = whole("Laptop", null);
    await b.follow.place(G, path.join(b.home, "Documents"));
    await b.follow.view();
    if (!b.projects[0].folder) b.projects[0].folder = b.at;
    await b.sync();
    expect(b.ls()).toEqual(["drop.md", "edit.md", "keep.md", "mine.md"]);
    w(path.join(b.projects[0].folder!, "edit.md"), "from Laptop\n");
    fs.rmSync(path.join(b.projects[0].folder!, "drop.md"));
    await b.sync();
    w(path.join(a.at, "new.md"), "n\n");
    w(path.join(a.at, "mine.md"), "from Home\n");
    await a.sync();
    expect((await a.view()).ask ?? null).toBeNull();
    a.working.length = 0;
    await a.sync();
    await b.sync();
    for (const p of [a, b]) expect(p.ls()).toEqual(["edit.md", "keep.md", "mine.md", "new.md"]);
    expect(fs.readFileSync(path.join(a.at, "edit.md"), "utf8")).toBe("from Laptop\n");
    expect(fs.readFileSync(path.join(b.projects[0].folder!, "mine.md"), "utf8")).toBe("from Home\n");
  });
  it.each([[true], [false]])("saved again after its repository was deleted: the newest version keeps the name (made again by the PC with it: %s)", async (byNewest) => {
    const a = pc("Home");
    for (let i = 0; i < 6; i++) a.put(`f${i}.md`, `${i}\n`);
    await saved(a);
    await a.sync();
    const b = pc("Laptop");
    await b.sync();
    a.put("f0.md", "newest\n");
    await a.sync();
    gone("garden-plans");
    const [x, y] = byNewest ? [a, b] : [b, a];
    await x.sync({ again: true });
    await y.sync();
    await x.sync();
    await y.sync();
    for (const p of [a, b]) expect([p.read("f0.md"), p.ls().length]).toEqual(["newest\n", 6]);
  });
  it("saved again by a PC that was behind and had changed the file: both are kept", async () => {
    const a = pc("Home");
    for (let i = 0; i < 6; i++) a.put(`f${i}.md`, `${i}\n`);
    await saved(a);
    await a.sync();
    const b = pc("Laptop");
    await b.sync();
    a.put("f0.md", "newest from Home\n");
    await a.sync();
    b.put("f0.md", "Laptop's own\n");
    b.put("f1.md", "changed only there\n");
    gone("garden-plans");
    await b.sync({ again: true });
    await a.sync();
    await b.sync();
    for (const p of [a, b]) {
      expect(p.ls().length).toBe(7);
      expect(p.ls().filter((f) => f.startsWith("f0")).map(p.read).sort()).toEqual(["Laptop's own\n", "newest from Home\n"]);
      expect(p.read("f1.md")).toBe("changed only there\n");
    }
  });
  it("saved again after a change was undone: what was undone doesn't come back", async () => {
    const a = pc("Home");
    for (let i = 0; i < 6; i++) a.put(`f${i}.md`, `${i}\n`);
    await saved(a);
    await a.sync();
    const b = pc("Laptop");
    a.put("f0.md", "second\n");
    await a.sync();
    await b.sync();
    a.put("f0.md", "0\n");
    await a.sync();
    gone("garden-plans");
    await a.sync({ again: true });
    for (const p of [b, a, b]) await p.sync();
    for (const p of [a, b]) expect([p.read("f0.md"), p.ls().length]).toEqual(["0\n", 6]);
  });
  it.each(["HEAD", "config", "refs/heads/main", "refs/pigeon/next", "packed-refs"])("%s of Pigeon's own copies is zeros after a power cut: put right by itself", async (f) => {
    const a = whole("Home", { "x.md": "1\n", "Contract.pdf": "deal" });
    await a.follow.add([add]);
    await a.sync();
    const own = path.join(a.dir, "saved", fs.readdirSync(path.join(a.dir, "saved"))[0]);
    for (const d of [own, path.join(a.dir, "private.git")]) w(path.join(d, f), "\0".repeat(41));
    w(path.join(a.at, "x.md"), "22\n");
    w(path.join(a.at, "Contract.pdf"), "another deal");
    await a.sync();
    await a.sync();
    expect(await a.view()).toMatchObject({ state: "saved" });
    const b = pc("Laptop");
    expect(await b.project(G, path.join(b.home, "w")).sync()).toMatchObject({ did: "synced" });
    expect(fs.readFileSync(path.join(b.home, "w", "x.md"), "utf8") + fs.readFileSync(path.join(b.home, "w", "Contract.pdf"), "utf8")).toBe("22\nanother deal");
  });
  it.each(["the newest version's", "all"])("%s files inside Pigeon's own copies are zeros after a power cut: fetched afresh by itself", async (which) => {
    const a = pc("Home");
    a.put("x.md", "1\n");
    a.put("Contract.pdf", "deal");
    await saved(a);
    await a.sync();
    const b = pc("Laptop");
    await b.sync();
    a.put("y.md", "from Home\n");
    a.put("Later.pdf", "later");
    await a.sync();
    for (const own of [path.join(b.dir, "saved", fs.readdirSync(path.join(b.dir, "saved"))[0]), path.join(b.dir, "private.git")]) {
      const tip = git(own, "rev-parse", "refs/heads/main").trim();
      for (const e of fs.readdirSync(path.join(own, "objects"), { recursive: true, withFileTypes: true }) as fs.Dirent[]) {
        const f = path.join(e.parentPath, e.name);
        if (!e.isFile() || (which !== "all" && !f.endsWith(tip.slice(2)))) continue;
        fs.chmodSync(f, 0o644);
        fs.writeFileSync(f, Buffer.alloc(fs.statSync(f).size));
      }
    }
    b.put("x.md", "from Laptop\n");
    b.fresh();
    for (let i = 0; i < 2; i++) await b.sync();
    expect(await b.sync()).toMatchObject({ did: "synced" });
    await a.sync();
    for (const p of [a, b]) expect([p.ls(), p.read("x.md")]).toEqual([["Contract.pdf", "Later.pdf", "x.md", "y.md"], "from Laptop\n"]);
  });
  it.each(["twice", "copy"])("saved again by a PC that was behind (%s): the newest is never quietly replaced", async (how) => {
    const a = pc("Home");
    for (let i = 0; i < 4; i++) a.put(`f${i}.md`, `${i}\n`);
    await saved(a);
    await a.sync();
    const b = pc("Laptop");
    await b.sync();
    b.put("f0.md", "newest\n");
    await b.sync();
    gone("garden-plans");
    await a.sync({ again: true });
    if (how === "twice") {
      a.put("f1.md", "more\n");
      await a.sync();
      hub.repos.filter((r) => r.name.startsWith("garden-plans")).forEach((r) => gone(r.name));
      await a.sync({ again: true });
    } else fs.rmSync(path.join(b.dir, "saved"), { recursive: true, force: true });
    for (const p of [b, a, b]) await p.sync();
    for (const p of [a, b]) {
      const all = p.ls().filter((f) => f.startsWith("f0")).map(p.read);
      expect(all).toContain("newest\n");
      if (how === "twice") expect([p.read("f0.md"), p.read("f1.md"), p.ls().length]).toEqual(["newest\n", "more\n", 4]);
    }
  });
  it("its branch replaced by something else, long after it was saved again: both are kept", async () => {
    const a = pc("Home");
    for (let i = 0; i < 4; i++) a.put(`f${i}.md`, `${i}\n`);
    await saved(a);
    await a.sync();
    gone("garden-plans");
    await a.sync({ again: true });
    const r = hub.repos.find((x) => x.name.startsWith("garden-plans"))!;
    const wt = path.join(root, `wt-${randomBytes(3).toString("hex")}`);
    git(root, "init", "-q", "-b", "main", wt);
    w(path.join(wt, "f0.md"), "somebody else's\n");
    git(wt, "add", "-A");
    git(wt, "commit", "-qm", "x");
    git(wt, "push", "-qf", r.dir, "HEAD:main");
    expect(await a.sync()).toMatchObject({ ask: "again" });
    await a.sync({ again: true });
    expect(a.read("f0.md")).toBe("0\n");
    expect(a.ls().filter((f) => f.startsWith("f0")).map(a.read).sort()).toEqual(["0\n", "somebody else's\n"]);
  });
  it("wound back while another PC wrote on: both PCs' work is there, and nothing removed comes back", async () => {
    const a = pc("Home");
    for (let i = 0; i < 6; i++) a.put(`f${i}.md`, `${i}\n`);
    await saved(a);
    await a.sync();
    a.put("f0.md", "Home's newer\n");
    a.rm("f5.md");
    await a.sync();
    git(hub.repo("garden-plans").dir, "update-ref", "refs/heads/main", "refs/heads/main~1");
    const c = pc("Desk");
    await c.sync();
    c.put("f1.md", "Desk's\n");
    await c.sync();
    expect(await a.sync()).toMatchObject({ ask: "again" });
    await a.sync({ again: true });
    for (const p of [c, a]) await p.sync();
    for (const p of [a, c]) expect([p.read("f0.md"), p.read("f1.md"), p.ls().length]).toEqual(["Home's newer\n", "Desk's\n", 5]);
  });
  it("the private repository made again from two PCs at the same moment: both go on with one, with all of it", async () => {
    const a = pc("Home");
    await a.store.make();
    const b = pc("Laptop");
    await b.store.state();
    await a.store.write([{ kind: "k", id: "a", value: 1, expect: 0 }]);
    gone("pigeon-private");
    for (const p of [a, b]) {
      (p.store as unknown as { freshAt: number }).freshAt = 0;
      await p.store.state();
    }
    await Promise.all([a.store.mend(), b.store.mend()]);
    const again = async (p: typeof a) => (Object.assign(p.store as object, { freshAt: 0, lookedAt: 0 }), p.store.state());
    for (let i = 0; i < 2; i++) for (const p of [a, b]) expect(await again(p)).toBe("ready");
    expect(a.store.repo()!.id).toBe(b.store.repo()!.id);
    expect(await b.store.write([{ kind: "k", id: "b", value: 2, expect: 0 }])).toEqual({ ok: true });
    a.fresh();
    expect([...(await a.store.read("k")).keys()].sort()).toEqual(["a", "b"]);
  });
  it("a locked file GitHub hasn't got whole: a new PC gets the project without it, and it later", async () => {
    const a = pc("Home");
    a.put("p.md", "1\n");
    a.put("Contract.pdf", "deal");
    await saved(a);
    await a.sync();
    const wt = path.join(root, `wt-${randomBytes(3).toString("hex")}`);
    git(root, "clone", "-q", hub.repo("pigeon-private").dir, wt);
    for (const d of fs.readdirSync(wt)) if (!["README.md", "store.json", "keys", "s", ".git"].includes(d)) fs.rmSync(path.join(wt, d), { recursive: true });
    git(wt, "add", "-A");
    git(wt, "commit", "-qm", "x");
    git(wt, "push", "-q", "origin", "HEAD:main");
    const b = pc("Laptop");
    expect(await b.sync()).toMatchObject({ did: "waiting", took: 1 });
    expect(b.project().allHere()).toBe(true);
    await a.sync();
    expect(await b.sync()).toMatchObject({ did: "synced", took: 1, removed: 0 });
    expect(b.read("Contract.pdf")).toBe("deal");
  });
  it("only the capitals of a folder or a file changed: a rename, once, on every PC", async () => {
    const a = pc("Home");
    a.put("Docs/f.md", "1\n");
    a.put("Docs/g.md", "2\n");
    a.put("Readme.md", "r\n");
    a.put("Docs/diary.txt", "SECRETDIARY\n");
    await saved(a);
    await a.project().choose({ "Docs/diary.txt": "private" });
    await a.sync();
    const b = pc("Laptop");
    await b.sync();
    fs.renameSync(path.join(a.folder, "Docs"), path.join(a.folder, "docs"));
    fs.renameSync(path.join(a.folder, "Readme.md"), path.join(a.folder, "README.md"));
    const now = ["README.md", "docs/diary.txt", "docs/f.md", "docs/g.md"];
    expect(await a.sync()).toMatchObject({ did: "synced", took: 0 });
    expect(await b.sync()).toMatchObject({ did: "synced" });
    expect([a.ls(), b.ls()]).toEqual([now, now]);
    expect(hub.files("garden-plans")).toEqual(["README.md", "docs/f.md", "docs/g.md"]);
    expect(hub.everything("garden-plans")).not.toContain("SECRETDIARY");
    for (const p of [a, b, a, b]) expect(await p.sync()).toMatchObject({ did: "synced", up: 0, took: 0, removed: 0 });
    // Renamed on one and changed on the other.
    fs.renameSync(path.join(b.folder, "docs"), path.join(b.folder, "DOCS"));
    await b.sync();
    a.put("docs/f.md", "changed\n");
    for (const p of [a, b]) await p.sync();
    expect(a.ls()).toEqual(b.ls());
    expect(b.read("DOCS/f.md")).toBe("changed\n");
    expect([a.kept.list(ID).length, b.kept.list(ID).length]).toEqual([0, 1]);
  });
  it("the private repository is deleted: your yes makes it again, from any PC, and the others find it", async () => {
    const a = pc("Home");
    a.put("p.md", "1\n");
    a.put("Contract.pdf", "deal");
    a.put("film.bin", randomBytes(1_200_000));
    await saved(a);
    await a.sync();
    const b = pc("Laptop");
    await b.sync();
    b.put("p.md", "2\n");
    b.put("Later.pdf", "newer than what Home knows");
    await b.sync();
    gone("pigeon-private");
    expect(await a.sync()).toMatchObject({ did: "waiting", up: 0 });
    expect(a.store.lost).toBe("gone");
    a.fresh();
    expect(await a.store.state()).toBe("offline");
    expect(await a.store.mend()).toBe("ready");
    expect(await a.sync()).toMatchObject({ did: "synced" });
    // What only the other PC knew goes with it; nobody is asked twice.
    expect(await b.sync()).toMatchObject({ did: "synced", removed: 0 });
    expect(b.store.lost).toBeNull();
    await a.sync();
    const c = pc("Desk");
    await c.sync();
    for (const p of [a, b, c]) expect(p.ls()).toEqual(["Contract.pdf", "Later.pdf", "film.bin", "p.md"]);
    expect(fs.readFileSync(path.join(c.folder, "film.bin")).equals(fs.readFileSync(path.join(a.folder, "film.bin")))).toBe(true);
    expect(hub.repos.filter((r) => r.name.startsWith("pigeon-private")).length).toBe(1);
  });
  it("the private repository wound back or emptied: put right on your yes, and nothing newer is lost", async () => {
    const a = pc("Home");
    await a.store.make();
    for (let i = 0; i < 3; i++) await a.store.write([{ kind: "k", id: `x${i}`, value: i, expect: 0 }]);
    const b = pc("Laptop");
    await b.store.state();
    git(hub.repo("pigeon-private").dir, "update-ref", "refs/heads/main", "refs/heads/main~2");
    // (A PC that hadn't seen the newer ones writes on.)
    const c = pc("Desk");
    expect(await c.store.write([{ kind: "k", id: "c", value: "c", expect: 0 }])).toEqual({ ok: true });
    a.fresh();
    expect([await a.store.state(), a.store.lost]).toEqual(["offline", "changed"]);
    expect(await a.store.mend()).toBe("ready");
    expect([...(await a.store.read("k")).keys()].sort()).toEqual(["c", "x0", "x1", "x2"]);
    a.fresh();
    git(hub.repo("pigeon-private").dir, "update-ref", "-d", "refs/heads/main");
    expect(await a.store.state()).toBe("offline");
    expect(await a.store.mend()).toBe("ready");
    expect((await pc("New").store.read("k")).size).toBe(4);
  });
  it("signed in to another GitHub account: said so, and nothing is made there", async () => {
    const a = pc("Home");
    await a.store.make();
    const n = hub.repos.length;
    const other = hub.as("someone");
    Object.assign(a.gh, { user: other.user, request: other.request });
    const dir = hub.repo("pigeon-private").dir;
    fs.renameSync(dir, `${dir}x`); // (git can't see it either)
    a.fresh();
    expect(await a.store.state()).toBe("offline");
    expect([a.store.lost, a.store.problem]).toEqual([null, expect.stringMatching(/account this PC is signed in to/)]);
    expect(await a.store.mend()).toBe("offline");
    expect(hub.repos.length).toBe(n);
  });
  it("a project's repository is deleted: your yes saves it again, and the other PC goes on", async () => {
    const a = pc("Home");
    for (let i = 0; i < 6; i++) a.put(`f${i}.md`, `${i}\n`);
    await saved(a);
    await a.sync();
    const b = pc("Laptop");
    await b.sync();
    gone("garden-plans");
    expect(await a.sync()).toMatchObject({ did: "stopped", ask: "again", removed: 0 });
    expect(await a.sync({ again: true })).toMatchObject({ did: "synced", up: 6 });
    b.put("new.md", "n\n");
    expect(await b.sync()).toMatchObject({ did: "synced", removed: 0 });
    await a.sync();
    expect(a.ls()).toEqual(b.ls());
    expect(a.ls().length).toBe(7);
  });
  it("wound back: a yes on one PC is enough, and what was removed doesn't come back", async () => {
    const a = pc("Home");
    for (let i = 0; i < 6; i++) a.put(`f${i}.md`, `${i}\n`);
    await saved(a);
    await a.sync();
    a.put("f0.md", "new\n");
    await a.sync();
    const b = pc("Laptop");
    await b.sync();
    git(hub.repo("garden-plans").dir, "update-ref", "refs/heads/main", "refs/heads/main~1");
    expect(await a.sync({ again: true })).toMatchObject({ did: "synced" });
    a.rm("f3.md");
    await a.sync();
    expect(await b.sync()).toMatchObject({ did: "synced", removed: 1 });
    await a.sync();
    expect(a.has("f3.md")).toBe(false);
  });
  it("a .env that differs in a project with its own repository: the screen can ask", async () => {
    const a = whole("Home", { ".env": "A_KEY=1\n" }, "https://example.invalid/x");
    git(a.at, "init", "-q");
    await a.follow.add([add]);
    await a.follow.sync(G);
    const b = whole("Laptop", { ".env": "A_KEY=2\n" }, "https://example.invalid/x");
    git(b.at, "init", "-q");
    await b.sync();
    expect(await b.view()).toMatchObject({ state: "own", asks: [{ path: ".env" }] });
    expect(await b.follow.answer(G, ".env", "theirs")).toEqual({ ok: true });
    expect(fs.readFileSync(path.join(b.at, ".env"), "utf8")).toBe("A_KEY=1\n");
  });
  it("a locked file whose entry or bytes are damaged: saved again from a PC that has it", async () => {
    const a = pc("Home");
    a.put("Contract.pdf", "x1");
    a.put("Second.pdf", "x2");
    a.put("p.md", "1\n");
    await saved(a);
    await a.sync();
    const where = (a.store as unknown as { where(k: string, i: string): string }).where(`files:${ID}`, "Contract.pdf");
    const raw = ((await a.store.read(`files:${ID}`)).get("Second.pdf")!.value as { raw: { name: string } }).raw.name;
    const wt = path.join(root, `torn${Date.now()}`);
    git(root, "clone", "-q", hub.repo("pigeon-private").dir, wt);
    fs.writeFileSync(path.join(wt, where), "damaged");
    fs.rmSync(path.join(wt, "b", raw.slice(0, 2), raw));
    git(wt, "commit", "-qam", "x");
    git(wt, "push", "-q", "origin", "HEAD:main");
    // A new PC says what it can't have, and takes the rest.
    const b = pc("Laptop");
    const r = await b.sync();
    expect([r.did, r.cant.length, r.waiting.map((x) => x.path)]).toEqual(["waiting", 1, ["Second.pdf"]]);
    expect(b.ls()).toEqual(["p.md"]);
    // The one with missing bytes goes up again by itself; the damaged one when you say so.
    expect(await a.sync()).toMatchObject({ lost: ["Contract.pdf"] });
    expect(await a.sync({ choose: { "Contract.pdf": "mine" } })).toMatchObject({ did: "synced", lost: [] });
    expect(await b.sync()).toMatchObject({ did: "synced", cant: [] });
    expect(b.ls()).toEqual(a.ls());
    expect(hub.files("garden-plans")).toEqual(["p.md"]);
  });
  it("a yes to removing files is asked for once, also with a chat at work there, a dropped line, and locked files", async () => {
    const a = pc("Home");
    for (let i = 0; i < 8; i++) (a.put(`f${i}.md`, `${i}\n`), a.put(`d${i}.pdf`, `d${i}`));
    a.put("stay.md", "s\n");
    await saved(a);
    await a.sync();
    const b = pc("Laptop");
    await b.sync();
    for (let i = 0; i < 8; i++) (a.rm(`f${i}.md`), a.rm(`d${i}.pdf`));
    expect(await a.sync()).toMatchObject({ gone: 16, goneFrom: "here" });
    const r = hub.repo("garden-plans");
    hub.hook = (_m, u) => (u.includes(`/repositories/${r.id}`) && (hub.asked.filter((x) => x.includes(`/repositories/${r.id}`)).length > at + 1) ? { status: 500, json: {} } : undefined);
    const at = hub.asked.filter((x) => x.includes(`/repositories/${r.id}`)).length;
    expect(await a.sync({ allowGone: true })).toMatchObject({ did: "waiting" });
    hub.hook = null;
    expect(await a.sync()).toMatchObject({ did: "synced" });
    expect(hub.files("garden-plans")).toEqual(["stay.md"]);
    b.busy = true;
    expect(await b.sync()).toMatchObject({ did: "waiting", removed: 0 });
    a.put("stay.md", "s2\n");
    await a.sync();
    expect((await b.sync()).gone).toBeUndefined();
    b.busy = false;
    expect(await b.sync()).toMatchObject({ did: "synced", removed: 16 });
    expect(b.ls()).toEqual(["stay.md"]);
  });
  it("ten files that keep changing, locked ones too: they wait, and the rest goes at once", async () => {
    const a = pc("Home");
    a.put("plan.md", "1\n");
    a.put("Deal.pdf", "deal");
    for (let i = 0; i < 10; i++) (a.put(`log${i}.txt`, "x\n"), a.put(`log${i}.sqlite`, "x\n"));
    await saved(a);
    const p = a.project() as unknown as { sure(f: string, h: string): Promise<Buffer>; sync(): Promise<unknown> };
    const sure = p.sure.bind(p);
    p.sure = (f, h) => (f.startsWith("log") && fs.appendFileSync(path.join(a.folder, f), "y\n"), sure(f, h));
    expect(await p.sync()).toMatchObject({ did: "synced", up: 2 });
    expect(hub.files("garden-plans")).toEqual(["plan.md"]);
    expect([...(await a.store.read(`files:${ID}`)).keys()]).toEqual(["Deal.pdf"]);
    expect(await a.sync()).toMatchObject({ did: "synced", up: 20 });
  });
  it("a very big file that never made it, and is removed or left out: no PC waits for it any more", async () => {
    const a = pc("Home");
    a.put("p.md", "1\n");
    a.put("film.bin", randomBytes(1_200_000));
    a.put("film2.bin", randomBytes(1_200_000));
    await saved(a);
    hub.hook = (m, u) => (m === "POST" && /assets/.test(u) ? { status: 500, json: {} } : undefined);
    await a.sync();
    const b = pc("Laptop");
    expect((await b.sync()).coming.length).toBeGreaterThan(0);
    a.rm("film.bin");
    await a.project().choose({ "film2.bin": "out" });
    await a.sync();
    hub.hook = null;
    expect((await b.sync()).coming).toEqual([]);
  });
  it("one very big file that can't come doesn't hold up the rest", async () => {
    const a = pc("Home");
    a.put("film.bin", randomBytes(1_200_000));
    a.put("z.md", "z\n");
    await saved(a);
    await a.sync();
    hub.hook = (m, u) => (m === "GET" && /assets\//.test(u) ? { status: 500, json: {} } : undefined);
    const b = pc("Laptop");
    expect(await b.sync()).toMatchObject({ did: "waiting", took: 1, why: expect.stringMatching(/didn’t arrive/) });
    expect([b.has("z.md"), b.has("film.bin")]).toEqual([true, false]);
    hub.hook = null;
    expect(await b.sync()).toMatchObject({ did: "synced", took: 1 });
  });
  it("Pigeon's own copy of what GitHub has is damaged: fetched afresh", async () => {
    const a = pc("Home");
    a.put("p.md", "1\n");
    await saved(a);
    await a.sync();
    const b = pc("Laptop");
    await b.sync();
    const own = path.join(b.dir, "saved", fs.readdirSync(path.join(b.dir, "saved"))[0], "objects");
    for (const d of fs.readdirSync(own)) fs.rmSync(path.join(own, d), { recursive: true, force: true });
    a.put("p.md", "2\n");
    await a.sync();
    expect(await b.sync()).toMatchObject({ did: "synced", took: 1 });
    expect(b.read("p.md")).toBe("2\n");
  });
  it("a message waits for a long upload once, not each time", async () => {
    const a = whole("Home", { "x.md": "A\n" });
    await a.follow.add([add]);
    await a.follow.sync(G);
    let go = () => {};
    (a.follow as unknown as { running: Map<string, Promise<void>> }).running.set(G, new Promise<void>((r) => (go = r)));
    a.follow["get"](G).looked = 0;
    const took = async () => {
      const t = Date.now();
      await a.follow.before(G, 1000);
      return Date.now() - t;
    };
    expect(await took()).toBeGreaterThan(900);
    expect(await took()).toBeLessThan(300);
    go();
  });
});
