// A workflow Claude Code runs (its Workflow tool): the stages and agents in it, from the
// `workflow_progress` its progress events carry. That list isn't in the SDK's published types, so
// everything here is optional: what can't be read is left out, never guessed.

import type { Workflow, WorkflowAgent } from "../../shared/types";
import { toolKind } from "../index/parse";

const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const line = (s: string, n = 160) => {
  const l = s.trim().split("\n")[0].trim();
  return l.length > n ? `${l.slice(0, n - 1)}…` : l;
};

/** "find-checkout-bugs" → "Find checkout bugs". */
export function workflowTitle(name: string): string {
  const t = line(name.replace(/[-_]+/g, " ").replace(/\s+/g, " "), 80);
  return t ? t[0].toUpperCase() + t.slice(1) : "";
}

const NOW: Partial<Record<ReturnType<typeof toolKind>, string>> = { read: "Reading", search: "Searching", edit: "Editing", write: "Writing", command: "Running" };

function doing(w: Record<string, unknown>): string | null {
  const name = str(w.lastToolName);
  if (!name) return null;
  const what = line(str(w.lastToolSummary));
  return `${NOW[toolKind(name)] ?? name} ${what}`.trim();
}

function agentOf(w: Record<string, unknown>): WorkflowAgent | null {
  const index = num(w.index);
  if (index === null) return null;
  const startedAt = num(w.startedAt);
  const state = str(w.state);
  const status: WorkflowAgent["status"] = state === "done" ? "finished" : state === "error" ? "failed" : startedAt === null ? "waiting" : "running";
  const took = num(w.durationMs);
  const over = status === "finished" || status === "failed";
  return {
    index,
    id: /^[A-Za-z0-9_-]{1,80}$/.test(str(w.agentId)) ? str(w.agentId) : null,
    label: line(str(w.label), 120) || `Agent ${index}`,
    phase: num(w.phaseIndex),
    model: str(w.model) || null,
    status,
    line: status === "failed" ? line(str(w.error)) || null : status === "running" ? doing(w) : null,
    steps: num(w.toolCalls) ?? 0,
    startedAt,
    endedAt: over ? (startedAt !== null && took !== null ? startedAt + took : (num(w.lastProgressAt) ?? startedAt)) : null,
  };
}

/** The workflow after a progress event. (Some events come without the list: it stays as it was.) */
export function withProgress(was: Workflow, progress: unknown): Workflow {
  if (!Array.isArray(progress)) return was;
  const phases: Workflow["phases"] = [];
  const agents: WorkflowAgent[] = [];
  for (const w of progress as Record<string, unknown>[]) {
    if (!w || typeof w !== "object") continue;
    const index = num(w.index);
    if (w.type === "workflow_phase" && index !== null) phases.push({ index, title: line(str(w.title), 80) || `Stage ${index}` });
    else if (w.type === "workflow_agent") {
      const a = agentOf(w);
      if (!a) continue;
      agents.push(a);
      if (a.phase !== null && str(w.phaseTitle) && !phases.some((p) => p.index === a.phase)) phases.push({ index: a.phase, title: line(str(w.phaseTitle), 80) });
    }
  }
  return { ...was, phases: phases.sort((x, y) => x.index - y.index), agents: agents.sort((x, y) => x.index - y.index) };
}

/** It has ended: agents that hadn't, ended with it. */
export function endedWith(w: Workflow, at: number): Workflow {
  return { ...w, agents: w.agents.map((a) => (a.status === "running" || a.status === "waiting" ? { ...a, status: "stopped", line: null, endedAt: a.startedAt === null ? null : at } : a)) };
}
