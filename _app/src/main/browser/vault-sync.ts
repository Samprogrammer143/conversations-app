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
import type { Change, Files, JoinState, SyncStatus, Vault } from "./vault";

export type PasswordStatus = SyncStatus & { offline: boolean; at: string | null; error?: string; join?: JoinState | null; recoveryOk?: boolean | null };

const EVERY_MS = 5 * 60_000;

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

  constructor(
    private vault: () => Vault,
    private preferHello: () => boolean,
    private pcName: () => string,
    /** Where the workspace keeps its own files: the upload's temporary file goes there, not in the shared temp folder. */
    private dataDir: () => string,
  ) {
    super();
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.sync(), EVERY_MS);
    this.timer.unref?.();
    setTimeout(() => void this.sync(), 20_000).unref?.();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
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
    return { ok: true, files: r.json.files, offline: !!r.json.offline };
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
    const vault = this.vault();
    if (!vault.available) return this.last;
    let r = await this.read();
    if (!r.ok) return (this.last = { ...this.last, offline: true, error: r.err });
    try {
      let step: Awaited<ReturnType<Vault["joinStep"]>> = { changes: [], state: vault.joinStatus(), joined: false };
      if (!this.joinHeld) {
        try {
          step = await vault.joinStep(r.files, this.preferHello());
        } catch (e) {
          this.joinHeld = (e as Error).message;
          log("browser", `saved passwords: taking them failed (${this.joinHeld}); not tried again until you do in Settings`);
          return (this.last = { ...this.last, error: `${this.joinHeld} Ask again in Settings > PCs & security to try once more.` });
        }
      }
      if (step.changes.length) {
        const label = step.joined ? "this PC let in" : step.changes.some((c) => c.path.startsWith("reveals/")) ? "this PC's half of the four words" : "a PC asks for the saved passwords";
        await this.write(step.changes, label);
        r = await this.read();
      }
      const m = vault.merge(r.files, this.pcName());
      const ok = await this.write(m.changes, "saved passwords");
      const standing = new Set(m.status.requests.map((q) => q.pcId));
      for (const id of this.announced) if (!standing.has(id)) this.announced.delete(id);
      for (const q of m.status.requests) {
        if (this.announced.has(q.pcId)) continue;
        this.announced.add(q.pcId);
        this.emit("request", q);
      }
      if (m.status.tampered) log("browser", "saved passwords: the keys in the repository aren't this PC's; nothing synced");
      return (this.last = { ...m.status, join: step.state, recoveryOk: vault.recoveryOk(r.files), offline: r.offline || !ok, at: new Date().toISOString() });
    } catch (e) {
      log("browser", `saved passwords sync: ${(e as Error).message}`);
      return (this.last = { ...this.last, error: (e as Error).message });
    }
  }

  /** This PC asks to be let in (B13): its request goes up; the code shows once a PC with the passwords answers. */
  async join(): Promise<PasswordStatus> {
    const ask = this.vault().joinRequest(this.pcName());
    if (ask.changes.length && !(await this.write(ask.changes, "a PC asks for the saved passwords"))) throw new Error("Can't reach this workspace's repository right now.");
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
    await this.write(this.vault().answer(pcId, files, this.pcName()), "answered a PC asking for the saved passwords");
    return this.sync();
  }

  /** Lets a PC in that shows the same code (B14). Windows Hello asks first. */
  async approve(pcId: string, code: string): Promise<PasswordStatus> {
    const files = await this.readOrThrow();
    if (!(await this.write(await this.vault().approve(pcId, code, files), "another PC let in"))) throw new Error("The approval couldn't reach the repository. Try again.");
    return this.sync();
  }

  async decline(pcId: string): Promise<PasswordStatus> {
    await this.write(this.vault().decline(pcId), "a request declined");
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
