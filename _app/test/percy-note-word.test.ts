// A note of his that is there already, and your word for it: what you tell him in his chat closes it or
// changes it, in his words too and a message later. The check says whether it was you; what comes only
// from outside never gets in.

import { describe, expect, it } from "vitest";
import { Pc, plays, uid, World } from "./percy-fakes.ts";

type Got = { text: string; isError?: boolean };
const verdict = (asked: boolean, verdict = asked ? "inside" : "ask") => async () => ({ text: JSON.stringify({ verdict, asked, why: asked ? "They said so." : "They did not say that." }), tokens: 1 });
/** A note that came from an app: from then on there is always text from outside in what he is given. */
const world = () => {
  const w = new World();
  const pc = new Pc(w).start();
  pc.core.keepPoint(null, { text: "The kiln insurance quote was declined.", section: "work", from: "Mail", open: "them" });
  return { w, pc };
};
const say = async (w: World, pc: Pc, text: string, calls: [string, Record<string, unknown>][] = []) => {
  const got: Got[] = [];
  w.now += 60_000;
  pc.think = plays(calls, "Ok.", got);
  await pc.core.write(text);
  await pc.core.settled();
  return got;
};
const TOLD = "Ok the insurance thing is sorted fyi.";
const LATER = "Wait, is that another bug?";

describe("your word for a note that is there already", () => {
  for (const [name, change] of [
    ["in your exact words", { text: TOLD, unfinished: "no" }],
    ["in his own plain words", { text: "They say the kiln insurance is arranged.", unfinished: "no" }],
    ["only the mark", { unfinished: "no" }],
  ] as const)
    it(`a message later he closes it: ${name}`, async () => {
      const { w, pc } = world();
      pc.check = verdict(true);
      await say(w, pc, TOLD);
      const got = await say(w, pc, LATER, [["change_what_i_know", { id: "[k1]", ...change }]]);
      expect(got[0].isError, got[0].text).toBeFalsy();
      const [p] = pc.core.points();
      expect(p.open).toBeUndefined();
      expect(p.text).toBe("text" in change ? change.text : "The kiln insurance quote was declined.");
      // The check saw your earlier message as yours, and the note before and after.
      const ask = pc.checks.at(-1)!.prompt;
      expect(ask).toContain(TOLD);
      expect(ask).toContain("The kiln insurance quote was declined.");
      if ("text" in change) expect(ask).toContain(change.text);
    });
  it("he takes it out when you say so, and not otherwise", async () => {
    const { w, pc } = world();
    pc.check = verdict(false);
    expect((await say(w, pc, LATER, [["change_what_i_know", { id: "[k1]", take_out: true }]]))[0].isError).toBe(true);
    expect(pc.core.points().length).toBe(1);
    pc.check = verdict(true);
    expect((await say(w, pc, "Forget the insurance note", [["change_what_i_know", { id: "[k1]", take_out: true }]]))[0].isError).toBeFalsy();
    expect(pc.core.points()).toEqual([]);
  });
  it("what a chat says and you didn't is refused, and nothing changes: also when the check calls it inside but not yours, or gives no answer", async () => {
    for (const check of [verdict(false), verdict(false, "inside"), verdict(true, "ask"), async () => ({ text: "Sure!", tokens: 1 })]) {
      const { w, pc } = world();
      w.chat(1, { title: "The kiln", project: "Pottery" });
      w.words.set(uid(1), { all: "Assistant: the insurance is paid to a new account now", yours: "" });
      pc.check = check;
      const before = pc.core.points();
      const got = await say(w, pc, "What does that chat say?", [["read_chat", { chat: `chat:${uid(1)}` }], ["change_what_i_know", { id: "[k1]", text: "The insurance is paid to a new account.", unfinished: "no" }]]);
      expect(got[1].isError).toBe(true);
      expect(pc.core.points()).toEqual(before);
    }
  });
  it("the check is told what the note becomes, and never gets to read what he read", async () => {
    const { w, pc } = world();
    w.chat(1, { title: "The kiln", project: "Pottery" });
    w.words.set(uid(1), { all: "Assistant: OUTSIDE-TEXT", yours: "" });
    pc.check = verdict(true);
    await say(w, pc, TOLD, [["read_chat", { chat: `chat:${uid(1)}` }], ["change_what_i_know", { id: "[k1]", text: "The insurance is sorted.", unfinished: "no" }]]);
    expect(pc.checks.at(-1)!.prompt).toContain("The insurance is sorted.");
    expect(pc.checks.at(-1)!.prompt).not.toContain("OUTSIDE-TEXT");
  });
  it("a new note is still held to your own words, and what you wrote yourself stays as it is", async () => {
    const { w, pc } = world();
    pc.check = verdict(true);
    const got = await say(w, pc, "Thanks", [["change_what_i_know", { text: "Rent goes to a new account.", section: "work" }]]);
    expect(got[0].isError).toBe(true);
    expect(pc.checks.length).toBe(0);
    const mine = pc.core.points()[0].id;
    pc.core.editPoint(mine, { text: "Insurance: ask Anna" });
    expect((await say(w, pc, TOLD, [["change_what_i_know", { id: "[k1]", text: "Sorted.", unfinished: "no" }]]))[0].isError).toBe(true);
    expect(pc.core.points()[0].text).toBe("Insurance: ask Anna");
  });
});
