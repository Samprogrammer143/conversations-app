// Reactions in Percy's chat (Figma "Percy reactions (for review)", R1 to R7): the badge on a bubble,
// the six to choose from, and, on the PC, the smile beside a bubble of his that opens them. The phone
// has no smile: there you hold the bubble (`slots.react`, phone/app/Reacting.tsx).

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { reactionName, REACTIONS, type Reaction } from "../../percy/reactions";
import type { Message, PercyState } from "../../percy/types";
import { Icon } from "../components/Icon";
import { api } from "../lib/api";
import { slots } from "../lib/slots";
import { useStore } from "../lib/store";

/** Puts yours on, or takes it off; says so when it couldn't be. */
export const react = (id: string, n: number, emoji: string | null): Promise<boolean> =>
  api.percy
    .react(id, n, emoji)
    .catch(() => false)
    .then((ok) => (ok || useStore.getState().toast({ text: "Your reaction couldn’t be saved", icon: "alert" }), ok));

/** The one that is on it is marked, and pressing it again takes it off. */
export function Choices({ now, pick }: { now: string | null; pick: (emoji: string | null) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.querySelector<HTMLElement>("[aria-pressed=true], button")?.focus({ preventScroll: true }), []);
  return (
    <div
      ref={box}
      className="percy-choices"
      role="group"
      aria-label="React"
      onKeyDown={(e) => {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        e.preventDefault();
        const all = [...box.current!.querySelectorAll<HTMLElement>("button")];
        all[(all.indexOf(document.activeElement as HTMLElement) + (e.key === "ArrowRight" ? 1 : all.length - 1)) % all.length].focus();
      }}
    >
      {REACTIONS.map((r) => (
        <button key={r.emoji} type="button" className="percy-emoji" aria-label={r.name} aria-pressed={r.emoji === now} title={r.name} onClick={() => pick(r.emoji === now ? null : r.emoji)}>
          {r.emoji}
        </button>
      ))}
    </div>
  );
}

/** What is on a bubble, at its lower edge. `onClick`: yours, which you can change. */
function Badge({ r, onClick }: { r: Reaction; onClick?: () => void }) {
  const ref = useRef<HTMLElement>(null);
  const [fresh] = useState(() => Date.now() - r.at < 3000);
  // On a bubble so short that the time under it would be covered, the time goes lower.
  useLayoutEffect(() => {
    const el = ref.current!;
    const bubble = el.parentElement!;
    const time = bubble.nextElementSibling;
    const low = time?.classList.contains("percy-meta") && el.getBoundingClientRect().left < time.getBoundingClientRect().right + 6;
    bubble.toggleAttribute("data-low", !!low);
    return () => bubble.removeAttribute("data-low");
  });
  const c = `percy-rx percy-emoji${fresh ? " fresh" : ""}`;
  const name = reactionName(r.emoji);
  return onClick ? (
    <button ref={ref as React.RefObject<HTMLButtonElement>} type="button" tabIndex={-1} className={c} aria-label={`You reacted: ${name}. Change`} onClick={onClick}>
      {r.emoji}
    </button>
  ) : (
    <span ref={ref} className={c} role="img" aria-label={`Percy reacted: ${name}`}>
      {r.emoji}
    </span>
  );
}

/** His, on what you wrote: on its bubble, or under pictures you sent without a word. */
export function HisReaction({ m, s }: { m: Message; s: PercyState }) {
  const r = s.reactions?.[m.id]?.find((x) => x.by === "him");
  const badge = r && <Badge key={r.emoji} r={r} />;
  return badge ? m.text ? badge : <div className="percy-on-images">{badge}</div> : null;
}

const HIGH = 42; // of the choices, and
const WIDE = 222; // how wide they are
/** Yours, on one bubble of his, and the way to put it there. `tab`: the one the Tab key goes to; the arrows go on from there. */
export function YourReaction({ m, n, s, tab }: { m: Message; n: number; s: PercyState; tab: boolean }) {
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const smile = useRef<HTMLButtonElement>(null);
  const open = !!at;
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setAt(null);
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      (e.preventDefault(), e.stopPropagation());
      setAt(null);
      smile.current?.focus({ preventScroll: true });
    };
    window.addEventListener("mousedown", away);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("mousedown", away);
      window.removeEventListener("keydown", key, true);
    };
  }, [open]);
  // (From a PC whose Pigeon doesn't know reactions.)
  if (!s.reactions) return null;
  const mine = s.reactions[m.id]?.find((x) => x.by === "you" && x.n === n) ?? null;
  // Over the bubble; under it when there is no room; by the smile when it is longer than the page.
  const show = () => {
    if (open) return setAt(null);
    const chat = smile.current!.closest(".percy-chat")!;
    const b = smile.current!.closest(".percy-bubble")!.getBoundingClientRect();
    const [lo, hi] = [chat.querySelector(".percy-top")!.getBoundingClientRect().bottom, chat.querySelector(".composer-wrap")!.getBoundingClientRect().top];
    let y = b.top - HIGH - 6;
    if (y < lo) y = b.bottom + 6;
    if (y + HIGH > hi) y = Math.max(lo, smile.current!.getBoundingClientRect().top - HIGH - 6);
    setAt({ top: y - b.top, left: Math.max(0, b.width + 43 - WIDE) - b.width });
  };
  const next = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const all = [...e.currentTarget.closest(".percy-column")!.querySelectorAll<HTMLElement>(".percy-smile")];
    all[all.indexOf(e.currentTarget as HTMLElement) + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
  };
  const hold = slots.react;
  return (
    <>
      {mine && <Badge key={mine.emoji} r={mine} onClick={() => (hold ? hold(m.id, n) : show())} />}
      {!hold && (
        <div className="percy-reach" ref={box} data-open={open || undefined}>
          <button type="button" ref={smile} className="percy-smile" aria-label="React" title="React" aria-expanded={open} tabIndex={tab ? 0 : -1} onKeyDown={next} onClick={show}>
            <Icon name="smile-plus" size={16} />
          </button>
          {at && (
            <div className="percy-picking" style={at} aria-live="off">
              <Choices
                now={mine?.emoji ?? null}
                pick={(emoji) => {
                  setAt(null);
                  smile.current?.focus({ preventScroll: true });
                  void react(m.id, n, emoji);
                }}
              />
            </div>
          )}
        </div>
      )}
    </>
  );
}
