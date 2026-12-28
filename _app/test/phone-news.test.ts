// What your phone is told about: when it goes out, when it waits as you're at the PC, and when it's taken back.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cutBytes, PhoneNewsBox, WAIT_MS } from "../src/main/remote/phone-news";
import { PhoneTeller, type TellerDeps } from "../src/main/remote/phone-teller";
import type { PhoneMessage, PhonePush } from "../src/shared/phone-news";
import type { PercyState } from "../src/percy/types";
import type { ChatStatus, PermissionRequest } from "../src/shared/types";

const TOKEN = "t".repeat(40);
const KEY = "k".repeat(43);
const CHAT = "11111111-1111-4111-8111-111111111111";
let dir: string;
let now: number;
let idle: number;
let sent: { phone: string; m: PhoneMessage; urgent: boolean }[];
const box = () =>
  new PhoneNewsBox({ file: path.join(dir, "news.json"), now: () => now, idle: () => idle, deliver: (phone, _to, m, urgent) => void sent.push({ phone, m, urgent }), changed: () => {} });
const shows = () => sent.flatMap((x) => (x.m.k === "show" ? [x.m.news] : []));
const clears = () => sent.flatMap((x) => (x.m.k === "clear" ? x.m.tags : []));
const push = (o: Partial<PhonePush> = {}): PhonePush => ({ kind: "question", tag: "ask:1", title: "A chat", text: "Which one?", at: now, ...o });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "phone-news-"));
  now = Date.UTC(2026, 11, 27, 1);
  idle = 3600;
  sent = [];
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("he calls", () => {
  const PUSHED = { wants: {}, token: TOKEN, key: KEY, rings: true };
  const rings = () => sent.filter((x) => x.m.k === "ring" || x.m.k === "hush").map((x) => `${x.phone} ${x.m.k}`);
  const R = { id: "r1", at: 1, ms: 40_000, why: "The hall" };
  it("rings the phones that can, at once, even while you're at the PC", () => {
    const here = new Set(["near"]);
    const b = new PhoneNewsBox({ file: path.join(dir, "news.json"), now: () => now, idle: () => 0, here: (p) => here.has(p), deliver: (phone, _to, m, urgent) => void sent.push({ phone, m, urgent }), changed: () => {} });
    expect(b.canRing()).toBe(false);
    b.subscribe("near", { ...PUSHED, token: null });
    b.subscribe("far", PUSHED); // (no push has got through to it yet)
    b.subscribe("old", { ...PUSHED, rings: undefined });
    b.subscribe("silent", { ...PUSHED, wants: null });
    expect(b.ring(R)).toBe(1);
    b.pushed("far", TOKEN, "ok");
    expect(b.ring(R)).toBe(2);
    expect(sent.every((x) => x.m.k !== "ring" || x.urgent)).toBe(true);
    b.hush("r1", true);
    expect(rings()).toEqual(["near ring", "near ring", "far ring", "near hush", "far hush"]);
    here.clear();
    b.pushed("far", TOKEN, "gone");
    expect(b.canRing()).toBe(false);
    b.stop();
  });
  it("is remembered over a restart, and nothing rings without the link", () => {
    const b = box();
    b.subscribe("far", PUSHED);
    b.pushed("far", TOKEN, "ok");
    b.stop();
    expect(box().canRing()).toBe(true);
    expect(box().keyOf("far")).toBe(KEY);
    expect(new PhoneNewsBox({ file: path.join(dir, "news.json"), idle: () => 0, deliver: () => {}, changed: () => {}, connected: () => false }).canRing()).toBe(false);
  });
});

describe("what goes to the phone", () => {
  it("goes at once while you're away, only to a phone that wants it", () => {
    const b = box();
    b.subscribe("one", { wants: { question: true }, token: null, key: null });
    b.subscribe("two", { wants: { question: false }, token: null, key: null });
    b.subscribe("three", { wants: null, token: TOKEN, key: KEY });
    b.tell(push(), WAIT_MS);
    expect(sent.filter((x) => x.m.k === "show").map((x) => x.phone)).toEqual(["one"]);
    b.stop();
  });
  it("waits while you're at the PC, and never goes once you've seen it there", () => {
    const b = box();
    b.subscribe("one", { wants: {}, token: null, key: null });
    idle = 3;
    b.tell(push(), WAIT_MS);
    b.tell(push({ tag: "ask:2" }), WAIT_MS);
    expect(shows()).toEqual([]);
    b.clear(["ask:1"]);
    now += WAIT_MS + 1;
    b.look();
    expect(shows().map((p) => p.tag)).toEqual(["ask:2"]);
    // (The phone never had the first: nothing to take away.)
    expect(clears()).toEqual([]);
    b.clear(["ask:2"]);
    expect(clears()).toEqual(["ask:2"]);
    b.stop();
  });
  it("a finished chat goes once you've left the PC, however long that takes", () => {
    const b = box();
    b.subscribe("one", { wants: {}, token: null, key: null });
    idle = 3;
    b.add({ chat: CHAT, kind: "finished", title: "Checkout", line: "Done.", at: now });
    now += 10 * 60_000;
    b.look();
    expect(shows()).toEqual([]);
    idle = 200;
    b.look();
    expect(shows()[0]).toMatchObject({ kind: "finished", tag: `chat:${CHAT}`, title: "Checkout", text: "Done.", chat: CHAT });
    b.stop();
  });
  it("waits for the end of a quiet you asked for", () => {
    const b = box();
    b.subscribe("one", { wants: {}, token: null, key: null });
    // A whole night, longer than news stays news.
    const until = now + 10 * 3_600_000;
    b.tell(push(), WAIT_MS, () => until);
    for (let h = 0; h < 9; h++) (now += 3_600_000), b.look();
    expect(shows()).toEqual([]);
    now += 3_600_001;
    b.look();
    expect(shows()).toHaveLength(1);
    b.stop();
  });
  it("…and when you end it early, it goes then", () => {
    const b = box();
    b.subscribe("one", { wants: {}, token: null, key: null });
    let until = now + 10 * 3_600_000;
    b.tell(push(), WAIT_MS, () => until);
    now += 3_600_000;
    b.look();
    expect(shows()).toEqual([]);
    until = 0;
    b.look();
    expect(shows()).toHaveLength(1);
    b.stop();
  });
  it("without a connection it waits for one, and what is over by then never goes", () => {
    let on = false;
    const b = new PhoneNewsBox({ file: path.join(dir, "news.json"), now: () => now, idle: () => idle, connected: () => on, deliver: (phone, _to, m, urgent) => void sent.push({ phone, m, urgent }), changed: () => {} });
    b.subscribe("one", { wants: {}, token: null, key: null });
    b.tell(push(), WAIT_MS);
    b.tell(push({ tag: "ask:2" }), WAIT_MS);
    b.clear(["ask:1"]);
    expect(sent).toEqual([]);
    on = true;
    b.opened();
    expect(shows().map((p) => p.tag)).toEqual(["ask:2"]);
    b.stop();
  });
  it("after a restart, takes away what the last one asked", () => {
    const b = box();
    b.subscribe("one", { wants: {}, token: null, key: null });
    b.tell(push(), WAIT_MS);
    b.tell(push({ kind: "percy", tag: "percy:1" }), WAIT_MS);
    b.stop();
    const again = box();
    expect(again.showing("percy:")).toEqual(["percy:1"]);
    again.opened();
    expect(clears()).toEqual(["ask:1"]);
  });
  it("a chat made private: nothing of it stays", () => {
    const b = box();
    b.subscribe("one", { wants: {}, token: null, key: null });
    b.add({ chat: CHAT, kind: "finished", title: "A", line: "1", at: now });
    b.tell(push({ chat: CHAT }), WAIT_MS);
    idle = 3;
    b.tell(push({ tag: "ask:2", chat: CHAT }), WAIT_MS);
    b.forget(CHAT);
    expect(b.list()).toEqual([]);
    expect(clears().sort()).toEqual(["ask:1", `chat:${CHAT}`]);
    idle = 3600;
    now += WAIT_MS + 1;
    b.look();
    expect(shows().map((p) => p.tag)).not.toContain("ask:2");
    b.stop();
  });
  it("fits in a push", () => {
    expect(Buffer.byteLength(cutBytes("🐦".repeat(2000), 1900))).toBeLessThanOrEqual(1900);
    expect(cutBytes("short", 1900)).toBe("short");
  });
});

describe("the list and the phones", () => {
  it("keeps one a chat, over a restart, until it's seen", () => {
    const b = box();
    b.add({ chat: CHAT, kind: "finished", title: "A", line: "1", at: now });
    b.add({ chat: CHAT, kind: "stopped", title: "A", line: "2", at: now + 1 });
    const again = box();
    expect(again.list().map((n) => n.line)).toEqual(["2"]);
    again.seen([CHAT]);
    expect(box().list()).toEqual([]);
  });
  it("Telegram goes off by itself only once a push has got through, and your choice stands", () => {
    const b = box();
    expect(b.telegram()).toBe(true);
    b.subscribe("one", { wants: {}, token: TOKEN, key: KEY });
    // The address is tried with something that shows nothing.
    expect(sent).toEqual([{ phone: "one", m: { k: "clear", tags: [], at: now }, urgent: false }]);
    expect(b.telegram()).toBe(true);
    b.pushed("one", TOKEN, "ok");
    expect(b.telegram()).toBe(false);
    b.setTelegram(true);
    expect(b.telegram()).toBe(true);
    expect(box().telegram()).toBe(true);
  });
  it("forgets an address that's gone, and a phone no longer allowed", () => {
    const b = box();
    b.subscribe("one", { wants: {}, token: TOKEN, key: KEY });
    b.pushed("one", TOKEN, "ok");
    b.pushed("one", TOKEN, "gone");
    expect(b.reaches("percy")).toBe(false);
    b.subscribe("one", { wants: {}, token: TOKEN, key: KEY });
    b.pushed("one", TOKEN, "ok");
    b.keep([]);
    expect(b.reaches("percy")).toBe(false);
  });
  it("keeps the address it has when the phone doesn't know it yet", () => {
    const b = box();
    b.subscribe("one", { wants: {}, token: TOKEN, key: KEY });
    b.pushed("one", TOKEN, "ok");
    b.subscribe("one", { wants: {}, key: KEY });
    expect(b.reaches("percy")).toBe(true);
    b.subscribe("one", { wants: {}, token: null, key: KEY });
    expect(b.reaches("percy")).toBe(false);
  });
  it("takes nothing that isn't an address or a key", () => {
    const b = box();
    b.subscribe("one", { wants: "all", token: "no spaces allowed here, thank you", key: "short" });
    expect(sent).toEqual([]);
  });
});

describe("what happens on the PC", () => {
  const status = (state: ChatStatus["state"], error: ChatStatus["error"] = null) => ({ conversationId: CHAT, state, error }) as unknown as ChatStatus;
  function teller(o: Partial<TellerDeps> = {}) {
    const b = box();
    b.subscribe("one", { wants: {}, token: null, key: null });
    return { b, t: new PhoneTeller({ box: b, looking: () => false, hidden: () => false, title: () => "Checkout", line: () => "All 12 tests pass.", status: () => null, tellMe: () => null, room: async () => now + 60_000, percyWrote: () => true, now: () => now, ...o }) };
  }
  const finish = async (t: PhoneTeller, last: ChatStatus) => {
    vi.useFakeTimers();
    t.status(status("writing"));
    t.status(last);
    await vi.advanceTimersByTimeAsync(2000);
    vi.useRealTimers();
  };
  it("says a chat finished, and forgets it once it's at work again", async () => {
    const { b, t } = teller();
    await finish(t, status("idle"));
    expect(b.list()).toMatchObject([{ chat: CHAT, kind: "finished", title: "Checkout", line: "All 12 tests pass." }]);
    t.status(status("thinking"));
    expect(b.list()).toEqual([]);
    expect(clears()).toEqual([`chat:${CHAT}`]);
  });
  it("not one you're looking at, a private one, or an automation you want no word of", async () => {
    for (const o of [{ looking: () => true }, { hidden: () => true }, { tellMe: () => "never" as const }, { tellMe: () => "needs" as const }]) {
      const { b, t } = teller(o);
      await finish(t, status("idle"));
      expect(b.list()).toEqual([]);
    }
  });
  it("a plan at its limit says when it has room again", async () => {
    const error = { title: "You’ve reached your limit", body: "", kind: "limit" as const };
    const { b, t } = teller({ status: () => ({ error }) });
    await finish(t, status("error", error));
    expect(b.list()).toMatchObject([{ kind: "limit", until: now + 60_000 }]);
  });
  it("asks what a chat asks once, and takes it back when it's answered", () => {
    const { t } = teller();
    const p = { requestId: "r1", conversationId: CHAT, title: "Run a command", body: "npm test" } as unknown as PermissionRequest;
    t.asks([p]);
    t.asks([p]);
    expect(shows()).toMatchObject([{ kind: "approval", tag: "ask:r1", title: "Checkout", text: "Run a command\nnpm test", chat: CHAT }]);
    t.asks([]);
    expect(clears()).toEqual(["ask:r1"]);
  });
  it("everything new Percy writes, with a chat by its name, until it's read", () => {
    const { t } = teller();
    const state = (messages: Partial<PercyState["messages"][number]>[], extra: object = {}) => ({ settings: { on: true }, chats: { [CHAT]: "Checkout" }, actions: {}, snoozedUntil: null, messages: messages.map((m) => ({ at: now, read: false, kind: "said", ...m })), ...extra }) as unknown as PercyState;
    const old = { id: "a", text: "Old" };
    t.percy(state([old]));
    expect(shows()).toEqual([]);
    t.percy(state([old, { id: "b", text: `**chat:${CHAT}** is done.` }, { id: "c", kind: "you", text: "hi" }, { id: "d", kind: "status", text: "No room", read: true }]));
    expect(shows()).toMatchObject([{ kind: "percy", tag: "percy:b", title: "Percy", text: "“Checkout” is done.", percy: "b" }]);
    t.percy(state([old, { id: "b", text: "x", read: true }]));
    expect(clears()).toEqual(["percy:b"]);
  });
  it("what he wrote before a restart is taken back once it's read", () => {
    const s = (read: boolean) => ({ settings: { on: true }, chats: {}, actions: {}, snoozedUntil: null, messages: [{ id: "b", at: now, kind: "said", text: "x", read }] }) as unknown as PercyState;
    const first = teller();
    first.t.percy({ ...s(false), messages: [] });
    first.t.percy(s(false));
    expect(shows()).toHaveLength(1);
    const { t } = teller();
    t.percy(s(false));
    expect(clears()).toEqual([]);
    t.percy(s(true));
    expect(clears()).toEqual(["percy:b"]);
  });
  it("leaves what another PC's Percy wrote to that PC", () => {
    const { t } = teller({ percyWrote: () => false });
    const s = (messages: object[]) => ({ settings: { on: true }, chats: {}, actions: {}, snoozedUntil: null, messages }) as unknown as PercyState;
    t.percy(s([]));
    t.percy(s([{ id: "b", at: now, kind: "said", text: "x", read: false }]));
    expect(shows()).toEqual([]);
  });
  it("a PC that wants to join, once, until it's settled", () => {
    const { t } = teller();
    const p = (requests: object[]) => ({ joined: true, requests }) as never;
    t.pairing(p([{ pcId: "x", name: "Laptop" }]));
    t.pairing(p([{ pcId: "x", name: "Laptop", code: "a b c d" }]));
    expect(shows()).toMatchObject([{ kind: "joining", title: "Laptop wants to join" }]);
    t.pairing(p([]));
    expect(clears()).toEqual(["join:x"]);
  });
});
