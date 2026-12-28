// The new PC's setup and your projects' files against the REAL GitHub, with your own sign-in: real
// repositories, real pushes, real downloads. Two or three real apps, each a pretend PC with a pretend
// home folder. Only run on purpose:
//   PIGEON_REAL_GITHUB=1 node test/e2e/real-github.e2e.mjs <setup|big> [--shots <folder>]
// setup: a first PC makes its chats' repository, a second is let in, files go both ways, both change
// one, a third comes in with the recovery phrase. big: a file in pieces, a download cut off half way,
// a project with a repository of its own.
//
// What keeps the rest of your GitHub out of it: every request goes through a guard here, which passes
// it on to api.github.com only when it's about a repository this run made (named pigeon-test-…), and
// git is told that no other address on github.com exists. The sign-in is only read, never kept or shown.
// The repositories stay (removing them needs a right the sign-in doesn't have): they're listed at the end.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { launchEnv } from "../../scripts/dev-sandbox.mjs";

if (process.env.PIGEON_REAL_GITHUB !== "1") throw new Error("This makes real repositories on your GitHub account: set PIGEON_REAL_GITHUB=1 to run it.");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const part = process.argv[2];
if (part !== "setup" && part !== "big") throw new Error("Which part: setup or big?");
const shots = process.argv.includes("--shots") ? path.resolve(process.argv[process.argv.indexOf("--shots") + 1]) : null;
let failed = 0;
const secs = () => `${String(Math.round(process.uptime())).padStart(4)}s`;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} ${secs()}  ${name}${detail && !ok ? `  (${String(detail).slice(0, 3000)})` : ""}`);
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

const T = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "pigeon-real-e2e-")));
const tool = path.join(root, "..", "_sync", "sync.mjs");
const login = sh("git", ["config", "--global", "credential.https://github.com.username"]);
const TAG = `pigeon-test-${Date.now().toString(36)}-${part}-`;
const config = `[user]\n\tname = Test\n\temail = test@example.invalid\n[init]\n\tdefaultBranch = main\n[safe]\n\tdirectory = *
[credential]\n\thelper = manager\n[credential "https://github.com"]\n\tusername = ${login}
[url "https://github.com/${login}/pigeon-test-"]\n\tinsteadOf = https://github.com/${login}/pigeon-test-\n[url "https://blocked.invalid/"]\n\tinsteadOf = https://github.com/\n\tinsteadOf = https://${login}@github.com/\n`;
fs.writeFileSync(path.join(T, "gitconfig"), config);
const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: path.join(T, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" };
const git = (...a) => sh("git", a, { env: gitEnv });
const write = (f, s) => (fs.mkdirSync(path.dirname(f), { recursive: true }), fs.writeFileSync(f, s));
const read = (f) => fs.readFileSync(f, "utf8");

// ------------------------------------------------------------------ the guard in front of GitHub
// The app asks for "pigeon-chats"; the repository is really called pigeon-test-…-pigeon-chats. The
// app is shown the name it chose, so it finds its own again as it would without the guard.
/** By GitHub's number: the real name, and the one the app knows. */
const ours = new Map();
const hub = { log: [], refused: [], hold: null };
const show = (r) => (r && ours.has(r.id) ? { ...r, name: ours.get(r.id).as, full_name: `${login}/${ours.get(r.id).as}` } : r);
const guard = http.createServer((q, r) => {
  const got = [];
  q.on("data", (d) => got.push(d)).on("end", async () => {
    const u = new URL(q.url, "http://x");
    let p = u.pathname;
    let body = Buffer.concat(got);
    const say = (status, v) => (r.writeHead(status, { "content-type": "application/json", date: new Date().toUTCString() }), r.end(JSON.stringify(v)));
    const no = () => (hub.refused.push(`${q.method} ${p}`), say(404, { message: "Not Found" }));
    try {
      const making = q.method === "POST" && p === "/user/repos";
      const listing = q.method === "GET" && p === "/user/repos";
      let as = null;
      if (making) {
        const j = JSON.parse(body.toString());
        as = j.name;
        if (j.private !== true) return no();
        body = Buffer.from(JSON.stringify({ ...j, name: TAG + as }));
      } else if (p === "/user/repository_invitations") return say(200, []);
      else if (p.startsWith("/repositories/")) {
        if (!ours.has(Number(p.split("/")[2]))) return no();
      } else if (p.startsWith("/repos/")) {
        const [, , owner, name, ...rest] = p.split("/");
        const it = [...ours.values()].find((x) => owner === login && (x.as === decodeURIComponent(name) || x.name === decodeURIComponent(name)));
        if (!it) return no();
        p = `/repos/${login}/${it.name}${rest.length ? `/${rest.join("/")}` : ""}`;
      } else if (!listing && !((p === "/" && q.method === "HEAD") || (q.method === "GET" && (p === "/" || p === "/user")))) return no();
      const upload = q.method === "POST" && /\/releases\/\d+\/assets$/.test(p);
      hub.log.push(`${q.method} ${p}`);
      if (hub.hold && (await hub.hold(q.method, p, r))) return;
      const h = Object.fromEntries(["authorization", "accept", "content-type", "user-agent"].filter((k) => q.headers[k]).map((k) => [k, q.headers[k]]));
      const a = await fetch(`${upload ? "https://uploads.github.com" : "https://api.github.com"}${p}${u.search}`, { method: q.method, headers: h, ...(body.length ? { body } : {}) });
      let out = Buffer.from(await a.arrayBuffer());
      if (making && a.status === 201) {
        const j = JSON.parse(out.toString());
        ours.set(j.id, { id: j.id, name: j.name, as, url: j.clone_url });
        console.log(`made ${secs()}  ${j.full_name}`);
        out = Buffer.from(JSON.stringify(show(j)));
      } else if (a.status === 200 && listing) out = Buffer.from(JSON.stringify(JSON.parse(out.toString()).filter((x) => ours.has(x.id)).map(show)));
      else if (a.status === 200 && (/^\/repositories\/\d+$/.test(p) || /^\/repos\/[^/]+\/[^/]+$/.test(p))) out = Buffer.from(JSON.stringify(show(JSON.parse(out.toString()))));
      const keep = Object.fromEntries([...a.headers].filter(([k]) => /^(content-type|date|retry-after|x-ratelimit-.*)$/.test(k)));
      r.writeHead(a.status, keep), r.end(a.status === 204 ? undefined : out);
    } catch (e) {
      hub.log.push(`(cut: ${e.message})`);
      q.socket.destroy();
    }
  });
});
await new Promise((r) => guard.listen(0, "127.0.0.1", r));
/** For the one request the test itself makes; only ever handed on, never shown. */
async function signIn() {
  const out = sh("git", ["credential", "fill"], { env: gitEnv, input: "protocol=https\nhost=github.com\n\n" });
  return { authorization: `Bearer ${/^password=(.*)$/m.exec(out)[1]}` };
}
const repoOf = (as) => [...ours.values()].find((x) => x.as === as);
/** What is really on GitHub, looked at with git itself. */
let looks = 0;
function onGitHub(as) {
  const dir = path.join(T, `look-${++looks}.git`);
  git("clone", "-q", "--bare", repoOf(as).url, dir);
  const files = git("-C", dir, "ls-tree", "-r", "--name-only", "main").split("\n").filter(Boolean);
  return { files, has: (s) => spawnSync("git", ["-C", dir, "grep", "-qF", "-e", s, "main"], { env: gitEnv }).status === 0 };
}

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
  // (The app's own git sees this one too: it takes GIT_CONFIG_… out of what it starts.)
  write(path.join(p.home, ".gitconfig"), config);
  write(p.accounts, JSON.stringify({ chatgpt: { installed: true, signedIn: true, email: "alex@example.com" }, claude: { installed: true, signedIn: true, email: "alex@example.com" } }));
  const clean = Object.fromEntries(Object.entries(launchEnv()).filter(([k]) => !/^(CLAUDE|PIGEON_|ANTHROPIC_|CODEX_|OneDrive|LOCALAPPDATA$|APPDATA$|USERPROFILE$|HOME$|PATH$)/i.test(k)));
  p.env = {
    ...clean, ...gitEnv, USERPROFILE: p.home, HOME: p.home, LOCALAPPDATA: local, APPDATA: roaming,
    ...(process.platform === "win32" ? { PATH: [gitDir, path.dirname(process.execPath), sys, path.join(sys, "WindowsPowerShell", "v1.0")].join(";"), Path: undefined } : {}),
    CLAUDE_CONFIG_DIR: p.claude, CLAUDE_SYNC_HOME: p.sync, CLAUDE_SYNC_DISABLE: "1", CONVERSATIONS_DATA_DIR: p.data, CONVERSATIONS_ENGINE: tool, CODEX_HOME: path.join(at, ".codex"),
    CONVERSATIONS_LAUNCHER_DIR: path.join(at, "bin"), CONVERSATIONS_TEST_NO_RELAUNCH: "1", CONVERSATIONS_SDK_DIR: path.join(root, "test", "helpers", "fake-claude-sdk"), CONVERSATIONS_RELAY_URL: "http://127.0.0.1:9", CONVERSATIONS_TEST_HELLO: "verified",
    PIGEON_TEST_MACHINE: machine, PIGEON_TEST_GITHUB: `http://127.0.0.1:${guard.address().port}`, PIGEON_TEST_MANAGER: '!f() { test "$1" = get && git credential-manager get; }; f', PIGEON_TEST_ACCOUNTS: p.accounts,
  };
  for (const k of Object.keys(p.env)) if (p.env[k] === undefined) delete p.env[k];
  fs.writeFileSync(path.join(p.data, "settings.json"), JSON.stringify({ syncAutomatically: true, startAtLogin: false, checkWhileOpenSeconds: 5, ...settings }));
  p.engine = (...args) => spawnSync(process.execPath, [tool, ...args], { encoding: "utf8", windowsHide: true, env: { ...p.env, CLAUDE_SYNC_DISABLE: "" } });
  p.log = () => (fs.existsSync(path.join(p.data, "app.log")) ? fs.readFileSync(path.join(p.data, "app.log"), "utf8").split("\n").slice(-40).join("\n") : "");
  return p;
}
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

const main = (p) => windowOf(p.app, "main");
const wide = (app) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
const sync = (w, id) => w.evaluate((x) => window.conversations.follow.sync(x), id);
const settled = (w, label, ms = 90_000) => until(async () => (await state(w, label))?.state === "saved", ms);
const says = async (w, label) => JSON.stringify(await state(w, label).catch((e) => e.message));
/** Everything written in a project's folder, by file. */
const inside = (dir) => Object.fromEntries(fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((d) => d.isFile() && !/[\\/]\.git([\\/]|$)/.test(d.parentPath)).map((d) => [path.relative(dir, path.join(d.parentPath, d.name)).replaceAll("\\", "/"), path.join(d.parentPath, d.name)]));
const holds = (dir, s) => Object.entries(inside(dir)).filter(([, f]) => fs.statSync(f).size < 1e6 && read(f).includes(s)).map(([n]) => n);

/** The first PC: it has no chats on GitHub yet, and Pigeon makes the repository. */
async function first(p) {
  Object.assign(p, await open(p));
  await p.win.getByText("I already use it on another PC").click();
  need("an account without chats says so", !!(await title(p.win, "No chats on this account", 60_000)), `${await text(p.win)}\n${hub.refused.join("\n")}`);
  await p.win.locator(".terms input").check();
  if (!(await p.win.getByRole("button", { name: "Make it" }).count())) await p.win.getByText("Start a new, empty one").click();
  await shot(p.win, "real-1-make");
  await press(p.win, "Make it");
  need("Pigeon makes the repository and connects it", !!(await title(p.win, "Your chats are here", 90_000)), `${await text(p.win)}\n${p.log()}`);
  await press(p.win, "Next: your accounts");
  await title(p.win, "Your accounts");
  await p.win.getByText("Signed in as").first().waitFor();
  await press(p.win, "Continue");
  const inApp = async () => {
    for (const w of p.app.windows()) if ((await w.evaluate(() => document.body.dataset.window).catch(() => null)) === "main") return p.app.windows().length === 1;
  };
  for (let i = 0; i < 6 && !(await until(inApp, 2500)); i++) {
    console.log(`note ${secs()}  first PC: ${(await text(p.win)).split("\n")[0]}`);
    await p.win.getByRole("button", { name: /^(Continue|Not now|Done|Start|Open Pigeon|Skip for now)$/ }).first().click({ timeout: 5000 }).catch(() => {});
  }
  need("...and the first PC is in the app", await inApp(), p.log());
  // (Until it's restarted it goes by this computer's own name, which a real PC would have had all along.)
  apps.delete(p.app);
  await p.app.close();
  Object.assign(p, await open(p));
  p.win = await main(p);
  await wide(p.app);
}
/** A new PC, up to the chats being there. */
async function arrives(p) {
  Object.assign(p, await open(p));
  await p.win.getByText("I already use it on another PC").click();
  need(`${p.machine} finds the chats by itself`, await p.win.getByRole("button", { name: "Use pigeon-chats" }).waitFor({ timeout: 60_000 }).then(() => true, () => false), `${await text(p.win)}\n${hub.refused.join("\n")}`);
  await p.win.locator(".terms input").check();
  await shot(p.win, "real-2-which");
  await press(p.win, "Use pigeon-chats");
  need("...and they come", !!(await title(p.win, "Your chats are here", 90_000)), `${await text(p.win)}\n${p.log()}`);
  await press(p.win, "Next: your accounts");
  await title(p.win, "Your accounts");
  await p.win.getByText("Signed in as").first().waitFor();
  await press(p.win, "Continue");
  need(`...then it says to go to ${home.machine}`, !!(await title(p.win, `Now go to ${home.machine}`, 60_000)), `${await text(p.win)}\n${p.log()}`);
}
async function letIn(p) {
  const t = Date.now();
  const card = home.win.locator(".pair-card.floating");
  need(`${home.machine} gets the question`, await card.waitFor({ timeout: 120_000 }).then(() => true, () => false), home.log());
  console.log(`note ${secs()}  that took ${Math.round((Date.now() - t) / 1000)} s`);
  await press(card, "Yes, it’s me");
  need("both show words", !!(await title(p.win, "Do the words match?", 90_000)), await text(p.win));
  await card.getByText(/show these words\?/).waitFor({ timeout: 60_000 });
  const words = async (w) => (await w.locator(".four-words span").allInnerTexts()).join(" ");
  check("...the same ones", (await words(card)) === (await words(p.win)) && (await words(card)).split(" ").length === 4);
  await press(p.win, "They match");
  await press(card, "They match");
  need("then the projects", !!(await title(p.win, "Your projects come too", 120_000)), `${await text(p.win)}\n${p.log()}`);
}
const projectId = async (w, label) => (await state(w, label)).id;
async function addProject(p, label) {
  need(`${label} is known`, !!(await until(() => state(p.win, label), 40_000)), JSON.stringify(await view(p.win)));
  const r = await p.win.evaluate((id) => window.conversations.follow.add([{ id, choices: {} }]), await projectId(p.win, label));
  check(`${label} is added`, r.ok, JSON.stringify(r));
}

/** The recovery phrase, made in Settings on the first PC. */
async function newPhrase() {
  const opened = home.app.waitForEvent("window");
  await home.win.evaluate(() => window.conversations.app.showSettings("devices"));
  const st = await opened;
  await st.getByRole("button", { name: /^Recovery phrase/ }).click({ timeout: 60_000 });
  await st.getByRole("button", { name: "Make a new one" }).click({ timeout: 1500 }).catch(() => {});
  await st.locator("ol.s-words li").first().waitFor();
  const phrase = (await st.locator("ol.s-words li").allInnerTexts()).map((x) => x.replace(/[^a-z]/gi, "")).join(" ");
  check("a recovery phrase of 12 words", phrase.split(" ").length === 12);
  await st.getByRole("button", { name: "I’ve written them down" }).click();
  await until(async () => ((await st.locator(".s-row", { hasText: "Recovery phrase" }).textContent()) ?? "").includes("Set"), 60_000);
  await (await home.app.browserWindow(st)).evaluate((x) => x.close());
  return phrase;
}

const home = pc("home-pc", "Home PC", { welcomed: false });
const laptop = pc("new-laptop", "New laptop", { welcomed: false });
const garden = path.join(home.docs, "Garden plans");
const SECRET = `made-up-${randomBytes(12).toString("hex")}`;
try {
  if (part === "setup") {
    const lines = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`);
    write(path.join(garden, "beds.md"), "two beds\n");
    write(path.join(garden, "long.txt"), `${lines.join("\n")}\n`);
    write(path.join(garden, "Ünïcode – náme.txt"), "peas, beans\n");
    write(path.join(garden, "photo.bin"), randomBytes(300_000));
    write(path.join(garden, ".env"), `WATER_KEY=${SECRET}\n`);
    write(path.join(garden, "node_modules", "x", "index.js"), "1\n");
    write(path.join(home.claude, "skills", "letters", "SKILL.md"), "---\nname: letters\ndescription: Writes letters\n---\nWrite short letters.\n");
    write(path.join(home.claude, ".claude.json"), JSON.stringify({ mcpServers: { notes: { type: "http", url: "https://notes.example.invalid/mcp" } } }));
    await first(home);
    const inGarden = chat(home, garden, "Raised beds", "How deep should a raised bed be?", "About 30 cm for most vegetables.");
    await home.win.waitForSelector(`[data-id="${inGarden}"]`, { timeout: 60_000 });
    check("a chat goes up to it", onGitHub("pigeon-chats").files.some((f) => f.includes(inGarden)));
    await addProject(home, "Garden plans");
    need("its files are saved, and the private one waits for a second way in", !!(await until(async () => /recovery phrase/.test((await state(home.win, "Garden plans"))?.why ?? ""), 120_000)), `${await says(home.win, "Garden plans")}\n${home.log()}`);
    const kept = [...ours.values()].find((x) => !/^pigeon-(chats|private)/.test(x.as));
    need("the project has a repository", !!kept, JSON.stringify([...ours.values()]));
    let up = onGitHub(kept.as);
    check("...with its ordinary files, and nothing else", ["beds.md", "long.txt", "photo.bin"].every((f) => up.files.includes(f)) && !up.files.some((f) => /node_modules|\.env/.test(f)) && !up.has(SECRET), up.files.join());

    // The recovery phrase, before there's a second PC.
    const phrase = await newPhrase();
    await sync(home.win, await projectId(home.win, "Garden plans"));
    check("then the private file goes up as well", !!(await settled(home.win, "Garden plans")), `${await says(home.win, "Garden plans")}\n${home.log()}`);
    check("...where nobody can read it, its name neither", !["pigeon-chats", "pigeon-private", kept.as].some((n) => onGitHub(n).has(SECRET) || onGitHub(n).has("WATER_KEY")) && !onGitHub("pigeon-private").files.some((f) => /env|garden/i.test(f)));

    // The second PC.
    await arrives(laptop);
    await letIn(laptop);
    need("the project can come", !!(await until(async () => /Garden plans/.test(await text(laptop.win)) && /Download/.test(await text(laptop.win)), 60_000)), `${await text(laptop.win)}\n${laptop.log()}`);
    await shot(laptop.win, "real-3-projects");
    await laptop.win.getByRole("button", { name: /^Download/ }).first().click();
    need("then the rest of the setup", !!(await title(laptop.win, "The rest of your setup", 60_000)), await text(laptop.win));
    check("...with the skill and the MCP server", !!(await until(async () => /letters|skill/i.test(await text(laptop.win)) && /notes|MCP/i.test(await text(laptop.win)), 90_000)), `${await text(laptop.win)}\n${home.log()}`);
    await shot(laptop.win, "real-4-rest");
    const there = path.join(laptop.docs, "Garden plans");
    need("the private file comes, open again", !!(await until(() => read(path.join(there, ".env")).includes(SECRET), 120_000)), laptop.log());
    check("every file is the same, byte for byte", !!(await until(() => ["beds.md", "long.txt", "Ünïcode – náme.txt", "photo.bin", ".env"].every((f) => fs.readFileSync(path.join(there, f)).equals(fs.readFileSync(path.join(garden, f)))), 60_000)), Object.keys(inside(there)).join());
    await laptop.win.getByRole("button", { name: /^(Continue|Bring them)$/ }).click();
    await until(async () => laptop.win.isClosed() || /already here/.test(await text(laptop.win)), 40_000);
    if (!laptop.win.isClosed() && /already here/.test(await text(laptop.win))) await press(laptop.win, "Continue");
    check("the skill is there", !!(await until(() => fs.existsSync(path.join(laptop.claude, "skills", "letters", "SKILL.md")), 40_000)));
    check("...and the MCP server", !!(await until(() => JSON.parse(read(path.join(laptop.claude, ".claude.json"))).mcpServers?.notes, 40_000)));
    need("...and it's in the app", !!(laptop.win = await main(laptop)));
    await wide(laptop.app);

    // Both ways.
    const id = await projectId(home.win, "Garden plans");
    write(path.join(there, "beds.md"), "three beds\n");
    write(path.join(there, "new folder", "from laptop.txt"), "new\n");
    await sync(laptop.win, id), await sync(home.win, id);
    check("a change and a new file on the laptop reach Home PC", !!(await until(() => read(path.join(garden, "beds.md")) === "three beds\n" && fs.existsSync(path.join(garden, "new folder", "from laptop.txt")), 60_000)), home.log());
    fs.rmSync(path.join(garden, "photo.bin"));
    await sync(home.win, id), await sync(laptop.win, id);
    check("a file removed on Home PC goes on the laptop", !!(await until(() => !fs.existsSync(path.join(there, "photo.bin")), 60_000)), laptop.log());

    // The same files changed on both before either has the other's.
    await settled(home.win, "Garden plans"), await settled(laptop.win, "Garden plans");
    write(path.join(garden, "beds.md"), "HOME says four beds\n");
    write(path.join(there, "beds.md"), "LAPTOP says five beds\n");
    write(path.join(garden, "long.txt"), `${lines.with(1, "HOME line").join("\n")}\n`);
    write(path.join(there, "long.txt"), `${lines.with(27, "LAPTOP line").join("\n")}\n`);
    write(path.join(garden, ".env"), `WATER_KEY=${SECRET}-home\n`);
    write(path.join(there, ".env"), `WATER_KEY=${SECRET}-laptop\n`);
    await Promise.all([sync(home.win, id), sync(laptop.win, id)]);
    const bothIn = (dir) => ["HOME says four beds", "LAPTOP says five beds", "HOME line", "LAPTOP line"].every((s) => holds(dir, s).length);
    for (let i = 0; i < 8 && !(bothIn(garden) && bothIn(there)); i++) await sync(home.win, id), await sync(laptop.win, id), await home.win.waitForTimeout(3000);
    check("changed on both: neither's words are lost, on either PC", bothIn(garden) && bothIn(there), `${JSON.stringify([Object.keys(inside(garden)), Object.keys(inside(there))])}\n${home.log()}\n${laptop.log()}`);
    console.log(`note ${secs()}  Home PC now has ${Object.keys(inside(garden)).filter((f) => !/node_modules/.test(f)).join(", ")}`);
    check("...a text changed in two places is one file with both", holds(garden, "HOME line").some((f) => holds(garden, "LAPTOP line").includes(f)), JSON.stringify([holds(garden, "HOME line"), holds(garden, "LAPTOP line")]));
    const asking = await until(async () => {
      for (const p of [home, laptop]) if ((await state(p.win, "Garden plans")).asks.some((x) => x.path === ".env")) return p;
    }, 60_000);
    check("...and a private file asks which one", !!asking, `${await says(home.win, "Garden plans")}\n${await says(laptop.win, "Garden plans")}`);
    if (asking) {
      const [mineDir, otherDir, other] = asking === home ? [garden, there, laptop] : [there, garden, home];
      const chosen = read(path.join(mineDir, ".env"));
      const r = await asking.win.evaluate((x) => window.conversations.follow.answer(x, ".env", "mine"), id);
      check("...choosing this one is taken", r.ok, JSON.stringify(r));
      await sync(asking.win, id), await sync(other.win, id);
      check("...and then both have it", !!(await until(() => read(path.join(otherDir, ".env")) === chosen, 60_000)), `${await says(other.win, "Garden plans")}`);
    }

    // Home PC and the laptop are gone: a third comes in with the phrase.
    await settled(home.win, "Garden plans");
    const last = read(path.join(garden, ".env"));
    await home.app.close(), await laptop.app.close();
    const third = pc("third-pc", "Third PC", { welcomed: false });
    Object.assign(third, await open(third));
    await third.win.getByText("I already use it on another PC").click();
    await third.win.getByRole("button", { name: "Use pigeon-chats" }).waitFor({ timeout: 60_000 });
    await third.win.locator(".terms input").check();
    await press(third.win, "Use pigeon-chats");
    await title(third.win, "Your chats are here", 90_000);
    await press(third.win, "Next: your accounts");
    await title(third.win, "Your accounts");
    await press(third.win, "Continue");
    await until(async () => /Now go to/.test(await text(third.win)), 60_000);
    await third.win.getByRole("button", { name: /isn’t on$/ }).click();
    await third.win.getByLabel("Your 12 words").fill(phrase);
    await shot(third.win, "real-5-phrase");
    await press(third.win, "Unlock");
    need("the recovery phrase lets a third PC in, with the others off", !!(await title(third.win, "Your projects come too", 90_000)), `${await text(third.win)}\n${third.log()}`);
    await until(async () => /Download/.test(await text(third.win)), 60_000);
    await third.win.getByRole("button", { name: /^Download/ }).first().click();
    check("...and the project comes, with its private file", !!(await until(() => read(path.join(third.docs, "Garden plans", ".env")) === last && fs.existsSync(path.join(third.docs, "Garden plans", "beds.md")), 120_000)), third.log());
    await third.app.close();
    check("the phrase is written down nowhere", ![home, laptop, third].some((p) => holds(p.data, phrase).length) && !["pigeon-chats", "pigeon-private"].some((n) => onGitHub(n).has(phrase)));
  } else {
    // A project with a 70 MB file, and one with a repository of its own.
    const films = path.join(home.docs, "Holiday films");
    write(path.join(films, "notes.md"), "day one\n");
    write(path.join(films, "beach.mp4"), randomBytes(70 * 1024 * 1024));
    // (One that has just been written to is left alone for two minutes.)
    fs.utimesSync(path.join(films, "beach.mp4"), new Date(Date.now() - 3600_000), new Date(Date.now() - 3600_000));
    const sha = (f) => createHash("sha256").update(fs.readFileSync(f)).digest("hex");
    await first(home);
    chat(home, films, "Cut the film", "Which parts should go?", "The first minute.");
    const made = await fetch(`http://127.0.0.1:${guard.address().port}/user/repos`, { method: "POST", headers: { "content-type": "application/json", ...(await signIn()) }, body: JSON.stringify({ name: "web", private: true, description: "A test of Pigeon" }) });
    need("a repository of the project's own", made.status === 201, String(made.status));
    const web = path.join(home.docs, "web");
    git("clone", "-q", repoOf("web").url, web);
    write(path.join(web, "index.html"), "<h1>hello</h1>\n"), write(path.join(web, ".gitignore"), ".env\n"), write(path.join(web, ".env"), `API=${SECRET}\n`);
    git("-C", web, "add", "."), git("-C", web, "commit", "-qm", "first"), git("-C", web, "push", "-q", "origin", "HEAD:main");
    chat(home, web, "Make the page", "Can you make a page?", "Done.");
    await addProject(home, "Holiday films");
    check("a very big file waits for a second way in, like a private one", !!(await until(async () => /recovery phrase/.test((await state(home.win, "Holiday films"))?.why ?? ""), 60_000)), await says(home.win, "Holiday films"));
    await newPhrase();
    await sync(home.win, await projectId(home.win, "Holiday films"));
    const t = Date.now();
    need("a 70 MB file goes up in pieces", !!(await until(async () => hub.log.filter((l) => /^POST .*\/assets$/.test(l)).length >= 3 && (await state(home.win, "Holiday films")).state === "saved" && !(await state(home.win, "Holiday films")).held.length, 9 * 60_000)), `${await says(home.win, "Holiday films")}\n${home.log()}`);
    const sent = hub.log.filter((l) => /^POST .*\/assets$/.test(l)).length;
    console.log(`note ${secs()}  ${sent} pieces in ${Math.round((Date.now() - t) / 1000)} s`);
    check("...three of them", sent === 3, String(sent));

    await arrives(laptop);
    await letIn(laptop);
    await until(async () => /Holiday films/.test(await text(laptop.win)) && /web/.test(await text(laptop.win)) && /Download/.test(await text(laptop.win)), 60_000);
    // Cut off: the first piece comes, the next one never does, and Pigeon is closed meanwhile.
    const pieces = [];
    let stuck;
    const waiting = new Promise((r) => (stuck = r));
    hub.hold = async (m, p) => {
      const piece = m === "GET" && /\/releases\/assets\/(\d+)$/.exec(p)?.[1];
      if (!piece) return false;
      if (pieces.length) return stuck(), new Promise(() => {});
      return pieces.push(piece), false;
    };
    await laptop.win.getByRole("button", { name: /^Download/ }).first().click();
    need("the download is cut half way", await Promise.race([waiting.then(() => true), new Promise((r) => setTimeout(() => r(false), 120_000))]), laptop.log());
    await laptop.win.waitForTimeout(1500);
    const there = path.join(laptop.docs, "Holiday films");
    check("...half a film never looks like a whole one", !fs.existsSync(path.join(there, "beach.mp4")));
    apps.delete(laptop.app);
    // (All of it at once, as when the power goes.)
    spawnSync("taskkill", ["/pid", String(laptop.app.process().pid), "/t", "/f"], { windowsHide: true });
    await new Promise((r) => setTimeout(r, 5000));
    hub.hold = async (m, p) => (m === "GET" && /\/releases\/assets\/\d+$/.test(p) && pieces.push(p.split("/").at(-1)), false);
    Object.assign(laptop, await open(laptop));
    laptop.win = await main(laptop);
    need("opened again, it goes on by itself", !!(await until(() => fs.existsSync(path.join(there, "beach.mp4")), 4 * 60_000)), `${laptop.win && (await says(laptop.win, "Holiday films"))}\n${laptop.log()}`);
    check("...the film is the same, byte for byte", sha(path.join(there, "beach.mp4")) === sha(path.join(films, "beach.mp4")));
    check("...and the piece it had wasn't fetched again", pieces.length === 3 && new Set(pieces).size === 3, pieces.join());
    const web2 = path.join(laptop.docs, "web");
    check("the project with its own repository comes from there", !!(await until(() => read(path.join(web2, "index.html")).includes("hello") && fs.existsSync(path.join(web2, ".git")), 90_000)), laptop.log());
    check("...with its key file, which git leaves out", !!(await until(() => read(path.join(web2, ".env")).includes(SECRET), 4 * 60_000)), `${await says(laptop.win, "web")}\n${laptop.log()}\n${home.log()}`);
    check("...and that key is nowhere to be read", ![...ours.values()].some((x) => onGitHub(x.as).has(SECRET)));
  }
  const wrote = [home, laptop].map((p) => p.log()).join("");
  check("no sign-in is in a log", !/\bgh[pousr]_\w{10}|github_pat_\w|basic [A-Za-z0-9+/]{30}/i.test(wrote));
} catch (e) {
  check("no unexpected error", false, e.stack);
} finally {
  for (const app of apps) await app.close().catch(() => {});
  guard.close(), guard.closeAllConnections();
  if (hub.refused.length) console.log(`\nAsked for something that isn't this test's, and refused:\n${[...new Set(hub.refused)].join("\n")}`);
  console.log(`\nMade on GitHub (private, still there):\n${[...ours.values()].map((x) => `${x.id} ${x.name}`).join("\n")}`);
  if (!process.env.PIGEON_REAL_KEEP)
    for (let i = 0; i < 5; i++)
      try {
        fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
        break;
      } catch {}
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
