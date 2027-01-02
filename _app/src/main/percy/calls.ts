// A call with Percy, from this PC's side. Your phone and OpenAI carry the sound between them; this PC sets
// the call up, listens to what is said (a second connection to the same call), has Percy think about what is
// for him, and hands his answer to the voice. The key stays in here: no phone, window, log or Percy gets it.

import { randomUUID } from "node:crypto";
import { calling, hear, pieces, PICKED_UP, VOICE, VOICE_MODEL, type Call, type Said } from "../../percy/calls.ts";
import type { Matter } from "./ring.ts";

export interface Socket {
  send(text: string): void;
  close(): void;
  onopen: (() => void) | null;
  onmessage: ((text: string) => void) | null;
  onclose: (() => void) | null;
}
export interface CallsDeps {
  now: () => number;
  /** The key for calls, or null. */
  key: () => string | null;
  voice: () => string;
  /** Where OpenAI is (tests: a stand-in on this PC). */
  base?: string;
  socket?: (url: string, key: string) => Socket;
  /** He is the one who called: what about (null: you called). Then: the call is there, or it isn't. */
  matter?: () => Matter | null;
  answered?: () => void;
  failed?: () => void;
  /** What is said that is for him: what he makes of it. */
  think: (words: string, call: LiveCall) => Promise<string | null>;
  /** The call as his chat keeps it (null: it never came to one). */
  keep: (id: string, call: Call | null) => void;
  spent: (seconds: number) => void;
  /** His answer came too late to be said. */
  unsaid: (text: string) => void;
  /** He called, you picked up, and it was over before he had said a word of it. */
  untold?: (m: Matter) => void;
  /** It began, ended, or he started or stopped thinking. */
  changed: () => void;
  log: (text: string) => void;
}
export interface LiveCall {
  /** Its message in his chat. */
  id: string;
  startedAt: number;
  lines: Said[];
  /** What he worked out during it, as his voice was given it. */
  thoughts: string[];
  /** You hung up, or it ended: what he makes of it now is written instead. */
  gone: boolean;
  /** He called: what he wanted to tell you. */
  calledAbout?: string;
}
type Started = { ok: true; call: string; sdp: string } | { ok: false; why: "no-key" | "failed"; err: string };

/** Neither has said a word for this long: somebody forgot to hang up. */
const SILENT_MS = 5 * 60_000;
/** A call this long, with nothing for him to think about for a while: it is only the radio that talks. */
const LONG_MS = 60 * 60_000;
const NOTHING_MS = 10 * 60_000;
/** And none goes on for longer than this. */
const LONGEST_MS = 2 * 60 * 60_000;
const KEEP_MS = 10_000;
/** The last words can still be on their way when the voice asks him. */
const LATE_MS = 300;
const CLOSING_MS = 5_000;
const TRIES = [300, 700, 1500, 3000, 6000];

export const scrub = (s: string) => s.replace(/sk-[\w*.-]+/g, "(key)").slice(0, 300);
export const KEY_LOOKS = /^sk-[\w-]{16,400}$/;

function plainSocket(url: string, key: string): Socket {
  // (Node's own WebSocket takes headers; its types are the browser's.)
  const ws = new (WebSocket as unknown as new (url: string, o: object) => WebSocket)(url, { headers: { authorization: `Bearer ${key}` } });
  const s: Socket = { send: (t) => ws.readyState === ws.OPEN && ws.send(t), close: () => ws.close(), onopen: null, onmessage: null, onclose: null };
  ws.onopen = () => s.onopen?.();
  ws.onmessage = (e) => typeof e.data === "string" && s.onmessage?.(e.data);
  ws.onclose = () => s.onclose?.();
  ws.onerror = () => {};
  return s;
}

interface Going extends LiveCall {
  session: string;
  key: string;
  socket: Socket | null;
  open: boolean;
  /** Events already handled: a new connection repeats the last seconds. */
  had: Set<string>;
  fresh: string;
  about: Matter | null;
  thinking: number;
  heardAt: number;
  /** When you last said something that was for him to think about. */
  askedAt: number;
  seconds: number;
  /** The last answer the voice was given, and whether he has spoken since. */
  given: string | null;
  over: boolean;
  tries: number;
  closing: NodeJS.Timeout | null;
  timers: Set<NodeJS.Timeout>;
}

export class Calls {
  private call: Going | null = null;
  /** A call is being set up: a second one meanwhile takes its place. */
  private starting = 0;

  /** The call that was the last to end: one that was on only briefly may never have been told of. */
  ended: string | null = null;

  constructor(private d: CallsDeps) {}

  get now(): { id: string; at: number; thinking: boolean } | null {
    const c = this.call;
    return c && !c.closing ? { id: c.id, at: c.startedAt, thinking: c.thinking > 0 } : null;
  }

  private ask(path: string, key: string, body?: unknown) {
    return fetch(`${this.d.base ?? "https://api.openai.com"}${path}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${key}`, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20_000), redirect: "error" });
  }
  private async no(r: Response): Promise<string> {
    if (r.status === 401) return "OpenAI doesn’t accept the key any more.";
    const e = ((await r.json().catch(() => null)) as { error?: { message?: string; code?: string } } | null)?.error;
    if (r.status === 429 || /quota|billing/i.test(e?.code ?? "")) return "OpenAI says there is no credit left on the key, or too many calls at once.";
    return `OpenAI said no: ${scrub(e?.message ?? String(r.status))}`;
  }
  /** Is this a key that works? Null: yes. */
  async tryKey(key: string): Promise<string | null> {
    if (!KEY_LOOKS.test(key)) return "That doesn’t look like an OpenAI key. It starts with sk-.";
    try {
      const r = await this.ask(`/v1/models/${VOICE_MODEL}`, key);
      return r.ok ? null : r.status === 401 ? "OpenAI doesn’t accept this key." : r.status === 403 || r.status === 404 ? "This key may not use OpenAI’s voice." : await this.no(r);
    } catch {
      return "OpenAI couldn’t be reached.";
    }
  }

  /** Your phone wants to call: `sdp` is its side of the connection, and OpenAI's comes back. */
  async start(sdp: string): Promise<Started> {
    const about = this.d.matter?.() ?? null;
    const r = await this.set(sdp, about);
    if (about) r.ok ? this.d.answered?.() : this.d.failed?.();
    return r;
  }
  private async set(sdp: string, about: Matter | null): Promise<Started> {
    const key = this.d.key();
    if (!key) return { ok: false, why: "no-key", err: "There is no OpenAI key for calls yet." };
    if (!sdp.startsWith("v=0") || sdp.length > 100_000) return { ok: false, why: "failed", err: "The phone sent nothing to call with." };
    const mine = ++this.starting;
    if (this.call) this.hang(this.call);
    try {
      const r = await this.ask("/v1/live/sessions", key, {
        session: {
          model: VOICE_MODEL,
          instructions: VOICE,
          input: [{ type: "message", role: "developer", content: [{ type: "input_text", text: about ? calling(about.tell) : PICKED_UP }] }],
          audio: { output: { voice: this.d.voice() } },
          speech_eagerness: "medium",
          delegation: { type: "client" },
        },
        transport: { type: "webrtc", sdp },
      });
      if (!r.ok) return { ok: false, why: "failed", err: await this.no(r) };
      const a = (await r.json()) as { session?: { id?: string }; transport?: { sdp?: string } };
      const session = a.session?.id;
      if (!session || !/^[\w-]{1,200}$/.test(session) || !a.transport?.sdp) return { ok: false, why: "failed", err: "OpenAI answered without a connection." };
      const now = this.d.now();
      const c: Going = { id: randomUUID(), startedAt: now, lines: [], thoughts: [], gone: false, over: false, about, ...(about ? { calledAbout: about.tell } : {}), given: about?.tell ?? null, session, key, socket: null, open: false, had: new Set(), fresh: "", thinking: 0, heardAt: now, askedAt: now, seconds: 0, tries: 0, closing: null, timers: new Set() };
      if (mine !== this.starting) {
        // (Another call has begun meanwhile, or it was given up: this one is only closed.)
        c.over = c.gone = true;
        this.closeOnly(c);
        return { ok: false, why: "failed", err: "The call was given up." };
      }
      this.call = c;
      this.d.keep(c.id, this.kept(c));
      this.attach(c);
      const every = setInterval(() => this.look(c), KEEP_MS);
      every.unref();
      c.timers.add(every);
      this.d.changed();
      return { ok: true, call: c.id, sdp: a.transport.sdp };
    } catch (e) {
      return { ok: false, why: "failed", err: (e as Error).name === "TimeoutError" ? "OpenAI didn’t answer in time." : "OpenAI couldn’t be reached." };
    }
  }

  /** You hung up (`id`: that call, if it is still the one; none: whichever, also one that is only being set up). */
  end(id?: string) {
    if (id === undefined) this.starting++;
    if (this.call && (id === undefined || this.call.id === id)) this.hang(this.call);
  }
  private hang(c: Going) {
    if (c.closing || c.over) return;
    c.gone = true;
    this.ended = c.id;
    this.send(c, { type: "session.close" });
    // (OpenAI says when it has closed, and how long it was. If it doesn't, it is over all the same.)
    c.closing = setTimeout(() => this.finish(c), CLOSING_MS);
    c.closing.unref();
    this.d.changed();
  }
  /** Pigeon closes. */
  stop() {
    const c = this.call;
    if (!c) return;
    this.send(c, { type: "session.close" });
    this.finish(c);
  }

  private kept(c: Going): Call {
    return { startedAt: c.startedAt, seconds: Math.round(this.length(c)), ...(c.over ? {} : { on: true }), lines: c.lines.map((l) => ({ ...l })), ...(c.about ? { by: "percy" as const, why: c.about.why } : {}) };
  }
  private length(c: Going) {
    return c.seconds || (c.lines.length ? (this.d.now() - c.startedAt) / 1000 : 0);
  }
  private look(c: Going) {
    if (c.over) return;
    this.d.keep(c.id, this.kept(c));
    const now = this.d.now();
    const long = now - c.startedAt;
    const why = long > LONGEST_MS ? "it went on for two hours" : c.thinking ? null : now - c.heardAt > SILENT_MS ? "nobody has said anything for five minutes" : long > LONG_MS && now - c.askedAt > NOTHING_MS ? "over an hour, and nothing was asked of him for ten minutes" : null;
    if (!why) return;
    this.d.log(`a call was closed: ${why}`);
    this.end(c.id);
  }

  private url(c: Going) {
    return `${(this.d.base ?? "https://api.openai.com").replace(/^http/, "ws")}/v1/live/sessions/${c.session}/attach`;
  }
  private closeOnly(c: Going) {
    const s = (this.d.socket ?? plainSocket)(this.url(c), c.key);
    s.onopen = () => (s.send(JSON.stringify({ type: "session.close", event_id: randomUUID() })), setTimeout(() => s.close(), 1000).unref());
  }
  private attach(c: Going) {
    const s = (c.socket = (this.d.socket ?? plainSocket)(this.url(c), c.key));
    s.onopen = () => {
      c.open = true;
      c.tries = 0;
      if (c.closing) this.send(c, { type: "session.close" });
    };
    s.onmessage = (text) => {
      if (c.over || c.socket !== s) return;
      // (The sound itself is sent along too, and isn't needed.)
      if (/"type":\s*"session\.(input_audio\.append|output_audio\.delta)"/.test(text.slice(0, 400))) return;
      try {
        this.event(c, JSON.parse(text));
      } catch (e) {
        this.d.log(`a call: ${scrub((e as Error).message)}`);
      }
    };
    s.onclose = () => {
      if (c.over || c.socket !== s) return;
      c.open = false;
      const wait = TRIES[c.tries++];
      if (wait === undefined || c.closing) return this.finish(c);
      const t = setTimeout(() => (c.timers.delete(t), c.over || this.attach(c)), wait);
      t.unref();
      c.timers.add(t);
    };
  }
  private send(c: Going, e: Record<string, unknown>) {
    if (!c.open) return false;
    c.socket?.send(JSON.stringify({ event_id: randomUUID(), ...e }));
    return true;
  }

  private event(c: Going, e: { type?: string; event_id?: string; delta?: string; start_ms?: number; end_ms?: number; delegation?: { id?: string }; usage?: { seconds?: number }; error?: { message?: string; code?: string } }) {
    if (e.event_id) {
      if (c.had.has(e.event_id)) return;
      c.had.add(e.event_id);
    }
    if (e.type === "session.input_transcript.delta" || e.type === "session.output_transcript.delta") {
      if (typeof e.delta !== "string") return;
      const you = e.type === "session.input_transcript.delta";
      hear(c.lines, you ? "you" : "percy", e.delta, e.start_ms ?? this.d.now() - c.startedAt, e.end_ms ?? e.start_ms ?? this.d.now() - c.startedAt);
      if (you) c.fresh += e.delta;
      else c.given = null;
      c.heardAt = this.d.now();
    } else if (e.type === "session.delegation.created" && e.delegation?.id) void this.think(c, e.delegation.id);
    else if (e.type === "session.usage.updated") c.seconds = e.usage?.seconds ?? c.seconds;
    else if (e.type === "session.closed") {
      c.seconds = e.usage?.seconds ?? c.seconds;
      this.finish(c);
    } else if (e.type === "error") this.d.log(`a call: OpenAI said ${scrub(e.error?.message ?? e.error?.code ?? "something went wrong")}`);
  }

  private async think(c: Going, delegation: string) {
    c.thinking++;
    this.d.changed();
    try {
      await new Promise((r) => setTimeout(r, LATE_MS));
      const words = c.fresh.trim() || c.lines.findLast((l) => l.who === "you")?.text.trim() || "";
      c.fresh = "";
      if (!words) return;
      c.askedAt = this.d.now();
      const answer = await this.d.think(words, c);
      if (!answer) return;
      if (c.gone) return this.d.unsaid(answer);
      c.thoughts.push(answer);
      c.given = answer;
      c.heardAt = this.d.now();
      for (const content of pieces(answer)) this.send(c, { type: "session.commentary.append", delegation_id: delegation, content });
    } catch (e) {
      this.d.log(`a call: ${scrub((e as Error).message)}`);
    } finally {
      c.thinking--;
      this.d.changed();
    }
  }

  private finish(c: Going) {
    if (c.over) return;
    c.over = c.gone = true;
    this.ended = c.id;
    if (c.closing) clearTimeout(c.closing);
    for (const t of c.timers) clearTimeout(t);
    c.socket?.close();
    if (this.call === c) this.call = null;
    const seconds = this.length(c);
    // (Nobody ever said a word: it never came to a call, unless it was he who rang.)
    this.d.keep(c.id, c.lines.length || c.about ? this.kept(c) : null);
    if (seconds) this.d.spent(seconds);
    if (c.about && c.given === c.about.tell) this.d.untold?.(c.about);
    else if (c.given) this.d.unsaid(c.given);
    this.d.changed();
  }
}
