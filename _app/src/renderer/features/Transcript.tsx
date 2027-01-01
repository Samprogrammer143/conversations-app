// A conversation, rendered tail-first: the newest page arrives at once and older
// pages stream in above as you scroll up, keeping your place.

import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { DiffBlock, ToolCall, ToolKind, TranscriptItem } from "../../shared/types";
import { summariseCalls } from "../../shared/summary";
import { Icon, ToolIcon } from "../components/Icon";
import { Button, IconButton } from "../components/controls";
import { LiveMarkdown } from "../components/LiveMarkdown";
import { Markdown } from "../components/Markdown";
import { api } from "../lib/api";
import { HOLD_MS, messageKeys, noteLive, settleLive, type LivePiece } from "../lib/live-text";
import { sentLabel, useStore } from "../lib/store";
import { SEP, dayLabel, howLong, modelLabel, time24 } from "../lib/format";
import { pcWord } from "../lib/platform";
import { AgentPill } from "./AgentCall";
import { SentBy } from "./People";
import { ImageStrip, ImageViewer, useTurnImages, type ShownImage } from "./InlineImages";

const PAGE = 150;
/** How long a sent message's bubble may wait, once Claude is done, for its message to show up. */
const STALE_SENT_MS = 5000;

function copy(text: string) {
  void api.app.copyText(text);
  useStore.getState().toast({ text: "Copied", icon: "check" });
}

const Diff = memo(function Diff({ d }: { d: DiffBlock }) {
  const counts = [d.removals ? `${d.removals} removal${d.removals === 1 ? "" : "s"}` : "", d.additions ? `${d.additions} addition${d.additions === 1 ? "" : "s"}` : ""].filter(Boolean).join(", ");
  return (
    <div className="code-block">
      <div className="code-head">
        <span className="name">
          {d.path}
          {d.created ? `${SEP}new file` : counts ? `${SEP}${counts}` : ""}
        </span>
        <IconButton icon="copy" label="Copy the new text" onClick={() => copy(d.lines.filter((l) => l.kind !== "del").map((l) => l.text).join("\n"))} />
      </div>
      {/* Only removed and added lines are coloured: red always means removed. */}
      <div className="diff-body selectable">
        {d.lines.map((l, i) => (
          <div key={i} className={`diff-line ${l.kind}`}>
            <span className="sign">{l.kind === "add" ? "+" : l.kind === "del" ? "-" : " "}</span>
            <span>{l.text}</span>
          </div>
        ))}
        {d.truncated && <div className="diff-more">More lines not shown</div>}
      </div>
    </div>
  );
});

function CallRow({ c }: { c: ToolCall }) {
  const state = c.denied ? "You said no" : c.interrupted ? "Stopped" : c.pending ? "No result yet" : null;
  return (
    <div className={`tool-call${c.isError && !c.denied ? " error" : ""}`}>
      <ToolIcon kind={c.kind} />
      <div className="what">
        <span className="name">{c.question ? "Asked you" : c.server ? `${c.server}` : c.name}</span>
        {state && <span className="state">{`${SEP}${state}`}</span>}
        {c.question ? (
          <div>
            {c.question.question}
            {c.question.answer && <div className="result">{c.question.answer}</div>}
          </div>
        ) : (
          <>
            {c.detail && <div className="detail-text">{c.detail}</div>}
            {c.resultPreview && <div className="result selectable">{c.resultPreview}</div>}
          </>
        )}
      </div>
    </div>
  );
}

/**
 * A group of tool calls. While a chat runs in this app, calls still waiting for
 * approval or running are left out: the approval card and the activity line
 * stand for them, and the chip only ever says what has happened.
 */
/** One capsule of tool calls, with the diffs of the edits among them. */
function ToolGroup({ calls, summary, icons, diffs, images, conversationId }: { calls: ToolCall[]; summary: string; icons: ToolKind[]; diffs: DiffBlock[]; images?: ShownImage[]; conversationId: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className={`tools${open ? " open" : ""}`}>
        <button type="button" className="tools-head" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="icons">
            {icons.map((k) => (
              <ToolIcon key={k} kind={k} />
            ))}
          </span>
          <span className="ellipsis">{summary}</span>
          <Icon name="chevron-right" size={12} className="chev" />
        </button>
        {open && calls.map((c) => <CallRow key={c.id} c={c} />)}
      </div>
      {diffs.map((d, i) => (
        <Diff key={i} d={d} />
      ))}
      <ImageStrip images={images} conversationId={conversationId} />
    </>
  );
}

/** The images of some steps, in their order. */
const imagesOf = (calls: ToolCall[], images: Map<string, ShownImage[]>) => calls.flatMap((c) => images.get(`c${c.id}`) ?? []);

const Tools = memo(function Tools({ item, live, conversationId, images }: { item: Extract<TranscriptItem, { kind: "tools" }>; live: boolean; conversationId: string | null; images: Map<string, ShownImage[]> }) {
  const shown = live ? item.calls.filter((c) => !c.pending) : item.calls;
  if (!shown.length) return null;
  // Agents started on another model get a pill of their own, in their place among the steps
  // (their live card stands for them while they run).
  if (shown.some((c) => c.agent)) {
    const parts: (ToolCall | ToolCall[])[] = [];
    for (const c of shown) {
      if (c.agent) parts.push(c);
      else if (Array.isArray(parts[parts.length - 1])) (parts[parts.length - 1] as ToolCall[]).push(c);
      else parts.push([c]);
    }
    return (
      <>
        {parts.map((part) =>
          Array.isArray(part) ? (
            <ToolGroup key={part[0].id} calls={part} summary={summariseCalls(part)} icons={[...new Set(part.map((c) => c.kind))].slice(0, 2)} diffs={part.map((c) => c.diff).filter((d): d is DiffBlock => !!d)} images={imagesOf(part, images)} conversationId={conversationId} />
          ) : (
            <Fragment key={part.id}>
              <AgentPill c={part} conversationId={conversationId} />
              <ImageStrip images={images.get(`c${part.id}`)} conversationId={conversationId} />
            </Fragment>
          ),
        )}
      </>
    );
  }
  const filtered = shown.length !== item.calls.length;
  return <ToolGroup calls={shown} summary={filtered ? summariseCalls(shown) : item.summary} icons={filtered ? [...new Set(shown.map((c) => c.kind))].slice(0, 2) : item.icons} diffs={item.diffs} images={imagesOf(shown, images)} conversationId={conversationId} />;
});

function UserImages({ images, conversationId }: { images: { key: string; mediaType: string }[]; conversationId: string }) {
  const [srcs, setSrcs] = useState<(string | null)[]>([]);
  const [open, setOpen] = useState<ShownImage | null>(null);
  useEffect(() => {
    let alive = true;
    void Promise.all(images.map((i) => api.list.image(i.key))).then((r) => alive && setSrcs(r));
    return () => {
      alive = false;
    };
  }, [images]);
  if (!images.length) return null;
  return (
    <div className="bubble-images">
      {srcs.map((s, i) =>
        s ? (
          <button type="button" key={i} className="bubble-image" aria-label={`Open image you sent${srcs.length > 1 ? ` ${i + 1}` : ""}`} onClick={() => setOpen({ ref: images[i], src: s, digest: String(i), label: "Image you sent" })}>
            <img src={s} alt="Image you sent" />
          </button>
        ) : null,
      )}
      {open && <ImageViewer image={open} conversationId={conversationId} close={() => setOpen(null)} />}
    </div>
  );
}

type Block = { kind: "you"; item: Extract<TranscriptItem, { kind: "user" }> } | { kind: "claude"; items: TranscriptItem[] } | { kind: "other"; item: TranscriptItem } | { kind: "away"; away: Away };

/** Groups items into turns: your prompt, then everything Claude did until the next prompt. */
function toBlocks(items: TranscriptItem[], away: Away | null = null): Block[] {
  const out: Block[] = [];
  let claude: TranscriptItem[] | null = null;
  // Before the first thing done while this PC was away (nothing was: no line; not loaded that far back: none either).
  const time = (it: TranscriptItem) => ("ts" in it && it.ts ? Date.parse(it.ts) : NaN);
  const first = away ? items.findIndex((it) => time(it) > Date.parse(away.since)) : -1;
  const meanwhile = first > 0 && time(items[first]) <= Date.parse(away!.until) && items[first].kind !== "user" ? items[first] : null;
  for (const it of items) {
    if (it === meanwhile) {
      claude = null;
      out.push({ kind: "away", away: away! });
    }
    if (it.kind === "user") {
      claude = null;
      out.push({ kind: "you", item: it });
    } else if (it.kind === "text" || it.kind === "tools" || it.kind === "meta" || it.kind === "thinking") {
      if (!claude) {
        claude = [];
        out.push({ kind: "claude", items: claude });
      }
      claude.push(it);
    } else {
      claude = null;
      out.push({ kind: "other", item: it });
    }
  }
  return out;
}

/**
 * Claude's turn. Its footer (copy, model, time, PC) stays under the newest
 * finished reply; on earlier ones it appears on hover, in the gap below, so
 * nothing moves. A turn that is still running has no footer yet.
 */
const ClaudeTurn = memo(function ClaudeTurn({ items, last, running, conversationId }: { items: TranscriptItem[]; last: boolean; running: boolean; conversationId: string | null }) {
  const meta = items.find((i) => i.kind === "meta") as Extract<TranscriptItem, { kind: "meta" }> | undefined;
  const text = items.filter((i) => i.kind === "text").map((i) => (i as { markdown: string }).markdown).join("\n\n");
  // (On a server of yours: that is where it was written.)
  const server = useStore((s) => (s.detail?.row.id === conversationId ? s.detail?.row.server : undefined));
  const showMeta = !!meta && !!text && !(last && running);
  const images = useTurnImages(conversationId, items, running && last, ({ OpenAI: "Codex", Google: "Gemini", Anthropic: "Claude" } as const)[companyOf(meta?.model) ?? "Anthropic"]);
  return (
    <div className={`claude${last && !running ? " last" : ""}`}>
      {items.map((it) => {
        if (it.kind === "text")
          return (
            <Fragment key={it.seq}>
              <Markdown text={it.markdown} />
              <ImageStrip images={images.get(`t${it.seq}`)} conversationId={conversationId} />
            </Fragment>
          );
        if (it.kind === "tools") return <Tools key={it.seq} item={it} live={running && last} conversationId={conversationId} images={images} />;
        return null;
      })}
      {showMeta && (
        <div className="turn-meta">
          <IconButton icon="copy" label="Copy reply" size={14} onClick={() => copy(text)} />
          <span>{[modelLabel(meta.model), time24(meta.ts), server ?? meta.pc].filter(Boolean).join(SEP)}</span>
        </div>
      )}
    </div>
  );
});

/** Whose model wrote a reply: OpenAI's (through Codex), Google's (through Antigravity) or Anthropic's. */
export const companyOf = (model: string | null | undefined): "OpenAI" | "Anthropic" | "Google" | null => (!model ? null : /^(gpt|o\d|codex)/i.test(model) ? "OpenAI" : /^gemini/i.test(model) ? "Google" : "Anthropic");

/**
 * Where the chat moved from one company's model to the other's (Figma: "Codex (for review)" C3):
 * the prompt that started the first reply of the new one, with that reply's model and time.
 */
export function companySwitches(blocks: Block[]): Map<number, { model: string; ts: string | null }> {
  const out = new Map<number, { model: string; ts: string | null }>();
  let was: string | null = null;
  let prompt = -1;
  blocks.forEach((b, i) => {
    if (b.kind === "you") prompt = i;
    if (b.kind !== "claude") return;
    const meta = b.items.find((x) => x.kind === "meta") as Extract<TranscriptItem, { kind: "meta" }> | undefined;
    const company = companyOf(meta?.model);
    if (!company || !meta?.model) return;
    if (was && company !== was && prompt >= 0 && !out.has(prompt)) out.set(prompt, { model: meta.model, ts: meta.ts ?? null });
    was = company;
  });
  return out;
}

/** The line in the chat where it changed company: "Switched to GPT-6 Sol (OpenAI) · 14:50". */
function AgentSwitch({ model, ts }: { model: string; ts: string | null }) {
  const company = companyOf(model);
  return (
    <div className="agent-switch" role="separator">
      <Icon name="arrow-left-right" size={14} />
      <span>{[`Switched to ${modelLabel(model)} (${company})`, time24(ts)].filter(Boolean).join(SEP)}</span>
    </div>
  );
}

/** A handoff (Figma "Persistent & handoff" H2): the brief the model you left wrote, behind a pill, exactly as the new model got it. */
function Handoff({ from, brief }: { from: string; brief: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="handoff">
      <button type="button" className="tools-head handoff-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="file-text" size={14} />
        <span>{`Handoff from ${from}`}</span>
        <Icon name="chevron-right" size={12} className={open ? "open" : ""} />
      </button>
      {open && (
        <div className="handoff-brief">
          <Markdown text={brief} />
        </div>
      )}
    </div>
  );
}

/** Output taller than this many lines starts folded. */
const SHELL_FOLD_LINES = 14;

/** A "!" command: what you typed on the right, what it printed below. */
const Shell = memo(function Shell({ item }: { item: Extract<TranscriptItem, { kind: "shell" }> }) {
  const [open, setOpen] = useState(false);
  const out = (item.stdout ?? "").replace(/\s+$/, "");
  const err = (item.stderr ?? "").replace(/\s+$/, "");
  const NL = "\n";
  const lines = (out ? out.split(NL).length : 0) + (err ? err.split(NL).length : 0);
  const folded = !open && lines > SHELL_FOLD_LINES;
  const finished = item.stdout !== null || item.stderr !== null;
  return (
    <div className="shell-run">
      <div className="you">
        <SentBy person={item.by} ts={item.ts} />
        <div className="bubble shell-command selectable">
          <span className="bang" aria-hidden>
            !
          </span>
          {item.command}
        </div>
      </div>
      {finished && (
        <div className={`code-block shell-output${folded ? " folded" : ""}`}>
          <div className="code-head">
            <span className="name">{[err && !out ? "Error output" : "Output", item.pc].filter(Boolean).join(SEP)}</span>
            <IconButton icon="copy" label="Copy the output" onClick={() => copy([out, err].filter(Boolean).join(NL))} />
          </div>
          {out || err ? (
            <pre className="code-body selectable">
              {out && <code>{out}</code>}
              {out && err ? NL : null}
              {err && <code className="stderr">{err}</code>}
            </pre>
          ) : (
            <div className="shell-empty">No output</div>
          )}
          {lines > SHELL_FOLD_LINES && (
            <button type="button" className="shell-more" onClick={() => setOpen(!open)}>
              {open ? "Show less" : `Show all ${lines} lines`}
            </button>
          )}
        </div>
      )}
    </div>
  );
});

/** Output longer than this starts folded. */
const COMMAND_FOLD_CHARS = 1200;

/** A slash command or skill you ran: what you typed on the right, what Claude Code printed for it below. */
const Command = memo(function Command({ item }: { item: Extract<TranscriptItem, { kind: "command" }> }) {
  const [open, setOpen] = useState(false);
  const out = item.output ?? "";
  const long = out.length > COMMAND_FOLD_CHARS || out.split("\n").length > 18;
  return (
    <div className="command-run">
      <div className="you">
        <SentBy person={item.by} ts={item.ts} />
        <div className="bubble shell-command command-typed selectable">
          <span className="bang" aria-hidden>
            /
          </span>
          {item.name}
          {item.args ? ` ${item.args}` : ""}
        </div>
      </div>
      {out && (
        <div className="command-output">
          <div className={`command-body${long && !open ? " folded" : ""}`}>
            <Markdown text={out} />
          </div>
          {long && (
            <button type="button" className="shell-more" onClick={() => setOpen(!open)}>
              {open ? "Show less" : "Show all"}
            </button>
          )}
        </div>
      )}
    </div>
  );
});

/** Where this PC lost sight of a chat on a server while the model went on there (Figma V6). */
export interface Away {
  since: string;
  until: string;
  /** "Claude" */
  who: string;
}

function Other({ item }: { item: TranscriptItem }) {
  if (item.kind === "shell") return <Shell item={item} />;
  if (item.kind === "command") return <Command item={item} />;
  if (item.kind === "day") return <div className="day-sep">{dayLabel(item.date)}</div>;
  if (item.kind === "compact") return item.handoff ? <Handoff from={item.handoff.from} brief={item.handoff.brief} /> : <div className="compact-sep">Earlier messages were summarised to save context{item.ts ? `${SEP}${time24(item.ts)}` : ""}</div>;
  if (item.kind === "parts")
    return (
      <div className="parts-pill">
        <Icon name="git-fork" size={14} />
        {item.label.replace(/ · /g, SEP)}
      </div>
    );
  if (item.kind === "part") return <div className="part-label">{item.label.replace(/ · /g, SEP)}{item.ts ? `${SEP}${new Date(item.ts).toLocaleDateString("en-GB", { weekday: "short" })} ${time24(item.ts)}` : ""}</div>;
  if (item.kind === "notice")
    return item.tone === "error" ? (
      <div className="notice error">
        <span className="lead">
          <Icon name="triangle-alert" />
        </span>
        <div>
          <div className="title">{item.title}</div>
          {item.body && <div className="body selectable">{item.body}</div>}
        </div>
      </div>
    ) : (
      <div className="small-notice">{item.title}</div>
    );
  return null;
}

/** A message just sent, until the chat has it. */
export function SentBubble({ text, by }: { text: string; by?: Parameters<typeof SentBy>[0]["person"] }) {
  return (
    <div className="you sent">
      <SentBy person={by} />
      {text.startsWith("! ") ? (
        <div className="bubble shell-command selectable">
          <span className="bang" aria-hidden>
            !
          </span>
          {text.slice(2)}
        </div>
      ) : (
        <div className="bubble selectable">{text}</div>
      )}
    </div>
  );
}

const piece = (p: LivePiece) => (
  <div className="claude live" key={`live-${p.key}`}>
    <LiveMarkdown text={p.text} ended={p.ended !== null} />
  </div>
);

export function Transcript({
  id,
  bottomPad,
  onScrollState,
  liveText = "",
  sent = [],
  running = false,
  settled = true,
  tail = null,
  tailKey = null,
  marks = [],
  away = null,
}: {
  id: string;
  bottomPad: number;
  onScrollState: (s: { scrolled: boolean; atBottom: boolean }) => void;
  liveText?: string;
  sent?: string[];
  /** A chat is running in this app right now. */
  running?: boolean;
  /** Claude is done and has nothing of yours waiting: a sent message's bubble can't still be on its way. */
  settled?: boolean;
  /** Shown after the last turn: the approval card Claude is waiting on. */
  tail?: ReactNode;
  tailKey?: string | null;
  /** Quiet lines at a moment in the chat ("Merged into main"): before the first message sent after it. */
  marks?: { key: string; at: string; node: ReactNode }[];
  away?: Away | null;
}) {
  const [items, setItems] = useState<TranscriptItem[]>([]);
  const [readFailed, setReadFailed] = useState(false);
  const hasMessages = useStore((s) => s.detail?.row.id === id && s.detail.totalItems > 0);
  // (Only with more than one person in the workspace.)
  const me = useStore((s) => s.sidebar?.people?.find((p) => p.me));
  const [firstSeq, setFirstSeq] = useState(0);
  const [newCount, setNewCount] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  /** The chat stays at its newest message, until you scroll up. */
  const atBottom = useRef(true);
  /** Where it was at the last scroll, to tell your scrolling from the page growing. */
  const was = useRef({ top: 0, height: 0 });
  /** The chat on screen: what was asked for another one is dropped. */
  const shownId = useRef(id);
  /** Which time a chat was opened: older messages asked for the last time aren't added to this one. */
  const visit = useRef(0);
  const loadingOlder = useRef(false);
  const anchor = useRef<{ height: number; top: number } | null>(null);
  /** The messages read since the chat was opened (null: none read yet). */
  const known = useRef<Set<string> | null>(null);
  /** Each sent message's bubble: when it came, and the newest message there was then (an older one with the same words isn't it). */
  const firstSeen = useRef(new Map<string, { at: number; seen: ReadonlySet<string> | null }>());
  const settledRef = useRef(settled);

  const load = useCallback(
    async (reason: "open" | "update") => {
      const mine = visit.current;
      if (reason === "open") setReadFailed(false);
      const page = await api.list.items(id, null, PAGE).catch(() => null);
      if (shownId.current !== id || mine !== visit.current) return;
      // A late or failed read mustn't erase a page we already have. The header
      // arrives separately, so it can already report messages while we wait.
      if (!page || (!page.items.length && useStore.getState().detail?.totalItems)) {
        setReadFailed(true);
        return;
      }
      setReadFailed(false);
      setItems((prev) => {
        if (reason === "update" && prev.length && page.items.length) {
          // Keep older pages already loaded; replace the tail with the fresh one.
          const keep = prev.filter((p) => p.seq < page.firstSeq);
          return [...keep, ...page.items];
        }
        return page.items;
      });
      if (reason === "open" || known.current === null) setFirstSeq(page.firstSeq);
      else setFirstSeq((f) => Math.min(f, page.firstSeq));
      const pendingTexts = useStore.getState().sent[id] ?? [];
      const now = Date.now();
      for (const t of [...firstSeen.current.keys()]) if (!pendingTexts.includes(t)) firstSeen.current.delete(t);
      for (const t of pendingTexts) if (!firstSeen.current.has(t)) firstSeen.current.set(t, { at: now, seen: known.current && new Set(known.current) });
      const messages = messageKeys(page.items);
      const before = known.current;
      const fresh = before ? messages.filter((m) => !before.has(m.key)).length : 0;
      if (reason === "update" && !atBottom.current && fresh) setNewCount((n) => n + fresh);
      known.current = new Set([...(before ?? []), ...messages.map((m) => m.key)]);
      // What you sent waits as a bubble until it arrives: a "!" command as "! command",
      // a slash command as "/name args". Compared with spacing evened out (a command's
      // arguments are recorded trimmed).
      const flat = (s: string) => s.replace(/\s+/g, " ").trim();
      const arrived = messages.flatMap(({ key, item: i }) =>
        i.kind === "user" ? [{ key, text: flat(sentLabel(i.text, i.images.length)), prefix: false }] : i.kind === "shell" ? [{ key, text: flat(`! ${i.command}`), prefix: true }] : i.kind === "command" ? [{ key, text: flat(`/${i.name} ${i.args}`), prefix: true }] : [],
      );
      // A very long command is kept shortened (ending in "…"): it still counts as arrived.
      const same = (a: { text: string; prefix: boolean }, t: string) => a.text === t || (a.prefix && a.text.endsWith("…") && t.startsWith(a.text.slice(0, -1)));
      const landed = pendingTexts.filter((t) => arrived.some((a) => !firstSeen.current.get(t)!.seen?.has(a.key) && same(a, flat(t))));
      // Claude has nothing waiting and has finished: a bubble still here (Claude Code
      // recorded the words differently) stands for nothing more, so it goes. Only one
      // seen a while, so one just sent isn't taken for it.
      const stale = settledRef.current ? pendingTexts.filter((t) => !landed.includes(t) && now - firstSeen.current.get(t)!.at > STALE_SENT_MS) : [];
      for (const t of [...landed, ...stale]) firstSeen.current.delete(t);
      if (landed.length || stale.length) useStore.getState().clearSent(id, [...landed, ...stale]);
    },
    [id],
  );
  // Once Claude is done, a look again a little later clears what's left (nothing else may change the file).
  useEffect(() => {
    settledRef.current = settled;
    if (!settled) return;
    const t = window.setTimeout(() => void load("update"), STALE_SENT_MS + 500);
    return () => window.clearTimeout(t);
  }, [settled, load]);

  useLayoutEffect(() => {
    shownId.current = id;
    visit.current++;
    atBottom.current = true;
    was.current = { top: 0, height: 0 };
    anchor.current = null;
    loadingOlder.current = false;
    known.current = null;
    firstSeen.current = new Map();
    setNewCount(0);
    setItems([]);
    setFirstSeq(0);
    void load("open");
    const off = api.on("index-changed", (ids) => {
      if (!ids || ids.includes(id)) void load("update");
    });
    return off;
  }, [id, load]);

  // The reply being written, held until the chat has it (lib/live-text).
  const pieces = useRef<{ id: string; list: LivePiece[] }>({ id, list: [] });
  // What you send is at the bottom, and so are you from then on.
  const sentBefore = useRef({ id, n: sent.length });
  if (sentBefore.current.id === id && sent.length > sentBefore.current.n) {
    atBottom.current = true;
    if (pieces.current.id === id) pieces.current.list = pieces.current.list.map((p) => (p.ended === null ? p : { ...p, above: true }));
    const pending = sent[sent.length - 1];
    if (!firstSeen.current.has(pending)) firstSeen.current.set(pending, { at: Date.now(), seen: known.current && new Set(known.current) });
  }
  sentBefore.current = { id, n: sent.length };

  if (pieces.current.id !== id) pieces.current = { id, list: [] };
  pieces.current.list = noteLive(pieces.current.list, liveText, known.current, Date.now());
  // (Your message is in the chat, and what was written before it isn't: it never will be.)
  if (!sent.length) pieces.current.list = pieces.current.list.filter((p) => !p.above);
  const { left: piecesLeft, show: live } = settleLive(pieces.current.list, items, Date.now());
  pieces.current.list = piecesLeft;
  // The first one to be given up on: looked at again then, and so for each after it.
  const until = Math.min(...live.map((p) => (p.ended === null ? Infinity : p.ended + HOLD_MS)));
  const [, again] = useState(0);
  useEffect(() => {
    if (until === Infinity) return;
    const t = window.setTimeout(() => again((n) => n + 1), Math.max(0, until - Date.now()) + 100);
    return () => window.clearTimeout(t);
  }, [until]);

  // Stay pinned to the bottom when you were there; otherwise keep your place.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (anchor.current) {
      el.scrollTop = el.scrollHeight - anchor.current.height + anchor.current.top;
      anchor.current = null;
      loadingOlder.current = false;
      return;
    }
    if (atBottom.current) el.scrollTop = el.scrollHeight;
  }, [items, bottomPad, live.length, sent.length, tailKey]);

  // Fonts and images can grow the page after the first layout: stay at the bottom.
  useEffect(() => {
    const el = ref.current;
    const col = el?.firstElementChild;
    if (!el || !col) return;
    const ro = new ResizeObserver(() => {
      if (atBottom.current && !anchor.current) el.scrollTop = el.scrollHeight;
    });
    ro.observe(col);
    ro.observe(el);
    return () => ro.disconnect();
  }, [id]);

  const loadOlder = async () => {
    if (loadingOlder.current || firstSeq <= 0 || !items.length) return;
    loadingOlder.current = true;
    const mine = visit.current;
    const page = await api.list.items(id, items[0].seq, PAGE);
    if (visit.current !== mine) return;
    const el = ref.current;
    if (el) anchor.current = { height: el.scrollHeight, top: el.scrollTop };
    setFirstSeq(page.items.length ? page.firstSeq : 0);
    // (Older ones aren't new: neither a reply just written nor a message just sent.)
    const older = messageKeys(page.items).map((m) => m.key);
    const also = (seen: ReadonlySet<string> | null) => seen && new Set([...seen, ...older]);
    known.current = new Set([...(known.current ?? []), ...older]);
    pieces.current.list = pieces.current.list.map((p) => ({ ...p, seen: also(p.seen) }));
    for (const f of firstSeen.current.values()) f.seen = also(f.seen);
    setItems((prev) => [...page.items, ...prev]);
    if (!page.items.length) loadingOlder.current = false;
  };

  const onScroll = () => {
    const el = ref.current;
    if (!el) return;
    const { scrollTop: top, scrollHeight: height } = el;
    const left = height - top - el.clientHeight;
    // Only your scrolling up lets go of the bottom. The page also grows by itself (words, pictures,
    // code), which leaves the bottom further down with the place unchanged: that is followed.
    const up = top < was.current.top - 1 && height >= was.current.height;
    was.current = { top, height };
    atBottom.current = up ? left <= 1 : atBottom.current || left < 24;
    const bottom = atBottom.current;
    if (bottom && newCount) setNewCount(0);
    onScrollState({ scrolled: el.scrollTop > 4, atBottom: bottom });
    if (el.scrollTop < 800) void loadOlder();
  };

  useEffect(() => {
    const jump = () => {
      const el = ref.current;
      if (!el) return;
      atBottom.current = true;
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      setNewCount(0);
    };
    window.addEventListener("app:jump-bottom", jump);
    return () => window.removeEventListener("app:jump-bottom", jump);
  }, []);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent("app:new-count", { detail: newCount }));
  }, [newCount]);

  // (Kept while nothing in them changed: words arriving many times a second draw only themselves.)
  const awayKey = away ? `${away.since}|${away.until}|${away.who}` : "";
  const blocks = useMemo(() => toBlocks(items, away), [items, awayKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const lastClaude = blocks.map((b) => b.kind).lastIndexOf("claude");
  const switches = companySwitches(blocks);
  // Each mark goes before the first message of yours sent after it; the rest after the last turn.
  const markAt = new Map<number, ReactNode[]>();
  const marksLeft: ReactNode[] = [];
  for (const m of marks) {
    const t = Date.parse(m.at);
    const i = blocks.findIndex((b) => b.kind === "you" && !!b.item.ts && Date.parse(b.item.ts) > t);
    const node = <Fragment key={m.key}>{m.node}</Fragment>;
    if (i < 0) marksLeft.push(node);
    else markAt.set(i, [...(markAt.get(i) ?? []), node]);
  }
  return (
    <div
      ref={ref}
      className="transcript scroll"
      onScroll={onScroll}
      onClick={(e) => {
        const btn = (e.target as HTMLElement).closest("[data-copy]");
        if (btn) {
          const code = btn.closest(".code-block")?.querySelector("code")?.textContent ?? "";
          copy(code);
        }
      }}
    >
      <div className="column">
        {hasMessages && !items.length && !sent.length && !live.length && (
          readFailed ? (
            <div className="small-notice" role="alert">
              Couldn’t load messages. <Button className="btn-small" onClick={() => void load("open")}>Try again</Button>
            </div>
          ) : <div className="small-notice" role="status">Loading messages…</div>
        )}
        {blocks.map((b, i) => {
          if (b.kind === "you")
            return (
              <Fragment key={`u${b.item.seq}`}>
                {markAt.get(i)}
                {switches.has(i) && <AgentSwitch model={switches.get(i)!.model} ts={switches.get(i)!.ts} />}
                <div className="you">
                  <SentBy person={b.item.by} ts={b.item.ts} />
                  <UserImages images={b.item.images} conversationId={id} />
                  {b.item.text && <div className="bubble selectable">{b.item.text}</div>}
                </div>
              </Fragment>
            );
          if (b.kind === "away")
            return (
              <div className="away-line" role="note" key="away">
                {`This ${pcWord()} was away for ${howLong(Date.parse(b.away.until) - Date.parse(b.away.since))}. ${b.away.who} carried on.`}
              </div>
            );
          if (b.kind === "claude") return <ClaudeTurn key={`c${b.items[0].seq}`} items={b.items} last={i === lastClaude} running={running} conversationId={id} />;
          return <Other key={`o${b.item.seq}`} item={b.item} />;
        })}
        {marksLeft}
        {/* (One list: a piece that moves up above what you sent stays the same one.) */}
        {[...live.filter((p) => p.above).map(piece), ...sent.map((t, i) => <SentBubble key={`sent-${i}`} text={t} by={me} />), ...live.filter((p) => !p.above).map(piece)]}
        {tail && (
          <div className="transcript-tail" id="transcript-tail">
            {tail}
          </div>
        )}
        <div className="bottom-pad" style={{ height: bottomPad }} />
      </div>
    </div>
  );
}
