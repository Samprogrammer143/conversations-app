// Your boundaries for Percy: how far he may go by himself, which apps have a limit of their own, and what
// you told him to do from now on. Three read them (you on the page, he himself, and the check that holds
// each action against them), and all three get the same sentences from here, so they can't drift apart.

import { AWAY_MAX, untilWords } from "./away.ts";
import { BROWSER } from "./browser.ts";
import type { Away, Bounds, Level, Order } from "./types.ts";

/** At most this many standing orders, and how long one may be. */
export const MOST_ORDERS = 30;
export const ORDER_MAX = 240;

type Reader = "you" | "him" | "check";
const READERS: Reader[] = ["you", "him", "check"];
const WORDS: Record<string, Record<Reader, string>> = {
  them: { you: "you", him: "them", check: "the user" },
  they: { you: "you", him: "they", check: "the user" },
  their: { you: "your", him: "their", check: "the user’s" },
};
/** "[Looks|You look|It looks] and [tells|tell|tells] {them}.", for one of the three. */
const as = (r: Reader, s: string) => s.replace(/\[([^|\]]*)\|([^|\]]*)\|([^\]]*)\]/g, (_, ...x: string[]) => x[READERS.indexOf(r)]).replace(/\{(\w+)\}/g, (_, w: string) => WORDS[w][r]);

/** `does`: what a level lets him do, also as part of the next ones ("also …"). `only`: what holds for this one alone. */
const LEVELS: { key: Level; label: string; does: string; only: string }[] = [
  { key: "watch", label: "Watch", does: "[Looks|You look|It looks] and [tells|tell|tells] {them}.", only: "[Changes|You change|It changes] nothing, and [says|say|says] what [he|you|it] would have done." },
  { key: "small", label: "Small fixes", does: "[Also fixes|You also fix|It also fixes] small things that can be undone, in {their} own stuff only.", only: "" },
  { key: "acts", label: "Acts for you", does: "[Also handles|You also handle|It also handles] routine things that reach other people or live systems, {their} way.", only: "[Asks|You ask|It asks] before anything big, new or impossible to undo." },
  { key: "full", label: "Full", does: "Anything {they} could do [yourself|themself|themselves].", only: "[He tells|You tell|It tells] {them} after." },
];
const isLevel = (v: unknown): v is Level => LEVELS.some((l) => l.key === v);

/** The rows of the page. */
export const LEVEL_ROWS = LEVELS.map((l) => ({ key: l.key, label: l.label, text: [as("you", l.does), as("you", l.only)].filter(Boolean).join(" ") }));
export const levelOf = (key: Level) => LEVEL_ROWS.find((l) => l.key === key)!;

/** What is kept, whatever it looks like: anything unclear is the narrowest. `off`: apps switched off before this page was there. */
export function cleanBounds(v: unknown, off: string[] = []): Bounds {
  const o = (v && typeof v === "object" ? v : {}) as { level?: unknown; apps?: unknown };
  const apps = o.apps && typeof o.apps === "object" && !Array.isArray(o.apps) ? Object.entries(o.apps) : [];
  return {
    level: isLevel(o.level) ? o.level : "watch",
    apps: Object.fromEntries([...apps.map(([name, l]) => [name, l === "look" ? "look" : "never"] as const), ...off.map((name) => [name, "never"] as const)]),
  };
}

const flat = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
/** An app's own limit. `near`: a chat's tools name an app a little differently ("claude_ai_Gmail"); the strictest that fits counts. */
export function limitOf(b: Bounds, app: string, near = false): "look" | "never" | null {
  const want = flat(app);
  let found: "look" | "never" | null = null;
  for (const [name, l] of Object.entries(b.apps)) {
    const its = flat(name);
    if (name !== app && !(near ? its && want.endsWith(its) : its && its === want)) continue;
    if (l === "never") return "never";
    found = l;
  }
  return found;
}

/** Only the very same sentence: "do" and "don't" are close to each other, too. */
export const sameOrder = (a: string, b: string) => flat(a) === flat(b);

const oneLine = (s: string, max: number) => s.replace(/\s+/g, " ").trim().slice(0, max);

/** The boundaries in words, for him ("you … them") or for the check ("it … the user"). */
export function boundsText(b: Bounds, orders: Order[], r: "him" | "check", away: Away | null = null): string {
  const at = LEVELS.findIndex((l) => l.key === b.level);
  // (Each level says "also": what the ones below it let him do belongs to it. The last one is everything.)
  const own = LEVELS[at];
  const level = [...(b.level === "full" ? [] : LEVELS.slice(0, at).map((l) => l.does)), own.does, own.only].filter(Boolean).map((s) => as(r, s)).join(" ");
  const you = r === "him" ? "You" : "It";
  // (In the browser there is no change that waits for a yes: only to look at is all of it.)
  const apps = Object.entries(b.apps).map(([name, l]) => `- ${JSON.stringify(oneLine(name, 100))}: ${l === "never" ? `switched off for ${r === "him" ? "you" : "it"}; neither looked at nor changed.` : name === BROWSER ? `${you.toLowerCase()} may look, and ${r === "him" ? "do" : "does"} nothing else there.` : `${you.toLowerCase()} may look; any change there needs ${as(r, "{their}")} own yes.`}`);
  return [
    `${r === "him" ? "What they let you do by yourself, as they set it" : "What the user lets the assistant do by itself, as they set it"}: ${own.label}. ${level}`,
    apps.length ? `Apps with a limit of their own:\n${apps.join("\n")}` : "",
    orders.length ? `What ${as(r, "{they}")} told ${r === "him" ? "you" : "it"} to do from now on:\n${orders.map((o) => `- ${oneLine(o.text, ORDER_MAX)}`).join("\n")}` : "",
    // (He wrote it to you, so "you" in it is you, whoever reads it.)
    away
      ? `${r === "him" ? "They are" : "The user is"} away ${away.until === null ? `until ${as(r, "{they}")} ${r === "him" ? "say they are" : "says they are"} back` : `until ${untilWords(away.until)}`}, and ${you.toLowerCase()} ${r === "him" ? "stand" : "stands"} in for them. What they told ${r === "him" ? "you" : "it"} for this time stands here in the assistant’s words to them, so “you” in it means ${r === "him" ? "them" : "the user"}:\n- ${oneLine(away.text, AWAY_MAX)}\nIt is their own word for whatever it plainly covers, for as long as they are away. How far ${you.toLowerCase()} may go otherwise is as above.`
      : "",
    `${you} can’t pay for anything, and never ${r === "him" ? "see" : "sees"} passwords or keys.`,
  ]
    .filter(Boolean)
    .join("\n");
}
