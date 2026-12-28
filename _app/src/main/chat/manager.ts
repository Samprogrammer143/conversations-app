// In-app chat: one ChatSession per conversation, plus the rules around them.
// - One writer at a time. A conversation is never started twice (a start is
//   registered before anything is awaited), never sent to while a Claude Code
//   terminal on this PC has it open (checked before every start and every send),
//   and the newest copy is fetched before resuming.
// - A start in flight can be called off: Stop, and handing the conversation to a
//   terminal (release), cancel it, and no session is created afterwards.
// - Approvals while the window is closed: the request is pinned in the tray,
//   the tray icon gets a badge, and one Windows notification is raised.

import path from "node:path";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import type { AgentDetail, Attachment, ChatStatus, McpActionResult, McpPanelData, McpServerInfo, PermissionRequest, SlashCommandInfo } from "../../shared/types";
import { probeMcp } from "./mcp";
import { claudeInstalledAt, commandsFor, knownModels, remember, type ModelChoice } from "./models";
import type { Decision, EffortLevel, PermissionMode } from "../validate";
import { ChatSession, type ReturnedMessage, type SessionOptions } from "./session";
import { runShell, runShellOn, shellMessages, type RunningShell } from "./shell";
import { log } from "../log";
import { projectsDir } from "../paths";
import { encodeCwd } from "../resume-folder";
import { agentLogFile, mergeAgentLogs, readAgentLog, workflowLogFile, type AgentResult } from "./agents";
import { PC } from "../words";
import { CodexChatSession } from "../codex/session";
import { appendEntries, claudeHandover, handoffEntries, lastBoundary, lastReplyIsCodex, lastReplyModel, readForHandover } from "../codex/history";
import { AgyChatSession } from "../antigravity/session";
import { agyModels, isAgyModel, knownAgyModels } from "../antigravity/models";
import { codexModels, isCodexModel, knownCodexModels } from "../codex/models";
import { encodeCwd as encodeFolder } from "../resume-folder";
import { agentDetail as startedAgentDetail, isStartedAgent, stopAgentById } from "../agents/start";
import { remoteFor, type RemoteFolder, type Run } from "../servers";

export interface ChatManagerLike extends EventEmitter {
  isRunning(id: string): boolean;
  runningIds(): Set<string>;
  stop(id: string): Promise<void>;
  status(id: string): ChatStatus | null;
  pendingPermissions(): PermissionRequest[];
}

export type McpAction = "reconnect" | "enable" | "disable" | "signin" | "callback" | "signout";

export interface StartArgs {
  /** Existing conversation id, or null for a new chat. */
  id: string | null;
  text: string;
  cwd: string;
  model?: string | null;
  permissionMode?: PermissionMode;
  effort?: EffortLevel | null;
  attachments?: Attachment[];
  /** The app's note for Claude about the chats the message links to (see refs.ts). */
  context?: string;
  /** A "!" command's record (input, output) to write instead of a message: no turn starts. */
  shell?: [string, string];
  /** Start Claude Code with nothing to send (for /mcp): no turn starts. */
  idle?: boolean;
  /** Switching to another company's model: the model left writes a handoff brief, and the new one starts from it (Settings > Chats > Switching models). */
  handoff?: boolean;
  /** Persistent mode: the message becomes a goal Codex works towards, with this token budget. */
  persistent?: { budget: number } | null;
}

/** What the manager needs from a session: a ChatSession, or a stand-in in tests. */
export interface SessionLike extends EventEmitter {
  id: string | null;
  readonly cwd: string;
  status: ChatStatus;
  readonly alive: boolean;
  readonly busy: boolean;
  lastActivity: number;
  lastWriteAt: number;
  /** "codex" for a chat an OpenAI model answers through Codex, "agy" for a Gemini model through Antigravity; Claude Code otherwise. */
  readonly engine?: "codex" | "agy";
  /** The chat's folder on one of your servers, when it is on one. */
  readonly remote?: RemoteFolder | null;
  /** Goes on with what ran on the server while Pigeon was closed. */
  rejoin?(): void;
  /** Something has been handed to it (a message or a command's record), not just started for /mcp. */
  readonly used?: boolean;
  /** Agents still at work: they end with the session, so it isn't closed as idle. */
  readonly agentsRunning?: boolean;
  /** A goal is active (Persistent mode): the session stays open while it rests between checks. */
  readonly goalActive?: boolean;
  /** Persistent mode for the next message: it becomes the goal, with this token budget (null: a plain message). */
  persistNext?(budget: number | null): void;
  /** Pause, resume or clear the chat's goal. */
  goalAction?(action: "pause" | "resume" | "clear"): Promise<void>;
  agentResult?(agentId: string): AgentResult | null;
  readonly pastIds?: string[];
  stopAgent?(agentId: string): Promise<boolean>;
  /** An agent the session follows itself (one started on another model, or Codex's own). */
  agentDetail?(agentId: string): AgentDetail | null;
  start(first: string, attachments?: Attachment[], context?: string): void;
  startShell?(record: [string, string]): void;
  startIdle?(): void;
  send(text: string, attachments?: Attachment[], context?: string): void;
  appendShell?(record: [string, string], label: string): void;
  /** Waits until the records handed over are written (before a close). */
  settle?(ms?: number): Promise<void>;
  mcpStatus?(): Promise<McpServerInfo[]>;
  mcpReconnect?(name: string): Promise<void>;
  mcpSignIn?(name: string): Promise<{ url: string | null; callbackExpected: boolean }>;
  mcpSignInCallback?(name: string, url: string): Promise<void>;
  mcpSignOut?(name: string): Promise<void>;
  mcpToggle?(name: string, enabled: boolean): Promise<void>;
  pendingRequests(): PermissionRequest[];
  /** What a waiting request would do, complete; null: this session can't show all of it. */
  pendingInput?(requestId: string): Record<string, unknown> | null;
  respond(requestId: string, decision: Decision): boolean;
  answer?(requestId: string, answers: Record<string, string>): boolean;
  interrupt(): Promise<void>;
  setModel(model: string): Promise<void>;
  setPermissionMode(mode: PermissionMode): Promise<void>;
  setEffort?(level: EffortLevel): Promise<void>;
  commands?(): Promise<SlashCommandInfo[]>;
  models(): Promise<ModelChoice[]>;
  close(): void;
}

/** What preparing a resume decided: the folder Claude Code must start in to find the transcript, or why it can't go ahead. */
export type ResumePrep = void | { cwd?: string; refuse?: string };

export interface ManagerDeps {
  claudePath: () => string | null;
  machine: () => string;
  /** The conversation's transcript on this PC, if there is one. */
  localTranscript: (id: string) => string | null;
  /** The transcript's time (ms) as the last download from GitHub left it. */
  pulledAs?: (id: string) => number | null;
  /** The model you leave writes a handoff brief for the one you switch to (agents/start.ts). */
  writeHandoff?: (a: { model: string; conversationId: string; cwd: string; machine: string; transcript: string | null; signal?: AbortSignal }) => Promise<{ brief: string | null; err?: string; label: string }>;
  /** A model's name as the menu says it. */
  modelLabel?: (model: string) => string;
  /** Brings the newest copy from GitHub before continuing, and says where Claude Code must start to find it. */
  syncBeforeResume: (id: string, cwd: string) => Promise<ResumePrep>;
  /** Claude Code's registry of open sessions: is a terminal on this PC in it? null when there is no registry. */
  terminalHas?: (id: string) => Promise<boolean | null>;
  /** The mode a chat goes on in, by what you last picked in it (bypass.ts). */
  modeFor?: (id: string, asked: PermissionMode) => PermissionMode;
  /** A new chat you started bypassing permissions has its id: that is its pick. */
  bypassing?: (id: string) => void;
  createSession?: (opts: SessionOptions) => SessionLike;
  /** Runs a "!" command (tests use a stand-in). */
  runShell?: (command: string, cwd: string) => RunningShell;
  /** The MCP servers a chat in a folder would have (tests use a stand-in). */
  probeMcp?: (claudePath: string, cwd: string) => Promise<McpServerInfo[]>;
}

/** `ran`: a "!" command ran, so the window must not offer it to run again. */
export type SendResult = { ok: boolean; conversationId?: string; err?: string; ran?: boolean; /** The message set a goal (Persistent mode). */ goal?: boolean };

export const OPEN_IN_TERMINAL = `This conversation is open in a terminal on this ${PC}. Carry on there, or close it first.`;
export const STILL_STARTING = "Claude Code is still starting for this conversation. Send it again in a moment.";
export const NEEDS_CLAUDE = `Claude Code isn't installed on this ${PC}. Choose another model, or install it in Settings.`;
export const STOPPED_BEFORE_START = "Stopped before Claude Code started.";

const LIVE_MS = 2 * 60 * 1000;
const IDLE_CLOSE_MS = 15 * 60 * 1000;
/** Agents at work keep a session open, but not one Claude Code has said nothing in for this long: they're stuck. */
const AGENT_SILENCE_MS = 2 * 60 * 60 * 1000;
/**
 * A Claude Code started only for /mcp and never used closes sooner: while it is open,
 * sync leaves the conversation alone, so it should not hold it for long.
 */
const UNUSED_CLOSE_MS = 2 * 60 * 1000;

/** A start in flight: shown as "starting", and called off by Stop or release. */
interface Start {
  status: ChatStatus;
  cancelled: boolean;
  done: Promise<SendResult>;
  /** Stop calls off work the start is waiting on (a handoff being written). */
  abort?: AbortController;
}

export const NEW_CHAT_STARTING = "A new chat is already starting in this folder. Send it again in a moment.";
export const SHELL_BUSY = "A command is already running in this conversation. Stop it or wait for it to finish.";
export const SHELL_WHILE_WORKING = "Claude is working in this conversation. Run the command when it finishes, or press Stop first.";
export const SWITCH_WHILE_WORKING = "This chat is still answering on the other company's model. Wait for it to finish, or press Stop, then send to switch.";
export const SHELL_RUNNING = "A command is running in this conversation. Send your message when it finishes, or press Stop.";

/** A "!" command running now. */
interface ShellRun {
  run: RunningShell;
  /** The folder asked for (a new chat's, for the one-new-chat-per-folder rule). */
  cwd: string;
  id: string | null;
  status: ChatStatus;
  /** Why its record will not be written (handed to a terminal, the app quitting). */
  cancelled: string | null;
}

const draftShellKey = (draftKey: string) => `shell:${draftKey.toLowerCase()}`;

/** "! gcloud auth login": how a command shows in the activity line and the queue. */
const shellLabel = (command: string) => {
  const one = command.trim().split("\n")[0];
  return `! ${one.length > 60 ? `${one.slice(0, 59)}…` : one}`;
};

export class ChatManager extends EventEmitter implements ChatManagerLike {
  private sessions = new Map<string, SessionLike>();
  /** Conversations whose Claude Code is starting: registered before any await. */
  private starting = new Map<string, Start>();
  /**
   * New chats that have no conversation id yet (Claude Code gives one with its
   * first message, up to 60 s in): tracked under a draft id so Stop, release,
   * quit, approvals and the sync skip list all see them, and a second new chat
   * in the same folder waits.
   */
  private drafts = new Map<string, { session: SessionLike; cwd: string }>();
  private draftSeq = 0;
  /**
   * Sessions that have ended, for a while: their agents stay on screen, and what Claude Code
   * said of their reports (held back, or with a warning) and where their logs went still count.
   */
  private closed = new Map<string, SessionLike>();
  /** When the app last wrote each conversation, kept after its session ends. */
  private lastWrites = new Map<string, number>();
  /** /mcp looks in progress, by folder. */
  private mcpProbes = new Map<string, Promise<McpServerInfo[]>>();
  /** "!" commands running now, by conversation id (or a new chat's draft key). */
  private shells = new Map<string, ShellRun>();
  private reaper: NodeJS.Timeout;

  constructor(private deps: ManagerDeps) {
    super();
    // Sessions that sit idle are closed; continuing later resumes them.
    this.reaper = setInterval(() => {
      for (const [id, s] of this.sessions) {
        const quiet = Date.now() - s.lastActivity;
        if (!s.busy && !s.goalActive && (!s.agentsRunning || quiet > AGENT_SILENCE_MS) && quiet > (s.used === false ? UNUSED_CLOSE_MS : IDLE_CLOSE_MS)) {
          if (s.agentsRunning) log("chat", `closing ${id}: its agents have been silent for ${Math.round(quiet / 60_000)} min`);
          s.close();
          this.sessions.delete(id);
        }
      }
    }, 60_000);
    this.reaper.unref?.();
  }

  /** Agents still at work in this chat (even with Claude itself idle). */
  agentsRunning(id: string) {
    return !!this.sessions.get(id)?.agentsRunning;
  }

  /** Chats something would be lost in if their Claude Code stopped now: running, or with agents at work. */
  workingIds() {
    const ids = this.runningIds();
    for (const [id, s] of this.sessions) if (s.alive && s.agentsRunning) ids.add(id);
    return ids;
  }

  isRunning(id: string) {
    if (this.starting.has(id) || this.shells.has(id)) return true;
    const s = this.sessions.get(id) ?? this.drafts.get(id)?.session;
    return !!s && s.alive && s.busy;
  }

  runningIds() {
    const busy = [...this.sessions].filter(([, s]) => s.alive && s.busy).map(([id]) => id);
    const draftsBusy = [...this.drafts].filter(([, d]) => d.session.alive && d.session.busy).map(([id]) => id);
    return new Set([...busy, ...draftsBusy, ...this.starting.keys(), ...this.shells.keys()]);
  }

  /** Conversations the app has a Claude Code session for (running or idle), or is starting one for. Draft ids stand for new chats without an id yet. */
  openIds(): Set<string> {
    const alive = [...this.sessions].filter(([, s]) => s.alive).map(([id]) => id);
    const drafts = [...this.drafts].filter(([, d]) => d.session.alive).map(([id]) => id);
    return new Set([...alive, ...drafts, ...this.starting.keys()]);
  }

  /** New chats that are starting (no conversation id yet) in this folder. */
  draftsIn(cwd: string): string[] {
    const k = cwd.toLowerCase();
    return [...this.drafts].filter(([, d]) => d.session.alive && d.cwd.toLowerCase() === k).map(([id]) => id);
  }

  /** Is the app's own session for it alive (running or idle)? */
  isOpenInApp(id: string): boolean {
    return this.starting.has(id) || !!this.sessions.get(id)?.alive || !!this.drafts.get(id)?.session.alive;
  }

  /** When the app's own session last wrote this conversation, or ended (0 if it never had one). */
  lastAppWriteAt(id: string): number {
    return Math.max(this.lastWrites.get(id) ?? 0, this.sessions.get(id)?.lastWriteAt ?? 0);
  }

  /** The folder of a chat that is open now; null when it isn't. */
  folderOf(id: string): string | null {
    return this.sessions.get(id)?.cwd ?? null;
  }

  status(id: string) {
    return this.shells.get(id)?.status ?? this.starting.get(id)?.status ?? this.sessions.get(id)?.status ?? this.drafts.get(id)?.session.status ?? null;
  }

  /**
   * "!" in the composer: runs the command in the conversation's folder now, then
   * writes it and its output into the conversation the way the CLI's bash mode
   * does. No turn starts; Claude sees it with your next message. A new chat
   * (no id) is started with the record.
   */
  async shell(args: StartArgs & { command: string; draftKey?: string }): Promise<SendResult> {
    const claudePath = this.claudeFor(args.id, args.model, args.cwd);
    if (claudePath === null) return { ok: false, err: NEEDS_CLAUDE };
    const id = args.id;
    const key = id ?? draftShellKey(args.draftKey ?? args.cwd);
    // Checked before and after the await, and the command registered before the next one.
    const refuse = (): string | null => {
      if (this.shells.has(key)) return SHELL_BUSY;
      if (id && this.starting.has(id)) return STILL_STARTING;
      if (id && this.isRunning(id)) return SHELL_WHILE_WORKING;
      if (!id && (this.draftsIn(args.cwd).length || this.draftShellIn(args.cwd))) return NEW_CHAT_STARTING;
      return null;
    };
    const early = refuse();
    if (early) return { ok: false, err: early };
    // A terminal writing it would make two writers.
    if (id && (await this.openInTerminal(id))) return { ok: false, err: OPEN_IN_TERMINAL };
    const late = refuse();
    if (late) return { ok: false, err: late };
    const live = id ? this.sessions.get(id) : undefined;
    const cwd = live?.alive ? live.cwd : args.cwd;
    const label = shellLabel(args.command);
    const base: ChatStatus = live?.alive
      ? live.status
      : { conversationId: id ?? "", state: "idle", activity: null, model: null, permissionMode: args.permissionMode ?? "default", contextPercent: null, queued: [], error: null, permission: null, streamingText: "", turnTokens: null };
    const remote = remoteFor(cwd);
    const run = remote ? runShellOn(remote, args.command) : this.deps.runShell ? this.deps.runShell(args.command, cwd) : runShell(args.command, cwd);
    const entry: ShellRun = { run, cwd: args.cwd, id, cancelled: null, status: { ...base, conversationId: id ?? "", state: "running-tool", activity: `Running ${label}`, doing: "run", error: null } };
    this.shells.set(key, entry);
    if (id) this.emit("status", entry.status);
    // The command counts as running until its record is written: a message sent
    // in between would otherwise reach Claude ahead of it, or start a session
    // that the record then can't join.
    const ran = (err: string): SendResult => ({ ok: false, ran: true, err: `The command ran, but what it printed couldn't be added to the conversation: ${err}` });
    try {
      const r = await run.done;
      // From here the command has run: a failure must never offer it to run again.
      if (entry.cancelled) return ran(entry.cancelled);
      const record = shellMessages(args.command, r);
      entry.status = { ...entry.status, activity: "Adding the output to the conversation" };
      if (id) this.emit("status", entry.status);
      const res = id ? await this.deliverShell(id, record, label, args, claudePath, entry) : await this.startNew({ ...args, text: "", shell: record }, claudePath);
      return res.ok ? res : ran(res.err ?? "Claude Code didn't start.");
    } finally {
      this.shells.delete(key);
      if (id) this.emit("status", this.status(id) ?? { ...base, state: "idle", activity: null });
    }
  }

  /** Writes a command's record into a conversation: the open session, one starting now, or one resumed for it. */
  private async deliverShell(id: string, record: [string, string], label: string, args: StartArgs, claudePath: string, entry: ShellRun): Promise<SendResult> {
    // A start already under way (a resume that began before the command): let it finish first.
    const start = this.starting.get(id);
    if (start) await start.done;
    if (await this.openInTerminal(id)) return { ok: false, err: OPEN_IN_TERMINAL };
    if (entry.cancelled) return { ok: false, err: entry.cancelled };
    // Looked up after the awaits: the session may have ended meanwhile.
    const s = this.sessions.get(id);
    if (s?.alive && s.appendShell) {
      s.appendShell(record, label);
      this.emit("owned", id, s.cwd);
      return { ok: true, conversationId: id };
    }
    if (this.starting.has(id)) return { ok: false, err: STILL_STARTING };
    return this.resume(id, { ...args, text: "", shell: record }, claudePath);
  }

  /** A command running for a new chat (no conversation yet) in this folder. */
  private draftShellIn(cwd: string): boolean {
    const k = cwd.toLowerCase();
    return [...this.shells.values()].some((e) => !e.id && e.cwd.toLowerCase() === k);
  }

  /** Claude Code's program for this chat; "" when another company's model answers and it isn't here; null when it's needed and missing. */
  private claudeFor(id: string | null, model: string | null | undefined, cwd: string): string | null {
    const found = this.deps.claudePath();
    // (On a server, it is the server's Claude Code that counts.)
    if (remoteFor(cwd)) return found ?? "";
    if (found) return found;
    const s = id ? this.sessions.get(id) : undefined;
    const engine = model ? engineFor(model) : s?.alive ? engineOf(s) : "claude";
    return engine === "claude" ? null : "";
  }

  /** Whether Codex answers this chat: the open session's engine, otherwise the model it would start on. */
  isCodex(id: string | null, model: string | null | undefined): boolean {
    const s = id ? this.sessions.get(id) : undefined;
    return s ? engineOf(s) === "codex" : engineFor(model) === "codex";
  }

  /**
   * The /mcp panel: the running session's servers when the chat is open in the app
   * (they can be reconnected there), otherwise what a chat in its folder would have.
   */
  async mcp(id: string | null, cwd: string, opts: Pick<StartArgs, "model" | "effort" | "permissionMode"> = {}, look?: { noStart?: boolean }): Promise<McpPanelData> {
    const claudePath = this.claudeFor(id, opts.model, cwd);
    if (claudePath === null) throw new Error(`Claude Code isn't installed on this ${PC}`);
    let note: string | undefined;
    // Looking again while a sign-in waits: only the running Claude Code (a new one wouldn't be waiting for the browser).
    if (look?.noStart) {
      const s = id ? this.sessions.get(id) : undefined;
      return s?.alive && s.mcpStatus ? { live: true, servers: await s.mcpStatus() } : { live: false, servers: [], note: "This chat's Claude Code has stopped." };
    }
    if (id) {
      // As in a terminal, /mcp works on the chat's running Claude Code: it is started
      // (nothing is sent, no turn runs) so its servers can be reconnected and turned off.
      const live = await this.ensureLive(id, cwd, opts, claudePath);
      if (live.s?.mcpStatus) return { live: true, servers: await this.settledStatus(live.s, live.fresh) };
      note = live.err;
    }
    // (What a chat in the folder would have is Claude Code's to say.)
    if (!claudePath || remoteFor(cwd)) return { live: false, servers: [], note: note ?? "The servers show once this chat has started." };
    // One look per folder at a time: asking again while it runs gets the same answer.
    const k = cwd.toLowerCase();
    let p = this.mcpProbes.get(k);
    if (!p) {
      p = (this.deps.probeMcp ?? probeMcp)(claudePath, cwd).finally(() => this.mcpProbes.delete(k));
      this.mcpProbes.set(k, p);
    }
    return { live: false, servers: await p, note };
  }

  /** The chat's Claude Code, running: the one open now, one starting, or one started now with nothing to send. */
  private async ensureLive(id: string, cwd: string, opts: Pick<StartArgs, "model" | "effort" | "permissionMode">, claudePath: string): Promise<{ s?: SessionLike; fresh?: boolean; err?: string }> {
    const open = this.sessions.get(id);
    if (open?.alive) return { s: open };
    const start = this.starting.get(id);
    if (start) await start.done;
    else {
      const r = await this.resume(id, { id, text: "", cwd, idle: true, model: opts.model ?? null, effort: opts.effort ?? null, permissionMode: opts.permissionMode ?? "default" }, claudePath);
      if (!r.ok) return { err: r.err === OPEN_IN_TERMINAL ? `This chat is open in a terminal on this ${PC}: use /mcp there, or close it first.` : r.err };
    }
    const s = this.sessions.get(id);
    return s?.alive ? { s, fresh: !start } : { err: "Claude Code didn't start for this chat." };
  }

  /** Right after a start most servers are still connecting: wait a little for them to settle. */
  private async settledStatus(s: SessionLike, fresh?: boolean, waitMs = 10_000): Promise<McpServerInfo[]> {
    let list = await s.mcpStatus!();
    const t0 = Date.now();
    while (fresh && list.some((x) => x.status === "pending") && Date.now() - t0 < waitMs && s.alive) {
      await new Promise((r) => setTimeout(r, 500));
      list = await s.mcpStatus!();
    }
    return list;
  }

  /**
   * Reconnect, enable or disable one MCP server in the chat's running session, or sign in
   * (the provider's page, to open in the browser), take the address a sign-in ended on, or
   * sign out.
   */
  async mcpAction(id: string, name: string, action: McpAction, cwd = "", opts: Pick<StartArgs, "model" | "effort" | "permissionMode"> = {}, arg?: string): Promise<McpActionResult> {
    let s = this.sessions.get(id);
    if (!s?.alive) {
      // It stopped since the panel opened (idle for a while): start it again for this.
      const claudePath = this.claudeFor(id, opts.model, s?.cwd ?? cwd);
      if (claudePath === null) return { ok: false, err: NEEDS_CLAUDE };
      const live = await this.ensureLive(id, s?.cwd ?? cwd, opts, claudePath);
      if (!live.s) return { ok: false, err: live.err ?? "Claude Code didn't start for this chat." };
      s = live.s;
    }
    if (!s.mcpReconnect || !s.mcpToggle || !s.mcpStatus) return { ok: false, err: "This chat's Claude Code can't change its servers." };
    try {
      if (action === "signin") {
        if (!s.mcpSignIn) return { ok: false, err: "This chat's Claude Code can't sign in to servers from the app." };
        const r = await s.mcpSignIn(name);
        return { ok: true, url: r.url, callbackExpected: r.callbackExpected, servers: await s.mcpStatus() };
      }
      if (action === "callback") {
        if (!s.mcpSignInCallback || !arg) return { ok: false, err: "There's no address to finish the sign-in with." };
        await s.mcpSignInCallback(name, arg);
        return { ok: true, servers: await s.mcpStatus() };
      }
      if (action === "signout") {
        if (!s.mcpSignOut) return { ok: false, err: "This chat's Claude Code can't sign out of servers from the app." };
        await s.mcpSignOut(name);
        return { ok: true, servers: await s.mcpStatus() };
      }
      if (action === "reconnect") await s.mcpReconnect(name);
      else await s.mcpToggle(name, action === "enable");
      return { ok: true, servers: await s.mcpStatus() };
    } catch (e) {
      const why = (e as Error).message.replace(/\s+/g, " ").trim().slice(0, 300);
      const doing: Record<McpAction, string> = { reconnect: "reconnect", enable: "turn on", disable: "turn off", signin: "sign in to", callback: "finish signing in to", signout: "sign out of" };
      return { ok: false, err: why || `Couldn't ${doing[action]} ${name}`, servers: await s.mcpStatus().catch(() => undefined) };
    }
  }

  /** A server signed in to (or out of) through the app's hub: every open chat connects to it again. */
  async reconnectEverywhere(name: string): Promise<void> {
    for (const s of this.sessions.values()) if (s.alive && s.mcpReconnect) await s.mcpReconnect(name).catch(() => {});
  }

  /** Stop for a command running in a new chat, which has no conversation id to stop by. */
  stopDraftShell(draftKey: string) {
    this.shells.get(draftShellKey(draftKey))?.run.stop();
  }

  pendingPermissions(): PermissionRequest[] {
    return [...this.sessions.values(), ...[...this.drafts.values()].map((d) => d.session)].flatMap((s) => s.pendingRequests());
  }

  /** The complete input behind a permission request (its card shows only the part that matters to you). */
  pendingInput(requestId: string): Record<string, unknown> | null {
    for (const s of [...this.sessions.values(), ...[...this.drafts.values()].map((d) => d.session)]) if (s.pendingRequests().some((p) => p.requestId === requestId)) return s.pendingInput?.(requestId) ?? null;
    return null;
  }

  /** Is a Claude Code terminal on this PC using it (not this app)? */
  async openInTerminal(id: string): Promise<boolean> {
    try {
      const fromRegistry = this.deps.terminalHas ? await this.deps.terminalHas(id) : null;
      if (fromRegistry !== null) return fromRegistry;
    } catch (e) {
      log("chat", `session registry unreadable: ${(e as Error).message}`);
    }
    // No registry (older Claude Code): a transcript written in the last two
    // minutes, and not by this app, counts as open.
    const p = this.deps.localTranscript(id);
    if (!p) return false;
    try {
      const mtime = fs.statSync(p).mtimeMs;
      // Someone else's reply, just brought in by the sync: nobody has it open here.
      if (Math.floor(mtime) === this.deps.pulledAs?.(id)) return false;
      const ours = Math.max(this.sessions.get(id)?.lastWriteAt ?? 0, this.ownWrites.get(id) ?? 0, this.lastWrites.get(id) ?? 0);
      return Date.now() - mtime < LIVE_MS && mtime > ours + 3000;
    } catch {
      return false;
    }
  }

  /** When each conversation was last written by a session of this app that has since closed (a switch of engine). */
  private ownWrites = new Map<string, number>();

  /** The app itself has just written this chat's file (a download from GitHub): not a terminal's doing. */
  noteWrite(id: string) {
    this.ownWrites.set(id, Date.now());
  }

  async send(args: StartArgs): Promise<SendResult> {
    const claudePath = this.claudeFor(args.id, args.model, args.cwd);
    if (claudePath === null) return { ok: false, err: NEEDS_CLAUDE };
    if (!args.id) return this.startNew(args, claudePath);
    const id = args.id;
    // While a "!" command runs here, a message would race its record into the conversation.
    if (this.shells.has(id)) return { ok: false, err: SHELL_RUNNING };
    if (this.starting.has(id)) return { ok: false, err: STILL_STARTING };
    // The model chosen now is the other company's: the session that answered so far ends
    // (once it is idle), and the chat goes on with the other one, from the same transcript.
    const live = this.sessions.get(id);
    if (live?.alive && args.model && engineOf(live) !== engineFor(args.model)) {
      // Mid-reply, the message would go to the model answering now: it waits for you instead.
      if (live.busy) return { ok: false, err: SWITCH_WHILE_WORKING };
      await live.settle?.();
      // Its writes stay ours: the next engine's start mustn't take them for a terminal's.
      this.ownWrites.set(id, live.lastWriteAt);
      // Claude Code may still be writing as it shuts down: the other engine starts once it has gone.
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 10_000);
        live.once("ended", () => {
          clearTimeout(timer);
          resolve();
        });
        live.close();
      });
      // "ended" comes as close() starts; the process may still be writing its last entries. The
      // next engine starts once the transcript has been still for a moment (ten seconds at most).
      const file = this.deps.localTranscript(id);
      if (file) await waitQuiet(file);
      this.ownWrites.set(id, Math.max(this.ownWrites.get(id) ?? 0, live.lastWriteAt, Date.now()));
      if (this.sessions.get(id) === live) this.sessions.delete(id);
      log("chat", `${id} switches to ${ENGINE_NAME[engineFor(args.model)]} (${args.model})`);
    }
    if (this.sessions.get(id)?.alive) {
      // Someone may have resumed it in a terminal since the app started its session.
      if (await this.openInTerminal(id)) return { ok: false, err: OPEN_IN_TERMINAL };
      const s = this.sessions.get(id);
      if (s?.alive) {
        s.persistNext?.(args.persistent ? args.persistent.budget : null);
        s.send(args.text, args.attachments ?? [], args.context);
        this.emit("owned", id, s.cwd);
        return { ok: true, conversationId: id };
      }
      // It ended while we looked: start it again below.
    }
    return this.resume(id, args, claudePath);
  }

  /**
   * Switching to another company's model with a handoff (part of the start, after the sync): the
   * model that answered last writes the brief, which goes into the transcript as a summary point;
   * the new model starts from it. Stop calls it off; when it can't be written (or takes over three
   * minutes), the switch goes ahead with the whole chat, and says so.
   */
  private async handOff(id: string, args: StartArgs, cwd: string, start: Start) {
    // The file the new engine resumes, in the folder the sync settled on (it may have moved it).
    const resumed = path.join(projectsDir(), encodeCwd(cwd), `${id}.jsonl`);
    const file = fs.existsSync(resumed) ? resumed : this.deps.localTranscript(id);
    if (!this.deps.writeHandoff || !file || !fs.existsSync(file)) return;
    const tail = readForHandover(file);
    const from = lastReplyModel(tail);
    if (!from || engineFor(from) === engineFor(args.model)) return;
    // A brief already waiting (written for a switch that didn't get its answer yet): not written twice.
    const at = lastBoundary(tail);
    if (at > 0 && (tail[at - 1] as { pigeonHandoff?: unknown }).pigeonHandoff && !tail.slice(at).some((e) => !e.isSidechain && e.type === "assistant")) return;
    const label = (m: string) => this.deps.modelLabel?.(m) ?? m;
    const toLabel = label(args.model!);
    start.status = { ...start.status, activity: `${label(from)} is writing a handoff for ${toLabel}` };
    this.emit("status", start.status);
    const abort = new AbortController();
    start.abort = abort;
    const timer = setTimeout(() => abort.abort(), 3 * 60_000);
    try {
      const r = await this.deps.writeHandoff({ model: from, conversationId: id, cwd, machine: this.deps.machine(), transcript: file, signal: abort.signal });
      if (start.cancelled) return;
      if (!r.brief) {
        log("chat", `${id}: handoff from ${from} failed (${r.err}); switching with the whole chat`);
        this.emit("handoff-failed", id, `${r.label} couldn't write the handoff (${abort.signal.aborted ? "it took too long" : (r.err ?? "no reply")}), so ${toLabel} reads the whole chat instead.`);
        return;
      }
      const add = handoffEntries(readForHandover(file), r.brief, { model: from, label: r.label }, { model: args.model!, label: toLabel });
      if (!add.length) return;
      // A line left half-written by another program: the brief starts on a line of its own.
      const fd = fs.openSync(file, "r");
      const last = Buffer.alloc(1);
      let cut = false;
      try {
        const { size } = fs.fstatSync(fd);
        cut = size > 0 && fs.readSync(fd, last, 0, 1, size - 1) === 1 && last[0] !== 0x0a;
      } finally {
        fs.closeSync(fd);
      }
      if (cut) fs.appendFileSync(file, "\n");
      appendEntries(file, add);
      this.ownWrites.set(id, Date.now());
      log("chat", `${id}: ${from} wrote a handoff for ${args.model} (${r.brief.length} characters)`);
    } catch (e) {
      log("chat", `${id}: handoff failed: ${(e as Error).message}`);
      this.emit("handoff-failed", id, `The handoff couldn't be written, so ${toLabel} reads the whole chat instead.`);
    } finally {
      clearTimeout(timer);
      start.abort = undefined;
      start.status = { ...start.status, activity: null };
    }
  }

  private resume(id: string, args: StartArgs, claudePath: string): Promise<SendResult> {
    // Registered before anything is awaited: a second send while this one is
    // starting is refused instead of starting a second Claude Code.
    if (this.starting.has(id)) return Promise.resolve({ ok: false, err: STILL_STARTING });
    if (this.sessions.get(id)?.alive) return this.send(args);
    const start: Start = {
      status: {
        conversationId: id,
        state: "starting",
        activity: `Starting ${ENGINE_NAME[engineFor(args.model)]}`,
        model: null,
        permissionMode: this.modeFor(id, args.permissionMode ?? "default"),
        contextPercent: null,
        queued: [],
        error: null,
        permission: null,
        streamingText: "",
        turnTokens: null,
      },
      cancelled: false,
      done: Promise.resolve({ ok: false }),
    };
    this.starting.set(id, start);
    this.emit("status", start.status);
    start.done = this.runStart(id, args, claudePath, start);
    return start.done;
  }

  private async runStart(id: string, args: StartArgs, claudePath: string, start: Start): Promise<SendResult> {
    let started = false;
    try {
      if (await this.openInTerminal(id)) return { ok: false, err: OPEN_IN_TERMINAL };
      if (start.cancelled) return { ok: false, err: STOPPED_BEFORE_START };
      let cwd = args.cwd;
      try {
        const prep = await this.deps.syncBeforeResume(id, args.cwd);
        if (prep?.refuse) return { ok: false, err: prep.refuse };
        if (prep?.cwd) cwd = prep.cwd;
      } catch (e) {
        log("chat", `sync before resume failed: ${(e as Error).message}`);
      }
      if (start.cancelled) return { ok: false, err: STOPPED_BEFORE_START };
      // Switching company with a handoff: the brief first, from the copy the sync just brought.
      if (args.handoff && !args.idle && !args.shell && args.model) await this.handOff(id, args, cwd, start);
      if (start.cancelled) return { ok: false, err: STOPPED_BEFORE_START };
      // The download can take a while: look again before Claude Code starts writing.
      if (await this.openInTerminal(id)) return { ok: false, err: OPEN_IN_TERMINAL };
      // Nothing is awaited from here on, so a Stop or release can no longer slip in.
      if (start.cancelled) return { ok: false, err: STOPPED_BEFORE_START };
      // Not for a start only to look at its servers: nothing is said to Claude then.
      if (engineFor(args.model) === "claude" && !args.idle && !args.shell) this.fitForClaude(id, cwd);
      // (What is picked now: you may have changed it while it was starting.)
      const s = this.create({ resume: id, cwd, claudePath, machine: this.deps.machine(), model: args.model ?? null, permissionMode: this.modeFor(id, args.permissionMode ?? "default"), effort: args.effort ?? null });
      this.attach(s);
      this.sessions.set(id, s);
      this.starting.delete(id);
      if (args.shell && s.startShell) s.startShell(args.shell);
      // Nothing to send: never an empty message.
      else if (args.idle) s.startIdle?.();
      else {
        s.persistNext?.(args.persistent ? args.persistent.budget : null);
        s.start(args.text, args.attachments ?? [], args.context);
      }
      started = true;
      // Started only to look at its servers: it becomes the app's chat when something is sent.
      if (!args.idle) this.emit("owned", id, cwd);
      return { ok: true, conversationId: id };
    } finally {
      if (!started) {
        if (this.starting.get(id) === start) this.starting.delete(id);
        // The start is over: the window's composer comes back.
        this.emit("status", { ...start.status, state: "idle", activity: null } satisfies ChatStatus);
        this.emit("changed");
        this.emit("closed", id);
      }
    }
  }

  /**
   * Before Claude Code resumes a chat that went on with Codex: when what it would read is more
   * than fits, the app writes the summary it would otherwise thrash over (codex/history.ts).
   */
  private fitForClaude(id: string, cwd: string) {
    // The file Claude Code resumes in the folder settled on just now (sync may have moved it).
    const resumed = path.join(projectsDir(), encodeCwd(cwd), `${id}.jsonl`);
    const file = fs.existsSync(resumed) ? resumed : this.deps.localTranscript(id);
    if (!file || !lastReplyIsCodex(file)) return;
    try {
      const add = claudeHandover(readForHandover(file));
      if (!add.length) return;
      // A line left half-written by another program: the summary starts on a line of its own.
      const fd = fs.openSync(file, "r");
      const end = Buffer.alloc(1);
      try {
        const size = fs.fstatSync(fd).size;
        if (size) fs.readSync(fd, end, 0, 1, size - 1);
      } finally {
        fs.closeSync(fd);
      }
      if (end[0] && end[0] !== 0x0a) fs.appendFileSync(file, "\n");
      appendEntries(file, add);
      this.ownWrites.set(id, Date.now());
      log("chat", `${id}: Codex's part was too long for Claude to read whole: summarised before Claude takes over`);
    } catch (e) {
      log("chat", `could not summarise ${id} for Claude: ${(e as Error).message}`);
    }
  }

  private async startNew(args: StartArgs, claudePath: string): Promise<SendResult> {
    // One new chat at a time per folder: a second Enter during the start would
    // otherwise start a second Claude Code in the same place.
    // A command running for a new chat here becomes that chat: this message would start a second one.
    if (this.draftsIn(args.cwd).length || (!args.shell && this.draftShellIn(args.cwd))) return { ok: false, err: NEW_CHAT_STARTING };
    const draftId = `draft:${++this.draftSeq}`;
    const s = this.create({ cwd: args.cwd, claudePath, machine: this.deps.machine(), model: args.model ?? null, permissionMode: args.permissionMode ?? "default", effort: args.effort ?? null });
    // Tracked from before the first await, under a draft id until Claude Code names it.
    this.drafts.set(draftId, { session: s, cwd: args.cwd });
    this.attach(s);
    if (args.shell && s.startShell) s.startShell(args.shell);
    else {
      s.persistNext?.(args.persistent ? args.persistent.budget : null);
      s.start(args.text, args.attachments ?? [], args.context);
    }
    // A new chat gets its id from Claude Code's first message.
    const id = await new Promise<string | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), 60_000);
      s.once("created", (newId: string) => {
        clearTimeout(timer);
        resolve(newId);
      });
      s.once("ended", () => {
        clearTimeout(timer);
        resolve(s.id);
      });
    });
    this.drafts.delete(draftId);
    if (!id || !s.alive) {
      s.close();
      return { ok: false, err: s.status.error?.body ?? `${ENGINE_NAME[engineFor(args.model)]} didn't start` };
    }
    this.sessions.set(id, s);
    if (args.permissionMode === "bypassPermissions") this.deps.bypassing?.(id);
    this.emit("created", id, args.cwd);
    this.emit("owned", id, args.cwd);
    return { ok: true, conversationId: id };
  }

  /** The session behind a conversation id or a draft id. */
  private sessionFor(id: string): SessionLike | undefined {
    return this.sessions.get(id) ?? this.drafts.get(id)?.session;
  }

  /** A chat whose program carried on on a server while Pigeon was closed: open again, as if it had never been away. */
  adopt(run: Run): boolean {
    const remote = remoteFor(run.cwd);
    const id = run.chatId;
    if (!remote || !id || this.isOpenInApp(id)) return false;
    // Picked meanwhile, before the server could be reached: that one holds, from the first moment.
    const was = run.mode;
    run.mode = this.modeFor(id, run.mode as PermissionMode);
    const s = this.create({ resume: id, cwd: run.cwd, claudePath: "", machine: this.deps.machine(), model: run.model, permissionMode: run.mode as PermissionMode, effort: run.effort as EffortLevel | null, rejoin: run });
    if (!s.rejoin) return false;
    this.attach(s);
    this.sessions.set(id, s);
    s.rejoin();
    if (run.mode !== was) void s.setPermissionMode(run.mode as PermissionMode);
    this.emit("owned", id, run.cwd);
    log("chat", `${id} goes on with ${ENGINE_NAME[engineOf(s)]} on ${remote.server.name}`);
    return true;
  }

  private modeFor(id: string, asked: PermissionMode): PermissionMode {
    return this.deps.modeFor ? this.deps.modeFor(id, asked) : asked;
  }

  private create(asked: SessionOptions): SessionLike {
    const opts = { ...asked, remote: remoteFor(asked.cwd) };
    if (this.deps.createSession) return this.deps.createSession(opts);
    if (engineFor(opts.model) === "codex") return new CodexChatSession({ ...opts, transcript: opts.resume ? (this.deps.localTranscript(opts.resume) ?? path.join(projectsDir(), encodeFolder(opts.cwd), `${opts.resume}.jsonl`)) : undefined });
    if (engineFor(opts.model) === "agy") return new AgyChatSession({ ...opts, transcript: opts.resume ? (this.deps.localTranscript(opts.resume) ?? path.join(projectsDir(), encodeFolder(opts.cwd), `${opts.resume}.jsonl`)) : undefined });
    return new ChatSession(opts);
  }

  /** When each session's Claude Code started, and in what order (`seq`): the latest runs the newest installed. */
  private startedAt = new WeakMap<SessionLike, { at: number; seq: number }>();
  private starts = 0;

  private attach(s: SessionLike) {
    this.startedAt.set(s, { at: Date.now(), seq: ++this.starts });
    let limited = false;
    s.on("status", (st: ChatStatus) => {
      // A usage limit, once per stop: main decides whether the chat carries on elsewhere.
      const atLimit = st.state === "error" && st.error?.kind === "limit";
      if (atLimit && !limited && st.conversationId) this.emit("limit", st.conversationId, st.model, st.permissionMode, s.cwd);
      limited = atLimit;
      // While a "!" command runs, the window keeps showing it (with the session's other details).
      const sh = st.conversationId ? this.shells.get(st.conversationId) : undefined;
      if (sh) {
        sh.status = { ...st, state: "running-tool", activity: sh.status.activity, doing: "run", error: null };
        this.emit("status", sh.status);
      } else this.emit("status", st);
    });
    s.on("permission", (p: PermissionRequest) => this.emit("permission", p));
    // Messages Claude never read: back to the window, for the chat's message box.
    s.on("returned", (items: ReturnedMessage[]) => {
      if (s.id) this.emit("returned", s.id, items);
      else log("chat", `${items.length} unread message(s) of a new chat couldn't be handed back: it has no id yet`);
    });
    // Claude Code moved the session to a new conversation: the app keeps writing where it writes.
    s.on("rekeyed", (before: string, after: string) => {
      if (this.sessions.get(before) === s) {
        this.sessions.delete(before);
        this.sessions.set(after, s);
      }
      this.lastWrites.set(before, Date.now());
      this.emit("owned", after, s.cwd);
      this.emit("rekeyed", before, after);
      this.emit("changed");
    });
    s.on("ended", () => {
      if (s.id) this.lastWrites.set(s.id, Math.max(s.lastWriteAt, Date.now()));
      if (s.id) {
        this.closed.delete(s.id);
        this.closed.set(s.id, s);
        for (const k of this.closed.keys()) if (this.closed.size > 20) this.closed.delete(k);
      }
      if (s.id && this.sessions.get(s.id) === s && s.status.state !== "error") this.sessions.delete(s.id);
      this.emit("changed");
      // Sync left it alone while the app had it open: it can be brought up to date now.
      if (s.id) this.emit("closed", s.id);
    });
  }

  /** Calls off a start in flight and waits until it has given up. */
  private async cancelStart(id: string): Promise<boolean> {
    const start = this.starting.get(id);
    if (!start) return false;
    start.cancelled = true;
    start.abort?.abort();
    await start.done;
    return true;
  }

  /** Stop: interrupts Claude, or calls off a start that hasn't reached Claude Code yet. A new chat without an id yet is closed. */
  async stop(id: string) {
    // A "!" command running now: it ends, and what it printed so far is kept.
    const sh = this.shells.get(id);
    if (sh) {
      sh.run.stop();
      return;
    }
    if (await this.cancelStart(id)) return;
    const draft = this.drafts.get(id);
    if (draft) {
      draft.session.close();
      return;
    }
    const s = this.sessions.get(id);
    if (!s) return;
    await s.interrupt();
  }

  /**
   * Ends the app's session entirely (a delete needs no writer). A start in flight is called off first, so when this
   * returns the app has no session for it and won't start one.
   */
  async release(id: string, opts: { onlyIdle?: boolean } = {}) {
    // A command running here stops, and its record is not written: the terminal has the conversation now.
    const sh = this.shells.get(id);
    if (sh) {
      sh.cancelled = "it was opened in a terminal, so the command was stopped.";
      sh.run.stop();
      await sh.run.done.catch(() => {});
      // A record already on its way is called off with the start below, or written before the close.
    }
    await this.cancelStart(id);
    // Only an idle one (after a sign-in): something sent meanwhile keeps it going.
    if (opts.onlyIdle && this.isRunning(id)) return;
    const s = this.sessionFor(id);
    if (!s) return;
    if (s.busy) await s.interrupt();
    // Records handed over (a command that finished just now) are written before the session closes.
    await s.settle?.();
    s.close();
    this.sessions.delete(id);
    this.drafts.delete(id);
  }

  /** Ends every session that isn't working on something (after a sign-in: they start again with it). */
  async releaseIdle() {
    // Not one working on something: a turn, a start, a "!" command, a permission question, an agent.
    for (const [id, s] of [...this.sessions]) if (!this.isRunning(id) && !s.agentsRunning) await this.release(id, { onlyIdle: true });
  }

  /** What one of a chat's agents was asked, has done and found. */
  async agentDetail(id: string, agentId: string): Promise<AgentDetail | null> {
    // One started on another model (start_agent): the app followed it itself.
    if (isStartedAgent(agentId)) return startedAgentDetail(agentId);
    const s = this.sessions.get(id) ?? this.closed.get(id);
    const own = s?.agentDetail?.(agentId);
    if (own) return own;
    // Where the index says the chat is, or (a chat too new for the index) where Claude Code keeps its
    // folder's; under this conversation, or one the session was before /clear moved it on.
    // A running agent's log moves on with the conversation: its parts, oldest first.
    const parts: AgentDetail[] = [];
    for (const x of [...(s?.pastIds ?? []), id]) {
      for (const t of [this.deps.localTranscript(x), s ? path.join(projectsDir(), encodeCwd(s.cwd), `${x}.jsonl`) : null]) {
        const inWorkflow = async () => {
          const f = await workflowLogFile(t!, agentId);
          return f ? readAgentLog(f) : null;
        };
        const d = t ? ((await readAgentLog(agentLogFile(t, agentId))) ?? (await inWorkflow())) : null;
        if (d) {
          parts.push(d);
          break;
        }
      }
    }
    const said = s?.agentResult?.(agentId) ?? null;
    const d = mergeAgentLogs(parts);
    // What Claude Code says outranks the log when it warned about the report or held it back.
    const report = said?.overrides ? said.text : (d?.report ?? said?.text ?? null);
    if (d) return { ...d, report };
    return s ? { brief: null, steps: [], total: 0, report } : null;
  }

  async stopAgent(id: string, agentId: string): Promise<boolean> {
    if (stopAgentById(agentId)) return true;
    return (await this.sessions.get(id)?.stopAgent?.(agentId)) ?? false;
  }

  respond(requestId: string, decision: Decision): boolean {
    for (const s of this.sessions.values()) if (s.respond(requestId, decision)) return true;
    for (const d of this.drafts.values()) if (d.session.respond(requestId, decision)) return true;
    return false;
  }

  /** Your answers to Claude's questions, to the session that asked. */
  answer(requestId: string, answers: Record<string, string>): boolean {
    for (const s of [...this.sessions.values(), ...[...this.drafts.values()].map((d) => d.session)]) if (s.answer?.(requestId, answers)) return true;
    return false;
  }

  async setModel(id: string, model: string) {
    const s = this.sessions.get(id);
    // The other company's model is never handed to this one's session: the switch happens
    // with the next message (send), once the session is idle.
    if (s && engineOf(s) === engineFor(model)) await s.setModel(model);
  }

  async setEffort(id: string, level: EffortLevel) {
    await this.sessions.get(id)?.setEffort?.(level);
  }

  /** The commands of a live session in that folder when there is one; otherwise asked of Claude Code. */
  async commands(id: string | null, cwd: string): Promise<SlashCommandInfo[]> {
    const live = id ? this.sessions.get(id) : undefined;
    if (live?.alive && live.commands) {
      const list = await live.commands();
      if (list.length) return list;
    }
    // (A server's commands are known once a chat has run there.)
    return commandsFor(remoteFor(cwd) ? null : this.deps.claudePath(), cwd);
  }

  /** Pause, resume or clear a chat's goal (Persistent mode). */
  async goalAction(id: string, action: "pause" | "resume" | "clear") {
    await this.sessions.get(id)?.goalAction?.(action);
  }

  async setPermissionMode(id: string, mode: PermissionMode) {
    const start = this.starting.get(id);
    if (start) start.status = { ...start.status, permissionMode: mode };
    await this.sessions.get(id)?.setPermissionMode(mode);
  }

  /** A live session's list when there is one; otherwise the list kept on disk (refreshed in the background). */
  async models(): Promise<ModelChoice[]> {
    // Claude's from a live Claude Code that started after the one installed now was put in place
    // (chats still running an older Claude Code would list the older models), the latest first,
    // each given a few seconds; that list is kept. Else the kept list (refreshed by asking the
    // installed Claude Code when it's newer than the list). Then Codex's, when it answers soon.
    let claude: ModelChoice[] = [];
    const installed = claudeInstalledAt(this.deps.claudePath());
    const live = [...this.sessions.values()]
      .filter((s) => engineOf(s) === "claude" && !s.remote && (this.startedAt.get(s)?.at ?? 0) >= installed)
      .sort((a, b) => (this.startedAt.get(b)?.seq ?? 0) - (this.startedAt.get(a)?.seq ?? 0));
    for (const s of live) {
      const list = await Promise.race([s.models(), new Promise<ModelChoice[]>((r) => setTimeout(() => r([]), 3000))]);
      if (list.length) {
        remember(list);
        claude = list;
        break;
      }
    }
    // (Without Claude Code, only the other companies' are offered.)
    if (!claude.length && this.deps.claudePath()) claude = knownModels(this.deps.claudePath());
    // Codex's list as kept (instant); only the very first ask waits for it, briefly.
    const kept = knownCodexModels();
    const codex = kept.length ? kept : await Promise.race([codexModels(), new Promise<ModelChoice[]>((r) => setTimeout(() => r([]), 4000))]);
    // Gemini's, the same way (only once Antigravity is installed).
    const keptAgy = knownAgyModels();
    const gemini = keptAgy.length ? keptAgy : await Promise.race([agyModels(), new Promise<ModelChoice[]>((r) => setTimeout(() => r([]), 4000))]);
    return [...claude.map((m) => ({ ...m, company: m.company ?? ("Anthropic" as const) })), ...codex, ...gemini];
  }

  closeAll() {
    clearInterval(this.reaper);
    for (const sh of this.shells.values()) {
      sh.cancelled = "the app was closing.";
      sh.run.stop();
    }
    for (const start of this.starting.values()) start.cancelled = true;
    for (const s of this.sessions.values()) s.close();
    for (const d of this.drafts.values()) d.session.close();
    this.sessions.clear();
    this.drafts.clear();
  }
}

/** Used until Claude Code is found on this PC. */
export class NoChat extends EventEmitter implements ChatManagerLike {
  isRunning() {
    return false;
  }
  runningIds() {
    return new Set<string>();
  }
  async stop() {}
  status() {
    return null;
  }
  pendingPermissions() {
    return [];
  }
}

/** Which engine answers a chat on this model: Codex for OpenAI's, Claude Code for the rest. */
export type Engine = "codex" | "agy" | "claude";
export function engineFor(model: string | null | undefined): Engine {
  return isCodexModel(model) ? "codex" : isAgyModel(model) ? "agy" : "claude";
}
const engineOf = (s: SessionLike): Engine => s.engine ?? "claude";
const ENGINE_NAME: Record<Engine, string> = { codex: "Codex", agy: "Antigravity", claude: "Claude Code" };

/** Waits until a file has stopped changing for `quietMs` (its size and time both), or `capMs` has passed. */
export async function waitQuiet(file: string, quietMs = 500, capMs = 10_000): Promise<void> {
  const look = () => {
    try {
      const st = fs.statSync(file);
      return `${st.size}:${st.mtimeMs}`;
    } catch {
      return "none";
    }
  };
  const t0 = Date.now();
  let last = look();
  let since = Date.now();
  while (Date.now() - t0 < capMs) {
    await new Promise((r) => setTimeout(r, 100));
    const now = look();
    if (now !== last) {
      last = now;
      since = Date.now();
    } else if (Date.now() - since >= quietMs) return;
  }
}
