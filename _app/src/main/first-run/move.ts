// From the website's version to the Store's, on the same PC: what the first one keeps in
// %LOCALAPPDATA% is copied to ~/.pigeon, and Claude Code's hooks are pointed at the copy. Nothing
// of the website's version is changed or deleted; you remove it yourself, in Windows' settings.

import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { localBase } from "../../shared/dirs";
import { log } from "../log";
import { baseEnv, folders, isWorkspaceId } from "../workspace";
import { launcherScript } from "../workspace-actions";
import { READY, waitingDir } from "./finish-move";
import { runOutside, runPowerShell, setupDir } from "./outside";

const oldLocal = () => process.env.PIGEON_OLD_LOCAL || process.env.LOCALAPPDATA || "";
const oldRoaming = () => process.env.PIGEON_OLD_ROAMING || process.env.APPDATA || "";
const oldExe = () => path.join(oldLocal(), "Programs", "Conversations", "Conversations.exe");

/** Whether the website's version is on this PC and has been set up. */
export const otherHere = () => fs.existsSync(oldExe()) && fs.existsSync(path.join(oldLocal(), "Conversations", "settings.json"));

export function openOther(): void {
  execFile(oldExe(), [], { windowsHide: false }, () => {}).unref();
}

async function otherOpen(): Promise<boolean> {
  // (By its path: this app's own program has the same name.)
  const out = await runPowerShell("@(Get-Process Conversations -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $env:PIGEON_OTHER }).Count", { PIGEON_OTHER: oldExe() });
  return Number(out?.trim() || 0) > 0;
}

/** Folders of the browser's that it makes again by itself. */
const CACHES = /^(cache|code cache|gpucache|gpupersistentcache|grshadercache|shadercache|dawn\w*cache|blob_storage|crashpad|lockfile|devtoolsactiveport)$/i;
/** Kept out of the app's data: its staged code, which windows are open, and chats' own copies of a project (git knows those by their path). */
const LEFT = /^(app|open|copies)$/i;

interface Job {
  from: string;
  to: string;
  size: number;
  mtime: Date;
  link: boolean;
}
function plan(from: string, to: string, skip: (rel: string) => boolean, rel = "", out: Job[] = []): Job[] {
  for (const e of fs.readdirSync(path.join(from, rel), { withFileTypes: true })) {
    const r = path.join(rel, e.name);
    if (skip(r)) continue;
    if (e.isDirectory()) plan(from, to, skip, r, out);
    else if (e.isFile()) {
      const st = fs.statSync(path.join(from, r));
      // git never changes a stored object, so both can have the same one: no second copy of years of chats.
      out.push({ from: path.join(from, r), to: path.join(to, r), size: st.size, mtime: st.mtime, link: /(^|[\\/])\.git[\\/]objects[\\/]/.test(r) });
    }
  }
  return out;
}

async function run(jobs: Job[], onProgress: (share: number) => void) {
  const total = jobs.reduce((n, j) => n + j.size, 0) || 1;
  let done = 0;
  let next = 0;
  const made = new Set<string>();
  const worker = async () => {
    while (next < jobs.length) {
      const j = jobs[next++];
      const dir = path.dirname(j.to);
      if (!made.has(dir)) {
        await fs.promises.mkdir(dir, { recursive: true });
        made.add(dir);
      }
      const linked = j.link && (await fs.promises.link(j.from, j.to).then(() => true, () => false));
      if (!linked) {
        await fs.promises.copyFile(j.from, j.to);
        // (git looks at a file's time to know it hasn't changed.) A read-only file keeps the time of its copy.
        await fs.promises.utimes(j.to, j.mtime, j.mtime).catch(() => {});
      }
      done += j.size;
      onProgress(done / total);
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
}

export async function moveFromOther(onProgress: (share: number) => void): Promise<{ ok: boolean; err?: string }> {
  if (await otherOpen()) return { ok: false, err: "The other Pigeon is still open. Right-click its icon by the clock, choose Quit, then try again." };
  const base = localBase();
  const L = oldLocal();
  const temp = path.join(base, `moving-${process.pid}`);
  try {
    // Each workspace's sync has a folder of its own, beside the first one's.
    const syncs = fs.readdirSync(L).filter((n) => n === "claude-conversation-sync" || (n.startsWith("claude-conversation-sync-") && isWorkspaceId(n.slice(25)) && fs.existsSync(path.join(L, n, "config.json"))));
    const whole = [...syncs, "conversations-app", "conversations-app-runtime"].filter((n) => fs.existsSync(path.join(L, n)));
    fs.rmSync(temp, { recursive: true, force: true });
    const jobs = whole.flatMap((n) => plan(path.join(L, n), path.join(temp, n), (r) => r === "repo.lock"));
    const inWorkspace = /^workspaces[\\/][^\\/]+[\\/]/;
    jobs.push(...plan(path.join(L, "Conversations"), path.join(temp, "moving", "Conversations"), (r) => LEFT.test(r) || LEFT.test(r.replace(inWorkspace, "")) || CACHES.test(path.basename(r))));
    // The first workspace's browser sign-ins are where Electron keeps them; the others' came with the folder above.
    const roaming = path.join(oldRoaming(), "Conversations");
    if (fs.existsSync(roaming)) jobs.push(...plan(roaming, path.join(temp, "moving", "Conversations", "electron"), (r) => CACHES.test(path.basename(r))));

    const need = jobs.reduce((n, j) => n + (j.link ? 0 : j.size), 0);
    fs.mkdirSync(temp, { recursive: true });
    const disk = fs.statfsSync(temp);
    if (disk.bavail * disk.bsize < need + 1024 ** 3) return { ok: false, err: `This needs ${(need / 1024 ** 3 + 1).toFixed(0)} GB free on the disk, and there isn't that much. Nothing was changed.` };
    await run(jobs, onProgress);

    // All there: put in place. What is in the way (an earlier try) is set aside, never deleted.
    for (const n of whole) {
      const to = path.join(base, n);
      if (fs.existsSync(to)) fs.renameSync(to, `${to}.before-move-${Date.now()}`);
      fs.renameSync(path.join(temp, n), to);
    }
    fs.rmSync(waitingDir(), { recursive: true, force: true });
    fs.renameSync(path.join(temp, "moving"), waitingDir());
    settle(path.join(waitingDir(), "Conversations"));

    const extra = workspaces(path.join(waitingDir(), "Conversations", "workspaces.json"));
    for (const id of ["main", ...extra.map((w) => w.id)]) await repoint(id, extra.find((w) => w.id === id)?.name ?? "Main");
    fs.writeFileSync(path.join(waitingDir(), READY), JSON.stringify({ at: new Date().toISOString() }));
    log("setup", `moved here from the website's version: ${whole.join(", ")}`);
    return { ok: true };
  } catch (e) {
    log("setup", `the move didn't finish: ${(e as Error).stack}`);
    return { ok: false, err: "Not everything could be copied. The other Pigeon is as it was; try again, or keep using it." };
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

function workspaces(file: string): { id: string; name: string }[] {
  try {
    const r = JSON.parse(fs.readFileSync(file, "utf8")) as { extra?: { id: string; name: string }[] };
    return (r.extra ?? []).filter((w) => isWorkspaceId(w?.id) && w.id !== "main" && typeof w.name === "string");
  } catch {
    return [];
  }
}

/** Its settings, with this set-up done: the first screens don't come again. */
function settle(data: string) {
  const f = path.join(data, "settings.json");
  fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, "utf8")), storeSetupDone: true, removeOther: true }, null, 2));
}

/** Claude Code's hooks and skills in this workspace, and its `claude-<id>` command, use the copy from now on. */
async function repoint(id: string, name: string) {
  const w = folders(id);
  if (!fs.existsSync(path.join(w.syncHome, "config.json"))) return;
  const from = path.join(oldLocal(), path.basename(w.syncHome));
  const env = id === "main" ? baseEnv() : { ...baseEnv(), CLAUDE_CONFIG_DIR: w.claudeDir, CLAUDE_SYNC_HOME: w.syncHome };
  const installer = path.join(localBase(), "conversations-app", "_sync", "install.mjs");
  await new Promise<void>((done) =>
    execFile(process.execPath, [installer, "--moved-from", from, "--upload-later"], { env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, windowsHide: true, timeout: 10 * 60_000, encoding: "utf8" }, (e, out, err) => {
      // (Then its terminal chats still sync, through the website version's folder.)
      if (e) log("setup", `${id}'s hooks still use the website's version: ${`${out}${err}`.trim().slice(-400)}`);
      done();
    }),
  );
  // Only a program outside this app's private storage can write where that command is.
  const cmd = path.join(oldLocal(), "Microsoft", "WindowsApps", `claude-${id}.cmd`);
  if (!fs.existsSync(cmd)) return;
  const exe = /^"([^"]+\.exe)" %\*/m.exec(fs.readFileSync(cmd, "utf8"))?.[1]?.replace(/%%/g, "%") ?? "claude";
  const made = path.join(setupDir(), `claude-${id}.cmd`);
  fs.writeFileSync(made, launcherScript("win32", exe, { CLAUDE_CONFIG_DIR: env.CLAUDE_CONFIG_DIR, CLAUDE_SYNC_HOME: env.CLAUDE_SYNC_HOME }, name));
  const code = await runOutside("try { Copy-Item -LiteralPath $env:PIGEON_FROM -Destination $env:PIGEON_TO -Force -ErrorAction Stop; exit 0 } catch { exit 1 }", { PIGEON_FROM: made, PIGEON_TO: cmd });
  fs.rmSync(made, { force: true });
  if (code) log("setup", `claude-${id} still starts with the website version's folders`);
}
