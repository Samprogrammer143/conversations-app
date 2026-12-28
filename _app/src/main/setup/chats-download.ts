// The chats' first download on a PC (Figma S4): a workspace can be many gigabytes, so it comes in
// pieces, each kept as soon as it's here. Closed, restarted or cut off, it goes on with the pieces
// still missing. There is no limit on how long it takes, only on how long nothing arrives.
//
// It is made beside the sync's folder ("repo.arriving") and takes its name ("repo") only when
// whole: nothing else ever sees half of it. The installer then finds it there and does the rest.

import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { log } from "../log";
import { killTree } from "../sync/engine-bridge";

export interface DownloadProgress {
  phase: "looking" | "downloading" | "unpacking" | "waiting";
  done: number;
  total: number | null;
  left: number | null;
  error: string | null;
}

/** Something waiting won't put right (or that you have to do): said, and not tried again by itself. */
export class DownloadStopped extends Error {}

export interface DownloadOptions {
  syncHome: string;
  remote: string;
  /** What GitHub says is in the repository: only for the first look at the free space. */
  bytes: number;
  progress(p: DownloadProgress): void;
  signal: AbortSignal;
  /** Nothing arriving for this long: that try is given up, and another begins. */
  stallMs?: number;
  /** Between tries: the first wait, doubling up to a minute. */
  waitMs?: number;
  /** About how much each piece is. */
  pieceBytes?: number;
  free?(dir: string): number;
}

const SAFE = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "core.longpaths=true", "-c", "gc.auto=0", "-c", "maintenance.auto=false", "-c", "advice.detachedHead=false"];
const GB = 1024 ** 3;
const MARGIN = GB / 2;

const freeIn = (dir: string) => {
  const d = fs.statfsSync(dir);
  return d.bavail * d.bsize;
};
const gb = (n: number) => (n >= GB ? `${(n / GB).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1024 ** 2))} MB`);

const UNIT: Record<string, number> = { bytes: 1, KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3 };
/** Git's own "Receiving objects:  45% (450/1000), 1.20 MiB | 1.00 MiB/s": how much has arrived. */
export function receivedIn(line: string): number | null {
  const m = /Receiving objects:.*?,\s*([\d.]+)\s*(bytes|KiB|MiB|GiB)/.exec(line);
  return m ? Math.round(Number(m[1]) * UNIT[m[2]]) : null;
}
/** Git's "Updating files:  45% (450/1000)". */
export function shareIn(line: string): number | null {
  const m = /Updating files:\s*(\d+)%/.exec(line);
  return m ? Number(m[1]) / 100 : null;
}

/** What git said, when trying again won't help. */
export function forGood(err: string): string | null {
  if (/could not read (username|password)|authentication failed|invalid username or|repository not found|returned error: 40[134]|access denied|permission denied|does not appear to be a git repository|does not exist/i.test(err)) return "GitHub didn’t let this PC into that repository. Check that you can open it on github.com while signed in.";
  if (/no space left|disk full|not enough space|ENOSPC/i.test(err)) return "This PC’s disk is full. Make some room, then try again.";
  return null;
}

export const arrivingDir = (syncHome: string) => path.join(syncHome, "repo.arriving");

class ChatsDownload {
  private dir: string;
  private child: ChildProcess | null = null;
  private stall: number;

  constructor(private o: DownloadOptions) {
    this.dir = arrivingDir(o.syncHome);
    this.stall = o.stallMs ?? 3 * 60_000;
  }

  private git(args: string[], { input, line, cwd = this.dir }: { input?: string; line?: (s: string) => void; cwd?: string } = {}): Promise<{ ok: boolean; out: string; err: string }> {
    const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" };
    for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX", "GIT_COMMON_DIR"]) delete (env as NodeJS.ProcessEnv)[k];
    return new Promise((resolve) => {
      if (this.o.signal.aborted) return resolve({ ok: false, out: "", err: "stopped" });
      const child = spawn("git", [...SAFE, ...args], { cwd, windowsHide: true, detached: process.platform !== "win32", stdio: ["pipe", "pipe", "pipe"], env });
      this.child = child;
      const out: Buffer[] = [];
      let err = "";
      let why = "";
      let timer: NodeJS.Timeout;
      const alive = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          why = "nothing arrived for a while";
          killTree(child);
        }, this.stall);
      };
      alive();
      const stop = () => killTree(child);
      this.o.signal.addEventListener("abort", stop, { once: true });
      child.stdout.on("data", (d: Buffer) => (out.push(d), alive()));
      let rest = "";
      child.stderr.on("data", (d) => {
        alive();
        const parts = (rest + d).split(/[\r\n]/);
        rest = parts.pop() ?? "";
        for (const p of parts) {
          if (line) line(p);
          // (Its progress isn't kept: only what it says went wrong.)
          if (!/^\s*(remote: )?(Enumerating|Counting|Compressing|Receiving|Resolving|Updating)\b/.test(p)) err = `${err}${p}\n`.slice(-4000);
        }
      });
      child.stdin.on("error", () => {});
      child.stdin.end(input ?? "");
      let done = false;
      const end = (ok: boolean, said = "") => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.o.signal.removeEventListener("abort", stop);
        this.child = null;
        resolve({ ok, out: Buffer.concat(out).toString("utf8"), err: why || said || `${err}${rest}`.trim() });
      };
      child.on("error", (e) => end(false, e.message));
      child.on("close", (code) => end(code === 0));
    });
  }

  private async must(args: string[], o?: Parameters<ChatsDownload["git"]>[1]) {
    const r = await this.git(args, o);
    if (!r.ok) throw new Error(r.err || `git ${args[0]} stopped`);
    return r.out;
  }

  /** What has arrived so far, whole pieces only. */
  private here(): number {
    let n = 0;
    try {
      const dir = path.join(this.dir, ".git", "objects", "pack");
      for (const f of fs.readdirSync(dir)) if (f.endsWith(".pack") && !f.startsWith("tmp_")) n += fs.statSync(path.join(dir, f)).size;
    } catch {}
    return n;
  }

  private room(need: number) {
    let free: number;
    try {
      free = (this.o.free ?? freeIn)(this.o.syncHome);
    } catch {
      return;
    }
    if (free < need + MARGIN) throw new DownloadStopped(`Your chats need about ${gb(need + MARGIN)} of free space, and this PC has ${gb(free)}. Make some room, then try again.`);
  }

  /** The folder as a try before left it (its half pieces and locks cleared), or a new one. */
  private async prepare() {
    fs.mkdirSync(this.o.syncHome, { recursive: true });
    const git = path.join(this.dir, ".git");
    if (fs.existsSync(git)) {
      const at = await this.git(["config", "--get", "remote.origin.url"]);
      if (at.ok && at.out.trim() === this.o.remote) {
        for (const d of [git, path.join(git, "refs", "heads"), path.join(git, "refs", "remotes", "origin"), path.join(git, "objects", "pack")]) {
          let names: string[] = [];
          try {
            names = fs.readdirSync(d);
          } catch {}
          for (const f of names) if (f.endsWith(".lock") || f.startsWith("tmp_")) fs.rmSync(path.join(d, f), { force: true });
        }
        return;
      }
    }
    fs.rmSync(this.dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
    fs.mkdirSync(this.dir, { recursive: true });
    await this.must(["init", "--quiet"]);
    await this.must(["remote", "add", "origin", this.o.remote]);
    for (const [k, v] of [["core.autocrlf", "false"], ["core.safecrlf", "false"], ["core.longpaths", "true"], ["remote.origin.promisor", "true"], ["remote.origin.partialclonefilter", "blob:none"]]) await this.must(["config", k, v]);
  }

  /** One try, from wherever the last one got to. False: the repository is empty, so there is nothing to bring. */
  private async once(moved: () => void): Promise<boolean> {
    await this.prepare();
    const tell = (p: Partial<DownloadProgress>) => this.o.progress({ phase: "looking", done: this.here(), total: null, left: null, error: null, ...p });
    tell({});
    // What there is: the list of files (not yet the files).
    const head = await this.must(["ls-remote", "--symref", "origin", "HEAD"]);
    const branch = /^ref: refs\/heads\/(\S+)\s+HEAD/m.exec(head)?.[1];
    if (!branch) return false;
    const tip = `refs/remotes/origin/${branch}`;
    let base = this.here();
    await this.must(["fetch", "--progress", "--no-tags", "--no-write-fetch-head", "--filter=blob:none", "origin", `+refs/heads/${branch}:${tip}`], {
      line: (s) => {
        const n = receivedIn(s);
        if (n) tell({ done: base + n });
      },
    });
    const missing = (await this.must(["rev-list", "--objects", "--no-walk", "--missing=print", tip]))
      .split("\n")
      .filter((l) => l.startsWith("?"))
      .map((l) => l.slice(1).trim())
      // By their number, which has nothing to do with their size: what has come so far says how big the rest is.
      .sort();
    const pieceBytes = this.o.pieceBytes ?? 100 * 1024 ** 2;
    let got = 0;
    let gotBytes = 0;
    const began = Date.now();
    while (got < missing.length) {
      const average = got ? gotBytes / got : 0;
      const n = average ? Math.min(2000, Math.max(10, Math.round(pieceBytes / average))) : 50;
      const piece = missing.slice(got, got + n);
      base = this.here();
      const say = (now: number) => {
        const total = got ? Math.round(base + Math.max(now, average * (missing.length - got))) : null;
        const speed = (gotBytes + now) / Math.max(1, (Date.now() - began) / 1000);
        tell({ phase: "downloading", done: base + now, total, left: total !== null && speed > 0 && Date.now() - began > 5000 ? Math.round((total - base - now) / speed) : null });
      };
      say(0);
      await this.must(["-c", "fetch.negotiationAlgorithm=noop", "fetch", "--progress", "--no-tags", "--no-write-fetch-head", "--recurse-submodules=no", "--filter=blob:none", "--stdin", "origin"], {
        input: `${piece.join("\n")}\n`,
        line: (s) => {
          const at = receivedIn(s);
          if (at) say(at);
        },
      });
      const now = this.here();
      gotBytes += Math.max(0, now - base);
      got += piece.length;
      moved();
    }
    // All of it is here: how much room the files take is known now.
    const done = this.here();
    let size = 0;
    for (const l of (await this.must(["ls-tree", "-r", "-l", tip])).split("\n")) size += Number(/^\d+ blob \S+\s+(\d+)/.exec(l)?.[1] ?? 0);
    this.room(size);
    tell({ phase: "unpacking", done: 0, total: 1 });
    await this.must(["update-ref", `refs/heads/${branch}`, tip]);
    await this.must(["symbolic-ref", "HEAD", `refs/heads/${branch}`]);
    await this.must(["config", `branch.${branch}.remote`, "origin"]);
    await this.must(["config", `branch.${branch}.merge`, `refs/heads/${branch}`]);
    await this.must(["symbolic-ref", "refs/remotes/origin/HEAD", tip]);
    await this.must(["checkout", "--force", "--progress", branch], {
      line: (s) => {
        const share = shareIn(s);
        if (share !== null) tell({ phase: "unpacking", done: Math.round(share * done), total: done });
      },
    });
    return true;
  }

  async run(): Promise<void> {
    const repo = path.join(this.o.syncHome, "repo");
    fs.mkdirSync(this.o.syncHome, { recursive: true });
    // Here already (the last start got this far): the rest is the installer's.
    if (fs.existsSync(path.join(repo, ".git"))) return;
    if (!fs.existsSync(path.join(this.dir, ".git"))) this.room(this.o.bytes);
    let wait = this.o.waitMs ?? 5000;
    for (;;) {
      try {
        const any = await this.once(() => (wait = this.o.waitMs ?? 5000));
        if (any) {
          // What an older try left under the name is set aside, never mixed in.
          if (fs.existsSync(repo)) fs.renameSync(repo, `${repo}.incomplete-${Date.now()}`);
          fs.renameSync(this.dir, repo);
        } else fs.rmSync(this.dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
        return;
      } catch (e) {
        if (this.o.signal.aborted) throw new DownloadStopped("stopped");
        if (e instanceof DownloadStopped) throw e;
        const said = (e as Error).message;
        const why = forGood(said);
        log("setup", `the chats' download stopped: ${said.replace(/https:\/\/[^@\s/]+@/g, "https://").slice(-300)}`);
        if (why) throw new DownloadStopped(why);
        this.o.progress({ phase: "waiting", done: this.here(), total: null, left: null, error: "The internet dropped out. It goes on by itself." });
        await new Promise<void>((r) => {
          const t = setTimeout(end, wait);
          const signal = this.o.signal;
          function end() {
            clearTimeout(t);
            signal.removeEventListener("abort", end);
            r();
          }
          signal.addEventListener("abort", end, { once: true });
        });
        wait = Math.min(wait * 2, 60_000);
      }
    }
  }
}

/** Brings the repository to `<syncHome>/repo`, however long it takes. Throws DownloadStopped, in words. */
export const downloadChats = (o: DownloadOptions) => new ChatsDownload(o).run();
