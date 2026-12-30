// The chats' first download (main/setup/chats-download.ts), against a real git repository that
// allows what GitHub allows (some files only, by number).
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const said: string[] = [];
vi.mock("../src/main/log", () => ({ log: (...a: unknown[]) => void said.push(a.join(" ")) }));
const { arrivingDir, downloadChats, forGood, receivedIn } = await import("../src/main/setup/chats-download");
type P = import("../src/main/setup/chats-download").DownloadProgress;

let dir = "";
// (Git 2.55 tidies a new repository by itself, while this copies it: files went missing under the copy.)
const g = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "maintenance.auto=false", "-c", "gc.auto=0", ...a], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
/** A repository with `n` files of random bytes (they don't shrink). */
function origin(n: number, size = 20_000) {
  const work = path.join(dir, "work");
  const bare = path.join(dir, "origin.git");
  fs.mkdirSync(work, { recursive: true });
  g(work, "init", "-q", "-b", "main");
  for (let i = 0; i < n; i++) {
    fs.mkdirSync(path.join(work, "p", String(i)), { recursive: true });
    fs.writeFileSync(path.join(work, "p", String(i), "transcript.jsonl"), randomBytes(size));
  }
  g(work, "add", "-A");
  g(work, "commit", "-q", "-m", "x");
  g(dir, "clone", "-q", "--bare", work, bare);
  g(bare, "config", "uploadpack.allowFilter", "true");
  g(bare, "config", "uploadpack.allowAnySHA1InWant", "true");
  // (A plain folder would be copied past all this: this address goes through git's own exchange.)
  return `file:///${bare.replace(/\\/g, "/").replace(/^\//, "")}`;
}
const base = () => ({ syncHome: path.join(dir, "sync"), bytes: 1000, progress: () => {}, signal: new AbortController().signal, waitMs: 20 });
const whole = (n: number, size = 20_000) => {
  const repo = path.join(dir, "sync", "repo");
  for (let i = 0; i < n; i++) expect(fs.statSync(path.join(repo, "p", String(i), "transcript.jsonl")).size).toBe(size);
  expect(g(repo, "status", "--porcelain")).toBe("");
  expect(g(repo, "rev-parse", "--abbrev-ref", "HEAD")).toBe("main");
};
beforeEach(({ onTestFailed }) => {
  said.length = 0;
  // (One that waits for ever says why.)
  onTestFailed(() => console.error(`the download said:\n${said.slice(-5).join("\n")}`));
});
beforeEach(() => void (dir = fs.mkdtempSync(path.join(os.tmpdir(), "setup-dl-"))));
afterEach(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

describe("the chats' first download", () => {
  it("brings everything, says how much, and is only there once whole", async () => {
    const remote = origin(120);
    const seen: P[] = [];
    let early = false;
    await downloadChats({ ...base(), remote, pieceBytes: 400_000, progress: (p) => (seen.push(p), (early ||= fs.existsSync(path.join(dir, "sync", "repo")))) });
    whole(120);
    expect(early).toBe(false);
    expect(fs.existsSync(arrivingDir(path.join(dir, "sync")))).toBe(false);
    const totals = seen.filter((p) => p.phase === "downloading" && p.total);
    // 120 files of 20,000 bytes: said to within a tenth once the first piece is here.
    expect(totals.length).toBeGreaterThan(1);
    for (const p of totals) expect(Math.abs(p.total! - 2_400_000)).toBeLessThan(240_000);
  }, 60_000);

  it("closed half way, it goes on with what's missing instead of starting over", async () => {
    const remote = origin(120);
    const stop = new AbortController();
    await expect(downloadChats({ ...base(), remote, pieceBytes: 400_000, signal: stop.signal, progress: (p) => p.phase === "downloading" && p.done > 1_100_000 && stop.abort() })).rejects.toThrow();
    const pack = path.join(arrivingDir(path.join(dir, "sync")), ".git", "objects", "pack");
    const kept = fs.readdirSync(pack).filter((f) => f.endsWith(".pack"));
    expect(kept.length).toBeGreaterThan(1);
    let least = Infinity;
    await downloadChats({ ...base(), remote, pieceBytes: 400_000, progress: (p) => p.phase === "downloading" && (least = Math.min(least, p.done)) });
    expect(least).toBeGreaterThan(900_000);
    whole(120);
    const now = fs.readdirSync(path.join(dir, "sync", "repo", ".git", "objects", "pack"));
    for (const k of kept) expect(now).toContain(k);
  }, 60_000);

  it("the internet dropping out is waited for, and said", async () => {
    const remote = origin(5);
    const bare = path.join(dir, "origin.git");
    fs.renameSync(bare, `${bare}.away`);
    const seen: P[] = [];
    // (A folder that isn't there is "gone for good" to git: here it says what a dropped line does.)
    const env = process.env.GIT_SSH_COMMAND;
    process.env.GIT_SSH_COMMAND = "sh -c 'echo ssh: Could not resolve hostname >&2; exit 255'";
    const stop = new AbortController();
    const run = downloadChats({ ...base(), remote: "ssh://git@example.invalid/x/y.git", signal: stop.signal, progress: (p) => (seen.push(p), seen.filter((x) => x.phase === "waiting").length >= 2 && stop.abort()) });
    await expect(run).rejects.toThrow();
    if (env === undefined) delete process.env.GIT_SSH_COMMAND;
    else process.env.GIT_SSH_COMMAND = env;
    expect(seen.filter((p) => p.phase === "waiting").length).toBe(2);
    expect(remote).toBeTruthy();
  }, 60_000);

  it("nothing arriving for too long ends that try, not the download", async () => {
    const seen: P[] = [];
    const env = process.env.GIT_SSH_COMMAND;
    process.env.GIT_SSH_COMMAND = "sh -c 'sleep 30'";
    const stop = new AbortController();
    const t0 = Date.now();
    await expect(downloadChats({ ...base(), remote: "ssh://git@example.invalid/x/y.git", stallMs: 700, signal: stop.signal, progress: (p) => (seen.push(p), p.phase === "waiting" && stop.abort()) })).rejects.toThrow();
    if (env === undefined) delete process.env.GIT_SSH_COMMAND;
    else process.env.GIT_SSH_COMMAND = env;
    expect(seen.some((p) => p.phase === "waiting")).toBe(true);
    expect(Date.now() - t0).toBeLessThan(15_000);
  }, 40_000);

  it("a disk without room is said before anything is downloaded", async () => {
    const remote = origin(1);
    await expect(downloadChats({ ...base(), remote, bytes: 10 * 1024 ** 3, free: () => 4 * 1024 ** 3 })).rejects.toThrow(/need about 10\.5 GB of free space, and this PC has 4\.0 GB/);
    expect(fs.existsSync(arrivingDir(path.join(dir, "sync")))).toBe(false);
  });

  it("an empty repository has nothing to bring", async () => {
    const bare = path.join(dir, "empty.git");
    g(dir, "init", "-q", "--bare", bare);
    await downloadChats({ ...base(), remote: `file:///${bare.replace(/\\/g, "/").replace(/^\//, "")}` });
    expect(fs.readdirSync(path.join(dir, "sync"))).toEqual([]);
  });

  it("reads git's own progress, and knows a refusal from a dropped line", () => {
    expect(receivedIn("Receiving objects:  45% (450/1000), 1.50 MiB | 1.00 MiB/s")).toBe(1_572_864);
    expect(receivedIn("Receiving objects:  45% (450/1000)")).toBeNull();
    expect(forGood("remote: Repository not found.")).toMatch(/didn’t let this PC/);
    expect(forGood("fatal: unable to access: Could not resolve host: github.com")).toBeNull();
  });
});
