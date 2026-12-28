// Your automations on your other PCs, to look at: each PC writes down its own (and their last runs)
// in the workspace, the way Percy's memory and your apps go (percy/sync.ts). An automation still
// runs, and is changed, on its own PC only. In a workspace shared with other people nothing leaves.

import { nextRun } from "../../shared/schedule";
import type { Automation, AutomationRun } from "../../shared/types";
import { Store } from "../../percy/store";
import { PercyFiles, type FilesDeps } from "../percy/sync";

const RUNS = 5;
interface Told {
  a: Automation;
  runs: AutomationRun[];
}
const good = (v: unknown): v is Told => {
  const t = v as Told | null;
  return !!t && typeof t === "object" && !!t.a && typeof t.a.id === "string" && typeof t.a.name === "string" && typeof t.a.prompt === "string" && typeof t.a.machine === "string" && !!t.a.schedule && Array.isArray(t.runs);
};

export class SharedAutomations {
  private files: PercyFiles;
  private store: Store;

  constructor(
    d: FilesDeps & { now?: () => number },
    private own: () => { automations: Automation[]; runs: AutomationRun[] },
    private changed: () => void,
  ) {
    this.files = new PercyFiles(d, () => this.store.file(), "automations");
    this.store = new Store(this.files.own(), d.now ?? Date.now);
    this.store.see(this.files.others() ?? []);
    this.tell();
    this.files.catchUp();
  }
  /** What the sync brought from the other PCs. */
  look() {
    this.files.scrub();
    const others = this.files.others();
    if (others && this.store.see(others)) this.changed();
  }
  stop() {
    this.files.stop();
  }
  /** This PC's own have changed: written down for the others (only what is different). */
  tell() {
    const { automations, runs } = this.own();
    const mine = this.store.file().entries;
    let some = false;
    const put = (key: string, v: unknown) => {
      if (JSON.stringify(mine[key]?.v ?? null) === JSON.stringify(v)) return;
      this.store.set(key, v);
      some = true;
    };
    for (const a of automations) put(`auto:${a.id}`, { a, runs: runs.filter((r) => r.automationId === a.id).slice(-RUNS) } satisfies Told);
    for (const key of Object.keys(mine)) if (key.startsWith("auto:") && !automations.some((a) => key === `auto:${a.id}`)) put(key, null);
    if (!some) return;
    this.files.save();
    this.files.dirty(false);
  }
  /** The other PCs', each marked as away, with when it runs next there. */
  others(now = new Date()): { automations: Automation[]; runs: AutomationRun[]; next: Record<string, string | null> } {
    const mine = new Set(this.own().automations.map((a) => a.id));
    const out = { automations: [] as Automation[], runs: [] as AutomationRun[], next: {} as Record<string, string | null> };
    for (const t of this.store.all<unknown>("auto")) {
      if (!good(t) || mine.has(t.a.id)) continue;
      out.automations.push({ ...t.a, away: true });
      out.runs.push(...t.runs);
      out.next[t.a.id] = t.a.paused ? null : (nextRun(t.a.schedule, now)?.toISOString() ?? null);
    }
    return out;
  }
}
