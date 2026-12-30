// Agents a chat starts on another model (Pigeon's start_agent tool). Each chat session registers
// as a host and gets a key for the tool server (server.ts); a call with that key starts an agent
// that runs headless in the chat's folder, on Claude Code (Claude's models) or Codex (OpenAI's),
// in the chat's permission mode. Its steps go to the chat's Agents panel.
//
// Rules kept here, whichever engine runs the agent:
// - Settings > Chats can turn it off, or each company's models off.
// - In Ask first, the first start of a model in a chat asks (Deny / Always allow in this chat /
//   Allow once). The agent's own steps then ask as the chat's would, on the chat's card.
// - At most MAX_RUNNING agents run at once in a chat (agents they start included), and nesting
//   stops at MAX_DEPTH: an agent started this way may start one more level, no more.
// - Stopping the chat's reply, or the chat ending, stops every agent it started.
// - An agent whose plan reaches its usage limit carries on with another company's model of the
//   same ability (Settings > Accounts > Usage limits, the switch chats follow): each company once
//   per agent, only ones Settings lets agents start and that are signed in. It stays the same
//   agent (id, steps, files, mode), and the new model is told what was done before it.

import { randomBytes } from "node:crypto";
import type { AgentDetail, AgentRun, AgentStep, ModelChoice, PermissionRequest } from "../../shared/types";
import type { Decision, PermissionMode } from "../validate";
import { formatResult, shortName, withArticle, took, RESULT_TOOL } from "../../shared/agent-call";
import { PC } from "../words";
import { companyOfId, matchingModel } from "../../shared/models";
import { PLAN_NAME } from "../chat/limit-switch";
import { remoteFor } from "../servers";

/** What an agent is told about where it runs (after its engine's own instructions). */
export const AGENT_NOTE = [
  "You are an agent started by another model (the caller) in the Pigeon app, to do one task in this folder.",
  "Only the caller reads what you write: work on your own without asking questions, and end with a short answer for the caller (what you did or found, and the files you changed).",
].join("\n");

export const MAX_RUNNING = 4;
export const MAX_DEPTH = 2;
const MAX_PROMPT = 100_000;
const MAX_STEPS = 500;
const KEEP_ENDED = 20;

export type Company = "Anthropic" | "OpenAI" | "Google";
export interface AgentModel {
  value: string;
  label: string;
  company: Company;
}

/** A card for the chat to show: what the agent wants to do. */
export type AgentApproval = Omit<PermissionRequest, "requestId" | "conversationId" | "createdAt">;

/** What a chat session offers the agents it starts. */
export interface AgentHost {
  conversationId: string | null;
  cwd: string;
  machine: string;
  /** Who asks to start one: "Claude", "GPT-6 Sol". */
  callerName: string;
  /** Whose model it is. */
  by?: "claude" | "chatgpt" | "gemini";
  /** The chat's permission mode now. */
  mode: PermissionMode;
  /** Shows a card in the chat; resolves with the answer (a cancelled card is a Deny). */
  confirm(request: AgentApproval, signal: AbortSignal): Promise<Decision>;
  /** The chat's transcript (for context: "chat"). */
  transcript(): string | null;
}

/** What an engine reports while an agent runs. */
export interface EngineEvents {
  step(step: AgentStep): void;
  stepDone(id: string, error: boolean): void;
  /** What it is doing now, in a few words. */
  line(text: string): void;
  /** A file it wrote or changed (as the engine names it). */
  file(path: string): void;
}

export interface EngineOutcome {
  status: "finished" | "failed" | "stopped";
  answer: string | null;
  /** Failed: why, said to the caller. "limit" and "missing" get their own words. */
  error?: { kind: "limit" | "missing" | "other"; message: string };
}

export interface EngineArgs {
  model: AgentModel;
  prompt: string;
  cwd: string;
  machine: string;
  mode: PermissionMode;
  context: "prompt" | "chat";
  conversationId: string | null;
  transcript: string | null;
  /** The tool server's address for the agent itself (null: it may not start more). */
  agentsUrl: string | null;
  /** Shows a card in the chat for one of the agent's own steps. */
  confirm(request: AgentApproval, signal: AbortSignal): Promise<Decision>;
  events: EngineEvents;
}

export interface EngineRun {
  done: Promise<EngineOutcome>;
  stop(): void;
  /**
   * The chat's mode became stricter: the agent goes on in it. An engine that can't change mode
   * mid-run leaves this out, and the agent is stopped instead.
   */
  setMode?(mode: PermissionMode): void;
}

const MODE_NAMES: Record<string, string> = { plan: "Plan", default: "Ask first", acceptEdits: "Accept edits", auto: "Auto", bypassPermissions: "Bypass permissions" };

/** How much a mode lets through: Plan the least, bypassing the most. */
const LOOSENESS: Record<string, number> = { plan: 0, default: 1, acceptEdits: 2, auto: 3, bypassPermissions: 4 };

/** The stricter of two modes. */
export function stricter(a: PermissionMode, b: PermissionMode): PermissionMode {
  return (LOOSENESS[a] ?? 1) <= (LOOSENESS[b] ?? 1) ? a : b;
}

export type Engine = (args: EngineArgs) => EngineRun;

export interface AgentsConfig {
  models: () => Promise<ModelChoice[]>;
  settings: () => { enabled: boolean; claude: boolean; openai: boolean; google: boolean };
  engines: Partial<Record<Company, Engine>>;
  /** Null when that company's engine can start for a chat in this folder; otherwise why not (not installed, not signed in). */
  ready: (company: Company, cwd: string) => Promise<string | null>;
  urlFor: ((key: string) => string) | null;
  /** Whether an agent of this chat moves to another company's model at a usage limit. */
  switchOnLimit: (conversationId: string | null) => boolean;
  /** Whether this company's program is signed in where the chat works (asked before moving an agent to it). */
  signedIn: (company: Company, cwd: string) => Promise<boolean>;
  /** An agent moved: said to the user. */
  moved: (text: string) => void;
  /** A chat's model needs an app: a card in that chat. */
  /** Shows "Get the phone app" in the chat (null: there's nowhere to get it yet). */
  phoneApp?: ((conversationId: string | null) => ToolAnswer) | null;
  connect: (conversationId: string | null, by: "claude" | "chatgpt" | "gemini" | null, app: unknown) => Promise<ToolAnswer>;
}

const config: AgentsConfig = {
  models: async () => [],
  settings: () => ({ enabled: true, claude: true, openai: true, google: true }),
  engines: {},
  ready: async () => null,
  urlFor: null,
  switchOnLimit: () => false,
  signedIn: async () => true,
  moved: () => {},
  connect: async () => ({ text: "Apps can't be connected from here.", isError: true }),
};

export function configureAgents(patch: Partial<AgentsConfig>) {
  Object.assign(config, patch);
}

/** Whether agents move to another company's model at a usage limit (Settings). */
export const movesAtLimit = () => config.switchOnLimit(null);

/** A tool call's answer: text for the model, and whether it is an error. */
export interface ToolAnswer {
  text: string;
  isError: boolean;
}

const refuse = (text: string): ToolAnswer => ({ text, isError: true });

interface Run {
  id: string;
  model: AgentModel;
  prompt: string;
  name: string;
  wait: boolean;
  depth: number;
  status: AgentRun["status"];
  line: string | null;
  startedAt: number;
  endedAt: number | null;
  steps: AgentStep[];
  total: number;
  files: string[];
  answer: string | null;
  failure: EngineOutcome["error"] | null;
  stoppedByUser: boolean;
  /** Why it was stopped, when it wasn't the user's Stop (told to the caller). */
  stopReason: string | null;
  /** The mode it works in: the chat's when it started, made stricter if the chat's became so. */
  mode: PermissionMode;
  /** Null for the moment between two models (one at its limit, the next not started yet). */
  engine: EngineRun | null;
  /** The models that reached their plan's limit on this task before the one it is on now. */
  movedFrom: AgentModel[];
  /** At a limit with nowhere to go: why. */
  stuck: string | null;
  /** Resolves (null) when it is stopped: a wait between two models ends at once. */
  halted: Promise<null>;
  halt: () => void;
  done: Promise<void>;
  /** The agent's own key with the tool server (agents it starts). */
  child: Link | null;
}

interface Root {
  id: string;
  /** The keys its "Always allow in this chat" answers are kept under. */
  chats: Set<string>;
  runs: Map<string, Run>;
  listeners: Set<() => void>;
  /** How many times the chat's reply was stopped: a card that closes with it isn't a No from the user. */
  stops: number;
}

interface Link {
  key: string;
  depth: number;
  root: Root;
  host: () => AgentHost | null;
  /** The run this link belongs to (an agent's own key), if any. */
  run: Run | null;
}

const links = new Map<string, Link>();
/** Every run, by id (ids are unique), for the panel's detail and Stop. */
const runsById = new Map<string, { run: Run; root: Root }>();
/** "Always allow in this chat": models each chat may start without asking. */
const allowed = new Map<string, Set<string>>();
/** Models the user said no to starting in each chat: an agent at its limit doesn't move to one. */
const refused = new Map<string, Set<string>>();
const chatKeyOf = (host: AgentHost, root: Root) => host.conversationId ?? `root:${root.id}`;

const newKey = () => randomBytes(16).toString("hex");
const newId = () => `sa-${randomBytes(6).toString("hex")}`;

function notify(root: Root) {
  for (const l of [...root.listeners]) {
    try {
      l();
    } catch {}
  }
}

function makeLink(host: () => AgentHost | null, depth: number, root: Root, run: Run | null): Link {
  const link: Link = { key: newKey(), depth, root, host, run };
  links.set(link.key, link);
  return link;
}

export interface HostLink {
  key: string;
  /** The tool server's address for this chat (null until the server runs). */
  url: string | null;
  list(): AgentRun[];
  running(): number;
  onChange(fn: () => void): () => void;
  /** Stops every agent the chat started (Stop on its reply). */
  stopAll(): void;
  /** One of them; false when it isn't this chat's or isn't running. */
  stop(id: string): boolean;
  /** The chat's mode changed: running agents that were looser go on in the stricter mode (or stop). */
  modeChanged(mode: PermissionMode): void;
  /** The chat has ended: its agents stop, and the key goes. */
  release(): void;
}

/** Is this key one a chat (or an agent) has now? */
export const hasKey = (key: string) => links.has(key);

/** A chat session's place with the tool: its key, its agents. */
export function registerAgentHost(host: () => AgentHost | null): HostLink {
  const root: Root = { id: newKey(), chats: new Set(), runs: new Map(), listeners: new Set(), stops: 0 };
  const link = makeLink(host, 0, root, null);
  return {
    key: link.key,
    get url() {
      return config.urlFor ? config.urlFor(link.key) : null;
    },
    list: () => [...root.runs.values()].map(toAgentRun),
    running: () => [...root.runs.values()].filter((r) => r.status === "running").length,
    onChange: (fn) => {
      root.listeners.add(fn);
      return () => root.listeners.delete(fn);
    },
    stopAll: () => {
      root.stops++;
      for (const r of root.runs.values()) stopRun(r);
    },
    stop: (id) => {
      const r = root.runs.get(id);
      if (!r || r.status !== "running") return false;
      stopRun(r);
      return true;
    },
    modeChanged: (mode) => {
      for (const r of root.runs.values()) {
        if (r.status !== "running") continue;
        const next = stricter(r.mode, mode);
        if (next === r.mode) continue;
        r.mode = next;
        // Between two models: the next one starts in the new mode.
        if (!r.engine) continue;
        if (r.engine.setMode) r.engine.setMode(next);
        else {
          r.stopReason = `Pigeon stopped it because the chat's permission mode became stricter (${MODE_NAMES[next] ?? next}) and ${r.model.company === "OpenAI" ? "Codex" : r.model.company === "Google" ? "Antigravity" : "its engine"} can't change mode mid-task. Start it again if it's still needed; it will work in the new mode.`;
          stopRun(r);
        }
      }
    },
    release: () => {
      root.stops++;
      for (const r of root.runs.values()) {
        stopRun(r);
        // Forgotten once ended: nothing can ask about them after the chat has gone.
        void r.done.then(() => runsById.delete(r.id));
      }
      for (const l of [...links.values()]) if (l.root === root) links.delete(l.key);
      root.listeners.clear();
      for (const k of root.chats) {
        allowed.delete(k);
        refused.delete(k);
      }
    },
  };
}

function toAgentRun(r: Run): AgentRun {
  return { id: r.id, description: r.name, type: "start_agent", status: r.status, line: r.line, steps: r.total, startedAt: r.startedAt, endedAt: r.endedAt, model: r.model.value, modelLabel: r.model.label, company: r.model.company, prompt: r.prompt.slice(0, 4000), wait: r.wait };
}

function stopRun(r: Run, byUser = true) {
  if (r.status !== "running") return;
  if (byUser) r.stoppedByUser = true;
  r.engine?.stop();
  r.halt();
}

/** What one agent was asked, has done and said (the Agents panel). */
export function agentDetail(id: string): AgentDetail | null {
  const hit = runsById.get(id);
  if (!hit) return null;
  const r = hit.run;
  return { brief: r.prompt, steps: r.steps.map((s) => ({ ...s })), total: r.total, report: r.status === "running" ? null : r.answer ?? (r.failure ? r.failure.message : null) };
}

/** Stop from the panel or the card. */
export function stopAgentById(id: string): boolean {
  const hit = runsById.get(id);
  if (!hit || hit.run.status !== "running") return false;
  stopRun(hit.run);
  return true;
}

export const isStartedAgent = (id: string) => runsById.has(id);

/** "GPT-6.3 Astra" for "gpt-6.3-astra", from the app's model lists. */
export async function labelFor(model: string): Promise<string> {
  return (await resolveModel(model))?.label ?? model;
}

/** The models last read from the app's lists (for labels needed at once). */
let lastModels: ModelChoice[] = [];

/** A model's name from the lists last read, or the id itself: "GPT-6.3 Astra" for "gpt-6.3-astra". */
export function knownLabel(model: string): string {
  const want = model.toLowerCase();
  const hit = lastModels.find((m) => m.value.toLowerCase() === want) ?? lastModels.find((m) => norm(m.label) === norm(model));
  if (hit) return hit.label;
  const gpt = /^gpt-([\d.]+)-(\w+)$/i.exec(model);
  return gpt ? `GPT-${gpt[1]} ${gpt[2][0].toUpperCase()}${gpt[2].slice(1)}` : model;
}

const norm = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, "");

/** Finds a model in the app's lists by its id or its name ("gpt-6.3-astra", "GPT-6.3 Astra", "opus"). */
export async function resolveModel(input: string): Promise<AgentModel | null> {
  const list = await config.models();
  lastModels = list;
  const want = norm(input);
  const hit = list.find((m) => m.value.toLowerCase() === input.toLowerCase()) ?? list.find((m) => norm(m.label) === want || norm(m.value) === want);
  if (!hit) return null;
  return { value: hit.value, label: hit.label, company: hit.company === "OpenAI" || hit.company === "Google" ? hit.company : "Anthropic" };
}

/** The models an agent may be started on now (both companies' lists, as Settings allows). */
export async function startableModels(): Promise<AgentModel[]> {
  const s = config.settings();
  if (!s.enabled) return [];
  const list = await config.models();
  lastModels = list;
  // The menu's current choices only (pinned older versions are left out of the list, though still accepted by id).
  return list
    .filter((m) => m.current !== false)
    .map((m) => ({ value: m.value, label: m.label, company: (m.company === "OpenAI" || m.company === "Google" ? m.company : "Anthropic") as Company }))
    .filter((m) => companyOn(m.company, s));
}

/** Whether Settings > Chats lets agents start this company's models. */
const companyOn = (c: Company, s: { claude: boolean; openai: boolean; google: boolean }) => (c === "OpenAI" ? s.openai : c === "Google" ? s.google : s.claude);
const plan = (c: Company) => (c === "OpenAI" ? "your ChatGPT plan" : c === "Google" ? "your Google plan" : "your Claude plan");
const companyWord = (c: Company) => (c === "OpenAI" ? "OpenAI" : c === "Google" ? "Gemini" : "Claude");

export interface StartArgs {
  model?: unknown;
  prompt?: unknown;
  wait?: unknown;
  context?: unknown;
  name?: unknown;
}

/** A short name for the panel: the one given, or the task's first words. */
function nameFor(given: unknown, prompt: string): string {
  if (typeof given === "string" && given.trim()) return given.trim().split("\n")[0].slice(0, 60);
  const first = prompt.trim().split("\n")[0].replace(/\s+/g, " ");
  return first.length > 60 ? `${first.slice(0, 59)}…` : first;
}

/** connect_app. */
export async function connectApp(key: string, app: unknown): Promise<ToolAnswer> {
  const link = links.get(key);
  const host = link?.host() ?? null;
  if (!link || !host) return refuse("There is no active chat for this request.");
  if (link.depth > 0) return refuse("An agent can't ask the user for an app. Say in your answer that it isn't connected.");
  return config.connect(host.conversationId, host.by ?? null, app);
}

/** get_phone_app. */
export const offersPhone = () => !!config.phoneApp;
export function phoneApp(key: string): ToolAnswer {
  const link = links.get(key);
  const host = link?.host() ?? null;
  if (!link || !host || !config.phoneApp) return refuse("There is no active chat for this request.");
  if (link.depth > 0) return refuse("An agent can't show the user a button. Say it in your answer.");
  return config.phoneApp(host.conversationId);
}

/** start_agent. */
export async function startAgent(key: string, args: StartArgs, signal: AbortSignal): Promise<ToolAnswer> {
  const link = links.get(key);
  const host = link?.host() ?? null;
  if (!link || !host) return refuse("There is no active chat for this request.");
  const s = config.settings();
  if (!s.enabled) return refuse("Starting agents on other models is turned off in Pigeon (Settings > Chats > Let agents start other models). Tell the user, or do the task yourself.");
  if (typeof args.model !== "string" || !args.model.trim() || args.model.length > 100) return refuse("Give model: the id or name of the model to start (for example one from this tool's description).");
  if (typeof args.prompt !== "string" || !args.prompt.trim()) return refuse("Give prompt: the task, in plain words, as the user would write it.");
  if (args.prompt.length > MAX_PROMPT) return refuse(`The prompt is too long: keep it under ${MAX_PROMPT.toLocaleString("en-GB")} characters.`);
  if (args.wait !== undefined && typeof args.wait !== "boolean") return refuse("wait must be true (wait for the answer) or false (run in the background).");
  if (args.context !== undefined && args.context !== "prompt" && args.context !== "chat") return refuse('context must be "prompt" (just the prompt, the default) or "chat" (the whole chat).');
  if (args.name !== undefined && typeof args.name !== "string") return refuse("name must be a short text.");
  if (link.depth >= MAX_DEPTH) return refuse("An agent started by another agent can't start agents of its own (Pigeon stops nesting at two levels). Do the task yourself.");
  const model = await resolveModel(args.model.trim());
  if (!model) {
    const list = await startableModels();
    return refuse(`There's no model called "${args.model}" here. ${list.length ? `You can start: ${list.map((m) => `${m.label} (${m.value})`).join(", ")}.` : "No model can be started now."}`);
  }
  if (!companyOn(model.company, s)) return refuse(`${companyWord(model.company)} models are turned off for agents in Pigeon (Settings > Chats > Models agents may start). Tell the user, or pick a model from another company.`);
  const full = () => [...link.root.runs.values()].filter((r) => r.status === "running").length >= MAX_RUNNING;
  if (full()) return refuse(`This chat already has ${MAX_RUNNING} agents running, the most it can. Wait for one to finish (${RESULT_TOOL}) or ask the user to stop one.`);
  const notReady = await config.ready(model.company, host.cwd);
  if (notReady) return refuse(`Couldn't start ${model.label}: ${notReady}. Nothing was started. Tell the user, or pick another model.`);
  const wait = args.wait !== false;
  const context = args.context === "chat" ? "chat" : "prompt";
  const prompt = args.prompt;
  // Ask first: the first start of this model in this chat asks.
  const chatKey = chatKeyOf(host, link.root);
  link.root.chats.add(chatKey);
  const ok = allowedIn(chatKey).has(model.value);
  if (host.mode === "default" && !ok) {
    const who = shortName(model.label);
    const sees = context === "chat" ? `${who} gets this chat and the prompt` : `${who} sees just this prompt, not the chat`;
    const stops = link.root.stops;
    const decision = await host.confirm(
      {
        toolName: "StartAgent",
        title: `Allow ${host.callerName} to start ${withArticle(model.label)} agent?`,
        context: [`${model.label} (${model.company})`, `Uses ${plan(model.company)}`, `in ${remoteFor(host.cwd)?.folder.name ?? baseName(host.cwd)}`].join("  ·  "),
        body: prompt.length > 4000 ? `${prompt.slice(0, 3999)}…` : prompt,
        consequence: `${wait ? `${host.callerName} waits for the result.` : "It runs in the background."} ${sees}, and its own commands still ask you first.${config.switchOnLimit(host.conversationId) ? " If this plan reaches its usage limit, the task moves to another company's model." : ""}`,
        destructive: false,
        allowAlways: true,
        mark: model.company,
      },
      signal,
    ).catch(() => "deny" as Decision);
    if (decision === "deny" && !signal.aborted && link.root.stops === stops) refusedIn(chatKey).add(model.value);
    if (decision === "deny" || signal.aborted) return refuse(`The user said no to starting ${model.label}. Don't try again for this task unless they ask; carry on without it.`);
    if (decision === "allow-always") allowedIn(chatKey).add(model.value);
  }
  // Looked again after the question: others may have started meanwhile.
  if (full()) return refuse(`This chat already has ${MAX_RUNNING} agents running, the most it can. Wait for one to finish (${RESULT_TOOL}) or ask the user to stop one.`);
  const engine = config.engines[model.company];
  if (!engine) return refuse(`Couldn't start ${model.label}: ${(model.company === "OpenAI" ? "Codex" : model.company === "Google" ? "Antigravity" : "Claude Code")} isn't available in Pigeon on this ${PC}.`);
  // Started after all: an earlier No to it is over.
  refusedIn(chatKey).delete(model.value);
  const run = launch(link, host, engine, model, prompt, nameFor(args.name, prompt), wait, context);
  if (!wait) return { text: formatResult({ label: model.label, outcome: "background", ms: 0, id: run.id, files: [], answer: null }), isError: false };
  // The caller's reply stopped (or its request went away): the agent stops with it.
  const onAbort = () => stopRun(run);
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    await run.done;
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
  return answerFor(run);
}

/** agent_result. */
export async function agentResult(key: string, args: { id?: unknown; wait?: unknown }, signal: AbortSignal): Promise<ToolAnswer> {
  const link = links.get(key);
  if (!link || !link.host()) return refuse("There is no active chat for this request.");
  if (typeof args.id !== "string") return refuse("Give id: the agent id start_agent returned.");
  const run = link.root.runs.get(args.id);
  if (!run) return refuse(`There's no agent ${args.id} in this chat (it may have been from an earlier session of the chat).`);
  if (run.status === "running" && args.wait === true) {
    await Promise.race([run.done, new Promise<void>((r) => signal.addEventListener("abort", () => r(), { once: true }))]);
  }
  if (run.status === "running") return { text: `${run.model.label} is still working (agent ${run.id}, ${took(Date.now() - run.startedAt)} so far${run.line ? `; now: ${run.line}` : ""}).`, isError: false };
  return answerFor(run);
}

function answerFor(run: Run): ToolAnswer {
  const ms = (run.endedAt ?? Date.now()) - run.startedAt;
  const outcome = run.status === "finished" ? "finished" : run.status === "stopped" ? "stopped" : "failed";
  const reason = outcome === "failed" ? failureWords(run) : outcome === "stopped" ? run.stopReason : null;
  return { text: formatResult({ label: run.model.label, outcome, ms, id: run.id, files: run.files, answer: run.answer, reason, moved: movedWords(run) }), isError: outcome !== "finished" };
}

/** Told to the caller: the agent didn't end on the model it started on, and why. */
function movedWords(run: Run): string | null {
  if (!run.movedFrom.length) return null;
  const from = run.movedFrom.map((m) => `${m.label} (${plan(m.company)})`).join(", then ");
  return `It started on ${run.movedFrom[0].label}. Pigeon moved it to ${run.model.label} because a usage limit was reached: ${from}.`;
}

function failureWords(run: Run): string {
  const f = run.failure;
  if (!f) return "It stopped without saying why.";
  if (f.kind === "limit") return `${shortName(run.model.label)}'s usage limit is reached (${plan(run.model.company)}): ${f.message} ${run.stuck && run.stuck !== SWITCH_OFF ? `Pigeon couldn't move it to another company's model: ${run.stuck}. Tell the user.` : `It stayed there because ${SWITCH_OFF}. Tell the user; you may suggest the matching model from another company, but don't switch on your own.`}`;
  if (f.kind === "missing") return `Couldn't start ${run.model.label}: ${f.message}. Tell the user, or pick another model.`;
  return f.message;
}

function allowedIn(chat: string): Set<string> {
  let s = allowed.get(chat);
  if (!s) allowed.set(chat, (s = new Set()));
  return s;
}

function refusedIn(chat: string): Set<string> {
  let s = refused.get(chat);
  if (!s) refused.set(chat, (s = new Set()));
  return s;
}

const baseName = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p;

/** Makes a path the engine gave readable: relative to the chat's folder when inside it. */
function relative(file: string, cwd: string): string {
  const f = file.replace(/\\/g, "/");
  const c = cwd.replace(/\\/g, "/").replace(/\/+$/, "");
  return f.toLowerCase().startsWith(`${c.toLowerCase()}/`) ? f.slice(c.length + 1) : f;
}

/**
 * The model an agent goes on with when its plan is at its limit: the match for the model it was
 * started on, from a company not tried for it yet, that Settings lets agents start, and that is
 * installed and signed in here. Otherwise why there is none.
 */
async function nextModel(asked: AgentModel, tried: Set<Company>, chatKey: string, conversationId: string | null, cwd: string): Promise<AgentModel | string> {
  const s = config.settings();
  if (!s.enabled || !config.switchOnLimit(conversationId)) return SWITCH_OFF;
  const models = await config.models();
  const skip = new Set<Company>(tried);
  for (;;) {
    const to = matchingModel(asked.value, models, [...skip]);
    if (!to) return "no other plan has room, is signed in and is allowed here";
    const company: Company = to.company ?? companyOfId(to.value);
    if (companyOn(company, s) && !refused.get(chatKey)?.has(to.value) && config.engines[company] && !(await config.ready(company, cwd)) && (await config.signedIn(company, cwd))) return { value: to.value, label: to.label, company };
    skip.add(company);
  }
}

const SWITCH_OFF = "switching at a limit is turned off in Settings";
const CUT_OFF = "Pigeon stopped it because the agent that started it reached its usage limit and moved to another model.";
const MOVED_STEP = "moved-";
const NOTE_STEPS = 60;

/** The task for the model that takes over: what was asked, and what the one before it had done. */
function carryOnPrompt(run: Run, from: AgentModel, to: AgentModel, said: string | null, cut: Map<Run, { since: boolean }>, finished: Run[]): string {
  const done = run.steps.filter((s) => !s.id.startsWith(MOVED_STEP));
  const last = said?.trim();
  if (!done.length && !run.files.length && !last && !cut.size && !finished.length) return run.prompt;
  const left = run.total - (run.steps.length - done.length) - Math.min(done.length, NOTE_STEPS);
  const lines = [
    run.prompt,
    "",
    `[Pigeon app: ${from.label} was doing this task until its usage limit was reached, so it has moved to you (${to.label}). Finish it from where it stopped. You can't see its work here, only this list, so check the files as they are now before you go on, and don't repeat what is already done.`,
  ];
  if (done.length) lines.push(`Its steps${left > 0 ? ` (the last ${NOTE_STEPS}; ${left} came before)` : ""}:`, ...done.slice(-NOTE_STEPS).map((s) => `- ${s.verb}${s.what ? ` ${s.what}` : ""}${s.error ? " (failed or cut off)" : ""}`));
  if (run.files.length) lines.push(`Files it changed: ${run.files.join(", ")}`);
  const changed = (c: Run) => (c.files.length ? ` It had changed: ${c.files.join(", ")}.` : "");
  for (const [c, { since }] of cut)
    lines.push(`An agent started for this task, "${c.name}" (${c.model.label}), was stopped before it finished${since ? ". Another model has worked on the task since and may have done that work: check" : ", so that work is NOT done"}.${changed(c)} It was asked: ${c.prompt.length > 1500 ? `${c.prompt.slice(0, 1499)}…` : c.prompt}`);
  for (const c of finished) lines.push(`An agent started for this task, "${c.name}" (${c.model.label}), finished: ${RESULT_TOOL} with id ${c.id} gives its answer.${changed(c)}`);
  if (last) lines.push(`The last thing it wrote: ${last.length > 4000 ? `${last.slice(0, 3999)}…` : last}`);
  return `${lines.join("\n")}]`;
}

function launch(link: Link, host: AgentHost, engine: Engine, model: AgentModel, prompt: string, name: string, wait: boolean, context: "prompt" | "chat"): Run {
  const root = link.root;
  let finish!: () => void;
  let halt!: () => void;
  const halted = new Promise<null>((r) => (halt = () => r(null)));
  const run: Run = {
    id: newId(),
    model,
    prompt,
    name,
    wait,
    depth: link.depth + 1,
    status: "running",
    line: null,
    startedAt: Date.now(),
    endedAt: null,
    steps: [],
    total: 0,
    files: [],
    answer: null,
    failure: null,
    stoppedByUser: false,
    stopReason: null,
    mode: host.mode,
    engine: null,
    movedFrom: [],
    stuck: null,
    halted,
    halt,
    done: new Promise<void>((r) => (finish = r)),
    child: null,
  };
  if (link.run) parents.set(run, link.run);
  root.runs.set(run.id, run);
  runsById.set(run.id, { run, root });
  // Ended ones beyond KEEP_ENDED are forgotten, oldest first.
  const ended = [...root.runs.values()].filter((r) => r.status !== "running");
  for (const r of ended.slice(0, Math.max(0, ended.length - KEEP_ENDED))) {
    root.runs.delete(r.id);
    runsById.delete(r.id);
  }
  // The agent's own commands ask on the chat's card, in the mode the chat had when it started
  // (or a stricter one, if the chat's became so meanwhile).
  const chatHost = link.host;
  const confirm = (request: AgentApproval, signal: AbortSignal): Promise<Decision> => {
    const h = chatHost();
    return h ? h.confirm(request, signal) : Promise.resolve("deny" as Decision);
  };
  if (run.depth < MAX_DEPTH) {
    run.child = makeLink(
      () => {
        const h = chatHost();
        return h && run.status === "running" ? { ...h, callerName: shortName(run.model.label), mode: stricter(run.mode, h.mode) } : null;
      },
      run.depth,
      root,
      run,
    );
  }
  let changed = false;
  let timer: NodeJS.Timeout | null = null;
  // Steps can come fast: the panel hears at most every 100 ms.
  const touch = () => {
    changed = true;
    timer ??= setTimeout(() => {
      timer = null;
      if (changed) notify(root);
      changed = false;
    }, 100);
  };
  const open = new Map<string, number>();
  const addStep = (s: AgentStep) => {
    run.steps.push({ ...s, what: s.what.slice(0, 240) });
    run.total++;
    if (run.steps.length > MAX_STEPS) run.steps.shift();
  };
  // Which model's turn it is with the task: a word that comes late from one that has ended is let go,
  // and step ids are kept apart (two engines may number theirs alike).
  let turn = 0;
  /** Has this one done a step yet? */
  let worked = false;
  /** Tells the user that the task moved (null: said, or nothing to say). */
  let announce = null as (() => void) | null;
  const eventsFor = (mine: number): EngineEvents => ({
    step: (s) => {
      if (run.status !== "running" || mine !== turn) return;
      worked = true;
      announce?.();
      addStep({ ...s, id: mine ? `${mine}:${s.id}` : s.id });
      open.set(mine ? `${mine}:${s.id}` : s.id, Date.now());
      run.line = `${s.verbNow}${s.what ? ` ${s.what}` : ""}`.slice(0, 200);
      touch();
    },
    stepDone: (engineId, error) => {
      const id = mine ? `${mine}:${engineId}` : engineId;
      const s = run.steps.find((x) => x.id === id);
      if (!s || mine !== turn) return;
      s.pending = false;
      s.error = error;
      const at = open.get(id);
      if (at) s.seconds = Math.round((Date.now() - at) / 1000);
      open.delete(id);
      touch();
    },
    line: (text) => {
      // (Not a sign of work: engines say "Thinking" by themselves, before the model answers.)
      if (run.status !== "running" || mine !== turn) return;
      run.line = text.slice(0, 200);
      touch();
    },
    file: (f) => {
      const rel = relative(f, remoteFor(host.cwd)?.path ?? host.cwd);
      if (!run.files.includes(rel)) run.files.push(rel);
    },
  });
  /** Agents it started end with it (or with the model that waited for them). */
  const stopChildren = (why: string): Run[] => {
    // One the user stopped stays that, also while it winds down.
    const mine = [...root.runs.values()].filter((r) => r !== run && r.status === "running" && !r.stoppedByUser && isUnder(r, run));
    for (const r of mine) {
      r.stopReason = why;
      stopRun(r);
    }
    return mine;
  };
  // The chat as it was when the agent started: whichever model has the task gets that one.
  const transcript = context === "chat" ? host.transcript() : null;
  const begin = (engine: Engine, prompt: string): Promise<EngineOutcome> => {
    try {
      run.engine = engine({ model: run.model, prompt, cwd: host.cwd, machine: host.machine, mode: run.mode, context, conversationId: host.conversationId, transcript, agentsUrl: run.child && config.urlFor ? config.urlFor(run.child.key) : null, confirm, events: eventsFor(turn) });
    } catch (e) {
      run.engine = { done: Promise.resolve({ status: "failed", answer: null, error: { kind: "missing", message: (e as Error).message } }), stop: () => {} };
    }
    return run.engine.done.catch((e: Error): EngineOutcome => ({ status: "failed", answer: null, error: { kind: "other", message: e.message } }));
  };
  /** Its plan is at its limit: another company's model goes on with the task, as long as one can. */
  const carryOn = async (first: EngineOutcome): Promise<EngineOutcome> => {
    const tried = new Set<Company>([model.company]);
    const passed: string[] = [];
    let o = first;
    // The last model that worked on it until its limit, and the last thing one of them wrote.
    let at = null as { model: AgentModel; outcome: EngineOutcome } | null;
    let said = null as { by: AgentModel; text: string } | null;
    // The agents cut off by the moves so far, and whether a model has worked on the task since.
    const cut = new Map<Run, { since: boolean }>();
    // What was written before the limit isn't lost when the one after it writes nothing.
    const keep = (o: EngineOutcome): EngineOutcome => (o.answer?.trim() || !said ? o : { ...o, answer: said.by === run.model ? said.text : `(Written by ${said.by.label} before its usage limit was reached:)\n${said.text}` });
    while (o.status === "failed" && !run.stoppedByUser) {
      if (o.error?.kind === "limit") {
        at = { model: run.model, outcome: o };
        if (o.answer?.trim()) said = { by: run.model, text: o.answer.trim() };
        run.movedFrom.push(run.model);
        // Cut off mid-step: that step didn't finish.
        for (const s of run.steps) if (s.pending) Object.assign(s, { pending: false, error: true });
        open.clear();
        if (worked) for (const c of cut.values()) c.since = true;
        for (const r of stopChildren(CUT_OFF)) cut.set(r, { since: false });
      } else if (at && !worked) {
        // One that couldn't start, or failed before doing anything, is passed over for the next.
        passed.push(`${run.model.label} couldn't take over: ${(o.error?.message ?? "it stopped").split("\n")[0].slice(0, 200).replace(/[.\s]+$/, "")}`);
      } else {
        // It had been at work: "couldn't start" (a sign-in that ran out midway) isn't what happened.
        if (at && o.error?.kind === "missing") o = { ...o, error: { kind: "other", message: o.error.message } };
        break;
      }
      run.engine = null;
      turn++;
      worked = false;
      announce = null;
      run.line = "Moving to another model";
      touch();
      const to = await Promise.race([nextModel(model, tried, chatKeyOf(host, root), host.conversationId, host.cwd).catch((e: Error) => e.message), run.halted]);
      // Stopped, or the chat went, while it looked.
      if (to === null || run.stoppedByUser || !chatHost()) {
        run.model = at.model;
        run.movedFrom.pop();
        o = { status: "stopped", answer: null };
        break;
      }
      if (typeof to === "string") {
        run.model = at.model;
        run.movedFrom.pop();
        run.stuck = [...passed, to].join("; ");
        o = at.outcome;
        break;
      }
      tried.add(to.company);
      run.model = to;
      const from = at.model;
      const id = `${MOVED_STEP}${turn}`;
      // Said once it is really at work: one that can't start is passed over without a word.
      announce = () => {
        announce = null;
        addStep({ id, kind: "other", verb: "Moved to", verbNow: "Moving to", what: `${to.label}: ${from.label}'s usage limit was reached`, pending: false, error: false, seconds: null });
        config.moved(`${PLAN_NAME[from.company]}'s usage limit is reached: the agent “${run.name}” carries on with ${to.label}`);
      };
      run.line = "Starting";
      notify(root);
      o = await begin(config.engines[to.company]!, carryOnPrompt(run, from, to, said?.text ?? null, cut, [...root.runs.values()].filter((r) => r.status === "finished" && isUnder(r, run))));
      if (o.status === "finished") announce?.();
    }
    return keep(o);
  };
  notify(root);
  void begin(engine, prompt)
    .then(carryOn)
    .then((o) => {
      run.status = run.stoppedByUser ? "stopped" : o.status;
      run.answer = o.answer?.trim() || null;
      run.failure = o.status === "failed" ? (o.error ?? null) : null;
      run.endedAt = Date.now();
      run.line = run.status === "failed" ? (o.error?.message.split("\n")[0].slice(0, 200) ?? null) : null;
      for (const s of run.steps) s.pending = false;
      // Agents it started end with it.
      if (run.child) {
        stopChildren("It stopped because the agent that started it ended.");
        links.delete(run.child.key);
      }
      if (timer) clearTimeout(timer);
      timer = null;
      notify(root);
      finish();
    });
  return run;
}

/** Did `parent` start `r` (directly)? Its child link is the one r was launched from. */
const parents = new WeakMap<Run, Run>();
function isUnder(r: Run, parent: Run): boolean {
  return parents.get(r) === parent;
}

/** Tests only: forget every chat and agent. */
export function resetAgentsForTests() {
  links.clear();
  runsById.clear();
  allowed.clear();
  refused.clear();
}

// ------------------------------------------------------------ a handoff when you switch models

/** A model's name for what the app says, from the menu or from the id ("claude-opus-5-5" → "Opus 5.5"). */
export function modelName(model: string): string {
  const known = knownLabel(model);
  if (known !== model) return known;
  // A variant's mark ("claude-opus-5-5[1m]") isn't part of the name.
  model = model.replace(/\[[^\]]*\]$/, "");
  const c = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-|$)/i.exec(model);
  if (c) return `${c[1][0].toUpperCase()}${c[1].slice(1)} ${c[2]}${c[3] ? `.${c[3]}` : ""}`;
  const g = /^gpt-([\d.]+)-([a-z]+)$/i.exec(model);
  if (g) return `GPT-${g[1]} ${g[2][0].toUpperCase()}${g[2].slice(1)}`;
  const m = /^gemini-(?:[\d.]+-)?([a-z]+)(?:-(?:low|medium|high|xhigh|max))?$/i.exec(model);
  if (m) return `Gemini ${m[1][0].toUpperCase()}${m[1].slice(1)}`;
  return model;
}

/** What the model you leave is asked to write (Settings > Chats > Switching models: Handoff). */
export const HANDOFF_PROMPT = [
  "The user is switching this chat to another AI model. Write a handoff brief for that model: it will start from your brief alone, without reading this chat.",
  "Write it as plain text, at most about 600 words, with these parts: the user's goal; what has been done (with the files changed); what is next, in order; decisions made and why; open questions or anything you were waiting on; the user's preferences worth keeping.",
  "Don't run tools or change anything: write the brief from the chat itself. Reply with the brief only.",
].join("\n");

/**
 * The model you leave writes the brief, as an agent of its own on the chat (read-only: Plan, every
 * step refused). Null and why, when it can't (its program missing, its plan at its limit).
 */
export async function writeHandoff(args: { model: string; conversationId: string; cwd: string; machine: string; transcript: string | null; signal?: AbortSignal }): Promise<{ brief: string | null; err?: string; label: string }> {
  // The model as the transcript names it ("claude-opus-5-5"): the menu's alias if it has one, else the id itself.
  const company = companyOfId(args.model);
  const model = (await resolveModel(args.model)) ?? { value: args.model, label: modelName(args.model), company };
  const engine = config.engines[model.company];
  if (!engine) return { brief: null, err: `${model.label} isn't available here`, label: model.label };
  const run = engine({
    model,
    prompt: HANDOFF_PROMPT,
    cwd: args.cwd,
    machine: args.machine,
    mode: "plan",
    context: "chat",
    conversationId: args.conversationId,
    transcript: args.transcript,
    agentsUrl: null,
    confirm: async () => "deny",
    events: { step: () => {}, stepDone: () => {}, line: () => {}, file: () => {} },
  });
  const onAbort = () => run.stop();
  args.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const o = await run.done;
    const brief = o.answer?.trim() || null;
    if (o.status === "finished" && brief) return { brief, label: model.label };
    return { brief: null, err: o.error?.message ?? (o.status === "stopped" ? "Stopped" : "It wrote nothing"), label: model.label };
  } finally {
    args.signal?.removeEventListener("abort", onAbort);
  }
}
