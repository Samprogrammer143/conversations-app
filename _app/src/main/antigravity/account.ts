// Settings > Accounts, Google: install Antigravity's CLI, sign in and out, read the account.
// Only ever started by you. Signing in runs `agy` itself in a terminal window (its own Google
// sign-in and plan choice); the app never sees or handles the credentials.

import os from "node:os";
import { spawn } from "node:child_process";
import { agyAccount, agyInstall, runAgy, type AgyAccount } from "./locate";
import { forgetAgyModels } from "./models";
import { launchInTerminal } from "../cli";
import { log } from "../log";

let installing: Promise<{ ok: boolean; err?: string }> | null = null;

/** Google's own installer (antigravity.google/cli): it checks the program's checksum before placing it. */
export function installAgy(timeoutMs = 10 * 60_000): Promise<{ ok: boolean; err?: string }> {
  installing ??= new Promise<{ ok: boolean; err?: string }>((resolve) => {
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

let watching: NodeJS.Timeout | null = null;

/**
 * Opens `agy login` in a terminal window (Google's sign-in opens in the browser from there, and
 * it asks which plan to use), then watches for the sign-in to land: `done` hears once it does,
 * or after ten minutes without it.
 */
export async function startAgySignIn(done: (account: AgyAccount) => void): Promise<{ ok: boolean; err?: string }> {
  const exe = agyInstall().path ?? agyInstall(true).path;
  if (!exe) return { ok: false, err: "Antigravity isn't installed yet." };
  launchInTerminal(os.homedir(), exe, ["login"]);
  if (watching) clearInterval(watching);
  const t0 = Date.now();
  watching = setInterval(async () => {
    const a = await agyAccount().catch(() => null);
    const late = Date.now() - t0 > 10 * 60_000;
    if ((a && a.signedIn) || late) {
      if (watching) clearInterval(watching);
      watching = null;
      forgetAgyModels();
      if (a) done(a);
    }
  }, 3000);
  return { ok: true };
}

export async function agySignOut(): Promise<{ ok: boolean; err?: string }> {
  const r = await runAgy(["logout"], 30_000);
  forgetAgyModels();
  if (r.code !== 0) log("antigravity", `sign-out: ${(r.err || r.out).trim().slice(0, 200)}`);
  return r.code === 0 ? { ok: true } : { ok: false, err: (r.err || r.out).trim().slice(0, 200) || "Couldn't sign out" };
}
