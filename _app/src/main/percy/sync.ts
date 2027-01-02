// Where Percy's memory is: this PC's own file in the app's folder, a copy of it in the chats'
// repository (_shared/percy/<person>/<pc>.json) and the other PCs' files there, which the sync
// brings. In a workspace shared with other people nothing of him leaves this PC.

import fs from "node:fs";
import path from "node:path";
import type { LeaseIo } from "../../percy/lease.ts";
import { cleanPcFile, type PcFile } from "../../percy/store.ts";
import type { Local } from "./ports.ts";

export interface FilesDeps {
  /** This workspace's data folder on this PC. */
  dir: string;
  /** The working copy of the chats' repository. */
  repo: string;
  config: () => { remote?: string; machine?: string; person?: string } | null;
  machine: () => string;
  /** One command of the sync engine (`serial`: it takes the repository's lock). */
  engine: <T>(args: string[], serial: boolean) => Promise<{ ok: boolean; json: T | null }>;
  /** The same, left to itself while the app closes. */
  engineAlone?: (args: string[]) => void;
  log: (text: string) => void;
}
const SOON_MS = 10_000;
const LATER_MS = 2 * 60_000;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "pc";

const readJson = (f: string): unknown => {
  try {
    return JSON.parse(fs.readFileSync(f, "utf8"));
  } catch {
    return null;
  }
};
let tmps = 0;
/** Whole or not at all; Windows says no while another program reads it: a few tries. */
export function writeWhole(f: string, value: unknown) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.${++tmps}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value));
  for (let i = 0; ; i++) {
    try {
      return fs.renameSync(tmp, f);
    } catch (e) {
      if (i >= 8) {
        fs.rmSync(tmp, { force: true });
        throw e;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 4 + i * 4);
    }
  }
}

export class PercyFiles {
  readonly pc: { id: string; name: string };
  private dir: string;
  private timer: { at: number; t: NodeJS.Timeout } | null = null;
  private uploading: Promise<void> | null = null;
  private again = false;
  private seen = "";
  private stopped = false;

  constructor(
    private d: FilesDeps,
    /** What this PC writes. */
    private file: () => PcFile,
    /** Whose files: his, the apps you connected (connections/store.ts) or your automations (automations/shared.ts), kept the same way beside them. */
    private who: "me" | "connections" | "automations" = "me",
  ) {
    this.dir = path.join(d.dir, who === "me" ? "percy" : who);
    const name = d.machine();
    this.pc = { id: slug(name), name };
  }

  shared(): boolean {
    return !!this.d.config()?.person || fs.existsSync(path.join(this.d.repo, "_shared", "team.json"));
  }
  /** Other PCs may have him too. */
  synced(): boolean {
    return !!this.d.config()?.remote && !this.shared();
  }

  /** (A file that was lost or damaged comes back from the repository's copy.) */
  own(): PcFile {
    const from = [path.join(this.dir, "own.json"), ...(this.synced() ? [path.join(this.folder, `${this.pc.id}.json`)] : [])];
    for (const f of from) {
      const v = cleanPcFile(readJson(f));
      if (v) return { ...v, pc: this.pc.id, name: this.pc.name };
    }
    return { v: 1, pc: this.pc.id, name: this.pc.name, entries: {} };
  }
  save() {
    try {
      writeWhole(path.join(this.dir, "own.json"), this.file());
    } catch (e) {
      this.d.log(`his memory couldn't be written: ${(e as Error).message}`);
    }
  }

  private localNow: Local | null = null;
  local(): Local {
    if (this.localNow) return this.localNow;
    const v = (readJson(path.join(this.dir, "local.json")) ?? {}) as Partial<Local>;
    return (this.localNow = {
      ...(v.modes && typeof v.modes === "object" ? { modes: v.modes } : {}),
      seenAt: Number.isFinite(v.seenAt) ? v.seenAt! : Date.now(),
      running: Array.isArray(v.running) ? v.running.filter((x) => typeof x === "string") : [],
      atQuit: Array.isArray(v.atQuit) ? v.atQuit.filter((x) => typeof x === "string") : [],
      clean: v.clean !== false,
      ...(v.awake === true ? { awake: true } : {}),
      ...(Number.isFinite(v.beatAt) ? { beatAt: v.beatAt! } : {}),
    });
  }
  setLocal(v: Local) {
    this.localNow = v;
    try {
      writeWhole(path.join(this.dir, "local.json"), v);
    } catch (e) {
      this.d.log(`local.json couldn't be written: ${(e as Error).message}`);
    }
  }

  private get folder() {
    return path.join(this.d.repo, "_shared", "percy", this.who);
  }
  /** The other PCs' files, when one of them changed since the last look (null: none did). */
  others(): PcFile[] | null {
    if (!this.synced()) return this.seen === "none" ? null : ((this.seen = "none"), []);
    let names: string[] = [];
    try {
      names = fs.readdirSync(this.folder).filter((n) => n.endsWith(".json") && n !== `${this.pc.id}.json`);
    } catch {}
    const sign = names.map((n) => {
      try {
        const s = fs.statSync(path.join(this.folder, n));
        return `${n} ${s.mtimeMs} ${s.size}`;
      } catch {
        return n;
      }
    }).join("|");
    if (sign === this.seen) return null;
    this.seen = sign;
    return names.map((n) => cleanPcFile(readJson(path.join(this.folder, n)))).filter((x): x is PcFile => !!x);
  }

  /** Something to share: in a moment (you wrote it), or with the rest in a while. */
  dirty(soon: boolean) {
    if (this.stopped || !this.synced()) return;
    const at = Date.now() + (soon ? SOON_MS : LATER_MS);
    if (this.timer && this.timer.at <= at) return;
    if (this.timer) clearTimeout(this.timer.t);
    const t = setTimeout(() => ((this.timer = null), void this.upload()), at - Date.now());
    t.unref?.();
    this.timer = { at, t };
  }
  /** What the last run didn't get to upload. */
  catchUp() {
    if (!this.synced()) return;
    const own = JSON.stringify(this.file().entries);
    if (own !== "{}" && own !== JSON.stringify(cleanPcFile(readJson(path.join(this.folder, `${this.pc.id}.json`)))?.entries ?? {})) this.dirty(false);
  }
  private scrubbed = false;
  /** The workspace has become shared: what this PC wrote there before is emptied. */
  scrub() {
    if (this.scrubbed || this.stopped || !this.d.config()?.remote || !this.shared()) return;
    const rel = `${this.pc.id}.json`;
    const there = cleanPcFile(readJson(path.join(this.folder, rel)));
    if (!there || !Object.keys(there.entries).length) return;
    this.scrubbed = true;
    const f = path.join(this.dir, "upload.json");
    writeWhole(f, { v: 1, pc: this.pc.id, name: this.pc.name, entries: {} });
    void this.d
      .engine<{ ok: boolean }>(["percy-write", "--path", `${this.who}/${rel}`, "--file", f, "--json"], true)
      .then((r) => void (r.ok || (this.scrubbed = false)))
      .catch((e: Error) => ((this.scrubbed = false), this.d.log(`emptying his file: ${e.message}`)));
  }
  private upload(): Promise<void> {
    if (this.uploading) {
      this.again = true;
      return this.uploading;
    }
    this.uploading = (async () => {
      const f = path.join(this.dir, "upload.json");
      writeWhole(f, this.file());
      const r = await this.d.engine<{ ok: boolean }>(["percy-write", "--path", `${this.who}/${this.pc.id}.json`, "--file", f, "--json"], true);
      if (!r.ok) this.dirty(false);
    })()
      .catch((e: Error) => this.d.log(`upload: ${e.message}`))
      .finally(() => {
        this.uploading = null;
        if (this.again) {
          this.again = false;
          this.dirty(false);
        }
      });
    return this.uploading;
  }

  /** Null: there is no other PC to agree with. */
  lease(): LeaseIo | null {
    if (!this.synced()) return null;
    const f = path.join(this.dir, "lease.json");
    return {
      read: async () => {
        const r = await this.d.engine<{ ok: boolean; rev: string | null; value: unknown }>(["percy-lease", "--who", this.who, "--json"], false);
        return r.ok && r.json ? { ok: true, rev: r.json.rev ?? null, value: r.json.value } : { ok: false };
      },
      write: async (value, expect) => {
        writeWhole(f, value);
        const r = await this.d.engine<{ ok: boolean; rev?: string; code?: string; offline?: boolean; err?: string }>(["percy-lease-set", "--who", this.who, "--file", f, ...(expect ? ["--expect", expect] : []), "--json"], false);
        if (r.json?.err && !r.json.offline && r.json.code !== "taken") this.d.log(`the watch couldn't be written: ${r.json.err.slice(0, 200)}`);
        return r.ok && r.json?.rev ? { ok: true, rev: r.json.rev } : { ok: false, taken: r.json?.code === "taken" };
      },
      last: (pc, until, at) => this.d.engineAlone?.(["percy-lease-leave", "--who", this.who, "--pc", pc, "--until", String(until), "--at", String(at), "--json"]),
    };
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer.t);
    this.timer = null;
  }
}
