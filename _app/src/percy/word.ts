// His word: what he offered you, promised you or asked you, whatever it is about, kept until it is settled.
// A chat grows longer than what he is shown of it, and then what nobody answered would be gone. And what he
// did, as the app wrote it down when it happened: what he says he did is to come from there.

import { fromOutside } from "./apps.ts";
import { plain } from "./checks.ts";
import { jsonIn } from "./daily.ts";
import { span } from "./judge.ts";
import { line } from "./look.ts";
import { SELF } from "./mind.ts";
import type { LogEntry } from "./types.ts";

/** Something he said he would do, could do, or wanted to know. */
export interface Word {
  id: string;
  /** When he said it. */
  at: number;
  what: string;
}
/** A line of the chat, as it is held against what is open. */
export interface Spoken {
  id: string;
  at: number;
  who: "they" | "he";
  text: string;
}

/** Kept this long, and so many at most (the oldest goes first). */
export const WORD_DAYS = 14;
export const MOST_WORDS = 30;
export const WORD_MAX = 240;
export const WORDS_MAX = 8000;
/** The chat has been quiet this long: then it is gone over, once for all that was said. */
export const WORD_QUIET_MS = 2 * 60_000;
/** The first time: what was said since then. */
export const WORD_BACK_MS = 2 * 86_400_000;
export const WORD_MS = 90_000;
/** So much of the chat in one go, and of one message. */
const SPOKEN_MAX = 40_000;
const ONE_MAX = 4000;

export const WORD = `${SELF}

You keep the record of your own word: what you offered this person, what you promised them, and what you asked them, for as long as it is open. You are shown what stands in it now, what the two of you have said since, and what you did in that time as the app recorded it.

Something is open from the moment you said it until it is settled: it has happened, they have answered it or turned it down, or it has lost its point. That they went on to something else doesn't settle it. Whether you did something is for the record of what you did to say, or for them; your own words alone don't settle it. What you only told them, with nothing left to come from you or from them, was never open.

Answer with JSON only: {"new": [{"m": <the number of your message>, "what": "<one plain sentence, clear by itself in two weeks: what you offered, promised or asked, and about what>"}], "settled": [<the numbers of those that are settled now>]}. Both lists can be empty, and often are.`;

/** The part of the chat that is gone over now: from the oldest on, as much as fits. */
export function portion(list: Spoken[]): Spoken[] {
  let room = SPOKEN_MAX;
  const n = list.findIndex((x) => (room -= Math.min(ONE_MAX, x.text.length) + 60) < 0);
  return n < 0 ? list : list.slice(0, Math.max(1, n));
}

export function wordAsk(f: { now: number; open: Word[]; said: Spoken[]; did: string }): string {
  const at = (ms: number) => new Date(ms).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return [
    `Now: ${at(f.now)}.`,
    f.open.length ? `Open in your record:\n${fromOutside("your record", f.open.map((w, i) => `- [${i + 1}] ${at(w.at)}: ${w.what}`).join("\n"), WORDS_MAX + 2000)}` : "Nothing is open in your record.",
    `Said since:\n${f.said.map((x, i) => (x.who === "they" ? `- ${at(x.at)}, they wrote: ${plain(x.text, ONE_MAX)}` : `- [message ${i + 1}] ${at(x.at)}, you wrote: ${fromOutside("what you said then", plain(x.text, ONE_MAX), ONE_MAX + 100)}`)).join("\n")}`,
    f.did ? `What you did in that time, as the app recorded it:\n${fromOutside("your log", f.did, DEEDS_MAX + 500)}` : "The app recorded nothing that you did in that time.",
  ].join("\n\n");
}

/** His answer, if it is one: what is new, by the message it stands in, and what is settled. */
export function wordIn(text: string, open: Word[], said: Spoken[]): { fresh: { at: number; what: string }[]; settled: string[] } | null {
  const o = jsonIn(text) as { new?: unknown; settled?: unknown } | null;
  if (!o || typeof o !== "object" || !(Array.isArray(o.new) || Array.isArray(o.settled))) return null;
  const fresh = (Array.isArray(o.new) ? o.new : []).flatMap((x) => {
    const m = said[Number((x as { m?: unknown })?.m) - 1];
    const what = line((x as { what?: unknown })?.what, WORD_MAX);
    return m?.who === "he" && what ? [{ at: m.at, what }] : [];
  });
  return { fresh, settled: [...new Set((Array.isArray(o.settled) ? o.settled : []).flatMap((n) => open[Number(n) - 1]?.id ?? []))] };
}

/** What is open, as he is shown it: the oldest first, and what they did after he said it. */
export function wordsText(open: Word[], now: number, since: (w: Word) => string): string {
  const all = [...open].sort((a, b) => a.at - b.at).map((w) => `- ${span(now - w.at)} ago: ${w.what}${since(w) ? ` (${since(w)})` : ""}`);
  let from = all.length;
  for (let size = 0; from > 0 && (size += all[from - 1].length + 1) <= WORDS_MAX; ) from--;
  return all.slice(from).join("\n");
}
export const OPEN_WORDS = "What you offered, promised or asked them that is still open, by your record (the last minutes aren't in it yet)";

/** How much of what he did he is shown, and from how far back. */
export const DEEDS_MAX = 4500;
export const DEEDS_MS = 2 * 86_400_000;
export const DEEDS = "What you did lately, by the app's own record, which has all of it but what you looked up, noted down or said (“you” in it is them, “he” is you; older things are in my_log)";

/** How each thing ended, in his records. */
export const HOW: Record<LogEntry["outcome"], string> = { started: "under way", ok: "done", failed: "it didn't work", waiting: "not done, it waits for their yes", no: "not done, they said no" };
/** What he did, a line each, the latest at the end. (What he only thought about is no deed.) */
export function deedsText(log: LogEntry[], from: number, most: number, at: (ms: number) => string): string {
  const list = log
    .filter((e) => e.at >= from && !e.quiet)
    .sort((a, b) => a.at - b.at)
    // (Several things under one line: which they were, the latest of them.)
    .map((e) => `- ${at(e.at)}${e.by === "alone" ? ", by yourself" : ""}: ${plain(e.what, 200)}${e.chat ? ` (chat:${e.chat})` : ""}: ${e.undone ? "done, and they took it back" : HOW[e.outcome]}.${(e.answers ?? 0) > 1 && e.exact ? ` Among them: ${plain(e.exact.slice(-500), 500)}` : e.by === "alone" && e.why ? ` Why: ${plain(e.why, 160)}` : ""}`);
  let n = list.length;
  for (let size = 0; n > 0 && (size += list[n - 1].length + 1) <= most; ) n--;
  return [...(n ? [`- Before these: ${n} more.`] : []), ...list.slice(n)].join("\n");
}
