// "Bypass permissions": nothing a chat does asks first. Pigeon answers every request itself with
// yes, for all three companies, instead of using each program's own switch for it. Claude Code's
// has to be given when the chat starts and isn't accepted for root on a server; Codex's would hold
// until the turn ends. This way it can be turned on in a chat under way, and off again at once.
// Questions still reach you, and the built-in browser keeps to its rules for Auto (it asks before
// paying, buying or deleting).

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BrowserMode } from "./browser/pane";
import { settingSources } from "./chat/sdk";
import type { PermissionMode } from "./validate";

/** The mode Claude Code itself is given: every request reaches Pigeon, which says yes. */
export const claudeMode = (mode: PermissionMode): Exclude<PermissionMode, "bypassPermissions"> => (mode === "bypassPermissions" ? "default" : mode);

/** The mode the built-in browser goes by. */
export const browserModeOf = (mode: string): BrowserMode => (mode === "bypassPermissions" || mode === "auto" ? "auto" : mode === "acceptEdits" || mode === "plan" ? mode : "default");

/** Where an organisation's own settings for Claude Code are on this computer. */
export const MANAGED_SETTINGS =
  process.platform === "win32"
    ? path.join(process.env.ProgramFiles || "C:\\Program Files", "ClaudeCode", "managed-settings.json")
    : process.platform === "darwin"
      ? "/Library/Application Support/ClaudeCode/managed-settings.json"
      : "/etc/claude-code/managed-settings.json";

const says = (settings: unknown) => (settings as { permissions?: { disableBypassPermissionsMode?: unknown } } | null)?.permissions?.disableBypassPermissionsMode === "disable";

/** The two files read by themselves: for when Claude's Agent SDK isn't there to ask. */
export function blockedInFiles(files = [MANAGED_SETTINGS, path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "settings.json")]): boolean {
  return files.some((f) => {
    try {
      return says(JSON.parse(fs.readFileSync(f, "utf8").replace(/^\uFEFF/, "")));
    } catch {
      return false;
    }
  });
}

let known: boolean | null = null;
/**
 * Whether bypassing is turned off in Claude Code's settings, your organisation's (wherever it keeps
 * them: a file, the registry, a Mac profile, Anthropic's server) or your own.
 */
export async function bypassBlocked(): Promise<boolean> {
  const all = await settingSources().catch(() => null);
  return (known = blockedInFiles() || !!all?.some(says));
}
/** The same, as last found out. */
export const bypassBlockedNow = (): boolean => known ?? blockedInFiles();

export const BYPASS_BLOCKED = "Bypass permissions is turned off in Claude Code's settings there, by you or your organisation.";

/**
 * The mode a chat starts or goes on in. `picked`: what you last picked in that chat (kept in one
 * place, by the main process), which wins over what a window, a phone, a timer or a program on a
 * server still remembers. Bypassing needs that pick: without it, the chat asks.
 */
export function modeFor(picked: PermissionMode | undefined, asked: PermissionMode, blocked: boolean): PermissionMode {
  const mode = picked ?? asked;
  return mode === "bypassPermissions" && (picked !== mode || blocked) ? "default" : mode;
}
