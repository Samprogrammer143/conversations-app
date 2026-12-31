// Two separate PCs, a local bare remote, and the real browser-read/write commands.
// Only the OS locks and the choice of engine home are stand-ins.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import { readExport } from "../src/main/browser/import";
import { Vault, type Files } from "../src/main/browser/vault";
import { PasswordSync } from "../src/main/browser/vault-sync";

const engine = vi.hoisted(() => vi.fn());
vi.mock("../src/main/sync/engine-bridge", () => ({ runEngineSerial: engine }));
vi.mock("../src/main/log", () => ({ log: () => {} }));

it("resumes a large import from one uploaded login, sealed, and opens it on a second PC", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "bulk-"));
  const remote = path.join(root, "remote.git");
  const script = path.resolve("../_sync/sync.mjs");
  const git = (args: string[], cwd = root) => {
    const r = spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true });
    if (r.status !== 0) throw new Error("test git " + args[0] + " failed");
    return r.stdout.trim();
  };
  const pc = (name: string) => {
    const dir = path.join(root, name);
    const home = path.join(dir, "sync");
    const env = { ...process.env, CLAUDE_SYNC_HOME: home, CLAUDE_CONFIG_DIR: path.join(dir, "config") };
    const run = (args: string[]) => {
      const r = spawnSync(process.execPath, [script, ...args], { env, encoding: "utf8", windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
      if (r.status !== 0) throw new Error("test engine " + args[0] + " failed");
      return args[0] === "setup" ? null : JSON.parse(r.stdout.trim().split("\n").at(-1)!);
    };
    run(["setup", "--remote", remote, "--machine", name]);
    const vault = () => new Vault(dir, {
      available: () => true,
      encrypt: (s) => Buffer.from(s),
      decrypt: (b) => b.toString(),
    }, async (challenge) => createHash("sha256").update(name).update(challenge).digest());
    const sync = async (failWrite = 0) => {
      let writes = 0;
      engine.mockImplementation(async (args: string[]) => {
        if (args[0] === "browser-write") {
          const file = args[args.indexOf("--file") + 1];
          const data = fs.readFileSync(file, "utf8");
          expect(/fixture\.invalid|fixture-user-|fixture-pass-/.test(data)).toBe(false);
          expect(JSON.parse(data).length).toBeLessThanOrEqual(1000);
          if (++writes === failWrite) return { json: { ok: false }, stderr: "" };
        }
        return { json: run(args), stderr: "" };
      });
      return new PasswordSync(vault, () => true, () => name, () => dir).sync();
    };
    const read = (): Files => run(["browser-read", "--json"]).files;
    return { vault, sync, read, dir, repo: path.join(home, "repo") };
  };
  try {
    git(["init", "-q", "--bare", "-b", "main", remote]);
    git(["clone", "-q", remote, "seed"]);
    const seed = path.join(root, "seed");
    git(["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-qm", "start"], seed);
    git(["push", "-q", "origin", "main"], seed);
    const a = pc("One");
    const b = pc("Two");
    const rows = Array.from({ length: 2001 }, (_, i) => "https://fixture.invalid,fixture-user-" + i + ",fixture-pass-" + i);
    const batch = (from: number, to: number) => a.vault().importMany(() => readExport(["url,username,password", ...rows.slice(from, to)].join("\n")).logins, true);
    await batch(0, 1);
    expect((await a.sync()).offline).toBe(false);
    const first = b.read();
    const count = (files: Files) => Object.keys(files).filter((p) => p.startsWith("logins/")).length;
    expect(count(first)).toBe(1);
    const recovery = await a.vault().newRecovery(first, "One");
    await b.vault().useRecovery(recovery.words.join(" "), { ...first, "recovery.json": recovery.change.value }, true);
    expect((await b.sync()).joined).toBe(true);

    // Leave the files in the first PC's clone exactly as an oversized git add did.
    await batch(1, 862);
    const changes = a.vault().merge(a.read(), "One").changes;
    expect(changes.length).toBe(861);
    const paths = changes.map((c) => "_browser/" + c.path);
    for (const c of changes) fs.writeFileSync(path.join(a.repo, "_browser", c.path), JSON.stringify(c.value));
    if (process.platform === "win32") {
      const old = spawnSync("git", ["add", "-A", "--", ...paths], { cwd: a.repo, windowsHide: true });
      expect((old.error as NodeJS.ErrnoException)?.code).toBe("ENAMETOOLONG");
    }
    expect(count(b.read())).toBe(1);
    expect((await a.sync()).offline).toBe(false);
    expect(count(b.read())).toBe(862);

    // More changes than a single engine request allows, even without keys or PC records.
    await batch(862, rows.length);
    expect(a.vault().merge(a.read(), "One").changes.length).toBeGreaterThan(1000);
    expect((await a.sync(2)).offline).toBe(true);
    expect(count(b.read())).toBe(1862);
    expect((await a.sync()).offline).toBe(false);
    expect((await b.sync()).offline).toBe(false);
    const received = b.vault().list().logins;
    expect(received.length).toBe(rows.length);
    const raw = JSON.stringify(b.read());
    expect(/fixture\.invalid|fixture-user-|fixture-pass-/.test(raw)).toBe(false);
    expect(git(["log", "--format=%h", "-Gfixture[-.]", "main", "--", "_browser"], remote)).toBe("");
    for (const i of [0, 1, 861, 999, 1861, 2000]) {
      const saved = received.find((l) => l.username === "fixture-user-" + i)!;
      expect((await b.vault().reveal(saved.id, "test")) === "fixture-pass-" + i).toBe(true);
    }
    expect(a.vault().merge(b.read(), "One").changes.length).toBe(0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}, 180_000);
