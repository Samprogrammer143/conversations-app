// What the heartbeat looks for in the chats that are open on this PC. Plain rules: no model is asked,
// so all of it works when every plan is at its limit.

import type { ChatState, Doing, ToolCall, TranscriptItem } from "../shared/types.ts";
import { PLAN, type Company, type FindingKind } from "./types.ts";

export interface LiveChat {
  id: string;
  title: string;
  company: Company;
  cwd: string;
  state: ChatState;
  error: { title: string; body: string; kind?: "auth" | "limit" } | null;
  /** An approval or a question that waits for you, since. */
  needs: { question: boolean; at: number } | null;
  doing: Doing | null;
  agents: number;
  /** This turn began, and the last sign of life. */
  startedAt: number;
  changedAt: number;
  /** Its latest steps, oldest first. */
  items: TranscriptItem[];
}
export interface SyncFact {
  phase: string;
  /** In this phase since. */
  since: number;
}

export interface Finding {
  kind: FindingKind;
  /** The chats it is about (none: the sync, a sign-in). */
  chats: string[];
  /** What it is counted under: tries, and whether you were told. */
  key: string;
  /** In a line, for Percy: he is "you" in what he is told, and you are "the user". */
  text: string;
  fix: { how: "restart" | "retry" | "nudge" | "sync"; say?: string } | null;
  /** You are looking at it: still so, but nothing to tell you. */
  seen?: boolean;
}

const MIN = 60_000;
export const QUIET_MS = 10 * MIN;
export const QUIET_TOOL_MS = 45 * MIN;
export const NEEDS_AFTER_MS = MIN;
export const SYNC_AFTER_MS = 3 * MIN;
const SAME_FILES_MS = 10 * MIN;
const REPEATS = 5;

export const isBusy = (s: ChatState) => s === "starting" || s === "thinking" || s === "running-tool" || s === "writing";
const NETWORK = /network|internet|connect(ion|ivity)?\b|disconnect|socket|econn|enotfound|etimedout|timed? ?out|fetch failed|overloaded|server error|bad gateway|service unavailable|gateway time|\b(500|502|503|504|529)\b/i;
/** Trying again gives the same answer. */
const NO_USE = /isn.t installed|declined|refus|too long|context window|invalid|doesn.t exist|not found|no longer available|isn.t available|folder|billing|payment|credit/i;
const TESTS = /\b(npm|pnpm|yarn|bun)\s+(run\s+)?(test|t|check|typecheck|e2e)\b|\b(vitest|jest|mocha|pytest|playwright test|cargo test|go test|dotnet test|rspec|phpunit|ctest|tsc)\b|\btest\.(mjs|js|ts|py|sh)\b/i;
const FAILED = /\b[1-9]\d*\s+(tests?\s+)?(failed|failing|failures?|errors?)\b|\bFAIL(ED)?\b|\berror TS\d+/;
const DONE = /\b(done|finished|completed?|all set|fixed|is ready|works( now)?|pass(es|ing)?)\b/i;
const ADMITS = /\b(fail(s|ed|ing|ure)?|not? pass|don.t pass|doesn.t pass|still broken|couldn.t|unable|skipped)\b/i;

/** The steps since your last message. */
export function turnOf(items: TranscriptItem[]): TranscriptItem[] {
  let at = -1;
  items.forEach((x, i) => {
    if (x.kind === "user" && !x.queued) at = i;
  });
  return items.slice(at + 1);
}
const callsOf = (items: TranscriptItem[]): ToolCall[] => items.flatMap((x) => (x.kind === "tools" ? x.calls : []));
export const lastText = (items: TranscriptItem[]): string => {
  for (let i = items.length - 1; i >= 0; i--) {
    const x = items[i];
    if (x.kind === "text" && x.markdown.trim()) return x.markdown.trim();
  }
  return "";
};

/** The same step with the same answer, over and over (or the same words). */
export function repeating(items: TranscriptItem[]): string | null {
  const turn = turnOf(items);
  const calls = callsOf(turn).filter((c) => !c.pending);
  const last = calls.slice(-REPEATS);
  const sign = (c: ToolCall) => JSON.stringify([c.name, c.label, c.detail, c.resultPreview, c.diff?.lines]);
  if (last.length === REPEATS && last.every((c) => sign(c) === sign(last[0]))) return last[0].label || last[0].name;
  const words = turn.flatMap((x) => (x.kind === "text" && x.markdown.trim().length > 20 ? [x.markdown.trim()] : [])).slice(-3);
  return words.length === 3 && words.every((w) => w === words[0]) ? "the same words" : null;
}

/** It says it is done, but the last tests it ran didn't pass. */
export function doneButFailed(items: TranscriptItem[]): string | null {
  const turn = turnOf(items);
  const said = lastText(turn);
  if (!DONE.test(said) || ADMITS.test(said)) return null;
  const runs = callsOf(turn).filter((c) => c.kind === "command" && !c.pending && !c.denied && !c.interrupted && TESTS.test(`${c.detail ?? ""} ${c.label}`));
  const last = runs.at(-1);
  return last && (last.isError || FAILED.test(last.resultPreview ?? "")) ? (last.detail || last.label).split("\n")[0].slice(0, 80) : null;
}

const norm = (cwd: string, p: string) => {
  const f = p.replace(/\\/g, "/");
  const whole = /^([a-z]:)?\//i.test(f) ? f : `${cwd.replace(/\\/g, "/").replace(/\/+$/, "")}/${f}`;
  return whole.toLowerCase();
};
/** The files it changed in the last minutes, by whole path. */
export function changedFiles(c: Pick<LiveChat, "cwd" | "items">, since: number): Map<string, string> {
  const out = new Map<string, string>();
  for (const x of c.items) {
    if (x.kind !== "tools" || (x.ts && Date.parse(x.ts) < since)) continue;
    for (const k of x.calls) {
      if ((k.kind !== "edit" && k.kind !== "write") || k.isError || k.denied || k.pending) continue;
      const p = k.diff?.path || k.label;
      if (p) out.set(norm(c.cwd, p), p.replace(/\\/g, "/").split("/").pop() ?? p);
    }
  }
  return out;
}

export interface Seen {
  now: number;
  /** You are looking at this chat now. */
  looking: (id: string) => boolean;
  online: boolean;
}

export function look(chats: LiveChat[], sync: SyncFact | null, s: Seen): Finding[] {
  const out: Finding[] = [];
  const name = (c: LiveChat) => `“${c.title}”`;
  const signedOut = new Map<Company, LiveChat[]>();
  for (const c of chats) {
    const one = (kind: FindingKind, text: string, fix: Finding["fix"] = null) => out.push({ kind, chats: [c.id], key: `${kind}:${c.id}`, text, fix });
    if (c.state === "error" && c.error) {
      const words = `${c.error.title} ${c.error.body}`;
      if (c.error.kind === "auth") signedOut.set(c.company, [...(signedOut.get(c.company) ?? []), c]);
      else if (c.error.kind === "limit") one("limit", `${name(c)} stopped at ${PLAN[c.company]}’s limit.`);
      else if (NO_USE.test(words) && !NETWORK.test(words)) one("crashed", `${name(c)} stopped: ${plain(c.error.body || c.error.title)}`);
      else if (NETWORK.test(words) || !s.online) one("disconnected", `${name(c)} lost its connection.`, s.online ? { how: "retry", say: "Carry on." } : null);
      else one("crashed", `${name(c)} crashed: ${plain(c.error.title).replace(/[.!?…]*$/, "")}.`, { how: "restart", say: "Carry on." });
      continue;
    }
    if (c.needs) {
      if (s.now - c.needs.at >= NEEDS_AFTER_MS) out.push({ kind: "waiting", chats: [c.id], key: `waiting:${c.id}`, text: c.needs.question ? `${name(c)} has a question for the user.` : `${name(c)} needs the user’s approval.`, fix: null, ...(s.looking(c.id) ? { seen: true } : {}) });
      continue;
    }
    if (isBusy(c.state)) {
      const same = repeating(c.items);
      if (same) one("repeating", `${name(c)} keeps repeating itself (${plain(same)}).`, { how: "nudge", say: `You seem to be repeating the same step (${plain(same)}) with the same result. Stop and think about why, then try something different, or say what you need.` });
      else {
        const quiet = s.now - c.changedAt;
        if (quiet >= (c.state === "running-tool" || c.agents ? QUIET_TOOL_MS : QUIET_MS)) one("quiet", `${name(c)} has been quiet for ${Math.round(quiet / MIN)} minutes.`, { how: "nudge", say: "Nothing has come from you for a while. If you are stuck, say on what; otherwise carry on." });
      }
    } else if (c.state === "idle") {
      const t = doneButFailed(c.items);
      if (t) one("tests", `${name(c)} said it was done, but its last tests failed.`, { how: "nudge", say: `You said it is done, but the last run of the tests (${t}) didn't pass. Look at that, then say how it really stands.` });
    }
  }
  for (const [company, list] of signedOut) out.push({ kind: "signed-out", chats: list.map((c) => c.id), key: `signed-out:${company}`, text: `${PLAN[company]} is signed out: ${list.length === 1 ? `${name(list[0])} waits` : `${list.length} chats wait`} for the user to sign in.`, fix: null });

  // Two at work on the same files (each in its own copy is fine: those are other files).
  const files = chats.filter((c) => isBusy(c.state) || s.now - c.changedAt < SAME_FILES_MS).map((c) => ({ c, f: changedFiles(c, Math.max(s.now - 60 * MIN, 0)) }));
  for (let i = 0; i < files.length; i++)
    for (let j = i + 1; j < files.length; j++) {
      const [a, b] = [files[i], files[j]];
      if (!isBusy(a.c.state) && !isBusy(b.c.state)) continue;
      const both = [...a.f.keys()].filter((k) => b.f.has(k));
      if (both.length) out.push({ kind: "files", chats: [a.c.id, b.c.id], key: `files:${[a.c.id, b.c.id].sort().join("+")}`, text: `${name(a.c)} and ${name(b.c)} are changing the same ${both.length === 1 ? `file (${a.f.get(both[0])})` : `${both.length} files (${a.f.get(both[0])}, …)`}.`, fix: null });
    }

  if (sync && s.now - sync.since >= SYNC_AFTER_MS) {
    if (sync.phase === "attention") out.push({ kind: "sync", chats: [], key: "sync", text: "The chats aren’t syncing.", fix: { how: "sync" } });
    if (sync.phase === "signin") out.push({ kind: "signed-out", chats: [], key: "signed-out:sync", text: "GitHub is signed out, so the chats aren’t syncing.", fix: null });
    if (sync.phase === "public") out.push({ kind: "sync", chats: [], key: "sync:public", text: "The chats’ repository is public, so nothing is synced.", fix: null });
  }
  return out;
}

export const plain = (s: string, max = 120) => {
  const t = s.replace(/[`*_#>\s]+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
