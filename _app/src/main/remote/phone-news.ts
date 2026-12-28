// What your phone is told about: chats that finished or stopped, questions and approvals, a PC
// that wants to join, and everything Percy writes. Kept here because only the PC knows whether
// you've seen it on its screen already: then your phone stays quiet, and what it showed goes.
//
// It goes two ways: over the phone link while the app is connected, and as a push (relay/) when
// it isn't. A push is sealed with a key only the phone and its PCs have (pushKey in
// src/phone/native.ts); the relay and Google carry it without being able to read it.

import fs from "node:fs";
import type { WidgetUsage } from "../../shared/plan-limits";
import { DEFAULT_WANTS, type PhoneMessage, type PhoneNews, type PhonePush, type PhoneRing, type PhoneWants, type WantKey } from "../../shared/phone-news";

export interface Subscriber {
  /** null: this phone doesn't allow notifications. */
  wants: PhoneWants | null;
  token: string | null;
  key: string | null;
  /** The usage widget is on its home screen. */
  widget?: boolean;
  /** A push to this token has got through. */
  works?: boolean;
  /** Its app can ring (it is new enough, and may notify). */
  rings?: boolean;
}
interface Saved {
  v: 1;
  news: PhoneNews[];
  phones: Record<string, Subscriber>;
  /** Percy writes by Telegram too: as you set it, or null for the usual (only while no phone app gets it). */
  telegram: boolean | null;
  /** What a phone may be showing now, and the chat it's about. */
  shown: Record<string, string | null>;
}
export interface PhoneNewsDeps {
  file: string;
  now?: () => number;
  /** Seconds since you touched this PC. */
  idle: () => number;
  /** To one phone: over the link when it's connected, and as a push when it has a token. */
  deliver: (phone: string, to: Subscriber, m: PhoneMessage, urgent: boolean) => void;
  /** This phone's app is connected now. */
  here?: (phone: string) => boolean;
  /** The link to the phones is open (else nothing gets out, not even a push). */
  connected?: () => boolean;
  /** The list changed: phones that are connected show it. */
  changed: (news: PhoneNews[]) => void;
  /** Whether Percy uses Telegram may have changed. */
  reach?: () => void;
  log?: (text: string) => void;
}

const KEEP = 50;
const KEEP_MS = 7 * 24 * 60 * 60_000;
/** At this PC: touched it this recently. */
export const HERE_S = 120;
/** What needs you, or Percy wrote, while you're at this PC: so long you have to see it here first. */
export const WAIT_MS = 60_000;
const BEAT_MS = 5_000;
const USAGE_MS = 10 * 60_000;
/** A finished chat's news goes to the phone once you've left; after this long it's old. */
const OLD_MS = 6 * 60 * 60_000;
const KEEP_SHOWN = 300;
/** A push holds 4 KB: the words are cut to this many bytes. */
const TEXT_BYTES = 1900;

const isWants = (v: unknown): PhoneWants | null => {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  return Object.fromEntries(Object.entries(DEFAULT_WANTS).map(([k, d]) => [k, typeof o[k] === "boolean" ? o[k] : d])) as unknown as PhoneWants;
};
const token = (v: unknown) => (typeof v === "string" && /^[A-Za-z0-9_:.-]{20,1000}$/.test(v) ? v : null);
const key = (v: unknown) => (typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v) ? v : null);

/** Cut to so many bytes, at a letter. */
export function cutBytes(text: string, most: number): string {
  if (Buffer.byteLength(text) <= most) return text;
  let out = "";
  let n = 0;
  for (const c of text) {
    n += Buffer.byteLength(c);
    if (n > most - 3) break;
    out += c;
  }
  return `${out.trimEnd()}…`;
}

export class PhoneNewsBox {
  private s: Saved;
  /** Waiting: until `at` (null: once you've left this PC), and never during a quiet you asked for. `fresh`: when its age counts from. */
  private held = new Map<string, { push: PhonePush; at: number | null; quiet?: () => number; fresh: number }>();
  /** For when the link is open again: what to show, and what to take away. */
  private unsent = new Map<string, PhonePush>();
  private uncleared = new Set<string>();
  private beat: NodeJS.Timeout | null = null;
  private now: () => number;

  constructor(private d: PhoneNewsDeps) {
    this.now = d.now ?? Date.now;
    let was: Partial<Saved> = {};
    try {
      was = JSON.parse(fs.readFileSync(d.file, "utf8")) as Partial<Saved>;
    } catch {}
    const phones: Saved["phones"] = {};
    for (const [id, p] of Object.entries(was.phones ?? {})) phones[id] = { wants: isWants(p?.wants), token: token(p?.token), key: key(p?.key), ...(p?.widget ? { widget: true } : {}), ...(p?.works ? { works: true } : {}), ...(p?.rings ? { rings: true } : {}) };
    this.s = { v: 1, news: Array.isArray(was.news) ? was.news.filter((n) => typeof n?.chat === "string" && typeof n.at === "number") : [], phones, telegram: typeof was.telegram === "boolean" ? was.telegram : null, shown: was.shown && typeof was.shown === "object" ? was.shown : {} };
    for (const n of this.s.news) this.s.shown[`chat:${n.chat}`] = n.chat;
    // What a chat asked, or a PC that wanted to join, ended with the Pigeon that said it.
    for (const t of Object.keys(this.s.shown)) if (/^(ask|join):/.test(t)) this.uncleared.add(t);
  }

  private save() {
    try {
      fs.writeFileSync(this.d.file, JSON.stringify(this.s, null, 2), { mode: 0o600 });
    } catch (e) {
      this.d.log?.(`what the phone is told couldn't be saved: ${(e as Error).message}`);
    }
  }

  // ------------------------------------------------------------ the list ("Needs you")

  list(): PhoneNews[] {
    const from = this.now() - KEEP_MS;
    return this.s.news.filter((n) => n.at > from);
  }

  /** A chat finished, stopped or ran into its plan's limit, and you aren't looking at it. */
  add(n: PhoneNews, push = true) {
    this.s.news = [n, ...this.list().filter((x) => x.chat !== n.chat)].slice(0, KEEP);
    this.save();
    this.d.changed(this.list());
    if (push) this.tell({ kind: "finished", tag: `chat:${n.chat}`, title: n.title, text: n.line || (n.kind === "finished" ? "Finished" : n.kind === "limit" ? "Waiting for your plan to have room" : "Stopped"), at: n.at, chat: n.chat }, null);
  }

  /** You've seen these (here or on the phone), or they went on. */
  seen(chats: string[]) {
    const gone = new Set(chats);
    const left = this.s.news.filter((n) => !gone.has(n.chat));
    if (left.length !== this.s.news.length) {
      this.s.news = left;
      this.save();
      this.d.changed(this.list());
    }
    this.clear(chats.map((c) => `chat:${c}`));
  }

  /** A chat became private: nothing of it stays, here or on a phone. */
  forget(chat: string) {
    this.seen([chat]);
    this.clear([...[...this.held].filter(([, h]) => h.push.chat === chat).map(([t]) => t), ...[...this.unsent].filter(([, p]) => p.chat === chat).map(([t]) => t), ...Object.keys(this.s.shown).filter((t) => this.s.shown[t] === chat)]);
  }

  /** What a phone may be showing, of one sort ("percy:"). */
  showing(sort: string): string[] {
    return Object.keys(this.s.shown).filter((t) => t.startsWith(sort));
  }

  // ------------------------------------------------------------ what a phone shows

  /**
   * Tells the phones. While you're at this PC it waits: `waits` ms (you may see it here first), or
   * null: until you've left. Away from it, it goes at once. `quiet`: not until then, asked again
   * each time (you may end it early).
   */
  tell(push: PhonePush, waits: number | null, quiet?: () => number) {
    if (!Object.values(this.s.phones).some((p) => p.wants?.[push.kind])) return;
    const p = { ...push, title: cutBytes(push.title, 240), text: cutBytes(push.text, TEXT_BYTES) };
    const now = this.now();
    if (now >= (quiet?.() ?? 0) && this.d.idle() >= HERE_S) return this.send(p);
    this.held.set(p.tag, { push: p, at: waits === null ? null : now + waits, quiet, fresh: p.at });
    this.beat ??= setInterval(() => this.look(), BEAT_MS);
    this.beat.unref?.();
  }

  /** Does any of what waits go now? */
  look() {
    const now = this.now();
    const away = this.d.idle() >= HERE_S;
    for (const [tag, h] of [...this.held]) {
      // (Kept quiet isn't getting old.)
      if (now < (h.quiet?.() ?? 0)) h.fresh = now;
      else if (now - h.fresh > OLD_MS) this.held.delete(tag);
      else if (h.at === null ? away : now >= h.at) {
        this.held.delete(tag);
        this.send(h.push);
      }
    }
    if (!this.held.size && this.beat) {
      clearInterval(this.beat);
      this.beat = null;
    }
  }

  private send(push: PhonePush) {
    if (this.d.connected && !this.d.connected()) return void this.unsent.set(push.tag, push);
    this.uncleared.delete(push.tag);
    this.s.shown[push.tag] = push.chat ?? null;
    const all = Object.keys(this.s.shown);
    for (const t of all.slice(0, Math.max(0, all.length - KEEP_SHOWN))) delete this.s.shown[t];
    this.save();
    for (const [id, p] of Object.entries(this.s.phones)) if (p.wants?.[push.kind]) this.d.deliver(id, p, { k: "show", news: push }, true);
  }

  /** Read, answered or over: what waits isn't sent, and what a phone shows goes. */
  clear(tags: string[]) {
    for (const t of tags) this.held.delete(t), this.unsent.delete(t);
    const there = tags.filter((t) => t in this.s.shown);
    if (!there.length) return;
    if (this.d.connected && !this.d.connected()) return there.forEach((t) => this.uncleared.add(t));
    for (const t of there) delete this.s.shown[t], this.uncleared.delete(t);
    this.save();
    for (const [id, p] of Object.entries(this.s.phones)) if (p.wants) this.d.deliver(id, p, { k: "clear", tags: there, at: this.now() }, false);
  }

  /** The link is open: what had to wait for it goes. */
  opened() {
    const now = this.now();
    if (this.uncleared.size) this.clear([...this.uncleared]);
    for (const [t, p] of [...this.unsent]) {
      this.unsent.delete(t);
      if (now - p.at <= OLD_MS) this.send(p);
    }
  }

  private usageSent = { at: 0, said: "" };
  private usageLater: NodeJS.Timeout | null = null;
  /** Newer usage, for phones with the widget: not more than once in ten minutes, and it doesn't wake a sleeping phone. */
  usage(all: WidgetUsage[]) {
    if (this.usageLater) clearTimeout(this.usageLater);
    this.usageLater = null;
    const said = JSON.stringify(all.map((p) => [p.name, p.session?.pct, p.week?.pct]));
    const to = Object.entries(this.s.phones).filter(([, p]) => p.widget && p.token);
    if (!all.length || !to.length || said === this.usageSent.said) return;
    const wait = this.usageSent.at + USAGE_MS - this.now();
    if (wait > 0) {
      this.usageLater = setTimeout(() => this.usage(all), wait);
      this.usageLater.unref?.();
      return;
    }
    this.usageSent = { at: this.now(), said };
    for (const [id, p] of to) this.d.deliver(id, p, { k: "usage", usage: all, at: this.now() }, false);
  }

  // ------------------------------------------------------------ Percy calls

  private ringers() {
    if (this.d.connected && !this.d.connected()) return [];
    return Object.entries(this.s.phones).filter(([id, p]) => p.rings && p.key && (p.works || this.d.here?.(id)));
  }
  /** There is a phone that would ring now. */
  canRing(): boolean {
    return this.ringers().length > 0;
  }
  /** At once, wherever you are: that is what a call is. To how many it went. */
  ring(r: Omit<PhoneRing, "k">): number {
    const to = this.ringers();
    for (const [id, p] of to) this.d.deliver(id, p, { k: "ring", ...r }, true);
    return to.length;
  }
  hush(id: string, taken: boolean) {
    for (const [phone, p] of this.ringers()) this.d.deliver(phone, p, { k: "hush", id, taken }, true);
  }
  /** The key a phone seals its own words with (its answer to a ring). */
  keyOf(phone: string): string | null {
    return this.s.phones[phone]?.key ?? null;
  }

  // ------------------------------------------------------------ the phones

  /** What a phone wants to hear, and where a push reaches it (it says so each time it connects; no `token`: it doesn't know yet). */
  subscribe(phone: string, v: Record<string, unknown>) {
    const was = this.s.phones[phone];
    const next: Subscriber = { wants: v.wants === null ? null : (isWants(v.wants) ?? { ...DEFAULT_WANTS }), token: "token" in v ? token(v.token) : (was?.token ?? null), key: key(v.key), ...(v.widget === true ? { widget: true } : {}), ...(v.rings === true ? { rings: true } : {}) };
    if (was?.works && was.token === next.token) next.works = true;
    if (JSON.stringify(was) === JSON.stringify(next)) return;
    this.s.phones[phone] = next;
    this.save();
    // (A new address: tried with a message that shows nothing.)
    if (next.token && next.key && !next.works) this.d.deliver(phone, next, { k: "clear", tags: [], at: this.now() }, false);
    this.d.reach?.();
  }
  /** These phones are the ones allowed now: others are forgotten. */
  keep(phones: string[]) {
    const gone = Object.keys(this.s.phones).filter((id) => !phones.includes(id));
    if (!gone.length) return;
    for (const id of gone) delete this.s.phones[id];
    this.save();
    this.d.reach?.();
  }
  /** What came of a push: it got through, or the app is gone from that phone. */
  pushed(phone: string, to: string, how: "ok" | "gone") {
    const p = this.s.phones[phone];
    if (!p || p.token !== to || (how === "ok" && p.works)) return;
    if (how === "ok") p.works = true;
    else this.s.phones[phone] = { wants: p.wants, token: null, key: p.key, ...(p.rings ? { rings: true } : {}) };
    this.save();
    this.d.reach?.();
  }
  /** Does this reach a phone, app open or not? */
  reaches(want: WantKey): boolean {
    return Object.values(this.s.phones).some((p) => p.works && p.wants?.[want]);
  }

  /** Percy writes by Telegram as well: what you chose, else only while the phone app doesn't get it. */
  telegram(): boolean {
    return this.s.telegram ?? !this.reaches("percy");
  }
  setTelegram(on: boolean) {
    this.s.telegram = on;
    this.save();
    this.d.reach?.();
  }

  stop() {
    if (this.beat) clearInterval(this.beat);
    this.beat = null;
    if (this.usageLater) clearTimeout(this.usageLater);
  }
}
