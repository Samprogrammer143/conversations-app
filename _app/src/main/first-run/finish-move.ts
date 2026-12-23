// The last step of moving from the website's version (move.ts): its settings, index and browser
// sign-ins take their place here before anything of this app has opened its own. main.ts imports
// this first, ahead of every module that reads a folder.

import fs from "node:fs";
import path from "node:path";
import { defaultDataDir, isStore, localBase } from "../../shared/dirs";

export const waitingDir = () => path.join(localBase(), "moving");
/** Written last, so half a copy is never taken for a whole one. */
export const READY = "ready.json";
/** Which start is doing it: the process's number. */
export const CLAIM = "claim";

const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Files of the copy that just quit can be held for a moment longer. */
function rename(from: string, to: string, tries = 40) {
  for (let i = 1; ; i++) {
    try {
      return fs.renameSync(from, to);
    } catch (e) {
      if (i >= tries || !["EPERM", "EACCES", "EBUSY"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e;
      sleep(250);
    }
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** "first", "again" (an earlier start stopped half way), "now" (another start is doing it), or null (one tried and is open: it's left to a later start). */
function claim(file: string): "first" | "again" | "now" | null {
  try {
    fs.writeFileSync(file, String(process.pid), { flag: "wx" });
    return "first";
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
  }
  const pid = Number(fs.readFileSync(file, "utf8"));
  // (An old one can also be a number Windows has given to another program: then the next start does it.)
  if (pid && pid !== process.pid && alive(pid)) return Date.now() - fs.statSync(file).mtimeMs < 120_000 ? "now" : null;
  fs.writeFileSync(file, String(process.pid));
  return "again";
}

export function finishMove(tries?: number): boolean {
  const from = waitingDir();
  const ready = path.join(from, READY);
  if (!fs.existsSync(ready)) return false;
  const how = claim(path.join(from, CLAIM));
  if (!how) return false;
  if (how === "now") {
    // This start leaves again at the app's own lock, or carries on once everything is in place.
    for (let i = 0; i < 240 && fs.existsSync(ready); i++) sleep(250);
    return false;
  }
  const to = defaultDataDir();
  fs.mkdirSync(to, { recursive: true });
  const kept = `${to}.before-move-${Date.now()}`;
  const rest = path.join(from, "Conversations");
  // One by one, each in a single step: stopped half way, the next start carries on with the rest.
  // The settings first: they say that the first screens are done.
  const names = fs.existsSync(rest) ? fs.readdirSync(rest).sort((a, b) => Number(b === "settings.json") - Number(a === "settings.json")) : [];
  for (const name of names) {
    const dest = path.join(to, name);
    if (fs.existsSync(dest)) {
      fs.mkdirSync(kept, { recursive: true });
      rename(dest, path.join(kept, name), tries);
    }
    rename(path.join(rest, name), dest, tries);
  }
  fs.rmSync(ready, { force: true });
  fs.rmSync(from, { recursive: true, force: true });
  // Only what this app had made for its first screens: a move is offered before anything else is
  // done here. (After a try that stopped half way the app has been used: then it may be yours.)
  if (how === "first") fs.rmSync(kept, { recursive: true, force: true });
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
