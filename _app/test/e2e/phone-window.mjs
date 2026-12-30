// The phone app at a phone's size (dist-phone, in Chrome, with real touches), linked to the sandbox app
// as its PC through a relay on this PC. For what has to be right on a phone and needs no Android.
//   cd relay && npm run dev
//   PIGEON_TEST_RELAY=ws://127.0.0.1:8787 npx vite build -c vite.phone.config.ts
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { _electron as electron, chromium } from "playwright";
import { launchEnv, sandboxEnv } from "../../scripts/dev-sandbox.mjs";
import { answerPhones } from "../helpers/phone-card.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(100)) {
    const v = await Promise.resolve(fn()).catch(() => null);
    if (v) return v;
  }
  return null;
};
const json = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".svg": "image/svg+xml" };

/** `ready` runs in the PC's app before the phone is let in; `run` gets the phone's page with the app on it. Returns how many checks failed. */
export async function inWindow({ out, relay = "ws://127.0.0.1:8787", env = {}, ready }, run) {
  fs.mkdirSync(out, { recursive: true });
  let failed = 0;
  const check = (name, ok, detail = "") => (console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  (${typeof detail === "string" ? detail : JSON.stringify(detail)})` : ""}`), ok || failed++);
  const devices = path.join(sandboxEnv.CLAUDE_SYNC_HOME, "repo", "_devices");
  const dist = path.join(root, "dist-phone");
  const server = http.createServer((req, res) => {
    const p = path.join(dist, decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/$/, "/index.html"));
    if (!p.startsWith(dist) || !fs.existsSync(p)) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": types[path.extname(p)] ?? "application/octet-stream" }).end(fs.readFileSync(p));
  });
  await new Promise((r) => server.listen(5298, "127.0.0.1", r));
  let phone;
  const app = await electron.launch({ args: [root], cwd: root, env: launchEnv({ CONVERSATIONS_TEST_RELAY: relay, CONVERSATIONS_PHONE_LINK_DELAY_MS: "1000", CONVERSATIONS_FAKE_POWER: "1", CONVERSATIONS_TEST_PERCY: "1", ...env }), colorScheme: "light", timeout: 60_000 });
  let browser;
  try {
    const win = await app.firstWindow();
    answerPhones(win);
    await app.evaluate(ready);
    const room = await until(() => json(path.join(devices, "relay.json")), 40_000);
    const pcs = await until(() => fs.readdirSync(path.join(devices, "keys")).map((f) => ({ slug: f.replace(/\.json$/, ""), ...json(path.join(devices, "keys", f)) })));
    const link = Buffer.from(JSON.stringify({ name: "Sandbox", repo: "sandbox/standin", ...room, url: relay, pcs })).toString("base64");
    browser = await chromium.launch({ channel: "chrome" });
    const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: "Mozilla/5.0 (Linux; Android 15; A065 Build/AP3A) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36", colorScheme: "light" });
    phone = await ctx.newPage();
    const errors = [];
    phone.on("pageerror", (e) => errors.push(e.message));
    await phone.goto(`http://127.0.0.1:5298/#link=${encodeURIComponent(link)}`);
    const pub = await until(() => phone.evaluate(() => JSON.parse(localStorage.getItem("conversations.phone.key"))?.publicKey));
    const id = Buffer.from(await crypto.subtle.digest("SHA-256", Buffer.from(pub, "base64url"))).toString("base64url").slice(0, 22);
    await wait(1500);
    spawnSync(process.execPath, [sandboxEnv.CONVERSATIONS_ENGINE, "devices-write", "--json", "--changes", Buffer.from(JSON.stringify([{ path: `requests/${id}.json`, value: { id, key: pub, name: "A065", at: new Date().toISOString() } }])).toString("base64")], { env: launchEnv() });
    await phone.locator(".ph-bar").waitFor({ timeout: 60_000 });
    const shot = (name) => phone.screenshot({ path: path.join(out, `phone-${name}.png`) });
    await run({ app, phone, ctx, check, shot });
    check("nothing went wrong on the way", !errors.length, errors);
  } catch (e) {
    check("the test ran to its end", false, e.stack);
    await phone?.screenshot({ path: path.join(out, "phone-wrong.png") }).catch(() => {});
  } finally {
    await browser?.close();
    await app.evaluate(() => void globalThis.percyTest?.service()?.setSettings({ on: false })).catch(() => {});
    await app.close().catch(() => {});
    server.close();
  }
  console.log(failed ? `${failed} failed` : "all passed");
  return failed;
}
