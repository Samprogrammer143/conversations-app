// What of a project goes where (Figma P5b). Every file is in exactly one group, decided on this PC
// from what's in it, never by asking a model:
// - ordinary: to the project's private repository;
// - private: keys, .env files, documents about you or other people, and whatever Pigeon can't be
//   sure of. Locked first;
// - big: too big for git. Locked, in pieces;
// - left out, with the reason: what's made or downloaded again, links, other projects inside.

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

export type Kind = "ordinary" | "private" | "big";
export type OutWhy = "made" | "ignored" | "link" | "project" | "you" | "unreadable" | "name";
export type PrivateWhy = "keys" | "document" | "people" | "unsure" | "you";

/** The same kinds the sync takes out of chats (_sync/engine.mjs, SECRET_PATTERNS), and more: here a wrong guess only means the file is locked. */
const KEYS = [
  /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{50,})/,
  /\bglpat-[A-Za-z0-9_-]{18,}/,
  /\bsk-[A-Za-z0-9_-]{30,}/,
  /\bAIza[0-9A-Za-z_-]{35}/,
  /\bGOCSPX-[A-Za-z0-9_-]{20,}/,
  /\bya29\.[A-Za-z0-9_-]{30,}/,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  /\bxox[abeoprs]-[A-Za-z0-9-]{20,}/,
  /\bhooks\.slack\.com\/services\/T[A-Za-z0-9_/]{20,}/,
  /\bdiscord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]{30,}/,
  /\b(?:sk|rk|whsec)_(?:live_|test_)?[0-9A-Za-z]{20,}/,
  /\bsb_secret_[A-Za-z0-9_-]{20,}/,
  /\bsbp_(?:v0_)?[A-Za-z0-9]{30,}/,
  /\bfig[dou]_[A-Za-z0-9_-]{30,}/,
  /\blin_(?:api|oauth)_[A-Za-z0-9]{30,}/,
  /\bnpm_[A-Za-z0-9]{36}/,
  /\bpypi-[A-Za-z0-9_-]{40,}/,
  /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{20,}/,
  /\bhf_[A-Za-z0-9]{30,}/,
  /\br8_[A-Za-z0-9]{30,}/,
  /\bdop_v1_[a-f0-9]{60,}/,
  /\bvercel_[A-Za-z0-9_]{20,}/,
  /\bSK[0-9a-f]{32}\b/,
  /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/,
  /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{20,}/,
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY/,
  // An address with a password in it.
  /\b[a-z][a-z0-9+.-]{1,30}:\/\/[^\s:@/"'<>]{1,100}:(?!\*{3}|password@|<|\$)[^\s@/"'<>]{4,200}@[a-z0-9]/i,
  // A name and password given to curl.
  /\bcurl\b[^\r\n]{0,300}\s(?:-u|--user)[ =]?["']?[^\s:"'$<{]{1,100}:(?!pass|\*|xxx)[^\s"'$<{]{6,200}/i,
  // ("my_ghp_…" is one as well: an underscore before it isn't the middle of a word.)
].map((re) => new RegExp(re.source.replace(/^\\b/, "(?<![A-Za-z0-9])"), re.flags));
/** `password = "…"`: a value that looks made up by a machine or a person, not a word for one. */
const WORDS = "(password|passwort|passwd|passphrase|pass(?![a-z])|pwd|secret|token|credentials?|(?:api|app|consumer|private|access|encrypt(?:ion)?|signing|auth|master|session|license|service|account|storage|shared|webhook)[_-]?key|connection[_-]?string)";
const NAMES = `${WORDS}[\\w-]{0,24}["']?\\s{0,3}(?:=>|[:=])\\s{0,3}`;
const NAMED = new RegExp(`(?<![A-Za-z0-9])[\\w.-]{0,40}${NAMES}["'\`]([^"'\`\\s]{6,300})["'\`]`, "gi");
/** The same without quotes, where a value stands by itself: settings, scripts and notes (in a program it would be a name of something). */
const BARE = new RegExp(`(?<![A-Za-z0-9])[\\w.:$-]{0,40}${NAMES.replace(/\\s/g, "[ \\t]")}([^\\s"'\`]{6,300})`, "gi");
/** The other ways a value stands beside its name: in an address, in XML, and in a header. */
const OTHERS = [
  new RegExp(`[?&][\\w.-]{0,40}${WORDS}[\\w-]{0,24}=([^&\\s"'\`<>]{10,300})`, "gi"),
  new RegExp(`<[\\w.:-]{0,40}${WORDS}[\\w.-]{0,24}>([^<>\\s]{6,300})</`, "gi"),
  new RegExp(`(?:name|key)=["'][\\w.: -]{0,60}${WORDS}[\\w.-]{0,24}["']\\s{1,5}value=["']([^"'\\s]{6,300})["']`, "gi"),
  /\b(bearer|basic)[ \t]+([A-Za-z0-9._~+/=-]{16,300})/gi,
  // define('DB_PASSWORD', '…'), a connection string's Password=…;, and environ["SOME_KEY"] = "…".
  new RegExp(`\\b(?:define|putenv|setenv|setx?)\\(\\s{0,3}["'][\\w.-]{0,40}${WORDS}[\\w-]{0,24}["']\\s{0,3},\\s{0,3}["']([^"'\\s]{6,300})["']`, "gi"),
  /[;"'`]\s{0,3}(password|pwd)\s{0,2}=\s{0,2}([^;"'`\s]{6,300})\s{0,3}[;"'`]/gi,
  /(?<![A-Za-z0-9])([A-Z][A-Z0-9_]{0,40}_KEY)["']?\]?\s{0,3}(?:=>|[:=])\s{0,3}["'`]([^"'`\s]{6,300})["'`]/g,
  new RegExp(`\\[["'][\\w.-]{0,40}${WORDS}[\\w-]{0,24}["']\\]\\s{0,3}=\\s{0,3}["'\`]([^"'\`\\s]{6,300})["'\`]`, "gi"),
];
const PROGRAM = /\.(m?[jt]sx?|cjs|cts|mts|py|rb|php|java|kt|swift|go|rs|c|h|cc|cpp|cs|css|scss|less|html?|vue|svelte|sql|lock|map|svg)$/i;
const STAND_IN = /example|sample|placeholder|change.?me|your[_-]?|xxxx|<|\$\{|\{\{|\$\(|process\.env|import\.meta|os\.environ|^[a-z]+([_.-][a-z]+)*$|^[A-Z]+(_[A-Z]+)*$|^[\^~>=v]*\d+\.\d+|^https?:\/\/[^@]*$/i;
const PATHLIKE = /^\.{0,2}\//;
/** $DB_PASSWORD, %DB_PASSWORD%: where the value is, not the value. */
const NAMED_THERE = /^\$[A-Za-z_]+$|^[$%][A-Z][A-Z0-9_]*%?$/;
const random = (v: string) => v.length >= 10 && /\d/.test(v) && /[a-z]/i.test(v) && new Set(v).size >= 8;
/** Long, and of every kind of character: no path or word looks like that, only a key does. */
const strong = (v: string) => v.length >= 24 && /[a-z]/.test(v) && /[A-Z]/.test(v) && /\d/.test(v) && new Set(v).size >= 12;
/** A person's password is shorter than a key: a digit or a sign in it is enough. */
const secret = (name: string, value: string) => {
  // (What closes a line around it isn't part of it.)
  const v = value.replace(/^[([{]+/, "").replace(/[,;)}\]]+$/, "");
  if (v.length < 6 || STAND_IN.test(v) || NAMED_THERE.test(v) || (PATHLIKE.test(v) && !strong(v))) return false;
  return random(v) || (/^(pass|pwd)/i.test(name) && /[^A-Za-z_.-]/.test(v));
};

/** Names of files that hold keys. (.env.example and the like are made to be shared.) */
export function keyFile(name: string): boolean {
  const b = path.posix.basename(name).toLowerCase();
  if (/^\.env(\..+)?$|^.+\.env$|^\.envrc$|^\.dev\.vars(\..+)?$/.test(b)) return !/\.(example|sample|template|dist|defaults?)(\.env)?$/.test(b) && !/^(example|sample|template)\.env$/.test(b);
  return (
    /\.(pem|key|p8|p12|pfx|jks|keystore|kdbx?|ppk|asc|gpg|ovpn|tfstate(\.backup)?|tfvars(\.json)?|mobileprovision|agilekeychain)$/.test(b) ||
    /^id_(rsa|dsa|ecdsa|ed25519)(_.+)?$/.test(b) ||
    /^(\.npmrc|\.yarnrc\.yml|\.netrc|_netrc|\.pgpass|\.my\.cnf|\.htpasswd|\.git-credentials|\.pypirc|\.dockercfg|\.vault-token|kubeconfig|wp-config\.php|wallet\.dat|credentials(\.(json|yml|yaml|xml|toml|ini|txt))?|secrets?\.(json|ya?ml|toml|ini|txt|env|php|py|js|ts)|client_secret.*\.json|service[-_]?account.*\.json|google-services\.json|googleservice-info\.plist|local\.settings\.json|appsettings\..+\.json)$/.test(b)
  );
}

const DOCUMENT = /\.(pdf|docx?|docm|dotx?|odt|rtf|pages|xlsx?|xlsm|xlsb|ods|numbers|msg|eml|mbox|pst|ost|vcf|ofx|qif|qfx|qbo|p7m|sqlite3?|db3?|mdb|accdb|one|enex|bak|dump)$/i;
const PICTURE = /\.(jpe?g|png|heic|heif|webp|gif|bmp|tiff?)$/i;
const ARCHIVE = /\.(zip|7z|rar|tar|t?gz|bz2|xz|iso|dmg)$/i;
const ABOUT = /passport|driv(?:er|ing)[-_ ]?licen[cs]e|\blicen[cs]e[-_ ]?(?:front|back|scan)|id[-_ ]?card|identity|birth[-_ ]?cert|national[-_ ]?insurance|\bnin?[-_ ]?number|\bssn\b|\bvisa\b|payslip|payroll|\bp60\b|\bp45\b|salary|bank[-_ ]?statement|statement|invoice|receipt|tax[-_ ]?return|mortgage|tenancy|contract|agreement|\bnda\b|medical|prescription|password|passwort|logins?\b|recovery[-_ ]?(?:code|key|phrase)|seed[-_ ]?phrase|2fa|\bscan(?:ned)?\b|scan[-_ ]?\d/i;
const CODE = /\.(m?[jt]sx?|cjs|cts|mts|py|rb|php|java|kt|swift|go|rs|c|h|cc|cpp|cs|css|scss|less|html?|vue|svelte|sh|ps1|bat|sql|ya?ml|toml|lock|map|svg)$/i;

/** What a project makes or downloads again by itself. */
export const MADE_DIRS = new Set(["node_modules", ".venv", "venv", "__pycache__", ".next", ".nuxt", ".svelte-kit", ".turbo", ".gradle", ".pytest_cache", ".mypy_cache", ".parcel-cache", ".tox", "bower_components", ".terraform", ".ipynb_checkpoints", ".dart_tool", "pods", "deriveddata"]);
const MADE_FILES = /^(\.ds_store|thumbs\.db|desktop\.ini|~\$.*|\.~lock\..*#|.*\.(tmp|crdownload|part|swp))$/i;
/** Pigeon's own, while it's at work. */
export const OWN = /^\.pigeon-/;

/** Bigger than this goes in pieces (git warns from 50 MB, GitHub refuses 100). */
export const BIG = 50 * 1024 * 1024;

export interface Entry {
  /** From the project's folder on, with "/". */
  path: string;
  size: number;
  mtimeMs: number;
  exec: boolean;
}
export interface Walked {
  files: Entry[];
  out: { path: string; why: OutWhy; dir: boolean }[];
  /** Pigeon's own, still there from something that was cut off. */
  ours: { path: string; mtimeMs: number }[];
}

/** Every file in a project, as it is on this disk (not as git would list it). Links are never followed. */
export async function walk(root: string): Promise<Walked> {
  const files: Entry[] = [];
  const out: Walked["out"] = [];
  const ours: Walked["ours"] = [];
  const dirs = [""];
  while (dirs.length) {
    const rel = dirs.pop()!;
    // A folder that can't be read stops everything, or its files would look removed.
    const list = await fs.promises.readdir(path.join(root, rel), { withFileTypes: true });
    if (rel && list.some((e) => e.name === ".git")) {
      out.push({ path: rel, why: "project", dir: true });
      continue;
    }
    for (const e of list) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (OWN.test(e.name) && e.isFile()) ours.push({ path: p, mtimeMs: fs.statSync(path.join(root, p), { throwIfNoEntry: false })?.mtimeMs ?? Date.now() });
      if (OWN.test(e.name) || e.name === ".git") continue;
      if (e.isSymbolicLink()) out.push({ path: p, why: "link", dir: false });
      else if (e.isDirectory()) {
        if (MADE_DIRS.has(e.name.toLowerCase())) out.push({ path: p, why: "made", dir: true });
        else dirs.push(p);
      } else if (e.isFile()) {
        if (MADE_FILES.test(e.name)) {
          out.push({ path: p, why: "made", dir: false });
          continue;
        }
        const st = await fs.promises.lstat(path.join(root, p)).catch((err: NodeJS.ErrnoException) => {
          if (err.code === "ENOENT") return null; // (gone meanwhile)
          throw err;
        });
        if (st?.isFile()) files.push({ path: p, size: st.size, mtimeMs: st.mtimeMs, exec: process.platform !== "win32" && (st.mode & 0o111) !== 0 });
      }
    }
  }
  return { files, out, ours };
}

const breathe = () => new Promise<void>((r) => setImmediate(r));
const CHUNK = 1024 * 1024;
const LAP = 1024;

export interface Looked {
  /** Git's id for these bytes: the same for the same bytes, on every PC. */
  hash: string;
  size: number;
  why: PrivateWhy | null;
}

class Look {
  private lap = "";
  keys = false;
  mails = new Set<string>();
  notes = 0;
  money = false;
  constructor(private file: string) {}
  /** `text`: bytes one to one (latin1), so nothing is hidden by a wrong guess at how it's written. */
  take(b: Buffer) {
    if (this.keys) return;
    let t = b.toString("latin1");
    // (UTF-16, as Windows PowerShell writes it, is every other byte.)
    if (b.includes(0)) t = t.replace(/\0/g, "");
    t = this.lap + t;
    this.lap = t.slice(-LAP);
    if (KEYS.some((re) => re.test(t))) this.keys = true;
    else for (const re of PROGRAM.test(this.file) ? [NAMED, ...OTHERS] : [NAMED, BARE, ...OTHERS]) for (const m of t.matchAll(re)) if (secret(m[1], m[2])) this.keys = true;
    if (this.keys || CODE.test(this.file)) return;
    if (this.mails.size < 50) for (const m of t.matchAll(/[\w.+-]{1,64}@[\w-]{1,60}(?:\.[\w-]{2,20}){1,3}/g)) if (!/example\.|@2x|noreply/i.test(m[0])) this.mails.add(m[0].toLowerCase());
    for (const _ of t.matchAll(/^.{0,40}(?<![A-Za-z0-9])(?:password|passcode|pin|login)\b\s{0,3}[:=-]\s{0,3}\S{4,}/gim)) this.notes++;
    if (!this.money) this.money = iban(t) || card(t);
  }
  why(): PrivateWhy | null {
    if (this.keys) return "keys";
    if (this.notes || this.money) return "document";
    return this.mails.size >= 5 ? "people" : null;
  }
}
function iban(t: string): boolean {
  for (const m of t.matchAll(/\b([A-Z]{2}\d{2})((?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?)\b/g)) {
    const s = (m[2] + m[1]).replace(/ /g, "");
    if (s.length < 15 || s.length > 34) continue;
    let r = 0;
    for (const c of s) r = Number(`${r}${/\d/.test(c) ? c : c.charCodeAt(0) - 55}`) % 97;
    if (r === 1) return true;
  }
  return false;
}
function card(t: string): boolean {
  for (const m of t.matchAll(/(?<![\d.-])(?:4\d{3}|5[1-5]\d{2}|2[2-7]\d{2}|3[47]\d{2}|6011)(?:[ -]\d{4}){2}[ -]\d{3,4}(?![\d-])/g)) {
    const d = m[0].replace(/\D/g, "");
    let sum = 0;
    for (let i = 0; i < d.length; i++) {
      let n = Number(d[d.length - 1 - i]);
      if (i % 2) n = n * 2 > 9 ? n * 2 - 9 : n * 2;
      sum += n;
    }
    if (sum % 10 === 0) return true;
  }
  return false;
}

/** Whether a file is private, by its name alone. */
export function byName(file: string): PrivateWhy | null {
  if (keyFile(file)) return "keys";
  const b = path.posix.basename(file);
  if (DOCUMENT.test(b)) return "document";
  if ((PICTURE.test(b) || ARCHIVE.test(b)) && ABOUT.test(b)) return "document";
  // (What's inside an archive can't be seen from here.)
  if (ARCHIVE.test(b)) return "unsure";
  if (!CODE.test(b) && ABOUT.test(b.replace(/\.(md|txt|csv|json)$/i, ""))) return "document";
  return null;
}

/** Reads a whole file once: its id, and what's in it. Throws when it can't be read, or changed meanwhile. */
export async function look(root: string, e: Entry): Promise<Looked> {
  const at = path.join(root, ...e.path.split("/"));
  const named = byName(e.path);
  const h = createHash("sha1").update(`blob ${e.size}\0`);
  const seen = named ? null : new Look(e.path);
  const f = await fs.promises.open(at, "r");
  let n = 0;
  try {
    const buf = Buffer.allocUnsafe(CHUNK);
    for (;;) {
      const { bytesRead } = await f.read(buf, 0, CHUNK, null);
      if (!bytesRead) break;
      const b = buf.subarray(0, bytesRead);
      n += bytesRead;
      if (n > e.size) throw new Changed();
      h.update(b);
      seen?.take(b);
      await breathe();
    }
    const st = await f.stat();
    if (n !== e.size || st.mtimeMs !== e.mtimeMs) throw new Changed();
  } finally {
    await f.close();
  }
  return { hash: h.digest("hex"), size: n, why: named ?? seen!.why() };
}
/** Written to while it was being read: looked at again next time. */
export class Changed extends Error {
  constructor() {
    super("It changed while it was being read.");
  }
}

export const hashOf = (b: Buffer) => createHash("sha1").update(`blob ${b.length}\0`).update(b).digest("hex");

/** Whether these very bytes may go to a project's repository: asked again of what is about to be sent. */
export function mayGoUp(file: string, b: Buffer): boolean {
  if (byName(file)) return false;
  const l = new Look(file);
  for (let i = 0; i < b.length; i += CHUNK) l.take(b.subarray(i, i + CHUNK));
  return !l.why();
}
