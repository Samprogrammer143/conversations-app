// An agent on one of Claude's models: a headless Claude Code session through the Agent SDK
// (found on this PC, never built into the app), with one prompt, in the chat's folder and mode.
// Nothing of it is saved as a conversation (persistSession: false); what it does is reported
// step by step for the Agents panel, and its last message is the answer.

import fs from "node:fs";
import type { CanUseTool, PermissionResult, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { query } from "../chat/sdk";
import { chatKeys } from "../chat-keys";
import { classifyTool } from "../chat/destructive";
import { endedNormally, isAuthError, isLimitError } from "../chat/session";
import { describeCall, toolKind } from "../index/parse";
import { verbsFor } from "../chat/agents";
import { AGENTS_SERVER, shortName } from "../../shared/agent-call";
import { claudeMode } from "../bypass";
import { forClaude } from "../mcp-hub";
import { log } from "../log";
import { claudeOn, newKey, onServerNote } from "../servers/run";
import { agentSide } from "../servers/side";
import { AGENT_NOTE, type Engine, type EngineOutcome } from "./start";

const WRITES = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

export function claudeEngine(deps: { claudePath: () => string | null }): Engine {
  return (a) => {
    const abort = new AbortController();
    let stopped = false;
    let q: ReturnType<typeof query> | null = null;
    const who = shortName(a.model.label);
    const fileOf = new Map<string, string>();
    const side = agentSide(a.cwd);
    const { remote } = side;
    // The mode it works in now: the chat's may become stricter at any moment.
    let mode = a.mode;

    const canUseTool: CanUseTool = async (toolName, input, o): Promise<PermissionResult> => {
      // Pigeon's own tool asks for itself.
      if (toolName.startsWith(`mcp__${AGENTS_SERVER}__`)) return { behavior: "allow", updatedInput: input };
      if (toolName === "AskUserQuestion") return { behavior: "deny", message: "Nobody can answer questions here: you are an agent working for another model. Decide yourself, or say what you need in your answer." };
      if (mode === "bypassPermissions") return { behavior: "allow", updatedInput: input };
      const verdict = remote ? await side.judge((exists) => classifyTool(toolName, input, side.at, { exists })) : classifyTool(toolName, input, a.cwd, { exists: (p) => fs.existsSync(p) });
      const destructive = verdict.destructive || !!o.defaultToNo;
      const call = describeCall(toolName, input);
      const command = typeof input.command === "string" ? input.command : null;
      const what = toolName === "Bash" || toolName === "PowerShell" ? "run a command" : WRITES.has(toolName) ? `change ${call.label || "a file"}` : toolName === "Read" ? `read ${call.label || "a file"}` : toolName.startsWith("mcp__") ? `use ${call.server ?? toolName}` : `use ${toolName}`;
      const decision = await a.confirm(
        {
          toolName,
          title: destructive ? `Allow ${who}'s agent to do something that can't be undone?` : `Allow ${who}'s agent to ${what}?`,
          context: [`${a.model.label} agent`, `in ${side.folder}`, a.machine].join("  ·  "),
          body: command ?? call.detail ?? (toolName.startsWith("mcp__") ? JSON.stringify(input, null, 2).slice(0, 1200) : null),
          consequence: verdict.consequence ?? null,
          destructive,
          allowAlways: !destructive && !!o.suggestions?.length,
          mark: "Anthropic",
        },
        o.signal,
      );
      if (decision === "deny") return { behavior: "deny", message: "The user denied this in the Pigeon app." };
      // "Always allow" lasts for this agent only: never written into the project's or your settings.
      // A suggestion to change the mode is left out: the agent never gets looser than its mode.
      const forSession = decision === "allow-always" ? (o.suggestions ?? []).filter((u) => u.type !== "setMode").map((u) => ({ ...u, destination: "session" as const })) : undefined;
      return { behavior: "allow", updatedInput: input, updatedPermissions: forSession };
    };

    const done = (async (): Promise<EngineOutcome> => {
      const claudePath = remote ? "claude" : deps.claudePath();
      if (!claudePath) return { status: "failed", answer: null, error: { kind: "missing", message: "Claude Code isn't installed on this PC" } };
      const env: Record<string, string | undefined> = { ...process.env, ...chatKeys(), CLAUDE_SYNC_DISABLE: "1" };
      delete env.ELECTRON_RUN_AS_NODE;
      let answer: string | null = null;
      let planLimit = false;
      let authFailed = false;
      let lastWasError = false;
      const agentsUrl = side.url(a.agentsUrl);
      // (An agent on your server has the server's own.)
      const apps = remote ? { mcpServers: {}, disallowedTools: [] } : forClaude(a.cwd);
      try {
        q = query({
          prompt: a.prompt,
          options: {
            cwd: a.cwd,
            pathToClaudeCodeExecutable: claudePath,
            model: a.model.value,
            permissionMode: claudeMode(a.mode),
            persistSession: false,
            // The whole chat: Claude Code reads the chat's transcript and carries on from it, without writing to it.
            ...(a.context === "chat" && a.conversationId ? { resume: a.conversationId, forkSession: true } : {}),
            settingSources: ["user", "project", "local"],
            systemPrompt: { type: "preset", preset: "claude_code", append: remote ? `${AGENT_NOTE}\n${onServerNote(remote)}` : AGENT_NOTE },
            mcpServers: { ...apps.mcpServers, ...(agentsUrl ? { [AGENTS_SERVER]: { type: "http" as const, url: agentsUrl } } : {}) },
            ...(apps.disallowedTools.length ? { disallowedTools: apps.disallowedTools } : {}),
            abortController: abort,
            canUseTool,
            env,
            stderr: (data: string) => log("agent", data.trim().slice(0, 400)),
            // On the chat's server: there, with the server's own copy of the chat brought up to date first.
            ...(remote
              ? claudeOn(remote, {
                  key: newKey("agent"),
                  before: async () => {
                    await remote.ready();
                    if (a.context === "chat" && a.conversationId) await remote.mirror(a.conversationId).sync();
                  },
                })
              : {}),
          },
        });
        if (stopped) q.close();
        for await (const m of q as AsyncIterable<SDKMessage>) {
          const t = (m as { type: string }).type;
          if (t === "assistant") {
            const am = m as Extract<SDKMessage, { type: "assistant" }>;
            if (!am.parent_tool_use_id) lastWasError = !!am.error;
            if (am.error === "rate_limit" && !am.parent_tool_use_id) planLimit = true;
            if (am.error === "authentication_failed") authFailed = true;
            for (const b of (am.message?.content ?? []) as { type: string; id?: string; name?: string; text?: string; input?: Record<string, unknown> }[]) {
              // Claude Code's own word on a limit or a sign-in isn't something the agent wrote.
              if (b.type === "text" && b.text?.trim() && !am.error) answer = b.text;
              if (b.type !== "tool_use" || !b.name) continue;
              const input = b.input ?? {};
              const kind = toolKind(b.name);
              const call = describeCall(b.name, input);
              const [verb, verbNow] = verbsFor(b.name, kind, call.server);
              const what = kind === "mcp" ? (call.detail ?? "") : b.name === call.label ? "" : call.label;
              const id = b.id ?? `s${Math.random()}`;
              if (WRITES.has(b.name) && typeof (input.file_path ?? input.notebook_path) === "string") fileOf.set(id, String(input.file_path ?? input.notebook_path));
              a.events.step({ id, kind, verb, verbNow, what, pending: true, error: false, seconds: null });
            }
          } else if (t === "user") {
            const content = (m as { message?: { content?: unknown } }).message?.content;
            for (const b of (Array.isArray(content) ? content : []) as { type: string; tool_use_id?: string; is_error?: boolean }[]) {
              if (b.type !== "tool_result" || !b.tool_use_id) continue;
              a.events.stepDone(b.tool_use_id, b.is_error === true);
              const f = fileOf.get(b.tool_use_id);
              if (f && b.is_error !== true) a.events.file(f);
            }
          } else if (t === "rate_limit_event") {
            const info = (m as { rate_limit_info?: { status?: string; overageStatus?: string } }).rate_limit_info;
            if (info?.status === "rejected" && info.overageStatus !== "allowed" && info.overageStatus !== "allowed_warning") planLimit = true;
          } else if (t === "result") {
            const r = m as { subtype?: string; is_error?: boolean; result?: unknown; errors?: unknown; stop_reason?: string | null; api_error_status?: number | null; terminal_reason?: string };
            const text = typeof r.result === "string" ? r.result : "";
            if (stopped) return { status: "stopped", answer };
            if (r.subtype === "success" && (!r.is_error || (!planLimit && endedNormally(r, lastWasError)))) return { status: "finished", answer: text || answer };
            const errors = [text, ...(Array.isArray(r.errors) ? r.errors.map(String) : [])].filter(Boolean).join(" ");
            if (planLimit || isLimitError(errors)) return { status: "failed", answer, error: { kind: "limit", message: errors || "Claude's usage limit is reached." } };
            if (authFailed || isAuthError(errors)) return { status: "failed", answer, error: { kind: "missing", message: `Claude Code isn't signed in on ${side.pc}` } };
            return { status: "failed", answer, error: { kind: "other", message: errors || `Claude Code stopped (${r.subtype ?? "unknown"})` } };
          }
        }
        return stopped ? { status: "stopped", answer } : { status: "failed", answer, error: { kind: "other", message: "Claude Code stopped before finishing." } };
      } catch (e) {
        if (stopped) return { status: "stopped", answer };
        const msg = (e as Error).message;
        if (/isn't installed/.test(msg)) return { status: "failed", answer, error: { kind: "missing", message: msg } };
        if (isAuthError(msg)) return { status: "failed", answer, error: { kind: "missing", message: `Claude Code isn't signed in on ${side.pc}` } };
        return { status: "failed", answer, error: { kind: isLimitError(msg) ? "limit" : "other", message: msg } };
      } finally {
        try {
          q?.close();
        } catch {}
        side.release();
      }
    })();

    return {
      done,
      // The chat's mode became stricter: so does the agent's, at once.
      setMode: (next) => {
        mode = next;
        void q?.setPermissionMode(claudeMode(next)).catch((e: Error) => log("agent", `couldn't change an agent's mode: ${e.message}`));
      },
      stop: () => {
        if (stopped) return;
        stopped = true;
        const cur = q;
        void (async () => {
          try {
            await cur?.interrupt();
          } catch {}
          // It ends its turn on its own; if it doesn't soon, it is closed.
          setTimeout(() => {
            try {
              cur?.close();
            } catch {}
            abort.abort();
          }, 3000).unref?.();
        })();
      },
    };
  };
}
