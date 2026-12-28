// Asks an AI one question, with your own sign-in: Claude (tidy-claude.ts) or, where it isn't signed in
// or has reached its limit, ChatGPT through Codex or Gemini through Antigravity. Each answers in one
// turn that isn't kept as a chat, without tools, your settings or your servers; if one reaches for
// something all the same, its turn is ended there. (Antigravity keeps the question in its own list on
// this PC: it has no way to ask without.)

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { compareVersion, parseModel, type Company, type RankedModel } from "../shared/models";
import type { ModelChoice } from "../shared/types";
import { AcpProcess } from "./antigravity/acp";
import { agyAccount, agyInstall } from "./antigravity/locate";
import { agyModels } from "./antigravity/models";
import { agyCommand, agyLimitError, baseModel } from "./antigravity/session";
import { pickOption } from "./antigravity/steps";
import { codexInstall } from "./codex/locate";
import { codexOwnServers } from "./codex/mcp";
import { codexModels } from "./codex/models";
import { codexHub } from "./codex/server";
import { denyFor, limitError } from "./codex/session";
import { log } from "./log";

const LONGEST_MS = 5 * 60_000;
/** What each is called where its answer is shown. */
export const WHO: Record<Company, string> = { Anthropic: "Claude", OpenAI: "ChatGPT", Google: "Gemini" };

/** `missing`: not installed or not signed in here; `limit`: its plan has no room left now. */
export type Answer = { text: string } | { problem: string; kind: "missing" | "limit" | "other" };
export type Said = { text: string; who: string } | { problem: string };
type Engine = (system: string, prompt: string) => Promise<Answer>;

/** As able as Opus where there is one: a wrong guess about someone's work costs them more than the answer does. */
export function modelFor(company: Company, models: ModelChoice[]): string | null {
  const order = ["Strong", "Most capable", "Balanced", "Fastest", "Other"];
  const all = models.map(parseModel).filter((m): m is RankedModel => m?.company === company);
  all.sort((a, b) => order.indexOf(a.tier) - order.indexOf(b.tier) || compareVersion(a.version, b.version) || Number(!!a.variant) - Number(!!b.variant));
  return all[0]?.value ?? null;
}

const failed = (who: string, msg: string, limit: boolean): Answer => {
  log("projects", `asking ${who} failed: ${msg.slice(0, 300)}`);
  return limit ? { problem: `${who}’s usage limit is reached`, kind: "limit" } : { problem: msg === TOO_LONG ? `${who} took too long` : `${who} didn’t answer`, kind: "other" };
};
const TOO_LONG = "it took too long";
/** (Nothing of a project is in it: no instructions, no files.) */
const emptyFolder = (dir: string) => (fs.mkdirSync(dir, { recursive: true }), dir);

/** Everything of Codex's that does or reads something beyond talking. */
const CODEX_OFF = ["shell_tool", "unified_exec", "unified_exec_tty", "shell_snapshot", "apps", "browser_use", "browser_use_external", "browser_use_full_cdp_access", "computer_use", "in_app_browser", "image_generation", "multi_agent", "plugins", "remote_plugin", "hooks", "goals", "view_image", "code_mode_host", "tool_suggest", "worktrees", "skill_mcp_dependency_install", "in_app_local_automation", "external_agent_memory_import"];
const CODEX_TALK = new Set(["userMessage", "agentMessage", "reasoning", "contextCompaction"]);

export async function askCodex(dir: string, system: string, prompt: string): Promise<Answer> {
  if (!codexHub.command && !codexInstall().path) return { problem: "Codex isn’t installed here", kind: "missing" };
  let threadId = "";
  let hub: Awaited<ReturnType<typeof codexHub.get>> | null = null;
  let timer: NodeJS.Timeout | undefined;
  try {
    const s = (hub = await codexHub.get());
    const acct = await s.request<{ account?: unknown }>("account/read", {}, 15_000);
    if (!acct.account) return { problem: "ChatGPT isn’t signed in", kind: "missing" };
    const model = modelFor("OpenAI", await codexModels());
    if (!model) return failed("ChatGPT", "it has no models here", false);
    let turnId: string | null = null;
    let text = "";
    let settle: (a: Answer) => void = () => {};
    const done = new Promise<Answer>((r) => (settle = r));
    const stop = (why: string) => {
      if (s.alive && threadId && turnId) void s.request("turn/interrupt", { threadId, turnId }).catch(() => {});
      settle(failed("ChatGPT", why, false));
    };
    timer = setTimeout(() => stop(TOO_LONG), LONGEST_MS);
    const own = Object.fromEntries([...codexOwnServers(codexHub.env.CODEX_HOME ?? path.join(os.homedir(), ".codex"))].map((n) => [n, { enabled: false }]));
    const r = await s.request<{ thread?: { id?: string } }>("thread/start", {
      model,
      cwd: emptyFolder(dir),
      approvalPolicy: "on-request",
      sandbox: "read-only",
      ephemeral: true,
      baseInstructions: system,
      config: { features: Object.fromEntries(CODEX_OFF.map((f) => [f, false])), web_search: "disabled", project_doc_max_bytes: 0, mcp_servers: own },
    });
    threadId = r.thread?.id ?? "";
    if (!threadId) return failed("ChatGPT", "Codex didn’t start", false);
    codexHub.attach(threadId, {
      onNote: (method, params) => {
        if (typeof params.threadId === "string" && params.threadId !== threadId) return;
        const item = (params.item ?? null) as { type?: string; text?: string } | null;
        if (method === "item/started" && item && !CODEX_TALK.has(String(item.type))) stop(`it reached for ${item.type}`);
        else if (method === "item/completed" && item?.type === "agentMessage" && item.text?.trim()) text = item.text.trim();
        else if (method === "turn/completed") {
          const turn = (params.turn ?? {}) as { status?: string; error?: { message?: string } | null };
          const msg = turn.error?.message ?? "it couldn’t finish";
          if (turn.status === "failed" || turn.status === "interrupted" || !text) settle(failed("ChatGPT", msg, !!limitError(msg)));
          else settle({ text });
        } else if (method === "app/exited") settle(failed("ChatGPT", "Codex stopped", false));
      },
      onRequest: (id, method) => void (s.alive && s.respond(id, denyFor(method))),
      busy: () => true,
    });
    const t = await s.request<{ turn?: { id?: string } }>("turn/start", { threadId, input: [{ type: "text", text: prompt, text_elements: [] }], model });
    turnId = t.turn?.id ?? null;
    return await done;
  } catch (e) {
    const msg = (e as Error).message;
    return failed("ChatGPT", msg, !!limitError(msg));
  } finally {
    clearTimeout(timer);
    if (threadId) {
      codexHub.detach(threadId);
      if (hub?.alive) void hub.request("thread/unsubscribe", { threadId }).catch(() => {});
    }
  }
}

export async function askGemini(dir: string, system: string, prompt: string): Promise<Answer> {
  const o = agyCommand.override;
  const exe = o?.exe ?? agyInstall().path;
  if (!exe) return { problem: "Antigravity isn’t installed here", kind: "missing" };
  // (Asked first: a new session without a sign-in could open its page.)
  if (!o && !(await agyAccount()).signedIn) return { problem: "Google isn’t signed in", kind: "missing" };
  const model = o ? "gemini-carbon" : modelFor("Google", await agyModels());
  if (!model) return failed("Gemini", "it has no models here", false);
  const p = new AcpProcess(exe, o?.args ?? ["acp"], emptyFolder(dir), { ...process.env, ...(o?.env ?? {}) });
  let sessionId = "";
  let text = "";
  let last: string | null = null;
  let settle: (a: Answer) => void = () => {};
  const done = new Promise<Answer>((r) => (settle = r));
  const stop = (why: string) => {
    if (p.alive && sessionId) p.notify("session/cancel", { sessionId });
    settle(failed("Gemini", why, false));
  };
  p.on("update", (sid: string, u: Record<string, unknown>) => {
    if (sid !== sessionId) return;
    if (u.sessionUpdate === "agent_message_chunk") {
      const id = typeof u.messageId === "string" ? u.messageId : null;
      if (id !== last) text = "";
      last = id;
      const c = u.content as { type?: string; text?: string } | undefined;
      if (c?.type === "text" && c.text) text += c.text;
    } else if (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") stop(`it reached for ${String(u.name ?? u.kind ?? "a tool")}`);
  });
  p.on("request", (id: number | string, method: string, params: Record<string, unknown>) => {
    if (method !== "session/request_permission") return p.respondError(id, "Not available");
    const optionId = pickOption((Array.isArray(params.options) ? params.options : []) as { optionId: string; kind: string }[], "reject");
    p.respond(id, optionId ? { outcome: { outcome: "selected", optionId } } : { outcome: { outcome: "cancelled" } });
  });
  p.on("exit", () => settle(failed("Gemini", "Antigravity stopped", false)));
  const timer = setTimeout(() => stop(TOO_LONG), LONGEST_MS);
  try {
    await p.ready;
    const r = await p.request<{ sessionId?: string }>("session/new", { cwd: dir, mcpServers: [] }, 60_000);
    sessionId = r.sessionId ?? "";
    if (!sessionId) return failed("Gemini", "Antigravity didn’t start", false);
    await p.request("session/set_mode", { sessionId, modeId: "default" }, 30_000).catch(() => {});
    await p.request("session/set_config_option", { sessionId, configId: "model", value: baseModel(model) }, 30_000);
    void p.request("session/prompt", { sessionId, prompt: [{ type: "text", text: `[Pigeon app]\n${system}\n\n${prompt}` }] }, null).then(
      () => settle(text.trim() ? { text: text.trim() } : failed("Gemini", "it said nothing", false)),
      (e: Error) => settle(failed("Gemini", e.message, !!agyLimitError(e.message))),
    );
    return await done;
  } catch (e) {
    const msg = (e as Error).message;
    return /auth/i.test(msg) ? { problem: "Google isn’t signed in", kind: "missing" } : failed("Gemini", msg, !!agyLimitError(msg));
  } finally {
    clearTimeout(timer);
    p.close();
  }
}

/**
 * The first that answers. One that isn't here is passed over; one at its limit, or that
 * doesn't answer, hands on only while you let chats switch to another company's model. What is said when none
 * answers is about the first that is here.
 */
export async function askFirst(engines: [Company, Engine][], system: string, prompt: string, switches: () => boolean): Promise<Said> {
  let problem: string | null = null;
  for (const [company, ask] of engines) {
    const a = await ask(system, prompt);
    if ("text" in a) return { text: a.text, who: WHO[company] };
    if (a.kind === "missing") continue;
    problem ??= a.problem;
    if (!switches()) break;
  }
  return { problem: problem ?? "No AI is signed in here" };
}
