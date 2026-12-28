// "Tidy up projects" (Figma T1 to T5): the sheet with Claude's suggestions, its Undo, moving one
// chat, combining, archiving and taking off the list. One PC, with a stand-in for Claude and GitHub.
//   node test/e2e/tidy.e2e.mjs [shots dir]
import fs from "node:fs";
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
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `  (${String(detail).slice(0, 600)})`}`);
  if (!ok) failed++;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 20_000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(200)) {
    const v = await Promise.resolve(fn()).catch(() => null);
    if (v) return v;
  }
  return null;
}
const sh = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", windowsHide: true, ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")}: ${r.stderr || r.stdout}`);
};
const base = path.dirname(sandboxEnv.CONVERSATIONS_DATA_DIR);
fs.mkdirSync(base, { recursive: true });
const T = fs.mkdtempSync(path.join(base, "e2e-tidy-"));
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

const d = { claude: path.join(T, ".claude"), sync: path.join(T, "sync"), data: path.join(T, "data"), docs: path.join(T, "Documents"), downloads: path.join(T, "Downloads") };
for (const x of Object.values(d)) fs.mkdirSync(x, { recursive: true });
const tidy = path.join(T, "tidy.json");
const place = path.join(T, "place.json");
fs.writeFileSync(place, "{}");
const env = launchEnv({ CLAUDE_CONFIG_DIR: d.claude, CLAUDE_SYNC_HOME: d.sync, CONVERSATIONS_DATA_DIR: d.data, CONVERSATIONS_ENGINE: tool, CODEX_HOME: path.join(T, ".codex"), CONVERSATIONS_LAUNCHER_DIR: path.join(T, "bin"), CONVERSATIONS_TEST_NO_RELAUNCH: "1", CONVERSATIONS_RELAY_URL: "http://127.0.0.1:9", CONVERSATIONS_SDK_DIR: path.join(root, "test", "helpers", "fake-claude-sdk"), FAKE_CLAUDE_TIDY: tidy, FAKE_CLAUDE_PLACE: place, CONVERSATIONS_TEST_ASK: "Anthropic" });
const engine = (...args) => {
  const r = spawnSync(process.execPath, [tool, ...args], { encoding: "utf8", windowsHide: true, env: { ...env, CLAUDE_SYNC_DISABLE: "" } });
  if (r.status !== 0) throw new Error(`${args[0]}: ${r.stderr || r.stdout}`);
};
engine("setup", "--remote", remote, "--machine", "Home PC");
let minutes = 5;
const folders = {};
function chat(folder, title, prompt) {
  const cwd = path.join(d.docs, folder);
  fs.mkdirSync(cwd, { recursive: true });
  folders[`folder:${folder.toLowerCase().replace(/ /g, "-")}`] = cwd;
  const cid = randomUUID();
  const dir = path.join(d.claude, "projects", path.resolve(cwd).replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(dir, { recursive: true });
  const at = new Date(Date.now() - (minutes += 7) * 60_000);
  const [a, b] = [randomUUID(), randomUUID()];
  const row = (type, uuid, parentUuid, message, more) => JSON.stringify({ type, uuid, parentUuid, sessionId: cid, cwd, timestamp: at.toISOString(), entrypoint: "cli", message, ...more });
  const file = path.join(dir, `${cid}.jsonl`);
  fs.writeFileSync(file, `${row("user", a, null, { role: "user", content: prompt }, { promptSource: "typed" })}\n${row("assistant", b, a, { role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: "Done." }] })}\n${JSON.stringify({ type: "custom-title", customTitle: title, sessionId: cid })}\n`);
  fs.utimesSync(file, at, at);
  return cid;
}
for (const t of ["Checkout on phones", "Hamper page", "Delivery map"]) chat("bakery site", t, `${t}, please`);
chat("bakery site old", "Opening hours", "Put the new hours on the site");
chat("bridgeparts", "Split the truss", "The truss is too long for the printer");
chat("University Work", "Truss load table", "Loads for my model bridge");
chat("pubquiz", "Questions about the 90s", "Write a pub quiz");
chat("screenlock test", "Does this lock the screen", "test");
chat("ovenly", "Two timers at once", "Let me run two timers");
// (A folder that gets no row of its own: it isn't there any more.)
chat("gone", "Hamper prices", "What to charge for the hampers");
chat("gone", "Wine with duck", "What wine goes with duck");
fs.rmSync(path.join(d.docs, "gone"), { recursive: true });
fs.writeFileSync(path.join(d.data, "settings.json"), JSON.stringify({ welcomed: true, termsAcceptedAt: new Date().toISOString(), syncAutomatically: true, startAtLogin: false, checkWhileOpenSeconds: 5, windowMaterial: "solid", folders, projects: [], projectNames: {} }));
fs.writeFileSync(tidy, JSON.stringify({
  new: [{ key: "N1", name: "Bridge coursework" }],
  combine: [{ from: ["P:bridgeparts", "P:University Work"], to: "N1", why: "All your model bridge" }, { from: ["P:bakery site old"], to: "P:bakery site", why: "An old copy of the bakery site" }],
  archive: [{ project: "P:pubquiz", why: "One quiz, long ago" }, { project: "P:screenlock test", why: "A quick test" }],
  rename: [{ project: "P:ovenly", name: "Ovenly app", why: "It’s your timer app" }],
  chats: [{ chats: ["C:Hamper prices"], to: "P:bakery site", why: "For the hamper page" }, { chats: ["C:Delivery map"], to: "P:ovenly", why: "It’s about the app" }],
  groups: [{ name: "Business", members: ["P:bakery site", "P:ovenly"] }],
}));

let app;
try {
  app = await electron.launch({ args: [root], cwd: root, env, colorScheme: "light", timeout: 60_000 });
  await app.evaluate(({ app }, p) => app.setPath("documents", p), d.docs);
  const win = await app.firstWindow();
  win.on("pageerror", (e) => check("no error in the window", false, e.message));
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.unmaximize();
    w.setContentSize(1440, 900);
    w.showInactive();
  });
  await win.waitForSelector(".row", { timeout: 40_000 });
  const shot = async (name) => {
    if (!shots) return;
    await win.waitForTimeout(400);
    for (const scheme of ["light", "dark"]) {
      await win.emulateMedia({ colorScheme: scheme });
      await win.screenshot({ path: path.join(shots, `${name}-${scheme}.png`) });
    }
    await win.emulateMedia({ colorScheme: "light" });
  };
  const side = () => win.evaluate(() => [...document.querySelectorAll(".sb-group, .sb-item")].filter((e) => e.matches(".sb-group") || e.querySelector(".tile .icon, .lead-plain")).map((e) => (e.matches(".sb-group") ? `${e.textContent}:` : `${e.querySelector(".sb-label")?.textContent ?? "?"} ${e.querySelector(".sb-trail")?.textContent ?? ""}`.trim())).filter((t) => !/PC/.test(t)));
  const sorted = (l) => JSON.stringify([...l].sort());
  const is = (want) => until(async () => sorted(await side()) === sorted(want));
  const item = (t) => win.locator(".sb-item", { has: win.locator(".sb-label", { hasText: new RegExp(`^${t}$`) }) });
  const pick = (t) => win.locator(".project-menu:not(.project-submenu) .menu-item", { hasText: t }).first().click();
  const sub = (t) => win.locator(".project-submenu .menu-item", { hasText: t }).first().click();
  const undo = async () => {
    await win.locator(".toast button", { hasText: "Undo" }).last().click();
  };

  const messy = ["bakery site 3", "bakery site old 1", "bridgeparts 1", "University Work 1", "pubquiz 1", "screenlock test 1", "ovenly 1", "Not in a project 2"];
  check("a messy list; chats of a folder that's gone are in no project, and nothing is under Other folders", await is(messy), JSON.stringify(await side()));

  const openTidy = async () => {
    await win.locator(".sb-header-action").first().click();
    await pick("Tidy up projects…");
  };
  await win.locator('.sb-header-action[aria-label="Add a project"]').click();
  await shot("T1-menu");
  await pick("Tidy up projects…");
  await win.waitForSelector(".tidy .sort-row");
  const lines = (await win.locator(".tidy .sort-open").allInnerTexts()).map((t) => t.replace(/\n+/g, " | "));
  check("a line for each idea", JSON.stringify(lines) === JSON.stringify(["2 projects | All your model bridge", "bakery site old | An old copy of the bakery site", "Hamper prices | For the hamper page", "Delivery map | It’s about the app", "Wine with duck | Not sure, so they stay where they are", "ovenly | It’s your timer app", "2 projects | You seem to have finished with these", "bakery site, ovenly | Together under one name"]), JSON.stringify(lines));
  check("what it comes to", (await win.locator(".tidy .s-detail").first().innerText()).startsWith("7 projects become 3."), await win.locator(".tidy .s-detail").first().innerText());
  await win.locator(".tidy .sort-open").nth(6).click();
  await shot("T2-sheet");
  check("nothing has changed yet", sorted(await side()) === sorted(messy));
  await win.locator(".tidy .sort-row.one", { hasText: "pubquiz" }).locator(".picker").click();
  await win.waitForTimeout(150);
  await shot("T2-picker");
  await win.locator(".picker-menu .menu-item", { hasText: "Leave as it is" }).click();
  await win.locator(".tidy .btn-primary").click();
  const done = ["Bridge coursework 2", "pubquiz 1", "Business:", "bakery site 4", "Ovenly app 2", "Not in a project 1"];
  check("all of it done at once, but for the one that was to stay", await is(done), JSON.stringify(await side()));
  await shot("T3-tidied");
  await undo();
  check("one Undo puts everything back", (await is(messy)) && !fs.existsSync(path.join(d.docs, "Pigeon", "Bridge coursework")), JSON.stringify(await side()));

  // Without Claude: said, and a simpler guess.
  fs.renameSync(tidy, `${tidy}.away`);
  await openTidy();
  const said = await until(async () => ((await win.locator(".tidy .s-detail").first().innerText()).includes("simpler guess") ? true : null));
  check("when Claude can't be asked, it says so", !!said, await win.locator(".tidy .s-detail").first().innerText());
  await shot("T2-without-claude");
  await win.keyboard.press("Escape");

  // T5: by hand.
  await item("bridgeparts").click({ button: "right" });
  await pick("Combine with");
  await shot("T5-combine");
  await sub("University Work");
  check("combined by hand", await is(["bakery site 3", "bakery site old 1", "University Work 2", "pubquiz 1", "screenlock test 1", "ovenly 1", "Not in a project 2"]), JSON.stringify(await side()));
  await item("University Work").click({ button: "right" });
  await pick("Take out again");
  await sub("bridgeparts");
  check("…and taken out again", await is(messy), JSON.stringify(await side()));
  await item("pubquiz").click({ button: "right" });
  await pick("Archive");
  check("archived: off the list, its chat under Archived", (await is(messy.filter((t) => t !== "pubquiz 1"))) && !!(await until(async () => (await win.locator(".sb-item", { hasText: "Archived" }).innerText()).includes("1"))), JSON.stringify(await side()));
  await undo();
  check("…and back", await is(messy), JSON.stringify(await side()));
  await item("screenlock test").click({ button: "right" });
  await pick("Take off the list");
  check("off the list: its chat is in no project", await is([...messy.filter((t) => !/^(screenlock|Not in)/.test(t)), "Not in a project 3"]), JSON.stringify(await side()));

  // T4: one chat.
  await win.locator(".sb-item", { hasText: "All Conversations" }).click();
  await win.locator(".row", { hasText: "Hamper prices" }).click({ button: "right" });
  await win.locator(".menu .menu-item", { hasText: "Move to a project…" }).click();
  await win.waitForSelector(".project-menu");
  await shot("T4-move");
  await pick("bakery site");
  check("one chat moved", !!(await until(async () => (await side()).includes("bakery site 4"))), JSON.stringify(await side()));
  await win.locator(".row", { hasText: "Wine with duck" }).click({ button: "right" });
  await win.locator(".menu .menu-item", { hasText: "Move to a project…" }).click();
  await pick("New project…");
  await win.waitForSelector(".project-menu input:focus");
  await win.keyboard.type("Cooking");
  await win.keyboard.press("Enter");
  check("…and one to a new project", !!(await until(async () => (await side()).includes("Cooking 1"))), JSON.stringify(await side()));

  // A group's own name.
  await item("Cooking").click({ button: "right" });
  await pick("Move to a group");
  await sub("New group…");
  await win.waitForSelector(".project-menu input:focus");
  await win.keyboard.type("Home");
  await win.keyboard.press("Enter");
  await win.locator(".sb-group", { hasText: "Home" }).click({ button: "right" });
  await pick("Rename…");
  await win.keyboard.press("Control+A");
  await win.keyboard.type("Fun");
  await win.keyboard.press("Enter");
  check("a group gets another name", !!(await until(async () => (await side()).includes("Fun:"))), JSON.stringify(await side()));
  const state = path.join(d.sync, "repo", "_state");
  check("it's all in the workspace, for your other PCs", !!(await until(() => /"projInto","value":"folder:_home"/.test(fs.readdirSync(state).map((f) => fs.readFileSync(path.join(state, f), "utf8")).join("")), 40_000)));

  // New chats go where they belong by themselves.
  const count = async (name) => Number((await side()).find((t) => t.startsWith(`${name} `))?.split(" ").pop() ?? 0);
  const before = [await count("bakery site"), await count("ovenly")];
  fs.writeFileSync(place, JSON.stringify({ "for the hampers": "bakery site" }));
  await item("ovenly").click();
  await win.keyboard.press("Control+N");
  await win.waitForFunction(() => /ovenly/.test(document.querySelector(".detail .empty .title")?.textContent ?? ""));
  await win.locator(".composer textarea").fill("Ribbon colours for the hampers");
  await win.keyboard.press("Enter");
  const toast = (t) => win.locator(".toast", { hasText: t });
  // (The window isn't in front here: it is said when it comes there.)
  await until(async () => (await count("bakery site")) === before[0] + 1, 40_000);
  await app.evaluate(({ BrowserWindow }) => void (BrowserWindow.getAllWindows()[0].isFocused = () => true));
  await until(async () => (await app.evaluate(({ app }) => void app.emit("browser-window-focus", {}, null)), (await toast("in bakery site").count()) > 0));
  await shot("A1-moved");
  check("a new chat in the wrong project moves by itself, and says so", (await count("bakery site")) === before[0] + 1 && (await count("ovenly")) === before[1], `${await toast("in bakery site").innerText()} ${JSON.stringify(await side())}`);
  // Dragging a message: a little and it slides back, further and it goes.
  const drag = async (at, x, y, from = ".label") => {
    const b = await at.locator(from).boundingBox();
    const [cx, cy] = [b.x + b.width / 2, b.y + b.height / 2];
    await win.mouse.move(cx, cy);
    await win.mouse.down();
    for (let i = 1; i <= 8; i++) {
      await win.mouse.move(cx + (x * i) / 8, cy + (y * i) / 8);
      await wait(30);
    }
    await wait(150);
    if (shots && Math.abs(x) === 60) await win.screenshot({ path: path.join(shots, "A2-dragged.png") });
    await win.mouse.up();
    await wait(400);
  };
  await drag(toast("in bakery site"), 60, 0);
  await drag(toast("in bakery site"), 0, -40, ".action");
  check("let go early, it slides back, and its button wasn't pressed", (await toast("in bakery site").count()) === 1 && (await toast("in bakery site").evaluate((e) => getComputedStyle(e).transform)) === "none" && (await count("bakery site")) === before[0] + 1);
  await toast("in bakery site").locator(".action").click();
  check("Undo puts it back", !!(await until(async () => (await count("ovenly")) === before[1] + 1 && (await count("bakery site")) === before[0])), JSON.stringify(await side()));
  await toast("back where").waitFor();
  await drag(toast("back where"), 0, 120);
  check("dragged away, it's gone", (await toast("back where").count()) === 0);
  // Delete goes ahead when its message is dragged away.
  await win.locator(".sb-item", { hasText: "All Conversations" }).click();
  await win.locator(".row", { hasText: "Two timers at once" }).click({ button: "right" });
  await win.locator(".menu .menu-item", { hasText: "Delete" }).click();
  await toast("Deleted").waitFor();
  await drag(toast("Deleted"), -140, 0);
  check("a Delete goes ahead when its message is dragged away", (await toast("Deleted").count()) === 0 && !!(await until(async () => (await count("ovenly")) === before[1], 5000)), JSON.stringify(await side()));
  await win.keyboard.press("Control+,");
  await until(async () => (app.windows().length > 1 ? true : null), 8000);
  const st = app.windows().find((w) => w !== win);
  if (st) {
    await st.locator(".s-nav button, nav button, [role=tab]", { hasText: "Chats" }).first().click();
    const t = st.locator('[aria-label="Put new chats in the right project"]');
    await t.scrollIntoViewIfNeeded();
    if (shots) for (const scheme of ["light", "dark"]) await st.emulateMedia({ colorScheme: scheme }), await st.screenshot({ path: path.join(shots, `A3-settings-${scheme}.png`) });
    await t.click();
    check("it can be switched off", !!(await until(() => JSON.parse(fs.readFileSync(path.join(d.data, "settings.json"), "utf8")).sortNewChats === false)));
  } else check("Settings opened", false);
  await win.bringToFront();
  await item("bakery site").click();
  await item("ovenly").click();
  await win.keyboard.press("Control+N");
  await win.waitForFunction(() => /ovenly/.test(document.querySelector(".detail .empty .title")?.textContent ?? ""));
  await win.locator(".composer textarea").fill("Bows for the hampers");
  await win.keyboard.press("Enter");
  await until(async () => (await count("ovenly")) === before[1] + 1);
  await wait(9000);
  check("…and then a new chat stays where it is", (await count("ovenly")) === before[1] + 1, JSON.stringify(await side()));
} catch (e) {
  check("no error", false, e.stack ?? e.message);
} finally {
  await app?.close().catch(() => {});
  if (failed) console.log((fs.existsSync(path.join(d.data, "app.log")) ? fs.readFileSync(path.join(d.data, "app.log"), "utf8") : "").split("\n").slice(-25).join("\n"));
  fs.rmSync(T, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
