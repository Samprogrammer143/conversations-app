// What the window can do with workspaces: list them, add one (its sync is set up
// by the installer of the first workspace's engine, against the new repository),
// sign in to its Claude account, and the `claude-<id>` command that starts Claude
// Code in it from any terminal. The list of workspaces is shared through the first
// workspace's repository, so every PC can set up the ones the others have.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import type { WorkspaceInfo } from "../shared/types";
import { addWorkspace, baseEngine, baseEnv, baseRepoDir, currentWorkspace, isWorkspaceId, listWorkspaces, mainAccountRecord, mainRemote, newWorkspaceId, removeWorkspace, folders as folderOf, type Workspace } from "./workspace";
import { log } from "./log";
import { openElsewhere } from "./open-windows";
import { findClaudeNow } from "./claude";
import { isStore, localBase } from "../shared/dirs";
import { PC } from "./words";
import { accountFile, keepIn, type Chosen } from "./setup/github-account";

/** Is this workspace's Claude Code signed in? (Only whether a login exists is read, never the login itself.) */
export function signedIn(w: Workspace): boolean {
  try {
    if (fs.existsSync(path.join(w.claudeDir, ".credentials.json"))) return true;
    // Claude Code keeps its account record beside the folder for the usual one, inside it otherwise.
    const cfg = w.id === "main" ? mainAccountRecord() : path.join(w.claudeDir, ".claude.json");
    return !!JSON.parse(fs.readFileSync(cfg, "utf8"))?.oauthAccount;
  } catch {
    return false;
  }
}

/** The workspaces the window shows: this PC's, then those other PCs have that are not set up here. */
export function workspacesForWindow(): { current: string; workspaces: WorkspaceInfo[] } {
  const { workspaces } = listWorkspaces();
  // "current": the workspace this window is in (another window can be in another one).
  const current = currentWorkspace().id;
  const here: WorkspaceInfo[] = workspaces.map((w) => ({ id: w.id, name: w.name, remote: w.remote, setUp: w.id === "main" || fs.existsSync(path.join(w.syncHome, "repo", ".git")), signedIn: signedIn(w), disconnected: w.disconnected, openElsewhere: w.id !== current && openElsewhere(w.id) }));
  const elsewhere = readShared().filter((s) => !here.some((h) => h.id === s.id)).map((s) => ({ ...s, setUp: false, signedIn: false, disconnected: false }));
  return { current, workspaces: [...here, ...elsewhere] };
}

// ------------------------------------------------------------ the shared list

/** One file per workspace, written by the first workspace's engine under its sync lock. */
const sharedDir = () => path.join(baseRepoDir(), "_shared", "workspaces");

function readShared(): { id: string; name: string; remote: string }[] {
  let files: string[] = [];
  try {
    files = fs.readdirSync(sharedDir()).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
  const out: { id: string; name: string; remote: string }[] = [];
  for (const f of files) {
    try {
      const w = JSON.parse(fs.readFileSync(path.join(sharedDir(), f), "utf8"));
      if (w && isWorkspaceId(w.id) && w.id !== "main" && `${w.id}.json` === f && typeof w.name === "string" && typeof w.remote === "string" && isRemote(w.remote)) out.push({ id: w.id, name: w.name, remote: w.remote });
    } catch {}
  }
  return out;
}

/** Adds a workspace to the list the other PCs see; offline, it goes up with the next upload. */
export async function shareWorkspace(w: { id: string; name: string; remote: string }) {
  const r = await run([baseEngine(), "share-workspace", "--id", w.id, "--name", w.name, "--remote", w.remote], baseEnv(), 2 * 60_000);
  if (r.code !== 0 || !/"ok":\s*true/.test(r.out)) log("app", `could not share workspace ${w.id}: ${r.out.trim().slice(-300)}`);
}

/** Runs a script of the first workspace's tools with this app's Node, and its output. */
export const runTool = run;
/** Why the installer stopped, in words for the window. */
export function setupError(out: string): string {
  if (/could not read (from remote|username|password)|authentication failed|permission denied|repository not found|returned error: 40[134]/i.test(out)) return `GitHub didn't let this ${PC} into that repository. Check the address, and that you can open it on github.com while signed in.`;
  if (/could not resolve host|failed to connect|timed out|connection was reset/i.test(out)) return "GitHub couldn't be reached. Check the internet connection, then try again.";
  return out.trim().split(/\r?\n/).filter(Boolean).pop() ?? "The set-up stopped";
}
function run(argv: string[], env: Record<string, string | undefined>, timeoutMs: number): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    // Its own process group off Windows, so stopping it stops what it started too.
    const child = spawn(process.execPath, argv, { env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, windowsHide: true, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    const timer = setTimeout(() => {
      out += "\nthe setup took too long and was stopped";
      // The whole tree: a clone or push it started must not keep running.
      if (process.platform === "win32" && child.pid) spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true });
      else if (child.pid) {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      }
    }, timeoutMs);
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ code: null, out: e.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, out });
    });
  });
}

/**
 * The same repository, however it is written: https or SSH, case, a trailing .git or
 * slash, backslashes ("git@github.com:me/x.git" and "https://github.com/me/x/" are one).
 */
export const repoKey = (u: string) =>
  u
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .replace(/\.git$/i, "")
    .replace(/^ssh:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\//i, "$1/")
    .replace(/^[^@/]+@([^:/]+):/, "$1/")
    .replace(/^https?:\/\/(?:[^@/]+@)?/i, "")
    .toLowerCase();
const sameRepo = (a: string, b: string) => repoKey(a) === repoKey(b);

// ------------------------------------------------------------ adding one

/** A repository address the installer can clone: https, ssh, or a local folder (tests). */
export function isRemote(v: unknown): v is string {
  if (typeof v !== "string" || v.length > 400 || /[\s"'`<>|;&$]/.test(v)) return false;
  return /^https:\/\/[^/]+\/.+/.test(v) || /^git@[^:]+:.+/.test(v) || (path.isAbsolute(v) && fs.existsSync(v));
}

function baseMachine(): string {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(path.dirname(baseRepoDir()), "config.json"), "utf8"));
    if (typeof cfg?.machine === "string" && cfg.machine) return cfg.machine;
  } catch {}
  return os.hostname();
}

/**
 * Sets up a workspace on this PC: its sync folder and Claude Code folder, its
 * repository cloned (started, when empty), the hooks and skills in its Claude
 * Code, and its `claude-<id>` command. The PC keeps the same name as in the first
 * workspace. Nothing of the first workspace changes. `account`: the GitHub account it was chosen
 * with, its own from now on (null: the one this PC uses by itself).
 */
export async function setUpWorkspace(input: { id?: string; name: string; remote: string; account?: Chosen | null }): Promise<{ ok: boolean; id?: string; err?: string }> {
  const name = input.name.trim().slice(0, 40);
  if (!name) return { ok: false, err: "Give the workspace a name" };
  if (!isRemote(input.remote)) return { ok: false, err: "That doesn't look like a repository address (https://github.com/you/repo)" };
  const remote = input.remote.trim();
  // Another workspace's repository would mix the two accounts' conversations.
  const main = mainRemote();
  if (main && sameRepo(main, remote)) return { ok: false, err: "That's the repository of your first workspace. A new workspace needs its own, new repository." };
  const known = listWorkspaces().workspaces;
  const retry = input.id && isWorkspaceId(input.id) && input.id !== "main" ? input.id : null;
  const clash = known.find((w) => w.remote && w.id !== retry && sameRepo(w.remote, remote));
  if (clash) return { ok: false, err: `That repository is already the ${clash.name} workspace's.` };
  // A retry (a setup that failed, or one set up on another PC) keeps its id; a new one gets a free one.
  const id = retry ?? newWorkspaceId(name);
  const isNew = !known.some((w) => w.id === id);
  // Registered only once it works, so a failed setup leaves nothing behind but its folders.
  const w: Workspace = { id, name, remote, ...folderOf(id), disconnected: false };
  // Folders this attempt makes are cleared again if it fails, so a corrected retry starts clean.
  const made = [w.syncHome, w.claudeDir].filter((d) => !fs.existsSync(d));
  fs.mkdirSync(w.claudeDir, { recursive: true });
  const installer = path.join(path.dirname(baseEngine()), "install.mjs");
  const r = await run([installer, "--remote", remote, "--machine", baseMachine()], { ...baseEnv(), CLAUDE_CONFIG_DIR: w.claudeDir, CLAUDE_SYNC_HOME: w.syncHome }, 10 * 60_000);
  if (r.code !== 0) {
    const why = r.out.trim().split(/\r?\n/).filter(Boolean).pop() ?? "the setup stopped";
    log("app", `workspace ${id} setup failed: ${r.out.trim().slice(-600)}`);
    if (isNew) removeWorkspace(id);
    for (const d of made) {
      try {
        fs.rmSync(d, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
      } catch {}
    }
    const github = /could not read from remote|authentication failed|permission denied|repository not found|returned error: 40[34]/i.test(r.out);
    return { ok: false, id, err: github ? `GitHub didn't let this ${PC} into that repository. Check the address, and that you can open it on github.com while signed in.` : why };
  }
  // (Before it's on the list: its window can open from then on.)
  if (input.account !== undefined)
    try {
      keepIn(() => accountFile(w.dataDir)).write(input.account);
    } catch (e) {
      log("app", `could not note ${id}'s GitHub account: ${(e as Error).message}`);
    }
  addWorkspace({ id, name, remote });
  await shareWorkspace({ id, name, remote });
  writeLauncher(w);
  seedSettings(w);
  log("app", `workspace ${id} set up on this ${PC}`);
  return { ok: true, id };
}

/**
 * A new workspace starts with this app's settings (theme, sync timing, start at
 * login and so on) and no welcome: it is the same app, in another account.
 */
function seedSettings(w: Workspace) {
  const target = path.join(w.dataDir, "settings.json");
  if (fs.existsSync(target)) return;
  let s: Record<string, unknown> = {};
  try {
    s = JSON.parse(fs.readFileSync(path.join(listWorkspaces().workspaces[0].dataDir, "settings.json"), "utf8"));
  } catch {}
  // Confirmation only applies to the workspace where the person gave it.
  delete s.bypassConfirmation;
  // Project folders belong to the other account's projects; this one finds its own.
  delete s.folders;
  // (Its list of projects and their names too: they would go up into the new workspace.)
  delete s.projects;
  delete s.projectNames;
  try {
    fs.mkdirSync(w.dataDir, { recursive: true });
    fs.writeFileSync(target, JSON.stringify({ ...s, welcomed: true }, null, 2));
  } catch (e) {
    log("app", `could not start ${w.id}'s settings: ${(e as Error).message}`);
  }
}

// ------------------------------------------------------------ claude-<id>

/**
 * Where `claude-<id>` goes: a folder the terminal already looks in for commands. On
 * Windows that's WindowsApps (a .cmd); on a Mac, ~/.local/bin, beside Claude Code's own
 * `claude` (its installer puts that folder on PATH).
 */
function launcherDir(): string {
  // Tests keep their launcher out of the real command folder.
  if (process.env.CONVERSATIONS_LAUNCHER_DIR) return process.env.CONVERSATIONS_LAUNCHER_DIR;
  if (process.platform !== "win32") return path.join(os.homedir(), ".local", "bin");
  // (What the Store's version adds to WindowsApps only it can see: there, where Claude Code's own installer puts `claude`.)
  if (isStore()) return path.join(os.homedir(), ".local", "bin");
  return path.join(localBase(), "Microsoft", "WindowsApps");
}

export function launcherPath(w: Workspace): string | null {
  return path.join(launcherDir(), process.platform === "win32" ? `claude-${w.id}.cmd` : `claude-${w.id}`);
}

/** The claude.exe the launcher starts (the app's own detection result is not needed here). */
function claudeExe(): string {
  if (process.platform !== "win32") return findClaudeNow() ?? "claude";
  const npm = path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "npm", "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe");
  if (fs.existsSync(npm)) return npm;
  const native = path.join(os.homedir(), ".local", "bin", "claude.exe");
  return fs.existsSync(native) ? native : "claude";
}

/** The launcher's text: a .cmd on Windows, a shell script elsewhere. */
export function launcherScript(platform: NodeJS.Platform, exe: string, env: { CLAUDE_CONFIG_DIR?: string; CLAUDE_SYNC_HOME?: string }, name: string): string {
  if (platform === "win32") {
    const q = (s: string) => s.replace(/%/g, "%%");
    // "set X=" clears it.
    const set = (k: keyof typeof env) => `set "${k}=${q(env[k] ?? "")}"`;
    return ["@echo off", set("CLAUDE_CONFIG_DIR"), set("CLAUDE_SYNC_HOME"), `${exe === "claude" ? "claude" : `"${q(exe)}"`} %*`, ""].join("\r\n");
  }
  const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
  const set = (k: keyof typeof env) => (env[k] ? `export ${k}=${sq(env[k]!)}` : `unset ${k}`);
  return ["#!/bin/sh", `# Claude Code in the ${name.replace(/[\r\n]/g, " ")} workspace. Written by Pigeon.`, set("CLAUDE_CONFIG_DIR"), set("CLAUDE_SYNC_HOME"), `exec ${exe === "claude" ? "claude" : sq(exe)} "$@"`, ""].join("\n");
}

/**
 * `claude-<id>` starts Claude Code in that workspace from any terminal. It sets the
 * workspace's folders itself, so it works in a terminal opened before the app
 * started, and in a Windows Terminal tab that keeps an older environment.
 */
export function writeLauncher(w: Workspace): boolean {
  const file = launcherPath(w);
  if (!file) return false;
  // The first workspace runs as the app was started: its folders as they were set, or none.
  const env = w.id === "main" ? baseEnv() : { CLAUDE_CONFIG_DIR: w.claudeDir, CLAUDE_SYNC_HOME: w.syncHome };
  const body = launcherScript(process.platform, claudeExe(), { CLAUDE_CONFIG_DIR: env.CLAUDE_CONFIG_DIR, CLAUDE_SYNC_HOME: env.CLAUDE_SYNC_HOME }, w.name);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body, { mode: 0o755 });
    if (process.platform !== "win32") fs.chmodSync(file, 0o755);
    return true;
  } catch (e) {
    log("app", `could not write ${file}: ${(e as Error).message}`);
    return false;
  }
}
