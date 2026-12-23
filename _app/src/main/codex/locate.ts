// Where Codex is on this PC. npm installs a small script called `codex` that starts the real
// program; on Windows that script breaks on a user folder with a space in its name, so the
// app runs the program itself (codex.exe inside the npm package), found where npm and Volta
// put it, or on the PATH.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { newestOf } from "../tool-copies";

export interface CodexInstall {
  path: string | null;
  version: string | null;
  /** The one you installed: chats use the app's own copy when that is newer (tool-updates.ts). */
  own: { path: string; version: string | null } | null;
}

const isWin = process.platform === "win32";
const exeName = isWin ? "codex.exe" : "codex";

/** The platform folders the @openai/codex package ships its program in. */
function vendorDirs(): string[] {
  const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
  const pkg = process.platform === "win32" ? `codex-win32-${process.arch}` : process.platform === "darwin" ? `codex-darwin-${process.arch}` : `codex-linux-${process.arch}`;
  const triple = process.platform === "win32" ? `${arch}-pc-windows-msvc` : process.platform === "darwin" ? `${arch}-apple-darwin` : `${arch}-unknown-linux-musl`;
  return [pkg, triple].length ? [path.join("node_modules", "@openai", pkg, "vendor", triple, "bin", exeName), path.join("vendor", triple, "bin", exeName)] : [];
}

/** Every place an npm or Volta install of @openai/codex may be (the package folder). */
export function packageFolders(env: NodeJS.ProcessEnv = process.env): string[] {
  const out: string[] = [];
  const home = env.USERPROFILE ?? env.HOME ?? os.homedir();
  if (isWin) {
    const appData = env.APPDATA ?? path.join(home, "AppData", "Roaming");
    const local = env.LOCALAPPDATA ?? path.join(home, "AppData", "Local");
    out.push(path.join(appData, "npm", "node_modules", "@openai", "codex"));
    out.push(path.join(local, "Volta", "tools", "image", "packages", "@openai", "codex", "node_modules", "@openai", "codex"));
  } else {
    for (const prefix of ["/usr/local", "/opt/homebrew", path.join(home, ".npm-global"), path.join(home, ".volta", "tools", "image", "packages", "@openai", "codex")]) {
      out.push(path.join(prefix, "lib", "node_modules", "@openai", "codex"));
    }
  }
  return out;
}

/** The Codex program in a package folder, if it is there. */
export function programIn(folder: string): string | null {
  for (const rel of vendorDirs()) {
    const p = path.join(folder, rel);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function onPath(env: NodeJS.ProcessEnv): string | null {
  for (const dir of (env.PATH ?? env.Path ?? "").split(path.delimiter)) {
    if (!dir) continue;
    const p = path.join(dir, exeName);
    // On Windows only the real program counts: the npm script beside it is codex.cmd.
    if (fs.existsSync(p)) return p;
  }
  return null;
}

let cached: { at: number; own: CodexInstall["own"] } | null = null;

/** Codex on this PC (cached for a minute; `fresh` looks again). CONVERSATIONS_CODEX overrides it (tests). */
export function codexInstall(fresh = false, env: NodeJS.ProcessEnv = process.env): CodexInstall {
  // (The program chats use is looked up each time: a copy can come, be set aside or be turned off at any moment.)
  const using = (own: CodexInstall["own"]): CodexInstall => ({ ...(!own ? { path: null, version: null } : env.CONVERSATIONS_CODEX ? own : newestOf("codex", own, programIn)), own });
  if (!fresh && cached && Date.now() - cached.at < 60_000) return using(cached.own);
  let found: string | null = env.CONVERSATIONS_CODEX && fs.existsSync(env.CONVERSATIONS_CODEX) ? env.CONVERSATIONS_CODEX : null;
  for (const f of found ? [] : packageFolders(env)) {
    found = programIn(f);
    if (found) break;
  }
  found ??= onPath(env);
  let version: string | null = null;
  if (found) {
    try {
      const out = execFileSync(found, ["--version"], { encoding: "utf8", timeout: 10_000, windowsHide: true });
      version = /(\d+\.\d+\.\d+)/.exec(out)?.[1] ?? null;
    } catch {
      // A program that can't say its version still counts: it may still run.
    }
  }
  const own = found ? { path: found, version } : null;
  cached = { at: Date.now(), own };
  return using(own);
}

/**
 * Codex's own folder for a workspace (its sign-in, settings and sessions). The first
 * workspace uses this PC's usual one (~/.codex), as the terminal's codex does; each other
 * workspace has its own, so each signs in to its own ChatGPT account.
 */
export function codexHomeFor(w: { id: string; dataDir: string }): string | null {
  return w.id === "main" ? null : path.join(w.dataDir, "codex");
}
