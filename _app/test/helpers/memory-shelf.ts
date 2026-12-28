// The sealed store as a test has it: in memory, with the same rules (all or none, by revision).
import type { Shelf, ShelfEntry } from "../../src/main/setup/shelf";

export class MemoryShelf implements Shelf {
  kinds = new Map<string, Map<string, ShelfEntry>>();
  now: Awaited<ReturnType<Shelf["state"]>> = "ready";
  /** Runs just before a write is looked at (another PC writing at the same moment). */
  before: (() => void) | null = null;
  writes = 0;
  constructor(public pc = "Home PC") {}
  /** The same store, from another PC. */
  from(pc: string): MemoryShelf {
    const s = new MemoryShelf(pc);
    s.kinds = this.kinds;
    return s;
  }
  state = async () => this.now;
  read = async (kind: string) => new Map([...(this.kinds.get(kind) ?? [])].map(([k, e]) => [k, structuredClone(e)]));
  write: Shelf["write"] = async (changes) => {
    this.before?.();
    const conflict = changes.filter((c) => (this.kinds.get(c.kind)?.get(c.id)?.rev ?? 0) !== c.expect).map((c) => c.id);
    if (conflict.length) return { ok: false, conflict, err: "changed" };
    this.writes++;
    for (const c of changes) {
      const m = this.kinds.get(c.kind) ?? new Map<string, ShelfEntry>();
      this.kinds.set(c.kind, m);
      if (c.value === null) m.delete(c.id);
      // (Through JSON, as the real one.)
      else m.set(c.id, { value: JSON.parse(JSON.stringify(c.value)), rev: c.expect + 1, pc: this.pc, at: new Date().toISOString() });
    }
    return { ok: true };
  };
}
