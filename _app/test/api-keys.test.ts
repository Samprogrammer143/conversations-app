// API keys (Settings > Keys, Figma K1, K2): kept in the saved-password store (browser/vault.ts),
// given to chats (chat-keys.ts) or only you, synced between a workspace's PCs, sealed throughout.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Vault, VaultLocked, secretHint, type Change, type Files, type HelloSigner, type Protector } from "../src/main/browser/vault";
import { chatKeys, keyNameAllowed, parseEnvFile, setChatKeys } from "../src/main/chat-keys";

const protector = (): Protector => ({
  available: () => true,
  encrypt: (plain) => Buffer.from(`sealed:${Buffer.from(plain).toString("hex")}`),
  decrypt: (sealed) => Buffer.from(sealed.toString().slice(7), "hex").toString(),
});
const hello = (who: string, log: string[] = []): HelloSigner => async (challenge, reason) => {
  log.push(reason);
  return createHash("sha256").update(who).update(challenge).digest();
};
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "vault-keys-"));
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
const sync = (v: Vault, f: Folder, name: string) => {
  const r = v.merge(f.files, name);
  f.apply(r.changes);
  return r.status;
};
async function pair(home: Vault, laptop: Vault, shared: Folder) {
  const ask = laptop.joinRequest("Laptop");
  shared.apply(ask.changes);
  const id = sync(home, shared, "Home PC").requests[0].pcId;
  shared.apply(home.answer(id, shared.files, "Home PC"));
  const step = await laptop.joinStep(shared.files, true);
  shared.apply(step.changes);
  const code = step.state!.code!;
  laptop.confirmJoin(code);
  sync(home, shared, "Home PC");
  shared.apply(await home.approve(id, code, shared.files));
  shared.apply((await laptop.joinStep(shared.files, true)).changes);
}

const OPENAI = "sk-proj-abcdefghijklmnop1234567890";
const STRIPE = "sk_live_qwertyuiopasdfghjkl91c";

describe("API keys", () => {
  it("one for Percy's calls is used without a prompt, copied only with Windows Hello, never a chat's, and goes to your other PCs", async () => {
    const asked: string[] = [];
    const v = new Vault(dir(), protector(), hello("me", asked));
    const k = await v.saveSecret("OPENAI_KEY_FOR_CALLS", OPENAI, false, true, "calls");
    asked.length = 0;
    expect(v.usedFor("calls")).toBe(OPENAI);
    expect(asked).toEqual([]);
    expect(v.chatSecrets()).toEqual({});
    expect(v.secretList()[0]).toMatchObject({ use: "calls", chats: false });
    await expect(v.setSecretChats(k.id, true)).rejects.toThrow(/only for Percy's calls/);
    expect(await v.revealSecret(k.id, false)).toBe(OPENAI);
    expect(asked).toHaveLength(1);
    const laptop = new Vault(dir(), protector(), hello("me too"));
    const shared = folder();
    await pair(v, laptop, shared);
    sync(laptop, shared, "Laptop");
    expect(laptop.usedFor("calls")).toBe(OPENAI);
    expect(laptop.chatSecrets()).toEqual({});
    v.removeSecret(k.id);
    expect(v.usedFor("calls")).toBeNull();
  });
  it("are sealed on disk; chats get theirs without a prompt; one only you use opens only with Windows Hello", async () => {
    const d = dir();
    const asked: string[] = [];
    const v = new Vault(d, protector(), hello("sam", asked));
    await v.saveSecret("OPENAI_API_KEY", OPENAI, true, true);
    await v.saveSecret("STRIPE_SECRET_KEY", STRIPE, false, true);
    const raw = fs.readdirSync(d).map((f) => fs.readFileSync(path.join(d, f), "utf8")).join("\n");
    for (const s of [OPENAI, STRIPE, "OPENAI_API_KEY", "STRIPE_SECRET_KEY"]) expect(raw).not.toContain(s);
    expect(v.secretList()).toEqual([
      expect.objectContaining({ name: "OPENAI_API_KEY", chats: true, hint: "sk-…7890" }),
      expect.objectContaining({ name: "STRIPE_SECRET_KEY", chats: false, hint: "sk_…l91c" }),
    ]);
    const before = asked.length;
    expect(v.chatSecrets()).toEqual({ OPENAI_API_KEY: OPENAI });
    expect(asked.length).toBe(before);
    const stripe = v.secretList().find((k) => k.name === "STRIPE_SECRET_KEY")!;
    expect(await v.revealSecret(stripe.id, false)).toBe(STRIPE);
    expect(asked.length).toBe(before + 1);
    await expect(new Vault(d, protector(), async () => "refused").revealSecret(stripe.id, false)).rejects.toThrow(VaultLocked);
  });

  it("saving the same name replaces it; switching who gets it re-seals it; removing takes it out", async () => {
    const v = new Vault(dir(), protector(), hello("sam"));
    await v.saveSecret("OPENAI_API_KEY", "old-value-123456789", true, true);
    const first = await v.saveSecret("OPENAI_API_KEY", OPENAI, true, true);
    expect(v.secretList()).toHaveLength(1);
    expect(v.chatSecrets().OPENAI_API_KEY).toBe(OPENAI);
    await v.setSecretChats(first.id, false);
    expect(v.chatSecrets()).toEqual({});
    await v.setSecretChats(first.id, true);
    expect(v.chatSecrets()).toEqual({ OPENAI_API_KEY: OPENAI });
    expect(v.removeSecret(first.id)).toBe(true);
    expect(v.secretList()).toEqual([]);
    await expect(v.saveSecret("1BAD", "x".repeat(20), true, true)).rejects.toThrow(/letters, digits/);
  });

  it("copying one chats get asks for Windows Hello only when the setting says so", async () => {
    const asked: string[] = [];
    const v = new Vault(dir(), protector(), hello("sam", asked));
    const k = await v.saveSecret("OPENAI_API_KEY", OPENAI, true, false);
    const n = asked.length;
    expect(await v.revealSecret(k.id, false)).toBe(OPENAI);
    expect(asked.length).toBe(n);
    expect(await v.revealSecret(k.id, true)).toBe(OPENAI);
    expect(asked.length).toBe(n + 1);
  });

  it("go to the workspace's other PCs sealed, and removals follow", async () => {
    const shared = folder();
    const home = new Vault(dir(), protector(), hello("sam"));
    await home.save("https://a.example", "me", "pw", true);
    const k = await home.saveSecret("OPENAI_API_KEY", OPENAI, true, true);
    await home.saveSecret("STRIPE_SECRET_KEY", STRIPE, false, true);
    sync(home, shared, "Home PC");
    expect(JSON.stringify(shared.files)).not.toContain(OPENAI);
    expect(JSON.stringify(shared.files)).not.toContain("OPENAI_API_KEY");
    const laptop = new Vault(dir(), protector(), hello("sam-laptop"));
    await pair(home, laptop, shared);
    sync(laptop, shared, "Laptop");
    expect(laptop.chatSecrets()).toEqual({ OPENAI_API_KEY: OPENAI });
    const s2 = laptop.secretList().find((x) => x.name === "STRIPE_SECRET_KEY")!;
    expect(await laptop.revealSecret(s2.id, false)).toBe(STRIPE);
    home.removeSecret(k.id);
    sync(home, shared, "Home PC");
    sync(laptop, shared, "Laptop");
    expect(laptop.chatSecrets()).toEqual({});
  });

  it("a key file someone else wrote into the repository is never taken", async () => {
    const shared = folder();
    const home = new Vault(dir(), protector(), hello("sam"));
    await home.saveSecret("OPENAI_API_KEY", OPENAI, true, true);
    sync(home, shared, "Home PC");
    sync(home, shared, "Home PC");
    const [p, v] = Object.entries(shared.files).find(([k]) => k.startsWith("secrets/"))!;
    shared.files["secrets/forgedforged1.json"] = { ...(v as object), id: "forgedforged1" };
    shared.files[p] = { ...(v as object), mac: "AAAA" };
    sync(home, shared, "Home PC");
    expect(home.secretList()).toHaveLength(1);
  });
});

describe("keys for chats", () => {
  it("never ones the app or the system needs as they are", () => {
    for (const n of ["PATH", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "ANTHROPIC_API_KEY", "NODE_OPTIONS", "conversations_engine"]) expect(keyNameAllowed(n)).toBe(false);
    for (const n of ["OPENAI_API_KEY", "STRIPE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY"]) expect(keyNameAllowed(n)).toBe(true);
    setChatKeys(() => ({ OPENAI_API_KEY: "a", PATH: "evil" }));
    expect(chatKeys()).toEqual({ OPENAI_API_KEY: "a" });
    setChatKeys(() => {
      throw new Error("locked");
    });
    expect(chatKeys()).toEqual({});
  });

  it("reads a .env file", () => {
    const text = '﻿# comment\nexport OPENAI_API_KEY="sk-1 2"\r\nSTRIPE=sk_live_x # note\nEMPTY=\nQUOTED=\'single # not a comment\'\nMULTI="a\\nb"\n1BAD=x\nSTRIPE=sk_live_y\n';
    expect(parseEnvFile(text)).toEqual([
      ["OPENAI_API_KEY", "sk-1 2"],
      ["STRIPE", "sk_live_y"],
      ["QUOTED", "single # not a comment"],
      ["MULTI", "a\nb"],
    ]);
  });

  it("hints show a kind and the last four, never the middle", () => {
    expect(secretHint("sk-proj-abcdefghijklmnop1234567890")).toBe("sk-…7890");
    expect(secretHint("abcdefghijklmnopqrstuvwxyz")).toBe("…wxyz");
    // Never more than a quarter: a short key shows nothing of itself.
    expect(secretHint("short")).toBe("••••");
    expect(secretHint("abcdefgh_xyz12345")).toBe("••••");
    expect(secretHint("sk-abcdefghijklmnopq")).toBe("…nopq");
  });

  it("keeps proxies, loaders and names this PC already sets away from chats", () => {
    for (const n of ["HTTPS_PROXY", "https_proxy", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "PYTHONPATH", "npm_config_registry", "BASH_ENV", "OPENAI_BASE_URL", "Path"]) expect(keyNameAllowed(n)).toBe(false);
    process.env.KEYS_TEST_ALREADY_SET = "1";
    expect(keyNameAllowed("keys_test_already_set")).toBe(false);
    delete process.env.KEYS_TEST_ALREADY_SET;
  });

  it("leaves out a value over several lines, and one with a NUL", () => {
    expect(parseEnvFile('PEM="-----BEGIN KEY-----\nabc\n-----END KEY-----"\nOK=1\nBAD=a\0b\n')).toEqual([["OK", "1"]]);
  });
});
