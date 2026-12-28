// The hidden demo (--percy-demo): made-up facts that go through the same logic as the real ones,
// so every state plays in order of importance, to check and to film.

import type { ChatFact, Company, Doing, Facts } from "./state.ts";
import { NO_FACTS } from "./state.ts";

export interface DemoStep {
  name: string;
  facts: Facts;
  /** Of the demo's own clock: he sleeps without waiting five minutes. */
  skip?: number;
  /** Longer than the others, for what takes time to play. */
  times?: number;
}

const WS = "demo";
/** `at`: the demo clock when the step starts. */
export function demoSteps(at: (name: string) => number, noon: number): DemoStep[] {
  const chat = (company: Company, o: Partial<ChatFact>, id = "1"): ChatFact => ({ id: `demo-${id}`, ws: WS, company, ...o });
  const f = (o: Partial<Facts>): Facts => ({ ...NO_FACTS, ...o });
  const one = (company: Company, o: Partial<ChatFact>, more: Partial<Facts> = {}) => f({ chats: [chat(company, o)], ...more });
  const work = (company: Company, doing: Doing, more: Partial<Facts> = {}) => one(company, { doing }, more);
  const team = (n: number) => f({ chats: Array.from({ length: n }, (_, i) => chat((["claude", "codex", "gemini"] as const)[i % 3], { doing: "other" }, String(i))) });
  return [
    { name: "needs-approval", facts: one("claude", { needs: { kind: "approval", at: noon } }) },
    { name: "needs-answer", facts: one("codex", { needs: { kind: "question", at: noon } }) },
    { name: "error", facts: one("codex", { error: { kind: "other", at: noon } }) },
    { name: "signed-out", facts: one("gemini", { error: { kind: "auth", at: noon } }) },
    { name: "fixing", facts: f({ percy: [{ ws: WS, letter: null, fixing: { chat: "demo-1", at: noon }, resume: null }] }) },
    { name: "message", facts: f({ percy: [{ ws: WS, letter: { id: "demo", count: 1, at: noon }, fixing: null, resume: null }] }) },
    { name: "handoff", facts: one("codex", { doing: "write", moved: { from: "claude", to: "codex", at: at("handoff") } }), times: 1.2 },
    { name: "limit", facts: one("claude", { limit: { until: noon + (5 * 60 + 40) * 60_000 } }) },
    { name: "resumes", facts: f({ percy: [{ ws: WS, letter: null, fixing: null, resume: { chat: "demo-1", at: noon + (5 * 60 + 41) * 60_000 } }] }) },
    { name: "finished", facts: one("claude", { finishedAt: noon }) },
    { name: "agents-3", facts: team(3) },
    { name: "agents-8", facts: team(8) },
    { name: "working", facts: work("claude", "write") },
    { name: "reading", facts: work("gemini", "read") },
    { name: "running", facts: work("codex", "run") },
    { name: "browsing", facts: work("claude", "browse") },
    { name: "tired", facts: work("claude", "write", { usage: [{ ws: WS, company: "claude", percent: 84 }] }) },
    { name: "syncing", facts: f({ syncingSince: noon - 60_000 }) },
    { name: "offline", facts: f({ offline: true }) },
    { name: "update", facts: f({ update: true }) },
    { name: "idle", facts: f({}), times: 4 },
    { name: "asleep", facts: f({}), skip: 6 * 60_000, times: 1.5 },
  ];
}
