// One lock for every workspace on this PC. Each workspace runs as its own copy of the app, and
// on Windows Electron's safeStorage gives each copy a key of its own, so a password or key one
// workspace's window sealed couldn't be opened by another's (Settings manages every workspace
// from any window). Now a single key, kept in the first workspace's data folder and itself
// sealed by the operating system for this user (Windows: DPAPI, as safeStorage is underneath;
// a Mac: the keychain, which every copy shares), seals them all. Values sealed the old way
// still open in the copy that sealed them, and are sealed again the new way when it does.

import { execFile, execFileSync } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Protector } from "./browser/vault";

/** What a value sealed with the shared key starts with. */
const MAGIC = Buffer.from("CVL2");

/** Seals and opens the shared key itself: the operating system's protection for this user. */
export interface KeyWrap {
  available(): boolean;
  protect(key: Buffer): Buffer;
  unprotect(sealed: Buffer): Buffer;
  /** The same, without holding up the window (used to have the key ready at start). */
  unprotectAsync?(sealed: Buffer): Promise<Buffer>;
}

/** A Protector that also says whether a value is sealed the old way and can be sealed again. */
export interface SharedProtector extends Protector {
  /** The value sealed with the shared key, when it was sealed the old way and opens here; else null. */
  reseal(sealed: Buffer): Buffer | null;
  /** Has the key ready (at start, in the background), so nothing waits for it later. */
  warm(): Promise<void>;
}

const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function sharedProtector(file: string, wrap: KeyWrap, legacy: Protector, onProblem: (why: string) => void = () => {}): SharedProtector {
  let key: Buffer | null = null;
  /** The operating system couldn't seal or open the key here: new values use this window's own lock, as before (tried again after a while). */
  let broken: string | null = null;
  let brokenAt = 0;
  const stillBroken = () => {
    if (broken && Date.now() - brokenAt > 10 * 60_000) broken = null;
    return broken;
  };
  const backup = `${file}.bak`;
  const fromFile = (p: string, open: (b: Buffer) => Buffer): Buffer | null => {
    let sealed: Buffer;
    try {
      sealed = fs.readFileSync(p);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
    const k = open(sealed);
    if (k.length !== 32) throw new Error("This PC's lock for saved passwords is damaged.");
    return k;
  };
  const opened = (p: string) => {
    // The key file, else its copy (a damaged one never stands in the way of the copy).
    try {
      return fromFile(p, (b) => wrap.unprotect(b));
    } catch (e) {
      const copy = fromFile(backup, (b) => wrap.unprotect(b));
      if (copy) return copy;
      throw e;
    }
  };
  const load = (): Buffer => {
    if (key) return key;
    if (stillBroken()) throw new Error(broken!);
    try {
      const found = opened(file);
      if (found) {
        // A key file from before copies were kept: its copy made now.
        if (!fs.existsSync(backup)) fs.copyFile(file, backup, fs.constants.COPYFILE_EXCL, () => {});
        return (key = found);
      }
      // None yet: made once. Written whole under another name, then put in place in one step
      // (a window making it at the same moment keeps its own; this one reads that).
      const made = randomBytes(32);
      const sealed = wrap.protect(made);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${randomUUID()}.tmp`;
      fs.writeFileSync(tmp, sealed, { mode: 0o600 });
      try {
        fs.linkSync(tmp, file);
        fs.copyFileSync(tmp, backup);
        return (key = made);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
        for (let i = 0; i < 5; i++) {
          const theirs = opened(file);
          if (theirs) return (key = theirs);
          sleep(50);
        }
        throw new Error("This PC's lock for saved passwords couldn't be read.");
      } finally {
        fs.rmSync(tmp, { force: true });
      }
    } catch (e) {
      broken = (e as Error).message || "This PC's lock for saved passwords couldn't be opened.";
      brokenAt = Date.now();
      onProblem(broken);
      throw new Error(broken);
    }
  };
  const isShared = (sealed: Buffer) => sealed.length > MAGIC.length + 28 && sealed.subarray(0, MAGIC.length).equals(MAGIC);
  const sealShared = (plain: string): Buffer => {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", load(), iv);
    const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
    return Buffer.concat([MAGIC, iv, c.getAuthTag(), body]);
  };
  const encrypt = (plain: string): Buffer => {
    if (stillBroken() || !wrap.available()) return legacy.encrypt(plain);
    try {
      return sealShared(plain);
    } catch {
      return legacy.encrypt(plain);
    }
  };
  const decrypt = (sealed: Buffer): string => {
    if (!isShared(sealed)) return legacy.decrypt(sealed);
    const iv = sealed.subarray(MAGIC.length, MAGIC.length + 12);
    const tag = sealed.subarray(MAGIC.length + 12, MAGIC.length + 28);
    const d = createDecipheriv("aes-256-gcm", load(), iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(sealed.subarray(MAGIC.length + 28)), d.final()]).toString("utf8");
  };
  return {
    available: () => legacy.available(),
    encrypt,
    decrypt,
    reseal(sealed) {
      if (isShared(sealed) || stillBroken() || !wrap.available()) return null;
      try {
        const plain = legacy.decrypt(sealed);
        return sealShared(plain);
      } catch {
        // Sealed by another workspace's window (only that one can seal it again), or no shared key here.
        return null;
      }
    },
    async warm() {
      if (key || stillBroken() || !wrap.available() || !wrap.unprotectAsync) return;
      try {
        const sealed = fs.readFileSync(file);
        const k = await wrap.unprotectAsync(sealed);
        if (k.length === 32 && !key) key = k;
      } catch {
        // None yet, or not opened here: made or opened when it's first needed.
      }
    },
  };
}

/** Windows' own PowerShell (by its full path: never one found in the current folder). */
const powershell = () => path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
const dpapiScript = (op: "Protect" | "Unprotect") =>
  `Add-Type -AssemblyName System.Security; [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${op}([Convert]::FromBase64String($env:CV_LOCK_IN), $null, 'CurrentUser'))`;
const dpapiOptions = (data: Buffer) => ({ env: { ...process.env, CV_LOCK_IN: data.toString("base64") }, windowsHide: true, timeout: 15_000, encoding: "utf8" as const });

/** Windows' DPAPI for this user, through PowerShell (once per copy of the app: the key is then kept). */
export function dpapiWrap(): KeyWrap {
  const run = (op: "Protect" | "Unprotect", data: Buffer): Buffer => {
    const out = execFileSync(powershell(), ["-NoProfile", "-NonInteractive", "-Command", dpapiScript(op)], dpapiOptions(data));
    return Buffer.from(out.trim(), "base64");
  };
  return {
    available: () => process.platform === "win32",
    protect: (key) => run("Protect", key),
    unprotect: (sealed) => run("Unprotect", sealed),
    unprotectAsync: (sealed) =>
      new Promise((resolve, reject) =>
        execFile(powershell(), ["-NoProfile", "-NonInteractive", "-Command", dpapiScript("Unprotect")], dpapiOptions(sealed), (err, out) => (err ? reject(err) : resolve(Buffer.from(String(out).trim(), "base64")))),
      ),
  };
}

/** The operating system's protection through Electron's safeStorage (a Mac's keychain is shared by every copy). */
export function safeStorageWrap(s: { isEncryptionAvailable(): boolean; encryptString(p: string): Buffer; decryptString(b: Buffer): string }): KeyWrap {
  return {
    available: () => s.isEncryptionAvailable(),
    protect: (key) => s.encryptString(key.toString("base64")),
    unprotect: (sealed) => Buffer.from(s.decryptString(sealed), "base64"),
  };
}
