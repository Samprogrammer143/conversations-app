import type { ComposerPrefs, Settings } from "./types";

/** Only the person's new composer inherits this PC's confirmation. Other
 * callers (including Percy and automations) keep the ordinary default. */
export function composerMode(settings: Pick<Settings, "defaultPermissionMode" | "bypassNewChats"> | null, id: string | null, picked?: ComposerPrefs["mode"]) {
  return picked ?? (id === null && settings?.bypassNewChats ? "bypassPermissions" : settings?.defaultPermissionMode ?? "default");
}
