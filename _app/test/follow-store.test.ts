// Your private repository (src/main/follow/store.ts), and a project with a repository of its own.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { whyFailed } from "../src/main/follow/bare";
import { hub, n, newVault, type PC, pc, saved, } from "./helpers/follow-pcs";

describe("the private repository", () => {
  it("opens on a PC let into the password keys, on no other, and shows nothing in the open", async () => {
    const a = pc("Home");
    expect(await a.store.state()).toBe("no-store");
    expect(await a.store.make()).toBe("ready");
    expect(await a.store.write([{ kind: "skill", id: "reddit-post", value: { secret: "tomato" }, expect: 0 }])).toEqual({ ok: true });
    const b = pc("Laptop");
    expect(await b.store.state()).toBe("ready");
    expect((await b.store.read("skill")).get("reddit-post")).toMatchObject({ value: { secret: "tomato" }, rev: 1, pc: "Home" });
    const c = pc("Stranger", { key: { id: "otherkeys1", key: randomBytes(32) } });
    expect(await c.store.state()).toBe("no-keys");
    await expect(c.store.read("skill")).rejects.toThrow();
    const none = pc("New", { key: null });
    expect(await none.store.state()).toBe("no-keys");
    const all = hub.everything("pigeon-private");
    for (const s of ["tomato", "reddit", "skill", "Home"]) expect(all).not.toContain(s);
  });
  it("two PCs writing the same thing: the second is told; different things: both hold", async () => {
    const a = pc("Home");
    await a.store.make();
    const b = pc("Laptop");
    await b.store.state();
    await a.store.write([{ kind: "k", id: "x", value: 1, expect: 0 }]);
    expect(await b.store.write([{ kind: "k", id: "x", value: 2, expect: 0 }])).toMatchObject({ ok: false, conflict: ["x"] });
    expect(await b.store.write([{ kind: "k", id: "y", value: 2, expect: 0 }])).toEqual({ ok: true });
    expect(await a.store.write([{ kind: "k", id: "z", value: 3, expect: 0 }])).toEqual({ ok: true });
    expect([...(await a.store.read("k"))].map(([k, e]) => [k, e.value]).sort()).toEqual([["x", 1], ["y", 2], ["z", 3]]);
    await a.store.write([{ kind: "k", id: "x", value: null, expect: 1 }]);
    expect((await a.store.read("k")).has("x")).toBe(false);
    expect(await a.store.write([{ kind: "k", id: "x", value: 9, expect: 0 }])).toEqual({ ok: true });
    expect((await a.store.read("k")).get("x")!.rev).toBe(3);
  });
  it("password keys reset: this PC still opens it, and shares it with the new ones", async () => {
    const a = pc("Home");
    await a.store.make();
    a.vault = newVault();
    a.fresh();
    expect(await a.store.state()).toBe("ready");
    expect(await pc("Laptop").store.state()).toBe("ready");
  });
  it("made at the same moment on two PCs: both end up in the older one", async () => {
    const a = pc("Home");
    const b = pc("Laptop");
    const [x, y] = await Promise.all([a.store.make(), b.store.make()]);
    expect([x, y]).toEqual(["ready", "ready"]);
    (a.store as unknown as { freshAt: number }).freshAt = 0;
    await a.store.state();
    const first = Math.min(...hub.repos.filter((r) => r.name.startsWith("pigeon-private")).map((r) => r.id));
    expect(b.store.repo()!.id).toBe(first);
    a.fresh();
    expect(a.store.repo()!.id).toBe(first);
  });
  it("made public, wound back, or gone: nothing more is written, and it says why", async () => {
    const a = pc("Home");
    await a.store.make();
    await a.store.write([{ kind: "k", id: "x", value: 1, expect: 0 }]);
    hub.repo("pigeon-private").private = false;
    a.fresh();
    expect(await a.store.write([{ kind: "k", id: "y", value: 1, expect: 0 }])).toMatchObject({ ok: false, err: expect.stringMatching(/public now/) });
    hub.repo("pigeon-private").private = true;
    execFileSync("git", ["update-ref", "refs/heads/main", "refs/heads/main~1"], { cwd: hub.repo("pigeon-private").dir });
    a.fresh();
    expect(await a.store.state()).toBe("offline");
    expect(a.store.problem).toMatch(/something other than Pigeon/);
  });
});

describe("a project with a repository of its own", () => {
  it("only its .env travels, git never sees it, and nothing is committed", async () => {
    const a = pc("Home");
    a.put("index.js", "1");
    a.put(".env", "K=1");
    a.put("tax.pdf", "x");
    const g = (p: PC, ...x: string[]) => execFileSync("git", ["-c", "user.name=x", "-c", "user.email=x@x", ...x], { cwd: p.folder, encoding: "utf8" }).trim();
    g(a, "init", "-q");
    g(a, "add", "index.js");
    g(a, "commit", "-qm", "1");
    await saved(a, "own");
    expect(await a.sync()).toMatchObject({ did: "synced", up: 1 });
    const b = pc("Laptop");
    fs.mkdirSync(path.dirname(b.folder), { recursive: true });
    execFileSync("git", ["clone", "-q", a.folder, b.folder]);
    expect(await b.sync()).toMatchObject({ took: 1 });
    expect(b.read(".env")).toBe("K=1");
    expect(g(b, "status", "--porcelain")).toBe("");
    expect(g(a, "log", "--oneline").split("\n").length).toBe(1);
    expect(hub.repos.length).toBe(1);
  });
});

describe("two PCs saving at the same moment", () => {
  it("both get through, each time: GitHub turning one away for the other's version isn't “not allowed”", async () => {
    const [a, b] = [pc("Home"), pc("Laptop")];
    await a.store.make();
    await b.store.state();
    for (let i = 0; i < 12; i++) {
      const said = await Promise.all([a, b].map((p) => p.store.write([{ kind: "k", id: `${p.name}${i}`, value: i, expect: 0 }])));
      expect(said).toEqual([{ ok: true }, { ok: true }]);
    }
    expect((await a.store.read("k")).size + (await b.store.read("k")).size).toBeGreaterThanOrEqual(24);
  }, 120_000);
});

describe("what git says when it can't send", () => {
  const url = "https://github.com/alex/pigeon-protected-areas-403.git";
  const v = "b3a17e7a44585aea845b5a21d782508e16401b37"; // ("401" is in it)
  it.each([
    ["moved", `To ${url}\n ! [rejected]        ${v} -> main (fetch first)\nerror: failed to push some refs to '${url}'`],
    ["moved", `Writing objects: 100% (403/403), 401 bytes, done.\n ! [rejected] ${v} -> main (non-fast-forward)`],
    ["moved", `remote: error: cannot lock ref 'refs/heads/main': is at ${v} but expected ${v}\nTo ${url}\n ! [remote rejected] ${v} -> main (failed to update ref)`],
    ["refused", `remote: error: GH006: Protected branch update failed for refs/heads/main.\nTo ${url}\n ! [remote rejected] ${v} -> main (protected branch hook declined)`],
    ["refused", `remote: error: GH013: Repository rule violations found for refs/heads/main.\n ! [remote rejected] ${v} -> main (push declined due to repository rule violations)`],
    ["refused", `remote: Permission to alex/x.git denied to alex.\nfatal: unable to access '${url}/': The requested URL returned error: 403`],
    ["refused", `fatal: Authentication failed for '${url}/'`],
    ["refused", "error: RPC failed; HTTP 401 curl 22"],
    ["refused", `remote: error: cannot lock ref 'refs/heads/main': Unable to create main.lock: Permission denied\n ! [remote rejected] ${v} -> main (failed to update ref)`],
    ["gone", `remote: Repository not found.\nfatal: repository '${url}/' not found`],
    ["offline", `fatal: unable to access '${url}/': Could not resolve host: github.com`],
    ["offline", `Receiving objects: 12% (401/3300)\nfatal: early EOF`],
  ])("%s: %s", (why, err) => expect(whyFailed(err)).toBe(why));
});
