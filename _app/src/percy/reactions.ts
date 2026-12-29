// A reaction: one small picture on a message, yours on what he wrote or his on what you wrote. It is a
// record of its own (`rx:`), never part of the message, so two PCs changing both lose neither, and a
// version that doesn't know reactions goes on as before. It is never anybody's word: the check isn't
// shown any (see `Core.talkFor`), and none wakes him.

import { bubbles } from "./bubbles.ts";
import type { Message } from "./types.ts";

/** What there is to choose from, as it is shown, and its name for him and for screen readers. */
export const REACTIONS = [
  { emoji: "👍", name: "Thumbs up" },
  { emoji: "❤️", name: "Heart" },
  { emoji: "😂", name: "Laughing" },
  { emoji: "🎉", name: "Party" },
  { emoji: "👀", name: "Eyes" },
  { emoji: "👎", name: "Thumbs down" },
] as const;

export interface Reaction {
  /** The message. */
  id: string;
  /** Which of its bubbles (yours are always one). */
  n: number;
  by: "you" | "him";
  emoji: string;
  at: number;
}
export const reactionName = (emoji: string) => REACTIONS.find((r) => r.emoji === emoji)?.name ?? null;
export const reactionKey = (r: Pick<Reaction, "id" | "n" | "by">) => `rx:${r.by}/${r.id}/${r.n}`;

/** One from memory, if it is one of ours. (Another PC wrote it: only what is known here gets through.) */
export function cleanReaction(v: unknown): Reaction | null {
  const r = v as Reaction | null;
  if (!r || typeof r !== "object" || typeof r.id !== "string" || !Number.isInteger(r.n) || r.n < 0 || (r.by !== "you" && r.by !== "him") || !reactionName(r.emoji) || !Number.isFinite(r.at)) return null;
  return { id: r.id, n: r.n, by: r.by, emoji: r.emoji, at: r.at };
}

/** How many bubbles of it can be reacted to by them: his by you, yours by him. */
export const placesOf = (m: Pick<Message, "kind" | "text">, by: Reaction["by"]) => (by === "him" ? (m.kind === "you" ? 1 : 0) : m.kind === "answer" || m.kind === "said" || m.kind === "ask" ? bubbles(m.text).length : 0);

/** As he is told of them, after the message: " (they reacted 👍 to the 2nd paragraph, Mon 08:45)". */
export function reactedText(m: Pick<Message, "kind" | "text">, list: Reaction[], when: (ms: number) => string): string {
  const many = m.kind !== "you" && placesOf(m, "you") > 1;
  return [...list]
    .sort((a, b) => a.n - b.n)
    .map((r) => ` (${r.by === "you" ? "they" : "you"} reacted ${r.emoji} to ${many ? `paragraph ${r.n + 1} of it` : "it"}, ${when(r.at)})`)
    .join("");
}
