// Reactions in Percy's chat on the phone, end to end: the sandbox app is the PC, the phone app
// (dist-phone, in Chrome at a phone's size, with real touches) is linked to it through a relay here.
//   cd relay && npm run dev
//   PIGEON_TEST_RELAY=ws://127.0.0.1:8787 npx vite build -c vite.phone.config.ts
//   node test/e2e/phone-react.e2e.mjs <shots dir> [ws://127.0.0.1:8787]
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { _electron as electron, chromium } from "playwright";
import { launchEnv, sandboxEnv } from "../../scripts/dev-sandbox.mjs";
import { answerPhones } from "../helpers/phone-card.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const out = path.resolve(process.argv[2] ?? path.join(root, "test-results"));
const relay = process.argv[3] ?? "ws://127.0.0.1:8787";
fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, detail = "") => (console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  (${typeof detail === "string" ? detail : JSON.stringify(detail)})` : ""}`), ok || failed++);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(200)) {
    const v = await Promise.resolve(fn()).catch(() => null);
    if (v) return v;
  }
  return null;
};
const json = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const devices = path.join(sandboxEnv.CLAUDE_SYNC_HOME, "repo", "_devices");
const dist = path.join(root, "dist-phone");
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".svg": "image/svg+xml" };
const server = http.createServer((req, res) => {
  const p = path.join(dist, decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/$/, "/index.html"));
  if (!p.startsWith(dist) || !fs.existsSync(p)) return res.writeHead(404).end();
  res.writeHead(200, { "content-type": types[path.extname(p)] ?? "application/octet-stream" }).end(fs.readFileSync(p));
});
await new Promise((r) => server.listen(5298, "127.0.0.1", r));

const app = await electron.launch({ args: [root], cwd: root, env: launchEnv({ CONVERSATIONS_TEST_RELAY: relay, CONVERSATIONS_PHONE_LINK_DELAY_MS: "1000", CONVERSATIONS_FAKE_POWER: "1", CONVERSATIONS_TEST_PERCY: "1" }), colorScheme: "light", timeout: 60_000 });
let browser;
try {
  const win = await app.firstWindow();
  answerPhones(win);
  await app.evaluate(({ powerMonitor }) => {
    powerMonitor.getSystemIdleTime = () => 9999;
    const t = globalThis.percyTest;
    // (No model thinks in a test: what you write gets a thumbs up, and nothing else happens.)
    t.ports.brain = { think: async (a) => (a.tools?.list.some((x) => x.name === "react") ? (await a.tools.call("react", { emoji: "👍", says_it_all: true }), { text: "You're welcome.", tokens: 10 }) : { text: null, tokens: 0, error: { kind: "other", message: "test" } }) };
    t.service().setSettings({ on: true });
    const c = t.service().core;
    // (The sandbox keeps what earlier tests said.)
    for (const kind of ["msg", "rx"]) for (const k of c.store.keys(kind)) c.store.set(`${kind}:${k}`, null);
    c.post({ kind: "answer", read: true, text: "Morning! Quiet night, mostly. Both jobs you left went through fine.\n\nThe third one's stuck though. A test keeps failing in the [checkout page](https://example.com/). I had a go and got nowhere, so that one's yours." });
    c.post({ kind: "you", read: true, text: "Yes, do both" });
    c.post({ kind: "answer", read: true, text: "On it.\n\nSent. And the mailer is running now. I'll tell you how it ends.", sites: [{ url: "https://kiln.example/letters", site: "kiln.example", pc: { id: "attic", name: "Attic PC" } }] });
  });
  const room = await until(() => json(path.join(devices, "relay.json")), 40_000);
  const pcs = await until(() => fs.readdirSync(path.join(devices, "keys")).map((f) => ({ slug: f.replace(/\.json$/, ""), ...json(path.join(devices, "keys", f)) })));
  const link = Buffer.from(JSON.stringify({ name: "Sandbox", repo: "sandbox/standin", ...room, url: relay, pcs })).toString("base64");
  browser = await chromium.launch({ channel: "chrome" });
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, permissions: ["clipboard-read", "clipboard-write"], userAgent: "Mozilla/5.0 (Linux; Android 15; A065 Build/AP3A) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36", colorScheme: "light" });
  const phone = await ctx.newPage();
  const errors = [];
  phone.on("pageerror", (e) => errors.push(e.message));
  await phone.goto(`http://127.0.0.1:5298/#link=${encodeURIComponent(link)}`);
  const pub = await until(() => phone.evaluate(() => JSON.parse(localStorage.getItem("conversations.phone.key"))?.publicKey));
  const id = Buffer.from(await crypto.subtle.digest("SHA-256", Buffer.from(pub, "base64url"))).toString("base64url").slice(0, 22);
  await wait(1500);
  spawnSync(process.execPath, [sandboxEnv.CONVERSATIONS_ENGINE, "devices-write", "--json", "--changes", Buffer.from(JSON.stringify([{ path: `requests/${id}.json`, value: { id, key: pub, name: "A065", at: new Date().toISOString() } }])).toString("base64")], { env: launchEnv() });
  await phone.locator(".ph-bar").waitFor({ timeout: 60_000 });
  await phone.locator(".ph-bar button").nth(2).click();
  const his = phone.locator(".ph-percy .percy-bubble[data-n]");
  await his.nth(3).waitFor();
  await wait(600);

  const cdp = await ctx.newCDPSession(phone);
  const shot = (name) => phone.screenshot({ path: path.join(out, `phone-${name}.png`) });
  const rect = (l) => l.evaluate((x) => { const r = x.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; });
  const touch = async (x, y, ms) => {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await wait(ms);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  // (Lifted soon after it counts as held, which is when a tap could still come of it.)
  const hold = async (l, ms = 540) => {
    const r = await rect(l);
    await touch(r.left + 60, r.top + r.height / 2, ms);
    await wait(300);
  };
  const reacted = () => app.evaluate(() => Object.values(globalThis.percyTest.service().core.state().reactions).flat().map((r) => `${r.by} ${r.n} ${r.emoji}`).sort().join());
  const sheet = phone.locator(".ph-react");
  const choices = sheet.locator(".percy-choices");

  check("a website to sign in to: the phone says on which PC, and has no button for it", /^kiln\.example\s+Sign in on Attic PC$/.test((await phone.locator(".percy-site").innerText()).trim()), await phone.locator(".percy-site").innerText());
  await shot("percy-site");
  check("no smile on the phone", !(await phone.locator(".percy-smile").count()));
  await touch(...(await rect(his.last()).then((r) => [r.left + 60, r.top + 20])), 60);
  await wait(500);
  check("a tap on a bubble does nothing", !(await sheet.count()));
  // (Its link in the middle of it: held, it doesn't open; the lift right after closes nothing.)
  const middle = await rect(his.nth(3));
  await hold(his.nth(3));
  check("holding one opens the choice, and lifting the finger leaves it open", (await sheet.count()) === 1);
  for (let i = 0; i < 4; i++) {
    await phone.touchscreen.tap(300, 860);
    await sheet.waitFor({ state: "detached", timeout: 3000 }).catch(() => {});
    await hold(his.nth(3), 500 + 60 * i);
    if ((await sheet.count()) !== 1) check(`and again, held for ${500 + 60 * i} ms`, false);
  }
  const [six, lifted, menu] = [await rect(choices), await rect(sheet.locator(".lifted")), await rect(sheet.locator(".ph-menu"))];
  check("the bubble stays where it was, the six over it, Copy under it", Math.abs(lifted.top - middle.top) < 1 && Math.abs(lifted.left - middle.left) < 1 && six.bottom <= lifted.top - 7 && menu.top >= lifted.bottom + 7 && six.height === 56 && six.right <= 412, { six, lifted, menu, middle });
  await shot("react");
  await choices.getByRole("button", { name: "Heart" }).tap();
  check("your heart shows at once", (await phone.locator(".percy-said .percy-rx").count()) === 1 && !(await sheet.count()));
  check("and the PC keeps it", !!(await until(async () => (await reacted()) === "you 1 ❤️")), await reacted());
  await phone.locator(".percy-said .percy-rx").tap();
  await sheet.waitFor();
  check("a tap on it opens the choice, with yours marked", (await choices.locator('[aria-pressed="true"]').getAttribute("aria-label")) === "Heart");
  await wait(650);
  await choices.getByRole("button", { name: "Thumbs up" }).tap();
  check("changed, not added", !!(await until(async () => (await reacted()) === "you 1 👍")) && (await phone.locator(".percy-said .percy-rx").count()) === 1, await reacted());
  // From the PC: it shows here.
  await app.evaluate(() => {
    const c = globalThis.percyTest.service().core;
    const m = Object.values(c.state().messages).find((x) => x.text.startsWith("Morning"));
    c.react("you", m.id, 0, "❤️");
  });
  check("one from the PC shows here", !!(await until(async () => (await phone.locator(".percy-said .percy-rx").count()) === 2)));
  // The way out: Copy, beside it, and a link that is held.
  await hold(his.nth(1));
  check("a held link isn't followed", (await sheet.count()) === 1 && ctx.pages().length === 1);
  await wait(400);
  await shot("react-long");
  await sheet.getByRole("button", { name: "Copy" }).tap();
  const copied = await until(() => phone.evaluate(() => navigator.clipboard.readText()));
  check("Copy takes what it says", copied?.startsWith("The third one's stuck though. A test keeps failing in the checkout page.") && !/❤|👍/.test(copied), copied);
  await hold(his.nth(3));
  await wait(300);
  await phone.touchscreen.tap(300, 860);
  check("a tap beside it closes it", !!(await until(async () => !(await sheet.count()))) && (await reacted()) === "you 0 ❤️,you 1 👍", await reacted());
  // His, on what you write.
  await phone.getByLabel("Message Percy").fill("Perfect, thanks!");
  await phone.locator(".ph-percy .go").tap();
  check("he reacts instead of writing", !!(await until(async () => (await phone.locator(".you .percy-rx").count()) === 1 && !(await phone.locator(".percy-typing").count()))) && (await his.count()) === 4);
  await phone.evaluate(() => document.activeElement?.blur());
  await wait(900);
  const places = await phone.evaluate(() => [...document.querySelectorAll(".percy-rx")].map((x) => { const b = x.parentElement, r = x.getBoundingClientRect(), n = b.nextElementSibling?.getBoundingClientRect(); return { inside: r.left >= 0 && r.right <= innerWidth, clear: !n || r.bottom <= n.top || r.left > n.right }; }));
  check("none covers what comes next", places.length === 3 && places.every((p) => p.inside && p.clear), places);
  await shot("reactions");
  await phone.emulateMedia({ colorScheme: "dark" });
  await wait(300);
  await shot("reactions-dark");
  await phone.emulateMedia({ colorScheme: "light" });
  // Taken off again.
  await phone.locator(".percy-said .percy-rx").last().tap();
  await wait(700);
  await choices.getByRole("button", { name: "Thumbs up" }).tap();
  check("the same one again takes it off", !!(await until(async () => (await reacted()) === "him 0 👍,you 0 ❤️")), await reacted());
  // A PC that doesn't know reactions: the chat as it was.
  await app.evaluate(() => {
    const c = globalThis.percyTest.service().core;
    const state = c.state.bind(c);
    c.state = () => { const { reactions, ...rest } = state(); return rest; };
    c.post({ kind: "answer", read: true, text: "From an older Pigeon." });
  });
  await phone.getByText("From an older Pigeon.").waitFor();
  await hold(his.last());
  check("from a PC with an older Pigeon there are none, and holding does nothing", !(await phone.locator(".percy-rx").count()) && !(await sheet.count()));
  check("nothing went wrong on the way", !errors.length, errors);
} catch (e) {
  check("the test ran to its end", false, e.stack);
} finally {
  await browser?.close();
  await app.evaluate(() => void globalThis.percyTest?.service()?.setSettings({ on: false })).catch(() => {});
  await app.close().catch(() => {});
  server.close();
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
