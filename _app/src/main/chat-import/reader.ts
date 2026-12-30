import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setImmediate } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { OtherSource } from "../../shared/chat-import";

// Source documents vary by release. Only the fields below cross into a transcript.
export type Row = Record<string, any>;
export interface Message {
  role: "user" | "assistant";
  text: string;
  time: string;
  model?: string;
}
export interface Chat {
  source: OtherSource;
  id: string;
  original: string;
  folder: string;
  title: string;
  at: string;
  messages: Message[];
}

export interface ImportLocations {
  home: string;
  config: string;
  local: string;
  data: string;
  exports?: string[];
}

export function locations(home = os.homedir(), env = process.env): ImportLocations {
  const mac = path.join(home, "Library", "Application Support");
  const config = process.platform === "darwin" ? mac : process.platform === "win32"
    ? env.APPDATA || path.join(home, "AppData", "Roaming") : env.XDG_CONFIG_HOME || path.join(home, ".config");
  const data = env.XDG_DATA_HOME || path.join(home, ".local", "share");
  const local = process.platform === "win32" ? env.LOCALAPPDATA || path.join(home, "AppData", "Local")
    : process.platform === "darwin" ? mac : data;
  return { home, config, local, data };
}

export const str = (v: unknown): string => typeof v === "string" ? v : "";
export const list = (v: unknown): Row[] => Array.isArray(v) ? v : [];
export function iso(value: unknown) {
  if (!value) return "";
  if (typeof value === "string" && /^\d{10,13}$/.test(value)) value = Number(value);
  const d = typeof value === "number" ? new Date(value < 1e11 ? value * 1000 : value) : new Date(str(value));
  return Number.isFinite(d.getTime()) ? d.toISOString() : "";
}

export function folderOf(value: unknown) {
  let name = str(value);
  if (/^file:/i.test(name)) {
    try {
      const uri = new URL(name);
      if (uri.hostname) return "";
      name = fileURLToPath(uri);
    } catch {
      return "";
    }
  }
  if (!name || name.length >= 1000 || /[\0-\x1f]|^[\\/]{2}/.test(name) || !path.isAbsolute(name)) return "";
  return path.resolve(name);
}

export function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  return list(content).flatMap((part) => {
    if (typeof part === "string") return [part];
    const type = part?.type ?? part?.kind;
    if (type && !["text", "input_text", "output_text", "markdownContent"].includes(type)) return [];
    if (part?.synthetic || part?.ignored || part?.thought) return [];
    return [str(part?.text ?? part?.Text ?? part?.value ?? part?.data)];
  }).filter(Boolean).join("\n");
}

export function message(role: unknown, content: unknown, when?: unknown, model?: unknown): Message[] {
  if (role !== "user" && role !== "assistant") return [];
  const text = textOf(content);
  if (!text.trim()) return [];
  return [{ role, text, time: iso(when), model: str(model).slice(0, 150) || undefined }];
}

export function importId(source: OtherSource, key: string) {
  // Stable across machines. Source ids are untrusted, and never used as filenames.
  const bytes = createHash("sha256").update(`pigeon-import\0${source}\0${key}`).digest();
  bytes[6] = (bytes[6] & 15) | 0x80;
  bytes[8] = (bytes[8] & 63) | 0x80;
  const hex = bytes.toString("hex", 0, 16);
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

const missing = (e: unknown) => ["ENOENT", "ENOTDIR"].includes((e as NodeJS.ErrnoException).code ?? "");
// Check fixed path components too. Dirent.isDirectory alone doesn't catch
// a link at e.g. .gemini, .system_generated, or a transcript destination.
export async function localPath(name: string) {
  if (!path.isAbsolute(name) || /^[\\/]{2}/.test(name)) throw new Error("Local paths only");
  const root = path.parse(name).root;
  let current = root;
  for (const part of path.relative(root, name).split(path.sep)) {
    current = path.join(current, part);
    try {
      const entry = await fs.lstat(current);
      if (entry.isSymbolicLink()) {
        // System aliases on macOS (in particular the temporary folder).
        if (process.platform === "darwin" && ["/var", "/tmp"].includes(current) &&
          await fs.readlink(current) === "private" + current) continue;
        throw new Error("Linked path");
      }
    } catch (e) {
      if (missing(e)) return;
      throw e;
    }
  }
}

export async function children(dir: string, files = false) {
  try {
    await localPath(dir);
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries.filter((d) => files ? d.isFile() : d.isDirectory()).map((d) => path.join(dir, d.name)).sort();
  } catch (e) {
    if (missing(e)) return [];
    throw e;
  }
}

export async function stat(file: string) {
  try {
    await localPath(file);
    const info = await fs.lstat(file);
    return info.isFile() ? info : null;
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
}

// Bound the amount a single malformed document can allocate. Never parse a truncated prefix.
export const documentLimit = 128 * 1024 * 1024;
export async function read(file: string) {
  const info = await stat(file);
  if (!info || info.size > documentLimit) throw new Error("Unavailable or oversized transcript");
  const handle = await fs.open(file, "r");
  try {
    const check = async () => {
      const current = await handle.stat();
      if (!current.isFile() || current.dev !== info.dev || current.ino !== info.ino ||
        current.size !== info.size || current.mtimeMs !== info.mtimeMs) throw new Error("Transcript changed");
    };
    await check();
    const bytes = Buffer.allocUnsafe(info.size);
    for (let pos = 0; pos < info.size;) {
      const { bytesRead } = await handle.read(bytes, pos, info.size - pos, pos);
      if (!bytesRead) throw new Error("Short read");
      pos += bytesRead;
    }
    await check();
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } finally {
    await handle.close();
  }
}
export async function metadata(file: string): Promise<Row> {
  return (await stat(file)) ? JSON.parse(await read(file)) : {};
}
export function records(text: string): Row[] {
  return text.split(/\r?\n/).filter((s) => s.trim()).map((s) => JSON.parse(s));
}
export function parse(raw: unknown): Row {
  return JSON.parse(raw instanceof Uint8Array ? Buffer.from(raw).toString("utf8") : str(raw));
}
export const hasTable = (db: DatabaseSync, table: string) =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);

export class Reader {
  failures = 0;
  private seen = new Set<string>();
  private pending?: (() => Promise<void>)[];
  private buffered = 0;

  // Defer publishing until SQLite has closed and the source has been checked.
  // Preview queues contain only small fingerprints. Limit retained text when
  // copying a large selection from one database.
  async whenStable(publish: () => Promise<void>, size = 0) {
    if (!this.pending) return publish();
    this.buffered += size;
    if (this.buffered > documentLimit) throw new Error("Select fewer projects");
    this.pending.push(publish);
  }

  constructor(
    readonly source: OtherSource,
    readonly roots: ImportLocations,
    private receive: (chat: Chat) => Promise<void>,
  ) {}

  // Isolate damaged records. Never put the exception (potentially containing chat text) in logs.
  async attempt(work: () => Promise<void>) {
    try {
      await work();
      return true;
    } catch {
      this.failures++;
      return false;
    }
  }

  async database(file: string, work: (db: DatabaseSync) => Promise<void>) {
    return this.attempt(async () => {
      const info = await stat(file);
      if (!info) return;
      const busy = async () => (await stat(file + "-wal"))?.size || (await stat(file + "-journal"))?.size;
      // Even SQLite's read-only mode may create or modify the shared-memory
      // file. Use immutable mode only for settled databases. A live journal
      // can contain newer privacy decisions, so never ignore it.
      if (await busy()) throw new Error("Database busy");
      const db = new DatabaseSync(pathToFileURL(file).href + "?immutable=1", { readOnly: true, timeout: 250 });
      const pending = this.pending = [] as (() => Promise<void>)[];
      this.buffered = 0;
      try {
        db.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; BEGIN");
        await work(db);
      } finally {
        this.pending = undefined;
        db.close();
      }
      const after = await stat(file);
      if (!after || after.ino !== info.ino || after.dev !== info.dev || after.size !== info.size ||
        after.mtimeMs !== info.mtimeMs || after.ctimeMs !== info.ctimeMs || await busy()) throw new Error("Database changed");
      if (this.buffered > documentLimit) throw new Error("Select fewer projects");
      for (const publish of pending) await this.attempt(publish);
    });
  }

  async add(key: unknown, folder: unknown, messages: Message[], title?: unknown, time?: unknown) {
    if (!str(key) || !messages.some((m) => m.role === "user")) return;
    const original = str(key);
    const id = importId(this.source, original);
    if (this.seen.has(id)) return;
    this.seen.add(id);
    const at = iso(time) || messages.find((m) => m.time)?.time || new Date(0).toISOString();
    const chat = { source: this.source, id, original, folder: folderOf(folder) || this.roots.home, title: str(title), at, messages };
    await this.receive(chat);
    // Large SQLite stores can contain thousands of sessions. Yield between transcripts.
    await setImmediate();
  }
}
