// A conversation bigger than one string (512 MB) or one read (2 GB) can hold, end to end: up from
// one pretend PC, a new message up again (only the newest part changes), down whole on another,
// and a message from there back. A local bare repo stands in for GitHub. Not part of test.mjs:
// it needs about 6 times the size on disk and 4 times in memory.
// Run: node test-big.mjs [size in MB, 700]   (2200 for one over 2 GB)
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MB = Number(process.argv[2]) || 700;
const T = path.join(os.tmpdir(), `conversation-sync-big-${MB}`);
fs.rmSync(T, { recursive: true, force: true });
fs.mkdirSync(T, { recursive: true });
let failed = 0;
const t0 = Date.now();
const check = (name, ok, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  [${MB} MB, ${((Date.now() - t0) / 1000).toFixed(0)} s] ${name}${ok ? "" : `\n      ${String(detail).slice(0, 600)}`}`);
};
const git = (args, cwd = T) => {
  const r = spawnSync("git", ["-c", "core.longpaths=true", ...args], { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};
const REMOTE = path.join(T, "remote.git");
git(["init", "-q", "--bare", "-b", "main", REMOTE]);
const seed = path.join(T, "seed");
git(["clone", "-q", REMOTE, seed]);
fs.writeFileSync(path.join(seed, ".gitattributes"), "* -text\n");
git(["add", "."], seed);
git(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init"], seed);
git(["push", "-q", "origin", "HEAD:main"], seed);

const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE_|CONVERSATIONS_)/.test(k)));
const pc = (name) => {
  const work = path.join(T, name, "work", "website");
  fs.mkdirSync(work, { recursive: true });
  git(["init", "-q"], work);
  git(["remote", "add", "origin", "https://github.com/Acme/Website"], work);
  const claude = path.join(T, name, ".claude");
  const env = { ...clean, CLAUDE_CONFIG_DIR: claude, CLAUDE_SYNC_HOME: path.join(T, name, "sync"), CLAUDE_SYNC_LIVE_WINDOW_MS: "1" };
  const dir = path.join(claude, "projects", path.resolve(work).replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(dir, { recursive: true });
  const run = (...args) => spawnSync(process.execPath, [path.join(HERE, "sync.mjs"), ...args], { encoding: "utf8", env });
  return { work, dir, run };
};
const A = pc("pcA");
const B = pc("pcB");
const ID = "77777777-6666-4555-8444-333333333333";
const FA = path.join(A.dir, `${ID}.jsonl`);
const FB = path.join(B.dir, `${ID}.jsonl`);

const entry = (i, text) => `${JSON.stringify({ type: i % 2 ? "assistant" : "user", uuid: crypto.randomUUID(), message: { role: "user", content: text }, timestamp: new Date(1.7e12 + i * 1000).toISOString(), sessionId: ID, cwd: A.work, entrypoint: "cli" })}\n`;
// Mostly like screenshots (what makes chats this big): random, so git can't make it small.
const filler = `The tide table for Göcek, çok güzel 漢字. ${crypto.randomBytes(45_000).toString("base64")}`;
const picture = () => crypto.randomBytes(3000).toString("base64");
{
  const fd = fs.openSync(FA, "w");
  for (let i = 0, bytes = 0; bytes < MB * 1e6; i++) bytes += fs.writeSync(fd, entry(i, `message ${i} ${picture()} ${filler}`));
  fs.closeSync(fd);
}
const hashOf = (file) => {
  const h = crypto.createHash("sha256");
  const fd = fs.openSync(file, "r");
  const b = Buffer.alloc(64 * 1024 * 1024);
  for (let n; (n = fs.readSync(fd, b, 0, b.length)); ) h.update(b.subarray(0, n));
  fs.closeSync(fd);
  return h.digest("hex");
};
const list = () => JSON.parse(git(["show", `main:website/${ID}/transcript.parts.json`], REMOTE)).parts;

A.run("setup", "--remote", REMOTE, "--machine", "PC-A");
B.run("setup", "--remote", REMOTE, "--machine", "PC-B");
let r = A.run("push", "--session", ID, "--cwd", A.work);
const first = r.status === 0 ? list() : [];
check(`goes up, in ${first.length} parts holding all of it`, r.status === 0 && first.reduce((n, p) => n + p.bytes, 0) === fs.statSync(FA).size, r.stdout + r.stderr);

fs.appendFileSync(FA, entry(1e6, "one more message"));
r = A.run("push", "--session", ID, "--cwd", A.work);
const changed = r.status === 0 ? git(["diff", "--name-only", "main~1", "main"], REMOTE).split("\n").filter((f) => /transcript\.\d/.test(f)) : [];
check("a new message changes only the newest part", r.status === 0 && changed.length === 1 && list().length - first.length <= 1, r.stdout + r.stderr + changed.join());

r = B.run("pull", ID, "--cwd", B.work);
check("comes down on another PC byte for byte", r.status === 0 && fs.existsSync(FB) && hashOf(FB) === hashOf(FA), r.stdout + r.stderr);

fs.appendFileSync(FB, entry(1e6 + 1, "written on the other PC"));
const r1 = B.run("push", "--session", ID, "--cwd", B.work);
fs.appendFileSync(FA, entry(1e6 + 2, "written here meanwhile"));
const r2 = A.run("pull", ID, "--cwd", A.work);
const tail = (() => {
  const fd = fs.openSync(FA, "r");
  const b = Buffer.alloc(4000);
  fs.readSync(fd, b, 0, b.length, fs.fstatSync(fd).size - b.length);
  fs.closeSync(fd);
  return b.toString("utf8");
})();
check("messages written on both PCs meet, none lost", r1.status === 0 && r2.status === 0 && tail.includes("written here meanwhile") && tail.includes("written on the other PC"), r1.stdout + r1.stderr + r2.stdout + r2.stderr);

fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
console.log(failed ? `${failed} failed` : `all passed (${MB} MB)`);
process.exit(failed ? 1 : 0);
