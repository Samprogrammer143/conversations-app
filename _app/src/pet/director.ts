// Turns the state (state.ts) into a scene: what he does with his feet and wings while he shows
// it, and the small things he does when there is nothing to show. No Electron here either.

import type { PoseName, PoseOptions } from "./poses.ts";
import type { View } from "./state.ts";
import { Walker } from "./walk.ts";

export interface Scene extends PoseOptions {
  /** Null: nothing to show yet. */
  pose: PoseName | null;
  /** Drawn turned round. */
  flip: boolean;
}

export interface Point {
  x: number;
  y: number;
}

/** These have no words or props on one side, so they can face the way he goes. */
const TURNS = new Set<PoseName>(["idle", "walk", "peck", "preen", "look", "sleep", "held", "flutter", "syncing"]);
const FRAME_MS = 33;
const NEAR = 240;
/** Between two of the small things he does before he falls asleep. */
const QUIET_MS = 12_000;
/** Between two short walks, when he mostly sleeps. */
const STROLL_MS = 3 * 60_000;

export class Director {
  view: View | null = null;
  hovered = false;
  private act: { pose: PoseName; until: number } | null = null;
  private nextAct = 0;

  constructor(
    readonly walker: Walker,
    private random: () => number = Math.random,
  ) {}

  show(v: View, now: number) {
    const before = this.view;
    this.view = v;
    const w = this.walker;
    if (v.state !== "idle") {
      this.act = null;
      w.stop();
    } else if (before?.state !== "idle" || before.asleep !== v.asleep) {
      this.act = null;
      this.nextAct = now + (v.asleep ? STROLL_MS * (1 + this.random()) : QUIET_MS);
    }
    if (w.calm && w.move !== "held") w.land();
  }

  pickUp(x: number, up: number) {
    this.act = null;
    this.walker.hold(x, up);
  }

  /** `cursor`: from the middle of his feet. */
  tick(ms: number, now: number, cursor: Point | null) {
    const w = this.walker;
    w.step(ms);
    if (this.act && now >= this.act.until) this.act = null;
    if (w.calm || w.move !== "still" || this.act || this.view?.state !== "idle") return;
    const near = !!cursor && Math.abs(cursor.x) < NEAR && Math.abs(cursor.y) < NEAR * 1.5;
    if (this.hovered) {
      if (cursor && !this.view.asleep) w.face(w.x + cursor.x);
      this.nextAct = Math.max(this.nextAct, now + 1500);
      return;
    }
    if (now < this.nextAct) return;
    const stroll = () => w.walkTo(w.x + (this.random() < 0.5 ? -1 : 1) * (30 + this.random() * 90));
    if (this.view.asleep) {
      stroll();
      this.nextAct = now + STROLL_MS * (1 + this.random());
      return;
    }
    const r = this.random();
    if (near && r < 0.7) {
      w.face(w.x + cursor!.x);
      this.act = { pose: "look", until: now + 1800 };
    } else if (r < 0.5) stroll();
    else if (r < 0.75) this.act = { pose: "peck", until: now + 1130 };
    else if (r < 0.9) this.act = { pose: "preen", until: now + 1760 };
    else this.act = { pose: "look", until: now + 900 };
    this.nextAct = now + QUIET_MS * (1 + 2 * this.random());
  }

  /** How long nothing needs to be worked out (ms), so he costs nothing while he stands still. */
  wait(now: number): number | null {
    if (this.walker.move === "held") return 16;
    if (this.walker.moving) return FRAME_MS;
    const at = [this.act?.until, this.view?.state === "idle" && !this.walker.calm ? this.nextAct : null].filter((t): t is number => typeof t === "number");
    return at.length ? Math.max(FRAME_MS, Math.min(...at) - now) : null;
  }

  scene(): Scene {
    const v = this.view;
    const w = this.walker;
    const pose = !v ? null : this.poseNow(v);
    const { coat, to, tired, time, agents } = v ?? {};
    const flip = !!pose && TURNS.has(pose) && w.left;
    return { pose, coat, to, tired, time, agents, flip, turned: pose === "sleep" && flip };
  }

  private poseNow(v: View): PoseName | null {
    switch (this.walker.move) {
      case "held":
        return "held";
      case "fall":
        return "flutter";
      case "walk":
        return "walk";
      default:
        return v.state === "idle" && !v.asleep ? (this.act?.pose ?? "idle") : v.pose;
    }
  }
}
