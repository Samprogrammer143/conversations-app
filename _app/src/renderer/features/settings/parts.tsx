// What the Settings pages are made of: a card with rows (Figma "Connections (for review)", rows 5
// to 9), a page behind a page with the way back in the header, and the sheets that ask for something.

import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { BrowserPreferenceChange, BrowserPreferences } from "../../../shared/api";
import type { WorkspaceInfo } from "../../../shared/types";
import { Icon } from "../../components/Icon";
import { api } from "../../lib/api";
import { time24 } from "../../lib/format";
import { giveBackFocus } from "../../lib/focus";

/** Moves between pages: a section, and a page behind it ("permissions", "password:<id>"; null: the section itself). */
export interface SettingsNav {
  sub: string | null;
  open(sub: string | null): void;
  go(section: string, sub?: string | null): void;
  head(h: { title: string; back: () => void } | null): void;
}
export const Nav = createContext<SettingsNav>({ sub: null, open: () => {}, go: () => {}, head: () => {} });
export const useNav = () => useContext(Nav);

/** A page behind a section's: its name and the way back are in the window's header. */
export function Sub({ title, back = null, children }: { title: string; back?: string | null; children: ReactNode }) {
  const nav = useNav();
  useLayoutEffect(() => {
    nav.head({ title, back: () => nav.open(back) });
    return () => nav.head(null);
  }, [title, back]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector(".scrim, .menu, [role=listbox]")) return;
      const typing = (e.target as HTMLElement).closest?.("input, textarea");
      if ((e.key === "Escape" && !typing) || (e.key === "ArrowLeft" && e.altKey)) (e.preventDefault(), nav.open(back));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [back]);
  return <>{children}</>;
}

export function Group({ title, note, action, children }: { title?: string; note?: ReactNode; action?: ReactNode; children?: ReactNode }) {
  return (
    <section className="s-group">
      {(title || action) && (
        <div className="s-group-head">
          <div className="s-group-title">{title}</div>
          {action}
        </div>
      )}
      {children && <div className="s-card">{children}</div>}
      {note && <div className="s-group-note">{note}</div>}
    </section>
  );
}

/** "+ Add key", at the end of a card's title. */
export function AddLink({ children, onClick, disabled }: { children: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" className="s-add" disabled={disabled} onClick={onClick}>
      <Icon name="plus" size={14} />
      {children}
    </button>
  );
}

export function Row({ label, detail, children, icon, off }: { label: ReactNode; detail?: ReactNode; children?: ReactNode; icon?: ReactNode; off?: boolean }) {
  return (
    <div className="s-row" data-off={off || undefined}>
      {icon}
      <div className="s-text">
        <div className="s-label">{label}</div>
        {detail && <div className="s-detail">{detail}</div>}
      </div>
      {children}
    </div>
  );
}

/** A row that opens something: a page behind this one, or a sheet. */
export function LinkRow({ label, detail, value, icon, danger, onClick, ariaLabel, disabled }: { label: ReactNode; detail?: ReactNode; value?: ReactNode; icon?: ReactNode; danger?: boolean; onClick: () => void; ariaLabel?: string; disabled?: boolean }) {
  return (
    <button type="button" className={`s-row s-link${danger ? " s-danger-row" : ""}`} aria-label={ariaLabel} disabled={disabled} onClick={onClick}>
      {icon}
      <div className="s-text s-wide">
        <div className="s-label ellipsis">{label}</div>
        {detail && <div className="s-detail">{detail}</div>}
      </div>
      {!danger && (
        <span className="s-value keep">
          {value !== undefined && <span>{value}</span>}
          <Icon name="chevron-right" size={12} />
        </span>
      )}
    </button>
  );
}

export function Value({ children, chevron = "right", title, keep }: { children: ReactNode; chevron?: "right" | "down" | null; title?: string; keep?: boolean }) {
  return (
    <span className={`s-value${keep ? " keep" : ""}`} title={title}>
      <span>{children}</span>
      {chevron && <Icon name={chevron === "right" ? "chevron-right" : "chevron-down"} size={12} />}
    </span>
  );
}

/** A row that opens to explain itself: the chevron turns down while it is open. */
export function Disclosure({ label, value, detail, children }: { label: string; value: ReactNode; detail?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="s-row s-link" aria-expanded={open} onClick={() => setOpen(!open)}>
        <div className="s-text">
          <div className="s-label">{label}</div>
          {detail && <div className="s-detail">{detail}</div>}
        </div>
        <Value chevron={open ? "down" : "right"}>{value}</Value>
      </button>
      {open && <div className="s-row s-more">{children}</div>}
    </>
  );
}

export function SearchField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="s-search">
      <Icon name="search" size={14} />
      <input type="search" aria-label={label} placeholder={label} value={value} spellCheck={false} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

/** A sheet over the page: Tab stays in it, Escape and a click beside it close it (not while it's busy). */
export function Dialog({ title, busy, close, onSubmit, children, buttons, className }: { title: string; className?: string; busy?: boolean; close: () => void; onSubmit?: () => void; children: ReactNode; buttons?: ReactNode }) {
  const box = useRef<HTMLFormElement>(null);
  const id = useId();
  const now = useRef({ busy, close });
  now.current = { busy, close };
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    (box.current?.querySelector<HTMLElement>("input:not([type=checkbox]), [data-first]") ?? box.current)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("[role=listbox]")) return;
      e.preventDefault();
      if (!now.current.busy) now.current.close();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      giveBackFocus(before);
    };
  }, []);
  const trap = (e: React.KeyboardEvent) => {
    if (e.key !== "Tab" || !box.current) return;
    const items = [...box.current.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), a[href]")];
    if (!items.length) return e.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (e.shiftKey ? at > 0 : at >= 0 && at < items.length - 1) return;
    e.preventDefault();
    items[e.shiftKey ? items.length - 1 : 0].focus();
  };
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && !busy && close()}>
      <form className={className ? `s-dialog ${className}` : "s-dialog"} role="dialog" aria-modal="true" aria-labelledby={id} ref={box} tabIndex={-1} onKeyDown={trap} onSubmit={(e) => (e.preventDefault(), !busy && onSubmit?.())}>
        <h2 id={id}>{title}</h2>
        {children}
        {buttons && <div className="s-actions-row">{buttons}</div>}
      </form>
    </div>
  );
}

export function Field({ label, value, onChange, placeholder, secret, hint, invalid }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; secret?: boolean; hint?: ReactNode; invalid?: boolean }) {
  const id = useId();
  return (
    <label className="s-field">
      <span className="s-detail">{label}</span>
      <input type={secret ? "password" : "text"} value={value} placeholder={placeholder} spellCheck={false} autoComplete="off" aria-invalid={invalid || undefined} aria-describedby={hint ? id : undefined} onChange={(e) => onChange(e.target.value)} />
      {hint && (
        <span className="s-detail" id={id}>
          {hint}
        </span>
      )}
    </label>
  );
}

export const errorText = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': Error: /, "");

export function when(iso: string): string {
  const d = new Date(iso);
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  if (days < 1 && new Date().getDate() === d.getDate()) return "Today";
  if (days < 2) return "Yesterday";
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}
/** "12 December 2026" */
export const longDay = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
/** "Today at 09:14" */
export const whenAt = (iso: string) => `${when(iso)} at ${time24(iso)}`;

export function useBrowserPreferences(workspace: WorkspaceInfo) {
  const [preferences, setPreferences] = useState<BrowserPreferences | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    setPreferences(null);
    setError(null);
    void api.browser.preferences(workspace.id).then(
      (p) => current && setPreferences(p),
      () => current && setError("These settings couldn't be read."),
    );
    return () => {
      current = false;
    };
  }, [workspace.id]);
  const save = async (change: BrowserPreferenceChange) => {
    setSaving(true);
    setError(null);
    try {
      setPreferences(await api.browser.configure(workspace.id, change));
      return true;
    } catch (e) {
      setError(errorText(e) || "That couldn't be saved.");
      return false;
    } finally {
      setSaving(false);
    }
  };
  return { preferences, saving, error, save };
}
