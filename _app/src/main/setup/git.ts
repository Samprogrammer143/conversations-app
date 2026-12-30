// Git for setting up projects: never asks in a terminal, never runs a folder's own hooks (a
// leftover folder's could do anything), and answers rather than throws.

import { execFile } from "node:child_process";

export interface GitAnswer {
  ok: boolean;
  out: string;
  err: string;
}

const SAFE = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "core.longpaths=true", "-c", "commit.gpgsign=false", "-c", "gc.auto=0", "-c", "maintenance.auto=false"];

export function git(cwd: string, args: string[], { timeoutMs = 60_000, env = {} }: { timeoutMs?: number; env?: NodeJS.ProcessEnv } = {}): Promise<GitAnswer> {
  const base = { ...process.env };
  // (Set by a git that started this app: they'd point every command at another repository.)
  for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX", "GIT_COMMON_DIR"]) delete base[k];
  return new Promise((resolve) =>
    execFile("git", [...SAFE, ...args], { cwd, windowsHide: true, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, encoding: "utf8", env: { ...base, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C", ...env } }, (e, out, err) =>
      resolve({ ok: !e, out: String(out ?? ""), err: String(err || (e as Error | null)?.message || "").trim() }),
    ),
  );
}

/** Paths from a `-z` listing. */
export const paths = (out: string) => out.split("\0").filter(Boolean);
