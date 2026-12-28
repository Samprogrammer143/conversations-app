// Projects in the sidebar, in the real app with a pretend PC's folders: the + menu, a new
// project (in the sidebar before its first chat), a folder opened as one, renaming, removing.
//   node test/e2e/projects.e2e.mjs [shots dir]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { launchEnv, sandboxEnv } from "../../scripts/dev-sandbox.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const shots = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (shots) fs.mkdirSync(shots, { recursive: true });
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};
// (Not under the temporary folder: folders there never get a row of their own.)
const base = path.dirname(sandboxEnv.CONVERSATIONS_DATA_DIR);
fs.mkdirSync(base, { recursive: true });
const T = fs.mkdtempSync(path.join(base, "e2e-projects-"));
const claudeDir = path.join(T, ".claude");
const dataDir = path.join(T, "data");
const syncHome = path.join(T, "sync");
for (const d of [dataDir, syncHome]) fs.mkdirSync(d, { recursive: true });
const settingsFile = path.join(dataDir, "settings.json");
fs.writeFileSync(settingsFile, JSON.stringify({ welcomed: true, termsAcceptedAt: new Date().toISOString(), syncAutomatically: false, startAtLogin: false, windowMaterial: "solid" }));
fs.writeFileSync(path.join(syncHome, "config.json"), JSON.stringify({ remote: path.join(T, "none.git"), machine: "Test PC" }));
const place = path.join(T, "Work");
const contract = path.join(place, "Yacht Contract");
const existing = path.join(place, "Photos 2026");
for (const d of [contract, existing]) fs.mkdirSync(d, { recursive: true });
const write = (cwd, id) => {
  const dir = path.join(claudeDir, "projects", cwd.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(dir, { recursive: true });
  const line = (type, n) => JSON.stringify({ type, uuid: `${id}-${n}`, parentUuid: n ? `${id}-0` : null, sessionId: id, cwd, timestamp: new Date(Date.now() - 1000 + n).toISOString(), promptSource: "typed", message: n ? { role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: "Done." }] } : { role: "user", content: "Check the dates" } });
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), `${line("user", 0)}\n${line("assistant", 1)}\n`);
};
write(contract, "aaaaaaaa-1111-4111-8111-111111111111");
write(contract, "aaaaaaaa-1111-4111-8111-222222222222");

const env = launchEnv({ CLAUDE_CONFIG_DIR: claudeDir, CONVERSATIONS_DATA_DIR: dataDir, CLAUDE_SYNC_HOME: syncHome, CONVERSATIONS_LAUNCHER_DIR: path.join(T, "bin"), CODEX_HOME: path.join(T, ".codex"), CONVERSATIONS_RELAY_URL: "http://127.0.0.1:9" });
const app = await electron.launch({ args: [root], cwd: root, env, colorScheme: "light", timeout: 60_000 });
try {
  const win = await app.firstWindow();
  win.on("pageerror", (e) => check("no error in the window", false, e.message));
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.unmaximize();
    w.setContentSize(1440, 900);
  });
  const answer = (folder) => app.evaluate(({ dialog }, f) => void (dialog.showOpenDialog = async () => ({ canceled: !f, filePaths: f ? [f] : [] })), folder);
  const shot = async (name) => {
    if (!shots) return;
    await win.waitForTimeout(500);
    for (const scheme of ["light", "dark"]) {
      await win.emulateMedia({ colorScheme: scheme });
      await win.screenshot({ path: path.join(shots, `${name}-${scheme}.png`) });
    }
    await win.emulateMedia({ colorScheme: "light" });
  };
  const rows = () => win.locator(".sb-item[title]").evaluateAll((l) => l.map((b) => `${b.innerText.replace(/\n+/g, " ")} | ${b.title}`));
  const row = (t) => win.locator(".sb-item[title]", { hasText: t });
  const title = () => win.locator(".detail .empty .title").textContent({ timeout: 5000 });
  await win.waitForSelector(".row", { timeout: 30_000 });
  await row("Yacht Contract").waitFor({ timeout: 10_000 });
  check("a folder with chats has a row of its own, with its real name, and where it is on pointing at it", (await rows()).length === 1 && /^Yacht Contract 2 \| .*Work.Yacht Contract$/.test((await rows())[0]), JSON.stringify(await rows()));
  check("the + is there without pointing at the sidebar", await win.getByRole("button", { name: "Add a project" }).evaluate((b) => getComputedStyle(b).opacity === "1"));

  await win.getByRole("button", { name: "Add a project" }).click();
  await win.waitForSelector(".project-menu");
  await shot("A3-menu");
  check("the + menu offers all four", (await win.locator(".project-menu .menu-item").count()) === 4);
  await win.getByRole("button", { name: "Add a project" }).click();
  check("+ again closes it", (await win.locator(".project-menu").count()) === 0);
  await win.getByRole("button", { name: "Add a project" }).click();
  await win.keyboard.press("Enter");
  await win.waitForSelector(".new-project");
  const create = win.locator(".new-project button[type=submit]");
  check("Create waits for a name", await create.isDisabled());
  await win.waitForFunction(() => document.querySelector(".new-project-where input").value, null, { timeout: 5000 }).catch(() => {});
  check("its usual place is Documents, Pigeon", /Pigeon$/.test(await win.getByLabel("Where").inputValue()));
  await answer(place);
  await win.getByRole("button", { name: "Change…" }).click();
  await win.waitForFunction(() => /Work$/.test(document.querySelector(".new-project-where input").value));
  await win.getByLabel("Name", { exact: true }).fill("Yacht Contract");
  await win.keyboard.press("Enter");
  await win.waitForSelector(".new-project [role=alert]");
  check("a folder that's there is never taken over", /already a folder/.test(await win.locator(".new-project [role=alert]").textContent()));
  await win.getByLabel("Name", { exact: true }).fill("Summer charters");
  check("where it goes follows the name", /Work.Summer charters$/.test(await win.getByLabel("Where").inputValue()));
  await shot("A4-new-project");
  await win.keyboard.press("Enter");
  await row("Summer charters").waitFor({ timeout: 5000 });
  check("the new project is in the sidebar at once, selected, with no count", (await row("Summer charters").getAttribute("aria-current")) === "true" && /^Summer charters \| .*Work.Summer charters$/.test((await rows())[0]), JSON.stringify(await rows()));
  check("its folder is there and empty", fs.readdirSync(path.join(place, "Summer charters")).length === 0);
  check("a chat can start in it", (await title()) === "Summer charters is ready");
  check("the list only says there are none yet", (await win.locator(".list-title .t2").textContent()).startsWith("No chats yet") && (await win.locator(".list-col .empty").count()) === 0);
  await shot("A5-empty");

  await answer(existing);
  await win.getByRole("button", { name: "Add a project" }).click();
  await win.locator(".project-menu .menu-item", { hasText: "Open a folder" }).click();
  await row("Photos 2026").waitFor({ timeout: 5000 });
  check("a folder that's opened is there at once too", (await row("Photos 2026").getAttribute("aria-current")) === "true" && (await title()) === "Photos 2026 is ready");
  await answer(null);
  await win.getByRole("button", { name: "Add a project" }).click();
  await win.locator(".project-menu .menu-item", { hasText: "Open a folder" }).click();
  await win.waitForTimeout(300);
  check("cancelling adds nothing", (await rows()).length === 3);

  await answer(contract);
  await win.getByRole("button", { name: "Add a project" }).click();
  await win.locator(".project-menu .menu-item", { hasText: "Open a folder" }).click();
  await win.waitForTimeout(700);
  check("one that has chats shows them, with a new chat ready", (await win.locator(".row").count()) === 2 && (await title()) === "New chat in Yacht Contract", await title());

  await row("Summer charters").click();
  await win.waitForFunction(() => document.querySelector(".detail .empty .title")?.textContent === "Summer charters is ready", null, { timeout: 8000 }).catch(() => {});
  check("clicking an empty project gets its new chat ready", (await title()) === "Summer charters is ready");

  await row("Yacht Contract").click({ button: "right" });
  await shot("menu-project");
  check("one with chats can't be taken off the list", (await win.locator(".project-menu .menu-item", { hasText: "Remove" }).count()) === 0);
  await win.locator(".project-menu .menu-item", { hasText: "Rename" }).click();
  await win.keyboard.press("Control+A");
  await win.keyboard.type("Contracts");
  await win.keyboard.press("Enter");
  await row("Contracts").waitFor({ timeout: 5000 });
  check("renaming keeps the folder, and pointing at it still says which", fs.existsSync(contract) && /Yacht Contract$/.test(await row("Contracts").getAttribute("title")));

  await row("Summer charters").click({ button: "right" });
  await win.locator(".project-menu .menu-item", { hasText: "Remove" }).click();
  await win.waitForTimeout(700);
  check("an empty one can, and its folder stays", (await row("Summer charters").count()) === 0 && fs.existsSync(path.join(place, "Summer charters")));
  // (There is no workspace in this test: what's said of the projects waits on this PC.)
  const kept = fs.readFileSync(path.join(dataDir, "project-edits.json"), "utf8");
  check("the rest is kept for the next start", kept.includes('"folder:photos-2026"') && kept.includes('"Contracts"'), kept.slice(0, 400));

  fs.rmSync(existing, { recursive: true });
  const r = await win.evaluate(() => window.conversations.chat.send(null, "hi", { projectId: "folder:photos-2026" }));
  check("a chat in a folder that's gone says so", r.ok === false && /isn’t there any more/.test(r.err), JSON.stringify(r));

  await win.getByRole("button", { name: "Add a project" }).click();
  await win.locator(".project-menu .menu-item", { hasText: "Bring in" }).click();
  await win.waitForSelector("#import-chats-title", { timeout: 5000 });
  check("bringing in earlier chats opens here", true);
} catch (e) {
  check("no error", false, e.stack ?? e.message);
} finally {
  await app.close().catch(() => {});
  fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
