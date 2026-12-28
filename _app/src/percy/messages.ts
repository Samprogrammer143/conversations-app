// His messages: which are new, and how a line about a chat is shown.

import { OLD_KINDS, type Item, type Message } from "./types.ts";

export const NOTIFY_GAP_MS = 2 * 60_000;

/**
 * A line as it is shown: the chat or app it is about, then what about it. "“Checkout page” stopped
 * twice" is "Checkout page" and "Stopped twice"; a line that doesn't start with the name stays whole.
 */
export function spoken(i: Item, names: Record<string, string>): { title: string | null; text: string } {
  const title = (i.chat && names[i.chat]) || i.app || null;
  if (!title) return { title: null, text: i.text };
  const start = [`“${title}”`, `"${title}"`, title].find((x) => i.text.startsWith(x) && !/^[\p{L}\p{N}]/u.test(i.text.slice(x.length)));
  const rest = start ? i.text.slice(start.length).replace(/^\s*[:,–—-]?\s*(?:is (?!n’t|not))?/, "") : i.text;
  return { title, text: rest ? rest[0].toUpperCase() + rest.slice(1) : i.text };
}

/** `chat:<id>` in a line of his, as the chat's name. */
export const named = (text: string, names: Record<string, string>) => text.replace(/chat:([0-9a-f]{8}-[0-9a-f-]{27})/gi, (_, id: string) => (names[id.toLowerCase()] ? `“${names[id.toLowerCase()]}”` : "a chat"));

export const unread = (list: Message[]) => list.filter((m) => !m.read && m.kind !== "you" && m.kind !== "status" && m.kind !== "call" && !OLD_KINDS.includes(m.kind)).sort((a, b) => a.at - b.at);
