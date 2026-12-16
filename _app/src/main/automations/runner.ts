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
  /** Runs may start (the welcome is finished); false holds them, and they are noted as skipped once late. */
  ready?: () => boolean;
  /** How long to let the transcript settle before reading the summary. */
  settleMs?: number;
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
  /** Chats seen working before a run knew its chat's id (its first statuses come first). */
  private busyEarly = new Set<string>();
  /** A move to the other company at a usage limit, under way for a run's chat. */
  private switching = new Map<string, Promise<unknown>>();

  constructor(private d: RunnerDeps) {
    this.data = this.load();
  }

  private now() {
    return this.d.now?.() ?? new Date();
  }

  private load(): Stored {
    try {
      const v = JSON.parse(fs.readFileSync(this.d.file, "utf8"));
      const runs: AutomationRun[] = Array.isArray(v.runs) ? v.runs : [];
      // Runs the app was closed during can't still be going: they stopped there.
      for (const r of runs)
        if (r.state === "running" || r.state === "waiting") Object.assign(r, { state: "failed", endedAt: r.endedAt ?? new Date().toISOString(), summary: "Stopped: the app closed during the run" });
      return { automations: Array.isArray(v.automations) ? v.automations : [], runs };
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
    if (this.d.ready && !this.d.ready()) return;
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
      } else
        void this.run(a, due).then((r) => {
          // Its last run is still going: this one is noted, not lost without a word.
          if ("err" in r) {
            this.data.runs.push({ id: randomUUID(), automationId: a.id, at: due.toISOString(), endedAt: due.toISOString(), conversationId: null, state: "skipped", summary: "Skipped: the last run was still going", files: null, durationMs: null, switchedTo: null, reviewed: true });
            this.save();
          }
        });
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
    // The chat's first statuses can come before its id is known: if it was seen working, its turn
    // has started (and may be over already).
    if (this.busyEarly.delete(r.conversationId)) this.seenBusy.add(run.id);
    const now = this.d.status(r.conversationId);
    if (now) this.onStatus(r.conversationId, now);
    return run;
  }

  private runFor(conversationId: string) {
    return this.data.runs.find((r) => r.conversationId === conversationId && (r.state === "running" || r.state === "waiting")) ?? null;
  }

  /** A run's chat stopped at a usage limit and may move to the other company: the run waits for that. */
  switchPending(conversationId: string, done: Promise<unknown>) {
    if (!this.runFor(conversationId)) return;
    // At most a minute: a move that never ends doesn't leave the run going forever.
    const p = Promise.race([done.catch(() => {}), new Promise((ok) => setTimeout(ok, 60_000).unref?.())]).finally(() => this.switching.delete(conversationId));
    this.switching.set(conversationId, p);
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
    if (!run) {
      // Perhaps a run's chat whose id isn't known yet: remembered for a moment (the newest few).
      if (conversationId && BUSY.has(s.state) && this.data.runs.some((r) => r.state === "running" && !r.conversationId)) {
        this.busyEarly.add(conversationId);
        if (this.busyEarly.size > 20) this.busyEarly.delete(this.busyEarly.values().next().value!);
      }
      return;
    }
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
    // A limit may move the chat to the other company: the run waits for that move to settle.
    const atLimit = s.state === "error" && s.error?.kind === "limit";
    const t = setTimeout(
      () => {
        const moving = this.switching.get(conversationId);
        if (moving) void moving.then(() => this.finish(run, conversationId));
        else void this.finish(run, conversationId);
      },
      atLimit ? 1500 : 0,
    );
    this.finishing.set(run.id, t);
  }

  private async finish(run: AutomationRun, conversationId: string) {
    this.finishing.delete(run.id);
    if (run.state !== "running" && run.state !== "waiting") return;
    // Claude Code may still be writing the last reply to the transcript.
    await new Promise((ok) => setTimeout(ok, this.d.settleMs ?? 600));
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
