// The Start menu shortcut Windows' taskbar takes this app's icon from.
//
// With the first notification of each run, Electron adds a shortcut named after the program
// ("Conversations"), even with ours ("Pigeon", from the installer) beside it. From then on the
// taskbar uses that one, and once it is deleted, at whatever moment, the app's button is a blank
// page from the next start on (tried on Windows 11 with Electron 44; a window naming its own icon
// doesn't help). So it stays, hidden: the taskbar still finds it, and Start and its search show
// Pigeon only. Versions 0.5.80 to 0.5.91 deleted it: put back where it's missing, that heals too.

import path from "node:path";

export interface ShortcutDeps {
  /** The Start menu's Programs folder. */
  dir: string;
  /** This program, as it runs. */
  exe: string;
  appId: string;
  exists: (file: string) => boolean;
  /** Where a shortcut leads (throws when it can't be read). */
  target: (file: string) => string;
  create: (file: string, link: { target: string; icon: string; iconIndex: number; appUserModelId: string }) => boolean;
  hide: (file: string) => void;
}

/** "added", "hidden", or null when it isn't ours to touch (no "Pigeon" shortcut, or it opens something else). */
export function keepTaskbarShortcut(d: ShortcutDeps): "added" | "hidden" | null {
  const same = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
  const leadsTo = (link: string) => {
    try {
      return d.target(link) || null;
    } catch {
      return null; // damaged
    }
  };
  // Only the installed app: another copy of the program (a build being tried) leaves the menu alone.
  const pigeon = path.join(d.dir, "Pigeon.lnk");
  const opens = d.exists(pigeon) ? leadsTo(pigeon) : null;
  if (!opens || !same(opens, d.exe)) return null;
  const file = path.join(d.dir, `${path.basename(d.exe, path.extname(d.exe))}.lnk`);
  if (path.basename(file).toLowerCase() === "pigeon.lnk") return null; // the program itself named Pigeon: one shortcut for both
  const now = d.exists(file) ? leadsTo(file) : null;
  if (now && same(now, d.exe)) {
    d.hide(file);
    return "hidden";
  }
  if (now && d.exists(now)) return null; // another program's, and it works
  // Missing, damaged, or leading nowhere: made (again).
  if (!d.create(file, { target: d.exe, icon: d.exe, iconIndex: 0, appUserModelId: d.appId })) return null;
  d.hide(file);
  return "added";
}
