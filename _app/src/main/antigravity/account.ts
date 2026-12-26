// Settings > Accounts, Google: install Antigravity's CLI, sign in and out, read the account.
// Only ever started by you. Signing in runs `agy` itself in a terminal window (its own Google
// sign-in and plan choice); the app never sees or handles the credentials.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { agyAccount, agyInstall, runAgy } from "./locate";
import { forgetAgyModels } from "./models";
import { launchInTerminal } from "../cli";
import { log } from "../log";
import { isStore } from "../../shared/dirs";
import { OUTSIDE, privateLocal, runToolOutside } from "../first-run/outside";

let installing: Promise<{ ok: boolean; err?: string }> | null = null;

/** Google's own installer (antigravity.google/cli): it checks the program's checksum before placing it. */
export function installAgy(timeoutMs = 10 * 60_000): Promise<{ ok: boolean; err?: string }> {
  installing ??= new Promise<{ ok: boolean; err?: string }>((resolve) => {
    if (isStore())
      return void runToolOutside(OUTSIDE.agy, timeoutMs).then((code) => {
        if (agyInstall(true).path) return resolve({ ok: true });
        resolve({ ok: false, err: code === "late" ? "The install is taking very long. Look again in a few minutes." : "Antigravity couldn't be installed. Check the internet connection, then try again." });
      });
    const win = process.platform === "win32";
    const [file, args] = win
      ? ["powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "irm https://antigravity.google/cli/install.ps1 | iex"]]
      : ["/bin/bash", ["-c", "curl -fsSL https://antigravity.google/cli/install.sh | bash"]];
    let out = "";
    try {
      const child = spawn(file, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (out += d));
      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch {}
        resolve({ ok: false, err: "The install took too long and was stopped. Try again." });
      }, timeoutMs);
      child.on("error", (e) => {
        clearTimeout(timer);
        resolve({ ok: false, err: `The installer couldn't run: ${e.message}` });
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (agyInstall(true).path) resolve({ ok: true });
        else resolve({ ok: false, err: out.trim().split("\n").slice(-3).join(" ").slice(0, 300) || `The installer ended with code ${code}` });
      });
    } catch (e) {
      resolve({ ok: false, err: (e as Error).message });
    }
  }).finally(() => {
    installing = null;
  });
  return installing;
}

export const agyInstalling = () => !!installing;

let showing: Promise<boolean> | null = null;
/**
 * The Store version of 0.5.94 installed Antigravity into the app's private storage: the app finds it
 * there, but the terminal the sign-in opens in doesn't ("The system cannot find the file"). It is
 * installed where both see it, and the private copy goes. True when there's nothing (left) to mend.
 */
export function showAgyToTerminals(hidden = isStore() ? privateLocal() : null, timeoutMs = 10 * 60_000): Promise<boolean> {
  const exe = hidden && path.join(hidden, "agy", "bin", "agy.exe");
  if (!exe || !fs.existsSync(exe)) return Promise.resolve(true);
  showing ??= runToolOutside(OUTSIDE.agyVisible, timeoutMs)
    .then((code) => {
      log("antigravity", `a private copy of Antigravity: installing it where terminals see it ended with ${code}`);
      if (code !== 0) return false;
      try {
        fs.rmSync(exe, { force: true });
      } catch (e) {
        // (A Gemini chat is running it: the next sign-in or update tries again. Both work meanwhile.)
        log("antigravity", `the private copy is in use: ${(e as Error).message}`);
      }
      agyInstall(true);
      return true;
    })
    .finally(() => {
      showing = null;
    });
  return showing;
}

/** A sign-in that waits for the mending (its terminal isn't open yet). */
let waiting: ((signedIn: boolean) => void) | null = null;
let watching: { timer: NodeJS.Timeout; done: (signedIn: boolean) => void } | null = null;

/**
 * Opens `agy login` in a terminal window (Google's sign-in opens in the browser from there, and
 * it asks which plan to use), then watches for the sign-in to land: `done` hears once, true when
 * it did, false after ten minutes without it or when called off.
 */
export async function startAgySignIn(done: (signedIn: boolean) => void): Promise<{ ok: boolean; err?: string }> {
  // (Mending can take minutes. Called off meanwhile, or asked for again: no terminal opens for this one.)
  waiting = done;
  const mended = await showAgyToTerminals();
  if (waiting !== done) return { ok: true };
  waiting = null;
  if (!mended) return { ok: false, err: "Antigravity couldn't be set up for the sign-in. Check the internet connection, then try again." };
  const exe = agyInstall().path ?? agyInstall(true).path;
  if (!exe) return { ok: false, err: "Antigravity isn't installed yet." };
  watching?.done(false);
  launchInTerminal(os.homedir(), exe, ["login"]);
  const t0 = Date.now();
  let asking = false;
  const finish = (signedIn: boolean) => {
    if (!watching || watching.done !== finish) return;
    clearInterval(watching.timer);
    watching = null;
    forgetAgyModels();
    done(signedIn);
  };
  const timer = setInterval(async () => {
    // One check at a time (each can take a few seconds).
    if (asking) return;
    asking = true;
    const a = await agyAccount().catch(() => null);
    asking = false;
    if (a?.signedIn) finish(true);
    else if (Date.now() - t0 > 10 * 60_000) finish(false);
  }, 3000);
  watching = { timer, done: finish };
  return { ok: true };
}

/** Stops watching for a sign-in (Cancel in Settings). */
export function cancelAgySignIn() {
  const w = waiting;
  waiting = null;
  w?.(false);
  watching?.done(false);
}

export async function agySignOut(): Promise<{ ok: boolean; err?: string }> {
  const r = await runAgy(["logout"], 30_000);
  forgetAgyModels();
  if (r.code !== 0) log("antigravity", `sign-out: ${(r.err || r.out).trim().slice(0, 200)}`);
  return r.code === 0 ? { ok: true } : { ok: false, err: (r.err || r.out).trim().slice(0, 200) || "Couldn't sign out" };
}

/** Antigravity's own update. */
export async function updateAgy(timeoutMs = 20 * 60_000): Promise<void> {
  const exe = agyInstall().path;
  if (!exe) return;
  if (isStore()) {
    await showAgyToTerminals();
    const code = await runToolOutside(OUTSIDE.agyUpdate, timeoutMs, { PIGEON_AGY: exe });
    if (code !== 0) log("tools", `Antigravity couldn't update itself (${code})`);
  } else {
    const r = await runAgy(["update"], timeoutMs);
    if (r.code !== 0) log("tools", `Antigravity couldn't update itself: ${(r.err || r.out).trim().slice(-300)}`);
  }
  agyInstall(true);
  forgetAgyModels();
}
