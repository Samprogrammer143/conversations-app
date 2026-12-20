// Images in the chat, read for the window: an image file a turn made or named, or one kept in
// the transcript. A file is read only when it is inside one of the places a chat's images
// come from (its folder, the temp folder, Codex's generated images), after following links,
// is a real image (by its first bytes) and is no bigger than 20 MB. It reaches the window as a
// data: URL, as the images you send do; nothing on the web is ever fetched.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { IMAGE_EXT, isInside, MAX_IMAGE_BYTES } from "../shared/inline-images";

export interface ShownImage {
  /** A data: URL. */
  src: string;
  /** The same picture reads the same here, wherever it was saved: shown once per turn. */
  digest: string;
}

/** What a file's first bytes say it is; null when it isn't an image the chat shows. */
export function sniffImage(buf: Buffer): "image/png" | "image/jpeg" | "image/gif" | "image/webp" | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 6 && /^GIF8[79]a$/.test(buf.toString("latin1", 0, 6))) return "image/gif";
  if (buf.length >= 12 && buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  return null;
}

const digestOf = (buf: Buffer) => createHash("sha1").update(buf).digest("hex").slice(0, 20);

function real(p: string): string | null {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return null;
  }
}

/**
 * The file `p` names, when the chat may show it: whole, an image by name, and (links followed)
 * inside one of `roots`. Returns its real path, or null.
 */
export function allowedImagePath(p: unknown, roots: (string | null | undefined)[]): string | null {
  if (typeof p !== "string" || !p || p.length > 4000 || !path.isAbsolute(p) || !IMAGE_EXT.test(p)) return null;
  const file = real(p);
  if (!file) return null;
  for (const root of roots) {
    if (!root || !path.isAbsolute(root)) continue;
    const r = real(root);
    if (r && isInside(file, r)) return file;
  }
  return null;
}

/** Makes a big picture smaller for its thumbnail (Electron's nativeImage in the app); null keeps it as it is. */
export type Shrink = (buf: Buffer, mediaType: string) => { buf: Buffer; mediaType: string } | null;

/** An image file for the window, or null when it may not be shown or isn't there. */
export async function readFileImage(p: unknown, roots: (string | null | undefined)[], shrink?: Shrink | null): Promise<ShownImage | null> {
  const file = allowedImagePath(p, roots);
  if (!file) return null;
  try {
    const st = await fs.promises.stat(file);
    if (!st.isFile() || st.size === 0 || st.size > MAX_IMAGE_BYTES) return null;
    const buf = await fs.promises.readFile(file);
    const type = sniffImage(buf);
    if (!type) return null;
    const small = shrink ? shrink(buf, type) : null;
    const out = small ?? { buf, mediaType: type };
    return { src: `data:${out.mediaType};base64,${out.buf.toString("base64")}`, digest: digestOf(buf) };
  } catch {
    return null;
  }
}

/** An image kept in the transcript (a data: URL from the index), with its digest. */
export function keptImage(dataUrl: string | null): ShownImage | null {
  if (!dataUrl) return null;
  const at = dataUrl.indexOf(",");
  if (at < 0) return null;
  return { src: dataUrl, digest: digestOf(Buffer.from(dataUrl.slice(at + 1), "base64")) };
}
