// A choice from a short list, in the app's own menu (Figma "Menus (for review)" M1, M2), never the
// system's drop-down: the value shows with a chevron; the menu opens under it (over it when
// there's no room), the current choice ticked, grouped under headings when the options say so.
// Keyboard: Enter, Space or Down opens; Up and Down move; a letter jumps; Enter picks; Escape closes.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon";

export interface PickerOption<T extends string | number> {
  value: T;
  label: string;
  /** A heading the option sits under (the same heading for options next to each other). */
  group?: string;
}

let nextId = 0;

export function Picker<T extends string | number>({ label, value, options, onChange, display, className, disabled }: { label: string; value: T; options: PickerOption<T>[]; onChange: (value: T) => void; display?: string; className?: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [place, setPlace] = useState<CSSProperties>({ visibility: "hidden" });
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [id] = useState(() => `picker-${++nextId}`);
  const chosen = options.findIndex((o) => o.value === value);
  const shown = display ?? options[chosen]?.label ?? String(value);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };
  const pick = (i: number) => {
    const o = options[i];
    close(true);
    if (o && o.value !== value) onChange(o.value);
  };
  const openAt = (i: number) => {
    setActive(Math.max(0, i));
    setPlace({ visibility: "hidden" });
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
    const room = up ? above : below;
    const left = Math.max(8, Math.min(r.right + 8 - w, window.innerWidth - w - 8));
    setPlace({ left, maxHeight: room, ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) });
  }, [open, options.length]);

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active, place]);

  // A click anywhere else, or the window moving under it, closes it.
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !menu.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node) && close(false);
    const gone = () => close(false);
    document.addEventListener("mousedown", away, true);
    window.addEventListener("resize", gone);
    window.addEventListener("blur", gone);
    return () => {
      document.removeEventListener("mousedown", away, true);
      window.removeEventListener("resize", gone);
      window.removeEventListener("blur", gone);
    };
  }, [open]);

  const onKey = (e: React.KeyboardEvent) => {
    if (!open) {
      if (["Enter", " ", "ArrowDown", "ArrowUp"].includes(e.key)) {
        e.preventDefault();
        openAt(chosen);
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
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      pick(active);
    } else if (e.key.length === 1 && /\S/.test(e.key)) {
      const k = e.key.toLowerCase();
      const n = options.length;
      for (let step = 1; step <= n; step++) {
        const i = (active + step) % n;
        if (options[i].label.toLowerCase().startsWith(k)) return setActive(i);
      }
    }
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        className={`picker${className ? ` ${className}` : ""}`}
        aria-label={`${label}: ${shown}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-activedescendant={open ? `${id}-${active}` : undefined}
        disabled={disabled}
        onClick={() => (open ? close(false) : openAt(chosen))}
        onKeyDown={onKey}
      >
        <span className="picker-value">{shown}</span>
        <Icon name="chevron-down" size={12} />
      </button>
      {open &&
        createPortal(
          <div ref={menu} id={id} className="menu picker-menu" role="listbox" aria-label={label} style={place} onMouseDown={(e) => e.preventDefault()}>
            {options.map((o, i) => (
              <div key={String(o.value)}>
                {o.group && o.group !== options[i - 1]?.group && (
                  <>
                    {i > 0 && <div className="menu-sep" role="presentation" />}
                    <div className="menu-heading" role="presentation">
                      {o.group}
                    </div>
                  </>
                )}
                <div id={`${id}-${i}`} data-i={i} role="option" aria-selected={o.value === value} className="menu-item" data-active={i === active} onMouseMove={() => i !== active && setActive(i)} onClick={() => pick(i)}>
                  <span className="picker-check">{o.value === value && <Icon name="check" size={14} />}</span>
                  <span className="picker-label">{o.label}</span>
                </div>
              </div>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
