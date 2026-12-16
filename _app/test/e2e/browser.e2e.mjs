// End-to-end: the built-in browser (Figma "Browser (for review)", phase 1). Against pages served
// here (no internet): it opens with Ctrl+Shift+B beside the chat, the page sits exactly on its
// placeholder, tabs and the address bar work, a page can't reach the app or leave the web, its
// popups become tabs, a menu over its spot hides it, and it collapses to the chip and back.
//   node test/e2e/browser.e2e.mjs [screenshot folder]
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { launchEnv } from "../../scripts/dev-sandbox.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const out = path.resolve(process.argv[2] ?? path.join(root, "test-results"));
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${String(detail).slice(0, 300)})` : ""}`);
  if (!ok) failed++;
};

// Two little pages: one that tries to reach the app, open a popup and leave the web.
const pages = {
  "/": `<!doctype html><title>First page</title><h1>Hello</h1><a id="next" href="/two">two</a>
    <script>window.probe = { conversations: typeof window.conversations, require: typeof window.require, process: typeof window.process };</script>`,
  "/two": `<!doctype html><title>Second page</title><h1>Two</h1>`,
  "/popup": `<!doctype html><title>Popup page</title><h1>Popup</h1>`,
};
const server = http.createServer((req, res) => {
  const body = pages[req.url.split("?")[0]];
  res.writeHead(body ? 200 : 404, { "content-type": "text/html" });
  res.end(body ?? "nope");
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://localhost:${server.address().port}`;

const app = await electron.launch({ args: [root], cwd: root, env: launchEnv(), colorScheme: "light", timeout: 60_000 });
const win = await app.firstWindow();
win.on("pageerror", (e) => console.log(`[page:error] ${e.message}`));
const views = () =>
  app.evaluate(({ BrowserWindow, webContents }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.isVisible()) ?? BrowserWindow.getAllWindows()[0];
    return w.contentView.children.map((v) => ({ bounds: v.getBounds(), visible: v.getVisible?.() ?? true, url: v.webContents?.getURL?.() ?? null, id: v.webContents?.id ?? null }));
  });
const until = async (fn, ms = 10_000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const v = await fn();
    if (v) return v;
    await win.waitForTimeout(150);
  }
  return null;
};
try {
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setContentSize(1440, 900);
    w.show();
  });
  await win.waitForTimeout(2500);
  // Open a chat so the browser has a chat to sit beside.
  await win.locator(".row").first().click();
  await win.waitForTimeout(800);
  // 1. Open, on our page
  await win.evaluate((u) => window.conversations.browser.open(u), `${base}/`);
  const pane = await until(() => win.locator(".browser-pane").count());
  check("the browser opens beside the chat", !!pane);
  check("…and takes the list's room", (await win.locator(".list-col").count()) === 0);
  const title = await until(async () => {
    const t = (await win.locator(".browser-tab.active").textContent()) ?? "";
    return /First page/.test(t) ? t : null;
  });
  check("the tab shows the page's title", !!title, title);
  const v1 = await until(async () => (await views()).find((v) => v.url?.startsWith(base)));
  const spot = await win.evaluate(() => {
    const r = document.querySelector(".browser-spot").getBoundingClientRect();
    return { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) };
  });
  check("the page sits exactly on its placeholder", !!v1 && Math.abs(v1.bounds.x - spot.x) <= 1 && Math.abs(v1.bounds.y - spot.y) <= 1 && Math.abs(v1.bounds.width - spot.width) <= 1 && Math.abs(v1.bounds.height - spot.height) <= 1, JSON.stringify({ view: v1?.bounds, spot }));
  // 2. The page gets nothing of the app
  const probe = await app.evaluate(async ({ webContents }, base) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith(base));
    return wc ? wc.executeJavaScript("window.probe") : null;
  }, base);
  check("the page can't reach the app (no conversations API, no Node)", probe && probe.conversations === "undefined" && probe.require === "undefined" && probe.process === "undefined", JSON.stringify(probe));
  // 3. Address bar: a typed address, then back and forward
  await win.locator(".browser-address input").fill(`localhost:${server.address().port}/two`);
  await win.locator(".browser-address input").press("Enter");
  const t2 = await until(async () => (/Second page/.test((await win.locator(".browser-tab.active").textContent()) ?? "") ? true : null));
  check("typing an address (without http://) goes there", !!t2);
  check("the address bar shows where it is", (await win.locator(".browser-address input").inputValue()).endsWith("/two"));
  await win.locator('button[aria-label="Back"]').click();
  check("Back goes back", !!(await until(async () => (/First page/.test((await win.locator(".browser-tab.active").textContent()) ?? "") ? true : null))));
  // 4. A popup opens as a tab; leaving the web is refused
  await app.evaluate(async ({ webContents }, base) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith(base) && !w.getURL().includes("popup"));
    await wc.executeJavaScript(`window.open("${base}/popup")`, true);
  }, base);
  const tabs = await until(async () => ((await win.locator(".browser-tab").count()) === 2 ? 2 : null));
  check("a page's popup opens as a new tab here", tabs === 2);
  const fileNav = await app.evaluate(async ({ webContents }, base) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith(base));
    await wc.executeJavaScript(`location.href = "file:///C:/Windows/win.ini"`).catch(() => {});
    await new Promise((r) => setTimeout(r, 800));
    return wc.getURL();
  }, base);
  check("a page can't go to a file on this PC", fileNav.startsWith("http"), fileNav);
  await win.screenshot({ path: path.join(out, "browser-beside.png") });
  // 5. A menu over the page's spot hides the page; it comes back after
  await win.locator('button[aria-label="More"]').first().click();
  await win.waitForTimeout(400);
  const hidden = (await views()).every((v) => !v.url?.startsWith(base) || !v.visible);
  check("a menu over the page hides the page (it would draw over the menu)", hidden);
  await win.keyboard.press("Escape");
  await win.waitForTimeout(400);
  check("…and it comes back when the menu closes", (await views()).some((v) => v.url?.startsWith(base) && v.visible));
  // 6. Collapse to the chip, and back with Ctrl+Shift+B
  await win.locator('button[aria-label^="Collapse the browser"]').click();
  await win.waitForTimeout(400);
  check("collapsed: the list comes back and a chip shows the site", (await win.locator(".list-col").count()) === 1 && /localhost/.test((await win.locator(".browser-chip").textContent()) ?? ""));
  check("collapsed: the page is out of the window", (await views()).every((v) => !v.url?.startsWith(base)));
  await win.screenshot({ path: path.join(out, "browser-chip.png") });
  await win.keyboard.press("Control+Shift+b");
  check("Ctrl+Shift+B brings it back", !!(await until(() => win.locator(".browser-pane").count())));
  // 7. Closing the tabs closes the browser
  for (let i = 0; i < 2; i++) await win.locator('.browser-tab button[aria-label="Close tab"]').first().click();
  await win.waitForTimeout(400);
  check("closing every tab closes the browser", (await win.locator(".browser-pane").count()) === 0 && (await win.locator(".browser-chip").count()) === 0);
} catch (e) {
  check("no unexpected error", false, e.stack);
} finally {
  await app.close();
  server.close();
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
