// The Android parts, tested on a device or emulator that's on (never on your own phone: it empties
// the app's data there): builds the tests, installs them and runs them.
//   node scripts/phone-test.mjs <adb serial, e.g. emulator-5582>
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const serial = process.argv[2];
if (!/^emulator-\d+$/.test(serial ?? "")) throw new Error("Only on an emulator: say which (adb devices)");
const { outputFiles } = await build({ entryPoints: [path.join(root, "src/shared/relay-crypto.ts")], bundle: true, format: "esm", write: false, platform: "node" });
const { seal, b64u } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`);
const raw = crypto.getRandomValues(new Uint8Array(32));
const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
const sealed = await seal(key, { k: "show", news: { text: "“Checkout” is done. 🐦" } });
const adb = path.join(process.env.ANDROID_HOME || path.join(process.env.LOCALAPPDATA, "Android", "Sdk"), "platform-tools", "adb");
const run = (...a) => {
  const r = spawnSync(adb, ["-s", serial, ...a], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
  return r.stdout;
};
const apk = path.join(root, "android", "app", "build", "outputs", "apk");
run("install", "-r", path.join(apk, "debug", "app-debug.apk"));
run("install", "-r", path.join(apk, "androidTest", "debug", "app-debug-androidTest.apk"));
const out = run("shell", `am instrument -w -e class com.samcan.conversations.PushTest,com.samcan.conversations.PlaceTest -e key ${b64u(raw)} -e sealed ${sealed} com.samcan.conversations.test/androidx.test.runner.AndroidJUnitRunner`);
console.log(out.trim());
process.exit(/^OK \(\d+ tests?\)/m.test(out) ? 0 : 1);
