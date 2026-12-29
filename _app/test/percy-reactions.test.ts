// Reactions in his chat (reactions.ts, core.ts, tools.ts): yours on a bubble of his, his on what you
// wrote; one each, changed or taken off; the same on every PC; part of what he is told, and nobody's word.
import { describe, expect, it } from "vitest";
import { cleanReaction, reactedText, REACTIONS } from "../src/percy/reactions.ts";
import type { LogEntry } from "../src/percy/types.ts";
import { MIN, Pc, plays, World, youAsked } from "./percy-fakes.ts";

type Got = { text: string; isError?: boolean }[];
const world = (name?: string, w = new World()) => {
  const pc = new Pc(w, name).start();
  const does = async (words: string, calls: [string, Record<string, unknown>][], answer = "Done.") => {
    const got: Got = [];
    pc.think = plays(calls, answer, got);
    w.now += MIN;
    await pc.core.write(words);
    return got;
  };
  const his = () => pc.messages.findLast((m) => m.kind === "answer")!;
  const yours = () => pc.messages.findLast((m) => m.kind === "you")!;
  const on = (id: string) => (pc.core.state().reactions![id] ?? []).map((r) => `${r.by} ${r.n} ${r.emoji}`);
  return { w, pc, does, his, yours, on };
};
const see = (...pcs: Pc[]) => pcs.forEach((p) => p.core.store.see([...p.w.files.values()]));

describe("yours, on what he wrote", () => {
  it("goes on one bubble, is changed, and is taken off", async () => {
    const { pc, does, his, on } = world();
    await does("How did it go?", [], "The first is done.\n\nThe second is, too.");
    const id = his().id;
    expect(pc.core.react("you", id, 1, "👍")).toBe(true);
    expect(on(id)).toEqual(["you 1 👍"]);
    expect(pc.core.react("you", id, 1, "❤️")).toBe(true);
    expect(on(id)).toEqual(["you 1 ❤️"]);
    pc.core.react("you", id, 0, "🎉");
    expect(on(id).sort()).toEqual(["you 0 🎉", "you 1 ❤️"]);
    pc.core.react("you", id, 1, null);
    expect(on(id)).toEqual(["you 0 🎉"]);
  });
  it("only ours, and only where there is a bubble of his", async () => {
    const { pc, does, his, yours, on } = world();
    await does("Hello", [], "Hey.");
    for (const [id, n, emoji] of [[his().id, 1, "👍"], [his().id, -1, "👍"], [his().id, 0.5, "👍"], [his().id, "0", "👍"], [his().id, 0, "🦆"], [his().id, 0, "<b>"], [his().id, 0, undefined], [yours().id, 0, "👍"], ["nobody", 0, "👍"]] as [string, unknown, unknown][]) expect(pc.core.react("you", id, n, emoji), `${id} ${n} ${emoji}`).toBe(false);
    expect(on(his().id)).toEqual([]);
    expect(pc.core.react("him", his().id, 0, "👍")).toBe(false);
  });
  it("wakes nobody, and he sees it the next time he thinks", async () => {
    const { pc, does, his } = world();
    await does("How did it go?", [], "The first is done.\n\nThe second is, too.");
    const [thoughts, minds] = [pc.thoughts.length, pc.minds.length];
    pc.core.react("you", his().id, 1, "🎉");
    await pc.pass(30 * MIN);
    expect([pc.thoughts.length, pc.minds.length]).toEqual([thoughts, minds]);
    await does("And now?", []);
    expect(pc.thoughts.at(-1)!.prompt).toMatch(/The second is, too\. \(they reacted 🎉 to paragraph 2 of it, [^)]+\)/);
    pc.see("A letter has come.");
    await pc.pass(MIN, false);
    expect(pc.minds.at(-1)!.prompt).toContain("they reacted 🎉 to paragraph 2 of it");
    const got = await does("What did I like?", [["read_our_chat", { find: "the second is" }]]);
    expect(got[0].text).toContain("they reacted 🎉");
  });
  it("is no go-ahead: the check never hears of it, and a card waits on", async () => {
    const { w, pc, does, his } = world();
    pc.core.setBounds({ level: "acts" });
    w.chat(1, { title: "Poster" });
    await does("What about the poster?", [], "Shall I throw the poster's chat away and start again?");
    pc.core.react("you", his().id, 0, "👍");
    pc.check = youAsked();
    await does("Hm.", [["start_chat", { name: "Poster", task: "Make the poster again.", project: "Site" }]]);
    expect(pc.checks.length).toBeGreaterThan(0);
    for (const c of pc.checks) expect(`${c.system}\n${c.prompt}`).not.toMatch(/reacted|👍/);
    expect(pc.checks.at(-1)!.prompt).toContain("start again?");
  });
});

describe("his, on what you wrote", () => {
  it("instead of an answer: nothing is written, and nothing is left open", async () => {
    const { pc, does, yours, on } = world();
    const got = await does("thanks!", [["react", { emoji: "❤️", says_it_all: true }]], "You're welcome!");
    expect(got[0].isError).toBeFalsy();
    expect(on(yours().id)).toEqual(["him 0 ❤️"]);
    expect(pc.messages.map((m) => m.kind)).toEqual(["you"]);
    expect(yours()).toMatchObject({ failed: false, waits: null });
    expect(pc.core.state().busy).toBeNull();
    expect(pc.thoughts).toHaveLength(1);
    await does("One more thing", []);
    expect(pc.thoughts.at(-1)!.prompt).toMatch(/thanks! \(you reacted ❤️ to it, /);
  });
  it("beside an answer, and on something you wrote before", async () => {
    const { does, his, on, pc, yours } = world();
    await does("We won the cup", [], "What a day!");
    const cup = yours().id;
    await does("And now to work", [["react", { emoji: "🎉", says_it_all: false, on: "the cup" }], ["react", { emoji: "👍", says_it_all: false }]], "To work.");
    expect(on(cup)).toEqual(["him 0 🎉"]);
    expect(on(yours().id)).toEqual(["him 0 👍"]);
    expect(his().text).toBe("To work.");
    const got = await does("Hm", [["react", { emoji: "none", says_it_all: true, on: "the cup" }], ["react", { emoji: "🦆", says_it_all: true }], ["react", { emoji: "👍", says_it_all: true, on: "zebra" }]], "Off it is.");
    expect(got.map((g) => !!g.isError)).toEqual([false, true, true]);
    expect(on(cup)).toEqual([]);
    expect(his().text).toBe("Off it is.");
    expect(pc.core.store.all<LogEntry>("log")).toEqual([]);
  });
  it("a picture he couldn't be shown is still said, whatever he puts on it", async () => {
    const { pc } = world();
    pc.think = plays([["react", { emoji: "👀", says_it_all: true }]], "I can't see it.");
    pc.w.now += MIN;
    const write = pc.core.write("Look", [{ kind: "image", name: "a.png", mediaType: "image/png", data: "AAAA" } as never]);
    pc.pictures.clear();
    await write;
    expect(pc.messages.map((m) => m.kind)).toEqual(["you", "answer", "status"]);
  });
  it("he has the tool only where there is a message to put it on", async () => {
    const { pc, does } = world();
    await does("Hello", []);
    expect(pc.thoughts.at(-1)!.tools!.list.map((t) => t.name)).toContain("react");
    pc.see("A letter has come.");
    await pc.pass(MIN, false);
    expect(pc.minds.at(-1)!.tools?.list.map((t) => t.name) ?? []).not.toContain("react");
  });
});

describe("on every PC", () => {
  it("the last change wins, and neither loses the other's", async () => {
    const a = world("Home PC");
    await a.does("How did it go?", [["react", { emoji: "👀", says_it_all: false }]], "One.\n\nTwo.");
    const b = world("Laptop", a.w);
    see(a.pc, b.pc);
    const id = a.his().id;
    expect(b.on(a.yours().id)).toEqual(["him 0 👀"]);
    a.pc.core.react("you", id, 0, "👍");
    b.pc.core.react("you", id, 1, "🎉");
    a.w.now += 1000;
    see(a.pc, b.pc);
    expect(a.on(id).sort()).toEqual(["you 0 👍", "you 1 🎉"]);
    expect(b.on(id).sort()).toEqual(a.on(id).sort());
    b.pc.core.react("you", id, 0, null);
    see(a.pc, b.pc);
    expect(a.on(id)).toEqual(["you 1 🎉"]);
    // It is a record of its own: the message is as it was.
    expect(JSON.stringify(a.pc.core.store.get(`msg:${id}`))).not.toMatch(/👍|🎉/);
  });
  it("what another version put there that isn't known here is left out", () => {
    const r = { id: "m", n: 0, by: "you", emoji: "👍", at: 1 };
    expect(cleanReaction(r)).toEqual(r);
    for (const x of [null, 1, { ...r, emoji: "🦆" }, { ...r, by: "them" }, { ...r, n: -1 }, { ...r, n: "0" }, { ...r, at: null }, { ...r, id: 3 }]) expect(cleanReaction(x)).toBeNull();
    expect(new Set(REACTIONS.map((x) => x.emoji)).size).toBe(6);
  });
  it("is told in the order of the bubbles", () => {
    const m = { kind: "answer" as const, text: "One.\n\nTwo." };
    expect(reactedText(m, [{ id: "m", n: 1, by: "you", emoji: "👍", at: 2 }, { id: "m", n: 0, by: "you", emoji: "👎", at: 1 }], (t) => `at ${t}`)).toBe(" (they reacted 👎 to paragraph 1 of it, at 1) (they reacted 👍 to paragraph 2 of it, at 2)");
    expect(reactedText({ kind: "you", text: "Hey" }, [{ id: "m", n: 0, by: "him", emoji: "👍", at: 1 }], () => "now")).toBe(" (you reacted 👍 to it, now)");
  });
});
