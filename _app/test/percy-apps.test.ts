// Percy's connected apps of every kind, against made-up ones: programs on this PC, web servers with a
// key, what comes through Claude Code, and which servers of which projects he gets.
import http from "node:http";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { allServers } from "../src/main/percy/all-servers.ts";
import { appsPort, type ClaudeApp, type ClaudeSide, type OwnServer } from "../src/main/percy/apps.ts";
import { claudeApps, toApps, toolId } from "../src/main/percy/claude-apps.ts";
import { loadSdk } from "../src/main/chat/sdk.ts";
import type { AppPort } from "../src/main/percy/ports.ts";

const FAKE = path.join(import.meta.dirname, "fake-mcp.mjs");
const program = (env: Record<string, string> = {}): OwnServer => ({ command: process.execPath, args: [FAKE], env });
const ends: (() => void)[] = [];
afterEach(() => ends.splice(0).forEach((f) => f()));
const use = (p: AppPort) => (ends.push(() => p.stop?.()), p);
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const until = async (f: () => boolean) => {
  for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => setTimeout(r, 50));
  return f();
};

describe("a server that is a program on this PC", () => {
  it("gives all its tools, is used with its key, and is closed at the end", async () => {
    const p = use(appsPort({ servers: () => ({}), own: () => ({ notes: program({ FAKE_KEY: "k1" }) }) }, () => []));
    expect((await p.tools("notes")).map((t) => [t.name, t.description, t.reads])).toEqual([["search_notes", "Search the notes", true], ["add_note", "Add a note", false]]);
    const [a, b] = await Promise.all([p.call("notes", "search_notes", { words: "tide" }), p.call("notes", "add_note", { text: "x" })]);
    expect(a.text).toMatch(/^search_notes \{"words":"tide"\} pid=\d+ key=k1$/);
    const pid = Number(/pid=(\d+)/.exec(a.text)![1]);
    expect(b.text).toContain(`pid=${pid}`); // one program for both
    p.stop!();
    expect(await until(() => !alive(pid))).toBe(true);
  });
  it("one that crashes says so, and starts again the next time", async () => {
    const p = use(appsPort({ servers: () => ({}), own: () => ({ notes: program() }) }, () => []));
    await expect(p.call("notes", "crash", {})).rejects.toThrow("It closed");
    expect((await p.call("notes", "search_notes", {})).text).toContain("search_notes");
  });
  it("one that can't start shows why, without its keys; tried again once it's put right, it's on", async () => {
    let s = program({ FAKE_BROKEN: "1" });
    const p = use(appsPort({ servers: () => ({}), own: () => ({ notes: s, gone: { command: "no-such-program-at-all" } }) }, () => []));
    const [gone, notes] = await p.check!();
    expect(gone.state).toBe("unavailable");
    expect(notes).toMatchObject({ name: "notes", from: "server", state: "unavailable" });
    expect(notes.why).toContain("no key");
    expect(notes.why).not.toContain("abcdefghijklmnop");
    s = program();
    expect((await p.again!("notes")).find((a) => a.name === "notes")!.state).toBe("on");
  });
  it("one switched off is never started", async () => {
    const p = use(appsPort({ servers: () => ({}), own: () => ({ notes: { command: "no-such-program-at-all" } }) }, () => ["notes"]));
    expect(await p.check!()).toEqual([{ name: "notes", from: "server", state: "off" }]);
    await expect(p.call("notes", "search_notes", {})).rejects.toThrow("switched off");
  });
});

it("a web server with a key of its own gets it", async () => {
  const keys: unknown[] = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      keys.push(req.headers["x-key"]);
      const m = JSON.parse(raw) as { id?: number; method: string };
      if (m.id === undefined) return void res.writeHead(202).end();
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: m.method === "tools/list" ? { tools: [{ name: "get_it" }] } : {} }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  ends.push(() => (server.close(), server.closeAllConnections()));
  const p = use(appsPort({ servers: () => ({}), own: () => ({ web: { url: `http://127.0.0.1:${(server.address() as { port: number }).port}/`, http_headers: { "x-key": "k" } } }) }, () => []));
  expect((await p.tools("web")).map((t) => t.name)).toEqual(["get_it"]);
  expect(new Set(keys)).toEqual(new Set(["k"]));
});

describe("what comes through Claude Code", () => {
  const status = [
    { name: "claude.ai Gmail", status: "connected", source: "claudeai", tools: [{ name: "search_mail", annotations: { readOnly: true } }, { name: "send_mail", annotations: {} }, { name: "tidy_up", annotations: { readOnly: true, destructive: true } }] },
    { name: "claude.ai Drive", status: "needs-auth", source: "claudeai" },
    { name: "figma", status: "failed", error: "ECONNREFUSED", scope: "dynamic" },
    { name: "old", status: "disabled" },
  ] as unknown as Parameters<typeof toApps>[0];
  it("its list, in his words", () => {
    const apps = toApps(status);
    expect(apps.map((a) => [a.name, a.from, a.state, a.why])).toEqual([["Gmail", "account", "on", undefined], ["Drive", "account", "sign-in", undefined], ["figma", "server", "unavailable", "ECONNREFUSED"]]);
    expect(apps[0].tools.map((t) => [t.name, t.reads])).toEqual([["search_mail", true], ["send_mail", false], ["tidy_up", false]]);
    expect(toolId("claude.ai Gmail", "search_mail")).toBe("mcp__claude_ai_Gmail__search_mail");
  });
  it("beside the others: groups, a name both have, sign-in and trying again", async () => {
    const did: unknown[] = [];
    const list: ClaudeApp[] = toApps(status);
    const claude: ClaudeSide = {
      list: async () => list,
      call: async (...a) => (did.push(a), { content: [{ type: "text", text: "hello" }] }),
      signIn: async (a) => (did.push(["sign-in", a]), "https://example.com/in"),
      reconnect: async (a) => void (did.push(["again", a]), (list[2].state = "on")),
      stop: () => did.push("stopped"),
    };
    const p = appsPort({ servers: () => ({ Gmail: { url: "http://127.0.0.1:1/", signIn: true } }), claude }, () => []);
    expect((await p.list()).map((a) => `${a.from} ${a.name} ${a.state}`)).toEqual(["account Drive sign-in", "account Gmail (Claude) on", "server figma unavailable", "server Gmail sign-in"]);
    expect(await p.call("Gmail (Claude)", "search_mail", { q: 1 })).toEqual({ text: "hello", isError: false });
    expect(await p.signIn!("Drive")).toBe("https://example.com/in");
    expect((await p.again!("figma")).find((a) => a.name === "figma")!.state).toBe("on");
    p.stop!();
    expect(did).toEqual([["Gmail", "search_mail", { q: 1 }], ["sign-in", "Drive"], ["again", "figma"], "stopped"]);
  });
  it.runIf(process.env.PERCY_CLAUDE)("with the real Claude Code and a made-up server: no message, no model", async () => {
    expect((await loadSdk(path.join(import.meta.dirname, ".."))).ok).toBe(true);
    const side = claudeApps({ claudePath: () => process.env.PERCY_CLAUDE!, signedIn: async () => false, cwd: () => process.env.TEMP!, servers: () => ({ "my notes": { type: "stdio", command: process.execPath, args: [FAKE], env: { FAKE_KEY: "k2" } } }), connectors: false });
    ends.push(() => side.stop());
    const p = appsPort({ servers: () => ({}), claude: side }, () => []);
    expect(await p.check!()).toEqual([{ name: "my notes", from: "server", state: "on" }]);
    expect((await p.tools("my notes")).map((t) => [t.name, t.reads])).toEqual([["search_notes", true], ["add_note", false]]);
    expect(await p.call("my notes", "search_notes", { words: "tide" })).toMatchObject({ text: expect.stringContaining('{"words":"tide"}'), isError: false });
    expect(await p.call("my notes", "nothing_like_it", {})).toEqual({ text: expect.stringContaining("words is missing"), isError: true });
  }, 60_000);
});

it("the servers of all projects: each once, and a name two use for different ones says whose", () => {
  const a = { command: "a" };
  const all = allServers(
    [{ cwd: "/home", label: null }, { cwd: "/boats", label: "boats" }, { cwd: "/shop", label: "shop" }, { cwd: "/gone", label: "gone" }],
    {
      exists: (p) => p !== "/gone",
      hubbed: (cwd) => ({ linear: { id: "1", url: "http://hub/1" }, ...(cwd === "/shop" ? { db: { id: "3", url: "http://hub/3" } } : cwd === "/boats" ? { db: { id: "2", url: "http://hub/2" } } : {}) }),
      direct: (url) => url.includes("known"),
      shared: (cwd) => ({ servers: { a, linear: { url: "https://linear" }, ...(cwd === "/shop" ? { a: { command: "other" }, db: { url: "https://db3" }, slow: { url: "https://known" } } : {}) }, claudeOnly: [], ...(cwd === "/boats" ? { asWritten: { figma: { type: "sse", url: "http://127.0.0.1:3845/sse" } } } : {}) }),
    },
  );
  expect(Object.keys(all.hub)).toEqual(["linear", "db", "db (shop)"]);
  expect(all.own).toEqual({ a: { command: "a", cwd: "/home" }, "a (shop)": { command: "other", cwd: "/shop" } });
  expect(all.claude).toEqual({ figma: { type: "sse", url: "http://127.0.0.1:3845/sse" }, slow: { type: "http", url: "https://known" } });
});

it("a server goes the way your chats reach it, so their sign-in is his", () => {
  const servers = {
    shared: { url: "https://shared.example/mcp" },
    db: { url: "https://db.example/mcp?project=1" },
    keyed: { url: "https://keyed.example/mcp?x=1", http_headers: { Authorization: "Bearer k" } },
    here: { url: "http://localhost:8080/mcp" },
    figma: { url: "https://figma.example/mcp", http_headers: { "X-Bundle": "1" } },
    tool: { command: "node" },
  };
  const d = {
    exists: () => true,
    hubbed: () => ({ shared: { id: "1", url: "http://hub/1" }, figma: { id: "2", url: "http://hub/2" } }),
    shared: () => ({ servers, claudeOnly: [], fromPlugin: { figma: "plugin:figma:figma", tool: "plugin:figma:tool" } }),
  };
  const all = allServers([{ cwd: "/home", label: null }], { ...d, claude: () => true });
  // The shared one through the hub; a program, one on this PC and one with its own key directly.
  expect(Object.keys(all.hub)).toEqual(["shared"]);
  expect(Object.keys(all.own)).toEqual(["keyed", "here", "tool"]);
  // One that signs in, and a plugin's under the name Claude Code keeps its sign-in by: through Claude Code.
  expect(all.claude).toEqual({ db: { type: "http", url: "https://db.example/mcp?project=1" }, "plugin:figma:figma": { type: "http", url: "https://figma.example/mcp", headers: { "X-Bundle": "1" } } });
  // Without Claude Code on this PC: as before.
  const alone = allServers([{ cwd: "/home", label: null }], d);
  expect([Object.keys(alone.hub), Object.keys(alone.own), Object.keys(alone.claude)]).toEqual([["shared", "figma"], ["db", "keyed", "here", "tool"], []]);
  // He sees a plugin's server by its own name.
  expect(toApps([{ name: "plugin:figma:figma", status: "connected", tools: [] }] as unknown as Parameters<typeof toApps>[0])).toMatchObject([{ id: "plugin:figma:figma", name: "figma", from: "server", state: "on" }]);
});
