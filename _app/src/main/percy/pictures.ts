// The pictures you send Percy: files in this workspace's folder on this PC (percy/img), one each,
// named by its id. They never go into his memory (which is written whole at every change) and
// never leave this PC: another PC, or your phone, shows that there were some.

import fs from "node:fs";
import path from "node:path";
import type { ImageRef } from "../../percy/types";
import type { PicturePort } from "./ports";

const EXT: Record<ImageRef["mediaType"], string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };
/** An id as the app makes them: nothing in it can lead out of the folder. */
export const isPictureId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
/** As much as one may be, as a file (5 MB as base64). */
const MAX_BYTES = Math.ceil((5 * 1024 * 1024 * 3) / 4);

export function pictureFiles(dir: string, log: (text: string) => void): PicturePort {
  const fileOf = (ref: ImageRef) => (isPictureId(ref.id) && EXT[ref.mediaType] ? path.join(dir, `${ref.id}.${EXT[ref.mediaType]}`) : null);
  return {
    save(ref, data) {
      const f = fileOf(ref);
      if (!f) return false;
      try {
        const bytes = Buffer.from(data, "base64");
        if (!bytes.length || bytes.length > MAX_BYTES) return false;
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(f, bytes);
        return true;
      } catch (e) {
        log(`a picture couldn't be kept: ${(e as Error).message}`);
        return false;
      }
    },
    load(ref) {
      const f = fileOf(ref);
      try {
        if (!f || fs.statSync(f).size > MAX_BYTES) return null;
        return { name: ref.name, mediaType: ref.mediaType, data: fs.readFileSync(f).toString("base64") };
      } catch {
        return null;
      }
    },
    keep(ids) {
      let names: string[] = [];
      try {
        names = fs.readdirSync(dir);
      } catch {}
      for (const n of names) {
        if (ids.has(n.replace(/\.[a-z]+$/, ""))) continue;
        try {
          fs.rmSync(path.join(dir, n), { force: true });
        } catch {}
      }
    },
  };
}
