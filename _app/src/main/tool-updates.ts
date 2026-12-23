// Keeps Claude Code, Codex and Antigravity current. Each offers its newest models only once it is
// new enough itself, and each updates itself only when it is opened in a terminal: somebody who
// uses nothing but Pigeon would stay on the version (and the models) of the day it was installed.
//
// What you installed is never touched: there are too many ways it may have been (their own
// installers, npm, Volta, Homebrew, a folder that needs an administrator), and replacing a program
// that is in use can break it. Instead the app keeps a copy of the newest Claude Code and Codex of
// its own, from the same official packages, and its chats use whichever is newer. Terminals keep
// using yours. A copy is used only once it has answered as a chat would ask it, and is set aside if
// it stops working later (tool-copies.ts). Antigravity replaces itself safely (`agy update`), so it is only asked to.

import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { asideReason, newerThan, setAside, versionsIn, type Program } from "./tool-copies";

export type ToolId = "claude" | "codex" | "agy";
const HOUR = 60 * 60_000;
const isWin = process.platform === "win32";

/** A tool the app keeps a copy of. */
export interface CopiedTool {
  id: "claude" | "codex";
  /** Its package on npm. */
  pkg: string;
  /** The one you installed (none: not installing it stays your choice). */
  own(): Promise<Program | null>;
  /** The program in a copy's folder. */
  exeIn(dir: string): string | null;
  /** Starts it as a chat would and waits for its first answer (no message is sent). */
  works?(exe: string): Promise<boolean>;
}
export interface Release {
  version: string;
  /** This kind of PC's part of it: the program itself. */
  url: string;
  /** npm's own checksum of that file (sha512, base64). */
  sha512: string;
  /** How much room it takes unpacked. */
  bytes: number;
}
export interface UpdaterDeps {
  tools: CopiedTool[];
  /** The folder with the copies: <root>/<tool>/<version>. Every workspace's copy of the app shares it. */
  root: string;
  env(): NodeJS.ProcessEnv;
  off(id: ToolId): boolean;
  log(text: string): void;
  /** Runs Antigravity's own update; null when it can't be now (not installed, or a chat is using it). */
  agy(): Promise<unknown> | null;
  latest?(pkg: string, channel: string): Promise<Release | null>;
  fetchTo?(r: Release, file: string): Promise<void>;
  versionOf?(exe: string): Promise<string | null>;
}

const get = async (url: string) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`npm answered ${r.status}`);
  return (await r.json()) as unknown;
};

/** The name and version of the package with the program for this kind of PC, from the main one's own list. */
export function programPackage(json: unknown, platform: string = process.platform, arch: string = process.arch): { name: string; version: string; of: string } | null {
  const j = json as { version?: unknown; optionalDependencies?: Record<string, string> } | null;
  if (typeof j?.version !== "string" || !/^\d+\.\d+\.\d+$/.test(j.version)) return null;
  const hit = Object.entries(j.optionalDependencies ?? {}).find(([k]) => k.endsWith(`-${platform}-${arch}`));
  if (!hit) return null;
  // Either a package of its own, or another version of the same one ("npm:@openai/codex@0.180.0-win32-x64").
  const alias = /^npm:(@?[^@]+)@(.+)$/.exec(hit[1]);
  const [name, version] = alias ? [alias[1], alias[2]] : hit;
  return /^@?[\w./-]+$/.test(name) && /^[\w.-]+$/.test(version) ? { name, version, of: j.version } : null;
}

export function toRelease(json: unknown, of: string): Release | null {
  const d = (json as { dist?: { tarball?: unknown; integrity?: unknown; unpackedSize?: unknown } } | null)?.dist;
  const sha512 = typeof d?.integrity === "string" ? /(?:^|\s)sha512-([A-Za-z0-9+/=]{88})(?:\s|$)/.exec(d.integrity)?.[1] : undefined;
  if (!sha512 || typeof d?.tarball !== "string" || !d.tarball.startsWith("https://registry.npmjs.org/")) return null;
  return { version: of, url: d.tarball, sha512, bytes: Number(d.unpackedSize) || 600 * 1024 * 1024 };
}

async function latestOnNpm(pkg: string, channel: string): Promise<Release | null> {
  const p = programPackage(await get(`https://registry.npmjs.org/${pkg}/${channel}`));
  return p ? toRelease(await get(`https://registry.npmjs.org/${p.name}/${p.version}`), p.of) : null;
}

/** Downloads it, and only a file with npm's own checksum passes. */
async function fetchTo(r: Release, file: string): Promise<void> {
  // (No limit on the whole of it, for a slow line: only on a minute without anything arriving.)
  const stalled = new AbortController();
  const arm = () => setTimeout(() => stalled.abort(new Error("the download stopped")), 60_000);
  let timer = arm();
  const hash = createHash("sha512");
  try {
    const res = await fetch(r.url, { signal: stalled.signal });
    if (!res.ok || !res.body) throw new Error(`npm answered ${res.status}`);
    const watch = new Transform({
      transform(chunk, _e, next) {
        clearTimeout(timer);
        timer = arm();
        hash.update(chunk);
        next(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]), watch, fs.createWriteStream(file));
  } finally {
    clearTimeout(timer);
  }
  if (hash.digest("base64") !== r.sha512) throw new Error("the download isn't the file npm lists");
}

function run(exe: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs: number): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => execFile(exe, args, { env, windowsHide: true, timeout: timeoutMs, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }, (e, out, err) => resolve({ ok: !e, out: e ? `${err || e.message}`.trim() : out })));
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** The releases you chose to get: Claude Code's "stable" channel (its autoUpdatesChannel setting), or the newest. */
export function channelOf(pkg: string, env: NodeJS.ProcessEnv, home = os.homedir()): "latest" | "stable" {
  if (!pkg.endsWith("/claude-code")) return "latest";
  try {
    return JSON.parse(fs.readFileSync(path.join(env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"), "settings.json"), "utf8")).autoUpdatesChannel === "stable" ? "stable" : "latest";
  } catch {
    return "latest";
  }
}

/** Where an organisation's own settings for Claude Code are. */
const MANAGED = isWin
  ? path.join(process.env.ProgramFiles || "C:\\Program Files", "ClaudeCode", "managed-settings.json")
  : process.platform === "darwin"
    ? "/Library/Application Support/ClaudeCode/managed-settings.json"
    : "/etc/claude-code/managed-settings.json";

/** Whether you turned a tool's own updates off (its documented settings). */
export function updatesOff(id: ToolId, env: NodeJS.ProcessEnv, home = os.homedir(), managed = MANAGED): boolean {
  const on = (v: unknown) => typeof v === "string" && /^(1|true|yes|on)$/i.test(v.trim());
  const read = (f: string) => {
    try {
      return fs.readFileSync(f, "utf8");
    } catch {
      return "";
    }
  };
  const json = (f: string) => {
    try {
      return JSON.parse(read(f)) as Record<string, unknown>;
    } catch {
      return {};
    }
  };
  // A Mac app isn't given what your shell sets, so its files are read for it.
  if (id === "claude" && !isWin && [".zshenv", ".zprofile", ".zshrc", ".bash_profile", ".bashrc", ".profile"].some((f) => /^\s*export\s+DISABLE_(AUTOUPDATER|UPDATES)=["']?(1|true|yes|on)\b/im.test(read(path.join(home, f))))) return true;
  if (id === "agy") return on(env.AGY_CLI_DISABLE_AUTO_UPDATE);
  if (id === "codex") return /^\s*check_for_update_on_startup\s*=\s*false\b/m.test(read(path.join(env.CODEX_HOME || path.join(home, ".codex"), "config.toml")));
  const dir = env.CLAUDE_CONFIG_DIR || path.join(home, ".claude");
  const set = [path.join(dir, "settings.json"), managed].map((f) => (json(f).env ?? {}) as Record<string, unknown>);
  if ([env, ...set].some((e) => on(e.DISABLE_AUTOUPDATER) || on(e.DISABLE_UPDATES))) return true;
  const own = json(env.CLAUDE_CONFIG_DIR ? path.join(dir, ".claude.json") : path.join(home, ".claude.json"));
  // (Claude Code's own installer writes false there itself, and says so beside it.)
  return own.autoUpdates === false && own.autoUpdatesProtectedForNative !== true;
}

interface Kept {
  /** When it was last found to be current, or fetched. */
  checkedAt?: number;
  /** When a copy was last downloaded: these are large, and can be released several times a day. */
  gotAt?: number;
  /** A version that couldn't be used, and when: not downloaded again for a day. */
  failed?: { version: string; at: number };
  /** Copies no longer used, and since when: a chat may still be running on one. */
  old?: Record<string, number>;
}

export class ToolUpdater {
  private running: Promise<void> | null = null;

  constructor(private d: UpdaterDeps) {}

  private file = (name: string) => path.join(this.d.root, name);
  private state(): Partial<Record<ToolId, Kept>> {
    try {
      return JSON.parse(fs.readFileSync(this.file("state.json"), "utf8")) ?? {};
    } catch {
      return {};
    }
  }
  private keep(id: ToolId, k: Kept) {
    const all = this.state();
    fs.writeFileSync(this.file("state.json"), JSON.stringify({ ...all, [id]: { ...all[id], ...k } }));
  }

  /** One copy of the app at a time (each workspace's window is one); one that has ended holds nothing. */
  private claim(): boolean {
    const lock = this.file("lock");
    for (let i = 0; i < 2; i++) {
      try {
        fs.writeFileSync(lock, String(process.pid), { flag: "wx" });
        return true;
      } catch {}
      try {
        const pid = Number(fs.readFileSync(lock, "utf8"));
        // (Windows gives a number out again: nothing here takes half a day.)
        if (pid && pid !== process.pid && alive(pid) && Date.now() - fs.statSync(lock).mtimeMs < 12 * HOUR) return false;
        fs.rmSync(lock, { force: true });
      } catch {}
    }
    return false;
  }

  /** Brings every tool up to date, but looks at each no more often than `minAgeMs`. Never throws. */
  check(minAgeMs = 10 * 60_000): Promise<void> {
    return (this.running ??= this.all(minAgeMs)
      .catch((e) => this.d.log(`updates couldn't be looked for: ${(e as Error).message}`))
      .finally(() => (this.running = null)));
  }

  private async all(minAgeMs: number) {
    fs.mkdirSync(this.d.root, { recursive: true });
    if (!this.claim()) return;
    try {
      const due = (id: ToolId) => !this.d.off(id) && Date.now() - (this.state()[id]?.checkedAt ?? 0) >= minAgeMs;
      if (due("agy")) {
        const going = this.d.agy();
        if (going) {
          await going;
          this.keep("agy", { checkedAt: Date.now() });
        }
      }
      for (const t of this.d.tools) {
        try {
          if (due(t.id)) await this.one(t);
          else if (this.d.off(t.id)) this.tidy(t.id, null);
        } catch (e) {
          this.d.log(`${t.id} couldn't be updated: ${(e as Error).message}`);
        }
      }
    } finally {
      fs.rmSync(this.file("lock"), { force: true });
    }
  }

  private async one(t: CopiedTool) {
    const own = await t.own();
    if (!own?.version) return;
    const dir = this.file(t.id);
    fs.mkdirSync(dir, { recursive: true });
    const usable = () => versionsIn(dir).filter((v) => newerThan(v, own.version!) && !asideReason(t.id, v, this.d.root));
    const best = (list: string[]) => list.reduce<string | null>((a, b) => (!a || newerThan(b, a) ? b : a), null);
    this.tidy(t.id, best(usable()));
    const newest = await (this.d.latest ?? latestOnNpm)(t.pkg, channelOf(t.pkg, this.d.env()));
    if (!newest) return;
    // Its maker went back to an older one, or you chose a slower channel: copies past it are left alone, until it gets there again.
    if (asideReason(t.id, newest.version, this.d.root) === "withdrawn") setAside(t.id, newest.version, null, this.d.root);
    for (const v of usable().filter((v) => newerThan(v, newest.version))) {
      setAside(t.id, v, "withdrawn", this.d.root);
      this.d.log(`${t.id} ${v} isn't the one offered any more (${newest.version} is): not used from now on`);
    }
    const have = best([own.version, ...usable()])!;
    const seen = this.state()[t.id];
    if (asideReason(t.id, newest.version, this.d.root)) return this.keep(t.id, { checkedAt: Date.now() });
    if (!newerThan(newest.version, have)) return this.keep(t.id, { checkedAt: Date.now() });
    if (seen?.failed?.version === newest.version && Date.now() - seen.failed.at < 24 * HOUR) return;
    if (Date.now() - (seen?.gotAt ?? 0) < 12 * HOUR) return;
    // Yours doesn't answer now (no Agent SDK here yet, say), so a new one couldn't be judged either: not worth the download.
    if (t.works && !(await t.works(own.path))) return this.d.log(`${t.id} ${newest.version} is out, but yours doesn't answer now: another time`);
    const disk = fs.statfsSync(dir);
    if (disk.bavail * disk.bsize < newest.bytes * 2 + 2 * 1024 ** 3) return this.d.log(`${t.id} ${newest.version} is out, but the disk is too full for it`);

    // Under another name until it is whole and has been seen to start: a folder with a version's name always works.
    const part = path.join(dir, `${process.pid}.part`);
    fs.rmSync(part, { recursive: true, force: true });
    fs.mkdirSync(part);
    try {
      const packed = path.join(part, "package.tgz");
      await (this.d.fetchTo ?? fetchTo)(newest, packed);
      const tar = isWin ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "/usr/bin/tar";
      const u = await run(fs.existsSync(tar) ? tar : "tar", ["-xzf", packed, "-C", part], process.env, 10 * 60_000);
      if (!u.ok) throw new Error(`it couldn't be unpacked: ${u.out.slice(-200)}`);
      const whole = path.join(part, "package");
      const exe = t.exeIn(whole);
      if (!exe) throw new Error("its program isn't where it was expected");
      const says = await (this.d.versionOf ?? ((e: string) => versionOf(e, this.d.env())))(exe);
      if (says !== newest.version) throw new Error(`it doesn't start (${says ?? "no answer"})`);
      if (t.works && !(await t.works(exe))) throw new Error("it starts, but doesn't answer");
      // (Packages carry a date of 1985; when it came is what tells the app to ask for its models.)
      const now = new Date();
      fs.utimesSync(exe, now, now);
      await rename(whole, path.join(dir, newest.version));
      this.keep(t.id, { checkedAt: Date.now(), gotAt: Date.now() });
      this.tidy(t.id, newest.version);
      this.d.log(`${t.id} ${newest.version} is here (yours is ${own.version}): chats use it from now on`);
    } catch (e) {
      // Offline or cut off: again at the next look. Anything else would only fail the same way today.
      if (!/npm answered (408|429|5\d\d)|fetch failed|download stopped|terminated|abort|ECONN|ENOTFOUND|ETIMEDOUT|EAI_AGAIN/i.test(`${(e as Error).message} ${(e as { cause?: unknown }).cause ?? ""}`)) this.keep(t.id, { failed: { version: newest.version, at: Date.now() } });
      throw e;
    } finally {
      try {
        fs.rmSync(part, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
      } catch {} // the next look clears it
    }
  }

  /** Copies nobody needs: two days after another took over (a chat may be running on one), and never one that is running. */
  private tidy(id: "claude" | "codex", used: string | null) {
    const dir = this.file(id);
    if (!fs.existsSync(dir)) return;
    const before = this.state()[id]?.old ?? {};
    const old: Record<string, number> = {};
    for (const name of fs.readdirSync(dir)) {
      const at = path.join(dir, name);
      try {
        // (What a window that was closed half way left; the one lock means no other is at work.)
        if (/^\d+\.part$/.test(name)) fs.rmSync(at, { recursive: true, force: true });
        if (!/^\d+\.\d+\.\d+$/.test(name) || name === used) continue;
        old[name] = before[name] ?? Date.now();
        if (Date.now() - old[name] < 48 * HOUR || this.busy(at)) continue;
        fs.rmSync(at, { recursive: true, force: true });
        delete old[name];
      } catch {} // in use after all: another time
    }
    if (JSON.stringify(old) !== JSON.stringify(before)) this.keep(id, { old });
  }
  /** Whether a program in this folder is running. */
  private busy(dir: string): boolean {
    try {
      if (!isWin) return execFileSync("ps", ["-axww", "-o", "args="], { encoding: "utf8", timeout: 10_000, maxBuffer: 32 * 1024 * 1024 }).includes(dir + path.sep);
      // Windows refuses to open one for writing while it runs (deleting its folder would take the files beside it).
      const exe = this.d.tools.map((t) => t.exeIn(dir)).find(Boolean);
      if (exe) fs.closeSync(fs.openSync(exe, "r+"));
      return false;
    } catch {
      return true;
    }
  }
}

/** What a program says its version is, without what a Claude Code session or this app would pass on to it. */
export async function versionOf(exe: string, base: NodeJS.ProcessEnv): Promise<string | null> {
  const env = { ...base };
  for (const k of Object.keys(env)) if (k === "ELECTRON_RUN_AS_NODE" || k === "CLAUDECODE" || k.startsWith("CLAUDE_CODE_")) delete env[k];
  // (The first start of a new program can wait for a virus scanner.)
  return /(\d+\.\d+\.\d+)/.exec((await run(exe, ["--version"], env, 90_000)).out)?.[1] ?? null;
}

/** (A virus scanner can still be reading the new files.) */
async function rename(from: string, to: string) {
  for (let i = 0; ; i++) {
    try {
      return fs.renameSync(from, to);
    } catch (e) {
      if (i === 20) throw e;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}
