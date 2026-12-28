// An agent on one of Google's Gemini models: a conversation of its own in a fresh `agy acp`
// process, with one prompt. Its approvals ask on the chat's card, in the chat's mode (Antigravity's
// own modes enforce it); its tool calls are reported step by step for the Agents panel; its last
// message is the answer.

import { AcpProcess } from "../antigravity/acp";
import { agyInstall } from "../antigravity/locate";
import { agyCommand, agyLimitError, agyMode, baseModel, historyText, toAcpServers } from "../antigravity/session";
import { mcpCallOf, pickOption, plainPath, type AcpToolCall } from "../antigravity/steps";
import { codexSharing, SERVER_INSTRUCTIONS, sharedInstructions } from "../codex/session";
import { agentSide, notThere } from "../servers/side";
import { onServerNote } from "../servers/run";
import { readEntries } from "../codex/history";
import { sharedServers } from "../codex/mcp";
import { throughHub } from "../mcp-hub";
import { classifyCommand } from "../chat/destructive";
import { AGENTS_SERVER, shortName } from "../../shared/agent-call";
import type { AgentStep } from "../../shared/types";
import type { Decision } from "../validate";
import { log } from "../log";
import { AGENT_NOTE, type Engine, type EngineOutcome } from "./start";

/** One of Antigravity's tool calls as a step in the panel. */
export function agyStep(call: AcpToolCall, cwd: string): AgentStep {
  const args = call.args ?? call.rawInput ?? {};
  const rel = (f: string) => {
    const a = plainPath(f).replace(/\\/g, "/");
    const c = cwd.replace(/\\/g, "/").replace(/\/+$/, "");
    return a.toLowerCase().startsWith(`${c.toLowerCase()}/`) ? a.slice(c.length + 1) : a;
  };
  const id = String(call.toolCallId ?? "");
  const files = (call.locations ?? []).map((l) => l.path).filter((p): p is string => !!p).map(rel).join(", ");
  const mcp = mcpCallOf(call);
  if (mcp) return { id, kind: "mcp", verb: mcp.server, verbNow: mcp.server, what: mcp.tool.replace(/_/g, " "), pending: true, error: false, seconds: null };
  switch (call.kind) {
    case "execute":
      return { id, kind: "command", verb: "Ran", verbNow: "Running", what: String(args.CommandLine ?? args.command ?? call.title ?? "").split("\n")[0], pending: true, error: false, seconds: null };
    case "edit":
      return { id, kind: "edit", verb: "Edit", verbNow: "Editing", what: files || String(call.title ?? ""), pending: true, error: false, seconds: null };
    case "read":
      return { id, kind: "read", verb: "Read", verbNow: "Reading", what: files || String(call.title ?? ""), pending: true, error: false, seconds: null };
    case "search":
      return { id, kind: "search", verb: "Search", verbNow: "Searching", what: String(args.Query ?? call.title ?? ""), pending: true, error: false, seconds: null };
    case "fetch":
      return { id, kind: "web", verb: "Fetch", verbNow: "Fetching", what: String(args.Url ?? call.title ?? ""), pending: true, error: false, seconds: null };
    default:
      return { id, kind: "other", verb: String(call.name ?? "Tool"), verbNow: String(call.name ?? "Tool"), what: String(call.title ?? ""), pending: true, error: false, seconds: null };
  }
}

export function agyEngine(): Engine {
  return (a) => {
    let stopped = false;
    let proc: AcpProcess | null = null;
    let sessionId: string | null = null;
    let settle: ((o: EngineOutcome) => void) | null = null;
    let answer = "";
    let lastMessage: string | null = null;
    const who = shortName(a.model.label);
    const side = agentSide(a.cwd);
    const { remote, folder, at } = side;
    // The mode it works in now: the chat's may become stricter at any moment, also while it starts.
    let mode = a.mode;
    const asks = new Set<AbortController>();
    const calls = new Map<string, AcpToolCall>();
    const seen = new Set<string>();

    const end = (o: EngineOutcome) => {
      const s = settle;
      settle = null;
      s?.(o);
    };

    const onUpdate = (sid: string, u: Record<string, unknown>) => {
      if (sid !== sessionId) return;
      if (u.sessionUpdate === "agent_message_chunk") {
        const id = typeof u.messageId === "string" ? u.messageId : null;
        const c = u.content as { type?: string; text?: string } | undefined;
        // A new message starts the answer again: the last one is the answer.
        if (id !== lastMessage) answer = "";
        lastMessage = id;
        if (c?.type === "text" && c.text) answer += c.text;
      } else if (u.sessionUpdate === "agent_thought_chunk") a.events.line("Thinking");
      else if (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") {
        const id = String(u.toolCallId ?? "");
        if (!id) return;
        const call = { ...(calls.get(id) ?? {}), ...(u as AcpToolCall) };
        calls.set(id, call);
        if (!seen.has(id)) {
          seen.add(id);
          a.events.step(agyStep(call, at));
        }
        if (call.status === "completed" || call.status === "failed") {
          const failed = call.status === "failed";
          a.events.stepDone(id, failed);
          if (call.kind === "edit" && !failed) for (const c of call.content ?? []) if (c.type === "diff" && c.path) a.events.file(plainPath(c.path));
          calls.delete(id);
        }
      }
    };

    const ask = async (p: AcpProcess, rpcId: number | string, method: string, params: Record<string, unknown>) => {
      if (method !== "session/request_permission" || params.sessionId !== sessionId) return p.respondError(rpcId, `Pigeon doesn't handle ${method}`);
      const call = (params.toolCall ?? {}) as AcpToolCall;
      const options = (Array.isArray(params.options) ? params.options : []) as { optionId?: string; kind?: string }[];
      const pick = (d: Decision) => (d === "deny" ? pickOption(options, "reject") : pickOption(options, "allow", d === "allow-always" ? "always" : "once"));
      const answerWith = (d: Decision) => {
        const optionId = pick(d);
        if (p.alive) p.respond(rpcId, optionId ? { outcome: { outcome: "selected", optionId } } : { outcome: { outcome: "cancelled" } });
      };
      // Plan changes nothing, as in a chat (whatever Antigravity's own mode did).
      if (mode === "plan") return answerWith("deny");
      if (mode === "bypassPermissions" && pick("allow")) return answerWith("allow");
      const ctl = new AbortController();
      asks.add(ctl);
      try {
        const base = { context: [`${a.model.label} agent`, `in ${folder}`, a.machine].join("  ·  "), mark: "Google" as const };
        const args = call.args ?? call.rawInput ?? {};
        const canAlways = options.some((o) => o.kind === "allow_always");
        const mcp = mcpCallOf(call);
        // MCP tools go ahead in Auto, as in a chat.
        if (mcp && mode === "auto") return answerWith("allow");
        if (mcp) {
          answerWith(await a.confirm({ ...base, toolName: `mcp__${mcp.server}__${mcp.tool}`, title: `Allow ${who}'s agent to use ${mcp.tool} (${mcp.server})?`, body: Object.keys(mcp.args).length ? JSON.stringify(mcp.args, null, 2).slice(0, 2000) : null, consequence: null, destructive: false, allowAlways: false }, ctl.signal));
        } else if (call.kind === "execute") {
          const command = String(args.CommandLine ?? args.command ?? call.title ?? "");
          const v = remote ? await side.judge((exists) => classifyCommand(command, at, { exists })) : classifyCommand(command, a.cwd);
          answerWith(await a.confirm({ ...base, toolName: "Bash", title: v.destructive ? `Allow ${who}'s agent to run a command that can't be undone?` : `Allow ${who}'s agent to run this command?`, body: command || null, consequence: v.consequence ?? null, destructive: v.destructive, allowAlways: canAlways && !v.destructive }, ctl.signal));
        } else if (call.kind === "edit") {
          const files = (call.locations ?? []).map((l) => l.path).filter((x): x is string => !!x).map(plainPath);
          answerWith(await a.confirm({ ...base, toolName: "Edit", title: `Allow ${who}'s agent to change files?`, body: files.length ? files.join("\n") : (call.title ?? null), consequence: null, destructive: false, allowAlways: canAlways }, ctl.signal));
        } else {
          answerWith(await a.confirm({ ...base, toolName: call.name ?? "Tool", title: `Allow ${who}'s agent to ${call.title ? call.title[0].toLowerCase() + call.title.slice(1) : "use a tool"}?`, body: Object.keys(args).length ? JSON.stringify(args, null, 2).slice(0, 2000) : null, consequence: null, destructive: false, allowAlways: canAlways }, ctl.signal));
        }
      } finally {
        asks.delete(ctl);
      }
    };

    const done = new Promise<EngineOutcome>((resolve) => (settle = resolve));
    void (async () => {
      try {
        const o = agyCommand.override;
        const exe = remote ? "agy" : (o?.exe ?? agyInstall().path ?? agyInstall(true).path);
        if (!exe) return end({ status: "failed", answer: null, error: { kind: "missing", message: "Antigravity isn't installed on this PC" } });
        const p = new AcpProcess(exe, o?.args ?? ["acp"], at, { ...process.env, ...(o?.env ?? {}) }, remote ? side.start("agy") : undefined);
        proc = p;
        p.on("update", onUpdate);
        p.on("request", (id: number | string, m: string, prm: Record<string, unknown>) => void ask(p, id, m, prm));
        p.on("exit", () => end(stopped ? { status: "stopped", answer: answer || null } : { status: "failed", answer: answer || null, error: { kind: "other", message: "Antigravity stopped" } }));
        await p.ready;
        if (stopped) return end({ status: "stopped", answer: null });
        const agentsUrl = side.url(a.agentsUrl);
        const servers = toAcpServers({
          ...(codexSharing.tools && !remote ? throughHub(sharedServers(a.cwd, undefined, undefined, { plugins: true }).servers, a.cwd, "gemini") : {}),
          ...(agentsUrl ? { [AGENTS_SERVER]: { url: agentsUrl } } : {}),
        });
        let r: { sessionId?: string };
        try {
          r = await p.request<{ sessionId?: string }>("session/new", { cwd: at, mcpServers: servers }, 60_000);
        } catch (e) {
          if (/auth/i.test((e as Error).message)) return end({ status: "failed", answer: null, error: { kind: "missing", message: `Antigravity isn't signed in to Google on ${side.pc}` } });
          throw e;
        }
        if (!r.sessionId) throw new Error("Antigravity didn't start a conversation");
        sessionId = r.sessionId;
        await p.request("session/set_mode", { sessionId, modeId: agyMode(mode) }, 30_000).catch(() => {});
        await p.request("session/set_config_option", { sessionId, configId: "model", value: baseModel(a.model.value) }, 30_000);
        if (stopped) return end({ status: "stopped", answer: null });
        const history = a.context === "chat" && a.transcript ? historyText(readEntries(a.transcript), null, "") : "";
        const text = [`[Pigeon app]\n${[AGENT_NOTE, remote ? `${onServerNote(remote)}\n${SERVER_INSTRUCTIONS}` : codexSharing.instructions ? sharedInstructions(a.cwd) : ""].filter(Boolean).join("\n\n")}`, history, a.prompt].filter(Boolean).join("\n\n");
        a.events.line("Thinking");
        const res = await p.request<{ stopReason?: string }>("session/prompt", { sessionId, prompt: [{ type: "text", text }] }, null);
        if (stopped || res?.stopReason === "cancelled") return end({ status: "stopped", answer: answer || null });
        end({ status: "finished", answer: answer.trim() || null });
      } catch (e) {
        const msg = (e as Error).message;
        end({ status: stopped ? "stopped" : "failed", answer: answer || null, error: agyLimitError(msg) ? { kind: "limit", message: msg } : { kind: notThere(msg) ? "missing" : "other", message: msg } });
      }
    })();

    void done.then(() => {
      for (const c of asks) c.abort();
      proc?.close();
      side.release();
    });

    return {
      done,
      stop: () => {
        if (stopped) return;
        stopped = true;
        for (const c of asks) c.abort();
        if (proc?.alive && sessionId) proc.notify("session/cancel", { sessionId });
        setTimeout(() => end({ status: "stopped", answer: answer || null }), 10_000).unref?.();
      },
      setMode: (next) => {
        mode = next;
        if (proc?.alive && sessionId) void proc.request("session/set_mode", { sessionId, modeId: agyMode(mode) }, 30_000).catch((e) => log("agent", `mode: ${(e as Error).message}`));
      },
    };
  };
}
