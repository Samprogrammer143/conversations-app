// Connected tools for Codex: Claude Code's MCP servers handed over, and the /mcp panel's rows.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { sharedServers, toCodexServer, toPanelRows, withShared } from "../src/main/codex/mcp";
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
    expect(toCodexServer({ command: "node", args: ["s.js", 3], env: { A: "1", B: 2 } })).toEqual({ command: "node", args: ["s.js"], env: { A: "1" } });
    expect(toCodexServer({ type: "stdio", command: "x" })).toEqual({ command: "x", args: [] });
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

describe("the servers a chat in a folder has", () => {
  it("yours, the project's and the approved .mcp.json ones; later scopes win a name", () => {
    const { cwd, file } = project(
      (c: string) => ({
        mcpServers: { mine: { command: "a" }, both: { command: "user" }, old: { type: "sse", url: "https://x/sse" } },
        projects: { [c.replace(/\\/g, "/").toUpperCase()]: { mcpServers: { both: { command: "local" } }, enabledMcpjsonServers: ["ok"] } },
      }),
      { mcpServers: { ok: { url: "https://ok/mcp" }, unapproved: { command: "evil" } } },
    );
    const r = sharedServers(cwd, file);
    expect(Object.keys(r.servers).sort()).toEqual(["both", "mine", "ok"]);
    expect(r.servers.both).toEqual({ command: "local", args: [] });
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
