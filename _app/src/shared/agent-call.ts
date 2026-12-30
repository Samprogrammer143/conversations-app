// Pigeon's start_agent tool, as both sides of the app read it: the names the models see, how
// long an agent took ("1m 12s"), and the result's first lines, which the chat's card is drawn
// from (main writes them, the window reads them back from the transcript).

export const AGENTS_SERVER = "conversations_agents";
export const START_TOOL = "start_agent";
export const RESULT_TOOL = "agent_result";
/** Shows a card in the chat to connect an app on (main/connections/asks.ts). */
export const CONNECT_TOOL = "connect_app";
/** Shows a button in the chat that opens "Get the phone app". Only there when the app can be got. */
export const PHONE_TOOL = "get_phone_app";
/** The tool's full name, as Claude Code and Codex record it in the transcript. */
export const START_TOOL_NAME = `mcp__${AGENTS_SERVER}__${START_TOOL}`;
export const RESULT_TOOL_NAME = `mcp__${AGENTS_SERVER}__${RESULT_TOOL}`;

/** "42s", "1m 12s", "1h 5m". */
export function took(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** "0:42", "12:05": a timer while something runs. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

/** What a model goes by in a sentence: "GPT-6.3 Astra" is "Astra", "Opus 5.5" stays "Opus 5.5". */
export function shortName(label: string): string {
  const m = /^GPT-[\d.]+\s+(\S.*)$/i.exec(label.trim());
  return m ? m[1] : label.trim();
}

/** "a GPT-6.3 Astra", "an Opus 5.5". */
export const withArticle = (label: string) => `${/^[aeiou]/i.test(label) ? "an" : "a"} ${label}`;

export type AgentOutcome = "finished" | "stopped" | "failed" | "background";

export interface AgentResultText {
  label: string;
  outcome: AgentOutcome;
  /** "1m 12s" */
  took: string | null;
  id: string | null;
  files: string[];
  answer: string | null;
  /** Why it failed or was refused (the result's first line). */
  reason: string | null;
}

const FILES = "Files it changed: ";
const ANSWER = "Its answer:";

/** The result handed back to the caller (and kept in the transcript). */
export function formatResult(r: { label: string; outcome: AgentOutcome; ms: number; id: string; files: string[]; answer: string | null; reason?: string | null; moved?: string | null }): string {
  const head =
    r.outcome === "background"
      ? `${r.label} is working in the background (agent ${r.id}).`
      : r.outcome === "finished"
        ? `${r.label} finished in ${took(r.ms)} (agent ${r.id}).`
        : r.outcome === "stopped"
          ? `${r.label} was stopped${r.reason ? "" : " by the user"} after ${took(r.ms)} (agent ${r.id}).`
          : `${r.label} couldn't finish after ${took(r.ms)} (agent ${r.id}).`;
  const lines = [head];
  if (r.reason) lines.push(r.reason);
  // Under the reason: a failed one's first line is read back as why.
  if (r.moved) lines.push(r.moved);
  if (r.files.length) lines.push(FILES + r.files.join(", "));
  if (r.outcome === "stopped" && r.files.length) lines.push("Files it already wrote stay as they are.");
  if (r.outcome === "background") lines.push(`It works on its own and the user sees it in the Agents panel. Call ${RESULT_TOOL} with this id for its answer (wait: true waits until it finishes).`);
  if (r.outcome !== "background") lines.push("", ANSWER, r.answer?.trim() || "(It wrote no answer.)");
  return lines.join("\n");
}

const HEAD = /^(.+?) (?:(finished) in|(was stopped)(?: by the user)? after|(couldn't finish) after) (.+?) \(agent ([\w-]+)\)\.$/;
const BACKGROUND = /^(.+?) is working in the background \(agent ([\w-]+)\)\.$/;

/** Reads a result back; null when it is a refusal (the tool never started anything) or isn't one. */
export function readResult(text: string | null | undefined): AgentResultText | null {
  if (!text) return null;
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const bg = BACKGROUND.exec(lines[0]);
  if (bg) return { label: bg[1], outcome: "background", took: null, id: bg[2], files: [], answer: null, reason: null };
  const m = HEAD.exec(lines[0]);
  if (!m) return null;
  const outcome: AgentOutcome = m[2] ? "finished" : m[3] ? "stopped" : "failed";
  const at = lines.indexOf(ANSWER);
  const head = at < 0 ? lines.slice(1) : lines.slice(1, at);
  const files = head.find((l) => l.startsWith(FILES))?.slice(FILES.length).split(", ").filter(Boolean) ?? [];
  const reason = outcome === "failed" ? (head.find((l) => l.trim() && !l.startsWith(FILES)) ?? null) : null;
  const answer = at < 0 ? null : lines.slice(at + 1).join("\n").trim();
  return { label: m[1], outcome, took: m[5], id: m[6], files, answer: answer && answer !== "(It wrote no answer.)" ? answer : null, reason };
}

/** The one line a finished agent shows in the chat: "Astra made textures/stone.png". */
export function doneLine(r: AgentResultText): string {
  const who = shortName(r.label);
  if (r.outcome === "background") return `Started ${r.label} in the background`;
  if (r.outcome === "stopped") return `Stopped the ${who} agent`;
  if (r.outcome === "failed") return `${who} couldn't finish`;
  if (r.files.length) return `${who} made ${r.files[0]}${r.files.length > 1 ? ` and ${r.files.length - 1} more` : ""}`;
  return `${who} answered`;
}
