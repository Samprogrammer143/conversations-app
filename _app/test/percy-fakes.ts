// Percy's world, made up: a clock, chats, plans, apps and a model, all under the test's hand.

import zlib from "node:zlib";
import { companyOfId } from "../src/shared/models.ts";
import type { Attachment, ModelChoice, PlanUsage, TranscriptItem } from "../src/shared/types.ts";
import type { LiveChat, SyncFact } from "../src/percy/checks.ts";
import type { AppTool } from "../src/percy/apps.ts";
import type { AppOffer } from "../src/shared/connections.ts";
import type { PageTarget } from "../src/percy/browser.ts";
import { Watch, type Lease, type LeaseIo } from "../src/percy/lease.ts";
import { Store, type PcFile } from "../src/percy/store.ts";
import { LOOK, STEP } from "../src/percy/look.ts";
import { CHECK } from "../src/percy/check.ts";
import { WORD } from "../src/percy/word.ts";
import { MIND, type Noticed } from "../src/percy/mind.ts";
import type { AppView, Company, LogEntry, Message } from "../src/percy/types.ts";
import { Core } from "../src/main/percy/core.ts";
import type { Asking, ChatInfo, ChatPort, CorePorts, Local, Picture, Thought, Tools } from "../src/main/percy/ports.ts";

export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
/** Friday 25 December 2026, 14:00 here. */
export const START = new Date(2026, 11, 25, 14, 0, 0).getTime();

export const MODELS: ModelChoice[] = [
  { value: "opus", label: "Opus 5.6", hint: "", current: false, company: "Anthropic" },
  { value: "haiku", label: "Haiku 5.5", hint: "", current: false, company: "Anthropic" },
  { value: "gpt-6-sol", label: "GPT-6 Sol", hint: "", current: false, company: "OpenAI" },
  { value: "gpt-6-luna", label: "GPT-6 Luna", hint: "", current: false, company: "OpenAI" },
  { value: "gemini-carbon", label: "Gemini Carbon", hint: "", current: false, company: "Google" },
];

/** A made-up page: where it is, what it says, and what its refs stand for (a button unless it says otherwise). */
export interface FakePage {
  url: string;
  title: string;
  text: string;
  refs: Record<string, Partial<PageTarget> & { name: string; /** What a click on it does to the tab. */ click?: () => void; /** It opens this in a new tab. */ opens?: string; /** What the browser stopped when it was clicked. */ stops?: string }>;
  /** Its tab's number. */
  tab?: number;
  /** The ref that has the keyboard. */
  focus?: string | null;
  /** What it asked in a pop-up box the last time. */
  asks?: string;
}
/** A PNG of one colour all over, as base64. */
export function square(r: number, g: number, b: number, size = 64): string {
  const crc = (buf: Buffer) => {
    let c = ~0;
    for (const x of buf) {
      c ^= x;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 3, Buffer.from([r, g, b]))]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(Buffer.concat(Array.from({ length: size }, () => row)))), chunk("IEND", Buffer.alloc(0))]).toString("base64");
}

export const usage = (percent: number, resetsAt: number | null, now: number, plan: string | null = null): PlanUsage => ({ at: now, plan, meters: [{ key: "session", label: "Current session", percent, resetsAt: resetsAt ? new Date(resetsAt).toISOString() : null }] });

/** What all PCs share: the clock, the chats' world, the lease's ref, and each PC's file. */
export class World {
  now = START;
  online = true;
  lease: { rev: number; value: Lease } | null = null;
  files = new Map<string, PcFile>();
  sent: { pc: string; id: string; text: string; model?: string; context: string; mode?: string }[] = [];
  started: { pc: string; text: string; model: string; project?: string; like?: string; ownCopy: boolean; context: string; asks: boolean; mode?: string }[] = [];
  chats = new Map<string, ChatInfo>();
  words = new Map<string, { all: string; yours: string }>();
  /** What a chat's tools recorded. */
  did = new Map<string, string>();
  /** What a chat got into. */
  reach = new Map<string, string[]>();
  plans: Record<Company, { usage: PlanUsage | null; name: string | null; signedIn: boolean | null }> = {
    Anthropic: { usage: usage(20, START + HOUR, START), name: "max", signedIn: true },
    OpenAI: { usage: usage(20, START + HOUR, START), name: "plus", signedIn: true },
    Google: { usage: null, name: null, signedIn: false },
  };
  private n = 1000;
  id = () => uid(++this.n);

  chat(n: number, more: Partial<ChatInfo> = {}): string {
    const id = uid(n);
    this.chats.set(id, { id, title: `Chat ${n}`, project: "Site", cwd: "C:/site", model: "opus", mode: "default", pinned: false, archived: false, tags: [], lastAt: this.now, lastUserAt: this.now - 10 * MIN, here: true, busy: false, size: 10, ...more });
    return id;
  }
  io(): LeaseIo {
    return {
      read: async () => (this.online ? { ok: true, rev: this.lease ? String(this.lease.rev) : null, value: this.lease ? structuredClone(this.lease.value) : null } : { ok: false }),
      write: async (value, expect) => {
        if (!this.online) return { ok: false };
        if ((this.lease ? String(this.lease.rev) : null) !== expect) return { ok: false, taken: true };
        this.lease = { rev: (this.lease?.rev ?? 0) + 1, value: structuredClone(value) };
        return { ok: true, rev: String(this.lease.rev) };
      },
      last: (pc, until, at) => {
        const l = this.lease?.value;
        if (!this.online || l?.pc !== pc || l.until !== until) return;
        const { [pc]: _gone, ...pcs } = l.pcs ?? {};
        this.lease = { rev: this.lease!.rev + 1, value: { ...l, until: at, want: null, pcs } };
      },
    };
  }
}

export interface Asked {
  model: string;
  system: string;
  prompt: string;
  tools: Tools | null;
  /** The pictures that went with what you wrote. */
  images?: Attachment[];
}
/** The things he was shown, as he was given them. */
export const shown = (prompt: string) =>
  [...prompt.matchAll(/^- \[(n\d+)\] .+? ago(?:, chat:([0-9a-f-]{36}))?(?:, ([^:\n]+))?: (.*?)(?: \(You kept this .*\))?$/gm)].map(([, id, chat, app, text]) => ({ id, text, ...(chat ? { chat } : {}), ...(app ? { app } : {}) }));
/** A thought's answer: the same decision for everything he was shown, unless `more` says otherwise. */
export const decides = (prompt: string, d: "said" | "hold" | "drop", more: object = {}): Thought => ({ text: JSON.stringify({ say: null, ring: false, items: Object.fromEntries(shown(prompt).map((n) => [n.id, d])), why: "Because.", again: null, learned: null, ...more }), tokens: 100 });
/** Says everything he noticed, a paragraph each, and rings. */
export const echo = (prompt: string): Thought => {
  const list = shown(prompt);
  return decides(prompt, "said", list.length ? { say: list.map((n) => n.text).join("\n\n"), ring: true } : {});
};

/** A model that uses its tools: these calls, one after the other, then its answer. `got`: what each came back with. */
export const plays = (calls: [string, Record<string, unknown>][], answer: string | object = "Done.", got: { text: string; isError?: boolean }[] = []) => async (a: Asked): Promise<Thought> => {
  for (const [name, args] of calls) got.push(await a.tools!.call(name, args));
  return { text: typeof answer === "string" ? answer : JSON.stringify(answer), tokens: 100 };
};

export class Pc {
  /** Real chats to find things in, instead of a few words. */
  reads: Pick<ChatPort, "find" | "read"> | null = null;
  live = new Map<string, LiveChat>();
  notices: { title: string; body: string; message: string }[] = [];
  /** What a model was asked: decisions, answers and notes; and, apart from those, his thoughts on what to say. */
  thoughts: Asked[] = [];
  minds: Asked[] = [];
  /** The model you normally use. */
  usual = "opus";
  think: (a: Asked) => Promise<Thought> = async () => ({ text: "Fine.", tokens: 100 });
  mind: (a: Asked) => Promise<Thought> = async (a) => echo(a.prompt);
  /** His looks at what he keeps an eye on, and the times he stepped back. */
  looks: Asked[] = [];
  steps: Asked[] = [];
  look: (a: Asked) => Promise<Thought> = plays([], { found: "All is well.", note: null, every: null, stop: null });
  step: (a: Asked) => Promise<Thought> = plays([], "Nothing to change.");
  /** The check: what it was shown, and what it says ("ask" unless a test says otherwise). */
  checks: Asked[] = [];
  check: (a: Asked) => Promise<Thought> = async () => ({ text: '{"verdict": "ask", "why": "It is not clear."}', tokens: 50 });
  /** When he goes over what the two of you said, for the record of his word. */
  records: Asked[] = [];
  record: (a: Asked) => Promise<Thought> = async () => ({ text: '{"new": [], "settled": []}', tokens: 20 });
  /** What a chat waits for permission for, and what it was told. */
  asking = new Map<string, Asking>();
  replies: { request: string; allow: boolean }[] = [];
  /** Everything he ever noticed on this PC, dealt with or not. */
  saw: Noticed[] = [];
  apps: { view: AppView; tools: AppTool[] }[] = [];
  /** Apps that aren't connected, by name. */
  offers: Record<string, AppOffer | string> = {};
  appCalls: { app: string; tool: string; args: Record<string, unknown> }[] = [];
  /** What an app answers: always the same, or by app, tool and input. */
  appSays: string | ((app: string, tool: string, args: Record<string, unknown>) => string) = "";
  /** Where no answer comes from an app. */
  appSilent: (args: Record<string, unknown>) => boolean = () => false;
  local: Local;
  saved: PcFile;
  touched: number;
  dnd = false;
  snoozed: number | null = null;
  /** The way to their phone: set up or not, what went there, and why it wouldn't go (null: it goes). */
  phone = false;
  phoned: string[] = [];
  phoneFails: string | null = null;
  /** Calls: a key, a call that goes on, whether a phone would ring; and what it rang with. */
  line: { key: boolean; now: { id: string; at: number; thinking: boolean } | null; can: boolean; ringing: { id: string; at: number } | null } = { key: false, now: null, can: false, ringing: null };
  rung: { why: string; tell: string }[] = [];
  battery = false;
  inUse = false;
  open = false;
  sync: SyncFact | null = null;
  syncRetries = 0;
  syncWorks = false;
  closed: string[] = [];
  /** Chats that go on working: a sign of life every minute. */
  lively = new Set<string>();
  edits: { id: string; field: string; value: unknown }[] = [];
  sendOk = true;
  mayMove = true;
  mayResume = true;
  isShared = false;
  looking: string | null = null;
  appFails = false;
  /** The browser: the pages there are, by address; what his tab shows; and what was done there. */
  web: Record<string, FakePage> = {};
  /** The tabs behind the one he is in (a click in here can open another: "opens"). */
  behind: FakePage[] = [];
  page: FakePage | null = null;
  webOff: string | null = null;
  tabsMade = 0;
  webCalls: { tool: string; args: Record<string, unknown> }[] = [];
  /** What the browser itself would keep for you. */
  webHolds: (at: { url: string; label: string; goes: string }) => string | null = () => null;
  webClosed = 0;
  logs: string[] = [];
  /** The pictures you sent him that are on this PC's disk, by id (as base64); and whether its disk takes them. */
  pictures = new Map<string, string>();
  diskFull = false;
  core!: Core;
  beforeSend: (() => void) | null = null;

  constructor(
    readonly w: World,
    readonly name = "Home PC",
    readonly alone = false,
  ) {
    this.touched = w.now;
    this.local = { seenAt: w.now, running: [], clean: true };
    this.saved = { v: 1, pc: name.toLowerCase().replace(/ /g, "-"), name, entries: {} };
  }
  /** Starts the app on this PC (again): only what was on the disk is there. */
  start(on = true) {
    const w = this.w;
    const store = new Store(structuredClone(this.saved), () => w.now);
    store.see([...w.files.values()]);
    if (on && !store.get("settings")) {
      store.set("settings", { on: true });
      store.set("stepped", { at: w.now, apps: "", wrote: 1 });
    }
    const ports: CorePorts = {
      now: () => w.now,
      id: w.id,
      pc: { id: this.saved.pc, name: this.name },
      chats: {
        live: () => [...this.live.values()],
        looking: (id) => this.looking === id,
        info: (id) => (w.chats.has(id) ? { ...w.chats.get(id)!, busy: ["thinking", "writing", "running-tool", "starting"].includes(this.live.get(id)?.state ?? "") } : null),
        recent: (n) => [...w.chats.values()].sort((a, b) => b.lastAt - a.lastAt).slice(0, n),
        search: (t) => [...w.chats.values()].filter((c) => (w.words.get(c.id)?.all ?? "").toLowerCase().includes(t.toLowerCase())),
        find: (t, limit, chat) => this.reads ? this.reads.find(t, limit, chat) : [...w.chats.values()].filter((c) => (!chat || c.id === chat) && (w.words.get(c.id)?.all ?? "").toLowerCase().includes(t.toLowerCase())).slice(0, limit).map((c) => ({ chat: c.id, place: 1, at: null, yours: false, text: (w.words.get(c.id)?.all ?? "").slice(0, 300) })),
        read: (id, at, max) => this.reads ? this.reads.read(id, at, max) : ({ text: (w.words.get(id)?.all ?? "").slice(-max), from: 1, to: 1, earlier: false, later: false }),
        text: (id, max) => ({ all: (w.words.get(id)?.all ?? "").slice(-max), yours: (w.words.get(id)?.yours ?? "").slice(-max) }),
        reach: (id) => w.reach.get(id) ?? [],
        steps: (id, max) => (w.did.get(id) ?? "").slice(-max),
        projects: () => [{ id: "folder:site", label: "Site" }, { id: "folder:app", label: "App" }],
        tags: () => [{ id: "t1", name: "Bugs" }],
        models: async () => MODELS,
        usualModel: () => this.usual,
        cutOff: () => "",
        send: async (a) => {
          this.beforeSend?.();
          if (!this.sendOk) return { ok: false, err: "It didn't start" };
          w.sent.push({ pc: this.name, id: a.id, text: a.text, context: a.context, ...(a.model ? { model: a.model } : {}), ...(a.mode ? { mode: a.mode } : {}) });
          const c = w.chats.get(a.id)!;
          w.chats.set(a.id, { ...c, lastUserAt: w.now, lastAt: w.now, ...(a.model ? { model: a.model } : {}) });
          this.lively.add(a.id);
          this.put(a.id, { state: "thinking", error: null });
          return { ok: true };
        },
        start: async (a) => {
          if (!this.sendOk) return { ok: false, err: "It didn't start" };
          w.started.push({ pc: this.name, text: a.text, model: a.model, ownCopy: a.ownCopy, context: a.context, asks: a.asks === true, ...(a.project ? { project: a.project } : {}), ...(a.like ? { like: a.like } : {}), ...(a.mode ? { mode: a.mode } : {}) });
          const id = w.chat(500 + w.started.length, { title: a.text.slice(0, 30), model: a.model, lastUserAt: w.now });
          this.lively.add(id);
          this.put(id, { state: "thinking" });
          return { ok: true, chat: id };
        },
        close: async (id) => void this.closed.push(id),
        stop: async (id) => this.put(id, { state: "idle" }),
        edit: async (id, field, value) => {
          this.edits.push({ id, field, value });
          const c = w.chats.get(id)!;
          w.chats.set(id, { ...c, ...(field === "title" ? { title: value as string } : field === "tags" ? { tags: value as string[] } : { archived: value as boolean }) });
          return { ok: true };
        },
        asking: (id) => this.asking.get(id) ?? null,
        reply: (request, allow) => {
          const id = [...this.asking].find(([, q]) => q.id === request)?.[0];
          if (!id) return false;
          this.asking.delete(id);
          this.replies.push({ request, allow });
          this.put(id, { needs: null, state: "thinking" });
          return true;
        },
        mayMove: () => this.mayMove,
        mayResume: () => this.mayResume,
      },
      plans: { read: async () => (Object.keys(w.plans) as Company[]).map((company) => ({ company, ...w.plans[company] })) },
      brain: {
        think: async (a) => {
          const [list, play] = a.system === MIND ? [this.minds, this.mind] : a.system === CHECK ? [this.checks, this.check] : a.system === WORD ? [this.records, this.record] : a.system === LOOK ? [this.looks, this.look] : a.system === STEP ? [this.steps, this.step] : [this.thoughts, this.think];
          list.push(a);
          return play(a);
        },
      },
      pictures: {
        save: (ref, data) => !this.diskFull && !!this.pictures.set(ref.id, data),
        load: (ref) => (this.pictures.has(ref.id) ? { name: ref.name, mediaType: ref.mediaType, data: this.pictures.get(ref.id)! } : null),
        keep: (ids) => void [...this.pictures.keys()].forEach((id) => ids.has(id) || this.pictures.delete(id)),
      },
      apps: {
        list: async () => this.apps.map((a) => a.view),
        tools: async (n) => this.apps.find((a) => a.view.name === n)?.tools ?? [],
        offer: async (words) => this.offers[words.toLowerCase()] ?? `There is no app called ${words}.`,
        call: async (app, tool, args) => (this.appCalls.push({ app, tool, args }), this.appSilent(args)) ? { text: "It gave no answer in time.", isError: true, unsure: true } : ({ text: typeof this.appSays === "string" ? this.appSays : this.appSays(app, tool, args), isError: this.appFails }),
      },
      browser: {
        off: () => this.webOff,
        call: async (tool, args) => {
          this.webCalls.push({ tool, args });
          const say = (text: string, images: Picture[] = []) => ({ text, isError: false, images });
          const no = (text: string) => ({ text, isError: true, images: [] });
          if (tool === "navigate") {
            const url = String(args.url);
            this.page = this.web[url] ?? { url, title: "A page", text: `What ${url} says.`, refs: {} };
            return say(JSON.stringify({ title: this.page.title, url: this.page.url }));
          }
          const page = this.page;
          if (!page) return no("No page is open in this tab yet.");
          const lines = () => Object.entries(page.refs).map(([ref, t]) => `- ${t.role ?? "button"} "${t.name}" [${ref}]`).join("\n");
          if (tool === "get_page_text") return say(`Title: ${page.title}\nURL: ${page.url}\n---\n${page.text}`);
          if (tool === "read_page" || tool === "find") return say(`Page: ${page.title}\nURL: ${page.url}\n\n${lines()}`);
          if (tool === "form_input") return page.refs[String(args.ref)] ? say("Set.") : no(`No element found with reference: "${String(args.ref)}".`);
          if (tool !== "computer") return no(`No tool called ${tool}`);
          if (args.action === "screenshot") return say("Screenshot of tab 1.", [{ data: square(20, 60, 220), mimeType: "image/png" }]);
          if (args.action === "left_click") {
            const t = page.refs[String(args.ref)];
            if (!t) return no(`No element found with reference: "${String(args.ref)}".`);
            page.focus = String(args.ref);
            t.click?.();
            if (t.opens) {
              this.behind.push(page);
              this.page = this.web[t.opens] ?? { url: t.opens, title: "A page", text: `What ${t.opens} says.`, refs: {} };
            }
            return say(JSON.stringify({ url: this.page!.url, title: this.page!.title, ...(t.stops ? { stopped: t.stops } : {}) }));
          }
          return say("Done.");
        },
        targets: async (refs) => {
          const page = this.page;
          if (!page) return "No page is open in Percy’s tab yet.";
          const one = (ref: string | null | undefined): PageTarget | null => {
            const t = ref ? page.refs[ref] : null;
            if (!t) return null;
            const { click: _click, opens: _opens, stops: _stops, ...rest } = t;
            return { role: "button", secret: false, goes: "", form: "", frame: false, ...rest };
          };
          return { url: page.url, title: page.title, targets: refs.map((r) => one(r === null ? page.focus : r)), asks: page.asks ?? null };
        },
        tabs: (to = {}) => {
          // (A tab's number is its place in the order they were opened.)
          const all = [...this.behind, ...(this.page ? [this.page] : [])];
          const id = (p: FakePage) => (p.tab ??= ++this.tabsMade);
          all.forEach(id);
          const want = all.find((x) => x.tab === (to.show ?? to.close));
          if ((to.show ?? to.close) !== undefined && !want) return "That is none of your own tabs.";
          if (to.show !== undefined) (this.behind = all.filter((x) => x !== want)), (this.page = want!);
          return (to.show !== undefined ? [...this.behind, this.page!] : all).map((x) => ({ id: id(x), title: x.title, url: x.url, current: x === this.page })).sort((a, b) => a.id - b.id);
        },
        holds: (at) => this.webHolds(at),
        close: () => {
          this.webClosed++;
          this.behind = [];
          this.page = null;
        },
      },
      sync: () => this.sync,
      retrySync: async () => (this.syncRetries++, this.syncWorks),
      online: () => w.online,
      windowInUse: () => this.inUse,
      percyOpen: () => this.open,
      touchedAt: () => this.touched,
      quiet: () => ({ dnd: this.dnd, snoozedUntil: this.snoozed }),
      phone: {
        state: () => (this.phone ? { step: "on", to: { bot: "a_bot", name: "Them", at: START } } : { step: "none" }),
        send: async (text) => (this.phoneFails ? { ok: false, err: this.phoneFails } : (this.phoned.push(text), { ok: true })),
      },
      calls: () => ({ ...this.line }),
      ring: (m) => {
        if (!this.line.can) return false;
        this.rung.push(m);
        this.line.ringing = { id: w.id(), at: w.now };
        return true;
      },
      battery: () => this.battery,
      notify: (title, body, message) => void this.notices.push({ title, body, message }),
      changed: () => {},
      dirty: () => this.save(),
      save: () => this.save(),
      local: { get: () => structuredClone(this.local), set: (v) => void (this.local = structuredClone(v)) },
      shared: () => this.isShared,
      log: (t) => void this.logs.push(t),
    };
    const set = store.set.bind(store);
    store.set = (key, v) => {
      if (key.startsWith("obs:") && v && !this.saw.some((n) => n.id === (v as Noticed).id)) this.saw.push(v as Noticed);
      set(key, v);
    };
    this.core = new Core(ports, store, new Watch({ pc: this.saved.pc, name: this.name }, this.alone ? null : w.io(), () => w.now));
    // Ticks are the test's.
    this.core.soon = () => {};
    return this;
  }
  save() {
    if (!this.core) return;
    this.saved = structuredClone(this.core.store.file());
    this.w.files.set(this.saved.pc, structuredClone(this.saved));
  }
  put(id: string, more: Partial<LiveChat>) {
    const c = this.w.chats.get(id)!;
    const old = this.live.get(id);
    this.live.set(id, { id, title: c.title, company: companyOfId(c.model ?? ""), cwd: c.cwd ?? "", state: "idle", error: null, needs: null, doing: null, agents: 0, startedAt: this.w.now, items: [], ...old, changedAt: this.w.now, ...more });
  }
  /** Time goes by, a minute at a time, with you at the PC (or not). */
  async pass(ms: number, here = true) {
    for (let t = 0; t < ms; t += MIN) {
      this.w.now += Math.min(MIN, ms - t);
      if (here) this.touched = this.w.now;
      for (const c of this.live.values()) if (this.lively.has(c.id) && c.state === "thinking") c.changedAt = this.w.now;
      this.core.store.see([...this.w.files.values()]);
      await this.core.tick();
      await this.core.settled();
    }
  }
  get messages(): Message[] {
    return this.core.store.all<Message>("msg").sort((a, b) => a.at - b.at);
  }
  /** What he wrote by himself; the app's own lines; and what he noticed and hasn't dealt with. */
  get said(): Message[] {
    return this.messages.filter((m) => m.kind === "said");
  }
  get status(): Message[] {
    return this.messages.filter((m) => m.kind === "status");
  }
  get noticed(): Noticed[] {
    return this.core.store.all<Noticed>("obs").sort((a, b) => a.at - b.at);
  }
  get log(): LogEntry[] {
    return this.core.store.all<LogEntry>("log").sort((a, b) => a.at - b.at);
  }
  /** Something happened: the core is told as by any part of the app. */
  see(text: string, more: { chat?: string; app?: string; key?: string; quiet?: boolean } = {}) {
    (this.core as unknown as { news(n: object): void }).news({ text, ...more });
  }
}

let seq = 0;
export const user = (text: string): TranscriptItem => ({ kind: "user", seq: ++seq, uuid: `u${seq}`, ts: null, text, images: [], pc: null });
export const said = (markdown: string): TranscriptItem => ({ kind: "text", seq: ++seq, uuid: `t${seq}`, ts: null, markdown });
export const ran = (detail: string, isError = false, resultPreview = ""): TranscriptItem => ({ kind: "tools", seq: ++seq, uuid: `c${seq}`, ts: null, summary: "", icons: [], diffs: [], calls: [{ id: `c${seq}`, name: "Bash", kind: "command", label: detail, detail, isError, resultPreview }] });
export const edited = (path: string): TranscriptItem => ({ kind: "tools", seq: ++seq, uuid: `e${seq}`, ts: null, summary: "", icons: [], diffs: [], calls: [{ id: `e${seq}`, name: "Edit", kind: "edit", label: path, detail: null, isError: false, resultPreview: null }] });
export const limitError = { title: "Claude's usage limit is reached", body: "", kind: "limit" as const };
/** The check's answer. */
export const says = (verdict: "inside" | "ask" | "outside", why = "Because of the boundaries.", asked = false) => async (): Promise<Thought> => ({ text: JSON.stringify({ verdict, asked, why }), tokens: 50 });
/** The check finds that you asked for it yourself in his chat. */
export const youAsked = (why = "They asked for it themselves.") => says("inside", why, true);
