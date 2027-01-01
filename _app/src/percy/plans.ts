// What Percy knows of your plans, and where a chat may go when one is at its limit.

import type { ModelChoice, PlanUsage, UsageMeter } from "../shared/types.ts";
import { companyOfId, matchingModel, parseModel } from "../shared/models.ts";
import { COMPANIES, type Company, type PlanView } from "./types.ts";

/** Less than this left is nearly empty: no long work goes there. */
export const ENOUGH_LEFT = 25;
/** How old a reading may be before it is asked for again. */
export const FRESH_MS = 5 * 60_000;
/** A little after the reset, so the room is there for sure. */
export const AFTER_RESET_MS = 60_000;
/** Nobody knows the reset: when to look again. */
export const LOOK_AGAIN_MS = 15 * 60_000;

const FREE = /\b(free|none|guest)\b/i;
const PAID = /\b(pro|plus|max|team|business|enterprise|edu|go|premium|ultra|standard)\b/i;

/** The meters that count for this model: the plan's own, and its family's. */
function metersFor(u: PlanUsage, model: string | null) {
  const family = model ? (parseModel({ value: model, label: model.replace(/^claude-([a-z]+).*/, "$1"), hint: "", current: false })?.family ?? "") : null;
  return u.meters.filter((m) => {
    const own = /^(?:week|session):(.+)$/.exec(m.key)?.[1];
    return !own || family === null || (!!family && (own.includes(family) || family.includes(own)));
  });
}
const future = (at: string | null, now: number) => (at && Date.parse(at) > now ? Date.parse(at) : null);
const expired = (m: UsageMeter, now: number) => !!m.resetsAt && Date.parse(m.resetsAt) <= now;

/** Age belongs to the provider's reading, even when a cache lookup or retry just succeeded. */
export function staleUsage(u: PlanUsage, now: number): boolean {
  return !Number.isFinite(u.at) || u.at <= 0 || u.at > now || now - u.at >= FRESH_MS;
}

export function needsReading(u: PlanUsage | null, now: number): boolean {
  return !u?.meters.length || staleUsage(u, now) || u.meters.some((m) => expired(m, now));
}

/** Routing only. A passed reset tells us nothing about usage in the new window. */
export function leftOf(u: PlanUsage | null, model: string | null, now: number): number | null {
  if (!u) return null;
  const all = metersFor(u, model).filter((m) => !expired(m, now));
  if (!all.length) return null;
  return 100 - Math.max(...all.map((m) => m.percent));
}

/** When a plan at its limit has room again: once every full meter has reset. Null: not known, and never made up. */
export function resetOf(u: PlanUsage | null, model: string | null, now: number): number | null {
  const full = u ? metersFor(u, model).filter((m) => m.percent >= 95 && !expired(m, now)) : [];
  if (!full.length) return null;
  const ats = full.map((m) => future(m.resetsAt, now));
  return ats.some((a) => a === null) ? null : Math.max(...(ats as number[]));
}

/** When a plan that is (nearly) out has room again, also just before it says so itself. */
export function resetSoon(u: PlanUsage | null, model: string | null, now: number): number | null {
  const known = resetOf(u, model, now);
  if (known || !u) return known;
  const top = metersFor(u, model).filter((m) => !expired(m, now)).sort((a, b) => b.percent - a.percent)[0];
  return top && top.percent >= 80 && top.percent < 95 ? future(top.resetsAt, now) : null;
}

export function planView(company: Company, u: PlanUsage | null, name: string | null, signedIn: boolean | null, yours: "paid" | "free" | undefined, now: number): PlanView {
  const said = name ?? u?.plan ?? null;
  const kind = yours ?? (said && FREE.test(said) ? "free" : said && PAID.test(said) ? "paid" : "unknown");
  const reset = resetOf(u, null, now);
  return {
    company,
    signedIn,
    name: said,
    kind,
    corrected: !!yours,
    left: leftOf(u, null, now),
    meters: (u?.meters ?? []).filter((m) => !expired(m, now)).map(({ label, percent, resetsAt }) => ({ label, percent, resetsAt })),
    resetsAt: reset ? new Date(reset).toISOString() : null,
    at: u?.at ?? null,
  };
}

export interface PlanFact {
  view: PlanView;
  usage: PlanUsage | null;
}

/** Another company's model this chat may go on with: signed in, paid, and enough left. */
export function moveTo(model: string, models: ModelChoice[], plans: PlanFact[], tried: Company[], now: number): ModelChoice | null {
  const skip = new Set<Company>([companyOfId(model), ...tried]);
  for (;;) {
    const to = matchingModel(model, models, [...skip]);
    if (!to) return null;
    const c = to.company ?? companyOfId(to.value);
    const p = plans.find((x) => x.view.company === c);
    const left = p ? leftOf(p.usage, to.value, now) : null;
    if (p?.view.signedIn && p.view.kind === "paid" && left !== null && left >= ENOUGH_LEFT) return to;
    skip.add(c);
  }
}

/** The plans by how much is left, most first: only those long work may go to. */
export function roomiest(plans: PlanFact[]): Company[] {
  return plans.filter((p) => p.view.signedIn && p.view.kind !== "free" && (p.view.left ?? 0) >= ENOUGH_LEFT).sort((a, b) => b.view.left! - a.view.left!).map((p) => p.view.company);
}
/** A company's model as able as the one you use, for a job. */
export function modelOf(company: Company, like: string, models: ModelChoice[]): string | null {
  if (companyOfId(like) === company) return like;
  return matchingModel(like, models, COMPANIES.filter((c) => c !== company))?.value ?? null;
}
