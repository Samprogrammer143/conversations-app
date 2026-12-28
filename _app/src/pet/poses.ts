// Every pose Percy can be in, as short loops of frames on one stage. The stage's bottom row is
// the taskbar's top edge.

import { BIRD_W, bird, binoculars, book, bowl, chick, clock, FLOOR, glasses, hammer, hardHat, laptop, letter, nail, parcel, rain, sign, spanner, sweat, text, umbrella, type Bird, type Coat } from "./art.ts";
import { Grid } from "./grid.ts";

export const STAGE_W = 80;
export const STAGE_H = 48;
const GROUND = STAGE_H - 1;

export interface Frame {
  grid: Grid;
  ms: number;
}

export type PoseName =
  | "needs-you" | "error" | "handoff" | "limit" | "finished" | "agents" | "typing" | "reading" | "running" | "browsing"
  | "message" | "fixing" | "syncing" | "offline" | "update" | "idle" | "walk" | "peck" | "preen" | "look" | "sleep" | "held" | "flutter";

export interface PoseOptions {
  coat?: Coat;
  /** The coat that takes over at a limit. */
  to?: Coat;
  /** Over 80% of a plan: tired eyes and sweat, on top of the pose. */
  tired?: boolean;
  /** "17:40", for the limit's clock. */
  time?: string;
  /** He will be drawn turned round (facing left). */
  turned?: boolean;
  /** Each agent's coat, for "agents". */
  agents?: Coat[];
}

/** Puts a bird on the stage, `x` its left edge, `up` pixels off the ground. Returns where its head is. */
function stand(g: Grid, o: Bird, x: number, up = 0, flip = false) {
  const y = GROUND - FLOOR - up;
  g.draw(bird(o), x, y, flip);
  const [hx, hy] = o.head ?? [0, 0];
  const sit = o.legs === "sit" ? 3 : 0;
  const left = 4 + 9 + hx;
  return { x: flip ? x + BIRD_W - left - 10 : x + left, y: y + 5 + sit - (o.lift ?? 0) + hy };
}

const frame = (ms: number, draw: (g: Grid) => void): Frame => {
  const grid = new Grid(STAGE_W, STAGE_H);
  draw(grid);
  return { grid, ms };
};

export function pose(name: PoseName, o: PoseOptions = {}): Frame[] {
  const coat = o.coat ?? "percy";
  const tired = !!o.tired;
  const eye = (e: Bird["eye"] = "open"): Bird["eye"] => (tired && (e === "open" || e === undefined) ? "tired" : e);
  const X = 22;
  const drip = (g: Grid, h: { x: number; y: number }, i: number) => {
    if (tired) sweat(g, h.x - 7, h.y - 3 + (i % 3) * 2);
  };
  switch (name) {
    case "needs-you":
      return [0, 1, 2, 1].map((s, i) =>
        frame(110, (g) => {
          const lift = [0, 1, 2, 1][i];
          sign(g, "?", X + 33, 20 - lift, GROUND);
          const h = stand(g, { coat, eye: eye("wide"), wing: (["down", "mid", "up", "mid"] as const)[i], lift, legs: "stand" }, X);
          drip(g, h, i);
        }),
      );
    case "error":
      return [0, 1].map((i) =>
        frame(i ? 160 : 900, (g) => {
          sign(g, "!", X + 33, 20, GROUND);
          const h = stand(g, { coat, eye: "dizzy", ruffled: true, lift: 0, head: [i ? 1 : 0, 1] }, X);
          drip(g, h, i);
        }),
      );
    case "handoff": {
      const to = o.to ?? "codex";
      return [0, 1, 2, 3, 4].map((i) =>
        frame([500, 160, 260, 160, 900][i], (g) => {
          stand(g, { coat, eye: i > 2 ? "tired" : "open", head: [i === 1 || i === 2 ? 2 : 0, i === 2 ? 1 : 0] }, 1);
          stand(g, { coat: to, eye: i > 3 ? "happy" : "open", head: [i === 2 || i === 3 ? 2 : 0, 0] }, STAGE_W - BIRD_W - 1, 0, true);
          letter(g, [28, 31, 35, 39, 42][i], [26, 26, 27, 26, 26][i]);
        }),
      );
    }
    case "limit":
      return [0, 1].map((i) =>
        frame(1000, (g) => {
          stand(g, { coat, legs: "sit", eye: "tired", head: [1, 2 + i] }, 8);
          bowl(g, 42, GROUND - 4);
          clock(g, 56, GROUND - 11, o.time ?? "17:40", i === 0);
        }),
      );
    case "finished":
      return [0, 1].map((i) =>
        frame(i ? 300 : 1400, (g) => {
          stand(g, { coat, eye: i ? "happy" : eye(), head: [0, i ? 1 : 0] }, X - 6);
          letter(g, X + 26, GROUND - 7);
        }),
      );
    // He holds it up, for you to take.
    case "message":
      return [0, 1, 2, 1].map((s, i) =>
        frame([700, 140, 420, 140][i], (g) => {
          const h = stand(g, { coat, eye: s === 2 ? "happy" : "open", wing: "up", head: [0, -s] }, X - 4);
          letter(g, h.x + 12, h.y - 3);
        }),
      );
    // A tiny spanner, on a nut.
    case "fixing":
      return [0, 1, 2, 1].map((s, i) =>
        frame([260, 120, 260, 120][i], (g) => {
          const h = stand(g, { coat, legs: "sit", wing: "type", head: [1, 2 + s] }, X - 6);
          spanner(g, h.x + 11, GROUND - 13, s);
        }),
      );
    case "agents": {
      const list = o.agents ?? ["claude", "codex", "gemini", "claude", "gemini"];
      const shown = list.slice(0, 5);
      return [0, 1, 2, 3].map((i) =>
        frame(220, (g) => {
          const more = list.length - shown.length;
          if (more > 0) sign(g, `+${more}`, STAGE_W - 9, 16, GROUND);
          // In the middle, unless the sign needs the room.
          const from = more > 0 ? 0 : Math.round(((5 - shown.length) * 13) / 2) + 6;
          shown.forEach((c, k) => g.draw(chick(c, [0, 1, 0, 2][(i + k) % 4]), from + k * 13 - 1, GROUND - 18));
          if (tired) sweat(g, from + 2, GROUND - 24 + (i % 3) * 2);
        }),
      );
    }
    case "typing":
      return [0, 1, 2, 1].map((s, i) =>
        frame(120, (g) => {
          laptop(g, X + 19, GROUND - 11, i === 3);
          const h = stand(g, { coat, legs: "sit", wing: s === 1 ? "type" : "fold", eye: eye(), head: [1, s === 2 ? 1 : 0] }, X - 4);
          drip(g, h, i);
        }),
      );
    case "reading":
      return [0, 1, 2, 3].map((i) =>
        frame([1500, 130, 130, 900][i], (g) => {
          const h = stand(g, { coat, legs: "sit", eye: tired ? "tired" : "open", head: [1, i === 3 ? 2 : 1] }, X - 8);
          glasses(g, h.x + 4, h.y + 1);
          book(g, X + 23, GROUND - 9, i === 1 ? 1 : i === 2 ? 2 : 0);
          drip(g, h, i);
        }),
      );
    case "running":
      return [0, 1, 2].map((i) =>
        frame([260, 80, 200][i], (g) => {
          const down = i > 0;
          nail(g, X + 26, GROUND - 5, down);
          const h = stand(g, { coat, eye: eye(), head: [down ? 1 : 0, down ? 8 : 0] }, X - 4);
          hammer(g, h.x + 12, h.y + 3, down);
          hardHat(g, h.x - 2, h.y - 4);
          drip(g, h, i);
        }),
      );
    case "browsing":
      return [0, 1, 2, 1].map((s) =>
        frame(s === 1 ? 300 : 900, (g) => {
          const h = stand(g, { coat, wing: "type", head: [s - 1, s === 2 ? -1 : 0] }, X - 2);
          binoculars(g, h.x + 6, h.y);
          drip(g, h, s);
        }),
      );
    // A letter in his beak, on its way.
    case "syncing":
      return [0, 1].map((i) =>
        frame(i ? 200 : 1400, (g) => {
          const h = stand(g, { coat, eye: "open", head: [0, i] }, X - 4);
          letter(g, h.x + 12, h.y + 5);
        }),
      );
    case "offline":
      return [0, 1, 2].map((i) =>
        frame(180, (g) => {
          rain(g, i, 6, 72, 17, GROUND - 3, [20, 54]);
          umbrella(g, X - 1, 17, GROUND - 3);
          stand(g, { coat, legs: "sit", eye: "up", ruffled: false }, X - 2);
        }),
      );
    case "update":
      return [0, 1].map((i) =>
        frame(i ? 260 : 1200, (g) => {
          parcel(g, X - 1, GROUND - 11);
          stand(g, { coat, legs: "sit", eye: i ? "happy" : "open", head: [0, i ? 1 : 0] }, X - 6, 12);
        }),
      );
    case "idle":
      return [0, 1].map((i) => frame(i ? 120 : 2200, (g) => drip(g, stand(g, { coat, eye: i ? "shut" : eye() }, X), i)));
    case "walk":
      return [0, 1, 2, 3].map((i) => frame(130, (g) => void stand(g, { coat, eye: eye(), legs: (["a", "stand", "b", "stand"] as const)[i], head: [i % 2 ? 2 : 0, 0] }, X)));
    case "peck":
      return [0, 1, 2, 1].map((s) => frame([260, 90, 120][s], (g) => void stand(g, { coat, eye: eye(), head: [[0, 3, 5][s], [0, 8, 15][s]] }, X)));
    case "preen":
      return [0, 1].map((i) => frame(220, (g) => void stand(g, { coat, preen: true, head: [-3, 5 + i] }, X)));
    case "look":
      return [frame(900, (g) => void stand(g, { coat, eye: "up", head: [0, -1] }, X))];
    case "sleep":
      return [0, 1, 2].map((i) =>
        frame(900, (g) => {
          const h = stand(g, { coat, legs: "sit", eye: "shut", head: [-1, 4 + (i % 2)] }, X);
          const line = "#24262E";
          const z = o.turned ? "Z" : "z";
          for (const [k, [dx, dy]] of ([[13, -5], [20, -13]] as const).entries())
            if (i > k) {
              for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) text(g, z, h.x + dx + ax, h.y + dy + ay, line);
              text(g, z, h.x + dx, h.y + dy, "#FFFFFF");
            }
        }),
      );
    case "held":
      return [0, 1].map((i) => frame(140, (g) => void stand(g, { coat, legs: i ? "a" : "b", eye: "wide", wing: i ? "mid" : "fold" }, X, 8)));
    case "flutter":
      return [0, 1, 2, 1].map((s) => frame(70, (g) => void stand(g, { coat, legs: "none", eye: "wide", wing: (["up", "mid", "down"] as const)[s] }, X, 8)));
  }
}

export const POSES: PoseName[] = ["needs-you", "error", "handoff", "limit", "finished", "agents", "typing", "reading", "running", "browsing", "message", "fixing", "syncing", "offline", "update", "idle", "walk", "peck", "preen", "look", "sleep", "held", "flutter"];
