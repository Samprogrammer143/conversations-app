// The tools Pigeon works with, on a PC that may have none: found, and installed from their
// makers (git-scm's own builds, nodejs.org, claude.ai). Git's and Node's are run only when the hash
// is the one the maker lists and the signature is that maker's. Claude Code comes by Anthropic's own
// install script, over https from claude.ai, which checks what it downloads itself.
// (Not with winget: a PC can be without it.)

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ChatToolId, SetupToolId } from "../../shared/types";
import { installAgy } from "../antigravity/account";
import { agyInstall } from "../antigravity/locate";
import { installCodex } from "../codex/account";
import { codexInstall } from "../codex/locate";
import { findClaudeNow } from "../claude";
import { log } from "../log";
import { runOutside, runPowerShell, setupDir } from "./outside";

/** (In the order they're installed: Codex comes with Node's npm.) */
export const TOOLS: SetupToolId[] = ["git", "node", "claude", "codex", "agy"];
export const isChatTool = (id: string): id is ChatToolId => id === "claude" || id === "codex" || id === "agy";

const isFile = (p: string) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

/** A program in the folders this process looks in, or in its installer's usual ones (then added to them). */
function find(name: string, usual: string[]): string | null {
  const dirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  for (const d of dirs) if (isFile(path.join(d, name))) return path.join(d, name);
  const d = usual.find((u) => isFile(path.join(u, name)));
  if (!d) return null;
  process.env.PATH = [...dirs, d].join(path.delimiter);
  return path.join(d, name);
}

export function findTool(id: SetupToolId): string | null {
  const pf = programFiles ?? (process.env.ProgramFiles || "C:\\Program Files");
  const local = process.env.LOCALAPPDATA || "";
  if (id === "git") return find("git.exe", [path.join(pf, "Git", "cmd"), path.join(local, "Programs", "Git", "cmd")]);
  if (id === "node") return find("node.exe", [path.join(pf, "nodejs"), path.join(local, "Programs", "nodejs")]);
  if (id === "codex") return codexInstall(true).path;
  if (id === "agy") return agyInstall(true).path;
  return findClaudeNow() ?? find("claude.exe", []) ?? find("claude.cmd", []);
}

/** The PATH an installer has just changed: a program that is running keeps the one it started with. */
export async function refreshPath(): Promise<void> {
  const out = await runPowerShell("[Console]::OutputEncoding = [Text.Encoding]::UTF8; [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')");
  if (!out) return;
  process.env.PATH = mergePath(process.env.PATH ?? "", out.trim());
}
export function mergePath(now: string, added: string): string {
  const seen = new Set<string>();
  return `${now};${added}`
    .split(";")
    .map((d) => d.trim())
    .filter((d) => d && !seen.has(d.toLowerCase().replace(/\\+$/, "")) && seen.add(d.toLowerCase().replace(/\\+$/, "")))
    .join(";");
}

// ------------------------------------------------------------ downloads

export interface Download {
  url: string;
  sha256: string;
  file: string;
}
interface GitRelease {
  assets?: { name?: string; browser_download_url?: string; digest?: string }[];
}
interface NodeRelease {
  version?: string;
  lts?: string | false;
  files?: string[];
}

/** Git for Windows' newest installer, from its release on GitHub. */
export function gitDownload(r: GitRelease): Download | null {
  const a = (r.assets ?? []).find((x) => /^Git-[\d.]+-64-bit\.exe$/.test(x.name ?? ""));
  const sha = /^sha256:([0-9a-f]{64})$/i.exec(a?.digest ?? "")?.[1];
  if (!a || !sha || !a.browser_download_url?.startsWith("https://github.com/git-for-windows/git/releases/download/")) return null;
  return { url: a.browser_download_url, sha256: sha.toLowerCase(), file: a.name! };
}
/** Node's newest long-term version. */
export function nodeVersion(list: NodeRelease[]): string | null {
  return list.find((r) => r.lts && /^v\d+\.\d+\.\d+$/.test(r.version ?? "") && r.files?.includes("win-x64-msi"))?.version ?? null;
}
export function nodeDownload(version: string, sums: string): Download | null {
  const file = `node-${version}-x64.msi`;
  const sha = sums.split(/\r?\n/).map((l) => l.trim().split(/\s+/)).find(([, name]) => name === file)?.[0];
  return sha && /^[0-9a-f]{64}$/i.test(sha) ? { url: `https://nodejs.org/dist/${version}/${file}`, sha256: sha.toLowerCase(), file } : null;
}

const SIGNER = { git: "CN=Johannes Schindelin,", node: "CN=OpenJS Foundation," };

const get = async (url: string, signal: AbortSignal) => {
  const r = await fetch(url, { headers: { "user-agent": "pigeon-setup" }, signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) });
  if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`);
  return r;
};

export async function whichDownload(id: "git" | "node", signal: AbortSignal): Promise<Download> {
  let d: Download | null;
  if (id === "git") d = gitDownload((await (await get("https://api.github.com/repos/git-for-windows/git/releases/latest", signal)).json()) as GitRelease);
  else {
    const v = nodeVersion((await (await get("https://nodejs.org/dist/index.json", signal)).json()) as NodeRelease[]);
    d = v ? nodeDownload(v, await (await get(`https://nodejs.org/dist/${v}/SHASUMS256.txt`, signal)).text()) : null;
  }
  if (!d) throw new Error("no installer with a hash is listed");
  return d;
}

/** Downloads an installer, checks its hash and who signed it, and gives its path. */
export async function download(id: "git" | "node", d: Download, signal: AbortSignal): Promise<string> {
  const file = path.join(setupDir(), d.file);
  // (No limit on the whole of it, for a slow line: only on a minute without anything arriving.)
  const stalled = new AbortController();
  let timer = setTimeout(() => stalled.abort(), 60_000);
  const out = fs.createWriteStream(file);
  const failed = new Promise<never>((_, no) => out.once("error", no));
  failed.catch(() => {});
  const hash = createHash("sha256");
  try {
    const r = await fetch(d.url, { signal: AbortSignal.any([signal, stalled.signal]) });
    if (!r.ok || !r.body) throw new Error(`${new URL(d.url).host} answered ${r.status}`);
    for await (const part of r.body as unknown as AsyncIterable<Uint8Array>) {
      clearTimeout(timer);
      timer = setTimeout(() => stalled.abort(), 60_000);
      hash.update(part);
      if (!out.write(part)) await Promise.race([new Promise((r) => out.once("drain", r)), failed]);
    }
    await Promise.race([new Promise<void>((r) => out.end(r)), failed]);
    if (hash.digest("hex") !== d.sha256) throw new Error("the download isn't the file its maker lists");
    const signer = await runPowerShell("$s = Get-AuthenticodeSignature -LiteralPath $env:PIGEON_FILE; \"$($s.Status)|$($s.SignerCertificate.Subject)\"", { PIGEON_FILE: file });
    if (!signer?.startsWith(`Valid|${SIGNER[id]}`)) throw new Error(`the download isn't signed by its maker (${signer?.trim() || "no answer"})`);
    return file;
  } catch (e) {
    out.destroy();
    fs.rmSync(file, { force: true });
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// ------------------------------------------------------------ installing

/** What Windows answers when you say No to its permission prompt. */
const REFUSED = 1223;
/** An installer that finished, but wants a restart of the PC some time. */
const RESTART_LATER = 3010;

/** Starts the installer and waits for it (through the shell: that is what shows Windows' permission prompt). */
const RUN_INSTALLER = `
try {
  if ($env:PIGEON_KIND -eq 'node') { $p = Start-Process msiexec.exe -Verb RunAs -ArgumentList ('/i "' + $env:PIGEON_FILE + '" /qn /norestart') -Wait -PassThru }
  else { $p = Start-Process -FilePath $env:PIGEON_FILE -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /NOCANCEL /SP-' -Wait -PassThru }
  exit $p.ExitCode
} catch {
  $e = $_.Exception; while ($e) { if ($e.NativeErrorCode -eq ${REFUSED}) { exit ${REFUSED} }; $e = $e.InnerException }
  exit 1
}`;

/** Anthropic's own installer, then its folder on your PATH if it left that to you (what is there stays as it is written). */
const INSTALL_CLAUDE = `
$ErrorActionPreference = 'Stop'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12; $s = Invoke-RestMethod https://claude.ai/install.ps1 } catch { exit 2 }
# (In a PowerShell of its own: the installer ends the one it runs in.)
$f = Join-Path $PSScriptRoot 'claude-install.ps1'
[IO.File]::WriteAllText($f, [string]$s)
& (Join-Path $PSHOME 'powershell.exe') -NoProfile -ExecutionPolicy Bypass -File $f
Remove-Item -LiteralPath $f -ErrorAction SilentlyContinue
$bin = Join-Path $env:USERPROFILE '.local\\bin'
if (-not (Test-Path (Join-Path $bin 'claude.exe'))) { exit 1 }
$k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
$now = [string]$k.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
$there = $now.Split(';') | Where-Object { [Environment]::ExpandEnvironmentVariables($_).TrimEnd('\\') -eq $bin }
if (-not $there) {
  $kind = if ($now) { $k.GetValueKind('Path') } else { [Microsoft.Win32.RegistryValueKind]::ExpandString }
  $k.SetValue('Path', (@($now.TrimEnd(';'), $bin) | Where-Object { $_ }) -join ';', $kind)
  # Tells the programs that are open: a terminal opened from now on finds claude.
  [Environment]::SetEnvironmentVariable('PIGEON_SETUP', $null, 'User')
}
exit 0`;

const offline = (e: unknown) => /fetch failed|ENOTFOUND|EAI_AGAIN|ECONN|ETIMEDOUT|timed? ?out|network|aborted due to timeout|operation was aborted/i.test(String((e as Error)?.message ?? e) + String((e as { cause?: unknown })?.cause ?? ""));
const NO_INTERNET = "It couldn't be downloaded. Check the internet connection, then try again.";

export interface Installed {
  ok: boolean;
  err?: string;
}

/**
 * Tests of the window use stand-ins, never real installers: a script of theirs that is started
 * with the tool's name. Never in the installed app.
 */
let standIn: string | null = null;
/** ...and look for them in a folder of theirs (Windows sets ProgramFiles anew for every program). */
let programFiles: string | null = null;
export function useStandIn(script: string, folder: string | null) {
  standIn = script;
  programFiles = folder;
}

export async function installTool(id: SetupToolId, signal: AbortSignal): Promise<Installed> {
  if (standIn) {
    const code = await new Promise<number>((r) => execFile(process.execPath, [standIn!, id], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, windowsHide: true }, (e) => r(e ? Number((e as { code?: unknown }).code) || 1 : 0)));
    return code === 0 ? { ok: true } : why(code === 3 ? REFUSED : code);
  }
  if (id === "codex" && !findTool("node")) return { ok: false, err: "It needs Node.js first." };
  if (id === "codex" || id === "agy") {
    const r = await (id === "codex" ? installCodex() : installAgy());
    log("setup", r.ok ? `${id} is installed` : `${id} couldn't be installed: ${r.err}`);
    await refreshPath();
    return r;
  }
  let file: string | null = null;
  let code: number;
  try {
    if (id === "claude") code = await runOutside(INSTALL_CLAUDE);
    else {
      file = await download(id, await whichDownload(id, signal), signal);
      if (signal.aborted) return { ok: false, err: "Stopped" };
      code = await runOutside(RUN_INSTALLER, { PIGEON_KIND: id, PIGEON_FILE: file });
    }
  } catch (e) {
    if (signal.aborted) return { ok: false, err: "Stopped" };
    log("setup", `${id} couldn't be downloaded: ${(e as Error).message}`);
    return { ok: false, err: offline(e) ? NO_INTERNET : "Its download couldn't be checked, so it wasn't installed. Try again in a little while." };
  } finally {
    if (file) fs.rmSync(file, { force: true });
  }
  log("setup", `${id}'s installer ended with ${code}`);
  await refreshPath();
  if (findTool(id)) return { ok: true };
  if (id === "claude" && code === 2) return { ok: false, err: NO_INTERNET };
  return why(code);
}

function why(code: number): Installed {
  // (Windows Installer has a number of its own for the same No.)
  if (code === REFUSED || code === 1602) return { ok: false, err: "Windows didn’t give permission. Try again, and choose Yes when it asks." };
  if (code === 1618) return { ok: false, err: "Windows is installing something else. Try again when it's done." };
  if (code === 0 || code === RESTART_LATER) return { ok: false, err: "It was installed but can't be found yet. Restart Windows, then open Pigeon again." };
  return { ok: false, err: "Its installer stopped. Try again, or install it yourself." };
}
