// The Microsoft Store's package: the same app as the installer's, as an .msix the Store signs.
// Needs release-public/win-unpacked (npm run dist:public) and the Windows SDK's makeappx.
//   node scripts/dist-store.mjs [--layout-only] [--out <folder>]
// The package's identity comes from Partner Center (the product's "Product identity" page):
//   PIGEON_STORE_NAME, PIGEON_STORE_PUBLISHER (CN=...), PIGEON_STORE_PUBLISHER_NAME
// Without them the package is a test one, which the Store would refuse.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = (n) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : null);
const from = path.join(root, "release-public", "win-unpacked");
const out = path.resolve(arg("--out") ?? path.join(root, "release-store"));
const layout = path.join(out, "layout");
const { version } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const xml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

if (!fs.existsSync(path.join(from, "Conversations.exe"))) throw new Error("Build the app first: npm run dist:public");
const asar = createRequire(createRequire(path.join(root, "package.json")).resolve("electron-builder/package.json"))("@electron/asar");
const built = JSON.parse(asar.extractFile(path.join(from, "resources", "app.asar"), path.join("dist", "app.json")).toString("utf8")).version;
if (built !== version) throw new Error(`release-public holds ${built}, not ${version}: npm run dist:public first`);
// (The same version can be built twice: the code itself is what has to match.)
for (const f of ["main/main.mjs", "main/index-worker.mjs", "main/import-worker.mjs", "preload/preload.cjs", "renderer/index.html"])
  if (!asar.extractFile(path.join(from, "resources", "app.asar"), path.join("dist", ...f.split("/"))).equals(fs.readFileSync(path.join(root, "dist", ...f.split("/"))))) throw new Error(`release-public is an older build (${f}): npm run dist:public first`);
if (!asar.extractFile(path.join(from, "resources", "app.asar"), path.join("dist-shell", "shell.mjs")).equals(fs.readFileSync(path.join(root, "dist-shell", "shell.mjs")))) throw new Error("release-public is an older build (shell.mjs): npm run dist:public first");
// The Agent SDK's licence doesn't let it be passed on: set-up gets it from npm on each PC.
const files = [...fs.readdirSync(from, { recursive: true }).map(String), ...asar.listPackage(path.join(from, "resources", "app.asar"))];
if (files.some((f) => f.includes("claude-agent-sdk")) || fs.existsSync(path.join(from, "resources", "sdk"))) throw new Error("The Agent SDK is in the build: it must never be shipped");

const id = {
  name: process.env.PIGEON_STORE_NAME || "PigeonStoreTest.App",
  publisher: process.env.PIGEON_STORE_PUBLISHER || "CN=PigeonStoreTest",
  publisherName: process.env.PIGEON_STORE_PUBLISHER_NAME || "Pigeon test",
  title: process.env.PIGEON_STORE_TITLE || (process.env.PIGEON_STORE_NAME ? "Pigeon" : "Pigeon (Store test)"),
};
// The Store keeps the fourth number for itself, and takes no version that starts with 0.
// (Always one more, so 1.0.0 is still higher than every 0.x before it.)
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`The Store takes plain versions only, not ${version}`);
const [a, b, c] = version.split(".").map(Number);
const storeVersion = `${a + 1}.${b}.${c}.0`;

fs.rmSync(layout, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
fs.cpSync(from, layout, { recursive: true });
fs.writeFileSync(path.join(layout, "resources", "microsoft-store"), "How the app knows it is this package (src/shared/dirs.ts).\n");
fs.rmSync(path.join(layout, "resources", "elevate.exe"), { force: true }); // the installer's own

// Windows picks an icon by size and scale; unplated ones stand on the taskbar without a tile behind them.
const assets = path.join(layout, "assets");
fs.mkdirSync(assets);
const sizes = [];
for (const [name, px, share] of [["Square44x44Logo", 44, 0.86], ["Square150x150Logo", 150, 0.5], ["StoreLogo", 50, 0.86]]) for (const scale of [100, 125, 150, 200, 400]) sizes.push([`${name}.scale-${scale}.png`, Math.round((px * scale) / 100), share]);
for (const px of [16, 24, 32, 48, 256]) for (const kind of ["", "_altform-unplated", "_altform-lightunplated"]) sizes.push([`Square44x44Logo.targetsize-${px}${kind}.png`, px, 1]);
const draw = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$src = [Drawing.Image]::FromFile($env:ICON)
foreach ($s in ($env:SIZES | ConvertFrom-Json)) {
  $px = [int]$s[1]; $w = [int][Math]::Round($px * [double]$s[2])
  $b = New-Object Drawing.Bitmap $px, $px
  $g = [Drawing.Graphics]::FromImage($b); $g.InterpolationMode = 'HighQualityBicubic'; $g.PixelOffsetMode = 'HighQuality'
  $at = [int](($px - $w) / 2); $g.DrawImage($src, $at, $at, $w, $w)
  $b.Save((Join-Path $env:ASSETS $s[0]), [Drawing.Imaging.ImageFormat]::Png); $g.Dispose(); $b.Dispose()
}`;
const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024, ...opts });
  if (r.status !== 0) throw new Error(`${path.basename(cmd)} failed (${r.status}): ${(r.stderr || r.stdout || r.error?.message || "").trim().slice(-1500)}`);
  return r.stdout;
};
run("powershell", ["-NoProfile", "-NonInteractive", "-Command", draw], { env: { ...process.env, ICON: path.join(root, "resources", "icon.png"), ASSETS: assets, SIZES: JSON.stringify(sizes) } });

fs.writeFileSync(
  path.join(layout, "AppxManifest.xml"),
  `<?xml version="1.0" encoding="utf-8"?>
<Package
  xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
  xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
  xmlns:uap3="http://schemas.microsoft.com/appx/manifest/uap/windows10/3"
  xmlns:uap5="http://schemas.microsoft.com/appx/manifest/uap/windows10/5"
  xmlns:uap10="http://schemas.microsoft.com/appx/manifest/uap/windows10/10"
  xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
  IgnorableNamespaces="uap uap3 uap5 uap10 rescap">
  <Identity Name="${xml(id.name)}" Publisher="${xml(id.publisher)}" Version="${storeVersion}" ProcessorArchitecture="x64" />
  <Properties>
    <DisplayName>${xml(id.title)}</DisplayName>
    <PublisherDisplayName>${xml(id.publisherName)}</PublisherDisplayName>
    <Logo>assets\\StoreLogo.png</Logo>
  </Properties>
  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.19041.0" MaxVersionTested="10.0.26100.0" />
  </Dependencies>
  <Resources><Resource Language="en-GB" /></Resources>
  <Applications>
    <Application Id="Pigeon" Executable="Conversations.exe" EntryPoint="Windows.FullTrustApplication">
      <uap:VisualElements DisplayName="${xml(id.title)}" Description="Every Claude Code, Codex and Gemini chat from all your computers, in one place." BackgroundColor="transparent" Square150x150Logo="assets\\Square150x150Logo.png" Square44x44Logo="assets\\Square44x44Logo.png" />
      <Extensions>
        <!-- A notification's buttons open the app with this link (src/main/chat/notify.ts). -->
        <uap3:Extension Category="windows.protocol"><uap3:Protocol Name="pigeon" Parameters="&quot;%1&quot;"><uap:DisplayName>Pigeon</uap:DisplayName></uap3:Protocol></uap3:Extension>
        <!-- Always there; the app leaves at once when you don't want it (src/main/store.ts). -->
        <uap5:Extension Category="windows.startupTask" Executable="Conversations.exe" EntryPoint="Windows.FullTrustApplication" uap10:Parameters="--at-login --hidden"><uap5:StartupTask TaskId="PigeonStartup" Enabled="true" DisplayName="${xml(id.title)}" /></uap5:Extension>
      </Extensions>
    </Application>
  </Applications>
  <Capabilities><rescap:Capability Name="runFullTrust" /></Capabilities>
</Package>
`,
);

/** The newest Windows SDK's tool on this PC. */
function sdkTool(name) {
  const bin = path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Windows Kits", "10", "bin");
  const found = (fs.existsSync(bin) ? fs.readdirSync(bin) : []).filter((d) => fs.existsSync(path.join(bin, d, "x64", name))).sort((x, y) => x.localeCompare(y, undefined, { numeric: true }));
  if (!found.length) throw new Error(`No ${name}: install the Windows SDK`);
  return path.join(bin, found.at(-1), "x64", name);
}
// An index of the icons' sizes, or Windows would only ever use the first.
run(sdkTool("makepri.exe"), ["createconfig", "/cf", path.join(out, "priconfig.xml"), "/dq", "en-GB", "/o"]);
// One package holds every size (its config would put the larger icons in files of their own, which only a bundle reads).
const pri = path.join(out, "priconfig.xml");
fs.writeFileSync(pri, fs.readFileSync(pri, "utf8").replace(/<packaging>[\s\S]*?<\/packaging>/, ""));
run(sdkTool("makepri.exe"), ["new", "/pr", layout, "/cf", path.join(out, "priconfig.xml"), "/of", path.join(layout, "resources.pri"), "/mn", path.join(layout, "AppxManifest.xml"), "/o"]);
console.log(`Layout: ${layout} (${id.name} ${storeVersion})`);
if (!process.argv.includes("--layout-only")) {
  const msix = path.join(out, `Pigeon-${version}.msix`);
  run(sdkTool("makeappx.exe"), ["pack", "/d", layout, "/p", msix, "/o"]);
  console.log(`${msix} (${(fs.statSync(msix).size / 1048576).toFixed(1)} MB)`);
}
