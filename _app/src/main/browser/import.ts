// Passwords brought over from a file another browser or password manager exported (Figma B9a,
// B9b): Chrome, Edge, Firefox, 1Password, Bitwarden and LastPass all export CSV, each with its own
// columns, told apart by the header row. Browsers lock their own saved passwords so only they can
// open them; the app never tries to: the file you export is the way in. What's read stays in the
// main process (the window is told counts, never a password).

import fs from "node:fs";
import { createHash } from "node:crypto";
import type { Vault } from "./vault";

export interface ImportedLogin {
  origin: string;
  username: string;
  password: string;
}

export interface ParsedImport {
  /** Which export it looks like (for the dialog's wording). */
  source: "Chrome or Edge" | "Firefox" | "1Password" | "Bitwarden" | "LastPass" | "a password file";
  logins: ImportedLogin[];
  /** Rows with no site address on the web, no password, or not a sign-in (a note, a card). */
  unreadable: number;
}

const MAX_ROWS = 50_000;

/** RFC 4180 CSV: quoted fields, doubled quotes, line breaks inside quotes, CRLF or LF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
      continue;
    }
    if (c === '"' && field === "") quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((v) => v !== "")) rows.push(row);
      row = [];
      if (rows.length > MAX_ROWS + 1) break;
    } else field += c;
  }
  row.push(field);
  if (row.some((v) => v !== "")) rows.push(row);
  return rows;
}

/** The site a saved sign-in is for, as the app keeps it (scheme, host and port), or null when it isn't a web address. */
export function originOf(url: string): string | null {
  const u = url.trim();
  if (!u) return null;
  try {
    // "example.com:8443" has no scheme (a port isn't one): https is meant.
    const parsed = new URL(/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(u) ? u : `https://${u}`);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (!parsed.hostname) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/** Reads an exported password file. Throws when it isn't one (no columns for a site and a password). */
export function readExport(text: string): ParsedImport {
  if (text.includes("\ufffd") || text.includes("\u0000")) throw new Error("That file isn't saved as UTF-8 text (it may have been re-saved from Excel). Export the passwords from the browser again and choose that file.");
  const rows = parseCsv(text);
  if (rows.length < 1) throw new Error("That file is empty.");
  if (rows.length > MAX_ROWS + 1) throw new Error(`That file has more than ${MAX_ROWS.toLocaleString("en-GB")} rows: too many to import at once.`);
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const col = (...names: string[]) => names.map((n) => head.indexOf(n)).find((i) => i >= 0) ?? -1;
  let source: ParsedImport["source"] = "a password file";
  if (head.includes("login_uri")) source = "Bitwarden";
  else if (head.includes("httprealm") || head.includes("formactionorigin")) source = "Firefox";
  else if (head.includes("otpauth") && head.includes("title")) source = "1Password";
  else if (head.includes("grouping") && head.includes("extra")) source = "LastPass";
  else if (head.join(",").startsWith("name,url,username,password")) source = "Chrome or Edge";
  const url = col("login_uri", "url", "website", "web site", "login url", "uri", "address");
  const user = col("login_username", "username", "user name", "login", "email", "user");
  const pass = col("login_password", "password", "pass");
  const type = source === "Bitwarden" ? col("type") : -1;
  if (url < 0 || pass < 0) throw new Error("This doesn't look like an exported password file: it needs a column for the site and one for the password.");
  const logins: ImportedLogin[] = [];
  const seen = new Map<string, number>();
  let unreadable = 0;
  for (const r of rows.slice(1)) {
    if (type >= 0 && (r[type] ?? "").trim().toLowerCase() !== "login") {
      unreadable++;
      continue;
    }
    // Bitwarden puts several addresses in one cell, comma-separated: the first is the site.
    const origin = originOf((r[url] ?? "").split(source === "Bitwarden" ? /\r?\n|,/ : /\r?\n/)[0] ?? "");
    const password = r[pass] ?? "";
    if (!origin || !password || password.length > 10_000) {
      unreadable++;
      continue;
    }
    const username = (user >= 0 ? (r[user] ?? "") : "").trim().slice(0, 500);
    // The same site and username twice in one file: the last one wins.
    const key = `${origin}\u0000${username}`;
    const at = seen.get(key);
    if (at !== undefined) {
      logins[at] = { origin, username, password };
      continue;
    }
    seen.set(key, logins.length);
    logins.push({ origin, username, password });
  }
  return { source, logins, unreadable };
}

// The optional move to the Recycle Bin happens after the vault write. Skip it if the
// selected file was replaced or edited, without reading any of the passwords again.
const fileStamp = (st: fs.Stats) => [st.dev, st.ino, st.size, st.mtimeMs, st.ctimeMs].join(":");

export function unchangedExport(file: string, stamp: string): boolean {
  const current = fs.lstatSync(file, { throwIfNoEntry: false });
  return !!current?.isFile() && fileStamp(current) === stamp;
}

// The preview and the confirmed import are separate reads. Keep only a fingerprint,
// file metadata and path during the wait for confirmation, expiry or Windows Hello.
function readFile(file: string, expected?: string) {
  if (!fs.statSync(file).isFile()) throw new Error("Choose a regular CSV file.");
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0));
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) throw new Error("Choose a regular CSV file.");
    if (st.size > 20 * 1024 * 1024) throw new Error("That file is too large to be an exported password file.");
    // Read at most one extra byte to detect a file still being written.
    const buffer = Buffer.alloc(st.size + 1);
    try {
      let used = 0;
      while (used < buffer.length) {
        const n = fs.readSync(fd, buffer, used, buffer.length - used, null);
        if (!n) break;
        used += n;
      }
      if (used !== st.size) throw new Error("The file changed while it was being read. Choose it again.");
      const bytes = buffer.subarray(0, used);
      const fingerprint = createHash("sha256").update(bytes).digest("hex");
      if (expected !== undefined && fingerprint !== expected) throw new Error("The file changed after preview. Cancel and choose it again.");
      const parsed = readExport(bytes.toString("utf8"));
      if (!parsed.logins.length) throw new Error("No sign-ins with a website and a password were found in that file.");
      return { fingerprint, stamp: fileStamp(st), parsed };
    } finally {
      buffer.fill(0);
    }
  } finally {
    fs.closeSync(fd);
  }
}

export function previewExport(file: string, vault: Pick<Vault, "importPreview">) {
  const { fingerprint, stamp, parsed } = readFile(file);
  const counts = vault.importPreview(parsed.logins);
  return { fingerprint, stamp, preview: { source: parsed.source, total: counts.total, already: counts.already, unreadable: parsed.unreadable } };
}

export function confirmedLogins(file: string, fingerprint: string): ImportedLogin[] {
  return readFile(file, fingerprint).parsed.logins;
}
