// PCs of one person around a stand-in for GitHub, for the tests of src/main/follow.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { afterAll, beforeEach, expect } from "vitest";
import { Kept } from "../../src/main/follow/kept";
import { Project, type ProjectRecord } from "../../src/main/follow/project";
import { tries } from "../../src/main/follow/pieces";
import { Repos } from "../../src/main/follow/repos";
import { PersonalStore } from "../../src/main/follow/store";
import { FakeGitHub } from "./fake-github";

export const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "follow-test-")));
afterAll(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }), 180_000); // (tens of thousands of files, on a busy machine)
export const TOKEN = `ghp_${"a1B2".repeat(9)}`;
export const ID = "folder:garden-plans";
export let n = 0;
export let hub: FakeGitHub;
export let vault: { id: string; key: Buffer };

export function pc(name: string, o: { login?: string; key?: { id: string; key: Buffer } | null; folder?: string } = {}) {
  const home = path.join(root, `${n}-${name}`);
  const folder = path.join(home, "Documents", o.folder ?? "Garden plans");
  const dir = path.join(home, "pigeon");
  fs.mkdirSync(home, { recursive: true });
  const gh = hub.as(o.login ?? "alex");
  const self = {
    name, home, folder, dir, gh, busy: false, safe: true,
    vault: o.key === undefined ? vault : o.key,
    store: null as unknown as PersonalStore,
    kept: null as unknown as Kept,
    fresh() {
      self.store = new PersonalStore({ dir, gh, protector: { available: () => true, encrypt: (s) => Buffer.from(`${name}:${s}`), decrypt: (b) => {
        if (!b.toString().startsWith(`${name}:`)) throw new Error("another PC's");
        return b.toString().slice(name.length + 1);
      } }, vaultKey: () => self.vault, pc: () => name });
      self.kept = new Kept(path.join(dir, "kept"), self.store);
    },
    project: (id = ID, at = folder) => new Project({ id, folder: at, dir, store: self.store, gh, kept: self.kept, pc: () => name, busy: () => self.busy, safe: () => self.safe, big: 1024 * 1024, quietMs: 0 }),
    sync: (x: Parameters<Project["sync"]>[0] = {}) => ((self.store as unknown as { freshAt: number }).freshAt = 0, self.project().sync(x)),
    put: (f: string, s: string | Buffer) => {
      const at = path.join(folder, f);
      fs.mkdirSync(path.dirname(at), { recursive: true });
      fs.writeFileSync(at, s);
      // (Two writes in one tick of the clock look the same: a second later each time.)
      const t = new Date(Date.now() - 60_000 + ++tick * 10);
      fs.utimesSync(at, t, t);
    },
    read: (f: string) => fs.readFileSync(path.join(folder, f), "utf8"),
    has: (f: string) => fs.existsSync(path.join(folder, f)),
    rm: (f: string) => fs.rmSync(path.join(folder, f), { recursive: true }),
    ls: () => (fs.readdirSync(folder, { recursive: true, withFileTypes: true }) as fs.Dirent[]).filter((e) => e.isFile()).map((e) => path.relative(folder, path.join(e.parentPath, e.name)).replace(/\\/g, "/")).filter((f) => !f.startsWith(".git/")).sort(),
  };
  self.fresh();
  return self;
}
let tick = 0;
export type PC = ReturnType<typeof pc>;
export async function saved(a: PC, mode: ProjectRecord["mode"] = "saved") {
  expect(await a.store.make()).toBe("ready");
  let repo = null;
  if (mode === "saved") {
    const m = await new Repos(a.gh).make("garden-plans", "x");
    if (!m.ok) throw new Error(m.err);
    repo = m.repo;
  }
  expect(await a.store.write([{ kind: "project", id: ID, value: { v: 1, name: "Garden plans", mode, repo, choices: {} } satisfies ProjectRecord, expect: 0 }])).toEqual({ ok: true });
}
export const newVault = () => (vault = { id: "vaultkeys02", key: randomBytes(32) });
tries.pauseMs = 5;
beforeEach(() => {
  hub = new FakeGitHub(path.join(root, `hub${++n}`));
  vault = { id: "vaultkeys01", key: randomBytes(32) };
});

