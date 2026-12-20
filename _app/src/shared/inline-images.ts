// Images in the chat: the image files a turn made or names, found in what it recorded (a
// Write of a .png, a command's output, a path in a reply, a markdown image), so the chat can
// show them under the step or the reply. Only text work here: nothing is read from disk.
// The main process decides later whether a path may be read (the chat's folder, the temp
// folder, Codex's generated images) and whether it is there.

/** The image files the chat shows: what a browser can draw without help. */
export const IMAGE_EXT = /\.(png|jpe?g|gif|webp)$/i;

/** The most images shown under one step or reply. */
export const MAX_IMAGES_PER_ITEM = 8;

/** The biggest image file the chat reads (20 MB). */
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

export function mediaTypeOf(p: string): "image/png" | "image/jpeg" | "image/gif" | "image/webp" | null {
  const m = IMAGE_EXT.exec(p);
  if (!m) return null;
  const ext = m[1].toLowerCase();
  return ext === "png" ? "image/png" : ext === "gif" ? "image/gif" : ext === "webp" ? "image/webp" : "image/jpeg";
}

const EXT = "(?:png|jpe?g|gif|webp)";
/** Where a path ends: not inside a longer name ("x.png.bak", "x.pngs"). */
const END = "(?!\\.?[A-Za-z0-9])";
// Characters a path can't have in running text: line breaks, quotes, angle brackets, pipes,
// wildcards (and a colon, past a drive letter, so one path never runs into the next).
const WIN_CHAR = "[^<>:\"|?*\\r\\n`']";
const PLAIN_CHAR = "[^\\s<>:\"|?*`'()\\[\\]{}]";
/** C:\Users\Sam\pigeon.png, C:/x/y.webp: may hold spaces (it ends at the first image ending). */
const WINDOWS = new RegExp(`(?<![A-Za-z0-9])[A-Za-z]:[\\\\/]${WIN_CHAR}*?\\.${EXT}${END}`, "gi");
/** \\server\share\x.png */
const UNC = new RegExp(`(?<![\\w\\\\])\\\\\\\\${WIN_CHAR}+?\\.${EXT}${END}`, "gi");
/** /tmp/x.png, ./out/x.png, out/x.png, x.png: no spaces (a POSIX path with spaces comes quoted). */
const PLAIN = new RegExp(`(?<![\\w.:/\\\\~@%-])${PLAIN_CHAR}*[\\w-]\\.${EXT}${END}`, "gi");
/** `C:\My Files\a b.png`, "out/a b.png": quoted whole, spaces and all. */
const QUOTED = new RegExp(`[\`"']([^\`"'\\r\\n<>|?*]+?\\.${EXT})[\`"']`, "gi");
/** ![alt](path) and ![alt](<path with spaces>) */
const MD_IMAGE = /!\[[^\]\r\n]*\]\(\s*(?:<([^>\r\n]+)>|([^)\s]+))(?:\s+["'][^"'\r\n]*["'])?\s*\)/g;

const isRemote = (s: string) => /^[a-z][a-z0-9+.-]*:\/\//i.test(s) && !/^file:/i.test(s);

/** file:///C:/x/y.png → C:/x/y.png; file:///tmp/y.png → /tmp/y.png. */
function fromFileUrl(s: string): string {
  if (!/^file:/i.test(s)) return s;
  let p = s.replace(/^file:(\/\/[^/]*)?/i, "");
  try {
    p = decodeURIComponent(p);
  } catch {}
  return /^\/[A-Za-z]:[\\/]/.test(p) ? p.slice(1) : p;
}

/**
 * The image paths a piece of text names, in the order it names them, each once: markdown
 * images, file:// links, quoted paths, Windows and POSIX paths, and relative ones. Web
 * addresses are left out (the chat never fetches them by itself).
 */
export function findImagePaths(text: string): string[] {
  if (!text || !/\.(png|jpe?g|gif|webp)/i.test(text)) return [];
  const found: { at: number; end: number; path: string }[] = [];
  const taken: [number, number][] = [];
  const overlaps = (a: number, b: number) => taken.some(([s, e]) => a < e && b > s);
  const add = (at: number, end: number, raw: string, mark = true) => {
    if (overlaps(at, end)) return;
    const p = fromFileUrl(raw.trim());
    if (mark) taken.push([at, end]);
    if (!p || isRemote(p) || !IMAGE_EXT.test(p)) return;
    found.push({ at, end, path: p });
  };
  for (const m of text.matchAll(MD_IMAGE)) add(m.index!, m.index! + m[0].length, (m[1] ?? m[2] ?? "").trim());
  // Web addresses: nothing inside one is a path.
  for (const m of text.matchAll(/\b[a-z][a-z0-9+.-]*:\/\/[^\s<>"'`)\]]+/gi)) {
    if (/^file:/i.test(m[0])) add(m.index!, m.index! + m[0].length, m[0]);
    else if (!overlaps(m.index!, m.index! + m[0].length)) taken.push([m.index!, m.index! + m[0].length]);
  }
  for (const m of text.matchAll(QUOTED)) {
    const inner = m[1];
    // Only a quoted path with a space needs the quotes; others are found plainly below.
    if (/\s/.test(inner)) add(m.index!, m.index! + m[0].length, inner);
  }
  // A Windows path with a space may have begun earlier in the sentence ("in C:\temp I made
  // out.png"): the text it covers can still hold a plain path of its own.
  for (const re of [WINDOWS, UNC]) for (const m of text.matchAll(re)) add(m.index!, m.index! + m[0].length, m[0], !/\s/.test(m[0]));
  for (const m of text.matchAll(PLAIN)) add(m.index!, m.index! + m[0].length, m[0]);
  found.sort((a, b) => a.at - b.at);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const f of found) {
    const k = f.path.replace(/\\/g, "/").toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(f.path);
  }
  return out;
}

const isWindowsPath = (p: string) => /^[A-Za-z]:[\\/]/.test(p) || p.startsWith("\\\\");

/** Joins and tidies a path the way its own system would ("..", ".", doubled separators). */
function normalise(p: string, windows: boolean): string {
  const sep = windows ? "\\" : "/";
  const s = windows ? p.replace(/\//g, "\\") : p;
  let head = "";
  let rest = s;
  if (windows && /^[A-Za-z]:\\/.test(s)) {
    head = `${s[0].toUpperCase()}:\\`;
    rest = s.slice(3);
  } else if (windows && s.startsWith("\\\\")) {
    head = "\\\\";
    rest = s.slice(2);
  } else if (!windows && s.startsWith("/")) {
    head = "/";
    rest = s.slice(1);
  }
  const parts: string[] = [];
  for (const part of rest.split(sep)) {
    if (!part || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return head + parts.join(sep);
}

/**
 * Where a path from a transcript points: as it is when whole, otherwise in the chat's folder
 * (the folder the step ran in). Null when it can't be placed (relative, with no folder).
 * Paths of either system are handled whatever this computer runs.
 */
export function resolveImagePath(raw: string, cwd: string | null | undefined): string | null {
  const p = raw.trim();
  if (!p || !IMAGE_EXT.test(p)) return null;
  if (isWindowsPath(p)) return normalise(p, true);
  if (p.startsWith("/")) return normalise(p, false);
  if (p.startsWith("~")) return null;
  if (!cwd) return null;
  const windows = isWindowsPath(cwd);
  return normalise(`${cwd}${windows ? "\\" : "/"}${p}`, windows);
}

/** One key per file whatever its spelling (case on Windows, either slash), for showing each once. */
export function imageKey(absPath: string): string {
  return isWindowsPath(absPath) ? absPath.replace(/\//g, "\\").toLowerCase() : absPath;
}

/** Is `p` inside `root` (or `root` itself)? Both whole paths; Windows ones compared without case. */
export function isInside(p: string, root: string): boolean {
  if (!p || !root) return false;
  const windows = isWindowsPath(root);
  if (windows !== isWindowsPath(p)) return false;
  const a = normalise(p, windows);
  const b = normalise(root, windows).replace(/[\\/]+$/, "");
  const sep = windows ? "\\" : "/";
  const [x, y] = windows ? [a.toLowerCase(), b.toLowerCase()] : [a, b];
  if (!y) return x.startsWith(sep);
  return x === y || x.startsWith(y + sep);
}
