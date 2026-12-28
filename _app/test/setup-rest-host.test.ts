// The rest of your setup as main.ts has it: what a window may ask for, and signing in.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MemoryShelf } from "./helpers/memory-shelf";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "rest-host-")));
const before = { ...process.env };
process.env.CLAUDE_CONFIG_DIR = path.join(root, "claude");
process.env.CONVERSATIONS_DATA_DIR = path.join(root, "data");
vi.mock("../src/main/paths", async (old) => ({ ...(await old<object>()), appDataDir: () => path.join(root, "data"), claudeDir: () => path.join(root, "claude") }));
vi.mock("../src/main/log", () => ({ log: () => {} }));
const { startRest } = await import("../src/main/setup/rest/host");
const { REMOTE_CHANNELS } = await import("../src/main/remote/phone-link");
const { restId } = await import("../src/main/setup/rest/index");
const opened: unknown[][] = [];
let claude: string | null = "claude.exe";
let shelf: MemoryShelf | null = null;
let rest: ReturnType<typeof startRest>;
beforeAll(() => {
  rest = startRest({ shelf: () => shelf, pc: () => "Laptop", codexDir: () => path.join(root, "codex"), projects: () => ({ "github.com/me/web": path.join(root, "web") }), projectName: () => "web", claude: async () => claude, codex: () => "codex.exe", protector: { available: () => false, encrypt: () => Buffer.alloc(0), decrypt: () => "" }, terminal: (...a) => void opened.push(a), tell: () => {} });
});
afterAll(() => {
  rest.stop();
  process.env = before;
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});

describe("what a window can ask", () => {
  it("is nothing a phone can", () => expect(Object.keys(rest.handlers).filter((c) => REMOTE_CHANNELS.has(c))).toEqual([]));
  it("without a store: says so, and brings nothing", async () => {
    expect(await rest.handlers["rest:compare"]()).toMatchObject({ state: "none", items: [], sharing: false });
    expect(await rest.handlers["rest:bring"](["server//x"])).toMatchObject({ done: [] });
    expect(await rest.handlers["rest:bring"]({ not: "a list" })).toMatchObject({ done: [] });
  });
  it("shares only for a plain yes", async () => {
    shelf = new MemoryShelf("Laptop");
    fs.mkdirSync(path.join(root, "claude", "commands"), { recursive: true });
    fs.writeFileSync(path.join(root, "claude", "commands", "ship.md"), "ship");
    await rest.handlers["rest:share"]("yes");
    expect(shelf.kinds.size).toBe(0);
    expect(await rest.handlers["rest:share"](true)).toMatchObject({ sent: 1 });
  });
});

describe("signing in", () => {
  const sign = (...ids: string[]) => ((opened.length = 0), rest.handlers["rest:signIn"](ids));
  it("is the tool's own, in the project's folder when it is a project's", async () => {
    expect(await sign(restId("server", "linear", null), restId("server", "notion", "github.com/me/web"), restId("codex-server", "docs", null))).toEqual({ ok: true });
    expect(opened).toEqual([[os.homedir(), "claude.exe", ["mcp", "login", "linear"]], [path.join(root, "web"), "claude.exe", ["mcp", "login", "notion"]], [os.homedir(), "codex.exe", ["mcp", "login", "docs"]]]);
  });
  it("never puts anything on a command line that means something there", async () => {
    for (const name of ["--help", "a & calc", "a;b", 'a"b', "a%PATH%", "$(x)", ""]) {
      expect((await sign(restId("server", name, null))).ok, name).toBe(false);
      expect(opened, name).toEqual([]);
    }
    expect((await sign(restId("skill", "x", null))).ok).toBe(false);
    expect((await sign("%")).ok).toBe(false);
  });
  it("says when the tool isn’t here", async () => {
    claude = null;
    expect(await sign(restId("server", "linear", null))).toMatchObject({ ok: false, err: expect.stringMatching(/isn’t here yet/) });
  });
});
