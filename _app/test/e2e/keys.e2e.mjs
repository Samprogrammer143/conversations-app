// End-to-end: Settings > Keys (Figma K1, K2), in the sandbox (nothing of yours is touched). A key
// is added (its value never shown again), copied (Windows Hello faked as confirmed), switched
// between Only you and Chats, refused for chats under a name the app needs, imported from a .env
// file, and removed. Your clipboard is put back afterwards.
//   node test/e2e/keys.e2e.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { launchEnv } from "../../scripts/dev-sandbox.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${String(detail).slice(0, 300)})` : ""}`);
  if (!ok) failed++;
};

const VALUE = "sk-test-e2e-0000000000004f2a";
const app = await electron.launch({ args: [root], cwd: root, env: launchEnv({ CONVERSATIONS_TEST_HELLO: "verified" }), colorScheme: "light", timeout: 60_000 });
const win = await app.firstWindow();
const clipboardBefore = await app.evaluate(({ clipboard }) => clipboard.readText());
const envFile = path.join(os.tmpdir(), `keys-e2e-${Date.now()}.env`);
try {
  const opened = app.waitForEvent("window");
  await win.evaluate(() => window.conversations.app.showSettings("keys"));
  const st = await opened;
  st.on("pageerror", (e) => console.log(`[page:error] ${e.message}`));
  await st.getByRole("switch", { name: "Give keys to chats" }).waitFor();
  // The sandbox keeps its keys between runs: each run starts with none.
  await st.evaluate(async () => {
    const api = window.conversations;
    const { current } = await api.workspace.list();
    for (const k of (await api.keys.list(current)).keys) await api.keys.remove(current, k.id);
  });
  check("API keys opens straight on this workspace", (await st.locator(".sb-item[aria-current='true']", { hasText: "API keys" }).count()) === 1 && (await st.locator(".s-browser-workspace").count()) === 0);
  await (await app.browserWindow(st)).evaluate((w) => w.reload());
  await st.getByRole("switch", { name: "Give keys to chats" }).waitFor();
  check("the keys page gives keys to chats by default", (await st.getByRole("switch", { name: "Give keys to chats" }).getAttribute("aria-checked")) === "true");
  check("…and says a model can read a key chats get", (await st.getByText("A model can read a key that chats get").count()) === 1);

  // Add a key (K2).
  await st.getByRole("button", { name: /^Add a key/ }).click();
  const dialog = st.getByRole("dialog", { name: "Add a key" });
  await dialog.waitFor();
  await dialog.getByRole("textbox", { name: "Name" }).fill("9BAD");
  check("a name that can't be an environment variable is refused", (await dialog.getByRole("button", { name: "Save key" }).isDisabled()) && (await dialog.getByText("Letters, digits and _ only").count()) === 1);
  await dialog.getByRole("textbox", { name: "Name" }).fill("OPENAI_API_KEY");
  await dialog.locator('input[type="password"]').fill(VALUE);
  await dialog.getByRole("button", { name: "Save key" }).click();
  await dialog.waitFor({ state: "detached" });
  const row = st.locator(".s-row", { hasText: "OPENAI_API_KEY" });
  await row.waitFor();
  const rowText = await row.innerText();
  check("the key is listed with a hint and who gets it, never its value", /4f2a/.test(rowText) && /Chats and their tools/.test(rowText) && !rowText.includes(VALUE), rowText);
  check("the page's text never holds the value", !(await st.locator("body").innerText()).includes(VALUE));

  // Copy (Hello faked as confirmed), then Only you.
  await row.click();
  await st.getByRole("button", { name: "Copy OPENAI_API_KEY" }).click();
  await st.getByText("OPENAI_API_KEY copied").waitFor();
  check("Copy puts the value on the clipboard", (await app.evaluate(({ clipboard }) => clipboard.readText())) === VALUE);
  await st.getByRole("tablist", { name: "Who gets OPENAI_API_KEY" }).getByRole("tab", { name: "Only you" }).click();
  await st.locator(".s-row", { hasText: "OPENAI_API_KEY" }).filter({ hasText: "Only you" }).first().waitFor();
  check("switching to Only you is saved", (await st.locator(".s-row", { hasText: "OPENAI_API_KEY" }).first().innerText()).includes("Only you"));

  // A name the app needs as it is: never for chats.
  await st.getByRole("button", { name: /^Add a key/ }).click();
  await dialog.waitFor();
  await dialog.getByRole("textbox", { name: "Name" }).fill("PATH");
  await dialog.locator('input[type="password"]').fill("C:\\nothing");
  await dialog.getByRole("button", { name: "Save key" }).click();
  await dialog.getByRole("alert").waitFor();
  check("PATH can't be given to chats, and the dialog says why", /needs or sets as it is/.test(await dialog.getByRole("alert").innerText()));
  await dialog.getByRole("button", { name: "Cancel" }).click();

  // A .env file: the native file picker answered by the test.
  fs.writeFileSync(envFile, "# test\nSTRIPE_TEST_KEY=sk_test_abc123\nexport HOME=C:\\x\n");
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  }, envFile);
  await st.getByRole("button", { name: /^Import a \.env file/ }).click();
  await st.getByText(/2 keys from keys-e2e/).waitFor();
  check("a .env file's lines become keys, new ones as Only you", (await st.getByText(/The 2 new ones are Only you/).count()) === 1 && (await st.locator(".s-row", { hasText: "STRIPE_TEST_KEY" }).first().innerText()).includes("Only you"));

  // Remove, with a confirm.
  await st.locator(".s-row", { hasText: "STRIPE_TEST_KEY" }).first().click();
  await st.getByRole("button", { name: "Remove STRIPE_TEST_KEY", exact: true }).click();
  await st.getByRole("button", { name: "Remove STRIPE_TEST_KEY for good" }).click();
  await st.getByText("STRIPE_TEST_KEY removed.").waitFor();
  check("Remove asks first, then the key is gone", (await st.locator(".s-row .s-label", { hasText: "STRIPE_TEST_KEY" }).count()) === 0);
  check("Saved counts what's left", (await st.getByText("Saved · 2").count()) === 1);
  if (process.env.KEYS_SHOT) await st.screenshot({ path: process.env.KEYS_SHOT });
  await (await app.browserWindow(st)).evaluate((w) => w.close());
} catch (e) {
  check("no unexpected error", false, `${e.stack}`);
} finally {
  await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), clipboardBefore).catch(() => {});
  fs.rmSync(envFile, { force: true });
  await app.close();
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
