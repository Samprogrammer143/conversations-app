// A repository Pigeon keeps for itself (a project's saved versions, your locked files): bare, in
// Pigeon's own data folder. A version is written with fast-import straight from the bytes given,
// so what was looked at is exactly what goes up: no index, no `git add`, no hooks, no line ending
// changes, and never a word written into a folder's own .git.

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const SAFE = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "core.longpaths=true", "-c", "commit.gpgsign=false", "-c", "gc.auto=0", "-c", "maintenance.auto=false", "-c", "protocol.version=2"];

export interface Ran {
  ok: boolean;
  out: Buffer;
  /** Git's words, with any sign-in in them taken out. */
  err: string;
}

/** Git's words can hold an address with a sign-in in it, or a header: neither reaches a log or a screen. */
export const clean = (s: string) =>
  s
    .replace(/(\bhttps?:\/\/)[^\s/@]+@/gi, "$1")
    .replace(/\b(authorization:\s*\w+\s+)\S+/gi, "$1…")
    .replace(/\b(gh[pousr]_|github_pat_)\w+/g, "$1…");

export interface RunOptions {
  env?: NodeJS.ProcessEnv;
  /** What it's given to read: written as it takes it, never all in memory. */
  input?: AsyncIterable<Buffer | string> | Iterable<Buffer | string>;
  /** Stopped after this long without a word from it (not after a total time: a slow line may take hours). */
  stallMs?: number;
  signal?: AbortSignal;
  /** Each piece of its output, instead of keeping it. */
  onOut?: (b: Buffer) => void;
  /** What it says while it works (how far it is). */
  onErr?: (s: string) => void;
  /** Line endings as this PC's own git has them: for a folder that's yours, not Pigeon's. */
  yours?: boolean;
}

export function run(cwd: string, args: string[], { env = {}, input, stallMs = 5 * 60_000, signal, onOut, onErr, yours }: RunOptions = {}): Promise<Ran> {
  const base = { ...process.env };
  for (const k of Object.keys(base)) if (/^GIT_(DIR|WORK_TREE|INDEX_FILE|PREFIX|COMMON_DIR|OBJECT_DIRECTORY|CONFIG.*)$/.test(k)) delete base[k];
  return new Promise((resolve) => {
    const child = spawn("git", [...SAFE, ...(yours ? [] : ["-c", "core.autocrlf=false"]), ...args], { cwd, windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: { ...base, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", LC_ALL: "C", ...env } });
    const out: Buffer[] = [];
    let err = "";
    let why = "";
    let timer: NodeJS.Timeout;
    const heard = () => {
      clearTimeout(timer);
      timer = setTimeout(() => ((why = "It stopped answering."), child.kill()), stallMs);
    };
    heard();
    const stop = () => ((why = "Stopped."), child.kill());
    signal?.addEventListener("abort", stop, { once: true });
    if (signal?.aborted) stop();
    child.stdout.on("data", (b: Buffer) => (heard(), onOut ? onOut(b) : out.push(b)));
    child.stderr.on("data", (b: Buffer) => (heard(), onErr?.(b.toString("utf8")), (err = (err + b.toString("utf8")).slice(-8000))));
    let done = false;
    const end = (ok: boolean, extra = "") => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      resolve({ ok: ok && !why, out: Buffer.concat(out), err: clean([why, extra, err].filter(Boolean).join(" ")).trim() });
    };
    child.on("error", (e) => end(false, e.message));
    child.on("close", (code) => end(code === 0));
    child.stdin.on("error", () => {});
    void (async () => {
      try {
        for await (const b of input ?? []) {
          if (done || child.stdin.destroyed) return;
          heard();
          if (!child.stdin.write(b)) await new Promise<void>((r) => {
            const go = () => (child.stdin.off("drain", go), child.off("close", go), r());
            child.stdin.once("drain", go);
            child.once("close", go);
          });
        }
        child.stdin.end();
      } catch (e) {
        // What was to go in couldn't be read: nothing half written is kept.
        why = (e as Error).message;
        child.kill();
      }
    })();
  });
}

/** Paths as fast-import and ls-tree write them. */
const quoted = (p: string) => `"${p.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`;

export interface TreeFile {
  /** Git's id for its contents (the same everywhere for the same bytes). */
  hash: string;
  size: number;
  exec: boolean;
}
export type Tree = Map<string, TreeFile>;
/** A file to write (its bytes when it's its turn; none after all: it stays as it was), or null to take it out. */
export type Put = { path: string; exec?: boolean; body: Buffer | (() => Promise<Buffer | null>) | null };

export type Pushed = { ok: true; tip: string } | { ok: false; why: "moved" | "refused" | "gone" | "offline"; err: string };

/** What went wrong with GitHub, from git's words. */
export function whyFailed(said: string): "moved" | "refused" | "gone" | "offline" {
  // Names, addresses, versions and counts say nothing: "403" is in one version's number in a hundred.
  const err = said
    .replace(/^\s*(?:remote: )?(?:Enumerating|Counting|Compressing|Receiving|Resolving|Writing|Total)\b.*$/gm, "")
    .replace(/^\s*(?:To|From) .*$/gm, "")
    .replace(/'[^'\n]*'|\bhttps?:\/\/[^\s']+/g, "''")
    .replace(/\b[0-9a-f]{7,64}\b/g, "");
  if (/repository (?:'' )?not found|does not appear to be a git repository|not found/i.test(err) && !/could not resolve/i.test(err)) return "gone";
  // Another PC was first: also at the very same moment, which GitHub says as its own "remote rejected".
  // (Its own rules can say "protected" or "declined" beside it: those come first.)
  if (!/declined|GH0\d\d|protected|permission|denied/i.test(err) && /non-fast-forward|fetch first|stale info|cannot lock ref|failed to update ref|reference already exists|\[rejected\]/i.test(err)) return "moved";
  if (/GH0\d\d|pre-receive hook declined|remote rejected|protected|exceeds GitHub|too large|permission|denied|\b40[13]\b|authentication failed|could not read Username|archived|read-only/i.test(err)) return "refused";
  return "offline";
}

/** Git's words for a file of its own that can't be read as what it is. */
const DAMAGED = /(?<!remote: .*)(?:is corrupt|corrupt loose|object file .* is empty|unable to (?:unpack|parse)|inflate: |bad file$|garbage at end of loose|not a GIT packfile|too short to be a packfile|wrong index v\d|packfile .* (?:cannot|does not|is far too short)|index file .* (?:is too small|corrupt|signature))/im;

const made = new Map<string, { busy: boolean; done: Promise<void> }>();

export class Bare {
  constructor(
    readonly dir: string,
    private remote: () => string | null,
    /** The sign-in git uses: the one GitHub's own answers came with. */
    private env: () => Promise<NodeJS.ProcessEnv> = async () => ({}),
  ) {}

  /** Made once, however many ask at the same moment; what a cut-off run left behind is cleared once, before anything of this run writes. */
  ready(): Promise<void> {
    const key = path.resolve(this.dir).toLowerCase();
    const had = made.get(key);
    if (had && (had.busy || fs.existsSync(path.join(this.dir, "HEAD")))) return had.done;
    const it = { busy: true, done: Promise.resolve() };
    it.done = this.prepare().then(
      () => void (it.busy = false),
      (e) => {
        made.delete(key);
        throw e;
      },
    );
    made.set(key, it);
    return it.done;
  }
  private async prepare(): Promise<void> {
    const init = async () => {
      fs.mkdirSync(this.dir, { recursive: true });
      const r = await run(this.dir, ["init", "--quiet", "--bare", "--initial-branch=main"]);
      if (!r.ok) throw new Error(`Pigeon's own copy couldn't be made: ${r.err.slice(-200)}`);
    };
    const kept = fs.statSync(`${this.dir}.damaged`, { throwIfNoEntry: false });
    if (kept && Date.now() - kept.mtimeMs > 30 * 24 * 60 * 60_000) fs.rmSync(`${this.dir}.damaged`, { recursive: true, force: true, maxRetries: 3 });
    if (!fs.existsSync(path.join(this.dir, "HEAD"))) return init();
    for (const f of ["index.lock", "HEAD.lock", "packed-refs.lock", "config.lock", "refs/heads/main.lock"]) fs.rmSync(path.join(this.dir, f), { force: true });
    // Its small files can be damaged by a power cut: made again around what's in it, which is kept.
    if (await this.whole()) return;
    for (const f of ["HEAD", "config", "index", "FETCH_HEAD", "shallow"]) fs.rmSync(path.join(this.dir, f), { force: true });
    const text = (f: string) => fs.readFileSync(f, "latin1");
    const packed = path.join(this.dir, "packed-refs");
    if (fs.existsSync(packed) && !/^(?:(?:#.*|\^?[0-9a-f]{40,64}(?: [^\0\n]+)?)\n)*$/.test(text(packed))) fs.rmSync(packed, { force: true });
    const refs = path.join(this.dir, "refs");
    if (fs.existsSync(refs)) for (const e of fs.readdirSync(refs, { recursive: true, withFileTypes: true }) as fs.Dirent[]) {
      const f = path.join(e.parentPath, e.name);
      if (e.isFile() && !/^[0-9a-f]{40,64}\s*$/.test(text(f))) fs.rmSync(f, { force: true });
    }
    await init().catch(() => {});
    if (await this.whole()) return;
    this.aside();
    await init();
  }
  /** Afresh from GitHub next. The old one stays beside it for a while: there may be more in it. */
  private aside() {
    const to = `${this.dir}.damaged`;
    fs.rmSync(to, { recursive: true, force: true, maxRetries: 3 });
    fs.renameSync(this.dir, to);
    const now = new Date();
    fs.utimesSync(to, now, now);
    made.delete(path.resolve(this.dir).toLowerCase());
  }
  private healedAt = 0;
  /** What's in it can be damaged too (a power cut leaves the newest files empty): put aside and fetched afresh, once for each of these. */
  private async heal(err: string): Promise<boolean> {
    if (!DAMAGED.test(err) || Date.now() - this.healedAt < 60 * 60_000 || !this.remote()) return false;
    this.healedAt = Date.now();
    try {
      this.aside();
    } catch {
      return false; // (Something has it open: another time.)
    }
    return (await this.fetch()).ok;
  }
  /** Asked of what's in it. */
  private async ask(args: string[], o?: RunOptions): Promise<Ran> {
    const r = await run(this.dir, args, o);
    return !r.ok && (await this.heal(r.err)) ? run(this.dir, args, o) : r;
  }
  /** Git can use it. */
  private async whole(): Promise<boolean> {
    if (!fs.existsSync(path.join(this.dir, "config"))) return false;
    const r = await run(this.dir, ["--git-dir=.", "for-each-ref", "--format=%(refname)"]);
    return r.ok && !/(broken|bad) ref/i.test(r.err);
  }

  /** GitHub's newest version, as last fetched (null: none yet). */
  async tip(ref = "refs/heads/main"): Promise<string | null> {
    const r = await run(this.dir, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
    return r.ok ? r.out.toString().trim() || null : null;
  }

  async fetch(signal?: AbortSignal, again = false): Promise<{ ok: true; tip: string | null } | { ok: false; why: "gone" | "refused" | "offline"; err: string }> {
    await this.ready();
    const to = this.remote();
    if (!to) return { ok: false, why: "gone", err: "There's no repository." };
    const env = await this.env();
    const r = await run(this.dir, ["fetch", "--quiet", "--progress", "--no-tags", "--force", "--", to, "+refs/heads/main:refs/heads/main"], { env, signal });
    if (r.ok) return { ok: true, tip: await this.tip() };
    // (One with nothing in it yet has no main.)
    if (/couldn't find remote ref/i.test(r.err)) return { ok: true, tip: null };
    // (Damaged since it was made ready: looked at once more.)
    if (!again && !(await this.whole())) {
      made.delete(path.resolve(this.dir).toLowerCase());
      return this.fetch(signal, true);
    }
    if (!again && (await this.heal(r.err))) return { ok: true, tip: await this.tip() };
    const why = whyFailed(r.err);
    return { ok: false, why: why === "moved" ? "offline" : why, err: r.err.slice(-300) };
  }

  async tree(at: string | null): Promise<Tree> {
    const out: Tree = new Map();
    if (!at) return out;
    const r = await this.ask(["ls-tree", "-r", "-l", "-z", at]);
    // Never "nothing there" because git couldn't say: that would look like everything had been removed.
    if (!r.ok) throw new Error(`What GitHub has couldn't be read: ${r.err.slice(-200)}`);
    for (const line of r.out.toString("utf8").split("\0")) {
      const m = /^(\d+) blob ([0-9a-f]+) +(\d+)\t([\s\S]+)$/.exec(line);
      // (A link is only where it points: never followed, never made.)
      if (m && m[1] !== "120000") out.set(m[4], { hash: m[2], size: Number(m[3]), exec: m[1] === "100755" });
    }
    return out;
  }

  /** One file's bytes. */
  async blob(hash: string): Promise<Buffer> {
    if (!/^[0-9a-f]{40,64}$/.test(hash)) throw new Error("Not a file.");
    const r = await this.ask(["cat-file", "blob", hash]);
    if (!r.ok) throw new Error(`A file couldn't be read from Pigeon's copy: ${r.err.slice(-200)}`);
    return r.out;
  }

  /** Many small ones at once. */
  async blobs(hashes: string[]): Promise<Map<string, Buffer>> {
    const out = new Map<string, Buffer>();
    const want = [...new Set(hashes)];
    if (!want.length) return out;
    const r = await this.ask(["cat-file", "--batch"], { input: [want.join("\n") + "\n"] });
    if (!r.ok) throw new Error(`Files couldn't be read from Pigeon's copy: ${r.err.slice(-200)}`);
    for (let at = 0; at < r.out.length; ) {
      const nl = r.out.indexOf(10, at);
      const m = /^([0-9a-f]+) blob (\d+)$/.exec(r.out.toString("latin1", at, nl));
      if (!m) break;
      const n = Number(m[2]);
      out.set(m[1], Buffer.from(r.out.subarray(nl + 1, nl + 1 + n)));
      at = nl + 1 + n + 1;
    }
    if (out.size !== want.length) throw new Error("Some files are missing from Pigeon's copy.");
    return out;
  }

  /** The version of a file with these contents, at any time (for telling an older copy from a changed one). */
  async everHad(file: string, at: string): Promise<Set<string>> {
    const r = await this.ask(["log", "--format=", "--raw", "--no-abbrev", "--no-renames", "-z", at, "--", `:(top,literal)${file}`]);
    const ids = new Set<string>();
    if (r.ok) for (const m of r.out.toString("latin1").matchAll(/:\d+ \d+ ([0-9a-f]{40,64}) ([0-9a-f]{40,64}) /g)) ids.add(m[1]).add(m[2]);
    return ids;
  }

  /** Whether `to` was made on top of `from`. */
  async grew(from: string, to: string): Promise<boolean> {
    return from === to || (await this.ask(["merge-base", "--is-ancestor", from, to])).ok;
  }
  /** The newest version both were made on (null: none, or one of them isn't here). */
  async shared(a: string, b: string): Promise<string | null> {
    const r = await this.ask(["merge-base", a, b]);
    return r.ok ? r.out.toString().trim().split("\n")[0] || null : null;
  }
  /** Every version up to this one, newest first (none when it isn't here). */
  async versions(at: string): Promise<string[]> {
    const r = await this.ask(["rev-list", "--max-count=20000", at]);
    return r.ok ? r.out.toString("latin1").split("\n").filter(Boolean) : [];
  }
  /** The files taken away between two versions by those whose words have `said` in them. */
  async takenAway(from: string | null, to: string, said: string): Promise<Set<string>> {
    const r = await run(this.dir, ["log", "--format=", "--name-only", "--diff-filter=D", "--no-renames", "-z", "--fixed-strings", `--grep=${said}`, from ? `${from}..${to}` : to]);
    return new Set(r.ok ? r.out.toString("utf8").split("\0").map((s) => s.replace(/^\n+/, "")).filter(Boolean) : []);
  }

  /** Git's ids of all there ever was in it: whatever a file was once, it's in here. */
  async contents(at: string): Promise<Set<string>> {
    const r = await this.ask(["rev-list", "--objects", "--no-object-names", at]);
    if (!r.ok) throw new Error(`What GitHub had couldn't be read: ${r.err.slice(-200)}`);
    return new Set(r.out.toString("latin1").split("\n").filter(Boolean));
  }

  /** Writes a version on top of `parent` (not on GitHub yet). */
  async commit(parent: string | null, puts: Put[], message: string): Promise<string> {
    await this.ready();
    const next = "refs/pigeon/next";
    await run(this.dir, ["update-ref", "-d", next]);
    const feed = async function* (): AsyncGenerator<Buffer | string> {
      const text = Buffer.from(message, "utf8");
      yield `commit ${next}\ncommitter Pigeon <pigeon@localhost> ${Math.floor(Date.now() / 1000)} +0000\ndata ${text.length}\n`;
      yield text;
      yield "\n";
      if (parent) yield `from ${parent}\n`;
      // (Taken out first: a folder may be where a file was.)
      for (const p of puts) if (p.body === null) yield `D ${quoted(p.path)}\n`;
      for (const p of puts) {
        if (p.body === null) continue;
        const body = typeof p.body === "function" ? await p.body() : p.body;
        if (!body) continue;
        yield `M ${p.exec ? "100755" : "100644"} inline ${quoted(p.path)}\ndata ${body.length}\n`;
        yield body;
        yield "\n";
      }
      yield "done\n";
    };
    // (Capitals count, whatever this disk thinks: "docs" for "Docs" is a change.)
    const write = () => run(this.dir, ["-c", "core.ignorecase=false", "fast-import", "--quiet", "--done", "--force"], { input: feed() });
    let r = await write();
    if (!r.ok && (await this.heal(r.err))) r = await write();
    if (!r.ok) throw new Error(`The version couldn't be written: ${r.err.slice(-300)}`);
    const made = await this.tip(next);
    if (!made) throw new Error("The version couldn't be written.");
    return made;
  }

  /** Sends a version up, only if GitHub still has the one it's made on. */
  async push(commit: string, signal?: AbortSignal): Promise<Pushed> {
    const to = this.remote();
    if (!to) return { ok: false, why: "gone", err: "There's no repository." };
    const r = await run(this.dir, ["push", "--progress", "--no-verify", "--", to, `${commit}:refs/heads/main`], { env: await this.env(), signal });
    if (!r.ok) return { ok: false, why: whyFailed(r.err), err: r.err.slice(-600) };
    await run(this.dir, ["update-ref", "refs/heads/main", commit]);
    return { ok: true, tip: commit };
  }

  /** Now and then: what fast-import wrote is packed together. */
  async tidy(): Promise<void> {
    await run(this.dir, ["gc", "--quiet", "--prune=2.weeks.ago"], { stallMs: 30 * 60_000 });
  }
}
