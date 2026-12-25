// One person at a time in a chat: several PCs' Turns joined by a pretend relay.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANSWER_MS, LINK_GRACE_MS, LOST_MS, SAVE_MS, Turns, type Saved, type TurnsMessage } from "../src/main/turns";

const CHAT = "aaaaaaaa-0000-4000-8000-000000000001";
const OTHER = "aaaaaaaa-0000-4000-8000-000000000002";

class Net {
  pcs = new Map<string, { turns: Turns; open: boolean; old: boolean; saves: string[]; canSave: boolean; saved: Saved | null; saveTakes: number; moved: [string, boolean][]; changed: string[] }>();
  delay = 20;
  add(name: string, { old = false } = {}) {
    const pc = { open: true, old, saves: [] as string[], canSave: true, saved: null as Saved | null, saveTakes: 0, moved: [] as [string, boolean][], changed: [] as string[], turns: null as unknown as Turns };
    pc.turns = new Turns({
      me: () => name,
      online: () => (pc.open ? [...this.pcs].filter(([n, p]) => n !== name && p.open).map(([n]) => n) : []),
      open: () => pc.open,
      send: async (to, m) => {
        if (old) return true; // (an app from before this says nothing of it)
        const copy = JSON.parse(JSON.stringify(m)) as TurnsMessage;
        setTimeout(() => {
          const t = this.pcs.get(to);
          if (t?.open && !t.old) t.turns.received(name, copy);
        }, this.delay);
        return true;
      },
      save: async (c) => {
        pc.saves.push(c);
        if (pc.saveTakes) await new Promise((r) => setTimeout(r, pc.saveTakes));
        return pc.saved ?? (pc.canSave ? "saved" : "failed");
      },
      changed: (ids) => pc.changed.push(...(ids ?? ["any"])),
      moved: (c, saved) => pc.moved.push([c, saved]),
    });
    this.pcs.set(name, pc);
    this.links();
    return pc;
  }
  links() {
    for (const p of this.pcs.values()) p.turns.link();
  }
  setOpen(name: string, open: boolean) {
    this.pcs.get(name)!.open = open;
    this.links();
  }
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
const settle = (ms = 100) => vi.advanceTimersByTimeAsync(ms);
const claim = async (t: Turns, chat = CHAT) => {
  const p = t.claim(chat);
  await settle(ANSWER_MS + 50);
  return p;
};

describe("taking turns in a chat", () => {
  it("lets one PC reply, holds the others off, and says when the reply is on GitHub", async () => {
    const net = new Net();
    const [a, b] = [net.add("a"), net.add("b")];
    await settle();
    expect(await claim(a.turns)).toEqual({ ok: true });
    a.turns.running([CHAT]);
    await settle();
    expect(b.turns.state(CHAT, true)).toEqual({ state: "theirs", device: "a", saving: false });
    expect(b.turns.state(OTHER, true)).toBeNull();
    expect(await claim(b.turns)).toEqual({ ok: false, by: { device: "a", saving: false } });
    a.turns.running([]);
    await settle();
    expect(a.saves).toEqual([CHAT]);
    expect(b.moved).toEqual([[CHAT, false], [CHAT, true]]);
    expect(b.turns.state(CHAT, true)).toBeNull();
    expect(b.turns.isBehind(CHAT)).toBe(true);
    expect(await claim(b.turns)).toEqual({ ok: true });
  });

  it("answers quickly: a claim doesn't wait the whole time when everyone has answered", async () => {
    const net = new Net();
    const a = net.add("a");
    net.add("b");
    await settle();
    let done = false;
    void a.turns.claim(CHAT).then(() => (done = true));
    await settle(60);
    expect(done).toBe(true);
  });

  it("gives it to exactly one of two that ask at the same moment", async () => {
    for (const gap of [0, 1, 15, 30, 45]) {
      const net = new Net();
      const [a, b, c] = [net.add("a"), net.add("b"), net.add("c")];
      await settle();
      const pa = a.turns.claim(CHAT);
      await settle(gap);
      const pb = b.turns.claim(CHAT);
      const pc = c.turns.claim(CHAT);
      await settle(ANSWER_MS + 200);
      const won = [await pa, await pb, await pc].filter((r) => r.ok).length;
      expect(won, `${gap} ms apart`).toBe(1);
    }
  });

  it("keeps the turn for a message sent while its own reply runs or goes up", async () => {
    const net = new Net();
    const [a, b] = [net.add("a"), net.add("b")];
    await settle();
    await claim(a.turns);
    a.turns.running([CHAT]);
    expect(await a.turns.claim(CHAT)).toEqual({ ok: true });
    a.canSave = false;
    a.turns.running([]);
    await settle();
    expect(b.turns.state(CHAT, true)).toMatchObject({ saving: true });
    expect(await a.turns.claim(CHAT)).toEqual({ ok: true });
    a.turns.running([CHAT]);
    await settle(60_000);
    expect(b.turns.state(CHAT, true)).toEqual({ state: "theirs", device: "a", saving: false });
  });

  it("gives the chat back in the end when GitHub can't be reached", async () => {
    const net = new Net();
    const [a, b] = [net.add("a"), net.add("b")];
    await settle();
    a.canSave = false;
    a.turns.running([CHAT]);
    a.turns.running([]);
    await settle(60_000);
    expect(a.saves.length).toBe(3);
    expect(b.turns.state(CHAT, true)).toBeNull();
    expect(b.moved.some(([, saved]) => saved)).toBe(false);
  });

  it("says nobody can tell when the other PC vanishes mid-reply, for two minutes", async () => {
    const net = new Net();
    const [a, b] = [net.add("a"), net.add("b")];
    await settle();
    a.turns.running([CHAT]);
    await settle();
    net.setOpen("a", false);
    expect(b.turns.state(CHAT, true)).toEqual({ state: "unknown" });
    expect(await claim(b.turns, OTHER)).toEqual({ ok: true });
    await settle(LOST_MS + 6_000);
    expect(b.turns.state(CHAT, true)).toBeNull();
  });

  it("picks up again when it comes back still replying", async () => {
    const net = new Net();
    const [a, b] = [net.add("a"), net.add("b")];
    await settle();
    a.turns.running([CHAT]);
    await settle();
    net.setOpen("a", false);
    await settle(10_000);
    net.setOpen("a", true);
    await settle();
    expect(b.turns.state(CHAT, true)).toMatchObject({ state: "theirs", device: "a" });
  });

  it("lets you send with no link, and says so only in shared chats and after a while", async () => {
    const net = new Net();
    const a = net.add("a");
    net.setOpen("a", false);
    expect(a.turns.state(CHAT, true)).toBeNull();
    await settle(LINK_GRACE_MS + 1000);
    expect(a.turns.state(CHAT, true)).toEqual({ state: "unknown" });
    expect(a.turns.state(CHAT, false)).toBeNull();
    expect(await a.turns.claim(CHAT)).toEqual({ ok: true });
    // The window hears of it when it happens, once, and again when the link is back.
    await settle(LINK_GRACE_MS);
    expect(a.changed).toEqual(["any"]);
    net.setOpen("a", true);
    expect(a.changed).toEqual(["any", "any"]);
  });

  it("doesn't wait for a PC whose app is too old to answer", async () => {
    const net = new Net();
    const a = net.add("a");
    net.add("b", { old: true });
    await settle();
    let done = false;
    void a.turns.claim(CHAT).then(() => (done = true));
    await settle(1);
    expect(done).toBe(true);
  });

  it("ignores nonsense, and an older message that arrives late", async () => {
    const net = new Net();
    const b = net.add("b");
    b.turns.received("a", { k: "turns", v: 1, n: 5, turns: [{ chat: CHAT, at: 1, phase: "replying" }] });
    b.turns.received("a", { k: "turns", v: 1, n: 4, turns: [] });
    b.turns.received("a", { k: "turns", v: 1, n: 9 });
    b.turns.received("a", null);
    net.pcs.set("a", { ...b, open: true, old: true });
    b.turns.link();
    expect(b.turns.state(CHAT, true)).toMatchObject({ state: "theirs" });
    b.turns.received("a", { k: "turns", v: 1, n: 6, turns: [{ chat: "../x", at: 1, phase: "replying" }, { chat: OTHER, at: "x", phase: "replying" }] });
    expect(b.turns.state(CHAT, true)).toBeNull();
  });

  it("gives the chat back at once when its reply can never go up", async () => {
    const net = new Net();
    const [a, b] = [net.add("a"), net.add("b")];
    await settle();
    a.saved = "never";
    a.turns.running([CHAT]);
    a.turns.running([]);
    await settle();
    expect(a.saves).toEqual([CHAT]);
    expect(b.turns.state(CHAT, true)).toBeNull();
  });

  it("holds the others off for a long upload only so long, and tells them when it arrives", async () => {
    const net = new Net();
    const [a, b] = [net.add("a"), net.add("b")];
    await settle();
    a.saveTakes = SAVE_MS * 2;
    a.turns.running([CHAT]);
    a.turns.running([]);
    await settle(SAVE_MS - 1000);
    expect(b.turns.state(CHAT, true)).toMatchObject({ saving: true });
    await settle(2000);
    expect(b.turns.state(CHAT, true)).toBeNull();
    expect(b.moved.some(([, saved]) => saved)).toBe(false);
    await settle(SAVE_MS);
    expect(b.moved.at(-1)).toEqual([CHAT, true]);
  });

  it("gives two quick messages in a chat the same answer", async () => {
    const net = new Net();
    const [a, b] = [net.add("a"), net.add("b")];
    await settle();
    const pb = b.turns.claim(CHAT);
    await settle(1);
    const both = [a.turns.claim(CHAT), a.turns.claim(CHAT)];
    await settle(ANSWER_MS + 50);
    expect((await pb).ok).toBe(true);
    expect((await Promise.all(both)).map((r) => r.ok)).toEqual([false, false]);
  });

  it("hears a PC whose clock was put back and that starts again", async () => {
    const net = new Net();
    const b = net.add("b");
    b.turns.received("a", { k: "turns", v: 1, n: 5_000, turns: [] });
    net.pcs.set("a", { ...b, open: true, old: true });
    b.turns.link();
    b.turns.received("a", { k: "turns", v: 1, n: 100, turns: [], ask: "hello" });
    b.turns.received("a", { k: "turns", v: 1, n: 101, turns: [{ chat: CHAT, at: 1, phase: "replying" }] });
    expect(b.turns.state(CHAT, true)).toMatchObject({ state: "theirs" });
  });

  it("frees the chat when the message didn't go after all", async () => {
    const net = new Net();
    const [a, b] = [net.add("a"), net.add("b")];
    await settle();
    await claim(a.turns);
    await settle();
    expect(b.turns.state(CHAT, true)).not.toBeNull();
    a.turns.drop(CHAT);
    await settle();
    expect(b.turns.state(CHAT, true)).toBeNull();
    expect(a.saves).toEqual([]);
  });
});
