// Percy calls you: your phone rings until you answer, decline or don't come to it. Whether something is
// worth a call is his to say, and what he does after one you didn't take, too; here it only rings, and
// what became of it is told as it was. The call itself is one like any other (calls.ts).
import { randomUUID } from "node:crypto";
import type { NotAnswered } from "../../percy/calls.ts";

/** Your phone rings this long. */
export const RING_MS = 40_000;
/** Picked up in the last second, it takes a phone this long at most to say so. */
export const SLACK_MS = 12_000;
/** You pressed "Answer": the app may have to start first. */
export const PICKED_MS = 45_000;
/** You call back this soon after: it is still that call. */
export const STILL_MS = 2 * 60_000;

/** Why he calls, as it shows while it rings; and what he wants to say. */
export interface Matter {
  why: string;
  tell: string;
}
export interface Ringing extends Matter {
  id: string;
  at: number;
}
/** What a phone says of a ring. */
export type RingWord = "ringing" | "answer" | "decline" | "busy";
export const RING_WORDS: readonly string[] = ["ringing", "answer", "decline", "busy"] satisfies RingWord[];

export interface RingDeps {
  now(): number;
  /** To every phone that can ring; how many it went to. */
  send(r: Ringing): number;
  /** It stops ringing. `taken`: you have dealt with it (on another phone, say), so none of them shows a missed call. */
  hush(id: string, taken: boolean): void;
  /** It came to nothing. `rang`: a phone said that it was ringing. */
  over(r: Ringing, how: NotAnswered, rang: boolean): void;
  changed(): void;
}

export class Ring {
  private r: (Ringing & { rang: boolean; picked: boolean }) | null = null;
  private last: Ringing | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(private d: RingDeps) {}

  get now(): { id: string; at: number } | null {
    return this.r && { id: this.r.id, at: this.r.at };
  }

  /** False: there is no phone to ring. */
  start(m: Matter): boolean {
    if (this.r) return false;
    const r = (this.r = { ...m, id: randomUUID(), at: this.d.now(), rang: false, picked: false });
    this.last = null;
    if (!this.d.send(r)) {
      this.r = null;
      return false;
    }
    this.wait(RING_MS + SLACK_MS);
    this.d.changed();
    return true;
  }

  heard(id: string, what: RingWord) {
    const r = this.r;
    if (!r || r.id !== id) return;
    r.rang ||= what !== "busy";
    if (what === "decline") this.end("declined");
    else if (what === "busy") this.end("busy");
    else if (what === "answer" && !r.picked) {
      r.picked = true;
      this.d.hush(id, true);
      this.wait(PICKED_MS);
    }
  }

  /** You are on the line, or about to be: what he calls about. Null: you are the one who calls. */
  matter(): Matter | null {
    const r = this.r ?? (this.last && this.d.now() - this.last.at < RING_MS + STILL_MS ? this.last : null);
    return r && { why: r.why, tell: r.tell };
  }
  /** The call is there. */
  answered() {
    this.last = null;
    const r = this.clear();
    if (r) this.d.hush(r.id, true), this.d.changed();
  }
  /** You picked up, and it didn't come to a call. */
  failed() {
    if (this.r) this.end("failed");
  }
  /** He is switched off, or may not call any more. */
  stop() {
    const r = this.clear();
    if (r) this.d.hush(r.id, true);
  }

  private wait(ms: number) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.end(this.r?.picked ? "failed" : "missed"), ms);
    this.timer.unref?.();
  }
  private clear() {
    const r = this.r;
    this.r = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    return r;
  }
  private end(how: NotAnswered) {
    const r = this.clear();
    if (!r) return;
    this.d.hush(r.id, how === "declined" || how === "failed");
    // (Declined is declined: calling back then is a call of your own.)
    this.last = how === "missed" || how === "failed" ? r : null;
    this.d.over(r, how, r.rang);
    this.d.changed();
  }
}
