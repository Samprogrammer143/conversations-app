// A Codex chat's life against a scripted stand-in for `codex app-server` (helpers/fake-codex.mjs):
// turns, queueing, Stop while starting, approvals (and approvals whose server has gone), not
// signed in, Accept edits, and bringing a thread up to date after Claude has answered.
import { composerMode } from "../src/shared/chat-mode";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  const dir = require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "codex-session-"));
  process.env.CONVERSATIONS_DATA_DIR = dir;
  process.env.CLAUDE_CONFIG_DIR = require("node:path").join(dir, "claude");
});
vi.mock("../src/main/log", () => ({ log: () => {} }));

const { CodexChatSession, yesTo } = await import("../src/main/codex/session");
const { codexHub, linkFor } = await import("../src/main/codex/server");
const { readEntries } = await import("../src/main/codex/history");
const { BROWSER_SERVER, ownerOf, setToolServer } = await import("../src/main/browser/owners");

const fake = path.join(path.dirname(fileURLToPath(import.meta.url)), "helpers", "fake-codex.mjs");
const work = fs.mkdtempSync(path.join(os.tmpdir(), "codex-work-"));
let logFile = "";
const requests = () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const sent = (method: string) => requests().filter((r) => r.method === method);

function useFake(env: Record<string, string> = {}) {
  codexHub.stop();
  logFile = path.join(work, `log-${Math.random().toString(36).slice(2)}.jsonl`);
  codexHub.command = { exe: process.execPath, args: [fake] };
  codexHub.env = { ...process.env, FAKE_CODEX_LOG: logFile, ...env };
}

const transcript = () => path.join(work, `${Math.random().toString(36).slice(2)}.jsonl`);
const session = (opts: Partial<ConstructorParameters<typeof CodexChatSession>[0]> = {}) =>
  new CodexChatSession({ cwd: work, claudePath: "claude", machine: "Home PC", model: "gpt-6-luna", permissionMode: "default", transcript: transcript(), ...opts });

/** Waits until the session is idle (or errored) after `f`. */
async function until(s: InstanceType<typeof CodexChatSession>, test: () => boolean, ms = 8000) {
  const t0 = Date.now();
  while (!test()) {
    if (Date.now() - t0 > ms) throw new Error(`timed out; status ${JSON.stringify(s.status)}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}
const idle = (s: InstanceType<typeof CodexChatSession>) => () => !s.busy && (s.status.state === "idle" || s.status.state === "error");
const texts = (file: string) =>
  readEntries(file)
    .filter((e) => e.type === "assistant" || e.type === "user")
    .map((e) => {
      const c = e.message?.content;
      return `${e.type}:${typeof c === "string" ? c : (c as { type: string; text?: string; name?: string; content?: string }[]).map((b) => b.text ?? b.name ?? b.content ?? b.type).join("|")}`;
    });

beforeEach(() => useFake());
afterEach(() => codexHub.stop());
afterAll(() => codexHub.stop());

describe("a Codex chat", () => {
  it("answers, writes both sides into the transcript, and remembers where its thread is", async () => {
    const s = session();
    const created: string[] = [];
    s.on("created", (id) => created.push(id));
    s.start("hello");
    await until(s, () => created.length === 1);
    await until(s, idle(s));
    const file = (s as unknown as { file: string }).file;
    expect(texts(file)).toEqual(["user:hello", "assistant:echo: hello"]);
    expect(linkFor(created[0])).toMatchObject({ threadId: "thread-1" });
    expect(linkFor(created[0])!.seenUuid).toBe(readEntries(file).at(-1)!.uuid);
    s.close();
  });

  it("sends Auto review and workspace sandbox settings to Codex, including after a mode change", async () => {
    const s = session({ permissionMode: "auto" });
    try {
      s.start("first");
      await until(s, () => sent("turn/start").length === 1);
      await until(s, idle(s));
      const auto = { approvalPolicy: "on-request", approvalsReviewer: "auto_review" };
      expect(sent("thread/start")[0].params).toMatchObject({ ...auto, sandbox: "workspace-write" });
      expect(sent("turn/start")[0].params).toMatchObject({
        ...auto,
        sandboxPolicy: { type: "workspaceWrite", writableRoots: [], networkAccess: false },
      });

      await s.setPermissionMode("default");
      s.send("second");
      await until(s, () => sent("turn/start").length === 2);
      await until(s, idle(s));
      expect(sent("turn/start")[1].params).toMatchObject({ approvalPolicy: "untrusted", approvalsReviewer: "user" });

      await s.setPermissionMode("auto");
      s.send("third");
      await until(s, () => sent("turn/start").length === 3);
      await until(s, idle(s));
      expect(sent("turn/start")[2].params).toMatchObject(auto);
    } finally {
      s.close();
    }
  });

  it("adds messages sent while it works to the running turn, written when Codex takes them, in order", async () => {
    const s = session();
    try {
      s.start("slow");
      await until(s, () => !!(s as unknown as { turnId: string | null }).turnId);
      s.send("one more thing");
      s.send("and another");
      expect(s.status.queued).toEqual(["one more thing", "and another"]);
      await until(s, () => sent("turn/steer").length === 2);
      expect(sent("turn/steer").map((r) => r.params.input[0].text)).toEqual(["one more thing", "and another"]);
      await until(s, () => s.status.queued.length === 0);
      const t = texts((s as unknown as { file: string }).file);
      expect(t.indexOf("user:one more thing")).toBeLessThan(t.indexOf("user:and another"));
      expect(sent("turn/start")).toHaveLength(1);
    } finally {
      await s.interrupt();
      s.close();
    }
  });

  it("gives back a message the turn never took when Stop ends it", async () => {
    const s = session();
    const returned: string[] = [];
    s.on("returned", (items: { text: string }[]) => returned.push(...items.map((x) => x.text)));
    s.start("slow");
    await until(s, () => !!(s as unknown as { turnId: string | null }).turnId);
    s.send("ignored by the turn");
    await until(s, () => sent("turn/steer").length === 1);
    await s.interrupt();
    await until(s, idle(s));
    expect(returned).toEqual(["ignored by the turn"]);
    expect(texts((s as unknown as { file: string }).file)).not.toContain("user:ignored by the turn");
    expect(sent("turn/start")).toHaveLength(1);
    s.close();
  });

  it("a message sent while Stop is ending the turn waits, and isn't handed to the ending turn", async () => {
    const s = session();
    s.start("slow");
    await until(s, () => !!(s as unknown as { turnId: string | null }).turnId);
    const stopping = s.interrupt();
    s.send("after stop");
    await stopping;
    await until(s, () => sent("turn/start").length === 2);
    expect(sent("turn/steer")).toHaveLength(0);
    await until(s, idle(s));
    expect(texts((s as unknown as { file: string }).file)).toContain("user:after stop");
    s.close();
  });

  it("a message Codex accepted and replied after, without reporting it, is written when the turn finishes, and never sent twice", async () => {
    const s = session();
    s.start("slow");
    await until(s, () => !!(s as unknown as { turnId: string | null }).turnId);
    s.send("silent follow-up");
    await until(s, () => sent("turn/steer").length === 1);
    await until(s, () => texts((s as unknown as { file: string }).file).includes("assistant:noted"));
    // The turn finishes on its own.
    const turnId = (s as unknown as { turnId: string }).turnId;
    (s as unknown as { endTurn(t: { id: string; status: string }): void }).endTurn({ id: turnId, status: "completed" });
    await until(s, idle(s));
    expect(texts((s as unknown as { file: string }).file).filter((x) => x === "user:silent follow-up")).toHaveLength(1);
    expect(sent("turn/start")).toHaveLength(1);
    s.close();
  });

  it("a message that can't join (the turn just ended) goes next, once", async () => {
    const s = session();
    s.start("first");
    await until(s, () => !!(s as unknown as { turnId: string | null }).turnId);
    s.send("late");
    await until(s, idle(s));
    await until(s, () => texts((s as unknown as { file: string }).file).includes("assistant:echo: late"));
    expect(texts((s as unknown as { file: string }).file).filter((x) => x === "user:late")).toHaveLength(1);
    s.close();
  });

  it("queues a message sent while it works, and runs it after", async () => {
    const s = session();
    s.start("first");
    s.send("second");
    expect(s.status.queued).toEqual(["second"]);
    await until(s, () => texts((s as unknown as { file: string }).file).length === 4);
    await until(s, idle(s));
    expect(texts((s as unknown as { file: string }).file)).toEqual(["user:first", "assistant:echo: first", "user:second", "assistant:echo: second"]);
    expect(sent("turn/start")).toHaveLength(2);
    s.close();
  });

  it("Stop while it is still starting sends nothing and writes nothing, and the next message starts cleanly", async () => {
    useFake({ FAKE_CODEX_START_MS: "300" });
    const s = session();
    s.start("never");
    await new Promise((r) => setTimeout(r, 100));
    await s.interrupt();
    await until(s, idle(s));
    expect(sent("turn/start")).toHaveLength(0);
    expect(fs.existsSync((s as unknown as { file: string }).file) ? texts((s as unknown as { file: string }).file) : []).toEqual([]);
    s.send("now");
    await until(s, () => sent("turn/start").length === 1);
    await until(s, idle(s));
    expect(sent("turn/start")).toHaveLength(1);
    s.close();
  });

  it.each([
    [{}, {}],
    [{ reason: "The user said yes" }, { outside_the_sandbox: true }],
    [{ additionalPermissions: { fileSystem: { read: ["../"] } } }, { more_permissions: { fileSystem: { read: ["../"] } } }],
    [{ networkApprovalContext: { host: "example.test" } }, { network: { host: "example.test" } }],
    [{ sandboxPermissions: "require_escalated" }, { outside_the_sandbox: true }],
  ] as const)("a command is shown with all that a yes would let it do, and not with its own reasons (%j)", async (extra, grants) => {
    useFake({ FAKE_CODEX_APPROVAL: JSON.stringify(extra) });
    const s = session();
    s.start("approve Get-Content glaze.txt");
    await until(s, () => !!s.status.permission);
    const id = s.status.permission!.requestId;
    expect(s.pendingInput(id)).toEqual({ command: "Get-Content glaze.txt", ...grants });
    expect(s.respond(id, "deny")).toBe(true);
    await until(s, idle(s));
    s.close();
  });

  it("asks before a command, says when it destroys files, and a No reaches Codex as a decline", async () => {
    const s = session();
    s.start("approve rm -rf build");
    await until(s, () => !!s.status.permission);
    const p = s.status.permission!;
    expect(p.title).toBe("Allow a command that permanently deletes files?");
    expect(p.body).toBe("rm -rf build");
    expect(p.destructive).toBe(true);
    expect(p.allowAlways).toBe(false);
    expect(s.respond(p.requestId, "allow-always")).toBe(true);
    await until(s, idle(s));
    // "Always" wasn't offered on a destructive command: it counts as No.
    const answers = requests().filter((r) => r.id != null && !r.method);
    expect(answers.at(-1).result).toEqual({ decision: "decline" });
    expect(texts((s as unknown as { file: string }).file).some((t) => t.includes("The user declined this command."))).toBe(true);
    s.close();
  });

  it("Bypass permissions: no sandbox and no card, whatever the command; switched back, the next one asks", async () => {
    const s = session({ permissionMode: composerMode({ defaultPermissionMode: "default", bypassNewChats: true }, null) });
    try {
      s.start("approve rm -rf build");
      await until(s, () => sent("turn/start").length === 1);
      await until(s, idle(s));
      expect(sent("thread/start")[0].params).toMatchObject({ approvalPolicy: "untrusted", sandbox: "danger-full-access" });
      expect(sent("turn/start")[0].params.sandboxPolicy).toEqual({ type: "dangerFullAccess" });
      expect(requests().filter((r) => r.id != null && !r.method).at(-1).result).toEqual({ decision: "accept" });
      expect(s.pendingRequests()).toEqual([]);
      await s.setPermissionMode("default");
      s.send("approve npm test");
      await until(s, () => !!s.status.permission);
      expect(sent("turn/start")[1].params.sandboxPolicy).toMatchObject({ type: "workspaceWrite" });
      s.respond(s.status.permission!.requestId, "deny");
      await until(s, idle(s));
    } finally {
      s.close();
    }
  });

  it("Bypass permissions turned on answers the card already open, but not a page in the browser", async () => {
    setToolServer((key) => "http://127.0.0.1:12345/mcp/test/" + key);
    const s = session();
    try {
      s.start("approve npm test");
      await until(s, () => !!s.status.permission);
      const url = sent("thread/start")[0].params.config.mcp_servers[BROWSER_SERVER].url as string;
      const owner = ownerOf(url.split("/").at(-1)!)!;
      const page = owner.confirm({ title: "Click Buy on example.test?", body: "https://example.test" }, owner.signal);
      await s.setPermissionMode("bypassPermissions");
      expect(s.pendingRequests().map((r) => r.toolName)).toEqual(["Browser"]);
      s.respond(s.pendingRequests()[0].requestId, "deny");
      await expect(page).resolves.toBe(false);
      await until(s, idle(s));
      expect(requests().filter((r) => r.id != null && !r.method).at(-1).result).toEqual({ decision: "accept" });
    } finally {
      s.close();
      setToolServer(null);
    }
  });

  it("the yes to a connected tool, both ways Codex asks; never to a form or a question", () => {
    expect(yesTo("mcpServer/elicitation/request", { _meta: { codex_approval_kind: "mcp_tool_call" } })).toEqual({ action: "accept", content: {}, _meta: null });
    expect(yesTo("mcpServer/elicitation/request", { _meta: null, message: "Your name?" })).toBeNull();
    const options = [{ label: "Decline" }, { label: "Allow" }, { label: "Allow for this session" }];
    expect(yesTo("item/tool/requestUserInput", { questions: [{ id: "mcp_tool_call_approval_1", options }] })).toEqual({ answers: { mcp_tool_call_approval_1: { answers: ["Allow"] } } });
    expect(yesTo("item/tool/requestUserInput", { questions: [{ id: "colour", options }] })).toBeNull();
    expect(yesTo("item/tool/requestUserInput", { questions: [] })).toBeNull();
    expect(yesTo("item/other", {})).toBeNull();
  });

  it("routes a browser action through the session's approval card and cancels pending approval when switching to Plan", async () => {
    setToolServer((key) => "http://127.0.0.1:12345/mcp/test/" + key);
    const s = session({ permissionMode: "auto" });
    try {
      s.start("slow");
      await until(s, () => sent("turn/start").length === 1);
      const url = sent("thread/start")[0].params.config.mcp_servers[BROWSER_SERVER].url as string;
      const owner = ownerOf(url.split("/").at(-1)!)!;
      const approval = { title: "Click Save on example.test?", body: "https://example.test/preferences" };
      const accepted = owner.confirm(approval, owner.signal);
      expect(s.status.permission).toMatchObject({ title: "Allow Codex to click Save on example.test?", allowAlways: false });
      expect(s.respond(s.status.permission!.requestId, "allow")).toBe(true);
      await expect(accepted).resolves.toBe(true);

      const pending = owner.confirm(approval, owner.signal);
      const pendingId = s.status.permission!.requestId;
      await s.setPermissionMode("plan");
      await expect(pending).resolves.toBe(false);
      expect(s.respond(pendingId, "allow")).toBe(false);
      expect(owner.signal.aborted).toBe(true);
    } finally {
      s.close();
      setToolServer(null);
    }
  });

  it("drops approvals whose server has died, and never answers them on a new server", async () => {
    const s = session();
    s.start("die");
    await until(s, () => s.status.state === "error");
    expect(s.status.permission).toBeNull();
    expect(s.pendingRequests()).toEqual([]);
    expect(s.respond(`codex-thread-1-0`, "allow")).toBe(false);
    // The next message opens the thread again on a fresh server.
    useFake();
    s.send("again");
    await until(s, idle(s));
    expect(texts((s as unknown as { file: string }).file).at(-1)).toBe("assistant:echo: again");
    expect(requests().filter((r) => r.id != null && !r.method)).toEqual([]);
    s.close();
  });

  it("says so when ChatGPT isn't signed in, and a new chat ends at once", async () => {
    useFake({ FAKE_CODEX_SIGNED_OUT: "1" });
    const s = session();
    let ended = false;
    s.on("ended", () => (ended = true));
    s.start("hi");
    await until(s, () => ended);
    expect(s.alive).toBe(false);
    expect(s.status.error?.title).toBe("Codex isn't signed in to ChatGPT");
    expect(sent("turn/start")).toHaveLength(0);
  });

  it("Accept edits lets file changes in the project through, but still asks before commands", async () => {
    const s = session({ permissionMode: "acceptEdits" });
    s.start("edit lib/a.ts");
    await until(s, idle(s));
    expect(requests().filter((r) => r.id != null && !r.method)[0].result).toEqual({ decision: "accept" });
    s.send("approve npm test");
    await until(s, () => !!s.status.permission);
    expect(s.status.permission!.title).toBe("Allow GPT-6 Luna to run this command?");
    s.respond(s.status.permission!.requestId, "allow");
    await until(s, idle(s));
    s.close();
  });

  it("Accept edits still asks for a change outside the project", async () => {
    const s = session({ permissionMode: "acceptEdits" });
    s.start("edit ../outside.txt");
    await until(s, () => !!s.status.permission);
    expect(s.status.permission!.title).toBe("Allow GPT-6 Luna to change files?");
    expect(s.status.permission!.body).toBe("../outside.txt");
    s.respond(s.status.permission!.requestId, "deny");
    await until(s, idle(s));
    expect(requests().filter((r) => r.id != null && !r.method).at(-1).result).toEqual({ decision: "decline" });
    s.close();
  });

  it("a message sent after Stop, while the start is still on its way, goes once the start has ended", async () => {
    useFake({ FAKE_CODEX_START_MS: "400" });
    const s = session();
    s.start("never");
    await new Promise((r) => setTimeout(r, 100));
    await s.interrupt();
    expect(s.status.state).toBe("idle");
    s.send("after stop");
    await until(s, () => sent("turn/start").length === 1, 10_000);
    await until(s, idle(s));
    expect(texts((s as unknown as { file: string }).file)).toEqual(["user:after stop", "assistant:echo: after stop"]);
    expect(s.status.queued).toEqual([]);
    s.close();
  });

  it("Stop during a turn interrupts it", async () => {
    const s = session();
    s.start("slow");
    await until(s, () => sent("turn/start").length === 1 && s.busy);
    await new Promise((r) => setTimeout(r, 100));
    await s.interrupt();
    await until(s, idle(s));
    expect(sent("turn/interrupt")).toHaveLength(1);
    s.close();
  });

  it("after Claude has answered, hands the thread only what it hasn't seen", async () => {
    const s = session();
    const ids: string[] = [];
    s.on("created", (id) => ids.push(id));
    s.start("one");
    await until(s, idle(s));
    const file = (s as unknown as { file: string }).file;
    s.close();
    // Claude answers in between (written as Claude Code would).
    const last = readEntries(file).at(-1)!.uuid!;
    fs.appendFileSync(file, JSON.stringify({ type: "user", uuid: "cu", parentUuid: last, isSidechain: false, message: { role: "user", content: "a question for Claude" } }) + "\n" + JSON.stringify({ type: "assistant", uuid: "ca", parentUuid: "cu", isSidechain: false, message: { role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: "Claude's answer" }] } }) + "\n");
    const again = session({ resume: ids[0], transcript: file });
    again.send("two");
    await until(again, idle(again));
    const inject = sent("thread/inject_items");
    expect(inject).toHaveLength(1);
    const handed = JSON.stringify(inject[0].params.items);
    expect(handed).toContain("Claude's answer");
    expect(handed).not.toContain("echo: one");
    expect(sent("thread/resume")[0].params.threadId).toBe("thread-1");
    // The chain stays whole: each entry follows the one before.
    const chain = readEntries(file).filter((e) => e.uuid);
    expect(chain.every((e, i) => i === 0 || e.parentUuid === chain[i - 1].uuid)).toBe(true);
    again.close();
  });
});

describe("switching engine", () => {
  it("waits for the transcript to go quiet before the other engine writes", async () => {
    const { waitQuiet } = await import("../src/main/chat/manager");
    const f = path.join(work, "busy.jsonl");
    fs.writeFileSync(f, "");
    const writer = setInterval(() => fs.appendFileSync(f, "x\n"), 50);
    setTimeout(() => clearInterval(writer), 600);
    const t0 = Date.now();
    await waitQuiet(f, 300, 5000);
    const took = Date.now() - t0;
    const size = fs.statSync(f).size;
    await new Promise((r) => setTimeout(r, 200));
    expect(took).toBeGreaterThanOrEqual(800);
    expect(fs.statSync(f).size).toBe(size);
    // A file nobody writes: back at once (after the quiet time).
    const t1 = Date.now();
    await waitQuiet(f, 200, 5000);
    expect(Date.now() - t1).toBeLessThan(1000);
  });
});

describe("Accept edits' folder test", async () => {
  const { insideFolder, filesOf } = await import("../src/main/codex/session");
  it("lets only files inside the project through", () => {
    expect(insideFolder("lib/a.ts", work)).toBe(true);
    expect(insideFolder(path.join(work, "lib", "b.ts"), work)).toBe(true);
    expect(insideFolder("../x.ts", work)).toBe(false);
    expect(insideFolder(path.join(os.tmpdir(), "elsewhere.ts"), work)).toBe(false);
    expect(insideFolder(".", work)).toBe(false);
    expect(filesOf({ changes: [{ path: "a", kind: { type: "update", move_path: "../b" } }] })).toEqual(["a", "../b"]);
  });
});

describe("usage limits", async () => {
  const { isLimitError } = await import("../src/main/chat/session");
  it("knows Claude's and ChatGPT's limit messages", () => {
    expect(isLimitError("Claude AI usage limit reached|1797400000")).toBe(true);
    expect(isLimitError("You've hit your limit · resets 6pm")).toBe(true);
    expect(isLimitError("Your limit will reset at 4:40am")).toBe(true);
    expect(isLimitError("ECONNRESET")).toBe(false);
    // Not the plan's limit: the context window, a passing rate limit, tool output.
    expect(isLimitError("Context limit reached")).toBe(false);
    expect(isLimitError("API Error: 429 rate limit exceeded")).toBe(false);
    expect(isLimitError("the limit reached 40 rows")).toBe(false);
  });
});

describe("Persistent mode (a Codex goal)", () => {
  it("the message becomes the goal; Codex's own turns are followed and written; the bar's numbers follow", async () => {
    const s = session();
    const goals: unknown[] = [];
    s.on("status", (st: { goal?: unknown }) => st.goal !== undefined && goals.push(st.goal));
    s.persistNext(5_000_000);
    s.send("Get every test passing");
    await until(s, () => (s.status as { goal?: { status: string } }).goal?.status === "complete" && !s.busy, 8000);
    const file = (s as unknown as { file: string }).file;
    expect(texts(file)).toEqual(["user:Get every test passing", "assistant:echo: goal step 1", "assistant:echo: goal step 2"]);
    expect(sent("thread/goal/set")[0].params).toMatchObject({ objective: "Get every test passing", status: "active", tokenBudget: 5_000_000 });
    expect(sent("turn/start")).toHaveLength(0);
    expect(goals.some((g) => (g as { working: boolean }).working)).toBe(true);
    expect((s.status as { goal?: { tokensUsed: number } }).goal?.tokensUsed).toBe(2000);
    expect(s.goalActive).toBe(false);
    s.close();
  });

  it("a plain message after it is a plain turn; Pause and Clear reach Codex", async () => {
    const s = session();
    s.persistNext(1000);
    s.send("Goal one");
    await until(s, () => (s.status as { goal?: { status: string } }).goal?.status === "complete" && !s.busy, 8000);
    s.send("just a question");
    await until(s, idle(s));
    expect(sent("turn/start")).toHaveLength(1);
    await s.goalAction("pause");
    expect(sent("thread/goal/set").at(-1).params).toMatchObject({ status: "paused" });
    await s.goalAction("clear");
    await until(s, () => (s.status as { goal?: unknown }).goal === null);
    s.close();
  });
});

describe("Persistent mode: the risky paths", () => {
  const goalOf = (s: InstanceType<typeof CodexChatSession>) => (s.status as { goal?: { status: string; working: boolean } | null }).goal;

  it("a turn Codex starts before it answers the goal is still followed and written", async () => {
    useFake({ FAKE_CODEX_GOAL_EARLY: "1" });
    const s = session();
    s.persistNext(1000);
    s.send("Early goal");
    await until(s, () => goalOf(s)?.status === "complete" && !s.busy, 8000);
    expect(texts((s as unknown as { file: string }).file)).toEqual(["user:Early goal", "assistant:echo: goal step 1", "assistant:echo: goal step 2"]);
    s.close();
  });

  it("a goal accepted with no turn yet rests: idle, not stuck thinking; a plain message pauses it first", async () => {
    useFake({ FAKE_CODEX_GOAL_IDLE: "1" });
    const s = session();
    s.persistNext(0);
    s.send("Resting goal");
    await until(s, () => goalOf(s)?.status === "active" && s.status.state === "idle");
    expect(s.busy).toBe(false);
    expect(s.goalActive).toBe(true);
    // No limit: no budget sent.
    expect(sent("thread/goal/set")[0].params.tokenBudget).toBeNull();
    s.send("a quick question");
    await until(s, () => texts((s as unknown as { file: string }).file).includes("assistant:echo: a quick question") && idle(s)());
    const sets = sent("thread/goal/set").map((r) => r.params.status);
    expect(sets).toEqual(["active", "paused"]);
    expect(sent("turn/start")).toHaveLength(1);
    s.close();
  });

  it("a message with images goes as a plain turn; Codex's server ending clears the goal", async () => {
    useFake({ FAKE_CODEX_GOAL_IDLE: "1" });
    const s = session();
    s.persistNext(1000);
    s.send("look at this", [{ name: "a.png", mediaType: "image/png", data: "iVBORw0KGgo=" }]);
    await until(s, idle(s));
    expect(sent("thread/goal/set")).toHaveLength(0);
    expect(sent("turn/start")).toHaveLength(1);
    s.persistNext(1000);
    s.send("now a goal");
    await until(s, () => goalOf(s)?.status === "active");
    codexHub.stop();
    await until(s, () => goalOf(s) === null);
    expect(s.goalActive).toBe(false);
    s.close();
  });
});
