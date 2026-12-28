// How much processor Percy takes, in the real app (in the sandbox): each state of his demo, then
// the real thing: off, on and still, and typing, with the helper that asks Windows its questions.
// The figures are the app's own processes together, in percent of one core and of the whole PC.
//   node scripts/pet-cpu.mjs [ms for each state of the demo]
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { launchEnv, sandboxEnv } from "./dev-sandbox.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ms = Number(process.argv[2]) || 2500;
const cores = os.cpus().length;
const sleep = (t) => new Promise((r) => setTimeout(r, t));
const used = (app) => app.evaluate(({ app }) => ({ at: performance.now(), by: app.getAppMetrics().map((m) => [m.pid, m.type, m.cpu.cumulativeCPUUsage ?? 0]) }));
const say = (name, a, b, extra = 0) => {
  const was = new Map(a.by.map(([pid, , s]) => [pid, s]));
  const types = {};
  for (const [pid, type, s] of b.by) types[type] = (types[type] ?? 0) + s - (was.get(pid) ?? s);
  const secs = (b.at - a.at) / 1000;
  const total = Object.values(types).reduce((x, y) => x + y, 0) + extra;
  const pc = (x) => `${((x / secs) * 100).toFixed(1)}%`;
  console.log(`${name.padEnd(20)} ${pc(total).padStart(6)} of one core, ${((total / secs / cores) * 100).toFixed(2)}% of the PC   ${Object.entries(types).map(([t, x]) => `${t} ${pc(x)}`).join(", ")}${extra ? `, helper ${pc(extra)}` : ""}`);
};

// Starting takes the app a while (it reads through every chat): wait for three quiet seconds.
const quiet = async (app) => {
  for (let n = 0, i = 0; n < 3 && i < 60; i++) {
    const a = await used(app);
    await sleep(1000);
    const b = await used(app);
    const was = new Map(a.by.map(([pid, , s]) => [pid, s]));
    n = b.by.reduce((x, [pid, , s]) => x + s - (was.get(pid) ?? s), 0) < 0.08 ? n + 1 : 0;
  }
};

const dir = path.join(sandboxEnv.CONVERSATIONS_DATA_DIR, "percy");
fs.rmSync(dir, { recursive: true, force: true });

{
  const app = await electron.launch({ args: [root, "--hidden", `--percy-demo=${ms}`], cwd: root, env: launchEnv(), timeout: 60_000 });
  const title = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes("/pet/index.html"))?.getTitle().split(" · ")[1] ?? "").catch(() => "");
  let name = "";
  for (let i = 0; i < 100 && !name; i++) (await sleep(100), (name = await title()));
  await quiet(app);
  name = await title();
  while (name) {
    const a = await used(app);
    let next = name;
    while (next === name) (await sleep(100), (next = await title()));
    say(name, a, await used(app));
    name = next;
    await sleep(200);
  }
  await app.close();
}
{
  const windows = path.join(os.tmpdir(), `percy-cpu-${process.pid}.txt`);
  const helper = (pid) => Number(spawnSync("powershell.exe", ["-NoProfile", "-Command", `(Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid} and Name='powershell.exe'" | ForEach-Object { ($_.KernelModeTime + $_.UserModeTime) / 1e7 } | Measure-Object -Sum).Sum`], { encoding: "utf8", windowsHide: true }).stdout.trim().replace(",", ".")) || 0;
  const run = async (name, app) => {
    const pid = await app.evaluate(() => process.pid);
    const h = helper(pid);
    const a = await used(app);
    await sleep(8000);
    const b = await used(app);
    say(name, a, b, Math.max(0, helper(pid) - h));
  };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(windows, "5 0 1");
  const tell = (facts) => fs.writeFileSync(path.join(dir, "ws-cpu.json"), JSON.stringify({ pid: process.pid, since: Date.now() + 1e9, at: Date.now(), facts: { chats: [], usage: [], syncingSince: null, offline: false, update: false, ...facts } }));
  const app = await electron.launch({ args: [root, "--hidden"], cwd: root, env: launchEnv({ PIGEON_TEST_WINDOWS_STATE: windows }), timeout: 60_000 });
  await quiet(app);
  await run("off", app);
  await app.close();
  fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ on: true }));
  const again = await electron.launch({ args: [root, "--hidden"], cwd: root, env: launchEnv({ PIGEON_TEST_WINDOWS_STATE: windows }), timeout: 60_000 });
  await sleep(3000);
  await quiet(again);
  const pose = () => again.windows().find((w) => w.url().endsWith("/pet/index.html"))?.evaluate(() => document.body.dataset.pose);
  await run(`on, ${await pose()}`, again);
  tell({ chats: [{ id: "aaaaaaaa-0000-4000-8000-000000000001", ws: "main", company: "claude", doing: "write" }] });
  await sleep(2500);
  await run(`on, ${await pose()}`, again);
  await again.close();
  // With the real helper: he may be out of sight, but Windows is asked all the same.
  const real = await electron.launch({ args: [root, "--hidden"], cwd: root, env: launchEnv(), timeout: 60_000 });
  await sleep(3000);
  await quiet(real);
  await run("on, real helper", real);
  await real.close();
  fs.rmSync(windows, { force: true });
}
fs.rmSync(dir, { recursive: true, force: true });
