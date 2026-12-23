// The Microsoft Store's version: its folders, the engine that sits in them, and its own link.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const ENGINE = path.resolve(__dirname, "..", "..", "_sync");
const proc = process as { windowsStore?: boolean };

afterEach(() => {
  delete proc.windowsStore;
  delete process.env.PIGEON_STORE_WORKER;
  delete process.env.PIGEON_STORE_HOME;
  vi.resetModules();
});

describe("The Store version's folders", () => {
  it("are in ~/.pigeon, which every program sees, and nowhere else changes", async () => {
    const d = await import("../src/shared/dirs");
    const usual = d.defaultSyncHome();
    expect(usual).not.toContain(".pigeon");
    proc.windowsStore = true;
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
    // Anywhere else the usual folders, as before.
    expect(dirsOf("elsewhere").some((p) => p.includes(".pigeon") || p.startsWith(real))).toBe(false);
    fs.rmSync(base, { recursive: true, force: true });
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
    proc.windowsStore = true;
    const store = await import("../src/main/chat/notify");
    expect(store.parseProtocolArgs(["x.exe", "pigeon://review/1?ws=main"])).toEqual({ action: "review", requestId: "1" });
    expect(store.parseProtocolArgs(["x.exe", "conversations://review/1"])).toBeNull();
  });
});
