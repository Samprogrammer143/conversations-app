// Where you are, once you have switched it on in the phone app: what the phone made of its position
// (Place.java) and what Percy reads of it. Names from a public map that anyone can write in, so they
// are information and nothing else. The position never comes here, and nothing of this is saved.

import { plain } from "./checks.ts";
import { span } from "./judge.ts";

export interface Place {
  /** When the phone last found itself there, and since when. */
  at: number;
  since: number;
  /** On the road. */
  moving?: boolean;
  /** How far off the position may be, in metres. */
  m?: number;
  /** What the phone seems to be in, the smallest first; what is near, the nearest first (metres, or -1); the district, the town. */
  in: [name: string, kind: string][];
  near: [name: string, kind: string, m: number][];
  area: string[];
  /** On so many of the last `of` days the phone was at this spot, and on so many of their nights. */
  days?: number;
  nights?: number;
  of?: number;
}

/** Older than this it says nothing about now. */
export const PLACE_MS = 3 * 60 * 60_000;
/** The most he is shown of it, in letters. */
export const PLACE_MAX = 900;

const num = (v: unknown, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? Math.round(v) : undefined);
const word = (v: unknown, max: number) => (typeof v === "string" ? plain(v.replace(/[\p{Cc}\p{Cf}"“”]/gu, " "), max) : "");
const list = (v: unknown, most: number): unknown[] => (Array.isArray(v) ? v.slice(0, most) : []);

/** What a phone sent, held to its shape; null: there is no place (any more). */
export function readPlace(v: unknown, now: number): Place | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  // (It says so at once, and its clock may be off: counted from when it was heard.)
  const at = num(o.at, 0, 1e14) ?? now;
  const p: Place = { at: now, since: now - Math.max(0, at - (num(o.since, 0, 1e14) ?? at)), in: [], near: [], area: [] };
  if (o.moving === true) return { ...p, moving: true };
  for (const x of list(o.in, 3)) if (Array.isArray(x) && word(x[0], 60)) p.in.push([word(x[0], 60), word(x[1], 40)]);
  for (const x of list(o.near, 7)) if (Array.isArray(x) && (word(x[0], 60) || word(x[1], 40))) p.near.push([word(x[0], 60), word(x[1], 40), num(x[2], 0, 2000) ?? -1]);
  for (const x of list(o.area, 4)) if (word(x, 60)) p.area.push(word(x, 60));
  if (!p.in.length && !p.near.length && !p.area.length) return null;
  const of = num(o.of, 1, 14);
  const days = num(o.days, 1, 14);
  const m = num(o.m, 0, 100_000);
  return { ...p, ...(m === undefined ? {} : { m }), ...(of && days ? { of, days: Math.min(days, of), nights: Math.min(num(o.nights, 0, 14) ?? 0, days) } : {}) };
}

const named = ([name, kind]: [string, string, ...unknown[]]) => (name ? `“${name}”${kind ? ` (${kind})` : ""}` : `a building without a name on the map (${kind})`);

/** For Percy: what is known, and how sure it is. No advice. */
export function placeText(p: Place | null, now: number): string {
  if (!p || now - p.at >= PLACE_MS) return "";
  const ago = now - p.at < 60_000 ? "just now" : `${span(now - p.at)} ago`;
  if (p.moving) return `Found ${ago}: on the move${p.at - p.since >= 60_000 ? `, for ${span(p.at - p.since)} by then` : ""}.`;
  return [
    `Found ${ago}${p.at - p.since >= 60_000 ? `, there for ${span(p.at - p.since)} by then` : ", newly there"}${p.m === undefined ? "" : `, give or take ${Math.max(5, p.m)} metres`}.`,
    p.in.length ? `Seems to be in ${p.in.map(named).join(", in ")}.` : "",
    p.near.length ? `Right around: ${p.near.map((x) => `${named(x)}${x[2] >= 0 ? `, ${x[2]} m` : ""}`).join("; ")}.` : "",
    p.area.length ? `In ${p.area.join(", ")}.` : "",
    p.days && p.of ? (p.of === 1 ? "The phone has been looking for less than a day, so whether this is a usual place isn't known." : `The phone was at this spot on ${p.days} of the last ${p.of} days${p.nights ? `, ${p.nights} of them at night` : ""}.`) : "",
  ]
    .filter(Boolean)
    .join(" ")
    .slice(0, PLACE_MAX);
}
export const PLACE = "Where they are, as their phone makes it out (the names are a public map's, so it can be the door next to it)";
