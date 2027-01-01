// Percy's tools for the model that thinks for him: a small MCP server on this PC only, like the one
// for start_agent. Each turn has an address of its own (a secret in the path), gone when it ends.

import http from "node:http";
import { randomBytes } from "node:crypto";
import type { Tools } from "./ports.ts";

export const PERCY_SERVER = "percy";
/** The connected apps' own tools, beside his. */
export const APPS_SERVER = "apps";

export interface ToolHost {
  /** An address for one turn; `close` ends it. `pictures` false: for a model that can't be shown one. */
  open(tools: Tools, how?: { pictures?: boolean; /** The apps' own tools stand beside his, at `apps`. */ apps?: boolean }): { url: string; /** The address of the apps' own tools, if he has them. */ apps: string | null; close(): void };
  stop(): void;
}
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** What a model that can't be shown a picture gets in its place. */
export const NO_PICTURE = "The model you think with here can’t be shown a picture. Read the page instead.";

export async function startToolHost(version: string): Promise<ToolHost> {
  const turns = new Map<string, { tools: Tools; pictures: boolean; apps: boolean }>();
  const server = http.createServer((req, res) => {
    const address = server.address();
    const plain = (status: number) => {
      if (res.destroyed) return;
      res.writeHead(status);
      res.end();
    };
    const [, key, beside] = /^\/mcp\/([\w-]{40,80})(\/apps)?$/.exec(req.url ?? "") ?? [];
    const turn = key ? turns.get(key) : undefined;
    const tools = beside && !turn?.apps ? undefined : turn?.tools;
    if (!address || typeof address !== "object" || req.headers.host !== `127.0.0.1:${address.port}` || req.headers.origin || !tools) return plain(404);
    if (req.method !== "POST") return plain(405);
    const stream = /text\/event-stream/.test(String(req.headers.accept ?? "")) && !/application\/json/.test(String(req.headers.accept ?? ""));
    const respond = (body: unknown) => {
      if (res.destroyed) return;
      res.writeHead(200, { "content-type": stream ? "text/event-stream" : "application/json" });
      res.end(stream ? `event: message\ndata: ${JSON.stringify(body)}\n\n` : JSON.stringify(body));
    };
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (d) => {
      raw += d;
      if (raw.length > 1_000_000) req.destroy();
    });
    req.on("error", () => {});
    req.on("end", () => {
      const handle = async () => {
        let m: unknown;
        try {
          m = JSON.parse(raw);
        } catch {
          return respond({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
        }
        if (!isRecord(m) || typeof m.method !== "string") return respond({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request" } });
        if (m.id === undefined) return plain(202);
        const id = typeof m.id === "string" || typeof m.id === "number" ? m.id : null;
        const ok = (result: unknown) => respond({ jsonrpc: "2.0", id, result });
        const params = isRecord(m.params) ? m.params : {};
        switch (m.method) {
          case "initialize":
            return ok({ protocolVersion: typeof params.protocolVersion === "string" ? params.protocolVersion : "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: beside ? APPS_SERVER : PERCY_SERVER, version } });
          case "ping":
            return ok({});
          case "tools/list":
            return ok({ tools: (beside ? await tools.apps!() : tools.list).map((t) => ({ name: t.name, description: (turn!.apps && t.withApps) || t.description, inputSchema: t.inputSchema, annotations: { readOnlyHint: t.readOnly, destructiveHint: false, openWorldHint: false } })) });
          case "tools/call": {
            if (typeof params.name !== "string") return respond({ jsonrpc: "2.0", id, error: { code: -32602, message: "Invalid tool parameters" } });
            // (The turn may have ended while this was on its way.)
            if (!turns.has(key!)) return plain(404);
            const r = await tools.call(params.name, isRecord(params.arguments) ? params.arguments : {});
            const pictures = r.images ?? [];
            // (A picture first, then what is said about it.)
            if (pictures.length && !turn!.pictures) return ok({ content: [{ type: "text", text: NO_PICTURE }], isError: true });
            return ok({ content: [...pictures.map((x) => ({ type: "image", data: x.data, mimeType: x.mimeType })), { type: "text", text: r.text }], isError: !!r.isError });
          }
          default:
            return respond({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } });
        }
      };
      void handle().catch(() => (res.headersSent ? res.end() : plain(500)));
    });
  });
  server.requestTimeout = 0;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => (server.off("error", reject), resolve()));
  });
  server.unref();
  const { port } = server.address() as { port: number };
  return {
    open(tools, how) {
      const key = randomBytes(32).toString("base64url");
      const apps = how?.apps === true && !!tools.apps;
      turns.set(key, { tools, pictures: how?.pictures !== false, apps });
      const url = `http://127.0.0.1:${port}/mcp/${key}`;
      return { url, apps: apps ? `${url}/apps` : null, close: () => void turns.delete(key) };
    },
    stop: () => {
      turns.clear();
      server.close();
      server.closeAllConnections?.();
    },
  };
}
