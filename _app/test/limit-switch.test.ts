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
    openAiSignedIn: async () => true,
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

  it("goes once per message of yours: both at their limit stops instead of looping", async () => {
    const { l, d, toasts } = setup();
    l.sent("c1");
    await l.atLimit("c1", "opus", "default", "C:/p");
    expect(await l.atLimit("c1", "gpt-6-sol", "default", "C:/p")).toBeNull();
    expect(d.send).toHaveBeenCalledTimes(1);
    expect(toasts.at(-1)).toMatch(/Both plans/);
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
    const { l, d, toasts } = setup({ openAiSignedIn: async () => false });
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

  it("stays put with nobody to go to", async () => {
    const { l, d } = setup({ models: async () => MODELS.filter((x) => x.company === "Anthropic") });
    expect(await l.atLimit("c1", "opus", "default", "C:/p")).toBeNull();
    expect(d.send).not.toHaveBeenCalled();
  });
});
