// What kind of work a chat is doing, from each company's own tool names and kinds.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { ChatStatus } from "../src/shared/types";

vi.hoisted(() => {
  const dir = require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "doing-"));
  process.env.CONVERSATIONS_DATA_DIR = dir;
  process.env.CLAUDE_CONFIG_DIR = require("node:path").join(dir, "claude");
});
vi.mock("../src/main/log", () => ({ log: () => {} }));

const { doingOfCall, doingOfItem, doingOfTool } = await import("../src/main/chat/doing");
const { ChatSession } = await import("../src/main/chat/session");
const { CodexChatSession } = await import("../src/main/codex/session");
const { AgyChatSession } = await import("../src/main/antigravity/session");

const work = fs.mkdtempSync(path.join(os.tmpdir(), "doing-work-"));
const opts = { cwd: work, claudePath: "claude", machine: "Home PC", permissionMode: "default" as const, transcript: path.join(work, "t.jsonl") };

describe("a tool's kind", () => {
  it("Claude's", () => {
    const of = (...names: string[]) => names.map(doingOfTool);
    expect(of("Read", "Grep", "Glob", "WebFetch", "WebSearch")).toEqual(Array(5).fill("read"));
    expect(of("Edit", "Write", "MultiEdit", "NotebookEdit")).toEqual(Array(4).fill("write"));
    expect(of("Bash", "PowerShell")).toEqual(["run", "run"]);
    expect(of("mcp__conversations_browser__navigate", "mcp__claude-in-chrome__computer", "mcp__playwright__click")).toEqual(Array(3).fill("browse"));
    expect(of("mcp__linear__ListIssues", "Task", "TodoWrite", "constructor", "")).toEqual(Array(5).fill("other"));
  });
  it("Codex's: a command that only reads is reading", () => {
    expect(doingOfItem({ type: "commandExecution", command: "npm test", commandActions: [{ type: "unknown" }] })).toBe("run");
    expect(doingOfItem({ type: "commandExecution", command: "npm test" })).toBe("run");
    expect(doingOfItem({ type: "commandExecution", commandActions: [{ type: "read" }, { type: "search" }, { type: "listFiles" }] })).toBe("read");
    expect(doingOfItem({ type: "commandExecution", commandActions: [{ type: "read" }, { type: "unknown" }] })).toBe("run");
    expect([doingOfItem({ type: "fileChange" }), doingOfItem({ type: "webSearch" }), doingOfItem({ type: "mcpToolCall", server: "conversations_browser" }), doingOfItem({ type: "imageGeneration" })]).toEqual(["write", "read", "browse", "other"]);
  });
  it("Gemini's", () => {
    expect(["read", "search", "fetch", "edit", "execute", "think", undefined].map((k) => doingOfCall(k, null))).toEqual(["read", "read", "read", "write", "run", "other", "other"]);
    expect(doingOfCall("other", "conversations_browser")).toBe("browse");
  });
});

describe("a chat's status carries it, and drops it with the tool", () => {
  const seen = (s: { on(e: "status", f: (st: ChatStatus) => void): unknown }) => {
    const out: string[] = [];
    s.on("status", (st) => {
      const now = `${st.state}:${st.doing ?? "-"}`;
      if (out.at(-1) !== now) out.push(now);
    });
    return out;
  };
  it("Claude", () => {
    const s = new ChatSession(opts);
    const x = s as unknown as { q: unknown; handle(m: unknown): void };
    x.q = { interrupt: async () => {}, getContextUsage: async () => undefined };
    const got = seen(s as never);
    const start = (content_block: object) => x.handle({ type: "stream_event", event: { type: "content_block_start", content_block } });
    start({ type: "tool_use", id: "1", name: "Read" });
    start({ type: "thinking" });
    x.handle({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command: "npm test" } }] } });
    start({ type: "text" });
    x.handle({ type: "result", subtype: "success" });
    expect(got).toEqual(["running-tool:read", "thinking:-", "running-tool:run", "writing:-", "idle:-"]);
  });
  it("Codex", () => {
    const s = new CodexChatSession({ ...opts, model: "gpt-6-luna" });
    const x = s as unknown as { onNote(m: string, p: unknown): void };
    const got = seen(s as never);
    const item = (o: object) => x.onNote("item/started", { item: { id: "1", ...o } });
    item({ type: "commandExecution", command: "npm test" });
    item({ type: "reasoning" });
    item({ type: "fileChange", changes: [] });
    item({ type: "mcpToolCall", server: "conversations_browser", tool: "navigate" });
    x.onNote("item/agentMessage/delta", { delta: "Done" });
    expect(got).toEqual(["running-tool:run", "thinking:-", "running-tool:write", "running-tool:browse", "writing:-"]);
    s.close();
  });
  it("Gemini", () => {
    const s = new AgyChatSession({ ...opts, model: "gemini-helium" });
    const x = s as unknown as { turning: boolean; onUpdate(u: unknown): void };
    x.turning = true;
    const got = seen(s as never);
    x.onUpdate({ sessionUpdate: "tool_call", toolCallId: "1", kind: "read" });
    x.onUpdate({ sessionUpdate: "tool_call_update", toolCallId: "1", status: "completed" });
    x.onUpdate({ sessionUpdate: "tool_call", toolCallId: "2", kind: "execute" });
    expect(got.filter((x) => x !== "idle:-")).toEqual(["running-tool:read", "thinking:-", "running-tool:run"]);
    s.close();
  });
});
