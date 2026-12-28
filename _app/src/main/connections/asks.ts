// A model asked for an app that isn't connected (its connect_app tool): the chat gets a card to
// connect it on. Once it is there, the chat starts afresh with the app's tools and carries on.

import type { AppOffer, ChatAsk } from "../../shared/connections";
import type { GuideCompany } from "../../shared/guide";

export interface AskDeps {
  /** What to offer for the words the model used; a sentence: there is nothing to offer, and why. */
  offer: (app: string, company: GuideCompany | null) => Promise<AppOffer | string>;
  /** The app is there now. */
  on: (o: AppOffer) => Promise<boolean>;
  running: (chat: string) => boolean;
  /** Ends the chat's idle program, so its next one is given the app. */
  release: (chat: string) => Promise<void>;
  send: (chat: string, text: string) => Promise<{ ok: boolean; err?: string }>;
  changed: () => void;
  log: (text: string) => void;
}
const MOST = 50;

export class Asks {
  private all = new Map<string, AppOffer>();
  /** Connected; the chat was still at work. */
  private ready = new Set<string>();
  private looking = false;
  private again = false;
  constructor(private d: AskDeps) {}

  list(): ChatAsk[] {
    return [...this.all].map(([chat, app]) => ({ chat, app }));
  }
  /** The model's tool: what it is told. */
  async ask(chat: string | null, words: unknown, company: GuideCompany | null): Promise<{ text: string; isError: boolean }> {
    const app = typeof words === "string" ? words.replace(/\s+/g, " ").trim().slice(0, 60) : "";
    if (!app) return { text: "Give app: the name of the app, such as “Notion”.", isError: true };
    if (!chat) return { text: "This chat can’t show a card yet. Tell the user to connect it in Settings > Connections.", isError: true };
    const o = await this.d.offer(app, company);
    if (typeof o === "string") return { text: o, isError: true };
    this.all.delete(chat);
    this.all.set(chat, o);
    this.ready.delete(chat);
    while (this.all.size > MOST) this.forget(this.all.keys().next().value!);
    this.d.changed();
    return { text: `The user now sees a card in this chat to ${o.signIn ? "sign in to" : "connect"} ${o.title}. Say in one short sentence that it ${o.signIn ? "needs them to sign in again" : "isn’t connected yet"}, and end your turn. Don’t explain how: the card does that. Once they have done it, this chat carries on by itself and you have the app’s tools.`, isError: false };
  }
  /** "Not now", or the chat is gone. */
  forget(chat: string) {
    this.ready.delete(chat);
    if (this.all.delete(chat)) this.d.changed();
  }
  /** Something was connected, or a chat stopped working: whoever waited for that carries on. */
  async look(): Promise<void> {
    if (!this.all.size) return;
    if (this.looking) return void (this.again = true);
    this.looking = true;
    try {
      for (const [chat, app] of [...this.all]) {
        if (!this.ready.has(chat) && !(await this.d.on(app))) continue;
        if (this.all.get(chat) !== app) continue;
        this.ready.add(chat);
        if (this.d.running(chat)) continue;
        this.forget(chat);
        await this.d.release(chat);
        const r = await this.d.send(chat, `${app.title} is connected now. Carry on.`);
        if (!r.ok) this.d.log(`${chat}: couldn't carry on with ${app.title}: ${r.err ?? "?"}`);
      }
    } finally {
      this.looking = false;
      if (this.again) {
        this.again = false;
        void this.look();
      }
    }
  }
}
