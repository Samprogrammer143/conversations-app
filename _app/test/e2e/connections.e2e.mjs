// End-to-end: Settings > Connections > Apps (Figma C1 to C9, D4), in the sandbox, against a made-up
// app and a made-up registry on this PC: the list, a search, connecting one by its address with a
// sign-in, who may use it, what it can do, and taking it off again.
//   node test/e2e/connections.e2e.mjs [shots dir]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { launchEnv, sandboxEnv } from "../../scripts/dev-sandbox.mjs";
import { fakeWeb } from "../helpers/fake-mcp-web.mjs";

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
const dirs = [path.join(sandboxEnv.CONVERSATIONS_DATA_DIR, "connections"), path.join(sandboxEnv.CLAUDE_SYNC_HOME, "repo", "_shared", "percy", "connections"), path.join(sandboxEnv.CONVERSATIONS_DATA_DIR, "mcp-hub.json")];
const clean = () => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true }));
clean();
const remote = (url, headers) => [{ type: "streamable-http", url, ...(headers ? { headers } : {}) }];
const web = await fakeWeb({
  servers: [
    { name: "example.notesapp/mcp", title: "NotesApp", description: "Your notes", remotes: remote("https://mcp.notesapp.example/mcp") },
    { name: "example.toolmaker/notes", title: "Notes for teams", description: "Notes", remotes: remote("https://mcp.toolmaker.example/mcp") },
    { name: "io.github.someone/notes-keyed", title: "Notes reports", description: "Reports", remotes: remote("https://mcp.someone.example/mcp", [{ name: "Authorization", isRequired: true, isSecret: true }]) },
  ],
});
// (None of your own servers: Claude Code's settings are an empty folder's.)
const claudeDir = fs.mkdtempSync(path.join(os.tmpdir(), "connections-e2e-"));
const held = (list) => {
  fs.mkdirSync(dirs[0], { recursive: true });
  // (As the accounts last said: they aren't asked again for a minute.)
  fs.writeFileSync(path.join(dirs[0], "accounts.json"), JSON.stringify({ at: Date.now() + 10 * 60_000, held: list }));
};
const start = async () => {
  const app = await electron.launch({ args: [root], cwd: root, env: launchEnv({ CLAUDE_CONFIG_DIR: claudeDir, CONVERSATIONS_TEST_HELLO: "verified", CONVERSATIONS_TEST_PERCY: "1", CONVERSATIONS_TEST_REGISTRY: `${web.origin}/registry` }), colorScheme: "light", timeout: 60_000 });
  await app.firstWindow();
  const win = await until(() => app.windows().find((w) => /index\.html/.test(w.url()) && !w.url().includes("/pet/")), 20_000);
  const opened = app.waitForEvent("window");
  await win.evaluate(() => window.conversations.app.showSettings("connections"));
  const st = await opened;
  st.setDefaultTimeout(8000);
  await (await app.browserWindow(st)).evaluate((b) => b.setContentSize(860, 1000));
  return { app, win, st };
};
const errors = [];
let { app, win, st } = {};
try {
  held([]);
  ({ app, win, st } = await start());
  const row = (name) => st.locator(".s-body .s-row", { hasText: name }).first();
  const shot = async (name) => out && (await st.waitForTimeout(300), await st.screenshot({ path: path.join(out, `${name}.png`) }));
  const mine = () => st.evaluate(() => window.conversations.connections.list());

  // ---- nothing connected yet
  await st.getByText("Popular apps").waitFor();
  await until(async () => (await st.getByRole("button", { name: /^Connect / }).count()) > 3);
  check("with nothing connected, the popular ones are offered", (await st.getByRole("button", { name: /^Connect / }).count()) > 3 && !(await st.getByText("Add app").count()));
  await shot("D4-none");
  await app.close();

  held([{ via: "claude", name: "Gmail", state: "on", account: true }, { via: "claude", name: "Google Calendar", state: "sign-in", account: true }]);
  ({ app, win, st } = await start());
  for (const w of [st, win]) (w.on("pageerror", (e) => errors.push(e.message)), w.on("console", (m) => m.type() === "error" && errors.push(m.text())));
  await row("Gmail").waitFor();
  check("what an account of yours holds is in the list like any other", (await row("Gmail").innerText()).includes("Connected"));
  check("one whose sign-in has ended is at the top, with the button for it", !!(await st.getByRole("button", { name: "Sign in to Google Calendar" }).count()));
  check("which way an app is reached is never said", !/through|claude\.ai|account of yours/i.test(await row("Gmail").innerText()));
  await shot("C1-connections");

  // ---- looking for one
  await st.getByRole("button", { name: "Add app" }).click();
  const box = st.getByRole("dialog");
  await box.getByText("Popular").waitFor();
  check("those you have aren't suggested", !(await box.getByText("Gmail", { exact: true }).count()));
  check("five are", (await box.getByRole("button", { name: /^Connect / }).count()) === 5);
  await shot("C2-add");
  await st.keyboard.type("notes");
  await box.getByText("Community").waitFor();
  check("an app's own is told apart from what somebody else made", (await box.locator(".s-group", { hasText: "Made by the app itself" }).innerText()).includes("NotesApp") && (await box.locator(".s-group", { hasText: "Community" }).innerText()).includes("By toolmaker.example"));
  check("what isn't the app's own is said not to be", (await box.innerText()).includes("not checked by Pigeon"));
  await shot("C9-search");
  await box.getByRole("button", { name: "Connect Notes reports" }).click();
  await st.getByText("Connect Notes reports").waitFor();
  check("one that needs a key asks for it, and can't go on without", await st.getByRole("dialog").getByRole("button", { name: "Connect", exact: true }).isDisabled());
  await shot("C3-key");
  await st.keyboard.press("Escape");
  await st.getByRole("dialog").waitFor({ state: "detached" });

  await st.getByRole("button", { name: "Add app" }).click();
  await st.getByRole("dialog").getByRole("button", { name: /^Connect Notion|^Connect Figma/ }).first().click();
  await st.getByRole("dialog").getByText(/Sign in once/).waitFor();
  await shot("C3-connect");
  await st.getByRole("button", { name: "Cancel" }).click();

  // ---- something else, by its address, with a sign-in of its own
  const other = async (what, name) => {
    await st.getByRole("button", { name: "Add app" }).click();
    await st.getByRole("dialog").getByText("Something else").click();
    await st.getByRole("textbox", { name: "Address or command" }).fill(what);
    await st.getByRole("textbox", { name: "Name" }).fill(name);
  };
  await other("http://example.com/mcp", "Bad");
  check("in a sheet that took another's place, the keyboard stays in it", await st.evaluate(() => !!document.activeElement.closest("[role=dialog]")));
  await st.keyboard.press("Enter");
  check("an address that isn't secure isn't taken", !!(await until(async () => (await st.getByRole("alert").innerText()).includes("https://"))));
  await shot("C8-else");
  await st.keyboard.press("Escape");
  await other(`${web.origin}/mcp`, "Kitchen notes");
  await st.keyboard.press("Enter");
  await st.getByRole("dialog").waitFor({ state: "detached" });
  const page = await until(() => app.evaluate(() => globalThis.openedSignIn));
  check("its own sign-in page opens in your browser", page?.startsWith(`${web.origin}/authorize`), page);
  check("until you signed in, it says so", (await until(async () => (await mine()).find((a) => a.title === "Kitchen notes")?.state === "sign-in")) === true);
  const done = await fetch(page);
  check("signing in there brings you back", (await done.text()).includes("Signed in to kitchen-notes"));
  check("and it is on", (await until(async () => (await mine()).find((a) => a.title === "Kitchen notes")?.state === "on")) === true, JSON.stringify(await mine()));
  await until(async () => !(await row("Kitchen notes").innerText()).includes("sign in"));

  // ---- its page
  await row("Kitchen notes").click();
  await st.getByText("Who can use it").waitFor();
  await st.getByRole("switch", { name: "Gemini can use Kitchen notes" }).click();
  check("one model can be turned off for it", (await until(async () => (await mine()).find((a) => a.title === "Kitchen notes").off.join() === "gemini")) === true);
  await shot("C5-app");
  await st.getByText("What it can do").click();
  await st.getByText("Find notes").waitFor();
  check("what it can do is listed, reading apart from changing", (await st.locator(".s-group", { hasText: "Looks things up" }).innerText()).includes("Find notes") && (await st.locator(".s-group", { hasText: "Can change things" }).innerText()).includes("Create note"));
  await shot("C5-tools");
  await st.getByRole("button", { name: /^Back/ }).click();

  // ---- it is still there after a restart, signed in
  await app.close();
  ({ app, win, st } = await start());
  for (const w of [st, win]) (w.on("pageerror", (e) => errors.push(e.message)), w.on("console", (m) => m.type() === "error" && errors.push(m.text())));
  check("after a restart it is on, without signing in again", (await until(async () => (await mine()).find((a) => a.title === "Kitchen notes")?.state === "on")) === true);
  check("no key or sign-in is written down readably", !dirs.slice(0, 1).concat(dirs[2]).some((d) => (fs.statSync(d).isDirectory() ? fs.readdirSync(d).map((f) => path.join(d, f)) : [d]).some((f) => /tok-1|ref-1/.test(fs.readFileSync(f, "utf8")))));
  if (out) {
    await st.emulateMedia({ colorScheme: "dark" });
    await row("Gmail").waitFor();
    await shot("E1-dark");
    await st.getByRole("button", { name: "Add app" }).click();
    await st.getByRole("dialog").getByText("Popular").waitFor();
    await shot("E2-dark");
    await st.keyboard.press("Escape");
    await st.emulateMedia({ colorScheme: "light" });
  }
  // ---- as it is on another PC of yours: the same list, written there
  await app.close();
  const files = [dirs[0], dirs[1]].flatMap((d) => (fs.existsSync(d) ? fs.readdirSync(d).map((f) => path.join(d, f)) : [])).filter((f) => f.endsWith(".json") && JSON.parse(fs.readFileSync(f, "utf8")).entries);
  const list = JSON.parse(fs.readFileSync(files[0], "utf8"));
  files.forEach((f) => fs.rmSync(f));
  fs.mkdirSync(dirs[1], { recursive: true });
  fs.writeFileSync(path.join(dirs[1], "Uni PC.json"), JSON.stringify({ ...list, pc: "Uni PC", name: "Uni PC" }));
  ({ app, win, st } = await start());
  for (const w of [st, win]) (w.on("pageerror", (e) => errors.push(e.message)), w.on("console", (m) => m.type() === "error" && errors.push(m.text())));
  await st.getByText("Your apps came over from Uni PC").waitFor().catch(() => {});
  check("on a new PC it says your apps came over, and there is nothing to connect again", !!(await st.getByText("Your apps came over from Uni PC").count()) && (await mine()).find((a) => a.title === "Kitchen notes")?.state === "on", JSON.stringify(await mine()));
  await shot("C10-came-over");

  await row("Kitchen notes").click();
  await st.getByText("Remove Kitchen notes").click();
  await st.getByRole("alertdialog").or(st.getByRole("dialog")).getByRole("button", { name: "Remove", exact: true }).click();
  check("removed, it is gone from the list", (await until(async () => !(await mine()).some((a) => a.title === "Kitchen notes"))) === true);
  check("and you are back at the list", !!(await until(async () => (await st.locator(".s-head").innerText()).trim() === "Connections")));

  // ---- a chat whose model needs an app
  const chat = await win.evaluate(async () => (await window.conversations.list.conversations({})).rows?.[0]?.id ?? null).catch((e) => String(e));
  await win.locator(".list .row, .conversation-row, [data-id]").first().click().catch(() => {});
  const open = await win.evaluate(() => document.querySelector(".detail .title-text")?.textContent ?? null);
  check("a chat is open to look at", !!open, JSON.stringify(chat));
  const ids = await win.evaluate(() => [...document.querySelectorAll("[data-id]")].map((e) => e.dataset.id).slice(0, 3));
  const ask = (words) => app.evaluate((_e, [id, w]) => globalThis.testAsks.ask(id, w, "claude"), [ids[0], words]);
  const said = await ask("notion");
  check("the model is told a card stands there, and to end its turn", !said.isError && /card in this chat to connect Notion/.test(said.text), said.text);
  await win.getByText("Notion isn’t connected").waitFor();
  if (out) (await (await app.browserWindow(win)).evaluate((b) => b.setContentSize(1200, 780)), await win.waitForTimeout(400), await win.screenshot({ path: path.join(out, "D2-chat.png") }));
  await win.locator(".app-ask").getByRole("button", { name: "Connect" }).click();
  await win.getByRole("dialog").getByText("Connect Notion").waitFor();
  await win.keyboard.press("Escape");
  await win.locator(".app-ask").getByRole("button", { name: "Not now" }).click();
  check("Not now puts it away", !!(await until(async () => !(await win.locator(".app-ask").count()))));
  await ask("google calendar");
  check("one whose sign-in has ended asks for that instead", !!(await until(() => win.getByText("Google Calendar needs you to sign in").count())));
  check("one you have isn't asked for", (await ask("Gmail")).isError);
  await win.locator(".app-ask").getByRole("button", { name: "Not now" }).click();

  // ---- Percy, asked for something that needs one
  await app.evaluate(() => {
    const t = globalThis.percyTest;
    // (He answers from here, with his own tools: no model.)
    t.ports.brain = { think: async (a) => (a.tools?.list.some((x) => x.name === "offer_app") ? (await a.tools.call("offer_app", { app: "Notion" }), { text: "I can’t see your Notion yet. Connect it and I’ll look.", tokens: 10 }) : { text: "All quiet.", tokens: 10 }) };
    t.ports.plans = { read: async () => [{ company: "Anthropic", usage: { at: Date.now(), plan: null, meters: [{ key: "session", label: "Current session", percent: 20, resetsAt: new Date(Date.now() + 3_600_000).toISOString() }] }, name: "max", signedIn: true }] };
  });
  win.setDefaultTimeout(8000);
  await win.locator(".percy-item").click();
  // (On already, if a test before this left him so.)
  await win.getByRole("button", { name: "Turn on Percy" }).click({ timeout: 2000 }).catch(() => {});
  const say = win.getByRole("textbox", { name: "Message Percy" });
  await say.waitFor();
  await say.fill("What’s on my launch list in Notion?");
  await say.press("Enter");
  const card = win.locator(".percy-app");
  await card.waitFor({ timeout: 20_000 }).catch(() => {});
  check("Percy's answer has a card to connect it", /Notion/.test(await card.innerText().catch(() => "")), await win.evaluate(async () => JSON.stringify((await window.conversations.percy.state())?.messages?.slice(-3))));
  if (out) (await win.waitForTimeout(500), await win.screenshot({ path: path.join(out, "D3-percy.png") }), await win.emulateMedia({ colorScheme: "dark" }), await win.waitForTimeout(300), await win.screenshot({ path: path.join(out, "D3-percy-dark.png") }), await win.emulateMedia({ colorScheme: "light" }));

  await win.evaluate(() => window.conversations.percy.set({ on: false }));

  // ---- trying it: a new chat with the words in its box
  await st.evaluate(() => window.conversations.connections.tryIt("Find my latest notes"));
  check("Try it opens a new chat with the words in its box", !!(await until(async () => (await win.locator("textarea, [contenteditable=true]").first().evaluate((e) => e.value ?? e.innerText)).includes("Find my latest notes"))));
  check("no errors in the windows", errors.length === 0, errors.join(" | "));
} catch (e) {
  check("the test ran to its end", false, e.stack);
  if (out) for (const [w, n] of [[st, "failed"], [win, "failed-main"]]) await w?.screenshot({ path: path.join(out, `${n}.png`) }).catch(() => {});
} finally {
  await app?.close().catch(() => {});
  await web.close();
  fs.rmSync(claudeDir, { recursive: true, force: true });
  clean();
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
