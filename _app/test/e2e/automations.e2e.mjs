// End-to-end: automations (Figma A1/A2) with a real model (Claude's smallest), in a scratch
// folder. The view opens from the sidebar; the new automation sheet makes one; Run now runs it
// as a chat of its own; the run is listed to review and opens its chat; Pause and Delete work.
//   node test/e2e/automations.e2e.mjs <scratch folder> <screenshot folder>
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { collectE2eTranscripts, launchEnv } from "../../scripts/dev-sandbox.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratch = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), "automation-e2e"));
const shots = path.resolve(process.argv[3] ?? path.join(root, "test-results"));
const MODEL = process.env.E2E_CLAUDE_MODEL ?? "haiku";
fs.mkdirSync(scratch, { recursive: true });
fs.mkdirSync(shots, { recursive: true });
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${String(detail).slice(0, 300)})` : ""}`);
  if (!ok) failed++;
};

const app = await electron.launch({ args: [root], cwd: root, env: launchEnv(), colorScheme: "light", timeout: 60_000 });
const win = await app.firstWindow();
win.on("pageerror", (e) => console.log(`[page:error] ${e.message}`));
try {
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setContentSize(1440, 900);
    w.show();
  });
  await win.waitForTimeout(2500);
  const list = () => win.evaluate(() => window.conversations.automations.list());
  // Leftovers from an earlier run go first.
  for (const a of (await list()).automations) await win.evaluate((id) => window.conversations.automations.remove(id), a.id);

  // 1. The view, from the sidebar.
  await win.locator(".sb-item", { hasText: "Automations" }).click();
  await win.waitForTimeout(600);
  check("Automations opens from the sidebar", (await win.locator(".list-title .t1", { hasText: "Automations" }).count()) === 1);
  check("with nothing yet, it says what they are", /No automations yet/.test((await win.locator(".auto-rows .empty").textContent().catch(() => "")) ?? ""));

  // 2. The new automation sheet.
  await win.locator('button[aria-label="New automation"]').click();
  await win.waitForSelector(".auto-sheet");
  await win.screenshot({ path: path.join(shots, "auto-new.png") });
  const sheetText = await win.locator(".auto-sheet").textContent();
  check("the sheet has the design's settings", ["Name", "What should it do?", "When", "Model", "Project", "Runs on", "Work in its own copy", "If its limit is reached, switch models", "When it needs your OK"].every((t) => sheetText.includes(t)), sheetText.slice(0, 200));
  await win.locator(".auto-sheet .btn", { hasText: "Create" }).click();
  await win.waitForTimeout(300);
  check("it asks for a name first", /Give it a name/.test((await win.locator(".auto-err").textContent().catch(() => "")) ?? ""));
  await win.keyboard.press("Escape");
  check("Esc closes it", (await win.locator(".auto-sheet").count()) === 0);

  // 3. One made (in the scratch folder), then run now.
  const made = await win.evaluate(
    ({ scratch, model }) =>
      window.conversations.automations.create({ name: "E2E check", prompt: "Without using any tools, reply with exactly: all green", schedule: { kind: "weekdays", time: "08:00" }, model, projectId: null, folder: scratch, ownCopy: false, switchOnLimit: true, permissionMode: "plan", tellMe: "needs", paused: false }),
    { scratch, model: MODEL },
  );
  check("an automation is made", made.ok && !!made.automation, JSON.stringify(made));
  const id = made.automation.id;
  await win.waitForTimeout(800);
  await win.locator(".auto-rows .row", { hasText: "E2E check" }).click();
  await win.waitForTimeout(500);
  const sub = await win.locator(".auto-detail .detail-title .t2").textContent();
  check("its page says when it runs next, and where", /Weekdays at 08:00/.test(sub) && /next run/.test(sub), sub);
  const settingsText = await win.locator(".auto-detail .auto-card").first().textContent();
  check("its settings are listed", ["Schedule", "Model", "If its limit is reached", "Project", "Works in", "Permissions", "Tell me"].every((t) => settingsText.includes(t)), settingsText);
  await win.locator(".auto-detail .toolbar-btn", { hasText: "Run now" }).click();
  let run = null;
  const t0 = Date.now();
  while (Date.now() - t0 < 240_000) {
    const r = (await list()).runs.find((x) => x.automationId === id);
    if (r && r.state !== "running" && r.state !== "waiting") {
      run = r;
      break;
    }
    await win.waitForTimeout(1000);
  }
  check("Run now runs it as a chat, and it finishes", run?.state === "done" && !!run.conversationId, JSON.stringify(run));
  check("the run's summary is the reply's last line", /all green/i.test(run?.summary ?? ""), run?.summary);
  await win.waitForTimeout(1200);
  const listText = await win.locator(".list-col").textContent();
  check("the list has it to review", /Runs to review/.test(listText) && /1 run to review/.test(listText), listText.slice(0, 200));
  const recent = await win.locator(".auto-run").first().textContent().catch(() => "");
  check("Recent runs shows it, with Review", /Today/.test(recent) && /all green/i.test(recent) && /Review/.test(recent), recent);
  await win.screenshot({ path: path.join(shots, "auto-detail.png") });

  // 4. Review opens its chat, and it is no longer to review.
  await win.locator(".auto-run .btn", { hasText: "Review" }).first().click();
  await win.waitForTimeout(1500);
  const title = await win.locator(".detail-title .t1").textContent().catch(() => "");
  check("Review opens the run's chat", (await win.locator(".auto-detail").count()) === 0 && !!title, title);
  const after = (await list()).runs.find((x) => x.id === run?.id);
  check("and it is reviewed", after?.reviewed === true);

  // 5. Pause, then delete.
  await win.locator(".sb-item", { hasText: "Automations" }).click();
  await win.waitForTimeout(600);
  await win.locator(".auto-rows .row", { hasText: "E2E check" }).click();
  await win.locator('.auto-detail button[aria-label="More"]').click();
  await win.locator(".auto-menu .menu-item", { hasText: "Pause" }).click();
  await win.waitForTimeout(800);
  check("Pause: the list says paused", /Paused/.test((await win.locator(".auto-rows .row", { hasText: "E2E check" }).textContent()) ?? ""));
  check("and the detail has no next run", /paused/.test((await win.locator(".auto-detail .detail-title .t2").textContent()) ?? ""));
  await win.locator('.auto-detail button[aria-label="More"]').click();
  await win.locator(".auto-menu .menu-item", { hasText: "Delete" }).click();
  await win.waitForSelector(".auto-detail .copy-clash");
  check("Delete asks first, saying the chats stay", /chats it ran stay/.test((await win.locator(".auto-detail .copy-clash").textContent()) ?? ""));
  await win.locator(".auto-detail .copy-clash .btn", { hasText: "Delete" }).click();
  await win.waitForTimeout(800);
  check("deleted", !(await list()).automations.some((a) => a.id === id));
} catch (e) {
  check("no unexpected error", false, e.stack);
} finally {
  await app.close();
  collectE2eTranscripts(scratch);
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
