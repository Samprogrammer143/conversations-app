// Percy as the app sees him: events in, his settings, and nothing that can go wrong out here.

import { screen } from "electron";
import type { PetInfo, PetSettings } from "../../pet/settings.ts";
import { FactBook, type FactDeps } from "./facts.ts";
import { Pet, type PetDeps } from "./index.ts";
import { PetShare } from "./share.ts";
import type { PercyFact } from "../../pet/state.ts";
import type { PetHidden } from "../../pet/settings.ts";

export interface ServiceDeps extends Omit<PetDeps, "save" | "hiddenChanged">, Omit<FactDeps, "changed" | "on"> {
  /** The folder every workspace's copy shares. */
  dir: string;
  /** His settings changed, or he was hidden or came back: Settings shows it. */
  changed: (info: PetInfo) => void;
}

const CHECK_MS = 15_000;
const NEWS_MS = 40;
const WOKEN_MS = 3000;

export class PetService {
  private book: FactBook;
  private share: PetShare;
  private pet: Pet;
  private settings: PetSettings;
  private soon: NodeJS.Timeout | null = null;
  private every: NodeJS.Timeout;
  private stopped = false;
  private mine = true;
  /** Another copy shows him, or doesn't, for this reason. */
  private elsewhere: PetHidden = null;
  private lastNews = 0;
  private wokenAt = 0;

  constructor(private d: ServiceDeps) {
    this.book = new FactBook({ ...d, on: () => !!this.settings?.on, changed: () => this.newsSoon() });
    this.share = new PetShare(d.dir, d.ws, Date.now());
    this.settings = this.share.settings();
    this.pet = new Pet({ dist: d.dist, open: d.open, openPercy: d.openPercy, openSettings: d.openSettings, log: d.log, save: (p) => void this.set(p), hiddenChanged: () => (this.tell(), this.newsSoon()) });
    this.share.sweep(true);
    this.share.watch(() => this.safe("follow", () => this.follow()));
    this.every = setInterval(() => this.safe("check", () => (this.book.check(), this.share.sweep(), this.news())), CHECK_MS);
    this.every.unref();
    this.news();
  }

  private safe(what: string, f: () => void) {
    try {
      f();
    } catch (e) {
      this.d.log(`${what}: ${(e as Error).message}`);
    }
  }

  /** (Several events come at once: one look at them.) */
  private newsSoon() {
    if (this.settings?.on && !this.stopped) this.soon ??= setTimeout(() => ((this.soon = null), this.safe("news", () => this.news())), NEWS_MS);
  }
  private news() {
    if (this.stopped) return;
    const now = Date.now();
    // The PC slept: the other copies' notes are old until they too have written again.
    if (this.lastNews && now - this.lastNews > 4 * CHECK_MS) {
      this.wokenAt = now;
      setTimeout(() => this.newsSoon(), WOKEN_MS + 50).unref();
    }
    this.lastNews = now;
    if (!this.settings.on) {
      this.safe("note", () => this.share.write(null));
      this.pet.apply(this.settings, false);
      return;
    }
    const own = { ...this.book.facts(this.settings.names), ...(this.assistant ? { percy: [this.assistant] } : {}) };
    // (He is shown even if the note can't be written.)
    this.safe("note", () => this.share.write(own, { hidden: this.pet.hidden, gaveUp: this.pet.gaveUp }));
    const { facts, mine, hidden } = this.share.all(own, this.pet.gaveUp);
    if (now - this.wokenAt >= WOKEN_MS) {
      this.mine = mine;
      if (hidden !== this.elsewhere) {
        this.elsewhere = hidden;
        this.tell();
      }
    }
    this.pet.news(facts);
    this.pet.apply(this.settings, this.mine);
  }

  /** Another copy wrote something. */
  private follow() {
    const next = this.share.settings();
    const same = JSON.stringify(next) === JSON.stringify(this.settings);
    this.settings = next;
    this.news();
    if (!same) this.tell();
  }

  private tell() {
    // (Not from inside the constructor: he may say so while he is being made.)
    setImmediate(() => this.safe("tell", () => this.d.changed(this.info())));
  }

  private assistant: PercyFact | null = null;
  /** What this workspace's assistant has to show (null: he is off). */
  percy(f: Omit<PercyFact, "ws"> | null) {
    this.assistant = f && { ws: this.d.ws, ...f };
    this.newsSoon();
  }
  get snoozedUntil(): number | null {
    return this.settings.snoozeUntil;
  }

  event(name: string, payload: unknown) {
    this.safe(name, () => this.book.event(name, payload));
  }
  seen(id: string | null) {
    if (id && this.d.looking(id)) this.safe("seen", () => this.book.seen(id));
  }
  rekey(before: string) {
    this.safe("rekey", () => this.book.rekey(before));
  }

  info(): PetInfo {
    const main = screen.getPrimaryDisplay().id;
    const all = screen.getAllDisplays();
    return {
      settings: this.settings,
      hidden: this.mine ? this.pet.hidden : (this.elsewhere ?? (this.pet.hidden === "snoozed" ? "snoozed" : null)),
      screens: all.map((s, i) => ({ id: s.id, main: s.id === main, label: `${s.label || `Screen ${i + 1}`} (${Math.round(s.bounds.width * s.scaleFactor)} × ${Math.round(s.bounds.height * s.scaleFactor)})` })),
    };
  }
  set(patch: unknown): PetInfo {
    this.safe("save", () => {
      this.settings = this.share.save(patch, (e) => this.d.log(`his settings weren't saved: ${e.message}`));
      this.news();
    });
    this.tell();
    return this.info();
  }

  demo(ms: number) {
    this.pet.demo(ms);
  }

  stop() {
    this.stopped = true;
    this.safe("stop", () => {
      clearInterval(this.every);
      if (this.soon) clearTimeout(this.soon);
      this.book.stop();
      this.pet.stop();
      this.share.stop();
    });
  }
}
