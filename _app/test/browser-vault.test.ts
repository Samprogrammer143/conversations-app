// Saved passwords (browser/vault.ts): the list sealed by the operating system, each password
// sealed to a key pair whose private half only Windows Hello (or, without it, the operating
// system) unlocks; nothing in plain text on disk; a file that can't be opened is never overwritten.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { Vault, VaultLocked, VaultUnavailable, type HelloSigner, type Protector } from "../src/main/browser/vault";

/** A stand-in for the operating system's encryption: reversible, and visibly not plain text. */
const protector = (available = true): Protector => ({
  available: () => available,
  encrypt: (plain) => Buffer.from(`sealed:${Buffer.from(plain).toString("hex")}`),
  decrypt: (sealed) => {
    const s = sealed.toString();
    if (!s.startsWith("sealed:")) throw new Error("not ours");
    return Buffer.from(s.slice(7), "hex").toString();
  },
});
/** A stand-in for Windows Hello: the same signature for the same challenge; counts its prompts. */
function hello(answer: "yes" | "no" | "none" = "yes") {
  const asked: string[] = [];
  const sign: HelloSigner = async (challenge, reason) => {
    asked.push(reason);
    if (answer === "no") return "refused";
    if (answer === "none") return "unavailable";
    return createHash("sha256").update("you").update(challenge).digest();
  };
  return { sign, asked };
}
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "browser-vault-"));

describe("saved passwords", () => {
  it("binds a personal fill to the exact site, username and lock, even while Hello is open", async () => {
    const d = dir();
    const h = hello();
    const v = new Vault(d, protector(), h.sign);
    const origin = "https://sign-in.example:8443";
    const s = await v.save(origin, "test", "fixture-only", true);
    for (const other of ["https://sign-in.example", "http://sign-in.example:8443", "https://sign-in.example.invalid:8443"])
      await expect(v.forForm(s.id, other, "test", true, true)).rejects.toThrow(VaultUnavailable);
    await expect(v.forForm(s.id, origin, "other", true, true)).rejects.toThrow(VaultUnavailable);
    expect(h.asked).toHaveLength(1);
    expect(await v.forForm(s.id, origin, "test", false, true)).toBeNull();
    expect((await v.forForm(s.id, origin, "test", true, true)) === "fixture-only").toBe(true);
    expect(h.asked).toHaveLength(3);
    await expect(new Vault(d, protector(), hello("no").sign).forForm(s.id, origin, "test", true, true)).rejects.toThrow(VaultLocked);
    const during = new Vault(d, protector(), async (challenge, reason) => {
      v.remove(s.id);
      return h.sign(challenge, reason);
    });
    await expect(during.forForm(s.id, origin, "test", true, true)).rejects.toThrow(VaultUnavailable);
    const osOnly = new Vault(dir(), protector(), hello("none").sign);
    const saved = await osOnly.save(origin, "test", "fixture-only", false);
    await expect(osOnly.forForm(saved.id, origin, "test", true, true)).rejects.toThrow(VaultLocked);
  });

  it("keeps everything sealed on disk; the list has no passwords; opening one needs Windows Hello", async () => {
    const d = dir();
    const h = hello();
    const v = new Vault(d, protector(), h.sign);
    const saved = await v.save("https://linear.app", "sam@example.com", "hunter2-secret", true);
    expect(h.asked).toHaveLength(1); // the first save sets the lock up
    await v.save("https://github.com", "sam", "other-secret", true);
    expect(h.asked).toHaveLength(1); // later saves don't ask
    const raw = fs.readFileSync(path.join(d, "browser-passwords.json"), "utf8");
    for (const plain of ["hunter2-secret", "sam@example.com", "linear.app"]) expect(raw).not.toContain(plain);
    expect(v.lock()).toBe("hello");
    expect(JSON.stringify(v.list())).not.toContain("hunter2-secret");
    expect(v.forOrigin("https://linear.app")).toHaveLength(1);
    expect(await v.reveal(saved.id, "test")).toBe("hunter2-secret");
    expect(h.asked).toHaveLength(2);
  });

  it("with the operating system's key alone (the OS can read it), the list and the protector can't open passwords without its key", async () => {
    const d = dir();
    const v = new Vault(d, protector(), hello("none").sign);
    const s = await v.save("https://a.example", "me", "pw-1", true);
    expect(v.lock()).toBe("os");
    expect(await v.reveal(s.id, "test")).toBe("pw-1");
    // Someone else's Hello can't open a Hello-locked vault.
    const d2 = dir();
    const mine = new Vault(d2, protector(), hello().sign);
    const s2 = await mine.save("https://a.example", "me", "pw-2", true);
    const theirs = new Vault(d2, protector(), async (c) => createHash("sha256").update("someone else").update(c).digest());
    await expect(theirs.reveal(s2.id, "test")).rejects.toThrow(VaultLocked);
  });

  it("refused Hello opens nothing and, on the first save, saves nothing", async () => {
    const d = dir();
    await expect(new Vault(d, protector(), hello("no").sign).save("https://a.example", "me", "pw", true)).rejects.toThrow(VaultLocked);
    expect(fs.existsSync(path.join(d, "browser-passwords.json"))).toBe(false);
    const v = new Vault(d, protector(), hello().sign);
    const s = await v.save("https://a.example", "me", "pw", true);
    await expect(new Vault(d, protector(), hello("no").sign).reveal(s.id, "test")).rejects.toThrow(VaultLocked);
  });

  it("two saves at once, the first waiting for Windows Hello, keep both", async () => {
    const d = dir();
    let release: () => void = () => {};
    const slow: HelloSigner = (challenge) => new Promise((r) => (release = () => r(createHash("sha256").update("you").update(challenge).digest())));
    const first = new Vault(d, protector(), slow).save("https://a.example", "me", "pw-a", true);
    await new Promise((r) => setTimeout(r, 10));
    const second = await new Vault(d, protector(), hello("none").sign).save("https://b.example", "me", "pw-b", false);
    release();
    await first;
    const v = new Vault(d, protector(), hello().sign);
    expect(v.list().logins.map((l) => l.origin).sort()).toEqual(["https://a.example", "https://b.example"]);
    expect(await v.reveal(second.id, "t")).toBe("pw-b");
  });

  it("changes its lock both ways without losing a password", async () => {
    const v = new Vault(dir(), protector(), hello().sign);
    const s = await v.save("https://a.example", "me", "pw", true);
    await v.setLock("os");
    expect(v.lock()).toBe("os");
    expect(await v.reveal(s.id, "t")).toBe("pw");
    await v.setLock("hello");
    expect(v.lock()).toBe("hello");
    expect(await v.reveal(s.id, "t")).toBe("pw");
  });

  it("replaces a username's password, remembers never, removes, marks used", async () => {
    const v = new Vault(dir(), protector(), hello().sign);
    await v.save("https://a.example", "sam", "one", true);
    const s = await v.save("https://a.example", "sam", "two", true);
    expect(v.list().logins).toHaveLength(1);
    expect(await v.reveal(s.id, "t")).toBe("two");
    v.setNever("https://b.example", true);
    expect(v.never("https://b.example")).toBe(true);
    v.markUsed(s.id);
    expect(v.list().logins[0].used).not.toBeNull();
    expect(v.remove(s.id)).toBe(true);
    expect(v.list().logins).toEqual([]);
  });

  it("refuses without the operating system's encryption; never overwrites a file it can't open; reset keeps it aside", async () => {
    const d = dir();
    await expect(new Vault(d, protector(false)).save("https://a.example", "me", "pw", false)).rejects.toThrow(VaultUnavailable);
    await new Vault(d, protector(), hello().sign).save("https://a.example", "me", "pw", true);
    const file = path.join(d, "browser-passwords.json");
    const before = fs.readFileSync(file, "utf8");
    const other: Protector = { ...protector(), decrypt: () => { throw new Error("another user"); } };
    await expect(new Vault(d, other, hello().sign).save("https://b.example", "me", "pw", true)).rejects.toThrow(VaultUnavailable);
    expect(fs.readFileSync(file, "utf8")).toBe(before);
    new Vault(d, other).reset();
    expect(fs.existsSync(file)).toBe(false);
    expect(fs.readdirSync(d).some((f) => f.startsWith("browser-passwords.json.reset-"))).toBe(true);
    // One this PC can open is deleted, its copy too.
    const d2 = dir();
    await new Vault(d2, protector(), hello().sign).save("https://a.example", "me", "pw", true);
    await new Vault(d2, protector(), hello().sign).save("https://b.example", "me", "pw", true);
    new Vault(d2, protector()).reset();
    expect(fs.readdirSync(d2)).toEqual([]);
  });
});

describe("sign-ins chats may use without asking", () => {
  const site = "https://a.example";
  const fileOf = (d: string) => path.join(d, "browser-passwords.json");
  const onDisk = (d: string) => JSON.parse(fs.readFileSync(fileOf(d), "utf8"));
  async function made(prefer = true) {
    const d = dir();
    const h = hello();
    const v = new Vault(d, protector(), h.sign);
    const a = await v.save(site, "sam", "pw-a", prefer);
    const b = await v.save("https://b.example", "sam", "pw-b", prefer);
    h.asked.length = 0;
    return { d, h, v, a, b };
  }
  /** The app started again: nothing left in its memory. */
  async function restarted(d: string, sign: HelloSigner) {
    vi.resetModules();
    const fresh = await import("../src/main/browser/vault");
    return new fresh.Vault(d, protector(), sign);
  }

  it("is off by default; on asks Windows Hello once, then never; off stops at once and asks nothing", async () => {
    const { d, h, v, a, b } = await made();
    expect(await v.openQuietly(a.id, site)).toBeNull();
    // Opening it once with Windows Hello doesn't turn it on.
    await v.reveal(a.id, "t");
    expect(await v.openQuietly(a.id, site)).toBeNull();
    h.asked.length = 0;
    await v.setQuiet(a.id, true, "why");
    expect(h.asked).toEqual(["why"]);
    // Another Vault of the same folder (each sign-in makes one): still open, no prompt.
    for (let i = 0; i < 3; i++) expect(await new Vault(d, protector(), hello("no").sign).openQuietly(a.id, site)).toBe("pw-a");
    expect(h.asked).toHaveLength(1);
    // Only that one, only for its own site.
    expect(await v.openQuietly(b.id, "https://b.example")).toBeNull();
    for (const o of ["https://a.example.evil.example", "https://a-example", "http://a.example", "https://a.example:8443", "https://sub.a.example"]) expect(await v.openQuietly(a.id, o)).toBeNull();
    expect(v.list().logins.filter((l) => l.quiet).map((l) => l.id)).toEqual([a.id]);
    // Nothing opened lies on disk.
    expect(fs.readFileSync(fileOf(d), "utf8")).not.toContain("pw-a");
    await v.setQuiet(a.id, false, "");
    expect(await v.openQuietly(a.id, site)).toBeNull();
    expect(h.asked).toHaveLength(1);
    expect(onDisk(d).quiet).toEqual({});
  });

  it("a refused Windows Hello turns nothing on", async () => {
    const { d, a } = await made();
    const v = new Vault(d, protector(), hello("no").sign);
    await expect(v.setQuiet(a.id, true, "t")).rejects.toThrow(VaultLocked);
    expect(await v.openQuietly(a.id, site)).toBeNull();
    expect(onDisk(d).quiet).toBeUndefined();
  });

  it("after a restart it asks once more, and that once opens the marked ones only", async () => {
    const { d, v, a, b } = await made();
    const c = await v.save("https://c.example", "sam", "pw-c", true);
    await v.setQuiet(a.id, true, "t");
    await v.setQuiet(b.id, true, "t");
    const h = hello();
    const again = await restarted(d, h.sign);
    expect(await again.openQuietly(a.id, site)).toBeNull();
    expect(h.asked).toHaveLength(0);
    // Windows Hello for something whose card named none of them opens none.
    expect(await again.reveal(c.id, "sign in")).toBe("pw-c");
    expect(await again.openQuietly(a.id, site)).toBeNull();
    h.asked.length = 0;
    const waiting = again.quietWaiting();
    expect(waiting.map((w) => w.origin).sort()).toEqual([site, "https://b.example"]);
    expect(await again.reveal(a.id, "sign in", waiting)).toBe("pw-a");
    expect(again.quietWaiting()).toEqual([]);
    expect(await again.openQuietly(a.id, site)).toBe("pw-a");
    expect(await again.openQuietly(b.id, "https://b.example")).toBe("pw-b");
    expect(await again.openQuietly(c.id, "https://c.example")).toBeNull();
    expect(h.asked).toHaveLength(1);
  });

  it("a mark written into the file, or moved to another sign-in, opens nothing, also after you confirm one sign-in", async () => {
    const { d, v, a, b } = await made();
    await v.setQuiet(a.id, true, "t");
    const f = onDisk(d);
    for (const forged of [f.quiet[a.id], "x", createHash("sha256").update("guess").digest("base64"), true]) {
      fs.writeFileSync(fileOf(d), JSON.stringify({ ...f, quiet: { ...f.quiet, [b.id]: forged } }));
      expect(await v.openQuietly(b.id, "https://b.example")).toBeNull();
      await v.reveal(a.id, "t", [
        { origin: "https://b.example", username: "sam", mark: String(forged) },
        { origin: site, username: "sam", mark: f.quiet[a.id] },
      ]);
      expect(await v.openQuietly(b.id, "https://b.example")).toBeNull();
    }
    // Another site or username under the marked sign-in: its mark no longer counts.
    const swapped = { ...f, logins: { ...f.logins, [a.id]: { ...f.logins[a.id], meta: f.logins[b.id].meta, secret: f.logins[b.id].secret } } };
    fs.writeFileSync(fileOf(d), JSON.stringify(swapped));
    expect(await v.openQuietly(a.id, site)).toBeNull();
    expect(await v.openQuietly(a.id, "https://b.example")).toBeNull();
  });

  it("another saved password put under the marked sign-in never comes out, also after you confirm, also after a restart", async () => {
    const { d, v, a, b } = await made();
    await v.setQuiet(a.id, true, "t");
    const f = onDisk(d);
    const forge = (quiet: string) => fs.writeFileSync(fileOf(d), JSON.stringify({ ...f, quiet: { [a.id]: quiet }, logins: { ...f.logins, [a.id]: { ...f.logins[a.id], secret: f.logins[b.id].secret } } }));
    const mark = f.quiet[a.id] as string;
    // As it was, and with the mark saying it's for the other password.
    const [nonce, , mac] = mark.split("|");
    for (const m of [mark, [nonce, createHash("sha256").update(f.logins[b.id].secret).digest("base64"), mac].join("|")]) {
      forge(m);
      const again = await restarted(d, hello().sign);
      for (const x of [v, again]) {
        expect(await x.openQuietly(a.id, site)).toBeNull();
        await x.reveal(b.id, "t", [{ origin: site, username: "sam", mark: m }, ...x.quietWaiting()]);
        expect(await x.openQuietly(a.id, site)).toBeNull();
      }
    }
  });

  it("turned off, an old file put back turns nothing on again; after a restart its card names it", async () => {
    const { d, v, a, b } = await made();
    await v.setQuiet(a.id, true, "t");
    const old = fs.readFileSync(fileOf(d), "utf8");
    await v.setQuiet(a.id, false, "");
    expect(fs.existsSync(`${fileOf(d)}.bak`)).toBe(false);
    fs.writeFileSync(fileOf(d), old);
    expect(v.list().logins.some((l) => l.quiet)).toBe(false);
    expect(await v.openQuietly(a.id, site)).toBeNull();
    await v.reveal(b.id, "t", [{ origin: site, username: "sam", mark: onDisk(d).quiet[a.id] }]);
    expect(await v.openQuietly(a.id, site)).toBeNull();
    const again = await restarted(d, hello().sign);
    expect(await again.openQuietly(a.id, site)).toBeNull();
    expect(again.quietWaiting().map((w) => w.origin)).toEqual([site]);
    // Turned on again, the old mark still isn't one.
    await v.setQuiet(a.id, true, "t");
    expect(await v.openQuietly(a.id, site)).toBe("pw-a");
    fs.writeFileSync(fileOf(d), old);
    expect(await v.openQuietly(a.id, site)).toBeNull();
  });

  it("names swapped in the file while the card is up open nothing the card didn't name", async () => {
    const { d, v, a, b } = await made();
    const c = await v.save("https://c.example", "sam", "pw-c", true);
    await v.setQuiet(a.id, true, "t");
    await v.setQuiet(c.id, true, "t");
    const old = onDisk(d);
    await v.setQuiet(a.id, false, "");
    const again = await restarted(d, hello().sign);
    fs.writeFileSync(fileOf(d), JSON.stringify({ ...old, logins: { ...old.logins, [a.id]: { ...old.logins[a.id], meta: old.logins[b.id].meta } } }));
    const named = again.quietWaiting();
    expect(named.map((w) => w.origin)).not.toContain(site);
    fs.writeFileSync(fileOf(d), JSON.stringify(old));
    expect(await again.reveal(c.id, "t", named)).toBe("pw-c");
    expect(await again.openQuietly(c.id, "https://c.example")).toBe("pw-c");
    expect(await again.openQuietly(a.id, site)).toBeNull();
  });

  it("one taken away in another window is gone in this one for good", async () => {
    const { d, v, a } = await made();
    await v.setQuiet(a.id, true, "t");
    const old = fs.readFileSync(fileOf(d), "utf8");
    (await restarted(d, hello().sign)).remove(a.id);
    // (It looks at the file about once a second.)
    await new Promise((r) => setTimeout(r, 2600));
    fs.writeFileSync(fileOf(d), old);
    expect(await v.openQuietly(a.id, site)).toBeNull();
  });

  it("never for a site on this PC itself, nor without https", async () => {
    const { v } = await made();
    for (const o of ["http://localhost:3000", "https://localhost", "https://app.localhost:8443", "https://127.0.0.1", "https://127.1.2.3:44", "https://192.168.1.20", "https://my-pc", "https://my-pc.local", "https://[::1]:3000", "http://a.example"]) {
      const l = await v.save(o, "sam", "pw", true);
      await expect(v.setQuiet(l.id, true, "t")).rejects.toThrow(/without asking/);
      expect(await v.openQuietly(l.id, o)).toBeNull();
    }
  });

  it("a password changed before Windows Hello opened it again asks again", async () => {
    const { d, v, a } = await made();
    await v.setQuiet(a.id, true, "t");
    const again = await restarted(d, hello().sign);
    again.edit(a.id, { origin: site, username: "sam", password: "pw-new" });
    expect(again.list().logins.some((l) => l.quiet)).toBe(false);
    expect(again.quietWaiting()).toEqual([]);
    expect(await v.openQuietly(a.id, site)).toBeNull();
  });

  it("a changed site or username turns it off; a new password keeps it, with the new one", async () => {
    const { d, h, v, a } = await made();
    await v.setQuiet(a.id, true, "t");
    await v.edit(a.id, { origin: site, username: "sam", password: "pw-new" });
    expect(await v.openQuietly(a.id, site)).toBe("pw-new");
    await v.save(site, "sam", "pw-newer", true);
    expect(await v.openQuietly(a.id, site)).toBe("pw-newer");
    expect(h.asked).toHaveLength(1);
    await v.edit(a.id, { origin: site, username: "alex", password: null });
    expect(await v.openQuietly(a.id, site)).toBeNull();
    expect(onDisk(d).quiet).toEqual({});
    await v.setQuiet(a.id, true, "t");
    await v.edit(a.id, { origin: "https://c.example", username: "alex", password: null });
    expect(await v.openQuietly(a.id, "https://c.example")).toBeNull();
    expect(await v.openQuietly(a.id, site)).toBeNull();
  });

  it("a password changed on another PC asks again", async () => {
    const { d, v, a } = await made();
    await v.setQuiet(a.id, true, "t");
    // (As a sync writes it: another sealed password under the same sign-in, really sealed.)
    const other = await v.save("https://c.example", "sam", "pw-from-there", true);
    const f = onDisk(d);
    fs.writeFileSync(fileOf(d), JSON.stringify({ ...f, logins: { ...f.logins, [a.id]: { ...f.logins[a.id], secret: f.logins[other.id].secret } } }));
    expect(await v.openQuietly(a.id, site)).toBeNull();
    expect(await v.reveal(a.id, "t", v.quietWaiting())).toBe("pw-from-there");
    expect(await v.openQuietly(a.id, site)).toBeNull();
  });

  it("removing it, or starting again, forgets it", async () => {
    const { d, v, a, b } = await made();
    await v.setQuiet(a.id, true, "t");
    await v.setQuiet(b.id, true, "t");
    v.remove(a.id);
    expect(await v.openQuietly(a.id, site)).toBeNull();
    expect(Object.keys(onDisk(d).quiet)).toEqual([b.id]);
    v.reset();
    expect(await v.openQuietly(b.id, "https://b.example")).toBeNull();
  });

  it("without Windows Hello locking them it works the same, also after a restart; only a real mark counts", async () => {
    const { d, v, a, b } = await made(false);
    expect(v.lock()).toBe("os");
    expect(await v.openQuietly(a.id, site)).toBeNull();
    await v.setQuiet(a.id, true, "t");
    const again = await restarted(d, hello("no").sign);
    expect(await again.openQuietly(a.id, site)).toBe("pw-a");
    const f = onDisk(d);
    fs.writeFileSync(fileOf(d), JSON.stringify({ ...f, quiet: { ...f.quiet, [b.id]: f.quiet[a.id] } }));
    expect(await again.openQuietly(b.id, "https://b.example")).toBeNull();
  });

  it("a lock changed to Windows Hello asks you again before any of them goes on without asking", async () => {
    const { v, a } = await made(false);
    await v.setQuiet(a.id, true, "t");
    await v.setLock("hello");
    expect(v.list().logins.some((l) => l.quiet)).toBe(false);
    await v.reveal(a.id, "t");
    expect(await v.openQuietly(a.id, site)).toBeNull();
  });
});
