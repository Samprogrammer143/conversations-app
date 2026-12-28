// Very big files, any size (Figma P5b): cut in pieces of 32 MB, each locked with a key of its own
// and put beside your private repository as a release's file. What's up is written down piece by
// piece, so a dropped line costs one of them; a piece that hasn't changed is never sent twice. On
// the other PC they're put together beside the file's place, checked whole, and only then switched.

import fs from "node:fs";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { Changed } from "./classify";
import { type GitHub, type Repo, slowedDown } from "./repos";
import { newName, seal, unseal } from "./store";

export const PIECE = 32 * 1024 * 1024;
/** GitHub takes 1000 files in a release. */
const IN_RELEASE = 900;

/** How long to wait after a piece that failed (longer each time). */
export const tries = { pauseMs: 500 };

export interface Piece {
  /** GitHub's number for it. */
  a: number;
  n: number;
  /** The SHA-256 of what's in it. */
  h: string;
  k: string;
}
export interface Releases {
  /** The release that takes the next pieces, and how many it has. */
  get(): Promise<{ id: number; count: number } | null>;
  set(r: { id: number; count: number }): Promise<void>;
}
export class PieceError extends Error {
  constructor(
    message: string,
    /** Worth trying again by itself, after this long. */
    readonly again: number | null = 5 * 60_000,
  ) {
    super(message);
  }
}

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const belongs = (h: string, n: number) => `piece|${h}|${n}`;
const breathe = () => new Promise<void>((r) => setImmediate(r));

async function newRelease(gh: GitHub, repo: Repo): Promise<number> {
  const tag = `pieces-${newName().slice(0, 12)}`;
  const a = await gh.request("POST", `/repos/${repo.name}/releases`, { json: { tag_name: tag, name: tag, body: "Locked files, kept by Pigeon.", prerelease: true } });
  const id = (a.json as { id?: number } | null)?.id;
  if (a.status === 201 && typeof id === "number") return id;
  throw new PieceError("GitHub couldn’t make room for a big file.", slowedDown(a) ?? 10 * 60_000);
}

/**
 * Sends one file's pieces. `had`: those of its version before; `done`: those already up from a try
 * that was cut off (by place). Each new one is told to `up` as soon as GitHub has it.
 */
export async function sendPieces(a: {
  gh: GitHub;
  repo: Repo;
  releases: Releases;
  file: string;
  size: number;
  mtimeMs: number;
  /** Git's id for the whole file, as it was when it was looked at. */
  hash: string;
  had: Piece[];
  done: Record<number, Piece>;
  up: (i: number, p: Piece) => void;
  told?: (bytes: number) => void;
  signal?: AbortSignal;
}): Promise<Piece[]> {
  const known = new Map([...a.had, ...Object.values(a.done)].map((p) => [p.h, p]));
  const out: Piece[] = [];
  const whole = createHash("sha1").update(`blob ${a.size}\0`);
  const f = await fs.promises.open(a.file, "r");
  try {
    for (let i = 0, at = 0; at < a.size || (i === 0 && a.size === 0); i++) {
      if (a.signal?.aborted) throw new PieceError("Stopped.", null);
      const n = Math.min(PIECE, a.size - at);
      const b = Buffer.allocUnsafe(n);
      for (let got = 0; got < n; ) {
        const { bytesRead } = await f.read(b, got, n - got, at + got);
        if (!bytesRead) throw new Changed();
        got += bytesRead;
      }
      const st = await f.stat();
      if (st.size !== a.size || st.mtimeMs !== a.mtimeMs) throw new Changed();
      whole.update(b);
      await breathe();
      const h = sha(b);
      let p = known.get(h);
      if (!p) {
        const k = randomBytes(32);
        p = { a: await sendOne(a, seal(k, b, belongs(h, n))), n, h, k: k.toString("base64") };
        known.set(h, p);
      }
      if (a.done[i]?.a !== p.a) a.up(i, p);
      out.push(p);
      at += n;
      a.told?.(at);
      if (!a.size) break;
    }
  } finally {
    await f.close();
  }
  // A file made of two moments never goes up as one.
  if (whole.digest("hex") !== a.hash) throw new Changed();
  return out;
}

async function sendOne(a: { gh: GitHub; repo: Repo; releases: Releases; signal?: AbortSignal }, body: Buffer): Promise<number> {
  let why = "";
  for (let i = 0; i < 5; i++) {
    let r = await a.releases.get();
    if (!r || r.count >= IN_RELEASE) {
      r = { id: await newRelease(a.gh, a.repo), count: 0 };
      await a.releases.set(r);
    }
    try {
      // (A new name each time: one that was cut off half way keeps its own, and is cleared later.)
      const res = await a.gh.request("POST", `https://uploads.github.com/repos/${a.repo.name}/releases/${r.id}/assets?name=${newName()}`, { body, type: "application/octet-stream", signal: a.signal, timeoutMs: 30 * 60_000 });
      const j = res.json as { id?: number; state?: string; size?: number } | null;
      if (res.status === 201 && typeof j?.id === "number" && j.size === body.length && (j.state ?? "uploaded") === "uploaded") {
        await a.releases.set({ id: r.id, count: r.count + 1 });
        return j.id;
      }
      const wait = slowedDown(res);
      if (wait !== null) throw new PieceError("GitHub asks to wait a little.", wait);
      if (res.status === 401 || res.status === 403) throw new PieceError("GitHub didn’t allow it. Sign in again.", 30 * 60_000);
      why = `GitHub answered ${res.status}`;
      // The release is gone, or full after all: a new one.
      if (res.status === 404 || (res.status === 422 && i > 0)) await a.releases.set({ id: r.id, count: IN_RELEASE });
    } catch (e) {
      if (e instanceof PieceError) throw e;
      if (a.signal?.aborted) throw new PieceError("Stopped.", null);
      why = (e as Error).message;
    }
    await new Promise((r) => setTimeout(r, Math.min(20_000, tries.pauseMs * 4 ** i)));
  }
  throw new PieceError(`A piece didn’t go up (${why.slice(0, 120)}).`);
}

/** Puts a file's pieces together at `part` (carrying on with what's there), and checks the whole. */
export async function bringPieces(a: { gh: GitHub; repo: Repo; pieces: Piece[]; size: number; hash: string; part: string; told?: (bytes: number) => void; signal?: AbortSignal }): Promise<void> {
  if (a.pieces.reduce((n, p) => n + p.n, 0) !== a.size) throw new PieceError("Its pieces don’t add up.", null);
  await room(path.dirname(a.part), a.size - (fs.statSync(a.part, { throwIfNoEntry: false })?.size ?? 0));
  const f = await fs.promises.open(a.part, fs.existsSync(a.part) ? "r+" : "w+");
  try {
    const whole = createHash("sha1").update(`blob ${a.size}\0`);
    let at = 0;
    for (const p of a.pieces) {
      if (a.signal?.aborted) throw new PieceError("Stopped.", null);
      let b = await readAt(f, at, p.n);
      if (!b || sha(b) !== p.h) {
        b = await bringOne(a, p);
        for (let put = 0; put < b.length; ) put += (await f.write(b, put, b.length - put, at + put)).bytesWritten;
      }
      whole.update(b);
      at += p.n;
      a.told?.(at);
      await breathe();
    }
    await f.truncate(a.size);
    await f.sync();
    if (whole.digest("hex") !== a.hash) throw new PieceError("It didn’t arrive whole.", 60_000);
  } finally {
    await f.close();
  }
}
async function readAt(f: fs.promises.FileHandle, at: number, n: number): Promise<Buffer | null> {
  const b = Buffer.allocUnsafe(n);
  for (let got = 0; got < n; ) {
    const { bytesRead } = await f.read(b, got, n - got, at + got);
    if (!bytesRead) return null;
    got += bytesRead;
  }
  return b;
}
async function bringOne(a: { gh: GitHub; repo: Repo; signal?: AbortSignal }, p: Piece): Promise<Buffer> {
  let why = "";
  for (let i = 0; i < 5; i++) {
    try {
      const r = await a.gh.request("GET", `/repos/${a.repo.name}/releases/assets/${p.a}`, { accept: "application/octet-stream", raw: true, signal: a.signal, timeoutMs: 30 * 60_000 });
      if (r.status === 200 && r.body) {
        const b = unseal(Buffer.from(p.k, "base64"), r.body, belongs(p.h, p.n));
        if (b.length === p.n && sha(b) === p.h) return b;
        why = "a piece was damaged";
      } else {
        const wait = slowedDown(r);
        if (wait !== null) throw new PieceError("GitHub asks to wait a little.", wait);
        // (A newer version has taken its place: looked for again.)
        if (r.status === 404) throw new PieceError("A piece isn’t on GitHub any more.", 60_000);
        why = `GitHub answered ${r.status}`;
      }
    } catch (e) {
      if (e instanceof PieceError) throw e;
      if (a.signal?.aborted) throw new PieceError("Stopped.", null);
      why = (e as Error).message;
    }
    await new Promise((r) => setTimeout(r, Math.min(20_000, tries.pauseMs * 4 ** i)));
  }
  throw new PieceError(`A piece didn’t arrive (${why.slice(0, 120)}).`);
}

/** Throws when the disk can't take it, with some to spare. */
export async function room(dir: string, bytes: number): Promise<void> {
  if (bytes <= 0) return;
  let free: number;
  try {
    const s = await fs.promises.statfs(dir);
    free = s.bavail * s.bsize;
  } catch {
    return;
  }
  if (free < bytes + 1024 * 1024 * 1024) throw new PieceError(`There isn’t enough room on this disk: it needs ${Math.ceil((bytes + 1024 ** 3) / 1024 ** 3)} GB free.`, 30 * 60_000);
}

/** Pieces nothing points at any more (a try that was cut off, a version from over 30 days ago). `used`: GitHub's numbers. */
export async function clearPieces(gh: GitHub, repo: Repo, used: Set<number>, now = Date.now()): Promise<number> {
  let n = 0;
  for (let page = 1; page <= 100; page++) {
    const rel = await gh.request("GET", `/repos/${repo.name}/releases?per_page=100&page=${page}`);
    if (rel.status !== 200 || !Array.isArray(rel.json)) return n;
    for (const r of rel.json as { id: number; tag_name?: string }[]) {
      if (!r.tag_name?.startsWith("pieces-")) continue;
      for (let p = 1; p <= 11; p++) {
        const a = await gh.request("GET", `/repos/${repo.name}/releases/${r.id}/assets?per_page=100&page=${p}`);
        if (a.status !== 200 || !Array.isArray(a.json)) return n;
        for (const x of a.json as { id: number; created_at?: string }[]) {
          // (A recent one may be another PC's, still on its way to being written down.)
          const age = now - Date.parse(x.created_at ?? "");
          if (used.has(x.id) || !(age > 30 * 24 * 60 * 60_000)) continue;
          if ((await gh.request("DELETE", `/repos/${repo.name}/releases/assets/${x.id}`)).status === 204) n++;
        }
        if (a.json.length < 100) break;
      }
    }
    if (rel.json.length < 100) break;
  }
  return n;
}
