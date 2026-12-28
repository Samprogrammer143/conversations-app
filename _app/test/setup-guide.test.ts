// Where the guided setup is (main/setup/guide.ts), kept on this PC for each workspace.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { Guide, MadeNote } from "../src/main/setup/guide";

let dir = "";
beforeEach(() => void (dir = fs.mkdtempSync(path.join(os.tmpdir(), "guide-"))));
const state = (g: Guide, seen: Parameters<Guide["steps"]>[0] = {}) => Object.fromEntries(g.steps(seen).map((s) => [s.id, s.state]));

describe("the guided setup", () => {
  it("asks nothing of a PC where it was never begun", () => {
    expect(new Guide(() => dir).read()).toBeNull();
  });

  it("carries on after a restart where it was, and only in its own workspace", () => {
    const g = new Guide(() => dir);
    g.begin("another");
    g.mark("accounts", "done");
    g.mark("keys", "skipped");
    g.show("projects");
    g.chats({ workspace: "main", name: "x", remote: "https://github.com/a/b.git", bytes: 5, error: null });
    const again = new Guide(() => dir);
    expect(again.read()).toMatchObject({ why: "another", at: "projects", away: false, chats: { remote: "https://github.com/a/b.git", bytes: 5 } });
    expect(state(again)).toEqual({ accounts: "done", chats: "waiting", apps: "waiting", keys: "skipped", projects: "waiting", rest: "waiting" });
    expect(new Guide(() => path.join(dir, "workspaces", "work")).read()).toBeNull();
  });

  it("a setup begun before there was a step for apps doesn't get one, or a finished one would be back", () => {
    fs.writeFileSync(path.join(dir, "setup-guide.json"), JSON.stringify({ v: 1, why: "new", steps: { accounts: "done" } }));
    const g = new Guide(() => dir);
    expect(state(g)).not.toHaveProperty("apps");
    g.begin("new");
    expect(state(g).apps).toBe("waiting");
  });

  it("every step can be skipped, and asked again", () => {
    const g = new Guide(() => dir);
    for (const s of ["accounts", "chats", "keys", "projects", "rest"]) g.mark(s, "skipped");
    expect(new Set(Object.values(state(g)))).toEqual(new Set(["skipped"]));
    g.mark("keys", "waiting");
    expect(state(g).keys).toBe("waiting");
    g.mark("nonsense", "done");
    g.mark("keys", "nonsense");
    expect(state(g).keys).toBe("waiting");
  });

  it("what this PC sees counts over what was written down; what doesn't apply isn't listed", () => {
    const g = new Guide(() => dir);
    g.mark("accounts", "done");
    g.mark("chats", "skipped");
    expect(state(g, { accounts: false, chats: true, keys: null })).toEqual({ accounts: "waiting", chats: "done", projects: "waiting", rest: "waiting" });
    // It can't tell just now: as it was.
    expect(state(g, { accounts: undefined }).accounts).toBe("done");
    // Skipped was your choice.
    expect(state(g, { chats: false }).chats).toBe("skipped");
  });

  it("put away stays away until you open the setup again", () => {
    const g = new Guide(() => dir);
    g.begin("new");
    g.putAway();
    expect(new Guide(() => dir).read()!.away).toBe(true);
    g.begin(undefined);
    expect(g.read()).toMatchObject({ away: false, why: "new" });
  });

  it("a damaged file is a setup not begun, never a crash", () => {
    fs.writeFileSync(path.join(dir, "setup-guide.json"), "{nope");
    expect(new Guide(() => dir).read()).toBeNull();
    fs.writeFileSync(path.join(dir, "setup-guide.json"), JSON.stringify({ why: 5, steps: { keys: "maybe" }, chats: { remote: 1 } }));
    expect(new Guide(() => dir).read()).toEqual({ v: 1, why: null, at: null, steps: {}, away: false, chats: null });
  });

  it("the repository being made is written down, until it's connected", () => {
    const note = new MadeNote(() => path.join(dir, "made.json"));
    expect(note.read()).toEqual({ making: null, made: null });
    note.asking({ name: "pigeon-chats", at: "2026-12-26T00:00:00Z" });
    expect(new MadeNote(() => path.join(dir, "made.json")).read().making?.name).toBe("pigeon-chats");
    note.made({ repository: 5, account: 7 });
    expect(note.read()).toEqual({ making: null, made: { repository: 5, account: 7 } });
    note.clear();
    expect(note.read().made).toBeNull();
  });
});
