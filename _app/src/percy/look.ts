// What Percy keeps an eye on, and the quiet time in which he steps back. The list is his own: what is
// on it, why, where he looks and how often are his words and his choice. In here is only what he is
// told at those two moments, how his answer is read, and the few mechanical limits, which he hears of
// only when he reaches one. As in mind.ts there are no cases, no examples and no numbers in the prompts.

import { fromOutside } from "./apps.ts";
import { plain } from "./checks.ts";
import { jsonIn } from "./daily.ts";
import { span } from "./judge.ts";
import { SELF } from "./mind.ts";
import { EYES_MAX, NOTE_MAX } from "./note.ts";

/** What was put away without him, as he steps back: so many of them, in so many letters. */
export const PAST_SHOWN = 12;
const PAST_SHOWN_MAX = 9000;
import { hideSecrets } from "./policy.ts";
import type { Eye } from "./types.ts";

/** At most this many at a time, and none more often than this (minutes). */
export const MOST_EYES = 12;
export const LEAST_EVERY = 10;
/** Rarer than this is no regular look any more. */
export const LONGEST_EVERY = 30 * 24 * 60;
export const LOOK_MS = 3 * 60_000;
export const STEP_MS = 9 * 60_000;
/** What he may use his tools for: so many times in a look, and in stepping back. */
export const LOOK_CALLS = 12;
export const STEP_CALLS = 40;
/** The first time, when all of it is new to him. (What he writes down for himself is never counted.) */
export const FIRST_CALLS = 70;
export const YOU_REMOVED = "You removed it";

/** "Every 30 min", "Hourly", "Every 3 hours", "Daily", "Every 3 days" */
export function often(every: number): string {
  if (every < 60) return `Every ${every} min`;
  const hours = Math.round(every / 60);
  if (hours < 24) return every % 60 && every < 120 ? `Every ${every} min` : hours === 1 ? "Hourly" : `Every ${hours} hours`;
  if (hours < 48 && hours !== 24) return `Every ${hours} hours`;
  const days = Math.round(hours / 24);
  return days === 1 ? "Daily" : `Every ${days} days`;
}

/** His list, a line each. `ids`: what he calls them by when he changes one. */
export function eyesText(list: Eye[], now: number, ids = false): string {
  return list
    .map((e, i) => {
      const id = ids ? `[e${i + 1}] ` : "";
      if (e.state === "stopped") return `- ${id}${e.what}. Stopped ${span(now - (e.stopped?.at ?? now))} ago: ${plain(e.stopped?.why === YOU_REMOVED ? "they took it off your list" : (e.stopped?.why ?? ""), 200)}`;
      const found = e.found && e.lastAt ? ` ${span(now - e.lastAt)} ago you found: ${plain(e.found, 300)}${e.thought ? ` You had expected: ${plain(e.thought, 240)}` : ""}` : " Not looked at yet.";
      return `- ${id}${e.what} (${often(e.every).toLowerCase()}).${ids ? ` Why: ${plain(e.why, 240)}${e.how ? ` Where: ${plain(e.how, 240)}` : ""}` : ""}${found}`;
    })
    .join("\n");
}

// ------------------------------------------------------------ a look

export const LOOK = `${SELF}

Nobody has asked you anything just now. One of the things you keep an eye on has come round again. Use your tools to see how it really is now, and look no further than that takes. Never guess: what you couldn't see, say you couldn't see. You only look, and only you read your answer.

Your notebook is for what you want to think over: later you go through it with everything else you know about them, and decide then whether they need to hear of it. So put a fact there when what you see is not as someone who cares about this would want it, or when it has changed in a way that matters to them. When all is as it should be, or you have noted it already and nothing is new, leave the notebook alone.

Hold what you see against what you had expected to see. Where the two part, something is going on that you hadn't understood, and that is worth your attention, now and in how soon you look again; what goes on just as you thought it would can be left to itself for longer.

Answer with JSON only: {"found": "<how it is now, in one or two plain sentences>", "note": "<the fact for your notebook, clear by itself>" or null, "expect": "<what you expect to see the next time, in one plain sentence>", "every": <minutes between looks, when another rhythm would suit it better> or null, "stop": "<why this needs no more looking>" or null}`;

export function lookAsk(e: Eye, now: number): string {
  const before = [e.found && e.lastAt ? `${span(now - e.lastAt)} ago you found: ${e.found}` : "", e.expect ? `What you expected to find now: ${e.expect}` : "", e.noted ? `${span(now - e.noted.at)} ago you put in your notebook: ${e.noted.text}` : ""].filter(Boolean).join("\n");
  return [
    `Now: ${new Date(now).toLocaleString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" })}.`,
    [`From your own list: ${e.what}`, `Why you look: ${e.why}`, e.how ? `Where you look: ${e.how}` : "", `How often: ${often(e.every).toLowerCase()}`].filter(Boolean).join("\n"),
    before ? `The last time:\n${fromOutside("what you wrote then", before, 2000)}` : "You have not looked at it before.",
    "How is it now?",
  ].join("\n\n");
}

export interface Look {
  found: string;
  note: string | null;
  expect: string | null;
  every: number | null;
  stop: string | null;
}
/** Whole minutes, within what is possible. */
export const everyOf = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.min(LONGEST_EVERY, Math.max(LEAST_EVERY, Math.round(v))) : null);
/** What he writes for himself: one line, no keys. */
export const line = (v: unknown, max: number) => (typeof v === "string" ? hideSecrets(v).replace(/\s+/g, " ").trim().slice(0, max) : "");

/** His answer, if it is one. */
export function lookIn(text: string): Look | null {
  const o = jsonIn(text) as Record<string, unknown> | null;
  if (!o || typeof o !== "object") return null;
  const found = line(o.found, 400);
  if (!found) return null;
  return { found, note: line(o.note, 500) || null, expect: line(o.expect, 240) || null, every: everyOf(o.every), stop: line(o.stop, 240) || null };
}

// ------------------------------------------------------------ stepping back

export const STEP = `${SELF}

Nobody has asked you anything just now. You have some quiet time, and you use it to step back and look at their world as a whole. Their chats in Pigeon, their connected apps and the web are where you can see it from; it is the work and the people behind them that you want to understand.

First, bring what you know up to date. Know it the way a close colleague would: what they are working on and how it stands, what matters to them, who is involved, what they are like and how their days go. Use your tools and look for yourself. Write down only what you have seen or been told, in plain sentences that still make sense in some weeks. Change what has moved on, and put away what you no longer need in front of you: it isn't lost, you can look it up and bring it back. Where a point's end was cut off, go back to where you learned it and write it down whole. Where something was begun and isn't finished, mark it so, with whose turn it is, what you expect to happen next and by when you would know; if it is still open then, you are woken to look. Take the mark off once you see that it is done.

See, too, where things went otherwise than you had expected. You were wrong about something there: about how this goes, how long it takes, or what someone is like. What that teaches you is worth writing down.

Then look at all of it as if it were yours. What could be going wrong right now with nobody noticing? What would you want to hear of before it does harm? What deserves a regular look, and how often does it really change? That is what your list of things to keep an eye on is for. Everything on it must be something your tools can truly show you, and every look costs them something, so keep the list short and honest. Drop what no longer matters and say why. Leaving it as it is, or empty, is as good an answer as any.

What you come across on the way and want to think over goes into your notebook; you get to it afterwards. You are not writing to them now, and you change nothing but your own records.

Your answer, once you are done, is itself the line in your log: one plain sentence that says what you changed, and why.`;

export interface StepFacts {
  now: number;
  may: string;
  /** When he last did this (null: never). */
  last: number | null;
  known: string;
  /** How many points he has in front of him, and how many have room there. */
  room: string;
  /** What was put away without him since the last time. */
  past: string;
  eyes: string;
  chats: string;
  apps: string;
  rhythm: string;
  /** The chats that are older than those in the list. */
  older: number;
  /** So many times he can look something up now. */
  looks: number;
  /** How he can reach them when they are away, and whether this PC stays awake. */
  reach: string;
}
export function stepAsk(f: StepFacts): string {
  return [
    `Now: ${new Date(f.now).toLocaleString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" })}. ${f.last ? `You last stepped back ${span(f.now - f.last)} ago.` : "You have never stepped back before: you are only getting to know them."} ${f.may}`,
    f.known ? `What you know so far:\n${fromOutside("what you know", f.known, NOTE_MAX)}` : "You have written down nothing about them yet.",
    f.room,
    f.past ? `Put away since then, without you having decided it. Bring back what you need in front of you:\n${fromOutside("what you put away", f.past, PAST_SHOWN_MAX)}` : "",
    f.eyes ? `What you keep an eye on, and what you stopped looking at lately:\n${fromOutside("your list", f.eyes, EYES_MAX)}` : "You keep an eye on nothing yet.",
    f.chats ? `Their chats, the latest first:\n${fromOutside("the chats' names", f.chats, 18_000)}${f.older ? `\nThey have ${f.older} more that are older.` : ""}` : "They have no chats here.",
    f.apps ? `Their connected apps:\n${fromOutside("the apps' names", f.apps, 2000)}` : "No app of theirs is connected.",
    f.rhythm ? `When they have been at their PCs lately:\n${f.rhythm}` : "",
    f.reach,
    `You can look something up ${f.looks} times now. What you write down for yourself isn't counted.`,
  ]
    .filter(Boolean)
    .join("\n\n");
}
