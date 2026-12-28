import { describe, expect, it } from "vitest";
import { pose, POSES, STAGE_H, STAGE_W } from "../src/pet/poses.ts";
import { chosenScreen, groundOf, pixelSize, screenAt, stageSize, Walker, type Screen } from "../src/pet/walk.ts";

const screen = (o: Partial<Screen> = {}): Screen => {
  const bounds = o.bounds ?? { x: 0, y: 0, width: 1920, height: 1080 };
  return { id: 1, primary: true, scale: 1, bounds, work: { ...bounds, height: bounds.height - 48 }, ...o };
};
const run = (w: Walker, ms = 60_000, each = 33) => {
  let spent = 0;
  while (spent < ms && w.step(each)) spent += each;
  return spent;
};

describe("the ground", () => {
  it("is the taskbar's top edge", () => expect(groundOf(screen())).toEqual({ screen: 1, left: 0, right: 1920, y: 1032 }));
  it("is the screen's edge when the taskbar hides itself", () => expect(groundOf(screen({ work: { x: 0, y: 0, width: 1920, height: 1080 } })).y).toBe(1080));
  it("starts beside a taskbar at the side", () => expect(groundOf(screen({ work: { x: 62, y: 0, width: 1858, height: 1080 } }))).toMatchObject({ left: 62, right: 1920, y: 1080 }));
});

describe("in the taskbar", () => {
  const gap = { x: 275, y: 1032, width: 1300, height: 48 };
  it("small, he stands in its longest empty stretch; larger, on its edge", () => {
    expect(groundOf(screen({ gap }), "small")).toEqual({ screen: 1, left: 275, right: 1575, y: 1077, inside: true });
    for (const size of ["medium", "large"] as const) expect(groundOf(screen({ gap }), size)).toMatchObject({ y: 1032, right: 1920 });
  });
  it("on its edge when it is full, hides itself, or is too low", () => {
    expect(groundOf(screen({ gap: { ...gap, width: 100 } }), "small").y).toBe(1032);
    expect(groundOf(screen({ gap: { ...gap, height: 30 } }), "small").inside).toBeUndefined();
    expect(groundOf(screen({ gap, work: { x: 0, y: 0, width: 1920, height: 1080 } }), "small")).toMatchObject({ y: 1080, right: 1920 });
  });
  it("small, he fits in it at every scaling, whatever he shows, but for a parcel under him", () => {
    for (const scale of [1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 3, 3.5])
      for (const name of POSES.filter((p) => !["held", "flutter", "update"].includes(p))) {
        const top = Math.min(...pose(name).map((f) => Math.floor(f.grid.px.findIndex(Boolean) / STAGE_W)));
        expect(((STAGE_H - top) * pixelSize("small", scale)) / scale, `${name} at ${scale}`).toBeLessThanOrEqual(51.5);
      }
  });
  it("walks no further than the stretch, and moves over when it gets shorter", () => {
    const w = new Walker(groundOf(screen({ gap }), "small"), 120);
    w.walkTo(5000);
    run(w, 600_000);
    expect(w.x).toBe(1515);
    w.place(groundOf(screen({ gap: { ...gap, width: 600 } }), "small"));
    expect(w.x).toBe(815);
  });
});

describe("the screens", () => {
  const two = [screen(), screen({ id: 2, primary: false, scale: 1.5, bounds: { x: -1280, y: 100, width: 1280, height: 720 } })];
  it("is the one you chose, or the main one while that isn't there", () => {
    expect(chosenScreen(two, 2)!.id).toBe(2);
    expect(chosenScreen(two, 9)!.id).toBe(1);
    expect(chosenScreen(two, null)!.id).toBe(1);
    expect(chosenScreen([], null)).toBeUndefined();
  });
  it("knows which one he is dropped on, also from between them", () => {
    expect(screenAt(two, -5, 400)!.id).toBe(2);
    expect(screenAt(two, 5, 400)!.id).toBe(1);
    expect(screenAt(two, -600, 30)!.id).toBe(2);
  });
});

describe("his size", () => {
  it("is whole pixels at every scaling, and never cut off", () => {
    for (const scale of [1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 3, 3.5])
      for (const size of ["small", "medium", "large"] as const) {
        const px = pixelSize(size, scale);
        expect(Number.isInteger(px)).toBe(true);
        expect(stageSize(size, scale).height * scale).toBeGreaterThanOrEqual(STAGE_H * px - 1e-6);
      }
  });
});

describe("moving", () => {
  const make = (x?: number) => new Walker(groundOf(screen()), 160, x);
  it("walks there, looks where it goes, and stops at the ends", () => {
    const w = make(900);
    w.walkTo(700);
    expect([w.move, w.left]).toEqual(["walk", true]);
    run(w);
    expect([w.x, w.move, w.up]).toEqual([700, "still", 0]);
    w.walkTo(99_999);
    run(w, 600_000);
    expect(w.x).toBe(1840);
  });
  it("stops for something to show", () => {
    const w = make(900);
    w.walkTo(700);
    w.step(100);
    w.stop();
    expect(w.step(100)).toBe(false);
  });
  it("is picked up, let go over another screen, and lands on its taskbar", () => {
    const w = make(900);
    w.hold(-600, 500);
    expect(w.bounds({ width: 160, height: 96 })).toEqual({ x: -680, y: 1032 - 500 - 96, width: 160, height: 96 });
    w.drop({ screen: 2, left: -1280, right: 0, y: 772 });
    expect(w.move).toBe("fall");
    expect(w.bounds({ width: 160, height: 96 }).y).toBe(1032 - 500 - 96);
    run(w);
    expect([w.move, w.up, w.x, w.ground.screen]).toEqual(["still", 0, -600, 2]);
  });
  it("let go where he can't stand, he glides or walks there, without a jump", () => {
    const g = { screen: 1, left: 300, right: 1000, y: 1077, inside: true };
    for (const up of [400, -10]) {
      const w = new Walker(g, 160, 600);
      w.hold(1500, up);
      w.drop(g);
      w.place(g);
      w.stop();
      expect([w.move, w.x]).toEqual([up > 0 ? "fall" : "walk", 1500]);
      let [last, most] = [w.x, 0];
      for (let i = 0; i < 2000 && w.step(33); i++) [most, last] = [Math.max(most, Math.abs(w.x - last)), w.x];
      expect(most).toBeLessThan(12);
      expect([w.move, w.x, w.up]).toEqual(["still", 920, 0]);
    }
  });
  it("let go below the taskbar's edge he is on it at once", () => {
    const w = make(900);
    w.hold(900, -20);
    w.drop(groundOf(screen()));
    expect([w.move, w.up]).toEqual(["still", 0]);
  });
  it("with less motion he doesn't walk or fall", () => {
    const w = make(900);
    w.calm = true;
    w.walkTo(700);
    expect([w.move, w.x]).toEqual(["still", 900]);
    w.hold(600, 300);
    w.drop(groundOf(screen()));
    expect([w.move, w.x, w.up]).toEqual(["still", 600, 0]);
  });
  it("follows the taskbar, and keeps his place on another screen", () => {
    const w = make(1840);
    w.place({ screen: 1, left: 0, right: 1000, y: 700 });
    expect([w.x, w.ground.y]).toEqual([920, 700]);
    w.place({ screen: 2, left: 2000, right: 4000, y: 900 });
    expect(w.x).toBeCloseTo(3840, 0);
  });
  it("a long pause (the PC slept) doesn't throw him across the screen", () => {
    const w = make(900);
    w.walkTo(200);
    w.step(3_600_000);
    expect(w.x).toBeGreaterThan(890);
  });
});
