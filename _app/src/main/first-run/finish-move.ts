// The last step of moving from the website's version (move.ts): its settings, index and browser
// sign-ins take their place here before anything of this app has opened its own. main.ts imports
// this first, ahead of every module that reads a folder.

import fs from "node:fs";
import path from "node:path";
import { defaultDataDir, isStore, localBase } from "../../shared/dirs";

export const waitingDir = () => path.join(localBase(), "moving");
/** Written last, so half a copy is never taken for a whole one. */
export const READY = "ready.json";

export function finishMove(): boolean {
  const from = waitingDir();
  if (!fs.existsSync(path.join(from, READY))) return false;
  const again = path.join(from, "again");
  // (A try before this one stopped half way: the app has been used since, so what is in the way may be yours.)
  const used = fs.existsSync(again);
  fs.writeFileSync(again, "");
  const to = defaultDataDir();
  fs.mkdirSync(to, { recursive: true });
  const kept = `${to}.before-move-${Date.now()}`;
  // One by one, each in a single step: stopped half way, the next start carries on with the rest.
  const rest = path.join(from, "Conversations");
  for (const name of fs.existsSync(rest) ? fs.readdirSync(rest) : []) {
    const dest = path.join(to, name);
    if (fs.existsSync(dest)) {
      fs.mkdirSync(kept, { recursive: true });
      fs.renameSync(dest, path.join(kept, name));
    }
    fs.renameSync(path.join(rest, name), dest);
  }
  fs.rmSync(from, { recursive: true, force: true });
  // Only what this app had made for its first screens: a move is offered before anything else is done here.
  if (!used) fs.rmSync(kept, { recursive: true, force: true });
  return true;
}

if (isStore()) {
  try {
    finishMove();
  } catch (e) {
    // The app starts all the same; the next start tries the rest again.
    try {
      fs.appendFileSync(path.join(defaultDataDir(), "app.log"), `${new Date().toISOString()} [setup] the move couldn't be finished yet: ${(e as Error).message}\n`);
    } catch {}
  }
}
