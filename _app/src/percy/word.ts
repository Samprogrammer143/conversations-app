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

/** There is room for so many. Past it he says himself which he lets go; far past it (he didn't say) the oldest go. */
export const MOST_WORDS = 30;
export const HARD_MOST = 45;
export const WORD_MAX = 240;
export const WORDS_MAX = 10_000;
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
/** Only when there are more than there is room for. */
const tooMany = (n: number) => `Your record has room for ${MOST_WORDS}, and ${n} are open. Add "let_go": [<numbers>] to your answer, with ${n - MOST_WORDS} or more of them: those this person would miss least. They stay in your log.`;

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
    f.open.length > MOST_WORDS ? tooMany(f.open.length) : "",
  ].filter(Boolean).join("\n\n");
}

/** His answer, if it is one: what is new, by the message it stands in, and what is settled. */
export function wordIn(text: string, open: Word[], said: Spoken[]): { fresh: { at: number; what: string }[]; settled: string[]; letGo: string[] } | null {
  const o = jsonIn(text) as { new?: unknown; settled?: unknown; let_go?: unknown } | null;
  if (!o || typeof o !== "object" || !(Array.isArray(o.new) || Array.isArray(o.settled))) return null;
  const fresh = (Array.isArray(o.new) ? o.new : []).flatMap((x) => {
    const m = said[Number((x as { m?: unknown })?.m) - 1];
    const what = line((x as { what?: unknown })?.what, WORD_MAX);
    return m?.who === "he" && what ? [{ at: m.at, what }] : [];
  });
  const ids = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).flatMap((n) => open[Number(n) - 1]?.id ?? []))];
  const settled = ids(o.settled);
  // (Nothing is let go while there is room.)
  return { fresh, settled, letGo: open.length > MOST_WORDS ? ids(o.let_go).filter((id) => !settled.includes(id)) : [] };
}

/** What is open, as he is shown it: the oldest first, and what they did after he said it. */
export function wordsText(open: Word[], now: number, since: (w: Word) => string): string {
  const all = [...open].sort((a, b) => a.at - b.at).map((w) => `- ${span(now - w.at)} ago: ${w.what}${since(w) ? ` (${since(w)})` : ""}`);
  let from = all.length;
  for (let size = 0; from > 0 && (size += all[from - 1].length + 1) <= WORDS_MAX; ) from--;
  return [...(from ? [`- And ${from} older.`] : []), ...all.slice(from)].join("\n");
}
export const OPEN_WORDS = "What you offered, promised or asked them that is still open, by your record (the last minutes aren't in it yet)";

/**
 * What he did, as he is shown it. It is a view of the log, and the log keeps everything for 60 days. The view
 * has a fixed room, so what is older is told more roughly and never just left out: the latest each by itself,
 * before that one line for all that belongs together, and then how much there is besides.
 */
export const DEEDS_MAX = 4500;
/** Where he thinks in his own time: that happens many times a day, and there is less to answer. */
export const DEEDS_MAX_ALONE = 2600;
export const DEEDS_MS = 7 * 86_400_000;
/** For what has no line of its own. */
const BESIDES_MAX = 420;
/** So much of the room, at most, is for the latest, each by itself (half of it where there is less). */
const EACH_MAX = 2200;
export const DEEDS = "What you did lately, by the app's own record (“you” in it is them, “he” is you; what you looked up, noted down or said isn't in it). Only the latest stand by themselves; every single thing of the last 60 days is in my_log";

/** How each thing ended, in his records. */
export const HOW: Record<LogEntry["outcome"], string> = { started: "under way", ok: "done", failed: "it didn't work", waiting: "not done, it waits for their yes", no: "not done, they said no" };
/** No answer came back, or the app closed on the way. */
export const UNSURE = "it isn't known whether it was done";
export const ended = (e: LogEntry) => (e.undone ? "done, and they took it back" : e.unsure ? UNSURE : HOW[e.outcome]);
/** When it last had something to do with this (the ordinary steps of a chat are one line for the day). */
export const lastOf = (e: LogEntry) => e.last ?? e.at;
/** Is this something he did? (What he only thought about is no deed.) */
export const isDeed = (e: LogEntry) => !e.quiet;
const many = (n: number) => (n === 1 ? "1 thing" : `${n} things`);
const size = (e: LogEntry) => Math.max(1, e.answers ?? 1);

const first = (e: LogEntry) => plain(e.what, 80).split(" ").slice(0, 2).join(" ");
/** All that belongs together in one line: how much, from when to when, and whatever didn't simply get done. */
function together(list: LogEntry[], at: (ms: number) => string, by: string): string {
  const odd = list.filter((e) => e.undone || (e.outcome !== "ok" && !e.steps));
  const [a, z] = [list[0], list.at(-1)!];
  const n = list.reduce((k, e) => k + size(e), 0);
  const name = by === "chat" ? `chat:${z.chat}` : by;
  const when = at(a.at) === at(lastOf(z)) ? at(a.at) : `${at(a.at)} to ${at(lastOf(z))}`;
  return `- ${when}, ${name}: ${many(n)}${n > 1 ? ", the last of them" : ""}: ${plain(z.what, 90)}${odd.length ? `. Not simply done: ${odd.slice(-3).map((e) => `${plain(e.what, 70)} (${ended(e)})`).join("; ")}${odd.length > 3 ? `; and ${odd.length - 3} more` : ""}` : "; all done"}.`;
}

export function deedsText(log: LogEntry[], from: number, most: number, at: (ms: number) => string): string {
  const list = log.filter((e) => lastOf(e) >= from && isDeed(e)).sort((a, b) => lastOf(a) - lastOf(b));
  const each = list.map((e) => `- ${at(lastOf(e))}${e.by === "alone" ? ", by yourself" : ""}: ${plain(e.what, 160)}${e.chat ? ` (chat:${e.chat})` : ""}: ${ended(e)}.${size(e) > 1 && e.exact ? ` Among them: ${plain(e.exact.slice(-400), 400)}` : e.by === "alone" && e.why ? ` Why: ${plain(e.why, 100)}` : ""}`);
  const room = (k: number) => {
    let n = each.length;
    for (let used = 0; n > 0 && (used += each[n - 1].length + 1) <= k; ) n--;
    return n;
  };
  // (All of it fits: then nothing is put together.)
  if (!room(most)) return each.join("\n");
  const n = room(Math.min(EACH_MAX, most / 2));
  const before = list.slice(0, n);
  const chats = new Map<string, number>();
  for (const e of before) if (e.chat) chats.set(e.chat, (chats.get(e.chat) ?? 0) + 1);
  // (By the chat it was for; else by the app or the page; else by what kind of thing it was.)
  const groups = new Map<string, { by: string; list: LogEntry[] }>();
  for (const e of before) {
    const [key, by] = e.chat && chats.get(e.chat)! > 1 ? [`c:${e.chat}`, "chat"] : e.of ? [`o:${e.of}`, e.of] : [`w:${first(e)}`, `“${first(e)} …”`];
    const g = groups.get(key);
    if (g) g.list.push(e);
    else groups.set(key, { by, list: [e] });
  }
  const lines = [...groups.values()].sort((a, b) => lastOf(a.list.at(-1)!) - lastOf(b.list.at(-1)!)).map((g) => ({ text: together(g.list, at, g.by), ...g }));
  let k = lines.length;
  for (let used = each.slice(n).reduce((x, t) => x + t.length + 1, 0) + BESIDES_MAX; k > 0 && (used += lines[k - 1].text.length + 1) <= most; ) k--;
  // (What has no line of its own: how much there is of what, the most first.)
  const left = lines.slice(0, k).map((l) => ({ ...l, n: l.list.reduce((x, e) => x + size(e), 0) })).sort((a, b) => b.n - a.n);
  const all = left.reduce((x, l) => x + l.n, 0);
  const named: string[] = [];
  for (const l of left) {
    const t = `${l.by === "chat" ? `chat:${l.list[0].chat}` : l.by} (${l.n})`;
    if ([...named, t].join(", ").length > BESIDES_MAX - 130) break;
    named.push(t);
  }
  return [...(left.length ? [`- Besides, since ${at(Math.min(...left.map((l) => l.list[0].at)))}: ${all} more, for which see my_log: ${named.join(", ")}${named.length < left.length ? " and others" : ""}.`] : []), ...lines.slice(k).map((l) => l.text), ...each.slice(n)].join("\n");
}

/** His log, looked through: the latest that fits these words, this chat and this time, and what there is besides. */
export function logText(log: LogEntry[], q: { words?: string; chat?: string | null; before?: number | null; unsaid?: boolean }, name: (chat: string) => string, at: (ms: number) => string): string {
  const all = log.filter((e) => (q.unsaid ? !isDeed(e) : isDeed(e))).sort((a, b) => lastOf(b) - lastOf(a));
  if (!all.length) return "Nothing yet.";
  const words = (q.words ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const fits = all.filter((e) => {
    if (q.chat && e.chat !== q.chat) return false;
    if (q.before && lastOf(e) >= q.before) return false;
    const t = words.length ? `${e.what} ${e.why} ${e.exact ?? ""} ${e.of ?? ""} ${e.chat ? name(e.chat) : ""}`.toLowerCase() : "";
    return words.every((w) => t.includes(w));
  });
  const since = `The record goes back to ${at(all.at(-1)!.at)}`;
  if (!fits.length) return `Nothing in it fits that. ${since}, and holds ${many(all.length)}. Other words may find it.`;
  const out: string[] = [];
  let used = 0;
  for (const e of fits) {
    const t = `${at(lastOf(e))}: ${plain(e.what, 300)} (${plain(e.why, 200)})${isDeed(e) ? `: ${ended(e)}` : ""}${e.exact && (words.length || size(e) > 1) ? `. Exactly: ${plain(e.exact.slice(-600), 600)}` : ""}${e.chat ? ` chat:${e.chat}` : ""}`;
    // (Never cut between two of the same moment: the next page would pass over the second.)
    if ((out.length >= LOG_LINES || (used += t.length + 1) > LOG_MAX) && lastOf(e) !== lastOf(fits[out.length - 1] ?? e)) break;
    out.push(t);
  }
  const more = fits.length - out.length;
  return `${out.join("\n")}\n${more ? `${more} more that fit are older: ask again with before ${new Date(lastOf(fits[out.length - 1])).toISOString()}. ` : "That is all that fits. "}${since}.`;
}
const LOG_LINES = 40;
const LOG_MAX = 12_000;
