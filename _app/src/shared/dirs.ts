// The folders the app keeps for itself, one set of rules for the installed shell, the app
// and (as defaultSyncDir and defaultAppDir in _sync/engine.mjs) the sync engine: %LOCALAPPDATA%
// on Windows, Application Support on a Mac. Each has an environment override the callers
// check first (CLAUDE_SYNC_HOME, CONVERSATIONS_APP_HOME, CONVERSATIONS_DATA_DIR).
//
// The Microsoft Store's version keeps them in ~/.pigeon instead: Windows makes what a Store app
// (and any git or Claude Code it starts) adds to %LOCALAPPDATA% private to that app, so a
// terminal's Claude Code would never find the sync. The home folder is everyone's.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** In the Store package's resources, and nowhere else (scripts/dist-store.mjs writes it). */
export const STORE_MARK = "microsoft-store";
/**
 * Running as the Microsoft Store's version (a worker is told: only the main process knows by itself).
 * Windows' word alone isn't enough: a normal Pigeon started by any Store app is told the same.
 */
export const isStore = () => process.env.PIGEON_STORE_WORKER === "1" || (process.windowsStore === true && !!process.resourcesPath && fs.existsSync(path.join(process.resourcesPath, STORE_MARK)));

/** The link a notification's buttons open the app with. The Store's version has its own, so with both on one PC each one's open that one. */
export const appProtocol = () => (isStore() ? "pigeon" : "conversations");

/** Where this user's app folders go. */
export function localBase(): string {
  const home = os.homedir();
  if (isStore()) return process.env.PIGEON_STORE_HOME || path.join(home, ".pigeon");
  if (process.platform === "win32") return process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
  if (process.platform === "darwin") return path.join(home, "Library", "Application Support");
  return process.env.XDG_DATA_HOME || path.join(home, ".local", "share");
}

/** The first workspace's sync folder (its conversations repository is repo/ inside). */
export const defaultSyncHome = () => path.join(localBase(), "claude-conversation-sync");
/** This computer's copy of the app's own repository. */
export const defaultAppHome = () => path.join(localBase(), "conversations-app");
/** The app's data: settings, index, logs. */
export const defaultDataDir = () => path.join(localBase(), "Conversations");
