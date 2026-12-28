// A made-up web MCP server on this PC, for tests: /open answers anybody, /mcp wants a sign-in (it
// registers whoever asks, and its page says yes at once), /keyed wants the key "k-123"; and a
// made-up registry of apps at /registry.
import http from "node:http";

const TOOLS = [
  { name: "find_notes", description: "Finds notes. Give it words.", inputSchema: { type: "object", properties: { text: { type: "string" } } }, annotations: { readOnlyHint: true } },
  { name: "create_note", description: "Makes a note.", inputSchema: { type: "object", properties: { text: { type: "string" } } } },
];
export async function fakeWeb({ servers = [] } = {}) {
  const seen = { calls: [], auth: [], registered: 0, refreshed: 0, searches: [] };
  const good = new Set();
  let n = 0;
  /** Whose the sign-in is: another app's registration can't renew it. */
  let holder = "";
  let origin = "";
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", origin);
    let body = "";
    for await (const c of req) body += c;
    const send = (status, value, headers = {}) => (res.writeHead(status, { "content-type": "application/json", ...headers }), res.end(value === null ? "" : JSON.stringify(value)));
    if (url.pathname === "/registry") {
      const q = url.searchParams.get("search") ?? "";
      seen.searches.push(q);
      return send(200, { servers: servers.filter((s) => s.name.includes(q)).map((s) => ({ server: s })) });
    }
    if (["/mcp", "/open", "/keyed"].includes(url.pathname)) {
      const auth = req.headers.authorization ?? "";
      seen.auth.push(auth);
      if (url.pathname === "/mcp" && !good.has(auth.replace("Bearer ", ""))) return send(401, {}, { "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"` });
      if (url.pathname === "/keyed" && auth !== "Bearer k-123") return send(401, {});
      if (req.method !== "POST") return send(405, null);
      const m = JSON.parse(body);
      if (m.id === undefined) return send(202, null);
      if (m.method === "tools/call") seen.calls.push(m.params);
      const result = m.method === "initialize" ? { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "notes", version: "1" } } : m.method === "tools/list" ? { tools: TOOLS } : m.method === "tools/call" ? { content: [{ type: "text", text: `did ${m.params.name}` }] } : {};
      return send(200, { jsonrpc: "2.0", id: m.id, result });
    }
    if (url.pathname === "/.well-known/oauth-protected-resource/mcp") return send(200, { resource: `${origin}/mcp`, authorization_servers: [origin] });
    if (url.pathname === "/.well-known/oauth-authorization-server") {
      // (Only /mcp has a sign-in: asked for the others, it has nothing to say of them.)
      return send(200, { issuer: origin, authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token`, ...(server.closed ? {} : { registration_endpoint: `${origin}/register` }) });
    }
    if (url.pathname === "/register") return seen.registered++, send(201, { client_id: `c-${seen.registered}`, ...JSON.parse(body) });
    if (url.pathname === "/authorize") {
      const back = new URL(url.searchParams.get("redirect_uri"));
      back.searchParams.set("code", "code-1");
      back.searchParams.set("state", url.searchParams.get("state"));
      res.writeHead(302, { location: back.toString() });
      return res.end();
    }
    if (url.pathname === "/token") {
      const f = new URLSearchParams(body);
      if (f.get("grant_type") === "refresh_token") {
        // A refresh token works once: a second PC spending it again ends the sign-in.
        if (f.get("refresh_token") !== `ref-${n}` || f.get("client_id") !== holder) return good.clear(), send(400, { error: "invalid_grant" });
        seen.refreshed++;
      }
      holder = f.get("client_id") ?? "";
      n++;
      good.clear();
      good.add(`tok-${n}`);
      return send(200, { access_token: `tok-${n}`, refresh_token: `ref-${n}`, expires_in: 3600, token_type: "Bearer" });
    }
    send(404, {});
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${server.address().port}`;
  return { origin, seen, good, server, close: () => (server.closeAllConnections(), new Promise((r) => server.close(r))) };
}
