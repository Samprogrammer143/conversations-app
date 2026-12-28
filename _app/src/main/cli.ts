// Claude Code in a terminal window of its own, the folder a chat works in on this PC,
// and the newest copy of a conversation brought into that folder.

import fs from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
import { app, dialog, type BrowserWindow } from "electron";
import { hasWindowsTerminal, refreshClaude } from "./claude";
import { macTerminalCommand, terminalCommand } from "./launch";
import { openTerminal } from "./mac";
import { showPointer } from "./pointer";
import type { PullOutcome } from "./handover";
import { safeFolderName } from "./resume-folder";
import { detectEngineVersion, runEngineSerial } from "./sync/engine-bridge";
import { log } from "./log";
import { PC } from "./words";

/**
 * A chat from another PC, whose folder isn't known here: says what is being asked first
 * (Windows' folder picker shows no explanation), then your copy of the project or a new folder.
 */
export async function chooseFolder(win: BrowserWindow | null, projectLabel: string, fromOtherPc = true): Promise<string | null> {
  const ask: Electron.MessageBoxOptions = {
    type: "question",
    title: "Pigeon",
    message: `Where should Claude work on this ${PC}?`,
    detail: fromOtherPc
      ? `This chat ran in ${projectLabel} on another PC, and this ${PC} doesn't know that folder. Pick your copy of the project, or start with a new empty folder. The whole conversation comes along, but files that are only on the other PC don't.`
      : `This ${PC} doesn't know where ${projectLabel} is yet. Pick your copy of the project, or start with a new empty folder.`,
    buttons: ["Pick my copy", "New empty folder", "Cancel"],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
  };
  // (It often opens straight after typing, a message or a shortcut: the pointer would stay
  // hidden over it. pointer.ts)
  await showPointer();
  const { response } = win ? await dialog.showMessageBox(win, ask) : await dialog.showMessageBox(ask);
  if (response === 2) return null;
  if (response === 1) {
    // New and empty, as it says: one that already has files gets a number.
    const base = path.join(app.getPath("documents"), safeFolderName(projectLabel));
    let dir = base;
    try {
      for (let i = 2; fs.existsSync(dir) && (!fs.statSync(dir).isDirectory() || fs.readdirSync(dir).length); i++) dir = `${base} ${i}`;
      fs.mkdirSync(dir, { recursive: true });
      return dir;
    } catch (e) {
      log("cli", `could not make ${dir}: ${(e as Error).message}`);
      return null;
    }
  }
  const opts = { title: `Your copy of ${projectLabel}`, properties: ["openDirectory" as const], buttonLabel: "Use this folder" };
  // (Again: the question may have been answered with the keyboard, or the first move come
  // too late to reach the app.)
  await showPointer();
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
}

/** Downloads, the Desktop or the home folder: fine for one chat, never remembered as a project's folder. */
export function isGenericFolder(p: string): boolean {
  const same = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
  return (["downloads", "desktop", "home"] as const).some((n) => same(p, app.getPath(n)));
}

const isMac = process.platform === "darwin";
/** The terminal Claude Code opens in, as the messages name it. */
const TERMINAL = isMac ? "Terminal" : "Windows Terminal";

export function launchInTerminal(folder: string, exe: string, args: string[]): void {
  // (A Mac: osascript, whose answer says whether macOS let Conversations open Terminal.)
  if (isMac) return openTerminal(macTerminalCommand(folder, exe, args), "carry on in Claude Code");
  const c = terminalCommand(folder, exe, args, hasWindowsTerminal());
  const child = spawn(c.file, c.args, { cwd: folder, detached: true, stdio: "ignore", windowsHide: c.file !== "wt.exe" });
  child.on("error", (e) => log("cli", `could not start ${c.file}: ${e.message}`));
  child.unref();
}

/**
 * Brings the newest copy of a conversation into cwd's Claude Code folder.
 * null when this PC's sync engine can't (version 2).
 */
export async function pullConversation(id: string, cwd: string, into = false): Promise<PullOutcome | null> {
  if ((await detectEngineVersion()) < 3) return null;
  const r = await runEngineSerial<{ ok?: boolean; code?: string; dest?: string; err?: string; status?: string }>(["pull", id, "--cwd", cwd, "--json", ...(into ? ["--into-cwd"] : [])], { timeoutMs: 5 * 60_000 });
  if (r.json?.code === "live") return { ok: false, live: true };
  if (r.json?.ok && r.json.dest) return { ok: true, dest: r.json.dest, wrote: r.json.status !== "same" };
  const err = r.json?.err ?? r.stderr.split(/\r?\n/).find((l) => l.trim()) ?? null;
  log("cli", `pull of ${id.slice(0, 8)} failed: ${err ?? `exit ${r.code}`}`);
  return { ok: false, err };
}

export async function newChatInCli(folder: string): Promise<{ ok: boolean; message: string }> {
  const claude = await refreshClaude();
  if (!claude.own) return { ok: false, message: `Claude Code isn't installed on this ${PC}` };
  launchInTerminal(folder, process.env.CONVERSATIONS_CLAUDE_LAUNCHER || claude.own.path, []);
  return { ok: true, message: `Claude Code started in ${TERMINAL}` };
}
