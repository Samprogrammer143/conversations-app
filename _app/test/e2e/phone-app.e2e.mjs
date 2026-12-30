// "Get the phone app" (Figma G1 to G4) with a made-up page: the line under Devices, the button in a chat
// that asks for it, the sheet with its code, and Settings. Then as it is released, with no page: none of it.
// Everything runs in a scratch world with the stand-in for Claude's Agent SDK.
//   node test/e2e/phone-app.e2e.mjs [--shots <folder>]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { launchEnv } from "../../scripts/dev-sandbox.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const shots = process.argv.includes("--shots") ? path.resolve(process.argv[process.argv.indexOf("--shots") + 1]) : null;
if (shots) fs.mkdirSync(shots, { recursive: true });
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  (${String(detail).slice(0, 1500)})` : ""}`);
  if (!ok) failed++;
};
const until = async (f, ms = 20_000) => {
  for (const t = Date.now(); Date.now() - t < ms; await new Promise((r) => setTimeout(r, 150))) {
    const v = await Promise.resolve().then(f).catch(() => null);
    if (v) return v;
  }
  return null;
};
const PAGE = "https://phone.example.invalid/get";
const T = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "pigeon-phone-e2e-")));

async function world(name, page) {
  const at = path.join(T, name);
  const d = (n) => path.join(at, n);
  for (const x of ["work", ".claude", ".codex", "data", "sync"]) fs.mkdirSync(d(x), { recursive: true });
  fs.writeFileSync(path.join(d("data"), "settings.json"), JSON.stringify({ welcomed: true, syncAutomatically: false, startAtLogin: false, termsAcceptedAt: new Date().toISOString(), folders: { "folder:work": d("work") } }));
  fs.writeFileSync(path.join(d("sync"), "config.json"), JSON.stringify({ remote: path.join(at, "none.git"), machine: "Home PC" }));
  const env = launchEnv({ CLAUDE_CONFIG_DIR: d(".claude"), CODEX_HOME: d(".codex"), CONVERSATIONS_DATA_DIR: d("data"), CLAUDE_SYNC_HOME: d("sync"), CONVERSATIONS_LAUNCHER_DIR: d("bin"), CONVERSATIONS_TEST_NO_RELAUNCH: "1", CONVERSATIONS_SDK_DIR: path.join(root, "test", "helpers", "fake-claude-sdk"), PIGEON_TEST_MACHINE: "Home PC", ...(page ? { CONVERSATIONS_TEST_PHONE_PAGE: page } : {}) });
  const app = await electron.launch({ args: [root], cwd: root, env, colorScheme: "light", timeout: 60_000 });
  const win = await app.firstWindow();
  win.on("pageerror", (e) => check("no error in the window", false, e.message));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
  await win.waitForSelector(".sb-item", { timeout: 40_000 });
  const ask = async () => {
    const r = await win.evaluate(() => window.conversations.chat.send(null, "phone app", { projectId: "folder:work", model: "opus", permissionMode: "default" }));
    if (!r.ok) return JSON.stringify(r);
    await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.getAllWindows()[0].webContents.send("event:open-conversation", id), r.conversationId);
    return (await until(async () => /Pigeon said: (.*)/.exec(await win.locator("body").innerText())?.[1], 30_000)) ?? "no answer";
  };
  return { app, win, ask };
}
const shot = async (win, name) => {
  if (!shots) return;
  await win.waitForTimeout(400);
  for (const scheme of ["light", "dark"]) {
    await win.emulateMedia({ colorScheme: scheme });
    await win.screenshot({ path: path.join(shots, `${name}-${scheme}.png`) });
  }
  await win.emulateMedia({ colorScheme: "light" });
};

const open = [];
try {
  const a = await world("on", PAGE);
  open.push(a.app);
  const line = a.win.locator(".sidebar .sb-item, .sb-item").filter({ hasText: "Get the phone app" });
  check("the line is under Devices (G1)", !!(await until(() => line.count())));
  const said = await a.ask();
  check("asked in a chat, Pigeon shows the button (G2)", /now sees a button/.test(said) && !!(await until(() => a.win.locator(".phone-offer button").count())), said);
  await shot(a.win, "G2-chat");
  await a.win.locator(".phone-offer button").click();
  const sheet = a.win.locator(".phone-app");
  check("it opens the sheet with the code (G3)", !!(await until(async () => /Point your phone’s camera here/.test(await sheet.innerText()) && (await sheet.locator(".phone-code path").count()))), await a.win.locator("body").innerText());
  check("...which says the page too", (await sheet.innerText()).includes("Open phone.example.invalid/get on it."), await sheet.innerText());
  await shot(a.win, "G3-sheet");
  if (shots) await sheet.locator(".phone-code").screenshot({ path: path.join(shots, "code.png") });
  await sheet.getByText("iPhone", { exact: true }).click();
  check("no iPhone app, and it says so (G4)", !!(await until(async () => /There’s no iPhone app yet/.test(await sheet.innerText()))) && !(await sheet.locator(".phone-code").count()));
  await shot(a.win, "G4-iphone");
  await a.win.keyboard.press("Escape");
  check("Esc closes it", !!(await until(async () => !(await sheet.count()))));
  const opened = a.app.waitForEvent("window");
  await a.win.evaluate(() => window.conversations.app.showSettings("devices"));
  const st = await opened;
  const inSettings = st.getByRole("button", { name: "Get the phone app" });
  check("Settings has it too", !!(await until(() => inSettings.count())), await st.locator("body").innerText());
  await shot(st, "settings-devices");
  await inSettings.click();
  check("...and opens it in the main window", !!(await until(() => sheet.count())));

  // As it goes out now: no page yet, so nothing offers it anywhere.
  await a.app.close();
  open.pop();
  const b = await world("off", null);
  open.push(b.app);
  const answer = await b.ask();
  check("with no page: no tool", /No tool called/.test(answer), answer);
  check("...no line, no button", !(await b.win.getByText("Get the phone app").count()));
  await b.win.evaluate(() => window.conversations.app.getPhoneApp());
  await b.win.waitForTimeout(500);
  check("...and no sheet, even when asked for", !(await b.win.locator(".phone-app").count()));
} catch (e) {
  check("no unexpected error", false, e.stack);
} finally {
  for (const app of open) await app.close().catch(() => {});
  try {
    fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  } catch {}
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
