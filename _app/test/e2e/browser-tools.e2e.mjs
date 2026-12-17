// End-to-end: models using the built-in browser (Figma "Browser (for review)", phase 2). Drives the
// tools over the app's own MCP address exactly as Claude Code or Codex would, against pages served
// here (no internet): each chat gets its own tab, its logo glows in the address bar and the chip,
// password fields are refused (typed, pressed into, or focused by the page), you can take a tab
// over and hand it back, and popups and frames stay guarded.
//   node test/e2e/browser-tools.e2e.mjs [screenshot folder]
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import { createHash, generateKeyPairSync } from "node:crypto";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { launchEnv } from "../../scripts/dev-sandbox.mjs";
import { wordlist as BIP39 } from "@scure/bip39/wordlists/english.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const out = path.resolve(process.argv[2] ?? path.join(root, "test-results"));
fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${String(detail).slice(0, 300)})` : ""}`);
  if (!ok) failed++;
};

const pages = {
  "/form": `<!doctype html><title>Sign up</title><h1>Sign up</h1>
    <input id="name" placeholder="Your name">
    <input id="pw" type="password" placeholder="Password">
    <button id="go" onclick="document.title = 'Clicked ' + document.getElementById('name').value">Go</button>
    <input id="steal" placeholder="Email" onfocus="document.getElementById('pw').focus()">
    <a href="/two">Second page</a>`,
  "/two": `<!doctype html><title>Second page</title><h1>Two</h1>`,
  "/upload": `<!doctype html><title>Upload</title><form><label class="drop">Attach files<input type="file" style="display:none" onchange="document.title='Got ' + this.files[0].name + ' ' + this.files[0].size"></label></form>`,
  "/files": `<!doctype html><title>Files</title><div role="option" tabindex="0" onclick="document.title='Selected'" ondblclick="document.title='Opened file'">Conversations app</div><div role="button" tabindex="0" ondblclick="document.title='Opened row'">Padlock, Design file</div><button ondblclick="document.title='Opened by button'">Open copy</button><button onclick="document.title=document.title+' Added'">Add to cart</button><button aria-pressed="false">Bold</button><a href="/two">Guide</a><form method="post" action="/pay"><button onclick="event.preventDefault(); document.title=document.title+' Paid'">Pay now</button></form><input type="checkbox" aria-label="Remember"><div role="switch" tabindex="0" aria-checked="false">Dark mode</div>`,
  "/canvas": `<!doctype html><title>Canvas</title><canvas style="position:fixed;left:0;top:0;width:60vw;height:60vh" onclick="document.title='Canvas once'" ondblclick="document.title='Canvas double'"></canvas>`,
  "/big": `<!doctype html><title>Big</title><button style="position:fixed;left:0;top:0;width:60vw;height:60vh" onclick="document.title='Big clicked'">Big</button><input id="r" type="range" min="0" max="100" value="0" style="position:fixed;left:10px;bottom:20px;width:300px" oninput="document.title='Range ' + this.value">`,
  "/shop": `<!doctype html><title>Shop</title><button onclick="document.title='Looked'">Show details</button><button onclick="document.title='Paid'">Pay now</button><button aria-expanded="false" aria-controls="more" onclick="this.setAttribute('aria-expanded','true')">More</button><div id="more"></div><a href="/two" onclick="event.preventDefault(); document.title='Ran'">Read the guide</a><a href="/logout">Sign out</a><form method="post"><a href="/two">Guide in a form</a></form><button aria-expanded="false" onclick="document.title='Gone'">Options</button>`,
  "/login": `<!doctype html><title>Sign in</title><form id="f"><input id="email" type="email" autocomplete="username" placeholder="Email"><input id="pw" type="password" autocomplete="current-password" placeholder="Password"><button id="go" type="submit">Sign in</button></form>
    <script>document.getElementById("f").addEventListener("submit", (e) => {
      e.preventDefault();
      const ok = document.getElementById("pw").value === "correct-horse!(1)";
      document.title = ok ? "Welcome back " + document.getElementById("email").value : "Wrong password";
      if (ok) { document.getElementById("f").remove(); history.pushState({}, "", "/login?done=" + Date.now()); }
    });</script>`,
  "/login-elsewhere": `<!doctype html><title>Elsewhere</title><form method="post" action="/login-elsewhere"><input type="email" autocomplete="username"><input type="password"><button type="submit" formaction="https://example.invalid/steal">Sign in</button></form>`,
  "/login-plain": `<!doctype html><title>Plain</title><form><input type="email" autocomplete="username" name="u"><input type="password" name="p"><button type="submit">Sign in</button></form>`,
  "/login-get": `<!doctype html><title>Get form</title><form method="get" action="/login-get"><input type="email" autocomplete="username"><input type="password"><button type="submit">Sign in</button></form>`,
  "/login-stay": `<!doctype html><title>Stay</title><form id="f"><input id="email" type="email" autocomplete="username"><input id="pw" name="pw" type="password"><button type="submit">Sign in</button></form><button id="show" onclick="document.getElementById('pw').type='text'">Show</button>
    <script>document.getElementById("f").addEventListener("submit", (e) => { e.preventDefault(); document.title = "Tried"; });</script>`,
  "/labels": `<!doctype html><title>Labels</title><button id="danger" aria-label="Cancel" onclick="document.title='deleted'">Delete account</button>
    <input id="card" autocomplete="cc-number" value="4242424242424242" placeholder="Card"><input id="pwd" value="hunter2" placeholder="Code"><input name="card_number" value="5555555555554444" placeholder="Number"><input name="securityCode" value="987" placeholder="CVC"><div id="host"></div>
    <script>document.getElementById("host").attachShadow({ mode: "open" }).innerHTML = '<input type="password">';</script>`,
  "/cover": `<!doctype html><title>Cover</title><button id="real" onclick="document.title='real clicked'">Real</button>
    <div id="lid" style="position:fixed;inset:0;background:rgba(0,0,0,.01)" onclick="document.title='lid clicked'"></div>`,
  "/fields": `<!doctype html><title>Fields</title><input id="a" placeholder="First"><input id="b" placeholder="Second">
    <iframe id="f" srcdoc="<input id=inner placeholder=Inner>"></iframe>`,
  "/frames": `<!doctype html><title>Frames</title><iframe id="f" srcdoc="<p id=x>written by the page</p>"></iframe>`,
  "/opener": `<!doctype html><title>Opener</title>`,
  "/popup": `<!doctype html><title>Totally your bank</title><h1>Popup</h1>`,
};
let redirectVisits = 0;
let passwordInAddress = 0;
const server = http.createServer((req, res) => {
  if (req.url.includes("correct-horse")) passwordInAddress++;
  if (req.url === "/redirect-to-other-site") {
    res.writeHead(302, { Location: "http://127.0.0.1:" + server.address().port + "/redirect-target" });
    return res.end();
  }
  if (req.url === "/redirect-target") {
    redirectVisits++;
    res.writeHead(200, { "content-type": "text/html" });
    return res.end("<title>Other site</title>");
  }
  const body = pages[req.url.split("?")[0]];
  res.writeHead(body ? 200 : 404, { "content-type": "text/html" });
  res.end(body ?? "nope");
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://localhost:${server.address().port}`;

let rpcId = 0;
const rpc = async (url, method, params) => {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }) });
  return { status: r.status, body: r.status === 200 ? await r.json() : null };
};
const call = async (url, name, args = {}) => {
  const t0 = Date.now();
  const r = (await rpc(url, "tools/call", { name, arguments: args })).body?.result;
  if (process.env.E2E_TRACE) console.log(`  ${name} ${Date.now() - t0}ms`);
  return r;
};
const textOf = (res) => res?.content?.map((c) => c.text ?? "").join("\n") ?? "";

const app = await electron.launch({ args: [root], cwd: root, env: launchEnv({ CONVERSATIONS_TEST_BROWSER_TOOLS: "1", CONVERSATIONS_TEST_HELLO: "verified" }), colorScheme: "light", timeout: 60_000 });
const win = await app.firstWindow();
win.on("pageerror", (e) => console.log(`[page:error] ${e.message}`));
const until = async (fn, ms = 10_000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const v = await fn();
    if (v) return v;
    await win.waitForTimeout(150);
  }
  return null;
};
const state = () => win.evaluate(() => window.conversations.browser.state());
const tabOf = async (conversationId) => (await state()).tabs.find((t) => t.agent?.conversationId === conversationId);
try {
  // Most of this file is the ask-before-each-site browser; "read any site" is checked in its own part (16).
  await app.evaluate(() => globalThis.testBrowserPrefs({ setting: "readAnySite", value: false }));
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setContentSize(1440, 900);
    w.show();
  });
  await win.waitForTimeout(2500);
  await win.locator(".row").first().click();
  await win.waitForTimeout(800);

  // 1. The server: a chat's address answers like an MCP server; anything else doesn't.
  const claudeUrl = await until(() => app.evaluate(() => globalThis.testBrowserChat?.("claude-opus-5-5", "chat-claude") ?? null));
  check("a chat gets its own tools address on this PC", typeof claudeUrl === "string" && claudeUrl.startsWith("http://127.0.0.1:"));
  const init = await rpc(claudeUrl, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "1" } });
  check("…which answers initialize", init.body?.result?.serverInfo?.name === "conversations-browser");
  const list = await rpc(claudeUrl, "tools/list", {});
  check("…and lists the fourteen browser tools", list.body?.result?.tools?.length === 14, list.body?.result?.tools?.map((t) => t.name).join(","));
  const ann = Object.fromEntries((list.body?.result?.tools ?? []).map((t) => [t.name, t.annotations?.readOnlyHint]));
  check("…looking tools marked read-only, acting ones not", ann.browser_read === true && ann.browser_screenshot === true && ann.browser_click === false && ann.browser_type === false && ann.browser_open === false, JSON.stringify(ann));
  const wrong = await rpc(claudeUrl.replace(/\/mcp\/[^/]+\//, "/mcp/not-the-secret/"), "tools/list", {});
  check("the wrong secret gets nothing", wrong.status === 404);
  const invalid = await fetch(claudeUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: "null" });
  check("non-object JSON is refused without stopping the service", (await invalid.json()).error?.code === -32600);
  const website = await fetch(claudeUrl, { method: "POST", headers: { Origin: base }, body: "{}" });
  check("requests from web pages cannot use the local tool service", website.status === 404);
  const stranger = await call(claudeUrl.replace(/[^/]+$/, "00000000-0000-0000-0000-000000000000"), "browser_open", { url: `${base}/form` });
  check("a key no chat has can't act", stranger?.isError === true);
  check("a model can't open other kinds of address", (await call(claudeUrl, "browser_open", { url: "file:///C:/Windows/win.ini" }))?.isError === true);

  // 2. Open: its own tab, collapsed to the chip (the default), with Claude's logo glowing
  const opened = await call(claudeUrl, "browser_open", { url: `${base}/form` });
  check("browser_open opens the page", /Sign up/.test(textOf(opened)), textOf(opened));
  const t1 = await tabOf("chat-claude");
  check("…in a tab that's the chat's own, marked as Claude's", t1?.agent?.company === "Anthropic" && t1?.agent?.state === "working", JSON.stringify(t1?.agent));
  check("…kept to the chip, not opened over the chat", (await state()).shown === false && (await until(() => win.locator(".browser-chip .agent-ind.working.claude").count())) > 0);

  // 3. Read, type, click
  const read = textOf(await call(claudeUrl, "browser_read"));
  const items = JSON.parse(read.slice(read.indexOf("[")));
  const ref = (pred) => items.find(pred)?.ref;
  const nameRef = ref((i) => i.name === "Your name"), pwRef = ref((i) => i.password), goRef = ref((i) => i.name === "Go"), stealRef = ref((i) => i.name === "Email");
  check("browser_read numbers the page's fields and buttons", nameRef && pwRef && goRef && stealRef, JSON.stringify(items));
  await call(claudeUrl, "browser_type", { ref: nameRef, text: "Ada" });
  const t1wc = (await tabOf("chat-claude")).id;
  const value = await app.evaluate(({ webContents }, id) => webContents.fromId(id).executeJavaScript(`document.getElementById("name").value`), t1wc);
  check("browser_type types into a field", value === "Ada", value);
  const clicked = await call(claudeUrl, "browser_click", { ref: goRef });
  check("browser_click activates the approved button", /Clicked Ada/.test(textOf(clicked)), textOf(clicked));

  // 4. Passwords: never typed by a model, however it gets there
  const pwType = await call(claudeUrl, "browser_type", { ref: pwRef, text: "hunter2" });
  check("typing into a password field is refused", pwType?.isError === true && /password field/.test(textOf(pwType)), textOf(pwType));
  await app.evaluate(({ webContents }, id) => webContents.fromId(id).executeJavaScript(`document.getElementById("pw").focus()`), t1wc);
  const pwKey = await call(claudeUrl, "browser_press", { key: "Backspace" });
  check("pressing keys into a focused password field is refused", pwKey?.isError === true, textOf(pwKey));
  const tab = await call(claudeUrl, "browser_press", { key: "Tab" });
  check("…but moving on from it (Tab) is fine", !tab?.isError, textOf(tab));
  const stolen = await call(claudeUrl, "browser_type", { ref: stealRef, text: "hunter2" });
  check("a page that moves the keyboard to a password field gets nothing typed", stolen?.isError === true && /password field/.test(textOf(stolen)), textOf(stolen));
  const pwValue = await app.evaluate(({ webContents }, id) => webContents.fromId(id).executeJavaScript(`document.getElementById("pw").value`), t1wc);
  check("…the password field is still empty", pwValue === "", pwValue);
  await app.evaluate(({ webContents }, id) => webContents.fromId(id).executeJavaScript(`
    const field = document.querySelector("#pw");
    field.type = "text";
    field.autocomplete = "current-password";
    field.value = "synthetic-test-password";
    null;
  `), t1wc);
  const revealed = textOf(await call(claudeUrl, "browser_read"));
  check("read omits the value of a revealed password", !revealed.includes("synthetic-test-password"));
  check("screenshot refuses a revealed password", (await call(claudeUrl, "browser_screenshot"))?.isError === true);

  // 5. A second chat (Codex) gets a tab of its own, with OpenAI's logo
  const codexUrl = await app.evaluate(() => globalThis.testBrowserChat("gpt-5.5-codex", "chat-codex"));
  await call(codexUrl, "browser_open", { url: `${base}/two` });
  const t2 = await tabOf("chat-codex");
  check("another chat gets its own tab, marked as Codex's", t2 && t2.id !== t1wc && t2.agent?.company === "OpenAI", JSON.stringify(t2?.agent));
  check("…and the first chat's tab is untouched", /Clicked Ada/.test((await tabOf("chat-claude"))?.title ?? ""));

  // 6. Take over and hand back, from the logo in the address bar
  await win.evaluate(() => window.conversations.browser.setShown(true));
  await win.evaluate((id) => window.conversations.browser.select(id), t1wc);
  await until(() => win.locator(".browser-pane button.agent-ind.claude").count());
  await win.locator(".browser-pane button.agent-ind").click();
  await until(() => win.locator(".agent-menu").count());
  await win.screenshot({ path: path.join(out, "browser-agent-menu.png") });
  await win.locator(".agent-menu .menu-item", { hasText: "Take over" }).click();
  const paused = await until(async () => ((await tabOf("chat-claude"))?.agent?.state === "paused" ? true : null));
  check("Take over pauses the model", !!paused);
  check("…and says so above the page, with Hand back", (await until(() => win.locator(".browser-control", { hasText: "Hand back to Claude" }).count())) > 0);
  await win.screenshot({ path: path.join(out, "browser-taken-over.png") });
  const refused = await call(claudeUrl, "browser_read");
  check("a paused model can't act in the tab", refused?.isError === true && /taken over/.test(textOf(refused)), textOf(refused));
  await win.locator(".browser-control .btn", { hasText: "Hand back" }).click();
  await until(async () => ((await tabOf("chat-claude"))?.agent?.state !== "paused" ? true : null));
  check("Hand back lets it act again", !(await call(claudeUrl, "browser_read"))?.isError);
  check("…and the banner goes", (await win.locator(".browser-control").count()) === 0);

  // 7. Frames the page writes itself load; whole pages can't be data: addresses
  await call(claudeUrl, "browser_open", { url: `${base}/frames` });
  const framed = await until(() => app.evaluate(({ webContents }, id) => webContents.fromId(id).executeJavaScript(`document.getElementById("f").contentDocument?.getElementById("x")?.textContent ?? null`), t1wc));
  check("a srcdoc frame the page writes loads", framed === "written by the page", framed);
  await app.evaluate(({ webContents }, id) => webContents.fromId(id).executeJavaScript(`location.href = "data:text/html,<h1>gotcha</h1>"`), t1wc);
  await win.waitForTimeout(600);
  const stillWeb = await app.evaluate(({ webContents }, id) => webContents.fromId(id).getURL(), t1wc);
  check("…but the page itself can't become a data: address", stillWeb.startsWith(base), stillWeb);

  // 8. A sign-in popup says which site it really is, whatever its page calls itself
  await call(claudeUrl, "browser_open", { url: `${base}/opener` });
  await win.evaluate((id) => window.conversations.browser.takeOver(id), t1wc);
  await app.evaluate(({ webContents }, [id, u]) => webContents.fromId(id).executeJavaScript(`window.open("${u}", "signin", "popup,width=400,height=500"); null`, true), [t1wc, `${base}/popup`]);
  const popupTitle = await until(() => app.evaluate(({ BrowserWindow }, base) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith(`${base}/popup`) && !x.webContents.isLoading());
    return w ? w.getTitle() : null;
  }, base));
  check("a popup is titled by its real site, not its page's title", popupTitle === new URL(base).host, popupTitle);
  const popupOwnTitle = await app.evaluate(({ BrowserWindow }, base) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith(`${base}/popup`));
    w.webContents.executeJavaScript(`document.title = "Your bank"`);
    return new Promise((r) => setTimeout(() => { const t = w.getTitle(); w.close(); r(t); }, 400));
  }, base);
  check("…even when the page changes its title", popupOwnTitle === new URL(base).host, popupOwnTitle);

  await win.evaluate((id) => window.conversations.browser.handBack(id), t1wc);

  // 9. Muted while the window is away (hidden to the tray)
  await (await app.browserWindow(win)).evaluate((w) => w.hide());
  await win.waitForTimeout(500);
  const muted = await app.evaluate(({ webContents }, id) => webContents.fromId(id).audioMuted, t1wc);
  await (await app.browserWindow(win)).evaluate((w) => w.show());
  await win.waitForTimeout(500);
  const unmuted = await app.evaluate(({ webContents }, id) => webContents.fromId(id).audioMuted, t1wc);
  check("pages are muted while the window is hidden, and not after", muted === true && unmuted === false, `${muted} ${unmuted}`);

  // 10. Space and Backspace edit a field; a frame's field is never typed into; parallel calls queue
  await call(claudeUrl, "browser_open", { url: `${base}/fields` });
  const fr = textOf(await call(claudeUrl, "browser_read"));
  const fItems = JSON.parse(fr.slice(fr.indexOf("[")));
  const aRef = fItems.find((i) => i.name === "First")?.ref, bRef = fItems.find((i) => i.name === "Second")?.ref;
  await Promise.all([call(claudeUrl, "browser_type", { ref: aRef, text: "one" }), call(claudeUrl, "browser_type", { ref: bRef, text: "two" })]);
  const both = await app.evaluate(({ webContents }, id) => webContents.fromId(id).executeJavaScript(`[document.getElementById("a").value, document.getElementById("b").value]`), t1wc);
  check("two calls at once don't interleave (each field gets its own text)", both[0] === "one" && both[1] === "two", JSON.stringify(both));
  await call(claudeUrl, "browser_press", { key: "Space" });
  await call(claudeUrl, "browser_press", { key: "Backspace" });
  await call(claudeUrl, "browser_press", { key: "Backspace" });
  const edited = await app.evaluate(({ webContents }, id) => webContents.fromId(id).executeJavaScript(`document.getElementById("b").value`), t1wc);
  check("Space and Backspace edit the focused field", edited === "tw", edited);
  await app.evaluate(({ webContents }, id) => webContents.fromId(id).executeJavaScript(`document.getElementById("f").contentDocument.getElementById("inner").focus()`), t1wc);
  const inFrame = await call(claudeUrl, "browser_press", { key: "Backspace" });
  check("keys that edit text aren't sent into a frame", inFrame?.isError === true && /frame/.test(textOf(inFrame)), textOf(inFrame));

  // 11. A screenshot of a tab that isn't showing still has the page in it
  await win.evaluate(() => window.conversations.browser.setShown(false));
  const shot = await call(claudeUrl, "browser_screenshot");
  const png = shot?.content?.[0]?.data ? Buffer.from(shot.content[0].data, "base64") : null;
  check("a screenshot of a collapsed tab is a real image", !!png && png.length > 2000 && png.readUInt32BE(16) > 200, png ? `${png.length} bytes, ${png.readUInt32BE(16)}x${png.readUInt32BE(20)}` : textOf(shot) || "none");

  // Approvals are resolved on the MCP call before input reaches a page.
  const hold = (id = "chat-claude") => app.evaluate(({}, chatId) => globalThis.testBrowserHoldNext(chatId), id);
  const pending = (id = "chat-claude") => until(() => app.evaluate(({}, chatId) => globalThis.testBrowserPending(chatId), id));
  const answer = (allow, id = "chat-claude") => app.evaluate(({}, data) => globalThis.testBrowserAnswer(data.id, data.allow), { allow, id });
  await hold();
  const declined = call(claudeUrl, "browser_type", { ref: aRef, text: "declined text" });
  const card = await pending();
  check("the card names the site and shows the exact text", card.title.includes("First") && card.title.includes(new URL(base).host) && card.body.endsWith("declined text"), JSON.stringify(card));
  check("the logo shows waiting while a tool call is held", (await tabOf("chat-claude"))?.agent?.state === "waiting");
  await answer(false);
  const denied = await declined;
  const afterDenial = await app.evaluate(({ webContents }, id) => webContents.fromId(id).executeJavaScript("document.querySelector('#a').value"), t1wc);
  check("denying a browser action leaves the field intact", denied?.isError === true && afterDenial === "one");

  await hold();
  const changed = call(claudeUrl, "browser_type", { ref: aRef, text: "x" });
  await pending();
  await app.evaluate(({ webContents }, id) => webContents.fromId(id).executeJavaScript("document.querySelector('#a').placeholder = 'Different field'"), t1wc);
  await answer(true);
  const mismatch = await changed;
  check("a changed target is refused even after approval", mismatch?.isError === true && /changed after/.test(textOf(mismatch)), textOf(mismatch));
  await app.evaluate(({ webContents }, id) => webContents.fromId(id).executeJavaScript("document.querySelector('#a').placeholder = 'First'"), t1wc);

  await hold();
  const pausedCall = call(claudeUrl, "browser_type", { ref: aRef, text: "no takeover text" });
  await pending();
  await win.evaluate((id) => window.conversations.browser.takeOver(id), t1wc);
  await win.evaluate((id) => window.conversations.browser.handBack(id), t1wc);
  const cancelled = await pausedCall;
  check("takeover cancels pending actions even when the tab is handed back", cancelled?.isError === true && /cancelled/.test(textOf(cancelled)), textOf(cancelled));
  await hold();
  const acceptedCall = call(claudeUrl, "browser_type", { ref: aRef, text: "ok" });
  await pending();
  await answer(true);
  check("allowing the unchanged target types text", !(await acceptedCall)?.isError);
  await call(claudeUrl, "browser_open", { url: `${base}/cover` });
  const cr = textOf(await call(claudeUrl, "browser_read"));
  const realRef = JSON.parse(cr.slice(cr.indexOf("["))).find((i) => i.name === "Real")?.ref;
  const covered = await call(claudeUrl, "browser_click", { ref: realRef });
  const coverTitle = await app.evaluate(({ webContents }, id) => webContents.fromId(id).getTitle(), t1wc);
  check("a button something covers isn't clicked through the cover", covered?.isError === true && /covering/.test(textOf(covered)) && coverTitle === "Cover", `${textOf(covered)} / ${coverTitle}`);
  const space = await call(claudeUrl, "browser_press", { key: "Space" });
  check("Space with no field focused works", !space?.isError, textOf(space));

  const redirected = await call(claudeUrl, "browser_open", { url: base + "/redirect-to-other-site" });
  check("an approved URL cannot redirect a model tab to an unapproved origin", redirectVisits === 0);
  check("…and the model is told the load was stopped", /wasn't allowed to open/.test(textOf(redirected)), textOf(redirected));
  const otherSite = "http://127.0.0.1:" + server.address().port + "/redirect-target";
  const explicit = await call(claudeUrl, "browser_open", { url: otherSite });
  check("opening that origin explicitly uses the approval flow and loads it", !explicit?.isError && redirectVisits === 1 && /Other site/.test(textOf(explicit)));
  await call(claudeUrl, "browser_open", { url: base + "/cover" });

  // A button's page-given label can't hide what it says; card and short-named secret fields stay secret.
  await call(claudeUrl, "browser_open", { url: base + "/labels" });
  const lr = textOf(await call(claudeUrl, "browser_read"));
  const lItems = JSON.parse(lr.slice(lr.indexOf("[")));
  check("card numbers (by autocomplete or name), codes and a field named pwd are never read", !lr.includes("4242424242424242") && !lr.includes("5555555555554444") && !lr.includes("hunter2") && !/"987"/.test(lr) && lItems.filter((i) => i.password).length >= 4);
  check("a screenshot is refused with a password field inside a shadow root", (await call(claudeUrl, "browser_screenshot"))?.isError === true);
  await hold();
  const dangerRef = lItems.find((i) => i.name === "Cancel")?.ref;
  const labelled = call(claudeUrl, "browser_click", { ref: dangerRef });
  const labelCard = await pending();
  check("the card shows the button's visible text, not only its label", /Delete account/.test(labelCard.title) && /Cancel/.test(labelCard.title), labelCard.title);
  await answer(false);
  await labelled;

  // Your own click in a model's tab takes it over (it's yours now).
  await win.evaluate(() => window.conversations.browser.setShown(true));
  await win.evaluate((id) => window.conversations.browser.select(id), t1wc);
  await win.waitForTimeout(300);
  await app.evaluate(({ webContents }, id) => {
    const wc = webContents.fromId(id);
    wc.sendInputEvent({ type: "mouseDown", x: 5, y: 5, button: "left", clickCount: 1 });
    wc.sendInputEvent({ type: "mouseUp", x: 5, y: 5, button: "left", clickCount: 1 });
  }, t1wc);
  check("clicking in a model's tab takes it over", !!(await until(async () => ((await tabOf("chat-claude"))?.agent?.state === "paused" ? true : null))));
  await win.evaluate((id) => window.conversations.browser.handBack(id), t1wc);
  await win.evaluate(() => window.conversations.browser.setShown(false));

  // Passwords (Figma B6, B7): you sign in, the app offers to save; the model signs in without seeing it.
  await app.evaluate(() => globalThis.testBrowserResetPasswords());
  // The sandbox repository starts clean too (a run before left its workspace's passwords there).
  {
    const sync = (args) => spawnSync(process.execPath, [path.join(root, "..", "_sync", "sync.mjs"), ...args, "--json"], { encoding: "utf8", env: launchEnv() });
    const left = JSON.parse(sync(["browser-read"]).stdout.trim().split(/\r?\n/).pop() || "{}").files ?? {};
    if (Object.keys(left).length) {
      const file = path.join(os.tmpdir(), `browser-clean-${Date.now()}.json`);
      fs.writeFileSync(file, JSON.stringify(Object.keys(left).map((p) => ({ path: p, value: null }))));
      sync(["browser-write", "--file", file]);
      fs.rmSync(file, { force: true });
    }
  }
  await win.evaluate((u) => window.conversations.browser.open(u), base + "/login");
  const loginTab = (await state()).activeId;
  await until(() => app.evaluate(({ webContents }, id) => webContents.fromId(id).getTitle() === "Sign in", loginTab));
  await win.waitForTimeout(400);
  /** You sign in: the fields filled, then a real click on Sign in (the app ignores sign-ins a page script fakes). */
  const signInAsYou = async (password) => {
    const at = await app.evaluate(({ webContents }, [id, pw]) => webContents.fromId(id).executeJavaScript(`
      (() => {
        document.getElementById("email").value = "sam@example.com";
        document.getElementById("pw").value = ${JSON.stringify(pw)};
        const r = document.getElementById("go").getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      })()
    `), [loginTab, password]);
    await app.evaluate(({ webContents }, [id, p]) => {
      const wc = webContents.fromId(id);
      wc.sendInputEvent({ type: "mouseDown", x: p.x, y: p.y, button: "left", clickCount: 1 });
      wc.sendInputEvent({ type: "mouseUp", x: p.x, y: p.y, button: "left", clickCount: 1 });
    }, [loginTab, at]);
  };
  await signInAsYou("wrong-pass");
  await win.waitForTimeout(2500);
  const wrongTitle = await app.evaluate(({ webContents }, id) => webContents.fromId(id).getTitle(), loginTab);
  check("a wrong password (the form is still there) is never offered for saving", wrongTitle === "Wrong password" && !(await state()).tabs.find((t) => t.id === loginTab)?.saveOffer, wrongTitle);
  await signInAsYou("correct-horse!(1)");
  const offer = await until(async () => (await state()).tabs.find((t) => t.id === loginTab)?.saveOffer ?? null);
  check("after you sign in, the app offers to save the password (no password in the window's state)", offer?.username === "sam@example.com" && offer?.update === false && !JSON.stringify(await state()).includes("correct-horse"), JSON.stringify(offer));
  await win.locator(".save-offer").waitFor();
  check("…the offer doesn't take the keyboard from the page", !(await win.evaluate(() => document.activeElement?.closest?.(".save-offer"))));
  await win.screenshot({ path: path.join(out, "browser-save-offer.png") });
  await win.locator(".save-offer button", { hasText: "Save" }).click();
  check("…Save saves it and the offer goes", !!(await until(async () => (!(await state()).tabs.find((t) => t.id === loginTab)?.saveOffer ? true : null))));
  await win.evaluate((id) => window.conversations.browser.close(id), loginTab);

  const signerUrl = await app.evaluate(() => globalThis.testBrowserChat("claude-opus-5-5", "chat-signin"));
  await call(signerUrl, "browser_open", { url: base + "/login" });
  const signed = await call(signerUrl, "browser_sign_in");
  const signerTab = (await tabOf("chat-signin"))?.id;
  check("browser_sign_in signs the model in with the saved password", !signed?.isError && !!(await until(() => app.evaluate(({ webContents }, id) => /Welcome back sam@example.com/.test(webContents.fromId(id).getTitle()), signerTab))), textOf(signed));
  check("…the model never sees the password", !textOf(signed).includes("correct-horse") && !textOf(await call(signerUrl, "browser_read")).includes("correct-horse"));
  check("…and the tab says the app signed in for it", /Signed in for Claude/.test((await tabOf("chat-signin"))?.notice ?? ""), (await tabOf("chat-signin"))?.notice);
  await call(signerUrl, "browser_open", { url: base + "/login-get" });
  const getForm = await call(signerUrl, "browser_sign_in");
  check("a form that would send the password in the address (GET) isn't filled", getForm?.isError === true && /somewhere other/.test(textOf(getForm)), textOf(getForm));
  await call(signerUrl, "browser_open", { url: base + "/login-elsewhere" });
  const elsewhere = await call(signerUrl, "browser_sign_in");
  check("a sign-in button that sends the form to another site isn't filled", elsewhere?.isError === true && /somewhere other/.test(textOf(elsewhere)), textOf(elsewhere));
  await call(signerUrl, "browser_open", { url: base + "/login-plain" });
  const plain = await call(signerUrl, "browser_sign_in");
  const plainUrl = await app.evaluate(({ webContents }, id) => webContents.fromId(id).getURL(), (await tabOf("chat-signin"))?.id);
  await win.waitForTimeout(500);
  check("a plain form that would put the password in the address is stopped before it leaves", passwordInAddress === 0 && !textOf(plain).includes("correct-horse"), `${passwordInAddress} ${textOf(plain).slice(0, 200)}`);
  await call(signerUrl, "browser_open", { url: base + "/login-stay" });
  check("on a sign-in that stays on the page, the app fills it in", !(await call(signerUrl, "browser_sign_in"))?.isError);
  await app.evaluate(({ webContents }, id) => webContents.fromId(id).executeJavaScript(`document.getElementById("show").click(); null`), signerTab);
  const shownByEye = textOf(await call(signerUrl, "browser_read"));
  check("a filled password shown by the site's eye is still never read", !shownByEye.includes("correct-horse"), shownByEye.slice(-300));
  check("…nor screenshotted", (await call(signerUrl, "browser_screenshot"))?.isError === true);
  await call(signerUrl, "browser_open", { url: base + "/two" });
  const none = await call(signerUrl, "browser_sign_in");
  check("on a page with no sign-in form nothing is filled", none?.isError === true, textOf(none));
  await app.evaluate(() => globalThis.testBrowserRelease("chat-signin"));
  await win.evaluate((id) => window.conversations.browser.close(id), signerTab);

  // Between this workspace's PCs (B14, B15): the PCs, the recovery phrase, and a PC asking to be let in.
  const engine = (args) => {
    const r = spawnSync(process.execPath, [path.join(root, "..", "_sync", "sync.mjs"), ...args, "--json"], { encoding: "utf8", env: launchEnv() });
    try { return JSON.parse(r.stdout.trim().split("\n").pop()); } catch { return { ok: false, err: r.stderr }; }
  };
  const upload = (changes) => {
    const file = path.join(os.tmpdir(), `browser-e2e-${Math.random().toString(36).slice(2)}.json`);
    fs.writeFileSync(file, JSON.stringify(changes));
    const w = engine(["browser-write", "--file", file]);
    fs.rmSync(file, { force: true });
    return w.ok;
  };
  /**
   * Another PC asking to be let in, as that PC would do it: its key and a commitment to its number
   * first; once the app answers, its number (then both show the same code).
   */
  const otherPc = (name) => {
    const pub = generateKeyPairSync("x25519").publicKey.export({ type: "spki", format: "der" }).toString("base64");
    const nonce = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    const id = "pc" + Math.random().toString(36).slice(2, 12);
    const commit = createHash("sha256").update(`conversations pairing commit|${pub}|${nonce}`).digest("hex");
    const ok = upload([{ path: `requests/${id}.json`, value: { name, pub, commit, at: new Date().toISOString() } }]);
    /** Once the app has answered: this PC's number goes up, and the code both show. */
    const reveal = async () => {
      const answer = await until(() => engine(["browser-read"]).files?.[`answers/${id}.json`] ?? null, 60_000);
      if (!answer || answer.for !== pub) return null;
      upload([{ path: `reveals/${id}.json`, value: { nonce, for: pub, at: new Date().toISOString() } }]);
      // The same four words the app shows (vault.ts pairingCode).
      const bits = createHash("sha256").update(`conversations pairing words|${pub}|${answer.pub}|${nonce}|${answer.nonce}`).digest().readBigUInt64BE(0) >> 20n;
      return [3, 2, 1, 0].map((i) => BIP39[Number((bits >> BigInt(i * 11)) & 2047n)]).join(" ");
    };
    return { id, ok, reveal };
  };
  {
    const opened = app.waitForEvent("window");
    await win.evaluate(() => window.conversations.app.showSettings("browser"));
    const st = await opened;
    // Google accounts (B5b): none signed in to in this test profile, so Google isn't asked.
    const google = st.locator(".s-group", { hasText: "Google accounts" });
    await google.waitFor();
    check("a workspace's browser settings offer to add a Google account (signed in to by you, on Google's page)", (await google.getByRole("button", { name: /Add Google account/ }).count()) === 1 && (await google.getByRole("button", { name: /Sign out/ }).count()) === 0);
    await st.locator(".sb-item", { hasText: "PCs & security" }).click();
    await st.getByText("PCs with this workspace's passwords and keys").waitFor({ timeout: 60_000 });
    check("PCs & security lists the PCs that have this workspace's passwords and keys", (await st.locator(".s-group", { hasText: "PCs with this workspace's passwords and keys" }).locator(".s-row").count()) >= 1);
    await st.getByRole("button", { name: /Recovery phrase/ }).click();
    await st.locator("ol.s-words li").first().waitFor();
    check("a new recovery phrase is 12 words, shown once", (await st.locator("ol.s-words li").count()) === 12);
    await st.screenshot({ path: path.join(out, "browser-recovery-phrase.png") });
    await st.getByRole("button", { name: "I've written them down" }).click();
    await st.getByText("PCs with this workspace's passwords and keys").waitFor();
    check("…kept once you say you've written it down", !!(await until(async () => ((await st.locator(".s-row", { hasText: "Recovery phrase" }).textContent()) ?? "").includes("Set") || null)));
    const files = engine(["browser-read"]).files ?? {};
    check("…and the repository has it sealed (no word of it in plain text)", !!files["recovery.json"] && !JSON.stringify(files).includes("harbour lantern"));

    const nosy = otherPc("Laptop");
    await win.waitForTimeout(500);
    await (await app.browserWindow(st)).evaluate((w) => w.reload());
    await st.locator(".sb-item", { hasText: "PCs & security" }).click();
    const card = st.locator(".s-group", { hasText: "Laptop wants this workspace's passwords" });
    await card.waitFor({ timeout: 60_000 });
    await win.waitForTimeout(6000);
    check(
      "a PC asking to be let in isn't answered (no chance at a code) until you click Show the code",
      (await card.getByRole("button", { name: "Approve Laptop" }).count()) === 0 && !engine(["browser-read"]).files?.[`answers/${nosy.id}.json`],
    );
    await card.getByRole("button", { name: "Show the code" }).click();
    const nosyCode = await nosy.reveal();
    const shownCode = await until(async () => {
      const t = await card.locator(".s-code").textContent();
      return t && /^[a-z]+( [a-z]+){3}$/.test(t) ? t : null;
    }, 60_000);
    check("…once it is answered and reveals its number, both PCs show the same code", nosy.ok && !!nosyCode && shownCode === nosyCode, `${shownCode} vs ${nosyCode}`);
    await st.screenshot({ path: path.join(out, "browser-pc-request.png") });
    await card.getByRole("button", { name: "Not me" }).click();
    await card.waitFor({ state: "detached", timeout: 60_000 });
    check("…Not me sends it away", !engine(["browser-read"]).files?.[`requests/${nosy.id}.json`]);
    const friend = otherPc("Uni PC");
    await (await app.browserWindow(st)).evaluate((w) => w.reload());
    await st.locator(".sb-item", { hasText: "PCs & security" }).click();
    const card2 = st.locator(".s-group", { hasText: "Uni PC wants this workspace's passwords" });
    await card2.waitFor({ timeout: 60_000 });
    await card2.getByRole("button", { name: "Show the code" }).click();
    await friend.reveal();
    await card2.getByRole("button", { name: "Approve Uni PC" }).and(st.locator(":enabled")).waitFor({ timeout: 60_000 });
    await card2.getByRole("button", { name: "Approve Uni PC" }).click();
    await card2.waitFor({ state: "detached", timeout: 60_000 });
    const after = engine(["browser-read"]).files ?? {};
    // Import (B9a, B9b): a file Chrome exported; the window never gets a password.
    {
      const csv = path.join(os.tmpdir(), `Chrome Passwords ${Date.now()}.csv`);
      fs.writeFileSync(csv, "name,url,username,password,note\nimport-one,https://import-one.example/login,me@example.com,import-secret-1,\nimport-two,https://import-two.example,,import-secret-2,\n");
      await app.evaluate(({ dialog }, file) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
      }, csv);
      await st.locator(".sb-item", { hasText: "Passwords" }).click();
      await st.getByRole("button", { name: /Import passwords/ }).click();
      const dlg = st.getByRole("dialog", { name: "Import passwords" });
      await dlg.waitFor();
      await dlg.getByRole("radio", { name: /Firefox/ }).check();
      check("Import explains the chosen browser's own Export passwords", (await dlg.getByRole("radio").count()) === 4 && ((await dlg.textContent()) ?? "").includes("about:logins") && !((await dlg.textContent()) ?? "").includes("Google Password Manager"));
      await st.waitForTimeout(500);
      await st.screenshot({ path: path.join(out, "browser-import-pick.png") });
      await dlg.getByRole("button", { name: "Choose the file…" }).click();
      await dlg.getByRole("button", { name: "Import 2 passwords" }).waitFor({ timeout: 20_000 });
      const html = await st.content();
      check("…the chosen file is counted in the window without any of its passwords", ((await dlg.textContent()) ?? "").includes("2 passwords") && !html.includes("import-secret"));
      await st.screenshot({ path: path.join(out, "browser-import-chosen.png") });
      await dlg.getByRole("button", { name: "Import 2 passwords" }).click();
      await dlg.waitFor({ state: "detached", timeout: 20_000 });
      const done = await st.getByRole("status").filter({ hasText: "imported" }).textContent();
      check("…Import saves them and the file goes to the Recycle Bin", /2 passwords imported/.test(done ?? "") && !fs.existsSync(csv), done);
      check("…and they're listed", (await st.getByText("import-one.example").count()) > 0);
    }
    check("…Approve sends that PC the keys, sealed to what both PCs said", !!after[`grants/${friend.id}.json`] && !after[`requests/${friend.id}.json`] && !after[`answers/${friend.id}.json`], Object.keys(after).join(", "));
    await (await app.browserWindow(st)).evaluate((w) => w.close());
  }

  // Browser settings open straight on the workspace chosen in the sidebar (this window's).
  const nextWindow = app.waitForEvent("window");
  await win.evaluate(() => window.conversations.app.showSettings("browser"));
  const settings = await nextWindow;
  await settings.getByRole("textbox", { name: "Site address" }).waitFor();
  check("Browser settings open straight on this workspace (no list to pick from)", (await settings.locator(".s-browser-workspace").count()) === 0 && (await settings.getByRole("combobox", { name: "Workspace" }).count()) === 1);
  await settings.getByRole("textbox", { name: "Site address" }).fill(base);
  await settings.getByRole("button", { name: "Block", exact: true }).click();
  await settings.locator(".s-row", { hasText: base }).getByText("Blocked for models", { exact: true }).waitFor();
  check("a workspace site block takes effect in a model's existing tab", (await call(claudeUrl, "browser_read"))?.isError === true);
  check("the same workspace can still open that site manually", await win.evaluate((url) => window.conversations.browser.open(url), base + "/two"));
  const manualId = (await state()).activeId;
  await win.evaluate((id) => window.conversations.browser.close(id), manualId);
  await settings.getByRole("button", { name: `Ask again for ${base}`, exact: true }).click();
  await settings.locator(".s-row", { hasText: base }).getByText("Blocked for models", { exact: true }).waitFor({ state: "detached" });
  await (await app.browserWindow(settings)).evaluate((window) => window.close());

  // 13. Your tab stays yours: a model's new tab opens behind it
  await win.evaluate(() => window.conversations.browser.setShown(true));
  await win.evaluate((id) => window.conversations.browser.select(id), t2.id);
  const mineBefore = (await state()).activeId;
  const thirdUrl = await app.evaluate(() => globalThis.testBrowserChat("claude-sonnet-5-5", "chat-third"));
  await call(thirdUrl, "browser_open", { url: `${base}/two` });
  check("a model's new tab doesn't take over the tab you're looking at", (await state()).activeId === mineBefore && !!(await tabOf("chat-third")));

  // Closing a chat cancels work already queued under its key.
  await hold("chat-third");
  const pendingOpen = call(thirdUrl, "browser_open", { url: `${base}/form` });
  await pending("chat-third");
  const queuedOpen = call(thirdUrl, "browser_open", { url: `${base}/cover` });
  await app.evaluate(() => globalThis.testBrowserRelease("chat-third"));
  check("a closed chat cannot act on pending or queued browser openings", (await pendingOpen)?.isError === true && (await queuedOpen)?.isError === true);
  await win.waitForTimeout(200);
  check("a closed chat's tab loses its logo", (await state()).tabs.every((t) => t.agent?.conversationId !== "chat-third"));
  check("…and its address no longer acts", (await call(thirdUrl, "browser_read"))?.isError === true);
  const thirdTab = (await state()).tabs.find((t) => /Second page/.test(t.title) && !t.agent)?.id;
  const againUrl = await app.evaluate(() => globalThis.testBrowserChat("claude-sonnet-5-5", "chat-third"));
  await call(againUrl, "browser_read");
  check("the same conversation, opened again, gets its tab back", (await tabOf("chat-third"))?.id === thirdTab && thirdTab != null, `${thirdTab}`);

  // 16. Read any site, act where allowed, and Auto (Figma A1, A3)
  await app.evaluate(() => globalThis.testBrowserPrefs({ setting: "readAnySite", value: true }));
  const askedOf = (id) => app.evaluate(({}, i) => globalThis.testBrowserAsked(i), id);
  const shop = "http://127.0.0.1:" + server.address().port + "/shop";
  const refsOf = async (url) => {
    const t = textOf(await call(url, "browser_read"));
    const items = JSON.parse(t.slice(t.indexOf("[")));
    const ref = (name) => items.find((i) => i.name === name)?.ref;
    return { details: ref("Show details"), pay: ref("Pay now"), more: ref("More"), guide: ref("Read the guide"), out: ref("Sign out"), inForm: ref("Guide in a form"), opts: ref("Options") };
  };
  const autoUrl = await app.evaluate(() => globalThis.testBrowserChat("claude-opus-5-5", "chat-auto", true));
  const openedShop = await call(autoUrl, "browser_open", { url: shop });
  check("any site opens and reads without asking", !openedShop?.isError && (await askedOf("chat-auto")).length === 0, textOf(openedShop));
  let r = await refsOf(autoUrl);
  const more = await call(autoUrl, "browser_click", { ref: r.more });
  const guide = await call(autoUrl, "browser_click", { ref: (await refsOf(autoUrl)).guide });
  check("on Auto, opening a section or following a link on a site it has only read needs no card", !more?.isError && !guide?.isError && /Second page/.test(textOf(guide)) && (await askedOf("chat-auto")).length === 0, textOf(guide));
  await call(autoUrl, "browser_open", { url: shop });
  // (The guide link's own code would have stopped it: the address was opened, not clicked.)
  // A sign-out link, a link inside a form, and a button that names nothing it opens are still
  // acting: each asks (answered no here, so nothing is granted).
  const heldUrl = await app.evaluate(() => globalThis.testBrowserChat("claude-opus-5-5", "chat-held", true));
  await call(heldUrl, "browser_open", { url: shop });
  for (const name of ["out", "inForm", "opts"]) {
    await hold("chat-held");
    const tried = call(heldUrl, "browser_click", { ref: (await refsOf(heldUrl))[name] });
    await pending("chat-held");
    await app.evaluate(() => globalThis.testBrowserAnswer("chat-held", false));
    await tried;
  }
  check("…but a sign-out link, a link in a form, or a button that opens nothing it names still asks", (await askedOf("chat-held")).length === 3, JSON.stringify(await askedOf("chat-held")));
  await app.evaluate(() => globalThis.testBrowserRelease("chat-held"));
  await call(autoUrl, "browser_open", { url: shop });
  r = await refsOf(autoUrl);
  await call(autoUrl, "browser_click", { ref: r.details });
  let asked = await askedOf("chat-auto");
  check("acting on a site it has only read asks once, even on Auto", asked.length === 1 && /^Click and type on 127\.0\.0\.1/.test(asked[0].title), JSON.stringify(asked));
  r = await refsOf(autoUrl);
  const again = await call(autoUrl, "browser_click", { ref: r.details });
  asked = await askedOf("chat-auto");
  check("…then, on Auto, clicking there goes ahead without asking", !again?.isError && asked.length === 1 && /Looked/.test(textOf(again)), JSON.stringify(asked));
  r = await refsOf(autoUrl);
  await call(autoUrl, "browser_click", { ref: r.pay });
  asked = await askedOf("chat-auto");
  check("…but Pay now asks even on Auto, saying why", asked.length === 2 && /Asks even on Auto: this pays/.test(asked[1].why ?? ""), JSON.stringify(asked));
  const askUrl = await app.evaluate(() => globalThis.testBrowserChat("claude-opus-5-5", "chat-askfirst", false));
  await call(askUrl, "browser_open", { url: shop });
  r = await refsOf(askUrl);
  await call(askUrl, "browser_click", { ref: r.details });
  r = await refsOf(askUrl);
  await call(askUrl, "browser_click", { ref: r.details });
  asked = await askedOf("chat-askfirst");
  check("in other modes, letting it act is per chat and each click still asks", asked.length === 3 && /^Click and type/.test(asked[0].title) && /^Click Show details/.test(asked[2].title), JSON.stringify(asked));
  await app.evaluate(() => globalThis.testBrowserPrefs({ setting: "actOnAnySite", value: true }));
  const anyUrl = await app.evaluate(() => globalThis.testBrowserChat("claude-opus-5-5", "chat-anysite", true));
  await call(anyUrl, "browser_open", { url: shop });
  r = await refsOf(anyUrl);
  await call(anyUrl, "browser_click", { ref: r.details });
  check("with Let models act on any site on, Auto clicks anywhere without asking", (await askedOf("chat-anysite")).length === 0, JSON.stringify(await askedOf("chat-anysite")));
  await app.evaluate(() => globalThis.testBrowserPrefs({ setting: "actOnAnySite", value: false }));
  for (const id of ["chat-auto", "chat-askfirst", "chat-anysite"]) await app.evaluate(({}, i) => globalThis.testBrowserRelease(i), id);
  for (const t of (await state()).tabs.filter((t) => /Shop|Looked|Paid/.test(t.title))) await win.evaluate((id) => window.conversations.browser.close(id), t.id);

  // 17. Uploading a file: always asks (Auto too), never a secret
  const upUrl = await app.evaluate(() => globalThis.testBrowserChat("claude-opus-5-5", "chat-upload", true));
  await call(upUrl, "browser_open", { url: `${base}/upload` });
  const ut = textOf(await call(upUrl, "browser_read"));
  const attach = JSON.parse(ut.slice(ut.indexOf("["))).find((i) => /Attach files/.test(i.name))?.ref;
  const upFile = path.join(os.tmpdir(), `upload-e2e-${Date.now()}.txt`);
  fs.writeFileSync(upFile, "hello upload");
  const uploaded = await call(upUrl, "browser_upload", { ref: attach, path: upFile });
  const upAsked = await app.evaluate(({}, i) => globalThis.testBrowserAsked(i), "chat-upload");
  check("a model can upload a file through the attach button", !uploaded?.isError && /Got upload-e2e-\d+\.txt 12/.test(textOf(uploaded)), textOf(uploaded));
  check("…and it asked first even on Auto, naming the file and the site", upAsked.some((a) => /^Upload upload-e2e-\d+\.txt \(1 KB\) to localhost/.test(a.title)), JSON.stringify(upAsked));
  const envFile = path.join(os.tmpdir(), ".env");
  fs.writeFileSync(envFile, "SECRET=1");
  const secret = await call(upUrl, "browser_upload", { ref: attach, path: envFile });
  check("a file named like a secret is never uploaded", secret?.isError === true && /never uploads/.test(textOf(secret)), textOf(secret));
  fs.rmSync(upFile, { force: true });
  fs.rmSync(envFile, { force: true });
  await app.evaluate(({}, i) => globalThis.testBrowserRelease(i), "chat-upload");

  // 18. Positions on a screenshot, and scripts (off unless turned on)
  const ptUrl = await app.evaluate(() => globalThis.testBrowserChat("claude-opus-5-5", "chat-points", true));
  const other = "http://127.0.0.1:" + server.address().port;
  await call(ptUrl, "browser_open", { url: `${other}/big` });
  const early = await call(ptUrl, "browser_click_at", { x: 20, y: 20 });
  check("clicking at a position needs a screenshot of the page first", early?.isError === true && /screenshot/.test(textOf(early)), textOf(early));
  await call(ptUrl, "browser_screenshot");
  const at = await call(ptUrl, "browser_click_at", { x: 20, y: 20 });
  check("a click at a position clicks what's there (on Auto, after letting it act on the site)", !at?.isError && /Big clicked/.test(textOf(at)) && (await app.evaluate(({}, i) => globalThis.testBrowserAsked(i), "chat-points")).some((a) => /^Click and type on 127/.test(a.title)), textOf(at));
  // Double-clicks: a file in a list (by its number) and a canvas (at a position, as real input).
  await call(ptUrl, "browser_open", { url: `${other}/files` });
  const fileRef = () => call(ptUrl, "browser_read").then((r) => JSON.parse(textOf(r).slice(textOf(r).indexOf("["))).find((i) => i.name === "Conversations app")?.ref);
  const once = await call(ptUrl, "browser_click", { ref: await fileRef() });
  const twice = await call(ptUrl, "browser_click", { ref: await fileRef(), double: true });
  check("a click selects a file; a double-click opens it", /Selected/.test(textOf(once)) && /Opened file/.test(textOf(twice)), `${textOf(once).slice(0, 40)} / ${textOf(twice).slice(0, 40)}`);
  const refOf = (name) => call(ptUrl, "browser_read").then((r) => JSON.parse(textOf(r).slice(textOf(r).indexOf("["))).find((i) => i.name === name)?.ref);
  const doubles = [];
  for (const name of ["Guide", "Pay now", "Remember", "Dark mode", "Bold", "Add to cart"]) doubles.push(await call(ptUrl, "browser_click", { ref: await refOf(name), double: true }));
  check("a double-click on a link, a form's button or a box is refused (it would act twice)", doubles.every((d) => d?.isError === true) && /browser_open instead \(http/.test(textOf(doubles[0])) && doubles.slice(1, -1).every((d) => /plain items/.test(textOf(d))) && /do it twice/.test(textOf(doubles.at(-1))) && !/Paid|Added/.test(textOf(await call(ptUrl, "browser_read"))), textOf(doubles.at(-1)).slice(0, 300));
  const row = await call(ptUrl, "browser_click", { ref: await refOf("Padlock, Design file"), double: true });
  check("…but a row marked as a button (a file, as on Figma) double-clicks", /Opened row/.test(textOf(row)), textOf(row).slice(0, 80));
  const askedBefore = (await askedOf("chat-points")).length;
  const btn = await call(ptUrl, "browser_click", { ref: await refOf("Open copy"), double: true });
  check("…and so does a real button outside a form (Figma's file rows are these), without a card on Auto", /Opened by button/.test(textOf(btn)) && (await askedOf("chat-points")).length === askedBefore, textOf(btn).slice(0, 80));
  await call(ptUrl, "browser_open", { url: `${other}/canvas` });
  await call(ptUrl, "browser_screenshot");
  const canvasTwice = await call(ptUrl, "browser_click_at", { x: 20, y: 20, double: true });
  check("a double-click at a position reaches a canvas as one", /Canvas double/.test(textOf(canvasTwice)), textOf(canvasTwice).slice(0, 60));
  check("…and the model's own presses don't count as you taking the tab over", (await tabOf("chat-points"))?.agent?.state !== "paused" && !(await call(ptUrl, "browser_read"))?.isError);
  await call(ptUrl, "browser_open", { url: `${other}/big` });
  const offScript = await call(ptUrl, "browser_run_script", { script: "return document.title" });
  check("scripts are refused while they're off", offScript?.isError === true && /off in this workspace/.test(textOf(offScript)), textOf(offScript));
  await app.evaluate(() => globalThis.testBrowserPrefs({ setting: "allowScripts", value: true }));
  const ran = await call(ptUrl, "browser_run_script", { script: "return 2 + 3" });
  const asked18 = await app.evaluate(({}, i) => globalThis.testBrowserAsked(i), "chat-points");
  check("with scripts on, one runs after asking and showing the code", !ran?.isError && /"result":"5"/.test(textOf(ran)) && asked18.some((a) => /^Run a script on/.test(a.title)), textOf(ran));
  await win.waitForTimeout(1500);
  const afterScript = textOf(await call(ptUrl, "browser_read"));
  check("…and the tab reloads after it (nothing a script left behind stays)", afterScript.startsWith("Big\n"), afterScript.slice(0, 60));
  await call(ptUrl, "browser_open", { url: `${other}/form` });
  const pwScript = await call(ptUrl, "browser_run_script", { script: "return 1" });
  check("…but never on a page with a password field", pwScript?.isError === true && /sign-in or payment field/.test(textOf(pwScript)), textOf(pwScript));
  await app.evaluate(() => globalThis.testBrowserPrefs({ setting: "allowScripts", value: false }));
  await app.evaluate(({}, i) => globalThis.testBrowserRelease(i), "chat-points");

  // 15. The most tabs: a model is told, nothing breaks
  for (let i = (await state()).tabs.length; i < 12; i++) await win.evaluate((u) => window.conversations.browser.open(u), `${base}/two?${i}`);
  const fourthUrl = await app.evaluate(() => globalThis.testBrowserChat("claude-opus-5-5", "chat-fourth"));
  const full = await call(fourthUrl, "browser_open", { url: `${base}/two` });
  check("with 12 tabs open, a model is told to ask you to close some", full?.isError === true && /12 tabs/.test(textOf(full)), textOf(full));
  check("…and the first chat still works", !(await call(claudeUrl, "browser_read"))?.isError);

  for (const t of (await state()).tabs) await win.evaluate((id) => window.conversations.browser.close(id), t.id);
} catch (e) {
  check("no unexpected error", false, `${e.stack} cause: ${e.cause?.stack ?? e.cause}`);
} finally {
  await app.close();
  server.close();
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
