// Percy's memory: records by key, of which the latest change wins, whichever PC made it. Each PC
// writes only its own file; reading them all together gives the same answer everywhere.

export interface Entry {
  at: number;
  v: unknown;
}
export interface PcFile {
  v: 1;
  pc: string;
  name: string;
  entries: Record<string, Entry>;
}
const DAY = 86_400_000;
/** How long each kind of record is kept (by its prefix). */
const KEEP: Record<string, number> = { awayEnd: 60 * DAY, msg: 60 * DAY, rx: 60 * DAY, act: 60 * DAY, log: 60 * DAY, job: 14 * DAY, fix: 7 * DAY, said: 14 * DAY, use: 40 * DAY, talk: 400 * DAY, day: 14 * DAY, read: 60 * DAY, origin: 14 * DAY, needs: 60 * DAY, jdg: 30 * DAY, ahead: 2 * DAY, obs: 60 * DAY, home: 3 * DAY, here: 21 * DAY, mind: 14 * DAY, eye: 90 * DAY, list: 30 * DAY, word: 60 * DAY, hold: DAY };
/** A removal must outlive every copy of what it removed. */
const REMOVED = 90 * DAY;

export function cleanPcFile(v: unknown): PcFile | null {
  const o = v as PcFile | null;
  if (!o || typeof o !== "object" || o.v !== 1 || typeof o.pc !== "string" || !o.entries || typeof o.entries !== "object") return null;
  const entries: Record<string, Entry> = Object.create(null);
  for (const [k, e] of Object.entries(o.entries)) if (e && typeof e === "object" && Number.isFinite(e.at) && "v" in e) entries[k] = { at: e.at, v: e.v };
  return { v: 1, pc: o.pc, name: String(o.name ?? o.pc), entries };
}

export class Store {
  private others = new Map<string, PcFile>();
  /** The winners, by key. */
  private view = new Map<string, Entry & { pc: string }>();
  changed: () => void = () => {};

  constructor(
    readonly own: PcFile,
    private now: () => number,
  ) {
    this.own.entries = Object.assign(Object.create(null), own.entries);
    this.rebuild();
  }

  private wins(a: Entry & { pc: string }, b: (Entry & { pc: string }) | undefined) {
    return !b || a.at > b.at || (a.at === b.at && a.pc > b.pc);
  }
  private rebuild() {
    this.view.clear();
    // A clock far ahead mustn't win for ever.
    const latest = this.now() + 10 * 60_000;
    for (const f of [this.own, ...this.others.values()])
      for (const [k, e] of Object.entries(f.entries)) {
        const x = { at: Math.min(e.at, latest), v: e.v, pc: f.pc };
        if (this.wins(x, this.view.get(k))) this.view.set(k, x);
      }
  }

  /** The other PCs' files as they are now. Returns whether anything changed. */
  see(files: PcFile[]): boolean {
    const before = JSON.stringify([...this.others.values()]);
    this.others = new Map(files.filter((f) => f.pc !== this.own.pc).map((f) => [f.pc, f]));
    if (JSON.stringify([...this.others.values()]) === before) return false;
    this.rebuild();
    this.changed();
    return true;
  }

  /** Which PC wrote what counts now. */
  by(key: string): string | null {
    return this.view.get(key)?.pc ?? null;
  }
  /** Other PCs have (had) him, too. */
  get several() {
    return this.others.size > 0;
  }

  /** A PC's own name. */
  nameOf(pc: string): string {
    return (pc === this.own.pc ? this.own.name : this.others.get(pc)?.name) ?? pc;
  }

  get<T>(key: string): T | null {
    return ((this.view.get(key)?.v as T | undefined) ?? null) as T | null;
  }
  at(key: string): number | null {
    return this.view.get(key)?.at ?? null;
  }
  all<T>(prefix: string): T[] {
    const out: T[] = [];
    for (const [k, e] of this.view) if (k.startsWith(`${prefix}:`) && e.v !== null) out.push(e.v as T);
    return out;
  }
  keys(prefix: string): string[] {
    return [...this.view].filter(([k, e]) => k.startsWith(`${prefix}:`) && e.v !== null).map(([k]) => k.slice(prefix.length + 1));
  }

  set(key: string, v: unknown) {
    const cur = this.view.get(key);
    if (cur && JSON.stringify(cur.v) === JSON.stringify(v)) return;
    // Always after what it replaces, also when another PC's clock is ahead.
    const e = { at: Math.max(this.now(), (cur?.at ?? 0) + 1), v };
    this.own.entries[key] = e;
    this.view.set(key, { ...e, pc: this.own.pc });
    this.changed();
  }
  patch<T extends object>(key: string, change: Partial<T>): T | null {
    const cur = this.get<T>(key);
    if (!cur) return null;
    const next = { ...cur, ...change };
    this.set(key, next);
    return next;
  }

  /** What this PC writes: its own changes that still count. */
  file(): PcFile {
    const now = this.now();
    for (const [k, e] of Object.entries(this.own.entries)) {
      const keep = e.v === null ? REMOVED : KEEP[k.split(":")[0]];
      if (this.view.get(k)?.pc !== this.own.pc || (keep && now - e.at > keep)) delete this.own.entries[k];
    }
    this.rebuild();
    return this.own;
  }
}
