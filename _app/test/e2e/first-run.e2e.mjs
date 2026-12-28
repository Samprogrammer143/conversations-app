// The Microsoft Store version's first screens, in the real app with a pretend home folder:
// stand-ins for the installers and for GitHub, everything else real (the app's repository copied
// from this one's commits, the sync set up against a local repository). Windows only.
//   node test/e2e/first-run.e2e.mjs [new|move|another] [--shots <folder>]
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const only = ["new", "move", "another"].find((n) => process.argv.includes(n));
const shots = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1] : null;
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  (${String(detail).slice(0, 600)})` : ""}`);
  if (!ok) failed++;
};
const where = (exe) => execFileSync("where.exe", [exe], { encoding: "utf8" }).split(/\r?\n/)[0].trim();
// (From Git Bash the first git.exe is one deeper than the folder that holds cmd/.)
let realGit = path.dirname(where("git.exe"));
while (!fs.existsSync(path.join(realGit, "cmd", "git.exe"))) realGit = path.dirname(realGit);
const realNode = path.dirname(process.execPath);
const git = (args, cwd) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const json = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const until = async (f, ms = 60_000) => {
  for (const t = Date.now(); Date.now() - t < ms; await new Promise((r) => setTimeout(r, 200))) {
    const v = await Promise.resolve(f()).catch(() => null);
    if (v) return v;
  }
  return null;
};

function world() {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "pigeon-first-")));
  const home = path.join(dir, "home");
  const pf = path.join(dir, "pf");
  const local = path.join(home, "AppData", "Local");
  const roaming = path.join(home, "AppData", "Roaming");
  for (const d of [path.join(home, ".claude"), pf, local, roaming]) fs.mkdirSync(d, { recursive: true });
  // The stand-in installer: "installs" by linking the real tool into the pretend Program Files. Node is refused the first time.
  const standIn = path.join(dir, "install.cjs");
  fs.writeFileSync(standIn, `const fs = require("node:fs"), path = require("node:path"); const [, , id] = process.argv;
const said = path.join(${JSON.stringify(dir)}, "asked-" + id); const first = !fs.existsSync(said); fs.appendFileSync(said, "x");
if (id === "node" && first) process.exit(3);
if (id === "git") fs.symlinkSync(${JSON.stringify(realGit)}, path.join(${JSON.stringify(pf)}, "Git"), "junction");
if (id === "node") fs.symlinkSync(${JSON.stringify(realNode)}, path.join(${JSON.stringify(pf)}, "nodejs"), "junction");
if (id === "claude") { const b = path.join(${JSON.stringify(home)}, ".local", "bin"); fs.mkdirSync(b, { recursive: true }); fs.copyFileSync(path.join(process.env.SystemRoot, "System32", "where.exe"), path.join(b, "claude.exe")); }
`);
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CONVERSATIONS_|CLAUDE|PIGEON_|ANTHROPIC_|CODEX_|OneDrive|PATH$|PROGRAMFILES$|LOCALAPPDATA$|APPDATA$|USERPROFILE$|HOME$)/i.test(k)));
  const sys = path.join(process.env.SystemRoot, "System32");
  const env = {
    ...clean, USERPROFILE: home, HOME: home, LOCALAPPDATA: local, APPDATA: roaming, ProgramFiles: pf, PATH: [sys, path.join(sys, "WindowsPowerShell", "v1.0")].join(";"),
    GIT_CONFIG_GLOBAL: path.join(dir, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1",
    PIGEON_STORE_WORKER: "1", PIGEON_STORE_HOME: path.join(home, ".pigeon"), PIGEON_TEST_SETUP: standIn, PIGEON_TEST_PROGRAM_FILES: pf,
    CONVERSATIONS_APP_REPO_URL: path.resolve(root, ".."), CONVERSATIONS_TEST_NO_RELAUNCH: "1", CONVERSATIONS_RELAY_URL: "http://127.0.0.1:9", CLAUDE_SYNC_DISABLE: "1",
  };
  fs.writeFileSync(path.join(dir, "gitconfig"), "[user]\n\tname = Test\n\temail = test@example.invalid\n[init]\n\tdefaultBranch = main\n[safe]\n\tdirectory = *\n");
  return { dir, home, pf, local, roaming, env, store: path.join(home, ".pigeon") };
}
const launch = async (w) => {
  const app = await electron.launch({ args: [root], cwd: root, env: w.env, timeout: 60_000 });
  const win = await app.firstWindow();
  return { app, win };
};
const title = (win) => win.locator(".welcome-window h1").first().textContent({ timeout: 30_000 });
const press = (win, name) => win.getByRole("button", { name, exact: true }).click({ timeout: 15_000 });
const shot = async (win, name) => {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await win.waitForTimeout(400);
  for (const scheme of ["light", "dark"]) {
    await win.emulateMedia({ colorScheme: scheme });
    await win.screenshot({ path: path.join(shots, `${name}-${scheme}.png`) });
  }
  await win.emulateMedia({ colorScheme: null });
};
const exited = (app) => new Promise((r) => app.process().once("exit", () => r(true)));
const log = (w) => {
  try {
    return fs.readFileSync(path.join(w.store, "Conversations", "app.log"), "utf8").split("\n").slice(-25).join("\n");
  } catch {
    return "";
  }
};

async function newPc() {
  const w = world();
  // A chat this PC already had.
  const id = "11111111-2222-4333-8444-555555555555";
  const proj = path.join(w.home, ".claude", "projects", "C--work-site");
  fs.mkdirSync(proj, { recursive: true });
  fs.writeFileSync(path.join(proj, `${id}.jsonl`), JSON.stringify({ type: "user", uuid: id, sessionId: id, cwd: "C:\\work\\site", timestamp: new Date().toISOString(), message: { role: "user", content: "hello" } }) + "\n");
  // ...and one from a project you don't want here.
  const other = "11111111-2222-4333-8444-666666666666";
  const oldProj = path.join(w.home, ".claude", "projects", "C--work-old");
  fs.mkdirSync(oldProj, { recursive: true });
  fs.writeFileSync(path.join(oldProj, `${other}.jsonl`), JSON.stringify({ type: "user", uuid: other, sessionId: other, cwd: "C:\\work\\old", timestamp: new Date().toISOString(), message: { role: "user", content: "an old one" } }) + "\n");
  // GitHub: makes a repository, but the first name is taken.
  const asked = [];
  const bare = path.join(w.dir, "pigeon-chats-2.git");
  const server = http.createServer((q, r) => {
    let b = "";
    q.on("data", (d) => (b += d)).on("end", () => {
      // (Only what makes one is of interest; anything else asked finds nothing.)
      if (q.method !== "POST") return r.writeHead(q.url === "/user" ? 200 : 404, { "content-type": "application/json" }), r.end(q.url === "/user" ? '{"id":7,"login":"me"}' : "{}");
      const j = JSON.parse(b);
      asked.push({ url: q.url, auth: q.headers.authorization, ...j });
      const taken = j.name === "pigeon-chats";
      if (!taken) execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
      r.writeHead(taken ? 422 : 201, { "content-type": "application/json" });
      r.end(JSON.stringify(taken ? { message: "Repository creation failed.", errors: [{ message: "name already exists on this account" }] } : { clone_url: bare, private: true }));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  w.env.PIGEON_TEST_GITHUB = `http://127.0.0.1:${server.address().port}`;
  w.env.PIGEON_TEST_MANAGER = "!f() { test \"$1\" = get && echo username=me && echo password=made-up-token; }; f";
  let app, win;
  try {
    ({ app, win } = await launch(w));
    check("a new PC starts with whose models you want", (await title(win)) === "What do you want to chat with?", await title(win));
    check("...and waits until you've chosen", await win.getByRole("button", { name: "Install 2 tools" }).isDisabled(), await win.locator(".fitted").innerText());
    await shot(win, "A1-nothing-chosen");
    await win.getByRole("switch", { name: "Gemini" }).click();
    await win.getByRole("switch", { name: "Claude" }).click();
    await win.getByRole("button", { name: "Install 4 tools" }).waitFor({ timeout: 5000 });
    await win.getByRole("switch", { name: "Gemini" }).click();
    await win.getByRole("button", { name: "Install 3 tools" }).waitFor({ timeout: 5000 });
    check("...then counts the ones it will install", true);
    const size = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((x) => x.getContentBounds().height));
    check("...in a window as tall as they are", size.length === 1 && size[0] > 480 && size[0] < 760, JSON.stringify(size));
    await shot(win, "F1-tools");
    await press(win, "Install 3 tools");
    await win.waitForSelector("text=Setting things up", { timeout: 10_000 });
    await shot(win, "F2-installing");
    await win.waitForSelector("text=One tool didn’t install", { timeout: 240_000 });
    check("a No to Windows' prompt is said as one", await win.getByText("Windows didn’t give permission").isVisible());
    check("the others are installed, Pigeon's own parts too (without Node's npm)", (await win.getByText("Installed", { exact: true }).count()) === 3, log(w));
    await shot(win, "F3-failed");
    await press(win, "Try again");
    await win.waitForSelector("text=Everything is ready", { timeout: 60_000 });
    check("trying again installs it, and only it", ["git", "claude"].every((t) => fs.readFileSync(path.join(w.dir, `asked-${t}`), "utf8") === "x"));
    await shot(win, "F2-ready");
    check("...and those you didn't choose aren't there", !(await win.locator(".fitted").innerText()).includes("Codex") && !fs.existsSync(path.join(w.dir, "asked-agy")));
    await press(win, "Continue");
    await win.waitForSelector("text=Bring in your earlier chats?");
    const rows = win.locator(".checklist.earlier .check-row");
    await rows.first().waitFor();
    check("the chats already here are offered, a project a row", (await rows.count()) === 2 && (await win.getByRole("button", { name: "Bring in 2 chats" }).isVisible()), await win.locator(".fitted").innerText());
    await shot(win, "A2-earlier");
    await win.getByRole("switch", { name: "Bring in old" }).click();
    await press(win, "Bring in 1 chat");
    // (The guided setup asks what brings you here first; "new" goes on as before.)
    await win.waitForSelector("text=What brings you here?");
    await win.getByText("I’m new to Pigeon").click();
    await win.waitForSelector("text=Keep your chats in sync?");
    await shot(win, "F4-sync");
    await press(win, "Connect");
    await win.getByLabel("Repository address").fill("not an address");
    await win.getByRole("button", { name: "Connect" }).click();
    check("a wrong address is refused in words", await win.getByText("doesn't look like a repository address").isVisible({ timeout: 5000 }).catch(() => false) || !!(await until(() => win.getByText("doesn't look like a repository address").isVisible(), 5000)));
    await win.getByLabel("Repository address").fill(path.join(w.dir, "nowhere.git"));
    fs.mkdirSync(path.join(w.dir, "nowhere.git"));
    await win.getByRole("button", { name: "Connect" }).click();
    await until(() => win.locator(".ws-error").isVisible(), 30_000);
    await until(() => win.getByRole("button", { name: "Make one" }).isEnabled(), 30_000);
    check("a repository that can't be opened leaves nothing behind", !fs.existsSync(path.join(w.store, "claude-conversation-sync", "repo")), log(w));
    await shot(win, "F4-refused");
    const gone = exited(app);
    await press(win, "Make one");
    check("making one restarts the app", !!(await Promise.race([gone, new Promise((r) => setTimeout(() => r(false), 90_000))])), `${log(w)}`);
    check("GitHub is asked for a private repository, with your sign-in", asked.length === 2 && asked.every((a) => a.private === true && a.auth === "Bearer made-up-token" && a.url === "/user/repos") && asked[1].name === "pigeon-chats-2", JSON.stringify(asked.map((a) => ({ ...a, auth: "" }))));
    check("the sign-in is written nowhere", !log(w).includes("made-up-token"));
    const cfg = json(path.join(w.store, "claude-conversation-sync", "config.json"));
    check("sync is set up with it, the chats already here still due", cfg.remote === bare && cfg.uploadExistingDue === true, JSON.stringify(cfg));
    const hooks = JSON.stringify(json(path.join(w.home, ".claude", "settings.json")).hooks);
    check("a terminal's Claude Code runs the sync in ~/.pigeon", hooks.includes(".pigeon/conversations-app/_sync/sync.mjs"), hooks);

    ({ app, win } = await launch(w));
    await win.waitForSelector(".welcome-window .terms input", { timeout: 30_000 });
    check("then the usual welcome", (await title(win)) === "Welcome to Pigeon");
    check("...with Claude's sign-in a button away", await win.getByRole("button", { name: "Sign in" }).isVisible());
    await shot(win, "S6-welcome");
    await win.waitForTimeout(6000);
    check("nothing is uploaded before you accept", !git(["ls-tree", "-r", "--name-only", "main"], bare).includes(id));
    await win.locator(".terms input").check();
    const next = app.waitForEvent("window", { timeout: 20_000 });
    await win.locator(".welcome-window .btn-primary").last().click();
    const main = await next;
    check("and the app", (await until(() => main.evaluate(() => document.body.dataset.window), 15_000)) === "main");
    const up = await until(() => git(["ls-tree", "-r", "--name-only", "main"], bare).includes(id), 90_000);
    check("the chat this PC already had is uploaded in the background", !!up, log(w));
    const files = git(["ls-tree", "-r", "--name-only", "main"], bare);
    const listed = (await until(() => main.evaluate(async () => { const s = await window.conversations.list.sidebar(); return s?.total ? s.total : null; }), 15_000)) ?? 0;
    check("...and the one you left out isn't, nor is it in the list", !files.includes(other) && listed === 1, `${listed} ${files}`);
    check("...and it is still on the PC, as it was", fs.existsSync(path.join(oldProj, `${other}.jsonl`)));
  } finally {
    await app?.close().catch(() => {});
    server.close();
    done(w);
  }
}

async function move() {
  const w = world();
  // Every tool here already, and the website's version, set up with two workspaces.
  fs.symlinkSync(realGit, path.join(w.pf, "Git"), "junction");
  fs.symlinkSync(realNode, path.join(w.pf, "nodejs"), "junction");
  const bin = path.join(w.home, ".local", "bin");
  fs.mkdirSync(bin, { recursive: true });
  const whereExe = path.join(process.env.SystemRoot, "System32", "where.exe");
  fs.copyFileSync(whereExe, path.join(bin, "claude.exe"));
  const old = (p) => path.join(w.local, p);
  fs.mkdirSync(old("Programs/Conversations"), { recursive: true });
  fs.copyFileSync(whereExe, old("Programs/Conversations/Conversations.exe"));
  git(["clone", "-q", path.resolve(root, ".."), old("conversations-app")]);
  const base = { ...w.env, PATH: `${path.join(realGit, "cmd")};${realNode};${w.env.PATH}` };
  delete base.PIGEON_STORE_WORKER;
  delete base.PIGEON_STORE_HOME;
  const remotes = {};
  for (const [id, extra] of [["main", {}], ["work", { CLAUDE_CONFIG_DIR: path.join(w.home, ".claude-work"), CLAUDE_SYNC_HOME: old("claude-conversation-sync-work") }]]) {
    remotes[id] = path.join(w.dir, `${id}.git`);
    git(["init", "-q", "--bare", "-b", "main", remotes[id]]);
    execFileSync(process.execPath, [old("conversations-app/_sync/install.mjs"), "--remote", remotes[id], "--machine", "Old PC"], { env: { ...base, ...extra }, stdio: "pipe" });
  }
  const data = old("Conversations");
  fs.mkdirSync(path.join(data, "workspaces", "work"), { recursive: true });
  fs.mkdirSync(path.join(data, "app", "0.5.1"), { recursive: true });
  fs.writeFileSync(path.join(data, "app", "0.5.1", "x"), "x");
  fs.writeFileSync(path.join(data, "settings.json"), JSON.stringify({ welcomed: true, termsAcceptedAt: new Date().toISOString(), theme: "dark", startAtLogin: false, syncAutomatically: false }));
  fs.writeFileSync(path.join(data, "workspaces.json"), JSON.stringify({ current: "main", mainName: "Home", extra: [{ id: "work", name: "Work", remote: remotes.work }] }));
  fs.mkdirSync(path.join(data, "tools", "claude", "1.0.0"), { recursive: true });
  fs.writeFileSync(path.join(data, "tools", "claude", "1.0.0", "claude.exe"), "x");
  fs.mkdirSync(path.join(w.roaming, "Conversations", "Partitions", "browser-main"), { recursive: true });
  fs.writeFileSync(path.join(w.roaming, "Conversations", "Partitions", "browser-main", "kept"), "x");
  fs.mkdirSync(path.join(w.roaming, "Conversations", "Cache"), { recursive: true });
  fs.writeFileSync(path.join(w.roaming, "Conversations", "Cache", "big"), "x");
  const cmd = old("Microsoft/WindowsApps/claude-work.cmd");
  fs.mkdirSync(path.dirname(cmd), { recursive: true });
  fs.writeFileSync(cmd, `@echo off\r\nset "CLAUDE_CONFIG_DIR=${path.join(w.home, ".claude-work")}"\r\nset "CLAUDE_SYNC_HOME=${old("claude-conversation-sync-work")}"\r\n"${path.join(bin, "claude.exe")}" %*\r\n`);
  const print = () => {
    const o = {};
    const go = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? go(path.join(d, e.name)) : (o[path.join(d, e.name)] = fs.statSync(path.join(d, e.name)).size)));
    for (const d of [data, old("claude-conversation-sync"), old("claude-conversation-sync-work"), path.join(w.roaming, "Conversations")]) go(d);
    return JSON.stringify(o);
  };
  const before = print();
  let app, win;
  try {
    ({ app, win } = await launch(w));
    check("a PC with the website's version is told so first", (await title(win)) === "Pigeon is already on this PC", await title(win));
    await shot(win, "F5-already");
    const gone = exited(app);
    await press(win, "Move to this version");
    check("moving restarts the app", !!(await Promise.race([gone, new Promise((r) => setTimeout(() => r(false), 90_000))])), log(w));
    check("nothing of the website's version changed", print() === before);
    for (const [id, dir] of [["main", ".claude"], ["work", ".claude-work"]]) {
      const text = JSON.stringify(json(path.join(w.home, dir, "settings.json")).hooks);
      check(`${id}: a terminal's hooks use the copy, and only it`, text.includes(".pigeon/conversations-app/_sync") && !text.includes("home/AppData"), text);
      const rules = fs.readFileSync(path.join(w.home, dir, "CLAUDE.md"), "utf8");
      check(`${id}: so do the shared rules, once`, (rules.match(/_shared\/CLAUDE\.md/g) ?? []).length === 1 && rules.includes(".pigeon"), rules);
    }
    const c = fs.readFileSync(cmd, "utf8");
    check("claude-work too", c.includes(path.join(w.store, "claude-conversation-sync-work")) && c.includes("claude.exe\" %*"), c);
    ({ app, win } = await launch(w));
    check("then the app opens, with no more questions", (await until(() => win.evaluate(() => document.body.dataset.window), 20_000)) === "main");
    const s = await win.evaluate(() => window.conversations.settings.get());
    const ws = await win.evaluate(() => window.conversations.workspace.list());
    check("with your settings and workspaces", s.theme === "dark" && s.startAtLogin === false && ws.workspaces.map((x) => x.name).join() === "Home,Work" && ws.workspaces.every((x) => x.setUp), JSON.stringify(ws));
    check("but not the tools' copies: it fetches its own", !fs.existsSync(path.join(w.store, "Conversations", "tools", "claude", "1.0.0")));
    check("and the browser's sign-ins, without its cache", fs.existsSync(path.join(w.store, "Conversations", "electron", "Partitions", "browser-main", "kept")) && !fs.existsSync(path.join(w.store, "Conversations", "electron", "Cache", "big")));
    const st = json(path.join(w.store, "claude-conversation-sync", "config.json"));
    check("the PC keeps its name and repository", st.machine === "Old PC" && st.remote === remotes.main, JSON.stringify(st));
    check("nothing half done is left", !fs.readdirSync(w.store).some((n) => /moving|before-move|\.tmp/.test(n)), fs.readdirSync(w.store).join());
  } finally {
    await app?.close().catch(() => {});
    done(w);
  }
}

/** The guided setup in the Store's version: a PC of someone who has Pigeon on another one. */
async function another() {
  const w = world();
  fs.symlinkSync(realGit, path.join(w.pf, "Git"), "junction");
  fs.symlinkSync(realNode, path.join(w.pf, "nodejs"), "junction");
  const bin = path.join(w.home, ".local", "bin");
  fs.mkdirSync(bin, { recursive: true });
  fs.copyFileSync(path.join(process.env.SystemRoot, "System32", "where.exe"), path.join(bin, "claude.exe"));
  // The repository the other PC uses.
  // Keep the temp directory as Git sees it on Windows, including its short path if present.
  const bare = path.join(os.tmpdir(), path.basename(w.dir), "mine.git");
  const seed = path.join(w.dir, "seed");
  git(["init", "-q", "--bare", "-b", "main", bare]);
  git(["clone", "-q", bare, seed]);
  fs.mkdirSync(path.join(seed, "_devices"));
  fs.writeFileSync(path.join(seed, "_devices", "home-pc.json"), JSON.stringify({ name: "Home PC" }));
  git(["add", "."], seed);
  git(["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "init"], seed);
  git(["push", "-q", "origin", "HEAD:main"], seed);
  const asked = [];
  const repo = { id: 5, name: "mine", full_name: "me/mine", owner: { login: "me" }, private: true, clone_url: bare, size: 10, permissions: { push: true } };
  const server = http.createServer((q, r) => {
    const at = q.url.split("?")[0];
    asked.push(`${q.method} ${at}`);
    const body = at === "/user" ? { id: 7, login: "me" } : at === "/user/repos" ? [repo] : at === "/repositories/5" ? repo : at === "/repos/me/mine/contents/" ? [{ name: "_devices" }] : at.includes("/git/trees/") ? { tree: [] } : at === "/user/repository_invitations" ? [] : null;
    r.writeHead(body ? 200 : 404, { "content-type": "application/json", date: new Date().toUTCString() });
    r.end(JSON.stringify(body ?? {}));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  w.env.PIGEON_TEST_GITHUB = `http://127.0.0.1:${server.address().port}`;
  w.env.PIGEON_TEST_MANAGER = "!f() { test \"$1\" = get && echo username=me && echo password=made-up-token; }; f";
  let app, win;
  try {
    ({ app, win } = await launch(w));
    await press(win, "I’ll do it myself");
    await win.waitForSelector("text=What brings you here?", { timeout: 30_000 });
    check("the Store's version asks what brings you here, after its own screens", true);
    await win.getByText("I already use it on another PC").click();
    await win.getByRole("button", { name: "Use mine" }).waitFor({ timeout: 30_000 });
    await win.locator(".terms input").check();
    await win.getByRole("button", { name: "Use mine" }).click();
    const here = await win.waitForSelector("text=Your chats are here", { timeout: 60_000 }).then(() => true, () => false);
    check("the chats come, with Pigeon's own parts fetched on the way", here, `${await win.locator(".fitted").innerText()}\n${log(w)}`);
    if (here) await shot(win, "Store-chats-here");
    check("nothing is made on GitHub", !asked.some((a) => a.startsWith("POST")), asked.join());
    const s = json(path.join(w.store, "Conversations", "settings.json"));
    check("accepting there counts for the welcome too", s.welcomed === true && !!s.termsAcceptedAt && s.storeSetupDone === true, JSON.stringify(s));
    const gone = app.waitForEvent("window", { timeout: 20_000 });
    await win.locator(".welcome-window .close").click();
    const main = await gone;
    check("closing it opens the app, with the rest on the card", !!(await until(() => main.locator(".setup-card").isVisible(), 15_000)), log(w));
    await app.close();
    ({ app, win } = await launch(w));
    check("a later start goes straight to the app", (await until(() => win.evaluate(() => document.body.dataset.window), 20_000)) === "main");
  } finally {
    await app?.close().catch(() => {});
    server.close();
    done(w);
  }
}

function done(w) {
  // The links first: only they go, never the real tools they lead to.
  for (const l of ["Git", "nodejs"]) {
    try {
      fs.unlinkSync(path.join(w.pf, l));
    } catch {}
  }
  if (["Git", "nodejs"].some((l) => fs.existsSync(path.join(w.pf, l)))) return console.log(`left in place: ${w.dir}`);
  fs.rmSync(w.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 });
}

const runs = [["new", newPc], ["move", move], ["another", another]].filter(([n]) => !only || n === only);
for (const [n, f] of runs)
  try {
    await f();
  } catch (e) {
    check(`${n}: no error`, false, e.stack ?? e.message);
  }
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
