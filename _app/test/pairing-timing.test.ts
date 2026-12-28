// Letting a new PC in, as it goes in time (browser/vault-sync.ts): two PCs and a stand-in for the
// repository, which can drop out. The keys and the words themselves: browser-vault-sync.test.ts.
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Files } from "../src/main/browser/vault";

/** GitHub, and which PC can't reach it (its uploads lost). */
const hub = { files: {} as Files, lose: new Set<string>(), reads: 0, unread: 0, writes: [] as string[] };
vi.mock("../src/main/log", () => ({ log: () => {} }));
vi.mock("../src/main/sync/engine-bridge", () => ({
  runEngineSerial: async (args: string[]) => {
    if (args[0] === "browser-read") {
      hub.reads++;
      if (hub.unread > 0) {
        hub.unread--;
        return { json: { ok: false, err: "offline" }, stderr: "" };
      }
      return { json: { ok: true, files: JSON.parse(JSON.stringify(hub.files)) }, stderr: "" };
    }
    const file = args[args.indexOf("--file") + 1];
    const who = /-(home|laptop)-/.exec(file)![1];
    if (hub.lose.has(who)) return { json: { ok: false, err: "offline" }, stderr: "" };
    for (const c of JSON.parse(fs.readFileSync(file, "utf8"))) {
      if (c.onlyIfAbsent && hub.files[c.path]) continue;
      if (c.value === null) delete hub.files[c.path];
      else hub.files[c.path] = c.value;
    }
    hub.writes.push(args[args.indexOf("--message") + 1]);
    return { json: { ok: true }, stderr: "" };
  },
}));
const { Vault } = await import("../src/main/browser/vault");
const { PasswordSync } = await import("../src/main/browser/vault-sync");
const { clockOff } = await import("../src/main/browser/clock");

const protector = { available: () => true, encrypt: (p: string) => Buffer.from(`s:${p}`), decrypt: (b: Buffer) => b.toString().slice(2) };
const running: { stop(): void }[] = [];
const looks: Record<string, number> = {};
function pc(who: "home" | "laptop", name: string, more: { clock?: () => Promise<number | null>; person?: () => string; quietMs?: number } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `pair-${who}-`));
  const vault = new Vault(dir, protector, async (c) => createHash("sha256").update(who).update(c).digest());
  looks[who] = 0;
  const look = async () => (looks[who]++, createHash("sha1").update(JSON.stringify(hub.files)).digest("hex"));
  const sync = new PasswordSync(() => vault, () => false, () => name, () => dir, { look, soonMs: 15, quietMs: 60, ...more });
  running.push(sync);
  return { vault, sync, dir };
}
const until = async <T>(f: () => T, ms = 4000): Promise<NonNullable<T>> => {
  for (const t = Date.now(); Date.now() - t < ms; await new Promise((r) => setTimeout(r, 5))) {
    const v = f();
    if (v) return v as NonNullable<T>;
  }
  throw new Error("it never came");
};
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function two(more: Parameters<typeof pc>[2] = {}, homeMore: Parameters<typeof pc>[2] = {}) {
  const home = pc("home", "Home PC", homeMore);
  await home.vault.save("https://linear.app", "me", "pw", false);
  await home.sync.sync();
  const laptop = pc("laptop", "New laptop", more);
  await laptop.sync.sync();
  home.sync.start();
  laptop.sync.start();
  return { home, laptop };
}
beforeEach(() => Object.assign(hub, { files: {}, lose: new Set(), reads: 0, unread: 0, writes: [] }));
afterEach(() => {
  for (const s of running.splice(0)) s.stop();
  vi.useRealTimers();
});

describe("letting a new PC in", () => {
  it("needs a press on each PC and nothing else: each hears of the other by itself", async () => {
    const { home, laptop } = await two();
    expect(laptop.sync.status()).toMatchObject({ othersHave: true, pcs: ["Home PC"], there: { passwords: 1, keys: 0 } });
    await laptop.sync.join();
    const q = await until(() => home.sync.status().requests[0]);
    expect(q).toMatchObject({ name: "New laptop", answered: false });
    // "Yes, it's me".
    await home.sync.answer(q.pcId);
    const words = await until(() => laptop.sync.status().join?.code);
    expect(await until(() => home.sync.status().requests[0]?.code)).toBe(words);
    // "They match", on both.
    await laptop.sync.confirmJoin(words);
    await home.sync.approve(q.pcId, words);
    await until(() => laptop.sync.status().joined);
    expect(laptop.vault.list().logins).toHaveLength(1);
    expect(home.sync.status().requests).toEqual([]);
  });

  it("a PC with nothing going on looks once in a while, and reads nothing while nothing changes", async () => {
    const { home, laptop } = await two();
    await pause(100);
    const reads = hub.reads;
    const before = looks.home;
    await pause(300);
    expect(hub.reads).toBe(reads);
    expect(looks.home - before).toBeGreaterThan(1);
    expect(looks.home - before).toBeLessThan(10);
    // One that has nothing to give, and asks for nothing, doesn't look at all.
    expect(looks.laptop).toBe(0);
    // With the setup's screen open, it does, often.
    const close = laptop.sync.watch();
    await until(() => looks.laptop > 5);
    close();
    expect(home.sync.status().joined).toBe(true);
  });

  it("after a No the PC that was asked keeps looking often for a while: you may ask again at once", async () => {
    const { home, laptop } = await two({}, { quietMs: 5000 });
    // (Its first look would be 5 s away.)
    const open = home.sync.watch();
    await laptop.sync.join();
    const q = await until(() => home.sync.status().requests[0]);
    open();
    await home.sync.decline(q.pcId);
    await until(() => laptop.sync.status().join?.declined);
    await laptop.sync.join();
    await until(() => home.sync.status().requests[0], 1500);
  });

  it("reads a changed folder again if the first read fails", async () => {
    const { home, laptop } = await two({}, { quietMs: 5000 });
    await laptop.sync.join();
    laptop.sync.stop();
    hub.unread = 1;
    const close = home.sync.watch();
    expect(await until(() => home.sync.status().requests[0], 1000)).toMatchObject({ name: "New laptop" });
    expect(hub.unread).toBe(0);
    close();
  });

  it("a request that didn't reach GitHub goes up again by itself", async () => {
    const { home, laptop } = await two();
    hub.lose.add("laptop");
    await expect(laptop.sync.join()).rejects.toThrow(/Can't reach/);
    expect(laptop.sync.status().join?.expires).toBeGreaterThan(Date.now());
    await pause(80);
    expect(home.sync.status().requests).toEqual([]);
    hub.lose.clear();
    expect((await until(() => home.sync.status().requests[0])).name).toBe("New laptop");
    expect(laptop.sync.status().join?.declined).toBeUndefined();
  });

  it("an answer that didn't reach GitHub is the same one again, not another chance at the words", async () => {
    const { home, laptop } = await two();
    await laptop.sync.join();
    const q = await until(() => home.sync.status().requests[0]);
    hub.lose.add("home");
    for (let i = 0; i < 5; i++) await expect(home.sync.answer(q.pcId)).rejects.toThrow(/Can't reach/);
    hub.lose.clear();
    await home.sync.answer(q.pcId);
    const words = await until(() => home.sync.status().requests[0]?.code);
    expect(await until(() => laptop.sync.status().join?.code)).toBe(words);
    // An approval that got lost can be given again.
    await laptop.sync.confirmJoin(words);
    hub.lose.add("home");
    await expect(home.sync.approve(q.pcId, words)).rejects.toThrow();
    hub.lose.clear();
    await home.sync.approve(q.pcId, words);
    await until(() => laptop.sync.status().joined);
  });

  it("No works: the new PC hears it, asking again is a new request, and a No that got lost stays a No", async () => {
    const { home, laptop } = await two();
    await laptop.sync.join();
    const q = await until(() => home.sync.status().requests[0]);
    hub.lose.add("home");
    await home.sync.decline(q.pcId);
    expect(home.sync.status().requests).toEqual([]);
    await pause(60);
    expect(laptop.sync.status().join?.declined).toBeUndefined();
    hub.lose.clear();
    await until(() => laptop.sync.status().join?.declined);
    await pause(60);
    // It isn't sent again by itself.
    expect(home.sync.status().requests).toEqual([]);
    expect(Object.keys(hub.files).some((p) => p.startsWith("requests/"))).toBe(false);
    await laptop.sync.join();
    expect((await until(() => home.sync.status().requests[0])).code).toBeNull();
  });

  it("different words, or later: the new PC takes nothing given to it after", async () => {
    const { home, laptop } = await two();
    await laptop.sync.join();
    const q = await until(() => home.sync.status().requests[0]);
    await home.sync.answer(q.pcId);
    const words = await until(() => home.sync.status().requests[0]?.code);
    await laptop.sync.withdraw();
    await until(() => home.sync.status().requests.length === 0);
    await expect(home.sync.approve(q.pcId, words)).rejects.toThrow();
    expect(laptop.sync.status()).toMatchObject({ joined: false, join: null });
  });

  it("a request that ran out is asked again with one press", async () => {
    const { home, laptop } = await two();
    await laptop.sync.join();
    const first = await until(() => home.sync.status().requests[0]);
    const now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now + 11 * 60_000);
    await home.sync.sync();
    expect(home.sync.status().requests).toEqual([]);
    expect(laptop.sync.status().join!.expires).toBeLessThan(Date.now());
    vi.mocked(Date.now).mockRestore();
    // (The clock moved on for real: the request is as old as it would be.)
    const holder = path.join(laptop.dir, "browser-passwords.json");
    const saved = JSON.parse(fs.readFileSync(holder, "utf8"));
    saved.asking.created = new Date(now - 11 * 60_000).toISOString();
    fs.writeFileSync(holder, JSON.stringify(saved));
    (hub.files[`requests/${first.pcId}.json`] as { at: string }).at = saved.asking.created;
    await laptop.sync.join();
    const again = await until(() => home.sync.status().requests[0]);
    expect(again.pcId).toBe(first.pcId);
    expect((hub.files[`requests/${first.pcId}.json`] as { pub: string }).pub).not.toBe(saved.asking.pub);
  });

  it("a wrong clock is said, on the PC whose clock it is, and gone once it's right", async () => {
    let off = -14 * 60_000;
    const { laptop } = await two({ clock: async () => off });
    expect(laptop.sync.status().clockOff).toBeUndefined();
    await laptop.sync.join();
    expect(await until(() => laptop.sync.status().clockOff)).toBe(off);
    off = 300;
    await until(() => laptop.sync.status().clockOff === undefined);
  });

  it("the PC that's asked says so too, when its own clock hides the request", async () => {
    const { home, laptop } = await two({}, { clock: async () => 20 * 60_000 });
    await laptop.sync.join();
    // As that PC, 20 minutes behind, sees it: made in the future.
    const id = Object.keys(hub.files).find((p) => p.startsWith("requests/"))!;
    (hub.files[id] as { at: string }).at = new Date(Date.now() + 20 * 60_000).toISOString();
    await until(() => home.sync.status().clockOff);
    expect(home.sync.status()).toMatchObject({ requests: [], untimely: 1 });
  });

  it("in a workspace several people share, the question says whose PC it says it is; one without still works", async () => {
    const { home, laptop } = await two({ person: () => "Maya\u202e" });
    await laptop.sync.join();
    expect(await until(() => home.sync.status().requests[0])).toMatchObject({ name: "New laptop", person: "Maya" });
    const id = Object.keys(hub.files).find((p) => p.startsWith("requests/"))!;
    delete (hub.files[id] as { person?: string }).person;
    await home.sync.sync();
    expect(home.sync.status().requests[0]).not.toHaveProperty("person");
  });
});

describe("GitHub's time", () => {
  const says = (ms: number) => (async () => new Response(null, { headers: { date: new Date(ms).toUTCString() } })) as unknown as typeof fetch;
  it("tells how wrong this PC's clock is; no answer says nothing", async () => {
    const now = Date.now();
    expect(Math.round((await clockOff({ fetcher: says(now + 14 * 60_000) }))! / 60_000)).toBe(14);
    expect(Math.abs((await clockOff({ fetcher: says(now) }))!)).toBeLessThan(2000);
    expect(await clockOff({ fetcher: (async () => new Response(null)) as unknown as typeof fetch })).toBeNull();
    expect(await clockOff({ fetcher: (async () => Promise.reject(new Error("no"))) as unknown as typeof fetch })).toBeNull();
  });
});
