// Saved passwords for one workspace's built-in browser (Figma B6 to B8). Kept in the workspace's
// data folder as one file: a random workspace key, itself encrypted by the operating system for
// this Windows or Mac user (Electron's safeStorage), and every saved sign-in encrypted with that
// key (AES-256-GCM). Syncing to the workspace's other PCs hands on the same key, encrypted to them,
// so this file's sealed part can travel as it is. Passwords never leave the main process except
// into the page's own field when the app fills it in; a model is never given one.

import fs from "node:fs";
import path from "node:path";
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";

export interface SavedLogin {
  id: string;
  origin: string;
  username: string;
  password: string;
  created: string;
  used: string | null;
}

/** What the window may know of a saved sign-in: never its password. */
export type SavedLoginInfo = Omit<SavedLogin, "password">;

/** The operating system's encryption for this user (safeStorage in the app; a stand-in in tests). */
export interface Protector {
  available(): boolean;
  encrypt(plain: string): Buffer;
  decrypt(sealed: Buffer): string;
}

interface Contents {
  logins: SavedLogin[];
  /** Sites you said never to offer to save for. */
  never: string[];
}

interface VaultFile {
  v: 1;
  /** The workspace key, sealed by the operating system for this user. */
  key: string;
  /** The saved sign-ins: iv (12) | tag (16) | ciphertext, base64. */
  sealed: string;
}

const FILE = "browser-passwords.json";
const MAX_LOGINS = 5000;

export class VaultUnavailable extends Error {}

function seal(key: Buffer, contents: Contents): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(contents), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

function open(key: Buffer, sealed: string): Contents {
  const raw = Buffer.from(sealed, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  const plain = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  const c = JSON.parse(plain) as Partial<Contents>;
  return { logins: Array.isArray(c.logins) ? c.logins : [], never: Array.isArray(c.never) ? c.never : [] };
}

/** One workspace's saved passwords. Every call reads the file again (another window may have changed it). */
export class Vault {
  constructor(
    private dataDir: string,
    private protector: Protector,
  ) {}

  get available(): boolean {
    return this.protector.available();
  }

  private file() {
    return path.join(this.dataDir, FILE);
  }

  /** The key and what it opens; a new key when there is no file yet. A file that can't be opened is never overwritten. */
  private read(): { key: Buffer; contents: Contents } {
    if (!this.protector.available()) throw new VaultUnavailable("This PC can't keep passwords encrypted for you right now.");
    let text: string;
    try {
      text = fs.readFileSync(this.file(), "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw new VaultUnavailable("The saved passwords couldn't be read.");
      return { key: randomBytes(32), contents: { logins: [], never: [] } };
    }
    try {
      const f = JSON.parse(text) as VaultFile;
      const key = Buffer.from(this.protector.decrypt(Buffer.from(f.key, "base64")), "base64");
      if (key.length !== 32) throw new Error("bad key");
      return { key, contents: open(key, f.sealed) };
    } catch {
      throw new VaultUnavailable("The saved passwords couldn't be opened on this PC.");
    }
  }

  private write(key: Buffer, contents: Contents) {
    const f: VaultFile = { v: 1, key: this.protector.encrypt(key.toString("base64")).toString("base64"), sealed: seal(key, contents) };
    fs.mkdirSync(this.dataDir, { recursive: true });
    const tmp = `${this.file()}.${randomUUID()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(f));
    try {
      fs.renameSync(tmp, this.file());
    } catch (e) {
      fs.rmSync(tmp, { force: true });
      throw e;
    }
  }

  /** Every saved sign-in, without passwords, newest use first. */
  list(): { logins: SavedLoginInfo[]; never: string[] } {
    if (!fs.existsSync(this.file())) return { logins: [], never: [] };
    const { contents } = this.read();
    const logins = contents.logins.map(({ password: _p, ...info }) => info).sort((a, b) => (b.used ?? b.created).localeCompare(a.used ?? a.created));
    return { logins, never: [...contents.never].sort() };
  }

  /** The saved sign-ins for a site, with their passwords: for the main process only. */
  forOrigin(origin: string): SavedLogin[] {
    if (!fs.existsSync(this.file())) return [];
    return this.read()
      .contents.logins.filter((l) => l.origin === origin)
      .sort((a, b) => (b.used ?? b.created).localeCompare(a.used ?? a.created));
  }

  /** Whether this exact sign-in is already saved (so it isn't offered again). */
  has(origin: string, username: string, password: string): boolean {
    return this.forOrigin(origin).some((l) => l.username === username && l.password === password);
  }

  never(origin: string): boolean {
    if (!fs.existsSync(this.file())) return false;
    return this.read().contents.never.includes(origin);
  }

  /** Saves a sign-in (replacing the password of the same username on the same site). */
  save(origin: string, username: string, password: string): SavedLoginInfo {
    if (!password) throw new Error("There's no password to save.");
    const { key, contents } = this.read();
    const now = new Date().toISOString();
    let login = contents.logins.find((l) => l.origin === origin && l.username === username);
    if (login) login.password = password;
    else {
      if (contents.logins.length >= MAX_LOGINS) throw new Error("There are too many saved passwords.");
      login = { id: randomUUID(), origin, username, password, created: now, used: null };
      contents.logins.push(login);
    }
    contents.never = contents.never.filter((o) => o !== origin);
    this.write(key, contents);
    const { password: _p, ...info } = login;
    return info;
  }

  markUsed(id: string) {
    const { key, contents } = this.read();
    const login = contents.logins.find((l) => l.id === id);
    if (!login) return;
    login.used = new Date().toISOString();
    this.write(key, contents);
  }

  remove(id: string): boolean {
    const { key, contents } = this.read();
    const before = contents.logins.length;
    contents.logins = contents.logins.filter((l) => l.id !== id);
    if (contents.logins.length === before) return false;
    this.write(key, contents);
    return true;
  }

  /** Never offer to save for this site (or, with false, offer again). */
  setNever(origin: string, on: boolean) {
    const { key, contents } = this.read();
    contents.never = contents.never.filter((o) => o !== origin);
    if (on) contents.never.push(origin);
    this.write(key, contents);
  }
}
