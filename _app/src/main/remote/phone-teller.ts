// What happens on this PC, as news for your phone (phone-news.ts keeps and sends it): chats that
// finish, what waits for an answer, a PC that wants to join, and what Percy writes. Private chats
// and automations you want no word of are left out here, before anything is kept.

import type { AlertWhy } from "../alert";
import { AlertWatcher } from "../alert";
import type { Pairing } from "../../shared/guide";
import type { ChatStatus, PermissionRequest } from "../../shared/types";
import type { PercyState } from "../../percy/types";
import { unread } from "../../percy/messages";
import { phoneText } from "../../percy/telegram";
import { WAIT_MS, type PhoneNewsBox } from "./phone-news";

export interface TellerDeps {
  box: PhoneNewsBox;
  /** This chat is on this PC's screen, and you're there. */
  looking: (id: string) => boolean;
  hidden: (id: string) => boolean;
  title: (id: string) => string | null;
  /** The last thing said in it, in a line. */
  line: (id: string) => string | null;
  status: (id: string) => Pick<ChatStatus, "error"> | null | undefined;
  /** An automation's run says how much of it you want to hear. */
  tellMe: (id: string) => "always" | "needs" | "never" | null;
  /** When this chat's plan has room again. */
  room: (id: string) => Promise<number | null>;
  /** Did Percy write this on this PC (the others tell of their own)? */
  percyWrote: (message: string) => boolean;
  now?: () => number;
}

const WORKING = ["thinking", "running-tool", "writing"];
const oneLine = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, 300);

export class PhoneTeller {
  private ends: AlertWatcher;
  private asked = new Set<string>();
  private joining: string | null = null;
  private percyKnown: Set<string> | null = null;
  private percyNew = new Set<string>();
  private quiet = 0;
  private now: () => number;

  constructor(private d: TellerDeps) {
    this.now = d.now ?? Date.now;
    this.ends = new AlertWatcher((id, why) => void this.ended(id, why));
  }

  status(st: ChatStatus) {
    this.ends.note(st);
    // (At work again: what it said before is old.)
    if (st.conversationId && WORKING.includes(st.state) && this.d.box.list().some((n) => n.chat === st.conversationId)) this.d.box.seen([st.conversationId]);
  }

  private async ended(id: string, why: AlertWhy) {
    // (What it asks comes with its words, from `asks`.)
    if (why === "needs-you" || this.d.hidden(id) || this.d.looking(id)) return;
    const tell = this.d.tellMe(id);
    if (tell === "never" || (tell === "needs" && why === "finished")) return;
    const error = why === "stopped" ? this.d.status(id)?.error : null;
    const at = this.now();
    const limit = error?.kind === "limit";
    const until = limit ? await this.d.room(id).catch(() => null) : null;
    if (this.d.looking(id)) return;
    this.d.box.add({ chat: id, kind: limit ? "limit" : why, title: this.d.title(id) ?? "A chat", line: oneLine(why === "finished" ? this.d.line(id) : error?.title), at, ...(limit ? { until } : {}) });
  }

  /** Everything that waits for an answer from you now. */
  asks(waiting: PermissionRequest[]) {
    const now = new Set<string>();
    for (const p of waiting) {
      if (this.d.hidden(p.conversationId)) continue;
      const tag = `ask:${p.requestId}`;
      now.add(tag);
      if (this.asked.has(tag)) continue;
      this.asked.add(tag);
      const q = p.questions?.[0];
      this.d.box.tell({ kind: q ? "question" : "approval", tag, title: this.d.title(p.conversationId) ?? "A chat", text: q ? q.question : [p.title, oneLine(p.body)].filter(Boolean).join("\n"), at: this.now(), chat: p.conversationId }, WAIT_MS);
    }
    const over = [...this.asked].filter((t) => !now.has(t));
    for (const t of over) this.asked.delete(t);
    if (over.length) this.d.box.clear(over);
  }

  pairing(p: Pairing | null) {
    const r = p?.joined ? p.requests.find((x) => !x.answeredElsewhere) : null;
    const tag = r ? `join:${r.pcId}` : null;
    if (tag === this.joining) return;
    if (this.joining) this.d.box.clear([this.joining]);
    this.joining = tag;
    if (r && tag) this.d.box.tell({ kind: "joining", tag, title: `${r.name} wants to join`, text: "Is it yours? It would get your chats, passwords and keys.", at: this.now() }, WAIT_MS);
  }

  /** Percy's chat as it is now: what's new in it goes to your phone, until you've read it. */
  percy(s: PercyState) {
    const open = s.settings.on ? unread(s.messages) : [];
    const ids = new Set(open.map((m) => m.id));
    this.quiet = s.snoozedUntil ?? 0;
    // (What was there when Pigeon started isn't new; a phone may still show some of it.)
    if (!this.percyKnown) {
      this.percyKnown = new Set(s.messages.map((m) => m.id));
      for (const t of this.d.box.showing("percy:")) this.percyNew.add(t.slice(6));
    }
    for (const m of open) {
      if (this.percyKnown.has(m.id)) continue;
      this.percyKnown.add(m.id);
      if (!this.d.percyWrote(m.id)) continue;
      const act = m.action ? s.actions[m.action] : null;
      const text = [phoneText(m.text, s.chats), act?.state === "waiting" ? `He asks: ${act.title}` : ""].filter(Boolean).join("\n\n");
      if (!text) continue;
      this.percyNew.add(m.id);
      this.d.box.tell({ kind: "percy", tag: `percy:${m.id}`, title: "Percy", text, at: m.at, percy: m.id }, WAIT_MS, () => this.quiet);
    }
    const read = [...this.percyNew].filter((id) => !ids.has(id));
    for (const id of read) this.percyNew.delete(id);
    if (read.length) this.d.box.clear(read.map((id) => `percy:${id}`));
  }
}
