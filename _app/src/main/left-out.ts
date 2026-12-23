// Chats on this PC you chose not to bring in (Figma "First run & projects", A2). They aren't
// listed here and the sync leaves them alone, until you bring them in after all. Kept beside the
// sync's own files, as the engine reads it too (leftOut in _sync/engine.mjs). Ids only: a chat you
// start later in the same folder is one of yours like any other.

import fs from "node:fs";
import path from "node:path";

export const LEFT_OUT = "left-out.json";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The ids in the file; null when nothing was ever chosen. */
export function readLeftOut(file: string): Set<string> | null {
  if (!fs.existsSync(file)) return null;
  // (A damaged one has a second copy beside it.)
  for (const f of [file, `${file}.bak`]) {
    try {
      const { ids } = JSON.parse(fs.readFileSync(f, "utf8")) as { ids?: unknown };
      if (Array.isArray(ids)) return new Set(ids.filter((x): x is string => typeof x === "string" && UUID.test(x)));
    } catch {}
  }
  return null;
}

export function writeLeftOut(file: string, ids: Iterable<string>) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const all = [...new Set(ids)];
  for (const f of [`${file}.bak`, file]) writeOne(f, all);
}

function writeOne(file: string, ids: string[]) {
  const tmp = `${file}.${process.pid}.tmp`;
  // On the disk before it takes the old one's place: after a power cut it must still say which chats.
  const fd = fs.openSync(tmp, "w");
  try {
    fs.writeSync(fd, JSON.stringify({ ids }, null, 2) + "\n");
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
}

/** These are wanted after all. */
export function bringBack(file: string, ids: Iterable<string>) {
  const left = readLeftOut(file);
  if (!left) return;
  for (const id of ids) left.delete(id);
  writeLeftOut(file, left);
}
