// Percy's own view: his chat with you, and, from its menu, what he knows, what he did and his
// settings, each in the chat's place (Figma "Percy (for review)" P5 to P16). Everything here shows
// what the main process keeps (src/percy, src/main/percy); it decides nothing by itself.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { awayLine, untilWords } from "../../percy/away";
import { LEVEL_ROWS, levelOf, MOST_ORDERS } from "../../percy/bounds";
import { BROWSER } from "../../percy/browser";
import { bubbles, typingMs } from "../../percy/bubbles";
import { callLength, callLine, dollars, voiceName, VOICES, type Call } from "../../percy/calls";
import { often } from "../../percy/look";
import { named, spoken } from "../../percy/messages";
import { MOSTS } from "../../percy/mind";
import { POINT_MAX } from "../../percy/note";
import { CAPS, imagesLabel, MOST_IMAGES, openLabel, PLAN, SECTIONS, type ImageRef, type Action, type AppView, type Away, type Company, type Eye, type Job, type LogEntry, type Message, type NotePoint, type Order, type PercySettings, type PercyState, type PlanView, type Section } from "../../percy/types";
import type { PhoneState } from "../../percy/telegram";
import { pose, STAGE_H, STAGE_W, type PoseName } from "../../pet/poses";
import { AttachChips } from "../components/AttachChips";
import { ConfirmSheet } from "../components/ConfirmSheet";
import { Icon } from "../components/Icon";
import { Markdown } from "../components/Markdown";
import { Picker, type PickerOption } from "../components/Picker";
import { Button, IconButton, Spinner, Toggle, ToolbarButton } from "../components/controls";
import { api } from "../lib/api";
import { dayLabel, modelLabel, SEP, time24 } from "../lib/format";
import { fitPicked, readImage, type Pending } from "../lib/images";
import { keyLabel } from "../lib/keys";
import { slots } from "../lib/slots";
import { useStore } from "../lib/store";
import { PercyAppCard, PercySiteCard } from "./AppCards";
import { modelMenu, useModelList } from "./Automations";
import { BrowserChip, BrowserPane } from "./Browser";
import { ImageViewer, type ShownImage } from "./InlineImages";
import { HisReaction, YourReaction } from "./Reactions";

const iso = (ms: number) => new Date(ms).toISOString();
export const clock = (ms: number) => time24(iso(ms));
export const dayOf = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
export const when = (ms: number) => (dayOf(ms) === dayOf(Date.now()) ? clock(ms) : `${dayLabel(dayOf(ms))}, ${clock(ms)}`);
export const tokens = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n % 1_000_000 ? 1 : 0)}m` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

/** "at 11:39", "tomorrow at 08:00", "on Sat 27 Dec at 08:00" */
export const atTime = (ms: number) => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return dayOf(ms) === dayOf(Date.now()) ? `at ${clock(ms)}` : dayOf(ms) === dayOf(d.getTime()) ? `tomorrow at ${clock(ms)}` : `on ${dayLabel(dayOf(ms))} at ${clock(ms)}`;
};

/** What he keeps, fresh whenever something changes (undefined: loading; null: he couldn't start). */
export function usePercy(): PercyState | null | undefined {
  const [s, setS] = useState<PercyState | null | undefined>(undefined);
  useEffect(() => {
    const off = api.on("percy", setS);
    void api.percy.state().then((x) => setS((now) => now ?? x), () => setS((now) => now ?? null));
    return off;
  }, []);
  return s;
}

type Px = (string | null | undefined)[];
/** Pixels as they are, `size` to a pixel. */
export function Pixels({ px, w, x0, y0, cols, rows, size, shift = 0 }: { px: Px; w: number; x0: number; y0: number; cols: number; rows: number; size: number; shift?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const c = canvas.current?.getContext("2d");
    if (!c) return;
    c.clearRect(0, 0, cols, rows);
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < cols; x++) {
        const ink = px[(y + y0) * w + x + x0];
        if (!ink) continue;
        c.fillStyle = ink;
        c.fillRect(x, y, 1, 1);
      }
  }, [px, w, x0, y0, cols, rows]);
  return <canvas ref={canvas} className="percy-bird" width={cols} height={rows} style={{ width: cols * size, height: rows * size, ...(shift ? { translate: `${shift}px` } : {}) }} aria-hidden />;
}

/** The pixel pigeon himself, as on the taskbar: `live` moves (not when Windows' animations are off). */
/** The middle of his body on the stage: what he holds sticks out to the side of it. */
const BODY_X = 31.5;
export function Bird({ size = 1, name = "idle", live = false, centred = false }: { size?: number; name?: PoseName; live?: boolean; centred?: boolean }) {
  const { frames, x0, y0, cols, rows } = useMemo(() => {
    const frames = pose(name, { coat: "percy" });
    let [x0, y0, x1, y1] = [STAGE_W, STAGE_H, 0, 0];
    for (const f of live ? frames : frames.slice(0, 1))
      f.grid.px.forEach((ink, i) => {
        if (!ink) return;
        const [x, y] = [i % STAGE_W, Math.floor(i / STAGE_W)];
        [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
      });
    return { frames, x0, y0, cols: x1 - x0 + 1, rows: y1 - y0 + 1 };
  }, [name, live]);
  const [at, setAt] = useState(0);
  const rounds = useRef(0);
  useEffect(() => (setAt(0), void (rounds.current = 0)), [frames]);
  useEffect(() => {
    if (!live || frames.length < 2 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // (Three rounds, then a rest: he isn't to draw your eye while you read.)
    const rest = at === 0 && rounds.current && rounds.current % 3 === 0 ? 8000 : 0;
    const t = setTimeout(() => {
      if (at === frames.length - 1) rounds.current++;
      setAt((at + 1) % frames.length);
    }, rest + Math.max(60, frames[at]?.ms ?? 500));
    return () => clearTimeout(t);
  }, [live, frames, at]);
  return <Pixels px={(frames[at] ?? frames[0]).grid.px} w={STAGE_W} {...{ x0, y0, cols, rows, size }} shift={centred ? Math.round((x0 + cols / 2 - BODY_X) * size) : 0} />;
}

/** Him at 16 by 16, drawn for the sidebar (Figma "Icon/percy"). */
const INK: Record<string, string> = { o: "#232B40", b: "#7488B5", s: "#5B6A8E", l: "#AABAD6", k: "#4A5878", n: "#6FA79C", m: "#8E7CB8", w: "#FFFFFF", e: "#24262E", y: "#F2B65A", p: "#E8806F" };
/** Percy among the logos of apps and models. */
export const PercyTile = () => (
  <span className="app-tile">
    <Pixels px={SMALL} w={16} x0={0} y0={0} cols={16} rows={16} size={1} />
  </span>
);
export const SMALL: Px = [
  ".........ooo....",
  "........obbbo...",
  ".......obbbbbo..",
  ".......obbweboo.",
  ".......obbeebyyo",
  "..ooo..obbbbbyo.",
  ".obbbooonnnnno..",
  "obbblllnnnmbbo..",
  "obbllllklkbbbo..",
  "osolllkklkbbbo..",
  ".ookkllllbbbo...",
  "...osskkssso....",
  "....oopoopo.....",
  ".....opoopo.....",
  ".....oppoppo....",
  "......oo.oo.....",
].flatMap((r) => [...r].map((c) => INK[c] ?? null));

/** The row at the top of the sidebar. */
export function PercyItem() {
  const open = useStore((s) => s.percy);
  const setPercy = useStore((s) => s.setPercy);
  const [unread, setUnread] = useState(0);
  const [here, setHere] = useState(false);
  useEffect(() => {
    void api.percy.brief().then((b) => (setUnread(b.on ? b.unread : 0), setHere(true)), () => {}); // not over the phone link
    return api.on("percy-brief", (b) => setUnread(b.on ? b.unread : 0));
  }, []);
  if (!here) return null;
  return (
    <>
    <div className="sb-header percy-head">Assistant</div>
    <button type="button" className="sb-item percy-item" aria-current={open} onClick={() => setPercy(true)}>
      <Pixels px={SMALL} w={16} x0={0} y0={0} cols={16} rows={16} size={1} />
      <span className="sb-label ellipsis">Percy</span>
      {unread > 0 && <span className="unread" role="img" aria-label={unread === 1 ? "1 new message" : `${unread} new messages`} />}
    </button>
    </>
  );
}

function ChatLink({ id, names, className }: { id: string; names: Record<string, string>; className?: string }) {
  return (
    <button type="button" className={`percy-link ellipsis${className ? ` ${className}` : ""}`} title={`Open ${names[id] ?? "the chat"}`} onClick={() => useStore.getState().openChat(id)}>
      {names[id] ?? "Open chat"}
    </button>
  );
}

const toast = (text: string, ok: boolean) => useStore.getState().toast({ text, icon: ok ? "check" : "alert" });

type Page = "knows" | "eyes" | "log";
const go = (percyPage: Page | null) => useStore.setState({ percyPage });
/** His settings are with all the others, in the Settings window. */
const settings = (page = "percy") => void api.app.showSettings(page);

export function PercyDetail({ sidebarToggle }: { sidebarToggle: boolean }) {
  const s = usePercy();
  const page = useStore((x) => x.percyPage);
  if (s === undefined) return <section className="detail" aria-label="Percy" />;
  if (s === null)
    return (
      <section className="detail" aria-label="Percy">
        <div className="detail-toolbar drag">{sidebarToggle && <SidebarToggle />}</div>
        <div className="empty">
          <div className="title">Percy couldn’t start</div>
          <div className="line">Your chats work as always. He’s back the next time Pigeon starts.</div>
        </div>
      </section>
    );
  if (!s.settings.on) return <Intro s={s} sidebarToggle={sidebarToggle} />;
  if (page === "knows") return <Knows s={s} />;
  if (page === "eyes") return <Eyes s={s} />;
  if (page === "log") return <Log s={s} />;
  return <PercyChat s={s} sidebarToggle={sidebarToggle} />;
}

function SidebarToggle() {
  return <IconButton icon="panel-left" label={`Show sidebar (${keyLabel("Ctrl+B")})`} onClick={() => window.dispatchEvent(new Event("app:toggle-sidebar"))} />;
}

/** What he knows, his list and Log: in the chat's place, with the way back. */
function PageOf({ title, sub, back = null, children }: { title: string; sub: string; back?: Page | null; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest?.("input, textarea");
      if (e.defaultPrevented || document.querySelector(".menu, .scrim, .popover, [role=dialog]")) return;
      if ((e.key === "Escape" && !typing) || (e.key === "ArrowLeft" && e.altKey)) (e.preventDefault(), go(back));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [back]);
  return (
    <section className="detail auto-detail percy-page" aria-label={title}>
      <div className="detail-toolbar drag with-back">
        <IconButton icon="arrow-left" label={`Back (${keyLabel("Alt+Left")})`} onClick={() => go(back)} />
        <div className="detail-title">
          <span className="t1 ellipsis">
            <span className="title-text">{title}</span>
          </span>
          <span className="t2 ellipsis">{sub}</span>
        </div>
      </div>
      <div className="auto-body scroll">{children}</div>
    </section>
  );
}

// ------------------------------------------------------------------ the top of his chat

/** A button with a menu (or a card) under it; Escape and a click elsewhere close it. */
function Under({ button, className, label, children }: { button: (open: boolean, toggle: () => void) => ReactNode; className: string; label: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const items = () => [...(box.current?.querySelectorAll<HTMLElement>(".menu-item") ?? [])];
    items()[0]?.focus();
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        (e.preventDefault(), e.stopPropagation());
        setOpen(false);
        box.current?.querySelector<HTMLElement>("button")?.focus();
      }
      const at = items().indexOf(document.activeElement as HTMLElement);
      if (at >= 0 && (e.key === "ArrowDown" || e.key === "ArrowUp")) (e.preventDefault(), items()[(at + (e.key === "ArrowDown" ? 1 : items().length - 1)) % items().length].focus());
    };
    window.addEventListener("mousedown", away);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("mousedown", away);
      window.removeEventListener("keydown", key, true);
    };
  }, [open]);
  return (
    <div className="percy-under" ref={box}>
      {button(open, () => setOpen(!open))}
      {open && (
        <div className={`menu ${className}`} role={className.includes("percy-menu") ? "menu" : "dialog"} aria-label={label}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}
function MenuItem({ icon, children, onClick }: { icon: string; children: string; onClick: () => void }) {
  return (
    <button type="button" className="menu-item" role="menuitem" onMouseEnter={(e) => e.currentTarget.focus()} onClick={onClick}>
      <Icon name={icon} />
      <span className="text">{children}</span>
    </button>
  );
}

/** "Restarted Checkout page": the chat's name without its quotes. */
export const did = (e: LogEntry, names: Record<string, string>) => (e.chat && names[e.chat] ? e.what.replace(`“${names[e.chat]}”`, names[e.chat]) : e.what);
const DOING: [RegExp, string][] = [[/^Restarted /, "Restarting "], [/^Nudged /, "Nudging "], [/^Retried /, "Retrying "], [/^Moved /, "Moving "], [/^Carried on with /, "Carrying on with "], [/^Resumed /, "Resuming "], [/^Started /, "Starting "]];
/** What he is up to, in a line, and how he looks. */
export function mood(s: PercyState): { line: string; look: PoseName } {
  if (s.call) return { line: "On the phone with you", look: s.call.thinking ? "reading" : "idle" };
  if (s.ringing) return { line: "Calling you…", look: "idle" };
  if (s.snoozedUntil && s.snoozedUntil > Date.now()) return { line: `Snoozed until ${when(s.snoozedUntil)}`, look: "sleep" };
  if (s.busy) return { line: `${s.busy}…`, look: "reading" };
  if (s.fixing) {
    const last = [...s.log].sort((a, b) => b.at - a.at).find((e) => e.chat === s.fixing);
    const verb = last && DOING.find(([was]) => was.test(last.what));
    return { line: last && verb ? did(last, s.chats).replace(verb[0], verb[1]) : `Getting ${s.chats[s.fixing] ?? "a chat"} going again`, look: "fixing" };
  }
  if (s.away) return { line: awayLine(s.away.until, Date.now()), look: "idle" };
  if (Object.values(s.actions).some((a) => a.state === "waiting")) return { line: "Waiting for your yes", look: "message" };
  if (!s.watch.pc) return { line: "Not on watch: he can’t reach the sync", look: "offline" };
  const eyes = s.eyes.filter((e) => e.state === "on").length;
  if (eyes) return { line: `Keeping an eye on ${eyes === 1 ? "1 thing" : `${eyes} things`}`, look: "idle" };
  return { line: `Watching ${s.watching > 1 ? `${s.watching} chats` : s.watching ? "1 chat" : "your chats"} from ${s.watch.pc}`, look: "idle" };
}

function Top({ s, sidebarToggle }: { s: PercyState; sidebarToggle: boolean }) {
  const browser = useStore((x) => x.browser?.scope === "percy" ? x.browser : null);
  const { line, look } = mood(s);
  const snoozed = !!s.snoozedUntil && s.snoozedUntil > Date.now();
  const snooze = (hours: number | null) => {
    const t = new Date();
    if (hours) t.setHours(t.getHours() + hours);
    else {
      t.setDate(t.getDate() + 1);
      t.setHours(8, 0, 0, 0);
    }
    void api.percy.snooze(t.getTime());
  };
  const jobs = s.jobs.filter((j) => j.state === "waiting" || j.state === "running");
  const waiting = jobs.filter((j) => j.state === "waiting").length;
  return (
    <div className={`detail-toolbar drag percy-top${sidebarToggle ? " with-back" : ""}`}>
      {sidebarToggle && <SidebarToggle />}
      {browser?.open && !browser.shown && <BrowserChip state={browser} />}
      {/* Himself, in the middle; in one line where there is little room (P17 to P19). */}
      <div className="percy-self">
        <span className="percy-big">
          <Bird name={look} size={2} live centred />
        </span>
        <Under
          label="Percy"
          className="percy-menu"
          button={(open, toggle) => (
            <button type="button" className="percy-name" aria-label="Percy: more" aria-haspopup="menu" aria-expanded={open} title={s.shared ? "Only you see this chat, on this PC" : "Only you see this chat, on all your PCs"} onClick={toggle}>
              <span className="percy-little">
                <Bird name={look} live />
              </span>
              Percy
              <Icon name="chevron-down" size={14} />
            </button>
          )}
        >
          {(close) => (
            <>
              <MenuItem icon="book-open" onClick={() => go("knows")}>
                Knowledge
              </MenuItem>
              <MenuItem icon="eye" onClick={() => go("eyes")}>
                Keeping an eye on
              </MenuItem>
              <MenuItem icon="history" onClick={() => go("log")}>
                Log
              </MenuItem>
              <MenuItem icon="settings" onClick={() => (close(), settings())}>
                Settings
              </MenuItem>
            </>
          )}
        </Under>
        <span className="percy-doing ellipsis" role="status">
          {line}
        </span>
      </div>
      <span className="spacer" />
      {jobs.length > 0 && (
        <Under
          label="What carries on later"
          className="percy-waits"
          button={(open, toggle) => (
            <ToolbarButton icon="clock" aria-expanded={open} onClick={toggle}>
              {waiting ? `${waiting} waiting` : `${jobs.length} running`}
            </ToolbarButton>
          )}
        >
          {() => <Waits s={s} />}
        </Under>
      )}
      {s.away && (
        <ToolbarButton icon="clock" onClick={() => void api.percy.endAway("said")}>
          I’m back
        </ToolbarButton>
      )}
      {snoozed ? (
        <Button onClick={() => void api.percy.snooze(null)}>Wake him</Button>
      ) : (
        <Under label="Snooze" className="percy-menu" button={(open, toggle) => <IconButton icon="bell" label="Snooze" aria-expanded={open} onClick={toggle} />}>
          {(close) => (
            <>
              <MenuItem icon="clock" onClick={() => (close(), snooze(1))}>
                For an hour
              </MenuItem>
              <MenuItem icon="moon" onClick={() => (close(), snooze(null))}>
                Until tomorrow, 08:00
              </MenuItem>
            </>
          )}
        </Under>
      )}
    </div>
  );
}

function Waits({ s }: { s: PercyState }) {
  const live = (j: Job) => j.state === "waiting" || j.state === "running";
  const later = s.jobs.filter((j) => j.kind === "resume" && live(j)).sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
  // A list you gave him, whole: what is done of it, too.
  const lists = new Set(s.jobs.filter((j) => j.kind === "night" && live(j)).map((j) => j.list));
  const night = s.jobs.filter((j) => j.kind === "night" && lists.has(j.list) && j.state !== "cancelled").sort((a, b) => a.createdAt - b.createdAt || a.order - b.order);
  return (
    <>
      {later.length > 0 && (
        <>
          <div className="percy-label">Carries on later</div>
          <div className="auto-card">
            {later.map((j) => (
              <JobRow key={j.id} j={j} names={s.chats} line={`${j.state === "running" ? "Running now" : j.at ? (j.at > Date.now() ? when(j.at) : "Next") : "When the limit resets"}${SEP}${modelLabel(j.model) ?? PLAN[j.company]}`} />
            ))}
          </div>
        </>
      )}
      {night.length > 0 && (
        <>
          <div className="percy-label">{night.every((j) => dayOf(j.createdAt) === dayOf(Date.now()) || new Date().getHours() < 12) ? "Tonight’s list" : "Your list"}</div>
          <div className="auto-card">
            {night.map((j, i) => {
              const before = night.slice(0, i).findLastIndex(live);
              const time = j.state === "running" ? "running now" : j.state === "waiting" ? (j.at && j.at > Date.now() ? `after ${when(j.at)}` : before >= 0 ? `when ${before + 1} is done` : "next") : j.state === "failed" ? "it didn’t finish" : j.endedAt ? clock(j.endedAt) : "done";
              return (
                <JobRow key={j.id} j={j} names={s.chats} line={`${modelLabel(j.model) ?? PLAN[j.company]}${SEP}${time}`} lead={j.state === "running" ? <Spinner size={14} /> : j.state === "done" ? <Icon name="check" size={14} className="ok" /> : j.state === "failed" ? <Icon name="circle-alert" size={14} className="bad" /> : <span>{i + 1}</span>} />
              );
            })}
          </div>
        </>
      )}
    </>
  );
}

function JobRow({ j, names, line, lead }: { j: Job; names: Record<string, string>; line: string; lead?: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const name = (j.chat && names[j.chat]) || j.title;
  return (
    <div className="auto-run percy-job">
      {lead && <span className="lead">{lead}</span>}
      <div className="text">
        {j.chat ? (
          <button type="button" className="title ellipsis" title={`Open ${name}`} onClick={() => useStore.getState().openChat(j.chat!)}>
            {name}
          </button>
        ) : (
          <span className="title ellipsis">{name}</span>
        )}
        <span className="sub ellipsis">{line}</span>
      </div>
      {j.state === "waiting" && (
        <>
          {j.kind === "resume" && (
            <Button
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void api.percy.startJob(j.id).then((r) => !r.ok && toast(r.err ?? "It couldn’t start.", false)).finally(() => setBusy(false));
              }}
            >
              Start now
            </Button>
          )}
          <IconButton icon="x" label="Cancel" onClick={() => void api.percy.cancelJob(j.id)} />
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ what he knows

function Knows({ s }: { s: PercyState }) {
  return (
    <PageOf title="Knowledge" sub="He writes this himself. What you change stays.">
      <div className="percy-sections">
        {SECTIONS.map((sec) => (
          <KnownSection key={sec.key} section={sec.key} label={sec.label} points={s.note.filter((p) => p.section === sec.key)} names={s.chats} />
        ))}
      </div>
    </PageOf>
  );
}

function KnownSection({ section, label, points, names }: { section: Section; label: string; points: NotePoint[]; names: Record<string, string> }) {
  const [editing, setEditing] = useState<string | null>(null); // a point's id, or "new"
  return (
    <>
      <div className="percy-label with-add">
        <span>{label}</span>
        <IconButton icon="plus" size={14} label={`Add to ${label}`} onClick={() => setEditing("new")} />
      </div>
      {(points.length > 0 || editing === "new") && (
        <div className="auto-card">
          {editing === "new" && <PointEdit text="" onDone={(text) => (text && void api.percy.editPoint(null, { text, section }), setEditing(null))} />}
          {points.map((p) =>
            editing === p.id ? (
              <PointEdit key={p.id} text={p.text} onDone={(text) => (text && text !== p.text && void api.percy.editPoint(p.id, { text }), setEditing(null))} />
            ) : (
              <div key={p.id} className="auto-run percy-point">
                <div className="text">
                  <span className="title selectable">{named(p.text, names)}</span>
                  <span className="sub percy-from">
                    <span>{[...openLabel(p.open, Date.now()), dayLabel(dayOf(p.at)), p.yours ? "You wrote this" : p.chat ? null : p.from].filter(Boolean).join(SEP)}</span>
                    {p.chat && <ChatLink id={p.chat} names={names} />}
                  </span>
                </div>
                <span className="percy-tools">
                  <IconButton icon="pencil" size={14} label="Edit" onClick={() => setEditing(p.id)} />
                  <IconButton icon="trash-2" size={14} label="Delete" onClick={() => void api.percy.editPoint(p.id, null)} />
                </span>
              </div>
            ),
          )}
        </div>
      )}
    </>
  );
}

function PointEdit({ text, onDone }: { text: string; onDone: (text: string | null) => void }) {
  const [v, setV] = useState(text);
  const left = useRef(false);
  const done = (x: string | null) => {
    if (left.current) return;
    left.current = true;
    onDone(x);
  };
  return (
    <div className="auto-run percy-point">
      <textarea
        autoFocus
        rows={2}
        maxLength={POINT_MAX}
        value={v}
        aria-label="Note"
        onChange={(e) => setV(e.target.value)}
        onBlur={() => done(v.trim() || null)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) (e.preventDefault(), done(v.trim() || null));
          if (e.key === "Escape") (e.stopPropagation(), done(null));
        }}
      />
    </div>
  );
}

// ------------------------------------------------------------------ what he keeps an eye on

const STOPPED_SHOWN = 20;
function Eyes({ s }: { s: PercyState }) {
  const now = s.eyes.filter((e) => e.state === "on");
  const stopped = s.eyes.filter((e) => e.state === "stopped").slice(0, STOPPED_SHOWN);
  const moments = s.moments ?? [];
  return (
    <PageOf title="Keeping an eye on" sub="His own list. He adds and drops things himself.">
      {!now.length && !moments.length && <div className="auto-none">Nothing yet. He makes this list himself as he gets to know your work.</div>}
      <div className="percy-sections">
        {moments.length > 0 && <div className="percy-label">He comes back to</div>}
        {moments.map((m) => (
          <div key={m.id} className="percy-log percy-eye">
            <span className="run-dot off" role="img" aria-label="Still to come" />
            <div className="text">
              <span className="title">{named(m.what, s.chats)}</span>
            </div>
            <div className="end">
              <span>{when(m.at)}</span>
              <button type="button" className="percy-link" aria-label={`Remove: ${named(m.what, s.chats)}`} onClick={() => void api.percy.stopEye(m.id)}>
                Remove
              </button>
            </div>
          </div>
        ))}
        {now.length > 0 && <div className="percy-label">Now</div>}
        {now.map((e) => (
          <EyeRow key={e.id} e={e} names={s.chats} />
        ))}
        {stopped.length > 0 && <div className="percy-label">He stopped looking at</div>}
        {stopped.map((e) => (
          <EyeRow key={e.id} e={e} names={s.chats} />
        ))}
      </div>
    </PageOf>
  );
}

function EyeRow({ e, names }: { e: Eye; names: Record<string, string> }) {
  const on = e.state === "on";
  // (Red: what he saw at his last look went into his notebook.)
  const noted = on && !!e.noted && e.noted.at === e.lastAt;
  return (
    <div className="percy-log percy-eye">
      <span className={`run-dot ${!on ? "off" : noted ? "bad" : "ok"}`} role="img" aria-label={!on ? "He stopped looking" : noted ? "He noticed something" : "Nothing to note"} />
      <div className="text">
        <span className="title">{named(e.what, names)}</span>
        <span className="sub">{named(on ? e.why : (e.stopped?.why ?? ""), names)}</span>
        {on && e.found && e.lastAt && <span className="sub">{`${when(e.lastAt)}: ${named(e.found, names)}`}</span>}
      </div>
      <div className="end">
        <span>{on ? often(e.every) : dayLabel(dayOf(e.stopped?.at ?? e.at))}</span>
        {on && (
          <button type="button" className="percy-link" aria-label={`Remove: ${named(e.what, names)}`} onClick={() => void api.percy.stopEye(e.id)}>
            Remove
          </button>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ what he did

/** Green: done. Amber: waits for you, or nobody knows whether it was done. Red: it didn't work. Grey: left alone. */
export function dot(e: LogEntry): [string, string] {
  if (e.quiet) return ["off", e.quiet === "held" ? "Kept for later" : "Left alone"];
  if (e.unsure) return ["review", "No answer came: it may have been done"];
  return { ok: ["ok", "Worked"], failed: ["bad", "Failed"], waiting: ["review", "Waiting for you"], no: ["off", "You said no"], started: ["off", "Started"] }[e.outcome] as [string, string];
}

function Log({ s }: { s: PercyState }) {
  const log = [...s.log].sort((a, b) => b.at - a.at);
  const [undoing, setUndoing] = useState<string | null>(null);
  const undo = (e: LogEntry) => {
    setUndoing(e.id);
    void api.percy.undo(e.id).then((r) => toast(r.ok ? "Undone" : (r.err ?? "It couldn’t be undone."), r.ok)).finally(() => setUndoing(null));
  };
  return (
    <PageOf title="Log" sub="What he did, what he left alone, and why">
      {!log.length && <div className="auto-none">Nothing yet.</div>}
      <div className="percy-sections">
        {log.map((e, i) => (
          <div key={e.id}>
            {(i === 0 || dayOf(log[i - 1].at) !== dayOf(e.at)) && <div className="percy-label">{dayLabel(dayOf(e.at))}</div>}
            <div className="percy-log">
              <span className={`run-dot ${dot(e)[0]}`} role="img" aria-label={dot(e)[1]} />
              <div className="text">
                {e.chat && s.chats[e.chat] ? (
                  <button type="button" className={`title${e.undone ? " undone" : ""}`} title={e.exact ?? `Open ${s.chats[e.chat]}`} onClick={() => useStore.getState().openChat(e.chat!)}>
                    {named(did(e, s.chats), s.chats)}
                  </button>
                ) : (
                  <span className={`title${e.undone ? " undone" : ""}`} title={e.exact}>
                    {named(e.what, s.chats)}
                  </span>
                )}
                <span className="sub">{e.chat ? spoken({ id: e.id, tone: "info", text: e.why, chat: e.chat }, s.chats).text : e.why}</span>
              </div>
              <div className="end">
                <span title={[e.pc, e.by === "you" ? "You asked" : "By himself"].join(SEP)}>{clock(e.at)}</span>
                {e.undone ? (
                  <span>Undone</span>
                ) : (
                  e.undo && (
                    <button type="button" className="percy-link" disabled={undoing === e.id} onClick={() => undo(e)}>
                      Undo
                    </button>
                  )
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </PageOf>
  );
}

// ------------------------------------------------------------------ how far he may go

export const LIMITS: PickerOption<"same" | "look" | "never">[] = [
  { value: "same", label: "Same as above" },
  { value: "look", label: "Look only" },
  { value: "never", label: "Never" },
];
// ------------------------------------------------------------------ his chat

const QUICK: { label: string; text: string; send: boolean }[] = [
  { label: "What did I miss?", text: "What happened while I was out?", send: true },
  { label: "How’s everything going?", text: "How is everything going?", send: true },
  { label: "Plan the night", text: "Plan the night. Run these in order, around my limits:\n1. ", send: false },
  { label: "Tidy up", text: "Tidy up: suggest names, tags and chats to archive.", send: true },
];

function PercyChat({ s, sidebarToggle }: { s: PercyState; sidebarToggle: boolean }) {
  const at = useStore((x) => x.percyAt);
  const box = useRef<HTMLDivElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [pad, setPad] = useState(150);
  const [lit, setLit] = useState<string | null>(null);
  // What was new when you opened it (opening it reads it).
  const [firstNew] = useState(() => s.messages.find((m) => !m.read && m.kind !== "you")?.id ?? null);
  useEffect(() => {
    void api.percy.open(true);
    return () => void api.percy.open(false);
  }, []);
  useLayoutEffect(() => {
    if (!foot.current) return;
    const ro = new ResizeObserver(() => foot.current && setPad(foot.current.offsetHeight + 12));
    ro.observe(foot.current);
    return () => ro.disconnect();
  }, []);
  const show = (id: string) => box.current?.querySelector(`[data-m="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "start" });
  // Opens at what is new, else at the end; and follows the end while you are there.
  useLayoutEffect(() => {
    if (firstNew && !at) {
      stick.current = false;
      show(firstNew);
    }
  }, []);
  const last = s.messages.at(-1);
  // (What you write yourself brings you back to the end.)
  const yours = s.messages.findLast((m) => m.kind === "you")?.id;
  const seen = useRef(yours);
  useLayoutEffect(() => {
    if (yours !== seen.current) stick.current = true;
    seen.current = yours;
    if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [last?.id, s.busy, pad]);
  // Asked for by the pigeon, a notification or the column beside: that message, marked for a moment.
  const asked = at && s.messages.some((m) => m.id === at.id) ? at : null;
  useEffect(() => {
    if (!asked) return;
    stick.current = false;
    show(asked.id);
    setLit(asked.id);
    // (Once: coming back from his notes or settings doesn't go there again.)
    const t = setTimeout(() => (setLit(null), useStore.setState({ percyAt: null })), 2400);
    return () => clearTimeout(t);
  }, [asked?.id, asked?.n]);

  // Cards that wait for your yes and aren't on the screen: a button above the message box goes to them.
  const [away, setAway] = useState<string[]>([]);
  const look = () => {
    const view = box.current?.getBoundingClientRect();
    if (!view) return;
    const gone = [...box.current!.querySelectorAll<HTMLElement>(".percy-ask.waiting")].filter((x) => {
      const r = x.getBoundingClientRect();
      return r.bottom < view.top + (document.querySelector<HTMLElement>(".percy-top")?.offsetHeight ?? 52) + 28 || r.top > view.bottom - pad;
    });
    const ids = gone.map((x) => x.closest<HTMLElement>("[data-m]")!.dataset.m!);
    setAway((now) => (now.join() === ids.join() ? now : ids));
  };
  useLayoutEffect(look);
  // His bubbles come one by one: the end is followed, and what is out of sight looked at again.
  const column = useRef<HTMLDivElement>(null);
  const grown = useRef(() => {});
  grown.current = () => {
    if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight;
    look();
  };
  useLayoutEffect(() => {
    const ro = new ResizeObserver(() => grown.current());
    ro.observe(column.current!);
    return () => ro.disconnect();
  }, []);
  // Only what he says while you are here is typed out.
  const [old] = useState(() => new Set(s.messages.map((m) => m.id)));
  /** The same one speaks again within a few minutes: one group, with the time below its last. */
  const goesOn = (a: Message | undefined, b: Message | undefined) => !!a && !!b && a.kind !== "you" && b.kind !== "you" && ![a.kind, b.kind].some((k) => k === "status" || k === "call") && b.id !== firstNew && dayOf(a.at) === dayOf(b.at) && b.at - a.at < 5 * 60_000;

  const links = (e: React.MouseEvent) => {
    const a = (e.target as HTMLElement).closest?.("a");
    const id = /^chat:([\w-]+)$/.exec(a?.getAttribute("href") ?? "")?.[1];
    if (!id) return;
    e.preventDefault();
    useStore.getState().openChat(id);
  };
  const cap = s.settings.cap;
  const newest = s.messages.findLast((m) => m.kind === "answer" || m.kind === "said" || m.kind === "ask")?.id;
  // The browser beside him, once a card of his has opened a page there; put away again, his chat is as it was.
  const web = useStore((x) => (x.browser?.scope === "percy" && x.browser.shown ? x.browser : null));
  // (A scroll bar that shows goes along with his chat's new width.)
  useEffect(() => void window.dispatchEvent(new Event("resize")), [!!web]);
  return (
    <section className={`detail percy-chat${web ? " browser-beside" : ""}`} aria-label="Chat with Percy">
      <Top s={s} sidebarToggle={sidebarToggle} />
      {web && <BrowserPane state={web} />}
      <div className="scroll-fade on" />
      <div
        ref={box}
        className="transcript scroll"
        onClick={links}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
          look();
        }}
      >
        <div className="column percy-column" aria-live="polite" ref={column}>
          {s.messages.map((m, i) => (
            <div key={m.id} data-m={m.id} className={`percy-msg${lit === m.id ? " lit" : ""}${goesOn(s.messages[i - 1], m) ? " joined" : ""}`}>
              {(i === 0 || dayOf(s.messages[i - 1].at) !== dayOf(m.at)) && <div className="percy-day">{dayLabel(dayOf(m.at))}</div>}
              {m.id === firstNew && <div className="percy-new">New</div>}
              <Bubble m={m} s={s} typed={!old.has(m.id)} more={goesOn(m, s.messages[i + 1])} newest={m.id === newest} />
            </div>
          ))}
          {s.busy && (
            <div className="percy-busy" role="status">
              <Typing />
              <span className="sr-only">{s.busy}</span>
            </div>
          )}
          <div className="bottom-pad" style={{ height: pad }} />
        </div>
      </div>
      <div className="composer-wrap" ref={foot}>
        {away.length > 0 && (
          <div className="percy-need">
            <ToolbarButton icon="circle-alert" onClick={() => (show(away[0]), setLit(away[0]), setTimeout(() => setLit(null), 2400))}>
              {away.length === 1 ? "1 needs your yes" : `${away.length} need your yes`}
            </ToolbarButton>
          </div>
        )}
        {cap > 0 && s.used.today >= cap && (
          <div className="percy-cap" role="status">
            <Icon name="gauge" size={14} />
            <span>He has used today’s {tokens(cap)} tokens and answers again tomorrow. He still watches your chats.</span>
            <Button kind="plain" onClick={() => settings()}>
              Change
            </Button>
          </div>
        )}
        <Composer />
      </div>
    </section>
  );
}

/** `chat:<id>` in his answers, as a link with the chat's name. */
function withNames(text: string, names: Record<string, string>) {
  return text.replace(/(?:\]\()?\bchat:([0-9a-f]{8}-[0-9a-f-]{27})/gi, (all, id: string) => (all.startsWith("](") ? all : `[${(names[id] ?? "this chat").replace(/[[\]\\`*_<>]/g, "\\$&")}](chat:${id})`));
}

/** He is typing. */
export const Typing = () => (
  <div className="percy-bubble percy-typing" aria-hidden="true">
    <i />
    <i />
    <i />
  </div>
);

/** `typed`: said while you look, so his bubbles come one by one. `more`: he goes on in the next message. `newest`: his last. */
export function Bubble({ m, s, typed, more, newest = false }: { m: Message; s: PercyState; typed: boolean; more: boolean; newest?: boolean }) {
  const said = useMemo(() => (m.kind === "you" ? [] : bubbles(m.text)), [m.kind, m.text]);
  const [shown, setShown] = useState(() => (typed && !matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : Infinity));
  const next = said[shown];
  useEffect(() => {
    if (next === undefined) return;
    const t = setTimeout(() => setShown((n) => n + 1), typingMs(next));
    return () => clearTimeout(t);
  }, [next, shown]);
  if (m.kind === "you")
    return (
      <div className="you">
        {m.images?.length ? <SentImages images={m.images} /> : null}
        {m.text ? (
          <div className="bubble selectable">
            {m.text}
            <HisReaction m={m} s={s} />
          </div>
        ) : (
          <HisReaction m={m} s={s} />
        )}
        {m.waits && (
          <div className="percy-meta">
                        {m.waits.until ? `He answers at ${when(m.waits.until)}` : "He answers when a plan has room"}
            <button type="button" className="percy-link" onClick={() => void api.percy.retry(m.id)}>
              Try now
            </button>
          </div>
        )}
        {m.failed && !m.waits && (
          <div className="percy-meta">
            <button type="button" className="percy-link" onClick={() => void api.percy.retry(m.id)}>
              Try again
            </button>
          </div>
        )}
      </div>
    );
  if (m.kind === "call") return <CallLine m={m} />;
  // (The app's own line, when he couldn't think: not his words, so no bubble.)
  if (m.kind === "status")
    return (
      <div className="percy-status" role="status">
        {m.text}
      </div>
    );
  const act = m.action ? s.actions[m.action] : null;
  return (
    <div className="percy-said">
      {said.slice(0, shown).map((text, i) => (
        <div key={i} className={typed ? "percy-bubble new" : "percy-bubble"} data-n={i}>
          <Markdown text={withNames(text, s.chats)} />
          <YourReaction m={m} n={i} s={s} tab={newest && i === Math.min(shown, said.length) - 1} />
        </div>
      ))}
      {next !== undefined && <Typing />}
      {next === undefined && m.action && (act ? <AskCard a={act} names={s.chats} said={m.text} /> : null)}
      {next === undefined && m.offers?.map((o) => <PercyAppCard key={o.id} app={o} />)}
      {next === undefined && m.sites?.map((o, i) => <PercySiteCard key={o.site} message={m.id} n={i} site={o} />)}
      {next === undefined && !more && <div className="percy-meta">{[clock(m.at), m.phone === "sent" ? "Also sent to your phone" : m.phone === "failed" ? "Didn’t reach your phone" : ""].filter(Boolean).join(SEP)}</div>}
    </div>
  );
}

/**
 * The pictures you sent with a message. They are files on the PC you wrote on: there they show, and
 * open whole, on your phone too; on another PC it says how many there were.
 */
const small = new Map<string, string>(); // (read once: to a phone each comes over its connection)
/** null: it isn't on this PC. undefined: the PC couldn't be asked (no connection, or an older Pigeon). */
const smallImage = async (id: string) => {
  const src = small.get(id) ?? (await api.percy.image(id).catch(() => undefined));
  if (src) small.set(id, src);
  return src;
};
function SentImages({ images }: { images: ImageRef[] }) {
  const [srcs, setSrcs] = useState<(string | null | undefined)[] | null>(null);
  const [open, setOpen] = useState<ShownImage | null>(null);
  const [again, setAgain] = useState(0);
  const ids = images.map((i) => i.id).join();
  useEffect(() => {
    let alive = true;
    // (Over a phone's connection they take a moment: until then it says how many.)
    const slow = setTimeout(() => setSrcs((now) => now ?? images.map(() => null)), 400);
    void Promise.all(images.map((i) => smallImage(i.id))).then((r) => (clearTimeout(slow), alive && setSrcs(r)));
    return () => {
      alive = false;
      clearTimeout(slow);
    };
  }, [ids, again]); // eslint-disable-line react-hooks/exhaustive-deps
  // (A phone that has its PC back.)
  const unasked = !!srcs?.includes(undefined);
  useEffect(() => {
    if (!unasked) return;
    const back = () => setAgain((n) => n + 1);
    window.addEventListener("app:resync-chat", back);
    return () => window.removeEventListener("app:resync-chat", back);
  }, [unasked]);
  if (!srcs) return null;
  const away = srcs.filter((s) => !s).length;
  const show = (i: number, src: string) => void api.percy.image(images[i].id, true).catch(() => null).then((whole) => setOpen({ ref: { mediaType: images[i].mediaType }, src: whole ?? src, digest: images[i].id, label: `Image you sent: ${images[i].name}` }));
  return (
    <>
      {away < srcs.length && (
        <div className="bubble-images">
          {srcs.map((src, i) =>
            src ? (
              <button type="button" key={images[i].id} className="bubble-image" aria-label={`Open image you sent${srcs.length > 1 ? ` ${i + 1}` : ""}`} onClick={() => show(i, src)}>
                <img src={src} alt={images[i].name} />
              </button>
            ) : null,
          )}
        </div>
      )}
      {away > 0 && (
        <div className="percy-images-away" title="They are kept on the PC you sent them from">
          <Icon name="image" size={14} />
          {away < srcs.length ? `${imagesLabel(away)} more` : imagesLabel(away)}
        </div>
      )}
      {open && <ImageViewer image={open} conversationId={null} close={() => setOpen(null)} />}
    </>
  );
}

/** "You called, 4 min": a call you had, as in any phone's list. It opens on what was said (Figma K6, K7); one of his that you didn't take has nothing to open (L3). */
function CallLine({ m }: { m: Message }) {
  const [open, setOpen] = useState(false);
  const line = m.call ? callLine(m.call) : "A call";
  if (m.call?.missed)
    return (
      <div className="percy-call">
        <Icon name="phone" size={14} />
        {line}
      </div>
    );
  return (
    <>
      <button type="button" className="percy-call" aria-haspopup="dialog" onClick={() => (slots.callWords ? slots.callWords(m.id) : setOpen(true))}>
        <Icon name="phone" size={14} />
        {line}
        <Icon name="chevron-right" size={12} />
      </button>
      {open && <CallSheet m={m} close={() => setOpen(false)} />}
    </>
  );
}
/** When it was, and for how long: "Today at 09:14, 4 min". */
export const callWhen = (c: Call) => `${dayLabel(dayOf(c.startedAt))} at ${clock(c.startedAt)}, ${callLength(c.seconds)}`;
/** What was said on a call (undefined: on its way; null: it can't be had). */
export function useCallWords(id: string): Call | null | undefined {
  const [c, setC] = useState<Call | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void api.percy.callWords(id).then((x) => live && setC(x), () => live && setC(null));
    return () => void (live = false);
  }, [id]);
  return c;
}
export function CallWords({ call }: { call: Call | null | undefined }) {
  if (call === undefined) return <p className="percy-status">One moment…</p>;
  const said = call?.lines.filter((l) => l.text.trim()) ?? [];
  if (!said.length) return <p className="percy-status">{call ? "Nothing was said." : "What was said can’t be shown right now."}</p>;
  return (
    <div className="percy-words">
      {said.map((l, i) =>
        l.who === "you" ? (
          <div key={i} className="you">
            <div className="bubble selectable">{l.text.trim()}</div>
          </div>
        ) : (
          <div key={i} className="percy-said">
            <div className="percy-bubble selectable">{l.text.trim()}</div>
          </div>
        ),
      )}
    </div>
  );
}
function CallSheet({ m, close }: { m: Message; close: () => void }) {
  const call = useCallWords(m.id);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    return () => before?.focus();
  }, []);
  // (Out of the chat's column, which draws nothing outside itself.)
  return createPortal(
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="s-dialog percy-call-sheet" ref={box} role="dialog" aria-modal="true" aria-labelledby="percy-call-title" tabIndex={-1} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), close())}>
        <div className="top">
          <div>
            <h2 id="percy-call-title">Your call</h2>
            <p className="s-detail">{m.call && callWhen(m.call)}</p>
          </div>
          <IconButton icon="x" label="Close" onClick={close} />
        </div>
        <div className="scroll words">
          <CallWords call={call} />
        </div>
      </div>
    </div>,
    document.body,
  );
}

const DONE: Record<Exclude<Action["state"], "waiting">, string> = { doing: "Doing it now", done: "Done", failed: "It didn’t work", no: "You said no" };

/** What he read back to you: kept, or not. */
const KEPT: typeof DONE = { doing: "Writing it down", done: "He keeps to this from now on", failed: "It wasn’t kept", no: "Not kept" };

/** What you want while you are away. */
const STANDS: typeof DONE = { ...KEPT, done: "You said yes" };

/** A thing that waits for your yes. Its title may be his words; below it is always what would really be done. */
function AskCard({ a, names, said }: { a: Action; names: Record<string, string>; said: string }) {
  const [sent, setSent] = useState(false);
  const say = (yes: boolean) => {
    setSent(true);
    void api.percy.decide(a.id, yes).finally(() => setSent(false));
  };
  const told = a.kind === "told" || a.kind === "away";
  const until = a.kind === "away" && typeof a.args.until === "number" ? `Until ${untilWords(a.args.until)}` : null;
  const app = a.kind === "app" && typeof a.args.app === "string" ? a.args.app : null;
  const exact = app && a.title.startsWith(`${app}: `) ? a.title.slice(app.length + 2).replace(/^./, (c) => c.toUpperCase()) : a.title;
  const sends = a.kind === "send" || (app && /^(send|reply|forward|post)/i.test(String(a.args.tool ?? "")));
  return (
    <div className={`percy-ask ${a.state}`} role="group" aria-label={a.what ?? a.title}>
      <div className="top">
        <span className="title">{a.what ? named(a.what, names) : exact}</span>
        {app ? <span className="sub">{a.what ? `${app}${SEP}${exact}` : app}</span> : until ? <span className="sub">{until}</span> : a.chat ? <ChatLink id={a.chat} names={names} className="sub" /> : null}
      </div>
      {a.why && a.why !== said && <div className="why">{named(a.why, names)}</div>}
      <div className="details selectable scroll">{a.what && !app ? `${a.title}\n${a.details}` : a.details}</div>
      {a.state === "waiting" ? (
        <div className="do">
          <Button kind="primary" disabled={sent} onClick={() => say(true)}>
            {told ? "Yes, that’s right" : a.kind === "start-chat" || a.kind === "night" ? "Yes, start it" : sends ? "Yes, send it" : "Yes, do it"}
          </Button>
          <Button
            kind="secondary"
            disabled={sent}
            onClick={() => {
              say(false);
              // (You say it again, the way you meant it.)
              if (told) document.querySelector<HTMLTextAreaElement>(".percy-chat .composer textarea")?.focus();
            }}
          >
            {told ? "Change" : "No"}
          </Button>
        </div>
      ) : (
        <div className={`state ${a.state}`}>
          {a.state === "doing" ? <Spinner size={14} /> : <Icon name={a.state === "done" ? "check" : a.state === "failed" ? "circle-alert" : "x"} size={14} />}
          <span>
            {(a.kind === "away" ? STANDS : told ? KEPT : DONE)[a.state]}
            {a.result ? `: ${a.result}` : ""}
          </span>
        </div>
      )}
    </div>
  );
}

let draft = ""; // kept while you look at a chat
let draftImages: Pending[] = [];
function Composer() {
  const [text, setText] = useState(draft);
  const [pending, setPending] = useState(draftImages);
  const [dragging, setDragging] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  draft = text;
  draftImages = pending;
  // Pictures for him: pasted, dropped or picked, as in a chat's message box (he takes fewer at a time).
  const attach = (images: Pending[]) =>
    setPending((prev) => {
      if (prev.length + images.length > MOST_IMAGES) toast(`Percy takes up to ${MOST_IMAGES} images at a time.`, false);
      return [...prev, ...images].slice(0, MOST_IMAGES);
    });
  const addFiles = async (files: FileList | File[]) => {
    const list = [...files];
    const ok = (await Promise.all(list.map(readImage))).filter((p): p is Pending => !!p);
    if (ok.length) attach(ok);
    if (ok.length < list.length) toast(ok.length ? `${list.length - ok.length} of them couldn’t be attached (images only).` : "Only PNG, JPEG, GIF or WebP images can be attached.", false);
  };
  const pick = async () => {
    const r = await api.app.pickFiles();
    const picked = await fitPicked(r.images);
    if (picked.images.length) attach(picked.images);
    if (picked.lost) toast("An image couldn’t be made small enough to attach.", false);
    else if (r.paths.length) toast("Only PNG, JPEG, GIF or WebP images can be sent to Percy.", false);
    area.current?.focus();
  };
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);
  const send = (t = text) => {
    // (A ready-made question goes by itself: what you attached waits for your own message.)
    const images = t === text ? pending : [];
    if (!t.trim() && !images.length) return;
    void api.percy.write(t, images.map(({ name, mediaType, data }) => ({ name, mediaType, data }))).catch(() => {
      // It didn't go: the pictures come back to the box.
      toast("That couldn’t be sent.", false);
      if (images.length) setPending((prev) => [...images, ...prev].slice(0, MOST_IMAGES));
    });
    if (t === text) (setText(""), setPending([]));
  };
  const ready = !!text.trim() || pending.length > 0;
  return (
    <>
      {!text && !pending.length && (
        <div className="percy-quick">
          {QUICK.map((q) => (
            <button
              key={q.label}
              type="button"
              className="chip"
              onClick={() => {
                if (q.send) return send(q.text);
                setText(q.text);
                requestAnimationFrame(() => (area.current?.focus(), area.current?.setSelectionRange(q.text.length, q.text.length)));
              }}
            >
              {q.label}
            </button>
          ))}
        </div>
      )}
      <div
        className={`composer percy-composer${dragging ? " dragging" : ""}`}
        onDragOver={(e) => {
          if ([...e.dataTransfer.items].some((i) => i.kind === "file")) (e.preventDefault(), setDragging(true));
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (e.dataTransfer.files.length) void addFiles(e.dataTransfer.files);
        }}
      >
        <AttachChips pending={pending} remove={(key) => setPending((prev) => prev.filter((x) => x.key !== key))} />
        <IconButton icon="plus" label="Attach an image" onClick={() => void pick()} />
        <textarea
          ref={area}
          rows={1}
          autoFocus
          value={text}
          aria-label="Message Percy"
          placeholder="Ask Percy, or give him something to do"
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
            if (files.length) (e.preventDefault(), void addFiles(files));
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) (e.preventDefault(), send());
          }}
        />
        <button type="button" className={`send${ready ? " ready" : ""}`} aria-label="Send" title="Send (Enter)" disabled={!ready} onClick={() => send()}>
          <Icon name="arrow-up" />
        </button>
      </div>
    </>
  );
}

export const DEFAULT = "percy-default";
export function ModelPicker({ value, onChange }: { value: string | null; onChange: (m: string | null) => void }) {
  const models = useModelList();
  const menu = modelMenu(models, value ?? DEFAULT);
  const options: PickerOption<string>[] = [{ value: DEFAULT, label: "Default" }, ...menu.options.filter((o) => o.value !== DEFAULT && o.value !== "default")];
  return <Picker label="Percy’s model" value={value === null ? DEFAULT : menu.value} options={options} onChange={(v) => onChange(v === DEFAULT ? null : v)} />;
}

// ------------------------------------------------------------------ off, and his settings

export const CAP_OPTIONS = CAPS.map((c) => ({ value: c, label: c ? `${tokens(c)} tokens` : "No cap" }));
export function CapPicker({ value, onChange }: { value: number; onChange: (c: number) => void }) {
  return <Picker label="Daily cap" value={value} options={CAPS.includes(value) ? CAP_OPTIONS : [{ value, label: `${tokens(value)} tokens` }, ...CAP_OPTIONS]} onChange={onChange} />;
}

/** One line of a settings card: what it is, a word on it, and its control. */
function Row({ label, detail, children, icon }: { label: ReactNode; detail?: ReactNode; children?: ReactNode; icon?: string }) {
  return (
    <div className="auto-row static">
      {icon && <Icon name={icon} />}
      <span className="k">
        {label}
        {detail && <span className="d">{detail}</span>}
      </span>
      {children && <span className="v">{children}</span>}
    </div>
  );
}

function Intro({ s, sidebarToggle }: { s: PercyState; sidebarToggle: boolean }) {
  const [model, setModel] = useState(s.settings.model);
  const [cap, setCap] = useState(s.settings.cap);
  return (
    <section className="detail auto-detail percy-page percy-start" aria-label="Percy">
      <div className={`detail-toolbar drag${sidebarToggle ? " with-back" : ""}`}>{sidebarToggle && <SidebarToggle />}</div>
      <div className="auto-body scroll percy-intro">
        <div className="percy-hello">
          <Bird size={4} />
          <h1>Percy keeps an eye on your chats</h1>
          <p>He watches them, gets stuck ones going, carries on after a limit, and writes to you when he thinks you’d want to know.</p>
        </div>
        <div className="auto-card">
          <Row icon="wrench" label="By himself" detail="Looks at your chats and connected apps now and then. Restarts, retries, nudges and carries on with chats that got stuck. Two tries, then he tells you." />
          <Row icon="circle-alert" label="Asks you first" detail="Starting new work, changing code, stopping a chat, or sending and changing anything in a connected app. You can let him do more in Settings." />
          <Row icon="shield-check" label="Never" detail="Pays for anything, answers for the chats you started, changes his own permissions, or sees passwords and keys." />
        </div>
        <div className="auto-card percy-set">
          <Row label="Model" detail="Runs on your own plans.">
            <ModelPicker value={model} onChange={setModel} />
          </Row>
          <Row label="Daily cap" detail="What he thinks and writes counts towards it.">
            <CapPicker value={cap} onChange={setCap} />
          </Row>
        </div>
        <div className="percy-on">
          <Button kind="primary" onClick={() => void api.percy.set({ on: true, model, cap })}>
            Turn on Percy
          </Button>
          <span>{s.shared ? "This workspace is shared. Your Percy is yours alone, and stays on this PC." : "He only sees this workspace."}</span>
        </div>
      </div>
    </section>
  );
}

/** "6 on. 2 need you." */
export function counted(apps: AppView[] | null) {
  if (!apps) return "Looking…";
  if (!apps.length) return "None yet.";
  const on = apps.filter((a) => a.state === "on").length;
  const need = apps.filter((a) => a.state === "sign-in" || a.state === "unavailable").length;
  return `${on || "None"} on.${need ? ` ${need === 1 ? "1 needs" : `${need} need`} you.` : ""}`;
}

export const VOICE_OPTIONS = VOICES.map((v) => ({ value: v as string, label: voiceName(v) }));
export const callsUsed = (seconds: number) => (seconds ? `${Math.max(1, Math.round(seconds / 60)) === 1 ? "1 minute" : `${Math.round(seconds / 60)} minutes`}` : "No calls yet");
