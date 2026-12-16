// Saved passwords (browser/vault.ts): sealed on disk, never listed with their passwords, replaced
// rather than duplicated, "never for this site", and a file that can't be opened is never overwritten.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Vault, VaultUnavailable, type Protector } from "../src/main/browser/vault";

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
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "browser-vault-"));

describe("saved passwords", () => {
  it("keeps passwords sealed on disk and out of the list", () => {
    const d = dir();
    const v = new Vault(d, protector());
    v.save("https://linear.app", "sam@example.com", "hunter2-secret");
    const raw = fs.readFileSync(path.join(d, "browser-passwords.json"), "utf8");
    expect(raw).not.toContain("hunter2-secret");
    expect(raw).not.toContain("sam@example.com");
    const { logins } = v.list();
    expect(logins).toHaveLength(1);
    expect(logins[0]).toMatchObject({ origin: "https://linear.app", username: "sam@example.com" });
    expect(JSON.stringify(logins)).not.toContain("hunter2-secret");
    expect(v.forOrigin("https://linear.app")[0].password).toBe("hunter2-secret");
    expect(v.forOrigin("https://other.app")).toEqual([]);
  });

  it("replaces a site's password for the same username, and knows what's already saved", () => {
    const v = new Vault(dir(), protector());
    v.save("https://linear.app", "sam", "one");
    v.save("https://linear.app", "sam", "two");
    v.save("https://linear.app", "ahmet", "three");
    expect(v.list().logins).toHaveLength(2);
    expect(v.has("https://linear.app", "sam", "two")).toBe(true);
    expect(v.has("https://linear.app", "sam", "one")).toBe(false);
  });

  it("remembers never for a site until a password is saved there", () => {
    const v = new Vault(dir(), protector());
    v.setNever("https://bank.example", true);
    expect(v.never("https://bank.example")).toBe(true);
    v.save("https://bank.example", "me", "pw");
    expect(v.never("https://bank.example")).toBe(false);
  });

  it("removes one and marks one used", () => {
    const v = new Vault(dir(), protector());
    const a = v.save("https://a.example", "me", "pw");
    v.markUsed(a.id);
    expect(v.list().logins[0].used).not.toBeNull();
    expect(v.remove(a.id)).toBe(true);
    expect(v.remove(a.id)).toBe(false);
    expect(v.list().logins).toEqual([]);
  });

  it("refuses to work without the operating system's encryption, and never overwrites a file it can't open", () => {
    const d = dir();
    expect(() => new Vault(d, protector(false)).save("https://a.example", "me", "pw")).toThrow(VaultUnavailable);
    new Vault(d, protector()).save("https://a.example", "me", "pw");
    const before = fs.readFileSync(path.join(d, "browser-passwords.json"), "utf8");
    const other: Protector = { ...protector(), decrypt: () => { throw new Error("another user"); } };
    expect(() => new Vault(d, other).save("https://b.example", "me", "pw")).toThrow(VaultUnavailable);
    expect(fs.readFileSync(path.join(d, "browser-passwords.json"), "utf8")).toBe(before);
  });
});
