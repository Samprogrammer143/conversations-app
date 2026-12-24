// End-to-end: the screens of your own server (Figma "Your own server", V1 to V7), clicked through
// against the throwaway SSH machine of server.e2e.mjs.
//
//   node test/e2e/server-ui.e2e.mjs <wsl distro> <screenshot folder>
import { machine } from "../helpers/ssh-machine.mjs";

const { m, check, zz, until, there, start, close, call, status, texts, servers, done, asked, down, up, shot, password, finish } = machine("server-ui.e2e.mjs");
const sheet = () => m.win.locator(".server-sheet").last();
const title = (t, ms = 15_000) => sheet().getByRole("heading", { name: t }).waitFor({ timeout: ms }).then(() => true, () => false);
const press = (name) => sheet().getByRole("button", { name, exact: true }).click();
const see = (l, ms = 10_000) => l.waitFor({ timeout: ms }).then(() => true, () => false);
const row = () => m.win.locator(".sidebar .sb-item", { hasText: "cloud-worker" });
const opened = () => m.app.evaluate(() => globalThis.opened);

try {
  // (Its key for the pretend API counts as signed in: put back once the sign-ins were looked at.)
  there("mv ~/.claude/settings.json ~/key.json");
  await start();
  // V1: Connect a server.
  await m.win.getByRole("button", { name: "Connect a server" }).click();
  check("V1: the + beside Devices opens Connect a server", await title("Connect a server"));
  const primary = sheet().locator("button[type=submit]");
  check("V1: Connect waits for an address", await primary.isDisabled());
  await sheet().getByLabel("Address").fill("sam@127.0.0.1 -p 2222");
  await sheet().getByLabel("Name").fill("cloud-worker");
  await shot("v1");
  await sheet().getByRole("tab", { name: "Password" }).click();
  check("V1b: Connect waits for the password", await primary.isDisabled());
  await sheet().getByLabel("Password", { exact: true }).fill("not-the-one");
  await shot("v1b");
  await primary.click();
  // V2: is this your server?
  check("V2: a server never seen before shows its fingerprint", (await title("Is this your server?")) && /SHA256:/.test(await sheet().innerText()), await m.win.locator(".scrim").allInnerTexts());
  const real = there("ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub", "root").match(/SHA256:\S+/)[0];
  check("V2: it is the server's own", (await sheet().innerText()).includes(real), await sheet().innerText());
  await shot("v2");
  await press("Yes, connect");
  check("a wrong password says so, on the form", (await title("Connect a server", 20_000)) && (await see(sheet().getByRole("alert"))) && /didn.t let you in/.test(await sheet().getByRole("alert").innerText()), await sheet().innerText());
  await shot("v1b-wrong");
  await new Promise((r) => setTimeout(r, 300)); // (the form has just come back, with the cursor in its first box)
  await sheet().getByLabel("Password", { exact: true }).fill(password);
  await sheet().locator("button[type=submit]").click();
  // V3: setting up.
  check("V3: connected, its set-up opens", await title("Setting up cloud-worker", 60_000), await m.win.locator(".scrim").allInnerTexts());
  await zz(300);
  await shot("v3-early");
  const signIn = (n) => sheet().getByRole("button", { name: `Sign in to ${n}`, exact: true });
  check("V3: everything is installed", await until(async () => (await sheet().locator('.server-step[data-state="done"]').count()) >= 3, 180_000), await sheet().innerText());
  await until(async () => (await servers())[0].setup.signedIn, 30_000);
  await zz(300);
  check("V3: says what the server is", /Ubuntu [\d.]+.*, as sam/.test(await sheet().innerText()), await sheet().innerText());
  await shot("v3");
  // Signing in to Codex: a code shown here.
  await signIn("Codex").click();
  check("Codex: its code shows, its page opened", (await see(sheet().getByText("ABCD-12345"), 20_000)) && (await opened()).includes("https://auth.openai.com/codex/device"), `${await sheet().innerText()} ${await opened()}`);
  await shot("signin-codex");
  there("touch ~/fakes/said-yes");
  check("Codex: signed in, back to the list", await until(async () => (await sheet().innerText()).includes("cloud-worker is ready") && !(await signIn("Codex").count()), 20_000), await sheet().innerText());
  // Gemini: a code pasted here, a wrong one first.
  await signIn("Gemini").click();
  await sheet().getByLabel("Code").fill("bad-code");
  await shot("signin-gemini");
  await press("Sign in");
  check("Gemini: a wrong code says so", (await see(sheet().getByRole("alert"), 20_000)) && /That code is wrong/.test(await sheet().innerText()), await sheet().innerText());
  await shot("signin-gemini-wrong");
  await press("Start again");
  await sheet().getByLabel("Code").fill("good-code");
  await press("Sign in");
  check("Gemini: and the right one signs in", await until(async () => !(await signIn("Gemini").count()) && (await sheet().innerText()).includes("cloud-worker is ready"), 20_000), await sheet().innerText());
  // Claude: the real program's own page. Never finished here.
  await signIn("Claude").click();
  check("Claude: its real sign-in page would open", (await see(sheet().getByLabel("Code"), 40_000)) && (await opened()).some((u) => /^https:\/\/(claude\.ai|claude\.com|platform\.claude\.com)\//.test(u)), `${await sheet().innerText()} ${await opened()}`);
  await shot("signin-claude");
  await press("Cancel");
  there("mv ~/key.json ~/.claude/settings.json");
  await zz(200);
  await shot("v3-ready");
  // V4: a folder.
  await press("Open a folder…");
  check("V4: Open a folder shows the home folder", (await title("Open a folder on cloud-worker")) && (await see(sheet().getByRole("option", { name: "code" }))), await sheet().innerText());
  await sheet().getByRole("option", { name: "code" }).dblclick();
  check("V4: a double-click looks inside", await see(sheet().getByRole("option", { name: "api" })), await sheet().innerText());
  await sheet().getByRole("option", { name: "api" }).click();
  check("V4: a click chooses it", (await sheet().getByLabel("Folder", { exact: true }).inputValue()) === "/home/sam/code/api");
  await shot("v4");
  await sheet().getByLabel("Folder", { exact: true }).fill("/nowhere");
  await sheet().getByLabel("Folder", { exact: true }).press("Enter");
  check("V4: a folder that isn't there says so", (await see(sheet().getByRole("alert"))) && /no folder there/i.test(await sheet().innerText()), await sheet().innerText());
  await sheet().getByLabel("Folder", { exact: true }).fill("~/code/api");
  await sheet().getByLabel("Folder", { exact: true }).press("Enter");
  await until(async () => (await sheet().getByLabel("Folder", { exact: true }).inputValue()) === "/home/sam/code/api");
  await press("Open");
  check("a new chat is ready in it", await see(m.win.getByText("Chats you start here stay together, and work with the files in ~/code/api on cloud-worker.")), await m.win.locator(".detail").innerText());
  await zz(300);
  await shot("v4-ready");
  // V5: a chat there.
  const box = m.win.locator(".composer textarea");
  await call(() => window.conversations.settings.set({ defaultPermissionMode: "default" }).catch(() => {}));
  await box.fill("Make the file");
  await box.press("Enter");
  check("V6: its question shows, with where it runs", (await see(m.win.locator(".permission"), 30_000)) && /in api\s*·\s*cloud-worker/.test(await m.win.locator(".permission").innerText()), await m.win.locator(".detail").innerText());
  const listed = m.win.locator(".row", { hasText: "cloud-worker" }).first();
  check("V5: its row says the server and folder", (await see(listed)) && /cloud-worker\s*·\s*api/.test(await listed.innerText()), await m.win.locator(".list-col").innerText().catch((e) => e.message));
  check("V5: its title too", /^cloud-worker\s*·\s*api\s*·\s*1 prompt/.test(await m.win.locator(".detail-title .t2").innerText()), await m.win.locator(".detail-title .t2").innerText());
  await shot("v5");
  await m.win.locator(".permission [data-allow]").click();
  const id = await listed.getAttribute("data-id");
  await done(id);
  // V7 and V6: the server can't be reached for over a minute, in the middle of an answer.
  await box.fill("slow please");
  await box.press("Enter");
  await until(async () => ["writing", "thinking"].includes((await status(id))?.state));
  await zz(700);
  down();
  const t0 = Date.now();
  await zz(1500);
  check("V7: nothing is said of a short break", !(await m.win.locator(".server-banner").count()));
  check("V7: then it is", await see(m.win.getByText("Can’t reach cloud-worker"), 12_000), await m.win.locator(".composer-wrap").innerText());
  check("V7: Offline in the sidebar", /Offline/.test(await row().innerText()), await row().innerText());
  await shot("v7");
  await m.win.getByRole("button", { name: "Try now" }).click();
  await zz(1500);
  check("V7: Try now, still not there: it goes on trying", await see(m.win.getByText("Can’t reach cloud-worker")));
  await zz(Math.max(0, 63_000 - (Date.now() - t0)));
  up();
  check("V7: back by itself, the line is gone", await until(async () => !(await m.win.locator(".server-banner").count()) && /Server/.test(await row().innerText()), 25_000), await row().innerText());
  check("V6: the answer went on meanwhile, and says so", await see(m.win.getByText(/^This PC was away for \d+ min\. Claude carried on\.$/)), JSON.stringify((await status(id))?.away) + (await texts(id)).slice(-600));
  await done(id);
  await zz(300);
  await shot("v6");
  // The menu, and out of Pigeon.
  await row().click({ button: "right" });
  await see(m.win.getByRole("menu", { name: "cloud-worker" }));
  await shot("menu");
  await m.win.getByRole("menuitem", { name: "Remove…" }).click();
  await zz(200);
  await shot("remove");
  await m.win.getByRole("button", { name: "Remove", exact: true }).click();
  check("removed: its chat says so", await see(m.win.getByText("cloud-worker is no longer in Pigeon", { exact: true }).last()));
  check("removed: not in the sidebar's devices", await until(async () => (await servers()).length === 0));
  await call((id) => window.conversations.list.detail(id), id);
  await shot("removed");
  // Connected again from the chat's own line: the same chat goes on, without a restart.
  await m.win.getByRole("button", { name: "Connect it" }).click();
  await title("Connect a server");
  await sheet().getByLabel("Address").fill("sam@127.0.0.1 -p 2222");
  await sheet().getByRole("tab", { name: "Password" }).click();
  await sheet().getByLabel("Password", { exact: true }).fill(password);
  await sheet().locator("button[type=submit]").click();
  check("connected again: its fingerprint is asked about again", await title("Is this your server?"));
  await press("Yes, connect");
  await title("Setting up cloud-worker", 60_000);
  await press("Done").catch(() => m.win.keyboard.press("Escape"));
  check("connected again: the chat's line is gone", await until(async () => !(await m.win.locator(".server-banner").count()), 15_000), await m.win.locator(".composer-wrap").innerText());
  await box.fill("Hello there");
  await box.press("Enter");
  await until(async () => (await status(id))?.state !== "idle", 5000);
  const again = await done(id, 30_000);
  check("connected again: the old chat goes on", again?.state === "idle" && !again.error && /2 prompts|3 prompts/.test(await m.win.locator(".detail-title .t2").innerText()), `${JSON.stringify(again)} ${await m.win.locator(".detail-title .t2").innerText()}`);
  await shot("connected-again");
  await close();
  await start();
  check("started again: the chat is still listed", await see(m.win.locator(".row", { hasText: "cloud-worker" }).first()));
} catch (e) {
  await shot("crash").catch(() => {});
  check("no crash of the test", false, e.stack);
} finally {
  upAgain();
  await finish();
}

/** Leaves the machine reachable, whatever happened. */
function upAgain() {
  if (!there("pgrep -x sshd | head -1; true", "root")) up();
}
