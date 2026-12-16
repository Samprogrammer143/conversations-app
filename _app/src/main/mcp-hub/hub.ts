// The app's MCP hub (Figma C9): one sign-in per web MCP server, kept on this PC and renewed here,
// used by Claude and Codex both. Each shared web server is given to them as this hub's local
// address; the hub passes their requests on with the sign-in added and streams the answers back
// (Node's own HTTP client: no time limit on a quiet stream, and the server's request ends when
// Claude or Codex hangs up). Sign-ins are sealed by the operating system (safeStorage) in the
// workspace's data folder, so a workspace's servers are signed in to once per PC, never copied
// between programs.
//
// Only this PC can reach it (127.0.0.1, the Host checked, no web page's Origin), and only with the
// run's secret in the path.

import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { log } from "../log";
import { authorizeUrl, discover, exchange, refresh, register, NoRegistration, type AuthServer, type Client, type Tokens } from "./oauth";

export interface Protector {
  available(): boolean;
  encrypt(plain: string): Buffer;
  decrypt(sealed: Buffer): string;
}

/** A web MCP server as Claude's settings give it. */
export interface HubServer {
  name: string;
  url: string;
  /** Headers its settings already send (none that sign in): passed on as they are. */
  headers?: Record<string, string>;
}

interface Saved {
  server: AuthServer;
  client: Client;
  tokens?: Tokens;
  scopes?: string[];
}
interface Stored {
  v: number;
  servers: Record<string, string>;
  /** Servers whose sign-in only lets apps registered by hand in: Claude and Codex sign in to them themselves. */
  direct?: string[];
}

export type HubState = "signed-in" | "needs-sign-in" | "open";

const FILE = "mcp-hub.json";
const MAX_BODY = 10 * 1024 * 1024;
const SIGN_IN_MS = 10 * 60_000;
const PASS_REQUEST = ["content-type", "accept", "mcp-session-id", "mcp-protocol-version", "last-event-id"];
const PASS_RESPONSE = ["content-type", "mcp-session-id", "cache-control", "location", "retry-after"];

/** A server under one name (the same address can be shared under two names: one sign-in for both). */
export const serverId = (name: string, url: string) => createHash("sha256").update(`${name}\u0000${url}`).digest("hex").slice(0, 20);

export class McpHub extends EventEmitter {
  private server: http.Server | null = null;
  private port = 0;
  private readonly secret = randomBytes(24).toString("base64url");
  private servers = new Map<string, HubServer>();
  /** Sign-ins started, by their state value: finished by the server's redirect back here. */
  private pending = new Map<string, { url: string; verifier: string; saved: Saved; timer: NodeJS.Timeout }>();
  /** What each server address last said about signing in. */
  private states = new Map<string, HubState>();
  /** One renewal at a time per server: a second would spend the same refresh token (and some servers then end the sign-in). */
  private renewing = new Map<string, Promise<string | null>>();

  constructor(
    private dataDir: () => string,
    private protector: Protector,
  ) {
    super();
  }

  async start(): Promise<void> {
    if (this.server) return;
    const server = http.createServer((req, res) =>
      void this.handle(req, res).catch(() => {
        if (!res.headersSent) res.writeHead(502, { "content-type": "application/json" });
        res.end();
      }),
    );
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    this.port = (server.address() as { port: number }).port;
    this.server = server;
  }

  stop() {
    this.server?.close();
    this.server = null;
  }

  /** Web servers shared between Claude and Codex (from Claude's settings), added as chats need them; not those that sign in their own way. */
  add(list: HubServer[]) {
    const direct = new Set(this.stored().direct ?? []);
    for (const s of list) if (!direct.has(s.url)) this.servers.set(serverId(s.name, s.url), s);
  }

  isDirect(url: string): boolean {
    return (this.stored().direct ?? []).includes(url);
  }

  get(id: string): (HubServer & { id: string }) | null {
    const s = this.servers.get(id);
    return s ? { ...s, id } : null;
  }

  /** The hub's address for a server, as Claude and Codex are given it. */
  urlFor(id: string): string | null {
    return this.server && this.servers.has(id) ? `http://127.0.0.1:${this.port}/hub/${this.secret}/${id}` : null;
  }

  /** The server a hub address is for (the panel tells them apart by the address a chat was given). */
  idOf(hubUrl: string): string | null {
    const m = /\/hub\/[\w-]+\/([a-f0-9]{20})$/.exec(hubUrl);
    return m && this.servers.has(m[1]) ? m[1] : null;
  }

  state(id: string): HubState {
    const s = this.servers.get(id);
    if (!s) return "open";
    const st = this.states.get(s.url);
    if (this.load()[s.url]?.tokens) return st === "needs-sign-in" ? "needs-sign-in" : "signed-in";
    return st ?? "open";
  }

  private setState(url: string, state: HubState) {
    if (this.states.get(url) === state) return;
    this.states.set(url, state);
    // Every name it's shared under connects again.
    for (const s of this.servers.values()) if (s.url === url) this.emit("changed", s.name);
  }

  // ------------------------------------------------------------ sign-ins, sealed on this PC

  private file() {
    return path.join(this.dataDir(), FILE);
  }

  private stored(): Stored {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file(), "utf8")) as Stored;
      return raw && typeof raw === "object" && raw.servers ? raw : { v: 1, servers: {} };
    } catch {
      return { v: 1, servers: {} };
    }
  }

  private load(): Record<string, Saved> {
    if (!this.protector.available()) return {};
    const out: Record<string, Saved> = {};
    for (const [url, sealed] of Object.entries(this.stored().servers)) {
      try {
        out[url] = JSON.parse(this.protector.decrypt(Buffer.from(sealed, "base64"))) as Saved;
      } catch {}
    }
    return out;
  }

  private write(change: (s: Stored) => void) {
    const raw = this.stored();
    change(raw);
    fs.mkdirSync(this.dataDir(), { recursive: true });
    const tmp = `${this.file()}.${randomUUID()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(raw), { mode: 0o600 });
    fs.renameSync(tmp, this.file());
  }

  private save(url: string, saved: Saved | null) {
    if (saved && !this.protector.available()) throw new Error("This PC can't keep sign-ins encrypted right now.");
    this.write((raw) => {
      if (saved) raw.servers[url] = this.protector.encrypt(JSON.stringify(saved)).toString("base64");
      else delete raw.servers[url];
    });
  }

  /** Starts a sign-in: the address of the server's own sign-in page (open it in the browser). */
  async signIn(id: string): Promise<{ url: string; callbackExpected: boolean }> {
    const s = this.servers.get(id);
    if (!s || !this.server) throw new Error("That server isn't shared through the app.");
    const redirect = `http://127.0.0.1:${this.port}/hub/callback`;
    const known = this.load()[s.url];
    const found = await discover(s.url);
    let client: Client;
    try {
      // Registered again only when the sign-in server changed or the address it comes back to did (a new run).
      client = known && known.client.redirect_uri === redirect && known.server.issuer === found.server.issuer ? known.client : await register(found.server, redirect);
    } catch (e) {
      if (!(e instanceof NoRegistration)) throw e;
      // Only apps registered by hand: Claude and Codex keep signing in to it themselves.
      this.write((raw) => (raw.direct = [...new Set([...(raw.direct ?? []), s.url])]));
      for (const [k, v] of this.servers) if (v.url === s.url) this.servers.delete(k);
      throw new Error(`${s.name} only lets apps it knows sign in, so Claude and Codex each sign in to it themselves. Start the chat again, then use Sign in.`);
    }
    const saved: Saved = { server: found.server, client, tokens: known?.tokens, scopes: found.scopes };
    const p = authorizeUrl(found.server, client, s.url, found.scopes);
    for (const [state, old] of this.pending) if (old.url === s.url) (clearTimeout(old.timer), this.pending.delete(state));
    this.pending.set(p.state, { url: s.url, verifier: p.verifier, saved, timer: setTimeout(() => this.pending.delete(p.state), SIGN_IN_MS) });
    return { url: p.url, callbackExpected: true };
  }

  signOut(id: string) {
    const s = this.servers.get(id);
    if (!s) return;
    const had = !!this.load()[s.url]?.tokens;
    this.save(s.url, null);
    this.renewing.delete(s.url);
    // A server that never needed signing in stays as it was.
    if (had) this.setState(s.url, "needs-sign-in");
  }

  private async callback(url: URL, res: http.ServerResponse) {
    const state = url.searchParams.get("state") ?? "";
    const job = this.pending.get(state);
    const page = (title: string, text: string, status = 200) => {
      res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      res.end(`<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:15px system-ui;margin:15vh auto;max-width:420px;text-align:center"><h1 style="font-size:20px">${title}</h1><p>${text}</p></body>`);
    };
    if (!job) return page("This sign-in has expired", "Start it again from the MCP servers panel in Conversations.", 400);
    this.pending.delete(state);
    clearTimeout(job.timer);
    const names = [...this.servers.values()].filter((s) => s.url === job.url).map((s) => s.name.replace(/[<>&"']/g, ""));
    if (url.searchParams.get("error") || !names.length) return page("Not signed in", "The server didn't sign you in. Try again from the MCP servers panel in Conversations.", 400);
    try {
      const tokens = await exchange(job.saved.server, job.saved.client, url.searchParams.get("code") ?? "", job.verifier, job.url);
      this.save(job.url, { ...job.saved, tokens });
      this.renewing.delete(job.url);
      this.states.delete(job.url);
      this.setState(job.url, "signed-in");
      page(`Signed in to ${names.join(", ")}`, "Claude and Codex both use it now. You can close this tab.");
    } catch (e) {
      log("mcp", `sign-in to ${new URL(job.url).host} didn't finish: ${(e as Error).message}`);
      page("Not signed in", "The server didn't finish the sign-in. Try again from the MCP servers panel in Conversations.", 400);
    }
  }

  // ------------------------------------------------------------ passing requests on

  /** The access token to send: renewed first when it's about to run out (or `force`: it just stopped working). One renewal at a time. */
  private token(url: string, force = false): Promise<string | null> {
    const saved = this.load()[url];
    if (!saved?.tokens) return Promise.resolve(null);
    const soon = saved.tokens.expires_at !== undefined && saved.tokens.expires_at < Date.now() + 60_000;
    if (!force && !soon) return Promise.resolve(saved.tokens.access_token);
    const running = this.renewing.get(url);
    if (running) return running;
    const used = saved.tokens.refresh_token;
    const job = (async () => {
      try {
        const tokens = await refresh(saved.server, saved.client, saved.tokens!, url);
        // Signed out or in again meanwhile: that sign-in stands, not this renewal.
        const now = this.load()[url];
        if (!now?.tokens || now.tokens.refresh_token !== used) return now?.tokens?.access_token ?? null;
        this.save(url, { ...now, tokens });
        return tokens.access_token;
      } catch {
        return force ? null : saved.tokens!.access_token;
      } finally {
        this.renewing.delete(url);
      }
    })();
    this.renewing.set(url, job);
    return job;
  }

  /** One request to the server itself, streamed; aborted when `signal` fires. */
  private upstream(s: HubServer, req: http.IncomingMessage, body: Buffer | undefined, token: string | null, signal: AbortSignal): Promise<http.IncomingMessage> {
    // The server's own address as set up (its query kept), plus anything Claude or Codex added.
    const target = new URL(s.url);
    const incoming = new URL(req.url ?? "/", "http://127.0.0.1");
    for (const [k, v] of incoming.searchParams) target.searchParams.set(k, v);
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(s.headers ?? {})) headers[k.toLowerCase()] = v;
    for (const h of PASS_REQUEST) {
      const v = req.headers[h];
      if (typeof v === "string") headers[h] = v;
    }
    if (token) headers.authorization = `Bearer ${token}`;
    if (body) headers["content-length"] = String(body.length);
    const client = target.protocol === "https:" ? https : http;
    return new Promise((resolve, reject) => {
      const r = client.request(target, { method: req.method, headers, signal }, resolve);
      r.on("error", reject);
      r.end(body);
    });
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.headers.host !== `127.0.0.1:${this.port}`) return void res.writeHead(404).end();
    // The server's sign-in page sends the browser back here (a plain navigation, so no Origin to check).
    if (url.pathname === "/hub/callback" && req.method === "GET") return this.callback(url, res);
    const m = /^\/hub\/([\w-]+)\/([a-f0-9]{20})$/.exec(url.pathname);
    if (req.headers.origin || !m || m[1] !== this.secret) return void res.writeHead(404).end();
    const s = this.servers.get(m[2]);
    if (!s) return void res.writeHead(404).end();
    // Claude or Codex hanging up ends the server's request too (a stream is never left open).
    const gone = new AbortController();
    res.on("close", () => gone.abort());
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > MAX_BODY) return void res.writeHead(413).end();
      chunks.push(c as Buffer);
    }
    const body = chunks.length && req.method !== "GET" && req.method !== "HEAD" ? Buffer.concat(chunks) : undefined;
    let up = await this.upstream(s, req, body, await this.token(s.url), gone.signal);
    if (up.statusCode === 401) {
      up.resume();
      const again = await this.token(s.url, true);
      if (again) up = await this.upstream(s, req, body, again, gone.signal);
      if (!again || up.statusCode === 401) {
        up.resume();
        // Only a request (not a GET stream some servers refuse anyway) says the sign-in is needed.
        if (req.method === "POST") this.setState(s.url, "needs-sign-in");
        // No WWW-Authenticate: Claude and Codex mustn't start their own sign-in against the hub.
        res.writeHead(401, { "content-type": "application/json" });
        return void res.end(JSON.stringify({ error: "needs_sign_in", error_description: `Sign in to ${s.name} in Conversations' MCP servers panel.` }));
      }
    }
    if (req.method === "POST" && (up.statusCode ?? 500) < 300 && this.states.get(s.url) === "needs-sign-in") this.setState(s.url, "signed-in");
    const out: Record<string, string> = {};
    for (const h of PASS_RESPONSE) {
      const v = up.headers[h];
      if (typeof v === "string") out[h] = v;
    }
    res.writeHead(up.statusCode ?? 502, out);
    // Streamed as it comes, at the pace Claude or Codex reads it.
    up.pipe(res);
    up.on("error", () => res.destroy());
  }
}
