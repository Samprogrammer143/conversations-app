// What this PC knows about "Keep your projects on every PC?" (Figma K1): your answer, and which
// projects' files you asked for from here (F1 to F3). In a file of this PC's own: another PC may
// have another answer.

import fs from "node:fs";
import path from "node:path";

export interface Everyday {
  /** Asked once. yes: new projects follow you by themselves. */
  answer: "yes" | "no" | null;
  /** Those you left unticked: never added by themselves. */
  left: string[];
  /** Very big ones you were told about. */
  told: string[];
  /** Were here with their files once: gone since, they don't come back by themselves. */
  had: string[];
  /** Asked of the PC that has them, and when that was last written down for it. */
  asked: Record<string, string>;
  /** Just here, until your next message there. */
  came: Record<string, { files: number; pc: string | null }>;
}

const texts = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const map = <T>(v: unknown, ok: (x: any) => x is T) => Object.fromEntries(Object.entries(v && typeof v === "object" ? v : {}).filter((e): e is [string, T] => ok(e[1])));

export class EverydayFile {
  private now: Everyday | null = null;
  constructor(private file: string) {}
  get(): Everyday {
    if (this.now) return this.now;
    let v: Partial<Record<keyof Everyday, unknown>> = {};
    try {
      v = JSON.parse(fs.readFileSync(this.file, "utf8")) ?? {};
    } catch {}
    return (this.now = {
      answer: v.answer === "yes" || v.answer === "no" ? v.answer : null,
      left: texts(v.left),
      told: texts(v.told),
      had: texts(v.had),
      asked: map(v.asked, (x): x is string => typeof x === "string"),
      came: map(v.came, (x): x is { files: number; pc: string | null } => typeof x?.files === "number"),
    });
  }
  set(change: Partial<Everyday>) {
    this.now = { ...this.get(), ...change };
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.now));
    fs.renameSync(tmp, this.file);
  }
}

/** More than this is asked about first: hours of upload, and more than GitHub is made for. */
export const hugeProject = (s: { files: number; bytes: number }) => s.bytes > 2e9 || s.files > 20_000;
