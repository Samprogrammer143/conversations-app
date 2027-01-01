// The whole picture for one of Percy's decisions (judge.ts): facts only, no advice. The clock, the
// chat, the plans, the other chats, what the user cares about, and how his last decisions went.

import { companyOfId, parseModel, shortMenu } from "../shared/models.ts";
import type { ModelChoice, UsageMeter } from "../shared/types.ts";
import { fromOutside } from "./apps.ts";
import { plain, turnOf, type LiveChat } from "./checks.ts";
import { span, type Judged, type Option } from "./judge.ts";
import { leftOf, modelOf, needsReading, resetSoon, staleUsage, type PlanFact } from "./plans.ts";
import { hideSecrets } from "./policy.ts";
import { COMPANIES, PLAN, SECTIONS, type Company, type Job, type NotePoint } from "./types.ts";

export interface PictureOf {
  now: number;
  pc: string;
  /** The user last touched this PC. */
  touchedAt: number;
  plans: PlanFact[];
  models: ModelChoice[];
  live: LiveChat[];
  jobs: Job[];
  note: NotePoint[];
  judged: Judged[];
  chat?: { id: string; title: string; project: string; model: string | null; pinned: boolean; lastUserAt: number | null; words: { all: string; yours: string } };
}
const at = (ms: number, now: number) => `${new Date(ms).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" })} (${ms >= now ? `in ${span(ms - now)}` : `${span(now - ms)} ago`})`;
const quoted = (s: string) => JSON.stringify(plain(s, 80));

export const modelName = (model: string, models: ModelChoice[]) => models.find((m) => m.value === model)?.label ?? model;
/** "Opus 5.6 (Claude; strong)" */
export function modelFact(model: string, models: ModelChoice[]): string {
  const m = models.find((x) => x.value === model);
  const tier = parseModel(m ?? { value: model, label: model.replace(/^claude-([a-z]+).*/, "$1"), hint: "", current: false })?.tier;
  return `${m?.label ?? model} (${PLAN[companyOfId(model)]}${tier && tier !== "Other" ? `; ability: ${tier.toLowerCase()} of "most capable, strong, balanced, fastest"` : ""})`;
}

const limitTime = (ms: number) => new Date(ms).toJSON()?.replace(".000Z", "Z") ?? "unknown";

/** Only the provider's window keys identify the two main limits. A model's week stays separate. */
function planLimitLines({ view, usage }: PlanFact, now: number): string[] {
  const meters = usage?.meters ?? [];
  const read = usage && usage.at > 0 ? limitTime(usage.at) : "unknown";
  const old = usage && staleUsage(usage, now);
  const session = view.company === "OpenAI" ? "Session" : "Session (5-hour)";
  const show = (label: string, m?: UsageMeter) => {
    if (!m) return `  ${label}: unavailable (no reading).`;
    const reset = m.resetsAt ? Date.parse(m.resetsAt) : NaN;
    if (reset <= now) return `  ${label}: current usage unknown. Reset time passed at ${limitTime(reset)}, last read ${read}. Awaiting a new reading.`;
    const valid = Number.isFinite(m.percent) && m.percent >= 0 && m.percent <= 100;
    const used = Math.round(m.percent);
    const amount = valid ? `${used}% used, ${100 - used}% left` : "usage unavailable";
    const when = Number.isFinite(reset) ? `resets ${limitTime(reset)}` : "reset time unknown";
    return `  ${label}: ${old ? "stale, current usage unknown. Last reading " : ""}${amount}, ${when}, read ${read}.`;
  };
  const main = (key: string, label: string) => {
    const matches = meters.filter((m) => m.key === key);
    return matches.length ? matches.map((m) => show(label, m)) : [show(label)];
  };
  return [
    ...main("session", session),
    ...main("week", "Weekly"),
    ...meters.filter((m) => m.key !== "session" && m.key !== "week").map((m) => show(plain(hideSecrets(m.label), 80), m)),
  ];
}

export function planFacts(plans: PlanFact[], now: number): string {
  return plans
    .map((plan) => {
      const v = plan.view;
      if (v.signedIn === false) return `- ${PLAN[v.company]}: signed out, so it can't be used.`;
      const kind = v.kind === "free" ? "a free plan" : v.kind === "paid" ? "a paid plan" : "plan type unknown";
      const name = v.name ? ` (${plain(hideSecrets(v.name), 48)})` : "";
      return [`- ${PLAN[v.company]}: ${kind}${name}${v.signedIn === null ? ", sign-in unknown" : ""}.`, ...planLimitLines(plan, now)].join("\n");
    })
    .join("\n");
}

function steps(c: LiveChat | undefined): string {
  if (!c) return "";
  const turn = turnOf(c.items);
  const calls = turn.flatMap((x) => (x.kind === "tools" ? x.calls : []));
  const last = calls.slice(-8).map((k) => `- ${plain(k.detail || k.label || k.name, 160)}${k.pending ? " (still running)" : k.isError ? ` → failed: ${plain(k.resultPreview ?? "", 240)}` : k.resultPreview ? ` → ${plain(k.resultPreview, 160)}` : ""}`);
  return last.length ? `${calls.length} steps in this turn; the last ones:\n${last.join("\n")}` : "";
}
function state(c: LiveChat | undefined, now: number): string {
  if (!c) return "";
  const parts = [`State: ${c.needs ? (c.needs.question ? "waits for an answer from the user" : "waits for the user's approval") : c.state}`];
  if (c.error) parts.push(`it stopped with: ${plain(`${c.error.title}. ${c.error.body}`, 400)}`);
  if (c.agents) parts.push(`${c.agents} agent${c.agents === 1 ? "" : "s"} it started still run`);
  parts.push(`this turn began ${span(now - c.startedAt)} ago; last sign of life ${span(now - c.changedAt)} ago`);
  return `${parts.join("; ")}.`;
}

export function picture(p: PictureOf): [string, string][] {
  const { now, chat, models } = p;
  const mine = chat && p.live.find((c) => c.id === chat.id);
  const idle = now - p.touchedAt;
  const others = p.live.filter((c) => c.id !== chat?.id && (c.state !== "idle" || c.needs)).slice(0, 12);
  const waiting = p.jobs.filter((j) => (j.state === "waiting" || j.state === "running") && j.chat !== chat?.id).slice(0, 12);
  const past = [...p.judged].sort((a, b) => Number(b.chat === chat?.id) - Number(a.chat === chat?.id) || b.at - a.at).slice(0, 8).sort((a, b) => a.at - b.at);
  return [
    ["Now", `${new Date(now).toLocaleString("en-GB", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}. The user ${idle < 3 * 60_000 ? `is at this PC (${p.pc})` : `last touched this PC (${p.pc}) ${span(idle)} ago`}.`],
    [
      "The chat",
      chat
        ? [
            `${quoted(chat.title)}, project ${quoted(chat.project)}${chat.pinned ? ", pinned by the user" : ""}. Model: ${chat.model ? modelFact(chat.model, models) : "not known"}.${chat.lastUserAt ? ` The user last wrote in it ${span(now - chat.lastUserAt)} ago.` : ""}`,
            state(mine, now),
            fromOutside("what the user wrote there, the latest part", chat.words.yours, 2000),
            fromOutside("the latest part of the chat", [chat.words.all, steps(mine)].filter(Boolean).join("\n\n"), 6000),
          ].filter(Boolean).join("\n")
        : "",
    ],
    ["The user's plans", planFacts(p.plans, now)],
    ["Other chats at work or stuck", others.map((c) => `- ${quoted(c.title)} (${PLAN[c.company]}): ${state(c, now)}`).join("\n")],
    ["Chats that wait to go on later", waiting.map((j) => `- ${quoted(j.title)} on ${modelName(j.model, models)}: ${j.state === "running" ? "running now" : j.at ? at(j.at, now) : "when its plan has room, nobody knows when"}`).join("\n")],
    ["What the user is working on and cares about", p.note.length ? fromOutside("your note", SECTIONS.flatMap((s) => p.note.filter((x) => x.section === s.key).sort((a, b) => b.at - a.at).slice(0, 8).map((x) => `- ${s.them}: ${x.text}`)).join("\n"), 3000) : ""],
    ["What you decided before, and what came of it", past.map((j) => `- ${span(now - j.at)} ago, ${plain(j.what, 160)} You: ${j.did}. ${j.why}${j.after ? ` What came of it: ${j.after}.` : ""}`).join("\n")],
  ];
}

/** Where a chat at its limit could go now, or later. `tried`: plans that have refused it in this stretch of work. */
export function limitOptions(a: { model: string; models: ModelChoice[]; plans: PlanFact[]; tried: Company[]; now: number; move: boolean; wait: boolean; origin: string }): Option[] {
  const { model, models, plans, now } = a;
  const own = companyOfId(model);
  const list = shortMenu(models).flatMap((g) => g.models);
  // The chat's own models are possible too, when the menu shows a newer one.
  for (const v of [a.origin, model]) if (!list.some((m) => m.value === v)) { const m = parseModel(models.find((x) => x.value === v) ?? { value: v, label: v.replace(/^claude-([a-z]+).*/, "$1"), hint: "", current: false }); if (m) list.push(m); }
  const out: Option[] = [];
  const of = (c: Company) => plans.find((p) => p.view.company === c);
  const left = (m: string) => leftOf(of(companyOfId(m))?.usage ?? null, m, now);
  for (const m of list) {
    const p = of(m.company);
    if (!p || p.view.signedIn === false || m.value === model) continue;
    const l = left(m.value);
    // On its own plan only a model that has room of its own; on another, unless that said no already.
    if (m.company === own ? l === null || l < 5 : !a.move || a.tried.includes(m.company) || (l !== null && l < 2)) continue;
    out.push({ id: `move:${m.value}`, does: `carry on now with ${modelFact(m.value, models)}. It gets the whole chat.` });
  }
  if (a.wait)
    for (const m of new Set([a.origin, model, ...(a.move ? COMPANIES.flatMap((c) => modelOf(c, a.origin, models) ?? []) : [])])) {
      const c = companyOfId(m);
      const p = of(c);
      const l = left(m);
      // (One with room is no wait: that is a move.)
      if (!p || p.view.signedIn === false || (out.some((o) => o.id === `move:${m}`) && l !== null && l >= 15)) continue;
      const r = resetSoon(p.usage, m, now);
      const room = !needsReading(p.usage, now) && l !== null && l >= 15;
      out.push({ id: `wait:${m}`, does: `leave it stopped until ${PLAN[c]} has room again (${r ? at(r, now) : room ? "it has some now" : "nobody knows when; you would keep looking"}), then carry on with ${modelName(m, models)}.` });
    }
  out.push({ id: "leave", does: "leave it stopped until the user says how to go on." });
  return out;
}
