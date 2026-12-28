// The time you are away and he stands in for you: one record at most, there only because you said so in
// his chat. It is part of your boundaries in words (bounds.ts); it never lifts what is
// fixed, and it doesn't change the level. Anything can end it, as that only narrows what he may do.

import { levelOf } from "./bounds.ts";
import type { Away, Level } from "./types.ts";

/** How long what you want meanwhile may be, and how far ahead its end. */
export const AWAY_MAX = 800;
export const LONGEST_AWAY_MS = 300 * 86_400_000;

/** What is kept, whatever it looks like: anything unclear is no time away. */
export function cleanAway(v: unknown): Away | null {
  const o = (v && typeof v === "object" ? v : {}) as Partial<Record<keyof Away, unknown>>;
  if (typeof o.id !== "string" || typeof o.at !== "number" || !Number.isFinite(o.at) || typeof o.text !== "string" || !o.text.trim()) return null;
  if (o.until !== null && (typeof o.until !== "number" || !Number.isFinite(o.until))) return null;
  return { id: o.id, at: o.at, until: o.until, text: o.text };
}

const part = (ms: number, o: Intl.DateTimeFormatOptions) => new Date(ms).toLocaleString("en-GB", o);
const clock = (ms: number) => part(ms, { hour: "2-digit", minute: "2-digit" });
/** A day without a time lasts to its end. */
const wholeDay = (ms: number) => clock(ms) === "23:59";
/** "Friday 2 January", "Friday 2 January, 18:00" */
export const untilWords = (until: number) => `${part(until, { weekday: "long" })} ${part(until, { day: "numeric", month: "long" })}${wholeDay(until) ? "" : `, ${clock(until)}`}`;

/** The line under his name: the weekday within a week, else the date. */
export function awayLine(until: number | null, now: number): string {
  if (until === null) return "Standing in for you";
  const day = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
  const days = Math.round((day(until) - day(now)) / 86_400_000);
  return `Standing in for you until ${days <= 0 ? (wholeDay(until) ? "tonight" : clock(until)) : days < 7 ? part(until, { weekday: "long" }) : part(until, { day: "numeric", month: "long" })}`;
}

/** "2027-01-02" (to the end of that day) or "2027-01-02T18:00", on this PC's clock. */
export function untilOf(v: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::00)?)?$/.exec(v.trim());
  if (!m) return null;
  const [y, mo, d, h, min] = [m[1], m[2], m[3], m[4] ?? 23, m[5] ?? 59].map(Number);
  const at = new Date(y, mo - 1, d, h, min);
  return at.getMonth() === mo - 1 && at.getDate() === d && h < 24 && min < 60 ? at.getTime() : null;
}

/** What the check and the Log are shown: his sentences, and how far he may go at all. That is a fact, so it isn't his to word. */
export const awayCard = (text: string, level: Level) => (level === "watch" ? `${text}\nHe is set to Watch, so he will only look and tell you.` : `${text} Everything else stays inside ${levelOf(level).label}.`);
