// Desktop Settings and composer, with a disposable profile and a fake Codex.
// Run after building: node test/e2e/new-chat-mode.e2e.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright";
import { launchEnv } from "../../scripts/dev-sandbox.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "new-mode-"));
const at = (file) => path.join(scratch, file);
for (const folder of ["data", "studio", ".claude", ".codex"]) fs.mkdirSync(at(folder));
fs.writeFileSync(at("data/settings.json"), JSON.stringify({
  welcomed: true, termsAcceptedAt: new Date().toISOString(), syncAutomatically: false, startAtLogin: false,
  defaultPermissionMode: "acceptEdits", defaultModel: "gpt-6-luna", folders: { studio: at("studio") },
  shareInstructions: false, shareTools: false,
}));
const env = launchEnv({
  CONVERSATIONS_DATA_DIR: at("data"), CLAUDE_CONFIG_DIR: at(".claude"), CODEX_HOME: at(".codex"),
  CLAUDE_SYNC_HOME: at("sync"), CONVERSATIONS_TEST_NO_RELAUNCH: "1", CONVERSATIONS_TEST_PERCY: "1",
  CONVERSATIONS_TEST_CODEX: process.execPath + "|" + path.join(root, "test/helpers/fake-codex.mjs"),
  CONVERSATIONS_RELAY_URL: "http://127.0.0.1:9",
});
const launch = () => _electron.launch({ args: [root], cwd: root, env, timeout: 90000 });
const app = await launch();
try {
  const main = await app.firstWindow();
  await main.waitForSelector(".app");
  const prefs = () => main.evaluate(() => window.conversations.settings.get());
  const send = async (permissionMode) => {
    const result = await main.evaluate(({ folder, permissionMode }) =>
      window.conversations.chat.send(null, "Sample", { folder, model: "gpt-6-luna", permissionMode }), { folder: at("studio"), permissionMode });
    assert(result.ok, result.err);
    return result.conversationId;
  };
  const mode = (id) => main.evaluate(async (id) => (await window.conversations.chat.status(id))?.permissionMode, id);
  const existing = await send();
  assert.equal(await mode(existing), "acceptEdits");
  await main.evaluate(() => window.conversations.settings.set({ bypassNewChats: true, defaultPermissionMode: "bypassPermissions" }));
  assert(!(await prefs()).bypassNewChats);
  await assert.rejects(main.evaluate(() => window.conversations.settings.confirmBypass()));
  const opened = app.waitForEvent("window");
  await main.evaluate(() => window.conversations.app.showSettings("chats"));
  const settings = await opened;
  const picker = settings.getByRole("combobox", { name: "Default permission mode" });
  const pick = async (name) => {
    await picker.click();
    await settings.getByRole("option", { name, exact: true }).click();
  };
  const bypass = "Bypass permissions";
  await pick(bypass);
  const sheet = settings.getByRole("alertdialog");
  const yes = sheet.getByRole("button", { name: bypass });
  const tick = sheet.getByRole("checkbox");
  assert(await yes.isDisabled());
  assert.match(await sheet.innerText(), /paying, buying or deleting/);
  await assert.rejects(settings.evaluate(() => window.conversations.settings.confirmBypass()));
  await tick.evaluate((el) => el.click());
  assert(await yes.isDisabled());
  await settings.keyboard.press("Escape");
  assert(!(await prefs()).bypassNewChats);
  console.log("PASS patches, direct calls, synthetic ticks and cancellation leave the default alone");

  await pick(bypass);
  await tick.check();
  await yes.click();
  await picker.filter({ hasText: bypass }).waitFor({ timeout: 8000 });
  assert((await prefs()).bypassNewChats);
  assert.equal(await mode(existing), "acceptEdits");
  assert.equal(await app.evaluate(() => globalThis.percyTest.service().chats.d.usual().mode), "acceptEdits");
  console.log("PASS only Settings confirms, existing chats and Percy keep their modes");

  await main.bringToFront();
  await main.keyboard.press(process.platform === "darwin" ? "Meta+n" : "Control+n");
  const chip = main.getByRole("button", { name: "Permission mode: Bypass permissions" });
  await chip.waitFor();
  assert.match(await chip.innerText(), /Bypass/);
  assert.equal(await main.getByRole("alertdialog").count(), 0);
  const first = await send();
  const second = await send();
  assert.equal(await mode(first), "bypassPermissions");
  assert.equal(await mode(second), "bypassPermissions");
  assert.equal(await mode(await send("plan")), "plan");
  await main.evaluate((id) => window.conversations.chat.setPermissionMode(id, "default"), second);
  assert.equal(await mode(second), "default");
  console.log("PASS visible on new chats without another tick, one-chat choices win");

  await settings.bringToFront();
  await pick("Ask first");
  await picker.filter({ hasText: "Ask first" }).waitFor();
  assert(!(await prefs()).bypassNewChats);
  assert.equal(await mode(first), "bypassPermissions");
  assert.equal(await mode(existing), "acceptEdits");
  assert.equal(await mode(await send()), "default");
  console.log("PASS switching back only affects later chats");

  // Re-enabling needs a fresh tick. Keyboard input works too.
  await pick(bypass);
  assert(await yes.isDisabled());
  await tick.press("Space");
  await yes.press("Enter");
  await picker.filter({ hasText: bypass }).waitFor({ timeout: 8000 });
} finally {
  await app.close();
}

const reopened = await launch();
try {
  const main = await reopened.firstWindow();
  await main.waitForSelector(".app");
  const settings = await main.evaluate(() => window.conversations.settings.get());
  assert(settings.bypassNewChats);
  assert(!("bypassConfirmation" in settings));
  const start = () => main.evaluate((folder) =>
    window.conversations.chat.send(null, "Glaze", { folder, model: "gpt-6-luna" }), at("studio"));
  const fresh = await start();
  assert(fresh.ok, fresh.err);
  assert.equal(await main.evaluate(async (id) => (await window.conversations.chat.status(id)).permissionMode, fresh.conversationId), "bypassPermissions");
  fs.writeFileSync(at(".claude/settings.json"), JSON.stringify({ permissions: { disableBypassPermissionsMode: "disable" } }));
  const blocked = await start();
  assert(!blocked.ok);
  assert.match(blocked.err, /Bypass permissions is turned off/);
  console.log("PASS the local confirmation survives a new test process and still respects managed restrictions");
} finally {
  await reopened.close();
}
