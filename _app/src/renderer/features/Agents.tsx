// A chat's agents: a thin bar on the message box while any are running or have just ended,
// and the panel it opens beside the chat, with what each one is doing and what it found.

import { useEffect, useRef, useState } from "react";
import type { AgentDetail, AgentRun, Workflow, WorkflowAgent } from "../../shared/types";
import { Icon, ToolIcon } from "../components/Icon";
import { Button, IconButton, Spinner } from "../components/controls";
import { Markdown } from "../components/Markdown";
import { agentBarText, agentCounts, agentTime, endedWord, orderAgents } from "../lib/agents";
import { api } from "../lib/api";
import { SEP, modelLabel, plural } from "../lib/format";
import { slots } from "../lib/slots";
import { useStore } from "../lib/store";
import { ENGINE_OF, ModelMark, StepRow, companyFor, type Company } from "./AgentCall";
import { clock } from "../../shared/agent-call";
import { stagesOf, wentWrong, workflowLine, workflowStats } from "../lib/workflow";

/** The steps shown until you ask for the earlier ones. */
const RECENT_STEPS = 15;
const READ_EVERY_MS = 1500;

/** Keeps the times moving while something runs. */
function useTicking(on: boolean) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [on]);
}

function Glyph({ status, size = 14 }: { status: AgentRun["status"]; size?: number }) {
  if (status === "running") return <Spinner size={size} />;
  if (status === "finished") return <Icon name="circle-check" size={size} className="agent-ok" />;
  return <Icon name="triangle-alert" size={size} className="agent-warn" />;
}

export function AgentBar({ agents, onOpen, onDismiss }: { agents: AgentRun[]; onOpen: () => void; onDismiss: () => void }) {
  const seen = useStore((s) => s.seenAgents);
  useTicking(agents.some((a) => a.status === "running"));
  const bar = agentBarText(agents, seen, Date.now());
  if (!bar) return null;
  return (
    <div className="agent-bar">
      <button type="button" className="agent-bar-open" aria-label={`See agents: ${bar.title}. ${bar.line}`} onClick={onOpen}>
        <Glyph status={bar.kind === "running" ? "running" : bar.kind === "finished" ? "finished" : "stopped"} />
        <span className="name ellipsis">{bar.title}</span>
        <span className="line ellipsis">{bar.line}</span>
        {bar.time && <span className="when">{bar.time}</span>}
        <Icon name="chevron-right" size={12} className="chev" />
      </button>
      {bar.kind !== "running" && (
        <button type="button" className="agent-bar-close" aria-label="Dismiss" title="Dismiss" onClick={onDismiss}>
          <Icon name="x" size={12} />
        </button>
      )}
    </div>
  );
}

/** Whose model an agent runs on: its own, or (Claude Code's own agents, Codex's) the chat's. */
const markOf = (a: AgentRun, chat: Company): Company => (a.company ?? (a.model ? companyFor(a.model) : chat)) as Company;

/** How long an agent has been at it: a timer while it runs (Figma F2), minutes once it ended. */
const timeOf = (a: AgentRun) => (a.status === "running" && a.company ? clock(Date.now() - a.startedAt) : agentTime((a.endedAt ?? Date.now()) - a.startedAt));

/** Stop, for an agent or a whole workflow. */
function StopButton({ conversationId, id, what }: { conversationId: string; id: string; what: string }) {
  const toast = useStore((s) => s.toast);
  const [stopping, setStopping] = useState(false);
  // A stop that never lands gives the button back.
  useEffect(() => {
    if (!stopping) return;
    const t = setTimeout(() => setStopping(false), 20_000);
    return () => clearTimeout(t);
  }, [stopping]);
  const stop = async () => {
    setStopping(true);
    const ok = await api.chat.stopAgent(conversationId, id).catch(() => false);
    if (!ok) {
      setStopping(false);
      toast({ text: `That ${what} couldn't be stopped`, icon: "alert" });
    }
  };
  return (
    <Button icon="circle-stop" disabled={stopping} onClick={() => void stop()}>
      {stopping ? "Stopping…" : slots.chatHeader ? `Stop the ${what}` : "Stop"}
    </Button>
  );
}

function AgentView({ conversationId, a, onClose, chat, stage }: { conversationId: string; a: AgentRun; onClose?: () => void; chat: Company; /** One of a workflow's: the stage it is in. */ stage?: string }) {
  const toast = useStore((s) => s.toast);
  const running = a.status === "running";
  const [data, setData] = useState<AgentDetail | null>(null);
  const [looked, setLooked] = useState(false);
  const [briefOpen, setBriefOpen] = useState(false);
  const [stepsOpen, setStepsOpen] = useState(false);
  const [allSteps, setAllSteps] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  useTicking(running);

  useEffect(() => {
    let alive = true;
    let reading = false;
    const read = () => {
      if (reading) return; // the last read isn't back yet
      reading = true;
      void api.chat
        .agent(conversationId, a.id)
        .then((d) => {
          if (!alive) return;
          setData(d);
          setLooked(true);
        })
        .catch(() => {})
        .finally(() => (reading = false));
    };
    read();
    // Ended: read once more, for what reached its log last.
    const t = running ? setInterval(read, READ_EVERY_MS) : setTimeout(read, READ_EVERY_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [conversationId, a.id, running]);

  // The newest step stays in view, unless you've scrolled up to read.
  useEffect(() => {
    const el = body.current;
    if (el && running && following.current) el.scrollTop = el.scrollHeight;
  }, [data, running]);

  const report = running ? null : (data?.report ?? null);
  const steps = data?.steps ?? [];
  const shown = allSteps || (!running && stepsOpen) ? steps : steps.slice(-RECENT_STEPS);
  // Counted from its log once read (Claude Code's own count includes its housekeeping).
  const total = data ? data.total : a.steps;
  const earlier = (data?.total ?? 0) - shown.length;
  const showSteps = running || stepsOpen;
  const stats = [stage, a.modelLabel ?? null, running ? null : endedWord(a).split(":")[0], total ? plural(total, "step") : null, timeOf(a)].filter(Boolean).join(SEP);
  const caller = ENGINE_OF[chat];
  const line = running ? a.line : a.status === "failed" ? a.line : null;

  return (
    <>
      <div className="agent-head">
        {a.company ? <ModelMark company={a.company} size={16} /> : onClose && <Glyph status={a.status} size={16} />}
        <div className="agent-names">
          <div className="name">{a.description}</div>
          <div className="stats">{stats}</div>
        </div>
        {running && a.canStop !== false && <StopButton conversationId={conversationId} id={a.id} what="agent" />}
        {report && (
          <IconButton
            icon="copy"
            label="Copy the report"
            onClick={() => {
              void api.app.copyText(report);
              toast({ text: "Copied", icon: "check" });
            }}
          />
        )}
        {onClose && <IconButton icon="x" label="Close (Esc)" onClick={onClose} />}
      </div>
      <div
        className="agent-body scroll"
        ref={body}
        onScroll={(e) => {
          const el = e.currentTarget;
          following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {line && <div className="agent-line selectable">{line}</div>}
        <div className="agent-chips">
          {!running && steps.length > 0 && (
            <button type="button" className="chip" aria-expanded={stepsOpen} onClick={() => setStepsOpen(!stepsOpen)}>
              <Icon name="terminal" size={14} />
              {plural(total, "step")}
              <Icon name={stepsOpen ? "chevron-up" : "chevron-down"} size={12} />
            </button>
          )}
          {data?.brief && (
            <button type="button" className="chip" aria-expanded={briefOpen} onClick={() => setBriefOpen(!briefOpen)}>
              <Icon name="file-text" size={14} />
              {stage !== undefined ? "The brief it was given" : `The brief ${caller} gave it`}
              <Icon name={briefOpen ? "chevron-up" : "chevron-down"} size={12} />
            </button>
          )}
        </div>
        {briefOpen && data?.brief && <div className="agent-brief selectable">{data.brief}</div>}
        {showSteps && (
          <div className="agent-steps">
            {earlier > 0 &&
              (steps.length > shown.length ? (
                <button type="button" className="agent-earlier" onClick={() => setAllSteps(true)}>
                  <Icon name="chevron-up" size={12} />
                  {plural(earlier, "earlier step")}
                </button>
              ) : (
                <div className="agent-earlier">{plural(earlier, "earlier step")}</div>
              ))}
            {shown.map((s) => (
              <StepRow key={s.id} s={s} live={running} />
            ))}
            {running && !steps.length && <div className="agent-earlier">Starting…</div>}
          </div>
        )}
        {report && (
          <div
            className="agent-report selectable"
            onClick={(e) => {
              // A code block's own Copy button, as in the chat.
              const btn = (e.target as HTMLElement).closest("[data-copy]");
              if (!btn) return;
              void api.app.copyText(btn.closest(".code-block")?.querySelector("code")?.textContent ?? "");
              toast({ text: "Copied", icon: "check" });
            }}
          >
            <Markdown text={report} />
          </div>
        )}
        {!running && !report && looked && <div className="agent-line quiet">{a.status === "finished" ? "It finished without writing a report." : "It ended before writing a report."}</div>}
      </div>
    </>
  );
}

/** One of a workflow's agents, as the panel shows any agent (it can't be stopped by itself). */
const asRun = (w: WorkflowAgent): AgentRun => ({
  id: w.id ?? "",
  description: w.label,
  type: null,
  status: w.status === "waiting" ? "running" : w.status,
  line: w.line,
  steps: w.steps,
  startedAt: w.startedAt ?? Date.now(),
  endedAt: w.endedAt,
  model: w.model,
  modelLabel: modelLabel(w.model),
  company: "Anthropic",
  canStop: false,
});

function WorkflowRow({ w, onOpen }: { w: WorkflowAgent; onOpen: () => void }) {
  const a = asRun(w);
  const now = w.status === "waiting" ? "Waiting" : w.status === "running" ? (w.line ?? "Starting") : w.status === "finished" ? (w.steps ? plural(w.steps, "step") : "Finished") : endedWord(a);
  return (
    <button type="button" className="agent-row" disabled={!w.id} onClick={onOpen}>
      <ModelMark company="Anthropic" size={16} />
      <span className="text">
        <span className="name ellipsis">{w.label}</span>
        <span className="sub ellipsis">{[a.modelLabel, now].filter(Boolean).join(SEP)}</span>
      </span>
      {w.status !== "waiting" && <Glyph status={a.status} size={16} />}
      {w.startedAt !== null && <span className="when">{timeOf(a)}</span>}
    </button>
  );
}

/** A workflow: its stages, each with its agents (Figma W1, W3). */
function WorkflowView({ conversationId, a, w, onOpen }: { conversationId: string; a: AgentRun; w: Workflow; onOpen: (index: number) => void }) {
  const running = a.status === "running";
  // Stages you folded or unfolded yourself; the others follow what goes on in them.
  const [mine, setMine] = useState<Record<string, boolean>>({});
  return (
    <>
      <div className="agent-head">
        <div className="agent-names">
          <div className="name">{a.description}</div>
          <div className="stats">{[workflowStats(a), running ? clock(Date.now() - a.startedAt) : timeOf(a)].filter(Boolean).join(SEP)}</div>
        </div>
        {running && a.canStop !== false && <StopButton conversationId={conversationId} id={a.id} what="workflow" />}
      </div>
      {w.about && <div className="agent-line selectable">{w.about}</div>}
      {a.status === "failed" && a.line && <div className="agent-line selectable">{a.line}</div>}
      <div className="agent-divider" />
      <div className="agent-body workflow scroll">
        {stagesOf(w, running).map((s) => {
          const key = String(s.index);
          const open = s.agents.length > 0 && (mine[key] ?? s.open);
          return (
            <div key={key} className="stage">
              <button type="button" className="stage-head" aria-expanded={open} disabled={!s.agents.length} onClick={() => setMine({ ...mine, [key]: !open })}>
                <Icon name={open ? "chevron-down" : "chevron-right"} size={12} className="chev" />
                <span className="name ellipsis">{s.title}</span>
                <span className="counts">{s.counts}</span>
              </button>
              {open && s.agents.map((x) => <WorkflowRow key={x.index} w={x} onOpen={() => onOpen(x.index)} />)}
            </div>
          );
        })}
        {running && !w.agents.length && !w.phases.length && <div className="agent-line quiet">Starting…</div>}
      </div>
    </>
  );
}

export function AgentPanel({ conversationId, agents, selected, onSelect, onClose, chat = "Anthropic" }: { conversationId: string; agents: AgentRun[]; selected: string | null; onSelect: (id: string) => void; onClose: () => void; chat?: Company }) {
  const list = orderAgents(agents);
  const current = list.find((a) => a.id === selected) ?? list[0] ?? null;
  const root = useRef<HTMLElement>(null);
  // One of a workflow's agents, opened over its stages (W2).
  const [opened, setOpened] = useState<{ workflow: string; index: number } | null>(null);
  const w = current?.workflow;
  const inside = w && opened?.workflow === current.id ? (w.agents.find((x) => x.index === opened.index) ?? null) : null;
  const back = () => {
    setOpened(null);
    root.current?.focus();
  };
  useTicking(agents.some((a) => a.status === "running"));
  // Esc closes it from here; in the message box, Esc still belongs to Claude.
  useEffect(() => {
    root.current?.focus();
  }, []);
  return (
    <>
    {slots.chatHeader && <button type="button" className="agent-dim" aria-label="Close" onClick={onClose} />}
    <aside
      className="agent-panel"
      aria-label="Agents"
      tabIndex={-1}
      ref={root}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      {inside && (
        <>
          <div className="agent-panel-head inside">
            <IconButton icon="chevron-left" label="Back to the workflow" onClick={back} />
            <span className="title ellipsis">{current!.description}</span>
            <IconButton icon="x" label="Close (Esc)" onClick={onClose} />
          </div>
          <AgentView key={inside.id ?? inside.index} conversationId={conversationId} a={asRun(inside)} chat={chat} stage={w!.phases.find((p) => p.index === inside.phase)?.title ?? ""} />
        </>
      )}
      {!inside && w && list.length === 1 && (
        <div className="agent-panel-head">
          <span className="title">Workflow</span>
          <span className="counts ellipsis">{current.status[0].toUpperCase() + current.status.slice(1)}</span>
          <IconButton icon="x" label="Close (Esc)" onClick={onClose} />
        </div>
      )}
      {!inside && list.length > 1 && (
        <>
          <div className="agent-panel-head">
            <span className="title">Agents</span>
            <span className="counts ellipsis">{agentCounts(list)}</span>
            <IconButton icon="x" label="Close (Esc)" onClick={onClose} />
          </div>
          <div className="agent-rows scroll">
            {list.map((a) => (
              <button key={a.id} type="button" className={`agent-row${a.id === current?.id ? " selected" : ""}`} aria-current={a.id === current?.id} onClick={() => onSelect(a.id)}>
                {/* The model's mark first; the status glyph sits by the time (Figma: Agent Row with model). */}
                <ModelMark company={markOf(a, chat)} size={16} />
                <span className="text">
                  <span className="name ellipsis">{a.description}</span>
                  <span className="sub ellipsis">{a.workflow ? `Workflow${SEP}${workflowLine(a)}` : [a.modelLabel, a.status === "running" ? (a.line ?? "Starting") : endedWord(a)].filter(Boolean).join(SEP)}</span>
                </span>
                <Glyph status={a.workflow && a.status === "finished" && wentWrong(a) ? "failed" : a.status} size={16} />
                <span className="when">{timeOf(a)}</span>
              </button>
            ))}
          </div>
          <div className="agent-divider" />
        </>
      )}
      {current && w && !inside && <WorkflowView key={current.id} conversationId={conversationId} a={current} w={w} onOpen={(index) => setOpened({ workflow: current.id, index })} />}
      {current && !w && <AgentView key={current.id} conversationId={conversationId} a={current} chat={chat} onClose={list.length > 1 ? undefined : onClose} />}
    </aside>
    </>
  );
}
