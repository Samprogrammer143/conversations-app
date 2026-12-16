// Windows Hello before the app signs in for a model (Figma B8: "Ask for Windows Hello first").
// The PIN, fingerprint or face prompt is Windows' own (UserConsentVerifier), started from a
// PowerShell that waits for it; the app only learns whether you confirmed. On a Mac, or a PC
// without Hello set up, it says so, and the app asks with its own approval card instead.

import { execFile } from "node:child_process";

export type HelloResult = "verified" | "refused" | "unavailable";

const SCRIPT = (message: string) => `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Security.Credentials.UI.UserConsentVerifier, Windows.Security.Credentials.UI, ContentType = WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' } | Select-Object -First 1
function Await($op, $type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
$available = Await ([Windows.Security.Credentials.UI.UserConsentVerifier]::CheckAvailabilityAsync()) ([Windows.Security.Credentials.UI.UserConsentVerifierAvailability])
if ($available -ne 'Available') { 'unavailable'; exit 0 }
$result = Await ([Windows.Security.Credentials.UI.UserConsentVerifier]::RequestVerificationAsync(${JSON.stringify(message).replace(/\$/g, "`$")})) ([Windows.Security.Credentials.UI.UserConsentVerificationResult])
if ($result -eq 'Verified') { 'verified' } else { 'refused' }
`;

/** Asks Windows Hello; at most two minutes, after which it counts as refused. */
export function askHello(message: string): Promise<HelloResult> {
  // Tests: a stand-in answer, never a real prompt.
  const fake = process.env.CONVERSATIONS_TEST_HELLO;
  if (fake === "verified" || fake === "refused" || fake === "unavailable") return Promise.resolve(fake);
  if (process.platform !== "win32") return Promise.resolve("unavailable");
  const encoded = Buffer.from(SCRIPT(message.slice(0, 200)), "utf16le").toString("base64");
  return new Promise((resolve) => {
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded], { windowsHide: true, timeout: 120_000 }, (err, stdout) => {
      const said = String(stdout).trim().split(/\r?\n/).pop();
      if (said === "verified" || said === "refused" || said === "unavailable") return resolve(said);
      // PowerShell couldn't reach Windows Hello at all: the app asks instead.
      resolve(err && (err as NodeJS.ErrnoException & { killed?: boolean }).killed ? "refused" : "unavailable");
    });
  });
}
