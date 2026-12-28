// The phone link end to end, in the sandbox: the sandbox app (the PC) joins a relay running
// here (cd relay && npm run dev), the phone app (dist-phone, in Chrome at a phone's size)
// asks to be allowed, the PC's "Allow this phone?" says yes, and the phone then lists the
// chats and opens one, through the relay.
//   node test/e2e/phone-link.e2e.mjs <shots dir> [ws://127.0.0.1:8787]
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { answerPhones } from "../helpers/phone-card.mjs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { _electron as electron, chromium } from "playwright";
import { launchEnv, sandboxEnv } from "../../scripts/dev-sandbox.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const out = path.resolve(process.argv[2] ?? path.join(root, "test-results"));
const relay = process.argv[3] ?? "ws://127.0.0.1:8787";
fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 30_000, step = 300) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await wait(step);
  }
  return null;
}

const devices = path.join(sandboxEnv.CLAUDE_SYNC_HOME, "repo", "_devices");
const readJson = (p) => {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return null;
  }
};
const startedAt = Date.now();

// The phone app, served the way the Android app loads it (static files).
const dist = path.join(root, "dist-phone");
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".map": "application/json", ".svg": "image/svg+xml" };
const server = http.createServer((req, res) => {
  const p = path.join(dist, decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/$/, "/index.html"));
  if (!p.startsWith(dist) || !fs.existsSync(p)) return res.writeHead(404).end();
  res.writeHead(200, { "content-type": types[path.extname(p)] ?? "application/octet-stream" }).end(fs.readFileSync(p));
});
await new Promise((r) => server.listen(5298, "127.0.0.1", r));

// (A copy of a workspace that has its room already keeps it.)
const hadRoom = fs.existsSync(path.join(devices, "relay.json"));
const app = await electron.launch({ args: [root], cwd: root, env: launchEnv({ CONVERSATIONS_RELAY_URL: relay, CONVERSATIONS_PHONE_LINK_DELAY_MS: "1500", CONVERSATIONS_FAKE_POWER: "1" }), colorScheme: "light", timeout: 60_000 });
let browser;
try {
  const win = await app.firstWindow();
  // "Allow this phone?" is a card over the window: answered here, and what it said is kept.
  const ask = answerPhones(win, { shot: path.join(out, "pc-allow-phone.png") });

  const relayCfg = await until(() => readJson(path.join(devices, "relay.json")), 40_000);
  check("the PC set up the workspace's room", !!relayCfg?.room && (relayCfg.url === relay || hadRoom), JSON.stringify(relayCfg));
  const keys = await until(() => {
    try {
      return fs.readdirSync(path.join(devices, "keys")).map((f) => ({ slug: f.replace(/\.json$/, ""), ...readJson(path.join(devices, "keys", f)) })).filter((k) => k.key);
    } catch {
      return null;
    }
  }, 20_000);
  check("the PC published its key", keys?.length >= 1, keys?.map((k) => k.name).join(", "));

  const link = { name: "Sandbox", repo: "sandbox/standin", url: relayCfg.url, room: relayCfg.room, pcs: keys.map((k) => ({ slug: k.slug, name: k.name, key: k.key, device: k.device })) };
  browser = await chromium.launch({ channel: "chrome" });
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: "Mozilla/5.0 (Linux; Android 15; A065 Build/AP3A) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36", colorScheme: "light" });
  const phone = await ctx.newPage();
  const logs = [];
  phone.on("console", (m) => logs.push(m.text()));
  const shot = (name) => phone.screenshot({ path: path.join(out, `phone-${name}.png`) });
  phone.on("pageerror", (e) => logs.push(`ERROR ${e.message}`));
  await phone.goto(`http://127.0.0.1:5298/#link=${encodeURIComponent(Buffer.from(JSON.stringify(link)).toString("base64"))}`);

  const code = await until(() => phone.evaluate(() => document.querySelector(".phone-setup .code")?.getAttribute("aria-label")), 15_000);
  await phone.screenshot({ path: path.join(out, "phone-allow.png") });
  check("the phone shows its code while it waits", /^Code \d{4}$/.test(code ?? ""), code ?? "");

  // Before its request is on GitHub, the PC doesn't ask (a relay could have made it up).
  await wait(6000);
  const early = ask.said.length;
  check("without a request on GitHub the PC doesn't ask", early === 0, `${early} asked`);

  // The phone's request, as the phone writes it through GitHub (here, straight into the stand-in).
  const stored = await phone.evaluate(() => JSON.parse(localStorage.getItem("conversations.phone.key")));
  const raw = Buffer.from(stored.publicKey.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  const id = Buffer.from(await crypto.subtle.digest("SHA-256", raw)).toString("base64url").slice(0, 22);
  const writeReq = (key) => {
    const changes = Buffer.from(JSON.stringify([{ path: `requests/${id}.json`, value: { id, key, name: "A065", at: new Date().toISOString() } }])).toString("base64");
    const r = spawnSync(process.execPath, [sandboxEnv.CONVERSATIONS_ENGINE, "devices-write", "--json", "--changes", changes], { env: launchEnv(), encoding: "utf8" });
    return r.stdout.trim().split("\n").pop();
  };
  // A request with a different key (someone else's) still gets no dialog.
  writeReq("BAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
  await wait(9000);
  check("a request with another key gets no dialog either", ask.said.length === 0);
  check("the phone's own request is written", /"ok":true/.test(writeReq(stored.publicKey)));

  const asked = await until(() => ask.said.length && ask.said, 30_000);
  check("the PC asked whether to allow the phone", !!asked);
  check("…showing the same code", !!asked && asked[0].includes(code.slice(5).split("").join(" ")), asked?.[0]?.split("\n").find((l) => l.startsWith("Code")));

  const phoneFile = await until(() => {
    try {
      return fs.readdirSync(path.join(devices, "phones")).map((f) => readJson(path.join(devices, "phones", f))).find((r) => Date.parse(r?.allowedAt) >= startedAt - 1000);
    } catch {
      return null;
    }
  }, 20_000);
  check("allowing it recorded the phone for the other PCs", !!phoneFile?.key && phoneFile.allowedBy === "Home PC", phoneFile ? `${phoneFile.name}, by ${phoneFile.allowedBy}` : "");

  // Home, with the message box ready; the chats are in the drawer.
  const home = await until(() => phone.evaluate(() => document.querySelectorAll(".ph-home .recent button").length || null), 45_000);
  await shot("home");
  check("home shows the last chats", !!home, `${home}`);
  check("…over a message box, with nothing for a new chat to pick", (await phone.locator(".composer textarea").count()) === 1);
  const openDrawer = async () => {
    await phone.locator(".ph-header button").first().click();
    return until(() => phone.evaluate(() => document.querySelectorAll(".ph-drawer .ph-row.two").length || null), 15_000);
  };
  const rows = await openDrawer();
  await phone.waitForTimeout(500);
  await shot("drawer");
  check("the drawer lists the PC's chats", rows > 0, `${rows} rows`);
  await phone.locator(".ph-drawer .ph-row.two").nth(2).click();
  const items = await until(() => phone.evaluate(() => document.querySelectorAll(".transcript > *").length || null), 20_000);
  await phone.waitForTimeout(800);
  await shot("chat");
  check("a chat opens with its messages", items > 0, `${items} items`);
  check("the bar at the bottom stays in a chat", await phone.locator(".ph-bar").isVisible());

  // The chat's name opens its menu.
  await phone.locator(".ph-header.chat .mid").click();
  const menu = await until(() => phone.evaluate(() => [...document.querySelectorAll(".ph-menu .t")].map((x) => x.textContent).join(",") || null), 5_000);
  await phone.waitForTimeout(400);
  await shot("title-menu");
  check("its name opens its menu", /Rename/.test(menu ?? "") && /Archive/.test(menu ?? ""), menu);
  await phone.locator(".ph-scrim").last().click({ position: { x: 200, y: 880 } });
  await phone.waitForTimeout(400);

  // The model: a sheet by ability, across the bottom of the screen.
  await phone.click('.chip[aria-label="Model"]');
  const sheet = await until(() => phone.evaluate(() => (document.querySelector(".menu.model-menu") ? [...document.querySelectorAll(".menu.model-menu .menu-heading")].map((h) => h.textContent) : null)), 10_000);
  await phone.waitForTimeout(600);
  await shot("model-sheet");
  const at = await phone.evaluate(() => {
    const r = document.querySelector(".menu.model-menu")?.getBoundingClientRect();
    return r ? { left: Math.round(r.left), top: Math.round(r.top), bottom: Math.round(r.bottom), w: Math.round(r.width), vw: window.innerWidth, vh: window.innerHeight } : null;
  });
  check("the model sheet is grouped by ability", !!sheet?.includes("Most capable"), JSON.stringify(sheet));
  check("…and is a bottom sheet across the screen", !!at && at.left === 0 && Math.abs(at.w - at.vw) <= 1 && Math.abs(at.bottom - at.vh) <= 1, JSON.stringify(at));
  await phone.mouse.click(200, Math.max(10, at.top - 15));
  await phone.waitForTimeout(500);
  check("tapping outside closes it", (await phone.locator(".menu.model-menu").count()) === 0);

  // The + button: the phone's own picker; a photo becomes an attachment.
  const png = path.join(out, "attach-test.png");
  fs.writeFileSync(png, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
  const [chooser] = await Promise.all([phone.waitForEvent("filechooser", { timeout: 10_000 }), phone.click("button[aria-label^='Attach']")]);
  await chooser.setFiles(png);
  const attached = await until(() => phone.evaluate(() => document.querySelectorAll(".attach-chip").length || null), 10_000);
  check("the + button attaches a photo from the phone", !!attached, `${attached} attached`);
  await phone.locator(".attach-chip .remove").first().click().catch(() => {});

  // Search.
  await openDrawer();
  await phone.click(".ph-drawer .find");
  await phone.fill(".ph-find input", "colour");
  const hits = await until(() => phone.evaluate(() => document.querySelectorAll(".ph-cell.hit").length || null), 15_000);
  await shot("search");
  check("search finds chats on the PC", hits > 0, `${hits} hits`);
  await phone.locator(".ph-page.search button").first().click();

  // Needs you, and Percy.
  await phone.click(".ph-bar button[aria-label^='Needs you']");
  await phone.waitForTimeout(800);
  await shot("needs");
  const news = await phone.evaluate((s) => window.conversations && s, true);
  check("Needs you opens", news && (await phone.locator(".ph-tab.on, .ph-app").count()) > 0);
  await phone.click(".ph-bar button[aria-label^='Percy']");
  await phone.waitForTimeout(1200);
  await shot("percy");
  const percy = await phone.evaluate(() => window.conversations.percy.state().then((s) => (s ? typeof s.settings.on : "null"), (e) => e.message));
  check("Percy answers the phone", percy === "boolean", percy);
  await phone.click(".ph-bar button[aria-label='Chats']");

  // Settings, a PC's own sheet: keep awake, and shutting down asks first (pretend shutdown in tests).
  await openDrawer();
  await phone.locator(".ph-drawer .foot button").first().click();
  await phone.waitForTimeout(800);
  await shot("settings");
  check("settings open", (await phone.locator(".ph-page").last().innerText()).includes("Notify me"));
  await phone.locator(".ph-page .ph-cell", { hasText: "Your PCs" }).first().click();
  await phone.waitForTimeout(1200);
  await shot("pcs");
  await phone.locator(".ph-page").last().locator(".ph-cell").first().click();
  await until(() => phone.evaluate(() => !!document.querySelector(".sheet-row.danger") || null), 10_000);
  await phone.waitForTimeout(400);
  await shot("pc-sheet");
  await phone.click("button[role=switch][aria-label^='Keep']");
  const awake = await until(() => readJson(path.join(sandboxEnv.CONVERSATIONS_DATA_DIR, "phone-link-settings.json"))?.keepAwake === true, 10_000);
  check("keep awake reaches the PC", !!awake);
  await phone.click("button[role=switch][aria-label^='Keep']");
  await phone.locator(".sheet-row.danger").click();
  const confirmTitle = await until(() => phone.evaluate(() => [...document.querySelectorAll("h2")].map((h) => h.textContent).find((t) => t?.startsWith("Shut down")) ?? null), 5_000);
  await phone.waitForTimeout(400);
  await shot("pc-confirm");
  check("Shut down asks first", !!confirmTitle, confirmTitle ?? "");
  await phone.locator(".big-button.danger").click();
  const powered = await until(() => fs.readFileSync(path.join(sandboxEnv.CONVERSATIONS_DATA_DIR, "app.log"), "utf8").split(/\r?\n/).slice(-20).some((l) => l.includes("(test) would shut down")), 15_000);
  check("…and then the PC is asked to shut down", !!powered);
  await phone.waitForTimeout(2200);

  // What each part of the app asks for, answered by a real PC; and what it mustn't do for a phone.
  const answers = await phone.evaluate(async () => {
    const c = window.conversations;
    const say = (p) => p.then(() => "ok", (e) => e.message);
    const id = await c.list.conversations({ scope: { kind: "all" }, filter: "all" }).then((r) => r.rows[0]?.id ?? null);
    return {
      automations: await say(c.automations.list()),
      follow: await say(c.follow.view()),
      pairing: await say(c.guide.pairing()),
      servers: await say(c.server.list()),
      chatgpt: await say(c.codex.usage()),
      switch: await say(c.workspace.switch("main")),
      create: await say(c.automations.create({})),
      shell: await say(c.chat.send(null, "whoami", { shell: true })),
      folder: await say(c.chat.send(null, "hi", { folder: "C:\\Windows" })),
      mcp: await say(c.chat.mcp(id, null, "C:\\Windows")),
    };
  });
  for (const k of ["automations", "follow", "pairing", "servers", "chatgpt"]) check(`the PC answers: ${k}`, answers[k] === "ok", answers[k]);
  check("what only makes sense at the PC is refused", /can't be used from a phone/.test(answers.switch) && /can't be used from a phone/.test(answers.create), answers.switch);
  check("a phone can't run shell commands", /only run from the PC/.test(answers.shell), answers.shell);
  check("…nor start a chat in any folder", /starts on the PC/.test(answers.folder), answers.folder);
  check("/mcp for another folder is refused", /listed on the PC/.test(answers.mcp), answers.mcp);
  check("allowing it took the request away", !fs.existsSync(path.join(devices, "requests", `${id}.json`)));

  // Back to the front after being away: the phone greets the PC again and reads what it missed.
  const caughtUp = await phone.evaluate(
    () =>
      new Promise((resolve) => {
        window.addEventListener("app:resync-chat", () => resolve(true), { once: true });
        document.dispatchEvent(new Event("visibilitychange"));
        setTimeout(() => resolve(false), 8000);
      }),
  );
  check("coming back to the front, it catches up", caughtUp === true);

  // Closing the app and opening it again: back in, by itself.
  await phone.reload();
  const again = await until(() => phone.evaluate(() => document.querySelectorAll(".ph-home .recent button").length || null), 45_000);
  check("reopened, the app reconnects and shows the chats again", !!again, `${again}`);

  // A phone that writes itself into the allowed list (a removed one, or anyone with the GitHub
  // sign-in) isn't let in silently: this PC asks, saying where it was allowed.
  const before = ask.said.length;
  const ctx2 = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true });
  const p2 = await ctx2.newPage();
  await p2.goto(`http://127.0.0.1:5298/#link=${encodeURIComponent(Buffer.from(JSON.stringify(link)).toString("base64"))}`);
  await until(() => p2.evaluate(() => !!localStorage.getItem("conversations.phone.key")), 15_000);
  const k2 = await p2.evaluate(() => JSON.parse(localStorage.getItem("conversations.phone.key")).publicKey);
  const id2 = Buffer.from(await crypto.subtle.digest("SHA-256", Buffer.from(k2.replace(/-/g, "+").replace(/_/g, "/"), "base64"))).toString("base64url").slice(0, 22);
  const forged = Buffer.from(JSON.stringify([{ path: `phones/${id2}.json`, value: { id: id2, key: k2, name: "Other phone", allowedBy: "Uni PC", allowedAt: new Date().toISOString() } }])).toString("base64");
  spawnSync(process.execPath, [sandboxEnv.CONVERSATIONS_ENGINE, "devices-write", "--json", "--changes", forged], { env: launchEnv(), encoding: "utf8" });
  // Answered "Don't allow" this time.
  ask.answer = false;
  const asked2 = await until(() => ask.said.length > before && ask.said.at(-1), 40_000);
  check("a phone only written into the list on GitHub is asked about here", !!asked2 && /You allowed it on Uni PC already/.test(asked2), asked2?.split("\n")[0]);
  const listed2 = await p2.evaluate(() => document.querySelectorAll(".ph-row, .ph-home .recent button").length);
  check("…and saying no keeps it out", listed2 === 0, `${listed2} rows`);
  await ctx2.close();

  const errors = logs.filter((l) => l.startsWith("ERROR"));
  check("no errors on the phone", errors.length === 0, errors.slice(0, 3).join(" | "));
} finally {
  await browser?.close();
  await app.close().catch(() => {});
  server.close();
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
