// Each running conversation receives a browser key and a lease for the current turn.
import { randomUUID } from "node:crypto";
import type { AgentOwner } from "./pane";
import type { BrowserPreferences } from "../../shared/api";
import { DEFAULT_BROWSER_PREFERENCES } from "./preferences";

const owners = new Map<string, () => AgentOwner | null>();
let urlFor: ((key: string) => string) | null = null;
let preferences: () => BrowserPreferences = () => DEFAULT_BROWSER_PREFERENCES;
export const browserForModels = () => preferences();
export function setBrowserPreferences(read: () => BrowserPreferences) {
  preferences = read;
}
export const BROWSER_SERVER = "conversations_browser";
export const browserHooks = { released: (_key: string) => {}, identified: (_key: string, _id: string) => {} };

export function setToolServer(fn: ((key: string) => string) | null) {
  urlFor = fn;
}

export function registerChat(who: () => Omit<AgentOwner, "signal"> | null) {
  const key = randomUUID();
  const url = preferences().enabled && urlFor ? urlFor(key) : null;
  let turn = new AbortController();
  if (url) owners.set(key, () => {
    const owner = who();
    return owner && { ...owner, signal: turn.signal };
  });
  return {
    key,
    url,
    identified: (id: string) => browserHooks.identified(key, id),
    cancel: () => turn.abort(),
    resume: () => {
      if (turn.signal.aborted) turn = new AbortController();
    },
    release: () => {
      turn.abort();
      if (owners.delete(key)) browserHooks.released(key);
    },
  };
}

export function ownerOf(key: string): AgentOwner | null {
  return preferences().enabled ? owners.get(key)?.() ?? null : null;
}
