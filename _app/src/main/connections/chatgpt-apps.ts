// The apps connected in your ChatGPT account, through Codex: it lists their tools and carries a
// call by itself, so no model runs and none of your plan is used.

import { toTools, type AppTool } from "../../percy/apps";
import type { ClaudeApp, ClaudeSide } from "../percy/apps";
import { CALL_MS } from "../percy/apps";
import type { AppServer } from "../codex/rpc";
import { log } from "../log";

const SERVER = "codex_apps";
const KEEP_MS = 10 * 60_000;
/** ChatGPT's own parts, which only make sense inside it. */
const ITS_OWN = /^connector_openai_/;
const NAMES = new Set(["sites", "sound", "pets", "automations", "safety settings", "plugin management", "search service", "hotline"]);

type Status = { data?: { name?: string; tools?: Record<string, unknown> }[] };
type Tool = { name?: unknown; _meta?: { connector_id?: unknown; connector_name?: unknown } | null };

export function toChatGptApps(status: Status): ClaudeApp[] {
  const by = new Map<string, unknown[]>();
  for (const t of Object.values(status.data?.find((s) => s.name === SERVER)?.tools ?? {}) as Tool[]) {
    const id = t?._meta?.connector_id;
    const name = t?._meta?.connector_name;
    if (typeof id !== "string" || typeof name !== "string" || !name.trim() || ITS_OWN.test(id) || NAMES.has(name.toLowerCase())) continue;
    by.set(name, [...(by.get(name) ?? []), t]);
  }
  return [...by].map(([name, tools]) => ({ name, from: "account" as const, state: "on" as const, tools: toTools(tools) })).filter((a) => a.tools.length);
}

export interface CodexSide {
  get(): Promise<AppServer>;
  attach(threadId: string, h: { onNote: () => void; onRequest: (id: number | string, method: string, params: Record<string, unknown>, s: AppServer) => void }): void;
  detach(threadId: string): void;
}

export function chatGptApps(d: { codex: CodexSide; signedIn: () => Promise<boolean | null>; cwd: () => string }): ClaudeSide {
  let at: { server: AppServer; thread: string } | null = null;
  let kept: { at: number; apps: ClaudeApp[] } | null = null;
  let asking: Promise<ClaudeApp[]> | null = null;
  /** A thread of its own to ask in: nothing is ever said in it. */
  const open = async (fresh = false) => {
    const server = await d.codex.get();
    if (at && at.server === server && server.alive && !fresh) return at;
    const r = await server.request<{ thread?: { id?: string } }>("thread/start", { ephemeral: true, cwd: d.cwd(), sandbox: "read-only", approvalPolicy: "on-request" }, 60_000);
    if (!r.thread?.id) throw new Error("Codex gave no answer.");
    return (at = { server, thread: r.thread.id });
  };
  const look = async (fresh: boolean) => {
    if ((await d.signedIn().catch(() => null)) !== true) return (kept = { at: Date.now(), apps: [] }).apps;
    const { server, thread } = await open(fresh);
    const r = await server.request<Status>("mcpServerStatus/list", { threadId: thread, detail: "toolsAndAuthOnly" }, 60_000);
    return (kept = { at: Date.now(), apps: toChatGptApps(r) }).apps;
  };
  const list = (fresh = false) => {
    if (kept && !fresh && Date.now() - kept.at < KEEP_MS) return Promise.resolve(kept.apps);
    return (asking ??= look(fresh)
      .catch((e: Error) => (log("codex", `ChatGPT's apps: ${e.message}`), kept?.apps ?? []))
      .finally(() => (asking = null)));
  };
  return {
    list,
    async call(app, tool, args) {
      const { server, thread } = await open();
      // (Codex may ask whether the tool may run: whoever asked for it here was asked already.)
      d.codex.attach(thread, {
        onNote: () => {},
        onRequest: (id, method, params, s) => {
          const yes = method === "mcpServer/elicitation/request" && (params._meta as { codex_approval_kind?: unknown } | null)?.codex_approval_kind === "mcp_tool_call";
          if (method === "mcpServer/elicitation/request") s.respond(id, { action: yes ? "accept" : "decline", content: yes ? {} : null, _meta: null });
          else s.respondError(id, "Nobody is there to answer this request");
        },
      });
      try {
        return await server.request<Record<string, unknown>>("mcpServer/tool/call", { threadId: thread, server: SERVER, tool, arguments: args }, CALL_MS);
      } catch (e) {
        return { isError: true, content: [{ type: "text", text: `${app}: ${(e as Error).message.slice(0, 2000)}` }] };
      } finally {
        d.codex.detach(thread);
      }
    },
    // (Signing in is done in ChatGPT: the service opens its page.)
    signIn: async () => null,
    async reconnect() {
      await list(true);
    },
    stop() {
      at = null;
    },
  };
}
export type { AppTool };
