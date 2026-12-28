// Settings > Connections > Apps: what the window and the phone are told of the apps you connected,
// and of those you could. An app belongs to you, not to a model: every model and Percy can use it
// unless you turned one off.

import type { GuideCompany } from "./guide.ts";

export type AppState = "on" | "sign-in" | "unavailable";
/** What Percy may do with it: as with everything else, ask before each use, or nothing. */
export type PercyUse = "use" | "look" | "never";

export interface AppAccount {
  /** Its name in the chats (and for Percy). */
  name: string;
  /** What you call it: "Shop". */
  label: string;
  detail: string;
  state: AppState;
  /** Why it can't be reached. */
  why?: string;
  /** Added in Pigeon, so it can be removed here. */
  mine: boolean;
}
export interface ConnectedApp {
  id: string;
  title: string;
  logo: string | null;
  detail: string;
  state: AppState;
  accounts: AppAccount[];
  /** The models that may not use it. */
  off: GuideCompany[];
  /** Another account of it can be added. */
  more: boolean;
  mine: boolean;
}
/** An app you could connect. */
export interface FoundApp {
  id: string;
  title: string;
  about: string;
  logo: string | null;
  by: "app" | "community";
  /** Whose it is, when Pigeon doesn't know it itself: "mapstools.example". */
  from: string | null;
  /** It asks for a key of yours instead of a sign-in. */
  keys: { name: string; label: string }[];
}
export interface Suggestions {
  /** Up to five: those with a program on this PC first, then the popular ones. */
  popular: FoundApp[];
  /** How many there are to search. */
  count: number;
}
export type ConnectResult =
  | { ok: true; /** Its name in the chats, once it has one. */ name: string; /** Its sign-in page is open: it is on once you finished there. */ waiting: boolean }
  | { ok: false; err: string; /** It can only be connected once one of these is signed in. */ needsModel?: true; /** The page couldn't be opened here. */ url?: string };
/** An app to connect, or to sign in to again, where somebody asked for it: in a chat, or by Percy. */
export interface AppOffer {
  /** Its id in the list or the search. */
  id: string;
  title: string;
  about: string;
  /** Connected before, and its sign-in has ended: the account's name. */
  signIn?: string;
}
/** A chat whose model needs an app. */
export interface ChatAsk {
  chat: string;
  app: AppOffer;
}
export interface AppTools {
  name: string;
  about: string;
  /** It only looks things up. */
  reads: boolean;
}
