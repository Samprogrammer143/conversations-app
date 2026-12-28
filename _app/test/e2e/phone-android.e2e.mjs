// The app on Android itself (an emulator that's on), with the sandbox app as its PC: allowed, then
// Percy writes while the app is away, and his message is a notification that opens his chat.
//   node test/e2e/phone-android.e2e.mjs <shots dir> <emulator serial>
import fs from "node:fs";
import path from "node:path";
import { answerPhones } from "../helpers/phone-card.mjs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { _electron as electron } from "playwright";
import { launchEnv, sandboxEnv } from "../../scripts/dev-sandbox.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const out = path.resolve(process.argv[2]);
const serial = process.argv[3];
if (!/^emulator-\d+$/.test(serial ?? "")) throw new Error("Only on an emulator");
fs.mkdirSync(out, { recursive: true });
const adbExe = path.join(process.env.LOCALAPPDATA, "Android", "Sdk", "platform-tools", "adb.exe");
const adb = (...a) => spawnSync(adbExe, ["-s", serial, ...a], { encoding: "utf8" }).stdout;
const screen = (name) => fs.writeFileSync(path.join(out, `${name}.png`), spawnSync(adbExe, ["-s", serial, "exec-out", "screencap", "-p"], { maxBuffer: 1 << 26 }).stdout);
const APP = "com.samcan.conversations";
let failed = 0;
const check = (name, ok, detail = "") => (console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`), ok || failed++);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(300)) {
    const v = await Promise.resolve(fn()).catch(() => null);
    if (v) return v;
  }
  return null;
};
const json = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const devices = path.join(sandboxEnv.CLAUDE_SYNC_HOME, "repo", "_devices");

adb("shell", "pm", "clear", APP);
adb("shell", "am", "start", "-n", `${APP}/.MainActivity`);
const app = await electron.launch({ args: [root], cwd: root, env: launchEnv({ CONVERSATIONS_PHONE_LINK_DELAY_MS: "1000", CONVERSATIONS_FAKE_POWER: "1", CONVERSATIONS_TEST_PERCY: "1" }), timeout: 60_000 });
/** The app's page, by the WebView's own debugging (a debug build has it on). */
async function page() {
  const [t] = await (await fetch("http://127.0.0.1:9333/json")).json();
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r, j) => (ws.addEventListener("open", r), ws.addEventListener("error", j)));
  let n = 0;
  const waits = new Map();
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    waits.get(m.id)?.(m.result);
    waits.delete(m.id);
  });
  const send = (method, params) => new Promise((r, j) => (waits.set(++n, r), ws.send(JSON.stringify({ id: n, method, params })), setTimeout(() => j(new Error(`${method}: no answer`)), 10_000)));
  const evaluate = async (fn, arg) => {
    const r = await send("Runtime.evaluate", { expression: `(${fn})(${JSON.stringify(arg)})`, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "threw");
    return r.result.value;
  };
  const click = async (sel, i = 0) => {
    const at = await evaluate(([s, k]) => { const b = document.querySelectorAll(s)[k]?.getBoundingClientRect(); return b && { x: b.x + b.width / 2, y: b.y + b.height / 2 }; }, [sel, i]);
    if (!at) throw new Error(`${sel} isn't there`);
    await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
    await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  return { evaluate, click, close: () => ws.close() };
}
let phone;
try {
  answerPhones(await app.firstWindow());
  await app.evaluate(({ powerMonitor }) => {
    // (Nobody at the PC, whoever sits at it now: what's for the phone goes at once, not after a minute.)
    powerMonitor.getSystemIdleTime = () => 9999;
    // (No model thinks in a test.)
    globalThis.percyTest.ports.brain = { think: async () => ({ text: null, tokens: 0, error: { kind: "other", message: "test" } }) };
  });
  const relay = json(path.join(devices, "relay.json"));
  const pcs = fs.readdirSync(path.join(devices, "keys")).map((f) => ({ slug: f.replace(/\.json$/, ""), ...json(path.join(devices, "keys", f)) }));
  const link = Buffer.from(JSON.stringify({ name: "Sandbox", repo: "sandbox/standin", ...relay, pcs })).toString("base64");

  phone = await until(() => {
    const pid = adb("shell", "pidof", APP).trim();
    adb("forward", "tcp:9333", `localabstract:webview_devtools_remote_${pid}`);
    return page();
  }, 30_000);
  if (!phone) throw new Error("the app didn't open");
  // (Loaded first: an address given to a page still on its way is lost.)
  await until(() => phone.evaluate(() => location.host === "localhost" && document.readyState === "complete" && !!document.querySelector("#root button, body button")));
  await phone.evaluate((l) => ((location.hash = `link=${encodeURIComponent(l)}`), location.reload()), link);
  const key = await until(() => phone.evaluate(() => JSON.parse(localStorage.getItem("conversations.phone.key"))?.publicKey));
  const id = Buffer.from(await crypto.subtle.digest("SHA-256", Buffer.from(key, "base64url"))).toString("base64url").slice(0, 22);
  const changes = Buffer.from(JSON.stringify([{ path: `requests/${id}.json`, value: { id, key, name: "Emulator", at: new Date().toISOString() } }])).toString("base64");
  await wait(1500);
  spawnSync(process.execPath, [sandboxEnv.CONVERSATIONS_ENGINE, "devices-write", "--json", "--changes", changes], { env: launchEnv() });
  const home = await until(() => phone.evaluate(() => document.querySelectorAll(".ph-home .recent button").length || null), 60_000);
  const seen = [];
  for (let i = 0; i < 12; i++, await wait(300)) seen.push(await phone.evaluate(() => `${document.querySelectorAll(".ph-home .recent button").length}/${document.querySelectorAll(".ph-home .ph-rings").length}@${Math.round(performance.timeOrigin) % 1e6} ${document.querySelector(".ph-off")?.textContent ?? ""}`));
  screen("home");
  check("the app gets in and shows the last chats", !!home);
  check("...and they stay", seen.every((x) => !x.startsWith("0")), [...new Set(seen)].join(" | "));

  // (As a finger would: on it while it's in its place, not on its way with the hint.)
  await until(() => phone.evaluate(() => document.querySelector(".ph-header button").getBoundingClientRect().x < 20));
  await phone.click(".ph-header button");
  check("the menu button opens the drawer, the first time too", !!(await until(() => phone.evaluate(() => !!document.querySelector(".ph-app.drawer-open")), 5000)));
  await wait(900);
  screen("drawer");
  await phone.click(".ph-drawer .ph-row.two", 2);
  await wait(3000);
  screen("chat");
  await phone.click(".composer textarea");
  await wait(1800);
  screen("keyboard");
  adb("shell", "input", "keyevent", "4");
  await wait(800);
  adb("shell", "cmd", "uimode", "night", "yes");
  await wait(1500);
  screen("dark");
  adb("shell", "cmd", "uimode", "night", "no");
  await wait(800);
  // A finger, all the way across: the drawer follows and stays.
  adb("shell", "input", "touchscreen", "swipe", "300", "1000", "950", "1010", "200");
  check("a swipe right opens the drawer", !!(await until(() => phone.evaluate(() => !!document.querySelector(".ph-app.drawer-open")), 5000)));
  await wait(600);
  adb("shell", "input", "touchscreen", "swipe", "700", "1000", "100", "1010", "200");
  check("...and left closes it", !!(await until(() => phone.evaluate(() => !document.querySelector(".ph-app.drawer-open")), 5000)));
  // The keyboard up: everything about the message in one row, inside its box (narrow phones are 360).
  await wait(600); // (the screen is still on its way back)
  await phone.click(".composer textarea");
  await wait(1500);
  const row = await phone.evaluate(() => {
    const box = document.querySelector(".composer").getBoundingClientRect();
    const all = [...document.querySelectorAll(".composer-controls > *")].map((e) => e.getBoundingClientRect()).filter((r) => r.width && r.height);
    return { n: all.length, wide: innerWidth, menu: !!document.querySelector(".menu"), ok: all.every((r, i) => r.left >= box.left && r.right <= box.right && r.width >= 32 && (!i || r.left >= all[i - 1].right - 1)) };
  });
  screen("typing");
  check("the row under the message fits its box", row.ok && !row.menu && row.n >= 5, JSON.stringify(row));
  await phone.evaluate(() => document.activeElement?.blur());
  await wait(600);
  // Back home: Android asks about notifications there, not over the chat.
  await wait(600);
  await phone.click(".ph-bar button");
  await wait(2500);
  screen("asks");
  check("Android's question comes once you're back home", /GrantPermissions/.test(adb("shell", "dumpsys", "activity", "activities")));
  adb("shell", "input", "keyevent", "4");
  await wait(800);

  // Percy, switched on (nothing thinks); notifications allowed, as you would in Settings.
  adb("shell", "pm", "grant", APP, "android.permission.POST_NOTIFICATIONS");
  await app.evaluate(() => void globalThis.percyTest.service().setSettings({ on: true }));
  await phone.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await wait(2500);
  const news = path.join(sandboxEnv.CONVERSATIONS_DATA_DIR, "phone-news.json");
  const told = await until(() => json(news).phones[id]?.wants?.percy === true, 10_000);
  check("the phone told the PC what it wants to hear", !!told);
  adb("shell", "input", "keyevent", "3");
  await wait(1200);
  await app.evaluate(() => void globalThis.percyTest.service().core.post({ kind: "said", text: "Two orders came in overnight but only one got its confirmation email. Want me to send the other?" }));
  const shown = await until(() => /tag=percy/.test(adb("shell", "dumpsys", "notification", "--noredact")) || null, 75_000);
  await wait(500);
  screen("popup");
  check("Percy's message is a notification while the app is away", !!shown);
  adb("shell", "cmd", "statusbar", "expand-notifications");
  await wait(1500);
  screen("shade");
  // Tapped: his chat opens, and the message is read on the PC.
  adb("shell", "uiautomator", "dump", "/sdcard/ui.xml");
  const ui = adb("shell", "cat", "/sdcard/ui.xml");
  const at = /text="[^"]*Two orders[^"]*"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(ui);
  if (at) adb("shell", "input", "tap", String((+at[1] + +at[3]) >> 1), String((+at[2] + +at[4]) >> 1));
  await wait(3000);
  screen("percy");
  check("tapping it opens his chat", (await phone.evaluate(() => document.querySelector(".ph-bar [aria-current=page]")?.getAttribute("aria-label")))?.startsWith("Percy") === true);
  const read = await until(() => app.evaluate(() => globalThis.percyTest.service().core.unreadCount() === 0), 10_000);
  check("…and then it's read on the PC too", !!read);
  // One read on the PC first: taken back from the phone.
  adb("shell", "input", "keyevent", "3");
  await wait(1200);
  await app.evaluate(() => void globalThis.percyTest.service().core.post({ kind: "said", text: "All quiet." }));
  const second = await until(() => /tag=percy/.test(adb("shell", "dumpsys", "notification", "--noredact")) || null, 75_000);
  await app.evaluate(() => void globalThis.percyTest.service().core.markRead(null));
  const gone = await until(() => !/tag=percy/.test(adb("shell", "dumpsys", "notification", "--noredact")) || null, 10_000);
  check("one you read on the PC goes from the phone", !!second && !!gone, `${second} ${gone}`);
  // The app closed altogether: only Google can wake it (an app built with google-services.json, and the live relay).
  const token = await until(() => json(news).phones[id]?.token, 15_000);
  if (!token) console.log("SKIP  a push with the app closed (built without Firebase)");
  else {
    adb("shell", "input", "keyevent", "3");
    await wait(1500);
    adb("shell", "am", "kill", APP);
    const closed = await until(() => !adb("shell", "pidof", APP).trim(), 8000);
    await wait(3000);
    const at0 = Date.now();
    await app.evaluate(() => void globalThis.percyTest.service().core.post({ kind: "said", text: "The boat photos are ready." }));
    const woke = await until(() => /tag=percy/.test(adb("shell", "dumpsys", "notification", "--noredact")) || null, 60_000);
    await wait(500);
    adb("shell", "cmd", "statusbar", "expand-notifications");
    await wait(1500);
    screen("closed");
    check("Percy's message comes with the app closed", !!closed && !!woke, `closed ${!!closed}, ${Math.round((Date.now() - at0) / 1000)} s`);
  }
} finally {
  await app.evaluate(() => void globalThis.percyTest?.service()?.setSettings({ on: false })).catch(() => {});
  await wait(500);
  phone?.close();
  await app.close().catch(() => {});
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
