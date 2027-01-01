import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { SettingsStore, sanitizeSettingsPatch } from "../src/main/settings";
import { composerMode } from "../src/shared/chat-mode";
import { browserModeOf, modeFor } from "../src/main/bypass";
import { autoHeld, uploadRefused } from "../src/main/browser/pane";
import { isStartingMode } from "../src/main/validate";

const folders: string[] = [];
function profile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chat-mode-"));
  folders.push(dir);
  return path.join(dir, "settings.json");
}
afterEach(() => {
  for (const dir of folders.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

// Each fake PC can open only the confirmations it issued.
function lock() {
  const values = new Map<string, string>();
  return {
    available: () => true,
    encrypt: (value: string) => {
      const key = String(values.size + 1);
      values.set(key, value);
      return Buffer.from(key);
    },
    decrypt: (value: Buffer) => values.get(value.toString()) ?? "",
  };
}

it.each(["default", "plan", "acceptEdits", "auto"] as const)("keeps %s for old chats, Percy and timers until a normal choice replaces it", (ordinary) => {
  const file = profile();
  const pc = lock();
  fs.writeFileSync(file, JSON.stringify({ defaultPermissionMode: ordinary }));
  const store = new SettingsStore();
  expect(composerMode(store.load(pc, file), null)).toBe(ordinary);
  store.confirmBypass();
  store.set({ theme: "dark" });
  const again = new SettingsStore();
  const s = again.load(pc, file);
  expect(s.defaultPermissionMode).toBe(ordinary);
  expect(composerMode(s, "existing")).toBe(ordinary);
  expect(composerMode(s, null)).toBe("bypassPermissions");
  expect(composerMode(s, null, "default")).toBe("default");
  expect(composerMode(s, null, "plan")).toBe("plan");
  expect(composerMode(s, "existing", "auto")).toBe("auto");
  expect(isStartingMode("bypassPermissions")).toBe(false);
  again.set({ defaultPermissionMode: ordinary });
  const off = new SettingsStore().load(pc, file);
  expect(composerMode(off, null)).toBe(ordinary);
  expect(composerMode(off, "already-bypassing", "bypassPermissions")).toBe("bypassPermissions");
});

it("rejects generic settings, file edits, copied consent and unavailable storage", () => {
  const fake = { defaultPermissionMode: "bypassPermissions", bypassNewChats: true, bypassConfirmation: "made-up" };
  expect(sanitizeSettingsPatch(fake).patch).toEqual({});
  const file = profile();
  fs.writeFileSync(file, JSON.stringify(fake));
  const pc = lock();
  const store = new SettingsStore();
  expect(composerMode(store.load(pc, file), null)).toBe("default");
  store.confirmBypass();
  const other = profile();
  fs.copyFileSync(file, other);
  expect(composerMode(new SettingsStore().load(pc, other), null)).toBe("default");
  expect(composerMode(new SettingsStore().load(lock(), file), null)).toBe("default");
  const locked = new SettingsStore();
  locked.load({ ...pc, available: () => false }, file);
  expect(() => locked.confirmBypass()).toThrow();
  expect(composerMode(locked.get(), null)).toBe("default");
});

it("keeps the policy block, per-chat checks and browser Auto rules", () => {
  const mode = composerMode({ bypassNewChats: true, defaultPermissionMode: "auto" }, null);
  expect(modeFor(mode, mode, true)).toBe("default");
  expect(modeFor(undefined, mode, false)).toBe("default");
  expect(modeFor("plan", mode, false)).toBe("plan");
  expect(browserModeOf(mode)).toBe("auto");
  for (const label of ["Pay now", "Buy", "Delete account"]) {
    expect(autoHeld(label, "https://store.example.invalid/")).not.toBeNull();
  }
  const home = path.join(os.tmpdir(), "sample-home");
  const data = path.join(home, "app");
  for (const name of ["app/browser-passwords.json", ".ssh/id_rsa", "Desktop/client.key", "Desktop/.env"]) {
    expect(uploadRefused(path.join(home, name), data, home)).not.toBeNull();
  }
});
