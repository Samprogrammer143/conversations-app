// One server: one SSH connection to Pigeon's helper there (server-helper/helper.mjs), kept up.
// When it goes, programs there carry on; it is tried again every few seconds, and whoever was
// using it goes on as if nothing had happened.

import http from "node:http";
import { EventEmitter } from "node:events";
import { randomBytes } from "node:crypto";
import type { ChildProcess } from "node:child_process";
import { log } from "../log";
import { askEnv } from "./askpass";
import { MARK, bootstrapCommand } from "./bootstrap";
import { RemoteProcess, type ProgramNews, type ProgramStart } from "./remote-process";
import { fingerprint, isChangedServer, isRefused, isUnknownServer, plainSshError, serverKey, sshArgs, startSsh, type Address } from "./ssh";
import type { ServerAuth } from "../../shared/types";

/** The helper speaks this (helper.mjs has the same number). */
const PROTOCOL = 1;
const PING_MS = 15_000;
const SILENT_MS = 45_000;
/** Between tries when it can't be reached. */
const WAITS = [1000, 2000, 4000, 8000, 10_000];
/** Longer than any line of a chat (a picture is a few million letters). */
const MAX_LINE = 256 * 1024 * 1024;
/** With nothing of ours running there. */
const IDLE_WAIT = 60_000;

export type ConnectFailure =
  /** Never seen before: its fingerprint, to be confirmed. */
  | { kind: "unknown"; type: string; sha256: string; line: string }
  | { kind: "changed" | "refused" | "asked" | "failed"; text: string };

export class ConnectError extends Error {
  constructor(readonly failure: ConnectFailure) {
    super(failure.kind === "unknown" ? "This server hasn't been confirmed yet" : failure.text);
  }
}

export class LostError extends Error {
  readonly code = "LOST";
  constructor() {
    super("The connection to the server was lost");
  }
}

export interface ConnectionSettings {
  /** This Pigeon, among the others that use the server. */
  client: string;
  address: Address;
  auth: ServerAuth;
  keyFile: string | null;
  helper: { version: string; source: string };
  /** The folder ssh runs in (its askpass file is there). */
  dir: string;
  /** What ssh asks. Null: nobody answers (it then says "asked"). */
  answer: (question: string, nth: number) => Promise<string | null>;
}

export type LinkState = "off" | "connecting" | "on" | "lost" | "stopped";

export interface Run {
  write(d: string): void;
  stop(): void;
  done: Promise<{ code: number | null; err: string | null }>;
}

type Waiting = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout };

/** Events: "state" (), "step" (what the first connection is doing: "node", "helper"). */
export class ServerConnection extends EventEmitter {
  state: LinkState = "off";
  /** When it was last there, while it is lost. */
  lostAt: number | null = null;
  /** Why trying again makes no sense until you do something. */
  failure: ConnectFailure | null = null;
  private child: ChildProcess | null = null;
  private up = false;
  private asked = false;
  private tries = 0;
  private retry: NodeJS.Timeout | null = null;
  private pinger: NodeJS.Timeout | null = null;
  private heardAt = 0;
  private seq = 0;
  private programs = new Map<string, RemoteProcess>();
  private waiting = new Map<number, Waiting>();
  private runs = new Map<number, { out: (name: string, d: string) => void; end: (r: { code: number | null; err: string | null }) => void }>();
  /** Pigeon's own tools offered to programs there: token -> the address here. */
  private tools = new Map<string, string>();
  private toolCalls = new Map<number, AbortController>();
  private connecting: Promise<void> | null = null;

  constructor(public settings: ConnectionSettings) {
    super();
  }

  // ------------------------------------------------------------ connecting

  /** Connects (again). Rejects with ConnectError when it can't; it is then tried again only after it had been up. */
  connect(): Promise<void> {
    if (this.up) return Promise.resolve();
    if (this.connecting) return this.connecting;
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    this.connecting = this.once_()
      .then(
        () => {
          this.tries = 0;
          this.failure = null;
          this.lostAt = null;
          this.set("on");
          for (const token of this.tools.keys()) this.say({ t: "tool", token, on: true });
          for (const p of [...this.programs.values()]) p.connected();
          this.emit("up");
        },
        (e: Error) => {
          const failure: ConnectFailure = e instanceof ConnectError ? e.failure : { kind: "failed", text: e.message };
          this.failure = failure;
          if (this.state !== "stopped") {
            // Not there just now: tried again. Anything else needs you first.
            if (failure.kind === "failed" && this.lostAt !== null) {
              this.set("lost");
              this.later();
            } else this.set(this.lostAt !== null ? "lost" : "off");
          }
          throw e;
        },
      )
      .finally(() => (this.connecting = null));
    this.connecting.catch(() => {});
    return this.connecting;
  }

  private set(s: LinkState) {
    if (s === this.state) return;
    this.state = s;
    this.emit("state");
  }

  /** Tried again after a while (shown as unreachable meanwhile). */
  private later() {
    if (this.retry || this.state === "stopped") return;
    this.retry = setTimeout(() => {
      this.retry = null;
      void this.connect().catch(() => {});
    }, this.tries >= 30 && !this.programs.size ? IDLE_WAIT : WAITS[Math.min(this.tries++, WAITS.length - 1)]);
  }

  /** For one that was in use before (a chat is there): kept trying from the start. */
  keepTrying() {
    this.lostAt ??= Date.now();
    void this.connect().catch(() => {});
  }

  private async once_(): Promise<void> {
    if (this.state !== "lost") this.set("connecting");
    this.asked = false;
    const { address, dir, auth, keyFile, helper } = this.settings;
    let nth = 0;
    const ask = await askEnv(dir, async (q) => {
      const a = await this.settings.answer(q, nth++);
      if (a === null) this.asked = true;
      return a;
    });
    try {
      for (let again = 0; ; again++) {
        const r = await this.attempt(sshArgs(address, { kind: auth, keyFile }), ask.env, helper);
        if (r === "up") return;
        // An older helper has just gone: the one this app brought takes its place.
        if (r === "again" && again < 3) continue;
        throw new Error("Pigeon's helper on the server didn't start. Try again.");
      }
    } finally {
      ask.release();
    }
  }

  private attempt(args: string[], env: NodeJS.ProcessEnv, helper: { version: string; source: string }): Promise<"up" | "again"> {
    const { address, dir } = this.settings;
    return new Promise((resolve, reject) => {
      let child: ChildProcess;
      try {
        child = startSsh(
          ["-T", "-a", "-x", ...args, "-o", "StrictHostKeyChecking=yes", "-o", "ConnectTimeout=20", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=3", "-o", "ControlMaster=no", "-o", "ControlPath=none", "-o", "ClearAllForwardings=yes", "-o", "RemoteCommand=none", "--", address.host, bootstrapCommand(helper.version)],
          env,
          dir,
        );
      } catch (e) {
        return reject(e as Error);
      }
      this.child = child;
      let err = "";
      let settled = false;
      let speaking = false;
      const settle = (r: "up" | "again" | Error) => {
        if (settled) return;
        settled = true;
        if (r === "up") {
          this.up = true;
          this.heardAt = Date.now();
          this.pinger = setInterval(() => this.checkAlive(), PING_MS);
        } else {
          child.kill();
          if (this.child === child) this.child = null;
        }
        if (r instanceof Error) reject(r);
        else resolve(r);
      };
      child.stdin?.on("error", () => {});
      child.stderr?.on("data", (d) => (err = (err + d).slice(-8000)));
      child.on("error", (e) => settle(e));
      child.on("close", () => {
        if (settled) {
          if (this.child === child) this.lost();
          return;
        }
        const failed = (f: ConnectFailure) => settle(new ConnectError(f));
        if (isUnknownServer(err)) {
          serverKey(address, env, dir).then(
            (k) => {
              const f = "line" in k ? fingerprint(k.line) : null;
              if ("line" in k && f) failed({ kind: "unknown", ...f, line: k.line });
              else failed({ kind: "failed", text: "err" in k ? k.err : plainSshError(err, address.host) });
            },
            (e: Error) => settle(e),
          );
          return;
        }
        const text = plainSshError(err, address.host, this.settings.auth);
        if (isChangedServer(err)) failed({ kind: "changed", text });
        else if (this.asked) failed({ kind: "asked", text });
        else if (isRefused(err)) failed({ kind: "refused", text });
        else failed({ kind: "failed", text });
      });
      let parts: string[] = [];
      let held = 0;
      child.stdout?.setEncoding("utf8");
      const line = (l: string) => {
        if (settled) return this.heard(l);
        if (speaking) {
          const m = JSON.parse(l) as { t: string; protocol?: number; version?: string };
          if (m.t === "done") return settle((m as { r?: { ok?: boolean } }).r?.ok ? "again" : "up");
          if (m.t !== "hello") return;
          if (m.version !== helper.version) {
            log("servers", `the helper there is ${m.version}, this app's is ${helper.version}`);
            if (m.protocol !== PROTOCOL) return settle(new ConnectError({ kind: "failed", text: "Something is still running on the server that a different version of Pigeon started. Update Pigeon on all your PCs, or try again when it has finished." }));
            // It makes room when nothing runs there; else it stays, and is as good.
            child.stdin?.write(`${JSON.stringify({ t: "do", id: 0, what: "retire" })}\n`);
            return;
          }
          return settle("up");
        }
        const at = l.indexOf(MARK);
        if (at < 0) return;
        const say = l.slice(at + MARK.length).trim();
        if (say === "need") {
          this.emit("step", "helper");
          child.stdin?.write(`${Buffer.from(helper.source).toString("base64")}\n`);
        } else if (say.startsWith("fail ")) settle(new ConnectError({ kind: "failed", text: say.slice(5) }));
        else if (say === "up") {
          speaking = true;
          child.stdin?.write(`${JSON.stringify({ t: "hello", client: this.settings.client })}\n`);
        } else this.emit("step", say);
      };
      child.stdout?.on("data", (d: string) => {
        let from = 0;
        for (let i = d.indexOf("\n"); i >= 0; i = d.indexOf("\n", from)) {
          parts.push(d.slice(from, i));
          const l = parts.join("");
          parts = [];
          held = 0;
          from = i + 1;
          if (!l) continue;
          try {
            line(l);
          } catch (e) {
            log("servers", `a line from ${address.host} was left out: ${(e as Error).message}`);
          }
        }
        if (from >= d.length) return;
        parts.push(d.slice(from));
        held += d.length - from;
        if (held <= MAX_LINE) return;
        parts = [];
        held = 0;
        log("servers", `${address.host} sent a line without an end`);
        if (settled) this.drop();
        else settle(new Error("What the server sent made no sense."));
      });
    });
  }

  private checkAlive() {
    // (The PC slept: the time since the last word says nothing yet, but the ping's answer will.)
    if (Date.now() - this.heardAt > SILENT_MS) return this.drop();
    this.say({ t: "ping" });
  }

  /** The PC woke up, or its network changed: find out now whether it is still there. */
  check() {
    if (this.up) {
      const asked = Date.now();
      this.say({ t: "ping" });
      setTimeout(() => this.up && this.heardAt < asked && this.drop(), 5000);
    } else if (this.state === "lost" && (!this.failure || this.failure.kind === "failed")) void this.connect().catch(() => {});
  }

  private drop() {
    const c = this.child;
    this.lost();
    c?.kill();
  }

  private lost() {
    if (!this.up) return;
    this.up = false;
    this.child = null;
    if (this.pinger) clearInterval(this.pinger);
    for (const w of this.waiting.values()) {
      clearTimeout(w.timer);
      w.reject(new LostError());
    }
    this.waiting.clear();
    // Commands run for this window only end with the connection.
    for (const r of this.runs.values()) r.end({ code: null, err: "The connection to the server was lost" });
    this.runs.clear();
    for (const c of this.toolCalls.values()) c.abort();
    this.toolCalls.clear();
    if (this.state === "stopped") return;
    log("servers", `lost ${this.settings.address.host}`);
    this.lostAt = Date.now();
    this.tries = 0;
    this.set("lost");
    this.later();
  }

  /** Ends the connection for good. `leave`: programs there carry on without this app. */
  stop(leave: boolean, why = "The server was removed from Pigeon.") {
    for (const p of [...this.programs.values()]) leave ? p.leave() : p.fail(why);
    this.set("stopped");
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    const c = this.child;
    this.lost();
    // Closed from here, what was just written still goes.
    c?.stdin?.end();
    setTimeout(() => c?.kill(), leave ? 500 : 1500).unref?.();
  }

  // ------------------------------------------------------------ talking

  private say(o: Record<string, unknown>): boolean {
    if (!this.up || !this.child?.stdin?.writable) return false;
    this.child.stdin.write(`${JSON.stringify(o)}\n`);
    return true;
  }

  private heard(l: string) {
    this.heardAt = Date.now();
    const m = JSON.parse(l) as Record<string, any> & { t: string };
    switch (m.t) {
      case "opened":
      case "out":
      case "err":
      case "heard":
      case "exit":
      case "taken":
        return this.programs.get(m.key)?.hear(m as unknown as ProgramNews);
      case "done": {
        const w = this.waiting.get(m.id);
        if (!w) return;
        this.waiting.delete(m.id);
        clearTimeout(w.timer);
        if (m.ok) w.resolve(m.r);
        else w.reject(Object.assign(new Error(String(m.err)), { code: m.code }));
        return;
      }
      case "run-out":
        return this.runs.get(m.id)?.out(m.name, m.d);
      case "run-end": {
        const r = this.runs.get(m.id);
        this.runs.delete(m.id);
        return r?.end({ code: m.code, err: m.err ?? null });
      }
      case "tool-call":
        return void this.toolCall(m as unknown as ToolCall);
      case "tool-gone":
        this.toolCalls.get(m.id)?.abort();
        return;
    }
  }

  /** Asks the helper something. Rejects with LostError when the connection goes meanwhile (or isn't there). */
  ask<T>(what: string, with_: Record<string, unknown> = {}, timeoutMs = 30_000): Promise<T> {
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      if (!this.say({ t: "do", id, what, with: with_ })) return reject(new LostError());
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error("The server didn't answer in time"));
      }, timeoutMs);
      this.waiting.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
    });
  }

  /** Runs a command for this window: it ends with the connection. */
  run(what: ({ command: string } | { tool: string; args: string[] }) & { cwd?: string; env?: Record<string, string>; input?: boolean }, out: (name: string, d: string) => void): Run {
    const id = ++this.seq;
    let end!: (r: { code: number | null; err: string | null }) => void;
    const done = new Promise<{ code: number | null; err: string | null }>((r) => (end = r));
    this.runs.set(id, { out, end });
    if (!this.say({ t: "run", id, ...what })) {
      this.runs.delete(id);
      end({ code: null, err: "The server can't be reached right now." });
    }
    return { write: (d) => void this.say({ t: "run-in", id, d }), stop: () => void this.say({ t: "run-stop", id }), done };
  }

  /** Starts a program there, or comes back to one; after `before` when there is something to do first. */
  program(start: ProgramStart, before?: () => Promise<void>): RemoteProcess {
    const p = new RemoteProcess(start, (m) => this.say(m), (x) => this.programs.get(start.key) === x && this.programs.delete(start.key));
    const go = () => {
      if (p.over || this.state === "stopped") return p.fail("The connection was closed.");
      this.programs.set(start.key, p);
      if (this.up) p.connected();
    };
    if (before) before().then(go, (e: Error) => p.fail(e.message));
    else go();
    return p;
  }

  /** Ends every program but these: nobody would go on with them. */
  endOthers(keep: Set<string>) {
    for (const key of this.programs.keys()) if (!keep.has(key)) this.say({ t: "end", key, hard: true });
  }

  /** Ends a program nobody here is with. */
  endProgram(key: string) {
    this.say({ t: "end", key, hard: false });
  }

  // ------------------------------------------------------------ Pigeon's own tools

  /** An address on the server for one of Pigeon's own tools here. `token`: the one a program there already has. */
  offerTool(url: string, token = randomBytes(24).toString("base64url")): { url: string; token: string; release: () => void } {
    this.tools.set(token, url);
    this.say({ t: "tool", token, on: true });
    return {
      url: `http://pigeon.invalid/t/${token}`,
      token,
      release: () => {
        this.tools.delete(token);
        this.say({ t: "tool", token, on: false });
      },
    };
  }

  private async toolCall(c: ToolCall) {
    const url = this.tools.get(c.token);
    const gone = new AbortController();
    this.toolCalls.set(c.id, gone);
    try {
      if (!url) throw new Error("not offered");
      const headers = Object.fromEntries(["content-type", "accept", "mcp-session-id", "mcp-protocol-version"].map((k) => [k, c.headers[k]]).filter((h): h is [string, string] => typeof h[1] === "string"));
      const body = Buffer.from(c.d, "base64");
      // (Not fetch: it gives up on an answer that takes over five minutes, as an agent's may.)
      await new Promise<void>((resolve, reject) => {
        const req = http.request(url, { method: c.method, headers: body.length ? { ...headers, "content-length": String(body.length) } : headers, signal: gone.signal }, (res) => {
          const keep: Record<string, string> = {};
          for (const k of ["content-type", "mcp-session-id", "cache-control"]) if (typeof res.headers[k] === "string") keep[k] = res.headers[k] as string;
          this.say({ t: "tool-head", id: c.id, status: res.statusCode ?? 502, headers: keep });
          res.on("data", (d: Buffer) => this.say({ t: "tool-data", id: c.id, d: d.toString("base64") }));
          res.on("end", resolve);
          res.on("error", reject);
        });
        req.on("error", reject);
        req.end(body);
      });
      this.say({ t: "tool-end", id: c.id });
    } catch {
      this.say({ t: "tool-end", id: c.id, failed: true });
    } finally {
      this.toolCalls.delete(c.id);
    }
  }
}

interface ToolCall {
  id: number;
  token: string;
  method: string;
  headers: Record<string, string | undefined>;
  d: string;
}
