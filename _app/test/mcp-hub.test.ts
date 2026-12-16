// The app's MCP hub (mcp-hub/hub.ts) against a pretend web MCP server with its own sign-in (all on
// 127.0.0.1): signing in once, passing requests on with the token, renewing it once however many
// ask, streaming (and ending the server's stream when the client hangs up), a server whose
// sign-in only lets known apps in, and refusing what isn't this PC's own.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { McpHub, serverId, type Protector } from "../src/main/mcp-hub/hub";

const protector = (): Protector => ({
  available: () => true,
  encrypt: (plain) => Buffer.from(`sealed:${Buffer.from(plain).toString("hex")}`),
  decrypt: (sealed) => Buffer.from(sealed.toString().slice(7), "hex").toString(),
});

let fake: http.Server;
let origin = "";
const seen: string[] = [];
let valid = new Set(["tok-1"]);
let refreshes = 0;
let streamOpen = false;
const seenQuery: string[] = [];

beforeAll(async () => {
  fake = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", origin);
    const body = await new Promise<string>((r) => {
      let b = "";
      req.on("data", (c) => (b += c));
      req.on("end", () => r(b));
    });
    const send = (status: number, value: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { "content-type": "application/json", ...headers });
      res.end(JSON.stringify(value));
    };
    if (url.pathname === "/mcp") {
      const auth = req.headers.authorization ?? "";
      seen.push(auth);
      if (!valid.has(auth.replace(/^Bearer /, ""))) return send(401, { error: "unauthorized" }, { "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"` });
      if (req.method === "GET") {
        // A stream the server keeps open (keepalives) until the client goes.
        streamOpen = true;
        res.on("close", () => (streamOpen = false));
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write("data: hello\n\n");
        return;
      }
      return send(200, { jsonrpc: "2.0", id: JSON.parse(body || "{}").id ?? null, result: { ok: true } }, { "mcp-session-id": "s-1" });
    }
    if (url.pathname === "/q") {
      seenQuery.push(url.search);
      return send(200, { jsonrpc: "2.0", id: 1, result: {} });
    }
    if (url.pathname === "/refuser") return send(401, {}, { "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/refuser"` });
    if (url.pathname === "/.well-known/oauth-protected-resource/refuser") return send(200, { authorization_servers: [`${origin}/as3`] });
    if (url.pathname === "/.well-known/oauth-authorization-server/as3") return send(200, { issuer: `${origin}/as3`, authorization_endpoint: `${origin}/as3/a`, token_endpoint: `${origin}/as3/t`, registration_endpoint: `${origin}/as3/register` });
    if (url.pathname === "/as3/register") return send(403, { error: "only known apps" });
    if (url.pathname === "/closed") return send(401, {}, { "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/closed"` });
    if (url.pathname === "/.well-known/oauth-protected-resource/mcp") return send(200, { resource: `${origin}/mcp`, authorization_servers: [origin], scopes_supported: ["read"] });
    if (url.pathname === "/.well-known/oauth-protected-resource/closed") return send(200, { resource: `${origin}/closed`, authorization_servers: [`${origin}/as2`] });
    if (url.pathname === "/.well-known/oauth-authorization-server") return send(200, { issuer: origin, authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token`, registration_endpoint: `${origin}/register` });
    if (url.pathname === "/.well-known/oauth-authorization-server/as2") return send(200, { issuer: `${origin}/as2`, authorization_endpoint: `${origin}/as2/authorize`, token_endpoint: `${origin}/as2/token` });
    if (url.pathname === "/register") return send(201, { client_id: "client-1", ...JSON.parse(body) });
    if (url.pathname === "/authorize") {
      const back = new URL(url.searchParams.get("redirect_uri")!);
      back.searchParams.set("code", "code-1");
      back.searchParams.set("state", url.searchParams.get("state")!);
      expect(url.searchParams.get("code_challenge_method")).toBe("S256");
      expect(url.searchParams.get("resource")).toBe(`${origin}/mcp`);
      res.writeHead(302, { location: back.toString() });
      return res.end();
    }
    if (url.pathname === "/token") {
      const form = new URLSearchParams(body);
      if (form.get("grant_type") === "authorization_code" && form.get("code") === "code-1" && form.get("code_verifier")) return send(200, { access_token: "tok-1", refresh_token: "ref-1", expires_in: 3600, token_type: "Bearer" });
      if (form.get("grant_type") === "refresh_token" && form.get("refresh_token") === "ref-1") {
        refreshes++;
        await new Promise((r) => setTimeout(r, 100));
        valid = new Set([`tok-r${refreshes}`]);
        // Rotated: the old refresh token works once.
        return send(200, { access_token: `tok-r${refreshes}`, refresh_token: `ref-${refreshes + 1}`, expires_in: 3600 });
      }
      return send(400, { error: "invalid_grant" });
    }
    send(404, {});
  });
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(fake.address() as { port: number }).port}`;
});
afterAll(() => fake.close());

describe("the MCP hub", () => {
  it("signs in once, passes requests on, renews once however many ask, streams, and keeps the sign-in sealed", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-"));
    const hub = new McpHub(() => dir, protector());
    await hub.start();
    hub.add([{ name: "fake", url: `${origin}/mcp` }]);
    const id = serverId("fake", `${origin}/mcp`);
    const hubUrl = hub.urlFor(id)!;
    const call = (headers: Record<string, string> = {}) =>
      fetch(hubUrl, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/list" }) });

    // Not signed in yet: the hub says so, without sending Claude or Codex off to sign in against it.
    const before = await call();
    expect(before.status).toBe(401);
    expect(before.headers.get("www-authenticate")).toBeNull();
    expect(hub.state(id)).toBe("needs-sign-in");

    // Sign in: the server's page sends the browser back to the hub, which finishes it.
    const started = await hub.signIn(id);
    const page = await fetch(started.url, { redirect: "manual" });
    const done = await fetch(page.headers.get("location")!);
    expect(await done.text()).toContain("Signed in to fake");
    expect(hub.state(id)).toBe("signed-in");

    const after = await call();
    expect(after.status).toBe(200);
    expect(after.headers.get("mcp-session-id")).toBe("s-1");
    expect(await after.json()).toMatchObject({ id: 7, result: { ok: true } });
    expect(seen.at(-1)).toBe("Bearer tok-1");

    // The token stops working while three requests are under way: renewed once (the refresh token is spent once).
    valid = new Set();
    const three = await Promise.all([call(), call(), call()]);
    expect(three.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(refreshes).toBe(1);
    expect(hub.state(id)).toBe("signed-in");

    // A stream: passed on as it comes, and the server's end closes when the client hangs up.
    const ac = new AbortController();
    const stream = await fetch(hubUrl, { headers: { accept: "text/event-stream" }, signal: ac.signal });
    expect(stream.headers.get("content-type")).toBe("text/event-stream");
    const reader = stream.body!.getReader();
    expect(Buffer.from((await reader.read()).value!).toString()).toContain("hello");
    expect(streamOpen).toBe(true);
    ac.abort();
    for (let i = 0; i < 40 && streamOpen; i++) await new Promise((r) => setTimeout(r, 50));
    expect(streamOpen).toBe(false);

    // Sealed on this PC: no token in the file as it is.
    const file = fs.readFileSync(path.join(dir, "mcp-hub.json"), "utf8");
    expect(file).not.toContain("tok-");
    expect(file).not.toContain("ref-");

    // A web page (it sends an Origin) or a wrong address gets nothing.
    expect((await call({ origin: "https://evil.example" })).status).toBe(404);
    expect((await fetch(hubUrl.replace(/\/hub\/[^/]+\//, "/hub/wrong-secret/"), { method: "POST" })).status).toBe(404);
    // A sign-in that wasn't started here can't be finished here.
    expect((await fetch(`${hubUrl.split("/hub/")[0]}/hub/callback?code=x&state=nope`)).status).toBe(400);

    hub.signOut(id);
    expect((await call()).status).toBe(401);
    hub.stop();
  });

  it("a server whose sign-in only lets known apps in is left to Claude and Codex to sign in to themselves", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-closed-"));
    const hub = new McpHub(() => dir, protector());
    await hub.start();
    hub.add([{ name: "closed", url: `${origin}/closed` }]);
    const id = serverId("closed", `${origin}/closed`);
    await expect(hub.signIn(id)).rejects.toThrow(/sign in to it themselves/);
    expect(hub.isDirect(`${origin}/closed`)).toBe(true);
    // One that refuses to register the app (403) is the same.
    hub.add([{ name: "refuser", url: `${origin}/refuser` }]);
    await expect(hub.signIn(serverId("refuser", `${origin}/refuser`))).rejects.toThrow(/sign in to it themselves/);
    expect(hub.isDirect(`${origin}/refuser`)).toBe(true);
    // The server's own address keeps its query, with what the client adds.
    hub.add([{ name: "q", url: `${origin}/q?profile=p1` }]);
    await fetch(hub.urlFor(serverId("q", `${origin}/q?profile=p1`))! + "?extra=1", { method: "POST", body: "{}" });
    expect(seenQuery.at(-1)).toBe("?profile=p1&extra=1");
    expect(hub.urlFor(id)).toBeNull();
    // Not taken through the hub again.
    hub.add([{ name: "closed", url: `${origin}/closed` }]);
    expect(hub.urlFor(id)).toBeNull();
    hub.stop();
  });
});
