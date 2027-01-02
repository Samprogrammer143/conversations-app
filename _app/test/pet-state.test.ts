import { describe, expect, it } from "vitest";
import { HANDOFF_MS, Mind, NO_FACTS, ORDER, POKED_MS, SHOW_ALL, SLEEP_AFTER_MS, SYNC_AFTER_MS, Turns, WORK_HOLD_MS, type ChatFact, type Doing, type Facts, type ShowKey, type StateName } from "../src/pet/state.ts";

const NOON = new Date(2026, 11, 24, 12, 0, 0).getTime();
const chat = (o: Partial<ChatFact> = {}): ChatFact => ({ id: "a", ws: "main", company: "claude", ...o });
const facts = (o: Partial<Facts> = {}): Facts => ({ ...NO_FACTS, ...o });
const look = (f: Facts, now = NOON, show = SHOW_ALL) => new Mind().look(f, show, now);

/** Facts that make each state true on their own. */
const makes: Record<Exclude<StateName, "idle">, Partial<Facts>> = {
  "needs-you": { chats: [chat({ id: "n", needs: { kind: "approval", at: NOON } })] },
  error: { chats: [chat({ id: "e", error: { kind: "other", at: NOON } })] },
  fixing: { percy: [{ ws: "main", letter: null, fixing: { chat: "z", at: NOON }, resume: null }] },
  message: { percy: [{ ws: "main", letter: { id: "m1", count: 1, at: NOON }, fixing: null, resume: null }] },
  handoff: { chats: [chat({ id: "h", moved: { from: "claude", to: "codex", at: NOON } })] },
  limit: { chats: [chat({ id: "l", limit: { until: NOON + 3_600_000 } })] },
  finished: { chats: [chat({ id: "f", finishedAt: NOON })] },
  agents: { chats: [chat({ id: "g1", doing: "write" }), chat({ id: "g2", doing: "read", company: "gemini" })] },
  working: { chats: [chat({ id: "w", doing: "write" })] },
  syncing: { syncingSince: NOON - 60_000 },
  offline: { offline: true },
  update: { update: true },
};
const both = (a: Partial<Facts>, b: Partial<Facts>): Facts => facts({ ...b, ...a, chats: [...(b.chats ?? []), ...(a.chats ?? [])], percy: [...(b.percy ?? []), ...(a.percy ?? [])] });

describe("which state is shown", () => {
  const names = ORDER.filter((s): s is Exclude<StateName, "idle"> => s !== "idle");
  it("each on its own", () => {
    for (const s of names) expect(look(facts(makes[s])).state, s).toBe(s);
    expect(look(facts()).state).toBe("idle");
  });
  it("of every two, the more important one", () => {
    let pairs = 0;
    names.forEach((hi, i) =>
      names.slice(i + 1).forEach((lo) => {
        // No sync goes on while the PC is offline.
        if (hi === "syncing" && lo === "offline") return;
        expect(look(both(makes[hi], makes[lo])).state, `${hi} over ${lo}`).toBe(hi);
        expect(look(both(makes[lo], makes[hi])).state, `${hi} over ${lo}, the other way round`).toBe(hi);
        pairs++;
      }),
    );
    expect(pairs).toBe(65);
  });
  it("all at once: the one that needs you", () => {
    expect(look(names.map((s) => makes[s]).reduce<Facts>((all, f) => both(f, all), facts())).state).toBe("needs-you");
  });
  it("leaves out what you switched off, and shows the next one", () => {
    const f = names.map((s) => makes[s]).reduce<Facts>((all, x) => both(x, all), facts());
    const off = (...keys: ShowKey[]) => look(f, NOON, { ...SHOW_ALL, ...Object.fromEntries(keys.map((k) => [k, false])) }).state;
    expect(off("needs")).toBe("error");
    expect(off("needs", "errors")).toBe("fixing");
    expect(off("needs", "errors", "percy")).toBe("handoff");
    expect(off("needs", "errors", "percy", "limits")).toBe("finished");
    expect(off("needs", "errors", "percy", "limits", "finished")).toBe("agents");
    expect(off("needs", "errors", "percy", "limits", "finished", "work")).toBe("offline");
    expect(off("needs", "errors", "percy", "limits", "finished", "work", "other")).toBe("idle");
  });
});

describe("what the assistant has to show", () => {
  const of = (o: object) => ({ percy: [{ ws: "main", letter: null, fixing: null, resume: null, ...o }] });
  it("a message: how many, never what, and a click opens the oldest", () => {
    const two = { percy: [{ ws: "b", letter: { id: "new", count: 1, at: NOON }, fixing: null, resume: null }, { ws: "a", letter: { id: "old", count: 2, at: NOON - 1 }, fixing: null, resume: null }] };
    const v = look(facts(two));
    expect(v).toMatchObject({ state: "message", pose: "message", line: "Percy has 3 messages", message: { ws: "a", id: "old" }, chats: [] });
    expect(look(facts(makes.message)).line).toBe("Percy has a message");
  });
  it("an errored chat he is fixing is not yours to look at", () => {
    const bad = { chats: [chat({ id: "z", error: { kind: "other", at: NOON } })] };
    expect(look(facts({ ...bad, ...of({ fixing: { chat: "z", at: NOON } }) })).state).toBe("fixing");
    expect(look(facts({ ...bad, ...of({ fixing: { chat: "other", at: NOON } }) })).state).toBe("error");
  });
  it("his clock: when work goes on, or that nobody knows yet", () => {
    const at = new Date(2026, 11, 24, 17, 41).getTime();
    expect(look(facts(of({ resume: { chat: "r", at } })))).toMatchObject({ state: "limit", time: "17:41", line: "Work goes on at 17:41", until: at });
    expect(look(facts(of({ resume: { chat: "r", at: null } })))).toMatchObject({ state: "limit", time: "--:--" });
    expect(look(facts(of({ resume: { chat: "r", at: NOON - 1 } }))).state).toBe("idle");
  });
  it("with the assistant off, nothing changes", () => {
    for (const s of ["error", "handoff", "limit", "working"] as const) expect(look(facts({ ...makes[s], percy: [] }))).toEqual(look(facts(makes[s])));
  });
});

describe("the line and the picture", () => {
  it("says what it is", () => {
    const line = (f: Partial<Facts>) => look(facts(f)).line;
    expect(line(makes["needs-you"])).toBe("Claude needs your approval");
    expect(line({ chats: [chat({ needs: { kind: "question", at: NOON } })] })).toBe("Claude has a question");
    expect(line({ chats: [chat({ company: "gemini", error: { kind: "auth", at: NOON } })] })).toBe("Gemini is signed out");
    expect(line(makes.handoff)).toBe("Claude hit its limit. Codex took over");
    expect(line({ chats: [chat({ limit: { until: new Date(2026, 11, 24, 17, 40).getTime() } })] })).toBe("Claude is back at 17:40");
    expect(line({ chats: [chat({ limit: { until: new Date(2026, 11, 28, 9, 5).getTime() } })] })).toBe("Claude is back on Monday at 09:05");
    expect(line({ chats: [chat({ limit: { until: null } })] })).toBe("Claude hit its limit");
    expect(line({ chats: [chat({ company: "codex", finishedAt: NOON })] })).toBe("Codex finished");
    expect(line(makes.syncing)).toBe("Syncing");
    expect(line(makes.offline)).toBe("Offline");
    expect(line(makes.update)).toBe("An update is ready");
    expect(line({})).toBe("Nothing running");
  });
  it("shows what an agent is doing", () => {
    const of = (doing: Doing, company: ChatFact["company"] = "claude") => {
      const v = look(facts({ chats: [chat({ doing, company })] }));
      return [v.pose, v.line, v.coat];
    };
    expect(of("write")).toEqual(["typing", "Claude is working", "claude"]);
    expect(of("other")).toEqual(["typing", "Claude is working", "claude"]);
    expect(of("read", "gemini")).toEqual(["reading", "Gemini is reading", "gemini"]);
    expect(of("run", "codex")).toEqual(["running", "Codex is running a command", "codex"]);
    expect(of("browse")).toEqual(["browsing", "Claude is using the browser", "claude"]);
  });
  it("names the chat only when it is given a name", () => {
    expect(look(facts({ chats: [chat({ finishedAt: NOON, title: "Fix the header" })] })).line).toBe("Claude finished: Fix the header");
  });
  it("counts working chats and the agents they started", () => {
    const v = look(facts({ chats: [chat({ doing: "other", agents: ["codex", "gemini"] }), chat({ id: "b", company: "codex", agents: ["claude"] })] }));
    expect(v).toMatchObject({ state: "agents", line: "4 agents working", agents: ["claude", "codex", "gemini", "claude"] });
    expect(look(facts({ chats: [chat({ agents: ["codex"] })] }))).toMatchObject({ state: "working", coat: "codex" });
  });
});

describe("high usage", () => {
  const usage = [{ ws: "main", company: "claude" as const, percent: 84 }];
  it("comes on top of what he does, for that company only", () => {
    expect(look(facts({ usage, chats: [chat({ doing: "write" })] }))).toMatchObject({ pose: "typing", tired: true, line: "Claude is working. 84% of its limit used" });
    expect(look(facts({ usage, chats: [chat({ doing: "write", company: "codex" })] })).tired).toBe(false);
    expect(look(facts({ usage }))).toMatchObject({ pose: "idle", tired: true, line: "Nothing running. 84% of Claude's limit used" });
  });
  it("goes by the workspace's own plan", () => {
    expect(look(facts({ usage, chats: [chat({ ws: "work", doing: "write" })] })).tired).toBe(false);
  });
  it("only over 80%, and not when switched off", () => {
    expect(look(facts({ usage: [{ ws: "main", company: "claude", percent: 80 }], chats: [chat({ doing: "write" })] })).tired).toBe(false);
    expect(look(facts({ usage }), NOON, { ...SHOW_ALL, usage: false })).toMatchObject({ tired: false, line: "Nothing running" });
  });
});

describe("time", () => {
  it("hands over for a few seconds, then shows who carries on", () => {
    const mind = new Mind();
    const f = facts({ chats: [chat({ company: "codex", doing: "write", moved: { from: "claude", to: "codex", at: NOON } })] });
    const v = mind.look(f, SHOW_ALL, NOON + 10);
    expect(v).toMatchObject({ state: "handoff", coat: "claude", to: "codex", until: NOON + HANDOFF_MS });
    expect(mind.look(f, SHOW_ALL, v.until!)).toMatchObject({ state: "working", coat: "codex" });
  });
  it("a limit you've seen no longer hides the work of other chats, and ends at its reset", () => {
    const seen = chat({ id: "l", limit: { until: NOON + 60_000, seen: true } });
    expect(look(facts({ chats: [seen, chat({ doing: "write" })] })).state).toBe("working");
    expect(look(facts({ chats: [seen], update: true }))).toMatchObject({ state: "limit", until: NOON + 60_000 });
    expect(look(facts({ chats: [seen] }), NOON + 60_000).state).toBe("idle");
  });
  it("shows a sync only after 3 seconds", () => {
    const mind = new Mind();
    const f = facts({ syncingSince: NOON });
    const v = mind.look(f, SHOW_ALL, NOON + 100);
    expect(v).toMatchObject({ state: "idle", until: NOON + SYNC_AFTER_MS });
    expect(mind.look(f, SHOW_ALL, v.until!).state).toBe("syncing");
  });
  it("falls asleep after a while with nothing to do, and work wakes him", () => {
    const mind = new Mind();
    const v = mind.look(facts(), SHOW_ALL, NOON);
    expect(v).toMatchObject({ asleep: false, until: NOON + SLEEP_AFTER_MS });
    expect(mind.look(facts(), SHOW_ALL, v.until!)).toMatchObject({ asleep: true, pose: "sleep", line: "Nothing running" });
    expect(mind.look(facts(makes.working), SHOW_ALL, v.until! + 1).pose).toBe("typing");
    expect(mind.look(facts(), SHOW_ALL, v.until! + 2).asleep).toBe(false);
  });
  it("snoozed he sleeps whatever there is to show, and shows it once that is over", () => {
    const mind = new Mind();
    expect(mind.snoozed(NOON + 1000)).toMatchObject({ state: "idle", pose: "sleep", asleep: true, chats: [], line: "Snoozed until 12:00", until: NOON + 1000 });
    expect(mind.look(facts(), SHOW_ALL, NOON + 1000)).toMatchObject({ asleep: false, line: "Nothing running" });
  });
  it("sleeps at night when there's nothing to do, but works at night when there is", () => {
    const at = (h: number, m = 0) => new Date(2026, 11, 24, h, m).getTime();
    for (const [h, asleep] of [[21, false], [22, true], [3, true], [6, true], [7, false]] as const) expect(look(facts(), at(h, 1)).asleep, `${h}:01`).toBe(asleep);
    expect(look(facts(makes.working), at(3)).pose).toBe("typing");
    const mind = new Mind();
    expect(mind.look(facts(), SHOW_ALL, at(22) - 30_000).until).toBe(at(22));
  });
  it("is awake for a minute when you pick him up", () => {
    const mind = new Mind();
    const night = new Date(2026, 11, 24, 23, 0).getTime();
    expect(mind.look(facts(), SHOW_ALL, night).asleep).toBe(true);
    mind.poke(night + 1000);
    const v = mind.look(facts(), SHOW_ALL, night + 1000);
    expect(v).toMatchObject({ asleep: false, until: night + 1000 + POKED_MS });
    expect(mind.look(facts(), SHOW_ALL, v.until!).asleep).toBe(true);
    // By day too, also when he was nearly asleep.
    const day = new Mind();
    day.look(facts(), SHOW_ALL, NOON);
    day.poke(NOON + 40_000);
    const w = day.look(facts(), SHOW_ALL, NOON + 40_000);
    expect(w).toMatchObject({ asleep: false, until: NOON + 40_000 + POKED_MS });
    expect(day.look(facts(), SHOW_ALL, w.until!).asleep).toBe(true);
  });
  it("doesn't swap props for a tool that takes a moment", () => {
    const mind = new Mind();
    const at = (doing: Doing, now: number) => mind.look(facts({ chats: [chat({ doing })] }), SHOW_ALL, now);
    expect(at("read", NOON).pose).toBe("reading");
    const v = at("run", NOON + 200);
    expect(v).toMatchObject({ pose: "reading", until: NOON + WORK_HOLD_MS });
    expect(at("run", v.until!).pose).toBe("running");
    // Something that needs you never waits.
    expect(mind.look(facts(makes["needs-you"]), SHOW_ALL, v.until! + 1).state).toBe("needs-you");
  });
  it("never asks to be woken in the past", () => {
    for (let h = 0; h < 24; h++)
      for (const f of Object.values(makes)) {
        const now = new Date(2026, 11, 24, h, 30).getTime();
        const v = look(facts(f), now);
        if (v.until !== null) expect(v.until).toBeGreaterThan(now);
      }
  });
});

describe("clicks", () => {
  const ref = (id: string) => ({ ws: "main", id });
  it("goes through the chats that need you, oldest first, then round again", () => {
    const v = look(facts({ chats: [chat({ id: "new", needs: { kind: "approval", at: NOON } }), chat({ id: "old", needs: { kind: "question", at: NOON - 5 } })] }));
    expect(v.chats.map((c) => c.id)).toEqual(["old", "new"]);
    const turns = new Turns();
    expect([1, 2, 3].map(() => turns.next(v.chats)!.id)).toEqual(["old", "new", "old"]);
  });
  it("one dealt with meanwhile doesn't make it skip another", () => {
    const turns = new Turns();
    expect(turns.next([ref("a"), ref("b"), ref("c")])!.id).toBe("a");
    expect(turns.next([ref("b"), ref("c")])!.id).toBe("b");
    expect(turns.next([ref("c"), ref("a")])!.id).toBe("c");
    expect(turns.next([])).toBeNull();
  });
  it("one that comes back after you dealt with it is new again, and a click opens the one he shows", () => {
    const turns = new Turns();
    const mind = new Mind();
    const see = (...ids: string[]) => {
      const v = mind.look(facts({ chats: ids.map((id, i) => chat({ id, title: id, needs: { kind: "approval", at: NOON + i } })) }), SHOW_ALL, NOON, turns.opened);
      turns.see(v.chats);
      return v;
    };
    expect(turns.next(see("a").chats)!.id).toBe("a");
    see();
    let v = see("a", "b");
    expect(v.line).toContain(": a");
    expect(turns.next(v.chats)!.id).toBe("a");
    v = see("a", "b");
    expect(v.line).toContain(": b");
    expect(turns.next(v.chats)!.id).toBe("b");
    expect(see("a", "b").line).toContain(": a");
  });
});
