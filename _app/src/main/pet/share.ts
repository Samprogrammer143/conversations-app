// One Percy for the whole PC. Each open workspace is a copy of the app of its own, so each writes
// what its chats are doing to a small file, and the copy that has been open longest shows him, with
// everyone's. The same folder has his settings, which every copy follows.

import fs from "node:fs";
import path from "node:path";
import { NO_FACTS, type Facts } from "../../pet/state.ts";
import { cleanPetSettings, type PetHidden, type PetSettings } from "../../pet/settings.ts";

interface Note {
  pid: number;
  /** When this copy started, and when it last wrote. */
  since: number;
  at: number;
  facts: Facts;
  /** Why he can't be seen, where this copy shows him; and whether he crashed too often in it. */
  hidden?: PetHidden;
  gaveUp?: boolean;
}
export interface Here {
  hidden: PetHidden;
  gaveUp: boolean;
}

export const NOTE_EVERY_MS = 60_000;
const NOTE_STALE_MS = 3 * NOTE_EVERY_MS;
const FORGET_MS = 24 * 3_600_000;
const SETTINGS = "settings.json";
const noteName = (ws: string) => `ws-${ws}.json`;

const running = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

export class PetShare {
  private watcher: fs.FSWatcher | null = null;
  private soon: NodeJS.Timeout | null = null;
  private written = "";
  private writtenAt = 0;

  constructor(
    private dir: string,
    private ws: string,
    private since: number,
    private pid = process.pid,
    private alive: (pid: number) => boolean = running,
  ) {}

  /** `changed`: a file of another copy's, or the settings, may be different. */
  watch(changed: () => void) {
    fs.mkdirSync(this.dir, { recursive: true });
    this.watcher = fs.watch(this.dir, (_e, name) => {
      if (name === noteName(this.ws) || String(name).endsWith(".tmp")) return;
      if (this.soon) clearTimeout(this.soon);
      this.soon = setTimeout(changed, 60);
    });
    this.watcher.on("error", () => this.watcher?.close());
    this.watcher.unref?.();
  }

  private put(name: string, value: unknown) {
    const f = path.join(this.dir, name);
    const tmp = `${f}.${this.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value));
    // Windows says no while another copy is just reading it: a few tries, a few milliseconds apart.
    for (let i = 0; ; i++) {
      try {
        return fs.renameSync(tmp, f);
      } catch (e) {
        if (i >= 8 || !["EPERM", "EACCES", "EBUSY"].includes((e as NodeJS.ErrnoException).code ?? "")) {
          fs.rmSync(tmp, { force: true });
          throw e;
        }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 4 + i * 2);
      }
    }
  }
  private get(name: string): unknown {
    try {
      return JSON.parse(fs.readFileSync(path.join(this.dir, name), "utf8"));
    } catch {
      return null;
    }
  }

  settings(): PetSettings {
    return cleanPetSettings(this.get(SETTINGS));
  }
  /** Over what is there now: another window may have changed another one. Kept here even if it can't be written. */
  save(patch: unknown, failed?: (e: Error) => void): PetSettings {
    const next = cleanPetSettings(patch, this.settings());
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      this.put(SETTINGS, next);
    } catch (e) {
      failed?.(e as Error);
    }
    return next;
  }

  /** Notes nobody will write again: a copy that crashed, a workspace no longer opened. `own`: this workspace's too. */
  sweep(own = false) {
    let names: string[] = [];
    try {
      names = fs.readdirSync(this.dir).filter((n) => /^ws-.+\.json(\.\d+\.tmp)?$/.test(n));
    } catch {}
    for (const n of names) {
      const tmp = /\.(\d+)\.tmp$/.exec(n);
      if (tmp ? this.alive(Number(tmp[1])) : n === noteName(this.ws) && !own) continue;
      const note = tmp || (n === noteName(this.ws)) ? null : (this.get(n) as Note | null);
      if (note && this.alive(note.pid) && Date.now() - note.at < FORGET_MS) continue;
      try {
        fs.rmSync(path.join(this.dir, n), { force: true });
      } catch {}
    }
  }

  /** What this copy's chats are doing (null: he is off, and nothing is kept). */
  write(facts: Facts | null, here: Here = { hidden: null, gaveUp: false }) {
    if (!facts) {
      this.written = "";
      const mine = this.get(noteName(this.ws)) as Note | null;
      if (mine?.pid === this.pid) fs.rmSync(path.join(this.dir, noteName(this.ws)), { force: true });
      return;
    }
    const text = JSON.stringify([facts, here]);
    if (text === this.written && Date.now() - this.writtenAt < NOTE_EVERY_MS) return;
    this.put(noteName(this.ws), { pid: this.pid, since: this.since, at: Date.now(), facts, ...here } satisfies Note);
    this.written = text;
    this.writtenAt = Date.now();
  }

  private others(): Note[] {
    let names: string[] = [];
    try {
      names = fs.readdirSync(this.dir);
    } catch {}
    return names
      .filter((n) => /^ws-.+\.json$/.test(n) && n !== noteName(this.ws))
      .map((n) => this.get(n) as Note | null)
      .filter((n): n is Note => !!n && typeof n.pid === "number" && typeof n.since === "number" && Array.isArray(n.facts?.chats) && Date.now() - n.at < NOTE_STALE_MS && n.pid !== this.pid && this.alive(n.pid));
  }

  /** Everyone's facts, whether this copy is the one to show him, and if not, why he is hidden in the one that is. */
  all(own: Facts, gaveUp = false): { facts: Facts; mine: boolean; hidden: PetHidden } {
    const others = this.others();
    // (A copy he crashed in too often leaves him to the next one.)
    const able = others.filter((n) => !n.gaveUp);
    const mine = gaveUp ? !able.length : able.every((n) => this.since < n.since || (this.since === n.since && this.pid < n.pid));
    const owner = mine ? null : able.reduce((a, b) => (b.since < a.since || (b.since === a.since && b.pid < a.pid) ? b : a));
    const every = [own, ...others.map((n) => ({ ...NO_FACTS, ...n.facts }))];
    const syncs = every.map((f) => f.syncingSince).filter((t): t is number => typeof t === "number");
    return {
      mine,
      hidden: owner?.hidden ?? null,
      facts: { chats: every.flatMap((f) => f.chats), usage: every.flatMap((f) => f.usage), syncingSince: syncs.length ? Math.min(...syncs) : null, offline: every.some((f) => f.offline), update: every.some((f) => f.update), percy: every.flatMap((f) => f.percy ?? []) },
    };
  }

  stop() {
    if (this.soon) clearTimeout(this.soon);
    this.watcher?.close();
    this.watcher = null;
    this.write(null);
  }
}
