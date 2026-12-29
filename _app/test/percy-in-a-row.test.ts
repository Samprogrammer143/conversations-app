// Several messages in a row (core.ts): what you write while he answers is read together and answered
// once, by a Percy who sees what he has said meanwhile; a card's yes stays that card's.
import { describe, expect, it } from "vitest";
import type { Action, Message } from "../src/percy/types.ts";
import { type Asked, MIN, Pc, World } from "./percy-fakes.ts";

const world = () => {
  const w = new World();
  const pc = new Pc(w).start();
  const open: ((text: string | null) => void)[] = [];
  const asked: Asked[] = [];
  /** He thinks until he is given his answer. */
  pc.think = (a) => (asked.push(a), new Promise((r) => open.push((text) => r(text === null ? ({ text: null, tokens: 1, error: { kind: "other", message: "No line" } } as never) : { text, tokens: 1 }))));
  const write = (text: string, pictures: unknown[] = []) => ((w.now += 1000), pc.core.write(text, pictures as never));
  const until = async (n: number) => {
    for (let i = 0; i < 200 && open.length < n; i++) await new Promise((r) => setTimeout(r, 1));
    expect(open.length).toBe(n);
  };
  const says = (text: string | null) => ((w.now += 20_000), open.at(-1)!(text));
  const kinds = () => pc.messages.map((m) => m.kind);
  return { w, pc, asked, write, until, says, kinds };
};
const now = (a: Asked) => a.prompt.slice(a.prompt.lastIndexOf("The user now writes"));
const CROSSED = "they hadn't seen it, so nothing in what follows is an answer to it";
const picture = { kind: "image", name: "a.png", mediaType: "image/png", data: "AAAA" };

describe("several messages in a row", () => {
  it("a question and three slips: one answer to the question, one to the rest, and he sees the first", async () => {
    const { asked, write, until, says, kinds } = world();
    const all = [write("What did we bake last month or os")];
    await until(1);
    all.push(write("sp"), write("so"), write("typing is hard today"));
    says("The whole summary.");
    await until(2);
    expect(asked[1].prompt).toMatch(/You, [^\n]*: The whole summary\./);
    expect(asked[1].prompt).toContain(CROSSED);
    expect(now(asked[1])).toBe("The user now writes, in 3 messages one after the other (one answer to all of them):\nsp\n\nso\n\ntyping is hard today");
    // What he answers now isn't in the chat so far as well.
    expect(asked[1].prompt.match(/typing is hard today/g)).toHaveLength(1);
    says("Haha, I got it.");
    await Promise.all(all);
    expect(asked).toHaveLength(2);
    expect(kinds().filter((k) => k === "answer")).toHaveLength(2);
    expect(asked[0].prompt).not.toContain(CROSSED);
  });
  it("one at a time, nothing is said to have crossed", async () => {
    const { asked, write, until, says } = world();
    const a = write("Hello");
    await until(1);
    says("Hey.");
    await a;
    const b = write("How is it going?");
    await until(2);
    expect(asked[1].prompt).not.toContain(CROSSED);
    expect(now(asked[1])).toBe("The user now writes:\nHow is it going?");
    says("Well.");
    await b;
  });
  it("a yes to a card that came meanwhile is the card's, not part of the rest", async () => {
    const { pc, asked, write, until, says } = world();
    const all = [write("Tell me about the site")];
    await until(1);
    all.push(write("and the shop"));
    pc.w.now += 1000;
    const act = pc.core.ask({ kind: "stop", title: "Stop the chat", details: "x", args: {} } as never);
    all.push(write("yes"), write("and the blog"));
    says("The site is fine.");
    await until(2);
    expect(now(asked[1])).toBe("The user now writes:\nand the shop");
    says("So is the shop.");
    await until(3);
    expect(pc.core.store.get<Action>(`act:${act.id}`)!.state).not.toBe("waiting");
    expect(now(asked[2])).toBe("The user now writes:\nand the blog");
    says("And the blog.");
    await Promise.all(all);
  });
  it("a yes that was sent before his question came is shown as sent before it", async () => {
    const { asked, write, until, says } = world();
    const all = [write("Is the draft any good?")];
    await until(1);
    all.push(write("yes"));
    says("Not really. Shall I delete it?");
    await until(2);
    expect(asked[1].prompt).toContain(CROSSED);
    says("Good that you agree.");
    await Promise.all(all);
  });
  it("the pictures of all of them go with it", async () => {
    const { asked, write, until, says } = world();
    const all = [write("Hello")];
    await until(1);
    all.push(write("this one", [picture]), write("and this", [picture]));
    says("Hey.");
    await until(2);
    expect(asked[1].images).toHaveLength(2);
    expect(asked[1].prompt).toContain("they sent 2 pictures, which you are given here");
    says("Nice.");
    await Promise.all(all);
  });
  it("what fails together is tried again together", async () => {
    const { pc, asked, write, until, says, kinds } = world();
    const all = [write("Hello")];
    await until(1);
    all.push(write("one"), write("two"));
    says("Hey.");
    await until(2);
    says(null);
    await Promise.all(all);
    const yours = () => pc.messages.filter((m) => m.kind === "you");
    expect(yours().map((m) => !!m.failed)).toEqual([false, true, true]);
    expect(kinds().filter((k) => k === "status")).toHaveLength(1);
    const again = pc.core.retry(yours()[2].id);
    // (Pressed twice.)
    void pc.core.retry(yours()[1].id);
    await until(3);
    expect(now(asked[2])).toContain("one\n\ntwo");
    says("Both done.");
    await again;
    await pc.core.settled();
    expect(asked).toHaveLength(3);
    expect(yours().every((m) => !m.failed)).toBe(true);
  });
  it("what waited for a plan together is answered together", async () => {
    const { w, pc, asked, until, says } = world();
    for (const text of ["one", "two"]) {
      w.now += 1000;
      pc.core.post({ kind: "you", text, read: true, waits: { until: null, checkAt: w.now } } as Partial<Message> as never);
    }
    await pc.pass(MIN, false);
    await until(1);
    expect(now(asked[0])).toContain("one\n\ntwo");
    says("Here I am.");
    await pc.core.settled();
    expect(pc.messages.filter((m) => m.waits)).toEqual([]);
    expect(asked).toHaveLength(1);
  });
  it("switched off meanwhile, he answers none of them later", async () => {
    const { pc, asked, write, until, says } = world();
    const all = [write("Hello")];
    await until(1);
    all.push(write("one"), write("two"));
    pc.core.setSettings({ on: false } as never);
    says("Hey.");
    await Promise.all(all);
    expect(asked).toHaveLength(1);
  });
});
