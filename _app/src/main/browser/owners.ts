// Which chat a browser tool call comes from: each chat session registers a key and how to say
// who it is (its model, its conversation); the engines are given the tool server's address for
// that key. Set up by main once the tool server runs; until then chats get no browser.

import { randomUUID } from "node:crypto";
import type { AgentOwner } from "./pane";

const owners = new Map<string, () => AgentOwner>();
let urlFor: ((key: string) => string) | null = null;
/** Settings > Browser: the built-in browser for models, and whether Claude uses your Chrome instead. */
export const browserForModels = { enabled: true, chromeForClaude: false };

export function setToolServer(fn: ((key: string) => string) | null) {
  urlFor = fn;
}

/** A chat session's key, and the address its engine connects to (null: no built-in browser). */
export function registerChat(who: () => AgentOwner): { key: string; url: string | null; release: () => void } {
  const key = randomUUID();
  owners.set(key, who);
  return { key, url: browserForModels.enabled && urlFor ? urlFor(key) : null, release: () => owners.delete(key) };
}

export function ownerOf(key: string): AgentOwner | null {
  return owners.get(key)?.() ?? null;
}
