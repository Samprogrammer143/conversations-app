import { describe, expect, it } from "vitest";
import { BIRD_H, COATS, bird, type Coat } from "../src/pet/art";
import { pose, POSES, STAGE_H, STAGE_W } from "../src/pet/poses";

const coats = Object.keys(COATS) as Coat[];
const agents: Coat[] = ["claude", "codex", "gemini", "claude", "gemini", "codex", "claude", "claude"];

describe("Percy's drawings", () => {
  it("stands 24 or 25 art pixels tall, so about 48 px on screen", () => {
    const g = bird({ coat: "percy", legs: "stand" });
    const rows = Array.from({ length: BIRD_H }, (_, y) => y).filter((y) => Array.from({ length: g.w }, (_, x) => g.get(x, y)).some(Boolean));
    const tall = rows[rows.length - 1] - rows[0] + 1;
    expect(tall).toBeGreaterThanOrEqual(24);
    expect(tall).toBeLessThanOrEqual(25);
  });

  for (const name of POSES)
    it(`${name}: every frame is drawn on the stage, in every coat`, () => {
      for (const coat of coats)
        for (const tired of [false, true]) {
          const frames = pose(name, { coat, tired, agents });
          expect(frames.length).toBeGreaterThan(0);
          for (const f of frames) {
            expect([f.grid.w, f.grid.h]).toEqual([STAGE_W, STAGE_H]);
            expect(f.ms).toBeGreaterThanOrEqual(60);
            expect(f.grid.px.filter(Boolean).length).toBeGreaterThan(150);
            for (const ink of f.grid.px) if (ink) expect(ink).toMatch(/^#[0-9A-F]{6}$/i);
          }
        }
    });

  it("nothing is cut off at the sides: only outlines touch them", () => {
    const lines = new Set(["#24262E", ...coats.map((c) => COATS[c].o)]);
    for (const name of POSES)
      for (const f of pose(name, { agents }))
        for (let y = 0; y < STAGE_H; y++)
          for (const x of [0, STAGE_W - 1]) {
            const ink = f.grid.get(x, y);
            if (ink) expect(lines, `${name} at ${x},${y}`).toContain(ink);
          }
  });

  it("the four coats are different birds", () => {
    expect(new Set(coats.map((c) => COATS[c].b)).size).toBe(4);
  });

  it("shows how many more there are than five", () => {
    const five = pose("agents", { agents: agents.slice(0, 5) })[0].grid.px.filter(Boolean).length;
    expect(pose("agents", { agents })[0].grid.px.filter(Boolean).length).toBeGreaterThan(five);
  });
});
