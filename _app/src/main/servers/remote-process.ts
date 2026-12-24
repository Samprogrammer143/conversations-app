// A program on a server that looks like one started here (a ChildProcess): its input, its output,
// kill() and "exit". The connection may come and go underneath: what it printed meanwhile arrives
// when it is back, each line once, and what was written for it goes then, each line once. Whoever
// uses it (Claude's Agent SDK, Codex's and Antigravity's protocols) never notices.

import { EventEmitter } from "node:events";
import { PassThrough, Writable } from "node:stream";

/** What the server is asked to run. `from`: see the helper (undefined: a new one). */
export interface ProgramStart {
  key: string;
  kind: "claude" | "codex" | "agy";
  tool: "claude" | "codex" | "agy";
  args: string[];
  /** On the server. */
  cwd: string;
  env?: Record<string, string>;
  /** Come back to one that is running: from the turn's start, or from the last line this app dealt with. */
  from?: "turn" | "acked";
}

/** What the helper says about a program. */
export type ProgramNews =
  /** `planning`: Claude is making a plan there. */
  | { t: "opened"; lastIn: number; busy: boolean; seq: number; planning?: boolean }
  /** `s`: the line's number, 0 for one said again; then `ask`: which line it was, for a question still open. */
  | { t: "out"; s: number; l: string; ask?: number }
  | { t: "err"; d: string }
  | { t: "heard"; n: number }
  | { t: "exit"; code: number | null; err: string | null; missing?: boolean }
  | { t: "taken" };

/** How soon after a line was handed over it counts as dealt with. */
const ACK_MS = 150;

export class RemoteProcess extends EventEmitter {
  readonly stdout = new PassThrough({ highWaterMark: 64 * 1024 * 1024 });
  readonly stderr = new PassThrough();
  readonly stdin: Writable;
  /** (There is no process here with an id: nothing may try to stop one by it.) */
  readonly pid = undefined;
  killed = false;
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  /** Why it ended, in words, when it didn't end by itself. */
  why: string | null = null;
  /** It was no longer there to come back to. */
  missing = false;
  /** Whether it was in the middle of something when it was last come back to. */
  wasBusy = false;
  /** Only settled() says how far it has been dealt with (else every line counts once it is handed over). */
  manualAck = false;
  /** Lines go straight to whoever listens for "line", one at a time (so that settled() means what it says), not to stdout. */
  direct = false;
  /** You bypass permissions in its chat: while this app is away, the helper says yes for it. */
  private yes = false;
  private got = 0;
  /** Questions that were said again, and heard: not a second time. */
  private asked = new Set<number>();
  private acked = 0;
  private ackTimer: NodeJS.Timeout | null = null;
  private confirmed = false;
  /** The number of the next line for it (known once the server has answered). */
  private next: number | null = null;
  private unnumbered: string[] = [];
  private outbox: { n: number; l: string }[] = [];
  private part = "";
  private ending: "soft" | "hard" | null = null;
  /** This app closed, or let go of it: it carries on there. */
  left = false;

  constructor(
    readonly start: ProgramStart,
    private say: (m: Record<string, unknown>) => boolean,
    private done: (p: RemoteProcess) => void,
  ) {
    super();
    this.stdin = new Writable({
      decodeStrings: false,
      write: (d: string | Buffer, _enc, cb) => {
        this.part += String(d);
        const lines = this.part.split("\n");
        this.part = lines.pop()!;
        for (const l of lines) if (l.trim()) this.write(l);
        cb();
      },
      final: (cb) => {
        this.end("soft");
        cb();
      },
    });
    this.on("error", () => {});
  }

  get over() {
    return this.exitCode !== null || this.signalCode !== null;
  }

  /** The server can't be reached just now. */
  get away() {
    return !this.say({ t: "ping" });
  }

  /** The connection is up: ask for it (again). */
  connected() {
    if (this.over || this.left) return;
    const { from, ...s } = this.start;
    // (Come back to and cut off before a word of it: from the same place again.)
    this.say({ t: "open", ...s, from: this.confirmed ? this.got || (from ?? -1) : from });
  }

  hear(m: ProgramNews) {
    if (this.over || this.left) return;
    switch (m.t) {
      case "opened": {
        this.confirmed = true;
        this.wasBusy = m.busy;
        if (this.next === null) this.next = m.lastIn + 1;
        // (What it had before the connection went isn't sent twice.)
        this.arrived(m.lastIn);
        this.say({ t: "yes", key: this.start.key, on: this.yes });
        for (const o of this.outbox) this.say({ t: "in", key: this.start.key, ...o });
        const waiting = this.unnumbered;
        this.unnumbered = [];
        for (const l of waiting) this.write(l);
        if (this.ending) this.say({ t: "end", key: this.start.key, hard: this.ending === "hard" });
        this.emit("opened", m);
        return;
      }
      case "out":
        if (typeof m.l !== "string") return;
        if (m.s) {
          if (!(m.s > this.got)) return;
          this.got = m.s;
        } else if (m.ask) {
          if (m.ask <= this.got || this.asked.has(m.ask)) return;
          this.asked.add(m.ask);
        }
        if (this.direct) this.emit("line", m.l);
        else this.stdout.write(`${m.l}\n`);
        if (!this.manualAck && m.s) this.ackSoon();
        return;
      case "err":
        this.stderr.write(m.d);
        return;
      case "heard":
        return this.arrived(m.n);
      case "exit":
        this.missing = !!m.missing;
        // Heard: what was kept of it there can go.
        this.say({ t: "end", key: this.start.key, hard: false });
        return this.over_(m.code, m.missing ? "It is no longer running on the server. The server may have been restarted." : m.err);
      case "taken":
        // Another window of this same Pigeon went on with it.
        return this.over_(null, "It was opened somewhere else.");
    }
  }

  /** Whether the helper says yes to what it asks while this app is away. */
  sayYes(on: boolean) {
    if (this.yes === on) return;
    this.yes = on;
    if (this.confirmed && !this.over && !this.left) this.say({ t: "yes", key: this.start.key, on });
  }

  /** The server has what was written for it up to here. ("arrived": each line, for whoever must know.) */
  private arrived(n: number) {
    const there = this.outbox.filter((o) => o.n <= n);
    if (!there.length) return;
    this.outbox = this.outbox.filter((o) => o.n > n);
    for (const o of there) this.emit("arrived", o.l);
  }

  private write(l: string) {
    if (this.over || this.left) return;
    if (this.next === null) return void this.unnumbered.push(l);
    const o = { n: this.next++, l };
    this.outbox.push(o);
    this.say({ t: "in", key: this.start.key, ...o });
  }

  private ackSoon() {
    this.ackTimer ??= setTimeout(() => {
      this.ackTimer = null;
      this.ackTo(this.got);
    }, ACK_MS);
  }

  private ackTo(s: number) {
    if (s <= this.acked || this.left) return;
    this.acked = s;
    this.say({ t: "ack", key: this.start.key, s });
  }

  /** With manualAck: everything handed over is dealt with (`but`: except the last so many lines). */
  settled(but = 0) {
    this.ackTo(this.got - but);
  }

  private end(how: "soft" | "hard") {
    if (this.over || this.left || this.ending === "hard" || this.ending === how) return;
    this.ending = how;
    if (this.confirmed) this.say({ t: "end", key: this.start.key, hard: how === "hard" });
  }

  kill(_signal?: NodeJS.Signals | number): boolean {
    this.killed = true;
    if (this.over || this.left) return false;
    this.end("hard");
    // Not reachable now: whoever stopped it needn't wait for the server. It ends there on the way back.
    if (!this.say({ t: "ping" })) this.emit("stopped-away");
    return true;
  }

  /** This app is closing: the program carries on, and nothing said from here on reaches it. */
  leave() {
    if (this.over) return;
    if (!this.manualAck) this.ackTo(this.got);
    this.left = true;
    if (this.ackTimer) clearTimeout(this.ackTimer);
  }

  /** It can't run (any more): the connection was given up, say. */
  fail(why: string) {
    if (!this.over) this.over_(null, why);
  }

  private over_(code: number | null, why: string | null) {
    if (this.over) return;
    if (this.ackTimer) clearTimeout(this.ackTimer);
    this.why = why;
    // (A ChildProcess has an exit code or a signal.)
    if (code === null) this.signalCode = "SIGTERM";
    this.exitCode = code;
    this.done(this);
    this.stdout.end();
    this.stderr.end();
    // What it printed last is read before its end is heard.
    setImmediate(() => {
      this.emit("exit", code, this.signalCode);
      this.emit("close", code, this.signalCode);
    });
  }
}
