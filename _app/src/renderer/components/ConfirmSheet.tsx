// A confirmation before something risky is turned on or off (Figma "Browser like Chrome", B2, B3,
// W1 to W4). Serious ones show a warning sign and a box you tick ("I understand…") before the
// button works; lighter ones are a plain question. Keeping things as they were is always the
// button with the keyboard, and Escape or a click outside keeps them too.

import { useEffect, useId, useRef, useState } from "react";
import { Button } from "./controls";
import { Icon } from "./Icon";
import { OverAll } from "./OverAll";
import { giveBackFocus } from "../lib/focus";

export interface Confirm {
  title: string;
  why: string;
  /** What still happens (or no longer does), in a grey box. */
  box?: string | null;
  /** What you tick to say you understand; the confirm button waits for it. */
  agree?: string;
  /** Require the person to both tick and confirm, including when using the keyboard. */
  confirmDefaultBypass?: boolean;
  /** The button that goes ahead ("Turn on", "Use Auto"). */
  confirm: string;
  /** The button that keeps things as they are ("Keep it off"). */
  keep: string;
  /** A warning sign and a red button (otherwise a plain question). */
  danger?: boolean;
  /** Something harmless, asked only so it isn't a surprise: going ahead is the main button, on the right. */
  plain?: boolean;
}

export function ConfirmSheet({ c, close }: { c: Confirm; close: (yes: boolean) => void }) {
  const [agreed, setAgreed] = useState(false);
  const id = useId();
  // (The latest close, for the key handler and the focus put back after.)
  const done = useRef(close);
  done.current = close;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && done.current(false);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      // The keyboard goes back to what it was on (the switch, the picker), once it's drawn again.
      giveBackFocus(before);
    };
  }, []);
  // Tab stays inside (it's modal).
  const trap = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab") return;
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>("input, button:not(:disabled)")];
    const at = items.indexOf(document.activeElement as HTMLElement);
    e.preventDefault();
    const next = at < 0 ? (e.shiftKey ? items.length - 1 : 0) : (at + (e.shiftKey ? items.length - 1 : 1)) % items.length;
    items[next]?.focus();
  };
  const ready = !c.agree || agreed;
  return (
    <OverAll>
      <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && close(false)}>
        <div className="s-dialog" role="alertdialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={c.box ? `${id}-why ${id}-box` : `${id}-why`} onKeyDown={trap}>
          <h2 id={`${id}-title`} className={c.danger ? "s-danger-title" : undefined}>
            {c.danger && <Icon name="triangle-alert" size={18} />} {c.title}
          </h2>
          <p className="s-detail" id={`${id}-why`}>
            {c.why}
          </p>
          {c.box && (
            <p className="s-detail s-dialog-box" id={`${id}-box`}>
              {c.box}
            </p>
          )}
          {c.agree && (
            <label className="s-agree">
              <input type="checkbox" data-bypass-tick={c.confirmDefaultBypass || undefined} checked={agreed} onChange={(e) => setAgreed(e.target.checked && (!c.confirmDefaultBypass || e.isTrusted))} />
              <span className="s-detail">{c.agree}</span>
            </label>
          )}
          <div className="s-actions-row">
            {!c.plain && (
              <Button kind={c.danger ? "danger" : "secondary"} data-bypass-confirm={c.confirmDefaultBypass || undefined} disabled={!ready} onClick={(e) => ready && (!c.confirmDefaultBypass || e.isTrusted) && close(true)}>
                {c.confirm}
              </Button>
            )}
            <Button kind={c.plain ? "secondary" : "primary"} autoFocus onClick={() => close(false)}>
              {c.keep}
            </Button>
            {c.plain && (
              <Button kind="primary" disabled={!ready} onClick={() => ready && close(true)}>
                {c.confirm}
              </Button>
            )}
          </div>
        </div>
      </div>
    </OverAll>
  );
}
