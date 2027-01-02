// Percy knows where you are, all of it: switched on in the phone app on Android (an emulator that's on),
// through a relay and a made-up map on this PC, with the app open and closed, and off again.
//   node test/e2e/phone-place.e2e.mjs <shots dir> <emulator serial>      (npm ci in relay/ first)
// It puts the test build on the emulator itself: npm run phone:apk -- --test
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { APP, onPhone, until, wait } from "./phone-rig.mjs";

const serial = process.argv[3];
const here = path.dirname(fileURLToPath(import.meta.url));
const adbExe = path.join(process.env.LOCALAPPDATA, "Android", "Sdk", "platform-tools", "adb.exe");
const shell = (...a) => spawnSync(adbExe, ["-s", serial, "shell", ...a], { encoding: "utf8" }).stdout;

// The map: a museum at one spot, flats at another.
const asked = [];
const spot = (name, key, value, lat, lon, size) => ({ properties: { osm_key: key, osm_value: value, ...(name ? { name } : {}), district: "Old Town", city: "Springfield", ...(size ? { extent: [lon - size, lat + size, lon + size, lat - size] } : {}) }, geometry: { coordinates: [lon, lat] } });
const map = http.createServer((q, r) => {
  asked.push({ url: q.url, headers: q.headers });
  const lat = Number(new URL(q.url, "http://x").searchParams.get("lat"));
  const features = lat < 10.5 ? [spot("Clock Museum", "tourism", "museum", 10, 20, 0.0005), spot("Corner Café", "amenity", "cafe", 10.0001, 20)] : [spot(null, "building", "apartments", 11, 20, 0.0003), spot("Green Grocer", "shop", "greengrocer", 11.0002, 20)];
  r.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ features }));
});
await new Promise((r) => map.listen(8798, "127.0.0.1", r));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "relay-place-"));
const relay = spawn(`npx wrangler dev --port 8796 --persist-to "${dir}"`, { shell: true, stdio: "ignore", cwd: path.resolve(here, "../../../relay") });
const at = (lat, lon) => shell("cmd", "location", "providers", "set-test-provider-location", "fused", "--location", `${lat},${lon}`, "--accuracy", "15");
let failed = 1;
try {
  if (!(await until(() => fetch("http://127.0.0.1:8796/health").then((r) => r.ok), 60_000))) throw new Error("the relay didn't start");
  for (const p of ["8796", "8798"]) spawnSync(adbExe, ["-s", serial, "reverse", `tcp:${p}`, `tcp:${p}`]);
  const put = spawnSync(adbExe, ["-s", serial, "install", "-r", path.resolve(here, "../../release/phone/Pigeon-test.apk")], { encoding: "utf8" });
  if (put.status !== 0) throw new Error(put.stderr);
  shell("appops", "set", "com.android.shell", "android:mock_location", "allow");
  shell("settings", "put", "global", "location_background_throttle_interval_ms", "1000");
  shell("cmd", "location", "set-location-enabled", "true");
  shell("cmd", "location", "providers", "add-test-provider", "fused");
  shell("cmd", "location", "providers", "set-test-provider-enabled", "fused", "true");
  failed = await onPhone({ out: path.resolve(process.argv[2]), serial, relay: "ws://127.0.0.1:8796" }, async ({ adb, screen, check, app, tapNative, has, attach, phone }) => {
    const knows = () => app.evaluate(() => globalThis.percyTest.service().core.placeNow(Date.now()));
    const sees = (text, ms = 20_000) => until(async () => (await knows()).includes(text), ms);
    /** A row, by its words, wherever it stands on the page. */
    const row = async (text) => {
      const i = await phone.evaluate((t) => { const all = [...document.querySelectorAll(".ph-cell")]; const k = all.findIndex((e) => e.textContent.includes(t)); all[k]?.scrollIntoView({ block: "center" }); return k; }, text);
      await wait(400);
      await phone.click(".ph-cell", i);
    };
    await phone.click(".ph-percy .name");
    await until(() => has(".ph-cell", "Location"));
    await wait(400);
    screen("percy");
    check("off to begin with", await has(".ph-cell", "LocationOff"));
    await row("Location");
    check("its page", !!(await until(() => has(".ph-page", "Percy may know where you are"))));
    await wait(500);
    screen("off");
    check("nothing was asked of the map, or of Android", !asked.length && !/LOCATION: granted=true/.test(adb("shell", "dumpsys", "package", APP)));

    at(10, 20);
    const sw = "[aria-label='Percy may know where you are']";
    await phone.click(sw);
    check("Android asks", !!(await tapNative(/^While using the app$/)));
    check("the app shows the museum", !!(await until(() => (at(10, 20), has(".ph-cell", "Clock Museum")))));
    check("and Percy knows it", !!(await sees("Seems to be in “Clock Museum” (museum)")), await knows());
    check("and the café next to it", (await knows()).includes("“Corner Café” (cafe), 11 m"));
    screen("open-only");
    const q = asked[0];
    check("the map heard the position and nothing else", /^\/reverse\?lat=10\.00000&lon=20\.00000&lang=en&radius=0\.035&limit=40(&osm_tag=![a-z_]+)+$/.test(q.url) && Object.keys(q.headers).every((h) => ["user-agent", "host", "connection", "accept-encoding"].includes(h)), JSON.stringify(q));
    check("it says what is missing", await has(".ph-cell", "Only while Pigeon is open"));

    await row("Only while Pigeon is open");
    check("Android's own page", !!(await tapNative(/^Allow all the time$/)));
    await wait(500);
    adb("shell", "input", "keyevent", "4");
    check("then nothing is missing", !!(await until(async () => (await has(".ph-cell", "Percy may know")) && !(await has(".ph-cell", "Only while Pigeon is open")))));
    await wait(500);
    screen("on");

    // Closed, as when Android has cleaned it up: the phone tells him all the same.
    adb("shell", "input", "keyevent", "3");
    await wait(1000);
    check("the app is gone", !!(await until(() => (adb("shell", "am", "kill", APP), !adb("shell", "pidof", APP).trim()), 15_000)));
    const before = asked.length;
    check("with the app closed he hears of the next place", !!(await until(async () => (at(11, 20), (await knows()).includes("a building without a name on the map (building, apartments)")), 40_000)), await knows());
    check("one question to the map for it", asked.length === before + 1, String(asked.length - before));
    for (let i = 0; i < 4; i++) (at(11, 20), await wait(1500));
    check("staying asks nothing more", asked.length === before + 1);
    const saved = await app.evaluate(() => JSON.stringify(globalThis.percyTest.service().core.store.own));
    check("the PC saves none of it", !/Clock Museum|Corner Café|Springfield/.test(saved));
    check("the phone's log has neither place nor position", !/Clock Museum|Springfield|10\.000|11\.000/.test(adb("shell", "logcat", "-d", "-s", "Pigeon")));

    // Off again: everything goes, on both sides.
    adb("shell", "am", "start", "-n", `${APP}/.MainActivity`);
    await attach();
    await until(() => has(".ph-bar"), 30_000);
    await phone.click(".ph-bar button", 2);
    await until(() => has(".ph-percy .who"), 20_000);
    await phone.click(".ph-percy .name");
    await until(() => has(".ph-cell", "LocationOn"));
    await row("Location");
    await until(() => has(".ph-cell", "Percy may know"));
    await wait(1000);
    await phone.click(sw);
    check("switched off, he no longer knows", !!(await until(async () => (await knows()) === "", 15_000)), await knows());
    const kept = adb("shell", "run-as", APP, "cat", "shared_prefs/place.xml");
    check("and the phone has forgotten it all", !/Museum|apartments|name="(la|seen|say)"/.test(kept), kept);
    const n = asked.length;
    for (let i = 0; i < 3; i++) (at(10, 20), await wait(1500));
    check("nothing is asked any more", asked.length === n && (await knows()) === "");
  });
} catch (e) {
  console.log(`FAIL  ${e.stack}`);
} finally {
  shell("cmd", "location", "providers", "remove-test-provider", "fused");
  map.close();
  spawnSync("taskkill", ["/pid", String(relay.pid), "/T", "/F"]);
}
process.exit(failed ? 1 : 0);
