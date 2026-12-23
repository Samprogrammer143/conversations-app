// The Store version's first screens, as the main process goes through them: a quick Continue, a
// cancel, an error half way, and sync set up later while chats are working.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FirstRunHost } from "../src/main/first-run/index";

const m = vi.hoisted(() => ({ here: new Set<string>(), parts: false, remote: null as string | null, install: async (_: string) => ({ ok: true }) as { ok: boolean; err?: string }, make: async () => ({ ok: true, remote: "https://github.com/me/x" }), tool: async () => ({ code: 0, out: "" }) }));
vi.mock("../src/main/log", () => ({ log: () => {} }));
vi.mock("../src/main/first-run/tools", () => ({ TOOLS: ["git", "node", "claude"], findTool: (id: string) => (m.here.has(id) ? id : null), installTool: async (id: string) => { const r = await m.install(id); if (r.ok) m.here.add(id); return r; } }));
vi.mock("../src/main/first-run/parts", () => ({ partsHere: () => m.parts, ensureParts: async () => ((m.parts = true), { ok: true }) }));
vi.mock("../src/main/first-run/github", () => ({ makeRepository: vi.fn(() => m.make()) }));
vi.mock("../src/main/first-run/move", () => ({ otherHere: () => false, finishHooks: async () => {} }));
vi.mock("../src/main/workspace", () => ({ baseEngine: () => "/x/sync.mjs", baseEnv: () => ({}), baseRepoDir: () => path.join(os.tmpdir(), "no-such-repo"), mainRemote: () => m.remote }));
vi.mock("../src/main/workspace-actions", () => ({ isRemote: () => true, runTool: () => m.tool(), setupError: () => "It didn't work." }));

const { FirstRun } = await import("../src/main/first-run/index");
const { makeRepository } = await import("../src/main/first-run/github");
const claude = fs.mkdtempSync(path.join(os.tmpdir(), "first-screens-"));
const make = (h: Partial<FirstRunHost> = {}) => {
  let done = false;
  const host = { isDone: () => done, setDone: () => void (done = true), changed: vi.fn(), restart: vi.fn(), quit: vi.fn(), refresh: async () => {}, working: () => 0, ...h };
  return { host, first: new FirstRun(host) };
};
const soon = () => new Promise((r) => setTimeout(r, 5));

beforeEach(() => {
  process.env.PIGEON_STORE_WORKER = "1";
  process.env.CLAUDE_CONFIG_DIR = claude;
  Object.assign(m, { here: new Set(), parts: false, remote: null, install: async () => ({ ok: true }), make: async () => ({ ok: true, remote: "https://github.com/me/x" }), tool: async () => ({ code: 0, out: "" }) });
  vi.mocked(makeRepository).mockClear();
});
afterEach(() => {
  delete process.env.PIGEON_STORE_WORKER;
  delete process.env.CLAUDE_CONFIG_DIR;
});

describe("The first screens", () => {
  it("stay where you went when Claude Code is still being looked for", async () => {
    let found = () => {};
    const { first } = make({ refresh: () => new Promise<void>((r) => (found = r)) });
    const installing = first.install();
    await soon();
    expect(first.state().tools.every((t) => t.state === "installed")).toBe(true);
    first.next();
    expect(first.state().screen).toBe("sync");
    first.skipSync();
    found();
    await installing;
    expect(first.state().screen).toBe("done");
    expect(first.pending()).toBe(false);
  });

  it("don't ask about sync again when it was set up while the window closed", () => {
    m.here = new Set(["git", "node", "claude"]);
    m.parts = true;
    m.remote = "https://github.com/me/x";
    const { first, host } = make();
    expect(first.pending()).toBe(false);
    expect(host.isDone()).toBe(true);
  });

  it("can be cancelled more than once", async () => {
    const { first } = make();
    let go = () => {};
    m.install = () => new Promise((r) => (go = () => r({ ok: true })));
    const one = first.install();
    first.cancel();
    expect(first.state().busy).toBe("stopping");
    go();
    await one;
    expect(first.state()).toMatchObject({ screen: "tools", busy: null });
    const two = first.install();
    expect(first.state().busy).toBeNull();
    first.cancel();
    go();
    await two;
    expect(first.state().busy).toBeNull();
  });

  it("can be used again after an error nobody expected", async () => {
    m.here = new Set(["git", "node", "claude"]);
    m.parts = true;
    const { first, host } = make();
    m.tool = async () => {
      throw new Error("EPERM");
    };
    await first.connect("https://github.com/me/x");
    expect(first.state()).toMatchObject({ screen: "sync", busy: null, error: "Something went wrong. Try again." });
    expect(host.restart).not.toHaveBeenCalled();
  });

  it("set sync up later once, and wait for chats that are working before the restart", async () => {
    vi.useFakeTimers();
    try {
      m.here = new Set(["git", "node", "claude"]);
      m.parts = true;
      let working = 1;
      const { first, host } = make({ working: () => working });
      first.skipSync();
      let made = () => {};
      m.make = () => new Promise((r) => (made = () => r({ ok: true, remote: "https://github.com/me/x" })));
      first.openSync();
      const making = first.makeRepo();
      first.openSync(); // the window closed, and opened again
      expect(first.state().busy).toBe("make");
      await first.makeRepo();
      expect(makeRepository).toHaveBeenCalledTimes(1);
      made();
      await vi.advanceTimersByTimeAsync(5000);
      expect(first.state().busy).toBe("restart");
      expect(host.restart).not.toHaveBeenCalled();
      working = 0;
      await vi.advanceTimersByTimeAsync(1500);
      await making;
      expect(host.restart).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
