// Saved passwords between a workspace's PCs (browser/vault.ts): an in-memory stand-in for the
// repository's _browser folder, and PCs that save, let each other in with the 6-digit code, use
// the recovery phrase, remove, and never lose a password when the folder loses a file.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { joinCode, Vault, VaultLocked, type Change, type Files, type HelloSigner, type Protector } from "../src/main/browser/vault";

const protector = (): Protector => ({
  available: () => true,
  encrypt: (plain) => Buffer.from(`sealed:${Buffer.from(plain).toString("hex")}`),
  decrypt: (sealed) => Buffer.from(sealed.toString().slice(7), "hex").toString(),
});
/** Each PC's own Windows Hello (a different "person" can't make its signatures). */
const hello = (who: string): HelloSigner => async (challenge) => createHash("sha256").update(who).update(challenge).digest();
const pc = (who: string) => new Vault(fs.mkdtempSync(path.join(os.tmpdir(), `vault-${who}-`)), protector(), hello(who));
/** The shared folder: changes applied as the engine would. */
const folder = () => {
  const files: Files = {};
  return {
    files,
    apply: (changes: Change[]) => {
      for (const c of changes) {
        if (c.value === null) delete files[c.path];
        else files[c.path] = JSON.parse(JSON.stringify(c.value));
      }
    },
  };
};
/** One sync: merge, upload what it says. */
const sync = (v: Vault, f: ReturnType<typeof folder>, name: string) => {
  const r = v.merge(f.files, name);
  f.apply(r.changes);
  return r.status;
};
/** Nothing in the folder is a password, a username or a site in plain text. */
const sealed = (f: ReturnType<typeof folder>, ...plain: string[]) => plain.every((p) => !JSON.stringify(f.files).includes(p));

describe("saved passwords between PCs", () => {
  it("the first PC's passwords go up sealed; a second PC is let in with the code and gets them", async () => {
    const shared = folder();
    const home = pc("sam");
    const saved = await home.save("https://linear.app", "sam@example.com", "hunter2-secret", true);
    expect(sync(home, shared, "Home PC")).toMatchObject({ joined: true, pcs: ["Home PC"] });
    expect(shared.files["keys.json"]).toBeTruthy();
    expect(sealed(shared, "hunter2-secret", "sam@example.com", "linear.app")).toBe(true);

    const laptop = pc("sam-laptop");
    expect(sync(laptop, shared, "Laptop")).toMatchObject({ joined: false, othersHave: true });
    const ask = laptop.joinRequest("Laptop");
    shared.apply([ask.change]);
    const seen = sync(home, shared, "Home PC");
    expect(seen.requests).toEqual([{ pcId: expect.any(String), name: "Laptop", code: ask.code }]);
    shared.apply(await home.approve(seen.requests[0].pcId, shared.files, "Home PC"));
    expect(shared.files[`requests/${seen.requests[0].pcId}.json`]).toBeUndefined();
    shared.apply((await laptop.acceptGrant(shared.files, true))!);
    expect(sync(laptop, shared, "Laptop")).toMatchObject({ joined: true });
    expect(laptop.list().logins.map((l) => l.origin)).toEqual(["https://linear.app"]);
    expect(await laptop.reveal(saved.id, "t")).toBe("hunter2-secret");
    expect(Object.keys(shared.files).some((p) => p.startsWith("grants/") || p.startsWith("requests/"))).toBe(false);
  });

  it("a grant made for an older code (the waiting key moved on) isn't taken", async () => {
    const shared = folder();
    const home = pc("sam");
    await home.save("https://a.example", "me", "pw", true);
    sync(home, shared, "Home PC");
    const laptop = pc("sam-laptop");
    const ask = laptop.joinRequest("Laptop");
    shared.apply([ask.change]);
    const id = sync(home, shared, "Home PC").requests[0].pcId;
    const grant = await home.approve(id, shared.files, "Home PC");
    // Someone puts their own key in the request after it was approved: the grant still opens only for the key it was made for.
    const other = pc("someone");
    const theirs = other.joinRequest("Laptop").change.value as { pub: string };
    expect(joinCode(theirs.pub)).not.toBe(ask.code);
    shared.apply(grant);
    expect(laptop.hasGrant(shared.files)).toBe(true);
    expect(other.hasGrant({ ...shared.files, [`grants/${other.pcId()}.json`]: shared.files[`grants/${id}.json`] })).toBe(false);
  });

  it("saves and removals on either PC reach the other; a file the folder loses goes back up", async () => {
    const shared = folder();
    const home = pc("sam");
    const laptop = pc("sam-laptop");
    await home.save("https://a.example", "me", "pw-a", true);
    sync(home, shared, "Home PC");
    shared.apply([laptop.joinRequest("Laptop").change]);
    shared.apply(await home.approve(sync(home, shared, "Home PC").requests[0].pcId, shared.files, "Home PC"));
    shared.apply((await laptop.acceptGrant(shared.files, true))!);
    sync(laptop, shared, "Laptop");

    const b = await laptop.save("https://b.example", "me", "pw-b", true);
    sync(laptop, shared, "Laptop");
    sync(home, shared, "Home PC");
    expect(await home.reveal(b.id, "t")).toBe("pw-b");

    const a = home.list().logins.find((l) => l.origin === "https://a.example")!;
    home.remove(a.id);
    sync(home, shared, "Home PC");
    sync(laptop, shared, "Laptop");
    expect(laptop.list().logins.map((l) => l.origin)).toEqual(["https://b.example"]);

    // The folder loses a file (a sync that had to start again from GitHub's copy): it goes back up.
    delete shared.files[`logins/${b.id}.json`];
    sync(home, shared, "Home PC");
    expect(shared.files[`logins/${b.id}.json`]).toBeTruthy();

    home.setNever("https://bank.example", true);
    sync(home, shared, "Home PC");
    sync(laptop, shared, "Laptop");
    expect(laptop.never("https://bank.example")).toBe(true);
  });

  it("passwords a PC saved before it was let in join the workspace's", async () => {
    const shared = folder();
    const home = pc("sam");
    await home.save("https://a.example", "me", "pw-a", true);
    sync(home, shared, "Home PC");
    const laptop = pc("sam-laptop");
    await laptop.save("https://mine.example", "me", "pw-mine", true);
    expect(sync(laptop, shared, "Laptop")).toMatchObject({ joined: false, waiting: 1 });
    expect(shared.files["keys.json"]).toBeTruthy();
    shared.apply([laptop.joinRequest("Laptop").change]);
    shared.apply(await home.approve(sync(home, shared, "Home PC").requests[0].pcId, shared.files, "Home PC"));
    shared.apply((await laptop.acceptGrant(shared.files, true))!);
    sync(laptop, shared, "Laptop");
    sync(home, shared, "Home PC");
    const mine = home.list().logins.find((l) => l.origin === "https://mine.example")!;
    expect(await home.reveal(mine.id, "t")).toBe("pw-mine");
  });

  it("the recovery phrase lets a PC in with no other PC on; wrong words five times pause it", async () => {
    const shared = folder();
    const home = pc("sam");
    const s = await home.save("https://a.example", "me", "pw-a", true);
    sync(home, shared, "Home PC");
    const rec = await home.newRecovery(shared.files, "Home PC");
    expect(rec.words).toHaveLength(12);
    shared.apply([rec.change]);
    expect(sealed(shared, rec.words.join(" "))).toBe(true);
    expect(sync(home, shared, "Home PC").recovery).toBeTruthy();

    const newPc = pc("sam-new");
    shared.apply(await newPc.useRecovery(rec.words.map((w, i) => `${i + 1}. ${w.toUpperCase()}`).join(",  "), shared.files, true));
    sync(newPc, shared, "New PC");
    expect(await newPc.reveal(s.id, "t")).toBe("pw-a");

    const guesser = pc("guesser");
    const wrong = [...rec.words].reverse().join(" ");
    for (let i = 0; i < 5; i++) await expect(guesser.useRecovery(wrong, shared.files, true)).rejects.toThrow(/don't match/);
    await expect(guesser.useRecovery(rec.words.join(" "), shared.files, true)).rejects.toThrow(/an hour/);
  }, 60_000);

  it("letting a PC in needs this PC's Windows Hello", async () => {
    const shared = folder();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vault-home-"));
    await new Vault(dir, protector(), hello("sam")).save("https://a.example", "me", "pw", true);
    const home = new Vault(dir, protector(), async () => "refused");
    sync(home, shared, "Home PC");
    shared.apply([pc("laptop").joinRequest("Laptop").change]);
    const id = sync(home, shared, "Home PC").requests[0].pcId;
    await expect(home.approve(id, shared.files, "Home PC")).rejects.toThrow(VaultLocked);
  });
});
