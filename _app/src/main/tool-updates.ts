// Keeps Claude Code, Codex and Antigravity current. Each offers its newest models only once it is
// new enough itself, and each updates itself only when it is opened in a terminal: somebody who
// uses nothing but Pigeon would stay on the version (and the models) of the day it was installed.
//
// Checked at every start and every few hours. A tool is updated the way it was installed: by its
// own update command, or by npm or Volta in the very folder it is in, so there is never a second
// copy. The download comes first, while the old version still works; only then is it swapped, when
// nothing is using it, and a message sent in those seconds waits for it. Off where you turned the
// tool's own updates off.

import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type ToolId = "claude" | "codex" | "agy";
export interface Tool {
  id: ToolId;
  /** Its package on npm (null: it isn't there). */
  pkg: string | null;
  /** The program the app runs, looked for afresh. */
  find(): string | null;
  /** Before it is replaced: the app's own copies let go of it. False when a chat is using it. */
  release(): boolean;
  /** Afterwards, whatever happened. */
  resume(): void;
  /** It is newer: the app looks at it, and at its models, again. */
  updated(): Promise<unknown> | void;
}
export interface Ran {
  code: number;
  out: string;
}
export interface UpdaterDeps {
  tools: Tool[];
  /** Kept in the folder every workspace's copy of the app shares. */
  stateFile: string;
  env(): NodeJS.ProcessEnv;
  off(id: ToolId): boolean;
  log(text: string): void;
  run?(exe: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs: number): Promise<Ran>;
  latest?(pkg: string, channel: string): Promise<Release | null>;
  /** Whether a program in this folder is running. */
  inUse?(dir: string): Promise<boolean>;
  npm?(env: NodeJS.ProcessEnv): { exe: string; args: string[] } | null;
}
export interface Release {
  version: string;
  /** The package holding the program itself for this kind of PC, as npm names it. */
  program: string | null;
}

const isWin = process.platform === "win32";
const HOUR = 60 * 60_000;

/** How a program was installed, from where it really is. */
export type How = { by: "itself" } | { by: "volta" } | { by: "npm"; prefix: string; dir: string };
export function howInstalled(exe: string, pkg: string | null): How {
  const at = exe.replace(/\\/g, "/");
  if (pkg && /\/\.?volta\/tools\/image\/packages\//i.test(at)) return { by: "volta" };
  const mark = pkg ? `/node_modules/${pkg}/` : null;
  const i = mark ? at.toLowerCase().indexOf(mark.toLowerCase()) : -1;
  if (i < 0) return { by: "itself" };
  const root = exe.slice(0, i);
  // Off Windows npm keeps them in <prefix>/lib/node_modules.
  const prefix = /[\\/]lib$/.test(root) ? root.slice(0, -4) : root;
  return { by: "npm", prefix, dir: exe.slice(0, i + mark!.length - 1) };
}

export function newerThan(a: string, b: string): boolean {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

/** npm's answer about a package's newest release → its version, and the one with this PC's program. */
export function toRelease(json: unknown, platform: string = process.platform, arch: string = process.arch): Release | null {
  const j = json as { version?: unknown; optionalDependencies?: Record<string, string> } | null;
  if (typeof j?.version !== "string" || !/^\d+\.\d+\.\d+$/.test(j.version)) return null;
  const hit = Object.entries(j.optionalDependencies ?? {}).find(([k]) => k.endsWith(`-${platform}-${arch}`));
  const program = hit ? (hit[1].startsWith("npm:") ? hit[1].slice(4) : `${hit[0]}@${hit[1]}`) : null;
  return { version: j.version, program: program && /^@?[\w./@-]+$/.test(program) ? program : null };
}

/** The releases you chose to get: Claude Code's "stable" channel (its autoUpdatesChannel setting), or the newest. */
export function channelOf(pkg: string, env: NodeJS.ProcessEnv, home = os.homedir()): "latest" | "stable" {
  if (!pkg.endsWith("/claude-code")) return "latest";
  try {
    return JSON.parse(fs.readFileSync(path.join(env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"), "settings.json"), "utf8")).autoUpdatesChannel === "stable" ? "stable" : "latest";
  } catch {
    return "latest";
  }
}

async function latestOnNpm(pkg: string, channel: string): Promise<Release | null> {
  try {
    const r = await fetch(`https://registry.npmjs.org/${pkg}/${channel}`, { signal: AbortSignal.timeout(20_000) });
    return r.ok ? toRelease(await r.json()) : null;
  } catch {
    return null; // offline: next time
  }
}

function runProgram(exe: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs: number): Promise<Ran> {
  return new Promise((resolve) => {
    const child = execFile(exe, args, { env, windowsHide: true, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, encoding: "utf8" }, (e, out, err) => {
      const code = e ? (typeof (e as { code?: unknown }).code === "number" ? (e as unknown as { code: number }).code : -1) : 0;
      resolve({ code, out: `${out}\n${err}${code === -1 && e ? `\n${e.message}` : ""}`.trim() });
    });
    child.stdin?.end(); // (an update that asks something gets no answer, instead of waiting for one)
  });
}

/** npm itself, never Volta's stand-in for it (which would install into Volta's own folder). */
export function realNpm(env: NodeJS.ProcessEnv): { exe: string; args: string[] } | null {
  const dirs = (env.PATH ?? env.Path ?? "").split(path.delimiter).filter((d) => d && !/[\\/]\.?volta([\\/]|$)/i.test(d));
  if (!isWin) {
    const npm = dirs.map((d) => path.join(d, "npm")).find((p) => fs.existsSync(p));
    return npm ? { exe: npm, args: [] } : null;
  }
  // (Run with node, not through npm.cmd: a batch file needs a shell, and a folder with a space in its name breaks there.)
  for (const d of [...dirs, path.join(env.ProgramFiles || "C:\\Program Files", "nodejs")]) {
    const node = path.join(d, "node.exe");
    const cli = path.join(d, "node_modules", "npm", "bin", "npm-cli.js");
    if (fs.existsSync(node) && fs.existsSync(cli)) return { exe: node, args: [cli] };
  }
  return null;
}

/** Windows doesn't let a running program be replaced; elsewhere it carries on with the old one. */
async function runningIn(dir: string): Promise<boolean> {
  if (!isWin) return false;
  const script = "$d = $env:PIGEON_DIR + '\\'; if (@(Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith($d, 'OrdinalIgnoreCase') }).Count) { 'yes' } else { 'no' }";
  const r = await runProgram(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), ["-NoProfile", "-NonInteractive", "-Command", script], { ...process.env, PIGEON_DIR: dir }, 60_000);
  return r.out.trim() !== "no"; // (No answer counts as running.)
}

/** Whether you turned a tool's own updates off (its documented settings). */
export function updatesOff(id: ToolId, env: NodeJS.ProcessEnv, home = os.homedir()): boolean {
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
  if (id === "agy") return on(env.AGY_CLI_DISABLE_AUTO_UPDATE);
  if (id === "codex") return /^\s*check_for_update_on_startup\s*=\s*false\b/m.test(read(path.join(env.CODEX_HOME || path.join(home, ".codex"), "config.toml")));
  const dir = env.CLAUDE_CONFIG_DIR || path.join(home, ".claude");
  const set = (json(path.join(dir, "settings.json")).env ?? {}) as Record<string, unknown>;
  if ([env, set].some((e) => on(e.DISABLE_AUTOUPDATER) || on(e.DISABLE_UPDATES))) return true;
  const own = json(env.CLAUDE_CONFIG_DIR ? path.join(dir, ".claude.json") : path.join(home, ".claude.json"));
  // (Claude Code's own installer writes false there itself, and says so beside it.)
  return own.autoUpdates === false && own.autoUpdatesProtectedForNative !== true;
}

interface Kept {
  /** When it was last seen to be current, or updated. */
  checkedAt?: number;
  /** A version that couldn't be installed, and when: not downloaded again for a day. */
  failed?: { version: string; at: number };
}

export class ToolUpdater {
  private running: Promise<boolean> | null = null;
  private swapping: Promise<unknown> | null = null;

  constructor(private d: UpdaterDeps) {}

  private state(): Partial<Record<ToolId, Kept>> {
    try {
      return JSON.parse(fs.readFileSync(this.d.stateFile, "utf8")) ?? {};
    } catch {
      return {};
    }
  }
  private keep(id: ToolId, k: Kept) {
    try {
      fs.writeFileSync(this.d.stateFile, JSON.stringify({ ...this.state(), [id]: k }));
    } catch (e) {
      this.d.log(`its updates couldn't be noted: ${(e as Error).message}`);
    }
  }

  /** One copy of the app at a time (each workspace's window is one). */
  private claim(): boolean {
    const lock = `${this.d.stateFile}.lock`;
    try {
      if (Date.now() - fs.statSync(lock).mtimeMs > HOUR) fs.rmSync(lock, { force: true }); // left by one that ended half way
    } catch {}
    try {
      fs.writeFileSync(lock, String(process.pid), { flag: "wx" });
      return true;
    } catch {
      return false;
    }
  }

  /** While a tool's program is being replaced (seconds): a chat waits for this before it starts one. */
  async settled(): Promise<void> {
    if (this.swapping) await Promise.race([this.swapping, new Promise((r) => setTimeout(r, 3 * 60_000).unref())]);
  }

  /** Brings every tool up to date. False when one has to wait (it is in use): ask again in a while. */
  check(minAgeMs = 10 * 60_000): Promise<boolean> {
    return (this.running ??= this.all(minAgeMs).finally(() => (this.running = null)));
  }

  private async all(minAgeMs: number): Promise<boolean> {
    if (!this.claim()) return true;
    let done = true;
    try {
      for (const t of this.d.tools) {
        try {
          if (this.d.off(t.id) || Date.now() - (this.state()[t.id]?.checkedAt ?? 0) < minAgeMs) continue;
          done = (await this.one(t)) && done;
        } catch (e) {
          this.d.log(`${t.id} couldn't be updated: ${(e as Error).message}`);
        }
      }
    } finally {
      fs.rmSync(`${this.d.stateFile}.lock`, { force: true });
    }
    return done;
  }

  private run(exe: string, args: string[], minutes: number): Promise<Ran> {
    const env = { ...this.d.env() };
    // (What a Claude Code session carries, and what makes this app's program run as Node.)
    for (const k of Object.keys(env)) if (k === "ELECTRON_RUN_AS_NODE" || k === "CLAUDECODE" || k.startsWith("CLAUDE_CODE_")) delete env[k];
    return (this.d.run ?? runProgram)(exe, args, env, minutes * 60_000);
  }
  private async version(exe: string | null): Promise<string | null> {
    return exe ? (/(\d+\.\d+\.\d+)/.exec((await this.run(exe, ["--version"], 0.5)).out)?.[1] ?? null) : null;
  }

  private async one(t: Tool): Promise<boolean> {
    const found = t.find();
    if (!found) return true; // not installed: that stays your choice
    let exe = found;
    try {
      exe = fs.realpathSync.native(found);
    } catch {}
    const before = await this.version(found);
    const how = howInstalled(exe, t.pkg);
    const ok = () => this.keep(t.id, { checkedAt: Date.now() });

    if (how.by === "itself") {
      // Its own command: it knows its release channel, and replaces a program that is running safely.
      const r = await this.run(found, ["update"], 20);
      const after = await this.version(t.find());
      if (r.code !== 0) this.d.log(`${t.id}'s own update ended with ${r.code}: ${r.out.slice(-300)}`);
      ok();
      if (before && after && after !== before) {
        this.d.log(`${t.id} updated: ${before} to ${after}`);
        await t.updated();
      }
      return true;
    }

    const newest = await (this.d.latest ?? latestOnNpm)(t.pkg!, channelOf(t.pkg!, this.d.env()));
    if (!newest || !before) return true;
    if (!newerThan(newest.version, before)) {
      ok();
      return true;
    }
    const failed = this.state()[t.id]?.failed;
    if (failed?.version === newest.version && Date.now() - failed.at < 24 * HOUR) return true;

    const spec = `${t.pkg}@${newest.version}`;
    const npm = how.by === "npm" ? (this.d.npm ?? realNpm)(this.d.env()) : null;
    if (how.by === "npm") {
      if (!npm) {
        this.d.log(`${t.id} ${newest.version} is out, but npm isn't on this PC to install it`);
        return true;
      }
      // Into npm's store first, minutes on a slow line: the swap then takes seconds.
      for (const s of [spec, newest.program]) if (s) await this.run(npm.exe, [...npm.args, "cache", "add", s], 30);
    }
    if (!t.release()) return false;
    let finish = () => {};
    try {
      if (how.by === "npm") {
        // The app's own just let go of it; anybody else's (a terminal) is left alone.
        let busy = true;
        for (let i = 0; i < 4 && busy; i++) {
          if (i) await new Promise((r) => setTimeout(r, 1500));
          busy = await (this.d.inUse ?? runningIn)(how.dir);
        }
        if (busy) return false;
      }
      this.swapping = new Promise<void>((r) => (finish = r));
      const r =
        how.by === "npm"
          ? await this.run(npm!.exe, [...npm!.args, "install", "-g", "--prefix", how.prefix, "--prefer-offline", "--no-audit", "--no-fund", spec], 15)
          : await this.run("volta", ["install", spec], 30);
      await t.updated();
      const after = await this.version(t.find());
      if (after === newest.version) {
        ok();
        this.d.log(`${t.id} updated: ${before} to ${after}`);
      } else {
        this.keep(t.id, { checkedAt: Date.now(), failed: { version: newest.version, at: Date.now() } });
        this.d.log(`${t.id} stays on ${after ?? "?"}; ${newest.version} didn't install (${r.code}): ${r.out.slice(-300)}`);
      }
      return true;
    } finally {
      this.swapping = null;
      finish();
      t.resume();
    }
  }
}
