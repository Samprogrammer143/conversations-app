// The facts Percy goes by, from the events the app sends its windows anyway. It keeps ids, states
// and times; a chat's words never come in here, and its name only when you switched that on.

import type { ChatState, ChatStatus, PermissionRequest, PlanUsage, SyncStatus } from "../../shared/types.ts";
import { companyOfId } from "../../shared/models.ts";
import type { ChatFact, Company, Facts } from "../../pet/state.ts";
import { AlertWatcher } from "../alert.ts";

export interface FactDeps {
  ws: string;
  /** You are looking at this chat now: it is open in the window, and the window is in front. */
  looking: (id: string) => boolean;
  /** The chat as the app has it now (null: closed). */
  status: (id: string) => ChatStatus | null | undefined;
  title: (id: string) => string | null;
  /** When a plan at its limit has room again. */
  resetAt: (company: Company, id: string) => Promise<number | null>;
  geminiUsage: () => PlanUsage | null;
  online: () => boolean;
  /** The chat is still there (not deleted). */
  exists: (id: string) => boolean;
  /** He is switched on: asking a plan for its reset time is only for him. */
  on: () => boolean;
  changed: () => void;
}

interface Kept {
  company: Company;
  state: ChatState;
  doing: ChatFact["doing"];
  agents: Company[];
  error: ChatFact["error"];
  limit: ChatFact["limit"];
  /** The company whose limit it is: the model may have changed by the time that is said. */
  limitOf: Company | null;
  finishedAt: number | null;
  moved: ChatFact["moved"];
  /** When it last said anything: one that has gone quiet is forgotten after a while. */
  at: number;
  /** A limit is said after a moment: most chats move to another model at once. */
  soon: NodeJS.Timeout | null;
}

const NAMES = { Anthropic: "claude", OpenAI: "codex", Google: "gemini" } as const;
const companyOf = (model: string) => NAMES[companyOfId(model)];
const BUSY = new Set<ChatState>(["starting", "thinking", "running-tool", "writing"]);
export const LIMIT_AFTER_MS = 4000;
/** (A finished reply is announced a moment after the chat went idle: its company must still be known then.) */
const MOVED_KEPT_MS = 60_000;

/** The companies of a chat's running agents; a workflow counts each agent it has running. */
function teamOf(st: Pick<ChatStatus, "agents">, own: Company): Company[] {
  return (st.agents ?? [])
    .filter((a) => a.status === "running")
    .flatMap((a) => {
      if (a.workflow) {
        const now = a.workflow.agents.filter((x) => x.status === "running");
        return now.length ? now.map((x) => (x.model ? companyOf(x.model) : own)) : [own];
      }
      return [a.company ? NAMES[a.company] : a.model ? companyOf(a.model) : own];
    });
}

/** The fullest of a plan's meters that hasn't reset since. */
const percentOf = (u: PlanUsage | null, now: number) => Math.max(0, ...(u?.meters ?? []).filter((m) => !m.resetsAt || !(Date.parse(m.resetsAt) <= now)).map((m) => m.percent));

export class FactBook {
  private chats = new Map<string, Kept>();
  private pending: PermissionRequest[] = [];
  private usage: Partial<Record<Company, PlanUsage | null>> = {};
  /** Limits whose reset time was asked for. */
  private asked = new WeakSet<object>();
  private syncingSince: number | null = null;
  private offline = false;
  private update = false;
  private finishes = new AlertWatcher((id, why) => {
    if (why !== "finished" || this.d.looking(id)) return;
    this.chat(id).finishedAt = Date.now();
    this.d.changed();
  });

  constructor(private d: FactDeps) {}

  private chat(id: string): Kept {
    let c = this.chats.get(id);
    if (!c) this.chats.set(id, (c = { company: "claude", state: "idle", doing: null, agents: [], error: null, limit: null, limitOf: null, finishedAt: null, moved: null, at: Date.now(), soon: null }));
    return c;
  }

  /** One of the events the app's windows get (main.ts, broadcast). */
  event(name: string, payload: unknown) {
    switch (name) {
      case "chat-status":
        return this.status(payload as ChatStatus);
      case "chat-pending":
        this.pending = payload as PermissionRequest[];
        break;
      case "chat-resume": {
        const { conversationId: id, at } = payload as { conversationId: string; at: string | null };
        const c = this.chat(id);
        this.calm(c);
        c.limit = at ? { until: Date.parse(at), seen: this.d.looking(id) } : null;
        break;
      }
      case "model-switched": {
        const { conversationId: id, model } = payload as { conversationId: string; model: string };
        const c = this.chat(id);
        const from = c.limitOf ?? c.company;
        const to = companyOf(model);
        this.calm(c);
        c.limit = c.error = null;
        c.limitOf = null;
        c.company = to;
        if (from !== to) c.moved = { from, to, at: Date.now() };
        break;
      }
      case "usage":
        this.usage.claude = payload as PlanUsage | null;
        break;
      case "codex-usage":
        this.usage.codex = payload as PlanUsage | null;
        break;
      case "sync-status": {
        const s = payload as SyncStatus;
        this.syncingSince = s.phase === "uploading" || s.phase === "downloading" ? (this.syncingSince ?? Date.now()) : null;
        this.offline = s.noNetwork;
        break;
      }
      case "update-ready":
        this.update = !!payload;
        break;
      default:
        return;
    }
    this.d.changed();
  }

  private calm(c: Kept) {
    if (c.soon) clearTimeout(c.soon);
    c.soon = null;
  }

  private status(st: ChatStatus) {
    const id = st.conversationId;
    if (!id) return;
    this.finishes.note(st);
    const c = this.chat(id);
    const before = c.state;
    c.at = Date.now();
    if (st.model) c.company = companyOf(st.model);
    c.state = st.state;
    const doing = BUSY.has(st.state) ? (st.state === "running-tool" ? (st.doing ?? "other") : "write") : null;
    const agents = st.agents?.length ? teamOf(st, c.company) : [];
    // A reply comes in word by word: only what he shows counts as news.
    const same = before === st.state && doing === c.doing && agents.join() === c.agents.join();
    c.doing = doing;
    c.agents = agents;
    if (same) return;
    if (BUSY.has(st.state) || st.state === "waiting-approval") {
      this.calm(c);
      c.finishedAt = c.error = c.limit = null;
    }
    if (st.state === "error" && before !== "error") {
      const kind = st.error?.kind;
      if (kind === "limit") {
        c.limitOf = c.company;
        this.calm(c);
        c.soon = setTimeout(() => void this.atLimit(id, c), LIMIT_AFTER_MS);
        c.soon.unref?.();
      } else if (!this.d.looking(id)) c.error = { kind: kind === "auth" ? "auth" : "other", at: Date.now() };
    } else if (st.state !== "error" && before === "error") {
      this.calm(c);
      c.error = c.limit = null;
    }
    this.d.changed();
  }

  /** Stopped at a limit, and it didn't move: until when, if anyone knows. */
  private async atLimit(id: string, c: Kept) {
    c.soon = null;
    if (c.state !== "error" || c.limit) return;
    const limit = { until: null as number | null, seen: this.d.looking(id) };
    c.limit = limit;
    this.d.changed();
    if (this.d.on()) await this.askReset(id, c);
  }
  private async askReset(id: string, c: Kept) {
    const limit = c.limit;
    if (!limit) return;
    this.asked.add(limit);
    const at = await this.d.resetAt(c.limitOf ?? c.company, id).catch(() => null);
    if (c.limit !== limit) return;
    if (at && at > Date.now()) limit.until = at;
    // Nobody knows when, and you have seen it: nothing left to wait for.
    else if (limit.seen) c.limit = null;
    else return;
    this.d.changed();
  }

  /** You opened it, or came back to it. */
  seen(id: string) {
    const c = this.chats.get(id);
    if (!c || (!c.finishedAt && !c.error && (!c.limit || c.limit.seen))) return;
    c.finishedAt = c.error = null;
    if (c.limit) c.limit.seen = true;
    if (c.limit && c.limit.until === null && this.asked.has(c.limit)) c.limit = null;
    this.d.changed();
  }

  /** The chat goes on under another id (/clear). */
  rekey(before: string) {
    const c = this.chats.get(before);
    if (!c) return;
    this.calm(c);
    this.chats.delete(before);
    this.d.changed();
  }

  /** Now and then: a chat that closed without a word is no longer at work, and the network may be back. */
  check() {
    const was = JSON.stringify(this.facts(false));
    for (const [id, c] of this.chats) {
      if (c.limit && c.limit.until === null && !this.asked.has(c.limit) && this.d.on()) void this.askReset(id, c);
      if (this.d.status(id)) continue;
      // Deleted: nothing of it is left to open. (A new chat is only in the list after a moment.)
      if (Date.now() - c.at > MOVED_KEPT_MS && !this.d.exists(id)) {
        this.calm(c);
        this.chats.delete(id);
        continue;
      }
      c.doing = null;
      c.agents = [];
    }
    this.offline = !this.d.online();
    if (JSON.stringify(this.facts(false)) !== was) this.d.changed();
  }

  facts(names: boolean): Facts {
    const now = Date.now();
    const chats: ChatFact[] = [];
    const asks = new Map<string, PermissionRequest>();
    for (const p of this.pending) if (p.conversationId && (!asks.has(p.conversationId) || p.createdAt < asks.get(p.conversationId)!.createdAt)) asks.set(p.conversationId, p);
    for (const id of asks.keys()) this.chat(id);
    for (const [id, c] of this.chats) {
      if (c.moved && now - c.moved.at > MOVED_KEPT_MS) c.moved = null;
      const ask = asks.get(id);
      if (!ask && !c.doing && !c.agents.length && !c.error && !c.limit && !c.finishedAt && !c.moved) {
        // (A state is remembered for as long as something may come of it.)
        if (!c.soon && c.state === "idle" && now - c.at > MOVED_KEPT_MS) this.chats.delete(id);
        continue;
      }
      const title = names ? this.d.title(id) : null;
      chats.push({
        id,
        ws: this.d.ws,
        company: c.limit ? (c.limitOf ?? c.company) : c.company,
        ...(title ? { title: title.replace(/\s+/g, " ").slice(0, 80) } : {}),
        doing: c.doing,
        agents: c.agents,
        needs: ask ? { kind: ask.questions ? "question" : "approval", at: Date.parse(ask.createdAt) || now } : null,
        error: c.error,
        limit: c.limit,
        finishedAt: c.finishedAt,
        moved: c.moved,
      });
    }
    const usage = ([["claude", this.usage.claude ?? null], ["codex", this.usage.codex ?? null], ["gemini", this.d.geminiUsage()]] as const).map(([company, u]) => ({ ws: this.d.ws, company, percent: percentOf(u, now) })).filter((u) => u.percent > 0);
    return { chats, usage, syncingSince: this.syncingSince, offline: this.offline, update: this.update };
  }

  stop() {
    for (const c of this.chats.values()) this.calm(c);
  }
}
