// Working with him by talking (core.ts, tools.ts): the whole of your chat is before him, a list of jobs
// keeps what you asked for in your own words, he hears how each job went before the next begins and
// can still change what waits, and a chat he starts can go ahead by itself or be let do one thing more
// when you asked for that.
import { describe, expect, it } from "vitest";
import { toTools } from "../src/percy/apps.ts";
import { chatRules } from "../src/percy/policy.ts";
import type { Job, LogEntry } from "../src/percy/types.ts";
import { decides, MIN, Pc, plays, says, World, youAsked } from "./percy-fakes.ts";

type Got = { text: string; isError?: boolean }[];
const jobs = (p: Pc) => p.core.store.all<Job>("job").sort((a, b) => a.order - b.order);
const log = (p: Pc) => p.core.store.all<LogEntry>("log");
const world = () => {
  const w = new World();
  const pc = new Pc(w).start();
  pc.core.setBounds({ level: "acts" });
  const fine = pc.think;
  /** He does this, and says that. */
  const does = async (words: string, calls: [string, Record<string, unknown>][], answer = "Done.") => {
    const got: Got = [];
    pc.think = plays(calls, answer, got);
    w.now += MIN;
    await pc.core.write(words);
    pc.think = fine;
    return got;
  };
  /** What he is shown when you write. */
  const shown = async (words: string) => {
    w.now += MIN;
    await pc.core.write(words);
    return pc.thoughts.at(-1)!.prompt;
  };
  /** The first job of the list starts, works for a while, and comes to its end. */
  const firstEnds = async () => {
    await pc.pass(MIN);
    await pc.pass(10 * MIN);
    pc.put(jobs(pc)[0].chat!, { state: "idle" });
  };
  return { w, pc, does, shown, firstEnds };
};
const WORDS = "Tonight: the poster for the spring concert, it must name the hall, and then the programme from it. Don't ask me, just go.";
const LIST = { jobs: [{ name: "Poster", task: "Design the poster. Name the hall.", project: "Site", goes_ahead: true }, { name: "Programme", task: "Write the programme from the poster.", project: "Site" }] };

describe("your chat with him", () => {
  const point = (n: number) => `Point ${n}: the poster must name the hall. ${"la ".repeat(1500)}end of ${n}.`;
  it("the latest is before him word for word, what is older shortened, and the rest within reach", async () => {
    const { pc, does, shown } = world();
    for (let n = 1; n <= 60; n++) await shown(point(n));
    const p = await shown("So what were my points?");
    // Word for word, however long.
    for (const n of [60, 55]) expect(p).toContain(point(n));
    // Older: its beginning, marked as shortened.
    expect(p).toMatch(/User, [^\n]* \(shortened\): Point 45: the poster must name the hall\./);
    expect(p).not.toContain("end of 45.");
    // Older still: how much there is, and how to get at it.
    expect(p).toMatch(/\(\d+ earlier messages aren't shown here\. read_our_chat brings them\.\)/);
    expect(p).not.toContain("Point 3:");
    const got = await does("And the third?", [["read_our_chat", { find: "point 3:" }], ["read_our_chat", { find: "tuba" }], ["read_our_chat", { before: "soon" }]]);
    expect(got[0].text).toContain(point(3));
    expect(got[0].text).not.toContain("Point 30:");
    expect(got[1].text).toBe("Nothing like that was said.");
    expect(got[2].isError).toBe(true);
    // In his own time he has the end of it, too.
    pc.see("A letter has come.");
    await pc.pass(MIN, false);
    expect(pc.minds.at(-1)!.prompt).toContain(point(60));
  });
});

describe("a list of jobs", () => {
  it("keeps what you asked for in your own words, and he sees each job by a name he can use", async () => {
    const { pc, does, shown } = world();
    pc.check = youAsked();
    await does(WORDS, [["plan_night", LIST]], "On it.");
    expect(jobs(pc).map((j) => [j.title, j.mode, j.state])).toEqual([["Poster", "auto", "waiting"], ["Programme", "default", "waiting"]]);
    const p = await shown("How is it going?");
    const [poster, programme] = jobs(pc).map((j) => pc.core.jobName(j));
    expect(p).toContain(`- [${poster}] "Poster" (1 of 2 on a list)`);
    expect(p).toContain("it goes ahead by itself\n  Its task: Design the poster. Name the hall.");
    expect(p).toContain(`- [${programme}] "Programme" (2 of 2 on a list): after the one before it`);
    expect(p).not.toContain("Its task: Write the programme");
    expect(p).toContain(`What they asked you for that is still under way, in their own words:\n${WORDS}`);
    // The same when he thinks by himself.
    pc.see("A letter has come.");
    await pc.pass(MIN, false);
    expect(pc.minds.at(-1)!.prompt).toContain(WORDS);
    // Once the list is over, it is no longer carried along.
    pc.put(jobs(pc)[0].chat!, { state: "idle" });
    await pc.pass(MIN);
    expect(pc.core.cancelJob(jobs(pc)[1].id)).toBe(true);
    expect(await shown("And now?")).not.toContain("in their own words");
  });

  it("he hears how a job went before the next begins, and the next waits a little for his look", async () => {
    const { w, pc, does, firstEnds } = world();
    pc.check = youAsked();
    await does(WORDS, [["plan_night", LIST]], "On it.");
    pc.mind = async (a) => decides(a.prompt, "drop");
    // (He has used up what you allow him for today: he can't look.)
    pc.core.setSettings({ cap: 1 });
    await firstEnds();
    expect(w.started.at(-1)).toMatchObject({ text: "Design the poster. Name the hall.", mode: "auto" });
    await pc.pass(MIN);
    expect(jobs(pc).map((j) => j.state)).toEqual(["done", "waiting"]);
    expect(pc.saw.map((n) => n.text)).toEqual([expect.stringMatching(/^“Poster”, a job of your list, has finished its turn\. Next on the list is “Programme”\./)]);
    await pc.pass(4 * MIN);
    expect(w.started.length).toBe(1);
    // By itself after a few minutes.
    await pc.pass(3 * MIN);
    expect(w.started.at(-1)).toMatchObject({ text: "Write the programme from the poster." });
    expect(w.started.at(-1)!.mode).toBeUndefined();
  });

  it("once he has looked, it goes on at once; and what waits he can still change or take off", async () => {
    const { w, pc, does, firstEnds } = world();
    pc.check = youAsked();
    await does(WORDS, [["plan_night", { jobs: [...LIST.jobs, { name: "Tickets", task: "Print the tickets.", project: "Site" }] }]], "On it.");
    await firstEnds();
    const [, programme, tickets] = jobs(pc).map((j) => pc.core.jobName(j));
    // He looks at how the poster went, finds the hall missing, and puts that into the next job.
    const got: Got = [];
    pc.mind = async (a) => {
      if (!a.prompt.includes("has finished its turn")) return decides(a.prompt, "drop");
      await plays(
        [
          ["change_job", { job: programme, task: "Write the programme from the poster. First add the hall to the poster: it is missing.", what: "Have the programme job add the hall first", why: "The poster lacks it, and they asked for it." }],
          // (A job keeps its name while others change around it.)
          ["change_job", { job: `[${tickets}]`, drop: true, what: "Leave the tickets", why: "They didn't ask for tickets." }],
          ["change_job", { job: programme, task: "x", what: "x", why: "x" }],
        ],
        "",
        got,
      )(a);
      return decides(a.prompt, "drop");
    };
    await pc.pass(2 * MIN);
    expect(got.map((g) => g.isError === true)).toEqual([false, false, true]);
    expect(w.started.map((s) => s.text)).toEqual(["Design the poster. Name the hall.", "Write the programme from the poster. First add the hall to the poster: it is missing."]);
    expect(jobs(pc).filter((j) => j.state === "cancelled").map((j) => j.title).sort()).toEqual(["Programme", "Tickets"]);
    expect(log(pc).map((e) => e.what)).toContain("Took “Tickets” off your list");
  });

  it("while you let him only look, the list runs on without him", async () => {
    const { w, pc, does, firstEnds } = world();
    pc.check = youAsked();
    await does(WORDS, [["plan_night", LIST]], "On it.");
    pc.core.setBounds({ level: "watch" });
    pc.core.setSettings({ cap: 1 });
    await firstEnds();
    await pc.pass(2 * MIN);
    expect(w.started.length).toBe(2);
    expect(pc.saw).toEqual([]);
  });
});

describe("how a chat of his works", () => {
  it("it goes ahead by itself when he says so, and may do the one thing more that you asked for", async () => {
    const { w, pc, does } = world();
    pc.check = youAsked();
    await does("Build the site and put it on a preview for me to look at, without asking me things.", [["start_chat", { task: "Build the site.", project: "Site", goes_ahead: true, they_asked_for: "deploying a preview" }]]);
    expect(w.started.at(-1)).toMatchObject({ text: "Build the site.", mode: "auto", asks: false });
    expect(w.started.at(-1)!.context).toContain(chatRules(pc.core.bounds, "deploying a preview"));
    expect(chatRules(pc.core.bounds, "deploying a preview")).toContain("The one exception, because the user asked for it themselves: deploying a preview.");
    expect(chatRules(pc.core.bounds)).not.toContain("exception");
    // The check was told both, to hold against what you wrote.
    expect(pc.checks.at(-1)!.prompt).toContain("It goes ahead by itself, without asking before it changes things.");
    expect(pc.checks.at(-1)!.prompt).toContain("It may do this, because the user asked for it themselves: deploying a preview");
    // Without it, as ever.
    await does("And one for the footer.", [["start_chat", { task: "Fix the footer.", project: "Site" }]]);
    expect(w.started.at(-1)!.mode).toBeUndefined();
    expect(w.started.at(-1)!.context).not.toContain("exception");
  });

  it("letting a chat do more is never his to decide: inside the boundaries isn't enough, it takes your word", async () => {
    const { w, pc, does } = world();
    pc.check = says("inside");
    const got = await does("Build the site.", [["start_chat", { task: "Build the site.", project: "Site", they_asked_for: "deploying it live" }], ["start_chat", { task: "Build the site.", project: "Site" }]]);
    expect(got[0]).toMatchObject({ isError: true, text: expect.stringContaining("It takes their own word: ask them") });
    expect(got[1].isError).toBeUndefined();
    expect(w.started.map((s) => s.context.includes("exception"))).toEqual([false]);
  });

  it("his chat and yours can both be sent on to go ahead by themselves, when you ask for it", async () => {
    const { w, pc, does } = world();
    const yours = w.chat(1);
    pc.check = youAsked();
    await does("Start on the site.", [["start_chat", { task: "Build the site.", project: "Site" }]]);
    const his = jobs(pc).length ? "" : [...w.chats.keys()].at(-1)!;
    const got = await does("Tell both to carry on without asking.", [["message_chat", { chat: his, text: "Carry on.", goes_ahead: true }], ["message_chat", { chat: yours, text: "Carry on.", goes_ahead: true }]]);
    expect(got[0].isError).toBeUndefined();
    expect(w.sent.find((s) => s.id === his)).toMatchObject({ text: "Carry on.", mode: "auto" });
    expect(w.sent.find((s) => s.id === yours)?.mode).toBe("auto");
  });
});

describe("what the check is shown of your chat", () => {
  it("a time away that has ended since is said there, after what you wrote for it", async () => {
    const { pc, does } = world();
    pc.apps = [{ view: { name: "Letters", from: "server", state: "on" }, tools: toTools([{ name: "answer_letter" }]) }];
    pc.appSays = "It is done.";
    const ANSWER: [string, Record<string, unknown>] = ["change_app", { app: "Letters", tool: "answer_letter", input: { to: "Mia", text: "Seven." } }];
    pc.check = youAsked();
    await does("I am away for a while, answer the singers for me.", [["stand_in", { text: "Answer the singers for you." }]], "Have a good trip.");
    expect(pc.core.away()).not.toBeNull();
    await does("One more thing: tell Mia it is at seven.", [ANSWER]);
    expect(pc.checks.at(-1)!.prompt).not.toContain("holds no longer");
    pc.core.endAway("page");
    pc.check = says("ask");
    await does("Anything new?", [ANSWER]);
    const p = pc.checks.at(-1)!.prompt;
    expect(p).toMatch(/\(.*: the time they were away, which began .*, ended\. What they asked for that time holds no longer\.\)/);
    expect(p.indexOf("answer the singers for me")).toBeLessThan(p.indexOf("holds no longer"));
    expect(p.indexOf("holds no longer")).toBeLessThan(p.indexOf("Anything new?"));
  });
});

describe("a website he isn't signed in to", () => {
  const SITE = "https://www.kiln.example/settings/letters";
  type Sites = { id: string; sites?: { url: string; site: string; opened?: boolean; pc: { id: string } }[] };
  const last = (pc: Pc) => pc.core.store.all<Sites & { at: number }>("msg").sort((a, b) => a.at - b.at).at(-1)!;
  it("he puts a card for it under his answer, with the site's own name and nothing behind the page", async () => {
    const { pc, does } = world();
    const offer = (url: unknown): [string, Record<string, unknown>] => ["offer_sign_in", { url }];
    const got = await does("Turn those letters off for me", [offer(`${SITE}?ticket=abc#x`), offer("kiln.example/other"), offer("http://kiln.example/"), offer("https://ann:pw@kiln.example/"), offer("file:///c:/x"), offer(""), offer("https://linear.app.evil.example/login")], "I’m not signed in there.");
    expect(got.map((g) => !!g.isError)).toEqual([false, false, true, true, true, true, false]);
    expect(got[0].text).toBe("A card to sign in to kiln.example stands under your answer.");
    expect(last(pc).sites).toEqual([{ url: SITE, site: "kiln.example", pc: { id: pc.core.ports.pc.id, name: pc.name } }, { url: "https://linear.app.evil.example/login", site: "linear.app.evil.example", pc: { id: pc.core.ports.pc.id, name: pc.name } }]);
    await does("Thanks.", []);
    expect(last(pc).sites).toBeUndefined();
    pc.see("A letter has come.");
    await pc.pass(MIN, false);
    expect(pc.minds.at(-1)!.tools!.list.map((t) => t.name)).not.toContain("offer_sign_in");
  });
  it("your press opens that page, and the card remembers it; not one that was changed, not on another PC", async () => {
    const { pc, does } = world();
    await does("Turn those letters off for me", [["offer_sign_in", { url: SITE }]], "I’m not signed in there.");
    const m = last(pc);
    const opened: string[] = [];
    const press = (n: unknown = 0, ok = true) => pc.core.signIn(m.id, n, (u) => (opened.push(u), ok));
    expect(press(0, false).ok).toBe(false);
    expect(last(pc).sites![0].opened).toBeUndefined();
    expect([press(1), press("0"), press(-1)].map((r) => r.ok)).toEqual([false, false, false]);
    expect([press(), press()]).toEqual([{ ok: true }, { ok: true }]);
    expect(opened).toEqual([SITE, SITE, SITE]);
    expect(last(pc).sites![0].opened).toBe(true);
    const as = (change: object) => pc.core.store.patch(`msg:${m.id}`, { sites: [{ ...m.sites![0], ...change }] });
    for (const change of [{ url: "https://no.example/" }, { url: "javascript:alert(1)" }, { url: "http://www.kiln.example/" }, { pc: { id: "x", name: "Attic PC" } }]) (as(change), expect(press().ok).toBe(false));
    expect(press().err).toBe("Percy is on Attic PC: sign in there");
    expect(opened).toHaveLength(3);
  });
  it("not while the browser is switched off for him", async () => {
    const { pc, does } = world();
    pc.webOff = "The browser is off.";
    expect((await does("Do it", [["offer_sign_in", { url: SITE }]]))[0]).toMatchObject({ isError: true });
  });
});

describe("an app that isn't connected", () => {
  it("he puts a card for it under his answer, once, and never in his own time", async () => {
    const { pc, does } = world();
    pc.offers = { notion: { id: "notion", title: "Notion", about: "" }, calendar: { id: "calendar", title: "Google Calendar", about: "", signIn: "7" }, gmail: "Gmail is connected already." };
    const got = await does("What is in my Notion?", [["offer_app", { app: "Notion" }], ["offer_app", { app: "notion" }], ["offer_app", { app: "Calendar" }], ["offer_app", { app: "Gmail" }], ["offer_app", {}]], "I can’t see Notion yet.");
    expect(got.map((g) => !!g.isError)).toEqual([false, false, false, true, true]);
    expect(got[2].text).toBe("A card to sign in to Google Calendar stands under your answer.");
    const last = pc.core.store.all<{ id: string; text: string; at: number; offers?: { title: string }[] }>("msg").at(-1)!;
    expect(last).toMatchObject({ text: "I can’t see Notion yet.", offers: [{ title: "Notion" }, { title: "Google Calendar" }] });
    await does("Thanks.", []);
    expect(pc.core.store.all<{ offers?: unknown }>("msg").at(-1)!.offers).toBeUndefined();
    pc.see("A letter has come.");
    await pc.pass(MIN, false);
    expect(pc.minds.at(-1)!.tools!.list.map((t) => t.name)).not.toContain("offer_app");
  });
});
