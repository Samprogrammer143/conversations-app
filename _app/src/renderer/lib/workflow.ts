// What the bar and the panel say about a workflow (Figma "Workflows (for review)").

import type { AgentRun, Workflow, WorkflowAgent } from "../../shared/types";

const WORDS: [WorkflowAgent["status"], string][] = [["finished", "done"], ["failed", "failed"], ["stopped", "stopped"], ["running", "running"], ["waiting", "waiting"]];

/** "4 done, 3 running"; "" when there are none. */
export function countsOf(agents: WorkflowAgent[]): string {
  return WORDS.map(([s, word]) => [agents.filter((a) => a.status === s).length, word] as const)
    .filter(([n]) => n)
    .map(([n, word]) => `${n} ${word}`)
    .join(", ");
}

export interface Stage {
  /** null: agents the workflow put in no stage. */
  index: number | null;
  title: string;
  agents: WorkflowAgent[];
  counts: string;
  /** Unfolded until you say otherwise: something is going on in it, or went wrong. */
  open: boolean;
}

export function stagesOf(w: Workflow, running: boolean): Stage[] {
  const loose = w.agents.filter((a) => a.phase === null || !w.phases.some((p) => p.index === a.phase));
  const all = [...(loose.length ? [{ index: null, title: "Agents", agents: loose }] : []), ...w.phases.map((p) => ({ index: p.index, title: p.title, agents: w.agents.filter((a) => a.phase === p.index) }))];
  const last = all.reduce((n, s, i) => (s.agents.length ? i : n), -1);
  return all.map((s, i) => ({
    ...s,
    counts: s.agents.length ? countsOf(s.agents) : running && i > last ? "Not started" : "No agents",
    open: s.agents.length > 0 && (all.length === 1 || s.agents.some((a) => a.status !== "finished")),
  }));
}

/** "4 done, 3 running" while it runs; "7 of 8 agents finished" after. */
export function workflowStats(a: AgentRun): string {
  const agents = a.workflow?.agents ?? [];
  if (a.status === "running") return countsOf(agents) || "Starting";
  if (!agents.length) return "";
  const done = agents.filter((x) => x.status === "finished").length;
  return done === agents.length ? `${done} ${done === 1 ? "agent" : "agents"} finished` : `${done} of ${agents.length} agents finished`;
}

/** The bar's line: "Check each one, 4 done"; after it ended, what went wrong or its name. */
export function workflowLine(a: AgentRun): string {
  const agents = a.workflow?.agents ?? [];
  if (a.status !== "running") {
    const failed = agents.filter((x) => x.status === "failed").length;
    return failed ? `${failed} ${failed === 1 ? "agent" : "agents"} failed` : a.status === "failed" && a.line ? a.line : a.description;
  }
  const now = stagesOf(a.workflow!, true).filter((s) => s.agents.some((x) => x.status === "running" || x.status === "waiting")).pop();
  const done = agents.filter((x) => x.status === "finished").length;
  return [now && now.index !== null ? now.title : a.description, done ? `${done} done` : null].filter(Boolean).join(", ");
}

/** It ended, but not all of it worked. */
export const wentWrong = (a: AgentRun) => a.status === "failed" || a.status === "stopped" || !!a.workflow?.agents.some((x) => x.status === "failed");
