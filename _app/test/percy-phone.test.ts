// On the phone with him (core.ts): he is the one he is in the chat, with the same memory and hands;
// what was said is part of your chat from then on, and what you say there is your word.
import { describe, expect, it } from "vitest";
import { ON_THE_PHONE, type Call, type Said } from "../src/percy/calls.ts";
import type { LiveCall } from "../src/main/percy/calls.ts";
import { toTools } from "../src/percy/apps.ts";
import type { Message } from "../src/percy/types.ts";
import { MIN, Pc, plays, uid, World } from "./percy-fakes.ts";

const ID = uid(7000);
function world() {
  const w = new World();
  const pc = new Pc(w).start();
  pc.core.setBounds({ level: "acts" });
  const call: LiveCall = { id: ID, startedAt: w.now, lines: [], thoughts: [], gone: false };
  const kept = (on: boolean): Call => ({ startedAt: call.startedAt, seconds: Math.round((w.now - call.startedAt) / 1000), ...(on ? { on } : {}), lines: call.lines.map((l) => ({ ...l })) });
  pc.core.keepCall(ID, kept(true));
  const say = (who: Said["who"], text: string) => {
    w.now += 4000;
    call.lines.push({ who, text, start: w.now - call.startedAt - 3000, end: w.now - call.startedAt });
  };
  const ask = (text: string) => (say("you", text), pc.core.heardYou(text, call));
  const hangUp = () => ((call.gone = true), pc.core.keepCall(ID, kept(false)));
  return { w, pc, call, say, ask, hangUp };
}
const msgs = (pc: Pc) => pc.core.store.all<Message>("msg").sort((a, b) => a.at - b.at);

describe("on the phone", () => {
  it("he is told that you are talking, and has the call and your chat before him", async () => {
    const { w, pc, say, ask, call } = world();
    say("percy", "Hey, what's up?");
    pc.think = async () => ({ text: `It is in chat:${w.chat(3, { title: "Poster" })}.`, tokens: 100 });
    expect(await ask("Where is the poster?")).toBe("It is in the “Poster” chat.");
    const a = pc.thoughts.at(-1)!;
    expect(a.system).toContain(ON_THE_PHONE);
    expect(a.prompt).toContain("The call so far, word for word:\nYou: Hey, what's up?\nUser: Where is the poster?");
    expect(a.prompt).toMatch(/The user now says:\nWhere is the poster\?$/);
    // Nothing of it is a message: it is said.
    expect(msgs(pc).map((m) => m.kind)).toEqual(["call"]);
    call.thoughts.push("It is in the Poster chat.");
    await ask("Thanks.");
    expect(pc.thoughts.at(-1)!.prompt).toContain("What you worked out during this call");
  });

  it("afterwards it is part of your chat: what was said, when, and that it was on the phone", async () => {
    const { w, pc, say, ask, hangUp } = world();
    await ask("The hall is called Aurora.");
    say("percy", "Got it, Aurora.");
    hangUp();
    w.now += 5 * MIN;
    await pc.core.write("What is the hall called?");
    const p = pc.thoughts.at(-1)!;
    expect(p.prompt).toMatch(/User, [^\n]*, on the phone: The hall is called Aurora\./);
    expect(p.prompt).toMatch(/You, [^\n]*, on the phone: /);
    expect(p.system).not.toContain(ON_THE_PHONE);
  });

  it("what you ask for there he does, with your spoken words before the check", async () => {
    const { w, pc, ask } = world();
    const id = w.chat(3);
    pc.put(id, { state: "idle" });
    pc.apps = [{ view: { name: "Kiln", from: "server", state: "on" }, tools: toTools([{ name: "set_kiln", description: "Sets the kiln" }]) }];
    pc.check = async () => ({ text: '{"verdict": "inside", "asked": true, "why": "They said so."}', tokens: 50 });
    pc.think = plays([["message_chat", { chat: id, text: "Make the title bigger." }], ["change_app", { app: "Kiln", tool: "set_kiln", input: { to: 100 }, what: "Turn it down", why: "You asked." }]], "Told it.");
    expect(await ask("Tell chat three to make the title bigger, and turn the kiln down to 100.")).toBe("Told it.");
    expect(w.sent.map((s) => s.text)).toEqual(["Make the title bigger."]);
    expect(pc.appCalls.map((c) => c.tool)).toEqual(["set_kiln"]);
    expect(pc.checks.length).toBeGreaterThan(0);
    for (const c of pc.checks) expect(c.prompt).toContain("turn the kiln down to 100.");
  });

  it("said while his yes was being looked at: it is looked at again, with what you said last", async () => {
    const { pc, say, ask } = world();
    pc.apps = [{ view: { name: "Kiln", from: "server", state: "on" }, tools: toTools([{ name: "set_kiln", description: "Sets the kiln" }]) }];
    pc.check = async () => {
      if (pc.checks.length === 1) say("you", "No wait, leave it.");
      return { text: '{"verdict": "inside", "asked": true, "why": "They said so."}', tokens: 50 };
    };
    pc.think = plays([["change_app", { app: "Kiln", tool: "set_kiln", input: { to: 100 }, what: "Turn it down", why: "You asked." }]], "Done.");
    await ask("Turn the kiln down to 100.");
    expect(pc.checks.length).toBe(2);
    expect(pc.checks[1].prompt).toContain("No wait, leave it.");
  });

  it("the call you hung up on: what came of it is written, and rings", async () => {
    const { pc, ask, hangUp } = world();
    pc.think = async () => (hangUp(), { text: "All three are booked.", tokens: 100 });
    expect(await ask("Book all three, I have to go.")).toBeNull();
    expect(msgs(pc).map((m) => [m.kind, m.text])).toEqual([["call", ""], ["answer", "All three are booked."]]);
  });

  it("windows hear that it is on, and only that there are words; the month's minutes add up", async () => {
    const { w, pc, say, hangUp } = world();
    say("you", "Hello");
    expect(pc.core.state().messages).toEqual([]);
    hangUp();
    const [m] = pc.core.state().messages;
    expect(m.call).toMatchObject({ seconds: 4, words: true, lines: [] });
    expect(JSON.stringify(pc.core.state())).not.toContain("Hello");
    expect(pc.core.callWords(ID)!.lines[0].text).toBe("Hello");
    expect(pc.core.unreadCount()).toBe(0);
    pc.core.spentOnPhone(100);
    pc.core.spentOnPhone(20.4);
    expect(pc.core.state().calls!.seconds).toBe(120);
    w.now += 32 * 24 * 60 * MIN;
    expect(pc.core.state().calls!.seconds).toBe(0);
  });

  it("a call that was on when Pigeon stopped is over when it starts again; one without a word was none", async () => {
    const { pc, say, hangUp } = world();
    say("you", "Hello");
    hangUp();
    const c = pc.core.callWords(ID)!;
    pc.core.keepCall(ID, { ...c, on: true });
    pc.core.keepCall(uid(7001), { startedAt: 0, seconds: 0, on: true, lines: [] });
    pc.saved = structuredClone(pc.core.store.file());
    pc.start();
    expect(pc.core.callWords(ID)).toMatchObject({ lines: c.lines });
    expect(pc.core.callWords(ID)!.on).toBeUndefined();
    expect(pc.core.callWords(uid(7001))).toBeNull();
  });

  it("he can't think: he says so himself on the call", async () => {
    const { pc, ask } = world();
    pc.think = async () => ({ text: null, tokens: 0, error: { kind: "other", message: "boom" } }) as any;
    expect(await ask("Where is it?")).toMatch(/^I couldn't do that just now/);
    expect(msgs(pc).map((m) => m.kind)).toEqual(["call"]);
  });
});
