// A chat answered by an OpenAI model, through Codex. To the chat manager it looks like a
// Claude Code session (the same SessionLike): messages in, status out, approvals asked and
// answered. Underneath it is a Codex thread on the shared app server, and everything said
// and done is written into the conversation's Claude Code transcript (see history.ts), so
// the chat stays one conversation whichever company's model answers.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import type { Attachment, ChatStatus, ModelChoice, PermissionRequest } from "../../shared/types";
import type { Decision, EffortLevel, PermissionMode } from "../validate";
import { isDecision } from "../validate";
import type { SessionLike } from "../chat/manager";
import type { SessionOptions } from "../chat/session";
import { classifyCommand } from "../chat/destructive";
import { appendEntries, EntryWriter, historyFor, lastUuid, readEntries, stepsFor, unwrapShell } from "./history";
import { codexHub, linkFor, saveLink } from "./server";
import { codexInstall } from "./locate";
import { codexModels } from "./models";
import { log } from "../log";
import { projectsDir } from "../paths";
import { encodeCwd } from "../resume-folder";

/** What Codex is told about where it runs. */
export const CODEX_NOTE = [
  "You are running inside Conversations, a desktop app for coding-agent chats, as one of the models the user can switch between in the same chat.",
  "Earlier parts of this conversation may have been answered by Claude (Anthropic's model, through Claude Code); they are part of this chat's history, and you carry on from them.",
  "The user talks to you in the app's chat window, not a terminal.",
].join("\n");

/** How Ask first, Accept edits, Auto and Plan map onto Codex's approval and sandbox settings. */
export function codexPolicy(mode: PermissionMode): { approvalPolicy: string; sandbox: string; approvalsReviewer: string } {
  switch (mode) {
    case "acceptEdits":
      return { approvalPolicy: "on-request", sandbox: "workspace-write", approvalsReviewer: "user" };
    case "auto":
      return { approvalPolicy: "on-request", sandbox: "workspace-write", approvalsReviewer: "auto_review" };
    case "plan":
      return { approvalPolicy: "on-request", sandbox: "read-only", approvalsReviewer: "user" };
    default:
      return { approvalPolicy: "untrusted", sandbox: "workspace-write", approvalsReviewer: "user" };
  }
}

/** The project's and your Claude Code instructions (CLAUDE.md), for Codex too. Codex reads AGENTS.md itself. */
export function sharedInstructions(cwd: string, home = os.homedir()): string {
  const parts: string[] = [];
  for (const [label, file] of [
    ["Your instructions for every project (~/.claude/CLAUDE.md)", path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(home, ".claude"), "CLAUDE.md")],
    ["This project's instructions (CLAUDE.md)", path.join(cwd, "CLAUDE.md")],
  ] as const) {
    try {
      const t = fs.readFileSync(file, "utf8").trim();
      if (t) parts.push(`## ${label}\n${t.slice(0, 20_000)}`);
    } catch {}
  }
  return parts.length ? `The user keeps these instructions for Claude Code; follow them too.\n\n${parts.join("\n\n")}` : "";
}

interface Pending {
  rpcId: number | string;
  method: string;
  params: Record<string, unknown>;
  request: PermissionRequest;
}

export interface CodexSessionOptions extends SessionOptions {
  /** Where this conversation's transcript is (computed from cwd and id when left out). */
  transcript?: string;
}

export class CodexChatSession extends EventEmitter implements SessionLike {
  readonly engine = "codex" as const;
  id: string | null;
  readonly cwd: string;
  status: ChatStatus;
  lastActivity = Date.now();
  lastWriteAt = 0;
  used = false;
  private model: string;
  private mode: PermissionMode;
  private effort: EffortLevel | null;
  private threadId: string | null = null;
  private turnId: string | null = null;
  private file: string;
  private writer: EntryWriter | null = null;
  private ended = false;
  private queue: { text: string; attachments: Attachment[] }[] = [];
  private pending: Pending[] = [];
  private streamText = "";
  private stopRequested = false;

  constructor(private opts: CodexSessionOptions) {
    super();
    this.id = opts.resume ?? null;
    this.cwd = opts.cwd;
    this.model = opts.model ?? "";
    this.mode = opts.permissionMode;
    this.effort = opts.effort ?? null;
    this.file = opts.transcript ?? "";
    this.status = { conversationId: this.id ?? "", state: "idle", activity: null, model: this.model || null, permissionMode: this.mode, contextPercent: null, queued: [], error: null, permission: null, streamingText: "", turnTokens: null };
  }

  get alive() {
    return !this.ended;
  }

  get busy() {
    return ["starting", "thinking", "running-tool", "writing", "waiting-approval"].includes(this.status.state);
  }

  private set(patch: Partial<ChatStatus>) {
    this.status = { ...this.status, ...patch, conversationId: this.id ?? "" };
    this.lastActivity = Date.now();
    this.emit("status", this.status);
  }

  start(first: string, attachments: Attachment[] = []) {
    this.send(first, attachments);
  }

  send(text: string, attachments: Attachment[] = []) {
    if (this.ended) return;
    if (this.busy) {
      this.queue.push({ text, attachments });
      this.set({ queued: this.queue.map((q) => q.text) });
      return;
    }
    void this.runTurn(text, attachments);
  }

  /** One message: written to the transcript, Codex brought up to date, the turn started. */
  private async runTurn(text: string, attachments: Attachment[]) {
    this.used = true;
    this.stopRequested = false;
    this.streamText = "";
    this.set({ state: "starting", activity: this.threadId ? null : "Starting Codex", error: null, streamingText: "", turnTokens: null });
    try {
      const isNew = !this.id;
      if (isNew) {
        this.id = randomUUID();
        this.file = path.join(projectsDir(), encodeCwd(this.cwd), `${this.id}.jsonl`);
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
      } else if (!this.file) this.file = path.join(projectsDir(), encodeCwd(this.cwd), `${this.id}.jsonl`);
      const server = await codexHub.get();
      const before = readEntries(this.file);
      const link = isNew ? null : linkFor(this.id!);
      await this.openThread(server, link);
      // Everything the thread hasn't seen, before your message.
      const history = historyFor(before, link && link.threadId === this.threadId ? link.seenUuid : null);
      if (history.length) await server.request("thread/inject_items", { threadId: this.threadId, items: history }, 120_000);
      this.writer = new EntryWriter({ sessionId: this.id!, cwd: this.cwd, threadId: this.threadId!, model: this.model, version: `codex ${codexInstall().version ?? ""}`.trim() }, lastUuid(before));
      this.write([this.writer.user(text)]);
      if (isNew) this.emit("created", this.id);
      this.set({ state: "thinking", activity: null });
      const input: unknown[] = [{ type: "text", text, text_elements: [] }, ...attachments.map((a) => ({ type: "image", url: `data:${a.mediaType};base64,${a.data}` }))];
      const r = await server.request<{ turn?: { id?: string } }>("turn/start", { threadId: this.threadId, input, model: this.model || undefined, effort: this.effort ?? undefined, ...this.policy() });
      this.turnId = r.turn?.id ?? null;
      // Stop pressed while it started: interrupt now.
      if (this.stopRequested) void this.interrupt();
    } catch (e) {
      this.fail(e as Error);
    }
  }

  /** This turn's approval and sandbox settings, from the permission mode now chosen. */
  private policy() {
    const p = codexPolicy(this.mode);
    const sandboxPolicy = p.sandbox === "read-only" ? { type: "readOnly", networkAccess: false } : { type: "workspaceWrite", writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false };
    return { approvalPolicy: p.approvalPolicy, approvalsReviewer: p.approvalsReviewer, sandboxPolicy };
  }

  /** The chat's thread on this server: resumed if it has one, otherwise a new one. */
  private async openThread(server: Awaited<ReturnType<typeof codexHub.get>>, link: { threadId: string } | null) {
    if (this.threadId) return;
    const p = codexPolicy(this.mode);
    const settings = {
      model: this.model || undefined,
      cwd: this.cwd,
      approvalPolicy: p.approvalPolicy,
      approvalsReviewer: p.approvalsReviewer,
      sandbox: p.sandbox,
      developerInstructions: [CODEX_NOTE, sharedInstructions(this.cwd)].filter(Boolean).join("\n\n"),
      config: this.effort ? { model_reasoning_effort: this.effort } : undefined,
    };
    if (link) {
      try {
        const r = await server.request<{ thread?: { id?: string } }>("thread/resume", { threadId: link.threadId, excludeTurns: true, ...settings });
        this.threadId = r.thread?.id ?? link.threadId;
      } catch (e) {
        log("codex", `couldn't resume thread ${link.threadId}: ${(e as Error).message}; starting a new one`);
      }
    }
    if (!this.threadId) {
      const r = await server.request<{ thread?: { id?: string } }>("thread/start", settings);
      if (!r.thread?.id) throw new Error("Codex didn't start a thread");
      this.threadId = r.thread.id;
      // A new thread has seen nothing: forget the old link, so all history goes in.
      if (this.id) saveLink(this.id, null);
    }
    codexHub.attach(this.threadId, { onNote: (m, p) => this.onNote(m, p), onRequest: (id, m, p) => this.onRequest(id, m, p) });
  }

  private write(entries: ReturnType<EntryWriter["user"]>[]) {
    if (!entries.length) return;
    try {
      appendEntries(this.file, entries);
      this.lastWriteAt = Date.now();
    } catch (e) {
      log("codex", `couldn't write to the transcript: ${(e as Error).message}`);
    }
  }

  // ------------------------------------------------------------ what Codex says

  private onNote(method: string, params: Record<string, unknown>) {
    this.lastActivity = Date.now();
    const item = (params.item ?? null) as Record<string, unknown> | null;
    switch (method) {
      case "item/agentMessage/delta":
        this.streamText += String(params.delta ?? "");
        this.set({ state: "writing", activity: null, streamingText: this.streamText });
        return;
      case "item/started":
        if (!item) return;
        if (item.type === "commandExecution") this.set({ state: "running-tool", activity: describe(unwrapShell(String(item.command ?? ""))) });
        else if (item.type === "fileChange") this.set({ state: "running-tool", activity: "Editing files" });
        else if (item.type === "mcpToolCall") this.set({ state: "running-tool", activity: `Using ${String(item.server ?? "a tool")}` });
        else if (item.type === "webSearch") this.set({ state: "running-tool", activity: "Searching the web" });
        else if (item.type === "reasoning") this.set({ state: "thinking", activity: null });
        return;
      case "item/completed": {
        if (!item || !this.writer) return;
        if (item.type === "agentMessage") {
          const text = String(item.text ?? "").trim();
          if (text) this.write([this.writer.assistantText(text)]);
          this.streamText = "";
          this.set({ streamingText: "" });
        } else this.write(stepsFor(this.writer, item));
        return;
      }
      case "thread/tokenUsage/updated": {
        const u = params.tokenUsage as { last?: { inputTokens?: number; outputTokens?: number }; total?: { outputTokens?: number }; modelContextWindow?: number | null } | undefined;
        const win = u?.modelContextWindow;
        if (u?.last?.inputTokens && win) this.set({ contextPercent: Math.min(100, Math.round((u.last.inputTokens / win) * 100)) });
        return;
      }
      case "turn/completed":
        this.endTurn((params.turn ?? {}) as { status?: string; error?: { message?: string } | null });
        return;
      case "error": {
        const err = (params.error ?? {}) as { message?: string };
        if (params.willRetry) return;
        log("codex", `turn error: ${err.message ?? "unknown"}`);
        return;
      }
      case "app/exited":
        // The server ended: this thread has to be opened again for the next message.
        if (this.threadId) codexHub.detach(this.threadId);
        this.threadId = null;
        if (this.busy) this.fail(new Error("Codex stopped"));
        return;
    }
  }

  private endTurn(turn: { status?: string; error?: { message?: string } | null }) {
    for (const p of this.pending) void this.server().then((s) => s?.respond(p.rpcId, denyFor(p.method)));
    this.pending = [];
    if (this.id && this.threadId) saveLink(this.id, { threadId: this.threadId, seenUuid: this.writer?.last ?? null });
    this.turnId = null;
    this.streamText = "";
    if (turn.status === "failed") {
      const msg = turn.error?.message ?? "Codex couldn't finish this reply";
      this.set({ state: "error", activity: null, permission: null, streamingText: "", error: limitError(msg) ?? { title: "Codex stopped", body: msg } });
      this.emit("turnFailed", msg);
    } else this.set({ state: "idle", activity: null, permission: null, streamingText: "", queued: this.queue.map((q) => q.text) });
    const next = this.queue.shift();
    if (next && turn.status !== "failed") {
      this.set({ queued: this.queue.map((q) => q.text) });
      void this.runTurn(next.text, next.attachments);
    }
  }

  private fail(e: Error) {
    log("codex", `chat ${this.id} failed: ${e.message}`);
    this.turnId = null;
    const returned = [...this.queue];
    this.queue = [];
    this.set({ state: "error", activity: null, permission: null, streamingText: "", queued: [], error: limitError(e.message) ?? { title: /isn't installed/.test(e.message) ? "Codex isn't installed" : "Codex stopped", body: e.message } });
    if (returned.length) this.emit("returned", returned);
  }

  private server() {
    return codexHub.get().catch(() => null);
  }

  // ------------------------------------------------------------ approvals

  private onRequest(rpcId: number | string, method: string, params: Record<string, unknown>) {
    const folder = path.basename(this.cwd);
    const who = this.model ? labelFor(this.model) : "Codex";
    let request: PermissionRequest | null = null;
    const base = { requestId: `codex-${String(rpcId)}`, conversationId: this.id ?? "", createdAt: new Date().toISOString() };
    if (method === "item/commandExecution/requestApproval" || method === "execCommandApproval") {
      const command = unwrapShell(String(params.command ?? (Array.isArray(params.command) ? (params.command as string[]).join(" ") : "")));
      const v = classifyCommand(command, this.cwd);
      const network = !!params.networkApprovalContext;
      request = {
        ...base,
        toolName: "Bash",
        title: v.deletesFiles ? "Allow a command that permanently deletes files?" : v.destructive ? "Allow a command that can't be undone?" : network ? `Let ${who} use the internet for this command?` : `Allow ${who} to run this command?`,
        context: [who, "command", `in ${folder}`, this.opts.machine].join("  ·  "),
        body: command || null,
        consequence: v.consequence ?? (typeof params.reason === "string" ? params.reason : null),
        destructive: v.destructive,
        allowAlways: !v.destructive,
      };
    } else if (method === "item/fileChange/requestApproval" || method === "applyPatchApproval") {
      const root = typeof params.grantRoot === "string" ? params.grantRoot : null;
      request = {
        ...base,
        toolName: "Edit",
        title: root ? `Let ${who} change files outside this project?` : `Allow ${who} to change files?`,
        context: [who, "edit", `in ${folder}`, this.opts.machine].join("  ·  "),
        body: root,
        consequence: typeof params.reason === "string" ? params.reason : null,
        destructive: false,
        allowAlways: true,
      };
    } else if (method === "item/permissions/requestApproval") {
      const perms = params.permissions as { network?: unknown; fileSystem?: unknown } | undefined;
      request = {
        ...base,
        toolName: "Sandbox",
        title: perms?.network ? `Let ${who} use the internet?` : `Let ${who} work outside its sandbox?`,
        context: [who, `in ${folder}`, this.opts.machine].join("  ·  "),
        body: typeof params.reason === "string" ? params.reason : null,
        consequence: "Codex works in a sandbox that blocks the internet and files outside the project unless you allow it.",
        destructive: false,
        allowAlways: true,
      };
    } else {
      // Questions and MCP forms aren't shown in the app yet: Codex is told no, and carries on.
      void this.server().then((s) => s?.respond(rpcId, denyFor(method)));
      return;
    }
    this.pending.push({ rpcId, method, params, request });
    this.showNext();
  }

  private showNext() {
    const next = this.pending[0]?.request ?? null;
    this.set(next ? { state: "waiting-approval", permission: next } : { state: this.turnId ? "thinking" : this.status.state === "waiting-approval" ? "thinking" : this.status.state, permission: null });
    if (next) this.emit("permission", next);
  }

  pendingRequests(): PermissionRequest[] {
    return this.pending.map((p) => p.request);
  }

  respond(requestId: string, answer: Decision): boolean {
    const i = this.pending.findIndex((p) => p.request.requestId === requestId);
    if (i < 0) return false;
    const [p] = this.pending.splice(i, 1);
    let decision: Decision = isDecision(answer) ? answer : "deny";
    if (decision === "allow-always" && !p.request.allowAlways) decision = "deny";
    void this.server().then((s) => s?.respond(p.rpcId, decisionFor(p.method, decision, p.params)));
    this.showNext();
    return true;
  }

  // ------------------------------------------------------------ controls

  async interrupt() {
    this.stopRequested = true;
    const returned = [...this.queue];
    this.queue = [];
    if (returned.length) this.emit("returned", returned);
    for (const p of this.pending) void this.server().then((s) => s?.respond(p.rpcId, denyFor(p.method)));
    this.pending = [];
    if (!this.threadId || !this.turnId) {
      if (this.busy) this.set({ state: "idle", activity: null, permission: null, streamingText: "", queued: [] });
      return;
    }
    try {
      const s = await codexHub.get();
      await s.request("turn/interrupt", { threadId: this.threadId, turnId: this.turnId });
    } catch (e) {
      log("codex", `interrupt failed: ${(e as Error).message}`);
      this.set({ state: "idle", activity: null, permission: null, streamingText: "" });
    }
  }

  async setModel(model: string) {
    this.model = model;
    this.writer?.setModel(model);
    this.set({ model });
  }

  async setPermissionMode(mode: PermissionMode) {
    this.mode = mode;
    this.set({ permissionMode: mode });
  }

  async setEffort(level: EffortLevel) {
    this.effort = level;
  }

  async models(): Promise<ModelChoice[]> {
    return codexModels();
  }

  async settle() {}

  close() {
    if (this.ended) return;
    this.ended = true;
    if (this.threadId) codexHub.detach(this.threadId);
    for (const p of this.pending) void this.server().then((s) => s?.respond(p.rpcId, denyFor(p.method)));
    this.pending = [];
    if (this.id && this.threadId) saveLink(this.id, { threadId: this.threadId, seenUuid: this.writer?.last ?? linkFor(this.id)?.seenUuid ?? null });
    this.set({ state: this.status.state === "error" ? "error" : "idle", activity: null, permission: null, streamingText: "" });
    this.emit("ended");
  }
}

/** "npm test" → "Running npm test". */
function describe(command: string) {
  const c = command.split("\n")[0];
  return c.length <= 40 ? `Running ${c}` : "Running a command";
}

/** "gpt-6-sol" → "GPT-6 Sol". */
export function labelFor(model: string): string {
  const m = /^gpt-([\d.]+)-(\w+)$/i.exec(model);
  if (m) return `GPT-${m[1]} ${m[2][0].toUpperCase()}${m[2].slice(1)}`;
  return model;
}

/** A usage limit, said the way the app says Claude's. */
export function limitError(message: string): { title: string; body: string; kind?: "limit" } | null {
  if (!/usage limit|rate limit|quota|too many requests|limit reached/i.test(message)) return null;
  return { title: "ChatGPT's usage limit is reached", body: message, kind: "limit" };
}

/** The answer to one of Codex's requests: allowed, for the session, or not. */
export function decisionFor(method: string, decision: Decision, params: Record<string, unknown>): unknown {
  const allow = decision !== "deny";
  if (method === "item/permissions/requestApproval") return allow ? { permissions: params.permissions ?? {}, scope: decision === "allow-always" ? "session" : "turn" } : { permissions: {}, scope: "turn" };
  if (method === "execCommandApproval" || method === "applyPatchApproval") return { decision: allow ? (decision === "allow-always" ? "approved_for_session" : "approved") : "denied" };
  return { decision: allow ? (decision === "allow-always" ? "acceptForSession" : "accept") : "decline" };
}

export function denyFor(method: string): unknown {
  if (method === "item/tool/requestUserInput") return { answers: {} };
  if (method === "mcpServer/elicitation/request") return { action: "decline", content: null, _meta: null };
  return decisionFor(method, "deny", {});
}
