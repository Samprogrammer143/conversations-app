// What only Claude Code can reach for Percy: the connectors of your Claude account (Gmail, Calendar …),
// and MCP servers with SSE or a sign-in of their own. One Claude Code runs for it with nothing else:
// no message is ever sent, so no model runs and nothing is used of your plan; its own request
// "mcp_call" uses a tool. It closes when he hasn't needed it for a while.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { McpServerStatus, Query, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { toTools } from "../../percy/apps.ts";
import { hideSecrets } from "../../percy/policy.ts";
import { query } from "../chat/sdk";
import type { ClaudeServer } from "../codex/mcp.ts";
import { log } from "../log";
import { CALL_MS, Shelf, type ClaudeApp, type ClaudeSide } from "./apps.ts";

const KEEP_MS = 10 * 60_000;
const IDLE_MS = 5 * 60_000;
const CONNECT_MS = 12_000;
/** What is known of them is used this long before it is asked for again, meanwhile. */
const KNOWN_MS = 6 * 60 * 60_000;
/** What their tools take is read again after this, or when there are new ones; and after a try that led nowhere, not before this. */
const FIELDS_MS = 7 * 24 * 60 * 60_000;
const FIELDS_AGAIN_MS = 6 * 60 * 60_000;
const FIELDS_LONGEST_MS = 60_000;
const ACCOUNT = /^claude\.ai\s+/i;
/** A plugin's server, as Claude Code names it: plugin:<plugin>:<server>. */
const PLUGIN = /^plugin:[^:]+:/;

/** Requests Claude Code answers that the SDK's types don't list. */
type More = Query & { request?(r: Record<string, unknown>): Promise<{ response?: Record<string, unknown> }>; mcpAuthenticate?(name: string): Promise<unknown> };

/** "claude.ai Gmail" → mcp__claude_ai_Gmail__search */
export const toolId = (server: string, tool: string) => `mcp__${server.replace(/[^a-zA-Z0-9_-]/g, "_")}__${tool}`;

/** What a tool takes and does, by its whole name: Claude Code's list of them leaves that out. */
export type Fields = Record<string, { description?: string; input: unknown }>;

export function toApps(list: McpServerStatus[], fields: Fields = {}): (ClaudeApp & { id: string })[] {
  return list.flatMap((s) => {
    if (!s || typeof s.name !== "string" || s.status === "disabled") return [];
    const account = (s.source ?? s.scope) === "claudeai" || ACCOUNT.test(s.name);
    // (What kind of server it is, as it says itself: whether it is a database, and which, is seen by that.)
    const kind = [...new Set([(s.serverInfo as { title?: unknown } | undefined)?.title, s.serverInfo?.name].filter((x): x is string => typeof x === "string" && !!x).map((x) => x.replace(/\s+/g, " ").slice(0, 60)))].join(", ");
    const tools = toTools((s.tools ?? []).map((t) => ({ name: t.name, description: t.description || fields[toolId(s.name, t.name)]?.description || `(${kind ? `Of the server ${JSON.stringify(kind)}. ` : ""}What it takes isn't listed: go by its name. If something is missing, its answer says what.)`, inputSchema: fields[toolId(s.name, t.name)]?.input ?? { type: "object" }, annotations: { readOnlyHint: t.annotations?.readOnly === true, destructiveHint: t.annotations?.destructive === true } })));
    const state = s.status === "connected" ? "on" : s.status === "needs-auth" ? "sign-in" : "unavailable";
    return [{ id: s.name, name: s.name.replace(ACCOUNT, "").replace(PLUGIN, ""), from: account ? "account" : "server", state, ...(state === "unavailable" ? { why: s.error?.slice(0, 200) || (s.status === "pending" ? "It hasn’t answered yet." : "It can’t be reached.") } : {}), tools }];
  });
}

/** The tools in a request as Claude Code would have sent it. */
export function fieldsIn(request: string): Fields {
  const o = JSON.parse(request) as { tools?: { name?: unknown; description?: unknown; input_schema?: unknown }[] };
  return Object.fromEntries((Array.isArray(o.tools) ? o.tools : []).flatMap((t) => (typeof t.name === "string" && t.name.startsWith("mcp__") && t.input_schema ? [[t.name, { ...(typeof t.description === "string" ? { description: t.description.slice(0, 2000) } : {}), input: t.input_schema }] as const] : [])));
}

async function* nothing(): AsyncGenerator<never> {
  await new Promise(() => {});
}

export function claudeApps(d: { claudePath: () => string | null; signedIn: () => Promise<boolean | null>; cwd: () => string; servers: () => Record<string, ClaudeServer>; connectors?: boolean; /** Where what is known of them is kept on this PC. */ file?: () => string | null }): ClaudeSide {
  const shelf = new Shelf<{ at: number; list: McpServerStatus[]; fields: Fields; fieldsAt: number; triedAt: number }>(d.file ?? (() => null));
  const had = () => shelf.get("claude");
  let q: More | null = null;
  let withServers = "";
  let kept: { at: number; apps: ReturnType<typeof toApps> } | null = null;
  let asking: Promise<ReturnType<typeof toApps>> | null = null;
  let idle: NodeJS.Timeout | null = null;
  const stop = () => {
    if (idle) clearTimeout(idle);
    idle = null;
    q?.close();
    q = null;
  };
  const used = () => {
    if (idle) clearTimeout(idle);
    idle = setTimeout(stop, IDLE_MS);
    idle.unref?.();
  };
  const envOf = (): Record<string, string | undefined> => {
    const env: Record<string, string | undefined> = { ...process.env, CLAUDE_SYNC_DISABLE: "1", ...(d.connectors === false ? { ENABLE_CLAUDEAI_MCP_SERVERS: "false" } : {}) };
    delete env.ELECTRON_RUN_AS_NODE;
    return env;
  };
  /**
   * What the tools take. Claude Code only says so to a model, so it is asked to write down the request it
   * would send, for a model that doesn't exist: nothing answers, and nothing is used of your plan. The
   * folder it writes that into is gone right after.
   */
  const readFields = async (): Promise<Fields> => {
    const exe = d.claudePath();
    if (!exe) return {};
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "percy-fields-"));
    let go = () => {};
    const ready = new Promise<void>((r) => (go = r));
    const one = async function* (): AsyncGenerator<SDKUserMessage> {
      await ready;
      yield { type: "user", message: { role: "user", content: "Say ok." }, parent_tool_use_id: null } as unknown as SDKUserMessage;
    };
    const env = { ...envOf(), ENABLE_TOOL_SEARCH: "false", CLAUDE_CODE_ENABLE_TELEMETRY: "1", OTEL_LOGS_EXPORTER: "none", OTEL_METRICS_EXPORTER: "none", OTEL_TRACES_EXPORTER: "none", OTEL_LOG_RAW_API_BODIES: `file:${dir}` };
    const s = query({ prompt: one(), options: { cwd: d.cwd(), pathToClaudeCodeExecutable: exe, model: "claude-no-such-model", settingSources: [], tools: [], mcpServers: d.servers() as never, persistSession: false, maxTurns: 1, permissionMode: "default", systemPrompt: "Say ok.", canUseTool: async () => ({ behavior: "deny", message: "Not here." }), env, stderr: () => {} } }) as More;
    const end = setTimeout(() => s.close(), FIELDS_LONGEST_MS);
    try {
      void (async () => {
        const until = Date.now() + CONNECT_MS;
        let list = await s.mcpServerStatus();
        while (Date.now() < until && (!list.length || list.some((x) => x.status === "pending"))) {
          await new Promise((r) => setTimeout(r, 400));
          list = await s.mcpServerStatus();
        }
      })().catch(() => {}).finally(go);
      for await (const m of s) if (m.type === "result") break;
      for (let i = 0; i < 10; i++) {
        const file = fs.readdirSync(dir).find((f) => f.endsWith(".request.json"));
        if (file) {
          try {
            return fieldsIn(fs.readFileSync(path.join(dir, file), "utf8"));
          } catch {}
        }
        await new Promise((r) => setTimeout(r, 200));
      }
      return {};
    } finally {
      clearTimeout(end);
      go();
      s.close();
      fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }, () => {});
    }
  };
  let reading = false;
  /** Once, in the background, when something about them isn't known or is old. */
  const learn = () => {
    const k = had();
    if (!k || reading || !d.file || d.connectors === false) return;
    const now = Date.now();
    const on = k.list.filter((s) => s.status === "connected").flatMap((s) => (s.tools ?? []).map((t) => toolId(s.name, t.name)));
    if (!on.length || now - k.triedAt < FIELDS_AGAIN_MS || (now - k.fieldsAt < FIELDS_MS && on.every((id) => k.fields[id]))) return;
    reading = true;
    void readFields()
      .catch((e: Error) => (log("percy", `what the account's apps take: ${e.message}`), {} as Fields))
      .then((f) => {
        const last = had() ?? k;
        const got = Object.keys(f).length > 0;
        shelf.set("claude", { ...last, triedAt: Date.now(), ...(got ? { fields: f, fieldsAt: Date.now() } : {}) });
        if (got && kept) kept = { at: kept.at, apps: toApps(last.list, f) };
      })
      .finally(() => (reading = false));
  };
  const open = async (): Promise<More> => {
    const servers = d.servers();
    const key = JSON.stringify(servers);
    if (q && key !== withServers) stop();
    used();
    if (q) return q;
    const exe = d.claudePath();
    if (!exe) throw new Error("Claude Code isn’t installed on this PC.");
    withServers = key;
    const env = envOf();
    const mine = query({ prompt: nothing(), options: { cwd: d.cwd(), pathToClaudeCodeExecutable: exe, settingSources: [], tools: [], mcpServers: servers as never, persistSession: false, permissionMode: "default", canUseTool: async () => ({ behavior: "deny", message: "Not here." }), env, stderr: (t: string) => log("percy", t.trim().slice(0, 300)) } }) as More;
    q = mine;
    // (Its messages are of no use, but its end is.)
    void (async () => {
      try {
        for await (const _ of mine);
      } catch {}
      if (q === mine) q = null;
    })();
    return mine;
  };
  const look = async () => {
    // Signed out (or a server alone isn't there): there is nothing to ask for.
    if (!Object.keys(d.servers()).length && (d.connectors === false || (await d.signedIn().catch(() => null)) === false)) return (kept = { at: Date.now(), apps: [] }).apps;
    const s = await open();
    const until = Date.now() + CONNECT_MS;
    let list = await s.mcpServerStatus();
    // (The connectors come a moment after it has started.)
    while (Date.now() < until && (!list.length || list.some((x) => x.status === "pending"))) {
      await new Promise((r) => setTimeout(r, 400));
      list = await s.mcpServerStatus();
    }
    used();
    const k = had();
    // (Only what is used of each: no address and no key of a server is written down.)
    const slim = list.map((x) => ({ name: x.name, status: x.status, source: x.source, scope: x.scope, serverInfo: x.serverInfo, tools: x.tools, ...(x.error ? { error: hideSecrets(x.error).slice(0, 200) } : {}) })) as McpServerStatus[];
    shelf.set("claude", { fields: {}, fieldsAt: 0, triedAt: 0, ...k, at: Date.now(), list: slim });
    learn();
    return (kept = { at: Date.now(), apps: toApps(list, k?.fields) }).apps;
  };
  const list = (fresh = false) => {
    if (kept && !fresh && Date.now() - kept.at < KEEP_MS) return Promise.resolve(kept.apps);
    return (asking ??= look()
      .catch((e: Error) => (log("percy", `the account's apps: ${e.message}`), kept?.apps ?? []))
      .finally(() => (asking = null)));
  };
  const idOf = async (name: string) => {
    const all = await list();
    return (all.find((a) => a.id === name) ?? all.find((a) => a.name === name))?.id ?? name;
  };
  return {
    list,
    known() {
      const k = had();
      if (!k || Date.now() - k.at > KNOWN_MS) void list();
      else learn();
      return kept?.apps ?? (k ? toApps(k.list, k.fields) : []);
    },
    async call(app, tool, args) {
      const id = await idOf(app);
      const s = await open();
      if (!s.request) throw new Error("This Claude Code can’t use its connected apps for Percy.");
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error("It gave no answer in time.")), CALL_MS)));
      try {
        const r = await Promise.race([s.request({ subtype: "mcp_call", tool: toolId(id, tool), arguments: args }), late]);
        return r.response ?? {};
      } catch (e) {
        // The app's own "no" is an answer: he can put it right.
        return { isError: true, content: [{ type: "text", text: (e as Error).message.slice(0, 2000) }] };
      } finally {
        clearTimeout(timer);
        used();
      }
    },
    async signIn(app) {
      const id = await idOf(app);
      const s = await open();
      if (!s.mcpAuthenticate) throw new Error("This Claude Code can’t start a sign-in from the app.");
      const r = (await s.mcpAuthenticate(id)) as { authUrl?: unknown } | undefined;
      return typeof r?.authUrl === "string" ? r.authUrl : null;
    },
    async reconnect(app) {
      const id = await idOf(app);
      await (await open()).reconnectMcpServer(id).catch(() => {});
      await list(true);
    },
    stop,
  };
}
