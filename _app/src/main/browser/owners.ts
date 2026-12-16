// Which chat a browser tool call comes from: each chat session registers a key and how to say
// who it is (its model, its conversation); the engines are given the tool server's address for
// that key. Set up by main once the tool server runs; until then chats get no browser.

import { randomUUID } from "node:crypto";
import type { AgentOwner } from "./pane";

const owners = new Map<string, () => AgentOwner>();
let urlFor: ((key: string) => string) | null = null;
/** Settings > Browser: the built-in browser for models, and whether Claude also keeps your Chrome (Claude in Chrome). */
export const browserForModels = { enabled: true, chromeForClaude: true };
/** The MCP server's name in each engine: one no other server is likely to have. */
export const BROWSER_SERVER = "conversations_browser";
/** The browser's side of a chat: its card waiting, the chat gone, and what a call would do. */
export const browserHooks: {
  waiting: (key: string, waiting: boolean) => void;
  released: (key: string) => void;
  describe: (key: string, tool: string, args: Record<string, unknown>) => Promise<{ host: string | null; target: string | null }>;
} = { waiting: () => {}, released: () => {}, describe: async () => ({ host: null, target: null }) };

export function setToolServer(fn: ((key: string) => string) | null) {
  urlFor = fn;
}

/** A chat session's key, and the address its engine connects to (null: no built-in browser). */
export function registerChat(who: () => AgentOwner): { key: string; url: string | null; release: () => void } {
  const key = randomUUID();
  owners.set(key, who);
  return {
    key,
    url: browserForModels.enabled && urlFor ? urlFor(key) : null,
    release: () => {
      if (owners.delete(key)) browserHooks.released(key);
    },
  };
}

export function ownerOf(key: string): AgentOwner | null {
  return owners.get(key)?.() ?? null;
}
