// The browser's tools for models: a small MCP server (streamable HTTP, JSON replies) on this PC
// only (127.0.0.1), for Claude Code and Codex alike. Each chat gets its own address,
// /mcp/<secret>/<chat key>: the secret keeps other programs on this PC out, the key says which
// chat is acting (its own tab, its glowing logo). Nothing here can read a password field or
// type into one.

import http from "node:http";
import { randomBytes } from "node:crypto";
import { AgentRefused, type AgentOwner, type BrowserPane } from "./pane";

export interface ToolServer {
  /** The address a chat's engine connects to. */
  urlFor(key: string): string;
  close(): void;
}

const TOOLS = [
  { name: "browser_open", description: "Open a web page in the user's built-in browser (beside the chat), in this chat's own tab. Signed in as the user on sites they use. Returns the page's title and address.", inputSchema: { type: "object", properties: { url: { type: "string", description: "An http or https address." } }, required: ["url"] }, annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true } },
  { name: "browser_read", description: "Read the page in this chat's tab: its text, and the links, buttons and fields on it, each with a number (ref) to use with browser_click and browser_type. Read again after the page changes.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true, openWorldHint: true } },
  { name: "browser_click", description: "Click an element by its number from browser_read. The user sees a ring and a cursor on it.", inputSchema: { type: "object", properties: { ref: { type: "number" } }, required: ["ref"] }, annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true } },
  { name: "browser_type", description: "Type text into a field by its number from browser_read, replacing what was there; submit presses Enter after. Password fields are refused: the app fills those in itself.", inputSchema: { type: "object", properties: { ref: { type: "number" }, text: { type: "string" }, submit: { type: "boolean" } }, required: ["ref", "text"] }, annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true } },
  { name: "browser_press", description: "Press a key in the page: Enter, Tab, Escape, Backspace, Delete, arrows, PageUp, PageDown, Home, End or Space.", inputSchema: { type: "object", properties: { key: { type: "string" } }, required: ["key"] }, annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true } },
  { name: "browser_scroll", description: "Scroll the page up or down by most of a screen.", inputSchema: { type: "object", properties: { direction: { type: "string", enum: ["up", "down"] } }, required: ["direction"] }, annotations: { readOnlyHint: true, openWorldHint: true } },
  { name: "browser_back", description: "Go back to the previous page in this chat's tab.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true, openWorldHint: true } },
  { name: "browser_screenshot", description: "See the page in this chat's tab as an image (when its text isn't enough).", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true, openWorldHint: true } },
] as const;

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

/** A chat's calls run one after another (a model calling tools in parallel can't interleave input). */
const queues = new Map<string, Promise<unknown>>();
export function runTool(pane: BrowserPane, key: string, owner: AgentOwner, name: string, args: Record<string, unknown>): Promise<{ content: Content[]; isError?: boolean }> {
  const run = (queues.get(key) ?? Promise.resolve()).then(() => runToolNow(pane, key, owner, name, args));
  const tail = run.catch(() => {});
  queues.set(key, tail);
  void tail.then(() => queues.get(key) === tail && queues.delete(key));
  return run;
}

/** Runs one tool for a chat; a refusal comes back as the tool's error text. */
async function runToolNow(pane: BrowserPane, key: string, owner: AgentOwner, name: string, args: Record<string, unknown>): Promise<{ content: Content[]; isError?: boolean }> {
  const text = (v: unknown): { content: Content[] } => ({ content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v) }] });
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : NaN);
  try {
    switch (name) {
      case "browser_open":
        return text(await pane.agentOpen(key, owner, String(args.url ?? "")));
      case "browser_read": {
        const r = await pane.agentRead(key, owner);
        return text(`${r.title}\n${r.url}\n\n${r.text}\n\nElements (ref, role, name):\n${JSON.stringify(r.items)}`);
      }
      case "browser_click":
        return text(await pane.agentClick(key, owner, num(args.ref)));
      case "browser_type":
        return text(await pane.agentType(key, owner, num(args.ref), String(args.text ?? "").slice(0, 10_000), args.submit === true));
      case "browser_press":
        await pane.agentKey(key, owner, String(args.key ?? ""));
        return text("done");
      case "browser_scroll":
        await pane.agentScroll(key, owner, args.direction === "up" ? "up" : "down");
        return text("done");
      case "browser_back":
        return text(await pane.agentBack(key, owner));
      case "browser_screenshot":
        return { content: [{ type: "image", data: await pane.agentScreenshot(key, owner), mimeType: "image/png" }] };
      default:
        return { content: [{ type: "text", text: `No tool called ${name}` }], isError: true };
    }
  } catch (e) {
    const msg = e instanceof AgentRefused ? e.message : `The browser couldn't do that: ${(e as Error).message}`;
    return { content: [{ type: "text", text: msg }], isError: true };
  }
}

/** Starts the server; owners(key) says which chat (and model) a key is, or null for none. */
export async function startToolServer(pane: () => BrowserPane, owners: (key: string) => AgentOwner | null, version: string): Promise<ToolServer> {
  const secret = randomBytes(24).toString("base64url");
  const server = http.createServer((req, res) => {
    const reply = (status: number, body?: unknown) => {
      res.writeHead(status, body === undefined ? {} : { "content-type": "application/json" });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };
    const m = /^\/mcp\/([\w-]+)\/([\w-]{8,80})$/.exec(req.url ?? "");
    // Only our own address, from this PC, with the secret.
    if (!m || m[1] !== secret || !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "")) return reply(404);
    if (req.method !== "POST") return reply(405);
    const key = m[2];
    let raw = "";
    req.on("data", (c) => {
      raw += c;
      if (raw.length > 1_000_000) req.destroy();
    });
    req.on("end", async () => {
      let msg: { id?: unknown; method?: string; params?: { name?: string; arguments?: Record<string, unknown>; protocolVersion?: string } };
      try {
        msg = JSON.parse(raw);
      } catch {
        return reply(400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      }
      const ok = (result: unknown) => reply(200, { jsonrpc: "2.0", id: msg.id, result });
      // Notifications get no answer.
      if (msg.id === undefined) return reply(202);
      switch (msg.method) {
        case "initialize":
          return ok({ protocolVersion: msg.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "conversations-browser", version }, instructions: "The user's built-in browser in the Conversations app, beside the chat. Prefer it to fetching pages: it is signed in as the user." });
        case "ping":
          return ok({});
        case "tools/list":
          return ok({ tools: TOOLS });
        case "tools/call": {
          const owner = owners(key);
          if (!owner) return ok({ content: [{ type: "text", text: "This chat isn't open in the app any more." }], isError: true });
          return ok(await runTool(pane(), key, owner, msg.params?.name ?? "", msg.params?.arguments ?? {}));
        }
        default:
          return reply(200, { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } });
      }
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const port = (server.address() as { port: number }).port;
  return {
    urlFor: (key) => `http://127.0.0.1:${port}/mcp/${secret}/${key}`,
    close: () => server.close(),
  };
}
