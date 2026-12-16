// Automations (Figma A1/A2): a prompt that runs on a schedule, on one PC, while Conversations is
// open there (or in the tray). Each run is a chat of its own, on any model, in the project or
// in its own copy. A run that needs your OK pauses and tells you; a run missed because the
// app or the PC was off is noted as skipped, not run late (unless only a few minutes late).

import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Automation, AutomationRun, ChatStatus } from "../../shared/types";
import { lastDue, nextRun } from "../../shared/schedule";

export interface RunnerDeps {
  file: string;
  machine: () => string;
  now?: () => Date;
  /** Starts the run's chat. */
  start: (a: Automation) => Promise<{ ok: boolean; conversationId?: string; err?: string }>;
  status: (conversationId: string) => ChatStatus | null;
  /** The reply's last line, for the run's summary. */
  summary: (conversationId: string) => string | null;
  /** Files changed in its own copy, when it has one. */
  files: (conversationId: string) => Promise<number | null>;
  notify: (title: string, body: string, conversationId: string | null) => void;
  changed: () => void;
  log: (text: string) => void;
}

interface Stored {
  automations: Automation[];
  runs: AutomationRun[];
}

/** A run a few minutes late (the PC just woke) still runs; older ones are noted as skipped. */
export const LATE_OK_MS = 10 * 60_000;
const KEEP_RUNS = 300;
const BUSY = new Set(["starting", "thinking", "running-tool", "writing", "waiting-approval"]);

export class AutomationRunner {
  private data: Stored;
  private timer: NodeJS.Timeout | null = null;
  /** Runs whose chat has been seen working (an idle status before that is the start, not the end). */
  private seenBusy = new Set<string>();
  /** Approvals already told about, by request id. */
  private told = new Set<string>();
  private finishing = new Map<string, NodeJS.Timeout>();

  constructor(private d: RunnerDeps) {
    this.data = this.load();
  }

  private now() {
    return this.d.now?.() ?? new Date();
  }

  private load(): Stored {
    try {
      const v = JSON.parse(fs.readFileSync(this.d.file, "utf8"));
      return { automations: Array.isArray(v.automations) ? v.automations : [], runs: Array.isArray(v.runs) ? v.runs : [] };
    } catch {
      return { automations: [], runs: [] };
    }
  }

  private save() {
    this.data.runs = this.data.runs.slice(-KEEP_RUNS);
    try {
      fs.mkdirSync(path.dirname(this.d.file), { recursive: true });
      const tmp = `${this.d.file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
      fs.renameSync(tmp, this.d.file);
    } catch (e) {
      this.d.log(`couldn't save the automations: ${(e as Error).message}`);
    }
    this.d.changed();
  }

  // ------------------------------------------------------------ the list

  list(): { automations: Automation[]; runs: AutomationRun[] } {
    return { automations: this.data.automations, runs: this.data.runs };
  }

  get(id: string) {
    return this.data.automations.find((a) => a.id === id) ?? null;
  }

  create(a: Omit<Automation, "id" | "createdAt" | "lastAt" | "machine"> & { machine?: string }): Automation {
    const made: Automation = { ...a, id: randomUUID(), machine: a.machine ?? this.d.machine(), createdAt: this.now().toISOString(), lastAt: null };
    this.data.automations.push(made);
    this.save();
    return made;
  }

  update(id: string, patch: Partial<Omit<Automation, "id" | "createdAt">>): Automation | null {
    const a = this.get(id);
    if (!a) return null;
    Object.assign(a, patch);
    // A new schedule counts from now: no run is "missed" by changing it.
    if (patch.schedule) a.lastAt = this.now().toISOString();
    this.save();
    return a;
  }

  remove(id: string) {
    this.data.automations = this.data.automations.filter((a) => a.id !== id);
    this.data.runs = this.data.runs.filter((r) => r.automationId !== id);
    this.save();
  }

  markReviewed(runId: string) {
    const r = this.data.runs.find((x) => x.id === runId);
    if (r && !r.reviewed) {
      r.reviewed = true;
      this.save();
    }
  }

  /** When it runs next on this PC (null: paused, or another PC's). */
  next(a: Automation): Date | null {
    if (a.paused || a.machine !== this.d.machine()) return null;
    return nextRun(a.schedule, new Date(a.lastAt ?? a.createdAt));
  }

  // ------------------------------------------------------------ the clock

  start(everyMs = 30_000) {
    this.stop();
    this.tick();
    this.timer = setInterval(() => this.tick(), everyMs);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Runs what is due now; notes as skipped what was due while the app was closed. */
  tick() {
    const now = this.now();
    for (const a of this.data.automations) {
      if (a.paused || a.machine !== this.d.machine()) continue;
      const since = new Date(a.lastAt ?? a.createdAt);
      const due = lastDue(a.schedule, new Date(since.getTime() + 1), now);
      if (!due) continue;
      a.lastAt = due.toISOString();
      if (now.getTime() - due.getTime() > LATE_OK_MS) {
        this.data.runs.push({ id: randomUUID(), automationId: a.id, at: due.toISOString(), endedAt: due.toISOString(), conversationId: null, state: "skipped", summary: `Skipped: ${this.d.machine()} was off`, files: null, durationMs: null, switchedTo: null, reviewed: true });
        this.d.log(`${a.name}: the ${due.toISOString()} run was missed (the app was closed)`);
        this.save();
      } else void this.run(a, due);
    }
  }

  /** Starts a run now (Run now, Test run, or its time came). */
  async run(a: Automation, at = this.now()): Promise<AutomationRun | { err: string }> {
    if (this.data.runs.some((r) => r.automationId === a.id && (r.state === "running" || r.state === "waiting"))) return { err: "It is running already." };
    const run: AutomationRun = { id: randomUUID(), automationId: a.id, at: at.toISOString(), endedAt: null, conversationId: null, state: "running", summary: null, files: null, durationMs: null, switchedTo: null, reviewed: false };
    this.data.runs.push(run);
    this.save();
    const r = await this.d.start(a).catch((e: Error) => ({ ok: false, err: e.message, conversationId: undefined }));
    if (!r.ok || !r.conversationId) {
      Object.assign(run, { state: "failed", endedAt: this.now().toISOString(), summary: `Didn't start: ${r.err ?? "unknown"}` });
      this.save();
      if (a.tellMe !== "never") this.d.notify(`${a.name} didn't start`, r.err ?? "", null);
      return run;
    }
    run.conversationId = r.conversationId;
    this.d.log(`${a.name}: run started (${r.conversationId.slice(0, 8)})`);
    this.save();
    return run;
  }

  private runFor(conversationId: string) {
    return this.data.runs.find((r) => r.conversationId === conversationId && (r.state === "running" || r.state === "waiting")) ?? null;
  }

  /** The run's chat moved to the other company at a usage limit. */
  switched(conversationId: string, model: string) {
    const r = this.runFor(conversationId);
    if (!r) return;
    r.switchedTo = model;
    this.save();
  }

  /** Every chat's status: a run's chat working, waiting for you, or finished. */
  onStatus(conversationId: string, s: ChatStatus) {
    const run = this.runFor(conversationId);
    if (!run) return;
    const a = this.get(run.automationId);
    if (BUSY.has(s.state)) {
      this.seenBusy.add(run.id);
      const t = this.finishing.get(run.id);
      if (t) clearTimeout(t);
      this.finishing.delete(run.id);
    }
    if (s.permission) {
      // Nobody may be watching: it pauses and tells you, once per request.
      if (run.state !== "waiting") {
        run.state = "waiting";
        this.save();
      }
      if (!this.told.has(s.permission.requestId)) {
        this.told.add(s.permission.requestId);
        if (a?.tellMe !== "never") this.d.notify(`${a?.name ?? "An automation"} needs your OK`, s.permission.title ?? "It is waiting for you to allow or deny something.", conversationId);
      }
      return;
    }
    if (run.state === "waiting") {
      run.state = "running";
      this.save();
    }
    if (!this.seenBusy.has(run.id) || (s.state !== "idle" && s.state !== "error")) return;
    // A limit may move the chat to the other company in a moment: give it that moment.
    const wait = s.state === "error" && s.error?.kind === "limit" ? 8000 : 0;
    const t = setTimeout(() => void this.finish(run, conversationId), wait);
    this.finishing.set(run.id, t);
  }

  private async finish(run: AutomationRun, conversationId: string) {
    this.finishing.delete(run.id);
    const s = this.d.status(conversationId);
    if (s && (BUSY.has(s.state) || s.permission)) return;
    if (run.state !== "running" && run.state !== "waiting") return;
    const a = this.get(run.automationId);
    const failed = s?.state === "error";
    run.state = failed ? "failed" : "done";
    run.endedAt = this.now().toISOString();
    run.durationMs = Date.parse(run.endedAt) - Date.parse(run.at);
    run.files = await this.d.files(conversationId).catch(() => null);
    const said = this.d.summary(conversationId);
    run.summary = failed ? `Stopped: ${s?.error?.title ?? "an error"}` : said ? said.slice(0, 160) : "Done";
    this.seenBusy.delete(run.id);
    this.save();
    this.d.log(`${a?.name ?? run.automationId}: run ${run.state}`);
    if (a && (a.tellMe === "always" || (failed && a.tellMe !== "never"))) this.d.notify(failed ? `${a.name} stopped` : `${a.name} is done`, run.summary ?? "", conversationId);
  }
}
