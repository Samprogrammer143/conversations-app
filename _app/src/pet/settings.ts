// Percy's settings. There is one Percy on a PC, so every workspace shares them.

import { SHOW_ALL, type Show, type ShowKey } from "./state.ts";
import type { Size } from "./walk.ts";

export interface PetSettings {
  on: boolean;
  size: Size;
  /** A screen's id; null: the main one. */
  screen: number | null;
  show: Show;
  /** The line over him says which chat it is. */
  names: boolean;
  /** Screen shares, screenshots and recordings show him too. */
  shares: boolean;
  sounds: boolean;
  /** Snoozed until (ms). */
  snoozeUntil: number | null;
}

export const PET_DEFAULTS: PetSettings = { on: false, size: "small", screen: null, show: SHOW_ALL, names: false, shares: false, sounds: false, snoozeUntil: null };

const flag = (v: unknown, or: boolean) => (typeof v === "boolean" ? v : or);

/** `v` (a file, or a change from the window) over `base`: only what is a setting, only of its kind. */
export function cleanPetSettings(v: unknown, base: PetSettings = PET_DEFAULTS): PetSettings {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const show = (o.show && typeof o.show === "object" ? o.show : {}) as Record<string, unknown>;
  return {
    on: flag(o.on, base.on),
    size: o.size === "small" || o.size === "medium" || o.size === "large" ? o.size : base.size,
    screen: o.screen === null || Number.isSafeInteger(o.screen) ? (o.screen as number | null) : base.screen,
    show: Object.fromEntries((Object.keys(SHOW_ALL) as ShowKey[]).map((k) => [k, flag(show[k], base.show[k])])) as Show,
    names: flag(o.names, base.names),
    shares: flag(o.shares, base.shares),
    sounds: flag(o.sounds, base.sounds),
    snoozeUntil: o.snoozeUntil === null || (typeof o.snoozeUntil === "number" && Number.isFinite(o.snoozeUntil)) ? (o.snoozeUntil as number | null) : base.snoozeUntil,
  };
}

/** Why he can't be seen though he is on, for Settings. */
/** ("snoozed": he is there, and asleep.) */
export type PetHidden = "snoozed" | "fullscreen" | "crashed" | null;
export interface PetInfo {
  settings: PetSettings;
  hidden: PetHidden;
  screens: { id: number; label: string; main: boolean }[];
}
