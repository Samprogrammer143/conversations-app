// The connection to Codex: one `codex app-server` per workspace, spoken to in JSON-RPC
// over its standard input and output (one JSON object per line). Requests get answers;
// Codex also sends notifications (what a turn is doing) and requests of its own (asking
// to run a command), which are answered with respond().
//
// The protocol is Codex's own (`codex app-server generate-ts` prints it); only the parts the
// app uses are typed here, loosely, so a newer Codex adding fields changes nothing.

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import readline from "node:readline";
import { log } from "../log";
import type { RemoteProcess } from "../servers/remote-process";

export interface RpcError {
  code: number;
  message: string;
}

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; method: string; timer: NodeJS.Timeout | null };

/** How long a request may take before it counts as lost (a turn's own work isn't a request: it streams). */
const REQUEST_MS = 60_000;

export class CodexRpcError extends Error {
  constructor(
    readonly method: string,
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * One running app server. Events: "notification" (method, params), "request" (id, method,
 * params): answer with respond(); "exit" (code) when the process ends.
 */
export class AppServer extends EventEmitter {
  private child: ChildProcessWithoutNullStreams;
  /** On a server it may be one that ran before this app started: its earlier requests' numbers aren't used again. */
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private ended = false;
  readonly ready: Promise<{ codexHome?: string; userAgent?: string }>;

  /** `there`: one on a server, instead of starting one here. */
  constructor(exe: string, env: NodeJS.ProcessEnv, cwd: string, args: string[] = ["app-server"], private there?: RemoteProcess) {
    super();
    if (there) {
      this.child = there as unknown as ChildProcessWithoutNullStreams;
      this.nextId = Date.now();
      there.on("line", (line: string) => this.onLine(line));
    } else {
      const child = spawn(exe, args, { env, cwd, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
      this.child = child;
      readline.createInterface({ input: child.stdout }).on("line", (line) => this.onLine(line));
    }
    this.child.stderr.on("data", (d: Buffer) => {
      const s = String(d).replace(/\x1b\[[0-9;]*m/g, "").trim();
      if (s) log("codex", s.slice(0, 400));
    });
    this.child.on("error", (e) => this.end(e.message));
    // A write that lands as Codex goes (EPIPE) is the process ending, not a crash of the app.
    this.child.stdin.on("error", (e) => this.end(e.message));
    this.child.on("exit", (code) => this.end(there?.why ?? `Codex ended (code ${code})`));
    // Nothing is sent before the handshake: Codex refuses requests until then.
    this.ready = this.request<{ codexHome?: string; userAgent?: string }>("initialize", { clientInfo: { name: "conversations", title: "Pigeon", version: "1" }, capabilities: null }).then((r) => {
      this.notify("initialized", {});
      return r;
    });
    // Unhandled here: whoever uses the server awaits ready itself.
    this.ready.catch(() => {});
  }

  get alive() {
    return !this.ended;
  }

  /** A request, answered with its result; rejected with CodexRpcError, or when Codex ends. */
  request<T = unknown>(method: string, params: unknown, timeoutMs: number | null = REQUEST_MS): Promise<T> {
    if (this.ended) return Promise.reject(new Error("Codex isn't running"));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const p: Pending = { resolve: resolve as (v: unknown) => void, reject, method, timer: null };
      const wait = () => {
        // (While its server can't be reached, it waits.)
        if (this.there?.away) p.timer = setTimeout(wait, timeoutMs!);
        else this.fail(id, new Error(`Codex didn't answer ${method}`));
      };
      if (timeoutMs) p.timer = setTimeout(wait, timeoutMs);
      this.pending.set(id, p);
      this.write({ id, method, params });
    });
  }

  notify(method: string, params: unknown) {
    if (!this.ended) this.write({ method, params });
  }

  /** The answer to one of Codex's own requests. */
  respond(id: number | string, result: unknown) {
    if (!this.ended) this.write({ id, result });
  }

  respondError(id: number | string, message: string) {
    if (!this.ended) this.write({ id, error: { code: -32000, message } });
  }

  close() {
    if (this.ended) return;
    try {
      this.child.stdin.end();
      this.child.kill();
    } catch {}
    this.end("closed");
  }

  private write(o: unknown) {
    try {
      this.child.stdin.write(JSON.stringify(o) + "\n");
    } catch (e) {
      this.end((e as Error).message);
    }
  }

  private fail(id: number, e: Error) {
    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);
    if (p.timer) clearTimeout(p.timer);
    p.reject(e);
  }

  private onLine(line: string) {
    let m: { id?: number | string; method?: string; params?: unknown; result?: unknown; error?: RpcError };
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    if (m.method && m.id != null) {
      this.emit("request", m.id, m.method, m.params);
      return;
    }
    if (m.method) {
      this.emit("notification", m.method, m.params);
      return;
    }
    if (typeof m.id !== "number") return;
    const p = this.pending.get(m.id);
    if (!p) return;
    this.pending.delete(m.id);
    if (p.timer) clearTimeout(p.timer);
    if (m.error) p.reject(new CodexRpcError(p.method, m.error.code, m.error.message));
    else p.resolve(m.result);
  }

  private end(why: string) {
    if (this.ended) return;
    this.ended = true;
    for (const [id, p] of this.pending) {
      if (p.timer) clearTimeout(p.timer);
      p.reject(new Error(why));
      this.pending.delete(id);
    }
    this.emit("exit", why);
  }
}
