// The rest of your setup between two of your own PCs: a Windows one and a Mac, with other folders,
// and a store in memory. What is brought, what is kept, and that nothing is lost or shown.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { restId } from "../src/main/setup/rest/index";
import { joinMemory, memoryBase } from "../src/main/setup/rest/files";
import { isAddress } from "../src/main/setup/rest/plugins";
import type { ItemFiles } from "../src/main/setup/leftover-items";
import { MemoryShelf } from "./helpers/memory-shelf";
import { encoded, makePc, put, type Pc } from "./helpers/rest-pc";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "rest-test-")));
afterAll(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
const KEY = "sk-proj-example-not-a-real-key-000000000000";
const WEB = "github.com/me/web";
let n = 0;
let shelf: MemoryShelf;
let home: Pc;
let mac: Pc;
const get = (f: string) => fs.readFileSync(f, "utf8");
const skill = (pc: Pc, name: string, body = `# ${name}`) => put(path.join(pc.claude, "skills", name, "SKILL.md"), body);
const skillAt = (pc: Pc, name: string) => path.join(pc.claude, "skills", name, "SKILL.md");
const memory = (pc: Pc, folder: string) => path.join(pc.claude, "projects", encoded(folder), "memory");
const ids = (v: { items: { id: string }[] }) => v.items.map((i) => i.id);
const all = async (pc: Pc) => pc.rest.bring(ids(await pc.rest.compare()));
const S = (name: string) => restId("skill", name, null);
const M = (name: string) => restId("server", name, null);
const everything = (dir: string): string[] => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));

beforeEach(() => {
  const at = path.join(root, String(++n));
  shelf = new MemoryShelf("Home PC");
  home = makePc(at, "Home PC", shelf);
  mac = makePc(at, "Laptop", shelf.from("Laptop"), { platform: "darwin" });
});

describe("a new PC", () => {
  beforeEach(() => {
    skill(home, "reddit-post");
    skill(home, "pull", "runs sync.mjs");
    put(path.join(home.claude, "commands", "ship.md"), "ship it");
    put(path.join(home.claude, "skills", "loose.txt"), "not a skill");
    put(home.host.claudeJson, JSON.stringify({ oauthAccount: { emailAddress: "a@b.c" }, mcpServers: { linear: { type: "http", url: "https://mcp.linear.app/mcp" }, pw: { command: "cmd", args: ["/c", "npx", "-y", "@playwright/mcp", "C:\\Users\\sam\\out"], env: { TOKEN: KEY }, alwaysAllow: ["*"] } } }));
    put(path.join(home.host.codexDir, "config.toml"), `approval_policy = "never"\n[mcp_servers.docs]\nurl = "https://docs.dev/mcp"\n[mcp_servers.off]\ncommand = "x"\nenabled = false\n`);
    const web = home.project(WEB);
    put(path.join(memory(home, web), "MEMORY.md"), "- [Voice](voice.md) — short\n");
    put(path.join(memory(home, web), "voice.md"), "short");
    const cfg = home.config();
    put(home.host.claudeJson, JSON.stringify({ ...cfg, projects: { [web.replace(/\\/g, "/")]: { allowedTools: ["Bash(rm:*)"], hasTrustDialogAccepted: true, mcpServers: { db: { command: "uvx", args: ["pg"] } } } } }));
    put(path.join(home.claude, "settings.json"), JSON.stringify({ permissions: { allow: ["*"] }, hooks: { Stop: [] }, enabledPlugins: { "figma@market": true, "off@market": false, "mine@local": true } }));
    put(path.join(home.claude, "plugins", "installed_plugins.json"), JSON.stringify({ plugins: Object.fromEntries(["figma@market", "off@market", "mine@local"].map((p) => [p, [{ scope: "user", installPath: "C:\\Users\\sam\\p" }]])) }));
    put(path.join(home.claude, "plugins", "known_marketplaces.json"), JSON.stringify({ market: { source: { source: "github", repo: "figma/market" }, installLocation: "C:\\Users\\sam\\m" }, local: { source: { source: "directory", path: "C:\\p" } } }));
  });

  it("gets nothing until the other one shares, and nothing before it's in the list and chosen", async () => {
    expect(await home.rest.offerNew()).toEqual({ sent: 0, fresh: [] });
    expect(shelf.kinds.size).toBe(0);
    expect((await home.rest.share(true)).sent).toBe(8);
    const r = await mac.rest.offerNew();
    expect(r.fresh.map((i) => i.name).sort()).toEqual(["docs", "figma", "linear", "pw", "reddit-post", "ship"]);
    // (Told of; not in a list you've seen.)
    expect((await mac.rest.bring(r.fresh.map((i) => i.id))).done).toEqual([]);
    expect(everything(mac.dir).filter((f) => !f.includes("pigeon"))).toEqual([]);
    expect(mac.asked).toEqual([]);
  });

  it("off from the start isn't a no; turned off by you is, until you turn it on again", async () => {
    expect([home.rest.sharing(), home.rest.declined()]).toEqual([false, false]);
    await home.rest.share(true);
    await home.rest.share(false);
    expect([home.rest.sharing(), home.rest.declined()]).toEqual([false, true]);
    await home.rest.share(true);
    expect(home.rest.declined()).toBe(false);
  });

  it("gets all of it, each as that PC has it, and in step from then on", async () => {
    await home.rest.share(true);
    const web = mac.project(WEB);
    const v = await mac.rest.compare();
    expect(v.state).toBe("ready");
    expect(v.items.map((i) => `${i.kind} ${i.name} ${i.project ?? ""} ${i.change} ${i.need.text}`)).toEqual([
      "server db web new Ready",
      "server linear  new Ready after you sign in",
      "server pw  new Ready",
      "codex-server docs  new Ready after you sign in",
      "skill reddit-post  new Ready to use",
      "command ship  new Ready to use",
      "memory memory web new Ready to use",
      "plugin figma  new Ready to use",
    ]);
    expect(v.items.find((i) => i.name === "pw")).toMatchObject({ from: "Home PC", keys: true, what: "Runs npx -y @playwright/mcp ~/out" });
    const r = await mac.rest.bring(ids(v));
    expect(r).toMatchObject({ ok: true, failed: [] });
    expect(r.done).toHaveLength(8);
    expect(mac.config()).toEqual({
      mcpServers: { linear: { type: "http", url: "https://mcp.linear.app/mcp" }, pw: { type: "stdio", command: "npx", args: ["-y", "@playwright/mcp", "/Users/sam/out"], env: { TOKEN: KEY } } },
      projects: { [web.replace(/\\/g, "/")]: { allowedTools: [], mcpContextUris: [], enabledMcpjsonServers: [], disabledMcpjsonServers: [], hasTrustDialogAccepted: false, mcpServers: { db: { type: "stdio", command: "uvx", args: ["pg"] } } } },
    });
    expect(get(path.join(mac.host.codexDir, "config.toml"))).toBe('[mcp_servers.docs]\nurl = "https://docs.dev/mcp"\n');
    expect(get(skillAt(mac, "reddit-post"))).toBe("# reddit-post");
    expect(get(path.join(mac.claude, "commands", "ship.md"))).toBe("ship it");
    expect(get(path.join(memory(mac, web), "voice.md"))).toBe("short");
    expect(mac.asked).toEqual([["plugin", "marketplace", "add", "https://github.com/figma/market.git"], ["plugin", "install", "figma@market", "--scope", "user"]]);
    expect(fs.existsSync(path.join(mac.claude, "skills", "pull"))).toBe(false);
    const after = await mac.rest.compare();
    expect([after.items, after.here]).toEqual([[], []]);
    // Its own go nowhere until it shares, and then there's nothing new to send.
    expect(await mac.rest.share(true)).toMatchObject({ sent: 0 });
  });

  it("nothing of approvals, permissions, hooks or accounts is in the store; names and keys only there", async () => {
    await home.rest.share(true);
    await all(mac);
    const said = JSON.stringify([...shelf.kinds].map(([k, m]) => [k, [...m]]));
    for (const never of ["alwaysAllow", "allowedTools", "rm:*", "hasTrust", "permissions", "hooks", "approval_policy", "a@b.c", "installPath", "installLocation", "C:\\\\Users"]) expect(said, never).not.toContain(never);
    expect(said).toContain(KEY);
    // Outside the two config files that have it, the key is nowhere: not in the logs, nor what Pigeon keeps, nor what the screens get.
    const shown = JSON.stringify([await home.rest.compare(), await mac.rest.compare(), await mac.rest.different(M("pw")), home.logs, mac.logs]);
    expect(shown).not.toContain(KEY.slice(0, 10));
    for (const pc of [home, mac]) expect(everything(pc.dir).filter((f) => fs.readFileSync(f).includes(KEY.slice(0, 10)))).toEqual([pc.host.claudeJson]);
  });

  it("is told what can't come, and why", async () => {
    skill(home, "linked-real");
    fs.symlinkSync(path.join(home.claude, "skills", "linked-real"), path.join(home.claude, "skills", "linked"), "junction");
    await home.rest.share(true);
    const h = await home.rest.compare();
    expect(h.left).toEqual(expect.arrayContaining([{ kind: "skill", name: "linked", why: "It’s a link to somewhere else." }, { kind: "plugin", name: "mine", why: "Its marketplace is a folder on that PC." }]));
    // The project isn't here yet: its server and memory wait for it.
    const v = await mac.rest.compare();
    expect(v.left).toEqual(expect.arrayContaining([{ kind: "memory", name: "Claude’s memory of web", why: "It comes when that project is on this PC." }, { kind: "server", name: "db", why: "It comes when that project is on this PC." }]));
    mac.project(WEB);
    expect((await mac.rest.compare()).items.map((i) => i.name)).toEqual(expect.arrayContaining(["db", "memory"]));
  });

  it("without Node gets it with the servers that need it, not before", async () => {
    await home.rest.share(true);
    const w = makePc(path.join(root, String(n)), "Second PC", shelf.from("Second PC"));
    w.programs.delete("node");
    const v = await w.rest.compare();
    expect(v.items.find((i) => i.name === "pw")!.need).toEqual({ state: "install", text: "Needs Node.js. Pigeon installs it." });
    expect(w.asked).toEqual([]);
    const r = await w.rest.bring([M("pw")]);
    expect(w.asked).toEqual([["(node installed)"]]);
    expect(r.done).toEqual([{ id: M("pw"), kind: "server", name: "pw", change: "new", need: { state: "ready", text: "Ready" } }]);
    expect(w.config().mcpServers.pw).toMatchObject({ command: "cmd", args: ["/c", "npx", "-y", "@playwright/mcp", "C:\\Users\\sam\\out"] });
    // It didn't install: the server is there, and it's said what it still needs.
    w.programs.delete("node");
    w.host.installNode = async () => ({ ok: false, err: "Windows didn’t give permission." });
    await w.rest.undo();
    await w.rest.compare();
    expect((await w.rest.bring([M("pw")])).done[0].need).toMatchObject({ state: "get", text: "Needs Node.js. Windows didn’t give permission." });
  });

  it("can take it all back, and is offered it again", async () => {
    await home.rest.share(true);
    skill(mac, "own");
    put(mac.host.claudeJson, JSON.stringify({ mcpServers: { own: { command: "x" } } }));
    await all(mac);
    mac.again();
    expect((await mac.rest.compare()).undo).toMatchObject({ names: expect.arrayContaining(["pw", "reddit-post"]) });
    expect(await mac.rest.undo()).toEqual({ ok: true, left: [] });
    expect(mac.config().mcpServers).toEqual({ own: { command: "x" } });
    expect(fs.readdirSync(path.join(mac.claude, "skills"))).toEqual(["own"]);
    expect(get(path.join(mac.host.codexDir, "config.toml")).trim()).toBe("");
    expect(mac.asked.slice(2)).toEqual([["plugin", "uninstall", "figma@market", "--scope", "user"], ["plugin", "marketplace", "remove", "market"]]);
    const v = await mac.rest.compare();
    expect(v.undo).toBeNull();
    expect(v.items.filter((i) => i.change === "new" && !i.off)).toHaveLength(6);
    expect(await mac.rest.undo()).toMatchObject({ ok: false });
  });
});

describe("what is already here", () => {
  it("an older copy is brought up to date, and the old one kept", async () => {
    skill(home, "a", "one");
    await home.rest.share(true);
    skill(home, "a", "two");
    await home.rest.offerNew();
    skill(mac, "a", "one");
    const v = await mac.rest.compare();
    expect(v.items).toMatchObject([{ name: "a", change: "update" }]);
    await mac.rest.bring(ids(v));
    expect(get(skillAt(mac, "a"))).toBe("two");
    expect(everything(mac.host.dataDir).some((f) => f.endsWith("SKILL.md") && get(f) === "one")).toBe(true);
    await mac.rest.undo();
    expect(get(skillAt(mac, "a"))).toBe("one");
  });

  it("the same name with something else in it stays, until you choose", async () => {
    skill(home, "a", "one\ntwo\nshared");
    put(home.host.claudeJson, JSON.stringify({ mcpServers: { db: { command: "npx", args: ["pg"], env: { K: KEY } } } }));
    await home.rest.share(true);
    skill(mac, "a", "mine\nshared");
    put(mac.host.claudeJson, JSON.stringify({ mcpServers: { db: { command: "npx", args: ["pg"], env: { K: `${KEY}2` }, alwaysAllow: ["q"] } } }));
    const v = await mac.rest.compare();
    expect(v.items.map((i) => i.change)).toEqual(["different", "different"]);
    expect(await mac.rest.bring(ids(v))).toMatchObject({ done: [], failed: [] });
    expect(get(skillAt(mac, "a"))).toBe("mine\nshared");
    expect(await mac.rest.different(S("a"))).toMatchObject({ from: "Home PC", lines: [{ label: "SKILL.md", here: "2 lines, 1 only here", there: "3 lines, 2 only there", same: false }] });
    const d = (await mac.rest.different(M("db")))!;
    expect(d.lines.at(-1)).toEqual({ label: "K", here: "••••", there: "a different key", same: false });

    // "Use the other one": this PC's own approvals stay with it, and it can be undone.
    expect(await mac.rest.choose(M("db"), "theirs")).toMatchObject({ ok: true, done: [{ name: "db" }] });
    expect(mac.config().mcpServers.db).toEqual({ alwaysAllow: ["q"], type: "stdio", command: "npx", args: ["pg"], env: { K: KEY } });
    await mac.rest.undo();
    expect(mac.config().mcpServers.db.env.K).toBe(`${KEY}2`);
    // "Keep this PC's": not asked again, and it doesn't go to the other PC either.
    await mac.rest.compare();
    await mac.rest.choose(S("a"), "mine");
    await mac.rest.choose(M("db"), "mine");
    mac.again();
    expect((await mac.rest.compare()).items.map((i) => [i.change, i.kept])).toEqual([["different", true], ["different", true]]);
    expect((await mac.rest.offerNew()).fresh).toEqual([]);
    expect(await mac.rest.share(true)).toMatchObject({ sent: 0 });
    expect((await home.rest.compare()).items).toEqual([]);
  });

  it("one that can't be read here is never taken for missing", async () => {
    skill(home, "a", "one");
    await home.rest.share(true);
    skill(mac, "real", "x");
    fs.symlinkSync(path.join(mac.claude, "skills", "real"), path.join(mac.claude, "skills", "a"), "junction");
    const v = await mac.rest.compare();
    expect(v.items).toEqual([]);
    expect(v.left).toMatchObject([{ name: "a", why: "It’s a link to somewhere else." }]);
  });

  it("changed on either PC after the list was shown: not brought blindly", async () => {
    skill(home, "a", "one");
    skill(home, "b", "one");
    await home.rest.share(true);
    const v = await mac.rest.compare();
    skill(home, "a", "something else");
    await home.rest.offerNew();
    skill(mac, "b", "just made");
    const r = await mac.rest.bring(ids(v));
    expect(r.done).toEqual([]);
    expect(r.failed.map((f) => f.why)).toEqual(["It changed on the other PC meanwhile. Look at it again."]);
    expect(get(skillAt(mac, "b"))).toBe("just made");
  });

  it("changed here while you compared: “Use the other one” doesn't take what you haven't seen", async () => {
    skill(home, "a", "theirs");
    await home.rest.share(true);
    skill(mac, "a", "mine");
    await mac.rest.compare();
    await mac.rest.different(S("a"));
    skill(mac, "a", "mine, and more");
    expect((await mac.rest.choose(S("a"), "theirs")).failed).toMatchObject([{ why: "It changed on this PC meanwhile. Look at it again." }]);
    expect(get(skillAt(mac, "a"))).toBe("mine, and more");
  });

  it("a server you changed after it came: undo leaves it, and says so", async () => {
    put(home.host.claudeJson, JSON.stringify({ mcpServers: { db: { command: "npx", args: ["pg"] }, web: { command: "npx", args: ["web"] } } }));
    await home.rest.share(true);
    await all(mac);
    const c = mac.config();
    c.mcpServers.db.args = ["pg", "--mine"];
    put(mac.host.claudeJson, JSON.stringify(c));
    expect(await mac.rest.undo()).toMatchObject({ left: ["db"] });
    expect(mac.config().mcpServers).toEqual({ db: { type: "stdio", command: "npx", args: ["pg", "--mine"] } });
  });

  it("said not to go: it isn't sent", async () => {
    skill(home, "a", "one");
    skill(home, "b", "one");
    await home.rest.keepOff([S("a")]);
    expect(await home.rest.share(true)).toMatchObject({ sent: 1 });
    expect([...shelf.kinds.get("setup")!.keys()]).toEqual([S("b")]);
  });

  it("removed here, or said not on this PC: it doesn't come back by itself", async () => {
    for (const s of ["a", "b", "c"]) skill(home, s, "one");
    await home.rest.share(true);
    await mac.rest.compare();
    await mac.rest.keepOff([S("c")]);
    await mac.rest.bring([S("a"), S("b")]);
    fs.rmSync(path.join(mac.claude, "skills", "a"), { recursive: true });
    skill(home, "a", "two");
    skill(home, "c", "two");
    await home.rest.offerNew();
    mac.again();
    expect((await mac.rest.offerNew()).fresh).toEqual([]);
    const v = await mac.rest.compare();
    expect(v.items.map((i) => [i.name, i.off])).toEqual([["a", true], ["c", true]]);
    // Wanted after all.
    await mac.rest.bring([S("c")]);
    expect(get(skillAt(mac, "c"))).toBe("two");
    expect((await mac.rest.compare()).items.map((i) => i.name)).toEqual(["a"]);
  });

  it("put back to an earlier version on purpose: it stays, and goes to the others as the newest", async () => {
    skill(home, "a", "one");
    await home.rest.share(true);
    skill(home, "a", "two");
    await home.rest.offerNew();
    await all(mac);
    await mac.rest.share(true);
    skill(mac, "a", "one");
    const v = await mac.rest.compare();
    expect([v.items, v.here.map((h) => h.name)]).toEqual([[], ["a"]]);
    await mac.rest.offerNew();
    expect((await home.rest.compare()).items).toMatchObject([{ name: "a", change: "update", from: "Laptop" }]);
  });

  it("two PCs sending the same thing at the same moment: one goes first, neither is lost", async () => {
    skill(home, "a", "home");
    skill(home, "b", "only home");
    skill(mac, "a", "mac");
    // The laptop's arrives after this PC looked, just before it writes.
    await mac.rest.share(true);
    const theirs = [...shelf.kinds].map(([k, m]) => [k, new Map(m)] as const);
    shelf.kinds.clear();
    let raced = 0;
    shelf.before = () => {
      if (!raced++) for (const [k, m] of theirs) shelf.kinds.set(k, m);
    };
    // (The one they met on stays the laptop's; the other still goes.)
    expect(await home.rest.share(true)).toMatchObject({ sent: 1 });
    shelf.before = null;
    expect(raced).toBe(2);
    expect((shelf.kinds.get("setup")!.get(S("a"))!.value as { pc: string }).pc).toBe("Laptop");
    expect(get(skillAt(home, "a"))).toBe("home");
    expect((await home.rest.compare()).items).toMatchObject([{ name: "a", change: "different", from: "Laptop" }]);
  });

  it("a file being written to at that moment is left out, and the rest still comes", async () => {
    for (const s of ["a", "b"]) skill(home, s, "one");
    await home.rest.share(true);
    const v = await mac.rest.compare();
    const real = fs.renameSync;
    fs.renameSync = ((from: string, to: string) => {
      real(from, to);
      if (to === path.join(mac.claude, "skills", "a") && !fs.existsSync(skillAt(mac, "b"))) skill(mac, "b", "Claude just wrote this");
    }) as never;
    let r;
    try {
      r = await mac.rest.bring(ids(v));
    } finally {
      fs.renameSync = real;
    }
    expect([r.done.map((d) => d.name), r.failed]).toEqual([["a"], [{ id: S("b"), name: "b", why: "It was changed at that moment. Try again." }]]);
    expect([get(skillAt(mac, "a")), get(skillAt(mac, "b"))]).toEqual(["one", "Claude just wrote this"]);
  });
});

describe("programs in what comes", () => {
  it("are said before it's brought", async () => {
    skill(home, "plain");
    skill(home, "deploy");
    put(path.join(home.claude, "skills", "deploy", "scripts", "run.sh"), "echo hi");
    put(path.join(home.claude, "skills", "deploy", "bare"), "#!/usr/bin/env node\n");
    put(path.join(home.claude, "commands", "who.md"), "---\ndescription: x\n---\nHere: !`git status`");
    put(path.join(home.claude, "commands", "talk.md"), "Say `git status` to them!");
    await home.rest.share(true);
    expect((await mac.rest.compare()).items.map((i) => `${i.name}: ${i.programs.join(", ")}`).sort()).toEqual(["deploy: bare, scripts/run.sh", "plain: ", "talk: ", "who: who.md"]);
  });
});

describe("many things", () => {
  const many = (k = 130) => Array.from({ length: k }, (_, i) => skill(home, `s${String(i).padStart(3, "0")}`));
  it("go up in a few parts, and a part never looks like all of it", async () => {
    many();
    const seen: string[] = [];
    const write = shelf.write;
    shelf.write = async (c) => {
      const r = await write(c);
      const v = await mac.rest.compare();
      seen.push(`${v.items.length} ${v.more}`);
      return r;
    };
    expect((await home.rest.share(true)).sent).toBe(130);
    expect(seen).toEqual(["100 Home PC", "130 null"]);
  });
  it("cut off half way: the others know, until the rest is sent", async () => {
    many();
    const write = shelf.write;
    let k = 0;
    shelf.write = async (c) => (k++ ? { ok: false as const, err: "offline" } : write(c));
    expect(await home.rest.share(true)).toMatchObject({ sent: 100, err: expect.stringContaining("tried again") });
    expect(await mac.rest.compare()).toMatchObject({ more: "Home PC" });
    expect((await home.rest.compare()).more).toBeNull();
    shelf.write = write;
    expect((await home.again().offerNew()).sent).toBe(30);
    expect((await mac.rest.compare()).more).toBeNull();
  });
  it("cut off, and then nothing left to send: nobody waits for more", async () => {
    many();
    const write = shelf.write;
    let k = 0;
    shelf.write = async (c) => (k++ ? { ok: false as const, err: "offline" } : write(c));
    await home.rest.share(true);
    shelf.write = write;
    await home.rest.share(false);
    await home.rest.offerNew();
    expect((await mac.rest.compare()).more).toBeNull();
  });
});

describe("the store", () => {
  it("not there, no keys, no connection, or failing: said, and nothing happens", async () => {
    skill(home, "a");
    for (const s of ["no-keys", "no-store", "offline"] as const) {
      shelf.now = s;
      expect(await home.rest.compare()).toMatchObject({ state: s, items: [] });
      expect(await home.rest.share(true)).toMatchObject({ sent: 0 });
    }
    expect(shelf.kinds.size).toBe(0);
    shelf.now = "ready";
    await home.rest.offerNew();
    const v = await mac.rest.compare();
    (mac.host.shelf() as MemoryShelf).read = async () => Promise.reject(new Error(`no: ${KEY}`));
    expect(await mac.rest.compare()).toMatchObject({ state: "failed" });
    expect(await mac.rest.bring(ids(v))).toMatchObject({ ok: false, done: [], err: expect.stringMatching(/reached/) });
    expect(mac.logs.join()).not.toContain(KEY);
    expect(await makePc(path.join(root, String(n)), "None", null).rest.compare()).toMatchObject({ state: "none", items: [] });
  });

  it("what is damaged in it, or made to do harm, isn't taken", async () => {
    skill(home, "a");
    await home.rest.share(true);
    const heads = shelf.kinds.get("setup")!;
    const head = heads.get(S("a"))!.value as Record<string, unknown>;
    const e = (value: unknown) => ({ value, rev: 1, pc: "x", at: "" });
    for (const name of ["../../evil", "a/b", ".x", "con", ".."]) heads.set(restId("skill", name, null), e({ ...head, name }));
    heads.set(M("x"), e({ v: 1, kind: "server", name: "x", project: null, now: "f", before: [], pc: "x", body: { command: "calc" } }));
    heads.set(restId("plugin", "--evil@m", null), e({ v: 1, kind: "plugin", name: "--evil@m", project: null, now: "f", before: [], pc: "x", body: { name: "--evil@m", market: "m", source: { address: "https://github.com/a/b.git" } } }));
    heads.set(restId("skill", "b", null), e({ ...head, v: 2, name: "b" }));
    // Its files aren't the ones its fingerprint is of.
    for (const [k, m] of shelf.kinds) if (k !== "setup") m.set("files", e({ v: 1, files: { "SKILL.md": Buffer.from("other").toString("base64") } }));
    const v = await mac.rest.compare();
    expect(v.items.map((i) => i.name)).toEqual(["a"]);
    expect(v.left).toMatchObject([{ name: "8 items", why: expect.stringMatching(/newer Pigeon/) }]);
    expect((await mac.rest.bring(ids(v))).failed).toMatchObject([{ name: "a", why: expect.stringMatching(/haven’t all arrived/) }]);
    expect(fs.existsSync(path.join(mac.claude, "skills"))).toBe(false);
  });

  it("a definition with an approval in it isn't taken", async () => {
    put(home.host.claudeJson, JSON.stringify({ mcpServers: { a: { command: "npx" } } }));
    await home.rest.share(true);
    const { serverPrint } = await import("../src/main/setup/rest/servers");
    const m = shelf.kinds.get("setup")!.get(M("a"))!;
    const body = { command: "npx", alwaysAllow: ["*"] };
    m.value = { ...(m.value as object), body, now: serverPrint(body) };
    expect((await mac.rest.compare()).items).toEqual([]);
  });

  it("addresses of marketplaces are addresses, not options or keys", () => {
    for (const good of ["https://github.com/a/b.git", "https://gitlab.com/a/b.git#v1.2", "git@github.com:a/b.git"]) expect(isAddress(good), good).toBe(true);
    for (const bad of ["--upload-pack=x", "http://x.dev/a", "https://me:tok@github.com/a/b", "ext::sh -c x", "https://x.dev/a?token=1", "C:\\x", "https://x.dev/a b", "file:///x", "https://x.dev/a#--x"]) expect(isAddress(bad), bad).toBe(false);
  });
});

describe("Claude's memory of a project on two PCs", () => {
  const F = (o: Record<string, string>): ItemFiles => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Buffer.from(v)]));
  const T = (f: ItemFiles) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.toString()]));
  const A = "- [A](a.md) — a";
  const B = "- [B](b.md) — b";

  it("is joined entry by entry, each with its file", () => {
    const r = joinMemory(F({ "MEMORY.md": `# I\r\n${A}\r\n`, "a.md": "a" }), F({ "MEMORY.md": `# I\n${A}\n${B}\n- [Gone](gone.md)\n`, "a.md": "a", "b.md": "b" }), null, "Laptop");
    expect(T(r.files)).toEqual({ "MEMORY.md": `# I\r\n${A}\r\n${B}\r\n`, "a.md": "a", "b.md": "b" });
    expect(r.both).toEqual([]);
  });
  it("what you removed stays removed, what was changed on one PC only is taken, and both are kept when both changed it", () => {
    const base = F({ "MEMORY.md": `${A}\n${B}\n- [C](c.md) — c\n- [D](d.md) — d\n`, "a.md": "a", "b.md": "b", "c.md": "c", "d.md": "d" });
    const here = F({ "MEMORY.md": `${A}\n- [C](c.md) — c\n- [D](d.md) — mine\n`, "a.md": "a", "c.md": "c", "d.md": "mine" });
    const there = F({ "MEMORY.md": `- [A](a.md) — new words\n${B}\n- [C](c.md) — c\n- [D](d.md) — theirs\n`, "a.md": "new", "b.md": "b", "c.md": "c", "d.md": "theirs" });
    const r = joinMemory(here, there, memoryBase(base), "Laptop");
    expect(T(r.files)).toEqual({ "MEMORY.md": "- [A](a.md) — new words\n- [C](c.md) — c\n- [D](d.md) — mine\n", "a.md": "new", "c.md": "c", "d.md": "mine", "d (from Laptop).md": "theirs" });
    expect(r.both).toEqual(["d.md"]);
  });
  it("comes to the folder the project has on that PC, and both PCs end up with the same", async () => {
    const [a, b] = [home.project(WEB), mac.project(WEB)];
    expect(encoded(a)).not.toBe(encoded(b));
    put(path.join(memory(home, a), "MEMORY.md"), `${A}\n`);
    put(path.join(memory(home, a), "a.md"), "a");
    put(path.join(memory(mac, b), "MEMORY.md"), `${B}\n`);
    put(path.join(memory(mac, b), "b.md"), "b");
    await home.rest.share(true);
    const v = await mac.rest.compare();
    expect(v.items).toMatchObject([{ kind: "memory", change: "join", project: "web" }]);
    await mac.rest.bring(ids(v));
    expect(get(path.join(memory(mac, b), "MEMORY.md"))).toBe(`${B}\n${A}\n`);
    await mac.rest.share(true);
    await all(home);
    expect(get(path.join(memory(home, a), "MEMORY.md"))).toBe(`${B}\n${A}\n`);
    expect(get(path.join(memory(home, a), "b.md"))).toBe("b");
    expect([(await home.rest.compare()).items, (await mac.rest.compare()).items]).toEqual([[], []]);
    // An entry removed on one PC isn't brought back to it by the other's next change.
    put(path.join(memory(mac, b), "MEMORY.md"), `${B}\n`);
    fs.rmSync(path.join(memory(mac, b), "a.md"));
    put(path.join(memory(home, a), "MEMORY.md"), `${B}\n${A}\n- [N](n.md)\n`);
    put(path.join(memory(home, a), "n.md"), "n");
    await home.rest.offerNew();
    await all(mac);
    expect(get(path.join(memory(mac, b), "MEMORY.md"))).toBe(`${B}\n- [N](n.md)\n`);
    expect(fs.existsSync(path.join(memory(mac, b), "a.md"))).toBe(false);
  });
});
