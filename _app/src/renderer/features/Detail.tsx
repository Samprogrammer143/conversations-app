import { ProjectCard } from "./setup/Projects";
import { AgentBar, AgentPanel } from "./Agents";
import { agentKey, agentToOpen } from "../lib/agents";
import { useEffect, useRef, useState } from "react";
import { useLeaving } from "../lib/motion";
import type { AgentRun, ChatStatus, ClaudeQuestion, ComposerPrefs, Effort, ModelChoice, PermissionRequest, SlashCommandInfo } from "../../shared/types";
import { Icon } from "../components/Icon";
import { Button, GlassCircle, IconButton, Spinner, Toggle, ToolbarButton } from "../components/controls";
import { api } from "../lib/api";
import { openProjectFolder, showProjectFolder } from "./Projects";
import { sentLabel, useStore } from "../lib/store";
import { SEP, modelLabel } from "../lib/format";
import { matchCommands, typedInFull } from "../lib/commands";
import { AttachChips } from "../components/AttachChips";
import { fitPicked, readImage, type Pending } from "../lib/images";
import { ctrlLabel, keyLabel, mod } from "../lib/keys";
import { pcWord } from "../lib/platform";
import { SentBubble, Transcript } from "./Transcript";
import { ChatAppCard } from "./AppCards";
import { PhoneChatCard, usePhoneOffer } from "./PhoneApp";
import { ResumeBanner, useResume } from "./Resume";
import { GoalBar } from "./Goal";
import { McpPanel } from "./McpPanel";
import { copyMark, OwnCopyBar, useOwnCopy } from "./OwnCopy";
import { BrowserChip, BrowserPane } from "./Browser";
import { signInWorkspace } from "./Workspaces";
import { slots } from "../lib/slots";
import { ConfirmSheet, type Confirm } from "../components/ConfirmSheet";
import { ENGINE_OF, LiveAgentCard, ModelMark, companyFor } from "./AgentCall";
import { ServerBanner } from "./Servers";
import { ChatNotice, FollowButton } from "./People";
import { clock } from "../../shared/agent-call";
import { LOGO, allMenu, companyOfId, cycleList, DEFAULT_MODEL, isChosen, nextInCycle, parseModel, shortMenu, type Company } from "../lib/models";

const BYPASS = "bypassPermissions";
const MODES: { value: string; label: string; icon: string; hint: string; danger?: boolean }[] = [
  { value: "default", label: "Ask first", icon: "shield-check", hint: "Asks before each tool runs" },
  { value: "acceptEdits", label: "Accept edits", icon: "pencil", hint: "Edits go ahead; commands still ask" },
  { value: "auto", label: "Auto", icon: "zap", hint: "Claude Code decides what is safe; you are asked otherwise" },
  { value: "plan", label: "Plan only", icon: "list-filter", hint: "Thinks and proposes; changes nothing" },
  { value: BYPASS, label: "Bypass permissions", icon: "triangle-alert", hint: "Never asks; anything can run", danger: true },
];
/** Before a chat stops asking: the same warning as No restrictions for the browser. */
const bypassConfirm = (place: string, onServer: boolean): Confirm => ({
  title: "Stop asking in this chat?",
  why: "Not recommended. Commands, file changes and connected tools run without asking you, including ones that delete files or can't be undone. A web page or file the model reads could trick it into running something.",
  box: `Only this chat, and the agents it starts, until you pick another mode.${onServer ? " On your server it goes on without asking while Pigeon is closed or can't reach it, also if you switch back meanwhile." : ""} The built-in browser still asks before paying, buying or deleting.`,
  agree: `I understand the model can change or delete anything on ${place} without asking me, and that this is my responsibility.`,
  confirm: "Bypass permissions",
  keep: "Keep asking",
  danger: true,
});

const EFFORTS: { value: Effort; label: string; hint: string }[] = [
  { value: "low", label: "Low", hint: "Quickest answers, least thinking" },
  { value: "medium", label: "Medium", hint: "Balanced for everyday work" },
  { value: "high", label: "High", hint: "Thinks things through" },
  { value: "xhigh", label: "Extra high", hint: "Deeper thinking for hard problems" },
  { value: "max", label: "Max", hint: "As much as the model allows; this session only" },
];

/** The slash-command menu: shown while the message is "/" plus a partial name. */
function SlashMenu({ items, active, onPick, onHover }: { items: SlashCommandInfo[]; active: number; onPick: (c: SlashCommandInfo) => void; onHover: (i: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active]);
  return (
    <div className="slash-menu scroll" role="listbox" aria-label="Commands and skills" ref={ref}>
      {items.length === 0 ? (
        <div className="slash-empty">No command or skill by that name</div>
      ) : (
        items.map((c, i) => (
          <button
            key={c.name}
            type="button"
            role="option"
            aria-selected={i === active}
            data-active={i === active}
            className="slash-item"
            onMouseEnter={() => onHover(i)}
            onMouseDown={(e) => {
              e.preventDefault();
              onPick(c);
            }}
          >
            <span className="slash-name">
              /{c.name}
              {c.argumentHint ? <span className="slash-args"> {c.argumentHint}</span> : null}
            </span>
            <span className="slash-desc ellipsis">{c.description}</span>
            {!c.builtin && <span className="slash-kind">Skill</span>}
          </button>
        ))
      )}
    </div>
  );
}

/** Images attached and not sent yet, per chat, while the app runs (too big to keep on disk). */
const pendingImages = new Map<string, Pending[]>();

/** Where the composer keeps a chat's draft and choices: the conversation, or the new chat's folder or project. */
export function composerKey(id: string | null, projectId: string | null, folder: string | null): string {
  return id ?? `new:${folder ?? projectId ?? "home"}`;
}

// Shown before a session has reported the models this account can use.
// Shown only until Claude Code has said which models this account has (a few seconds after the app starts).
const FALLBACK_MODELS: ModelChoice[] = [
  { value: "opus", label: "Opus", hint: "", current: true },
  { value: "sonnet", label: "Sonnet", hint: "", current: true },
  { value: "haiku", label: "Haiku", hint: "", current: true },
];

/** "1.2k" style token counts, as Claude Code shows them. */
const tokens = (n: number) => (n < 1000 ? `${n}` : `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`);

const BUSY = ["starting", "thinking", "running-tool", "writing", "waiting-approval"];

const NO_AGENTS: AgentRun[] = [];
/** How wide the chat's pane must be for the agent panel to sit beside the chat rather than over it. */
const AGENTS_BESIDE_FROM = 780;

/** A chat's live status, and whether it has been heard yet (none until it has: not "nothing running"). */
function useChatStatus(id: string | null): [ChatStatus | null, boolean] {
  // (With the chat it is of: the first drawing of another chat must not have this one's words.)
  const [heard, setHeard] = useState<{ id: string; status: ChatStatus | null } | null>(null);
  useEffect(() => {
    setHeard(null);
    if (!id) return;
    let gone = false;
    const read = () =>
      void api.chat.status(id).then((status) => {
        if (!gone) setHeard({ id, status });
      });
    read();
    // The phone after a gap in its connection (live updates may have been missed): read again.
    window.addEventListener("app:resync-chat", read);
    const off = api.on("chat-status", (s) => {
      if (s.conversationId === id) setHeard({ id, status: s });
    });
    return () => {
      gone = true;
      window.removeEventListener("app:resync-chat", read);
      off();
    };
  }, [id]);
  return heard && heard.id === id ? [heard.status, true] : [null, false];
}

/**
 * Moves focus to the card's default button, unless you are typing somewhere or
 * the card is out of sight: a key press must never answer a request you can't see.
 */
function focusCard(card: HTMLElement | null, destructive: boolean) {
  const typing = document.activeElement?.closest("textarea, input, [contenteditable], .agent-panel");
  // Alert mode just brought this chat forward: you may still be typing, so no button gets the keys.
  if (!card || typing || Date.now() < useStore.getState().alertGuardUntil) return;
  const r = card.getBoundingClientRect();
  const composerTop = document.querySelector(".detail .composer-wrap")?.getBoundingClientRect().top ?? window.innerHeight;
  if (r.top < 0 || r.bottom > composerTop + 24) return;
  card.querySelector<HTMLButtonElement>(destructive ? "button[data-deny]" : "button[data-allow]")?.focus({ preventScroll: true });
}

function PermissionCard({ p }: { p: PermissionRequest }) {
  const ref = useRef<HTMLDivElement>(null);
  const deny = useRef<HTMLButtonElement>(null);
  const allow = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // Destructive requests open on Deny, and nothing approves on a single stray
    // key. A card never takes focus from the composer while you type.
    focusCard(ref.current, p.destructive);
  }, [p.requestId, p.destructive]);
  const respond = (d: "allow" | "allow-always" | "deny") => void api.chat.respond(p.requestId, d);
  // Starting another model (Figma F4): Deny, Always allow in this chat, Allow once.
  const startsAgent = p.toolName === "StartAgent";
  return (
    <div
      ref={ref}
      className={`permission${p.destructive ? " destructive" : ""}${startsAgent ? " start-agent" : ""}`}
      role="alertdialog"
      aria-label={p.title}
      onKeyDown={(e) => {
        if (e.key === "Escape") respond("deny");
        if (e.key === "Enter" && mod(e) && p.destructive) {
          e.preventDefault();
          respond("allow");
        }
      }}
    >
      <div className="head">
        <span className="lead">
          {p.mark && !p.destructive ? <ModelMark company={p.mark} size={16} /> : <Icon name={p.destructive ? "triangle-alert" : "shield-check"} />}
        </span>
        <div>
          <div className="title">{p.title}</div>
          <div className="context">{p.context.split("  ·  ").join(SEP)}</div>
        </div>
      </div>
      {p.body && <pre className="command">{p.body}</pre>}
      {p.consequence && <div className="reason">{p.consequence}</div>}
      <div className="actions">
        <span className="hint">{p.destructive ? `Enter to deny${SEP}${keyLabel("Ctrl+Enter")} to allow` : `Enter to allow${SEP}Esc to deny`}</span>
        {startsAgent && (
          <button type="button" data-deny className="btn btn-secondary" onClick={() => respond("deny")}>
            Deny
          </button>
        )}
        {p.allowAlways && !p.destructive && (
          <Button kind={startsAgent ? "secondary" : "plain"} onClick={() => respond("allow-always")}>
            {startsAgent ? "Always allow in this chat" : "Always allow"}
          </Button>
        )}
        {p.destructive ? (
          <>
            <Button kind="danger" onClick={() => respond("allow")}>
              Allow once
            </Button>
            <button ref={deny} type="button" data-deny className="btn btn-primary" onClick={() => respond("deny")}>
              Deny
            </button>
          </>
        ) : (
          <>
            {!startsAgent && (
              <button ref={deny} type="button" data-deny className="btn btn-secondary" onClick={() => respond("deny")}>
                Deny
              </button>
            )}
            <button ref={allow} type="button" data-allow className="btn btn-primary" onClick={() => respond("allow")}>
              Allow once
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Claude's questions (AskUserQuestion), as Claude Code's own prompt asks them: pick an
 * option (or several), or write your own answer; then Send. Skip lets Claude carry on.
 */
function QuestionCard({ p }: { p: PermissionRequest }) {
  const questions = p.questions ?? [];
  const ref = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [other, setOther] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  useEffect(() => {
    setPicked({});
    setOther({});
    setSending(false);
    focusCard(ref.current, false);
  }, [p.requestId]);
  const answerOf = (q: ClaudeQuestion) => [...(picked[q.question] ?? []), ...(other[q.question]?.trim() ? [other[q.question].trim()] : [])].join(", ");
  const ready = questions.every((q) => answerOf(q));
  const pick = (q: ClaudeQuestion, label: string) => {
    // One answer to a pick-one question: choosing an option replaces anything written.
    if (!q.multiSelect) setOther((s) => ({ ...s, [q.question]: "" }));
    setPicked((s) => {
      const now = s[q.question] ?? [];
      if (!q.multiSelect) return { ...s, [q.question]: now[0] === label ? [] : [label] };
      return { ...s, [q.question]: now.includes(label) ? now.filter((x) => x !== label) : [...now, label] };
    });
  };
  const touched = questions.some((q) => answerOf(q));
  const send = async () => {
    if (sending) return;
    if (!ready) {
      // Something is still unanswered: go to it.
      const i = questions.findIndex((q) => !answerOf(q));
      ref.current?.querySelectorAll<HTMLElement>(".q")[i]?.querySelector<HTMLElement>(".q-option, .q-other")?.focus();
      return;
    }
    setSending(true);
    const ok = await api.chat.answer(p.requestId, Object.fromEntries(questions.map((q) => [q.question, answerOf(q)])));
    if (!ok) {
      setSending(false);
      useStore.getState().toast({ text: "Claude stopped waiting for that answer", icon: "alert" });
    }
  };
  const skip = () => void api.chat.respond(p.requestId, "deny");
  return (
    <div
      ref={ref}
      className="permission question"
      role="dialog"
      aria-label={p.title}
      onKeyDown={(e) => {
        // Esc skips only before anything is chosen: a stray key never throws answers away.
        if (e.key === "Escape" && !(e.target instanceof HTMLInputElement) && !touched) skip();
        if (e.key === "Enter" && mod(e)) {
          e.preventDefault();
          void send();
        }
      }}
    >
      <div className="head">
        <span className="lead">
          <Icon name="message-square" />
        </span>
        <div>
          <div className="title">{p.title}</div>
          <div className="context">{p.context.split("  ·  ").join(SEP)}</div>
        </div>
      </div>
      {questions.map((q, qi) => {
        const mine = picked[q.question] ?? [];
        const labelId = `${p.requestId}-q${qi}`;
        const preview = q.options.find((o) => mine.includes(o.label) && o.preview)?.preview;
        return (
          <fieldset className="q" key={q.question}>
            <legend>
              {q.header && <span className="q-chip">{q.header}</span>}
              <span className="q-text" id={labelId}>
                {q.question.trim()}
              </span>
              {q.multiSelect && <span className="q-hint">Pick any that apply</span>}
            </legend>
            <div className="q-options" role={q.multiSelect ? "group" : "radiogroup"} aria-labelledby={labelId}>
              {q.options.map((o, oi) => (
                <button
                  key={o.label}
                  type="button"
                  role={q.multiSelect ? "checkbox" : "radio"}
                  aria-checked={mine.includes(o.label)}
                  className="q-option"
                  data-allow={qi === 0 && oi === 0 ? "" : undefined}
                  onClick={() => pick(q, o.label)}
                >
                  <span className={`q-mark${q.multiSelect ? " box" : ""}`} aria-hidden>
                    {mine.includes(o.label) && <Icon name="check" size={11} strokeWidth={2.5} />}
                  </span>
                  <span className="q-option-text">
                    <span className="q-label">{o.label}</span>
                    {o.description && <span className="q-desc">{o.description}</span>}
                  </span>
                </button>
              ))}
            </div>
            <input
                className="q-other"
                type="text"
                placeholder={q.options.length ? "Or write your own answer" : "Your answer"}
                aria-label={`Your own answer to: ${q.question}`}
                value={other[q.question] ?? ""}
                onChange={(e) => {
                  const v = e.target.value;
                  setOther((s) => ({ ...s, [q.question]: v }));
                  // A written answer replaces a single choice.
                  if (!q.multiSelect && v.trim()) setPicked((s) => ({ ...s, [q.question]: [] }));
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !mod(e)) {
                    e.preventDefault();
                    void send();
                  }
                }}
              />
            {preview && <pre className="command">{preview}</pre>}
          </fieldset>
        );
      })}
      <div className="actions">
        <span className="hint">{touched ? `${keyLabel("Ctrl+Enter")} to send` : `${keyLabel("Ctrl+Enter")} to send${SEP}Esc to skip`}</span>
        <Button kind="plain" onClick={skip}>
          Skip
        </Button>
        <button type="button" className="btn btn-primary" disabled={!ready || sending} onClick={() => void send()}>
          {sending ? <Spinner size={14} /> : null}
          {questions.length > 1 ? "Send answers" : "Send answer"}
        </button>
      </div>
    </div>
  );
}

function Activity({ s }: { s: ChatStatus }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const t0 = Date.now();
    setElapsed(0);
    const timer = window.setInterval(() => setElapsed(Math.round((Date.now() - t0) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [s.state, s.activity]);
  if (s.state === "waiting-approval")
    return (
      <button
        type="button"
        className="activity link"
        role="status"
        title="Show the request"
        onClick={() => {
          // The card is the last thing in the conversation, just above the composer.
          const transcript = document.querySelector<HTMLElement>(".detail .transcript");
          if (transcript) transcript.scrollTop = transcript.scrollHeight;
          const tail = document.getElementById("transcript-tail");
          focusCard(tail?.querySelector<HTMLElement>(".permission") ?? null, !!s.permission?.destructive);
        }}
      >
        <Icon name={s.permission?.questions ? "message-square" : "shield-alert"} size={14} className="warn" />
        <span className="label">{s.permission?.questions ? "Waiting for your answer" : "Waiting for your approval"}</span>
      </button>
    );
  if (!["thinking", "running-tool", "writing", "starting"].includes(s.state)) return null;
  // Waiting for an agent on another model (Figma F1): its mark, how long, and Esc stops it.
  const waitingFor = s.activity?.startsWith("Waiting for ") ? (s.agents ?? []).filter((a) => a.type === "start_agent" && a.status === "running" && a.wait !== false) : [];
  if (waitingFor.length) {
    const first = waitingFor[0];
    return (
      <div className="activity" role="status">
        <ModelMark company={first.company ?? companyFor(first.model)} size={14} />
        <span className="label">{waitingFor.length > 1 ? `Waiting for ${waitingFor.length} agents` : `Waiting for ${first.modelLabel ?? first.model ?? "an agent"}`}</span>
        <span>{clock(Date.now() - Math.min(...waitingFor.map((a) => a.startedAt)))}</span>
        <span>{waitingFor.length > 1 ? "Esc to stop both" : "Esc to stop"}</span>
      </div>
    );
  }
  return (
    <div className="activity" role="status">
      <Icon name={s.state === "running-tool" ? "terminal" : "x-sparkle-fill"} size={14} className={s.state === "running-tool" ? "" : "pulse"} />
      <span className="label">{s.activity ?? (s.state === "starting" ? "Starting" : s.state === "writing" ? "Writing" : "Thinking")}</span>
      <span>{elapsed} s</span>
      {s.turnTokens ? <span className="tokens">↓ {tokens(s.turnTokens)} tokens</span> : null}
      <span>Esc to interrupt</span>
      {s.queued.length > 0 && <span>· {s.queued.length} waiting</span>}
    </div>
  );
}

/** A pick-one menu above a composer chip: the model, or the permission mode. */
function ChoiceMenu({ items, value, onPick, onClose, anchor, title, sub }: { /** On a phone it is a sheet: what it asks. */ title?: string; sub?: string; items: { value: string; label: string; icon?: string; hint?: string; heading?: string; disabled?: boolean; danger?: boolean }[]; value: string | null; onPick: (v: string) => void; onClose: () => void; anchor: DOMRect }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", esc);
    };
  }, [onClose]);
  // Opens upwards from the chip, and scrolls if it is taller than the room above it.
  const maxH = Math.max(160, anchor.top - 16);
  return (
    <div className="menu choice scroll" role="menu" ref={ref} style={{ left: anchor.left, bottom: window.innerHeight - anchor.top + 8, maxHeight: maxH }}>
      {title && ChatHeader && (
        <div className="menu-title">
          {title}
          {sub && <span>{sub}</span>}
        </div>
      )}
      {items.map((m) => [
        m.heading ? (
          <div key={`h-${m.value}`} className="menu-heading">
            {m.heading}
          </div>
        ) : null,
        <button
          key={m.value}
          type="button"
          role="menuitemradio"
          aria-checked={m.value === value}
          aria-disabled={m.disabled || undefined}
          disabled={m.disabled}
          className={`menu-item${m.hint ? " two-line" : ""}${m.danger ? " danger" : ""}`}
          onClick={() => {
            onPick(m.value);
            onClose();
          }}
        >
          <Icon name={m.value === value && !ChatHeader ? "check" : m.icon ?? "sparkle"} />
          <span className="text">
            <span>{m.label}</span>
            {m.hint && <span className="hint">{m.hint}</span>}
          </span>
          {ChatHeader && m.value === value && <Icon name="check" className="picked" />}
        </button>,
      ])}
    </div>
  );
}



/**
 * The model menu (Figma: "Codex (for review)" C2): each company's top three families grouped by
 * ability, with the company under each name, then All models, which lists every version in the
 * same groups on one line each, with a Back row.
 */
/** Whose model a value is, from the menu's list or from the id itself ("Default" is Claude's). */
function companyOfValue(v: string, models: ModelChoice[]): Company {
  const m = models.find((x) => x.value === v);
  const p = m ? parseModel(m) : null;
  if (p) return p.company;
  return companyOfId(v);
}

function ModelMenu({ models, value, onPick, onClose, anchor }: { models: ModelChoice[]; value: string | null; onPick: (v: string) => void; onClose: () => void; anchor: DOMRect }) {
  const ref = useRef<HTMLDivElement>(null);
  const [all, setAll] = useState(false);
  // Moving between the two lists puts focus on the new list's first row (the old row is gone).
  const switched = useRef(false);
  useEffect(() => {
    if (!switched.current) return;
    switched.current = false;
    ref.current?.querySelector<HTMLElement>(".menu-item")?.focus();
  }, [all]);
  const show = (v: boolean) => {
    switched.current = true;
    setAll(v);
  };
  useEffect(() => {
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    // Caught before the message box sees it: in All models, Esc goes back to the short list
    // first, wherever focus is; a second Esc closes the menu.
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Only while focus is in the menu or the message box (or nowhere): anything else open keeps its Esc.
      const a = document.activeElement;
      if (a && a !== document.body && !ref.current?.contains(a) && !a.closest(".composer")) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (all) show(false);
      else onClose();
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc, true);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", esc, true);
    };
  }, [onClose, all]);
  const pick = (v: string) => {
    onPick(v);
    onClose();
  };
  const chosen = (m: ModelChoice) => isChosen(m, value, models);
  const groups = all ? allMenu(models) : shortMenu(models);
  const fallback = models.find((m) => m.value === DEFAULT_MODEL);
  // Below the window's title bar (52 px), which takes the pointer: a long list scrolls instead.
  const maxH = Math.max(160, anchor.top - 68);
  const plainRow = (m: ModelChoice) => (
    <button key={m.value} type="button" role="menuitemradio" aria-checked={chosen(m)} className="menu-item plain" onClick={() => pick(m.value)}>
      <span className="text">{m.label}</span>
      {chosen(m) && <Icon name="check" className="trail" />}
    </button>
  );
  return (
    <div className="menu choice model-menu scroll" role="menu" aria-label={all ? "All models" : "Model"} ref={ref} style={{ left: anchor.left, bottom: window.innerHeight - anchor.top + 8, maxHeight: maxH }}>
      {all && (
        <>
          <button type="button" role="menuitem" className="menu-item" onClick={() => show(false)}>
            <Icon name="corner-down-left" />
            <span>Back</span>
          </button>
          <div className="menu-sep" />
          {fallback && plainRow(fallback)}
        </>
      )}
      {groups.map((g, gi) => [
        (gi > 0 || (all && fallback)) && <div key={`s-${g.tier}`} className="menu-sep" />,
        <div key={`h-${g.tier}`} className="menu-heading">
          {g.tier}
        </div>,
        ...g.models.map((m) =>
          all ? (
            plainRow(m)
          ) : (
            <button key={m.value} type="button" role="menuitemradio" aria-checked={chosen(m)} className="menu-item two-line" onClick={() => pick(m.value)}>
              <Icon name={chosen(m) ? "check" : LOGO[m.company]} className={chosen(m) ? "" : `logo ${LOGO[m.company]}`} />
              <span className="text">
                <span>{m.label}</span>
                <span className="hint">{m.company}</span>
              </span>
            </button>
          ),
        ),
      ])}
      {!all && (
        <>
          {groups.length > 0 && <div className="menu-sep" />}
          <button type="button" role="menuitem" className="menu-item" onClick={() => show(true)}>
            <Icon name="layers" />
            <span>All models</span>
            <Icon name="chevron-right" className="trail" />
          </button>
          {/* Both companies in the list: choosing the other one hands it this chat. */}
          {new Set(groups.flatMap((g) => g.models.map((m) => m.company))).size > 1 && (
            <>
              <div className="menu-sep" />
              <div className="menu-note">Switching hands this whole chat to the other model. Your files stay as they are.</div>
            </>
          )}
        </>
      )}
    </div>
  );
}

/** The models Claude Code offers, asked once per window and kept. */
let modelCache: ModelChoice[] | null = null;
const NO_MODELS: ModelChoice[] = [];
function useModels(open: boolean, claude: boolean) {
  const [models, setModels] = useState<ModelChoice[]>(modelCache ?? (claude ? FALLBACK_MODELS : NO_MODELS));
  useEffect(() => {
    void api.chat.models().then((m) => {
      if (m.length) {
        modelCache = m;
        setModels(m);
      }
    });
  }, [open, claude]);
  return models;
}

/** "38%" inside a small ring, like the context meter in the Claude app. */
function ContextRing({ percent }: { percent: number }) {
  const r = 6.5;
  const c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(100, percent));
  return (
    <span className="context-ring" title={`${p}% of the context window used`}>
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
        <circle cx="8" cy="8" r={r} fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2" />
        <circle cx="8" cy="8" r={r} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeDasharray={`${(c * p) / 100} ${c}`} transform="rotate(-90 8 8)" className={p >= 90 ? "hot" : p >= 70 ? "warm" : ""} />
      </svg>
      <span>{p}%</span>
    </span>
  );
}

/** The phone's "Sends to" chip (empty on the desktop). */
const { chatHeader: ChatHeader, chatBar: ChatBar, draftHeader: DraftHeader, draftBody: DraftBody } = slots;

function Composer({
  id,
  projectId,
  folder = null,
  status,
  onSent,
  onSending,
  first = false,
  lastModel,
  savedContextPercent = null,
  onNewChatHere,
  replying = false,
  theirs = null,
}: {
  id: string | null;
  projectId?: string | null;
  /** A new chat in a folder you picked, rather than a known project. */
  folder?: string | null;
  status: ChatStatus | null;
  onSent?: (conversationId: string) => void;
  /** A new chat's first message, from the moment you send it (null: it couldn't be sent, and is back in the box). */
  onSending?: (shown: string | null) => void;
  /** The first chat of a project just made or opened. */
  first?: boolean;
  lastModel?: string | null;
  /** From the transcript, for a conversation that isn't running here. */
  savedContextPercent?: number | null;
  /** /clear: a fresh chat in this conversation's folder (the previous one stays in the list). */
  onNewChatHere?: (text: string) => void;
  /** Someone else is replying: you can write, and send when they're done. */
  replying?: boolean;
  /** Whose chat it is, before your first reply in someone else's. */
  theirs?: string | null;
}) {
  // Everything below is kept per chat: the conversation, or the new chat's folder.
  const key = composerKey(id, projectId ?? null, folder);
  const [text, setTextState] = useState(() => useStore.getState().composer.drafts[key] ?? "");
  const defaultMode = useStore((s) => s.settings?.defaultPermissionMode ?? "default");
  /** (Until the app says otherwise, it's here. A server has its own.) */
  const onServer = useStore((s) => (id ? !!s.detail?.row.server : !!s.sidebar?.projects.find((p) => p.id === projectId)?.server));
  const claudeHere = useStore((s) => s.info?.claude.found !== false) || onServer;
  const prefs = useStore((s) => s.composer.prefs[key]);
  const setPrefs = useStore((s) => s.setPrefs);
  const setDraft = useStore((s) => s.setDraft);
  const [menu, setMenu] = useState<{ kind: "model" | "mode" | "effort" | "works" | "handover"; at: DOMRect } | null>(null);
  const mode = prefs?.mode ?? null;
  /** The chat being asked about before it stops asking (its key). */
  const [askBypass, setAskBypass] = useState<string | null>(null);
  useEffect(() => setAskBypass(null), [key]);
  const pickMode = (v: string) => {
    setPrefs(key, { mode: v as ComposerPrefs["mode"] });
    if (id) void api.chat.setPermissionMode(id, v);
  };
  const models = useModels(menu?.kind === "model", claudeHere);
  // Without Claude Code, a new chat starts on the first model there is.
  const model = prefs?.model ?? (!id && !claudeHere ? (cycleList(models)[0]?.value ?? null) : null);
  const effort = prefs?.effort ?? null;
  // Switching to another company's model with Settings > Chats on Ask each time: how this switch hands over (for the next message).
  const handoffNext = useRef<boolean | undefined>(undefined);
  // A choice made for one chat never carries into another.
  useEffect(() => {
    handoffNext.current = undefined;
  }, [id]);
  const switchHandover = useStore((s) => s.settings?.switchHandover ?? "whole");
  // Read for a send; cleared once one goes through (a send that fails keeps the choice for the next try).
  const takeHandoff = () => handoffNext.current;
  // A new chat works in this folder or in its own copy (a git worktree), when the project can have one.
  const [copyOk, setCopyOk] = useState<{ ok: boolean; err?: string } | null>(null);
  useEffect(() => {
    setCopyOk(null);
    if (id) return;
    let live = true;
    void api.copy.can(projectId ?? null, folder).then((r) => live && setCopyOk(r), () => live && setCopyOk({ ok: false }));
    return () => {
      live = false;
    };
  }, [id, projectId, folder]);
  const ownCopy = !id && !!prefs?.ownCopy && !!copyOk?.ok;
  // Persistent mode: on for this chat's next messages until turned off (Codex models only).
  const persistent = !!prefs?.persistent;
  const placeName = folder ? folder.split(/[\\/]/).filter(Boolean).pop() : (projectId ?? "").replace(/^folder:/, "").split("/").pop() || "the project";
  /** The chat (composer key) the /mcp panel was opened for: it never shows for another one. */
  const [mcpFor, setMcpFor] = useState<string | null>(null);
  /** Opens a composer chip's menu as if it was clicked (/model and /effort typed on their own). */
  const openChipMenu = (kind: "model" | "effort"): boolean => {
    const chip = ref.current?.closest(".composer")?.querySelector<HTMLElement>(kind === "model" ? 'button[aria-label="Model"]' : 'button[aria-label^="Effort"]');
    if (chip) setMenu({ kind, at: chip.getBoundingClientRect() });
    return !!chip;
  };
  const [commands, setCommands] = useState<SlashCommandInfo[] | null>(null);
  const [slashActive, setSlashActive] = useState(0);
  const [slashClosed, setSlashClosed] = useState(false);
  const [sending, setSending] = useState(false);
  // A "!" command running for this chat, wherever it was started from.
  const shellRunning = useStore((s) => !!s.runningShells[key]);
  const setShellRunning = useStore((s) => s.setShellRunning);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [pending, setPending] = useState<Pending[]>([]);
  const [dragging, setDragging] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const toast = useStore((s) => s.toast);
  const noteSent = useStore((s) => s.noteSent);
  const keyRef = useRef(key);
  const textRef = useRef(text);
  const pendingRef = useRef(pending);
  pendingRef.current = pending;

  /** Changes the message and keeps it for this chat, so it is still there when you come back. */
  const setText = (next: string | ((prev: string) => string)) => {
    const value = typeof next === "function" ? next(textRef.current) : next;
    textRef.current = value;
    setTextState(value);
    setDraft(keyRef.current, value);
  };

  // Another chat: its own message and images come back, and this one's are kept.
  useEffect(() => {
    keyRef.current = key;
    const saved = useStore.getState().composer.drafts[key] ?? "";
    textRef.current = saved;
    setTextState(saved);
    setPending(pendingImages.get(key) ?? []);
    setMenu(null);
    setMcpFor(null);
    return () => {
      if (pendingRef.current.length) pendingImages.set(key, pendingRef.current);
      else pendingImages.delete(key);
    };
  }, [key]);

  // Messages Claude never read, handed back: their words are in this chat's draft, their images come here.
  const returned = useStore((s) => s.returned[key]);
  useEffect(() => {
    if (!returned) return;
    const saved = useStore.getState().composer.drafts[key] ?? "";
    textRef.current = saved;
    setTextState(saved);
    if (returned.images.length) setPending((prev) => [...returned.images.map((a, i) => ({ ...a, name: a.name || "Image", key: `back-${returned.seq}-${i}` })), ...prev].slice(0, 10));
    useStore.getState().consumeReturned(key);
  }, [key, returned?.seq]); // eslint-disable-line react-hooks/exhaustive-deps

  const addFiles = async (files: FileList | File[]) => {
    const list = [...files];
    const read = await Promise.all(list.map(readImage));
    const ok = read.filter((p): p is Pending => !!p);
    const skipped = list.length - ok.length;
    if (ok.length) setPending((prev) => [...prev, ...ok].slice(0, 10));
    if (skipped) toast({ text: skipped === list.length ? "Only PNG, JPEG, GIF or WebP images can be attached" : `${skipped} of them couldn't be attached (images only)`, icon: "alert" });
  };
  const pick = async () => {
    const r = await api.app.pickFiles();
    const picked = await fitPicked(r.images);
    if (picked.lost) toast({ text: "An image couldn't be made small enough to attach", icon: "alert" });
    if (picked.images.length) setPending((prev) => [...prev, ...picked.images].slice(0, 10));
    // Other files are handed to Claude by path, which it can read in the project.
    if (r.paths.length) setText((t) => `${t.trimEnd()}${t.trim() ? "\n\n" : ""}${r.paths.map((p) => `Attached file: ${p}`).join("\n")}\n`);
    ref.current?.focus();
  };
  const running = !!status && BUSY.includes(status.state);
  // While Claude Code starts for this conversation, nothing else is sent: a second
  // send could start a second process on the same transcript.
  const starting = status?.state === "starting";
  // Only no network at all: Claude doesn't need GitHub, so GitHub's troubles never stop a message.
  const offline = useStore((s) => s.sync?.noNetwork === true);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, window.innerHeight * 0.4)}px`;
  }, [text]);
  const slashQuery = /^\/(\S*)$/.exec(text)?.[1] ?? null;
  useEffect(() => {
    setCommands(null);
  }, [id, projectId, folder]);
  useEffect(() => {
    if (slashQuery !== null && commands === null) void api.chat.commands(id, projectId ?? null, folder).then(setCommands);
  }, [slashQuery !== null, commands, id, projectId, folder]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setSlashActive(0);
    if (slashQuery === null) setSlashClosed(false);
  }, [slashQuery]);
  const slashItems = slashQuery === null || commands === null ? [] : matchCommands(commands, slashQuery);
  const slashOpen = slashQuery !== null && commands !== null && !slashClosed;
  const pickCommand = (c: SlashCommandInfo) => {
    setText(`/${c.name} `);
    ref.current?.focus();
  };
  useEffect(() => {
    const focus = () => ref.current?.focus();
    window.addEventListener("app:focus-composer", focus);
    return () => window.removeEventListener("app:focus-composer", focus);
  }, []);

  const send = async () => {
    let value = text.trim();
    const images = pending;
    if ((!value && !images.length) || sending || replying) return;
    if (!claudeHere && (chosenCompany ?? "Anthropic") === "Anthropic") {
      toast({ text: models.length ? `Claude Code isn't installed on this ${pcWord()}. Choose another model, or install it in Settings.` : `Install Claude Code, Codex or Antigravity on this ${pcWord()} to chat. Settings has them.`, icon: "alert" });
      return;
    }
    // Commands that are screens in the terminal get the app's own version here; the
    // rest go to Claude Code, which runs them and records what they print.
    const slash = /^\/([^\s/]+)(?:\s+([\s\S]*))?$/.exec(value);
    if (slash) {
      const name = slash[1].toLowerCase();
      const arg = (slash[2] ?? "").trim();
      // Signing in is a browser step: the app opens it for this workspace's Claude account.
      if (name === "login") {
        setText("");
        setMenu(null);
        const ws = useStore.getState().workspaces;
        const cur = ws?.workspaces.find((w) => w.id === ws.current);
        // Until the list is in, the main process picks the workspace this window is in.
        signInWorkspace(cur ?? { id: null, name: "this workspace" });
        return;
      }
      if (name === "mcp" && !arg) {
        setText("");
        setMenu(null);
        setMcpFor(key);
        return;
      }
      if ((name === "model" || name === "effort") && !arg) {
        setText("");
        if (!openChipMenu(name)) toast({ text: name === "effort" ? "This model has no effort levels to choose from" : "The model menu isn't available here", icon: "alert" });
        return;
      }
      if (name === "clear" || name === "reset" || name === "new") {
        setText("");
        if (id && onNewChatHere) {
          // Anything typed after it goes into the new chat's box, unsent.
          onNewChatHere(arg);
          toast({ text: "Started a new chat in the same folder. The previous one stays in your list.", icon: "check" });
        } else toast({ text: "This is already a new chat", icon: "check" });
        return;
      }
      // /model and /effort with a value also set this chat's chips, so they show what Claude
      // Code uses; only for a value it offers (a typo or a sentence is left to Claude Code).
      if ((name === "model" || name === "effort") && !images.length) {
        const a = arg.toLowerCase();
        const model = name === "model" ? (a === "default" ? null : models.find((m) => m.value.toLowerCase() === a || m.label.toLowerCase() === a) ?? undefined) : undefined;
        const level = name === "effort" ? (a === "auto" ? null : EFFORTS.find((e) => e.value === a)?.value) : undefined;
        const known = name === "model" ? model !== undefined : level !== undefined;
        if (known) {
          if (name === "model") setPrefs(key, { model: model ? model.value : undefined });
          // Typed by its menu name ("Opus 5.5"): Claude Code is given the name it knows.
          if (name === "model" && model && model.value.toLowerCase() !== a) value = `/model ${model.value}`;
          else setPrefs(key, { effort: level ?? undefined });
        }
        if (!id) {
          // A new chat: nothing to send yet; it starts with this choice.
          if (!known) {
            toast({ text: name === "model" ? `There's no model called “${arg}”. Pick one from the model menu.` : `“${arg}” isn't an effort level. Pick one from the effort menu.`, icon: "alert" });
            return;
          }
          setText("");
          toast({ text: name === "model" ? `This new chat will use ${model ? model.label : "the default model"}` : `This new chat will use ${level ? EFFORTS.find((e) => e.value === level)?.label.toLowerCase() : "the model's default"} effort`, icon: "check" });
          return;
        }
      }
    }
    // "!" runs the rest as a shell command in the chat's folder, as Claude Code's bash mode does.
    const shell = value.startsWith("!");
    const command = shell ? value.slice(1).trim() : "";
    if (shell && !command) {
      toast({ text: "Type a command after the !", icon: "alert" });
      return;
    }
    if (shell && images.length) {
      toast({ text: "Images can't go with a ! command. Remove them, or send them as a message.", icon: "alert" });
      return;
    }
    if (offline && !shell) {
      toast({ text: "You're offline. Send is off until you reconnect.", icon: "alert" });
      return;
    }
    // Your next message is the end of an ended agent's time on the bar (once it has gone).
    const endedAgents = (status?.agents ?? []).filter((a) => a.status !== "running").map(agentKey);
    const sentKey = key;
    const shown = shell ? `! ${command}` : sentLabel(value, images.length);
    setText("");
    setPending([]);
    if (id) noteSent(id, shown);
    else onSending?.(shown);
    // A new chat's composer waits for Claude Code; a command shows as running instead.
    setSending(!id && !shell);
    if (shell) setShellRunning(sentKey, true);
    // Persistent mode: this message sets a goal (not a command, and not with images: Codex can't see them in a goal).
    const goalNow = persistent && chosenCompany === "OpenAI" && !shell && !images.length;
    if (persistent && chosenCompany === "OpenAI" && images.length) toast({ text: "Images can't go into a goal, so this went as a normal message. Persistent stays on for your next one.", icon: "alert" });
    // A chat another company's model answered so far goes on with it, also when it was never chosen here.
    const goesOn = model ?? (chosenCompany && chosenCompany !== "Anthropic" ? chosen : null);
    let r: Awaited<ReturnType<typeof api.chat.send>>;
    try {
      r = await api.chat.send(id, shell ? command : value, { projectId, folder, asBranch: ownCopy && !shell ? true : undefined, permissionMode: mode ?? defaultMode, model: goesOn, effort, shell, handoff: takeHandoff(), persistent: goalNow ? true : undefined, draftKey: id ? undefined : sentKey, attachments: images.map(({ name, mediaType, data }) => ({ name, mediaType, data })) });
    } catch (e) {
      r = { ok: false, err: (e as Error).message };
    }
    if (mounted.current) setSending(false);
    if (shell) setShellRunning(sentKey, false);
    if (r.ok) useStore.getState().markAgentsSeen(endedAgents);
    if (r.ok) handoffNext.current = undefined;
    // Persistent mode is for one message: it set the goal; the chip turns off (the goal bar carries on).
    if (r.ok && r.goal) setPrefs(key, { persistent: undefined });
    if (!r.ok) {
      if (id) useStore.getState().clearSent(id, [shown]);
      else onSending?.(null);
      if (r.ran) {
        // The command did run: it is never put back to be run again.
        toast({ text: r.err ?? "The command ran, but what it printed couldn't be added to the conversation", icon: "alert", durationMs: 12_000 });
        return;
      }
      // Back into the chat it came from, even if you have moved to another one,
      // without losing anything typed or attached there since.
      const there = useStore.getState().composer.drafts[sentKey] ?? "";
      const restored = there.trim() ? `${value}\n\n${there}` : value;
      setDraft(sentKey, restored);
      if (keyRef.current === sentKey && mounted.current) {
        textRef.current = restored;
        setTextState(restored);
        setPending((prev) => [...images, ...prev].slice(0, 10));
      } else if (images.length) pendingImages.set(sentKey, [...images, ...(pendingImages.get(sentKey) ?? [])].slice(0, 10));
      toast({ text: r.err ?? (shell ? "Couldn't run that command" : "Couldn't send"), icon: "alert" });
    } else if (!id && r.conversationId) {
      useStore.getState().adoptComposer(sentKey, r.conversationId, mode ?? defaultMode);
      noteSent(r.conversationId, shown);
      // Opened only if you are still on that new chat.
      if (mounted.current && keyRef.current === sentKey) onSent?.(r.conversationId);
      // (You're elsewhere: that new chat is ready for another first message.)
      else onSending?.(null);
    }
  };

  // Your own choice shows at once; otherwise what the running session reports, or the setting.
  const modeValue = mode ?? status?.permissionMode ?? defaultMode;
  const modeInfo = MODES.find((m) => m.value === modeValue) ?? MODES[0];
  const chosen = model ?? status?.model ?? (id || claudeHere ? lastModel : null);
  const chosenCompany: Company | null = chosen ? companyOfValue(chosen, models) : null;
  // The menu's own name for it ("Fable 5.1"); for a full id from a transcript, its short form.
  const shownModel = (chosen && models.find((m) => m.value === chosen)?.label) ?? modelLabel(chosen) ?? "Default model";
  // Up and Down go round the short menu's models (lib/models), in the message box (while typing too) and anywhere
  // else in the window; Ctrl+M does at any time. A message over several lines keeps its cursor
  // keys, and a menu, a card or a list with its own arrows keeps them. Ctrl+M is Control on a
  // Mac too (Cmd+M minimises there), so Cmd with anything is never for this.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.altKey || e.shiftKey || e.metaKey) return;
      const ctrlM = e.ctrlKey && e.key.toLowerCase() === "m";
      const arrow = !e.ctrlKey && (e.key === "ArrowUp" || e.key === "ArrowDown");
      if ((!ctrlM && !arrow) || e.defaultPrevented) return;
      if (arrow) {
        const el = ref.current;
        const a = document.activeElement as HTMLElement | null;
        if (document.querySelector(".scrim, .menu, .popover, .mcp-panel, .slash-menu, .permission")) return;
        if (a === el && el) {
          // A /command being typed (its menu may still be on its way).
          if (/^\/\S*$/.test(el.value)) return;
          const css = getComputedStyle(el);
          const lines = (el.scrollHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom)) / parseFloat(css.lineHeight);
          if (lines > 1.5) return;
        } else if (a?.closest("input, select, textarea, [contenteditable], .rows, .sb-content, .agent-panel, [role=listbox], [role=menu]")) return;
      }
      const next = nextInCycle(cycleList(models), chosen, shownModel, e.key === "ArrowUp" ? -1 : 1);
      if (!next) return;
      e.preventDefault();
      setPrefs(key, { model: next.value });
      // A live session switches now; otherwise the choice goes with the next message.
      if (id) void api.chat.setModel(id, next.value);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [models, chosen, shownModel, key, id, setPrefs]);
  // Effort levels this model takes; none for a model without them.
  const modelEfforts = (chosen && models.find((m) => m.value === chosen)?.efforts) ?? null;
  const effortChoices = modelEfforts ? EFFORTS.filter((e) => modelEfforts.includes(e.value)) : EFFORTS;
  const effortInfo = effort ? EFFORTS.find((e) => e.value === effort) : null;
  // Named after whoever answers: Claude, or the OpenAI model chosen ("Reply to GPT-6 Luna…").
  const chosenModel = chosen ? models.find((m) => m.value === chosen) : null;
  const who = chosenModel && parseModel(chosenModel)?.company !== "Anthropic" ? chosenModel.label : "Claude";
  const placeholder = ChatHeader && !text.trimStart().startsWith("!") && !replying && !theirs ? `${id ? "Reply to" : "Ask"} ${who}…` : replying ? "Write your next message…" : theirs ? `Reply in ${theirs}’s chat…` : first ? "What would you like to do?" : !id ? `Ask ${who}… (/ for commands and skills, ! for the shell)` : running ? `Message ${who} while it works…` : `Reply to ${who}…`;
  const contextPercent = status?.contextPercent ?? savedContextPercent;
  // (On a phone a menu is a sheet: the keyboard makes room for it.)
  useEffect(() => {
    if (menu && ChatHeader) ref.current?.blur();
  }, [menu]);
  // "!" at the start: the message is a shell command for this chat's folder.
  const shellMode = text.trimStart().startsWith("!");
  const canSend = (text.trim() || pending.length) && (!offline || shellMode) && !sending && !replying;
  return (
    <div
      className={`composer${dragging ? " dragging" : ""}${shellMode ? " shell-mode" : ""}`}
      // (On a phone a tap on a button here leaves the keyboard, and the box, as they are.)
      onMouseDown={ChatHeader ? (e) => (e.target as HTMLElement).closest("button") && !(e.target as HTMLElement).closest(".menu") && e.preventDefault() : undefined}
      onDragOver={(e) => {
        if ([...e.dataTransfer.items].some((i) => i.kind === "file")) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (e.dataTransfer.files.length) void addFiles(e.dataTransfer.files);
      }}
    >
      <AttachChips pending={pending} remove={(key) => setPending((prev) => prev.filter((x) => x.key !== key))} />
      <textarea
        ref={ref}
        rows={1}
        value={text}
        placeholder={shellRunning && !id ? "Running the command…" : sending || starting ? `Starting ${who === "Claude" ? "Claude Code" : who}…` : placeholder}
        aria-label="Message"
        disabled={sending || starting || (shellRunning && !id)}
        onChange={(e) => setText(e.target.value)}
        onPaste={(e) => {
          const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
          if (files.length) {
            e.preventDefault();
            void addFiles(files);
          }
        }}
        onKeyDown={(e) => {
          // Esc closes an open panel or menu first; it never also stops Claude.
          if (e.key === "Escape" && (mcpFor || menu)) {
            e.preventDefault();
            setMcpFor(null);
            setMenu(null);
            return;
          }
          if (slashOpen && slashItems.length) {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setSlashActive((i) => (i + (e.key === "ArrowDown" ? 1 : slashItems.length - 1)) % slashItems.length);
              return;
            }
            if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing)) {
              const c = slashItems[slashActive];
              // Enter on a name already typed in full sends it; otherwise it completes the name.
              if (e.key === "Tab" || !typedInFull(slashQuery ?? "", c, slashActive > 0)) {
                e.preventDefault();
                pickCommand(c);
                return;
              }
            }
          }
          if (slashOpen && e.key === "Escape") {
            e.preventDefault();
            setSlashClosed(true);
            return;
          }
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void send();
          }
          if (e.key === "Escape" && running && id) void api.chat.stop(id);
          if (e.key === "Escape" && shellRunning && !id) void api.chat.stopShell(key);
        }}
      />
      <div className="composer-controls">
        <IconButton icon="plus" label="Attach an image or file" onClick={() => void pick()} />
        {shellMode ? (
          <span className="shell-hint" role="note">
            <Icon name="terminal" size={14} />
            Shell command
            <span className="sub">{`${SEP}runs in this chat’s folder; Claude sees the output with your next message`}</span>
          </span>
        ) : (
          <>
            <button type="button" className="chip" aria-label="Model" title={`${shownModel}. Switch model: Up and Down in the message box, or ${ctrlLabel("Ctrl+M")}`} aria-haspopup="menu" aria-expanded={menu?.kind === "model"} onClick={(e) => setMenu({ kind: "model", at: (e.currentTarget as HTMLElement).getBoundingClientRect() })}>
              {(() => {
                // The company's mark (by its name, for one the menu doesn't list); the plain sparkle before the list arrives.
                const known = chosen ? models.find((m) => m.value === chosen) : null;
                const company = known ? (parseModel(known)?.company ?? null) : chosen && models.length ? companyFor(chosen) : null;
                return company ? <Icon name={LOGO[company]} size={14} className={`logo ${LOGO[company]}`} /> : <Icon name="sparkle" size={14} />;
              })()}
              <span className="chip-label always">{shownModel}</span>
              <Icon name="chevron-down" size={12} />
            </button>
            {chosenCompany === "OpenAI" && !shellMode && (
              <button
                type="button"
                className={`chip${persistent ? " on" : ""}`}
                aria-pressed={persistent}
                aria-label="Persistent"
                title={persistent ? "Persistent: your next message becomes a goal Codex keeps working towards (then this turns off). Click to turn off now." : "Persistent: Codex keeps working towards your next message as a goal, resting between checks"}
                onClick={() => setPrefs(key, { persistent: persistent ? undefined : true })}
              >
                <Icon name="infinity" size={14} />
                <span className="chip-label">Persistent</span>
              </button>
            )}
            <button type="button" className={`chip${modeInfo.danger ? " danger" : ""}`} aria-label={`Permission mode: ${modeInfo.label}`} title={`Permission mode: ${modeInfo.label}`} aria-haspopup="menu" aria-expanded={menu?.kind === "mode"} onClick={(e) => setMenu({ kind: "mode", at: (e.currentTarget as HTMLElement).getBoundingClientRect() })}>
              <Icon name={modeInfo.icon} size={14} />
              <span className="chip-label">{modeInfo.label}</span>
              <Icon name="chevron-down" size={12} />
            </button>
            {!id && copyOk && !onServer && (
              <button type="button" className="chip" aria-label={`Works in: ${ownCopy ? "its own copy" : "this folder"}`} title={ownCopy ? "Works in its own copy: a separate branch you merge later" : `Works in this folder: changes go straight into ${placeName}`} aria-haspopup="menu" aria-expanded={menu?.kind === "works"} onClick={(e) => setMenu({ kind: "works", at: (e.currentTarget as HTMLElement).getBoundingClientRect() })}>
                <Icon name={ownCopy ? "git-branch" : "folder"} size={14} />
                <span className="chip-label">{ownCopy ? "Its own copy" : "This folder"}</span>
                <Icon name="chevron-down" size={12} />
              </button>
            )}
          </>
        )}
        {!shellMode && (!modelEfforts || modelEfforts.length > 0) && (
          <button type="button" className="chip" aria-label={`Effort: ${effortInfo?.label ?? "model default"}`} title={`Effort: ${effortInfo?.label ?? "model default"}`} aria-haspopup="menu" aria-expanded={menu?.kind === "effort"} onClick={(e) => setMenu({ kind: "effort", at: (e.currentTarget as HTMLElement).getBoundingClientRect() })}>
            <Icon name="gauge" size={14} />
            <span className="chip-label">{effortInfo ? effortInfo.label : "Effort"}</span>
            <Icon name="chevron-down" size={12} />
          </button>
        )}
        <span className="spacer" />
        <span className="alert-switch" title={`Alert mode: this chat comes to the front of your screen when it finishes or needs you. Only on this ${pcWord()}.`}>
          <span aria-hidden>Alert</span>
          <Toggle label="Alert mode: bring this chat to the front when it finishes or needs you" checked={!!prefs?.alert} onChange={(v) => setPrefs(key, { alert: v })} />
        </span>
        {offline ? <span className="context" title="Send is off until you reconnect">Offline</span> : contextPercent != null ? <ContextRing percent={contextPercent} /> : null}
        {(running && id) || (shellRunning && !id) ? (
          <button type="button" className="send stop" aria-label="Stop (Esc)" title="Stop (Esc)" onClick={() => void (id ? api.chat.stop(id) : api.chat.stopShell(key))}>
            <Icon name="x-stop-fill" size={16} />
          </button>
        ) : (
          <button type="button" className={`send${canSend ? " ready" : ""}`} aria-label="Send (Enter)" title={replying ? "You can send when the reply is finished" : offline && !shellMode ? "Send is off until you reconnect" : "Send (Enter)"} disabled={!canSend} onClick={() => void send()}>
            <Icon name="arrow-up" size={16} strokeWidth={2} />
          </button>
        )}
      </div>
      {menu?.kind === "model" && (
        <ModelMenu
          models={models}
          value={chosen ?? null}
          anchor={menu.at}
          onClose={() => setMenu(null)}
          onPick={(v) => {
            const before = chosen ?? null;
            const otherCompany = !!before && companyOfValue(before, models) !== companyOfValue(v, models);
            setPrefs(key, { model: v });
            // A live session switches now; otherwise the choice goes with the next message.
            if (id) void api.chat.setModel(id, v);
            handoffNext.current = undefined;
            // Ask each time: how this switch hands over, asked right where the model was chosen
            // (after the model menu has closed itself).
            const at = menu.at;
            if (id && otherCompany && switchHandover === "ask") setTimeout(() => setMenu({ kind: "handover", at }), 0);
          }}
        />
      )}
      {menu?.kind === "handover" && (
        <ChoiceMenu
          items={[
            { value: "whole", label: "Hand over the whole chat", icon: "messages-square", hint: "The new model reads everything said so far", heading: "Switching models" },
            { value: "handoff", label: "Hand over a brief", icon: "file-text", hint: "The model you leave writes a handoff; the new one starts from it" },
          ]}
          value={handoffNext.current === true ? "handoff" : "whole"}
          anchor={menu.at}
          onClose={() => setMenu(null)}
          onPick={(v) => (handoffNext.current = v === "handoff")}
        />
      )}
      {slashOpen && <SlashMenu items={slashItems} active={slashActive} onPick={pickCommand} onHover={setSlashActive} />}
      {mcpFor === key && <McpPanel id={id} projectId={projectId ?? null} folder={folder} startWith={{ model, effort, permissionMode: mode ?? defaultMode }} onClose={() => setMcpFor(null)} />}
      {menu?.kind === "effort" && (
        <ChoiceMenu
          title="How hard should it think?"
          sub="For this chat only"
          items={effortChoices}
          value={effort}
          anchor={menu.at}
          onClose={() => setMenu(null)}
          onPick={(v) => {
            setPrefs(key, { effort: v as Effort });
            // A live session changes now, as /effort does; otherwise it goes with the next message.
            if (id) void api.chat.setEffort(id, v as Effort);
          }}
        />
      )}
      {menu?.kind === "works" && (
        <ChoiceMenu
          items={[
            { value: "folder", label: "This folder", icon: "folder", hint: `Changes go straight into ${placeName}` },
            { value: "copy", label: "Its own copy", icon: "git-branch", hint: copyOk?.ok ? "A separate branch you merge later. Your .env files come along; it installs packages itself." : (copyOk?.err ?? "Not available here"), disabled: !copyOk?.ok },
          ]}
          value={ownCopy ? "copy" : "folder"}
          anchor={menu.at}
          onClose={() => setMenu(null)}
          onPick={(v) => setPrefs(key, { ownCopy: v === "copy" ? true : undefined })}
        />
      )}
      {menu?.kind === "mode" && (
        <ChoiceMenu
          title="When should it ask?"
          sub="For this chat only"
          items={MODES}
          value={modeValue}
          anchor={menu.at}
          onClose={() => setMenu(null)}
          onPick={(v) => {
            if (v !== BYPASS) return pickMode(v);
            // (A setting of Claude Code's can rule it out: said, instead of asked.)
            void api.chat.bypassBlocked(id).then((why) => (why ? toast({ text: why, icon: "alert" }) : setAskBypass(key)), () => toast({ text: "Couldn't change the mode", icon: "alert" }));
          }}
        />
      )}
      {askBypass === key && <ConfirmSheet c={bypassConfirm(onServer ? "that server" : (slots.here?.() ?? `this ${pcWord()}`), onServer)} close={(yes) => (setAskBypass(null), yes && pickMode(BYPASS))} />}
    </div>
  );
}

/**
 * "opus" -> the newest Opus seen in any conversation ("claude-opus-5-5"), so the
 * new-chat composer names the model the same way every other one does.
 */
function resolveAlias(model: string | null): string | null {
  if (!model || model.includes("-")) return model;
  const family = model.replace(/\[.*\]$/, "").toLowerCase();
  const rows = useStore.getState().list?.rows ?? [];
  const seen = rows.filter((r) => r.model && r.model.toLowerCase().includes(`-${family}-`)).sort((a, b) => String(b.lastAt).localeCompare(String(a.lastAt)));
  return seen[0]?.model ?? model;
}


/** Above the message box, new chat or not: the workspace this window is in isn't signed in to Claude. */
function SignInBanner() {
  const signedOut = useStore((s) => {
    const c = s.workspaces?.workspaces.find((w) => w.id === s.workspaces?.current);
    return c && c.setUp && !c.signedIn ? c : null;
  });
  // (Not for someone who only uses the other companies' models.)
  const claudeHere = useStore((s) => s.info?.claude.found !== false);
  if (!signedOut || !claudeHere) return null;
  // (On a phone: the PC it runs on.)
  const there = slots.here?.();
  return (
    <div className="banner accent">
      <Icon name="info" />
      <div className="text">
        <span className="title">{signedOut.name} isn't signed in to Claude on {there ?? `this ${pcWord()}`}</span>
        <span className="sub">{there ? `Claude can't answer until it is. The sign-in opens in the browser on ${there}.` : "Claude can't answer until it is. The sign-in opens in your browser."}</span>
      </div>
      <Button kind="primary" icon="lock" onClick={() => signInWorkspace(signedOut)}>
        Sign in
      </Button>
    </div>
  );
}

/** A new chat: no transcript yet, just where it will run and the composer. */
function Draft({ narrow, onBack }: { narrow: boolean; onBack?: () => void }) {
  const draft = useStore((s) => s.draft)!;
  const info = useStore((s) => s.info);
  const select = useStore((s) => s.select);
  const project = useStore((s) => (s.draft?.projectId ? s.sidebar?.projects.find((p) => p.id === s.draft!.projectId) : undefined));
  // A project just made or opened, before its first chat (Figma A5).
  const isNew = !!project && !project.count && !!(project.path || project.server) && !draft.folder && project.kind !== "home";
  const onPhone = document.body.dataset.platform === "android";
  const [waitingFor, setWaitingFor] = useState<string | null>(null);
  // Your first message, on screen while the chat is made (starting can take a few seconds).
  const here = `${draft.projectId ?? ""}|${draft.folder ?? ""}`;
  const [first, setFirst] = useState<Record<string, string | null>>({});
  const sending = first[here] ?? null;
  const me = useStore((s) => s.sidebar?.people?.find((p) => p.me));

  // The conversation appears in the index a moment after Claude Code creates it.
  useEffect(() => {
    if (!waitingFor) return;
    let tries = 0;
    const check = async () => {
      const d = await api.list.detail(waitingFor);
      if (d) void select(waitingFor);
      else if (tries++ < 60) timer = window.setTimeout(check, 250);
    };
    let timer = window.setTimeout(check, 150);
    return () => window.clearTimeout(timer);
  }, [waitingFor, select]);

  return (
    <section className="detail" aria-label="New chat">
      {DraftHeader ? <DraftHeader /> : <div className={`detail-toolbar drag${onBack ? " with-back" : ""}`}>
        {onBack && <IconButton icon="arrow-left" label={`Back (${keyLabel("Alt+Left")})`} onClick={onBack} />}
        <div className="detail-title">
          <span className="t1 ellipsis">New chat</span>
          <span className="t2 ellipsis" title={draft.folder ?? undefined}>
            in {draft.label}
            {SEP}
            {project?.server?.name ?? info?.machine ?? `this ${pcWord()}`}
          </span>
        </div>
        {/* (On the phone there's no folder picker: the phone offers the PC's projects instead.) */}
        {onPhone ? (
          <ToolbarButton icon="folder-open" title="Choose the project this chat runs in" onClick={() => window.dispatchEvent(new Event("app:pick-project"))}>
            Project
          </ToolbarButton>
        ) : (
          <ToolbarButton icon="folder-open" title="Choose the folder this chat runs in" onClick={() => void openProjectFolder()}>
            {narrow ? "Folder" : "Change folder"}
          </ToolbarButton>
        )}
      </div>}
      {sending !== null && (
        <div className="transcript scroll">
          <div className="column">
            <SentBubble text={sending} by={me} />
          </div>
        </div>
      )}
      {DraftBody && sending === null && <DraftBody />}
      <div className="empty" style={{ paddingBottom: 140, display: sending !== null || DraftBody ? "none" : undefined }}>
        {isNew ? (
          <>
            <Icon name="folder-open" size={24} className="glyph" />
            <div className="title">{draft.label} is ready</div>
            <div className="line">Chats you start here stay together, and {project.server ? `work with the files in ${project.where}` : `any files they make go into ${project.path}`}.</div>
            {!onPhone && !project.server && <Button onClick={() => void showProjectFolder(project.id)}>Open folder</Button>}
          </>
        ) : (
          <>
            <span className="empty-tile" aria-hidden>
              <Icon name="square-pen" size={16} />
            </span>
            <div className="title">New chat in {draft.label}</div>
            <div className="line">{project?.server ? `It runs in ${project.where}, with that folder’s instructions and tools.` : draft.folder || project?.path ? `It runs in ${draft.folder ?? project!.path}, with that folder’s instructions, tools and MCP servers.` : `It runs in this project’s folder on this ${pcWord()}, with its instructions, tools and MCP servers.`}</div>
          </>
        )}
      </div>
      <div className="composer-wrap">
        {ChatBar && <ChatBar chat={null} />}
        {waitingFor || sending !== null ? (
          <div className="activity" role="status">
            <Icon name="x-sparkle-fill" size={14} className="pulse" />
            <span className="label">Starting</span>
          </div>
        ) : null}
        {project?.server ? <ServerBanner name={project.server.name} model={null} /> : <SignInBanner />}
        <ProjectCard projectId={draft.folder ? null : draft.projectId} />
        <Composer id={null} first={isNew} projectId={draft.projectId} folder={draft.folder ?? null} status={null} onSent={(cid) => setWaitingFor(cid)} onSending={(text) => setFirst((f) => ({ ...f, [here]: text }))} lastModel={resolveAlias(info?.claude.defaultModel ?? null)} />
      </div>
    </section>
  );
}

export function Detail({ narrow, onBack }: { narrow: boolean; onBack?: () => void }) {
  const detail = useStore((s) => s.detail);
  const browserState = useStore((s) => s.browser);
  // Beside the chat only where there is room (a narrow window keeps it as the chip).
  const [roomForBrowser, setRoomForBrowser] = useState(() => window.innerWidth >= 900);
  useEffect(() => {
    const on = () => setRoomForBrowser(window.innerWidth >= 900);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  const browserShown = !!browserState?.shown && roomForBrowser;
  // Collapsing the browser: the pane slides out (its page already hidden) rather than vanishing.
  const pane = useLeaving(browserShown ? browserState : null);
  const draft = useStore((s) => s.draft);
  const toast = useStore((s) => s.toast);
  const openMenu = useStore((s) => s.openMenu);
  const info = useStore((s) => s.info);
  const sent = useStore((s) => (detail ? s.sent[detail.row.id] : undefined));
  // Carrying on by itself at a usage limit's reset (its card replaces the limit's error).
  const resumeWait = useResume(detail?.row.id ?? "");
  const phoneOffered = usePhoneOffer(detail?.row.id ?? "");
  const [scroll, setScroll] = useState({ scrolled: false, atBottom: true });
  const [newCount, setNewCount] = useState(0);
  const footer = useRef<HTMLDivElement>(null);
  const [pad, setPad] = useState(140);
  const [status, statusLoaded] = useChatStatus(detail?.row.id ?? null);
  const [copy, reloadCopy] = useOwnCopy(detail?.row.id ?? "", status);
  const chosenModel = useStore((s) => (detail ? s.composer.prefs[detail.row.id]?.model : undefined));
  const tooBigHere = useStore((s) => !!detail && !!s.sync?.tooBigIds?.includes(detail.row.id));
  const scrollEdge = scroll.scrolled;
  const markAgentsSeen = useStore((s) => s.markAgentsSeen);
  const seenAgents = useStore((s) => s.seenAgents);
  const [agentPanel, setAgentPanel] = useState<{ id: string; agent: string | null } | null>(null);
  const section = useRef<HTMLElement>(null);
  const [roomBeside, setRoomBeside] = useState(true);
  const agentList = status?.agents ?? NO_AGENTS;
  // With the browser beside the chat, the panel takes the chat's column (Figma W3): the page beside it stays.
  const covering = agentPanel?.id === detail?.row.id && agentList.length > 0 && (!roomBeside || browserShown);
  // Another chat, or no agents to show (a resumed session starts with none): the panel closes.
  useEffect(() => setAgentPanel(null), [detail?.row.id]);
  useEffect(() => {
    if (!agentList.length) setAgentPanel(null);
  }, [agentList.length]);
  // Covering the chat, the panel gives way to a request Claude is waiting on; and what it covers
  // takes no focus or keys meanwhile, so nothing is answered unseen.
  useEffect(() => {
    if (covering && status?.permission) setAgentPanel(null);
  }, [covering, status?.permission?.requestId]);
  useEffect(() => {
    for (const n of section.current?.querySelectorAll(".transcript, .composer-wrap") ?? []) n.toggleAttribute("inert", covering);
  }, [covering, detail?.row.id]);

  useEffect(() => {
    const on = (e: Event) => setNewCount((e as CustomEvent<number>).detail);
    window.addEventListener("app:new-count", on);
    return () => window.removeEventListener("app:new-count", on);
  }, []);
  useEffect(() => {
    const el = footer.current;
    if (!el) return;
    // The last message sits 20 px above the composer (the wrap adds a 24 px fade on top).
    const ro = new ResizeObserver(() => setPad(el.offsetHeight - 24 + 20));
    ro.observe(el);
    return () => ro.disconnect();
  }, [detail?.row.id]);
  useEffect(() => {
    const el = section.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setRoomBeside(el.clientWidth >= AGENTS_BESIDE_FROM));
    ro.observe(el);
    return () => ro.disconnect();
  }, [detail?.row.id]);

  if (draft && !detail) return <Draft narrow={narrow} onBack={onBack} />;
  if (!detail)
    return (
      <section className="detail" aria-label="Conversation">
        <div className="detail-toolbar drag" />
        <div className="empty">
          <div className="title">No conversation selected</div>
          <div className="line">{useStore.getState().focus ? `Press ${keyLabel("Ctrl+F")} to leave focus mode, or ${keyLabel("Ctrl+N")} for a new chat.` : `Pick one from the list, or press ${keyLabel("Ctrl+K")}.`}</div>
        </div>
      </section>
    );

  const row = detail.row;

  const running = !!status && BUSY.includes(status.state);
  // "Live on this PC · website · 6 prompts": the same words whether the
  // chat runs in this app or in a terminal here, with "Live" in medium weight.
  const parts = detail.subtitle.split("  ·  ");
  if (running && !row.server && !parts[0].startsWith("Live")) parts[0] = `Live on this ${pcWord()}`;
  const lead = parts[0];
  // A chat this PC can't upload says so where you look at it, not only in the sync menu.
  if (tooBigHere) parts.push("Too big to sync from this PC");
  const rest = parts.slice(1).join(SEP);
  const agents = agentList;
  // Agents started on another model that the reply waits for: a live card each, in the order they started.
  const liveAgents = running ? agents.filter((a) => a.type === "start_agent" && a.status === "running" && a.wait !== false).sort((a, b) => a.startedAt - b.startedAt) : NO_AGENTS;
  const agentsOpen = agentPanel?.id === row.id && agents.length > 0;
  const seeEnded = () => markAgentsSeen(agents.filter((a) => a.status !== "running").map(agentKey));

  return (
    <section className={`detail${agentsOpen ? (browserShown ? " agents-chat" : roomBeside ? " agents-beside" : " agents-over") : ""}${browserShown ? " browser-beside" : ""}`} aria-label={row.title} ref={section}>
      {ChatHeader ? <ChatHeader detail={detail} status={status} running={running} /> : <div className={`detail-toolbar drag${onBack ? " with-back" : ""}`}>
        {onBack && <IconButton icon="arrow-left" label={`Back (${keyLabel("Alt+Left")})`} onClick={onBack} />}
        <div className="detail-title">
          <span className="t1 ellipsis">
            <span className="title-text">{row.title}</span>
          </span>
          <span className="t2 ellipsis">
            {lead.startsWith("Live") ? (
              <>
                <span className="live-dot" aria-hidden />
                <span className="live-word">Live</span>
                {lead.slice(4)}
              </>
            ) : (
              lead
            )}
            {rest ? `${SEP}${rest}` : ""}
          </span>
        </div>
        {browserState?.open && !browserShown && <BrowserChip state={browserState} />}
        <FollowButton detail={detail} narrow={narrow} />
        <GlassCircle
          icon="ellipsis"
          label="More"
          onClick={(e) => {
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            openMenu(row.id, r.right - 260, r.bottom + 6);
          }}
        />
      </div>}
      {pane.shown && <BrowserPane state={pane.shown} leaving={pane.leaving} />}
      <div className={`scroll-fade${scroll.scrolled ? " on" : ""}`} />
      <div className={`scroll-edge${scrollEdge ? " on" : ""}`} />
      <Transcript
        id={row.id}
        bottomPad={pad}
        onScrollState={setScroll}
        liveText={status?.streamingText ?? ""}
        sent={sent ?? []}
        running={running}
        settled={statusLoaded && !running && !status?.queued.length}
        tail={
          !running && phoneOffered ? (
            <PhoneChatCard />
          ) : liveAgents.length || status?.permission ? (
            <>
              {liveAgents.map((a) => (
                <LiveAgentCard key={a.id} conversationId={row.id} a={a} />
              ))}
              {status?.permission ? status.permission.questions ? <QuestionCard p={status.permission} /> : <PermissionCard p={status.permission} /> : null}
            </>
          ) : null
        }
        tailKey={(!running && phoneOffered && "phone") || [...liveAgents.map((a) => a.id), status?.permission?.requestId ?? ""].join(",") || null}
        marks={copyMark(copy) ? [copyMark(copy)!] : []}
        away={status?.away ? { ...status.away, who: ENGINE_OF[companyFor(status.model ?? row.model)] } : null}
      />
      <div className="composer-wrap" ref={footer}>
        {newCount > 0 && (
          <button type="button" className="glass new-pill" onClick={() => window.dispatchEvent(new Event("app:jump-bottom"))}>
            <Icon name="chevron-down" size={14} />
            {newCount} new{row.lastPc && row.lastPc !== info?.machine ? ` from ${row.lastPc}` : ""}
          </button>
        )}
        {row.server ? <ServerBanner name={row.server} model={status?.model ?? row.model} /> : <SignInBanner />}
        {!running && <ChatNotice detail={detail} />}
        {/* (In a team, whose turn it is is known: the notice above says it.) */}
        {detail.alsoOpenOn && !running && row.starter === undefined && (
          <div className="banner accent">
            <Icon name="git-fork" />
            <div className="text">
              <span className="title">Also open on {detail.alsoOpenOn.pc}, updated just now</span>
              <span className="sub">Sending from this {pcWord()} starts a branch. Both parts are kept.</span>
            </div>
          </div>
        )}
        <ResumeBanner id={row.id} wait={resumeWait} />
        {!running && <ChatAppCard chat={row.id} who={ENGINE_OF[companyFor(status?.model ?? row.model)]} />}
        <GoalBar id={row.id} goal={status?.goal ?? null} />
        {status?.error && status.state === "error" && !resumeWait && (
          <div className="notice error">
            <span className="lead">
              <Icon name="triangle-alert" />
            </span>
            <div>
              <div className="title">{status.error.title}</div>
              <div className="body">{status.error.body}</div>
              <div className="actions">
                {status.error.kind === "auth" && (
                  <Button
                    kind="primary"
                    icon="lock"
                    onClick={() => {
                      // (Signed in, or installed, on the server: its own set-up.)
                      if (status.error?.server) return useStore.getState().servers ? useStore.setState({ serverSheet: { kind: "setup", id: status.error.server } }) : void toast({ text: "Do this in Pigeon on your computer", icon: "alert" });
                      const ws = useStore.getState().workspaces;
                      const cur = ws?.workspaces.find((w) => w.id === ws.current);
                      signInWorkspace(cur ?? { id: null, name: "this workspace" });
                    }}
                  >
                    {status.error.server && /installed/.test(status.error.title) ? "Set it up" : "Sign in"}
                  </Button>
                )}
                <Button kind={status.error.kind === "auth" ? "secondary" : "primary"} icon="refresh-cw" onClick={() => void api.chat.send(row.id, "Please continue where you stopped.", {})}>
                  Retry
                </Button>
              </div>
            </div>
          </div>
        )}
        <OwnCopyBar id={row.id} copy={copy} status={status} model={chosenModel ?? status?.model ?? null} modelLabel={modelLabel(chosenModel ?? status?.model ?? row.model) ?? "the model"} onChanged={reloadCopy} />
        {status && <Activity s={status} />}
        <AgentBar
          agents={agents}
          onOpen={() => {
            // With no room beside the chat, the panel would cover a request Claude is waiting on.
            if ((!roomBeside || browserShown) && status?.permission) toast({ text: "Answer Claude's request first, then look at the agents", icon: "alert" });
            else setAgentPanel({ id: row.id, agent: agentToOpen(agents, seenAgents) });
          }}
          onDismiss={seeEnded}
        />
        {ChatBar && <ChatBar chat={row.id} />}
        <ProjectCard projectId={row.projectId} />
        <Composer
          id={row.id}
          projectId={row.projectId}
          status={status}

          lastModel={row.model}
          savedContextPercent={detail.contextPercent}
          replying={!running && detail.turn?.state === "theirs"}
          theirs={detail.theirs ? (row.starter?.name ?? null) : null}
          onNewChatHere={(carry) => {
            const folder = detail.folder ?? null;
            const pid = folder ? null : row.projectId;
            if (carry) useStore.getState().setDraft(composerKey(null, pid, folder), carry);
            useStore.getState().startDraft(pid, folder);
          }}
        />
      </div>
      {agentsOpen && (
        <AgentPanel
          conversationId={row.id}
          chat={companyFor(status?.model ?? row.model)}
          agents={agents}
          selected={agentPanel.agent}
          onSelect={(agent) => setAgentPanel({ id: row.id, agent })}
          onClose={() => {
            seeEnded();
            setAgentPanel(null);
          }}
        />
      )}
    </section>
  );
}
