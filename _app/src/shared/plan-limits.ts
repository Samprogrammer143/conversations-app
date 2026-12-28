// How full a plan is, as the phone's rings and widget show it: the session, and the week.
import type { Company } from "./models";
import type { PlanUsage } from "./types";

export interface Limits {
  company: Company;
  name: string;
  session: { pct: number; resets: string | null } | null;
  week: { pct: number; resets: string | null } | null;
}
const NAMES: Record<Company, string> = { Anthropic: "Claude", OpenAI: "ChatGPT", Google: "Google" };

export function limitsOf(company: Company, u: PlanUsage | null | undefined): Limits | null {
  if (!u?.meters.length) return null;
  const one = (key: string) => {
    const m = u.meters.find((x) => x.key === key) ?? (key === "week" ? u.meters.find((x) => /^week/.test(x.key)) : undefined);
    if (!m) return null;
    // (Its time is over and there's no newer reading: it starts from nothing.)
    const over = !!m.resetsAt && Date.parse(m.resetsAt) <= Date.now();
    return { pct: over ? 0 : Math.max(0, Math.min(100, Math.round(m.percent))), resets: over ? null : m.resetsAt };
  };
  const session = one("session");
  const week = one("week");
  if (!session && !week) return null;
  return { company, name: NAMES[company], session, week };
}

/** The same for the widget (PigeonWidget.java): times as numbers. */
export interface WidgetUsage {
  name: string;
  session: { pct: number; resets: number } | null;
  week: { pct: number; resets: number } | null;
}
export function widgetUsage(all: (Limits | null)[]): WidgetUsage[] {
  const one = (l: Limits["session"]) => l && { pct: l.pct, resets: l.resets ? Date.parse(l.resets) || 0 : 0 };
  return all.flatMap((l) => (l ? [{ name: l.name, session: one(l.session), week: one(l.week) }] : []));
}
