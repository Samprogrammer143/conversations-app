// What Percy needs from the app. Tests give him fakes of all of it.

import type { Attachment, ModelChoice, PlanUsage } from "../../shared/types.ts";
import type { LiveChat, SyncFact } from "../../percy/checks.ts";
import type { AppOffer } from "../../shared/connections.ts";
import type { AppTool } from "../../percy/apps.ts";
import type { PageTarget } from "../../percy/browser.ts";
import type { PhoneState } from "../../percy/telegram.ts";
import type { AppView, Company, ImageRef, PercyFacts, PercyState } from "../../percy/types.ts";

export interface ChatInfo {
  id: string;
  title: string;
  project: string;
  cwd: string | null;
  model: string | null;
  mode: string;
  pinned: boolean;
  archived: boolean;
  tags: string[];
  lastAt: number;
  /** Your last message there. */
  lastUserAt: number | null;
  /** Its folder is on this PC, so it can go on here. */
  here: boolean;
  busy: boolean;
  /** How many steps it has (has anything changed?). */
  size: number;
}
export interface Done {
  ok: boolean;
  err?: string;
  chat?: string;
}
/** What a chat waits for: it may only do this once somebody says yes. */
export interface Asking {
  /** The request itself: another one, a moment later, is something else. */
  id: string;
  tool: string;
  /** Its complete input; null: not all of it can be seen here. */
  input: Record<string, unknown> | null;
  destructive: boolean;
  /** It only changes files in its own folder, and none that a program keeps its settings or keys in. */
  inside?: boolean;
  /** It asks something, instead of for permission. */
  question: boolean;
}
export interface ChatPort {
  live(): LiveChat[];
  looking(id: string): boolean;
  info(id: string): ChatInfo | null;
  recent(limit: number): ChatInfo[];
  search(text: string, limit: number): ChatInfo[];
  /** The messages in which all these words are, the best match first; `chat`: only there. `place`: for `read`. */
  find(words: string, limit: number, chat?: string): { chat: string; place: number; at: number | null; yours: boolean; text: string }[];
  /** A part of what was said there, with who said it and when: the latest, what came before a place, or what is around one. */
  read(id: string, at: { before?: number; around?: number }, max: number): { text: string; from: number; to: number; earlier: boolean; later: boolean };
  /** What was said there, the latest part; `yours`: only your own words. */
  text(id: string, max: number): { all: string; yours: string };
  /** What it did last, as its tools recorded it: each with how it ended. Nothing the chat says about it. */
  steps?(id: string, max: number): string;
  /** The apps and web addresses its tools really got into, the most used first: names only. */
  reach?(id: string): string[];
  projects(): { id: string; label: string }[];
  tags(): { id: string; name: string }[];
  models(): Promise<ModelChoice[]>;
  /** The model you normally use. */
  usualModel(): string;
  /** Goes on with a chat; `model`: on this one from now on. */
  send(a: { id: string; text: string; context: string; model?: string; mode?: string; fallbackMode?: string; cwd?: string }): Promise<Done>;
  /** What a stop at a limit cut off, in words for the model that goes on (""). */
  cutOff(id: string): string;
  start(a: { project?: string; like?: string; text: string; model: string; ownCopy: boolean; context: string; /** Never in a mode that does things without asking. */ asks?: boolean; /** It goes ahead by itself with what it judges safe; otherwise as you usually start chats. */ mode?: "auto" }): Promise<Done>;
  /** What this chat waits for now, and the answer to exactly that. False: it waited for it no more. */
  asking(id: string): Asking | null;
  reply(request: string, allow: boolean): boolean;
  /** Closes its program, so the next message starts it afresh. */
  close(id: string): Promise<void>;
  stop(id: string): Promise<void>;
  edit(id: string, field: "title" | "tags" | "archived", value: string | string[] | boolean): Promise<Done>;
  /** May it move to another plan at a limit? May it go on by itself after a reset? */
  mayMove(id: string): boolean;
  mayResume(id: string): boolean;
}
export interface PlanReading {
  company: Company;
  usage: PlanUsage | null;
  name: string | null;
  signedIn: boolean | null;
}
export interface PlanPort {
  read(fresh: boolean): Promise<PlanReading[]>;
  /** The sidebar may already have received a newer reading during Percy's cache interval. */
  cached?(company: Company): PlanUsage | null;
}
export interface AppPort {
  list(): Promise<AppView[]>;
  tools(app: string): Promise<AppTool[]>;
  /** `unsure`: no answer came, so it may have been done all the same. */
  call(app: string, tool: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean; unsure?: boolean }>;
  /** Every app with the tools it is known to have, without waiting for any: what isn't known, or is old, is asked for meanwhile. */
  known?(): { view: AppView; tools: AppTool[] }[];
  /** An app to connect, or to sign in to again, for a card under his answer (a sentence: nothing to offer, and why). */
  offer?(words: string): Promise<AppOffer | string>;
  /** Connects to each of them once, to see which can be reached (for the page that lists them). */
  check?(): Promise<AppView[]>;
  /** One of them, once more from the start. */
  again?(app: string): Promise<AppView[]>;
  /** The page to sign in on (null: it is signed in already). */
  signIn?(app: string): Promise<string | null>;
  stop?(): void;
}

/** A picture a tool gives back (a page as it shows). */
export interface Picture {
  data: string;
  mimeType: string;
}
/** The built-in browser, with a tab of his own that is opened when he first needs it. */
export interface BrowserPort {
  /** Why it can't be used now (switched off in the app's settings, no window), or null. */
  off(): string | null;
  /** One of the browser's own tools, in his tab. Whatever the browser would ask you for first is refused (all but opening a search of his own). */
  call(tool: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean; images: Picture[] }>;
  /** The page in his tab, and what these refs stand for now (null in the list: what has the keyboard; null back: gone). A sentence: it couldn't be looked at. */
  targets(refs: (string | null)[]): Promise<{ url: string; title: string; targets: (PageTarget | null)[]; asks?: string | null } | string>;
  /** Why the browser itself keeps something for you to do (it pays, buys or deletes), or null. */
  holds(at: { url: string; label: string; goes: string }): string | null;
  /** His tabs (his own, and those his clicks opened), first turning to one of them or closing one. A sentence: it can't be. */
  tabs(to?: { show?: number; close?: number }): { id: number; title: string; url: string; current: boolean }[] | string;
  /** Closes them all. */
  close(): void;
}

/** Files on this PC, only to look at; never those that hold passwords or keys. */
export interface FilePort {
  open(path: string, from: number, max: number): { text: string; length: number } | { picture: Picture } | { err: string };
  /** What is in a folder, the newest first. */
  list(path: string): { entries: { name: string; folder: boolean; size: number; at: number }[]; more: number } | { err: string };
}

export interface ToolSpec {
  name: string;
  description: string;
  /** Said of it where the apps' own tools are there, too. */
  withApps?: string;
  inputSchema: Record<string, unknown>;
  readOnly: boolean;
}
export interface Tools {
  list: ToolSpec[];
  /** The connected apps' own tools, by names of their own (`call` takes those, too): for a model that can look them up. */
  apps?(): Promise<ToolSpec[]>;
  call(name: string, args: Record<string, unknown>): Promise<{ text: string; isError?: boolean; images?: Picture[] }>;
}
export interface Thought {
  text: string | null;
  tokens: number;
  /** It was given pictures of yours that its model can't be shown, and answered without them. */
  unseen?: boolean;
  error?: { kind: "limit" | "missing" | "cap" | "other"; message: string };
}
export interface Brain {
  think(a: { model: string; system: string; prompt: string; tools: Tools | null; signal: AbortSignal; /** It ends once it has used this much. */ most?: number; /** The pictures you sent with what you now write. */ images?: Attachment[]; /** When something they asked for was last got done (ms): it may go on for as long as that keeps happening. */ moved?: () => number }): Promise<Thought>;
}

/** About what a picture of yours costs him, where nothing says (it counts towards the day's cap before he is asked). */
export const PICTURE_TOKENS = 1500;
/** The pictures you sent him, as files on this PC (percy/img): never in his memory, which is written whole at every change. */
export interface PicturePort {
  /** False: it couldn't be written. */
  save(ref: ImageRef, data: string): boolean;
  /** Null: it isn't on this PC (it was sent on another one), or can't be read. */
  load(ref: ImageRef): Attachment | null;
  /** Removes every file but these. */
  keep(ids: Set<string>): void;
}

export interface CorePorts {
  now: () => number;
  id: () => string;
  pc: { id: string; name: string };
  chats: ChatPort;
  plans: PlanPort;
  brain: Brain;
  pictures: PicturePort;
  apps: AppPort;
  files?: FilePort;
  browser: BrowserPort;
  /** Their phone, if they gave him a way to it (Telegram); only his words go there, and nothing comes back. */
  phone: { state(): PhoneState; send(text: string): Promise<{ ok: boolean; err?: string }> };
  /** Does he write by Telegram now (off once their phone has the app, unless they want both)? */
  telegram?(): boolean;
  /** Their phone's app shows them everything he writes, open or not. */
  phoneApp?(): boolean;
  /** The phone: a key for it here, and the call that is on. */
  calls?(): { key: boolean; now: PercyState["call"]; ended?: PercyState["callEnded"]; /** A phone would ring now. */ can?: boolean; ringing?: PercyState["ringing"] };
  /** Rings their phone. False: there is none to ring. */
  ring?(m: { why: string; tell: string }): boolean;
  /** Whether this PC runs on its battery now. */
  battery(): boolean;
  sync(): SyncFact | null;
  retrySync(): Promise<boolean>;
  online(): boolean;
  /** You are looking at Pigeon; and at Percy's chat. */
  windowInUse(): boolean;
  percyOpen(): boolean;
  /** The last time you touched this PC. */
  touchedAt(): number;
  quiet(): { dnd: boolean; snoozedUntil: number | null };
  /** False: Windows wouldn't show it. */
  notify(title: string, body: string, message: string): void;
  changed(state: () => PercyState, facts: PercyFacts | null): void;
  /** Something to upload (soon: you wrote it). */
  dirty(soon: boolean): void;
  /** On the disk before this returns. */
  save(): void;
  local: { get(): Local; set(v: Local): void };
  shared(): boolean;
  log(text: string): void;
}
/** What only this PC needs to remember. */
export interface Local {
  /** Last mode of a chat he sent to here, when neither a pick nor a live program remains. */
  modes?: Record<string, string>;
  /** You were last here. */
  seenAt: number;
  /** The chats at work here, in case the app ends without a word. */
  running: string[];
  /** The chats a normal quit cut off. */
  atQuit?: string[];
  /** The app closed as it should. */
  clean: boolean;
  /** This PC is to stay awake for him while it is plugged in. */
  awake?: boolean;
  /** His heart last beat here (written now and then). */
  beatAt?: number;
}
