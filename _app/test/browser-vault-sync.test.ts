// Saved passwords between a workspace's PCs (browser/vault.ts): an in-memory stand-in for the
// repository's _browser folder, and PCs that save, let each other in by comparing a code, use the
// recovery phrase, remove, and never lose a password when the folder loses a file. Anyone who can
// write to the folder is treated as hostile: their keys, grants and files are never taken.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { pairingCode, Vault, VaultLocked, type Change, type Files, type HelloSigner, type Protector } from "../src/main/browser/vault";

const protector = (): Protector => ({
  available: () => true,
  encrypt: (plain) => Buffer.from(`sealed:${Buffer.from(plain).toString("hex")}`),
  decrypt: (sealed) => Buffer.from(sealed.toString().slice(7), "hex").toString(),
});
/** Each PC's own Windows Hello (a different "person" can't make its signatures). */
const hello = (who: string): HelloSigner => async (challenge) => createHash("sha256").update(who).update(challenge).digest();
const pc = (who: string) => new Vault(fs.mkdtempSync(path.join(os.tmpdir(), `vault-${who}-`)), protector(), hello(who));
/** The shared folder: changes applied as the engine would (a file made once is kept). */
const folder = () => {
  const files: Files = {};
  return {
    files,
    apply: (changes: Change[]) => {
      for (const c of changes) {
        if (c.onlyIfAbsent && files[c.path]) continue;
        if (c.value === null) delete files[c.path];
        else files[c.path] = JSON.parse(JSON.stringify(c.value));
      }
    },
  };
};
type Folder = ReturnType<typeof folder>;
/** One sync: merge, upload what it says. */
const sync = (v: Vault, f: Folder, name: string) => {
  const r = v.merge(f.files, name);
  f.apply(r.changes);
  return r.status;
};
/** Nothing in the folder is a password, a username or a site in plain text. */
const sealed = (f: Folder, ...plain: string[]) => plain.every((p) => !JSON.stringify(f.files).includes(p));
const x25519 = () => {
  const { publicKey } = generateKeyPairSync("x25519");
  return publicKey.export({ type: "spki", format: "der" }).toString("base64");
};

/** The whole pairing, as the two PCs and you do it: ask, answer, both show the code, you confirm on both. */
async function pair(home: Vault, laptop: Vault, shared: Folder) {
  const ask = laptop.joinRequest("Laptop");
  shared.apply(ask.changes);
  const before = sync(home, shared, "Home PC");
  expect(before.requests).toEqual([{ pcId: expect.any(String), name: "Laptop", code: null, answered: false, answeredElsewhere: false }]);
  const id = before.requests[0].pcId;
  shared.apply(home.answer(id, shared.files, "Home PC"));
  const step = await laptop.joinStep(shared.files, true);
  shared.apply(step.changes);
  const code = step.state!.code!;
  expect(code).toMatch(/^[a-z]+( [a-z]+){3}$/);
  expect(sync(home, shared, "Home PC").requests[0].code).toBe(code);
  laptop.confirmJoin(code);
  shared.apply(await home.approve(id, code, shared.files));
  const done = await laptop.joinStep(shared.files, true);
  shared.apply(done.changes);
  return { id, code, joined: done.joined };
}

describe("typed in, changed, and a PC taken off", () => {
  it("only exports signed fields and refuses a damaged local login", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vault-fields-"));
    const v = new Vault(dir, protector(), hello("One"));
    const { id } = await v.add("https://docs.example.com", "alex", "synthetic", true);
    const file = path.join(dir, "browser-passwords.json");
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    data.logins[id].password = "extra-plain-field";
    fs.writeFileSync(file, JSON.stringify(data));
    expect(JSON.stringify(v.merge({}, "One").changes).includes("extra-plain-field")).toBe(false);
    data.logins[id].secret = "changed";
    fs.writeFileSync(file, JSON.stringify(data));
    expect(() => v.merge({}, "One")).toThrow(/verified/);
  });

  const login = (v: Vault) => v.list().logins[0];
  it("one you type is saved like the rest, never over one that is there", async () => {
    const v = pc("sam");
    await v.add("https://docs.example.com", "alex", "first-secret", true);
    await expect(v.add("https://docs.example.com", "alex", "other", true)).rejects.toThrow(/saved already/);
    await v.add("https://docs.example.com", "sam", "second", true);
    expect(v.list().logins.length).toBe(2);
  });
  it("a change keeps the password unless there is a new one, and reaches the other PC", async () => {
    const shared = folder();
    const home = pc("sam");
    const laptop = pc("sam-laptop");
    await home.add("https://docs.example.com", "alex", "first-secret", true);
    sync(home, shared, "Home PC");
    expect((await pair(home, laptop, shared)).joined).toBe(true);
    sync(laptop, shared, "Laptop");
    const { id, created } = login(home);
    await new Promise((r) => setTimeout(r, 5));
    expect(home.edit(id, { origin: "https://docs.example.com", username: "alex@example.com", password: null })).toMatchObject({ id, username: "alex@example.com", created });
    sync(home, shared, "Home PC");
    sync(laptop, shared, "Laptop");
    expect(login(laptop).username).toBe("alex@example.com");
    expect(await laptop.reveal(id, "test")).toBe("first-secret");
    await new Promise((r) => setTimeout(r, 5));
    home.edit(id, { origin: "https://docs.example.com", username: "alex@example.com", password: "new-secret" });
    sync(home, shared, "Home PC");
    sync(laptop, shared, "Laptop");
    expect(await laptop.reveal(id, "test")).toBe("new-secret");
    expect(sealed(shared, "first-secret", "new-secret", "alex@example.com")).toBe(true);
  });
  it("a change can't make two of the same, nor bring back one that is gone", async () => {
    const v = pc("sam");
    await v.add("https://a.example.com", "alex", "a", true);
    const b = await v.add("https://b.example.com", "alex", "b", true);
    expect(() => v.edit(b.id, { origin: "https://a.example.com", username: "alex", password: null })).toThrow(/saved already/);
    v.remove(b.id);
    expect(() => v.edit(b.id, { origin: "https://b.example.com", username: "alex", password: "x" })).toThrow(/isn't saved any more/);
  });
  it("a PC taken off drops its copy, and can ask again; the others keep theirs", async () => {
    const shared = folder();
    const home = pc("sam");
    const laptop = pc("sam-laptop");
    await home.add("https://docs.example.com", "alex", "secret", true);
    sync(home, shared, "Home PC");
    await pair(home, laptop, shared);
    sync(laptop, shared, "Laptop");
    const both = sync(laptop, shared, "Laptop");
    expect([both.pcs.sort(), Object.keys(both.added!).sort()]).toEqual([["Home PC", "Laptop"], ["Home PC", "Laptop"]]);
    shared.apply(home.drop("Laptop", shared.files));
    expect(sync(laptop, shared, "Laptop")).toMatchObject({ joined: false, othersHave: true, dropped: true });
    expect(laptop.list().logins).toEqual([]);
    expect(sync(home, shared, "Home PC").pcs).toEqual(["Home PC"]);
    expect(login(home).username).toBe("alex");
    expect((await pair(home, laptop, shared)).joined).toBe(true);
    expect(sync(laptop, shared, "Laptop").joined).toBe(true);
    expect(login(laptop).username).toBe("alex");
  });
  it("only a PC that has the passwords can take one off", async () => {
    const shared = folder();
    const home = pc("sam");
    const laptop = pc("sam-laptop");
    await home.add("https://docs.example.com", "alex", "secret", true);
    sync(home, shared, "Home PC");
    const { id } = await pair(home, laptop, shared);
    sync(laptop, shared, "Laptop");
    shared.files[`dropped/${id}.json`] = { at: new Date().toISOString(), mac: "made up" };
    expect(sync(laptop, shared, "Laptop").joined).toBe(true);
    expect(login(laptop).username).toBe("alex");
    expect(pc("stranger").drop("Home PC", shared.files)).toEqual([]);
    // (Nor itself, by its own name.)
    expect(home.drop("Home PC", shared.files)).toEqual([]);
  });
});

describe("saved passwords between PCs", () => {
  it("the first PC's passwords go up sealed; a second PC is let in once both show the same code", async () => {
    const shared = folder();
    const home = pc("sam");
    const saved = await home.save("https://linear.app", "sam@example.com", "hunter2-secret", true);
    expect(sync(home, shared, "Home PC")).toMatchObject({ joined: true, pcs: ["Home PC"] });
    expect(shared.files["keys.json"]).toBeTruthy();
    expect(sealed(shared, "hunter2-secret", "sam@example.com", "linear.app")).toBe(true);

    const laptop = pc("sam-laptop");
    expect(sync(laptop, shared, "Laptop")).toMatchObject({ joined: false, othersHave: true });
    expect((await pair(home, laptop, shared)).joined).toBe(true);
    expect(sync(laptop, shared, "Laptop")).toMatchObject({ joined: true });
    expect(laptop.list().logins.map((l) => l.origin)).toEqual(["https://linear.app"]);
    expect(await laptop.reveal(saved.id, "t")).toBe("hunter2-secret");
    expect(Object.keys(shared.files).some((p) => /^(grants|requests|answers|reveals)\//.test(p))).toBe(false);
  });

  it("the grant isn't taken until you say the codes match", async () => {
    const shared = folder();
    const home = pc("sam");
    await home.save("https://a.example", "me", "pw", true);
    sync(home, shared, "Home PC");
    const laptop = pc("sam-laptop");
    shared.apply(laptop.joinRequest("Laptop").changes);
    const id = sync(home, shared, "Home PC").requests[0].pcId;
    shared.apply(home.answer(id, shared.files, "Home PC"));
    shared.apply((await laptop.joinStep(shared.files, true)).changes);
    const code = sync(home, shared, "Home PC").requests[0].code!;
    shared.apply(await home.approve(id, code, shared.files));
    expect((await laptop.joinStep(shared.files, true)).joined).toBe(false);
    expect(() => laptop.confirmJoin("000 000")).toThrow(/changed/);
  });

  it("someone in between who swaps the asking PC's key gets no code to match and no grant", async () => {
    const shared = folder();
    const home = pc("sam");
    await home.save("https://a.example", "me", "pw", true);
    sync(home, shared, "Home PC");
    const laptop = pc("sam-laptop");
    const ask = laptop.joinRequest("Laptop");
    shared.apply(ask.changes);
    const id = ask.changes[0].path.slice(9, -5);
    // The attacker puts their own key (and their own commitment) in the request.
    const evilNonce = randomBytes(16).toString("base64");
    const evilPub = x25519();
    shared.files[`requests/${id}.json`] = { name: "Laptop", pub: evilPub, commit: createHash("sha256").update(`conversations pairing commit|${evilPub}|${evilNonce}`).digest("hex"), at: new Date().toISOString() };
    shared.apply(home.answer(id, shared.files, "Home PC"));
    // The real laptop ignores an answer made for another key: it shows no code.
    const step = await laptop.joinStep(shared.files, true);
    expect(step.state?.code).toBeNull();
    expect(step.changes).toEqual([]);
    // The attacker reveals; Home PC shows a code, but the laptop never shows that one.
    shared.files[`reveals/${id}.json`] = { nonce: evilNonce, for: evilPub, at: new Date().toISOString() };
    const homeCode = sync(home, shared, "Home PC").requests[0].code;
    expect(homeCode).toMatch(/^[a-z]+( [a-z]+){3}$/);
    expect((await laptop.joinStep(shared.files, true)).state?.code).toBeNull();
  });

  it("an answer from someone other than your PC makes a code your PC never shows", async () => {
    const shared = folder();
    const home = pc("sam");
    await home.save("https://a.example", "me", "pw", true);
    sync(home, shared, "Home PC");
    const laptop = pc("sam-laptop");
    const ask = laptop.joinRequest("Laptop");
    shared.apply(ask.changes);
    const id = ask.changes[0].path.slice(9, -5);
    // The attacker answers first, as "Home PC".
    shared.files[`answers/${id}.json`] = { by: "evil", name: "Home PC", pub: x25519(), nonce: randomBytes(16).toString("base64"), for: (ask.changes[0].value as { pub: string }).pub, at: new Date().toISOString() };
    const step = await laptop.joinStep(shared.files, true);
    shared.apply(step.changes);
    expect(step.state?.code).toMatch(/^[a-z]+( [a-z]+){3}$/);
    // Home PC sees it's being answered elsewhere: no code to compare, and it can't approve.
    const seen = sync(home, shared, "Home PC").requests[0];
    expect(seen).toMatchObject({ code: null, answeredElsewhere: true });
    expect(home.answer(id, shared.files, "Home PC")).toEqual([]);
    await expect(home.approve(id, step.state!.code!, shared.files)).rejects.toThrow();
  });

  it("the code depends on both PCs' numbers: the asker's is committed to before it sees the other's", () => {
    const a = x25519();
    const b = x25519();
    expect(pairingCode(a, b, "n1", "n2")).not.toBe(pairingCode(a, b, "n1", "n3"));
    expect(pairingCode(a, b, "n1", "n2")).not.toBe(pairingCode(a, x25519(), "n1", "n2"));
  });

  it("a joined PC never takes keys someone else put in the repository", async () => {
    const shared = folder();
    const home = pc("sam");
    await home.save("https://a.example", "me", "pw", true);
    sync(home, shared, "Home PC");
    sync(home, shared, "Home PC");
    const theirs = pc("attacker");
    await theirs.save("https://x.example", "x", "x", true);
    const evil = folder();
    sync(theirs, evil, "Evil");
    shared.files["keys.json"] = evil.files["keys.json"];
    const before = JSON.stringify(shared.files);
    const r = home.merge(shared.files, "Home PC");
    expect(r.status).toMatchObject({ tampered: true });
    expect(r.changes).toEqual([]);
    expect(JSON.stringify(shared.files)).toBe(before);
    expect(home.list().logins).toHaveLength(1);
    // A grant sealed to the laptop by someone else, and keys swapped, aren't taken either: the laptop never confirmed a code.
  });

  it("files not signed by the workspace's PCs are ignored; an old copy doesn't roll a change back", async () => {
    const shared = folder();
    const home = pc("sam");
    const laptop = pc("sam-laptop");
    const a = await home.save("https://a.example", "me", "pw-1", true);
    sync(home, shared, "Home PC");
    await pair(home, laptop, shared);
    sync(laptop, shared, "Laptop");
    const old = JSON.parse(JSON.stringify(shared.files[`logins/${a.id}.json`]));

    // Forged: a removal with no valid signature, a login copied under another id, a "never" entry.
    shared.files[`removed/${a.id}.json`] = { id: a.id, at: new Date(Date.now() + 1000).toISOString(), mac: "AAAA" };
    shared.files["logins/forgedforged.json"] = { ...old, id: "forgedforged" };
    shared.files["never/aaaaaaaaaaaa.json"] = { meta: old.meta, on: true, updated: new Date().toISOString(), mac: "AAAA" };
    sync(laptop, shared, "Laptop");
    expect(laptop.list().logins.map((l) => l.id)).toEqual([a.id]);
    expect(laptop.list().never).toEqual([]);
    delete shared.files[`removed/${a.id}.json`];

    // Changed on Home PC, then someone puts the old (validly signed) copy back: the laptop keeps the newer one.
    await new Promise((r) => setTimeout(r, 5));
    await home.save("https://a.example", "me", "pw-2", true);
    sync(home, shared, "Home PC");
    sync(laptop, shared, "Laptop");
    shared.files[`logins/${a.id}.json`] = old;
    sync(laptop, shared, "Laptop");
    expect(await laptop.reveal(a.id, "t")).toBe("pw-2");
  });

  it("saves and removals on either PC reach the other; a file the folder loses goes back up", async () => {
    const shared = folder();
    const home = pc("sam");
    const laptop = pc("sam-laptop");
    await home.save("https://a.example", "me", "pw-a", true);
    sync(home, shared, "Home PC");
    await pair(home, laptop, shared);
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

    // "Never for this site" on one PC, then undone (saving there) on the other: the newer wins on both.
    home.setNever("https://bank.example", true);
    sync(home, shared, "Home PC");
    sync(laptop, shared, "Laptop");
    expect(laptop.never("https://bank.example")).toBe(true);
    await new Promise((r) => setTimeout(r, 5));
    laptop.setNever("https://bank.example", false);
    sync(laptop, shared, "Laptop");
    sync(home, shared, "Home PC");
    expect(home.never("https://bank.example")).toBe(false);
  });

  it("a removal made before a newer save doesn't remove it", async () => {
    const shared = folder();
    const home = pc("sam");
    const laptop = pc("sam-laptop");
    const a = await home.save("https://a.example", "me", "pw-a", true);
    sync(home, shared, "Home PC");
    await pair(home, laptop, shared);
    sync(laptop, shared, "Laptop");
    laptop.remove(a.id);
    await new Promise((r) => setTimeout(r, 5));
    await home.save("https://a.example", "me", "pw-new", true);
    sync(home, shared, "Home PC");
    sync(laptop, shared, "Laptop");
    sync(home, shared, "Home PC");
    expect(await home.reveal(a.id, "t")).toBe("pw-new");
    expect(await laptop.reveal(a.id, "t")).toBe("pw-new");
  });

  it("passwords a PC saved before it was let in join the workspace's", async () => {
    const shared = folder();
    const home = pc("sam");
    await home.save("https://a.example", "me", "pw-a", true);
    sync(home, shared, "Home PC");
    const laptop = pc("sam-laptop");
    await laptop.save("https://mine.example", "me", "pw-mine", true);
    expect(sync(laptop, shared, "Laptop")).toMatchObject({ joined: false, waiting: 1 });
    expect((await pair(home, laptop, shared)).joined).toBe(true);
    sync(laptop, shared, "Laptop");
    sync(home, shared, "Home PC");
    const mine = home.list().logins.find((l) => l.origin === "https://mine.example")!;
    expect(await home.reveal(mine.id, "t")).toBe("pw-mine");
  });

  it("the recovery phrase lets a PC in with no other PC on; a typo isn't a try; wrong words five times pause it", async () => {
    const shared = folder();
    const home = pc("sam");
    const s = await home.save("https://a.example", "me", "pw-a", true);
    sync(home, shared, "Home PC");
    sync(home, shared, "Home PC");
    const rec = await home.newRecovery(shared.files, "Home PC");
    expect(rec.words).toHaveLength(12);
    shared.apply([rec.change]);
    expect(sealed(shared, rec.words.join(" "))).toBe(true);
    expect(sync(home, shared, "Home PC").recovery).toBeTruthy();
    expect(home.recoveryOk(shared.files)).toBe(true);

    const newPc = pc("sam-new");
    shared.apply(await newPc.useRecovery(rec.words.map((w, i) => `${i + 1}. ${w.toUpperCase()}`).join(",  "), shared.files, true));
    sync(newPc, shared, "New PC");
    expect(await newPc.reveal(s.id, "t")).toBe("pw-a");

    const guesser = pc("guesser");
    for (let i = 0; i < 6; i++) await expect(guesser.useRecovery(["zzzzqq", ...rec.words.slice(1)].join(" "), shared.files, true)).rejects.toThrow(/spelling/);
    const wrong = [...rec.words].reverse().join(" ");
    for (let i = 0; i < 5; i++) await expect(guesser.useRecovery(wrong, shared.files, true)).rejects.toThrow(/don't match/);
    await expect(guesser.useRecovery(rec.words.join(" "), shared.files, true)).rejects.toThrow(/an hour/);
  }, 90_000);

  it("a recovery phrase or keys someone else put in the repository let nobody in", async () => {
    const shared = folder();
    const home = pc("sam");
    await home.save("https://a.example", "me", "pw-a", true);
    sync(home, shared, "Home PC");
    sync(home, shared, "Home PC");
    const rec = await home.newRecovery(shared.files, "Home PC");
    shared.apply([rec.change]);
    // Their own phrase, over the workspace's: Home PC says so (it isn't signed).
    const theirs = pc("attacker");
    await theirs.save("https://x.example", "x", "x", true);
    const evil = folder();
    sync(theirs, evil, "Evil");
    sync(theirs, evil, "Evil");
    const evilRec = await theirs.newRecovery(evil.files, "Evil");
    expect(home.recoveryOk({ ...shared.files, "recovery.json": evilRec.change.value })).toBe(false);
    // The real phrase with the public key swapped for theirs: the new PC refuses the keys.
    const swapped = { ...shared.files, "keys.json": { ...(shared.files["keys.json"] as object), pub: (evil.files["keys.json"] as { pub: string }).pub } };
    await expect(pc("sam-new").useRecovery(rec.words.join(" "), swapped, true)).rejects.toThrow(/don't open/);
  }, 90_000);

  it("letting a PC in needs this PC's Windows Hello", async () => {
    const shared = folder();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vault-home-"));
    await new Vault(dir, protector(), hello("sam")).save("https://a.example", "me", "pw", true);
    const home = new Vault(dir, protector(), async () => "refused");
    sync(home, shared, "Home PC");
    const laptop = pc("laptop");
    shared.apply(laptop.joinRequest("Laptop").changes);
    const id = sync(home, shared, "Home PC").requests[0].pcId;
    shared.apply(home.answer(id, shared.files, "Home PC"));
    shared.apply((await laptop.joinStep(shared.files, true)).changes);
    const code = sync(home, shared, "Home PC").requests[0].code!;
    await expect(home.approve(id, code, shared.files)).rejects.toThrow(VaultLocked);
  });

  it("a request dated in the future, or old, isn't shown", async () => {
    const shared = folder();
    const home = pc("sam");
    await home.save("https://a.example", "me", "pw", true);
    sync(home, shared, "Home PC");
    shared.files["requests/futurepc1.json"] = { name: "Future", pub: x25519(), commit: "c", at: new Date(Date.now() + 3_600_000).toISOString() };
    shared.files["requests/oldpc0001.json"] = { name: "Old", pub: x25519(), commit: "c", at: new Date(Date.now() - 3_600_000).toISOString() };
    shared.files["requests/nanpc0001.json"] = { name: "NaN", pub: x25519(), commit: "c", at: "not a date" };
    expect(sync(home, shared, "Home PC").requests).toEqual([]);
  });

  it("changing the lock keeps no copy under the old one", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vault-lock-"));
    const v = new Vault(dir, protector(), hello("sam"));
    await v.save("https://a.example", "me", "pw", false);
    await v.save("https://b.example", "me", "pw", false);
    expect(fs.existsSync(path.join(dir, "browser-passwords.json.bak"))).toBe(true);
    await v.setLock("hello");
    expect(fs.existsSync(path.join(dir, "browser-passwords.json.bak"))).toBe(false);
  });

  it("a request swapped after this PC answered (to grind the same code) is never the one let in", async () => {
    const shared = folder();
    const home = pc("sam");
    await home.save("https://a.example", "me", "pw", true);
    sync(home, shared, "Home PC");
    const laptop = pc("sam-laptop");
    const ask = laptop.joinRequest("Laptop");
    shared.apply(ask.changes);
    const id = ask.changes[0].path.slice(9, -5);
    shared.apply(home.answer(id, shared.files, "Home PC"));
    shared.apply((await laptop.joinStep(shared.files, true)).changes);
    const code = sync(home, shared, "Home PC").requests[0].code!;
    // The attacker swaps in their own key and commitment, with the answer re-pointed at it, and reveals.
    const ans = shared.files[`answers/${id}.json`] as Record<string, unknown>;
    const evilPub = x25519();
    const evilNonce = "evil-nonce";
    shared.files[`requests/${id}.json`] = { name: "Laptop", pub: evilPub, commit: createHash("sha256").update(`conversations pairing commit|${evilPub}|${evilNonce}`).digest("hex"), at: new Date().toISOString() };
    shared.files[`answers/${id}.json`] = { ...ans, for: evilPub };
    shared.files[`reveals/${id}.json`] = { nonce: evilNonce, for: evilPub, at: new Date().toISOString() };
    // Home PC shows no code for it, and approving with the code the user saw is refused.
    const seen = home.merge(shared.files, "Home PC").status.requests[0];
    expect(seen.code).toBeNull();
    await expect(home.approve(id, code, shared.files)).rejects.toThrow();
  });

  it("a request made again (the old one ran out) is answered again, and a lost reveal goes up again", async () => {
    const shared = folder();
    const home = pc("sam");
    await home.save("https://a.example", "me", "pw", true);
    sync(home, shared, "Home PC");
    const laptop = pc("sam-laptop");
    const first = laptop.joinRequest("Laptop");
    shared.apply(first.changes);
    const id = first.changes[0].path.slice(9, -5);
    shared.apply(home.answer(id, shared.files, "Home PC"));
    // Its request runs out: made again, and the old answer cleared with it.
    const f = JSON.parse(fs.readFileSync(path.join((laptop as unknown as { dataDir: string }).dataDir, "browser-passwords.json"), "utf8"));
    f.asking.created = new Date(Date.now() - 20 * 60_000).toISOString();
    fs.writeFileSync(path.join((laptop as unknown as { dataDir: string }).dataDir, "browser-passwords.json"), JSON.stringify(f));
    const again = laptop.joinRequest("Laptop");
    shared.apply(again.changes);
    expect(shared.files[`answers/${id}.json`]).toBeUndefined();
    const seen = sync(home, shared, "Home PC").requests[0];
    expect(seen).toMatchObject({ answered: false, answeredElsewhere: false });
    shared.apply(home.answer(id, shared.files, "Home PC"));
    // The reveal's upload is lost: the next step sends it again.
    const step = await laptop.joinStep(shared.files, true);
    expect(step.changes.some((c) => c.path === `reveals/${id}.json`)).toBe(true);
    const again2 = await laptop.joinStep(shared.files, true);
    expect(again2.changes.some((c) => c.path === `reveals/${id}.json`)).toBe(true);
    shared.apply(again2.changes);
    const code = sync(home, shared, "Home PC").requests[0].code!;
    expect(code).toBe(again2.state!.code);
    laptop.confirmJoin(code);
    shared.apply(await home.approve(id, code, shared.files));
    expect((await laptop.joinStep(shared.files, true)).joined).toBe(true);
  });

  it("a password saved while Windows Hello asks (to approve a PC) isn't lost", async () => {
    const shared = folder();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vault-slow-"));
    let during: (() => Promise<void>) | null = null;
    const slowHello: HelloSigner = async (challenge, reason) => {
      if (during && reason.startsWith("Let a PC")) {
        const d = during;
        during = null;
        await d();
      }
      return hello("sam")(challenge, reason);
    };
    const home = new Vault(dir, protector(), slowHello);
    await home.save("https://a.example", "me", "pw", true);
    sync(home, shared, "Home PC");
    const laptop = pc("sam-laptop");
    shared.apply(laptop.joinRequest("Laptop").changes);
    const id = sync(home, shared, "Home PC").requests[0].pcId;
    shared.apply(home.answer(id, shared.files, "Home PC"));
    shared.apply((await laptop.joinStep(shared.files, true)).changes);
    const code = sync(home, shared, "Home PC").requests[0].code!;
    during = async () => {
      await new Vault(dir, protector(), hello("sam")).save("https://b.example", "me", "pw-b", true);
    };
    shared.apply(await home.approve(id, code, shared.files));
    expect(home.list().logins.map((l) => l.origin).sort()).toEqual(["https://a.example", "https://b.example"]);
  });

  it("a 'never' entry copied under another name, or a recovery phrase with its salt swapped, isn't taken", async () => {
    const shared = folder();
    const home = pc("sam");
    const laptop = pc("sam-laptop");
    await home.save("https://a.example", "me", "pw", true);
    sync(home, shared, "Home PC");
    await pair(home, laptop, shared);
    home.setNever("https://bank.example", true);
    sync(home, shared, "Home PC");
    const [p, v] = Object.entries(shared.files).find(([k]) => k.startsWith("never/"))!;
    shared.files["never/copiedcopied1.json"] = v;
    home.setNever("https://bank.example", false);
    sync(home, shared, "Home PC");
    sync(laptop, shared, "Laptop");
    expect(p).not.toBe("never/copiedcopied1.json");
    expect(laptop.never("https://bank.example")).toBe(false);

    const rec = await home.newRecovery(shared.files, "Home PC");
    shared.apply([rec.change]);
    expect(home.recoveryOk(shared.files)).toBe(true);
    const r = shared.files["recovery.json"] as Record<string, unknown>;
    expect(home.recoveryOk({ ...shared.files, "recovery.json": { ...r, salt: randomBytes(16).toString("base64") } })).toBe(false);
  }, 60_000);

  it("this PC answers three requests an hour in all, whatever the asking PCs call themselves", async () => {
    const shared = folder();
    const home = pc("sam");
    await home.save("https://a.example", "me", "pw", true);
    sync(home, shared, "Home PC");
    let n = 0;
    let id = "";
    const ask = () => {
      id = `keepschanging${n++}`;
      const pub = x25519();
      shared.files[`requests/${id}.json`] = { name: "Laptop", pub, commit: createHash("sha256").update(`conversations pairing commit|${pub}|n`).digest("hex"), at: new Date().toISOString() };
    };
    for (let i = 0; i < 3; i++) {
      ask();
      const answered = home.answer(id, shared.files, "Home PC");
      expect(answered).toHaveLength(1);
      shared.apply(answered);
    }
    ask();
    expect(() => home.answer(id, shared.files, "Home PC")).toThrow(/three requests this hour/);
  });

  it("after its keys were replaced, a PC can put its own back and carry on", async () => {
    const shared = folder();
    const home = pc("sam");
    await home.save("https://a.example", "me", "pw", true);
    sync(home, shared, "Home PC");
    sync(home, shared, "Home PC");
    const mine = shared.files["keys.json"];
    shared.files["keys.json"] = { ...(mine as object), id: "someoneelse1" };
    expect(sync(home, shared, "Home PC")).toMatchObject({ tampered: true });
    shared.apply(home.republishKeys());
    expect(shared.files["keys.json"]).toEqual(mine);
    expect(sync(home, shared, "Home PC").tampered).toBeUndefined();
    expect(pc("fresh").republishKeys()).toEqual([]);
  });
});
