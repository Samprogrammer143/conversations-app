// Codex's own sub-agents in a Codex chat, for the agents bar and panel. Codex reports them on the
// chat's thread in two shapes, depending on which of its multi-agent features is on:
// - multi_agent (v1): collabAgentToolCall items (spawnAgent, wait, closeAgent, ...), with the
//   spawned thread's id and the last known state of each agent;
// - multi_agent_v2: subAgentActivity items (started, interacted, interrupted, completed).
// Each sub-agent is a thread of its own (thread/started names its parent); what that thread does
// (its turns and items) is followed as the agent's steps, when the app server reports it.
// Stop interrupts the sub-agent's turn on its thread (turn/interrupt), as for any thread.

import type { AgentDetail, AgentRun, AgentStep } from "../../shared/types";
import { itemFailed, stepOf } from "./steps";
import { modelLabel } from "./models";

const labelFor = (model: string) => modelLabel("", model);

const KEEP_ENDED = 20;
const MAX_STEPS = 500;

interface Sub {
  run: AgentRun;
  brief: string | null;
  report: string | null;
  steps: AgentStep[];
  total: number;
  open: Map<string, number>;
  turnId: string | null;
}

const firstLine = (s: string) => s.trim().split("\n")[0].trim();
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** A v1 agent state as the panel's status. */
function statusOf(state: string | undefined, was: AgentRun["status"]): AgentRun["status"] | null {
  switch (state) {
    case "pendingInit":
    case "running":
      return "running";
    case "completed":
      return "finished";
    case "errored":
      return "failed";
    case "interrupted":
    case "notFound":
      return "stopped";
    case "shutdown":
      // Closed after it finished: still finished.
      return was === "running" ? "stopped" : null;
    default:
      return null;
  }
}

export class CodexSubAgents {
  private subs = new Map<string, Sub>();

  constructor(private cwd: string) {}

  /** The thread ids of the chat's sub-agents. */
  ids(): string[] {
    return [...this.subs.keys()];
  }

  has(threadId: string) {
    return this.subs.has(threadId);
  }

  list(): AgentRun[] {
    // Stop needs the sub-agent's turn: until one is known, it isn't offered.
    return [...this.subs.values()].map((s) => ({ ...s.run, canStop: s.run.status === "running" && !!s.turnId }));
  }

  /** The sub-agents working now, with the turn to interrupt. */
  runningTurns(): { id: string; turnId: string }[] {
    return [...this.subs.values()].filter((s) => s.run.status === "running" && s.turnId).map((s) => ({ id: s.run.id, turnId: s.turnId! }));
  }

  get running() {
    return [...this.subs.values()].filter((s) => s.run.status === "running").length;
  }

  detail(id: string): AgentDetail | null {
    const s = this.subs.get(id);
    return s ? { brief: s.brief, steps: s.steps.map((x) => ({ ...x })), total: s.total, report: s.run.status === "running" ? null : s.report } : null;
  }

  /** The turn to interrupt for Stop (null when none is known yet). */
  turnOf(id: string): string | null {
    return this.subs.get(id)?.turnId ?? null;
  }

  private add(id: string, patch: { description?: string | null; model?: string | null; brief?: string | null }): Sub {
    let s = this.subs.get(id);
    if (!s) {
      const model = patch.model ?? null;
      s = {
        run: { id, description: clip(firstLine(patch.description || "") || "Codex agent", 120), type: "codex_subagent", status: "running", line: null, steps: 0, startedAt: Date.now(), endedAt: null, model, modelLabel: model ? labelFor(model) : null, company: "OpenAI" },
        brief: patch.brief ?? null,
        report: null,
        steps: [],
        total: 0,
        open: new Map(),
        turnId: null,
      };
      this.subs.set(id, s);
      const ended = [...this.subs.values()].filter((x) => x.run.status !== "running");
      for (const x of ended.slice(0, Math.max(0, ended.length - KEEP_ENDED))) this.subs.delete(x.run.id);
      return s;
    }
    if (patch.model && !s.run.model) s.run = { ...s.run, model: patch.model, modelLabel: labelFor(patch.model) };
    if (patch.brief && !s.brief) s.brief = patch.brief;
    if (patch.description && s.run.description === "Codex agent") s.run = { ...s.run, description: clip(firstLine(patch.description), 120) };
    return s;
  }

  private setStatus(s: Sub, status: AgentRun["status"], line: string | null = null): boolean {
    if (s.run.status === status) return false;
    const ended = status !== "running";
    s.run = { ...s.run, status, line: ended ? line : s.run.line, endedAt: ended ? Date.now() : null };
    if (ended) for (const st of s.steps) st.pending = false;
    return true;
  }

  /** An item on the chat's own thread; true when the agents changed. */
  parentItem(item: Record<string, unknown>): boolean {
    if (item.type === "collabAgentToolCall") {
      const ids = (Array.isArray(item.receiverThreadIds) ? item.receiverThreadIds : []).filter((x): x is string => typeof x === "string");
      const states = (item.agentsStates && typeof item.agentsStates === "object" ? item.agentsStates : {}) as Record<string, { status?: string; message?: string | null }>;
      let changed = false;
      if (item.tool === "spawnAgent") {
        const prompt = typeof item.prompt === "string" ? item.prompt : null;
        for (const id of ids) {
          const known = this.subs.has(id);
          this.add(id, { description: prompt, model: typeof item.model === "string" ? item.model : null, brief: prompt });
          changed ||= !known;
        }
      }
      for (const [id, st] of Object.entries(states)) {
        const s = this.subs.get(id);
        if (!s) continue;
        const next = statusOf(st?.status, s.run.status);
        if (next) changed = this.setStatus(s, next, next === "failed" ? (st?.message ? firstLine(st.message) : null) : null) || changed;
        if (next === "finished" && st?.message && !s.report) s.report = st.message;
      }
      return changed;
    }
    if (item.type === "subAgentActivity") {
      const id = typeof item.agentThreadId === "string" ? item.agentThreadId : null;
      if (!id) return false;
      const known = this.subs.has(id);
      const name = typeof item.agentPath === "string" ? item.agentPath.split("/").filter(Boolean).pop() ?? item.agentPath : null;
      const s = this.add(id, { description: name, model: typeof item.model === "string" ? item.model : null });
      const next = item.kind === "completed" ? "finished" : item.kind === "interrupted" ? "stopped" : "running";
      return this.setStatus(s, next) || !known;
    }
    return false;
  }

  /** A thread started: one of the chat's sub-agents when its parent is the chat's thread. */
  threadStarted(thread: Record<string, unknown>, parentThreadId: string): boolean {
    const id = typeof thread.id === "string" ? thread.id : null;
    const source = (thread.source ?? {}) as { subAgent?: { thread_spawn?: { parent_thread_id?: string; agent_nickname?: string | null; agent_role?: string | null } } };
    const parent = typeof thread.parentThreadId === "string" ? thread.parentThreadId : source.subAgent?.thread_spawn?.parent_thread_id;
    if (!id || parent !== parentThreadId) return false;
    const known = this.subs.has(id);
    const nick = (typeof thread.agentNickname === "string" && thread.agentNickname) || source.subAgent?.thread_spawn?.agent_nickname || null;
    const role = (typeof thread.agentRole === "string" && thread.agentRole) || source.subAgent?.thread_spawn?.agent_role || null;
    this.add(id, { description: nick ?? role ?? (typeof thread.preview === "string" ? thread.preview : null), model: typeof thread.model === "string" ? thread.model : null });
    return !known;
  }

  /** Something a sub-agent's own thread said; true when the agents changed. */
  childNote(id: string, method: string, params: Record<string, unknown>): boolean {
    const s = this.subs.get(id);
    if (!s) return false;
    const item = (params.item ?? null) as Record<string, unknown> | null;
    switch (method) {
      case "turn/started": {
        const t = params.turn as { id?: string } | undefined;
        // A turn id newly known is news too: Stop can be offered from now on.
        const fresh = !!t?.id && s.turnId !== t.id;
        if (t?.id) s.turnId = t.id;
        return this.setStatus(s, "running") || fresh;
      }
      case "item/started": {
        if (!item) return false;
        if (item.type === "userMessage" && !s.brief) {
          const c = Array.isArray(item.content) ? (item.content as { type?: string; text?: string }[]) : [];
          s.brief = c.filter((x) => x.type === "text").map((x) => x.text ?? "").join("\n").trim() || null;
        }
        const step = stepOf(item, this.cwd);
        if (!step || s.open.has(step.id) || s.steps.some((x) => x.id === step.id)) return false;
        s.steps.push(step);
        s.total++;
        s.open.set(step.id, Date.now());
        if (s.steps.length > MAX_STEPS) s.steps.shift();
        s.run = { ...s.run, steps: s.total, line: `${step.verbNow}${step.what ? ` ${step.what}` : ""}`.slice(0, 200) };
        return true;
      }
      case "item/completed": {
        if (!item) return false;
        if (item.type === "agentMessage") {
          const text = String(item.text ?? "").trim();
          if (text) s.report = text;
          return false;
        }
        const step = s.steps.find((x) => x.id === String(item.id ?? ""));
        if (!step) return false;
        step.pending = false;
        step.error = itemFailed(item);
        const at = s.open.get(step.id);
        if (at) step.seconds = Math.round((Date.now() - at) / 1000);
        s.open.delete(step.id);
        return true;
      }
      case "turn/completed": {
        const turn = (params.turn ?? {}) as { status?: string; error?: { message?: string } | null };
        s.turnId = null;
        return this.setStatus(s, turn.status === "failed" ? "failed" : turn.status === "interrupted" ? "stopped" : "finished", turn.status === "failed" ? (turn.error?.message ? firstLine(turn.error.message) : null) : null);
      }
      default:
        return false;
    }
  }

  /** The chat's Codex stopped: what was running has stopped with it. */
  stopAll(): boolean {
    let changed = false;
    for (const s of this.subs.values()) if (s.run.status === "running") changed = this.setStatus(s, "stopped") || changed;
    return changed;
  }
}
