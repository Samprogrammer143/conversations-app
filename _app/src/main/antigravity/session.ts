// A chat answered by a Gemini model, through Google's Antigravity agent (`agy acp`, the Agent
// Client Protocol). To the chat manager it looks like any other session (SessionLike): messages
// in, status out, approvals asked and answered. Underneath it is an Antigravity conversation in
// its own `agy acp` process, and everything said and done is written into the chat's Claude Code
// transcript (codex/history.ts), so the chat stays one conversation whichever company answers.
//
// The same rules as the Codex session:
// - One turn at a time. A turn is "in flight" from the moment it is asked for (before any await),
//   so a second message waits for the next turn; Stop cancels a turn still starting with a token
//   each step checks before it writes anything.
// - An approval belongs to the process that asked: when it ends, its requests are dropped.
// - Nothing runs without asking unless you chose a mode that allows it (Antigravity's own modes).
// - What Antigravity replays when a conversation is loaded is never written again.

import { BROWSER_SERVER, registerChat } from "../browser/owners";
import { registerAgentHost, knownLabel, isStartedAgent, agentDetail, type AgentApproval } from "../agents/start";
import { AGENTS_SERVER } from "../../shared/agent-call";
import type { BrowserApproval } from "../browser/pane";
import fs from "node:fs";
import path from "node:path";
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import type { Attachment, ChatStatus, McpServerInfo, ModelChoice, PermissionRequest } from "../../shared/types";
import type { Decision, EffortLevel, PermissionMode } from "../validate";
import { browserModeOf } from "../bypass";
import { isDecision } from "../validate";
import type { SessionLike } from "../chat/manager";
import type { SessionOptions } from "../chat/session";
import { classifyCommand } from "../chat/destructive";
import { appendEntries, EntryWriter, HISTORY_MAX, lastBoundary, lastUuid, newestTurns, readEntries, toTurns, type Entry } from "../codex/history";
import { codexSharing, insideFolder, SERVER_INSTRUCTIONS, sharedInstructions } from "../codex/session";
import { AWAY_MS, ServerSide, serverTrouble } from "../servers/side";
import { onServerNote, withExists } from "../servers/run";
import { sharedServers } from "../codex/mcp";
import { throughHub } from "../mcp-hub";
import { log } from "../log";
import { projectsDir } from "../paths";
import { encodeCwd } from "../resume-folder";
import { AcpError, AcpProcess } from "./acp";
import { doingOfCall } from "../chat/doing";
import { agyInstall } from "./locate";
import { agyLabel, agyModels, knownAgyModels } from "./models";
import { agyLinkFor, saveAgyLink } from "./links";
import { activityFor, mcpCallOf, pickOption, plainPath, stepsForCall, type AcpToolCall } from "./steps";

/** What Gemini is told about where it runs (once per Antigravity conversation, with its first message). */
export const AGY_NOTE = [
  "You are running inside Pigeon, a desktop app for coding-agent chats, as one of the models the user can switch between in the same chat.",
  "Earlier parts of this conversation may have been answered by Claude (Anthropic's model) or by OpenAI's models through Codex; they are part of this chat's history, and you carry on from them.",
  "The user talks to you in the app's chat window, not a terminal.",
  "",
  "The browser: the app has its own browser beside this chat, through the conversations_browser tools. It is the one the user means by \"the browser\": use it for every web page.",
  "To hand work to another model (Claude, OpenAI or Gemini), use the start_agent tool.",
  "Images you create or save as files in this chat are shown to the user in the chat: say where you saved them.",
  "Don't read or change the Pigeon app's own code, settings or processes to find out how it works, and don't install software or write files outside this chat's folder (other than what the user asked for), without asking the user first.",
].join("\n");

/** The app's permission modes as Antigravity's own (they apply inside `agy`, which enforces them). Bypass is its asking mode, with the app saying yes (bypass.ts). */
export function agyMode(mode: PermissionMode): string {
  return mode === "acceptEdits" ? "accept-edits" : mode === "auto" ? "auto" : mode === "plan" ? "plan" : "default";
}

/** Shared MCP servers (Claude Code's, the hub's addresses for web ones) in ACP's shape. */
export function toAcpServers(servers: Record<string, unknown>): unknown[] {
  const out: unknown[] = [];
  for (const [name, raw] of Object.entries(servers)) {
    const s = (raw ?? {}) as { command?: unknown; args?: unknown; env?: unknown; url?: unknown; http_headers?: unknown; cwd?: unknown };
    if (typeof s.url === "string") {
      const headers = Object.entries((s.http_headers ?? {}) as Record<string, unknown>).map(([k, v]) => ({ name: k, value: String(v) }));
      out.push({ type: "http", name, url: s.url, headers });
    } else if (typeof s.command === "string") {
      const env = Object.entries((s.env ?? {}) as Record<string, unknown>).map(([k, v]) => ({ name: k, value: String(v) }));
      out.push({ name, command: s.command, args: Array.isArray(s.args) ? s.args.map(String) : [], env });
    }
  }
  return out;
}

/** A Gemini model id as Antigravity's model option ("gemini-helium-high" → "gemini-helium"). */
export const baseModel = (model: string) => model.replace(/-(low|medium|high|xhigh|max)$/i, "");

/** A usage limit, said the way the app says Claude's and ChatGPT's. */
export function agyLimitError(message: string): { title: string; body: string; kind: "limit" } | null {
  // The plan's quota, not a passing "too many requests" or a context or token limit.
  if (!/quota|usage limit|resource.?exhausted|out of (ai )?credits|weekly limit|five.?hour limit/i.test(message)) return null;
  return { title: "Google's usage limit is reached", body: message, kind: "limit" };
}

interface AgyApproval {
  /** An MCP tool's "server/tool", for Always allow. */
  mcpKey?: string;
  /** What it would do, where that is there as a whole. */
  input?: Record<string, unknown>;
  rpcId: number | string;
  options: { optionId?: string; kind?: string; name?: string }[];
  request: PermissionRequest;
  /** The process that asked: only it can be answered. */
  proc: AcpProcess;
}
type Pending = AgyApproval | { request: PermissionRequest; answer: (decision: Decision) => void; agent?: boolean };

export interface AgySessionOptions extends SessionOptions {
  transcript?: string;
}

interface TurnToken {
  cancelled: boolean;
}

/** The program a chat runs (tests set a stand-in): `agy acp` by default. */
export const agyCommand: { override: { exe: string; args: string[]; env?: NodeJS.ProcessEnv } | null } = { override: null };

export class AgyChatSession extends EventEmitter implements SessionLike {
  readonly engine = "agy" as const;
  id: string | null;
  readonly cwd: string;
  status: ChatStatus;
  lastActivity = Date.now();
  lastWriteAt = 0;
  used = false;
  private model: string;
  private mode: PermissionMode;
  private effort: EffortLevel | null;
  private proc: AcpProcess | null = null;
  private agySession: string | null = null;
  /** The process the conversation is open in (a new process needs it loaded again). */
  private sessionProc: AcpProcess | null = null;
  /** The note and instructions went with this conversation's first message. */
  private briefed = false;
  /** session/load is replaying the conversation: what it sends is already in the transcript. */
  private loading = false;
  /** The model options Antigravity offers this account (from the conversation it opened), when it said. */
  private modelValues: string[] = [];
  /** Whether this `agy` takes MCP servers over HTTP (the browser, start_agent and the hub's are). */
  private httpMcp = true;
  /** The conversation has the chat's model, effort and mode now (false after a change or a failure: set again before the next prompt). */
  private settingsApplied = false;
  private starting: TurnToken | null = null;
  private turning = false;
  private file: string;
  private writer: EntryWriter | null = null;
  private ended = false;
  private created = false;
  private queue: { text: string; attachments: Attachment[]; context?: string }[] = [];
  private pending: Pending[] = [];
  /** MCP tools you chose "Always allow" for in this chat ("server/tool"): not asked about again. */
  private alwaysMcp = new Set<string>();
  /** The reply being written now (one message of Antigravity's, by its id). */
  private message: { id: string | null; text: string } = { id: null, text: "" };
  private calls = new Map<string, AcpToolCall>();
  private agentLink: ReturnType<typeof registerAgentHost>;
  private browserLink: ReturnType<typeof registerChat> | null = null;

  /** The chat's folder on one of your servers, when it is on one: Antigravity runs there. */
  readonly remote: SessionLike["remote"];
  private side: ServerSide | null = null;
  /** The folder as Antigravity sees it, and it and the computer as the cards say them. */
  private readonly at: string;
  private readonly folderName: string;
  private readonly machine: string;

  constructor(private opts: AgySessionOptions) {
    super();
    const remote = (this.remote = opts.remote ?? null);
    this.at = remote?.path ?? opts.cwd;
    this.folderName = remote?.folder.name ?? path.basename(opts.cwd);
    this.machine = remote?.server.name ?? opts.machine;
    if (remote)
      this.side = new ServerSide(remote, "agy", {
        cwd: opts.cwd,
        rejoin: opts.rejoin ?? null,
        id: () => this.id,
        busy: () => this.busy,
        settings: () => ({ model: this.model, mode: this.mode, effort: this.effort }),
        away: (since) => this.wasAway(since),
      });
    this.id = opts.resume ?? null;
    this.created = !!opts.resume;
    this.cwd = opts.cwd;
    this.model = opts.model ?? "";
    this.mode = opts.permissionMode;
    this.effort = opts.effort ?? null;
    this.file = opts.transcript ?? "";
    this.status = { conversationId: this.id ?? "", state: "idle", activity: null, model: this.model || null, permissionMode: this.mode, contextPercent: null, queued: [], error: null, permission: null, streamingText: "", turnTokens: null };
    this.agentLink = registerAgentHost(() =>
      this.ended
        ? null
        : {
            conversationId: this.id,
            cwd: this.cwd,
            machine: this.machine,
            by: "gemini",
            callerName: this.model ? agyLabel(this.model) : "Gemini",
            mode: this.mode,
            confirm: (request, signal) => this.confirmAgent(request, signal),
            transcript: () => this.file || null,
          },
    );
    this.agentLink.onChange(() => this.set({ agents: this.agentLink.list() }));
  }

  /** Goes on with the Antigravity that carried on (or finished) on the server while Pigeon was closed. */
  rejoin() {
    const run = this.opts.rejoin!;
    this.used = true;
    this.agySession = run.thread ?? null;
    if (!this.id || !this.agySession || !run.request) return this.close();
    if (!this.file) this.file = path.join(projectsDir(), encodeCwd(this.cwd), `${this.id}.jsonl`);
    this.writeFrom(readEntries(this.file));
    this.briefed = true;
    // The tools it was given are there again.
    this.browserServer();
    this.agentsServer();
    this.turning = true;
    this.set({ state: "thinking", activity: null });
    this.browserLink?.resume();
    const { proc, ready } = this.launch();
    this.proc = this.sessionProc = proc;
    const answer = proc.answerTo<{ stopReason?: string }>(run.request, "session/prompt");
    void answer.then(
      (r) => this.endTurn(r?.stopReason ?? "end_turn"),
      (e: Error) => {
        this.turning = false;
        this.fail(e);
      },
    );
    void ready.then(
      () => this.side?.proc?.wasBusy && this.wasAway(run.seen),
      () => {},
    );
  }

  private wasAway(since: number) {
    if (Date.now() - since >= AWAY_MS) this.set({ away: { since: new Date(since).toISOString(), until: new Date().toISOString() } });
  }

  private writeFrom(before: Entry[]) {
    this.writer = new EntryWriter({ sessionId: this.id!, cwd: this.cwd, threadId: `agy:${this.agySession}`, model: this.model, version: `antigravity ${this.remote ? "" : (agyInstall().version ?? "")}`.trim() }, lastUuid(before));
  }

  get agentsRunning() {
    return this.agentLink.running() > 0;
  }

  agentDetail(agentId: string) {
    return isStartedAgent(agentId) ? agentDetail(agentId) : null;
  }

  async stopAgent(agentId: string): Promise<boolean> {
    return this.agentLink.stop(agentId);
  }

  get alive() {
    return !this.ended;
  }

  get busy() {
    return !!this.starting || this.turning || ["starting", "thinking", "running-tool", "writing", "waiting-approval"].includes(this.status.state);
  }

  private set(patch: Partial<ChatStatus>) {
    if (patch.state && patch.doing === undefined) patch.doing = null;
    this.status = { ...this.status, ...patch, conversationId: this.id ?? "" };
    this.lastActivity = Date.now();
    this.emit("status", this.status);
  }

  start(first: string, attachments: Attachment[] = [], context?: string) {
    this.send(first, attachments, context);
  }

  send(text: string, attachments: Attachment[] = [], context?: string) {
    if (this.ended) return;
    // Antigravity takes one message per turn: one sent while it works goes next, in order.
    if (this.busy) {
      this.queue.push({ text, attachments, context });
      this.set({ queued: this.queue.map((q) => q.text) });
      return;
    }
    void this.runTurn(text, attachments, context);
  }

  /** The running `agy acp` (started if it isn't). */
  private async process(): Promise<AcpProcess> {
    if (this.proc?.alive) return this.proc;
    const { proc, ready } = this.launch();
    await ready;
    this.proc = proc;
    return proc;
  }

  private launch(): { proc: AcpProcess; ready: Promise<void> } {
    let proc: AcpProcess;
    if (this.side) proc = new AcpProcess("agy", [], this.at, {}, this.side.start());
    else {
      const o = agyCommand.override;
      const exe = o?.exe ?? agyInstall().path ?? agyInstall(true).path;
      if (!exe) throw new NotInstalled();
      proc = new AcpProcess(exe, o?.args ?? ["acp"], this.cwd, { ...process.env, ...(o?.env ?? {}) });
    }
    proc.on("update", (sid: string, update: Record<string, unknown>) => {
      if (proc === this.proc && sid === this.agySession) this.onUpdate(update);
    });
    proc.on("request", (id: number | string, method: string, params: Record<string, unknown>) => this.onRequest(proc, id, method, params));
    proc.on("exit", () => {
      if (proc !== this.proc) return;
      this.browserLink?.cancel();
      this.dropPending();
      this.proc = null;
      this.sessionProc = null;
      this.agySession = null;
      // A turn in flight hears it from its own request (it fails once, there); anything else stuck is let go here.
      if (this.busy && !this.starting && !this.turning) this.fail(new Error("Antigravity stopped"));
    });
    // Only a process that has shaken hands is used; one that hasn't is ended.
    const ready = proc.ready.then(
      (init) => {
        this.httpMcp = init?.agentCapabilities?.mcpCapabilities?.http !== false;
      },
      (e) => {
        proc.close();
        throw e;
      },
    );
    return { proc, ready };
  }

  /** One message: Antigravity brought up to date, your message written to the transcript, the prompt sent. */
  private async runTurn(text: string, attachments: Attachment[], context?: string) {
    const token: TurnToken = { cancelled: false };
    this.starting = token;
    this.used = true;
    this.message = { id: null, text: "" };
    this.set({ state: "starting", activity: this.agySession ? null : "Starting Gemini", error: null, streamingText: "", turnTokens: null });
    try {
      if (!this.id) {
        this.id = randomUUID();
        this.file = path.join(projectsDir(), encodeCwd(this.cwd), `${this.id}.jsonl`);
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
      } else if (!this.file) this.file = path.join(projectsDir(), encodeCwd(this.cwd), `${this.id}.jsonl`);
      await this.side?.fresh(this.created ? this.id : null);
      if (token.cancelled) return this.cancelledStart();
      const proc = await this.process();
      if (token.cancelled) return this.cancelledStart();
      const before = readEntries(this.file);
      // The conversation's place in the transcript must still be there; otherwise (the file was
      // replaced by an older copy) a new conversation gets the whole chat, never a repeat.
      let link = this.created ? agyLinkFor(this.id) : null;
      if (link && link.seenUuid && !before.some((e) => e.uuid === link!.seenUuid)) link = null;
      if (!link && this.agySession && this.sessionProc === proc) link = { sessionId: this.agySession, seenUuid: this.writer?.last ?? null };
      await this.openSession(proc, link);
      if (token.cancelled) return this.cancelledStart();
      // The chat's model, effort and mode, set before every prompt they changed for (a model or mode it can't take is said, never run on quietly).
      if (!this.settingsApplied) await this.applySettings(proc);
      if (token.cancelled) return this.cancelledStart();
      // Everything the conversation hasn't seen (Claude's or Codex's turns since), before your message.
      const seen = link && link.sessionId === this.agySession ? link.seenUuid : null;
      const history = historyText(before, seen, `agy:${this.agySession}`);
      this.writeFrom(before);
      this.write([this.writer!.user(text, attachments)]);
      if (!this.created) {
        this.created = true;
        this.emit("created", this.id);
      }
      const brief = this.briefed ? "" : [AGY_NOTE, this.remote ? `${onServerNote(this.remote)}\n${SERVER_INSTRUCTIONS}` : codexSharing.instructions ? sharedInstructions(this.cwd) : ""].filter(Boolean).join("\n\n");
      this.briefed = true;
      const prompt = [
        { type: "text", text: [brief && `[Pigeon app]\n${brief}`, history, context ? `${text}\n\n${context}` : text].filter(Boolean).join("\n\n") },
        ...attachments.map((a) => ({ type: "image", mimeType: a.mediaType, data: a.data })),
      ];
      // Saved before the prompt goes: a crash never hands the same turns over twice.
      saveAgyLink(this.id, { sessionId: this.agySession!, seenUuid: this.writer!.last });
      if (token.cancelled) return this.cancelledStart();
      this.set({ state: "thinking", activity: null });
      this.browserLink?.resume();
      if (this.starting === token) this.starting = null;
      this.turning = true;
      const r = await proc.request<{ stopReason?: string; usage?: { inputTokens?: number; outputTokens?: number } }>("session/prompt", { sessionId: this.agySession, prompt }, null, (request) => {
        // Everything it said before this prompt is dealt with.
        this.side?.proc?.settled();
        this.side?.keep({ chatId: this.id, thread: this.agySession, request, model: this.model });
      });
      this.endTurn(r?.stopReason ?? "end_turn");
    } catch (e) {
      if (this.starting === token) this.starting = null;
      this.turning = false;
      this.fail(e as Error);
    }
  }

  /** The chat's Antigravity conversation in this process: loaded if it has one, otherwise a new one. */
  private async openSession(proc: AcpProcess, link: { sessionId: string } | null) {
    if (this.agySession && this.sessionProc === proc) return;
    this.agySession = null;
    const mcpServers = this.mcpServers();
    if (link) {
      this.loading = true;
      try {
        const r = await proc.request<SessionInfo>("session/load", { sessionId: link.sessionId, cwd: this.at, mcpServers }, 60_000);
        this.modelValues = modelValuesOf(r);
        this.agySession = link.sessionId;
        // It has had the note before, in this conversation.
        this.briefed = true;
      } catch (e) {
        if (isAuthError(e)) throw new NotSignedIn();
        log("antigravity", `couldn't load conversation ${link.sessionId}: ${(e as Error).message}; starting a new one`);
      } finally {
        this.loading = false;
      }
    }
    if (!this.agySession) {
      let r: SessionInfo;
      try {
        r = await proc.request<SessionInfo>("session/new", { cwd: this.at, mcpServers }, 60_000);
      } catch (e) {
        if (isAuthError(e)) throw new NotSignedIn();
        throw e;
      }
      if (!r.sessionId) throw new Error("Antigravity didn't start a conversation");
      this.modelValues = modelValuesOf(r);
      this.agySession = r.sessionId;
      this.briefed = false;
      if (this.id && this.created) saveAgyLink(this.id, null);
    }
    this.sessionProc = proc;
    // A conversation just opened has Antigravity's defaults: the chat's settings go before its prompt.
    this.settingsApplied = false;
  }

  private async applySettings(proc: AcpProcess) {
    if (!this.agySession) return;
    this.settingsApplied = false;
    const label = this.model ? agyLabel(this.model) : "";
    if (this.model && this.modelValues.length && !this.modelValues.includes(baseModel(this.model))) throw new Error(`${label} isn't available on this Google plan. Pick another Gemini model.`);
    try {
      await proc.request("session/set_mode", { sessionId: this.agySession, modeId: agyMode(this.mode) }, 30_000);
    } catch (e) {
      // Plan must hold; the other modes still ask the app before anything runs.
      if (this.mode === "plan") throw new Error(`Gemini couldn't be put in Plan mode: ${(e as Error).message}`);
      log("antigravity", `mode: ${(e as Error).message}`);
    }
    if (this.model) {
      try {
        await proc.request("session/set_config_option", { sessionId: this.agySession, configId: "model", value: baseModel(this.model) }, 30_000);
      } catch (e) {
        throw new Error(`Gemini couldn't switch to ${label}: ${(e as Error).message}`);
      }
    }
    if (this.effort) await proc.request("session/set_config_option", { sessionId: this.agySession, configId: "thought_level", value: this.effort === "max" ? "xhigh" : this.effort }, 30_000).catch((e) => log("antigravity", `effort: ${(e as Error).message}`));
    this.settingsApplied = true;
  }

  /** The servers handed to the conversation: Claude Code's shared ones (web ones through the hub), the browser, start_agent. */
  private mcpServers(): unknown[] {
    const shared = codexSharing.tools && !this.remote ? throughHub(sharedServers(this.cwd, undefined, undefined, { plugins: true }).servers, this.cwd, "gemini") : {};
    const all = toAcpServers({ ...shared, ...this.browserServer(), ...this.agentsServer() }) as { type?: string }[];
    return this.httpMcp ? all : all.filter((s) => s.type !== "http");
  }

  private write(entries: Entry[]) {
    if (!entries.length) return;
    try {
      appendEntries(this.file, entries);
      this.lastWriteAt = Date.now();
      this.side?.mirrorSoon();
    } catch (e) {
      log("antigravity", `couldn't write to the transcript: ${(e as Error).message}`);
    }
  }

  // ------------------------------------------------------------ what Antigravity says

  /** The reply written so far goes into the transcript (before a step, or at the turn's end). */
  private flushMessage() {
    const t = this.message.text.trim();
    if (t && this.writer) this.write([this.writer.assistantText(t)]);
    // (What brought this about, the line being read now, isn't dealt with yet.)
    if (this.message.text && !this.calls.size) this.side?.proc?.settled(1);
    this.message = { id: null, text: "" };
    this.set({ streamingText: "" });
  }

  private onUpdate(u: Record<string, unknown>) {
    // Only what a prompt of ours brings: a load's replay (or anything late after it) is already in the transcript.
    if (this.loading || !this.turning) return;
    this.lastActivity = Date.now();
    switch (u.sessionUpdate) {
      case "agent_message_chunk": {
        const c = u.content as { type?: string; text?: string } | undefined;
        const id = typeof u.messageId === "string" ? u.messageId : null;
        if (id && this.message.id && id !== this.message.id) this.flushMessage();
        this.message.id = id ?? this.message.id;
        if (c?.type === "text" && c.text) this.message.text += c.text;
        this.set({ state: "writing", activity: null, streamingText: this.message.text });
        return;
      }
      case "agent_thought_chunk":
        if (this.status.state !== "writing") this.set({ state: "thinking", activity: null });
        return;
      case "tool_call":
      case "tool_call_update": {
        const id = String(u.toolCallId ?? "");
        if (!id) return;
        if (u.sessionUpdate === "tool_call") this.flushMessage();
        const call = { ...(this.calls.get(id) ?? {}), ...(u as AcpToolCall) };
        this.calls.set(id, call);
        if (call.status === "completed" || call.status === "failed") {
          this.calls.delete(id);
          if (this.writer) this.write(stepsForCall(this.writer, call));
          if (!this.calls.size && !this.message.text) this.side?.proc?.settled();
          if (this.status.state === "running-tool") this.set({ state: "thinking", activity: null });
        } else if (this.status.state !== "waiting-approval") this.set({ state: "running-tool", activity: activityFor(call), doing: doingOfCall(call.kind, mcpCallOf(call)?.server ?? null) });
        return;
      }
      case "usage_update": {
        const used = Number(u.used), size = Number(u.size);
        // The reply's own output so far, as Claude's turns count it.
        const turn = (u._meta as { antigravity?: { turnUsage?: { outputTokens?: number } } } | undefined)?.antigravity?.turnUsage;
        this.set({ ...(used > 0 && size > 0 ? { contextPercent: Math.min(100, Math.round((used / size) * 100)) } : {}), ...(typeof turn?.outputTokens === "number" ? { turnTokens: turn.outputTokens } : {}) });
        return;
      }
      default:
        return;
    }
  }

  private endTurn(stopReason: string) {
    this.turning = false;
    this.flushMessage();
    // Calls still open (cut off by Stop) are written as they stand.
    for (const call of this.calls.values()) if (this.writer) this.write(stepsForCall(this.writer, { ...call, status: "failed" }));
    this.calls.clear();
    this.side?.proc?.settled();
    this.side?.keep({ request: 0 });
    this.browserLink?.cancel();
    this.answerPending("deny");
    if (this.id && this.agySession) saveAgyLink(this.id, { sessionId: this.agySession, seenUuid: this.writer?.last ?? null });
    if (stopReason === "refusal") this.set({ state: "error", activity: null, permission: null, streamingText: "", error: { title: "Gemini declined to answer", body: "Antigravity's model refused this request." } });
    else this.set({ state: "idle", activity: null, permission: null, streamingText: "", queued: this.queue.map((q) => q.text) });
    if (stopReason === "cancelled") return;
    const next = this.queue.shift();
    if (next) {
      this.set({ queued: this.queue.map((q) => q.text) });
      void this.runTurn(next.text, next.attachments, next.context);
    }
  }

  private cancelledStart() {
    this.starting = null;
    this.set({ state: "idle", activity: null, permission: null, streamingText: "" });
    const next = this.queue.shift();
    if (next) {
      this.set({ queued: this.queue.map((q) => q.text) });
      void this.runTurn(next.text, next.attachments, next.context);
    }
  }

  private returnQueue() {
    const returned = [...this.queue];
    this.queue = [];
    this.set({ queued: [] });
    if (returned.length) this.emit("returned", returned);
  }

  private fail(e: Error) {
    this.browserLink?.cancel();
    this.flushMessage();
    for (const call of this.calls.values()) if (this.writer) this.write(stepsForCall(this.writer, { ...call, status: "failed" }));
    this.calls.clear();
    log("antigravity", `chat ${this.id} failed: ${e.message}`);
    this.dropPending();
    const limit = agyLimitError(e.message);
    this.set({
      state: "error",
      activity: null,
      permission: null,
      streamingText: "",
      error:
        (this.remote && serverTrouble(this.remote, "Antigravity", e.message, e instanceof NotSignedIn)) ??
        (e instanceof NotSignedIn
          ? { title: "Antigravity isn't signed in to Google", body: "Sign in under Settings > Connections, then send your message again." }
          : e instanceof NotInstalled
            ? { title: "Antigravity isn't installed", body: "Install it from Settings > Connections (Gemini), then send your message again." }
            : (limit ?? { title: "Gemini stopped", body: e.message })),
    });
    if (limit) this.emit("limit", e.message);
    this.returnQueue();
    if (!this.created) {
      this.ended = true;
      this.emit("ended");
    }
  }

  // ------------------------------------------------------------ approvals

  private async onRequest(proc: AcpProcess, rpcId: number | string, method: string, params: Record<string, unknown>) {
    if (method !== "session/request_permission" || params.sessionId !== this.agySession || proc !== this.proc) {
      // The app offers no file or terminal access of its own: Antigravity does that itself.
      proc.respondError(rpcId, `Pigeon doesn't handle ${method}`);
      return;
    }
    const call = (params.toolCall ?? {}) as AcpToolCall;
    const options = (Array.isArray(params.options) ? params.options : []) as AgyApproval["options"];
    const allowNow = () => {
      const yes = pickOption(options, "allow");
      if (!yes) return false;
      proc.respond(rpcId, { outcome: { outcome: "selected", optionId: yes } });
      return true;
    };
    const mcp = mcpCallOf(call);
    // The app holds the mode too, as it does for Codex: Plan changes nothing, and Accept edits lets
    // through edits whose files are all inside the project (anything else still asks).
    if (this.mode === "plan") {
      const no = pickOption(options, "reject");
      proc.respond(rpcId, no ? { outcome: { outcome: "selected", optionId: no } } : { outcome: { outcome: "cancelled" } });
      return;
    }
    if (this.mode === "bypassPermissions" && allowNow()) return;
    if (this.mode === "acceptEdits" && call.kind === "edit") {
      const files = [...(call.locations ?? []).map((l) => l.path), ...(call.content ?? []).map((c) => c.path)].filter((p): p is string => !!p).map(plainPath);
      const yes = pickOption(options, "allow");
      if (yes && files.length && (this.remote ? await this.remote.inside(files) : files.every((f) => insideFolder(f, this.cwd)))) {
        proc.respond(rpcId, { outcome: { outcome: "selected", optionId: yes } });
        return;
      }
    }
    // Antigravity asks before every MCP tool, whatever its mode. In Auto they go ahead, as Claude's
    // do; one you chose "Always allow" for in this chat goes ahead from then on.
    if (mcp && (this.mode === "auto" || (mcp.named && this.alwaysMcp.has(`${mcp.server}/${mcp.tool}`))) && allowNow()) return;
    const who = this.model ? agyLabel(this.model) : "Gemini";
    const folder = this.folderName;
    const args = call.args ?? call.rawInput ?? {};
    const base = { requestId: `agy-${String(rpcId)}-${randomUUID().slice(0, 8)}`, conversationId: this.id ?? "", createdAt: new Date().toISOString() };
    const canAlways = options.some((o) => o.kind === "allow_always");
    let request: PermissionRequest;
    if (mcp) {
      request = {
        ...base,
        toolName: `mcp__${mcp.server}__${mcp.tool}`,
        title: `Allow ${who} to use ${mcp.tool} (${mcp.server})?`,
        context: [who, "MCP tool", `in ${folder}`, this.machine].join("  ·  "),
        body: Object.keys(mcp.args).length ? JSON.stringify(mcp.args, null, 2).slice(0, 2000) : null,
        consequence: null,
        destructive: false,
        // The app remembers it for this chat (Antigravity offers only once), for a call that names its tool.
        allowAlways: mcp.named,
      };
    } else if (call.kind === "execute") {
      const command = String(args.CommandLine ?? args.command ?? call.title ?? "");
      const v = this.remote ? await withExists(this.remote, (exists) => classifyCommand(command, this.at, { exists })) : classifyCommand(command, this.cwd);
      request = {
        ...base,
        toolName: "Bash",
        title: v.deletesFiles ? "Allow a command that permanently deletes files?" : v.destructive ? "Allow a command that can't be undone?" : `Allow ${who} to run this command?`,
        context: [who, "command", `in ${folder}`, this.machine].join("  ·  "),
        body: command || null,
        consequence: v.consequence ?? null,
        destructive: v.destructive,
        allowAlways: canAlways && !v.destructive,
      };
    } else if (call.kind === "edit") {
      const files = [...new Set([...(call.locations ?? []).map((l) => l.path).filter((p): p is string => !!p), ...(call.content ?? []).map((c) => c.path).filter((p): p is string => !!p)])].map(plainPath);
      request = {
        ...base,
        toolName: "Edit",
        title: `Allow ${who} to change files?`,
        context: [who, "edit", `in ${folder}`, this.machine].join("  ·  "),
        body: files.length ? files.join("\n") : (call.title ?? null),
        consequence: null,
        destructive: false,
        allowAlways: canAlways,
      };
    } else {
      request = {
        ...base,
        toolName: call.name ?? "Tool",
        title: `Allow ${who} to ${call.title ? call.title[0].toLowerCase() + call.title.slice(1) : "use a tool"}?`,
        context: [who, call.kind ?? "tool", `in ${folder}`, this.machine].join("  ·  "),
        body: Object.keys(args).length ? JSON.stringify(args, null, 2).slice(0, 2000) : null,
        consequence: null,
        destructive: false,
        allowAlways: canAlways,
      };
    }
    // (Finding out took a moment: the turn may have been stopped meanwhile.)
    if (this.remote && (this.ended || !this.turning)) return proc.respond(rpcId, { outcome: { outcome: "cancelled" } });
    if (this.mode === "bypassPermissions" && allowNow()) return;
    this.pending.push({ rpcId, options, request, proc, mcpKey: mcp?.named ? `${mcp.server}/${mcp.tool}` : undefined, input: mcp ? (mcp.named ? mcp.args : undefined) : call.kind === "execute" && (args.CommandLine ?? args.command) ? { command: request.body } : undefined });
    this.showNext();
  }

  private showNext() {
    const next = this.pending[0]?.request ?? null;
    if (next) {
      this.set({ state: "waiting-approval", permission: next });
      this.emit("permission", next);
    } else this.set({ state: this.turning || this.starting ? "thinking" : this.status.state === "waiting-approval" ? "idle" : this.status.state, permission: null });
  }

  /** The option Antigravity offered for a decision. */
  private optionFor(p: AgyApproval, decision: Decision): string | null {
    return decision === "deny" ? pickOption(p.options, "reject") : pickOption(p.options, "allow", decision === "allow-always" ? "always" : "once");
  }

  private settleApproval(p: Pending, decision: Decision) {
    if ("answer" in p) return p.answer(decision);
    if (!p.proc.alive) return;
    if (decision === "allow-always" && p.mcpKey) this.alwaysMcp.add(p.mcpKey);
    const optionId = this.optionFor(p, decision);
    p.proc.respond(p.rpcId, optionId ? { outcome: { outcome: "selected", optionId } } : { outcome: { outcome: "cancelled" } });
  }

  private answerPending(decision: Decision) {
    const keep = this.pending.filter((p) => "agent" in p && p.agent);
    for (const p of this.pending) if (!keep.includes(p)) this.settleApproval(p, decision);
    this.pending = keep;
  }

  private dropPending() {
    for (const p of this.pending) if ("answer" in p) p.answer("deny");
    this.pending = [];
    if (this.status.permission) this.set({ permission: null });
  }

  pendingRequests(): PermissionRequest[] {
    return this.pending.filter((p) => "answer" in p || p.proc.alive).map((p) => p.request);
  }
  /** Commands, and tools it names: those are there as a whole. */
  pendingInput(requestId: string): Record<string, unknown> | null {
    const p = this.pending.find((x) => x.request.requestId === requestId);
    return p && !("answer" in p) ? (p.input ?? null) : null;
  }

  respond(requestId: string, answer: Decision): boolean {
    const i = this.pending.findIndex((p) => p.request.requestId === requestId);
    if (i < 0) return false;
    const [p] = this.pending.splice(i, 1);
    let decision: Decision = isDecision(answer) ? answer : "deny";
    if (decision === "allow-always" && !p.request.allowAlways) decision = "deny";
    this.settleApproval(p, decision);
    this.showNext();
    return true;
  }

  private confirmBrowser(approval: BrowserApproval, signal: AbortSignal): Promise<boolean> {
    if (signal.aborted || this.ended || this.mode === "plan") return Promise.resolve(false);
    const requestId = randomUUID();
    const request: PermissionRequest = {
      ...approval,
      requestId,
      conversationId: this.id ?? "",
      toolName: "Browser",
      title: "Allow Gemini to " + approval.title[0].toLowerCase() + approval.title.slice(1),
      context: ["Browser", `in ${this.folderName}`, this.machine].join("  ·  "),
      consequence: approval.why ?? "Gemini acts in this workspace's browser.",
      destructive: false,
      allowAlways: false,
      createdAt: new Date().toISOString(),
    };
    return new Promise((resolve) => {
      const cancel = () => this.respond(requestId, "deny");
      this.pending.push({
        request,
        answer: (decision) => {
          signal.removeEventListener("abort", cancel);
          resolve(decision === "allow" && !signal.aborted);
        },
      });
      signal.addEventListener("abort", cancel, { once: true });
      this.showNext();
    });
  }

  private confirmAgent(approval: AgentApproval, signal: AbortSignal): Promise<Decision> {
    if (signal.aborted || this.ended) return Promise.resolve("deny");
    const requestId = randomUUID();
    const request: PermissionRequest = { ...approval, requestId, conversationId: this.id ?? "", createdAt: new Date().toISOString() };
    return new Promise((resolve) => {
      const cancel = () => this.respond(requestId, "deny");
      this.pending.push({
        request,
        agent: true,
        answer: (decision) => {
          signal.removeEventListener("abort", cancel);
          resolve(signal.aborted ? "deny" : decision);
        },
      });
      signal.addEventListener("abort", cancel, { once: true });
      this.showNext();
    });
  }

  // ------------------------------------------------------------ controls

  async interrupt() {
    this.browserLink?.cancel();
    this.agentLink.stopAll();
    if (this.starting) {
      this.starting.cancelled = true;
      this.set({ state: "idle", activity: null, permission: null, streamingText: "" });
    }
    this.returnQueue();
    // Waiting approvals are answered as cancelled, as ACP asks when a prompt is cancelled.
    for (const p of this.pending) if (!("answer" in p) && p.proc.alive) p.proc.respond(p.rpcId, { outcome: { outcome: "cancelled" } });
    this.pending = this.pending.filter((p) => "answer" in p && (p as { agent?: boolean }).agent);
    if (this.turning && this.proc?.alive && this.agySession) this.proc.notify("session/cancel", { sessionId: this.agySession });
    else if (!this.starting && this.busy) this.set({ state: "idle", activity: null, permission: null, streamingText: "" });
  }

  async setModel(model: string) {
    this.model = model;
    this.side?.keep({ model });
    this.writer?.setModel(model);
    this.set({ model });
    // Set (and checked against the plan) before the next prompt, where a failure is said.
    this.settingsApplied = false;
  }

  async setPermissionMode(mode: PermissionMode) {
    this.mode = mode;
    this.side?.keep({ mode });
    this.agentLink.modeChanged(mode);
    if (mode === "plan") {
      this.browserLink?.cancel();
      if (this.busy && !this.ended) this.browserLink?.resume();
    }
    this.set({ permissionMode: mode });
    // A card already open is answered too (not a page in the browser, nor an agent's).
    if (mode === "bypassPermissions") {
      const open = this.pending.filter((p) => !("answer" in p));
      this.pending = this.pending.filter((p) => "answer" in p);
      for (const p of open) this.settleApproval(p, "allow");
      if (open.length) this.showNext();
    }
    // At once, for a reply under way (the app holds Plan and Accept edits itself meanwhile); a failure is tried again before the next prompt.
    if (this.agySession && this.proc?.alive && this.sessionProc === this.proc)
      await this.proc.request("session/set_mode", { sessionId: this.agySession, modeId: agyMode(mode) }, 30_000).catch((e) => {
        this.settingsApplied = false;
        log("antigravity", `mode: ${(e as Error).message}`);
      });
  }

  async setEffort(level: EffortLevel) {
    this.effort = level;
    this.side?.keep({ effort: level });
    this.settingsApplied = false;
  }

  async models(): Promise<ModelChoice[]> {
    const known = knownAgyModels();
    return known.length ? known : agyModels();
  }

  async settle() {}

  // ------------------------------------------------------------ the /mcp panel

  /** The servers handed to the conversation (Antigravity reports no status of its own over ACP). */
  async mcpStatus(): Promise<McpServerInfo[]> {
    const shared = codexSharing.tools && !this.remote ? sharedServers(this.cwd, undefined, undefined, { plugins: true }) : null;
    return Object.keys(shared?.servers ?? {}).map((name) => ({ name, status: "connected", scope: "user" }) as unknown as McpServerInfo);
  }

  async mcpToggle(name: string, _on: boolean): Promise<void> {
    throw new Error(`Gemini can't turn ${name} on or off for one chat. Change it where it is set up, or turn off Settings > Chats > Connected tools.`);
  }

  private agentsServer(): Record<string, unknown> {
    const url = this.side ? this.side.tool("agents", this.agentLink.url) : this.agentLink.url;
    return url ? { [AGENTS_SERVER]: { url } } : {};
  }

  private browserServer(): Record<string, unknown> {
    if (!this.browserLink?.url) {
      this.browserLink?.release();
      this.browserLink = registerChat(() =>
        this.busy && !this.ended
          ? {
              model: this.model,
              conversationId: this.id,
              auto: browserModeOf(this.mode) === "auto",
              mode: browserModeOf(this.mode),
              confirm: (request, signal) => this.confirmBrowser(request, signal),
            }
          : null,
      );
    }
    const url = this.side ? this.side.tool("browser", this.browserLink.url) : this.browserLink.url;
    return url ? { [BROWSER_SERVER]: { url } } : {};
  }

  close() {
    if (this.ended) return;
    this.browserLink?.release();
    this.agentLink.release();
    this.ended = true;
    if (this.starting) this.starting.cancelled = true;
    if (this.turning && this.proc?.alive && this.agySession) this.proc.notify("session/cancel", { sessionId: this.agySession });
    this.answerPending("deny");
    if (this.id && this.agySession && this.writer) saveAgyLink(this.id, { sessionId: this.agySession, seenUuid: this.writer.last });
    this.proc?.close();
    this.proc = null;
    this.side?.end();
    this.set({ state: this.status.state === "error" ? "error" : "idle", activity: null, permission: null, streamingText: "" });
    this.emit("ended");
  }
}

/**
 * The turns the conversation hasn't seen, as one block of text before your message: everything
 * after `seenUuid` that this conversation didn't write itself (Claude's turns, Codex's, another
 * PC's), the newest HISTORY_MAX characters of it, tool outputs cut short.
 */
export function historyText(entries: Entry[], seenUuid: string | null, ownThread: string): string {
  // From the chat's last summary on (Claude Code's compaction, or a handoff), as Claude reads it.
  let from = lastBoundary(entries);
  if (seenUuid) {
    const i = entries.findIndex((e) => e.uuid === seenUuid);
    if (i >= 0) from = Math.max(from, i + 1);
  }
  const turns = toTurns(entries.slice(from).filter((e) => e.codex?.threadId !== ownThread));
  if (!turns.length) return "";
  const { kept, from: left } = newestTurns(turns, HISTORY_MAX);
  const head = seenUuid
    ? "[Pigeon app: what was said in this chat since your last reply, by other models. Carry on from it.]"
    : `[Pigeon app: this chat so far, before this message${left ? ` (its first ${left} turns left out to fit)` : ""}. Earlier replies may come from other models; carry on from them.]`;
  return [head, ...kept.map((t) => `${t.role === "user" ? "User" : "Assistant"}:\n${t.text}`), "[End of the earlier chat. The user's new message follows.]"].join("\n\n");
}

const isAuthError = (e: unknown) => e instanceof AcpError && (e.code === -32000 || /authentication required|not signed in/i.test(e.message));

/** What session/new and session/load say about the conversation's options. */
interface SessionInfo {
  sessionId?: string;
  models?: { availableModels?: { modelId?: string }[] };
  configOptions?: { id?: string; options?: { value?: string }[] }[];
}

/** The model values the conversation takes ("gemini-helium"), from its model option (or its model list). */
export function modelValuesOf(r: SessionInfo | null | undefined): string[] {
  const opt = r?.configOptions?.find((o) => o.id === "model")?.options?.map((o) => o.value).filter((v): v is string => !!v) ?? [];
  if (opt.length) return opt;
  return [...new Set((r?.models?.availableModels ?? []).map((m) => m.modelId).filter((v): v is string => !!v).map(baseModel))];
}

class NotSignedIn extends Error {
  constructor() {
    super("Antigravity isn't signed in to Google");
  }
}

class NotInstalled extends Error {
  constructor() {
    super("Antigravity isn't installed");
  }
}
