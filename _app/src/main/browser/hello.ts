// Windows Hello for saved passwords (Figma B8: "Ask for Windows Hello first"). The app keeps a
// Windows Hello key of its own (KeyCredentialManager, "Conversations saved passwords"); its
// private half never leaves Windows, and using it takes your PIN, fingerprint or face. Saved
// passwords are locked with a key made from its signature over a fixed challenge, so they can
// only be opened after you confirm. A PowerShell runs Windows' prompt and hands back only the
// signature; what it shows is passed in an environment variable, never written into the script.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";

const KEY_NAME = "Conversations saved passwords";

const SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Security.Credentials.KeyCredentialManager, Windows.Security.Credentials, ContentType = WindowsRuntime]
$null = [Windows.Security.Cryptography.CryptographicBuffer, Windows.Security.Cryptography, ContentType = WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' } | Select-Object -First 1
function Await($op, $type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
if (-not (Await ([Windows.Security.Credentials.KeyCredentialManager]::IsSupportedAsync()) ([bool]))) { 'unavailable'; exit 0 }
$name = $env:CV_HELLO_KEY
$r = Await ([Windows.Security.Credentials.KeyCredentialManager]::OpenAsync($name)) ([Windows.Security.Credentials.KeyCredentialRetrievalResult])
if ($r.Status -eq 'NotFound') { $r = Await ([Windows.Security.Credentials.KeyCredentialManager]::RequestCreateAsync($name, [Windows.Security.Credentials.KeyCredentialCreationOption]::FailIfExists)) ([Windows.Security.Credentials.KeyCredentialRetrievalResult]) }
if ($r.Status -eq 'UserCanceled') { 'refused'; exit 0 }
if ($r.Status -ne 'Success') { 'unavailable'; exit 0 }
$challenge = [Windows.Security.Cryptography.CryptographicBuffer]::DecodeFromBase64String($env:CV_HELLO_CHALLENGE)
$s = Await ($r.Credential.RequestSignAsync($challenge)) ([Windows.Security.Credentials.KeyCredentialOperationResult])
if ($s.Status -eq 'UserCanceled' -or $s.Status -eq 'UserPrefersPassword') { 'refused'; exit 0 }
if ($s.Status -ne 'Success') { 'unavailable'; exit 0 }
'sig:' + [Windows.Security.Cryptography.CryptographicBuffer]::EncodeToBase64String($s.Result)
`;

/**
 * Asks Windows Hello to sign `challenge` (the same signature every time, for the same challenge).
 * At most two minutes. "unavailable": a Mac, or a PC without Hello set up; the app then uses the
 * operating system's encryption instead, and asks with its approval card.
 */
export function helloSign(challenge: Buffer, reason: string): Promise<Buffer | "refused" | "unavailable"> {
  // Tests: a stand-in, never a real prompt (the same "signature" for the same challenge).
  const fake = process.env.CONVERSATIONS_TEST_HELLO;
  if (fake === "refused" || fake === "unavailable") return Promise.resolve(fake);
  if (fake === "verified") return Promise.resolve(createHash("sha256").update("test-hello").update(challenge).digest());
  if (process.platform !== "win32") return Promise.resolve("unavailable");
  const encoded = Buffer.from(SCRIPT, "utf16le").toString("base64");
  const env = { ...process.env, CV_HELLO_KEY: KEY_NAME, CV_HELLO_CHALLENGE: challenge.toString("base64"), CV_HELLO_REASON: reason.slice(0, 200) };
  return new Promise((resolve) => {
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded], { windowsHide: true, timeout: 120_000, env }, (err, stdout) => {
      const said = String(stdout).trim().split(/\r?\n/).pop() ?? "";
      if (said.startsWith("sig:")) return resolve(Buffer.from(said.slice(4), "base64"));
      if (said === "refused" || said === "unavailable") return resolve(said);
      // Ran out of time (you didn't answer): refused. Couldn't reach Windows Hello at all: unavailable.
      resolve(err && (err as { killed?: boolean }).killed ? "refused" : "unavailable");
    });
  });
}
