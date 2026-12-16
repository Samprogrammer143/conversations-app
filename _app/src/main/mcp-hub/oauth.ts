// Signing in to a web MCP server once, for Claude and Codex both (Figma C9): the MCP authorization
// flow (OAuth 2.1 with PKCE). The server says where its sign-in is (protected resource metadata),
// the app registers itself there (dynamic client registration), you sign in on the server's own
// page in your browser, and it comes back to the app on this PC (a loopback address). The app
// keeps the tokens and renews them; it never sees your password.

import { createHash, randomBytes } from "node:crypto";

export interface AuthServer {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
  /** For a server on this PC itself (tests): its sign-in may be on this PC too. */
  local?: boolean;
  scopes_supported?: string[];
}

export interface Client {
  client_id: string;
  client_secret?: string;
  redirect_uri: string;
}

export interface Tokens {
  access_token: string;
  refresh_token?: string;
  /** When the access token stops working (ms since 1970), if the server said. */
  expires_at?: number;
  token_type?: string;
  scope?: string;
}

const TIMEOUT = 15_000;
/** The server's sign-in only lets apps registered by hand in (no registration endpoint). */
export class NoRegistration extends Error {}
const local = (u: URL) => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname);
/** Addresses a server names for its sign-in: https only (plain http only for a server on this PC itself, as in tests). */
const https = (u: unknown, allowLocal = false): u is string => {
  if (typeof u !== "string") return false;
  try {
    const p = new URL(u);
    return p.protocol === "https:" ? !local(p) || allowLocal : allowLocal && p.protocol === "http:" && local(p);
  } catch {
    return false;
  }
};
const json = async (url: string, init: RequestInit | undefined, allowLocal: boolean) => {
  if (!https(url, allowLocal)) throw new Error(`${String(url).slice(0, 80)} isn't a secure address.`);
  // Never redirected somewhere the checks above didn't see.
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT), redirect: "error" });
  if (!res.ok) throw Object.assign(new Error(`${new URL(url).host} answered ${res.status}`), { status: res.status });
  return (await res.json()) as Record<string, unknown>;
};

/** `resource_metadata="…"` from a 401's WWW-Authenticate header. */
export function resourceMetadataUrl(header: string | null, allowLocal = false): string | null {
  const m = header && /resource_metadata="([^"]+)"/i.exec(header);
  return m && https(m[1], allowLocal) ? m[1] : null;
}

/** Where a server's sign-in lives: its protected resource metadata, then its authorization server's. */
export async function discover(serverUrl: string): Promise<{ server: AuthServer; scopes?: string[] }> {
  const url = new URL(serverUrl);
  // Addresses on this PC are followed only for a server that is itself on this PC.
  const allowLocal = local(url);
  let prm: Record<string, unknown> | null = null;
  // The server's own answer to an unsigned request names its metadata.
  try {
    const probe = await fetch(serverUrl, { redirect: "error", method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "Conversations", version: "1" } } }), signal: AbortSignal.timeout(TIMEOUT) });
    const named = resourceMetadataUrl(probe.headers.get("www-authenticate"), allowLocal);
    await probe.body?.cancel().catch(() => {});
    if (named) prm = await json(named, undefined, allowLocal).catch(() => null);
  } catch {}
  for (const candidate of [`${url.origin}/.well-known/oauth-protected-resource${url.pathname === "/" ? "" : url.pathname}`, `${url.origin}/.well-known/oauth-protected-resource`]) {
    if (prm) break;
    prm = await json(candidate, undefined, allowLocal).catch(() => null);
  }
  const issuer = Array.isArray(prm?.authorization_servers) && https(prm!.authorization_servers[0], allowLocal) ? (prm!.authorization_servers[0] as string) : url.origin;
  const is = new URL(issuer);
  const path = is.pathname === "/" ? "" : is.pathname.replace(/\/$/, "");
  let meta: Record<string, unknown> | null = null;
  for (const candidate of [`${is.origin}/.well-known/oauth-authorization-server${path}`, `${is.origin}/.well-known/openid-configuration${path}`, `${issuer.replace(/\/$/, "")}/.well-known/openid-configuration`]) {
    meta = await json(candidate, undefined, allowLocal).catch(() => null);
    if (meta) break;
  }
  if (!meta || !https(meta.authorization_endpoint, allowLocal) || !https(meta.token_endpoint, allowLocal)) throw new Error(`${url.host} doesn't say where to sign in, so it can't be signed in to from here.`);
  // The sign-in server must be the one named (RFC 8414): a different one could be anyone's.
  if (typeof meta.issuer === "string" && meta.issuer.replace(/\/$/, "") !== issuer.replace(/\/$/, "")) throw new Error(`${url.host}'s sign-in server doesn't match what it says it is, so it isn't used.`);
  const scopes = Array.isArray(prm?.scopes_supported) ? (prm!.scopes_supported as unknown[]).filter((s): s is string => typeof s === "string") : undefined;
  return {
    server: {
      issuer: typeof meta.issuer === "string" ? meta.issuer : issuer,
      authorization_endpoint: meta.authorization_endpoint as string,
      token_endpoint: meta.token_endpoint as string,
      registration_endpoint: https(meta.registration_endpoint, allowLocal) ? (meta.registration_endpoint as string) : undefined,
      local: allowLocal,
      scopes_supported: Array.isArray(meta.scopes_supported) ? (meta.scopes_supported as unknown[]).filter((s): s is string => typeof s === "string") : undefined,
    },
    scopes,
  };
}

/** Registers the app with the server's sign-in for this redirect address (each server keeps its own). */
export async function register(server: AuthServer, redirectUri: string): Promise<Client> {
  if (!server.registration_endpoint) throw new NoRegistration("This server needs an app to be set up with it by hand.");
  let r: Record<string, unknown>;
  try {
    r = await json(server.registration_endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ client_name: "Conversations", redirect_uris: [redirectUri], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }),
    }, !!server.local);
  } catch (e) {
    // Refused (only apps it knows): as good as no registration at all.
    const status = (e as { status?: number }).status;
    if (status && status >= 400 && status < 500) throw new NoRegistration(`The server refused to register the app (${status}).`);
    throw e;
  }
  if (typeof r.client_id !== "string") throw new NoRegistration("The server didn't register the app.");
  return { client_id: r.client_id, client_secret: typeof r.client_secret === "string" ? r.client_secret : undefined, redirect_uri: redirectUri };
}

export interface Pending {
  verifier: string;
  state: string;
  url: string;
}

/** The address of the server's own sign-in page, with a one-time check (PKCE) only this app can finish. */
export function authorizeUrl(server: AuthServer, client: Client, resource: string, scopes?: string[]): Pending {
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(16).toString("base64url");
  const u = new URL(server.authorization_endpoint);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("client_id", client.client_id);
  u.searchParams.set("redirect_uri", client.redirect_uri);
  u.searchParams.set("code_challenge", createHash("sha256").update(verifier).digest("base64url"));
  u.searchParams.set("code_challenge_method", "S256");
  u.searchParams.set("state", state);
  u.searchParams.set("resource", resource);
  const scope = scopes ?? server.scopes_supported;
  if (scope?.length) u.searchParams.set("scope", scope.join(" "));
  return { verifier, state, url: u.toString() };
}

async function token(server: AuthServer, client: Client, params: Record<string, string>): Promise<Tokens> {
  const body = new URLSearchParams({ ...params, client_id: client.client_id, ...(client.client_secret ? { client_secret: client.client_secret } : {}) });
  const r = await json(server.token_endpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body }, !!server.local);
  if (typeof r.access_token !== "string") throw new Error("The server didn't give a token.");
  return {
    access_token: r.access_token,
    refresh_token: typeof r.refresh_token === "string" ? r.refresh_token : undefined,
    expires_at: typeof r.expires_in === "number" && r.expires_in > 0 ? Date.now() + r.expires_in * 1000 : undefined,
    token_type: typeof r.token_type === "string" ? r.token_type : undefined,
    scope: typeof r.scope === "string" ? r.scope : undefined,
  };
}

export const exchange = (server: AuthServer, client: Client, code: string, verifier: string, resource: string) =>
  token(server, client, { grant_type: "authorization_code", code, redirect_uri: client.redirect_uri, code_verifier: verifier, resource });

/** A new access token from the refresh token (some servers send a new refresh token too). */
export async function refresh(server: AuthServer, client: Client, tokens: Tokens, resource: string): Promise<Tokens> {
  if (!tokens.refresh_token) throw new Error("The sign-in ran out: sign in again.");
  const next = await token(server, client, { grant_type: "refresh_token", refresh_token: tokens.refresh_token, resource });
  return { ...next, refresh_token: next.refresh_token ?? tokens.refresh_token };
}
