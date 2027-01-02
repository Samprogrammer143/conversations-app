// What the app tells Percy's page, and what the page tells the app. Nothing about a chat but the
// one line (and its name only when you switched that on).

import type { Scene } from "./director.ts";
import type { Size } from "./walk.ts";

export interface ToPage {
  scene: Scene;
  size: Size;
  /** Less motion: each state is one still picture. */
  still: boolean;
  /** The line over him, while the cursor is on him. */
  line: string | null;
  /** Where the line may be, within the window (it stays on the screen). */
  room: { left: number; right: number };
}
export interface MenuItem {
  id: "open" | "snooze" | "wake" | "hide" | "settings";
  label: string;
  icon: "message-square" | "moon" | "eye" | "settings";
}
/** "over": the cursor is on him, or no longer. */
export type FromPage = { t: "ready" } | { t: "over"; on: boolean } | { t: "lift" } | { t: "drop" } | { t: "click" } | { t: "menu" } | { t: "calm"; on: boolean } | { t: "pick"; id: MenuItem["id"] } | { t: "close" };
/** The clear room above him for the line. */
export const LINE_ROOM = 44;
export const WINDOW_W = 420;
