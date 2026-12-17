// A choice from a short list, in the app's own menu (Figma "Menus (for review)" M1, M2), never the
// system's drop-down: the value shows with a chevron; the menu opens under it (over it when
// there's no room), the current choice ticked, grouped under headings when the options say so.
// Keyboard, as a system list: Enter, Space or Down opens; Up and Down move; typing jumps (closed,
// it chooses); Enter picks; Escape closes. Scrolling what's under it closes it.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon";

export interface PickerOption<T extends string | number> {
  value: T;
  label: string;
  /** A heading the option sits under (the same heading for options next to each other). */
  group?: string;
}

let nextId = 0;

export function Picker<T extends string | number>({ label, value, options, onChange, display, className, disabled, leading }: { label: string; value: T; options: PickerOption<T>[]; onChange: (value: T) => void; display?: string; className?: string; disabled?: boolean; leading?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [place, setPlace] = useState<CSSProperties | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: "", at: 0 });
  const [id] = useState(() => `picker-${++nextId}`);
  const chosen = options.findIndex((o) => o.value === value);
  const shown = display ?? options[chosen]?.label ?? String(value);

  const close = (refocus: boolean) => {
    setOpen(false);
    setPlace(null);
    if (refocus) button.current?.focus();
  };
  const choose = (i: number) => {
    const o = options[i];
    if (o && o.value !== value) onChange(o.value);
  };
  const pick = (i: number) => {
    close(true);
    choose(i);
  };
  const openAt = (i: number) => {
    setActive(Math.max(0, i));
    setPlace(null);
    setOpen(true);
  };

  // Under the value, its right edges lined up; over it when there's more room above. Long lists scroll.
  useLayoutEffect(() => {
    if (!open || !button.current || !menu.current) return;
    const r = button.current.getBoundingClientRect();
    const h = menu.current.scrollHeight;
    const w = menu.current.offsetWidth;
    const below = window.innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const up = h > below && above > below;
    const left = Math.max(8, Math.min(r.right + 8 - w, window.innerWidth - w - 8));
    setPlace({ left, maxHeight: up ? above : below, ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) });
  }, [open, options.length]);

  useEffect(() => {
    if (open && place) menu.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active, place]);

  // A click anywhere else, scrolling what's under it, or the window moving closes it.
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !menu.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node) && close(false);
    const scrolled = (e: Event) => !menu.current?.contains(e.target as Node) && close(false);
    const gone = () => close(false);
    document.addEventListener("mousedown", away, true);
    document.addEventListener("scroll", scrolled, true);
    window.addEventListener("resize", gone);
    window.addEventListener("blur", gone);
    return () => {
      document.removeEventListener("mousedown", away, true);
      document.removeEventListener("scroll", scrolled, true);
      window.removeEventListener("resize", gone);
      window.removeEventListener("blur", gone);
    };
  }, [open]);

  /** Letters typed within half a second make one search ("1" then "2" finds 12). */
  const search = (key: string, from: number): number => {
    const now = Date.now();
    const t = typed.current;
    t.text = now - t.at < 500 ? t.text + key.toLowerCase() : key.toLowerCase();
    t.at = now;
    const n = options.length;
    // The same letter again moves on; a longer search starts from where it is.
    const start = t.text.length === 1 ? 1 : 0;
    for (let step = start; step < n + start; step++) {
      const i = (from + step) % n;
      if (options[i].label.toLowerCase().startsWith(t.text)) return i;
    }
    return -1;
  };

  const onKey = (e: React.KeyboardEvent) => {
    const letter = e.key.length === 1 && /\S/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey;
    if (!open) {
      if (["Enter", " ", "ArrowDown", "ArrowUp"].includes(e.key)) {
        e.preventDefault();
        openAt(chosen);
      } else if (letter) {
        const i = search(e.key, Math.max(0, chosen));
        if (i >= 0) choose(i);
      }
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === "Tab") close(false);
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (i + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      setActive(e.key === "Home" ? 0 : options.length - 1);
    } else if (e.key === " " && Date.now() - typed.current.at < 500) {
      // A space inside a search being typed ("every 2") is part of it.
      e.preventDefault();
      const i = search(" ", active);
      if (i >= 0) setActive(i);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      pick(active);
    } else if (letter) {
      const i = search(e.key, active);
      if (i >= 0) setActive(i);
    }
  };

  // Options in runs: each heading's own group (so a screen reader says which group an option is in).
  const runs: { group?: string; items: number[] }[] = [];
  options.forEach((o, i) => {
    const last = runs[runs.length - 1];
    if (last && last.group === o.group) last.items.push(i);
    else runs.push({ group: o.group, items: [i] });
  });
  const option = (i: number) => {
    const o = options[i];
    return (
      <div key={String(o.value)} id={`${id}-${i}`} data-i={i} role="option" aria-selected={o.value === value} className="menu-item" data-active={i === active} onMouseMove={() => i !== active && setActive(i)} onClick={() => pick(i)}>
        <span className="picker-check">{o.value === value && <Icon name="check" size={14} />}</span>
        <span className="picker-label">{o.label}</span>
      </div>
    );
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        role="combobox"
        className={`picker${className ? ` ${className}` : ""}`}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-activedescendant={open ? `${id}-${active}` : undefined}
        disabled={disabled}
        onClick={() => (open ? close(false) : openAt(chosen))}
        onKeyDown={onKey}
      >
        {leading}
        <span className="picker-value">{shown}</span>
        <Icon name="chevron-down" size={12} />
      </button>
      {open &&
        createPortal(
          <div ref={menu} id={id} className="menu picker-menu" role="listbox" aria-label={label} style={place ?? { visibility: "hidden", left: -9999, top: 0 }} onMouseDown={(e) => e.preventDefault()}>
            {runs.map((run, r) =>
              run.group ? (
                <div key={`g${r}`} role="group" aria-labelledby={`${id}-g${r}`}>
                  {r > 0 && <div className="menu-sep" role="presentation" />}
                  <div className="menu-heading" id={`${id}-g${r}`}>
                    {run.group}
                  </div>
                  {run.items.map(option)}
                </div>
              ) : (
                run.items.map(option)
              ),
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
