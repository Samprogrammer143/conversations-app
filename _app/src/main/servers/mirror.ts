// A chat that works on a server has its transcript in two places: Claude Code's own on the server,
// and a copy here, which the chat list, search and sync read like any other chat's. Both only grow:
// what one has and the other lacks is added to it. (OpenAI's and Google's turns are written here
// by the app; Claude Code on the server gets them before it goes on with the chat.)

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** What the mirror asks of a server (helper.mjs has these). */
export interface Files {
  sizes(dir: string, prefix: string): Promise<{ rel: string; size: number }[]>;
  read(path: string, from: number, max: number): Promise<{ size: number; d: string }>;
  /** Adds to a file that is still `at` long; rejects with code "CHANGED" when it isn't. */
  add(path: string, at: number, d: string): Promise<{ size: number }>;
}

/** How far the two copies are the same: bytes there, bytes here. */
export interface Place {
  r: number;
  l: number;
}

const CHUNK = 2_000_000;
/** More than any chat has. A server that says more isn't believed. */
const MAX_FILES = 2000;
const MAX_BYTES = 512 * 1024 * 1024;

/** A name that is one plain step down, on Windows too (no "..", ":", "\", device or ending dot). */
const STEP = /^(?!(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$))[A-Za-z0-9_][\w.-]*(?<!\.)$/i;
const count = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

/** Of what a server says it has, what can be this chat's: its transcript, and its agents' logs in its own folder. */
function believable(list: unknown, id: string): Map<string, number> {
  const out = new Map<string, number>();
  if (!Array.isArray(list)) throw new Error("the server's list of files makes no sense");
  for (const f of list as { rel?: unknown; size?: unknown }[]) {
    const rel = f?.rel;
    if (typeof rel !== "string" || !count(f.size) || f.size > MAX_BYTES) continue;
    const steps = rel.split("/");
    if (rel !== `${id}.jsonl` && !(steps.length > 1 && steps.length < 9 && steps[0] === id && rel.endsWith(".jsonl") && rel.length < 400 && steps.every((s) => STEP.test(s)))) continue;
    out.set(rel, f.size);
    if (out.size >= MAX_FILES) break;
  }
  return out;
}

/**
 * The folder a line was written in, as the other side calls it. A chat synced from another PC of
 * yours has that PC's stand-in in it: its name says which folder on a server it stands for (`mark`).
 */
function moved(text: string, from: string, to: string, mark: string): string {
  const inFolder = (cwd: string) => cwd === from || (cwd.startsWith(from) && /[\\/]/.test(cwd[from.length] ?? ""));
  const other = new RegExp(`^.*[\\\\/]servers[\\\\/][0-9a-f]{8}[\\\\/]${mark}[\\\\/][^\\\\/]+ @ [^\\\\/]+`);
  const sep = to.includes("\\") ? "\\" : "/";
  return text.replace(/"cwd":"((?:[^"\\]|\\.)*)"/g, (whole, raw: string) => {
    let cwd: string;
    try {
      cwd = JSON.parse(`"${raw}"`);
    } catch {
      return whole;
    }
    const at = inFolder(cwd) ? from.length : (other.exec(cwd)?.[0].length ?? 0);
    return at ? `"cwd":${JSON.stringify(to + cwd.slice(at).replace(/[\\/]/g, sep))}` : whole;
  });
}

/** What a stand-in's folder is called after: the folder on the server it stands for, the same on every PC. */
export const standInMark = (remotePath: string) => crypto.createHash("sha1").update(remotePath).digest("hex").slice(0, 6);

/** What makes a line the same one in two copies: its id (its words may differ, redacted for sync), else all of it. */
function same(line: string): string {
  if (!line.includes('"uuid"')) return line;
  try {
    const j = JSON.parse(line) as { type?: unknown; uuid?: unknown };
    return typeof j.uuid === "string" ? `${j.type} ${j.uuid}` : line;
  } catch {
    return line;
  }
}
const split = (b: Buffer | string) => b.toString("utf8").split("\n").filter(Boolean);
const joined = (lines: string[]) => lines.map((x) => `${x}\n`).join("");

/** Everything up to and with the last line end. */
const whole = (b: Buffer) => b.subarray(0, b.lastIndexOf(0x0a) + 1);

export class Mirror {
  private running: Promise<void> | null = null;
  private again = false;

  constructor(
    private files: Files,
    /** The transcripts' folder on the server, and here. */
    readonly remoteDir: string,
    readonly localDir: string,
    /** The chat's folder on the server, and its stand-in here. */
    private remoteCwd: string,
    private localCwd: string,
    readonly id: string,
    private places: { get(key: string): Place | undefined; set(key: string, p: Place): void },
    /** The app wrote to the copy here. */
    private wrote: () => void = () => {},
  ) {
    // (A new chat's id is what the server says it is.)
    if (!/^[\w-]{1,100}$/.test(id)) throw new Error("that isn't a chat's id");
  }

  /** Both sides the same. One at a time; asked again meanwhile, it runs once more. */
  sync(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          this.again = false;
          await this.once();
        } while (this.again);
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  private async once() {
    const there = believable(await this.files.sizes(this.remoteDir, this.id), this.id);
    const main = `${this.id}.jsonl`;
    if (!there.has(main)) there.set(main, 0);
    // Its agents' logs only ever come from there.
    for (const [rel, size] of there) await this.file(rel, size, rel === main);
  }

  /** The folder of a file here, made if need be: it is really in the chats' folder, not in one a link leads to. */
  private folderOf(here: string) {
    const dir = path.dirname(here);
    fs.mkdirSync(this.localDir, { recursive: true });
    const root = fs.realpathSync.native(this.localDir);
    let at = this.localDir;
    for (const step of path.relative(this.localDir, dir).split(path.sep).filter(Boolean)) {
      at = path.join(at, step);
      if (!fs.existsSync(at)) fs.mkdirSync(at);
      const real = fs.realpathSync.native(at);
      if (!real.startsWith(root + path.sep) || fs.lstatSync(at).isSymbolicLink()) throw new Error("a link in the chats' folder leads elsewhere");
    }
    if (fs.lstatSync(here, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("a link in the chats' folder leads elsewhere");
  }

  private async piece(there: string, from: number, max: number): Promise<{ size: number; b: Buffer }> {
    const r = (await this.files.read(there, from, max)) as { size?: unknown; d?: unknown } | null;
    if (!count(r?.size) || r.size > MAX_BYTES || typeof r.d !== "string") throw new Error("the server's answer makes no sense");
    const b = Buffer.from(r.d, "base64");
    if (b.length > max) throw new Error("the server sent more than it was asked for");
    return { size: r.size, b };
  }

  private async file(rel: string, size: number, both: boolean) {
    const key = `${this.id}|${rel}`;
    const there = `${this.remoteDir}/${rel}`;
    const here = path.join(this.localDir, ...rel.split("/"));
    const local = () => {
      try {
        return fs.statSync(here).size;
      } catch {
        return 0;
      }
    };
    let p = this.places.get(key) ?? null;
    // Never seen, or one side isn't what it was (rewritten, deleted, an older copy put back).
    if (!p || size < p.r || local() < p.l) {
      if (!size) p = { r: 0, l: 0 };
      else if (!both || !local()) return this.fetchWhole(key, there, here, size);
      else return this.merge(key, there, here);
    }
    for (let round = 0; round < 200; round++) {
      const l = local();
      if (both && l > p.l) {
        // What only this side has goes there; what came there meanwhile is then taken after it.
        const from = p.r;
        let sent: number = p.l;
        let r: number = p.r;
        for (;;) {
          const add = whole(read(here, sent, local() - sent));
          if (!add.length) break;
          const out = Buffer.from(this.asThere(add.toString("utf8")));
          const now = await this.sizeOf(there);
          let extra = now > r ? await this.readRange(there, r, now) : Buffer.alloc(0);
          // What is new there may be what was sent before, when the word that it arrived got lost
          // (or this app went before it noted it): that isn't sent again, nor taken for theirs.
          // The same lines may have come here another way, too: from GitHub, in another order.
          const cutShort = extra.length > 0 && extra.length <= out.length && out.subarray(0, extra.length).equals(extra);
          let send = out.subarray(cutShort ? extra.length : 0);
          let gap: Buffer = Buffer.alloc(0);
          if (cutShort) extra = Buffer.alloc(0);
          else {
            gap = this.gap(extra, now);
            const theirs = split(Buffer.concat([extra, gap]));
            const mine = split(out);
            const [inTheirs, inMine] = [new Set(theirs.map(same)), new Set(mine.map(same))];
            const before = this.idsUpTo(here, sent, mine);
            send = Buffer.from(joined(mine.filter((x) => !inTheirs.has(same(x)) && !before.has(same(x)))));
            extra = Buffer.from(joined(theirs.filter((x) => !inMine.has(same(x)))));
          }
          r = await this.send(there, now, Buffer.concat([gap, send]));
          sent += add.length;
          // (Nothing is waited for from here to the end of this step: the two sizes belong together.)
          if (extra.length) {
            if (local() !== sent) throw new Error("the chat is being written on both sides");
            fs.appendFileSync(here, this.asHere(extra.toString("utf8")));
            this.wrote();
            sent = local();
          }
          p = { r, l: sent };
          this.places.set(key, p);
        }
        if (r > from) {
          size = Math.max(size, r);
          continue;
        }
      }
      if (size <= p.r) return;
      const got = await this.piece(there, p.r, CHUNK);
      const add = whole(got.b);
      if (!add.length) {
        if (got.size - p.r < CHUNK) return; // a line still being written
        // A line longer than a piece: the whole rest at once.
        const rest = await this.readRange(there, p.r, got.size);
        const lines = whole(rest);
        if (!lines.length) return;
        p = this.put(key, here, p, lines);
        continue;
      }
      if (both && local() !== l) continue; // written here meanwhile: that goes first
      p = this.put(key, here, p, add);
      size = got.size;
    }
  }

  private asHere(text: string) {
    return moved(text, this.remoteCwd, this.localCwd, standInMark(this.remoteCwd));
  }
  private asThere(text: string) {
    return moved(text, this.localCwd, this.remoteCwd, standInMark(this.remoteCwd));
  }

  /** Which of these lines the copy here had already in its first `upTo` bytes (both sides have those), by their ids. */
  private idsUpTo(here: string, upTo: number, lines: string[]): Set<string> {
    const ids = new Set(lines.map(same).filter((x) => !x.startsWith("{")));
    const out = new Set<string>();
    if (!ids.size || !upTo) return out;
    const uuids = new Set([...ids].map((id) => id.slice(id.indexOf(" ") + 1)));
    const head = read(here, 0, upTo);
    // (Once through it, however many are looked for: a long chat has a hundred megabytes.)
    const mark = '"uuid":"';
    for (let at = head.indexOf(mark); at >= 0; at = head.indexOf(mark, at + mark.length)) {
      const from = at + mark.length;
      const till = head.indexOf(0x22, from);
      if (till < 0 || !uuids.has(head.toString("utf8", from, till))) continue;
      // (Named in a line of its own, not in one that only mentions it.)
      const end = head.indexOf(0x0a, at);
      const id = same(head.toString("utf8", head.lastIndexOf(0x0a, at) + 1, end < 0 ? head.length : end));
      if (ids.has(id)) out.add(id);
    }
    return out;
  }

  /** How long the server's file was when it ended in the middle of a line. */
  private brokenAt = -1;
  /** What goes before a line added after `b`, the end of the server's file of `size`: a line end, when one there was never finished. */
  private gap(b: Buffer, size: number): Buffer {
    if (!b.length || b[b.length - 1] === 0x0a) return Buffer.alloc(0);
    // Being written just now, most likely: tried again later. Still the same then, it was cut off.
    if (this.brokenAt !== size) {
      this.brokenAt = size;
      throw new Error("a line is being written on the server");
    }
    return Buffer.from("\n");
  }

  /** Adds to the server's file, which is `r` long; gives its length then. */
  private async send(there: string, r: number, b: Buffer): Promise<number> {
    for (let at = 0; at < b.length; at += CHUNK) {
      const piece = b.subarray(at, at + CHUNK);
      const size = (await this.files.add(there, r, piece.toString("base64")))?.size;
      if (size !== r + piece.length) throw new Error("the chat is being written on the server");
      r = size;
    }
    return r;
  }

  /**
   * Nobody knows how far the two were the same: compared line by line. Each side gets the lines it
   * lacks, after its own (nothing said on either is ever thrown away, or there twice).
   */
  private async merge(key: string, there: string, here: string) {
    const now = await this.sizeOf(there);
    const theirs = await this.readRange(there, 0, now);
    if (theirs.length !== now) throw new Error("the chat is being written on the server");
    const l = fs.statSync(here).size;
    const mine = whole(read(here, 0, l));
    const a = split(this.asHere(whole(theirs).toString("utf8")));
    const b = split(this.asHere(mine.toString("utf8")));
    const [inA, inB] = [new Set(a.map(same)), new Set(b.map(same))];
    const [toThere, toHere] = [b.filter((x) => !inA.has(same(x))), a.filter((x) => !inB.has(same(x)))];
    if (!toThere.length && toHere.length) return this.fetchWhole(key, there, here, now); // (in the server's order)
    const out = Buffer.from(this.asThere(joined(toThere)));
    const r = out.length ? await this.send(there, now, Buffer.concat([this.gap(theirs, now), out])) : whole(theirs).length;
    if (fs.statSync(here).size !== l) throw new Error("the chat is being written on both sides");
    if (toHere.length) {
      this.folderOf(here);
      fs.appendFileSync(here, (mine.length < l ? "\n" : "") + joined(toHere));
      this.wrote();
    }
    // (A line cut off here stays as it is: nothing after it is the server's.)
    this.places.set(key, { r, l: toHere.length ? fs.statSync(here).size : mine.length });
  }

  private put(key: string, here: string, p: Place, lines: Buffer): Place {
    this.folderOf(here);
    fs.appendFileSync(here, this.asHere(lines.toString("utf8")));
    this.wrote();
    const next = { r: p.r + lines.length, l: fs.statSync(here).size };
    this.places.set(key, next);
    return next;
  }

  /** How long it is there now; 0 when it isn't there. (Any other trouble is trouble: a file taken for empty would be sent again.) */
  private async sizeOf(there: string): Promise<number> {
    try {
      return (await this.piece(there, 0, 0)).size;
    } catch (e) {
      if ((e as { code?: string }).code === "ENOENT") return 0;
      throw e;
    }
  }

  private async readRange(there: string, from: number, to: number): Promise<Buffer> {
    const parts: Buffer[] = [];
    for (let at = from; at < to; ) {
      const { b } = await this.piece(there, at, Math.min(CHUNK, to - at));
      if (!b.length) break;
      parts.push(b);
      at += b.length;
    }
    return Buffer.concat(parts);
  }

  /** The server's file as it is, in place of the one here. */
  private async fetchWhole(key: string, there: string, here: string, size: number) {
    const b = whole(await this.readRange(there, 0, size));
    if (!b.length) return;
    this.folderOf(here);
    const tmp = `${here}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, this.asHere(b.toString("utf8")));
    fs.renameSync(tmp, here);
    this.wrote();
    this.places.set(key, { r: b.length, l: fs.statSync(here).size });
  }
}


function read(file: string, from: number, max: number): Buffer {
  const fd = fs.openSync(file, "r");
  try {
    const b = Buffer.alloc(max);
    return b.subarray(0, fs.readSync(fd, b, 0, max, from));
  } finally {
    fs.closeSync(fd);
  }
}
