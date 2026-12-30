// Settings > Sync & folders: the two switches, an import kept on this PC, and sending it to GitHub later, in the
// real app. A made-up profile and a local bare repo in place of GitHub. Run from _app after building:
//   node test/e2e/lean-sync.e2e.mjs [folder for screenshots]
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { _electron as electron } from "playwright";

const shots = process.argv[2];
const base = path.resolve("test-results");
fs.mkdirSync(base, { recursive: true });
const home = fs.mkdtempSync(path.join(base, "lean-"));
const p = (...parts) => path.join(home, ...parts);
const git = (args, cwd = home) => {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 2 ** 28 });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
};
for (const f of ["data", "roaming", "local", "app", "temp", "codex", "claude", "claude-other", "work/site", "work/boat"]) fs.mkdirSync(p(f), { recursive: true });
const REMOTE = p("remote.git");
for (const r of [REMOTE, p("main.git")]) {
  git(["init", "-q", "--bare", "-b", "main", r]);
  git(["clone", "-q", r, `${r}-seed`]);
  fs.writeFileSync(path.join(`${r}-seed`, ".gitattributes"), "* -text\n");
  git(["add", "."], `${r}-seed`);
  git(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init"], `${r}-seed`);
  git(["push", "-q", "origin", "HEAD:main"], `${r}-seed`);
}
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CONVERSATIONS_|CLAUDE|PIGEON_|ANTHROPIC_|CODEX_)/i.test(k)));
const engine = (sync, claude, ...args) => {
  const r = spawnSync(process.execPath, [path.resolve("../_sync/sync.mjs"), ...args], { encoding: "utf8", env: { ...clean, CLAUDE_CONFIG_DIR: claude, CLAUDE_SYNC_HOME: sync } });
  if (r.status !== 0) throw new Error(r.stdout + r.stderr);
};
engine(p("sync"), p("claude"), "setup", "--remote", p("main.git"), "--machine", "PC-A");
engine(p("sync-other"), p("claude-other"), "setup", "--remote", REMOTE, "--machine", "PC-A");
// Three made-up Claude Code chats in two projects, one with a picture big enough to be worth naming.
const picture = crypto.randomBytes(30_000_000).toString("base64");
const chats = ["site", "site", "boat"].map((project, i) => {
  const id = crypto.randomUUID();
  const cwd = fs.realpathSync.native(p("work", project));
  const at = path.join(p("claude/projects"), cwd.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(at, { recursive: true });
  const e = (type, content, parentUuid = null) => ({ type, parentUuid, uuid: crypto.randomUUID(), sessionId: id, cwd, version: "2.1.0", entrypoint: "cli", promptSource: "typed", timestamp: new Date().toISOString(), message: { role: type, content } });
  const first = e("user", [...(i ? [] : [{ type: "image", source: { type: "base64", media_type: "image/png", data: picture } }]), { type: "text", text: `Question number ${i}` }]);
  fs.writeFileSync(path.join(at, `${id}.jsonl`), [first, e("assistant", [{ type: "text", text: "An answer." }], first.uuid)].map((x) => JSON.stringify(x)).join("\n") + "\n");
  return { id, project };
});
// (Chats of the first workspace here already: an import into the other one copies them.)
fs.writeFileSync(p("data/settings.json"), JSON.stringify({ welcomed: true, syncAutomatically: false, storeSetupDone: true }));
fs.mkdirSync(p("data/workspaces/other"), { recursive: true });
fs.copyFileSync(p("data/settings.json"), p("data/workspaces/other/settings.json"));
fs.writeFileSync(p("data/workspaces.json"), JSON.stringify({ current: "other", extra: [{ id: "other", name: "Other", remote: REMOTE, claudeDir: p("claude-other"), syncHome: p("sync-other") }] }));
const env = {
  ...clean, APPDATA: p("roaming"), LOCALAPPDATA: p("local"), TEMP: p("temp"), TMP: p("temp"), USERPROFILE: home, HOME: home,
  GIT_CONFIG_GLOBAL: p("gitconfig"), GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", PIGEON_TEST_GITHUB: "http://127.0.0.1:9",
  CONVERSATIONS_TEST_NO_RELAUNCH: "1", CONVERSATIONS_RELAY_URL: "http://127.0.0.1:9",
  CODEX_HOME: p("codex"), CLAUDE_CONFIG_DIR: p("claude"), CLAUDE_SYNC_HOME: p("sync"), CONVERSATIONS_DATA_DIR: p("data"), CONVERSATIONS_APP_HOME: p("app"), CONVERSATIONS_ENGINE: path.resolve("../_sync/sync.mjs"),
};
const onGitHub = () => git(["ls-tree", "-r", "--name-only", "main"], REMOTE).split("\n").filter((f) => f.endsWith("meta.json")).length;
const until = async (what, fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 250))) if (await fn()) return;
  throw new Error(`never happened: ${what}`);
};
const app = await electron.launch({ args: [".", "--user-data-dir=" + p("electron")], cwd: process.cwd(), env, timeout: 30_000 });
let failed = null;
try {
  const win = await app.firstWindow();
  win.setDefaultTimeout(15_000);
  const shot = async (name) => shots && (fs.mkdirSync(shots, { recursive: true }), await win.screenshot({ path: path.join(shots, `${name}.png`) }));
  const list = await win.evaluate(() => window.conversations.workspace.list());
  const id = list.current;
  assert.notEqual(id, "main");
  const syncHome = list.workspaces.find((w) => w.id === id).syncHome ?? p("sync-other");
  const config = () => JSON.parse(fs.readFileSync(path.join(syncHome, "config.json"), "utf8"));

  await win.locator('[aria-label="Add a project"]').first().click();
  await win.getByRole("menuitem").filter({ hasText: "Bring in earlier chats" }).click();
  const modal = win.getByRole("dialog").filter({ has: win.locator("#import-chats-title") });
  await modal.getByRole("switch", { name: "From Claude Code" }).click();
  await modal.getByText(/^About \d+ MB to upload\. Settings > Sync & folders can leave out pictures \(about \d+ MB\)/).waitFor();
  assert.match(await modal.getByRole("listitem").filter({ hasText: "site" }).innerText(), /2 chats · about (2[5-9]|3[0-5]) MB/);
  assert.match(await modal.getByRole("listitem").filter({ hasText: "boat" }).innerText(), /1 chat · about 1 KB/);
  assert.match(await modal.locator("[data-upload-choice]").innerText(), /Sync to GitHub/);
  await modal.locator("[data-upload-choice] button").click();
  await win.getByRole("option", { name: /^Keep on this (PC|Mac) for now$/ }).click();
  await shot("1-import");
  await modal.getByRole("button", { name: "Import 3 chats" }).click();
  await modal.waitFor({ state: "hidden" });
  await win.getByText(/3 chats brought over\. They stay on this (PC|Mac) until you sync them/).waitFor();
  for (const c of chats) await win.waitForSelector(`[data-id="${c.id}"]`);
  await new Promise((r) => setTimeout(r, 3000));
  assert.equal(onGitHub(), 0);
  const kept = () => Object.values(JSON.parse(fs.readFileSync(path.join(syncHome, "private.json"), "utf8")).chats).filter((c) => c.kept).length;
  assert.equal(kept(), 3);
  assert.ok(JSON.parse(fs.readFileSync(p("claude-other/settings.json"), "utf8")).cleanupPeriodDays >= 3650); // (or Claude Code would delete them)
  await shot("1b-kept");
  console.log("PASS An import kept on this PC is listed, and nothing of it goes up");

  await win.keyboard.press("Control+,");
  let set = null;
  await until("the settings window", async () => {
    for (const w of app.windows()) if (await w.getByText("Sync & folders", { exact: true }).count().catch(() => 0)) set = w;
    return !!set;
  });
  await set.getByText("Sync & folders", { exact: true }).first().click();
  set.setDefaultTimeout(15_000);
  const pictures = set.getByRole("switch", { name: "Leave pictures out" });
  const logs = set.getByRole("switch", { name: "Leave helper logs out" });
  assert.equal(await pictures.getAttribute("aria-checked"), "false");
  assert.equal(await logs.getAttribute("aria-checked"), "false");
  await pictures.click();
  const told = async (what, on) => (await set.evaluate(() => window.conversations.sync.status())).leaveOut?.[what] === on;
  await until("the setting saved", async () => config().leaveOutImages === true && await told("images", true));
  await logs.click();
  await until("the setting saved", async () => config().leaveOutHelperLogs === true && await told("logs", true) && await logs.getAttribute("aria-checked") === "true");
  await logs.click();
  await until("the setting off again", () => config().leaveOutHelperLogs === false);
  console.log("PASS Both switches are off at first, and are saved for this workspace");

  await set.getByText("3 imported chats").waitFor();
  if (shots) await set.screenshot({ path: path.join(shots, "2-settings.png") });
  await set.getByRole("button", { name: "Sync to GitHub…" }).click();
  const sheet = set.getByRole("dialog").filter({ has: set.locator("#kept-chats-title") });
  await sheet.getByText(/^About \d+ KB to upload\.\s*$/).waitFor();
  await sheet.getByRole("checkbox").nth(1).uncheck();
  if (shots) await set.screenshot({ path: path.join(shots, "3-sync-kept.png") });
  await sheet.getByRole("button", { name: "Sync 2 chats" }).click();
  await sheet.waitFor({ state: "hidden" });
  await set.getByText("1 imported chat").waitFor();
  await until("two on GitHub", () => onGitHub() === 2);
  assert.equal(kept(), 1);
  const file = git(["ls-tree", "-r", "--name-only", "main"], REMOTE).split("\n").find((f) => f.includes(chats[0].id) && f.endsWith("transcript.jsonl"));
  const up = git(["show", `main:${file}`], REMOTE);
  assert.ok(up.includes("[Image left out of the synced copy]") && up.length < 5000);
  assert.equal(fs.readdirSync(p("claude"), { recursive: true }).filter((f) => f.endsWith(`${chats[0].id}.jsonl`)).length, 1);
  console.log("PASS The chosen projects go up later, without their pictures; the other stays");
} catch (e) {
  failed = e;
  if (shots) for (const [i, w] of app.windows().entries()) await w.screenshot({ path: path.join(shots, `failed-${i}.png`) }).catch(() => {});
} finally {
  const child = app.process();
  if (child.exitCode === null) {
    const gone = new Promise((r) => child.once("exit", r));
    const timer = setTimeout(() => child.kill(), 10_000);
    void app.close().catch(() => {});
    await gone;
    clearTimeout(timer);
  }
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 });
}
if (failed) {
  console.error(failed);
  process.exit(1);
}
