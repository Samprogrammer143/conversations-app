// The phone's own parts (Figma: "Phone update"): headers, cards of rows, sheets, buttons.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../../renderer/components/Icon";
import { useBack } from "../state";
import { useNav } from "./nav";

export const pcIcon = (name: string) => (/laptop|macbook|notebook/i.test(name) ? "laptop" : "monitor");
export const cls = (...x: (string | false | null | undefined)[]) => x.filter(Boolean).join(" ");

/** A round 44 px button of the header. */
export function Round({ icon, label, onClick, size = 20, dot, off }: { icon: string; label: string; onClick?: () => void; size?: number; dot?: "on" | null; off?: boolean }) {
  return (
    <button type="button" className={cls("ph-round", off && "off")} aria-label={label} onClick={onClick}>
      <Icon name={icon} size={size} />
      {dot && <span className={`ph-round-dot ${dot}`} />}
    </button>
  );
}
export const MenuButton = () => <Round icon="menu" size={22} label="Your chats" onClick={() => useNav.getState().setDrawer(true)} />;

export function Header({ left, title, sub, right }: { left?: ReactNode; title?: ReactNode; sub?: ReactNode; right?: ReactNode }) {
  return (
    <header className="ph-header">
      <div className="side">{left}</div>
      <div className="mid">
        {title && <h1 className="ellipsis">{title}</h1>}
        {sub && <div className="sub ellipsis">{sub}</div>}
      </div>
      <div className="side right">{right}</div>
    </header>
  );
}

/** A page over a tab: its way back, a title, and what scrolls. */
export function PageOf({ title, sub, right, children, foot, onBack, className }: { title: string; sub?: ReactNode; right?: ReactNode; children: ReactNode; foot?: ReactNode; onBack?: () => void; className?: string }) {
  const pop = useNav((s) => s.pop);
  const back = onBack ?? pop;
  useBack(useCallback(back, [back]));
  return (
    <section className={cls("ph-page", className)} aria-label={title}>
      <Header left={<Round icon="arrow-left" size={22} label="Back" onClick={back} />} title={title} sub={sub} right={right} />
      <div className="ph-scroll">{children}</div>
      {foot && <div className="ph-foot">{foot}</div>}
    </section>
  );
}

export function Group({ label, note, children }: { label?: string; note?: ReactNode; children: ReactNode }) {
  return (
    <div className="ph-group">
      {label && <h2>{label}</h2>}
      <div className="ph-card">{children}</div>
      {note && <p className="note">{note}</p>}
    </div>
  );
}

export interface CellProps {
  icon?: string;
  lead?: ReactNode;
  title: ReactNode;
  sub?: ReactNode;
  value?: ReactNode;
  /** What tapping it does, said by its end: goes on, offers a choice, or nothing. */
  end?: "go" | "pick" | "check" | null;
  trailing?: ReactNode;
  danger?: boolean;
  quiet?: boolean;
  disabled?: boolean;
  onClick?: () => void;
}
export function Cell({ icon, lead, title, sub, value, end, trailing, danger, quiet, disabled, onClick }: CellProps) {
  const inside = (
    <>
      {lead ?? (icon && <Icon name={icon} size={20} className="lead" />)}
      <span className="text">
        <span className="t">{title}</span>
        {sub && <span className="s">{sub}</span>}
      </span>
      {value !== undefined && value !== null && <span className="v">{value}</span>}
      {trailing}
      {end && <Icon name={{ go: "chevron-right", pick: "chevrons-up-down", check: "check" }[end]} size={end === "check" ? 18 : 16} className={`end ${end}`} />}
    </>
  );
  const c = cls("ph-cell", danger && "danger", quiet && "quiet", !!(icon || lead) && "with-lead");
  return onClick ? (
    <button type="button" className={c} onClick={onClick} disabled={disabled}>
      {inside}
    </button>
  ) : (
    <div className={c}>{inside}</div>
  );
}

export function Switch({ on, disabled, onChange, label }: { on: boolean; disabled?: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={`phone-toggle${on ? " on" : ""}`} onClick={() => onChange(!on)} />;
}
export const Small = ({ children, onClick, disabled, label }: { children: ReactNode; onClick: () => void; disabled?: boolean; label?: string }) => (
  <button type="button" className="ph-small" onClick={onClick} disabled={disabled} aria-label={label}>
    {children}
  </button>
);
export const Big = ({ children, onClick, disabled, kind = "plain" }: { children: ReactNode; onClick: () => void; disabled?: boolean; kind?: "plain" | "accent" | "danger" }) => (
  <button type="button" className={`ph-big ${kind}`} onClick={onClick} disabled={disabled}>
    {children}
  </button>
);

/** Something is at work: a green quarter going round (still, for whoever wants no motion). */
export const Working = ({ size = 16 }: { size?: number }) => (
  <svg className="ph-working" width={size} height={size} viewBox="0 0 16 16" aria-hidden>
    <circle cx="8" cy="8" r="6.5" className="track" />
    <circle cx="8" cy="8" r="6.5" className="arc" />
  </svg>
);
export const Dot = ({ label = "New" }: { label?: string }) => <span className="ph-dot" role="img" aria-label={label} />;

/**
 * A sheet from the bottom: dragged down, tapped beside or Android's back closes it. It is drawn
 * over everything (the nav too), so it leaves the tree it was opened from.
 */
export function Sheet({ title, sub, icon, onClose, children, foot, label, back }: { title?: ReactNode; sub?: ReactNode; icon?: ReactNode; onClose: () => void; children?: ReactNode; foot?: ReactNode; label?: string; back?: ReactNode }) {
  const [leaving, setLeaving] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const closing = useRef(false);
  const latest = useRef(onClose);
  latest.current = onClose;
  const close = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    setLeaving(true);
    window.setTimeout(() => latest.current(), matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 200);
  }, []);
  useBack(close);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus({ preventScroll: true });
    return () => before?.isConnected && !before.matches("textarea, input") ? before.focus({ preventScroll: true }) : undefined;
  }, []);
  // Dragging: by its top part, or by its list while that is at its start.
  const drag = useRef<{ y: number; at: number; dy: number; on: boolean } | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const start = (e: TouchEvent) => {
      const inner = (e.target as HTMLElement).closest<HTMLElement>(".ph-sheet-body");
      if ((e.target as HTMLElement).closest("input, textarea")) return;
      drag.current = !inner || inner.scrollTop <= 0 ? { y: e.touches[0].clientY, at: Date.now(), dy: 0, on: false } : null;
    };
    const move = (e: TouchEvent) => {
      const d = drag.current;
      if (!d) return;
      const dy = e.touches[0].clientY - d.y;
      if (!d.on && dy < 8) {
        if (dy < -8) drag.current = null;
        return;
      }
      d.on = true;
      d.dy = Math.max(0, dy);
      e.preventDefault();
      el.style.transition = "none";
      el.style.transform = `translateY(${d.dy}px)`;
    };
    const end = () => {
      const d = drag.current;
      drag.current = null;
      if (!d?.on) return;
      el.style.transition = "";
      if (d.dy > el.offsetHeight * 0.35 || d.dy / Math.max(1, Date.now() - d.at) > 0.6) return close();
      el.style.transform = "";
    };
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end);
    el.addEventListener("touchcancel", end);
    return () => {
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", end);
      el.removeEventListener("touchcancel", end);
    };
  }, [close]);
  return createPortal(
    <div className={cls("ph-sheet-wrap", leaving && "leaving")}>
      <div className="ph-scrim" onClick={close} />
      <div className="ph-sheet" ref={box} role="dialog" aria-modal="true" aria-label={label ?? (typeof title === "string" ? title : undefined)} tabIndex={-1}>
        <span className="handle" aria-hidden />
        {back}
        {title && (
          <h2>
            {icon}
            <span>{title}</span>
          </h2>
        )}
        {sub && <p className="sub">{sub}</p>}
        <div className="ph-sheet-body">{children}</div>
        {foot && <div className="ph-sheet-foot">{foot}</div>}
      </div>
    </div>,
    document.body,
  );
}

export interface Choice<T> {
  value: T;
  label: string;
  hint?: string;
  icon?: string;
  danger?: boolean;
}
/** One of several, in a sheet. */
export function PickSheet<T extends string | number | null>({ title, sub, options, value, onPick, onClose }: { title: string; sub?: string; options: Choice<T>[]; value: T; onPick: (v: T) => void; onClose: () => void }) {
  return (
    <Sheet title={title} sub={sub} onClose={onClose}>
      <div role="radiogroup" aria-label={title} className="ph-list">
        {options.map((o) => (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={o.value === value}
            className={cls("ph-cell", o.icon && "with-lead", o.danger && "danger")}
            onClick={() => {
              if (o.value !== value) onPick(o.value);
              onClose();
            }}
          >
            {o.icon && <Icon name={o.icon} size={20} className="lead" />}
            <span className="text">
              <span className="t">{o.label}</span>
              {o.hint && <span className="s">{o.hint}</span>}
            </span>
            {o.value === value && <Icon name="check" size={18} className="end check" />}
          </button>
        ))}
      </div>
    </Sheet>
  );
}
/** A row whose value is picked in a sheet. */
export function PickCell<T extends string | number | null>({ title, sub, icon, lead, value, options, onPick, display, sheet }: { title: string; sub?: ReactNode; icon?: string; lead?: ReactNode; value: T; options: Choice<T>[]; onPick: (v: T) => void; display?: string; sheet?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Cell icon={icon} lead={lead} title={title} sub={sub} value={display ?? options.find((o) => o.value === value)?.label ?? String(value)} end="pick" onClick={() => setOpen(true)} />
      {open && <PickSheet title={sheet ?? title} options={options} value={value} onPick={onPick} onClose={() => setOpen(false)} />}
    </>
  );
}

/** "Sure?", with what it means: the careful answer is the coloured one. */
export function AskSheet({ title, why, yes, no = "Cancel", onYes, onClose, danger = true }: { title: string; why?: ReactNode; yes: string; no?: string; onYes: () => void; onClose: () => void; danger?: boolean }) {
  return (
    <Sheet
      title={title}
      sub={why}
      onClose={onClose}
      foot={
        <>
          <Big
            kind={danger ? "danger" : "accent"}
            onClick={() => {
              onYes();
              onClose();
            }}
          >
            {yes}
          </Big>
          <Big onClick={onClose}>{no}</Big>
        </>
      }
    />
  );
}

/** Held down: for a finger that stays (its lift afterwards isn't a tap). */
export function useHold(onHold: (el: HTMLElement) => void) {
  const t = useRef(0);
  const at = useRef<[number, number]>([0, 0]);
  const held = useRef(false);
  const stop = () => window.clearTimeout(t.current);
  useLayoutEffect(() => stop, []);
  return {
    held: () => held.current,
    on: {
      onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
        const el = e.currentTarget;
        held.current = false;
        at.current = [e.clientX, e.clientY];
        stop();
        t.current = window.setTimeout(() => {
          held.current = true;
          navigator.vibrate?.(12);
          onHold(el);
        }, 420);
      },
      onPointerMove: (e: React.PointerEvent) => Math.hypot(e.clientX - at.current[0], e.clientY - at.current[1]) > 8 && stop(),
      onPointerUp: stop,
      onPointerCancel: stop,
      onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    },
  };
}
