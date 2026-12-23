// The Store version's first screens, as the main process goes through them: a quick Continue, a
// cancel, an error half way, and sync set up later while chats are working.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FirstRunHost } from "../src/main/first-run/index";

const m = vi.hoisted(() => ({ here: new Set<string>(), parts: false, remote: null as string | null, install: async (_: string) => ({ ok: true }) as { ok: boolean; err?: string }, make: async () => ({ ok: true, remote: "https://github.com/me/x" }), tool: async () => ({ code: 0, out: "" }) }));
vi.mock("../src/main/log", () => ({ log: () => {} }));
vi.mock("../src/main/first-run/tools", () => ({ TOOLS: ["git", "node", "claude", "codex", "agy"], isChatTool: (id: string) => ["claude", "codex", "agy"].includes(id), findTool: (id: string) => (m.here.has(id) ? id : null), installTool: async (id: string) => { const r = await m.install(id); if (r.ok) m.here.add(id); return r; } }));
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
    first.choose("claude", true);
    const installing = first.install();
    await soon();
    expect(first.state().tools.map((t) => `${t.id} ${t.state}`)).toEqual(["git installed", "node installed", "claude installed", "codex missing", "agy missing", "parts installed"]);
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

  it("install whoever you choose, and nobody else", async () => {
    const asked: string[] = [];
    m.install = async (id) => (asked.push(id), { ok: true });
    const { first } = make();
    first.choose("codex", true);
    first.choose("agy", true);
    first.choose("agy", false);
    first.choose("rm -rf", true);
    expect(first.state().chosen).toEqual(["codex"]);
    await first.install();
    expect(asked).toEqual(["git", "node", "codex"]);
  });

  describe("and the chats already on this PC", () => {
    const rows = [
      { folder: "C:\\work\\site", name: "site", shown: "work\\site", claude: 2, codex: 1 },
      { folder: "C:\\old", name: "old", shown: "C:\\old", claude: 4, codex: 0 },
    ];
    const earlier = (o: Partial<{ decided: boolean; found: typeof rows }> = {}) => ({ decided: () => !!o.decided, find: async () => o.found ?? rows, choose: vi.fn(async (_: string[]) => {}) });
    beforeEach(() => {
      m.here = new Set(["git", "node", "claude"]);
      m.parts = true;
    });

    it("bring in only the projects you leave on, before sync is asked about", async () => {
      const e = earlier();
      const { first } = make({ earlier: e });
      first.next();
      expect(first.state()).toMatchObject({ screen: "import", earlier: null });
      await soon();
      expect(first.state().earlier).toEqual(rows);
      expect(e.choose).not.toHaveBeenCalled();
      await first.bringIn(["C:\\work\\site", "C:\\somewhere\\else"]);
      expect(e.choose).toHaveBeenCalledWith(["C:\\work\\site"]);
      expect(first.state()).toMatchObject({ screen: "sync", busy: null });
    });

    it("bring in none with Not now, and an answer that isn't a list", async () => {
      for (const answer of [[], null]) {
        const e = earlier();
        const { first } = make({ earlier: e });
        first.next();
        await soon();
        await first.bringIn(answer);
        expect(e.choose).toHaveBeenCalledWith([]);
      }
    });

    it("aren't asked about when there are none, or it was answered before", async () => {
      for (const e of [earlier({ found: [] }), earlier({ decided: true })]) {
        const { first } = make({ earlier: e });
        first.next();
        await soon();
        expect(first.state().screen).toBe("sync");
        expect(e.choose).not.toHaveBeenCalled();
      }
    });

    it("stay on the screen when bringing them in goes wrong", async () => {
      const lost = make({ earlier: { ...earlier(), find: async () => { throw new Error("EIO"); } } }).first;
      lost.next();
      await new Promise((r) => setTimeout(r, 0));
      // Asked again, never on to the sync.
      expect(lost.state()).toMatchObject({ screen: "import", earlier: null, error: expect.stringContaining("earlier chats") });
      const e = { ...earlier(), choose: async () => { throw new Error("EPERM"); } };
      const { first } = make({ earlier: e });
      first.next();
      await soon();
      await first.bringIn([rows[0].folder]);
      expect(first.state()).toMatchObject({ screen: "import", busy: null, error: "Something went wrong. Try again." });
    });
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
    expect(first.state().screen).toBe("tools");
    await first.install(); // everything is here: straight on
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
      first.next();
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
