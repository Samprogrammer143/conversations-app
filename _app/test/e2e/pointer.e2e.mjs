// The mouse pointer stays visible after typing, and over a Windows box that opens straight after
// (main/pointer.ts). The real app with scratch folders, on a hidden Windows desktop: nothing
// shows on the screen and the mouse isn't touched. Windows only.
//   node test/e2e/pointer.e2e.mjs [--shell]
// --shell: started as the installed app is, through its shell, from what is committed here.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { launchEnv } from "../../scripts/dev-sandbox.mjs";

if (process.platform !== "win32") {
  console.log("Windows only");
  process.exit(0);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};
const T = fs.mkdtempSync(path.join(os.tmpdir(), "conv-pointer-"));
const claudeDir = path.join(T, ".claude");
const dataDir = path.join(T, "data");
const syncHome = path.join(T, "sync");
fs.mkdirSync(dataDir, { recursive: true });
fs.writeFileSync(path.join(dataDir, "settings.json"), JSON.stringify({ welcomed: true, syncAutomatically: false, startAtLogin: false }));
fs.mkdirSync(syncHome, { recursive: true });
fs.writeFileSync(path.join(syncHome, "config.json"), JSON.stringify({ remote: path.join(T, "none.git"), machine: "Test PC" }));
// A chat last used in a folder this PC doesn't have: sending in it opens the question.
const ID = "bbbbbbbb-2222-4222-8222-222222222222";
const gone = path.join(T, "other-pc", "gone");
const chatDir = path.join(claudeDir, "projects", gone.replace(/[^A-Za-z0-9]/g, "-"));
fs.mkdirSync(chatDir, { recursive: true });
fs.writeFileSync(path.join(chatDir, `${ID}.jsonl`), JSON.stringify({ type: "user", uuid: `${ID}-0`, parentUuid: null, sessionId: ID, cwd: gone, timestamp: new Date().toISOString(), entrypoint: "cli", message: { role: "user", content: "hello" } }) + "\n");

const PORT = 20000 + Math.floor(Math.random() * 20000);
const shell = process.argv.includes("--shell");
// (A clean copy: the shell refuses a folder with anything in it that isn't committed.)
if (shell) spawnSync("git", ["clone", "-q", "--shared", path.dirname(root), path.join(T, "app")], { stdio: "inherit", windowsHide: true });
const env = launchEnv({ ...(shell ? { CONVERSATIONS_APP_HOME: path.join(T, "app") } : {}), CLAUDE_CONFIG_DIR: claudeDir, CONVERSATIONS_DATA_DIR: dataDir, CLAUDE_SYNC_HOME: syncHome, CONVERSATIONS_LAUNCHER_DIR: path.join(T, "bin") });
const helper = path.join(root, "test", "helpers", "hidden-desktop.cs");
const ps = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Add-Type -Path $env:HIDDEN_DESKTOP_CS; [HiddenDesktop]::Run()"], { env: { ...env, HIDDEN_DESKTOP_CS: helper }, stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
const lines = readline.createInterface({ input: ps.stdout })[Symbol.asyncIterator]();
const answer = async () => (await lines.next()).value;
const tell = (s) => (ps.stdin.write(`${s}\n`), answer());
let pid = 0;
let browser;
try {
  const ready = await answer();
  if (ready !== "ready") throw new Error(`the hidden desktop: ${ready}`);
  const electron = createRequire(import.meta.url)("electron");
  const started = await tell(`start "${electron}" "${shell ? path.join(root, "dist-shell", "shell.mjs") : root}" --remote-debugging-port=${PORT}`);
  pid = Number(/^pid (\d+)/.exec(started)?.[1] ?? 0);
  if (!pid) throw new Error(`the app: ${started}`);
  for (let i = 0; i < 60 && !browser; i++) {
    await new Promise((r) => setTimeout(r, 500));
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`).catch(() => undefined);
  }
  const win = browser.contexts()[0].pages()[0] ?? (await browser.contexts()[0].waitForEvent("page"));
  await win.waitForFunction(() => !!window.conversations, null, { timeout: 30_000 });
  await win.waitForTimeout(3500);
  await win.evaluate(() => {
    // (In a text box: Chromium only hides the pointer for typing.)
    const box = Object.assign(document.createElement("textarea"), { id: "typing-test" });
    box.style.cssText = "position:fixed;inset:0;z-index:99999";
    document.body.append(box);
    box.focus();
  });
  if (shell) check("it runs through the shell, from the committed copy", fs.readdirSync(path.join(dataDir, "app")).some((n) => /^\d/.test(n)));
  await tell("move");
  check("the pointer shows to begin with", Number(await tell("level main")) >= 0);
  await tell("key 72 104");
  const typed = await tell("level main");
  check("the key was typed in the app", (await win.evaluate(() => document.getElementById("typing-test").value.length)) > 0);
  check("it still shows after typing", Number(typed) >= 0, `level ${typed}`);
  void win.evaluate((id) => void window.conversations.chat.send(id, "hello", { permissionMode: "default" }), ID);
  const box = await tell("level box");
  check("and over a question that opens straight after", Number(box) >= 0, `level ${box}`);
} catch (e) {
  check("no error", false, e.stack ?? e.message);
} finally {
  if (pid) spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  ps.stdin.end("stop\n");
  await browser?.close().catch(() => {});
  try {
    fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  } catch {}
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
