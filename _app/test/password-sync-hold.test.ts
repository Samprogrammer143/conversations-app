// Taking a workspace's passwords that fails (Windows Hello cancelled, or they wouldn't open) isn't
// tried again by itself: each try asks Windows Hello, so it waits for you to act in Settings.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/main/sync/engine-bridge", () => ({
  runEngineSerial: async (args: string[]) => (args[0] === "browser-read" ? { json: { ok: true, files: {} }, stderr: "" } : { json: { ok: true }, stderr: "" }),
}));
vi.mock("../src/main/log", () => ({ log: () => {} }));

const { PasswordSync } = await import("../src/main/browser/vault-sync");

describe("taking a workspace's passwords", () => {
  it("after a failed try, waits for you (no Windows Hello every few minutes); asking again tries once more", async () => {
    let tries = 0;
    const vault = {
      available: true,
      joinStep: async () => {
        tries++;
        throw new Error("The user didn't confirm with Windows Hello.");
      },
      joinRequest: () => ({ changes: [], state: { code: null, answeredBy: null, confirmed: false, expires: 0 } }),
      merge: () => ({ changes: [], status: { joined: true, othersHave: false, pcs: [], requests: [], recovery: null, waiting: 0 } }),
      recoveryOk: () => null,
      joinStatus: () => null,
    };
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pw-hold-"));
    const sync = new PasswordSync(() => vault as never, () => true, () => "Home PC", () => dir);
    const first = await sync.sync();
    expect(tries).toBe(1);
    expect(first.error).toMatch(/Windows Hello.*Ask again in Settings/);
    // The timer and Settings' own checks: nothing asked again.
    await sync.sync();
    await sync.sync();
    expect(tries).toBe(1);
    // You ask again in Settings: one more try.
    await sync.join();
    expect(tries).toBe(2);
    await sync.sync();
    expect(tries).toBe(2);
    // Asking again while a sync is already going: it runs once more after it.
    const going = sync.sync();
    const asked = sync.join();
    await Promise.all([going, asked]);
    expect(tries).toBe(3);
  });
});
