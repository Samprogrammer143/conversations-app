// Keeps this workspace's saved passwords in step with its other PCs (Figma B13 to B16), through
// the sync engine's _browser folder: a sync now and then (and soon after a save or a removal),
// a PC asking to be let in, approving one, and the recovery phrase. Only sealed files ever go to
// the engine (vault.ts seals them); this only moves them and says where things stand.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { runEngineSerial } from "../sync/engine-bridge";
import { log } from "../log";
import type { Change, Files, SyncStatus, Vault } from "./vault";

export type PasswordStatus = SyncStatus & { offline: boolean; at: string | null; error?: string };

const EVERY_MS = 5 * 60_000;

export class PasswordSync extends EventEmitter {
  private last: PasswordStatus = { joined: true, othersHave: false, pcs: [], requests: [], recovery: null, waiting: 0, offline: false, at: null };
  private running: Promise<PasswordStatus> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private soon: NodeJS.Timeout | null = null;
  /** Requests already told about (so each is announced once). */
  private announced = new Set<string>();
  /** A recovery phrase shown but not yet confirmed as written down: uploaded only then. */
  private pendingRecovery: Change | null = null;

  constructor(
    private vault: () => Vault,
    private preferHello: () => boolean,
    private pcName: () => string,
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

  private async write(changes: Change[], message: string): Promise<boolean> {
    if (!changes.length) return true;
    const file = path.join(os.tmpdir(), `conversations-browser-${randomUUID()}.json`);
    fs.writeFileSync(file, JSON.stringify(changes), { mode: 0o600 });
    try {
      const r = await runEngineSerial<{ ok?: boolean; err?: string }>(["browser-write", "--file", file, "--message", message, "--json"], { timeoutMs: 2 * 60_000 });
      if (!r.json?.ok) log("browser", `saved passwords didn't sync: ${r.json?.err ?? r.stderr.slice(0, 200)}`);
      return !!r.json?.ok;
    } finally {
      fs.rmSync(file, { force: true });
    }
  }

  /** One sync: a grant for this PC taken (if there is one), then saves and removals both ways. One at a time. */
  sync(): Promise<PasswordStatus> {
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
      const joining = await vault.acceptGrant(r.files, this.preferHello());
      if (joining) {
        await this.write(joining, "this PC let in");
        r = await this.read();
      }
      const m = vault.merge(r.files, this.pcName());
      const ok = await this.write(m.changes, "saved passwords");
      for (const q of m.status.requests) {
        if (this.announced.has(q.pcId)) continue;
        this.announced.add(q.pcId);
        this.emit("request", q);
      }
      return (this.last = { ...m.status, offline: r.offline || !ok, at: new Date().toISOString() });
    } catch (e) {
      log("browser", `saved passwords sync: ${(e as Error).message}`);
      return (this.last = { ...this.last, error: (e as Error).message });
    }
  }

  /** This PC asks to be let in (B13): its code, which changes every five minutes. */
  async join(): Promise<{ code: string; expires: number }> {
    const ask = this.vault().joinRequest(this.pcName());
    await this.write([ask.change], "a PC asks for the saved passwords");
    return { code: ask.code, expires: ask.expires };
  }

  /** Lets a PC in that shows the same code (B14). Windows Hello asks first. */
  async approve(pcId: string): Promise<PasswordStatus> {
    const r = await this.read();
    if (!r.ok) throw new Error("Can't reach this workspace's repository right now.");
    await this.write(await this.vault().approve(pcId, r.files, this.pcName()), "another PC let in");
    return this.sync();
  }

  async decline(pcId: string): Promise<PasswordStatus> {
    await this.write(this.vault().decline(pcId), "a request declined");
    return this.sync();
  }

  /** A new recovery phrase (B15): shown once; uploaded only once you say you've written it down. */
  async newRecovery(): Promise<string[]> {
    const r = await this.read();
    if (!r.ok) throw new Error("Can't reach this workspace's repository right now.");
    const made = await this.vault().newRecovery(r.files, this.pcName());
    this.pendingRecovery = made.change;
    return made.words;
  }

  async confirmRecovery(): Promise<PasswordStatus> {
    const change = this.pendingRecovery;
    this.pendingRecovery = null;
    if (!change) throw new Error("There's no new recovery phrase to keep.");
    if (!(await this.write([change], "recovery phrase set"))) throw new Error("The recovery phrase couldn't be saved to the repository. Try again.");
    return this.sync();
  }

  cancelRecovery() {
    this.pendingRecovery = null;
  }

  /** Lets this PC in with the recovery phrase (B16). */
  async useRecovery(text: string): Promise<PasswordStatus> {
    const r = await this.read();
    if (!r.ok) throw new Error("Can't reach this workspace's repository right now.");
    await this.write(await this.vault().useRecovery(text, r.files, this.preferHello()), "this PC let in with the recovery phrase");
    return this.sync();
  }
}
