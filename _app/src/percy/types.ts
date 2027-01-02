// What Percy keeps, and what the window shows of it.

import type { AppOffer } from "../shared/connections.ts";
import type { SiteOffer } from "./browser.ts";
import type { Company } from "../shared/models.ts";
import { VOICES, type Call } from "./calls.ts";
import type { Reaction } from "./reactions.ts";
import type { PhoneState } from "./telegram.ts";
export type { Company };
export const COMPANIES: Company[] = ["Anthropic", "OpenAI", "Google"];
export const PLAN: Record<Company, string> = { Anthropic: "Claude", OpenAI: "ChatGPT", Google: "Google" };

export interface PercySettings {
  on: boolean;
  /** The model he is (null: yours if it is a strong one, otherwise the same company's strong one). Never a small one. */
  model: string | null;
  /** Tokens a day (0: no cap). */
  cap: number;
  /** The most messages he starts by himself in a day. When he writes is his own call. */
  most: number;
  /** Connected apps he may not use, as it was kept before the Boundaries page (see Bounds): still honoured. */
  appsOff: string[];
  /** Your word on a plan, over what the company says. */
  plans: Partial<Record<Company, "paid" | "free">>;
  /** How he sounds on the phone. */
  voice?: string;
  /** He may call you. When is his own call. */
  calls?: boolean;
  /** Your phone shows why while it rings, on the lock screen too. */
  callWhy?: boolean;
}
export const CAPS = [100_000, 300_000, 1_000_000, 3_000_000, 0];
export const PERCY_DEFAULTS: PercySettings = {
  on: false,
  model: null,
  cap: 1_000_000,
  most: 8,
  appsOff: [],
  plans: {},
  voice: VOICES[0],
  calls: true,
  callWhy: true,
};

const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const flag = (v: unknown, or: boolean) => (typeof v === "boolean" ? v : or);
/** `v` over `base`: only what is a setting, only of its kind. */
export function cleanPercySettings(v: unknown, base: PercySettings = PERCY_DEFAULTS): PercySettings {
  const o = obj(v);
  const plans = o.plans === undefined ? base.plans : Object.fromEntries(COMPANIES.flatMap((c) => (obj(o.plans)[c] === "paid" || obj(o.plans)[c] === "free" ? [[c, obj(o.plans)[c]]] : [])));
  return {
    on: flag(o.on, base.on),
    model: o.model === null || (typeof o.model === "string" && /^[A-Za-z0-9._:[\]-]{1,80}$/.test(o.model)) ? (o.model as string | null) : base.model,
    cap: typeof o.cap === "number" && Number.isSafeInteger(o.cap) && o.cap >= 0 ? o.cap : base.cap,
    most: typeof o.most === "number" && Number.isSafeInteger(o.most) && o.most >= 1 && o.most <= 50 ? o.most : base.most,
    appsOff: Array.isArray(o.appsOff) ? [...new Set(o.appsOff.filter((x): x is string => typeof x === "string" && x.length <= 100))].slice(0, 200) : base.appsOff,
    plans: plans as PercySettings["plans"],
    voice: VOICES.find((x) => x === o.voice) ?? base.voice,
    calls: flag(o.calls, base.calls ?? true),
    callWhy: flag(o.callWhy, base.callWhy ?? true),
  };
}

/** How far he may go by himself. Only your own clicks on the page Permissions change it. */
export type Level = "watch" | "small" | "acts" | "full";
export interface Bounds {
  level: Level;
  /** Apps with a limit of their own, by name. None: as the level says. */
  apps: Record<string, "look" | "never">;
}
/** Something you told him to do from now on: there only because you said so in his chat. */
export interface Order {
  id: string;
  at: number;
  text: string;
}

/** You are away, and he stands in for you: there only because you said so in his chat. */
export interface Away {
  id: string;
  /** Since when. */
  at: number;
  /** Until you say you are back (null), or until then. */
  until: number | null;
  /** What you want meanwhile, as he read it back to you. */
  text: string;
}

/** The ten things the heartbeat looks for, and the good news. */
export type FindingKind = "crashed" | "disconnected" | "quiet" | "repeating" | "waiting" | "limit" | "tests" | "files" | "sync" | "signed-out";

export interface Item {
  id: string;
  text: string;
  /** Where it came from: a chat here, or a connected app. */
  chat?: string;
  app?: string;
  tone: "needs" | "bad" | "good" | "info" | "next";
  /** You didn't find it useful. */
  down?: boolean;
}
/**
 * "said": what he wrote by himself. "status": a line of the app's, not his (he couldn't think).
 * "call": you were on the phone (its line, and what was said).
 * "news", "catchup" and "daily" were lists the app put together: no longer made, and not shown in his chat.
 */
export type MessageKind = "you" | "answer" | "said" | "status" | "ask" | "call" | "news" | "catchup" | "daily";
export const OLD_KINDS: MessageKind[] = ["news", "catchup", "daily"];
/** A picture you sent him. Only this is kept in his memory: the picture itself is a file on the PC you wrote on. */
export interface ImageRef {
  id: string;
  name: string;
  mediaType: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
}
/** How many pictures one message to him can carry. */
export const MOST_IMAGES = 4;
/** "1 image", "3 images": what stands for them where they can't be shown. */
export const imagesLabel = (n: number) => `${n} image${n === 1 ? "" : "s"}`;

export interface Message {
  id: string;
  at: number;
  kind: MessageKind;
  text: string;
  /** (Yours) The pictures you sent with it; it may be pictures only. */
  images?: ImageRef[];
  items?: Item[];
  /** Apps to connect, or to sign in to again: a card each. */
  offers?: AppOffer[];
  /** Websites to sign in to, in Pigeon's browser: a card each. */
  sites?: SiteOffer[];
  /** The action it asks about. */
  action?: string;
  read: boolean;
  readAt?: number;
  /** (What he wrote by himself) He wanted it to show on your screen. */
  ring?: boolean;
  /** Waits for a plan to have room again (your question, kept). */
  waits?: { until: number | null; checkAt?: number; pc?: string } | null;
  failed?: boolean;
  /** (An answer) He had read text from a chat, an app or a page for it. */
  outside?: boolean;
  /** (A card) From his own time: nobody had asked. It counts as a message he started. */
  own?: boolean;
  /** He wanted it on your phone as well: whether it got there. */
  phone?: "sent" | "failed";
  call?: Call;
}

export type ActionKind = "start-chat" | "send" | "stop" | "restart" | "resume" | "move" | "tidy" | "app" | "browser" | "night" | "told" | "away";
export interface Action {
  id: string;
  at: number;
  kind: ActionKind;
  /** "Send an email with Gmail": what it is, in the app's words. */
  title: string;
  /** What it does and why he wants it, in his. */
  what?: string;
  why?: string;
  /** Exactly what it will do, line by line. */
  details: string;
  args: Record<string, unknown>;
  state: "waiting" | "doing" | "done" | "failed" | "no";
  result?: string;
  /** (Failed) No answer came, or the app closed meanwhile: it may have been done all the same. */
  unsure?: true;
  /** The PC that does it. */
  pc?: string;
  /** The chat it is about, or the one it started. */
  chat?: string;
  /** From his own time. */
  own?: boolean;
  /** It only asks a chat to look something up, and is sent as no more than that. */
  looks?: true;
  /** The same thing has the same key: it isn't asked twice. */
  key?: string;
  /** When you answered, and its line in the Log. */
  decidedAt?: number;
  log?: string;
}

export interface LogEntry {
  id: string;
  at: number;
  pc: string;
  what: string;
  why: string;
  chat?: string;
  /** "alone": his own; "you": you asked for it or said yes. */
  by: "alone" | "you";
  /** "waiting": for your yes. "no": you said no. */
  outcome: "started" | "ok" | "failed" | "waiting" | "no";
  /** (Failed) No answer came, or the app closed meanwhile: it may have been done all the same. */
  unsure?: true;
  /** Exactly what was done, beside his own words for it. */
  exact?: string;
  /** He did it in his own time, or on his own judgement. */
  own?: boolean;
  /** So many things one of his chats asked for, let through by the check: one line for that chat and day. */
  answers?: number;
  /** When the last of those was. */
  last?: number;
  /** The app or the page it was done in. */
  of?: string;
  /** The ordinary ones of a chat, together. */
  steps?: boolean;
  /** How to take it back, while that is possible. */
  undo?: { kind: "rename" | "tags" | "archive" | "cancel-job"; chat?: string; job?: string; value?: unknown } | null;
  undone?: boolean;
  /** Something he noticed and didn't say: kept for a better moment, or let go. */
  quiet?: "held" | "left";
}

export interface Job {
  id: string;
  /** "resume": a chat goes on after a limit. "night": one of a list you gave him. */
  kind: "resume" | "night";
  title: string;
  chat?: string;
  /** The PC the chat is on. */
  pc: string;
  /** The model it had: it goes on with that one. */
  model: string;
  company: Company;
  mode: string;
  cwd: string;
  prompt?: string;
  /** (night) What it may do that is otherwise left to you, because you asked for it. */
  allowed?: string;
  /** (night) its place in the list, and the list. */
  list?: string;
  order: number;
  /** Not before (null: nobody knows when the plan resets). */
  at: number | null;
  /** When he looks again whether the plan has room. */
  checkAt: number;
  createdAt: number;
  /** Your last message in the chat: the newer, the more important. */
  lastUserAt?: number | null;
  /** When it stopped (or was planned): a message of yours after that means you went on yourself. */
  since?: number;
  pinned?: boolean;
  /** His place in the row, when several wait for the same plan. */
  rank?: number;
  /** The model picked in the chat when this was planned: if you pick another one since, that counts. */
  had?: string;
  /** It goes on with another plan (they don't all move at once). */
  moves?: boolean;
  state: "waiting" | "running" | "done" | "failed" | "cancelled";
  tries: number;
  note?: string;
  endedAt?: number;
  startedAt?: number;
}

export type Section = "work" | "matters" | "people" | "you";
/** `them`: how the same is called when it is told to him. */
export const SECTIONS: { key: Section; label: string; them: string }[] = [
  { key: "work", label: "Your work", them: "Their work" },
  { key: "matters", label: "What matters to you", them: "What matters to them" },
  { key: "people", label: "People", them: "People" },
  { key: "you", label: "You", them: "Themselves" },
];
/** Whose turn it is with something that isn't finished. `says`: to him; `label`: to you. */
export const OPEN_WITH = [
  { key: "them", says: "it waits for this person", label: "Waits for you" },
  { key: "you", says: "it is for you to do", label: "For Percy to do" },
  { key: "others", says: "it waits for someone or something else", label: "Waits for someone else" },
] as const;
export type OpenWith = (typeof OPEN_WITH)[number]["key"];
export interface NotePoint {
  id: string;
  section: Section;
  text: string;
  /** When it was last written or found to be so. */
  at: number;
  /** Where he learned it: a chat, or an app's name, "The web", "You said" or "He noticed". */
  chat?: string;
  from?: string;
  /** You wrote or changed it: he leaves it as it is. */
  yours?: boolean;
  /** Begun and not finished: since when he knows, and whose turn it is. */
  open?: Open;
  /** Written down whole. (Not there: from a version that cut it at 240 letters.) */
  whole?: true;
}
/** One that is no longer in front of him, but that he can find again and bring back. */
export interface PastPoint extends NotePoint {
  put: number;
  /** He put it away, nothing was written about it for weeks, or there was no room when it came. */
  why: "him" | "quiet" | "room";
}
/** `expect`: what he thinks will have happened by `by`. When that comes and it is still open, he is woken, once (`woke`: for which time). */
export interface Open {
  at: number;
  with: OpenWith;
  expect?: string;
  by?: number;
  woke?: number;
  /** What he had expected before that, and by when. */
  was?: { expect: string; by: number };
}
/** "Waits for you · Looks again 10 Jan" */
export const openLabel = (o: Open | undefined, now: number): (string | null | undefined)[] => (o ? [OPEN_WITH.find((w) => w.key === o.with)?.label, o.by && o.by > now ? `Looks again ${new Date(o.by).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : null] : []);

/** Something he looks at by himself, now and then. The words and the rhythm are his. */
export interface Eye {
  id: string;
  at: number;
  what: string;
  why: string;
  /** Where he looks. */
  how: string;
  /** Minutes. */
  every: number;
  nextAt: number;
  lastAt?: number;
  /** What he saw the last time, and what he had thought he would see. */
  found?: string;
  thought?: string;
  /** What he thinks he will see the next time. */
  expect?: string;
  /** What he last put in his notebook about it, and at which look. */
  noted?: { at: number; text: string };
  state: "on" | "stopped";
  stopped?: { at: number; why: string };
}

/** A moment he keeps for himself: when it comes he is woken, and does what you spoke of. */
export interface Moment {
  id: string;
  /** When, and when he set it. */
  at: number;
  made: number;
  /** What it is for, in a few words. */
  what: string;
  /** What he will need to know then. */
  know: string;
  /** What you had written to him when he set it, word for word. */
  words: string;
  /** The PC he set it on. */
  pc: string;
}

export interface PlanView {
  company: Company;
  signedIn: boolean | null;
  /** "Max", as the company says. */
  name: string | null;
  kind: "paid" | "free" | "unknown";
  corrected: boolean;
  /** Percent left, of its fullest limit (null: unknown). */
  left: number | null;
  meters: { label: string; percent: number; resetsAt: string | null }[];
  resetsAt: string | null;
  /** When that was read. */
  at: number | null;
}
export interface AppView {
  name: string;
  /** From your Claude account (its connectors), or an MCP server of yours. */
  from: "account" | "server";
  state: "on" | "off" | "sign-in" | "unavailable";
  /** Why it can't be reached. */
  why?: string;
}

export interface PercyState {
  settings: PercySettings;
  bounds: Bounds;
  orders: Order[];
  /** You are away, and he stands in for you. */
  away: Away | null;
  messages: Message[];
  /** What is on them, by message: yours on his, his on yours. (Not there: from a PC that doesn't know reactions.) */
  reactions?: Record<string, Reaction[]>;
  actions: Record<string, Action>;
  jobs: Job[];
  log: LogEntry[];
  note: NotePoint[];
  eyes: Eye[];
  /** The next one first. */
  moments?: Moment[];
  /** The chats named in any of these: their names now. */
  chats: Record<string, string>;
  used: { today: number; days: { day: string; tokens: number }[] };
  /** "Reading 3 chats": what he is doing for you now. */
  busy: string | null;
  watch: { here: boolean; pc: string | null };
  /** The chats open on the PC on watch, as far as this one knows. */
  watching: number;
  /** The chat he is getting going again now. */
  fixing: string | null;
  snoozedUntil: number | null;
  /** This workspace is shared with other people: nothing of Percy leaves this PC. */
  shared: boolean;
  /** The way to your phone, as this PC has it. */
  phone: PhoneState;
  /** He writes there too (false: the phone app has taken over). */
  telegram?: boolean;
  /** This PC stays awake for him while it is plugged in. */
  awake: boolean;
  /** You are on the phone with him, through this PC. */
  call?: { id: string; at: number; thinking: boolean } | null;
  /** The call that ended last. */
  callEnded?: string | null;
  /** This PC has a key for calls; how long you were on the phone this month. */
  calls?: { key: boolean; seconds: number };
  /** Your phone rings: he is calling you. */
  ringing?: { id: string; at: number } | null;
}
export type PercyBrief = { on: boolean; unread: number };

/** What the taskbar pigeon is told. */
export interface PercyFacts {
  letter: { id: string; count: number; at: number } | null;
  fixing: { chat: string; at: number } | null;
  /** The next chat he resumes, and when (null: he looks again later). */
  resume: { chat: string; at: number | null } | null;
}
