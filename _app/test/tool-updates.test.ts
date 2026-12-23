// Claude Code, Codex and Antigravity kept current: each the way it was installed, never while it
// is in use, and never against its own "no updates" setting. Every program here is a stand-in.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { channelOf, howInstalled, inUseNow, newerThan, toRelease, ToolUpdater, updatesOff, type Tool, type UpdaterDeps } from "../src/main/tool-updates";

let dir = "";
beforeEach(() => (dir = fs.mkdtempSync(path.join(os.tmpdir(), "tool-updates-"))));
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

/** A tool installed at `at`, and a PC where commands do what `on` says. */
function world(at: string, o: { version?: string; latest?: string; busy?: () => boolean; works?: boolean; free?: boolean; off?: boolean } = {}) {
  const exe = path.join(dir, at);
  fs.mkdirSync(path.dirname(exe), { recursive: true });
  fs.writeFileSync(exe, "");
  let version = o.version ?? "1.0.0";
  const latest = o.latest ?? "1.1.0";
  const ran: string[][] = [];
  const tool: Tool = { id: "claude", pkg: "@anthropic-ai/claude-code", find: () => exe, release: vi.fn(() => o.free !== false), resume: vi.fn(), updated: vi.fn() };
  const deps: UpdaterDeps = {
    tools: [tool],
    stateFile: path.join(dir, "state.json"),
    env: () => ({ PATH: "x", CLAUDE_CODE_ENTRYPOINT: "a", ELECTRON_RUN_AS_NODE: "1" }),
    off: () => !!o.off,
    log: () => {},
    latest: async () => ({ version: latest, program: `@anthropic-ai/claude-code-x@${latest}` }),
    inUse: () => o.busy?.() ?? false,
    npm: () => ({ exe: "node", args: ["npm-cli.js"] }),
    run: async (e, args, env) => {
      expect(Object.keys(env)).toEqual(["PATH"]);
      if (args[0] === "--version") return { code: 0, out: `${version} (Claude Code)` };
      ran.push([path.basename(e), ...args]);
      if (/update|install/.test(args.join(" ")) && o.works !== false) version = latest;
      return { code: o.works === false ? 1 : 0, out: "" };
    },
  };
  return { up: new ToolUpdater(deps), deps, tool, ran, exe };
}
const NPM = "npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe";

describe("How a tool was installed", () => {
  const pkg = "@openai/codex";
  it("is read from where its program is", () => {
    expect(howInstalled("C:\\Users\\A B\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\vendor\\codex.exe", pkg)).toEqual({ by: "npm", prefix: "C:\\Users\\A B\\AppData\\Roaming\\npm" });
    expect(howInstalled("/opt/homebrew/lib/node_modules/@openai/codex/bin/codex.js", pkg)).toMatchObject({ by: "npm", prefix: "/opt/homebrew" });
    expect(howInstalled("C:\\Users\\A\\AppData\\Local\\Volta\\tools\\image\\packages\\@openai\\codex\\node_modules\\@openai\\codex\\codex.exe", pkg)).toEqual({ by: "volta" });
    expect(howInstalled("C:\\Users\\A\\.local\\bin\\claude.exe", "@anthropic-ai/claude-code")).toEqual({ by: "itself" });
    expect(howInstalled("/opt/homebrew/Caskroom/codex/1/codex", pkg)).toEqual({ by: "itself" });
  });

  it("and npm's answer names the program for this kind of PC", () => {
    const j = { version: "0.180.0", optionalDependencies: { "@openai/codex-win32-x64": "npm:@openai/codex@0.180.0-win32-x64", "@openai/codex-linux-x64-musl": "1" } };
    expect(toRelease(j, "win32", "x64")).toEqual({ version: "0.180.0", program: "@openai/codex@0.180.0-win32-x64" });
    expect(toRelease({ version: "2.1.357", optionalDependencies: { "@anthropic-ai/claude-code-darwin-arm64": "2.1.357" } }, "darwin", "arm64")?.program).toBe("@anthropic-ai/claude-code-darwin-arm64@2.1.357");
    expect(toRelease({ version: "1.0.0 && x" })).toBeNull();
    expect([newerThan("0.180.0", "0.177.4"), newerThan("2.1.9", "2.1.10"), newerThan("1.0.0", "1.0.0")]).toEqual([true, false, false]);
  });
});

describe("Updating", () => {
  it("uses the tool's own update command when it has its own installer", async () => {
    const w = world("bin/claude.exe");
    expect(await w.up.check()).toBe(true);
    expect(w.ran).toEqual([["claude.exe", "update"]]);
    expect(w.tool.updated).toHaveBeenCalledTimes(1);
    // Just checked: not again at once.
    await w.up.check();
    expect(w.ran.length).toBe(1);
  });

  it("downloads an npm one first, then replaces it in its own folder", async () => {
    const w = world(NPM);
    expect(await w.up.check()).toBe(true);
    const prefix = path.join(fs.realpathSync.native(dir), "npm");
    expect(w.ran.map((r) => r.slice(0, 4).join(" "))).toEqual(["node npm-cli.js cache add", "node npm-cli.js cache add", "node npm-cli.js install -g"]);
    expect(w.ran[2]).toContain(prefix);
    expect(w.ran[2].at(-1)).toBe("@anthropic-ai/claude-code@1.1.0");
    expect(w.tool.resume).toHaveBeenCalledTimes(1);
  });

  it("does nothing when it is the newest, isn't installed, or its updates are off", async () => {
    const same = world(NPM, { latest: "1.0.0" });
    await same.up.check();
    const off = world("bin/claude.exe", { off: true });
    await off.up.check();
    const none = world("bin/claude.exe");
    none.tool.find = () => null;
    await none.up.check(0);
    expect([same.ran, off.ran, none.ran]).toEqual([[], [], []]);
  });

  it("never replaces one a chat or a terminal is using, and says to come back", async () => {
    const chat = world(NPM, { free: false });
    expect(await chat.up.check()).toBe(false);
    const terminal = world(NPM, { busy: () => true });
    expect(await terminal.up.check()).toBe(false);
    for (const w of [chat, terminal]) expect(w.ran.some((r) => r.includes("install"))).toBe(false);
    expect(terminal.tool.resume).toHaveBeenCalledTimes(1);
  }, 20_000);

  it.runIf(process.platform === "win32")("sees that a program is running, whichever name its folder goes by", async () => {
    const exe = path.join(dir, "held.exe");
    fs.copyFileSync(process.execPath, exe);
    expect(inUseNow(exe)).toBe(false);
    const held = spawn(exe, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });
    const gone = new Promise((r) => held.once("exit", r));
    await vi.waitFor(() => expect(inUseNow(fs.realpathSync.native(exe))).toBe(true), 5000);
    held.kill();
    await gone;
    await vi.waitFor(() => expect(inUseNow(exe)).toBe(false), 5000);
  });

  it("doesn't download one that wouldn't install again and again", async () => {
    const w = world(NPM, { works: false });
    await w.up.check(0);
    const n = w.ran.length;
    await w.up.check(0);
    expect(w.ran.length).toBe(n);
  });

  it("is done by one copy of the app at a time", async () => {
    const w = world("bin/claude.exe");
    fs.writeFileSync(path.join(dir, "state.json.lock"), "1");
    await w.up.check();
    expect(w.ran).toEqual([]);
  });

  it("keeps a message waiting only while the program is being replaced", async () => {
    const w = world(NPM);
    const run = w.deps.run!;
    let go = () => {};
    w.deps.run = async (e, args, env, ms) => {
      if (args.includes("install")) await new Promise<void>((r) => (go = r));
      return run(e, args, env, ms);
    };
    await w.up.settled(); // nothing going on
    const checking = w.up.check();
    await vi.waitFor(() => expect(w.ran.length).toBe(2));
    await new Promise((r) => setTimeout(r, 20));
    let sent = false;
    const send = w.up.settled().then(() => (sent = true));
    await new Promise((r) => setTimeout(r, 20));
    expect(sent).toBe(false);
    go();
    await Promise.all([checking, send]);
    expect(sent).toBe(true);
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
    expect(channelOf("@anthropic-ai/claude-code", {}, dir)).toBe("latest");
    put(".claude/settings.json", JSON.stringify({ autoUpdatesChannel: "stable" }));
    expect(channelOf("@anthropic-ai/claude-code", {}, dir)).toBe("stable");
  });
});
