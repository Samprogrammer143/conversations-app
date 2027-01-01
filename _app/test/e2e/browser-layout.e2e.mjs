// node test/e2e/browser-layout.e2e.mjs [device-scale-factor]
// Real Electron window, disposable workspace and a local web server. No accounts or model calls.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { _electron as electron } from "playwright";
import { launchEnv } from "../../scripts/dev-sandbox.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const out = path.join(root, "test-results");
fs.mkdirSync(out, { recursive: true });
const home = fs.mkdtempSync(path.join(out, "layout-"));
const folder = (name) => {
  const dir = path.join(home, name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
const env = launchEnv({
  PATH: [path.dirname(process.execPath), ...(process.platform === "win32" ? [path.join(process.env.SystemRoot, "System32"), process.env.SystemRoot] : ["/usr/bin", "/bin"])].join(path.delimiter),
  USERPROFILE: home, HOME: home, LOCALAPPDATA: folder("local"), APPDATA: folder("roaming"),
  TEMP: folder("tmp"), TMP: folder("tmp"), CODEX_HOME: folder("codex"),
  CLAUDE_CONFIG_DIR: folder("c"), CLAUDE_SYNC_HOME: folder("sync"), CONVERSATIONS_DATA_DIR: folder("data"),
  CONVERSATIONS_LAUNCHER_DIR: folder("bin"), CONVERSATIONS_TEST_BROWSER_TOOLS: "1",
});
fs.writeFileSync(path.join(env.CONVERSATIONS_DATA_DIR, "settings.json"), JSON.stringify({ welcomed: true, startAtLogin: false, syncAutomatically: false }));
fs.writeFileSync(path.join(env.CLAUDE_SYNC_HOME, "config.json"), JSON.stringify({ remote: path.join(home, "none.git"), machine: "Test PC" }));
const ids = [randomUUID(), randomUUID()];
const cwd = folder("work");
const project = folder("c/projects/test");
for (const [i, sessionId] of ids.entries()) {
  const messages = ["Sample chat " + i, "A sample conversation for testing."];
  if (i === 1) for (let n = 2; n <= 107; n++) messages.push("Sample question " + n, "Sample reply " + n);
  const rows = messages.map((content, j) => {
    const type = j % 2 ? "assistant" : "user";
    return JSON.stringify({ sessionId, cwd, type, uuid: sessionId + j, parentUuid: j ? sessionId + (j - 1) : null,
      timestamp: new Date(Date.now() + i * 1000 + j).toISOString(), entrypoint: "cli",
      message: { role: type, content: j % 2 ? [{ type: "text", text: content }] : content } });
  });
  fs.writeFileSync(path.join(project, sessionId + ".jsonl"), rows.join("\n") + "\n");
}
const server = http.createServer((q, s) => {
  if (q.url === "/hang") return; // Never send even the response headers.
  s.writeHead(200, { "content-type": "text/html" });
  s.end(`<!doctype html><title>Sample ${q.url}</title><body style="background:#cdf"><h1>Test page</h1><input><a target="_blank" href="/popup">More</a>`);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = "http://127.0.0.1:" + server.address().port;
const scale = Number(process.argv[2] ?? 1);
const launch = () => electron.launch({ args: ["--force-device-scale-factor=" + scale, root], cwd: root, env, timeout: 45000 });
let app;
let win;
const wait = (ms) => win.waitForTimeout(ms);
const size = async (width) => {
  await app.evaluate(({ BrowserWindow }, w) => {
    const main = BrowserWindow.getAllWindows()[0];
    main.unmaximize();
    main.setContentSize(w, 710);
    main.show();
  }, width);
  await wait(250);
};
const start = async () => {
  app = await launch();
  win = await app.firstWindow();
  win.setDefaultTimeout(8000);
  win.on("pageerror", (e) => console.error(e.message));
  await size(1440);
  await win.locator(".row").filter({ hasText: "Sample chat 0" }).first().click();
  await win.locator(".transcript").waitFor();
  await wait(400);
};
const probe = () => win.evaluate(() => {
  const box = (sel) => Math.round(document.querySelector(sel)?.getBoundingClientRect().width ?? 0);
  return { width: innerWidth, scale: devicePixelRatio, list: box(".list-col"), chat: box(".transcript"),
    page: box(".browser-pane"), grip: box('[role="separator"]'), chip: box(".browser-chip") };
});
async function warning() {
  await win.locator('button[aria-label^="Permission mode"]').click();
  await win.locator('.menu.choice button[role="menuitemradio"]', { hasText: "Bypass permissions" }).click();
  const sheet = win.getByRole("alertdialog");
  await sheet.waitFor();
  await wait(320);
  assert.equal(await win.evaluate(() => document.activeElement?.textContent), "Keep asking");
  assert.ok(await sheet.getByRole("button", { name: "Bypass permissions" }).isDisabled());
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].contentView.children.some((v) => v.webContents?.getURL().includes("127.0.0.1"))), false);
  await sheet.getByRole("checkbox").check();
  const hits = await sheet.locator("button").evaluateAll((buttons) => buttons.map((el) => {
    const b = el.getBoundingClientRect();
    return [el.textContent, [b.left + 3, b.right - 3].every((x) => el.contains(document.elementFromPoint(x, b.top + b.height / 2)))];
  }));
  console.log("warning", hits);
  if (process.env.LAYOUT_SHOTS) await win.screenshot({path: path.join(out, process.env.LAYOUT_SHOTS + "warning" + (await probe()).width + ".png")});
  assert.ok(hits.length >= 2 && hits.every(([, visible]) => visible));
  await sheet.getByRole("button", { name: "Keep asking" }).click();
  await sheet.waitFor({state: "hidden"});
}
const measure = async (action) => {
  await app.evaluate(({ WebContentsView, app }) => {
    globalThis.trace = [];
    if (globalThis.measuring) return;
    globalThis.measuring = true;
    app.on("web-contents-created", () => globalThis.trace.push(["created", Date.now()]));
    for (const method of ["setBounds", "setVisible"]) {
      const orig = WebContentsView.prototype[method];
      WebContentsView.prototype[method] = function (arg) {
        globalThis.trace.push([method === "setVisible" ? "visible=" + arg : "width=" + arg.width, Date.now()]);
        return orig.call(this, arg);
      };
    }
  });
  const result = await win.evaluate(async ({ action, base }) => {
    const b = window.conversations.browser;
    const start = Date.now();
    const samples = [];
    let last;
    const record = () => {
      const p = document.querySelector(".browser-pane");
      const state = [p ? p.className : "absent", Math.round(p?.getBoundingClientRect().width ?? 0), !!document.querySelector(".list-col")].join("/");
      if (last !== state) samples.push([state, Date.now() - start]);
      last = state;
      if (Date.now() - start < 350) requestAnimationFrame(record);
    };
    record();
    if (action === "open") await b.open(base + "/a");
    else await b.setShown(action === "show");
    const ack = Date.now() - start;
    await new Promise((resolve) => setTimeout(resolve, 400));
    return { start, ack, samples };
  }, { action, base });
  const native = await app.evaluate((_, t) => globalThis.trace.map(([event, at]) => [event, at - t]), result.start);
  console.log(action, JSON.stringify({ ack: result.ack, frames: result.samples, native }));
  assert.ok(!result.samples.some(([frame]) => frame.includes("leaving")));
  if (action !== "hide") assert.deepEqual(native.filter(([event]) => event.startsWith("visible")).map(([name]) => name), ["visible=true"]);
};
async function shutdown() {
  if (!app) return;
  const instance = app;
  app = null;
  const timeout = setTimeout(() => instance.process().kill(), 10000);
  try {
    await instance.close();
  } finally {
    clearTimeout(timeout);
  }
}
async function drag() {
  const grip = win.getByRole("separator", { name: "Browser width" });
  await grip.press("Home");
  const min = (await probe()).page;
  await grip.press("End");
  const max = (await probe()).page;
  assert.ok(max > min && (await probe()).chat >= 280);
  await grip.press("ArrowRight");
  assert.equal((await probe()).page, max - 16);
  const b = await grip.boundingBox();
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  await win.mouse.move(x, y);
  await win.mouse.down();
  await win.mouse.move(x + 220, y, { steps: 10 });
  await win.mouse.up();
  await wait(150);
  const end = (await probe()).page;
  assert.ok(Math.abs(end - Math.max(min, max - 236)) <= 1, JSON.stringify({ min, max, end }));
  const slot = await win.locator(".browser-spot").boundingBox();
  const page = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].contentView.children.find(v => v.webContents?.getURL().includes("127.0.0.1"))?.getBounds());
  for (const k of ["x", "y", "width", "height"]) assert.ok(Math.abs(slot[k] - page[k]) <= 1, JSON.stringify({ slot, page }));
}
try {
  await start();
  await measure("open");
  await measure("hide");
  await measure("show");
  await warning();
  await drag();
  const samples = [];
  for (const w of [1440, 1100, 960, 800, 640]) {
    await size(w);
    await wait(200);
    const sample = await probe();
    samples.push(sample);
    console.log(JSON.stringify(sample));
    if (process.env.LAYOUT_SHOTS) await win.screenshot({ path: path.join(out, process.env.LAYOUT_SHOTS + w + ".png") });
  }
  assert.ok(samples[0].list && samples.every((s) => s.page >= 290 && s.chat >= 280 && s.grip >= 10));
  await drag();
  await warning();
  await win.locator(".detail-toolbar.with-back button").first().click();
  await win.locator(".row").filter({ hasText: "Sample chat 0" }).first().click();
  await win.locator(".browser-pane").waitFor();
  await size(1440);
  await win.getByRole("separator", {name: "Browser width"}).press("ArrowLeft");
  const chosen = (await probe()).page;
  await win.evaluate(async () => {
    const b = window.conversations.browser;
    for (let i = 0; i < 6; ++i) { await b.setShown(false); await b.setShown(true); }
    await b.setShown(false);
  });
  await win.locator(".browser-chip").click();
  await wait(300);
  assert.equal((await probe()).page, chosen);
  await win.locator(".row").filter({ hasText: "Sample chat 1" }).click();
  await win.locator(".detail-title").getByText("Sample chat 1").waitFor();
  await win.locator(".detail-title").getByText(/107 prompts/).waitFor();
  await win.locator(".transcript").getByText("Sample reply 107").waitFor();
  await win.locator(".row").filter({ hasText: "Sample chat 0" }).click();
  await win.locator(".detail-title").getByText("Sample chat 0").waitFor();
  await win.locator(".browser-pane").waitFor();
  const popups = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL().endsWith("/popup")).length);
  await app.evaluate(async ({ webContents }, base) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL() === base + "/a");
    await wc.executeJavaScript("window.open('/popup','sample','width=410,height=390'); void 0", true);
  }, base);
  for (let i = 0; i < 40 && !(await popups()); ++i) await wait(100);
  assert.equal(await popups(), 1);
  const visiblePopup = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
    .some((w) => w.webContents.getURL().endsWith("/popup") && w.isVisible()));
  await win.locator(".row").filter({ hasText: "Sample chat 1" }).click();
  await win.locator(".browser-pane").waitFor({ state: "hidden" });
  assert.equal(await visiblePopup(), false);
  await win.locator(".row").filter({ hasText: "Sample chat 0" }).click();
  await win.locator(".browser-pane").waitFor();
  assert.equal(await visiblePopup(), true);
  await win.evaluate(async () => {
    const b = window.conversations.browser;
    await b.close((await b.state()).activeId);
  });
  await win.locator(".browser-pane").waitFor({ state: "hidden" });
  assert.equal(await popups(), 0, "closing the opener also removes its popup");
  // Hold back the first page after the header, then fail it. This instance
  // closes immediately afterwards, before the rest of the browser tests.
  const page = await win.evaluate((id) => window.conversations.list.items(id, null, 150), ids[1]);
  assert.ok(page.firstSeq > 0);
  await app.evaluate(({ ipcMain }, { page, id }) => {
    ipcMain.removeHandler("list:items");
    let first = true;
    ipcMain.handle("list:items", async (_, chat) => {
      if (chat === id && first) {
        first = false;
        await new Promise((resolve) => { globalThis.finishRead = resolve; });
        throw new Error("Simulated read failure");
      }
      return page;
    });
  }, { page, id: ids[1] });
  await win.locator(".row").filter({ hasText: "Sample chat 1" }).click();
  await win.locator(".transcript").getByRole("status").filter({ hasText: "Loading messages…" }).waitFor();
  await app.evaluate(() => globalThis.finishRead());
  await win.locator(".transcript").getByRole("button", { name: "Try again" }).click();
  await win.locator(".transcript").getByText("Sample reply 107").waitFor();
  console.log("Long chat loaded after retry");
  await shutdown();
  await start();
  await win.evaluate((base) => window.conversations.browser.open(base + "/restart"), base);
  await win.locator(".browser-pane").waitFor();
  assert.equal((await probe()).page, chosen);
  console.log("Browser layout passed", { chosen });
  const { checkChats } = await import("./browser-chats.fixture.mjs");
  await checkChats({ app, win, ids, base });
} finally {
  await shutdown();
  server.close();
}
