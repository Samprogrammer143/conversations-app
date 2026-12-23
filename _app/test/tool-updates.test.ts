// Claude Code, Codex and Antigravity kept current: the app's own copies of the first two, beside
// the ones you installed (never touched), and never against a tool's own "no updates" setting.
// The packages here are stand-ins, really packed and unpacked; nothing is fetched from npm.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { allowCopies, asideReason, claudeIn, copiesRoot, copyAt, newerThan, newestOf, setAside } from "../src/main/tool-copies";
import { doubtClaude } from "../src/main/chat/models";
import { channelOf, programPackage, toRelease, ToolUpdater, updatesOff, type UpdaterDeps } from "../src/main/tool-updates";

let dir = "";
beforeEach(() => (dir = fs.mkdtempSync(path.join(os.tmpdir(), "tool updates-"))));
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const NAME = process.platform === "win32" ? "claude.exe" : "claude";
const TAR = process.platform === "win32" ? path.join(process.env.SystemRoot!, "System32", "tar.exe") : "tar";
function world(o: { own?: string | null; latest?: string; says?: string; works?: (exe: string) => Promise<boolean>; over?: Partial<UpdaterDeps> } = {}) {
  const root = path.join(dir, "tools");
  let latest = o.latest ?? "1.1.0";
  const logs: string[] = [];
  const fetchTo = vi.fn(async (_r: unknown, file: string) => {
    const at = fs.mkdtempSync(path.join(dir, "src-"));
    fs.mkdirSync(path.join(at, "package"));
    fs.writeFileSync(path.join(at, "package", NAME), latest);
    fs.utimesSync(path.join(at, "package", NAME), 1, 1);
    execFileSync(TAR, ["-czf", "p.tgz", "package"], { cwd: at });
    fs.renameSync(path.join(at, "p.tgz"), file);
  });
  const deps: UpdaterDeps = {
    root,
    tools: [{ id: "claude", pkg: "@anthropic-ai/claude-code", own: async () => (o.own === null ? null : { path: "mine", version: o.own ?? "1.0.0" }), exeIn: claudeIn, works: o.works }],
    env: () => ({}),
    off: () => false,
    log: (t) => void logs.push(t),
    agy: () => null,
    latest: async () => ({ version: latest, url: "", sha512: "", bytes: 1 }),
    fetchTo,
    versionOf: async (exe) => o.says ?? fs.readFileSync(exe, "utf8"),
    ...o.over,
  };
  const copies = () => (fs.existsSync(path.join(root, "claude")) ? fs.readdirSync(path.join(root, "claude")).sort() : []);
  const used = (version: string | null = o.own ?? "1.0.0") => newestOf("claude", { path: "mine", version }, claudeIn, root);
  const age = (k: "gotAt" | "failed") => {
    const f = path.join(root, "state.json");
    const s = JSON.parse(fs.readFileSync(f, "utf8"));
    if (k === "gotAt") s.claude.gotAt = 0;
    else s.claude.failed.at = 0;
    fs.writeFileSync(f, JSON.stringify(s));
  };
  return { up: new ToolUpdater(deps), root, logs, fetchTo, copies, used, age, release: (v: string) => (latest = v) };
}

describe("The app's own copy", () => {
  it("is fetched when yours is behind, and chats use it", async () => {
    const w = world();
    expect(w.used().path).toBe("mine");
    await w.up.check();
    expect(w.copies()).toEqual(["1.1.0"]);
    expect(w.used()).toEqual({ path: path.join(w.root, "claude", "1.1.0", NAME), version: "1.1.0" });
    // It counts as installed now, whatever date the package carries: its models are asked for.
    expect(Date.now() - fs.statSync(w.used().path).mtimeMs).toBeLessThan(60_000);
    expect(fs.existsSync(path.join(w.root, "lock"))).toBe(false);
    await w.up.check(0);
    expect(w.fetchTo).toHaveBeenCalledTimes(1);
  });

  it("gives way to yours as soon as that is as new", async () => {
    const w = world();
    await w.up.check();
    expect(w.used("1.1.0").path).toBe("mine");
    expect(w.used("1.2.0").path).toBe("mine");
    expect(w.used(null).version).toBe("1.1.0"); // yours hasn't said yet
  });

  it("isn't fetched when yours is the newest, or you have none", async () => {
    for (const w of [world({ own: "1.1.0" }), world({ own: null })]) {
      await w.up.check();
      expect(w.fetchTo).not.toHaveBeenCalled();
      expect(w.copies()).toEqual([]);
    }
  });

  it("is only used when it starts, and one that doesn't isn't downloaded over and over", async () => {
    const w = world({ says: "" });
    await w.up.check(0);
    await w.up.check(0);
    expect(w.fetchTo).toHaveBeenCalledTimes(1);
    expect(w.copies()).toEqual([]);
    expect(w.used().path).toBe("mine");
    w.age("failed");
    await w.up.check(0);
    expect(w.fetchTo).toHaveBeenCalledTimes(2);
  });

  it("is tried again at the next look when the connection dropped", async () => {
    const fetchTo = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    const w = world({ over: { fetchTo } });
    await w.up.check(0);
    await w.up.check(0);
    expect(fetchTo).toHaveBeenCalledTimes(2);
    expect(w.copies()).toEqual([]);
  });

  it("follows new releases a few hours apart, and keeps the one before for chats still on it", async () => {
    const w = world();
    await w.up.check(0);
    w.release("1.2.0");
    await w.up.check(0);
    expect(w.copies()).toEqual(["1.1.0"]);
    w.age("gotAt");
    await w.up.check(0);
    expect(w.copies()).toEqual(["1.1.0", "1.2.0"]);
    expect(w.used().version).toBe("1.2.0");
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 72 * 60 * 60_000);
    await w.up.check(0);
    vi.restoreAllMocks();
    expect(w.copies()).toEqual(["1.2.0"]);
  });

  it("must answer like yours does before chats use it", async () => {
    const w = world({ works: async (exe) => exe === "mine" });
    await w.up.check(0);
    await w.up.check(0);
    expect(w.fetchTo).toHaveBeenCalledTimes(1);
    expect(w.copies()).toEqual([]);
    // Neither answers: not that version's fault, so it isn't held against it.
    const none = world({ works: async () => false });
    fs.rmSync(none.root, { recursive: true, force: true });
    await none.up.check(0);
    expect(none.copies()).toEqual([]);
    expect(JSON.parse(fs.readFileSync(path.join(none.root, "state.json"), "utf8")).claude.failed).toBeUndefined();
  });

  it("goes back to yours when it breaks later, until a newer one comes", async () => {
    const w = world();
    await w.up.check(0);
    expect(copyAt(w.used().path, w.root)).toEqual({ tool: "claude", version: "1.1.0" });
    expect(copyAt("mine", w.root)).toBeNull();
    setAside("claude", "1.1.0", "broken", w.root);
    expect(w.used().path).toBe("mine");
    w.age("gotAt");
    await w.up.check(0);
    expect(w.fetchTo).toHaveBeenCalledTimes(1);
    expect(w.used().path).toBe("mine");
    w.release("1.2.0");
    await w.up.check(0);
    expect(w.used().version).toBe("1.2.0");
  });

  it("isn't used once its maker offers an older one again, and is when that changes back", async () => {
    const w = world({ latest: "1.2.0" });
    await w.up.check(0);
    w.release("1.0.0");
    await w.up.check(0);
    expect(asideReason("claude", "1.2.0", w.root)).toBe("withdrawn");
    expect(w.used().path).toBe("mine");
    w.release("1.2.0");
    await w.up.check(0);
    expect(w.used().version).toBe("1.2.0");
    expect(w.fetchTo).toHaveBeenCalledTimes(1);
  });

  it("isn't used from the moment you turn updates off, and goes two days later", async () => {
    let off = false;
    const w = world({ over: { off: () => off } });
    await w.up.check(0);
    off = true;
    allowCopies(() => false);
    expect(w.used().path).toBe("mine");
    allowCopies(() => true);
    await w.up.check(0);
    expect(w.copies()).toEqual(["1.1.0"]);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 72 * 60 * 60_000);
    await w.up.check(0);
    vi.restoreAllMocks();
    expect(w.copies()).toEqual([]);
  });

  it("stays two days from when yours overtook it, however old it is itself", async () => {
    let own = "1.0.0";
    const w = world({ over: {} });
    const up = new ToolUpdater({ ...(w.up as unknown as { d: UpdaterDeps }).d, tools: [{ id: "claude", pkg: "x", own: async () => ({ path: "mine", version: own }), exeIn: claudeIn }] });
    await up.check(0);
    const start = Date.now();
    own = "1.1.0";
    const clock = vi.spyOn(Date, "now").mockReturnValue(start + 72 * 60 * 60_000);
    await up.check(0);
    expect(w.copies()).toEqual(["1.1.0"]);
    clock.mockReturnValue(start + 121 * 60 * 60_000);
    await up.check(0);
    vi.restoreAllMocks();
    expect(w.copies()).toEqual([]);
  });

  it("is tried again soon when npm itself has trouble", async () => {
    const fetchTo = vi.fn(async () => {
      throw new Error("npm answered 503");
    });
    const w = world({ over: { fetchTo } });
    await w.up.check(0);
    await w.up.check(0);
    expect(fetchTo).toHaveBeenCalledTimes(2);
  });

  it("is fetched by one window at a time, and a window that has gone holds nobody up", async () => {
    const w = world();
    fs.mkdirSync(w.root, { recursive: true });
    fs.writeFileSync(path.join(w.root, "lock"), String(process.ppid));
    await w.up.check();
    expect(w.fetchTo).not.toHaveBeenCalled();
    fs.writeFileSync(path.join(w.root, "lock"), "2147483646");
    await w.up.check();
    expect(w.copies()).toEqual(["1.1.0"]);
  });

  it("leaves a tool alone whose updates you turned off; Antigravity updates itself", async () => {
    const agy = vi.fn(async () => {});
    const w = world({ over: { off: (id) => id === "claude", agy } });
    await w.up.check();
    expect(w.fetchTo).not.toHaveBeenCalled();
    await w.up.check();
    expect(agy).toHaveBeenCalledTimes(1);
  });
});

describe("A chat that ended before Claude Code was up", () => {
  it("sets the copy aside only when yours does start", async () => {
    vi.stubEnv("CONVERSATIONS_DATA_DIR", dir);
    const root = copiesRoot();
    const exe = path.join(root, "claude", "1.1.0", NAME);
    fs.mkdirSync(path.dirname(exe), { recursive: true });
    expect(await doubtClaude("mine", "mine", async () => false)).toBe(false);
    expect(await doubtClaude(exe, "mine", async () => false)).toBe(false);
    expect(await doubtClaude(exe, "mine", async () => true)).toBe(false);
    expect(asideReason("claude", "1.1.0")).toBeNull();
    expect(await doubtClaude(exe, "mine", async (e) => e === "mine")).toBe(true);
    expect(asideReason("claude", "1.1.0")).toBe("broken");
    vi.unstubAllEnvs();
  });
});

describe("What npm says", () => {
  it("names the package with this kind of PC's program, and its checksum", () => {
    const codex = { version: "0.180.0", optionalDependencies: { "@openai/codex-win32-x64": "npm:@openai/codex@0.180.0-win32-x64" } };
    expect(programPackage(codex, "win32", "x64")).toEqual({ name: "@openai/codex", version: "0.180.0-win32-x64", of: "0.180.0" });
    const claude = { version: "2.1.357", optionalDependencies: { "@anthropic-ai/claude-code-linux-x64-musl": "2.1.357", "@anthropic-ai/claude-code-darwin-arm64": "2.1.357" } };
    expect(programPackage(claude, "darwin", "arm64")).toEqual({ name: "@anthropic-ai/claude-code-darwin-arm64", version: "2.1.357", of: "2.1.357" });
    expect(programPackage(claude, "linux", "x64")).toBeNull();
    const sum = "A".repeat(86) + "==";
    const url = "https://registry.npmjs.org/x/-/x-1.tgz";
    expect(toRelease({ dist: { tarball: url, integrity: `sha512-${sum}`, unpackedSize: 5 } }, "1.0.0")).toEqual({ version: "1.0.0", url, sha512: sum, bytes: 5 });
    expect(toRelease({ dist: { tarball: "https://example.com/x.tgz", integrity: `sha512-${sum}` } }, "1.0.0")).toBeNull();
    expect(toRelease({ dist: { tarball: url } }, "1.0.0")).toBeNull();
    expect([newerThan("0.180.0", "0.177.4"), newerThan("2.1.9", "2.1.10"), newerThan("1.0.0", "1.0.0")]).toEqual([true, false, false]);
  });
});

describe("Your own settings", () => {
  const put = (f: string, t: string) => (fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }), fs.writeFileSync(path.join(dir, f), t));
  it("turn each tool's updates off, or keep Claude Code on its stable channel", () => {
    for (const id of ["claude", "codex", "agy"] as const) expect(updatesOff(id, {}, dir)).toBe(false);
    expect(updatesOff("claude", { DISABLE_AUTOUPDATER: "1" }, dir)).toBe(true);
    expect(updatesOff("agy", { AGY_CLI_DISABLE_AUTO_UPDATE: "true" }, dir)).toBe(true);
    put(".codex/config.toml", "model = \"x\"\ncheck_for_update_on_startup = false\n");
    expect(updatesOff("codex", {}, dir)).toBe(true);
    put(".claude.json", JSON.stringify({ autoUpdates: false, autoUpdatesProtectedForNative: true }));
    expect(updatesOff("claude", {}, dir)).toBe(false);
    put(".claude.json", JSON.stringify({ autoUpdates: false }));
    expect(updatesOff("claude", {}, dir)).toBe(true);
    fs.rmSync(path.join(dir, ".claude.json"));
    put("managed.json", JSON.stringify({ env: { DISABLE_AUTOUPDATER: "1" } }));
    expect(updatesOff("claude", {}, dir)).toBe(false);
    expect(updatesOff("claude", {}, dir, path.join(dir, "managed.json"))).toBe(true);
    put(".zshrc", "# export DISABLE_AUTOUPDATER=1\n");
    expect(updatesOff("claude", {}, dir)).toBe(false);
    put(".zshrc", "alias x=y\nexport DISABLE_AUTOUPDATER=1\n");
    expect(updatesOff("claude", {}, dir)).toBe(process.platform !== "win32");
    expect(channelOf("@anthropic-ai/claude-code", {}, dir)).toBe("latest");
    put(".claude/settings.json", JSON.stringify({ autoUpdatesChannel: "stable" }));
    expect(channelOf("@anthropic-ai/claude-code", {}, dir)).toBe("stable");
  });
});
