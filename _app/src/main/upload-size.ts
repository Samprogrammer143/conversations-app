// About how much some chats add to GitHub, before any of them goes up. Reading gigabytes to say so
// would take minutes: a few pieces from all over them are read and packed as git would, and that
// goes for the rest. Nothing is kept of what is read.

import fsp from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { deflate } from "node:zlib";
import type { UploadSize } from "../shared/upload-size";

const pack = promisify(deflate);
const PIECE = 256 * 1024;
const PIECES = 32;
/** A picture's or document's data: a long run of base64. (Packed, it takes three quarters.) */
const DATA = /[A-Za-z0-9+/]{1024,}={0,2}/g;
const PICTURE_FILE = /\.(png|jpe?g|gif|webp|bmp|tiff?|heic|heif|avif|ico|pdf)$/i;

export interface Sized {
  file: string;
  bytes: number;
}

/** What these files come to: their text and their pictures, both packed. */
export async function packedSize(files: Sized[], pieces = PIECES): Promise<{ text: number; pictures: number }> {
  const out = { text: 0, pictures: 0 };
  const rest: Sized[] = [];
  for (const f of files) {
    if (PICTURE_FILE.test(f.file)) out.pictures += f.bytes;
    else if (f.bytes > 0) rest.push(f);
  }
  const total = rest.reduce((n, f) => n + f.bytes, 0);
  if (!total) return out;
  // Pieces evenly over all of them, one after another: all of it when there is little.
  const all = total <= pieces * PIECE;
  let read = 0;
  let text = 0;
  let pictures = 0;
  let start = 0; // of this file, among all of them
  let next = 0; // where the next piece begins
  const step = all ? PIECE : total / pieces;
  for (const f of rest) {
    const fh = next < start + f.bytes ? await fsp.open(f.file, "r").catch(() => null) : null;
    try {
      for (; next < start + f.bytes; next = all ? Math.min(next + step, start + f.bytes) : next + step) {
        if (!fh) continue;
        const b = Buffer.alloc(Math.min(PIECE, Math.ceil(start + f.bytes - next)));
        const { bytesRead } = await fh.read(b, 0, b.length, Math.floor(next - start)).catch(() => ({ bytesRead: 0 }));
        if (!bytesRead) continue;
        const raw = b.toString("latin1", 0, bytesRead);
        const bare = raw.replace(DATA, "");
        read += bytesRead;
        pictures += (raw.length - bare.length) * 0.75;
        if (bare.length) text += (await pack(Buffer.from(bare, "latin1"))).length;
      }
    } finally {
      await fh?.close().catch(() => {});
    }
    start += f.bytes;
  }
  if (!read) return { text: out.text + total, pictures: out.pictures };
  return { text: out.text + (text / read) * total, pictures: out.pictures + (pictures / read) * total };
}

async function filesIn(dir: string): Promise<Sized[]> {
  const out: Sized[] = [];
  for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const at = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await filesIn(at)));
    else if (e.isFile()) out.push({ file: at, bytes: (await fsp.stat(at).catch(() => null))?.size ?? 0 });
  }
  return out;
}

/** Claude Code chats: their transcripts, and what is in each one's own folder. */
export async function claudeSize(transcripts: string[]): Promise<UploadSize> {
  const chats: Sized[] = [];
  const logs: Sized[] = [];
  for (const file of transcripts) {
    chats.push({ file, bytes: (await fsp.stat(file).catch(() => null))?.size ?? 0 });
    logs.push(...(await filesIn(file.replace(/\.jsonl$/, ""))));
  }
  const [a, b] = [await packedSize(chats), await packedSize(logs)];
  return { text: a.text, pictures: a.pictures, logs: b.text, logPictures: b.pictures };
}

/** Codex sessions: at most this. (Pictures don't come over, nor does much of what a session file has; one kept packed is counted as it is.) */
export async function codexSize(files: string[]): Promise<UploadSize> {
  const list = await Promise.all(files.map(async (file) => ({ file, bytes: (await fsp.stat(file).catch(() => null))?.size ?? 0 })));
  const { text } = await packedSize(list.filter((f) => !/\.zst$/i.test(f.file)));
  return { text: text + list.filter((f) => /\.zst$/i.test(f.file)).reduce((n, f) => n + f.bytes, 0), pictures: 0, logs: 0, logPictures: 0 };
}
