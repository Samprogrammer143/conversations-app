// A long job of many small steps that you asked for (tools.ts, core.ts, mind.ts, engines.ts): one step on
// many things is one deed, one by one it goes on for as long as it gets somewhere, and what he does in his
// own time stays as short as it was. And the tabs his clicks open. The apps and pages are made up.
import { afterEach, describe, expect, it, vi } from "vitest";
import { tooLong } from "../src/main/percy/engines.ts";
import { newHands, toolsFor } from "../src/main/percy/tools.ts";
import { toTools } from "../src/percy/apps.ts";
import { AT_ONCE_MS, CALLS_A_DEED, MOST_AT_ONCE, MOST_DEEDS, TALK_CALLS } from "../src/percy/mind.ts";
import { inOneGo, newTurn } from "../src/percy/policy.ts";
import type { Action, Level, LogEntry } from "../src/percy/types.ts";
import { MIN, Pc, plays, says, World, youAsked } from "./percy-fakes.ts";

type Got = { text: string; isError?: boolean }[];
const desk = (level: Level = "small", limit: "look" | null = null) => {
  const pc = new Pc(new World()).start();
  pc.core.setBounds({ level });
  if (limit) pc.core.setBounds({ app: { name: "Shelves", limit } });
  pc.apps = [{ view: { name: "Shelves", from: "server", state: "on" }, tools: toTools([{ name: "list_pots", annotations: { readOnlyHint: true } }, { name: "tick_pot" }, { name: "send_letter" }, { name: "delete_pot" }]) }];
  pc.appSays = "Ok.";
  pc.check = youAsked();
  return pc;
};
const pots = (n: number, from = 1) => Array.from({ length: n }, (_, i) => ({ pot: `p${i + from}` }));
const one = (pot: object): [string, Record<string, unknown>] => ["change_app", { app: "Shelves", tool: "tick_pot", input: pot }];
const many = (inputs: object[], tool = "tick_pot"): [string, Record<string, unknown>] => ["change_app", { app: "Shelves", tool, inputs }];
const asks = async (pc: Pc, calls: [string, Record<string, unknown>][], text = "Tick all the pots for me") => {
  const got: Got = [];
  // (The answers to what you write meanwhile do nothing.)
  pc.think = async (a) => ((pc.think = async () => ({ text: "Fine.", tokens: 1 })), plays(calls, "All done.", got)(a));
  pc.w.now += 1000;
  await pc.core.write(text);
  return got;
};
const acts = (pc: Pc) => pc.core.store.all<Action>("act");

describe("one step on many things", () => {
  it("is one deed: looked at once, whole, and each of them done", async () => {
    // (Also in an app he may only look in: your word is what it takes there.)
    for (const limit of [null, "look"] as const) {
      const pc = desk("small", limit);
      const got = await asks(pc, [many(pots(40)), many(pots(40, 41)), many(pots(13, 81))]);
      expect(got.map((g) => !!g.isError)).toEqual([false, false, false]);
      expect(got[0].text).toContain("40 of 40 done.");
      expect(pc.appCalls.map((c) => c.args)).toEqual(pots(93));
      expect([pc.checks.length, acts(pc).length]).toEqual([3, 3]);
      expect(pc.checks[2].prompt).toContain("It is used 13 times, once with each of these inputs:");
      for (const x of pots(13, 81)) expect(pc.checks[2].prompt).toContain(`"${x.pot}"`);
      expect(pc.checks[0].prompt.includes("The user lets Percy only look in Shelves.")).toBe(limit === "look");
      expect(pc.messages.at(-1)).toMatchObject({ kind: "answer", text: "All done." });
    }
  });
  it("only when you asked for it yourself: inside his boundaries alone isn't enough, and by himself he hasn't got it", async () => {
    const pc = desk("full");
    pc.check = says("inside");
    const [r] = await asks(pc, [many(pots(5))]);
    expect(r).toMatchObject({ isError: true });
    expect(r.text).toContain("only for what they asked for themselves");
    expect(pc.appCalls).toEqual([]);
    const mind = toolsFor(pc.core, newTurn(null), "mind");
    expect(JSON.stringify(mind.list.find((t) => t.name === "change_app"))).not.toContain('"inputs"');
    await mind.call("change_app", { app: "Shelves", tool: "tick_pot", inputs: pots(5), what: "Ticks", why: "Because" });
    expect(pc.appCalls.length).toBeLessThanOrEqual(1);
  });
  it("never for what reaches somebody or can't be put back, at any level, and no more than so many", async () => {
    const pc = desk("full");
    const got = await asks(pc, [many(pots(2), "send_letter"), many(pots(2), "delete_pot"), many(pots(MOST_AT_ONCE + 1)), many([{ pot: "a" }, "b" as unknown as object])]);
    expect(got.every((g) => g.isError)).toBe(true);
    expect([pc.appCalls.length, pc.checks.length]).toEqual([0, 0]);
    expect(["unlabel_thread", "label_message", "update-tasks", "archive_note"].map((n) => inOneGo(n, [{ id: "1" }]))).toEqual([true, true, true, true]);
    expect(["reply", "forward", "add-comments", "execute_sql", "exec", "merge_branch", "deleteEvent", "purge_all"].map((n) => inOneGo(n, [{ id: "1" }]))).toEqual(Array(8).fill(false));
  });
  it("a payment stays out of reach, in a list as well", async () => {
    const pc = desk("full");
    pc.apps[0].tools = toTools([{ name: "pay_invoice" }]);
    const [r] = await asks(pc, [many(pots(2), "pay_invoice")]);
    expect(r.text).toContain("never pays");
    expect(pc.appCalls).toEqual([]);
  });
  it("says which didn't work, and leaves the rest when it keeps going wrong", async () => {
    const pc = desk();
    const call = pc.core.ports.apps.call;
    const bad = new Set(["p2", "p5", "p6", "p7"]);
    pc.core.ports.apps.call = async (a, t, x) => (await call(a, t, x), { text: bad.has(String(x.pot)) ? "No such pot." : "Ok.", isError: bad.has(String(x.pot)) });
    const [r] = await asks(pc, [many(pots(10))]);
    expect(r.text).toContain("3 of 10 done.\nNumber 2 didn't work: No such pot.");
    expect(r.text).toContain("Not begun: number 8 to 10. It kept going wrong.");
    expect(pc.core.store.all<LogEntry>("log").find((l) => l.what.includes("(10 times)"))).toMatchObject({ outcome: "ok", why: "You asked for it. 3 of 10 done." });
  });
  it("stops when you write, and hands back in time for the rest", async () => {
    const pc = desk();
    const call = pc.core.ports.apps.call;
    pc.core.ports.apps.call = async (a, t, x) => {
      if (x.pot === "p4") void pc.core.write("Stop, not those");
      return call(a, t, x);
    };
    const [r] = await asks(pc, [many(pots(10))]);
    expect(pc.appCalls).toHaveLength(4);
    expect(r.text).toContain("Not begun: number 5 to 10. They have just written to you");
    const slow = desk();
    const was = slow.core.ports.apps.call;
    slow.core.ports.apps.call = async (a, t, x) => ((slow.w.now += AT_ONCE_MS / 4), was(a, t, x));
    const [s] = await asks(slow, [many(pots(10))]);
    expect(s.text).toContain("5 of 10 done.");
    expect(s.text).toContain("do the rest now");
  });
});

describe("one by one", () => {
  it("what you asked for is finished, however many steps it takes; before, he had to stop on the way", async () => {
    const pc = desk();
    const looks = Array.from({ length: 30 }, (): [string, Record<string, unknown>] => ["read_app", { app: "Shelves", tool: "list_pots", input: {} }]);
    const got = await asks(pc, [...looks, ...pots(93).map(one)]);
    expect(looks.length + 93).toBeGreaterThan(TALK_CALLS);
    expect(got.filter((g) => g.isError)).toEqual([]);
    expect(pc.appCalls.filter((c) => c.tool === "tick_pot")).toHaveLength(93);
  });
  it("going round in circles ends: looking, the same thing again, and what doesn't work make no room", async () => {
    const look: [string, Record<string, unknown>] = ["read_app", { app: "Shelves", tool: "list_pots", input: {} }];
    const ended = (g: Got) => g.findIndex((x) => x.text === "That is enough: answer now.");
    expect(ended(await asks(desk(), Array(200).fill(look)))).toBe(TALK_CALLS);
    expect(ended(await asks(desk(), Array(200).fill(one({ pot: "p1" }))))).toBe(TALK_CALLS + CALLS_A_DEED);
    const broken = desk();
    broken.appFails = true;
    expect(ended(await asks(broken, pots(200).map(one)))).toBe(TALK_CALLS);
    const own = desk("full");
    own.check = says("inside");
    // (What he does on his own idea while you talk makes none either.)
    expect(ended(await asks(own, pots(200).map(one)))).toBe(TALK_CALLS);
    expect(ended(await asks(desk(), pots(900).map(one)))).toBeLessThan(600);
  });
  it("in his own time he does as little in one go as ever", async () => {
    const pc = desk("full");
    pc.check = says("inside");
    const mind = toolsFor(pc.core, newTurn(null), "mind", undefined, newHands());
    for (const x of pots(12)) await mind.call("change_app", { app: "Shelves", tool: "tick_pot", input: x, what: "Ticks a pot", why: "It is due" });
    expect(pc.appCalls).toHaveLength(MOST_DEEDS);
  });
  it("when you write meanwhile he is told, once", async () => {
    const pc = desk();
    const call = pc.core.ports.apps.call;
    pc.core.ports.apps.call = async (a, t, x) => {
      if (x.pot === "p2") void pc.core.write("How is it going?");
      return call(a, t, x);
    };
    const got = await asks(pc, pots(4).map(one));
    expect(got.slice(0, 4).map((g) => g.text.includes("They have just written to you again."))).toEqual([false, true, false, false]);
  });
});

describe("the time an answer may take", () => {
  afterEach(() => vi.useRealTimers());
  it("ten minutes; from the last thing you asked for that got done; an hour at the very most", () => {
    vi.useFakeTimers();
    const run = (every: number, until: number) => {
      const start = Date.now();
      let moved = 0;
      let ended = 0;
      const off = tooLong(() => (ended = Date.now() - start), () => moved);
      for (let t = 0; t < 90 && !ended; t++) {
        if (every && t % every === 0 && t <= until) moved = Date.now();
        vi.advanceTimersByTime(MIN);
      }
      off();
      return ended / MIN;
    };
    expect([run(0, 0), run(2, 20), run(1, 90)]).toEqual([10, 30, 60]);
    const stop = vi.fn();
    tooLong(stop)();
    vi.advanceTimersByTime(20 * MIN);
    expect(stop).not.toHaveBeenCalled();
  });
});

describe("a tab his click opened", () => {
  const LIST = "https://pottery.example/letters";
  const web = () => {
    const pc = desk();
    pc.page = { url: LIST, title: "Letters", text: "A letter.", refs: { ref_1: { name: "Read more", role: "link", opens: "https://kiln.example/more" }, ref_2: { name: "Map", role: "link", stops: "The page tried to go to https://no.example/, which is blocked." } } };
    return pc;
  };
  const click = (ref: string): [string, Record<string, unknown>] => ["act_on_page", { steps: [{ do: "click", ref }] }];
  it("is the one he is in from then on, he is told so, and he can go back", async () => {
    const pc = web();
    const got = await asks(pc, [click("ref_1"), ["page_text", {}], ["your_tabs", {}], ["your_tabs", { show: 1 }], ["page_text", {}], ["your_tabs", { show: 99 }]], "Click Read more there");
    expect(got[0].text).toContain("It opened in a new tab, which is the one you are in now. It shows “A page”, https://kiln.example/more");
    expect(got[1].text).toContain("What https://kiln.example/more says.");
    expect(got[2].text).toContain(`- 1: "Letters", ${LIST}\n- 2 (you are here): "A page", https://kiln.example/more`);
    expect(got[3].text).toContain("- 1 (you are here)");
    expect(got[4].text).toContain("A letter.");
    expect(got[5]).toMatchObject({ isError: true, text: "That is none of your own tabs." });
  });
  it("a click that the browser stopped isn't told as if it had worked", async () => {
    const [r] = await asks(web(), [click("ref_2")], "Click the map");
    expect(r.text).toContain("The page tried to go to https://no.example/, which is blocked. The tab now shows “Letters”");
  });
});
