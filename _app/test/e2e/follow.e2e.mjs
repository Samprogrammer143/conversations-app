// Your projects on every PC (Figma P5b, S4b, S4c, K1, F1 to F3) with two real apps and two pretend PCs of one
// person: "Home PC", which has the projects, and "New laptop", new. The stand-in for GitHub is the
// tests' own (test/helpers/fake-github.ts), over http; each PC has a pretend home folder.
// Nothing of yours is read or touched.
//   node test/e2e/follow.e2e.mjs [--shots <folder>]
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { _electron as electron } from "playwright";
import { launchEnv } from "../../scripts/dev-sandbox.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const shots = process.argv.includes("--shots") ? path.resolve(process.argv[process.argv.indexOf("--shots") + 1]) : null;
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  (${String(detail).slice(0, 4000)})` : ""}`);
  if (!ok) failed++;
  return ok;
};
const need = (name, ok, detail) => {
  if (!check(name, ok, detail)) throw new Error(`stopped at: ${name}`);
};
const until = async (f, ms = 30_000) => {
  for (const t = Date.now(); Date.now() - t < ms; await new Promise((r) => setTimeout(r, 150))) {
    const v = await Promise.resolve().then(f).catch(() => null);
    if (v) return v;
  }
  return null;
};
const sh = (cmd, args, o = {}) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", windowsHide: true, ...o });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")}: ${r.stderr || r.stdout}`);
  return r.stdout.trim();
};

const S = fs.mkdtempSync(path.join(os.tmpdir(), "pigeon-follow-e2e-"));
const T = fs.realpathSync.native(S);
const tool = path.join(root, "..", "_sync", "sync.mjs");
const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: path.join(T, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1" };
fs.writeFileSync(path.join(T, "gitconfig"), "[user]\n\tname = Test\n\temail = test@example.invalid\n[init]\n\tdefaultBranch = main\n[safe]\n\tdirectory = *\n");
const git = (...a) => sh("git", a, { env: gitEnv });
const write = (f, s) => (fs.mkdirSync(path.dirname(f), { recursive: true }), fs.writeFileSync(f, s));

// The chats' repository, and a project's own ("web").
const mine = path.join(S, "my-pigeon-chats.git");
git("init", "-q", "--bare", "-b", "main", mine);
git("clone", "-q", mine, path.join(T, "seed"));
write(path.join(T, "seed", ".gitattributes"), "* -text\n");
fs.cpSync(path.dirname(tool), path.join(T, "seed", "_sync"), { recursive: true, filter: (p) => !p.includes("node_modules") });
git("-C", path.join(T, "seed"), "add", "."), git("-C", path.join(T, "seed"), "commit", "-qm", "init"), git("-C", path.join(T, "seed"), "push", "-q", "origin", "main");

// ------------------------------------------------------------------ GitHub
await build({ entryPoints: [path.join(root, "test", "helpers", "fake-github.ts")], bundle: true, platform: "node", format: "esm", outfile: path.join(T, "hub.mjs"), logLevel: "error" });
const { FakeGitHub } = await import(pathToFileURL(path.join(T, "hub.mjs")).href);
const hub = new FakeGitHub(path.join(S, "hub"));
const me = hub.as("alex-example");
hub.has("alex-example", "my-pigeon-chats", mine);
const server = http.createServer((q, r) => {
  const parts = [];
  q.on("data", (d) => parts.push(d)).on("end", async () => {
    const at = q.url.split("?")[0];
    const body = Buffer.concat(parts);
    const say = (status, v, raw) => (r.writeHead(status, { "content-type": raw ? "application/octet-stream" : "application/json", date: new Date().toUTCString() }), r.end(status === 204 ? undefined : (raw ?? JSON.stringify(v))));
    try {
      if (at === "/") return say(200, {});
      if (at === "/user") return say(200, { ...(await me.user()), name: "Alex" });
      if (at === "/user/repository_invitations") return say(200, []);
      const m = /^\/repos\/[^/]+\/([^/]+)\/(contents|git\/trees)\/(.*)$/.exec(at);
      if (m) {
        const files = hub.files(m[1]);
        if (m[2] === "git/trees") return say(200, { tree: files.map((p) => ({ path: p })), truncated: false });
        if (!m[3]) return say(200, [...new Set(files.map((f) => f.split("/")[0]))].map((name) => ({ name })));
        return say(200, { content: hub.read(m[1], decodeURIComponent(m[3])).toString("base64") });
      }
      const json = /json/.test(q.headers["content-type"] ?? "") ? JSON.parse(body.toString() || "null") : undefined;
      const a = await me.request(q.method, q.url, json !== undefined ? { json } : body.length ? { body } : {});
      say(a.status, a.json, a.body);
    } catch {
      say(404, {});
    }
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));

// ------------------------------------------------------------------ the PCs
const sys = path.join(process.env.SystemRoot ?? "", "System32");
let gitDir = process.platform === "win32" ? path.dirname(sh("where.exe", ["git.exe"]).split(/\r?\n/)[0]) : null;
while (gitDir && !fs.existsSync(path.join(gitDir, "cmd", "git.exe"))) gitDir = path.dirname(gitDir);
if (gitDir) gitDir = path.join(gitDir, "cmd");
function pc(folder, machine, settings) {
  const at = path.join(T, folder);
  const p = { machine, at, home: path.join(at, "home"), claude: path.join(at, "home", ".claude"), sync: path.join(at, "sync"), data: path.join(at, "data"), accounts: path.join(at, "accounts.json") };
  p.docs = path.join(p.home, "Documents");
  const local = path.join(p.home, "AppData", "Local");
  const roaming = path.join(p.home, "AppData", "Roaming");
  for (const d of [p.claude, p.data, local, roaming, ...["Downloads", "Documents", "Desktop", "Pictures", "Music", "Videos"].map((n) => path.join(p.home, n))]) fs.mkdirSync(d, { recursive: true });
  write(p.accounts, JSON.stringify({ chatgpt: { installed: true, signedIn: true, email: "alex@example.com" }, claude: { installed: true, signedIn: true, email: "alex@example.com" } }));
  const clean = Object.fromEntries(Object.entries(launchEnv()).filter(([k]) => !/^(CLAUDE|PIGEON_|ANTHROPIC_|CODEX_|OneDrive|LOCALAPPDATA$|APPDATA$|USERPROFILE$|HOME$|PATH$)/i.test(k)));
  p.env = {
    ...clean, ...gitEnv, USERPROFILE: p.home, HOME: p.home, LOCALAPPDATA: local, APPDATA: roaming,
    ...(process.platform === "win32" ? { PATH: [gitDir, path.dirname(process.execPath), sys, path.join(sys, "WindowsPowerShell", "v1.0")].join(";"), Path: undefined } : {}),
    CLAUDE_CONFIG_DIR: p.claude, CLAUDE_SYNC_HOME: p.sync, CLAUDE_SYNC_DISABLE: "1", CONVERSATIONS_DATA_DIR: p.data, CONVERSATIONS_ENGINE: tool, CODEX_HOME: path.join(at, ".codex"),
    CONVERSATIONS_LAUNCHER_DIR: path.join(at, "bin"), CONVERSATIONS_TEST_NO_RELAUNCH: "1", CONVERSATIONS_SDK_DIR: path.join(root, "test", "helpers", "fake-claude-sdk"), CONVERSATIONS_RELAY_URL: "http://127.0.0.1:9", CONVERSATIONS_TEST_HELLO: "verified",
    PIGEON_TEST_MACHINE: machine, PIGEON_TEST_GITHUB: `http://127.0.0.1:${server.address().port}`, PIGEON_TEST_MANAGER: '!f() { test "$1" = get && echo username=alex-example && echo password=made-up-token; }; f', PIGEON_TEST_ACCOUNTS: p.accounts,
  };
  for (const k of Object.keys(p.env)) if (p.env[k] === undefined) delete p.env[k];
  fs.writeFileSync(path.join(p.data, "settings.json"), JSON.stringify({ syncAutomatically: true, startAtLogin: false, checkWhileOpenSeconds: 5, ...settings }));
  p.engine = (...args) => spawnSync(process.execPath, [tool, ...args], { encoding: "utf8", windowsHide: true, env: { ...p.env, CLAUDE_SYNC_DISABLE: "" } });
  p.log = () => (fs.existsSync(path.join(p.data, "app.log")) ? fs.readFileSync(path.join(p.data, "app.log"), "utf8").split("\n").slice(-40).join("\n") : "");
  return p;
}
const home = pc("home-pc", "Home PC", { welcomed: true, termsAcceptedAt: new Date().toISOString() });
home.engine("setup", "--remote", mine, "--machine", "Home PC");
function chat(p, cwd, title, prompt, reply) {
  const id = randomUUID();
  const dir = path.join(p.claude, "projects", path.resolve(cwd).replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(dir, { recursive: true });
  const at = (s) => new Date(Date.now() - 3600_000 + s * 1000).toISOString();
  const [u, a] = [randomUUID(), randomUUID()];
  const rows = [
    { type: "user", uuid: u, parentUuid: null, sessionId: id, cwd, timestamp: at(0), entrypoint: "cli", promptSource: "typed", message: { role: "user", content: prompt } },
    { type: "assistant", uuid: a, parentUuid: u, sessionId: id, cwd, timestamp: at(20), entrypoint: "cli", message: { role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: reply }] } },
    { type: "custom-title", customTitle: title, sessionId: id },
  ];
  const file = path.join(dir, `${id}.jsonl`);
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  fs.utimesSync(file, new Date(at(20)), new Date(at(20)));
  const r = p.engine("push", "--session", id, "--cwd", cwd, "--json");
  if (r.status !== 0) throw new Error(`push: ${r.stderr || r.stdout}`);
  return id;
}
// Three projects: two only folders, one with nothing on GitHub that stays behind.
const garden = path.join(home.docs, "Garden plans");
write(path.join(garden, "beds.md"), "two beds\n");
write(path.join(garden, "notes", "seeds.txt"), "peas, beans\n");
write(path.join(garden, ".env"), "WATER_KEY=made-up-e2e-secret-1234567890\n");
write(path.join(garden, "node_modules", "x", "index.js"), "1\n");
const tax = path.join(home.docs, "Tax return");
write(path.join(tax, "2026.csv"), "a,b\n1,2\n");
write(path.join(home.claude, "skills", "letters", "SKILL.md"), "---\nname: letters\ndescription: Writes letters\n---\nWrite short letters.\n");
write(path.join(home.claude, ".claude.json"), JSON.stringify({ mcpServers: { notes: { type: "http", url: "https://notes.example.invalid/mcp" } } }));
const inGarden = chat(home, garden, "Raised beds", "How deep should a raised bed be?", "About 30 cm for most vegetables.");
const inTax = chat(home, tax, "Tax letter", "What does this letter ask for?", "Your payments on account.");

const apps = new Set();
async function open(p) {
  const app = await electron.launch({ args: [root], cwd: root, env: p.env, colorScheme: "light", timeout: 25_000 });
  apps.add(app);
  const win = await app.firstWindow();
  win.on("pageerror", (e) => check(`no error in ${p.machine}'s window`, false, e.message));
  return { app, win };
}
const shot = async (win, name) => {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await win.waitForTimeout(400);
  for (const scheme of ["light", "dark"]) {
    await win.emulateMedia({ colorScheme: scheme });
    await win.screenshot({ path: path.join(shots, `${name}-${scheme}.png`) });
  }
  await win.emulateMedia({ colorScheme: "light" });
};
const text = (win) => win.locator(".fitted").first().innerText({ timeout: 2000 }).catch((e) => e.message);
const title = (win, t, ms = 30_000) => until(async () => (await win.locator(".welcome-window h1").first().textContent({ timeout: 1000 })) === t, ms);
const press = (at, name) => at.getByRole("button", { name, exact: true }).click({ timeout: 15_000 });
const windowOf = (app, kind) => until(async () => {
  for (const w of app.windows()) if ((await w.evaluate(() => document.body.dataset.window).catch(() => null)) === kind) return w;
  return null;
});
const view = (w) => w.evaluate(() => window.conversations.follow.view());
const state = async (w, label) => (await view(w)).projects.find((p) => p.label === label);

try {
  const a = await open(home);
  await a.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await a.win.waitForSelector(".row", { timeout: 40_000 });
  const item = (w, label) => w.locator(".sidebar .sb-item, .sb-item").filter({ hasText: label }).first();
  need("both projects are in the sidebar", await until(async () => (await item(a.win, "Garden plans").count()) && (await item(a.win, "Tax return").count()), 20_000), await a.win.locator("body").innerText());

  // K1: asked once, by itself, with everything ticked; what goes up can be seen first.
  need("every project is asked about, by itself (K1)", !!(await title(a.win, "Keep your projects on every PC?", 40_000)), await text(a.win) + home.log());
  const k1 = await text(a.win);
  check("...ticked, with the private file said", (await a.win.locator('.keep [role=checkbox][aria-checked="true"]').count()) === 2 && k1.includes("1 is private, so it’s locked") && k1.includes("Keep 2 projects"), k1);
  await shot(a.win, "K1-keep");
  await press(a.win, "See the files of Garden plans");
  need("what goes up is seen first", !!(await title(a.win, "What goes up from Garden plans")) && !!(await until(async () => (await text(a.win)).includes("2 ordinary files"))), await text(a.win));
  const up = await text(a.win);
  check("...with the private file apart, and node_modules left out", up.includes("1 private file") && /\d+ left out/.test(up), up);
  await shot(a.win, "P5b-goes-up");
  const made = () => hub.repos.filter((r) => r.name !== "my-pigeon-chats").map((r) => r.name);
  check("nothing went anywhere yet", made().length === 0, made().join());
  await press(a.win, "Add project");
  await title(a.win, "Keep your projects on every PC?");
  await a.win.getByRole("checkbox", { name: "Keep Tax return" }).click();
  check("...nor by adding it to the list", made().length === 0, made().join());
  await press(a.win, "Keep 1 project");
  need("it's saved, but for its private file: that waits for a second way in", !!(await until(async () => /recovery phrase/.test((await state(a.win, "Garden plans"))?.why ?? ""), 60_000)), (await text(a.win)) + JSON.stringify(await state(a.win, "Garden plans")) + home.log());
  const repoName = made().find((n) => n !== "pigeon-private");
  const files = hub.files(repoName);
  check("its ordinary files are in a private repository of its own", hub.repo(repoName).private && files.includes("beds.md") && files.includes("notes/seeds.txt") && !files.some((f) => /node_modules|\.env/.test(f)), files.join());
  check("the private one is nowhere to be read", !hub.repos.some((r) => hub.everything(r.name).includes("made-up-e2e-secret")));
  check("the folder has no .git of Pigeon's in it", !fs.existsSync(path.join(garden, ".git")));
  check("the sheet is gone", (await a.win.locator(".follow-sheet").count()) === 0);
  // The row in Settings, and the sheet from it.
  {
    const opened = a.app.waitForEvent("window");
    await a.win.evaluate(() => window.conversations.app.showSettings("setup"));
    const st = await opened;
    await st.getByText("On all your PCs").waitFor({ timeout: 20_000 });
    await shot(st, "settings-setup");
    check("Settings says how many", (await st.locator("body").innerText()).includes("1 project from this PC is on all of them."), await st.locator("body").innerText());
    await press(st, "Projects…");
    await a.win.locator(".follow-sheet").waitFor({ timeout: 10_000 });
    await press(a.win, "See Garden plans");
    // (It may just be looking at the folder again: "Saving now" for a second.)
    await until(async () => /See them/.test(await text(a.win)) && !/Saving now/.test(await text(a.win)));
    await shot(a.win, "manage");
    const w = await text(a.win);
    check("a project that follows you says how it stands", w.includes("Private files go up once you’ve saved a recovery phrase") && /private file|1 private/.test(w), w);
    await a.win.locator(".follow-sheet .close").click();
    await (await a.app.browserWindow(st)).evaluate((x) => x.close());
  }
  // A new project follows you from the start.
  await a.win.evaluate(() => 0);
  await a.win.locator(".sb-header-action").first().click();
  await a.win.getByRole("menuitem", { name: /New project/ }).click();
  await a.win.locator(".new-project input").first().fill("Kitchen");
  check("a new project has the switch, on", (await a.win.getByRole("switch", { name: "Keep it on every PC" }).getAttribute("aria-checked").catch(() => null)) === "true");
  await shot(a.win, "new-project");
  await press(a.win, "Create");
  check("...and is saved from the start", !!(await until(async () => (await state(a.win, "Kitchen"))?.state === "saved", 45_000)), JSON.stringify(await state(a.win, "Kitchen")) + home.log());

  // ---------------------------------------------------------------- the new laptop
  const laptop = pc("new-laptop", "New laptop", { welcomed: false });
  // (Claude Code is there as far as Pigeon looks; the chats run on the stand-in.)
  if (process.platform === "win32") {
    fs.mkdirSync(path.join(laptop.home, ".local", "bin"), { recursive: true });
    fs.copyFileSync(path.join(sys, "where.exe"), path.join(laptop.home, ".local", "bin", "claude.exe"));
  }
  const b = await open(laptop);
  await b.win.getByText("I already use it on another PC").click();
  await b.win.getByRole("button", { name: "Use my-pigeon-chats" }).waitFor({ timeout: 30_000 });
  await b.win.locator(".terms input").check();
  await press(b.win, "Use my-pigeon-chats");
  need("the chats come", !!(await title(b.win, "Your chats are here", 45_000)), `${await text(b.win)}\n${laptop.log()}`);
  await press(b.win, "Next: your accounts");
  await title(b.win, "Your accounts");
  await b.win.getByText("Signed in as").first().waitFor();
  await b.win.getByRole("button", { name: /^(Next: your apps|Continue)$/ }).click();
  need("then your apps, which can wait", !!(await title(b.win, "Connect your apps", 30_000)), await text(b.win));
  await press(b.win, "Continue");
  need("Home PC is asked", !!(await title(b.win, "Now go to Home PC", 30_000)), await text(b.win));
  const card = a.win.locator(".pair-card.floating");
  need("Home PC gets the question", await card.waitFor({ timeout: 45_000 }).then(() => true, () => false), `${JSON.stringify(await a.win.evaluate(() => window.conversations.guide.pairing()))}\n${git("-C", mine, "ls-tree", "-r", "--name-only", "main")}\n${home.log()}`);
  await press(card, "Yes, it’s me");
  need("the words", !!(await title(b.win, "Do the words match?", 30_000)), await text(b.win));
  await card.getByText("Does New laptop show these words?").waitFor({ timeout: 30_000 });
  await press(b.win, "They match");
  await press(card, "They match");
  need("then your projects (S4b)", !!(await title(b.win, "Your projects come too", 60_000)), `${await text(b.win)}\n${laptop.log()}`);
  need("each in the same place", !!(await until(async () => /Garden plans/.test(await text(b.win)) && /Download \d/.test(await text(b.win)), 40_000)), `${await text(b.win)}\n${laptop.log()}`);
  const s4 = await text(b.win);
  check("...the one that isn't on GitHub is said", s4.includes("This folder isn’t on GitHub, so only its chats come."), s4);
  check("...and nothing downloads until you say so", !fs.existsSync(path.join(laptop.docs, "Garden plans")));
  await shot(b.win, "S4b-projects");
  await b.win.getByRole("button", { name: /^Download \d/ }).click();
  const there = path.join(laptop.docs, "Garden plans");
  need("then the rest of the setup (S4c)", !!(await title(b.win, "The rest of your setup", 30_000)), `${await text(b.win)}\n${laptop.log()}`);
  check("...with what Home PC has, sent when it let this one in", !!(await until(async () => /letters|skill/i.test(await text(b.win)), 60_000)), `${await text(b.win)}\n${home.log()}`);
  await b.win.waitForTimeout(500);
  await shot(b.win, "S4c-rest");
  need("the files come", !!(await until(() => fs.existsSync(path.join(there, "beds.md")), 60_000)), laptop.log());
  await until(async () => (await state(a.win, "Garden plans"))?.state === "saved", 40_000);
  check("the private file goes once the laptop has the keys", (await state(a.win, "Garden plans"))?.state === "saved", JSON.stringify(await state(a.win, "Garden plans")));
  await b.win.evaluate(() => window.conversations.follow.sync());
  need("...and comes", !!(await until(() => fs.readFileSync(path.join(there, ".env"), "utf8").includes("made-up-e2e-secret"), 40_000)), JSON.stringify(await state(b.win, "Garden plans")) + laptop.log());
  await b.win.getByRole("button", { name: /^(Continue|Bring them)$/ }).click();
  await until(async () => (await b.win.isClosed()) || /already here/.test(await text(b.win)), 30_000);
  if (!b.win.isClosed() && /already here/.test(await text(b.win))) await press(b.win, "Continue");
  check("the skill is here now", !!(await until(() => fs.existsSync(path.join(laptop.claude, "skills", "letters", "SKILL.md")), 20_000)));
  const main = await windowOf(b.app, "main");
  need("...and into the app", !!main, await text(b.win));
  await b.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));

  // F1: a chat whose files are only on Home PC. No grey folder, and you can go on right away.
  await main.waitForSelector(`[data-id="${inTax}"]`, { timeout: 40_000 });
  await main.locator(`[data-id="${inTax}"]`).click();
  const over = main.locator(".project-card");
  const says = (t, ms = 20_000) => until(async () => (await over.innerText({ timeout: 1000 })).includes(t), ms);
  check("a chat whose files are elsewhere says so over the message box (F1)", !!(await says("These files are still on Home PC")), await over.innerText().catch(() => "no card"));
  check("...the unticked project stayed on Home PC", !made().some((n) => /tax/i.test(n)) && (await state(a.win, "Tax return")).state === "off", made().join());
  check("...and its line in the sidebar says where, not grey", /Home PC/.test(await item(main, "Tax return").innerText()) && Number(await item(main, "Tax return").evaluate((e) => getComputedStyle(e).opacity)) === 1, await item(main, "Tax return").innerText());
  await shot(main, "F1-still-there");
  await main.locator(`[data-id="${inGarden}"]`).click();
  check("...one that's here says nothing of it", !!(await until(async () => !/still on Home PC/.test((await over.count()) ? await over.innerText() : ""), 10_000)), await over.innerText().catch(() => ""));
  await main.locator(`[data-id="${inTax}"]`).click();
  // Home PC goes off. (Its folders are on this same disk: out of sight, or the chat would find them.)
  await a.app.close();
  apps.delete(a.app);
  await until(() => (fs.renameSync(home.docs, `${home.docs} off`), true));
  const send = (t) => main.evaluate(([id, t]) => window.conversations.chat.send(id, t), [inTax, t]);
  const stand = () => fs.readdirSync(path.join(laptop.data, "follow", "waiting"), { recursive: true }).map(String);
  const sent = await send("write draft.txt from the laptop");
  check("you can chat before they're here", sent.ok !== false, JSON.stringify(sent) + laptop.log());
  const ask = main.getByRole("button", { name: /^(Allow|Allow once|Yes)$/ }).first();
  await ask.click({ timeout: 15_000 }).catch(() => {});
  check("...and what Claude makes meanwhile is kept apart", !!(await until(() => stand().some((f) => f.endsWith("draft.txt")), 15_000)) && !fs.existsSync(path.join(laptop.docs, "Tax return")), JSON.stringify([stand()]) + laptop.log());
  await until(async () => !(await main.evaluate((id) => window.conversations.chat.status(id), inTax))?.permission, 10_000);
  await send("write 2026.csv not yours");
  await ask.click({ timeout: 8_000 }).catch(() => {});
  check("...also one with the name of a real file", !!(await until(() => stand().some((f) => f.endsWith("2026.csv")), 15_000)), JSON.stringify(stand()));

  // F2: asked while Home PC is off, cancelled, asked again; the laptop is closed and opened meanwhile.
  await press(over, "Bring them here");
  check("asked while Home PC is off (F2)", !!(await says("The files come when Home PC is on", 30_000)), await over.innerText().catch(() => ""));
  await shot(main, "F2-when-on");
  await press(over, "Cancel");
  check("...cancelled, as it was", !!(await says("These files are still on Home PC", 30_000)), await over.innerText().catch(() => ""));
  await press(over, "Bring them here");
  need("...asked again", !!(await says("The files come when Home PC is on", 30_000)), await over.innerText().catch(() => ""));
  await b.app.close();
  apps.delete(b.app);
  // (With no list of open terminals, as here, a chat written to a moment ago counts as open in one.)
  for (const f of fs.readdirSync(path.join(laptop.claude, "projects"), { recursive: true }).filter((f) => f.endsWith(`${inTax}.jsonl`))) fs.utimesSync(path.join(laptop.claude, "projects", f), new Date(Date.now() - 600_000), new Date(Date.now() - 600_000));
  const b2 = await open(laptop);
  const main2 = (await windowOf(b2.app, "main")) ?? b2.win;
  await b2.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await main2.waitForSelector(`[data-id="${inTax}"]`, { timeout: 40_000 });
  await main2.locator(`[data-id="${inTax}"]`).click();
  const over2 = main2.locator(".project-card");
  const says2 = (t, ms = 20_000) => until(async () => (await over2.innerText({ timeout: 1000 })).includes(t), ms);
  check("...still asked after the laptop was closed", !!(await says2("The files come when Home PC is on", 30_000)), await over2.innerText().catch(() => ""));

  // Home PC comes on: nothing to press there, and the files come (F3).
  fs.renameSync(`${home.docs} off`, home.docs);
  const a2 = await open(home);
  await a2.win.waitForSelector(".row", { timeout: 40_000 });
  check("Home PC sends them by itself", !!(await until(async () => (await state(a2.win, "Tax return"))?.state === "saved", 60_000)), JSON.stringify(await state(a2.win, "Tax return")) + home.log());
  check("...and K1 isn't asked twice", (await a2.win.locator(".follow-sheet").count()) === 0);
  await main2.evaluate(() => window.conversations.follow.sync());
  const taxHere = path.join(laptop.docs, "Tax return");
  need("...and they come by themselves", !!(await until(() => fs.existsSync(path.join(taxHere, "2026.csv")), 100_000)), laptop.log());
  check("...and it says so (F3)", !!(await says2("The files are here", 30_000)) && /1 file from Home PC\. Claude can use it now/.test(await over2.innerText()), await over2.innerText().catch(() => ""));
  await shot(main2, "F3-here");
  const again = await main2.evaluate((id) => window.conversations.chat.send(id, "hello again"), inTax);
  check("the chat goes on in the real folder", again.ok !== false && !!(await until(() => fs.readFileSync(path.join(laptop.claude, "projects", taxHere.replace(/[^A-Za-z0-9]/g, "-"), `${inTax}.jsonl`), "utf8").includes("hello again"), 20_000)), JSON.stringify(again) + laptop.log());
  check("...with what was made meanwhile", !!(await until(() => fs.readFileSync(path.join(taxHere, "draft.txt"), "utf8") === "from the laptop", 15_000)), fs.readdirSync(taxHere).join());
  check("...and the real file is as it was, the other one beside it", fs.readFileSync(path.join(taxHere, "2026.csv"), "utf8") === "a,b\n1,2\n" && fs.readdirSync(taxHere).some((f) => /made while waiting/.test(f)), fs.readdirSync(taxHere).join());
  check("...and the card goes", !!(await until(async () => (await over2.count()) === 0, 15_000)), await over2.innerText().catch(() => ""));

  // The phone app isn't public: nothing offers it.
  check("nothing about a phone app shows yet", (await main2.getByText("Get the phone app").count()) === 0 && (await main2.evaluate(() => window.conversations.app.info())).phonePage === null);

  // Changed on one, there on the other.
  write(path.join(there, "beds.md"), "three beds\n");
  await main2.evaluate((id) => window.conversations.follow.sync(id), (await state(main2, "Garden plans")).id);
  await a2.win.evaluate((id) => window.conversations.follow.sync(id), (await state(a2.win, "Garden plans")).id);
  check("a change on the laptop is on Home PC", !!(await until(() => fs.readFileSync(path.join(garden, "beds.md"), "utf8") === "three beds\n", 40_000)), home.log());
  check("nothing of GitHub's sign-in is written down", !laptop.log().includes("made-up-token") && !home.log().includes("made-up-token"));
} catch (e) {
  check("no unexpected error", false, e.stack);
} finally {
  for (const app of apps) await app.close().catch(() => {});
  server.close();
  for (let i = 0; i < 5; i++)
    try {
      fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
      break;
    } catch {}
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
