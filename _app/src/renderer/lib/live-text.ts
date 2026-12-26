// The words of a reply as they are written, kept on screen until the chat itself has them. The
// session stops its live copy the moment a message is finished; the finished message is read from
// the chat's file a moment later. In between, the live copy stays: a reply never goes away and
// comes back.
import type { TranscriptItem } from "../../shared/types";

export interface LivePiece {
  key: number;
  text: string;
  /** The messages there were when it began (messageKeys): it is none of those. null: the chat wasn't read yet. */
  seen: ReadonlySet<string> | null;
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
export function noteLive(pieces: LivePiece[], text: string, known: ReadonlySet<string> | null, now: number): LivePiece[] {
  const last = pieces.at(-1);
  const open = last && last.ended === null ? last : null;
  if (!text) return open ? [...pieces.slice(0, -1), { ...open, ended: now }] : pieces;
  if (open) {
    if (open.text === text) return pieces;
    // More of it, or the same one from its start again (cut off, and tried again).
    if (text.startsWith(open.text) || open.text.startsWith(text) || (text.length >= TELLING && text.slice(0, TELLING) === open.text.slice(0, TELLING))) return [...pieces.slice(0, -1), { ...open, text }];
    pieces = [...pieces.slice(0, -1), { ...open, ended: now }];
  }
  return [...pieces, { key: ++keys, text, seen: known && new Set(known), ended: null }];
}

const YOURS = new Set(["user", "command", "shell"]);

/**
 * The messages in these, each with a name of its own that stays when the chat is read again. (Not
 * its number: a turn's last line moves down as the turn goes on, and in a chat that went on on two
 * PCs at once a new message can come before the other PC's.)
 */
export function messageKeys(items: TranscriptItem[]): { key: string; item: TranscriptItem }[] {
  const n = new Map<string, number>();
  return items.flatMap((item) => {
    if (item.kind !== "text" && item.kind !== "user" && item.kind !== "command" && item.kind !== "shell") return [];
    // (One entry in the file can hold several.)
    const id = item.uuid || `#${item.seq}`;
    const k = (n.get(id) ?? 0) + 1;
    n.set(id, k);
    return [{ key: `${id}/${k}`, item }];
  });
}

/**
 * The pieces that are left, and the ones of them to show: not those the chat has by now, nor those
 * it never got. (One still being written that the chat has already is only hidden: its next words
 * would begin another.) A message is one piece's only.
 */
export function settleLive(pieces: LivePiece[], items: TranscriptItem[], now: number): { left: LivePiece[]; show: LivePiece[] } {
  if (!pieces.length) return { left: pieces, show: pieces };
  const messages = messageKeys(items);
  // Opened in the middle of a reply: it is in this turn, or the one before (you sent another meanwhile), not from long ago.
  let recent = messages.length;
  for (let turns = 0; recent > 0 && turns < 2; ) if (YOURS.has(messages[--recent].item.kind)) turns++;
  const oldest = Math.min(...pieces.map((p) => (p.seen ? messages.findIndex((m) => !p.seen!.has(m.key)) : recent)).map((i) => (i < 0 ? Infinity : i)));
  const texts = messages.slice(oldest).flatMap(({ key, item }, i) => (item.kind === "text" ? [{ key, at: oldest + i, text: bare(item.markdown) }] : []));
  const left: LivePiece[] = [];
  const show: LivePiece[] = [];
  const taken = new Set<string>();
  pieces.forEach((p, i) => {
    if (p.ended !== null && now - p.ended > HOLD_MS) return;
    const t = bare(p.text);
    // Cut off, and written again from its start: the longer one stands for both.
    if (p.ended !== null && pieces.slice(i + 1).some((q) => q.text.length > p.text.length && bare(q.text).startsWith(t))) return;
    const mine = texts.filter((x) => !taken.has(x.key) && (p.seen ? !p.seen.has(x.key) : x.at >= recent));
    if (p.ended === null) {
      left.push(p);
      // Still being written, only a telling beginning counts ("I" begins many a message).
      if (t.length < TELLING || !mine.some((x) => x.text.startsWith(t))) show.push(p);
      return;
    }
    // (Its beginning is enough: the finished words can differ a little from the ones that streamed.)
    const hit = mine.find((x) => x.text.startsWith(t)) ?? (t.length >= TELLING ? mine.find((x) => x.text.includes(t) || x.text.startsWith(t.slice(0, TELLING))) : undefined);
    if (hit) taken.add(hit.key);
    else {
      left.push(p);
      show.push(p);
    }
  });
  if (!taken.size) return { left, show };
  // A message taken can't be another piece's later either.
  const past = (p: LivePiece): LivePiece => ({ ...p, seen: new Set([...(p.seen ?? messages.slice(0, recent).map((m) => m.key)), ...taken]) });
  return { left: left.map(past), show };
}
