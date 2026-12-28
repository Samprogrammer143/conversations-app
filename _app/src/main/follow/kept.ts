// What Pigeon replaced or removed in your projects, kept for 30 days in its own folder (locked
// files stay locked there). Nothing in a project is ever changed before its copy is whole here.

import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { hashOf } from "./classify";

const DAYS = 30 * 24 * 60 * 60_000;
export interface KeptCopy {
  id: string;
  project: string;
  path: string;
  at: string;
  why: "changed" | "removed";
  size: number;
  locked: boolean;
}

export class Kept {
  constructor(
    private dir: string,
    private lock: { sealHere(b: Buffer, belongs: string): Buffer; openHere(b: Buffer, belongs: string): Buffer },
  ) {}

  /** Copies the file as it is now. A big one is moved by the caller instead (`move`): there may be no room for two. */
  async copy(project: string, file: string, rel: string, why: KeptCopy["why"], locked: boolean, hash: string, move = false): Promise<string> {
    const id = `${Date.now()}-${randomUUID().slice(0, 8)}`;
    const at = path.join(this.dir, id);
    fs.mkdirSync(at, { recursive: true });
    const size = fs.statSync(file).size;
    const to = path.join(at, "file");
    if (move) {
      // (Another disk: copied, then the first one goes.)
      try {
        await fs.promises.rename(file, to);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
        await fs.promises.copyFile(file, to);
        await fs.promises.rm(file, { force: true });
      }
    } else {
      const b = await fs.promises.readFile(file);
      if (hashOf(b) !== hash) throw new Error("It changed meanwhile.");
      await whole(to, locked ? this.lock.sealHere(b, `kept|${id}`) : b);
    }
    const note: KeptCopy = { id, project, path: rel, at: new Date().toISOString(), why, size, locked: locked && !move };
    await whole(path.join(at, "about.json"), Buffer.from(JSON.stringify(note)));
    return id;
  }

  /** Not needed after all: what it was a copy of is still in its place. */
  drop(id: string) {
    fs.rmSync(path.join(this.dir, id), { recursive: true, force: true });
  }

  list(project?: string): KeptCopy[] {
    let ids: string[] = [];
    try {
      ids = fs.readdirSync(this.dir);
    } catch {}
    return ids
      .flatMap((id) => {
        try {
          const n = JSON.parse(fs.readFileSync(path.join(this.dir, id, "about.json"), "utf8")) as KeptCopy;
          return n.id === id && (!project || n.project === project) ? [n] : [];
        } catch {
          return [];
        }
      })
      .sort((a, b) => (a.at < b.at ? 1 : -1));
  }

  /** Puts one back at `to`, where nothing is now. */
  async putBack(id: string, to: string): Promise<void> {
    const n = this.list().find((k) => k.id === id);
    if (!n) throw new Error("That copy isn’t there any more.");
    fs.mkdirSync(path.dirname(to), { recursive: true });
    const from = path.join(this.dir, id, "file");
    if (!n.locked) return fs.promises.copyFile(from, to, fs.constants.COPYFILE_EXCL);
    const b = this.lock.openHere(await fs.promises.readFile(from), `kept|${id}`);
    await fs.promises.writeFile(to, b, { flag: "wx", mode: 0o600 });
  }

  clear(now = Date.now()): number {
    let n = 0;
    let ids: string[] = [];
    try {
      ids = fs.readdirSync(this.dir);
    } catch {}
    for (const id of ids) {
      const at = Number(id.split("-")[0]);
      if (!/^\d{13}-[0-9a-f]{8}$/.test(id) || !(now - at > DAYS)) continue;
      fs.rmSync(path.join(this.dir, id), { recursive: true, force: true });
      n++;
    }
    return n;
  }
}

/** Written whole, on the disk for certain, then put in its place in one step. */
export async function whole(to: string, b: Buffer, mode?: number): Promise<void> {
  const tmp = path.join(path.dirname(to), `.pigeon-${randomUUID().slice(0, 12)}`);
  try {
    const f = await fs.promises.open(tmp, "wx", mode);
    try {
      await f.writeFile(b);
      await f.sync();
    } finally {
      await f.close();
    }
    await rename(tmp, to);
  } finally {
    await fs.promises.rm(tmp, { force: true }).catch(() => {});
  }
}
export async function rename(from: string, to: string): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      return await fs.promises.rename(from, to);
    } catch (e) {
      // (A virus scanner, or a program that has it open for a moment.)
      if (i >= 12 || !["EPERM", "EBUSY", "EACCES"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e;
      await new Promise((r) => setTimeout(r, 60 * (i + 1)));
    }
  }
}
