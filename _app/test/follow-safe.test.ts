// What may go up to a project's repository, and what never does (src/main/follow/project.ts).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { hub, n, type PC, pc, root, saved, TOKEN } from "./helpers/follow-pcs";

describe("what goes up", () => {
  it("a folder that's gone, or emptied, never empties your other PCs", async () => {
    const a = pc("Home");
    for (let i = 0; i < 30; i++) a.put(`f${i}.md`, `${i}\n`);
    await saved(a);
    await a.sync();
    for (let i = 0; i < 29; i++) a.rm(`f${i}.md`);
    expect(await a.sync()).toMatchObject({ did: "stopped", gone: 29 });
    expect(hub.files("garden-plans").length).toBe(30);
    fs.renameSync(a.folder, `${a.folder} moved`);
    expect(await a.sync()).toMatchObject({ did: "waiting", why: expect.stringMatching(/isn’t there/) });
    fs.renameSync(`${a.folder} moved`, a.folder);
    expect(await a.sync({ allowGone: true })).toMatchObject({ did: "synced" });
    expect(hub.files("garden-plans").length).toBe(1);
  });
  it("public, another's, archived, or no answer: nothing goes up", async () => {
    const a = pc("Home");
    a.put("plan.md", "1\n");
    await saved(a);
    await a.sync();
    const r = hub.repo("garden-plans");
    const now = () => hub.read("garden-plans", "plan.md").toString();
    for (const [on, off, why] of [
      [() => (r.private = false), () => (r.private = true), /public now/],
      [() => (r.archived = true), () => (r.archived = false), /read-only/],
      [() => (hub.hook = (_m, u) => (u.includes(`/repositories/${r.id}`) ? { status: 500, json: {} } : undefined)), () => (hub.hook = null), /couldn’t be asked/],
    ] as [() => void, () => void, RegExp][]) {
      on();
      a.put("plan.md", `${Math.random()}\n`);
      expect((await a.sync()).why).toMatch(why);
      expect(now()).toBe("1\n");
      off();
    }
    expect((await a.sync()).did).toBe("synced");
    expect(now()).toBe(a.read("plan.md"));
    // Renamed on github.com: followed by its number.
    r.name = "garden";
    fs.renameSync(r.dir, `${r.dir}2`);
    r.dir += "2";
    a.put("plan.md", "after\n");
    expect((await a.sync()).did).toBe("synced");
    expect(hub.read("garden", "plan.md").toString()).toBe("after\n");
  });
  it("private files wait until there are two ways in; the rest doesn't", async () => {
    const a = pc("Home");
    a.put("plan.md", "1");
    a.put(".env", "K=1");
    await saved(a);
    a.safe = false;
    const r = await a.sync();
    expect(r).toMatchObject({ did: "waiting", up: 1, waiting: [{ path: ".env" }] });
    expect(hub.files("garden-plans")).toEqual(["plan.md"]);
    a.safe = true;
    expect(await a.sync()).toMatchObject({ did: "synced", up: 1 });
  });
  it("locked by you, opened by you, left out; and a file that gets a key in it", async () => {
    const a = pc("Home");
    a.put("diary.md", "dear diary");
    a.put("plan.md", "1");
    a.put("skip.md", "s");
    a.put("open.pdf", "nothing special");
    await saved(a);
    await a.sync();
    expect(hub.files("garden-plans")).toEqual(["diary.md", "plan.md", "skip.md"]);
    await a.project().choose({ "diary.md": "private", "skip.md": "out", "open.pdf": "ordinary" });
    const r = await a.sync();
    expect(r.before).toEqual(["diary.md"]);
    expect(hub.files("garden-plans")).toEqual(["open.pdf", "plan.md"]);
    a.put("plan.md", `key ${TOKEN}`);
    await a.sync();
    expect(hub.files("garden-plans")).toEqual(["open.pdf"]);
    expect(hub.everything("garden-plans")).not.toContain(TOKEN);
    const b = pc("Laptop");
    await b.sync();
    expect(b.ls()).toEqual(["diary.md", "open.pdf", "plan.md"]);
    // Its key gone again: it stays locked until you open it.
    a.put("plan.md", "clean");
    await a.sync();
    expect(hub.files("garden-plans")).toEqual(["open.pdf"]);
    expect(a.has("skip.md")).toBe(true);
  });
  it("GitHub finds a key Pigeon didn't: that file is locked, and the rest goes up", async () => {
    const a = pc("Home");
    a.put("odd.md", "zz");
    a.put("plan.md", "1");
    await saved(a);
    const hook = path.join(hub.repo("garden-plans").dir, "hooks", "pre-receive");
    fs.mkdirSync(path.dirname(hook), { recursive: true });
    fs.writeFileSync(hook, `#!/bin/sh\nread old new ref\nif git ls-tree -r --name-only $new | grep -q odd.md; then echo "GH013: Repository rule violations"; echo "   path: odd.md:1"; exit 1; fi\n`, { mode: 0o755 });
    expect(await a.sync()).toMatchObject({ did: "synced" });
    expect(hub.files("garden-plans")).toEqual(["plan.md"]);
    const b = pc("Laptop");
    await b.sync();
    expect(b.ls()).toEqual(["odd.md", "plan.md"]);
  });
  it("names from another PC never leave the project or go through a link", async () => {
    const a = pc("Home");
    a.put("ok.md", "1");
    await saved(a);
    await a.sync();
    const evil = path.join(root, `evil${n}`);
    execFileSync("git", ["clone", "-q", hub.repo("garden-plans").dir, evil]);
    const blob = execFileSync("git", ["hash-object", "-w", "--stdin"], { cwd: evil, input: "bad", encoding: "utf8" }).trim();
    for (const f of ["aux.txt", "OK.md", "link/x.md"]) execFileSync("git", ["-c", "core.protectNTFS=false", "-c", "core.ignorecase=false", "update-index", "--add", "--cacheinfo", `100644,${blob},${f}`], { cwd: evil });
    execFileSync("git", ["-c", "user.name=x", "-c", "user.email=x@x", "commit", "-qm", "x"], { cwd: evil });
    execFileSync("git", ["push", "-q", "origin", "HEAD:main"], { cwd: evil });
    const b = pc("Laptop");
    fs.mkdirSync(b.folder, { recursive: true });
    const away = path.join(b.home, "away");
    fs.mkdirSync(away);
    fs.symlinkSync(away, path.join(b.folder, "link"), "junction");
    const r = await b.sync();
    expect(r.cant.map((c) => c.path).sort()).toEqual(["aux.txt", "link/x.md", expect.stringMatching(/^ok\.md$/i)]);
    expect(fs.readdirSync(away)).toEqual([]);
    // What it can't hold isn't "removed" for the others.
    await b.sync();
    expect(hub.files("garden-plans")).toContain("aux.txt");
  });
});

