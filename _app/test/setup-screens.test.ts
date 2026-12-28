// Which screen of the guided setup shows, and its words (renderer/features/setup).
import { describe, expect, it, vi } from "vitest";
vi.stubGlobal("window", { conversations: { app: { platform: () => "win32" } } });
const { after, openAt, stepsOf } = await import("../src/renderer/features/setup/steps");
const { showsCard } = await import("../src/renderer/features/setup/Card");
const { keysScreen, holds, clockSays, whereItAsks } = await import("../src/renderer/features/setup/Keys");
const { aboutWorkspace, downloadLine, elsewhere } = await import("../src/renderer/features/setup/Chats");
const { accountLine } = await import("../src/renderer/features/setup/Accounts");
const { asking } = await import("../src/renderer/features/setup/PairingCard");
const { welcomeScreen } = await import("../src/renderer/features/setup/which");
import type { GuideState, GuideStepId, Pairing } from "../src/shared/guide";

const g = (p: Partial<GuideState> = {}, states: Partial<Record<GuideStepId, string>> = {}): GuideState => ({
  begun: true, why: "another", at: null, away: false, download: null, connected: false, accepted: true, signedIn: [],
  steps: (["accounts", "chats", "apps", "keys", "projects", "rest"] as const).map((id) => ({ id, state: (states[id] ?? "waiting") as "waiting" })), ...p,
});
const three = { accounts: 1, chats: 1, keys: 1 };
const five = { ...three, projects: 1, rest: 1 };

describe("the steps", () => {
  it("go in the order for what brings you here, without those that have no screen", () => {
    expect(stepsOf(g(), three).map((s) => s.id)).toEqual(["chats", "accounts", "keys"]);
    expect(stepsOf(g({ why: "new" }), five).map((s) => s.id)).toEqual(["accounts", "chats", "keys", "projects"]);
    expect(stepsOf(g({ why: "invited" }), five).map((s) => s.id)).toEqual(["chats", "accounts", "keys"]);
  });
  it("opens where it was, else at the first that isn't done, and goes past done ones", () => {
    expect(openAt(g({ at: "keys" }), five)).toBe("keys");
    expect(openAt(g({ at: "chats" }, { chats: "done" }), five)).toBe("accounts");
    expect(openAt(g({}, { chats: "done", accounts: "skipped", keys: "done", projects: "done", rest: "done" }), five)).toBe("accounts");
    expect(after(g({}, { keys: "done" }), "accounts", five)).toBe("projects");
    // The step has just gone (nothing to get here): on from its place.
    const gone = g();
    gone.steps = gone.steps.filter((s) => s.id !== "keys");
    expect(after(gone, "keys", five)).toBe("projects");
    expect(after(g(), "keys", three)).toBe(null);
  });
  it("connecting your apps comes after your accounts and chats", () => {
    const all = { ...five, apps: 1 };
    expect(stepsOf(g({ why: "new" }), all).map((s) => s.id)).toEqual(["accounts", "chats", "apps", "keys", "projects"]);
    expect(stepsOf(g(), all).map((s) => s.id)).toEqual(["chats", "accounts", "apps", "keys", "projects", "rest"]);
  });
  it("the card shows only what was begun, accepted, unfinished and not put away", () => {
    expect(showsCard(g())).toBe(true);
    for (const p of [{ begun: false }, { accepted: false }, { away: true }]) expect(showsCard(g(p))).toBe(false);
    expect(showsCard(g({}, { accounts: "done", chats: "done", apps: "done", keys: "done", projects: "done", rest: "done" }))).toBe(false);
  });
});

describe("the welcome's window", () => {
  const s = (screen: string, later = false) => ({ screen, later }) as never;
  const at = (p: Partial<GuideState>) => g({ accepted: false, why: null, ...p });
  it("asks what brings you here after the Store's own screens, and never a PC that's connected", () => {
    expect(welcomeScreen(s("tools"), at({}), false)).toBe("first");
    expect(welcomeScreen(s("sync"), at({}), false)).toBe("why");
    expect(welcomeScreen(s("sync"), at({ why: "new" }), false)).toBe("first");
    expect(welcomeScreen(s("sync"), at({ why: "another" }), false)).toBe("steps");
    expect(welcomeScreen(null, at({}), false)).toBe("why");
    expect(welcomeScreen(null, at({ connected: true }), false)).toBe("welcome");
    expect(welcomeScreen(null, at({ why: "new" }), false)).toBe("welcome");
  });
  it("nobody gets past the terms by skipping", () => {
    expect(welcomeScreen(null, at({ why: "another" }), true)).toBe("welcome");
    expect(welcomeScreen(s("sync", true), at({ accepted: true }), false)).toBe("first");
    expect(welcomeScreen(s("done"), at({ accepted: true }), true)).toBe("steps");
  });
});

describe("passwords and keys", () => {
  const p = (x: Partial<Pairing> = {}): Pairing => ({ joined: false, othersHave: true, pcs: ["Home PC"], requests: [], recovery: null, waiting: 0, offline: false, at: "x", otherPc: "Home PC", thisPc: "New laptop", ...x });
  const join = (x = {}) => ({ code: null, answeredBy: null, confirmed: false, expires: 1000, ...x });
  it("each state has its own screen", () => {
    expect(keysScreen(p(), false, 0)).toBe("wait-chats");
    expect(keysScreen(p({ at: null }), true, 0)).toBe("looking");
    // How a PC's status starts out: "joined" isn't known yet, so the setup mustn't go on by it.
    expect(keysScreen(p({ at: null, joined: true, othersHave: false }), true, 0)).toBe("looking");
    expect(keysScreen(p({ othersHave: false }), true, 0)).toBe("nothing");
    expect(keysScreen(p({ join: join() }), true, 0)).toBe("waiting");
    expect(keysScreen(p({ join: join({ code: "a b c d" }) }), true, 0)).toBe("words");
    expect(keysScreen(p({ join: join({ code: "a b c d", confirmed: true }) }), true, 0)).toBe("confirmed");
    expect(keysScreen(p({ join: join({ code: "a b c d" }) }), true, 1001)).toBe("expired");
    expect(keysScreen(p({ join: join({ declined: true }) }), true, 1001)).toBe("declined");
    expect(keysScreen(p({ clockOff: 900_000, join: join() }), true, 0)).toBe("clock");
    expect(keysScreen(p({ joined: true, clockOff: 900_000 }), true, 0)).toBe("done");
  });
  it("only a PC that has them is asked, once another isn't answering", () => {
    const r = { pcId: "x", name: "New laptop", code: null, answered: false, answeredElsewhere: false };
    expect(asking(p({ joined: true, requests: [r] }))).toBe(r);
    expect(asking(p({ joined: false, requests: [r] }))).toBe(null);
    expect(asking(p({ joined: true, requests: [{ ...r, answeredElsewhere: true }] }))).toBe(null);
  });
  it("says what there is and how far off the clock is", () => {
    expect(holds({ passwords: 6, keys: 3 })).toBe("6 passwords and 3 API keys");
    expect(holds({ passwords: 0, keys: 1 })).toBe("1 API key");
    expect(clockSays(840_000)).toMatch(/14 min.* behind/);
    expect(clockSays(-840_000)).toMatch(/ahead/);
  });
});

describe("the words on the rows", () => {
  const w = { key: "1", name: "x", from: null, invited: false, pcs: ["Home PC", "Laptop"], people: null, chats: 85, bytes: 9.8 * 1024 ** 3, no: null };
  it("say what a workspace is, or why it can't be used", () => {
    expect(aboutWorkspace(w, false).replace(/\s+/g, " ")).toBe("On Home PC and Laptop · 9.8 GB");
    expect(aboutWorkspace({ ...w, from: "Maya", people: 3 }, true).replace(/\s+/g, " ")).toBe("From Maya · 3 people · 85 chats · 9.8 GB");
    expect(aboutWorkspace({ ...w, no: "It’s archived" }, false)).toBe("It’s archived");
  });
  it("say how far the download is", () => {
    const d = { name: "x", phase: "downloading" as const, done: 3.5 * 1024 ** 3, total: 9.8 * 1024 ** 3, left: 480, error: null, workspace: "main" };
    expect(downloadLine(d).replace(/\s+/g, " ")).toBe("3.5 of 9.8 GB · about 8 minutes left");
    expect(downloadLine({ ...d, phase: "waiting", error: "The internet dropped out." })).toBe("The internet dropped out.");
  });
  it("never say signed in for a check without an answer", () => {
    const a = { id: "claude" as const, checked: true, installed: true, version: null, state: "unknown" as const, email: null, busy: null, page: null, error: null };
    expect(accountLine(a)).toMatch(/couldn’t be checked/);
    expect(accountLine({ ...a, state: "in", email: "a@example.com" })).toBe("Signed in as a@example.com");
  });
});

describe("what the other PC shows", () => {
  const now = Date.parse("2026-12-26T12:00:00Z");
  const at = (min: number) => new Date(now - min * 60_000).toISOString();
  const says = (o: Partial<Pairing>) => whereItAsks({ otherPc: "Home PC", ...o }, "Home PC", now);
  it("is only said to be there now when that PC was there a moment ago", () => {
    expect(says({ otherSeen: at(2) }).says).toBe("This comes up on Home PC’s screen within a minute:");
    expect(says({ otherSeen: at(180) }).says).toBe("Home PC was last seen 3 h ago. When it’s on, this shows on its screen:");
    expect(says({ otherSeen: null }).says).toBe("When it’s on, this shows on its screen:");
  });
  it("is nothing with an older Pigeon, however lately it was seen", () => expect(says({ otherSeen: at(1), otherOlder: true })).toEqual({ older: true, says: "Home PC was last seen 1 min ago." }));
});

describe("a link", () => {
  it("to another site is told apart from GitHub's", () => {
    expect(["https://git.example.com/me/x", "git@gitlab.com:me/x.git"].map(elsewhere)).toEqual([true, true]);
    expect(["", "https://git", "https://github.com/me/x", "git@github.com:me/x.git", "https://me@GitHub.com/me/x"].map(elsewhere)).toEqual([false, false, false, false, false]);
  });
});
