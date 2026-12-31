// Saved passwords for one workspace's built-in browser (Figma B6 to B8, B13 to B16), kept in the
// workspace's data folder and shared between its PCs through the workspace's private repository.
//
// Keys:
// - W, the workspace's key: it opens the private key below. Each PC keeps W locked by Windows
//   Hello (a key made from a Hello signature only your PIN, fingerprint or face can produce) or,
//   without Hello, by the operating system's key for this user (Electron's safeStorage).
// - L, the list key: it seals each saved sign-in's site, username and dates, and signs every
//   shared file (HMAC), so a file not made by one of the workspace's PCs is never taken. Each PC
//   keeps L sealed by the operating system, so the list shows without asking.
// - A key pair: each password is sealed to its public half (anyone may add one, no prompt), and
//   only its private half, sealed with W, opens one.
//
// Anyone who can write to the repository (a model on one of the PCs, say) is assumed hostile:
// - A PC that has the workspace's keys never takes others: changed keys are reported, not used.
// - A new PC is let in by comparing a code of four words (from BIP39's list of 2048) shown on
//   both PCs, made from a random number each PC adds, the new PC's committed to before it sees
//   the other's (as Bluetooth pairing does): someone in between gets one guess in about 17
//   million million (2^44), never more. You confirm on both.
// - Every shared file is signed with L; one that isn't is ignored.
//
// Sign-ins chats may use without asking (you turn that on for one, on this PC, in Settings): the
// file on disk stays as locked as it was. Turning it on needs W, so Windows Hello asks; the mark left
// in the file is signed with W over the site, the username and the sealed password itself, so nothing
// that can't pass Windows Hello can make one, or put another password under it. While the app runs,
// those passwords (no others) stay open in its memory. After a restart the next sign-in asks as
// always; its card names the marked ones it opens again (a file put back from before you turned one
// off shows there), and only those named are opened.
//
// Passwords never leave the main process except into the page's own field when the app fills it
// in; a model is never given one.

import fs from "node:fs";
import path from "node:path";
import { constants, createCipheriv, createDecipheriv, createHash, createHmac, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, privateDecrypt, publicEncrypt, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { newPhrase, phraseKey, readPhrase } from "./words";
import { wordlist as BIP39 } from "@scure/bip39/wordlists/english.js";
import type { ImportedLogin } from "./import";
import { quietSite } from "../../shared/api";

export interface SavedLoginInfo {
  id: string;
  origin: string;
  username: string;
  created: string;
  used: string | null;
  /** Chats sign in with it on this PC without asking. (What the file says: only openQuietly checks the mark.) */
  quiet?: boolean;
}

/** The operating system's encryption for this user (safeStorage in the app; a stand-in in tests). */
export interface Protector {
  available(): boolean;
  encrypt(plain: string): Buffer;
  decrypt(sealed: Buffer): string;
  /** A value sealed the old way, sealed again the current way (null: it's current, or can't be opened here). */
  reseal?(sealed: Buffer): Buffer | null;
}

/** Windows Hello: a signature over `challenge` that only you can make (the same every time for the same challenge), or why there isn't one. */
export type HelloSigner = (challenge: Buffer, reason: string) => Promise<Buffer | "refused" | "unavailable">;

/** The shared folder's files, by their path under _browser; a change writes one (value) or removes it (null). */
export type Files = Record<string, unknown>;
export interface Change {
  path: string;
  value: unknown | null;
  /** Only if no such file is there (the engine refuses otherwise): the workspace's keys, made once. */
  onlyIfAbsent?: boolean;
}

interface SharedKeys {
  v: 1;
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
  /** HMAC with L over id, meta, secret and updated: only the workspace's PCs make one. */
  mac: string;
}
/**
 * An API key (Settings > Passwords & keys, Figma K1, K2). Its name and a hint (the first and last few
 * characters) are sealed with L like a sign-in's site. Its value: one chats get is sealed with L
 * too (the app hands it to every chat without asking: the operating system's key opens it); one
 * only you use is sealed to the public key like a password (opened only after Windows Hello).
 */
interface SharedSecret {
  id: string;
  meta: string;
  /** "L:" + sealed with L, or "P:" + sealed to the public key. */
  value: string;
  updated: string;
  mac: string;
}
interface SecretMeta {
  name: string;
  chats: boolean;
  hint: string;
  created: string;
  /** The app itself uses it for this, without asking you each time. No chat gets it. ("app": the sign-in of an app you connected, never listed as a key.) */
  use?: "calls" | "app";
}
export interface SecretInfo {
  id: string;
  name: string;
  /** Chats in the workspace get it (as an environment variable); otherwise only you, by copying it. */
  chats: boolean;
  hint: string;
  created: string;
  /** The app's own: Percy's calls run on it. */
  use?: "calls";
}
interface Removal {
  id: string;
  at: string;
  mac: string;
}
interface NeverEntry {
  /** The site, sealed with L. */
  meta: string;
  on: boolean;
  updated: string;
  mac: string;
}
interface Meta {
  origin: string;
  username: string;
  created: string;
  used: string | null;
}
/** A PC asking to be let in, as it keeps it: its key and its number (both sealed by the operating system). */
interface Asking {
  priv: string;
  pub: string;
  nonce: string;
  created: string;
  /** The answer it took (a PC that has the passwords: its key and number), and the code they make. */
  answer?: { by: string; pub: string; nonce: string } | null;
  /** You said the other PC shows the same code: only then is its grant taken. */
  confirmed?: boolean;
  /** What the request says, to send it again when it didn't reach GitHub. */
  name?: string;
  person?: string | null;
  /** The request was seen in the repository: gone from there without a grant, somebody said no. */
  sent?: boolean;
  /** The key of this PC's request before this one (it may still stand there when this one didn't go up). */
  before?: string;
  declined?: boolean;
}
/**
 * A PC answering one that asks, as it keeps it: with the request it answered (its key and
 * commitment), so a request changed in the repository afterwards is never the one let in.
 */
interface Answering {
  priv: string;
  pub: string;
  nonce: string;
  created: string;
  reqPub: string;
  reqCommit: string;
  reqName: string;
}
interface Local {
  v: 4;
  pcId: string;
  listKey: string;
  lock: "hello" | "os";
  lockData: string;
  w: string;
  keys: SharedKeys;
  /** These keys have been seen in the shared folder: from then on, other keys there are someone else's. */
  shared?: boolean;
  /** Sign-ins chats may use here without asking, by id: signed with W. This PC only, never shared. */
  quiet?: Record<string, string>;
  logins: Record<string, SharedLogin>;
  removed: Record<string, Removal>;
  never: Record<string, NeverEntry>;
  /** API keys (none in a file from before they came). */
  secrets?: Record<string, SharedSecret>;
  asking?: Asking | null;
  answering?: Record<string, Answering>;
  /** Requests this PC said no to (by the asking PC: the request's key), until they are gone from the repository. */
  declined?: Record<string, string>;
  /** How often this PC answered asking PCs lately (all of them together): each answer is a chance at a code. */
  answered?: { count: number; since: string } | null;
  tries?: { count: number; since: string } | null;
}

/** A PC asking to be let in. `person`: whose it says it is, in a workspace several people share (its word only: the four words are the proof). */
export interface PcRequest {
  pcId: string;
  name: string;
  person?: string;
  code: string | null;
  answered: boolean;
  answeredElsewhere: boolean;
}

/** Where this workspace's passwords stand between its PCs (Settings > PCs & phones, B13 and B14). */
export interface SyncStatus {
  joined: boolean;
  othersHave: boolean;
  pcs: string[];
  /** PCs asking to be let in, as this PC sees them: its code once there is one (null: still being made). */
  requests: PcRequest[];
  /** How many passwords and API keys the repository holds (sealed). */
  there?: { passwords: number; keys: number };
  /** Requests left out for their time: old ones, or a PC's clock is wrong. */
  untimely?: number;
  recovery: string | null;
  waiting: number;
  /** When each PC that has the passwords got them, by its name. */
  added?: Record<string, string>;
  /** Another of your PCs took this one off: its copy of the passwords is gone. */
  dropped?: boolean;
  /** The keys in the repository aren't the ones this PC has: someone changed them. Nothing is synced until reset. */
  tampered?: boolean;
}

/** This PC asking to be let in (B13): the code once both PCs' numbers are in, and whether you've confirmed it. */
export interface JoinState {
  code: string | null;
  answeredBy: string | null;
  confirmed: boolean;
  expires: number;
  /** The other PC said no. */
  declined?: boolean;
}

const FILE = "browser-passwords.json";
const MAX_LOGINS = 5000;
const RSA_BYTES = 384;
const JOIN_VALID_MS = 10 * 60_000;
const SKEW_MS = 2 * 60_000;
const MAX_TRIES = 5;
const MAX_ANSWERS = 3;

const SAME_LOGIN = "That website and username are saved already. Edit that one instead.";

/** A sign-in that waits for Windows Hello, as the card before it names it: its mark counts only with that name. */
export interface QuietWaiting {
  origin: string;
  username: string;
  mark: string;
}

/** A password open in the app's memory, for a sign-in you let chats use without asking: only as it was when it was opened. */
interface OpenLogin {
  mark: string;
  origin: string;
  username: string;
  password: string;
}
/** By vault file. (Sealed with a key made at each start, so none lies about in plain text.) `key`: what signs the marks. */
const openLogins = new Map<string, { key: string; logins: Map<string, OpenLogin> }>();
const memoryKey = randomBytes(32);
/** Marks turned off since the app started: put back into a file, they still open nothing. */
const revoked = new Set<string>();
/** A mark: a number of its own | the sealed password it is for (its hash) | the signature. */
const secretHash = (secret: string) => createHash("sha256").update(secret).digest("base64");
const markFits = (mark: unknown, secret: string): mark is string => str(mark, 300) && mark.split("|")[1] === secretHash(secret) && !revoked.has(mark);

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
/** An environment variable's name. */
const SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
/** What a key shows in the list: its first few characters (a kind, like sk-) and its last four. */
export function secretHint(value: string): string {
  const v = value.trim();
  // Never more than a quarter of it: a short key shows none.
  if (v.length < 20) return "••••";
  const head = /^[A-Za-z]{2,8}[-_]/.exec(v)?.[0] ?? "";
  return `${head.length + 4 <= v.length / 4 ? head : ""}…${v.slice(-4)}`;
}
const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max = 100_000): v is string => typeof v === "string" && v.length <= max;
const idOk = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9_-]{6,80}$/.test(s);
const newId = () => randomUUID().replace(/-/g, "").slice(0, 24);
/** A time from another PC that is real and recent (not far in the future, not older than the window). */
const fresh = (at: unknown, windowMs = JOIN_VALID_MS) => {
  if (!str(at, 40)) return false;
  const t = Date.parse(at);
  return Number.isFinite(t) && t <= Date.now() + SKEW_MS && Date.now() - t <= windowMs;
};
/** A PC's name as another PC said it: printable, short. */
const nameOf = (v: unknown) => (str(v, 200) ? v.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮]/g, "").trim().slice(0, 40) : "") || "Another PC";
const eq = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * The code both PCs show: four words from BIP39's English list of 2048 (11 bits each, 44 in
 * all), made from both PCs' keys and both their numbers.
 */
export function pairingCode(askerPub: string, answerPub: string, askerNonce: string, answerNonce: string): string {
  const h = createHash("sha256").update(`conversations pairing words|${askerPub}|${answerPub}|${askerNonce}|${answerNonce}`).digest();
  const bits = h.readBigUInt64BE(0) >> 20n;
  return [3, 2, 1, 0].map((i) => BIP39[Number((bits >> BigInt(i * 11)) & 2047n)]).join(" ");
}
const commitment = (pub: string, nonce: string) => createHash("sha256").update(`conversations pairing commit|${pub}|${nonce}`).digest("hex");
/** The key a grant is sealed with: both PCs' shared secret and everything they said to each other. */
const grantKey = (shared: Buffer, askerPub: string, answerPub: string, askerNonce: string, answerNonce: string) =>
  Buffer.from(hkdfSync("sha256", shared, Buffer.from(`${askerPub}|${answerPub}|${askerNonce}|${answerNonce}`), "conversations passwords grant v2", 32));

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
    let f: Local;
    try {
      f = JSON.parse(text) as Local;
      if (f.v !== 4) throw new Error("old");
    } catch {
      throw new VaultUnavailable("The saved passwords couldn't be opened on this PC. You can reset them in Settings > Passwords & keys.");
    }
    this.resealOld(f, text);
    return f;
  }

  /**
   * What this PC's own lock sealed the old way (one lock per workspace's window) is sealed again
   * with the lock every window shares, so any window can open it from now on. Only what this
   * window can open; the rest waits for the window that sealed it.
   */
  private resealOld(f: Local, text: string) {
    const reseal = this.protector.reseal?.bind(this.protector);
    if (!reseal) return;
    let changed = false;
    const again = (v: string | undefined): string | undefined => {
      if (!v) return v;
      const next = reseal(Buffer.from(v, "base64"));
      if (!next) return v;
      changed = true;
      return next.toString("base64");
    };
    f.listKey = again(f.listKey) ?? f.listKey;
    if (f.lock === "os") f.lockData = again(f.lockData) ?? f.lockData;
    if (f.asking) {
      f.asking.priv = again(f.asking.priv) ?? f.asking.priv;
      f.asking.nonce = again(f.asking.nonce) ?? f.asking.nonce;
    }
    for (const a of Object.values(f.answering ?? {})) a.priv = again(a.priv) ?? a.priv;
    if (!changed) return;
    try {
      // Only over the file as it was read: a change another window made meanwhile is never lost.
      if (fs.readFileSync(this.file(), "utf8") === text) this.write(f);
    } catch {
      // Not written now (the file is busy): sealed again next time.
    }
  }

  /** Where this PC's own request stands, for Settings (null: not asking, or it can't be read here). */
  joinStatus(): JoinState | null {
    try {
      const f = this.read();
      return f?.asking ? this.joinState(f) : null;
    } catch {
      return null;
    }
  }

  /**
   * Written whole and synced to disk; the previous copy kept as .bak, except when what locks W
   * changes (a copy under the old lock must not outlive it). A rename blocked for a moment
   * (antivirus) is tried again.
   */
  private write(f: Local, { backup = true } = {}) {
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
      if (backup && fs.existsSync(this.file())) fs.copyFileSync(this.file(), `${this.file()}.bak`);
      else fs.rmSync(`${this.file()}.bak`, { force: true });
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
      throw new VaultUnavailable("The saved passwords couldn't be opened on this PC. You can reset them in Settings > Passwords & keys.");
    }
  }

  private macKey(L: Buffer) {
    return Buffer.from(hkdfSync("sha256", L, Buffer.alloc(0), "conversations passwords file signatures", 32));
  }
  private sign(L: Buffer, ...parts: string[]) {
    return createHmac("sha256", this.macKey(L)).update(parts.join("\u0000")).digest("base64");
  }
  private signed(L: Buffer, mac: unknown, ...parts: string[]) {
    return str(mac, 100) && eq(mac, this.sign(L, ...parts));
  }

  private meta(L: Buffer, login: SharedLogin): Meta | null {
    try {
      return JSON.parse(openAes(L, login.meta).toString("utf8")) as Meta;
    } catch {
      return null;
    }
  }

  private async lockKey(f: Pick<Local, "lock" | "lockData">, reason: string): Promise<Buffer> {
    if (f.lock === "os") return Buffer.from(this.protector.decrypt(Buffer.from(f.lockData, "base64")), "base64");
    const challenge = Buffer.from(f.lockData, "base64");
    const sig = await this.hello(challenge, reason);
    if (sig === "refused") throw new VaultLocked("The user didn't confirm with Windows Hello.");
    if (sig === "unavailable") throw new VaultLocked("Windows Hello isn't available on this PC right now, so saved passwords can't be opened.");
    return helloKey(sig, challenge);
  }

  private async newLock(preferHello: boolean, reason: string): Promise<{ lock: Local["lock"]; lockData: string; key: Buffer }> {
    const challenge = randomBytes(32);
    const sig = preferHello ? await this.hello(challenge, reason) : "unavailable";
    if (sig === "refused") throw new VaultLocked("The user didn't confirm with Windows Hello, so nothing changed.");
    if (Buffer.isBuffer(sig)) return { lock: "hello", lockData: challenge.toString("base64"), key: helloKey(sig, challenge) };
    const key = randomBytes(32);
    return { lock: "os", lockData: this.protector.encrypt(key.toString("base64")).toString("base64"), key };
  }

  private async unlock(f: Local, reason: string): Promise<{ W: Buffer; lockKey: Buffer; priv: Buffer }> {
    const lockKey = await this.lockKey(f, reason);
    try {
      const W = openAes(lockKey, f.w);
      return { W, lockKey, priv: openAes(W, f.keys.priv) };
    } catch {
      throw new VaultLocked("The saved passwords couldn't be unlocked.");
    }
  }

  private async create(preferHello: boolean): Promise<Local> {
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: RSA_BYTES * 8 });
    const W = randomBytes(32);
    const L = randomBytes(32);
    const lock = await this.newLock(preferHello, "Turn on saved passwords for the built-in browser");
    return {
      v: 4,
      pcId: newId(),
      listKey: this.protector.encrypt(L.toString("base64")).toString("base64"),
      lock: lock.lock,
      lockData: lock.lockData,
      w: sealAes(lock.key, W),
      keys: {
        v: 1,
        id: newId(),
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

  lock(): "hello" | "os" | null {
    return this.vault()?.lock ?? null;
  }

  list(): { logins: SavedLoginInfo[]; never: string[] } {
    const f = this.vault();
    if (!f) return { logins: [], never: [] };
    const L = this.listKey(f);
    const logins: SavedLoginInfo[] = [];
    for (const l of Object.values(f.logins)) {
      const m = this.meta(L, l);
      if (m) logins.push({ id: l.id, origin: m.origin, username: m.username, created: m.created, used: m.used, ...(quietSite(m.origin) && markFits(f.quiet?.[l.id], l.secret) ? { quiet: true } : {}) });
    }
    const never: string[] = [];
    for (const n of Object.values(f.never)) {
      if (!n.on) continue;
      try {
        never.push(openAes(L, n.meta).toString("utf8"));
      } catch {}
    }
    return { logins: logins.sort((a, b) => (b.used ?? b.created).localeCompare(a.used ?? a.created)), never: never.sort() };
  }

  forOrigin(origin: string): SavedLoginInfo[] {
    return this.list().logins.filter((l) => l.origin === origin);
  }

  never(origin: string): boolean {
    return this.list().never.includes(origin);
  }

  private sealLogin(f: Local, L: Buffer, id: string, meta: Meta, password: string): SharedLogin {
    const messageKey = randomBytes(32);
    const wrapped = publicEncrypt({ key: Buffer.from(f.keys.pub, "base64"), format: "der", type: "spki", padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, messageKey);
    const sealedMeta = sealAes(L, Buffer.from(JSON.stringify(meta)));
    const secret = Buffer.concat([wrapped, Buffer.from(sealAes(messageKey, Buffer.from(password, "utf8")), "base64")]).toString("base64");
    const updated = new Date().toISOString();
    return { id, meta: sealedMeta, secret, updated, mac: this.sign(L, "login", id, sealedMeta, secret, updated) };
  }

  private openSecret(priv: Buffer, secret: string): string {
    const raw = Buffer.from(secret, "base64");
    const messageKey = privateDecrypt({ key: priv, format: "der", type: "pkcs8", padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, raw.subarray(0, RSA_BYTES));
    return openAes(messageKey, raw.subarray(RSA_BYTES).toString("base64")).toString("utf8");
  }

  async save(origin: string, username: string, password: string, preferHello: boolean): Promise<SavedLoginInfo> {
    if (!password) throw new Error("There's no password to save.");
    let f = this.vault();
    if (!f) {
      const waiting = this.read();
      const made = await this.create(preferHello);
      if (waiting) {
        made.pcId = waiting.pcId;
        made.asking = waiting.asking ?? null;
      }
      f = this.vault() ?? made;
    }
    const L = this.listKey(f);
    const now = new Date().toISOString();
    let id = "";
    let meta: Meta | null = null;
    for (const l of Object.values(f.logins)) {
      const m = this.meta(L, l);
      if (m && m.origin === origin && m.username === username) {
        id = l.id;
        meta = m;
      }
    }
    if (!id) {
      if (Object.keys(f.logins).length >= MAX_LOGINS) throw new Error("There are too many saved passwords.");
      id = newId();
      meta = { origin, username, created: now, used: null };
    }
    f.logins[id] = this.sealLogin(f, L, id, meta!, password);
    const forgot = this.renew(f, id, meta!, password);
    delete f.removed[id];
    const nid = this.neverId(L, origin);
    if (f.never[nid]?.on) f.never[nid] = this.neverEntry(L, origin, false);
    this.write(f, { backup: !forgot });
    return { id, origin, username, created: meta!.created, used: meta!.used };
  }

  /** One you type in yourself in Settings: never over another one that is there. */
  async add(origin: string, username: string, password: string, preferHello: boolean): Promise<SavedLoginInfo> {
    if (this.vault() && this.list().logins.some((l) => l.origin === origin && l.username === username)) throw new Error(SAME_LOGIN);
    return this.save(origin, username, password, preferHello);
  }

  /** Changes a saved one: its site, its username, and its password when there is a new one (null: the same). Nothing is opened for it. */
  edit(id: string, to: { origin: string; username: string; password: string | null }): SavedLoginInfo {
    const f = this.vault();
    const login = f?.logins[id];
    const L = f && this.listKey(f);
    const meta = login && this.meta(L!, login);
    if (!f || !L || !login || !meta) throw new Error("That password isn't saved any more.");
    for (const l of Object.values(f.logins)) {
      const m = l.id === id ? null : this.meta(L, l);
      if (m && m.origin === to.origin && m.username === to.username) throw new Error(SAME_LOGIN);
    }
    const next: Meta = { ...meta, origin: to.origin, username: to.username };
    // Another site or username: chats ask again until you say otherwise.
    let forgot = (next.origin !== meta.origin || next.username !== meta.username) && this.forgetQuiet(f, id);
    if (to.password) {
      f.logins[id] = this.sealLogin(f, L, id, next, to.password);
      forgot = this.renew(f, id, next, to.password) || forgot;
    } else {
      const sealed = sealAes(L, Buffer.from(JSON.stringify(next)));
      const updated = new Date().toISOString();
      f.logins[id] = { id, meta: sealed, secret: login.secret, updated, mac: this.sign(L, "login", id, sealed, login.secret, updated) };
    }
    this.write(f, { backup: !forgot });
    return { id, ...next };
  }

  /** How many of these are already saved here (same site and username): they're skipped. */
  importPreview(entries: { origin: string; username: string }[]): { total: number; already: number } {
    const have = new Set(this.list().logins.map((l) => `${l.origin}\u0000${l.username}`));
    return { total: entries.length, already: entries.filter((e) => have.has(`${e.origin}\u0000${e.username}`)).length };
  }

  /** Set up the lock before loading the confirmed CSV. From then to the encrypted write there is no await. */
  async importMany(load: () => ImportedLogin[], requireHello: boolean): Promise<{ added: number; skipped: number }> {
    let f = this.vault();
    if (!f) {
      const made = await this.create(requireHello);
      const fresh = this.read();
      if (fresh?.w) throw new VaultLocked("The saved passwords changed meanwhile. Try the import again.");
      if (requireHello && made.lock !== "hello") throw new VaultLocked("Import needs Windows Hello. Set it up on this PC and try again.");
      if (fresh) {
        made.pcId = fresh.pcId;
        made.asking = fresh.asking ?? null;
      }
      f = made;
    } else if (requireHello) {
      if (f.lock !== "hello") throw new VaultLocked("This vault uses Windows account encryption. Lock them with Windows Hello first: turn on Ask before a password is used in Settings > Passwords & keys.");
      // Verify this PC can still open its vault before importing and offering to discard the CSV.
      const opened = await this.unlock(f, "Import saved passwords into the built-in browser");
      opened.priv.fill(0);
      opened.W.fill(0);
      opened.lockKey.fill(0);
      const fresh = this.vault();
      if (!fresh || fresh.w !== f.w || fresh.lock !== f.lock || !this.sameKeys(f, fresh.keys)) {
        throw new VaultLocked("The saved passwords changed meanwhile. Try the import again.");
      }
      f = fresh;
    }
    const L = this.listKey(f);
    const entries = load();
    if (!entries.length) return { added: 0, skipped: 0 };
    const have = new Set<string>();
    for (const l of Object.values(f.logins)) {
      const m = this.meta(L, l);
      if (m) have.add(`${m.origin}\u0000${m.username}`);
    }
    const now = new Date().toISOString();
    let added = 0;
    let skipped = 0;
    const adding = entries.filter((e) => e.password && !have.has(`${e.origin}\u0000${e.username}`)).length;
    if (Object.keys(f.logins).length + adding > MAX_LOGINS) throw new Error(`That would be more than ${MAX_LOGINS.toLocaleString("en-GB")} saved passwords in this workspace, the most it keeps.`);
    for (const e of entries) {
      const key = `${e.origin}\u0000${e.username}`;
      if (have.has(key) || !e.password) {
        skipped++;
        continue;
      }
      if (Object.keys(f.logins).length >= MAX_LOGINS) throw new Error("There are too many saved passwords.");
      const id = newId();
      f.logins[id] = this.sealLogin(f, L, id, { origin: e.origin, username: e.username, created: now, used: null }, e.password);
      have.add(key);
      added++;
      // A site marked "never save" that you import a password for is saved now, as when you save one.
      const nid = this.neverId(L, e.origin);
      if (f.never[nid]?.on) f.never[nid] = this.neverEntry(L, e.origin, false);
    }
    this.write(f);
    return { added, skipped };
  }

  /**
   * Every saved password as a CSV in Chrome's columns (name,url,username,password), for another
   * browser to import (B8 > Export). Windows Hello asks once first. Anyone with the file can read them.
   */
  async exportCsv(): Promise<{ csv: string; count: number; damaged: number }> {
    const f = this.vault();
    if (!f || !Object.keys(f.logins).length) throw new VaultUnavailable("There are no saved passwords to export.");
    // Every password at once, in plain text: Windows Hello always asks, even when it doesn't lock them.
    if (f.lock === "os") {
      const sig = await this.hello(randomBytes(32), "Export every saved password to a file");
      if (sig === "refused") throw new VaultLocked("The user didn't confirm with Windows Hello, so nothing was exported.");
      if (sig === "unavailable") throw new VaultLocked("Exporting needs Windows Hello (a PIN, fingerprint or face) set up on this PC.");
    }
    const { priv } = await this.unlock(f, "Export every saved password to a file");
    const L = this.listKey(f);
    // Quoted as CSV needs, never changed: a password starting with = or - must import back as it is.
    const cell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const rows = ["name,url,username,password"];
    let damaged = 0;
    for (const l of Object.values(f.logins)) {
      const m = this.meta(L, l);
      let password: string;
      try {
        if (!m) throw new Error("meta");
        password = this.openSecret(priv, l.secret);
      } catch {
        damaged++;
        continue;
      }
      rows.push([new URL(m.origin).host, m.origin, m.username, password].map(cell).join(","));
    }
    return { csv: rows.join("\r\n") + "\r\n", count: rows.length - 1, damaged };
  }

  /** A person's choice in the browser. Never use a chat's quiet permission.
   * Check the signed identity on both sides of the OS prompt. */
  async forForm(id: string, origin: string, username: string, passwordStep: boolean, requireHello: boolean): Promise<string | null> {
    const changed = () => new VaultUnavailable("The saved login changed. Choose it again.");
    const check = () => {
      const f = this.vault();
      const entry = f?.logins[id];
      if (!f || !entry || entry.id !== id) throw changed();
      if (requireHello && f.lock !== "hello") throw new VaultLocked("Lock saved passwords with Windows Hello in Settings before filling them.");
      const L = this.listKey(f);
      const m = this.meta(L, entry);
      if (!m || m.origin !== origin || m.username !== username || !this.signed(L, entry.mac, "login", id, entry.meta, entry.secret, entry.updated)) throw changed();
      return { f, entry };
    };
    const { f, entry } = check();
    const { W, priv, lockKey } = await this.unlock(f, `Fill a saved login for ${new URL(origin).host}`);
    try {
      const latest = check();
      if (latest.f.w !== f.w || latest.entry.mac !== entry.mac || !this.sameKeys(latest.f, f.keys)) throw changed();
      return passwordStep ? this.openSecret(priv, entry.secret) : null;
    } finally {
      W.fill(0);
      priv.fill(0);
      lockKey.fill(0);
    }
  }

  /** `alsoOpen`: the sign-ins chats may use without asking that its card named (`quietWaiting`), opened with it. */
  async reveal(id: string, reason: string, alsoOpen: QuietWaiting[] = []): Promise<string> {
    const f = this.vault();
    const login = f?.logins[id];
    if (!f || !login) throw new VaultUnavailable("That saved password is gone.");
    const { W, priv } = await this.unlock(f, reason);
    const password = this.openSecret(priv, login.secret);
    this.openMarked(f, W, priv, alsoOpen);
    return password;
  }

  // ------------------------------------------------------------ sign-ins chats may use without asking

  private quietKey = (W: Buffer) => Buffer.from(hkdfSync("sha256", W, Buffer.alloc(0), "conversations chats sign in without asking", 32));

  private quietMark(key: Buffer, f: Local, id: string, m: Meta, nonce = randomBytes(16).toString("base64")): string {
    const hash = secretHash(f.logins[id].secret);
    const mac = createHmac("sha256", key).update(JSON.stringify([f.pcId, f.keys.id, id, m.origin, m.username, hash, nonce])).digest("base64");
    return `${nonce}|${hash}|${mac}`;
  }

  /** Its mark, if it's really one: made with W, for this sign-in with this password, and not turned off since. */
  private marked(key: Buffer, f: Local, id: string, m: Meta): string | null {
    const mark = f.quiet?.[id];
    return quietSite(m.origin) && markFits(mark, f.logins[id].secret) && eq(mark, this.quietMark(key, f, id, m, mark.split("|")[0])) ? mark : null;
  }

  /** Just unlocked (you confirmed): of the ones named, those whose mark is real, for that very site and username, stay open in memory. */
  private openMarked(was: Local, W: Buffer, priv: Buffer, named: QuietWaiting[]) {
    // Read again: one may have been turned off while Windows Hello asked.
    const f = this.vault();
    if (!f?.quiet || f.lock === "os" || f.w !== was.w || !this.sameKeys(f, was.keys)) return;
    const L = this.listKey(f);
    const key = this.quietKey(W);
    for (const id of Object.keys(f.quiet)) {
      const login = f.logins[id];
      const m = login && this.meta(L, login);
      const mark = m && this.marked(key, f, id, m);
      if (!mark || !named.some((n) => n.mark === mark && n.origin === m.origin && n.username === m.username)) continue;
      try {
        const password = sealAes(memoryKey, Buffer.from(this.openSecret(priv, login.secret), "utf8"));
        this.opened(sealAes(memoryKey, key)).set(id, { mark, origin: m.origin, username: m.username, password });
      } catch {}
    }
  }

  private opened(key: string): Map<string, OpenLogin> {
    const file = this.file();
    const now = openLogins.get(file);
    if (now) return now.logins;
    const logins = new Map<string, OpenLogin>();
    openLogins.set(file, { key, logins });
    // Another window took one away: it's gone here for good, whatever the file says later.
    fs.watchFile(file, { interval: 1000, persistent: false }, () => {
      try {
        this.dropGone();
      } catch {} // (Being written: the next look.)
    });
    return logins;
  }

  private closeOpen() {
    if (openLogins.delete(this.file())) fs.unwatchFile(this.file());
  }

  private dropGone() {
    const open = openLogins.get(this.file());
    if (!open) return;
    const f = this.vault();
    for (const [id, o] of open.logins)
      if (f?.quiet?.[id] !== o.mark || !markFits(o.mark, f.logins[id]?.secret ?? "")) {
        revoked.add(o.mark);
        open.logins.delete(id);
      }
  }

  /** You changed the password of one: it stays on when it's open here (true: it isn't, so chats ask again). */
  private renew(f: Local, id: string, m: Meta, password: string): boolean {
    const open = openLogins.get(this.file());
    const was = open?.logins.get(id);
    const mark = f.quiet?.[id];
    if (!mark) return false;
    this.forgetQuiet(f, id);
    if (!open || !was || was.mark !== mark || was.origin !== m.origin || was.username !== m.username) return true;
    const next = this.quietMark(openAes(memoryKey, open.key), f, id, m);
    f.quiet = { ...f.quiet, [id]: next };
    open.logins.set(id, { ...was, mark: next, password: sealAes(memoryKey, Buffer.from(password, "utf8")) });
    return false;
  }

  /** True: it was on. */
  private forgetQuiet(f: Local, id: string): boolean {
    const open = openLogins.get(this.file())?.logins;
    for (const mark of [f.quiet?.[id], open?.get(id)?.mark]) if (typeof mark === "string") revoked.add(mark);
    open?.delete(id);
    const was = !!f.quiet && id in f.quiet;
    if (was) delete f.quiet![id];
    return was;
  }

  /**
   * Sign-ins the file says chats may use without asking, that wait for Windows Hello (the app
   * started again): the card before it names them all, as nothing but you can tell an old file by it.
   */
  quietWaiting(): QuietWaiting[] {
    // (One read of the file: the names and the marks belong together.)
    const f = this.vault();
    if (!f?.quiet || f.lock === "os") return [];
    const L = this.listKey(f);
    const open = openLogins.get(this.file())?.logins;
    const waiting: QuietWaiting[] = [];
    for (const [id, mark] of Object.entries(f.quiet)) {
      const login = f.logins[id];
      const m = login && this.meta(L, login);
      if (m && quietSite(m.origin) && markFits(mark, login.secret) && open?.get(id)?.mark !== mark) waiting.push({ origin: m.origin, username: m.username, mark });
    }
    return waiting;
  }

  /**
   * The password of a sign-in you let chats use without asking, only for the site you said it for.
   * Null: ask as always (it isn't on, its mark isn't real, something about it changed, or Windows
   * Hello hasn't been passed since the app started).
   */
  async openQuietly(id: string, origin: string): Promise<string | null> {
    this.dropGone();
    const f = this.vault();
    const login = f?.logins[id];
    if (!f || !login || !f.quiet?.[id] || !quietSite(origin)) return null;
    const m = this.meta(this.listKey(f), login);
    if (!m || m.origin !== origin) return null;
    if (f.lock === "os") {
      const { W, priv } = await this.unlock(f, "");
      return this.marked(this.quietKey(W), f, id, m) ? this.openSecret(priv, login.secret) : null;
    }
    const open = openLogins.get(this.file())?.logins.get(id);
    if (!open || open.mark !== f.quiet[id] || !markFits(open.mark, login.secret) || open.origin !== origin || open.username !== m.username) return null;
    return openAes(memoryKey, open.password).toString("utf8");
  }

  /** Lets chats on this PC sign in with it without asking (Windows Hello asks once, now), or stops that at once. */
  async setQuiet(id: string, on: boolean, reason: string): Promise<void> {
    const f = this.vault();
    const login = f?.logins[id];
    const m = login && this.meta(this.listKey(f!), login);
    if (!f || !login || !m) throw new Error("That password isn't saved any more.");
    if (!on) {
      this.forgetQuiet(f, id);
      // (No copy from when it was on is kept.)
      this.write(f, { backup: false });
      return;
    }
    if (!quietSite(m.origin)) throw new Error("Chats can't sign in to this site without asking.");
    const { W, priv } = await this.unlock(f, reason);
    // Read again after Windows Hello: only what you were asked about is turned on.
    const cur = this.vault();
    const now = cur?.logins[id] && this.meta(this.listKey(cur), cur.logins[id]);
    if (!cur || !now || cur.w !== f.w || !this.sameKeys(cur, f.keys) || now.origin !== m.origin || now.username !== m.username || cur.logins[id].secret !== login.secret) throw new Error("The saved passwords changed meanwhile. Try again.");
    const mark = this.quietMark(this.quietKey(W), cur, id, now);
    cur.quiet = { ...cur.quiet, [id]: mark };
    this.write(cur);
    this.openMarked(cur, W, priv, [{ mark, origin: now.origin, username: now.username }]);
  }

  async setLock(lock: "hello" | "os"): Promise<void> {
    const f = this.vault();
    if (!f || f.lock === lock) return;
    const { W } = await this.unlock(f, "Change how saved passwords are locked");
    const next = await this.newLock(lock === "hello", "Lock saved passwords with Windows Hello");
    if (lock === "hello" && next.lock !== "hello") throw new VaultLocked("Windows Hello isn't set up on this PC.");
    const fresh = this.vault();
    if (!fresh || fresh.w !== f.w || fresh.lock !== f.lock) throw new Error("The saved passwords changed meanwhile. Try again.");
    fresh.lock = next.lock;
    fresh.lockData = next.lockData;
    fresh.w = sealAes(next.key, W);
    // Now locked by Windows Hello: a mark made while anything running as you could open them isn't worth
    // your word, so chats ask again until you say so.
    if (next.lock === "hello") for (const other of Object.keys(fresh.quiet ?? {})) this.forgetQuiet(fresh, other);
    this.closeOpen();
    // No copy under the old lock is kept.
    this.write(fresh, { backup: false });
  }

  /**
   * When it was last used: signed again but kept at the same `updated`, so a fill never outranks a
   * removal made elsewhere (two PCs' copies at the same moment settle on the larger signature).
   */
  markUsed(id: string) {
    const f = this.vault();
    const login = f?.logins[id];
    if (!f || !login) return;
    const L = this.listKey(f);
    const m = this.meta(L, login);
    if (!m) return;
    m.used = new Date().toISOString();
    login.meta = sealAes(L, Buffer.from(JSON.stringify(m)));
    login.mac = this.sign(L, "login", login.id, login.meta, login.secret, login.updated);
    this.write(f);
  }

  remove(id: string): boolean {
    const f = this.vault();
    if (!f || !f.logins[id]) return false;
    const L = this.listKey(f);
    delete f.logins[id];
    const forgot = this.forgetQuiet(f, id);
    const at = new Date().toISOString();
    f.removed[id] = { id, at, mac: this.sign(L, "removed", id, at) };
    this.write(f, { backup: !forgot });
    return true;
  }

  // ------------------------------------------------------------ API keys (Settings > Passwords & keys)

  private secretMeta(L: Buffer, s: SharedSecret): SecretMeta | null {
    try {
      return JSON.parse(openAes(L, s.meta).toString("utf8")) as SecretMeta;
    } catch {
      return null;
    }
  }

  private sealSecret(f: Local, L: Buffer, id: string, meta: SecretMeta, value: string): SharedSecret {
    const sealedMeta = sealAes(L, Buffer.from(JSON.stringify(meta)));
    let sealed: string;
    if (meta.chats || meta.use) sealed = "L:" + sealAes(L, Buffer.from(value, "utf8"));
    else {
      const messageKey = randomBytes(32);
      const wrapped = publicEncrypt({ key: Buffer.from(f.keys.pub, "base64"), format: "der", type: "spki", padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, messageKey);
      sealed = "P:" + Buffer.concat([wrapped, Buffer.from(sealAes(messageKey, Buffer.from(value, "utf8")), "base64")]).toString("base64");
    }
    const updated = new Date().toISOString();
    return { id, meta: sealedMeta, value: sealed, updated, mac: this.sign(L, "secret", id, sealedMeta, sealed, updated) };
  }

  /** A key's value: with L for one chats get; with the private key (after Hello) for one only you use. */
  private openValue(L: Buffer, priv: Buffer | null, value: string): string {
    if (value.startsWith("L:")) return openAes(L, value.slice(2)).toString("utf8");
    if (value.startsWith("P:") && priv) return this.openSecret(priv, value.slice(2));
    throw new VaultLocked("This key opens only after Windows Hello.");
  }

  secretList(): SecretInfo[] {
    const f = this.vault();
    if (!f) return [];
    const L = this.listKey(f);
    const out: SecretInfo[] = [];
    for (const s of Object.values(f.secrets ?? {})) {
      const m = this.secretMeta(L, s);
      if (m && m.use !== "app") out.push({ id: s.id, name: m.name, chats: m.chats, hint: m.hint, created: m.created, ...(m.use ? { use: m.use } : {}) });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Saves a key (one with the same name is replaced). The first ever sets up the lock (Windows Hello may ask once). */
  async saveSecret(name: string, value: string, chats: boolean, preferHello: boolean, use?: SecretMeta["use"]): Promise<SecretInfo> {
    if (!SECRET_NAME.test(name)) throw new Error("A name is letters, digits and _, not starting with a digit (like OPENAI_API_KEY).");
    if (!value || value.length > 16_000) throw new Error(value ? "That key is too long." : "There's no key to save.");
    if (value.includes("\0")) throw new Error("That key has a character a program can't be given.");
    let f = this.vault();
    if (!f) {
      const waiting = this.read();
      const made = await this.create(preferHello);
      if (waiting) {
        made.pcId = waiting.pcId;
        made.asking = waiting.asking ?? null;
      }
      f = this.vault() ?? made;
    }
    const L = this.listKey(f);
    f.secrets ??= {};
    let id = "";
    let created = new Date().toISOString();
    for (const s of Object.values(f.secrets)) {
      const m = this.secretMeta(L, s);
      // One name, one key (Windows doesn't tell OPENAI_KEY from openai_key).
      if (m && m.name.toLowerCase() === name.toLowerCase()) {
        if (id) {
          // Removed for good, on the other PCs too (a sync would bring it back otherwise).
          delete f.secrets[s.id];
          const at = new Date().toISOString();
          f.removed[s.id] = { id: s.id, at, mac: this.sign(L, "removed", s.id, at) };
          continue;
        }
        id = s.id;
        created = m.created;
      }
    }
    if (!id) {
      if (Object.keys(f.secrets).length >= 500) throw new Error("There are too many keys.");
      id = newId();
    }
    const meta: SecretMeta = { name, chats, hint: secretHint(value), created, ...(use ? { use } : {}) };
    f.secrets[id] = this.sealSecret(f, L, id, meta, value);
    delete f.removed[id];
    this.write(f);
    return { id, name, chats, hint: meta.hint, created, ...(use === "calls" ? { use } : {}) };
  }

  /** Who may use a key: chats, or only you. Making one only you use chats' needs Windows Hello (it opens it). */
  async setSecretChats(id: string, chats: boolean): Promise<void> {
    const f = this.vault();
    const s = f?.secrets?.[id];
    if (!f || !s) throw new VaultUnavailable("That key is gone.");
    const L = this.listKey(f);
    const m = this.secretMeta(L, s);
    if (!m || m.chats === chats) return;
    if (m.use) throw new Error(`${m.name} is only for Percy's calls. Save it again under another name for chats.`);
    const priv = s.value.startsWith("P:") ? (await this.unlock(f, `Give ${m.name} to chats in this workspace`)).priv : null;
    const value = this.openValue(L, priv, s.value);
    const now = this.vault();
    if (!now?.secrets?.[id] || now.secrets[id].mac !== s.mac) throw new Error("The key changed meanwhile. Try again.");
    now.secrets[id] = this.sealSecret(now, L, id, { ...m, chats }, value);
    this.write(now);
  }

  removeSecret(id: string): boolean {
    const f = this.vault();
    if (!f?.secrets?.[id]) return false;
    const L = this.listKey(f);
    delete f.secrets[id];
    const at = new Date().toISOString();
    f.removed[id] = { id, at, mac: this.sign(L, "removed", id, at) };
    this.write(f);
    return true;
  }

  /** A key's value, to copy (Settings > Passwords & keys): Windows Hello asks first when `confirm` (always for one only you use). */
  async revealSecret(id: string, confirm: boolean): Promise<string> {
    const f = this.vault();
    const s = f?.secrets?.[id];
    if (!f || !s) throw new VaultUnavailable("That key is gone.");
    const L = this.listKey(f);
    const m = this.secretMeta(L, s);
    if (s.value.startsWith("P:")) return this.openValue(L, (await this.unlock(f, `Copy ${m?.name ?? "a key"}`)).priv, s.value);
    if (confirm || !m?.chats) {
      if (f.lock === "hello") await this.unlock(f, `Copy ${m?.name ?? "a key"}`);
      else {
        const sig = await this.hello(randomBytes(32), `Copy ${m?.name ?? "a key"}`);
        if (sig === "refused") throw new VaultLocked("The user didn't confirm with Windows Hello.");
        if (sig === "unavailable") throw new VaultLocked("Copying a key needs Windows Hello set up on this PC (or turn Ask for Windows Hello to copy off).");
      }
    }
    return this.openValue(L, null, s.value);
  }

  /** The key the app uses for this itself (no prompt: a call is made from your phone, with nobody at the PC). */
  usedFor(use: NonNullable<SecretMeta["use"]>): string | null {
    const f = this.vault();
    if (!f?.secrets) return null;
    const L = this.listKey(f);
    const s = Object.values(f.secrets).filter((x) => x.value.startsWith("L:") && this.secretMeta(L, x)?.use === use).sort((a, b) => (a.updated < b.updated ? 1 : -1))[0];
    return s ? this.openValue(L, null, s.value) : null;
  }

  /** The sign-in of an app you connected (connections/), as this workspace's PCs last had it. */
  appSecret(name: string): { value: string; at: number } | null {
    const f = this.vault();
    if (!f?.secrets) return null;
    const L = this.listKey(f);
    const s = Object.values(f.secrets)
      .filter((x) => x.value.startsWith("L:") && ((m) => m?.use === "app" && m.name === name)(this.secretMeta(L, x)))
      .sort((a, b) => (a.updated < b.updated ? 1 : -1))[0];
    try {
      return s ? { value: this.openValue(L, null, s.value), at: Date.parse(s.updated) } : null;
    } catch {
      return null;
    }
  }
  /** Only where the lock is there already (saved passwords or keys): it is never set up for this. Whether anything changed. */
  setAppSecret(name: string, value: string | null): boolean {
    const f = this.vault();
    if (!f || (value !== null && value.length > 28_000)) return false;
    const L = this.listKey(f);
    f.secrets ??= {};
    const had = Object.values(f.secrets).filter((x) => ((m) => m?.use === "app" && m.name === name)(this.secretMeta(L, x)));
    if (!had.length && value === null) return false;
    if (!had.length && Object.keys(f.secrets).length >= 500) return false;
    const id = value === null ? null : (had[0]?.id ?? newId());
    for (const s of had) {
      if (s.id === id) continue;
      delete f.secrets[s.id];
      const at = new Date().toISOString();
      f.removed[s.id] = { id: s.id, at, mac: this.sign(L, "removed", s.id, at) };
    }
    if (id) {
      f.secrets[id] = this.sealSecret(f, L, id, { name, chats: false, hint: "", created: new Date().toISOString(), use: "app" }, value!);
      delete f.removed[id];
    }
    this.write(f);
    return true;
  }

  /** The keys chats get, by name (no prompt: the operating system's key opens them). */
  chatSecrets(): Record<string, string> {
    const f = this.vault();
    if (!f?.secrets) return {};
    const L = this.listKey(f);
    // Two PCs saving one name apart: the newer wins, whatever its case (and if it's Only you, chats get neither).
    const newest = new Map<string, { s: SharedSecret; m: SecretMeta }>();
    for (const s of Object.values(f.secrets)) {
      const m = this.secretMeta(L, s);
      if (!m) continue;
      const had = newest.get(m.name.toLowerCase());
      if (!had || had.s.updated < s.updated) newest.set(m.name.toLowerCase(), { s, m });
    }
    const out: Record<string, string> = {};
    for (const { s, m } of newest.values()) {
      if (!m.chats || !s.value.startsWith("L:")) continue;
      try {
        const value = this.openValue(L, null, s.value);
        if (!value.includes("\0")) out[m.name] = value;
      } catch {}
    }
    return out;
  }

  private neverId(L: Buffer, origin: string) {
    return createHmac("sha256", L).update(origin).digest("hex").slice(0, 32);
  }
  /** Signed with its file's name, so a copy under another name is never taken. */
  private neverEntry(L: Buffer, origin: string, on: boolean): NeverEntry {
    const meta = sealAes(L, Buffer.from(origin));
    const updated = new Date().toISOString();
    return { meta, on, updated, mac: this.sign(L, "never", this.neverId(L, origin), meta, String(on), updated) };
  }

  setNever(origin: string, on: boolean) {
    const f = this.vault();
    if (!f) return;
    const L = this.listKey(f);
    f.never[this.neverId(L, origin)] = this.neverEntry(L, origin, on);
    this.write(f);
  }

  reset() {
    this.closeOpen();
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

  /** Whether the shared keys are exactly this PC's (all of them, not only their id). */
  private sameKeys(f: Local, shared: unknown): boolean {
    if (!isObj(shared)) return false;
    return shared.id === f.keys.id && shared.pub === f.keys.pub && shared.priv === f.keys.priv && shared.list === f.keys.list;
  }

  /**
   * Brings this PC and the shared folder together: what the other PCs saved or removed comes in
   * (only files signed by the workspace's PCs), what this PC has that the folder lost goes back up.
   */
  merge(files: Files, pcName: string): { changes: Change[]; status: SyncStatus } {
    const f = this.vault();
    const changes: Change[] = [];
    const recovery = isObj(files["recovery.json"]) && str(files["recovery.json"].set, 40) ? (files["recovery.json"].set as string) : null;
    const pcs = Object.entries(files)
      .filter(([p, v]) => p.startsWith("pcs/") && isObj(v))
      .map(([, v]) => nameOf((v as { name: unknown }).name));
    const added = Object.fromEntries(Object.entries(files).flatMap(([p, v]) => (p.startsWith("pcs/") && isObj(v) && str(v.added, 40) ? [[nameOf(v.name), v.added as string]] : [])));
    const shared = files["keys.json"];
    const count = (dir: string) => Object.keys(files).filter((p) => p.startsWith(dir)).length;
    const there = { passwords: count("logins/"), keys: count("secrets/") };
    const status = (s: Partial<SyncStatus>): SyncStatus => ({ joined: false, othersHave: false, pcs, added, requests: [], there, recovery, waiting: 0, ...s });
    if (!f) return { changes, status: status({ joined: !isObj(shared), othersHave: isObj(shared) }) };
    if (isObj(shared) && !this.sameKeys(f, shared)) {
      // Keys this PC once shared, replaced by others: someone changed them. Nothing is taken or sent.
      if (f.shared) return { changes, status: status({ joined: true, tampered: true }) };
      // This PC started on its own: it asks to be let in, and its passwords join the workspace's then.
      return { changes, status: status({ othersHave: true, waiting: Object.keys(f.logins).length }) };
    }
    const L = this.listKey(f);
    // Taken off on another PC (signed, so only by one that has the passwords): this copy goes.
    const drop = files[`dropped/${f.pcId}.json`];
    if (isObj(drop) && str(drop.at, 40) && this.signed(L, drop.mac, "dropped", f.pcId, drop.at)) {
      this.reset();
      return { changes, status: status({ othersHave: true, dropped: true }) };
    }
    if (!isObj(shared)) changes.push({ path: "keys.json", value: f.keys, onlyIfAbsent: true });
    else if (!f.shared) f.shared = true;
    // Removals first (signed, and newer than the sign-in they remove).
    for (const [p, v] of Object.entries(files)) {
      const m = /^removed\/(.+)\.json$/.exec(p);
      if (!m || !isObj(v) || !idOk(m[1]) || v.id !== m[1] || !str(v.at, 40) || !this.signed(L, v.mac, "removed", m[1], v.at as string)) continue;
      const mine = f.logins[m[1]] ?? f.secrets?.[m[1]];
      if (mine && mine.updated > (v.at as string)) continue;
      delete f.logins[m[1]];
      if (f.secrets) delete f.secrets[m[1]];
      if (!f.removed[m[1]]) f.removed[m[1]] = { id: m[1], at: v.at as string, mac: v.mac as string };
    }
    // API keys, as sign-ins are: signed, newer wins, a removal newer than a key removes it.
    f.secrets ??= {};
    for (const [p, v] of Object.entries(files)) {
      const m = /^secrets\/(.+)\.json$/.exec(p);
      if (!m || !isObj(v) || !idOk(v.id) || v.id !== m[1] || !str(v.meta, 4000) || !str(v.value, 40_000) || !str(v.updated, 40)) continue;
      if (!this.signed(L, v.mac, "secret", v.id, v.meta as string, v.value as string, v.updated as string)) continue;
      const removed = f.removed[v.id];
      if (removed && removed.at >= (v.updated as string)) {
        changes.push({ path: p, value: null });
        continue;
      }
      if (removed) delete f.removed[v.id];
      const mine = f.secrets[v.id];
      if (!mine || v.updated > mine.updated || (v.updated === mine.updated && (v.mac as string) > mine.mac))
        f.secrets[v.id] = { id: v.id, meta: v.meta as string, value: v.value as string, updated: v.updated as string, mac: v.mac as string };
    }
    for (const [id, s] of Object.entries(f.secrets)) {
      const up = files[`secrets/${id}.json`];
      if (!isObj(up) || up.mac !== s.mac) changes.push({ path: `secrets/${id}.json`, value: s });
    }
    for (const [p, v] of Object.entries(files)) {
      const m = /^logins\/(.+)\.json$/.exec(p);
      if (!m || !isObj(v) || !idOk(v.id) || v.id !== m[1] || !str(v.meta) || !str(v.secret) || !str(v.updated, 40)) continue;
      if (!this.signed(L, v.mac, "login", v.id, v.meta as string, v.secret as string, v.updated as string)) continue;
      const removed = f.removed[v.id];
      if (removed && removed.at >= (v.updated as string)) {
        changes.push({ path: p, value: null });
        continue;
      }
      if (removed) delete f.removed[v.id];
      const mine = f.logins[v.id];
      // Newer wins; the same moment on two PCs: the larger signature, the same on every PC.
      if (!mine || v.updated > mine.updated || (v.updated === mine.updated && (v.mac as string) > mine.mac))
        f.logins[v.id] = { id: v.id, meta: v.meta as string, secret: v.secret as string, updated: v.updated as string, mac: v.mac as string };
    }
    for (const [id, login] of Object.entries(f.logins)) {
      const up = files[`logins/${id}.json`];
      if (isObj(up) && up.mac === login.mac) continue;
      // Only the authenticated, sealed fields belong in the repository. Never
      // pass through extra fields from a damaged or edited local file.
      const { meta, secret, updated, mac } = login;
      if (!idOk(id) || login.id !== id || !str(meta) || !str(secret) || !str(updated, 40) || !this.signed(L, mac, "login", id, meta, secret, updated))
        throw new VaultUnavailable("A saved password couldn't be verified. Nothing was uploaded.");
      changes.push({ path: `logins/${id}.json`, value: { id, meta, secret, updated, mac } });
    }
    for (const [id, r] of Object.entries(f.removed)) {
      if (!isObj(files[`removed/${id}.json`])) changes.push({ path: `removed/${id}.json`, value: r });
      if (files[`logins/${id}.json`] && !f.logins[id]) changes.push({ path: `logins/${id}.json`, value: null });
      if (files[`secrets/${id}.json`] && !f.secrets?.[id]) changes.push({ path: `secrets/${id}.json`, value: null });
    }
    for (const [p, v] of Object.entries(files)) {
      const m = /^never\/(.+)\.json$/.exec(p);
      if (!m || !idOk(m[1]) || !isObj(v) || !str(v.meta, 2000) || typeof v.on !== "boolean" || !str(v.updated, 40)) continue;
      if (!this.signed(L, v.mac, "never", m[1], v.meta as string, String(v.on), v.updated as string)) continue;
      const mine = f.never[m[1]];
      if (!mine || (v.updated as string) > mine.updated) f.never[m[1]] = { meta: v.meta as string, on: v.on, updated: v.updated as string, mac: v.mac as string };
    }
    for (const [nid, n] of Object.entries(f.never)) {
      const up = files[`never/${nid}.json`];
      if (!isObj(up) || up.mac !== n.mac) changes.push({ path: `never/${nid}.json`, value: n });
    }
    if (!isObj(files[`pcs/${f.pcId}.json`])) changes.push({ path: `pcs/${f.pcId}.json`, value: { name: nameOf(pcName), added: new Date().toISOString() } });
    // Answers this PC started for requests now gone or old: forgotten.
    for (const [id, a] of Object.entries(f.answering ?? {})) {
      const req = files[`requests/${id}.json`];
      if (!fresh(a.created) || !isObj(req) || req.pub !== a.reqPub) delete f.answering![id];
    }
    // Said no to, and still there (that upload didn't make it): removed again.
    for (const [id, pub] of Object.entries(f.declined ?? {})) {
      const req = files[`requests/${id}.json`];
      if (isObj(req) && req.pub === pub) for (const d of ["requests", "answers", "reveals"]) if (files[`${d}/${id}.json`]) changes.push({ path: `${d}/${id}.json`, value: null });
      if (!isObj(req) || req.pub !== pub) delete f.declined![id];
    }
    this.write(f);
    let untimely = 0;
    const requests: SyncStatus["requests"] = [];
    for (const [p, v] of Object.entries(files)) {
      const m = /^requests\/(.+)\.json$/.exec(p);
      if (!m || !idOk(m[1]) || m[1] === f.pcId || !isObj(v) || !str(v.pub, 200) || !str(v.commit, 100)) continue;
      if ((f.declined ?? {})[m[1]] === v.pub) continue;
      if (!fresh(v.at)) {
        // (One from days ago was simply left there.)
        if (str(v.at, 40) && Math.abs(Date.now() - Date.parse(v.at)) < 24 * 60 * 60_000) untimely++;
        continue;
      }
      const answer = files[`answers/${m[1]}.json`];
      // An answer to an older request from the same PC (it asked again) counts as none.
      const current = isObj(answer) && answer.for === v.pub;
      const mine = (f.answering ?? {})[m[1]];
      const answered = !!mine && current && answer.by === f.pcId && answer.pub === mine.pub;
      requests.push({ pcId: m[1], name: nameOf(v.name), ...(str(v.person, 200) && v.person.trim() ? { person: nameOf(v.person) } : {}), code: answered ? this.answerCode(m[1], files, mine) : null, answered, answeredElsewhere: current && answer.by !== f.pcId });
    }
    return { changes, status: status({ joined: true, pcs: pcs.includes(nameOf(pcName)) ? pcs : [...pcs, nameOf(pcName)], requests, ...(untimely ? { untimely } : {}) }) };
  }

  /** Takes a PC off by its name: it drops its copy when it next looks. It is let in like a new one after that. */
  drop(name: string, files: Files): Change[] {
    const f = this.vault();
    if (!f || !this.sameKeys(f, files["keys.json"])) return [];
    const L = this.listKey(f);
    const at = new Date().toISOString();
    return Object.entries(files).flatMap(([p, v]) => {
      const id = /^pcs\/(.+)\.json$/.exec(p)?.[1];
      if (!idOk(id) || id === f.pcId || !isObj(v) || nameOf(v.name) !== nameOf(name)) return [];
      return [{ path: `dropped/${id}.json`, value: { at, mac: this.sign(L, "dropped", id, at) } }, { path: p, value: null }];
    });
  }

  // ---- a PC asking to be let in (the new PC)

  /**
   * This PC's request: its own key and a commitment to its number (made again once it's old, and
   * then whatever was said about the old one is cleared, so the other PC answers the new one).
   */
  joinRequest(pcName: string, person: string | null = null): { changes: Change[]; state: JoinState } {
    if (!this.protector.available()) throw new VaultUnavailable("This PC can't keep passwords encrypted for you right now.");
    const holder = this.read() ?? this.blank();
    let a = holder.asking;
    const changes: Change[] = [];
    // A request this window can't open (another window made it with its own lock) is made again.
    let readable = true;
    if (a)
      try {
        this.protector.decrypt(Buffer.from(a.priv, "base64"));
        this.protector.decrypt(Buffer.from(a.nonce, "base64"));
      } catch {
        readable = false;
      }
    if (!a || !readable || a.declined || !fresh(a.created, JOIN_VALID_MS - 60_000)) {
      const { publicKey, privateKey } = generateKeyPairSync("x25519");
      const pub = publicKey.export({ type: "spki", format: "der" }).toString("base64");
      const nonce = randomBytes(16).toString("base64");
      a = {
        priv: this.protector.encrypt(privateKey.export({ type: "pkcs8", format: "der" }).toString("base64")).toString("base64"),
        pub,
        nonce: this.protector.encrypt(nonce).toString("base64"),
        created: new Date().toISOString(),
        answer: null,
        confirmed: false,
        name: nameOf(pcName),
        person: person ? nameOf(person) : null,
        ...(holder.asking?.pub ? { before: holder.asking.pub } : {}),
      };
      holder.asking = a;
      this.write(holder);
      changes.push(...this.requestFiles(holder.pcId, a));
    }
    return { changes, state: this.joinState(holder) };
  }

  /** The request as it goes up, and whatever was said about an older one cleared. */
  private requestFiles(pcId: string, a: Asking): Change[] {
    const nonce = this.protector.decrypt(Buffer.from(a.nonce, "base64"));
    return [
      { path: `requests/${pcId}.json`, value: { name: a.name ?? nameOf(null), ...(a.person ? { person: a.person } : {}), pub: a.pub, commit: commitment(a.pub, nonce), at: a.created } },
      ...["answers", "reveals", "grants"].map((d) => ({ path: `${d}/${pcId}.json`, value: null })),
    ];
  }

  /** This PC no longer asks (the words were different, or you changed your mind): nothing given to it is taken. */
  withdraw(): Change[] {
    const f = this.read();
    if (!f?.asking) return [];
    f.asking = null;
    this.write(f);
    return ["requests", "answers", "reveals", "grants"].map((d) => ({ path: `${d}/${f.pcId}.json`, value: null }));
  }

  private joinState(f: Local): JoinState {
    const a = f.asking;
    const expires = a ? Date.parse(a.created) + JOIN_VALID_MS - 60_000 : 0;
    if (a?.declined) return { code: null, answeredBy: null, confirmed: false, expires, declined: true };
    if (!a?.answer) return { code: null, answeredBy: null, confirmed: false, expires };
    const nonce = this.protector.decrypt(Buffer.from(a.nonce, "base64"));
    return { code: pairingCode(a.pub, a.answer.pub, nonce, a.answer.nonce), answeredBy: a.answer.by, confirmed: !!a.confirmed, expires };
  }

  /**
   * The new PC's side of a sync: an answer to its request taken (then its own number revealed),
   * and, once you've said the codes match, the grant taken. Returns what to upload, where it stands,
   * and whether it was let in.
   */
  async joinStep(files: Files, preferHello: boolean): Promise<{ changes: Change[]; state: JoinState | null; joined: boolean }> {
    const f = this.read();
    const a = f?.asking;
    if (!f || !a) return { changes: [], state: null, joined: false };
    const changes: Change[] = [];
    const req = files[`requests/${f.pcId}.json`];
    if (isObj(req) && req.pub === a.pub) {
      if (!a.sent) {
        a.sent = true;
        this.write(f);
      }
    } else if ((!isObj(req) || (!!a.before && req.pub === a.before)) && !files[`grants/${f.pcId}.json`] && !a.declined && fresh(a.created)) {
      // (Another key's request in its place is someone else's doing: neither fought over nor taken.)
      // Seen there before and gone now: somebody said no. Never seen there: it didn't reach GitHub, so it goes up again.
      if (a.sent) {
        a.declined = true;
        this.write(f);
      } else if (a.name) return { changes: this.requestFiles(f.pcId, a), state: this.joinState(f), joined: false };
    }
    if (a.declined) return { changes, state: this.joinState(f), joined: false };
    const answer = files[`answers/${f.pcId}.json`];
    if (!a.answer && isObj(answer) && str(answer.pub, 200) && str(answer.nonce, 100) && fresh(answer.at) && str(answer.for, 200) && answer.for === a.pub) {
      // The other PC's number is in: this PC's own goes up now (it was committed to before).
      a.answer = { by: nameOf(answer.name), pub: answer.pub as string, nonce: answer.nonce as string };
      this.write(f);
    }
    // This PC's number goes up (again, if the last upload didn't make it).
    const nonce = this.protector.decrypt(Buffer.from(a.nonce, "base64"));
    const rev = files[`reveals/${f.pcId}.json`];
    if (a.answer && fresh(a.created) && !files[`grants/${f.pcId}.json`] && (!isObj(rev) || rev.nonce !== nonce || rev.for !== a.pub))
      changes.push({ path: `reveals/${f.pcId}.json`, value: { nonce, for: a.pub, at: new Date().toISOString() } });
    const grant = files[`grants/${f.pcId}.json`];
    if (a.answer && a.confirmed && isObj(grant) && str(grant.box)) {
      const got = this.openGrant(f, a, grant.box as string);
      if (got) {
        const done = await this.adopt(f, got.W, got.L, files, preferHello);
        return { changes: [...changes, ...done], state: null, joined: true };
      }
    }
    return { changes, state: this.joinState(f), joined: false };
  }

  /** You've checked: the other PC shows the same code. */
  confirmJoin(code: string): JoinState {
    const f = this.read();
    if (!f?.asking?.answer) throw new Error("There's no code to confirm yet.");
    const state = this.joinState(f);
    if (state.code !== code) throw new Error("The code changed. Check it again on both PCs.");
    f.asking.confirmed = true;
    this.write(f);
    return { ...state, confirmed: true };
  }

  private openGrant(f: Local, a: Asking, box: string): { W: Buffer; L: Buffer } | null {
    try {
      const myPriv = createPrivateKey({ key: Buffer.from(this.protector.decrypt(Buffer.from(a.priv, "base64")), "base64"), format: "der", type: "pkcs8" });
      const theirs = createPublicKey({ key: Buffer.from(a.answer!.pub, "base64"), format: "der", type: "spki" });
      const nonce = this.protector.decrypt(Buffer.from(a.nonce, "base64"));
      const k = grantKey(diffieHellman({ privateKey: myPriv, publicKey: theirs }), a.pub, a.answer!.pub, nonce, a.answer!.nonce);
      const got = JSON.parse(openAes(k, box).toString("utf8")) as { w?: string; l?: string };
      if (!got.w || !got.l) return null;
      return { W: Buffer.from(got.w, "base64"), L: Buffer.from(got.l, "base64") };
    } catch {
      return null;
    }
  }

  private blank(): Local {
    return { v: 4, pcId: newId(), listKey: "", lock: "os", lockData: "", w: "", keys: { v: 1, id: "", pub: "", priv: "", list: "", created: "" }, logins: {}, removed: {}, never: {} };
  }

  // ---- a PC that has the passwords, answering one that asks

  /** Answers a PC that asks: this PC's own key and number for it (the code shows once it reveals its number). */
  answer(pcId: string, files: Files, byName: string): Change[] {
    const f = this.vault();
    const req = files[`requests/${pcId}.json`];
    if (!f || !this.sameKeys(f, files["keys.json"]) || !idOk(pcId) || !isObj(req) || !str(req.pub, 200) || !str(req.commit, 100) || !fresh(req.at)) return [];
    // Already answered (for this request): by this PC, or another of yours.
    const existing = files[`answers/${pcId}.json`];
    if (isObj(existing) && existing.for === req.pub) return [];
    const answerFile = (a: Answering): Change[] => [{ path: `answers/${pcId}.json`, value: { by: f.pcId, name: nameOf(byName), pub: a.pub, nonce: a.nonce, for: a.reqPub, at: new Date().toISOString() } }];
    // This PC's answer to this very request didn't reach GitHub: the same one again, not another chance at the code.
    const before = (f.answering ?? {})[pcId];
    if (before && fresh(before.created) && before.reqPub === req.pub && before.reqCommit === req.commit) return answerFile(before);
    // Each answer is one chance at the code for whoever made the request: a few an hour in all
    // (whatever the asking PC calls itself), then no more for a while.
    const seen = f.answered;
    const recent = seen && fresh(seen.since, 60 * 60_000) ? seen : { count: 0, since: new Date().toISOString() };
    if (recent.count >= MAX_ANSWERS) throw new Error("This PC has answered three requests this hour, so it waits before answering more. If you didn't ask from another PC, send these away with Not me.");
    f.answered = { count: recent.count + 1, since: recent.since };
    const { publicKey, privateKey } = generateKeyPairSync("x25519");
    const pub = publicKey.export({ type: "spki", format: "der" }).toString("base64");
    const nonce = randomBytes(16).toString("base64");
    const priv = this.protector.encrypt(privateKey.export({ type: "pkcs8", format: "der" }).toString("base64")).toString("base64");
    const mine: Answering = { priv, pub, nonce, created: new Date().toISOString(), reqPub: req.pub as string, reqCommit: req.commit as string, reqName: nameOf(req.name) };
    f.answering = { ...(f.answering ?? {}), [pcId]: mine };
    this.write(f);
    return answerFile(mine);
  }

  /**
   * The code this PC shows for a request it answered: once the asking PC's number is in and
   * matches what it committed to when this PC answered. Only the request kept then counts, never
   * the repository's copy now (someone could change it after seeing this PC's number).
   */
  private answerCode(pcId: string, files: Files, mine: Answering): string | null {
    const rev = files[`reveals/${pcId}.json`];
    if (!isObj(rev) || !str(rev.nonce, 100) || rev.for !== mine.reqPub) return null;
    if (!eq(commitment(mine.reqPub, rev.nonce as string), mine.reqCommit)) return null;
    return pairingCode(mine.reqPub, mine.pub, rev.nonce as string, mine.nonce);
  }

  /** Lets a PC in that shows the same code (B14): Windows Hello asks first; W and L go sealed to what both PCs said. */
  async approve(pcId: string, code: string, files: Files): Promise<Change[]> {
    const f = this.vault();
    if (!f || !this.sameKeys(f, files["keys.json"])) throw new VaultUnavailable("This PC doesn't have this workspace's passwords to share.");
    const mine = (f.answering ?? {})[pcId];
    if (!mine || !fresh(mine.created)) throw new Error("That request has expired. Ask the other PC to show its code again.");
    const shown = this.answerCode(pcId, files, mine);
    if (!shown || shown !== code) throw new Error("The code changed. Check it again on both PCs.");
    const revNonce = (files[`reveals/${pcId}.json`] as { nonce: string }).nonce;
    const { W } = await this.unlock(f, `Let a PC named ${mine.reqName} have this workspace's passwords`);
    // Read again after Windows Hello: anything saved meanwhile is kept.
    const now = this.vault();
    if (!now || now.keys.id !== f.keys.id || now.answering?.[pcId]?.pub !== mine.pub) throw new Error("The saved passwords changed meanwhile. Try again.");
    const L = this.listKey(now);
    const myPriv = createPrivateKey({ key: Buffer.from(this.protector.decrypt(Buffer.from(mine.priv, "base64")), "base64"), format: "der", type: "pkcs8" });
    const theirs = createPublicKey({ key: Buffer.from(mine.reqPub, "base64"), format: "der", type: "spki" });
    const k = grantKey(diffieHellman({ privateKey: myPriv, publicKey: theirs }), mine.reqPub, mine.pub, revNonce, mine.nonce);
    const box = sealAes(k, Buffer.from(JSON.stringify({ w: W.toString("base64"), l: L.toString("base64") })));
    // (What this PC answered is kept until the request is gone from the repository (merge): an approval that
    // doesn't reach GitHub can be given again.)
    return [
      { path: `grants/${pcId}.json`, value: { box, at: new Date().toISOString() } },
      { path: `requests/${pcId}.json`, value: null },
      { path: `answers/${pcId}.json`, value: null },
      { path: `reveals/${pcId}.json`, value: null },
    ];
  }

  /** No to a PC that asks. `reqPub`: which request it was, so it stays a no if this upload doesn't make it. */
  decline(pcId: string, reqPub: string | null = null): Change[] {
    if (!idOk(pcId)) return [];
    const f = this.vault();
    const pub = reqPub ?? f?.answering?.[pcId]?.reqPub ?? null;
    if (f && (f.answering?.[pcId] || pub)) {
      delete f.answering?.[pcId];
      if (pub) f.declined = { ...(f.declined ?? {}), [pcId]: pub };
      this.write(f);
    }
    return ["requests", "answers", "reveals"].map((d) => ({ path: `${d}/${pcId}.json`, value: null }));
  }

  /**
   * Takes the workspace's keys (from a grant, or the recovery phrase): checked against the shared
   * ones (the public key must be the private key's own), then W locked here. Passwords this PC
   * saved on its own are opened and sealed again to the workspace's.
   */
  private async adopt(f: Local, W: Buffer, L: Buffer, files: Files, preferHello: boolean): Promise<Change[]> {
    const shared = files["keys.json"];
    if (!isObj(shared) || !str(shared.id, 80) || !str(shared.pub) || !str(shared.priv) || !str(shared.list) || !str(shared.created, 40)) throw new VaultUnavailable("The workspace's passwords aren't in its repository yet.");
    try {
      const priv = openAes(W, shared.priv as string);
      if (!openAes(W, shared.list as string).equals(L)) throw new Error("list key");
      const derived = createPublicKey(createPrivateKey({ key: priv, format: "der", type: "pkcs8" })).export({ type: "spki", format: "der" }).toString("base64");
      if (derived !== shared.pub) throw new Error("public key");
    } catch {
      throw new VaultUnavailable("Those keys don't open this workspace's passwords.");
    }
    const keys: SharedKeys = { v: 1, id: shared.id as string, pub: shared.pub as string, priv: shared.priv as string, list: shared.list as string, created: shared.created as string };
    const own: { meta: Meta; password: string; id: string }[] = [];
    let lockKey: Buffer;
    let lockFields: Pick<Local, "lock" | "lockData"> = { lock: f.lock, lockData: f.lockData };
    let opened: Awaited<ReturnType<Vault["unlock"]>> | null = null;
    if (f.w) {
      opened = await this.unlock(f, "Add this PC to the workspace's saved passwords");
      lockKey = opened.lockKey;
    } else {
      const made = await this.newLock(preferHello, "Lock this workspace's saved passwords on this PC");
      lockKey = made.key;
      lockFields = { lock: made.lock, lockData: made.lockData };
    }
    // Read again after Windows Hello: a password saved meanwhile comes along too.
    const cur = this.read() ?? f;
    if ((cur.w || "") !== (f.w || "") || cur.pcId !== f.pcId) throw new Error("The saved passwords changed meanwhile. Try again.");
    const ownKeys: { meta: SecretMeta; value: string; id: string }[] = [];
    if (opened && cur.keys.id !== keys.id) {
      const oldL = this.listKey(cur);
      for (const l of Object.values(cur.logins)) {
        const m = this.meta(oldL, l);
        if (m) own.push({ meta: m, password: this.openSecret(opened.priv, l.secret), id: l.id });
      }
      for (const s of Object.values(cur.secrets ?? {})) {
        const m = this.secretMeta(oldL, s);
        if (m) ownKeys.push({ meta: m, value: this.openValue(oldL, opened.priv, s.value), id: s.id });
      }
    }
    f = cur;
    const next: Local = { ...f, listKey: this.protector.encrypt(L.toString("base64")).toString("base64"), ...lockFields, w: sealAes(lockKey, W), keys, shared: true, logins: {}, removed: {}, never: {}, asking: null, answering: {}, tries: null, quiet: {} };
    this.closeOpen();
    for (const o of own) next.logins[o.id] = this.sealLogin(next, L, o.id, o.meta, o.password);
    next.secrets = {};
    for (const o of ownKeys) next.secrets[o.id] = this.sealSecret(next, L, o.id, o.meta, o.value);
    this.write(next, { backup: false });
    return ["grants", "requests", "answers", "reveals"].map((d) => ({ path: `${d}/${f.pcId}.json`, value: null }));
  }

  // ---- the recovery phrase

  async newRecovery(files: Files, byName: string): Promise<{ words: string[]; change: Change }> {
    const f = this.vault();
    if (!f || !this.sameKeys(f, files["keys.json"])) throw new VaultUnavailable("Save a password first: there's nothing to recover yet.");
    const { W } = await this.unlock(f, "Make a recovery phrase for this workspace's saved passwords");
    const L = this.listKey(f);
    const words = newPhrase();
    const salt = randomBytes(16);
    const key = await phraseKey(words, salt);
    const wrapped = sealAes(key, Buffer.from(JSON.stringify({ w: W.toString("base64"), l: L.toString("base64"), keys: f.keys.id })));
    const set = new Date().toISOString();
    return { words, change: { path: "recovery.json", value: { v: 1, salt: salt.toString("base64"), wrapped, keys: f.keys.id, set, by: nameOf(byName), mac: this.sign(L, "recovery", salt.toString("base64"), wrapped, f.keys.id, set) } } };
  }

  /** Whether the recovery phrase in the repository is one of the workspace's own (signed): one someone else put there would let nobody in. */
  recoveryOk(files: Files): boolean | null {
    const f = this.vault();
    const rec = files["recovery.json"];
    if (!f || !isObj(rec)) return null;
    return str(rec.salt, 100) && str(rec.wrapped) && str(rec.keys, 80) && str(rec.set, 40) && this.signed(this.listKey(f), rec.mac, "recovery", rec.salt as string, rec.wrapped as string, rec.keys as string, rec.set as string);
  }

  /**
   * After someone replaced the workspace's keys in the repository (`tampered`): this PC's own go
   * back up, so its PCs carry on syncing. Their files, not signed with these keys, are ignored.
   */
  republishKeys(): Change[] {
    const f = this.vault();
    if (!f?.shared) return [];
    return [{ path: "keys.json", value: f.keys }];
  }

  async useRecovery(text: string, files: Files, preferHello: boolean): Promise<Change[]> {
    const existing = this.vault();
    if (existing && this.sameKeys(existing, files["keys.json"])) throw new Error("This PC already has this workspace's passwords.");
    const f = this.read() ?? this.blank();
    const tries = f.tries;
    if (tries && tries.count >= MAX_TRIES && Date.now() - Date.parse(tries.since) < 60 * 60_000) throw new VaultLocked("Five wrong tries in a row: try again in an hour.");
    const rec = files["recovery.json"];
    if (!isObj(rec) || !str(rec.salt, 100) || !str(rec.wrapped)) throw new VaultUnavailable("No recovery phrase has been set for this workspace.");
    const words = readPhrase(text);
    // A word not on the list is a typo, not a try.
    if (!words) throw new Error("One of the words isn't a recovery phrase word: check the spelling, and that there are 12.");
    let got: { w: string; l: string };
    try {
      got = JSON.parse(openAes(await phraseKey(words, Buffer.from(rec.salt as string, "base64")), rec.wrapped as string).toString("utf8"));
    } catch {
      const t = f.tries && Date.now() - Date.parse(f.tries.since) < 60 * 60_000 ? f.tries : { count: 0, since: new Date().toISOString() };
      f.tries = { count: t.count + 1, since: t.since };
      this.write(f);
      throw new VaultLocked("Those words don't match this workspace's recovery phrase.");
    }
    return this.adopt(f, Buffer.from(got.w, "base64"), Buffer.from(got.l, "base64"), files, preferHello);
  }

  /**
   * The key your locked files' own key is wrapped with (main/follow/store.ts), and which of the
   * workspace's keys it was made from: every PC let in makes the same. Null: none on this PC yet.
   */
  personalKey(): { id: string; key: Buffer } | null {
    try {
      const f = this.vault();
      return f ? { id: f.keys.id, key: Buffer.from(hkdfSync("sha256", this.listKey(f), Buffer.alloc(0), "pigeon personal store", 32)) } : null;
    } catch {
      return null;
    }
  }
  /** Keys for a workspace that has none yet, as saving its first password makes them. */
  async ensure(preferHello: boolean): Promise<void> {
    if (this.vault()) return;
    const waiting = this.read();
    const made = await this.create(preferHello);
    if (waiting) Object.assign(made, { pcId: waiting.pcId, asking: waiting.asking ?? null });
    if (!this.vault()) this.write(made);
  }
  pcId(): string | null {
    return this.read()?.pcId ?? null;
  }

  waiting(): number {
    const f = this.vault();
    return f ? Object.keys(f.logins).length : 0;
  }
}
