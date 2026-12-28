import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatStatus } from "../src/shared/types";
import { FactBook, LIMIT_AFTER_MS, type FactDeps } from "../src/main/pet/facts";
import { PetShare } from "../src/main/pet/share";
import { WindowsWatcher } from "../src/main/pet/windows";
import { Mind, NO_FACTS, SHOW_ALL, type Facts } from "../src/pet/state";

const NOON = new Date(2026, 11, 24, 12).getTime();
beforeEach(() => void vi.useFakeTimers({ now: NOON }));
afterEach(() => void vi.useRealTimers());

const status = (id: string, state: ChatStatus["state"], o: Partial<ChatStatus> = {}): ChatStatus => ({ conversationId: id, state, activity: null, model: "claude-opus-5-6", permissionMode: "default", contextPercent: null, queued: [], error: null, permission: null, streamingText: "", turnTokens: null, ...o });
const ask = (id: string, at: number, o = {}) => ({ requestId: `r-${id}-${at}`, conversationId: id, toolName: "Bash", title: "secret command", context: "", body: "secret", consequence: null, destructive: false, allowAlways: true, createdAt: new Date(at).toISOString(), ...o });

function make(o: Partial<FactDeps> = {}) {
  const state = { looking: null as string | null, open: new Set<string>(), news: 0, online: true, on: true, deleted: new Set<string>() };
  const book = new FactBook({ ws: "main", looking: (id) => id === state.looking, status: (id) => (state.open.has(id) ? status(id, "thinking") : null), title: (id) => `Title of ${id}`, resetAt: async () => NOON + 3_600_000, geminiUsage: () => null, online: () => state.online, exists: (id) => !state.deleted.has(id), on: () => state.on, changed: () => state.news++, ...o });
  const say = (id: string, s: ChatStatus["state"], more: Partial<ChatStatus> = {}) => book.event("chat-status", status(id, s, more));
  const shows = () => new Mind().look(book.facts(false), SHOW_ALL, Date.now());
  return { book, state, say, shows };
}

describe("a chat's life", () => {
  it("works, finishes, and is done with once you open it", () => {
    const x = make();
    x.say("a", "thinking");
    expect(x.shows()).toMatchObject({ pose: "typing", coat: "claude" });
    x.say("a", "running-tool", { doing: "read" });
    vi.advanceTimersByTime(2000);
    expect(x.shows()).toMatchObject({ pose: "reading" });
    x.say("a", "idle");
    expect(x.shows().state).toBe("idle");
    vi.advanceTimersByTime(1600);
    expect(x.shows()).toMatchObject({ state: "finished", line: "Claude finished", chats: [{ ws: "main", id: "a" }] });
    x.book.seen("a");
    expect(x.shows().state).toBe("idle");
  });
  it("keeps the company of the model that finished, also after other news in between", () => {
    const x = make();
    x.say("a", "thinking", { model: "gpt-6-luna" });
    x.say("a", "idle", { model: "gpt-6-luna" });
    x.shows();
    vi.advanceTimersByTime(1600);
    expect(x.shows()).toMatchObject({ state: "finished", coat: "codex" });
  });
  it("one you are looking at isn't announced", () => {
    const x = make();
    x.state.looking = "a";
    x.say("a", "thinking");
    x.say("a", "idle");
    vi.advanceTimersByTime(5000);
    expect(x.shows().state).toBe("idle");
    x.say("a", "thinking");
    x.say("a", "error", { error: { title: "x", body: "y" } });
    expect(x.shows().state).toBe("idle");
  });
  it("your next message takes the letter or the sign away", () => {
    const x = make();
    x.say("a", "thinking");
    x.say("a", "error", { error: { title: "x", body: "y", kind: "auth" } });
    expect(x.shows()).toMatchObject({ state: "error", line: "Claude is signed out" });
    // The same error said again is not a new one.
    x.book.seen("a");
    x.say("a", "error", { error: { title: "x", body: "y", kind: "auth" } });
    expect(x.shows().state).toBe("idle");
    x.say("a", "thinking");
    expect(x.shows().state).toBe("working");
  });
  it("a reply coming in word by word is no news", () => {
    const x = make();
    x.say("a", "writing");
    const before = x.state.news;
    for (let i = 0; i < 50; i++) x.say("a", "writing", { streamingText: "w ".repeat(i) });
    expect(x.state.news).toBe(before);
  });
  it("one that closes without a word is no longer at work", () => {
    const x = make();
    x.state.open.add("a");
    x.say("a", "thinking");
    x.book.check();
    expect(x.shows().state).toBe("working");
    x.state.open.clear();
    x.book.check();
    expect(x.shows().state).toBe("idle");
  });
  it("/clear moves it to a new id", () => {
    const x = make();
    x.say("a", "thinking");
    x.book.rekey("a");
    x.say("b", "thinking");
    expect(x.book.facts(false).chats.map((c) => c.id)).toEqual(["b"]);
  });
});

describe("approvals and questions", () => {
  it("come from what is waiting, oldest first, and go when answered", () => {
    const x = make();
    x.say("b", "waiting-approval", { model: "gpt-6-luna" });
    x.book.event("chat-pending", [ask("a", NOON), ask("b", NOON - 60_000, { questions: [] }), ask("b", NOON - 1000)]);
    expect(x.shows()).toMatchObject({ state: "needs-you", line: "Codex has a question", chats: [{ id: "b" }, { id: "a" }] });
    x.book.event("chat-pending", []);
    expect(x.shows().state).toBe("idle");
  });
});

describe("limits", () => {
  const limit = { error: { title: "x", body: "y", kind: "limit" as const } };
  it("a chat that moves at once never shows the empty bowl", () => {
    const x = make();
    x.say("a", "thinking");
    x.say("a", "error", limit);
    expect(x.shows().state).toBe("idle");
    vi.advanceTimersByTime(1000);
    x.say("a", "starting", { model: "gpt-6-luna" });
    x.book.event("model-switched", { conversationId: "a", model: "gpt-6-luna" });
    expect(x.shows()).toMatchObject({ state: "handoff", coat: "claude", to: "codex" });
    vi.advanceTimersByTime(LIMIT_AFTER_MS + 6000);
    expect(x.shows()).toMatchObject({ state: "working", coat: "codex" });
  });
  it("one that can't move says when it is back", async () => {
    const x = make();
    x.say("a", "thinking");
    x.say("a", "error", limit);
    await vi.advanceTimersByTimeAsync(LIMIT_AFTER_MS + 10);
    expect(x.shows()).toMatchObject({ state: "limit", line: "Claude is back at 13:00" });
    x.book.seen("a");
    x.say("b", "thinking");
    expect(x.shows().state).toBe("working");
  });
  it("one that waits for a reset by itself, until it goes on", () => {
    const x = make();
    x.say("a", "thinking");
    x.say("a", "error", limit);
    x.book.event("chat-resume", { conversationId: "a", at: new Date(NOON + 7_200_000).toISOString(), label: "x" });
    expect(x.shows()).toMatchObject({ state: "limit", time: "14:00" });
    x.book.event("chat-resume", { conversationId: "a", at: null, label: null });
    expect(x.shows().state).toBe("idle");
  });
});

describe("agents, usage, sync", () => {
  it("counts running agents by their company, and a workflow's own", () => {
    const x = make();
    const run = (o: object) => ({ id: "1", description: "secret", type: null, status: "running", line: null, steps: 0, startedAt: 0, endedAt: null, ...o });
    x.say("a", "running-tool", {
      agents: [run({ company: "OpenAI" }), run({ model: "gemini-helium" }), run({}), run({ status: "finished" }), run({ workflow: { about: null, phases: [], agents: [{ status: "running", model: "gpt-6-luna" }, { status: "waiting" }, { status: "running", model: null }] } })] as never,
    });
    expect(x.shows()).toMatchObject({ state: "agents", agents: ["claude", "codex", "gemini", "claude", "codex", "claude"] });
  });
  it("takes a plan's fullest meter that hasn't reset yet", () => {
    const x = make();
    const meter = (percent: number, resetsAt: number | null) => ({ key: "k", label: "l", percent, resetsAt: resetsAt ? new Date(resetsAt).toISOString() : null });
    x.book.event("usage", { at: NOON, plan: "max", meters: [meter(30, null), meter(84, NOON + 1000)] });
    expect(x.book.facts(false).usage).toEqual([{ ws: "main", company: "claude", percent: 84 }]);
    vi.advanceTimersByTime(2000);
    expect(x.book.facts(false).usage).toEqual([{ ws: "main", company: "claude", percent: 30 }]);
  });
  it("knows how long a sync has been going, and when the PC is offline", () => {
    const x = make();
    x.book.event("sync-status", { phase: "downloading", noNetwork: false });
    vi.advanceTimersByTime(2000);
    x.book.event("sync-status", { phase: "uploading", noNetwork: false });
    expect(x.shows()).toMatchObject({ state: "idle" });
    vi.advanceTimersByTime(1100);
    expect(x.shows().state).toBe("syncing");
    x.book.event("sync-status", { phase: "idle", noNetwork: false });
    expect(x.shows().state).toBe("idle");
    x.state.online = false;
    x.book.check();
    expect(x.shows().state).toBe("offline");
    x.state.online = true;
    x.book.check();
    x.book.event("update-ready", "9.9.9");
    expect(x.shows().state).toBe("update");
  });
});

describe("privacy", () => {
  it("no title, command or text gets into the facts, and the title only when you want it", () => {
    const x = make();
    x.say("a", "writing", { streamingText: "secret answer", activity: "Reading secret.ts", queued: ["secret"] });
    x.book.event("chat-pending", [ask("a", NOON)]);
    expect(JSON.stringify(x.book.facts(false))).not.toMatch(/secret|Title/i);
    expect(x.book.facts(true).chats[0].title).toBe("Title of a");
    expect(JSON.stringify(x.book.facts(true))).not.toMatch(/secret/i);
  });
});

describe("nothing stays for ever", () => {
  const limit = { error: { kind: "limit", message: "" } } as unknown as Partial<ChatStatus>;
  it("a limit nobody knows the end of goes once you have seen it", async () => {
    const x = make({ resetAt: async () => null });
    x.say("a", "thinking");
    x.say("a", "error", limit);
    await vi.advanceTimersByTimeAsync(5000);
    expect(x.shows()).toMatchObject({ state: "limit", time: "--:--" });
    x.book.seen("a");
    expect(x.shows().state).toBe("idle");
  });
  it("a deleted chat takes its letter, error or limit with it", () => {
    const x = make();
    x.say("a", "thinking");
    x.say("a", "error", { error: { kind: "other", message: "" } } as unknown as Partial<ChatStatus>);
    x.state.deleted.add("a");
    x.book.check();
    expect(x.shows().state).toBe("error");
    vi.advanceTimersByTime(61_000);
    x.book.check();
    expect(x.shows().state).toBe("idle");
  });
  it("switched off, no plan is asked for its reset time; switched on, it is", async () => {
    const resetAt = vi.fn(async () => NOON + 3_600_000);
    const x = make({ resetAt });
    x.state.on = false;
    x.say("a", "thinking");
    x.say("a", "error", limit);
    await vi.advanceTimersByTimeAsync(5000);
    x.book.check();
    expect(resetAt).not.toHaveBeenCalled();
    x.state.on = true;
    x.book.check();
    await vi.advanceTimersByTimeAsync(0);
    x.book.check();
    expect(resetAt).toHaveBeenCalledTimes(1);
    expect(x.shows().time).toBe("13:00");
  });
});

describe("the Windows helper that can't run", () => {
  const broken = (run: () => never) => {
    const said: unknown[] = [];
    const w = new WindowsWatcher((s) => said.push(s), () => {}, null, run, 10);
    return { w, said };
  };
  it("is tried four times, then left alone, and he is told nothing is in the way", () => {
    let runs = 0;
    const { w, said } = broken(() => {
      runs++;
      throw new Error("blocked");
    });
    for (let i = 0; i < 50; i++) {
      w.start();
      vi.advanceTimersByTime(20);
    }
    expect(runs).toBe(4);
    expect(said).toEqual([{ fullscreen: false, dnd: false, taskbar: "" }]);
    w.stop();
    w.start();
    expect(runs).toBe(5);
    w.stop();
  });
});

describe("several workspaces, one Percy", () => {
  it("a note left by a copy that crashed goes, names and all; one of a copy that runs stays", () => {
    const { dir, alive, first, second } = two();
    second.write(facts({ chats: [{ id: "a", ws: "work", company: "claude", title: "Secret" }] }));
    first.sweep();
    expect(fs.existsSync(path.join(dir, "ws-work.json"))).toBe(true);
    alive.delete(2);
    first.sweep();
    expect(fs.existsSync(path.join(dir, "ws-work.json"))).toBe(false);
    // The same workspace, started again under another number.
    first.write(facts({}));
    new PetShare(dir, "main", 300, 3, () => true).sweep(true);
    expect(fs.existsSync(path.join(dir, "ws-main.json"))).toBe(false);
  });
  it("where he crashed too often, the next copy takes over; and says why he is hidden", () => {
    const { first, second } = two();
    first.write(facts({}), { hidden: "fullscreen", gaveUp: false });
    expect(second.all(facts({}))).toMatchObject({ mine: false, hidden: "fullscreen" });
    first.write(facts({}), { hidden: "crashed", gaveUp: true });
    second.write(facts({}));
    expect(second.all(facts({}))).toMatchObject({ mine: true, hidden: null });
    expect(first.all(facts({}), true).mine).toBe(false);
  });
  const facts = (o: Partial<Facts>): Facts => ({ ...NO_FACTS, ...o });
  const two = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "percy-share-"));
    const alive = new Set([1, 2]);
    const share = (ws: string, since: number, pid: number) => new PetShare(dir, ws, since, pid, (p) => alive.has(p));
    return { dir, alive, first: share("main", 100, 1), second: share("work", 200, 2) };
  };
  it("the copy open longest shows him, with everyone's chats", () => {
    const { first, second } = two();
    first.write(facts({ chats: [{ id: "a", ws: "main", company: "claude", doing: "write" }], syncingSince: 50 }));
    second.write(facts({ chats: [{ id: "b", ws: "work", company: "codex", finishedAt: 5 }], syncingSince: 40, offline: true }));
    const a = first.all(facts({ chats: [{ id: "a", ws: "main", company: "claude", doing: "write" }], syncingSince: 50 }));
    expect(a.mine).toBe(true);
    expect(a.facts).toMatchObject({ chats: [{ id: "a" }, { id: "b", ws: "work" }], syncingSince: 40, offline: true });
    expect(second.all(NO_FACTS).mine).toBe(false);
  });
  it("the other takes over when that one quits, crashes or hangs", () => {
    const { first, second, alive } = two();
    first.write(NO_FACTS);
    expect(second.all(NO_FACTS).mine).toBe(false);
    alive.delete(1);
    expect(second.all(NO_FACTS).mine).toBe(true);
    alive.add(1);
    first.write(null);
    expect(second.all(NO_FACTS).mine).toBe(true);
    first.write(NO_FACTS);
    vi.advanceTimersByTime(4 * 60_000);
    expect(second.all(NO_FACTS).mine).toBe(true);
  });
  it("shares the settings, and a damaged file is the defaults", () => {
    const { dir, first, second } = two();
    expect(first.settings().on).toBe(false);
    first.save({ on: true });
    second.save({ size: "large" });
    expect(first.settings()).toMatchObject({ on: true, size: "large" });
    fs.writeFileSync(path.join(dir, "settings.json"), "{ not json");
    expect(first.settings().on).toBe(false);
  });
  it("a damaged note from another copy is left out", () => {
    const { dir, first } = two();
    fs.writeFileSync(path.join(dir, "ws-work.json"), '{"pid":2,"since":1,"at":' + NOON + ',"facts":null}');
    expect(first.all(NO_FACTS)).toEqual({ mine: true, hidden: null, facts: { ...NO_FACTS, percy: [] } });
  });
});
