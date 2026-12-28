// The connected apps, of every kind you have: web servers through the hub (which already has their
// sign-ins), your other MCP servers (programs on this PC, and web servers with a key of their own) by
// a plain MCP client of his, and what only Claude Code can reach (your Claude account's connectors,
// SSE servers, servers with a sign-in of their own) by claude-apps.ts. No model is needed for any.

import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import readline from "node:readline";
import { toTools, type AppTool } from "../../percy/apps.ts";
import { hideSecrets } from "../../percy/policy.ts";
import type { AppView } from "../../percy/types.ts";
import type { AppOffer } from "../../shared/connections.ts";
import type { CodexServer } from "../codex/mcp.ts";
import type { AppPort } from "./ports.ts";

/** One of your servers; `cwd`: the folder a program starts in. */
export type OwnServer = CodexServer & { cwd?: string };

export interface Hub {
  /** The shared servers, by name: their addresses on this PC, and whether they need a sign-in. */
  servers(): Record<string, { url: string; signIn: boolean }>;
  /** Your other servers, by name, as they are started or reached. */
  own?(): Record<string, OwnServer>;
  /** The page to sign in to a shared one on. */
  signIn?(name: string): Promise<string | null>;
  /** What to offer when he is asked for an app that isn't connected (a sentence: nothing, and why). */
  offer?(words: string): Promise<AppOffer | string>;
  /** What only Claude Code can reach. */
  claude?: ClaudeSide | null;
}
export interface ClaudeSide {
  /** What it last said of them; `fresh`: asked now. */
  list(fresh?: boolean): Promise<ClaudeApp[]>;
  call(app: string, tool: string, args: Record<string, unknown>): Promise<Record<string, unknown>>;
  signIn(app: string): Promise<string | null>;
  reconnect(app: string): Promise<void>;
  stop(): void;
}
export interface ClaudeApp {
  /** What it is called where it is reached: two can have the same name. */
  id?: string;
  name: string;
  from: AppView["from"];
  state: "on" | "sign-in" | "unavailable";
  why?: string;
  tools: AppTool[];
}
const KEEP_MS = 10 * 60_000;
const MAX_ANSWER = 2_000_000;

async function answerOf(r: Response, id: number): Promise<Record<string, unknown>> {
  if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? "It needs a sign-in." : `It answered with an error (${r.status}).`);
  const reader = r.body?.getReader();
  const dec = new TextDecoder();
  let text = "";
  const isStream = /event-stream/.test(r.headers.get("content-type") ?? "");
  const find = () => {
    if (!isStream) return null;
    // An event ends with an empty line; ours is the one with our id.
    for (const ev of text.split(/\r?\n\r?\n/).slice(0, -1)) {
      const data = ev.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("\n");
      try {
        const m = JSON.parse(data) as Record<string, unknown>;
        if (m.id === id) return m;
      } catch {}
    }
    return null;
  };
  let m: Record<string, unknown> | null = null;
  try {
    while (reader && !m) {
      const { done, value } = await reader.read();
      if (value) text += dec.decode(value, { stream: true });
      if (text.length > MAX_ANSWER) throw new Error("Its answer is too long.");
      if (done) {
        text += "\n\n";
        m = isStream ? find() : (JSON.parse(text) as Record<string, unknown>);
        break;
      }
      m = find();
    }
  } finally {
    void reader?.cancel().catch(() => {});
  }
  if (!m) throw new Error("It gave no answer.");
  if (m.error) throw new Error(String((m.error as { message?: unknown }).message ?? "It refused.").slice(0, 300));
  return (m.result ?? {}) as Record<string, unknown>;
}

class Client {
  private session: string | null = null;
  private version = "2025-06-18";
  private started: Promise<void> | null = null;
  private n = 0;
  constructor(
    private url: string,
    private headers: Record<string, string> = {},
  ) {}
  stop() {}

  private post(body: unknown, ms: number) {
    return fetch(this.url, { method: "POST", signal: AbortSignal.timeout(ms), headers: { ...this.headers, "content-type": "application/json", accept: "application/json, text/event-stream", ...(this.session ? { "mcp-session-id": this.session } : {}), ...(this.started ? { "mcp-protocol-version": this.version } : {}) }, body: JSON.stringify(body) });
  }
  private start() {
    return (this.started ??= (async () => {
      const id = ++this.n;
      const r = await this.post({ jsonrpc: "2.0", id, method: "initialize", params: { protocolVersion: this.version, capabilities: {}, clientInfo: { name: "pigeon", version: "1" } } }, 30_000);
      this.session = r.headers.get("mcp-session-id");
      const a = await answerOf(r, id);
      if (typeof a.protocolVersion === "string") this.version = a.protocolVersion;
      await this.post({ jsonrpc: "2.0", method: "notifications/initialized" }, 15_000).then((x) => x.body?.cancel()).catch(() => {});
    })().catch((e) => {
      this.started = null;
      throw e;
    }));
  }
  async ask(method: string, params: unknown, ms = 60_000): Promise<Record<string, unknown>> {
    await this.start();
    const id = ++this.n;
    const r = await this.post({ jsonrpc: "2.0", id, method, params }, ms);
    if (r.status === 404 && this.session) {
      // The server forgot the session. Only a question may be asked again by itself: something that
      // changes things may have been done.
      this.session = null;
      this.started = null;
      if (method !== "tools/call") return this.ask(method, params, ms);
    }
    return answerOf(r, id);
  }
}

/** A server that is a program on this PC: started when he first needs it, closed when he hasn't for a while. */
class Program {
  private child: ChildProcess | null = null;
  private started: Promise<void> | null = null;
  private waits = new Map<number, { yes: (v: Record<string, unknown>) => void; no: (e: Error) => void }>();
  private n = 0;
  private idle: NodeJS.Timeout | null = null;
  private busy = 0;
  constructor(private s: OwnServer) {}

  private start() {
    return (this.started ??= (async () => {
      const env: NodeJS.ProcessEnv = { ...process.env, ...this.s.env };
      delete env.ELECTRON_RUN_AS_NODE;
      const child = (this.child = spawn(this.s.command!, this.s.args ?? [], { env, cwd: this.s.cwd, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] }));
      let last = "";
      child.stderr!.on("data", (d: Buffer) => (last = `${last}${d}`.slice(-400)));
      child.stdin!.on("error", () => {});
      const gone = (why: string) => {
        if (this.child !== child) return;
        this.child = null;
        this.started = null;
        for (const w of this.waits.values()) w.no(new Error(why));
        this.waits.clear();
      };
      child.on("error", (e) => gone(`It didn’t start: ${e.message}`));
      child.on("exit", () => gone(`It closed.${last.trim() ? ` ${last.trim().split("\n").at(-1)!.slice(0, 200)}` : ""}`));
      readline.createInterface({ input: child.stdout! }).on("line", (line) => {
        let m: { id?: number; method?: string; result?: Record<string, unknown>; error?: { message?: string } };
        try {
          m = JSON.parse(line);
        } catch {
          return;
        }
        if (m.method) {
          // (It asks something of him: only that he is there.)
          if (m.id !== undefined) this.write(m.method === "ping" ? { jsonrpc: "2.0", id: m.id, result: {} } : { jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "Not available" } });
          return;
        }
        const w = this.waits.get(m.id!);
        this.waits.delete(m.id!);
        if (m.error) w?.no(new Error(String(m.error.message ?? "It refused.").slice(0, 300)));
        else w?.yes(m.result ?? {});
      });
      await this.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "pigeon", version: "1" } }, 60_000);
      this.write({ jsonrpc: "2.0", method: "notifications/initialized" });
    })().catch((e) => {
      this.stop();
      throw e;
    }));
  }
  private write(m: unknown) {
    this.child?.stdin?.write(`${JSON.stringify(m)}\n`);
  }
  private request(method: string, params: unknown, ms: number) {
    const id = ++this.n;
    return new Promise<Record<string, unknown>>((yes, no) => {
      const t = setTimeout(() => (this.waits.delete(id), no(new Error("It gave no answer in time."))), ms);
      this.waits.set(id, { yes: (v) => (clearTimeout(t), yes(v)), no: (e) => (clearTimeout(t), no(e)) });
      this.write({ jsonrpc: "2.0", id, method, params });
    });
  }
  async ask(method: string, params: unknown, ms = 60_000): Promise<Record<string, unknown>> {
    if (this.idle) clearTimeout(this.idle);
    this.busy++;
    try {
      await this.start();
      return await this.request(method, params, ms);
    } finally {
      if (!--this.busy) {
        this.idle = setTimeout(() => this.stop(), IDLE_MS);
        this.idle.unref();
      }
    }
  }
  stop() {
    if (this.idle) clearTimeout(this.idle);
    const c = this.child;
    this.child = null;
    this.started = null;
    for (const w of this.waits.values()) w.no(new Error("It was closed."));
    this.waits.clear();
    if (!c?.pid || c.exitCode !== null) return;
    // (npx and the like start the real program under them: that one goes, too.)
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(c.pid), "/T", "/F"], { windowsHide: true, timeout: 5000 });
    else c.kill();
  }
}
const IDLE_MS = 5 * 60_000;

type Found = { from: AppView["from"]; via: "hub"; url: string; signIn: boolean } | { from: "server"; via: "own"; server: OwnServer } | { from: AppView["from"]; via: "claude"; app: ClaudeApp };

export function appsPort(hub: Hub, off: () => string[]): AppPort {
  const clients = new Map<string, { c: Client | Program }>();
  const kept = new Map<string, { at: number; tools: AppTool[] }>();
  /** Those that couldn't be reached the last time. */
  const failed = new Map<string, { at: number; why: string }>();
  const keyOf = (f: Found) => (f.via === "hub" ? f.url : f.via === "own" ? JSON.stringify(f.server) : "");

  const all = async (fresh = false): Promise<Map<string, Found>> => {
    const out = new Map<string, Found>();
    for (const [name, s] of Object.entries(hub.servers())) out.set(name, { from: "server", via: "hub", ...s });
    for (const [name, server] of Object.entries(hub.own?.() ?? {})) if (!out.has(name)) out.set(name, { from: "server", via: "own", server });
    const theirs = (await hub.claude?.list(fresh).catch(() => [])) ?? [];
    for (const app of theirs) {
      let name = app.name;
      for (let i = 1; out.has(name); i++) name = `${app.name} (Claude${i > 1 ? ` ${i}` : ""})`;
      out.set(name, { from: app.from, via: "claude", app });
    }
    // A server that has gone from your settings is closed.
    const used = new Set([...out.values()].map(keyOf));
    for (const [k, x] of clients) if (!used.has(k)) (x.c.stop(), clients.delete(k), kept.delete(k));
    return out;
  };
  const at = async (name: string): Promise<Found> => {
    if (off().includes(name)) throw new Error(`${name} is switched off for Percy.`);
    const f = (await all()).get(name);
    if (!f) throw new Error(`${name} isn’t connected.`);
    return f;
  };
  const clientOf = (name: string, f: Exclude<Found, { via: "claude" }>) => {
    const k = keyOf(f);
    let x = clients.get(k);
    if (!x) clients.set(k, (x = { c: f.via === "hub" ? new Client(f.url) : f.server.url ? new Client(f.server.url, f.server.http_headers) : new Program(f.server) }));
    return x.c;
  };
  /** What went wrong is kept for the list; a sign-in it needs is something else than a fault. */
  const noting = async <T>(name: string, run: () => Promise<T>): Promise<T> => {
    try {
      const r = await run();
      failed.delete(name);
      return r;
    } catch (e) {
      failed.set(name, { at: Date.now(), why: hideSecrets((e as Error).message.slice(0, 1000)).slice(0, 200) });
      throw e;
    }
  };
  const view = (name: string, f: Found): AppView => {
    const bad = failed.get(name);
    const state = off().includes(name) ? "off" : f.via === "hub" && f.signIn ? "sign-in" : f.via === "claude" ? f.app.state : bad ? (/needs a sign-in/.test(bad.why) && f.via === "hub" ? "sign-in" : "unavailable") : "on";
    const why = state === "unavailable" ? (f.via === "claude" ? f.app.why : bad?.why) : undefined;
    return { name, from: f.from, state, ...(why ? { why } : {}) };
  };
  const list = async (fresh = false) => [...(await all(fresh))].map(([n, f]) => view(n, f)).sort((a, b) => a.from.localeCompare(b.from) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));

  const toolsOf = async (name: string, f: Found, fresh = false): Promise<AppTool[]> => {
    if (f.via === "claude") return f.app.tools;
    const k = kept.get(keyOf(f));
    if (!fresh && k && Date.now() - k.at < KEEP_MS) return k.tools;
    return noting(name, async () => {
      const c = clientOf(name, f);
      const tools: AppTool[] = [];
      let cursor: unknown;
      for (let i = 0; i < 20; i++) {
        const r = await c.ask("tools/list", cursor ? { cursor } : {});
        tools.push(...toTools(r.tools));
        cursor = r.nextCursor;
        if (!cursor) break;
      }
      kept.set(keyOf(f), { at: Date.now(), tools });
      return tools;
    });
  };
  const port: AppPort = {
    list: () => list(),
    ...(hub.offer ? { offer: (words: string) => hub.offer!(words) } : {}),
    tools: async (name) => toolsOf(name, await at(name)),
    async call(name, tool, args) {
      const f = await at(name);
      const r = f.via === "claude" ? await hub.claude!.call(f.app.id ?? f.app.name, tool, args) : await clientOf(name, f).ask("tools/call", { name: tool, arguments: args }, CALL_MS);
      const parts = Array.isArray(r.content) ? (r.content as { type?: string; text?: string }[]) : [];
      const text = parts.map((p) => (p.type === "text" ? (p.text ?? "") : `[${p.type ?? "something"}]`)).join("\n") || (r.structuredContent ? JSON.stringify(r.structuredContent) : "");
      return { text: text || "(no answer)", isError: r.isError === true };
    },
    async check() {
      const found = await all(true);
      await Promise.all([...found].map(([n, f]) => (off().includes(n) || f.via === "claude" || (f.via === "hub" && f.signIn) ? null : toolsOf(n, f).catch(() => {}))));
      return list();
    },
    async again(name) {
      const f = (await all()).get(name);
      if (f?.via === "claude") await hub.claude!.reconnect(f.app.id ?? f.app.name).catch(() => {});
      else if (f) {
        clients.get(keyOf(f))?.c.stop();
        clients.delete(keyOf(f));
        failed.delete(name);
        await toolsOf(name, f, true).catch(() => {});
      }
      return list();
    },
    async signIn(name) {
      const f = (await all()).get(name);
      if (f?.via === "claude") return hub.claude!.signIn(f.app.id ?? f.app.name);
      if (f?.via === "hub" && hub.signIn) return hub.signIn(name);
      throw new Error("It has no sign-in here.");
    },
    stop() {
      for (const x of clients.values()) x.c.stop();
      clients.clear();
      hub.claude?.stop();
    },
  };
  return port;
}
export const CALL_MS = 120_000;
