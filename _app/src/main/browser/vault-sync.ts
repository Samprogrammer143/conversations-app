// Keeps this workspace's saved passwords in step with its other PCs (Figma B13 to B16), through
// the sync engine's _browser folder: a sync now and then (and soon after a save or a removal),
// a PC asking to be let in, approving one, and the recovery phrase. Only sealed and signed files
// ever go to the engine (vault.ts makes them); this only moves them and says where things stand.

import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { runEngineSerial } from "../sync/engine-bridge";
import { log } from "../log";
import { CLOCK_WRONG_MS } from "./clock";
import type { Change, Files, JoinState, SyncStatus, Vault } from "./vault";

export type PasswordStatus = SyncStatus & {
  offline: boolean;
  at: string | null;
  error?: string;
  join?: JoinState | null;
  recoveryOk?: boolean | null;
  /** This PC's clock is wrong by this much (GitHub's time less its own, in ms), which keeps PCs from letting each other in. */
  clockOff?: number;
};

const EVERY_MS = 5 * 60_000;
// writeBrowserFiles accepts at most this many changes, including keys and PC records.
const WRITE_LIMIT = 1000;
/** While this PC asks, one asks it, or the setup is open. */
const SOON_MS = 4000;
/** Otherwise, on a PC that could be asked. */
const QUIET_MS = 30_000;
/** Just asked: after a No, or a request that ran out, you may be about to ask again. */
const AGAIN_MS = 3 * 60_000;
const CLOCK_EVERY_MS = 60_000;

export interface PasswordSyncOptions {
  /** A cheap look at whether the shared folder changed (look.ts); without it, only the sync every few minutes. */
  look?(): Promise<string | null>;
  /** GitHub's time less this PC's (clock.ts). */
  clock?(): Promise<number | null>;
  /** Whose PC this is, in a workspace several people share. */
  person?(): string | null;
  soonMs?: number;
  quietMs?: number;
}

export class PasswordSync extends EventEmitter {
  private last: PasswordStatus = { joined: true, othersHave: false, pcs: [], requests: [], recovery: null, waiting: 0, offline: false, at: null };
  private running: Promise<PasswordStatus> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private soon: NodeJS.Timeout | null = null;
  /** Requests already told about (so each is announced once while it stands). */
  private announced = new Set<string>();
  /**
   * Taking this workspace's passwords failed (Windows Hello cancelled, or they wouldn't open): not
   * tried again by itself (each try asks Windows Hello), only when you act in Settings.
   */
  private joinHeld: string | null = null;
  /** A recovery phrase shown but not yet confirmed as written down: uploaded only then. */
  private pendingRecovery: { change: Change; dataDir: string } | null = null;

  /** Something didn't reach GitHub: the next look tries again, changed or not. */
  private unsent = false;
  /** The shared folder as it was at the last look that led to a sync. */
  private seen: string | null = null;
  private pulse: NodeJS.Timeout | null = null;
  private looking = false;
  private started = false;
  /** Windows showing the setup's screen for it (S5). */
  private watchers = 0;
  private clockAt = 0;
  private clockSaid: number | null = null;
  /** The requests last read, by PC: which one a No is for. */
  private asked = new Map<string, string>();

  constructor(
    private vault: () => Vault,
    private preferHello: () => boolean,
    private pcName: () => string,
    /** Where the workspace keeps its own files: the upload's temporary file goes there, not in the shared temp folder. */
    private dataDir: () => string,
    private more: PasswordSyncOptions = {},
  ) {
    super();
  }

  private set(s: PasswordStatus): PasswordStatus {
    if (s.requests.length) this.askedAt = Date.now();
    this.last = s;
    this.emit("status", s);
    // One just began to ask, or to be asked: looked at often from now.
    this.arm();
    return s;
  }

  /** The screen for it is open (S5): looked at every few seconds until the returned function is called. */
  watch(): () => void {
    this.watchers++;
    this.arm(0);
    let on = true;
    return () => {
      if (on) this.watchers--;
      on = false;
    };
  }

  /** Someone waits: this PC for an answer, or another one for this PC's. */
  private busy() {
    const j = this.last.join;
    return this.watchers > 0 || this.last.requests.length > 0 || (!!j && !j.declined && j.expires > Date.now());
  }

  private askedAt = -Infinity;
  private pulseAt = 0;
  private arm(ms = this.busy() || Date.now() - this.askedAt < AGAIN_MS ? (this.more.soonMs ?? SOON_MS) : (this.more.quietMs ?? QUIET_MS)) {
    if (!this.started || !this.more.look || this.looking) return;
    const at = Date.now() + ms;
    // (One sooner than that is coming already.)
    if (this.pulse && this.pulseAt <= at) return;
    if (this.pulse) clearTimeout(this.pulse);
    this.pulseAt = at;
    this.pulse = setTimeout(() => {
      this.pulse = null;
      void this.lookNow();
    }, ms);
    this.pulse.unref?.();
  }

  private async lookNow() {
    this.looking = true;
    try {
      // A PC with no passwords, and nobody waiting: nothing here could be asked of it.
      if (this.busy() || (this.last.joined && this.last.pcs.length > 0)) {
        const now = await this.more.look!().catch(() => null);
        if (now !== null && (now !== this.seen || this.unsent)) {
          const status = await this.sync();
          // Finding the change is one thing. If reading it failed, try again at the next look.
          if (!status.offline && !status.error) this.seen = now;
        } else if (this.busy()) await this.checkClock();
      }
    } finally {
      this.looking = false;
      this.arm();
    }
  }

  /** Only looked at when it could be why nothing happens. */
  private async checkClock(): Promise<number | undefined> {
    const j = this.last.join;
    const matters = (!!j && !j.declined) || (this.last.untimely ?? 0) > 0;
    if (!this.more.clock || !matters) return undefined;
    if (Date.now() - this.clockAt > CLOCK_EVERY_MS || this.clockAt > Date.now() || this.clockSaid !== null) {
      this.clockAt = Date.now();
      const off = await this.more.clock();
      if (off !== null) this.clockSaid = Math.abs(off) >= CLOCK_WRONG_MS ? off : null;
    }
    const off = this.clockSaid ?? undefined;
    if (off !== this.last.clockOff) this.set({ ...this.last, clockOff: off });
    return off;
  }

  start() {
    if (this.timer) return;
    this.started = true;
    this.timer = setInterval(() => void this.sync(), EVERY_MS);
    this.timer.unref?.();
    setTimeout(() => void this.sync(), 20_000).unref?.();
    this.arm();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.started = false;
    if (this.pulse) clearTimeout(this.pulse);
    this.pulse = null;
  }

  /** A sync in a few seconds (after a save or a removal; several close together make one). */
  schedule() {
    if (this.soon) clearTimeout(this.soon);
    this.soon = setTimeout(() => void this.sync(), 3000);
  }

  status(): PasswordStatus {
    return this.last;
  }

  private async read(): Promise<{ ok: boolean; files: Files; offline: boolean; err?: string }> {
    const r = await runEngineSerial<{ ok?: boolean; files?: Files; offline?: boolean; err?: string }>(["browser-read", "--json"], { timeoutMs: 2 * 60_000 });
    if (!r.json?.ok || !r.json.files) return { ok: false, files: {}, offline: true, err: r.json?.err ?? r.stderr.slice(0, 200) };
    const files = r.json.files;
    this.asked = new Map(Object.entries(files).flatMap(([p, v]) => {
      const id = /^requests\/(.+)\.json$/.exec(p)?.[1];
      const pub = (v as { pub?: unknown } | null)?.pub;
      return id && typeof pub === "string" ? [[id, pub] as const] : [];
    }));
    return { ok: true, files, offline: !!r.json.offline };
  }

  private async readOrThrow(): Promise<Files> {
    const r = await this.read();
    if (!r.ok) throw new Error("Can't reach this workspace's repository right now.");
    return r.files;
  }

  private async write(changes: Change[], message: string): Promise<boolean> {
    if (!changes.length) return true;
    const dir = path.join(this.dataDir(), "tmp");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `browser-${randomUUID()}.json`);
    fs.writeFileSync(file, JSON.stringify(changes), { mode: 0o600 });
    try {
      const r = await runEngineSerial<{ ok?: boolean; err?: string }>(["browser-write", "--file", file, "--message", message, "--json"], { timeoutMs: 2 * 60_000 });
      if (!r.json?.ok) log("browser", `saved passwords didn't sync: ${r.json?.err ?? r.stderr.slice(0, 200)}`);
      if (!r.json?.ok) this.unsent = true;
      return !!r.json?.ok;
    } finally {
      fs.rmSync(file, { force: true });
    }
  }

  /** One sync: this PC's request moved on (if it's asking), then saves and removals both ways. One at a time. `byYou`: you acted in Settings. */
  sync(byYou = false): Promise<PasswordStatus> {
    // You acted while a sync was already going (past the point it looks at your request): one more after it.
    if (byYou && this.running) return this.running.catch(() => undefined).then(() => this.sync(true));
    if (byYou) this.joinHeld = null;
    if (!this.running)
      this.running = this.syncNow().finally(() => {
        this.running = null;
      });
    return this.running;
  }

  private async syncNow(): Promise<PasswordStatus> {
    const workspace = this.dataDir();
    const vault = this.vault();
    if (!vault.available) return this.last;
    let r = await this.read();
    if (this.dataDir() !== workspace) return this.last;
    if (!r.ok) return this.set({ ...this.last, offline: true, error: r.err });
    this.unsent = false;
    try {
      let step: Awaited<ReturnType<Vault["joinStep"]>> = { changes: [], state: vault.joinStatus(), joined: false };
      if (!this.joinHeld) {
        try {
          step = await vault.joinStep(r.files, this.preferHello());
        } catch (e) {
          this.joinHeld = (e as Error).message;
          log("browser", `saved passwords: taking them failed (${this.joinHeld}); not tried again until you do in Settings`);
          return this.set({ ...this.last, error: `${this.joinHeld} Ask again in Settings > PCs & phones to try once more.` });
        }
      }
      if (this.dataDir() !== workspace) return this.last;
      if (step.changes.length) {
        const label = step.joined ? "this PC let in" : step.changes.some((c) => c.path.startsWith("reveals/")) ? "this PC's half of the four words" : "a PC asks for the saved passwords";
        await this.write(step.changes, label);
        if (this.dataDir() !== workspace) return this.last;
        r = await this.read();
        if (this.dataDir() !== workspace) return this.last;
        // (Its own request seen there now: gone later, somebody said no.)
        if (!step.joined && r.ok) {
          step = await vault.joinStep(r.files, this.preferHello());
          if (this.dataDir() !== workspace) return this.last;
          if (step.joined) await this.write(step.changes, "this PC let in");
        }
      }
      if (this.dataDir() !== workspace) return this.last;
      let m = vault.merge(r.files, this.pcName());
      let ok = true;
      // Reconcile again after each full write. Another PC can remove an entry
      // or change the workspace keys between writes. A failed write or restart
      // resumes from the files already there, without a separate progress file.
      const maxWrites = Math.ceil(m.changes.length / WRITE_LIMIT);
      for (let i = 0; m.changes.length; i++) {
        if (i >= maxWrites) {
          this.unsent = true;
          ok = false;
          break;
        }
        ok = await this.write(m.changes.slice(0, WRITE_LIMIT), "saved passwords");
        if (this.dataDir() !== workspace) return this.last;
        if (!ok || m.changes.length <= WRITE_LIMIT) break;
        r = await this.read();
        if (this.dataDir() !== workspace) return this.last;
        if (!r.ok || r.offline) {
          this.unsent = true;
          ok = false;
          break;
        }
        m = vault.merge(r.files, this.pcName());
      }
      const standing = new Set(m.status.requests.map((q) => q.pcId));
      for (const id of this.announced) if (!standing.has(id)) this.announced.delete(id);
      for (const q of m.status.requests) {
        if (this.announced.has(q.pcId)) continue;
        this.announced.add(q.pcId);
        this.emit("request", q);
      }
      if (m.status.tampered) log("browser", "saved passwords: the keys in the repository aren't this PC's; nothing synced");
      if (step.joined) this.emit("joined");
      this.set({ ...m.status, join: step.state, recoveryOk: vault.recoveryOk(r.files), offline: r.offline || !ok, at: new Date().toISOString(), ...(this.last.clockOff !== undefined ? { clockOff: this.last.clockOff } : {}) });
      await this.checkClock();
      if (!this.last.join && !this.last.untimely && this.last.clockOff !== undefined) this.set({ ...this.last, clockOff: undefined });
      return this.last;
    } catch (e) {
      log("browser", `saved passwords sync: ${(e as Error).message}`);
      return this.set({ ...this.last, error: (e as Error).message });
    }
  }

  /** This PC asks to be let in (B13): its request goes up; the code shows once a PC with the passwords answers. */
  async join(): Promise<PasswordStatus> {
    const ask = this.vault().joinRequest(this.pcName(), this.more.person?.() ?? null);
    // Waiting from now on, whether or not it gets there at once: the looks send it again.
    this.set({ ...this.last, join: ask.state });
    if (ask.changes.length && !(await this.write(ask.changes, "a PC asks for the saved passwords"))) throw new Error("Can't reach this workspace's repository right now.");
    return this.sync(true);
  }

  /** This PC stops asking (the words were different, or you left it for later). */
  async withdraw(): Promise<PasswordStatus> {
    const changes = this.vault().withdraw();
    this.set({ ...this.last, join: null });
    if (changes.length) await this.write(changes, "a PC no longer asks for the saved passwords");
    return this.sync(true);
  }

  /** Someone replaced the workspace's keys in the repository: this PC's go back (Settings, on the warning). */
  async republish(): Promise<PasswordStatus> {
    const changes = this.vault().republishKeys();
    if (!changes.length) throw new Error("This PC has no keys of its own to put back.");
    if (!(await this.write(changes, "this workspace's password keys put back"))) throw new Error("Can't reach this workspace's repository right now.");
    return this.sync();
  }

  /** You've checked: the other PC shows the same code. Its grant is taken once it comes. */
  async confirmJoin(code: string): Promise<PasswordStatus> {
    this.vault().confirmJoin(code);
    return this.sync(true);
  }

  /** This PC answers a PC that asks (on opening its card): both PCs show a code once its number is in. */
  async answer(pcId: string): Promise<PasswordStatus> {
    const files = await this.readOrThrow();
    if (!(await this.write(this.vault().answer(pcId, files, this.pcName()), "answered a PC asking for the saved passwords"))) throw new Error("Can't reach this workspace's repository right now. Try again.");
    return this.sync();
  }

  /** Lets a PC in that shows the same code (B14). Windows Hello asks first. */
  async approve(pcId: string, code: string): Promise<PasswordStatus> {
    const files = await this.readOrThrow();
    if (!(await this.write(await this.vault().approve(pcId, code, files), "another PC let in"))) throw new Error("The approval couldn't reach the repository. Try again.");
    return this.sync();
  }

  /** Takes another PC off (Settings > PCs & phones): it drops its copy of the passwords and keys. */
  async drop(name: string): Promise<void> {
    if (!(await this.write(this.vault().drop(name, await this.readOrThrow()), "a PC taken off"))) throw new Error("Can't reach this workspace's repository right now. Try again.");
  }

  async decline(pcId: string): Promise<PasswordStatus> {
    await this.write(this.vault().decline(pcId, this.asked.get(pcId) ?? null), "a request declined");
    return this.sync();
  }

  /** A new recovery phrase (B15): shown once; uploaded only once you say you've written it down. */
  async newRecovery(): Promise<string[]> {
    const files = await this.readOrThrow();
    const made = await this.vault().newRecovery(files, this.pcName());
    this.pendingRecovery = { change: made.change, dataDir: this.dataDir() };
    return made.words;
  }

  async confirmRecovery(): Promise<PasswordStatus> {
    const pending = this.pendingRecovery;
    this.pendingRecovery = null;
    // Made for another workspace (the window switched meanwhile): not kept here.
    if (!pending || pending.dataDir !== this.dataDir()) throw new Error("There's no new recovery phrase to keep. Make one again.");
    if (!(await this.write([pending.change], "recovery phrase set"))) throw new Error("The recovery phrase couldn't be saved to the repository. Try again.");
    return this.sync();
  }

  cancelRecovery() {
    this.pendingRecovery = null;
  }

  /** Lets this PC in with the recovery phrase (B16). */
  async useRecovery(text: string): Promise<PasswordStatus> {
    const files = await this.readOrThrow();
    await this.write(await this.vault().useRecovery(text, files, this.preferHello()), "this PC let in with the recovery phrase");
    return this.sync();
  }
}
