// Holding a bubble of Percy's (Figma "Percy reactions (for review)", R4): it lifts off the chat, with
// the reactions over it and "Copy" under it.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../../renderer/components/Icon";
import { Choices } from "../../renderer/features/Reactions";
import { useStore } from "../../renderer/lib/store";
import { copyText, useBack } from "../state";

const CHOICES = 56;
const MENU = 52;
const GAP = 8;

export function Reacting({ bubble, now, pick, onClose }: { bubble: HTMLElement; now: string | null; pick: (emoji: string | null) => void; onClose: () => void }) {
  useBack(useCallback(onClose, [onClose]));
  const copy = useRef<HTMLDivElement>(null);
  // Where the bubble is, unless there is no room around it there: then it moves, and a very long one is cut.
  const [at] = useState(() => {
    const b = bubble.getBoundingClientRect();
    // (The header starts under Android's own line at the top.)
    const edge = bubble.closest(".ph-page")!.querySelector(".ph-header")!.getBoundingClientRect().top;
    const [lo, hi] = [Math.max(edge, 12) + CHOICES + GAP, window.innerHeight - 24 - MENU - GAP];
    const high = Math.min(b.height, hi - lo);
    return { left: b.left, width: b.width, high, top: Math.min(Math.max(b.top, lo), hi - high) };
  });
  useLayoutEffect(() => {
    const twin = bubble.cloneNode(true) as HTMLElement;
    twin.querySelectorAll(".percy-rx").forEach((x) => x.remove());
    twin.classList.remove("new");
    twin.removeAttribute("data-low");
    Object.assign(twin.style, { width: "100%", maxWidth: "none", margin: "0", borderRadius: getComputedStyle(bubble).borderRadius });
    copy.current!.replaceChildren(twin);
  }, [bubble]);
  // The finger that held the bubble is still down: its lift is no tap on what has come under it.
  const ready = useRef(false);
  useEffect(() => {
    const t = setTimeout(() => (ready.current = true), 600);
    return () => clearTimeout(t);
  }, []);
  return createPortal(
    <div
      className="ph-menu-wrap ph-react ph-percy"
      role="dialog"
      aria-modal="true"
      aria-label="React to what Percy wrote"
      onPointerDownCapture={() => (ready.current = true)}
      onClickCapture={(e) => ready.current || (e.preventDefault(), e.stopPropagation())}
    >
      <div className="ph-scrim" onClick={onClose} />
      <div className="over" style={{ top: at.top - GAP - CHOICES, left: at.left }}>
        <Choices
          now={now}
          pick={(emoji) => {
            onClose();
            pick(emoji);
          }}
        />
      </div>
      <div className="lifted" ref={copy} aria-hidden style={{ top: at.top, left: at.left, width: at.width, height: at.high }} />
      <div className="ph-menu" style={{ top: at.top + at.high + GAP, left: at.left }}>
        <button
          type="button"
          onClick={() => {
            const text = (bubble.querySelector<HTMLElement>(".prose") ?? bubble).innerText.trim();
            onClose();
            void copyText(text).then((ok) => useStore.getState().toast(ok ? { text: "Copied", icon: "check" } : { text: "Couldn’t copy", icon: "alert" }));
          }}
        >
          <Icon name="copy" size={20} />
          <span className="t">Copy</span>
        </button>
      </div>
    </div>,
    document.body,
  );
}
