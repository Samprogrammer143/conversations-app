// Percy calls you, all of it: the sandbox app rings the phone app on Android (an emulator that's on),
// through a relay on this PC and a made-up Google that hands its pushes to the emulator. No key, no
// cost, no model, and nothing of it leaves this PC.
//   node test/e2e/phone-ring.e2e.mjs <shots dir> <emulator serial>      (npm ci in relay/ first)
// It puts the test build on the emulator itself: npm run phone:apk -- --test
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { APP, KEY, onPhone, until, wait } from "./phone-rig.mjs";

const serial = process.argv[3];
const PIN = "1470";
const WHY = "The hall needs a yes or no by six.";
const TELL = "The hall can only be held until six, and they want to know whether to keep it.";
const adbExe = path.join(process.env.LOCALAPPDATA, "Android", "Sdk", "platform-tools", "adb.exe");
const shell = (...a) => spawnSync(adbExe, ["-s", serial, "shell", ...a], { encoding: "utf8" }).stdout;

// Google: whatever is pushed reaches the phone's own code, app or no app.
let pushes = 0;
/** This run's phone; those of earlier runs are gone, and Google says so. */
const TOKEN = `t${Date.now()}`.padEnd(40, "x");
/** Pushes are late: by so many ms. */
let late = 0;
const google = http.createServer((q, r) => {
  let body = "";
  q.on("data", (d) => (body += d));
  q.on("end", () => {
    if (q.url !== "/token" && JSON.parse(body).message.token !== TOKEN) return void r.writeHead(404).end(JSON.stringify({ error: { details: [{ errorCode: "UNREGISTERED" }] } }));
    r.writeHead(200, { "content-type": "application/json" });
    if (q.url === "/token") return r.end(JSON.stringify({ access_token: "yes", expires_in: 3600 }));
    r.end(JSON.stringify({ name: "x" }));
    pushes++;
    setTimeout(() => shell("am", "broadcast", "-n", `${APP}/.TestPush`, "--es", "d", JSON.parse(body).message.data.d), late);
  });
});
await new Promise((r) => google.listen(8797, "127.0.0.1", r));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "relay-ring-"));
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
fs.writeFileSync(path.join(dir, "vars"), `FCM_URL=http://127.0.0.1:8797\nFCM_SERVICE_ACCOUNT='${JSON.stringify({ project_id: "p1", client_email: "a@b", private_key: privateKey.export({ type: "pkcs8", format: "pem" }), token_uri: "http://127.0.0.1:8797/token" })}'\n`);
const relay = spawn(`npx wrangler dev --port 8796 --env-file "${path.join(dir, "vars")}" --persist-to "${path.join(dir, "state")}"`, { shell: true, stdio: "ignore", cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../relay") });
let failed = 1;
try {
  if (!(await until(() => fetch("http://127.0.0.1:8796/health").then((r) => r.ok), 60_000))) throw new Error("the relay didn't start");
  spawnSync(adbExe, ["-s", serial, "reverse", "tcp:8796", "tcp:8796"]);
  shell("locksettings", "clear", "--old", PIN);
  const put = spawnSync(adbExe, ["-s", serial, "install", "-r", path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../release/phone/Pigeon-test.apk")], { encoding: "utf8" });
  if (put.status !== 0) throw new Error(put.stderr);
  failed = await onPhone({ out: path.resolve(process.argv[2]), serial, relay: "ws://127.0.0.1:8796", answers: "Keep it." }, async ({ adb, screen, check, app, win, openai, inBytes, tapNative, has, attach, phone }) => {
    adb("shell", "pm", "grant", APP, "android.permission.RECORD_AUDIO");
    const ring = async () => {
      // (The one before may still be ending.)
      await until(async () => (await pc()).rings === false && !(await pc()).on, 10_000);
      const no = await app.evaluate((_, m) => globalThis.percyTest.service().core.callThem(m), { why: WHY, tell: TELL });
      if (no) console.log(`      (it doesn't ring: ${no})`);
      return no;
    };
    const pc = () =>
      app.evaluate(() => {
        const s = globalThis.percyTest.service();
        const m = s.core.store.all("msg").filter((x) => x.kind === "call").sort((a, b) => a.at - b.at).at(-1);
        return { can: s.core.reach().includes("You can call them"), rings: !!s.ring.now, call: m?.call ?? null, on: !!s.calls.now };
      });
    const over = (how, ms = 15_000) => until(async () => (await pc()).call?.missed === how, ms);
    const notes = () => adb("shell", "dumpsys", "notification", "--noredact").split("Notification List:")[1]?.split("\n\n")[0] ?? "";
    const ringing = () => /tag=ring\b/.test(notes());
    const top = () => /topResumedActivity=[^\n]*/.exec(adb("shell", "dumpsys", "activity", "activities"))?.[0] ?? "";
    const isLocked = () => /isKeyguardShowing=true|mKeyguardShowing=true|KeyguardShowing=true/.test(adb("shell", "dumpsys", "activity", "activities")) || /showing=true/.test(/KeyguardServiceDelegate[\s\S]{0,300}/.exec(adb("shell", "dumpsys", "window", "policy"))?.[0] ?? "");
    // (Android's reader of the screen doesn't see what drops down over an app: pressed where it stands.)
    const [w, h] = /(\d+)x(\d+)/.exec(adb("shell", "wm", "size")).slice(1).map(Number);
    const headsUp = async (yes) => (await wait(1000), adb("shell", "input", "tap", String(Math.round(w * (yes ? 0.71 : 0.29))), String(Math.round(h * 0.199))), true);
    const lock = async () => {
      adb("shell", "input", "keyevent", "223");
      await wait(1500);
    };
    /** Nothing of the app but the call can be seen. */
    const onlyCall = () => phone.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => !e.closest(".ph-call") && !e.querySelector(".ph-call") && getComputedStyle(e).visibility === "visible" && e.getClientRects().length).length === 0);
    /** The app isn't there at all (as when Android has cleaned it up). */
    const closed = async () => {
      adb("shell", "input", "keyevent", "3");
      await wait(1000);
      return !!(await until(() => (adb("shell", "am", "kill", APP), !adb("shell", "pidof", APP).trim()), 10_000));
    };

    // ------------------------------------------------ the app is open
    await app.evaluate(() => void globalThis.percyTest.service().setSettings({ calls: true, callWhy: true }));
    check("without a key he can't", /no key/.test(await ring()));
    await win.evaluate((k) => window.conversations.percy.callKey(k), KEY);
    shell("am", "broadcast", "-n", `${APP}/.TestPush`, "--es", "token", TOKEN);
    check("he knows that he can call you now", !!(await until(async () => (await pc()).can, 15_000)));
    const none = await ring();
    check("it rings", none === null && !!(await until(ringing, 8000)), String(none));
    const n = notes();
    check("as a call, until you do something", /category=call/.test(n) && /INSISTENT/.test(n) && /mImportance=4|importance=4/.test(n), n.slice(0, 1500));
    check("the PC hears that it rings, and says so", (await until(async () => (await pc()).rings)) && (await win.evaluate(() => window.conversations.percy.state())).ringing !== null);
    await wait(1200);
    screen("heads-up");
    check("the push of the same call doesn't ring twice", pushes > 0 && (notes().match(/tag=ring\b/g) ?? []).length === 1);
    check("declined", (await headsUp(false)) && !!(await over("declined", 8000)));
    check("and it stops", !!(await until(() => !ringing(), 5000)));
    check("his chat has a line of it", !!(await until(() => has(".ph-percy .percy-call", "Percy called, you declined"), 8000)));
    check("nothing to open there", !(await has(".ph-percy button.percy-call", "you declined")));

    await ring();
    check("answered with the app open", (await until(ringing, 8000)) && (await headsUp(true)) && !!(await until(() => has(".ph-call .time", "0:0"), 30_000)));
    check("his voice begins with what he wants to tell you", JSON.stringify(openai.asked.filter((a) => a.url === "/v1/live/sessions").at(-1).body.session).includes("The hall can only be held until six"));
    check("it doesn't ring any more", !ringing() && !(await pc()).rings);
    openai.send({ type: "session.output_transcript.delta", delta: "Hey, it's about the hall.", start_ms: 200, end_ms: 1400 });
    await wait(700);
    await phone.click(".ph-call .do button", 2);
    check("the line says that he called", !!(await until(() => has(".ph-percy .percy-call", "Percy called, 2 min"), 10_000)));
    await wait(400);
    screen("lines");

    // ------------------------------------------------ the phone is locked and the app is closed
    shell("locksettings", "set-pin", PIN);
    check("the app is closed", await closed());
    await lock();
    await ring();
    check("it wakes the phone, over the lock screen", !!(await until(() => /RingActivity/.test(top()), 15_000)) && isLocked(), top());
    await wait(1500);
    screen("locked");
    check("answered there", (await tapNative(/^answer$/i)) && !!(await until(() => /MainActivity/.test(top()), 15_000)), top());
    screen("coming");
    await attach();
    check("he is on the line", !!(await until(() => has(".ph-call .time", "0:0"), 30_000)));
    check("the phone is locked still, and shows nothing but the call", isLocked() && (await onlyCall()));
    await wait(700);
    screen("locked-call");
    const before = await inBytes();
    await wait(1500);
    check("he hears you", (await inBytes()) > before + 20);
    await phone.click(".ph-call > .ph-round");
    await wait(1500);
    screen("asks-pin");
    adb("shell", "input", "keyevent", "4");
    await wait(1200);
    check("without the PIN, the app stays shut", isLocked() && (await has(".ph-call")) && (await onlyCall()));
    await phone.click(".ph-call > .ph-round");
    await wait(1500);
    adb("shell", "input", "text", PIN);
    adb("shell", "input", "keyevent", "66");
    check("with it, the app is yours and the call goes on", !!(await until(async () => !isLocked() && (await has(".ph-callbar", "On the phone with Percy")) && !(await phone.evaluate(() => document.body.classList.contains("locked"))), 10_000)));
    await wait(500);
    screen("unlocked");
    await phone.click(".ph-callbar");
    await wait(400);
    await phone.click(".ph-call .do button", 2);
    await until(async () => !(await pc()).on);

    // Locked again: hung up there, the lock screen is back.
    await closed();
    await lock();
    await ring();
    check("again, answered and hung up on the lock screen", (await until(() => /RingActivity/.test(top()), 15_000)) && (await tapNative(/^answer$/i)) && (await attach(), !!(await until(() => has(".ph-call .time", "0:0"), 40_000))));
    await phone.click(".ph-call .do button", 2);
    check("then the lock screen is back, and the app behind it", !!(await until(() => isLocked() && !/MainActivity|RingActivity/.test(top()), 8000)), top());
    await wait(600);
    screen("after");
    await until(async () => !(await pc()).on);

    // Declined with the app closed: the phone's own code says so.
    await closed();
    await lock();
    await ring();
    await until(() => /RingActivity/.test(top()), 15_000);
    check("declined on the lock screen, the app closed: he knows at once", (await tapNative(/^decline$/i)) && !!(await over("declined", 6000)));
    check("and it's dark again", !!(await until(() => !/RingActivity/.test(top()), 5000)));

    // ------------------------------------------------ you don't come to it
    await closed();
    await lock();
    await ring();
    await until(() => /RingActivity/.test(top()), 15_000);
    const plays = () => /AudioPlaybackConfiguration[^\n]*USAGE_NOTIFICATION_RINGTONE[^\n]*state:started|state:started[^\n]*USAGE_NOTIFICATION_RINGTONE/.test(adb("shell", "dumpsys", "audio"));
    const loud = !!(await until(plays, 5000));
    adb("shell", "input", "keyevent", "25");
    check("a press on the volume silences it, and he goes on ringing", loud && !!(await until(() => !plays(), 5000)) && ringing() && (await pc()).rings, `sound ${loud}`);
    check("nobody comes: he gives up", !!(await over("missed", 60_000)));
    check("and the phone says that he called", !!(await until(() => /tag=missed\b/.test(notes()) && !ringing(), 8000)));
    adb("shell", "input", "keyevent", "224");
    await wait(1200);
    screen("missed");
    // A push that comes when it's long over.
    late = 60_000;
    adb("shell", "wm", "dismiss-keyguard");
    await wait(800);
    adb("shell", "input", "text", PIN);
    adb("shell", "input", "keyevent", "66");
    adb("shell", "am", "start", "-n", `${APP}/.MainActivity`);
    await attach();
    await until(() => has(".ph-bar"), 20_000);
    await phone.click(".ph-bar button", 2);
    check("the line for it", !!(await until(() => has(".ph-percy .percy-call", "Percy called, you missed it"), 10_000)));
    check("having seen it there, the phone doesn't say it any more", !!(await until(() => !/tag=missed\b/.test(notes()), 5000)));

    // ------------------------------------------------ the settings
    await phone.click(".ph-percy .who");
    await until(() => has(".ph-cell", "Calls"), 5000);
    const at = await phone.evaluate(() => [...document.querySelectorAll(".ph-cell")].findIndex((c) => /^Calls/.test(c.textContent)));
    if (at < 0) await phone.evaluate(() => [...document.querySelectorAll(".ph-cell")].find((c) => /settings/i.test(c.textContent))?.click());
    await wait(700);
    await phone.evaluate(() => [...document.querySelectorAll(".ph-cell")].find((c) => /^Calls/.test(c.textContent))?.click());
    check("his calls can be switched off there", !!(await until(() => has(".ph-cell", "Percy may call you"), 5000)));
    await wait(500);
    screen("settings");
    await phone.evaluate(() => document.querySelector('[aria-label="Percy may call you"]').click());
    check("and then he can't", !!(await until(async () => /switched off/.test((await ring()) ?? ""), 8000)) && !(await pc()).can);
  });
} catch (e) {
  console.log(`FAIL  ${e.stack}`);
} finally {
  shell("locksettings", "clear", "--old", PIN);
  spawnSync(adbExe, ["-s", serial, "reverse", "--remove", "tcp:8796"]);
  spawnSync("taskkill", ["/pid", String(relay.pid), "/t", "/f"]);
  google.close();
  await wait(500);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
process.exit(failed ? 1 : 0);
