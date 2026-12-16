// End-to-end: models using the built-in browser (Figma "Browser (for review)", phase 2). Drives the
// tools over the app's own MCP address exactly as Claude Code or Codex would, against pages served
// here (no internet): each chat gets its own tab, its logo glows in the address bar and the chip,
// password fields are refused (typed, pressed into, or focused by the page), you can take a tab
// over and hand it back, and popups and frames stay guarded.
//   node test/e2e/browser-tools.e2e.mjs [screenshot folder]
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { launchEnv } from "../../scripts/dev-sandbox.mjs";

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
  "/frames": `<!doctype html><title>Frames</title><iframe id="f" srcdoc="<p id=x>written by the page</p>"></iframe>`,
  "/opener": `<!doctype html><title>Opener</title>`,
  "/popup": `<!doctype html><title>Totally your bank</title><h1>Popup</h1>`,
};
const server = http.createServer((req, res) => {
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
const call = async (url, name, args = {}) => (await rpc(url, "tools/call", { name, arguments: args })).body?.result;
const textOf = (res) => res?.content?.map((c) => c.text ?? "").join("\n") ?? "";

const app = await electron.launch({ args: [root], cwd: root, env: launchEnv({ CONVERSATIONS_TEST_BROWSER_TOOLS: "1" }), colorScheme: "light", timeout: 60_000 });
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
  check("a chat gets its own tools address on this PC", typeof claudeUrl === "string" && claudeUrl.startsWith("http://127.0.0.1:"), claudeUrl);
  const init = await rpc(claudeUrl, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "1" } });
  check("…which answers initialize", init.body?.result?.serverInfo?.name === "conversations-browser");
  const list = await rpc(claudeUrl, "tools/list", {});
  check("…and lists the eight browser tools", list.body?.result?.tools?.length === 8, list.body?.result?.tools?.map((t) => t.name).join(","));
  const wrong = await rpc(claudeUrl.replace(/\/mcp\/[^/]+\//, "/mcp/not-the-secret/"), "tools/list", {});
  check("the wrong secret gets nothing", wrong.status === 404);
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
  check("browser_click clicks (a real click the page sees)", /Clicked Ada/.test(textOf(clicked)), textOf(clicked));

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

  // 5. A second chat (Codex) gets a tab of its own, with OpenAI's logo
  const codexUrl = await app.evaluate(() => globalThis.testBrowserChat("gpt-5.5-codex", "chat-codex"));
  await call(codexUrl, "browser_open", { url: `${base}/two` });
  const t2 = await tabOf("chat-codex");
  check("another chat gets its own tab, marked as Codex's", t2 && t2.id !== t1wc && t2.agent?.company === "OpenAI", JSON.stringify(t2?.agent));
  check("…and the first chat's tab is untouched", /Clicked Ada/.test((await tabOf("chat-claude"))?.title ?? ""));

  // 6. Take over and hand back, from the logo in the address bar
  await win.evaluate(() => window.conversations.browser.setShown(true));
  await win.evaluate((id) => window.conversations.browser.select(id), t1wc);
  await until(() => win.locator(".browser-pane .agent-ind.claude").count());
  await win.locator(".browser-pane .agent-ind").click();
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
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].hide());
  await win.waitForTimeout(500);
  const muted = await app.evaluate(({ webContents }, id) => webContents.fromId(id).audioMuted, t1wc);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].show());
  await win.waitForTimeout(500);
  const unmuted = await app.evaluate(({ webContents }, id) => webContents.fromId(id).audioMuted, t1wc);
  check("pages are muted while the window is hidden, and not after", muted === true && unmuted === false, `${muted} ${unmuted}`);

  for (const t of (await state()).tabs) await win.evaluate((id) => window.conversations.browser.close(id), t.id);
} catch (e) {
  check("no unexpected error", false, e.stack);
} finally {
  await app.close();
  server.close();
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
