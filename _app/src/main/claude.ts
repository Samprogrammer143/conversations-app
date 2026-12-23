// Finds this PC's Claude Code: the executable the in-app chat and Open in CLI use.
// The app never reads credentials; "signed in" only checks that Claude Code has
// a login on this PC. Nothing here blocks the app: the PATH lookup and the
// version check run as background processes, and their result is kept.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { claudeDir } from "./paths";
import { isStore } from "../shared/dirs";
import { log } from "./log";
import { claudeIn, newestOf } from "./tool-copies";

export interface ClaudeInstall {
  found: boolean;
  path: string | null;
  version: string | null;
  /** The one you installed, which a terminal uses: chats use the app's own copy when that is newer (tool-updates.ts). */
  own: { path: string; version: string | null } | null;
  signedIn: boolean | null;
}

const KEEP_MS = 60_000;
let cached: { at: number; value: ClaudeInstall } | null = null;
let refreshing: Promise<ClaudeInstall> | null = null;

/** Runs a program and returns its output (empty on any failure). Never blocks. */
function run(exe: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve) => {
    let out = "";
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(out);
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(exe, args, { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      resolve("");
      return;
    }
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {}
      done();
    }, timeoutMs);
    child.stdout?.on("data", (d) => (out += d));
    child.on("error", done);
    child.on("close", done);
  });
}

/** The usual install places (no process started). */
export function knownCandidates(platform: NodeJS.Platform = process.platform, home = os.homedir(), env: NodeJS.ProcessEnv = process.env): string[] {
  const out: string[] = [];
  if (env.CONVERSATIONS_CLAUDE_PATH) out.push(env.CONVERSATIONS_CLAUDE_PATH);
  if (platform !== "win32") {
    // Native installer (a link to its current version), its older place, Homebrew, then
    // npm's, Volta's and Bun's usual folders.
    const p = path.posix;
    out.push(p.join(home, ".local", "bin", "claude"), p.join(home, ".claude", "local", "claude"));
    out.push("/opt/homebrew/bin/claude", "/usr/local/bin/claude");
    for (const d of [".npm-global", ".volta", ".bun"]) out.push(p.join(home, d, "bin", "claude"));
    return out;
  }
  const appData = env.APPDATA || path.join(home, "AppData", "Roaming");
  const local = env.LOCALAPPDATA || path.join(home, "AppData", "Local");
  // Native installer, then npm global install (whose bin is a real .exe since 2.1).
  out.push(path.join(home, ".local", "bin", "claude.exe"));
  out.push(path.join(appData, "npm", "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe"));
  out.push(path.join(local, "Programs", "claude", "claude.exe"));
  return out;
}

/** `claude` in each PATH folder, in order (a Mac's PATH is the login shell's: see shared/login-path.ts). */
export function onPath(envPath = process.env.PATH ?? ""): string[] {
  return envPath
    .split(":")
    .filter((d) => d.startsWith("/"))
    .map((d) => path.posix.join(d, "claude"));
}

/** Claude Code found without starting anything: the usual places, then (off Windows) PATH. */
export function findClaudeNow(): string | null {
  return knownCandidates().find(isFile) ?? (process.platform === "win32" ? null : (onPath().find(isFile) ?? null));
}

/** Anything on PATH, with a .cmd shim resolved to the executable it starts. */
async function pathCandidates(): Promise<string[]> {
  if (process.platform !== "win32") return onPath();
  const out: string[] = [];
  const where = await run("where.exe", ["claude"], 10_000);
  for (const line of where.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) {
    if (line.toLowerCase().endsWith(".exe")) out.push(line);
    else if (line.toLowerCase().endsWith(".cmd")) {
      try {
        const m = fs.readFileSync(line, "utf8").match(/"%dp0%\\([^"]+\.exe)"/i);
        if (m) out.push(path.join(path.dirname(line), m[1]));
      } catch {}
    }
  }
  return out;
}

const isFile = (p: string) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

function signedInNow(): boolean | null {
  try {
    if (fs.existsSync(path.join(claudeDir(), ".credentials.json"))) return true;
    // Claude Code keeps its account record beside the usual folder, but inside one set by CLAUDE_CONFIG_DIR (a workspace).
    const record = process.env.CLAUDE_CONFIG_DIR ? path.join(claudeDir(), ".claude.json") : path.join(os.homedir(), ".claude.json");
    const cfg = JSON.parse(fs.readFileSync(record, "utf8"));
    return !!cfg?.oauthAccount;
  } catch (e) {
    // (No record at all: Claude Code has never run here.)
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return false;
    return null;
  }
}

function toInstall(exe: string | null, version: string | null): ClaudeInstall {
  return using({ found: !!exe, path: exe, version, own: exe ? { path: exe, version } : null, signedIn: signedInNow() });
}
/** With the program chats use now: asked each time, as a copy can come, be set aside or be turned off at any moment. */
function using(i: ClaudeInstall): ClaudeInstall {
  // (Tests name the program to use: that one, then.)
  return !i.own || process.env.CONVERSATIONS_CLAUDE_PATH ? i : { ...i, ...newestOf("claude", i.own, claudeIn) };
}

/** The last known install, at once. Before the first full look: the usual places only, version unknown. */
export function claudeInstall(): ClaudeInstall {
  if (cached) return using(cached.value);
  return toInstall(findClaudeNow(), null);
}

/**
 * An npm install of Claude Code whose update stopped halfway: its package is there
 * but bin/claude.exe isn't (npm can block the install step that puts the program in
 * place, leaving only claude.exe.old.*). Its own install step is run again, at most
 * every ten minutes. Returns whether the program is there afterwards.
 */
let repairedAt = 0;
export async function repairNpmInstall(pkg = path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "npm", "node_modules", "@anthropic-ai", "claude-code"), node = process.execPath): Promise<boolean> {
  const exe = path.join(pkg, "bin", "claude.exe");
  const step = path.join(pkg, "install.cjs");
  if (isFile(exe) || !isFile(step) || Date.now() - repairedAt < 10 * 60_000) return isFile(exe);
  repairedAt = Date.now();
  if (isStore()) {
    // What the Store's version put there only it would see: the terminal's `claude` would stay broken.
    log("app", "Claude Code's program is missing after an update; it has to be installed again from a terminal");
    return false;
  }
  log("app", "Claude Code's program is missing after an update; running its install step again");
  await new Promise<void>((done) => {
    // Electron runs the script as plain Node (needs the RunAsNode fuse, on in this app's builds).
    const child = spawn(node, [step], { cwd: pkg, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, windowsHide: true, stdio: "ignore" });
    const timer = setTimeout(() => child.kill(), 120_000);
    child.on("error", () => done());
    child.on("exit", () => {
      clearTimeout(timer);
      done();
    });
  });
  const ok = isFile(exe);
  log("app", ok ? "Claude Code repaired" : "Claude Code could not be repaired: reinstall it");
  return ok;
}

/** Looks again (PATH and version) in the background; kept for a minute unless forced. */
export function refreshClaude(force = false): Promise<ClaudeInstall> {
  if (!force && cached && Date.now() - cached.at < KEEP_MS) return Promise.resolve(using(cached.value));
  refreshing ??= (async () => {
    let exe = knownCandidates().find(isFile) ?? null;
    if (!exe) exe = (await pathCandidates()).find(isFile) ?? null;
    // Half way through an update: repaired in the background (never holding up this look), then
    // looked at again. (Windows only: the half-finished update is Windows refusing to replace a running .exe.)
    if (!exe && process.platform === "win32") void repairNpmInstall().then((ok) => ok && void refreshClaude(true));
    const version = exe ? ((await run(exe, ["--version"], 15_000)).match(/(\d+\.\d+\.\d+)/)?.[1] ?? null) : null;
    const value = toInstall(exe, version);
    cached = { at: Date.now(), value };
    return value;
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

/** The model Claude Code starts with on this PC (its settings), if one is set. */
export function claudeDefaultModel(): string | null {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(claudeDir(), "settings.json"), "utf8"));
    return typeof s?.model === "string" && s.model.trim() ? s.model.trim() : null;
  } catch {
    return null;
  }
}

let terminal: boolean | null = null;

/** Windows Terminal is installed. Answers at once; a PATH lookup runs in the background the first time. */
export function hasWindowsTerminal(): boolean {
  if (process.platform !== "win32") return false;
  if (terminal !== null) return terminal;
  const alias = path.join(process.env.LOCALAPPDATA || "", "Microsoft", "WindowsApps", "wt.exe");
  if (fs.existsSync(alias)) return (terminal = true);
  void run("where.exe", ["wt"], 10_000).then((out) => (terminal = out.trim().length > 0));
  return false;
}
