// An agent on one of OpenAI's models: a thread of its own on the app's Codex app server, not
// saved (ephemeral), with one turn: the prompt. Its approvals ask on the chat's card, in the
// chat's mode; its items are reported step by step for the Agents panel; its last message is
// the answer.

import os from "node:os";
import path from "node:path";
import { CodexHub, codexHub } from "../codex/server";
import { agentSide } from "../servers/side";
import { onServerNote } from "../servers/run";
import { codexInstall } from "../codex/locate";
import { yesTo, codexPolicy, codexSharing, decisionFor, denyFor, filesOf, insideFolder, limitError, SERVER_INSTRUCTIONS, sharedInstructions, threadConfig, turnPolicy } from "../codex/session";
import { historyFor, readEntries, unwrapShell } from "../codex/history";
import { itemFailed, stepOf } from "../codex/steps";
import { codexOwnServers, sharedServers, withoutOwn } from "../codex/mcp";
import { throughHub } from "../mcp-hub";
import { classifyCommand } from "../chat/destructive";
import { AGENTS_SERVER, shortName } from "../../shared/agent-call";
import type { Decision } from "../validate";
import { log } from "../log";
import { AGENT_NOTE, type Engine, type EngineOutcome } from "./start";

/** How long Codex lets a call to the agents' tool run (a start that waits can take a while). */
export const AGENT_TOOL_TIMEOUT_SEC = 4 * 60 * 60;

export function codexEngine(): Engine {
  return (a) => {
    let stopped = false;
    let threadId: string | null = null;
    let turnId: string | null = null;
    let server: Awaited<ReturnType<typeof codexHub.get>> | null = null;
    let settle: ((o: EngineOutcome) => void) | null = null;
    let answer: string | null = null;
    const who = shortName(a.model.label);
    const side = agentSide(a.cwd);
    const { remote, folder, at } = side;
    // On the chat's server: a Codex of its own there.
    const hub = remote ? new CodexHub(() => side.start("codex")) : codexHub;
    const asks = new Set<AbortController>();
    const changes = new Map<string, string[]>();
    const seen = new Set<string>();

    const end = (o: EngineOutcome) => {
      const s = settle;
      settle = null;
      s?.(o);
    };

    const onNote = (method: string, params: Record<string, unknown>) => {
      // Only the agent's own thread: its own sub-agents' threads (Codex's multi-agent work) reach
      // these handlers too, and their turns and messages aren't the agent's.
      const thread = params.thread as { id?: unknown } | undefined;
      const from = typeof params.threadId === "string" ? params.threadId : typeof thread?.id === "string" ? thread.id : null;
      if (threadId && from && from !== threadId) return;
      const item = (params.item ?? null) as Record<string, unknown> | null;
      if (method === "turn/started") {
        const t = params.turn as { id?: string } | undefined;
        if (t?.id && !turnId) turnId = t.id;
        if (stopped && turnId) void interrupt();
      } else if (method === "item/started" && item) {
        if (item.type === "fileChange") changes.set(String(item.id ?? ""), filesOf(item));
        const s = stepOf(item, at);
        if (s && !seen.has(s.id)) {
          seen.add(s.id);
          a.events.step(s);
        }
        if (item.type === "reasoning") a.events.line("Thinking");
      } else if (method === "item/completed" && item) {
        if (item.type === "agentMessage") {
          const text = String(item.text ?? "").trim();
          if (text) answer = text;
          return;
        }
        const s = stepOf(item, at);
        if (!s) return;
        if (!seen.has(s.id)) {
          seen.add(s.id);
          a.events.step(s);
        }
        const failed = itemFailed(item);
        a.events.stepDone(s.id, failed);
        if (item.type === "fileChange" && !failed) for (const f of filesOf(item)) a.events.file(f);
        // An image it generated counts as a file it made (the chat shows it under the agent's card).
        if (item.type === "imageGeneration" && !failed && typeof item.savedPath === "string" && item.savedPath) a.events.file(item.savedPath);
        changes.delete(String(item.id ?? ""));
      } else if (method === "turn/completed") {
        const turn = (params.turn ?? {}) as { status?: string; error?: { message?: string } | null };
        if (stopped || turn.status === "interrupted") return end({ status: "stopped", answer });
        if (turn.status === "failed") {
          const msg = turn.error?.message ?? "Codex couldn't finish";
          return end({ status: "failed", answer, error: limitError(msg) ? { kind: "limit", message: msg } : { kind: "other", message: msg } });
        }
        end({ status: "finished", answer });
      } else if (method === "app/exited") {
        end(stopped ? { status: "stopped", answer } : { status: "failed", answer, error: { kind: "other", message: "Codex stopped" } });
      }
    };

    const ask = async (rpcId: number | string, method: string, params: Record<string, unknown>) => {
      const s = server;
      if (!s) return;
      const answerWith = (d: Decision) => s.alive && s.respond(rpcId, decisionFor(method, d, params));
      const yes = a.mode === "bypassPermissions" ? yesTo(method, params) : null;
      if (yes) return void (s.alive && s.respond(rpcId, yes));
      const ctl = new AbortController();
      asks.add(ctl);
      try {
        const base = { context: [`${a.model.label} agent`, `in ${folder}`, a.machine].join("  ·  "), mark: "OpenAI" as const };
        if (method === "item/commandExecution/requestApproval") {
          const raw = Array.isArray(params.command) ? (params.command as unknown[]).map(String).join(" ") : String(params.command ?? "");
          const command = unwrapShell(raw);
          const v = remote ? await side.judge((exists) => classifyCommand(command, at, { exists })) : classifyCommand(command, a.cwd);
          answerWith(await a.confirm({ ...base, toolName: "Bash", title: v.destructive ? `Allow ${who}'s agent to run a command that can't be undone?` : `Allow ${who}'s agent to run this command?`, body: command || null, consequence: v.consequence ?? (typeof params.reason === "string" ? params.reason : null), destructive: v.destructive, allowAlways: !v.destructive }, ctl.signal));
        } else if (method === "item/fileChange/requestApproval") {
          const root = typeof params.grantRoot === "string" ? params.grantRoot : null;
          const files = changes.get(String(params.itemId ?? "")) ?? [];
          if (codexPolicy(a.mode).autoAcceptEdits && !root && files.length && (remote ? await remote.inside(files) : files.every((f) => insideFolder(f, a.cwd)))) return answerWith("allow");
          answerWith(await a.confirm({ ...base, toolName: "Edit", title: root ? `Let ${who}'s agent change files outside this project?` : `Allow ${who}'s agent to change files?`, body: root ?? (files.length ? files.join("\n") : null), consequence: typeof params.reason === "string" ? params.reason : null, destructive: false, allowAlways: !root }, ctl.signal));
        } else if (method === "item/permissions/requestApproval") {
          answerWith(await a.confirm({ ...base, toolName: "Sandbox", title: `Let ${who}'s agent work outside its sandbox?`, body: typeof params.reason === "string" ? params.reason : null, consequence: "Codex works in a sandbox that blocks the internet and files outside the project unless you allow it.", destructive: false, allowAlways: false }, ctl.signal));
        } else if (s.alive) s.respond(rpcId, denyFor(method));
      } finally {
        asks.delete(ctl);
      }
    };

    const interrupt = async () => {
      if (!server?.alive || !threadId || !turnId) return;
      try {
        await server.request("turn/interrupt", { threadId, turnId });
      } catch (e) {
        log("agent", `couldn't interrupt a Codex agent: ${(e as Error).message}`);
        end({ status: "stopped", answer });
      }
    };

    const done = new Promise<EngineOutcome>((resolve) => (settle = resolve));
    void (async () => {
      try {
        if (!remote && !codexHub.command && !codexInstall().path) return end({ status: "failed", answer: null, error: { kind: "missing", message: "Codex isn't installed on this PC" } });
        const s = await hub.get();
        server = s;
        if (stopped) return end({ status: "stopped", answer: null });
        const acct = await s.request<{ account?: unknown }>("account/read", {}, 15_000).catch(() => ({ account: undefined }));
        if (acct.account === null) return end({ status: "failed", answer: null, error: { kind: "missing", message: `ChatGPT isn't signed in on ${side.pc}` } });
        const p = codexPolicy(a.mode);
        const agentsUrl = side.url(a.agentsUrl);
        const servers = {
          ...(codexSharing.tools && !remote ? throughHub(withoutOwn(sharedServers(a.cwd, undefined, undefined, { plugins: true }).servers, codexOwnServers(codexHub.env.CODEX_HOME ?? path.join(os.homedir(), ".codex"))), a.cwd) : {}),
          ...(agentsUrl ? { [AGENTS_SERVER]: { url: agentsUrl, tool_timeout_sec: AGENT_TOOL_TIMEOUT_SEC } } : {}),
        };
        const r = await s.request<{ thread?: { id?: string } }>("thread/start", {
          model: a.model.value,
          cwd: at,
          approvalPolicy: p.approvalPolicy,
          approvalsReviewer: p.approvalsReviewer,
          sandbox: p.sandbox,
          ephemeral: true,
          developerInstructions: [AGENT_NOTE, remote ? `${onServerNote(remote)}\n${SERVER_INSTRUCTIONS}` : codexSharing.instructions ? sharedInstructions(a.cwd) : ""].filter(Boolean).join("\n\n"),
          config: threadConfig(null, servers, remote ? {} : undefined),
        });
        if (!r.thread?.id) throw new Error("Codex didn't start a thread");
        threadId = r.thread.id;
        hub.attach(threadId, { onNote, onRequest: (id, m, prm) => void ask(id, m, prm), busy: () => !!settle });
        if (stopped) return end({ status: "stopped", answer: null });
        // The whole chat, handed over as a model switch hands it.
        if (a.context === "chat" && a.transcript) {
          const history = historyFor(readEntries(a.transcript), null, threadId);
          if (history.length) await s.request("thread/inject_items", { threadId, items: history }, 120_000);
        }
        const t = await s.request<{ turn?: { id?: string } }>("turn/start", { threadId, input: [{ type: "text", text: a.prompt, text_elements: [] }], model: a.model.value, ...turnPolicy(a.mode) });
        turnId ??= t.turn?.id ?? null;
        a.events.line("Thinking");
        if (stopped) void interrupt();
      } catch (e) {
        const msg = (e as Error).message;
        end({ status: stopped ? "stopped" : "failed", answer, error: limitError(msg) ? { kind: "limit", message: msg } : /isn't installed|ENOENT/.test(msg) ? { kind: "missing", message: `Codex isn't installed on ${side.pc}` } : { kind: "other", message: msg } });
      }
    })();

    void done.then(() => {
      for (const c of asks) c.abort();
      if (threadId) {
        hub.detach(threadId);
        if (server?.alive && !remote) void server.request("thread/unsubscribe", { threadId }).catch(() => {});
      }
      if (remote) hub.stop();
      side.release();
    });

    return {
      done,
      stop: () => {
        if (stopped) return;
        stopped = true;
        for (const c of asks) c.abort();
        if (turnId) void interrupt();
        // A turn that never reports its end is let go after a while.
        setTimeout(() => end({ status: "stopped", answer }), 10_000).unref?.();
      },
    };
  };
}
