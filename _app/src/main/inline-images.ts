// Images in the chat, read for the window: an image file a turn made or named, or one kept in
// the transcript. A file is read only when its path is a plain local one (never a network or
// device path: those are refused before anything touches the disk), it is inside one of the
// places a chat's images come from (the chat's own folders, Codex's generated images) both as
// written and once links are followed, it is a real image (by its first bytes) and no bigger
// than 20 MB. The window gets a thumbnail (2 MB at most) as a data: URL, as the images you send
// are shown, and the whole picture only when it is opened. Nothing on the web is ever fetched.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { IMAGE_EXT, isInside, MAX_IMAGE_BYTES, normalisePath } from "../shared/inline-images";

export interface ShownImage {
  /** A data: URL; empty when no thumbnail could be made (the window shows the file's name). */
  src: string;
  /** The same picture reads the same here, wherever it was saved: shown once per turn. */
  digest: string;
}

/** The biggest thumbnail sent to the window. */
export const MAX_THUMB_BYTES = 2 * 1024 * 1024;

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
 * The places a chat's images may be read from: the chat's project folder and its own copy, the
 * folder it ran in only when that is inside a folder the app knows (a transcript says where it
 * ran, and a transcript can be edited or synced from anywhere), and Codex's generated images.
 */
export function chatImageRoots(c: { projectFolder?: string | null; ownCopy?: string | null; cwd?: string | null; knownFolders: (string | null | undefined)[]; codexHome?: string | null }): string[] {
  const trusted = [c.projectFolder, c.ownCopy].filter((f): f is string => !!f && !!normalisePath(f));
  const known = [...trusted, ...c.knownFolders.filter((f): f is string => !!f && !!normalisePath(f))];
  const out = [...trusted];
  if (c.cwd && normalisePath(c.cwd) && known.some((k) => isInside(c.cwd!, k))) out.push(c.cwd);
  if (c.codexHome && normalisePath(c.codexHome)) out.push(path.join(c.codexHome, "generated_images"));
  return [...new Set(out)];
}

/**
 * The file `p` names, when the chat may show it, as its real path; null otherwise. In order:
 * a plain local, whole path to an image by name (no disk yet); inside a root as written; then,
 * links followed, inside a root's real folder.
 */
export function allowedImagePath(p: unknown, roots: (string | null | undefined)[]): string | null {
  if (typeof p !== "string" || !p || p.length > 4000 || !IMAGE_EXT.test(p) || !normalisePath(p) || !path.isAbsolute(p)) return null;
  const safeRoots = roots.filter((r): r is string => !!r && !!normalisePath(r) && path.isAbsolute(r));
  // A root as written and as it really is (Windows' short names: C:\Users\SAMCAN~1).
  const rootForms = safeRoots.map((r) => ({ given: r, real: real(r) }));
  if (!rootForms.some((r) => isInside(p, r.given) || (r.real && isInside(p, r.real)))) return null;
  const file = real(p);
  if (!file || !normalisePath(file)) return null;
  return rootForms.some((r) => r.real && isInside(file, r.real)) ? file : null;
}

/** A thumbnail for a picture (Electron's nativeImage in the app): small enough to send, or null when none can be made. */
export type Thumbnail = (buf: Buffer, mediaType: string, file: string | null) => Promise<{ buf: Buffer; mediaType: string } | null>;

/** An image file for the window (a thumbnail when `thumbnail` is given), or null when it may not be shown or isn't there. */
export async function readFileImage(p: unknown, roots: (string | null | undefined)[], thumbnail?: Thumbnail | null): Promise<ShownImage | null> {
  const file = allowedImagePath(p, roots);
  if (!file) return null;
  let fh: fs.promises.FileHandle | null = null;
  try {
    // One open: the size and the bytes come from the handle, and the handle must be the file
    // at the checked path (nothing swapped in between).
    fh = await fs.promises.open(file, "r");
    const st = await fh.stat();
    if (!st.isFile() || st.size === 0 || st.size > MAX_IMAGE_BYTES) return null;
    const again = real(file);
    if (!again || again !== file) return null;
    const there = fs.statSync(again);
    if (there.ino !== st.ino || there.dev !== st.dev) return null;
    const buf = Buffer.alloc(st.size);
    let at = 0;
    while (at < st.size) {
      const { bytesRead } = await fh.read(buf, at, st.size - at, at);
      if (!bytesRead) break;
      at += bytesRead;
    }
    if (at !== st.size) return null;
    const type = sniffImage(buf);
    if (!type) return null;
    const digest = digestOf(buf);
    if (!thumbnail) return { src: `data:${type};base64,${buf.toString("base64")}`, digest };
    const small = await thumbnail(buf, type, file).catch(() => null);
    return { src: small && small.buf.length <= MAX_THUMB_BYTES ? `data:${small.mediaType};base64,${small.buf.toString("base64")}` : "", digest };
  } catch {
    return null;
  } finally {
    await fh?.close().catch(() => {});
  }
}

/** An image kept in the transcript (a data: URL from the index), with its digest; a thumbnail when `thumbnail` is given. */
export async function keptImage(dataUrl: string | null, thumbnail?: Thumbnail | null): Promise<ShownImage | null> {
  if (!dataUrl) return null;
  const m = /^data:([^;,]+);base64,/.exec(dataUrl);
  if (!m) return null;
  const buf = Buffer.from(dataUrl.slice(m[0].length), "base64");
  const digest = digestOf(buf);
  if (!thumbnail) return { src: dataUrl, digest };
  const small = await thumbnail(buf, m[1], null).catch(() => null);
  return { src: small && small.buf.length <= MAX_THUMB_BYTES ? `data:${small.mediaType};base64,${small.buf.toString("base64")}` : "", digest };
}
