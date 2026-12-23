// An agent a chat started on another model (start_agent), in the chat (Figma: "Start agent (for
// review)" F1 and Parts > Agent Card): a live card while the caller waits for it, with its model's
// mark, the task, a timer, its latest step and Stop; then a one-line pill like the other steps
// ("Astra made textures/stone.png · 1m 12s") that opens on what it was asked, did and said.

import { useEffect, useState } from "react";
import type { AgentDetail, AgentRun, AgentStep, ModelChoice, ToolCall } from "../../shared/types";
import { clock, doneLine, readResult, shortName } from "../../shared/agent-call";
import { Icon, ToolIcon } from "../components/Icon";
import { Spinner } from "../components/controls";
import { Markdown } from "../components/Markdown";
import { api } from "../lib/api";
import { SEP, modelLabel } from "../lib/format";
import { useStore } from "../lib/store";

export type Company = "Anthropic" | "OpenAI" | "Google";

/** Whose model, when nothing better is known (a run or the app's lists say it otherwise): OpenAI's ids look like "gpt-…", Google's "gemini-…". */
export const companyFor = (model: string | null | undefined): Company => (/^(gpt|o\d|codex)/i.test(model ?? "") ? "OpenAI" : /^gemini/i.test(model ?? "") ? "Google" : "Anthropic");

/** Each company's mark (an icon name, also its colour class). */
export const LOGO_OF: Record<Company, string> = { Anthropic: "logo-claude", OpenAI: "logo-openai", Google: "logo-gemini" };
/** The program each company's models answer through. */
export const ENGINE_OF: Record<Company, string> = { Anthropic: "Claude", OpenAI: "Codex", Google: "Gemini" };

/** The model's own mark: Claude's in its orange, OpenAI's in the label colour, Gemini's in its blue. */
export function ModelMark({ company, size = 14 }: { company: Company; size?: number }) {
  return <Icon name={LOGO_OF[company]} size={size} className={`model-mark ${LOGO_OF[company]}`} />;
}

/** One step, as the Agents panel shows it. */
export function StepRow({ s, live }: { s: AgentStep; live: boolean }) {
  const working = live && s.pending;
  return (
    <div className={`agent-step${s.error ? " error" : ""}`}>
      {working ? <Spinner size={14} /> : <ToolIcon kind={s.kind} />}
      <span className="verb">{working ? s.verbNow : s.verb}</span>
      <span className="what ellipsis" title={s.what}>
        {s.what}
      </span>
      <span className="took">{working ? "now" : s.seconds !== null ? `${s.seconds} s` : ""}</span>
    </div>
  );
}

/** The app's model lists, read once (for a model's name where only its id was kept). */
let modelList: Promise<ModelChoice[]> | null = null;
function useModel(model: string): { label: string; company: Company } {
  const [list, setList] = useState<ModelChoice[]>([]);
  useEffect(() => {
    modelList ??= api.chat.models().catch(() => []);
    let alive = true;
    void modelList.then((l) => alive && setList(l));
    return () => void (alive = false);
  }, []);
  const hit = list.find((m) => m.value.toLowerCase() === model.toLowerCase()) ?? list.find((m) => m.label === model);
  // The company the app's lists give the model; its name only when the lists don't have it.
  return { label: hit?.label ?? modelLabel(model) ?? model, company: (hit?.company as Company | undefined) ?? companyFor(model) };
}

/** Reads an agent's detail now and then while it is on screen. */
function useAgentDetail(conversationId: string | null, id: string | null, running: boolean): AgentDetail | null {
  const [d, setD] = useState<AgentDetail | null>(null);
  useEffect(() => {
    if (!conversationId || !id) return;
    let alive = true;
    const read = () =>
      void api.chat
        .agent(conversationId, id)
        .then((x) => alive && setD(x))
        .catch(() => {});
    read();
    if (!running) return () => void (alive = false);
    const t = setInterval(read, 1000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [conversationId, id, running]);
  return d;
}

/** The live card, while the caller waits (one per agent, in the order they started). */
export function LiveAgentCard({ conversationId, a }: { conversationId: string; a: AgentRun }) {
  const [, tick] = useState(0);
  const [stopping, setStopping] = useState(false);
  const detail = useAgentDetail(conversationId, a.id, true);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const company = (a.company ?? companyFor(a.model)) as Company;
  const label = a.modelLabel ?? modelLabel(a.model) ?? "an agent";
  const latest = detail?.steps[detail.steps.length - 1] ?? null;
  const stop = async () => {
    setStopping(true);
    const ok = await api.chat.stopAgent(conversationId, a.id).catch(() => false);
    if (!ok) {
      setStopping(false);
      useStore.getState().toast({ text: "That agent couldn't be stopped", icon: "alert" });
    }
  };
  return (
    <div className="agent-card" role="group" aria-label={`Started an agent: ${label}`}>
      <div className="agent-card-head">
        <span className="lead">
          <ModelMark company={company} size={16} />
        </span>
        <div className="text">
          <div className="title ellipsis">
            Started an agent{SEP}
            {label}
          </div>
          <div className="task ellipsis" title={a.prompt ?? a.description}>
            {(a.prompt ?? a.description).split("\n")[0]}
          </div>
        </div>
        <span className="status">
          <Spinner size={14} />
          <span className="word">{stopping ? "Stopping…" : "Working…"}</span>
          {clock(Date.now() - a.startedAt)}
        </span>
        <button type="button" className="btn btn-secondary agent-card-stop" disabled={stopping} onClick={() => void stop()}>
          <Icon name="circle-stop" />
          Stop
        </button>
      </div>
      <div className="agent-card-step">{latest ? <StepRow s={latest} live /> : <div className="agent-step"><Spinner size={14} /><span className="verb">Starting</span><span className="what ellipsis" /><span className="took">now</span></div>}</div>
    </div>
  );
}

/** A start_agent call in the transcript, once it has an answer: the pill, and what it opens on. */
export function AgentPill({ c, conversationId }: { c: ToolCall; conversationId: string | null }) {
  const [open, setOpen] = useState(false);
  const call = c.agent!;
  const read = readResult(call.result);
  // One that never got going (not signed in, not installed) reads as a start that failed.
  const never = read?.outcome === "failed" && /^Couldn't start /.test(read.reason ?? "");
  const r = never ? null : read;
  // The model that ended it (one at its usage limit hands its task to another company's).
  const known = useModel(r?.label ?? call.model);
  const company = known.company;
  const named = known.label;
  const label = r?.label ?? (call.model ? named : "an agent");
  // Never started (turned off, not signed in, said no, ...): the reason, after a warning sign.
  const why = never ? (read?.reason ?? "") : (call.result ?? "").split("\n")[0];
  const refusal = !r ? why.replace(/^Couldn't start [^:]+: /, "").split(/\.(?:\s|$)/)[0] || null : null;
  const line = r ? [doneLine(r), r.outcome === "background" ? null : r.took, r.outcome === "stopped" ? (r.files.length ? `kept ${r.files.length} file${r.files.length === 1 ? "" : "s"}` : "nothing was saved") : null].filter(Boolean).join(SEP) : `Couldn't start ${label}${refusal ? `${SEP}${refusal}` : ""}`;
  const detail = useAgentDetail(open ? conversationId : null, open ? (r?.id ?? null) : null, false);
  return (
    <div className={`tools agent-pill${open ? " open" : ""}`}>
      <button type="button" className="tools-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        {r ? <ModelMark company={company} /> : <Icon name="triangle-alert" size={14} className="agent-warn" />}
        <span className="ellipsis">{line}</span>
        <Icon name="chevron-right" size={12} className="chev" />
      </button>
      {open && (
        <div className="agent-pill-body">
          <div className="agent-step">
            <Icon name="message-square" size={14} />
            <span className="verb">Asked</span>
            <span className="what ellipsis" title={call.prompt}>
              {call.prompt.split("\n")[0]}
            </span>
          </div>
          {(detail?.steps ?? []).map((s) => (
            <StepRow key={s.id} s={s} live={false} />
          ))}
          {!detail?.steps.length && r?.files.map((f) => (
            <div className="agent-step" key={f}>
              <Icon name="pencil" size={14} />
              <span className="verb">Wrote</span>
              <span className="what ellipsis">{f}</span>
            </div>
          ))}
          {r?.answer && (
            <div className="agent-pill-answer selectable">
              <div className="who">
                <ModelMark company={company} size={12} />
                {`${shortName(label)}'s answer`}
              </div>
              <Markdown text={r.answer} />
            </div>
          )}
          {!r && call.result && <div className="agent-pill-answer selectable">{call.result}</div>}
        </div>
      )}
    </div>
  );
}
