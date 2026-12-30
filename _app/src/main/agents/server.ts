// The start_agent tool for models: a small MCP server (streamable HTTP) on this PC only
// (127.0.0.1), for Claude Code and Codex alike, as the browser's tools are. Each chat (and each
// agent that may start more) connects at /mcp/<secret>/<key>: the secret keeps other programs on
// this PC out, the key says which chat is asking. A start that waits for its agent can take many
// minutes, so a client that takes an event stream gets one, kept alive while it waits.

import http from "node:http";
import { randomBytes } from "node:crypto";
import { CONNECT_TOOL, PHONE_TOOL, START_TOOL, RESULT_TOOL } from "../../shared/agent-call";
import { agentResult, connectApp, hasKey, movesAtLimit, offersPhone, phoneApp, startAgent, startableModels, MAX_RUNNING, type ToolAnswer } from "./start";

export interface AgentToolServer {
  urlFor(key: string): string;
  close(): void;
}

const KEEP_ALIVE_MS = 15_000;

/** The tools, with the models that can be started now in the description (the app's own lists). */
export async function agentTools() {
  const models = await startableModels().catch(() => []);
  const list = models.length ? models.map((m) => `${m.label} (${m.value}, ${m.company})`).join(", ") : "none at the moment (Settings or sign-ins don't allow any)";
  return [
    {
      name: START_TOOL,
      description:
        `Start an agent on another model, Claude's or OpenAI's, to do a task in this chat's folder, and get its answer back. ` +
        `The agent runs headless with this chat's permission mode: it can read, run commands and change files as this chat could, and its steps ask the user when this chat's would. ` +
        `The user sees it in Pigeon's Agents panel and can stop it. Each agent uses its own company's plan. ` +
        `Use it when the user asks for another model, or when a second, independent model helps (a review, a second opinion, work in parallel). ` +
        (movesAtLimit() ? `An agent whose plan reaches its usage limit is moved to another company's matching model by Pigeon when it can be, so don't restart it yourself. If one of your own built-in sub-agents stops at a usage limit, you can give its task to another company's model here. ` : "") +
        `Models you can start now: ${list}. At most ${MAX_RUNNING} agents run at once in a chat. ` +
        `wait: true (the default) waits and returns the agent's last message, the files it changed and how long it took; false returns an id at once (get the answer later with ${RESULT_TOOL}).`,
      inputSchema: {
        type: "object",
        properties: {
          // Required, and one of the app's model ids now (its lists, as Settings allows), so a model
          // can't leave it out or guess; names are still accepted by the server.
          model: {
            type: "string",
            description: models.length ? `The model to start, by its id: ${models.map((m) => `${m.value} (${m.label}, ${m.company})`).join(", ")}.` : "The model to start, by its id or name.",
            ...(models.length ? { enum: models.map((m) => m.value) } : {}),
          },
          prompt: { type: "string", description: "The task in plain words, as the user would write it. The agent sees only this (unless context is \"chat\"), so say everything it needs." },
          wait: { type: "boolean", description: "true (default): wait for the agent and get its answer. false: run it in the background.", default: true },
          context: { type: "string", enum: ["prompt", "chat"], description: "\"prompt\" (default): the agent gets just the prompt. \"chat\": it also gets this whole chat, as a model switch would.", default: "prompt" },
          name: { type: "string", description: "Optional: a short name for the Agents panel (2 to 4 words, e.g. \"Stone texture\")." },
        },
        required: ["model", "prompt"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    {
      name: RESULT_TOOL,
      description: `The answer of an agent ${START_TOOL} started in the background (wait: false), or how it is getting on. wait: true waits until it finishes.`,
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", description: `The agent id ${START_TOOL} returned.` },
          wait: { type: "boolean", description: "Wait until the agent finishes (default false).", default: false },
        },
        required: ["id"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    {
      name: CONNECT_TOOL,
      description:
        `Ask the user to connect an app (Notion, Gmail, Linear, Figma and thousands more), or to sign in to one again. ` +
        `Pigeon shows a card in this chat; they sign in once, on the app's own page, and every model can use it. ` +
        `Use it when the task needs an app you have no tools for, or whose tools say it needs a sign-in, instead of explaining how to set it up. Not for apps nobody asked about.`,
      inputSchema: { type: "object", properties: { app: { type: "string", description: "The app's name, such as \"Notion\"." } }, required: ["app"], additionalProperties: false },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ...(offersPhone()
      ? [
          {
            name: PHONE_TOOL,
            description: "Show the user a button to get Pigeon's phone app (their chats on their Android phone; there is no iPhone app yet). Use it when they ask for Pigeon, or these chats, on their phone. It opens a code to scan and the steps, so don't explain them.",
            inputSchema: { type: "object", properties: {}, additionalProperties: false },
            annotations: { readOnlyHint: true, openWorldHint: false },
          },
        ]
      : []),
  ];
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

async function callTool(key: string, name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<ToolAnswer> {
  if (name === START_TOOL) return startAgent(key, args, signal);
  if (name === RESULT_TOOL) return agentResult(key, args, signal);
  if (name === CONNECT_TOOL) return connectApp(key, args.app);
  if (name === PHONE_TOOL && offersPhone()) return phoneApp(key);
  return { text: `No tool called ${name}`, isError: true };
}

export async function startAgentServer(version: string): Promise<AgentToolServer> {
  const secret = randomBytes(24).toString("base64url");
  const server = http.createServer((req, res) => {
    const address = server.address();
    const match = /^\/mcp\/([\w-]+)\/([\w-]{8,80})$/.exec(req.url ?? "");
    const plain = (status: number) => {
      if (res.destroyed) return;
      res.writeHead(status);
      res.end();
    };
    if (!address || typeof address !== "object" || req.headers.host !== "127.0.0.1:" + address.port || req.headers.origin || !match || match[1] !== secret) return plain(404);
    if (req.method !== "POST") return plain(405);
    const key = match[2];
    const stream = /text\/event-stream/.test(String(req.headers.accept ?? ""));
    const gone = new AbortController();
    res.once("close", () => {
      if (!res.writableFinished) gone.abort();
    });
    let keepAlive: NodeJS.Timeout | null = null;
    const respond = (body: unknown) => {
      if (keepAlive) clearInterval(keepAlive);
      if (res.destroyed) return;
      if (res.headersSent) {
        res.end(`event: message\ndata: ${JSON.stringify(body)}\n\n`);
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) req.destroy();
    });
    req.on("error", () => gone.abort());
    let rpcId: unknown = null;
    req.on("end", () => {
      const handle = async () => {
        const error = (id: unknown, code: number, message: string) => respond({ jsonrpc: "2.0", id, error: { code, message } });
        let message: unknown;
        try {
          message = JSON.parse(raw);
        } catch {
          return error(null, -32700, "Parse error");
        }
        if (!isRecord(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string") return error(null, -32600, "Invalid request");
        const { id, method } = message;
        rpcId = id ?? null;
        if (id === undefined) return plain(202);
        if (id !== null && typeof id !== "number" && typeof id !== "string") return error(null, -32600, "Invalid request ID");
        const params = isRecord(message.params) ? message.params : {};
        const ok = (result: unknown) => respond({ jsonrpc: "2.0", id, result });
        switch (method) {
          case "initialize":
            return ok({
              protocolVersion: typeof params.protocolVersion === "string" ? params.protocolVersion : "2025-06-18",
              capabilities: { tools: {} },
              serverInfo: { name: "conversations-agents", version },
              instructions: `Pigeon's tools for handing work to another model: ${START_TOOL} starts an agent on any model the app offers (Claude's through Claude Code, OpenAI's through Codex, Google's through Antigravity) in this chat's folder; ${RESULT_TOOL} gets the answer of one running in the background. ${CONNECT_TOOL} asks the user to connect an app (or to sign in to it again) with a card in this chat: when a task needs an app that isn't connected, or one that needs a sign-in, call it instead of explaining the steps.`,
            });
          case "ping":
            return ok({});
          case "tools/list":
            // Only for a chat (or agent) that has a key now.
            if (!hasKey(key)) return error(id, -32001, "There is no active chat for this address.");
            return ok({ tools: await agentTools() });
          case "tools/call": {
            if (typeof params.name !== "string" || (params.arguments !== undefined && !isRecord(params.arguments))) return error(id, -32602, "Invalid tool parameters");
            // A long wait: the answer comes on an event stream, with a comment now and then so
            // nothing between gives up on the connection.
            if (stream && !res.headersSent) {
              res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
              res.write(": started\n\n");
              keepAlive = setInterval(() => {
                if (!res.destroyed) res.write(": waiting\n\n");
              }, KEEP_ALIVE_MS);
            }
            const r = await callTool(key, params.name, params.arguments ?? {}, gone.signal);
            return ok({ content: [{ type: "text", text: r.text }], isError: r.isError });
          }
          default:
            return error(id, -32601, "Method not found");
        }
      };
      void handle().catch((e: Error) => {
        if (keepAlive) clearInterval(keepAlive);
        if (!res.headersSent) return plain(500);
        // The stream is open: the caller still gets an answer, as a JSON-RPC error.
        const body = { jsonrpc: "2.0", id: rpcId, error: { code: -32603, message: `Pigeon couldn't run the tool: ${e?.message ?? "unknown error"}` } };
        if (!res.destroyed) res.end(`event: message\ndata: ${JSON.stringify(body)}\n\n`);
      });
    });
  });
  // A wait can be long: no timeout on the request or the socket.
  server.requestTimeout = 0;
  server.timeout = 0;
  server.keepAliveTimeout = 60_000;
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
