// The guided setup (Figma "Setup" S1 to S9) with two real apps and two pretend PCs: "Home PC", which
// has the chats and a key, and "New laptop", new. A stand-in for GitHub, a local repository, and a
// pretend home folder each: nothing of yours is read or touched.
// Each part is on its own (they can run side by side): new (S1 to S5, S7, S9), invited (S6, S8), no (a No, a wrong clock).
//   node test/e2e/setup.e2e.mjs [new|invited|no] [--shots <folder>]
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { launchEnv } from "../../scripts/dev-sandbox.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const shots = process.argv.includes("--shots") ? path.resolve(process.argv[process.argv.indexOf("--shots") + 1]) : null;
const parts = ["new", "invited", "no"];
const only = parts.find((n) => process.argv[2] === n);
if (!only) {
  // Each route starts with its own GitHub data and PCs. A PC joined in one route would still be there in the next.
  let failed = false;
  for (const one of parts) {
    const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url), one, ...process.argv.slice(2)], { stdio: "inherit", windowsHide: true });
    if (run.error) throw run.error;
    if (run.status !== 0) failed = true;
  }
  process.exit(failed ? 1 : 0);
}
const part = (n) => only === n;
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} ${String(Math.round(process.uptime())).padStart(4)}s  ${name}${detail && !ok ? `  (${String(detail).slice(0, 900)})` : ""}`);
  if (!ok) failed++;
  return ok;
};
/** What the rest can't do without. */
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

// (An address can't have a space, which your user folder's name may: the repositories keep the short form of it.)
const S = fs.mkdtempSync(path.join(os.tmpdir(), "pigeon-setup-e2e-"));
const T = fs.realpathSync.native(S);
const tool = path.join(root, "..", "_sync", "sync.mjs");
const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: path.join(T, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1" };
fs.writeFileSync(path.join(T, "gitconfig"), "[user]\n\tname = Test\n\temail = test@example.invalid\n[init]\n\tdefaultBranch = main\n[safe]\n\tdirectory = *\n");
function workspaceRepo(name) {
  const bare = path.join(S, `${name}.git`);
  const seed = path.join(T, `seed-${name}`);
  sh("git", ["init", "-q", "--bare", "-b", "main", bare], { env: gitEnv });
  sh("git", ["clone", "-q", bare, seed], { env: gitEnv });
  fs.writeFileSync(path.join(seed, ".gitattributes"), "* -text\n");
  fs.cpSync(path.dirname(tool), path.join(seed, "_sync"), { recursive: true, filter: (p) => !p.includes("node_modules") });
  sh("git", ["add", "."], { cwd: seed, env: gitEnv });
  sh("git", ["commit", "-qm", "init"], { cwd: seed, env: gitEnv });
  sh("git", ["push", "-q", "origin", "main"], { cwd: seed, env: gitEnv });
  return bare;
}
const mine = workspaceRepo("my-pigeon-chats");
const studio = workspaceRepo("studio-chats");

// ------------------------------------------------------------------ GitHub, as far as the setup asks it

const repo = (id, owner, name, bare, size) => ({ id, name, full_name: `${owner}/${name}`, owner: { login: owner }, private: true, archived: false, clone_url: bare, size, description: "", permissions: { push: true, admin: owner === "alex-example" }, default_branch: "main" });
const REPOS = [repo(11, "alex-example", "my-pigeon-chats", mine, 10_276_045), repo(12, "maya", "studio-chats", studio, 122_880), repo(13, "alex-example", "pigeon-notes", null, 5)];
const hub = { offline: false, clock: 0, log: [], made: 0, repos: REPOS, invites: [] };
const server = http.createServer((q, r) => {
  let body = "";
  q.on("data", (d) => (body += d)).on("end", () => {
    const at = q.url.split("?")[0];
    hub.log.push(`${q.method} ${at}`);
    if (hub.offline) return q.socket.destroy();
    const say = (v, status = 200) => (r.writeHead(status, { "content-type": "application/json", date: new Date(Date.now() + hub.clock).toUTCString() }), r.end(status === 204 ? undefined : JSON.stringify(v)));
    if (at === "/") return say({});
    if (at === "/user") return say({ login: "alex-example", id: 1, name: "Alex" });
    if (at === "/users/maya") return say({ login: "maya", name: "Maya" });
    if (at === "/user/repos" && q.method === "POST") return hub.made++, say({}, 500);
    if (at === "/user/repos") return say(/[?&]page=(?!1\b)/.test(q.url) ? [] : hub.repos);
    if (at === "/user/repository_invitations") return say(hub.invites);
    if (q.method === "PATCH" && at === "/user/repository_invitations/7") return (hub.invites = []), hub.repos.push(REPOS[1]), say(null, 204);
    const byId = /^\/repositories\/(\d+)$/.exec(at);
    if (byId) return say(REPOS.find((x) => x.id === Number(byId[1])) ?? {}, REPOS.some((x) => x.id === Number(byId[1])) ? 200 : 404);
    const m = /^\/repos\/([^/]+\/[^/]+)\/(contents|git\/trees)\/(.*)$/.exec(at);
    const x = m && REPOS.find((y) => y.full_name === m[1]);
    if (!x) return say({}, 404);
    if (!x.clone_url) return say(m[2] === "contents" ? [{ name: "README.md" }] : { tree: [] });
    const git = (...a) => sh("git", ["-C", x.clone_url, ...a], { env: gitEnv });
    try {
      if (m[2] === "git/trees") return say({ tree: git("ls-tree", "-r", "--name-only", "main").split("\n").map((p) => ({ path: p })), truncated: false });
      if (!m[3]) return say(git("ls-tree", "--name-only", "main").split("\n").map((name) => ({ name })));
      return say({ content: Buffer.from(git("show", `main:${decodeURIComponent(m[3])}`)).toString("base64") });
    } catch {
      return say({}, 404);
    }
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));

// ------------------------------------------------------------------ the PCs

const sys = path.join(process.env.SystemRoot ?? "", "System32");
// (From Git Bash the first git.exe is one deeper than the folder that holds cmd/.)
let git = process.platform === "win32" ? path.dirname(sh("where.exe", ["git.exe"]).split(/\r?\n/)[0]) : null;
while (git && !fs.existsSync(path.join(git, "cmd", "git.exe"))) git = path.dirname(git);
if (git) git = path.join(git, "cmd");
function pc(folder, machine, settings) {
  const at = path.join(T, folder);
  const p = { machine, at, home: path.join(at, "home"), claude: path.join(at, "home", ".claude"), sync: path.join(at, "sync"), data: path.join(at, "data"), accounts: path.join(at, "accounts.json"), work: path.join(at, "web") };
  const local = path.join(p.home, "AppData", "Local");
  const roaming = path.join(p.home, "AppData", "Roaming");
  for (const d of [p.claude, p.data, p.work, local, roaming, ...["Downloads", "Documents", "Desktop", "Pictures", "Music", "Videos"].map((n) => path.join(p.home, n))]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(p.accounts, "{}");
  const clean = Object.fromEntries(Object.entries(launchEnv()).filter(([k]) => !/^(CLAUDE|PIGEON_|ANTHROPIC_|CODEX_|OneDrive|LOCALAPPDATA$|APPDATA$|USERPROFILE$|HOME$|PATH$)/i.test(k)));
  p.env = {
    ...clean, ...gitEnv, USERPROFILE: p.home, HOME: p.home, LOCALAPPDATA: local, APPDATA: roaming,
    ...(process.platform === "win32" ? { PATH: [git, path.dirname(process.execPath), sys, path.join(sys, "WindowsPowerShell", "v1.0")].join(";"), Path: undefined } : {}),
    CLAUDE_CONFIG_DIR: p.claude, CLAUDE_SYNC_HOME: p.sync, CLAUDE_SYNC_DISABLE: "1", CONVERSATIONS_DATA_DIR: p.data, CONVERSATIONS_ENGINE: tool, CODEX_HOME: path.join(at, ".codex"),
    CONVERSATIONS_LAUNCHER_DIR: path.join(at, "bin"), CONVERSATIONS_TEST_NO_RELAUNCH: "1", CONVERSATIONS_SDK_DIR: path.join(root, "test", "helpers", "fake-claude-sdk"), CONVERSATIONS_RELAY_URL: "http://127.0.0.1:9", CONVERSATIONS_TEST_HELLO: "verified",
    PIGEON_TEST_MACHINE: machine, PIGEON_TEST_GITHUB: `http://127.0.0.1:${server.address().port}`, PIGEON_TEST_MANAGER: '!f() { test "$1" = get && echo username=alex-example && echo password=made-up-token; }; f', PIGEON_TEST_ACCOUNTS: p.accounts,
  };
  for (const k of Object.keys(p.env)) if (p.env[k] === undefined) delete p.env[k];
  fs.writeFileSync(path.join(p.data, "settings.json"), JSON.stringify({ syncAutomatically: true, startAtLogin: false, checkWhileOpenSeconds: 5, windowMaterial: "solid", ...settings }));
  p.engine = (...args) => spawnSync(process.execPath, [tool, ...args], { encoding: "utf8", windowsHide: true, env: { ...p.env, CLAUDE_SYNC_DISABLE: "" } });
  p.log = () => (fs.existsSync(path.join(p.data, "app.log")) ? fs.readFileSync(path.join(p.data, "app.log"), "utf8").split("\n").slice(-30).join("\n") : "");
  return p;
}
const accepted = { welcomed: true, termsAcceptedAt: new Date().toISOString() };
const home = pc("home-pc", "Home PC", accepted);
home.engine("setup", "--remote", mine, "--machine", "Home PC");
function chat(p, title, prompt, reply) {
  const id = randomUUID();
  const dir = path.join(p.claude, "projects", path.resolve(p.work).replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(dir, { recursive: true });
  const at = (s) => new Date(Date.now() - 3600_000 + s * 1000).toISOString();
  const [u, a] = [randomUUID(), randomUUID()];
  const rows = [
    { type: "user", uuid: u, parentUuid: null, sessionId: id, cwd: p.work, timestamp: at(0), entrypoint: "cli", promptSource: "typed", message: { role: "user", content: prompt } },
    { type: "assistant", uuid: a, parentUuid: u, sessionId: id, cwd: p.work, timestamp: at(20), entrypoint: "cli", message: { role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: reply }] } },
    { type: "custom-title", customTitle: title, sessionId: id },
  ];
  const file = path.join(dir, `${id}.jsonl`);
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  fs.utimesSync(file, new Date(at(20)), new Date(at(20)));
  const r = p.engine("push", "--session", id, "--cwd", p.work, "--json");
  if (r.status !== 0) throw new Error(`push: ${r.stderr || r.stdout}`);
  return id;
}
const checkout = chat(home, "Checkout redesign", "The checkout takes four steps. Get it down to two, and keep the address check.", "It’s two steps now, and the address check still passes its tests.");
chat(home, "Price list layout", "The price list runs off the side on phones.", "The columns line up on phones.");

const apps = new Set();
async function open(p) {
  const app = await electron.launch({ args: [root], cwd: root, env: p.env, colorScheme: "light", timeout: 25_000 });
  apps.add(app);
  const win = await app.firstWindow();
  win.on("pageerror", (e) => check(`no error in ${p.machine}'s window`, false, e.message));
  return { app, win };
}
const close = async (app) => {
  apps.delete(app);
  await app.close().catch(() => {});
};
const shot = async (win, name) => {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  await win.waitForTimeout(500);
  for (const scheme of ["light", "dark"]) {
    await win.emulateMedia({ colorScheme: scheme });
    await win.screenshot({ path: path.join(shots, `${name}-${scheme}.png`) });
  }
  await win.emulateMedia({ colorScheme: "light" });
};
const title = (win, text, ms = 30_000) => until(async () => (await win.locator(".welcome-window h1").first().textContent({ timeout: 1000 })) === text, ms);
const text = (win) => win.locator(".fitted").innerText({ timeout: 2000 }).catch((e) => e.message);
const press = (at, name) => at.getByRole("button", { name, exact: true }).click({ timeout: 15_000 });
const windowOf = (app, kind) => until(async () => {
  for (const w of app.windows()) if ((await w.evaluate(() => document.body.dataset.window).catch(() => null)) === kind) return w;
  return null;
});

let a, b;
const card = () => a.win.locator(".pair-card.floating");
try {
  // Home PC, as it was before any of this: no setup asked of it, and a key saved.
  if (part("new") || part("no")) {
  a = await open(home);
  await a.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await a.win.waitForSelector(".row", { timeout: 40_000 });
  check("a PC set up before this has no card", (await a.win.locator(".setup-card").count()) === 0);
  {
    const opened = a.app.waitForEvent("window");
    await a.win.evaluate(() => window.conversations.app.showSettings("keys"));
    const st = await opened;
    await st.getByRole("button", { name: "Add key" }).click();
    const d = st.getByRole("dialog", { name: "Add a key" });
    await d.getByRole("textbox", { name: "Name" }).fill("STRIPE_TEST_KEY");
    await d.locator('input[type="password"]').fill("sk-test-e2e-0000000000004f2a");
    await d.getByRole("button", { name: "Save key" }).click();
    await d.waitFor({ state: "detached" });
    const files = () => sh("git", ["-C", mine, "ls-tree", "-r", "--name-only", "main"], { env: gitEnv });
    need("Home PC's key goes up, sealed", !!(await until(() => /_browser\/(keys|api|vault|passwords)/.test(files()) || files().split("\n").filter((f) => f.startsWith("_browser/")).length > 1, 20_000)), `${files().split("\n").filter((f) => !f.startsWith("_sync")).join(" ")}\n${home.log()}`);

    if (part("new")) {
    // S9, on a PC that's set up.
    fs.writeFileSync(home.accounts, JSON.stringify({ chatgpt: { installed: true, version: "0.92", signedIn: true, email: "alex@example.com" }, claude: { installed: true, version: "2.1.4", signedIn: null } }));
    await st.locator(".s-nav .sb-item", { hasText: "Connections" }).click();
    await st.getByText("alex@example.com").first().waitFor({ timeout: 15_000 });
    const rows = await st.locator(".s-group", { hasText: "AI models" }).locator(".s-label").allInnerTexts();
    check("Settings > Connections: the three side by side, in the app's order", rows.join() === "ChatGPT,Claude,Gemini", rows.join());
    const claude = await st.locator(".s-row.account", { hasText: "Claude" }).innerText();
    check("a check without an answer isn't “signed in”", claude.includes("couldn’t be checked") && !claude.includes("Signed in"), claude);
    fs.writeFileSync(home.accounts, JSON.stringify({ chatgpt: { installed: true, version: "0.92", signedIn: true, email: "alex@example.com" }, claude: { installed: true, version: "2.1.4", signedIn: false } }));
    await press(st, "Check again");
    await press(st, "Sign in to Claude");
    await st.getByText("Waiting for you to finish in the browser…").waitFor();
    check("the way back into the setup is there", (await st.getByText("Run setup again…").count()) === 1);
    await shot(st, "S9-settings");
    await press(st, "Cancel");
    }
    await (await a.app.browserWindow(st)).evaluate((w) => w.close());
  }
  }

  if (part("new")) {
  // The new PC: S1.
  const laptop = pc("new-laptop", "New laptop", { welcomed: false });
  fs.writeFileSync(laptop.accounts, JSON.stringify({ chatgpt: { installed: true, signedIn: true, email: "alex@example.com" }, claude: { installed: true, signedIn: false } }));
  b = await open(laptop);
  check("a new PC is asked what brings you here", !!(await title(b.win, "Welcome to Pigeon")) && (await text(b.win)).includes("What brings you here?"), await text(b.win));
  await shot(b.win, "S1-what-brings-you");

  // S3, without internet first.
  hub.offline = true;
  await b.win.getByText("I already use it on another PC").click();
  await b.win.getByText("The list didn’t load").waitFor({ timeout: 30_000 });
  check("no internet is said as that, not as no chats", (await text(b.win)).includes("GitHub couldn't be reached"), await text(b.win));
  hub.offline = false;
  await press(b.win, "Try again");
  await b.win.getByText("Shared by Maya").waitFor({ timeout: 25_000 });
  const s3 = await text(b.win);
  check("the workspaces are found by what's in them", s3.includes("my-pigeon-chats") && s3.includes("On Home PC") && s3.includes("studio-chats") && !s3.includes("pigeon-notes"), s3);
  check("...and it says who's signed in to GitHub", s3.includes("Signed in to GitHub as alex-example"), s3);
  check("nothing can be used before the terms are accepted", await b.win.getByRole("button", { name: "Use my-pigeon-chats" }).isDisabled());
  check("nothing was made", hub.made === 0 && !hub.log.some((l) => l.startsWith("POST")));
  await b.win.locator(".terms input").check();
  await shot(b.win, "S3-which-chats");

  // S4: take a picture while the chats are on their way.
  await press(b.win, "Use my-pigeon-chats");
  await until(async () => /Bringing your chats here|Your chats are here/.test(await text(b.win)), 20_000);
  await shot(b.win, "S4-on-their-way");
  need("the chats come", !!(await title(b.win, "Your chats are here", 45_000)), `${await text(b.win)}\n${laptop.log()}`);
  await shot(b.win, "S4-here");
  const cfg = JSON.parse(fs.readFileSync(path.join(laptop.sync, "config.json"), "utf8"));
  check("...and the sync is on, with the same repository", cfg.remote === mine, JSON.stringify(cfg));

  // S2.
  await press(b.win, "Next: your accounts");
  await title(b.win, "Your accounts");
  await b.win.getByText("Signed in as alex@example.com").waitFor();
  await press(b.win, "Sign in to Claude");
  await b.win.getByText("Browser didn’t open? Open the page").waitFor();
  await shot(b.win, "S2-accounts");
  fs.writeFileSync(laptop.accounts, JSON.stringify({ chatgpt: { installed: true, signedIn: true, email: "alex@example.com" }, claude: { installed: true, signedIn: true, email: "alex@example.org" } }));
  check("a sign-in shows as it lands, and who as", await b.win.getByText("Signed in as alex@example.org").waitFor({ timeout: 10_000 }).then(() => true, () => false), await text(b.win));

  // Your apps.
  await b.win.getByRole("button", { name: /^(Next: your apps|Continue)$/ }).click();
  need("then your apps", !!(await title(b.win, "Connect your apps")) || /apps/i.test(await b.win.locator(".welcome-window h1").first().innerText()), await text(b.win));
  await b.win.getByRole("button", { name: /^Connect / }).first().waitFor({ timeout: 10_000 }).catch(() => {});
  check("...some to connect", (await b.win.getByRole("button", { name: /^Connect / }).count()) > 2, await text(b.win));
  await shot(b.win, "D1-apps");

  // S5: Home PC gets the question within seconds.
  const t0 = Date.now();
  await press(b.win, "Continue");
  need("the new PC says where to go", !!(await title(b.win, "Now go to Home PC", 25_000)), `${await text(b.win)}\n${laptop.log()}`);
  await b.win.getByText("This gets your 1 API key").waitFor({ timeout: 10_000 }).catch(() => {});
  await shot(b.win, "S5-go-to-home-pc");
  const came = await card().waitFor({ timeout: 70_000 }).then(() => true, () => false);
  need(`Home PC gets the question (${Math.round((Date.now() - t0) / 1000)} s)`, came && (await card().innerText()).includes("New laptop wants your passwords and keys"), home.log());
  await shot(a.win, "S7-question");
  const t1 = Date.now();
  await press(card(), "Yes, it’s me");
  need("four words on the new PC", !!(await title(b.win, "Do the words match?", 25_000)), await text(b.win));
  await card().getByText("Does New laptop show these words?").waitFor({ timeout: 25_000 });
  const words = async (w) => (await w.locator(".four-words span").allInnerTexts()).join(" ");
  const [wa, wb] = [await words(card()), await words(b.win)];
  check(`...the same as on Home PC (${Math.round((Date.now() - t1) / 1000)} s)`, wa === wb && wa.split(" ").length === 4, `${wa} | ${wb}`);
  await shot(b.win, "S5b-words");
  await shot(a.win, "S7b-words");
  await press(b.win, "They match");
  const t2 = Date.now();
  await press(card(), "They match");
  need(`the setup goes on by itself (${Math.round((Date.now() - t2) / 1000)} s)`, !!(await title(b.win, "Your projects come too", 60_000)), `${await text(b.win)}\n${laptop.log()}`);
  check("a project with no files on GitHub is said as that", !!(await until(async () => (await text(b.win)).includes("Their chats are here. Their files are only on Home PC for now."), 20_000)), await text(b.win));
  await press(b.win, "Continue");
  await title(b.win, "The rest of your setup", 30_000);
  await b.win.getByRole("button", { name: /^(Continue|Bring them)$/ }).click({ timeout: 30_000 });
  const main = await until(async () => (await windowOf(b.app, "main")) ?? null, 45_000);
  need(`...and into the app (${Math.round((Date.now() - t2) / 1000)} s)`, !!main && !!(await until(() => b.app.windows().length === 1, 5000)), `${await text(b.win)}\n${laptop.log()}`);
  await main.waitForSelector(`[data-id="${checkout}"]`, { timeout: 40_000 }).catch(() => {});
  check("...with the chats there", (await main.locator(`[data-id="${checkout}"]`).count()) === 1);
  const st = await main.evaluate(() => window.conversations.guide.pairing());
  check("...and the keys", st.joined === true, JSON.stringify(st));
  check("Home PC's card is gone", await until(async () => (await card().count()) === 0, 20_000));
  // (No app was connected.)
  const left = await main.locator(".setup-card .step:not(.done)").allInnerTexts();
  check("the card in the sidebar has only the apps left", left.length === 1 && left[0].includes("Connect your apps"), left.join(" | "));
  await press(main, "Put this away");
  check("nothing of GitHub's sign-in is written down", !laptop.log().includes("made-up-token") && !home.log().includes("made-up-token"));
  await close(b.app);

  }

  if (part("invited")) {
  // Someone invited (S6), who skips the rest: S8.
  const invited = pc("leos-pc", "Leo's PC", { welcomed: false });
  hub.repos = [REPOS[0]];
  hub.invites = [{ id: 7, repository: { id: 12, name: "studio-chats", private: true, owner: { login: "maya" } }, inviter: { login: "Maya" }, permissions: "write", expired: false }];
  b = await open(invited);
  await b.win.getByText("Someone invited me").click();
  await title(b.win, "You’re invited", 25_000);
  need("an invitation shows whose it is, and not your own workspaces", (await text(b.win)).includes("From Maya") && !(await text(b.win)).includes("my-pigeon-chats"), await text(b.win));
  await b.win.locator(".terms input").check();
  await shot(b.win, "S6-invited");
  await press(b.win, "Join studio-chats");
  need("joining brings its chats", !!(await title(b.win, "Your chats are here", 45_000)), `${await text(b.win)}\n${invited.log()}`);
  await press(b.win, "Next: your accounts");
  await title(b.win, "Your accounts");
  await b.win.locator(".welcome-window .close").click();
  const leo = await windowOf(b.app, "main");
  await leo.locator(".setup-card").waitFor({ timeout: 20_000 }).catch(() => {});
  const c = await leo.locator(".setup-card").innerText().catch(() => "");
  check("closing it leaves the rest on a card, saying what doesn't work without it", c.includes("Finish setting up") && /1 of \d/.test(c) && c.includes("you can only read chats"), c);
  await b.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await shot(leo, "S8-card");
  await leo.locator(".setup-card button.step").first().click();
  const again = await windowOf(b.app, "welcome");
  check("...and opens that step", !!again && !!(await title(again, "Your accounts")));
  await press(again, "Continue");
  const accountStep = () => leo.evaluate(async () => (await window.conversations.guide.state()).steps.find((s) => s.id === "accounts")?.state);
  check("continuing without an account remembers the skip", await until(async () => (await accountStep()) === "skipped"));
  if (!again.isClosed()) await again.locator(".welcome-window .close").click().catch(() => {});
  await until(async () => b.app.windows().length === 1);
  await press(leo, "Put this away");
  check("the card can be put away", await until(async () => (await leo.locator(".setup-card").count()) === 0, 5000));
  await close(b.app);
  b = await open(invited);
  await b.win.waitForSelector(".sb-footer", { timeout: 40_000 });
  await b.win.waitForTimeout(1500);
  check("...and stays away after a restart", (await b.win.locator(".setup-card").count()) === 0);
  await close(b.app);

  }

  if (part("no")) {
  // "Not me", and a clock that's wrong.
  hub.repos = REPOS;
  const third = pc("third-pc", "Third PC", { welcomed: false });
  b = await open(third);
  await b.win.getByText("I already use it on another PC").click();
  await b.win.getByRole("button", { name: "Use my-pigeon-chats" }).waitFor({ timeout: 25_000 });
  await b.win.locator(".terms input").check();
  await press(b.win, "Use my-pigeon-chats");
  await title(b.win, "Your chats are here", 45_000);
  // Restarted here: it carries on, and isn't asked anything twice.
  await close(b.app);
  b = await open(third);
  const mainOf = await windowOf(b.app, "main");
  await mainOf.locator(".setup-card button.step", { hasText: "Get passwords and keys" }).waitFor({ timeout: 40_000 });
  check("after a restart the card has what's left", (await mainOf.locator(".setup-card .step.done").innerText()).includes("Bring your chats here"), await mainOf.locator(".setup-card").innerText());
  await mainOf.locator(".setup-card button.step", { hasText: "Get passwords and keys" }).click();
  const w3 = await windowOf(b.app, "welcome");
  need("the card opens that step", !!(await title(w3, "Now go to Home PC", 25_000)), `${await text(w3)}\n${JSON.stringify(await w3.evaluate(async () => [await window.conversations.guide.state(), await window.conversations.guide.pairing()]).catch((e) => e.message))}\n${third.log()}`);
  await card().waitFor({ timeout: 70_000 });
  await press(card(), "Not me");
  check("a No is said on the PC that asked", !!(await until(async () => /said no/.test(await text(w3)), 25_000)), await text(w3));
  await shot(w3, "S5-said-no");
  await w3.waitForTimeout(6000);
  check("...and Home PC isn't asked again by itself", (await card().count()) === 0);
  await press(w3, "Ask again");
  check("...only when you ask again", await card().waitFor({ timeout: 45_000 }).then(() => true, () => false));
  await title(w3, "Now go to Home PC");
  await press(w3, "Home PC isn’t on");
  await w3.getByText("There’s no recovery phrase").waitFor();
  await shot(w3, "S5-not-on");
  await press(w3, "Back");
  hub.clock = 14 * 60_000;
  check("a wrong clock is said in plain words", !!(await title(w3, "This PC’s clock is wrong", 80_000)) && (await text(w3)).includes("14 min"), await text(w3));
  await shot(w3, "S5-clock");
  hub.clock = 0;
  }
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
