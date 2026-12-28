// The apps you connected in Pigeon, and who may use each app: kept in the workspace, so they come
// with you to your other PCs. Each PC writes its own file; of two changes the later one counts
// (percy/store.ts, percy/sync.ts). What has a key in it (an address with one, a command with one)
// never goes there: it stays sealed on this PC, and with the saved passwords for the others.

import fs from "node:fs";
import path from "node:path";
import type { GuideCompany } from "../../shared/guide";
import { Store, type PcFile } from "../../percy/store";
import { PercyFiles, writeWhole, type FilesDeps } from "../percy/sync";
import type { ClaudeServer } from "../codex/mcp";
import type { Protector } from "../mcp-hub/hub";
import { DOTS, maskArgs, maskUrl } from "../setup/rest/masks";

/** An app as every PC knows it. */
export interface SavedApp {
  /** Its name in the chats: "notion", "supabase-studio". */
  name: string;
  title: string;
  /** What you call this account of it. */
  account?: string;
  by: "app" | "community" | "you";
  url?: string;
  /** A program, or an address with a key in it: how it is reached is sealed, not here. */
  sealed?: true;
  icon?: string;
  at: number;
}
/** How a sealed one is reached. */
export interface Way {
  url?: string;
  command?: string;
  args?: string[];
  headers?: Record<string, string>;
}
/** What is sealed and goes to your other PCs with the saved passwords. */
export interface SharedSecrets {
  read(name: string): { value: string; at: number } | null;
  write(name: string, value: string | null): void;
  /** Looks for what the other PCs saved. */
  pull(): Promise<void>;
}
const NAME = /^[A-Za-z0-9_-]{1,64}$/;
const COMPANIES: GuideCompany[] = ["chatgpt", "claude", "gemini"];

/** "Google Calendar" → "google-calendar"; a name the chats can use. */
export const slug = (s: string) => s.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48).replace(/-+$/, "") || "app";

/** Whether how it is reached may be read by anybody who can read the workspace. */
export const hasKey = (w: Way) => !!Object.keys(w.headers ?? {}).length || (!!w.url && maskUrl(w.url).includes(DOTS)) || (!!w.command && maskArgs(w.command, w.args ?? []).some((a) => a.includes(DOTS)));

export class ConnectionStore {
  private files: PercyFiles;
  private store: Store;
  private sealedAt: { mtime: number; all: Record<string, Way> } | null = null;
  changed: () => void = () => {};

  constructor(private d: FilesDeps & { protector: Protector; secrets?: SharedSecrets; now?: () => number }) {
    this.files = new PercyFiles(d, () => this.store.file(), "connections");
    this.store = new Store(this.files.own(), d.now ?? Date.now);
    this.store.see(this.files.others() ?? []);
    this.store.changed = () => this.changed();
    this.files.catchUp();
  }
  /** What the sync brought from the other PCs. */
  look() {
    this.files.scrub();
    const others = this.files.others();
    if (others) this.store.see(others);
  }
  stop() {
    this.files.stop();
  }
  /** The file as it goes up (tests). */
  file(): PcFile {
    return this.store.file();
  }
  private set(key: string, v: unknown) {
    this.store.set(key, v);
    this.files.save();
    this.files.dirty(true);
  }

  apps(): SavedApp[] {
    return this.store.all<SavedApp>("app").filter((a) => a && NAME.test(a.name) && typeof a.title === "string");
  }
  get(name: string): SavedApp | null {
    return this.apps().find((a) => a.name === name) ?? null;
  }
  /** Which PC it was added on, when that isn't this one. */
  from(name: string): string | null {
    const pc = this.store.by(`app:${name}`);
    return pc && pc !== this.files.pc.id ? this.store.nameOf(pc) : null;
  }
  /** They came over from another PC of yours in the last week, and this one has added none: that PC's name. */
  cameFrom(): string | null {
    const apps = this.apps();
    const pcs = [...new Set(apps.map((a) => this.from(a.name)))];
    if (!apps.length || pcs.includes(null)) return null;
    const f = path.join(this.d.dir, "connections", "came.json");
    const now = (this.d.now ?? Date.now)();
    let at = now;
    try {
      at = Number((JSON.parse(fs.readFileSync(f, "utf8")) as { at?: number }).at) || now;
    } catch {
      try {
        writeWhole(f, { at });
      } catch {}
    }
    return now - at < 7 * 24 * 60 * 60_000 ? pcs[0] : null;
  }
  /** The models that may not use an app. */
  off(name: string): GuideCompany[] {
    const v = this.store.get<{ off?: unknown }>(`who:${name}`)?.off;
    return Array.isArray(v) ? COMPANIES.filter((c) => v.includes(c)) : [];
  }
  setOff(name: string, company: GuideCompany, off: boolean) {
    const now = this.off(name).filter((c) => c !== company);
    this.set(`who:${name}`, off || now.length ? { off: off ? [...now, company] : now } : null);
  }
  /** Any app a model may not use, by name (whoever set the app up). */
  offFor(company: GuideCompany): Set<string> {
    return new Set(this.store.keys("who").filter((n) => this.off(n).includes(company)));
  }

  /** Adds one, under a name no other has. */
  add(app: Omit<SavedApp, "name" | "at" | "sealed" | "url">, way: Way, taken: (name: string) => boolean): SavedApp {
    const base = slug(app.account ? `${app.title} ${app.account}` : app.title);
    let name = base;
    for (let i = 2; taken(name) || this.get(name); i++) name = `${base}-${i}`;
    // (A program is sealed too: only what your own PCs signed is ever run on another one.)
    const sealed = !!way.command || hasKey(way);
    const saved: SavedApp = { ...app, name, at: (this.d.now ?? Date.now)(), ...(sealed ? { sealed: true as const } : { url: way.url }) };
    if (sealed) this.seal(name, way);
    this.set(`app:${name}`, saved);
    return saved;
  }
  remove(name: string): boolean {
    if (!this.get(name)) return false;
    this.seal(name, null);
    this.set(`app:${name}`, null);
    if (this.off(name).length) this.set(`who:${name}`, null);
    return true;
  }

  // ------------------------------------------------------------------ what has a key in it

  private get sealedFile() {
    return path.join(this.d.dir, "connections", "ways.json");
  }
  private sealed(): Record<string, Way> {
    let mtime = 0;
    try {
      mtime = fs.statSync(this.sealedFile).mtimeMs;
    } catch {}
    if (this.sealedAt?.mtime === mtime) return this.sealedAt.all;
    const all: Record<string, Way> = {};
    if (mtime && this.d.protector.available())
      try {
        for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(this.sealedFile, "utf8")) as Record<string, string>))
          try {
            all[k] = JSON.parse(this.d.protector.decrypt(Buffer.from(v, "base64"))) as Way;
          } catch {}
      } catch {}
    this.sealedAt = { mtime, all };
    return all;
  }
  private seal(name: string, way: Way | null, share = true) {
    if (way && !this.d.protector.available()) throw new Error("This PC can’t keep keys encrypted right now.");
    let raw: Record<string, string> = {};
    try {
      raw = JSON.parse(fs.readFileSync(this.sealedFile, "utf8"));
    } catch {}
    if (!way && !raw[name]) return;
    if (way) raw[name] = this.d.protector.encrypt(JSON.stringify(way)).toString("base64");
    else delete raw[name];
    writeWhole(this.sealedFile, raw);
    this.sealedAt = null;
    if (share) this.d.secrets?.write(`WAY_${name}`, way ? JSON.stringify(way) : null);
  }
  /** How an app is reached; null: its key isn't on this PC (yet). */
  way(app: SavedApp): Way | null {
    if (!app.sealed) return app.url && /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)[:/])/i.test(app.url) ? { url: app.url } : null;
    const here = this.sealed()[app.name];
    if (here) return here;
    const there = this.d.secrets?.read(`WAY_${app.name}`);
    if (!there) return null;
    try {
      const way = JSON.parse(there.value) as Way;
      this.seal(app.name, way, false);
      return way;
    } catch {
      return null;
    }
  }

  /** The apps as the chats' servers, by name. (An account's own sign-in is told apart by what follows the #.) */
  servers(): Record<string, ClaudeServer> {
    const out: Record<string, ClaudeServer> = {};
    for (const a of this.apps()) {
      const w = this.way(a);
      if (w?.url) out[a.name] = { type: "http", url: a.account ? `${w.url}#${a.name}` : w.url, ...(w.headers ? { headers: w.headers } : {}) };
      else if (w?.command) out[a.name] = { type: "stdio", command: w.command, args: w.args ?? [] };
    }
    return out;
  }
}
