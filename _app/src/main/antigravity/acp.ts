// One `agy acp` process: Google's Antigravity agent speaking the Agent Client Protocol
// (JSON-RPC, one message per line on stdin and stdout). Events: "update" (sessionId, update)
// for what a session is doing, "request" (id, method, params) for what the agent asks of the
// app (answer with respond()), "exit" (reason) when the process ends.

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import readline from "node:readline";
import { log } from "../log";
import type { RemoteProcess } from "../servers/remote-process";

/** How long a request may take before it counts as lost; a prompt isn't limited (its turn streams). */
const REQUEST_MS = 120_000;

export class AcpError extends Error {
  constructor(
    message: string,
    readonly code: number | null = null,
    readonly data: unknown = null,
  ) {
    super(message);
  }
}

export interface AcpInit {
  protocolVersion?: number;
  agentCapabilities?: { loadSession?: boolean; promptCapabilities?: { image?: boolean }; mcpCapabilities?: { http?: boolean } };
  agentInfo?: { name?: string; version?: string };
}

export class AcpProcess extends EventEmitter {
  private child: ChildProcessWithoutNullStreams;
  private nextId = 1;
  private waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout | null }>();
  private ended = false;
  /** The handshake: nothing else is sent before it. */
  readonly ready: Promise<AcpInit>;
  private stderrTail = "";

  /** `there`: one on a server, instead of starting one here. */
  constructor(exe: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, private there?: RemoteProcess) {
    super();
    if (there) {
      this.child = there as unknown as ChildProcessWithoutNullStreams;
      // (It may be one that ran before this app started: its earlier requests' numbers aren't used again.)
      this.nextId = Date.now();
      there.on("line", (line: string) => this.onLine(line));
    } else {
      const child = spawn(exe, args, { cwd, env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
      this.child = child;
      readline.createInterface({ input: child.stdout }).on("line", (line) => this.onLine(line));
    }
    this.child.stderr.on("data", (d: Buffer) => {
      this.stderrTail = (this.stderrTail + String(d)).slice(-2000);
    });
    this.child.on("error", (e) => this.end(e.message));
    this.child.stdin.on("error", (e) => this.end(e.message));
    this.child.on("exit", (code) => this.end(there?.why ?? `Antigravity ended (code ${code})`));
    this.ready = this.request<AcpInit>("initialize", {
      protocolVersion: 1,
      // The agent edits and reads files itself; the app doesn't offer its own file or terminal access.
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: "pigeon", title: "Pigeon", version: "1" },
    });
    this.ready.catch(() => {});
  }

  get alive() {
    return !this.ended;
  }

  /** The end of what the process wrote to stderr (for a log line when it stops). */
  get lastError() {
    return this.stderrTail.trim().split("\n").slice(-3).join(" ");
  }

  /** `sent`: told the request's number, before it goes. */
  request<T = unknown>(method: string, params: unknown, timeoutMs: number | null = REQUEST_MS, sent?: (id: number) => void): Promise<T> {
    if (this.ended) return Promise.reject(new AcpError("Antigravity isn't running"));
    const id = this.nextId++;
    sent?.(id);
    const answer = this.answerTo<T>(id, method, timeoutMs);
    this.send({ jsonrpc: "2.0", id, method, params });
    return answer;
  }

  /** The answer to a request made before (by the app before it was started again, too). */
  answerTo<T = unknown>(id: number, method: string, timeoutMs: number | null = null): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const w: { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout | null } = { resolve: resolve as (v: unknown) => void, reject, timer: null };
      const late = () => {
        // (While its server can't be reached, it waits.)
        if (this.there?.away) return void (w.timer = setTimeout(late, timeoutMs!));
        this.waiting.delete(id);
        reject(new AcpError(`Antigravity didn't answer ${method} in time`));
      };
      if (timeoutMs) w.timer = setTimeout(late, timeoutMs);
      this.waiting.set(id, w);
    });
  }

  notify(method: string, params: unknown) {
    if (!this.ended) this.send({ jsonrpc: "2.0", method, params });
  }

  respond(id: number | string, result: unknown) {
    if (!this.ended) this.send({ jsonrpc: "2.0", id, result });
  }

  respondError(id: number | string, message: string, code = -32601) {
    if (!this.ended) this.send({ jsonrpc: "2.0", id, error: { code, message } });
  }

  private send(m: unknown) {
    try {
      this.child.stdin.write(`${JSON.stringify(m)}\n`);
    } catch (e) {
      this.end((e as Error).message);
    }
  }

  private onLine(line: string) {
    const t = line.trim();
    if (!t) return;
    let m: { id?: number | string; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { code?: number; message?: string; data?: unknown } };
    try {
      m = JSON.parse(t);
    } catch {
      return;
    }
    if (m.method && m.id !== undefined && m.id !== null) {
      this.emit("request", m.id, m.method, m.params ?? {});
      return;
    }
    if (m.method) {
      if (m.method === "session/update") {
        const p = m.params ?? {};
        this.emit("update", String(p.sessionId ?? ""), (p.update ?? {}) as Record<string, unknown>);
      } else this.emit("notification", m.method, m.params ?? {});
      return;
    }
    if (typeof m.id === "number" && this.waiting.has(m.id)) {
      const w = this.waiting.get(m.id)!;
      this.waiting.delete(m.id);
      if (w.timer) clearTimeout(w.timer);
      if (m.error) w.reject(new AcpError(m.error.message ?? "Antigravity refused the request", m.error.code ?? null, m.error.data ?? null));
      else w.resolve(m.result);
    }
  }

  private end(reason: string) {
    if (this.ended) return;
    this.ended = true;
    for (const w of this.waiting.values()) {
      if (w.timer) clearTimeout(w.timer);
      w.reject(new AcpError(reason));
    }
    this.waiting.clear();
    if (this.lastError) log("antigravity", `${reason}: ${this.lastError}`);
    this.emit("exit", reason);
  }

  close() {
    if (this.ended) return;
    try {
      this.child.stdin.end();
    } catch {}
    // A process that doesn't leave by itself goes after a moment, with what it started (on
    // Windows a kill alone leaves its children running).
    const child = this.child;
    setTimeout(() => {
      try {
        if (child.exitCode !== null || !child.pid) return;
        if (process.platform === "win32") spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }).on("error", () => child.kill());
        else child.kill();
      } catch {}
    }, 2000);
  }
}
