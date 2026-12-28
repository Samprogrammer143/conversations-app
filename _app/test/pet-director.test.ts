import { describe, expect, it } from "vitest";
import { demoSteps } from "../src/pet/demo.ts";
import { Director } from "../src/pet/director.ts";
import { pose } from "../src/pet/poses.ts";
import { cleanPetSettings, PET_DEFAULTS } from "../src/pet/settings.ts";
import { Mind, NO_FACTS, SHOW_ALL, type Facts, type View } from "../src/pet/state.ts";
import { Walker } from "../src/pet/walk.ts";
import { parseWindowsState } from "../src/main/pet/windows.ts";

const NOON = new Date(2026, 11, 24, 12).getTime();
const see = (o: Partial<Facts>, now = NOON): View => new Mind().look({ ...NO_FACTS, ...o }, SHOW_ALL, now);
const idle = see({});
const working = see({ chats: [{ id: "a", ws: "main", company: "claude", doing: "write" }] });
const finished = see({ chats: [{ id: "a", ws: "main", company: "claude", finishedAt: NOON }] });
const needs = see({ chats: [{ id: "a", ws: "main", company: "codex", needs: { kind: "approval", at: NOON } }] });
const syncing = see({ syncingSince: NOON - 10_000 });

function make(random = () => 0.1) {
  const d = new Director(new Walker({ screen: 1, left: 0, right: 1920, y: 1032 }, 160, 900), random);
  let now = NOON;
  const seen: string[] = [];
  const note = () => {
    const p = d.scene().pose ?? "away";
    if (seen.at(-1) !== p) seen.push(p);
  };
  return {
    d,
    seen,
    show: (v: View) => (d.show(v, now), note()),
    run: (ms: number, cursor: { x: number; y: number } | null = null) => {
      for (let t = 0; t < ms; t += 33) {
        now += 33;
        d.tick(33, now, cursor);
        note();
      }
    },
    wait: () => d.wait(now),
  };
}

describe("what he does", () => {
  it("never leaves for a sync or a finished reply: the letter is simply there", () => {
    const x = make();
    x.show(working);
    x.show(finished);
    x.run(4000);
    x.show(syncing);
    x.run(20_000);
    x.show(idle);
    x.run(1300);
    expect(x.seen).toEqual(["typing", "finished", "syncing", "idle"]);
    expect([x.d.walker.x, x.d.walker.up]).toEqual([900, 0]);
  });
  it("with nothing to do he sleeps, and takes a short walk now and then", () => {
    const x = make();
    const asleep = { ...idle, asleep: true, pose: "sleep" as const };
    x.show(asleep);
    x.run(3 * 60_000);
    expect(x.seen).toEqual(["sleep"]);
    x.show({ ...asleep }); // News that changes nothing doesn't put the walk off.
    x.run(9 * 60_000);
    expect(x.seen.join()).toMatch(/^sleep(,walk,sleep){2,4}$/);
    expect(Math.abs(x.d.walker.x - 900)).toBeLessThan(500);
    x.d.hovered = true;
    const at = x.d.walker.x;
    x.run(10 * 60_000, { x: 0, y: -10 });
    expect(x.d.walker.x).toBe(at);
  });
  it("held, let go, and on with what he was showing", () => {
    const x = make();
    x.show(needs);
    x.d.pickUp(700, 400);
    expect(x.d.scene().pose).toBe("held");
    x.show(finished);
    expect(x.d.scene().pose).toBe("held");
    x.d.walker.drop({ screen: 1, left: 0, right: 1920, y: 1032 });
    x.run(3000);
    expect(x.d.scene().pose).toBe("finished");
  });
  it("stops walking when there is something to show, or the cursor is on him", () => {
    const x = make();
    x.show(idle);
    x.run(12_500);
    expect(x.seen).toEqual(["idle", "walk"]);
    x.show(working);
    expect(x.d.scene().pose).toBe("typing");
    x.show(idle);
    x.d.hovered = true;
    x.run(20_000, { x: -30, y: -20 });
    expect(x.d.scene()).toMatchObject({ pose: "idle", flip: true });
  });
  it("looks at a cursor that is near", () => {
    const x = make();
    x.show(idle);
    x.run(12_500, { x: 100, y: -80 });
    expect(x.d.scene()).toMatchObject({ pose: "look", flip: false });
  });
  it("costs nothing while a picture only moves its own frames, or he sleeps", () => {
    const x = make();
    for (const v of [working, needs]) {
      x.show(v);
      expect(x.wait()).toBeNull();
    }
    x.show({ ...idle, asleep: true, pose: "sleep" });
    expect(x.wait()).toBeGreaterThan(60_000);
    x.show(idle);
    expect(x.wait()).toBeGreaterThan(1000);
  });
  it("with less motion he never leaves his place, and still shows every state", () => {
    const x = make();
    x.d.walker.calm = true;
    for (const v of [idle, working, syncing, finished, needs, idle]) {
      x.show(v);
      x.run(3000);
      expect(x.d.scene().pose).toBe(v.pose);
      expect([x.d.walker.x, x.d.walker.up]).toEqual([900, 0]);
      expect(x.wait()).toBeNull();
    }
  });
  it("turns round only for pictures without words", () => {
    const x = make();
    x.d.walker.left = true;
    for (const v of [needs, working]) {
      x.show(v);
      expect(x.d.scene().flip).toBe(false);
    }
    // His snoring reads the right way round either way.
    const right = pose("sleep").map((f) => f.grid.px.filter((p) => p === "#FFFFFF").length);
    expect(pose("sleep", { turned: true }).map((f) => f.grid.px.filter((p) => p === "#FFFFFF").length)).toEqual(right);
  });
});

describe("the demo", () => {
  it("goes through every state in order of importance", () => {
    const steps = demoSteps(() => NOON, NOON);
    const states = steps.map((s) => new Mind().look(s.facts, SHOW_ALL, NOON + 10).state);
    expect([...new Set(states)]).toEqual(["needs-you", "error", "fixing", "message", "handoff", "limit", "finished", "agents", "working", "syncing", "offline", "update", "idle"]);
  });
});

describe("settings", () => {
  it("are off until you switch him on, and take nothing that isn't one", () => {
    expect(PET_DEFAULTS).toMatchObject({ on: false, names: false, shares: false, sounds: false, size: "small" });
    expect(cleanPetSettings(null)).toEqual(PET_DEFAULTS);
    expect(cleanPetSettings({ on: "yes", size: "huge", screen: "1", show: { needs: 0, junk: true }, names: 1, extra: 1 })).toEqual(PET_DEFAULTS);
    const changed = cleanPetSettings({ on: true, size: "large", screen: 7, show: { work: false } });
    expect(changed).toMatchObject({ on: true, size: "large", screen: 7, show: { ...SHOW_ALL, work: false } });
    // A change leaves the rest as it was.
    expect(cleanPetSettings({ sounds: true }, changed)).toEqual({ ...changed, sounds: true });
    expect(cleanPetSettings({ screen: null }, changed).screen).toBeNull();
  });
});

describe("what Windows says", () => {
  it("full screen, presentations, Do Not Disturb", () => {
    expect(parseWindowsState("5 0 65852\r")).toEqual({ fullscreen: false, dnd: false, dndKnown: true, taskbar: "65852" });
    for (const n of [1, 2, 3, 4, 7]) expect(parseWindowsState(`${n} 0 1`)!.fullscreen).toBe(true);
    for (const n of [1, 2]) expect(parseWindowsState(`5 ${n} 1`)!.dnd).toBe(true);
    expect(parseWindowsState("5 -1 1")).toMatchObject({ dnd: false, dndKnown: false });
    expect(parseWindowsState("5 0 1 550,2064,2655,96;0,1000,300,48\r")).toMatchObject({ dnd: false, taskbar: "1", gaps: [{ x: 550, y: 2064, width: 2655, height: 96 }, { x: 0, y: 1000, width: 300, height: 48 }] });
    expect(parseWindowsState("Add-Type : error")).toBeNull();
  });
});
