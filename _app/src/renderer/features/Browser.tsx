// The built-in browser beside the chat (Figma: "Browser (for review)" B1-B12): tabs, the address
// bar, the page (drawn by the main process over a placeholder here), and the chip it collapses
// to. The page is a native view: it draws above anything here, so while a menu, sheet or toast
// is open over its spot it is hidden (no bounds), and it comes back when they close.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { BrowserState, LoginOffer } from "../../shared/api";
import { Icon } from "../components/Icon";
import { IconButton } from "../components/controls";
import { api } from "../lib/api";
import { isMac } from "../lib/keys";
import { useStore } from "../lib/store";
import { ENGINE_OF, LOGO_OF } from "./AgentCall";

/** Elements that can draw over the page's spot: while one does, the page hides. */
const OVERLAYS = ".scrim, .menu, .sheet, .palette, .popover, .toast, .usage-card, .context-menu, .agent-panel";

/** Is any overlay over this rectangle? */
const covered = (r: { x: number; y: number; width: number; height: number }) =>
  [...document.querySelectorAll<HTMLElement>(OVERLAYS)].some((el) => {
    const o = el.getBoundingClientRect();
    // A pixel's overlap at an edge (rounding) doesn't count: a panel beside the page leaves it shown.
    return o.width > 0 && o.height > 0 && o.left < r.x + r.width - 1 && r.x + 1 < o.right && o.top < r.y + r.height - 1 && r.y + 1 < o.bottom;
  });

/** Did these DOM changes add or take away an overlay? (Streaming text doesn't.) */
const touchesOverlay = (records: MutationRecord[]) =>
  records.some((m) => [...m.addedNodes, ...m.removedNodes].some((n) => n instanceof Element && (n.matches(OVERLAYS) || !!n.querySelector(OVERLAYS))));

/** The browser's tabs and what they show, kept fresh. */
export function useBrowser(): BrowserState | null {
  const state = useStore((s) => s.browser);
  return state;
}

/** Bounds of an element in CSS px, or null when it isn't laid out. */
const rectOf = (el: HTMLElement | null) => {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? { x: r.left, y: r.top, width: r.width, height: r.height } : null;
};

const SIZES = [
  { key: "phone", icon: "smartphone", label: "Phone size", width: 390 },
  { key: "tablet", icon: "laptop", label: "Tablet size", width: 768 },
  { key: "desktop", icon: "monitor", label: "Full width", width: 0 },
] as const;

type Agent = NonNullable<BrowserState["tabs"][number]["agent"]>;
const WHO = ENGINE_OF;
const LOGO = LOGO_OF;
const SAYS: Record<Agent["state"], string> = { working: "is using this tab", waiting: "is waiting for your OK", idle: "opened this tab" };

/**
 * The model using the tab, in the address bar (Figma: the Agent Indicator): its company's logo,
 * glowing in its colour while it works, amber while it waits for you. You and it share the tab:
 * clicking the logo stops it.
 */
function AgentIndicator({ tabId, agent }: { tabId: number; agent: Agent }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };
  // The state changed (the model waiting, working, idle): the menu's choices did too.
  useEffect(() => setOpen(false), [agent.state]);
  useEffect(() => {
    if (!open) return;
    // Focus goes into the menu, like the app's other menus; Escape brings it back to the logo.
    ref.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    const away = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("mousedown", away);
    return () => window.removeEventListener("mousedown", away);
  }, [open]);
  const onMenuKey = (e: React.KeyboardEvent) => {
    const items = [...(ref.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      items[(at + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      items[e.key === "Home" ? 0 : items.length - 1]?.focus();
    } else if (e.key === "Tab") close(false);
  };
  const who = agent.name ?? WHO[agent.company];
  return (
    <div className="agent-ind-wrap" ref={ref}>
      <button ref={button} type="button" className={`agent-ind ${agent.state} ${agent.company.toLowerCase().replace("anthropic", "claude")}`} aria-label={`${who} ${SAYS[agent.state]}`} title={`${who} ${SAYS[agent.state]}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name={LOGO[agent.company]} size={16} className={`logo ${LOGO[agent.company]}`} />
        {agent.state === "waiting" && <span className="badge" aria-hidden />}
      </button>
      {open && (
        <div className="menu agent-menu" role="menu" aria-label={`${who} in this tab`} onKeyDown={onMenuKey}>
          <div className="agent-menu-head">
            <div className="title">{`${who} ${SAYS[agent.state]}`}</div>
            {agent.action && <div className="sub">{agent.action}</div>}
          </div>
          <button type="button" role="menuitem" className="menu-item" onClick={() => (close(true), void api.browser.stopAgent(tabId))}>
            <Icon name="x-stop-fill" />
            <span className="text">{`Stop ${who}`}</span>
          </button>
        </div>
      )}
    </div>
  );
}

const isLocal = (u: string) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(u);

const WIDTH_KEY = "browser-pane-width";

/** The preferred width is in CSS pixels. Clamping on resize never overwrites it. */
function Divider() {
  const grip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = grip.current!;
    const detail = el.parentElement!.parentElement!;
    let preferred = Number(localStorage.getItem(WIDTH_KEY)) || 0;
    let width = 0, min = 0, max = 0;
    let drag: { id: number; x: number; start: number } | null = null;
    const apply = (value: number) => {
      width = Math.round(Math.max(min, Math.min(max, value)));
      detail.style.setProperty("--browser-pane", width + "px");
      el.setAttribute("aria-valuenow", String(width));
      el.setAttribute("aria-valuetext", width + " pixels");
    };
    const layout = () => {
      const room = detail.clientWidth;
      min = Math.min(360, Math.floor(room * 0.48));
      max = room - Math.min(360, Math.floor(room * 0.46));
      el.setAttribute("aria-valuemin", String(min));
      el.setAttribute("aria-valuemax", String(max));
      apply(preferred || room * 0.52);
    };
    const save = () => {
      preferred = width;
      localStorage.setItem(WIDTH_KEY, String(width));
    };
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || drag) return;
      el.setPointerCapture(e.pointerId);
      drag = { id: e.pointerId, x: e.clientX, start: width };
    };
    const move = (e: PointerEvent) => {
      if (drag?.id === e.pointerId) apply(drag.start + drag.x - e.clientX);
    };
    const finish = () => {
      if (!drag) return;
      drag = null;
      save();
    };
    const key = (e: KeyboardEvent) => {
      const step = e.shiftKey ? 64 : 16;
      const next = { ArrowLeft: width + step, ArrowRight: width - step, Home: min, End: max }[e.key];
      if (typeof next !== "number") return;
      e.preventDefault();
      e.stopPropagation(); // Left and Right otherwise switch workspaces.
      apply(next);
      save();
    };
    layout();
    const ro = new ResizeObserver(layout);
    ro.observe(detail);
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("lostpointercapture", finish);
    el.addEventListener("keydown", key);
    window.addEventListener("blur", finish);
    return () => {
      finish();
      ro.disconnect();
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("lostpointercapture", finish);
      el.removeEventListener("keydown", key);
      window.removeEventListener("blur", finish);
      detail.style.removeProperty("--browser-pane");
    };
  }, []);
  return <div className="browser-divider no-drag" ref={grip} role="separator" aria-label="Browser width"
    aria-orientation="vertical" tabIndex={0} title="Resize browser (Left or Right arrow)" />;
}

export function BrowserPane({ state }: { state: BrowserState }) {
  const spot = useRef<HTMLDivElement>(null);
  const active = state.tabs.find((t) => t.id === state.activeId) ?? null;
  const [typed, setTyped] = useState(active?.url ?? "");
  const [editing, setEditing] = useState(false);
  const local = !!active && isLocal(active.url);
  const [preview, setPreview] = useState<{ id: number; size: (typeof SIZES)[number]["key"] } | null>(null);
  const size = !local ? "desktop" : preview && preview.id === active?.id ? preview.size : "phone";
  useEffect(() => {
    if (!editing) setTyped(active?.url ?? "");
  }, [active?.url, active?.id, editing]);
  useLayoutEffect(() => {
    spot.current?.closest(".browser-pane")?.querySelector(".browser-tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active?.id]);
  // Tell the main process where the page goes; nowhere while something is over its spot. Only
  // when that changes: a streaming chat changes the DOM many times a second.
  useLayoutEffect(() => {
    // Toasts keep to the space beside the page (see .toasts).
    const root = document.documentElement.style;
    let last = "";
    const report = () => {
      const r = rectOf(spot.current);
      // (With too little room beside it, toasts stay centred: one over the page hides it a while.)
      if (r && r.x >= 280) root.setProperty("--browser-left", `${Math.round(r.x)}px`);
      else root.removeProperty("--browser-left");
      const b = r && !covered(r) ? r : null;
      const k = JSON.stringify(b);
      if (k === last) return;
      last = k;
      api.browser.setBounds(b, state.scope);
    };
    report();
    const ro = new ResizeObserver(report);
    if (spot.current) ro.observe(spot.current);
    // A centred phone preview can move without changing its own size.
    if (spot.current?.parentElement) ro.observe(spot.current.parentElement);
    const mo = new MutationObserver((records) => (touchesOverlay(records) || records.some((m) => m.type === "attributes" && m.target instanceof Element && m.target.matches(OVERLAYS))) && report());
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "hidden"] });
    // Menus that animate in from nothing: looked at again once they have their size.
    document.addEventListener("animationend", report, true);
    document.addEventListener("transitionend", report, true);
    window.addEventListener("resize", report);
    return () => {
      ro.disconnect();
      mo.disconnect();
      document.removeEventListener("animationend", report, true);
      document.removeEventListener("transitionend", report, true);
      window.removeEventListener("resize", report);
      root.removeProperty("--browser-left");
      api.browser.setBounds(null, state.scope);
    };
  }, [state.scope]);
  // The window buttons sit at the end of the tab strip: they take its colour while the browser is
  // open (the chat's own otherwise), in either theme.
  // (The main process picks the colour for the theme, so a theme change keeps it right.)
  useEffect(() => {
    if (isMac()) return;
    api.window.setBrowserCaption(true);
    return () => api.window.setBrowserCaption(false);
  }, []);
  const width = SIZES.find((s) => s.key === size)!.width;
  return (
    <section className="browser-pane" aria-label="Browser">
      <Divider />
      <div className="browser-tabs drag">
        <div className="browser-tablist" role="tablist" aria-label="Browser tabs">
          {state.tabs.map((t, i) => (
            <div
              key={t.id}
              role="tab"
              tabIndex={t.id === state.activeId ? 0 : -1}
              aria-selected={t.id === state.activeId}
              className={`browser-tab no-drag${t.id === state.activeId ? " active" : ""}`}
              onMouseDown={(e) => e.button === 1 && void api.browser.close(t.id)}
              onClick={() => void api.browser.select(t.id)}
              onKeyDown={(e) => {
                // Arrows move between tabs, Delete closes one (its x is for the mouse).
                const to = e.key === "ArrowRight" ? state.tabs[i + 1] : e.key === "ArrowLeft" ? state.tabs[i - 1] : null;
                if (to) {
                  e.preventDefault();
                  void api.browser.select(to.id);
                  const nextTab = e.currentTarget.parentElement?.children[state.tabs.indexOf(to)] as HTMLElement | undefined;
                  requestAnimationFrame(() => nextTab?.focus());
                } else if (e.key === "Delete") void api.browser.close(t.id);
              }}
              title={t.title}
            >
              {t.agent && !t.loading ? (
                <span className={`agent-ind tiny ${t.agent.state} ${t.agent.company.toLowerCase().replace("anthropic", "claude")}`} role="img" aria-label={`${t.agent.name ?? WHO[t.agent.company]} ${SAYS[t.agent.state]}`}>
                  <Icon name={LOGO[t.agent.company]} size={12} className={`logo ${LOGO[t.agent.company]}`} />
                </span>
              ) : (
                <Icon name={t.loading ? "loader-circle" : "globe"} size={14} className={t.loading ? "spinner" : undefined} />
              )}
              <span className="ellipsis">{t.title || t.url}</span>
              <button
                type="button"
                className="icon-btn"
                tabIndex={-1}
                aria-hidden
                onClick={(e) => {
                  e.stopPropagation();
                  void api.browser.close(t.id);
                }}
              >
                <Icon name="x" size={12} />
              </button>
            </div>
          ))}
        </div>
        <IconButton icon="plus" label="New tab" size={14} className="no-drag" onClick={() => void api.browser.open("https://www.google.com/")} />
        <span className="spacer" />
        <IconButton icon="panel-right" label="Collapse the browser (Ctrl+Shift+B)" size={16} className="no-drag" onClick={() => void api.browser.setShown(false)} />
      </div>
      <div className="browser-bar">
        <IconButton icon="arrow-left" label="Back" size={16} disabled={!state.canGoBack} onClick={() => void api.browser.back()} />
        <IconButton icon="arrow-right" label="Forward" size={16} disabled={!state.canGoForward} onClick={() => void api.browser.forward()} />
        <IconButton icon="refresh-cw" label="Reload" size={16} onClick={() => void api.browser.reload()} />
        <form
          className="browser-address"
          onSubmit={(e) => {
            e.preventDefault();
            setEditing(false);
            void api.browser.navigate(typed);
            (document.activeElement as HTMLElement | null)?.blur();
          }}
        >
          {/* The lock only where the connection is private; plain http says so. */}
          {active?.url.startsWith("https://") ? <Icon name="lock" size={12} /> : <span className="browser-insecure">Not secure</span>}
          <input
            aria-label="Address"
            value={typed}
            spellCheck={false}
            onFocus={(e) => {
              setEditing(true);
              e.currentTarget.select();
            }}
            onBlur={() => setEditing(false)}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setTyped(active?.url ?? "");
                e.currentTarget.blur();
              }
            }}
          />
        </form>
        {active?.agent && <AgentIndicator tabId={active.id} agent={active.agent} />}
        {local && (
          <div className="browser-sizes" role="radiogroup" aria-label="Preview size">
            {SIZES.map((s) => (
              <button key={s.key} type="button" role="radio" aria-checked={size === s.key} aria-label={s.label} title={s.label} className={size === s.key ? "on" : ""} onClick={() => setPreview({ id: active.id, size: s.key })}>
                <Icon name={s.icon} size={14} />
              </button>
            ))}
          </div>
        )}
      </div>
      {active?.notice && (
        <div className="browser-notice" role="status">
          <Icon name="lock" size={14} />
          <span>{active.notice}</span>
        </div>
      )}
      {active?.saveOffer && <SaveOffer tabId={active.id} offer={active.saveOffer} />}
      {!active?.saveOffer && active?.fillOffer && <FillOffer key={active.fillOffer.key} tabId={active.id} offer={active.fillOffer} />}
      <div className={`browser-page${width ? " sized" : ""}`}>
        <div ref={spot} className="browser-spot" style={width ? { width } : undefined} />
      </div>
    </section>
  );
}

/** A choice in Pigeon's toolbar. The site never receives the list of accounts. */
function FillOffer({ tabId, offer }: { tabId: number; offer: LoginOffer }) {
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const answer = async (choice: number | null) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.browser.chooseLogin(tabId, offer.key, choice);
      if (!r.ok) setError(r.err ?? "Couldn’t fill this login.");
    } catch {
      setError("Couldn’t fill this login.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="browser-notice fill-offer" role="region" aria-label="Saved login" onKeyDown={(e) => e.key === "Escape" && void answer(null)}>
      <span className="login-site"><Icon name="lock" size={14} /><bdi>{offer.origin}</bdi></span>
      {offer.usernames.length > 1 ? (
        <select aria-label="Saved account" value={index} disabled={busy} onChange={(e) => setIndex(Number(e.target.value))}>
          {offer.usernames.map((name, i) => <option key={i} value={i}>{name || "No username"}</option>)}
        </select>
      ) : offer.usernames[0] && <bdi className="login-site">{offer.usernames[0]}</bdi>}
      <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void answer(index)}>
        {offer.step === "username" ? "Fill username" : "Fill password"}
      </button>
      <button type="button" className="btn btn-plain" disabled={busy} onClick={() => void answer(null)}>Not now</button>
      {error && <span role="alert">{error}</span>}
    </div>
  );
}

/**
 * After you sign in (Figma B6): save the password for this site? Saved to this workspace,
 * encrypted; models never see it, the app fills it in for them next time.
 */
function SaveOffer({ tabId, offer }: { tabId: number; offer: { host: string; username: string; update: boolean } }) {
  const [error, setError] = useState<string | null>(null);
  // A new offer starts clean; it never takes the keyboard from the page you're typing in.
  useEffect(() => setError(null), [tabId, offer.host, offer.username]);
  const answer = async (a: "save" | "never" | "dismiss") => {
    const r = await api.browser.answerSave(tabId, a);
    if (!r.ok) setError(r.err ?? "The password couldn't be saved.");
  };
  const title = offer.update ? `Update the saved password for ${offer.host}?` : `Save password for ${offer.host}?`;
  return (
    <div className="menu save-offer" role="region" aria-label={title} onKeyDown={(e) => e.key === "Escape" && void answer("dismiss")}>
      <div className="save-offer-title" role="status">{title}</div>
      <div className="save-offer-field">
        <span>Username</span>
        <span className="value">{offer.username || "(none)"}</span>
      </div>
      <div className="save-offer-field">
        <span>Password</span>
        <span className="value" aria-label="Hidden">••••••••••••</span>
      </div>
      <div className="save-offer-note">Saved to this workspace, encrypted. Models never see it: next time the app signs in for them, after you confirm.</div>
      {error && <div className="save-offer-note" role="alert">{error}</div>}
      <div className="save-offer-actions">
        <button type="button" className="btn btn-plain" onClick={() => void answer("never")}>Never for this site</button>
        <span className="spacer" />
        <button type="button" className="btn btn-secondary" onClick={() => void answer("dismiss")}>Not now</button>
        <button type="button" className="btn btn-primary" onClick={() => void answer("save")}>{offer.update ? "Update" : "Save"}</button>
      </div>
    </div>
  );
}

/** Collapsed: a chip in the chat's top bar with the site, which opens the browser again. */
export function BrowserChip({ state }: { state: BrowserState }) {
  const active = state.tabs.find((t) => t.id === state.activeId) ?? state.tabs[0];
  if (!active) return null;
  let host = active.url;
  try {
    host = new URL(active.url).host;
  } catch {}
  return (
    <button type="button" className="glass browser-chip no-drag" title="Show the browser (Ctrl+Shift+B)" aria-label={`Show the browser: ${host}${active.agent ? `, ${active.agent.name ?? WHO[active.agent.company]} ${SAYS[active.agent.state]}` : ""}`} onClick={() => void api.browser.setShown(true)}>
      {active.agent ? (
        <span className={`agent-ind small ${active.agent.state} ${active.agent.company.toLowerCase().replace("anthropic", "claude")}`} aria-hidden>
          <Icon name={LOGO[active.agent.company]} size={14} className={`logo ${LOGO[active.agent.company]}`} />
          {active.agent.state === "waiting" && <span className="badge" />}
        </span>
      ) : (
        <Icon name="globe" size={14} />
      )}
      <span className="ellipsis">{host}</span>
      <Icon name="panel-right" size={14} />
    </button>
  );
}
