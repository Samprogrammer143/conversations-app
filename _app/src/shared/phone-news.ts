// What a phone is told about: chats that finished or stopped, and what a push to it says.
// The PC keeps the list (main/remote/phone-news.ts); the phone shows it under "Needs you".

import type { WidgetUsage } from "./plan-limits";

export type NewsKind = "finished" | "stopped" | "limit";
export interface PhoneNews {
  /** One a chat: its newest. */
  chat: string;
  kind: NewsKind;
  title: string;
  /** What it ended with, in a line. */
  line: string;
  at: number;
  /** (limit) When the plan has room again. */
  until?: number | null;
}

/** What a phone wants to be told about (Settings > Notify me when). */
export type WantKey = "finished" | "question" | "approval" | "joining" | "percy";
export type PhoneWants = Record<WantKey, boolean>;
export const DEFAULT_WANTS: PhoneWants = { finished: true, question: true, approval: true, joining: true, percy: true };

/** One notification, as the PC sends it (sealed) and the phone's own code shows it. */
export interface PhonePush {
  kind: WantKey;
  /** One of the same tag takes the place of the one before; `clear` takes it away. */
  tag: string;
  /** A chat's title, a PC's name or "Percy". */
  title: string;
  text: string;
  at: number;
  /** The PC it comes from, and where tapping it goes. */
  device?: string;
  chat?: string;
  percy?: string;
}

/** Percy calls you: it rings for `ms`. */
export interface PhoneRing {
  k: "ring";
  id: string;
  at: number;
  ms: number;
  /** Why, in his words ("": you don't want it shown). */
  why: string;
  /** The PC that calls, and where the phone's own code says "decline", without the app (relay/src/index.ts). */
  device?: string;
  say?: string;
}
/** It stops. `taken`: not a call you missed. */
export interface PhoneHush {
  k: "hush";
  id: string;
  taken: boolean;
}

/** What a PC sends a phone (over the link, or sealed as a push). */
export type PhoneMessage = PhoneRing | PhoneHush | { k: "show"; news: PhonePush } | { k: "clear"; tags: string[]; at: number } | { k: "usage"; usage: WidgetUsage[]; at: number };
