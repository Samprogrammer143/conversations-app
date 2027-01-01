// A Gemini chat's life against a scripted stand-in for `agy acp` (helpers/fake-agy.mjs): turns,
// queueing, approvals (and approvals whose process has gone), edits written as diffs, Stop, a
// spent quota, not signed in, and carrying on in a new process without writing the replay again.
import { composerMode } from "../src/shared/chat-mode";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  const dir = require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "agy-session-"));
  process.env.CONVERSATIONS_DATA_DIR = dir;
  process.env.CLAUDE_CONFIG_DIR = require("node:path").join(dir, "claude");
});
vi.mock("../src/main/log", () => ({ log: () => {} }));

const { AgyChatSession, agyCommand, historyText, toAcpServers, agyLimitError, agyMode } = await import("../src/main/antigravity/session");
const { agyLinkFor } = await import("../src/main/antigravity/links");
const { readEntries, EntryWriter, appendEntries } = await import("../src/main/codex/history");
const { lineDiff } = await import("../src/main/antigravity/steps");

const fake = path.join(path.dirname(fileURLToPath(import.meta.url)), "helpers", "fake-agy.mjs");
const work = fs.mkdtempSync(path.join(os.tmpdir(), "agy-work-"));
let logFile = "";
let storeFile = "";
const requests = () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const sent = (method: string) => requests().filter((r) => r.method === method);

function useFake(env: Record<string, string> = {}) {
  logFile = path.join(work, `log-${Math.random().toString(36).slice(2)}.jsonl`);
  storeFile = storeFile || path.join(work, `store-${Math.random().toString(36).slice(2)}.json`);
  agyCommand.override = { exe: process.execPath, args: [fake], env: { FAKE_AGY_LOG: logFile, FAKE_AGY_STORE: storeFile, ...env } };
}

const transcript = () => path.join(work, `${Math.random().toString(36).slice(2)}.jsonl`);
type S = InstanceType<typeof AgyChatSession>;
const open: S[] = [];
const session = (opts: Partial<ConstructorParameters<typeof AgyChatSession>[0]> = {}) => {
  const s = new AgyChatSession({ cwd: work, claudePath: "claude", machine: "Home PC", model: "gemini-helium", permissionMode: "default", transcript: transcript(), ...opts });
  open.push(s);
  return s;
};
async function until(s: S, test: () => boolean, ms = 8000) {
  const t0 = Date.now();
  while (!test()) {
    if (Date.now() - t0 > ms) throw new Error(`timed out; status ${JSON.stringify(s.status)}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}
const idle = (s: S) => () => !s.busy && (s.status.state === "idle" || s.status.state === "error");
const fileOf = (s: S) => (s as unknown as { file: string }).file;
const texts = (file: string) =>
  readEntries(file)
    .filter((e) => e.type === "assistant" || e.type === "user")
    .map((e) => {
      const c = e.message?.content;
      return `${e.type}:${typeof c === "string" ? c : (c as { type: string; text?: string; name?: string; content?: unknown }[]).map((b) => b.text ?? b.name ?? (typeof b.content === "string" ? b.content : b.type)).join("|")}`;
    });

afterEach(() => {
  for (const s of open.splice(0)) s.close();
  storeFile = "";
});

describe("a Gemini chat", () => {
  it("answers a message: streamed, then written to the transcript once, marked as its own", async () => {
    useFake();
    const s = session();
    const created: string[] = [];
    s.on("created", (id: string) => created.push(id));
    s.send("hello there");
    await until(s, idle(s));
    expect(created).toHaveLength(1);
    expect(texts(fileOf(s))).toEqual(["user:hello there", "assistant:echo: hello there"]);
    const reply = readEntries(fileOf(s)).find((e) => e.type === "assistant")!;
    expect(reply.codex?.threadId).toMatch(/^agy:sess-/);
    expect(reply.message?.model).toBe("gemini-helium");
    expect(s.status.contextPercent).toBe(1);
    // The note went with the first message only.
    const prompts = sent("session/prompt");
    expect(prompts[0].params.prompt[0].text).toContain("You are running inside Pigeon");
    s.send("second");
    await until(s, () => texts(fileOf(s)).length === 4 && idle(s)());
    expect(sent("session/prompt")[1].params.prompt[0].text).not.toContain("You are running inside Pigeon");
    expect(sent("session/new")).toHaveLength(1);
  });

  it("queues a message sent while it works, and sends it next", async () => {
    useFake();
    const s = session();
    s.send("approve npm test");
    await until(s, () => s.status.state === "waiting-approval");
    s.send("after");
    expect(s.status.queued).toEqual(["after"]);
    s.respond(s.pendingRequests()[0].requestId, "allow");
    await until(s, () => texts(fileOf(s)).includes("assistant:echo: after") && idle(s)());
    const t = texts(fileOf(s));
    expect(t.indexOf("assistant:Done.")).toBeLessThan(t.indexOf("user:after"));
  });

  it("asks before a command, with the app's card; Allow, Always and Deny map to Antigravity's options", async () => {
    useFake();
    const s = session();
    s.send("approve git status");
    await until(s, () => s.status.state === "waiting-approval");
    const req = s.pendingRequests()[0];
    expect(req.toolName).toBe("Bash");
    expect(req.body).toBe("git status");
    expect(req.allowAlways).toBe(true);
    s.respond(req.requestId, "allow-always");
    await until(s, idle(s));
    const answer = requests().find((r) => r.result?.outcome);
    expect(answer.result.outcome).toEqual({ outcome: "selected", optionId: "always" });
    const steps = readEntries(fileOf(s)).filter((e) => Array.isArray(e.message?.content) && (e.message!.content as { type: string }[])[0]?.type === "tool_use");
    expect((steps[0].message!.content as { name: string; input: { command: string } }[])[0]).toMatchObject({ name: "Bash", input: { command: "git status" } });

    s.send("approve rm -rf dist");
    await until(s, () => s.status.state === "waiting-approval");
    const danger = s.pendingRequests()[0];
    expect(danger.destructive).toBe(true);
    expect(danger.allowAlways).toBe(false);
    // Always on a card that doesn't offer it counts as no.
    s.respond(danger.requestId, "allow-always");
    await until(s, idle(s));
    expect(texts(fileOf(s)).at(-1)).toBe("assistant:Not run.");
  });

  it("writes an edit as Claude Code's Edit step, with its diff", async () => {
    useFake();
    const s = session();
    s.send("edit src/a.ts");
    await until(s, () => s.status.state === "waiting-approval");
    expect(s.pendingRequests()[0]).toMatchObject({ toolName: "Edit", body: "src/a.ts" });
    s.respond(s.pendingRequests()[0].requestId, "allow");
    await until(s, idle(s));
    const edit = readEntries(fileOf(s)).find((e) => (e.message?.content as { name?: string }[] | undefined)?.[0]?.name === "Edit")!;
    expect((edit.message!.content as { input: unknown }[])[0].input).toMatchObject({ file_path: "src/a.ts", old_string: "a\nb", new_string: "a\nc" });
    const result = readEntries(fileOf(s)).find((e) => (e as { toolUseResult?: { structuredPatch?: unknown } }).toolUseResult?.structuredPatch) as { toolUseResult: { structuredPatch: { lines: string[] }[] } };
    expect(result.toolUseResult.structuredPatch).toEqual([{ lines: [" a", "-b", "+c"] }]);
  });

  it("stops a reply: Antigravity is told, the chat goes idle, a waiting message comes back", async () => {
    useFake();
    const s = session();
    const back: unknown[] = [];
    s.on("returned", (q: unknown[]) => back.push(...q));
    s.send("slow");
    await until(s, () => s.status.state === "thinking" && sent("session/prompt").length === 1);
    s.send("later");
    await s.interrupt();
    await until(s, idle(s));
    expect(sent("session/cancel")).toHaveLength(1);
    expect(back).toHaveLength(1);
    expect(s.status.state).toBe("idle");
  });

  it("says when the quota is spent, as a usage limit the app can act on", async () => {
    useFake();
    const s = session();
    const limits: string[] = [];
    s.on("limit", (m: string) => limits.push(m));
    s.send("quota");
    await until(s, idle(s));
    expect(s.status.error).toMatchObject({ title: "Google's usage limit is reached", kind: "limit" });
    expect(limits).toHaveLength(1);
  });

  it("says when Antigravity isn't signed in", async () => {
    useFake({ FAKE_AGY_SIGNED_OUT: "1" });
    const s = session();
    s.send("hi");
    await until(s, idle(s));
    expect(s.status.error?.title).toBe("Antigravity isn't signed in to Google");
  });

  it("drops an approval whose process has gone, and fails the turn", async () => {
    useFake();
    const s = session();
    s.send("die");
    await until(s, () => s.status.state === "error", 8000);
    expect(s.pendingRequests()).toEqual([]);
    expect(s.status.error?.title).toBe("Gemini stopped");
  });

  it("carries on in a new process: loads the conversation, never writes its replay, hands over only what's new", async () => {
    useFake();
    const a = session();
    a.send("first");
    await until(a, idle(a));
    const id = a.id!;
    // A new chat writes its own transcript (under the projects folder).
    const file = fileOf(a);
    a.close();
    // Claude answers in between (written to the same transcript).
    const entries = readEntries(file);
    const w = new EntryWriter({ sessionId: id, cwd: work, threadId: "claude", model: "claude-opus-5-5", version: "2" }, entries.at(-1)!.uuid!);
    const claudeTurn = [w.user("from claude's side"), w.assistantText("Claude replied here.")].map((e) => ({ ...e, codex: undefined }));
    appendEntries(file, claudeTurn);
    useFake();
    const b = session({ transcript: file, resume: id });
    b.send("again");
    await until(b, idle(b));
    expect(sent("session/load")).toHaveLength(1);
    expect(sent("session/new")).toHaveLength(0);
    const t = texts(file);
    // "first" and its echo once each: the replay wasn't written again.
    expect(t.filter((x) => x === "user:first")).toHaveLength(1);
    expect(t.filter((x) => x === "assistant:echo: first")).toHaveLength(1);
    const p = sent("session/prompt")[0].params.prompt[0].text;
    expect(p).toContain("Claude replied here.");
    expect(p).not.toContain("echo: first");
    expect(agyLinkFor(id)?.sessionId).toBe(sent("session/load")[0].params.sessionId);
  });
});

describe("held by the app, whatever Antigravity's own mode does", () => {
  it("Plan: a request to run or change anything is refused, with no card", async () => {
    useFake();
    const s = session({ permissionMode: "plan" });
    s.send("approve npm install");
    await until(s, idle(s));
    expect(s.pendingRequests()).toEqual([]);
    expect(requests().find((r) => r.result?.outcome)?.result.outcome).toEqual({ outcome: "selected", optionId: "deny" });
  });

  it("Accept edits: an edit inside the project goes through; a command still asks", async () => {
    useFake();
    const s = session({ permissionMode: "acceptEdits" });
    s.send("edit src/a.ts");
    await until(s, idle(s));
    expect(requests().find((r) => r.result?.outcome)?.result.outcome).toEqual({ outcome: "selected", optionId: "allow" });
    s.send("approve npm test");
    await until(s, () => s.status.state === "waiting-approval");
    s.respond(s.pendingRequests()[0].requestId, "deny");
    await until(s, idle(s));
  });

  it("Bypass permissions: commands go through with no card; switched back, the next one asks", async () => {
    useFake();
    const s = session({ permissionMode: composerMode({ defaultPermissionMode: "default", bypassNewChats: true }, null) });
    s.send("approve npm install");
    await until(s, idle(s));
    expect(s.pendingRequests()).toEqual([]);
    expect(requests().find((r) => r.result?.outcome)?.result.outcome).toEqual({ outcome: "selected", optionId: "allow" });
    await s.setPermissionMode("default");
    s.send("approve npm test");
    await until(s, () => s.status.state === "waiting-approval");
    s.respond(s.pendingRequests()[0].requestId, "deny");
    await until(s, idle(s));
  });

  it("Bypass permissions turned on answers the card already open", async () => {
    useFake();
    const s = session();
    s.send("approve npm install");
    await until(s, () => s.status.state === "waiting-approval");
    await s.setPermissionMode("bypassPermissions");
    expect(s.pendingRequests()).toEqual([]);
    await until(s, idle(s));
    expect(requests().find((r) => r.result?.outcome)?.result.outcome).toEqual({ outcome: "selected", optionId: "allow" });
  });

  it("a model the plan doesn't offer is said, never run on quietly", async () => {
    useFake();
    const s = session({ model: "gemini-4-neon" });
    s.send("hi");
    await until(s, idle(s));
    expect(s.status.error?.body).toMatch(/Gemini Neon isn't available on this Google plan/);
    expect(sent("session/prompt")).toHaveLength(0);
  });

  it("a model picked mid-chat is set before the next message, and one the plan lacks is said then", async () => {
    useFake();
    const s = session();
    s.send("one");
    await until(s, idle(s));
    await s.setModel("gemini-4-hydrogen");
    s.send("two");
    await until(s, () => texts(fileOf(s)).length === 4 && idle(s)());
    const models = sent("session/set_config_option").filter((r) => r.params.configId === "model").map((r) => r.params.value);
    expect(models).toEqual(["gemini-helium", "gemini-4-hydrogen"]);
    await s.setModel("gemini-4-neon");
    s.send("three");
    await until(s, idle(s));
    expect(s.status.error?.body).toMatch(/Gemini Neon isn't available/);
    expect(sent("session/prompt")).toHaveLength(2);
  });

  it("MCP tools: Auto lets them through; elsewhere the card names the tool, and Always allow holds for the chat", async () => {
    useFake();
    const auto = session({ permissionMode: "auto" });
    auto.send("mcp 3");
    await until(auto, idle(auto));
    expect(auto.pendingRequests()).toEqual([]);
    const steps = readEntries(fileOf(auto)).flatMap((e) => (Array.isArray(e.message?.content) ? (e.message!.content as { type: string; name?: string }[]) : [])).filter((b) => b.type === "tool_use").map((b) => b.name);
    expect(steps).toEqual(["mcp__posthog__exec", "mcp__posthog__exec", "mcp__posthog__exec"]);

    const ask = session();
    ask.send("mcp 3");
    await until(ask, () => ask.status.state === "waiting-approval");
    const first = ask.pendingRequests()[0];
    expect(first).toMatchObject({ toolName: "mcp__posthog__exec", title: "Allow Gemini Helium to use exec (posthog)?", allowAlways: true });
    expect(first.body).toContain('"query": "q0"');
    ask.respond(first.requestId, "allow-always");
    await until(ask, idle(ask));
    // The next two calls went ahead without a card.
    expect(texts(fileOf(ask)).at(-1)).toBe("assistant:Checked.");
    expect(requests().filter((r) => r.result?.outcome?.optionId === "allow")).toHaveLength(6);
  });

  it("what comes after a reply has ended is never written", async () => {
    useFake({ FAKE_AGY_LATE: "1" });
    const s = session();
    s.send("one");
    await until(s, idle(s));
    await new Promise((r) => setTimeout(r, 150));
    s.send("two");
    await until(s, () => texts(fileOf(s)).length === 4 && idle(s)());
    expect(texts(fileOf(s)).join("\n")).not.toContain("LATE CHUNK");
  });
});

describe("answering Antigravity's options", () => {
  it("goes by kind; a nameless match never picks an option that says no", async () => {
    const { pickOption } = await import("../src/main/antigravity/steps");
    const live = [{ optionId: "allow", name: "Allow", kind: "allow_once" }, { optionId: "deny", name: "Deny", kind: "reject_once" }];
    expect(pickOption(live, "allow")).toBe("allow");
    expect(pickOption(live, "reject")).toBe("deny");
    expect(pickOption([{ optionId: "a1", name: "Always allow", kind: "allow_always" }, { optionId: "r", name: "Don't allow", kind: "reject_once" }], "allow")).toBe("a1");
    expect(pickOption([{ optionId: "x", name: "Don't allow" }, { optionId: "y", name: "Allow" }], "allow")).toBe("y");
    expect(pickOption([{ optionId: "x", name: "Don't allow" }], "allow")).toBeNull();
  });

  it("Plan refuses an MCP tool; Accept edits still asks for one", async () => {
    useFake();
    const plan = session({ permissionMode: "plan" });
    plan.send("mcp 1");
    await until(plan, idle(plan));
    expect(plan.pendingRequests()).toEqual([]);
    const edits = session({ permissionMode: "acceptEdits" });
    edits.send("mcp 1");
    await until(edits, () => edits.status.state === "waiting-approval");
    edits.respond(edits.pendingRequests()[0].requestId, "deny");
    await until(edits, idle(edits));
  });
});

describe("the pieces", () => {
  it("maps the app's modes onto Antigravity's", () => {
    expect([agyMode("default"), agyMode("acceptEdits"), agyMode("auto"), agyMode("plan")]).toEqual(["default", "accept-edits", "auto", "plan"]);
  });

  it("hands shared servers over in ACP's shape", () => {
    expect(toAcpServers({ web: { url: "http://127.0.0.1:5000/x", http_headers: { A: "1" } }, local: { command: "node", args: ["s.js"], env: { K: "v" } } })).toEqual([
      { type: "http", name: "web", url: "http://127.0.0.1:5000/x", headers: [{ name: "A", value: "1" }] },
      { name: "local", command: "node", args: ["s.js"], env: [{ name: "K", value: "v" }] },
    ]);
  });

  it("knows a spent quota from other errors", () => {
    expect(agyLimitError("Quota exhausted for Gemini Models")).not.toBeNull();
    expect(agyLimitError("RESOURCE_EXHAUSTED")).not.toBeNull();
    expect(agyLimitError("network unreachable")).toBeNull();
  });

  it("diffs lines with context, joining nearby changes", () => {
    expect(lineDiff("a\nb\nc", "a\nB\nc")).toEqual([{ lines: [" a", "-b", "+B", " c"] }]);
    const old = Array.from({ length: 20 }, (_, i) => `l${i}`).join("\n");
    const neu = old.replace("l2", "X").replace("l17", "Y");
    expect(lineDiff(old, neu)).toHaveLength(2);
    expect(lineDiff("", "new\nfile")).toEqual([{ lines: ["+new", "+file"] }]);
  });

  it("writes the history it hasn't seen, without its own turns", () => {
    const w = new EntryWriter({ sessionId: "c", cwd: work, threadId: "agy:s1", model: "gemini-helium", version: "1" }, null);
    const own = w.assistantText("mine");
    const entries = [{ ...w.user("hi") }, own, { ...w.assistantText("claude's"), codex: undefined }];
    const text = historyText(entries, null, "agy:s1");
    expect(text).toContain("claude's");
    expect(text).not.toContain("mine");
  });
});
