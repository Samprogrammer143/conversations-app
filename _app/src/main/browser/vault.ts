// Saved passwords for one workspace's built-in browser (Figma B6 to B8, B13 to B16), kept in the
// workspace's data folder and shared between its PCs through the workspace's private repository.
//
// Keys:
// - W, the workspace's key: it opens the private key below. Each PC keeps W locked by Windows
//   Hello (a key made from a Hello signature only your PIN, fingerprint or face can produce) or,
//   without Hello, by the operating system's key for this user (Electron's safeStorage).
// - L, the list key: it seals each saved sign-in's site, username and dates. Each PC keeps it
//   sealed by the operating system, so the list shows without asking.
// - A key pair: each password is sealed to its public half (anyone may add one, no prompt), and
//   only its private half, sealed with W, opens one.
// The shared folder (_browser in the repository) holds only sealed things: the public key, the
// private key sealed with W, L sealed with W, and one file per saved sign-in (its details sealed
// with L, its password sealed to the public key). A new PC gets W and L from a PC that has them
// (encrypted to the new PC's own key, which it shows as a 6-digit code you check on both), or
// from the recovery phrase (W and L sealed with a key made from 12 words).
// Passwords never leave the main process except into the page's own field when the app fills it
// in; a model is never given one.

import fs from "node:fs";
import path from "node:path";
import { constants, createCipheriv, createDecipheriv, createHash, createHmac, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, privateDecrypt, publicEncrypt, randomBytes, randomUUID } from "node:crypto";
import { newPhrase, phraseKey, readPhrase } from "./words";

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

/** Windows Hello: a signature over `challenge` that only you can make (the same every time for the same challenge), or why there isn't one. */
export type HelloSigner = (challenge: Buffer, reason: string) => Promise<Buffer | "refused" | "unavailable">;

/** The shared folder's files, by their path under _browser; a change writes one (value) or removes it (null). */
export type Files = Record<string, unknown>;
export interface Change {
  path: string;
  value: unknown | null;
}

interface SharedKeys {
  v: 1;
  /** Which workspace key this is (two PCs that started on their own have different ones). */
  id: string;
  /** The public key passwords are sealed to (SPKI, base64). */
  pub: string;
  /** The private key (PKCS8), sealed with W. */
  priv: string;
  /** L, sealed with W. */
  list: string;
  created: string;
}
interface SharedLogin {
  id: string;
  /** Site, username, dates: sealed with L. */
  meta: string;
  /** The password: the message key sealed to the public key (RSA-OAEP) | iv | tag | ciphertext. */
  secret: string;
  updated: string;
}
interface Meta {
  origin: string;
  username: string;
  created: string;
  used: string | null;
}
interface Local {
  v: 3;
  /** This PC, in the shared folder (its own file names). */
  pcId: string;
  /** L, sealed by the operating system. */
  listKey: string;
  /** What locks W here. */
  lock: "hello" | "os";
  /** For "hello": the challenge Hello signs. For "os": the lock key, sealed by the operating system. */
  lockData: string;
  /** W, sealed with the lock key. */
  w: string;
  keys: SharedKeys;
  logins: Record<string, SharedLogin>;
  /** Sign-ins removed (by id, when), so a removal reaches the other PCs and an old copy never comes back. */
  removed: Record<string, string>;
  /** Sites never to offer to save for: an HMAC of the site with L (the site itself sealed with L). */
  never: Record<string, { meta: string }>;
  /** This PC's own key for being let in (X25519), while it waits to be: the private half sealed by the operating system. */
  joinKey?: { priv: string; pub: string; created: string } | null;
  /** Wrong recovery phrases in a row, and since when. */
  tries?: { count: number; since: string } | null;
}

/** Where this workspace's passwords stand between its PCs (Settings > Browser > Passwords, B13 and B14). */
export interface SyncStatus {
  /** This PC has the workspace's passwords (or is the first to have any). */
  joined: boolean;
  /** Another PC has passwords this one doesn't (yet). */
  othersHave: boolean;
  /** The PCs with them. */
  pcs: string[];
  /** PCs asking for them: approve one only if it shows the same code. */
  requests: { pcId: string; name: string; code: string }[];
  /** When the recovery phrase was set (null: never). */
  recovery: string | null;
  /** Passwords saved here before this PC was let in: added to the others once it is. */
  waiting: number;
}

const FILE = "browser-passwords.json";
const MAX_LOGINS = 5000;
const RSA_BYTES = 384; // 3072-bit
const JOIN_VALID_MS = 10 * 60_000;
const JOIN_ROTATE_MS = 5 * 60_000;
const MAX_TRIES = 5;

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
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max = 100_000): v is string => typeof v === "string" && v.length <= max;
/** A safe file name for an id. */
const idOk = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9_-]{6,80}$/.test(s);

/** The 6-digit code a PC shows for its own key, and the PC letting it in shows for the same key. */
export function joinCode(pub: string): string {
  const n = createHash("sha256").update(`conversations pairing ${pub}`).digest().readUInt32BE(0) % 1_000_000;
  const s = String(n).padStart(6, "0");
  return `${s.slice(0, 3)} ${s.slice(3)}`;
}

/** One workspace's saved passwords on this PC. Every call reads the file again (another window may have changed it). */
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

  // ------------------------------------------------------------ the local file

  /** This PC's passwords, or null when it has none (no file, or only a waiting PC's id and key). */
  private vault(): Local | null {
    const f = this.read();
    return f && f.w ? f : null;
  }

  private read(): Local | null {
    if (!this.protector.available()) throw new VaultUnavailable("This PC can't keep passwords encrypted for you right now.");
    let text: string;
    try {
      text = fs.readFileSync(this.file(), "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw new VaultUnavailable("The saved passwords couldn't be read.");
    }
    try {
      const f = JSON.parse(text) as Local;
      if (f.v !== 3) throw new Error("old");
      return f;
    } catch {
      throw new VaultUnavailable("The saved passwords couldn't be opened on this PC. You can reset them in Settings > Browser > Passwords.");
    }
  }

  /** Written whole, synced to disk, the previous copy kept as .bak; a rename blocked for a moment (antivirus) is tried again. */
  private write(f: Local) {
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

  private listKey(f: Local): Buffer {
    try {
      const k = Buffer.from(this.protector.decrypt(Buffer.from(f.listKey, "base64")), "base64");
      if (k.length !== 32) throw new Error("bad key");
      return k;
    } catch {
      throw new VaultUnavailable("The saved passwords couldn't be opened on this PC. You can reset them in Settings > Browser > Passwords.");
    }
  }

  private meta(f: Local, L: Buffer, login: SharedLogin): Meta | null {
    try {
      return JSON.parse(openAes(L, login.meta).toString("utf8")) as Meta;
    } catch {
      return null;
    }
  }

  /** The lock key: Windows Hello's signature (you're asked), or the operating system's. */
  private async lockKey(f: Pick<Local, "lock" | "lockData">, reason: string): Promise<Buffer> {
    if (f.lock === "os") return Buffer.from(this.protector.decrypt(Buffer.from(f.lockData, "base64")), "base64");
    const challenge = Buffer.from(f.lockData, "base64");
    const sig = await this.hello(challenge, reason);
    if (sig === "refused") throw new VaultLocked("The user didn't confirm with Windows Hello.");
    if (sig === "unavailable") throw new VaultLocked("Windows Hello isn't available on this PC right now, so saved passwords can't be opened.");
    return helloKey(sig, challenge);
  }

  /** A new lock (Windows Hello when preferred and there; otherwise the operating system's), and its key. */
  private async newLock(preferHello: boolean, reason: string): Promise<{ lock: Local["lock"]; lockData: string; key: Buffer }> {
    const challenge = randomBytes(32);
    const sig = preferHello ? await this.hello(challenge, reason) : "unavailable";
    if (sig === "refused") throw new VaultLocked("The user didn't confirm with Windows Hello, so nothing changed.");
    if (Buffer.isBuffer(sig)) return { lock: "hello", lockData: challenge.toString("base64"), key: helloKey(sig, challenge) };
    const key = randomBytes(32);
    return { lock: "os", lockData: this.protector.encrypt(key.toString("base64")).toString("base64"), key };
  }

  /** W and the private key, opened (Windows Hello asks when it locks them). */
  private async unlock(f: Local, reason: string): Promise<{ W: Buffer; lockKey: Buffer; priv: Buffer }> {
    const lockKey = await this.lockKey(f, reason);
    try {
      const W = openAes(lockKey, f.w);
      return { W, lockKey, priv: openAes(W, f.keys.priv) };
    } catch {
      throw new VaultLocked("The saved passwords couldn't be unlocked.");
    }
  }

  /** A new workspace key set, as the first PC to save a password makes it. */
  private async create(preferHello: boolean): Promise<Local> {
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: RSA_BYTES * 8 });
    const W = randomBytes(32);
    const L = randomBytes(32);
    const lock = await this.newLock(preferHello, "Turn on saved passwords for the built-in browser");
    return {
      v: 3,
      pcId: randomUUID().replace(/-/g, "").slice(0, 24),
      listKey: this.protector.encrypt(L.toString("base64")).toString("base64"),
      lock: lock.lock,
      lockData: lock.lockData,
      w: sealAes(lock.key, W),
      keys: {
        v: 1,
        id: randomUUID().replace(/-/g, "").slice(0, 24),
        pub: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
        priv: sealAes(W, privateKey.export({ type: "pkcs8", format: "der" })),
        list: sealAes(W, L),
        created: new Date().toISOString(),
      },
      logins: {},
      removed: {},
      never: {},
    };
  }

  // ------------------------------------------------------------ this PC's passwords

  /** What locks the passwords on this PC (null: nothing saved yet). */
  lock(): "hello" | "os" | null {
    return this.vault()?.lock ?? null;
  }

  /** Every saved sign-in, without passwords, newest use first. */
  list(): { logins: SavedLoginInfo[]; never: string[] } {
    const f = this.vault();
    if (!f) return { logins: [], never: [] };
    const L = this.listKey(f);
    const logins: SavedLoginInfo[] = [];
    for (const l of Object.values(f.logins)) {
      const m = this.meta(f, L, l);
      if (m) logins.push({ id: l.id, origin: m.origin, username: m.username, created: m.created, used: m.used });
    }
    const never: string[] = [];
    for (const n of Object.values(f.never)) {
      try {
        never.push(openAes(L, n.meta).toString("utf8"));
      } catch {}
    }
    return { logins: logins.sort((a, b) => (b.used ?? b.created).localeCompare(a.used ?? a.created)), never: never.sort() };
  }

  /** The saved sign-ins for a site (no passwords), newest use first. */
  forOrigin(origin: string): SavedLoginInfo[] {
    return this.list().logins.filter((l) => l.origin === origin);
  }

  never(origin: string): boolean {
    return this.list().never.includes(origin);
  }

  private sealLogin(f: Local, L: Buffer, id: string, meta: Meta, password: string): SharedLogin {
    const messageKey = randomBytes(32);
    const wrapped = publicEncrypt({ key: Buffer.from(f.keys.pub, "base64"), format: "der", type: "spki", padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, messageKey);
    return {
      id,
      meta: sealAes(L, Buffer.from(JSON.stringify(meta))),
      secret: Buffer.concat([wrapped, Buffer.from(sealAes(messageKey, Buffer.from(password, "utf8")), "base64")]).toString("base64"),
      updated: new Date().toISOString(),
    };
  }

  private openSecret(priv: Buffer, secret: string): string {
    const raw = Buffer.from(secret, "base64");
    const messageKey = privateDecrypt({ key: priv, format: "der", type: "pkcs8", padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, raw.subarray(0, RSA_BYTES));
    return openAes(messageKey, raw.subarray(RSA_BYTES).toString("base64")).toString("utf8");
  }

  /**
   * Saves a sign-in (replacing the password of the same username on the same site). Sealed to
   * the public key: no Windows Hello needed, except once when the very first one is saved.
   */
  async save(origin: string, username: string, password: string, preferHello: boolean): Promise<SavedLoginInfo> {
    if (!password) throw new Error("There's no password to save.");
    let f = this.vault();
    if (!f) {
      const waiting = this.read();
      const made = await this.create(preferHello);
      // A PC waiting to be let in keeps its id and its waiting key.
      if (waiting) {
        made.pcId = waiting.pcId;
        made.joinKey = waiting.joinKey ?? null;
      }
      // Another save may have made the vault while this one waited for Windows Hello: that one stays.
      f = this.vault() ?? made;
    }
    const L = this.listKey(f);
    const now = new Date().toISOString();
    let id = "";
    let meta: Meta | null = null;
    for (const l of Object.values(f.logins)) {
      const m = this.meta(f, L, l);
      if (m && m.origin === origin && m.username === username) {
        id = l.id;
        meta = m;
      }
    }
    if (!id) {
      if (Object.keys(f.logins).length >= MAX_LOGINS) throw new Error("There are too many saved passwords.");
      id = randomUUID().replace(/-/g, "");
      meta = { origin, username, created: now, used: null };
    }
    f.logins[id] = this.sealLogin(f, L, id, meta!, password);
    delete f.removed[id];
    delete f.never[this.neverId(L, origin)];
    this.write(f);
    return { id, origin, username, created: meta!.created, used: meta!.used };
  }

  /** A saved password, opened for the app to fill in: Windows Hello first when it locks them. */
  async reveal(id: string, reason: string): Promise<string> {
    const f = this.vault();
    const login = f?.logins[id];
    if (!f || !login) throw new VaultUnavailable("That saved password is gone.");
    const { priv } = await this.unlock(f, reason);
    return this.openSecret(priv, login.secret);
  }

  /** Changes what locks W here (Settings' "Ask for Windows Hello first"): opened with the old lock, locked with the new. */
  async setLock(lock: "hello" | "os"): Promise<void> {
    const f = this.vault();
    if (!f || f.lock === lock) return;
    const { W } = await this.unlock(f, "Change how saved passwords are locked");
    const next = await this.newLock(lock === "hello", "Lock saved passwords with Windows Hello");
    if (lock === "hello" && next.lock !== "hello") throw new VaultLocked("Windows Hello isn't set up on this PC.");
    // Read again after the prompts: what was saved, removed or set to never meanwhile stays.
    const fresh = this.vault();
    if (!fresh || fresh.w !== f.w || fresh.lock !== f.lock) throw new Error("The saved passwords changed meanwhile. Try again.");
    fresh.lock = next.lock;
    fresh.lockData = next.lockData;
    fresh.w = sealAes(next.key, W);
    this.write(fresh);
  }

  markUsed(id: string) {
    const f = this.vault();
    const login = f?.logins[id];
    if (!f || !login) return;
    const L = this.listKey(f);
    const m = this.meta(f, L, login);
    if (!m) return;
    m.used = new Date().toISOString();
    login.meta = sealAes(L, Buffer.from(JSON.stringify(m)));
    this.write(f);
  }

  remove(id: string): boolean {
    const f = this.vault();
    if (!f || !f.logins[id]) return false;
    delete f.logins[id];
    f.removed[id] = new Date().toISOString();
    this.write(f);
    return true;
  }

  private neverId(L: Buffer, origin: string) {
    return createHmac("sha256", L).update(origin).digest("hex").slice(0, 32);
  }

  /** Never offer to save for this site (or, with false, offer again). Before anything is saved there is nothing to remember it in. */
  setNever(origin: string, on: boolean) {
    const f = this.vault();
    if (!f) return;
    const L = this.listKey(f);
    const nid = this.neverId(L, origin);
    if (on) f.never[nid] = { meta: sealAes(L, Buffer.from(origin)) };
    else delete f.never[nid];
    this.write(f);
  }

  /**
   * Starts again with nothing saved on this PC: the file and its .bak are deleted. One this PC
   * can't open (another user's, or damaged) is kept aside instead, never deleted. (The workspace's
   * other PCs keep theirs; this PC can be let in again.)
   */
  reset() {
    if (!fs.existsSync(this.file())) return fs.rmSync(`${this.file()}.bak`, { force: true });
    let opens = false;
    try {
      const f = this.read();
      if (f?.w) this.listKey(f);
      opens = true;
    } catch {}
    if (opens) {
      fs.rmSync(this.file(), { force: true });
      fs.rmSync(`${this.file()}.bak`, { force: true });
    } else fs.renameSync(this.file(), `${this.file()}.reset-${Date.now()}`);
  }

  // ------------------------------------------------------------ between the workspace's PCs

  /** This PC's files and the shared folder agree on the workspace's keys. */
  private joined(f: Local | null, files: Files): boolean {
    const shared = files["keys.json"];
    if (!isObj(shared)) return true;
    return !!f && shared.id === f.keys.id;
  }

  /**
   * Brings this PC and the shared folder together: what the other PCs saved or removed comes in,
   * what this PC has that the folder lost (a sync that had to start again) goes back up. Returns
   * what to upload, and where things stand. Nothing here needs Windows Hello.
   */
  merge(files: Files, pcName: string): { changes: Change[]; status: SyncStatus } {
    const f = this.vault();
    const changes: Change[] = [];
    const recovery = isObj(files["recovery.json"]) && str(files["recovery.json"].set, 40) ? (files["recovery.json"].set as string) : null;
    const pcs = Object.entries(files)
      .filter(([p, v]) => p.startsWith("pcs/") && isObj(v) && str(v.name, 80))
      .map(([, v]) => (v as { name: string }).name);
    if (!this.joined(f, files)) {
      return { changes, status: { joined: false, othersHave: true, pcs, requests: [], recovery, waiting: f ? Object.keys(f.logins).length : 0 } };
    }
    if (!f) return { changes, status: { joined: true, othersHave: false, pcs, requests: [], recovery, waiting: 0 } };
    // The first PC: its keys go up.
    if (!isObj(files["keys.json"])) changes.push({ path: "keys.json", value: f.keys });
    for (const [p, v] of Object.entries(files)) {
      const m = /^logins\/(.+)\.json$/.exec(p);
      if (!m || !isObj(v) || !idOk(v.id) || v.id !== m[1] || !str(v.meta) || !str(v.secret) || !str(v.updated, 40)) continue;
      if (f.removed[v.id]) {
        changes.push({ path: p, value: null });
        continue;
      }
      const mine = f.logins[v.id];
      if (!mine || v.updated > mine.updated) f.logins[v.id] = { id: v.id, meta: v.meta as string, secret: v.secret as string, updated: v.updated as string };
    }
    for (const [p, v] of Object.entries(files)) {
      const m = /^removed\/(.+)\.json$/.exec(p);
      if (!m || !idOk(m[1])) continue;
      delete f.logins[m[1]];
      if (!f.removed[m[1]]) f.removed[m[1]] = isObj(v) && str(v.at, 40) ? (v.at as string) : new Date().toISOString();
      if (files[`logins/${m[1]}.json`]) changes.push({ path: `logins/${m[1]}.json`, value: null });
    }
    for (const [id, login] of Object.entries(f.logins)) {
      const up = files[`logins/${id}.json`];
      if (!isObj(up) || (up.updated as string) < login.updated) changes.push({ path: `logins/${id}.json`, value: login });
    }
    for (const [id, at] of Object.entries(f.removed)) if (!files[`removed/${id}.json`]) changes.push({ path: `removed/${id}.json`, value: { id, at } });
    for (const [p, v] of Object.entries(files)) {
      const m = /^never\/(.+)\.json$/.exec(p);
      if (m && idOk(m[1]) && isObj(v) && str(v.meta, 2000) && !f.never[m[1]]) f.never[m[1]] = { meta: v.meta as string };
    }
    for (const [nid, n] of Object.entries(f.never)) if (!files[`never/${nid}.json`]) changes.push({ path: `never/${nid}.json`, value: n });
    if (!isObj(files[`pcs/${f.pcId}.json`])) changes.push({ path: `pcs/${f.pcId}.json`, value: { name: pcName.slice(0, 80), added: new Date().toISOString() } });
    this.write(f);
    // PCs asking to be let in (not this one; not old ones).
    const requests: SyncStatus["requests"] = [];
    for (const [p, v] of Object.entries(files)) {
      const m = /^requests\/(.+)\.json$/.exec(p);
      if (!m || !isObj(v) || m[1] === f.pcId || !str(v.pub, 200) || !str(v.at, 40) || !str(v.name, 80)) continue;
      if (Date.now() - Date.parse(v.at as string) > JOIN_VALID_MS) continue;
      requests.push({ pcId: m[1], name: v.name as string, code: joinCode(v.pub as string) });
    }
    const allPcs = pcs.includes(pcName) ? pcs : [...pcs, pcName];
    return { changes, status: { joined: true, othersHave: false, pcs: allPcs, requests, recovery, waiting: 0 } };
  }

  /**
   * This PC asks to be let in: its own key (made again every five minutes), shown as a code that
   * the PC letting it in shows too. Returns the request to upload and the code.
   */
  joinRequest(pcName: string): { change: Change; code: string; expires: number } {
    if (!this.protector.available()) throw new VaultUnavailable("This PC can't keep passwords encrypted for you right now.");
    const f = this.read();
    // A PC with nothing saved yet keeps its waiting key in a file of its own.
    const holder = f ?? this.blank();
    let jk = holder.joinKey;
    if (!jk || Date.now() - Date.parse(jk.created) > JOIN_ROTATE_MS) {
      const { publicKey, privateKey } = generateKeyPairSync("x25519");
      jk = {
        priv: this.protector.encrypt(privateKey.export({ type: "pkcs8", format: "der" }).toString("base64")).toString("base64"),
        pub: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
        created: new Date().toISOString(),
      };
      holder.joinKey = jk;
      this.write(holder);
    }
    return {
      change: { path: `requests/${holder.pcId}.json`, value: { name: pcName.slice(0, 80), pub: jk.pub, at: jk.created } },
      code: joinCode(jk.pub),
      expires: Date.parse(jk.created) + JOIN_ROTATE_MS,
    };
  }

  /** A file for a PC that has nothing yet: its id and waiting key only, no keys of its own. */
  private blank(): Local {
    return { v: 3, pcId: randomUUID().replace(/-/g, "").slice(0, 24), listKey: "", lock: "os", lockData: "", w: "", keys: { v: 1, id: "", pub: "", priv: "", list: "", created: "" }, logins: {}, removed: {}, never: {} };
  }

  /** Lets a PC in that asked (only when it shows the same code): W and L, encrypted to its own key. Windows Hello asks first. */
  async approve(pcId: string, files: Files, byName: string): Promise<Change[]> {
    const f = this.vault();
    const req = files[`requests/${pcId}.json`];
    if (!f || !this.joined(f, files)) throw new VaultUnavailable("This PC doesn't have this workspace's passwords to share.");
    if (!idOk(pcId) || !isObj(req) || !str(req.pub, 200) || !str(req.at, 40) || Date.now() - Date.parse(req.at as string) > JOIN_VALID_MS)
      throw new Error("That request has expired. Ask the other PC to show its code again.");
    const { W } = await this.unlock(f, `Let ${String(req.name ?? "another PC").slice(0, 40)} have this workspace's passwords`);
    const L = this.listKey(f);
    const theirs = createPublicKey({ key: Buffer.from(req.pub as string, "base64"), format: "der", type: "spki" });
    const mine = generateKeyPairSync("x25519");
    const epk = mine.publicKey.export({ type: "spki", format: "der" }).toString("base64");
    const k = Buffer.from(hkdfSync("sha256", diffieHellman({ privateKey: mine.privateKey, publicKey: theirs }), Buffer.from(`${req.pub}|${epk}`), "conversations passwords grant", 32));
    const box = sealAes(k, Buffer.from(JSON.stringify({ w: W.toString("base64"), l: L.toString("base64"), keys: f.keys.id, for: req.pub })));
    return [
      { path: `grants/${pcId}.json`, value: { epk, box, by: byName.slice(0, 80), at: new Date().toISOString() } },
      { path: `requests/${pcId}.json`, value: null },
    ];
  }

  /** Says no to a PC that asked ("Not me"): its request goes. */
  decline(pcId: string): Change[] {
    return idOk(pcId) ? [{ path: `requests/${pcId}.json`, value: null }] : [];
  }

  /** A grant for this PC, opened: W and L, if one is there and it's for this PC's current key. */
  private openGrant(f: Local, files: Files): { W: Buffer; L: Buffer } | null {
    const g = files[`grants/${f.pcId}.json`];
    if (!isObj(g) || !str(g.epk, 200) || !str(g.box) || !f.joinKey) return null;
    try {
      const myPriv = createPrivateKey({ key: Buffer.from(this.protector.decrypt(Buffer.from(f.joinKey.priv, "base64")), "base64"), format: "der", type: "pkcs8" });
      const theirs = createPublicKey({ key: Buffer.from(g.epk as string, "base64"), format: "der", type: "spki" });
      const k = Buffer.from(hkdfSync("sha256", diffieHellman({ privateKey: myPriv, publicKey: theirs }), Buffer.from(`${f.joinKey.pub}|${g.epk}`), "conversations passwords grant", 32));
      const got = JSON.parse(openAes(k, g.box as string).toString("utf8")) as { w?: string; l?: string; for?: string };
      if (got.for !== f.joinKey.pub || !got.w || !got.l) return null;
      return { W: Buffer.from(got.w, "base64"), L: Buffer.from(got.l, "base64") };
    } catch {
      return null;
    }
  }

  /** Whether a grant for this PC is waiting in the shared folder. */
  hasGrant(files: Files): boolean {
    const f = this.read();
    return !!f && !!this.openGrant(f, files);
  }

  /**
   * Takes the workspace's keys (from a grant, or the recovery phrase): checked against the shared
   * ones, then W locked here (Windows Hello may ask once). Passwords saved here before (sealed to
   * this PC's own keys) are opened and sealed again to the workspace's, to go up with the next sync.
   */
  private async adopt(f: Local, W: Buffer, L: Buffer, files: Files, preferHello: boolean): Promise<Change[]> {
    const shared = files["keys.json"];
    if (!isObj(shared) || !str(shared.id, 80) || !str(shared.pub) || !str(shared.priv) || !str(shared.list)) throw new VaultUnavailable("The workspace's passwords aren't in its repository yet.");
    try {
      openAes(W, shared.priv as string);
      if (!openAes(W, shared.list as string).equals(L)) throw new Error("list key");
    } catch {
      throw new VaultUnavailable("Those keys don't open this workspace's passwords.");
    }
    const keys = shared as unknown as SharedKeys;
    // What this PC saved on its own (sealed to its own keys): opened once (Windows Hello may ask),
    // then sealed again to the workspace's. The same opening locks W here: no second prompt.
    const own: { meta: Meta; password: string; id: string }[] = [];
    let lockKey: Buffer | null = null;
    let lockFields: Pick<Local, "lock" | "lockData"> = { lock: f.lock, lockData: f.lockData };
    if (f.w) {
      const opened = await this.unlock(f, "Add this PC to the workspace's saved passwords");
      lockKey = opened.lockKey;
      if (f.keys.id !== keys.id) {
        const oldL = this.listKey(f);
        for (const l of Object.values(f.logins)) {
          const m = this.meta(f, oldL, l);
          if (m) own.push({ meta: m, password: this.openSecret(opened.priv, l.secret), id: l.id });
        }
      }
    } else {
      const made = await this.newLock(preferHello, "Lock this workspace's saved passwords on this PC");
      lockKey = made.key;
      lockFields = { lock: made.lock, lockData: made.lockData };
    }
    const next: Local = {
      ...f,
      listKey: this.protector.encrypt(L.toString("base64")).toString("base64"),
      lock: lockFields.lock,
      lockData: lockFields.lockData,
      w: sealAes(lockKey, W),
      keys,
      logins: {},
      removed: {},
      never: {},
      joinKey: null,
      tries: null,
    };
    for (const o of own) next.logins[o.id] = this.sealLogin(next, L, o.id, o.meta, o.password);
    this.write(next);
    return [
      { path: `grants/${f.pcId}.json`, value: null },
      { path: `requests/${f.pcId}.json`, value: null },
    ];
  }

  /** Takes a grant for this PC if one is there (the PC letting it in has done its part). */
  async acceptGrant(files: Files, preferHello: boolean): Promise<Change[] | null> {
    const f = this.read();
    if (!f || this.joined(f, files)) return null;
    const got = this.openGrant(f, files);
    if (!got) return null;
    return this.adopt(f, got.W, got.L, files, preferHello);
  }

  /** A new recovery phrase (Windows Hello asks first): its words, to show once, and what to upload once you've written them down. */
  async newRecovery(files: Files, byName: string): Promise<{ words: string[]; change: Change }> {
    const f = this.vault();
    if (!f || !this.joined(f, files)) throw new VaultUnavailable("Save a password first: there's nothing to recover yet.");
    const { W } = await this.unlock(f, "Make a recovery phrase for this workspace's saved passwords");
    const L = this.listKey(f);
    const words = newPhrase();
    const salt = randomBytes(16);
    const key = await phraseKey(words, salt);
    const wrapped = sealAes(key, Buffer.from(JSON.stringify({ w: W.toString("base64"), l: L.toString("base64"), keys: f.keys.id })));
    return { words, change: { path: "recovery.json", value: { v: 1, salt: salt.toString("base64"), wrapped, keys: f.keys.id, set: new Date().toISOString(), by: byName.slice(0, 80) } } };
  }

  /** Lets this PC in with the recovery phrase. Five wrong tries in a row pause it for an hour. */
  async useRecovery(text: string, files: Files, preferHello: boolean): Promise<Change[]> {
    const f = this.read() ?? this.blank();
    const tries = f.tries;
    if (tries && tries.count >= MAX_TRIES && Date.now() - Date.parse(tries.since) < 60 * 60_000) throw new VaultLocked("Five wrong tries in a row: try again in an hour.");
    const words = readPhrase(text);
    const rec = files["recovery.json"];
    if (!isObj(rec) || !str(rec.salt, 100) || !str(rec.wrapped)) throw new VaultUnavailable("No recovery phrase has been set for this workspace.");
    const wrong = () => {
      const t = f.tries && Date.now() - Date.parse(f.tries.since) < 60 * 60_000 ? f.tries : { count: 0, since: new Date().toISOString() };
      f.tries = { count: t.count + 1, since: t.since };
      this.write(f);
      return new VaultLocked("Those words don't match this workspace's recovery phrase.");
    };
    if (!words) throw wrong();
    let got: { w: string; l: string };
    try {
      got = JSON.parse(openAes(await phraseKey(words, Buffer.from(rec.salt as string, "base64")), rec.wrapped as string).toString("utf8"));
    } catch {
      throw wrong();
    }
    return this.adopt(f, Buffer.from(got.w, "base64"), Buffer.from(got.l, "base64"), files, preferHello);
  }

  /** This PC's id in the shared folder (null: nothing here yet). */
  pcId(): string | null {
    return this.read()?.pcId ?? null;
  }

  /** Passwords saved here before this PC was let in. */
  waiting(): number {
    const f = this.vault();
    return f ? Object.keys(f.logins).length : 0;
  }
}
