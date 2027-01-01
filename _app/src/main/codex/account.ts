// The ChatGPT account Codex uses in this workspace, its plan's usage limits, and installing
// Codex: what Settings > Accounts and the sidebar's usage pill show for OpenAI.

import fs from "node:fs";
import os from "node:os";
import { spawn } from "node:child_process";
import type { CodexAccount, PlanUsage, UsageMeter } from "../../shared/types";
import { codexHub, readLinks } from "./server";
import { AppServer } from "./rpc";
import { codexInstall } from "./locate";
import { forgetCodexModels } from "./models";
import { log } from "../log";
import { isStore } from "../../shared/dirs";
import { OUTSIDE, runToolOutside } from "../first-run/outside";

/** Only OpenAI's own sign-in pages are opened from the app. */
export function isChatGptSignInUrl(u: string): boolean {
  try {
    const x = new URL(u);
    return x.protocol === "https:" && /(^|\.)(openai\.com|chatgpt\.com)$/i.test(x.hostname);
  } catch {
    return false;
  }
}

/** What Codex says of its sign-in here; `installed: false` when there is no Codex to ask. */
export async function codexAccount(): Promise<CodexAccount> {
  const inst = codexInstall();
  if (!inst.path) return { installed: false, version: null, path: null, signedIn: false, email: null, plan: null };
  try {
    const s = await codexHub.get();
    const r = await s.request<{ account?: { type?: string; email?: string; planType?: string } | null }>("account/read", {}, 15_000);
    const a = r.account ?? null;
    return { installed: true, version: inst.version, path: inst.path, signedIn: !!a, email: a?.email ?? null, plan: a?.planType ?? null };
  } catch (e) {
    log("codex", `account: ${(e as Error).message}`);
    return { installed: true, version: inst.version, path: inst.path, signedIn: false, email: null, plan: null, error: (e as Error).message };
  }
}

/** The sign-in under way (one at a time): its id, and the timer that gives up on it. */
let login: { id: string; timer: NodeJS.Timeout } | null = null;
/** How long a sign-in may wait for the browser before it is called off. */
const SIGN_IN_MS = 10 * 60_000;

/** Times a sign-in was called off: one starting meanwhile gives up rather than open a page. */
let calledOff = 0;

/** Calls off a sign-in under way (Codex stops listening for the browser). */
export async function cancelChatGptSignIn() {
  calledOff++;
  const l = login;
  login = null;
  if (!l) return;
  clearTimeout(l.timer);
  const s = codexHub.current();
  await s?.request("account/login/cancel", { loginId: l.id }, 10_000).catch(() => {});
}

/** Starts the ChatGPT sign-in: the page to open in the browser. It finishes there; codexHub reports it. */
export async function startChatGptSignIn(onTimeout?: () => void): Promise<{ ok: boolean; url?: string; err?: string }> {
  try {
    await cancelChatGptSignIn();
    const s = await codexHub.get();
    const at = calledOff;
    const r = await s.request<{ type?: string; authUrl?: string; loginId?: string }>("account/login/start", { type: "chatgpt" });
    if (at !== calledOff) {
      if (r.loginId) void s.request("account/login/cancel", { loginId: r.loginId }, 10_000).catch(() => {});
      return { ok: false, err: "The ChatGPT sign-in was called off." };
    }
    if (!r.authUrl || !isChatGptSignInUrl(r.authUrl)) return { ok: false, err: "Codex didn't give a ChatGPT sign-in page" };
    if (r.loginId) {
      const id = r.loginId;
      login = {
        id,
        timer: setTimeout(() => {
          if (login?.id !== id) return;
          void cancelChatGptSignIn();
          onTimeout?.();
        }, SIGN_IN_MS),
      };
    }
    return { ok: true, url: r.authUrl };
  } catch (e) {
    return { ok: false, err: (e as Error).message };
  }
}

codexHub.on("account", (p: { loginId?: string | null } | undefined) => {
  // This sign-in ended (in the browser): nothing left to call off.
  if (!login || !p || p.loginId !== login.id) return;
  clearTimeout(login.timer);
  login = null;
});

// ------------------------------------------------------------ another workspace's sign-in
//
// A workspace just added (Figma W1) isn't the one this copy of the app runs: its Codex has a
// folder of its own (CODEX_HOME), so a Codex of its own is started for it, asked, and closed.

/** Another workspace's Codex, kept while its sign-in waits for the browser. */
const others = new Map<string, { server: AppServer; ready: Promise<AppServer>; timer: NodeJS.Timeout | null; done?: (ok: boolean) => void }>();

/** The workspace's Codex: one at a time (a second ask waits for the first's, never starts another). */
function otherCodex(key: string, codexHome: string | null): Promise<AppServer> {
  const had = others.get(key);
  if (had?.server.alive) return had.ready;
  const exe = codexInstall().path;
  if (!exe) return Promise.reject(new Error("Codex isn't installed on this PC"));
  if (codexHome) fs.mkdirSync(codexHome, { recursive: true });
  const env: NodeJS.ProcessEnv = { ...process.env, ...(codexHome ? { CODEX_HOME: codexHome } : {}) };
  if (!codexHome) delete env.CODEX_HOME;
  delete env.ELECTRON_RUN_AS_NODE;
  const server = new AppServer(exe, env, os.homedir());
  const ready = server.ready.then(() => server);
  others.set(key, { server, ready, timer: null });
  // Codex stopping on its own ends a sign-in waiting on it (so the sheet stops waiting too).
  server.on("exit", () => {
    const o = others.get(key);
    if (o?.server !== server) return;
    others.delete(key);
    if (o.timer) {
      clearTimeout(o.timer);
      o.done?.(false);
    }
  });
  ready.catch(() => closeOther(key));
  return ready;
}

function closeOther(key: string) {
  const o = others.get(key);
  if (!o) return;
  if (o.timer) clearTimeout(o.timer);
  others.delete(key);
  o.server.close();
}

/** Every other workspace's Codex this copy started: closed (the app is quitting). */
export function closeWorkspaceCodexes() {
  for (const key of [...others.keys()]) closeOther(key);
}

/** Whether another workspace's Codex is signed in (`installed: false`: no Codex on this PC). */
export async function workspaceCodexAccount(key: string, codexHome: string | null): Promise<{ installed: boolean; signedIn: boolean; email: string | null }> {
  if (!codexInstall().path) return { installed: false, signedIn: false, email: null };
  // One waiting for the browser (or starting to) is left as it is: only one started here is closed.
  const started = !others.get(key);
  try {
    const s = await otherCodex(key, codexHome);
    const r = await s.request<{ account?: { email?: string } | null }>("account/read", {}, 15_000);
    return { installed: true, signedIn: !!r.account, email: r.account?.email ?? null };
  } catch (e) {
    log("codex", `workspace ${key} account: ${(e as Error).message}`);
    return { installed: true, signedIn: false, email: null };
  } finally {
    // Asked only: closed again (one a sign-in now waits on stays until it's done).
    if (started && !others.get(key)?.timer && !signingIn.has(key)) closeOther(key);
  }
}

/** Starts another workspace's ChatGPT sign-in: the page to open; `done` when it ends (signed in or not). */
const signingIn = new Set<string>();
export async function startWorkspaceChatGptSignIn(key: string, codexHome: string | null, done: (ok: boolean) => void): Promise<{ ok: boolean; url?: string; err?: string }> {
  if (signingIn.has(key)) return { ok: false, err: "The ChatGPT sign-in is already starting." };
  signingIn.add(key);
  try {
    closeOther(key);
    const s = await otherCodex(key, codexHome);
    const r = await s.request<{ authUrl?: string; loginId?: string }>("account/login/start", { type: "chatgpt" });
    if (!r.authUrl || !isChatGptSignInUrl(r.authUrl)) {
      closeOther(key);
      return { ok: false, err: "Codex didn't give a ChatGPT sign-in page" };
    }
    const o = others.get(key)!;
    const finish = (ok: boolean) => {
      if (others.get(key) !== o) return;
      closeOther(key);
      done(ok);
    };
    o.done = done;
    o.timer = setTimeout(() => finish(false), SIGN_IN_MS);
    s.on("notification", (method: string, params: { loginId?: string | null; success?: boolean } | undefined) => {
      if (method !== "account/login/completed" || (r.loginId && params?.loginId && params.loginId !== r.loginId)) return;
      finish(params?.success !== false);
    });
    return { ok: true, url: r.authUrl };
  } catch (e) {
    closeOther(key);
    return { ok: false, err: (e as Error).message };
  } finally {
    signingIn.delete(key);
  }
}

/** Whether another workspace's sign-in still waits for the browser (not called off meanwhile). */
export const workspaceSignInWaiting = (key: string) => !!others.get(key)?.timer;

export function cancelWorkspaceChatGptSignIn(key: string) {
  closeOther(key);
}

export async function chatGptSignOut(): Promise<{ ok: boolean; err?: string }> {
  try {
    const s = await codexHub.get();
    await s.request("account/logout", {});
    forgetCodexModels();
    return { ok: true };
  } catch (e) {
    return { ok: false, err: (e as Error).message };
  }
}

// ------------------------------------------------------------ usage

type Window = { usedPercent?: number; windowDurationMins?: number | null; resetsAt?: number | null } | null | undefined;

/** "Session" for a 5-hour window, "Weekly" for a week, otherwise by its length. */
export function windowName(mins: number | null | undefined, fallback: string): string {
  if (!mins || !Number.isFinite(mins) || mins < 0) return fallback;
  if (mins <= 6 * 60) return "Session";
  if (mins === 7 * 24 * 60) return "Weekly";
  if (mins >= 28 * 24 * 60 && mins <= 31 * 24 * 60) return "Monthly";
  if (mins >= 24 * 60) return `${Math.round(mins / (24 * 60))}-day`;
  return `${Math.round(mins / 60)}-hour`;
}

/**
 * Codex's rate-limit snapshot → the same meters as Claude's: a window of up to six hours is the
 * "session". Only an identified week counts as weekly. A monthly or unknown window
 * can still be shown on its own.
 */
export function toCodexUsage(snap: { primary?: Window; secondary?: Window; planType?: string | null } | null | undefined, at = Date.now()): PlanUsage | null {
  if (!snap) return null;
  const windows = [snap.primary, snap.secondary].filter((w): w is Window & { usedPercent: number } => !!w && Number.isFinite(w.usedPercent));
  windows.sort((a, b) => (a.windowDurationMins ?? 0) - (b.windowDurationMins ?? 0));
  const meters: UsageMeter[] = windows.map((w) => {
    const name = windowName(w.windowDurationMins, "Unknown window");
    const key = name === "Session" ? "session" : name === "Weekly" ? "week" : "other";
    const label = name === "Session" ? "Current session" : name === "Weekly" ? "Weekly · All models" : name;
    const reset = w.resetsAt ? new Date(w.resetsAt * 1000) : null;
    return { key, label, percent: Math.max(0, Math.min(100, Math.round(w.usedPercent))), resetsAt: reset?.toJSON() ?? null };
  });
  return meters.length ? { at, plan: snap.planType ?? null, meters } : null;
}

let lastCodexUsage: PlanUsage | null = null;
codexHub.on("rateLimits", (snap) => {
  const u = toCodexUsage(snap);
  if (u) lastCodexUsage = u;
});

/** The last reading (from a turn, or asked now when there is none or it's old). */
export async function codexUsage(fresh = false): Promise<PlanUsage | null> {
  if (!codexInstall().path) return null;
  // Codex isn't started just to read its usage unless you have used it here (a Codex chat).
  if (!codexHub.current() && !Object.keys(readLinks()).length) return lastCodexUsage;
  if (!fresh && lastCodexUsage && Date.now() - lastCodexUsage.at < 5 * 60_000) return lastCodexUsage;
  try {
    const s = await codexHub.get();
    const r = await s.request<{ rateLimits?: Parameters<typeof toCodexUsage>[0] }>("account/rateLimits/read", {}, 15_000);
    lastCodexUsage = toCodexUsage(r.rateLimits) ?? lastCodexUsage;
  } catch {
    log("codex", "usage: could not read plan limits");
  }
  return lastCodexUsage;
}

export const knownCodexUsage = () => lastCodexUsage;

// ------------------------------------------------------------ installing

let installing: Promise<{ ok: boolean; err?: string }> | null = null;

/**
 * Installs Codex from npm (`npm install -g @openai/codex`): OpenAI's own package, about 470 MB.
 * Only ever started by you, from Settings or the model menu, after the app has said so.
 */
export function installCodex(npm = process.platform === "win32" ? "npm.cmd" : "npm", timeoutMs = 15 * 60_000): Promise<{ ok: boolean; err?: string }> {
  // Codex answering in a chat holds its program open (Windows won't let npm replace it).
  if (!installing && codexHub.openThreads > 0) return Promise.resolve({ ok: false, err: "Codex is answering in a chat. Install when it has finished." });
  installing ??= new Promise<{ ok: boolean; err?: string }>((resolve) => {
    let out = "";
    codexHub.stop();
    codexHub.installing = true;
    if (isStore())
      return void runToolOutside(OUTSIDE.codex, timeoutMs).then((code) => {
        if (code === 0 && codexInstall(true).path) return resolve({ ok: true });
        resolve({ ok: false, err: code === "late" ? "The install is taking very long. Look again in a few minutes." : "Codex couldn't be installed. Check the internet connection and that Node.js is on this PC, then try again." });
      });
    try {
      // npm.cmd is a batch file: Windows runs it through the shell. Nothing here comes from outside.
      const child = spawn(npm, ["install", "-g", "@openai/codex"], { shell: process.platform === "win32", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (out += d));
      // npm waiting on something that never comes (a proxy, a prompt): given up on, not left hanging.
      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch {}
        resolve({ ok: false, err: "The install took too long and was stopped. Try again, or run npm install -g @openai/codex yourself." });
      }, timeoutMs);
      child.on("error", (e) => {
        clearTimeout(timer);
        resolve({ ok: false, err: `npm couldn't run: ${e.message}` });
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        const found = codexInstall(true).path;
        if (code === 0 && found) resolve({ ok: true });
        else if (/not recognized|command not found|ENOENT/i.test(out)) resolve({ ok: false, err: "Installing Codex needs Node.js (with npm) on this PC. Install it from nodejs.org, then try again." });
        else resolve({ ok: false, err: out.trim().split("\n").slice(-3).join(" ").slice(0, 300) || `npm ended with code ${code}` });
      });
    } catch (e) {
      resolve({ ok: false, err: (e as Error).message });
    }
  }).finally(() => {
    installing = null;
    codexHub.installing = false;
  });
  return installing;
}

export const codexInstalling = () => !!installing;
