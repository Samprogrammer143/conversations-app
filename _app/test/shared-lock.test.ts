// One lock for every workspace's window on a PC (main/shared-lock.ts): what one window seals,
// another opens; what a window sealed the old way (its own lock) still opens there and is sealed
// again the shared way, so a workspace's passwords saved from another window open in its own.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Vault, VaultUnavailable, type HelloSigner, type Protector } from "../src/main/browser/vault";
import { sharedProtector, type KeyWrap } from "../src/main/shared-lock";

/** A window's own lock, the old way: only that window opens what it sealed. */
const ownLock = (window: string): Protector => ({
  available: () => true,
  encrypt: (plain) => Buffer.from(`sealed-${window}:${Buffer.from(plain).toString("hex")}`),
  decrypt: (sealed) => {
    const s = sealed.toString();
    if (!s.startsWith(`sealed-${window}:`)) throw new Error("another window's");
    return Buffer.from(s.slice(`sealed-${window}:`.length), "hex").toString();
  },
});
/** The operating system's protection of the shared key (the same for every window of this user). */
const osWrap = (): KeyWrap & { made: number } => {
  const w = {
    made: 0,
    available: () => true,
    protect: (key: Buffer) => (w.made++, Buffer.concat([Buffer.from("os:"), key])),
    unprotect: (sealed: Buffer) => {
      if (!sealed.subarray(0, 3).equals(Buffer.from("os:"))) throw new Error("not this user's");
      return sealed.subarray(3);
    },
  };
  return w;
};
const hello: HelloSigner = async (challenge) => createHash("sha256").update("you").update(challenge).digest();
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "shared-lock-"));

describe("one lock for every workspace's window", () => {
  it("what one window seals, another opens; the key is made once and never kept in the clear", () => {
    const d = tmp();
    const file = path.join(d, "shared-lock.bin");
    const wrap = osWrap();
    const main = sharedProtector(file, wrap, ownLock("main"));
    const ycs = sharedProtector(file, wrap, ownLock("ycs"));
    const sealed = main.encrypt("a key");
    expect(sealed.toString()).not.toContain("a key");
    expect(ycs.decrypt(sealed)).toBe("a key");
    expect(main.decrypt(ycs.encrypt("back"))).toBe("back");
    expect(wrap.made).toBe(1);
    expect(fs.readFileSync(file).subarray(0, 3).toString()).toBe("os:");
  });

  it("a value sealed the old way opens in its own window, is sealed again there, and then opens anywhere", () => {
    const d = tmp();
    const file = path.join(d, "shared-lock.bin");
    const wrap = osWrap();
    const main = sharedProtector(file, wrap, ownLock("main"));
    const ycs = sharedProtector(file, wrap, ownLock("ycs"));
    const old = ownLock("main").encrypt("sealed before");
    expect(main.decrypt(old)).toBe("sealed before");
    expect(() => ycs.decrypt(old)).toThrow();
    expect(ycs.reseal(old)).toBeNull();
    const again = main.reseal(old)!;
    expect(ycs.decrypt(again)).toBe("sealed before");
    expect(main.reseal(again)).toBeNull();
  });

  it("a damaged key file falls back to its copy; with no protection from the system, new values use the window's own lock", () => {
    const d = tmp();
    const file = path.join(d, "shared-lock.bin");
    const wrap = osWrap();
    const sealed = sharedProtector(file, wrap, ownLock("main")).encrypt("kept");
    fs.writeFileSync(file, "garbage");
    expect(sharedProtector(file, wrap, ownLock("ycs")).decrypt(sealed)).toBe("kept");
    const problems: string[] = [];
    const failing: KeyWrap = { available: () => true, protect: () => { throw new Error("no DPAPI"); }, unprotect: () => { throw new Error("no DPAPI"); } };
    const p = sharedProtector(path.join(tmp(), "shared-lock.bin"), failing, ownLock("main"), (why) => problems.push(why));
    const fallback = p.encrypt("still sealed");
    expect(fallback.toString()).toMatch(/^sealed-main:/);
    expect(p.decrypt(fallback)).toBe("still sealed");
    expect(problems).toHaveLength(1);
    expect(p.reseal(fallback)).toBeNull();
  });

  it("a request to be let in that this window can't open (another window made it) is made again", async () => {
    const d = tmp();
    const file = path.join(d, "shared-lock.bin");
    const wrap = osWrap();
    const data = path.join(d, "workspaces", "ycs");
    const first = new Vault(data, ownLock("main"), hello).joinRequest("Home PC");
    expect(first.changes.some((c) => c.path.startsWith("requests/"))).toBe(true);
    // YCS's window can't open Main's old-way request: it asks afresh rather than staying stuck.
    const again = new Vault(data, sharedProtector(file, wrap, ownLock("ycs")), hello).joinRequest("Home PC");
    expect(again.changes.some((c) => c.path.startsWith("requests/"))).toBe(true);
    // Its own fresh request is kept.
    expect(new Vault(data, sharedProtector(file, wrap, ownLock("ycs")), hello).joinRequest("Home PC").changes).toHaveLength(0);
  });

  it("a workspace's passwords saved from another workspace's window open in its own once that window has read them", async () => {
    const d = tmp();
    const file = path.join(d, "shared-lock.bin");
    const wrap = osWrap();
    const data = path.join(d, "workspaces", "ycs");
    // Before: the Main window saved a password into YCS's file with its own lock.
    await new Vault(data, ownLock("main"), hello).save("https://a.example", "me", "pw", false);
    // YCS's own window can't open it with only its own lock (what happened on the PC).
    expect(() => new Vault(data, ownLock("ycs"), hello).list()).toThrow(VaultUnavailable);
    // Now: the Main window reads it once with the shared lock, sealing it again the shared way…
    expect(new Vault(data, sharedProtector(file, wrap, ownLock("main")), hello).list().logins).toHaveLength(1);
    // …and YCS's window opens it.
    const ycs = new Vault(data, sharedProtector(file, wrap, ownLock("ycs")), hello);
    expect(ycs.list().logins.map((l) => l.username)).toEqual(["me"]);
    const id = ycs.list().logins[0].id;
    expect(await ycs.reveal(id, "test")).toBe("pw");
    expect(fs.readFileSync(path.join(data, "browser-passwords.json"), "utf8")).not.toContain("sealed-main:");
  });
});
