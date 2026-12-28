// He calls you (src/main/percy/ring.ts, core.ts): whether and when is his own choice; it rings, and
// what became of it he hears as it was.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Ring, PICKED_MS, RING_MS, SLACK_MS, STILL_MS, type RingDeps } from "../src/main/percy/ring.ts";
import { callLine, withCalls } from "../src/percy/calls.ts";
import { mindIn } from "../src/percy/mind.ts";
import type { Message } from "../src/percy/types.ts";
import { decides, MIN, Pc, plays, World } from "./percy-fakes.ts";

const M = { why: "The hall", tell: "The hall can only be held until six." };

describe("the ring", () => {
  beforeEach(() => void vi.useFakeTimers({ now: 1_000_000 }));
  afterEach(() => void vi.useRealTimers());
  const ring = (phones = 1) => {
    const log: string[] = [];
    const d: RingDeps = { now: Date.now, send: () => phones, hush: (_, taken) => void log.push(taken ? "hush" : "hush, missed"), over: (r, how, rang) => void log.push(`${how}${rang ? "" : ", unheard"}: ${r.why}`), changed: () => {} };
    const r = new Ring(d);
    return { r, log };
  };

  it("nobody picks up: it stops by itself, and calling back soon after is still that call", () => {
    const { r, log } = ring();
    expect(r.start(M)).toBe(true);
    expect(r.start(M)).toBe(false);
    r.heard(r.now!.id, "ringing");
    vi.advanceTimersByTime(RING_MS + SLACK_MS);
    expect(log).toEqual(["hush, missed", "missed: The hall"]);
    expect(r.now).toBeNull();
    expect(r.matter()).toEqual(M);
    r.answered();
    expect(r.matter()).toBeNull();
  });
  it("later than that a call is your own", () => {
    const { r } = ring();
    r.start(M);
    vi.advanceTimersByTime(RING_MS + STILL_MS + 1);
    expect(r.matter()).toBeNull();
  });
  it("declined, or busy: over at once, and calling back is your own call", () => {
    for (const how of ["decline", "busy"] as const) {
      const { r, log } = ring();
      r.start(M);
      r.heard("another", how);
      expect(r.now).not.toBeNull();
      r.heard(r.now!.id, how);
      expect(log.at(-1)).toBe(how === "decline" ? "declined: The hall" : "busy, unheard: The hall");
      expect(r.matter()).toBeNull();
    }
  });
  it("picked up: the other phones stop, and the app has its time to come", () => {
    const { r, log } = ring();
    r.start(M);
    vi.advanceTimersByTime(RING_MS - 1000);
    r.heard(r.now!.id, "answer");
    vi.advanceTimersByTime(PICKED_MS - 1);
    expect(r.matter()).toEqual(M);
    r.answered();
    vi.advanceTimersByTime(10 * MIN);
    expect(log).toEqual(["hush", "hush"]);
  });
  it("picked up, and no call came of it", () => {
    const { r, log } = ring();
    r.start(M);
    r.heard(r.now!.id, "answer");
    vi.advanceTimersByTime(PICKED_MS);
    expect(log.at(-1)).toBe("failed: The hall");
  });
  it("no phone: it doesn't ring; switched off: nothing is said of it", () => {
    expect(ring(0).r.start(M)).toBe(false);
    const { r, log } = ring();
    r.start(M);
    r.stop();
    vi.advanceTimersByTime(10 * MIN);
    expect(log).toEqual(["hush"]);
  });
});

function world(on = true) {
  const w = new World();
  const pc = new Pc(w).start();
  if (on) pc.line = { key: true, now: null, can: true, ringing: null };
  return { w, pc };
}
const calls = (prompt: string) => decides(prompt, "said", { call: M });

describe("his choice", () => {
  it("he knows whether he can, and what he decides is done: it rings, and what he noticed is dealt with", async () => {
    const { pc } = world();
    pc.mind = async (a) => calls(a.prompt);
    pc.see("The hall wants an answer by six.");
    await pc.pass(5 * MIN);
    expect(pc.minds[0].prompt).toContain("You can call them, too");
    expect(pc.rung).toEqual([M]);
    expect(pc.noticed).toEqual([]);
    expect(pc.said).toEqual([]);
  });
  it("without a key or a phone he is told that he can't", async () => {
    for (const line of [{ key: false }, { can: false }]) {
      const { pc } = world();
      Object.assign(pc.line, line);
      pc.see("Something.");
      await pc.pass(5 * MIN);
      expect(pc.minds[0].prompt).toContain("You can't call them now.");
    }
  });
  it("it can't ring after all: he hears why, with what he wanted to say", async () => {
    const { pc } = world();
    let first = true;
    pc.mind = async (a) => {
      if (!first) return decides(a.prompt, "drop");
      first = false;
      pc.line.can = false;
      return calls(a.prompt);
    };
    pc.see("The hall wants an answer by six.");
    await pc.pass(10 * MIN);
    expect(pc.rung).toEqual([]);
    expect(pc.saw.at(-1)!.text).toMatch(/didn't ring: none of their phones.*held until six/s);
  });
  it("you have switched it off, or asked for quiet: it doesn't ring, whatever he decides", () => {
    const { w, pc } = world();
    pc.core.setSettings({ calls: false });
    expect(pc.core.callThem(M)).toContain("switched off");
    pc.core.setSettings({ calls: true });
    pc.snoozed = w.now + MIN;
    expect(pc.core.callThem(M)).toContain("quiet");
    pc.snoozed = null;
    pc.line.now = { id: "x", at: w.now, thinking: false };
    expect(pc.core.callThem(M)).toContain("already");
    expect(pc.rung).toEqual([]);
  });
  it("you ask him to: he can from your chat, too", async () => {
    const { pc } = world();
    const got: { text: string; isError?: boolean }[] = [];
    pc.think = plays([["call_them", { why: "The hall", tell: "" }], ["call_them", M]], "Ringing you now.", got);
    await pc.core.write("Give me a call.");
    expect(got.map((g) => !!g.isError)).toEqual([true, false]);
    expect(pc.rung).toEqual([M]);
  });
  it("only what is whole counts as a call, and a key in it isn't shown", () => {
    const of = (call: unknown) => mindIn(JSON.stringify({ say: null, items: {}, why: "x", call }), [])?.call;
    expect(of(null)).toBeNull();
    expect(of({ why: "x" })).toBeNull();
    expect(of({ why: 3, tell: "Hello" })).toEqual({ why: "", tell: "Hello" });
    expect(of({ why: `key sk-proj-${"a1B2".repeat(12)}`, tell: "Hello" })!.why).not.toContain("a1B2a1B2");
  });
});

describe("it didn't come to a call", () => {
  it("your chat has a line of it, he hears what became of it, and it counts as one of his messages of the day", async () => {
    const { w, pc } = world();
    pc.mind = async (a) => decides(a.prompt, "drop");
    pc.core.notAnswered({ id: w.id(), at: w.now, ...M }, "declined", true);
    const m = pc.core.store.all<Message>("msg").find((x) => x.kind === "call")!;
    expect(callLine(m.call!)).toBe("Percy called, you declined");
    expect(m.read).toBe(true);
    expect(pc.saw.at(-1)!.text).toMatch(/You called them at 14:00 \(“The hall”\): they declined\. .*held until six/s);
    await pc.core.write("Did you ring?");
    expect(pc.thoughts.at(-1)!.prompt).toContain("you called them (“The hall”), and they declined");
  });
  it("one that no phone has heard of is told as that", () => {
    const { w, pc } = world();
    pc.core.notAnswered({ id: w.id(), at: w.now, ...M }, "missed", false);
    expect(pc.saw.at(-1)!.text).toContain("no phone of theirs has said that it rang");
  });
  it("a call that came about: who called, why, and what was said", () => {
    const c = { startedAt: 1000, seconds: 240, by: "percy" as const, why: "The hall", lines: [{ who: "percy" as const, text: "Hey.", start: 100, end: 300 }] };
    expect(callLine(c)).toBe("Percy called, 4 min");
    expect(callLine({ ...c, by: undefined })).toBe("You called, 4 min");
    expect(withCalls([{ id: "m", at: 1000, kind: "call", text: "", read: true, call: c }]).map((m) => m.text)).toEqual(["you called them (“The hall”), and they picked up", "Hey."]);
  });
});
