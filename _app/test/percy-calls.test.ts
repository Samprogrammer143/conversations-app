// A call with him from the PC's side (src/main/percy/calls.ts): set up with OpenAI (a stand-in on this
// PC), listened to on a second connection, thought about, answered, and closed however it ends.
import { afterEach, describe, expect, it, vi } from "vitest";
import { Calls, type CallsDeps, type LiveCall } from "../src/main/percy/calls.ts";
import { callClock, callLength, dollars, hear, pieces, spokenText, withCalls, type Call, type Said } from "../src/percy/calls.ts";
import type { Message } from "../src/percy/types.ts";
// @ts-expect-error (plain JavaScript, shared with the end-to-end tests)
import { standin } from "./openai-standin.mjs";

const KEY = `sk-test-${"a1".repeat(12)}`;
const SDP = "v=0\r\noffer";
const open: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of open.splice(0)) await f();
});

async function line(more: Partial<CallsDeps> = {}, on?: (e: any, it: any) => void) {
  const far = await standin({ key: KEY, on: on ?? ((e: any, it: any) => e.type === "session.close" && it.send({ type: "session.closed", reason: "close_requested", usage: { seconds: 95 } })) });
  const kept = new Map<string, Call | null>();
  const [spent, unsaid, logs, heard]: [number[], string[], string[], string[]] = [[], [], [], []];
  const calls = new Calls({
    now: Date.now,
    key: () => KEY,
    voice: () => "willow",
    base: far.base,
    think: async (words) => (heard.push(words), `You said ${words}`),
    keep: (id, c) => void kept.set(id, c),
    spent: (s) => void spent.push(s),
    unsaid: (t) => void unsaid.push(t),
    changed: () => {},
    log: (t) => void logs.push(t),
    ...more,
  });
  open.push(() => far.close(), () => calls.stop());
  const ring = async () => {
    const r = await calls.start(SDP);
    if (!r.ok) throw new Error(r.err);
    await vi.waitFor(() => expect(far.lines).toBeGreaterThan(0));
    return r.call;
  };
  const you = (delta: string, start: number, end: number) => far.send({ type: "session.input_transcript.delta", delta, start_ms: start, end_ms: end });
  const him = (delta: string, start: number, end: number) => far.send({ type: "session.output_transcript.delta", delta, start_ms: start, end_ms: end });
  const asks = (id: string) => far.send({ type: "session.delegation.created", delegation: { id } });
  const told = () => far.got.filter((e: any) => e.type === "session.commentary.append");
  return { far, calls, kept, spent, unsaid, logs, heard, ring, you, him, asks, told };
}

describe("a call", () => {
  it("is set up with the key, his voice and nothing about you; only the call and the far side go back to the phone", async () => {
    const l = await line({ voice: () => "halo" });
    const r = await l.calls.start(SDP);
    expect(Object.keys(r).sort()).toEqual(["call", "ok", "sdp"]);
    expect(JSON.stringify(r)).not.toContain(KEY);
    const [q] = l.far.asked;
    expect(q.auth).toBe(`Bearer ${KEY}`);
    expect(q.body.transport).toEqual({ type: "webrtc", sdp: SDP });
    expect(q.body.session).toMatchObject({ model: "gpt-live-1.2", audio: { output: { voice: "halo" } }, delegation: { type: "client" } });
  });

  it("what you say that is for him goes to him whole, and his answer to the voice", async () => {
    const l = await line();
    const id = await l.ring();
    l.him("Hey, you.", 200, 900);
    l.you("When does", 1500, 2300);
    l.him("Mm-hmm.", 2400, 2600);
    l.you(" the ferry go", 2500, 3400);
    l.asks("d1");
    // (The last word comes after he was asked.)
    l.you(" again?", 3400, 3700);
    await vi.waitFor(() => expect(l.told()).toHaveLength(1));
    expect(l.heard).toEqual(["When does the ferry go again?"]);
    expect(l.told()[0]).toMatchObject({ delegation_id: "d1", content: "You said When does the ferry go again?" });
    // The second time only what is new.
    l.you("And back?", 9000, 9500);
    l.asks("d2");
    await vi.waitFor(() => expect(l.told()).toHaveLength(2));
    expect(l.heard[1]).toBe("And back?");
    l.him("At nine.", 11_000, 12_000);
    await vi.waitFor(() => expect(l.calls.now?.thinking).toBe(false));
    await new Promise((r) => setTimeout(r, 50));
    l.calls.end(id);
    await vi.waitFor(() => expect(l.calls.now).toBeNull());
    await vi.waitFor(() => expect(l.spent).toEqual([95]));
    const c = l.kept.get(id)!;
    expect(c.on).toBeUndefined();
    expect(c.seconds).toBe(95);
    expect(c.lines.map((x) => [x.who, x.text])).toEqual([["percy", "Hey, you."], ["you", "When does the ferry go again?"], ["percy", "Mm-hmm."], ["you", "And back?"], ["percy", "At nine."]]);
    // (Said aloud, so nothing is written as well.)
    expect(l.unsaid).toEqual([]);
  });

  it("goes on when the second connection drops, without hearing the same twice", async () => {
    const l = await line();
    await l.ring();
    const e = { type: "session.input_transcript.delta", event_id: "e1", delta: "Hello?", start_ms: 100, end_ms: 400 };
    l.far.send(e);
    l.far.drop();
    await vi.waitFor(() => expect(l.far.lines).toBe(2), 3000);
    l.far.send(e);
    l.asks("d1");
    await vi.waitFor(() => expect(l.heard).toEqual(["Hello?"]));
  });

  it("what he found out after you hung up isn't lost, and neither is what he had no time to say", async () => {
    let done: (v: string) => void = () => {};
    let live: LiveCall | null = null;
    const l = await line({ think: (_, c) => ((live = c), new Promise((r) => (done = r))) });
    const id = await l.ring();
    l.you("Look it up please", 100, 900);
    l.asks("d1");
    await vi.waitFor(() => expect(live).not.toBeNull());
    l.calls.end(id);
    expect(live!.gone).toBe(true);
    done("It is on Friday.");
    await vi.waitFor(() => expect(l.unsaid).toEqual(["It is on Friday."]));
    expect(l.told()).toEqual([]);

    const m = await line({ think: async () => "It is on Monday." });
    const second = await m.ring();
    m.you("And that one?", 100, 900);
    m.asks("d2");
    await vi.waitFor(() => expect(m.told()).toHaveLength(1));
    m.calls.end(second);
    await vi.waitFor(() => expect(m.unsaid).toEqual(["It is on Monday."]));
  });

  it("without a key, with a bad one, or without credit: says why, and never shows the key", async () => {
    const none = await line({ key: () => null });
    expect(await none.calls.start(SDP)).toMatchObject({ ok: false, why: "no-key" });
    expect(none.far.asked).toEqual([]);

    const wrong = `sk-wrong-${"b2".repeat(12)}`;
    const bad = await line({ key: () => wrong });
    const r = await bad.calls.start(SDP);
    expect(r).toMatchObject({ ok: false, why: "failed" });
    expect(JSON.stringify([r, bad.logs])).not.toContain("b2b2");
    expect(await bad.calls.tryKey(wrong)).toMatch(/doesn’t accept/);
    expect(await bad.calls.tryKey("hello")).toMatch(/starts with sk-/);
    expect(await bad.calls.tryKey(KEY)).toBeNull();

    const l = await line();
    l.far.refuse = { status: 429, error: { code: "insufficient_quota", message: "x" } };
    expect(await l.calls.start(SDP)).toMatchObject({ ok: false, err: expect.stringMatching(/no credit/) });
    l.far.refuse = { status: 400, error: { message: `The key ${KEY} may not` } };
    expect(JSON.stringify(await l.calls.start(SDP))).not.toContain(KEY);
    expect(await l.calls.start("hello")).toMatchObject({ ok: false });
    expect(l.kept.size).toBe(0);
  });

  it("nobody said a word: there was no call. A second one takes the first one's place", async () => {
    const l = await line();
    const a = await l.ring();
    l.you("Hi", 100, 300);
    await vi.waitFor(() => expect(l.calls.now?.id).toBe(a));
    await new Promise((r) => setTimeout(r, 50));
    const r = await l.calls.start(SDP);
    if (!r.ok) throw new Error(r.err);
    expect(l.calls.now?.id).toBe(r.call);
    // (Hanging up the first again does nothing to the second.)
    l.calls.end(a);
    expect(l.calls.now?.id).toBe(r.call);
    await vi.waitFor(() => expect(l.far.lines).toBe(2));
    l.calls.end();
    await vi.waitFor(() => expect(l.kept.get(r.call)).toBeNull());
  });

  it("given up while it was being set up: closed, and never his call", async () => {
    let go: () => void = () => {};
    const l = await line();
    const slow = await standin({ key: KEY, answer: () => new Promise<string>((r) => (go = () => r("v=0\r\nlate"))) });
    open.push(() => slow.close());
    const calls = new Calls({ ...(l.calls as any).d, base: slow.base });
    const r = calls.start(SDP);
    await vi.waitFor(() => expect(slow.asked).toHaveLength(1));
    await vi.waitFor(() => (go(), expect(go.toString()).toContain("late")));
    calls.end();
    go();
    expect(await r).toMatchObject({ ok: false });
    expect(calls.now).toBeNull();
    await vi.waitFor(() => expect(slow.got.map((e: any) => e.type)).toEqual(["session.close"]));
    expect(l.kept.size).toBe(0);
  });

  it("OpenAI doesn't say it has closed: over all the same; Pigeon closes: kept at once", async () => {
    const l = await line({}, () => {});
    const id = await l.ring();
    l.you("Bye", 100, 300);
    await new Promise((r) => setTimeout(r, 50));
    l.calls.stop();
    expect(l.calls.now).toBeNull();
    expect(l.kept.get(id)?.on).toBeUndefined();
    expect(l.kept.get(id)?.lines).toHaveLength(1);
  });
});

describe("a call, in words", () => {
  it("two talking at once each keep their sentence", () => {
    const lines: Said[] = [];
    hear(lines, "you", " One", 0, 500);
    hear(lines, "percy", "mm", 400, 600);
    hear(lines, "you", " two", 700, 900);
    hear(lines, "you", "Three", 5000, 5200);
    expect(lines.map((l) => l.text)).toEqual(["One two", "mm", "Three"]);
  });
  it("stands in his chat where it was", () => {
    const at = 1000;
    const all = withCalls([{ id: "c", at, kind: "call", text: "", read: true, call: { startedAt: at, seconds: 5, lines: [{ who: "you", text: "Hi ", start: 10, end: 20 }, { who: "percy", text: "Hey", start: 30, end: 40 }] } } as Message]);
    expect(all.map((m) => [m.kind, m.text, m.at, m.heard, m.outside])).toEqual([["you", "Hi", 1010, true, undefined], ["answer", "Hey", 1030, true, true]]);
  });
  it("answers are cut where a sentence ends, and chats are called by name", () => {
    const long = Array.from({ length: 60 }, (_, i) => `Sentence number ${i} is here for you.`).join(" ");
    const p = pieces(long);
    expect(p.length).toBeGreaterThan(1);
    expect(p.every((x) => x.length <= 1200 && x.endsWith("."))).toBe(true);
    expect(p.join(" ")).toBe(long);
    const id = "00000000-0000-4000-8000-000000000001";
    expect(spokenText(`See chat:${id} and [this one](chat:${id}).`, () => "Poster")).toBe("See the “Poster” chat and this one.");
  });
  it("lengths and prices", () => {
    expect([callLength(12), callLength(252), callLength(3900)]).toEqual(["12 s", "4 min", "1 h 5 min"]);
    expect([callClock(0), callClock(134.9), callClock(3725)]).toEqual(["0:00", "2:14", "1:02:05"]);
    expect(dollars(2520)).toBe("$2.10");
  });
});

describe("a call of his", () => {
  it("his voice begins with what he wants to tell you, his thinking knows it, and the call says who called", async () => {
    const matter = { why: "The hall", tell: "The hall can only be held until six." };
    const said: string[] = [];
    let about: string | undefined;
    const l = await line({ matter: () => matter, answered: () => void said.push("answered"), failed: () => void said.push("failed"), think: async (_, c) => ((about = c.calledAbout), "Yes.") });
    const id = await l.ring();
    expect(JSON.stringify(l.far.asked[0].body.session)).toContain("held until six");
    expect(said).toEqual(["answered"]);
    l.you("Can you hold it?", 100, 900);
    l.asks("d1");
    await vi.waitFor(() => expect(about).toBe(matter.tell));
    expect(l.kept.get(id)).toMatchObject({ by: "percy", why: "The hall" });
  });
  it("over before he said a word: it isn't written to you as if it were, he hears of it", async () => {
    const matter = { why: "The hall", tell: "The hall can only be held until six." };
    const untold: unknown[] = [];
    const l = await line({ matter: () => matter, untold: (m) => void untold.push(m) });
    const id = await l.ring();
    l.calls.end(id);
    await vi.waitFor(() => expect(untold).toEqual([matter]));
    expect(l.unsaid).toEqual([]);
    expect(l.kept.get(id)).toMatchObject({ by: "percy", lines: [] });
    // Said, or begun: then it was a call like any other.
    const second = await l.ring();
    await vi.waitFor(() => expect(l.far.lines).toBe(2));
    l.him("Hey, about the hall.", 100, 900);
    await new Promise((r) => setTimeout(r, 100));
    l.calls.end(second);
    await vi.waitFor(() => expect(l.kept.get(second)?.lines).toHaveLength(1));
    await vi.waitFor(() => expect(l.calls.now).toBeNull());
    expect(untold).toHaveLength(1);
    expect(l.unsaid).toEqual([]);
  });
  it("one that can't be set up is said to have failed", async () => {
    const said: string[] = [];
    const l = await line({ key: () => null, matter: () => ({ why: "", tell: "x" }), answered: () => void said.push("answered"), failed: () => void said.push("failed") });
    expect((await l.calls.start(SDP)).ok).toBe(false);
    expect(said).toEqual(["failed"]);
  });
});
