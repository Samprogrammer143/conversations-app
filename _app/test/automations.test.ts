// Automations: when they run, what a run records, and when you are told.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Automation, ChatStatus } from "../src/shared/types";
import { AutomationRunner, type RunnerDeps } from "../src/main/automations/runner";

afterEach(() => vi.useRealTimers());

const st = (state: ChatStatus["state"], extra: Partial<ChatStatus> = {}) => ({ conversationId: "c1", state, activity: null, model: null, permissionMode: "auto", contextPercent: null, queued: [], error: null, permission: null, streamingText: "", turnTokens: null, ...extra }) as ChatStatus;

function setup(over: Partial<RunnerDeps> = {}) {
  let now = new Date(2026, 11, 16, 7, 59, 0);
  const statuses = new Map<string, ChatStatus>();
  const notes: string[] = [];
  const d: RunnerDeps = {
    file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), "auto-")), "automations.json"),
    machine: () => "Home PC",
    now: () => now,
    start: vi.fn(async () => ({ ok: true, conversationId: "c1" })),
    status: (id) => statuses.get(id) ?? null,
    summary: () => "Fixed 2 failing tests",
    files: async () => 3,
    notify: (title, body) => notes.push(`${title}: ${body}`),
    changed: () => {},
    log: () => {},
    settleMs: 0,
    ...over,
  };
  const r = new AutomationRunner(d);
  const a = r.create({ name: "Morning build check", prompt: "Run the tests", schedule: { kind: "weekdays", time: "08:00" }, model: "opus", projectId: "folder:site", folder: null, ownCopy: true, switchOnLimit: true, permissionMode: "auto", tellMe: "needs", paused: false });
  return { r, a, d, notes, statuses, set: (t: Date) => (now = t) };
}

const finished = async () => {
  await vi.advanceTimersByTimeAsync(10_000);
};

describe("an automation's runs", () => {
  it("runs when it is due, once", async () => {
    const { r, d, set } = setup();
    r.tick();
    expect(d.start).not.toHaveBeenCalled();
    set(new Date(2026, 11, 16, 8, 0, 20));
    r.tick();
    r.tick();
    await new Promise((ok) => setTimeout(ok, 0));
    expect(d.start).toHaveBeenCalledTimes(1);
    expect(r.list().runs[0]).toMatchObject({ state: "running", conversationId: "c1" });
  });

  it("a run missed while the app was closed is noted, not run late", () => {
    const { r, d, set } = setup();
    set(new Date(2026, 11, 17, 9, 30));
    r.tick();
    expect(d.start).not.toHaveBeenCalled();
    expect(r.list().runs.map((x) => [x.state, x.summary])).toEqual([["skipped", "Skipped: Home PC was off"]]);
  });

  it("a few minutes late still runs", async () => {
    const { r, d, set } = setup();
    set(new Date(2026, 11, 16, 8, 6));
    r.tick();
    await Promise.resolve();
    expect(d.start).toHaveBeenCalledTimes(1);
  });

  it("paused, or another PC's: never", () => {
    const { r, a, d, set } = setup();
    r.update(a.id, { paused: true });
    set(new Date(2026, 11, 16, 8, 1));
    r.tick();
    const b = setup({ machine: () => "Uni PC" });
    b.r.update(b.a.id, { machine: "Home PC" });
    b.set(new Date(2026, 11, 16, 8, 1));
    b.r.tick();
    expect(d.start).not.toHaveBeenCalled();
    expect(b.d.start).not.toHaveBeenCalled();
    expect(r.next(r.get(a.id)!)).toBeNull();
  });

  it("finishes when its chat goes idle after working, with the reply's last line and files changed", async () => {
    vi.useFakeTimers();
    const { r, a, statuses, notes } = setup();
    await r.run(a);
    r.onStatus("c1", st("idle"));
    expect(r.list().runs[0].state).toBe("running");
    r.onStatus("c1", st("thinking"));
    statuses.set("c1", st("idle"));
    r.onStatus("c1", st("idle"));
    await finished();
    expect(r.list().runs[0]).toMatchObject({ state: "done", summary: "Fixed 2 failing tests", files: 3 });
    // "Only if it needs me": a good run says nothing.
    expect(notes).toEqual([]);
  });

  it("pauses and tells you when it needs your OK, once per request", async () => {
    const { r, a, notes } = setup();
    await r.run(a);
    const p = { requestId: "r1", title: "Run npm test?" } as ChatStatus["permission"];
    r.onStatus("c1", st("waiting-approval", { permission: p }));
    r.onStatus("c1", st("waiting-approval", { permission: p }));
    expect(r.list().runs[0].state).toBe("waiting");
    expect(notes).toEqual(["Morning build check needs your OK: Run npm test?"]);
  });

  it("a run that stops tells you; at a limit it waits for the move to the other company", async () => {
    vi.useFakeTimers();
    const { r, a, statuses, notes } = setup();
    await r.run(a);
    r.onStatus("c1", st("thinking"));
    const limit = st("error", { error: { title: "Claude's usage limit is reached", body: "", kind: "limit" } });
    statuses.set("c1", limit);
    let moved!: (m: string) => void;
    r.switchPending("c1", new Promise<string>((ok) => (moved = ok)));
    r.onStatus("c1", limit);
    // However long the move takes, the run isn't called stopped meanwhile.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(r.list().runs[0].state).toBe("running");
    r.switched("c1", "gpt-6-sol");
    statuses.set("c1", st("thinking"));
    r.onStatus("c1", st("thinking"));
    moved("gpt-6-sol");
    await finished();
    expect(r.list().runs[0]).toMatchObject({ state: "running", switchedTo: "gpt-6-sol" });
    const err = st("error", { error: { title: "API error", body: "" } });
    statuses.set("c1", err);
    r.onStatus("c1", err);
    await finished();
    expect(r.list().runs[0]).toMatchObject({ state: "failed", summary: "Stopped: API error" });
    expect(notes).toEqual(["Morning build check stopped: Stopped: API error"]);
  });

  it("a limit with no move coming (switch off, or nobody to go to) stops the run", async () => {
    vi.useFakeTimers();
    const { r, a, statuses } = setup();
    await r.run(a);
    r.onStatus("c1", st("thinking"));
    const limit = st("error", { error: { title: "Claude's usage limit is reached", body: "", kind: "limit" } });
    statuses.set("c1", limit);
    r.onStatus("c1", limit);
    await finished();
    expect(r.list().runs[0].state).toBe("failed");
  });

  it("a run left going when the app closed is stopped on the next start, and the automation runs again", async () => {
    const { r, a, d, set } = setup();
    await r.run(a);
    const again = new AutomationRunner(d);
    expect(again.list().runs[0]).toMatchObject({ state: "failed", summary: "Stopped: the app closed during the run" });
    set(new Date(2026, 11, 16, 8, 0, 30));
    again.tick();
    await new Promise((ok) => setTimeout(ok, 0));
    expect(d.start).toHaveBeenCalledTimes(2);
  });

  it("when its time comes with the last run still going, that is noted", async () => {
    const { r, a, set } = setup();
    await r.run(a);
    set(new Date(2026, 11, 16, 8, 0, 30));
    r.tick();
    await new Promise((ok) => setTimeout(ok, 0));
    expect(r.list().runs.map((x) => [x.state, x.summary])).toEqual([
      ["running", null],
      ["skipped", "Skipped: the last run was still going"],
    ]);
  });

  it("a turn over before its id was known still finishes the run", async () => {
    vi.useFakeTimers();
    const statuses = new Map<string, ChatStatus>();
    let r!: AutomationRunner;
    const t = setup({
      status: (id) => statuses.get(id) ?? null,
      // The chat works and finishes before start() hands back its id.
      start: async () => {
        r.onStatus("c1", st("thinking"));
        statuses.set("c1", st("idle"));
        r.onStatus("c1", st("idle"));
        return { ok: true, conversationId: "c1" };
      },
    });
    r = t.r;
    await r.run(t.a);
    await finished();
    expect(r.list().runs[0]).toMatchObject({ state: "done", summary: "Fixed 2 failing tests" });
  });

  it("an idle chat that hasn't started its turn yet isn't taken as finished", async () => {
    vi.useFakeTimers();
    const statuses = new Map<string, ChatStatus>([["c1", st("idle")]]);
    const { r, a } = setup({ status: (id) => statuses.get(id) ?? null });
    await r.run(a);
    await finished();
    expect(r.list().runs[0].state).toBe("running");
  });

  it("nothing runs before the welcome is finished", () => {
    const { r, d, set } = setup({ ready: () => false });
    set(new Date(2026, 11, 16, 8, 0, 30));
    r.tick();
    expect(d.start).not.toHaveBeenCalled();
    expect(r.list().runs).toEqual([]);
  });

  it("doesn't overlap itself, and says when it couldn't start", async () => {
    const { r, a } = setup();
    await r.run(a);
    expect(await r.run(a)).toEqual({ err: "It is running already." });
    const b = setup({ start: async () => ({ ok: false, err: "Claude Code isn't installed" }) });
    await b.r.run(b.a);
    expect(b.r.list().runs[0]).toMatchObject({ state: "failed", summary: "Didn't start: Claude Code isn't installed" });
    expect(b.notes).toEqual(["Morning build check didn't start: Claude Code isn't installed"]);
  });

  it("is kept on disk, and removing it removes its runs", async () => {
    const { r, a, d } = setup();
    await r.run(a);
    const again = new AutomationRunner(d);
    expect(again.list().automations.map((x) => x.name)).toEqual(["Morning build check"]);
    expect(again.list().runs).toHaveLength(1);
    again.remove(a.id);
    expect(new AutomationRunner(d).list()).toEqual({ automations: [], runs: [] });
  });

  it("a new schedule counts from now", () => {
    const { r, a, d, set } = setup();
    set(new Date(2026, 11, 20, 12, 0));
    r.update(a.id, { schedule: { kind: "daily", time: "09:00" } as Automation["schedule"] });
    r.tick();
    expect(d.start).not.toHaveBeenCalled();
    expect(r.list().runs).toEqual([]);
  });
});
