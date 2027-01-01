// Bypass permissions, through the app, against this PC's real Claude Code (three short Haiku turns
// in a scratch folder; the test chat is moved into the sandbox after): the warning, the ticked box,
// a command that runs with no card, and asking again once switched back.
//   node test/e2e/bypass.e2e.mjs <scratch folder> [shots dir]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { launchEnv, collectE2eTranscripts } from "../../scripts/dev-sandbox.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratch = path.resolve(process.argv[2]);
const out = path.resolve(process.argv[3] ?? path.join(root, "test-results"));
fs.mkdirSync(scratch, { recursive: true });
fs.mkdirSync(out, { recursive: true });
for (const f of ["one.txt", "two.txt"]) fs.rmSync(path.join(scratch, f), { force: true });
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `  (${detail})`}`);
  if (!ok) failed++;
};
const app = await electron.launch({ args: [root], cwd: root, env: launchEnv(), colorScheme: "dark", timeout: 60_000 });
try {
  const win = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setContentSize(1320, 900);
    w.show();
  });
  await win.waitForTimeout(2500);
  const projectId = "folder:bypass-e2e";
  await win.evaluate(({ projectId, scratch }) => window.conversations.settings.get().then((s) => window.conversations.settings.set({ folders: { ...s.folders, [projectId]: scratch } })), { projectId, scratch });
  const set = await win.evaluate(() => window.conversations.settings.set({ defaultPermissionMode: "bypassPermissions" }).then(() => window.conversations.settings.get()));
  check("general settings patches cannot enable bypass for new chats", set.defaultPermissionMode !== "bypassPermissions", set.defaultPermissionMode);
  const sent = await win.evaluate(({ projectId }) => window.conversations.chat.send(null, "Reply with just the word OK.", { projectId, model: "haiku", permissionMode: "default" }), { projectId });
  const id = sent.conversationId;
  check("a chat starts", !!id, JSON.stringify(sent));
  const status = () => win.evaluate((c) => window.conversations.chat.status(c), id);
  const until = async (f, ms = 60_000) => {
    for (const t = Date.now(); Date.now() - t < ms; await win.waitForTimeout(150)) {
      const v = await f();
      if (v) return v;
    }
    return null;
  };
  const idle = () => until(async () => (await status())?.state === "idle");
  await idle();
  await until(() => win.evaluate((c) => !!document.querySelector(`[data-id="${c}"]`), id));
  await win.evaluate((c) => document.querySelector(`[data-id="${c}"]`)?.click(), id);
  await win.waitForTimeout(1000);
  const chip = win.locator('button[aria-label^="Permission mode"]');
  const label = () => chip.getAttribute("aria-label");
  const pick = async (name) => {
    await chip.click();
    await win.locator('.menu.choice button[role="menuitemradio"]', { hasText: name }).click();
  };
  const before = await label();
  await chip.click();
  await win.waitForTimeout(200);
  await win.screenshot({ path: path.join(out, "bypass-menu.png") });
  await win.keyboard.press("Escape");
  await pick("Bypass permissions");
  const sheet = win.locator('[role="alertdialog"]');
  await sheet.waitFor();
  await win.waitForTimeout(200);
  await win.screenshot({ path: path.join(out, "bypass-warning.png") });
  const yes = sheet.getByRole("button", { name: "Bypass permissions" });
  check("the button waits for the box", await yes.isDisabled());
  check("the keyboard is on Keep asking", (await win.evaluate(() => document.activeElement?.textContent)) === "Keep asking");
  await win.keyboard.press("Escape");
  await win.waitForTimeout(200);
  check("Escape changes nothing", (await label()) === before && (await status())?.permissionMode === "default", await label());
  await pick("Bypass permissions");
  await sheet.locator("input").check();
  await yes.click();
  check("on: the chip says so", await until(async () => /Bypass/.test(await label()), 3000), await label());
  check("and the running chat has it", await until(async () => (await status())?.permissionMode === "bypassPermissions", 5000), JSON.stringify(await status()));

  const box = 'textarea[aria-label="Message"]';
  const say = async (t) => {
    await win.fill(box, t);
    await win.press(box, "Enter");
  };
  await say("Use the Bash tool to run exactly this, then say done: node -e \"require('fs').writeFileSync('one.txt','1')\"");
  let carded = false;
  await until(async () => {
    carded ||= !!(await status())?.permission;
    return carded || fs.existsSync(path.join(scratch, "one.txt"));
  });
  check("a command runs with no card", !carded && fs.existsSync(path.join(scratch, "one.txt")), JSON.stringify(await status()));
  await idle();
  await win.waitForTimeout(400);
  await win.screenshot({ path: path.join(out, "bypass-on.png") });
  await pick("Ask first");
  check("back to Ask first with no question", await until(async () => (await status())?.permissionMode === "default", 5000));
  await say("Use the Bash tool to run exactly this, then say done: node -e \"require('fs').writeFileSync('two.txt','2')\"");
  const p = await until(async () => (await status())?.permission);
  check("and it asks again", !!p && !fs.existsSync(path.join(scratch, "two.txt")), JSON.stringify(await status()));
  if (p) await win.evaluate((r) => window.conversations.chat.respond(r, "deny"), p.requestId);
  await idle();
} finally {
  await app.close();
  collectE2eTranscripts?.(scratch);
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
