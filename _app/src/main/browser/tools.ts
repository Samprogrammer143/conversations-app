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
  { name: "browser_click", description: "Click an element by its number from browser_read (double: true to double-click, for what opens that way, such as a file in a list). The user sees a ring and a cursor on it. For a link, browser_open on its href does the same with less to check.", inputSchema: { type: "object", properties: { ref: { type: "number" }, double: { type: "boolean" } }, required: ["ref"] }, annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true } },
  { name: "browser_type", description: "Type text into a field by its number from browser_read, replacing what was there; submit presses Enter after. Password fields are refused: the app fills those in itself.", inputSchema: { type: "object", properties: { ref: { type: "number" }, text: { type: "string" }, submit: { type: "boolean" } }, required: ["ref", "text"] }, annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true } },
  { name: "browser_press", description: "Press a key in the page: Enter, Tab, Escape, Backspace, Delete, arrows, PageUp, PageDown, Home, End or Space.", inputSchema: { type: "object", properties: { key: { type: "string" } }, required: ["key"] }, annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true } },
  { name: "browser_scroll", description: "Scroll the page up or down by most of a screen.", inputSchema: { type: "object", properties: { direction: { type: "string", enum: ["up", "down"] } }, required: ["direction"] }, annotations: { readOnlyHint: true, openWorldHint: true } },
  { name: "browser_back", description: "Go back to the previous page in this chat's tab.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true } },
  { name: "browser_sign_in", description: "Sign in to the site in this chat's tab with the user's saved password: the app fills the sign-in form in and sends it (after the user confirms with Windows Hello or the approval card). You never see the password. Use it when the page asks you to sign in; if nothing is saved, ask the user to sign in.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true } },
  { name: "browser_upload", description: "Upload a file from this PC into the page: give the file field's number from browser_read, or the button that opens it (Attach, Upload, a drop area), and the file's full path. The user is always asked first. Files in folders of keys or sign-ins, and ones named like secrets (.env, .pem, keys), are refused.", inputSchema: { type: "object", properties: { ref: { type: "number" }, path: { type: "string", description: "The file's full path on this PC." } }, required: ["ref", "path"] }, annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true } },
  { name: "browser_click_at", description: "Click at a position on this tab's last screenshot (x, y in the screenshot's pixels), for what browser_read doesn't list (pop-up menus, canvases); double: true to double-click. Take a screenshot first. The same checks as browser_click apply to what's there.", inputSchema: { type: "object", properties: { x: { type: "number" }, y: { type: "number" }, double: { type: "boolean" } }, required: ["x", "y"] }, annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true } },
  { name: "browser_hover", description: "Move the pointer to a position on this tab's last screenshot (menus that open on hover). Take a screenshot first.", inputSchema: { type: "object", properties: { x: { type: "number" }, y: { type: "number" } }, required: ["x", "y"] }, annotations: { readOnlyHint: true, openWorldHint: true } },
  { name: "browser_drag", description: "Drag from one position on this tab's last screenshot to another (sliders, reordering). Take a screenshot first.", inputSchema: { type: "object", properties: { fromX: { type: "number" }, fromY: { type: "number" }, toX: { type: "number" }, toY: { type: "number" } }, required: ["fromX", "fromY", "toX", "toY"] }, annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true } },
  { name: "browser_run_script", description: "Run JavaScript in the page and get its result (the body of an async function: use return). Only if the user turned scripts on in Settings > Browser; never on pages with sign-in or payment fields, sites with a saved password, or payment and account pages; the user is always asked first and sees the script. Prefer the other tools.", inputSchema: { type: "object", properties: { script: { type: "string" } }, required: ["script"] }, annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true } },
  { name: "browser_screenshot", description: "See the page in this chat's tab as an image (when its text isn't enough).", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true, openWorldHint: true } },
] as const;

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

/** A chat's calls run one after another (a model calling tools in parallel can't interleave input). */
const queues = new Map<string, Promise<unknown>>();
const refused = (text: string) => ({ isError: true, content: [{ type: "text" as const, text }] });
export function runTool(pane: BrowserPane, key: string, owner: AgentOwner, name: string, args: Record<string, unknown>): Promise<{ content: Content[]; isError?: boolean }> {
  const run = (queues.get(key) ?? Promise.resolve()).then(() => owner.signal.aborted
    ? refused("This browser request was cancelled.")
    : runToolNow(pane, key, owner, name, args));
  const tail = run.catch(() => {});
  queues.set(key, tail);
  void tail.then(() => queues.get(key) === tail && queues.delete(key));
  return run;
}

/** Runs one tool for a chat; a refusal comes back as the tool's error text. */
async function runToolNow(pane: BrowserPane, key: string, owner: AgentOwner, name: string, args: Record<string, unknown>): Promise<{ content: Content[]; isError?: boolean }> {
  const text = (v: unknown): { content: Content[] } => ({ content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v) }] });
  const ref = () => {
    const value = args.ref;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 400)
      throw new AgentRefused("Use an element number returned by browser_read.");
    return value;
  };
  try {
    switch (name) {
      case "browser_open":
        if (typeof args.url !== "string" || args.url.length > 8000) return refused("Use a valid URL.");
        return text(await pane.agentOpen(key, owner, args.url));
      case "browser_read": {
        const r = await pane.agentRead(key, owner);
        return text(`${r.title}\n${r.url}\n\n${r.text}\n\nElements (ref, role, name):\n${JSON.stringify(r.items)}`);
      }
      case "browser_click":
        return text(await pane.agentClick(key, owner, ref(), args.double === true));
      case "browser_type":
        if (typeof args.text !== "string" || args.text.length > 10_000) return refused("Use up to 10,000 characters of text.");
        return text(await pane.agentType(key, owner, ref(), args.text, args.submit === true));
      case "browser_press":
        return text(await pane.agentKey(key, owner, String(args.key ?? "")));
      case "browser_scroll":
        await pane.agentScroll(key, owner, args.direction === "up" ? "up" : "down");
        return text("done");
      case "browser_back":
        return text(await pane.agentBack(key, owner));
      case "browser_sign_in":
        return text(await pane.agentSignIn(key, owner));
      case "browser_upload":
        if (typeof args.path !== "string" || !args.path || args.path.length > 1000) return refused("Give the file's full path.");
        return text(await pane.agentUpload(key, owner, ref(), args.path));
      case "browser_click_at":
        return text(await pane.agentClickAt(key, owner, Number(args.x), Number(args.y), args.double === true));
      case "browser_hover":
        return text(await pane.agentHover(key, owner, Number(args.x), Number(args.y)));
      case "browser_drag":
        return text(await pane.agentDrag(key, owner, { x: Number(args.fromX), y: Number(args.fromY) }, { x: Number(args.toX), y: Number(args.toY) }));
      case "browser_run_script":
        if (typeof args.script !== "string" || !args.script.trim() || args.script.length > 4000) return refused("Give a script of up to 4,000 characters (the user reads all of it before it runs).");
        return text(await pane.agentScript(key, owner, args.script));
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** Starts the server; owners(key) says which running chat owns a key. */
export async function startToolServer(pane: () => BrowserPane, owners: (key: string) => AgentOwner | null, version: string): Promise<ToolServer> {
  const secret = randomBytes(24).toString("base64url");
  const server = http.createServer((req, res) => {
    const respond = (status: number, body?: unknown) => {
      if (res.destroyed) return;
      res.writeHead(status, body === undefined ? {} : { "content-type": "application/json" });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };
    const address = server.address();
    const match = /^\/mcp\/([\w-]+)\/([\w-]{8,80})$/.exec(req.url ?? "");
    if (!address || typeof address !== "object" || req.headers.host !== "127.0.0.1:" + address.port || req.headers.origin || !match || match[1] !== secret)
      return respond(404);
    if (req.method !== "POST") return respond(405);
    const key = match[2];
    const disconnected = new AbortController();
    res.once("close", () => disconnected.abort());
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) req.destroy();
    });
    req.on("error", () => disconnected.abort());
    req.on("end", () => {
      const handle = async () => {
        const error = (id: unknown, code: number, message: string) => respond(200, { jsonrpc: "2.0", id, error: { code, message } });
        let message: unknown;
        try {
          message = JSON.parse(raw);
        } catch {
          return error(null, -32700, "Parse error");
        }
        if (!isRecord(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string")
          return error(null, -32600, "Invalid request");
        const { id, method } = message;
        if (id === undefined) return respond(202);
        if (id !== null && typeof id !== "number" && typeof id !== "string")
          return error(null, -32600, "Invalid request ID");
        const params = isRecord(message.params) ? message.params : {};
        const ok = (result: unknown) => respond(200, { jsonrpc: "2.0", id, result });
        switch (method) {
          case "initialize":
            return ok({ protocolVersion: typeof params.protocolVersion === "string" ? params.protocolVersion : "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "conversations-browser", version }, instructions: "This is the browser built into the Conversations app, shown beside this chat: it is the one the user means by \"the browser\". Use it for any web page unless the user names Chrome or Claude in Chrome. Saved sign-ins are filled in for you (browser_sign_in); you never see passwords. To be quick: read a page once and work from what it lists; open a link's href with browser_open rather than clicking it; a screenshot only when the text isn't enough; double-click (double: true) what opens that way, such as files in a list." });
          case "ping":
            return ok({});
          case "tools/list":
            return ok({ tools: TOOLS });
          case "tools/call": {
            if (typeof params.name !== "string" || (params.arguments !== undefined && !isRecord(params.arguments)))
              return error(id, -32602, "Invalid tool parameters");
            const owner = owners(key);
            if (!owner) return ok(refused("There is no active chat for this browser request."));
            const signal = AbortSignal.any([owner.signal, disconnected.signal]);
            const result = await runTool(pane(), key, { ...owner, signal }, params.name, params.arguments ?? {});
            return ok(signal.aborted ? refused("This browser request was cancelled.") : result);
          }
          default:
            return error(id, -32601, "Method not found");
        }
      };
      void handle().catch(() => respond(500));
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const port = (server.address() as { port: number }).port;
  return {
    urlFor: (key) => "http://127.0.0.1:" + port + "/mcp/" + secret + "/" + key,
    close: () => server.close(),
  };
}
