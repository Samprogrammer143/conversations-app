// The app's own copies of Claude Code and Codex (tool-updates.ts brings them): which program chats use.

import fs from "node:fs";
import path from "node:path";
import { sharedDataFile } from "./workspace";

export interface Program {
  path: string;
  version: string | null;
}

/** <root>/<tool>/<version>/…, one for every workspace. */
export const copiesRoot = () => sharedDataFile("tools");

export function newerThan(a: string, b: string): boolean {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

export function versionsIn(dir: string): string[] {
  try {
    return fs.readdirSync(dir).filter((n) => /^\d+\.\d+\.\d+$/.test(n));
  } catch {
    return [];
  }
}

/**
 * The program chats use: the app's own copy when it is newer than the one you installed, else
 * yours. (Yours not having said its version yet: the copy, which was newer when it came.)
 */
export function newestOf(tool: "claude" | "codex", own: Program, exeIn: (dir: string) => string | null, root = copiesRoot()): Program {
  const dir = path.join(root, tool);
  for (const v of versionsIn(dir).sort((a, b) => (newerThan(a, b) ? -1 : 1))) {
    if (own.version && !newerThan(v, own.version)) break;
    const exe = exeIn(path.join(dir, v));
    if (exe) return { path: exe, version: v };
  }
  return own;
}

/** Claude Code's program in its package for this kind of PC. */
export function claudeIn(dir: string): string | null {
  const p = path.join(dir, process.platform === "win32" ? "claude.exe" : "claude");
  return fs.existsSync(p) ? p : null;
}
