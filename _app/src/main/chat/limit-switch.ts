// When a chat stops at its plan's usage limit (Settings > Accounts > Usage limits, on unless
// you turned it off), it carries on with the other company's model of the same ability, which
// gets the whole chat; the window's model chip moves with it. Rules:
// - once per message of yours: if the other side is at its limit too, it stops there instead
//   of going back and forth;
// - you win: if you send or pick another model while it decides, it does nothing;
// - the other side must be signed in (otherwise it says so);
// - the app's reason goes to the model as a note, not as words of yours.

import type { ChatStatus, ModelChoice } from "../../shared/types";
import { matchingModel } from "../../shared/models";

export interface LimitDeps {
  /** On for this chat? (Settings, or the automation's own switch for its runs.) */
  enabled: (id: string) => boolean;
  models: () => Promise<ModelChoice[]>;
  openAiSignedIn: () => Promise<boolean>;
  status: (id: string) => ChatStatus | null;
  /** The model chosen in the chat's message box. */
  chosenModel: (id: string) => string | undefined;
  saveModel: (id: string, model: string) => void;
  send: (args: { id: string; cwd: string; model: string; permissionMode: string; text: string; context: string }) => Promise<{ ok: boolean; err?: string }>;
  modelSwitched: (id: string, model: string) => void;
  toast: (text: string) => void;
  log: (text: string) => void;
}

const isOpenAi = (model: string) => /^(gpt-|o\d|codex)/i.test(model);

export class LimitSwitcher {
  // Order of events per chat (a counter, so two in the same millisecond still have an order).
  private seq = 0;
  private switchedAt = new Map<string, number>();
  private sentAt = new Map<string, number>();
  constructor(private d: LimitDeps) {}

  /** You sent something to this chat: the next limit may move it again. */
  sent(id: string) {
    this.sentAt.set(id, ++this.seq);
  }

  /** The chat stopped at a usage limit on `model`. Resolves to the model it moved to, if it did. */
  async atLimit(id: string, model: string | null, mode: string, cwd: string): Promise<string | null> {
    if (!this.d.enabled(id) || !model) return null;
    const from = isOpenAi(model) ? "ChatGPT" : "Claude";
    if ((this.switchedAt.get(id) ?? 0) > (this.sentAt.get(id) ?? 0)) {
      this.d.toast("Both plans are at their usage limit. The chat carries on when one resets.");
      return null;
    }
    const chosen = this.d.chosenModel(id);
    const to = matchingModel(model, await this.d.models());
    if (!to) return null;
    if (to.company === "OpenAI" && !(await this.d.openAiSignedIn())) {
      this.d.toast(`${from}'s usage limit is reached. Sign in to ChatGPT (Settings > Accounts) to carry on with ${to.label}.`);
      return null;
    }
    // You did something meanwhile (sent, picked another model): yours wins.
    const st = this.d.status(id);
    if ((st && st.state !== "error" && st.state !== "idle") || this.d.chosenModel(id) !== chosen) return null;
    this.d.log(`${id} reached ${from}'s usage limit: carrying on with ${to.value}`);
    this.switchedAt.set(id, ++this.seq);
    const r = await this.d.send({
      id,
      cwd,
      model: to.value,
      permissionMode: mode,
      text: "Carry on.",
      context: `[Conversations app: ${from}'s usage limit was reached, so this chat has moved to you (${to.label}). Carry on from where it stopped.]`,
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
}
