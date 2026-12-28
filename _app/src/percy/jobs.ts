// Chats that go on later: after a plan's reset, or one after the other from a list you gave.

import type { Company, Job } from "./types.ts";

/** Between two chats of the same company, so they don't use up the new limit together. */
export const STAGGER_MS = 5 * 60_000;
/** Too much of the new limit is gone already: the next one waits for the next look. */
export const HOLD_UNDER_LEFT = 15;
export const JOB_TRIES = 2;

/** Most important first: your list's order, then the order he thought best, then pinned chats, then the one you wrote in last. */
export function byImportance(a: Job, b: Job): number {
  return Number(b.kind === "night") - Number(a.kind === "night") || a.order - b.order || (a.rank ?? 99) - (b.rank ?? 99) || Number(!!b.pinned) - Number(!!a.pinned) || (b.lastUserAt ?? 0) - (a.lastUserAt ?? 0) || a.createdAt - b.createdAt;
}

const waiting = (j: Job) => j.state === "waiting";
const due = (j: Job, now: number) => (j.at ?? j.checkAt) <= now;

/**
 * The jobs to start now (of those `mine` may start; the others still count for the order and the
 * time between two): at most one a company, at least five minutes after the last, and a night
 * list one at a time.
 */
export function ready(jobs: Job[], now: number, mine: (j: Job) => boolean = () => true): Job[] {
  const out: Job[] = [];
  const companies = new Set<Company>();
  for (const j of jobs.filter((x) => waiting(x) && due(x, now) && mine(x)).sort(byImportance)) {
    if (companies.has(j.company)) continue;
    const last = Math.max(0, ...jobs.filter((x) => x.company === j.company && x.startedAt).map((x) => x.startedAt!));
    if (now - last < STAGGER_MS) continue;
    // One of a list waits for the ones before it.
    if (j.list && jobs.some((x) => x.list === j.list && x.id !== j.id && (x.state === "running" || (waiting(x) && x.order < j.order)))) continue;
    companies.add(j.company);
    out.push(j);
  }
  return out;
}

/** The expected start of each waiting job, for the list you see. */
export function expected(jobs: Job[]): Map<string, number | null> {
  const out = new Map<string, number | null>();
  const next = new Map<Company, number>();
  for (const j of jobs.filter(waiting).sort(byImportance)) {
    if (j.at === null) {
      out.set(j.id, null);
      continue;
    }
    const at = Math.max(j.at, next.get(j.company) ?? 0);
    next.set(j.company, at + STAGGER_MS);
    out.set(j.id, at);
  }
  return out;
}
