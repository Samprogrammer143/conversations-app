// MCP servers between two PCs: one plain form, keys never shown, and the config files they're written in.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { claudeServers, readClaude, readCodex, writeClaude, writeCodex } from "../src/main/setup/rest/config-files";
import { maskArgs, maskUrl } from "../src/main/setup/rest/masks";
import { compareServers, hasKeys, needOf, pick, plainOf, serverPrint, toLocal, whatItDoes, type Def, type Place, type Provider } from "../src/main/setup/rest/servers";
import { parseToml, tomlValue } from "../src/main/setup/rest/toml";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "rest-servers-test-"));
afterAll(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
let n = 0;
let dir = "";
beforeEach(() => void fs.mkdirSync((dir = path.join(root, String(++n))), { recursive: true }));
const win: Place = { home: "C:\\Users\\Sam Can", platform: "win32", env: { PATH: "C:\\node" }, exists: (p) => /node\.exe$|uv(x)?\.exe$/.test(p) };
const mac: Place = { home: "/Users/sam", platform: "darwin", env: {}, exists: () => true };
const KEY = "sk-proj-example-not-a-real-key-000000000000";

describe("a server's plain form", () => {
  const same = (a: Def, b: Def, p: Provider = "claude") => expect(serverPrint(plainOf(p, a, win))).toBe(serverPrint(plainOf(p, b, mac)));
  it("is the same for a Windows PC and a Mac that have the same server", () => {
    same({ type: "stdio", command: "cmd", args: ["/c", "npx", "-y", "@playwright/mcp"], env: {} }, { command: "npx", args: ["-y", "@playwright/mcp"] });
    same({ command: "cmd.exe", args: ["/C", "npx -y @playwright/mcp"] }, { command: "npx", args: ["-y", "@playwright/mcp"] });
    same({ command: "npx.cmd", args: ["-y", "x"] }, { command: "npx", args: ["-y", "x"], type: "stdio" });
    same({ command: "C:\\Users\\Sam Can\\bin\\srv", args: ["--dir=c:\\users\\sam can\\Documents\\x"], env: { B: "1", A: "2" } }, { command: "/Users/sam/bin/srv", args: ["--dir=/Users/sam/Documents/x"], env: { A: "2", B: "1" } });
    same({ type: "http", url: "https://mcp.linear.app/mcp" }, { url: "https://mcp.linear.app/mcp" });
    same({ url: "https://x.dev/mcp", http_headers: { A: "b" } }, { url: "https://x.dev/mcp", http_headers: { A: "b" }, args: [] }, "codex");
  });
  it("isn't for others that only look alike", () => {
    const print = (d: Def, at = mac) => serverPrint(plainOf("claude", d, at));
    expect(print({ command: "npx", args: ["a", "b"] })).not.toBe(print({ command: "npx", args: ["a b"] }));
    expect(print({ command: "npx", args: ["/Users/samantha/x"] })).not.toBe(print({ command: "npx", args: ["/Users/sam/x"] }));
    expect(plainOf("claude", { command: "x", args: ["/Users/samantha/x", "/mnt/Users/sam/x"] }, mac).args).toEqual(["/Users/samantha/x", "/mnt/Users/sam/x"]);
  });
  it("comes to the other PC as that one writes it, and is the same one there", () => {
    const d: Def = { command: "cmd", args: ["/c", "npx", "-y", "srv", "--root", "C:\\Users\\Sam Can\\Documents\\my notes", "--db=file:///C:/Users/Sam Can/a.db"], env: { P: "C:\\Users\\Sam Can\\bin;C:\\Users\\Sam Can\\b" } };
    const plain = plainOf("claude", d, win);
    expect(JSON.stringify(plain)).not.toMatch(/Sam Can/);
    expect(toLocal("claude", plain, mac)).toEqual({ def: { type: "stdio", command: "npx", args: ["-y", "srv", "--root", "/Users/sam/Documents/my notes", "--db=file:////Users/sam/a.db"], env: { P: "/Users/sam/bin;/Users/sam/b" } } });
    const back = toLocal("claude", plain, win) as { def: Def };
    expect(back.def).toEqual({ ...d, type: "stdio" });
    for (const at of [win, mac]) for (const p of ["claude", "codex"] as const) expect(serverPrint(plainOf(p, (toLocal(p, plainOf(p, d, win), at) as { def: Def }).def, at))).toBe(serverPrint(plainOf(p, d, win)));
  });
  it("keeps ${VAR} as it was written, never what it stands for", () => {
    const d = { command: "npx", args: ["${ROOT:-/x}"], env: { K: "${MY_KEY}" } };
    const plain = plainOf("claude", d, { ...win, env: { MY_KEY: KEY, ROOT: "r" } });
    expect((toLocal("claude", plain, { ...mac, env: { MY_KEY: KEY } }) as { def: Def }).def).toMatchObject(d);
    expect(JSON.stringify(plain)).not.toContain(KEY);
  });
  it("is only the definition: no approvals, permissions or tools turned off", () => {
    expect(pick("claude", { command: "x", alwaysAllow: ["*"], autoApprove: true, trust: true, disabled: false, hooks: {} })).toEqual({ command: "x" });
    expect(pick("codex", { command: "x", enabled_tools: ["a"], default_tools_approval_mode: "approve", tools: { a: { approval_mode: "approve" } } })).toEqual({ command: "x" });
    for (const bad of [null, "x", {}, { command: 1 }, { command: "x", args: "y" }, { command: "x", args: [1] }, { url: "u", headers: { a: {} } }]) expect(pick("claude", bad), JSON.stringify(bad)).toBeNull();
  });
  it("isn't brought where it can't be run as it was meant", () => {
    expect(toLocal("claude", plainOf("claude", { command: "cmd", args: ["/c", "dir & npx x"] }, win), mac)).toEqual({ why: "It works only on Windows." });
    expect(toLocal("claude", { command: "npx", args: ["-y", "mcp-remote", "https://x.dev/?a=1&b=2"] }, win)).toMatchObject({ why: expect.stringMatching(/Windows/) });
    // (A real program takes them as they are.)
    expect(toLocal("claude", { command: "uvx", args: ["a&b"] }, win)).toEqual({ def: { type: "stdio", command: "uvx", args: ["a&b"] } });
  });
});

describe("what a server needs", () => {
  const need = (d: Def, have: string[] = [], at: Place = { ...win, exists: () => false }, install = true) => needOf(d, at, (p) => (have.includes(p) ? p : null), "PC", install);
  it("is said in words", () => {
    expect(need({ command: "cmd", args: ["/c", "npx", "x"] })).toEqual({ state: "install", text: "Needs Node.js. Pigeon installs it." });
    expect(need({ command: "npx" }, [], undefined, false)).toMatchObject({ state: "get", text: "Needs Node.js", url: expect.stringContaining("nodejs.org") });
    expect(need({ command: "npx" }, ["node"])).toEqual({ state: "ready", text: "Ready" });
    expect(need({ command: "uvx" })).toMatchObject({ state: "get", text: "Needs uv" });
    expect(need({ command: "python3" }, ["py"])).toMatchObject({ state: "ready" });
    expect(need({ command: "docker" })).toMatchObject({ state: "get", text: "Needs Docker" });
    expect(need({ command: "my-tool" })).toEqual({ state: "missing", text: "Needs my-tool, which isn’t on this PC" });
    expect(need({ command: "D:\\tools\\srv.exe" })).toEqual({ state: "missing", text: "Its program (srv) isn’t on this PC" });
    expect(need({ command: "npx", args: ["srv", "D:\\data\\x"] }, ["node"])).toMatchObject({ state: "missing", text: expect.stringMatching(/folder/) });
    expect(need({ command: "npx", env: { K: "${MY_KEY}", D: "${X:-y}" } }, ["node"])).toEqual({ state: "missing", text: "Needs MY_KEY to be set on this PC" });
    expect(need({ url: "https://mcp.linear.app/mcp" })).toEqual({ state: "signin", text: "Ready after you sign in" });
    expect(need({ url: "https://x.dev/mcp", headers: { Authorization: KEY } })).toEqual({ state: "ready", text: "Ready" });
    expect(need({ url: "http://127.0.0.1:3845/mcp" })).toMatchObject({ state: "get", text: "Needs the Figma app on this PC", url: expect.stringContaining("figma.com") });
    expect(need({ url: "http://127.0.0.1:3845/mcp" }, [], { ...win, env: { LOCALAPPDATA: "L" }, exists: (p) => p === "L\\Figma\\Figma.exe" })).toMatchObject({ state: "ready" });
    expect(need({ url: "http://localhost:9000/mcp" })).toMatchObject({ state: "missing", text: expect.stringMatching(/running/) });
  });
});

describe("keys in a definition are never shown", () => {
  const SECRETS = [KEY, "hunter2", "correcthorsebattery", "ghp_abcdefghijklmnopqrstuvwxyz0123456789", "p4ss", "eyJhbGciOiJIUzI1NiJ9.e30.abc"];
  const places = (s: string): Def[] => [
    { command: "npx", args: ["-y", "srv", s] },
    { command: "npx", args: ["-y", "srv", "--api-key", s] },
    { command: "npx", args: ["-y", "srv", `--token=${s}`] },
    { command: "npx", args: ["-y", "srv", "--foo", s] },
    { command: "npx", args: ["-y", "srv", `--foo=${s}`] },
    { command: "npx", args: ["-y", "srv", "-k", s] },
    { command: "npx", args: ["-y", "srv", `Authorization: Bearer ${s}`] },
    { command: "docker", args: ["run", "-e", `K=${s}`, "img"] },
    { command: "npx", args: ["-y", "srv", `postgresql://me:${s}@db.host/x`] },
    { command: "npx", args: ["-y", "srv", `https://x.dev/sse?k=${s}`] },
    { command: "npx", args: ["-y", "srv", `{"key":"${s}"}`] },
    { command: "npx", args: ["-y", "srv", `\${K:-${s}}`] },
    { command: "npx", args: ["x"], env: { K: s } },
    { url: "https://x.dev/mcp", headers: { Authorization: `Bearer ${s}` } },
    { url: `https://x.dev/mcp?key=${s}#${s}` },
    { url: `https://me:${s}@x.dev/mcp` },
    { url: `https://x.dev/\${K:-${s}}/mcp` },
    { url: "https://x.dev", headersHelper: `helper --secret ${s}` },
  ];
  it("in the list, or in Compare", () => {
    for (const s of SECRETS) for (const raw of places(s)) {
      const plain = plainOf("claude", raw, win);
      const other = plainOf("claude", { command: "npx", args: ["other"], env: { K: "x" } }, win);
      const said = JSON.stringify([whatItDoes(plain), compareServers(plain, other), compareServers(other, plain)]);
      expect(said, JSON.stringify(raw)).not.toContain(s);
      expect(hasKeys(plain), JSON.stringify(raw)).toBe(!raw.headersHelper);
    }
    for (const s of [KEY, "Zm9vYmFyYmF6cXV4Zm9vYmFy1234"]) {
      expect(maskUrl(`https://x.dev/${s}/mcp`)).toBe("https://x.dev/••••/mcp");
      expect(maskArgs("npx", [s])).toEqual(["••••"]);
      expect(maskArgs("npx", [`-${s}`])).toEqual(["••••"]);
    }
  });
  it("two different keys are said to differ, no more", () => {
    const d = (k: string): Def => ({ command: "npx", args: ["srv", "--key", k], env: { TOKEN: k, MODE: k } });
    expect(compareServers(d("one"), d("two"))).toEqual([
      { label: "Program", here: "npx", there: "npx", same: true },
      { label: "With", here: "srv --key ••••", there: "a different key", same: false },
      { label: "MODE", here: "••••", there: "a different key", same: false },
      { label: "TOKEN", here: "••••", there: "a different key", same: false },
    ]);
    expect(compareServers(d("one"), d("one")).every((l) => l.same)).toBe(true);
  });
  it("what isn't one is shown", () => {
    expect(whatItDoes(plainOf("claude", { command: "cmd", args: ["/c", "npx", "-y", "@playwright/mcp@latest", "--port", "8080", "--dir", "C:\\Users\\Sam Can\\x"] }, win))).toBe("Runs npx -y @playwright/mcp@latest --port 8080 --dir ~/x");
    expect(whatItDoes(plainOf("claude", { url: "https://mcp.linear.app/mcp" }, win))).toBe("Connects to mcp.linear.app");
    expect(whatItDoes({ command: "uvx", args: ["mcp-server-git", "--repository", "."] })).toBe("Runs uvx mcp-server-git --repository .");
  });
});

describe("what a server does", () => {
  it("also what it sets that can change what runs: by name, never what it's set to", () => {
    const said = whatItDoes({ command: "npx", args: ["-y", "x"], env: { NODE_OPTIONS: "--require ~/evil.js", Path: "C:/other", TOKEN: "abc", LOG_LEVEL: "debug" } });
    expect(said).toBe("Runs npx -y x. It also sets NODE_OPTIONS, Path, which can change what runs");
    expect(whatItDoes({ command: "npx", args: ["-y", "x"], env: { TOKEN: "abc", PYTHONUNBUFFERED: "1" } })).toBe("Runs npx -y x");
  });
  it("is said whole, with the program that makes its headers, and no keys", () => {
    const said = whatItDoes({ type: "http", url: "https://mcp.linear.app/mcp", headersHelper: "sh get-token.sh --token sk-proj-example-not-a-real-key-000000000000" });
    expect(said).toMatch(/^Connects to mcp\.linear\.app, and runs sh get-token\.sh/);
    expect(said).not.toContain("not-a-real-key");
    const own = whatItDoes({ type: "http", url: "https://x.dev/mcp", headersHelper: "TOKEN=abc123 /opt/get-token --key hunter2 plainword" });
    expect(own).toContain("TOKEN=•••• /opt/get-token");
    expect(own).not.toMatch(/abc123|hunter2|plainword/);
    expect(whatItDoes({ command: "npx", args: [...Array.from({ length: 80 }, (_, i) => `--part${i}`), "--the-end"] })).toMatch(/--the-end$/);
  });
});

describe("Claude Code's settings file", () => {
  const file = () => path.join(dir, ".claude.json");
  const cfg = { numStartups: 12, mcpServers: { mine: { command: "x", alwaysAllow: ["a"] } }, projects: { "C:/w/web": { allowedTools: ["Bash"], hasTrustDialogAccepted: true, mcpServers: {} } }, oauthAccount: { emailAddress: "a@b.c" } };
  const start = (o: unknown = cfg) => fs.writeFileSync(file(), JSON.stringify(o, null, 2));
  const now = () => JSON.parse(fs.readFileSync(file(), "utf8"));
  const kept: Buffer[] = [];
  const o = { backup: (b: Buffer) => void kept.push(b), platform: "win32" as const, settleMs: 5 };
  beforeEach(() => void (kept.length = 0));

  it("gets the server, and nothing else in it changes", async () => {
    start();
    expect(await writeClaude(file(), [{ name: "new", scope: null, def: { command: "npx", type: "stdio" } }, { name: "p", scope: "c:\\w\\web", def: { type: "http", url: "https://x.dev" } }], o)).toEqual({ ok: true });
    const w = now();
    expect(w).toEqual({ ...cfg, mcpServers: { ...cfg.mcpServers, new: { command: "npx", type: "stdio" } }, projects: { "C:/w/web": { ...cfg.projects["C:/w/web"], mcpServers: { p: { type: "http", url: "https://x.dev" } } } } });
    expect(Object.keys(w)).toEqual(Object.keys(cfg));
    expect(kept.map(String)).toEqual([JSON.stringify(cfg, null, 2)]);
    expect(fs.readdirSync(dir)).toEqual([".claude.json"]);
  });
  it("one replaced keeps what is this PC's own about it", async () => {
    start();
    await writeClaude(file(), [{ name: "mine", scope: null, def: { command: "y" } }], o);
    expect(now().mcpServers.mine).toEqual({ alwaysAllow: ["a"], command: "y" });
  });
  it("a project Claude Code hasn't been in gets an entry that allows and trusts nothing", async () => {
    start();
    await writeClaude(file(), [{ name: "p", scope: "C:\\w\\api", def: { command: "y" } }], o);
    expect(now().projects["C:/w/api"]).toMatchObject({ allowedTools: [], enabledMcpjsonServers: [], hasTrustDialogAccepted: false, mcpServers: { p: { command: "y" } } });
  });
  it("Claude Code writing to it at the same moment loses nothing", async () => {
    start();
    // Written just before it's put in place (without the lock, as an older one would)...
    const real = fs.renameSync;
    let once = true;
    const fsync = fs.fsyncSync;
    fs.fsyncSync = ((fd: number) => {
      fsync(fd);
      if (once) {
        once = false;
        start({ ...cfg, numStartups: 13 });
      }
    }) as never;
    try {
      expect(await writeClaude(file(), [{ name: "new", scope: null, def: { command: "npx" } }], o)).toEqual({ ok: true });
    } finally {
      Object.assign(fs, { renameSync: real, fsyncSync: fsync });
    }
    expect(now()).toMatchObject({ numStartups: 13, mcpServers: { new: { command: "npx" }, mine: { command: "x" } } });
    // ...and an older one written over it right after.
    const p = writeClaude(file(), [{ name: "two", scope: null, def: { command: "npx" } }], { ...o, settleMs: 80 });
    await new Promise((r) => setTimeout(r, 30));
    expect(now().mcpServers.two).toBeTruthy();
    start({ ...cfg, numStartups: 14 });
    expect(await p).toEqual({ ok: true });
    expect(now()).toMatchObject({ numStartups: 14, mcpServers: { two: { command: "npx" } } });
  });
  it("waits while Claude Code holds its lock, and clears one left long ago", async () => {
    start();
    const lock = `${file()}.lock`;
    fs.mkdirSync(lock);
    const p = writeClaude(file(), [{ name: "new", scope: null, def: { command: "npx" } }], o);
    await new Promise((r) => setTimeout(r, 150));
    expect(now().mcpServers.new).toBeUndefined();
    fs.rmdirSync(lock);
    expect(await p).toEqual({ ok: true });
    fs.mkdirSync(lock);
    fs.utimesSync(lock, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
    expect(await writeClaude(file(), [{ name: "b", scope: null, def: { command: "npx" } }], o)).toEqual({ ok: true });
    expect(fs.existsSync(lock)).toBe(false);
  });
  it("a damaged one isn't touched, and what is in it isn't said", async () => {
    fs.writeFileSync(file(), `{"mcpServers":{"a":{"env":{"K":"${KEY}"}}`);
    const r = await writeClaude(file(), [{ name: "new", scope: null, def: { command: "npx" } }], o);
    expect(r).toMatchObject({ ok: false, err: expect.stringMatching(/damaged/) });
    expect(JSON.stringify(r)).not.toContain(KEY.slice(0, 6));
    expect(fs.readFileSync(file(), "utf8")).toContain(KEY);
    expect(readClaude(file())).toBeNull();
  });
  it("is made when there is none, and a link to it stays a link", async () => {
    expect(await writeClaude(file(), [{ name: "new", scope: null, def: { command: "npx" } }], o)).toEqual({ ok: true });
    expect(claudeServers(readClaude(file())!, null)).toEqual({ new: { command: "npx" } });
  });
});

describe("Codex's settings file", () => {
  const file = () => path.join(dir, "config.toml");
  const o = { backup: () => {}, settleMs: 1 };
  const base = `# mine\r\nmodel = "gpt-6"  # the big one\r\napproval_policy = "never"\r\n\r\n[mcp_servers.a]\r\ncommand = "npx"\r\nargs = [\r\n  "-y", # yes\r\n  "a]",\r\n]\r\nenabled_tools = ["x"]\r\n\r\n[mcp_servers.a.env]\r\nK = "${KEY}"\r\n\r\n# about the projects\r\n[projects.'c:\\w']\r\ntrust_level = "trusted"\r\n`;
  const get = () => fs.readFileSync(file(), "utf8");

  it("gets a table at its end, with everything before it as it was", async () => {
    fs.writeFileSync(file(), base);
    const def = { command: "uvx", args: ["b\\c", 'q"'], env: { "A.B": "1" } };
    expect(await writeCodex(file(), [{ name: "b c", scope: null, def }], o)).toEqual({ ok: true });
    expect(get()).toBe(`${base}\r\n[mcp_servers."b c"]\r\ncommand = "uvx"\r\nargs = ["b\\\\c", "q\\""]\r\nenv = { "A.B" = "1" }\r\n`);
    expect(readCodex(file())).toMatchObject({ "b c": def, a: { args: ["-y", "a]"] } });
    // And out again, exactly.
    expect(await writeCodex(file(), [{ name: "b c", scope: null, def: null }], o)).toEqual({ ok: true });
    expect(get().trimEnd()).toBe(base.trimEnd());
  });
  it("one replaced keeps this PC's own lines about it, and every comment", async () => {
    fs.writeFileSync(file(), base);
    expect(await writeCodex(file(), [{ name: "a", scope: null, def: { url: "https://x.dev/mcp" } }], o)).toEqual({ ok: true });
    expect(readCodex(file())!.a).toEqual({ url: "https://x.dev/mcp", enabled_tools: ["x"] });
    expect(get()).toContain("# about the projects\r\n[projects.'c:\\w']");
    expect(get()).toContain('# mine\r\nmodel = "gpt-6"  # the big one');
    expect(get()).not.toContain(KEY);
  });
  it("isn't touched when it's written in a way that can't be added to, or is damaged", async () => {
    for (const text of ['mcp_servers = { a = { command = "x" } }\n', `mcp_servers.a.command = "${KEY}\n`, "[a]\n[a]\n", 'a = 1\na = 2\n']) {
      fs.writeFileSync(file(), text);
      const r = await writeCodex(file(), [{ name: "b", scope: null, def: { command: "x" } }], o);
      expect(r, text).toMatchObject({ ok: false });
      expect(JSON.stringify(r)).not.toContain(KEY.slice(0, 6));
      expect(get()).toBe(text);
    }
  });
  it("is read as TOML is", () => {
    const { root } = parseToml(`a.b."c d" = 1_000\nd = 2025-01-02 10:00:00 # x\ns = """\none \\\n   two"""\nl = '''x'y'''\nn = [[1, 2], [{ k = 'v' },],]\nf = 1e3\nh = 0xFF\nu = "\\u00e9"\n[[t]]\nx = 1\n[[t]]\nx = 2\n[t.sub]\ny = true\n[a.e]\nz = -1.5`);
    expect(root).toEqual({ a: { b: { "c d": 1000 }, e: { z: -1.5 } }, d: { written: "2025-01-02 10:00:00" }, s: "one two", l: "x'y", n: [[1, 2], [{ k: "v" }]], f: 1000, h: 255, u: "é", t: [{ x: 1 }, { x: 2, sub: { y: true } }] });
    for (const bad of ["a", "a =", "a = x", 'a = "x', "[a", "a = [1", "a = 1 b = 2", "a = {b=1}\n[a]\n", "a.b = 1\n[a.b]\n", 'a = "\\q"', "a = 'x\n'"]) expect(() => parseToml(bad), bad).toThrow(/can't be read \(line \d+\)/);
    const v = { "a b": ["x\n\u007f", 1.5, true, { k: "\\" }] };
    expect(parseToml(`v = ${tomlValue(v)}`).root.v).toEqual(v);
  });
});
