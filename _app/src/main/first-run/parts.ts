// Pigeon's own parts, which a Store package can't bring: its code's repository (updates and the
// sync engine come from it) and Claude's Agent SDK (its licence keeps it out of the app; the
// engine installs it from npm). Setup.ps1 does the same for the website's version.

import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { appRepoDir } from "../paths";
import { log } from "../log";
import { baseEnv } from "../workspace";

const APP_REPO_URL = () => process.env.CONVERSATIONS_APP_REPO_URL || "https://github.com/Samprogrammer143/conversations-app.git";
const git = (args: string[], cwd: string) =>
  new Promise<{ ok: boolean; err: string }>((resolve) => execFile("git", args, { cwd, windowsHide: true, timeout: 10 * 60_000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" } }, (e, _out, err) => resolve({ ok: !e, err: String(err || e?.message || "").trim() })));

export const partsHere = () => fs.existsSync(path.join(appRepoDir(), ".git"));

let running: Promise<{ ok: boolean; err?: string }> | null = null;
/** Brings them, or up to date, once at a time. */
export const ensureParts = () => (running ??= bring().finally(() => (running = null)));

async function bring(): Promise<{ ok: boolean; err?: string }> {
  const dir = appRepoDir();
  if (!partsHere()) {
    const parent = path.dirname(dir);
    fs.mkdirSync(parent, { recursive: true });
    // Into another name first: a copy cut off half way never looks like a finished one.
    const tmp = `${dir}.${process.pid}.tmp`;
    fs.rmSync(tmp, { recursive: true, force: true });
    const c = await git(["-c", "core.longpaths=true", "-c", "core.autocrlf=false", "clone", "--quiet", APP_REPO_URL(), tmp], parent);
    if (!c.ok) {
      fs.rmSync(tmp, { recursive: true, force: true });
      log("setup", `the app's repository couldn't be copied: ${c.err.slice(-300)}`);
      return { ok: false, err: "They couldn't be downloaded. Check the internet connection, then try again." };
    }
    for (const kv of [["core.autocrlf", "false"], ["core.longpaths", "true"]]) await git(["config", ...kv], tmp);
    // (A virus scanner can still be reading the new files.)
    for (let i = 0; ; i++) {
      try {
        fs.renameSync(tmp, dir);
        break;
      } catch (e) {
        if (i === 20) throw e;
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    log("setup", "copied the app's repository");
  }
  // The engine puts the copy on the release everyone runs, and installs the SDK.
  return new Promise((resolve) =>
    execFile(process.execPath, [path.join(dir, "_sync", "sync.mjs"), "app", "--json"], { env: { ...baseEnv(), ELECTRON_RUN_AS_NODE: "1" }, windowsHide: true, timeout: 15 * 60_000, encoding: "utf8" }, (_e, out) => {
      let r: { runtime?: { ok?: boolean; err?: string } } | null = null;
      try {
        r = JSON.parse(String(out).trim().split("\n").pop() || "null");
      } catch {}
      if (r?.runtime && r.runtime.ok !== false) return resolve({ ok: true });
      log("setup", `Claude's Agent SDK couldn't be installed: ${r?.runtime?.err ?? String(out).slice(-300)}`);
      resolve({ ok: false, err: "Anthropic's part for Claude chats couldn't be installed. Check the internet connection, then try again." });
    }),
  );
}
