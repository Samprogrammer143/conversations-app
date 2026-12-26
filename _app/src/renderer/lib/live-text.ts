// The words of a reply as they are written, kept on screen until the chat itself has them. The
// session stops its live copy the moment a message is finished; the finished message is read from
// the chat's file a moment later. In between, the live copy stays: a reply never goes away and
// comes back.
import type { TranscriptItem } from "../../shared/types";

export interface LivePiece {
  key: number;
  text: string;
  /** The newest message there was when it began: it can only be one after that. */
  after: number;
  /** When its writing ended (null: still being written). */
  ended: number | null;
  /** You sent something after it ended: it stays above that. */
  above?: boolean;
}

/** A finished piece the chat never got (stopped, or cut off) goes after this long. */
export const HOLD_MS = 10_000;
/** Enough of a beginning to tell a reply by. */
const TELLING = 24;

const bare = (s: string) => s.replace(/\s+/g, "");

let keys = 0;

/** The pieces after the live text changed to `text` ("" when nothing is being written). */
export function noteLive(pieces: LivePiece[], text: string, newest: number, now: number): LivePiece[] {
  const last = pieces.at(-1);
  const open = last && last.ended === null ? last : null;
  if (!text) return open ? [...pieces.slice(0, -1), { ...open, ended: now }] : pieces;
  if (open) {
    if (open.text === text) return pieces;
    // More of it, or the same one from its start again (cut off, and tried again).
    if (text.startsWith(open.text) || open.text.startsWith(text) || (text.length >= TELLING && text.slice(0, TELLING) === open.text.slice(0, TELLING))) return [...pieces.slice(0, -1), { ...open, text }];
    pieces = [...pieces.slice(0, -1), { ...open, ended: now }];
  }
  return [...pieces, { key: ++keys, text, after: newest, ended: null }];
}

/**
 * The newest message there is. (A turn's last line, its time and model, isn't one: while the turn
 * goes on that line keeps moving down, and the next message takes the number it had.)
 */
export function newestOf(items: TranscriptItem[]): number {
  for (let i = items.length - 1; i >= 0; i--) if (items[i].kind !== "meta") return items[i].seq;
  return -1;
}

const YOURS = new Set(["user", "command", "shell"]);

/**
 * The pieces that are left, and the ones of them to show: not those the chat has by now, nor those
 * it never got. (One still being written that the chat has already is only hidden: its next words
 * would begin another.) Pieces and messages come in the same order, and a message is one piece's only.
 */
export function settleLive(pieces: LivePiece[], items: TranscriptItem[], now: number): { left: LivePiece[]; show: LivePiece[] } {
  if (!pieces.length) return { left: pieces, show: pieces };
  // Opened in the middle of a reply: only this turn's messages can be it, not one from long ago.
  const midway = pieces.some((p) => p.after < 0);
  const from = Math.min(...pieces.map((p) => p.after));
  const texts: { seq: number; text: string }[] = [];
  for (let i = items.length - 1; i >= 0 && items[i].seq > from; i--) {
    const it = items[i];
    if (it.kind === "text") texts.unshift({ seq: it.seq, text: bare(it.markdown) });
    else if (midway && YOURS.has(it.kind)) break;
  }
  const left: LivePiece[] = [];
  const show: LivePiece[] = [];
  let taken = -1;
  for (let p of pieces) {
    if (p.ended !== null && now - p.ended > HOLD_MS) continue;
    // After the message an earlier piece was: that one can't be this piece too (kept for later looks).
    if (p.after < taken) p = { ...p, after: taken };
    const t = bare(p.text);
    const after = p.after;
    const mine = texts.filter((x) => x.seq > after);
    if (p.ended === null) {
      left.push(p);
      // Still being written, only a telling beginning counts ("I" begins many a message).
      if (t.length < TELLING || !mine.some((x) => x.text.startsWith(t))) show.push(p);
      continue;
    }
    // (Its beginning is enough: the finished words can differ a little from the ones that streamed.)
    const hit = mine.find((x) => x.text.startsWith(t)) ?? (t.length >= TELLING ? mine.find((x) => x.text.includes(t) || x.text.startsWith(t.slice(0, TELLING))) : undefined);
    if (hit) {
      taken = hit.seq;
      continue;
    }
    left.push(p);
    show.push(p);
  }
  return { left, show };
}
