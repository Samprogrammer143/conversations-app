// The model menu by ability and Settings > Accounts and Chats, in the sandbox with this
// account's real model list. (Figma: "Codex (for review)" C1, C2, C7.)
//   node test/e2e/model-menu.e2e.mjs <shots dir>
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { launchEnv, sandboxEnv } from "../../scripts/dev-sandbox.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const out = path.resolve(process.argv[2] ?? path.join(root, "test-results"));
fs.mkdirSync(out, { recursive: true });
const settingsFile = path.join(sandboxEnv.CONVERSATIONS_DATA_DIR, "settings.json");
const saved = fs.readFileSync(settingsFile, "utf8");
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};

fs.writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(saved), windowMaterial: "solid", welcomed: true }));
const app = await electron.launch({ args: [root], cwd: root, env: launchEnv(), colorScheme: "light", timeout: 60_000 });
try {
  const win = await app.firstWindow();
  win.on("pageerror", (e) => console.log(`[page:error] ${e.message}`));
  await app.evaluate(({ BrowserWindow, nativeTheme }) => {
    nativeTheme.themeSource = "light";
    const w = BrowserWindow.getAllWindows()[0];
    w.unmaximize();
    w.setContentSize(1440, 900);
    w.show();
  });
  await win.waitForSelector(".row", { timeout: 30_000 });
  await win.locator(".row").first().click();
  // Claude Code's own list arrives a moment after start.
  await win.waitForTimeout(4000);

  // 1. The short menu: ability groups, each company's top three, then All models.
  await win.locator('button[aria-label="Model"]').click();
  await win.waitForSelector(".model-menu");
  const note = await win.evaluate(() => document.querySelector(".model-menu .menu-note")?.textContent ?? null);
  const short = await win.evaluate(() => [...document.querySelectorAll(".model-menu > *:not(.menu-note)")].map((e) => (e.classList.contains("menu-heading") ? `# ${e.textContent}` : e.classList.contains("menu-sep") ? "-" : e.querySelector(".text > span:first-child")?.textContent ?? e.textContent)).filter((x) => x !== "-"));
  console.log(short.join(" | "));
  const headings = short.filter((x) => x.startsWith("# "));
  check("grouped by ability, most capable first", headings[0] === "# Most capable" && headings.every((h, i, a) => i === 0 || ["# Most capable", "# Strong", "# Balanced", "# Fastest", "# Other"].indexOf(h) > ["# Most capable", "# Strong", "# Balanced", "# Fastest", "# Other"].indexOf(a[i - 1])), headings.join(", "));
  const names = short.filter((x) => !x.startsWith("# ") && x !== "All models");
  const companies = await win.evaluate(() => [...document.querySelectorAll(".model-menu .hint")].map((h) => h.textContent));
  check("three models at most per company, each company named under it", ["Anthropic", "OpenAI"].every((c) => companies.filter((x) => x === c).length <= 3) && companies.length === names.length, companies.join(", "));
  const fables = names.filter((n) => /^Fable /.test(n));
  check("only the newest Fable is in the short list", fables.length <= 1, fables.join(", "));
  check("All models comes after the models", short[short.length - 1] === "All models");
  check("with both companies there, the menu says what switching does", !companies.includes("OpenAI") || /hands this whole chat/.test(note ?? ""), note ?? "(no note)");
  await win.screenshot({ path: path.join(out, "1-model-menu.png") });

  // 2. All models: every version, a Back row, Esc goes back first.
  await win.locator(".model-menu .menu-item", { hasText: "All models" }).click();
  await win.waitForSelector('.model-menu[aria-label="All models"]');
  const all = await win.evaluate(() => [...document.querySelectorAll(".model-menu .menu-item .text")].map((e) => e.textContent));
  console.log(all.join(" | "));
  check("All models lists more than the short menu", all.length > names.length, String(all.length));
  const fableVersions = all.filter((n) => /^Fable /.test(n));
  check("newest version first within a family", fableVersions.length < 2 || fableVersions[0] === [...fableVersions].sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0], fableVersions.join(", "));
  await win.screenshot({ path: path.join(out, "2-all-models.png") });
  check("the first row has focus after the switch", await win.evaluate(() => document.activeElement?.closest(".model-menu") != null));
  await win.locator(".model-menu .menu-item", { hasText: "Back" }).click();
  await win.waitForTimeout(150);
  check("Back returns to the short list", (await win.locator('.model-menu[aria-label="Model"]').count()) === 1);
  // Esc with the message box focused, as when the menu was opened by mouse while typing.
  await win.locator(".model-menu .menu-item", { hasText: "All models" }).click();
  await win.locator('textarea[aria-label="Message"]').focus();
  await win.keyboard.press("Escape");
  await win.waitForTimeout(200);
  check("Esc goes back to the short list, even from the message box", (await win.locator('.model-menu[aria-label="Model"]').count()) === 1);
  await win.keyboard.press("Escape");
  await win.waitForTimeout(200);
  check("a second Esc closes it", (await win.locator(".model-menu").count()) === 0);
  const chipBefore = await win.locator('button[aria-label="Model"]').textContent();
  await win.locator('button[aria-label="Model"]').click();
  await win.waitForSelector(".model-menu");
  const inShort = short.includes((chipBefore ?? "").trim());
  check("the model in use is ticked exactly when it's in the short list", (await win.locator('.model-menu [aria-checked="true"]').count()) === (inShort ? 1 : 0), chipBefore ?? "");
  await win.keyboard.press("Escape");

  // 3. Settings > Accounts and Chats.
  const before = app.windows().length;
  await win.evaluate(() => window.conversations.app.showSettings("accounts"));
  for (let i = 0; i < 40 && app.windows().length === before; i++) await win.waitForTimeout(250);
  const settings = app.windows().find((w) => w !== win);
  await settings.waitForSelector(".s-body");
  await settings.waitForTimeout(1500);
  const nav = await settings.evaluate(() => [...document.querySelectorAll(".s-nav .sb-label")].map((e) => e.textContent));
  check("Settings lists Accounts, and Chats replaces Claude Code", nav.includes("Accounts") && nav.includes("Chats") && !nav.includes("Claude Code"), nav.join(", "));
  check("Accounts shows the workspace's Claude sign-in", (await settings.locator(".s-row .logo-claude").count()) >= 1);
  const action = await settings.evaluate(() => [...document.querySelectorAll(".s-row .btn")].map((b) => b.textContent));
  check("each sign-in has Sign out or Sign in…", action.length >= 1 && action.every((t) => t === "Sign out" || t === "Sign in…"), action.join(", "));
  await settings.screenshot({ path: path.join(out, "3-accounts.png") });
  await settings.locator(".s-nav .sb-label", { hasText: "About" }).click();
  await settings.waitForTimeout(800);
  check("About says what is installed", (await settings.locator(".s-label", { hasText: "Claude Code" }).count()) >= 1);
  await settings.locator(".s-nav .sb-label", { hasText: "Accounts" }).click();
  await settings.waitForTimeout(500);
  await settings.locator(".s-nav .sb-item", { hasText: "Chats" }).click();
  await settings.waitForTimeout(300);
  // Sign out asks first, in the row (the first step signs nothing out); Cancel leaves it be.
  await settings.locator(".s-nav .sb-item", { hasText: "Accounts" }).click();
  // Claude's row, by its logo (never ChatGPT's, first in the list: that would sign the real Codex out).
  const claudeRow = settings.locator(".s-row", { has: settings.locator(".logo-claude") }).first();
  await claudeRow.locator(".btn", { hasText: "Sign out" }).click();
  await settings.waitForSelector(".s-detail.s-warn");
  const warn = await settings.locator(".s-detail.s-warn").textContent();
  check("Sign out asks first, saying what it stops", /can't use Claude until you sign in again/.test(warn ?? ""), warn ?? "");
  check("for the first workspace, that the terminal is signed out too", /terminal/.test(warn ?? ""));
  await settings.screenshot({ path: path.join(out, "3b-sign-out-confirm.png") });
  await claudeRow.locator(".btn", { hasText: "Cancel" }).click();
  // ChatGPT's Sign out asks first too (only looked at, then cancelled).
  const gptRow = settings.locator(".s-row", { has: settings.locator(".logo-openai") }).first();
  if (await gptRow.locator(".btn", { hasText: "Sign out" }).count()) {
    await gptRow.locator(".btn", { hasText: "Sign out" }).click();
    const gptWarn = await gptRow.locator(".s-detail.s-warn").textContent();
    check("ChatGPT's Sign out asks first, saying Codex's app is signed out too", /can't use OpenAI's models/.test(gptWarn ?? "") && /Codex's own app/.test(gptWarn ?? ""), gptWarn ?? "");
    await gptRow.locator(".btn", { hasText: "Cancel" }).click();
  }
  check("Cancel leaves it signed in", (await settings.locator(".s-row .btn", { hasText: "Sign out" }).count()) >= 1 && (await settings.locator(".s-detail.s-warn").count()) === 0);
  await settings.locator(".s-nav .sb-item", { hasText: "Chats" }).click();
  await settings.waitForTimeout(200);
  check("Chats keeps the permission mode", (await settings.locator(".s-label", { hasText: "Ask before tools run" }).count()) === 1);
  check("and no longer lists Claude Code's version or sign-in", (await settings.locator(".s-label", { hasText: "Signed in" }).count()) === 0);
  await settings.screenshot({ path: path.join(out, "4-chats.png") });
} finally {
  await app.close();
  fs.writeFileSync(settingsFile, saved);
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
