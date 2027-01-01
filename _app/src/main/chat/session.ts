// One conversation running in the app: Claude Code through the Claude Agent SDK,
// kept open in streaming-input mode so follow-ups, Stop, model and permission
// changes all apply to the same live session.

import { BROWSER_SERVER, browserForModels, registerChat } from "../browser/owners";
import { registerAgentHost, knownLabel, isStartedAgent, agentDetail, type AgentApproval } from "../agents/start";
import { AGENTS_SERVER, START_TOOL_NAME } from "../../shared/agent-call";
import { projectsDir } from "../paths";
import { encodeCwd } from "../resume-folder";
import { forClaude } from "../mcp-hub";
import { chatKeys } from "../chat-keys";
import type { BrowserApproval } from "../browser/pane";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import type { CanUseTool, Query, SDKMessage, SDKUserMessage, PermissionResult, PermissionUpdate } from "@anthropic-ai/claude-agent-sdk";
import { query } from "./sdk";
import { AgentTracker } from "./agents";
import type { Attachment, ChatStatus, ClaudeQuestion, McpServerInfo, PermissionRequest } from "../../shared/types";
import { toMcpInfo } from "./mcp";
import { doingOfTool } from "./doing";
import { log } from "../log";
import { browserModeOf, claudeMode } from "../bypass";
import { isDecision, type Decision, type EffortLevel, type PermissionMode } from "../validate";
import { classifyTool, destructiveFallback, serverName } from "./destructive";
import { claudeInstall } from "../claude";
import { doubtClaude, rememberCommands, toChoices, toCommands, type ModelChoice } from "./models";
import { PC } from "../words";
import { refsDir } from "./refs";
import { servers, type RemoteFolder, type Run } from "../servers";
import { claudeOn, newKey, offer, onServerNote, withExists } from "../servers/run";
import type { RemoteProcess } from "../servers/remote-process";

/** Streamed text reaches the window at most this often (20 times a second). */
const STREAM_EMIT_MS = 50;
/** How soon after a Stop the stopped turn's end arrives: a failure reported later is a real one. */
const STOP_RESULT_MS = 15_000;

/** Messages typed in the app, handed to Claude Code as they arrive. */
class InputQueue implements AsyncIterable<SDKUserMessage> {
  private items: SDKUserMessage[] = [];
  private wake: (() => void) | null = null;
  private closed = false;

  push(m: SDKUserMessage) {
    this.items.push(m);
    this.wake?.();
  }

  close() {
    this.closed = true;
    this.wake?.();
  }

  async *[Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    for (;;) {
      while (this.items.length) yield this.items.shift()!;
      if (this.closed) return;
      await new Promise<void>((r) => (this.wake = r));
      this.wake = null;
    }
  }
}

type FollowUp = ReturnedMessage | { shell: [string, string]; label: string };
const followLabel = (f: FollowUp) => ("shell" in f ? f.label : f.text);

/** A message Claude never read, handed back to the window for its message box. */
export interface ReturnedMessage {
  text: string;
  attachments: Attachment[];
  /** The app's note for Claude (the chats the message links to): sent with it, never shown or handed back. */
  context?: string;
}

/** What Claude Code says of one message it was given: queued, started (Claude has read it), completed or cancelled. */
interface Lifecycle {
  command_uuid?: string;
  state?: string;
}

export interface SessionOptions {
  /** The conversation to continue; omitted for a new chat. */
  resume?: string;
  cwd: string;
  claudePath: string;
  machine: string;
  model?: string | null;
  permissionMode: PermissionMode;
  effort?: EffortLevel | null;
  /** The folder is on one of your servers: everything runs there. */
  remote?: RemoteFolder | null;
  /** It ran there while Pigeon was closed: gone on with, instead of started. */
  rejoin?: Run | null;
}

/** How soon after Claude wrote something the copy of the chat here gets it, and how often while it works. */
const MIRROR_MS = 150;
const MIRROR_EVERY_MS = 2000;
/** A shorter time away isn't worth a line in the chat. */
export const AWAY_MS = 60_000;

interface Pending {
  request: PermissionRequest;
  input: Record<string, unknown>;
  suggestions: PermissionUpdate[];
  resolve: (r: PermissionResult) => void;
  /** Claude Code asks to use a tool (not a question, a plan, a page in the browser or an agent). */
  tool?: boolean;
}

const SHELLS: Record<string, string> = { Bash: "Bash", PowerShell: "PowerShell" };

const short = (p: string) => p.replace(/\\/g, "/").split("/").slice(-2).join("/");

/** What a tool is doing, in a few words: "Reading lib/seasons.ts". */
export function describeActivity(name: string, input: Record<string, unknown>): string {
  const s = (k: string) => (typeof input[k] === "string" ? (input[k] as string) : "");
  if (name === START_TOOL_NAME) return s("model") ? `Waiting for ${knownLabel(s("model"))}` : "Starting an agent";
  if (name.startsWith("mcp__")) return `Using ${serverName(name)}`;
  switch (name) {
    case "Read":
      return `Reading ${short(s("file_path"))}`;
    case "Edit":
    case "MultiEdit":
      return `Editing ${short(s("file_path"))}`;
    case "Write":
      return `Writing ${short(s("file_path"))}`;
    case "Grep":
    case "Glob":
      return "Searching code";
    case "Bash":
    case "PowerShell": {
      const c = s("command").split("\n")[0];
      return c.length <= 40 ? `Running ${c}` : s("description") || "Running a command";
    }
    case "WebFetch":
      return "Reading a web page";
    case "WebSearch":
      return "Searching the web";
    case "Agent":
    case "Task":
      return s("description") ? `Agent: ${s("description")}` : "Running an agent";
    case "TodoWrite":
      return "Updating the to-do list";
    default:
      return `Using ${name}`;
  }
}

/** What Claude is told about where it runs: the app, where /mcp is a panel (not a terminal's). */
export const IN_APP_NOTE = [
  "You are running inside Pigeon, a desktop app for Claude Code chats. The user talks to you in the app's chat window, not a terminal.",
  "In this app, typing /mcp in the chat opens a panel for this session's MCP servers: Sign in (it opens the server's sign-in page in the user's browser; for a claude.ai connector, its page on claude.ai), Reconnect, Turn on or off, and each server's tools. What the user does there applies to this session straight away.",
  "So when an MCP server needs a sign-in or has failed to connect, tell the user to type /mcp in this chat and use Sign in or Reconnect there; afterwards, search for its tools again. Never send them to a terminal for it: a terminal starts a separate copy of this chat, so a server connected there stays unavailable here.",
  "If you are told this session is non-interactive and that a sign-in needs /mcp in an interactive session, that means the terminal. Here, the /mcp panel does it.",
  "To hand work to another model (Claude, OpenAI or Gemini), use the start_agent tool.",
  "Images you create or save as files in this chat are shown to the user in the chat: say where you saved them.",
].join("\n");

/**
 * Claude Code's own system prompt, as a terminal session has (left out, the Agent SDK sends a
 * much shorter one), with the note about the app. A new chat records it, as Claude Code
 * recommends; a chat carried on is given it fresh, so one started before this (recorded with
 * the short prompt) gets it too.
 */
export function systemPrompt(resuming: boolean, more = "") {
  return { type: "preset", preset: "claude_code", append: more ? `${IN_APP_NOTE}\n${more}` : IN_APP_NOTE, snapshot: !resuming } as const;
}

/** How long an MCP sign-in may take in the browser before an unused session can close. */
const SIGN_IN_WAIT_MS = 10 * 60 * 1000;

/** Claude's questions from AskUserQuestion's input, checked and trimmed; null when there are none usable. */
export function readQuestions(input: Record<string, unknown>): ClaudeQuestion[] | null {
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const list = Array.isArray(input.questions) ? input.questions : [];
  const out: ClaudeQuestion[] = [];
  for (const q of list.slice(0, 4) as Record<string, unknown>[]) {
    // Kept exactly as Claude wrote it: Claude Code files each answer under this text.
    const question = typeof q?.question === "string" && q.question.trim() && q.question.length <= 8000 ? q.question : "";
    if (!question || out.some((x) => x.question === question)) continue;
    const options = (Array.isArray(q.options) ? q.options : [])
      .slice(0, 8)
      .map((o: Record<string, unknown>) => ({ label: str(o?.label, 200), description: str(o?.description, 600), preview: str(o?.preview, 4000) || null }))
      .filter((o) => o.label);
    out.push({ question, header: str(q.header, 40), multiSelect: q.multiSelect === true, options });
  }
  return out.length ? out : null;
}

/** What the Agent SDK's session offers for MCP sign-in (the requests /mcp uses; not in its published types). */
interface McpAuthApi {
  mcpAuthenticate?(serverName: string, redirectUri?: string): Promise<unknown>;
  mcpSubmitOAuthCallbackUrl?(serverName: string, callbackUrl: string): Promise<unknown>;
  mcpClearAuth?(serverName: string): Promise<unknown>;
}

export class ChatSession extends EventEmitter {
  id: string | null;
  readonly cwd: string;
  private q: Query | null = null;
  private input = new InputQueue();
  private pending = new Map<string, Pending>();
  private permissionQueue: string[] = [];
  private toolNames = new Map<string, string>();
  private streamText = "";
  private streamTimer: NodeJS.Timeout | null = null;
  /**
   * Follow-ups typed while Claude works. Each goes to Claude Code only when the turn
   * before it ends, so Stop can still cancel them. A "!" command's record waits its
   * turn here too, so it lands in the transcript in the order you typed it.
   */
  private followUps: FollowUp[] = [];
  /**
   * Claude Code reads a message sent while it works at its next step, as a terminal does
   * (it says so at the start); an older one only takes them at the end of a turn, so the
   * app keeps them until then.
   */
  private live = false;
  /** Messages handed to Claude Code while it works, by id, until it has read them, or they're cancelled. */
  private sentAhead = new Map<string, ReturnedMessage & { read: boolean; cancelled?: boolean; /** Its server has it. */ there?: boolean }>();
  /** Stopping now: messages cancelled meanwhile are handed back together, in the order you sent them. */
  private stopping = false;
  /** You pressed Stop: the turn's end that follows reports the stop as a failure, which it isn't. */
  private stopped = false;
  private stoppedAt = 0;
  /** Shell records handed over that start no turn; each still reports a result, which is not a turn's end. */
  private quietResults = 0;
  /**
   * Of those, the ones handed over before the message now running: Claude Code may
   * merge them into that message, and then they report no result of their own.
   */
  private mergeable = 0;
  /** Tokens Claude has written this turn: finished API calls, and the one in progress. */
  private turnDone = 0;
  private msgTokens = 0;
  private ended = false;
  private agentRuns = new AgentTracker();
  /** Conversations this session was before (/clear moves it on): its agents' logs may be under them. */
  readonly pastIds: string[] = [];
  lastActivity = Date.now();
  /** When this session last wrote to its transcript (for the single-writer check). */
  lastWriteAt = 0;
  /** Something has been handed to Claude Code (a message or a command's record). */
  used = false;
  status: ChatStatus;

  constructor(private opts: SessionOptions) {
    super();
    this.id = opts.resume ?? null;
    this.cwd = opts.cwd;
    this.remote = opts.remote ?? null;
    this.folderName = this.remote?.folder.name ?? path.basename(opts.cwd);
    this.machine = this.remote?.server.name ?? opts.machine;
    this.bypass = opts.permissionMode === "bypassPermissions";
    this.status = {
      conversationId: this.id ?? "",
      state: "starting",
      activity: null,
      model: null,
      permissionMode: opts.permissionMode,
      contextPercent: null,
      queued: [],
      error: null,
      permission: null,
      streamingText: "",
      turnTokens: null,
    };
  }

  get alive() {
    return !this.ended;
  }

  get busy() {
    return ["starting", "thinking", "running-tool", "writing", "waiting-approval"].includes(this.status.state);
  }

  /** Agents still at work, which end with this session even when Claude itself is idle. */
  get agentsRunning() {
    return this.agentRuns.running > 0 || (this.agentLink?.running() ?? 0) > 0;
  }

  /**
   * Claude Code said the plan's usage limit refused this turn (rate_limit_event "rejected", with
   * no extra usage to fall back on): the turn's error is then the plan's limit, not a passing 429.
   */
  private planLimit: { resetsAt: number | null } | null = null;
  /** How Claude's last message ended ("end_turn": it had finished), and whether the last one was an error instead. */
  private lastStop: string | null = null;
  private lastWasError = false;
  /** The last turn's finished reply came marked as an error: the SDK repeats it as one if Claude Code then exits. */
  private falseError = false;
  /** This chat's key with the built-in browser (its tab, its tool server address). */
  private browserLink: ReturnType<typeof registerChat> | null = null;
  /** Agents this chat started on other models (start_agent). */
  private agentLink: ReturnType<typeof registerAgentHost> | null = null;
  /** The chat's folder on a server, when it is on one. */
  readonly remote: RemoteFolder | null;
  /** The folder and the computer as the cards say them. */
  private readonly folderName: string;
  private readonly machine: string;
  /** On a server: Claude Code's own process there, what is kept of it for a Pigeon started again, and the addresses of Pigeon's tools there. */
  private proc: RemoteProcess | null = null;
  private run: Run | null = null;
  private offered: { release: () => void }[] = [];
  private mirrorTimer: NodeJS.Timeout | null = null;
  private mirrorEvery: NodeJS.Timeout | null = null;
  private lostSince: number | null = null;
  /** A card for an agent was shown while no turn ran: answering it leaves the chat idle. */
  private idleAsk = false;
  /** You bypass permissions in this chat: Pigeon says yes to what Claude Code asks. */
  private bypass = false;
  private modeAsked = 0;

  /** Every agent the chat has: Claude Code's own, and the ones it started on other models. */
  private allAgents() {
    return [...this.agentRuns.list(), ...(this.agentLink?.list() ?? [])];
  }

  /** The chat's place with the start_agent tool (made once, for the chat's life). */
  private agentHost() {
    if (this.agentLink) return this.agentLink;
    this.agentLink = registerAgentHost(() =>
      this.ended
        ? null
        : {
            conversationId: this.id,
            cwd: this.cwd,
            machine: this.machine,
            by: "claude",
            callerName: "Claude",
            mode: this.status.permissionMode as PermissionMode,
            confirm: (request, signal) => this.confirmAgent(request, signal),
            transcript: () => (this.id ? path.join(projectsDir(), encodeCwd(this.cwd), `${this.id}.jsonl`) : null),
          },
    );
    this.agentLink.onChange(() => this.set({ agents: this.allAgents() }));
    return this.agentLink;
  }

  /**
   * What Claude Code says its mode is, as the chat shows it. While you bypass, it runs in a mode of
   * its own and Pigeon says yes; only you end that. (Plan is Claude planning by itself.)
   */
  private modeShown<M extends string>(m: M): M | "bypassPermissions" {
    return this.bypass && m !== "plan" ? "bypassPermissions" : m;
  }

  private setBypass(on: boolean) {
    this.bypass = on;
    // On a server, the helper says yes while this app is away.
    this.proc?.sayYes(on);
  }

  private set(patch: Partial<ChatStatus>) {
    if (patch.state && patch.doing === undefined) patch.doing = null;
    const was = this.busy;
    if (this.remote && patch.error?.kind === "auth") patch.error = { title: `Claude isn’t signed in on ${this.machine}`, body: "Sign in there, then press Retry. The conversation is saved up to here.", kind: "auth", server: this.remote.server.id };
    this.status = { ...this.status, ...patch, conversationId: this.id ?? "" };
    // A turn Claude starts by itself (a background command finishing, an agent reporting back)
    // may use the browser like one you start; never while stopping or paused for plan mode.
    // (Not while the turn you stopped is still ending, nor in plan mode.)
    // (In plan mode it may read: the browser refuses actions by the chat's mode.)
    if (!was && this.busy && !this.stopping && !this.stopped) this.browserLink?.resume();
    this.touch();
    this.emit("status", this.status);
  }

  start(first: string, attachments: Attachment[] = [], context?: string) {
    this.send(first, attachments, context);
    this.open();
  }

  /** Starts Claude Code with a "!" command's record and no turn: it waits for your next message. */
  startShell(record: [string, string]) {
    this.handOverShell(record);
    this.set({ state: "idle", activity: null });
    this.open();
  }

  /** Starts Claude Code with nothing to say (for /mcp): its servers connect; it waits for your next message. */
  startIdle() {
    this.set({ state: "idle", activity: null });
    this.open();
  }

  private planningThere = false;
  /** Goes on with the Claude Code that carried on (or finished) on the server while Pigeon was closed. */
  rejoin() {
    this.used = true;
    const run = this.opts.rejoin!;
    this.set({ state: "thinking", activity: null, model: run.model });
    this.open();
    this.proc?.once("opened", (m: { busy: boolean; planning?: boolean }) => {
      // Bypassing, but in the middle of a plan it makes by itself: that asks.
      if (m.planning === true && this.bypass) {
        this.planningThere = true;
        this.set({ permissionMode: "plan" });
      }
      if (m.busy) this.wasAway(run.seen);
      else this.set({ state: "idle", activity: null });
    });
  }

  /** Says in the chat that this PC wasn't there for a while. */
  private wasAway(since: number) {
    if (Date.now() - since >= AWAY_MS) this.set({ away: { since: new Date(since).toISOString(), until: new Date().toISOString() } });
  }

  /** The chat's options on a server: Claude Code runs there, with Pigeon's own tools reaching back here. */
  private onServer(remote: RemoteFolder, browserUrl: string | null, agentsUrl: string | null) {
    const back = this.opts.rejoin ?? null;
    const browser = offer(remote, browserUrl, back?.tokens.browser);
    const agents = offer(remote, agentsUrl, back?.tokens.agents);
    this.offered = [browser, agents].filter((x) => !!x);
    this.run = back ?? { key: newKey("claude"), chatId: this.id, server: remote.server.id, engine: "claude", cwd: this.cwd, model: this.opts.model ?? null, mode: this.opts.permissionMode, effort: this.opts.effort ?? null, tokens: { ...(browser ? { browser: browser.token } : {}), ...(agents ? { agents: agents.token } : {}) }, seen: 0 };
    servers.saveRun(this.run);
    this.conn = remote.conn;
    this.conn.on("state", this.onLink);
    this.mirrorEvery = setInterval(() => this.busy && this.mirrorNow(), MIRROR_EVERY_MS);
    return {
      ...claudeOn(remote, {
        key: this.run.key,
        from: back ? "turn" : undefined,
        // What was said here since (another company's model, another PC) is there before Claude Code reads the chat.
        before: back ? undefined : async () => {
          await remote.ready();
          if (this.opts.resume) await remote.mirror(this.opts.resume).sync();
        },
        started: (p) => {
          this.proc = p;
          p.sayYes(this.bypass);
          p.on("arrived", (l: string) => {
            const uuid = l.includes('"type":"user"') ? (JSON.parse(l) as { uuid?: string }).uuid : undefined;
            const sent = uuid ? this.sentAhead.get(uuid) : undefined;
            if (sent) sent.there = true;
          });
        },
      }),
      additionalDirectories: [`${remote.server.info?.home ?? "/tmp"}/.pigeon-server/files`],
      mcpServers: {
        ...(browser ? { [BROWSER_SERVER]: { type: "http" as const, url: browser.url } } : {}),
        ...(agents ? { [AGENTS_SERVER]: { type: "http" as const, url: agents.url } } : {}),
      },
    };
  }

  /** The connection this session's program is on. (Its server taken out and connected again has another.) */
  private conn: RemoteFolder["conn"] | null = null;

  /** The connection to the server went or came back. */
  private onLink = () => {
    if (this.conn?.state === "lost") {
      if (this.busy) this.lostSince ??= Date.now();
    } else if (this.conn?.state === "on") {
      if (this.lostSince) this.wasAway(this.lostSince);
      this.lostSince = null;
      this.mirrorSoon();
    }
  };

  /** The copy of the chat here gets what Claude Code wrote on the server. */
  private mirrorSoon() {
    if (!this.remote || this.mirrorTimer) return;
    this.mirrorTimer = setTimeout(() => {
      this.mirrorTimer = null;
      this.mirrorNow();
    }, MIRROR_MS);
  }
  private mirrorNow() {
    if (!this.remote || !this.id || this.remote.conn.state !== "on") return;
    this.lastWriteAt = Date.now();
    void this.remote.mirror(this.id).sync().catch((e: Error) => log("servers", `${this.id}: ${e.message}`));
  }

  /** What is kept for a Pigeon started again. */
  private keep(patch: Partial<Run>) {
    if (this.run && !this.ended) servers.saveRun(Object.assign(this.run, patch));
  }

  private open() {
    // CLAUDE_SYNC_IN_APP: the sync's hooks know the app brought the newest copy before
    // starting, and don't tell Claude to have you /resume (a terminal's step).
    // The workspace's API keys for chats (Settings > Keys) come with it.
    const env: Record<string, string | undefined> = { ...process.env, ...chatKeys(), CLAUDE_SYNC_INCLUDE_HEADLESS: "1", CLAUDE_SYNC_IN_APP: "1" };
    delete env.ELECTRON_RUN_AS_NODE;
    try {
      fs.mkdirSync(refsDir(), { recursive: true });
    } catch {
      // Only chat links need it.
    }
    // The app's built-in browser, as this chat's own (its tab, its glowing logo).
    // One key for the chat's life (its tab survives resumes and model switches); made again only
    // if the browser's tools weren't running yet last time.
    if (!this.browserLink?.url) {
      this.browserLink?.release();
      this.browserLink = registerChat(() => this.busy && !this.ended && !this.stopping ? {
        model: this.status.model ?? this.opts.model ?? "",
        conversationId: this.id,
        auto: browserModeOf(this.status.permissionMode) === "auto",
        // The mode now (it can change mid-chat): the browser asks, reads only or acts by it.
        mode: browserModeOf(this.status.permissionMode),
        confirm: (request, signal) => this.confirmBrowser(request, signal),
      } : null);
    }
    const browserTools = this.browserLink.url;
    const agentTools = this.agentHost().url;
    const there = this.remote ? this.onServer(this.remote, browserTools, agentTools) : null;
    const apps = forClaude(this.cwd);
    this.q = query({
      prompt: this.input,
      options: {
        cwd: this.cwd,
        resume: this.opts.resume,
        settingSources: ["user", "project", "local"],
        includePartialMessages: true,
        // A one-line status for each agent, for the agents bar.
        agentProgressSummaries: true,
        pathToClaudeCodeExecutable: this.opts.claudePath,
        permissionMode: claudeMode(this.opts.permissionMode),
        model: this.opts.model ?? undefined,
        effort: this.opts.effort ?? undefined,
        systemPrompt: systemPrompt(!!this.opts.resume, this.remote ? onServerNote(this.remote) : ""),
        // Where the app saves the chats a message links to: read without asking.
        additionalDirectories: [refsDir()],
        // The built-in browser (Settings > Browser), and the same Claude in Chrome integration a
        // terminal session has (`claude --chrome`) unless you turned that off.
        // Web servers shared with Codex go through the app's hub (one sign-in for both, Figma C9):
        // under their own names, so they replace the same servers from Claude's settings.
        mcpServers: {
          ...apps.mcpServers,
          ...(browserTools ? { [BROWSER_SERVER]: { type: "http" as const, url: browserTools } } : {}),
          // Pigeon's start_agent tool: another model, Claude's or OpenAI's, as an agent.
          ...(agentTools ? { [AGENTS_SERVER]: { type: "http" as const, url: agentTools } } : {}),
        },
        // (An app you turned off for Claude, under Settings > Connections.)
        ...(apps.disallowedTools.length ? { disallowedTools: apps.disallowedTools } : {}),
        ...(browserForModels().chromeForClaude && !there ? { extraArgs: { chrome: null } } : {}),
        env,
        ...there,
        canUseTool: (toolName, input, o) => this.askPermission(toolName, input, o),
        stderr: (data: string) => log("claude", data.trim().slice(0, 400)),
      },
    });
    void this.pump();
  }

  /** What is waiting for Claude: messages it hasn't read yet, in the order you sent them. */
  private queuedLabels() {
    const ahead = [...this.sentAhead.values()].filter((m) => !m.read).map((m) => m.text);
    return [...ahead, ...this.followUps.map(followLabel)];
  }

  /**
   * A message from the composer: sent now. While Claude works, Claude Code takes it and Claude
   * reads it at its next step; an older Claude Code gets it once the turn has ended.
   */
  send(text: string, attachments: Attachment[] = [], context?: string) {
    if (this.q && this.busy) {
      // (Behind a "!" command's record still waiting its turn, it waits too: they go in the order you typed them.)
      if (this.live && !this.followUps.length) return this.sendAhead({ text, attachments, context });
      this.followUps.push({ text, attachments, context });
      this.set({ queued: this.queuedLabels() });
      return;
    }
    this.flushRecords();
    this.handOver({ text, attachments, context });
  }

  /** A "!" command's record: written now, or after the turn in progress, without starting one. */
  appendShell(record: [string, string], label: string) {
    if (this.q && this.busy) {
      this.followUps.push({ shell: record, label });
      this.set({ queued: this.queuedLabels() });
      return;
    }
    this.flushRecords();
    this.handOverShell(record);
  }

  /** Records still queued while no turn runs (a stopped turn that never reported its end): written now, in order. */
  private flushRecords() {
    const records = this.followUps.filter((f): f is Extract<FollowUp, { shell: [string, string] }> => "shell" in f);
    if (!records.length) return;
    this.followUps = this.followUps.filter((f) => !("shell" in f));
    for (const r of records) this.handOverShell(r.shell);
    this.set({ queued: this.queuedLabels() });
  }

  /** The command and its output, as the CLI's bash mode records them: in the transcript, for Claude's next turn. */
  private handOverShell(record: [string, string]) {
    this.used = true;
    for (const content of record) {
      this.quietResults++;
      this.input.push({ type: "user", message: { role: "user", content }, parent_tool_use_id: null, shouldQuery: false, timestamp: new Date().toISOString() } as SDKUserMessage);
    }
    this.lastWriteAt = Date.now();
    this.touch();
  }

  /** The next queued item once a turn is over: records go straight in, a message starts the next turn. */
  private nextFollowUp() {
    for (let next = this.followUps.shift(); next; next = this.followUps.shift()) {
      if ("shell" in next) {
        this.handOverShell(next.shell);
        this.set({ queued: this.queuedLabels() });
        continue;
      }
      this.handOver(next);
      if (this.live) this.sendHeldAhead();
      return;
    }
  }

  /**
   * One message as Claude Code takes it: its images first, then the text. Marked as yours, so
   * one Claude reads in the middle of its work is taken as from you, not as text a tool returned.
   */
  private userMessage(item: ReturnedMessage, uuid: string): SDKUserMessage {
    // The note is a block of its own, so the chat shows only what you typed.
    const content = item.attachments.length || item.context
      ? [
          ...item.attachments.map((a) => ({ type: "image" as const, source: { type: "base64" as const, media_type: a.mediaType, data: a.data } })),
          { type: "text" as const, text: item.text },
          ...(item.context ? [{ type: "text" as const, text: item.context }] : []),
        ]
      : item.text;
    return { type: "user", message: { role: "user", content }, parent_tool_use_id: null, priority: "next", uuid, origin: { kind: "human" }, timestamp: new Date().toISOString() } as unknown as SDKUserMessage;
  }

  /** A message for Claude while it works: Claude Code holds it, and Claude reads it at its next step. */
  private sendAhead(item: ReturnedMessage) {
    const uuid = randomUUID();
    this.used = true;
    this.sentAhead.set(uuid, { ...item, read: false });
    this.input.push(this.userMessage(item, uuid));
    this.lastWriteAt = Date.now();
    this.set({ queued: this.queuedLabels() });
  }

  /** Claude Code turned out to read messages while it works: those held for the turn's end go now (up to a "!" record). */
  private sendHeldAhead() {
    while (this.followUps.length && !("shell" in this.followUps[0])) this.sendAhead(this.followUps.shift() as ReturnedMessage);
  }

  /** What Claude Code says of a message sent while it worked. */
  private lifecycle(m: Lifecycle) {
    const ahead = m.command_uuid ? this.sentAhead.get(m.command_uuid) : undefined;
    if (!ahead || !m.command_uuid) return;
    if (m.state === "started") {
      ahead.read = true;
      // The turn it was sent into had ended before Claude got to it: it starts one of its own.
      if (!this.busy) {
        this.browserLink?.resume();
        this.turnDone = 0;
        this.msgTokens = 0;
        this.mergeable = this.quietResults;
        this.stopped = false;
        // A new turn: a plan limit seen in the last one doesn't carry over.
        this.planLimit = null;
        this.set({ state: "thinking", activity: null, error: null, turnTokens: null, queued: this.queuedLabels() });
      } else this.set({ queued: this.queuedLabels() });
    } else if (m.state === "completed" || m.state === "cancelled") {
      if (m.state === "cancelled" && !ahead.read) {
        // Stopping collects it with the rest; otherwise it goes back now.
        if (this.stopping) {
          ahead.cancelled = true;
          return;
        }
        this.emit("returned", [{ text: ahead.text, attachments: ahead.attachments }]);
      }
      this.sentAhead.delete(m.command_uuid);
      this.set({ queued: this.queuedLabels() });
    }
  }

  /** Gives one message to Claude Code to start a turn with. */
  private handOver(item: ReturnedMessage) {
    this.browserLink?.resume();
    this.idleAsk = false;
    this.used = true;
    const uuid = randomUUID();
    const msg = this.userMessage(item, uuid);
    // Followed too (Claude Code may still be finishing something): Stop can then always hand it back.
    if (this.live) this.sentAhead.set(uuid, { ...item, read: false });
    this.turnDone = 0;
    this.msgTokens = 0;
    this.mergeable = this.quietResults;
    this.planLimit = null;
    this.set({ state: "thinking", activity: null, error: null, turnTokens: null, queued: this.queuedLabels() });
    this.input.push(msg);
  }

  /** The streamed copy of the reply, sent to the window at most STREAM_EMIT_MS apart. */
  private queueStreamEmit() {
    if (this.streamTimer) return;
    this.streamTimer = setTimeout(() => {
      this.streamTimer = null;
      if (this.status.streamingText !== this.streamText) this.set({ streamingText: this.streamText });
    }, STREAM_EMIT_MS);
  }

  private clearStream() {
    if (this.streamTimer) clearTimeout(this.streamTimer);
    this.streamTimer = null;
    this.streamText = "";
  }

  /** Claude Code has said it is up. */
  private started = false;

  private async pump() {
    try {
      for await (const m of this.q!) this.handle(m);
      this.finish(null);
    } catch (e) {
      this.finish(e as Error);
    }
  }

  private finish(err: Error | null) {
    if (this.ended) return;
    this.ended = true;
    // The SDK's words for an exit are the last marked turn's result: here a reply that had finished.
    if (err && this.falseError && this.status.state === "idle" && err.message.startsWith("Claude Code returned an error result:")) {
      log("chat", `session ${this.id}: Claude Code exited after a finished reply marked as an error`);
      err = null;
    }
    if (this.remote) {
      // The server's own words for it (it isn't installed there, it was restarted) say more than the SDK's.
      if (err && this.proc?.why) err = new Error(this.proc.why);
      // Its server was taken out of Pigeon while nothing was being done: nothing went wrong.
      if (err && this.conn?.state === "stopped" && !this.busy) err = null;
      // Ended there after a while with nothing to do, this app being away: the next message starts it again.
      if (err && this.proc?.missing && !this.busy) err = null;
      if (this.mirrorTimer) clearTimeout(this.mirrorTimer);
      if (this.mirrorEvery) clearInterval(this.mirrorEvery);
      this.conn?.off("state", this.onLink);
      for (const o of this.offered) o.release();
      if (this.run) servers.dropRun(this.run.key);
      this.mirrorNow();
      // (Claude Code writes its last lines as it goes.)
      setTimeout(() => this.mirrorNow(), 1500);
    }
    if (err && !this.started && !this.stopping && !this.remote) void doubtClaude(this.opts.claudePath, claudeInstall().own?.path ?? null);
    this.browserLink?.release();
    this.clearStream();
    const lostRecords = this.followUps.filter((f) => "shell" in f).length;
    if (lostRecords) log("chat", `session ${this.id} ended with ${lostRecords} command record(s) not yet written`);
    // (Pigeon closes while its server works on: what is there already is read there, not handed back too.)
    const unread = [...[...this.sentAhead.values()].filter((m) => !m.read && !(m.there && this.proc?.left)), ...this.followUps.filter((f): f is ReturnedMessage => !("shell" in f))].map(({ text, attachments }) => ({ text, attachments }));
    this.sentAhead.clear();
    this.followUps = [];
    for (const p of this.pending.values()) p.resolve({ behavior: "deny", message: "The session ended." });
    this.pending.clear();
    this.agentRuns.stopAll(!!err && isLimitError(err.message));
    this.agentLink?.release();
    const agents = this.allAgents();
    if (err) {
      log("chat", `session ${this.id} ended with an error: ${err.message}`);
      this.set({ agents, state: "error", activity: null, permission: null, streamingText: "", queued: [], error: { ...errorFor(err.message), title: isAuthError(err.message) ? "Claude Code's sign-in has expired" : "Claude Code stopped" } });
    } else this.set({ agents, state: this.status.state === "error" ? "error" : "idle", activity: null, permission: null, streamingText: "", queued: [] });
    if (unread.length) this.emit("returned", unread);
    this.emit("ended");
  }

  private handle(m: SDKMessage) {
    this.touch();
    if ((m as { type: string }).type === "command_lifecycle") return this.lifecycle(m as unknown as Lifecycle);
    switch (m.type) {
      case "system":
        if (this.agentRuns.handle(m as unknown as { subtype?: string })) {
          this.set({ agents: this.allAgents() });
          return;
        }
        if (m.subtype === "init") {
          const again = this.started;
          this.started = true;
          const isNew = !this.id;
          const before = this.id;
          // (It names files here.)
          if (this.remote && !/^[\w-]{1,100}$/.test(m.session_id)) throw new Error("What the server sent made no sense.");
          this.id = m.session_id;
          if (isNew) this.browserLink?.identified(this.id);
          // (One gone on with says what it started with: the mode may have been changed since.)
          // (A plan it makes by itself while you bypass is one all the same: nothing goes ahead unasked.)
          const planning = (again || this.planningThere) && this.bypass && m.permissionMode === "plan";
          this.set({ model: m.model, permissionMode: planning ? "plan" : ((this.opts.rejoin?.mode as PermissionMode | undefined) ?? this.modeShown(m.permissionMode)) });
          this.keep({ chatId: this.id, model: m.model });
          this.mirrorSoon();
          const caps = (m as { capabilities?: unknown }).capabilities;
          this.live = Array.isArray(caps) && caps.includes("msg_lifecycle_v1") && caps.includes("interrupt_cancel_queued_v1");
          if (this.live && this.busy) this.sendHeldAhead();
          if (isNew) this.emit("created", this.id);
          // Claude Code moved to another conversation (/clear and its aliases do): the app follows it.
          // Agents still running come along; the ones that ended stay with the old conversation.
          else if (before && before !== m.session_id) {
            this.pastIds.push(before);
            if (this.agentRuns.dropEnded()) this.set({ agents: this.allAgents() });
            this.emit("rekeyed", before, m.session_id);
          }
        } else if (m.subtype === "commands_changed") {
          rememberCommands(this.cwd, toCommands((m as { commands: { name: string; description?: string; argumentHint?: string; builtin?: boolean }[] }).commands));
        } else if (m.subtype === "api_retry") {
          this.set({ activity: `Anthropic's API is busy · retrying (${m.attempt} of ${m.max_retries})` });
        } else if (m.subtype === "status" && m.permissionMode) {
          this.set({ permissionMode: this.modeShown(m.permissionMode) });
        }
        return;
      case "stream_event": {
        const ev = m.event as { type: string; content_block?: { type: string; name?: string; id?: string }; delta?: { type: string; text?: string } };
        if (ev.type === "content_block_start") {
          const t = ev.content_block?.type;
          if (t === "thinking" || t === "redacted_thinking") this.set({ state: "thinking", activity: null });
          else if (t === "text") this.set({ state: "writing", activity: null });
          else if (t === "tool_use" && ev.content_block?.name) {
            this.toolNames.set(ev.content_block.id ?? "", ev.content_block.name);
            this.set({ state: "running-tool", activity: describeActivity(ev.content_block.name, {}), doing: doingOfTool(ev.content_block.name) });
          }
        } else if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta" && ev.delta.text) {
          this.streamText += ev.delta.text;
          this.queueStreamEmit();
        } else if (ev.type === "message_start") {
          this.clearStream();
          if (!(m as { parent_tool_use_id?: string | null }).parent_tool_use_id) this.lastStop = null;
          // Each API call in a turn starts its own count; the turn's total adds them up.
          this.turnDone += this.msgTokens;
          this.msgTokens = 0;
        } else if (ev.type === "message_delta") {
          if (!(m as { parent_tool_use_id?: string | null }).parent_tool_use_id) this.lastStop = (ev.delta as { stop_reason?: string | null } | undefined)?.stop_reason ?? this.lastStop;
          const out = (m.event as { usage?: { output_tokens?: number } }).usage?.output_tokens;
          if (typeof out === "number") {
            this.msgTokens = out;
            this.set({ turnTokens: this.turnDone + this.msgTokens });
          }
        }
        return;
      }
      case "assistant": {
        this.lastWriteAt = Date.now();
        this.mirrorSoon();
        if (!(m as { parent_tool_use_id?: string | null }).parent_tool_use_id) this.lastWasError = !!m.error;
        // The finished message is now in the transcript; stop showing the streamed copy.
        this.clearStream();
        if (this.status.streamingText) this.set({ streamingText: "" });
        if (m.context_usage?.percentage != null) this.set({ contextPercent: Math.round(m.context_usage.percentage) });
        if (m.error)
          this.set({
            error:
              m.error === "rate_limit" && this.planLimit
                ? limitCard(this.planLimit.resetsAt)
                : { title: assistantErrorTitle(m.error), body: assistantErrorBody(m.error), ...(m.error === "authentication_failed" ? { kind: "auth" as const } : {}) },
          });
        const blocks = (m.message?.content ?? []) as { type: string; name?: string; input?: Record<string, unknown> }[];
        const tool = [...blocks].reverse().find((b) => b.type === "tool_use");
        if (tool?.name) this.set({ state: "running-tool", activity: describeActivity(tool.name, tool.input ?? {}), doing: doingOfTool(tool.name) });
        return;
      }
      case "user":
        // Tool results and the messages handed over: the queue only changes in handOver().
        this.lastWriteAt = Date.now();
        this.mirrorSoon();
        return;
      case "result": {
        this.lastWriteAt = Date.now();
        this.mirrorSoon();
        // A shell record taking its place in the transcript: no turn ran, nothing ends.
        if (this.quietResults > 0 && m.subtype === "success" && m.num_turns === 0) {
          this.quietResults--;
          if (this.mergeable > 0) this.mergeable--;
          return;
        }
        // A turn ended: records handed over before its message and still unreported were
        // merged into it. Records handed over after it (say, after a Stop) still report.
        this.browserLink?.cancel();
        this.quietResults = Math.max(0, this.quietResults - this.mergeable);
        this.mergeable = 0;
        this.clearStream();
        // An agent Claude was waiting for has ended with the turn, whatever was last heard of it.
        const end = m as { subtype: string; is_error?: boolean; result?: unknown; errors?: unknown; stop_reason?: string | null; api_error_status?: number | null; terminal_reason?: string };
        // Marked as an error although Claude had finished its reply: it isn't one (its words may well speak of errors or limits).
        const finished = !this.planLimit && endedNormally(end, this.lastWasError, this.lastStop);
        this.falseError = finished && end.is_error === true;
        // (Which one it was is kept in the log, without the reply's words: a wrong card can then be explained.)
        if (end.subtype === "success" && end.is_error) log("chat", `session ${this.id}: a turn marked as an error, shown as ${finished ? "finished" : "stopped"} (stop ${end.stop_reason ?? "none"}, streamed ${this.lastStop ?? "none"}, reason ${end.terminal_reason ?? "none"}, status ${end.api_error_status ?? "none"}, error message ${this.lastWasError ? "yes" : "no"}, limit ${this.planLimit ? "yes" : "no"})`);
        this.lastStop = null;
        this.lastWasError = false;
        const failedTurn = !finished && (end.subtype !== "success" || end.is_error === true);
        const words = [end.result, ...(Array.isArray(end.errors) ? end.errors : [])].map((x) => String(x ?? "")).join(" ");
        if (this.agentRuns.turnEnded(failedTurn && (!!this.planLimit || isLimitError(words)))) this.set({ agents: this.allAgents() });
        const stopped = this.stopped && m.subtype === "error_during_execution" && Date.now() - this.stoppedAt < STOP_RESULT_MS;
        this.stopped = false;
        // A turn can end "successfully" on an API error (is_error): the plan's limit, say.
        const apiError = m.subtype === "success" && failedTurn;
        if (apiError) {
          const text = String((m as { result?: unknown }).result ?? "");
          const said = this.status.error;
          this.set({ state: "error", activity: null, streamingText: "", error: this.planLimit ? limitCard(this.planLimit.resetsAt) : said?.kind === "auth" ? said : errorFor(text) });
        } else if (m.subtype === "success" || stopped) this.set({ state: "idle", activity: null, streamingText: "" });
        else {
          const errors = "errors" in m && Array.isArray(m.errors) ? m.errors.map((x) => stripDiagnostics(String(x))).filter(Boolean).join(" ") : "";
          // The reason Claude gave on its way out (a sign-in that expired) says more than the turn's end does.
          const said = this.status.error;
          this.set({ state: "error", activity: null, streamingText: "", error: said?.kind === "auth" ? said : errorFor(errors || (m.subtype === "error_during_execution" ? "" : m.subtype)) });
        }
        // The turn is over: the next follow-up, if any, goes to Claude Code now.
        this.nextFollowUp();
        void this.refreshContext();
        return;
      }
      default:
        if ((m as { type: string }).type === "rate_limit_event") {
          const info = (m as unknown as { rate_limit_info?: { status?: string; resetsAt?: number; overageStatus?: string } }).rate_limit_info;
          // Refused, with no extra usage to carry on with: the plan's limit.
          if (info?.status === "rejected" && info.overageStatus !== "allowed" && info.overageStatus !== "allowed_warning") this.planLimit = { resetsAt: typeof info.resetsAt === "number" ? info.resetsAt : null };
        }
        return;
    }
  }

  private async refreshContext() {
    try {
      const u = await this.q?.getContextUsage();
      if (u && typeof u.percentage === "number") this.set({ contextPercent: Math.round(u.percentage) });
    } catch {}
  }

  // ------------------------------------------------------------ permissions

  private askPermission(toolName: string, input: Record<string, unknown>, o: Parameters<CanUseTool>[2]): Promise<PermissionResult> {
    // The app's browser service reviews the real call after it receives the exact arguments.
    if (this.browserLink?.url && toolName.startsWith(`mcp__${BROWSER_SERVER}__`))
      return Promise.resolve({ behavior: "allow", updatedInput: input });
    // So does start_agent: it asks for itself, with the card for starting another model.
    if (this.agentLink?.url && toolName.startsWith(`mcp__${AGENTS_SERVER}__`)) return Promise.resolve({ behavior: "allow", updatedInput: input });
    const requestId = o.toolUseID || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    // Claude asks you something: a question card, answered with your choices (not Allow/Deny).
    const questions = toolName === "AskUserQuestion" ? readQuestions(input) : null;
    if (toolName === "AskUserQuestion" && !questions) {
      log("chat", "AskUserQuestion with no question the app can show");
      return Promise.resolve({ behavior: "deny", message: "The Pigeon app couldn't show these questions. Ask them in plain text instead.", decisionClassification: "user_reject" });
    }
    if (questions) {
      const request: PermissionRequest = {
        requestId,
        conversationId: this.id ?? "",
        toolName,
        title: questions.length === 1 ? "Claude has a question" : `Claude has ${questions.length} questions`,
        context: [`in ${this.folderName}`, this.machine].join("  ·  "),
        body: questions[0].question.trim().slice(0, 1000),
        consequence: null,
        destructive: false,
        allowAlways: false,
        createdAt: new Date().toISOString(),
        questions,
      };
      return new Promise<PermissionResult>((resolve) => {
        this.pending.set(requestId, { request, input, suggestions: [], resolve });
        this.permissionQueue.push(requestId);
        o.signal.addEventListener("abort", () => this.respond(requestId, "deny", true));
        this.showNextPermission();
      });
    }
    if (this.saysYes(toolName)) return Promise.resolve({ behavior: "allow", updatedInput: input });
    if (this.remote) {
      const { path: at } = this.remote;
      return withExists(this.remote, (exists) => classifyTool(toolName, input, at, { exists })).then((v) => (o.signal.aborted || this.ended ? { behavior: "deny", message: "Cancelled." } : this.askWith(v, requestId, toolName, input, o)));
    }
    return this.askWith(classifyTool(toolName, input, this.cwd, { exists: (p) => fs.existsSync(p) }), requestId, toolName, input, o);
  }

  /** Bypassing: yes to everything (a plan it made for itself still comes to you). */
  private saysYes(toolName: string) {
    return this.bypass && this.status.permissionMode === "bypassPermissions" && toolName !== "ExitPlanMode";
  }

  private askWith(verdict: ReturnType<typeof classifyTool>, requestId: string, toolName: string, input: Record<string, unknown>, o: Parameters<CanUseTool>[2]): Promise<PermissionResult> {
    // (Looked at again: on a server, finding out took a moment.)
    if (this.saysYes(toolName)) return Promise.resolve({ behavior: "allow", updatedInput: input });
    const command = typeof input.command === "string" ? input.command : null;
    // Destructive: what the command or tool would destroy can be read from it, or
    // Claude Code itself asks for a prompt that opens on No (defaultToNo).
    // Writing over a file only counts when there is a file there to lose.
    const destructive = verdict.destructive || !!o.defaultToNo;
    const folder = this.folderName;
    const shell = SHELLS[toolName];
    const file = String(input.file_path ?? input.notebook_path ?? input.path ?? "");
    let title = o.title || `Allow ${o.displayName ?? toolName}?`;
    let what = o.displayName || toolName;
    let body: string | null = command;
    if (shell) title = verdict.deletesFiles ? "Allow a command that permanently deletes files?" : verdict.destructive ? "Allow a command that can't be undone?" : destructive ? "Allow a risky command?" : "Allow Claude to run a command?";
    else if (toolName === "Read" || toolName === "NotebookRead") {
      title = `Allow Claude to read ${short(file || "a file")}?`;
      what = "Read file";
      body = file || null;
    } else if (toolName === "Grep" || toolName === "Glob") {
      title = `Allow Claude to search ${file ? short(file) : "outside this folder"}?`;
      what = "Search";
      body = [String(input.pattern ?? ""), file].filter(Boolean).join("\n") || null;
    } else if (toolName === "Write") {
      title = `Allow Claude to write ${short(file || "a file")}?`;
      what = "Write file";
      body = file || null;
    } else if (toolName === "Edit" || toolName === "MultiEdit" || toolName === "NotebookEdit") {
      title = `Allow Claude to edit ${short(file || "a file")}?`;
      what = "Edit file";
      body = file || null;
    } else if (toolName === "WebFetch") {
      const url = String(input.url ?? "");
      title = `Allow Claude to open ${url.replace(/^https?:\/\//, "").split("/")[0] || "a web page"}?`;
      what = "Web page";
      body = url || null;
    } else if (toolName.startsWith("mcp__")) {
      title = `Allow Claude to use ${serverName(toolName)}?`;
      what = serverName(toolName);
      body = `${toolName.split("__")[2] ?? toolName}\n${JSON.stringify(input, null, 2).slice(0, 1200)}`;
    }
    // Only a real sentence is worth showing under the request. decisionReason is
    // Claude Code's internal explanation (raw paths, rule names): never shown.
    const sentence = (t: unknown) => (typeof t === "string" && /\s/.test(t.trim()) && t.trim().length > 12 && t.trim().length <= 300 ? t.trim() : null);
    const consequence = verdict.consequence ?? (verdict.destructive ? destructiveFallback(input.description) : (sentence(input.description) ?? sentence(o.description) ?? (destructive ? "Check it carefully before allowing it." : null)));
    const request: PermissionRequest = {
      requestId,
      conversationId: this.id ?? "",
      toolName,
      title,
      context: [shell ?? what, `in ${folder}`, this.machine].join("  ·  "),
      body,
      consequence,
      destructive,
      allowAlways: !destructive && !o.suppressAlwaysAllowRule && !!o.suggestions?.length,
      createdAt: new Date().toISOString(),
    };
    return new Promise<PermissionResult>((resolve) => {
      this.pending.set(requestId, { request, input, suggestions: o.suggestions ?? [], resolve, tool: toolName !== "ExitPlanMode" });
      this.permissionQueue.push(requestId);
      o.signal.addEventListener("abort", () => this.respond(requestId, "deny", true));
      this.showNextPermission();
    });
  }

  private confirmBrowser(approval: BrowserApproval, signal: AbortSignal): Promise<boolean> {
    if (signal.aborted || this.ended || this.status.permissionMode === "plan") return Promise.resolve(false);
    const requestId = randomUUID();
    const request: PermissionRequest = {
      ...approval,
      requestId,
      conversationId: this.id ?? "",
      toolName: "Browser",
      title: "Allow Claude to " + approval.title[0].toLowerCase() + approval.title.slice(1),
      context: ["Browser", `in ${this.folderName}`, this.machine].join("  ·  "),
      consequence: approval.why ?? "Claude acts in this workspace's browser.",
      destructive: false,
      allowAlways: false,
      createdAt: new Date().toISOString(),
    };
    return new Promise((resolve) => {
      const cancel = () => this.respond(requestId, "deny", true);
      this.pending.set(requestId, {
        request,
        input: {},
        suggestions: [],
        resolve: (result) => {
          signal.removeEventListener("abort", cancel);
          resolve(result.behavior === "allow" && !signal.aborted);
        },
      });
      this.permissionQueue.push(requestId);
      signal.addEventListener("abort", cancel, { once: true });
      this.showNextPermission();
    });
  }

  /** A card for an agent this chat started (or one of its steps), shown like any other request. */
  private confirmAgent(approval: AgentApproval, signal: AbortSignal): Promise<Decision> {
    if (signal.aborted || this.ended) return Promise.resolve("deny");
    const requestId = randomUUID();
    const request: PermissionRequest = { ...approval, requestId, conversationId: this.id ?? "", createdAt: new Date().toISOString() };
    // A background agent can ask while Claude is idle: answering it leaves the chat idle.
    if (!this.busy) this.idleAsk = true;
    return new Promise((resolve) => {
      const cancel = () => this.respond(requestId, "deny", true);
      this.pending.set(requestId, {
        request,
        input: {},
        suggestions: [],
        resolve: (result) => {
          signal.removeEventListener("abort", cancel);
          resolve(signal.aborted || result.behavior !== "allow" ? "deny" : result.decisionClassification === "user_permanent" ? "allow-always" : "allow");
        },
      });
      this.permissionQueue.push(requestId);
      signal.addEventListener("abort", cancel, { once: true });
      this.showNextPermission();
    });
  }

  private showNextPermission() {
    const next = this.permissionQueue.find((id) => this.pending.has(id));
    const p = next ? this.pending.get(next)! : null;
    const after = this.idleAsk ? "idle" : "running-tool";
    if (!p) this.idleAsk = false;
    this.set({ permission: p?.request ?? null, state: p ? "waiting-approval" : this.status.state === "waiting-approval" ? after : this.status.state });
    if (p) this.emit("permission", p.request);
  }

  pendingRequests(): PermissionRequest[] {
    return [...this.pending.values()].map((p) => p.request);
  }
  /** (Not for a page in the browser or an agent: what those would do isn't in their input.) */
  pendingInput(requestId: string): Record<string, unknown> | null {
    const p = this.pending.get(requestId);
    return p?.tool && Object.keys(p.input).length ? p.input : null;
  }

  /**
   * Your answers to Claude's questions (question -> answer; several choices joined with ", "),
   * handed back as Claude Code's own question prompt does. Only questions on the card count.
   */
  answer(requestId: string, answers: Record<string, string>): boolean {
    const p = this.pending.get(requestId);
    if (!p?.request.questions) return false;
    const given: Record<string, string> = {};
    const annotations: Record<string, { preview: string }> = {};
    for (const q of p.request.questions) {
      const a = answers[q.question];
      if (typeof a !== "string" || !a.trim()) continue;
      given[q.question] = a.trim().slice(0, 4000);
      // The picked option's preview goes with it, as Claude Code's own prompt sends it.
      const preview = q.options.find((o) => o.label === given[q.question])?.preview;
      if (preview) annotations[q.question] = { preview };
    }
    if (!Object.keys(given).length) return this.respond(requestId, "deny");
    this.pending.delete(requestId);
    this.permissionQueue = this.permissionQueue.filter((id) => id !== requestId);
    p.resolve({ behavior: "allow", updatedInput: { ...p.input, answers: given, ...(Object.keys(annotations).length ? { annotations } : {}) }, decisionClassification: "user_temporary" });
    this.showNextPermission();
    return true;
  }

  respond(requestId: string, answer: Decision, aborted = false): boolean {
    const p = this.pending.get(requestId);
    if (!p) return false;
    // A question is answered with answer(); Allow (or anything else) here skips it.
    if (p.request.questions) {
      this.pending.delete(requestId);
      this.permissionQueue = this.permissionQueue.filter((id) => id !== requestId);
      p.resolve({ behavior: "deny", message: aborted ? "Cancelled." : "The user chose not to answer in the Pigeon app. Carry on with your best judgement, or ask in plain text.", decisionClassification: "user_reject" });
      this.showNextPermission();
      return true;
    }
    // The window can only ask for what the card offered: "Always allow" exists only
    // where it was shown (never on a destructive request); anything else is a No.
    let decision: Decision = isDecision(answer) ? answer : "deny";
    if (decision === "allow-always" && (!p.request.allowAlways || p.request.destructive)) {
      log("chat", `"Always allow" was not offered for ${p.request.toolName}; treated as Deny`);
      decision = "deny";
    }
    this.pending.delete(requestId);
    this.permissionQueue = this.permissionQueue.filter((id) => id !== requestId);
    if (decision === "deny") p.resolve({ behavior: "deny", message: aborted ? "Cancelled." : "The user denied this in the Pigeon app.", decisionClassification: "user_reject" });
    else
      p.resolve({
        behavior: "allow",
        updatedInput: p.input,
        updatedPermissions: decision === "allow-always" ? p.suggestions : undefined,
        decisionClassification: decision === "allow-always" ? "user_permanent" : "user_temporary",
      });
    this.showNextPermission();
    return true;
  }

  // ------------------------------------------------------------ controls

  async interrupt() {
    this.browserLink?.cancel();
    // Stop on the reply stops the agents it started too.
    this.agentLink?.stopAll();
    // Stop also calls off the messages Claude hasn't read: they go back to your message box,
    // never quietly away. (Ones it has read are in the conversation already.) A command's
    // record is not a request: the command has run, so it stays queued and is written once
    // the stopped turn has ended (never in the middle of it).
    const held = this.followUps.filter((f): f is ReturnedMessage => !("shell" in f));
    this.followUps = this.followUps.filter((f) => "shell" in f);
    this.clearStream();
    this.stopping = true;
    if (this.busy) {
      this.stopped = true;
      this.stoppedAt = Date.now();
    }
    try {
      for (const [id, p] of [...this.pending.entries()]) this.respond(id, "deny", !!p.request.questions);
      // (The option is in the SDK, not yet in its published types.)
      const q = this.q as unknown as { interrupt(o?: { cancelQueued?: boolean }): Promise<{ cancelled?: string[] } | undefined> } | null;
      const receipt = this.live ? await q?.interrupt({ cancelQueued: true }) : await q?.interrupt();
      for (const uuid of receipt?.cancelled ?? []) {
        const a = this.sentAhead.get(uuid);
        if (a) a.cancelled = true;
      }
      this.set({ state: "idle", activity: null, streamingText: "" });
    } catch (e) {
      log("chat", `interrupt failed: ${(e as Error).message}`);
    } finally {
      this.stopping = false;
    }
    const back: ReturnedMessage[] = [];
    for (const [uuid, a] of [...this.sentAhead]) {
      if (!a.cancelled) continue;
      this.sentAhead.delete(uuid);
      if (!a.read) back.push({ text: a.text, attachments: a.attachments });
    }
    back.push(...held.map(({ text, attachments }) => ({ text, attachments })));
    this.set({ queued: this.queuedLabels() });
    if (back.length) this.emit("returned", back);
  }

  /** What an agent handed back, for when its log can't be read or mustn't be shown as it is. */
  agentResult(agentId: string) {
    return this.agentRuns.result(agentId);
  }

  /** What one of the agents this chat started on another model was asked, has done and said. */
  agentDetail(agentId: string) {
    return isStartedAgent(agentId) ? agentDetail(agentId) : null;
  }

  /** Stops one agent; Claude and the others carry on. */
  async stopAgent(agentId: string): Promise<boolean> {
    if (this.agentLink?.stop(agentId)) return true;
    try {
      await this.q?.stopTask(agentId);
      return !!this.q;
    } catch (e) {
      const msg = (e as Error).message;
      log("chat", `stopping an agent failed: ${msg}`);
      // Claude Code no longer has it: it isn't running, whatever the app last heard.
      if (/no (such )?task|not found|unknown task/i.test(msg) && this.agentRuns.forceStop(agentId)) {
        this.set({ agents: this.allAgents() });
        return true;
      }
      return false;
    }
  }

  /** Waits (up to `ms`) until the command records handed over are in the transcript, before the session is closed. */
  async settle(ms = 3000) {
    if (!this.busy) this.flushRecords();
    const t0 = Date.now();
    while (this.quietResults > 0 && !this.ended && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 50));
  }

  async setModel(model: string) {
    try {
      await this.q?.setModel(model);
      this.set({ model });
      this.keep({ model });
    } catch (e) {
      log("chat", `setModel failed: ${(e as Error).message}`);
    }
  }

  /** A new effort level for the rest of the session, as /effort sets it. */
  async setEffort(level: EffortLevel) {
    try {
      await this.q?.applyFlagSettings({ effortLevel: level });
      this.opts.effort = level;
      this.keep({ effort: level });
    } catch (e) {
      log("chat", `setEffort failed: ${(e as Error).message}`);
    }
  }

  async commands() {
    try {
      const list = toCommands((await this.q?.supportedCommands()) ?? []);
      rememberCommands(this.cwd, list);
      return list;
    } catch {
      return [];
    }
  }

  async setPermissionMode(mode: PermissionMode) {
    // Plan stops browser actions under way at once (before Claude Code answers).
    if (mode === "plan") this.browserLink?.cancel();
    // Off at once, before Claude Code answers; on only once it has.
    const turn = ++this.modeAsked;
    const holds = () => {
      this.set({ permissionMode: mode });
      this.keep({ mode });
      if (this.opts.rejoin) this.opts.rejoin.mode = mode;
      // Agents it started on other models never stay looser than the chat.
      this.agentLink?.modeChanged(mode);
    };
    if (mode !== "bypassPermissions" && this.bypass) {
      this.setBypass(false);
      holds();
    }
    try {
      await this.q?.setPermissionMode(claudeMode(mode));
      // Another choice of yours meanwhile: that one stands.
      if (turn !== this.modeAsked) return;
      if (mode === "bypassPermissions") this.setBypass(true);
      holds();
      // A card already open is answered too.
      if (this.bypass) for (const [id, p] of [...this.pending]) if (p.tool) this.respond(id, "allow");
    } catch (e) {
      log("chat", `setPermissionMode failed: ${(e as Error).message}`);
    }
    // Then a turn under way may read the browser again (it refuses actions in plan mode itself).
    if (mode === "plan" && this.busy && !this.stopping && !this.stopped) this.browserLink?.resume();
  }

  /** Marks the session used now (never shortening the hold an MCP sign-in put on it). */
  private touch() {
    this.lastActivity = Math.max(this.lastActivity, Date.now());
  }

  /** The MCP servers this session has, as /mcp would list them. */
  async mcpStatus(): Promise<McpServerInfo[]> {
    return toMcpInfo((await this.q?.mcpServerStatus()) ?? []);
  }

  /** Reconnects one MCP server in this session (throws with Claude Code's reason when it can't). */
  async mcpReconnect(name: string): Promise<void> {
    this.touch();
    await this.q?.reconnectMcpServer(name);
  }

  /**
   * Starts an MCP server's sign-in, as /mcp's Authenticate does: the provider's sign-in
   * page (Claude Code waits on this PC for the browser to come back), or nothing to do.
   */
  async mcpSignIn(name: string): Promise<{ url: string | null; callbackExpected: boolean }> {
    const api = this.q as unknown as McpAuthApi | null;
    if (!api?.mcpAuthenticate) throw new Error("This Claude Code can't sign in to MCP servers from the app");
    const r = (await api.mcpAuthenticate(name)) as { authUrl?: unknown; callbackExpected?: unknown } | undefined;
    // Claude Code waits here for the browser: keep this session open while you sign in,
    // even when it was started only for /mcp (those close after two minutes unused).
    this.lastActivity = Date.now() + SIGN_IN_WAIT_MS;
    return { url: typeof r?.authUrl === "string" ? r.authUrl : null, callbackExpected: r?.callbackExpected === true };
  }

  /** The address the browser ended on, when it couldn't hand the sign-in back by itself. */
  async mcpSignInCallback(name: string, url: string): Promise<void> {
    this.touch();
    const api = this.q as unknown as McpAuthApi | null;
    if (!api?.mcpSubmitOAuthCallbackUrl) throw new Error("This Claude Code can't take a sign-in address from the app");
    await api.mcpSubmitOAuthCallbackUrl(name, url);
  }

  /** Signs out of an MCP server (its saved sign-in goes), as /mcp's Clear authentication does. */
  async mcpSignOut(name: string): Promise<void> {
    this.touch();
    const api = this.q as unknown as McpAuthApi | null;
    if (!api?.mcpClearAuth) throw new Error("This Claude Code can't sign out of MCP servers from the app");
    await api.mcpClearAuth(name);
  }

  /** Turns one MCP server on or off, as /mcp enable and disable do. */
  async mcpToggle(name: string, enabled: boolean): Promise<void> {
    this.touch();
    await this.q?.toggleMcpServer(name, enabled);
  }

  async models(): Promise<ModelChoice[]> {
    try {
      // Not kept here: this Claude Code may be older than the one installed now (the manager decides).
      return toChoices((await this.q?.supportedModels()) ?? []);
    } catch {
      return [];
    }
  }

  close() {
    if (this.ended) return;
    this.input.close();
    try {
      this.q?.close();
    } catch {}
    this.finish(null);
  }
}

function assistantErrorTitle(e: string): string {
  return (
    {
      authentication_failed: "Claude Code's sign-in has expired",
      rate_limit: "You've reached your usage limit for now",
      overloaded: "Claude stopped before running anything",
      server_error: "Claude stopped before finishing",
      billing_error: "Claude Code can't bill this account",
    }[e] ?? "Claude stopped before finishing"
  );
}

function assistantErrorBody(e: string): string {
  return (
    {
      authentication_failed: "Sign in again (or type /login), then press Retry. The conversation is saved up to here.",
      rate_limit: "The conversation is saved up to here. Try again when your limit resets.",
      overloaded: "Anthropic's API was overloaded and Claude Code's automatic retries ran out. The conversation is saved up to here.",
      server_error: "Anthropic's API returned an error. The conversation is saved up to here.",
    }[e] ?? "The conversation is saved up to here."
  );
}

/** Claude Code's sign-in has expired, been revoked, or is missing. */
export const isAuthError = (msg: string) =>
  // An MCP server's own sign-in is a different thing (the /mcp panel signs those in).
  !/\bmcp\b/i.test(msg) && /failed to authenticate|oauth (session|token)[^.]*(expired|revoked|invalid)|\bnot logged in\b|please run \/login|authentication_failed|invalid api key|\b401\b/i.test(msg);

/**
 * Did Claude finish its reply, whatever is_error says? Claude Code can mark a turn as an error
 * although the last message ended as a finished one does ("end_turn"). A real failure ends in an
 * error message of Claude Code's own (stop_sequence), an HTTP status, or a reason that names it.
 */
export function endedNormally(r: { subtype?: string; stop_reason?: string | null; api_error_status?: number | null; terminal_reason?: string }, lastWasError: boolean, streamedStop: string | null = null): boolean {
  return r.subtype === "success" && (r.stop_reason ?? streamedStop) === "end_turn" && !lastWasError && !r.api_error_status && !/error|limit|too_long|exhausted|failed|breaker/.test(r.terminal_reason ?? "");
}

/** A turn that ended badly, as the card shows it. */
/** Claude's plan has reached a usage limit (its session or weekly window): Claude Code's own wording only. */
export const isLimitError = (msg: string) => /usage limit reached|(?:hit|reached) your (?:(?:usage|session|weekly|monthly spend|(?:claude )?(?:opus|sonnet|haiku|fable)(?: [\d.]+)?) )?limit|out of usage credits|out of extra usage|usage limit will reset|limit will reset at/i.test(msg);

/** The card for Claude's plan limit, with when it comes back (seconds since 1970). */
function limitCard(resetsAt: number | null): { title: string; body: string; kind: "limit" } {
  const at = resetsAt ? new Date(resetsAt * 1000) : null;
  const when = at ? ` It resets at ${at.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false })}${at.toDateString() === new Date().toDateString() ? "" : ` on ${at.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}`}.` : "";
  return { title: "Claude's usage limit is reached", body: `The conversation is saved up to here.${when}`, kind: "limit" };
}

function errorFor(msg: string): { title: string; body: string; kind?: "auth" | "limit" } {
  if (isLimitError(msg)) return { title: "Claude's usage limit is reached", body: plainError(msg), kind: "limit" };
  if (isAuthError(msg)) return { title: "Claude Code's sign-in has expired", body: "Sign in again (or type /login), then press Retry. The conversation is saved up to here.", kind: "auth" };
  return { title: "Claude stopped before finishing", body: plainError(msg) };
}

/** Claude Code's notes for its own developers ("[ede_diagnostic] result_type=…") say nothing to you. */
const stripDiagnostics = (s: string) => s.replace(/\[[a-z_]+_diagnostic\][^\n]*/gi, "").trim();

function plainError(msg: string): string {
  const m = stripDiagnostics(msg);
  if (!m) return "The conversation is saved up to here.";
  if (/ENOENT|not found|spawn/i.test(m)) return `Claude Code could not be started on this ${PC}. Check that it is installed, then try again.`;
  return `${m.slice(0, 280)}${m.length > 280 ? "…" : ""} The conversation is saved up to here.`;
}
