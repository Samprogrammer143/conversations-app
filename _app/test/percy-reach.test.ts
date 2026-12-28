// Reaching you when you are away (your phone, by Telegram), and a PC that stays awake for him.
// Whether something is worth your phone is his to say; here is only that what he says is what
// happens, and that he is told how things are.

import { describe, expect, it } from "vitest";
import { mindIn } from "../src/percy/mind.ts";
import { reachWords } from "../src/percy/telegram.ts";
import { decides, HOUR, MIN, Pc, World } from "./percy-fakes.ts";

const world = () => {
  const w = new World();
  return { w, pc: new Pc(w).start() };
};
const facts = (pc: Pc) => pc.core.store.all<{ text: string; quiet?: boolean }>("obs");

describe("his words on your phone", () => {
  it("only when he says so, with the chats' names, and the message shows it", async () => {
    const { w, pc } = world();
    const id = w.chat(1, { title: "Tea" });
    pc.phone = true;
    pc.see("One.");
    pc.mind = async (a) => decides(a.prompt, "said", { say: `Look at chat:${id}. It is **ready**.`, phone: true });
    await pc.pass(5 * MIN);
    expect(pc.phoned).toEqual(["Look at “Tea”. It is ready."]);
    expect(pc.said[0]).toMatchObject({ phone: "sent" });
    pc.see("Two.");
    pc.mind = async (a) => decides(a.prompt, "said", { say: "Two.", ring: true });
    await pc.pass(5 * MIN);
    expect(pc.phoned.length).toBe(1);
    expect(pc.said[1].phone).toBeUndefined();
  });
  it("nothing goes when there is no way there, or while you have asked for quiet", async () => {
    const { w, pc } = world();
    pc.see("One.");
    pc.mind = async (a) => decides(a.prompt, "said", { say: "One.", phone: true });
    await pc.pass(5 * MIN);
    expect([pc.phoned, pc.said[0].phone]).toEqual([[], undefined]);
    pc.phone = true;
    pc.snoozed = w.now + HOUR;
    pc.see("Two.");
    pc.mind = async (a) => decides(a.prompt, "said", { say: "Two.", phone: true });
    await pc.pass(5 * MIN);
    expect([pc.phoned, pc.said[1].phone]).toEqual([[], undefined]);
  });
  it("when it didn't get there, the message shows it and he hears of it", async () => {
    const { pc } = world();
    pc.phone = true;
    pc.phoneFails = "Telegram couldn't be reached.";
    pc.see("One.");
    pc.mind = async (a) => decides(a.prompt, "said", { say: "One.", phone: true });
    await pc.pass(2 * MIN);
    expect(pc.said[0]).toMatchObject({ phone: "failed" });
    expect(facts(pc).some((f) => f.text.includes("didn't get to their phone: Telegram couldn't be reached."))).toBe(true);
  });
  it("his answer: the phone only with words", () => {
    expect(mindIn(JSON.stringify({ say: "Tea.", phone: true }), [])!.phone).toBe(true);
    expect(mindIn(JSON.stringify({ say: null, phone: true }), [])!.phone).toBe(false);
    expect(mindIn(JSON.stringify({ say: "Tea." }), [])!.phone).toBe(false);
  });
});

describe("what he is told about it", () => {
  it("whether he can reach your phone, and whether this PC stays awake", async () => {
    const { pc } = world();
    pc.see("One.");
    await pc.pass(5 * MIN);
    expect(pc.minds.at(-1)!.prompt).toContain(reachWords({ phone: false, awake: false, battery: false }));
    pc.phone = true;
    pc.core.setAwake(true);
    expect(pc.core.state()).toMatchObject({ awake: true, phone: { step: "on" } });
    pc.see("Two.");
    await pc.pass(5 * MIN);
    expect(pc.minds.at(-1)!.prompt).toContain(reachWords({ phone: true, awake: true, battery: false }));
    pc.battery = true;
    pc.see("Three.");
    await pc.pass(5 * MIN);
    expect(pc.minds.at(-1)!.prompt).toContain("it runs on its battery now");
    pc.core.setAwake(false);
    expect(pc.core.state().awake).toBe(false);
  });
  it("that he saw nothing while the PC slept; a short pause is nothing", async () => {
    const { w, pc } = world();
    await pc.pass(3 * MIN);
    w.now += 5 * MIN;
    await pc.pass(MIN);
    expect(facts(pc).some((f) => f.text.includes("asleep or off"))).toBe(false);
    const before = pc.minds.length;
    w.now += 6 * HOUR;
    await pc.pass(MIN);
    expect(pc.minds.length).toBe(before + 1);
    // (They are back as well, so he looks, and that is where he reads it.)
    expect(pc.minds.at(-1)!.prompt).toContain("(6 hours) this PC was asleep or off, or Pigeon was closed: you saw nothing and did nothing in that time.");
  });
  it("and after Pigeon was closed for a while", async () => {
    const { w, pc } = world();
    await pc.pass(6 * MIN);
    w.now += 3 * HOUR;
    pc.start();
    expect(facts(pc).some((f) => f.text.includes("asleep or off") && f.text.includes("Pigeon was closed"))).toBe(true);
  });
});
