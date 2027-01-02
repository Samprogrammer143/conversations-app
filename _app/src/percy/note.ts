// What Percy knows of your world: short points he writes himself when he steps back (look.ts), and what
// you tell him. What you wrote or changed yourself stays as it is, always.

import { span } from "./judge.ts";
import type { NotePoint, Open, PastPoint, Section } from "./types.ts";
import { OPEN_WITH, SECTIONS } from "./types.ts";

/** Work nobody has touched for this long is old news. (People, what matters and you don't age.) */
export const QUIET_DAYS = 30;
/** What he keeps at most: about the work, what matters and people together, and about you. */
export const MOST_POINTS = 40;
export const ABOUT_YOU = 24;
/** What comes while there is no room still goes in, up to so many more: he makes room himself when he steps back. */
export const OVER = 8;
/** A point, in letters: a whole thought. What is longer isn't cut; he is told, and says it shorter. */
export const POINT_MAX = 500;
export const EXPECT_MAX = 300;
/** All of it, as he is shown it, fits in this. */
export const NOTE_MAX = 90_000;
/** The same for the list of what he keeps an eye on. */
export const EYES_MAX = 20_000;

const simple = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
export const like = (a: string, b: string) => {
  const [x, y] = [new Set(simple(a).split(" ")), new Set(simple(b).split(" "))];
  const both = [...x].filter((w) => y.has(w)).length;
  return both / Math.max(1, Math.min(x.size, y.size)) > 0.8 && both > 1;
};
/** The same thing said again, not a longer one that says more. */
export const same = (a: string, b: string) => like(a, b) && Math.abs(simple(a).split(" ").length - simple(b).split(" ").length) < 4;

/** The sections of before, where they went. */
const WAS: Record<string, Section> = { projects: "work", decisions: "work", unfinished: "work", next: "work", goals: "matters" };
export const sectionOf = (v: unknown): Section | null => (SECTIONS.some((s) => s.key === v) ? (v as Section) : (WAS[String(v)] ?? null));

/** In the order they are shown: by section, the newest first. */
export function inOrder(points: NotePoint[]): NotePoint[] {
  const all = points.map((p) => ({ ...p, section: sectionOf(p.section) ?? "work" }));
  return SECTIONS.flatMap((s) => all.filter((p) => p.section === s.key).sort((a, b) => b.at - a.at));
}

/** From before a point had room for a whole thought: it was cut at 240 letters, and nobody told him. */
export const cutOff = (p: NotePoint) => !p.whole && !p.yours && p.text.length > 235 && !/[.!?…)\]"”’]$/.test(p.text);

/** What he calls one he has put away. */
export const pastName = (p: PastPoint) => `p${p.id.replace(/[^a-z0-9]/gi, "").slice(-8).toLowerCase()}`;
const PAST_WHY: Record<PastPoint["why"], string> = { him: "you put it away", quiet: "nothing was written about it for weeks", room: "there was no room for it" };
export const pastText = (list: PastPoint[]) => list.map((p) => `- [${pastName(p)}] ${p.text} (${[new Date(p.at).toISOString().slice(0, 10), whence(p), cutOff(p) ? CUT : "", p.open ? "it wasn't finished then" : "", `put away on ${new Date(p.put).toISOString().slice(0, 10)}: ${PAST_WHY[p.why]}`].filter(Boolean).join(", ")})`).join("\n");

/** Work nothing was written about for weeks (yours stays until you remove it). */
export const quiet = (points: NotePoint[], now: number) => points.filter((p) => !p.yours && !p.open && p.section === "work" && now - p.at > QUIET_DAYS * 86_400_000).map((p) => p.id);

const CUT = "its end was cut off when it was written down";
const whence = (p: NotePoint) => (p.chat ? `chat:${p.chat}` : p.from === "You said" ? "they said" : p.from === "He noticed" ? "you noticed" : p.from);
const on = (ms: number) => new Date(ms).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
/** How it stands with something that isn't finished, and what he had thought would happen. */
const openText = (o: Open, now: number) =>
  [
    `${OPEN_WITH.find((x) => x.key === o.with)?.says ?? "not finished"}, noted ${span(now - o.at)} ago`,
    o.expect && o.by ? `what you expect${o.by <= now ? "ed" : ""} by ${on(o.by)}${o.by <= now ? `, which was ${span(now - o.by)} ago` : ""}: ${JSON.stringify(o.expect)}` : o.by ? `you wanted to look at it again by ${on(o.by)}` : "you have not said what you expect",
    o.was ? `before that you had expected by ${on(o.was.by)}: ${JSON.stringify(o.was.expect)}` : "",
  ].filter(Boolean).join("; ");

/** (`list` in the order of `inOrder`.) `ids`: what he calls them by when he changes one. What isn't finished comes first, the oldest first. */
export const noteText = (list: NotePoint[], now: number, ids = false) =>
  [
    { them: "Begun and not finished, as far as you know", of: list.map((p, i) => ({ p, i })).filter((x) => x.p.open).sort((a, b) => a.p.open!.at - b.p.open!.at) },
    ...SECTIONS.map((s) => ({ them: s.them, of: list.map((p, i) => ({ p, i })).filter((x) => !x.p.open && x.p.section === s.key) })),
  ]
    .filter((x) => x.of.length)
    .map((x) => `${x.them}:\n${x.of.map(({ p, i }) => `- ${ids ? `[k${i + 1}] ` : ""}${p.text} (${[new Date(p.at).toISOString().slice(0, 10), whence(p), p.yours ? "they wrote this themselves" : "", cutOff(p) ? CUT : "", p.open ? openText(p.open, now) : ""].filter(Boolean).join(", ")})`).join("\n")}`)
    .join("\n");
