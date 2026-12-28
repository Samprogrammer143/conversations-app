// The one private repository of your own for everything personal: locked files, which projects are
// saved and where, the rest of your setup. Never a workspace's repository (teammates read those).
//
// Everything in it is sealed, names too, with a key of its own, K. K is kept:
// - on this PC, sealed by the operating system;
// - in the repository, sealed with a key made from your workspace's password keys, so a PC let in
//   with the four words or the recovery phrase can open it, and nobody else.
// Those password keys can be reset or replaced: this PC still has K, and seals it again for the new ones.
//
// Each sealed thing says where it belongs (as what's authenticated with it), so one can't be put in
// another's place; its number only goes up, so an older one put back is seen.

import fs from "node:fs";
import path from "node:path";
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { deflateSync, inflateSync } from "node:zlib";
import { Bare, clean, type Put } from "./bare";
import { type GitHub, type Repo, Repos } from "./repos";

export interface ShelfEntry {
  value: unknown;
  rev: number;
  pc: string;
  at: string;
}
export interface ShelfChange {
  kind: string;
  id: string;
  value: unknown | null;
  expect: number;
}
export type StoreState = "ready" | "no-keys" | "no-store" | "offline";
export interface Shelf {
  /** "ready", or why not: no keys on this PC yet, no store made yet, no connection. */
  state(): Promise<StoreState>;
  read(kind: string): Promise<Map<string, ShelfEntry>>;
  /** All or none. `expect`: the rev it had when you read it (0: none). `value` null removes it. */
  write(changes: ShelfChange[]): Promise<{ ok: true } | { ok: false; conflict?: string[]; err: string }>;
}

export const seal = (key: Buffer, plain: Buffer, belongs: string): Buffer => {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(belongs));
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
};
/** Throws for anything that wasn't sealed with this key for this place. */
export const unseal = (key: Buffer, sealed: Buffer, belongs: string): Buffer => {
  if (sealed.length < 28) throw new Error("It isn't whole.");
  const d = createDecipheriv("aes-256-gcm", key, sealed.subarray(0, 12)).setAAD(Buffer.from(belongs));
  d.setAuthTag(sealed.subarray(12, 28));
  return Buffer.concat([d.update(sealed.subarray(28)), d.final()]);
};

export interface StoreHost {
  /** Pigeon's own folder for this, in this workspace's data: each workspace has its own keys, so its own private repository. */
  dir: string;
  gh: GitHub;
  protector: { available(): boolean; encrypt(s: string): Buffer; decrypt(b: Buffer): string };
  /** A key made from the workspace's password keys, and which keys those are (null: this PC has none yet). */
  vaultKey(): { id: string; key: Buffer } | null;
  pc(): string;
  /** Which workspace this is, the same on each of its PCs (its repository's address; null: not known). */
  workspace?(): string | null;
  log?(s: string): void;
  /** Tests: another name. */
  name?: string;
}

interface Local {
  v: 1;
  repo: Repo;
  /** The store's own id, and K sealed by the operating system. */
  id: string;
  k: string;
  /** The newest version seen: GitHub's must have grown from it. */
  tip: string | null;
  /** When it was made again from here, as long as another of your PCs could be doing the same. */
  remade?: number;
}
interface Head {
  v: 1;
  id: string;
  check: string;
  /** Which workspace it belongs to, as a fingerprint. */
  ws?: string;
}
const NAME = "pigeon-private";
const ABOUT = "Your locked files and setup, kept by Pigeon. Encrypted.";
const README = "Pigeon keeps your locked files and the rest of your setup here, for your own PCs.\nEverything is encrypted. Please don't delete this repository or make it public.\n";
const hex = (k: Buffer, ...parts: string[]) => createHmac("sha256", k).update(parts.join("\0")).digest("hex");
const derive = (k: Buffer, what: string) => Buffer.from(hkdfSync("sha256", k, Buffer.alloc(0), `pigeon personal ${what}`, 32));
const checkOf = (k: Buffer, id: string) => hex(derive(k, "check"), id);
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
/** One address, however it's written, always gives one fingerprint. */
const fingerprint = (remote: string | null | undefined) => (remote ? createHash("sha256").update(`pigeon workspace ${remote.trim().toLowerCase().replace(/^[a-z+]+:\/\/([^/@]*@)?/, "").replace(/^git@([^:]+):/, "$1/").replace(/(\.git)?\/*$/, "")}`).digest("hex").slice(0, 32) : undefined);
const isHex = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{16,64}$/.test(s);

export class PersonalStore implements Shelf {
  private bare: Bare;
  private repos: Repos;
  private local: Local | null;
  private k: Buffer | null = null;
  private at: string | null = null;
  private freshAt = 0;
  private lookedAt = 0;
  /** Opened entries by git's id of the sealed bytes, so each is opened once. */
  private opened = new Map<string, { kind: string; id: string; entry: ShelfEntry }>();
  private revs = new Map<string, number>();
  private queue: Promise<unknown> = Promise.resolve();
  /** Why it can't be used, in words (null: fine). */
  problem: string | null = null;
  /** It's gone from GitHub, or isn't as Pigeon left it: `mend` puts it right from here, once you say so. */
  lost: "gone" | "changed" | null = null;
  /** How many of a kind couldn't be opened at the last look. */
  private bad = new Map<string, number>();

  constructor(private host: StoreHost) {
    this.repos = new Repos(host.gh);
    this.local = this.readLocal();
    this.bare = new Bare(path.join(host.dir, "private.git"), () => this.local?.repo.url ?? null, () => host.gh.gitEnv());
  }

  private file = () => path.join(this.host.dir, "personal.json");
  private readLocal(): Local | null {
    try {
      const l = JSON.parse(fs.readFileSync(this.file(), "utf8")) as Local;
      return l.v === 1 && l.repo?.id && l.id ? l : null;
    } catch {
      return null;
    }
  }
  private writeLocal(l: Local | null) {
    this.local = l;
    if (!l) return fs.rmSync(this.file(), { force: true });
    fs.mkdirSync(this.host.dir, { recursive: true });
    const tmp = `${this.file()}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(l), { mode: 0o600 });
    fs.renameSync(tmp, this.file());
  }

  /** One thing at a time. */
  private turn<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** The repository, once there is one. */
  repo(): Repo | null {
    return this.local?.repo ?? null;
  }

  private key(): Buffer | null {
    if (this.k) return this.k;
    if (!this.local?.k || !this.host.protector.available()) return null;
    try {
      const k = Buffer.from(this.host.protector.decrypt(Buffer.from(this.local.k, "base64")), "base64");
      return k.length === 32 ? (this.k = k) : null;
    } catch {
      return null;
    }
  }

  state(now = false): Promise<StoreState> {
    return this.turn(() => this.refresh(now));
  }

  /** GitHub's newest, and this PC's key to it. `now`: ask even if it was asked a moment ago. */
  private async refresh(now = false): Promise<StoreState> {
    this.problem = null;
    try {
      if (!this.local) {
        const found = await this.find();
        if (!found) return "no-store";
        this.writeLocal({ v: 1, repo: found, id: "", k: "", tip: null });
      }
      if (now || !this.at || Date.now() - this.freshAt > 20_000) {
        const f = await this.bare.fetch();
        let elsewhere = false;
        if (!f.ok) {
          if (f.why !== "gone") return this.no("offline", f.err);
          // Renamed, or deleted: GitHub is asked by its number.
          const s = await this.repos.standing(this.local!.repo, { fresh: true });
          if (s.standing === "gone") {
            // (Nothing of it was ever opened here: whatever there is now is looked for afresh.)
            if (!this.local!.id) {
              this.writeLocal(null);
              return (await this.find()) ? await this.refresh(true) : "no-store";
            }
            if (!(elsewhere = await this.madeAgain())) return this.no("offline", "Your private repository isn’t on GitHub any more.", "gone");
          } else if (s.standing !== "yours") return this.no("offline", standingText(s.standing));
          else {
            if (s.repo.url === this.local!.repo.url) return this.no("offline", f.err);
            this.writeLocal({ ...this.local!, repo: s.repo });
            const again = await this.bare.fetch();
            if (!again.ok) return this.no("offline", again.err);
          }
        }
        const tip = f.ok ? f.tip : await this.bare.tip();
        const was = this.local!.tip;
        if (!tip) return !this.key() ? "no-store" : this.no("offline", "Your private repository is empty on GitHub.", was ? "changed" : null);
        // Its history only grows. One that was wound back isn't taken: older files would come back as new.
        if (was && !(await this.bare.grew(was, tip))) {
          // (Made again from another of your PCs, which knew less than this one: what's newer here goes with it.)
          if (!elsewhere) return this.no("offline", "Your private repository was changed by something other than Pigeon.", "changed");
          const err = await this.rejoin(was, tip);
          if (err) return this.no("offline", err);
        } else {
          this.at = tip;
          this.freshAt = Date.now();
        }
      }
      this.lost = null;
      const s = await this.openKey();
      return s === "ready" ? await this.oldest() : s;
    } catch (e) {
      return this.no("offline", (e as Error).message);
    }
  }
  /**
   * Made again from two PCs at the same moment, there are two: every PC goes on with the oldest,
   * with what's newer in the other. (Looked at for a while: the other PC's can still be on its way.)
   */
  private async oldest(): Promise<StoreState> {
    const l = this.local!;
    if (!l.remade || Date.now() - this.lookedAt < 20_000) return "ready";
    this.lookedAt = Date.now();
    const over = Date.now() - l.remade > 10 * 60_000;
    const first = await this.find().catch(() => undefined);
    if (first === undefined) return "ready"; // (GitHub couldn't say: asked again later.)
    if (first && first.id !== l.repo.id) {
      const tip = l.tip!;
      this.writeLocal({ ...l, repo: first });
      try {
        const f = await this.bare.fetch();
        if (f.ok && f.tip && (await this.head(f.tip)).id === l.id) {
          const err = await this.rejoin(tip, f.tip);
          if (!err) return "ready";
        }
      } catch {}
      this.writeLocal(l);
      return "ready";
    }
    if (over) this.writeLocal({ ...l, remade: undefined });
    return "ready";
  }
  private no(s: StoreState, why: string, lost: PersonalStore["lost"] = null): StoreState {
    this.lost = lost;
    this.host.log?.(`the private repository: ${clean(why).slice(0, 300)}`);
    // (Git's own words are for the log.)
    this.problem = /(^|\n)\s*(fatal|error|remote|warning|hint):|Pigeon's (own )?copy|couldn't be (read|written)/i.test(why) ? "GitHub couldn’t be reached. Pigeon tries again by itself." : clean(why).slice(0, 300);
    return s;
  }
  /** The one there is now is this very one, made again from another of your PCs: from here on that's it. */
  private async madeAgain(): Promise<boolean> {
    const was = this.local!;
    const now = await this.find();
    if (!now || now.id === was.repo.id) return false;
    this.writeLocal({ ...was, repo: now });
    try {
      const f = await this.bare.fetch();
      if (!f.ok) throw new Error(f.err);
      if (f.tip && (await this.head(f.tip)).id === was.id) return true;
    } catch (e) {
      this.writeLocal(was);
      throw e;
    }
    this.writeLocal(was);
    return false;
  }
  /** Two histories made one, on top of GitHub's: of each thing the newest. Answers why not, in words. */
  private async rejoin(mine: string, tip: string | null): Promise<string | null> {
    let c = mine;
    if (tip && !(await this.bare.grew(tip, mine))) {
      const [a, b] = [await this.bare.tree(mine), await this.bare.tree(tip)];
      const rev = async (p: string, hash: string) => (this.opened.get(hash) ?? this.unlock(p, hash, await this.bare.blob(hash)))?.entry.rev ?? 0;
      const puts: Put[] = [];
      for (const [p, f] of a) {
        const there = b.get(p);
        if (there?.hash === f.hash || (there && !p.startsWith("s/") && p !== "store.json")) continue;
        if (!there || p === "store.json" || (await rev(p, f.hash)) > (await rev(p, there.hash))) puts.push({ path: p, body: () => this.bare.blob(f.hash) });
      }
      c = puts.length ? await this.bare.commit(tip, puts, "Put right by Pigeon") : tip;
    }
    if (c !== tip) {
      const p = await this.bare.push(c);
      if (!p.ok) return p.why === "moved" ? "Your other PC is putting it right too. Try again in a moment." : p.err;
    }
    this.at = c;
    this.freshAt = Date.now();
    this.writeLocal({ ...this.local!, tip: c });
    return null;
  }
  /**
   * Your yes to `lost`: made again, or put right, from what this PC has of it (all there ever was
   * is here as well). Only ever in the account it was in.
   */
  mend(): Promise<StoreState> {
    return this.turn(async () => {
      const s = await this.refresh(true);
      const was = this.local;
      if (s !== "offline" || !this.lost || !was?.tip || !this.key()) return s;
      try {
        if (this.lost === "gone") {
          const m = await this.repos.make(this.host.name ?? NAME, ABOUT);
          if (!m.ok) return this.no("offline", m.err, "gone");
          // (Written down first: a try that's cut off goes on with this one.)
          this.writeLocal({ ...was, repo: m.repo, remade: Date.now() });
          this.lookedAt = 0;
        } else {
          const st = await this.repos.standing(was.repo, { fresh: true });
          if (st.standing !== "yours") return this.no("offline", standingText(st.standing), "changed");
        }
        const f = await this.bare.fetch();
        if (!f.ok) return this.no("offline", f.err, "changed");
        const err = await this.rejoin(was.tip, f.tip);
        if (err) return this.no("offline", err, "changed");
        this.problem = this.lost = null;
        const now = await this.openKey();
        return now === "ready" ? await this.oldest() : now;
      } catch (e) {
        return this.no("offline", (e as Error).message, this.lost);
      }
    });
  }

  private async head(at = this.at): Promise<Head> {
    const t = await this.bare.tree(at);
    const f = t.get("store.json");
    const h = f ? (JSON.parse((await this.bare.blob(f.hash)).toString("utf8")) as Head) : null;
    if (h?.v !== 1 || !isHex(h.id) || !isHex(h.check)) throw new Error("It isn’t one Pigeon can read.");
    return h;
  }

  private async openKey(): Promise<StoreState> {
    const h = await this.head();
    const mine = this.key();
    if (mine && this.local!.id === h.id && same(checkOf(mine, h.id), h.check)) {
      if (this.local!.tip !== this.at) this.writeLocal({ ...this.local!, tip: this.at });
      await this.share(h, mine);
      return "ready";
    }
    // Keys of another store never open this one, and aren't thrown away for it either.
    if (mine && this.local!.id) return this.no("no-keys", "This PC’s key is for another private repository.");
    const v = this.host.vaultKey();
    const f = v ? (await this.bare.tree(this.at)).get(`keys/${v.id}.json`) : undefined;
    if (!v || !f) return "no-keys";
    const k = unseal(derive(v.key, "wrap"), Buffer.from((JSON.parse((await this.bare.blob(f.hash)).toString("utf8")) as { k: string }).k, "base64"), `keys|${h.id}|${v.id}`);
    if (k.length !== 32 || !same(checkOf(k, h.id), h.check)) return this.no("no-keys", "The key in the repository isn’t the right one.");
    this.keep(h.id, k);
    return "ready";
  }
  private keep(id: string, k: Buffer) {
    if (!this.host.protector.available()) throw new Error("This PC can’t keep keys safely right now.");
    this.writeLocal({ ...this.local!, id, k: this.host.protector.encrypt(k.toString("base64")).toString("base64"), tip: this.at });
    this.k = k;
  }
  /** K, for the workspace's password keys of now, if it isn't there yet. */
  private async share(h: Head, k: Buffer) {
    const v = this.host.vaultKey();
    if (!v || !/^[A-Za-z0-9_-]{6,80}$/.test(v.id)) return;
    const at = `keys/${v.id}.json`;
    if ((await this.bare.tree(this.at)).has(at)) return;
    const r = await this.send([{ path: at, body: Buffer.from(JSON.stringify({ v: 1, k: seal(derive(v.key, "wrap"), k, `keys|${h.id}|${v.id}`).toString("base64") })) }], "A way in for your PCs");
    if (r.ok !== true) this.host.log?.(`the private repository's key wasn't shared yet: ${r.err}`);
  }

  /**
   * This workspace's, of those Pigeon made for you (the oldest, if two PCs made one at the same
   * moment). Another workspace on the same GitHub account has its own: its keys open only that.
   */
  private async find(): Promise<Repo | null> {
    const there = async (r: Repo, file: string) => {
      const a = await this.host.gh.request("GET", `/repositories/${r.id}/contents/${file}`);
      if (a.status !== 200 && a.status !== 404) throw new Error("GitHub couldn’t say whether you have one.");
      return a.status === 200 ? a.json : null;
    };
    const ws = fingerprint(this.host.workspace?.());
    const v = this.host.vaultKey();
    let ours: Repo | null = null;
    for (const r of await this.repos.named(this.host.name ?? NAME)) {
      const f = (await there(r, "store.json")) as { content?: string } | null;
      if (!f) continue;
      // Our own way in is in it: this one for certain.
      if (v && (await there(r, `keys/${v.id}.json`))) return r;
      let of: string | undefined;
      try {
        of = (JSON.parse(Buffer.from(f.content ?? "", "base64").toString("utf8")) as Head).ws;
      } catch {}
      if (!ws || !of || of === ws) ours ??= r;
    }
    return ours;
  }

  /** Makes it, or uses the one there is. Only after you chose something that needs it. */
  make(): Promise<StoreState> {
    return this.turn(async () => {
      const s = await this.refresh(true);
      if (s !== "no-store") return s;
      if (!this.host.vaultKey()) return "no-keys";
      if (!this.host.protector.available()) return this.no("no-keys", "This PC can’t keep keys safely right now.");
      try {
        // (Made by an earlier try that was cut off: the same one again.)
        let repo = this.local?.repo ?? null;
        if (!repo) {
          const m = await this.repos.make(this.host.name ?? NAME, ABOUT);
          if (!m.ok) return this.no("offline", m.err);
          repo = m.repo;
          this.writeLocal({ v: 1, repo, id: "", k: "", tip: null });
        }
        const id = randomBytes(16).toString("hex");
        const k = randomBytes(32);
        const v = this.host.vaultKey()!;
        const c = await this.bare.commit(null, [
          { path: "README.md", body: Buffer.from(README) },
          { path: "store.json", body: Buffer.from(JSON.stringify({ v: 1, id, check: checkOf(k, id), ws: fingerprint(this.host.workspace?.()) } satisfies Head)) },
          { path: `keys/${v.id}.json`, body: Buffer.from(JSON.stringify({ v: 1, k: seal(derive(v.key, "wrap"), k, `keys|${id}|${v.id}`).toString("base64") })) },
        ], "Made by Pigeon");
        // The key is safe here before anything rests on it.
        this.keep(id, k);
        const p = await this.bare.push(c);
        if (!p.ok) {
          this.k = null;
          this.writeLocal({ v: 1, repo, id: "", k: "", tip: null });
          return p.why === "moved" ? await this.refresh(true) : this.no("offline", p.err);
        }
        this.at = c;
        this.freshAt = Date.now();
        this.writeLocal({ ...this.local!, tip: c });
        // Another PC made one at the same moment: every PC uses the oldest.
        const first = await this.find();
        if (first && first.id !== repo.id) {
          this.k = null;
          this.at = null;
          fs.rmSync(this.bare.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
          this.writeLocal({ v: 1, repo: first, id: "", k: "", tip: null });
          return await this.refresh(true);
        }
        return "ready";
      } catch (e) {
        return this.no("offline", (e as Error).message);
      }
    });
  }

  private send(puts: Put[], message: string): Promise<{ ok: true } | { ok: false; moved: boolean; err: string }> {
    return (async () => {
      const s = await this.repos.standing(this.local!.repo);
      if (s.standing !== "yours") return { ok: false as const, moved: false, err: standingText(s.standing) };
      if (s.repo.url !== this.local!.repo.url) this.writeLocal({ ...this.local!, repo: s.repo });
      const c = await this.bare.commit(this.at, puts, message);
      const p = await this.bare.push(c);
      if (!p.ok) return { ok: false as const, moved: p.why === "moved", err: p.err };
      this.at = c;
      this.freshAt = Date.now();
      this.writeLocal({ ...this.local!, tip: c });
      return { ok: true as const };
    })();
  }

  private where(kind: string, id: string) {
    const n = derive(this.key()!, "names");
    return `s/${hex(n, "kind", kind).slice(0, 24)}/${hex(n, "id", kind, id).slice(0, 40)}`;
  }

  read(kind: string): Promise<Map<string, ShelfEntry>> {
    return this.turn(async () => {
      if ((await this.refresh()) !== "ready") throw new Error(this.problem ?? "Your private repository can’t be opened yet.");
      return gone(await this.readNow(kind));
    });
  }
  private async readNow(kind: string | null): Promise<Map<string, ShelfEntry>> {
    const start = kind === null ? "s/" : `${path.posix.dirname(this.where(kind, ""))}/`;
    const files = [...(await this.bare.tree(this.at))].filter(([p]) => p.startsWith(start));
    const missing = files.filter(([, f]) => !this.opened.has(f.hash));
    const bodies = await this.bare.blobs(missing.map(([, f]) => f.hash));
    let bad = 0;
    for (const [p, f] of missing) if (!this.unlock(p, f.hash, bodies.get(f.hash)!)) bad++;
    if (kind !== null) this.bad.set(kind, bad);
    const out = new Map<string, ShelfEntry>();
    for (const [p, f] of files) {
      const o = this.opened.get(f.hash);
      if (!o || (kind !== null && o.kind !== kind)) continue;
      // An older one put back in its place isn't taken for news.
      if (o.entry.rev < (this.revs.get(p) ?? 0)) continue;
      this.revs.set(p, o.entry.rev);
      out.set(kind === null ? `${o.kind}\0${o.id}` : o.id, o.entry);
    }
    return out;
  }
  private unlock(p: string, hash: string, b: Buffer) {
    try {
      const v = JSON.parse(inflateSync(unseal(derive(this.key()!, "things"), b, p)).toString("utf8")) as { kind: string; id: string } & ShelfEntry;
      if (this.where(v.kind, v.id) !== p) throw new Error("in the wrong place");
      const o = { kind: v.kind, id: v.id, entry: { value: v.value, rev: v.rev, pc: v.pc, at: v.at } };
      this.opened.set(hash, o);
      return o;
    } catch {
      this.host.log?.("something in the private repository couldn't be opened, and was left alone");
      return null;
    }
  }
  /** How many things of a kind were there but couldn't be opened, when it was last read. */
  broken = (kind: string) => this.bad.get(kind) ?? 0;
  /** The names of the locked files' bytes that are there. */
  raws(): Promise<Set<string>> {
    return this.turn(async () => new Set([...(await this.bare.tree(this.at)).keys()].filter((p) => p.startsWith("b/")).map((p) => p.slice(5))));
  }
  /** Everything, by "<kind>\0<id>" (what still points at a piece on GitHub). */
  all(): Promise<Map<string, ShelfEntry>> {
    return this.turn(async () => {
      if ((await this.refresh(true)) !== "ready") throw new Error(this.problem ?? "Your private repository can’t be opened yet.");
      return gone(await this.readNow(null));
    });
  }

  write(changes: ShelfChange[]) {
    return this.commit(changes, [], []);
  }

  /** The same, with locked files' own bytes (`raw`: name → sealed) going up in the same version. */
  commit(changes: ShelfChange[], raw: { name: string; body: () => Promise<Buffer> }[], drop: string[]): Promise<{ ok: true } | { ok: false; conflict?: string[]; err: string }> {
    return this.turn(async () => {
      if (!changes.length && !raw.length && !drop.length) return { ok: true };
      for (let i = 0; i < 6; i++) {
        const st = await this.refresh(i > 0);
        if (st !== "ready") return { ok: false, err: this.problem ?? "Your private repository can’t be opened yet." };
        const now = new Map<string, Map<string, ShelfEntry>>();
        for (const kind of new Set(changes.map((c) => c.kind))) now.set(kind, await this.readNow(kind));
        const had = (c: ShelfChange) => now.get(c.kind)!.get(c.id);
        // (Something removed is there as nothing: to whoever writes next, that's the same as not there.)
        const conflict = changes.filter((c) => (had(c)?.value == null ? 0 : had(c)!.rev) !== c.expect).map((c) => c.id);
        if (conflict.length) return { ok: false, conflict, err: "Another PC changed it meanwhile." };
        const key = derive(this.key()!, "things");
        const at = new Date().toISOString();
        const tree = await this.bare.tree(this.at);
        const puts: Put[] = changes.flatMap((c): Put[] => {
          const p = this.where(c.kind, c.id);
          // (Removed: a sealed nothing stays in its place with the next number, so an old one can't come back.)
          if (c.value === null && !c.expect) return [];
          // (Over one that can't be opened: a number well past whatever it had, which other PCs may have seen.)
          const rev = had(c) ? had(c)!.rev + 1 : tree.has(p) || this.revs.has(p) ? (this.revs.get(p) ?? 0) + 1000 : 1;
          return [{ path: p, body: seal(key, deflateSync(Buffer.from(JSON.stringify({ kind: c.kind, id: c.id, value: c.value, rev, pc: this.host.pc(), at }))), p) }];
        });
        for (const r of raw) puts.push({ path: rawAt(r.name), body: r.body });
        for (const d of drop) if (tree.has(rawAt(d))) puts.push({ path: rawAt(d), body: null });
        if (!puts.length) return { ok: true };
        const s = await this.send(puts, "Saved by Pigeon");
        if (s.ok) return { ok: true };
        if (!s.moved) return { ok: false, err: s.err };
      }
      return { ok: false, err: "Your other PCs kept saving at the same time." };
    });
  }

  raw(name: string): Promise<Buffer> {
    return this.turn(async () => {
      const f = (await this.bare.tree(this.at)).get(rawAt(name));
      if (!f) throw new Error("It isn’t in your private repository.");
      return this.bare.blob(f.hash);
    });
  }

  /** For what this PC keeps to itself (kept copies of locked files, uploads under way). */
  sealHere = (b: Buffer, belongs: string) => seal(derive(this.need(), "here"), b, belongs);
  openHere = (b: Buffer, belongs: string) => unseal(derive(this.need(), "here"), b, belongs);
  private need(): Buffer {
    const k = this.key();
    if (!k) throw new Error("This PC has no key for locked files yet.");
    return k;
  }
  /** Asked before each big upload as well. */
  standing = () => (this.local ? this.repos.standing(this.local.repo) : Promise.resolve({ standing: "gone" as const, repo: null as unknown as Repo }));
}

const gone = (m: Map<string, ShelfEntry>) => (m.forEach((e, id) => e.value === null && m.delete(id)), m);
const rawAt = (name: string) => {
  if (!/^[0-9a-f]{40}$/.test(name)) throw new Error("Not a name of ours.");
  return `b/${name.slice(0, 2)}/${name}`;
};
export const newName = () => randomBytes(20).toString("hex");

export function standingText(s: string): string {
  return (
    {
      public: "The repository is public now, so nothing more is saved to it. Make it private again on GitHub.",
      "not-yours": "The repository isn’t in the GitHub account this PC is signed in to, so nothing is saved to it.",
      archived: "The repository is read-only on GitHub, so nothing can be saved to it.",
      gone: "The repository isn’t on GitHub any more.",
    }[s] ?? "GitHub couldn’t be asked whether the repository is still private, so nothing went up. Pigeon tries again by itself."
  );
}
