// Saved passwords (browser/vault.ts): the list sealed by the operating system, each password
// sealed to a key pair whose private half only Windows Hello (or, without it, the operating
// system) unlocks; nothing in plain text on disk; a file that can't be opened is never overwritten.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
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
