// Percy the assistant, as the app sees him: events in, his state out, and nothing that goes wrong
// in here may reach the app. His rules are in core.ts; this only gives him the app.

import { randomUUID } from "node:crypto";
import path from "node:path";
import type { ChatStatus, PermissionRequest, SyncStatus } from "../../shared/types";
import type { AppView, PercyBrief, PercyFacts, PercyState, PlanView } from "../../percy/types";
import { Store } from "../../percy/store";
import { Watch } from "../../percy/lease";
import { AlertWatcher } from "../alert";
import { WindowsFeed, type WindowsState } from "../pet/windows";
import { appsPort, type Hub } from "./apps";
import { Calls } from "./calls";
import { Ring, RING_MS, RING_WORDS, type RingWord } from "./ring";
import { Chats, type ChatDeps } from "./chats";
import { Core } from "./core";
import { engineBrain } from "./engines";
import type { BrowserPort, CorePorts, Picture, PlanPort } from "./ports";
import { startToolHost, type ToolHost } from "./server";
import { PercyFiles, type FilesDeps } from "./sync";
import { pcFiles } from "./pc-files";
import { pictureFiles } from "./pictures";

export interface ServiceDeps {
  version: string;
  files: Omit<FilesDeps, "log">;
  chats: ChatDeps;
  plans: PlanPort;
  hub: Hub;
  /** The built-in browser, with his own tab in it. */
  browser: BrowserPort;
  /** Their phone, by Telegram, as this PC has it. */
  phone: CorePorts["phone"];
  /** He writes by Telegram now; and their phone's app gets everything he writes. */
  telegram?: () => boolean;
  phoneApp?: () => boolean;
  /** Their phones, to ring: is there one that would, ring them all (to how many it went), and stop. */
  phones?: { can(): boolean; ring(r: { id: string; at: number; ms: number; why: string }): number; hush(id: string, taken: boolean): void };
  /** The key for calls, as this workspace keeps it; and where OpenAI is, in tests. */
  callKey?: () => string | null;
  openai?: string;
  battery: () => boolean;
  /** He is to keep this PC awake, or no longer. */
  awake: () => void;
  claudePath: () => string | null;
  /** A picture on this PC, made small enough to be shown to a model. */
  picture?: (file: string) => Picture | null;
  retrySync: () => Promise<boolean>;
  online: () => boolean;
  windowInUse: () => boolean;
  /** Seconds since you touched this PC. */
  idle: () => number;
  snooze: { get: () => number | null; set: (until: number | null) => void };
  notify: (title: string, body: string, message: string) => void;
  /** For the windows. */
  state: (s: PercyState) => void;
  brief: (b: PercyBrief) => void;
  /** For the taskbar pigeon (null: the assistant is off). */
  facts: (f: PercyFacts | null) => void;
  /** A chat now waits to be resumed, or no longer does. */
  resume: (id: string, at: number | null, label: string | null) => void;
  log: (text: string) => void;
  /** Tests: a clock, a brain, plans and apps of their own; and a file with what Windows would say. */
  test?: { ports?: (real: CorePorts) => CorePorts; now?: () => number; windows?: string | null };
}
const BEAT_MS = 60_000;
const FIRST_MS = 15_000;
const TELL_MS = 80;

export class PercyService {
  readonly core: Core;
  readonly calls: Calls;
  readonly ring: Ring;
  private files: PercyFiles;
  private chats: Chats;
  private host: Promise<ToolHost> | null = null;
  private every: NodeJS.Timeout;
  private first: NodeJS.Timeout;
  private windows: WindowsFeed;
  private windowsState: WindowsState | null = null;
  private sync: { phase: string; since: number } | null = null;
  private open = false;
  /** His chat is on your phone's screen. */
  private onPhone = false;
  private telling: NodeJS.Timeout | null = null;
  private saving: NodeJS.Timeout | null = null;
  private stopped = false;
  private lastBrief = "";
  private lastFacts = "";
  private waits = new Map<string, number>();
  private turnMs = new Map<string, number>();
  private finishes: AlertWatcher;

  constructor(private d: ServiceDeps) {
    const now = d.test?.now ?? Date.now;
    let store: Store | null = null;
    this.files = new PercyFiles({ ...d.files, log: d.log }, () => store!.file());
    store = new Store(this.files.own(), now);
    const others = this.files.others();
    if (others) store.see(others);
    this.chats = new Chats({
      ...d.chats,
      lastMode: (id) => this.files.local().modes?.[id],
      rememberMode: (id, mode) => {
        const local = this.files.local();
        const modes = { ...local.modes };
        if (modes[id] === mode) return;
        delete modes[id];
        modes[id] = mode;
        this.files.setLocal({ ...local, modes: Object.fromEntries(Object.entries(modes).slice(-400)) });
      },
    });
    let ports: CorePorts = {
      now,
      id: randomUUID,
      pc: this.files.pc,
      chats: this.chats,
      plans: d.plans,
      brain: engineBrain({ claudePath: d.claudePath, dir: () => path.join(d.files.dir, "percy", "empty"), host: () => (this.host ??= startToolHost(d.version)) }),
      pictures: pictureFiles(path.join(d.files.dir, "percy", "img"), d.log),
      apps: appsPort(d.hub, () => this.core.appsOff, path.join(d.files.dir, "percy", "app-tools.json")),
      files: pcFiles({ own: () => [d.files.dir, d.files.repo].filter((x): x is string => !!x), picture: d.picture ?? (() => null) }),
      browser: d.browser,
      phone: d.phone,
      telegram: () => d.telegram?.() ?? true,
      phoneApp: () => d.phoneApp?.() ?? false,
      calls: () => ({ key: this.hasKey(), now: this.calls?.now ?? null, ended: this.calls?.ended ?? null, can: d.phones?.can() ?? false, ringing: this.ring?.now ?? null }),
      ring: (m) => this.ring.start(m),
      battery: d.battery,
      sync: () => this.sync,
      retrySync: d.retrySync,
      online: d.online,
      windowInUse: d.windowInUse,
      percyOpen: () => this.onPhone || !!this.calls?.now || (this.open && d.windowInUse()),
      touchedAt: () => now() - d.idle() * 1000,
      quiet: () => ({ dnd: !!this.windowsState && (this.windowsState.dnd || this.windowsState.fullscreen), snoozedUntil: d.snooze.get() }),
      notify: d.notify,
      changed: () => this.tellSoon(),
      dirty: (soon) => this.files.dirty(soon),
      save: () => this.files.save(),
      local: { get: () => this.files.local(), set: (v) => this.files.setLocal(v) },
      shared: () => this.files.shared(),
      log: d.log,
    };
    if (d.test?.ports) ports = d.test.ports(ports);
    this.windows = new WindowsFeed((s) => (this.windowsState = s), d.log, d.test?.windows ?? null);
    this.core = new Core(ports, store, new Watch({ pc: this.files.pc.id, name: this.files.pc.name }, () => this.files.lease(), now));
    this.ring = new Ring({
      now,
      send: (r) => d.phones?.ring({ id: r.id, at: r.at, ms: RING_MS, why: this.core.settings.callWhy === false ? "" : r.why }) ?? 0,
      hush: (id, taken) => d.phones?.hush(id, taken),
      over: (r, how, rang) => this.core.notAnswered(r, how, rang),
      changed: () => (this.d.awake(), this.tellSoon()),
    });
    this.calls = new Calls({
      now,
      matter: () => this.ring.matter(),
      answered: () => this.ring.answered(),
      failed: () => this.ring.failed(),
      key: () => d.callKey?.() ?? null,
      voice: () => this.core.settings.voice ?? "willow",
      base: d.openai,
      think: (words, call) => this.core.heardYou(words, call),
      keep: (id, call) => this.core.keepCall(id, call),
      spent: (s) => this.core.spentOnPhone(s),
      unsaid: (text) => this.core.lateAnswer(text),
      untold: (m) => this.core.cutShort(m),
      changed: () => (this.d.awake(), this.tellSoon()),
      log: d.log,
    });
    this.finishes = new AlertWatcher((id, why) => {
      if (why === "finished") this.safe("finished", () => this.core.finished(id, this.turnMs.get(id) ?? 0));
    });
    this.files.catchUp();
    this.first = setTimeout(() => this.beat(), FIRST_MS);
    this.first.unref();
    this.every = setInterval(() => this.beat(), BEAT_MS);
    this.every.unref();
    this.tellSoon();
  }

  private safe<T>(what: string, f: () => T): T | null {
    try {
      return f();
    } catch (e) {
      this.d.log(`${what}: ${(e as Error).stack ?? e}`);
      return null;
    }
  }
  get on() {
    return !this.stopped && this.core.on;
  }

  /** Every minute, and after the PC wakes. */
  beat() {
    if (this.stopped) return;
    this.safe("beat", () => {
      this.look();
      if (this.core.on) void this.core.tick();
    });
  }
  /** Did another PC write something? */
  private look() {
    const others = this.files.others();
    if (others) this.core.store.see(others);
    this.files.scrub();
  }

  // ------------------------------------------------------------ from the app

  review(request: PermissionRequest, show: () => void) {
    this.safe("review", () => this.core.review(request, show));
  }
  /** You keep this chat from him. (Known whether he is on or not.) */
  hidden(id: string) {
    return this.core.isHidden(id);
  }
  hide(id: string, on: boolean) {
    this.core.hide(id, on);
    this.chats.stale();
  }
  status(st: ChatStatus) {
    this.safe("status", () => {
      if (!st.conversationId) return;
      const ms = this.chats.note(st);
      if (ms !== null) this.turnMs.set(st.conversationId, ms);
      this.core.worked(st.conversationId, st.state);
      this.finishes.note(st);
      if (st.state === "error" && st.error?.kind !== "limit" && this.on) this.core.soon();
    });
  }
  syncStatus(s: Pick<SyncStatus, "phase">) {
    this.safe("sync", () => {
      if (this.sync?.phase !== s.phase) this.sync = { phase: s.phase, since: this.core.ports.now() };
      this.look();
    });
  }
  listChanged() {
    this.chats.stale();
  }
  atLimit(id: string, model: string, mode: string, cwd: string): Promise<string | null> {
    return this.core.atLimit(id, model, mode, cwd).catch((e: Error) => (this.d.log(`at a limit: ${e.stack ?? e}`), null));
  }
  /** You wrote in a chat yourself. */
  sent(id: string) {
    if (this.on) this.safe("sent", () => this.core.sent(id));
  }
  /** The chats that wait to be resumed, for a window that opens later. */
  resumes() {
    return this.on ? this.jobs().map((j) => ({ conversationId: j.chat!, at: new Date(j.at!).toISOString(), label: j.label })) : [];
  }
  cancelResume(id: string) {
    for (const j of this.core.state().jobs) if (j.chat === id && j.kind === "resume" && j.state === "waiting") this.core.cancelJob(j.id);
  }
  private jobs() {
    return this.core.state().jobs.filter((j) => j.kind === "resume" && j.state === "waiting" && j.chat && j.at).map((j) => ({ chat: j.chat!, at: j.at!, label: null as string | null }));
  }

  // ------------------------------------------------------------ to the windows

  /** Something he shows changed elsewhere (the pigeon was snoozed, say). */
  refresh() {
    this.tellSoon();
  }
  /** The newest message about a chat that you haven't read: a click on the pigeon opens that. */
  messageAbout(chat: string): string | null {
    if (!this.on) return null;
    const s = this.core.state();
    return [...s.messages].reverse().find((m) => m.kind !== "you" && !m.read && (m.text.toLowerCase().includes(`chat:${chat.toLowerCase()}`) || (m.action && s.actions[m.action]?.chat === chat)))?.id ?? null;
  }
  private tellSoon() {
    if (this.stopped) return;
    this.telling ??= setTimeout(() => ((this.telling = null), this.safe("tell", () => this.tell())), TELL_MS);
    this.saving ??= setTimeout(() => ((this.saving = null), this.files.save()), 1000);
  }
  private tell() {
    const on = this.core.on;
    on ? this.windows.start() : this.windows.stop();
    const s = this.core.state();
    this.d.state(s);
    const brief = { on, unread: this.core.unreadCount() };
    if (JSON.stringify(brief) !== this.lastBrief) {
      this.lastBrief = JSON.stringify(brief);
      this.d.brief(brief);
    }
    const facts = this.core.facts();
    if (JSON.stringify(facts) !== this.lastFacts) {
      this.lastFacts = JSON.stringify(facts);
      this.d.facts(facts);
    }
    // The chat itself says it, too: "Carries on at 17:41", with Cancel.
    const next = new Map(on ? this.jobs().map((j) => [j.chat, j.at]) : []);
    for (const [id, at] of next) if (this.waits.get(id) !== at) this.d.resume(id, at, null);
    for (const id of this.waits.keys()) if (!next.has(id)) this.d.resume(id, null, null);
    this.waits = next;
  }

  state() {
    return this.core.state();
  }
  brief(): PercyBrief {
    return { on: this.core.on, unread: this.core.unreadCount() };
  }
  setOpen(on: boolean) {
    this.open = on;
    if (on && this.d.windowInUse()) this.core.markRead(null);
    // (A moment of his: not a minute later.)
    if (on && this.on) this.core.soon();
  }
  /** The same, on your phone: what he said is read. */
  setOnPhone(on: boolean) {
    this.onPhone = on;
    if (!on || !this.on) return;
    this.safe("phone", () => this.core.markRead(null));
    this.core.soon();
  }
  /** The window came back to the front with his chat open. */
  focused() {
    if (this.open && this.on) this.safe("focus", () => this.core.markRead(null));
  }
  setSettings(patch: unknown) {
    this.core.setSettings(patch);
    if (!this.core.on) this.calls.end();
    if (!this.core.on || this.core.settings.calls === false) this.ring.stop();
    this.d.awake();
    this.files.save();
    this.beat();
    return this.core.state();
  }
  snooze(until: number | null) {
    this.d.snooze.set(until);
    this.tellSoon();
  }
  plans(): Promise<PlanView[]> {
    return this.core.planViews();
  }
  appList(): Promise<AppView[]> {
    return this.core.ports.apps.list();
  }
  /** Each connected to once, so what can't be reached shows. */
  appCheck(): Promise<AppView[]> {
    const a = this.core.ports.apps;
    return a.check ? a.check() : a.list();
  }
  appAgain(name: string): Promise<AppView[]> {
    const a = this.core.ports.apps;
    return a.again ? a.again(name) : a.list();
  }
  /** This PC stays awake for him while it is plugged in (only while he is switched on), and for a call in any case. */
  awake(): boolean {
    return this.core.on && (this.core.awake || !!this.calls.now || !!this.ring.now);
  }
  setAwake(on: boolean) {
    this.core.setAwake(on);
    this.d.awake();
  }
  private keyKnown: { at: number; is: boolean } | null = null;
  /** Is there a key for calls? (Looked up now and then: his state is made often.) */
  private hasKey(): boolean {
    const now = Date.now();
    if (!this.keyKnown || now - this.keyKnown.at > 30_000) this.keyKnown = { at: now, is: this.safe("calls", () => !!this.d.callKey?.()) ?? false };
    return this.keyKnown.is;
  }
  keyChanged() {
    this.keyKnown = null;
    this.tellSoon();
  }
  async startCall(sdp: string) {
    return this.on ? this.calls.start(sdp) : { ok: false as const, why: "failed" as const, err: "Percy is switched off." };
  }
  /** What a phone of yours says of a ring. */
  rang(id: unknown, what: unknown) {
    if (typeof id === "string" && RING_WORDS.includes(what as string)) this.safe("ring", () => this.ring.heard(id, what as RingWord));
  }
  /** Where a phone of yours is, once you let it say so (place.ts). */
  placed(phone: string, place: unknown) {
    this.safe("place", () => this.core.placed(phone, place));
  }
  keepPlaces(phones: string[]) {
    this.safe("place", () => this.core.keepPlaces(phones));
  }
  /** Something about the way to your phone has changed: the windows hear of it. */
  phoneChanged() {
    this.tellSoon();
  }
  /** Why he can't use the browser now, whatever you let him (null: he can). For the page Permissions. */
  browserOff(): string | null {
    return this.core.ports.browser.off();
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.safe("stop", () => {
      clearInterval(this.every);
      clearTimeout(this.first);
      if (this.telling) clearTimeout(this.telling);
      if (this.saving) clearTimeout(this.saving);
      this.ring.stop();
      this.calls.stop();
      this.core.stop();
      this.core.ports.apps.stop?.();
      this.core.ports.browser.close();
      this.files.stop();
      this.windows.stop();
      void this.host?.then((h) => h.stop()).catch(() => {});
    });
  }
}
