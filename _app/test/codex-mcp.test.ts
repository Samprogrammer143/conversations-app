// Connected tools for Codex: Claude Code's MCP servers handed over, and the /mcp panel's rows.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { codexOwnServers, expandVars, projectRoot, sharedServers, toCodexServer, toPanelRows, windowsCommand, withoutOwn, withShared } from "../src/main/codex/mcp";
import { threadConfig } from "../src/main/codex/session";

function project(cfg: object, mcpJson?: object) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-mcp-"));
  const cwd = path.join(dir, "proj");
  fs.mkdirSync(cwd);
  const file = path.join(dir, ".claude.json");
  fs.writeFileSync(file, JSON.stringify(typeof cfg === "function" ? (cfg as (c: string) => object)(cwd) : cfg));
  if (mcpJson) fs.writeFileSync(path.join(cwd, ".mcp.json"), JSON.stringify(mcpJson));
  return { cwd, file };
}

describe("a Claude Code server in Codex's shape", () => {
  it("programs keep their command, arguments and environment", () => {
    expect(toCodexServer({ command: "node", args: ["s.js", 3], env: { A: "1", B: 2 } }, {}, "linux")).toEqual({ command: "node", args: ["s.js"], env: { A: "1" } });
    expect(toCodexServer({ type: "stdio", command: "x" }, {}, "linux")).toEqual({ command: "x", args: [] });
  });
  it("http servers keep their address and headers", () => {
    expect(toCodexServer({ type: "http", url: "https://a/mcp", headers: { Authorization: "Bearer t" } })).toEqual({ url: "https://a/mcp", http_headers: { Authorization: "Bearer t" } });
    expect(toCodexServer({ url: "http://localhost:8080/mcp" })).toEqual({ url: "http://localhost:8080/mcp" });
  });
  it("SSE and broken entries can't go", () => {
    expect(toCodexServer({ type: "sse", url: "https://a/sse" })).toBeNull();
    expect(toCodexServer({ type: "stdio" })).toBeNull();
  });
});

describe("as Claude Code reads its config", () => {
  it("expands ${VAR} and ${VAR:-default}; an unset one with no default can't go", () => {
    const env = { TOKEN: "abc", EMPTY: "" };
    expect(expandVars("Bearer ${TOKEN}", env)).toBe("Bearer abc");
    expect(expandVars("${PORT:-8080}/${EMPTY:-x}", env)).toBe("8080/x");
    expect(() => expandVars("${NOPE}", env)).toThrow();
    expect(toCodexServer({ type: "http", url: "https://h/${TOKEN}", headers: { Authorization: "Bearer ${TOKEN}" } }, env)).toEqual({ url: "https://h/abc", http_headers: { Authorization: "Bearer abc" } });
  });
  it("on Windows, npx and other .cmd shims go through cmd /c; real programs start directly", () => {
    const env = { PATH: "C:\\bin;C:\\node" };
    const has = (p: string) => p === path.join("C:\\node", "node.exe");
    expect(windowsCommand("npx", ["-y", "srv"], env, "win32", has)).toEqual({ command: "cmd", args: ["/c", "npx", "-y", "srv"] });
    expect(windowsCommand("node", ["s.js"], env, "win32", has)).toEqual({ command: "node", args: ["s.js"] });
    expect(windowsCommand("C:\\tools\\srv.exe", [], env, "win32", has)).toEqual({ command: "C:\\tools\\srv.exe", args: [] });
    expect(windowsCommand("npx", ["x"], env, "linux", has)).toEqual({ command: "npx", args: ["x"] });
  });
});

describe("the servers a chat in a folder has", () => {
  it("a submodule is its own project, not its parent's", () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), "parent-"));
    const sub = path.join(parent, "sub");
    fs.mkdirSync(path.join(parent, ".git", "modules", "sub"), { recursive: true });
    fs.mkdirSync(sub);
    fs.writeFileSync(path.join(sub, ".git"), "gitdir: ../.git/modules/sub\n");
    expect(path.resolve(projectRoot(sub))).toBe(path.resolve(sub));
  });

  it("in its own copy (a worktree), the project's own settings", () => {
    const { cwd, file } = project((c: string) => ({ projects: { [c]: { mcpServers: { local: { command: "l" } } } } }));
    // A worktree: .git is a file pointing into the project's .git/worktrees/<n>.
    const gitdir = path.join(cwd, ".git", "worktrees", "w1");
    fs.mkdirSync(gitdir, { recursive: true });
    fs.writeFileSync(path.join(gitdir, "commondir"), "../..");
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), "copy-"));
    fs.writeFileSync(path.join(copy, ".git"), `gitdir: ${gitdir}\n`);
    expect(path.resolve(projectRoot(copy))).toBe(path.resolve(cwd));
    expect(Object.keys(sharedServers(copy, file).servers)).toEqual(["local"]);
  });
  it("leaves out servers turned off in Claude Code, and lists unset ${VAR} ones as Claude only", () => {
    const { cwd, file } = project((c: string) => ({ mcpServers: { a: { command: "a" }, b: { command: "b" }, gh: { type: "http", url: "https://gh", headers: { Authorization: "Bearer ${GH_TOKEN_UNSET_X}" } } }, projects: { [c]: { disabledMcpServers: ["b"] } } }));
    const r = sharedServers(cwd, file, {});
    expect(Object.keys(r.servers)).toEqual(["a"]);
    expect(r.claudeOnly).toEqual([{ name: "gh", why: "needs ${GH_TOKEN_UNSET_X}, which isn't set for the app" }]);
  });
  it("approvals in the project's .claude/settings.local.json count", () => {
    const { cwd, file } = project({}, { mcpServers: { ok: { url: "https://ok/mcp" } } });
    fs.mkdirSync(path.join(cwd, ".claude"));
    fs.writeFileSync(path.join(cwd, ".claude", "settings.local.json"), JSON.stringify({ enabledMcpjsonServers: ["ok"] }));
    expect(Object.keys(sharedServers(cwd, file, {}).servers)).toEqual(["ok"]);
  });

  it("yours, the project's and the approved .mcp.json ones; later scopes win a name", () => {
    const { cwd, file } = project(
      (c: string) => ({
        mcpServers: { mine: { command: "a" }, both: { command: "user" }, old: { type: "sse", url: "https://x/sse" } },
        // Forward slashes, as Claude Code writes them; another case too, on Windows only (a Mac's folders are case-sensitive).
        projects: { [process.platform === "win32" ? c.replace(/\\/g, "/").toUpperCase() : c]: { mcpServers: { both: { command: "local" } }, enabledMcpjsonServers: ["ok"] } },
      }),
      { mcpServers: { ok: { url: "https://ok/mcp" }, unapproved: { command: "evil" } } },
    );
    const r = sharedServers(cwd, file);
    expect(Object.keys(r.servers).sort()).toEqual(["both", "mine", "ok"]);
    expect(r.servers.both).toEqual(toCodexServer({ command: "local" }));
    expect(r.claudeOnly).toEqual([{ name: "old", why: "uses SSE, which Codex doesn't support" }]);
  });
  it("all of .mcp.json when you allowed them all, except those you turned off", () => {
    const { cwd, file } = project((c: string) => ({ projects: { [c]: { enableAllProjectMcpServers: true, disabledMcpjsonServers: ["no"] } } }), { mcpServers: { yes: { command: "y" }, no: { command: "n" } } });
    expect(Object.keys(sharedServers(cwd, file).servers)).toEqual(["yes"]);
  });
  it("names Codex can't take are skipped; no config is nothing", () => {
    const { cwd, file } = project({ mcpServers: { "bad name": { command: "a" }, "x.y": { command: "b" } } });
    expect(sharedServers(cwd, file).servers).toEqual({});
    expect(sharedServers(cwd, path.join(cwd, "missing.json"))).toEqual({ servers: {}, claudeOnly: [] });
  });
});

describe("Codex's own servers", () => {
  it("win over a shared one of the same name", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "codexhome-"));
    fs.writeFileSync(path.join(home, "config.toml"), 'model = "x"\n[mcp_servers.github]\ncommand = "gh"\n[mcp_servers."my-db"]\nurl = "u"\n');
    const own = codexOwnServers(home);
    expect([...own].sort()).toEqual(["github", "my-db"]);
    expect(Object.keys(withoutOwn({ github: { command: "a" }, figma: { url: "f" } }, own))).toEqual(["figma"]);
    expect(codexOwnServers(path.join(home, "missing")).size).toBe(0);
    fs.writeFileSync(path.join(home, "config.toml"), 'mcp_servers.dotted.command = "d"\nmcp_servers = { inl = { command = "i" }, "q-x" = { url = "u" } }\n');
    expect([...codexOwnServers(home)].sort()).toEqual(["dotted", "inl", "q-x"]);
    // Keys inside a server (env = { … }) aren't servers.
    fs.writeFileSync(path.join(home, "config.toml"), 'mcp_servers = { a = { command = "x", env = { K = "v" } }, b = { url = "u" } }\n');
    expect([...codexOwnServers(home)].sort()).toEqual(["a", "b"]);
  });
});

describe("the /mcp panel for a Codex chat", () => {
  it("reads Codex's states", () => {
    const rows = toPanelRows([
      { name: "a", runtimeStatus: "connected", tools: { t: { name: "t", description: "d" } } },
      { name: "b", runtimeStatus: "authenticationRequired" },
      { name: "c", runtimeStatus: "failed", toolsError: "boom" },
      { name: "d", runtimeStatus: "starting", httpUrl: "https://d" },
      { name: "e", runtimeStatus: null, authStatus: "notLoggedIn" },
      { runtimeStatus: "connected" },
    ]);
    expect(rows.map((r) => [r.name, r.status])).toEqual([["a", "connected"], ["b", "needs-auth"], ["c", "failed"], ["d", "pending"], ["e", "needs-auth"]]);
    expect(rows[0]).toMatchObject({ toolCount: 1, tools: [{ name: "t", description: "d" }], transport: "stdio" });
    expect(rows[3].transport).toBe("http");
  });
  it("adds the shared servers Codex hasn't got yet, and the Claude-only ones turned off", () => {
    const rows = withShared(toPanelRows([{ name: "a", runtimeStatus: "connected" }]), {
      servers: { a: { command: "x" }, web: { url: "https://w" } },
      claudeOnly: [{ name: "old", why: "uses SSE, which Codex doesn't support" }],
    });
    expect(rows.map((r) => [r.name, r.status])).toEqual([["a", "connected"], ["web", "pending"], ["old", "disabled"]]);
    expect(rows[1]).toMatchObject({ transport: "http", error: "Connects with this chat's next message" });
    expect(rows[2].error).toBe("Claude only: it uses SSE, which Codex doesn't support");
    expect(withShared([], null)).toEqual([]);
  });
});

describe("a thread's settings", () => {
  it("only what is there", () => {
    expect(threadConfig(null, {})).toBeUndefined();
    expect(threadConfig("high", {})).toEqual({ model_reasoning_effort: "high" });
    expect(threadConfig(null, { a: { command: "x" } })).toEqual({ mcp_servers: { a: { command: "x" } } });
  });
});
