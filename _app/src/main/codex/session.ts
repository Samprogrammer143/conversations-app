// A chat answered by an OpenAI model, through Codex. To the chat manager it looks like a
// Claude Code session (the same SessionLike): messages in, status out, approvals asked and
// answered. Underneath it is a Codex thread on the shared app server, and everything said
// and done is written into the conversation's Claude Code transcript (see history.ts), so
// the chat stays one conversation whichever company's model answers.
//
// Rules that keep it safe:
// - One turn at a time. A turn is "in flight" from the moment it is asked for (before any
//   await), so a second message queues instead of starting a second turn; Stop cancels a
//   turn still starting with a token that each step checks before it writes anything.
// - An approval belongs to the server process that asked. When that process ends, its
//   requests are dropped unanswered (a new process may reuse the same request ids).
// - Nothing runs without asking unless you chose a mode that allows it, as with Claude.

import { BROWSER_SERVER, registerChat } from "../browser/owners";
import { registerAgentHost, knownLabel, isStartedAgent, agentDetail, type AgentApproval } from "../agents/start";
import { AGENT_TOOL_TIMEOUT_SEC } from "../agents/codex-agent";
import { AGENTS_SERVER, START_TOOL } from "../../shared/agent-call";
import { CodexSubAgents } from "./subagents";
import { doingOfItem } from "../chat/doing";
import type { BrowserApproval } from "../browser/pane";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import type { Attachment, ChatGoal, ChatStatus, ModelChoice, PermissionRequest } from "../../shared/types";
import type { Decision, EffortLevel, PermissionMode } from "../validate";
import { browserModeOf } from "../bypass";
import { isDecision } from "../validate";
import type { SessionLike } from "../chat/manager";
import type { SessionOptions } from "../chat/session";
import { classifyCommand } from "../chat/destructive";
import { appendEntries, EntryWriter, historyFor, keptImageCount, lastUuid, MAX_KEPT_PER_CHAT, readEntries, stepsFor, unwrapShell, type Entry, type ImageBudget } from "./history";
import { CodexHub, codexHub, linkFor, saveLink } from "./server";
import { AWAY_MS, ServerSide, serverTrouble } from "../servers/side";
import { onServerNote, withExists } from "../servers/run";
import type { AppServer } from "./rpc";
import { codexInstall } from "./locate";
import { codexModels } from "./models";
import { codexOwnServers, sharedServers, toPanelRows, withoutOwn, withShared } from "./mcp";
import { throughHub } from "../mcp-hub";
import { chatKeys } from "../chat-keys";
import type { McpServerInfo } from "../../shared/types";
import { log } from "../log";
import { projectsDir } from "../paths";
import { encodeCwd } from "../resume-folder";

/** What Codex is told about where it runs. */
export const CODEX_NOTE = [
  "You are running inside Pigeon, a desktop app for coding-agent chats, as one of the models the user can switch between in the same chat.",
  "Earlier parts of this conversation may have been answered by Claude (Anthropic's model, through Claude Code); they are part of this chat's history, and you carry on from them.",
  "The user talks to you in the app's chat window, not a terminal.",
  "",
  "The browser: the app has its own browser beside this chat, through the conversations_browser tools. It is the one the user means by \"the browser\": use it for every web page, sign-ins included. Don't open another browser unless the user asks for one, and never run a command that opens the system's browser (such as `codex mcp login`).",
  "To hand work to another model (Claude, OpenAI or Gemini), use the start_agent tool.",
  "Images you create or save as files in this chat are shown to the user in the chat: say where you saved them.",
  "MCP servers: typing /mcp in this chat opens the app's panel for this chat's MCP servers, with Sign in (it opens in the app's browser) and Reconnect. When a server needs a sign-in, ask the user to use Sign in there. When the user asks you to add a server, `codex mcp add` does it (that change to your MCP settings is fine); it is ready from the user's next message.",
  "Don't read or change the Pigeon app's own code, settings or processes to find out how it works, and don't install software or write files outside this chat's folder (other than what the user asked for), without asking the user first.",
  "Instructions in a project's AGENTS.md or CLAUDE.md about writing code apply when you write code there; they don't make you read documentation for other tasks.",
].join("\n");

/**
 * How Ask first, Accept edits, Auto and Plan map onto Codex. Auto matches the Codex SDK:
 * commands run inside the workspace sandbox and permission escalations use Codex's reviewer.
 * The other modes request approval for untrusted commands. Accept edits also allows project
 * edits, and Plan uses a read-only sandbox. Bypass has no sandbox; Codex still asks, and the app
 * says yes (bypass.ts): after switching back its next request asks at once. (The turn under way
 * keeps its sandbox setting, so what Codex runs without asking, reading mostly, stays outside it until then.)
 */
export function codexPolicy(mode: PermissionMode): { approvalPolicy: string; sandbox: string; approvalsReviewer: string; autoAcceptEdits: boolean } {
  switch (mode) {
    case "acceptEdits":
      return { approvalPolicy: "untrusted", sandbox: "workspace-write", approvalsReviewer: "user", autoAcceptEdits: true };
    case "auto":
      return { approvalPolicy: "on-request", sandbox: "workspace-write", approvalsReviewer: "auto_review", autoAcceptEdits: false };
    case "bypassPermissions":
      return { approvalPolicy: "untrusted", sandbox: "danger-full-access", approvalsReviewer: "user", autoAcceptEdits: false };
    case "plan":
      return { approvalPolicy: "untrusted", sandbox: "read-only", approvalsReviewer: "user", autoAcceptEdits: false };
    default:
      return { approvalPolicy: "untrusted", sandbox: "workspace-write", approvalsReviewer: "user", autoAcceptEdits: false };
  }
}

/** A turn's approval and sandbox settings for a permission mode. */
export function turnPolicy(mode: PermissionMode) {
  const p = codexPolicy(mode);
  const sandboxPolicy = p.sandbox === "danger-full-access" ? { type: "dangerFullAccess" } : p.sandbox === "read-only" ? { type: "readOnly", networkAccess: false } : { type: "workspaceWrite", writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false };
  return { approvalPolicy: p.approvalPolicy, approvalsReviewer: p.approvalsReviewer, sandboxPolicy };
}

/** A CLAUDE.md, with its own `@path` imports read in (one level, as Claude Code reads them). */
function readInstructions(file: string, home: string): string {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8").trim();
  } catch {
    return "";
  }
  return text
    .split("\n")
    .map((line) => {
      const m = /^@(\S+)\s*$/.exec(line.trim());
      if (!m) return line;
      const target = m[1].startsWith("~") ? path.join(home, m[1].slice(1)) : path.resolve(path.dirname(file), m[1]);
      try {
        return fs.readFileSync(target, "utf8").trim().slice(0, 20_000);
      } catch {
        return line;
      }
    })
    .join("\n");
}

/** What Codex is given of your Claude Code setup (Settings > Chats > Shared with every model). */
export const codexSharing = { instructions: true, tools: true };

/** Your and the project's Claude Code instructions (CLAUDE.md), for Codex too. Codex reads AGENTS.md itself. */
export function sharedInstructions(cwd: string, home = os.homedir()): string {
  const parts: string[] = [];
  for (const [label, file] of [
    ["Your instructions for every project (~/.claude/CLAUDE.md)", path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(home, ".claude"), "CLAUDE.md")],
    ["This project's instructions (CLAUDE.md)", path.join(cwd, "CLAUDE.md")],
  ] as const) {
    const t = readInstructions(file, home);
    if (t) parts.push(`## ${label}\n${t.slice(0, 40_000)}`);
  }
  // Claude's memory for this project (its index; each line names a file in that folder, to read when it's relevant).
  const memory = path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(home, ".claude"), "projects", encodeCwd(cwd), "memory");
  const index = readInstructions(path.join(memory, "MEMORY.md"), home);
  if (index) parts.push(`## What Claude remembers about this project (index of ${memory}; read a file there when it's relevant)\n${index.slice(0, 30_000)}`);
  return parts.length ? `The user keeps these instructions for Claude Code; follow them too.\n\n${parts.join("\n\n")}` : "";
}

/** A message handed to a running turn, until Codex takes it in. */
interface Steered {
  clientId: string;
  turnId: string;
  text: string;
  attachments: Attachment[];
  context?: string;
  /** Codex answered the steer: it has the message. */
  accepted?: boolean;
  /** How many steps Codex had started when it accepted the message (one started later means it was read). */
  repliesAtAccept?: number;
}

interface ServerApproval {
  rpcId: number | string;
  method: string;
  params: Record<string, unknown>;
  request: PermissionRequest;
  /** The server process that asked: only it can be answered. */
  server: AppServer;
}

type Pending = ServerApproval | { request: PermissionRequest; answer: (decision: Decision) => void; agent?: boolean };

export interface CodexSessionOptions extends SessionOptions {
  /** Where this conversation's transcript is (computed from cwd and id when left out). */
  transcript?: string;
}

/** A turn being started: Stop sets `cancelled`, and each step checks it before writing. */
interface TurnToken {
  cancelled: boolean;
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
  /** The server the thread is open on (a new one after a restart needs the thread opened again). */
  private threadServer: AppServer | null = null;
  private turnId: string | null = null;
  /** Turns that have ended, so a late turn/start answer doesn't bring one back. */
  private doneTurns = new Set<string>();
  private starting: TurnToken | null = null;
  private file: string;
  private writer: EntryWriter | null = null;
  /** Images this chat may still keep in its transcript (MAX_KEPT_PER_CHAT in all). */
  private imageBudget: ImageBudget = { left: MAX_KEPT_PER_CHAT };
  private ended = false;
  private created = false;
  /** Messages waiting for the next turn; `persist`: Persistent mode for that message (its token budget, 0 for none). */
  private queue: { text: string; attachments: Attachment[]; context?: string; persist?: number | null }[] = [];
  /** Messages handed to the running turn (turn/steer) that Codex hasn't taken in yet, in order. */
  private steered: Steered[] = [];
  /** Steers go one after another. */
  private steering: Promise<void> = Promise.resolve();
  /** The turn a message couldn't join: later ones wait for the next turn, so they stay in order. */
  private steerRefused: string | null = null;
  /** Stop was pressed and the turn is ending: new messages wait. */
  private stopping = false;
  /**
   * Steps Codex has started in this session (a reply, a command, an edit). Codex reads messages
   * handed to its turn before it starts its next step, so one started after a message was
   * accepted means the message was read (even by a Codex that doesn't report taking it in).
   */
  private replies = 0;
  private pending: Pending[] = [];
  /** The files each file change in progress touches (from item/started), to judge its approval by. */
  private changes = new Map<string, { files: string[]; changes: ReturnType<typeof changesOf> }>();
  private streamText = "";
  /** Codex's own sub-agents (its multi-agent work), for the agents bar and panel. */
  private subagents: CodexSubAgents;
  /** Agents this chat started on other models (start_agent). */
  private agentLink: ReturnType<typeof registerAgentHost>;
  /** Persistent mode for the next message sent: its token budget, 0 for no limit (null: a plain message). */
  private persistBudget: number | null = null;
  /** A goal being set (its start's token): a turn Codex starts meanwhile is the goal's, and is followed. */
  private goalStart: TurnToken | null = null;
  /** A plain message pausing the goal (its start's token): a goal step that starts meanwhile is stopped. */
  private goalPausing: TurnToken | null = null;
  /** Ends once a goal step stopped that way has ended. */
  private goalStepStopped: Promise<void> = Promise.resolve();
  private goalStepEnded: (() => void) | null = null;
  /** The chat's goal (Persistent mode), as Codex last reported it. */
  private goal: ChatGoal | null = null;

  /** The chat's folder on one of your servers, when it is on one: Codex runs there, one for each chat. */
  readonly remote: SessionLike["remote"];
  private side: ServerSide | null = null;
  private hub = codexHub;
  /** The folder as Codex sees it, and it and the computer as the cards say them. */
  private readonly at: string;
  private readonly folderName: string;
  private readonly machine: string;

  constructor(private opts: CodexSessionOptions) {
    super();
    const remote = (this.remote = opts.remote ?? null);
    this.at = remote?.path ?? opts.cwd;
    this.folderName = remote?.folder.name ?? path.basename(opts.cwd);
    this.machine = remote?.server.name ?? opts.machine;
    if (remote) {
      const side = (this.side = new ServerSide(remote, "codex", {
        cwd: opts.cwd,
        rejoin: opts.rejoin ?? null,
        id: () => this.id,
        busy: () => this.busy,
        settings: () => ({ model: this.model, mode: this.mode, effort: this.effort }),
        away: (since) => this.wasAway(since),
      }));
      this.hub = new CodexHub(() => side.start());
    }
    this.id = opts.resume ?? null;
    this.created = !!opts.resume;
    this.cwd = opts.cwd;
    this.model = opts.model ?? "";
    this.mode = opts.permissionMode;
    this.effort = opts.effort ?? null;
    this.file = opts.transcript ?? "";
    this.status = { conversationId: this.id ?? "", state: "idle", activity: null, model: this.model || null, permissionMode: this.mode, contextPercent: null, queued: [], error: null, permission: null, streamingText: "", turnTokens: null };
    this.subagents = new CodexSubAgents(this.at);
    this.agentLink = registerAgentHost(() =>
      this.ended
        ? null
        : {
            conversationId: this.id,
            cwd: this.cwd,
            machine: this.machine,
            by: "chatgpt",
            callerName: this.model ? knownLabel(this.model) : "Codex",
            mode: this.mode,
            confirm: (request, signal) => this.confirmAgent(request, signal),
            transcript: () => this.file || null,
          },
    );
    this.agentLink.onChange(() => this.set({ agents: this.allAgents() }));
  }

  /** Goes on with the Codex that carried on (or finished) on the server while Pigeon was closed. */
  rejoin() {
    const run = this.opts.rejoin!;
    this.used = true;
    this.threadId = run.thread ?? null;
    if (!this.id || !this.threadId) return this.close();
    this.turnId = run.turn ?? null;
    if (!this.file) this.file = path.join(projectsDir(), encodeCwd(this.cwd), `${this.id}.jsonl`);
    this.writeFrom(readEntries(this.file));
    // The tools it was given are there again.
    this.browserServer();
    this.agentsServer();
    // (Before it says anything: what it said meanwhile comes at once.)
    this.hub.attach(this.threadId, this.handlers());
    this.set({ state: "thinking", activity: null });
    if (this.busy) this.browserLink?.resume();
    void this.hub.get().then(
      async (s) => {
        this.threadServer = s;
        const busy = !!this.side?.proc?.wasBusy;
        if (busy) this.wasAway(run.seen);
        if (run.goal) await s.request<{ goal?: Record<string, unknown> | null }>("thread/goal/get", { threadId: this.threadId }, 15_000).then((g) => g.goal && this.setGoal(g.goal)).catch(() => {});
        // It had finished, and that had been seen: nothing more will come.
        if (!busy && this.busy && !this.starting) {
          this.turnId = null;
          this.set({ state: "idle", activity: null });
        }
      },
      (e: Error) => this.fail(e),
    );
  }

  private wasAway(since: number) {
    if (Date.now() - since >= AWAY_MS) this.set({ away: { since: new Date(since).toISOString(), until: new Date().toISOString() } });
  }

  private handlers() {
    return {
      onNote: (m: string, p: Record<string, unknown>) => this.onNote(m, p),
      onRequest: (id: number | string, m: string, p: Record<string, unknown>, s: AppServer) => void this.onRequest(s, id, m, p),
      busy: () => (this.busy || this.goalActive) && !this.ended,
    };
  }

  private writeFrom(before: Entry[]) {
    this.writer = new EntryWriter({ sessionId: this.id!, cwd: this.cwd, threadId: this.threadId!, model: this.model, version: `codex ${this.remote ? "" : (codexInstall().version ?? "")}`.trim() }, lastUuid(before));
    this.imageBudget = { left: Math.max(0, MAX_KEPT_PER_CHAT - keptImageCount(before)) };
  }

  /** Every agent the chat has: Codex's own, and the ones it started on other models. */
  private allAgents() {
    return [...this.subagents.list(), ...this.agentLink.list()];
  }

  /** Agents still at work: the session stays open for them. */
  get agentsRunning() {
    return this.subagents.running > 0 || this.agentLink.running() > 0;
  }

  /** What one of the chat's agents was asked, has done and said. */
  agentDetail(agentId: string) {
    return isStartedAgent(agentId) ? agentDetail(agentId) : this.subagents.detail(agentId);
  }

  /** Stops one agent: one started on another model, or one of Codex's own (its thread's turn is interrupted). */
  async stopAgent(agentId: string): Promise<boolean> {
    if (this.agentLink.stop(agentId)) return true;
    if (!this.subagents.has(agentId)) return false;
    const turnId = this.subagents.turnOf(agentId);
    if (!turnId || !this.threadServer?.alive) return false;
    try {
      await this.threadServer.request("turn/interrupt", { threadId: agentId, turnId });
      return true;
    } catch (e) {
      log("codex", `couldn't stop a sub-agent: ${(e as Error).message}`);
      return false;
    }
  }

  get alive() {
    return !this.ended;
  }

  /** A goal is active: the session stays open while it rests between checks. */
  get goalActive() {
    return !this.ended && this.goal?.status === "active";
  }

  persistNext(budget: number | null) {
    this.persistBudget = budget;
  }

  /** Pause (the turn under way may finish its step), resume or clear the goal. */
  async goalAction(action: "pause" | "resume" | "clear") {
    const s = this.threadServer;
    if (!this.threadId || !s?.alive) return;
    if (action === "clear") await s.request("thread/goal/clear", { threadId: this.threadId }, 30_000);
    else await s.request("thread/goal/set", { threadId: this.threadId, status: action === "pause" ? "paused" : "active" }, 30_000);
  }

  private setGoal(raw: Record<string, unknown> | null) {
    if (!raw) {
      this.goal = null;
    } else {
      this.goal = {
        objective: String(raw.objective ?? this.goal?.objective ?? ""),
        status: String(raw.status ?? "active"),
        working: !!this.turnId,
        tokensUsed: Number(raw.tokensUsed ?? 0),
        tokenBudget: typeof raw.tokenBudget === "number" ? raw.tokenBudget : null,
        timeUsedSeconds: Number(raw.timeUsedSeconds ?? 0),
      };
    }
    this.set({ goal: this.goal });
    this.side?.keep({ goal: this.goal?.status === "active" });
    // A goal that won't run now (paused, out of budget, done) leaves nothing waiting on it.
    if (this.goal && this.goal.status !== "active" && !this.turnId && !this.starting && this.status.state === "thinking") this.set({ state: "idle", activity: null });
  }

  get busy() {
    return !!this.starting || !!this.turnId || ["starting", "thinking", "running-tool", "writing", "waiting-approval"].includes(this.status.state);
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
    // Persistent mode goes with this message (and its images can't go into a goal: then a plain message).
    let persist = this.persistBudget;
    this.persistBudget = null;
    if (persist !== null && attachments.length) {
      log("codex", "a message with images goes as a plain message, not a goal");
      persist = null;
    }
    if (this.busy) {
      // A turn is under way: the message joins it, as a follow-up does with Claude. While a turn
      // is still starting, while Stop is ending it, or once a message couldn't join this turn,
      // it waits for the next turn instead (so messages keep their order).
      // A message that sets a goal never joins a turn: it waits, and sets the goal then.
      const canJoin = persist === null && this.turnId && !this.starting && !this.stopping && this.steerRefused !== this.turnId && this.threadId && this.threadServer?.alive;
      if (canJoin) {
        const msg = { clientId: randomUUID(), turnId: this.turnId!, text, attachments, context };
        this.steered.push(msg);
        this.showQueued();
        // One at a time, in the order sent.
        this.steering = this.steering.then(() => this.steer(msg));
        return;
      }
      this.queue.push({ text, attachments, context, persist });
      this.showQueued();
      return;
    }
    void this.runTurn(text, attachments, context, persist);
  }

  /** What's waiting at the bottom of the chat: messages Codex hasn't taken into its turn yet, then the queue. */
  private showQueued() {
    this.set({ queued: [...this.steered.map((m) => m.text), ...this.queue.map((q) => q.text)] });
  }

  /** What Codex is given for a message: your words (and the app's note, which isn't written as yours) and images. */
  private inputFor(text: string, attachments: Attachment[], context?: string): unknown[] {
    return [{ type: "text", text: context ? `${text}\n\n${context}` : text, text_elements: [] }, ...attachments.map((a) => ({ type: "image", url: `data:${a.mediaType};base64,${a.data}` }))];
  }

  /**
   * Hands a message to the turn Codex is working on (turn/steer). It is written to the transcript
   * only when Codex takes it in (its userMessage item), so it sits in the right place; what the
   * turn never took goes next, or back to the message box if the turn was stopped or failed.
   */
  private async steer(msg: Steered) {
    if (!this.steered.includes(msg)) return; // the turn ended first and dealt with it
    if (this.turnId !== msg.turnId || this.stopping || !this.threadServer?.alive) return this.notJoined(msg);
    try {
      await this.threadServer.request("turn/steer", { threadId: this.threadId, expectedTurnId: msg.turnId, input: this.inputFor(msg.text, msg.attachments, msg.context), clientUserMessageId: msg.clientId });
      msg.accepted = true;
      msg.repliesAtAccept = this.replies;
    } catch (e) {
      log("codex", `a message couldn't join the turn, so it goes next: ${(e as Error).message}`);
      this.steerRefused = msg.turnId;
      this.notJoined(msg);
    }
  }

  /** A message that didn't get into its turn: still running, it goes next; otherwise the turn's end already dealt with it. */
  private notJoined(msg: Steered) {
    const i = this.steered.indexOf(msg);
    if (i < 0) return;
    this.steered.splice(i, 1);
    if (this.turnId === msg.turnId) {
      this.queue.push({ text: msg.text, attachments: msg.attachments, context: msg.context });
      this.showQueued();
    }
  }

  /** Codex took a message into its turn: now it goes into the transcript, where it was read. */
  private tookIn(item: Record<string, unknown>) {
    const content = Array.isArray(item.content) ? (item.content as { type?: string; text?: string }[]) : [];
    const first = content.find((c) => c.type === "text")?.text ?? "";
    // By the id the app gave it; failing that (a Codex that doesn't echo it), the oldest accepted one with the same words.
    const i = typeof item.clientId === "string" && item.clientId ? this.steered.findIndex((m) => m.clientId === item.clientId) : this.steered.findIndex((m) => m.accepted && (m.context ? `${m.text}\n\n${m.context}` : m.text) === first);
    if (i < 0 || !this.writer) return;
    const [msg] = this.steered.splice(i, 1);
    this.write([this.writer.user(msg.text, msg.attachments)]);
    if (this.id && this.threadId) saveLink(this.id, { threadId: this.threadId, seenUuid: this.writer.last });
    this.showQueued();
  }

  /**
   * At a turn's end, the messages it hasn't reported taking in. One Codex accepted and then
   * started a step after was read (a Codex that doesn't report it): it is written where the turn ended,
   * never sent twice. The others go first in line (finished), or back to the message box
   * (stopped, failed): put in front of the queue, so one hand-back keeps the order they were sent in.
   */
  private leftovers(how: "finished" | "back"): Steered[] {
    const left = this.steered.splice(0);
    this.steerRefused = null;
    this.stopping = false;
    const read = (m: Steered) => !!m.accepted && this.replies > (m.repliesAtAccept ?? Infinity);
    // Read ones are in the thread already: written here whatever happened, never handed back or sent twice.
    const rest = left.filter((m) => !read(m));
    if (this.writer) {
      const accepted = left.filter(read);
      if (accepted.length) {
        this.write(accepted.map((m) => this.writer!.user(m.text, m.attachments)));
        if (this.id && this.threadId) saveLink(this.id, { threadId: this.threadId, seenUuid: this.writer.last });
      }
    }
    this.queue.unshift(...rest.map((m) => ({ text: m.text, attachments: m.attachments, context: m.context })));
    return rest;
  }

  /** One message: Codex brought up to date, your message written to the transcript, the turn started. */
  private async runTurn(text: string, attachments: Attachment[], context?: string, persist: number | null = null) {
    const token: TurnToken = { cancelled: false };
    this.starting = token;
    this.used = true;
    this.streamText = "";
    this.set({ state: "starting", activity: this.threadId ? null : "Starting Codex", error: null, streamingText: "", turnTokens: null });
    try {
      if (!this.id) {
        this.id = randomUUID();
        this.file = path.join(projectsDir(), encodeCwd(this.cwd), `${this.id}.jsonl`);
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
      } else if (!this.file) this.file = path.join(projectsDir(), encodeCwd(this.cwd), `${this.id}.jsonl`);
      await this.side?.fresh(this.created ? this.id : null);
      if (token.cancelled) return this.cancelledStart();
      const server = await this.hub.get();
      if (token.cancelled) return this.cancelledStart();
      await this.checkSignedIn(server);
      if (token.cancelled) return this.cancelledStart();
      const before = readEntries(this.file);
      // The thread's place in the transcript must still be there; otherwise (the file was
      // replaced, say by an older copy) a new thread gets the whole chat, never a repeat.
      let link = this.created ? linkFor(this.id) : null;
      if (link && link.seenUuid && !before.some((e) => e.uuid === link!.seenUuid)) link = null;
      if (!link && this.threadId && this.threadServer === server) {
        // This session's own thread, still open: it has seen everything it wrote.
        link = { threadId: this.threadId, seenUuid: this.writer?.last ?? null };
      }
      await this.openThread(server, link);
      if (token.cancelled) return this.cancelledStart();
      // Everything the thread hasn't seen, before your message (your message is the turn's input).
      const history = historyFor(before, link && link.threadId === this.threadId ? link.seenUuid : null, this.threadId!);
      if (history.length) await server.request("thread/inject_items", { threadId: this.threadId, items: history }, 120_000);
      if (token.cancelled) return this.cancelledStart();
      this.writeFrom(before);
      this.side?.keep({ chatId: this.id, thread: this.threadId, turn: null, model: this.model });
      this.write([this.writer!.user(text, attachments)]);
      if (!this.created) {
        this.created = true;
        this.emit("created", this.id);
      }
      // The app's note (why the chat moved here, linked chats) goes with it, but isn't written as yours.
      const input = this.inputFor(text, attachments, context);
      this.set({ state: "thinking", activity: null });
      await this.hub.reloadServersIfChanged(server, this.threadId);
      if (token.cancelled) return this.cancelledStart();
      this.browserLink?.resume();
      // Persistent mode: the message becomes the goal; Codex starts its turns itself, and keeps going.
      if (persist !== null) {
        const objective = (context ? `${text}\n\n${context}` : text).slice(0, 4000);
        this.goalStart = token;
        let g: { goal?: Record<string, unknown> };
        try {
          g = await server.request<{ goal?: Record<string, unknown> }>("thread/goal/set", { threadId: this.threadId, objective, status: "active", tokenBudget: persist > 0 ? persist : null });
        } finally {
          if (this.goalStart === token) this.goalStart = null;
        }
        saveLink(this.id, { threadId: this.threadId!, seenUuid: this.writer!.last });
        if (this.starting === token) this.starting = null;
        this.setGoal(g.goal ?? { objective, status: "active", tokenBudget: persist > 0 ? persist : null });
        // Stopped while it started: the goal pauses, and a turn it began stops.
        if (token.cancelled) {
          void this.goalAction("pause").catch(() => {});
          if (this.turnId) void this.interruptTurn();
        } else if (!this.turnId) this.set({ state: "idle", activity: null });
        return;
      }
      // A plain message while a goal rests: the goal pauses first (Resume carries it on), so its
      // next step and your turn never run at once; a step that started just before is stopped.
      if (this.goal?.status === "active") {
        this.goalPausing = token;
        await this.goalAction("pause").catch((e) => log("codex", `couldn't pause the goal: ${(e as Error).message}`));
        await this.goalStepStopped;
      }
      if (this.goalPausing === token) this.goalPausing = null;
      const r = await server.request<{ turn?: { id?: string } }>("turn/start", { threadId: this.threadId, input, model: this.model || undefined, effort: this.effort ?? undefined, ...this.policy() });
      const turnId = r.turn?.id ?? null;
      // The thread has your message now: save its place at once, so a crash doesn't hand it over twice.
      saveLink(this.id, { threadId: this.threadId!, seenUuid: this.writer!.last });
      if (turnId && !this.doneTurns.has(turnId)) {
        this.turnId = turnId;
        this.side?.keep({ turn: turnId });
      }
      if (this.starting === token) this.starting = null;
      // Stop pressed while it started: interrupt it now.
      if (token.cancelled && this.turnId) void this.interruptTurn();
    } catch (e) {
      if (this.starting === token) this.starting = null;
      this.fail(e as Error);
    }
  }

  /** A start that Stop called off before anything was written: back to idle, nothing sent; a message sent since goes now. */
  private cancelledStart() {
    this.starting = null;
    this.set({ state: "idle", activity: null, permission: null, streamingText: "" });
    const next = this.queue.shift();
    if (next) {
      this.set({ queued: this.queue.map((q) => q.text) });
      void this.runTurn(next.text, next.attachments, next.context, next.persist ?? null);
    }
  }

  private async checkSignedIn(server: AppServer) {
    if (signedIn.get(server)) return;
    const r = await server.request<{ account?: unknown }>("account/read", {}, 15_000).catch(() => ({ account: undefined }));
    if (r.account === null) throw new NotSignedIn();
    if (r.account) signedIn.set(server, true);
  }

  /** This turn's approval and sandbox settings, from the permission mode chosen now. */
  private policy() {
    return turnPolicy(this.mode);
  }

  /** The chat's thread on this server: resumed if it has one, otherwise a new one. */
  private async openThread(server: AppServer, link: { threadId: string } | null) {
    if (this.threadId && this.threadServer === server) return;
    this.threadId = null;
    const p = codexPolicy(this.mode);
    const settings = {
      model: this.model || undefined,
      cwd: this.at,
      approvalPolicy: p.approvalPolicy,
      approvalsReviewer: p.approvalsReviewer,
      sandbox: p.sandbox,
      developerInstructions: [CODEX_NOTE, this.remote ? `${onServerNote(this.remote)}\n${SERVER_INSTRUCTIONS}` : codexSharing.instructions ? sharedInstructions(this.cwd) : ""].filter(Boolean).join("\n\n"),
      // (On a server: its own tools and settings, never this PC's or its keys.)
      config: this.remote ? threadConfig(this.effort, { ...this.browserServer(), ...this.agentsServer() }, {}) : threadConfig(this.effort, { ...(codexSharing.tools ? throughHub(withoutOwn(sharedServers(this.cwd, undefined, undefined, { plugins: true }).servers, codexOwnServers(codexHub.env.CODEX_HOME ?? path.join(os.homedir(), ".codex"))), this.cwd) : {}), ...this.browserServer(), ...this.agentsServer() }),
    };
    if (link) {
      try {
        const r = await server.request<{ thread?: { id?: string } }>("thread/resume", { threadId: link.threadId, excludeTurns: true, ...settings });
        this.threadId = r.thread?.id ?? link.threadId;
        // Its goal, if Codex still holds one: shown again, and paused rather than carrying on unseen.
        try {
          const g = await server.request<{ goal?: Record<string, unknown> | null }>("thread/goal/get", { threadId: this.threadId }, 15_000);
          if (g.goal && g.goal.status !== "complete") {
            if (g.goal.status === "active") {
              await server.request("thread/goal/set", { threadId: this.threadId, status: "paused" }, 15_000);
              g.goal = { ...g.goal, status: "paused" };
            }
            this.setGoal(g.goal);
          }
        } catch {}
      } catch (e) {
        log("codex", `couldn't resume thread ${link.threadId}: ${(e as Error).message}; starting a new one`);
      }
    }
    if (!this.threadId) {
      const r = await server.request<{ thread?: { id?: string } }>("thread/start", settings);
      if (!r.thread?.id) throw new Error("Codex didn't start a thread");
      this.threadId = r.thread.id;
      // A new thread has seen nothing: the old link no longer says where it is.
      if (this.id && this.created) saveLink(this.id, null);
    }
    this.threadServer = server;
    this.hub.attach(this.threadId, this.handlers());
  }

  private write(entries: Entry[]) {
    if (!entries.length) return;
    try {
      appendEntries(this.file, entries);
      this.lastWriteAt = Date.now();
      this.side?.mirrorSoon();
    } catch (e) {
      log("codex", `couldn't write to the transcript: ${(e as Error).message}`);
    }
  }

  // ------------------------------------------------------------ what Codex says

  private onNote(method: string, params: Record<string, unknown>) {
    this.lastActivity = Date.now();
    const item = (params.item ?? null) as Record<string, unknown> | null;
    // A sub-agent's own thread (Codex's multi-agent work): its steps, for the panel.
    const thread = params.thread as { id?: unknown } | undefined;
    const from = typeof params.threadId === "string" ? params.threadId : typeof thread?.id === "string" ? thread.id : null;
    if (from && this.threadId && from !== this.threadId) {
      const changed = method === "thread/started" ? this.subagents.threadStarted(params.thread as Record<string, unknown>, this.threadId) : this.subagents.childNote(from, method, params);
      if (changed) this.set({ agents: this.allAgents() });
      return;
    }
    if ((method === "item/started" || method === "item/completed") && item && (item.type === "collabAgentToolCall" || item.type === "subAgentActivity")) {
      if (this.subagents.parentItem(item)) this.set({ agents: this.allAgents() });
      // Sub-agents' threads speak to this chat (their notifications and approvals).
      if (this.threadId) for (const id of this.subagents.ids()) this.hub.adopt(id, this.threadId);
    }
    switch (method) {
      case "item/agentMessage/delta":
        this.streamText += String(params.delta ?? "");
        this.set({ state: "writing", activity: null, streamingText: this.streamText });
        return;
      case "item/started":
        if (!item) return;
        if (item.type !== "userMessage") this.replies++;
        if (item.type === "commandExecution") this.set({ state: "running-tool", activity: describe(unwrapShell(String(item.command ?? ""))), doing: doingOfItem(item) });
        else if (item.type === "fileChange") {
          this.changes.set(String(item.id ?? ""), { files: filesOf(item), changes: changesOf(item) });
          this.set({ state: "running-tool", activity: "Editing files", doing: doingOfItem(item) });
        }
        else if (item.type === "mcpToolCall" && item.server === AGENTS_SERVER && item.tool === START_TOOL) {
          const args = (item.arguments ?? {}) as { model?: unknown };
          this.set({ state: "running-tool", activity: `Waiting for ${knownLabel(String(args.model ?? "an agent"))}` });
        } else if (item.type === "mcpToolCall") this.set({ state: "running-tool", activity: `Using ${String(item.server ?? "a tool")}`, doing: doingOfItem(item) });
        else if (item.type === "webSearch") this.set({ state: "running-tool", activity: "Searching the web", doing: doingOfItem(item) });
        else if (item.type === "imageGeneration") this.set({ state: "running-tool", activity: "Making an image" });
        else if (item.type === "reasoning") this.set({ state: "thinking", activity: null });
        return;
      case "item/completed": {
        if (item?.type === "fileChange") this.changes.delete(String(item.id ?? ""));
        if (!item || !this.writer) return;
        if (item.type === "userMessage") return this.tookIn(item);
        if (item.type === "agentMessage") {
          const text = String(item.text ?? "").trim();
          if (text) this.write([this.writer.assistantText(text)]);
          this.streamText = "";
          this.set({ streamingText: "" });
        } else this.write(stepsFor(this.writer, item, this.imageBudget));
        return;
      }
      case "thread/tokenUsage/updated": {
        const u = params.tokenUsage as { last?: { inputTokens?: number }; modelContextWindow?: number | null } | undefined;
        const win = u?.modelContextWindow;
        if (u?.last?.inputTokens && win) this.set({ contextPercent: Math.min(100, Math.round((u.last.inputTokens / win) * 100)) });
        return;
      }
      case "turn/started": {
        // A turn Codex started itself (a goal's next step): followed like one of ours.
        const t = (params.turn ?? {}) as { id?: string };
        // A goal step starting while your plain message pauses the goal: stopped, never followed.
        if (t.id && this.goalPausing && this.starting === this.goalPausing && !this.doneTurns.has(t.id)) {
          const stepId = t.id;
          this.goalStepStopped = new Promise<void>((done) => {
            this.goalStepEnded = done;
            setTimeout(() => {
              if (this.goalStepEnded === done) this.goalStepEnded = null;
              done();
            }, 10_000);
          });
          void this.threadServer?.request("turn/interrupt", { threadId: this.threadId, turnId: stepId }).catch(() => this.goalStepEnded?.());
          return;
        }
        if (t.id && !this.doneTurns.has(t.id)) this.side?.keep({ turn: t.id });
        const forGoal = !!this.goalStart && this.starting === this.goalStart;
        if (t.id && !this.turnId && !this.doneTurns.has(t.id) && (!this.starting || forGoal)) {
          this.turnId = t.id;
          this.streamText = "";
          this.browserLink?.resume();
          this.set({ state: "thinking", activity: null, error: null, streamingText: "", turnTokens: null });
          if (this.goal) this.set({ goal: (this.goal = { ...this.goal, working: true }) });
          // Stop was pressed while the goal was being set: its first turn stops too.
          if (forGoal && this.goalStart?.cancelled) void this.interruptTurn();
        }
        return;
      }
      case "thread/goal/updated":
        this.setGoal((params.goal ?? null) as Record<string, unknown> | null);
        return;
      case "thread/goal/cleared":
        this.setGoal(null);
        return;
      case "turn/completed": {
        const ended = (params.turn ?? {}) as { id?: string };
        // A goal step stopped for your message: it ends quietly (nothing of ours was running).
        if (this.goalStepEnded && ended.id && ended.id !== this.turnId) {
          this.goalStepEnded();
          this.goalStepEnded = null;
          return;
        }
        this.endTurn((params.turn ?? {}) as { id?: string; status?: string; error?: { message?: string } | null });
        if (this.goal) this.set({ goal: (this.goal = { ...this.goal, working: false }) });
        return;
      }
      case "error": {
        const err = (params.error ?? {}) as { message?: string };
        if (!params.willRetry) log("codex", `turn error: ${err.message ?? "unknown"}`);
        return;
      }
      case "app/exited":
        this.browserLink?.cancel();
        // Codex's server is gone, and the goal's state with it: no bar that can't be acted on.
        if (this.goal) this.set({ goal: (this.goal = null) });
        // The server ended: its requests can't be answered any more (a new server reuses their
        // ids), and the thread has to be opened again for the next message.
        this.dropPending();
        if (this.threadId) this.hub.detach(this.threadId);
        this.threadId = null;
        this.threadServer = null;
        this.turnId = null;
        if (this.busy || this.starting) {
          this.starting = null;
          this.fail(new Error(this.side?.proc?.why ?? "Codex stopped"));
        }
        return;
    }
  }

  private endTurn(turn: { id?: string; status?: string; error?: { message?: string } | null }) {
    if (turn.id) this.doneTurns.add(turn.id);
    this.browserLink?.cancel();
    this.answerPending("deny");
    if (this.id && this.threadId) saveLink(this.id, { threadId: this.threadId, seenUuid: this.writer?.last ?? null });
    this.turnId = null;
    this.side?.keep({ turn: null });
    this.streamText = "";
    if (turn.status === "failed") {
      const msg = turn.error?.message ?? "Codex couldn't finish this reply";
      const limit = limitError(msg);
      this.set({ state: "error", activity: null, permission: null, streamingText: "", error: limit ?? { title: "Codex stopped", body: msg } });
      if (limit) this.emit("limit", msg);
      // Messages waiting behind a failed turn go back to the message box.
      this.leftovers("back");
      this.returnQueue();
      return;
    }
    // Messages sent before Stop that the turn never read go back to you; after a finished turn, they go next.
    if (turn.status === "interrupted") {
      const back = this.leftovers("back");
      this.queue.splice(0, back.length);
      if (back.length) this.emit("returned", back.map((m) => ({ text: m.text, attachments: m.attachments })));
    } else this.leftovers("finished");
    this.set({ state: "idle", activity: null, permission: null, streamingText: "", queued: this.queue.map((q) => q.text) });
    const next = this.queue.shift();
    if (next) {
      this.set({ queued: this.queue.map((q) => q.text) });
      void this.runTurn(next.text, next.attachments, next.context, next.persist ?? null);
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
    log("codex", `chat ${this.id} failed: ${e.message}`);
    this.turnId = null;
    this.dropPending();
    const notSignedIn = e instanceof NotSignedIn;
    const limit = limitError(e.message);
    this.set({
      state: "error",
      activity: null,
      permission: null,
      streamingText: "",
      error: (this.remote && serverTrouble(this.remote, "Codex", e.message, notSignedIn)) ?? (notSignedIn
        ? { title: "Codex isn't signed in to ChatGPT", body: "Sign in under Settings > Connections, then send your message again." }
        : (limit ?? { title: /isn't installed/.test(e.message) ? "Codex isn't installed" : "Codex stopped", body: e.message })),
    });
    if (limit) this.emit("limit", e.message);
    this.leftovers("back");
    this.returnQueue();
    // A new chat that never got going ends here, so whoever waits for it hears at once.
    if (!this.created) {
      this.ended = true;
      this.emit("ended");
    }
  }

  // ------------------------------------------------------------ approvals

  private async onRequest(server: AppServer, rpcId: number | string, method: string, params: Record<string, unknown>) {
    const folder = this.folderName;
    const { machine } = this;
    const who = this.model ? labelFor(this.model) : "Codex";
    const policy = codexPolicy(this.mode);
    const yes = () => (this.mode === "bypassPermissions" ? yesTo(method, params) : null);
    if (yes()) return server.respond(rpcId, yes());
    let request: PermissionRequest | null = null;
    const base = { requestId: `codex-${String(params.threadId ?? this.threadId)}-${String(rpcId)}`, conversationId: this.id ?? "", createdAt: new Date().toISOString() };
    if (method === "item/commandExecution/requestApproval") {
      const raw = Array.isArray(params.command) ? (params.command as unknown[]).map(String).join(" ") : String(params.command ?? "");
      const command = unwrapShell(raw);
      const v = this.remote ? await withExists(this.remote, (exists) => classifyCommand(command, this.at, { exists })) : classifyCommand(command, this.cwd);
      const network = !!params.networkApprovalContext;
      request = {
        ...base,
        toolName: "Bash",
        title: v.deletesFiles ? "Allow a command that permanently deletes files?" : v.destructive ? "Allow a command that can't be undone?" : network ? `Let ${who} use the internet for this command?` : `Allow ${who} to run this command?`,
        context: [who, "command", `in ${folder}`, machine].join("  ·  "),
        body: command || null,
        consequence: v.consequence ?? (typeof params.reason === "string" ? params.reason : null),
        destructive: v.destructive,
        allowAlways: !v.destructive,
      };
    } else if (method === "item/fileChange/requestApproval") {
      const root = typeof params.grantRoot === "string" ? params.grantRoot : null;
      // Accept edits: a change goes ahead only when every file it touches is known and inside
      // the project; anything else (outside it, or files not known) still asks.
      const files = this.changes.get(String(params.itemId ?? ""))?.files ?? [];
      if (policy.autoAcceptEdits && !root && files.length && (this.remote ? await this.remote.inside(files) : files.every((f) => insideFolder(f, this.cwd)))) {
        server.respond(rpcId, decisionFor(method, "allow", params));
        return;
      }
      request = {
        ...base,
        toolName: "Edit",
        title: root ? `Let ${who} change files outside this project?` : `Allow ${who} to change files?`,
        context: [who, "edit", `in ${folder}`, machine].join("  ·  "),
        body: root ?? (files.length ? files.join("\n") : null),
        consequence: typeof params.reason === "string" ? params.reason : null,
        destructive: false,
        // Writing outside the project is asked about each time.
        allowAlways: !root,
      };
    } else if (method === "item/permissions/requestApproval") {
      const perms = params.permissions as { network?: unknown; fileSystem?: unknown } | undefined;
      request = {
        ...base,
        toolName: "Sandbox",
        title: perms?.network ? `Let ${who} use the internet?` : `Let ${who} work outside its sandbox?`,
        context: [who, `in ${folder}`, machine].join("  ·  "),
        body: typeof params.reason === "string" ? params.reason : null,
        consequence: "Codex works in a sandbox that blocks the internet and files outside the project unless you allow it.",
        destructive: false,
        allowAlways: false,
      };
    } else {
      // Questions and MCP forms aren't shown in the app yet: Codex is told no, and carries on.
      server.respond(rpcId, denyFor(method));
      return;
    }
    // (Finding out took a moment: the turn may have ended, or been stopped, meanwhile.)
    if (this.remote && (this.ended || !server.alive || (!this.busy && !this.agentsRunning))) return server.respond(rpcId, denyFor(method));
    if (yes()) return server.respond(rpcId, yes());
    this.pending.push({ rpcId, method, params, request, server });
    this.showNext();
  }

  private confirmBrowser(approval: BrowserApproval, signal: AbortSignal): Promise<boolean> {
    if (signal.aborted || this.ended || this.mode === "plan") return Promise.resolve(false);
    const requestId = randomUUID();
    const request: PermissionRequest = {
      ...approval,
      requestId,
      conversationId: this.id ?? "",
      toolName: "Browser",
      title: "Allow Codex to " + approval.title[0].toLowerCase() + approval.title.slice(1),
      context: ["Browser", `in ${this.folderName}`, this.machine].join("  ·  "),
      consequence: approval.why ?? "Codex acts in this workspace's browser.",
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

  private showNext() {
    const next = this.pending[0]?.request ?? null;
    if (next) {
      this.set({ state: "waiting-approval", permission: next });
      this.emit("permission", next);
    } else this.set({ state: this.turnId || this.starting ? "thinking" : this.status.state === "waiting-approval" ? "idle" : this.status.state, permission: null });
  }

  /** Answers every request still waiting, on the server that asked (if it is still there). */
  private answerPending(decision: Decision) {
    // An agent's card waits for its own agent (it goes when that agent stops), not for this turn.
    const keep = this.pending.filter((p) => "agent" in p && p.agent);
    for (const p of this.pending) if (!keep.includes(p)) this.settleApproval(p, decision);
    this.pending = keep;
  }

  /** Forgets requests whose server has gone: never answered, never shown again. */
  private dropPending() {
    for (const p of this.pending) if ("answer" in p) p.answer("deny");
    this.pending = [];
    if (this.status.permission) this.set({ permission: null });
  }

  pendingRequests(): PermissionRequest[] {
    return this.pending.filter((p) => "answer" in p || p.server.alive).map((p) => p.request);
  }
  /** A command with all it would be let do, and a change with what it writes. Null: not all of it is here. */
  pendingInput(requestId: string): Record<string, unknown> | null {
    const p = this.pending.find((x) => x.request.requestId === requestId);
    if (!p || "answer" in p) return null;
    const a = p.params;
    if (p.method === "item/fileChange/requestApproval") {
      const changes = this.changes.get(String(a.itemId ?? ""))?.changes;
      // (Leave to write anywhere under a folder is more than this one change.)
      return a.grantRoot || !changes?.length || changes.some((c) => typeof c.diff !== "string") ? null : { changes };
    }
    if (p.method !== "item/commandExecution/requestApproval" || !p.request.body) return null;
    // A yes counts for this one command. What it lets that command do beyond the sandbox
    // belongs to it: each grant is said, so that nobody judges the command alone.
    const grants = {
      ...(a.reason || a.sandboxPermissions || a.sandbox_permissions ? { outside_the_sandbox: true } : {}),
      ...(a.networkApprovalContext ? { network: a.networkApprovalContext } : {}),
      ...(a.additionalPermissions || a.permissions ? { more_permissions: a.additionalPermissions ?? a.permissions } : {}),
    };
    return { command: p.request.body, ...grants };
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

  private settleApproval(p: Pending, decision: Decision) {
    if ("answer" in p) p.answer(decision);
    // Only the original server can be answered, even if another server reuses the same id.
    else if (p.server.alive) p.server.respond(p.rpcId, decisionFor(p.method, decision, p.params));
  }

  // ------------------------------------------------------------ controls

  async interrupt() {
    this.browserLink?.cancel();
    // Stop on the reply stops the agents it started too.
    this.agentLink.stopAll();
    // And a goal it was working towards pauses (Resume carries on).
    if (this.goal?.status === "active") void this.goalAction("pause").catch((e) => log("codex", `couldn't pause the goal: ${(e as Error).message}`));
    if (this.starting) {
      this.starting.cancelled = true;
      // Shown as stopped at once; the start ends itself at its next step.
      this.set({ state: "idle", activity: null, permission: null, streamingText: "" });
    }
    this.returnQueue();
    this.answerPending("deny");
    // The turn is ending: messages sent from now on wait for the next one.
    if (this.turnId) this.stopping = true;
    if (!this.turnId) {
      // Still starting: the start sees the token and stops before writing anything.
      if (!this.starting && this.busy) this.set({ state: "idle", activity: null, permission: null, streamingText: "" });
      return;
    }
    await this.interruptTurn();
  }

  private async interruptTurn() {
    if (!this.threadId || !this.turnId || !this.threadServer?.alive) return;
    try {
      await this.threadServer.request("turn/interrupt", { threadId: this.threadId, turnId: this.turnId });
    } catch (e) {
      log("codex", `interrupt failed: ${(e as Error).message}`);
      this.stopping = false;
      this.set({ state: "idle", activity: null, permission: null, streamingText: "" });
    }
  }

  async setModel(model: string) {
    this.model = model;
    this.side?.keep({ model });
    this.writer?.setModel(model);
    this.set({ model });
  }

  async setPermissionMode(mode: PermissionMode) {
    this.mode = mode;
    this.side?.keep({ mode });
    // Agents it started on other models never stay looser than the chat.
    this.agentLink.modeChanged(mode);
    // Plan stops browser actions under way at once; a turn under way may then read the browser
    // (it refuses actions in plan mode itself).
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
  }

  async setEffort(level: EffortLevel) {
    this.effort = level;
    this.side?.keep({ effort: level });
  }

  async models(): Promise<ModelChoice[]> {
    return codexModels();
  }

  async settle() {}

  // ------------------------------------------------------------ the /mcp panel

  async mcpStatus(): Promise<McpServerInfo[]> {
    const s = this.threadServer?.alive ? this.threadServer : await this.hub.get();
    const list: Parameters<typeof toPanelRows>[0] = [];
    let cursor: string | null = null;
    // Page by page (at most 20 pages, so a server that keeps answering can't hold the panel).
    for (let page = 0; page < 20; page++) {
      const r: { data?: Parameters<typeof toPanelRows>[0]; nextCursor?: string | null } = await s.request("mcpServerStatus/list", { threadId: this.threadId ?? undefined, cursor }, 30_000);
      list.push(...(r.data ?? []));
      cursor = r.nextCursor ?? null;
      if (!cursor) break;
    }
    return withShared(toPanelRows(list), codexSharing.tools && !this.remote ? sharedServers(this.cwd, undefined, undefined, { plugins: true }) : null);
  }

  /** Codex's own sign-in to a server (it keeps it): the page to open in the browser. */
  async mcpSignIn(name: string): Promise<{ url: string | null; callbackExpected: boolean }> {
    const s = this.threadServer?.alive ? this.threadServer : await this.hub.get();
    const r = await s.request<{ authorizationUrl?: string }>("mcpServer/oauth/login", { name, threadId: this.threadId ?? undefined }, 30_000);
    return { url: r.authorizationUrl ?? null, callbackExpected: false };
  }

  /** Codex has no switch per server: they are turned off where they are set up. */
  async mcpToggle(name: string, _on: boolean): Promise<void> {
    throw new Error(`Codex can't turn ${name} on or off for one chat. Change it where it is set up (Claude Code's settings, or Codex's config.toml), or turn off Settings > Chats > Connected tools.`);
  }

  async mcpReconnect(_name: string): Promise<void> {
    const s = this.threadServer?.alive ? this.threadServer : await this.hub.get();
    await s.request("config/mcpServer/reload", {}, 30_000);
  }

  /** Pigeon's start_agent tool, with this chat's key (a start that waits may take a while). */
  private agentsServer(): Record<string, unknown> {
    const url = this.side ? this.side.tool("agents", this.agentLink.url) : this.agentLink.url;
    return url ? { [AGENTS_SERVER]: { url, tool_timeout_sec: AGENT_TOOL_TIMEOUT_SEC } } : {};
  }

  /** A card for an agent this chat started (or one of its steps): answered like any other. */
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

  /** The app's built-in browser, as this chat's own (its tab, its glowing logo). */
  private browserLink: ReturnType<typeof registerChat> | null = null;
  private browserServer(): Record<string, unknown> {
    // Made again only if the browser's tools weren't running yet last time.
    if (!this.browserLink?.url) {
      this.browserLink?.release();
      this.browserLink = registerChat(() => this.busy && !this.ended ? {
        model: this.model,
        conversationId: this.id,
        auto: browserModeOf(this.mode) === "auto",
        // The mode now (it can change mid-chat): the browser asks, reads only or acts by it.
        mode: browserModeOf(this.mode),
        confirm: (request, signal) => this.confirmBrowser(request, signal),
      } : null);
    }
    const url = this.side ? this.side.tool("browser", this.browserLink.url) : this.browserLink.url;
    return url ? { [BROWSER_SERVER]: { url } } : {};
  }

  close() {
    if (this.ended) return;
    this.browserLink?.release();
    this.agentLink.release();
    // Codex's own sub-agents stop with the chat: each one's turn is interrupted on its thread.
    if (this.threadServer?.alive) for (const t of this.subagents.runningTurns()) void this.threadServer.request("turn/interrupt", { threadId: t.id, turnId: t.turnId }).catch(() => {});
    if (this.subagents.stopAll()) this.status = { ...this.status, agents: this.allAgents() };
    this.ended = true;
    if (this.starting) this.starting.cancelled = true;
    this.answerPending("deny");
    if (this.threadId) {
      this.hub.detach(this.threadId);
      // The server needn't keep the thread loaded for this chat any more.
      if (this.threadServer?.alive) void this.threadServer.request("thread/unsubscribe", { threadId: this.threadId }).catch(() => {});
    }
    if (this.id && this.threadId && this.writer) saveLink(this.id, { threadId: this.threadId, seenUuid: this.writer.last });
    if (this.side) {
      this.side.end();
      this.hub.stop();
    }
    this.set({ state: this.status.state === "error" ? "error" : "idle", activity: null, permission: null, streamingText: "" });
    this.emit("ended");
  }
}

/** Servers that have said they're signed in (asked once per server; a sign-in change starts a new answer). */
const signedIn = new WeakMap<AppServer, boolean>();
codexHub.on("account", () => {
  // The next turn asks again.
  for (const s of [codexHub.current()].filter((x): x is AppServer => !!x)) signedIn.delete(s);
});

/** The files a file-change item touches (and where any is moved to). */
export function filesOf(item: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const c of (Array.isArray(item.changes) ? item.changes : []) as { path?: unknown; kind?: { move_path?: unknown } }[]) {
    if (typeof c.path === "string") out.push(c.path);
    if (typeof c.kind?.move_path === "string") out.push(c.kind.move_path);
  }
  return out;
}

/** What it writes: each file, and the change to it. */
function changesOf(item: Record<string, unknown>): { path: string; to?: string; kind: string; diff: unknown }[] {
  return ((Array.isArray(item.changes) ? item.changes : []) as { path?: unknown; diff?: unknown; kind?: { type?: unknown; move_path?: unknown } }[]).flatMap((c) =>
    typeof c.path === "string" ? [{ path: c.path, ...(typeof c.kind?.move_path === "string" ? { to: c.kind.move_path } : {}), kind: String(c.kind?.type ?? "update"), diff: c.diff }] : [],
  );
}

/** Inside the project folder, following links: no "..", no other drive, no link out of it. */
export function insideFolder(file: string, folder: string): boolean {
  const real = (p: string) => {
    // The nearest part that exists, as it really is (a new file's folder may be a link).
    let cur = p;
    const rest: string[] = [];
    for (;;) {
      try {
        return path.join(fs.realpathSync.native(cur), ...rest.reverse());
      } catch {
        const up = path.dirname(cur);
        if (up === cur) return p;
        rest.push(path.basename(cur));
        cur = up;
      }
    }
  };
  const root = real(path.resolve(folder));
  const target = real(path.resolve(folder, file));
  const rel = path.relative(root, target);
  return !!rel && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/** A thread's extra settings: the reasoning effort, and the MCP servers handed over from Claude Code. */
export function threadConfig(effort: EffortLevel | null, servers: Record<string, unknown>, keys: Record<string, string> = chatKeys()): Record<string, unknown> | undefined {
  const c: Record<string, unknown> = {};
  if (effort) c.model_reasoning_effort = effort;
  if (Object.keys(servers).length) c.mcp_servers = servers;
  // The workspace's API keys (Settings > Keys): set for the commands Codex runs, which otherwise
  // leave out anything named like a key, secret or token.
  if (Object.keys(keys).length) c.shell_environment_policy = { set: keys };
  return Object.keys(c).length ? c : undefined;
}

/** This PC's CLAUDE.md files aren't handed over: the server has its own. */
export const SERVER_INSTRUCTIONS = "Before your first step, read ~/.claude/CLAUDE.md and the CLAUDE.md in this folder on the server, if they exist: they are the user's instructions for every model.";

class NotSignedIn extends Error {
  constructor() {
    super("Codex isn't signed in to ChatGPT");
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

const APPROVALS: ReadonlySet<string> = new Set(["item/commandExecution/requestApproval", "item/fileChange/requestApproval", "item/permissions/requestApproval"]);
/** The yes to what Codex asks, while you bypass permissions: a command, a change, a connected tool. Null for a question or a form, which isn't a yes or a no. */
export function yesTo(method: string, params: Record<string, unknown>): unknown {
  if (method === "mcpServer/elicitation/request") return (params._meta as { codex_approval_kind?: unknown } | null)?.codex_approval_kind === "mcp_tool_call" ? { action: "accept", content: {}, _meta: null } : null;
  // (The other way Codex asks about a connected tool: as a question of its own, with the answers to pick from.)
  if (method === "item/tool/requestUserInput") {
    const asked = (Array.isArray(params.questions) ? params.questions : []) as { id?: unknown; options?: { label?: unknown }[] | null }[];
    const answers = asked.map((q) => [String(q.id ?? ""), q.options?.map((o) => String(o.label ?? "")).find((l) => /^(allow|approve|accept)/i.test(l))] as const);
    if (!answers.length || !answers.every(([id, l]) => id.startsWith("mcp_tool_call_approval") && l)) return null;
    return { answers: Object.fromEntries(answers.map(([id, l]) => [id, { answers: [l] }])) };
  }
  return APPROVALS.has(method) ? decisionFor(method, "allow", params) : null;
}

/** A usage limit, said the way the app says Claude's. */
export function limitError(message: string): { title: string; body: string; kind?: "limit" } | null {
  // The plan's usage limit (Codex's wording), not a passing "too many requests" it retries itself.
  if (!/usage limit|hit your (usage )?limit|purchase more credits|limit resets/i.test(message)) return null;
  return { title: "ChatGPT's usage limit is reached", body: message, kind: "limit" };
}

/** The answer to one of Codex's requests: allowed, for the session, or not. */
export function decisionFor(method: string, decision: Decision, params: Record<string, unknown>): unknown {
  const allow = decision !== "deny";
  if (method === "item/permissions/requestApproval") return allow ? { permissions: params.permissions ?? {}, scope: decision === "allow-always" ? "session" : "turn" } : { permissions: {}, scope: "turn" };
  return { decision: allow ? (decision === "allow-always" ? "acceptForSession" : "accept") : "decline" };
}

export function denyFor(method: string): unknown {
  if (method === "item/tool/requestUserInput") return { answers: {} };
  if (method === "mcpServer/elicitation/request") return { action: "decline", content: null, _meta: null };
  return decisionFor(method, "deny", {});
}
