// What Percy has looked up lately, kept for his next answers: a model starts from nothing each time, so
// without it he would know only what he wrote about what he read, not what stood there. It is in this
// PC's memory only: never on the disk, never on GitHub, and gone when Pigeon closes.

import { fromOutside } from "./apps.ts";
import { plain } from "./checks.ts";
import { span } from "./judge.ts";

export interface Looked {
  at: number;
  tool: string;
  /** What he asked for, whole. */
  asked: string;
  text: string;
}
/** As much of it as he is shown, and for how long. */
export const RECALL_MAX = 40_000;
/** One of them is no longer than this. */
export const RECALL_ONE = 14_000;
export const RECALL_MS = 3 * 60 * 60_000;

/** The same looked up again takes the place of what it was before. What no longer fits, or is old, is let go. */
export function remember(list: Looked[], x: Looked): Looked[] {
  const text = x.text.length > RECALL_ONE ? `${x.text.slice(0, RECALL_ONE)}\n[the rest of it isn't kept]` : x.text;
  const next = [...list.filter((y) => y.tool !== x.tool || y.asked !== x.asked), { ...x, text }];
  let room = RECALL_MAX;
  let from = next.length;
  while (from > 0 && x.at - next[from - 1].at <= RECALL_MS && (room -= next[from - 1].text.length + 200) >= 0) from--;
  return next.slice(from);
}
export function recallText(list: Looked[], now: number): string {
  return list
    .filter((x) => now - x.at <= RECALL_MS)
    .map((x) => `${span(now - x.at)} ago, with ${x.tool}${x.asked ? ` ${fromOutside("what you asked for", plain(x.asked, 600), 700)}` : ""}:\n${fromOutside("what you saw then", x.text, RECALL_MAX)}`)
    .join("\n\n");
}
