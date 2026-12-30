// Photos to Percy on Android itself (an emulator that's on): its own picker, its own camera, changing your
// mind in either, a connection that goes, and that the app asks for no permission for any of it.
//   node test/e2e/phone-photos-android.e2e.mjs <shots dir> <emulator serial>
// It puts the test build on the emulator itself: npm run phone:apk -- --test, and with it, in relay/:
//   npx wrangler dev --port 8796
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { APP, onPhone, until, wait } from "./phone-rig.mjs";

const out = path.resolve(process.argv[2]), serial = process.argv[3];
const adbExe = path.join(process.env.LOCALAPPDATA, "Android", "Sdk", "platform-tools", "adb.exe");
const run = (...a) => spawnSync(adbExe, ["-s", serial, ...a], { encoding: "utf8" });
// (The phone's line to the relay, which can be cut.)
const lines = new Set();
let gone = false;
const line = net.createServer((a) => {
  if (gone) return a.destroy();
  const b = net.connect(8796, "127.0.0.1");
  for (const s of [a, b]) lines.add(s), s.on("error", () => {}), s.on("close", () => (a.destroy(), b.destroy(), lines.delete(s)));
  a.pipe(b).pipe(a);
});
await new Promise((r) => line.listen(8798, "127.0.0.1", r));
const cut = (off) => ((gone = off), off && lines.forEach((s) => s.destroy()));
run("reverse", "tcp:8796", "tcp:8798");
const put = run("install", "-r", path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../release/phone/Pigeon-test.apk"));
if (put.status !== 0) throw new Error(put.stderr);

const failed = await onPhone({ out, serial, relay: "ws://127.0.0.1:8796" }, async ({ adb, screen, check, app, far, tapNative, has, phone }) => {
  await app.evaluate(() => {
    const t = globalThis.percyTest;
    t.asked = [];
    t.ports.brain = { think: async (a) => (a.tools?.list.some((x) => x.name === "react") ? (t.asked.push((a.images ?? []).map((i) => ({ name: i.name, mediaType: i.mediaType, data: i.data }))), await new Promise((r) => setTimeout(r, 2500)), { text: "I see it.\n\nAnd I'm looking closer.", tokens: 10 }) : { text: null, tokens: 0, error: { kind: "other", message: "test" } }) };
    const c = t.service().core;
    for (const kind of ["msg", "rx"]) for (const k of c.store.keys(kind)) c.store.set(`${kind}:${k}`, null);
  });
  // Three as heavy as a phone's own, in its gallery.
  adb("shell", "rm", "-f", "/sdcard/Pictures/pigeon-*.jpg");
  for (const [i, colour] of ["#a05030", "#407040", "#604080"].entries()) {
    const b64 = await far.evaluate(async (colour) => {
      const c = new OffscreenCanvas(4000, 3000), x = c.getContext("2d");
      x.fillStyle = colour;
      x.fillRect(0, 0, 4000, 3000);
      const d = x.getImageData(0, 0, 4000, 3000);
      for (let i = 0; i < d.data.length; i++) if (i % 4 !== 3) d.data[i] = Math.max(0, Math.min(255, d.data[i] + (Math.random() - 0.5) * 70));
      x.putImageData(d, 0, 0);
      const b = new Uint8Array(await (await c.convertToBlob({ type: "image/jpeg", quality: 0.95 })).arrayBuffer());
      let s = "";
      for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768));
      return btoa(s);
    }, colour);
    const f = path.join(out, `pigeon-${i}.jpg`);
    fs.writeFileSync(f, Buffer.from(b64, "base64"));
    adb("push", f, `/sdcard/Pictures/pigeon-${i}.jpg`);
    fs.rmSync(f);
  }
  adb("shell", "content", "call", "--uri", "content://media", "--method", "scan_volume", "--arg", "external_primary");
  const asked = () => app.evaluate(() => globalThis.percyTest.asked);
  const front = () => /mCurrentFocus=.*? ([\w.]+)\//.exec(adb("shell", "dumpsys", "window"))?.[1];
  const count = () => phone.evaluate(() => document.querySelectorAll(".ph-pill .photos img").length);
  const plus = async (n) => {
    await phone.click(".ph-pill .add");
    await until(() => has(".ph-sheet .ph-cell"));
    await wait(400);
    if (n === "look") return;
    await phone.click(".ph-sheet .ph-cell", n);
    return until(() => front() !== APP && front(), 10_000);
  };
  const usable = () => phone.evaluate(() => !document.querySelector(".ph-pill .add").disabled);
  await wait(500);
  const back = () => until(() => front() === APP && usable());
  const send = () => phone.click(".ph-pill .go");
  const sending = () => phone.evaluate(() => !!document.querySelector(".ph-pill .photos.sending"));
  const mine = () => phone.evaluate(() => document.querySelectorAll(".ph-percy .you").length);
  const pickOne = async () => {
    await plus(1);
    await tapNative(/^Photo taken on/);
    await tapNative(/^(Add|Done)( \(1\))?$/);
    await until(async () => (await count()) === 1, 30_000);
  };

  // What the app says for a moment, kept.
  await phone.evaluate(() => {
    window.said = [];
    new MutationObserver(() => document.querySelectorAll(".toast").forEach((t) => window.said.at(-1) !== t.textContent && window.said.push(t.textContent))).observe(document.body, { childList: true, subtree: true });
  });
  const said = () => phone.evaluate(() => window.said.join(" / "));

  await plus("look");
  screen("choice");
  await phone.click(".ph-sheet .ph-cell", 1);
  check("Choose photos opens Android's own picker", /media|documentsui|photos/.test((await until(() => front() !== APP && front())) ?? ""), front());
  adb("shell", "input", "keyevent", "BACK");
  check("back out of it: nothing is added, and the button works", !!(await back()) && (await count()) === 0);
  check("Take a photo opens Android's own camera", /camera/i.test((await plus(0)) ?? ""), front());
  adb("shell", "input", "keyevent", "BACK");
  check("back out of that, too", !!(await back()) && (await count()) === 0);

  await plus(0);
  await tapNative(/^Shutter$/);
  check("a photo taken now", !!(await tapNative(/^Done$/)) && !!(await until(async () => (await count()) === 1)));
  await wait(500);
  screen("taken");
  // Three from the gallery, at once.
  await plus(1);
  const shown = await until(() => {
    adb("shell", "uiautomator", "dump", "/sdcard/ui.xml");
    const all = [...adb("shell", "cat", "/sdcard/ui.xml").matchAll(/content-desc="Photo taken[^"]*"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g)].map((m) => [(+m[1] + +m[3]) >> 1, (+m[2] + +m[4]) >> 1]);
    return all.length >= 3 && all;
  });
  // (The one the camera took isn't kept in the gallery: these are the three.)
  for (const [x, y] of shown.slice(0, 3)) adb("shell", "input", "tap", String(x), String(y)), await wait(250);
  await wait(500);
  screen("gallery");
  await tapNative(/^(Add|Done)( \(3\))?$/);
  check("three of the gallery, with it", !!(await until(async () => (await count()) === 4, 15_000)), `${await count()}; ${await said()}`);
  await wait(500);
  screen("four");
  await phone.click(".ph-pill .photos button", 0);
  check("one is taken off", !!(await until(async () => (await count()) === 3)));
  await send();
  const three = await until(async () => (await asked())[0], 60_000);
  check("without a word, they reach Percy", three?.length === 3 && three.every((i) => i.data.length < 1.4e6 && i.data.length > 50_000), three?.map((i) => `${i.name} ${i.data.length}`).join());
  const typing = () => phone.evaluate(() => { const e = document.querySelector(".ph-percy .percy-typing"); return e && Math.round(e.getBoundingClientRect().width); });
  const first = await until(typing);
  screen("typing-first");
  await until(() => has(".percy-bubble[data-n]", "I see it."));
  const later = await until(typing);
  screen("typing-later");
  check("the dots are as small before his answer as in the middle of it", first > 0 && first < 70 && first === later, `${first}, ${later}`);
  check("and gone when it's all there", !!(await until(() => has(".percy-bubble[data-n]", "looking closer"))) && !(await typing()));
  check("the photos show in the chat", !!(await until(() => phone.evaluate(() => document.querySelectorAll(".ph-percy .bubble-image img").length === 3))));
  await wait(500);
  screen("sent");

  // No connection: it waits, and goes when it is back.
  await pickOne();
  cut(true);
  await send();
  await wait(3000);
  check("without a connection it waits, with the photo still there", (await sending()) && (await count()) === 1 && (await asked()).length === 1);
  screen("waiting");
  cut(false);
  check("and goes when there is one again, once", !!(await until(async () => (await asked()).length === 2, 60_000)) && !!(await until(async () => (await count()) === 0)) && (await mine()) === 2);
  // Gone while it is on its way.
  await wait(3000);
  await pickOne();
  const t0 = Date.now();
  await send();
  await wait(60);
  cut(true);
  await wait(3000);
  cut(false);
  const over = await until(async () => !(await sending()), 110_000);
  const kept = await count(), got = (await asked()).length - 2;
  console.log(`      (${Math.round((Date.now() - t0) / 1000)} s; it ${got ? "arrived" : "didn't arrive"})`);
  check("cut off on its way: either it is there, or it is still in the box", !!over && kept + got === 1, `${kept} kept, ${got} arrived`);

  const wants = adb("shell", "dumpsys", "package", APP);
  check("the app asks for no camera, and no photos", !/permission\.(CAMERA|READ_MEDIA|READ_EXTERNAL|WRITE_EXTERNAL)/.test(wants));
  adb("shell", "cmd", "uimode", "night", "yes");
  await wait(1200);
  screen("sent-dark");
  await plus("look");
  screen("choice-dark");
  adb("shell", "cmd", "uimode", "night", "no");
});
process.exit(failed ? 1 : 0);
