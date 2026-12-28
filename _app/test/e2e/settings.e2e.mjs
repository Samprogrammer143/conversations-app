// End-to-end: the Settings window's pages (Figma "Connections (for review)", rows 5 to 9), in the
// sandbox (nothing of yours is touched). Every page opens and every page behind it goes back;
// passwords and keys are added, changed, copied, given to chats and removed (Windows Hello faked as
// confirmed); sites; Percy's permissions and rules. Your clipboard is put back afterwards.
//   node test/e2e/settings.e2e.mjs [shots dir]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { launchEnv, sandboxEnv } from "../../scripts/dev-sandbox.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const out = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (out) fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  (${String(detail).slice(0, 400)})` : ""}`);
  if (!ok) failed++;
};
const until = async (fn, ms = 8000) => {
  const t0 = Date.now();
  for (;;) {
    const v = await Promise.resolve(fn()).catch(() => null);
    if (v || Date.now() - t0 > ms) return v;
    await new Promise((r) => setTimeout(r, 60));
  }
};
const percyDirs = [path.join(sandboxEnv.CONVERSATIONS_DATA_DIR, "percy"), path.join(sandboxEnv.CLAUDE_SYNC_HOME, "repo", "_shared", "percy")];
const clean = () => percyDirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true }));
clean();

const VALUE = "sk-test-e2e-0000000000004f2a";
const app = await electron.launch({ args: [root], cwd: root, env: launchEnv({ CONVERSATIONS_TEST_HELLO: "verified", CONVERSATIONS_TEST_PERCY: "1" }), colorScheme: "light", timeout: 60_000 });
await app.firstWindow();
const win = await until(() => app.windows().find((w) => /index\.html/.test(w.url()) && !w.url().includes("/pet/")), 20_000);
const clipboardBefore = await app.evaluate(({ clipboard }) => clipboard.readText());
const envFile = path.join(os.tmpdir(), `settings-e2e-${Date.now()}.env`);
const errors = [];
try {
  await until(() => app.evaluate(() => !!globalThis.percyTest?.service()));
  await app.evaluate(() => {
    const t = globalThis.percyTest;
    const usage = (left) => ({ at: Date.now(), plan: null, meters: [{ key: "session", label: "Current session", percent: 100 - left, resetsAt: new Date(Date.now() + 5400_000).toISOString() }] });
    t.ports.plans = { read: async () => [{ company: "Anthropic", usage: usage(73), name: "max", signedIn: true }, { company: "OpenAI", usage: usage(40), name: "plus", signedIn: true }, { company: "Google", usage: null, name: null, signedIn: false }] };
    t.ports.brain = { think: async () => ({ text: "Fine.", tokens: 10 }) };
    t.ports.apps = { list: async () => [{ name: "Gmail", from: "account", state: "on" }, { name: "Slack", from: "account", state: "on" }, { name: "Figma", from: "server", state: "on" }], again: async () => t.ports.apps.list(), signIn: async () => null, tools: async () => [], call: async () => ({ text: "", isError: false }) };
  });
  // (The sandbox's copy of Pigeon doesn't update itself: what the About page would hear of one that does.)
  await app.evaluate(({ ipcMain }) => {
    const b = (globalThis.betas = { on: false, running: false, normal: "0.5.99" });
    for (const [k, f] of Object.entries({ "app:autoUpdates": () => ({ on: true, available: true }), "app:betas": () => ({ ...b }), "app:setBetas": (_e, on) => ((b.on = on), { ready: on ? "0.5.101 beta 1" : null }) })) (ipcMain.removeHandler(k), ipcMain.handle(k, f));
  });
  const opened = app.waitForEvent("window");
  await win.evaluate(() => window.conversations.app.showSettings("percy/permissions"));
  const st = await opened;
  st.setDefaultTimeout(8000);
  st.on("pageerror", (e) => errors.push(e.message));
  st.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  const size = async (w, h) => (await app.browserWindow(st)).evaluate((b, [w, h]) => b.setContentSize(w, h), [w, h]);
  await size(860, 900);
  const head = () => st.locator(".s-head").innerText().then((t) => t.trim());
  const go = (name) => st.locator(".s-nav .sb-item", { hasText: name }).click();
  const back = () => st.getByRole("button", { name: /^Back/ }).click();
  const row = (name) => st.locator(".s-body .s-row", { hasText: name }).first();
  const open = async (name) => (await row(name).click(), until(async () => (await st.getByRole("button", { name: /^Back/ }).count()) === 1));
  const shot = async (name) => {
    if (!out) return;
    await st.waitForTimeout(250);
    await st.screenshot({ path: path.join(out, `${name}.png`) });
  };
  const sw = (name) => st.getByRole("switch", { name, exact: true });
  const on = async (l) => (await l.getAttribute("aria-checked")) === "true";
  const api = (fn, arg) => st.evaluate(fn, arg);

  // ---- Percy
  check("a page behind a page can be opened at once", (await until(async () => (await head()) === "Permissions")) === true, await head());
  await go("Percy");
  await sw("Percy is on").waitFor();
  check("Percy is off until you turn him on", !(await on(sw("Percy is on"))) && !(await row("Permissions").count()));
  await sw("Percy is on").click();
  await row("Permissions").waitFor();
  await shot("F1-percy");
  await open("Permissions");
  check("his permissions have a page, with its name and the way back in the header", (await head()) === "Permissions");
  await st.getByRole("radio", { name: /^Acts for you/ }).click();
  check("a level is picked with a click", !!(await until(async () => (await api(async () => (await window.conversations.percy.state()).bounds.level)) === "acts")));
  await st.getByRole("button", { name: "Add app" }).click();
  await st.getByRole("dialog").getByText("Gmail").click();
  await st.getByRole("dialog").waitFor({ state: "detached" });
  check("an app added there asks first", !!(await until(async () => (await api(async () => (await window.conversations.percy.state()).bounds.apps.Gmail)) === "look")));
  await st.getByRole("button", { name: "Add rule" }).click();
  await st.getByRole("dialog").getByRole("textbox").fill("Never touch the live site on a Friday");
  await st.keyboard.press("Enter");
  await st.getByRole("dialog").waitFor({ state: "detached" });
  await row("Never touch the live site").waitFor();
  await shot("F2-permissions");
  await row("Never touch the live site").click();
  await st.getByRole("button", { name: "Remove rule" }).click();
  check("a rule is written down there, and removed there", !!(await until(async () => (await api(async () => (await window.conversations.percy.state()).orders.length)) === 0)));
  check("a card can't be added yet, and it says so", /Coming soon/.test(await row("Add a card").innerText()));
  await st.keyboard.press("Escape");
  check("Escape goes back", (await until(async () => (await head()) === "Percy")) === true, await head());
  await open("Messages and calls");
  await shot("F3-messages");
  await st.getByRole("button", { name: "Connections" }).last().click();
  check("its link to Connections goes there", (await until(async () => (await head()) === "Connections")) === true);
  if (process.platform === "win32") {
    await go("Percy");
    await open("On the taskbar");
    await shot("F4-taskbar");
    await back();
  }

  // ---- Connections
  await go("Connections");
  await st.getByText("AI models").waitFor();
  await until(async () => !(await st.getByText("Checking…").count()), 20_000);
  await shot("C1-connections");
  const models = st.locator(".s-group", { hasText: "AI models" });
  check("the three companies are there, one row each", (await models.locator(".s-row").count()) === 3);
  if (await models.locator(".s-link", { hasText: "Claude" }).count()) {
    await open("Claude");
    await shot("F5-claude");
    check("an account's page has its plan, and whether Percy may use it", (await st.getByText("Percy may use this plan").count()) === 1);
    await back();
  }
  await st.getByRole("button", { name: "Connect Telegram" }).click();
  check("Telegram is connected in a sheet", (await st.getByRole("dialog", { name: "Connect Telegram" }).count()) === 1);
  await shot("C-telegram");
  await st.keyboard.press("Escape");
  check("Escape closes the sheet, and stays on the page", (await until(async () => !(await st.getByRole("dialog").count()))) && (await head()) === "Connections");

  // ---- Browser
  await go("Browser");
  await sw("Let models use the built-in browser").waitFor();
  await shot("G1-browser");
  await open("When they ask you");
  await shot("G2-asking");
  await sw("Let models run scripts").click();
  check("scripts ask first", (await st.getByText("Let models run scripts?").count()) === 1);
  await st.getByRole("button", { name: "Keep it off" }).click();
  check("…and stay off when you keep them off", !(await on(sw("Let models run scripts"))));
  await back();
  await open("Sites");
  await st.getByRole("button", { name: "Add site" }).click();
  await st.getByRole("dialog").getByRole("textbox").fill("shop.example.com");
  await shot("G4-add-site");
  await st.getByRole("dialog").getByRole("button", { name: "Block" }).click();
  await st.getByRole("dialog").waitFor({ state: "detached" });
  await row("shop.example.com").waitFor();
  check("a site is blocked from its sheet", /Blocked/.test(await row("shop.example.com").innerText()));
  await shot("G3-sites");
  await row("shop.example.com").getByRole("combobox").or(row("shop.example.com").getByRole("button")).first().click();
  await st.getByRole("option", { name: "Remove from the list" }).click();
  check("and taken off the list", (await until(async () => !(await st.getByText("shop.example.com").count()))) === true);

  // ---- Passwords & keys
  await api(async () => {
    const c = window.conversations;
    const { current } = await c.workspace.list();
    for (const k of (await c.keys.list(current)).keys) await c.keys.remove(current, k.id);
    for (const l of (await c.browser.passwords(current)).logins) await c.browser.forgetPassword(current, l.id);
  });
  await go("Passwords & keys");
  await st.getByRole("button", { name: "Add password" }).click();
  let d = st.getByRole("dialog", { name: "Add a password" });
  await d.getByLabel("Website").fill("not a website");
  await d.getByLabel("Password", { exact: true }).fill("hunter2-e2e");
  await d.getByRole("button", { name: "Save password" }).click();
  check("a wrong address is refused, in the sheet", /isn.t a website/.test(await d.getByRole("alert").innerText()));
  await d.getByLabel("Website").fill("docs.example.com");
  await d.getByLabel("Username").fill("alex@example.com");
  await shot("H8-add-password");
  await d.getByRole("button", { name: "Save password" }).click();
  await d.waitFor({ state: "detached" });
  await row("docs.example.com").waitFor();
  await open("docs.example.com");
  await shot("H2-password");
  check("a password's page never has the password", !(await st.locator("body").innerText()).includes("hunter2-e2e"));
  await row("Edit password").click();
  d = st.getByRole("dialog", { name: "Edit password" });
  await d.getByLabel("Username").fill("sam@example.com");
  await shot("H9-edit-password");
  await d.getByRole("button", { name: "Save", exact: true }).click();
  await d.waitFor({ state: "detached" });
  check("a username is changed, and the password kept", !!(await until(async () => /sam@example.com/.test(await st.locator(".s-body").innerText()))));
  await row("Remove password").click();
  await st.getByRole("button", { name: "Remove", exact: true }).click();
  await st.getByText("The password for docs.example.com is removed.").waitFor();
  check("removing asks, says so, and goes back", (await head()) === "Passwords & keys" && !(await st.locator(".s-row", { hasText: "docs.example.com" }).count()));

  await st.getByRole("button", { name: "Add key" }).click();
  d = st.getByRole("dialog", { name: "Add a key" });
  await d.getByLabel("Name").fill("9BAD");
  check("a name that can't be an environment variable is refused", (await d.getByRole("button", { name: "Save key" }).isDisabled()) && (await d.getByText("Letters, digits and _ only").count()) === 1);
  await d.getByLabel("Name").fill("OPENAI_API_KEY");
  await d.getByLabel("Key", { exact: true }).fill(VALUE);
  await shot("H4-add-key");
  await d.getByRole("button", { name: "Save key" }).click();
  await d.waitFor({ state: "detached" });
  await row("OPENAI_API_KEY").waitFor();
  check("a new key is only for you", /Only you/.test(await row("OPENAI_API_KEY").innerText()));
  await open("OPENAI_API_KEY");
  check("its page has a hint, never the value", /4f2a/.test(await st.locator(".s-body").innerText()) && !(await st.locator("body").innerText()).includes(VALUE));
  await st.getByRole("button", { name: "Copy", exact: true }).click();
  await st.getByText("Copied.").waitFor();
  check("Copy puts the value on the clipboard", (await app.evaluate(({ clipboard }) => clipboard.readText())) === VALUE);
  await sw("Chats can use it").click();
  await st.getByRole("button", { name: "Give to chats" }).click();
  check("chats get it after you say so", !!(await until(() => on(sw("Chats can use it")))));
  await shot("H3-key");
  await back();
  await st.getByRole("button", { name: "Add key" }).click();
  await d.getByLabel("Name").fill("PATH");
  await d.getByLabel("Key", { exact: true }).fill("C:\\nothing");
  await d.getByRole("switch", { name: "Chats can use it" }).click();
  await d.getByRole("button", { name: "Save key" }).click();
  await d.getByRole("alert").waitFor();
  check("PATH can't be given to chats, and the sheet says why", /needs or sets as it is/.test(await d.getByRole("alert").innerText()));
  await d.getByRole("button", { name: "Cancel" }).click();
  await open("Import, export and reset");
  fs.writeFileSync(envFile, "# test\nSTRIPE_TEST_KEY=sk_test_abc123\nexport HOME=C:\\x\n");
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  }, envFile);
  await row("Import a .env file").click();
  await st.getByText(/2 keys from settings-e2e/).waitFor();
  await shot("H5-more");
  await row("Import passwords").click();
  await st.getByRole("dialog", { name: "Import passwords" }).waitFor();
  await shot("H6-import");
  await st.keyboard.press("Escape");
  await st.getByRole("dialog").waitFor({ state: "detached" });
  await back();
  await st.getByRole("searchbox").fill("stripe");
  check("the search finds a key among them all", (await st.locator(".s-body .s-link").count()) === 1);
  await st.getByRole("searchbox").fill("");
  for (let i = 0; i < 6; i++) await api(async (i) => { const c = window.conversations; const { current } = await c.workspace.list(); await c.browser.savePassword(current, { website: `site${i}.example.com`, username: "alex@example.com", password: "x" }); }, i);
  await go("General");
  await go("Passwords & keys");
  await row("See all 6").waitFor();
  await shot("H1-passwords");
  await open("See all 6");
  check("all of them have a page of their own", (await st.locator(".s-body .s-link").count()) === 6);
  await shot("H7-all");
  await back();

  // ---- PCs & phones
  await go("PCs & phones");
  await st.getByText("To add one, install Pigeon there").waitFor();
  await until(async () => (await st.getByText("Recovery phrase").count()) || (await st.getByText("doesn’t have your passwords").count()));
  await shot("I1-devices");
  check("this PC is in the list", (await st.getByText("This PC", { exact: true }).count()) === 1);
  await st.locator(".s-link", { has: st.getByText("This PC", { exact: true }) }).click();
  await until(async () => (await head()) !== "PCs & phones");
  await shot("I2-pc");
  check("this PC can't take itself off", !(await st.getByText("Remove this PC").count()));
  await back();
  if (await row("Recovery phrase").count()) {
    await row("Recovery phrase").click();
    const sure = st.getByRole("button", { name: "Make a new one" });
    if (await sure.count()) await sure.click();
    await st.getByRole("dialog", { name: "Write these 12 words down" }).locator("li").nth(11).waitFor();
    await shot("I5-phrase");
    await st.getByRole("button", { name: "Later" }).click();
  }

  // ---- the rest opens, light and dark
  for (const [name, title] of [["General"], ["Shortcuts"], ["About"], ["People"], ["Chats"], ["Sync & folders"]]) {
    await go(name);
    check(`${name} opens`, (await head()) === (title ?? name));
  }
  await go("About");
  await shot("J1-about");
  await sw("Beta versions").click();
  await shot("J2-beta");
  await st.getByRole("button", { name: "Cancel" }).click();
  check("beta versions ask first", !(await on(sw("Beta versions"))));
  await sw("Beta versions").click();
  await st.getByRole("button", { name: "Get beta versions" }).click();
  await st.getByText("Version 0.5.101 beta 1 is ready.").waitFor();
  await shot("J3-beta-on");
  check("then the beta is ready to load", (await on(sw("Beta versions"))) && (await st.getByRole("button", { name: "Restart" }).count()) === 1);
  await sw("Beta versions").click();
  check("and turning them off asks nothing", !!(await until(async () => !(await on(sw("Beta versions"))))));
  for (const [old, now] of [["accounts", "Connections"], ["setup", "Sync & folders"], ["keys", "Passwords & keys"], ["security", "PCs & phones"], ["percy/permissions", "Permissions"]]) {
    await win.evaluate((s) => window.conversations.app.showSettings(s), old);
    check(`a link to "${old}" opens ${now}`, !!(await until(async () => (await head()) === now)), await head());
  }
  await st.emulateMedia({ colorScheme: "dark" });
  await shot("dark-permissions");
  for (const p of ["Percy", "Connections", "Browser", "Passwords & keys", "PCs & phones"]) {
    await go(p);
    await st.waitForTimeout(500);
    await shot(`dark-${p.replace(/\W+/g, "-").toLowerCase()}`);
  }
  await size(720, 520);
  await go("Percy");
  await open("Permissions");
  check("nothing runs over the side in the smallest window", await st.evaluate(() => document.querySelector(".s-main").scrollWidth <= document.querySelector(".s-main").clientWidth));
  await shot("small-permissions");
  check("no errors on any page", !errors.length, errors.join("\n"));
} catch (e) {
  check("no unexpected error", false, `${e.stack}\n${errors.join("\n")}`);
} finally {
  await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), clipboardBefore).catch(() => {});
  fs.rmSync(envFile, { force: true });
  await app.close();
  clean();
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
