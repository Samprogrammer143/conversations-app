// The rest of your setup (Figma S4c, S4d), its Compare and its part of Settings: the real screens
// over the real code, between two pretend PCs in temp with a store in memory (test/helpers).
//   node test/e2e/setup-rest.e2e.mjs [--shots <folder>]
// With "app": Settings > Sync & folders in the built app's sandbox, where there is no store yet.
import { build } from "esbuild";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const shots = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1] : null;
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  (${String(detail).slice(0, 700)})` : ""}`);
  if (!ok) failed++;
};
const shot = async (win, name) => {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  for (const colorScheme of ["light", "dark"]) {
    await win.emulateMedia({ colorScheme });
    await win.waitForTimeout(250);
    await win.screenshot({ path: path.join(shots, `${name}-${colorScheme}.png`) });
  }
  await win.emulateMedia({ colorScheme: "light" });
};

if (process.argv.includes("app")) {
  const { launchEnv } = await import("../../scripts/dev-sandbox.mjs");
  const app = await electron.launch({ args: [root], cwd: root, env: launchEnv({}), colorScheme: "light", timeout: 60_000 });
  try {
    const win = await app.firstWindow();
    await win.waitForLoadState();
    const [settings] = await Promise.all([app.waitForEvent("window", { timeout: 30_000 }), win.evaluate(() => window.conversations.app.showSettings("setup"))]);
    // (The shared test profile may have a store by now, from a test before this one.)
    const empty = settings.getByText("Your other PCs haven’t put anything here yet.");
    await empty.or(settings.getByText("Everything your other PCs have is here.")).waitFor({ timeout: 20_000 });
    const store = !(await empty.count());
    check("Settings > Sync & folders says there is nothing yet", true);
    check(store ? "and can share, with a store" : "and can’t share without a store", (await settings.getByRole("switch", { name: /Claude’s skills/ }).isDisabled()) === !store);
    await shot(settings, "settings-app");
  } catch (e) {
    check("Settings > Sync & folders opens", false, e.message);
  }
  await app.close();
  process.exit(failed ? 1 : 0);
}

const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "setup-rest-e2e-")));
const out = path.join(dir, "out");
const common = { absWorkingDir: root, bundle: true, logLevel: "error" };
await Promise.all([
  build({ ...common, entryPoints: ["test/helpers/rest-window.ts"], outfile: path.join(out, "main.mjs"), platform: "node", format: "esm", target: "node24", external: ["electron"], banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" } }),
  build({ ...common, entryPoints: ["src/preload/preload.ts"], outfile: path.join(out, "preload.cjs"), platform: "node", format: "cjs", external: ["electron"] }),
  build({ ...common, entryPoints: ["test/helpers/rest-screens.tsx"], outfile: path.join(out, "page.js"), format: "esm", jsx: "automatic", define: { "process.env.NODE_ENV": '"development"' }, loader: { ".ttf": "file", ".woff2": "file", ".png": "file", ".svg": "file" } }),
]);
fs.writeFileSync(path.join(out, "index.html"), fs.readFileSync(path.join(root, "src/renderer/index.html"), "utf8").replace("</head>", '<link rel="stylesheet" href="./page.css" /></head>').replace("./main.tsx", "./page.js"));
fs.writeFileSync(path.join(out, "package.json"), '{"type":"module","main":"main.mjs"}');

const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|CODEX_|CONVERSATIONS_|ELECTRON_RUN)/i.test(k)));
const app = await electron.launch({ args: [out], cwd: out, env: { ...clean, REST_E2E_OUT: out, REST_E2E_ROOT: path.join(dir, "pcs") }, colorScheme: "light", timeout: 60_000 });
const win = await app.firstWindow();
const errors = [];
win.on("console", (m) => m.type() === "error" && errors.push(m.text()));
win.on("pageerror", (e) => errors.push(e.message));
const go = (hash) => win.evaluate((h) => (location.hash = h), hash);
const rows = () => win.locator(".check-row").evaluateAll((l) => l.map((r) => `${r.querySelector(".t1").textContent} / ${r.querySelector(".t2").textContent}${r.querySelector("button.btn") ? ` [${r.querySelector("button.btn").textContent}]` : ""}`));
const press = (name) => win.getByRole("button", { name, exact: true }).click({ timeout: 10_000 });
const heading = (t) => win.getByRole("heading", { name: t }).waitFor({ timeout: 10_000 });
const here = () => app.evaluate(() => globalThis.t.here());
const same = (name, a, b) => check(name, JSON.stringify(a) === JSON.stringify(b), JSON.stringify(a));
const size = () => win.evaluate(() => document.querySelector(".fitted").offsetHeight);

try {
  // An up-to-date PC with older pieces: S4d.
  await go("#setup");
  await win.getByText("4 are older copies here").waitFor({ timeout: 15_000 });
  check("older copies are said before anything is pressed", (await win.locator(".foot").textContent()).startsWith("The older copies here are kept."));
  check("and nothing has changed yet", (await here()).notes === "# notes");
  await press("Bring them");
  await heading("Some of it is already here");
  same("S4d says what Figma does", await rows(), [
    "4 were older copies / Brought up to date. The old ones are kept.",
    "web has changes GitHub doesn’t / Left exactly as it is on this PC",
    "Another folder is called api / Yours will be “api 2” [Change…]",
    "The reddit-post skill is different / This PC’s is kept until you choose [Compare]",
  ]);
  check("S4d is as high as in Figma (619)", Math.abs((await size()) - 619) <= 2, await size());
  await shot(win, "s4d");
  check("they were brought up to date", (await here()).notes === "# notes\nNewer.");
  check("a key arrives whole, and isn’t in the page", (await here()).config.mcpServers.Postgres.env.DATABASE_KEY.startsWith("sk-proj") && !(await win.content()).includes("sk-proj"));

  const compare = win.getByRole("button", { name: /^Compare/ });
  await compare.click();
  await win.getByRole("dialog").getByRole("button", { name: "Keep this PC’s" }).waitFor();
  await shot(win, "compare");
  await win.keyboard.press("Tab");
  await win.keyboard.press("Shift+Tab");
  check("the keyboard stays in Compare", await win.evaluate(() => !!document.activeElement.closest(".s-dialog")));
  await win.keyboard.press("Escape");
  await win.getByRole("dialog").waitFor({ state: "detached" });
  check("Escape decides nothing", /Long titles/.test((await here()).reddit) && (await compare.count()) === 1);
  await compare.click();
  await press("Use Home PC’s");
  await win.getByRole("dialog").waitFor({ state: "detached" });
  check("Use the other one: it's here", /Short titles/.test((await here()).reddit));

  // In Settings: undo, bring one, leave one out.
  await go("#settings");
  await win.getByText("Last brought").waitFor();
  await press("Undo");
  await win.getByRole("status").filter({ hasText: "Undone." }).waitFor();
  check("Undo puts this PC’s own back", /Long titles/.test((await here()).reddit));
  await win.getByRole("button", { name: "Undo", exact: true }).click();
  await win.getByRole("status").filter({ hasText: "Undone." }).waitFor();
  await win.getByRole("button", { name: "Bring Linear" }).waitFor();
  await shot(win, "settings");
  await press("Bring Linear");
  await win.getByText("Linear is here now.").waitFor();
  check("only that one came", JSON.stringify(Object.keys((await here()).config.mcpServers ?? {})) === '["Linear"]', JSON.stringify((await here()).config));
  await win.getByRole("button", { name: /: Notion$/ }).click();
  await win.getByText("Not on this PC, as you chose").waitFor();
  check("what you leave out stays out of the list", (await win.getByRole("button", { name: /: Notion$/ }).count()) === 0);
  await win.getByRole("button", { name: "Undo", exact: true }).click();
  await win.getByRole("status").filter({ hasText: "Undone." }).waitFor();

  // A new PC: S4c.
  await app.evaluate(() => globalThis.t.fresh());
  await go("#setup-new");
  await win.getByText("Playwright, Postgres").waitFor();
  const list = await rows();
  same("S4c says what Figma does", list, [
    "Linear, Notion / Ready after you sign in Details [Sign in]",
    "Playwright, Postgres / Pigeon installs what they need. Keys come locked. Details",
    "Figma desktop / Needs the Figma app on this PC Details [Get it]",
    "10 skills and 3 commands / a11y, brand, captions, deploy-check, emails, figures, notes, plan, reddit-post, release, check, ship, tidy.",
    "Claude’s memory / What it has learned about web",
    "3 .env files / For web and api. They come locked, like your passwords.",
  ]);
  check("S4c is as high as in Figma (711)", Math.abs((await size()) - 711) <= 2, await size());
  await shot(win, "s4c");
  await win.getByRole("button", { name: /^Details: Playwright/ }).click();
  await win.getByText("Playwright: Runs npx", { exact: false }).waitFor();
  await shot(win, "s4c-details");
  await win.getByRole("button", { name: /^Hide details: Playwright/ }).click();
  await win.getByRole("button", { name: /^Get it/ }).click();
  check("Get it opens the maker’s page", JSON.stringify(await app.evaluate(() => globalThis.t.opened)) === '["https://www.figma.com/downloads/"]');
  await press("Choose…");
  await heading("What should come?");
  check("nothing is on until you turn it on", (await win.getByRole("switch", { checked: true }).count()) === 0);
  await press("Back");
  check("and going back without choosing leaves all of it", (await rows())[0].startsWith("Linear, Notion"));
  await press("Choose…");
  await press("Turn all on");
  await win.getByRole("switch", { name: "Notion" }).click();
  await win.getByRole("switch", { name: "Notion", checked: false }).waitFor();
  await shot(win, "choose");
  await press("Back");
  same("what is off is out of the rows", (await rows())[0], "Linear / Ready after you sign in Details [Sign in]");
  await win.getByRole("button", { name: /^Sign in/ }).click();
  await win.waitForFunction(() => !/Linear/.test(document.querySelector(".checklist").textContent));
  check("Sign in brings it first, then signs in", (await app.evaluate(() => globalThis.t.signedIn.length)) === 1 && !!(await here()).config.mcpServers.Linear);
  await press("Bring them");
  await heading("Some of it is already here");
  const got = Object.keys((await here()).config.mcpServers);
  check("the rest comes, without what was off", got.includes("Playwright") && !got.includes("Notion"), got);
  await press("Undo");
  await heading("The rest of your setup");
  check("Undo takes them away again", !(await here()).config.mcpServers.Playwright);
  await press("Not now");
  await heading("#done-later");
  check("Not now puts it off", true);

  // Home PC is half way: said, and looked at again by itself.
  await app.evaluate(() => globalThis.t.sending(30));
  await go("#setup-more");
  await win.getByText("More is still coming").waitFor();
  await shot(win, "s4c-more");
  await app.evaluate(() => globalThis.t.sending(0));
  await win.getByText("More is still coming").waitFor({ state: "detached", timeout: 15_000 });
  check("a part is said to be one, until the rest is there", (await rows()).length > 1);

  await app.evaluate(() => globalThis.t.off("offline"));
  await go("#alone");
  await win.getByText("There’s no connection right now.", { exact: false }).waitFor();
  await shot(win, "offline");
  await press("Continue");
  await heading("#done-later");
  check("without a connection you can go on", true);
  check("nothing went wrong in the page", errors.length === 0, errors.join(" | "));
} catch (e) {
  check("goes through", false, `${e.message}\n${await win.locator("body").innerText().catch(() => "")}`);
  await shot(win, "stopped").catch(() => {});
}
await app.close();
fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
process.exit(failed ? 1 : 0);
