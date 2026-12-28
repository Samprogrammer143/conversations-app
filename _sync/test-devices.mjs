// A PC taken off the workspace (Settings > PCs & phones), and let back in: three simulated PCs
// against a local bare repository standing in for GitHub. Touches nothing outside a temp folder.
// Run: node test-devices.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "sync.mjs");
const T = fs.mkdtempSync(path.join(os.tmpdir(), "sync-devices-"));
let failed = 0;
let count = 0;
const check = (name, ok, detail = "") => {
  count++;
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n      ${String(detail).slice(0, 600)}`}`);
};
const git = (args, cwd) => {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};
const REMOTE = path.join(T, "remote.git");
git(["init", "-q", "--bare", "-b", "main", REMOTE], T);
const seed = path.join(T, "seed");
git(["clone", "-q", REMOTE, seed], T);
fs.writeFileSync(path.join(seed, ".gitattributes"), "* -text\n");
git(["add", "."], seed);
git(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init"], seed);
git(["push", "-q", "origin", "main"], seed);
const PROJECT = path.join(T, "work", "website");
fs.mkdirSync(PROJECT, { recursive: true });
git(["init", "-q"], PROJECT);
git(["remote", "add", "origin", "https://github.com/Acme/Website"], PROJECT);

const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("CLAUDE_SYNC_") && !k.startsWith("CONVERSATIONS_")));
const pc = (name) => {
  const home = path.join(T, name);
  const m = { claude: path.join(home, ".claude"), sync: path.join(home, "sync") };
  m.run = (...args) => spawnSync(process.execPath, [TOOL, ...args], { encoding: "utf8", windowsHide: true, env: { ...base, CLAUDE_CONFIG_DIR: m.claude, CLAUDE_SYNC_HOME: m.sync, CLAUDE_SYNC_LIVE_WINDOW_MS: "1" } });
  m.json = (...args) => {
    const r = m.run(...args, "--json");
    try {
      return JSON.parse(r.stdout.trim().split("\n").pop());
    } catch {
      return { broken: r.stdout + r.stderr };
    }
  };
  m.chat = (id, text) => {
    const d = path.join(m.claude, "projects", PROJECT.replace(/[^A-Za-z0-9]/g, "-"));
    fs.mkdirSync(d, { recursive: true });
    fs.appendFileSync(path.join(d, `${id}.jsonl`), JSON.stringify({ type: "user", promptSource: "typed", message: { role: "user", content: text }, timestamp: new Date().toISOString(), sessionId: id, cwd: PROJECT }) + "\n");
    return m.run("push", "--session", id, "--cwd", PROJECT);
  };
  const s = m.run("setup", "--remote", REMOTE, "--machine", name);
  if (s.status !== 0) throw new Error(s.stdout + s.stderr);
  return m;
};
const files = () => git(["ls-tree", "-r", "--name-only", "main"], REMOTE).split("\n");
const has = (id) => files().some((f) => f.includes(id));
const write = (m, changes) => m.json("devices-write", "--changes", Buffer.from(JSON.stringify(changes)).toString("base64"), "--message", "test");
const id = (n) => `d0000000-0000-4000-8000-00000000000${n}`;

try {
  const home = pc("Home");
  const work = pc("Work");
  home.chat(id(1), "from home");
  work.chat(id(2), "from work");
  home.run("pull-all");
  const list = home.json("devices");
  const w = list.devices?.find((d) => d.name === "Work");
  check("devices: each PC lists all of them, with its own", list.slug === "home" && !list.removed && list.devices?.length === 2 && !!w?.pcId && !!w.lastSeenAt, JSON.stringify(list));
  check("devices: a PC's own file can only be removed, not written", write(home, [{ path: "work.json", value: { name: "x" } }]).ok === false);

  const off = write(home, [{ path: `removed/${w.slug}.json`, value: { pcId: w.pcId, name: "Work", by: "Home", at: new Date().toISOString() } }, { path: "work.json", value: null }]);
  check("removed: it's off the list", off.ok && home.json("devices").devices.map((d) => d.name).join() === "Home" && !files().includes("_devices/work.json"), JSON.stringify(off));
  const up = work.chat(id(3), "after it was removed");
  check("removed: what it does from then on isn't uploaded", !has(id(3)), up.stdout + up.stderr);
  home.chat(id(4), "home goes on");
  const pull = work.run("pull-all");
  const local = fs.readdirSync(path.join(work.claude, "projects"), { recursive: true }).join(" ");
  check("removed: and nothing new comes down", !local.includes(id(4)), pull.stdout + pull.stderr);
  const said = work.json("devices");
  check("removed: it knows, and by which PC", said.removed?.by === "Home", JSON.stringify(said));
  check("removed: its file doesn't come back by itself", !files().includes("_devices/work.json"));
  check("removed: the others go on as before", has(id(4)));

  const back = work.json("rejoin");
  const now = work.chat(id(3), "and once more");
  check("rejoined: it syncs again, with what was left", back.ok && has(id(3)) && !work.json("devices").removed, JSON.stringify(back) + now.stdout + now.stderr);
  check("rejoined: and is on the others' list again", home.run("pull-all").status === 0 && home.json("devices").devices.length >= 2);
} catch (e) {
  check("ran to the end", false, e.stack);
} finally {
  fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
console.log(`\n${count - failed}/${count} passed`);
process.exitCode = failed ? 1 : 0;
