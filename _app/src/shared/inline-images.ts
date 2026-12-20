// Images in the chat: the image files a turn made or names, found in what it recorded (a
// Write of a .png, a command's output, a path in a reply, a markdown image), so the chat can
// show them under the step or the reply. Only text work here: nothing is read from disk.
// The main process decides later whether a path may be read (the chat's folder, Codex's
// generated images) and whether it is there.

/** The image files the chat shows: what a browser can draw without help. */
export const IMAGE_EXT = /\.(png|jpe?g|gif|webp)$/i;

/** The most images shown under one step or reply. */
export const MAX_IMAGES_PER_ITEM = 8;

/** The biggest image file the chat reads (20 MB). */
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

/** The most text looked through for paths (64 KB), and the longest line (longer ones are cut). */
export const MAX_SCAN_CHARS = 64 * 1024;
export const MAX_SCAN_LINE = 2000;

export function mediaTypeOf(p: string): "image/png" | "image/jpeg" | "image/gif" | "image/webp" | null {
  const m = IMAGE_EXT.exec(p);
  if (!m) return null;
  const ext = m[1].toLowerCase();
  return ext === "png" ? "image/png" : ext === "gif" ? "image/gif" : ext === "webp" ? "image/webp" : "image/jpeg";
}

const EXT = "(?:png|jpe?g|gif|webp)";
/** Where a path ends: not inside a longer name ("x.png.bak", "x.pngs") or a stream ("x.png:evil"). */
const END = "(?!\\.?[A-Za-z0-9]|:\\w)";
const PLAIN_CHAR = "[^\\s<>:\"|?*`'()\\[\\]{}]";
/** C:\Users\Sam\pigeon.png, C:/x/y.webp: no spaces (one with spaces comes quoted, or ends a line, below). */
const WINDOWS = new RegExp(`(?<![A-Za-z0-9])[A-Za-z]:[\\\\/]${PLAIN_CHAR}*?\\.${EXT}${END}`, "gi");
/**
 * A Windows path with spaces, unquoted, only where a program says where it saved something:
 * after "to", "at", "as", "into", ":" or "=", running to the end of the line ("Saved the image
 * to C:\Users\Sam Can\a.png"). Not after other words: "in C:\temp I made out.png" is not a path.
 */
const WINDOWS_LINE = new RegExp(`(?<=(?:^|\\b(?:to|at|as|into)\\s+|[:=]\\s*))[A-Za-z]:[\\\\/][^<>:"|?*\\r\\n\`']*?\\.${EXT}(?=[.,;!)]?[ \\t]*$)`, "gim");
/** /tmp/x.png, ./out/x.png, out/x.png, x.png: no spaces (a POSIX path with spaces comes quoted). */
const PLAIN = new RegExp(`(?<![\\w.:/\\\\~@%-])${PLAIN_CHAR}*[\\w-]\\.${EXT}${END}`, "gi");
/** `C:\My Files\a b.png`, "out/a b.png": quoted whole, spaces and all. */
const QUOTED = new RegExp(`[\`"']([^\`"'\\r\\n<>|?*]+?\\.${EXT})[\`"']`, "gi");
/** ![alt](path) and ![alt](<path with spaces>) */
const MD_IMAGE = /!\[[^\]\r\n]*\]\(\s*(?:<([^>\r\n]+)>|([^)\s]+))(?:\s+["'][^"'\r\n]*["'])?\s*\)/g;

const isRemote = (s: string) => /^[a-z][a-z0-9+.-]*:\/\//i.test(s) && !/^file:/i.test(s);

/** file:///C:/x/y.png → C:/x/y.png; file:///tmp/y.png → /tmp/y.png (a file:// URL with a host is a network path: dropped). */
function fromFileUrl(s: string): string {
  if (!/^file:/i.test(s)) return s;
  const host = /^file:\/\/([^/]*)/i.exec(s)?.[1] ?? "";
  if (host && host.toLowerCase() !== "localhost") return "";
  let p = s.replace(/^file:(\/\/[^/]*)?/i, "");
  try {
    p = decodeURIComponent(p);
  } catch {}
  return /^\/[A-Za-z]:[\\/]/.test(p) ? p.slice(1) : p;
}

/** Text cut to what is looked through: 64 KB at most, each line 2,000 characters at most. */
export function scanText(text: string): string {
  if (!text) return "";
  return text
    .slice(0, MAX_SCAN_CHARS)
    .split("\n")
    .map((l) => (l.length > MAX_SCAN_LINE ? l.slice(0, MAX_SCAN_LINE) : l))
    .join("\n");
}

/**
 * The image paths a piece of text names, in the order it names them, each once: markdown
 * images, file:// links, quoted paths, Windows and POSIX paths, and relative ones. Web
 * addresses and network paths are left out (the chat never fetches them by itself).
 */
export function findImagePaths(input: string): string[] {
  const text = scanText(input);
  if (!text || !/\.(png|jpe?g|gif|webp)/i.test(text)) return [];
  const found: { at: number; path: string }[] = [];
  const taken: [number, number][] = [];
  const overlaps = (a: number, b: number) => taken.some(([s, e]) => a < e && b > s);
  const add = (at: number, end: number, raw: string) => {
    if (overlaps(at, end)) return;
    taken.push([at, end]);
    const p = fromFileUrl(raw.trim());
    // (Nor one from a drive's top, "\x.png": part of a network or device path, or no place of its own.)
    if (!p || isRemote(p) || !IMAGE_EXT.test(p) || !isSafeLocalPath(p) || p.startsWith("\\")) return;
    found.push({ at, path: p });
  };
  for (const m of text.matchAll(MD_IMAGE)) add(m.index!, m.index! + m[0].length, (m[1] ?? m[2] ?? "").trim());
  // Web addresses: nothing inside one is a path.
  for (const m of text.matchAll(/\b[a-z][a-z0-9+.-]*:\/\/[^\s<>"'`)\]]+/gi)) {
    if (/^file:/i.test(m[0])) add(m.index!, m.index! + m[0].length, m[0]);
    else if (!overlaps(m.index!, m.index! + m[0].length)) taken.push([m.index!, m.index! + m[0].length]);
  }
  for (const m of text.matchAll(QUOTED)) {
    // Only a quoted path with a space needs the quotes; others are found plainly below.
    if (/\s/.test(m[1])) add(m.index!, m.index! + m[0].length, m[1]);
  }
  for (const re of [WINDOWS_LINE, WINDOWS, PLAIN]) for (const m of text.matchAll(re)) add(m.index!, m.index! + m[0].length, m[0]);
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

/** An output line saying a file was made ("Saved x.png", "Wrote to …", "Created …"), not a listing. */
const MADE_LINE = /\b(?:sav(?:e|ed|ing)|wr(?:ote|itten|ite|iting)|creat(?:e|ed|ing)|generat(?:e|ed|ing)|export(?:ed|ing)?|render(?:ed|ing)?|output|made|copied|moved|downloaded)\b/i;

/**
 * The images a command plausibly wrote: those named in the command itself, and in lines of its
 * output that say something was saved, written or made. A listing (ls, dir, find) names files
 * without making them, so its other lines are left out.
 */
export function findWrittenImagePaths(command: string, output: string): string[] {
  const made = scanText(output)
    .split("\n")
    .filter((l) => MADE_LINE.test(l))
    .join("\n");
  const out: string[] = [];
  for (const p of [...findImagePaths(command), ...findImagePaths(made)]) if (!out.some((q) => q.replace(/\\/g, "/").toLowerCase() === p.replace(/\\/g, "/").toLowerCase())) out.push(p);
  return out;
}

const isWindowsPath = (p: string) => /^[A-Za-z]:[\\/]/.test(p);
/** Windows' device names: a file by one of these names is a device, whatever its extension. */
const DEVICE = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$|clock\$)$/i;

/**
 * May this path be looked at at all? Never a network or device path (\\server\share, //host,
 * \\?\, \\.\pipe), a device name (CON, NUL, COM1), a stream (a.png:x) or one with a NUL.
 * Checked before anything touches the disk.
 */
export function isSafeLocalPath(p: string): boolean {
  if (!p || p.includes("\0")) return false;
  if (/^[\\/]{2}/.test(p)) return false;
  // A colon only as a drive letter's.
  if (p.indexOf(":", isWindowsPath(p) ? 2 : 0) >= 0) return false;
  for (const part of p.split(/[\\/]/)) {
    const name = part.split(".")[0].trim();
    if (DEVICE.test(name)) return false;
  }
  return true;
}

/** Joins and tidies a path the way its own system would ("..", ".", doubled separators). */
function normalise(p: string, windows: boolean): string {
  const sep = windows ? "\\" : "/";
  const s = windows ? p.replace(/\//g, "\\") : p;
  let head = "";
  let rest = s;
  if (windows && /^[A-Za-z]:\\/.test(s)) {
    head = `${s[0].toUpperCase()}:\\`;
    rest = s.slice(3);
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

/** A whole path tidied for comparing (null when it isn't one that may be looked at). */
export function normalisePath(p: string): string | null {
  if (!isSafeLocalPath(p)) return null;
  if (isWindowsPath(p)) return normalise(p, true);
  if (p.startsWith("/") && !p.startsWith("\\")) return normalise(p, false);
  return null;
}

/**
 * Where a path from a transcript points: as it is when whole, otherwise in the chat's folder
 * (the folder the step ran in). Null when it can't be placed (relative, with no folder) or
 * may not be looked at (network and device paths). Paths of either system are handled
 * whatever this computer runs.
 */
export function resolveImagePath(raw: string, cwd: string | null | undefined): string | null {
  const p = raw.trim();
  if (!p || !IMAGE_EXT.test(p) || !isSafeLocalPath(p)) return null;
  if (isWindowsPath(p)) return normalise(p, true);
  if (p.startsWith("/")) return normalise(p, false);
  // \x.png (the drive's top), ~/x.png: not placed.
  if (p.startsWith("\\") || p.startsWith("~")) return null;
  if (!cwd || !normalisePath(cwd)) return null;
  const windows = isWindowsPath(cwd);
  return normalise(`${cwd}${windows ? "\\" : "/"}${p}`, windows);
}

/** One key per file whatever its spelling (case on Windows, either slash), for showing each once. */
export function imageKey(absPath: string): string {
  return isWindowsPath(absPath) ? absPath.replace(/\//g, "\\").toLowerCase() : absPath;
}

/** Is `p` inside `root` (or `root` itself)? Both whole, local paths; Windows ones compared without case. */
export function isInside(p: string, root: string): boolean {
  const a = p ? normalisePath(p) : null;
  const r = root ? normalisePath(root) : null;
  if (!a || !r) return false;
  const windows = isWindowsPath(r);
  if (windows !== isWindowsPath(a)) return false;
  const b = r.replace(/[\\/]+$/, "");
  const sep = windows ? "\\" : "/";
  const [x, y] = windows ? [a.toLowerCase(), b.toLowerCase()] : [a, b];
  if (!y) return x.startsWith(sep);
  return x === y || x.startsWith(y + sep);
}
