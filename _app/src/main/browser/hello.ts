// Windows Hello for saved passwords (Figma B8: "Ask for Windows Hello first"). The app keeps a
// Windows Hello key of its own (KeyCredentialManager, "Conversations saved passwords"); its
// private half never leaves Windows, and using it takes your PIN, fingerprint or face. Saved
// passwords are locked with a key made from its signature over a fixed challenge, so they can
// only be opened after you confirm. A PowerShell runs Windows' prompt and hands back only the
// signature; what it shows is passed in an environment variable, never written into the script.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";

const KEY_NAME = "Conversations saved passwords";

// PowerShell 5.1 sees WinRT IBuffer values as System.__ComObject. Passing them
// directly to a typed method can fail conversion, even on a PC with Hello set up.
// Invoke the same Windows methods through .NET so the original buffer is preserved.
export const WINDOWS_BUFFER_METHODS = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Security.Credentials.KeyCredentialManager, Windows.Security.Credentials, ContentType = WindowsRuntime]
$null = [Windows.Security.Cryptography.CryptographicBuffer, Windows.Security.Cryptography, ContentType = WindowsRuntime]
$signMethod = [Windows.Security.Credentials.KeyCredential].GetMethod('RequestSignAsync')
$encodeMethod = [Windows.Security.Cryptography.CryptographicBuffer].GetMethod('EncodeToBase64String')
function Invoke-BufferMethod($method, $target, $buffer) {
  $parameters = [object[]]::new(1)
  $parameters[0] = $buffer
  $method.Invoke($target, $parameters)
}
`;

const SCRIPT = `
$step = 'start'
try {
${WINDOWS_BUFFER_METHODS}
  $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' } | Select-Object -First 1
  function Await($op, $type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
  $step = 'support'
  if (-not (Await ([Windows.Security.Credentials.KeyCredentialManager]::IsSupportedAsync()) ([bool]))) { 'unavailable'; exit 0 }
  $step = 'open'
  $name = $env:CV_HELLO_KEY
  $r = Await ([Windows.Security.Credentials.KeyCredentialManager]::OpenAsync($name)) ([Windows.Security.Credentials.KeyCredentialRetrievalResult])
  if ($r.Status -eq 'NotFound') {
    $step = 'create'
    $r = Await ([Windows.Security.Credentials.KeyCredentialManager]::RequestCreateAsync($name, [Windows.Security.Credentials.KeyCredentialCreationOption]::FailIfExists)) ([Windows.Security.Credentials.KeyCredentialRetrievalResult])
  }
  if ($r.Status -eq 'UserCanceled' -or $r.Status -eq 'UserPrefersPassword') { 'refused'; exit 0 }
  if ($r.Status -ne 'Success') { 'failed:' + $step; exit 0 }
  $step = 'sign'
  $challenge = [Windows.Security.Cryptography.CryptographicBuffer]::DecodeFromBase64String($env:CV_HELLO_CHALLENGE)
  $op = Invoke-BufferMethod $signMethod $r.Credential $challenge
  $s = Await $op ([Windows.Security.Credentials.KeyCredentialOperationResult])
  if ($s.Status -eq 'UserCanceled' -or $s.Status -eq 'UserPrefersPassword') { 'refused'; exit 0 }
  if ($s.Status -ne 'Success') { 'failed:sign'; exit 0 }
  $step = 'encode'
  $encoded = Invoke-BufferMethod $encodeMethod $null $s.Result
  'sig:' + $encoded
} catch {
  'failed:' + $step
}
`;

// Never include subprocess output, exceptions or signature data in a user-facing error.
export function parseHelloReply(reply: string): Buffer | "refused" | "unavailable" {
  if (reply === "refused" || reply === "unavailable") return reply;
  if (reply.startsWith("sig:")) {
    const value = reply.slice(4);
    const bytes = Buffer.from(value, "base64");
    if (bytes.length && bytes.toString("base64") === value) return bytes;
  }
  switch (reply) {
    case "failed:support": throw new Error("Conversations couldn't check Windows Hello availability. Try again.");
    case "failed:open": throw new Error("Windows Hello couldn't open the key for Conversations. Try again.");
    case "failed:create": throw new Error("Windows Hello couldn't create a key for Conversations. Try again.");
    case "failed:sign": throw new Error("Windows Hello couldn't complete verification for Conversations. Try again.");
    case "failed:encode": throw new Error("Conversations couldn't process the Windows Hello response. Try again.");
    default: throw new Error("Conversations couldn't run the Windows Hello helper. Try again.");
  }
}

/** Ask Windows Hello to sign the challenge. Only unsupported devices report unavailable. */
export function helloSign(challenge: Buffer, reason: string): Promise<Buffer | "refused" | "unavailable"> {
  // Tests: a stand-in, never a real prompt (the same "signature" for the same challenge).
  const fake = process.env.CONVERSATIONS_TEST_HELLO;
  if (fake === "refused" || fake === "unavailable") return Promise.resolve(fake);
  if (fake === "verified") return Promise.resolve(createHash("sha256").update("test-hello").update(challenge).digest());
  if (process.platform !== "win32") return Promise.resolve("unavailable");
  const encoded = Buffer.from(SCRIPT, "utf16le").toString("base64");
  const env = { ...process.env, CV_HELLO_KEY: KEY_NAME, CV_HELLO_CHALLENGE: challenge.toString("base64"), CV_HELLO_REASON: reason.slice(0, 200) };
  return new Promise((resolve, reject) => {
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], { windowsHide: true, timeout: 120_000, env }, (err, stdout) => {
      if (err?.killed) return resolve("refused");
      try {
        resolve(parseHelloReply(err ? "" : stdout.trim()));
      } catch (e) {
        reject(e);
      }
    });
  });
}
