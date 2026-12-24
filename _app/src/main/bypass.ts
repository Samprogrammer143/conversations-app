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

/** Whether bypassing is turned off in Claude Code's settings (its documented one), your organisation's or your own. */
export function bypassBlocked(managed = MANAGED_SETTINGS, own = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "settings.json")): boolean {
  return [managed, own].some((f) => {
    try {
      return JSON.parse(fs.readFileSync(f, "utf8"))?.permissions?.disableBypassPermissionsMode === "disable";
    } catch {
      return false;
    }
  });
}

export const BYPASS_BLOCKED = "Bypass permissions is turned off in this computer's Claude Code settings, by you or your organisation.";
