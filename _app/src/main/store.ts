// What the Microsoft Store's version does Windows' own way: its package (scripts/dist-store.mjs)
// declares it, and only what can change while it runs is here.

import { execFile } from "node:child_process";
import path from "node:path";
import { log } from "./log";

/** The start-up entry's name in the package. */
export const STARTUP_TASK = "PigeonStartup";

/**
 * Starts the app at login, or stops doing so, through the package's start-up entry. Windows has
 * the last word: turned off in Task Manager or Settings, it stays off until you turn it on there.
 * (PowerShell is the one way to that part of Windows without a native module; started from here
 * it counts as this app.)
 */
export function setStoreStartAtLogin(on: boolean): void {
  const script = [
    "$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'",
    "Add-Type -AssemblyName System.Runtime.WindowsRuntime",
    "$as = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]",
    "function Wait-For($op, $type) { $t = $as.MakeGenericMethod($type).Invoke($null, @($op)); [void]$t.Wait(10000); $t.Result }",
    // (Each type by its full name: PowerShell only finds Windows' own ones that way.)
    "$T = [Windows.ApplicationModel.StartupTask, Windows.ApplicationModel, ContentType = WindowsRuntime]",
    "$S = [Windows.ApplicationModel.StartupTaskState, Windows.ApplicationModel, ContentType = WindowsRuntime]",
    // (By package: this helper isn't known as the package's app, only as part of it.)
    `$task = (Wait-For ($T::GetForCurrentPackageAsync()) ([System.Collections.Generic.IReadOnlyList\`1].MakeGenericType($T))) | Where-Object { $_.TaskId -eq '${STARTUP_TASK}' }`,
    on ? "if (\"$($task.State)\" -eq 'Disabled') { [void](Wait-For ($task.RequestEnableAsync()) $S) }" : "if (\"$($task.State)\" -eq 'Enabled') { $task.Disable() }",
    "\"$($task.State)\"",
  ].join("; ");
  const powershell = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  execFile(powershell, ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], { windowsHide: true, timeout: 30_000 }, (e, out, err) => {
    const state = out.trim();
    if (e) log("app", `could not ${on ? "set" : "clear"} start at login: ${(err || e.message).trim().slice(0, 300)}`);
    else if (on !== state.startsWith("Enabled")) log("app", `start at login is ${state} in Windows' own settings, which has the last word`);
  });
}
