// When a chat stops at its plan's usage limit (Settings > Accounts > Usage limits, on unless
// you turned it off), it carries on with another company's model of the same ability, which
// gets the whole chat; the window's model chip moves with it. When every plan it could go to is
// at its limit too, it waits for the first one to reset and carries on then by itself (Figma
// "Antigravity (for review)" G3), unless that's turned off. Rules:
// - each company once per message of yours: one already tried for this message isn't tried
//   again, so it never goes back and forth;
// - you win: if you send or pick another model while it decides (or while it waits for a reset),
//   it does nothing;
// - the other side must be signed in (otherwise it says so);
// - the app's reason goes to the model as a note, not as words of yours. It names the agents the
//   chat's own program was running (they can't move: they end with it), so their work gets done.

import type { AgentRun, ChatStatus, ModelChoice } from "../../shared/types";
import { companyOfId, matchingModel, type Company } from "../../shared/models";

export interface LimitDeps {
  /** On for this chat? (Settings, or the automation's own switch for its runs.) */
  enabled: (id: string) => boolean;
  /** Carry on by itself when a limit resets? (Settings; off for automations' runs.) */
  resumeEnabled?: (id: string) => boolean;
  models: () => Promise<ModelChoice[]>;
  /** Whether this company's program is signed in here. */
  signedIn: (company: Company, id: string) => Promise<boolean>;
  /** When this company's plan has room again (ms), if known. */
  resetAt?: (company: Company, id: string) => Promise<number | null>;
  status: (id: string) => ChatStatus | null;
  /** The model chosen in the chat's message box. */
  chosenModel: (id: string) => string | undefined;
  saveModel: (id: string, model: string) => void;
  send: (args: { id: string; cwd: string; model: string; permissionMode: string; text: string; context: string }) => Promise<{ ok: boolean; err?: string }>;
  modelSwitched: (id: string, model: string) => void;
  /** A chat now waits for a reset (or no longer does: null). */
  waiting?: (id: string, wait: { at: number; model: string; label: string } | null) => void;
  toast: (text: string) => void;
  log: (text: string) => void;
}

/** How a company's plan is named in what the app says. */
export const PLAN_NAME: Record<Company, string> = { Anthropic: "Claude", OpenAI: "ChatGPT", Google: "Google" };
const SIGN_IN: Record<Company, string> = { Anthropic: "Sign in to Claude", OpenAI: "Sign in to ChatGPT", Google: "Sign in to Google" };

/** A reset this far off isn't waited for (a weekly limit days away): the chat just stops. */
const LONGEST_WAIT_MS = 24 * 60 * 60 * 1000;
/** Carrying on a little after the reset time, so the plan has its room back for sure. */
const AFTER_RESET_MS = 60_000;

/** Without a message of yours to count from: agents that failed this recently belong to this stop. */
const RECENT_MS = 30 * 60_000;

/** The agents this stop cut off: still running (they end when the chat moves), or failed since your message. */
export function cutOff(agents: AgentRun[] | undefined, since: number): CutOff[] {
  return (agents ?? []).filter((a) => a.status === "running" || (a.status === "failed" && (a.endedAt ?? 0) >= since)).map((a) => ({ id: a.id, name: a.description.split("\n")[0].slice(0, 80), failed: a.status === "failed" }));
}

interface CutOff {
  id: string;
  name: string;
  /** It had already failed when the chat stopped. */
  failed?: boolean;
  /** Its chat's session has closed since: how it ended isn't known. */
  unsure?: boolean;
}

/**
 * Of the agents under way when a chat began to wait for a reset, the ones not finished when it
 * goes on: they may have ended meanwhile, and one still running goes on by itself unless the chat
 * moves to another company's model. One the chat no longer knows (its session closes after a quiet
 * while) may have finished: that is said, not guessed.
 */
export function stillUnfinished(then: CutOff[], now: AgentRun[] | undefined, moves: boolean): CutOff[] {
  return then.flatMap((c) => {
    const a = now?.find((x) => x.id === c.id);
    if (!a) return [{ ...c, unsure: !c.failed }];
    return a.status === "failed" || (a.status === "running" && moves) ? [c] : [];
  });
}

export function unfinishedNote(agents: CutOff[]): string {
  if (!agents.length) return "";
  const list = (which: CutOff[], what: string) =>
    which.length ? ` ${which.length === 1 ? "An agent" : `${which.length} agents`} it had started ${what}: ${which.slice(0, 20).map((a) => `"${a.name}"`).join(", ")}${which.length > 20 ? `, and ${which.length - 20} more` : ""}.` : "";
  return `${list(agents.filter((a) => !a.unsure), "didn't finish")}${list(agents.filter((a) => a.unsure), "may or may not have finished (the answer is gone)")} Look in the chat above for what was asked, check the files for what is already done, then see that the rest gets done.`;
}

export class LimitSwitcher {
  // Order of events per chat (a counter, so two in the same millisecond still have an order).
  private seq = 0;
  private sentAt = new Map<string, number>();
  /** The same moments on the clock (which agents failed since). */
  private sentTime = new Map<string, number>();
  /** The companies tried for each chat since your last message there. */
  private tried = new Map<string, { since: number; companies: Set<Company> }>();
  private resumes = new Map<string, NodeJS.Timeout>();
  /** What each wait is (for a window that opens later). */
  private waitInfo = new Map<string, { at: number; label: string }>();
  constructor(private d: LimitDeps) {}

  /** You sent something to this chat: the next limit may move it again, and a wait for a reset is off. */
  sent(id: string) {
    this.sentAt.set(id, ++this.seq);
    // A follow-up sent while it works belongs to the same stretch of work: agents count from its start.
    const st = this.d.status(id);
    if (!this.sentTime.has(id) || !st || st.state === "idle" || st.state === "error") this.sentTime.set(id, Date.now());
    this.tried.delete(id);
    this.cancelResume(id);
  }

  /** Called off: the chat no longer carries on by itself at a reset. */
  cancelResume(id: string) {
    const t = this.resumes.get(id);
    if (!t) return;
    clearTimeout(t);
    this.resumes.delete(id);
    this.waitInfo.delete(id);
    this.d.waiting?.(id, null);
  }

  /** The chats waiting for a reset now. */
  waits(): { conversationId: string; at: string; label: string }[] {
    return [...this.waitInfo].map(([conversationId, w]) => ({ conversationId, at: new Date(w.at).toISOString(), label: w.label }));
  }

  private agentsCutOff(id: string): CutOff[] {
    return cutOff(this.d.status(id)?.agents, this.sentTime.get(id) ?? Date.now() - RECENT_MS);
  }

  /** The companies already tried for this chat since your last message. */
  private triedFor(id: string): Set<Company> {
    const since = this.sentAt.get(id) ?? 0;
    const t = this.tried.get(id);
    if (t && t.since === since) return t.companies;
    const fresh = { since, companies: new Set<Company>() };
    this.tried.set(id, fresh);
    return fresh.companies;
  }

  /** The chat stopped at a usage limit on `model`. Resolves to the model it moved to, if it did. */
  async atLimit(id: string, model: string | null, mode: string, cwd: string): Promise<string | null> {
    if (!model) return null;
    const company = companyOfId(model);
    const from = PLAN_NAME[company];
    const tried = this.triedFor(id);
    tried.add(company);
    const chosen = this.d.chosenModel(id);
    if (!this.d.enabled(id)) return this.waitForReset(id, model, mode, cwd, chosen, null);
    const models = await this.d.models();
    // The best match among the companies not tried yet; one not signed in is skipped (and said, if it was the only one).
    const skip = new Set<Company>(tried);
    let notSignedIn: Company | null = null;
    let to: ModelChoice | null = null;
    for (;;) {
      to = matchingModel(model, models, [...skip]);
      if (!to) break;
      const c = to.company ?? companyOfId(to.value);
      if (await this.d.signedIn(c, id)) break;
      notSignedIn ??= c;
      skip.add(c);
    }
    if (!to) {
      if (notSignedIn && tried.size === 1) {
        this.d.toast(`${from}'s usage limit is reached. ${SIGN_IN[notSignedIn]} (Settings > Connections) to carry on with its models.`);
        return null;
      }
      return this.waitForReset(id, model, mode, cwd, chosen, tried.size > 1 ? "Every plan is at its usage limit." : null);
    }
    // You did something meanwhile (sent, picked another model): yours wins.
    const st = this.d.status(id);
    if ((st && st.state !== "error" && st.state !== "idle") || this.d.chosenModel(id) !== chosen) return null;
    const toCompany = to.company ?? companyOfId(to.value);
    tried.add(toCompany);
    const agents = this.agentsCutOff(id);
    this.d.log(`${id} reached ${from}'s usage limit: carrying on with ${to.value}`);
    const r = await this.d.send({
      id,
      cwd,
      model: to.value,
      permissionMode: mode,
      text: "Carry on.",
      context: `[Pigeon app: ${from}'s usage limit was reached, so this chat has moved to you (${to.label}). Carry on from where it stopped.${unfinishedNote(agents)}]`,
    });
    if (!r.ok) {
      this.d.log(`carrying on after the limit failed: ${r.err}`);
      this.d.toast(`${from}'s usage limit is reached, and ${to.label} couldn't take over: ${r.err ?? "try again"}`);
      return null;
    }
    this.d.saveModel(id, to.value);
    this.d.modelSwitched(id, to.value);
    this.d.toast(`${from}'s usage limit is reached: carrying on with ${to.label}`);
    return to.value;
  }

  /**
   * Nobody can take over now: the chat carries on by itself when the first of the tried plans
   * resets (within a day), with that plan's model; otherwise it says so and stops.
   */
  private async waitForReset(id: string, model: string, mode: string, cwd: string, chosen: string | undefined, stopped: string | null): Promise<null> {
    const say = (more: string) => stopped && this.d.toast(`${stopped} ${more}`);
    if (!this.d.resumeEnabled?.(id) || !this.d.resetAt) {
      say("The chat carries on when you send a message after one resets.");
      return null;
    }
    const models = await this.d.models();
    let best: { at: number; company: Company } | null = null;
    for (const c of this.triedFor(id)) {
      const at = await this.d.resetAt(c, id).catch(() => null);
      if (at && at > Date.now() && at - Date.now() < LONGEST_WAIT_MS && (!best || at < best.at)) best = { at, company: c };
    }
    if (!best) {
      say("The chat carries on when you send a message after one resets.");
      return null;
    }
    // The model to carry on with: yours if its plan resets first, else that plan's matching one.
    const own = companyOfId(model);
    const next = best.company === own ? { value: model, label: models.find((m) => m.value === model)?.label ?? model } : matchingModel(model, models.filter((m) => (m.company ?? companyOfId(m.value)) === best!.company));
    if (!next) return null;
    // You did something meanwhile: yours wins.
    if (this.d.chosenModel(id) !== chosen) return null;
    this.cancelResume(id);
    const at = best.at + AFTER_RESET_MS;
    const since = this.sentAt.get(id) ?? 0;
    const agents = this.agentsCutOff(id);
    const timer = setTimeout(() => void this.resume(id, next.value, next.label, PLAN_NAME[best!.company], mode, cwd, since, chosen, agents), at - Date.now());
    this.resumes.set(id, timer);
    this.waitInfo.set(id, { at, label: next.label });
    this.d.waiting?.(id, { at, model: next.value, label: next.label });
    this.d.log(`${id}: every plan is at its limit; carrying on with ${next.value} at ${new Date(at).toISOString()}`);
    return null;
  }

  private async resume(id: string, model: string, label: string, plan: string, mode: string, cwd: string, since: number, chosen: string | undefined, agents: CutOff[]) {
    this.resumes.delete(id);
    this.waitInfo.delete(id);
    this.d.waiting?.(id, null);
    // Anything of yours since (a message, another model, a reply under way) wins.
    const st = this.d.status(id);
    if ((this.sentAt.get(id) ?? 0) !== since || this.d.chosenModel(id) !== chosen || (st && st.state !== "error" && st.state !== "idle")) return;
    this.tried.delete(id);
    const left = stillUnfinished(agents, st?.agents, !!chosen && companyOfId(chosen) !== companyOfId(model));
    const r = await this.d.send({ id, cwd, model, permissionMode: mode, text: "Carry on.", context: `[Pigeon app: ${plan}'s usage limit has reset, so this chat carries on (${label}). Carry on from where it stopped.${unfinishedNote(left)}]` });
    if (!r.ok) {
      this.d.toast(`${plan}'s limit has reset, but ${label} couldn't carry on: ${r.err ?? "try again"}`);
      return;
    }
    if (model !== chosen) {
      this.d.saveModel(id, model);
      this.d.modelSwitched(id, model);
    }
    this.d.toast(`${plan}'s limit has reset: carrying on with ${label}`);
  }
}
