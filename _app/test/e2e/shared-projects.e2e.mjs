// The same projects on every PC (Figma P1), sorting the chats that aren't in one (P3) and groups
// (P4), with the app on two PCs of one person and a stand-in for GitHub between them.
//   node test/e2e/shared-projects.e2e.mjs [shots dir]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { launchEnv, sandboxEnv } from "../../scripts/dev-sandbox.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const shots = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (shots) fs.mkdirSync(shots, { recursive: true });
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `  (${String(detail).slice(0, 500)})`}`);
  if (!ok) failed++;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 20_000, step = 200) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(step)) {
    const v = await Promise.resolve(fn()).catch(() => null);
    if (v) return v;
  }
  return null;
}
const sh = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", windowsHide: true, ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")}: ${r.stderr || r.stdout}`);
};

// (Not under the temporary folder: folders there never get a row of their own.)
const base = path.dirname(sandboxEnv.CONVERSATIONS_DATA_DIR);
fs.mkdirSync(base, { recursive: true });
const T = fs.mkdtempSync(path.join(base, "e2e-shared-projects-"));
const tool = path.join(root, "..", "_sync", "sync.mjs");
const remote = path.join(T, "github.git");
sh("git", ["init", "-q", "--bare", "-b", "main", remote]);
const seed = path.join(T, "seed");
sh("git", ["clone", "-q", remote, seed]);
fs.writeFileSync(path.join(seed, ".gitattributes"), "* -text\n");
fs.cpSync(path.join(root, "..", "_sync"), path.join(seed, "_sync"), { recursive: true, filter: (p) => !p.includes("node_modules") });
sh("git", ["add", "."], { cwd: seed });
sh("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init"], { cwd: seed });
sh("git", ["push", "-q", "origin", "main"], { cwd: seed });

const id = (name) => (name === "Garden plans" ? "folder:garden-plans" : `github.com/alex-example/${name}`);
function pc(folder, machine, projects, settings) {
  const at = path.join(T, folder);
  const p = { machine, at, claude: path.join(at, ".claude"), sync: path.join(at, "sync"), data: path.join(at, "data"), docs: path.join(at, "Documents"), work: {} };
  for (const d of [p.claude, p.data, p.docs]) fs.mkdirSync(d, { recursive: true });
  for (const name of projects) {
    const dir = (p.work[name] = path.join(p.docs, name));
    fs.mkdirSync(dir);
    if (name === "Garden plans") continue;
    sh("git", ["init", "-q"], { cwd: dir });
    sh("git", ["remote", "add", "origin", `https://github.com/alex-example/${name}.git`], { cwd: dir });
  }
  p.env = launchEnv({ CLAUDE_CONFIG_DIR: p.claude, CLAUDE_SYNC_HOME: p.sync, CONVERSATIONS_DATA_DIR: p.data, CONVERSATIONS_ENGINE: tool, CODEX_HOME: path.join(at, ".codex"), CONVERSATIONS_LAUNCHER_DIR: path.join(at, "bin"), CONVERSATIONS_TEST_NO_RELAUNCH: "1", CONVERSATIONS_RELAY_URL: "http://127.0.0.1:9", CONVERSATIONS_SDK_DIR: path.join(root, "test", "helpers", "fake-claude-sdk") });
  p.engine = (...args) => {
    const r = spawnSync(process.execPath, [tool, ...args], { encoding: "utf8", windowsHide: true, env: { ...p.env, CLAUDE_SYNC_DISABLE: "" } });
    if (r.status !== 0) throw new Error(`${args[0]}: ${r.stderr || r.stdout}`);
  };
  p.engine("setup", "--remote", remote, "--machine", machine);
  fs.writeFileSync(path.join(p.data, "settings.json"), JSON.stringify({ welcomed: true, termsAcceptedAt: new Date().toISOString(), syncAutomatically: true, startAtLogin: false, checkWhileOpenSeconds: 5, windowMaterial: "solid", folders: Object.fromEntries(Object.entries(p.work).map(([n, d]) => [id(n), d])), ...settings }));
  return p;
}
// Home PC has a list of its own from before projects were shared.
const A = pc("home-pc", "Home PC", ["web", "brand", "api", "Garden plans"], { projects: [id("web"), id("brand"), id("api"), id("Garden plans")], projectNames: { [id("api")]: "api server" } });
const B = pc("laptop", "New laptop", ["brand", "Garden plans"], {});

let minutes = 5;
function chat(p, cwd, title, prompt, files = []) {
  const cid = randomUUID();
  const dir = path.join(p.claude, "projects", path.resolve(cwd).replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(dir, { recursive: true });
  const start = Date.now() - (minutes += 7) * 60_000;
  let last = null;
  const rows = [];
  const row = (type, message, more = {}) => {
    const uuid = randomUUID();
    rows.push({ type, uuid, parentUuid: last, sessionId: cid, cwd, timestamp: new Date(start + rows.length * 1000).toISOString(), entrypoint: "cli", message, ...more });
    last = uuid;
  };
  row("user", { role: "user", content: prompt }, { promptSource: "typed" });
  files.forEach((f, i) => {
    row("assistant", { role: "assistant", model: "claude-opus-5-5", content: [{ type: "tool_use", id: `t${i}`, name: "Edit", input: { file_path: f, old_string: "a", new_string: "b" } }] });
    row("user", { role: "user", content: [{ type: "tool_result", tool_use_id: `t${i}`, content: "ok" }] });
  });
  row("assistant", { role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: "Done." }] });
  rows.push({ type: "custom-title", customTitle: title, sessionId: cid });
  const file = path.join(dir, `${cid}.jsonl`);
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  fs.utimesSync(file, new Date(start), new Date(start));
  p.engine("push", "--session", cid, "--cwd", cwd, "--json");
  return cid;
}
const home = os.homedir(); // (Only said in the chats: nothing there is read.)
const W = A.work;
for (const [t, q] of [["Checkout redesign", "Get the checkout down to two steps"], ["Price list layout", "The price list runs off the side on phones"], ["Release notes", "Draft the release notes"]]) chat(A, W.web, t, q);
for (const [t, q] of [["Newsletter copy", "Two subject lines for the newsletter"], ["Logo sizes", "Which logo sizes do we need?"]]) chat(A, W.brand, t, q);
chat(A, W.api, "Failing login tests", "The login tests fail since Monday");
for (const [t, q] of [["Raised beds for tomatoes", "Which soil and compost do tomatoes need in raised beds?"], ["Compost and soil mix", "Compost, soil and mulch for raised beds before planting tomatoes"], ["Planting calendar", "When to plant tomatoes and beans outside, soil temperature and mulch"], ["Mulch depth", "How thick is mulch on raised beds with tomatoes and beans?"]]) chat(A, W["Garden plans"], t, q);
const inWeb = ["Fix the login form", "Faster image loading", "Cookie notice wording", "Footer links", "Dark mode colours"].map((t, i) => chat(A, home, t, `${t}, please`, [path.join(W.web, "src", `f${i}.ts`)]));
for (const [t, q] of [["Courgettes next to tomatoes", "Do courgettes need the same compost and mulch in raised beds?"], ["Soil for beans", "Is the soil and compost for tomatoes fine for beans in raised beds?"]]) chat(A, home, t, q);
for (const [t, q] of [["Tax return 2025", "Which expenses go on my tax return, and the deadline"], ["Tax return deadline", "The deadline for a tax return with expenses"], ["Expenses for tax", "Home office expenses on the tax return"], ["VAT and tax", "Does the tax return need my receipts and expenses?"]]) chat(A, home, t, q);
for (const [t, q] of [["Trip to Lisbon", "A hotel near the river"], ["Bread recipe", "A sourdough that needs no kneading"]]) chat(A, home, t, q);

const apps = [];
async function open(p) {
  const app = await electron.launch({ args: [root], cwd: root, env: p.env, colorScheme: "light", timeout: 60_000 });
  apps.push(app);
  // (A new project's folder goes in Documents: this test's, never this PC's.)
  await app.evaluate(({ app }, d) => app.setPath("documents", d), p.docs);
  // (A question in a window of its own would wait for ever: answered with Cancel.)
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async (...a) => ({ response: a[a.length - 1].cancelId ?? 0, checkboxChecked: false });
    dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
  });
  const win = await app.firstWindow();
  win.on("pageerror", (e) => check(`no error in ${p.machine}'s window`, false, e.message));
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.unmaximize();
    w.setContentSize(1440, 900);
    w.showInactive();
  });
  await win.waitForSelector(".row", { timeout: 40_000 });
  const own = {
    app,
    win,
    call: (fn, ...args) => win.evaluate(([fn, args]) => fn.split(".").reduce((o, k) => o[k], window.conversations)(...args), [fn, args]),
    shot: async (name) => {
      if (!shots) return;
      await win.waitForTimeout(400);
      for (const scheme of ["light", "dark"]) {
        await win.emulateMedia({ colorScheme: scheme });
        await win.screenshot({ path: path.join(shots, `${name}-${scheme}.png`) });
      }
      await win.emulateMedia({ colorScheme: "light" });
    },
    // The sidebar as it reads: "Work:" for a group, then "web 3".
    side: () => win.evaluate(() => [...document.querySelectorAll(".sb-group, .sb-item")].filter((e) => e.matches(".sb-group") || e.querySelector(".tile .icon, .lead-plain")).map((e) => (e.matches(".sb-group") ? `${e.textContent}:` : `${e.querySelector(".sb-label")?.textContent ?? "?"} ${e.querySelector(".sb-away") ? "away" : (e.querySelector(".sb-trail")?.textContent ?? "")}`.trim())).filter((t) => !/PC|laptop/.test(t))),
    row: (t) => win.locator(".sb-item", { has: win.locator(".sb-label", { hasText: new RegExp(`^${t}$`) }) }),
    menu: async (t, item) => {
      await own.row(t).click({ button: "right" });
      if (item) await win.locator(".project-menu:not(.project-submenu) .menu-item", { hasText: item }).click();
    },
  };
  return own;
}
const said = (p) => {
  const dir = path.join(p.sync, "repo", "_state");
  return fs.existsSync(dir) ? fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f), "utf8")).join("") : "";
};
const is = async (w, want) => check.last = !!(await until(async () => JSON.stringify(await w.side()) === JSON.stringify(want)));

try {
  const a = await open(A);
  await a.row("web").waitFor({ timeout: 20_000 });
  const before = ["Garden plans 4", "web 3", "brand 2", "api server 1", "Not in a project 13"];
  check("Home PC's own list, as its sidebar had it (most chats first) and with its names", await is(a, before), JSON.stringify(await a.side()));
  check("…goes to the workspace, once, without a path of this PC or a sign-in", !!(await until(() => /"projName","value":"api server"/.test(said(A)))) && !new RegExp(JSON.stringify(T).slice(1, -1).replace(/\\/g, "\\\\"), "i").test(said(A)), said(A).slice(0, 400));

  for (let at = 1; at < 4; at++) {
    await a.menu("Garden plans", "Move down");
    before.splice(at - 1, 2, before[at], "Garden plans 4");
    check(`Move down with no groups, ${at} of 3`, await is(a, before), JSON.stringify(await a.side()));
  }

  // P4: groups.
  await a.menu("api server", "Move to a group");
  await a.win.locator(".project-submenu .menu-item", { hasText: "New group…" }).click();
  await a.win.keyboard.type("Work");
  await a.win.keyboard.press("Enter");
  check("a new group, by typing its name", !!(await until(async () => (await a.side()).includes("Work:"))), JSON.stringify(await a.side()));
  for (const t of ["brand", "web"]) {
    await a.menu(t, "Move to a group");
    await a.win.locator(".project-submenu .menu-item", { hasText: "Work" }).first().click();
  }
  await a.menu("Garden plans", "Move to a group");
  await a.win.locator(".project-submenu .menu-item", { hasText: "New group…" }).click();
  await a.win.keyboard.type("Personal");
  await a.win.keyboard.press("Enter");
  const grouped = ["Work:", "web 3", "brand 2", "api server 1", "Personal:", "Garden plans 4", "Not in a project 13"];
  check("each group has its projects under it, in their order; those in none stay last", await is(a, grouped), JSON.stringify(await a.side()));

  // Up and down, from the menu; and with the keyboard.
  await a.menu("brand", "Move up");
  check("Move up changes places with the one above", await is(a, ["Work:", "brand 2", "web 3", ...grouped.slice(3)]), JSON.stringify(await a.side()));
  await a.menu("brand", "Move down");
  check("…and Move down puts it back", await is(a, grouped), JSON.stringify(await a.side()));
  await a.menu("web");
  await a.win.keyboard.press("ArrowDown");
  await a.win.keyboard.press("ArrowRight");
  check("the keyboard opens the groups and goes into them", (await a.win.locator('.project-submenu .menu-item[data-active="true"]').textContent()).startsWith("Work"));
  await a.shot("P4-groups");
  await a.win.keyboard.press("Escape");
  await a.win.keyboard.press("Escape");
  check("Escape goes back, then closes", (await a.win.locator(".project-menu").count()) === 0);
  await a.win.locator(".sb-group", { hasText: "Work" }).click();
  check("a group closes on its name", await is(a, ["Work:", ...grouped.slice(4)]), JSON.stringify(await a.side()));
  await a.win.locator(".sb-group", { hasText: "Work" }).click();

  // P3: sorting.
  await a.row("Not in a project").click();
  await a.win.waitForSelector(".list-banner");
  await a.shot("not-in-a-project");
  // (What the groups said is on its way still: once nothing more comes.)
  let stored = -1;
  await until(() => {
    const n = said(A).split("\n").length;
    const same = n === stored;
    stored = n;
    return same;
  }, 30_000, 4000);
  await a.menu("Not in a project", "Sort these chats…");
  await a.win.waitForSelector(".sort-row");
  await a.shot("P3-sort");
  const rows = await a.win.locator(".sort-open").allInnerTexts();
  check("the four guesses, in words", JSON.stringify(rows.map((t) => t.replace(/\n+/g, " | "))) === JSON.stringify(["5 chats | They changed files in web", "2 chats | Similar to the chats in Garden plans", "4 chats | All about tax, which has no project yet", "2 chats | Not sure, so they stay where they are"]), JSON.stringify(rows));
  const go = () => a.win.locator(".sort-chats .btn-primary");
  check("the button says how many move", (await go().textContent()) === "Move 11 chats", await go().textContent());
  check("two of the first group show, and how many more", (await a.win.locator(".sort-row.one").count()) === 2 && (await a.win.locator(".sort-row.more").innerText()) === "Show 3 more");
  await a.win.locator(".sort-row.more button").click();
  check("…which opens them", (await a.win.locator(".sort-row.one").count()) === 5);
  const choose = async (at, label) => {
    await at.locator(".picker").click();
    await a.win.waitForTimeout(150);
    if (label === "brand") await a.shot("P3-picker");
    await a.win.locator(".picker-menu .menu-item", { hasText: label }).click();
  };
  await choose(a.win.locator(".sort-row.one", { hasText: "Dark mode colours" }), "brand");
  await choose(a.win.locator(".sort-row.one", { hasText: "Footer links" }), "Not in a project");
  check("one chat can go elsewhere, or stay", (await go().textContent()) === "Move 10 chats", await go().textContent());
  check("nothing is stored before the button", said(A).split("\n").length === stored && (await a.side()).at(-1) === "Not in a project 13");
  await go().click();
  const sorted = ["Tax return 4", "Work:", "web 6", "brand 3", "api server 1", "Personal:", "Garden plans 6", "Not in a project 3"];
  check("they're all where they were said to go, with a new project for the theme", await is(a, sorted), JSON.stringify(await a.side()));
  check("its folder is there, empty", fs.readdirSync(path.join(A.docs, "Pigeon", "Tax return")).length === 0);
  await a.shot("after-sorting");
  const d = await a.call("list.detail", inWeb[0]);
  check("a chat that moved still runs where it did", d.row.projectId === id("web") && path.resolve(d.folder ?? home) === path.resolve(home), JSON.stringify([d.row.projectId, d.folder]));
  await a.win.locator(".toast button", { hasText: "Undo" }).click();
  check("one Undo puts everything back, and takes the new project away again", (await is(a, grouped)) && !fs.existsSync(path.join(A.docs, "Pigeon", "Tax return")), JSON.stringify(await a.side()));
  await a.win.locator(".list-banner button", { hasText: "Sort…" }).click();
  await a.win.waitForSelector(".sort-row");
  await go().click();
  const all = ["Tax return 4", "Work:", "web 8", "brand 2", "api server 1", "Personal:", "Garden plans 6", "Not in a project 2"];
  check("sorted again, from the list's own button", await is(a, all), JSON.stringify(await a.side()));

  // P1: the other PC.
  await until(() => said(A).split("\n").filter((l) => l.includes('"field":"project"')).length >= 11 + 10 + 10);
  await a.call("sync.now");
  await wait(2500);
  const b = await open(B);
  await b.call("sync.now");
  const there = all.map((t) => (/^(web|api server|Tax return) /.test(t) ? t.replace(/\d+$/, "away") : t));
  check("the new laptop has the same projects, groups, names and order; those with no folder there say so", !!(await until(async () => JSON.stringify(await b.side()) === JSON.stringify(there), 60_000)), JSON.stringify(await b.side()));
  check("…and that their files are on another PC (this test's PCs never wrote down their names)", JSON.stringify(await b.win.locator(".sb-item .sb-away").allTextContents()) === JSON.stringify(Array(3).fill("On your other PC")), JSON.stringify(await b.win.locator(".sb-away").allTextContents()));
  await b.row("All Conversations").count();
  await b.win.locator(".sb-item", { hasText: "All Conversations" }).click();
  await a.win.locator(".sb-item", { hasText: "All Conversations" }).click();
  await a.win.waitForTimeout(6500); // (the toast goes)
  await a.shot("P1-home-pc");
  await b.shot("P1-new-laptop");

  // Back the other way.
  await b.menu("Garden plans", "Rename");
  await b.win.keyboard.press("Control+A");
  await b.win.keyboard.type("Garden");
  await b.win.keyboard.press("Enter");
  check("a new name shows at once", !!(await until(async () => (await b.side()).includes("Garden 6"), 5000)), JSON.stringify(await b.side()));
  check("…and on the other PC", !!(await until(async () => (await a.call("sync.now"), (await a.side()).includes("Garden 6")), 60_000, 3000)), JSON.stringify(await a.side()));
  await b.menu("Tax return");
  check("one that's on another PC says you can chat before its files are here", (await b.win.locator(".project-menu .menu-item").first().innerText()).includes("You can chat before its files are here"));
  await b.win.keyboard.press("Escape");
  const sent = await b.call("chat.send", null, "hello", { projectId: "folder:tax-return" });
  const ran = sent.ok ? await until(async () => (await b.call("list.detail", sent.conversationId))?.folder, 20_000) : null;
  check("…and runs in an empty stand-in, never in your home folder", !!ran && path.resolve(ran).startsWith(path.resolve(B.data)) && /waiting/.test(ran), JSON.stringify([sent, ran]));
} catch (e) {
  check("no error", false, e.stack ?? e.message);
} finally {
  for (const app of apps) await app.close().catch(() => {});
  if (failed) for (const p of [A, B]) console.log(`--- ${p.machine}\n${(fs.existsSync(path.join(p.data, "app.log")) ? fs.readFileSync(path.join(p.data, "app.log"), "utf8") : "").split("\n").slice(-25).join("\n")}`);
  fs.rmSync(T, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
