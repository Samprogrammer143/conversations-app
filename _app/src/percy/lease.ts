// Which PC is on watch. One holds the lease and renews it; when it stops, another takes over after
// the lease has run out and a margin has passed (two PCs' clocks may differ a little). The chats and
// jobs a PC is working on are claimed in the same place, so no two ever take the same one.

export interface Lease {
  pc: string;
  name: string;
  until: number;
  /** A PC in use that would like the watch; the holder gives it up when it has nothing running. */
  want?: { pc: string; at: number } | null;
  claims: Record<string, { pc: string; until: number }>;
  /** Every PC with Pigeon open: when it last said so, and whether you were at it. */
  pcs?: Record<string, { at: number; here: boolean }>;
}
export const LEASE_MS = 15 * 60_000;
export const RENEW_UNDER_MS = 8 * 60_000;
export const GRACE_MS = 2 * 60_000;
export const CLAIM_MS = 10 * 60_000;
/** A job is taken once, for good (as long as it is remembered). */
export const JOB_CLAIM_MS = 14 * 86_400_000;
/** An action of yours is claimed for as long as it can still be on its way to the other PCs. */
export const ACT_CLAIM_MS = 86_400_000;
/** The sync refuses a longer one: long before that, the claims that end first go. */
export const MAX_LEASE = 14_000;
const LOOK_MS = 4 * 60_000;
const SAY_MS = 10 * 60_000;
/** Not heard of for this long: that PC is off, or asleep. */
export const GONE_MS = 25 * 60_000;

function fit(l: Lease): Lease {
  if (JSON.stringify(l).length <= MAX_LEASE) return l;
  const all = Object.entries(l.claims).sort((a, b) => b[1].until - a[1].until);
  // (The jobs' are kept the longest, for a PC that comes back after days: the oldest of those go first.)
  const keep = [...all.filter(([k]) => !k.startsWith("job:")), ...all.filter(([k]) => k.startsWith("job:"))];
  while (keep.length && JSON.stringify({ ...l, claims: Object.fromEntries(keep) }).length > MAX_LEASE) keep.pop();
  return { ...l, claims: Object.fromEntries(keep) };
}

export function cleanLease(v: unknown): Lease | null {
  const o = v as Lease | null;
  if (!o || typeof o !== "object" || typeof o.pc !== "string" || !Number.isFinite(o.until)) return null;
  const claims = Object.fromEntries(Object.entries(o.claims ?? {}).filter(([, c]) => c && typeof c.pc === "string" && Number.isFinite(c.until)));
  const pcs = Object.fromEntries(Object.entries(o.pcs ?? {}).filter(([, p]) => p && Number.isFinite(p.at)).map(([k, p]) => [k, { at: p.at, here: p.here === true }]));
  return { pc: o.pc, name: String(o.name ?? o.pc), until: o.until, want: o.want && typeof o.want.pc === "string" ? o.want : null, claims, pcs };
}

export interface LeaseIo {
  read(): Promise<{ ok: true; rev: string | null; value: unknown } | { ok: false }>;
  /** ok false with taken: another PC was quicker. */
  write(value: Lease, expect: string | null): Promise<{ ok: boolean; taken?: boolean; rev?: string }>;
  /** The app closes: if the watch there is still the one this PC wrote (until `until`), it ends `at`. It goes on without the app, and nobody hears how it went. */
  last?(pc: string, until: number, at: number): void;
}

export class Watch {
  private lease: Lease | null = null;
  private rev: string | null = null;
  private lookedAt = -Infinity;
  /** The changes to the lease go one after the other. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private me: { pc: string; name: string },
    /** Null: this workspace isn't synced, so there is no other PC. */
    private link: LeaseIo | null | (() => LeaseIo | null),
    private now: () => number,
  ) {}

  /** (Asked each time: a workspace can become shared, or synced, while Pigeon runs.) */
  private get io(): LeaseIo | null {
    return typeof this.link === "function" ? this.link() : this.link;
  }

  /** This PC is on watch, for certain: it stops a margin before anyone else may start. */
  get here(): boolean {
    return !this.io || (!!this.lease && this.lease.pc === this.me.pc && this.now() < this.lease.until - GRACE_MS);
  }
  get holder(): string | null {
    if (!this.io) return this.me.name;
    return this.lease && this.now() < this.lease.until ? this.lease.name : null;
  }

  /** Another PC with Pigeon open now (`here`: and you are at it). */
  other(pc: string | null, here = false): boolean {
    const now = this.now();
    return !!this.io && Object.entries(this.lease?.pcs ?? {}).some(([k, p]) => k !== this.me.pc && (pc === null || k === pc) && now - p.at < GONE_MS && (!here || p.here));
  }

  private one<T>(f: () => Promise<T>): Promise<T> {
    const p = this.queue.then(f, f);
    this.queue = p.catch(() => {});
    return p;
  }

  private async look(): Promise<boolean> {
    const r = await this.io?.read();
    if (!r?.ok) return false;
    this.lease = cleanLease(r.value);
    this.rev = r.rev;
    this.lookedAt = this.now();
    return true;
  }

  /** Reads it, changes it, writes it; again if another PC was quicker. `change` null: nothing to do. */
  private async change(change: (cur: Lease | null) => Lease | null): Promise<boolean> {
    for (let i = 0; i < 4; i++) {
      if (!(await this.look())) return false;
      const made = change(this.lease);
      if (!made) return false;
      const now = this.now();
      const next = fit({ ...made, claims: Object.fromEntries(Object.entries(made.claims).filter(([, c]) => c.until > now)) });
      const w = await this.io?.write(next, this.rev);
      if (!w) return false;
      if (w.ok) {
        this.lease = next;
        this.rev = w.rev ?? null;
        return true;
      }
      if (!w.taken) return false;
    }
    return false;
  }

  /** Once a minute. `busy`: chats running or waiting here. `active`: you are using this PC. */
  tick(busy: boolean, active: boolean, here = active): Promise<void> {
    if (!this.io) return Promise.resolve();
    return this.one(async () => {
      const now = this.now();
      const l = this.lease;
      const mine = l?.pc === this.me.pc;
      const said = l?.pcs?.[this.me.pc];
      const tell = !said || said.here !== here || now - said.at > SAY_MS;
      // (Looked at now and then by the one on watch, too: another PC may have been closed.)
      if (l && !tell && mine && now < l.until - RENEW_UNDER_MS && !l.want && now - this.lookedAt < LOOK_MS) return;
      if (l && !tell && !mine && now < l.until && now - this.lookedAt < LOOK_MS) return;
      const pcs = (cur: Lease | null) => ({ ...Object.fromEntries(Object.entries(cur?.pcs ?? {}).filter(([, p]) => this.now() - p.at < 86_400_000)), [this.me.pc]: { at: this.now(), here } });
      const duty = (cur: Lease | null): Lease | null => {
        const t = this.now();
        const next = (more: Partial<Lease>): Lease => ({ pc: this.me.pc, name: this.me.name, until: t + LEASE_MS, want: null, claims: cur?.claims ?? {}, ...more });
        if (!cur || t >= cur.until + GRACE_MS) return next({});
        if (cur.pc === this.me.pc) {
          // Another PC is in use and nothing is going on here: it may have the watch.
          if (cur.want && cur.want.pc !== this.me.pc && t - cur.want.at < LEASE_MS && !busy && !active) return { ...cur, until: t - GRACE_MS, want: null };
          return cur.until - t < RENEW_UNDER_MS ? next({ want: cur.want ?? null }) : null;
        }
        if (busy && active && (!cur.want || t - cur.want.at > LEASE_MS / 2)) return { ...cur, want: { pc: this.me.pc, at: t } };
        return null;
      };
      await this.change((cur) => {
        const x = duty(cur);
        return x ? { ...x, pcs: pcs(cur) } : cur && tell ? { ...cur, pcs: pcs(cur) } : null;
      });
    });
  }

  /** Takes a chat (or a job) for this PC. False: another PC has it, or nobody can be asked now. */
  claim(key: string, ms = CLAIM_MS): Promise<boolean> {
    if (!this.io) return Promise.resolve(true);
    return this.one(async () => {
      const until = this.now() + ms;
      const got = await this.change((cur) => {
        const c = cur?.claims[key];
        if (c && c.pc !== this.me.pc && c.until + GRACE_MS > this.now()) return null;
        // (Nobody on watch: the claim is written without taking the watch.)
        const base: Lease = cur ?? { pc: this.me.pc, name: this.me.name, until: 0, want: null, claims: {} };
        return { ...base, claims: { ...base.claims, [key]: { pc: this.me.pc, until } } };
      });
      // The PC may have slept in between: a claim about to end is no claim.
      return got && !!this.lease?.claims[key] && this.now() < until - Math.min(GRACE_MS, ms / 2);
    });
  }
  claimedBy(key: string): string | null {
    const c = this.lease?.claims[key];
    return c && c.until > this.now() ? c.pc : null;
  }
  release(key: string): Promise<void> {
    if (!this.io) return Promise.resolve();
    return this.one(async () => {
      await this.change((cur) => {
        if (cur?.claims[key]?.pc !== this.me.pc) return null;
        const { [key]: _gone, ...claims } = cur.claims;
        return { ...cur, claims };
      });
    });
  }

  /** The app closes now. */
  close(): void {
    const l = this.lease;
    const now = this.now();
    if (!this.io?.last || !l || l.pc !== this.me.pc || now >= l.until - GRACE_MS) return;
    this.lease = { ...l, until: now - GRACE_MS };
    this.io.last(this.me.pc, l.until, now - GRACE_MS);
  }
  /** He is switched off here: another PC may take over at once. */
  leave(): Promise<void> {
    if (!this.io || this.lease?.pc !== this.me.pc) return Promise.resolve();
    return this.one(async () => {
      await this.change((cur) => (cur?.pc === this.me.pc ? { ...cur, until: this.now() - GRACE_MS } : null));
    });
  }
}
