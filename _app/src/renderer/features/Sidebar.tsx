import { useEffect, useRef, useState } from "react";
import type { ListQuery, PlanUsage, SyncStatus } from "../../shared/types";
import { Icon } from "../components/Icon";
import { IconButton, Kbd, Spinner, Tile } from "../components/controls";
import { useStore } from "../lib/store";
import { api } from "../lib/api";
import { keyLabel, mod } from "../lib/keys";
import { pcWord } from "../lib/platform";
import { chooseDraftFolder } from "./Detail";
import { WorkspaceSwitcher } from "./Workspaces";
import { TagDot, TagRenameInput } from "./Tags";
import { ago, resetDay, time24 } from "../lib/format";

type Scope = ListQuery["scope"];

const STALE_MS = 20 * 60_000;

/** A meter's name in the hover card: "Session", "Weekly", "Fable weekly". */
const meterName = (key: string, label: string) => (key === "session" ? "Session" : key === "week" ? "Weekly" : label.startsWith("Weekly · ") ? `${label.slice(9)} weekly` : label);

interface PlanPill {
  /** The account's name ("Claude"), the card's title. */
  name: string;
  logo: string;
  usage: PlanUsage;
}

/**
 * Plan usage under the sidebar (Figma: "Codex (for review)" C6, option A): one quiet pill per
 * account, its logo and two hairline bars (the session on top, the nearest weekly limit under
 * it), amber from 70% and red from 90%. Pointing at a pill, or focusing it, shows every limit
 * with the day it resets.
 */
export function UsageMeters({ usage, stacked = false }: { usage: PlanUsage | null; /** Focus mode (Figma B12): one plan per row, no title; the card shows each limit with its own bar. */ stacked?: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  // The card shows while a pill is pointed at or focused; Esc hides it until the next time.
  const [hover, setHover] = useState<number | null>(null);
  const [focus, setFocus] = useState<number | null>(null);
  const [hidden, setHidden] = useState(false);
  const [place, setPlace] = useState<{ left: number; bottom: number } | null>(null);
  const leaving = useRef<number | null>(null);
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  useEffect(() => () => void (leaving.current && window.clearTimeout(leaving.current)), []);
  // Esc hides the card however it was opened (pointed at or focused).
  const cardOpen = !hidden && (hover ?? focus) != null;
  useEffect(() => {
    if (!cardOpen) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setHidden(true);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [cardOpen]);
  // ChatGPT's (Codex's) plan too, when Codex is here and has said; alphabetical, so neither leads.
  const [openai, setOpenai] = useState<PlanUsage | null>(null);
  useEffect(() => {
    void api.codex.usage().then(setOpenai);
    const off = api.on("codex-usage", (u) => u && setOpenai(u));
    // Signed out (or in): what the pill shows follows.
    const offAccount = api.on("codex-account", () => void api.codex.account().then((a) => (a.signedIn ? void api.codex.usage().then(setOpenai) : setOpenai(null))));
    const t = window.setInterval(() => void api.codex.usage().then((u) => u && setOpenai(u)), 5 * 60_000);
    return () => {
      off();
      offAccount();
      window.clearInterval(t);
    };
  }, []);
  const pills: PlanPill[] = [
    ...(openai?.meters.length ? [{ name: "ChatGPT", logo: "logo-openai", usage: openai }] : []),
    ...(usage?.meters.length ? [{ name: "Claude", logo: "logo-claude", usage }] : []),
  ];
  if (!pills.length) return null;
  const tone = (p: number) => (p >= 90 ? " hot" : p >= 70 ? " warm" : "");
  // A window whose reset has passed since the reading starts again from nothing.
  const reading = (m: PlanUsage["meters"][number]) => {
    const over = !!m.resetsAt && Date.parse(m.resetsAt) <= now;
    return { ...m, percent: over ? 0 : m.percent, over };
  };
  const placeAt = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    // Stacked, the card opens beside the rows: above, it would cover the other plan's row.
    const all = stacked ? el.closest(".usage-pills")?.getBoundingClientRect() : null;
    if (all) setPlace({ left: Math.round(all.right + 8), bottom: Math.round(window.innerHeight - all.bottom) });
    else setPlace({ left: Math.max(8, r.left), bottom: window.innerHeight - r.top + 8 });
  };
  const enter = (i: number, el: HTMLElement) => {
    if (leaving.current) window.clearTimeout(leaving.current);
    leaving.current = null;
    placeAt(el);
    setHidden(false);
    setHover(i);
  };
  // A short wait, so the pointer can move onto the card and read it.
  const leave = () => {
    leaving.current = window.setTimeout(() => setHover(null), 150);
  };
  const shown = hidden ? null : (hover ?? focus);
  const open = shown != null ? pills[shown] : null;
  const cardId = "usage-card";
  return (
    <div className={`sb-usage${stacked ? " stacked" : ""}`} role="group" aria-label="Plan usage">
      {!stacked && (
        <div className="usage-legend" aria-hidden>
          Usage · Session · Weekly
        </div>
      )}
      <div className="usage-pills">
        {pills.map((p, i) => {
          const meters = p.usage.meters.map(reading);
          const session = meters.find((m) => m.key === "session") ?? null;
          const week = meters.filter((m) => m.key !== "session").reduce<(typeof meters)[number] | null>((a, m) => (!a || m.percent > a.percent ? m : a), null);
          const stale = now - p.usage.at > STALE_MS || meters.some((m) => m.over);
          const said = meters.map((m) => `${meterName(m.key, m.label)} ${m.over ? "reset, new reading soon" : `${m.percent}%`}`).join(", ");
          return (
            <div
              key={p.name}
              role="button"
              tabIndex={0}
              className={`usage-pill${stale ? " stale" : ""}${shown === i ? " open" : ""}`}
              aria-label={`${p.name} usage: ${said}`}
              aria-describedby={shown === i ? cardId : undefined}
              onMouseEnter={(e) => enter(i, e.currentTarget)}
              onMouseLeave={leave}
              onFocus={(e) => {
                placeAt(e.currentTarget);
                setFocus(i);
              }}
              onBlur={() => {
                setFocus(null);
                setHidden(false);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  placeAt(e.currentTarget);
                  setHidden(false);
                  setFocus(i);
                }
              }}
            >
              <Icon name={p.logo} size={16} className={`usage-logo ${p.logo}`} />
              <div className="usage-bars" aria-hidden>
                {[session, week].map((m, j) => (
                  <div key={j} className="usage-track">
                    {m && <div className={`usage-fill${tone(m.percent)}`} style={{ width: `${m.percent}%` }} />}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      {open && place && (
        <div id={cardId} className="usage-card" role="tooltip" style={{ left: place.left, bottom: place.bottom }} onMouseEnter={() => leaving.current && window.clearTimeout(leaving.current)} onMouseLeave={leave}>
          <div className="usage-card-title">{stacked && open.usage.plan ? `${open.name} · ${open.usage.plan.charAt(0).toUpperCase()}${open.usage.plan.slice(1).replace(/_/g, " ")} plan` : open.name}</div>
          {stacked ? (
            // Every limit: its name and percentage, its own bar, when it resets.
            open.usage.meters.map(reading).map((m) => (
              <div key={m.key} className="usage-card-meter">
                <div className="usage-card-row">
                  <span>{m.label}</span>
                  <span className="pct">{m.over ? "–" : `${m.percent}%`}</span>
                </div>
                <div className="usage-track">
                  <div className={`usage-fill${tone(m.percent)}`} style={{ width: `${m.percent}%` }} />
                </div>
                {(m.over || m.resetsAt) && <div className="usage-card-reset">{m.over ? `Reset at ${time24(m.resetsAt)}, new reading soon` : resetDay(m.resetsAt, now).replace(/^./, (c) => c.toUpperCase())}</div>}
              </div>
            ))
          ) : (() => {
            const meters = open.usage.meters.map(reading);
            const top = meters.reduce((a, m) => (m.percent > a.percent ? m : a), meters[0]);
            return meters.map((m) => (
              <div key={m.key} className={`usage-card-line${m === top && m.percent > 0 ? " strong" : ""}`}>
                {meterName(m.key, m.label)} {m.over ? `· reset at ${time24(m.resetsAt)}, new reading soon` : `${m.percent}%${m.resetsAt ? ` · ${resetDay(m.resetsAt, now)}` : ""}`}
              </div>
            ));
          })()}
          {now - open.usage.at > STALE_MS && <div className="usage-card-line">Last checked {time24(new Date(open.usage.at).toISOString())}</div>}
        </div>
      )}
    </div>
  );
}
const sameScope = (a: Scope, b: Scope) => JSON.stringify(a) === JSON.stringify(b);

/** Library > Automations (Figma A1): the count is how many there are. */
function AutomationsItem() {
  const open = useStore((s) => s.automations);
  const setAutomations = useStore((s) => s.setAutomations);
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    const load = () => void api.automations.list().then((r) => setCount(r.automations.length));
    load();
    return api.on("automations-changed", load);
  }, []);
  return (
    <button type="button" className="sb-item" aria-current={open} onClick={() => setAutomations(true)}>
      <Icon name="clock" className="lead-glyph" />
      <span className="sb-label ellipsis">Automations</span>
      {!!count && <span className="sb-trail">{count}</span>}
    </button>
  );
}

function Item({
  scope,
  label,
  lead,
  trail,
  status,
  onContextMenu,
  editor,
}: {
  scope: Scope;
  label: string;
  lead: React.ReactNode;
  trail?: React.ReactNode;
  status?: "warning" | "success" | null;
  onContextMenu?: (e: React.MouseEvent) => void;
  /** Shown instead of the label (renaming a tag). */
  editor?: React.ReactNode;
}) {
  const current = useStore((s) => !s.automations && sameScope(s.scope, scope));
  const setScope = useStore((s) => s.setScope);
  // Renaming: a text box, so not inside a button.
  if (editor)
    return (
      <div className="sb-item" aria-current={current}>
        {lead}
        {editor}
        {trail != null && <span className="sb-trail">{trail}</span>}
      </div>
    );
  return (
    <button type="button" className="sb-item" aria-current={current} onClick={() => setScope(scope)} onContextMenu={onContextMenu}>
      {lead}
      <span className="sb-label ellipsis">{label}</span>
      {status && <span className={`status-dot ${status}`} aria-label={status === "warning" ? "Needs attention" : undefined} />}
      {trail != null && <span className="sb-trail">{trail}</span>}
    </button>
  );
}

export function SearchField() {
  const text = useStore((s) => s.search.text);
  const open = useStore((s) => s.search.open);
  const setText = useStore((s) => s.setSearchText);
  const setOpen = useStore((s) => s.setSearchOpen);
  const move = useStore((s) => s.moveSearch);
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const focus = () => ref.current?.focus();
    window.addEventListener("app:focus-search", focus);
    return () => window.removeEventListener("app:focus-search", focus);
  }, []);

  return (
    <div className="search-field">
      <Icon name="search" size={14} />
      <input
        ref={ref}
        type="text"
        placeholder="Search"
        aria-label="Search conversations"
        aria-expanded={open && !!text}
        aria-controls="search-results"
        role="combobox"
        value={text}
        spellCheck={false}
        onChange={(e) => setText(e.target.value)}
        onFocus={() => text && setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            move(1);
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            move(-1);
          } else if (e.key === "Escape") {
            if (text) setText("");
            setOpen(false);
            ref.current?.blur();
          } else if (e.key === "Enter") {
            e.preventDefault();
            window.dispatchEvent(new CustomEvent("app:search-enter", { detail: { ctrl: mod(e) } }));
          }
        }}
      />
      {text ? (
        <button type="button" className="clear" aria-label="Clear search" onClick={() => setText("")}>
          <Icon name="x" size={10} strokeWidth={2.5} />
        </button>
      ) : (
        <Kbd>{keyLabel("Ctrl+K")}</Kbd>
      )}
    </div>
  );
}

export function syncGlyph(s: SyncStatus | null): { node: React.ReactNode } {
  if (!s) return { node: <Icon name="cloud" className="glyph" /> };
  if (s.phase === "checking" || s.phase === "downloading" || s.phase === "uploading") return { node: <span className="glyph"><Spinner /></span> };
  if (s.phase === "signin") return { node: <Icon name="triangle-alert" className="glyph warning" /> };
  if (s.phase === "offline") return { node: <Icon name="cloud-off" className="glyph" /> };
  if (s.phase === "attention") return { node: <Icon name="cloud-off" className="glyph danger" /> };
  if (s.phase === "paused") return { node: <Icon name="circle-pause" className="glyph" /> };
  if (s.phase === "not-set-up") return { node: <Icon name="triangle-alert" className="glyph warning" /> };
  if (s.devices.some((d) => d.status === "old-sync")) return { node: <Icon name="triangle-alert" className="glyph warning" /> };
  return { node: <Icon name="cloud-check" className="glyph" /> };
}

export function Sidebar({ overlay = false }: { overlay?: boolean }) {
  const sidebar = useStore((s) => s.sidebar);
  const sync = useStore((s) => s.sync);
  const usage = useStore((s) => s.usage);
  const popover = useStore((s) => s.popover);
  const setPopover = useStore((s) => s.setPopover);
  const machine = useStore((s) => s.info?.machine);
  const renamingTag = useStore((s) => s.renamingTag);
  const glyph = syncGlyph(sync);

  return (
    <aside className={`sidebar${overlay ? " overlay" : ""}`} aria-label="Sidebar">
      <div className="sb-titlebar drag">
        <WorkspaceSwitcher />
        <span className="spacer" />
        <IconButton icon="panel-left" label={`Hide sidebar (${keyLabel("Ctrl+B")})`} onClick={() => window.dispatchEvent(new Event("app:toggle-sidebar"))} />
      </div>
      <div className="sb-content scroll">
        <SearchField />
        <div className="sb-header">Library</div>
        <Item scope={{ kind: "all" }} label="All Conversations" lead={<Icon name="message-square" className="lead-glyph" />} trail={sidebar?.total ?? ""} />
        <Item scope={{ kind: "pinned" }} label="Pinned" lead={<Icon name="pin" className="lead-glyph" />} trail={sidebar?.pinned || ""} />
        <AutomationsItem />
        {!!sidebar?.archived && <Item scope={{ kind: "archived" }} label="Archived" lead={<Icon name="archive" className="lead-glyph" />} trail={sidebar.archived} />}

        <div className="sb-header with-action">
          <span>Projects</span>
          <IconButton icon="plus" label="New chat in a folder…" size={14} className="sb-header-action" onClick={() => void chooseDraftFolder()} />
        </div>
        {sidebar?.projects.map((p) => (
          <Item key={p.id} scope={{ kind: "project", id: p.id }} label={p.label} lead={<Tile size={16} glyphSize={13} glyph={p.kind === "home" ? "house" : p.folder || p.onThisPc ? "folder" : "folder-git-2"} />} trail={p.count} />
        ))}
        {!!sidebar?.otherFolders.count && <Item scope={{ kind: "project", id: "folder:*" }} label="Other folders" lead={<Tile size={16} glyphSize={13} glyph="folder" />} trail={sidebar.otherFolders.count} />}

        {!!sidebar?.devices.length && <div className="sb-header">Devices</div>}
        {sidebar?.devices.map((d) => (
          <Item
            key={d.name}
            scope={{ kind: "device", name: d.name }}
            label={d.name}
            lead={<Tile size={16} glyphSize={13} glyph={d.glyph} />}
            status={d.status === "old-sync" ? "warning" : null}
            trail={d.name === machine ? `This ${pcWord()}` : d.lastSeenAt ? ago(d.lastSeenAt) : ""}
          />
        ))}

        {!!sidebar?.tags.length && <div className="sb-header">Tags</div>}
        {sidebar?.tags.map((t) => (
          <Item
            key={t.id}
            scope={{ kind: "tag", id: t.id }}
            label={t.name}
            lead={<span className="lead-tag"><TagDot color={t.color} /></span>}
            trail={t.count || ""}
            editor={renamingTag === t.id ? <TagRenameInput tag={t} /> : undefined}
            onContextMenu={(e) => {
              e.preventDefault();
              useStore.setState({ tagMenu: { id: t.id, x: e.clientX, y: e.clientY } });
            }}
          />
        ))}
      </div>
      <UsageMeters usage={usage} />
      <div className="sb-footer">
        <button type="button" className="sync-status" aria-expanded={popover === "sync"} aria-haspopup="dialog" onClick={() => setPopover(popover === "sync" ? null : "sync")}>
          {glyph.node}
          <span style={{ minWidth: 0, display: "flex", flexDirection: "column" }}>
            <span className="t1 ellipsis">{sync?.headline ?? "Starting…"}</span>
            <span className="t2 ellipsis">{sync?.detail ?? ""}</span>
          </span>
        </button>
        <IconButton icon="settings" label={`Settings (${keyLabel("Ctrl+,")})`} onClick={() => void api.app.showSettings()} />
      </div>
    </aside>
  );
}
