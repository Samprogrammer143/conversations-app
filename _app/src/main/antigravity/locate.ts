// Google's Antigravity CLI (`agy`) on this PC: where it is, whether it is signed in, and how
// much of each plan's quota is left. The app runs the real, unmodified `agy` and never touches
// its sign-in (Antigravity's terms, clause 6): every answer here comes from `agy` itself.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import type { PlanUsage, UsageMeter } from "../../shared/types";

const isWin = process.platform === "win32";
const exeName = isWin ? "agy.exe" : "agy";

/** Where Google's installer puts it, then anywhere on PATH. */
export function agyCandidates(env: NodeJS.ProcessEnv = process.env): string[] {
  const out: string[] = [];
  if (isWin) out.push(path.join(env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"), "agy", "bin", exeName));
  else out.push(path.join(os.homedir(), ".local", "bin", exeName), path.join(os.homedir(), ".agy", "bin", exeName), "/usr/local/bin/agy", "/opt/homebrew/bin/agy");
  for (const dir of (env.PATH ?? env.Path ?? "").split(path.delimiter)) if (dir) out.push(path.join(dir, exeName));
  return out;
}

export interface AgyInstall {
  path: string | null;
  version: string | null;
}

let found: AgyInstall | null = null;

/** The program and its version (kept once found; looked for again while it isn't, so an install made outside the app is seen). */
export function agyInstall(fresh = false): AgyInstall {
  if (found?.path && !fresh) return found;
  const p = agyCandidates().find((c) => {
    try {
      return fs.statSync(c).isFile();
    } catch {
      return false;
    }
  }) ?? null;
  found = { path: p, version: found?.path === p ? found.version : null };
  if (p && !found.version) void readVersion(p);
  return found;
}

function readVersion(p: string) {
  return new Promise<void>((done) => {
    // (A damaged file can't even be started: Windows says so at once, not in the answer.)
    try {
      execFile(p, ["--version"], { windowsHide: true, timeout: 15_000 }, (err, out) => {
        if (!err && found?.path === p) found.version = String(out).trim().split(/\s+/).pop() || null;
        done();
      });
    } catch {
      done();
    }
  });
}

/** Runs `agy` with arguments; its output and exit code (never throws). */
export function runAgy(args: string[], timeoutMs = 30_000): Promise<{ code: number | null; out: string; err: string }> {
  const p = agyInstall().path;
  if (!p) return Promise.resolve({ code: null, out: "", err: "Antigravity isn't installed" });
  return new Promise((resolve) => {
    try {
      execFile(p, args, { windowsHide: true, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, out, stderr) => {
        const code = err && typeof (err as { code?: unknown }).code === "number" ? ((err as { code: number }).code) : err ? null : 0;
        resolve({ code, out: String(out), err: String(stderr) });
      });
    } catch (e) {
      resolve({ code: null, out: "", err: (e as Error).message });
    }
  });
}

export interface AgyAccount {
  installed: boolean;
  version: string | null;
  signedIn: boolean;
  unknown?: boolean;
  email: string | null;
}

/** `agy login --status`: "Signed in as someone@gmail.com (Google OAuth)." and exit 0, or exit 1. */
export async function agyAccount(): Promise<AgyAccount> {
  const inst = agyInstall();
  if (!inst.path) return { installed: false, version: null, signedIn: false, email: null };
  const r = await runAgy(["login", "--status"], 20_000);
  const text = `${r.out}\n${r.err}`;
  const email = /signed in as\s+([^\s()]+@[^\s()]+)/i.exec(text)?.[1] ?? null;
  return { installed: true, version: agyInstall().version, signedIn: r.code === 0, email, ...(r.code === 0 || r.code === 1 ? {} : { unknown: true }) };
}

interface UsageBucket {
  id?: string;
  name?: string;
  window?: string;
  remaining_fraction?: number;
  reset_time?: string;
}
interface UsageGroup {
  name?: string;
  description?: string;
  buckets?: UsageBucket[];
}

/**
 * `agy usage --json` → the same meters as Claude's and ChatGPT's (used percent, counting up). A
 * five-hour window is the "session"; a weekly one is "week", or "week:<group>" for a second group
 * (paid plans add Claude models), so the pill's lower bar takes the nearest of them.
 */
export function toMeters(json: unknown): UsageMeter[] {
  const groups = ((json as { command?: { data?: { groups?: UsageGroup[] } } })?.command?.data?.groups ?? []) as UsageGroup[];
  const out: UsageMeter[] = [];
  groups.forEach((g, gi) => {
    const groupLabel = (g.name ?? "").replace(/\s*Models$/i, "").trim() || "All models";
    for (const b of g.buckets ?? []) {
      if (typeof b.remaining_fraction !== "number" || !Number.isFinite(b.remaining_fraction)) continue;
      const words = [b.window, b.id, b.name].join(" ").replace(/[_-]/g, " ");
      const five = /\b(?:five|5)\s*h(?:ours?|rs?)?\b/i.test(words);
      const weekly = /\b(?:week(?:ly)?|(?:seven|7)\s*d(?:ays?)?)\b/i.test(words);
      // A new or missing window type is not evidence of a weekly limit.
      const window = five === weekly ? "other" : five ? "session" : "week";
      const key = gi ? `${window}:${groupLabel.toLowerCase()}` : window;
      const label = window === "session" ? (gi ? `5-hour session · ${groupLabel}` : "Current session") : `${window === "week" ? "Weekly" : "Unknown window"} · ${groupLabel}`;
      const resetsAt = b.reset_time && Number.isFinite(Date.parse(b.reset_time)) ? b.reset_time : null;
      out.push({ key, label, percent: Math.max(0, Math.min(100, Math.round((1 - b.remaining_fraction) * 100))), resetsAt });
    }
  });
  return out;
}

let lastUsage: PlanUsage | null = null;

/** The plan's meters (kept five minutes; `fresh` asks now). Null when not installed or signed in. */
export async function agyUsage(fresh = false): Promise<PlanUsage | null> {
  if (!agyInstall().path) return null;
  if (!fresh && lastUsage && Date.now() - lastUsage.at < 5 * 60_000) return lastUsage;
  const r = await runAgy(["usage", "--json"], 30_000);
  if (r.code !== 0) return lastUsage;
  try {
    const meters = toMeters(JSON.parse(r.out));
    lastUsage = meters.length ? { at: Date.now(), plan: null, meters } : lastUsage;
  } catch {}
  return lastUsage;
}

export const knownAgyUsage = () => lastUsage;
