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
import { IMAGE_EXT, isInside, isSafeLocalPath, MAX_IMAGE_BYTES, normalisePath } from "../shared/inline-images";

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
 * Does every link (symbolic link or junction) on the way from a root down to `p` lead to a plain
 * local place inside the roots? Each step is looked at with lstat and readlink only, so a link
 * to \\host\share is refused without the share ever being opened. A link that stays inside is
 * followed and the rest of the way is walked from where it leads (16 links at most).
 */
export function linksStayInside(p: string, roots: string[]): boolean {
  let at = normalisePath(p);
  for (let hops = 0; at && hops <= 16; hops++) {
    const root = roots.map((r) => normalisePath(r)).filter((r): r is string => !!r && isInside(at!, r)).sort((a, b) => b.length - a.length)[0];
    if (!root) return false;
    const rest = path.relative(root, at).split(/[\\/]/).filter(Boolean);
    let cur = root;
    let followed: string | null = null;
    for (let i = 0; i < rest.length; i++) {
      cur = path.join(cur, rest[i]);
      let st: fs.Stats;
      try {
        st = fs.lstatSync(cur);
      } catch {
        return false;
      }
      if (!st.isSymbolicLink()) continue;
      let target: string;
      try {
        target = fs.readlinkSync(cur);
      } catch {
        return false;
      }
      // (Windows writes a junction's target as \\?\C:\..., which is still a local path.)
      target = target.replace(/^\\\\\?\\(?=[A-Za-z]:\\)/, "");
      if (!isSafeLocalPath(target)) return false;
      const whole = path.isAbsolute(target) ? target : path.join(path.dirname(cur), target);
      if (!normalisePath(whole) || !roots.some((r) => isInside(whole, r))) return false;
      followed = path.join(whole, ...rest.slice(i + 1));
      break;
    }
    if (!followed) return true;
    at = normalisePath(followed);
  }
  return false;
}

/** A picture's size from its header, without decoding it; null when the header can't be read. */
export function imageSize(buf: Buffer): { width: number; height: number } | null {
  try {
    const type = sniffImage(buf);
    if (type === "image/png" && buf.length >= 24) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    if (type === "image/gif" && buf.length >= 10) return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
    if (type === "image/webp" && buf.length >= 30) {
      const chunk = buf.toString("latin1", 12, 16);
      if (chunk === "VP8 ") return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
      if (chunk === "VP8L") {
        const b = buf.readUInt32LE(21);
        return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
      }
      if (chunk === "VP8X") return { width: buf.readUIntLE(24, 3) + 1, height: buf.readUIntLE(27, 3) + 1 };
      return null;
    }
    if (type === "image/jpeg") {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) return null;
        const marker = buf[i + 1];
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
          i += 2;
          continue;
        }
        const len = buf.readUInt16BE(i + 2);
        // Start of frame (not DHT, JPG or DAC).
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
        i += 2 + len;
      }
    }
  } catch {}
  return null;
}

/** The biggest picture the app decodes: 12,000 px a side, 80 megapixels. */
export const MAX_SIDE = 12_000;
export const MAX_PIXELS = 80_000_000;

/** Is it safe to decode (its header says a size within the limits)? */
export function decodable(buf: Buffer): boolean {
  const s = imageSize(buf);
  return !!s && s.width > 0 && s.height > 0 && s.width <= MAX_SIDE && s.height <= MAX_SIDE && s.width * s.height <= MAX_PIXELS;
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
  // Links inside a root are followed only to where they may lead (realpath would follow one to
  // a network share before anything could check it).
  if (!linksStayInside(p, rootForms.flatMap((r) => [r.given, r.real]).filter((r): r is string => !!r))) return null;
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
    // Too big to decode safely (its header says so), or no readable size: its name only.
    if (!decodable(buf)) return { src: "", digest };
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
  if (!decodable(buf)) return { src: "", digest };
  if (!thumbnail) return { src: dataUrl, digest };
  const small = await thumbnail(buf, m[1], null).catch(() => null);
  return { src: small && small.buf.length <= MAX_THUMB_BYTES ? `data:${small.mediaType};base64,${small.buf.toString("base64")}` : "", digest };
}
