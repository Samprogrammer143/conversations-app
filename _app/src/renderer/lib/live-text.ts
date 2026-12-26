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

/** The pieces still to be shown: not the ones the chat has by now, nor those it never got. (One still being written is only hidden: the caller keeps it, or its next words would begin another.) */
export function stillLive(pieces: LivePiece[], items: TranscriptItem[], now: number): LivePiece[] {
  if (!pieces.length) return pieces;
  const from = pieces[0].after;
  const texts: { seq: number; text: string }[] = [];
  for (let i = items.length - 1; i >= 0 && items[i].seq > from; i--) {
    const it = items[i];
    if (it.kind === "text") texts.push({ seq: it.seq, text: bare(it.markdown) });
  }
  const left = pieces.filter((p) => {
    if (p.ended !== null && now - p.ended > HOLD_MS) return false;
    const t = bare(p.text);
    // Still being written, only a telling beginning counts ("I" begins many a message).
    if (p.ended === null) return t.length < TELLING || !texts.some((x) => x.seq > p.after && x.text.startsWith(t));
    // (Its beginning is enough: the finished words can differ a little from the ones that streamed.)
    return !texts.some((x) => x.seq > p.after && (x.text.includes(t) || (t.length >= TELLING && x.text.startsWith(t.slice(0, TELLING)))));
  });
  return left.length === pieces.length ? pieces : left;
}
