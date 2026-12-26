// The Microsoft Store's version: its folders, the engine that sits in them, and its own link.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

const ENGINE = path.resolve(__dirname, "..", "..", "_sync");
const proc = process as { windowsStore?: boolean; resourcesPath?: string };
/** As the Store's package is laid out: its mark in the resources. */
const pack = fs.mkdtempSync(path.join(os.tmpdir(), "store-pack-"));
fs.writeFileSync(path.join(pack, "microsoft-store"), "");
const usualResources = proc.resourcesPath;
const asStore = () => {
  proc.windowsStore = true;
  proc.resourcesPath = pack;
};
afterAll(() => fs.rmSync(pack, { recursive: true, force: true }));

afterEach(() => {
  delete proc.windowsStore;
  proc.resourcesPath = usualResources;
  delete process.env.PIGEON_STORE_WORKER;
  delete process.env.PIGEON_STORE_HOME;
  vi.resetModules();
});

describe("The Store version's folders", () => {
  it("are in ~/.pigeon, which every program sees, and nowhere else changes", async () => {
    const d = await import("../src/shared/dirs");
    const usual = d.defaultSyncHome();
    expect(usual).not.toContain(".pigeon");
    // A normal Pigeon that another Store app started: Windows calls it a Store app too.
    proc.windowsStore = true;
    expect(d.defaultSyncHome()).toBe(usual);
    asStore();
    const home = path.join(os.homedir(), ".pigeon");
    expect([d.defaultSyncHome(), d.defaultAppHome(), d.defaultDataDir()]).toEqual(["claude-conversation-sync", "conversations-app", "Conversations"].map((n) => path.join(home, n)));
    delete proc.windowsStore;
    expect(d.defaultSyncHome()).toBe(usual);
    // A worker doesn't know by itself; it is told.
    process.env.PIGEON_STORE_WORKER = "1";
    expect(d.isStore()).toBe(true);
  });

  it("are found by the engine that sits in them, whoever starts it (a terminal has no word of the app)", () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "store-"));
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE_|CONVERSATIONS_|PIGEON_)/.test(k)));
    const dirsOf = (parent: string) => {
      const at = path.join(base, parent, "conversations-app", "_sync");
      fs.mkdirSync(at, { recursive: true });
      fs.copyFileSync(path.join(ENGINE, "engine.mjs"), path.join(at, "engine.mjs"));
      const code = `const e = await import(${JSON.stringify(`file:///${path.join(at, "engine.mjs").replace(/\\/g, "/")}`)}); console.log(JSON.stringify([e.defaultSyncDir(), e.defaultAppDir()]))`;
      const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", env });
      return (JSON.parse(r.stdout) as string[]).map((p) => fs.existsSync(path.dirname(p)) ? path.join(fs.realpathSync.native(path.dirname(p)), path.basename(p)) : p);
    };
    const real = fs.realpathSync.native(base);
    expect(dirsOf(".pigeon")).toEqual([path.join(real, ".pigeon", "claude-conversation-sync"), path.join(real, ".pigeon", "conversations-app")]);
    // Also when ~/.pigeon is a link to another disk.
    const other = path.join(base, "disk", "PigeonData");
    fs.mkdirSync(path.join(other, "conversations-app", "_sync"), { recursive: true });
    fs.copyFileSync(path.join(ENGINE, "engine.mjs"), path.join(other, "conversations-app", "_sync", "engine.mjs"));
    const home = path.join(base, "home");
    fs.mkdirSync(home);
    fs.symlinkSync(other, path.join(home, ".pigeon"), "junction");
    const at = path.join(home, ".pigeon", "conversations-app", "_sync", "engine.mjs").replace(/\\/g, "/");
    const linked = spawnSync(process.execPath, ["--input-type=module", "-e", `const e = await import(${JSON.stringify(`file:///${at.replace(/^\//, "")}`)}); console.log(e.defaultSyncDir())`], { encoding: "utf8", env: { ...env, HOME: home, USERPROFILE: home } });
    expect(linked.stdout.trim()).toBe(path.join(home, ".pigeon", "claude-conversation-sync"));
    fs.unlinkSync(path.join(home, ".pigeon"));
    // Anywhere else the usual folders, as before.
    expect(dirsOf("elsewhere").some((p) => p.includes(".pigeon") || p.startsWith(real))).toBe(false);
    fs.rmSync(base, { recursive: true, force: true });
  });
});

describe("The Store version's other start-up details", () => {
  it("a notification's button reaches the workspace it names; a restart carries neither it nor the login's mark", async () => {
    asStore();
    const { askedFor } = await import("../src/main/workspace");
    const { startArgs } = await import("../src/main/open-windows");
    expect(askedFor(["x.exe", "pigeon://deny/1?ws=work"])).toBe("work");
    expect(startArgs(["x.exe", "--at-login", "--hidden", "pigeon://review/1?ws=work"], "main")).toEqual(["--workspace=main"]);
  });
  it("its folders are never uploaded by a model", async () => {
    vi.doMock("electron", () => ({ app: {}, session: {}, WebContentsView: class {}, BrowserWindow: class {} }));
    const { uploadRefused } = await import("../src/main/browser/pane");
    const home = path.resolve("/users/x");
    expect(uploadRefused(path.join(home, ".pigeon", "claude-conversation-sync", "repo", "a.txt"), path.join(home, "none"), home)).toMatch(/keys, sign-ins/);
  });
});

describe("Started at login", () => {
  it("stays only when you want it to, and every other start is left alone", async () => {
    const { startedAgainstYourWish } = await import("../src/main/store");
    expect(startedAgainstYourWish(["x.exe", "--at-login", "--hidden"], false)).toBe(true);
    expect(startedAgainstYourWish(["x.exe", "--at-login", "--hidden"], true)).toBe(false);
    expect(startedAgainstYourWish(["x.exe", "--hidden"], false)).toBe(false);
  });
});

describe("A notification's link", () => {
  it("is each version's own", async () => {
    vi.doMock("electron", () => ({ app: {}, Notification: class {} }));
    const usual = await import("../src/main/chat/notify");
    expect(usual.parseProtocolArgs(["x.exe", "conversations://deny/a%20b?ws=main"])).toEqual({ action: "deny", requestId: "a b" });
    expect(usual.parseProtocolArgs(["x.exe", "pigeon://deny/1"])).toBeNull();
    vi.resetModules();
    asStore();
    const store = await import("../src/main/chat/notify");
    expect(store.parseProtocolArgs(["x.exe", "pigeon://review/1?ws=main"])).toEqual({ action: "review", requestId: "1" });
    expect(store.parseProtocolArgs(["x.exe", "conversations://review/1"])).toBeNull();
  });
});

describe.runIf(process.platform === "win32")("Tools the Store version installs or updates", () => {
  it("run by their own command, in a folder with a space too, and say how it ended", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "store tools-"));
    process.env.PIGEON_STORE_HOME = home;
    asStore();
    const { OUTSIDE, runToolOutside } = await import("../src/main/first-run/outside");
    const tool = path.join(home, "agy.cmd");
    fs.writeFileSync(tool, '@echo %1> "%~dp0said.txt"\r\n@exit /b 5\r\n');
    expect(await runToolOutside(OUTSIDE.agyUpdate, 60_000, { PIGEON_AGY: tool })).toBe(5);
    expect(fs.readFileSync(path.join(home, "said.txt"), "utf8").trim()).toBe("update");
    fs.rmSync(home, { recursive: true, force: true });
  }, 90_000);

  it("Antigravity's hidden copy goes only once a terminal sees the real one", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "store tools-"));
    const was = process.env.LOCALAPPDATA;
    process.env.PIGEON_STORE_HOME = home;
    asStore();
    const { privateLocal } = await import("../src/main/first-run/outside");
    const hidden = privateLocal("C:\\Program Files\\WindowsApps\\Maker.PigeonCode_0.5.97.0_x64__abcdefgh12345\\app\\resources", home)!;
    expect(hidden).toBe(path.join(home, "Packages", "Maker.PigeonCode_abcdefgh12345", "LocalCache", "Local"));
    expect(privateLocal("C:\\Users\\x\\AppData\\Local\\Programs\\pigeon\\resources", home)).toBeNull();
    vi.doMock("electron", () => ({ app: {}, dialog: {}, shell: {} }));
    const { showAgyToTerminals } = await import("../src/main/antigravity/account");
    expect(await showAgyToTerminals(hidden)).toBe(true);
    const { OUTSIDE } = await import("../src/main/first-run/outside");
    const script = OUTSIDE.agyVisible;
    // (Whatever starts and answers stands in for the real one.)
    const put = (dir: string, works: boolean) => {
      fs.mkdirSync(path.join(dir, "agy", "bin"), { recursive: true });
      const exe = path.join(dir, "agy", "bin", "agy.exe");
      if (works) fs.copyFileSync(process.execPath, exe);
      else fs.writeFileSync(exe, "x");
    };
    put(hidden, true);
    try {
      process.env.LOCALAPPDATA = home;
      // None where terminals look, or only a broken one, and it can't be downloaded: the one that works stays.
      OUTSIDE.agyVisible = script.replace(/https:\S+/, "http://127.0.0.1:9/none");
      expect(OUTSIDE.agyVisible).not.toBe(script);
      expect(await showAgyToTerminals(hidden)).toBe(false);
      put(home, false);
      expect(await showAgyToTerminals(hidden)).toBe(false);
      expect(fs.existsSync(path.join(hidden, "agy", "bin", "agy.exe"))).toBe(true);
      // Google's installer does nothing while there is any agy.exe: the broken one makes room for it.
      const http = (await import("node:http")).createServer((_q, a) => a.end("$e = Join-Path $env:LOCALAPPDATA 'agy\\bin\\agy.exe'; if (-not (Test-Path $e)) { Copy-Item -LiteralPath $env:TEST_NODE $e }"));
      await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
      process.env.TEST_NODE = process.execPath;
      const kept = `${path.join(hidden, "agy", "bin", "agy.exe")}.kept`;
      fs.copyFileSync(path.join(hidden, "agy", "bin", "agy.exe"), kept);
      OUTSIDE.agyVisible = script.replace(/https:\S+/, `http://127.0.0.1:${(http.address() as { port: number }).port}/i`);
      expect(await showAgyToTerminals(hidden)).toBe(true);
      http.close();
      expect(fs.readdirSync(path.join(home, "agy", "bin"))).toEqual(["agy.exe"]);
      expect(fs.existsSync(path.join(hidden, "agy", "bin", "agy.exe"))).toBe(false);
      fs.renameSync(kept, path.join(hidden, "agy", "bin", "agy.exe"));
      OUTSIDE.agyVisible = script;
      // (The real one is there already: nothing is downloaded.)
      expect(await showAgyToTerminals(hidden)).toBe(true);
    } finally {
      OUTSIDE.agyVisible = script;
      process.env.LOCALAPPDATA = was;
    }
    expect(fs.existsSync(path.join(hidden, "agy", "bin", "agy.exe"))).toBe(false);
    expect(fs.existsSync(path.join(home, "agy", "bin", "agy.exe"))).toBe(true);
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }, 90_000);

  it("are waited for only so long", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "store tools-"));
    process.env.PIGEON_STORE_HOME = home;
    asStore();
    const { runToolOutside } = await import("../src/main/first-run/outside");
    expect(await runToolOutside("Start-Sleep 3; exit 0", 200)).toBe("late");
    await new Promise((r) => setTimeout(r, 6000));
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }, 60_000);
});
