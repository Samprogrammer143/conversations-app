// Runs a program outside the Microsoft Store app's private storage.
//
// What a Store app starts shares its container: the folders it adds to %LOCALAPPDATA% and what it
// writes to the registry are seen by that app alone. A tool installed that way would be missing
// from every terminal. Windows has a switch for exactly this (the "desktop app breakaway" process
// attribute): the program, and all it starts, runs as if you had started it yourself.
// Only a native call can set it, so a small PowerShell helper makes it.

import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { localBase } from "../../shared/dirs";

const HELPER = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System; using System.ComponentModel; using System.Runtime.InteropServices; using System.Text;
public static class Outside {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct SI { public int cb; public string r1, desk, title; public int x, y, xs, ys, xc, yc, fill, flags; public short show, cb2; public IntPtr r2, i, o, e; }
  [StructLayout(LayoutKind.Sequential)] struct SIX { public SI si; public IntPtr attrs; }
  [StructLayout(LayoutKind.Sequential)] struct PI { public IntPtr p, t; public int pid, tid; }
  [DllImport("kernel32", SetLastError=true)] static extern bool InitializeProcThreadAttributeList(IntPtr l, int n, int f, ref IntPtr size);
  [DllImport("kernel32", SetLastError=true)] static extern bool UpdateProcThreadAttribute(IntPtr l, uint f, IntPtr a, ref uint v, IntPtr size, IntPtr p, IntPtr r);
  [DllImport("kernel32", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool CreateProcessW(string app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inh, uint flags, IntPtr env, string dir, ref SIX si, out PI pi);
  [DllImport("kernel32")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
  [DllImport("kernel32")] static extern bool GetExitCodeProcess(IntPtr h, out int code);
  public static int Run(string cmd) {
    IntPtr size = IntPtr.Zero; InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref size);
    IntPtr list = Marshal.AllocHGlobal(size);
    if (!InitializeProcThreadAttributeList(list, 1, 0, ref size)) throw new Win32Exception();
    uint outside = 1;
    if (!UpdateProcThreadAttribute(list, 0, (IntPtr)0x00020012, ref outside, (IntPtr)4, IntPtr.Zero, IntPtr.Zero)) throw new Win32Exception();
    SIX si = new SIX(); si.si.cb = Marshal.SizeOf(typeof(SIX)); si.attrs = list; PI pi;
    if (!CreateProcessW(null, new StringBuilder(cmd), IntPtr.Zero, IntPtr.Zero, false, 0x00080000 | 0x08000000, IntPtr.Zero, null, ref si, out pi)) throw new Win32Exception();
    WaitForSingleObject(pi.p, 0xFFFFFFFF); int code; GetExitCodeProcess(pi.p, out code); return code;
  }
}
"@
exit [Outside]::Run($env:PIGEON_RUN)
`;

const powershell = () => path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
const FLAGS = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass"];

/** Files the set-up needs for a moment: in the home folder, as Windows' temporary folder is private to a Store app. */
export function setupDir(): string {
  const d = path.join(localBase(), "setup");
  fs.mkdirSync(d, { recursive: true });
  return d;
}

/** Runs a PowerShell script in this app's own surroundings, and its output (null: it failed). */
export function runPowerShell(script: string, env: Record<string, string> = {}, timeoutMs = 60_000): Promise<string | null> {
  return new Promise((resolve) => execFile(powershell(), [...FLAGS, "-Command", script], { windowsHide: true, timeout: timeoutMs, env: { ...process.env, ...env }, encoding: "utf8" }, (err, out) => resolve(err ? null : out)));
}

/** Tools' own commands for the Store's version, run outside it: a terminal has to find what they put there. */
export const OUTSIDE = {
  codex: "npm.cmd install -g '@openai/codex'; exit $LASTEXITCODE",
  agy: "$ErrorActionPreference = 'Stop'; try { Invoke-RestMethod https://antigravity.google/cli/install.ps1 | Invoke-Expression } catch { exit 1 }; exit 0",
  /** Antigravity where terminals see it, installed if it isn't there or doesn't start (half an install): 0 once it does. (Google's installer does nothing while there is any agy.exe, so a broken one is moved aside first.) */
  agyVisible: "$ErrorActionPreference = 'Stop'; $exe = Join-Path $env:LOCALAPPDATA 'agy\\bin\\agy.exe'; function Works { try { if (-not (Test-Path -LiteralPath $exe)) { return $false }; $null = & $exe --version; return $LASTEXITCODE -eq 0 } catch { return $false } }; if (Works) { exit 0 }; $aside = \"$exe.broken\"; try { if (Test-Path -LiteralPath $exe) { Move-Item -LiteralPath $exe -Destination $aside -Force }; Invoke-RestMethod https://antigravity.google/cli/install.ps1 | Invoke-Expression } catch { }; $ok = Works; if (Test-Path -LiteralPath $aside) { if ($ok) { Remove-Item -LiteralPath $aside -Force -ErrorAction SilentlyContinue } elseif (-not (Test-Path -LiteralPath $exe)) { Move-Item -LiteralPath $aside -Destination $exe } }; if ($ok) { exit 0 }; exit 1",
  agyUpdate: "& $env:PIGEON_AGY update; exit $LASTEXITCODE",
};
/** One of those, given up on after a while (it isn't stopped: half an install is worse than a late one). */
export const runToolOutside = (script: string, timeoutMs: number, env: Record<string, string> = {}): Promise<number | "late"> => {
  let timer: NodeJS.Timeout;
  const late = new Promise<"late">((r) => (timer = setTimeout(() => r("late"), timeoutMs)));
  return Promise.race([runOutside(script, env), late]).finally(() => clearTimeout(timer));
};

/**
 * The Store version's private copy of %LOCALAPPDATA%: what was installed from inside it is there,
 * and no terminal sees it. (Its folder is named after the app's own in WindowsApps.)
 */
export function privateLocal(resources = process.resourcesPath, local = process.env.LOCALAPPDATA): string | null {
  const m = /[\\/]WindowsApps[\\/]([^\\/_]+)_[^\\/]*_([a-z0-9]{13})(?=[\\/]|$)/i.exec(resources ?? "");
  return m && local ? path.join(local, "Packages", `${m[1]}_${m[2]}`, "LocalCache", "Local") : null;
}

/** Runs a PowerShell script outside the app's private storage; its exit code (-1: it couldn't be started). */
export function runOutside(script: string, env: Record<string, string> = {}): Promise<number> {
  const dir = setupDir();
  const helper = path.join(dir, `${randomUUID()}.ps1`);
  const file = path.join(dir, `${randomUUID()}.ps1`);
  // (With a mark of its encoding, or Windows' PowerShell reads a name like "Şule" wrongly.)
  fs.writeFileSync(helper, `\ufeff${HELPER}`);
  fs.writeFileSync(file, `\ufeff${script}`);
  const inner = `"${powershell()}" ${FLAGS.join(" ")} -File "${file}"`;
  return new Promise((resolve) => {
    execFile(powershell(), [...FLAGS, "-File", helper], { windowsHide: true, env: { ...process.env, ...env, PIGEON_RUN: inner }, encoding: "utf8" }, (err) => {
      for (const f of [helper, file]) fs.rmSync(f, { force: true });
      const code = (err as { code?: unknown } | null)?.code;
      resolve(!err ? 0 : typeof code === "number" ? code : -1);
    });
  });
}
