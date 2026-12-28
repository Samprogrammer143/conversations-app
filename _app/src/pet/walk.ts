// Where Percy is: standing in an empty stretch of the taskbar, or on its top edge, walking along it,
// held by the cursor, fluttering down. Rectangles and time only, in Electron's units (DIP).

import { STAGE_H, STAGE_W } from "./poses.ts";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface Screen {
  id: number;
  bounds: Rect;
  /** Without the taskbar. A taskbar that hides itself takes no room, so this is then the whole screen. */
  work: Rect;
  scale: number;
  primary: boolean;
  /** The longest stretch of its taskbar with nothing on it. */
  gap?: Rect;
}

/** The line he stands on: in the taskbar, on its top edge, or the screen's bottom when it is at a side or hidden. */
export interface Ground {
  screen: number;
  left: number;
  right: number;
  y: number;
  /** In the taskbar, so he covers nothing of an app. */
  inside?: boolean;
}
/** How far he stands off the screen's edge, in the taskbar. */
const FEET = 3;
const ROOM_W = 160;
const ROOM_H = 40;
/** Small, he fits in the taskbar, where there is room for him. Larger, he stands on it. */
export function groundOf(s: Screen, size: Size = "medium"): Ground {
  const edge = s.work.y + s.work.height;
  const g = s.gap;
  if (size === "small" && g && g.width >= ROOM_W && g.height >= ROOM_H && g.y >= edge - 1) return { screen: s.id, left: g.x, right: g.x + g.width, y: g.y + g.height - FEET, inside: true };
  return { screen: s.id, left: s.work.x, right: s.work.x + s.work.width, y: edge };
}

/** The screen you chose, or the main one when it isn't connected. */
export const chosenScreen = (screens: Screen[], want: number | null): Screen | undefined => screens.find((s) => s.id === want) ?? screens.find((s) => s.primary) ?? screens[0];

/** The screen a point is on, or the nearest one. */
export function screenAt(screens: Screen[], x: number, y: number): Screen | undefined {
  const far = ({ bounds: b }: Screen) => Math.hypot(Math.max(b.x - x, 0, x - b.x - b.width), Math.max(b.y - y, 0, y - b.y - b.height));
  return [...screens].sort((a, b) => far(a) - far(b))[0];
}

export type Size = "small" | "medium" | "large";
const PER_PIXEL: Record<Size, number> = { small: 1.6, medium: 2, large: 3 };

/** Screen pixels to one art pixel: always a whole number, so he is never blurred. (Small is rounded down: he has to fit.) */
export const pixelSize = (size: Size, scale: number) => Math.max(1, Math[size === "small" ? "floor" : "round"](PER_PIXEL[size] * scale));

/** The size of his window. Rounded up: the page puts the drawing on its bottom edge. */
export function stageSize(size: Size, scale: number): { width: number; height: number } {
  const px = pixelSize(size, scale);
  return { width: Math.ceil((STAGE_W * px) / scale), height: Math.ceil((STAGE_H * px) / scale) };
}

export type Move = "still" | "walk" | "held" | "fall";

const WALK_SPEED = 26;
const FALL_SPEED = 170;

/** x: the middle of his stage. up: how far his feet are off the ground. */
export class Walker {
  ground: Ground;
  x: number;
  up = 0;
  /** Looks left (the drawings look right). */
  left = false;
  move: Move = "still";
  /** Windows asks for less motion: he is simply there, or not. */
  calm = false;
  private half: number;
  private goal = 0;

  constructor(ground: Ground, width: number, x?: number) {
    this.ground = ground;
    this.half = width / 2;
    this.x = this.inside(x ?? ground.left + (ground.right - ground.left) * 0.88);
  }

  private inside(x: number) {
    const min = this.ground.left + this.half;
    const max = this.ground.right - this.half;
    return max < min ? (min + max) / 2 : Math.min(max, Math.max(min, x));
  }

  /** The taskbar moved, a screen changed, or his size did: he stays as near as he can to where he was. */
  place(ground: Ground, width = this.half * 2) {
    const same = ground.screen === this.ground.screen;
    const part = (this.x - this.ground.left) / Math.max(1, this.ground.right - this.ground.left);
    this.ground = ground;
    this.half = width / 2;
    if (this.move === "held") return;
    // On his way there: he goes on, to where there is room now.
    if (same && this.moving) {
      this.goal = this.inside(this.goal);
      return;
    }
    this.x = this.inside(same ? this.x : ground.left + part * (ground.right - ground.left));
    this.goal = this.inside(this.goal);
  }

  get moving() {
    return this.move !== "still";
  }

  walkTo(x: number) {
    if (this.calm || (this.move !== "still" && this.move !== "walk")) return;
    this.goal = this.inside(x);
    if (Math.abs(this.goal - this.x) < 1) return;
    this.left = this.goal < this.x;
    this.move = "walk";
  }

  /** Something to show here: he stops where he is (once he is where he may stand). */
  stop() {
    if (this.move === "walk" && Math.abs(this.inside(this.x) - this.x) < 1) this.move = "still";
  }

  face(x: number) {
    if (this.move === "still") this.left = x < this.x;
  }

  hold(x: number, up: number) {
    this.move = "held";
    this.x = x;
    this.up = up;
  }

  /** Let go, over this ground: he flutters down, to the side if he can't stand right below. */
  drop(ground: Ground) {
    if (this.move !== "held") return;
    const feet = this.ground.y - this.up;
    this.ground = ground;
    this.goal = this.inside(this.x);
    this.up = Math.max(0, ground.y - feet);
    const aside = Math.abs(this.goal - this.x) >= 1;
    if (this.calm || (!this.up && !aside)) return this.land();
    if (aside) this.left = this.goal < this.x;
    this.move = this.up ? "fall" : "walk";
  }

  /** At once on his feet (less motion was switched on). */
  land() {
    this.x = this.inside(this.x);
    this.up = 0;
    this.move = "still";
  }

  /** `ms` later. True while he goes on moving. */
  step(ms: number): boolean {
    const s = Math.min(ms, 200) / 1000;
    if (this.move === "walk") {
      const by = WALK_SPEED * s;
      const left = this.goal - this.x;
      if (Math.abs(left) <= by) {
        this.x = this.goal;
        this.move = "still";
      } else this.x += Math.sign(left) * by;
    } else if (this.move === "fall") {
      const by = FALL_SPEED * s;
      this.x += (this.goal - this.x) * Math.min(1, by / this.up);
      this.up -= by;
      if (this.up <= 0) {
        this.x = this.goal;
        this.up = 0;
        this.move = "still";
      }
    }
    return this.moving;
  }

  /** Where his window goes. */
  bounds(size: { width: number; height: number }): Rect {
    return { x: Math.round(this.x - size.width / 2), y: Math.round(this.ground.y - this.up - size.height), ...size };
  }
}
