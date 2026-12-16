import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { parseHelloReply, WINDOWS_BUFFER_METHODS } from "../src/main/browser/hello";

// Exercise the same WinRT IBuffer argument and result as Windows Hello without
// accessing a credential or opening an interactive prompt on the Windows runner.
it.runIf(process.platform === "win32")("passes a WinRT buffer through Windows PowerShell 5.1", () => {
  const script = `${WINDOWS_BUFFER_METHODS}
$null = [Windows.Security.Cryptography.Core.HashAlgorithmProvider, Windows.Security.Cryptography.Core, ContentType = WindowsRuntime]
$sha = [Windows.Security.Cryptography.Core.HashAlgorithmProvider]::OpenAlgorithm('SHA256')
$hashMethod = [Windows.Security.Cryptography.Core.HashAlgorithmProvider].GetMethod('HashData')
if ($signMethod.GetParameters()[0].ParameterType -ne $hashMethod.GetParameters()[0].ParameterType) { throw 'Unexpected signing parameter' }
$inputBytes = [Windows.Security.Cryptography.CryptographicBuffer]::DecodeFromBase64String('YWJj')
$result = Invoke-BufferMethod $hashMethod $sha $inputBytes
$encoded = Invoke-BufferMethod $encodeMethod $null $result
if ($encoded -cne 'ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=') { throw 'Buffer roundtrip failed' }
'OK'
`;
  const output = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], {
    windowsHide: true, encoding: "utf8", timeout: 20_000, stdio: ["ignore", "pipe", "pipe"],
  });
  expect(output.trim()).toBe("OK");
});

describe("Windows Hello helper replies", () => {
  it("keeps a complete result, a cancellation and an unsupported system distinct", () => {
    const fixture = Buffer.alloc(256, 7);
    expect(parseHelloReply("sig:" + fixture.toString("base64"))).toEqual(fixture);
    expect(parseHelloReply("refused")).toBe("refused");
    expect(parseHelloReply("unavailable")).toBe("unavailable");
  });

  it.each(["support", "open", "create", "sign", "encode"])("reports a %s error without suggesting that Hello is missing", (step) => {
    expect(() => parseHelloReply("failed:" + step)).toThrow(/Windows Hello/);
    expect(() => parseHelloReply("failed:" + step)).not.toThrow(/set it up/i);
  });

  it("uses a fixed message on a malformed response and never repeats process output", () => {
    for (const text of ["", "sig:", "sig:???", "unexpected fixture output", "failed:sign\\nmore output"]) {
      expect(() => parseHelloReply(text)).toThrow("Conversations couldn't run the Windows Hello helper. Try again.");
    }
  });
});
