// A reply while it is being written. Its words arrive in bursts (a few times a second), so they are
// let out evenly, a little every frame, and only the block being written is drawn again: a long
// reply stays as quick as a short one, and what you have selected further up stays selected.
import { memo, useEffect, useLayoutEffect, useRef } from "react";
import { renderBlocks } from "./Markdown";

/** What has arrived is shown within about this long... */
const DRAIN_MS = 260;
/** ...sooner once it is all there. */
const LAST_MS = 110;
/** Never slower than this (characters a millisecond). */
const SLOWEST = 0.04;
/** More than this at first sight (a chat opened in the middle of a reply) is simply there. */
const ALREADY = 200;

/** Less movement, as set in Windows. */
const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** How far to show after `ms` more, with `shown` of `total` characters on screen. */
export function nextShown(shown: number, total: number, ms: number, ended: boolean): number {
  const left = total - shown;
  if (left <= 0) return total;
  return Math.min(total, shown + Math.max(SLOWEST, left / (ended ? LAST_MS : DRAIN_MS)) * ms);
}

export const LiveMarkdown = memo(function LiveMarkdown({ text, ended }: { text: string; ended: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const now = useRef({ text, ended });
  now.current = { text, ended };
  const shown = useRef(text.length > ALREADY || still() ? text.length : 0);
  const drawn = useRef<{ src: string; nodes: ChildNode[] }[]>([]);
  const wake = useRef<(() => void) | null>(null);

  const draw = () => {
    const el = ref.current;
    if (!el) return;
    let end = Math.floor(shown.current);
    // Not in the middle of a character made of two halves (an emoji).
    const c = now.current.text.charCodeAt(end - 1);
    if (c >= 0xd800 && c <= 0xdbff) end++;
    const before = drawn.current;
    drawn.current = renderBlocks(now.current.text.slice(0, end), end < now.current.text.length || !now.current.ended).map((b, i) => {
      const was = before[i];
      if (was?.src === b.src) return was;
      const t = document.createElement("template");
      t.innerHTML = b.html();
      const nodes = [...t.content.childNodes];
      if (was?.nodes[0]) was.nodes[0].before(...nodes);
      else el.append(...nodes);
      was?.nodes.forEach((n) => n.remove());
      return { src: b.src, nodes };
    });
    for (const b of before.slice(drawn.current.length)) b.nodes.forEach((n) => n.remove());
  };

  useLayoutEffect(() => {
    let frame = 0;
    let last = 0;
    let rest = 0;
    const step = (t: number) => {
      frame = 0;
      const { text, ended } = now.current;
      if (t >= rest) {
        shown.current = still() ? text.length : nextShown(shown.current, text.length, last ? t - last : 16, ended);
        last = t;
        const t0 = performance.now();
        draw();
        // A very long reply takes longer to draw: fewer times a second then, so the window stays quick.
        rest = t + (performance.now() - t0) * 3;
      }
      if (shown.current < text.length) frame = requestAnimationFrame(step);
      else last = 0;
    };
    wake.current = () => {
      if (!frame) frame = requestAnimationFrame(step);
    };
    draw();
    wake.current();
    return () => {
      cancelAnimationFrame(frame);
      // (Drawn anew if it comes back: React has taken nothing of it away itself.)
      drawn.current.forEach((b) => b.nodes.forEach((n) => n.remove()));
      drawn.current = [];
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // (Written anew from its start: a reply that was cut off and tried again.)
    shown.current = Math.min(shown.current, text.length);
    wake.current?.();
  }, [text, ended]);

  return <div className="prose selectable" ref={ref} />;
});
