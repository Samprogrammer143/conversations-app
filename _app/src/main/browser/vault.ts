// Saved passwords for one workspace's built-in browser (Figma B6 to B8), in one file in the
// workspace's data folder.
//
// Two locks, so that nothing running as you (a model's shell command included) can read a
// password without you:
// - The list (sites, usernames, dates) is sealed with a key the operating system keeps for this
//   user (Electron's safeStorage): the window can show it without asking.
// - Each password is sealed to a key pair: anyone can add one (the public key), but opening one
//   needs the private key, which is itself locked by Windows Hello (a signature only your PIN,
//   fingerprint or face can make, turned into a key). Without Hello the private key is locked
//   by the operating system's key instead, and Settings says so.
// Passwords never leave the main process except into the page's own field when the app fills
// it in; a model is never given one.

import fs from "node:fs";
import path from "node:path";
import { constants, createCipheriv, createDecipheriv, createHash, generateKeyPairSync, hkdfSync, privateDecrypt, publicEncrypt, randomBytes, randomUUID } from "node:crypto";

export interface SavedLoginInfo {
  id: string;
  origin: string;
  username: string;
  created: string;
  used: string | null;
}

/** The operating system's encryption for this user (safeStorage in the app; a stand-in in tests). */
export interface Protector {
  available(): boolean;
  encrypt(plain: string): Buffer;
  decrypt(sealed: Buffer): string;
}

/**
 * Windows Hello: a signature over `challenge` that only you can make (the same every time for
 * the same challenge), or why there isn't one.
 */
export type HelloSigner = (challenge: Buffer, reason: string) => Promise<Buffer | "refused" | "unavailable">;

interface Index {
  logins: SavedLoginInfo[];
  /** Sites you said never to offer to save for. */
  never: string[];
}

interface VaultFile {
  v: 2;
  /** The list's key, sealed by the operating system. */
  listKey: string;
  /** The list (sites, usernames, dates): iv | tag | ciphertext, base64. */
  list: string;
  /** The public key passwords are sealed to (SPKI, base64). */
  pub: string;
  /** What locks the private key: Windows Hello, or the operating system's key. */
  lock: "hello" | "os";
  /** For "hello": the challenge Hello signs. For "os": the lock key, sealed by the operating system. */
  lockData: string;
  /** The private key (PKCS8), sealed with the lock key. */
  priv: string;
  /** Each password: the sealed message key (RSA-OAEP) | iv | tag | ciphertext, base64, by login id. */
  secrets: Record<string, string>;
}

const FILE = "browser-passwords.json";
const MAX_LOGINS = 5000;
const RSA_BYTES = 384; // 3072-bit

export class VaultUnavailable extends Error {}
export class VaultLocked extends Error {}

const sealAes = (key: Buffer, plain: Buffer): string => {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
};
const openAes = (key: Buffer, sealed: string): Buffer => {
  const raw = Buffer.from(sealed, "base64");
  const d = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]);
};
const helloKey = (signature: Buffer, challenge: Buffer) => Buffer.from(hkdfSync("sha256", signature, challenge, "conversations browser passwords", 32));
const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** One workspace's saved passwords. Every call reads the file again (another window may have changed it). */
export class Vault {
  constructor(
    private dataDir: string,
    private protector: Protector,
    private hello: HelloSigner = async () => "unavailable",
  ) {}

  get available(): boolean {
    return this.protector.available();
  }

  private file() {
    return path.join(this.dataDir, FILE);
  }

  private readFile(): VaultFile | null {
    if (!this.protector.available()) throw new VaultUnavailable("This PC can't keep passwords encrypted for you right now.");
    let text: string;
    try {
      text = fs.readFileSync(this.file(), "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw new VaultUnavailable("The saved passwords couldn't be read.");
    }
    try {
      const f = JSON.parse(text) as VaultFile;
      if (f.v !== 2) throw new Error("old");
      return f;
    } catch {
      throw new VaultUnavailable("The saved passwords couldn't be opened on this PC. You can reset them in Settings > Browser > Passwords.");
    }
  }

  private listKey(f: VaultFile): Buffer {
    try {
      const k = Buffer.from(this.protector.decrypt(Buffer.from(f.listKey, "base64")), "base64");
      if (k.length !== 32) throw new Error("bad key");
      return k;
    } catch {
      throw new VaultUnavailable("The saved passwords couldn't be opened on this PC. You can reset them in Settings > Browser > Passwords.");
    }
  }

  private index(f: VaultFile): Index {
    try {
      const c = JSON.parse(openAes(this.listKey(f), f.list).toString("utf8")) as Partial<Index>;
      return { logins: Array.isArray(c.logins) ? c.logins : [], never: Array.isArray(c.never) ? c.never : [] };
    } catch (e) {
      if (e instanceof VaultUnavailable) throw e;
      throw new VaultUnavailable("The saved passwords couldn't be opened on this PC. You can reset them in Settings > Browser > Passwords.");
    }
  }

  /** Written whole, synced to disk, the previous copy kept as .bak; a rename blocked for a moment (antivirus) is tried again. */
  private write(f: VaultFile) {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const tmp = `${this.file()}.${randomUUID()}.tmp`;
    const fd = fs.openSync(tmp, "w");
    try {
      fs.writeSync(fd, JSON.stringify(f));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    try {
      if (fs.existsSync(this.file())) fs.copyFileSync(this.file(), `${this.file()}.bak`);
      for (let attempt = 0; ; attempt++) {
        try {
          fs.renameSync(tmp, this.file());
          return;
        } catch (e) {
          if (attempt >= 4 || !["EPERM", "EBUSY", "EACCES"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e;
          sleep(100 * (attempt + 1));
        }
      }
    } catch (e) {
      fs.rmSync(tmp, { force: true });
      throw e;
    }
  }

  private writeIndex(f: VaultFile, index: Index) {
    f.list = sealAes(this.listKey(f), Buffer.from(JSON.stringify(index)));
    this.write(f);
  }

  /** The lock key: Windows Hello's signature (you're asked), or the operating system's. */
  private async lockKey(f: VaultFile, reason: string): Promise<Buffer> {
    if (f.lock === "os") return Buffer.from(this.protector.decrypt(Buffer.from(f.lockData, "base64")), "base64");
    const challenge = Buffer.from(f.lockData, "base64");
    const sig = await this.hello(challenge, reason);
    if (sig === "refused") throw new VaultLocked("The user didn't confirm with Windows Hello.");
    if (sig === "unavailable") throw new VaultLocked("Windows Hello isn't available on this PC right now, so saved passwords can't be opened.");
    return helloKey(sig, challenge);
  }

  /** A new vault: its keys made, the private one locked by Windows Hello when you have it (asked once now), otherwise by the operating system. */
  private async create(preferHello: boolean): Promise<VaultFile> {
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: RSA_BYTES * 8 });
    const listKey = randomBytes(32);
    let lock: VaultFile["lock"] = "os";
    let lockData: string;
    let key: Buffer;
    const challenge = randomBytes(32);
    const sig = preferHello ? await this.hello(challenge, "Turn on saved passwords for the built-in browser") : "unavailable";
    if (sig === "refused") throw new VaultLocked("The user didn't confirm with Windows Hello, so nothing was saved.");
    if (Buffer.isBuffer(sig)) {
      lock = "hello";
      lockData = challenge.toString("base64");
      key = helloKey(sig, challenge);
    } else {
      key = randomBytes(32);
      lockData = this.protector.encrypt(key.toString("base64")).toString("base64");
    }
    const f: VaultFile = {
      v: 2,
      listKey: this.protector.encrypt(listKey.toString("base64")).toString("base64"),
      list: sealAes(listKey, Buffer.from(JSON.stringify({ logins: [], never: [] }))),
      pub: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
      lock,
      lockData,
      priv: sealAes(key, privateKey.export({ type: "pkcs8", format: "der" })),
      secrets: {},
    };
    return f;
  }

  /** What locks the passwords on this PC (null: nothing saved yet). */
  lock(): "hello" | "os" | null {
    return this.readFile()?.lock ?? null;
  }

  /** Every saved sign-in, without passwords, newest use first. */
  list(): { logins: SavedLoginInfo[]; never: string[] } {
    const f = this.readFile();
    if (!f) return { logins: [], never: [] };
    const { logins, never } = this.index(f);
    return { logins: [...logins].sort((a, b) => (b.used ?? b.created).localeCompare(a.used ?? a.created)), never: [...never].sort() };
  }

  /** The saved sign-ins for a site (no passwords), newest use first. */
  forOrigin(origin: string): SavedLoginInfo[] {
    return this.list().logins.filter((l) => l.origin === origin);
  }

  never(origin: string): boolean {
    return this.list().never.includes(origin);
  }

  /**
   * Saves a sign-in (replacing the password of the same username on the same site). Sealed to
   * the public key: no Windows Hello needed, except once when the very first one is saved.
   */
  async save(origin: string, username: string, password: string, preferHello: boolean): Promise<SavedLoginInfo> {
    if (!password) throw new Error("There's no password to save.");
    let f = this.readFile();
    if (!f) {
      const made = await this.create(preferHello);
      // Another save may have made the vault while this one waited for Windows Hello: that one stays.
      f = this.readFile() ?? made;
    }
    const index = this.index(f);
    const now = new Date().toISOString();
    let login = index.logins.find((l) => l.origin === origin && l.username === username);
    if (!login) {
      if (index.logins.length >= MAX_LOGINS) throw new Error("There are too many saved passwords.");
      login = { id: randomUUID(), origin, username, created: now, used: null };
      index.logins.push(login);
    }
    const messageKey = randomBytes(32);
    const wrapped = publicEncrypt({ key: Buffer.from(f.pub, "base64"), format: "der", type: "spki", padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, messageKey);
    f.secrets[login.id] = Buffer.concat([wrapped, Buffer.from(sealAes(messageKey, Buffer.from(password, "utf8")), "base64")]).toString("base64");
    index.never = index.never.filter((o) => o !== origin);
    this.writeIndex(f, index);
    return { ...login };
  }

  /** A saved password, opened for the app to fill in: Windows Hello first when it locks them. */
  async reveal(id: string, reason: string): Promise<string> {
    const f = this.readFile();
    const sealed = f?.secrets[id];
    if (!f || !sealed) throw new VaultUnavailable("That saved password is gone.");
    const key = await this.lockKey(f, reason);
    let priv: Buffer;
    try {
      priv = openAes(key, f.priv);
    } catch {
      throw new VaultLocked("The saved passwords couldn't be unlocked.");
    }
    const raw = Buffer.from(sealed, "base64");
    const messageKey = privateDecrypt({ key: priv, format: "der", type: "pkcs8", padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, raw.subarray(0, RSA_BYTES));
    return openAes(messageKey, raw.subarray(RSA_BYTES).toString("base64")).toString("utf8");
  }

  /**
   * Changes what locks the passwords (Settings' "Ask for Windows Hello first"): unlocked once
   * with the old lock (Hello may ask), locked again with the new one.
   */
  async setLock(lock: "hello" | "os"): Promise<void> {
    const f = this.readFile();
    if (!f || f.lock === lock) return;
    const old = await this.lockKey(f, "Change how saved passwords are locked");
    const priv = openAes(old, f.priv);
    let key: Buffer;
    if (lock === "hello") {
      const challenge = randomBytes(32);
      const sig = await this.hello(challenge, "Lock saved passwords with Windows Hello");
      if (!Buffer.isBuffer(sig)) throw new VaultLocked(sig === "refused" ? "The user didn't confirm with Windows Hello." : "Windows Hello isn't set up on this PC.");
      key = helloKey(sig, challenge);
      f.lockData = challenge.toString("base64");
    } else {
      key = randomBytes(32);
      f.lockData = this.protector.encrypt(key.toString("base64")).toString("base64");
    }
    // Read again after the prompts: what was saved, removed or set to never meanwhile stays.
    const fresh = this.readFile();
    if (!fresh || fresh.priv !== f.priv || fresh.lock !== f.lock) throw new Error("The saved passwords changed meanwhile. Try again.");
    fresh.lock = lock;
    fresh.lockData = f.lockData;
    fresh.priv = sealAes(key, priv);
    this.write(fresh);
  }

  markUsed(id: string) {
    const f = this.readFile();
    if (!f) return;
    const index = this.index(f);
    const login = index.logins.find((l) => l.id === id);
    if (!login) return;
    login.used = new Date().toISOString();
    this.writeIndex(f, index);
  }

  remove(id: string): boolean {
    const f = this.readFile();
    if (!f) return false;
    const index = this.index(f);
    const before = index.logins.length;
    index.logins = index.logins.filter((l) => l.id !== id);
    if (index.logins.length === before) return false;
    delete f.secrets[id];
    this.writeIndex(f, index);
    return true;
  }

  /** Never offer to save for this site (or, with false, offer again). Before anything is saved there is nothing to remember it in. */
  setNever(origin: string, on: boolean) {
    const f = this.readFile();
    if (!f) return;
    const index = this.index(f);
    index.never = index.never.filter((o) => o !== origin);
    if (on) index.never.push(origin);
    this.writeIndex(f, index);
  }

  /**
   * Starts again with nothing saved: the file and its .bak are deleted. One this PC can't open
   * (another user's, or damaged) is kept aside instead, never deleted.
   */
  reset() {
    if (!fs.existsSync(this.file())) return fs.rmSync(`${this.file()}.bak`, { force: true });
    let opens = false;
    try {
      const f = this.readFile();
      if (f) this.index(f);
      opens = true;
    } catch {}
    if (opens) {
      fs.rmSync(this.file(), { force: true });
      fs.rmSync(`${this.file()}.bak`, { force: true });
    } else fs.renameSync(this.file(), `${this.file()}.reset-${Date.now()}`);
  }

  /** A short fingerprint of what Hello signs here (tests and diagnostics; never the key). */
  lockId(): string | null {
    const f = this.readFile();
    return f ? createHash("sha256").update(f.lockData).digest("hex").slice(0, 8) : null;
  }
}
