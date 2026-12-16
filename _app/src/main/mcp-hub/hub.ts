// The app's MCP hub (Figma C9): one sign-in per web MCP server, kept on this PC and renewed here,
// used by Claude and Codex both. Each shared web server is given to them as this hub's local
// address; the hub passes their requests on with the sign-in added and streams the answers back.
// Sign-ins are sealed by the operating system (safeStorage) in the workspace's data folder, so a
// workspace's servers are signed in to once per PC, never copied between programs.
//
// Only this PC can reach it (127.0.0.1, the Host checked, no web page's Origin), and only with the
// run's secret in the path.

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { authorizeUrl, discover, exchange, refresh, register, type AuthServer, type Client, type Tokens } from "./oauth";

export interface Protector {
  available(): boolean;
  encrypt(plain: string): Buffer;
  decrypt(sealed: Buffer): string;
}

/** A web MCP server as Claude's settings give it. */
export interface HubServer {
  name: string;
  url: string;
  /** Headers its settings already send (a key someone pasted): passed on as they are. */
  headers?: Record<string, string>;
}

interface Saved {
  server: AuthServer;
  client: Client;
  tokens?: Tokens;
  scopes?: string[];
}

export type HubState = "signed-in" | "needs-sign-in" | "open";

const FILE = "mcp-hub.json";
const MAX_BODY = 10 * 1024 * 1024;
const SIGN_IN_MS = 10 * 60_000;
const PASS_REQUEST = ["content-type", "accept", "mcp-session-id", "mcp-protocol-version", "last-event-id"];
const PASS_RESPONSE = ["content-type", "mcp-session-id", "cache-control"];

export const serverId = (url: string) => createHash("sha256").update(url).digest("hex").slice(0, 20);

export class McpHub extends EventEmitter {
  private server: http.Server | null = null;
  private port = 0;
  private readonly secret = randomBytes(24).toString("base64url");
  private servers = new Map<string, HubServer>();
  /** Sign-ins started, by their state value: finished by the server's redirect back here. */
  private pending = new Map<string, { id: string; verifier: string; saved: Saved; timer: NodeJS.Timeout }>();
  /** What each server last said about signing in (a 401 with no sign-in, or one that stopped working). */
  private states = new Map<string, HubState>();

  constructor(
    private dataDir: () => string,
    private protector: Protector,
  ) {
    super();
  }

  async start(): Promise<void> {
    if (this.server) return;
    const server = http.createServer((req, res) => void this.handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(502, { "content-type": "application/json" });
      res.end();
    }));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    this.port = (server.address() as { port: number }).port;
    this.server = server;
  }

  stop() {
    this.server?.close();
    this.server = null;
  }

  /** Web servers shared between Claude and Codex (from Claude's settings), added as chats need them. */
  add(list: HubServer[]) {
    for (const s of list) this.servers.set(serverId(s.url), s);
  }

  list(): (HubServer & { id: string; state: HubState })[] {
    return [...this.servers.entries()].map(([id, s]) => ({ ...s, id, state: this.state(id) }));
  }

  /** A shared server by its name (and address, when two projects use one name for different servers). */
  byName(name: string, url?: string): (HubServer & { id: string }) | null {
    for (const [id, s] of this.servers) if (s.name === name && (!url || s.url === url)) return { ...s, id };
    return null;
  }

  /** The hub's address for a server, as Claude and Codex are given it. */
  urlFor(id: string): string | null {
    return this.server && this.servers.has(id) ? `http://127.0.0.1:${this.port}/hub/${this.secret}/${id}` : null;
  }

  state(id: string): HubState {
    const s = this.servers.get(id);
    if (!s) return "open";
    if (this.load()[s.url]?.tokens) return this.states.get(id) === "needs-sign-in" ? "needs-sign-in" : "signed-in";
    return this.states.get(id) ?? "open";
  }

  // ------------------------------------------------------------ sign-ins, sealed on this PC

  private file() {
    return path.join(this.dataDir(), FILE);
  }

  private load(): Record<string, Saved> {
    if (!this.protector.available()) return {};
    try {
      const raw = JSON.parse(fs.readFileSync(this.file(), "utf8")) as { v: number; servers: Record<string, string> };
      const out: Record<string, Saved> = {};
      for (const [url, sealed] of Object.entries(raw.servers ?? {})) {
        try {
          out[url] = JSON.parse(this.protector.decrypt(Buffer.from(sealed, "base64"))) as Saved;
        } catch {}
      }
      return out;
    } catch {
      return {};
    }
  }

  private save(url: string, saved: Saved | null) {
    if (!this.protector.available()) throw new Error("This PC can't keep sign-ins encrypted right now.");
    let raw: { v: number; servers: Record<string, string> } = { v: 1, servers: {} };
    try {
      raw = JSON.parse(fs.readFileSync(this.file(), "utf8"));
    } catch {}
    if (saved) raw.servers[url] = this.protector.encrypt(JSON.stringify(saved)).toString("base64");
    else delete raw.servers[url];
    fs.mkdirSync(this.dataDir(), { recursive: true });
    const tmp = `${this.file()}.${randomUUID()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(raw), { mode: 0o600 });
    fs.renameSync(tmp, this.file());
  }

  /** Starts a sign-in: the address of the server's own sign-in page (open it in the browser). */
  async signIn(name: string): Promise<{ url: string; callbackExpected: boolean }> {
    const s = this.byName(name);
    if (!s || !this.server) throw new Error(`${name} isn't shared through the app.`);
    const redirect = `http://127.0.0.1:${this.port}/hub/callback`;
    const known = this.load()[s.url];
    const found = await discover(s.url);
    // Registered again when the address it comes back to changed (a new run) or the sign-in server did.
    const client = known && known.client.redirect_uri === redirect && known.server.issuer === found.server.issuer ? known.client : await register(found.server, redirect);
    const saved: Saved = { server: found.server, client, tokens: known?.tokens, scopes: found.scopes };
    const p = authorizeUrl(found.server, client, s.url, found.scopes);
    for (const [state, old] of this.pending) if (old.id === s.id) (clearTimeout(old.timer), this.pending.delete(state));
    this.pending.set(p.state, { id: s.id, verifier: p.verifier, saved, timer: setTimeout(() => this.pending.delete(p.state), SIGN_IN_MS) });
    return { url: p.url, callbackExpected: true };
  }

  signOut(name: string) {
    const s = this.byName(name);
    if (!s) return;
    this.save(s.url, null);
    this.states.set(s.id, "needs-sign-in");
    this.emit("changed", s.name);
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
    const s = this.servers.get(job.id);
    const err = url.searchParams.get("error");
    if (err || !s) return page("Not signed in", "The server didn't sign you in. Try again from the MCP servers panel in Conversations.", 400);
    try {
      const tokens = await exchange(job.saved.server, job.saved.client, url.searchParams.get("code") ?? "", job.verifier, s.url);
      this.save(s.url, { ...job.saved, tokens });
      this.states.set(job.id, "signed-in");
      this.emit("changed", s.name);
      page(`Signed in to ${s.name.replace(/[<>&"]/g, "")}`, "Claude and Codex both use it now. You can close this tab.");
    } catch {
      page("Not signed in", "The server didn't finish the sign-in. Try again from the MCP servers panel in Conversations.", 400);
    }
  }

  // ------------------------------------------------------------ passing requests on

  private async freshToken(s: HubServer, force = false): Promise<string | null> {
    const saved = this.load()[s.url];
    if (!saved?.tokens) return null;
    const soon = saved.tokens.expires_at !== undefined && saved.tokens.expires_at < Date.now() + 60_000;
    if (!force && !soon) return saved.tokens.access_token;
    try {
      const tokens = await refresh(saved.server, saved.client, saved.tokens, s.url);
      this.save(s.url, { ...saved, tokens });
      return tokens.access_token;
    } catch {
      return force ? null : saved.tokens.access_token;
    }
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
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > MAX_BODY) return void res.writeHead(413).end();
      chunks.push(c as Buffer);
    }
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const send = async (token: string | null) => {
      const headers: Record<string, string> = { ...(s.headers ?? {}) };
      for (const h of PASS_REQUEST) {
        const v = req.headers[h];
        if (typeof v === "string") headers[h] = v;
      }
      if (token) headers.authorization = `Bearer ${token}`;
      return fetch(s.url + (url.search || ""), { method: req.method, headers, body: req.method === "GET" || req.method === "HEAD" ? undefined : body, redirect: "manual" });
    };
    let up = await send(await this.freshToken(s));
    if (up.status === 401) {
      await up.body?.cancel().catch(() => {});
      const again = await this.freshToken(s, true);
      up = again ? await send(again) : up;
      if (up.status === 401 || !again) {
        await up.body?.cancel().catch(() => {});
        if (this.states.get(m[2]) !== "needs-sign-in") {
          this.states.set(m[2], "needs-sign-in");
          this.emit("changed", s.name);
        }
        // No WWW-Authenticate: Claude and Codex mustn't start their own sign-in against the hub.
        res.writeHead(401, { "content-type": "application/json" });
        return void res.end(JSON.stringify({ error: "needs_sign_in", error_description: `Sign in to ${s.name} in Conversations' MCP servers panel.` }));
      }
    }
    if (this.states.get(m[2]) === "needs-sign-in" && up.ok) {
      this.states.set(m[2], "signed-in");
      this.emit("changed", s.name);
    }
    const out: Record<string, string> = {};
    for (const h of PASS_RESPONSE) {
      const v = up.headers.get(h);
      if (v) out[h] = v;
    }
    res.writeHead(up.status, out);
    if (!up.body) return void res.end();
    const reader = up.body.getReader();
    req.on("close", () => void reader.cancel().catch(() => {}));
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(Buffer.from(value));
    }
    res.end();
  }
}
