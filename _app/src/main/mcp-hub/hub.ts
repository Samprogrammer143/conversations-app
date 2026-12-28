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
import { answer, type Bridge } from "../connections/bridge";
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
  /** When it was signed in, or renewed with a new refresh token: of two PCs' the later one counts. */
  at?: number;
}
/** Sign-ins as your other PCs have them (sealed with the saved passwords). */
export interface SharedSignIns {
  read(name: string): { value: string; at: number } | null;
  write(name: string, value: string | null): void;
  pull(): Promise<void>;
}
/** Its sign-in only lets apps registered by hand in. */
export class OnlyKnownApps extends Error {}
/** The address itself: what follows a # only tells one account's sign-in from another's. */
const plain = (url: string) => url.replace(/#.*$/, "");
interface Stored {
  v: number;
  servers: Record<string, string>;
  /** Servers whose sign-in only lets apps registered by hand in: Claude and Codex sign in to them themselves. */
  direct?: string[];
  /** Servers known to need a sign-in (so one that was never finished says so after a restart, too). */
  asks?: string[];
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

  /** Apps one of your accounts holds the sign-in of, answered here (connections/bridge.ts). */
  private bridges = new Map<string, Bridge>();

  constructor(
    private dataDir: () => string,
    private protector: Protector,
    private shared: SharedSignIns | null = null,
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

  /** An app an account of yours holds, under this name: its id here. */
  bridge(b: Bridge, via: string): string {
    const id = serverId(b.name, `bridge:${via}`);
    this.bridges.set(id, b);
    return id;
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
    return this.server && (this.servers.has(id) || this.bridges.has(id)) ? `http://127.0.0.1:${this.port}/hub/${this.secret}/${id}` : null;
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
    return st ?? (this.stored().asks?.includes(s.url) ? "needs-sign-in" : "open");
  }

  private setState(url: string, state: HubState) {
    if (this.states.get(url) === state) return;
    this.states.set(url, state);
    if (state === "needs-sign-in" && !this.stored().asks?.includes(url))
      try {
        this.write((raw) => (raw.asks = [...(raw.asks ?? []), url].slice(-300)));
      } catch {}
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

  private sharedName = (url: string) => `SIGNIN_${createHash("sha256").update(url).digest("hex").slice(0, 24)}`;
  private share(url: string, saved: Saved | null) {
    try {
      this.shared?.write(this.sharedName(url), saved ? JSON.stringify(saved) : null);
    } catch (e) {
      log("mcp", `a sign-in stays on this PC: ${(e as Error).message}`);
    }
  }
  /** What another PC of yours signed in to, or renewed since, is this one's too. */
  adopt(only?: string) {
    if (!this.shared || !this.protector.available()) return;
    const mine = this.load();
    for (const url of only ? [only] : new Set([...this.servers.values()].map((s) => s.url))) {
      try {
        const there = this.shared.read(this.sharedName(url));
        if (!there) continue;
        const saved = JSON.parse(there.value) as Saved;
        if (!saved?.tokens?.access_token || (saved.at ?? 0) <= (mine[url]?.at ?? 0)) continue;
        this.save(url, saved);
        this.states.delete(url);
        this.setState(url, "signed-in");
      } catch {}
    }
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
    const found = await discover(plain(s.url));
    let client: Client;
    try {
      // Registered again only when the sign-in server changed or the address it comes back to did (a new run).
      client = known && known.client.redirect_uri === redirect && known.server.issuer === found.server.issuer ? known.client : await register(found.server, redirect);
    } catch (e) {
      if (!(e instanceof NoRegistration)) throw e;
      // Only apps registered by hand: Claude and Codex keep signing in to it themselves.
      this.write((raw) => (raw.direct = [...new Set([...(raw.direct ?? []), s.url])]));
      for (const [k, v] of this.servers) if (v.url === s.url) this.servers.delete(k);
      throw new OnlyKnownApps(`${s.name} only lets apps it knows sign in, so Claude and Codex each sign in to it themselves. Start the chat again, then use Sign in.`);
    }
    const saved: Saved = { server: found.server, client, tokens: known?.tokens, scopes: found.scopes };
    const p = authorizeUrl(found.server, client, plain(s.url), found.scopes);
    for (const [state, old] of this.pending) if (old.url === s.url) (clearTimeout(old.timer), this.pending.delete(state));
    if (!known?.tokens) this.setState(s.url, "needs-sign-in");
    this.pending.set(p.state, { url: s.url, verifier: p.verifier, saved, timer: setTimeout(() => this.pending.delete(p.state), SIGN_IN_MS) });
    return { url: p.url, callbackExpected: true };
  }

  signOut(id: string) {
    const s = this.servers.get(id);
    if (!s) return;
    const had = !!this.load()[s.url]?.tokens;
    this.save(s.url, null);
    this.share(s.url, null);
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
    if (!job) return page("This sign-in has expired", "Start it again in Pigeon.", 400);
    this.pending.delete(state);
    clearTimeout(job.timer);
    const names = [...this.servers.values()].filter((s) => s.url === job.url).map((s) => s.name.replace(/[<>&"']/g, ""));
    if (url.searchParams.get("error") || !names.length) return page("Not signed in", "It didn't sign you in. Try again in Pigeon.", 400);
    try {
      const tokens = await exchange(job.saved.server, job.saved.client, url.searchParams.get("code") ?? "", job.verifier, plain(job.url));
      const saved = { ...job.saved, tokens, at: Date.now() };
      this.save(job.url, saved);
      this.share(job.url, saved);
      this.renewing.delete(job.url);
      this.states.delete(job.url);
      this.setState(job.url, "signed-in");
      page(`Signed in to ${names.join(", ")}`, "Your models can all use it now. You can close this tab and go back to Pigeon.");
    } catch (e) {
      log("mcp", `sign-in to ${new URL(job.url).host} didn't finish: ${(e as Error).message}`);
      page("Not signed in", "The sign-in didn't finish. Try again in Pigeon.", 400);
    }
  }

  // ------------------------------------------------------------ passing requests on

  /** The access token to send: renewed first when it's about to run out (or `force`: it just stopped working). One renewal at a time. */
  private token(url: string, force = false): Promise<string | null> {
    let saved = this.load()[url];
    if (!saved?.tokens) return Promise.resolve(null);
    const soon = saved.tokens.expires_at !== undefined && saved.tokens.expires_at < Date.now() + 60_000;
    if (!force && !soon) return Promise.resolve(saved.tokens.access_token);
    const running = this.renewing.get(url);
    if (running) return running;
    let used = saved.tokens.refresh_token;
    const job = (async () => {
      try {
        // Another PC of yours may have renewed it: then that one's is used, since a refresh token
        // spent twice can end the sign-in for both.
        if (this.shared?.read(this.sharedName(url))) {
          await this.shared.pull().catch(() => {});
          this.adopt(url);
          const newer = this.load()[url];
          if (newer?.tokens && newer.tokens.refresh_token !== used) {
            if (newer.tokens.access_token !== saved.tokens!.access_token && (newer.tokens.expires_at ?? Infinity) > Date.now() + 60_000) return newer.tokens.access_token;
            // (Whole: a sign-in belongs to the registration it was made with.)
            saved = newer;
            used = newer.tokens.refresh_token;
          }
        }
        const tokens = await refresh(saved.server, saved.client, saved.tokens!, plain(url));
        // Signed out or in again meanwhile: that sign-in stands, not this renewal.
        const now = this.load()[url];
        if (!now?.tokens || now.tokens.refresh_token !== used) return now?.tokens?.access_token ?? null;
        const renewed = { ...now, tokens, ...(tokens.refresh_token !== used ? { at: Date.now() } : {}) };
        this.save(url, renewed);
        // (One that keeps its refresh token serves every PC as it is.)
        if (tokens.refresh_token !== used) this.share(url, renewed);
        return tokens.access_token;
      } catch {
        return force ? null : saved!.tokens!.access_token;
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
    const target = new URL(plain(s.url));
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

  /** A message for an app one of your accounts holds. */
  private async carry(b: Bridge, req: http.IncomingMessage, res: http.ServerResponse) {
    if (req.method !== "POST") return void res.writeHead(req.method === "DELETE" ? 200 : 405, { allow: "POST" }).end();
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > MAX_BODY) return void res.writeHead(413).end();
      chunks.push(c as Buffer);
    }
    let said: unknown;
    try {
      said = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      return void res.writeHead(400).end();
    }
    const many = Array.isArray(said);
    const out = (await Promise.all((many ? (said as unknown[]) : [said]).map((m) => answer(b, m as never)))).filter((x) => x);
    if (!out.length) return void res.writeHead(202).end();
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(many ? out : out[0]));
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.headers.host !== `127.0.0.1:${this.port}`) return void res.writeHead(404).end();
    // The server's sign-in page sends the browser back here (a plain navigation, so no Origin to check).
    if (url.pathname === "/hub/callback" && req.method === "GET") return this.callback(url, res);
    const m = /^\/hub\/([\w-]+)\/([a-f0-9]{20})$/.exec(url.pathname);
    if (req.headers.origin || !m || m[1] !== this.secret) return void res.writeHead(404).end();
    const bridge = this.bridges.get(m[2]);
    if (bridge) return this.carry(bridge, req, res);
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
      let again = await this.token(s.url, true);
      if (again) up = await this.upstream(s, req, body, again, gone.signal);
      // (That may have been another PC's newer sign-in, run out as well: then it is renewed here.)
      if (again && up.statusCode === 401 && this.shared?.read(this.sharedName(s.url))) {
        up.resume();
        const last: string | null = await this.token(s.url, true);
        if (last && last !== again) up = await this.upstream(s, req, body, last, gone.signal);
        again = last;
      }
      if (!again || up.statusCode === 401) {
        up.resume();
        // Only a request (not a GET stream some servers refuse anyway) says the sign-in is needed.
        if (req.method === "POST") this.setState(s.url, "needs-sign-in");
        // No WWW-Authenticate: Claude and Codex mustn't start their own sign-in against the hub.
        res.writeHead(401, { "content-type": "application/json" });
        return void res.end(JSON.stringify({ error: "needs_sign_in", error_description: `Sign in to ${s.name} in Pigeon, under Settings > Connections.` }));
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
