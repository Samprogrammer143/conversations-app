// Percy: one state, and everything he does. The heartbeat (tick) is plain code and only looks; what to
// do about something it finds is his judgement (judge.ts), and so are the moves at a limit. What it
// sees is written down as plain facts; whether to say any of it, how, and when is his alone (mind.ts):
// nothing in his chat is put together by code. By himself he also looks at what he keeps an eye on, and
// steps back now and then to bring what he knows up to date (look.ts). What he wants to do is held
// against your boundaries first (policy.ts, check.ts); every doing goes through `perform`: it is looked
// at once more, the chat is claimed, it is written down, and then done.

import { createHash } from "node:crypto";
import { companyOfId, matchingModel, parseModel } from "../../shared/models.ts";
import type { Attachment, ModelChoice, PermissionRequest } from "../../shared/types.ts";
import { CommandReviews } from "./reviews.ts";
import { fromOutside, withoutDoubles } from "../../percy/apps.ts";
import { AWAY_MAX, awayCard, cleanAway, untilWords } from "../../percy/away.ts";
import { cleanBounds, levelOf, LEVEL_ROWS, MOST_ORDERS, ORDER_MAX, sameOrder } from "../../percy/bounds.ts";
import { BROWSER, pageOf, pageWords, signInPage, type SiteOffer } from "../../percy/browser.ts";
import { CHECK, CHECK_MS, checkAsk, checkIn, type Asks, type Checked } from "../../percy/check.ts";
import { isBusy, look, plain, type Finding, type LiveChat } from "../../percy/checks.ts";
import { dayOf } from "../../percy/daily.ts";
import { byImportance, expected, HOLD_UNDER_LEFT, JOB_TRIES, ready, STAGGER_MS } from "../../percy/jobs.ts";
import { JUDGE, judgeAsk, JUDGE_MS, LONGEST_WAIT_MIN, ORDER, orderAsk, orderIn, span, THOUGHTS, verdictIn, type Judged, type Option, type Verdict } from "../../percy/judge.ts";
import { ACT_CLAIM_MS, JOB_CLAIM_MS, type Watch } from "../../percy/lease.ts";
import { NOTIFY_GAP_MS, unread } from "../../percy/messages.ts";
import { cleanReaction, placesOf, reactedText, reactionKey, reactionName, type Reaction } from "../../percy/reactions.ts";
import { phoneText, reachWords } from "../../percy/telegram.ts";
import { eyesText, FIRST_CALLS, LEAST_EVERY, line, LONGEST_EVERY, LOOK, LOOK_MS, lookAsk, lookIn, MOST_EYES, PAST_SHOWN, STEP, STEP_CALLS, STEP_MS, stepAsk, YOU_REMOVED } from "../../percy/look.ts";
import { ANSWERS_A_DAY, BACK_MS, DID_MAX, HANDS, HANDS_MAX, HOURS, JUST_BACK_MS, LONG_BACK_MS, LONGEST_KEPT_MS, mayDo, MIND, MIND_MS, mindAsk, mindIn, NOTICED_DAYS, PAUSE_MS, rhythm, AT_ONCE_MS, FAILS_IN_A_ROW, ringText, slotOf, WHO, type AwayEnd, type Mind, type Noticed, type Stood, type Wake } from "../../percy/mind.ts";
import { recallText, remember, type Looked } from "../../percy/recall.ts";
import { ABOUT_YOU, EXPECT_MAX, EYES_MAX, inOrder, like, MOST_POINTS, NOTE_MAX, noteText, OVER, pastName, pastText, POINT_MAX, quiet, same } from "../../percy/note.ts";
import { limitOptions, modelName, picture, planFacts } from "../../percy/picture.ts";
import { AFTER_RESET_MS, FRESH_MS, leftOf, LOOK_AGAIN_MS, moveTo, needsReading, planView, resetOf, resetSoon, modelOf, type PlanFact } from "../../percy/plans.ts";
import { chatRules, concerns, hideSecrets, newTurn, route, TOO_LONG, TRIES, visible, type Deed, type Route } from "../../percy/policy.ts";
import { PLACE, PLACE_MAX, placeText, readPlace, type Place } from "../../percy/place.ts";
import type { Store } from "../../percy/store.ts";
import { ended, UNSURE, DEEDS, DEEDS_MAX, DEEDS_MAX_ALONE, DEEDS_MS, deedsText, HARD_MOST, OPEN_WORDS, portion, WORD, WORD_BACK_MS, WORD_MS, WORD_QUIET_MS, wordAsk, wordIn, WORDS_MAX, wordsText, type Spoken, type Word } from "../../percy/word.ts";
import { cleanPercySettings, COMPANIES, imagesLabel, MOST_IMAGES, OLD_KINDS, PLAN, type Action, type Away, type Bounds, type Company, type Eye, type Job, type LogEntry, type Message, type Moment, type NotePoint, type Open, type OpenWith, type Order, type PastPoint, type PercyFacts, type PercySettings, type PercyState, type PlanView, type Section } from "../../percy/types.ts";
import { actOn } from "./browser.ts";
import { PICTURE_TOKENS, type Asking, type CorePorts, type Thought, type Tools } from "./ports.ts";
import type { LiveCall } from "./calls.ts";
import { callText, MISSED, ON_THE_PHONE, spokenText, withCalls, type Call, type NotAnswered } from "../../percy/calls.ts";
import { newHands, toolsFor, type Hands, type Own } from "./tools.ts";

const MIN = 60_000;
const TAKE_OVER_MS = 25 * MIN;
/** So many moments he can keep for himself, with so many letters of what you wrote for each. */
const MOST_MOMENTS = 30;
const MOMENT_WORDS = 6000;
/** The PC he set one on is off: another one does it after this. */
const MOMENT_OVER_MS = 5 * MIN;
const FIXING_SHOWN_MS = 30_000;
const NIGHT_WAITS_MS = 20 * MIN;
/** He steps back this often at most, when chats or apps have changed. */
const STEP_EVERY_MS = 4 * 60 * MIN;
/** How much of your chat with him the check is shown, in letters. */
const CHECK_TALK = 40_000;
/** And when it looks at a step of one of his chats: the work it belongs to says most of it. */
const CHECK_TALK_STEP = 16_000;
/** As much of a file's new text as the check is shown, when a chat writes in its own folder. */
const WRITTEN_MAX = 4000;
/** One line of the Log for a chat's requests holds the latest of them. */
const ANSWERS_SHOWN = 1500;
/** The chats he is shown by name then. */
const STEP_CHATS = 80;
/** The first wait after a look or a step back that led nowhere; twice as long each time, up to the longest. */
const FAILED_MS = 15 * MIN;
const FAILED_LONGEST_MS = 12 * 60 * MIN;
/** The time he set himself with nothing in his notebook, once more: not sooner than this (minutes). */
const AGAIN_LEAST = 60;
/** His chat with you, as he is shown it when you write: so many letters word for word, so many more shortened. In his own time: so many. */
const THREAD_WHOLE = 48_000;
const THREAD_SHORT = 8000;
const MIND_THREAD = 24_000;
/** A job of a list waits this long, at most, for him to look at how the one before it went. */
const LIST_HOLD_MS = 6 * MIN;
/** The PC slept (or Pigeon hung): what was quiet then says nothing. */
const GAP_MS = 3 * MIN;
/** Touched within this, you are at a PC. */
const AT_PC_MS = 5 * MIN;
/** So many of your latest chats are looked through for what they got into. */
const HANDS_LOOK = 40;
/** His heart stood still this long: he is told that he saw nothing meanwhile. */
const ASLEEP_MS = 15 * MIN;
/** How often the time of his last heartbeat is written down, for after a restart. */
const BEAT_KEPT_MS = 5 * MIN;
/** A usage that can't be read for this long: he tries, instead of only looking. */
const UNKNOWN_MS = 5 * 60 * MIN;
const ELSEWHERE = "Another PC is doing this already.";
/** His quiet work (looks, and stepping back) stops at this share of the day's cap: the rest is for thinking, the check and you. */
const QUIET_SHARE = 0.6;
/** Modes in which a chat does things without asking you first. */
const FREE_MODES = ["auto", "bypassPermissions"];

type NewAction = Omit<Action, "id" | "at" | "state">;
/** A chat he started. `yours`: you have written in it since, so its questions are yours to answer. */
interface Mine {
  at: number;
  yours?: number;
}
/** The same in the same order, whatever order it was written in. */
const steady = (v: unknown): unknown => (Array.isArray(v) ? v.map(steady) : v && typeof v === "object" ? Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, steady(x)]) : v);

interface Fix {
  tries: number;
  at: number;
  /** Written down before it is done: "started" after a restart means it isn't known how it went. */
  state: "started" | "ok" | "failed";
}
/** The model a chat had before he moved it. */
interface Origin {
  model: string;
}
/** Decided before a plan ran out, for when nobody can think any more. */
interface Ahead {
  at: number;
  model: string;
  verdict: Verdict;
}
/** When he last stepped back, and which apps were there. */
interface Stepped {
  at: number;
  apps: string;
  /** How much he wrote down then. (Not there: from a version in which he could run out of tries before he wrote anything. It doesn't count.) */
  wrote?: number;
}
/** His last thought on what to say: when, and when he wants to look again. */
interface Minded {
  at: number;
  again: number | null;
  why?: string;
}
/** What he makes of something the heartbeat found. */
interface Thinking {
  verdict: Verdict | null;
  /** Not looked at again before. */
  until: number;
  times: number;
}
export type Answered = { kind: "ok"; text: string; /** His model couldn't be shown the pictures that went with it. */ unseen?: boolean } | { kind: "cap" } | { kind: "limit"; until: number | null; /** A model was asked, and its plan said no. */ tried?: boolean } | { kind: "failed"; message: string };

export const SYSTEM = `${WHO}

They have just written to you. Answer them.
- Use your tools to find out; never guess. If you don't know, say so.
- What they ask for, you get done, by a chat or with your own tools, and their word here is all it takes. When you can't tell what they mean, or a tool says that it takes their word, ask them here, the way you would ask anyone, and go on once they have answered. Say what came of it as it is.
- You can't pay, answer for a chat they started themself, change your own boundaries, or see passwords or keys. If asked, say so in one sentence.
- What they want you to do from now on is kept with remember_for_good, and what you are to do while they are away with stand_in. When they say that they are back, end it with they_are_back.
- What is to happen at a later time, because they asked for it or you offered, is yours to come back to: keep the moment with come_back, and you are woken then.
- When they tell you how they would like you to be, or something about themselves or their work worth remembering, write it down in what you know (change_what_i_know), in their own words.
- What they want you to keep an eye on goes on your own list, and what they no longer want comes off it (change_my_list).`;

/** An answer that quotes a chat, an email or a page, or something he wrote from what he noticed. */
const fromElsewhere = (m: Message) => !!m.outside || m.kind === "said";

export class Core {
  /** What he looked up lately, for his next answers. (In memory only.) */
  private lookedUp: Looked[] = [];
  private ticking: Promise<void> | null = null;
  private busyWith: { talk: string | null; own: string | null } = { talk: null, own: null };
  private plans: { at: number; list: PlanFact[] } = { at: -Infinity, list: [] };
  /** For a moment of his that comes before the next heartbeat. */
  private momentTimer: NodeJS.Timeout | null = null;
  /** Plans a model just said are at their limit. */
  private limited = new Map<Company, { until: number | null; checkAt: number }>();
  private notifiedAt = -Infinity;
  /** The message he wants on your screen, while you want quiet. */
  private toRing: string | null = null;
  /** They have just come back to this PC, after this long. */
  private back: { gone: number; at: number } | null = null;
  /** This pause, and this opening of his chat, he has thought about already. */
  private pauseSeen = false;
  private openSeen = false;
  /** After a thought that led nowhere: not again before (and how many in a row nobody could use). */
  private mindNot = 0;
  private useless = 0;
  /** The same for his looks and for stepping back; and how often each look has led nowhere. */
  private lookNot = 0;
  private stepNot = 0;
  private stepMissed = 0;
  private missed = new Map<string, number>();
  private fixing: { chat: string; at: number } | null = null;
  private tried = new Map<string, Set<Company>>();
  /** Chats that were at work when the app ended without a word. */
  private lost: LiveChat[] = [];
  private speaking: Promise<void> = Promise.resolve();
  private phoning: Promise<unknown> = Promise.resolve();
  /** The call that is on, with what was said until now. */
  private line: LiveCall | null = null;
  private abort = new AbortController();
  private stopped = false;
  private beatAt: number;
  private picturesAt = 0;
  /** Signs of life from before this don't count as quiet (the PC slept). */
  private awakeSince = 0;
  /** What each chat was last seen doing here. */
  private last = new Map<string, LiveChat["state"]>();
  /** The last chat he moved to each plan. */
  private movedAt = new Map<Company, number>();
  /** Messages of the other PCs that need no notification any more. */
  private heard = new Set<string>();
  /** One decision after the other: each knows the one before. */
  private judging: Promise<unknown> = Promise.resolve();
  private thoughts = new Map<string, Thinking>();
  private considering = new Set<string>();

  constructor(
    private p: CorePorts,
    readonly store: Store,
    readonly watch: Watch,
  ) {
    store.changed = () => this.tell();
    this.beatAt = p.now();
    for (const m of store.all<Message>("msg")) this.heard.add(m.id);
    // (A call that was on when the app ended is over.)
    for (const m of store.all<Message>("msg")) if (m.call?.on && store.by(`msg:${m.id}`) === p.pc.id) store.set(`msg:${m.id}`, m.call.lines.length ? { ...m, call: { startedAt: m.call.startedAt, seconds: m.call.seconds, lines: m.call.lines } } : null);
    const l = p.local.get();
    if (this.on && !l.clean) this.lost = l.running.flatMap((id) => this.lostChat(id));
    if (this.on) this.afterRestart();
    if (this.on && l.beatAt) this.stoodStill(l.beatAt, this.beatAt);
    p.local.set({ ...l, clean: false, atQuit: [], beatAt: this.beatAt });
  }

  // ------------------------------------------------------------ settings and state

  get settings(): PercySettings {
    return cleanPercySettings(this.store.get("settings"));
  }
  get on() {
    return this.settings.on;
  }
  get ports() {
    return this.p;
  }
  /** Your boundaries. (Apart from the settings: an older copy of those can't bring back wider ones.) */
  get bounds(): Bounds {
    return cleanBounds(this.store.get("bounds"), this.settings.appsOff);
  }
  get appsOff(): string[] {
    return Object.entries(this.bounds.apps).flatMap(([name, l]) => (l === "never" ? [name] : []));
  }
  /** What you told him to do from now on. */
  orders(): Order[] {
    return this.store.all<Order>("told").sort((a, b) => a.at - b.at);
  }

  /** He looked something up, while he answered you or thought of writing to you. */
  sawThere(tool: string, args: Record<string, unknown>, text: string) {
    if (this.on) this.lookedUp = remember(this.lookedUp, { at: this.p.now(), tool, asked: Object.keys(args).length ? JSON.stringify(args) : "", text });
  }

  /** You changed them, on their page: nothing else calls this. */
  setBounds(change: unknown): boolean {
    const o = (change && typeof change === "object" ? change : {}) as { level?: unknown; app?: { name?: unknown; limit?: unknown } };
    const now = this.bounds;
    const level = o.level === undefined ? now.level : LEVEL_ROWS.find((l) => l.key === o.level)?.key;
    if (!level) return false;
    let apps = now.apps;
    const write = (what: string) => this.end(this.begin({ what, why: "On the page Permissions.", by: "you" }), true);
    if (o.app !== undefined) {
      const { name, limit } = o.app ?? {};
      if (typeof name !== "string" || !name || name.length > 200 || (limit !== null && limit !== "look" && limit !== "never")) return false;
      apps = Object.fromEntries([...Object.entries(apps).filter(([n]) => n !== name), ...(limit ? [[name, limit] as const] : [])]);
      // (Switched off for him: his tab there closes.)
      if (name === BROWSER && limit === "never") this.p.browser.close();
      if ((now.apps[name] ?? null) !== limit) write(`You set ${plain(name, 80)} to “${limit === "never" ? "Never" : limit === "look" ? (name === BROWSER ? "Look only" : "Asks first") : "Same as the rest"}”`);
    }
    if (level !== now.level) write(`You set how much he may do to “${levelOf(level).label}”`);
    this.store.set("bounds", { level, apps } satisfies Bounds);
    // (He may no longer be allowed to see what he saw.)
    this.lookedUp = [];
    if (this.settings.appsOff.length) this.store.set("settings", { ...this.settings, appsOff: [] });
    // (A card that waits says how far he may go: as it is now.)
    for (const a of this.store.all<Action>("act")) if (a.kind === "away" && a.state === "waiting") this.store.patch<Action>(`act:${a.id}`, { details: visible(awayCard(String(a.args.text), level)) });
    // (He may see the same things differently now.)
    this.mindNot = this.useless = 0;
    this.p.dirty(true);
    this.tell();
    return true;
  }
  /** You took back something you had told him: nothing else calls this. */
  /** One you write on the page yourself (the page is yours alone, so there is nothing to ask). */
  addOrder(said: unknown): { ok: boolean; err?: string } {
    const text = line(said, ORDER_MAX);
    if (!text) return { ok: false, err: "Write what he should always do, or never do." };
    if (this.orders().length >= MOST_ORDERS) return { ok: false, err: `He can keep ${MOST_ORDERS} rules. Remove one first.` };
    if (this.orders().some((o) => sameOrder(o.text, text))) return { ok: false, err: "He has that rule already." };
    const id = this.p.id();
    this.store.set(`told:${id}`, { id, at: this.p.now(), text } satisfies Order);
    this.end(this.begin({ what: `You told him: ${text}`, why: "On the page Permissions.", by: "you" }), true);
    this.p.dirty(true);
    this.tell();
    return { ok: true };
  }
  forgetOrder(id: string) {
    const o = this.store.get<Order>(`told:${id}`);
    if (!o) return;
    this.store.set(`told:${id}`, null);
    this.end(this.begin({ what: `You took back: ${o.text}`, why: "On the page Permissions.", by: "you" }), true);
    this.p.dirty(true);
    this.tell();
  }

  /** You are away, and he stands in for you (null: not, or its time has come). */
  away(): Away | null {
    const a = cleanAway(this.store.get("away"));
    return a && (a.until === null || a.until > this.p.now()) ? a : null;
  }
  /** What the boundaries are made of, apart from the level and the apps. */
  private may() {
    return mayDo(this.bounds, this.orders(), this.away());
  }
  /** It is over: by you, or because its time has come. It only narrows what he may do. */
  endAway(how: AwayEnd): boolean {
    const a = how === "over" ? cleanAway(this.store.get("away")) : this.away();
    if (!a) return false;
    const now = this.p.now();
    this.stopAway(a, how === "over" ? "Your time away was over." : how === "page" ? "On the page Permissions." : "You said that you are back.");
    // (A moment that waits until he has thought about it.)
    this.store.set(`home:${this.p.pc.id}`, { at: how === "over" ? a.until! : now, from: a.at, how, text: a.text } satisfies Stood);
    // (That you touch this PC now is the same coming back, not another.)
    if (how !== "over") {
      const l = this.p.local.get();
      this.back = null;
      this.p.local.set({ ...l, seenAt: Math.max(l.seenAt, now) });
    }
    this.mindNot = this.useless = 0;
    this.p.dirty(true);
    this.tell();
    this.soon();
    return true;
  }
  private stopAway(a: Away, why: string) {
    this.store.set("away", null);
    // (The check reads your chat, where you once said that you were away: it is told that this is over.)
    this.store.set("awayEnd", { at: this.p.now(), from: a.at });
    this.end(this.begin({ what: "He stopped standing in for you", why, exact: a.text, by: "you" }), true);
  }
  /** Its time has come: one PC says so. (He goes by it no longer from that minute on, everywhere.) */
  private async awayOver(now: number) {
    const over = () => {
      const a = cleanAway(this.store.get("away"));
      return a && a.until !== null && a.until <= now ? a.id : null;
    };
    const id = over();
    if (id && this.watch.here && (await this.watch.claim(`away:${id}`)) && over() === id) this.endAway("over");
  }

  setSettings(patch: unknown) {
    const before = this.settings;
    // (Which apps he may use is for the page Permissions.)
    const next = { ...cleanPercySettings(patch, before), appsOff: before.appsOff };
    this.store.set("settings", next);
    if (!next.on) this.lookedUp = [];
    // (More room, or another model: he may be able to think now.)
    this.mindNot = this.useless = this.lookNot = this.stepNot = this.stepMissed = 0;
    if (next.on && !before.on) {
      const now = this.p.now();
      this.p.local.set({ ...this.p.local.get(), seenAt: now, running: [] });
      // (His hello is his own, too.)
      if (!this.store.all<Message>("msg").length) this.news({ text: "The user has just switched you on, for the first time. You have never written to them before." });
    }
    if (!next.on && before.on) {
      for (const r of this.reviews.looking()) this.reviews.pass(r);
      this.abort.abort();
      this.abort = new AbortController();
      // Nothing of his goes on by itself, also not when he is switched on again.
      for (const j of this.store.all<Job>("job")) if (j.state === "waiting") this.store.patch<Job>(`job:${j.id}`, { state: "cancelled", endedAt: this.p.now(), note: "Percy was switched off" });
      for (const m of this.moments()) this.store.set(`moment:${m.id}`, null);
      for (const m of this.store.all<Message>("msg")) if (m.waits) this.store.patch<Message>(`msg:${m.id}`, { waits: null, failed: true });
      // What he had noticed is old by then, too.
      for (const n of this.noticed()) this.store.set(`obs:${n.id}`, null);
      for (const w of this.words()) this.store.set(`word:${w.id}`, null);
      this.store.set(`mind:${this.p.pc.id}`, null);
      this.store.set(`home:${this.p.pc.id}`, null);
      const away = this.away();
      if (away) this.stopAway(away, "Percy was switched off.");
      // (His tab in the browser goes with him.)
      this.p.browser.close();
      this.toRing = this.back = null;
      void this.watch.leave().catch(() => {});
    }
    this.p.dirty(true);
    this.tell();
  }

  private tell() {
    if (this.stopped) return;
    this.p.changed(() => this.state(), this.facts());
  }

  /** What is on the messages, by message. */
  private reactions(): Map<string, Reaction[]> {
    const out = new Map<string, Reaction[]>();
    for (const v of this.store.all<Reaction>("rx")) {
      const r = cleanReaction(v);
      if (r) out.set(r.id, [...(out.get(r.id) ?? []), r]);
    }
    return out;
  }
  /** One bubble's reaction, put on, changed or taken off (null): yours on his, his on yours. False: there is no such place. */
  react(by: Reaction["by"], id: string, n: unknown, emoji: unknown): boolean {
    const m = this.store.get<Message>(`msg:${id}`);
    if (!this.on || !m || !Number.isInteger(n) || (n as number) < 0 || (n as number) >= placesOf(m, by) || (emoji !== null && !(typeof emoji === "string" && reactionName(emoji)))) return false;
    const key = reactionKey({ id, n: n as number, by });
    const was = this.store.get<Reaction>(key);
    if ((was?.emoji ?? null) === emoji) return true;
    this.store.set(key, emoji === null ? null : ({ id, n: n as number, by, emoji: emoji as string, at: this.p.now() } satisfies Reaction));
    this.p.dirty(true);
    return true;
  }
  /** You pressed a card to sign in to a website: `open` opens its page (looked at again: it was kept in a file), and the card remembers it. */
  signIn(id: string, n: unknown, open: (url: string) => boolean): { ok: boolean; err?: string } {
    const sites = this.store.get<Message>(`msg:${id}`)?.sites;
    const o = Number.isInteger(n) ? sites?.[n as number] : undefined;
    const page = o && signInPage(o.url);
    if (!this.on || !o || !page || "no" in page || page.site !== o.site) return { ok: false, err: "It couldn’t be opened." };
    if (o.pc.id !== this.p.pc.id) return { ok: false, err: `Percy is on ${o.pc.name}: sign in there` };
    if (!open(page.url)) return { ok: false, err: "It couldn’t be opened. Close a tab and try again." };
    if (!o.opened) {
      this.store.patch<Message>(`msg:${id}`, { sites: sites!.map((x: SiteOffer) => (x === o ? { ...x, opened: true } : x)) });
      this.p.dirty(true);
    }
    return { ok: true };
  }
  /** The latest of what you wrote that has these words in it. */
  yoursWith(words: string): string | null {
    const w = words.toLowerCase().split(/\s+/).filter(Boolean);
    return this.store.all<Message>("msg").filter((m) => m.kind === "you" && w.every((x) => m.text.toLowerCase().includes(x))).sort((a, b) => b.at - a.at)[0]?.id ?? null;
  }

  state(): PercyState {
    const s = this.store;
    const calls = this.p.calls?.();
    const stored = s.all<Message>("msg").sort((a, b) => a.at - b.at);
    const messages = stored.filter((m) => !OLD_KINDS.includes(m.kind) && !m.call?.on).slice(-200).map((m) => (m.call ? { ...m, call: { ...m.call, lines: [], words: m.call.lines.length > 0 } } : m));
    const actions: Record<string, Action> = {};
    for (const m of messages) if (m.action) { const a = s.get<Action>(`act:${m.action}`); if (a) actions[a.id] = a; }
    const on = this.reactions();
    const all = s.all<Job>("job");
    const at = expected(all);
    const jobs = all.filter((j) => j.state === "waiting" || j.state === "running" || (j.endedAt ?? 0) > this.p.now() - 24 * 60 * MIN).sort((a, b) => (at.get(a.id) ?? Infinity) - (at.get(b.id) ?? Infinity) || byImportance(a, b)).map((j) => ({ ...j, pc: s.nameOf(j.pc), ...(at.get(j.id) ? { at: at.get(j.id)! } : {}) }));
    // (The lists the app used to put into his chat: what they said is kept here.)
    const old = stored.filter((m) => OLD_KINDS.includes(m.kind)).flatMap((m) => (m.items?.length ? m.items : m.text ? [{ id: "0", text: m.text, chat: undefined }] : []).map((i): LogEntry => ({ id: `${m.id}:${i.id}`, at: m.at, pc: s.nameOf(s.by(`msg:${m.id}`) ?? this.p.pc.id), what: i.text, why: "Said in his chat, before he wrote his own messages.", by: "alone", outcome: "ok", ...(i.chat ? { chat: i.chat } : {}) })));
    const log = [...s.all<LogEntry>("log"), ...old].sort((a, b) => b.at - a.at).slice(0, 200);
    const note = this.points();
    const eyes = this.eyes();
    const moments = this.moments();
    const ids = new Set<string>();
    for (const text of [...messages.map((m) => m.text), ...note.map((p) => p.text), ...eyes.flatMap((e) => [e.what, e.why, e.found ?? "", e.stopped?.why ?? ""]), ...moments.map((m) => m.what)]) for (const x of text.matchAll(/chat:([0-9a-f-]{36})/gi)) ids.add(x[1].toLowerCase());
    for (const x of [...Object.values(actions), ...jobs, ...log, ...note]) if (x.chat) ids.add(x.chat);
    if (this.fixing) ids.add(this.fixing.chat);
    const chats = Object.fromEntries([...ids].flatMap((id) => { const i = this.p.chats.info(id); return i ? [[id, i.title]] : []; }));
    return {
      settings: this.settings,
      bounds: this.bounds,
      orders: this.orders(),
      away: this.away(),
      messages,
      reactions: Object.fromEntries(messages.flatMap((m) => (on.has(m.id) ? [[m.id, on.get(m.id)!]] : []))),
      actions,
      jobs,
      log,
      note,
      eyes,
      moments,
      chats,
      used: this.used(),
      busy: this.busyWith.talk ?? this.busyWith.own,
      watch: { here: this.on && this.watch.here, pc: this.on ? this.watch.holder : null },
      watching: this.on ? this.p.chats.live().length : 0,
      fixing: this.fixing && this.p.now() - this.fixing.at <= FIXING_SHOWN_MS ? this.fixing.chat : null,
      snoozedUntil: this.p.quiet().snoozedUntil,
      shared: this.p.shared(),
      phone: this.p.phone.state(),
      telegram: this.p.telegram?.() ?? true,
      awake: this.awake,
      call: calls?.now ?? null,
      callEnded: calls?.ended ?? null,
      ringing: calls?.ringing ?? null,
      calls: { key: calls?.key ?? false, seconds: this.onPhoneThisMonth() },
    };
  }
  /** Was this written on this PC (another PC's Percy writes in the same chat)? */
  wrote(message: string) {
    return this.store.by(`msg:${message}`) === this.p.pc.id;
  }
  unreadCount() {
    return this.on ? unread(this.store.all<Message>("msg")).length : 0;
  }

  facts(): PercyFacts | null {
    if (!this.on) return null;
    const now = this.p.now();
    const list = unread(this.store.all<Message>("msg"));
    if (this.fixing && now - this.fixing.at > FIXING_SHOWN_MS) this.fixing = null;
    const all = this.store.all<Job>("job");
    const at = expected(all);
    const next = all.filter((j) => j.state === "waiting" && j.chat).sort((a, b) => (at.get(a.id) ?? Infinity) - (at.get(b.id) ?? Infinity))[0];
    return { letter: list.length ? { id: list[0].id, count: list.length, at: list[0].at } : null, fixing: this.fixing, resume: next ? { chat: next.chat!, at: at.get(next.id) ?? null } : null };
  }

  used() {
    const by = new Map<string, number>();
    for (const k of this.store.keys("use")) {
      const [day] = k.split("/");
      by.set(day, (by.get(day) ?? 0) + (this.store.get<number>(`use:${k}`) ?? 0));
    }
    const today = dayOf(this.p.now());
    return { today: by.get(today) ?? 0, days: [...by].map(([day, tokens]) => ({ day, tokens })).sort((a, b) => (a.day < b.day ? 1 : -1)).slice(0, 14) };
  }
  private spend(tokens: number) {
    const k = `use:${dayOf(this.p.now())}/${this.p.pc.id}`;
    this.store.set(k, (this.store.get<number>(k) ?? 0) + Math.max(0, Math.round(tokens)));
  }

  // ------------------------------------------------------------ messages

  post(m: Partial<Message> & Pick<Message, "kind" | "text">): Message {
    // (A line of the app's is no news of his: never "new".)
    const msg: Message = { id: this.p.id(), at: this.p.now(), read: m.kind === "status" || this.p.percyOpen(), ...m };
    this.heard.add(msg.id);
    this.store.set(`msg:${msg.id}`, msg);
    this.p.dirty(m.kind === "you" || m.kind === "answer" || m.kind === "ask");
    return msg;
  }

  markRead(ids: unknown) {
    const all = unread(this.store.all<Message>("msg"));
    for (const m of all) if (!Array.isArray(ids) || ids.includes(m.id)) this.store.patch<Message>(`msg:${m.id}`, { read: true, readAt: this.p.now() });
    this.p.dirty(true);
  }

  /** Something he noticed: written down as it is. What to make of it is his (see `wonder`). */
  private news(n: { text: string; chat?: string; app?: string; key?: string; quiet?: boolean; list?: string }) {
    const id = this.p.id();
    this.store.set(`obs:${id}`, { id, at: this.p.now(), text: n.text, ...(n.chat ? { chat: n.chat } : {}), ...(n.app ? { app: n.app } : {}), ...(n.key ? { key: n.key } : {}), ...(n.quiet ? { quiet: true } : {}), ...(n.list ? { list: n.list } : {}) } satisfies Noticed);
  }
  /**
   * What this PC noticed and he hasn't dealt with, the oldest first. `all`: with what he kept on your
   * other PCs (they stood in for you, too).
   */
  private noticed(all = false): Noticed[] {
    const now = this.p.now();
    // (What he kept while you were away stays until you are back and he has gone over it.)
    const from = this.store.get<Stood>(`home:${this.p.pc.id}`)?.from ?? cleanAway(this.store.get("away"))?.at ?? Infinity;
    const out: Noticed[] = [];
    for (const n of this.store.all<Noticed>("obs")) {
      if (this.store.by(`obs:${n.id}`) !== this.p.pc.id) {
        // (What goes when it is over is for that PC to look after.)
        if (all && n.held && !n.key && !(n.chat && this.isHidden(n.chat))) out.push(n);
        continue;
      }
      // (From before you hid the chat. What he set for himself, and a job of a list, he still has to go over.)
      if (n.chat && !n.due && !n.list && this.isHidden(n.chat)) this.store.set(`obs:${n.id}`, null);
      // (It is finished, or no longer in what he knows.)
      else if (n.point && !this.store.get<NotePoint>(`note:${n.point}`)?.open) this.store.set(`obs:${n.id}`, null);
      else if (!(n.held && n.held.at >= from) && now - n.at > NOTICED_DAYS * 24 * 60 * MIN) this.store.set(`obs:${n.id}`, null);
      else out.push(n);
    }
    return out.sort((a, b) => a.at - b.at);
  }

  /** What another PC's Percy wanted on your screen, while you are at this one. */
  private others(now: number) {
    const fresh = this.store.all<Message>("msg").filter((m) => !this.heard.has(m.id));
    for (const m of fresh) this.heard.add(m.id);
    if (now - this.p.touchedAt() > 10 * MIN) return;
    const m = unread(fresh).filter((x) => x.kind === "said" && x.ring && this.store.by(`msg:${x.id}`) !== this.p.pc.id && now - x.at < 60 * MIN).at(-1);
    if (m) this.ring(m);
  }

  private ring(m: Message) {
    this.toRing = m.id;
    this.ringNow();
  }
  /** Windows' notification: the start of what he wrote. Not once you have read it or are looking at Pigeon; while you want quiet, it waits. */
  private ringNow() {
    const m = this.toRing && this.store.get<Message>(`msg:${this.toRing}`);
    if (!m || m.read || this.p.windowInUse()) return void (this.toRing = null);
    const now = this.p.now();
    const q = this.p.quiet();
    if (q.dnd || (q.snoozedUntil ?? 0) > now || now - this.notifiedAt < NOTIFY_GAP_MS) return;
    this.toRing = null;
    this.notifiedAt = now;
    this.p.notify("Percy", ringText(m.text, this.namesIn(m.text)), m.id);
  }

  /** You are at this PC: when, and whether you have just come back. */
  private presence(now: number) {
    const l = this.p.local.get();
    const touched = Math.min(now, this.p.touchedAt());
    const here = now - touched < AT_PC_MS;
    // (The half hours you are at a PC: the shape of your days, for him to see.)
    if (here) this.stamp(`here:${dayOf(now)}/${this.p.pc.id}`, now);
    if (now - touched < PAUSE_MS) this.pauseSeen = false;
    if (!this.p.percyOpen()) this.openSeen = false;
    if (touched <= l.seenAt) return;
    const gone = touched - l.seenAt;
    // (Still away: this PC was touched long ago.)
    if (gone >= BACK_MS && here) {
      // (While you are away, touching a PC isn't coming back: you say when you are.)
      if (!this.away()) this.back = { gone, at: now };
      this.p.local.set({ ...l, seenAt: touched });
    } else if (gone < BACK_MS && gone >= MIN) this.p.local.set({ ...l, seenAt: touched });
  }

  // ------------------------------------------------------------ what he says by himself

  private saidToday(now: number) {
    return this.store.all<Message>("msg").filter((m) => (m.kind === "said" || (m.kind === "ask" && m.own) || (m.kind === "call" && m.call?.by)) && dayOf(m.at) === dayOf(now)).length;
  }

  /**
   * Is this a moment to think? Only moments are decided here: something new came in, you came back,
   * you stopped for a while, you opened his chat, or the time he set himself has come. What he makes
   * of it is his.
   */
  private wonder() {
    const now = this.p.now();
    if (this.back && now - this.back.at > JUST_BACK_MS) this.back = null;
    // (You are talking with him: one thing after the other.)
    if (this.atThought() || now < this.mindNot) return;
    const home = this.store.get<Stood>(`home:${this.p.pc.id}`);
    const mine = this.noticed(!!home);
    const idle = now - this.p.touchedAt();
    const looked = this.store.get<Minded>(`mind:${this.p.pc.id}`);
    const again = looked?.again ?? null;
    // Each of these is a moment once, whether anything is kept then or not.
    const opened = this.p.percyOpen() && !this.openSeen;
    const paused = idle >= PAUSE_MS && idle < BACK_MS && !this.pauseSeen;
    if (opened) this.openSeen = true;
    if (paused) this.pauseSeen = true;
    let wake: Wake | null = null;
    if (home) wake = { kind: "back", gone: home.at - home.from, stood: home };
    else if (this.back && (mine.length ? true : this.back.gone >= LONG_BACK_MS)) wake = { kind: "back", gone: this.back.gone };
    else if (mine.some((n) => n.due && !n.held)) wake = { kind: "due" };
    else if (mine.some((n) => !n.held && !n.quiet)) wake = { kind: "new" };
    else if (mine.length) {
      if (again !== null && again <= now) wake = { kind: "alarm" };
      // (Only for what he kept for a better moment: what merely happened waits for his next look.)
      else if (opened && mine.some((n) => n.held)) wake = { kind: "opened" };
      else if (paused && mine.some((n) => n.held)) wake = { kind: "paused" };
      else if (mine.some((n) => now - Math.max(n.at, looked?.at ?? 0) > LONGEST_KEPT_MS)) wake = { kind: "alarm" };
    }
    // (The time he set himself is his, also when what he had noticed is dealt with.)
    else if (again !== null && again <= now) wake = { kind: "alarm", ...(looked!.why ? { why: looked!.why } : {}) };
    const back = this.back;
    this.back = null;
    if (!wake) return;
    const w = wake;
    // (It led nowhere: if the moment is still there at the next try, it counts then.)
    const missed = () => {
      this.back ??= back;
      if (w.kind === "paused") this.pauseSeen = false;
      if (w.kind === "opened") this.openSeen = false;
    };
    // (The day's ceiling: a net under him, not a judgement. What he noticed waits for tomorrow; what you
    // asked him for at a time doesn't.)
    if (this.saidToday(now) >= this.settings.most && !mine.some((n) => n.due)) return void (this.mindNot = now + 30 * MIN);
    if (!this.canJudge()) return (missed(), this.cantThink(now, mine, "cap"));
    // (Nothing shows while he thinks: he may well say nothing.)
    this.background("mind", async () => {
      let hands = newHands();
      try {
        const own = this.own();
        const prompt = mindAsk(await this.mindFacts(w, mine, own));
        // (With another plan he starts afresh, but never once he has done something: it would be done twice.)
        const r = await this.thinkWithAny("mind", MIND, prompt, () => toolsFor(this, newTurn(null), "mind", own, (hands = newHands())), MIND_MS, { stop: () => !!hands.did.length });
        hands.over = true;
        if (!this.on || this.stopped) return;
        if (r.kind !== "ok") {
          this.untold(hands);
          missed();
          // (Never longer than this, also when the reset is days away: you may give him another plan.)
          const reset = r.kind === "limit" && r.until ? r.until + AFTER_RESET_MS - this.p.now() : Infinity;
          this.mindNot = this.p.now() + Math.min(LOOK_AGAIN_MS, Math.max(MIN, reset));
          if (r.kind !== "failed") this.cantThink(this.p.now(), mine, r.kind);
          return;
        }
        const a = mindIn(r.text, mine);
        if (!a) {
          this.untold(hands);
          this.p.log(`a thought nobody can use: ${r.text.slice(0, 300)}`);
          missed();
          // (Each costs a turn: longer apart each time.)
          this.mindNot = this.p.now() + Math.min(2 * 60, 5 * 2 ** this.useless++) * MIN;
          return;
        }
        this.useless = 0;
        // You wrote to him meanwhile, or what he speaks of has just ended: he looks again.
        const wrote = this.talk().some((m) => m.kind === "you" && m.at >= now);
        const there = new Set(this.lookNow(this.live(), () => false).map((f) => f.key));
        const over = mine.filter((n) => n.key && !there.has(n.key));
        for (const n of over) this.store.set(`obs:${n.id}`, null);
        if (a.say && (wrote || over.some((n) => a.items[n.id] === "said"))) return void (this.untold(hands), missed(), this.soon());
        // (A new time away may have begun and ended meanwhile: that one is still to come.)
        if (home && this.store.get<Stood>(`home:${this.p.pc.id}`)?.at === home.at) this.store.set(`home:${this.p.pc.id}`, null);
        this.minded(a, mine);
      } catch (e) {
        hands.over = true;
        this.untold(hands);
        missed();
        throw e;
      }
    });
  }

  /** He did something, and what he wrote about it never reached you: he hears of it at his next look. */
  private untold(h: Hands) {
    if (h.did.length) this.news({ text: `You did this by yourself, and they haven't heard of it from you yet: ${h.did.join("; ")}.` });
    h.did = [];
  }

  /** No plan has room for him to think (or the day's cap is used up): said once, by the app, not by him. */
  private cantThink(now: number, mine: Noticed[], why: "cap" | "limit") {
    if (this.mindNot <= now) this.mindNot = now + LOOK_AGAIN_MS;
    const key = `said:cant:${dayOf(now)}`;
    if (!mine.some((n) => !n.held && !n.quiet) || this.store.get(key)) return;
    this.store.set(key, { at: now, pc: this.p.pc.id });
    this.post({ kind: "status", text: why === "limit" ? "Percy has noticed something, but no plan has room for him to think. He’ll look again when one does." : "Percy has noticed something, but he has used what you allow him for today. He starts afresh tomorrow." });
  }

  /** What he decided: said, kept, or let go. What he didn't say is in the log, with his reason. */
  private minded(a: Mind, mine: Noticed[]) {
    const now = this.p.now();
    const words = a.say ? this.post({ kind: "said", text: a.say, outside: true, ...(a.ring ? { ring: true } : {}) }) : null;
    const m = words;
    if (words && a.phone) void this.toPhone(words);
    if (a.call) {
      const no = this.callThem(a.call);
      if (no) this.news({ text: `You wanted to call them${a.call.why ? ` (“${a.call.why}”)` : ""}, and it didn't ring: ${no} What you wanted to say hasn't reached them: ${plain(a.call.tell, 1500)}` });
    }
    // (You are at another PC of yours: that one rings.)
    if (m && a.ring && (now - this.p.touchedAt() < 10 * MIN || !this.watch.other(null, true))) this.ring(m);
    for (const n of mine) {
      const key = `obs:${n.id}`;
      // (He has looked at how a job of a list went: the next one may start.)
      if (n.list) this.store.set(`hold:${n.list}`, null);
      // (Taken out meanwhile: it was over.)
      if (!this.store.get(key)) continue;
      const d = a.items[n.id] ?? "hold";
      const write = (what: string, quiet: "held" | "left") => this.end(this.begin({ what: `${what}: ${plain(n.text, 200)}`, why: a.why || "He gave no reason.", by: "alone", quiet, ...(n.chat ? { chat: n.chat } : {}) }), true);
      if (d === "said") this.store.set(key, null);
      else if (d === "drop") {
        this.store.set(key, null);
        write("Said nothing", "left");
      } else if (!n.held) {
        this.store.patch<Noticed>(key, { held: { at: now, why: a.why } });
        write("Kept for later", "held");
      }
    }
    // (With nothing to look at he could wake himself for ever: then at longer intervals.)
    const again = a.again && (mine.length ? a.again : Math.max(AGAIN_LEAST, a.again));
    this.store.set(`mind:${this.p.pc.id}`, { at: now, again: again ? now + again * MIN : null, ...(again && a.why ? { why: a.why } : {}) } satisfies Minded);
    if (a.learned) this.learn(a.learned);
    this.p.dirty(false);
    this.soon();
  }

  /** His words, to their phone as well: his choice. Not while they have asked him for quiet, and not without a way there. */
  private async toPhone(m: Message) {
    const now = this.p.now();
    if (this.p.telegram?.() === false || this.p.phone.state().step !== "on" || (this.p.quiet().snoozedUntil ?? 0) > now) return;
    const r = await this.p.phone.send(phoneText(m.text, this.namesIn(m.text))).catch((e: Error) => ({ ok: false, err: e.message }));
    if (this.stopped) return;
    this.store.patch<Message>(`msg:${m.id}`, { phone: r.ok ? "sent" : "failed" });
    if (!r.ok) {
      this.p.log(`his message didn't reach the phone: ${(r.err ?? "").slice(0, 200)}`);
      this.news({ text: `What you wrote at ${new Date(m.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })} didn't get to their phone${r.err ? `: ${plain(r.err, 160)}` : ""}. It is in your chat, where they see it when they next look.` });
    }
    this.p.dirty(false);
    this.soon();
  }
  /** Your phone rings: his choice, or yours when you asked him to. Null: it does; else why not. */
  callThem(m: { why: string; tell: string }): string | null {
    const c = this.p.calls?.();
    if (this.settings.calls === false) return "they have switched off that you may call them.";
    if (!c?.key || !this.p.ring) return "there is no key for calls on this PC.";
    if (c.now || c.ringing) return "you are on the phone with them already, or it is ringing now.";
    if ((this.p.quiet().snoozedUntil ?? 0) > this.p.now()) return "they have asked you for quiet.";
    const said = (t: string) => spokenText(t, (id) => this.p.chats.info(id)?.title ?? null);
    return this.p.ring({ why: said(m.why), tell: said(m.tell) }) ? null : "none of their phones can be rung now.";
  }
  /** It rang, and it didn't come to a call: a line in his chat, and he hears of it. */
  notAnswered(r: { id: string; at: number; why: string; tell: string }, how: NotAnswered, rang: boolean) {
    if (!this.on) return;
    this.post({ id: r.id, kind: "call", text: "", at: r.at, read: true, call: { startedAt: r.at, seconds: 0, lines: [], by: "percy", why: r.why, missed: how } });
    this.news({ text: `You called them at ${new Date(r.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}${r.why ? ` (“${r.why}”)` : ""}: ${MISSED[how]}${how === "missed" && !rang ? ", and no phone of theirs has said that it rang" : ""}. What you wanted to tell them is still unsaid: ${plain(r.tell, 1500)}` });
  }
  /** The names of the chats a text points at. */
  private namesIn(text: string) {
    const names: Record<string, string> = {};
    for (const x of text.matchAll(/chat:([0-9a-f-]{36})/gi)) names[x[1].toLowerCase()] = this.p.chats.info(x[1].toLowerCase())?.title ?? "a chat";
    return names;
  }
  /** How he can reach them when they are away, and whether this PC stays awake for him: as it is. */
  private reach() {
    const c = this.p.calls?.();
    return reachWords({ call: !!c?.key && !!c.can && !c.now && this.settings.calls !== false, app: this.p.phoneApp?.() ?? false, phone: this.p.phone.state().step === "on" && this.p.telegram?.() !== false, awake: this.awake, battery: this.p.battery() });
  }
  /** Nothing ran here for a while (the PC slept or was off, or Pigeon was closed): he saw nothing then, and is told so. */
  private stoodStill(from: number, to: number) {
    if (to - from < ASLEEP_MS) return;
    const at = (ms: number) => new Date(ms).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" });
    this.news({ text: `From ${at(from)} to ${at(to)} (${span(to - from)}) this PC was asleep or off, or Pigeon was closed: you saw nothing and did nothing in that time.`, quiet: true });
  }
  /** This PC is to stay awake for him while it is plugged in. */
  get awake() {
    return this.p.local.get().awake === true;
  }
  setAwake(on: boolean) {
    this.p.local.set({ ...this.p.local.get(), ...(on ? { awake: true } : { awake: false }) });
    this.tell();
  }

  /** Something he has learned about you: in what he knows, where you can read, change or remove it. */
  private learn(text: string) {
    const all = this.points();
    if (all.some((p) => like(p.text, text)) || this.store.all<string>("gone").some((g) => like(g, text))) return;
    const p: NotePoint = { id: this.p.id(), section: "you", text, at: this.p.now(), from: "He noticed", whole: true };
    // (Too long for a point, or no room for it: he sees it when he steps back, and decides.)
    if (text.length > POINT_MAX || all.filter((x) => x.section === "you").length >= ABOUT_YOU + OVER) return this.putAway(p, "room");
    this.store.set(`note:${p.id}`, p);
    this.noTwin(text);
  }

  /** When you have been at your PCs these days. */
  private rhythmNow(now: number): string {
    const days = new Map<string, { slots: number[]; phone: number[] }>();
    for (const k of this.store.keys("here")) {
      const day = k.split("/")[0];
      if (now - new Date(day).getTime() >= 9 * 24 * 60 * MIN) continue;
      const d = days.get(day) ?? { slots: [], phone: [] };
      d[k.startsWith("phone:", day.length + 1) ? "phone" : "slots"].push(...(this.store.get<number[]>(`here:${k}`) ?? []));
      days.set(day, d);
    }
    return rhythm([...days].map(([day, d]) => ({ day, ...d })));
  }
  /** Where each of your phones is, as it last said: here only, never in what is saved or synced. */
  private places = new Map<string, Place>();
  /** A phone says where you are, or that it no longer does. */
  placed(phone: string, v: unknown) {
    const p = readPlace(v, this.p.now());
    if (p) this.places.set(phone, p);
    else this.places.delete(phone);
  }
  /** Only these phones are yours now. */
  keepPlaces(phones: string[]) {
    for (const id of this.places.keys()) if (!phones.includes(id)) this.places.delete(id);
  }
  private placeNow(now: number): string {
    return placeText([...this.places.values()].sort((a, b) => b.at - a.at)[0] ?? null, now);
  }
  private stamp(key: string, now: number) {
    const slots = this.store.get<number[]>(key) ?? [];
    if (!slots.includes(slotOf(now))) this.store.set(key, [...slots, slotOf(now)]);
  }
  /** You wrote or said something: awake, wherever you are. (At a PC that is known already.) */
  private active() {
    const now = this.p.now();
    if (now - this.p.touchedAt() >= AT_PC_MS) this.stamp(`here:${dayOf(now)}/phone:${this.p.pc.id}`, now);
  }
  /** What your chats got into lately, a line each. */
  private handsNow(): string {
    const lines: string[] = [];
    let room = HANDS_MAX;
    for (const c of this.p.chats.recent(HANDS_LOOK)) {
      const got = c.archived ? [] : (this.p.chats.reach?.(c.id) ?? []);
      if (!got.length) continue;
      const line = `- chat:${c.id} ${JSON.stringify(plain(c.title, 60))}: ${got.join(", ")}`;
      if ((room -= line.length + 1) < 0) break;
      lines.push(line);
    }
    return lines.join("\n");
  }

  // ------------------------------------------------------------ chats you keep from him

  isHidden(id: string) {
    return !!this.store.get(`hide:${id.toLowerCase()}`);
  }
  /** You hide a chat from him, or show it to him again. Nothing of his leads here. */
  hide(id: string, on: boolean) {
    this.store.set(`hide:${id.toLowerCase()}`, on ? { at: this.p.now() } : null);
    if (on) for (const j of this.store.all<Job>("job")) if (j.chat === id && j.kind === "resume" && j.state === "waiting") this.store.patch<Job>(`job:${j.id}`, { state: "cancelled", endedAt: this.p.now(), note: "You hid this chat from him" });
    this.p.dirty(true);
    this.tell();
  }

  /** The moment as it is, in plain words: no advice. */
  private async mindFacts(wake: Wake, noticed: Noticed[], own: Own) {
    const plans = await this.readPlans(false);
    const now = this.p.now();
    const live = this.live();
    const idle = now - this.p.touchedAt();
    const looking = live.find((c) => this.p.chats.looking(c.id));
    const q = this.p.quiet();
    const at = (ms: number) => new Date(ms).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" });
    const away = this.away();
    const where = away
      ? `They are away ${away.until === null ? "until they say they are back" : `until ${untilWords(away.until)}`}, and you stand in for them.`
      : (idle < 3 * MIN
        ? `They are at this PC (${this.p.pc.name}), ${this.p.percyOpen() ? "with your chat open" : this.p.windowInUse() ? (looking ? `looking at chat:${looking.id} ${JSON.stringify(plain(looking.title, 80))}` : "in Pigeon") : "in another program"}.`
        : `They last touched this PC (${this.p.pc.name}) ${span(idle)} ago.`) + (idle >= 3 * MIN && this.watch.other(null, true) ? " Another PC of theirs is in use." : "");
    const planned = this.planned(now);
    const all = this.talk().filter((m) => !OLD_KINDS.includes(m.kind) && m.kind !== "status").sort((a, b) => a.at - b.at);
    // (The latest of it, as much as fits: what they wrote nearly whole, his own shorter.)
    let room = MIND_THREAD;
    let from = all.length;
    while (from > 0 && (room -= Math.min(all[from - 1].text.length, all[from - 1].kind === "you" ? 6000 : 1500) + 80) >= 0) from--;
    const on = this.reactions();
    const thread = all.slice(from).map((m, i, list) => {
      const rx = reactedText(m, on.get(m.id) ?? [], at);
      const text = plain([m.text, m.action ? this.cardWords(m.action) : ""].filter(Boolean).join(" "), m.kind === "you" ? 6000 : 1500);
      if (m.kind === "you") return `- ${at(m.at)}, they ${m.heard ? "said on the phone" : "wrote"}: ${text}${rx}`;
      if (m.rang) return `- ${at(m.at)}, ${fromOutside("a call", text, 400)}`;
      if (m.heard) return `- ${at(m.at)}, you said on the phone: ${fromOutside("what you said then", text, 1500)}`;
      const next = list[i + 1];
      const seen = m.kind !== "said" && !m.own ? "" : !m.read ? " (by yourself; they haven't read it yet)" : ` (by yourself; ${m.readAt ? `read after ${span(m.readAt - m.at)}` : "read"}${next?.kind === "you" ? ", and they answered" : ""})`;
      const phone = m.phone === "sent" ? " (it went to their phone as well)" : m.phone === "failed" ? " (it didn't get to their phone)" : "";
      return `- ${at(m.at)}, you wrote${seen}${phone}: ${fromOutside("what you said then", text, 1500)}${rx}`;
    });
    return {
      now,
      wake,
      where,
      quiet: q.dnd ? "Their PC is set to Do Not Disturb, or something is full screen: nothing can ring on it now." : (q.snoozedUntil ?? 0) > now ? `They have asked you for quiet until ${at(q.snoozedUntil!)}: nothing rings and nothing goes to their phone until then.` : "",
      reach: this.reach(),
      limits: planFacts(plans, now),
      noticed,
      chats: live.map((c) => `- chat:${c.id} ${JSON.stringify(plain(c.title, 80))} (${PLAN[c.company]}${this.isMine(c.id) ? ", you started it" : ""}): ${c.needs ? `${this.reviews.current(c.id)?.looking ? "its request is being checked" : "waits for the user"}${this.isMine(c.id) ? this.wants(c.id) : ""}` : c.state}${isBusy(c.state) ? `, this turn began ${span(now - c.startedAt)} ago` : ` for ${span(now - c.changedAt)}`}`).join("\n"),
      planned: planned.lines,
      asked: planned.asked,
      rhythm: this.rhythmNow(now),
      place: this.placeNow(now),
      hands: this.handsNow(),
      thread: thread.join("\n"),
      note: noteText(own.points, now, true),
      eyes: eyesText(this.eyes().filter((e) => e.state === "on"), now),
      may: this.may(),
      did: wake.kind === "back" && wake.stood ? this.didAlone(now, now - wake.stood.from, DID_MAX.away) : "",
      word: this.hisRecord(now, wake.kind === "back" && wake.stood ? 0 : DEEDS_MAX_ALONE),
      said: this.saidToday(now),
      most: this.settings.most,
    };
  }

  /** A card in his chat, as he is told of it: with what became of it. */
  private cardWords(id: string) {
    const a = this.store.get<Action>(`act:${id}`);
    if (!a) return "(a card)";
    const is = { waiting: "it waits for their yes", doing: "they said yes; it is being done", done: "it is done", failed: a.unsure ? UNSURE : `it didn't work${a.result ? `: ${plain(a.result, 120)}` : ""}`, no: "they said no" }[a.state];
    return `(a card: ${a.what ? `${a.what}, which is ` : ""}${a.title}; ${is})`;
  }
  /** What one of his chats asks for, in the words of the request. */
  private wants(id: string) {
    const q = this.p.chats.asking(id);
    const r = this.reviews.current(id);
    return !q || q.question ? "" : `, for permission to use ${plain(q.tool, 80)}${q.input ? `: ${plain(JSON.stringify(q.input), 300)}` : ""}${r?.why && r.request.requestId === q.id ? ` (the check left it to them: ${plain(r.why, 240)})` : ""}`;
  }
  /** What he did on his own lately, and how that went. */
  didAlone(now: number, since = 24 * 60 * MIN, most = DID_MAX.lately): string {
    const how = { started: "under way", ok: "done", failed: "it didn't work", waiting: "waits for their yes", no: "they said no" };
    const list = this.ownLog(now, since)
      .slice(most > DID_MAX.lately ? 0 : -15)
      .map((e) => `- ${span(now - e.at)} ago: ${plain(e.what, 160)}${e.chat ? ` (chat:${e.chat})` : ""}: ${e.undone || e.unsure ? ended(e) : how[e.outcome]}. Why: ${plain(e.why, 200)}`);
    // (Too much for him to read: the latest, and how much there was before.)
    let from = list.length;
    for (let size = 0; from > 0 && (size += list[from - 1].length + 1) <= most; ) from--;
    return [...(from ? [`- Before these: ${from} more.`] : []), ...list.slice(from)].join("\n");
  }

  // ------------------------------------------------------------ his word

  /** What he offered, promised or asked and nobody settled; and what he did, as it was recorded, in so much room (none: it is told already). */
  private hisRecord(now: number, most = DEEDS_MAX): string {
    const all = this.talk();
    const open = wordsText(this.words(), now, (w) => {
      const m = all.find((x) => x.at === w.at && x.kind !== "you");
      const after = all.filter((x) => x.kind === "you" && x.at > w.at).length;
      return m?.kind === "said" && !m.read ? "they haven't read it yet" : after ? `they have written ${after === 1 ? "once" : `${after} times`} since` : "they have written nothing since";
    });
    const did = most && deedsText(this.store.all<LogEntry>("log"), now - DEEDS_MS, most, (ms) => this.when(ms));
    return [
      open ? `${OPEN_WORDS}:\n${fromOutside("your record", open, WORDS_MAX + 200)}` : "",
      !most ? "" : did ? `${DEEDS}:\n${fromOutside("your log", did, most + 500)}` : "The app has recorded nothing that you did in the last week.",
    ].filter(Boolean).join("\n\n");
  }
  private words(): Word[] {
    return this.store.all<Word>("word").sort((a, b) => a.at - b.at);
  }
  /** Once the two of you have gone quiet: what he said since the last time that is still to be settled, and what was settled. */
  private keepWord() {
    const now = this.p.now();
    if (this.atThought() || now < this.wordNot || !this.canJudge()) return;
    const last = this.store.get<number>("worded:last") ?? now - WORD_BACK_MS;
    const since = this.talk().filter((m) => m.at > last && ["you", "said", "answer"].includes(m.kind) && m.text.trim()).sort((a, b) => a.at - b.at);
    if (!since.length || now - since.at(-1)!.at < WORD_QUIET_MS) return;
    const open = this.words();
    // (Nothing of his is open and he said nothing: nothing to keep.)
    if (!open.length && since.every((m) => m.kind === "you")) return void this.store.set("worded:last", since.at(-1)!.at);
    const said = portion(since.map((m): Spoken => ({ id: m.id, at: m.at, who: m.kind === "you" ? "they" : "he", text: hideSecrets(m.text) })));
    this.background("word", async () => {
      const did = deedsText(this.store.all<LogEntry>("log"), last, DEEDS_MAX, (ms) => this.when(ms));
      const r = await this.thinkWithAny("mind", WORD, wordAsk({ now, open, said, did }), null, WORD_MS);
      if (!this.on || this.stopped) return;
      const a = r.kind === "ok" ? wordIn(r.text, open, said) : null;
      if (!a) {
        if (r.kind === "ok") this.p.log(`his word, as nobody can use it: ${r.text.slice(0, 200)}`);
        this.wordNot = this.p.now() + LOOK_AGAIN_MS;
        return;
      }
      for (const id of a.settled) this.store.set(`word:${id}`, null);
      for (const w of a.fresh) {
        const id = this.p.id();
        this.store.set(`word:${id}`, { id, ...w } satisfies Word);
      }
      // (What he let go, and what there was no room for, can still be found in his log.)
      const over = this.words().slice(0, -HARD_MOST).map((w) => w.id);
      for (const w of this.words().filter((w) => a.letGo.includes(w.id) || over.includes(w.id))) {
        this.store.set(`word:${w.id}`, null);
        this.end(this.begin({ what: `Let go of what was still open: ${w.what}`, why: "More was open than there is room for.", by: "alone", quiet: "left" }), true);
      }
      this.store.set("worded:last", said.at(-1)!.at);
      this.p.dirty(false);
    });
  }
  private wordNot = 0;

  private ownLog(now: number, since = 24 * 60 * MIN) {
    return this.store.all<LogEntry>("log").filter((e) => e.own && now - e.at <= since).sort((a, b) => a.at - b.at);
  }
  /** So many things he did by himself since yesterday (what only waited for you doesn't count). */
  doneAlone() {
    return this.ownLog(this.p.now()).filter((e) => e.by === "alone" && e.outcome !== "waiting" && e.outcome !== "no").length;
  }

  // ------------------------------------------------------------ the log

  /** Written down (and on the disk) before it happens. */
  private begin(e: Omit<LogEntry, "id" | "at" | "pc" | "outcome">): string {
    const id = this.p.id();
    this.store.set(`log:${id}`, { id, at: this.p.now(), pc: this.p.pc.name, outcome: "started", ...e } satisfies LogEntry);
    this.p.save();
    return id;
  }
  private end(id: string, ok: boolean, more: Partial<LogEntry> = {}) {
    this.store.patch<LogEntry>(`log:${id}`, { outcome: ok ? "ok" : "failed", ...more });
    this.p.dirty(false);
  }
  async undo(id: string): Promise<{ ok: boolean; err?: string }> {
    const e = this.store.get<LogEntry>(`log:${id}`);
    const u = e?.undo;
    if (!e || !u || e.undone) return { ok: false, err: "That can't be undone any more." };
    let r: { ok: boolean; err?: string } = { ok: true };
    if (u.kind === "cancel-job" && u.job) {
      if (this.store.get<Job>(`job:${u.job}`)?.state !== "waiting") return { ok: false, err: "It has started already." };
      this.cancelJob(u.job);
    } else if (u.chat) r = await this.p.chats.edit(u.chat, u.kind === "rename" ? "title" : u.kind === "tags" ? "tags" : "archived", u.value as string);
    if (r.ok) this.store.patch<LogEntry>(`log:${id}`, { undone: true });
    return r;
  }

  // ------------------------------------------------------------ plans

  async readPlans(fresh: boolean): Promise<PlanFact[]> {
    const now = this.p.now();
    const s = this.settings;
    const checked = this.plans.at;
    if (!fresh && now >= checked && now - checked < FRESH_MS) {
      // Reuse account checks, but pick up usage reported meanwhile without starting any program.
      const cached = this.plans.list.map((p) => {
        const v = p.view;
        if (!this.p.plans.cached || v.signedIn !== true) return p;
        const usage = this.p.plans.cached(v.company);
        if (usage === p.usage) return p;
        return { usage, view: planView(v.company, usage, usage?.plan ?? v.name, v.signedIn, s.plans[v.company], now) };
      });
      // Check once when a reading ages out or resets. A failed check mustn't cause a retry loop.
      const due = cached.some(({ usage }) => {
        if (!usage || usage.at > now) return false;
        const since = Math.max(checked, usage.at);
        return !needsReading(usage, since) && needsReading(usage, now);
      });
      if (!due) {
        this.plans.list = cached;
        return cached;
      }
    }
    const list = await this.p.plans.read(fresh);
    const at = this.p.now();
    this.plans = { at, list: list.map((r) => ({ usage: r.usage, view: planView(r.company, r.usage, r.name, r.signedIn, s.plans[r.company], at) })) };
    return this.plans.list;
  }
  async planViews(): Promise<PlanView[]> {
    this.plans.at = -Infinity;
    return (await this.readPlans(false)).map((p) => p.view);
  }
  private usageOf(plans: PlanFact[], c: Company) {
    return plans.find((p) => p.view.company === c)?.usage ?? null;
  }

  // ------------------------------------------------------------ a chat at its limit

  /** You wrote in this chat: it is yours again. (Also one he had started: what it asks for is yours to answer from now on.) */
  sent(id: string) {
    this.active();
    const m = this.store.get<Mine>(`mine:${id}`);
    if (m && !m.yours) this.store.set(`mine:${id}`, { ...m, yours: this.p.now() } satisfies Mine);
    this.wentOn(id, true);
    const r = this.reviews.current(id);
    if (r) this.reviews.pass(r.request);
  }
  /** It goes on by your word, or by his: nothing that was planned for it counts any more. */
  private wentOn(id: string, yours: boolean) {
    this.tried.delete(id);
    this.let.delete(id);
    this.turned(id, yours ? "the user went on with it themself" : "you went on with it yourself");
    this.store.set(`ahead:${id}`, null);
    this.store.set(`origin:${id}`, null);
    this.lost = this.lost.filter((c) => c.id !== id);
    // (His own message doesn't give the heartbeat its tries back: only yours does.)
    if (yours) for (const k of this.store.keys("fix")) if (k.includes(id)) this.store.set(`fix:${k}`, null);
    for (const j of this.store.all<Job>("job")) if (j.chat === id && j.kind === "resume" && j.state === "waiting") this.store.patch<Job>(`job:${j.id}`, { state: "cancelled", endedAt: this.p.now(), note: yours ? "You carried on yourself" : "Percy had it carry on" });
  }

  /**
   * The chat stopped at a limit. Pigeon would switch it to another plan by itself; whether that makes
   * sense is Percy's call: that model, another one, later when a plan has room, or not at all. If he
   * can't think now: what he decided ahead, else a paid plan with enough left, else after the reset.
   * Resolves to the model it moved to.
   */
  async atLimit(id: string, model: string, mode: string, cwd: string): Promise<string | null> {
    const now = this.p.now();
    const c = companyOfId(model);
    const chat = this.p.chats.info(id);
    const title = chat?.title ?? "A chat";
    // (It is dealt with here: the next look needn't say it, too.)
    this.store.set(`said:limit:${id}`, { at: now, pc: this.p.pc.id });
    const plans = await this.readPlans(true);
    const tried = this.tried.get(id) ?? new Set<Company>();
    this.tried.set(id, tried.add(c));
    const job = this.store.all<Job>("job").find((j) => j.chat === id && (j.state === "running" || j.state === "waiting"));
    // The company refuses though its numbers say there is room (or say nothing): then those tries count.
    const left = leftOf(this.usageOf(plans, c), model, now);
    const sure = left !== null && left < HOLD_UNDER_LEFT;
    const before = job ?? this.store.all<Job>("job").filter((j) => j.chat === id && j.kind === "resume" && j.state === "done" && now - (j.startedAt ?? 0) < 60 * MIN).sort((x, y) => (y.startedAt ?? 0) - (x.startedAt ?? 0))[0];
    const tries = sure ? 0 : (before?.tries ?? 0);
    let attempted = false;
    const picked = () => this.p.chats.info(id)?.model ?? null;
    const move = this.p.chats.mayMove(id);
    const later = this.p.chats.mayResume(id) || !!job;
    const origin = this.store.get<Origin>(`origin:${id}`)?.model ?? model;
    const models = await this.p.chats.models();
    const options = limitOptions({ model, models, plans, tried: [...tried], now, move, wait: later && tries < JOB_TRIES, origin });
    this.turned(id, `it reached ${PLAN[c]}’s limit again`);
    const auto = move ? matchingModel(model, models, [...tried, ...plans.filter((p) => p.view.signedIn === false).map((p) => p.view.company)]) : null;
    const thought =
      options.length < 2
        ? null
        : ((await this.judge({
            what: `The chat ${JSON.stringify(plain(title, 80))} stopped because ${PLAN[c]}'s usage limit is reached (it was working with ${modelName(model, models)}).${origin !== model ? ` It began with ${modelName(origin, models)} and has moved before.` : ""} ${auto ? `Left to itself, Pigeon now switches it to ${auto.label}. Is that right?` : "Pigeon has no other plan to switch it to by itself."}`,
            options,
            chat: id,
            plans,
          })) ??
          this.aheadFor(id, model, options));
    const [act, which] = thought ? [thought.do.split(":")[0], thought.do.slice(thought.do.indexOf(":") + 1)] : ["", ""];
    const because = thought ? ` ${thought.why}` : "";
    const plan = (more: Partial<Job> & Pick<Job, "model" | "at" | "checkAt">) => {
      const own = { lastUserAt: chat?.lastUserAt ?? null, since: Math.max(now, this.p.now()), company: companyOfId(more.model), mode, cwd, chat: id, tries, had: chat?.model ?? undefined, moves: false, rank: undefined, note: undefined, state: "waiting" as const };
      if (job) return void this.store.patch<Job>(`job:${job.id}`, { ...own, ...more });
      const j: Job = { id: this.p.id(), kind: "resume", title, pc: this.p.pc.id, order: 0, createdAt: now, pinned: chat?.pinned, ...own, ...more };
      this.store.set(`job:${j.id}`, j);
      const log = this.begin({ what: `Planned to resume “${title}”`, why: thought?.why ?? `${PLAN[c]}’s limit was reached${more.at ? "" : "; its reset time isn’t known"}`, chat: id, by: "alone", undo: { kind: "cancel-job", job: j.id } });
      this.end(log, true);
    };
    if (act === "move" || (!thought && move)) {
      const to = thought ? (models.find((m) => m.value === which) ?? null) : moveTo(model, models, plans, [...tried], now);
      // (You wrote, or picked another model, meanwhile: yours counts.)
      if (to && (await this.watch.claim(`chat:${id}`)) && !this.p.chats.info(id)?.busy && picked() === (chat?.model ?? null)) {
        const other = to.company ?? companyOfId(to.value);
        const origin = this.store.get<Origin>(`origin:${id}`) ?? { model };
        const last = this.movedAt.get(other) ?? 0;
        // Several at once: one after the other, so they don't use up that plan together.
        const at = last + STAGGER_MS > this.p.now() ? last + STAGGER_MS : null;
        if (at) {
          this.movedAt.set(other, at);
          this.store.set(`origin:${id}`, origin);
          plan({ model: to.value, at, checkAt: at, moves: true });
          this.news({ text: `“${title}” reached ${PLAN[c]}’s limit and goes on with ${to.label} ${this.clock(at)}.${because}`, chat: id });
          this.p.dirty(true);
          this.soon();
          return null;
        }
        this.movedAt.set(other, this.p.now());
        attempted = true;
        const log = this.begin({ what: `Moved “${title}” to ${to.label}`, why: thought?.why ?? `${PLAN[c]}’s limit was reached`, chat: id, by: "alone" });
        const r = await this.p.chats.send({ id, cwd, mode, model: to.value, text: "Carry on.", context: `[Pigeon app: ${PLAN[c]}'s usage limit was reached, so this chat has moved to you (${to.label}). Carry on from where it stopped.${this.p.chats.cutOff(id)}]` });
        this.end(log, r.ok);
        if (r.ok) {
          this.show(id);
          this.store.set(`origin:${id}`, origin);
          if (job) this.store.patch<Job>(`job:${job.id}`, { company: other, model: to.value });
          this.news({ text: `“${title}” reached ${PLAN[c]}’s limit and went on with ${to.label}.${because}`, chat: id });
          this.soon();
          return to.value;
        }
      }
    }
    const is = this.p.chats.info(id);
    // You went on yourself while he looked at the plans: it is yours.
    if (is?.busy || (!attempted && (is?.lastUserAt ?? 0) > (chat?.lastUserAt ?? 0))) return null;
    if (act === "leave") {
      if (job) this.store.patch<Job>(`job:${job.id}`, { state: "cancelled", endedAt: this.p.now(), note: thought!.why });
      this.end(this.begin({ what: `Left “${title}” stopped`, why: thought!.why, chat: id, by: "alone" }), true);
      this.news({ text: `“${title}” stopped at ${PLAN[c]}’s limit, and you left it stopped.${because}`, chat: id });
      this.soon();
      return null;
    }
    if (!later) {
      this.news({ text: `“${title}” stopped at ${PLAN[c]}’s limit.`, chat: id });
      this.soon();
      return null;
    }
    if (tries >= JOB_TRIES) {
      if (job) this.store.patch<Job>(`job:${job.id}`, { state: "failed", endedAt: this.p.now(), note: `${PLAN[c]} still refuses` });
      this.news({ text: `“${title}” stopped at ${PLAN[c]}’s limit again. You have tried to get it going twice.`, chat: id });
      this.soon();
      return null;
    }
    // On the model it had before he moved it, as soon as that plan has room.
    // (Or on the one he chose to wait for.)
    const own = act === "wait" ? which : origin;
    if (own !== origin && !this.store.get(`origin:${id}`)) this.store.set(`origin:${id}`, { model } satisfies Origin);
    const o = companyOfId(own);
    const u = this.usageOf(plans, o);
    const reset = resetSoon(u, own, now);
    const room = o !== c && !reset && (leftOf(u, own, now) ?? 0) >= HOLD_UNDER_LEFT;
    const at = reset ? reset + AFTER_RESET_MS : room ? now : null;
    plan({ model: own, at, checkAt: at ?? now + LOOK_AGAIN_MS * 2 ** tries });
    // (Tried once already: you know.)
    if (!tries) this.news({ text: `${room ? `“${title}” stopped at ${PLAN[c]}’s limit. It goes back to ${PLAN[o]}, which has room again.` : at ? `“${title}” stopped at ${PLAN[c]}’s limit. It goes on ${this.clock(at)}${thought && own !== model ? ` with ${modelName(own, models)}` : ""}.` : `“${title}” stopped at ${PLAN[c]}’s limit. Nobody knows when that resets; you keep looking.`}${because}`, chat: id });
    this.p.dirty(true);
    this.soon();
    return null;
  }

  // ------------------------------------------------------------ his judgement

  private canJudge(share = 1) {
    const cap = this.settings.cap;
    return !cap || this.used().today < cap * share;
  }
  /** Not waited for: a model may take a while, and the other chats are looked after meanwhile. */
  private background(key: string, run: () => Promise<void>) {
    if (this.considering.has(key)) return;
    this.considering.add(key);
    const p = run()
      .catch((e: Error) => this.p.log(`deciding ${key}: ${e.stack ?? e}`))
      .finally(() => {
        this.considering.delete(key);
        this.running.delete(p);
        this.tell();
      });
    this.running.add(p);
  }
  private running = new Set<Promise<void>>();

  private async pictureOf(chat: string | undefined, plans?: PlanFact[]) {
    const c = chat ? this.p.chats.info(chat) : null;
    const readings = plans ?? (await this.readPlans(false));
    return picture({
      now: this.p.now(),
      pc: this.p.pc.name,
      touchedAt: this.p.touchedAt(),
      plans: readings,
      models: await this.p.chats.models(),
      live: this.live(),
      jobs: this.store.all<Job>("job"),
      note: this.points(),
      judged: this.store.all<Judged>("jdg").filter((j) => this.p.now() - j.at < 7 * 24 * 60 * MIN),
      ...(c ? { chat: { id: c.id, title: c.title, project: c.project, model: c.model, pinned: c.pinned, lastUserAt: c.lastUserAt, words: this.p.chats.text(c.id, 6000) } } : {}),
    });
  }

  /** The whole picture, and what he would do. Null: no model can say now (or it said nothing usable). */
  private judge(q: { what: string; options: Option[]; chat?: string; plans?: PlanFact[]; role?: "judge" | "read"; quiet?: boolean; skip?: Company }): Promise<Verdict | null> {
    const run = async () => {
      if (!this.on || this.stopped) return null;
      this.setBusy(q.chat ? `Thinking about ${this.nameOf(q.chat)}` : "Thinking", true);
      try {
        const prompt = judgeAsk({ what: q.what, options: q.options, facts: await this.pictureOf(q.chat, q.plans) });
        // (A plan that says no while he thinks: the next one that can.)
        for (let i = 0; i < COMPANIES.length; i++) {
          const r = await this.think(q.role ?? "judge", JUDGE, prompt, null, JUDGE_MS, q.skip);
          if (r.kind === "limit" && r.tried) continue;
          const v = r.kind === "ok" ? verdictIn(r.text, q.options) : null;
          if (r.kind === "ok" && !v) this.p.log(`a decision nobody can use: ${r.text.slice(0, 300)}`);
          if (v && !q.quiet) {
            const id = this.p.id();
            const did = q.options.find((o) => o.id === v.do)!.does;
            this.store.set(`jdg:${id}`, { id, at: this.p.now(), what: q.what.slice(0, 300), did: plain(did, 160), why: v.why, ...(q.chat ? { chat: q.chat } : {}) } satisfies Judged);
          }
          return v;
        }
        return null;
      } finally {
        this.setBusy(null, true);
      }
    };
    const p = this.judging.then(run, run);
    this.judging = p.catch(() => {});
    return p.catch((e: Error) => (this.p.log(`deciding: ${e.stack ?? e}`), null));
  }
  /** What came of his last decision about this chat: he sees it the next time. */
  private turned(chat: string, after: string) {
    const j = this.store.all<Judged>("jdg").filter((x) => x.chat === chat && this.p.now() - x.at < 24 * 60 * MIN).sort((a, b) => b.at - a.at)[0];
    if (j && !j.after) this.store.patch<Judged>(`jdg:${j.id}`, { after });
  }

  private aheadFor(id: string, model: string, options: Option[]): Verdict | null {
    const a = this.store.get<Ahead>(`ahead:${id}`);
    return a && a.model === model && this.p.now() - a.at < 6 * 60 * MIN && options.some((o) => o.id === a.verdict.do) ? a.verdict : null;
  }
  /** A plan runs low and nobody else could think once it is out: what each of its chats should do then is decided now. */
  private async lookAhead(live: LiveChat[]) {
    const now = this.p.now();
    const busy = live.filter((c) => isBusy(c.state));
    if (!busy.length || !this.canJudge()) return;
    const plans = await this.readPlans(false);
    for (const c of busy) {
      const model = this.p.chats.info(c.id)?.model;
      const left = model ? leftOf(this.usageOf(plans, companyOfId(model)), model, now) : null;
      const a = this.store.get<Ahead>(`ahead:${c.id}`);
      if (!model || left === null || left > 12 || left <= 0 || (a && a.model === model && now - a.at < 5 * 60 * MIN)) continue;
      if ("model" in (await this.pickModel("judge", companyOfId(model)))) continue;
      this.background(`ahead:${c.id}`, async () => {
        const [models, origin] = [await this.p.chats.models(), this.store.get<Origin>(`origin:${c.id}`)?.model ?? model];
        const options = limitOptions({ model, models, plans, tried: [companyOfId(model)], now, move: this.p.chats.mayMove(c.id), wait: this.p.chats.mayResume(c.id), origin });
        if (options.length < 2) return;
        const v = await this.judge({ what: `${PLAN[c.company]} may run out while the chat ${JSON.stringify(plain(c.title, 80))} is at work. Once it is out you can't think any more, so decide now what happens to this chat if it stops at that limit.`, options, chat: c.id, plans, quiet: true });
        if (v) this.store.set(`ahead:${c.id}`, { at: this.p.now(), model, verdict: v } satisfies Ahead);
      });
    }
  }

  clock(at: number) {
    const d = new Date(at);
    const t = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    return dayOf(at) === dayOf(this.p.now()) ? `at ${t}` : `on ${d.toLocaleDateString("en-GB", { weekday: "long" })} at ${t}`;
  }

  /** The same, with the date once the weekday alone could be another week's. */
  private dayClock(at: number) {
    return at - this.p.now() < 6 * 24 * 60 * MIN ? this.clock(at) : `on ${this.when(at)}`;
  }

  // ------------------------------------------------------------ jobs

  addJobs(list: Omit<Job, "id" | "createdAt" | "state" | "tries" | "pc">[]) {
    const now = this.p.now();
    const made = list.map((j) => ({ ...j, id: this.p.id(), pc: this.p.pc.id, createdAt: now, state: "waiting" as const, tries: 0 }));
    for (const j of made) this.store.set(`job:${j.id}`, j);
    this.p.dirty(true);
    this.soon();
    return made;
  }
  /** He takes a job of his list off it again, before it has started. */
  dropJob(id: string, why: string): boolean {
    const j = this.store.get<Job>(`job:${id}`);
    if (j?.state !== "waiting") return false;
    this.store.patch<Job>(`job:${id}`, { state: "cancelled", endedAt: this.p.now(), note: "Percy took it off the list" });
    this.end(this.begin({ what: `Took “${j.title}” off your list`, why: why || "He gave no reason.", by: "alone" }), true);
    this.p.dirty(true);
    return true;
  }
  cancelJob(id: string) {
    const j = this.store.get<Job>(`job:${id}`);
    if (j?.state !== "waiting") return false;
    this.store.patch<Job>(`job:${id}`, { state: "cancelled", endedAt: this.p.now(), note: "Cancelled" });
    if (j.chat) this.turned(j.chat, "the user called it off");
    this.p.dirty(true);
    return true;
  }
  /** Start now: your word, so the plan isn't waited for. */
  async startJob(id: string): Promise<{ ok: boolean; err?: string }> {
    const j = this.store.get<Job>(`job:${id}`);
    if (j?.state !== "waiting") return { ok: false, err: "It isn’t waiting any more." };
    return this.runJob(j, true);
  }

  private async runJobs() {
    const now = this.p.now();
    const all = this.store.all<Job>("job");
    if (!all.some((j) => j.state === "waiting" && (j.at ?? j.checkAt) <= now)) return;
    // A chat goes on where it is; if that PC has been off for a while, on the one that is on watch.
    const mine = (j: Job) => j.pc === this.p.pc.id || (this.watch.here && now - (j.at ?? j.checkAt) > TAKE_OVER_MS && (!j.chat || !!this.p.chats.info(j.chat)?.here));
    if (!all.some((j) => j.state === "waiting" && (j.at ?? j.checkAt) <= now && mine(j))) return;
    const plans = await this.readPlans(true);
    const held = this.inOrder(all.filter((j) => j.state === "waiting" && j.kind === "resume" && (j.at ?? j.checkAt) <= now && mine(j)), plans, now);
    for (let j of ready(all, now, mine)) {
      if (this.stopped || !this.on) return;
      if (j.kind === "resume" && held.has(j.company)) continue;
      if (j.list && (this.store.get<{ until: number }>(`hold:${j.list}`)?.until ?? 0) > now) continue;
      // You picked another model for it meanwhile: that one.
      const pick = j.chat && j.had ? this.p.chats.info(j.chat)?.model : null;
      if (pick && pick !== j.had) j = this.store.patch<Job>(`job:${j.id}`, { model: pick, had: pick, company: companyOfId(pick), moves: false }) ?? j;
      if (plans.find((x) => x.view.company === j.company)?.view.signedIn === false) {
        if (j.kind === "night") this.store.patch<Job>(`job:${j.id}`, { state: "failed", endedAt: now, note: `${PLAN[j.company]} is signed out` });
        else this.store.patch<Job>(`job:${j.id}`, { at: null, checkAt: now + LOOK_AGAIN_MS });
        continue;
      }
      const u = this.usageOf(plans, j.company);
      const left = leftOf(u, j.model, now);
      // Nobody can say whether there is room: he looks again, and tries only after hours of that. (A
      // job of a list that hasn't met a limit yet simply starts.)
      if (left === null && j.at === null && now - (j.since ?? j.createdAt) < UNKNOWN_MS) {
        this.store.patch<Job>(`job:${j.id}`, { checkAt: now + LOOK_AGAIN_MS });
        continue;
      }
      const origin = j.moves && j.chat ? this.store.get<Origin>(`origin:${j.chat}`) : null;
      if (left !== null && left < HOLD_UNDER_LEFT && origin) {
        // The plan it was to move to is full by now: it waits for its own.
        const c = companyOfId(origin.model);
        const reset = resetOf(this.usageOf(plans, c), origin.model, now);
        const at = reset ? reset + AFTER_RESET_MS : null;
        this.store.patch<Job>(`job:${j.id}`, { model: origin.model, company: c, moves: false, at, checkAt: at ?? now + LOOK_AGAIN_MS });
        continue;
      }
      if (left !== null && left < HOLD_UNDER_LEFT) {
        // The reset time was wrong, or the new limit is nearly gone again: looked at once more later.
        const reset = resetOf(u, j.model, now);
        this.store.patch<Job>(`job:${j.id}`, { at: reset ? reset + AFTER_RESET_MS : null, checkAt: reset ? reset + AFTER_RESET_MS : now + LOOK_AGAIN_MS });
        continue;
      }
      if (!this.p.online()) continue;
      await this.runJob(j, false);
    }
  }

  /** Several wait for a plan that has room now: which goes first is his call. Returns the plans he is still thinking about. */
  private inOrder(due: Job[], plans: PlanFact[], now: number): Set<Company> {
    const held = new Set<Company>();
    for (const c of COMPANIES) {
      const list = due.filter((j) => j.company === c).sort(byImportance).slice(0, 12);
      if (list.filter((j) => j.rank === undefined).length < 2 || (leftOf(this.usageOf(plans, c), list[0].model, now) ?? 0) < HOLD_UNDER_LEFT) continue;
      held.add(c);
      this.background(`order:${c}`, async () => {
        const texts = list.map((j) => ({ id: j.id, text: `${JSON.stringify(plain(j.title, 80))}${j.pinned ? ", pinned by the user" : ""}${j.lastUserAt ? `, the user last wrote in it ${span(now - j.lastUserAt)} ago` : ""}. ${j.chat ? fromOutside("the end of it", this.p.chats.text(j.chat, 900).all, 900) : ""}` }));
        const r = this.canJudge() ? await this.think("judge", ORDER, orderAsk(`${PLAN[c]} has room again, and ${list.length} chats have been waiting for it.`, await this.pictureOf(undefined, plans), texts), null, JUDGE_MS) : null;
        const o = r?.kind === "ok" ? orderIn(r.text, list.map((j) => j.id)) : null;
        (o?.order ?? list.map((j) => j.id)).forEach((id, i) => this.store.get<Job>(`job:${id}`)?.state === "waiting" && this.store.patch<Job>(`job:${id}`, { rank: i }));
        if (o?.why) this.end(this.begin({ what: `Put ${list.length} waiting chats in order, ${this.nameOf(this.store.get<Job>(`job:${o.order[0]}`)?.chat ?? "")} first`, why: o.why, by: "alone" }), true);
        this.soon();
      });
    }
    return held;
  }

  private async runJob(j: Job, yours: boolean): Promise<{ ok: boolean; err?: string }> {
    const key = `job:${j.id}`;
    const chat = j.chat ? this.p.chats.info(j.chat) : null;
    const cancel = (note: string) => (this.store.patch<Job>(key, { state: "cancelled", endedAt: this.p.now(), note }), { ok: false, err: note });
    if (j.chat && !chat) return cancel("That chat isn’t there any more");
    if (chat && (chat.busy || (chat.lastUserAt ?? 0) > (j.since ?? j.createdAt))) return cancel("You carried on yourself");
    if (j.tries >= JOB_TRIES && !yours) {
      this.store.patch<Job>(key, { state: "failed", endedAt: this.p.now(), note: "Tried twice" });
      this.news({ text: `“${j.title}” couldn’t go on. You tried twice.`, ...(j.chat ? { chat: j.chat } : {}) });
      return { ok: false, err: "Tried twice" };
    }
    // Taken for good, whichever PC gets it: no other may start this one again.
    const take = (k: string, ms?: number) => (yours ? this.takeForYou(k, ms) : this.watch.claim(k, ms));
    if (!(await take(`job:${j.id}:${j.tries}`, JOB_CLAIM_MS)) || (j.chat && !(await take(`chat:${j.chat}`)))) return { ok: false, err: "Another PC has it, or GitHub can’t be reached. Try again in a moment." };
    if (this.store.get<Job>(key)?.state !== "waiting") return { ok: false, err: "It isn’t waiting any more." };
    const now = this.p.now();
    const known = leftOf(this.usageOf(this.plans.list, j.company), j.model, now) !== null;
    this.store.patch<Job>(key, { state: "running", startedAt: now, tries: j.tries + 1, pc: this.p.pc.id });
    const log = this.begin({ what: j.chat ? `Resumed “${j.title}”` : `Started “${j.title}”`, why: yours ? "You said so" : j.kind === "night" ? "Next on your list" : j.moves ? "Its own plan is at its limit" : known ? `${PLAN[j.company]} has room again` : `Nobody could say whether ${PLAN[j.company]} has room, so he tried`, ...(j.chat ? { chat: j.chat } : {}), by: yours || j.kind === "night" ? "you" : "alone" });
    if (j.chat) this.show(j.chat);
    const r = j.chat
      ? await this.p.chats.send({ id: j.chat, cwd: j.cwd, mode: j.mode, model: j.model, text: "Carry on.", context: `[Pigeon app: ${yours ? "the user started this chat again" : j.moves ? "its own plan is at its limit, so this chat has moved to you" : "it waited for its plan's usage limit, and now goes on"}. Carry on from where it stopped.${this.p.chats.cutOff(j.chat)}]` })
      : await this.p.chats.start({ ...(j.cwd ? { project: j.cwd } : {}), text: j.prompt ?? j.title, model: j.model, ownCopy: false, context: `[Pigeon app: Percy started this from the user's list; nobody may be watching. ${chatRules(this.bounds, j.allowed, { orders: this.orders() })}]`, ...(j.mode === "auto" ? { mode: "auto" as const } : {}) });
    this.end(log, r.ok, r.chat ? { chat: r.chat } : {});
    if (!j.chat && r.chat) this.store.set(`mine:${r.chat}`, { at: now } satisfies Mine);
    if (!r.ok) {
      const again = j.tries + 1 < JOB_TRIES;
      this.store.patch<Job>(key, again ? { state: "waiting", at: now + 5 * MIN, checkAt: now + 5 * MIN, note: r.err } : { state: "failed", endedAt: now, note: r.err });
      if (!again) this.news({ text: `“${j.title}” couldn’t ${j.chat ? "go on" : "start"}: ${plain(r.err ?? "no reason given")}`, ...(j.chat ? { chat: j.chat } : {}) });
      return r;
    }
    // (From here it may move again at its next limit.)
    if (j.chat && !j.moves) {
      this.tried.delete(j.chat);
      if (this.store.get<Origin>(`origin:${j.chat}`)?.model === j.model) this.store.set(`origin:${j.chat}`, null);
    }
    if (j.kind === "resume") {
      this.store.patch<Job>(key, { state: "done", endedAt: now });
      if (!yours && !j.tries) this.news({ text: j.moves ? `“${j.title}” went on with ${PLAN[j.company]}.` : known ? `“${j.title}” is going on: ${PLAN[j.company]} has room again.` : `“${j.title}” is trying to go on.`, chat: j.chat });
    } else if (r.chat) this.store.patch<Job>(key, { chat: r.chat });
    this.p.dirty(true);
    return r;
  }

  /** A night list's running job: over when its chat is. */
  private watchNight(live: LiveChat[], findings: Finding[]) {
    const now = this.p.now();
    const all = this.store.all<Job>("job");
    for (const j of all.filter((x) => x.kind === "night" && x.state === "running" && x.pc === this.p.pc.id && x.chat)) {
      if (now - (j.startedAt ?? now) < 20_000) continue;
      const c = live.find((x) => x.id === j.chat);
      const over = (state: "done" | "failed", note?: string) => {
        this.store.patch<Job>(`job:${j.id}`, { state, endedAt: now, note });
        // (More of the list is to come: he hears how this one went first, and the next waits a little for his look.)
        const next = all.filter((x) => x.list === j.list && x.state === "waiting").sort((a, b) => a.order - b.order)[0];
        if (!j.list || !next || this.bounds.level === "watch") return;
        this.store.set(`hold:${j.list}`, { until: now + LIST_HOLD_MS });
        this.news({ text: `${state === "done" ? `“${j.title}”, a job of your list, has finished its turn.` : `“${j.title}”, a job of your list, isn’t finished: ${plain(note ?? "it stopped")}.`} Next on the list is “${next.title}”. It starts once you have looked at this, or by itself in a few minutes.`, chat: j.chat!, list: j.list });
        this.soon();
      };
      const was = this.last.get(j.chat!);
      const hopeless = () => {
        const f = findings.find((x) => x.chats.includes(j.chat!) && ["crashed", "disconnected", "signed-out", "quiet", "repeating"].includes(x.kind));
        const fix = f && this.store.get<Fix>(`fix:${f.key}`);
        return f && (f.fix ? !!fix && fix.tries >= TRIES && now - fix.at >= (f.fix.how === "nudge" ? 20 : 2) * MIN : this.p.online());
      };
      if (!c) was && was !== "idle" ? over("failed", "It was closed before it was done") : over("done");
      else if (c.state === "idle" && !c.agents) over("done");
      else if (c.needs && now - c.needs.at > NIGHT_WAITS_MS) over("failed", "Waits for your answer");
      else if (c.error?.kind !== "limit" && hopeless()) over("failed", c.error?.body || c.error?.title || "It got stuck");
    }
    for (const list of new Set(all.flatMap((j) => (j.list ? [j.list] : [])))) {
      const of = this.store.all<Job>("job").filter((j) => j.list === list);
      if (of.some((j) => j.state === "waiting" || j.state === "running") || this.store.get(`said:list:${list}`) || of.every((j) => j.state === "cancelled")) continue;
      this.store.set(`said:list:${list}`, { at: now, pc: this.p.pc.id });
      for (const j of of.sort((a, b) => a.order - b.order)) if (j.state !== "cancelled") this.news({ text: j.state === "done" ? `“${j.title}” is done.` : `“${j.title}” isn’t finished: ${plain(j.note ?? "it stopped")}`, ...(j.chat ? { chat: j.chat } : {}) });
    }
  }

  /** What was under way when the app ended: looked at, never done twice blindly. */
  private afterRestart() {
    for (const e of this.store.all<LogEntry>("log")) if (e.outcome === "started" && e.pc === this.p.pc.name) this.end(e.id, false, { unsure: true });
    // (It may have been done, or half: nobody knows, so it isn't done again.)
    for (const a of this.store.all<Action>("act")) if (a.state === "doing" && a.pc === this.p.pc.id) this.store.patch<Action>(`act:${a.id}`, { state: "failed", unsure: true, result: "Pigeon closed while doing this. Look whether it was done before you try again." });
    const atQuit = this.p.local.get().atQuit ?? [];
    for (const j of this.store.all<Job>("job")) {
      if (j.state !== "running" || j.pc !== this.p.pc.id) continue;
      // One of a list whose chat is known: looked after as any other chat. It was cut off by a quit:
      // it goes on; it had finished by then: watchNight sees that.
      if (j.kind === "night" && j.chat && !atQuit.includes(j.chat)) continue;
      const c = j.chat ? this.p.chats.info(j.chat) : null;
      const key = `job:${j.id}`;
      const now = this.p.now();
      if (j.kind === "night" && c) {
        this.store.patch<Job>(key, { state: "waiting", at: now + MIN, checkAt: now + MIN, since: now, tries: 0 });
        continue;
      }
      // Its "Carry on." is in the chat: it was sent, and the chat itself is looked after as any other.
      if (j.kind === "resume" && c && (c.lastUserAt ?? 0) >= (j.startedAt ?? 0)) this.store.patch<Job>(key, { state: "done", endedAt: now });
      else if (c && j.tries < JOB_TRIES) this.store.patch<Job>(key, { state: "waiting", at: now + MIN, checkAt: now + MIN, since: now });
      else {
        this.store.patch<Job>(key, { state: "failed", endedAt: now, note: "Pigeon closed while it was starting" });
        this.news({ text: `Pigeon closed while “${j.title}” was starting. Look whether it ran before you start it again.`, ...(j.chat ? { chat: j.chat } : {}) });
      }
    }
  }
  private lostChat(id: string): LiveChat[] {
    const i = this.p.chats.info(id);
    if (!i || !i.here || !i.cwd) return [];
    const now = this.p.now();
    return [{ id, title: i.title, company: companyOfId(i.model ?? ""), cwd: i.cwd, state: "error", error: { title: "Pigeon closed while it was working", body: "" }, needs: null, doing: null, agents: 0, startedAt: now, changedAt: now, items: [] }];
  }

  // ------------------------------------------------------------ the heartbeat

  /** Every minute (and soon after something happened). */
  tick(): Promise<void> {
    return (this.ticking ??= this.beat()
      .catch((e: Error) => this.p.log(`heartbeat: ${e.stack ?? e}`))
      .finally(() => (this.ticking = null)));
  }
  private soonTimer: NodeJS.Timeout | null = null;
  /** For what an event brought: said within moments, not a minute later. */
  soon() {
    if (this.stopped) return;
    this.soonTimer ??= setTimeout(() => ((this.soonTimer = null), void this.tick()), 1500);
    this.soonTimer.unref?.();
  }

  private live(): LiveChat[] {
    const live = this.p.chats.live();
    this.lost = this.lost.filter((l) => !live.some((c) => c.id === l.id));
    const all = [...live, ...this.lost].map((c) => (c.changedAt < this.awakeSince ? { ...c, changedAt: this.awakeSince } : c));
    for (const c of all) this.last.set(c.id, c.state);
    return all;
  }
  /** At work, or one of a list that isn't done yet (it waits for you, or lost its connection). */
  private under(c: { id: string; state: LiveChat["state"] }) {
    return isBusy(c.state) || (c.state !== "idle" && this.store.all<Job>("job").some((j) => j.kind === "night" && j.state === "running" && j.chat === c.id));
  }
  /** A chat began or ended its turn: known at once, in case the app ends without a word. */
  worked(id: string, state: LiveChat["state"]) {
    const l = this.p.local.get();
    const busy = this.under({ id, state });
    if (this.on && l.running.includes(id) !== busy) this.p.local.set({ ...l, running: busy ? [...l.running, id] : l.running.filter((x) => x !== id) });
  }
  /** (What concerns a whole PC, its sync or a sign-in, is counted for each PC by itself.) */
  private lookNow(live: LiveChat[], looking: (id: string) => boolean): Finding[] {
    const me = this.p.pc.id;
    return look(live, this.p.sync(), { now: this.p.now(), looking, online: this.p.online() })
      .filter((f) => f.kind !== "waiting" || !this.reviews.current(f.chats[0])?.looking)
      .map((f) => (f.kind === "sync" || f.kind === "signed-out" ? { ...f, key: `${f.key}@${me}`, ...(this.store.several ? { text: f.text.replace(/\.$/, ` (on ${this.p.pc.name}).`) } : {}) } : f));
  }
  /** For "Which chats need me?" on another PC. */
  private shareNeeds(findings: Finding[]) {
    const key = `needs:${this.p.pc.id}`;
    const list = findings.filter((f) => f.kind === "waiting" || f.kind === "signed-out").slice(0, 20).map((f) => ({ text: f.text, ...(f.chats[0] ? { chat: f.chats[0] } : {}) }));
    if (JSON.stringify(list) === JSON.stringify(this.store.get(key) ?? [])) return;
    this.store.set(key, list);
    this.p.dirty(false);
  }

  private async beat() {
    // (Switched off is not asleep.)
    if (!this.on || this.stopped) return void (this.beatAt = this.p.now());
    const now = this.p.now();
    if (now - this.beatAt > GAP_MS) this.awakeSince = now;
    this.stoodStill(this.beatAt, now);
    this.beatAt = now;
    const live = this.live();
    // (With those he hasn't got going again yet: the app may end once more.)
    const running = live.filter((c) => this.under(c) || this.lost.some((x) => x.id === c.id)).map((c) => c.id);
    const l = this.p.local.get();
    if (running.join() !== l.running.join() || now - (l.beatAt ?? 0) >= BEAT_KEPT_MS) this.p.local.set({ ...l, running, beatAt: now });
    const busy = live.some((c) => isBusy(c.state) || !!c.needs) || this.store.all<Job>("job").some((j) => j.state === "waiting" && j.pc === this.p.pc.id);
    const idle = now - this.p.touchedAt();
    await this.watch.tick(busy, idle < 5 * MIN, idle < 10 * MIN);

    // Only this PC can see the chats that are open on it, so each looks after its own (a chat is
    // claimed before he touches it). What is there once for all PCs is done by the one on watch.
    const findings = this.lookNow(live, (id) => this.p.chats.looking(id));
    this.settle(findings, live, now);
    this.shareNeeds(findings);
    this.fixedNow.clear();
    for (const f of findings) {
      if (this.stopped || !this.on) return;
      await this.deal(f);
    }
    await this.lookAhead(live);
    await this.runJobs();
    this.watchNight(live, findings);
    await this.awayOver(now);
    await this.momentsDue(now);
    if (this.watch.here) this.stillOpen(now);
    this.presence(now);
    this.others(now);
    this.ringNow();
    this.tidyPictures(now);
    // (None of these is waited for: a model may take minutes, and the chats are looked after meanwhile.
    // One at a time, what is for you first.)
    this.wonder();
    if (this.watch.here) {
      this.keepWord();
      this.stepBack();
      this.lookAtOne();
    }
    this.answerWaiting();
    this.tell();
  }

  /** What is over is forgotten: it may be said, or tried, again the next time. */
  private settle(findings: Finding[], live: LiveChat[], now: number) {
    const there = new Set(findings.map((f) => f.key));
    // (It is over: what he noticed about it and hasn't said isn't so any more.)
    for (const n of this.noticed()) if (n.key && !there.has(n.key)) this.store.set(`obs:${n.id}`, null);
    for (const k of this.store.keys("said")) {
      const s = this.store.get<{ at: number; pc: string }>(`said:${k}`);
      if (there.has(k) || k.startsWith("list:") || k.startsWith("cant:") || s?.pc !== this.p.pc.id) continue;
      // These come and go while nothing really changes.
      if (/^(files|quiet|repeating)/.test(k) && now - s.at < 2 * 60 * MIN) continue;
      this.store.set(`said:${k}`, null);
    }
    // (Kept a while: a chat that goes in and out of the same trouble isn't thought about from the start each time.)
    for (const [k, t] of this.thoughts) if (!there.has(k) && now - t.until > 30 * MIN) this.thoughts.delete(k);
    for (const k of this.store.keys("fix")) {
      const f = this.store.get<Fix>(`fix:${k}`);
      const c = live.find((x) => k.endsWith(x.id));
      if (k.includes("@") && !k.endsWith(`@${this.p.pc.id}`)) continue;
      if (f && !there.has(k) && (k.startsWith("sync") ? now - f.at > 10 * MIN : c?.state === "idle" && c.changedAt > f.at)) this.store.set(`fix:${k}`, null);
    }
  }

  /** The plans whose chats he has got going in this look: one each, the rest at the next. */
  private fixedNow = new Set<Company>();
  private async deal(f: Finding) {
    if (f.seen) return;
    // At a limit: atLimit deals with it, when it happens.
    if (f.kind === "limit") {
      const id = f.chats[0];
      if (!this.store.all<Job>("job").some((j) => j.chat === id && j.state !== "failed" && (j.state === "waiting" || (j.endedAt ?? 0) > this.p.now() - 24 * 60 * MIN))) this.say(f);
      return;
    }
    const now = this.p.now();
    if (f.kind === "files") return this.consider(f, now);
    if (!f.fix) return this.say(f);
    const key = `fix:${f.key}`;
    const rec = this.store.get<Fix>(key);
    if (rec && rec.tries >= TRIES) {
      // The last try gets its time to work, too.
      if (now - rec.at >= 2 * MIN) this.say(f, " You have tried to get it going twice, and it is so again.");
      return;
    }
    if (rec && now - rec.at < (f.fix.how === "nudge" ? 10 : 2) * rec.tries * MIN) return;
    const id = f.chats[0];
    if (!id) return this.fix(f, null);
    const company = companyOfId(this.p.chats.info(id)?.model ?? "");
    if (this.fixedNow.has(company)) return;
    this.fixedNow.add(company);
    this.consider(f, now);
  }

  /** What to do about it is thought through beside the heartbeat, and done as soon as he knows. */
  private consider(f: Finding, now: number) {
    const t = this.thoughts.get(f.key);
    if (this.store.get(`said:${f.key}`) || (t && now < t.until)) return;
    this.background(f.key, async () => {
      const id = f.chats[0];
      const times = (t?.times ?? 0) + 1;
      const go = f.fix?.how;
      const tries = this.store.get<Fix>(`fix:${f.key}`)?.tries ?? 0;
      const options: Option[] = [
        ...(go === "restart" || go === "retry" ? [{ id: "go", does: `have it carry on from where it stopped${go === "restart" ? " (its program is started afresh)" : ""}. With "say" it gets your words, too.` }] : []),
        ...(go === "nudge" ? [{ id: "message", does: 'send it a message, in your own words ("say"). It interrupts nothing that runs, and the chat answers it when it can.' }] : []),
        ...(go === "nudge" && f.kind !== "tests" ? [{ id: "restart", does: "close its program and have it carry on from where it was. What was running in it ends." }] : []),
        { id: "wait", does: `do nothing now, and look at it again in some minutes ("minutes", 2 to ${LONGEST_WAIT_MIN}).` },
        { id: "tell", does: "leave it to the user, and tell them." },
        { id: "nothing", does: "leave it as it is: nothing needs to be done, and nobody told." },
      ];
      const v = times > THOUGHTS ? null : await this.judge({ what: `${f.text}${tries ? ` You have already tried once, ${span(now - (this.store.get<Fix>(`fix:${f.key}`)?.at ?? now))} ago, and it is so again.` : ""}${times > 1 ? ` You have looked at this ${times - 1 === 1 ? "once" : `${times - 1} times`} before.` : ""}`, options, chat: id });
      // Is it still so? (Thinking takes a moment, and you may have been quicker.)
      const still = () => this.on && !this.stopped && this.lookNow(this.live(), () => false).some((x) => x.key === f.key);
      if (!still()) return;
      const later = (ms: number) => void this.thoughts.set(f.key, { verdict: v, until: this.p.now() + ms, times });
      const write = (what: string) => this.end(this.begin({ what, why: v!.why, chat: id, by: "alone" }), true);
      if (!v) {
        if (times > THOUGHTS || !f.fix) return this.tellOf(f);
        await this.fix(f, null);
        return;
      }
      if (v.do === "wait") return void (later((v.minutes ?? 15) * MIN), write(`Left ${this.nameOf(id)} alone for ${v.minutes ?? 15} minutes`));
      if (v.do === "nothing") return void (later(12 * 60 * MIN), write(`Left ${this.nameOf(id)} as it is`));
      if (v.do === "tell") return void (write(`Left ${this.nameOf(id)} to you`), this.tellOf(f, ` ${v.why}`));
      later(0);
      await this.fix(f.fix ? { ...f, fix: { how: v.do === "restart" ? "restart" : f.fix.how, say: v.say ?? (v.do === "restart" ? "Carry on." : f.fix.say) } } : f, v);
    });
  }
  private tellOf(f: Finding, more = "") {
    this.say(f, more);
    this.soon();
  }

  private async fix(f: Finding, v: Verdict | null) {
    if (!f.fix) return;
    const key = `fix:${f.key}`;
    const id = f.chats[0];
    if (id && !(await this.watch.claim(`chat:${id}`))) return;
    // Is it still so? (Claiming takes a moment, and you may have been quicker.)
    if (!this.lookNow(this.live(), () => false).some((x) => x.key === f.key)) return;
    this.store.set(key, { tries: (this.store.get<Fix>(key)?.tries ?? 0) + 1, at: this.p.now(), state: "started" } satisfies Fix);
    const what = f.fix.how === "sync" ? "Tried the sync again" : f.fix.how === "nudge" ? `Nudged ${this.nameOf(id)}` : f.fix.how === "retry" ? `Tried ${this.nameOf(id)} again` : `Restarted ${this.nameOf(id)}`;
    const log = this.begin({ what, why: v?.why ?? f.text, ...(id ? { chat: id } : {}), by: "alone" });
    if (id) this.show(id);
    let ok = false;
    const was = id ? this.live().find((x) => x.id === id) : null;
    try {
      if (f.fix.how === "sync") ok = await this.p.retrySync();
      else {
        if (f.fix.how === "restart") await this.p.chats.close(id);
        const c = this.p.chats.info(id);
        ok = (await this.p.chats.send({ id, text: f.fix.say ?? "Carry on.", context: `[Pigeon app: this is from Percy, Pigeon's watchman, not from the user: ${plain(f.text, 300)}${f.fix.how === "nudge" ? "" : " Carry on from where it stopped; look at what is already done first."} ${chatRules({ ...this.bounds, level: "watch" }, "", { orders: this.orders(), theirs: !this.isMine(id) })}]`, ...(c?.cwd ? { cwd: c.cwd } : {}) })).ok;
      }
    } catch (e) {
      this.p.log(`fixing ${f.key}: ${(e as Error).message}`);
    }
    // (It was closed for that, and didn't start: still his to look after, and to tell you of.)
    this.lost = this.lost.filter((x) => x.id !== id);
    if (id && !ok && was?.state === "error" && this.p.chats.info(id)) this.lost.push({ ...was, items: [] });
    this.store.patch<Fix>(key, { state: ok ? "ok" : "failed" });
    this.end(log, ok);
    if (ok && v?.tell === "now" && id) {
      this.news({ text: `${f.text} ${v.why}`, chat: id });
      this.soon();
    }
  }
  private nameOf(id: string) {
    return `“${this.p.chats.info(id)?.title ?? "a chat"}”`;
  }
  private show(chat: string) {
    this.fixing = { chat, at: this.p.now() };
    this.tell();
  }

  private say(f: Finding, more = "") {
    // (Said by another PC about its own time with this chat: that is something else.)
    if (this.store.get<{ pc: string }>(`said:${f.key}`)?.pc === this.p.pc.id) return;
    this.store.set(`said:${f.key}`, { at: this.p.now(), pc: this.p.pc.id });
    this.news({ text: f.text + (f.chats[0] && this.isMine(f.chats[0]) ? " You started this chat." : "") + more, key: f.key, ...(f.chats[0] ? { chat: f.chats[0] } : {}) });
  }

  /** A chat ended its turn after `ms`. */
  finished(id: string, ms: number) {
    if (this.on) this.turned(id, "it went on and finished its turn");
    // (His own: what came of it is his to read, however short it was.)
    if (this.on && this.isMine(id) && !this.store.all<Job>("job").some((j) => j.kind === "night" && j.chat === id)) return void (this.news({ text: `${this.nameOf(id)}, a chat you started, finished its turn after ${span(ms)} of work.`, chat: id }), this.soon());
    if (!this.on || ms < MIN || this.p.chats.looking(id)) return;
    if (this.store.all<Job>("job").some((j) => j.kind === "night" && j.chat === id)) return;
    // (No reason to think by itself: he sees it the next time he looks.)
    this.news({ text: `${this.nameOf(id)} finished its turn, after ${span(ms)} of work.`, chat: id, quiet: true });
  }

  // ------------------------------------------------------------ thinking

  private async pickModel(role: "write" | "read" | "judge" | "mind", skip?: Company): Promise<{ model: string } | { limit: { until: number | null } }> {
    const now = this.p.now();
    const models = await this.p.chats.models();
    const own = this.settings.model ?? this.strong(this.p.chats.usualModel(), models);
    const plans = await this.readPlans(false);
    const out = (c: Company, m: string) => {
      if (c === skip) return true;
      const l = this.limited.get(c);
      if (l && (l.until ?? l.checkAt) > now) return true;
      const left = leftOf(this.usageOf(plans, c), m, now);
      return left !== null && left <= 0;
    };
    let model = own;
    const c = companyOfId(own);
    if (out(c, own)) {
      const may = this.p.chats.mayMove("");
      // (Only this model's own limit is reached: another strong one of the same plan still answers. A small
      // one will do for a small decision or for reading, never for what he thinks, does or says himself.)
      const smaller = this.otherStrong(own, models) ?? (role === "judge" || role === "read" ? this.cheaper(own, models) : null);
      const gone = COMPANIES.filter((x) => out(x, modelOf(x, own, models) ?? own));
      // (A decision is small: a free plan will do for that.)
      const to = smaller && !out(c, smaller) ? models.find((m) => m.value === smaller) : !may ? null : (moveTo(own, models, plans, gone, now) ?? (role === "judge" ? matchingModel(own, models, [...gone, ...plans.filter((p) => !p.view.signedIn).map((p) => p.view.company)]) : null));
      if (!to) return { limit: { until: this.limited.get(c)?.until ?? resetOf(this.usageOf(plans, c), own, now) } };
      model = to.value;
    }
    return { model: role === "read" ? (this.cheaper(model, models) ?? model) : model };
  }
  /**
   * The model he is, when you picked none for him: yours, if it is one of the strong ones; otherwise the
   * same company's newest strong one. What he does is judgement, and a small model is not up to it.
   */
  private strong(usual: string, models: ModelChoice[]): string {
    const all = models.map(parseModel).filter((m) => !!m && !m.variant);
    const mine = all.find((m) => m!.value === usual);
    if (mine && (mine.tier === "Most capable" || mine.tier === "Strong")) return usual;
    const company = mine?.company ?? companyOfId(usual);
    const newest = (a: (typeof all)[number], b: (typeof all)[number]) => (b!.version[0] ?? 0) - (a!.version[0] ?? 0) || (b!.version[1] ?? 0) - (a!.version[1] ?? 0);
    for (const tier of ["Strong", "Most capable"]) {
      const m = all.filter((x) => x!.company === company && x!.tier === tier).sort(newest)[0];
      if (m) return m.value;
    }
    return usual;
  }
  /** Another strong model of the same company (the newest), when his own has no room. */
  private otherStrong(model: string, models: ModelChoice[]): string | null {
    const company = companyOfId(model);
    const all = models.map(parseModel).filter((m) => !!m && !m.variant && m.company === company && m.value !== model);
    for (const tier of ["Strong", "Most capable"]) {
      const m = all.filter((x) => x!.tier === tier).sort((a, b) => (b!.version[0] ?? 0) - (a!.version[0] ?? 0) || (b!.version[1] ?? 0) - (a!.version[1] ?? 0))[0];
      if (m) return m.value;
    }
    return null;
  }
  /** The same company's fastest model, for reading. */
  private cheaper(model: string, models: ModelChoice[]): string | null {
    const company = companyOfId(model);
    const own = models.map(parseModel).filter((m) => m?.company === company && !m.variant);
    for (const tier of ["Fastest", "Balanced"]) {
      const m = own.filter((x) => x!.tier === tier).sort((a, b) => (b!.version[0] ?? 99) - (a!.version[0] ?? 99) || (b!.version[1] ?? 99) - (a!.version[1] ?? 99))[0];
      if (m) return m.value;
    }
    return null;
  }

  private async think(role: "write" | "read" | "judge" | "mind", system: string, prompt: string, tools: Tools | null, ms?: number, skip?: Company, share = 1, images: Attachment[] = [], moved?: () => number): Promise<Answered> {
    const cap = Math.floor(this.settings.cap * share);
    if (cap && this.used().today >= cap) return { kind: "cap" };
    const m = await this.pickModel(role, skip);
    if ("limit" in m) return { kind: "limit", until: m.limit.until };
    let r: Thought;
    try {
      const most = cap ? cap - this.used().today : undefined;
      // (What his tools hand him is counted while he works, too: past the cap they say no.)
      let given = Math.round(prompt.length / 4) + images.length * PICTURE_TOKENS;
      const counted: Tools | null = tools && {
        ...tools,
        call: async (name, args) => {
          if (most !== undefined && given > most) return { text: "The day's cap is used up: answer now with what you have.", isError: true };
          const a = await tools.call(name, args);
          given += Math.round(a.text.length / 4);
          return a;
        },
      };
      r = await this.p.brain.think({ model: m.model, system, prompt, tools: counted, signal: ms ? AbortSignal.any([this.abort.signal, AbortSignal.timeout(ms)]) : this.abort.signal, ...(most !== undefined ? { most } : {}), ...(images.length ? { images } : {}), ...(moved ? { moved } : {}) });
    } catch (e) {
      r = { text: null, tokens: 0, error: { kind: "other", message: (e as Error).message } };
    }
    this.spend(r.tokens);
    if (r.error?.kind === "limit") {
      const now = this.p.now();
      const c = companyOfId(m.model);
      const until = resetOf(this.usageOf(await this.readPlans(true), c), m.model, now);
      this.limited.set(c, { until, checkAt: now + LOOK_AGAIN_MS });
      return { kind: "limit", until, tried: true };
    }
    if (r.error?.kind === "cap") return { kind: "cap" };
    if (r.error || !r.text?.trim()) return { kind: "failed", message: r.error?.message ?? "No answer came back." };
    return { kind: "ok", text: r.text.trim(), ...(r.unseen ? { unseen: true } : {}) };
  }

  /** The same, and if a plan says no while he thinks, the next one that can. */
  private async thinkWithAny(role: "read" | "judge" | "mind", system: string, prompt: string, tools: (() => Tools) | null, ms: number, more: { share?: number; /** No second try after this. */ stop?: () => boolean } = {}): Promise<Answered> {
    let r: Answered = { kind: "failed", message: "" };
    for (let i = 0; i < COMPANIES.length; i++) {
      r = await this.think(role, system, prompt, tools && tools(), ms, undefined, more.share);
      if (!(r.kind === "limit" && r.tried) || more.stop?.()) break;
    }
    return r;
  }
  /** He is thinking for himself, or talking with you: one thing after the other. */
  private atThought() {
    const c = this.p.calls?.();
    return !!this.busyWith.talk || !!c?.now || !!c?.ringing || ["mind", "look", "step"].some((k) => this.considering.has(k));
  }

  /** `own`: for his own thoughts, which may be under way beside your talk. */
  setBusy(text: string | null, own = false) {
    if (this.busyWith[own ? "own" : "talk"] === text) return;
    this.busyWith[own ? "own" : "talk"] = text;
    this.tell();
  }

  // ------------------------------------------------------------ talking

  /** You wrote to him, with pictures or without (or pictures only). */
  write(text: string, pictures: Attachment[] = []): Promise<void> {
    const words = text.trim().slice(0, 20_000);
    if ((!words && !pictures.length) || !this.on) return Promise.resolve();
    this.active();
    this.markRead(null);
    // The pictures are files on this PC; the message keeps only which they are.
    const images = pictures.slice(0, MOST_IMAGES).flatMap((a) => {
      const ref = { id: this.p.id(), name: plain(a.name, 80) || "Image", mediaType: a.mediaType };
      return this.p.pictures.save(ref, a.data) ? [ref] : [];
    });
    const lost = Math.min(pictures.length, MOST_IMAGES) - images.length;
    const m = words || images.length ? this.post({ kind: "you", text: words, read: true, ...(images.length ? { images } : {}) }) : null;
    if (lost) this.post({ kind: "status", text: lost === 1 ? "One picture couldn’t be kept, so Percy doesn’t get it." : `${lost} pictures couldn’t be kept, so Percy doesn’t get them.`, failed: true });
    return m ? this.answer(m) : Promise.resolve();
  }
  /** One of the pictures you sent him, if it is on this PC. */
  picture(id: string): Attachment | null {
    for (const m of this.store.all<Message>("msg")) {
      const ref = m.images?.find((i) => i.id === id);
      if (ref) return this.p.pictures.load(ref);
    }
    return null;
  }
  /** The pictures of messages that are no longer kept go, too. */
  private tidyPictures(now: number) {
    if (now - this.picturesAt < 6 * 60 * MIN) return;
    this.picturesAt = now;
    this.p.pictures.keep(new Set(this.store.all<Message>("msg").flatMap((m) => (m.images ?? []).map((i) => i.id))));
  }
  retry(id: string): Promise<void> {
    const m = this.store.get<Message>(`msg:${id}`);
    if (m?.kind !== "you") return Promise.resolve();
    // (What failed together is tried again together.)
    const all = this.store.all<Message>("msg").filter((x) => x.kind === "you" || x.kind === "answer").sort((a, b) => a.at - b.at);
    const failed = (i: number) => all[i]?.kind === "you" && !!all[i].failed;
    let from = all.findIndex((x) => x.id === id);
    let to = from + 1;
    if (failed(from)) {
      while (failed(from - 1)) from--;
      while (failed(to)) to++;
    }
    return all.slice(from, to).map((x) => this.answer(x)).at(-1)!;
  }
  /** What you wrote that he hasn't begun to answer, in order. */
  private unanswered: Message[] = [];
  private answer(m: Message, again = false): Promise<void> {
    if (this.unanswered.some((x) => x.id === m.id)) return this.speaking;
    this.unanswered.push(m);
    this.speaking = this.speaking.then(() => this.answerNow(m, again)).catch((e: Error) => {
      this.p.log(`answer: ${e.stack ?? e}`);
      this.setBusy(null);
    });
    return this.speaking;
  }
  /** The cards this message answers with a plain yes or no, if it does. */
  private cardWord(m: Message): { cards: string[]; yes: boolean } | null {
    if (m.images?.length) return null;
    const word = m.text.toLowerCase().replace(/[^a-z ]/g, "").trim();
    const yes = /^(yes|yes please|yep|ok|okay|sure|do it|go ahead|yes do it|please do)$/.test(word);
    if (!yes && !/^(no|no thanks|nope|dont|stop|cancel)$/.test(word)) return null;
    const now = this.p.now();
    const before = this.store.all<Message>("msg").filter((x) => x.id !== m.id && x.at <= m.at).sort((a, b) => a.at - b.at);
    const since = before.slice(before.findLastIndex((x) => x.kind === "you") + 1);
    // (A card from his own time only while nothing stands after it: a "yes" there may be meant for something else.)
    const cards = since.flatMap((x) => (x.action && (!x.own || x === before.at(-1)) && now - x.at < 60 * MIN && this.store.get<Action>(`act:${x.action}`)?.state === "waiting" ? [x.action] : []));
    return cards.length ? { cards, yes } : null;
  }

  /** `again`: his own next try at a question that waited for a plan. */
  private async answerNow(m: Message, again: boolean) {
    const at = this.unanswered.findIndex((x) => x.id === m.id);
    // (He answered it together with the one before it.)
    if (at < 0) return;
    this.unanswered.splice(at, 1);
    if (!this.on) return;
    // "Yes" after a card is that card's yes (his answer comes below the card).
    const word = this.cardWord(m);
    if (word) {
      if (word.cards.length === 1) return void (await this.decide(word.cards[0], word.yes));
      return void this.post({ kind: "status", text: `There are ${word.cards.length} cards above. Use the buttons on each, so Percy does the right ones.` });
    }
    // What you wrote after it, while he was busy, he reads and answers with it, in one go.
    const all = [m];
    for (let next = this.unanswered[0]; next && !this.cardWord(next) && [...all, next].reduce((n, x) => n + (x.images?.length ?? 0), 0) <= MOST_IMAGES; next = this.unanswered[0]) all.push(this.unanswered.shift()!);
    const patch = (p: Partial<Message>) => all.forEach((x) => this.store.patch<Message>(`msg:${x.id}`, p));
    const late = again && !!m.waits;
    patch({ waits: null, failed: false });
    this.setBusy("Thinking");
    const hands = newHands();
    try {
      const own = this.own();
      // (What he saw in an app is in what he is given, too: in what he knows, and on his list.)
      const fromApp = (p: NotePoint) => !!p.from && p.from !== "You said" && p.from !== "He noticed";
      const turn = newTurn(all.map((x) => x.text).join("\n\n"), this.threadOf(all).some(fromElsewhere) || this.lookedUp.length > 0 || own.eyes.some((e) => e.found) || own.points.some(fromApp));
      turn.offers = [];
      turn.sites = [];
      turn.message = all.at(-1)!.id;
      // (Only the pictures of what he answers now go with it: of earlier ones he is told that there were some.)
      const sent = all.flatMap((x) => x.images ?? []);
      const pictures = sent.flatMap((i) => this.p.pictures.load(i) ?? []);
      const r = await this.think("write", SYSTEM, await this.promptFor(all, own, undefined, pictures.length), toolsFor(this, turn, "talk", own, hands), undefined, undefined, 1, pictures, () => hands.moved);
      // He put a reaction on it and has nothing to add. (An app to connect needs its card, and a picture he didn't get to see needs saying: then his words come, too.)
      if (turn.enough && !turn.offers.length && !turn.sites.length && pictures.length === sent.length && (r.kind === "failed" || (r.kind === "ok" && !r.unseen))) return;
      if (r.kind === "ok") {
        const a = this.post({ kind: "answer", text: hideSecrets(r.text), ...(turn.read || turn.near ? { outside: true } : {}), ...(turn.offers.length ? { offers: turn.offers } : {}), ...(turn.sites.length ? { sites: turn.sites } : {}) });
        if (late) this.ring(a);
        // What he didn't get to see is said by the app as well: never left to him alone.
        const away = sent.length - pictures.length;
        if (r.unseen) this.post({ kind: "status", text: `Percy answered without seeing your ${sent.length === 1 ? "picture" : "pictures"}: the model he used can’t be shown them. You can choose another in his settings.`, failed: true });
        else if (away) this.post({ kind: "status", text: `Percy answered without seeing ${away === sent.length ? `your ${away === 1 ? "picture" : "pictures"}` : `${away} of your pictures`}: ${away === 1 ? "it isn’t" : "they aren’t"} on this PC.`, failed: true });
      } else if (r.kind === "cap") this.post({ kind: "status", text: "Percy has used what you allow him for today. You can raise that in his settings; tomorrow he starts afresh.", failed: true });
      else if (r.kind === "limit") {
        patch({ waits: { until: r.until ? r.until + AFTER_RESET_MS : null, checkAt: r.until ? r.until + AFTER_RESET_MS : this.p.now() + LOOK_AGAIN_MS, pc: this.p.pc.id } });
        this.p.dirty(true);
        // (Said once: his own next tries are silent.)
        if (!late) this.post({ kind: "status", text: r.until ? `Every plan Percy may use is at its limit. He’ll answer ${this.clock(r.until + AFTER_RESET_MS)}.` : "Every plan Percy may use is at its limit, and nobody knows when it resets. He’ll keep looking and answer then." });
      } else if (this.on) {
        patch({ failed: true });
        this.post({ kind: "status", text: `Percy couldn’t answer: ${plain(r.message, 200)}`, failed: true });
      }
    } finally {
      hands.over = true;
      this.setBusy(null);
    }
  }
  // ------------------------------------------------------------ on the phone

  /** The call, as his chat keeps it (null: it never came to one). */
  keepCall(id: string, call: Call | null) {
    const was = this.store.get<Message>(`msg:${id}`);
    if (!call?.on) this.line = null;
    if (call && was) this.store.set(`msg:${id}`, { ...was, call });
    else if (call) this.post({ id, kind: "call", text: "", read: true, at: call.startedAt, call });
    else if (was) this.store.set(`msg:${id}`, null);
    if (!call?.on) this.p.dirty(true);
  }
  callWords(id: string): Call | null {
    return this.store.get<Message>(`msg:${id}`)?.call ?? null;
  }
  spentOnPhone(seconds: number) {
    const k = `talk:${dayOf(this.p.now()).slice(0, 7)}/${this.p.pc.id}`;
    this.store.set(k, (this.store.get<number>(k) ?? 0) + Math.round(seconds));
  }
  private onPhoneThisMonth() {
    const month = dayOf(this.p.now()).slice(0, 7);
    return this.store.keys("talk").filter((k) => k.startsWith(month)).reduce((n, k) => n + (this.store.get<number>(`talk:${k}`) ?? 0), 0);
  }
  /** You said something on the phone that is for him: what he makes of it, to be said. Null: there is nothing to say (he wrote it). */
  heardYou(words: string, call: LiveCall): Promise<string | null> {
    this.line = call;
    if (this.on) this.active();
    const r = this.phoning.then(() => this.heardNow(words, call));
    this.phoning = r.catch(() => {});
    return r;
  }
  private async heardNow(words: string, call: LiveCall): Promise<string | null> {
    if (!this.on) return null;
    const hands = newHands();
    try {
      const own = this.own();
      const m: Message = { id: `${call.id}:now`, at: this.p.now(), kind: "you", text: words, read: true };
      // (On the phone he is always near what he has read: his own lines there aren't told apart.)
      const turn = newTurn(words, true);
      const r = await this.think("write", `${SYSTEM}\n\n${ON_THE_PHONE}`, await this.promptFor([m], own, call), toolsFor(this, turn, "talk", own, hands));
      if (r.kind === "ok") {
        const text = hideSecrets(r.text);
        // (You hung up meanwhile: he finished what you asked for, and writes what came of it.)
        if (call.gone) return void this.lateAnswer(text), null;
        return spokenText(text, (id) => this.p.chats.info(id)?.title ?? null);
      }
      if (!this.on) return null;
      const why = r.kind === "cap" ? "I've used up what I'm allowed to think with today" : r.kind === "limit" ? `every plan I may use is at its limit${r.until ? `, and there's room again ${this.clock(r.until + AFTER_RESET_MS)}` : ""}` : "something went wrong while I was thinking about it";
      if (r.kind === "failed") this.p.log(`on the phone: ${r.message}`);
      if (!call.gone) return `I couldn't do that just now: ${why}.`;
      this.post({ kind: "status", text: `Percy couldn’t finish what you asked for on the phone: ${r.kind === "cap" ? "he has used what you allow him for today" : r.kind === "limit" ? "every plan he may use is at its limit" : plain(r.message, 200)}.`, failed: true });
      return null;
    } finally {
      hands.over = true;
      this.setBusy(null);
    }
  }
  /** What he couldn't say any more, because you had hung up. */
  /** (What he wanted to tell you was meant for his voice: whether and how it reaches you now is his to say.) */
  cutShort(m: { why: string; tell: string }) {
    if (this.on) this.news({ text: `You called them${m.why ? ` (“${m.why}”)` : ""}: they picked up, and the call was over before you had said what you wanted to tell them: ${plain(m.tell, 1500)}` });
  }
  lateAnswer(text: string) {
    if (this.on) this.ring(this.post({ kind: "answer", text, outside: true }));
  }

  /** Your questions that wait for a plan: answered by the PC you asked on, or, if that is off, by the one on watch. */
  private answerWaiting() {
    const now = this.p.now();
    const due = this.store.all<Message>("msg").filter((m) => {
      const w = m.waits;
      if (!w || this.answering.has(m.id)) return false;
      const at = w.checkAt ?? w.until ?? 0;
      const mine = !w.pc || w.pc === this.p.pc.id;
      return now >= (mine ? at : at + TAKE_OVER_MS) && (mine || this.watch.here);
    }).sort((a, b) => a.at - b.at);
    if (!due.length) return;
    for (const m of due) this.answering.add(m.id);
    // (All of them first, so that he answers them together.)
    void (async () => {
      const got = await Promise.all(due.map((m) => this.watch.claim(`msg:${m.id}`).catch(() => false)));
      await Promise.all(due.filter((_, i) => got[i]).map((m) => this.answer(this.store.get<Message>(`msg:${m.id}`) ?? m, true)));
    })().finally(() => due.forEach((m) => this.answering.delete(m.id)));
  }
  private answering = new Set<string>();

  /** What needs you now: here, and on your other PCs as they last said. */
  private needsYou(): string[] {
    const here = this.lookNow(this.live(), () => false);
    const there = this.store.keys("needs").filter((id) => this.watch.other(id)).flatMap((id) => (this.store.get<{ text: string; chat?: string }[]>(`needs:${id}`) ?? []).filter((x) => !x.chat || !here.some((h) => h.chats[0] === x.chat)).map((x) => (x.text.includes("(on ") ? x.text : x.text.replace(/\.$/, ` (on ${this.store.nameOf(id)}).`))));
    return [...here.map((f) => `${f.text}${f.chats[0] ? ` (chat:${f.chats[0]})` : ""}`), ...there];
  }

  /** Your chat up to now without what he answers now (nor what he comes to after it): with what he said since you wrote that. */
  private threadOf(now: Message[]) {
    const later = new Set([...now, ...this.unanswered].map((x) => x.id));
    return this.talk().filter((x) => !later.has(x.id) && x.kind !== "status" && !OLD_KINDS.includes(x.kind)).sort((a, b) => a.at - b.at);
  }
  /** His chat with you, with what was said on the phone where it was said. */
  private talk() {
    const l = this.line;
    // (Of the pictures you sent him, his chat says only that there were some.)
    const said = (m: Message): Message => (m.images?.length ? { ...m, text: `${m.text}${m.text ? " " : ""}(sent ${imagesLabel(m.images.length)})` } : m);
    return withCalls(this.store.all<Message>("msg").map((m) => (l && m.id === l.id && m.call ? { ...m, call: { ...m.call, lines: l.lines } } : said(m))));
  }
  /** His chat with you, as he is shown it: the latest word for word, what is older shortened, and how much is older still. */
  private threadText(all: ReturnType<typeof withCalls>): string {
    const lines: string[] = [];
    const on = this.reactions();
    let whole = THREAD_WHOLE;
    let short = THREAD_SHORT;
    let i = all.length - 1;
    for (; i >= 0; i--) {
      const x = all[i];
      if (!x.text.trim()) continue;
      const full = whole > 0;
      const t = full ? x.text.slice(0, x.kind === "you" ? 20_000 : 6000) : plain(x.text, 240);
      if (full) whole -= t.length;
      else if ((short -= t.length) < 0) break;
      if (x.rang) {
        lines.unshift(`(${this.when(x.at)}: ${fromOutside("a call", t, 400)})`);
        continue;
      }
      lines.unshift(`${x.kind === "you" ? "User" : "You"}, ${this.when(x.at)}${x.heard ? ", on the phone" : ""}${full ? "" : " (shortened)"}: ${fromElsewhere(x) ? fromOutside("what you said then", t, 6000) : t}${reactedText(x, on.get(x.id) ?? [], (ms) => this.when(ms))}`);
    }
    return `${i >= 0 ? `(${i + 1} earlier messages aren't shown here. read_our_chat brings them.)\n` : ""}${lines.join("\n")}`;
  }
  when(ms: number) {
    return new Date(ms).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  }
  /** His chat with you in full: further back than he is shown, or where these words came up. */
  ourChat(find: string, before: number | null): string {
    const words = find.toLowerCase().split(/\s+/).filter(Boolean);
    const all = this.talk().filter((x) => x.kind !== "status" && !OLD_KINDS.includes(x.kind) && x.text.trim() && (before === null || x.at < before) && words.every((w) => x.text.toLowerCase().includes(w))).sort((a, b) => b.at - a.at);
    const out: string[] = [];
    const on = this.reactions();
    let room = 30_000;
    for (const x of all) {
      const t = x.text.slice(0, 12_000);
      if ((room -= t.length) < 0 && out.length) break;
      out.unshift(`${x.kind === "you" ? "User" : "You"}, ${this.when(x.at)}${x.heard ? ", on the phone" : ""}: ${t}${reactedText(x, on.get(x.id) ?? [], (ms) => this.when(ms))}`);
    }
    return out.join("\n\n");
  }
  /** What you wrote to him in this conversation, word for word: back to the last long silence between you. */
  private yourWords(): string {
    const all = this.talk().filter((m) => m.kind === "you" || m.kind === "said" || m.kind === "answer").sort((a, b) => b.at - a.at);
    const out: string[] = [];
    let last = this.p.now();
    let room = 12_000;
    for (const m of all) {
      if (last - m.at > 45 * MIN) break;
      last = m.at;
      if (m.kind !== "you") continue;
      if ((room -= m.text.length) < 0 && out.length) break;
      out.unshift(m.text.slice(0, 12_000));
    }
    return out.join("\n\n");
  }
  /** Waiting and running jobs, as he is shown them: a list's jobs together, in their order. */
  jobsNow(): Job[] {
    const all = this.store.all<Job>("job");
    // (A list stands where its first job was planned, also when one of its jobs was changed since.)
    const since = (j: Job) => (j.list ? Math.min(...all.filter((x) => x.list === j.list).map((x) => x.createdAt)) : j.createdAt);
    return all.filter((j) => j.state === "waiting" || j.state === "running").sort((a, b) => since(a) - since(b) || a.order - b.order || a.id.localeCompare(b.id));
  }
  /** The name he calls a job by. It stays the job's own, whatever happens to the others meanwhile. */
  jobName(j: Job): string {
    return `j${j.id.replace(/[^a-z0-9]/gi, "").slice(-5).toLowerCase()}`;
  }
  jobNamed(name: string): Job | null {
    const n = name.replace(/[^a-z0-9]/gi, "").toLowerCase();
    return this.jobsNow().find((j) => this.jobName(j) === n) ?? null;
  }
  /** What is planned, as he is told it; and what you asked for, in your own words, for the lists that are still under way. */
  private planned(now: number): { lines: string; asked: string } {
    const jobs = this.jobsNow();
    const next = new Set<string>();
    const lines = jobs.map((j) => {
      const of = j.list ? this.store.all<Job>("job").filter((x) => x.list === j.list && x.state !== "cancelled") : [];
      const first = !!j.list && j.state === "waiting" && !next.has(j.list) && !!next.add(j.list);
      const state = j.state === "running" ? `running now${j.chat ? `, in chat:${j.chat}` : ""}` : j.list && of.some((x) => x.state === "running" || (x.state === "waiting" && x.order < j.order)) ? "after the one before it" : j.at ? (j.at <= now ? "about to start" : this.clock(j.at)) : "when its plan has room";
      return `- [${this.jobName(j)}] ${JSON.stringify(plain(j.title, 80))}${of.length > 1 ? ` (${j.order} of ${of.length} on a list)` : ""}: ${state}${j.mode === "auto" && j.kind === "night" ? "; it goes ahead by itself" : ""}${first && j.prompt ? `\n  Its task: ${plain(j.prompt, 6000)}` : ""}`;
    });
    const asked = [...new Set(jobs.flatMap((j) => (j.list ? [j.list] : [])))].flatMap((l) => this.store.get<{ words: string }>(`list:${l}`)?.words || []);
    for (const m of this.moments()) lines.push(`- [${this.momentName(m)}] ${JSON.stringify(plain(m.what, 160))}: you come back to it ${this.dayClock(m.at)}. What you wrote down for it: ${plain(m.know, 600)}`);
    return { lines: lines.join("\n"), asked: asked.join("\n\n") };
  }
  /** What he knows, for a model that starts from nothing each time. */
  private async promptFor(all: Message[], own: Own, call?: LiveCall, /** How many of its pictures he is given with it. */ shown = 0): Promise<string> {
    const images = all.flatMap((m) => m.images ?? []);
    const sent = images.length;
    const pictures = !sent ? "" : shown === sent ? `\n(With it they sent ${sent === 1 ? "a picture, which you are" : `${sent} pictures, which you are`} given here: ${images.map((i) => JSON.stringify(i.name)).join(", ")}.)` : `\n(With it they sent ${imagesLabel(sent)}. ${shown ? `You are given ${shown} here; the rest` : sent === 1 ? "It" : "They"} can’t be had on this PC, so you can’t see ${sent - shown === 1 ? "it" : "them"}: say so.)`;
    const plans = await this.readPlans(false);
    const now = this.p.now();
    const live = this.live();
    const thread = this.threadOf(all).filter((x) => !call || !x.id.startsWith(`${call.id}:`));
    // (He wrote while they were writing: they hadn't seen that yet.)
    const crossed = !call && thread.some((x) => x.kind !== "you" && !x.heard && !x.rang && x.at > all[0].at);
    const planned = this.planned(now);
    const needs = this.needsYou();
    const kept = this.noticed();
    const seen = recallText(this.lookedUp, now);
    const hours = this.rhythmNow(now);
    const hands = this.handsNow();
    const place = this.placeNow(now);
    return [
      `Now: ${new Date(now).toLocaleString("en-GB", { weekday: "long", dateStyle: undefined, day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" })}, on ${this.p.pc.name}.`,
      `Plans:\n${planFacts(plans, now)}`,
      `Open chats: ${live.length ? live.map((c) => `chat:${c.id} ${JSON.stringify(c.title.slice(0, 80))} (${PLAN[c.company]}, ${c.needs ? "waits for the user" : c.state})`).join("; ") : "none"}.`,
      needs.length ? `Stuck, or waiting for them, right now:\n${fromOutside("what Pigeon sees", needs.map((t) => `- ${t}`).join("\n"), 3000)}` : "",
      place ? `${PLACE}:\n${fromOutside("the map", place, PLACE_MAX + 100)}` : "",
      this.may(),
      this.reach(),
      hands ? `${HANDS}:\n${fromOutside("the chats' names", hands, HANDS_MAX + 200)}` : "",
      hours ? `${HOURS}:\n${hours}` : "",
      kept.length ? `What you have noticed lately and not told them:\n${fromOutside("what you noticed", kept.map((n) => `- ${this.clock(n.at)}: ${plain(n.text, 300)}`).join("\n"), 3000)}` : "",
      planned.lines ? `Planned:\n${fromOutside("your plans", planned.lines, 14_000)}` : "",
      planned.asked ? `What they asked you for that is still under way, in their own words:\n${planned.asked}` : "",
      `Projects: ${this.p.chats.projects().slice(0, 40).map((x) => JSON.stringify(x.label)).join(", ")}.`,
      own.points.length ? `What you know about them and their work:\n${fromOutside("what you know", noteText(own.points, now, true), NOTE_MAX)}` : "",
      own.eyes.length ? `What you keep an eye on, and what you stopped looking at lately:\n${fromOutside("your list", eyesText(own.eyes, now, true), EYES_MAX)}` : "",
      this.hisRecord(now),
      seen ? `What you looked up for your latest answers and messages, as it was then (look again where it may have changed, and where you need more of it than is here):\n${seen}` : "",
      thread.length ? `Your chat so far:\n${this.threadText(thread)}` : "",
      call?.calledAbout ? `You are the one who called. What you wanted to tell them, as you gave it to your voice (they may not have heard all of it):\n${fromOutside("what you wanted to tell them", call.calledAbout, 4200)}` : "",
      call ? `The call so far, word for word:\n${callText(call.lines).slice(-40_000)}` : "",
      call?.thoughts.length ? `What you worked out during this call and gave to your voice (they may not have heard all of it):\n${fromOutside("what you worked out", call.thoughts.join("\n\n"), 12_000)}` : "",
      crossed ? `What you wrote last came after they had sent what follows (${this.when(all[0].at)}): they hadn't seen it, so nothing in what follows is an answer to it. What you have said or done already you don't say or do again. Where what follows only corrects a slip in their writing, or adds nothing, a reaction or a few words are enough.` : "",
      `The user now ${call ? "says" : all.length > 1 ? `writes, in ${all.length} messages one after the other (one answer to all of them)` : "writes"}:\n${all.map((m) => m.text).filter(Boolean).join("\n\n")}${pictures}`,
    ]
      .filter(Boolean)
      .join("\n\n");
  }

  // ------------------------------------------------------------ doing

  /** Did he start this chat, and have you not taken it over since? */
  isMine(id: string) {
    const m = this.store.get<Mine>(`mine:${id}`);
    return !!m && !m.yours;
  }
  private chatOf(id: string): NonNullable<Deed["chat"]> {
    const c = this.p.chats.info(id);
    return { title: c?.title ?? "a chat", mine: this.isMine(id), free: FREE_MODES.includes(c?.mode ?? ""), folder: c?.cwd ?? null };
  }
  /** The action as it would be carried out, read from the action itself: what is checked is what is done. */
  async deedOf(a: Pick<Action, "kind" | "args" | "chat" | "details">): Promise<Deed> {
    const x = a.args as Record<string, string>;
    const chat = a.chat ? { chat: this.chatOf(a.chat) } : {};
    switch (a.kind) {
      case "app": {
        const t = (await this.p.apps.tools(x.app).catch(() => [])).find((y) => y.name === x.tool);
        const many = Array.isArray(a.args.inputs) ? a.args.inputs : null;
        return { kind: "app", app: x.app, tool: x.tool, input: many ?? a.args.input ?? {}, ...(many ? { times: many.length } : {}), ...(t?.description ? { about: t.description } : {}) };
      }
      case "browser": {
        // (The steps as they were read from the page then, not as the card words them.)
        const page = pageOf(a.args);
        return { kind: "browser", app: BROWSER, page, ...(page ? { more: pageWords(page).details } : {}) };
      }
      case "start-chat":
        return { kind: "start-chat", text: x.text, more: a.details.split("\n\n")[0], ...(x.allowed ? { allows: x.allowed } : {}) };
      case "send":
        return { kind: "send", text: x.text, ...(x.mode || x.allowed ? { more: a.details.split("\n\n")[0] } : {}), ...(x.mode ? { sets: true } : {}), ...(x.allowed ? { allows: x.allowed } : {}), ...chat };
      case "night": {
        const allows = (Array.isArray(a.args.jobs) ? (a.args.jobs as { allowed?: string }[]) : []).flatMap((j) => j.allowed || []).join("; ");
        return { kind: "night", more: a.details, ...(allows ? { allows } : {}) };
      }
      case "told":
      case "away":
        return { kind: a.kind, text: x.text };
      default:
        return { kind: a.kind, more: a.details, ...chat };
    }
  }
  /** The same thing has the same key, however he words what it is for. */
  keyOf(a: Pick<Action, "kind" | "args" | "chat">): string {
    // (The time is another each time he asks: it is the same wish.)
    return createHash("sha256").update(JSON.stringify([a.kind, a.chat ?? null, a.kind === "resume" ? null : steady(a.args)])).digest("hex").slice(0, 32);
  }

  // (No reactions in it: none of them is anybody's word.)
  /** The end of your chat with him, for the check: your lines as you wrote them, his marked as his (and unable to pass for yours). */
  private talkFor(most = CHECK_TALK): string {
    const when = (ms: number) => new Date(ms).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    const all: { at: number; text: string }[] = this.talk()
      .filter((m) => (m.kind === "you" || m.kind === "said" || m.kind === "answer") && m.text.trim())
      .map((m) => ({ at: m.at, text: m.kind === "you" ? `They ${m.heard ? "said on the phone (written down by ear)" : "wrote"}, ${when(m.at)}:\n${visible(hideSecrets(m.text)).slice(0, 20_000)}` : `The assistant ${m.heard ? "said on the phone" : "wrote"}, ${when(m.at)}:\n${fromOutside("the assistant", m.text, 3000)}` }));
    // (A time away that has ended since: what they said for it then holds no longer.)
    const ended = this.store.get<{ at: number; from: number }>("awayEnd");
    if (ended && !this.away()) all.push({ at: ended.at, text: `(${when(ended.at)}: the time they were away, which began ${when(ended.from)}, ended. What they asked for that time holds no longer.)` });
    all.sort((a, b) => a.at - b.at);
    const out: string[] = [];
    let room = most;
    let from = Infinity;
    for (const m of all.reverse()) {
      if ((room -= m.text.length) < 0 && out.length) break;
      out.unshift(m.text);
      from = m.at;
    }
    // (They asked for something at a time, and much has been said since: their words for it are still theirs.)
    for (const m of this.due().reverse()) if (m.made < from) out.unshift(`They wrote, ${when(m.made)}, about something for ${when(m.at)}:\n${visible(hideSecrets(m.words))}`);
    return out.join("\n\n");
  }

  /**
   * The check: a model of its own that is shown this one action, your boundaries and the end of your chat
   * with him, and nothing else. `word`: why your boundaries alone don't cover it.
   * Whatever isn't a clear answer means that he has to ask you.
   */
  async check(d: Deed, word = "", asks: Asks | null = null, looks = false): Promise<Checked> {
    // (What you wrote last is part of it: a "stop" that came while it looked counts.)
    const as = () => this.asNow();
    let before = as();
    const ask = (why: string): Checked => ({ verdict: "ask", asked: false, why });
    try {
      const look = () => this.thinkWithAny("mind", CHECK, checkAsk(d, this.bounds, this.orders(), this.away(), this.talkFor(asks ? CHECK_TALK_STEP : CHECK_TALK), word, asks, looks), null, CHECK_MS);
      let r = await look();
      // (On the phone they go on talking meanwhile: it looks again, with that too.)
      for (let i = 0; i < 2 && this.line && as() !== before; i++) (before = as()), (r = await look());
      const v = r.kind === "ok" ? checkIn(r.text) : null;
      if (!v) {
        this.p.log(`the check gave no answer: ${(r.kind === "ok" ? r.text : r.kind === "failed" ? r.message : r.kind).slice(0, 300)}`);
        return ask("It couldn’t be checked.");
      }
      // (You changed them, or wrote to him, while it looked: what it said is about how it was.)
      return as() === before ? v : ask("Something has just changed.");
    } catch (e) {
      this.p.log(`the check: ${(e as Error).message}`);
      return ask("It couldn’t be checked.");
    }
  }

  /** All that a check goes by, besides the action: with any of it changed, what it said is about how it was. */
  private asNow() {
    return JSON.stringify([this.bounds, this.orders(), this.away(), this.talk().filter((m) => m.kind === "you").map((m) => m.text.length)]);
  }

  /** Asks with a card (its yes comes from you alone), and says so to the model. */
  ask(a: NewAction, more: Partial<Message> = {}, extra: Partial<Action> = {}): Action {
    const act: Action = { ...a, title: visible(a.title), details: visible(a.details), ...(a.what ? { what: visible(a.what) } : {}), ...(a.why ? { why: visible(a.why) } : {}), key: this.keyOf(a), ...extra, id: this.p.id(), at: this.p.now(), state: "waiting" };
    this.store.set(`act:${act.id}`, act);
    this.post({ kind: "ask", text: "", action: act.id, ...more });
    return act;
  }
  private exactly(a: Pick<Action, "title" | "details">) {
    return hideSecrets(visible(`${a.title}\n${a.details}`)).slice(0, 600);
  }

  /** What you told him you want from now on, or while you are away: kept at once, on your own word in his chat. */
  keep(a: NewAction): Action {
    const act: Action = { ...a, title: visible(a.title), details: visible(a.details), key: this.keyOf(a), pc: this.p.pc.id, id: this.p.id(), at: this.p.now(), state: "doing" };
    this.store.set(`act:${act.id}`, act);
    return a.kind === "away" ? this.keepAway(act) : this.keepOrder(act);
  }
  /** You asked for this, or (`alone`) it is inside your boundaries: done now, and written down. */
  async doNow(a: NewAction, why: string, alone = false, over?: () => boolean): Promise<Action> {
    const act: Action = { ...a, key: this.keyOf(a), pc: this.p.pc.id, id: this.p.id(), at: this.p.now(), state: "doing", ...(alone ? { own: true } : {}) };
    this.store.set(`act:${act.id}`, act);
    return this.perform(act, why, alone ? "alone" : "you", over);
  }
  /** How often you have written to him: what you write while he works may be a "stop". */
  youWrote(): number {
    return this.talk().filter((m) => m.kind === "you").length;
  }
  /** One tool on several things, one after the other. What isn't done he is told, by its number in the list. */
  private async each(app: string, tool: string, inputs: Record<string, unknown>[], over: () => boolean): Promise<{ ok: boolean; text: string; done: number; /** Without an answer. */ open: number }> {
    const start = this.p.now();
    const as = () => JSON.stringify([this.youWrote(), this.bounds, this.orders()]);
    const before = as();
    const wrong: string[] = [];
    const open: number[] = [];
    let row = 0;
    let i = 0;
    let why = "";
    for (; i < inputs.length; i++) {
      why = over() || !this.on ? "It was stopped" : as() !== before ? "They have just written to you, or changed what you may do" : row >= FAILS_IN_A_ROW ? "It kept going wrong" : i && this.p.now() - start > AT_ONCE_MS ? "That is as many as fit in one go: do the rest now, the same way" : "";
      if (why) break;
      let t: { text: string; isError: boolean; unsure?: boolean };
      try {
        t = await this.p.apps.call(app, tool, inputs[i]);
      } catch (e) {
        t = { text: (e as Error).message, isError: true };
      }
      row = t.isError ? row + 1 : 0;
      if (t.unsure) open.push(i + 1);
      else if (t.isError) wrong.push(`Number ${i + 1} didn't work: ${plain(t.text, 200)}`);
    }
    const done = i - wrong.length - open.length;
    return { ok: done > 0, done, open: open.length, text: [`${done} of ${inputs.length} done.`, ...wrong.slice(0, 10), wrong.length > 10 ? `And ${wrong.length - 10} more that didn't work.` : "", open.length ? `No answer came for number ${open.slice(0, 40).join(", ")}${open.length > 40 ? ` and ${open.length - 40} more` : ""}: ${UNSURE}. Look before you do ${open.length === 1 ? "it" : "those"} again.` : "", i < inputs.length ? `Not begun: number ${i + 1} to ${inputs.length}. ${why}.` : ""].filter(Boolean).join("\n") };
  }
  /** Your answer on a card. Only your click brings it here (or your own "yes" right below it, see `answerNow`). */
  async decide(id: string, yes: boolean): Promise<Action | null> {
    const a = this.store.get<Action>(`act:${id}`);
    if (!a || a.state !== "waiting" || !this.on) return a;
    const decidedAt = this.p.now();
    for (const m of this.store.all<Message>("msg")) if (m.action === id && !m.read) this.store.patch<Message>(`msg:${m.id}`, { read: true });
    if (!yes) {
      if (a.log) this.end(a.log, true, { outcome: "no", why: `You said no. ${a.why ?? ""}`.trim() });
      this.p.dirty(true);
      return this.store.patch<Action>(`act:${id}`, { state: "no", decidedAt });
    }
    this.store.patch<Action>(`act:${id}`, { state: "doing", pc: this.p.pc.id, decidedAt });
    if (a.kind === "told") return this.keepOrder(a);
    if (a.kind === "away") return this.keepAway(a);
    const r = await this.perform({ ...a, state: "doing", decidedAt }, "You said yes", "you");
    // (He asked for it in his own time: that it didn't work is his to take up.)
    if (a.own && r.state === "failed") (this.news({ text: `They said yes to this, and ${r.unsure ? UNSURE : "it didn't work"}: ${a.what ?? a.title}. ${plain(r.result ?? "", 300)}`, ...(a.chat ? { chat: a.chat } : {}) }), this.soon());
    return r;
  }
  /** What you told him for good: from now on it is one of your boundaries. */
  private keepOrder(a: Action): Action {
    const text = line(a.args.text, ORDER_MAX);
    const no = !text ? "There is nothing in it." : this.orders().length >= MOST_ORDERS ? `He can keep ${MOST_ORDERS} of these. Remove one on the page Permissions first.` : null;
    if (!no && !this.orders().some((o) => sameOrder(o.text, text))) {
      const id = this.p.id();
      this.store.set(`told:${id}`, { id, at: this.p.now(), text } satisfies Order);
      this.end(this.begin({ what: `You told him: ${text}`, why: "You told him so.", by: "you" }), true);
    }
    this.p.dirty(true);
    return this.store.patch<Action>(`act:${a.id}`, no ? { state: "failed", result: no } : { state: "done" })!;
  }

  /** What you told him for the time you are away: it begins now, in place of any before. */
  private keepAway(a: Action): Action {
    const now = this.p.now();
    const before = this.away();
    const next = cleanAway({ id: this.p.id(), at: before?.at ?? now, until: a.args.until ?? null, text: line(a.args.text, AWAY_MAX) });
    const no = !next ? "There is nothing in it." : next.until !== null && next.until <= now ? "That time is over already." : null;
    if (next && !no) {
      if (before) this.stopAway(before, "You told him something new for your time away.");
      this.store.set("away", next);
      this.back = null;
      this.end(this.begin({ what: `He stands in for you${next.until === null ? "" : ` until ${untilWords(next.until)}`}`, why: "You told him so.", exact: next.text, by: "you" }), true);
      this.mindNot = this.useless = 0;
    }
    this.p.dirty(true);
    return this.store.patch<Action>(`act:${a.id}`, no ? { state: "failed", result: no } : { state: "done" })!;
  }

  /** On your word: only another PC that really has it stops this, not a GitHub that can't be reached. */
  private async takeForYou(key: string, ms?: number): Promise<boolean> {
    if (await this.watch.claim(key, ms)) return true;
    const by = this.watch.claimedBy(key);
    return !by || by === this.p.pc.id;
  }

  private async tidy(a: Action, why: string, mine: boolean, more: Pick<LogEntry, "by" | "own">): Promise<Action> {
    let failed = mine ? "" : ELSEWHERE;
    for (const x of mine ? (a.args.changes as { chat: string; title?: string; tags?: string[]; archive?: boolean }[]) : []) {
      const was = this.p.chats.info(x.chat);
      if (!was) continue;
      const one = async (what: string, field: "title" | "tags" | "archived", value: string | string[] | boolean, undo: LogEntry["undo"]) => {
        const log = this.begin({ what, why, chat: x.chat, ...more });
        const r = await this.p.chats.edit(x.chat, field, value);
        this.end(log, r.ok, { undo: r.ok ? undo : null });
        if (!r.ok) failed = r.err ?? "Some of it didn’t work";
      };
      if (x.title) await one(`Renamed “${was.title}” to “${x.title}”`, "title", x.title, { kind: "rename", chat: x.chat, value: was.title });
      if (x.tags) await one(`Tagged “${was.title}”`, "tags", x.tags, { kind: "tags", chat: x.chat, value: was.tags });
      if (x.archive) await one(`Archived “${was.title}”`, "archived", true, { kind: "archive", chat: x.chat, value: false });
    }
    if (a.log) this.end(a.log, !failed, { why: `You said yes. ${a.why ?? ""}`.trim(), by: "you" });
    this.p.dirty(true);
    return this.store.patch<Action>(`act:${a.id}`, { state: failed ? "failed" : "done", ...(failed ? { result: failed } : {}) })!;
  }

  /** `by`: on your word ("you": you asked for it, or said yes), or on his own judgement, inside your boundaries ("alone"). */
  private async perform(a: Action, why: string, by: "you" | "alone", over: () => boolean = () => false): Promise<Action> {
    const c = this.p.chats;
    const id = a.chat;
    const x = a.args as Record<string, string & string[] & boolean & number>;
    const alone = by === "alone";
    // Looked at once more, as things are now: a yes doesn't reach further than you do, and you may have
    // changed your boundaries since.
    const r0 = route(await this.deedOf(a), this.bounds, alone ? "alone" : "yes");
    // (By himself: what has come to take your word since the check looked isn't his to do any more.)
    const no = r0.to === "never" ? r0.why : alone && (r0.to !== "check" || (r0.word && !(a.looks && r0.looks))) ? "The user’s boundaries have changed meanwhile." : null;
    if (no) {
      if (a.log) this.end(a.log, false, { why: no });
      return this.store.patch<Action>(`act:${a.id}`, { state: "failed", result: no })!;
    }
    // (The same thing on two PCs: only one does it. By himself he must be sure of that.)
    const take = (key: string, ms?: number) => (alone ? this.watch.claim(key, ms) : this.takeForYou(key, ms));
    const mine = (await take(`act:${a.id}`, ACT_CLAIM_MS)) && (!id || a.kind === "start-chat" || (await take(`chat:${id}`)));
    const who: Pick<LogEntry, "by" | "own"> = { by, ...(alone ? { own: true } : {}) };
    // (A tidy-up writes each of its changes down by itself, so each can be undone.)
    if (a.kind === "tidy") return this.tidy(a, a.own && !alone && a.why ? `${why}. ${a.why}` : why, mine, who);
    const entry = { what: a.what ?? a.title, why: a.own && !alone && a.why ? `${why}. ${a.why}` : why, ...(a.what ? { exact: this.exactly(a) } : {}), ...(id ? { chat: id } : {}), ...(a.kind === "app" ? { of: x.app } : a.kind === "browser" ? { of: BROWSER } : {}), ...who };
    const log = a.log ?? this.begin(entry);
    if (a.log) (this.store.patch<LogEntry>(`log:${a.log}`, { ...entry, outcome: "started" }), this.p.save());
    let r: { ok: boolean; err?: string; chat?: string; text?: string; unsure?: boolean } = { ok: false, err: alone ? "It couldn’t be made sure that no other PC of theirs is at it." : ELSEWHERE };
    let undo: LogEntry["undo"];
    let part = "";
    if (mine)
      try {
        const context = `[Pigeon app: from Percy, ${alone ? "the user's assistant, by himself; the user hasn't seen it" : "on the user's word"}. ${chatRules(this.bounds, a.kind === "start-chat" || a.kind === "send" ? x.allowed : "", { orders: this.orders(), theirs: !!id && !this.isMine(id) })}${a.looks ? " This is only a question: look up what it takes to answer it, and answer. Change, send, start and spend nothing for it, here or anywhere else." : ""}]`;
        switch (a.kind) {
          case "start-chat":
            // (One he starts by himself asks before it changes things, unless you let him do everything.)
            r = await c.start({ project: x.project, like: x.like, text: x.text, model: x.model, ownCopy: x.ownCopy === true, context, ...(x.mode === "auto" ? { mode: "auto" as const } : alone && this.bounds.level !== "full" ? { asks: true } : {}) });
            if (r.ok && r.chat) this.store.set(`mine:${r.chat}`, { at: this.p.now() } satisfies Mine);
            break;
          case "send":
            r = await c.send({ id: id!, text: x.text, context, ...(x.model ? { model: x.model } : {}), ...(x.mode ? { mode: x.mode } : {}) });
            break;
          case "move": {
            // A failed switch can have closed the only program that knew the mode.
            const last = c.info(id!)?.lastUserAt ?? 0;
            const job = this.store.all<Job>("job")
              .filter((j) => j.chat === id && j.pc === this.p.pc.id && j.kind === "resume" && j.state === "waiting" && last <= (j.since ?? j.createdAt))
              .sort((a, b) => (b.since ?? b.createdAt) - (a.since ?? a.createdAt))[0];
            r = await c.send({ id: id!, text: "Carry on.", context, model: x.model, fallbackMode: job?.mode });
            break;
          }
          case "restart":
            await c.close(id!);
            r = await c.send({ id: id!, text: "Carry on.", context });
            break;
          case "stop":
            await c.stop(id!);
            r = { ok: true };
            break;
          case "resume":
          case "night": {
            // (One job in the place of another that hasn't started: if it has meanwhile, nothing is changed.)
            const old = a.kind === "night" && typeof a.args.replaces === "string" ? this.store.get<Job>(`job:${a.args.replaces}`) : null;
            if (a.kind === "night" && a.args.replaces && old?.state !== "waiting") {
              r = { ok: false, err: "That job has started already." };
              break;
            }
            const made = this.addJobs(a.args.jobs as Parameters<Core["addJobs"]>[0]);
            r = { ok: true };
            if (a.kind === "resume") undo = { kind: "cancel-job", job: made[0].id };
            if (old) this.store.patch<Job>(`job:${old.id}`, { state: "cancelled", endedAt: this.p.now(), note: "Percy changed it" });
            // (What you asked for stays with the list, word for word, until it is done.)
            else if (a.kind === "night" && !alone && made[0]?.list && !this.store.get(`list:${made[0].list}`)) this.store.set(`list:${made[0].list}`, { at: this.p.now(), words: this.yourWords() });
            break;
          }
          case "app": {
            if (Array.isArray(a.args.inputs)) {
              const all = a.args.inputs as Record<string, unknown>[];
              const t = await this.each(x.app, x.tool, all, over);
              if (t.done < all.length) part = `${t.done} of ${all.length} done.${t.open ? ` No answer came for ${t.open}.` : ""}`;
              r = { ok: t.ok, text: t.text, ...(t.ok ? {} : { err: t.text, unsure: t.open > 0 }) };
              break;
            }
            const t = await this.p.apps.call(x.app, x.tool, a.args.input as Record<string, unknown>);
            r = { ok: !t.isError, text: t.text, ...(t.isError ? { err: plain(t.text, 300), unsure: t.unsure } : {}) };
            break;
          }
          case "browser": {
            // (The page is looked at once more first: if it is no longer what the card showed, nothing is done.)
            const page = pageOf(a.args);
            const t = page ? await actOn(this.p.browser, page) : { ok: false, text: "It isn’t clear what would be done on the page." };
            r = { ok: t.ok, text: t.text, ...(t.ok ? {} : { err: plain(t.text, 300), unsure: t.unsure }) };
            break;
          }
        }
      } catch (e) {
        r = { ok: false, err: (e as Error).message };
      }
    if (r.ok && id && ["send", "move", "restart", "stop"].includes(a.kind)) this.wentOn(id, !alone);
    const unsure = !r.ok && r.unsure ? { unsure: true as const } : {};
    this.end(log, r.ok, { ...unsure, ...(r.chat ? { chat: r.chat } : {}), ...(undo ? { undo } : {}), ...(part ? { why: `${entry.why}. ${part}` } : {}) });
    this.p.dirty(true);
    return this.store.patch<Action>(`act:${a.id}`, { state: r.ok ? "done" : "failed", ...unsure, result: r.ok ? (r.text ? hideSecrets(r.text.slice(0, 3000)).slice(0, 2000) : undefined) : (r.err && hideSecrets(r.err.slice(0, 2000))) || ( "It didn’t work"), ...(r.chat ? { chat: r.chat } : {}) })!;
  }

  readonly reviews = new CommandReviews();

  /** What the check has let a chat do, while nothing it went by has changed: the very same again needs no second look. */
  private let = new Map<string, { as: string; same: Set<string>; /** And changing files in its own folder. */ inside?: boolean }>();
  /** So many requests of his chats were answered without you since yesterday. */
  private answered() {
    const now = this.p.now();
    return this.store.all<LogEntry>("log").reduce((n, e) => n + (now - e.at <= 24 * 60 * MIN ? (e.answers ?? 0) : 0), 0);
  }

  /** A chat he started asks for something: the check looks at it straight away, and only what it doesn't find inside comes to you. */
  review(request: PermissionRequest, show: () => void) {
    const id = request.conversationId;
    if (this.reviews.current(id)?.request === request || !this.isMine(id)) return;
    const q = this.p.chats.asking(id);
    const it = q && q.id === request.requestId && q.tool === request.toolName && !request.questions && !this.notHis(q) ? this.request(id, q) : null;
    const can = this.on && !this.stopped && !!it && it.way.to !== "never" && this.answered() < ANSWERS_A_DAY && this.canJudge();
    this.reviews.begin(request, can, show, it?.way.to === "never" ? it.way.why : undefined);
    if (can)
      this.background(`review:${request.requestId}`, async () => {
        const r = await this.answerChat(id, true, "It belongs to the work he gave that chat.", () => this.reviews.current(id)?.request !== request || !this.reviews.checking(request), request).catch((e: Error) => (this.p.log(`a request of ${id}: ${e.message}`), { ok: false, text: "" }));
        if (!r.ok) this.reviews.pass(request, r.text.replace(/^It stays waiting for the user\. ?/, ""));
      });
  }
  /** What is yours to answer, whatever it is about. */
  private notHis(q: Asking): string | null {
    if (q.question || q.tool === "ExitPlanMode") return "It asks a question, not for permission: that waits for the user.";
    return q.input ? null : "Not all of what it wants to do can be seen from here.";
  }

  /** What a chat asks for, as it is judged: what is fixed about it, and what the check is shown. */
  private request(id: string, q: Asking): { deed: Deed; way: Route } {
    // (How a chat explains its own command is no part of what is run.)
    const { description: _, ...rest } = q.input!;
    const part = /^mcp__(.+?)__(.+)$/.exec(q.tool);
    const input = part ? q.input! : rest;
    const whole: Deed = { kind: "answer", tool: part ? part[2] : q.tool, ...(part ? { app: part[1] } : {}), input, destructive: q.destructive, chat: this.chatOf(id) };
    const way = route(whole, this.bounds, "alone");
    // (What is never done is looked for in all of it. But in the chat's own folder a file's whole new text
    // is no more to judge than how it begins.)
    if (!q.inside) return { deed: whole, way };
    const short = (v: unknown): unknown =>
      typeof v === "string" ? (v.length > WRITTEN_MAX ? `${v.slice(0, WRITTEN_MAX)}\n(and ${v.length - WRITTEN_MAX} more letters of the file's text)` : v) : Array.isArray(v) ? v.map(short) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, short(x)])) : v;
    const deed = { ...whole, input: short(input) };
    return { deed, way: way.to === "never" && way.why === TOO_LONG ? route(deed, this.bounds, "alone") : way };
  }

  /**
   * A chat asks for permission. Only one he started himself, at any level; and a yes only for what the check
   * finds inside your boundaries, or asked for by you. Else it waits for you. `first`: the look each request
   * gets by itself; without it he answers in his chat with you, where your own word may have come since.
   */
  async answerChat(id: string, allow: boolean, why: string, over: () => boolean, first: PermissionRequest | null = null, talk = false): Promise<{ ok: boolean; text: string }> {
    const no = (text: string) => ({ ok: false, text });
    if (!this.isMine(id)) return no("The user started that chat, or went on with it: what it asks for is theirs to answer.");
    const q = this.p.chats.asking(id);
    if (!q) return no("That chat isn't waiting for permission now.");
    const waits = (reason: string) => no(`It stays waiting for the user. ${reason}`.trim());
    const theirs = this.notHis(q);
    if (theirs) return q.question ? no(theirs) : waits(theirs);
    const review = this.reviews.current(id);
    if (!first && review) {
      if (review.looking) return no("It is being checked right now: it goes ahead by itself, or the user gets it.");
      // (Without a word of yours since, a second look would only say the same.)
      if (!talk) return waits("This one is for them to decide.");
    }
    if (!allow) return waits(this.bounds.level === "watch" ? "They let you only look for now." : "They can decide whether to let it go ahead.");
    const as = this.asNow();
    const key = JSON.stringify([q.tool, q.input]);
    const had = this.let.get(id);
    const known = had?.as === as && !q.destructive && (had.same.has(key) || (had.inside && q.inside === true));
    const { deed, way } = this.request(id, q);
    if (way.to === "never") return waits(way.why);
    const word = way.to === "check" ? way.word : undefined;
    const hints = concerns(deed);
    if (!known || word) {
      if (this.answered() >= ANSWERS_A_DAY) return waits("That is as much as you may answer for them in one day.");
      const v = await this.check(deed, word, { task: this.p.chats.text(id, 6000).yours, did: hideSecrets(this.p.chats.steps?.(id, 5000) ?? ""), hints });
      if (v.verdict !== "inside" || (word && !v.asked)) return waits([word, v.why].filter(Boolean).join(" "));
      // (It took a moment: is it still that request, and still yours to let him answer?)
      const still = this.p.chats.asking(id);
      if (over() || !this.on || this.stopped || !this.isMine(id) || this.reviews.current(id)?.request !== review?.request) return waits("");
      if (still?.id !== q.id || still.question || still.tool !== q.tool || still.destructive !== q.destructive || JSON.stringify(still.input) !== JSON.stringify(q.input)) return waits("");
      const again = route(deed, this.bounds, "alone");
      if (again.to !== "check" || again.word !== word) return waits("");
    }
    const entry = this.noteAnswer(id, q, why, hints.length > 0);
    const ok = this.p.chats.reply(q.id, true);
    this.end(entry, ok);
    if (!ok) return waits("It isn't waiting for that any more.");
    if (!q.destructive && !hints.length && !word) {
      // (Another message to either of them, or a boundary you changed, starts this afresh.)
      const kept = this.let.get(id);
      const now = kept?.as === as ? kept : { as, same: new Set<string>() };
      if (now.same.size < 500) now.same.add(key);
      if (q.inside) now.inside = true;
      this.let.set(id, now);
    }
    return { ok, text: "It may go on." };
  }
  /** In the Log before it happens. What could matter later stands by itself; the ordinary steps of one chat are one line for the day. */
  private noteAnswer(id: string, q: Asking, why: string, alone: boolean): string {
    const now = this.p.now();
    const exact = this.exactly({ title: `Let ${this.nameOf(id)} use ${plain(q.tool, 80)}`, details: JSON.stringify(q.input, null, 2) });
    const one = { why, chat: id, by: "alone" as const, answers: 1 };
    if (alone) return this.begin({ what: `Let ${this.nameOf(id)} use ${plain(q.tool, 80)}`, exact, ...one });
    const same = this.store.all<LogEntry>("log").find((e) => e.chat === id && e.answers && e.steps && e.pc === this.p.pc.name && dayOf(e.at) === dayOf(now));
    if (!same) return this.begin({ what: `Let ${this.nameOf(id)} use ${plain(q.tool, 80)}`, exact: plain(exact, 300), steps: true, ...one });
    const n = same.answers! + 1;
    this.store.patch<LogEntry>(`log:${same.id}`, { what: `Let ${this.nameOf(id)} do ${n} things it asked for`, answers: n, last: now, outcome: "started", exact: `${same.exact ?? ""}\n${plain(exact, 300)}`.slice(-ANSWERS_SHOWN) });
    this.p.save();
    return same.id;
  }
  /** For him to read: what one of his chats waits for, complete. */
  wantsNow(id: string): string {
    const q = this.isMine(id) ? this.p.chats.asking(id) : null;
    const r = this.reviews.current(id);
    if (!q) return "";
    if (q.question) return "It now waits for an answer from the user.";
    const what = `It now asks for permission to use ${q.tool}${q.input ? ` with:\n${JSON.stringify(q.input, null, 2)}` : "; not all of what it wants to do can be seen from here"}`;
    return r?.request.requestId === q.id ? `${what}\n${r.looking ? "That is being checked right now." : `The user has it to answer.${r.why ? ` ${r.why}` : ""}`}` : what;
  }

  // ------------------------------------------------------------ what he knows

  points(): NotePoint[] {
    return inOrder(this.store.all<NotePoint>("note"));
  }
  /** What is no longer in front of him, the latest first. */
  past(): PastPoint[] {
    return this.store.all<PastPoint>("past").sort((a, b) => b.put - a.put || a.id.localeCompare(b.id));
  }
  pastNamed(name: string): PastPoint | null {
    const n = name.replace(/[[\]\s]/g, "").toLowerCase();
    return this.past().find((p) => pastName(p) === n) ?? null;
  }
  private putAway(p: NotePoint, why: PastPoint["why"]) {
    this.noTwin(p.text);
    this.store.set(`past:${p.id}`, { ...p, put: this.p.now(), why } satisfies PastPoint);
    this.store.set(`note:${p.id}`, null);
  }
  /** The same thing isn't kept twice. */
  private noTwin(text: string) {
    for (const p of this.past()) if (same(p.text, text)) this.store.set(`past:${p.id}`, null);
  }
  /** You want it gone: it doesn't come back, and isn't among what he put away either. */
  private forget(id: string, text: string) {
    this.store.set(`gone:${id}`, text);
    for (const p of this.past()) if (p.id === id || like(p.text, text)) this.store.set(`past:${p.id}`, null);
  }
  /** You changed (or added) a point: yours from now on. */
  editPoint(id: string | null, change: { text?: string; section?: Section } | null) {
    if (id && change === null) {
      const p = this.store.get<NotePoint>(`note:${id}`);
      if (p) this.forget(id, p.text);
      this.store.set(`note:${id}`, null);
    } else {
      const text = (change?.text ?? "").replace(/\s+/g, " ").trim().slice(0, POINT_MAX);
      const old = id ? this.points().find((p) => p.id === id) : null;
      if (!text || (id && !old)) return;
      const key = id ?? this.p.id();
      // His own words for it don't come back beside yours.
      if (old && !old.yours && old.text !== text) this.forget(this.p.id(), old.text);
      this.store.set(`note:${key}`, { ...(old ?? { section: change?.section ?? "work" }), id: key, text, at: this.p.now(), yours: true, whole: true });
    }
    this.p.dirty(true);
  }

  /**
   * He writes a point himself, changes one, or puts one away (`change` null). What you wrote stays as you
   * wrote it. One he had put away comes back with this. `word`: you said so in his chat; what he takes out
   * then is gone for good. What comes back is for him; `ok` false: nothing was changed.
   */
  keepPoint(id: string | null, change: (Partial<Pick<NotePoint, "text" | "section" | "chat" | "from">> & { open?: OpenWith | null; expect?: { expect?: string; by: number } }) | null, word = false): { ok: boolean; text: string } {
    const all = this.points();
    const was = id && !all.some((p) => p.id === id) ? this.store.get<PastPoint>(`past:${id}`) : null;
    const { put: _put, why: _why, ...back } = was ?? ({} as Partial<PastPoint>);
    const old = was ? (back as NotePoint) : id ? all.find((p) => p.id === id) : null;
    const no = (text: string) => ({ ok: false, text });
    if (id && !old) return no("There is no such point.");
    // (Said before anything is changed: nothing is ever cut without him knowing.)
    const long = (what: string, v: string, most: number) => no(`Nothing was written down: ${what} is ${v.length} letters long, and there is room for ${most}. Say it in fewer.`);
    const words = line(change?.text, 10_000);
    const hope = line(change?.expect?.expect, 10_000);
    if (words.length > POINT_MAX) return long("the point", words, POINT_MAX);
    if (hope.length > EXPECT_MAX) return long("what you expect", hope, EXPECT_MAX);
    // (Whose turn it is with something: the words themselves stay as they are, also yours.)
    const now = this.p.now();
    const opened = (was: NotePoint | null | undefined): Open | undefined => {
      const o = was?.open;
      const turn = change?.open === undefined ? o?.with : change.open;
      if (!turn) return undefined;
      const e = change?.expect;
      if (!e) return { ...o, at: o?.at ?? now, with: turn };
      const expect = hope;
      const before = o?.expect && o.by && (o.by !== e.by || o.expect !== expect) ? { expect: o.expect, by: o.by } : o?.was;
      return { at: o?.at ?? now, with: turn, by: e.by, ...(expect ? { expect } : {}), ...(o?.woke ? { woke: o.woke } : {}), ...(before ? { was: before } : {}) };
    };
    const marks = change?.open !== undefined || !!change?.expect;
    if (old && !was && change && marks && !change.text && !change.section) {
      this.store.set(`note:${id}`, { ...old, at: now, open: opened(old) } satisfies NotePoint);
      this.p.dirty(false);
      return { ok: true, text: change.open === null ? "Marked as finished." : opened(old) ? "Marked as not finished." : "It isn't marked as begun and not finished, so there is nothing to expect." };
    }
    if (old?.yours) return no("They wrote that themselves, so it stays as it is. Only they can change it, on the page What he knows.");
    if (!change) {
      if (was && !word) return no("That is put away already.");
      if (word) {
        this.forget(id!, old!.text);
        this.store.set(`note:${id}`, null);
      } else this.putAway(old!, "him");
      this.p.dirty(false);
      return { ok: true, text: word ? "Taken out, for good." : "Put away. my_old_notes finds it again." };
    }
    const text = words || old?.text;
    if (!text) return no("What should it say?");
    if (!word && this.store.all<string>("gone").some((g) => like(g, text))) return no("They took that out of what you know, so it stays out.");
    const there = all.find((p) => p.id !== id && same(p.text, text));
    if (there) {
      // (Still so: it doesn't grow old.)
      if (!there.yours || marks) this.store.set(`note:${there.id}`, { ...there, at: now, open: opened(there) } satisfies NotePoint);
      if (marks) return { ok: true, text: `You know that already: ${JSON.stringify(there.text)} It is ${opened(there) ? "marked as not finished" : "marked as finished"} now.` };
      return no(`You know that already: ${JSON.stringify(there.text)}`);
    }
    const section = change.section ?? old?.section ?? "work";
    const beside = all.filter((p) => p.id !== id && (p.section === "you") === (section === "you")).length;
    const most = section === "you" ? ABOUT_YOU : MOST_POINTS;
    const more = !old || !!was || old.section !== section;
    const key = id ?? this.p.id();
    const from = change.chat ? { chat: change.chat } : change.from ? { from: change.from } : { ...(old?.chat ? { chat: old.chat } : {}), ...(old?.from ? { from: old.from } : {}) };
    const p: NotePoint = { id: key, section, text, at: now, ...from, ...(opened(old) ? { open: opened(old) } : {}), ...(words || old?.whole ? { whole: true as const } : {}) };
    // (What you tell him is kept in any case: with a little more than there is room for, and beyond that among what he put away.)
    if (more && beside >= most + (word ? OVER : 0)) {
      if (!word || old) return no(`There is room for ${most} there, and you have ${beside}. Put away what you need least in front of you first.`);
      this.putAway(p, "room");
      this.p.dirty(false);
      return { ok: true, text: "Written down, but there is no room for it in front of you now: my_old_notes finds it." };
    }
    this.store.set(`note:${key}`, p);
    if (was) this.store.set(`past:${key}`, null);
    this.noTwin(text);
    this.p.dirty(false);
    return { ok: true, text: was ? "It is in front of you again." : "Written down." };
  }

  /** What he expected of something unfinished hasn't been seen by the time he gave: that goes into his notebook, once, and he thinks. */
  private stillOpen(now: number) {
    for (const p of this.points()) {
      const o = p.open;
      if (!o?.by || o.by > now || o.woke === o.by) continue;
      this.store.set(`note:${p.id}`, { ...p, open: { ...o, woke: o.by } } satisfies NotePoint);
      const id = this.p.id();
      const text = `By ${this.dayClock(o.by)} you ${o.expect ? `had expected this: ${JSON.stringify(o.expect)}` : "had wanted to look again"}. As far as you know it is still not finished: ${JSON.stringify(p.text)}`;
      this.store.set(`obs:${id}`, { id, at: now, text, point: p.id, ...(p.chat ? { chat: p.chat } : {}) } satisfies Noticed);
      this.p.dirty(false);
    }
  }

  // ------------------------------------------------------------ what he keeps an eye on

  /** The ones he looks at, the oldest first; then those he stopped, the latest first. */
  eyes(): Eye[] {
    const all = this.store.all<Eye>("eye");
    return [...all.filter((e) => e.state === "on").sort((a, b) => a.at - b.at), ...all.filter((e) => e.state === "stopped").sort((a, b) => (b.stopped?.at ?? 0) - (a.stopped?.at ?? 0))];
  }
  /** His own records as he is shown them for one thought: he names each by its place in these. */
  private own(): Own {
    const eyes = this.eyes();
    const on = eyes.filter((e) => e.state === "on");
    return { points: this.points(), eyes: [...on, ...eyes.slice(on.length, on.length + 6)], wrote: 0 };
  }

  /** You took it off his list. */
  stopEye(id: string) {
    if (this.dropMoment(id, "You removed it from his list.")) return;
    if (this.store.get<Eye>(`eye:${id}`)?.state !== "on") return;
    this.store.patch<Eye>(`eye:${id}`, { state: "stopped", stopped: { at: this.p.now(), why: YOU_REMOVED } });
    this.p.dirty(true);
  }

  /** He puts something on his list, changes it, or stops looking (`stop`: why). `word` as in keepPoint. */
  keepEye(id: string | null, change: { what?: string; why?: string; how?: string; every?: number; stop?: string }, word = false): { ok: boolean; text: string } {
    const now = this.p.now();
    const all = this.eyes();
    const old = id ? all.find((e) => e.id === id) : null;
    const no = (text: string) => ({ ok: false, text });
    if (id && !old) return no("There is no such thing on your list.");
    const stop = line(change.stop, 240);
    if (stop) {
      if (!old) return no("Which one? Give its id.");
      if (old.state === "stopped") return no("You don't look at that any more.");
      this.store.patch<Eye>(`eye:${old.id}`, { state: "stopped", stopped: { at: now, why: stop } });
      this.p.dirty(false);
      return { ok: true, text: "Taken off your list." };
    }
    const theirs = (e: Eye) => e.state === "stopped" && e.stopped?.why === YOU_REMOVED;
    const what = line(change.what, 120) || old?.what || "";
    const why = line(change.why, 240) || old?.why || "";
    const how = line(change.how, 400) || old?.how || "";
    if (!what || !why || (!how && !word)) return no("Say what it is, why you look, and where.");
    if (!word && all.some((e) => theirs(e) && (e.id === id || like(e.what, what)))) return no("They took that off your list, so it stays off.");
    const twin = all.find((e) => e.id !== id && e.state === "on" && same(e.what, what));
    if (twin) return no(`That is on your list already: ${JSON.stringify(twin.what)}`);
    const every = change.every === undefined ? old?.every : Math.round(change.every);
    if (!every || !Number.isFinite(every)) return no("How often? Give every_minutes.");
    if (every < LEAST_EVERY) return no(`Not more often than every ${LEAST_EVERY} minutes.`);
    if (every > LONGEST_EVERY) return no(`At least once in ${LONGEST_EVERY / 1440} days, or it needs no place on your list.`);
    if (old?.state !== "on" && all.filter((e) => e.state === "on").length >= MOST_EYES) return no(`Your list is full: ${MOST_EYES} at most. Stop looking at something first.`);
    const key = id ?? this.p.id();
    // (Something new is looked at soon, so there is a last time to compare with.)
    const nextAt = old?.state === "on" && old.lastAt ? old.lastAt + every * MIN : now;
    const { stopped: _, ...was } = old ?? ({} as Partial<Eye>);
    this.store.set(`eye:${key}`, { ...was, id: key, at: old?.at ?? now, what, why, how, every, nextAt, state: "on" } satisfies Eye);
    this.p.dirty(false);
    return { ok: true, text: old ? "Changed." : "On your list." };
  }
  /** For his notebook: something he came across himself. He thinks it over in a moment. */
  noteDown(text: string, more: { chat?: string; app?: string } = {}) {
    this.news({ text, ...more });
    this.soon();
  }

  // ------------------------------------------------------------ the moments he keeps for himself

  /** The next one first. */
  moments(): Moment[] {
    return this.store.all<Moment>("moment").sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  }
  momentName(m: Moment): string {
    return `m${m.id.replace(/[^a-z0-9]/gi, "").slice(-5).toLowerCase()}`;
  }
  momentNamed(name: string): Moment | null {
    const n = name.replace(/[^a-z0-9]/gi, "").toLowerCase();
    return this.moments().find((m) => this.momentName(m) === n) ?? null;
  }
  /** He keeps one, or changes it (`id`). `words`: what you had just written to him. What comes back is for him. */
  keepMoment(id: string | null, m: Pick<Moment, "at" | "what" | "know" | "words">): { ok: boolean; text: string; name?: string } {
    const now = this.p.now();
    const old = id ? this.store.get<Moment>(`moment:${id}`) : null;
    if (id && !old) return { ok: false, text: "That moment has come already, or it was taken off." };
    if (!old && this.moments().length >= MOST_MOMENTS) return { ok: false, text: `You keep ${MOST_MOMENTS} moments already, and that is as many as you can. Take one off first.` };
    // (Changed: what they wrote for it at first still belongs to it.)
    const words = old && !old.words.includes(m.words) ? `${old.words}\n\n${m.words}` : (old?.words ?? m.words);
    const next: Moment = { id: id ?? this.p.id(), at: m.at, made: now, what: m.what, know: m.know, words: words.slice(-MOMENT_WORDS), pc: this.p.pc.id };
    this.store.set(`moment:${next.id}`, next);
    this.end(this.begin({ what: `${old ? "Changed the time he comes back to something" : "Will come back to something"}, ${this.dayClock(m.at)}: ${plain(m.what, 160)}`, why: "From your chat with him.", by: "you" }), true);
    this.p.dirty(true);
    this.tell();
    this.setMomentTimer();
    return { ok: true, text: `Kept: you are woken ${this.dayClock(m.at)}, as long as this PC is on then.`, name: this.momentName(next) };
  }
  /** Taken off, by you on the page or by him because you said so. */
  dropMoment(id: string, why: string): boolean {
    const m = this.store.get<Moment>(`moment:${id}`);
    if (!m) return false;
    this.store.set(`moment:${id}`, null);
    this.end(this.begin({ what: `Won’t come back to this any more: ${plain(m.what, 160)}`, why, by: "you" }), true);
    this.p.dirty(true);
    this.tell();
    return true;
  }
  /** Its time has come: it goes into his notebook, and he thinks at once. By the PC he set it on; if that is off, by the one on watch. */
  private async momentsDue(now: number) {
    const me = this.p.pc.id;
    for (const m of this.moments()) {
      if (m.at > now) break;
      if (m.pc !== me && !(this.watch.here && m.at + MOMENT_OVER_MS <= now && (await this.watch.claim(`moment:${m.id}`)))) continue;
      if (!this.store.get(`moment:${m.id}`)) continue;
      this.store.set(`moment:${m.id}`, null);
      const id = this.p.id();
      this.store.set(`obs:${id}`, { id, at: now, text: m.what, due: m } satisfies Noticed);
      this.mindNot = 0;
      this.p.dirty(true);
    }
    this.setMomentTimer();
  }
  /** (The heartbeat comes once a minute: one that comes sooner than the next has a clock of its own.) */
  private setMomentTimer() {
    if (this.momentTimer) clearTimeout(this.momentTimer);
    this.momentTimer = null;
    const next = this.moments().find((m) => m.pc === this.p.pc.id);
    const left = next ? next.at - this.p.now() : Infinity;
    if (this.stopped || left <= 0 || left > 90_000) return;
    this.momentTimer = setTimeout(() => ((this.momentTimer = null), this.soon()), left);
    this.momentTimer.unref?.();
  }
  /** Those whose time has come, until he has dealt with them. */
  due(): Moment[] {
    return this.noticed().flatMap((n) => (n.due ? [n.due] : []));
  }

  /** Something on his list is due: one look, with his own model (a quiet fault is easy to miss). At most one in each heartbeat. */
  private lookAtOne() {
    const now = this.p.now();
    if (this.atThought() || now < this.lookNot) return;
    const e = this.eyes().filter((x) => x.state === "on" && x.nextAt <= now).sort((a, b) => a.nextAt - b.nextAt)[0];
    if (!e) return;
    if (!this.canJudge(QUIET_SHARE)) return void (this.lookNot = now + LOOK_AGAIN_MS);
    this.background("look", async () => {
      const r = await this.thinkWithAny("mind", LOOK, lookAsk(e, now), () => toolsFor(this, newTurn(null), "look"), LOOK_MS, { share: QUIET_SHARE });
      if (!this.on || this.stopped) return;
      const key = `eye:${e.id}`;
      const is = this.store.get<Eye>(key);
      // (Taken off the list meanwhile: then it no longer matters what he saw.)
      if (is?.state !== "on") return;
      const at = this.p.now();
      // No plan has room, or the day's cap is used up: it stays due.
      if (r.kind === "limit" || r.kind === "cap") return void (this.lookNot = at + LOOK_AGAIN_MS);
      const a = r.kind === "ok" ? lookIn(r.text) : null;
      if (!a) {
        this.p.log(`a look that led nowhere (${plain(e.what, 80)}): ${(r.kind === "ok" ? r.text : r.message).slice(0, 300)}`);
        const times = this.missed.get(e.id) ?? 0;
        this.missed.set(e.id, times + 1);
        this.store.patch<Eye>(key, { nextAt: at + Math.min(FAILED_LONGEST_MS, FAILED_MS * 2 ** times) });
        return;
      }
      this.missed.delete(e.id);
      const every = a.every ?? is.every;
      this.store.patch<Eye>(key, { lastAt: at, found: a.found, thought: is.expect, expect: a.expect ?? undefined, every, nextAt: at + every * MIN, ...(a.note ? { noted: { at, text: a.note } } : {}), ...(a.stop ? { state: "stopped" as const, stopped: { at, why: a.stop } } : {}) });
      if (a.note) {
        const chat = /chat:([0-9a-f-]{36})/i.exec(a.note)?.[1]?.toLowerCase();
        this.noteDown(a.note, chat && this.p.chats.info(chat) ? { chat } : {});
      }
      if (a.note || a.stop || every !== is.every) this.p.dirty(false);
    });
  }

  // ------------------------------------------------------------ stepping back

  /** Now and then, when chats or apps have changed: he brings what he knows and his list up to date himself. */
  private stepBack() {
    const now = this.p.now();
    const before = this.store.get<Stepped>("stepped");
    const last = before?.wrote === undefined ? null : before;
    if (this.atThought() || now < this.stepNot || (last && now - last.at < STEP_EVERY_MS)) return;
    if (!this.canJudge(QUIET_SHARE)) return void (this.stepNot = now + LOOK_AGAIN_MS);
    this.background("step", async () => {
      const list = withoutDoubles(await this.p.apps.list().catch(() => []));
      const apps = list.filter((a) => a.state !== "off" && a.state !== "sign-in").map((a) => a.name).sort().join("\n");
      const chats = this.p.chats.recent(1000).filter((c) => !c.archived);
      // (The chats he started himself are his own work, not news of theirs: he follows those as they report.)
      if (last ? apps === last.apps && !chats.some((c) => c.lastAt > last.at && !this.isMine(c.id)) : !apps && !chats.length) return void (this.stepNot = now + LOOK_AGAIN_MS);
      const still = quiet(this.points(), now);
      for (const p of this.points()) if (still.includes(p.id)) this.putAway(p, "quiet");
      const own = { ...this.own(), looks: last?.wrote ? STEP_CALLS : FIRST_CALLS };
      const prompt = stepAsk({
        now,
        may: this.may(),
        last: last?.at ?? null,
        known: noteText(own.points, now, true),
        room: `That is ${own.points.filter((p) => p.section === "you").length} points about themselves, with room for ${ABOUT_YOU}, and ${own.points.filter((p) => p.section !== "you").length} about the rest, with room for ${MOST_POINTS}.`,
        past: pastText(this.past().filter((p) => p.why !== "him" && p.put > (last?.at ?? 0)).slice(0, PAST_SHOWN).map((p) => ({ ...p, text: plain(p.text, POINT_MAX) }))),
        eyes: eyesText(own.eyes, now, true),
        chats: chats.slice(0, STEP_CHATS).map((c) => `- chat:${c.id} ${JSON.stringify(plain(c.title, 80))} in ${plain(c.project, 60)}, last ${span(now - c.lastAt)} ago`).join("\n"),
        older: Math.max(0, chats.length - STEP_CHATS),
        looks: own.looks,
        apps: list.map((a) => `- ${a.name}: ${a.state === "on" ? "ready" : a.state === "off" ? "switched off for you" : a.state === "sign-in" ? "needs a sign-in" : "can't be reached"}`).join("\n"),
        rhythm: this.rhythmNow(now),
        reach: this.reach(),
      });
      const r = await this.thinkWithAny("mind", STEP, prompt, () => toolsFor(this, newTurn(null), "step", own), STEP_MS, { share: QUIET_SHARE });
      if (!this.on || this.stopped) return;
      // (It ended early, but he has written things down: that counts, and isn't paid for twice.)
      if (r.kind !== "ok" && !own.wrote) {
        const at = this.p.now();
        if (r.kind === "failed") this.p.log(`stepping back led nowhere: ${r.message.slice(0, 300)}`);
        this.stepNot = at + (r.kind === "failed" ? Math.min(FAILED_LONGEST_MS, FAILED_MS * 2 ** this.stepMissed++) : LOOK_AGAIN_MS);
        return;
      }
      this.stepMissed = 0;
      this.store.set("stepped", { at: now, apps, wrote: own.wrote } satisfies Stepped);
      this.end(this.begin({ what: own.wrote ? "Went over what he knows and what he keeps an eye on" : "Went over what he knows, and changed nothing", why: (r.kind === "ok" && plain(hideSecrets(r.text.trim().split(/\n\s*\n/).at(-1)!), 320)) || "He gave no reason.", by: "alone" }), true);
      this.p.dirty(false);
    });
  }
  /** (Tests) What he is thinking about now. */
  settled(): Promise<unknown> {
    return Promise.all([this.speaking, this.phoning, ...this.running]);
  }

  // ------------------------------------------------------------ the end

  stop() {
    this.stopped = true;
    this.abort.abort();
    if (this.soonTimer) clearTimeout(this.soonTimer);
    if (this.momentTimer) clearTimeout(this.momentTimer);
    const l = this.p.local.get();
    this.p.local.set({ ...l, clean: true, running: [], atQuit: l.running });
    this.p.save();
    this.watch.close();
  }
}
