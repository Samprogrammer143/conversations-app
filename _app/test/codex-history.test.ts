// One transcript whichever company answers: Claude Code's transcript as Codex's history,
// and Codex's items written back into it in Claude Code's shape.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { appendEntries, claudeHandover, CLAUDE_HANDOVER_MAX, EntryWriter, lastReplyIsCodex, readForHandover, historyFor, lastUuid, patchFromDiff, readEntries, stepsFor, toResponseItems, toTurns, unwrapShell, type Entry } from "../src/main/codex/history";
import { codexPolicy, decisionFor, denyFor, labelFor, limitError, sharedInstructions } from "../src/main/codex/session";
import { modelLabel, toChoices } from "../src/main/codex/models";
import { parseToolCalls } from "./helpers/parse-calls";

const user = (uuid: string, parent: string | null, content: unknown, extra: Partial<Entry> = {}): Entry => ({ type: "user", uuid, parentUuid: parent, isSidechain: false, message: { role: "user", content }, ...extra });
const assistant = (uuid: string, parent: string | null, content: unknown[], extra: Partial<Entry> = {}): Entry => ({ type: "assistant", uuid, parentUuid: parent, isSidechain: false, message: { role: "assistant", model: "claude-opus-5-5", content }, ...extra });

const CLAUDE_CHAT: Entry[] = [
  { type: "mode", sessionId: "s" } as Entry,
  user("u1", null, "Make the season picker roll over after October"),
  assistant("a1", "u1", [{ type: "text", text: "Looking at it." }, { type: "tool_use", id: "t1", name: "Read", input: { file_path: "lib/seasons.ts" } }]),
  user("r1", "a1", [{ type: "tool_result", tool_use_id: "t1", content: "export const x = 1" }]),
  assistant("a2", "r1", [{ type: "text", text: "Done: it rolls over now." }]),
  user("side", "a2", "an agent's prompt", { isSidechain: true }),
  user("note", "a2", [{ type: "text", text: "Thanks" }, { type: "text", text: "<referenced-chats>\nThe user's message links…" }]),
];

describe("the transcript as Codex's history", () => {
  it("reads the conversation as turns, with each step written out and the app's notes left out", () => {
    const turns = toTurns(CLAUDE_CHAT);
    expect(turns.map((t) => t.role)).toEqual(["user", "assistant", "user"]);
    expect(turns[1].text).toContain("Looking at it.");
    expect(turns[1].text).toContain("[Used Read]");
    expect(turns[1].text).toContain("export const x = 1");
    expect(turns[1].text).toContain("Done: it rolls over now.");
    expect(turns[2].text).toBe("Thanks");
    expect(JSON.stringify(turns)).not.toContain("an agent's prompt");
  });

  it("makes Responses API message items, keeping the newest part when the chat is long", () => {
    const items = toResponseItems([{ role: "user", text: "a".repeat(10) }, { role: "assistant", text: "b".repeat(10) }, { role: "user", text: "c".repeat(10) }], 25) as { role: string; content: { type: string; text: string }[] }[];
    expect(items[0].content[0].text).toMatch(/first 1 turns of this chat are left out/);
    expect(items.slice(1).map((i) => [i.role, i.content[0].type])).toEqual([
      ["assistant", "output_text"],
      ["user", "input_text"],
    ]);
  });

  it("hands over only what the thread hasn't seen: Claude's turns since, never Codex's own", () => {
    const later: Entry[] = [...CLAUDE_CHAT, assistant("x1", "note", [{ type: "text", text: "Codex said this" }], { codex: { threadId: "t", model: "gpt-6-sol" } }), user("u2", "x1", "Back to Claude"), assistant("c2", "u2", [{ type: "text", text: "Claude again" }])];
    const items = JSON.stringify(historyFor(later, "note", "t"));
    expect(items).toContain("Back to Claude");
    expect(items).toContain("Claude again");
    expect(items).not.toContain("Codex said this");
    expect(items).not.toContain("Make the season picker");
    // A thread that lost its place (the entry is gone) gets the whole chat.
    expect(JSON.stringify(historyFor(later, "missing"))).toContain("Make the season picker");
    expect(historyFor(CLAUDE_CHAT, "note", "t")).toEqual([]);
  });

  it("hands over Codex turns from another thread (another PC's), not this thread's own", () => {
    const later: Entry[] = [...CLAUDE_CHAT, assistant("x1", "note", [{ type: "text", text: "Mine" }], { codex: { threadId: "here", model: "gpt-6-sol" } }), assistant("x2", "x1", [{ type: "text", text: "From the laptop" }], { codex: { threadId: "laptop", model: "gpt-6-sol" } })];
    const items = JSON.stringify(historyFor(later, "note", "here"));
    expect(items).toContain("From the laptop");
    expect(items).not.toContain("Mine");
  });

  it("keeps the end of a newest turn too long to fit, rather than nothing", () => {
    const items = toResponseItems([{ role: "user", text: "q" }, { role: "assistant", text: "x".repeat(100) + "THE END" }], 20) as { content: { text: string }[] }[];
    expect(items.length).toBeGreaterThan(0);
    expect(JSON.stringify(items)).toContain("THE END");
  });

  it("records your images with your message, as Claude Code does", () => {
    const w = new EntryWriter({ sessionId: "s", cwd: "/x", threadId: "t", model: "gpt-6-sol", version: "codex" }, null);
    const u = w.user("Look", [{ mediaType: "image/png", data: "AAAA" }]);
    expect(u.message!.content).toEqual([{ type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } }, { type: "text", text: "Look" }]);
  });
});

describe("Codex's turns written into the transcript", () => {
  const ctx = { sessionId: "chat-1", cwd: "C:\\proj", threadId: "th-1", model: "gpt-6-sol", version: "codex 0.177.4" };

  it("chains entries, marks them as Codex's (not your message), in Claude Code's shape", () => {
    const w = new EntryWriter(ctx, "a2");
    const u = w.user("Carry on");
    const a = w.assistantText("On it.");
    expect(u.parentUuid).toBe("a2");
    expect(a.parentUuid).toBe(u.uuid);
    expect(u.codex).toBeUndefined();
    expect(a.codex).toEqual({ threadId: "th-1", model: "gpt-6-sol" });
    expect(a.message).toMatchObject({ role: "assistant", model: "gpt-6-sol", content: [{ type: "text", text: "On it." }] });
    expect(a.sessionId).toBe("chat-1");
    expect(w.last).toBe(a.uuid);
  });

  it("writes a command as Bash, with its output, and a declined or failed one as an error", () => {
    const w = new EntryWriter(ctx, null);
    const ok = stepsFor(w, { type: "commandExecution", command: '"C:\\\\WINDOWS\\\\System32\\\\WindowsPowerShell\\\\v1.0\\\\powershell.exe" -Command \'npm test\'', status: "completed", aggregatedOutput: "12 passed", exitCode: 0 });
    expect(ok).toHaveLength(2);
    expect((ok[0].message!.content as { name: string; input: { command: string } }[])[0]).toMatchObject({ name: "Bash", input: { command: "npm test" } });
    expect((ok[1].message!.content as { tool_use_id: string; content: string; is_error?: boolean }[])[0]).toMatchObject({ content: "12 passed" });
    expect((ok[1].message!.content as { tool_use_id: string }[])[0].tool_use_id).toBe((ok[0].message!.content as { id: string }[])[0].id);
    const no = stepsFor(w, { type: "commandExecution", command: "rm -rf x", status: "declined", aggregatedOutput: null, exitCode: null });
    expect((no[1].message!.content as { is_error?: boolean; content: string }[])[0]).toMatchObject({ is_error: true, content: "The user declined this command." });
    const bad = stepsFor(w, { type: "commandExecution", command: "npm test", status: "completed", aggregatedOutput: "1 failed", exitCode: 1 });
    expect((bad[1].message!.content as { is_error?: boolean; content: string }[])[0].content).toContain("[exit code 1]");
  });

  it("writes each changed file as Edit or Write, with its diff for the chat to draw", () => {
    const w = new EntryWriter(ctx, null);
    const steps = stepsFor(w, {
      type: "fileChange",
      status: "completed",
      changes: [
        { path: "lib/seasons.ts", kind: { type: "update", move_path: null }, diff: "--- a/lib/seasons.ts\n+++ b/lib/seasons.ts\n@@ -1,2 +1,2 @@\n const a = 1;\n-const b = 2;\n+const b = 3;\n" },
        { path: "lib/new.ts", kind: { type: "add" }, diff: "@@ -0,0 +1,2 @@\n+line one\n+line two\n" },
      ],
    });
    expect(steps).toHaveLength(4);
    expect((steps[0].message!.content as { name: string }[])[0].name).toBe("Edit");
    expect(steps[1].toolUseResult).toMatchObject({ filePath: "lib/seasons.ts", structuredPatch: [{ lines: [" const a = 1;", "-const b = 2;", "+const b = 3;"] }] });
    expect((steps[2].message!.content as { name: string; input: { content: string } }[])[0]).toMatchObject({ name: "Write", input: { content: "line one\nline two" } });
    // The app's own transcript reader draws them as edits with their diffs.
    const calls = parseToolCalls(steps);
    expect(calls.map((c) => [c.kind, c.diff?.additions, c.diff?.removals])).toEqual([
      ["edit", 1, 1],
      ["write", 2, 0],
    ]);
  });

  it("writes MCP tool calls under the server's name, and web searches as WebSearch", () => {
    const w = new EntryWriter(ctx, null);
    const mcp = stepsFor(w, { type: "mcpToolCall", server: "figma", tool: "get_screenshot", arguments: { node: "1:2" }, result: { content: [{ type: "text", text: "ok" }] }, error: null });
    expect((mcp[0].message!.content as { name: string }[])[0].name).toBe("mcp__figma__get_screenshot");
    expect((stepsFor(w, { type: "webSearch", query: "codex docs" })[0].message!.content as { name: string }[])[0].name).toBe("WebSearch");
    expect(stepsFor(w, { type: "reasoning", summary: [] })).toEqual([]);
  });

  it("appends to the file, and finds the last entry of the conversation itself", () => {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "codex-hist-")), "x.jsonl");
    appendEntries(f, CLAUDE_CHAT);
    fs.appendFileSync(f, "{half a line\n");
    const back = readEntries(f);
    expect(back).toHaveLength(CLAUDE_CHAT.length);
    expect(lastUuid(back)).toBe("note");
  });

  it("finds the command inside Codex's shell wrapper, and diff hunks in a unified diff", () => {
    expect(unwrapShell(`"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command 'echo hello'`)).toBe("echo hello");
    expect(unwrapShell("/bin/bash -lc 'ls -la'")).toBe("ls -la");
    expect(unwrapShell("npm test")).toBe("npm test");
    expect(patchFromDiff("@@ -1 +1 @@\n-a\n+b\n@@ -9 +9 @@\n c\n")).toEqual([{ lines: ["-a", "+b"] }, { lines: [" c"] }]);
  });
});

describe("Codex's settings, answers and names", () => {
  it("maps the four permission modes onto Codex's approvals and sandbox", () => {
    expect(codexPolicy("default")).toEqual({ approvalPolicy: "untrusted", sandbox: "workspace-write", approvalsReviewer: "user", autoAcceptEdits: false });
    // Accept edits still asks before commands (as Claude Code does), only file changes go ahead.
    expect(codexPolicy("acceptEdits")).toMatchObject({ approvalPolicy: "untrusted", autoAcceptEdits: true });
    expect(codexPolicy("auto")).toEqual({ approvalPolicy: "on-request", sandbox: "workspace-write", approvalsReviewer: "auto_review", autoAcceptEdits: false });
    expect(codexPolicy("plan").sandbox).toBe("read-only");
    // No mode lets commands run without anyone looking.
    for (const m of ["default", "acceptEdits", "auto", "plan"] as const) expect(codexPolicy(m).approvalPolicy).not.toBe("never");
  });
  it("answers Codex's requests in each request's own words", () => {
    expect(decisionFor("item/commandExecution/requestApproval", "allow", {})).toEqual({ decision: "accept" });
    expect(decisionFor("item/fileChange/requestApproval", "allow-always", {})).toEqual({ decision: "acceptForSession" });
    expect(decisionFor("item/commandExecution/requestApproval", "deny", {})).toEqual({ decision: "decline" });
    expect(decisionFor("item/permissions/requestApproval", "allow", { permissions: { network: { enabled: true } } })).toEqual({ permissions: { network: { enabled: true } }, scope: "turn" });
    expect(denyFor("item/tool/requestUserInput")).toEqual({ answers: {} });
    expect(denyFor("mcpServer/elicitation/request")).toEqual({ action: "decline", content: null, _meta: null });
  });
  it("names models as the menu does, and keeps hidden ones out", () => {
    expect(labelFor("gpt-6-sol")).toBe("GPT-6 Sol");
    expect(modelLabel("GPT-6-Luna", "gpt-6-luna")).toBe("GPT-6 Luna");
    expect(modelLabel("", "gpt-5.6-terra")).toBe("GPT-5.6 Terra");
    const list = toChoices([{ model: "gpt-6-luna", displayName: "GPT-6-Luna", description: "Fast", supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "weird" }] }, { model: "gpt-reserve", hidden: true }]);
    expect(list).toEqual([{ value: "gpt-6-luna", label: "GPT-6 Luna", hint: "Fast", current: true, company: "OpenAI", efforts: ["low"] }]);
  });
  it("says when ChatGPT's usage limit is reached", () => {
    expect(limitError("You've hit your usage limit. Try again later.")).toMatchObject({ kind: "limit" });
    expect(limitError("network error")).toBeNull();
    // A passing "too many requests" Codex retries itself isn't the plan's limit.
    expect(limitError("429 Too Many Requests")).toBeNull();
    expect(limitError("rate limit exceeded, retrying")).toBeNull();
  });
  it("hands Codex what Claude remembers about the project (its memory index), as Claude has it", async () => {
    const { encodeCwd } = await import("../src/main/resume-folder");
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
    const proj = fs.mkdtempSync(path.join(os.tmpdir(), "codex-proj-"));
    const memory = path.join(home, ".claude", "projects", encodeCwd(proj), "memory");
    fs.mkdirSync(memory, { recursive: true });
    fs.writeFileSync(path.join(memory, "MEMORY.md"), "- [Figma file keys](figma.md): the design file is vHmEbJ");
    const prev = process.env.CLAUDE_CONFIG_DIR;
    delete process.env.CLAUDE_CONFIG_DIR;
    try {
      const t = sharedInstructions(proj, home);
      expect(t).toContain("What Claude remembers about this project");
      expect(t).toContain("vHmEbJ");
      expect(t).toContain(memory);
    } finally {
      if (prev !== undefined) process.env.CLAUDE_CONFIG_DIR = prev;
    }
  });

  it("hands Codex the CLAUDE.md instructions, yours and the project's", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
    const proj = fs.mkdtempSync(path.join(os.tmpdir(), "codex-proj-"));
    fs.mkdirSync(path.join(home, ".claude"));
    fs.writeFileSync(path.join(home, ".claude", "CLAUDE.md"), "No em dashes.");
    fs.writeFileSync(path.join(proj, "CLAUDE.md"), "Use pnpm.");
    const prev = process.env.CLAUDE_CONFIG_DIR;
    delete process.env.CLAUDE_CONFIG_DIR;
    try {
      const t = sharedInstructions(proj, home);
      expect(t).toContain("No em dashes.");
      expect(t).toContain("Use pnpm.");
      expect(sharedInstructions(fs.mkdtempSync(path.join(os.tmpdir(), "empty-")), fs.mkdtempSync(path.join(os.tmpdir(), "empty-")))).toBe("");
    } finally {
      if (prev) process.env.CLAUDE_CONFIG_DIR = prev;
    }
  });
});

describe("handing a long Codex run to Claude", () => {
  const codex = { threadId: "th", model: "gpt-6-luna" };
  // A Codex run that read many long pages: more than Claude could read whole.
  const longRun = (pages: number): Entry[] => {
    const out: Entry[] = [user("u1", null, "Find every gulet in Bodrum", { sessionId: "s", cwd: "/w", version: "2" })];
    let parent = "u1";
    for (let i = 0; i < pages; i++) {
      out.push(assistant(`a${i}`, parent, [{ type: "tool_use", id: `t${i}`, name: "get_page_text", input: { tabId: 2 } }], { codex, sessionId: "s", cwd: "/w" }));
      out.push(user(`r${i}`, `a${i}`, [{ type: "tool_result", tool_use_id: `t${i}`, content: `page ${i} ` + "x".repeat(19_000) }], { codex, sessionId: "s", cwd: "/w" }));
      parent = `r${i}`;
    }
    out.push(assistant("end", parent, [{ type: "text", text: "Found 40 boats." }], { codex, sessionId: "s", cwd: "/w" }));
    return out;
  };

  it("leaves a chat alone when Claude can read it whole, or when Codex had no part in it", () => {
    expect(claudeHandover(longRun(3))).toEqual([]);
    const claudeOnly = longRun(60).map((e) => ({ ...e, codex: undefined }));
    expect(claudeHandover(claudeOnly)).toEqual([]);
  });

  it("writes a summary first, as Claude Code's compaction does, with long outputs cut short", () => {
    const entries = longRun(60);
    const add = claudeHandover(entries);
    expect(add).toHaveLength(2);
    const [boundary, summary] = add;
    expect(boundary).toMatchObject({ type: "system", subtype: "compact_boundary", parentUuid: null, logicalParentUuid: "end", sessionId: "s", cwd: "/w" });
    expect(summary).toMatchObject({ type: "user", parentUuid: boundary.uuid, isCompactSummary: true, isVisibleInTranscriptOnly: true });
    const text = summary.message?.content as string;
    expect(text.startsWith("This session is being continued from a previous conversation")).toBe(true);
    expect(text).toContain("Find every gulet in Bodrum");
    expect(text).toContain("Found 40 boats.");
    expect(text).toContain("more characters]");
    expect(text.length).toBeLessThan(CLAUDE_HANDOVER_MAX);
  });

  it("hands over only when the latest reply was Codex's, read from the file's end", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "handover-"));
    try {
      // A long Claude chat before, then Codex's turn, then your message (written unmarked).
      const before = Array.from({ length: 3000 }, (_, i) => user(`old${i}`, null, "y".repeat(500)));
      const limit = path.join(dir, "limit.jsonl");
      appendEntries(limit, [...before, ...longRun(2), user("next", "end", "Carry on.")]);
      expect(lastReplyIsCodex(limit)).toBe(true);
      // Claude has answered since the switch: its own compaction looks after it from here.
      const kept = path.join(dir, "kept.jsonl");
      appendEntries(kept, [...longRun(2), assistant("c1", "end", [{ type: "text", text: "Claude here." }])]);
      expect(lastReplyIsCodex(kept)).toBe(false);
      const plain = path.join(dir, "plain.jsonl");
      appendEntries(plain, before);
      expect(lastReplyIsCodex(plain)).toBe(false);
      expect(lastReplyIsCodex(path.join(dir, "missing.jsonl"))).toBe(false);
      // A last page bigger than the first look still finds Codex's reply before it.
      const huge = path.join(dir, "huge.jsonl");
      appendEntries(huge, [...longRun(2), user("page", "end", [{ type: "tool_result", tool_use_id: "t9", content: "z".repeat(1_500_000) }], { codex })]);
      expect(lastReplyIsCodex(huge)).toBe(true);
      // What it reads for the handover comes from the end, whole lines only.
      const read = readForHandover(limit);
      expect(read.at(-1)?.uuid).toBe("next");
      expect(read.every((e) => typeof e.type === "string")).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("finds the main chat's last summary, not an agent's, and leaves agents' entries out", () => {
    const entries = longRun(60);
    const agentBoundary = { type: "system", subtype: "compact_boundary", uuid: "ab", parentUuid: null, isSidechain: true } as Entry;
    const add = claudeHandover([...entries.slice(0, 10), agentBoundary, ...entries.slice(10), user("side", "end", "an agent's prompt", { isSidechain: true })]);
    expect(add).toHaveLength(2);
    const text = add[1].message?.content as string;
    expect(text).toContain("Find every gulet in Bodrum");
    expect(text).not.toContain("an agent's prompt");
    expect(add[0].logicalParentUuid).toBe("end");
  });

  it("counts only what Claude reads: after its last summary, and an image by its size in context", () => {
    const entries = longRun(60);
    const compacted = [...entries, { type: "system", subtype: "compact_boundary", uuid: "b", parentUuid: null } as Entry, user("s1", "b", "Summary of it all", { isCompactSummary: true, sessionId: "s", cwd: "/w" })];
    expect(claudeHandover(compacted)).toEqual([]);
    const image = { type: "image", source: { type: "base64", media_type: "image/png", data: "A".repeat(2_000_000) } };
    const big = [user("u1", null, [image, { type: "text", text: "this one" }], { sessionId: "s", cwd: "/w" }), assistant("a1", "u1", [{ type: "text", text: "ok" }], { codex, sessionId: "s", cwd: "/w" })];
    expect(claudeHandover(big)).toEqual([]);
  });
});

describe("a handoff when you switch models", () => {
  it("is a summary point every model starts from, with the brief kept for the window", async () => {
    const { handoffEntries, lastReplyModel, historyFor, lastBoundary } = await import("../src/main/codex/history");
    const { historyText } = await import("../src/main/antigravity/session");
    const chat: Entry[] = [
      user("u1", null, "Long story about the sync engine", { sessionId: "s", cwd: "/w" }),
      assistant("a1", "u1", [{ type: "text", text: "A very long Claude answer with SECRET-DETAIL." }], { sessionId: "s", cwd: "/w" }),
    ];
    expect(lastReplyModel(chat)).toBe("claude-opus-5-5");
    const add = handoffEntries(chat, "Goal: v4. Next: migrate.", { model: "claude-opus-5-5", label: "Opus 5.5" }, { model: "gpt-6-sol", label: "GPT-6 Sol" });
    expect(add).toHaveLength(2);
    expect(add[0]).toMatchObject({ type: "system", subtype: "compact_boundary", logicalParentUuid: "a1", pigeonHandoff: { fromLabel: "Opus 5.5", brief: "Goal: v4. Next: migrate." } });
    expect(add[1]).toMatchObject({ isCompactSummary: true, parentUuid: add[0].uuid });
    const all = [...chat, ...add];
    expect(lastBoundary(all)).toBe(3);
    // Codex and Gemini start from the brief, not the chat before it.
    const codex = JSON.stringify(historyFor(all, null));
    expect(codex).toContain("Goal: v4. Next: migrate.");
    expect(codex).not.toContain("SECRET-DETAIL");
    const gemini = historyText(all, null, "agy:x");
    expect(gemini).toContain("Goal: v4. Next: migrate.");
    expect(gemini).not.toContain("SECRET-DETAIL");
  });
});

describe("A transcript too big to read whole", () => {
  it("is read from its end, whole entries only, instead of coming back empty", () => {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "big-")), "t.jsonl");
    fs.writeFileSync(f, Array.from({ length: 100 }, (_, i) => JSON.stringify({ type: "user", uuid: `u${i}`, message: { role: "user", content: `message ${i}` } })).join("\n") + "\n");
    const got = readEntries(f, 1000, [500]);
    expect(got.length).toBeGreaterThan(2);
    expect(got.length).toBeLessThan(10);
    expect(got.at(-1)?.uuid).toBe("u99");
    // The model is told the start is missing.
    expect(JSON.stringify(historyFor(got, null)[0])).toContain("its start is left out");
    // Its last summary further back than the first read: read back to it, and nothing to tell.
    const lines = fs.readFileSync(f, "utf8").trimEnd().split("\n");
    lines.splice(80, 0, JSON.stringify({ type: "system", subtype: "compact_boundary", uuid: "b" }));
    fs.writeFileSync(f, lines.join("\n") + "\n");
    const back = readEntries(f, 1000, [500, 4000]);
    expect(back.some((e) => e.uuid === "b")).toBe(true);
    expect(JSON.stringify(historyFor(back, null))).not.toContain("left out");
    expect(readEntries(f)).toHaveLength(101);
  });
});
