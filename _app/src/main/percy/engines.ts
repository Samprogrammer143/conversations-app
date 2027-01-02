// The models Percy thinks with, each locked down to his own tools: one turn, nothing saved, in an
// empty folder, without your settings, servers, keys, a shell, files or the web. If one reaches for
// anything else all the same, its turn is ended there.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { SDKMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { companyOfId } from "../../shared/models";
import { AcpProcess } from "../antigravity/acp";
import { agyInstall } from "../antigravity/locate";
import { agyCommand, agyLimitError, baseModel, toAcpServers } from "../antigravity/session";
import { mcpCallOf, pickOption, type AcpToolCall } from "../antigravity/steps";
import { query } from "../chat/sdk";
import { endedNormally, isAuthError, isLimitError } from "../chat/session";
import { codexInstall } from "../codex/locate";
import { codexOwnServers } from "../codex/mcp";
import { codexHub } from "../codex/server";
import { denyFor, limitError, yesTo } from "../codex/session";
import { log } from "../log";
import { PICTURE_TOKENS, type Brain, type Thought } from "./ports";
import { APPS_SERVER, PERCY_SERVER, type ToolHost } from "./server";

type Ask = Parameters<Brain["think"]>[0] & { url: string | null; /** Where the apps' own tools are. */ apps?: string | null; cwd: string };
const LONGEST_MS = 10 * 60_000;
/** However well it goes. */
const LONGEST_EVER_MS = 60 * 60_000;
/** Calls `stop` once it has taken too long: from the start, or from when something you asked for was last got done. */
export function tooLong(stop: () => void, moved?: () => number): () => void {
  const start = Date.now();
  let t: ReturnType<typeof setTimeout>;
  const look = () => {
    const left = Math.min(Math.max(start, moved?.() ?? 0) + LONGEST_MS, start + LONGEST_EVER_MS) - Date.now();
    if (left <= 0) return stop();
    t = setTimeout(look, left);
  };
  look();
  return () => clearTimeout(t);
}
/** Reading what a model has kept ready costs about a tenth. */
const tokensOf = (input: number, cached: number, output: number) => Math.round(input + cached / 10 + output);
interface Used {
  input_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
  output_tokens?: number;
}
const claudeTokens = (u: Used) => tokensOf((u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), u.cache_read_input_tokens ?? 0, u.output_tokens ?? 0);
const CAP = { kind: "cap" as const, message: "The day's cap is used up." };
const OTHER_TOOL = "It reached for a tool Percy doesn’t have, so its turn was ended.";
/**
 * Which of them can be shown a picture that a tool of his gives back. Tried for real
 * (test/percy-pictures.real.test.ts): Claude Code and Codex see it. Antigravity sees it most times, but
 * now and then reaches for its own read_file to open it, which ends its turn: so it gets none.
 */
export const PICTURES: Record<ReturnType<typeof companyOfId>, boolean> = { Anthropic: true, OpenAI: true, Google: false };
/**
 * Which of them can be given the pictures you send him with a message (not the same thing: these go in
 * with his question, the way each program's own chats send them, and no tool is asked for them). Tried
 * for real (test/percy-images.real.test.ts).
 */
export const SEES: Record<ReturnType<typeof companyOfId>, boolean> = { Anthropic: true, OpenAI: true, Google: true };
/** What a model that can't be given them is told in their place. */
const NOT_SEEN = "(They sent pictures with this, but the model you think with here can’t be shown them. Say so plainly, and answer what you can without them.)";

async function claude(a: Ask, claudePath: string | null): Promise<Thought> {
  if (!claudePath) return { text: null, tokens: 0, error: { kind: "missing", message: "Claude Code isn’t installed on this PC." } };
  const abort = new AbortController();
  const stop = () => abort.abort();
  a.signal.addEventListener("abort", stop, { once: true });
  const env: Record<string, string | undefined> = { ...process.env, CLAUDE_SYNC_DISABLE: "1", ENABLE_CLAUDEAI_MCP_SERVERS: "false", ...(a.apps ? { ENABLE_TOOL_SEARCH: "true" } : {}) };
  delete env.ELECTRON_RUN_AS_NODE;
  let text: string | null = null;
  let tokens = 0;
  let limit = false;
  let failed = false;
  /** Each reply's use, by its id: what is known of a turn that is ended early. */
  const uses = new Map<string, number>();
  const mine = (name: string) => name.startsWith(`mcp__${PERCY_SERVER}__`) || (!!a.apps && name.startsWith(`mcp__${APPS_SERVER}__`));
  // With pictures the question goes as Claude Code's chats send one: the pictures first, then the words.
  // (Its input then stays open until the answer is in: his tools are asked for over it.)
  let over = () => {};
  const answered = new Promise<void>((r) => (over = r));
  const withPictures = async function* (): AsyncGenerator<SDKUserMessage> {
    const content = [...(a.images ?? []).map((i) => ({ type: "image" as const, source: { type: "base64" as const, media_type: i.mediaType, data: i.data } })), { type: "text" as const, text: a.prompt }];
    yield { type: "user", message: { role: "user", content }, parent_tool_use_id: null } as unknown as SDKUserMessage;
    await answered;
  };
  const q = query({
    prompt: a.images?.length ? withPictures() : a.prompt,
    options: {
      cwd: a.cwd,
      pathToClaudeCodeExecutable: claudePath,
      model: a.model,
      permissionMode: "default",
      persistSession: false,
      settingSources: [],
      // (The apps' own tools are hundreds: only their names are there, and he looks up what he needs.)
      tools: a.apps ? ["ToolSearch"] : [],
      strictMcpConfig: true,
      systemPrompt: a.system,
      mcpServers: a.url ? { [PERCY_SERVER]: { type: "http" as const, url: a.url, alwaysLoad: true }, ...(a.apps ? { [APPS_SERVER]: { type: "http" as const, url: a.apps } } : {}) } : {},
      // (His tools have their own limits: this only ends a turn that goes round and round.)
      maxTurns: a.moved ? 500 : 120,
      abortController: abort,
      canUseTool: async (name, input) => (mine(name) ? { behavior: "allow", updatedInput: input } : { behavior: "deny", message: "You don't have that tool." }),
      env,
      stderr: (d: string) => log("percy", d.trim().slice(0, 300)),
    },
  });
  const inTime = tooLong(stop, a.moved);
  try {
    for await (const m of q as AsyncIterable<SDKMessage>) {
      if (m.type === "system" && m.subtype === "init") {
        // (Claude Code's own search over its tools' names is no tool of its own.)
        const extra = ((m as { tools?: string[] }).tools ?? []).filter((t) => !mine(t) && t !== "ToolSearch");
        if (extra.length) log("percy", `Claude Code offered more than Percy's tools: ${extra.join(", ")}`);
      } else if (m.type === "assistant") {
        failed = !!m.error;
        const w = m.message as { id?: string; usage?: Used };
        if (w.usage) uses.set(w.id ?? String(uses.size), claudeTokens(w.usage));
        tokens = [...uses.values()].reduce((x, y) => x + y, 0);
        if (a.most !== undefined && tokens > a.most) return { text: null, tokens, error: CAP };
        if (m.error === "rate_limit") limit = true;
        for (const b of m.message.content as { type: string; name?: string; text?: string }[]) {
          if (b.type === "text" && b.text?.trim() && !m.error) text = b.text;
          if (b.type === "tool_use" && b.name && !mine(b.name) && b.name !== "ToolSearch") return { text: null, tokens, error: { kind: "other", message: OTHER_TOOL } };
        }
      } else if (m.type === "result") {
        const u = (m as { usage?: Used }).usage;
        tokens = Math.max(tokens, u ? claudeTokens(u) : 0);
        const r = m as { subtype?: string; is_error?: boolean; result?: unknown; errors?: unknown; stop_reason?: string | null; api_error_status?: number | null; terminal_reason?: string };
        const words = typeof r.result === "string" ? r.result : "";
        if (r.subtype === "success" && (!r.is_error || (!limit && endedNormally(r, failed)))) return { text: words || text, tokens };
        const err = [words, ...(Array.isArray(r.errors) ? r.errors.map(String) : [])].filter(Boolean).join(" ");
        if (limit || isLimitError(err)) return { text: null, tokens, error: { kind: "limit", message: err } };
        return { text: null, tokens, error: isAuthError(err) ? { kind: "missing", message: "Claude is signed out." } : { kind: "other", message: err || "Claude stopped before answering." } };
      }
    }
    return { text: null, tokens, error: { kind: "other", message: "Claude stopped before answering." } };
  } catch (e) {
    const msg = (e as Error).message;
    return { text: null, tokens, error: a.signal.aborted ? { kind: "other", message: "Stopped." } : isLimitError(msg) ? { kind: "limit", message: msg } : isAuthError(msg) ? { kind: "missing", message: "Claude is signed out." } : { kind: "other", message: msg } };
  } finally {
    inTime();
    over();
    a.signal.removeEventListener("abort", stop);
    try {
      q.close();
    } catch {}
  }
}

/** Everything of Codex's that does or reads something beyond talking. */
const CODEX_OFF = ["shell_tool", "unified_exec", "unified_exec_tty", "shell_snapshot", "apps", "browser_use", "browser_use_external", "browser_use_full_cdp_access", "computer_use", "in_app_browser", "image_generation", "multi_agent", "plugins", "remote_plugin", "hooks", "goals", "view_image", "code_mode_host", "tool_suggest", "worktrees", "skill_mcp_dependency_install", "in_app_local_automation", "external_agent_memory_import"];
const CODEX_FINE = new Set(["userMessage", "agentMessage", "reasoning", "contextCompaction"]);

async function codex(a: Ask): Promise<Thought> {
  if (!codexHub.command && !codexInstall().path) return { text: null, tokens: 0, error: { kind: "missing", message: "Codex isn’t installed on this PC." } };
  const s = await codexHub.get();
  const acct = await s.request<{ account?: unknown }>("account/read", {}, 15_000).catch(() => ({ account: undefined }));
  if (acct.account === null) return { text: null, tokens: 0, error: { kind: "missing", message: "ChatGPT is signed out." } };
  let threadId = "";
  let turnId: string | null = null;
  let text: string | null = null;
  let tokens = 0;
  let settle: (t: Thought) => void = () => {};
  const done = new Promise<Thought>((r) => (settle = r));
  const interrupt = () => void (s.alive && threadId && turnId && s.request("turn/interrupt", { threadId, turnId }).catch(() => {}));
  let over = false;
  const stop = (message: string) => ((over = true), interrupt(), settle({ text: null, tokens, error: { kind: "other", message } }));
  const own = Object.fromEntries([...codexOwnServers(codexHub.env.CODEX_HOME ?? path.join(os.homedir(), ".codex"))].map((n) => [n, { enabled: false }]));
  const onStop = () => stop("Stopped.");
  const inTime = tooLong(() => stop("It took too long."), a.moved);
  a.signal.addEventListener("abort", onStop, { once: true });
  if (a.signal.aborted) onStop();
  try {
    if (over) return await done;
    const r = await s.request<{ thread?: { id?: string } }>("thread/start", {
      model: a.model,
      cwd: a.cwd,
      approvalPolicy: "on-request",
      sandbox: "read-only",
      ephemeral: true,
      baseInstructions: a.system,
      config: {
        features: Object.fromEntries(CODEX_OFF.map((f) => [f, false])),
        web_search: "disabled",
        project_doc_max_bytes: 0,
        mcp_servers: { ...own, ...(a.url ? { [PERCY_SERVER]: { url: a.url, tool_timeout_sec: 300 } } : {}) },
      },
    });
    threadId = r.thread?.id ?? "";
    if (!threadId) throw new Error("Codex didn’t start.");
    codexHub.attach(threadId, {
      onNote: (method, params) => {
        const from = params.threadId;
        if (typeof from === "string" && from !== threadId) return;
        const item = (params.item ?? null) as { type?: string; text?: string; server?: string } | null;
        if (method === "item/started" && item && !CODEX_FINE.has(String(item.type)) && !(item.type === "mcpToolCall" && item.server === PERCY_SERVER)) {
          log("percy", `Codex reached for ${item.type}${item.server ? ` (${item.server})` : ""}`);
          stop(OTHER_TOOL);
        } else if (method === "item/completed" && item?.type === "agentMessage" && item.text?.trim()) text = item.text.trim();
        else if (method === "thread/tokenUsage/updated") {
          const t = (params.tokenUsage as { total?: { inputTokens?: number; cachedInputTokens?: number; outputTokens?: number } } | undefined)?.total;
          if (t) tokens = tokensOf((t.inputTokens ?? 0) - (t.cachedInputTokens ?? 0), t.cachedInputTokens ?? 0, t.outputTokens ?? 0);
          if (a.most !== undefined && tokens > a.most) {
            interrupt();
            settle({ text: null, tokens, error: CAP });
          }
        } else if (method === "turn/completed") {
          const turn = (params.turn ?? {}) as { status?: string; error?: { message?: string } | null };
          const msg = turn.error?.message ?? "Codex couldn’t finish.";
          if (turn.status === "failed" || turn.status === "interrupted") settle({ text: null, tokens, error: limitError(msg) ? { kind: "limit", message: msg } : { kind: "other", message: msg } });
          else settle({ text, tokens });
        } else if (method === "app/exited") settle({ text: null, tokens, error: { kind: "other", message: "Codex stopped." } });
      },
      // Only a use of his own tools is ever let through.
      onRequest: (id, method, params) => {
        if (!s.alive) return;
        const yes = method === "mcpServer/elicitation/request" && params.serverName === PERCY_SERVER ? yesTo(method, params) : null;
        s.respond(id, yes ?? denyFor(method));
      },
      busy: () => true,
    });
    // (Stopped while it was starting: then it doesn't begin.)
    if (over) return await done;
    const t = await s.request<{ turn?: { id?: string } }>("turn/start", { threadId, input: [{ type: "text", text: a.prompt, text_elements: [] }, ...(a.images ?? []).map((i) => ({ type: "image", url: `data:${i.mediaType};base64,${i.data}` }))], model: a.model });
    turnId = t.turn?.id ?? null;
    if (over) interrupt();
    return await done;
  } catch (e) {
    const msg = (e as Error).message;
    return { text: null, tokens, error: limitError(msg) ? { kind: "limit", message: msg } : { kind: "other", message: msg } };
  } finally {
    inTime();
    a.signal.removeEventListener("abort", onStop);
    if (threadId) {
      codexHub.detach(threadId);
      if (s.alive) void s.request("thread/unsubscribe", { threadId }).catch(() => {});
    }
  }
}

async function gemini(a: Ask): Promise<Thought> {
  const o = agyCommand.override;
  const exe = o?.exe ?? agyInstall().path;
  if (!exe) return { text: null, tokens: 0, error: { kind: "missing", message: "Antigravity isn’t installed on this PC." } };
  const p = new AcpProcess(exe, o?.args ?? ["acp"], a.cwd, { ...process.env, ...(o?.env ?? {}) });
  let sessionId = "";
  let text = "";
  let last: string | null = null;
  let settle: (t: Thought) => void = () => {};
  const done = new Promise<Thought>((r) => (settle = r));
  const stop = (message: string) => {
    if (p.alive && sessionId) p.notify("session/cancel", { sessionId });
    settle({ text: null, tokens: about(), error: { kind: "other", message } });
  };
  const prompt = `[Pigeon app]\n${a.system}\nYou have only the tools of the "${PERCY_SERVER}" server. Never use another.\n\n${a.prompt}`;
  /** Where it doesn't say what it used: about four characters to a token, and once more for each tool it used. */
  const about = () => (sessionId ? Math.round(((prompt.length + text.length) / 4 + (a.images?.length ?? 0) * PICTURE_TOKENS) * (1 + calls.size)) : 0);
  const mine = (c: AcpToolCall) => mcpCallOf(c)?.server === PERCY_SERVER;
  const calls = new Map<string, AcpToolCall>();
  p.on("update", (sid: string, u: Record<string, unknown>) => {
    if (sid !== sessionId) return;
    if (u.sessionUpdate === "agent_message_chunk") {
      const id = typeof u.messageId === "string" ? u.messageId : null;
      if (id !== last) text = "";
      last = id;
      const c = u.content as { type?: string; text?: string } | undefined;
      if (c?.type === "text" && c.text) text += c.text;
    } else if (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") {
      const id = String(u.toolCallId ?? "");
      const c = { ...(calls.get(id) ?? {}), ...(u as AcpToolCall) };
      calls.set(id, c);
      if (c.kind && !mine(c)) {
        log("percy", `Gemini reached for ${c.name ?? c.kind}`);
        stop(OTHER_TOOL);
      }
    }
  });
  p.on("request", (id: number | string, method: string, params: Record<string, unknown>) => {
    if (method !== "session/request_permission") return p.respondError(id, "Not available");
    const options = (Array.isArray(params.options) ? params.options : []) as { optionId?: string; kind?: string }[];
    const optionId = pickOption(options, mine((params.toolCall ?? {}) as AcpToolCall) ? "allow" : "reject");
    p.respond(id, optionId ? { outcome: { outcome: "selected", optionId } } : { outcome: { outcome: "cancelled" } });
  });
  p.on("exit", () => settle({ text: null, tokens: about(), error: { kind: "other", message: "Antigravity stopped." } }));
  const onStop = () => stop("Stopped.");
  a.signal.addEventListener("abort", onStop, { once: true });
  const inTime = tooLong(() => stop("It took too long."), a.moved);
  try {
    await p.ready;
    const r = await p.request<{ sessionId?: string }>("session/new", { cwd: a.cwd, mcpServers: toAcpServers(a.url ? { [PERCY_SERVER]: { url: a.url } } : {}) }, 60_000);
    sessionId = r.sessionId ?? "";
    if (!sessionId) throw new Error("Antigravity didn’t start.");
    await p.request("session/set_mode", { sessionId, modeId: "default" }, 30_000).catch(() => {});
    await p.request("session/set_config_option", { sessionId, configId: "model", value: baseModel(a.model) }, 30_000);
    void p.request<{ usage?: { inputTokens?: number; outputTokens?: number } }>("session/prompt", { sessionId, prompt: [{ type: "text", text: prompt }, ...(a.images ?? []).map((i) => ({ type: "image", mimeType: i.mediaType, data: i.data }))] }, null).then(
      (x) => settle({ text: text.trim() || null, tokens: x?.usage ? tokensOf(x.usage.inputTokens ?? 0, 0, x.usage.outputTokens ?? 0) : about() }),
      (e: Error) => settle({ text: null, tokens: about(), error: { kind: agyLimitError(e.message) ? "limit" : "other", message: e.message } }),
    );
    return await done;
  } catch (e) {
    const msg = (e as Error).message;
    return { text: null, tokens: 0, error: { kind: /auth/i.test(msg) ? "missing" : "other", message: /auth/i.test(msg) ? "Google is signed out." : msg } };
  } finally {
    inTime();
    a.signal.removeEventListener("abort", onStop);
    p.close();
  }
}

export function engineBrain(d: { claudePath: () => string | null; dir: () => string; host: () => Promise<ToolHost> }): Brain {
  return {
    async think(a) {
      const cwd = d.dir();
      fs.mkdirSync(cwd, { recursive: true });
      const c = companyOfId(a.model);
      const turn = a.tools ? (await d.host()).open(a.tools, { pictures: PICTURES[c], apps: c === "Anthropic" }) : null;
      // (One that can't be given your pictures is told there were some, and so are you: see `unseen`.)
      const blind = !!a.images?.length && !SEES[c];
      const ask = { ...a, ...(blind ? { images: [], prompt: `${a.prompt}\n\n${NOT_SEEN}` } : {}), cwd, url: turn?.url ?? null, apps: turn?.apps ?? null };
      try {
        const r = await (c === "OpenAI" ? codex(ask) : c === "Google" ? gemini(ask) : claude(ask, d.claudePath()));
        return blind ? { ...r, unseen: true } : r;
      } finally {
        turn?.close();
      }
    },
  };
}
