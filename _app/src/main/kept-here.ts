// Chats brought in with "Keep on this PC for now": listed like any other, and never uploaded by
// themselves until you send them to GitHub (Settings > Sync). Kept beside the sync's own files, as
// the engine reads it too (KEPT_HERE_PATH in _sync/engine.mjs), in the same form as left-out.json.

import fs from "node:fs";
import path from "node:path";
import { readLeftOut, writeLeftOut } from "./left-out";

export const KEPT_HERE = "kept-here.json";
const fileIn = (syncHome: string) => path.join(syncHome, KEPT_HERE);

/** The ids (in lower case); null when the list is there and can't be read. */
export function keptHere(syncHome: string): Set<string> | null {
  const file = fileIn(syncHome);
  const ids = readLeftOut(file);
  if (ids) return new Set([...ids].map((x) => x.toLowerCase()));
  return fs.existsSync(file) || fs.existsSync(`${file}.bak`) ? null : new Set();
}

export function keepHere(syncHome: string, ids: Iterable<string>) {
  const kept = keptHere(syncHome);
  if (!kept) throw new Error("The list of chats kept on this PC can't be read, so nothing was brought over.");
  writeLeftOut(fileIn(syncHome), [...kept, ...[...ids].map((x) => x.toLowerCase())]);
}
