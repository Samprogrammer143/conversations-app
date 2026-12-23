// Carrying on with the other company when a chat stops at its plan's usage limit.
import { describe, expect, it, vi } from "vitest";
import type { ChatStatus, ModelChoice } from "../src/shared/types";
import { LimitSwitcher, type LimitDeps } from "../src/main/chat/limit-switch";

const m = (value: string, label: string, company: "Anthropic" | "OpenAI"): ModelChoice => ({ value, label, hint: "", current: false, company });
const MODELS = [m("opus", "Opus 5.5", "Anthropic"), m("haiku", "Haiku 5.5", "Anthropic"), m("gpt-6-sol", "GPT-6 Sol", "OpenAI"), m("gpt-6-luna", "GPT-6 Luna", "OpenAI")];

function setup(over: Partial<LimitDeps> = {}) {
  const prefs: Record<string, string> = { c1: "opus" };
  const toasts: string[] = [];
  const d: LimitDeps = {
    enabled: () => true,
    models: async () => MODELS,
    signedIn: async () => true,
    status: () => ({ state: "error" }) as ChatStatus,
    chosenModel: (id) => prefs[id],
    saveModel: (id, model) => (prefs[id] = model),
    send: vi.fn(async () => ({ ok: true })),
    modelSwitched: vi.fn(),
    toast: (t) => toasts.push(t),
    log: () => {},
    ...over,
  };
  return { l: new LimitSwitcher(d), d, prefs, toasts };
}

describe("carrying on at a usage limit", () => {
  it("moves to the other company's model of the same ability, with the reason as a note", async () => {
    const { l, d, prefs, toasts } = setup();
    l.sent("c1");
    expect(await l.atLimit("c1", "opus", "acceptEdits", "C:/p")).toBe("gpt-6-sol");
    expect(d.send).toHaveBeenCalledWith(expect.objectContaining({ id: "c1", model: "gpt-6-sol", permissionMode: "acceptEdits", text: "Carry on." }));
    expect(vi.mocked(d.send).mock.calls[0][0].context).toMatch(/Claude's usage limit/);
    expect(prefs.c1).toBe("gpt-6-sol");
    expect(d.modelSwitched).toHaveBeenCalledWith("c1", "gpt-6-sol");
    expect(toasts.at(-1)).toMatch(/carrying on with GPT-6 Sol/);
  });

  it("names the agents the move cut off, and only those", async () => {
    const run = (description: string, status: "running" | "finished" | "failed", endedAt: number | null) => ({ id: description, description, type: null, status, line: null, steps: 1, startedAt: 1, endedAt });
    const agents = [run("Old one", "failed", Date.now() - 60_000), run("Coast research", "running", null), run("Prices", "failed", Date.now() + 5), run("Done", "finished", Date.now() + 5)];
    const { l, d } = setup({ status: () => ({ state: "error", agents }) as unknown as ChatStatus });
    l.sent("c1");
    await l.atLimit("c1", "opus", "default", "C:/p");
    const note = vi.mocked(d.send).mock.calls[0][0].context;
    expect(note).toMatch(/2 agents it had started didn't finish: "Coast research", "Prices"\./);
    expect(note).not.toMatch(/Old one|Done/);
    const none = setup();
    await none.l.atLimit("c1", "opus", "default", "C:/p");
    expect(vi.mocked(none.d.send).mock.calls[0][0].context).not.toMatch(/agent/);
  });

  it("goes once per message of yours: both at their limit stops instead of looping", async () => {
    const { l, d, toasts } = setup();
    l.sent("c1");
    await l.atLimit("c1", "opus", "default", "C:/p");
    expect(await l.atLimit("c1", "gpt-6-sol", "default", "C:/p")).toBeNull();
    expect(d.send).toHaveBeenCalledTimes(1);
    expect(toasts.at(-1)).toMatch(/Every plan is at its usage limit/);
    // Your next message may move it again.
    l.sent("c1");
    expect(await l.atLimit("c1", "gpt-6-sol", "default", "C:/p")).toBe("opus");
  });

  it("the guard is per chat", async () => {
    const { l, prefs } = setup();
    prefs.c2 = "opus";
    await l.atLimit("c1", "opus", "default", "C:/p");
    expect(await l.atLimit("c2", "opus", "default", "C:/p")).toBe("gpt-6-sol");
  });

  it("does nothing when turned off, or with no model", async () => {
    const { l, d } = setup({ enabled: () => false });
    expect(await l.atLimit("c1", "opus", "default", "C:/p")).toBeNull();
    const b = setup();
    expect(await b.l.atLimit("c1", null, "default", "C:/p")).toBeNull();
    expect(d.send).not.toHaveBeenCalled();
    expect(b.d.send).not.toHaveBeenCalled();
  });

  it("asks you to sign in to ChatGPT rather than moving there signed out", async () => {
    const { l, d, toasts } = setup({ signedIn: async (c) => c !== "OpenAI" });
    expect(await l.atLimit("c1", "opus", "default", "C:/p")).toBeNull();
    expect(d.send).not.toHaveBeenCalled();
    expect(toasts.at(-1)).toMatch(/Sign in to ChatGPT/);
  });

  it("yours wins: a model picked or a message sent while it decided", async () => {
    let prefs!: Record<string, string>;
    const picked = setup({ models: async () => ((prefs.c1 = "haiku"), MODELS) });
    prefs = picked.prefs;
    expect(await picked.l.atLimit("c1", "opus", "default", "C:/p")).toBeNull();
    expect(picked.d.send).not.toHaveBeenCalled();
    const busy = setup({ status: () => ({ state: "thinking" }) as ChatStatus });
    expect(await busy.l.atLimit("c1", "opus", "default", "C:/p")).toBeNull();
    expect(busy.d.send).not.toHaveBeenCalled();
  });

  it("says so when the other side couldn't take over, and keeps your model", async () => {
    const { l, prefs, toasts } = setup({ send: vi.fn(async () => ({ ok: false, err: "Codex isn't installed" })) });
    expect(await l.atLimit("c1", "opus", "default", "C:/p")).toBeNull();
    expect(prefs.c1).toBe("opus");
    expect(toasts.at(-1)).toMatch(/couldn't take over: Codex isn't installed/);
  });

  it("with three companies, goes on to the third rather than back to the first", async () => {
    const all = [...MODELS, m("gemini-carbon", "Gemini Carbon", "Google" as "OpenAI")].map((x) => (x.value.startsWith("gemini") ? { ...x, company: "Google" as const } : x));
    const { l, d } = setup({ models: async () => all });
    l.sent("c1");
    expect(await l.atLimit("c1", "opus", "default", "C:/p")).toBe("gpt-6-sol");
    expect(await l.atLimit("c1", "gpt-6-sol", "default", "C:/p")).toBe("gemini-carbon");
    // All three tried for this message: it stops.
    expect(await l.atLimit("c1", "gemini-carbon", "default", "C:/p")).toBeNull();
    expect(d.send).toHaveBeenCalledTimes(2);
  });

  it("when every plan is at its limit, carries on by itself at the first reset, with that plan's model", async () => {
    vi.useFakeTimers();
    try {
      const now = Date.now();
      const waits: unknown[] = [];
      const resets: Record<string, number> = { Anthropic: now + 60 * 60_000, OpenAI: now + 30 * 60_000 };
      const { l, d, prefs } = setup({ resumeEnabled: () => true, resetAt: async (c) => resets[c] ?? null, waiting: (_id, w) => waits.push(w) });
      l.sent("c1");
      await l.atLimit("c1", "opus", "default", "C:/p");
      expect(prefs.c1).toBe("gpt-6-sol");
      expect(await l.atLimit("c1", "gpt-6-sol", "default", "C:/p")).toBeNull();
      // ChatGPT resets first: it waits for that, a minute after.
      expect(waits.at(-1)).toMatchObject({ model: "gpt-6-sol", at: resets.OpenAI + 60_000 });
      await vi.advanceTimersByTimeAsync(31 * 60_000);
      expect(d.send).toHaveBeenLastCalledWith(expect.objectContaining({ model: "gpt-6-sol", text: "Carry on." }));
      expect(vi.mocked(d.send).mock.calls.at(-1)![0].context).toMatch(/ChatGPT's usage limit has reset/);
      expect(waits.at(-1)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("after a wait, names only the agents that really didn't finish", async () => {
    vi.useFakeTimers();
    try {
      const run = (id: string, status: string) => ({ id, description: id, type: null, status, line: null, steps: 1, startedAt: 1, endedAt: status === "running" ? null : Date.now() + 5 });
      let agents = [run("Gate", "running"), run("Tower", "running"), run("Moat", "failed"), run("Gone", "running"), run("Wall", "failed")];
      const { l, d } = setup({ enabled: () => false, resumeEnabled: () => true, resetAt: async () => Date.now() + 10 * 60_000, status: () => ({ state: "error", agents }) as unknown as ChatStatus });
      l.sent("c1");
      await l.atLimit("c1", "opus", "default", "C:/p");
      // Meanwhile one finished, one still works, and one went with its session.
      agents = [run("Gate", "finished"), run("Tower", "running"), run("Moat", "failed")];
      await vi.advanceTimersByTimeAsync(12 * 60_000);
      const note = vi.mocked(d.send).mock.calls[0][0].context;
      expect(note).toMatch(/2 agents it had started didn't finish: "Moat", "Wall"\. An agent it had started may or may not have finished \(the answer is gone\): "Gone"\./);
      expect(note).not.toMatch(/Gate|Tower/);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a message of yours calls the wait off; a reset days away isn't waited for", async () => {
    vi.useFakeTimers();
    try {
      const now = Date.now();
      const { l, d } = setup({ enabled: () => false, resumeEnabled: () => true, resetAt: async () => now + 10 * 60_000 });
      await l.atLimit("c1", "opus", "default", "C:/p");
      l.sent("c1");
      await vi.advanceTimersByTimeAsync(20 * 60_000);
      expect(d.send).not.toHaveBeenCalled();
      const far = setup({ enabled: () => false, resumeEnabled: () => true, resetAt: async () => now + 3 * 24 * 60 * 60_000 });
      await far.l.atLimit("c1", "opus", "default", "C:/p");
      await vi.advanceTimersByTimeAsync(25 * 60 * 60_000);
      expect(far.d.send).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("stays put with nobody to go to", async () => {
    const { l, d } = setup({ models: async () => MODELS.filter((x) => x.company === "Anthropic") });
    expect(await l.atLimit("c1", "opus", "default", "C:/p")).toBeNull();
    expect(d.send).not.toHaveBeenCalled();
  });
});
