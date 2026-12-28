// Reaching you on your phone, by Telegram: a bot of your own that only you write to. Percy decides
// whether something is worth it; in here is only what is sent and who it goes to. He never sees the
// bot's token, and nothing is read from Telegram but who pressed Start when you set it up.

import { plain } from "./checks.ts";

/** Telegram takes 4096 letters in one message. */
export const PHONE_MAX = 4000;
/** After you gave the token: so long is waited for you to press Start in Telegram. */
export const FIND_MS = 5 * 60_000;

/** What a bot's token looks like (BotFather: digits, a colon, letters). */
export const tokenOk = (v: string) => /^\d{5,15}:[A-Za-z0-9_-]{30,60}$/.test(v.trim());

/** Who his messages go to, as the page shows it. */
export interface PhoneTo {
  /** The bot they come from, without the @. */
  bot: string;
  /** Your name in Telegram. */
  name: string;
  at: number;
}
/** Setting it up: nothing yet, waiting for you to press Start, someone found (is it you?), or done. */
export type PhoneState = { step: "none" } | { step: "waiting"; bot: string; until: number } | { step: "found"; bot: string; name: string } | { step: "on"; to: PhoneTo };

/** His words as they go to the phone: paragraphs kept, chats by their names, no marks. */
export function phoneText(text: string, names: Record<string, string>): string {
  const t = text
    .replace(/\r/g, "")
    .replace(/chat:([0-9a-f]{8}-[0-9a-f-]{27})/gi, (_, id: string) => `“${names[id.toLowerCase()] ?? "a chat"}”`)
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/`+/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return t.length > PHONE_MAX ? `${t.slice(0, PHONE_MAX - 1).trimEnd()}…` : t;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** The bot's own name, from what `getMe` answered. */
export function botOf(result: unknown): string | null {
  const name = obj(result).username;
  return typeof name === "string" && /^[A-Za-z0-9_]{3,64}$/.test(name) ? name : null;
}

/**
 * The person who last wrote to the bot themselves, in a chat of their own (never a group), and the
 * number to go on from. `since`: only what was written after this (seconds), so an old Start of
 * somebody else's doesn't count.
 */
export function whoWrote(result: unknown, since: number): { next: number | null; who: { chat: number; name: string } | null } {
  let next: number | null = null;
  let who: { chat: number; name: string } | null = null;
  for (const u of Array.isArray(result) ? result : []) {
    const id = obj(u).update_id;
    if (typeof id === "number") next = Math.max(next ?? 0, id + 1);
    const m = obj(obj(u).message);
    const chat = obj(m.chat);
    const from = obj(m.from);
    if (chat.type !== "private" || typeof chat.id !== "number" || from.is_bot === true || typeof m.date !== "number" || m.date < since) continue;
    const name = [from.first_name, from.last_name].filter((x): x is string => typeof x === "string" && !!x.trim()).join(" ");
    const user = typeof from.username === "string" && from.username ? `@${from.username}` : "";
    who = { chat: chat.id, name: plain([name, user && name ? `(${user})` : user].filter(Boolean).join(" ") || "Someone", 80) };
  }
  return { next, who };
}

/** Why Telegram said no, in a sentence of ours. */
export function whyNot(status: number, description: unknown): string {
  if (status === 401 || status === 404) return "Telegram doesn't know that token. Copy it again from BotFather.";
  if (status === 403) return "The bot was blocked or stopped in Telegram. Press Start there again.";
  if (status === 429) return "Telegram wants a pause before the next message.";
  return typeof description === "string" && description ? plain(description, 160) : "Telegram didn't answer.";
}

/** How he can reach them, and whether this PC keeps going while they are away, as he is told it: plain facts, no advice. */
export function reachWords(f: { app?: boolean; /** He can ring their phone. */ call?: boolean; phone: boolean; awake: boolean; battery: boolean }): string {
  const phone = f.app
    ? `They have Pigeon on their phone: everything you write reaches them there as a notification by itself, unless they've read it on a PC first, and they can answer you and your cards from there.${f.phone ? " What you say is for their phone goes to their Telegram as well." : ""}`
    : f.phone
    ? "You can reach them on their phone: when you say so, what you write goes there as well, wherever they are and whatever the hour. Only your words get there, no cards, and they can't answer you from there."
    : "You have no way to reach them while they are away from their PCs: what you write waits here until they look. They could give you one in your settings, by Telegram.";
  const pc = !f.awake
    ? "Nothing keeps this PC awake when nobody uses it: if it goes to sleep, you see and do nothing until it wakes. They can have it stay awake for you in your settings."
    : f.battery
      ? "This PC is to stay awake for you, but it runs on its battery now, so it may still go to sleep."
      : "This PC stays awake for you.";
  const call = f.call ? "You can call them, too: their phone rings like for any call, with the few words you give for why, and you talk with each other once they pick up." : "You can't call them now.";
  return `${phone} ${call} ${pc}`;
}
