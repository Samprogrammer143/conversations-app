import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);

// src/main/workspace.ts
import fs2 from "node:fs";
import os3 from "node:os";
import path3 from "node:path";

// src/main/paths.ts
import fs from "node:fs";
import os2 from "node:os";
import path2 from "node:path";

// src/shared/dirs.ts
import os from "node:os";
import path from "node:path";
function localBase() {
  const home = os.homedir();
  if (process.platform === "win32") return process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
  if (process.platform === "darwin") return path.join(home, "Library", "Application Support");
  return process.env.XDG_DATA_HOME || path.join(home, ".local", "share");
}
var defaultSyncHome = () => path.join(localBase(), "claude-conversation-sync");
var defaultAppHome = () => path.join(localBase(), "conversations-app");
var defaultDataDir = () => path.join(localBase(), "Conversations");

// src/main/paths.ts
var HOME = os2.homedir();
function claudeDir() {
  return process.env.CLAUDE_CONFIG_DIR || path2.join(HOME, ".claude");
}
function projectsDir() {
  return path2.join(claudeDir(), "projects");
}
function defaultSyncDir() {
  return process.env.CLAUDE_SYNC_HOME || defaultSyncHome();
}
function syncDir() {
  const fresh = defaultSyncDir();
  const legacy = path2.join(claudeDir(), "conversation-sync");
  if (fs.existsSync(path2.join(fresh, "config.json"))) return fresh;
  if (fs.existsSync(path2.join(legacy, "config.json"))) return legacy;
  return fresh;
}
function repoDir() {
  return path2.join(syncDir(), "repo");
}
function appRepoDir() {
  return process.env.CONVERSATIONS_APP_HOME || defaultAppHome();
}
function engineScriptPath() {
  if (process.env.CONVERSATIONS_ENGINE) return process.env.CONVERSATIONS_ENGINE;
  const app6 = path2.join(appRepoDir(), "_sync", "sync.mjs");
  if (fs.existsSync(app6)) return app6;
  return path2.join(repoDir(), "_sync", "sync.mjs");
}
function appDataDir() {
  const base = process.env.CONVERSATIONS_DATA_DIR || defaultDataDir();
  fs.mkdirSync(base, { recursive: true });
  return base;
}
function readSyncConfig() {
  try {
    return JSON.parse(fs.readFileSync(path2.join(syncDir(), "config.json"), "utf8"));
  } catch {
    return null;
  }
}
function thisMachine() {
  return readSyncConfig()?.machine || os2.hostname();
}

// src/main/workspace.ts
var ENV_KEYS = ["CLAUDE_CONFIG_DIR", "CLAUDE_SYNC_HOME", "CONVERSATIONS_DATA_DIR", "CONVERSATIONS_ENGINE"];
var BASE = (() => {
  const relaunch = process.env.CONVERSATIONS_RELAUNCH;
  delete process.env.CONVERSATIONS_RELAUNCH;
  try {
    if (relaunch && process.env.CONVERSATIONS_BASE_ENV) return JSON.parse(process.env.CONVERSATIONS_BASE_ENV);
  } catch {
  }
  const b = {};
  for (const k of ENV_KEYS) if (process.env[k]) b[k] = process.env[k];
  process.env.CONVERSATIONS_BASE_ENV = JSON.stringify(b);
  return b;
})();
var baseDataDir = () => BASE.CONVERSATIONS_DATA_DIR || defaultDataDir();
var baseSyncHome = () => BASE.CLAUDE_SYNC_HOME || defaultSyncHome();
var baseClaudeDir = () => BASE.CLAUDE_CONFIG_DIR || path3.join(os3.homedir(), ".claude");
var registryFile = () => path3.join(baseDataDir(), "workspaces.json");
var engineOverridden = () => !!BASE.CONVERSATIONS_ENGINE;
var baseRepoDir = () => path3.join(baseSyncHome(), "repo");
var baseEngine = () => {
  if (BASE.CONVERSATIONS_ENGINE) return BASE.CONVERSATIONS_ENGINE;
  const app6 = path3.join(appRepoDir(), "_sync", "sync.mjs");
  return fs2.existsSync(app6) ? app6 : path3.join(baseRepoDir(), "_sync", "sync.mjs");
};
function baseEnv() {
  const env = { ...process.env };
  for (const k of ENV_KEYS) {
    if (BASE[k]) env[k] = BASE[k];
    else delete env[k];
  }
  return env;
}
function folders(id) {
  if (id === "main") return { claudeDir: baseClaudeDir(), syncHome: baseSyncHome(), dataDir: baseDataDir() };
  return { claudeDir: `${baseClaudeDir()}-${id}`, syncHome: `${baseSyncHome()}-${id}`, dataDir: path3.join(baseDataDir(), "workspaces", id) };
}
var isWorkspaceId = (v) => typeof v === "string" && /^[a-z0-9][a-z0-9-]{0,39}$/.test(v);
function readRegistry() {
  let text;
  try {
    text = fs2.readFileSync(registryFile(), "utf8");
  } catch {
    return { current: "main", extra: [] };
  }
  try {
    const r = JSON.parse(text);
    const extra = (Array.isArray(r.extra) ? r.extra : []).filter((w) => w && isWorkspaceId(w.id) && w.id !== "main" && typeof w.name === "string" && typeof w.remote === "string");
    const ids = ["main", ...extra.map((w) => w.id)];
    const disconnected = [...new Set((Array.isArray(r.disconnected) ? r.disconnected : []).filter((d) => ids.includes(d)))];
    const connected = ids.filter((d) => !disconnected.includes(d));
    let current = typeof r.current === "string" && ids.includes(r.current) ? r.current : "main";
    if (disconnected.includes(current) && connected.length) current = connected[0];
    return { current, mainName: typeof r.mainName === "string" && r.mainName.trim() ? r.mainName : void 0, extra, ...disconnected.length ? { disconnected } : {} };
  } catch {
    try {
      fs2.renameSync(registryFile(), `${registryFile()}.unreadable-${Date.now()}`);
    } catch {
    }
    return { current: "main", extra: [] };
  }
}
function writeRegistry(r) {
  const f = registryFile();
  fs2.mkdirSync(path3.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.tmp`;
  fs2.writeFileSync(tmp, JSON.stringify(r, null, 2));
  fs2.renameSync(tmp, f);
}
function listWorkspaces() {
  const r = readRegistry();
  const off = new Set(r.disconnected ?? []);
  const main = { id: "main", name: r.mainName ?? "Main", remote: null, ...folders("main"), disconnected: off.has("main") };
  return { current: r.current, workspaces: [main, ...r.extra.map((w) => ({ ...w, ...folders(w.id), disconnected: off.has(w.id) }))] };
}
function setDisconnected(id, on) {
  const r = readRegistry();
  const set = new Set(r.disconnected ?? []);
  if (on) set.add(id);
  else set.delete(id);
  r.disconnected = [...set];
  if (!r.disconnected.length) delete r.disconnected;
  writeRegistry(r);
}
var thisId = null;
var currentWorkspace = () => {
  const { current, workspaces } = listWorkspaces();
  return workspaces.find((w) => w.id === thisId) ?? workspaces.find((w) => w.id === current) ?? workspaces[0];
};
function askedFor(argv) {
  for (const a of argv) {
    const m = /^--workspace=([a-z0-9][a-z0-9-]{0,39})$/.exec(a);
    if (m) return m[1];
  }
  const url = argv.find((a) => a.startsWith("conversations://"));
  return url && /[?&]ws=([a-z0-9][a-z0-9-]{0,39})(?:[&#/]|$)/.exec(url)?.[1] || null;
}
var openMarksDir = () => path3.join(baseDataDir(), "open");
var sharedDataFile = (name) => path3.join(baseDataDir(), name);
var registryPath = () => registryFile();
function newWorkspaceId(name) {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) || "workspace";
  const taken = new Set(listWorkspaces().workspaces.map((w) => w.id));
  let id = base === "main" ? "main-2" : base;
  for (let i = 2; taken.has(id); i++) id = `${base}-${i}`;
  return id;
}
function addWorkspace(w) {
  const r = readRegistry();
  r.extra = [...r.extra.filter((x) => x.id !== w.id), { id: w.id, name: w.name, remote: w.remote }];
  writeRegistry(r);
  return { ...w, ...folders(w.id), disconnected: (r.disconnected ?? []).includes(w.id) };
}
function renameWorkspace(id, name) {
  const r = readRegistry();
  if (id === "main") r.mainName = name;
  else r.extra = r.extra.map((w) => w.id === id ? { ...w, name } : w);
  writeRegistry(r);
}
function removeWorkspace(id) {
  if (id === "main") return;
  const r = readRegistry();
  r.extra = r.extra.filter((w) => w.id !== id);
  if (r.disconnected) r.disconnected = r.disconnected.filter((d) => d !== id);
  if (r.current === id) r.current = "main";
  writeRegistry(r);
}
function markRelaunch() {
  restoreBaseEnv();
  process.env.CONVERSATIONS_RELAUNCH = "1";
}
function restoreBaseEnv() {
  for (const k of ENV_KEYS) {
    if (BASE[k]) process.env[k] = BASE[k];
    else delete process.env[k];
  }
  delete process.env.CONVERSATIONS_CLAUDE_LAUNCHER;
}
function prepareSwitch(id) {
  const r = readRegistry();
  r.current = id;
  writeRegistry(r);
  restoreBaseEnv();
}
var mainAccountRecord = () => BASE.CLAUDE_CONFIG_DIR ? path3.join(BASE.CLAUDE_CONFIG_DIR, ".claude.json") : path3.join(os3.homedir(), ".claude.json");
function mainRemote() {
  try {
    const c = JSON.parse(fs2.readFileSync(path3.join(baseSyncHome(), "config.json"), "utf8"));
    return typeof c?.remote === "string" ? c.remote : null;
  } catch {
    return null;
  }
}
function workspaceEnv(w) {
  return w.id === "main" ? {} : { CLAUDE_CONFIG_DIR: w.claudeDir, CLAUDE_SYNC_HOME: w.syncHome };
}
(() => {
  const asked = askedFor(process.argv);
  const w = listWorkspaces().workspaces.find((x) => x.id === asked && !x.disconnected) ?? currentWorkspace();
  thisId = w.id;
  restoreBaseEnv();
  if (w.id === "main") return;
  process.env.CLAUDE_CONFIG_DIR = w.claudeDir;
  process.env.CLAUDE_SYNC_HOME = w.syncHome;
  process.env.CONVERSATIONS_DATA_DIR = w.dataDir;
  process.env.CONVERSATIONS_ENGINE = baseEngine();
})();

// src/main/open-windows.ts
import fs3 from "node:fs";
import os4 from "node:os";
import path4 from "node:path";
var processAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
};
var bootTime = () => Date.now() - os4.uptime() * 1e3;
var MARK_EVERY_MS = 6e4;
var MARK_STALE_MS = 3 * MARK_EVERY_MS;
var live = (m, alive, since) => {
  if (!m || !alive(m.pid)) return false;
  const at = Date.parse(m.at);
  return at >= since - 6e4 && Date.now() - at < MARK_STALE_MS;
};
var markFile = (id, dir = openMarksDir()) => path4.join(dir, `${id}.json`);
function readMark(id, dir = openMarksDir()) {
  try {
    const m = JSON.parse(fs3.readFileSync(markFile(id, dir), "utf8"));
    return typeof m?.pid === "number" ? m : null;
  } catch {
    return null;
  }
}
function markOpen(id, pid = process.pid, dir = openMarksDir()) {
  try {
    fs3.mkdirSync(dir, { recursive: true });
    const tmp = `${markFile(id, dir)}.${pid}.tmp`;
    fs3.writeFileSync(tmp, JSON.stringify({ pid, at: (/* @__PURE__ */ new Date()).toISOString() }));
    fs3.renameSync(tmp, markFile(id, dir));
  } catch {
  }
}
function unmarkOpen(id, pid = process.pid, dir = openMarksDir()) {
  if (readMark(id, dir)?.pid !== pid) return;
  try {
    fs3.rmSync(markFile(id, dir), { force: true });
  } catch {
  }
}
function openElsewhere(id, pid = process.pid, dir = openMarksDir(), alive = processAlive, since = bootTime()) {
  const m = readMark(id, dir);
  return live(m, alive, since) && m.pid !== pid;
}
var recorded = (dir) => {
  try {
    return fs3.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).filter((id) => isWorkspaceId(id));
  } catch {
    return [];
  }
};
function leftOpen(dir = openMarksDir(), alive = processAlive, since = bootTime()) {
  return recorded(dir).filter((id) => {
    const m = readMark(id, dir);
    return !!m && !live(m, alive, since);
  });
}
function openNow(pid = process.pid, dir = openMarksDir(), alive = processAlive, since = bootTime()) {
  return recorded(dir).filter((id) => {
    const m = readMark(id, dir);
    return live(m, alive, since) && m.pid !== pid;
  });
}
function startArgs(argv, workspace, extra = []) {
  const once = (a) => a === "--hidden" || a === "--restart-for-update" || a === "--restart-others" || a.startsWith("--workspace=") || a.startsWith("conversations://");
  return [...argv.slice(1).filter((a) => !once(a)), `--workspace=${workspace}`, ...extra];
}
function dropMark(id, dir = openMarksDir()) {
  try {
    fs3.rmSync(markFile(id, dir), { force: true });
  } catch {
  }
}

// src/main/workspace-actions.ts
import fs6 from "node:fs";
import os6 from "node:os";
import path7 from "node:path";
import { spawn as spawn2 } from "node:child_process";

// src/main/log.ts
import fs4 from "node:fs";
import path5 from "node:path";
var file = null;
function log(scope, message) {
  try {
    file ??= path5.join(appDataDir(), "app.log");
    try {
      if (fs4.statSync(file).size > 1024 * 1024) fs4.renameSync(file, `${file}.1`);
    } catch {
    }
    fs4.appendFileSync(file, `${(/* @__PURE__ */ new Date()).toISOString()} [${scope}] ${message}
`);
  } catch {
  }
  if (process.env.CONVERSATIONS_DEBUG) console.log(`[${scope}] ${message}`);
}

// src/main/claude.ts
import fs5 from "node:fs";
import os5 from "node:os";
import path6 from "node:path";
import { spawn } from "node:child_process";
var KEEP_MS = 6e4;
var cached = null;
var refreshing = null;
function run(exe, args, timeoutMs) {
  return new Promise((resolve) => {
    let out = "";
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(out);
    };
    let child;
    try {
      child = spawn(exe, args, { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      resolve("");
      return;
    }
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
      }
      done();
    }, timeoutMs);
    child.stdout?.on("data", (d) => out += d);
    child.on("error", done);
    child.on("close", done);
  });
}
function knownCandidates(platform = process.platform, home = os5.homedir(), env = process.env) {
  const out = [];
  if (env.CONVERSATIONS_CLAUDE_PATH) out.push(env.CONVERSATIONS_CLAUDE_PATH);
  if (platform !== "win32") {
    const p = path6.posix;
    out.push(p.join(home, ".local", "bin", "claude"), p.join(home, ".claude", "local", "claude"));
    out.push("/opt/homebrew/bin/claude", "/usr/local/bin/claude");
    for (const d of [".npm-global", ".volta", ".bun"]) out.push(p.join(home, d, "bin", "claude"));
    return out;
  }
  const appData = env.APPDATA || path6.join(home, "AppData", "Roaming");
  const local = env.LOCALAPPDATA || path6.join(home, "AppData", "Local");
  out.push(path6.join(home, ".local", "bin", "claude.exe"));
  out.push(path6.join(appData, "npm", "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe"));
  out.push(path6.join(local, "Programs", "claude", "claude.exe"));
  return out;
}
function onPath(envPath = process.env.PATH ?? "") {
  return envPath.split(":").filter((d) => d.startsWith("/")).map((d) => path6.posix.join(d, "claude"));
}
function findClaudeNow() {
  return knownCandidates().find(isFile) ?? (process.platform === "win32" ? null : onPath().find(isFile) ?? null);
}
async function pathCandidates() {
  if (process.platform !== "win32") return onPath();
  const out = [];
  const where = await run("where.exe", ["claude"], 1e4);
  for (const line of where.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) {
    if (line.toLowerCase().endsWith(".exe")) out.push(line);
    else if (line.toLowerCase().endsWith(".cmd")) {
      try {
        const m = fs5.readFileSync(line, "utf8").match(/"%dp0%\\([^"]+\.exe)"/i);
        if (m) out.push(path6.join(path6.dirname(line), m[1]));
      } catch {
      }
    }
  }
  return out;
}
var isFile = (p) => {
  try {
    return fs5.statSync(p).isFile();
  } catch {
    return false;
  }
};
function signedInNow() {
  try {
    if (fs5.existsSync(path6.join(claudeDir(), ".credentials.json"))) return true;
    const record = process.env.CLAUDE_CONFIG_DIR ? path6.join(claudeDir(), ".claude.json") : path6.join(os5.homedir(), ".claude.json");
    const cfg = JSON.parse(fs5.readFileSync(record, "utf8"));
    return !!cfg?.oauthAccount;
  } catch {
    return null;
  }
}
function claudeInstall() {
  if (cached) return cached.value;
  const exe = findClaudeNow();
  return { found: !!exe, path: exe, version: null, signedIn: signedInNow() };
}
var repairedAt = 0;
async function repairNpmInstall(pkg = path6.join(process.env.APPDATA || path6.join(os5.homedir(), "AppData", "Roaming"), "npm", "node_modules", "@anthropic-ai", "claude-code"), node = process.execPath) {
  const exe = path6.join(pkg, "bin", "claude.exe");
  const step = path6.join(pkg, "install.cjs");
  if (isFile(exe) || !isFile(step) || Date.now() - repairedAt < 10 * 6e4) return isFile(exe);
  repairedAt = Date.now();
  log("app", "Claude Code's program is missing after an update; running its install step again");
  await new Promise((done) => {
    const child = spawn(node, [step], { cwd: pkg, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, windowsHide: true, stdio: "ignore" });
    const timer = setTimeout(() => child.kill(), 12e4);
    child.on("error", () => done());
    child.on("exit", () => {
      clearTimeout(timer);
      done();
    });
  });
  const ok = isFile(exe);
  log("app", ok ? "Claude Code repaired" : "Claude Code could not be repaired: reinstall it");
  return ok;
}
function refreshClaude(force = false) {
  if (!force && cached && Date.now() - cached.at < KEEP_MS) return Promise.resolve(cached.value);
  refreshing ??= (async () => {
    let exe = knownCandidates().find(isFile) ?? null;
    if (!exe) exe = (await pathCandidates()).find(isFile) ?? null;
    if (!exe && process.platform === "win32") void repairNpmInstall().then((ok) => ok && void refreshClaude(true));
    const version = exe ? (await run(exe, ["--version"], 15e3)).match(/(\d+\.\d+\.\d+)/)?.[1] ?? null : null;
    const value = { found: !!exe, path: exe, version, signedIn: signedInNow() };
    cached = { at: Date.now(), value };
    return value;
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}
function claudeDefaultModel() {
  try {
    const s = JSON.parse(fs5.readFileSync(path6.join(claudeDir(), "settings.json"), "utf8"));
    return typeof s?.model === "string" && s.model.trim() ? s.model.trim() : null;
  } catch {
    return null;
  }
}
var terminal = null;
function hasWindowsTerminal() {
  if (process.platform !== "win32") return false;
  if (terminal !== null) return terminal;
  const alias = path6.join(process.env.LOCALAPPDATA || "", "Microsoft", "WindowsApps", "wt.exe");
  if (fs5.existsSync(alias)) return terminal = true;
  void run("where.exe", ["wt"], 1e4).then((out) => terminal = out.trim().length > 0);
  return false;
}

// src/main/words.ts
var PC = process.platform === "darwin" ? "Mac" : "PC";

// src/main/workspace-actions.ts
function signedIn(w) {
  try {
    if (fs6.existsSync(path7.join(w.claudeDir, ".credentials.json"))) return true;
    const cfg = w.id === "main" ? mainAccountRecord() : path7.join(w.claudeDir, ".claude.json");
    return !!JSON.parse(fs6.readFileSync(cfg, "utf8"))?.oauthAccount;
  } catch {
    return false;
  }
}
function workspacesForWindow() {
  const { workspaces } = listWorkspaces();
  const current = currentWorkspace().id;
  const here = workspaces.map((w) => ({ id: w.id, name: w.name, remote: w.remote, setUp: w.id === "main" || fs6.existsSync(path7.join(w.syncHome, "repo", ".git")), signedIn: signedIn(w), disconnected: w.disconnected, openElsewhere: w.id !== current && openElsewhere(w.id) }));
  const elsewhere = readShared().filter((s) => !here.some((h) => h.id === s.id)).map((s) => ({ ...s, setUp: false, signedIn: false, disconnected: false }));
  return { current, workspaces: [...here, ...elsewhere] };
}
var sharedDir = () => path7.join(baseRepoDir(), "_shared", "workspaces");
function readShared() {
  let files2 = [];
  try {
    files2 = fs6.readdirSync(sharedDir()).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
  const out = [];
  for (const f of files2) {
    try {
      const w = JSON.parse(fs6.readFileSync(path7.join(sharedDir(), f), "utf8"));
      if (w && isWorkspaceId(w.id) && w.id !== "main" && `${w.id}.json` === f && typeof w.name === "string" && typeof w.remote === "string" && isRemote(w.remote)) out.push({ id: w.id, name: w.name, remote: w.remote });
    } catch {
    }
  }
  return out;
}
async function shareWorkspace(w) {
  const r = await run2([baseEngine(), "share-workspace", "--id", w.id, "--name", w.name, "--remote", w.remote], baseEnv(), 2 * 6e4);
  if (r.code !== 0 || !/"ok":\s*true/.test(r.out)) log("app", `could not share workspace ${w.id}: ${r.out.trim().slice(-300)}`);
}
function run2(argv, env, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn2(process.execPath, argv, { env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, windowsHide: true, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => out += d);
    child.stderr.on("data", (d) => out += d);
    const timer = setTimeout(() => {
      out += "\nthe setup took too long and was stopped";
      if (process.platform === "win32" && child.pid) spawn2("taskkill", ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true });
      else if (child.pid) {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      }
    }, timeoutMs);
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ code: null, out: e.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, out });
    });
  });
}
var repoKey = (u) => u.trim().replace(/\\/g, "/").replace(/\/+$/, "").replace(/\.git$/i, "").replace(/^ssh:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\//i, "$1/").replace(/^[^@/]+@([^:/]+):/, "$1/").replace(/^https?:\/\/(?:[^@/]+@)?/i, "").toLowerCase();
var sameRepo = (a, b) => repoKey(a) === repoKey(b);
function isRemote(v) {
  if (typeof v !== "string" || v.length > 400 || /[\s"'`<>|;&$]/.test(v)) return false;
  return /^https:\/\/[^/]+\/.+/.test(v) || /^git@[^:]+:.+/.test(v) || path7.isAbsolute(v) && fs6.existsSync(v);
}
function baseMachine() {
  try {
    const cfg = JSON.parse(fs6.readFileSync(path7.join(path7.dirname(baseRepoDir()), "config.json"), "utf8"));
    if (typeof cfg?.machine === "string" && cfg.machine) return cfg.machine;
  } catch {
  }
  return os6.hostname();
}
async function setUpWorkspace(input) {
  const name = input.name.trim().slice(0, 40);
  if (!name) return { ok: false, err: "Give the workspace a name" };
  if (!isRemote(input.remote)) return { ok: false, err: "That doesn't look like a repository address (https://github.com/you/repo)" };
  const remote = input.remote.trim();
  const main = mainRemote();
  if (main && sameRepo(main, remote)) return { ok: false, err: "That's the repository of your first workspace. A new workspace needs its own, new repository." };
  const known = listWorkspaces().workspaces;
  const retry = input.id && isWorkspaceId(input.id) && input.id !== "main" ? input.id : null;
  const clash = known.find((w2) => w2.remote && w2.id !== retry && sameRepo(w2.remote, remote));
  if (clash) return { ok: false, err: `That repository is already the ${clash.name} workspace's.` };
  const id = retry ?? newWorkspaceId(name);
  const isNew = !known.some((w2) => w2.id === id);
  const w = { id, name, remote, ...folders(id), disconnected: false };
  const made = [w.syncHome, w.claudeDir].filter((d) => !fs6.existsSync(d));
  fs6.mkdirSync(w.claudeDir, { recursive: true });
  const installer = path7.join(path7.dirname(baseEngine()), "install.mjs");
  const r = await run2([installer, "--remote", remote, "--machine", baseMachine()], { ...baseEnv(), CLAUDE_CONFIG_DIR: w.claudeDir, CLAUDE_SYNC_HOME: w.syncHome }, 10 * 6e4);
  if (r.code !== 0) {
    const why = r.out.trim().split(/\r?\n/).filter(Boolean).pop() ?? "the setup stopped";
    log("app", `workspace ${id} setup failed: ${r.out.trim().slice(-600)}`);
    if (isNew) removeWorkspace(id);
    for (const d of made) {
      try {
        fs6.rmSync(d, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
      } catch {
      }
    }
    const github = /could not read from remote|authentication failed|permission denied|repository not found|returned error: 40[34]/i.test(r.out);
    return { ok: false, id, err: github ? `GitHub didn't let this ${PC} into that repository. Check the address, and that you can open it on github.com while signed in.` : why };
  }
  addWorkspace({ id, name, remote });
  await shareWorkspace({ id, name, remote });
  writeLauncher(w);
  seedSettings(w);
  log("app", `workspace ${id} set up on this ${PC}`);
  return { ok: true, id };
}
function seedSettings(w) {
  const target = path7.join(w.dataDir, "settings.json");
  if (fs6.existsSync(target)) return;
  let s = {};
  try {
    s = JSON.parse(fs6.readFileSync(path7.join(listWorkspaces().workspaces[0].dataDir, "settings.json"), "utf8"));
  } catch {
  }
  delete s.folders;
  try {
    fs6.mkdirSync(w.dataDir, { recursive: true });
    fs6.writeFileSync(target, JSON.stringify({ ...s, welcomed: true }, null, 2));
  } catch (e) {
    log("app", `could not start ${w.id}'s settings: ${e.message}`);
  }
}
function launcherDir() {
  if (process.env.CONVERSATIONS_LAUNCHER_DIR) return process.env.CONVERSATIONS_LAUNCHER_DIR;
  if (process.platform !== "win32") return path7.join(os6.homedir(), ".local", "bin");
  return path7.join(localBase(), "Microsoft", "WindowsApps");
}
function launcherPath(w) {
  return path7.join(launcherDir(), process.platform === "win32" ? `claude-${w.id}.cmd` : `claude-${w.id}`);
}
function claudeExe() {
  if (process.platform !== "win32") return findClaudeNow() ?? "claude";
  const npm = path7.join(process.env.APPDATA || path7.join(os6.homedir(), "AppData", "Roaming"), "npm", "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe");
  if (fs6.existsSync(npm)) return npm;
  const native = path7.join(os6.homedir(), ".local", "bin", "claude.exe");
  return fs6.existsSync(native) ? native : "claude";
}
function launcherScript(platform, exe, env, name) {
  if (platform === "win32") {
    const q = (s) => s.replace(/%/g, "%%");
    const set2 = (k) => `set "${k}=${q(env[k] ?? "")}"`;
    return ["@echo off", set2("CLAUDE_CONFIG_DIR"), set2("CLAUDE_SYNC_HOME"), `${exe === "claude" ? "claude" : `"${q(exe)}"`} %*`, ""].join("\r\n");
  }
  const sq = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
  const set = (k) => env[k] ? `export ${k}=${sq(env[k])}` : `unset ${k}`;
  return ["#!/bin/sh", `# Claude Code in the ${name.replace(/[\r\n]/g, " ")} workspace. Written by Conversations.`, set("CLAUDE_CONFIG_DIR"), set("CLAUDE_SYNC_HOME"), `exec ${exe === "claude" ? "claude" : sq(exe)} "$@"`, ""].join("\n");
}
function writeLauncher(w) {
  const file4 = launcherPath(w);
  if (!file4) return false;
  const env = w.id === "main" ? baseEnv() : { CLAUDE_CONFIG_DIR: w.claudeDir, CLAUDE_SYNC_HOME: w.syncHome };
  const body = launcherScript(process.platform, claudeExe(), { CLAUDE_CONFIG_DIR: env.CLAUDE_CONFIG_DIR, CLAUDE_SYNC_HOME: env.CLAUDE_SYNC_HOME }, w.name);
  try {
    fs6.mkdirSync(path7.dirname(file4), { recursive: true });
    fs6.writeFileSync(file4, body, { mode: 493 });
    if (process.platform !== "win32") fs6.chmodSync(file4, 493);
    return true;
  } catch (e) {
    log("app", `could not write ${file4}: ${e.message}`);
    return false;
  }
}

// src/main/main.ts
import fs38 from "node:fs";
import { execFile as execFile4, spawn as spawn13 } from "node:child_process";
import os22 from "node:os";
import path38 from "node:path";
import { fileURLToPath } from "node:url";

// src/main/alert.ts
var WORKING = /* @__PURE__ */ new Set(["thinking", "running-tool", "writing", "waiting-approval"]);
var SETTLE_MS = 1500;
var AlertWatcher = class {
  constructor(fire) {
    this.fire = fire;
  }
  fire;
  states = /* @__PURE__ */ new Map();
  asked = /* @__PURE__ */ new Map();
  timers = /* @__PURE__ */ new Map();
  note(st) {
    const id = st.conversationId;
    if (!id) return;
    const before = this.states.get(id);
    this.states.set(id, st.state);
    const request = st.state === "waiting-approval" ? st.permission?.requestId : void 0;
    if (request && this.asked.get(id) !== request) {
      this.asked.set(id, request);
      this.cancel(id);
      this.fire(id, "needs-you");
      return;
    }
    if (WORKING.has(st.state)) {
      this.cancel(id);
    } else if (st.state === "idle" && before && WORKING.has(before) || st.state === "error" && before && (WORKING.has(before) || before === "starting")) {
      this.cancel(id);
      const why = st.state === "error" ? "stopped" : "finished";
      const timer = setTimeout(() => {
        this.timers.delete(id);
        if (this.states.get(id) === st.state) this.fire(id, why);
      }, SETTLE_MS);
      timer.unref?.();
      this.timers.set(id, timer);
    }
  }
  cancel(id) {
    const t = this.timers.get(id);
    if (t) clearTimeout(t);
    this.timers.delete(id);
  }
};

// src/main/main.ts
import { app as app5, BrowserWindow as BrowserWindow3, clipboard, dialog as dialog3, ipcMain, Menu as Menu2, nativeImage, nativeTheme as nativeTheme2, Notification as Notification2, powerMonitor, powerSaveBlocker, session as electronSession2, shell as shell2, Tray } from "electron";

// src/main/index/service.ts
import fs8 from "node:fs";
import os7 from "node:os";
import path9 from "node:path";
import zlib from "node:zlib";
import { EventEmitter } from "node:events";
import { Worker } from "node:worker_threads";

// src/main/index/db.ts
import { DatabaseSync } from "node:sqlite";
var SCHEMA_VERSION = 5;
function openDb(file4, { readOnly = false } = {}) {
  const db = new DatabaseSync(file4, { readOnly });
  db.exec("PRAGMA busy_timeout = 4000");
  if (!readOnly) {
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("PRAGMA synchronous = NORMAL");
    migrate(db);
    addTags(db);
  }
  db.exec("PRAGMA foreign_keys = OFF");
  return db;
}
function addTags(db) {
  const cols = db.prepare("PRAGMA table_info(edits)").all();
  if (cols.length && !cols.some((c) => c.name === "tags")) db.exec("ALTER TABLE edits ADD COLUMN tags TEXT");
  db.exec("CREATE TABLE IF NOT EXISTS tag_defs (id TEXT PRIMARY KEY, name TEXT, color TEXT, deleted INTEGER)");
}
function migrate(db) {
  db.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)");
  const row = db.prepare("SELECT value FROM meta WHERE key = 'schema'").get();
  const current = Number(row?.value || 0);
  if (current === SCHEMA_VERSION) return;
  const keepState = current > 0 ? safeAll(db, "SELECT conversation_id, seen_at, seen_last_at FROM local_state") : [];
  const keepApp = current > 0 ? safeAll(db, "SELECT conversation_id, cwd, created_at FROM app_sessions") : [];
  db.exec(`
    DROP TABLE IF EXISTS sources;
    DROP TABLE IF EXISTS conversations;
    DROP TABLE IF EXISTS items;
    DROP TABLE IF EXISTS fts;
    DROP TABLE IF EXISTS fts_rows;
    DROP TABLE IF EXISTS fts_title;
    DROP TABLE IF EXISTS fts_vocab;
    DROP TABLE IF EXISTS edits;
    DROP TABLE IF EXISTS local_state;
    DROP TABLE IF EXISTS app_sessions;
    DROP TABLE IF EXISTS machines;
    DROP TABLE IF EXISTS machine_activity;
  `);
  db.exec(`
    CREATE TABLE sources (
      path TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      size INTEGER NOT NULL,
      mtime_ms INTEGER NOT NULL
    );
    CREATE INDEX sources_conv ON sources(conversation_id);

    CREATE TABLE conversations (
      id TEXT PRIMARY KEY,
      sig TEXT NOT NULL,
      primary_path TEXT,
      local_path TEXT,
      repo_dir TEXT,
      folder_key TEXT,
      project_id TEXT NOT NULL,
      project_label TEXT NOT NULL,
      title TEXT NOT NULL,
      first_prompt TEXT,
      last_prompt TEXT,
      preview TEXT NOT NULL DEFAULT '',
      started_at TEXT,
      last_at TEXT,
      prompts INTEGER NOT NULL DEFAULT 0,
      bytes INTEGER NOT NULL DEFAULT 0,
      last_pc TEXT,
      pcs TEXT NOT NULL DEFAULT '[]',
      cwd TEXT,
      git_branch TEXT,
      model TEXT,
      version TEXT,
      context_tokens INTEGER,
      peak_context_tokens INTEGER NOT NULL DEFAULT 0,
      local_mtime_ms INTEGER,
      item_count INTEGER NOT NULL DEFAULT 0,
      indexed_at TEXT NOT NULL
    );
    CREATE INDEX conversations_last ON conversations(last_at DESC);
    CREATE INDEX conversations_project ON conversations(project_id);

    CREATE TABLE items (
      conversation_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      json TEXT NOT NULL,
      PRIMARY KEY (conversation_id, seq)
    ) WITHOUT ROWID;

    CREATE VIRTUAL TABLE fts USING fts5(body, conversation_id UNINDEXED, seq UNINDEXED, role UNINDEXED, tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3');
    CREATE TABLE fts_rows (conversation_id TEXT NOT NULL, row INTEGER NOT NULL);
    CREATE INDEX fts_rows_conv ON fts_rows(conversation_id);
    CREATE VIRTUAL TABLE fts_title USING fts5(title, conversation_id UNINDEXED, tokenize = 'unicode61 remove_diacritics 2', prefix = '1 2 3');
    CREATE VIRTUAL TABLE fts_vocab USING fts5vocab(fts, 'row');

    CREATE TABLE edits (
      conversation_id TEXT PRIMARY KEY,
      pinned INTEGER,
      title TEXT,
      archived INTEGER,
      deleted INTEGER,
      app INTEGER,
      tags TEXT
    );

    CREATE TABLE tag_defs (
      id TEXT PRIMARY KEY,
      name TEXT,
      color TEXT,
      deleted INTEGER
    );

    CREATE TABLE local_state (
      conversation_id TEXT PRIMARY KEY,
      seen_at TEXT,
      seen_last_at TEXT
    );

    CREATE TABLE app_sessions (
      conversation_id TEXT PRIMARY KEY,
      cwd TEXT,
      created_at TEXT
    );

    CREATE TABLE machines (
      prefix TEXT PRIMARY KEY,
      name TEXT NOT NULL
    );

    CREATE TABLE machine_activity (
      name TEXT PRIMARY KEY,
      last_push_at TEXT
    );
  `);
  const insState = db.prepare("INSERT OR REPLACE INTO local_state (conversation_id, seen_at, seen_last_at) VALUES (?, ?, ?)");
  for (const r of keepState) insState.run(r.conversation_id, r.seen_at, r.seen_last_at);
  const insApp = db.prepare("INSERT OR REPLACE INTO app_sessions (conversation_id, cwd, created_at) VALUES (?, ?, ?)");
  for (const r of keepApp) insApp.run(r.conversation_id, r.cwd, r.created_at);
  db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', ?)").run(String(SCHEMA_VERSION));
}
function safeAll(db, sql) {
  try {
    return db.prepare(sql).all();
  } catch {
    return [];
  }
}

// src/main/sync/repo-read.ts
import fs7 from "node:fs";
import path8 from "node:path";
function readJson(p) {
  try {
    return JSON.parse(fs7.readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}
function readDevices(repoDir2) {
  const dir = path8.join(repoDir2, "_devices");
  const out = [];
  try {
    for (const f of fs7.readdirSync(dir)) {
      if (!f.endsWith(".json")) continue;
      const d = readJson(path8.join(dir, f));
      if (d?.name) out.push({ ...d, slug: f.replace(/\.json$/, "") });
    }
  } catch {
  }
  return out;
}
var PARTS_FILE = "transcript.parts.json";
var PART_FILE = /^transcript\.\d{3}\.jsonl$/;
var isPackedTranscript = (file4) => file4.endsWith(".gz") || path8.basename(file4) === PARTS_FILE;

// src/main/index/service.ts
var IndexService = class _IndexService extends EventEmitter {
  db;
  worker;
  watchers = [];
  dirty = /* @__PURE__ */ new Set();
  dirtyAll = false;
  timer = null;
  periodic = null;
  hotTimer = null;
  /** Size and time of each live conversation's transcript at the last look. */
  hotSeen = /* @__PURE__ */ new Map();
  /** Where each live conversation's transcript is, found once. */
  hotPaths = /* @__PURE__ */ new Map();
  busy = false;
  queued = false;
  ready = false;
  firstRun = false;
  dbPath = path9.join(appDataDir(), "index.db");
  workerFile = "";
  restarts = 0;
  stopped = false;
  /** How many times a worker that died is started again before the index is left as it is. */
  static MAX_RESTARTS = 3;
  /**
   * Starts the worker and waits until the index is ready. If the worker dies
   * before that (a damaged index.db, a full disk), the index files are removed
   * and it is tried once more; after that the error is thrown, so the app can
   * carry on without an index instead of waiting forever.
   */
  async start(workerFile) {
    this.workerFile = workerFile;
    try {
      await this.spawnWorker();
    } catch (e) {
      log("index", `the index could not be opened (${e.message}); starting it afresh`);
      this.removeDbFiles();
      await this.spawnWorker();
    }
    this.db = openDb(this.dbPath, { readOnly: false });
    this.ready = true;
    this.scan("startup");
    this.watch();
    this.periodic = setInterval(() => this.scan("periodic"), 6e4);
  }
  removeDbFiles() {
    for (const suffix of ["", "-wal", "-shm", "-journal"]) {
      try {
        fs8.rmSync(`${this.dbPath}${suffix}`, { force: true });
      } catch {
      }
    }
  }
  /** The worker, and the promise of its "ready" message; rejected if it dies first. */
  spawnWorker() {
    const worker = new Worker(this.workerFile, {
      workerData: { dbPath: this.dbPath, opts: { projectsDir: projectsDir(), repoDir: repoDir(), home: os7.homedir(), thisMachine: thisMachine() } }
    });
    this.worker = worker;
    return new Promise((resolve, reject) => {
      let ready = false;
      worker.on("message", (m) => {
        if (m.type === "ready") {
          ready = true;
          resolve();
        } else this.onMessage(m);
      });
      worker.on("error", (e) => {
        log("index", `worker crashed: ${e.stack || e}`);
        if (!ready) reject(e);
      });
      worker.on("exit", (code) => {
        if (this.worker !== worker) return;
        if (!ready) {
          reject(new Error(`index worker exited with code ${code} before it was ready`));
          return;
        }
        this.busy = false;
        if (this.stopped) return;
        if (this.restarts >= _IndexService.MAX_RESTARTS) {
          log("index", `worker exited (code ${code}) ${this.restarts} times; the index is no longer updated until the app restarts`);
          return;
        }
        this.restarts++;
        log("index", `worker exited (code ${code}); starting it again (${this.restarts} of ${_IndexService.MAX_RESTARTS})`);
        this.spawnWorker().then(
          () => this.scan("restart"),
          (e) => log("index", `worker could not be started again: ${e.message}`)
        );
      });
    });
  }
  onMessage(m) {
    if (m.type === "scanned") {
      this.busy = false;
      const changed = [...m.changed ?? [], ...m.removed ?? []];
      if (changed.length || m.reason === "startup" || m.reason === "restart") this.emit("changed", changed, m);
      if (m.reason === "startup") log("index", `startup scan: ${m.changed.length} indexed of ${m.total} in ${m.ms} ms`);
      if (this.queued) {
        this.queued = false;
        this.flush();
      }
    } else if (m.type === "first-run") {
      this.firstRun = true;
      this.emit("first-run", m.total);
    } else if (m.type === "error") {
      this.busy = false;
      log("index", `worker error: ${String(m.message).slice(0, 500)}`);
    }
  }
  /** Full rescan (cheap: only changed files are read). */
  scan(reason = "manual") {
    this.dirtyAll = true;
    this.flushSoon(reason === "startup" ? 0 : 50, reason);
  }
  /** A conversation the app itself started: keep it even though it was made by the SDK. */
  own(id, cwd) {
    this.worker.postMessage({ type: "own", id, cwd });
  }
  watch() {
    const add = (dir, toId) => {
      if (!fs8.existsSync(dir)) return;
      try {
        const w = fs8.watch(dir, { recursive: true }, (_ev, file4) => {
          if (!file4) return this.scan("watch");
          const rel = String(file4);
          if (rel.startsWith(".git") || rel.includes(`${path9.sep}.git${path9.sep}`)) return;
          const id = toId(rel);
          if (id) {
            this.dirty.add(id);
            this.flushSoon(400);
          } else if (rel.startsWith("_state") || rel.startsWith("_devices")) {
            this.scan("edits");
          }
        });
        w.on("error", (e) => log("index", `watch error on ${dir}: ${e.message}`));
        this.watchers.push(w);
      } catch (e) {
        log("index", `cannot watch ${dir}: ${e.message}`);
      }
    };
    add(projectsDir(), (rel) => {
      const parts = rel.split(path9.sep);
      if (parts.length === 2 && parts[1].endsWith(".jsonl")) return parts[1].slice(0, -6);
      return null;
    });
    add(repoDir(), (rel) => {
      const parts = rel.split(path9.sep);
      if (parts.length === 3 && /^(transcript\.jsonl(\.gz)?|transcript\.parts\.json|meta\.json)$/.test(parts[2])) return parts[1];
      return null;
    });
  }
  /**
   * Conversations that are being written right now (open in a terminal or in the
   * app, or on screen) are looked at every 1.5 s. Claude Code keeps a transcript
   * open while it runs, and Windows reports no change to a file another program
   * holds open, so the watcher alone would leave them stale until it closes.
   */
  watchLive(liveIds, everyMs = 1500) {
    if (this.hotTimer) clearInterval(this.hotTimer);
    this.hotTimer = setInterval(() => {
      try {
        this.pollLive(liveIds());
      } catch (e) {
        log("index", `live check failed: ${e.message}`);
      }
    }, everyMs);
    this.hotTimer.unref?.();
  }
  /** One look at the live conversations' transcripts; a size or time change marks them for the worker. */
  pollLive(ids) {
    if (!this.ready) return;
    const now = /* @__PURE__ */ new Set();
    let any = false;
    for (const id of ids) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) || now.has(id)) continue;
      now.add(id);
      const file4 = this.livePath(id);
      if (!file4) continue;
      let sig;
      try {
        const st = fs8.statSync(file4);
        sig = `${st.size}:${st.mtimeMs}`;
      } catch {
        this.hotPaths.delete(id);
        continue;
      }
      const before = this.hotSeen.get(id);
      this.hotSeen.set(id, sig);
      if (before !== void 0 && before !== sig) {
        this.dirty.add(id);
        any = true;
      }
    }
    for (const id of [...this.hotSeen.keys()]) if (!now.has(id)) this.hotSeen.delete(id);
    for (const id of [...this.hotPaths.keys()]) if (!now.has(id)) this.hotPaths.delete(id);
    if (any) this.flushSoon(100);
  }
  /** This PC's transcript for a conversation: from the index, or found in the projects folder. */
  livePath(id) {
    const hit = this.hotPaths.get(id);
    if (hit && (hit.path || Date.now() - hit.at < 1e4)) return hit.path;
    let found = null;
    try {
      const row = this.db.prepare("SELECT local_path FROM conversations WHERE id = ?").get(id);
      if (row?.local_path && fs8.existsSync(row.local_path)) found = row.local_path;
    } catch {
    }
    if (!found) {
      try {
        for (const d of fs8.readdirSync(projectsDir(), { withFileTypes: true })) {
          if (!d.isDirectory()) continue;
          const f = path9.join(projectsDir(), d.name, `${id}.jsonl`);
          if (fs8.existsSync(f)) {
            found = f;
            break;
          }
        }
      } catch {
      }
    }
    this.hotPaths.set(id, { path: found, at: Date.now() });
    return found;
  }
  flushSoon(ms, reason = "watch") {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(reason), ms);
  }
  flush(reason = "watch") {
    if (!this.ready) return;
    if (this.busy) {
      this.queued = true;
      return;
    }
    const only = this.dirtyAll ? void 0 : [...this.dirty];
    if (!this.dirtyAll && !only?.length) return;
    this.busy = true;
    this.dirty.clear();
    this.dirtyAll = false;
    this.worker.postMessage({ type: "scan", only, reason });
  }
  /** An image from a transcript, as a data URL. Only files under the two transcript folders can be read. */
  /** The last compressed transcript an image came from, already unpacked. */
  gzCache = null;
  async unpacked(file4) {
    const st = fs8.statSync(file4);
    const sig = `${st.size}:${st.mtimeMs}`;
    if (this.gzCache?.file === file4 && this.gzCache.sig === sig) return this.gzCache.buf;
    const gunzip = (f) => new Promise((resolve, reject) => zlib.gunzip(fs8.readFileSync(f), (err, out) => err ? reject(err) : resolve(out)));
    let buf;
    if (path9.basename(file4) === PARTS_FILE) {
      const manifest = JSON.parse(fs8.readFileSync(file4, "utf8"));
      const names = (Array.isArray(manifest.parts) ? manifest.parts : []).map((p) => String(p?.file ?? ""));
      if (names.some((n) => !PART_FILE.test(n))) throw new Error("a part has a name it can't have");
      buf = Buffer.concat(await Promise.all(names.map((n) => fs8.promises.readFile(path9.join(path9.dirname(file4), n)))));
    } else buf = await gunzip(file4);
    this.gzCache = { file: file4, sig, buf };
    return buf;
  }
  async image(key) {
    const [enc2, offStr, blockStr] = key.split("|");
    const file4 = decodeURIComponent(enc2 ?? "");
    const offset = Number(offStr);
    const block = Number(blockStr);
    const allowed = [projectsDir(), repoDir()].some((root) => path9.resolve(file4).toLowerCase().startsWith(path9.resolve(root).toLowerCase() + path9.sep));
    if (!allowed || !Number.isFinite(offset) || !Number.isFinite(block)) return null;
    try {
      let line;
      if (isPackedTranscript(file4)) {
        const buf = await this.unpacked(file4);
        const end = buf.indexOf(10, offset);
        line = buf.toString("utf8", offset, end === -1 ? void 0 : end);
      } else {
        const fd = fs8.openSync(file4, "r");
        const chunks = [];
        let pos = offset;
        for (; ; ) {
          const b2 = Buffer.alloc(1024 * 1024);
          const n = fs8.readSync(fd, b2, 0, b2.length, pos);
          if (n <= 0) break;
          const nl = b2.subarray(0, n).indexOf(10);
          if (nl >= 0) {
            chunks.push(b2.subarray(0, nl));
            break;
          }
          chunks.push(b2.subarray(0, n));
          pos += n;
        }
        fs8.closeSync(fd);
        line = Buffer.concat(chunks).toString("utf8");
      }
      const entry = JSON.parse(line);
      const b = entry?.message?.content?.[block] ?? entry?.attachment?.prompt?.[block];
      if (b?.type !== "image" || b.source?.type !== "base64") return null;
      return `data:${b.source.media_type || "image/png"};base64,${b.source.data}`;
    } catch {
      return null;
    }
  }
  stop() {
    this.stopped = true;
    for (const w of this.watchers) w.close();
    if (this.periodic) clearInterval(this.periodic);
    if (this.hotTimer) clearInterval(this.hotTimer);
    void this.worker?.terminate();
  }
};

// src/shared/types.ts
var TAG_COLORS = ["blue", "orange", "green", "purple", "red", "teal", "yellow", "grey"];

// src/main/index/queries.ts
var LIVE_MS = 2 * 60 * 1e3;
var BASE2 = `
  SELECT c.*, e.pinned AS e_pinned, e.title AS e_title, e.archived AS e_archived, e.deleted AS e_deleted, e.tags AS e_tags, s.seen_last_at
  FROM conversations c
  LEFT JOIN edits e ON e.conversation_id = c.id
  LEFT JOIN local_state s ON s.conversation_id = c.id
  WHERE c.item_count >= 0`;
function toRow(r, ctx2) {
  const p = ctx2.pending.get(r.id) ?? {};
  const pinned = p.pinned ?? r.e_pinned === 1;
  const archived = p.archived ?? r.e_archived === 1;
  const title = (p.title !== void 0 ? p.title : r.e_title) || r.title;
  let tags = [];
  if (p.tags !== void 0) tags = p.tags ?? [];
  else if (r.e_tags) {
    try {
      const v = JSON.parse(r.e_tags);
      if (Array.isArray(v)) tags = v.filter((x) => typeof x === "string");
    } catch {
    }
  }
  const live2 = !!r.local_mtime_ms && ctx2.now - r.local_mtime_ms < LIVE_MS;
  const updated = !!r.last_pc && r.last_pc !== ctx2.thisMachine && !!r.last_at && (!r.seen_last_at || r.last_at > r.seen_last_at);
  let pcs = [];
  try {
    pcs = JSON.parse(r.pcs);
  } catch {
  }
  return {
    id: r.id,
    title,
    preview: r.preview || r.last_prompt || r.first_prompt || "",
    projectId: r.project_id,
    projectLabel: r.project_label,
    folderLabel: r.folder_key && r.folder_key !== r.project_label && !r.folder_key.startsWith("_") ? r.folder_key : null,
    lastAt: r.last_at,
    startedAt: r.started_at,
    lastPc: r.last_pc,
    pcs,
    prompts: r.prompts,
    bytes: r.bytes,
    pinned,
    archived,
    tags,
    updated,
    live: live2,
    runningHere: ctx2.running.has(r.id),
    onThisPc: !!r.local_path,
    cwd: r.cwd,
    model: r.model
  };
}
function allRows(db, ctx2) {
  const rows = db.prepare(`${BASE2} ORDER BY c.last_at DESC`).all();
  return rows.filter((r) => !(ctx2.pending.get(r.id)?.deleted ?? r.e_deleted === 1)).map((r) => toRow(r, ctx2));
}
function listConversations(db, q, ctx2) {
  let rows = allRows(db, ctx2);
  const scope = q.scope;
  if (scope.kind === "archived") rows = rows.filter((r) => r.archived);
  else {
    rows = rows.filter((r) => !r.archived);
    if (scope.kind === "pinned") rows = rows.filter((r) => r.pinned);
    else if (scope.kind === "project") {
      if (scope.id === "folder:*") rows = rows.filter((r) => r.projectId.startsWith("folder:") && r.projectId !== "folder:_home");
      else rows = rows.filter((r) => r.projectId === scope.id);
    } else if (scope.kind === "device") rows = rows.filter((r) => r.lastPc === scope.name || !r.lastPc && scope.name === ctx2.thisMachine);
    else if (scope.kind === "tag") rows = rows.filter((r) => r.tags.includes(scope.id));
  }
  const counts = { all: rows.length, updated: rows.filter((r) => r.updated).length, live: rows.filter((r) => r.live || r.runningHere).length };
  if (q.filter === "updated") rows = rows.filter((r) => r.updated);
  else if (q.filter === "live") rows = rows.filter((r) => r.live || r.runningHere);
  return { rows, counts };
}
function sidebarData(db, ctx2, devices2, folders3) {
  const rows = allRows(db, ctx2);
  const visible = rows.filter((r) => !r.archived);
  const byProject = /* @__PURE__ */ new Map();
  for (const r of visible) {
    const p = byProject.get(r.projectId) ?? { label: r.projectLabel, count: 0 };
    p.count++;
    byProject.set(r.projectId, p);
  }
  const local = new Set(db.prepare("SELECT DISTINCT project_id FROM conversations WHERE local_path IS NOT NULL AND item_count >= 0").all().map((r) => r.project_id));
  const projects = [];
  const otherIds = [];
  let otherCount = 0;
  for (const [id, p] of byProject) {
    if (id === "folder:_home") continue;
    if (id.startsWith("folder:")) {
      otherIds.push(id);
      otherCount += p.count;
      continue;
    }
    projects.push({ id, label: p.label, kind: "repo", count: p.count, folder: folders3[id] ?? null, onThisPc: local.has(id) });
  }
  projects.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  const home = byProject.get("folder:_home");
  if (home) projects.push({ id: "folder:_home", label: "Home folder", kind: "home", count: home.count, folder: folders3["folder:_home"] ?? null });
  return {
    total: visible.length,
    pinned: visible.filter((r) => r.pinned).length,
    archived: rows.filter((r) => r.archived).length,
    projects,
    otherFolders: { count: otherCount, ids: otherIds },
    devices: deviceSummaries(db, ctx2, devices2, rows),
    tags: tagList(db, ctx2, visible),
    pcCount: 0
  };
}
function fallbackColor(id) {
  let h = 0;
  for (const ch of id) h = h * 31 + ch.charCodeAt(0) >>> 0;
  return TAG_COLORS[h % TAG_COLORS.length];
}
function tagList(db, ctx2, rows) {
  const defs = /* @__PURE__ */ new Map();
  for (const d of db.prepare("SELECT id, name, color, deleted FROM tag_defs").all()) {
    defs.set(d.id, { name: d.name, color: d.color, deleted: d.deleted === 1 });
  }
  for (const [id, p] of ctx2.pending) {
    if (p.tagName === void 0 && p.tagColor === void 0 && p.tagDeleted === void 0) continue;
    const d = defs.get(id) ?? { name: null, color: null, deleted: false };
    if (p.tagName !== void 0) d.name = p.tagName;
    if (p.tagColor !== void 0) d.color = p.tagColor;
    if (p.tagDeleted !== void 0) d.deleted = p.tagDeleted;
    defs.set(id, d);
  }
  const counts = /* @__PURE__ */ new Map();
  for (const r of rows) for (const t of r.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
  const out = [];
  for (const [id, d] of defs) {
    if (d.deleted || !d.name) continue;
    const color = TAG_COLORS.includes(d.color ?? "") ? d.color : fallbackColor(id);
    out.push({ id, name: d.name, color, count: counts.get(id) ?? 0 });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, void 0, { sensitivity: "base" }));
}
function deviceSummaries(db, ctx2, devices2, rows) {
  const names = /* @__PURE__ */ new Set([ctx2.thisMachine]);
  for (const m of db.prepare("SELECT name FROM machines").all()) names.add(m.name);
  const pushed = new Map(db.prepare("SELECT name, last_push_at FROM machine_activity").all().map((r) => [r.name, r.last_push_at]));
  for (const n of pushed.keys()) names.add(n);
  for (const d of devices2) names.add(d.name);
  const list = rows ?? allRows(db, ctx2);
  const lastSeen = /* @__PURE__ */ new Map();
  for (const r of list) {
    if (!r.lastPc || !r.lastAt) continue;
    if (!lastSeen.has(r.lastPc) || r.lastAt > lastSeen.get(r.lastPc)) lastSeen.set(r.lastPc, r.lastAt);
  }
  const seenOf = (name) => {
    const d = devices2.find((x) => x.name === name);
    return [d?.lastSeenAt, d?.lastPushAt, pushed.get(name), lastSeen.get(name)].filter(Boolean).sort().pop() ?? null;
  };
  return [...names].sort((a, b) => a === ctx2.thisMachine ? -1 : b === ctx2.thisMachine ? 1 : String(seenOf(b) ?? "").localeCompare(String(seenOf(a) ?? "")) || a.localeCompare(b)).map((name) => {
    const d = devices2.find((x) => x.name === name);
    const seen = seenOf(name);
    const status = name === ctx2.thisMachine ? "current" : d && (d.engine ?? 0) >= 3 ? "current" : "old-sync";
    return {
      name,
      isThisPc: name === ctx2.thisMachine,
      lastSeenAt: seen,
      engine: d?.engine ?? null,
      app: d?.app ?? null,
      claudeCode: d?.claudeCode ?? null,
      status,
      color: "graphite",
      glyph: /laptop|book|surface/i.test(name) ? "laptop" : "monitor"
    };
  });
}
function conversationDetail(db, id, ctx2, folders3) {
  const r = db.prepare(`${BASE2} AND c.id = ?`).get(id);
  if (!r) return null;
  const row = toRow(r, ctx2);
  const where = row.folderLabel ?? row.projectLabel;
  const who = row.runningHere || row.live && row.lastPc === ctx2.thisMachine ? `Live on this ${PC}` : `Last on ${row.lastPc === ctx2.thisMachine ? `this ${PC}` : row.lastPc ?? "another PC"}`;
  const subtitle = [who, where, `${row.prompts} prompt${row.prompts === 1 ? "" : "s"}`].join("  \xB7  ");
  const folder = folders3[row.projectId] ?? (r.cwd && r.local_path ? r.cwd : null);
  const recentElsewhere = row.lastPc && row.lastPc !== ctx2.thisMachine && row.lastAt && ctx2.now - Date.parse(row.lastAt) < LIVE_MS ? { pc: row.lastPc, at: row.lastAt } : null;
  return {
    row,
    subtitle,
    totalItems: r.item_count,
    partial: false,
    bytes: r.bytes,
    folder,
    canContinue: !!folder,
    alsoOpenOn: recentElsewhere,
    contextPercent: contextPercent(db, r)
  };
}
function contextPercent(db, r) {
  if (!r.context_tokens || !r.model) return null;
  const peak = db.prepare("SELECT MAX(peak_context_tokens) AS p FROM conversations WHERE model = ?").get(r.model).p ?? 0;
  const window = peak > 2e5 && peak <= 1e6 ? 1e6 : /haiku/i.test(r.model) ? 2e5 : null;
  if (!window) return null;
  return Math.max(1, Math.min(100, Math.round(r.context_tokens / window * 100)));
}
function itemsPage(db, id, beforeSeq, limit) {
  const total = db.prepare("SELECT COUNT(*) AS n FROM items WHERE conversation_id = ?").get(id).n;
  const rows = beforeSeq == null ? db.prepare("SELECT json FROM items WHERE conversation_id = ? ORDER BY seq DESC LIMIT ?").all(id, limit) : db.prepare("SELECT json FROM items WHERE conversation_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?").all(id, beforeSeq, limit);
  const items = rows.map((r) => JSON.parse(r.json)).reverse();
  return { items, firstSeq: items.length ? items[0].seq : 0, total };
}
function markSeen(db, id) {
  const r = db.prepare("SELECT last_at FROM conversations WHERE id = ?").get(id);
  db.prepare("INSERT OR REPLACE INTO local_state (conversation_id, seen_at, seen_last_at) VALUES (?, ?, ?)").run(id, (/* @__PURE__ */ new Date()).toISOString(), r?.last_at ?? null);
}
function ftsQuery(text) {
  const words = text.normalize("NFKC").split(/[^\p{L}\p{N}_]+/u).filter((w) => w.length > 0).slice(0, 8);
  if (!words.length) return null;
  return words.map((w) => `"${w.replace(/"/g, '""')}"*`).join(" ");
}
function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
function search(db, text, ctx2, { includeTools = false, limit = 20 } = {}) {
  const t0 = performance.now();
  const q = ftsQuery(text);
  const rows = allRows(db, ctx2);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const hits = [];
  const seen = /* @__PURE__ */ new Set();
  if (q) {
    try {
      const titleHits = db.prepare("SELECT conversation_id AS id, bm25(fts_title) AS score FROM fts_title WHERE fts_title MATCH ? ORDER BY score LIMIT 50").all(q);
      for (const h of titleHits) {
        const r = byId.get(h.id);
        if (!r || seen.has(h.id)) continue;
        seen.add(h.id);
        hits.push({ id: r.id, title: r.title, projectLabel: r.projectLabel, lastPc: r.lastPc, lastAt: r.lastAt, snippet: null, field: "title" });
      }
    } catch {
    }
    try {
      const roles = includeTools ? "('prompt','reply','tool')" : "('prompt','reply')";
      const bodyHits = db.prepare(`SELECT conversation_id AS id, role, snippet(fts, 0, char(1), char(2), '\u2026', 10) AS snip, bm25(fts) AS score FROM fts WHERE fts MATCH ? AND role IN ${roles} ORDER BY score LIMIT 400`).all(q);
      for (const h of bodyHits) {
        const r = byId.get(h.id);
        if (!r) continue;
        if (seen.has(h.id)) {
          const existing = hits.find((x) => x.id === h.id);
          if (existing && !existing.snippet && existing.field === "title") continue;
          continue;
        }
        seen.add(h.id);
        hits.push({ id: r.id, title: r.title, projectLabel: r.projectLabel, lastPc: r.lastPc, lastAt: r.lastAt, snippet: h.snip.replace(/\s+/g, " "), field: h.role === "prompt" ? "prompt" : h.role === "tool" ? "tool" : "reply" });
      }
    } catch {
    }
  }
  const titleFirst = hits.filter((h) => h.field === "title");
  const rest = hits.filter((h) => h.field !== "title").sort((a, b) => String(b.lastAt).localeCompare(String(a.lastAt)));
  const out = [...titleFirst, ...rest].slice(0, limit);
  let suggestion = null;
  if (!out.length && q) {
    const word = text.trim().toLowerCase().split(/\s+/).pop() ?? "";
    if (word.length >= 3) {
      const candidates = db.prepare("SELECT term, doc FROM fts_vocab WHERE term >= ? AND term < ? AND length(term) BETWEEN ? AND ?").all(word[0], String.fromCharCode(word.charCodeAt(0) + 1), word.length - 2, word.length + 2);
      let best = null;
      for (const c of candidates) {
        const d = levenshtein(word, c.term);
        if (d === 0 || d > 2) continue;
        if (!best || d < best.d || d === best.d && c.doc > best.doc) best = { term: c.term, doc: c.doc, d };
      }
      if (best) {
        const again = search(db, best.term, ctx2, { includeTools, limit: 200 });
        if (again.hits.length) suggestion = { text: best.term, count: again.hits.length };
      }
    }
  }
  const pcs = new Set(rows.flatMap((r) => r.lastPc ? [r.lastPc] : []));
  return { query: text, hits: out, suggestion, searchedConversations: rows.length, pcCount: pcs.size, tookMs: Math.round(performance.now() - t0) };
}
function chatForRef(db, id, ctx2, limit = 4e3) {
  const r = db.prepare(`${BASE2} AND c.id = ?`).get(id);
  if (!r || (ctx2.pending.get(id)?.deleted ?? r.e_deleted === 1)) return null;
  const rows = db.prepare("SELECT json FROM items WHERE conversation_id = ? ORDER BY seq DESC LIMIT ?").all(id, limit + 1);
  const cut2 = rows.length > limit;
  const items = rows.slice(0, limit).reverse().map((x) => JSON.parse(x.json));
  return { title: toRow(r, ctx2).title, items, cut: cut2 };
}
var stmts = /* @__PURE__ */ new WeakMap();
function storedEdits(db, id) {
  let q = stmts.get(db);
  if (!q) {
    q = { edit: db.prepare("SELECT pinned, title, archived, deleted, tags FROM edits WHERE conversation_id = ?"), tag: db.prepare("SELECT name, color, deleted FROM tag_defs WHERE id = ?") };
    stmts.set(db, q);
  }
  const e = q.edit.get(id);
  const t = q.tag.get(id);
  let tags = null;
  try {
    tags = e?.tags ? JSON.parse(e.tags) : null;
  } catch {
  }
  return {
    pinned: e?.pinned === 1,
    title: e?.title ?? null,
    archived: e?.archived === 1,
    deleted: e?.deleted === 1,
    tags,
    tagName: t?.name ?? null,
    tagColor: t?.color ?? null,
    tagDeleted: t?.deleted === 1
  };
}

// src/main/sync/scheduler.ts
import fs12 from "node:fs";
import os8 from "node:os";
import path11 from "node:path";
import { EventEmitter as EventEmitter3 } from "node:events";
import { spawn as spawn4 } from "node:child_process";
import { net } from "electron";

// src/main/settings.ts
import fs9 from "node:fs";
import path10 from "node:path";
import { EventEmitter as EventEmitter2 } from "node:events";

// src/main/validate.ts
var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function openableSignIn(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol === "https:") return u.href;
  return u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) ? u.href : null;
}
var isUuid = (v) => typeof v === "string" && UUID.test(v);
var isRequestId = (v) => typeof v === "string" && /^[A-Za-z0-9_.:-]{1,128}$/.test(v);
var isModelName = (v) => typeof v === "string" && /^[A-Za-z0-9._:[\]-]{1,80}$/.test(v);
var EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"];
var isEffort = (v) => typeof v === "string" && EFFORT_LEVELS.includes(v);
var PERMISSION_MODES = ["default", "acceptEdits", "plan", "auto"];
var isPermissionMode = (v) => typeof v === "string" && PERMISSION_MODES.includes(v);
var DECISIONS = ["allow", "allow-always", "deny"];
var isDecision = (v) => typeof v === "string" && DECISIONS.includes(v);
function checkEdit(field, value) {
  if (field === "pinned" || field === "archived" || field === "deleted" || field === "tagDeleted") return typeof value === "boolean" ? { field, value } : null;
  if (field === "tags") {
    if (!Array.isArray(value) || value.length > 30 || !value.every(isUuid)) return null;
    return { field, value: [...new Set(value.map((v) => v.toLowerCase()))] };
  }
  if (field === "tagName") {
    if (typeof value !== "string") return null;
    const t = value.replace(/\s+/g, " ").trim();
    return t && t.length <= 40 ? { field, value: t } : null;
  }
  if (field === "tagColor") return typeof value === "string" && TAG_COLORS.includes(value) ? { field, value } : null;
  if (field === "title") {
    if (value === null) return { field, value: null };
    if (typeof value !== "string") return null;
    const t = value.replace(/\s+/g, " ").trim();
    if (t.length > 200) return null;
    return { field, value: t || null };
  }
  return null;
}

// src/main/settings.ts
var DEFAULT_SETTINGS = {
  theme: "system",
  windowMaterial: "mica",
  syncAutomatically: true,
  checkWhileOpenSeconds: 30,
  checkFromTraySeconds: 300,
  uploadDelay: "after-quiet",
  keepResumeUpToDate: true,
  startAtLogin: true,
  showArchived: false,
  defaultModel: null,
  defaultPermissionMode: "default",
  switchOnLimit: true,
  shareInstructions: true,
  shareTools: true,
  folders: {},
  welcomed: false,
  termsAcceptedAt: null
};
var isBool = (v) => typeof v === "boolean";
var isInt = (v, min, max) => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
function isFolders(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const entries = Object.entries(v);
  return entries.length <= 1e3 && entries.every(([k, p]) => k.length > 0 && k.length <= 400 && typeof p === "string" && p.length <= 1e3 && path10.isAbsolute(p));
}
var CHECKS = {
  theme: (v) => v === "system" || v === "light" || v === "dark",
  windowMaterial: (v) => v === "mica" || v === "solid",
  syncAutomatically: isBool,
  checkWhileOpenSeconds: (v) => isInt(v, 10, 3600),
  checkFromTraySeconds: (v) => isInt(v, 30, 86400),
  uploadDelay: (v) => v === "after-quiet" || v === "fast",
  keepResumeUpToDate: isBool,
  startAtLogin: isBool,
  showArchived: isBool,
  defaultModel: (v) => v === null || isModelName(v),
  defaultPermissionMode: isPermissionMode,
  switchOnLimit: isBool,
  shareInstructions: isBool,
  shareTools: isBool,
  folders: isFolders,
  welcomed: isBool,
  // Set by the welcome screen's "I accept" (app:finishWelcome); kept as a date.
  termsAcceptedAt: (v) => v === null || typeof v === "string" && v.length <= 40 && !Number.isNaN(Date.parse(v))
};
function sanitizeSettingsPatch(patch) {
  const out = {};
  const rejected = [];
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return { patch: {}, rejected: ["(not an object)"] };
  for (const [k, v] of Object.entries(patch)) {
    const check = CHECKS[k];
    if (check && Object.prototype.hasOwnProperty.call(CHECKS, k) && check(v)) out[k] = k === "folders" ? { ...v } : v;
    else rejected.push(k);
  }
  return { patch: out, rejected };
}
var SettingsStore = class extends EventEmitter2 {
  value = { ...DEFAULT_SETTINGS };
  file = "";
  load() {
    this.file = path10.join(appDataDir(), "settings.json");
    try {
      const raw = JSON.parse(fs9.readFileSync(this.file, "utf8"));
      this.value = { ...DEFAULT_SETTINGS, ...sanitizeSettingsPatch(raw).patch };
    } catch {
      this.value = { ...DEFAULT_SETTINGS };
    }
    return this.value;
  }
  get() {
    return this.value;
  }
  set(patch) {
    this.value = { ...this.value, ...patch };
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs9.writeFileSync(tmp, JSON.stringify(this.value, null, 2));
    fs9.renameSync(tmp, this.file);
    this.emit("change", this.value, patch);
    return this.value;
  }
};
var settings = new SettingsStore();

// src/main/remote-display.ts
function stripUrlCredentials(text) {
  if (text == null) return null;
  return String(text).replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@'"]+@/gi, "$1");
}
function displayRemote(remote) {
  if (!remote || typeof remote !== "string") return null;
  const r = remote.trim();
  if (/^[a-z]:[\\/]/i.test(r) || /^(\\\\|\/|\.)/.test(r)) return r;
  let host;
  let repoPath;
  const scp = r.match(/^(?:[^@/\s]+@)?([^:/\s]+):(?!\/\/)(.+)$/);
  if (scp) {
    host = scp[1];
    repoPath = scp[2];
  } else {
    try {
      const u = new URL(r);
      host = u.hostname;
      repoPath = decodeURIComponent(u.pathname);
    } catch {
      return stripUrlCredentials(r);
    }
  }
  repoPath = repoPath.replace(/^\/+/, "").replace(/\/+$/, "").replace(/\.git$/, "");
  return host.toLowerCase() === "github.com" ? repoPath : `${host}/${repoPath}`;
}

// src/main/sync/engine-bridge.ts
import { spawn as spawn3 } from "node:child_process";
import fs10 from "node:fs";
function killTree(child) {
  if (!child.pid) return;
  const plain2 = () => {
    try {
      child.kill("SIGKILL");
    } catch {
    }
  };
  if (process.platform !== "win32") {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      plain2();
    }
    return;
  }
  const k = spawn3("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  k.on("error", plain2);
  k.on("close", (code) => {
    if (code !== 0) plain2();
  });
}
function engineScript() {
  return engineScriptPath();
}
var engineVersion = null;
function runEngine(args, { timeoutMs = 10 * 6e4, env = {} } = {}) {
  const script = engineScript();
  const t0 = Date.now();
  return new Promise((resolve) => {
    if (!fs10.existsSync(script)) {
      resolve({ ok: false, code: null, json: null, stderr: `Sync engine not found at ${script}`, stdout: "", ms: 0 });
      return;
    }
    const child = spawn3(process.execPath, [script, ...args], {
      env: { ...process.env, ...env, ELECTRON_RUN_AS_NODE: "1" },
      windowsHide: true,
      // Off Windows, a process group of its own, so killTree can end what it started too.
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"]
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => out += d);
    child.stderr.on("data", (d) => err += d);
    let settled = false;
    let grace = null;
    const timer = setTimeout(() => {
      log("engine", `${args[0]} took longer than ${Math.round(timeoutMs / 1e3)} s; stopping it and the git it started`);
      killTree(child);
      grace = setTimeout(() => {
        if (settled) return;
        settled = true;
        log("engine", `${args[0]} did not stop after being killed; giving up on it`);
        resolve({ ok: false, code: null, json: null, stderr: `${args[0]} timed out after ${Math.round(timeoutMs / 1e3)} s`, stdout: out, ms: Date.now() - t0 });
      }, KILL_GRACE_MS);
    }, timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      if (grace) clearTimeout(grace);
      if (settled) return;
      settled = true;
      let json = null;
      const last2 = out.trim().split("\n").pop();
      if (last2) {
        try {
          json = JSON.parse(last2);
        } catch {
        }
      }
      const ms = Date.now() - t0;
      if (code !== 0) log("engine", `${args[0]} exited ${code} in ${ms} ms: ${err.split("\n")[0].slice(0, 300)}`);
      resolve({ ok: code === 0 && !!json && json.ok !== false, code, json, stderr: err, stdout: out, ms });
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      if (grace) clearTimeout(grace);
      if (settled) return;
      settled = true;
      resolve({ ok: false, code: null, json: null, stderr: String(e.message), stdout: out, ms: Date.now() - t0 });
    });
  });
}
var KILL_GRACE_MS = 1e4;
async function detectEngineVersion(force = false) {
  if (engineVersion !== null && !force) return engineVersion;
  const script = engineScript();
  if (!fs10.existsSync(script)) {
    engineVersion = null;
    return 0;
  }
  const r = await runEngine(["version"], { timeoutMs: 3e4 });
  const text = r.code === 0 ? r.stdout.trim().split(/\r?\n/).pop() ?? "" : "";
  if (r.code === null) return engineVersion ?? 2;
  engineVersion = /^\d+$/.test(text) ? Number(text) : 2;
  return engineVersion;
}
var queue = Promise.resolve();
function runEngineSerial(args, opts) {
  const next = queue.then(() => runEngine(args, opts));
  queue = next.catch(() => void 0);
  return next;
}

// src/main/sync/pull-decision.ts
import fs11 from "node:fs";
var RETRY_SKIPPED_MS = 15e4;
function shouldPull(a) {
  if (a.force) return true;
  if (a.retryAt != null && (a.now ?? Date.now()) >= a.retryAt) return true;
  if (a.remoteHead) return a.remoteHead !== a.lastProcessed;
  return !!a.changed;
}
var HeadStore = class {
  constructor(file4) {
    this.file = file4;
  }
  file;
  get() {
    try {
      const v = JSON.parse(fs11.readFileSync(this.file, "utf8"));
      return typeof v?.head === "string" ? v.head : null;
    } catch {
      return null;
    }
  }
  set(head) {
    try {
      const tmp = `${this.file}.${process.pid}.tmp`;
      fs11.writeFileSync(tmp, JSON.stringify({ head, at: (/* @__PURE__ */ new Date()).toISOString() }));
      fs11.renameSync(tmp, this.file);
    } catch {
    }
  }
};

// src/main/sync/scheduler.ts
function repoSizeBytes(dir) {
  return new Promise((resolve) => {
    let out = "";
    let child;
    try {
      child = spawn4("git", ["count-objects", "-v"], { cwd: dir, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      resolve(null);
      return;
    }
    const timer = setTimeout(() => child.kill(), 6e4);
    child.stdout?.on("data", (d) => out += d);
    child.on("error", () => {
      clearTimeout(timer);
      resolve(null);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const kb = (name) => Number(out.match(new RegExp(`^${name}: (\\d+)`, "m"))?.[1] ?? 0);
      resolve(code === 0 ? (kb("size") + kb("size-pack")) * 1024 : null);
    });
  });
}
var ATTENTION_AFTER_MS = 3 * 6e4;
var SyncScheduler = class extends EventEmitter3 {
  constructor(opts) {
    super();
    this.opts = opts;
    this.heads = new HeadStore(path11.join(appDataDir(), "sync-head.json"));
    try {
      this.recent = JSON.parse(fs12.readFileSync(path11.join(appDataDir(), "activity.json"), "utf8"));
    } catch {
    }
  }
  opts;
  timer = null;
  running = false;
  phase = "idle";
  /** Signed in during a look at GitHub: that look's answer is out of date, so another follows it. */
  lookAgain = false;
  /** "signin" came from an upload GitHub refused: reading still works, so a good look doesn't clear it. */
  uploadRefused = false;
  engine = null;
  recent = [];
  nextAt = null;
  repoSize = null;
  repoSizeAt = 0;
  engineVersion = 0;
  announced = false;
  lastEngineRefresh = 0;
  heads;
  /** When to run pull-all again for conversations it skipped while they were live. */
  retryPullAt = null;
  /** Requests to run pull-all again soon (a conversation the app had open was closed), and how many a finished pull-all covered. */
  retryRequests = 0;
  retryServed = 0;
  async start() {
    this.engineVersion = await detectEngineVersion();
    log("sync", `engine version ${this.engineVersion}`);
    await this.refreshEngineStatus();
    this.schedule(1500);
  }
  schedule(ms) {
    if (this.timer) clearTimeout(this.timer);
    this.nextAt = Date.now() + ms;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.tick();
    }, ms);
    this.timer.unref?.();
    this.emitStatus();
  }
  /** Is a tick waiting to run? */
  get armed() {
    return this.timer !== null;
  }
  /** Window shown or focused: check soon instead of waiting for the tray interval, and re-arm if nothing is waiting. */
  nudge() {
    if (this.running) return;
    if (!this.timer || this.nextAt && this.nextAt - Date.now() > 3e3) this.schedule(500);
  }
  /**
   * A conversation the app had open (and pull-all therefore left alone) was closed:
   * run pull-all again soon, even if GitHub hasn't moved, so it is brought up to date.
   */
  retrySoon() {
    this.retryRequests++;
    if (!this.running && (!this.nextAt || this.nextAt - Date.now() > 3e3)) this.schedule(2e3);
  }
  get retryPending() {
    return this.retryRequests > this.retryServed;
  }
  async syncNow() {
    await this.tick(true);
  }
  setPaused(paused) {
    settings.set({ syncAutomatically: !paused });
    if (!paused) this.schedule(200);
    else this.emitStatus();
  }
  record(a) {
    this.recent.unshift({ ...a, at: (/* @__PURE__ */ new Date()).toISOString() });
    this.recent = this.recent.slice(0, 20);
    try {
      fs12.writeFileSync(path11.join(appDataDir(), "activity.json"), JSON.stringify(this.recent));
    } catch {
    }
  }
  async refreshEngineStatus() {
    const r = await runEngine(["status", "--json"], { timeoutMs: 6e4 });
    if (r.json && r.json.setUp !== void 0) this.engine = r.json;
    if (Date.now() - this.repoSizeAt > 10 * 6e4) {
      this.repoSizeAt = Date.now();
      void repoSizeBytes(repoDir()).then((size) => {
        if (size !== null && size !== this.repoSize) {
          this.repoSize = size;
          this.emitStatus();
        }
      });
    }
  }
  async tick(force = false) {
    if (this.running) return;
    const s = settings.get();
    if (!s.syncAutomatically && !force) {
      this.phase = "paused";
      this.schedule(s.checkFromTraySeconds * 1e3);
      return;
    }
    if (!readSyncConfig()?.remote) {
      this.phase = "not-set-up";
      this.engineVersion = 0;
      this.schedule(3e4);
      return;
    }
    this.running = true;
    try {
      if (this.engineVersion < 3) this.engineVersion = await detectEngineVersion(true);
      if (this.engineVersion < 3) {
        if (Date.now() - this.lastEngineRefresh > 10 * 6e4) {
          this.lastEngineRefresh = Date.now();
          await runEngineSerial(["pull", "list", "--cwd", os8.homedir()], { timeoutMs: 5 * 6e4 });
          this.opts.onDownloaded();
        }
        this.engineVersion = await detectEngineVersion(true);
        if (this.engineVersion < 3) {
          await this.refreshEngineStatus();
          this.phase = "idle";
          return;
        }
        log("sync", "the sync engine updated to version 3");
      }
      if (!this.announced) {
        this.announced = true;
        void runEngineSerial(["announce", "--json", "--app-version", this.opts.appVersion]);
      }
      if (!net.isOnline()) {
        this.phase = "offline";
        return;
      }
      if (this.phase !== "offline" && this.phase !== "signin" && this.phase !== "attention") {
        this.phase = "checking";
        this.emitStatus();
      }
      const check = await runEngine(["check", "--json"], { timeoutMs: 6e4 });
      if (!check.ok) {
        await this.refreshEngineStatus();
        if (check.json?.code === "auth") {
          this.uploadRefused = false;
          this.phase = "signin";
          return;
        }
        const since = this.engine?.failingSince ? Date.parse(this.engine.failingSince) : Date.now();
        this.phase = Date.now() - since > ATTENTION_AFTER_MS ? "attention" : "offline";
        if (this.phase === "attention" && this.recent[0]?.kind !== "failed") this.record({ kind: "failed", text: "Upload failed: github.com didn't answer" });
        return;
      }
      if (this.phase === "signin" && !this.uploadRefused) {
        this.phase = "checking";
        this.emitStatus();
      }
      const remoteHead = check.json?.remoteHead ?? null;
      if (shouldPull({ remoteHead, lastProcessed: this.heads.get(), changed: check.json?.changed, force, retryAt: this.retryPending ? 0 : this.retryPullAt })) {
        if (this.phase !== "signin") {
          this.phase = "downloading";
          this.emitStatus();
        }
        const args = ["pull-all", "--json"];
        if (!s.keepResumeUpToDate) args.push("--no-local");
        const skip = this.opts.skipIds?.() ?? [];
        if (skip.length) args.push("--skip", skip.join(","));
        const requests = this.retryRequests;
        const pull = await runEngineSerial(args);
        const res = pull.json;
        if (res?.ok) {
          this.retryServed = Math.max(this.retryServed, requests);
          if (remoteHead) this.heads.set(remoteHead);
          this.retryPullAt = res.skippedLive?.length ? Date.now() + RETRY_SKIPPED_MS : null;
          const got = [...res.downloaded ?? [], ...res.updated ?? []];
          if (got.length) {
            const froms = [...new Set(got.map((g) => g.from).filter(Boolean))];
            this.record({ kind: "downloaded", text: `Downloaded ${got.length}${froms.length === 1 ? ` from ${froms[0]}` : ""}` });
          }
          this.opts.onDownloaded();
        } else {
          this.retryServed = Math.max(this.retryServed, requests);
          this.retryPullAt = Date.now() + RETRY_SKIPPED_MS;
        }
      }
      await this.refreshEngineStatus();
      if ((this.engine?.unpushedCommits ?? 0) > 0) {
        if (this.phase !== "signin") {
          this.phase = "uploading";
          this.emitStatus();
        }
        const pp = await runEngineSerial(["push-pending", "--json"]);
        if (pp.ok) this.record({ kind: "uploaded", text: "Uploaded changes made while offline" });
        await this.refreshEngineStatus();
        if (pp.json?.code === "auth") {
          this.uploadRefused = true;
          this.phase = "signin";
          return;
        }
      }
      this.uploadRefused = false;
      this.phase = "idle";
    } catch (e) {
      log("sync", `tick failed: ${e.stack || e}`);
      this.phase = "attention";
    } finally {
      this.running = false;
      const visible = this.opts.isWindowVisible();
      const secs = visible ? s.checkWhileOpenSeconds : s.checkFromTraySeconds;
      const next = this.lookAgain ? 0.2 : this.retryPending && this.phase === "idle" ? 2 : this.phase === "offline" ? Math.min(secs, 30) : secs;
      this.lookAgain = false;
      this.schedule(next * 1e3);
    }
  }
  /** Signs in to GitHub from the app, then looks again. */
  async signIn() {
    const r = await runEngine(["signin", "--json"], { timeoutMs: 6 * 6e4 });
    if (!r.ok) return { ok: false, err: r.json?.err ?? "The sign-in to GitHub didn't finish" };
    if (this.running) this.lookAgain = true;
    else {
      this.phase = "idle";
      this.emitStatus();
      void this.syncNow();
    }
    return { ok: true };
  }
  /** Called by the app after it uploads an edit, so the status reflects it at once. */
  noteEdit(text, queued) {
    this.record({ kind: queued ? "saved" : "edit", text });
    void this.refreshEngineStatus().then(() => this.emitStatus());
  }
  status() {
    const s = settings.get();
    const devices2 = this.opts.devices();
    const behind = devices2.filter((d) => d.status === "old-sync");
    const total = devices2.length;
    const current = total - behind.length;
    const e = this.engine;
    const lastSync = [e?.lastFetchAt, e?.lastPushAt, e?.lastCheckAt].filter(Boolean).sort().pop() ?? null;
    const pending2 = e ? this.opts.pendingUploads(e.sessions || {}) + (e.unpushedCommits || 0) : 0;
    const paused = !s.syncAutomatically;
    const noNetwork = !net.isOnline();
    let headline;
    let detail;
    const time2 = (iso) => iso ? new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : null;
    if (this.phase === "not-set-up") {
      headline = "Sync is not set up";
      detail = `Run the installer on this ${PC}`;
    } else if (paused) {
      headline = "Sync paused";
      detail = lastSync ? `Last synced ${time2(lastSync)}` : "Resume in the sync menu";
    } else if (this.phase === "signin") {
      headline = "Sign in to GitHub";
      detail = "Chats aren't syncing";
    } else if (this.phase === "offline") {
      headline = noNetwork ? "Offline" : "Can't reach GitHub";
      detail = lastSync ? `Last synced ${time2(lastSync)}` : `Saved on this ${PC}`;
    } else if (this.phase === "attention") {
      headline = "Can't reach GitHub";
      detail = `Retrying \xB7 saved on this ${PC}`;
    } else if (this.phase === "downloading" || this.phase === "uploading" || this.phase === "checking") {
      headline = total > 1 && behind.length ? `${current} of ${total} PCs up to date` : this.phase === "checking" ? "Up to date" : "Syncing\u2026";
      detail = this.phase === "checking" ? lastSync ? `Last synced ${time2(lastSync)}` : "Checking GitHub" : this.phase === "downloading" ? "Downloading\u2026" : "Uploading\u2026";
    } else if (behind.length) {
      headline = `${current} of ${total} PCs up to date`;
      detail = behind.length === 1 ? `${behind[0].name} needs the new sync` : `${behind.length} PCs need the new sync`;
    } else {
      headline = total > 1 ? `All ${total} PCs up to date` : "Up to date";
      detail = lastSync ? `Last synced ${time2(lastSync)}` : "Up to date";
    }
    return {
      phase: paused ? "paused" : this.phase,
      noNetwork,
      tooBigIds: Object.entries(e?.sessions ?? {}).filter(([, v]) => v?.skip === "too-big-entry").map(([id]) => id),
      machine: e?.machine ?? thisMachine(),
      headline,
      detail,
      lastSyncAt: lastSync,
      nextCheckInMs: this.nextAt ? Math.max(0, this.nextAt - Date.now()) : null,
      pendingUploads: pending2,
      failingSince: e?.failingSince ?? null,
      // git's messages can quote the remote, login included: never shown.
      lastError: stripUrlCredentials(e?.lastError?.message ?? null),
      repoSizeBytes: this.repoSize,
      repoWebUrl: stripUrlCredentials(e?.webUrl ?? null),
      uploadQuietSeconds: typeof e?.uploadQuietSeconds === "number" ? e.uploadQuietSeconds : null,
      cloudSyncedClaudeDir: typeof e?.cloudSyncedClaudeDir === "string" && e.cloudSyncedClaudeDir ? e.cloudSyncedClaudeDir : null,
      devices: devices2,
      recent: this.recent,
      paused
    };
  }
  emitStatus() {
    this.emit("status", this.status());
  }
  /** Settings > Sync > Upload after a reply. The hooks read it from the engine's config. */
  async setUploadQuiet(seconds) {
    if (![60, 120, 300].includes(seconds)) return { ok: false, err: "Choose 1, 2 or 5 minutes" };
    const r = await runEngineSerial(["config", "--json", "--set", `uploadQuietSeconds=${seconds}`], { timeoutMs: 3e4 });
    if (!r.json?.ok) return { ok: false, err: r.json?.err ?? "Couldn't change the setting" };
    await this.refreshEngineStatus();
    this.emitStatus();
    return { ok: true };
  }
  stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
};

// src/main/windows.ts
import fs13 from "node:fs";
import path12 from "node:path";
import { BrowserWindow, nativeTheme, screen, shell } from "electron";
var isMac = process.platform === "darwin";
var TRAFFIC_LIGHTS = { x: 18, y: 19 };
var LIGHT = { window: "#f3f3f6", content: "#ffffff", symbols: "#1d1d1f" };
var DARK = { window: "#18181a", content: "#1e1e1e", symbols: "#f5f5f7" };
var themeColors = () => nativeTheme.shouldUseDarkColors ? DARK : LIGHT;
function boundsFile() {
  return path12.join(appDataDir(), "window.json");
}
function savedBounds() {
  try {
    const v = JSON.parse(fs13.readFileSync(boundsFile(), "utf8"));
    const area = screen.getDisplayMatching(v.bounds).workArea;
    if (v.bounds.x < area.x - 50 || v.bounds.y < area.y - 50 || v.bounds.x > area.x + area.width - 100) return { maximized: v.maximized };
    return v;
  } catch {
    return {};
  }
}
function loadPage(win, files2, hash) {
  if (files2.page.startsWith("http")) void win.loadURL(`${files2.page}#${hash}`);
  else void win.loadFile(files2.page, { hash });
}
function lockDown(win) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (url !== win.webContents.getURL()) {
      e.preventDefault();
      if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    }
  });
}
function createMainWindow(files2, { show }) {
  const saved = savedBounds();
  const c = themeColors();
  const useMica = settings.get().windowMaterial === "mica";
  const win = new BrowserWindow({
    width: saved.bounds?.width ?? 1440,
    height: saved.bounds?.height ?? 900,
    x: saved.bounds?.x,
    y: saved.bounds?.y,
    minWidth: 640,
    minHeight: 480,
    show: false,
    title: "Conversations",
    icon: files2.icon,
    backgroundColor: useMica ? "#00000000" : c.window,
    ...isMac ? { vibrancy: useMica ? "sidebar" : void 0, visualEffectState: "followWindow", trafficLightPosition: TRAFFIC_LIGHTS } : { backgroundMaterial: useMica ? "mica" : "none" },
    titleBarStyle: "hidden",
    titleBarOverlay: { color: c.content, symbolColor: c.symbols, height: 52 },
    autoHideMenuBar: true,
    webPreferences: {
      preload: files2.preload,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: true,
      additionalArguments: ["--window-kind=main"]
    }
  });
  lockDown(win);
  loadPage(win, files2, "/");
  if (saved.maximized) win.maximize();
  win.once("ready-to-show", () => {
    if (show) win.show();
  });
  const persist = () => {
    try {
      fs13.writeFileSync(boundsFile(), JSON.stringify({ bounds: win.getNormalBounds(), maximized: win.isMaximized() }));
    } catch {
    }
  };
  win.on("resized", persist);
  win.on("moved", persist);
  win.on("maximize", persist);
  win.on("unmaximize", persist);
  return win;
}
function setTitleBarColors(win, colors) {
  if (isMac) return;
  const c = themeColors();
  try {
    win.setTitleBarOverlay({ color: colors?.background ?? c.content, symbolColor: colors?.symbols ?? c.symbols, height: 52 });
  } catch {
  }
}
function createSettingsWindow(files2, parent, section) {
  const c = themeColors();
  const win = new BrowserWindow({
    width: 860,
    height: 640,
    minWidth: 720,
    minHeight: 520,
    show: false,
    title: "Settings",
    icon: files2.icon,
    backgroundColor: c.window,
    ...isMac ? { trafficLightPosition: TRAFFIC_LIGHTS } : {},
    titleBarStyle: "hidden",
    titleBarOverlay: { color: c.content, symbolColor: c.symbols, height: 52 },
    autoHideMenuBar: true,
    webPreferences: { preload: files2.preload, sandbox: true, contextIsolation: true, nodeIntegration: false, additionalArguments: ["--window-kind=settings"] }
  });
  lockDown(win);
  loadPage(win, files2, `/settings/${section ?? "general"}`);
  win.once("ready-to-show", () => {
    if (parent && !parent.isDestroyed()) {
      const p = parent.getBounds();
      win.setPosition(Math.round(p.x + (p.width - 860) / 2), Math.round(p.y + (p.height - 640) / 2));
    }
    win.show();
  });
  return win;
}
function createWelcomeWindow(files2) {
  const c = themeColors();
  const win = new BrowserWindow({
    width: 560,
    height: 715,
    useContentSize: true,
    show: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    center: true,
    title: "Welcome to Conversations",
    icon: files2.icon,
    backgroundColor: c.content,
    // On a Mac its close button is the window's own, at the top left (the page draws one on Windows).
    ...isMac ? { trafficLightPosition: { x: 16, y: 16 } } : {},
    titleBarStyle: "hidden",
    autoHideMenuBar: true,
    webPreferences: { preload: files2.preload, sandbox: true, contextIsolation: true, nodeIntegration: false, additionalArguments: ["--window-kind=welcome"] }
  });
  lockDown(win);
  loadPage(win, files2, "/welcome");
  win.once("ready-to-show", () => win.show());
  return win;
}
function createFlyout(files2) {
  const win = new BrowserWindow({
    width: 380,
    height: 420,
    show: false,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    roundedCorners: true,
    backgroundColor: "#00000000",
    ...isMac ? { transparent: true, vibrancy: "popover", visualEffectState: "active" } : { backgroundMaterial: "acrylic" },
    webPreferences: { preload: files2.preload, sandbox: true, contextIsolation: true, nodeIntegration: false, additionalArguments: ["--window-kind=flyout"] }
  });
  lockDown(win);
  loadPage(win, files2, "/flyout");
  win.on("blur", () => win.hide());
  return win;
}
function placeFlyout(win, trayBounds, height) {
  const display = screen.getDisplayNearestPoint({ x: trayBounds.x, y: trayBounds.y });
  win.setBounds(flyoutBounds(display.workArea, display.bounds, trayBounds, height));
}
function flyoutBounds(area, screenBounds, trayBounds, height) {
  const width = 380;
  const h = Math.min(height, area.height - 24);
  const x = Math.min(area.x + area.width - width - 12, Math.max(area.x + 12, trayBounds.x + trayBounds.width / 2 - width / 2));
  const atTop = trayBounds.y + trayBounds.height / 2 < screenBounds.y + screenBounds.height / 2;
  const y = atTop ? area.y + 6 : area.y + area.height - h - 12;
  return { x: Math.round(x), y: Math.round(y), width, height: Math.round(h) };
}

// src/main/cli.ts
import fs17 from "node:fs";
import { execFile as execFile2, spawn as spawn7 } from "node:child_process";
import path17 from "node:path";
import { app as app2, dialog as dialog2 } from "electron";

// src/main/launch.ts
var PS_SINGLE_QUOTES = /['‘’‚‛]/g;
var psQuote = (s) => `'${s.replace(PS_SINGLE_QUOTES, (q) => q + q)}'`;
var encodePowerShell = (script) => Buffer.from(script, "utf16le").toString("base64");
var shQuote = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
function macTerminalCommand(folder, exe, args) {
  return macTerminalLine(`cd ${shQuote(folder)} && exec ${[exe, ...args].map(shQuote).join(" ")}`);
}
function macTerminalLine(line) {
  const script = ["on run argv", 'tell application "Terminal"', "activate", "do script (item 1 of argv)", "end tell", "end run"];
  return { file: "/usr/bin/osascript", args: [...script.flatMap((l) => ["-e", l]), line] };
}
function macFocusCommand(tty) {
  if (!/^ttys\d+$/.test(tty)) return null;
  const script = [
    "on run argv",
    'tell application "Terminal"',
    "repeat with w in windows",
    "repeat with t in tabs of w",
    "if tty of t is (item 1 of argv) then",
    "set selected of t to true",
    "set index of w to 1",
    "activate",
    "return",
    "end if",
    "end repeat",
    "end repeat",
    "end tell",
    "end run"
  ];
  return { file: "/usr/bin/osascript", args: [...script.flatMap((l) => ["-e", l]), `/dev/${tty}`] };
}
function terminalCommand(folder, exe, args, useWt) {
  if (useWt && ![folder, exe, ...args].some((a) => a.includes(";"))) return { file: "wt.exe", args: ["-d", folder, exe, ...args] };
  const script = `Start-Process -FilePath ${psQuote(exe)} -WorkingDirectory ${psQuote(folder)}${args.length ? ` -ArgumentList ${args.map(psQuote).join(",")}` : ""}`;
  return { file: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodePowerShell(script)] };
}
function focusScript(pid) {
  if (!Number.isInteger(pid) || pid <= 0) throw new Error("not a process id");
  return [
    "$ErrorActionPreference = 'SilentlyContinue'",
    `Add-Type -Namespace ConvFocus -Name W -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int c); [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);'`,
    `$id = ${pid}`,
    "for ($i = 0; $i -lt 8 -and $id; $i++) {",
    "  $p = Get-Process -Id $id",
    "  if ($p -and $p.MainWindowHandle -ne 0) {",
    "    $h = $p.MainWindowHandle",
    "    if ([ConvFocus.W]::IsIconic($h)) { [void][ConvFocus.W]::ShowWindowAsync($h, 9) }",
    "    [void][ConvFocus.W]::SetForegroundWindow($h)",
    "    break",
    "  }",
    '  $id = (Get-CimInstance Win32_Process -Filter "ProcessId=$id").ParentProcessId',
    "}"
  ].join("\n");
}

// src/main/mac.ts
import fs14 from "node:fs";
import os9 from "node:os";
import path13 from "node:path";
import { execFile } from "node:child_process";
import { app, dialog, Menu } from "electron";
var isMac2 = process.platform === "darwin";
function trayIconFile(badge, platform = process.platform) {
  if (platform === "darwin") return badge ? "trayBadgeTemplate.png" : "trayTemplate.png";
  return badge ? "tray-badge.ico" : "tray.ico";
}
var AGENT = "com.samcan.conversations.login";
var launchAgentFile = (home = os9.homedir()) => path13.join(home, "Library", "LaunchAgents", `${AGENT}.plist`);
function appBundle(exe = process.execPath) {
  const m = exe.match(/^(.*?\.app)\/Contents\/MacOS\/[^/]+$/);
  return m ? m[1] : null;
}
var xml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function launchAgentPlist(bundle) {
  const args = ["/usr/bin/open", "-g", "-a", bundle, "--args", "--hidden"];
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    `  <key>Label</key><string>${AGENT}</string>`,
    // (So macOS's Login Items list shows it as Conversations, not "open".)
    "  <key>AssociatedBundleIdentifiers</key><string>com.samcan.conversations</string>",
    "  <key>ProgramArguments</key>",
    "  <array>",
    ...args.map((a) => `    <string>${xml(a)}</string>`),
    "  </array>",
    "  <key>RunAtLoad</key><true/>",
    "</dict>",
    "</plist>",
    ""
  ].join("\n");
}
function setStartAtLogin(on) {
  if (!isMac2) {
    app.setLoginItemSettings({ openAtLogin: on, args: ["--hidden"] });
    return;
  }
  const file4 = launchAgentFile();
  const bundle = appBundle();
  try {
    if (on && bundle) {
      fs14.mkdirSync(path13.dirname(file4), { recursive: true });
      fs14.writeFileSync(file4, launchAgentPlist(bundle));
    } else fs14.rmSync(file4, { force: true });
  } catch (e) {
    log("app", `could not ${on ? "set" : "clear"} start at login: ${e.message}`);
  }
}
function findGh(envPath = process.env.PATH ?? "", dataDir = defaultDataDir()) {
  const dirs = [...envPath.split(":").filter((d) => d.startsWith("/")), "/opt/homebrew/bin", "/usr/local/bin", path13.posix.join(dataDir, "gh")];
  for (const d of dirs) {
    const p = path13.posix.join(d, "gh");
    try {
      if (fs14.statSync(p).isFile()) return p;
    } catch {
    }
  }
  return null;
}
function macGitHubSignIn() {
  const gh = findGh();
  if (!gh) return { ok: false, err: "Signing in to GitHub on a Mac uses GitHub's own tool: install it (brew install gh, or cli.github.com), then try again." };
  const q = shQuote(gh);
  openTerminal(macTerminalLine(`${q} auth login --hostname github.com --git-protocol https --web && ${q} auth setup-git --hostname github.com`), "sign in to GitHub");
  return { ok: false, err: "Finish signing in to GitHub in the Terminal window that opened, then choose Sync now." };
}
function openTerminal(c, what) {
  execFile(c.file, c.args, { timeout: 18e4 }, (err, _out, stderr) => {
    if (!err) return;
    log("app", `could not open Terminal to ${what}: ${String(stderr || err.message).trim().split("\n").pop()}`);
    const refused = /-1743|not allowed|not authori[sz]ed/i.test(String(stderr) + err.message);
    void dialog.showMessageBox({
      type: "warning",
      message: refused ? "Conversations isn't allowed to open Terminal" : "Terminal didn't open",
      detail: refused ? "Allow it in System Settings, Privacy & Security, Automation: turn on Terminal under Conversations. Then try again." : `Conversations couldn't open Terminal to ${what}. Try again in a moment.`
    });
  });
}
function macAppMenu(actions) {
  const name = app.name;
  const template = [
    {
      label: name,
      submenu: [
        { role: "about" },
        { type: "separator" },
        { label: "Settings\u2026", accelerator: "Cmd+,", click: actions.settings },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        // The app's own Quit: it tidies up (chats, sync, the open-windows record) before going.
        { label: actions.quitLabel, accelerator: "Cmd+Q", click: actions.quit }
      ]
    },
    { role: "editMenu" },
    // Reload and the developer tools only while developing: a reload loses the window's state.
    { label: "View", submenu: [...app.isPackaged ? [] : [{ role: "reload" }, { role: "toggleDevTools" }, { type: "separator" }], { role: "togglefullscreen" }] },
    // (The Window menu's own role has no Close: Cmd+W needs it here.)
    { role: "window", submenu: [{ role: "minimize" }, { role: "zoom" }, { role: "close" }, { type: "separator" }, { role: "front" }] },
    { role: "help", submenu: [{ label: "Report a Problem\u2026", click: actions.reportProblem }] }
  ];
  return Menu.buildFromTemplate(template);
}

// src/main/pointer.ts
import { spawn as spawn5 } from "node:child_process";
import path14 from "node:path";
var NUDGE = [
  "Add-Type -AssemblyName System.Windows.Forms",
  "$p = [System.Windows.Forms.Cursor]::Position",
  "[System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(($p.X + 1), $p.Y)",
  "if ([System.Windows.Forms.Cursor]::Position.X -eq $p.X) { [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(($p.X - 1), $p.Y) }",
  "[System.Windows.Forms.Cursor]::Position = $p"
].join("\n");
var powershell = () => path14.win32.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
function showPointer(timeoutMs = 800, platform = process.platform, run3 = spawn5) {
  if (platform !== "win32") return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish2 = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish2, timeoutMs);
    try {
      const child = run3(powershell(), ["-NoProfile", "-NonInteractive", "-EncodedCommand", encodePowerShell(NUDGE)], { windowsHide: true, stdio: "ignore" });
      child.on("error", finish2);
      child.on("exit", finish2);
    } catch {
      finish2();
    }
  });
}

// src/main/handover.ts
var OPEN_ON_THIS_PC = `It's open in Claude Code on this ${PC}: switch to that window.`;
var WRITTEN_JUST_NOW = `It was written to on this ${PC} in the last two minutes. If Claude Code has it open, switch to that window; otherwise try again in a moment.`;
var NOT_HERE = `That conversation isn't on this ${PC} yet, and it couldn't be downloaded.`;
var NO_FOLDER = "This chat couldn't be moved to that folder. It may not have finished uploading from the other PC: try again in a few minutes.";
var NEEDS_FOLDER = `This chat needs a folder to work in on this ${PC}.`;
var CONTINUING = process.platform === "darwin" ? "Continuing in Terminal" : "Continuing in Windows Terminal";
var EXIT_WAIT_MS = 5e3;
var OWN_WRITE_SLACK_MS = 15e3;
async function handOver(id, where, deps) {
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = deps.now ?? Date.now;
  const refuse = (procs) => {
    deps.focus(procs[0].pid);
    return { ok: false, message: OPEN_ON_THIS_PC };
  };
  const open2 = await deps.terminals(id);
  if (open2?.length) return refuse(open2);
  await deps.stopAppSession(id);
  for (const t0 = now(); ; ) {
    const procs = await deps.processes(id);
    if (!procs?.length) break;
    if (now() - t0 >= EXIT_WAIT_MS) return refuse(procs);
    await sleep(150);
  }
  const preferred = where.recordedCwd ?? where.projectFolder;
  const pulled = preferred ? await deps.pull(id, preferred) : null;
  if (pulled?.live) {
    const procs = await deps.processes(id);
    if (procs?.length) return refuse(procs);
    const local = deps.localTranscript(id);
    const mtime = local ? deps.mtimeOf(local) : null;
    const ours = deps.appLastWriteAt(id);
    if (!(ours > 0 && mtime !== null && mtime <= ours + OWN_WRITE_SLACK_MS)) return { ok: false, message: WRITTEN_JUST_NOW };
  }
  const transcript = (pulled?.ok ? pulled.dest : null) ?? deps.localTranscript(id);
  if (!transcript) return { ok: false, message: pulled && !pulled.ok && !pulled.live && pulled.err ? `Couldn't bring it to this ${PC}: ${pulled.err}` : NOT_HERE };
  let folder = deps.folderFor(transcript, [where.recordedCwd, where.projectFolder]);
  if (!folder && deps.chooseFolder && deps.pullInto) {
    const chosen = await deps.chooseFolder();
    if (!chosen) return { ok: false, message: NEEDS_FOLDER };
    const moved = await deps.pullInto(id, chosen);
    if (moved?.ok && moved.dest) folder = deps.folderFor(moved.dest, [chosen]);
  }
  if (!folder) return { ok: false, message: NO_FOLDER };
  deps.launch(folder, id);
  return { ok: true, message: CONTINUING, folder };
}

// src/main/resume-folder.ts
import fs15 from "node:fs";
import path15 from "node:path";
function safeFolderName(label) {
  const name = label.replace(/[^\p{L}\p{N} ._-]/gu, "").trim().replace(/[. ]+$/, "");
  if (!name || /^\.+$/.test(name) || /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(name)) return "Conversations project";
  return name;
}
function encodeCwd(cwd) {
  return path15.resolve(cwd).replace(/[^A-Za-z0-9]/g, "-");
}
function cwdMatchesFolder(cwd, folderName) {
  const enc2 = encodeCwd(cwd).toLowerCase();
  const name = folderName.toLowerCase();
  return enc2 === name || enc2.length > 200 && name.startsWith(enc2.slice(0, 200));
}
var isDir = (p) => {
  try {
    return fs15.statSync(p).isDirectory();
  } catch {
    return false;
  }
};
function recordedCwds(transcript, bytes = 256 * 1024) {
  let text = "";
  try {
    const fd = fs15.openSync(transcript, "r");
    try {
      const size = fs15.fstatSync(fd).size;
      const head = Buffer.alloc(Math.min(bytes, size));
      text = head.toString("utf8", 0, fs15.readSync(fd, head, 0, head.length, 0));
      if (size > bytes) {
        const tail = Buffer.alloc(Math.min(bytes, size - head.length));
        text += "\n" + tail.toString("utf8", 0, fs15.readSync(fd, tail, 0, tail.length, size - tail.length));
      }
    } finally {
      fs15.closeSync(fd);
    }
  } catch {
    return [];
  }
  const out = [];
  for (const m of text.matchAll(/"cwd":"((?:[^"\\]|\\.)*)"/g)) {
    try {
      const c = JSON.parse(`"${m[1]}"`);
      if (typeof c === "string" && c && !out.includes(c)) out.push(c);
    } catch {
    }
  }
  return out;
}
function folderForTranscript(transcript, candidates, exists2 = isDir) {
  const name = path15.basename(path15.dirname(transcript));
  const fits = (c) => !!c && cwdMatchesFolder(c, name) && exists2(c);
  for (const c of candidates) if (fits(c)) return c;
  const all = [...candidates, ...recordedCwds(transcript)];
  for (const c of all) if (fits(c)) return c;
  for (const c of all) for (const up of ancestors(c)) if (fits(up)) return up;
  return null;
}
function ancestors(p) {
  if (!p || !path15.isAbsolute(p)) return [];
  const out = [];
  for (let dir = path15.dirname(path15.resolve(p)); dir !== path15.dirname(dir); dir = path15.dirname(dir)) out.push(dir);
  return out;
}

// src/main/chat/terminals.ts
import fs16 from "node:fs";
import os10 from "node:os";
import path16 from "node:path";
import { spawn as spawn6 } from "node:child_process";
function thisPidDomain() {
  return `${process.platform}:${os10.hostname().toLowerCase()}`;
}
function registryDir() {
  return path16.join(claudeDir(), "sessions");
}
var str = (v) => typeof v === "string" ? v : null;
function readRegistry2(dir = registryDir()) {
  let names;
  try {
    names = fs16.readdirSync(dir);
  } catch {
    return null;
  }
  const out = [];
  for (const n of names) {
    if (!/^\d+\.json$/.test(n)) continue;
    try {
      const v = JSON.parse(fs16.readFileSync(path16.join(dir, n), "utf8"));
      if (typeof v?.pid !== "number" || typeof v?.sessionId !== "string") continue;
      out.push({ pid: v.pid, sessionId: v.sessionId, cwd: str(v.cwd), kind: str(v.kind), entrypoint: str(v.entrypoint), pidDomain: str(v.pidDomain), status: str(v.status) });
    } catch {
    }
  }
  return out;
}
function isTerminalEntry(e, domain = thisPidDomain()) {
  if (!e.pidDomain || e.pidDomain.toLowerCase() !== domain.toLowerCase()) return false;
  if (e.entrypoint?.startsWith("sdk")) return false;
  return e.kind ? e.kind === "interactive" : e.entrypoint === "cli";
}
var probeProcess = async (pid) => {
  try {
    process.kill(pid, 0);
  } catch (e) {
    if (e.code !== "EPERM") return null;
  }
  if (process.platform !== "win32") return probePosix(pid);
  return new Promise((resolve) => {
    let out = "";
    let settled = false;
    const done = (v) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(v);
    };
    const child = spawn6("tasklist.exe", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
      }
      done("?");
    }, 5e3);
    child.stdout.on("data", (d) => out += d);
    child.on("error", () => done("?"));
    child.on("close", () => {
      const m = out.match(/^"([^"]+)","(\d+)"/m);
      done(m && Number(m[2]) === pid ? m[1] : null);
    });
  });
};
function processNameFromPs(args) {
  const line = args.trim();
  if (!line) return null;
  const first = line.split(/\s+/)[0];
  if (/(^|\/)claude$/.test(first) || /\/claude-code\/|\/bin\/claude(\s|$)|\/claude\/versions\/[^/\s]+(\s|$)/.test(line)) return "claude";
  return first.split("/").pop() || "?";
}
function probePosix(pid) {
  return new Promise((resolve) => {
    let out = "";
    let settled = false;
    const done = (v) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(v);
    };
    const child = spawn6("ps", ["-o", "args=", "-p", String(pid)], { stdio: ["ignore", "pipe", "ignore"] });
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
      }
      done("?");
    }, 5e3);
    child.stdout.on("data", (d) => out += d);
    child.on("error", () => done("?"));
    child.on("close", () => done(processNameFromPs(out)));
  });
}
var isClaude = (image) => image === "?" || !!image && /^claude(\.exe)?$/i.test(image);
async function openTerminalSessions(opts = {}) {
  const entries = readRegistry2(opts.dir);
  if (!entries) return null;
  const domain = opts.domain ?? thisPidDomain();
  const probe = opts.probe ?? probeProcess;
  const open2 = /* @__PURE__ */ new Set();
  for (const e of entries) {
    if (opts.only && e.sessionId !== opts.only) continue;
    if (open2.has(e.sessionId) || !isTerminalEntry(e, domain)) continue;
    if (isClaude(await probe(e.pid))) open2.add(e.sessionId);
  }
  return open2;
}
async function isOpenInTerminal(id, opts = {}) {
  const open2 = await openTerminalSessions({ ...opts, only: id });
  return open2 === null ? null : open2.has(id);
}
async function sessionProcesses(id, opts = {}) {
  const entries = readRegistry2(opts.dir);
  if (!entries) return null;
  const domain = opts.domain ?? thisPidDomain();
  const probe = opts.probe ?? probeProcess;
  const out = [];
  for (const e of entries) {
    if (e.sessionId.toLowerCase() !== id.toLowerCase()) continue;
    const here = !e.pidDomain || e.pidDomain.toLowerCase() === domain.toLowerCase();
    if (!(opts.anyKind ? here : isTerminalEntry(e, domain))) continue;
    if (isClaude(await probe(e.pid))) out.push(e);
  }
  return out;
}

// src/main/cli.ts
async function chooseFolder(win, projectLabel, fromOtherPc = true) {
  const ask = {
    type: "question",
    title: "Conversations",
    message: `Where should Claude work on this ${PC}?`,
    detail: fromOtherPc ? `This chat ran in ${projectLabel} on another PC, and this ${PC} doesn't know that folder. Pick your copy of the project, or start with a new empty folder. The whole conversation comes along, but files that are only on the other PC don't.` : `This ${PC} doesn't know where ${projectLabel} is yet. Pick your copy of the project, or start with a new empty folder.`,
    buttons: ["Pick my copy", "New empty folder", "Cancel"],
    defaultId: 0,
    cancelId: 2,
    noLink: true
  };
  await showPointer();
  const { response } = win ? await dialog2.showMessageBox(win, ask) : await dialog2.showMessageBox(ask);
  if (response === 2) return null;
  if (response === 1) {
    const base = path17.join(app2.getPath("documents"), safeFolderName(projectLabel));
    let dir = base;
    try {
      for (let i = 2; fs17.existsSync(dir) && (!fs17.statSync(dir).isDirectory() || fs17.readdirSync(dir).length); i++) dir = `${base} ${i}`;
      fs17.mkdirSync(dir, { recursive: true });
      return dir;
    } catch (e) {
      log("cli", `could not make ${dir}: ${e.message}`);
      return null;
    }
  }
  const opts = { title: `Your copy of ${projectLabel}`, properties: ["openDirectory"], buttonLabel: "Use this folder" };
  await showPointer();
  const r = win ? await dialog2.showOpenDialog(win, opts) : await dialog2.showOpenDialog(opts);
  return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
}
function isGenericFolder(p) {
  const same = (a, b) => path17.resolve(a).toLowerCase() === path17.resolve(b).toLowerCase();
  return ["downloads", "desktop", "home"].some((n) => same(p, app2.getPath(n)));
}
var isMac3 = process.platform === "darwin";
var TERMINAL = isMac3 ? "Terminal" : "Windows Terminal";
function launchInTerminal(folder, exe, args) {
  if (isMac3) return openTerminal(macTerminalCommand(folder, exe, args), "carry on in Claude Code");
  const c = terminalCommand(folder, exe, args, hasWindowsTerminal());
  const child = spawn7(c.file, c.args, { cwd: folder, detached: true, stdio: "ignore", windowsHide: c.file !== "wt.exe" });
  child.on("error", (e) => log("cli", `could not start ${c.file}: ${e.message}`));
  child.unref();
}
function focusProcessWindow(pid) {
  if (isMac3) return focusOnMac(pid);
  if (process.platform !== "win32") return;
  let script;
  try {
    script = focusScript(pid);
  } catch {
    return;
  }
  const child = spawn7("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodePowerShell(script)], { windowsHide: true, stdio: "ignore" });
  const timer = setTimeout(() => child.kill(), 15e3);
  child.on("error", () => clearTimeout(timer));
  child.on("close", () => clearTimeout(timer));
}
function focusOnMac(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  execFile2("ps", ["-o", "tty=", "-p", String(pid)], { timeout: 5e3 }, (err, out) => {
    const c = err ? null : macFocusCommand(String(out).trim());
    if (!c) return;
    const child = spawn7(c.file, c.args, { stdio: "ignore" });
    const timer = setTimeout(() => child.kill(), 15e3);
    child.on("error", () => clearTimeout(timer));
    child.on("close", () => clearTimeout(timer));
  });
}
var isDir2 = (p) => {
  try {
    return !!p && fs17.statSync(p).isDirectory();
  } catch {
    return false;
  }
};
async function pullConversation(id, cwd, into = false) {
  if (await detectEngineVersion() < 3) return null;
  const r = await runEngineSerial(["pull", id, "--cwd", cwd, "--json", ...into ? ["--into-cwd"] : []], { timeoutMs: 5 * 6e4 });
  if (r.json?.code === "live") return { ok: false, live: true };
  if (r.json?.ok && r.json.dest) return { ok: true, dest: r.json.dest };
  const err = r.json?.err ?? r.stderr.split(/\r?\n/).find((l) => l.trim()) ?? null;
  log("cli", `pull of ${id.slice(0, 8)} failed: ${err ?? `exit ${r.code}`}`);
  return { ok: false, err };
}
async function openInCli(args) {
  const claude = await refreshClaude();
  if (!claude.found || !claude.path) return { ok: false, message: `Claude Code isn't installed on this ${PC}` };
  const exe = process.env.CONVERSATIONS_CLAUDE_LAUNCHER || claude.path;
  let projectFolder = isDir2(args.folder) ? args.folder : null;
  const recordedCwd = isDir2(args.recordedCwd) ? args.recordedCwd : null;
  let picked = null;
  if (!projectFolder && !recordedCwd) {
    const local = args.localTranscript(args.id);
    projectFolder = local ? folderForTranscript(local, []) : null;
  }
  if (!projectFolder && !recordedCwd) {
    picked = projectFolder = await chooseFolder(args.win, args.projectLabel);
    if (!projectFolder) return { ok: false, message: "Open in CLI needs the project's folder" };
    if (!isGenericFolder(projectFolder)) settings.set({ folders: { ...settings.get().folders, [args.projectId]: projectFolder } });
  }
  try {
    const r = await handOver(
      args.id,
      { projectFolder, recordedCwd },
      {
        terminals: (id) => sessionProcesses(id),
        processes: (id) => sessionProcesses(id, { anyKind: true }),
        stopAppSession: args.stopAppSession,
        pull: pullConversation,
        chooseFolder: async () => picked ?? chooseFolder(args.win, args.projectLabel),
        pullInto: (id, cwd) => pullConversation(id, cwd, true),
        localTranscript: args.localTranscript,
        appLastWriteAt: args.appLastWriteAt,
        mtimeOf: (f) => {
          try {
            return fs17.statSync(f).mtimeMs;
          } catch {
            return null;
          }
        },
        folderFor: (t, c) => folderForTranscript(t, c),
        launch: (folder, id) => launchInTerminal(folder, exe, ["--resume", id]),
        focus: focusProcessWindow
      }
    );
    if (!r.ok) log("cli", `Open in CLI for ${args.id.slice(0, 8)} refused: ${r.message}`);
    return { ok: r.ok, message: r.message };
  } catch (e) {
    return { ok: false, message: `Couldn't start ${TERMINAL}: ${e.message}` };
  }
}
async function newChatInCli(folder) {
  const claude = await refreshClaude();
  if (!claude.found || !claude.path) return { ok: false, message: `Claude Code isn't installed on this ${PC}` };
  launchInTerminal(folder, process.env.CONVERSATIONS_CLAUDE_LAUNCHER || claude.path, []);
  return { ok: true, message: `Claude Code started in ${TERMINAL}` };
}

// src/main/chat/manager.ts
import path29 from "node:path";
import { EventEmitter as EventEmitter8 } from "node:events";
import fs29 from "node:fs";

// src/main/chat/mcp.ts
import os11 from "node:os";

// src/main/chat/sdk.ts
import crypto from "node:crypto";
import fs18 from "node:fs";
import path18 from "node:path";
import { pathToFileURL } from "node:url";
var PKG = path18.join("node_modules", "@anthropic-ai", "claude-agent-sdk");
var mod = null;
var loadedFrom = null;
var hasSdk = (dir) => fs18.existsSync(path18.join(dir, "package.json")) && fs18.existsSync(path18.join(dir, "sdk.mjs"));
function sdkCandidates(installDir, resourcesDir = null) {
  const out = [];
  if (process.env.CONVERSATIONS_SDK_DIR) out.push(process.env.CONVERSATIONS_SDK_DIR);
  if (installDir && !resourcesDir) out.push(path18.join(installDir, PKG));
  const appDir = appRepoDir();
  const root = `${appDir}-runtime`;
  try {
    const lock = fs18.readFileSync(path18.join(appDir, "_app", "runtime", "package-lock.json"));
    const hash = crypto.createHash("sha256").update(lock).digest("hex").slice(0, 12);
    if (fs18.existsSync(path18.join(root, hash, ".ready"))) out.push(path18.join(root, hash, PKG));
  } catch {
  }
  try {
    const dirs = fs18.readdirSync(root).map((n) => path18.join(root, n)).filter((d) => fs18.existsSync(path18.join(d, ".ready"))).sort((a, b) => fs18.statSync(b).mtimeMs - fs18.statSync(a).mtimeMs);
    for (const d of dirs) out.push(path18.join(d, PKG));
  } catch {
  }
  if (resourcesDir) out.push(path18.join(resourcesDir, "sdk", PKG));
  if (installDir) out.push(path18.join(installDir, PKG));
  return [...new Set(out)];
}
async function loadSdk(installDir, resourcesDir = null) {
  if (mod) return { ok: true, from: loadedFrom };
  let lastErr = `Claude's Agent SDK isn't installed on this ${PC}`;
  for (const dir of sdkCandidates(installDir, resourcesDir)) {
    if (!hasSdk(dir)) continue;
    try {
      mod = await import(pathToFileURL(path18.join(dir, "sdk.mjs")).href);
      loadedFrom = dir;
      return { ok: true, from: dir };
    } catch (e) {
      lastErr = `${dir}: ${e.message}`;
    }
  }
  return { ok: false, from: null, err: lastErr };
}
var sdkLoadedFrom = () => loadedFrom;
var query = ((...args) => {
  if (!mod) throw new Error(`Claude's Agent SDK isn't installed on this ${PC} yet. The app installs it from npm by itself while this ${PC} is online: try again in a few minutes, or run ${process.platform === "darwin" ? "the set-up command" : "Set up Conversations"} again`);
  return mod.query(...args);
});

// src/main/chat/mcp.ts
var STATUSES = /* @__PURE__ */ new Set(["connected", "failed", "needs-auth", "pending", "disabled"]);
function toMcpInfo(list) {
  const order = { failed: 0, "needs-auth": 1, pending: 2, connected: 3, disabled: 4 };
  return list.filter((s) => s && typeof s.name === "string" && s.name).map((s) => ({
    name: s.name,
    status: STATUSES.has(s.status) ? s.status : "failed",
    scope: s.source ?? s.scope ?? null,
    toolCount: Array.isArray(s.tools) ? s.tools.length : 0,
    error: typeof s.error === "string" && s.error.trim() ? s.error.trim().slice(0, 400) : null,
    transport: typeof s.config?.type === "string" ? s.config.type : null,
    tools: (Array.isArray(s.tools) ? s.tools : []).filter((t) => t && typeof t.name === "string").slice(0, 200).map((t) => ({ name: t.name.slice(0, 200), description: typeof t.description === "string" && t.description.trim() ? t.description.trim().replace(/\s+/g, " ").slice(0, 300) : null }))
  })).sort((a, b) => order[a.status] - order[b.status] || a.name.localeCompare(b.name));
}
async function* nothing() {
  await new Promise(() => {
  });
}
async function probeMcp(claudePath, cwd, waitMs = 8e3) {
  const env = { ...process.env, CLAUDE_SYNC_DISABLE: "1" };
  delete env.ELECTRON_RUN_AS_NODE;
  const q = query({ prompt: nothing(), options: { cwd: cwd || os11.homedir(), pathToClaudeCodeExecutable: claudePath, settingSources: ["user", "project", "local"], extraArgs: { chrome: null }, env } });
  const timer = setTimeout(() => q.close(), waitMs + 2e4);
  try {
    const t0 = Date.now();
    let list = toMcpInfo(await q.mcpServerStatus());
    while (list.some((s) => s.status === "pending") && Date.now() - t0 < waitMs) {
      await new Promise((r) => setTimeout(r, 500));
      list = toMcpInfo(await q.mcpServerStatus());
    }
    return list;
  } catch (e) {
    log("chat", `mcp status for ${cwd}: ${e.message}`);
    throw e;
  } finally {
    clearTimeout(timer);
    q.close();
  }
}

// src/main/chat/models.ts
import fs19 from "node:fs";
import os12 from "node:os";
import path19 from "node:path";
var MAX_AGE_MS = 12 * 60 * 60 * 1e3;
var file2 = () => path19.join(appDataDir(), "models.json");
function toChoices(list) {
  return list.filter((m) => m.value && m.displayName).map((m) => ({
    value: m.value,
    label: m.displayName,
    hint: m.description ?? "",
    current: !m.value.startsWith("claude-"),
    company: "Anthropic",
    efforts: m.supportsEffort ? m.supportedEffortLevels ?? [] : []
  }));
}
function toCommands(list) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const c of [...list].sort((a, b) => Number(!!b.builtin) - Number(!!a.builtin))) {
    if (!c.name || seen.has(c.name)) continue;
    seen.add(c.name);
    out.push({ name: c.name, description: c.description ?? "", argumentHint: c.argumentHint ?? "", builtin: !!c.builtin, aliases: c.aliases ?? [] });
  }
  return out.sort((a, b) => Number(a.builtin) - Number(b.builtin) || a.name.localeCompare(b.name));
}
var COMMANDS_MAX_AGE_MS = 10 * 60 * 1e3;
var commandCache = /* @__PURE__ */ new Map();
var commandProbes = /* @__PURE__ */ new Map();
function rememberCommands(cwd, list) {
  if (list.length) commandCache.set(cwd.toLowerCase(), { at: Date.now(), list });
}
async function commandsFor(claudePath, cwd) {
  const key = cwd.toLowerCase();
  const hit = commandCache.get(key);
  if (hit && Date.now() - hit.at < COMMANDS_MAX_AGE_MS) return hit.list;
  if (!claudePath) return hit?.list ?? [];
  let probe = commandProbes.get(key);
  if (!probe) {
    probe = (async () => {
      const env = { ...process.env, CLAUDE_SYNC_DISABLE: "1" };
      delete env.ELECTRON_RUN_AS_NODE;
      const q = query({ prompt: nothing2(), options: { cwd, pathToClaudeCodeExecutable: claudePath, settingSources: ["user", "project", "local"], env } });
      const timer = setTimeout(() => q.close(), 3e4);
      try {
        const list = toCommands(await q.supportedCommands());
        rememberCommands(cwd, list);
        return list;
      } catch (e) {
        log("chat", `commands for ${cwd}: ${e.message}`);
        return hit?.list ?? [];
      } finally {
        clearTimeout(timer);
        q.close();
        commandProbes.delete(key);
      }
    })();
    commandProbes.set(key, probe);
  }
  return probe;
}
var cache = null;
var refreshing2 = null;
function load() {
  if (cache) return cache;
  try {
    const v = JSON.parse(fs19.readFileSync(file2(), "utf8"));
    if (Array.isArray(v.models)) cache = { at: Number(v.at) || 0, models: v.models };
  } catch {
  }
  return cache;
}
function remember(models) {
  if (!models.length) return;
  cache = { at: Date.now(), models };
  try {
    fs19.writeFileSync(file2(), JSON.stringify(cache));
  } catch {
  }
}
function knownModels(claudePath) {
  const c = load();
  if (claudePath && (!c || Date.now() - c.at > MAX_AGE_MS)) void refresh(claudePath);
  return c?.models ?? [];
}
async function* nothing2() {
  await new Promise(() => {
  });
}
function refresh(claudePath) {
  refreshing2 ??= (async () => {
    const env = { ...process.env, CLAUDE_SYNC_DISABLE: "1" };
    delete env.ELECTRON_RUN_AS_NODE;
    const q = query({ prompt: nothing2(), options: { cwd: os12.homedir(), pathToClaudeCodeExecutable: claudePath, settingSources: ["user"], env } });
    const timer = setTimeout(() => q.close(), 3e4);
    try {
      remember(toChoices(await q.supportedModels()));
    } catch (e) {
      log("chat", `model list: ${e.message}`);
    } finally {
      clearTimeout(timer);
      q.close();
      refreshing2 = null;
    }
  })();
  return refreshing2;
}

// src/main/browser/owners.ts
import { randomUUID } from "node:crypto";
var owners = /* @__PURE__ */ new Map();
var urlFor = null;
var browserForModels = { enabled: true, chromeForClaude: true };
var BROWSER_SERVER = "conversations_browser";
var browserHooks = { waiting: () => {
}, released: () => {
}, describe: async () => ({ host: null, target: null }) };
function setToolServer(fn) {
  urlFor = fn;
}
function registerChat(who) {
  const key = randomUUID();
  owners.set(key, who);
  return {
    key,
    url: browserForModels.enabled && urlFor ? urlFor(key) : null,
    release: () => {
      if (owners.delete(key)) browserHooks.released(key);
    }
  };
}
function ownerOf(key) {
  return owners.get(key)?.() ?? null;
}

// src/main/chat/session.ts
import fs22 from "node:fs";
import path23 from "node:path";
import { randomUUID as randomUUID2 } from "node:crypto";
import { EventEmitter as EventEmitter4 } from "node:events";

// src/main/chat/agents.ts
import fs20 from "node:fs";
import path20 from "node:path";

// src/shared/links.ts
var ISSUES_URL = "https://github.com/Samprogrammer143/conversations-app/issues";
function reportProblemUrl(version, system) {
  return `${ISSUES_URL}/new?${new URLSearchParams({ template: "problem.md", title: `Problem in Conversations ${version} on ${system}` }).toString()}`;
}
var NOTE_HEAD = "<referenced-chats>\nThe user's message links to other conversations of theirs.";

// src/main/index/parse.ts
function splitLines(buf, startOffset = 0) {
  const out = [];
  let start = 0;
  for (; ; ) {
    const nl = buf.indexOf(10, start);
    if (nl === -1) break;
    if (nl > start) {
      const text = buf.toString("utf8", start, nl).replace(/\r$/, "");
      if (text.trim()) out.push({ text, offset: startOffset + start });
    }
    start = nl + 1;
  }
  return out;
}
function parseEntries(buf) {
  const entries = [];
  let i = 0;
  for (const l of splitLines(buf)) {
    let j;
    try {
      j = JSON.parse(l.text);
    } catch {
      continue;
    }
    if (!j || typeof j !== "object") continue;
    j.line = i++;
    j.offset = l.offset;
    entries.push(j);
  }
  return entries;
}
function blocksOf(content) {
  if (Array.isArray(content)) return content.filter((b) => b && typeof b === "object");
  if (typeof content === "string") return [{ type: "text", text: content }];
  return [];
}
function textFromToolResult(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((b) => b && typeof b === "object" && b.type === "text" ? String(b.text ?? "") : "").filter(Boolean).join("\n");
  }
  return "";
}
var SERVER_LABELS = [
  [/figma/i, "Figma"],
  [/posthog/i, "PostHog"],
  [/google-ads|googleads/i, "Google Ads"],
  [/analytics/i, "Google Analytics"],
  [/supabase/i, "Supabase"],
  [/claude-in-chrome|chrome-devtools|chrome/i, "Chrome"],
  [/linear/i, "Linear"],
  [/gmail/i, "Gmail"],
  [/slack/i, "Slack"],
  [/todoist/i, "Todoist"],
  [/brevo/i, "Brevo"],
  [/calendar/i, "Google Calendar"],
  [/drive/i, "Google Drive"],
  [/claude_docs|claude-docs/i, "Claude Docs"]
];
function serverLabel(server) {
  for (const [re, label] of SERVER_LABELS) if (re.test(server)) return label;
  return server.replace(/^claude_ai_/, "").replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}
var HIDDEN_TOOLS = /* @__PURE__ */ new Set(["ToolSearch"]);
function baseName(p) {
  const s = String(p).replace(/\\/g, "/").replace(/\/+$/, "");
  const parts = s.split("/");
  return parts.length > 1 ? parts.slice(-2).join("/") : s;
}
function toolKind(name) {
  if (name.startsWith("mcp__")) return "mcp";
  switch (name) {
    case "Read":
    case "NotebookRead":
      return "read";
    case "Grep":
    case "Glob":
    case "LS":
      return "search";
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
      return "edit";
    case "Write":
      return "write";
    case "Bash":
    case "PowerShell":
    case "BashOutput":
    case "KillShell":
    case "KillBash":
    case "Monitor":
      return "command";
    case "WebFetch":
    case "WebSearch":
      return "web";
    case "Agent":
    case "Task":
    case "SendMessage":
    case "TaskStop":
    case "TaskOutput":
      return "agent";
    case "TodoWrite":
    case "TaskCreate":
    case "TaskUpdate":
    case "ExitPlanMode":
    case "EnterPlanMode":
      return "plan";
    case "Skill":
      return "skill";
    case "AskUserQuestion":
      return "question";
    default:
      return "other";
  }
}
function describeCall(name, input) {
  const str3 = (k) => typeof input[k] === "string" ? input[k] : "";
  if (name.startsWith("mcp__")) {
    const [, server = "", tool = ""] = name.split("__");
    const label = serverLabel(server);
    return { label, detail: tool.replace(/_/g, " "), server: label };
  }
  switch (name) {
    case "Read":
    case "Write":
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
    case "NotebookRead":
      return { label: baseName(str3("file_path") || str3("notebook_path")), detail: str3("file_path") || str3("notebook_path") || null };
    case "Grep":
      return { label: str3("pattern"), detail: [str3("pattern"), str3("path") && `in ${baseName(str3("path"))}`].filter(Boolean).join(" ") || null };
    case "Glob":
      return { label: str3("pattern"), detail: str3("pattern") || null };
    case "Bash":
    case "PowerShell":
      return { label: str3("command").split("\n")[0], detail: str3("command") || null };
    case "WebFetch":
      return { label: str3("url").replace(/^https?:\/\//, "").split("/")[0], detail: str3("url") || null };
    case "WebSearch":
      return { label: str3("query"), detail: str3("query") || null };
    case "Agent":
    case "Task":
      return { label: str3("description") || "an agent", detail: str3("description") || str3("prompt").slice(0, 200) || null };
    case "Skill":
      return { label: str3("skill"), detail: str3("skill") || null };
    default:
      return { label: name, detail: null };
  }
}

// src/main/chat/agents.ts
var KEEP_ENDED = 20;
var HEAD_BYTES = 256 * 1024;
var TAIL_BYTES = 8 * 1024 * 1024;
var MAX_STEPS = 500;
var CACHED_LOGS = 8;
var HANDBACK = "SubagentHandback";
var clip = (s, n) => s.length > n ? `${s.slice(0, n - 1)}\u2026` : s;
var firstLine = (s) => s.trim().split("\n")[0].trim();
var str2 = (v) => typeof v === "string" ? v : "";
var isAgentId = (v) => typeof v === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(v);
var isAgent = (m) => !m.ambient && !m.skip_transcript && m.subagent_type !== "main-session" && (m.task_type === "local_agent" || !m.task_type && !!m.subagent_type);
var usageOf = (m) => m.usage && typeof m.usage === "object" ? m.usage : {};
var WITHHELD = "Claude Code's safety check held this agent's report back, so it isn't shown.";
function reportOf(m, status) {
  if (m.handback === "withheld") return { text: WITHHELD, overrides: true };
  const h = m.handback_report && typeof m.handback_report === "object" ? m.handback_report : null;
  if (str2(h?.text)) return { text: [str2(h?.warning), str2(h?.text)].filter(Boolean).join("\n\n"), overrides: !!str2(h?.warning) || m.handback === "flagged" };
  return status === "finished" && str2(m.summary) ? { text: str2(m.summary), overrides: false } : null;
}
var AgentTracker = class {
  runs = /* @__PURE__ */ new Map();
  /** What each agent handed back, for when its log can't be read (or must not be shown as it is). */
  results = /* @__PURE__ */ new Map();
  /** Agents started by an agent: they wait on that one, not on Claude's turn. */
  nested = /* @__PURE__ */ new Set();
  /** true: in the background; false: Claude waits for it (it ends with the turn); unknown: older Claude Code. */
  background = /* @__PURE__ */ new Map();
  /** One message from Claude Code; true when the agents changed. */
  handle(m) {
    const id = str2(m.task_id);
    switch (m.subtype) {
      case "task_started":
        if (!id || !isAgent(m)) return false;
        this.add(id, m);
        if (typeof m.is_backgrounded === "boolean") this.background.set(id, m.is_backgrounded);
        if (str2(m.parent_task_id) || typeof m.spawn_depth === "number" && m.spawn_depth > 1 || m.owned_by_subagent === true) this.nested.add(id);
        return true;
      case "task_progress": {
        const r = this.runs.get(id);
        if (!r || r.status !== "running") return false;
        const steps = usageOf(m).tool_uses;
        this.runs.set(id, { ...r, line: firstLine(str2(m.summary) || str2(m.description)) || r.line, steps: typeof steps === "number" ? steps : r.steps });
        return true;
      }
      case "task_updated": {
        const patch = m.patch && typeof m.patch === "object" ? m.patch : {};
        if (patch.is_backgrounded === true && this.runs.has(id)) this.background.set(id, true);
        const status = patch.status === "completed" ? "finished" : patch.status === "failed" ? "failed" : patch.status === "killed" ? "stopped" : null;
        if (!status) return false;
        return this.end(id, status, firstLine(str2(patch.error)) || null, typeof patch.end_time === "number" ? patch.end_time : Date.now());
      }
      case "task_notification": {
        const r = this.runs.get(id);
        if (!r) return false;
        const status = m.status === "completed" ? "finished" : m.status === "failed" ? "failed" : "stopped";
        const report = reportOf(m, status);
        if (report) this.results.set(id, report);
        const steps = usageOf(m).tool_uses;
        const ended = this.end(id, status, status === "failed" ? firstLine(str2(m.summary)) || null : null, Date.now());
        if (typeof steps === "number" && steps !== this.runs.get(id).steps) {
          this.runs.set(id, { ...this.runs.get(id), steps });
          return true;
        }
        return ended;
      }
      case "background_tasks_changed": {
        const tasks = Array.isArray(m.tasks) ? m.tasks : [];
        const live2 = new Set(tasks.map((t) => str2(t.task_id)));
        let changed = false;
        for (const t of tasks) {
          const tid = str2(t.task_id);
          if (!tid || !isAgent(t)) continue;
          if (!this.runs.has(tid)) {
            this.add(tid, t);
            changed = true;
          }
          this.background.set(tid, true);
        }
        for (const r of [...this.runs.values()]) if (r.status === "running" && this.background.get(r.id) === true && !live2.has(r.id)) changed = this.end(r.id, "finished", null, Date.now()) || changed;
        return changed;
      }
      default:
        return false;
    }
  }
  /** A turn has ended: an agent Claude was waiting for has ended with it. */
  turnEnded() {
    let changed = false;
    for (const r of [...this.runs.values()]) if (r.status === "running" && this.background.get(r.id) === false && !this.nested.has(r.id)) changed = this.end(r.id, "finished", null, Date.now()) || changed;
    return changed;
  }
  /** Claude Code has gone, and what it was running with it. */
  stopAll() {
    let changed = false;
    for (const r of [...this.runs.values()]) if (r.status === "running") changed = this.end(r.id, "stopped", null, Date.now()) || changed;
    return changed;
  }
  /** Claude Code doesn't know the agent any more: it isn't running, whatever was last heard. */
  forceStop(id) {
    const r = this.runs.get(id);
    if (!r || r.status !== "running") return false;
    return this.end(id, "stopped", null, Date.now());
  }
  /** The chat moved to a new conversation (/clear): what had ended belongs to the old one. */
  dropEnded() {
    let changed = false;
    for (const r of [...this.runs.values()])
      if (r.status !== "running") {
        this.forget(r.id);
        changed = true;
      }
    return changed;
  }
  forget(id) {
    this.runs.delete(id);
    this.results.delete(id);
    this.background.delete(id);
    this.nested.delete(id);
  }
  add(id, m) {
    this.forget(id);
    this.runs.set(id, { id, description: clip(firstLine(str2(m.description)) || "An agent", 120), type: str2(m.subagent_type) || null, status: "running", line: null, steps: 0, startedAt: Date.now(), endedAt: null });
    const ended = [...this.runs.values()].filter((r) => r.status !== "running");
    for (const r of ended.slice(0, Math.max(0, ended.length - KEEP_ENDED))) this.forget(r.id);
  }
  end(id, status, line, at) {
    const r = this.runs.get(id);
    if (!r) return false;
    if (r.status !== "running") {
      const next = { ...r, status, line: r.line ?? line };
      if (next.status === r.status && next.line === r.line) return false;
      this.runs.set(id, next);
      return true;
    }
    this.runs.set(id, { ...r, status, line: status === "finished" ? null : line, endedAt: at });
    return true;
  }
  list() {
    return [...this.runs.values()];
  }
  get running() {
    return [...this.runs.values()].filter((r) => r.status === "running").length;
  }
  result(id) {
    return this.results.get(id) ?? null;
  }
};
function verbsFor(name, kind, server) {
  if (name === "WebFetch") return ["Read", "Reading"];
  if (name === "WebSearch") return ["Search", "Searching"];
  switch (kind) {
    case "read":
      return ["Read", "Reading"];
    case "search":
      return ["Search", "Searching"];
    case "edit":
      return ["Edit", "Editing"];
    case "write":
      return ["Write", "Writing"];
    case "command":
      return ["Ran", "Running"];
    case "agent":
      return ["Agent", "Agent"];
    case "plan":
      return ["Plan", "Planning"];
    case "mcp":
      return [server ?? name, server ?? name];
    default:
      return [name, name];
  }
}
var newLog = () => ({ brief: null, started: false, report: null, handedBack: false, steps: [], total: 0, open: /* @__PURE__ */ new Map() });
function apply(st, buf) {
  for (const e of parseEntries(buf)) {
    const at = e.timestamp ? Date.parse(e.timestamp) : NaN;
    if (e.type === "user") {
      const blocks = blocksOf(e.message?.content);
      if (!st.started) {
        st.started = true;
        if (!blocks.some((b) => b.type === "tool_result")) st.brief = clip(blocks.map((b) => str2(b.text)).join("\n").trim(), 2e4) || null;
      }
      for (const b of blocks) {
        if (b.type !== "tool_result") continue;
        const o = st.open.get(str2(b.tool_use_id));
        if (!o) continue;
        st.open.delete(str2(b.tool_use_id));
        o.step.pending = false;
        o.step.error = b.is_error === true;
        if (o.at !== null && !Number.isNaN(at)) o.step.seconds = Math.max(0, Math.round((at - o.at) / 1e3));
        if (o.step.error && !o.step.what) o.step.what = clip(firstLine(textFromToolResult(b.content)), 240);
      }
    } else if (e.type === "assistant") {
      st.started = true;
      for (const b of blocksOf(e.message?.content)) {
        if (b.type === "text" && str2(b.text).trim()) {
          if (!st.handedBack) st.report = clip(str2(b.text), 2e5);
          continue;
        }
        if (b.type !== "tool_use") continue;
        const name = str2(b.name);
        const input = b.input && typeof b.input === "object" ? b.input : {};
        if (name === HANDBACK) {
          st.report = clip(str2(input.message), 2e5) || st.report;
          st.handedBack = true;
          continue;
        }
        if (HIDDEN_TOOLS.has(name)) continue;
        if (!st.handedBack) st.report = null;
        const kind = toolKind(name);
        const call = describeCall(name, input);
        const [verb, verbNow] = verbsFor(name, kind, call.server);
        const what = name === "WebFetch" ? str2(input.url).replace(/^https?:\/\//, "") : kind === "mcp" ? call.detail ?? "" : name === call.label ? "" : call.label;
        const step = { id: str2(b.id) || `s${st.total}`, kind, verb, verbNow, what: clip(firstLine(what), 240), pending: true, error: false, seconds: null };
        st.steps.push(step);
        st.total++;
        st.open.set(step.id, { step, at: Number.isNaN(at) ? null : at });
        if (st.steps.length > MAX_STEPS) st.open.delete(st.steps.shift().id);
      }
    }
  }
}
var snapshot = (st) => ({ brief: st.brief, report: st.report, total: st.total, steps: st.steps.map((s) => ({ ...s })) });
function mergeAgentLogs(parts) {
  if (!parts.length) return null;
  const steps = parts.flatMap((p, i) => i < parts.length - 1 ? p.steps.map((s) => ({ ...s, pending: false })) : p.steps);
  return { brief: parts.find((p) => p.brief)?.brief ?? null, report: [...parts].reverse().find((p) => p.report)?.report ?? null, total: parts.reduce((n, p) => n + p.total, 0), steps: steps.slice(-MAX_STEPS) };
}
var agentLogFile = (transcript, agentId) => path20.join(path20.dirname(transcript), path20.basename(transcript, ".jsonl"), "subagents", `agent-${agentId}.jsonl`);
var logs = /* @__PURE__ */ new Map();
function applyLines(st, buf) {
  const end = buf.lastIndexOf(10);
  if (end < 0) return 0;
  apply(st, buf.subarray(0, end + 1));
  return end + 1;
}
var reading = /* @__PURE__ */ new Map();
function readAgentLog(file4) {
  const next = (reading.get(file4) ?? Promise.resolve()).then(() => readOnce(file4));
  const settled = next.catch(() => null);
  reading.set(file4, settled);
  void settled.then(() => {
    if (reading.get(file4) === settled) reading.delete(file4);
  });
  return next;
}
async function readOnce(file4) {
  let size;
  let mtimeMs;
  try {
    ({ size, mtimeMs } = await fs20.promises.stat(file4));
  } catch {
    logs.delete(file4);
    return null;
  }
  let c = logs.get(file4);
  if (c && c.size === size && c.mtimeMs === mtimeMs) return snapshot(c.state);
  try {
    const h = await fs20.promises.open(file4, "r");
    try {
      if (!c || size < c.offset) {
        c = { size: 0, mtimeMs: 0, offset: 0, state: newLog() };
        if (size > HEAD_BYTES + TAIL_BYTES) {
          const head = Buffer.alloc(HEAD_BYTES);
          const { bytesRead: bytesRead2 } = await h.read(head, 0, HEAD_BYTES, 0);
          applyLines(c.state, head.subarray(0, bytesRead2));
          for (const o of c.state.open.values()) o.step.pending = false;
          c.state.open.clear();
          c.offset = size - TAIL_BYTES;
        }
      }
      const fresh = Buffer.alloc(size - c.offset);
      const { bytesRead } = await h.read(fresh, 0, fresh.length, c.offset);
      c.offset += applyLines(c.state, fresh.subarray(0, bytesRead));
      c.size = size;
      c.mtimeMs = mtimeMs;
    } finally {
      await h.close();
    }
  } catch {
    return c ? snapshot(c.state) : null;
  }
  logs.delete(file4);
  logs.set(file4, c);
  for (const k of logs.keys()) if (logs.size > CACHED_LOGS) logs.delete(k);
  return snapshot(c.state);
}

// src/main/chat/destructive.ts
import path21 from "node:path";
var SAFE = { destructive: false, deletesFiles: false, consequence: null };
function serverName(tool) {
  const s = tool.split("__")[1] ?? tool;
  if (/figma/i.test(s)) return "Figma";
  if (/posthog/i.test(s)) return "PostHog";
  if (/google-ads/i.test(s)) return "Google Ads";
  if (/supabase/i.test(s)) return "Supabase";
  if (/chrome/i.test(s)) return "Chrome";
  if (/linear/i.test(s)) return "Linear";
  return s.replace(/^claude_ai_/, "").replace(/[-_]+/g, " ");
}
function splitCommands(line) {
  const out = [];
  const chars = [...line];
  let words = [];
  let word = "";
  let inWord = false;
  let quote = null;
  const endWord = () => {
    if (inWord) words.push(word);
    word = "";
    inWord = false;
  };
  const endCommand = () => {
    endWord();
    if (words.length) out.push(words);
    words = [];
  };
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (quote) {
      if (ch === quote) quote = null;
      else word += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      inWord = true;
    } else if (ch === "&" && (/[<>]$/.test(word) || chars[i + 1] === ">")) {
      word += ch;
      inWord = true;
    } else if (";&|\n\r(){}".includes(ch)) endCommand();
    else if (/\s/.test(ch)) endWord();
    else {
      word += ch;
      inWord = true;
    }
  }
  endCommand();
  return out;
}
var commandName = (w) => path21.win32.basename(w).toLowerCase().replace(/\.(exe|cmd|bat|com|ps1)$/, "");
var PREFIXES = /* @__PURE__ */ new Set(["sudo", "time", "nohup", "exec", "command", "call", "start", "xargs", "env", "npx", "bunx", "pnpx", "!"]);
var KEYWORDS = /* @__PURE__ */ new Set(["if", "then", "else", "elif", "do", "while", "until", "for", "foreach", "where-object", "foreach-object", "%", "?"]);
var KNOWN = /* @__PURE__ */ new Set(["rm", "unlink", "shred", "rimraf", "del", "erase", "rd", "rmdir", "remove-item", "ri", "clear-content", "clc", "set-content", "out-file", "git", "find", "format", "format-volume", "dd", "robocopy", "reg", "powershell", "pwsh", "cmd", "bash", "sh", "zsh", "wsl", "iex", "invoke-expression"]);
var SQL_CLIENTS = /* @__PURE__ */ new Set(["psql", "pgcli", "sqlite3", "sqlite", "litecli", "sqlite-utils", "mysql", "mariadb", "mycli", "sqlcmd", "osql", "invoke-sqlcmd", "duckdb", "clickhouse", "clickhouse-client", "cockroach", "usql", "bq", "snowsql", "turso", "prisma", "wrangler"]);
var CLOUD_CLIS = { az: "Azure", aws: "AWS", gcloud: "Google Cloud", gsutil: "Google Cloud", vercel: "Vercel", netlify: "Netlify", fly: "Fly.io", flyctl: "Fly.io", heroku: "Heroku", firebase: "Firebase", doctl: "DigitalOcean", railway: "Railway", wrangler: "Cloudflare" };
var CLOUD_VERB = /^(delete|destroy|remove|rm|rb|purge|uninstall|wipe|drop|truncate)$|^(delete|remove|destroy)-|:(destroy|reset|delete|remove)$/;
function shortTarget(t, cwd) {
  const clean = t.replace(/^["']|["']$/g, "").replace(/[\\/]+$/, "");
  if (["", ".", "*", "./*", ".\\*", "*.*"].includes(clean)) return `everything in ${path21.win32.basename(cwd) || cwd}`;
  const parts = clean.split(/[\\/]+/).filter(Boolean);
  const s = parts.length > 2 ? parts.slice(-2).join("/") : parts.join("/");
  return s.length > 56 ? `${s.slice(0, 26)}\u2026${s.slice(-26)}` : s;
}
function listOf(items) {
  const u = [...new Set(items)];
  if (u.length <= 1) return u[0] ?? "";
  if (u.length === 2) return `${u[0]} and ${u[1]}`;
  if (u.length === 3) return `${u[0]}, ${u[1]} and ${u[2]}`;
  return `${u[0]}, ${u[1]} and ${u.length - 2} more`;
}
var newEffects = () => ({ deletes: [], deletesUnnamed: false, sentences: [], permanent: false, maybe: false });
var isRedirect = (w) => /^(\d|\*|&)?[<>]/.test(w);
function plainArgs(args) {
  const out = [];
  let rest = false;
  for (const a of args) {
    if (!rest && a === "--") {
      rest = true;
      continue;
    }
    if (!rest && a.startsWith("-")) continue;
    if (isRedirect(a)) continue;
    out.push(a);
  }
  return out;
}
function psTargets(args) {
  const out = [];
  const list = (s) => s.split(",").map((x) => x.trim()).filter(Boolean);
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (/^-(path|literalpath|lp|pspath)$/i.test(a)) {
      if (args[k + 1] !== void 0) out.push(...list(args[++k]));
      continue;
    }
    const inline = a.match(/^-(path|literalpath|lp):(.+)$/i);
    if (inline) {
      out.push(...list(inline[2]));
      continue;
    }
    if (/^-(include|exclude|filter|erroraction|ea|warningaction|wa|informationaction|ia|credential|stream|errorvariable|ev|outvariable|ov)$/i.test(a)) {
      k++;
      continue;
    }
    if (a.startsWith("-") || isRedirect(a)) continue;
    out.push(...list(a));
  }
  return out;
}
function psFileArg(args) {
  const takesValue = /^-(value|encoding|stream|filter|include|exclude|width|inputobject|erroraction|ea|warningaction|wa|outvariable|ov|errorvariable|ev)$/i;
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (/^-(path|literalpath|lp|pspath|filepath)$/i.test(a)) return args[k + 1] ?? null;
    const inline = a.match(/^-(path|literalpath|lp|filepath):(.+)$/i);
    if (inline) return inline[2];
    if (takesValue.test(a)) {
      k++;
      continue;
    }
    if (a.startsWith("-") || isRedirect(a)) continue;
    return a;
  }
  return null;
}
var cmdTargets = (args) => args.filter((a) => !/^\/[a-z](:.*)?$/i.test(a) && !a.startsWith("-") && !isRedirect(a));
var NULL_DEVICES = /^(\$null|nul:?|\/dev\/null|\\\\\.\\nul)$/i;
function takeRedirects(words) {
  const rest = [];
  const overwrites = [];
  for (let k = 0; k < words.length; k++) {
    const m = words[k].match(/^(\d|\*|&)?(>>?|<)(.*)$/);
    if (!m) {
      rest.push(words[k]);
      continue;
    }
    let target = m[3];
    if (!target && k + 1 < words.length) target = words[++k];
    if (m[2] !== ">" || !target) continue;
    if (target.startsWith("&") || NULL_DEVICES.test(target)) continue;
    overwrites.push(target);
  }
  return { rest, overwrites };
}
function existsHere(target, ctx2) {
  if (!ctx2.exists) return true;
  const t = target.replace(/^["']|["']$/g, "");
  if (/^[$%~]/.test(t) || /[*?]/.test(t)) return true;
  const posix = ctx2.cwd.startsWith("/");
  if (!posix && t.startsWith("/")) return true;
  const absolute = posix ? t.startsWith("/") : /^[a-z]:[\\/]/i.test(t) || t.startsWith("\\\\");
  if (!absolute && ctx2.movesAround) return true;
  try {
    return ctx2.exists(absolute ? t : (posix ? path21.posix : path21.win32).resolve(ctx2.cwd, t));
  } catch {
    return true;
  }
}
function decodePowerShell(b64) {
  try {
    return Buffer.from(b64, "base64").toString("utf16le");
  } catch {
    return "";
  }
}
function say(fx, text, permanent = true) {
  if (!fx.sentences.includes(text)) fx.sentences.push(text);
  if (permanent) fx.permanent = true;
  else fx.maybe = true;
}
var nonFlags = (args) => args.filter((a) => !a.startsWith("-") && !isRedirect(a));
function analyse(input, ctx2, fx, depth) {
  const { rest: words, overwrites } = takeRedirects(input);
  for (const t of overwrites) if (existsHere(t, ctx2)) say(fx, `Overwrites ${shortTarget(t, ctx2.cwd)}.`);
  let i = 0;
  while (i < words.length) {
    const w = words[i];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w)) {
      i++;
      continue;
    }
    const n = commandName(w);
    if (PREFIXES.has(n)) {
      i++;
      while (i < words.length && words[i].startsWith("-")) i++;
      continue;
    }
    if (KEYWORDS.has(n)) {
      const j = words.findIndex((x, k) => k > i && KNOWN.has(commandName(x)));
      if (j < 0) return;
      i = j;
    }
    break;
  }
  if (i >= words.length) return;
  const cmd = commandName(words[i]);
  const args = words.slice(i + 1);
  const { cwd, folder } = ctx2;
  const recurse = (text) => {
    if (depth < 4) for (const c of splitCommands(text)) analyse(c, ctx2, fx, depth + 1);
  };
  const del = (targets) => {
    if (targets.length) fx.deletes.push(...targets.map((t) => shortTarget(t, cwd)));
    else fx.deletesUnnamed = true;
    fx.permanent = true;
  };
  const overwrite = (target, sentence) => {
    if (!target) return say(fx, sentence("a file"));
    if (existsHere(target, ctx2)) say(fx, sentence(shortTarget(target, cwd)));
  };
  if (CLOUD_CLIS[cmd]) {
    const shown2 = nonFlags(args).slice(0, 4);
    if (shown2.some((a) => CLOUD_VERB.test(a.toLowerCase()))) say(fx, `Runs "${[cmd, ...shown2].join(" ")}", which deletes things in ${CLOUD_CLIS[cmd]}.`);
    if (cmd !== "wrangler") return;
  }
  switch (cmd) {
    case "powershell":
    case "pwsh": {
      const k = args.findIndex((a) => /^-(c|command|ec|encodedcommand|e)$/i.test(a));
      if (k < 0) return;
      if (/^-(ec|encodedcommand|e)$/i.test(args[k])) recurse(decodePowerShell(args[k + 1] ?? ""));
      else recurse(args.slice(k + 1).join(" "));
      return;
    }
    case "cmd": {
      const k = args.findIndex((a) => /^\/[ck]$/i.test(a));
      if (k >= 0) recurse(args.slice(k + 1).join(" "));
      return;
    }
    case "bash":
    case "sh":
    case "zsh":
    case "dash": {
      const k = args.findIndex((a) => /^-[a-z]*c$/.test(a));
      if (k >= 0 && args[k + 1]) recurse(args[k + 1]);
      return;
    }
    case "wsl": {
      let k = 0;
      while (k < args.length) {
        const a = args[k];
        if (/^(-d|--distribution|-u|--user|--cd|--shell-type)$/i.test(a)) k += 2;
        else if (/^(-e|--exec|--)$/.test(a)) {
          k++;
          break;
        } else if (a.startsWith("-")) k++;
        else break;
      }
      if (k < args.length && depth < 4) analyse(args.slice(k), ctx2, fx, depth + 1);
      return;
    }
    case "iex":
    case "invoke-expression":
      recurse(args.join(" "));
      return;
    case "rm":
    case "unlink":
    case "shred":
    case "rimraf":
      if (args.some((a) => /^-whatif$/i.test(a))) return;
      del(args.some((a) => /^-(recurse|force|path|literalpath)$/i.test(a)) ? psTargets(args) : plainArgs(args));
      return;
    case "del":
    case "erase":
    case "rd":
    case "rmdir":
      if (args.some((a) => /^-whatif$/i.test(a))) return;
      del(args.some((a) => /^-(recurse|force|path|literalpath)$/i.test(a)) ? psTargets(args) : cmdTargets(args));
      return;
    case "remove-item":
    case "ri":
      if (args.some((a) => /^-whatif$/i.test(a))) return;
      del(psTargets(args));
      return;
    case "clear-content":
    case "clc": {
      const t = psTargets(args).map((x) => shortTarget(x, cwd));
      say(fx, t.length ? `Empties ${listOf(t)}.` : "Empties files.");
      return;
    }
    case "set-content":
      if (args.some((a) => /^-whatif$/i.test(a))) return;
      overwrite(psFileArg(args), (t) => `Replaces the contents of ${t}.`);
      return;
    case "out-file":
      if (args.some((a) => /^-(append|noclobber|whatif)$/i.test(a))) return;
      overwrite(psFileArg(args), (t) => `Overwrites ${t}.`);
      return;
    case "tee":
      if (args.some((a) => /^(-a|--append)$/.test(a))) return;
      for (const t of plainArgs(args)) overwrite(t, (x) => `Overwrites ${x}.`);
      return;
    case "tee-object":
      if (args.some((a) => /^-append$/i.test(a))) return;
      overwrite(psFileArg(args), (t) => `Overwrites ${t}.`);
      return;
    case "format":
      if (args[0] && /^[a-z]:$/i.test(args[0])) say(fx, `Erases the drive ${args[0].toUpperCase()}.`);
      return;
    case "format-volume": {
      const k = args.findIndex((a) => /^-driveletter$/i.test(a));
      const letter = (k >= 0 ? args[k + 1] : nonFlags(args)[0])?.replace(/[:\\]+$/, "");
      say(fx, letter && /^[a-z]$/i.test(letter) ? `Erases the drive ${letter.toUpperCase()}:.` : "Erases a drive.");
      return;
    }
    case "clear-disk":
    case "remove-partition":
    case "initialize-disk":
      say(fx, cmd === "remove-partition" ? "Deletes a disk partition and everything on it." : "Erases a disk.");
      return;
    case "dd": {
      const of = args.find((a) => a.startsWith("of="));
      if (of) say(fx, `Overwrites ${shortTarget(of.slice(3), cwd)}.`);
      return;
    }
    case "robocopy":
      if (args.some((a) => /^\/(mir|purge)$/i.test(a)) && args[0] && args[1]) say(fx, `Deletes files in ${shortTarget(args[1], cwd)} that aren't in ${shortTarget(args[0], cwd)}.`);
      return;
    case "reg": {
      if (args[0]?.toLowerCase() !== "delete") return;
      const key = args.slice(1).find((a) => !a.startsWith("/"));
      const v = args.findIndex((a) => /^\/v$/i.test(a));
      if (v >= 0 && args[v + 1]) say(fx, `Deletes the registry value ${args[v + 1]}${key ? ` in ${key}` : ""}.`);
      else if (args.some((a) => /^\/va$/i.test(a))) say(fx, `Deletes every value in the registry key ${key ?? ""}.`.replace(" .", "."));
      else say(fx, key ? `Deletes the registry key ${key} and everything in it.` : "Deletes a registry key.");
      return;
    }
    case "remove-itemproperty":
    case "rp": {
      const k = args.findIndex((a) => /^-name$/i.test(a));
      const name = k >= 0 ? args[k + 1] : nonFlags(args)[1];
      const where = psTargets(args.filter((_, j) => j !== k && j !== k + 1))[0];
      say(fx, `Deletes the ${name ? `value ${name}` : "values"}${where ? ` in ${where}` : ""}.`);
      return;
    }
    case "sc":
      if (args[0]?.toLowerCase() === "delete" && args[1]) say(fx, `Deletes the Windows service ${args[1]}.`);
      return;
    case "find": {
      const deletes = args.includes("-delete") || args.some((a, k) => /^-exec(dir)?$/.test(a) && /^(rm|del|unlink|shred)$/.test(commandName(args[k + 1] ?? "")));
      if (!deletes) return;
      const dir = args.find((a) => !a.startsWith("-") && a !== "!") ?? ".";
      say(fx, `Deletes the files find matches in ${dir === "." ? folder : shortTarget(dir, cwd)}.`);
      return;
    }
    case "git":
      gitEffects(args, folder, cwd, fx);
      return;
    case "gh":
      ghEffects(args, fx);
      return;
    case "curl": {
      const m = methodOf(args, /^(-X|--request)$/, /^(?:-X|--request=)(.+)$/);
      if (m === "DELETE") say(fx, `Sends a DELETE request to ${urlShown(args)}.`);
      return;
    }
    case "wget": {
      const m = methodOf(args, /^--method$/, /^--method=(.+)$/);
      if (m === "DELETE") say(fx, `Sends a DELETE request to ${urlShown(args)}.`);
      return;
    }
    case "invoke-webrequest":
    case "iwr":
    case "invoke-restmethod":
    case "irm": {
      const m = methodOf(args, /^-method$/i, /^-method:(.+)$/i);
      if (m === "DELETE") say(fx, `Sends a DELETE request to ${urlShown(args)}.`);
      return;
    }
    case "terraform":
    case "tofu":
    case "pulumi": {
      const sub = nonFlags(args)[0]?.toLowerCase();
      const destroy = sub === "destroy" || sub === "apply" && args.some((a) => /^-{1,2}destroy$/.test(a)) || cmd === "pulumi" && sub === "down";
      if (!destroy) return;
      const target = args.find((a) => /^-target=/.test(a))?.slice(8);
      const tool = cmd === "pulumi" ? "Pulumi" : cmd === "tofu" ? "OpenTofu" : "Terraform";
      say(fx, target ? `Destroys ${target}, managed by ${tool}.` : `Destroys everything ${tool} manages for ${folder}.`);
      return;
    }
    case "kubectl":
    case "oc": {
      const pos = nonFlags(args);
      if (pos[0]?.toLowerCase() !== "delete") return;
      const k = args.findIndex((a) => /^(-f|--filename)$/.test(a));
      const file4 = k >= 0 ? args[k + 1] : args.find((a) => /^--filename=/.test(a))?.slice(11);
      const what = file4 ? `what ${shortTarget(file4, cwd)} describes` : pos.slice(1).join(" ") || "resources";
      say(fx, `Deletes ${what}${args.includes("--all") ? " (all of them)" : ""} from the Kubernetes cluster.`);
      return;
    }
    case "helm": {
      const pos = nonFlags(args);
      if (/^(uninstall|delete|del|un)$/i.test(pos[0] ?? "")) say(fx, `Uninstalls the Helm release${pos[1] ? ` ${pos[1]}` : ""} from the Kubernetes cluster.`);
      return;
    }
    case "supabase": {
      const pos = nonFlags(args).map((a) => a.toLowerCase());
      const where = args.includes("--linked") ? "the linked Supabase project's database" : args.some((a) => /^--db-url/.test(a)) ? "that database" : "the local Supabase database";
      if (pos[0] === "db" && pos[1] === "reset") say(fx, `Deletes all data in ${where} and rebuilds it from the migrations.`);
      else if (pos.some((a) => /^(delete|rm|remove|unset|drop)$/.test(a))) say(fx, `Runs "supabase ${pos.slice(0, 3).join(" ")}", which deletes things in Supabase.`);
      return;
    }
    case "docker":
    case "podman":
      dockerEffects(args, cmd, fx);
      return;
    case "docker-compose":
      dockerEffects(["compose", ...args], "docker", fx);
      return;
    default:
      if (cmd.startsWith("mkfs")) {
        const t = plainArgs(args).pop();
        say(fx, t ? `Formats ${t}.` : "Formats a drive.");
      }
  }
}
function methodOf(args, spaced, joined) {
  for (let k = 0; k < args.length; k++) {
    if (spaced.test(args[k]) && args[k + 1]) return args[k + 1].toUpperCase();
    const m = args[k].match(joined);
    if (m) return m[1].toUpperCase();
  }
  return null;
}
function urlShown(args) {
  const k = args.findIndex((a) => /^-uri$/i.test(a));
  const u = (k >= 0 ? args[k + 1] : void 0) ?? args.find((a) => /^https?:\/\//i.test(a));
  if (!u) return "a web address";
  const s = u.replace(/^https?:\/\/([^@/]*@)?/i, "").replace(/\?.*$/, "");
  return s.length > 60 ? `${s.slice(0, 59)}\u2026` : s;
}
function ghEffects(args, fx) {
  const pos = nonFlags(args);
  const sub = pos[0]?.toLowerCase();
  if (sub === "api") {
    const m = methodOf(args, /^(-X|--method)$/, /^(?:-X|--method=)(.+)$/);
    if (m !== "DELETE") return;
    const takesValue = /^(-X|--method|-H|--header|-f|--raw-field|-F|--field|--input|-q|--jq|-t|--template|--hostname|-p|--preview|--cache)$/;
    let endpoint = null;
    for (let k = args.findIndex((a) => a.toLowerCase() === "api") + 1; k > 0 && k < args.length; k++) {
      if (takesValue.test(args[k])) k++;
      else if (!args[k].startsWith("-")) {
        endpoint = args[k];
        break;
      }
    }
    say(fx, `Sends a DELETE request to GitHub: ${endpoint ?? "an API address"}.`);
    return;
  }
  const verb = pos[1]?.toLowerCase();
  if (sub === "repo" && verb === "delete") return say(fx, pos[2] ? `Deletes the GitHub repository ${pos[2]}.` : "Deletes this GitHub repository.");
  if (verb === "delete" || sub === "extension" && verb === "remove") say(fx, `Deletes the GitHub ${sub}${pos[2] ? ` ${pos[2]}` : ""}.`);
}
function dockerEffects(args, cmd, fx) {
  const pos = nonFlags(args).map((a) => a.toLowerCase());
  const has = (re) => args.some((a) => re.test(a));
  const names = (from) => nonFlags(args).slice(from);
  if (pos[0] === "volume" && (pos[1] === "rm" || pos[1] === "remove")) {
    const v = names(2);
    return say(fx, v.length ? `Deletes the ${cmd === "podman" ? "Podman" : "Docker"} volume${v.length > 1 ? "s" : ""} ${listOf(v)} and the data in ${v.length > 1 ? "them" : "it"}.` : "Deletes Docker volumes and their data.");
  }
  if (pos[0] === "volume" && pos[1] === "prune") return say(fx, `Deletes ${has(/^(-a|--all)$/) ? "all" : "unused"} Docker volumes and their data.`);
  if (pos[0] === "system" && pos[1] === "prune") return say(fx, `Deletes unused Docker containers, networks, images and build cache${has(/^--volumes$/) ? ", and unused volumes with their data" : ""}.`);
  if (pos[0] === "compose" && pos[1] === "down" && has(/^(-v|--volumes)$/)) return say(fx, "Deletes this Compose project's volumes and their data.");
}
function gitEffects(args, folder, cwd, fx) {
  let k = 0;
  while (k < args.length) {
    const a = args[k];
    if (a === "-C" || a === "-c" || a === "--git-dir" || a === "--work-tree" || a === "--namespace") k += 2;
    else if (a.startsWith("-")) k++;
    else break;
  }
  const sub = (args[k] ?? "").toLowerCase();
  const rest = args.slice(k + 1);
  const has = (re) => rest.some((a) => re.test(a));
  const names = rest.filter((a) => !a.startsWith("-"));
  const changesTo = (paths) => paths.length === 0 || paths.some((p) => [".", "./", ":/", "*"].includes(p)) ? `Discards uncommitted changes in ${folder}.` : `Discards uncommitted changes to ${listOf(paths.map((p) => shortTarget(p, cwd)))}.`;
  switch (sub) {
    case "push": {
      const remote = names[0] ?? "the remote";
      const refs = names.slice(1);
      const deleting = has(/^(--delete|-d)$/) || refs.some((r) => r.startsWith(":"));
      const forcing = has(/^(--force|-f|--force-with-lease(=.*)?|--force-if-includes)$/) || refs.some((r) => r.startsWith("+"));
      const shown2 = refs.map((r) => r.replace(/^[+:]/, "")).filter(Boolean);
      if (has(/^--mirror$/)) say(fx, `Makes ${remote} match this repository exactly, deleting anything else there.`);
      else if (deleting) say(fx, `Deletes ${shown2.length ? listOf(shown2) : "the branch"} on ${remote}.`);
      else if (forcing) say(fx, `Overwrites ${shown2.length ? listOf(shown2) : "the branch"} on ${remote}.`);
      return;
    }
    case "reset":
      if (has(/^--hard$/)) say(fx, `Discards uncommitted changes in ${folder}.`);
      return;
    case "clean":
      if (has(/^(--force|-[a-zA-Z]*f[a-zA-Z]*)$/) && !has(/^(--dry-run|-[a-zA-Z]*n[a-zA-Z]*)$/)) say(fx, `Deletes untracked files in ${folder}${has(/^-[a-zA-Z]*[xX][a-zA-Z]*$/) ? ", including ignored ones" : ""}.`);
      return;
    case "branch":
      if (has(/^-D$/) || has(/^(-d|--delete)$/) && has(/^(-f|--force)$/)) say(fx, names.length ? `Deletes the branch${names.length > 1 ? "es" : ""} ${listOf(names)}, even if not merged.` : "Deletes a branch, even if not merged.");
      return;
    case "checkout": {
      const dd = rest.indexOf("--");
      if (dd >= 0) say(fx, changesTo(rest.slice(dd + 1)));
      else if (has(/^(-f|--force)$/) || names.includes(".")) say(fx, `Discards uncommitted changes in ${folder}.`);
      return;
    }
    case "restore": {
      const staged = has(/^(--staged|-S)$/);
      const worktree = has(/^(--worktree|-W)$/);
      if (staged && !worktree) return;
      const paths = [];
      for (let j = 0; j < rest.length; j++) {
        const a = rest[j];
        if (a === "-s" || a === "--source") j++;
        else if (!a.startsWith("-")) paths.push(a);
      }
      say(fx, changesTo(paths));
      return;
    }
    case "stash":
      if (names[0] === "drop") say(fx, "Deletes a stashed change.");
      else if (names[0] === "clear") say(fx, "Deletes every stashed change.");
      return;
    case "update-ref":
      if (has(/^-d$/)) say(fx, names[0] ? `Deletes the ref ${names[0]}.` : "Deletes a ref.");
      return;
    case "filter-branch":
    case "filter-repo":
      say(fx, "Rewrites this repository's history.");
      return;
  }
}
var SQL_KINDS = "TABLE|DATABASE|SCHEMA|MATERIALIZED\\s+VIEW|VIEW|INDEX|FUNCTION|PROCEDURE|TRIGGER|TYPE|EXTENSION|POLICY|ROLE|USER|SEQUENCE";
var NAME = '([\\w."`\\[\\]-]+)';
function sqlEffects(text, fx) {
  const name = (s) => s.replace(/["`[\]]/g, "");
  let m;
  const dropCol = new RegExp(`\\bALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?${NAME}\\s+DROP\\s+(?:COLUMN\\s+)?(?:IF\\s+EXISTS\\s+)?${NAME}`, "gi");
  while (m = dropCol.exec(text)) say(fx, `Deletes the column ${name(m[2])} from ${name(m[1])}.`);
  const drop = new RegExp(`\\bDROP\\s+(${SQL_KINDS})\\s+(?:IF\\s+EXISTS\\s+)?${NAME}`, "gi");
  while (m = drop.exec(text)) {
    const kind = m[1].toLowerCase().replace(/\s+/g, " ");
    say(fx, kind === "table" ? `Deletes the table ${name(m[2])} and all its rows.` : `Deletes the ${kind} ${name(m[2])}.`);
  }
  const trunc = new RegExp(`\\bTRUNCATE\\s+(?:TABLE\\s+)?(?:ONLY\\s+)?${NAME}`, "gi");
  while (m = trunc.exec(text)) say(fx, `Deletes every row in ${name(m[1])}.`);
  const delFrom = new RegExp(`\\bDELETE\\s+FROM\\s+(?:ONLY\\s+)?${NAME}`, "gi");
  while (m = delFrom.exec(text)) say(fx, `Deletes rows from ${name(m[1])}.`);
  for (const stmt of text.split(";")) {
    const u = stmt.match(new RegExp(`\\bUPDATE\\s+(?:ONLY\\s+)?${NAME}\\s+SET\\b`, "i"));
    if (u && !/\bWHERE\b/i.test(stmt)) say(fx, `Changes every row in ${name(u[1])}.`);
  }
  const alter = new RegExp(`\\bALTER\\s+(TABLE|DATABASE|SCHEMA)\\s+(?:IF\\s+EXISTS\\s+)?${NAME}(?![\\w."\`\\[\\]-]|\\s+DROP\\b)`, "gi");
  while (m = alter.exec(text)) say(fx, `Changes the ${m[1].toLowerCase()} ${name(m[2])}.`, false);
}
function sentenceOf(fx) {
  const parts = [];
  if (fx.deletes.length) parts.push(`Deletes ${listOf(fx.deletes)}.`);
  else if (fx.deletesUnnamed && !fx.sentences.length) parts.push("Deletes the files the command finds.");
  parts.push(...fx.sentences);
  if (!parts.length) return null;
  const shown2 = parts.slice(0, 3);
  if (parts.length > 3) shown2.push(`And ${parts.length - 3} more change${parts.length - 3 === 1 ? "" : "s"}.`);
  shown2.push(fx.permanent || !fx.maybe ? "It can't be undone." : "It may not be possible to undo.");
  return shown2.join(" ");
}
var MOVES = /* @__PURE__ */ new Set(["cd", "chdir", "pushd", "popd", "set-location", "sl", "push-location", "pop-location"]);
function classifyCommand(command, cwd, opts = {}) {
  const fx = newEffects();
  const commands = splitCommands(command);
  const ctx2 = { cwd, folder: path21.win32.basename(cwd) || cwd, movesAround: commands.some((c) => MOVES.has(commandName(c[0] ?? ""))), exists: opts.exists };
  for (const words of commands) analyse(words, ctx2, fx, 0);
  if (commands.some((c) => c.some((w) => SQL_CLIENTS.has(commandName(w))))) sqlEffects(command, fx);
  const destructive = fx.deletes.length > 0 || fx.deletesUnnamed || fx.sentences.length > 0;
  if (!destructive) return SAFE;
  return { destructive, deletesFiles: fx.deletes.length > 0 || fx.deletesUnnamed, consequence: sentenceOf(fx) };
}
var MCP_VERBS = /* @__PURE__ */ new Set(["delete", "drop", "remove", "truncate", "destroy", "purge", "wipe", "erase", "reset"]);
function nameWords(name) {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").split(/[\s_\-.]+/).filter(Boolean).map((w) => w.toLowerCase());
}
function strings(v, out = [], depth = 0, key = "") {
  if (out.length > 60 || depth > 6) return out;
  if (typeof v === "string") out.push(v.slice(0, 2e4));
  else if (Array.isArray(v)) for (const x of v) strings(x, out, depth + 1, key);
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) strings(x, out, depth + 1, k);
  return out;
}
function sqlInputs(toolName, input) {
  if (/sql|query|migration|database|(^|[_\-.])db($|[_\-.])/i.test(toolName.split("__").slice(2).join("__"))) return strings(input);
  const out = [];
  for (const [k, v] of Object.entries(input)) if (/^(sql|query|statements?|migration)$/i.test(k)) strings(v, out);
  return out;
}
function classifyTool(toolName, input, cwd, opts = {}) {
  if (toolName === "Bash" || toolName === "PowerShell") return typeof input.command === "string" ? classifyCommand(input.command, cwd, opts) : SAFE;
  if (!toolName.startsWith("mcp__")) return SAFE;
  const fx = newEffects();
  for (const s of sqlInputs(toolName, input)) sqlEffects(s, fx);
  const words = nameWords(toolName.split("__").slice(2).join("__"));
  const at = words.findIndex((w) => MCP_VERBS.has(w));
  if (at >= 0) {
    fx.sentences.unshift(`Uses ${serverName(toolName)} to ${words.slice(at).join(" ")}.`);
    fx.permanent = true;
  }
  if (!fx.sentences.length) return SAFE;
  return { destructive: true, deletesFiles: false, consequence: sentenceOf(fx) };
}
function destructiveFallback(description) {
  const d = typeof description === "string" ? description.trim().replace(/[.\s]+$/, "") : "";
  return d && /\s/.test(d) ? `${d.charAt(0).toUpperCase()}${d.slice(1)}. It can't be undone.` : "It can't be undone.";
}

// src/main/chat/refs.ts
import { createHash } from "node:crypto";
import fs21 from "node:fs";
import os13 from "node:os";
import path22 from "node:path";
function refsDir() {
  const account = process.env.CLAUDE_CONFIG_DIR;
  const key = account ? createHash("sha1").update(account).digest("hex").slice(0, 12) : "main";
  return path22.join(longPath(os13.tmpdir()), "conversations-chats", key);
}
function longPath(p) {
  try {
    return fs21.realpathSync.native(p);
  } catch {
    return p;
  }
}
var MAX_REFS = 5;
var MAX_CHARS = 2e6;
var KEEP_MS2 = 7 * 24 * 60 * 60 * 1e3;
var REF_RE = /\bchat:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/gi;
function refsIn(text, self) {
  const out = [];
  for (const m of text.matchAll(REF_RE)) {
    const id = m[1].toLowerCase();
    if (id !== self && !out.includes(id)) out.push(id);
  }
  return out;
}
var cleanTitle = (t) => t.replace(/[<>]/g, "").replace(/\s+/g, " ").trim() || "Untitled chat";
var time = (ts) => ts ? ts.slice(0, 16).replace("T", " ") : null;
function chatAsText(id, title, items, cut2 = false) {
  const head = [`# ${cleanTitle(title)}`, "", `Chat ${id}, saved as text by the Conversations app. Tool output is left out; each tool step is one line.`];
  const out = [];
  for (const it of items) {
    switch (it.kind) {
      case "user": {
        const who = ["## You", time(it.ts), it.pc ? `on ${it.pc}` : null].filter(Boolean).join(", ");
        const pics = it.images.length ? `
[${it.images.length} image${it.images.length === 1 ? "" : "s"} attached]` : "";
        out.push(who, "", `${it.text}${pics}`.trim(), "");
        break;
      }
      case "text":
        out.push("## Claude", "", it.markdown.trim(), "");
        break;
      case "tools":
        for (const c of it.calls) {
          const what = [c.label, c.detail && c.detail !== c.label ? c.detail : null].filter(Boolean).join(": ").replace(/\s+/g, " ").slice(0, 200);
          out.push(`- ${c.name}${what ? ` ${what}` : ""}${c.denied ? " (refused)" : c.isError ? " (failed)" : ""}`);
        }
        out.push("");
        break;
      case "command":
        out.push(`- /${it.name}${it.args ? ` ${it.args}` : ""}`.slice(0, 300), "");
        break;
      case "shell":
        out.push(`- ! ${it.command}`.slice(0, 300), "");
        break;
      case "compact":
        out.push("[The chat was compacted here: earlier context was summarised.]", "");
        break;
      case "notice":
        if (it.tone === "error") out.push(`[${it.title}]`, "");
        break;
      default:
        break;
    }
  }
  let body = out.join("\n").replace(/\n{3,}/g, "\n\n");
  if (body.length > MAX_CHARS) {
    body = body.slice(body.length - MAX_CHARS);
    body = body.slice(body.indexOf("\n") + 1);
    cut2 = true;
  }
  if (cut2) head.push("The chat is long: only its latest part is here.");
  return `${head.join("\n")}

${body}`;
}
function prepareRefs(text, self, lookup, dir = refsDir(), now = Date.now()) {
  const ids = refsIn(text, self);
  if (!ids.length) return void 0;
  fs21.mkdirSync(dir, { recursive: true });
  prune(dir, now);
  const lines = [];
  for (const id of ids.slice(0, MAX_REFS)) {
    const chat2 = lookup(id);
    if (!chat2) {
      lines.push(`chat:${id}: not available here (deleted, in another workspace, or not on this computer yet).`);
      continue;
    }
    const file4 = path22.join(dir, `${id}.md`);
    fs21.writeFileSync(file4, chatAsText(id, chat2.title, chat2.items, chat2.cut));
    lines.push(`chat:${id} ("${cleanTitle(chat2.title)}"): ${file4}`);
  }
  if (ids.length > MAX_REFS) lines.push(`(Only the first ${MAX_REFS} chats linked were saved.)`);
  return [
    NOTE_HEAD,
    "The Conversations app saved each as text, as of this message, at the path below. Read the file when it helps answer; for a long one, search it or read the end first.",
    ...lines,
    "</referenced-chats>"
  ].join("\n");
}
function prune(dir, now) {
  try {
    for (const name of fs21.readdirSync(dir)) {
      const p = path22.join(dir, name);
      try {
        if (now - fs21.statSync(p).mtimeMs > KEEP_MS2) fs21.rmSync(p, { force: true });
      } catch {
      }
    }
  } catch {
  }
}

// src/main/chat/session.ts
var STREAM_EMIT_MS = 50;
var STOP_RESULT_MS = 15e3;
var InputQueue = class {
  items = [];
  wake = null;
  closed = false;
  push(m) {
    this.items.push(m);
    this.wake?.();
  }
  close() {
    this.closed = true;
    this.wake?.();
  }
  async *[Symbol.asyncIterator]() {
    for (; ; ) {
      while (this.items.length) yield this.items.shift();
      if (this.closed) return;
      await new Promise((r) => this.wake = r);
      this.wake = null;
    }
  }
};
var followLabel = (f) => "shell" in f ? f.label : f.text;
var SHELLS = { Bash: "Bash", PowerShell: "PowerShell" };
var short = (p) => p.replace(/\\/g, "/").split("/").slice(-2).join("/");
function describeActivity(name, input) {
  const s = (k) => typeof input[k] === "string" ? input[k] : "";
  if (name.startsWith("mcp__")) return `Using ${serverName(name)}`;
  switch (name) {
    case "Read":
      return `Reading ${short(s("file_path"))}`;
    case "Edit":
    case "MultiEdit":
      return `Editing ${short(s("file_path"))}`;
    case "Write":
      return `Writing ${short(s("file_path"))}`;
    case "Grep":
    case "Glob":
      return "Searching code";
    case "Bash":
    case "PowerShell": {
      const c = s("command").split("\n")[0];
      return c.length <= 40 ? `Running ${c}` : s("description") || "Running a command";
    }
    case "WebFetch":
      return "Reading a web page";
    case "WebSearch":
      return "Searching the web";
    case "Agent":
    case "Task":
      return s("description") ? `Agent: ${s("description")}` : "Running an agent";
    case "TodoWrite":
      return "Updating the to-do list";
    default:
      return `Using ${name}`;
  }
}
var IN_APP_NOTE = [
  "You are running inside Conversations, a desktop app for Claude Code chats. The user talks to you in the app's chat window, not a terminal.",
  "In this app, typing /mcp in the chat opens a panel for this session's MCP servers: Sign in (it opens the server's sign-in page in the user's browser; for a claude.ai connector, its page on claude.ai), Reconnect, Turn on or off, and each server's tools. What the user does there applies to this session straight away.",
  "So when an MCP server needs a sign-in or has failed to connect, tell the user to type /mcp in this chat and use Sign in or Reconnect there; afterwards, search for its tools again. Never send them to a terminal or 'Open in CLI' for it: a terminal starts a separate copy of this chat, so a server connected there stays unavailable here.",
  "If you are told this session is non-interactive and that a sign-in needs /mcp in an interactive session, that means the terminal. Here, the /mcp panel does it."
].join("\n");
function systemPrompt(resuming) {
  return { type: "preset", preset: "claude_code", append: IN_APP_NOTE, snapshot: !resuming };
}
var SIGN_IN_WAIT_MS = 10 * 60 * 1e3;
function readQuestions(input) {
  const str3 = (v, max) => typeof v === "string" ? v.trim().slice(0, max) : "";
  const list = Array.isArray(input.questions) ? input.questions : [];
  const out = [];
  for (const q of list.slice(0, 4)) {
    const question = typeof q?.question === "string" && q.question.trim() && q.question.length <= 8e3 ? q.question : "";
    if (!question || out.some((x) => x.question === question)) continue;
    const options = (Array.isArray(q.options) ? q.options : []).slice(0, 8).map((o) => ({ label: str3(o?.label, 200), description: str3(o?.description, 600), preview: str3(o?.preview, 4e3) || null })).filter((o) => o.label);
    out.push({ question, header: str3(q.header, 40), multiSelect: q.multiSelect === true, options });
  }
  return out.length ? out : null;
}
var ChatSession = class extends EventEmitter4 {
  constructor(opts) {
    super();
    this.opts = opts;
    this.id = opts.resume ?? null;
    this.cwd = opts.cwd;
    this.status = {
      conversationId: this.id ?? "",
      state: "starting",
      activity: null,
      model: null,
      permissionMode: opts.permissionMode,
      contextPercent: null,
      queued: [],
      error: null,
      permission: null,
      streamingText: "",
      turnTokens: null
    };
  }
  opts;
  id;
  cwd;
  q = null;
  input = new InputQueue();
  pending = /* @__PURE__ */ new Map();
  permissionQueue = [];
  toolNames = /* @__PURE__ */ new Map();
  streamText = "";
  streamTimer = null;
  /**
   * Follow-ups typed while Claude works. Each goes to Claude Code only when the turn
   * before it ends, so Stop can still cancel them. A "!" command's record waits its
   * turn here too, so it lands in the transcript in the order you typed it.
   */
  followUps = [];
  /**
   * Claude Code reads a message sent while it works at its next step, as a terminal does
   * (it says so at the start); an older one only takes them at the end of a turn, so the
   * app keeps them until then.
   */
  live = false;
  /** Messages handed to Claude Code while it works, by id, until it has read them, or they're cancelled. */
  sentAhead = /* @__PURE__ */ new Map();
  /** Stopping now: messages cancelled meanwhile are handed back together, in the order you sent them. */
  stopping = false;
  /** You pressed Stop: the turn's end that follows reports the stop as a failure, which it isn't. */
  stopped = false;
  stoppedAt = 0;
  /** Shell records handed over that start no turn; each still reports a result, which is not a turn's end. */
  quietResults = 0;
  /**
   * Of those, the ones handed over before the message now running: Claude Code may
   * merge them into that message, and then they report no result of their own.
   */
  mergeable = 0;
  /** Tokens Claude has written this turn: finished API calls, and the one in progress. */
  turnDone = 0;
  msgTokens = 0;
  ended = false;
  agentRuns = new AgentTracker();
  /** Conversations this session was before (/clear moves it on): its agents' logs may be under them. */
  pastIds = [];
  lastActivity = Date.now();
  /** When this session last wrote to its transcript (for the single-writer check). */
  lastWriteAt = 0;
  /** Something has been handed to Claude Code (a message or a command's record). */
  used = false;
  status;
  get alive() {
    return !this.ended;
  }
  get busy() {
    return ["starting", "thinking", "running-tool", "writing", "waiting-approval"].includes(this.status.state);
  }
  /** Agents still at work, which end with this session even when Claude itself is idle. */
  get agentsRunning() {
    return this.agentRuns.running > 0;
  }
  /**
   * Claude Code said the plan's usage limit refused this turn (rate_limit_event "rejected", with
   * no extra usage to fall back on): the turn's error is then the plan's limit, not a passing 429.
   */
  planLimit = null;
  /** This chat's key with the built-in browser (its tab, its tool server address). */
  browserLink = null;
  set(patch) {
    this.status = { ...this.status, ...patch, conversationId: this.id ?? "" };
    this.touch();
    this.emit("status", this.status);
  }
  start(first, attachments = [], context) {
    this.send(first, attachments, context);
    this.open();
  }
  /** Starts Claude Code with a "!" command's record and no turn: it waits for your next message. */
  startShell(record) {
    this.handOverShell(record);
    this.set({ state: "idle", activity: null });
    this.open();
  }
  /** Starts Claude Code with nothing to say (for /mcp): its servers connect; it waits for your next message. */
  startIdle() {
    this.set({ state: "idle", activity: null });
    this.open();
  }
  open() {
    const env = { ...process.env, CLAUDE_SYNC_INCLUDE_HEADLESS: "1", CLAUDE_SYNC_IN_APP: "1" };
    delete env.ELECTRON_RUN_AS_NODE;
    try {
      fs22.mkdirSync(refsDir(), { recursive: true });
    } catch {
    }
    if (!this.browserLink?.url) {
      this.browserLink?.release();
      this.browserLink = registerChat(() => ({ model: this.status.model ?? this.opts.model ?? "", conversationId: this.id }));
    }
    const browserTools = this.browserLink.url;
    this.q = query({
      prompt: this.input,
      options: {
        cwd: this.cwd,
        resume: this.opts.resume,
        settingSources: ["user", "project", "local"],
        includePartialMessages: true,
        // A one-line status for each agent, for the agents bar.
        agentProgressSummaries: true,
        pathToClaudeCodeExecutable: this.opts.claudePath,
        permissionMode: this.opts.permissionMode,
        model: this.opts.model ?? void 0,
        effort: this.opts.effort ?? void 0,
        systemPrompt: systemPrompt(!!this.opts.resume),
        // Where the app saves the chats a message links to: read without asking.
        additionalDirectories: [refsDir()],
        // The built-in browser (Settings > Browser), and the same Claude in Chrome integration a
        // terminal session has (`claude --chrome`) unless you turned that off.
        ...browserTools ? { mcpServers: { [BROWSER_SERVER]: { type: "http", url: browserTools } } } : {},
        ...!browserTools || browserForModels.chromeForClaude ? { extraArgs: { chrome: null } } : {},
        env,
        canUseTool: (toolName, input, o) => this.askPermission(toolName, input, o),
        stderr: (data) => log("claude", data.trim().slice(0, 400))
      }
    });
    void this.pump();
  }
  /** What is waiting for Claude: messages it hasn't read yet, in the order you sent them. */
  queuedLabels() {
    const ahead = [...this.sentAhead.values()].filter((m) => !m.read).map((m) => m.text);
    return [...ahead, ...this.followUps.map(followLabel)];
  }
  /**
   * A message from the composer: sent now. While Claude works, Claude Code takes it and Claude
   * reads it at its next step; an older Claude Code gets it once the turn has ended.
   */
  send(text, attachments = [], context) {
    if (this.q && this.busy) {
      if (this.live && !this.followUps.length) return this.sendAhead({ text, attachments, context });
      this.followUps.push({ text, attachments, context });
      this.set({ queued: this.queuedLabels() });
      return;
    }
    this.flushRecords();
    this.handOver({ text, attachments, context });
  }
  /** A "!" command's record: written now, or after the turn in progress, without starting one. */
  appendShell(record, label) {
    if (this.q && this.busy) {
      this.followUps.push({ shell: record, label });
      this.set({ queued: this.queuedLabels() });
      return;
    }
    this.flushRecords();
    this.handOverShell(record);
  }
  /** Records still queued while no turn runs (a stopped turn that never reported its end): written now, in order. */
  flushRecords() {
    const records = this.followUps.filter((f) => "shell" in f);
    if (!records.length) return;
    this.followUps = this.followUps.filter((f) => !("shell" in f));
    for (const r of records) this.handOverShell(r.shell);
    this.set({ queued: this.queuedLabels() });
  }
  /** The command and its output, as the CLI's bash mode records them: in the transcript, for Claude's next turn. */
  handOverShell(record) {
    this.used = true;
    for (const content of record) {
      this.quietResults++;
      this.input.push({ type: "user", message: { role: "user", content }, parent_tool_use_id: null, shouldQuery: false, timestamp: (/* @__PURE__ */ new Date()).toISOString() });
    }
    this.lastWriteAt = Date.now();
    this.touch();
  }
  /** The next queued item once a turn is over: records go straight in, a message starts the next turn. */
  nextFollowUp() {
    for (let next = this.followUps.shift(); next; next = this.followUps.shift()) {
      if ("shell" in next) {
        this.handOverShell(next.shell);
        this.set({ queued: this.queuedLabels() });
        continue;
      }
      this.handOver(next);
      if (this.live) this.sendHeldAhead();
      return;
    }
  }
  /**
   * One message as Claude Code takes it: its images first, then the text. Marked as yours, so
   * one Claude reads in the middle of its work is taken as from you, not as text a tool returned.
   */
  userMessage(item, uuid) {
    const content = item.attachments.length || item.context ? [
      ...item.attachments.map((a) => ({ type: "image", source: { type: "base64", media_type: a.mediaType, data: a.data } })),
      { type: "text", text: item.text },
      ...item.context ? [{ type: "text", text: item.context }] : []
    ] : item.text;
    return { type: "user", message: { role: "user", content }, parent_tool_use_id: null, priority: "next", uuid, origin: { kind: "human" }, timestamp: (/* @__PURE__ */ new Date()).toISOString() };
  }
  /** A message for Claude while it works: Claude Code holds it, and Claude reads it at its next step. */
  sendAhead(item) {
    const uuid = randomUUID2();
    this.used = true;
    this.sentAhead.set(uuid, { ...item, read: false });
    this.input.push(this.userMessage(item, uuid));
    this.lastWriteAt = Date.now();
    this.set({ queued: this.queuedLabels() });
  }
  /** Claude Code turned out to read messages while it works: those held for the turn's end go now (up to a "!" record). */
  sendHeldAhead() {
    while (this.followUps.length && !("shell" in this.followUps[0])) this.sendAhead(this.followUps.shift());
  }
  /** What Claude Code says of a message sent while it worked. */
  lifecycle(m) {
    const ahead = m.command_uuid ? this.sentAhead.get(m.command_uuid) : void 0;
    if (!ahead || !m.command_uuid) return;
    if (m.state === "started") {
      ahead.read = true;
      if (!this.busy) {
        this.turnDone = 0;
        this.msgTokens = 0;
        this.mergeable = this.quietResults;
        this.stopped = false;
        this.planLimit = null;
        this.set({ state: "thinking", activity: null, error: null, turnTokens: null, queued: this.queuedLabels() });
      } else this.set({ queued: this.queuedLabels() });
    } else if (m.state === "completed" || m.state === "cancelled") {
      if (m.state === "cancelled" && !ahead.read) {
        if (this.stopping) {
          ahead.cancelled = true;
          return;
        }
        this.emit("returned", [{ text: ahead.text, attachments: ahead.attachments }]);
      }
      this.sentAhead.delete(m.command_uuid);
      this.set({ queued: this.queuedLabels() });
    }
  }
  /** Gives one message to Claude Code to start a turn with. */
  handOver(item) {
    this.used = true;
    const uuid = randomUUID2();
    const msg = this.userMessage(item, uuid);
    if (this.live) this.sentAhead.set(uuid, { ...item, read: false });
    this.turnDone = 0;
    this.msgTokens = 0;
    this.mergeable = this.quietResults;
    this.planLimit = null;
    this.set({ state: "thinking", activity: null, error: null, turnTokens: null, queued: this.queuedLabels() });
    this.input.push(msg);
  }
  /** The streamed copy of the reply, sent to the window at most STREAM_EMIT_MS apart. */
  queueStreamEmit() {
    if (this.streamTimer) return;
    this.streamTimer = setTimeout(() => {
      this.streamTimer = null;
      if (this.status.streamingText !== this.streamText) this.set({ streamingText: this.streamText });
    }, STREAM_EMIT_MS);
  }
  clearStream() {
    if (this.streamTimer) clearTimeout(this.streamTimer);
    this.streamTimer = null;
    this.streamText = "";
  }
  async pump() {
    try {
      for await (const m of this.q) this.handle(m);
      this.finish(null);
    } catch (e) {
      this.finish(e);
    }
  }
  finish(err) {
    if (this.ended) return;
    this.ended = true;
    this.clearStream();
    const lostRecords = this.followUps.filter((f) => "shell" in f).length;
    if (lostRecords) log("chat", `session ${this.id} ended with ${lostRecords} command record(s) not yet written`);
    const unread = [...[...this.sentAhead.values()].filter((m) => !m.read), ...this.followUps.filter((f) => !("shell" in f))].map(({ text, attachments }) => ({ text, attachments }));
    this.sentAhead.clear();
    this.followUps = [];
    for (const p of this.pending.values()) p.resolve({ behavior: "deny", message: "The session ended." });
    this.pending.clear();
    this.agentRuns.stopAll();
    const agents = this.agentRuns.list();
    if (err) {
      log("chat", `session ${this.id} ended with an error: ${err.message}`);
      this.set({ agents, state: "error", activity: null, permission: null, streamingText: "", queued: [], error: { ...errorFor(err.message), title: isAuthError(err.message) ? "Claude Code's sign-in has expired" : "Claude Code stopped" } });
    } else this.set({ agents, state: this.status.state === "error" ? "error" : "idle", activity: null, permission: null, streamingText: "", queued: [] });
    if (unread.length) this.emit("returned", unread);
    this.emit("ended");
  }
  handle(m) {
    this.touch();
    if (m.type === "command_lifecycle") return this.lifecycle(m);
    switch (m.type) {
      case "system":
        if (this.agentRuns.handle(m)) {
          this.set({ agents: this.agentRuns.list() });
          return;
        }
        if (m.subtype === "init") {
          const isNew = !this.id;
          const before = this.id;
          this.id = m.session_id;
          this.set({ model: m.model, permissionMode: m.permissionMode });
          const caps = m.capabilities;
          this.live = Array.isArray(caps) && caps.includes("msg_lifecycle_v1") && caps.includes("interrupt_cancel_queued_v1");
          if (this.live && this.busy) this.sendHeldAhead();
          if (isNew) this.emit("created", this.id);
          else if (before && before !== m.session_id) {
            this.pastIds.push(before);
            if (this.agentRuns.dropEnded()) this.set({ agents: this.agentRuns.list() });
            this.emit("rekeyed", before, m.session_id);
          }
        } else if (m.subtype === "commands_changed") {
          rememberCommands(this.cwd, toCommands(m.commands));
        } else if (m.subtype === "api_retry") {
          this.set({ activity: `Anthropic's API is busy \xB7 retrying (${m.attempt} of ${m.max_retries})` });
        } else if (m.subtype === "status" && m.permissionMode) {
          this.set({ permissionMode: m.permissionMode });
        }
        return;
      case "stream_event": {
        const ev = m.event;
        if (ev.type === "content_block_start") {
          const t = ev.content_block?.type;
          if (t === "thinking" || t === "redacted_thinking") this.set({ state: "thinking", activity: null });
          else if (t === "text") this.set({ state: "writing", activity: null });
          else if (t === "tool_use" && ev.content_block?.name) {
            this.toolNames.set(ev.content_block.id ?? "", ev.content_block.name);
            this.set({ state: "running-tool", activity: describeActivity(ev.content_block.name, {}) });
          }
        } else if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta" && ev.delta.text) {
          this.streamText += ev.delta.text;
          this.queueStreamEmit();
        } else if (ev.type === "message_start") {
          this.clearStream();
          this.turnDone += this.msgTokens;
          this.msgTokens = 0;
        } else if (ev.type === "message_delta") {
          const out = m.event.usage?.output_tokens;
          if (typeof out === "number") {
            this.msgTokens = out;
            this.set({ turnTokens: this.turnDone + this.msgTokens });
          }
        }
        return;
      }
      case "assistant": {
        this.lastWriteAt = Date.now();
        this.clearStream();
        if (this.status.streamingText) this.set({ streamingText: "" });
        if (m.context_usage?.percentage != null) this.set({ contextPercent: Math.round(m.context_usage.percentage) });
        if (m.error)
          this.set({
            error: m.error === "rate_limit" && this.planLimit ? limitCard(this.planLimit.resetsAt) : { title: assistantErrorTitle(m.error), body: assistantErrorBody(m.error), ...m.error === "authentication_failed" ? { kind: "auth" } : {} }
          });
        const blocks = m.message?.content ?? [];
        const tool = [...blocks].reverse().find((b) => b.type === "tool_use");
        if (tool?.name) this.set({ state: "running-tool", activity: describeActivity(tool.name, tool.input ?? {}) });
        return;
      }
      case "user":
        this.lastWriteAt = Date.now();
        return;
      case "result": {
        this.lastWriteAt = Date.now();
        if (this.quietResults > 0 && m.subtype === "success" && m.num_turns === 0) {
          this.quietResults--;
          if (this.mergeable > 0) this.mergeable--;
          return;
        }
        this.quietResults = Math.max(0, this.quietResults - this.mergeable);
        this.mergeable = 0;
        this.clearStream();
        if (this.agentRuns.turnEnded()) this.set({ agents: this.agentRuns.list() });
        const stopped = this.stopped && m.subtype === "error_during_execution" && Date.now() - this.stoppedAt < STOP_RESULT_MS;
        this.stopped = false;
        const apiError = m.subtype === "success" && m.is_error === true;
        if (apiError) {
          const text = String(m.result ?? "");
          const said = this.status.error;
          this.set({ state: "error", activity: null, streamingText: "", error: this.planLimit ? limitCard(this.planLimit.resetsAt) : said?.kind === "auth" ? said : errorFor(text) });
        } else if (m.subtype === "success" || stopped) this.set({ state: "idle", activity: null, streamingText: "" });
        else {
          const errors = "errors" in m && Array.isArray(m.errors) ? m.errors.map((x) => stripDiagnostics(String(x))).filter(Boolean).join(" ") : "";
          const said = this.status.error;
          this.set({ state: "error", activity: null, streamingText: "", error: said?.kind === "auth" ? said : errorFor(errors || (m.subtype === "error_during_execution" ? "" : m.subtype)) });
        }
        this.nextFollowUp();
        void this.refreshContext();
        return;
      }
      default:
        if (m.type === "rate_limit_event") {
          const info = m.rate_limit_info;
          if (info?.status === "rejected" && info.overageStatus !== "allowed" && info.overageStatus !== "allowed_warning") this.planLimit = { resetsAt: typeof info.resetsAt === "number" ? info.resetsAt : null };
        }
        return;
    }
  }
  async refreshContext() {
    try {
      const u = await this.q?.getContextUsage();
      if (u && typeof u.percentage === "number") this.set({ contextPercent: Math.round(u.percentage) });
    } catch {
    }
  }
  // ------------------------------------------------------------ permissions
  askPermission(toolName, input, o) {
    if (toolName.startsWith(`mcp__${BROWSER_SERVER}__`)) return this.askBrowser(toolName, input, o);
    const requestId = o.toolUseID || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const questions = toolName === "AskUserQuestion" ? readQuestions(input) : null;
    if (toolName === "AskUserQuestion" && !questions) {
      log("chat", "AskUserQuestion with no question the app can show");
      return Promise.resolve({ behavior: "deny", message: "The Conversations app couldn't show these questions. Ask them in plain text instead.", decisionClassification: "user_reject" });
    }
    if (questions) {
      const request2 = {
        requestId,
        conversationId: this.id ?? "",
        toolName,
        title: questions.length === 1 ? "Claude has a question" : `Claude has ${questions.length} questions`,
        context: [`in ${path23.basename(this.cwd)}`, this.opts.machine].join("  \xB7  "),
        body: questions[0].question.trim().slice(0, 1e3),
        consequence: null,
        destructive: false,
        allowAlways: false,
        createdAt: (/* @__PURE__ */ new Date()).toISOString(),
        questions
      };
      return new Promise((resolve) => {
        this.pending.set(requestId, { request: request2, input, suggestions: [], resolve });
        this.permissionQueue.push(requestId);
        o.signal.addEventListener("abort", () => this.respond(requestId, "deny", true));
        this.showNextPermission();
      });
    }
    const command = typeof input.command === "string" ? input.command : null;
    const verdict = classifyTool(toolName, input, this.cwd, { exists: (p) => fs22.existsSync(p) });
    const destructive = verdict.destructive || !!o.defaultToNo;
    const folder = path23.basename(this.cwd);
    const shell3 = SHELLS[toolName];
    const file4 = String(input.file_path ?? input.notebook_path ?? input.path ?? "");
    let title = o.title || `Allow ${o.displayName ?? toolName}?`;
    let what = o.displayName || toolName;
    let body = command;
    if (shell3) title = verdict.deletesFiles ? "Allow a command that permanently deletes files?" : verdict.destructive ? "Allow a command that can't be undone?" : destructive ? "Allow a risky command?" : "Allow Claude to run a command?";
    else if (toolName === "Read" || toolName === "NotebookRead") {
      title = `Allow Claude to read ${short(file4 || "a file")}?`;
      what = "Read file";
      body = file4 || null;
    } else if (toolName === "Grep" || toolName === "Glob") {
      title = `Allow Claude to search ${file4 ? short(file4) : "outside this folder"}?`;
      what = "Search";
      body = [String(input.pattern ?? ""), file4].filter(Boolean).join("\n") || null;
    } else if (toolName === "Write") {
      title = `Allow Claude to write ${short(file4 || "a file")}?`;
      what = "Write file";
      body = file4 || null;
    } else if (toolName === "Edit" || toolName === "MultiEdit" || toolName === "NotebookEdit") {
      title = `Allow Claude to edit ${short(file4 || "a file")}?`;
      what = "Edit file";
      body = file4 || null;
    } else if (toolName === "WebFetch") {
      const url = String(input.url ?? "");
      title = `Allow Claude to open ${url.replace(/^https?:\/\//, "").split("/")[0] || "a web page"}?`;
      what = "Web page";
      body = url || null;
    } else if (toolName.startsWith("mcp__")) {
      title = `Allow Claude to use ${serverName(toolName)}?`;
      what = serverName(toolName);
      body = `${toolName.split("__")[2] ?? toolName}
${JSON.stringify(input, null, 2).slice(0, 1200)}`;
    }
    const sentence = (t) => typeof t === "string" && /\s/.test(t.trim()) && t.trim().length > 12 && t.trim().length <= 300 ? t.trim() : null;
    const consequence = verdict.consequence ?? (verdict.destructive ? destructiveFallback(input.description) : sentence(input.description) ?? sentence(o.description) ?? (destructive ? "Check it carefully before allowing it." : null));
    const request = {
      requestId,
      conversationId: this.id ?? "",
      toolName,
      title,
      context: [shell3 ?? what, `in ${folder}`, this.opts.machine].join("  \xB7  "),
      body,
      consequence,
      destructive,
      allowAlways: !destructive && !o.suppressAlwaysAllowRule && !!o.suggestions?.length,
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    return new Promise((resolve) => {
      this.pending.set(requestId, { request, input, suggestions: o.suggestions ?? [], resolve });
      this.permissionQueue.push(requestId);
      o.signal.addEventListener("abort", () => this.respond(requestId, "deny", true));
      this.showNextPermission();
    });
  }
  /**
   * The built-in browser: looking (read, scroll, screenshot, back) needs no card; opening a page,
   * clicking, typing and pressing keys ask, in words (the site, the button's name), when the
   * permission mode asks. The tab's logo turns amber while the card waits.
   */
  async askBrowser(toolName, input, o) {
    const tool = toolName.split("__")[2] ?? "";
    if (["browser_read", "browser_scroll", "browser_screenshot", "browser_back"].includes(tool)) return { behavior: "allow", updatedInput: input };
    const key = this.browserLink?.key ?? "";
    const { host, target } = await browserHooks.describe(key, tool, input).catch(() => ({ host: null, target: null }));
    const where = host ? ` on ${host}` : " in the browser";
    const named = target ? ` "${target}"` : "";
    const title = tool === "browser_open" ? `Allow Claude to open ${host || "a web page"}?` : tool === "browser_click" ? `Allow Claude to click${named}${where}?` : tool === "browser_type" ? `Allow Claude to type into${named || " a field"}${where}?` : tool === "browser_press" ? `Allow Claude to press ${String(input.key ?? "a key")}${where}?` : `Allow Claude to use the browser${where}?`;
    const body = tool === "browser_open" ? String(input.url ?? "") : tool === "browser_type" ? String(input.text ?? "").slice(0, 1e3) : null;
    const requestId = o.toolUseID || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const request = {
      requestId,
      conversationId: this.id ?? "",
      toolName,
      title,
      context: ["Browser", `in ${path23.basename(this.cwd)}`, this.opts.machine].join("  \xB7  "),
      body: body || null,
      consequence: "It acts as you, signed in on your accounts.",
      destructive: false,
      allowAlways: !o.suppressAlwaysAllowRule && !!o.suggestions?.length,
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    browserHooks.waiting(key, true);
    return new Promise((resolve) => {
      const done = (r) => (browserHooks.waiting(key, false), resolve(r));
      this.pending.set(requestId, { request, input, suggestions: o.suggestions ?? [], resolve: done });
      this.permissionQueue.push(requestId);
      o.signal.addEventListener("abort", () => this.respond(requestId, "deny", true));
      this.showNextPermission();
    });
  }
  showNextPermission() {
    const next = this.permissionQueue.find((id) => this.pending.has(id));
    const p = next ? this.pending.get(next) : null;
    this.set({ permission: p?.request ?? null, state: p ? "waiting-approval" : this.status.state === "waiting-approval" ? "running-tool" : this.status.state });
    if (p) this.emit("permission", p.request);
  }
  pendingRequests() {
    return [...this.pending.values()].map((p) => p.request);
  }
  /**
   * Your answers to Claude's questions (question -> answer; several choices joined with ", "),
   * handed back as Claude Code's own question prompt does. Only questions on the card count.
   */
  answer(requestId, answers) {
    const p = this.pending.get(requestId);
    if (!p?.request.questions) return false;
    const given = {};
    const annotations = {};
    for (const q of p.request.questions) {
      const a = answers[q.question];
      if (typeof a !== "string" || !a.trim()) continue;
      given[q.question] = a.trim().slice(0, 4e3);
      const preview = q.options.find((o) => o.label === given[q.question])?.preview;
      if (preview) annotations[q.question] = { preview };
    }
    if (!Object.keys(given).length) return this.respond(requestId, "deny");
    this.pending.delete(requestId);
    this.permissionQueue = this.permissionQueue.filter((id) => id !== requestId);
    p.resolve({ behavior: "allow", updatedInput: { ...p.input, answers: given, ...Object.keys(annotations).length ? { annotations } : {} }, decisionClassification: "user_temporary" });
    this.showNextPermission();
    return true;
  }
  respond(requestId, answer, aborted = false) {
    const p = this.pending.get(requestId);
    if (!p) return false;
    if (p.request.questions) {
      this.pending.delete(requestId);
      this.permissionQueue = this.permissionQueue.filter((id) => id !== requestId);
      p.resolve({ behavior: "deny", message: aborted ? "Cancelled." : "The user chose not to answer in the Conversations app. Carry on with your best judgement, or ask in plain text.", decisionClassification: "user_reject" });
      this.showNextPermission();
      return true;
    }
    let decision = isDecision(answer) ? answer : "deny";
    if (decision === "allow-always" && (!p.request.allowAlways || p.request.destructive)) {
      log("chat", `"Always allow" was not offered for ${p.request.toolName}; treated as Deny`);
      decision = "deny";
    }
    this.pending.delete(requestId);
    this.permissionQueue = this.permissionQueue.filter((id) => id !== requestId);
    if (decision === "deny") p.resolve({ behavior: "deny", message: aborted ? "Cancelled." : "The user denied this in the Conversations app.", decisionClassification: "user_reject" });
    else
      p.resolve({
        behavior: "allow",
        updatedInput: p.input,
        updatedPermissions: decision === "allow-always" ? p.suggestions : void 0,
        decisionClassification: decision === "allow-always" ? "user_permanent" : "user_temporary"
      });
    this.showNextPermission();
    return true;
  }
  // ------------------------------------------------------------ controls
  async interrupt() {
    const held = this.followUps.filter((f) => !("shell" in f));
    this.followUps = this.followUps.filter((f) => "shell" in f);
    this.clearStream();
    this.stopping = true;
    if (this.busy) {
      this.stopped = true;
      this.stoppedAt = Date.now();
    }
    try {
      for (const [id, p] of [...this.pending.entries()]) this.respond(id, "deny", !!p.request.questions);
      const q = this.q;
      const receipt = this.live ? await q?.interrupt({ cancelQueued: true }) : await q?.interrupt();
      for (const uuid of receipt?.cancelled ?? []) {
        const a = this.sentAhead.get(uuid);
        if (a) a.cancelled = true;
      }
      this.set({ state: "idle", activity: null, streamingText: "" });
    } catch (e) {
      log("chat", `interrupt failed: ${e.message}`);
    } finally {
      this.stopping = false;
    }
    const back = [];
    for (const [uuid, a] of [...this.sentAhead]) {
      if (!a.cancelled) continue;
      this.sentAhead.delete(uuid);
      if (!a.read) back.push({ text: a.text, attachments: a.attachments });
    }
    back.push(...held.map(({ text, attachments }) => ({ text, attachments })));
    this.set({ queued: this.queuedLabels() });
    if (back.length) this.emit("returned", back);
  }
  /** What an agent handed back, for when its log can't be read or mustn't be shown as it is. */
  agentResult(agentId) {
    return this.agentRuns.result(agentId);
  }
  /** Stops one agent; Claude and the others carry on. */
  async stopAgent(agentId) {
    try {
      await this.q?.stopTask(agentId);
      return !!this.q;
    } catch (e) {
      const msg = e.message;
      log("chat", `stopping an agent failed: ${msg}`);
      if (/no (such )?task|not found|unknown task/i.test(msg) && this.agentRuns.forceStop(agentId)) {
        this.set({ agents: this.agentRuns.list() });
        return true;
      }
      return false;
    }
  }
  /** Waits (up to `ms`) until the command records handed over are in the transcript, before the session is closed. */
  async settle(ms = 3e3) {
    if (!this.busy) this.flushRecords();
    const t0 = Date.now();
    while (this.quietResults > 0 && !this.ended && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 50));
  }
  async setModel(model) {
    try {
      await this.q?.setModel(model);
      this.set({ model });
    } catch (e) {
      log("chat", `setModel failed: ${e.message}`);
    }
  }
  /** A new effort level for the rest of the session, as /effort sets it. */
  async setEffort(level) {
    try {
      await this.q?.applyFlagSettings({ effortLevel: level });
      this.opts.effort = level;
    } catch (e) {
      log("chat", `setEffort failed: ${e.message}`);
    }
  }
  async commands() {
    try {
      const list = toCommands(await this.q?.supportedCommands() ?? []);
      rememberCommands(this.cwd, list);
      return list;
    } catch {
      return [];
    }
  }
  async setPermissionMode(mode) {
    try {
      await this.q?.setPermissionMode(mode);
      this.set({ permissionMode: mode });
    } catch (e) {
      log("chat", `setPermissionMode failed: ${e.message}`);
    }
  }
  /** Marks the session used now (never shortening the hold an MCP sign-in put on it). */
  touch() {
    this.lastActivity = Math.max(this.lastActivity, Date.now());
  }
  /** The MCP servers this session has, as /mcp would list them. */
  async mcpStatus() {
    return toMcpInfo(await this.q?.mcpServerStatus() ?? []);
  }
  /** Reconnects one MCP server in this session (throws with Claude Code's reason when it can't). */
  async mcpReconnect(name) {
    this.touch();
    await this.q?.reconnectMcpServer(name);
  }
  /**
   * Starts an MCP server's sign-in, as /mcp's Authenticate does: the provider's sign-in
   * page (Claude Code waits on this PC for the browser to come back), or nothing to do.
   */
  async mcpSignIn(name) {
    const api = this.q;
    if (!api?.mcpAuthenticate) throw new Error("This Claude Code can't sign in to MCP servers from the app");
    const r = await api.mcpAuthenticate(name);
    this.lastActivity = Date.now() + SIGN_IN_WAIT_MS;
    return { url: typeof r?.authUrl === "string" ? r.authUrl : null, callbackExpected: r?.callbackExpected === true };
  }
  /** The address the browser ended on, when it couldn't hand the sign-in back by itself. */
  async mcpSignInCallback(name, url) {
    this.touch();
    const api = this.q;
    if (!api?.mcpSubmitOAuthCallbackUrl) throw new Error("This Claude Code can't take a sign-in address from the app");
    await api.mcpSubmitOAuthCallbackUrl(name, url);
  }
  /** Signs out of an MCP server (its saved sign-in goes), as /mcp's Clear authentication does. */
  async mcpSignOut(name) {
    this.touch();
    const api = this.q;
    if (!api?.mcpClearAuth) throw new Error("This Claude Code can't sign out of MCP servers from the app");
    await api.mcpClearAuth(name);
  }
  /** Turns one MCP server on or off, as /mcp enable and disable do. */
  async mcpToggle(name, enabled) {
    this.touch();
    await this.q?.toggleMcpServer(name, enabled);
  }
  async models() {
    try {
      const list = toChoices(await this.q?.supportedModels() ?? []);
      remember(list);
      return list;
    } catch {
      return [];
    }
  }
  close() {
    if (this.ended) return;
    this.browserLink?.release();
    this.input.close();
    try {
      this.q?.close();
    } catch {
    }
    this.finish(null);
  }
};
function assistantErrorTitle(e) {
  return {
    authentication_failed: "Claude Code's sign-in has expired",
    rate_limit: "You've reached your usage limit for now",
    overloaded: "Claude stopped before running anything",
    server_error: "Claude stopped before finishing",
    billing_error: "Claude Code can't bill this account"
  }[e] ?? "Claude stopped before finishing";
}
function assistantErrorBody(e) {
  return {
    authentication_failed: "Sign in again (or type /login), then press Retry. The conversation is saved up to here.",
    rate_limit: "The conversation is saved up to here. Try again when your limit resets.",
    overloaded: "Anthropic's API was overloaded and Claude Code's automatic retries ran out. The conversation is saved up to here.",
    server_error: "Anthropic's API returned an error. The conversation is saved up to here."
  }[e] ?? "The conversation is saved up to here.";
}
var isAuthError = (msg) => (
  // An MCP server's own sign-in is a different thing (the /mcp panel signs those in).
  !/\bmcp\b/i.test(msg) && /failed to authenticate|oauth (session|token)[^.]*(expired|revoked|invalid)|\bnot logged in\b|please run \/login|authentication_failed|invalid api key|\b401\b/i.test(msg)
);
var isLimitError = (msg) => /usage limit reached|hit your (usage )?limit|out of extra usage|usage limit will reset|limit will reset at/i.test(msg);
function limitCard(resetsAt) {
  const at = resetsAt ? new Date(resetsAt * 1e3) : null;
  const when = at ? ` It resets at ${at.toLocaleTimeString(void 0, { hour: "2-digit", minute: "2-digit", hour12: false })}${at.toDateString() === (/* @__PURE__ */ new Date()).toDateString() ? "" : ` on ${at.toLocaleDateString(void 0, { weekday: "short", day: "numeric", month: "short" })}`}.` : "";
  return { title: "Claude's usage limit is reached", body: `The conversation is saved up to here.${when}`, kind: "limit" };
}
function errorFor(msg) {
  if (isLimitError(msg)) return { title: "Claude's usage limit is reached", body: plainError(msg), kind: "limit" };
  if (isAuthError(msg)) return { title: "Claude Code's sign-in has expired", body: "Sign in again (or type /login), then press Retry. The conversation is saved up to here.", kind: "auth" };
  return { title: "Claude stopped before finishing", body: plainError(msg) };
}
var stripDiagnostics = (s) => s.replace(/\[[a-z_]+_diagnostic\][^\n]*/gi, "").trim();
function plainError(msg) {
  const m = stripDiagnostics(msg);
  if (!m) return "The conversation is saved up to here.";
  if (/ENOENT|not found|spawn/i.test(m)) return `Claude Code could not be started on this ${PC}. Check that it is installed, then try again.`;
  return `${m.slice(0, 280)}${m.length > 280 ? "\u2026" : ""} The conversation is saved up to here.`;
}

// src/main/chat/shell.ts
import crypto2 from "node:crypto";
import fs23 from "node:fs";
import os14 from "node:os";
import path24 from "node:path";
import { spawn as spawn8 } from "node:child_process";
var MAX_OUTPUT = 3e4;
var TIME_LIMIT_MS = 10 * 6e4;
var exists = (p) => {
  try {
    return !!p && fs23.statSync(p).isFile();
  } catch {
    return false;
  }
};
function findShell(env = process.env, platform = process.platform) {
  if (platform !== "win32") {
    const sh = env.SHELL && exists(env.SHELL) ? env.SHELL : "/bin/bash";
    return { file: sh, args: (c) => ["-c", c], name: "sh" };
  }
  const candidates = [];
  if (env.CLAUDE_CODE_GIT_BASH_PATH) candidates.push(env.CLAUDE_CODE_GIT_BASH_PATH);
  for (const dir of (env.PATH ?? env.Path ?? "").split(path24.delimiter)) {
    if (!dir) continue;
    if (exists(path24.join(dir, "git.exe"))) {
      candidates.push(path24.join(dir, "..", "bin", "bash.exe"), path24.join(dir, "bash.exe"));
    }
  }
  for (const root of [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA && path24.join(env.LOCALAPPDATA, "Programs")]) {
    if (root) candidates.push(path24.join(root, "Git", "bin", "bash.exe"));
  }
  const bash = candidates.map((c) => path24.resolve(c)).find(exists);
  if (bash) return { file: bash, args: (c) => ["-c", c], name: "bash" };
  const ps = path24.join(env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  if (exists(ps)) return { file: ps, args: (c) => ["-NoProfile", "-NonInteractive", "-Command", c], name: "powershell" };
  return null;
}
function clipOutput(s, max = MAX_OUTPUT) {
  if (s.length <= max) return s;
  const half = Math.floor(max / 2);
  return `${s.slice(0, half)}

\u2026 ${s.length - max} characters not kept \u2026

${s.slice(-half)}`;
}
var OutputKeeper = class {
  head = "";
  tail = "";
  total = 0;
  add(s) {
    this.total += s.length;
    const half = MAX_OUTPUT / 2 - 150;
    if (this.head.length < half) {
      const room = half - this.head.length;
      this.head += s.slice(0, room);
      s = s.slice(room);
    }
    if (s) this.tail = (this.tail + s).slice(-half);
  }
  /** What was kept, with the number of characters left out (clipOutput's wording). */
  text() {
    const dropped = this.total - this.head.length - this.tail.length;
    return dropped > 0 ? `${this.head}

\u2026 ${dropped} characters not kept \u2026

${this.tail}` : this.head + this.tail;
  }
};
var escapeXml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function shellMessages(command, r) {
  let stderr = clipOutput(r.stderr, MAX_OUTPUT - 200);
  if (r.stopped === "you") stderr += `${stderr && !stderr.endsWith("\n") ? "\n" : ""}Stopped in the Conversations app.`;
  if (r.stopped === "timeout") stderr += `${stderr && !stderr.endsWith("\n") ? "\n" : ""}Stopped after ${TIME_LIMIT_MS / 6e4} minutes.`;
  return [`<bash-input>${escapeXml(command)}</bash-input>`, `<bash-stdout>${escapeXml(clipOutput(r.stdout))}</bash-stdout><bash-stderr>${escapeXml(clipOutput(stderr))}</bash-stderr>`];
}
function runQuietly(file4, args) {
  return new Promise((resolve) => {
    try {
      const p = spawn8(file4, args, { windowsHide: true, stdio: "ignore" });
      const t = setTimeout(() => {
        p.kill();
        resolve();
      }, 5e3);
      p.on("error", () => {
        clearTimeout(t);
        resolve();
      });
      p.on("close", () => {
        clearTimeout(t);
        resolve();
      });
    } catch {
      resolve();
    }
  });
}
async function killTree2(child, bashGroup) {
  if (process.platform !== "win32") {
    try {
      if (child.pid) process.kill(-child.pid, "SIGTERM");
    } catch {
      if (child.exitCode === null) child.kill("SIGTERM");
    }
    return;
  }
  let msysPid = "";
  try {
    msysPid = bashGroup ? fs23.readFileSync(bashGroup.pidFile, "utf8").trim() : "";
  } catch {
  }
  if (bashGroup && /^\d+$/.test(msysPid)) {
    await runQuietly(bashGroup.bash, ["-c", `kill -TERM -- -${msysPid} 2>/dev/null; sleep 0.3; kill -KILL -- -${msysPid} 2>/dev/null; true`]);
  }
  if (child.pid && child.exitCode === null) await runQuietly("taskkill", ["/pid", String(child.pid), "/T", "/F"]);
}
function runShell(command, cwd, opts = {}) {
  const shell3 = opts.shell === void 0 ? findShell(opts.env) : opts.shell;
  if (!shell3) {
    return { done: Promise.resolve({ stdout: "", stderr: "No shell was found on this PC (Git for Windows provides the one Claude Code uses).", code: null, stopped: null }), stop: () => {
    } };
  }
  const env = { ...opts.env ?? process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  env.CHERE_INVOKING = "1";
  let stopped = null;
  let child;
  const bashGroup = shell3.name === "bash" && process.platform === "win32" ? { bash: shell3.file, pidFile: path24.join(os14.tmpdir(), `conversations-shell-${process.pid}-${crypto2.randomUUID()}.pid`) } : null;
  let args = shell3.args(command);
  if (bashGroup) {
    env.CONVERSATIONS_SHELL_COMMAND = command;
    const pidPath = bashGroup.pidFile.replace(/\\/g, "/").replace(/'/g, `'\\''`);
    args = ["-c", `echo $$ > '${pidPath}'; eval "$CONVERSATIONS_SHELL_COMMAND"`];
  }
  try {
    child = spawn8(shell3.file, args, { cwd, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32" });
  } catch (e) {
    return { done: Promise.resolve({ stdout: "", stderr: e.message, code: null, stopped: null }), stop: () => {
    } };
  }
  const out = new OutputKeeper();
  const err = new OutputKeeper();
  child.stdout?.setEncoding("utf8");
  child.stderr?.setEncoding("utf8");
  child.stdout?.on("data", (d) => out.add(d));
  child.stderr?.on("data", (d) => err.add(d));
  let finishNow = null;
  let settledFlag = false;
  const end = (why) => {
    stopped ??= why;
    void killTree2(child, bashGroup);
    setTimeout(() => finishNow?.(), 3e3).unref?.();
  };
  const timer = setTimeout(() => end("timeout"), opts.timeoutMs ?? TIME_LIMIT_MS);
  const done = new Promise((resolve) => {
    const finish2 = (code, extraErr = "") => {
      if (settledFlag) return;
      settledFlag = true;
      clearTimeout(timer);
      if (bashGroup) setTimeout(() => fs23.rm(bashGroup.pidFile, { force: true }, () => {
      }), 1e4).unref?.();
      const errText = err.text();
      resolve({ stdout: out.text(), stderr: extraErr ? `${errText}${errText && !errText.endsWith("\n") ? "\n" : ""}${extraErr}` : errText, code, stopped });
    };
    finishNow = () => {
      child.stdout?.destroy();
      child.stderr?.destroy();
      finish2(child.exitCode);
    };
    child.on("error", (e) => finish2(null, e.message));
    child.on("close", (code) => finish2(code));
    child.on("exit", () => setTimeout(() => finishNow?.(), 1500).unref?.());
  });
  return { done, stop: () => settledFlag ? void 0 : end("you") };
}
function sweepPidFiles(dir = os14.tmpdir(), olderThanMs = 6e4) {
  try {
    for (const name of fs23.readdirSync(dir)) {
      if (!/^conversations-shell-\d+-[0-9a-f-]{36}\.pid$/.test(name)) continue;
      const f = path24.join(dir, name);
      try {
        if (Date.now() - fs23.statSync(f).mtimeMs > olderThanMs) fs23.rmSync(f, { force: true });
      } catch {
      }
    }
  } catch {
  }
}

// src/main/codex/session.ts
import fs28 from "node:fs";
import os18 from "node:os";
import path28 from "node:path";
import { EventEmitter as EventEmitter7 } from "node:events";
import { randomUUID as randomUUID4 } from "node:crypto";

// src/main/codex/history.ts
import fs24 from "node:fs";
import { randomUUID as randomUUID3 } from "node:crypto";
function readEntries(file4) {
  let text;
  try {
    text = fs24.readFileSync(file4, "utf8");
  } catch {
    return [];
  }
  const out = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
    }
  }
  return out;
}
function lastUuid(entries) {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.uuid && !e.isSidechain && (e.type === "user" || e.type === "assistant" || e.type === "system")) return e.uuid;
  }
  return null;
}
var RESULT_MAX = 1500;
var HISTORY_MAX = 4e5;
var cut = (s, n) => s.length > n ? `${s.slice(0, n)}
[\u2026 ${s.length - n} more characters]` : s;
function resultText(c) {
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map((b) => b && typeof b === "object" && b.type === "text" ? String(b.text ?? "") : "[image]").join("\n");
  return "";
}
var isAppNote = (t) => t.startsWith("<referenced-chats>") || t.startsWith("<system-reminder>") || t.startsWith("<local-command") || t.startsWith("<command-");
function toTurns(entries) {
  const turns = [];
  const push = (role, text) => {
    if (!text.trim()) return;
    const last2 = turns[turns.length - 1];
    if (last2 && last2.role === role) last2.text += `

${text}`;
    else turns.push({ role, text });
  };
  for (const e of entries) {
    if (e.isSidechain || e.isMeta || e.type !== "user" && e.type !== "assistant") continue;
    const c = e.message?.content;
    if (e.type === "user") {
      if (typeof c === "string") {
        if (!isAppNote(c)) push("user", c);
        continue;
      }
      for (const b of Array.isArray(c) ? c : []) {
        if (b.type === "text" && typeof b.text === "string" && !isAppNote(b.text)) push("user", b.text);
        else if (b.type === "image") push("user", "[an image]");
        else if (b.type === "tool_result") push("assistant", `[Result${b.is_error ? ", failed" : ""}]
${cut(resultText(b.content), RESULT_MAX)}`);
      }
    } else {
      for (const b of Array.isArray(c) ? c : []) {
        if (b.type === "text" && typeof b.text === "string") push("assistant", b.text);
        else if (b.type === "tool_use") push("assistant", `[Used ${String(b.name)}]
${cut(JSON.stringify(b.input ?? {}), RESULT_MAX)}`);
      }
    }
  }
  return turns;
}
function toResponseItems(turns, max = HISTORY_MAX) {
  let total = 0;
  let from = turns.length;
  while (from > 0 && total + turns[from - 1].text.length <= max) total += turns[--from].text.length;
  let kept = turns.slice(from);
  if (!kept.length && turns.length) {
    const last2 = turns[turns.length - 1];
    from = turns.length - 1;
    kept = [{ role: last2.role, text: `[\u2026 its start left out to fit]
${last2.text.slice(-max)}` }];
  }
  const items = kept.map((t) => ({ type: "message", role: t.role, content: [{ type: t.role === "user" ? "input_text" : "output_text", text: t.text }] }));
  if (from > 0) items.unshift({ type: "message", role: "user", content: [{ type: "input_text", text: `[Conversations app: the first ${from} turns of this chat are left out to fit; what follows is the rest of it.]` }] });
  return items;
}
function historyFor(entries, seenUuid, threadId = null) {
  let from = 0;
  if (seenUuid) {
    const i = entries.findIndex((e) => e.uuid === seenUuid);
    if (i < 0) return toResponseItems(toTurns(entries));
    from = i + 1;
  }
  return toResponseItems(toTurns(entries.slice(from).filter((e) => !threadId || e.codex?.threadId !== threadId)));
}
var EntryWriter = class {
  constructor(ctx2, parent) {
    this.ctx = ctx2;
    this.parent = parent;
  }
  ctx;
  parent;
  get last() {
    return this.parent;
  }
  setModel(model) {
    this.ctx = { ...this.ctx, model };
  }
  base(type) {
    const uuid = randomUUID3();
    const e = {
      parentUuid: this.parent,
      isSidechain: false,
      type,
      uuid,
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      userType: "external",
      entrypoint: "conversations",
      cwd: this.ctx.cwd,
      sessionId: this.ctx.sessionId,
      version: this.ctx.version,
      codex: { threadId: this.ctx.threadId, model: this.ctx.model }
    };
    this.parent = uuid;
    return e;
  }
  /** Your message, with its images, as Claude Code records one. Not marked as Codex's: it is part of the chat whoever answers. */
  user(text, images = []) {
    const { codex: _, ...e } = this.base("user");
    const content = images.length ? [...images.map((a) => ({ type: "image", source: { type: "base64", media_type: a.mediaType, data: a.data } })), { type: "text", text }] : text;
    return { ...e, message: { role: "user", content }, promptSource: "typed", origin: { kind: "human" } };
  }
  assistantText(text) {
    return { ...this.base("assistant"), message: this.message([{ type: "text", text }], "end_turn") };
  }
  /** A step and its outcome: a tool_use, then the tool_result that answers it. */
  step(name, input, result, isError, toolUseResult) {
    const id = `toolu_codex_${randomUUID3().replace(/-/g, "").slice(0, 20)}`;
    const use = { ...this.base("assistant"), message: this.message([{ type: "tool_use", id, name, input }], "tool_use") };
    const res = {
      ...this.base("user"),
      message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: cut(result, 2e4), ...isError ? { is_error: true } : {} }] },
      ...toolUseResult ? { toolUseResult } : {}
    };
    return [use, res];
  }
  message(content, stop) {
    return { model: this.ctx.model, id: `msg_codex_${randomUUID3().replace(/-/g, "")}`, type: "message", role: "assistant", content, stop_reason: stop, stop_sequence: null };
  }
};
function appendEntries(file4, entries) {
  if (!entries.length) return;
  fs24.appendFileSync(file4, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
}
function patchFromDiff(diff) {
  const hunks = [];
  let cur = null;
  for (const line of diff.split("\n")) {
    if (line.startsWith("@@")) {
      cur = { lines: [] };
      hunks.push(cur);
    } else if (line.startsWith("---") || line.startsWith("+++") || line.startsWith("diff ") || line.startsWith("index ")) continue;
    else if (/^[+\- ]/.test(line)) {
      if (!cur) {
        cur = { lines: [] };
        hunks.push(cur);
      }
      cur.lines.push(line);
    }
  }
  return hunks;
}
function stepsFor(w, item) {
  switch (item.type) {
    case "commandExecution": {
      const status = String(item.status ?? "");
      const declined = status === "declined";
      const out = typeof item.aggregatedOutput === "string" ? item.aggregatedOutput : "";
      const code = typeof item.exitCode === "number" ? item.exitCode : null;
      const result = declined ? "The user declined this command." : `${out}${code !== null && code !== 0 ? `
[exit code ${code}]` : ""}` || "(no output)";
      return w.step("Bash", { command: unwrapShell(String(item.command ?? "")), description: "Ran by Codex" }, result, declined || code !== null && code !== 0);
    }
    case "fileChange": {
      const status = String(item.status ?? "");
      const failed = status === "failed" || status === "declined";
      const out = [];
      for (const c of Array.isArray(item.changes) ? item.changes : []) {
        const patch = patchFromDiff(c.diff ?? "");
        const name = c.kind?.type === "add" ? "Write" : "Edit";
        const input = name === "Write" ? { file_path: c.path, content: patch.flatMap((h) => h.lines.filter((l) => l.startsWith("+")).map((l) => l.slice(1))).join("\n") } : { file_path: c.path, diff: cut(c.diff ?? "", 2e4) };
        out.push(...w.step(name, input, failed ? `The change to ${c.path} was ${status}.` : `Changed ${c.path}`, failed, { type: c.kind?.type === "add" ? "create" : "update", filePath: c.path, structuredPatch: patch }));
      }
      return out;
    }
    case "mcpToolCall": {
      const server = String(item.server ?? "mcp").replace(/[^A-Za-z0-9_-]/g, "_");
      const tool = String(item.tool ?? "tool").replace(/[^A-Za-z0-9_-]/g, "_");
      const res = item.result;
      const err = item.error;
      return w.step(`mcp__${server}__${tool}`, item.arguments ?? {}, err?.message ?? resultText(res?.content) ?? "", !!err);
    }
    case "webSearch":
      return w.step("WebSearch", { query: String(item.query ?? "") }, "Searched the web.", false);
    default:
      return [];
  }
}
function unwrapShell(command) {
  const m = /^"?[^"]*?(?:powershell|pwsh|bash|zsh|sh|cmd)(?:\.exe)?"?\s+(?:-(?:Command|c|lc|NoProfile)\s+)+(?:'([\s\S]*)'|"([\s\S]*)"|([\s\S]*))$/i.exec(command.trim());
  return m ? (m[1] ?? m[2] ?? m[3] ?? command).trim() : command;
}

// src/main/codex/server.ts
import fs26 from "node:fs";
import os16 from "node:os";
import path26 from "node:path";
import { EventEmitter as EventEmitter6 } from "node:events";

// src/main/codex/rpc.ts
import { spawn as spawn9 } from "node:child_process";
import { EventEmitter as EventEmitter5 } from "node:events";
import readline from "node:readline";
var REQUEST_MS = 6e4;
var CodexRpcError = class extends Error {
  constructor(method, code, message) {
    super(message);
    this.method = method;
    this.code = code;
  }
  method;
  code;
};
var AppServer = class extends EventEmitter5 {
  child;
  nextId = 1;
  pending = /* @__PURE__ */ new Map();
  ended = false;
  ready;
  constructor(exe, env, cwd, args = ["app-server"]) {
    super();
    this.child = spawn9(exe, args, { env, cwd, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    const rl = readline.createInterface({ input: this.child.stdout });
    rl.on("line", (line) => this.onLine(line));
    this.child.stderr.on("data", (d) => {
      const s = String(d).replace(/\x1b\[[0-9;]*m/g, "").trim();
      if (s) log("codex", s.slice(0, 400));
    });
    this.child.on("error", (e) => this.end(e.message));
    this.child.on("exit", (code) => this.end(`Codex ended (code ${code})`));
    this.ready = this.request("initialize", { clientInfo: { name: "conversations", title: "Conversations", version: "1" }, capabilities: null }).then((r) => {
      this.notify("initialized", {});
      return r;
    });
    this.ready.catch(() => {
    });
  }
  get alive() {
    return !this.ended;
  }
  /** A request, answered with its result; rejected with CodexRpcError, or when Codex ends. */
  request(method, params, timeoutMs = REQUEST_MS) {
    if (this.ended) return Promise.reject(new Error("Codex isn't running"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = timeoutMs ? setTimeout(() => this.fail(id, new Error(`Codex didn't answer ${method}`)), timeoutMs) : null;
      this.pending.set(id, { resolve, reject, method, timer });
      this.write({ id, method, params });
    });
  }
  notify(method, params) {
    if (!this.ended) this.write({ method, params });
  }
  /** The answer to one of Codex's own requests. */
  respond(id, result) {
    if (!this.ended) this.write({ id, result });
  }
  respondError(id, message) {
    if (!this.ended) this.write({ id, error: { code: -32e3, message } });
  }
  close() {
    if (this.ended) return;
    try {
      this.child.stdin.end();
      this.child.kill();
    } catch {
    }
    this.end("closed");
  }
  write(o) {
    try {
      this.child.stdin.write(JSON.stringify(o) + "\n");
    } catch (e) {
      this.end(e.message);
    }
  }
  fail(id, e) {
    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);
    if (p.timer) clearTimeout(p.timer);
    p.reject(e);
  }
  onLine(line) {
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    if (m.method && m.id != null) {
      this.emit("request", m.id, m.method, m.params);
      return;
    }
    if (m.method) {
      this.emit("notification", m.method, m.params);
      return;
    }
    if (typeof m.id !== "number") return;
    const p = this.pending.get(m.id);
    if (!p) return;
    this.pending.delete(m.id);
    if (p.timer) clearTimeout(p.timer);
    if (m.error) p.reject(new CodexRpcError(p.method, m.error.code, m.error.message));
    else p.resolve(m.result);
  }
  end(why) {
    if (this.ended) return;
    this.ended = true;
    for (const [id, p] of this.pending) {
      if (p.timer) clearTimeout(p.timer);
      p.reject(new Error(why));
      this.pending.delete(id);
    }
    this.emit("exit", why);
  }
};

// src/main/codex/locate.ts
import fs25 from "node:fs";
import os15 from "node:os";
import path25 from "node:path";
import { execFileSync } from "node:child_process";
var isWin = process.platform === "win32";
var exeName = isWin ? "codex.exe" : "codex";
function vendorDirs() {
  const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
  const pkg = process.platform === "win32" ? `codex-win32-${process.arch}` : process.platform === "darwin" ? `codex-darwin-${process.arch}` : `codex-linux-${process.arch}`;
  const triple = process.platform === "win32" ? `${arch}-pc-windows-msvc` : process.platform === "darwin" ? `${arch}-apple-darwin` : `${arch}-unknown-linux-musl`;
  return [pkg, triple].length ? [path25.join("node_modules", "@openai", pkg, "vendor", triple, "bin", exeName), path25.join("vendor", triple, "bin", exeName)] : [];
}
function packageFolders(env = process.env) {
  const out = [];
  const home = env.USERPROFILE ?? env.HOME ?? os15.homedir();
  if (isWin) {
    const appData = env.APPDATA ?? path25.join(home, "AppData", "Roaming");
    const local = env.LOCALAPPDATA ?? path25.join(home, "AppData", "Local");
    out.push(path25.join(appData, "npm", "node_modules", "@openai", "codex"));
    out.push(path25.join(local, "Volta", "tools", "image", "packages", "@openai", "codex", "node_modules", "@openai", "codex"));
  } else {
    for (const prefix of ["/usr/local", "/opt/homebrew", path25.join(home, ".npm-global"), path25.join(home, ".volta", "tools", "image", "packages", "@openai", "codex")]) {
      out.push(path25.join(prefix, "lib", "node_modules", "@openai", "codex"));
    }
  }
  return out;
}
function programIn(folder) {
  for (const rel of vendorDirs()) {
    const p = path25.join(folder, rel);
    if (fs25.existsSync(p)) return p;
  }
  return null;
}
function onPath2(env) {
  for (const dir of (env.PATH ?? env.Path ?? "").split(path25.delimiter)) {
    if (!dir) continue;
    const p = path25.join(dir, exeName);
    if (fs25.existsSync(p)) return p;
  }
  return null;
}
var cached2 = null;
function codexInstall(fresh = false, env = process.env) {
  if (!fresh && cached2 && Date.now() - cached2.at < 6e4) return cached2.install;
  let found = env.CONVERSATIONS_CODEX && fs25.existsSync(env.CONVERSATIONS_CODEX) ? env.CONVERSATIONS_CODEX : null;
  for (const f of found ? [] : packageFolders(env)) {
    found = programIn(f);
    if (found) break;
  }
  found ??= onPath2(env);
  let version = null;
  if (found) {
    try {
      const out = execFileSync(found, ["--version"], { encoding: "utf8", timeout: 1e4, windowsHide: true });
      version = /(\d+\.\d+\.\d+)/.exec(out)?.[1] ?? null;
    } catch {
    }
  }
  const install = { path: found, version };
  cached2 = { at: Date.now(), install };
  return install;
}
function codexHomeFor(w) {
  return w.id === "main" ? null : path25.join(w.dataDir, "codex");
}

// src/main/codex/server.ts
var linksFile = () => path26.join(appDataDir(), "codex-threads.json");
function readLinks() {
  try {
    const v = JSON.parse(fs26.readFileSync(linksFile(), "utf8"));
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}
function linkFor(conversationId) {
  const l = readLinks()[conversationId];
  return l && typeof l.threadId === "string" ? l : null;
}
function saveLink(conversationId, link) {
  const all = readLinks();
  if (link) all[conversationId] = link;
  else delete all[conversationId];
  try {
    fs26.mkdirSync(path26.dirname(linksFile()), { recursive: true });
    fs26.writeFileSync(linksFile(), JSON.stringify(all));
  } catch (e) {
    log("codex", `couldn't save the thread links: ${e.message}`);
  }
}
var CodexHub = class extends EventEmitter6 {
  server = null;
  starting = null;
  threads = /* @__PURE__ */ new Map();
  /** The environment Codex runs with (its folder for this workspace). Set when the app starts. */
  env = process.env;
  /** Tests run a scripted stand-in instead of Codex. */
  command = null;
  /** While Codex is being installed nothing may start it (Windows would lock its program). */
  installing = false;
  /** The running server, started when needed. Rejects when Codex isn't installed or won't start. */
  get() {
    if (this.installing) return Promise.reject(new Error("Codex is being installed"));
    if (this.server?.alive) return Promise.resolve(this.server);
    if (this.starting) return this.starting;
    const exe = this.command?.exe ?? codexInstall().path;
    if (!exe) return Promise.reject(new Error("Codex isn't installed on this PC"));
    const env = { ...this.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const s = new AppServer(exe, env, os16.homedir(), this.command?.args);
    s.on("notification", (method, params) => this.onNote(method, params ?? {}));
    s.on("request", (id, method, params) => {
      const t = typeof params?.threadId === "string" ? this.threads.get(params.threadId) : void 0;
      if (t) t.onRequest(id, method, params);
      else s.respondError(id, "Nobody is there to answer this request");
    });
    s.on("exit", (why) => {
      log("codex", `app server ended: ${why}`);
      if (this.server === s) this.server = null;
      for (const t of this.threads.values()) t.onNote("app/exited", { why });
    });
    this.starting = s.ready.then(() => {
      this.server = s;
      return s;
    }).finally(() => {
      this.starting = null;
    });
    return this.starting;
  }
  onNote(method, params) {
    if (method === "account/rateLimits/updated") this.emit("rateLimits", params.rateLimits);
    if (method === "account/updated" || method === "account/login/completed") this.emit("account", params);
    const id = typeof params.threadId === "string" ? params.threadId : typeof params.thread?.id === "string" ? params.thread.id : null;
    if (id) this.threads.get(id)?.onNote(method, params);
  }
  /** The server running now, if any. */
  current() {
    return this.server?.alive ? this.server : null;
  }
  /** Threads chats have open (none while no Codex chat is working). */
  get openThreads() {
    return this.threads.size;
  }
  /** A chat listens to its thread's traffic. */
  attach(threadId, handlers2) {
    this.threads.set(threadId, handlers2);
  }
  detach(threadId) {
    this.threads.delete(threadId);
  }
  /** Ends the server (the app is quitting, or the workspace changed). */
  stop() {
    this.server?.close();
    this.server = null;
  }
};
var codexHub = new CodexHub();

// src/main/codex/models.ts
var MAX_AGE_MS2 = 6 * 60 * 60 * 1e3;
var cache2 = null;
var asking = null;
var EFFORTS = ["low", "medium", "high", "xhigh", "max"];
function modelLabel(displayName, id) {
  const m = /^gpt-([\d.]+)[-\s](\w+)$/i.exec(displayName.trim()) ?? /^gpt-([\d.]+)-(\w+)$/i.exec(id);
  return m ? `GPT-${m[1]} ${m[2][0].toUpperCase()}${m[2].slice(1).toLowerCase()}` : displayName || id;
}
function toChoices2(list) {
  return list.filter((m) => !m.hidden && (m.model || m.id)).map((m) => {
    const value = m.model || m.id;
    return {
      value,
      label: modelLabel(m.displayName ?? "", value),
      hint: m.description ?? "",
      current: true,
      company: "OpenAI",
      efforts: (m.supportedReasoningEfforts ?? []).map((e) => e.reasoningEffort).filter((e) => EFFORTS.includes(e))
    };
  });
}
function knownCodexModels() {
  if (codexInstall().path && (!cache2 || Date.now() - cache2.at > MAX_AGE_MS2)) void codexModels();
  return cache2?.models ?? [];
}
function codexModels() {
  if (cache2 && Date.now() - cache2.at < MAX_AGE_MS2) return Promise.resolve(cache2.models);
  asking ??= (async () => {
    try {
      const s = await codexHub.get();
      const r = await s.request("model/list", {});
      const models = toChoices2(r.data ?? []);
      if (models.length) cache2 = { at: Date.now(), models };
      return models;
    } catch (e) {
      log("codex", `model list: ${e.message}`);
      return cache2?.models ?? [];
    } finally {
      asking = null;
    }
  })();
  return asking;
}
function forgetCodexModels() {
  cache2 = null;
}
var isCodexModel = (model, known = cache2?.models ?? []) => !!model && (OPENAI_MODEL.test(model) || known.some((m) => m.value === model));
var OPENAI_MODEL = /^(gpt-|o\d|codex)/i;

// src/main/codex/mcp.ts
import fs27 from "node:fs";
import os17 from "node:os";
import path27 from "node:path";
var strings2 = (v) => Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
var stringMap = (v) => v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter((e) => typeof e[1] === "string")) : {};
function claudeConfigFile(env = process.env) {
  return env.CLAUDE_CONFIG_DIR ? path27.join(env.CLAUDE_CONFIG_DIR, ".claude.json") : path27.join(os17.homedir(), ".claude.json");
}
var MissingVar = class extends Error {
};
function expandVars(v, env = process.env) {
  return v.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_, name, fallback) => {
    const got = env[name];
    if (got !== void 0 && got !== "") return got;
    if (fallback !== void 0) return fallback;
    throw new MissingVar(name);
  });
}
var expandAll = (m, env) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, expandVars(v, env)]));
function windowsCommand(command, args, env = process.env, platform = process.platform, exists2 = fs27.existsSync) {
  if (platform !== "win32") return { command, args };
  if (/\.(exe|com)$/i.test(command)) return { command, args };
  if (path27.isAbsolute(command) && !/\.(cmd|bat)$/i.test(command)) return { command, args };
  const dirs = (env.PATH ?? env.Path ?? "").split(";").filter(Boolean);
  if (!/\.(cmd|bat)$/i.test(command) && dirs.some((d) => exists2(path27.join(d, `${command}.exe`)))) return { command, args };
  return { command: "cmd", args: ["/c", command, ...args] };
}
function toCodexServer(c, env = process.env, platform = process.platform) {
  const type = c.type ?? (c.url ? "http" : "stdio");
  if (type === "stdio" && typeof c.command === "string") {
    const run3 = windowsCommand(expandVars(c.command, env), strings2(c.args).map((a) => expandVars(a, env)), env, platform);
    const out = { command: run3.command, args: run3.args };
    const vars = expandAll(stringMap(c.env), env);
    if (Object.keys(vars).length) out.env = vars;
    return out;
  }
  if (type === "http" && typeof c.url === "string") {
    const out = { url: expandVars(c.url, env) };
    const headers = expandAll(stringMap(c.headers), env);
    if (Object.keys(headers).length) out.http_headers = headers;
    return out;
  }
  return null;
}
function projectRoot(cwd) {
  let dir = path27.resolve(cwd);
  for (let i = 0; i < 40; i++) {
    const dotgit = path27.join(dir, ".git");
    try {
      if (fs27.statSync(dotgit).isFile()) {
        const m = fs27.readFileSync(dotgit, "utf8").match(/^gitdir:\s*(.+?)\s*$/m);
        if (m) {
          const gitdir = path27.resolve(dir, m[1]);
          const commondir = path27.join(gitdir, "commondir");
          if (!fs27.existsSync(commondir)) return dir;
          return path27.dirname(path27.resolve(gitdir, fs27.readFileSync(commondir, "utf8").trim()));
        }
      }
      return dir;
    } catch {
    }
    const up = path27.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return path27.resolve(cwd);
}
var sameFolder = (a, b) => {
  const n = (p) => path27.resolve(p).replace(/\\/g, "/").replace(/\/+$/, "");
  return process.platform === "win32" ? n(a).toLowerCase() === n(b).toLowerCase() : n(a) === n(b);
};
function sharedServers(cwd, configFile = claudeConfigFile(), env = process.env) {
  let cfg = {};
  try {
    cfg = JSON.parse(fs27.readFileSync(configFile, "utf8"));
  } catch {
  }
  const root = projectRoot(cwd);
  const entries = Object.entries(cfg.projects ?? {});
  const project = (entries.find(([k]) => sameFolder(k, cwd)) ?? entries.find(([k]) => sameFolder(k, root)))?.[1];
  const readJson3 = (file4) => {
    try {
      return JSON.parse(fs27.readFileSync(file4, "utf8"));
    } catch {
      return null;
    }
  };
  const projectFile = readJson3(path27.join(cwd, ".mcp.json"))?.mcpServers ?? readJson3(path27.join(root, ".mcp.json"))?.mcpServers ?? {};
  const settings2 = [path27.join(root, ".claude", "settings.json"), path27.join(root, ".claude", "settings.local.json")].map(readJson3).filter(Boolean);
  const all3 = [project ?? {}, ...settings2];
  const allowAll = all3.some((a) => a.enableAllProjectMcpServers === true);
  const enabled = new Set(all3.flatMap((a) => a.enabledMcpjsonServers ?? []));
  const disabled = new Set(all3.flatMap((a) => a.disabledMcpjsonServers ?? []));
  const approved = Object.fromEntries(Object.entries(projectFile).filter(([n]) => !disabled.has(n) && (allowAll || enabled.has(n))));
  const all = { ...cfg.mcpServers ?? {}, ...approved, ...project?.mcpServers ?? {} };
  const off = new Set(project?.disabledMcpServers ?? []);
  const out = { servers: {}, claudeOnly: [] };
  for (const [name, c] of Object.entries(all)) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(name) || off.has(name)) continue;
    try {
      const s = toCodexServer(c ?? {}, env);
      if (s) out.servers[name] = s;
      else out.claudeOnly.push({ name, why: (c?.type ?? "") === "sse" ? "uses SSE, which Codex doesn't support" : "isn't a kind Codex can start" });
    } catch (e) {
      if (!(e instanceof MissingVar)) throw e;
      out.claudeOnly.push({ name, why: `needs \${${e.message}}, which isn't set for the app` });
    }
  }
  return out;
}
function withShared(rows, shared) {
  if (!shared) return rows;
  const have = new Set(rows.map((r) => r.name));
  const later = Object.entries(shared.servers).filter(([n]) => !have.has(n)).map(([name, s]) => ({ name, status: "pending", scope: "claude", toolCount: 0, error: "Connects with this chat's next message", transport: s.url ? "http" : "stdio", tools: [] }));
  const claudeOnly = shared.claudeOnly.filter((c) => !have.has(c.name)).map((c) => ({ name: c.name, status: "disabled", scope: "claude", toolCount: 0, error: `Claude only: it ${c.why}`, transport: null, tools: [] }));
  return [...rows, ...later, ...claudeOnly];
}
function codexOwnServers(codexHome) {
  try {
    const toml = fs27.readFileSync(path27.join(codexHome, "config.toml"), "utf8");
    const names = /* @__PURE__ */ new Set();
    for (const m of toml.matchAll(/^\s*\[?\s*mcp_servers\.(?:"([^"]+)"|([A-Za-z0-9_-]+))[\].]/gm)) names.add(m[1] ?? m[2]);
    const at = toml.search(/^\s*mcp_servers\s*=\s*\{/m);
    if (at >= 0) {
      let depth = 0;
      let key = "";
      for (let i = toml.indexOf("{", at); i < toml.length; i++) {
        const ch = toml[i];
        if (ch === "{") {
          if (depth === 1 && key.trim()) names.add(key.trim().replace(/\s*=$/, "").trim().replace(/^"|"$/g, ""));
          depth++;
          key = "";
        } else if (ch === "}") {
          if (--depth === 0) break;
        } else if (depth === 1) key = ch === "," ? "" : key + ch;
      }
    }
    return names;
  } catch {
    return /* @__PURE__ */ new Set();
  }
}
function withoutOwn(servers, own) {
  return Object.fromEntries(Object.entries(servers).filter(([n]) => !own.has(n)));
}
function toPanelRows(list) {
  return list.filter((s) => typeof s.name === "string").map((s) => {
    const tools = Object.values(s.tools ?? {}).filter((t) => !!t).map((t) => ({ name: String(t.name ?? ""), description: t.description ?? null }));
    const status = s.runtimeStatus === "authenticationRequired" || s.authStatus === "notLoggedIn" ? "needs-auth" : s.runtimeStatus === "failed" ? "failed" : s.runtimeStatus === "disabled" ? "disabled" : s.runtimeStatus === "starting" || s.runtimeStatus === "notStarted" ? "pending" : tools.length || s.runtimeStatus === "connected" ? "connected" : s.toolsError ? "failed" : "pending";
    return { name: s.name, status, scope: s.pluginId ? "plugin" : "codex", toolCount: tools.length, error: s.toolsError ?? null, transport: s.httpUrl || s.httpOrigin ? "http" : "stdio", tools };
  });
}

// src/main/codex/session.ts
var CODEX_NOTE = [
  "You are running inside Conversations, a desktop app for coding-agent chats, as one of the models the user can switch between in the same chat.",
  "Earlier parts of this conversation may have been answered by Claude (Anthropic's model, through Claude Code); they are part of this chat's history, and you carry on from them.",
  "The user talks to you in the app's chat window, not a terminal."
].join("\n");
function codexPolicy(mode) {
  switch (mode) {
    case "acceptEdits":
      return { approvalPolicy: "untrusted", sandbox: "workspace-write", approvalsReviewer: "user", autoAcceptEdits: true };
    case "auto":
      return { approvalPolicy: "on-request", sandbox: "workspace-write", approvalsReviewer: "auto_review", autoAcceptEdits: false };
    case "plan":
      return { approvalPolicy: "untrusted", sandbox: "read-only", approvalsReviewer: "user", autoAcceptEdits: false };
    default:
      return { approvalPolicy: "untrusted", sandbox: "workspace-write", approvalsReviewer: "user", autoAcceptEdits: false };
  }
}
function readInstructions(file4, home) {
  let text;
  try {
    text = fs28.readFileSync(file4, "utf8").trim();
  } catch {
    return "";
  }
  return text.split("\n").map((line) => {
    const m = /^@(\S+)\s*$/.exec(line.trim());
    if (!m) return line;
    const target = m[1].startsWith("~") ? path28.join(home, m[1].slice(1)) : path28.resolve(path28.dirname(file4), m[1]);
    try {
      return fs28.readFileSync(target, "utf8").trim().slice(0, 2e4);
    } catch {
      return line;
    }
  }).join("\n");
}
var codexSharing = { instructions: true, tools: true };
function sharedInstructions(cwd, home = os18.homedir()) {
  const parts = [];
  for (const [label, file4] of [
    ["Your instructions for every project (~/.claude/CLAUDE.md)", path28.join(process.env.CLAUDE_CONFIG_DIR ?? path28.join(home, ".claude"), "CLAUDE.md")],
    ["This project's instructions (CLAUDE.md)", path28.join(cwd, "CLAUDE.md")]
  ]) {
    const t = readInstructions(file4, home);
    if (t) parts.push(`## ${label}
${t.slice(0, 4e4)}`);
  }
  return parts.length ? `The user keeps these instructions for Claude Code; follow them too.

${parts.join("\n\n")}` : "";
}
var CodexChatSession = class extends EventEmitter7 {
  constructor(opts) {
    super();
    this.opts = opts;
    this.id = opts.resume ?? null;
    this.created = !!opts.resume;
    this.cwd = opts.cwd;
    this.model = opts.model ?? "";
    this.mode = opts.permissionMode;
    this.effort = opts.effort ?? null;
    this.file = opts.transcript ?? "";
    this.status = { conversationId: this.id ?? "", state: "idle", activity: null, model: this.model || null, permissionMode: this.mode, contextPercent: null, queued: [], error: null, permission: null, streamingText: "", turnTokens: null };
  }
  opts;
  engine = "codex";
  id;
  cwd;
  status;
  lastActivity = Date.now();
  lastWriteAt = 0;
  used = false;
  model;
  mode;
  effort;
  threadId = null;
  /** The server the thread is open on (a new one after a restart needs the thread opened again). */
  threadServer = null;
  turnId = null;
  /** Turns that have ended, so a late turn/start answer doesn't bring one back. */
  doneTurns = /* @__PURE__ */ new Set();
  starting = null;
  file;
  writer = null;
  ended = false;
  created = false;
  queue = [];
  pending = [];
  /** The files each file change in progress touches (from item/started), to judge its approval by. */
  changes = /* @__PURE__ */ new Map();
  streamText = "";
  get alive() {
    return !this.ended;
  }
  get busy() {
    return !!this.starting || !!this.turnId || ["starting", "thinking", "running-tool", "writing", "waiting-approval"].includes(this.status.state);
  }
  set(patch) {
    this.status = { ...this.status, ...patch, conversationId: this.id ?? "" };
    this.lastActivity = Date.now();
    this.emit("status", this.status);
  }
  start(first, attachments = [], context) {
    this.send(first, attachments, context);
  }
  send(text, attachments = [], context) {
    if (this.ended) return;
    if (this.busy) {
      this.queue.push({ text, attachments, context });
      this.set({ queued: this.queue.map((q) => q.text) });
      return;
    }
    void this.runTurn(text, attachments, context);
  }
  /** One message: Codex brought up to date, your message written to the transcript, the turn started. */
  async runTurn(text, attachments, context) {
    const token = { cancelled: false };
    this.starting = token;
    this.used = true;
    this.streamText = "";
    this.set({ state: "starting", activity: this.threadId ? null : "Starting Codex", error: null, streamingText: "", turnTokens: null });
    try {
      if (!this.id) {
        this.id = randomUUID4();
        this.file = path28.join(projectsDir(), encodeCwd(this.cwd), `${this.id}.jsonl`);
        fs28.mkdirSync(path28.dirname(this.file), { recursive: true });
      } else if (!this.file) this.file = path28.join(projectsDir(), encodeCwd(this.cwd), `${this.id}.jsonl`);
      const server = await codexHub.get();
      if (token.cancelled) return this.cancelledStart();
      await this.checkSignedIn(server);
      if (token.cancelled) return this.cancelledStart();
      const before = readEntries(this.file);
      let link = this.created ? linkFor(this.id) : null;
      if (link && link.seenUuid && !before.some((e) => e.uuid === link.seenUuid)) link = null;
      if (!link && this.threadId && this.threadServer === server) {
        link = { threadId: this.threadId, seenUuid: this.writer?.last ?? null };
      }
      await this.openThread(server, link);
      if (token.cancelled) return this.cancelledStart();
      const history = historyFor(before, link && link.threadId === this.threadId ? link.seenUuid : null, this.threadId);
      if (history.length) await server.request("thread/inject_items", { threadId: this.threadId, items: history }, 12e4);
      if (token.cancelled) return this.cancelledStart();
      this.writer = new EntryWriter({ sessionId: this.id, cwd: this.cwd, threadId: this.threadId, model: this.model, version: `codex ${codexInstall().version ?? ""}`.trim() }, lastUuid(before));
      this.write([this.writer.user(text, attachments)]);
      if (!this.created) {
        this.created = true;
        this.emit("created", this.id);
      }
      const input = [{ type: "text", text: context ? `${text}

${context}` : text, text_elements: [] }, ...attachments.map((a) => ({ type: "image", url: `data:${a.mediaType};base64,${a.data}` }))];
      this.set({ state: "thinking", activity: null });
      const r = await server.request("turn/start", { threadId: this.threadId, input, model: this.model || void 0, effort: this.effort ?? void 0, ...this.policy() });
      const turnId = r.turn?.id ?? null;
      saveLink(this.id, { threadId: this.threadId, seenUuid: this.writer.last });
      if (turnId && !this.doneTurns.has(turnId)) this.turnId = turnId;
      if (this.starting === token) this.starting = null;
      if (token.cancelled && this.turnId) void this.interruptTurn();
    } catch (e) {
      if (this.starting === token) this.starting = null;
      this.fail(e);
    }
  }
  /** A start that Stop called off before anything was written: back to idle, nothing sent; a message sent since goes now. */
  cancelledStart() {
    this.starting = null;
    this.set({ state: "idle", activity: null, permission: null, streamingText: "" });
    const next = this.queue.shift();
    if (next) {
      this.set({ queued: this.queue.map((q) => q.text) });
      void this.runTurn(next.text, next.attachments, next.context);
    }
  }
  async checkSignedIn(server) {
    if (signedIn2.get(server)) return;
    const r = await server.request("account/read", {}, 15e3).catch(() => ({ account: void 0 }));
    if (r.account === null) throw new NotSignedIn();
    if (r.account) signedIn2.set(server, true);
  }
  /** This turn's approval and sandbox settings, from the permission mode chosen now. */
  policy() {
    const p = codexPolicy(this.mode);
    const sandboxPolicy = p.sandbox === "read-only" ? { type: "readOnly", networkAccess: false } : { type: "workspaceWrite", writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false };
    return { approvalPolicy: p.approvalPolicy, approvalsReviewer: p.approvalsReviewer, sandboxPolicy };
  }
  /** The chat's thread on this server: resumed if it has one, otherwise a new one. */
  async openThread(server, link) {
    if (this.threadId && this.threadServer === server) return;
    this.threadId = null;
    const p = codexPolicy(this.mode);
    const settings2 = {
      model: this.model || void 0,
      cwd: this.cwd,
      approvalPolicy: p.approvalPolicy,
      approvalsReviewer: p.approvalsReviewer,
      sandbox: p.sandbox,
      developerInstructions: [CODEX_NOTE, codexSharing.instructions ? sharedInstructions(this.cwd) : ""].filter(Boolean).join("\n\n"),
      config: threadConfig(this.effort, { ...codexSharing.tools ? withoutOwn(sharedServers(this.cwd).servers, codexOwnServers(codexHub.env.CODEX_HOME ?? path28.join(os18.homedir(), ".codex"))) : {}, ...this.browserServer() })
    };
    if (link) {
      try {
        const r = await server.request("thread/resume", { threadId: link.threadId, excludeTurns: true, ...settings2 });
        this.threadId = r.thread?.id ?? link.threadId;
      } catch (e) {
        log("codex", `couldn't resume thread ${link.threadId}: ${e.message}; starting a new one`);
      }
    }
    if (!this.threadId) {
      const r = await server.request("thread/start", settings2);
      if (!r.thread?.id) throw new Error("Codex didn't start a thread");
      this.threadId = r.thread.id;
      if (this.id && this.created) saveLink(this.id, null);
    }
    this.threadServer = server;
    codexHub.attach(this.threadId, { onNote: (m, p2) => this.onNote(m, p2), onRequest: (id, m, p2) => this.onRequest(server, id, m, p2) });
  }
  write(entries) {
    if (!entries.length) return;
    try {
      appendEntries(this.file, entries);
      this.lastWriteAt = Date.now();
    } catch (e) {
      log("codex", `couldn't write to the transcript: ${e.message}`);
    }
  }
  // ------------------------------------------------------------ what Codex says
  onNote(method, params) {
    this.lastActivity = Date.now();
    const item = params.item ?? null;
    switch (method) {
      case "item/agentMessage/delta":
        this.streamText += String(params.delta ?? "");
        this.set({ state: "writing", activity: null, streamingText: this.streamText });
        return;
      case "item/started":
        if (!item) return;
        if (item.type === "commandExecution") this.set({ state: "running-tool", activity: describe(unwrapShell(String(item.command ?? ""))) });
        else if (item.type === "fileChange") {
          this.changes.set(String(item.id ?? ""), filesOf(item));
          this.set({ state: "running-tool", activity: "Editing files" });
        } else if (item.type === "mcpToolCall") this.set({ state: "running-tool", activity: `Using ${String(item.server ?? "a tool")}` });
        else if (item.type === "webSearch") this.set({ state: "running-tool", activity: "Searching the web" });
        else if (item.type === "reasoning") this.set({ state: "thinking", activity: null });
        return;
      case "item/completed": {
        if (item?.type === "fileChange") this.changes.delete(String(item.id ?? ""));
        if (!item || !this.writer) return;
        if (item.type === "agentMessage") {
          const text = String(item.text ?? "").trim();
          if (text) this.write([this.writer.assistantText(text)]);
          this.streamText = "";
          this.set({ streamingText: "" });
        } else this.write(stepsFor(this.writer, item));
        return;
      }
      case "thread/tokenUsage/updated": {
        const u = params.tokenUsage;
        const win = u?.modelContextWindow;
        if (u?.last?.inputTokens && win) this.set({ contextPercent: Math.min(100, Math.round(u.last.inputTokens / win * 100)) });
        return;
      }
      case "turn/completed":
        this.endTurn(params.turn ?? {});
        return;
      case "error": {
        const err = params.error ?? {};
        if (!params.willRetry) log("codex", `turn error: ${err.message ?? "unknown"}`);
        return;
      }
      case "app/exited":
        this.dropPending();
        if (this.threadId) codexHub.detach(this.threadId);
        this.threadId = null;
        this.threadServer = null;
        this.turnId = null;
        if (this.busy || this.starting) {
          this.starting = null;
          this.fail(new Error("Codex stopped"));
        }
        return;
    }
  }
  endTurn(turn) {
    if (turn.id) this.doneTurns.add(turn.id);
    this.answerPending("deny");
    if (this.id && this.threadId) saveLink(this.id, { threadId: this.threadId, seenUuid: this.writer?.last ?? null });
    this.turnId = null;
    this.streamText = "";
    if (turn.status === "failed") {
      const msg = turn.error?.message ?? "Codex couldn't finish this reply";
      const limit = limitError(msg);
      this.set({ state: "error", activity: null, permission: null, streamingText: "", error: limit ?? { title: "Codex stopped", body: msg } });
      if (limit) this.emit("limit", msg);
      this.returnQueue();
      return;
    }
    this.set({ state: "idle", activity: null, permission: null, streamingText: "", queued: this.queue.map((q) => q.text) });
    const next = this.queue.shift();
    if (next) {
      this.set({ queued: this.queue.map((q) => q.text) });
      void this.runTurn(next.text, next.attachments, next.context);
    }
  }
  returnQueue() {
    const returned = [...this.queue];
    this.queue = [];
    this.set({ queued: [] });
    if (returned.length) this.emit("returned", returned);
  }
  fail(e) {
    log("codex", `chat ${this.id} failed: ${e.message}`);
    this.turnId = null;
    this.dropPending();
    const notSignedIn = e instanceof NotSignedIn;
    const limit = limitError(e.message);
    this.set({
      state: "error",
      activity: null,
      permission: null,
      streamingText: "",
      error: notSignedIn ? { title: "Codex isn't signed in to ChatGPT", body: "Sign in under Settings > Accounts, then send your message again." } : limit ?? { title: /isn't installed/.test(e.message) ? "Codex isn't installed" : "Codex stopped", body: e.message }
    });
    if (limit) this.emit("limit", e.message);
    this.returnQueue();
    if (!this.created) {
      this.ended = true;
      this.emit("ended");
    }
  }
  // ------------------------------------------------------------ approvals
  onRequest(server, rpcId, method, params) {
    const folder = path28.basename(this.cwd);
    const who = this.model ? labelFor(this.model) : "Codex";
    const policy = codexPolicy(this.mode);
    let request = null;
    const base = { requestId: `codex-${String(params.threadId ?? this.threadId)}-${String(rpcId)}`, conversationId: this.id ?? "", createdAt: (/* @__PURE__ */ new Date()).toISOString() };
    if (method === "item/commandExecution/requestApproval") {
      const raw = Array.isArray(params.command) ? params.command.map(String).join(" ") : String(params.command ?? "");
      const command = unwrapShell(raw);
      const v = classifyCommand(command, this.cwd);
      const network = !!params.networkApprovalContext;
      request = {
        ...base,
        toolName: "Bash",
        title: v.deletesFiles ? "Allow a command that permanently deletes files?" : v.destructive ? "Allow a command that can't be undone?" : network ? `Let ${who} use the internet for this command?` : `Allow ${who} to run this command?`,
        context: [who, "command", `in ${folder}`, this.opts.machine].join("  \xB7  "),
        body: command || null,
        consequence: v.consequence ?? (typeof params.reason === "string" ? params.reason : null),
        destructive: v.destructive,
        allowAlways: !v.destructive
      };
    } else if (method === "item/fileChange/requestApproval") {
      const root = typeof params.grantRoot === "string" ? params.grantRoot : null;
      const files2 = this.changes.get(String(params.itemId ?? "")) ?? [];
      if (policy.autoAcceptEdits && !root && files2.length && files2.every((f) => insideFolder(f, this.cwd))) {
        server.respond(rpcId, decisionFor(method, "allow", params));
        return;
      }
      request = {
        ...base,
        toolName: "Edit",
        title: root ? `Let ${who} change files outside this project?` : `Allow ${who} to change files?`,
        context: [who, "edit", `in ${folder}`, this.opts.machine].join("  \xB7  "),
        body: root ?? (files2.length ? files2.join("\n") : null),
        consequence: typeof params.reason === "string" ? params.reason : null,
        destructive: false,
        // Writing outside the project is asked about each time.
        allowAlways: !root
      };
    } else if (method === "item/permissions/requestApproval") {
      const perms = params.permissions;
      request = {
        ...base,
        toolName: "Sandbox",
        title: perms?.network ? `Let ${who} use the internet?` : `Let ${who} work outside its sandbox?`,
        context: [who, `in ${folder}`, this.opts.machine].join("  \xB7  "),
        body: typeof params.reason === "string" ? params.reason : null,
        consequence: "Codex works in a sandbox that blocks the internet and files outside the project unless you allow it.",
        destructive: false,
        allowAlways: false
      };
    } else {
      server.respond(rpcId, denyFor(method));
      return;
    }
    this.pending.push({ rpcId, method, params, request, server });
    this.showNext();
  }
  showNext() {
    const next = this.pending[0]?.request ?? null;
    if (next) {
      this.set({ state: "waiting-approval", permission: next });
      this.emit("permission", next);
    } else this.set({ state: this.turnId || this.starting ? "thinking" : this.status.state === "waiting-approval" ? "idle" : this.status.state, permission: null });
  }
  /** Answers every request still waiting, on the server that asked (if it is still there). */
  answerPending(decision) {
    for (const p of this.pending) if (p.server.alive) p.server.respond(p.rpcId, decisionFor(p.method, decision, p.params));
    this.pending = [];
  }
  /** Forgets requests whose server has gone: never answered, never shown again. */
  dropPending() {
    this.pending = [];
    if (this.status.permission) this.set({ permission: null });
  }
  pendingRequests() {
    return this.pending.filter((p) => p.server.alive).map((p) => p.request);
  }
  respond(requestId, answer) {
    const i = this.pending.findIndex((p2) => p2.request.requestId === requestId);
    if (i < 0) return false;
    const [p] = this.pending.splice(i, 1);
    let decision = isDecision(answer) ? answer : "deny";
    if (decision === "allow-always" && !p.request.allowAlways) decision = "deny";
    if (p.server.alive) p.server.respond(p.rpcId, decisionFor(p.method, decision, p.params));
    this.showNext();
    return true;
  }
  // ------------------------------------------------------------ controls
  async interrupt() {
    if (this.starting) {
      this.starting.cancelled = true;
      this.set({ state: "idle", activity: null, permission: null, streamingText: "" });
    }
    this.returnQueue();
    this.answerPending("deny");
    if (!this.turnId) {
      if (!this.starting && this.busy) this.set({ state: "idle", activity: null, permission: null, streamingText: "" });
      return;
    }
    await this.interruptTurn();
  }
  async interruptTurn() {
    if (!this.threadId || !this.turnId || !this.threadServer?.alive) return;
    try {
      await this.threadServer.request("turn/interrupt", { threadId: this.threadId, turnId: this.turnId });
    } catch (e) {
      log("codex", `interrupt failed: ${e.message}`);
      this.set({ state: "idle", activity: null, permission: null, streamingText: "" });
    }
  }
  async setModel(model) {
    this.model = model;
    this.writer?.setModel(model);
    this.set({ model });
  }
  async setPermissionMode(mode) {
    this.mode = mode;
    this.set({ permissionMode: mode });
  }
  async setEffort(level) {
    this.effort = level;
  }
  async models() {
    return codexModels();
  }
  async settle() {
  }
  // ------------------------------------------------------------ the /mcp panel
  async mcpStatus() {
    const s = this.threadServer?.alive ? this.threadServer : await codexHub.get();
    const list = [];
    let cursor = null;
    for (let page = 0; page < 20; page++) {
      const r = await s.request("mcpServerStatus/list", { threadId: this.threadId ?? void 0, cursor }, 3e4);
      list.push(...r.data ?? []);
      cursor = r.nextCursor ?? null;
      if (!cursor) break;
    }
    return withShared(toPanelRows(list), codexSharing.tools ? sharedServers(this.cwd) : null);
  }
  /** Codex's own sign-in to a server (it keeps it): the page to open in the browser. */
  async mcpSignIn(name) {
    const s = this.threadServer?.alive ? this.threadServer : await codexHub.get();
    const r = await s.request("mcpServer/oauth/login", { name, threadId: this.threadId ?? void 0 }, 3e4);
    return { url: r.authorizationUrl ?? null, callbackExpected: false };
  }
  /** Codex has no switch per server: they are turned off where they are set up. */
  async mcpToggle(name, _on) {
    throw new Error(`Codex can't turn ${name} on or off for one chat. Change it where it is set up (Claude Code's settings, or Codex's config.toml), or turn off Settings > Chats > Connected tools.`);
  }
  async mcpReconnect(_name) {
    const s = this.threadServer?.alive ? this.threadServer : await codexHub.get();
    await s.request("config/mcpServer/reload", {}, 3e4);
  }
  /** The app's built-in browser, as this chat's own (its tab, its glowing logo). */
  browserLink = null;
  browserServer() {
    if (!this.browserLink?.url) {
      this.browserLink?.release();
      this.browserLink = registerChat(() => ({ model: this.model, conversationId: this.id ?? null }));
    }
    return this.browserLink.url ? { [BROWSER_SERVER]: { url: this.browserLink.url } } : {};
  }
  close() {
    if (this.ended) return;
    this.browserLink?.release();
    this.ended = true;
    if (this.starting) this.starting.cancelled = true;
    this.answerPending("deny");
    if (this.threadId) {
      codexHub.detach(this.threadId);
      if (this.threadServer?.alive) void this.threadServer.request("thread/unsubscribe", { threadId: this.threadId }).catch(() => {
      });
    }
    if (this.id && this.threadId && this.writer) saveLink(this.id, { threadId: this.threadId, seenUuid: this.writer.last });
    this.set({ state: this.status.state === "error" ? "error" : "idle", activity: null, permission: null, streamingText: "" });
    this.emit("ended");
  }
};
var signedIn2 = /* @__PURE__ */ new WeakMap();
codexHub.on("account", () => {
  for (const s of [codexHub.current()].filter((x) => !!x)) signedIn2.delete(s);
});
function filesOf(item) {
  const out = [];
  for (const c of Array.isArray(item.changes) ? item.changes : []) {
    if (typeof c.path === "string") out.push(c.path);
    if (typeof c.kind?.move_path === "string") out.push(c.kind.move_path);
  }
  return out;
}
function insideFolder(file4, folder) {
  const real = (p) => {
    let cur = p;
    const rest = [];
    for (; ; ) {
      try {
        return path28.join(fs28.realpathSync.native(cur), ...rest.reverse());
      } catch {
        const up = path28.dirname(cur);
        if (up === cur) return p;
        rest.push(path28.basename(cur));
        cur = up;
      }
    }
  };
  const root = real(path28.resolve(folder));
  const target = real(path28.resolve(folder, file4));
  const rel = path28.relative(root, target);
  return !!rel && !rel.startsWith("..") && !path28.isAbsolute(rel);
}
function threadConfig(effort, servers) {
  const c = {};
  if (effort) c.model_reasoning_effort = effort;
  if (Object.keys(servers).length) c.mcp_servers = servers;
  return Object.keys(c).length ? c : void 0;
}
var NotSignedIn = class extends Error {
  constructor() {
    super("Codex isn't signed in to ChatGPT");
  }
};
function describe(command) {
  const c = command.split("\n")[0];
  return c.length <= 40 ? `Running ${c}` : "Running a command";
}
function labelFor(model) {
  const m = /^gpt-([\d.]+)-(\w+)$/i.exec(model);
  if (m) return `GPT-${m[1]} ${m[2][0].toUpperCase()}${m[2].slice(1)}`;
  return model;
}
function limitError(message) {
  if (!/usage limit|hit your (usage )?limit|purchase more credits|limit resets/i.test(message)) return null;
  return { title: "ChatGPT's usage limit is reached", body: message, kind: "limit" };
}
function decisionFor(method, decision, params) {
  const allow = decision !== "deny";
  if (method === "item/permissions/requestApproval") return allow ? { permissions: params.permissions ?? {}, scope: decision === "allow-always" ? "session" : "turn" } : { permissions: {}, scope: "turn" };
  return { decision: allow ? decision === "allow-always" ? "acceptForSession" : "accept" : "decline" };
}
function denyFor(method) {
  if (method === "item/tool/requestUserInput") return { answers: {} };
  if (method === "mcpServer/elicitation/request") return { action: "decline", content: null, _meta: null };
  return decisionFor(method, "deny", {});
}

// src/main/chat/manager.ts
var OPEN_IN_TERMINAL = `This conversation is open in a terminal on this ${PC}. Carry on there, or close it first.`;
var STILL_STARTING = "Claude Code is still starting for this conversation. Send it again in a moment.";
var STOPPED_BEFORE_START = "Stopped before Claude Code started.";
var LIVE_MS2 = 2 * 60 * 1e3;
var IDLE_CLOSE_MS = 15 * 60 * 1e3;
var AGENT_SILENCE_MS = 2 * 60 * 60 * 1e3;
var UNUSED_CLOSE_MS = 2 * 60 * 1e3;
var NEW_CHAT_STARTING = "A new chat is already starting in this folder. Send it again in a moment.";
var SHELL_BUSY = "A command is already running in this conversation. Stop it or wait for it to finish.";
var SHELL_WHILE_WORKING = "Claude is working in this conversation. Run the command when it finishes, or press Stop first.";
var SWITCH_WHILE_WORKING = "This chat is still answering on the other company's model. Wait for it to finish, or press Stop, then send to switch.";
var SHELL_RUNNING = "A command is running in this conversation. Send your message when it finishes, or press Stop.";
var draftShellKey = (draftKey) => `shell:${draftKey.toLowerCase()}`;
var shellLabel = (command) => {
  const one = command.trim().split("\n")[0];
  return `! ${one.length > 60 ? `${one.slice(0, 59)}\u2026` : one}`;
};
var ChatManager = class extends EventEmitter8 {
  constructor(deps) {
    super();
    this.deps = deps;
    this.reaper = setInterval(() => {
      for (const [id, s] of this.sessions) {
        const quiet = Date.now() - s.lastActivity;
        if (!s.busy && (!s.agentsRunning || quiet > AGENT_SILENCE_MS) && quiet > (s.used === false ? UNUSED_CLOSE_MS : IDLE_CLOSE_MS)) {
          if (s.agentsRunning) log("chat", `closing ${id}: its agents have been silent for ${Math.round(quiet / 6e4)} min`);
          s.close();
          this.sessions.delete(id);
        }
      }
    }, 6e4);
    this.reaper.unref?.();
  }
  deps;
  sessions = /* @__PURE__ */ new Map();
  /** Conversations whose Claude Code is starting: registered before any await. */
  starting = /* @__PURE__ */ new Map();
  /**
   * New chats that have no conversation id yet (Claude Code gives one with its
   * first message, up to 60 s in): tracked under a draft id so Stop, release,
   * quit, approvals and the sync skip list all see them, and a second new chat
   * in the same folder waits.
   */
  drafts = /* @__PURE__ */ new Map();
  draftSeq = 0;
  /**
   * Sessions that have ended, for a while: their agents stay on screen, and what Claude Code
   * said of their reports (held back, or with a warning) and where their logs went still count.
   */
  closed = /* @__PURE__ */ new Map();
  /** When the app last wrote each conversation, kept after its session ends. */
  lastWrites = /* @__PURE__ */ new Map();
  /** /mcp looks in progress, by folder. */
  mcpProbes = /* @__PURE__ */ new Map();
  /** "!" commands running now, by conversation id (or a new chat's draft key). */
  shells = /* @__PURE__ */ new Map();
  reaper;
  /** Agents still at work in this chat (even with Claude itself idle). */
  agentsRunning(id) {
    return !!this.sessions.get(id)?.agentsRunning;
  }
  /** Chats something would be lost in if their Claude Code stopped now: running, or with agents at work. */
  workingIds() {
    const ids = this.runningIds();
    for (const [id, s] of this.sessions) if (s.alive && s.agentsRunning) ids.add(id);
    return ids;
  }
  isRunning(id) {
    if (this.starting.has(id) || this.shells.has(id)) return true;
    const s = this.sessions.get(id) ?? this.drafts.get(id)?.session;
    return !!s && s.alive && s.busy;
  }
  runningIds() {
    const busy = [...this.sessions].filter(([, s]) => s.alive && s.busy).map(([id]) => id);
    const draftsBusy = [...this.drafts].filter(([, d]) => d.session.alive && d.session.busy).map(([id]) => id);
    return /* @__PURE__ */ new Set([...busy, ...draftsBusy, ...this.starting.keys(), ...this.shells.keys()]);
  }
  /** Conversations the app has a Claude Code session for (running or idle), or is starting one for. Draft ids stand for new chats without an id yet. */
  openIds() {
    const alive = [...this.sessions].filter(([, s]) => s.alive).map(([id]) => id);
    const drafts = [...this.drafts].filter(([, d]) => d.session.alive).map(([id]) => id);
    return /* @__PURE__ */ new Set([...alive, ...drafts, ...this.starting.keys()]);
  }
  /** New chats that are starting (no conversation id yet) in this folder. */
  draftsIn(cwd) {
    const k = cwd.toLowerCase();
    return [...this.drafts].filter(([, d]) => d.session.alive && d.cwd.toLowerCase() === k).map(([id]) => id);
  }
  /** Is the app's own session for it alive (running or idle)? */
  isOpenInApp(id) {
    return this.starting.has(id) || !!this.sessions.get(id)?.alive || !!this.drafts.get(id)?.session.alive;
  }
  /** When the app's own session last wrote this conversation, or ended (0 if it never had one). */
  lastAppWriteAt(id) {
    return Math.max(this.lastWrites.get(id) ?? 0, this.sessions.get(id)?.lastWriteAt ?? 0);
  }
  status(id) {
    return this.shells.get(id)?.status ?? this.starting.get(id)?.status ?? this.sessions.get(id)?.status ?? this.drafts.get(id)?.session.status ?? null;
  }
  /**
   * "!" in the composer: runs the command in the conversation's folder now, then
   * writes it and its output into the conversation the way the CLI's bash mode
   * does. No turn starts; Claude sees it with your next message. A new chat
   * (no id) is started with the record.
   */
  async shell(args) {
    const claudePath = this.deps.claudePath();
    if (!claudePath) return { ok: false, err: `Chat needs Claude Code on this ${PC}` };
    const id = args.id;
    const key = id ?? draftShellKey(args.draftKey ?? args.cwd);
    const refuse = () => {
      if (this.shells.has(key)) return SHELL_BUSY;
      if (id && this.starting.has(id)) return STILL_STARTING;
      if (id && this.isRunning(id)) return SHELL_WHILE_WORKING;
      if (!id && (this.draftsIn(args.cwd).length || this.draftShellIn(args.cwd))) return NEW_CHAT_STARTING;
      return null;
    };
    const early = refuse();
    if (early) return { ok: false, err: early };
    if (id && await this.openInTerminal(id)) return { ok: false, err: OPEN_IN_TERMINAL };
    const late = refuse();
    if (late) return { ok: false, err: late };
    const live2 = id ? this.sessions.get(id) : void 0;
    const cwd = live2?.alive ? live2.cwd : args.cwd;
    const label = shellLabel(args.command);
    const base = live2?.alive ? live2.status : { conversationId: id ?? "", state: "idle", activity: null, model: null, permissionMode: args.permissionMode ?? "default", contextPercent: null, queued: [], error: null, permission: null, streamingText: "", turnTokens: null };
    const run3 = this.deps.runShell ? this.deps.runShell(args.command, cwd) : runShell(args.command, cwd);
    const entry = { run: run3, cwd: args.cwd, id, cancelled: null, status: { ...base, conversationId: id ?? "", state: "running-tool", activity: `Running ${label}`, error: null } };
    this.shells.set(key, entry);
    if (id) this.emit("status", entry.status);
    const ran = (err) => ({ ok: false, ran: true, err: `The command ran, but what it printed couldn't be added to the conversation: ${err}` });
    try {
      const r = await run3.done;
      if (entry.cancelled) return ran(entry.cancelled);
      const record = shellMessages(args.command, r);
      entry.status = { ...entry.status, activity: "Adding the output to the conversation" };
      if (id) this.emit("status", entry.status);
      const res = id ? await this.deliverShell(id, record, label, args, claudePath, entry) : await this.startNew({ ...args, text: "", shell: record }, claudePath);
      return res.ok ? res : ran(res.err ?? "Claude Code didn't start.");
    } finally {
      this.shells.delete(key);
      if (id) this.emit("status", this.status(id) ?? { ...base, state: "idle", activity: null });
    }
  }
  /** Writes a command's record into a conversation: the open session, one starting now, or one resumed for it. */
  async deliverShell(id, record, label, args, claudePath, entry) {
    const start = this.starting.get(id);
    if (start) await start.done;
    if (await this.openInTerminal(id)) return { ok: false, err: OPEN_IN_TERMINAL };
    if (entry.cancelled) return { ok: false, err: entry.cancelled };
    const s = this.sessions.get(id);
    if (s?.alive && s.appendShell) {
      s.appendShell(record, label);
      this.emit("owned", id, s.cwd);
      return { ok: true, conversationId: id };
    }
    if (this.starting.has(id)) return { ok: false, err: STILL_STARTING };
    return this.resume(id, { ...args, text: "", shell: record }, claudePath);
  }
  /** A command running for a new chat (no conversation yet) in this folder. */
  draftShellIn(cwd) {
    const k = cwd.toLowerCase();
    return [...this.shells.values()].some((e) => !e.id && e.cwd.toLowerCase() === k);
  }
  /**
   * The /mcp panel: the running session's servers when the chat is open in the app
   * (they can be reconnected there), otherwise what a chat in its folder would have.
   */
  async mcp(id, cwd, opts = {}, look) {
    const claudePath = this.deps.claudePath();
    if (!claudePath) throw new Error(`Claude Code isn't installed on this ${PC}`);
    let note;
    if (look?.noStart) {
      const s = id ? this.sessions.get(id) : void 0;
      return s?.alive && s.mcpStatus ? { live: true, servers: await s.mcpStatus() } : { live: false, servers: [], note: "This chat's Claude Code has stopped." };
    }
    if (id) {
      const live2 = await this.ensureLive(id, cwd, opts, claudePath);
      if (live2.s?.mcpStatus) return { live: true, servers: await this.settledStatus(live2.s, live2.fresh) };
      note = live2.err;
    }
    const k = cwd.toLowerCase();
    let p = this.mcpProbes.get(k);
    if (!p) {
      p = (this.deps.probeMcp ?? probeMcp)(claudePath, cwd).finally(() => this.mcpProbes.delete(k));
      this.mcpProbes.set(k, p);
    }
    return { live: false, servers: await p, note };
  }
  /** The chat's Claude Code, running: the one open now, one starting, or one started now with nothing to send. */
  async ensureLive(id, cwd, opts, claudePath) {
    const open2 = this.sessions.get(id);
    if (open2?.alive) return { s: open2 };
    const start = this.starting.get(id);
    if (start) await start.done;
    else {
      const r = await this.resume(id, { id, text: "", cwd, idle: true, model: opts.model ?? null, effort: opts.effort ?? null, permissionMode: opts.permissionMode ?? "default" }, claudePath);
      if (!r.ok) return { err: r.err === OPEN_IN_TERMINAL ? `This chat is open in a terminal on this ${PC}: use /mcp there, or close it first.` : r.err };
    }
    const s = this.sessions.get(id);
    return s?.alive ? { s, fresh: !start } : { err: "Claude Code didn't start for this chat." };
  }
  /** Right after a start most servers are still connecting: wait a little for them to settle. */
  async settledStatus(s, fresh, waitMs = 1e4) {
    let list = await s.mcpStatus();
    const t0 = Date.now();
    while (fresh && list.some((x) => x.status === "pending") && Date.now() - t0 < waitMs && s.alive) {
      await new Promise((r) => setTimeout(r, 500));
      list = await s.mcpStatus();
    }
    return list;
  }
  /**
   * Reconnect, enable or disable one MCP server in the chat's running session, or sign in
   * (the provider's page, to open in the browser), take the address a sign-in ended on, or
   * sign out.
   */
  async mcpAction(id, name, action, cwd = "", opts = {}, arg) {
    let s = this.sessions.get(id);
    if (!s?.alive) {
      const claudePath = this.deps.claudePath();
      if (!claudePath) return { ok: false, err: `Chat needs Claude Code on this ${PC}` };
      const live2 = await this.ensureLive(id, s?.cwd ?? cwd, opts, claudePath);
      if (!live2.s) return { ok: false, err: live2.err ?? "Claude Code didn't start for this chat." };
      s = live2.s;
    }
    if (!s.mcpReconnect || !s.mcpToggle || !s.mcpStatus) return { ok: false, err: "This chat's Claude Code can't change its servers." };
    try {
      if (action === "signin") {
        if (!s.mcpSignIn) return { ok: false, err: "This chat's Claude Code can't sign in to servers from the app." };
        const r = await s.mcpSignIn(name);
        return { ok: true, url: r.url, callbackExpected: r.callbackExpected, servers: await s.mcpStatus() };
      }
      if (action === "callback") {
        if (!s.mcpSignInCallback || !arg) return { ok: false, err: "There's no address to finish the sign-in with." };
        await s.mcpSignInCallback(name, arg);
        return { ok: true, servers: await s.mcpStatus() };
      }
      if (action === "signout") {
        if (!s.mcpSignOut) return { ok: false, err: "This chat's Claude Code can't sign out of servers from the app." };
        await s.mcpSignOut(name);
        return { ok: true, servers: await s.mcpStatus() };
      }
      if (action === "reconnect") await s.mcpReconnect(name);
      else await s.mcpToggle(name, action === "enable");
      return { ok: true, servers: await s.mcpStatus() };
    } catch (e) {
      const why = e.message.replace(/\s+/g, " ").trim().slice(0, 300);
      const doing = { reconnect: "reconnect", enable: "turn on", disable: "turn off", signin: "sign in to", callback: "finish signing in to", signout: "sign out of" };
      return { ok: false, err: why || `Couldn't ${doing[action]} ${name}`, servers: await s.mcpStatus().catch(() => void 0) };
    }
  }
  /** Stop for a command running in a new chat, which has no conversation id to stop by. */
  stopDraftShell(draftKey) {
    this.shells.get(draftShellKey(draftKey))?.run.stop();
  }
  pendingPermissions() {
    return [...this.sessions.values(), ...[...this.drafts.values()].map((d) => d.session)].flatMap((s) => s.pendingRequests());
  }
  /** Is a Claude Code terminal on this PC using it (not this app)? */
  async openInTerminal(id) {
    try {
      const fromRegistry = this.deps.terminalHas ? await this.deps.terminalHas(id) : null;
      if (fromRegistry !== null) return fromRegistry;
    } catch (e) {
      log("chat", `session registry unreadable: ${e.message}`);
    }
    const p = this.deps.localTranscript(id);
    if (!p) return false;
    try {
      const mtime = fs29.statSync(p).mtimeMs;
      const ours = Math.max(this.sessions.get(id)?.lastWriteAt ?? 0, this.ownWrites.get(id) ?? 0);
      return Date.now() - mtime < LIVE_MS2 && mtime > ours + 3e3;
    } catch {
      return false;
    }
  }
  /** When each conversation was last written by a session of this app that has since closed (a switch of engine). */
  ownWrites = /* @__PURE__ */ new Map();
  async send(args) {
    const claudePath = this.deps.claudePath();
    if (!claudePath) return { ok: false, err: `Chat needs Claude Code on this ${PC}` };
    if (!args.id) return this.startNew(args, claudePath);
    const id = args.id;
    if (this.shells.has(id)) return { ok: false, err: SHELL_RUNNING };
    if (this.starting.has(id)) return { ok: false, err: STILL_STARTING };
    const live2 = this.sessions.get(id);
    if (live2?.alive && args.model && engineOf(live2) !== engineFor(args.model)) {
      if (live2.busy) return { ok: false, err: SWITCH_WHILE_WORKING };
      await live2.settle?.();
      this.ownWrites.set(id, live2.lastWriteAt);
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1e4);
        live2.once("ended", () => {
          clearTimeout(timer);
          resolve();
        });
        live2.close();
      });
      const file4 = this.deps.localTranscript(id);
      if (file4) await waitQuiet(file4);
      this.ownWrites.set(id, Math.max(this.ownWrites.get(id) ?? 0, live2.lastWriteAt, Date.now()));
      if (this.sessions.get(id) === live2) this.sessions.delete(id);
      log("chat", `${id} switches to ${engineFor(args.model) === "codex" ? "Codex" : "Claude Code"} (${args.model})`);
    }
    if (this.sessions.get(id)?.alive) {
      if (await this.openInTerminal(id)) return { ok: false, err: OPEN_IN_TERMINAL };
      const s = this.sessions.get(id);
      if (s?.alive) {
        s.send(args.text, args.attachments ?? [], args.context);
        this.emit("owned", id, s.cwd);
        return { ok: true, conversationId: id };
      }
    }
    return this.resume(id, args, claudePath);
  }
  resume(id, args, claudePath) {
    if (this.starting.has(id)) return Promise.resolve({ ok: false, err: STILL_STARTING });
    if (this.sessions.get(id)?.alive) return this.send(args);
    const start = {
      status: {
        conversationId: id,
        state: "starting",
        activity: "Starting Claude Code",
        model: null,
        permissionMode: args.permissionMode ?? "default",
        contextPercent: null,
        queued: [],
        error: null,
        permission: null,
        streamingText: "",
        turnTokens: null
      },
      cancelled: false,
      done: Promise.resolve({ ok: false })
    };
    this.starting.set(id, start);
    this.emit("status", start.status);
    start.done = this.runStart(id, args, claudePath, start);
    return start.done;
  }
  async runStart(id, args, claudePath, start) {
    let started = false;
    try {
      if (await this.openInTerminal(id)) return { ok: false, err: OPEN_IN_TERMINAL };
      if (start.cancelled) return { ok: false, err: STOPPED_BEFORE_START };
      let cwd = args.cwd;
      try {
        const prep = await this.deps.syncBeforeResume(id, args.cwd);
        if (prep?.refuse) return { ok: false, err: prep.refuse };
        if (prep?.cwd) cwd = prep.cwd;
      } catch (e) {
        log("chat", `sync before resume failed: ${e.message}`);
      }
      if (start.cancelled) return { ok: false, err: STOPPED_BEFORE_START };
      if (await this.openInTerminal(id)) return { ok: false, err: OPEN_IN_TERMINAL };
      if (start.cancelled) return { ok: false, err: STOPPED_BEFORE_START };
      const s = this.create({ resume: id, cwd, claudePath, machine: this.deps.machine(), model: args.model ?? null, permissionMode: args.permissionMode ?? "default", effort: args.effort ?? null });
      this.attach(s);
      this.sessions.set(id, s);
      this.starting.delete(id);
      if (args.shell && s.startShell) s.startShell(args.shell);
      else if (args.idle) s.startIdle?.();
      else s.start(args.text, args.attachments ?? [], args.context);
      started = true;
      if (!args.idle) this.emit("owned", id, cwd);
      return { ok: true, conversationId: id };
    } finally {
      if (!started) {
        if (this.starting.get(id) === start) this.starting.delete(id);
        this.emit("status", { ...start.status, state: "idle", activity: null });
        this.emit("changed");
        this.emit("closed", id);
      }
    }
  }
  async startNew(args, claudePath) {
    if (this.draftsIn(args.cwd).length || !args.shell && this.draftShellIn(args.cwd)) return { ok: false, err: NEW_CHAT_STARTING };
    const draftId = `draft:${++this.draftSeq}`;
    const s = this.create({ cwd: args.cwd, claudePath, machine: this.deps.machine(), model: args.model ?? null, permissionMode: args.permissionMode ?? "default", effort: args.effort ?? null });
    this.drafts.set(draftId, { session: s, cwd: args.cwd });
    this.attach(s);
    if (args.shell && s.startShell) s.startShell(args.shell);
    else s.start(args.text, args.attachments ?? [], args.context);
    const id = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 6e4);
      s.once("created", (newId) => {
        clearTimeout(timer);
        resolve(newId);
      });
      s.once("ended", () => {
        clearTimeout(timer);
        resolve(s.id);
      });
    });
    this.drafts.delete(draftId);
    if (!id || !s.alive) {
      s.close();
      return { ok: false, err: s.status.error?.body ?? "Claude Code didn't start" };
    }
    this.sessions.set(id, s);
    this.emit("created", id, args.cwd);
    this.emit("owned", id, args.cwd);
    return { ok: true, conversationId: id };
  }
  /** The session behind a conversation id or a draft id. */
  sessionFor(id) {
    return this.sessions.get(id) ?? this.drafts.get(id)?.session;
  }
  create(opts) {
    if (this.deps.createSession) return this.deps.createSession(opts);
    if (engineFor(opts.model) === "codex") return new CodexChatSession({ ...opts, transcript: opts.resume ? this.deps.localTranscript(opts.resume) ?? path29.join(projectsDir(), encodeCwd(opts.cwd), `${opts.resume}.jsonl`) : void 0 });
    return new ChatSession(opts);
  }
  attach(s) {
    let limited = false;
    s.on("status", (st) => {
      const atLimit = st.state === "error" && st.error?.kind === "limit";
      if (atLimit && !limited && st.conversationId) this.emit("limit", st.conversationId, st.model, st.permissionMode, s.cwd);
      limited = atLimit;
      const sh = st.conversationId ? this.shells.get(st.conversationId) : void 0;
      if (sh) {
        sh.status = { ...st, state: "running-tool", activity: sh.status.activity, error: null };
        this.emit("status", sh.status);
      } else this.emit("status", st);
    });
    s.on("permission", (p) => this.emit("permission", p));
    s.on("returned", (items) => {
      if (s.id) this.emit("returned", s.id, items);
      else log("chat", `${items.length} unread message(s) of a new chat couldn't be handed back: it has no id yet`);
    });
    s.on("rekeyed", (before, after) => {
      if (this.sessions.get(before) === s) {
        this.sessions.delete(before);
        this.sessions.set(after, s);
      }
      this.lastWrites.set(before, Date.now());
      this.emit("owned", after, s.cwd);
      this.emit("rekeyed", before, after);
      this.emit("changed");
    });
    s.on("ended", () => {
      if (s.id) this.lastWrites.set(s.id, Math.max(s.lastWriteAt, Date.now()));
      if (s.id) {
        this.closed.delete(s.id);
        this.closed.set(s.id, s);
        for (const k of this.closed.keys()) if (this.closed.size > 20) this.closed.delete(k);
      }
      if (s.id && this.sessions.get(s.id) === s && s.status.state !== "error") this.sessions.delete(s.id);
      this.emit("changed");
      if (s.id) this.emit("closed", s.id);
    });
  }
  /** Calls off a start in flight and waits until it has given up. */
  async cancelStart(id) {
    const start = this.starting.get(id);
    if (!start) return false;
    start.cancelled = true;
    await start.done;
    return true;
  }
  /** Stop: interrupts Claude, or calls off a start that hasn't reached Claude Code yet. A new chat without an id yet is closed. */
  async stop(id) {
    const sh = this.shells.get(id);
    if (sh) {
      sh.run.stop();
      return;
    }
    if (await this.cancelStart(id)) return;
    const draft = this.drafts.get(id);
    if (draft) {
      draft.session.close();
      return;
    }
    const s = this.sessions.get(id);
    if (!s) return;
    await s.interrupt();
  }
  /**
   * Ends the app's session entirely (Open in CLI hands the conversation over;
   * delete needs no writer). A start in flight is called off first, so when this
   * returns the app has no session for it and won't start one.
   */
  async release(id, opts = {}) {
    const sh = this.shells.get(id);
    if (sh) {
      sh.cancelled = "it was opened in a terminal, so the command was stopped.";
      sh.run.stop();
      await sh.run.done.catch(() => {
      });
    }
    await this.cancelStart(id);
    if (opts.onlyIdle && this.isRunning(id)) return;
    const s = this.sessionFor(id);
    if (!s) return;
    if (s.busy) await s.interrupt();
    await s.settle?.();
    s.close();
    this.sessions.delete(id);
    this.drafts.delete(id);
  }
  /** Ends every session that isn't working on something (after a sign-in: they start again with it). */
  async releaseIdle() {
    for (const [id, s] of [...this.sessions]) if (!this.isRunning(id) && !s.agentsRunning) await this.release(id, { onlyIdle: true });
  }
  /** What one of a chat's agents was asked, has done and found. */
  async agentDetail(id, agentId) {
    const s = this.sessions.get(id) ?? this.closed.get(id);
    const parts = [];
    for (const x of [...s?.pastIds ?? [], id]) {
      for (const t of [this.deps.localTranscript(x), s ? path29.join(projectsDir(), encodeCwd(s.cwd), `${x}.jsonl`) : null]) {
        const d2 = t ? await readAgentLog(agentLogFile(t, agentId)) : null;
        if (d2) {
          parts.push(d2);
          break;
        }
      }
    }
    const said = s?.agentResult?.(agentId) ?? null;
    const d = mergeAgentLogs(parts);
    const report = said?.overrides ? said.text : d?.report ?? said?.text ?? null;
    if (d) return { ...d, report };
    return s ? { brief: null, steps: [], total: 0, report } : null;
  }
  async stopAgent(id, agentId) {
    return await this.sessions.get(id)?.stopAgent?.(agentId) ?? false;
  }
  respond(requestId, decision) {
    for (const s of this.sessions.values()) if (s.respond(requestId, decision)) return true;
    for (const d of this.drafts.values()) if (d.session.respond(requestId, decision)) return true;
    return false;
  }
  /** Your answers to Claude's questions, to the session that asked. */
  answer(requestId, answers) {
    for (const s of [...this.sessions.values(), ...[...this.drafts.values()].map((d) => d.session)]) if (s.answer?.(requestId, answers)) return true;
    return false;
  }
  async setModel(id, model) {
    const s = this.sessions.get(id);
    if (s && engineOf(s) === engineFor(model)) await s.setModel(model);
  }
  async setEffort(id, level) {
    await this.sessions.get(id)?.setEffort?.(level);
  }
  /** The commands of a live session in that folder when there is one; otherwise asked of Claude Code. */
  async commands(id, cwd) {
    const live2 = id ? this.sessions.get(id) : void 0;
    if (live2?.alive && live2.commands) {
      const list = await live2.commands();
      if (list.length) return list;
    }
    return commandsFor(this.deps.claudePath(), cwd);
  }
  async setPermissionMode(id, mode) {
    await this.sessions.get(id)?.setPermissionMode(mode);
  }
  /** A live session's list when there is one; otherwise the list kept on disk (refreshed in the background). */
  async models() {
    let claude = [];
    for (const s of this.sessions.values()) {
      if (engineOf(s) === "codex") continue;
      const list = await s.models();
      if (list.length) {
        claude = list;
        break;
      }
    }
    if (!claude.length) claude = knownModels(this.deps.claudePath());
    const kept = knownCodexModels();
    const codex = kept.length ? kept : await Promise.race([codexModels(), new Promise((r) => setTimeout(() => r([]), 4e3))]);
    return [...claude.map((m) => ({ ...m, company: m.company ?? "Anthropic" })), ...codex];
  }
  closeAll() {
    clearInterval(this.reaper);
    for (const sh of this.shells.values()) {
      sh.cancelled = "the app was closing.";
      sh.run.stop();
    }
    for (const start of this.starting.values()) start.cancelled = true;
    for (const s of this.sessions.values()) s.close();
    for (const d of this.drafts.values()) d.session.close();
    this.sessions.clear();
    this.drafts.clear();
  }
};
function engineFor(model) {
  return isCodexModel(model) ? "codex" : "claude";
}
var engineOf = (s) => s.engine === "codex" ? "codex" : "claude";
async function waitQuiet(file4, quietMs = 500, capMs = 1e4) {
  const look = () => {
    try {
      const st = fs29.statSync(file4);
      return `${st.size}:${st.mtimeMs}`;
    } catch {
      return "none";
    }
  };
  const t0 = Date.now();
  let last2 = look();
  let since = Date.now();
  while (Date.now() - t0 < capMs) {
    await new Promise((r) => setTimeout(r, 100));
    const now = look();
    if (now !== last2) {
      last2 = now;
      since = Date.now();
    } else if (Date.now() - since >= quietMs) return;
  }
}

// src/main/chat/usage.ts
import fs30 from "node:fs";
import os19 from "node:os";
import path30 from "node:path";
var file3 = () => path30.join(appDataDir(), "usage.json");
var clamp = (n) => Math.max(0, Math.min(100, Math.round(n)));
function meter(key, label, w) {
  if (!w || typeof w.utilization !== "number" || !Number.isFinite(w.utilization)) return null;
  const resetsAt = typeof w.resets_at === "string" && Number.isFinite(Date.parse(w.resets_at)) ? w.resets_at : null;
  return { key, label, percent: clamp(w.utilization), resetsAt };
}
function toPlanUsage(raw, at = Date.now()) {
  if (!raw?.rate_limits_available || !raw.rate_limits) return null;
  const r = raw.rate_limits;
  const meters = [];
  const add = (m) => {
    if (m && !meters.some((x) => x.label.toLowerCase() === m.label.toLowerCase())) meters.push(m);
  };
  add(meter("session", "Current session", r.five_hour));
  add(meter("week", "Weekly \xB7 All models", r.seven_day));
  for (const m of Array.isArray(r.model_scoped) ? r.model_scoped : []) {
    const name = typeof m?.display_name === "string" ? m.display_name.trim() : "";
    if (name) add(meter(`week:${name.toLowerCase()}`, `Weekly \xB7 ${name}`, m));
  }
  add(meter("week:opus", "Weekly \xB7 Opus", r.seven_day_opus));
  add(meter("week:sonnet", "Weekly \xB7 Sonnet", r.seven_day_sonnet));
  return meters.length ? { at, plan: raw.subscription_type ?? null, meters } : null;
}
var last;
var inflight = null;
var lastAskAt = 0;
function lastUsage() {
  if (last === void 0) {
    try {
      const saved = JSON.parse(fs30.readFileSync(file3(), "utf8"));
      last = saved && Array.isArray(saved.meters) && typeof saved.at === "number" ? saved : null;
    } catch {
      last = null;
    }
  }
  return last;
}
async function* nothing3() {
  await new Promise(() => {
  });
}
function refreshUsage(claudePath, minGapMs = 6e4) {
  if (inflight) return inflight;
  if (!claudePath || Date.now() - lastAskAt < minGapMs) return Promise.resolve(lastUsage());
  lastAskAt = Date.now();
  inflight = (async () => {
    const env = { ...process.env, CLAUDE_SYNC_DISABLE: "1" };
    delete env.ELECTRON_RUN_AS_NODE;
    const q = query({ prompt: nothing3(), options: { cwd: os19.homedir(), pathToClaudeCodeExecutable: claudePath, settingSources: [], env } });
    const timer = setTimeout(() => q.close(), 3e4);
    try {
      const qq = q;
      const ask = qq.usage ?? qq.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET;
      if (typeof ask !== "function") {
        log("chat", "usage: this Claude Code has no usage call");
        return lastUsage();
      }
      const raw = await ask.call(q, { skipBehaviors: true });
      const kept = lastUsage();
      if (!toPlanUsage(raw) && kept && kept.meters.some((m) => m.resetsAt && Date.parse(m.resetsAt) > Date.now())) {
        log("chat", "usage: no limits in this answer; keeping the last numbers");
        return lastUsage();
      }
      const next = toPlanUsage(raw);
      const words = (u) => u ? u.meters.map((m) => `${m.key} ${m.percent}%`).join(", ") : "no plan limits";
      if (words(next) !== words(lastUsage())) log("chat", `usage: ${words(next)}`);
      last = next;
      try {
        if (next) fs30.writeFileSync(file3(), JSON.stringify(next));
        else fs30.rmSync(file3(), { force: true });
      } catch {
      }
      return next;
    } catch (e) {
      log("chat", `usage: ${e.message}`);
      if (/binary not found/i.test(e.message)) void refreshClaude(true);
      return lastUsage();
    } finally {
      clearTimeout(timer);
      q.close();
      inflight = null;
    }
  })();
  return inflight;
}

// src/main/composer-state.ts
import fs31 from "node:fs";
import path31 from "node:path";
var MAX_KEYS = 400;
var MAX_DRAFT = 1e5;
var RESERVED = /* @__PURE__ */ new Set(["__proto__", "constructor", "prototype"]);
var isComposerKey = (k) => typeof k === "string" && k.length > 0 && k.length <= 600 && !/[\u0000-\u001f]/.test(k) && !RESERVED.has(k);
function cleanPrefs(v) {
  if (!v || typeof v !== "object") return null;
  const o = v;
  const out = {};
  if (isModelName(o.model)) out.model = o.model;
  if (isEffort(o.effort)) out.effort = o.effort;
  if (isPermissionMode(o.mode)) out.mode = o.mode;
  if (o.alert === true) out.alert = true;
  if (o.ownCopy === true) out.ownCopy = true;
  return Object.keys(out).length ? out : null;
}
function put(map, key, value) {
  const next = { ...map };
  delete next[key];
  if (value !== null) next[key] = value;
  const keys = Object.keys(next);
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_KEYS))) delete next[k];
  return next;
}
var ComposerStore = class {
  constructor(file4 = path31.join(appDataDir(), "composer.json")) {
    this.file = file4;
  }
  file;
  state = { drafts: {}, prefs: {} };
  timer = null;
  loaded = false;
  get() {
    if (!this.loaded) {
      this.loaded = true;
      try {
        const raw = JSON.parse(fs31.readFileSync(this.file, "utf8"));
        let drafts = {};
        let prefs = {};
        for (const [k, v] of Object.entries(raw.drafts ?? {})) if (isComposerKey(k) && typeof v === "string" && v) drafts = put(drafts, k, v.slice(0, MAX_DRAFT));
        for (const [k, v] of Object.entries(raw.prefs ?? {})) {
          const p = cleanPrefs(v);
          if (isComposerKey(k) && p) prefs = put(prefs, k, p);
        }
        this.state = { drafts, prefs };
      } catch {
      }
    }
    return this.state;
  }
  /** Applies a change from the window: a draft of "" or null and prefs of null remove the entry. */
  save(patch) {
    if (!patch || typeof patch !== "object") return;
    const p = patch;
    let { drafts, prefs } = this.get();
    if (p.drafts && typeof p.drafts === "object") {
      for (const [k, v] of Object.entries(p.drafts)) {
        if (!isComposerKey(k)) continue;
        drafts = put(drafts, k, typeof v === "string" && v.trim() ? v.slice(0, MAX_DRAFT) : null);
      }
    }
    if (p.prefs && typeof p.prefs === "object") {
      for (const [k, v] of Object.entries(p.prefs)) {
        if (isComposerKey(k)) prefs = put(prefs, k, cleanPrefs(v));
      }
    }
    this.state = { drafts, prefs };
    if (this.closing) this.flush();
    else this.writeSoon();
  }
  /** Set when the app starts quitting: from then on every save is written straight away. */
  closing = false;
  writeSoon() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 400);
    this.timer.unref?.();
  }
  /** Writes now (also on quit, so a draft typed in the last moment is kept). */
  flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.loaded) return;
    const tmp = `${this.file}.${process.pid}.tmp`;
    try {
      fs31.mkdirSync(path31.dirname(this.file), { recursive: true });
      fs31.writeFileSync(tmp, JSON.stringify(this.state));
      fs31.renameSync(tmp, this.file);
    } catch (e) {
      log("app", `could not save the composer's drafts: ${e.message}`);
      try {
        fs31.rmSync(tmp, { force: true });
      } catch {
      }
    }
  }
};

// src/main/chat/notify.ts
import path32 from "node:path";
import { app as app3, Notification } from "electron";
var PROTOCOL = "conversations";
var xmlEscape = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function registerProtocol() {
  if (app3.isPackaged) app3.setAsDefaultProtocolClient(PROTOCOL);
  else if (process.env.CONVERSATIONS_REGISTER_PROTOCOL === "1") app3.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [path32.resolve(process.argv[1] ?? ".")]);
}
function parseProtocolArgs(argv) {
  const url = argv.find((a) => a.startsWith(`${PROTOCOL}://`));
  if (!url) return null;
  const m = url.match(/^conversations:\/\/(review|deny)\/([^/?#]+)/);
  return m ? { action: m[1], requestId: decodeURIComponent(m[2]) } : null;
}
var shown = /* @__PURE__ */ new Map();
function notifyApproval(p, conversationTitle, onClick, workspace = "main", onDeny, onFailed) {
  if (shown.has(p.requestId) || !Notification.isSupported()) return;
  const id = `${encodeURIComponent(p.requestId)}?ws=${encodeURIComponent(workspace)}`;
  const what = p.body ? ` (${p.body.split("\n")[0].slice(0, 80)})` : "";
  const asking2 = !!p.questions;
  const heading = asking2 ? "Claude has a question" : "Claude needs your approval";
  const body = asking2 ? `\u201C${conversationTitle}\u201D: ${p.body?.split("\n")[0].slice(0, 120) ?? "Claude is asking you something"}` : `\u201C${conversationTitle}\u201D is waiting for you${what}.`;
  const n = new Notification({
    title: heading,
    body,
    silent: false,
    toastXml: process.platform === "win32" ? `<toast launch="${PROTOCOL}://review/${id}" activationType="protocol">
  <visual><binding template="ToastGeneric"><text>${heading}</text><text>${xmlEscape(body)}</text></binding></visual>
  <actions>
    <action content="${asking2 ? "Answer" : "Review"}" activationType="protocol" arguments="${PROTOCOL}://review/${id}"/>
    ${asking2 ? "" : `<action content="Deny" activationType="protocol" arguments="${PROTOCOL}://deny/${id}"/>`}
  </actions>
</toast>` : void 0,
    // A Mac's buttons are the notification's own (it shows them as an alert: see
    // NSUserNotificationAlertStyle in package.json); a click on the rest opens the review.
    ...process.platform === "darwin" && !asking2 && onDeny ? { actions: [{ type: "button", text: "Deny" }], closeButtonText: "Later" } : {}
  });
  n.on("click", onClick);
  n.on("action", () => onDeny?.());
  n.on("failed", () => {
    if (shown.get(p.requestId) === n) shown.delete(p.requestId);
    onFailed?.();
  });
  n.show();
  shown.set(p.requestId, n);
}
function clearApproval(requestId) {
  const n = shown.get(requestId);
  if (n) {
    try {
      n.close();
    } catch {
    }
    shown.delete(requestId);
  }
}
function pruneApprovals(waiting) {
  for (const id of [...shown.keys()]) if (!waiting.has(id)) clearApproval(id);
}

// src/main/edits-overlay.ts
var norm = (v) => JSON.stringify(v === void 0 || v === false || Array.isArray(v) && !v.length ? null : v);
var EditsOverlay = class {
  pending = /* @__PURE__ */ new Map();
  /** Saves still running per id: its overlay can't settle yet (the index may hold the value from before them). */
  saving = /* @__PURE__ */ new Map();
  begin(id) {
    this.saving.set(id, (this.saving.get(id) ?? 0) + 1);
  }
  end(id) {
    const n = (this.saving.get(id) ?? 1) - 1;
    if (n > 0) this.saving.set(id, n);
    else this.saving.delete(id);
  }
  /** Shows an edit at once. Returns what to put back if it fails. */
  apply(id, field, value) {
    const p = this.pending.get(id) ?? {};
    const had = field in p;
    const previous = p[field];
    p[field] = value;
    this.pending.set(id, p);
    return { had, previous };
  }
  /** The engine refused it: the overlay goes back to what it was before this edit. */
  rollback(id, field, before) {
    const p = this.pending.get(id);
    if (!p) return;
    if (before.had) p[field] = before.previous;
    else delete p[field];
    if (Object.keys(p).length === 0) this.pending.delete(id);
  }
  /**
   * Drops each overlaid field the index now holds the same value for (read back from
   * GitHub). Covers what settle() can't: a tag, which has no transcript, and a chat whose
   * transcript didn't change. A later change from another PC then shows.
   */
  settleMatching(stored) {
    for (const [id, p] of this.pending) {
      if (this.saving.has(id)) continue;
      const s = stored(id);
      for (const f of Object.keys(p)) if (norm(p[f]) === norm(s[f])) delete p[f];
      if (Object.keys(p).length === 0) this.pending.delete(id);
    }
  }
  /** The index caught up with GitHub for these conversations: nothing left to overlay. */
  settle(ids) {
    for (const id of ids) if (!this.saving.has(id)) this.pending.delete(id);
  }
};

// src/main/startup-queue.ts
var StartupQueue = class {
  constructor(handle2) {
    this.handle = handle2;
  }
  handle;
  done = false;
  queued = [];
  /** Handles the item now, or keeps it until start-up is done. */
  push(item) {
    if (this.done) this.handle(item);
    else this.queued.push(item);
  }
  /** Start-up is done: everything kept so far is handled, in order, and anything later at once. */
  finish() {
    this.done = true;
    for (const item of this.queued.splice(0)) this.handle(item);
  }
  get pending() {
    return this.queued.length;
  }
};

// src/shell/stages.ts
import fs32 from "node:fs";
import path33 from "node:path";
var RUNNING_MARK = "running.json";
var processAlive2 = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
};
var ownMark = (pid) => `running-${pid}.json`;
function writeRunningMark(root, stage, pid = process.pid) {
  fs32.mkdirSync(root, { recursive: true });
  const body = JSON.stringify({ pid, stage, at: (/* @__PURE__ */ new Date()).toISOString() });
  for (const name of [ownMark(pid), RUNNING_MARK]) {
    const tmp = path33.join(root, `${name}.${pid}.tmp`);
    fs32.writeFileSync(tmp, body);
    fs32.renameSync(tmp, path33.join(root, name));
  }
}
var markerNames = (root) => {
  try {
    return fs32.readdirSync(root).filter((f) => f === RUNNING_MARK || /^running-\d+\.json$/.test(f));
  } catch {
    return [];
  }
};
var readMarker = (root, f) => {
  try {
    const m = JSON.parse(fs32.readFileSync(path33.join(root, f), "utf8"));
    return typeof m?.pid === "number" && typeof m?.stage === "string" ? m : null;
  } catch {
    return null;
  }
};
function readRunningMarks(root, alive = processAlive2) {
  const live2 = markerNames(root).map((f) => readMarker(root, f)).filter((m) => !!m && alive(m.pid));
  return [...new Map(live2.map((m) => [m.pid, m])).values()];
}
function stagesToRemove(root, inUse, alive = processAlive2, keepAlso = []) {
  let names;
  try {
    names = fs32.readdirSync(root).filter((d) => {
      try {
        return fs32.statSync(path33.join(root, d)).isDirectory();
      } catch {
        return false;
      }
    });
  } catch {
    return [];
  }
  const keep = /* @__PURE__ */ new Set([path33.basename(inUse)]);
  for (const mark of readRunningMarks(root, alive)) keep.add(path33.basename(mark.stage));
  for (const k of keepAlso) keep.add(path33.basename(k));
  const older = names.filter((d) => !keep.has(d) && !d.endsWith(".tmp")).map((d) => ({ d, t: fs32.statSync(path33.join(root, d)).mtimeMs })).sort((a, b) => b.t - a.t);
  return older.slice(1).map((o) => path33.join(root, o.d));
}
function cleanStages(root, inUse, alive = processAlive2, keepAlso = []) {
  const gone = [];
  for (const f of markerNames(root)) {
    const m = readMarker(root, f);
    if (f !== RUNNING_MARK && (!m || !alive(m.pid))) fs32.rmSync(path33.join(root, f), { force: true });
  }
  for (const p of stagesToRemove(root, inUse, alive, keepAlso)) {
    try {
      fs32.rmSync(p, { recursive: true, force: true });
      gone.push(p);
    } catch {
    }
  }
  return gone;
}

// src/main/codex/account.ts
import { spawn as spawn10 } from "node:child_process";
function isChatGptSignInUrl(u) {
  try {
    const x = new URL(u);
    return x.protocol === "https:" && /(^|\.)(openai\.com|chatgpt\.com)$/i.test(x.hostname);
  } catch {
    return false;
  }
}
async function codexAccount() {
  const inst = codexInstall();
  if (!inst.path) return { installed: false, version: null, path: null, signedIn: false, email: null, plan: null };
  try {
    const s = await codexHub.get();
    const r = await s.request("account/read", {}, 15e3);
    const a = r.account ?? null;
    return { installed: true, version: inst.version, path: inst.path, signedIn: !!a, email: a?.email ?? null, plan: a?.planType ?? null };
  } catch (e) {
    log("codex", `account: ${e.message}`);
    return { installed: true, version: inst.version, path: inst.path, signedIn: false, email: null, plan: null, error: e.message };
  }
}
var login = null;
var SIGN_IN_MS = 10 * 6e4;
async function cancelChatGptSignIn() {
  const l = login;
  login = null;
  if (!l) return;
  clearTimeout(l.timer);
  const s = codexHub.current();
  await s?.request("account/login/cancel", { loginId: l.id }, 1e4).catch(() => {
  });
}
async function startChatGptSignIn(onTimeout) {
  try {
    await cancelChatGptSignIn();
    const s = await codexHub.get();
    const r = await s.request("account/login/start", { type: "chatgpt" });
    if (!r.authUrl || !isChatGptSignInUrl(r.authUrl)) return { ok: false, err: "Codex didn't give a ChatGPT sign-in page" };
    if (r.loginId) {
      const id = r.loginId;
      login = {
        id,
        timer: setTimeout(() => {
          if (login?.id !== id) return;
          void cancelChatGptSignIn();
          onTimeout?.();
        }, SIGN_IN_MS)
      };
    }
    return { ok: true, url: r.authUrl };
  } catch (e) {
    return { ok: false, err: e.message };
  }
}
codexHub.on("account", (p) => {
  if (!login || !p || p.loginId !== login.id) return;
  clearTimeout(login.timer);
  login = null;
});
async function chatGptSignOut() {
  try {
    const s = await codexHub.get();
    await s.request("account/logout", {});
    forgetCodexModels();
    return { ok: true };
  } catch (e) {
    return { ok: false, err: e.message };
  }
}
function windowName(mins, fallback) {
  if (!mins) return fallback;
  if (mins <= 6 * 60) return "Session";
  if (mins >= 6 * 24 * 60 && mins <= 8 * 24 * 60) return "Weekly";
  if (mins >= 27 * 24 * 60) return "Monthly";
  if (mins >= 24 * 60) return `${Math.round(mins / (24 * 60))}-day`;
  return `${Math.round(mins / 60)}-hour`;
}
function toCodexUsage(snap, at = Date.now()) {
  if (!snap) return null;
  const windows = [snap.primary, snap.secondary].filter((w) => !!w && typeof w.usedPercent === "number");
  windows.sort((a, b) => (a.windowDurationMins ?? 0) - (b.windowDurationMins ?? 0));
  const meters = windows.map((w) => {
    const name = windowName(w.windowDurationMins, "Weekly");
    const key = name === "Session" ? "session" : name === "Weekly" ? "week" : `week:${name.toLowerCase()}`;
    const label = name === "Session" ? "Current session" : name === "Weekly" ? "Weekly \xB7 All models" : name;
    return { key, label, percent: Math.max(0, Math.min(100, Math.round(w.usedPercent ?? 0))), resetsAt: w.resetsAt ? new Date(w.resetsAt * 1e3).toISOString() : null };
  });
  return meters.length ? { at, plan: snap.planType ?? null, meters } : null;
}
var lastCodexUsage = null;
codexHub.on("rateLimits", (snap) => {
  const u = toCodexUsage(snap);
  if (u) lastCodexUsage = u;
});
async function codexUsage(fresh = false) {
  if (!codexInstall().path) return null;
  if (!codexHub.current() && !Object.keys(readLinks()).length) return lastCodexUsage;
  if (!fresh && lastCodexUsage && Date.now() - lastCodexUsage.at < 5 * 6e4) return lastCodexUsage;
  try {
    const s = await codexHub.get();
    const r = await s.request("account/rateLimits/read", {}, 15e3);
    lastCodexUsage = toCodexUsage(r.rateLimits) ?? lastCodexUsage;
  } catch (e) {
    log("codex", `usage: ${e.message}`);
  }
  return lastCodexUsage;
}
var installing = null;
function installCodex(npm = process.platform === "win32" ? "npm.cmd" : "npm", timeoutMs = 15 * 6e4) {
  if (!installing && codexHub.openThreads > 0) return Promise.resolve({ ok: false, err: "Codex is answering in a chat. Install when it has finished." });
  installing ??= new Promise((resolve) => {
    let out = "";
    codexHub.stop();
    codexHub.installing = true;
    try {
      const child = spawn10(npm, ["install", "-g", "@openai/codex"], { shell: process.platform === "win32", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      child.stdout.on("data", (d) => out += d);
      child.stderr.on("data", (d) => out += d);
      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch {
        }
        resolve({ ok: false, err: "The install took too long and was stopped. Try again, or run npm install -g @openai/codex yourself." });
      }, timeoutMs);
      child.on("error", (e) => {
        clearTimeout(timer);
        resolve({ ok: false, err: `npm couldn't run: ${e.message}` });
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        const found = codexInstall(true).path;
        if (code === 0 && found) resolve({ ok: true });
        else if (/not recognized|command not found|ENOENT/i.test(out)) resolve({ ok: false, err: "Installing Codex needs Node.js (with npm) on this PC. Install it from nodejs.org, then try again." });
        else resolve({ ok: false, err: out.trim().split("\n").slice(-3).join(" ").slice(0, 300) || `npm ended with code ${code}` });
      });
    } catch (e) {
      resolve({ ok: false, err: e.message });
    }
  }).finally(() => {
    installing = null;
    codexHub.installing = false;
  });
  return installing;
}

// src/main/chat/own-copy.ts
import { execFile as execFile3 } from "node:child_process";
import { randomUUID as randomUUID5 } from "node:crypto";
import fs33 from "node:fs";
import os20 from "node:os";
import path34 from "node:path";
var GitError = class extends Error {
  constructor(message, code, stdout) {
    super(message);
    this.code = code;
    this.stdout = stdout;
  }
  code;
  stdout;
};
function git(cwd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile3("git", ["-C", cwd, ...args], { windowsHide: true, timeout: opts.timeoutMs ?? 6e4, maxBuffer: 32 * 1024 * 1024, env: opts.env ?? process.env }, (err, stdout, stderr) => {
      if (err) {
        const code = typeof err.code === "number" ? err.code : null;
        reject(new GitError(String(stderr || err.message).trim().split(/\r?\n/).slice(0, 4).join(" "), code, String(stdout)));
      } else resolve(String(stdout));
    });
  });
}
async function gitTop(cwd) {
  try {
    return path34.resolve((await git(cwd, ["rev-parse", "--show-toplevel"])).trim());
  } catch {
    return null;
  }
}
var storeFile = () => path34.join(appDataDir(), "own-copies.json");
function readCopies() {
  try {
    const v = JSON.parse(fs33.readFileSync(storeFile(), "utf8"));
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}
function copyFor(conversationId) {
  return readCopies()[conversationId] ?? null;
}
function openCopy(conversationId) {
  const c = copyFor(conversationId);
  return c?.state === "open" && fs33.existsSync(c.path) ? c : null;
}
function saveCopy(conversationId, copy) {
  try {
    const all = readCopies();
    if (copy) all[conversationId] = copy;
    else delete all[conversationId];
    fs33.mkdirSync(path34.dirname(storeFile()), { recursive: true });
    fs33.writeFileSync(storeFile(), JSON.stringify(all, null, 2));
  } catch (e) {
    log("copy", `couldn't save the own copies: ${e.message}`);
  }
}
function branchSlug(text) {
  const words = text.toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, " ").split(/[\s_]+/).filter((w) => w && !/^(the|a|an|to|of|and|please|can|you|could|i|me|my)$/.test(w));
  return words.slice(0, 5).join("-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "chat";
}
async function cannotCopy(cwd) {
  const top = await gitTop(cwd);
  if (!top) return "This folder isn't a git project, so it can't have its own copy.";
  try {
    await git(top, ["rev-parse", "--verify", "HEAD"]);
  } catch {
    return "This project has no commits yet, so there is nothing to copy.";
  }
  try {
    await git(top, ["symbolic-ref", "-q", "--short", "HEAD"]);
  } catch {
    return "This project isn't on a branch right now (a detached HEAD), so its copy would have nothing to merge back into.";
  }
  return null;
}
async function createCopy(cwd, firstWords, root = path34.join(appDataDir(), "copies")) {
  const why = await cannotCopy(cwd);
  if (why) throw new Error(why);
  const repo = await gitTop(cwd);
  const base = (await git(repo, ["symbolic-ref", "--short", "HEAD"])).trim();
  const baseCommit = (await git(repo, ["rev-parse", "HEAD"])).trim();
  const slug = branchSlug(firstWords);
  const taken = new Set(
    (await git(repo, ["branch", "--list", "--format=%(refname:short)", `claude/${slug}*`])).split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
  );
  let branch = `claude/${slug}`;
  for (let n = 2; taken.has(branch); n++) branch = `claude/${slug}-${n}`;
  fs33.mkdirSync(root, { recursive: true });
  const holder = fs33.mkdtempSync(path34.join(root, `${slug.slice(0, 20)}-`));
  const dir = path34.join(holder, path34.basename(repo));
  try {
    await git(repo, ["worktree", "add", "-b", branch, dir, baseCommit], { timeoutMs: 18e4 });
  } catch (e) {
    fs33.rmSync(holder, { recursive: true, force: true });
    throw new Error(`Couldn't make its own copy: ${e.message}`);
  }
  await copyEnvFiles(repo, dir);
  return { repo, path: dir, branch, base, baseCommit, createdAt: (/* @__PURE__ */ new Date()).toISOString(), state: "open" };
}
async function copyEnvFiles(repo, dir) {
  try {
    for (const name of fs33.readdirSync(repo)) {
      if (!/^\.env(\..+)?$/.test(name) || fs33.existsSync(path34.join(dir, name))) continue;
      const from = path34.join(repo, name);
      if (!fs33.statSync(from).isFile()) continue;
      const ignored = await git(repo, ["check-ignore", "-q", "--", name]).then(
        () => true,
        () => false
      );
      if (ignored) fs33.copyFileSync(from, path34.join(dir, name));
    }
  } catch (e) {
    log("copy", `couldn't copy the .env files: ${e.message}`);
  }
}
var snapshots = /* @__PURE__ */ new Map();
function snapshot2(copy, fresh = false) {
  const hit = snapshots.get(copy.path);
  if (!fresh && hit && (hit.done === null || Date.now() - hit.done < 1e3)) return hit.tip;
  const entry = { done: null, tip: takeSnapshot(copy) };
  snapshots.set(copy.path, entry);
  entry.tip.then(
    () => entry.done = Date.now(),
    () => snapshots.get(copy.path) === entry && snapshots.delete(copy.path)
  );
  return entry.tip;
}
async function takeSnapshot(copy) {
  const index2 = path34.join(os20.tmpdir(), `conversations-copy-${randomUUID5()}.index`);
  const env = { ...process.env, GIT_INDEX_FILE: index2 };
  try {
    await git(copy.path, ["read-tree", "HEAD"], { env });
    await git(copy.path, ["add", "-A"], { env, timeoutMs: 12e4 });
    const tree = (await git(copy.path, ["write-tree"], { env })).trim();
    const head = (await git(copy.path, ["rev-parse", "HEAD"])).trim();
    if ((await git(copy.path, ["rev-parse", "HEAD^{tree}"])).trim() === tree) return head;
    return (await withName((e) => git(copy.path, ["commit-tree", tree, "-p", head, "-m", "Conversations: changes not yet committed"], { env: { ...e, GIT_INDEX_FILE: index2 } }))).trim();
  } finally {
    fs33.rmSync(index2, { force: true });
  }
}
async function withName(step) {
  try {
    return await step(process.env);
  } catch (e) {
    if (!/identity|user\.name|user\.email|empty ident|tell me who you are/i.test(e.message)) throw e;
    return step(withIdentity(process.env));
  }
}
function withIdentity(env) {
  return { GIT_AUTHOR_NAME: "Conversations", GIT_AUTHOR_EMAIL: "conversations@localhost", GIT_COMMITTER_NAME: "Conversations", GIT_COMMITTER_EMAIL: "conversations@localhost", ...env };
}
function parseNumstat(out) {
  return out.split(/\r?\n/).filter(Boolean).map((l) => {
    const [a, r, ...rest] = l.split("	");
    const file4 = rest.join("	");
    return a === "-" ? { file: file4, added: 0, removed: 0, binary: true } : { file: file4, added: Number(a) || 0, removed: Number(r) || 0 };
  }).filter((f) => f.file);
}
async function copyChanges(copy, fresh = false) {
  const tip = await snapshot2(copy, fresh);
  return parseNumstat(await git(copy.path, ["diff", "--numstat", "--no-renames", copy.baseCommit, tip]));
}
async function copyFileDiff(copy, file4) {
  const tip = await snapshot2(copy);
  return git(copy.path, ["diff", "--no-renames", copy.baseCommit, tip, "--", file4]);
}
async function checkMerge(copy, fresh = false) {
  const tip = await snapshot2(copy, fresh);
  const target = (await git(copy.repo, ["rev-parse", copy.base])).trim();
  try {
    await git(copy.repo, ["merge-tree", "--write-tree", "--name-only", "--no-messages", target, tip]);
    return { clean: true, conflicts: [] };
  } catch (e) {
    const err = e;
    if (err.code === 1) return { clean: false, conflicts: err.stdout.split(/\r?\n/).slice(1).map((s) => s.trim()).filter(Boolean) };
    return { clean: null, conflicts: [] };
  }
}
async function mergeCopy(copy, title) {
  const on = (await git(copy.repo, ["symbolic-ref", "-q", "--short", "HEAD"]).catch(() => "")).trim();
  if (on !== copy.base) return { ok: false, err: `${path34.basename(copy.repo)} is on ${on || "no branch"} now, not ${copy.base}. Switch it back to ${copy.base} to merge.` };
  const files2 = (await copyChanges(copy, true)).length;
  if (!files2) return { ok: false, err: "Its own copy has no changes to merge." };
  if ((await git(copy.path, ["status", "--porcelain"])).trim()) {
    await git(copy.path, ["add", "-A"], { timeoutMs: 12e4 });
    const msg = `${title.trim().slice(0, 72) || "Changes from its own copy"}`;
    try {
      await withName((env) => git(copy.path, ["commit", "-q", "-m", msg], { env, timeoutMs: 10 * 6e4 }));
    } catch (e) {
      return { ok: false, err: `The project's commit checks stopped the commit in its own copy: ${e.message || "they took too long"}. Nothing has been merged.` };
    }
  }
  const check = await checkMerge(copy, true);
  if (check.clean === false) return { ok: false, err: `Can't merge by itself: ${check.conflicts.join(", ") || "some files"} changed on ${copy.base} too.`, conflicts: check.conflicts };
  try {
    await withName((env) => git(copy.repo, ["merge", "--no-ff", "--no-edit", "-m", `Merge ${copy.branch} (its own copy)`, copy.branch], { env, timeoutMs: 10 * 6e4 }));
  } catch (e) {
    const mergeHead = (await git(copy.repo, ["rev-parse", "--git-path", "MERGE_HEAD"]).catch(() => "")).trim();
    if (mergeHead && fs33.existsSync(path34.resolve(copy.repo, mergeHead))) await git(copy.repo, ["merge", "--abort"]).catch(() => {
    });
    const msg = e.message;
    if (/CONFLICT/.test(msg)) return { ok: false, err: `Can't merge by itself: files changed on ${copy.base} too. Nothing has been merged.`, conflicts: [] };
    if (/would be overwritten|commit your changes or stash/i.test(msg)) return { ok: false, err: `${path34.basename(copy.repo)} has changes not yet committed in the same files. Commit or set them aside, then merge.` };
    return { ok: false, err: `Couldn't merge: ${msg}` };
  }
  await removeCopy(copy, "merged");
  return { ok: true, files: files2 };
}
async function discardCopy(copy) {
  if (fs33.existsSync(copy.path)) {
    try {
      const tip = await snapshot2(copy, true);
      await git(copy.repo, ["update-ref", `refs/heads/${copy.branch}`, tip]);
    } catch (e) {
      throw new Error(`Its changes couldn't be kept on ${copy.branch} (${e.message || "git failed"}), so nothing was discarded.`);
    }
  }
  await removeCopy(copy, "keep");
}
async function removeCopy(copy, branch) {
  snapshots.delete(copy.path);
  for (let i = 0; ; i++) {
    try {
      await git(copy.repo, ["worktree", "remove", "--force", copy.path], { timeoutMs: 12e4 });
      break;
    } catch (e) {
      if (i < 4 && fs33.existsSync(copy.path) && !/is not a working tree/.test(e.message)) {
        await new Promise((r) => setTimeout(r, 750));
        continue;
      }
      if (!/is not a working tree/.test(e.message)) log("copy", `couldn't remove ${copy.path}: ${e.message}`);
      fs33.rmSync(copy.path, { recursive: true, force: true, maxRetries: 3 });
      await git(copy.repo, ["worktree", "prune"]).catch(() => {
      });
      break;
    }
  }
  try {
    fs33.rmdirSync(path34.dirname(copy.path));
  } catch {
  }
  if (branch !== "keep") await git(copy.repo, ["branch", branch === "delete" ? "-D" : "-d", copy.branch]).catch((e) => log("copy", `branch ${copy.branch} kept: ${e.message}`));
}
async function tidyCopies() {
  for (const c of Object.values(readCopies())) if (c.state !== "open" && fs33.existsSync(c.path)) await removeCopy(c, c.state === "discarded" ? "keep" : "merged").catch(() => {
  });
}

// src/shared/models.ts
var TIERS = ["Most capable", "Strong", "Balanced", "Fastest", "Other"];
var FAMILY_TIER = {
  fable: "Most capable",
  astra: "Most capable",
  opus: "Strong",
  sol: "Strong",
  sonnet: "Balanced",
  terra: "Balanced",
  haiku: "Fastest",
  luna: "Fastest"
};
var DEFAULT_MODEL = "default";
function parseModel(m) {
  if (m.value === DEFAULT_MODEL) return null;
  const label = m.label.trim();
  const company = m.company ?? (/^gpt/i.test(m.value) || /^gpt/i.test(label) ? "OpenAI" : "Anthropic");
  const openai = /^gpt[-\s]?([\d.]+)\s+([a-z]+)(.*)$/i.exec(label);
  if (openai) return finish(m, company, openai[2], openai[1], openai[3]);
  const named = /^([a-z]+)(?:\s+(\d+(?:\.\d+)*))?(.*)$/i.exec(label);
  if (named && (named[2] || !named[3].trim())) return finish(m, company, named[1], named[2] ?? "", named[3]);
  return { ...m, company, family: label.toLowerCase(), version: [], variant: "", tier: "Other" };
}
function finish(m, company, family, version, rest) {
  const f = family.toLowerCase();
  return { ...m, company, family: f, version: version ? version.split(".").map(Number) : [], variant: rest.trim(), tier: FAMILY_TIER[f] ?? "Other" };
}
function compareVersion(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (b[i] ?? 0) - (a[i] ?? 0);
    if (d) return d;
  }
  return 0;
}
function sameModel(a, b) {
  return !!a && !!b && a.company === b.company && a.family === b.family && a.variant === b.variant && !compareVersion(a.version, b.version);
}
var tierIndex = (t) => TIERS.indexOf(t);
var aliasFirst = (a, b) => Number(a.value.startsWith("claude-")) - Number(b.value.startsWith("claude-"));
var plainFirst = (a, b) => Number(!!a.variant) - Number(!!b.variant) || a.variant.localeCompare(b.variant);
function ranked(models) {
  const out = [];
  for (const m of models.map(parseModel).filter((m2) => !!m2).sort((a, b) => a.family.localeCompare(b.family) || compareVersion(a.version, b.version) || plainFirst(a, b) || aliasFirst(a, b))) {
    if (out.some((x) => sameModel(x, m))) continue;
    out.push(m);
  }
  return out;
}
function matchingModel(model, models) {
  const all = ranked(models);
  const company = /^(gpt-|o\d|codex)/i.test(model) ? "OpenAI" : "Anthropic";
  const fromId = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-|$)/i.exec(model);
  const label = model === DEFAULT_MODEL ? "Opus" : fromId ? `${fromId[1]} ${fromId[2]}${fromId[3] ? `.${fromId[3]}` : ""}` : model;
  const own = all.find((m) => m.value === model) ?? parseModel({ value: model === DEFAULT_MODEL ? "opus" : model, label, hint: "", current: false, company });
  if (!own) return null;
  const other = all.filter((m) => m.company !== own.company && m.tier !== "Other");
  if (!other.length) return null;
  const at = tierIndex(own.tier === "Other" ? "Strong" : own.tier);
  const order = [0, -1, 1, -2, 2, -3, 3].map((d) => at + d).filter((i) => i >= 0 && i < TIERS.length - 1);
  for (const t of order) {
    const inTier = other.filter((m) => tierIndex(m.tier) === t);
    if (inTier.length) return inTier.sort((a, b) => compareVersion(a.version, b.version) || a.label.localeCompare(b.label))[0];
  }
  return null;
}

// src/main/chat/limit-switch.ts
var isOpenAi = (model) => /^(gpt-|o\d|codex)/i.test(model);
var LimitSwitcher = class {
  constructor(d) {
    this.d = d;
  }
  d;
  // Order of events per chat (a counter, so two in the same millisecond still have an order).
  seq = 0;
  switchedAt = /* @__PURE__ */ new Map();
  sentAt = /* @__PURE__ */ new Map();
  /** You sent something to this chat: the next limit may move it again. */
  sent(id) {
    this.sentAt.set(id, ++this.seq);
  }
  /** The chat stopped at a usage limit on `model`. Resolves to the model it moved to, if it did. */
  async atLimit(id, model, mode, cwd) {
    if (!this.d.enabled(id) || !model) return null;
    const from = isOpenAi(model) ? "ChatGPT" : "Claude";
    if ((this.switchedAt.get(id) ?? 0) > (this.sentAt.get(id) ?? 0)) {
      this.d.toast("Both plans are at their usage limit. The chat carries on when one resets.");
      return null;
    }
    const chosen = this.d.chosenModel(id);
    const to = matchingModel(model, await this.d.models());
    if (!to) return null;
    if (to.company === "OpenAI" && !await this.d.openAiSignedIn()) {
      this.d.toast(`${from}'s usage limit is reached. Sign in to ChatGPT (Settings > Accounts) to carry on with ${to.label}.`);
      return null;
    }
    const st = this.d.status(id);
    if (st && st.state !== "error" && st.state !== "idle" || this.d.chosenModel(id) !== chosen) return null;
    this.d.log(`${id} reached ${from}'s usage limit: carrying on with ${to.value}`);
    this.switchedAt.set(id, ++this.seq);
    const r = await this.d.send({
      id,
      cwd,
      model: to.value,
      permissionMode: mode,
      text: "Carry on.",
      context: `[Conversations app: ${from}'s usage limit was reached, so this chat has moved to you (${to.label}). Carry on from where it stopped.]`
    });
    if (!r.ok) {
      this.d.log(`carrying on after the limit failed: ${r.err}`);
      this.d.toast(`${from}'s usage limit is reached, and ${to.label} couldn't take over: ${r.err ?? "try again"}`);
      return null;
    }
    this.d.saveModel(id, to.value);
    this.d.modelSwitched(id, to.value);
    this.d.toast(`${from}'s usage limit is reached: carrying on with ${to.label}`);
    return to.value;
  }
};

// src/main/browser/pane.ts
import { WebContentsView, session as electronSession } from "electron";
import { EventEmitter as EventEmitter9 } from "node:events";

// src/main/browser/address.ts
var isWebUrl = (u) => {
  try {
    return ["http:", "https:"].includes(new URL(u).protocol);
  } catch {
    return false;
  }
};
var isPageUrl = (u) => isWebUrl(u) || u === "about:blank" || u.startsWith("blob:http");
var isFrameUrl = (u) => isPageUrl(u) || u === "about:srcdoc" || u.startsWith("data:");
function addressFor(typed) {
  const t = typed.trim();
  if (!t) return null;
  if (isWebUrl(t)) return t;
  if (/^[a-z][a-z0-9+.-]*:/i.test(t) && !/^localhost:\d/i.test(t) && !/^[\w.-]+:\d+(\/|$)/.test(t)) return null;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/.*)?$/i.test(t)) return `http://${t}`;
  if (/^(\d{1,3}\.){3}\d{1,3}(:\d+)?(\/\S*)?$/.test(t)) return `http://${t}`;
  if (/^[^\s/]+\.[a-z]{2,}(:\d+)?(\/\S*)?$/i.test(t)) return `https://${t}`;
  return `https://www.google.com/search?q=${encodeURIComponent(t)}`;
}

// src/main/browser/page-script.ts
var READ_PAGE = String.raw`(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
  const sel = 'a[href], button, input:not([type=hidden]), textarea, select, [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [role=radio], [role=switch], [role=option], [contenteditable=""], [contenteditable=true], summary';
  const els = [...document.querySelectorAll(sel)].filter(vis).slice(0, 400);
  window.__cvRefs = els;
  const name = (el) => (el.getAttribute("aria-label") || el.innerText || el.value && el.type !== "password" && el.value || el.getAttribute("placeholder") || el.getAttribute("title") || el.getAttribute("alt") || el.getAttribute("name") || "").replace(/\s+/g, " ").trim().slice(0, 120);
  const items = els.map((el, i) => {
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute("role") || (tag === "a" ? "link" : tag === "input" ? (el.type || "text") : tag);
    const out = { ref: i + 1, role, name: name(el) };
    if (tag === "a") out.href = el.href;
    if ((tag === "input" || tag === "textarea") && el.type !== "password" && el.value) out.value = String(el.value).slice(0, 200);
    if (el.type === "password") out.password = true;
    if (el.disabled) out.disabled = true;
    if (el.checked) out.checked = true;
    return out;
  });
  const text = (document.body ? document.body.innerText : "").replace(/\n{3,}/g, "\n\n").slice(0, 20000);
  return { title: document.title, url: location.href, text, items };
})()`;
var LOCATE = (ref) => String.raw`(() => {
  const el = (window.__cvRefs || [])[${ref} - 1];
  if (!el || !el.isConnected) return null;
  el.scrollIntoView({ block: "center", inline: "center" });
  const r = el.getBoundingClientRect();
  const name = (el.getAttribute("aria-label") || el.innerText || el.getAttribute("placeholder") || el.getAttribute("title") || "").replace(/\s+/g, " ").trim().slice(0, 60);
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, top: r.top, width: r.width, height: r.height, name, password: el.type === "password", editable: el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) };
})()`;
var SHOW_ACTION = (box, label, color) => String.raw`(() => {
  const old = document.getElementById("__cv-agent"); if (old) old.remove();
  const host = document.createElement("div"); host.id = "__cv-agent";
  host.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483647";
  const root = host.attachShadow({ mode: "closed" });
  const c = ${JSON.stringify(color)};
  root.innerHTML = '<div style="position:fixed;left:${box.left - 4}px;top:${box.top - 4}px;width:${box.width + 8}px;height:${box.height + 8}px;border:2px solid ' + c + ';border-radius:9px;box-sizing:border-box"></div>'
    + '<svg style="position:fixed;left:${box.x}px;top:${box.y}px" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="' + c + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4.1 12 6"/><path d="m5.1 8-2.9-.8"/><path d="m6 12-1.9 2"/><path d="M7.2 2.2 8 5.1"/><path d="M9.037 9.69a.498.498 0 0 1 .653-.653l11 4.5a.5.5 0 0 1-.074.949l-4.349 1.041a1 1 0 0 0-.74.739l-1.04 4.35a.5.5 0 0 1-.95.074z"/></svg>'
    + '<div style="position:fixed;left:${box.x + 22}px;top:${box.y + 18}px;padding:4px 8px;border-radius:6px;background:' + c + ';color:#fff;font:500 11px/14px system-ui,sans-serif;white-space:nowrap"></div>';
  root.lastChild.textContent = ${JSON.stringify(label)};
  document.documentElement.appendChild(host);
  setTimeout(() => host.remove(), 1800);
  return true;
})()`;
var TYPE_FOCUSED = (text) => String.raw`(() => {
  let a = document.activeElement;
  while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
  if (!a || a === document.body) return "other";
  if (a.tagName === "INPUT" && a.type === "password") return "password";
  if (a.tagName === "IFRAME" || a.tagName === "FRAME") return "frame";
  if (a.tagName === "INPUT" || a.tagName === "TEXTAREA") a.select();
  else if (a.isContentEditable) document.execCommand("selectAll");
  else return "other";
  return document.execCommand("insertText", false, ${JSON.stringify(text)}) ? "ok" : "other";
})()`;
var NAME_OF = (ref) => String.raw`(() => {
  const el = (window.__cvRefs || [])[${ref} - 1];
  if (!el || !el.isConnected) return null;
  return (el.getAttribute("aria-label") || el.innerText || el.getAttribute("placeholder") || el.getAttribute("title") || el.getAttribute("name") || "").replace(/\s+/g, " ").trim().slice(0, 80);
})()`;
var KEY_FOCUSED = (key) => String.raw`(() => {
  let a = document.activeElement;
  while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
  if (!a || a === document.body) return "none";
  if (a.tagName === "INPUT" && a.type === "password") return "password";
  if (a.tagName === "IFRAME" || a.tagName === "FRAME") return "frame";
  const editable = a.isContentEditable || a.tagName === "TEXTAREA" || (a.tagName === "INPUT" && !["checkbox", "radio", "button", "submit", "reset", "range", "color", "file", "image"].includes(a.type));
  if (!editable) return "none";
  ${key === "Space" ? 'document.execCommand("insertText", false, " ")' : key === "Backspace" ? 'document.execCommand("delete")' : 'document.execCommand("forwardDelete")'};
  return "ok";
})()`;

// src/main/browser/pane.ts
var AgentRefused = class extends Error {
};
var OPENAI = /^(gpt-|o\d|codex)/i;
var MAX_TABS = 12;
var MAX_POPUPS = 3;
var APP_KEYS = /* @__PURE__ */ new Set(["b", "k", "n", "f", "m", "1", "2", "3", ",", "w"]);
var IDLE_AFTER_MS = 4e3;
var ISOLATED_WORLD = 1001;
var PASSWORD_REFUSAL = "That's a password field: the app fills passwords in itself (Settings > Browser > Passwords). Ask the user to sign in, or to save the password, instead.";
var BrowserPane = class extends EventEmitter9 {
  constructor(win, workspaceId) {
    super();
    this.win = win;
    this.session = electronSession.fromPartition(`persist:browser-${workspaceId}`);
    this.session.setPermissionRequestHandler((_wc, _p, done) => done(false));
    this.session.setPermissionCheckHandler(() => false);
    this.session.setDevicePermissionHandler(() => false);
    this.session.on("select-hid-device", (e, _d, done) => (e.preventDefault(), done()));
    this.session.on("select-serial-port", (e, _l, _wc, done) => (e.preventDefault(), done("")));
    this.session.on("select-usb-device", (e, _d, done) => (e.preventDefault(), done()));
    this.session.on("will-download", (e) => e.preventDefault());
    this.session.setUserAgent(this.session.getUserAgent().replace(/\s(Electron|conversations)\/\S+/gi, ""));
  }
  win;
  tabs = /* @__PURE__ */ new Map();
  order = [];
  activeId = null;
  bounds = null;
  shown = false;
  session;
  popups = 0;
  lastPageTab = 0;
  lastPopup = 0;
  lastBounds = null;
  watched = /* @__PURE__ */ new WeakSet();
  get partition() {
    return this.session;
  }
  state() {
    const active = this.activeId != null ? this.tabs.get(this.activeId) : void 0;
    const h = active?.view.webContents.navigationHistory;
    return {
      open: this.tabs.size > 0,
      shown: this.shown && this.tabs.size > 0,
      tabs: this.order.map((id) => ({ ...this.tabs.get(id).tab })),
      activeId: this.activeId,
      canGoBack: !!h?.canGoBack(),
      canGoForward: !!h?.canGoForward()
    };
  }
  changed() {
    this.emit("state", this.state());
  }
  /** A new tab with this address, made the active one (unless background), and the pane shown (unless show is false). */
  open(url, opts = {}) {
    if (!isWebUrl(url) || this.tabs.size >= MAX_TABS) return null;
    const view = new WebContentsView({ webPreferences: { session: this.session, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: true } });
    view.setBorderRadius?.(0);
    view.setBounds(this.offstage());
    const wc = view.webContents;
    const id = wc.id;
    const tab = { id, url, title: url, loading: true, agent: null };
    this.tabs.set(id, { view, tab });
    this.order.push(id);
    this.guard(wc);
    wc.on("page-title-updated", (_e, title) => (tab.title = title, this.changed()));
    wc.on("did-start-loading", () => (tab.loading = true, this.changed()));
    wc.on("did-stop-loading", () => (tab.loading = false, this.changed()));
    wc.on("did-navigate", (_e, u) => (tab.url = u, this.changed()));
    wc.on("did-navigate-in-page", (_e, u) => (tab.url = u, this.changed()));
    wc.on("did-fail-load", (_e, code, desc, u, main) => {
      if (!main || code === -3) return;
      tab.loading = false;
      tab.title = `Couldn't open ${hostOf(u)} (${desc})`;
      this.changed();
    });
    wc.on("render-process-gone", () => {
      tab.loading = false;
      tab.title = "This page stopped working. Reload it.";
      this.changed();
    });
    wc.on("before-input-event", (e, input) => {
      if (input.type !== "keyDown" || !(input.control || input.meta)) return;
      if (!APP_KEYS.has(input.key.toLowerCase())) return;
      e.preventDefault();
      this.emit("shortcut", { key: input.key, control: input.control, meta: input.meta, shift: input.shift, alt: input.alt });
    });
    void wc.loadURL(url).catch(() => {
    });
    if (!opts.background || this.activeId == null) this.select(id);
    else this.changed();
    if (opts.show !== false) this.setShown(true);
    return id;
  }
  /** What a page may not do: open windows of its own (they open as tabs here), or leave the web. */
  guard(wc) {
    wc.setWindowOpenHandler(({ url, disposition }) => {
      if (!isPageUrl(url)) return { action: "deny" };
      const now = Date.now();
      if (disposition === "new-window" && this.popups < MAX_POPUPS && now - this.lastPopup > 1e3) {
        this.popups++;
        this.lastPopup = now;
        return { action: "allow", overrideBrowserWindowOptions: { width: 520, height: 680, autoHideMenuBar: true, parent: this.win() ?? void 0, webPreferences: { session: this.session, sandbox: true, contextIsolation: true, nodeIntegration: false } } };
      }
      if (isWebUrl(url) && now - this.lastPageTab > 1e3) {
        this.lastPageTab = now;
        setImmediate(() => this.open(url, { show: false, background: true }));
      }
      return { action: "deny" };
    });
    wc.on("did-create-window", (child) => {
      const titled = () => {
        if (child.isDestroyed()) return;
        const u = child.webContents.getURL();
        const own = isWebUrl(u) ? hostOf(u) : u.startsWith("blob:") ? hostOf(u.slice(5)) : "";
        child.setTitle(own || `${hostOf(wc.getURL())} (a window it opened)`);
      };
      child.webContents.on("page-title-updated", (e) => (e.preventDefault(), titled()));
      child.webContents.on("did-navigate", titled);
      titled();
      child.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      this.guardNavigation(child.webContents);
      child.once("closed", () => this.popups = Math.max(0, this.popups - 1));
    });
    this.guardNavigation(wc);
  }
  /** Pages stay on the web: no file://, no app protocols, no other apps. */
  guardNavigation(wc) {
    wc.on("will-navigate", (e, url) => {
      if (!isPageUrl(url)) e.preventDefault();
    });
    wc.on("will-redirect", (e, url) => {
      if (!isPageUrl(url)) e.preventDefault();
    });
    wc.on("will-frame-navigate", (e) => {
      if (!(e.isMainFrame ? isPageUrl(e.url) : isFrameUrl(e.url))) e.preventDefault();
    });
    wc.on("select-bluetooth-device", (e, _l, done) => (e.preventDefault(), done("")));
    wc.on("will-attach-webview", (e) => e.preventDefault());
  }
  select(id) {
    if (!this.tabs.has(id)) return;
    this.activeId = id;
    this.place();
    this.changed();
  }
  close(id) {
    const t = this.tabs.get(id);
    if (!t) return;
    this.win()?.contentView.removeChildView(t.view);
    t.view.webContents.close();
    this.tabs.delete(id);
    const o = this.owners.get(id);
    if (o?.idle) clearTimeout(o.idle);
    this.owners.delete(id);
    this.order = this.order.filter((x) => x !== id);
    if (this.activeId === id) this.activeId = this.order[this.order.length - 1] ?? null;
    if (!this.tabs.size) this.shown = false;
    this.place();
    this.changed();
  }
  navigate(typed) {
    const url = addressFor(typed);
    if (!url) return false;
    const t = this.activeId != null ? this.tabs.get(this.activeId) : void 0;
    if (!t) return this.open(url) != null;
    void t.view.webContents.loadURL(url).catch(() => {
    });
    return true;
  }
  back() {
    this.active()?.navigationHistory.goBack();
  }
  forward() {
    this.active()?.navigationHistory.goForward();
  }
  reload() {
    this.active()?.reload();
  }
  active() {
    return this.activeId != null ? this.tabs.get(this.activeId)?.view.webContents ?? null : null;
  }
  /** Beside the chat, or collapsed to the chip. */
  setShown(shown2) {
    this.shown = shown2 && this.tabs.size > 0;
    this.place();
    this.changed();
  }
  /** Where the window's placeholder is (CSS px); null: nowhere to show it right now. */
  setBounds(b) {
    this.bounds = b && b.width > 0 && b.height > 0 ? b : null;
    if (this.bounds) this.lastBounds = this.bounds;
    this.place();
  }
  /** A tab's size while it's out of the window: the spot's last size, or a laptop's. */
  offstage() {
    const zoom = this.win()?.webContents.getZoomFactor() ?? 1;
    const b = this.bounds ?? this.lastBounds;
    return { x: 0, y: 0, width: Math.round((b?.width ?? 1280) * zoom), height: Math.round((b?.height ?? 800) * zoom) };
  }
  /** The active tab where the placeholder is; every other tab out of the window. */
  place() {
    const win = this.win();
    if (!win || win.isDestroyed()) return;
    const zoom = win.webContents.getZoomFactor();
    if (!this.watched.has(win)) {
      this.watched.add(win);
      for (const ev of ["hide", "show", "minimize", "restore"]) win.on(ev, () => this.place());
    }
    const away = !win.isVisible() || win.isMinimized();
    for (const { view } of this.tabs.values()) view.webContents.audioMuted = away;
    for (const [id, { view }] of this.tabs) {
      const on = id === this.activeId && this.shown && !!this.bounds;
      if (on) {
        if (!win.contentView.children.includes(view)) win.contentView.addChildView(view);
        const b = this.bounds;
        view.setBounds({ x: Math.round(b.x * zoom), y: Math.round(b.y * zoom), width: Math.round(b.width * zoom), height: Math.round(b.height * zoom) });
        view.setVisible(true);
      } else if (win.contentView.children.includes(view)) {
        view.setVisible(false);
        win.contentView.removeChildView(view);
        view.setBounds(this.offstage());
      }
    }
  }
  // ------------------------------------------------------------ a model using the browser
  /** Which tab is whose (a chat's key), and whether you've taken it over. */
  owners = /* @__PURE__ */ new Map();
  /** Open a model's tabs beside the chat, or keep them to the chip (Settings > Browser). */
  showForModels = false;
  ownTab(key) {
    let found = null;
    for (const [id, o] of this.owners) if (o.key === key && this.tabs.has(id)) found = id;
    return found;
  }
  agentState(id, state, action = null) {
    const t = this.tabs.get(id), o = this.owners.get(id);
    if (!t || !o) return;
    t.tab.agent = { company: OPENAI.test(o.owner.model) ? "OpenAI" : "Anthropic", model: o.owner.model, conversationId: o.owner.conversationId, state: o.takenOver ? "paused" : state, action: o.takenOver ? null : action };
    if (o.idle) clearTimeout(o.idle);
    o.idle = state === "working" ? setTimeout(() => this.agentState(id, "idle"), IDLE_AFTER_MS) : null;
    this.changed();
  }
  /** The chat's tab, ready for it: none yet, taken over, or gone are reasons it can't act. */
  usable(key, owner) {
    const id = this.ownTab(key);
    if (id == null) throw new AgentRefused("No page is open in the browser for this chat yet: open one with browser_open first.");
    const o = this.owners.get(id);
    o.owner = owner;
    if (o.takenOver) throw new AgentRefused("The user has taken over this browser tab. Wait until they hand it back, or ask them what they need.");
    return { id, wc: this.tabs.get(id).view.webContents };
  }
  /** Checked again right before input goes to the page: you may have taken over meanwhile. */
  stillUsable(id) {
    const o = this.owners.get(id);
    if (!o || !this.tabs.has(id)) throw new AgentRefused("This browser tab was closed.");
    if (o.takenOver) throw new AgentRefused("The user has taken over this browser tab. Wait until they hand it back, or ask them what they need.");
  }
  settled(wc, ms = 15e3) {
    if (!wc.isLoading()) return Promise.resolve();
    return new Promise((ok) => {
      const t = setTimeout(done, ms);
      function done() {
        clearTimeout(t);
        wc.off("did-stop-loading", done);
        ok();
      }
      wc.on("did-stop-loading", done);
    });
  }
  /** Opens a page for a chat: in its own tab (made for it the first time). */
  async agentOpen(key, owner, url) {
    if (!isWebUrl(url)) throw new AgentRefused("Only http and https addresses can be opened.");
    let id = this.ownTab(key);
    if (id == null) {
      const made = this.open(url, { show: this.showForModels || this.shown, background: this.shown });
      if (made == null) throw new AgentRefused(`The browser has ${MAX_TABS} tabs open, its most. Ask the user to close some.`);
      id = made;
      this.owners.set(id, { key, owner, takenOver: false, idle: null });
    } else {
      this.usable(key, owner);
      void this.tabs.get(id).view.webContents.loadURL(url).catch(() => {
      });
    }
    this.agentState(id, "working", `opening ${hostOf(url)}`);
    const wc = this.tabs.get(id).view.webContents;
    await this.settled(wc);
    return { url: wc.getURL(), title: wc.getTitle() };
  }
  async agentRead(key, owner) {
    const { id, wc } = this.usable(key, owner);
    this.agentState(id, "working", "reading the page");
    await this.settled(wc);
    return wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: READ_PAGE }]);
  }
  async locate(wc, ref) {
    const at = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: LOCATE(Math.floor(ref)) }]);
    if (!at) throw new AgentRefused(`Element ${ref} isn't on the page any more: read the page again (browser_read) for fresh numbers.`);
    return at;
  }
  async show(id, wc, at, verb, name) {
    const o = this.owners.get(id);
    const who = OPENAI.test(o.owner.model) ? "Codex" : "Claude";
    const color = OPENAI.test(o.owner.model) ? "#10a37f" : "#d97757";
    const action = `${verb}${name ? ` ${name}` : ""}`;
    this.agentState(id, "working", action);
    await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: SHOW_ACTION(at, `${who} \xB7 ${action}`, color) }]).catch(() => {
    });
  }
  async clickAt(wc, x, y) {
    const p = { x: Math.round(x), y: Math.round(y) };
    wc.sendInputEvent({ type: "mouseMove", ...p });
    wc.sendInputEvent({ type: "mouseDown", ...p, button: "left", clickCount: 1 });
    wc.sendInputEvent({ type: "mouseUp", ...p, button: "left", clickCount: 1 });
  }
  async agentClick(key, owner, ref) {
    const { id, wc } = this.usable(key, owner);
    const at = await this.locate(wc, ref);
    await this.show(id, wc, at, "clicking", at.name);
    this.stillUsable(id);
    await this.clickAt(wc, at.x, at.y);
    await new Promise((r) => setTimeout(r, 400));
    await this.settled(wc);
    return { url: wc.getURL(), title: wc.getTitle() };
  }
  async agentType(key, owner, ref, text, submit) {
    const { id, wc } = this.usable(key, owner);
    const at = await this.locate(wc, ref);
    if (at.password) throw new AgentRefused(PASSWORD_REFUSAL);
    if (!at.editable) throw new AgentRefused(`Element ${ref} isn't a field you can type in.`);
    await this.show(id, wc, at, "typing in", at.name);
    this.stillUsable(id);
    await this.clickAt(wc, at.x, at.y);
    await new Promise((r) => setTimeout(r, 150));
    this.stillUsable(id);
    const typed = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: TYPE_FOCUSED(text) }]).catch(() => "other");
    if (typed === "password") throw new AgentRefused(PASSWORD_REFUSAL);
    if (typed === "frame") throw new AgentRefused("That field is inside a frame from another page, which the browser doesn't type into for you. Ask the user to fill it in.");
    if (typed !== "ok") throw new AgentRefused(`Element ${ref} didn't take the typing. Read the page again, or ask the user to fill it in.`);
    if (submit) await this.agentKey(key, owner, "Enter");
    await new Promise((r) => setTimeout(r, 300));
    await this.settled(wc);
    return { url: wc.getURL(), title: wc.getTitle() };
  }
  async agentKey(key, owner, keyName) {
    const { id, wc } = this.usable(key, owner);
    const allowed = ["Enter", "Tab", "Escape", "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End", "Space"];
    if (!allowed.includes(keyName)) throw new AgentRefused(`Only these keys: ${allowed.join(", ")}.`);
    this.agentState(id, "working", `pressing ${keyName}`);
    this.stillUsable(id);
    if (keyName === "Backspace" || keyName === "Delete" || keyName === "Space") {
      const r = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: KEY_FOCUSED(keyName) }]).catch(() => "frame");
      if (r === "password") throw new AgentRefused(PASSWORD_REFUSAL);
      if (r === "frame") throw new AgentRefused("The keyboard is in a frame from another page, which the browser doesn't type into for you.");
      if (r === "ok") {
        await new Promise((r2) => setTimeout(r2, 100));
        return;
      }
      this.stillUsable(id);
    }
    const code = keyName === "Space" ? " " : keyName;
    wc.sendInputEvent({ type: "keyDown", keyCode: code });
    if (keyName === "Enter" || keyName === "Space") wc.sendInputEvent({ type: "char", keyCode: keyName === "Enter" ? "\r" : " " });
    wc.sendInputEvent({ type: "keyUp", keyCode: code });
    await new Promise((r) => setTimeout(r, 300));
    await this.settled(wc);
  }
  async agentScroll(key, owner, direction) {
    const { id, wc } = this.usable(key, owner);
    this.agentState(id, "working", `scrolling ${direction}`);
    await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: `window.scrollBy({ top: ${direction === "down" ? 1 : -1} * Math.round(innerHeight * 0.8) })` }]);
  }
  async agentBack(key, owner) {
    const { id, wc } = this.usable(key, owner);
    this.agentState(id, "working", "going back");
    wc.navigationHistory.goBack();
    await new Promise((r) => setTimeout(r, 300));
    await this.settled(wc);
    return { url: wc.getURL(), title: wc.getTitle() };
  }
  async agentScreenshot(key, owner) {
    const { id, wc } = this.usable(key, owner);
    this.agentState(id, "working", "looking at the page");
    const view = this.tabs.get(id).view;
    const win = this.win();
    const inWindow = !!win?.contentView.children.includes(view);
    const timeout = (p) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("the page didn't draw in time")), 1e4))]);
    let img;
    if (inWindow || !win) img = await timeout(wc.capturePage());
    else {
      const size = this.offstage();
      win.contentView.addChildView(view, 0);
      view.setBounds({ x: -size.width - 50, y: 0, width: size.width, height: size.height });
      view.setVisible(true);
      try {
        await new Promise((r) => setTimeout(r, 150));
        img = await timeout(wc.capturePage());
      } finally {
        if (!(id === this.activeId && this.shown && this.bounds)) {
          view.setVisible(false);
          win.contentView.removeChildView(view);
          view.setBounds(size);
        } else this.place();
      }
    }
    if (img.getSize().width > 1280) img = img.resize({ width: 1280 });
    return img.toPNG().toString("base64");
  }
  /** A chat's question for you about this tab is waiting (its card), or answered. */
  agentWaiting(key, waiting) {
    const id = this.ownTab(key);
    if (id != null) this.agentState(id, waiting ? "waiting" : "idle");
  }
  /** The chat closed: its tab stays, as an ordinary tab. */
  releaseKey(key) {
    for (const [id, o] of [...this.owners]) {
      if (o.key !== key) continue;
      if (o.idle) clearTimeout(o.idle);
      this.owners.delete(id);
      const t = this.tabs.get(id);
      if (t) t.tab.agent = null;
    }
    this.changed();
  }
  /** What a tool call would do, in words for its approval card: the site, and the element's name. */
  async describe(key, tool, args) {
    const id = this.ownTab(key);
    const wc = id != null ? this.tabs.get(id).view.webContents : null;
    const host = tool === "browser_open" ? hostOf(String(args.url ?? "")) : wc ? hostOf(wc.getURL()) : null;
    let target = null;
    if (wc && typeof args.ref === "number" && Number.isFinite(args.ref)) target = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: NAME_OF(Math.floor(args.ref)) }]).catch(() => null);
    return { host, target };
  }
  /** You take the tab over: the model can't act in it until you hand it back. */
  takeOver(tabId) {
    const o = this.owners.get(tabId);
    if (!o) return;
    o.takenOver = true;
    this.agentState(tabId, "paused");
    this.select(tabId);
    this.setShown(true);
  }
  handBack(tabId) {
    const o = this.owners.get(tabId);
    if (!o) return;
    o.takenOver = false;
    this.agentState(tabId, "idle");
  }
  /** The window closed: every tab goes. */
  dispose() {
    for (const id of [...this.order]) this.close(id);
  }
};
var hostOf = (u) => {
  try {
    return new URL(u).host;
  } catch {
    return u;
  }
};

// src/main/browser/tools.ts
import http from "node:http";
import { randomBytes } from "node:crypto";
var TOOLS = [
  { name: "browser_open", description: "Open a web page in the user's built-in browser (beside the chat), in this chat's own tab. Signed in as the user on sites they use. Returns the page's title and address.", inputSchema: { type: "object", properties: { url: { type: "string", description: "An http or https address." } }, required: ["url"] }, annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true } },
  { name: "browser_read", description: "Read the page in this chat's tab: its text, and the links, buttons and fields on it, each with a number (ref) to use with browser_click and browser_type. Read again after the page changes.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true, openWorldHint: true } },
  { name: "browser_click", description: "Click an element by its number from browser_read. The user sees a ring and a cursor on it.", inputSchema: { type: "object", properties: { ref: { type: "number" } }, required: ["ref"] }, annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true } },
  { name: "browser_type", description: "Type text into a field by its number from browser_read, replacing what was there; submit presses Enter after. Password fields are refused: the app fills those in itself.", inputSchema: { type: "object", properties: { ref: { type: "number" }, text: { type: "string" }, submit: { type: "boolean" } }, required: ["ref", "text"] }, annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true } },
  { name: "browser_press", description: "Press a key in the page: Enter, Tab, Escape, Backspace, Delete, arrows, PageUp, PageDown, Home, End or Space.", inputSchema: { type: "object", properties: { key: { type: "string" } }, required: ["key"] }, annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true } },
  { name: "browser_scroll", description: "Scroll the page up or down by most of a screen.", inputSchema: { type: "object", properties: { direction: { type: "string", enum: ["up", "down"] } }, required: ["direction"] }, annotations: { readOnlyHint: true, openWorldHint: true } },
  { name: "browser_back", description: "Go back to the previous page in this chat's tab.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true, openWorldHint: true } },
  { name: "browser_screenshot", description: "See the page in this chat's tab as an image (when its text isn't enough).", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true, openWorldHint: true } }
];
var queues = /* @__PURE__ */ new Map();
function runTool(pane, key, owner, name, args) {
  const run3 = (queues.get(key) ?? Promise.resolve()).then(() => runToolNow(pane, key, owner, name, args));
  const tail = run3.catch(() => {
  });
  queues.set(key, tail);
  void tail.then(() => queues.get(key) === tail && queues.delete(key));
  return run3;
}
async function runToolNow(pane, key, owner, name, args) {
  const text = (v) => ({ content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v) }] });
  const num = (v) => typeof v === "number" && Number.isFinite(v) ? v : NaN;
  try {
    switch (name) {
      case "browser_open":
        return text(await pane.agentOpen(key, owner, String(args.url ?? "")));
      case "browser_read": {
        const r = await pane.agentRead(key, owner);
        return text(`${r.title}
${r.url}

${r.text}

Elements (ref, role, name):
${JSON.stringify(r.items)}`);
      }
      case "browser_click":
        return text(await pane.agentClick(key, owner, num(args.ref)));
      case "browser_type":
        return text(await pane.agentType(key, owner, num(args.ref), String(args.text ?? "").slice(0, 1e4), args.submit === true));
      case "browser_press":
        await pane.agentKey(key, owner, String(args.key ?? ""));
        return text("done");
      case "browser_scroll":
        await pane.agentScroll(key, owner, args.direction === "up" ? "up" : "down");
        return text("done");
      case "browser_back":
        return text(await pane.agentBack(key, owner));
      case "browser_screenshot":
        return { content: [{ type: "image", data: await pane.agentScreenshot(key, owner), mimeType: "image/png" }] };
      default:
        return { content: [{ type: "text", text: `No tool called ${name}` }], isError: true };
    }
  } catch (e) {
    const msg = e instanceof AgentRefused ? e.message : `The browser couldn't do that: ${e.message}`;
    return { content: [{ type: "text", text: msg }], isError: true };
  }
}
async function startToolServer(pane, owners2, version) {
  const secret = randomBytes(24).toString("base64url");
  const server = http.createServer((req, res) => {
    const reply = (status, body) => {
      res.writeHead(status, body === void 0 ? {} : { "content-type": "application/json" });
      res.end(body === void 0 ? void 0 : JSON.stringify(body));
    };
    const m = /^\/mcp\/([\w-]+)\/([\w-]{8,80})$/.exec(req.url ?? "");
    if (!m || m[1] !== secret || !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "")) return reply(404);
    if (req.method !== "POST") return reply(405);
    const key = m[2];
    let raw = "";
    req.on("data", (c) => {
      raw += c;
      if (raw.length > 1e6) req.destroy();
    });
    req.on("end", async () => {
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return reply(400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      }
      const ok = (result) => reply(200, { jsonrpc: "2.0", id: msg.id, result });
      if (msg.id === void 0) return reply(202);
      switch (msg.method) {
        case "initialize":
          return ok({ protocolVersion: msg.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "conversations-browser", version }, instructions: "The user's built-in browser in the Conversations app, beside the chat. Prefer it to fetching pages: it is signed in as the user." });
        case "ping":
          return ok({});
        case "tools/list":
          return ok({ tools: TOOLS });
        case "tools/call": {
          const owner = owners2(key);
          if (!owner) return ok({ content: [{ type: "text", text: "This chat isn't open in the app any more." }], isError: true });
          return ok(await runTool(pane(), key, owner, msg.params?.name ?? "", msg.params?.arguments ?? {}));
        }
        default:
          return reply(200, { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } });
      }
    });
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const port = server.address().port;
  return {
    urlFor: (key) => `http://127.0.0.1:${port}/mcp/${secret}/${key}`,
    close: () => server.close()
  };
}

// src/main/chat/finish-signin.ts
function expectedCallback(authorizationUrl) {
  try {
    const back = new URL(authorizationUrl).searchParams.get("redirect_uri");
    if (!back) return null;
    const u = new URL(back);
    if (u.protocol !== "http:" || !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname)) return null;
    return `${u.origin}${u.pathname}`;
  } catch {
    return null;
  }
}
function isExpectedCallback(expected, pasted) {
  if (!expected) return false;
  try {
    const u = new URL(pasted);
    return `${u.origin}${u.pathname}` === expected;
  } catch {
    return false;
  }
}
async function openCallback(url, fetcher = fetch, timeoutMs = 15e3) {
  try {
    const res = await fetcher(url, { signal: AbortSignal.timeout(timeoutMs), redirect: "manual" });
    return res.status >= 200 && res.status < 400 ? { ok: true } : { ok: false, err: `The sign-in on this PC answered ${res.status}. Try Sign in again.` };
  } catch (e) {
    return { ok: false, err: `Nothing on this PC was waiting for that sign-in any more (${e.message}). Try Sign in again.` };
  }
}

// src/main/automations/runner.ts
import fs34 from "node:fs";
import path35 from "node:path";
import { randomUUID as randomUUID6 } from "node:crypto";

// src/shared/schedule.ts
var HOUR_STEPS = [1, 2, 3, 4, 6, 8, 12];
var TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
function isSchedule(v) {
  if (!v || typeof v !== "object") return false;
  const s = v;
  const time2 = typeof s.time === "string" && TIME.test(s.time);
  switch (s.kind) {
    case "daily":
    case "weekdays":
      return time2;
    case "weekly":
      return time2 && Number.isInteger(s.day) && s.day >= 0 && s.day <= 6;
    case "monthly":
      return time2 && Number.isInteger(s.date) && s.date >= 1 && s.date <= 28;
    case "hours":
      return HOUR_STEPS.includes(s.every);
    default:
      return false;
  }
}
var hm = (time2) => time2.split(":").map(Number);
function runOn(s, d) {
  const wd = d.getDay();
  if (s.kind === "weekdays") return wd >= 1 && wd <= 5;
  if (s.kind === "weekly") return wd === s.day;
  if (s.kind === "monthly") return d.getDate() === s.date;
  return true;
}
function nextRun(s, after) {
  if (s.kind === "hours") {
    const t = new Date(after);
    t.setMinutes(0, 0, 0);
    do
      t.setHours(t.getHours() + 1);
    while (t.getHours() % s.every !== 0);
    return t;
  }
  const [h, m] = hm(s.time);
  const d = new Date(after);
  d.setHours(h, m, 0, 0);
  if (d <= after) d.setDate(d.getDate() + 1);
  for (let i = 0; i < 400 && !runOn(s, d); i++) d.setDate(d.getDate() + 1);
  d.setHours(h, m, 0, 0);
  return d;
}
function lastDue(s, since, now) {
  let t = nextRun(s, new Date(since.getTime() - 1));
  if (t > now) return null;
  for (; ; ) {
    const n = nextRun(s, t);
    if (n > now) return t;
    t = n;
  }
}

// src/main/automations/runner.ts
var LATE_OK_MS = 10 * 6e4;
var KEEP_RUNS = 300;
var BUSY = /* @__PURE__ */ new Set(["starting", "thinking", "running-tool", "writing", "waiting-approval"]);
var AutomationRunner = class {
  constructor(d) {
    this.d = d;
    this.data = this.load();
  }
  d;
  data;
  timer = null;
  /** Runs whose chat has been seen working (an idle status before that is the start, not the end). */
  seenBusy = /* @__PURE__ */ new Set();
  /** Approvals already told about, by request id. */
  told = /* @__PURE__ */ new Set();
  finishing = /* @__PURE__ */ new Map();
  /** Chats seen working before a run knew its chat's id (its first statuses come first). */
  busyEarly = /* @__PURE__ */ new Set();
  /** A move to the other company at a usage limit, under way for a run's chat. */
  switching = /* @__PURE__ */ new Map();
  now() {
    return this.d.now?.() ?? /* @__PURE__ */ new Date();
  }
  load() {
    try {
      const v = JSON.parse(fs34.readFileSync(this.d.file, "utf8"));
      const runs = Array.isArray(v.runs) ? v.runs : [];
      for (const r of runs)
        if (r.state === "running" || r.state === "waiting") Object.assign(r, { state: "failed", endedAt: r.endedAt ?? (/* @__PURE__ */ new Date()).toISOString(), summary: "Stopped: the app closed during the run" });
      return { automations: Array.isArray(v.automations) ? v.automations : [], runs };
    } catch {
      return { automations: [], runs: [] };
    }
  }
  save() {
    this.data.runs = this.data.runs.slice(-KEEP_RUNS);
    try {
      fs34.mkdirSync(path35.dirname(this.d.file), { recursive: true });
      const tmp = `${this.d.file}.${process.pid}.tmp`;
      fs34.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
      fs34.renameSync(tmp, this.d.file);
    } catch (e) {
      this.d.log(`couldn't save the automations: ${e.message}`);
    }
    this.d.changed();
  }
  // ------------------------------------------------------------ the list
  list() {
    return { automations: this.data.automations, runs: this.data.runs };
  }
  get(id) {
    return this.data.automations.find((a) => a.id === id) ?? null;
  }
  create(a) {
    const made = { ...a, id: randomUUID6(), machine: a.machine ?? this.d.machine(), createdAt: this.now().toISOString(), lastAt: null };
    this.data.automations.push(made);
    this.save();
    return made;
  }
  update(id, patch) {
    const a = this.get(id);
    if (!a) return null;
    Object.assign(a, patch);
    if (patch.schedule) a.lastAt = this.now().toISOString();
    this.save();
    return a;
  }
  remove(id) {
    this.data.automations = this.data.automations.filter((a) => a.id !== id);
    this.data.runs = this.data.runs.filter((r) => r.automationId !== id);
    this.save();
  }
  markReviewed(runId) {
    const r = this.data.runs.find((x) => x.id === runId);
    if (r && !r.reviewed) {
      r.reviewed = true;
      this.save();
    }
  }
  /** When it runs next on this PC (null: paused, or another PC's). */
  next(a) {
    if (a.paused || a.machine !== this.d.machine()) return null;
    return nextRun(a.schedule, new Date(a.lastAt ?? a.createdAt));
  }
  // ------------------------------------------------------------ the clock
  start(everyMs = 3e4) {
    this.stop();
    this.tick();
    this.timer = setInterval(() => this.tick(), everyMs);
    this.timer.unref?.();
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
  /** Runs what is due now; notes as skipped what was due while the app was closed. */
  tick() {
    if (this.d.ready && !this.d.ready()) return;
    const now = this.now();
    for (const a of this.data.automations) {
      if (a.paused || a.machine !== this.d.machine()) continue;
      const since = new Date(a.lastAt ?? a.createdAt);
      const due = lastDue(a.schedule, new Date(since.getTime() + 1), now);
      if (!due) continue;
      a.lastAt = due.toISOString();
      if (now.getTime() - due.getTime() > LATE_OK_MS) {
        this.data.runs.push({ id: randomUUID6(), automationId: a.id, at: due.toISOString(), endedAt: due.toISOString(), conversationId: null, state: "skipped", summary: `Skipped: ${this.d.machine()} was off`, files: null, durationMs: null, switchedTo: null, reviewed: true });
        this.d.log(`${a.name}: the ${due.toISOString()} run was missed (the app was closed)`);
        this.save();
      } else
        void this.run(a, due).then((r) => {
          if ("err" in r) {
            this.data.runs.push({ id: randomUUID6(), automationId: a.id, at: due.toISOString(), endedAt: due.toISOString(), conversationId: null, state: "skipped", summary: "Skipped: the last run was still going", files: null, durationMs: null, switchedTo: null, reviewed: true });
            this.save();
          }
        });
    }
  }
  /** Starts a run now (Run now, Test run, or its time came). */
  async run(a, at = this.now()) {
    if (this.data.runs.some((r2) => r2.automationId === a.id && (r2.state === "running" || r2.state === "waiting"))) return { err: "It is running already." };
    const run3 = { id: randomUUID6(), automationId: a.id, at: at.toISOString(), endedAt: null, conversationId: null, state: "running", summary: null, files: null, durationMs: null, switchedTo: null, reviewed: false };
    this.data.runs.push(run3);
    this.save();
    const r = await this.d.start(a).catch((e) => ({ ok: false, err: e.message, conversationId: void 0 }));
    if (!r.ok || !r.conversationId) {
      Object.assign(run3, { state: "failed", endedAt: this.now().toISOString(), summary: `Didn't start: ${r.err ?? "unknown"}` });
      this.save();
      if (a.tellMe !== "never") this.d.notify(`${a.name} didn't start`, r.err ?? "", null);
      return run3;
    }
    run3.conversationId = r.conversationId;
    this.d.log(`${a.name}: run started (${r.conversationId.slice(0, 8)})`);
    this.save();
    if (this.busyEarly.delete(r.conversationId)) this.seenBusy.add(run3.id);
    const now = this.d.status(r.conversationId);
    if (now) this.onStatus(r.conversationId, now);
    return run3;
  }
  runFor(conversationId) {
    return this.data.runs.find((r) => r.conversationId === conversationId && (r.state === "running" || r.state === "waiting")) ?? null;
  }
  /** A run's chat stopped at a usage limit and may move to the other company: the run waits for that. */
  switchPending(conversationId, done) {
    if (!this.runFor(conversationId)) return;
    const p = Promise.race([done.catch(() => {
    }), new Promise((ok) => setTimeout(ok, 6e4).unref?.())]).finally(() => this.switching.delete(conversationId));
    this.switching.set(conversationId, p);
  }
  /** The run's chat moved to the other company at a usage limit. */
  switched(conversationId, model) {
    const r = this.runFor(conversationId);
    if (!r) return;
    r.switchedTo = model;
    this.save();
  }
  /** Every chat's status: a run's chat working, waiting for you, or finished. */
  onStatus(conversationId, s) {
    const run3 = this.runFor(conversationId);
    if (!run3) {
      if (conversationId && BUSY.has(s.state) && this.data.runs.some((r) => r.state === "running" && !r.conversationId)) {
        this.busyEarly.add(conversationId);
        if (this.busyEarly.size > 20) this.busyEarly.delete(this.busyEarly.values().next().value);
      }
      return;
    }
    const a = this.get(run3.automationId);
    if (BUSY.has(s.state)) {
      this.seenBusy.add(run3.id);
      const t2 = this.finishing.get(run3.id);
      if (t2) clearTimeout(t2);
      this.finishing.delete(run3.id);
    }
    if (s.permission) {
      if (run3.state !== "waiting") {
        run3.state = "waiting";
        this.save();
      }
      if (!this.told.has(s.permission.requestId)) {
        this.told.add(s.permission.requestId);
        if (a?.tellMe !== "never") this.d.notify(`${a?.name ?? "An automation"} needs your OK`, s.permission.title ?? "It is waiting for you to allow or deny something.", conversationId);
      }
      return;
    }
    if (run3.state === "waiting") {
      run3.state = "running";
      this.save();
    }
    if (!this.seenBusy.has(run3.id) || s.state !== "idle" && s.state !== "error") return;
    const atLimit = s.state === "error" && s.error?.kind === "limit";
    const t = setTimeout(
      () => {
        const moving = this.switching.get(conversationId);
        if (moving) void moving.then(() => this.finish(run3, conversationId));
        else void this.finish(run3, conversationId);
      },
      atLimit ? 1500 : 0
    );
    this.finishing.set(run3.id, t);
  }
  async finish(run3, conversationId) {
    this.finishing.delete(run3.id);
    if (run3.state !== "running" && run3.state !== "waiting") return;
    await new Promise((ok) => setTimeout(ok, this.d.settleMs ?? 600));
    const s = this.d.status(conversationId);
    if (s && (BUSY.has(s.state) || s.permission)) return;
    if (run3.state !== "running" && run3.state !== "waiting") return;
    const a = this.get(run3.automationId);
    const failed = s?.state === "error";
    run3.state = failed ? "failed" : "done";
    run3.endedAt = this.now().toISOString();
    run3.durationMs = Date.parse(run3.endedAt) - Date.parse(run3.at);
    run3.files = await this.d.files(conversationId).catch(() => null);
    const said = this.d.summary(conversationId);
    run3.summary = failed ? `Stopped: ${s?.error?.title ?? "an error"}` : said ? said.slice(0, 160) : "Done";
    this.seenBusy.delete(run3.id);
    this.save();
    this.d.log(`${a?.name ?? run3.automationId}: run ${run3.state}`);
    if (a && (a.tellMe === "always" || failed && a.tellMe !== "never")) this.d.notify(failed ? `${a.name} stopped` : `${a.name} is done`, run3.summary ?? "", conversationId);
  }
};

// src/main/automations/last-reply.ts
import fs35 from "node:fs";
var TAIL = 256 * 1024;
function lastReplyLine(file4) {
  if (!file4) return null;
  let text;
  try {
    const fd = fs35.openSync(file4, "r");
    try {
      const size = fs35.fstatSync(fd).size;
      const start = Math.max(0, size - TAIL);
      const buf = Buffer.alloc(size - start);
      fs35.readSync(fd, buf, 0, buf.length, start);
      text = buf.toString("utf8");
    } finally {
      fs35.closeSync(fd);
    }
  } catch {
    return null;
  }
  const lines = text.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    let e;
    try {
      e = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    if (e.type !== "assistant" || e.isSidechain) continue;
    const content = Array.isArray(e.message?.content) ? e.message.content : [];
    const said = content.filter((b) => b.type === "text" && typeof b.text === "string").map((b) => b.text).join("\n");
    const last2 = said.split(/\r?\n/).map((l) => l.replace(/^\s*(#+|[-*>]|\d+\.)\s+/, "").replace(/[*_`]/g, "").trim()).filter(Boolean).pop();
    if (last2) return last2;
  }
  return null;
}

// src/main/auth.ts
import { spawn as spawn11 } from "node:child_process";
var cache3 = /* @__PURE__ */ new Map();
var inFlight = /* @__PURE__ */ new Map();
var generation = /* @__PURE__ */ new Map();
var genOf = (id) => generation.get(id) ?? 0;
var TTL = 6e4;
var TTL_UNKNOWN = 3e4;
function authEnv(w) {
  const env = { ...baseEnv(), ...workspaceEnv(w) };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}
function parseAuthStatus(out) {
  try {
    const j = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1));
    if (typeof j?.loggedIn !== "boolean") return null;
    const email = j.loggedIn && typeof j.email === "string" ? j.email : null;
    return { loggedIn: j.loggedIn, email, key: [j.loggedIn, j.authMethod, j.orgId, email].map((x) => String(x ?? "")).join("|") };
  } catch {
    return null;
  }
}
function authStatus(w, claudePath, fresh = false, timeoutMs = 5e3) {
  const hit = cache3.get(w.id);
  if (!fresh && hit && Date.now() - hit.at < (hit.state ? TTL : TTL_UNKNOWN)) return Promise.resolve(hit.state);
  if (!claudePath) return Promise.resolve(null);
  const gen = genOf(w.id);
  const running = inFlight.get(w.id);
  if (running && running.gen === gen) return running.p;
  const p = new Promise((resolve) => {
    let out = "";
    let done = false;
    const finish2 = (state) => {
      if (done) return;
      done = true;
      if (genOf(w.id) === gen) {
        cache3.set(w.id, { at: Date.now(), state });
        if (inFlight.get(w.id)?.gen === gen) inFlight.delete(w.id);
      }
      resolve(state);
    };
    try {
      const child = spawn11(claudePath, ["auth", "status", "--json"], { env: authEnv(w), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      const timer = setTimeout(() => {
        child.kill();
        finish2(null);
      }, timeoutMs);
      child.stdout.on("data", (d) => out += d);
      child.on("error", () => {
        clearTimeout(timer);
        finish2(null);
      });
      child.on("close", () => {
        clearTimeout(timer);
        finish2(parseAuthStatus(out));
      });
    } catch {
      finish2(null);
    }
  });
  inFlight.set(w.id, { gen, p });
  return p;
}
var logins = /* @__PURE__ */ new Map();
var URL_RE = /https:\/\/\S*oauth\S*(?=\s)/;
var ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
var plain = (s) => s.replace(ANSI_RE, "");
function isClaudeSignInUrl(u) {
  try {
    const x = new URL(u);
    return x.protocol === "https:" && /(^|\.)(claude\.ai|claude\.com|anthropic\.com)$/i.test(x.hostname);
  } catch {
    return false;
  }
}
function startLogin(w, claudePath, argv = ["auth", "login", "--claudeai"]) {
  cancelLogin(w.id);
  let child;
  try {
    child = spawn11(claudePath, argv, { env: authEnv(w), windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  } catch (e) {
    return Promise.resolve({ ok: false, err: e.message });
  }
  const run3 = { child, out: "", submitting: false, exited: new Promise((resolve) => child.on("close", (code) => resolve(code))) };
  child.stdin.on("error", () => {
  });
  logins.set(w.id, run3);
  const stale = setTimeout(() => {
    run3.timedOut = true;
    cancelLogin(w.id, run3);
  }, 15 * 6e4);
  stale.unref?.();
  void run3.exited.then(() => {
    clearTimeout(stale);
    if (logins.get(w.id) === run3) logins.delete(w.id);
  });
  return new Promise((resolve) => {
    const onData = (d) => {
      run3.out += d;
      const m = URL_RE.exec(plain(run3.out));
      if (m && !isClaudeSignInUrl(m[0])) {
        clearTimeout(timer);
        cancelLogin(w.id, run3);
        resolve({ ok: false, err: "Claude Code offered a sign-in page that isn't Claude's" });
        return;
      }
      if (m) {
        clearTimeout(timer);
        child.stdout.off("data", onData);
        child.stderr.off("data", onData);
        child.stdout.on("data", (x) => run3.out += x);
        child.stderr.on("data", (x) => run3.out += x);
        resolve({ ok: true, url: m[0] });
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    const timer = setTimeout(() => {
      cancelLogin(w.id, run3);
      resolve({ ok: false, err: "Claude Code didn't start the sign-in" });
    }, 3e4);
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ ok: false, err: e.message });
    });
    void run3.exited.then((code) => {
      clearTimeout(timer);
      resolve({ ok: false, err: lastLine(run3.out) || `Claude Code stopped (${code})` });
    });
  });
}
async function submitLoginCode(id, code) {
  const run3 = logins.get(id);
  if (!run3) return { ok: false, err: "That sign-in has ended: start it again" };
  if (run3.submitting) return { ok: false, err: "Already signing in with a code" };
  const clean = code.trim();
  if (!clean || clean.length > 1e3 || /[\r\n]/.test(clean)) return { ok: false, err: "That doesn't look like the code from the sign-in page" };
  const before = run3.out.length;
  run3.submitting = true;
  run3.child.stdin.write(`${clean}
`);
  let slow;
  const code_ = await Promise.race([run3.exited, new Promise((r) => slow = setTimeout(() => r("slow"), 6e4))]).finally(() => clearTimeout(slow));
  if (code_ === 0) return { ok: true };
  if (code_ === "slow") {
    cancelLogin(id, run3);
    return { ok: false, err: "Claude didn't answer in time: start the sign-in again" };
  }
  return { ok: false, err: lastLine(run3.out.slice(before)) || "The sign-in didn't work: start it again" };
}
function loginEnded(id) {
  const run3 = logins.get(id);
  if (!run3) return null;
  return run3.exited.then((code) => ({
    code,
    byCode: run3.submitting,
    cancelled: !!run3.cancelled && !run3.timedOut,
    out: run3.timedOut ? "The sign-in timed out: start it again" : lastLine(run3.out)
  }));
}
var signingIn = () => logins.size > 0;
function cancelAllLogins() {
  for (const id of [...logins.keys()]) cancelLogin(id);
}
function cancelLogin(id, only) {
  const run3 = logins.get(id);
  if (!run3 || only && run3 !== only) return;
  logins.delete(id);
  run3.cancelled = true;
  try {
    run3.child.kill();
  } catch {
  }
}
function lastLine(out) {
  const lines = plain(out).replace(/https:\/\/\S+/g, "").split(/\r?\n|>/).map((l) => l.trim()).filter((l) => l && !/^Paste code|^Opening browser|^If the browser/i.test(l));
  return (lines.pop() ?? "").slice(0, 200);
}
function logout(w, claudePath, timeoutMs = 15e3, argv = ["auth", "logout"]) {
  cancelLogin(w.id);
  generation.set(w.id, genOf(w.id) + 1);
  inFlight.delete(w.id);
  return new Promise((resolve) => {
    let out = "";
    let done = false;
    const finish2 = (r) => {
      if (done) return;
      done = true;
      cache3.delete(w.id);
      generation.set(w.id, genOf(w.id) + 1);
      resolve(r);
    };
    try {
      const child = spawn11(claudePath, argv, { env: authEnv(w), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      const timer = setTimeout(() => {
        child.kill();
        finish2({ ok: false, err: "Claude Code didn't answer: try again" });
      }, timeoutMs);
      child.stdout.on("data", (d) => out += d);
      child.stderr.on("data", (d) => out += d);
      child.on("error", (e) => {
        clearTimeout(timer);
        finish2({ ok: false, err: e.message });
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        finish2(code === 0 ? { ok: true } : { ok: false, err: lastLine(out) || `Claude Code ended with code ${code}` });
      });
    } catch (e) {
      finish2({ ok: false, err: e.message });
    }
  });
}

// src/shared/login-path.ts
import { spawn as spawn12 } from "node:child_process";
import fs36 from "node:fs";
import os21 from "node:os";
import path36 from "node:path";
var MARK = "__CONVERSATIONS_PATH__";
function usualMacFolders(home = os21.homedir()) {
  return ["/opt/homebrew/bin", "/opt/homebrew/sbin", "/usr/local/bin", path36.posix.join(home, ".local", "bin"), "/usr/bin", "/bin", "/usr/sbin", "/sbin"];
}
function parseShellPath(out) {
  const start = out.indexOf(MARK);
  const end = out.indexOf(MARK, start + MARK.length);
  if (start < 0 || end < 0) return null;
  const value = out.slice(start + MARK.length, end).trim();
  return value || null;
}
function mergePath(shellPath, current, usual) {
  const parts = [...(shellPath ?? "").split(":"), ...(current ?? "").split(":"), ...usual];
  return [...new Set(parts.map((p) => p.trim()).filter(Boolean))].join(":");
}
function readLoginShellPath(shell3 = process.env.SHELL && fs36.existsSync(process.env.SHELL) ? process.env.SHELL : "/bin/zsh", timeoutMs = 1e4) {
  return new Promise((resolve) => {
    let out = "";
    let done = false;
    let child;
    try {
      child = spawn12(shell3, ["-ilc", `printf '%s%s%s' '${MARK}' "$PATH" '${MARK}'`], {
        stdio: ["ignore", "pipe", "ignore"],
        detached: true,
        env: { ...process.env, DISABLE_AUTO_UPDATE: "true", ZSH_DISABLE_COMPFIX: "true" }
      });
    } catch {
      resolve(null);
      return;
    }
    const finish2 = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        try {
          child.kill("SIGKILL");
        } catch {
        }
      }
      resolve(value);
    };
    const timer = setTimeout(() => finish2(parseShellPath(out)), timeoutMs);
    child.stdout?.on("data", (d) => {
      out += d;
      const value = parseShellPath(out);
      if (value) finish2(value);
    });
    child.on("error", () => finish2(null));
    child.on("close", () => finish2(parseShellPath(out)));
  });
}
function useLoginShellPath(cacheFile) {
  if (process.platform !== "darwin" || process.env.CONVERSATIONS_LOGIN_PATH) return Promise.resolve();
  process.env.CONVERSATIONS_LOGIN_PATH = "1";
  const given = process.env.PATH;
  let remembered = null;
  try {
    if (cacheFile) remembered = JSON.parse(fs36.readFileSync(cacheFile, "utf8"))?.path ?? null;
  } catch {
  }
  process.env.PATH = mergePath(remembered, given, usualMacFolders());
  return readLoginShellPath().then((fresh) => {
    if (!fresh) return;
    process.env.PATH = mergePath(fresh, given, usualMacFolders());
    if (!cacheFile) return;
    try {
      fs36.mkdirSync(path36.dirname(cacheFile), { recursive: true });
      fs36.writeFileSync(cacheFile, JSON.stringify({ path: fresh, at: (/* @__PURE__ */ new Date()).toISOString() }));
    } catch {
    }
  });
}

// src/main/remote/phone-link.ts
import fs37 from "node:fs";
import path37 from "node:path";

// src/shared/relay-crypto.ts
var subtle = () => globalThis.crypto.subtle;
var enc = new TextEncoder();
var dec = new TextDecoder();
function b64u(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function unb64u(text) {
  const s = atob(text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
var ALG = { name: "ECDH", namedCurve: "P-256" };
async function newIdentity() {
  const pair = await subtle().generateKey(ALG, true, ["deriveBits"]);
  const raw = new Uint8Array(await subtle().exportKey("raw", pair.publicKey));
  return { v: 1, privateJwk: await subtle().exportKey("jwk", pair.privateKey), publicKey: b64u(raw) };
}
async function loadIdentity(s) {
  const privateKey = await subtle().importKey("jwk", s.privateJwk, ALG, false, ["deriveBits"]);
  return { id: await idOf(s.publicKey), publicKey: s.publicKey, privateKey };
}
async function idOf(publicKey) {
  const h = new Uint8Array(await subtle().digest("SHA-256", unb64u(publicKey)));
  return b64u(h).slice(0, 22);
}
async function pairingCode(phonePublicKey, room) {
  const h = new Uint8Array(await subtle().digest("SHA-256", enc.encode(`conversations pairing|${room}|${phonePublicKey}`)));
  const n = (h[0] << 24 | h[1] << 16 | h[2] << 8 | h[3]) >>> 0;
  return String(n % 1e4).padStart(4, "0");
}
async function sharedKey(me, theirPublicKey, room) {
  const theirs = await subtle().importKey("raw", unb64u(theirPublicKey), ALG, false, []);
  const bits = await subtle().deriveBits({ name: "ECDH", public: theirs }, me.privateKey, 256);
  const base = await subtle().importKey("raw", bits, "HKDF", false, ["deriveKey"]);
  const ids = [me.id, await idOf(theirPublicKey)].sort().join("|");
  return subtle().deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: enc.encode(`conversations relay|${room}`), info: enc.encode(`v1|${ids}`) },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}
var MAX_SKEW_MS = 5 * 6e4;
async function seal(key, body) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const plain2 = enc.encode(JSON.stringify({ ts: Date.now(), n: b64u(globalThis.crypto.getRandomValues(new Uint8Array(9))), body }));
  const ct = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv }, key, plain2));
  return `${b64u(iv)}.${b64u(ct)}`;
}
async function open(key, text, seen) {
  const [iv, ct] = text.split(".");
  if (!iv || !ct) throw new Error("not a sealed message");
  const plain2 = await subtle().decrypt({ name: "AES-GCM", iv: unb64u(iv) }, key, unb64u(ct));
  const msg = JSON.parse(dec.decode(plain2));
  if (typeof msg.ts !== "number" || Math.abs(Date.now() - msg.ts) > MAX_SKEW_MS) throw new Error("message too old");
  if (seen && !seen.fresh(msg.n, msg.ts)) throw new Error("message seen before");
  return msg.body;
}
var ReplayGuard = class {
  constructor(max = 2e4) {
    this.max = max;
  }
  max;
  seen = /* @__PURE__ */ new Map();
  fresh(n, ts) {
    if (typeof n !== "string" || this.seen.has(n)) return false;
    if (this.seen.size >= this.max) {
      const cut2 = Date.now() - MAX_SKEW_MS;
      for (const [k, t] of this.seen) if (t < cut2) this.seen.delete(k);
      if (this.seen.size >= this.max) return false;
    }
    this.seen.set(n, ts);
    return true;
  }
};

// src/shared/relay-link.ts
var PART = 7e5;
var MAX_PENDING_PER_PEER = 2;
var MAX_PENDING_BYTES = 6e7;
var MAX_KEYS2 = 64;
var PING_MS = 25e3;
var PONG_WAIT_MS = 1e4;
var RelayLink = class {
  constructor(o) {
    this.o = o;
  }
  o;
  ws = null;
  peers = /* @__PURE__ */ new Map();
  keys = /* @__PURE__ */ new Map();
  parts = /* @__PURE__ */ new Map();
  /** Seen nonces per known sender, so a flood from one can't push another's out; strangers share a small one. */
  guards = /* @__PURE__ */ new Map();
  strangers = new ReplayGuard(2e3);
  stopped = false;
  retry = 0;
  pinger = null;
  retryTimer = null;
  pingSentAt = 0;
  state = "closed";
  start() {
    this.stopped = false;
    this.connect();
  }
  stop() {
    this.stopped = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.cleanup();
    try {
      this.ws?.close(1e3, "bye");
    } catch {
    }
    this.ws = null;
    this.setState("closed");
  }
  /** Who else is in the room now. */
  present() {
    return [...this.peers.values()];
  }
  /** Forgets a device's key (it was removed, or its key changed). */
  forget(device) {
    this.guards.delete(device);
    for (const k of this.keys.keys()) if (k.startsWith(`${device}|`)) this.keys.delete(k);
  }
  setState(s) {
    if (this.state === s) return;
    this.state = s;
    this.o.onState?.(s);
  }
  cleanup() {
    if (this.pinger) clearInterval(this.pinger);
    this.pinger = null;
  }
  /** Checks the connection now (the app came back to the front, or the network came back): connects at once when it's down, and pings when it's up. */
  nudge() {
    if (this.stopped) return;
    if (!this.ws || this.ws.readyState > 1) {
      if (this.retryTimer) clearTimeout(this.retryTimer);
      this.retryTimer = null;
      this.retry = 0;
      this.connect();
    } else if (this.ws.readyState === 1) this.ping(this.ws);
  }
  ping(ws) {
    try {
      ws.send("ping");
      if (!this.pingSentAt) this.pingSentAt = Date.now();
    } catch {
    }
    setTimeout(() => {
      if (this.ws === ws && this.pingSentAt && Date.now() - this.pingSentAt >= PONG_WAIT_MS) {
        this.o.log?.("relay: no answer to a ping; connecting again");
        try {
          ws.close(4001, "no pong");
        } catch {
        }
        this.dropped(ws);
      }
    }, PONG_WAIT_MS + 50);
  }
  /** The socket is gone (closed, or dead without saying so): presence cleared, connecting again. */
  dropped(ws) {
    if (this.ws !== ws) return;
    this.cleanup();
    this.ws = null;
    this.pingSentAt = 0;
    if (this.peers.size) {
      this.peers.clear();
      this.o.onPeers?.([]);
    }
    this.again();
  }
  connect() {
    if (this.stopped) return;
    this.setState("connecting");
    const q = new URLSearchParams({ device: this.o.me.id, kind: this.o.kind, name: this.o.name });
    let ws;
    try {
      ws = new WebSocket(`${this.o.url.replace(/\/+$/, "")}/room/${this.o.room}/ws?${q}`);
    } catch (e) {
      this.o.log?.(`relay: can't connect (${e.message})`);
      this.again();
      return;
    }
    this.ws = ws;
    ws.addEventListener("open", () => {
      this.retry = 0;
      this.setState("open");
      this.cleanup();
      this.pingSentAt = 0;
      this.pinger = setInterval(() => this.ping(ws), PING_MS);
    });
    ws.addEventListener("message", (e) => void this.received(String(e.data)));
    ws.addEventListener("close", (e) => {
      if (this.ws !== ws) return;
      this.cleanup();
      this.ws = null;
      if (this.peers.size) {
        this.peers.clear();
        this.o.onPeers?.([]);
      }
      if (e.code === 4e3) {
        this.o.log?.("relay: replaced by a newer connection of this device; trying again in a minute");
        this.setState("connecting");
        this.retryTimer = setTimeout(() => this.connect(), 6e4);
        return;
      }
      this.again();
    });
    ws.addEventListener("error", () => {
    });
  }
  again() {
    if (this.stopped) return;
    this.setState("connecting");
    const wait = Math.min(3e4, 1e3 * 2 ** Math.min(this.retry++, 5)) * (0.75 + Math.random() * 0.5);
    this.retryTimer = setTimeout(() => this.connect(), wait);
  }
  guardFor(device) {
    let g = this.guards.get(device);
    if (!g) this.guards.set(device, g = new ReplayGuard());
    return g;
  }
  key(device, publicKey) {
    const id = `${device}|${publicKey}`;
    let k = this.keys.get(id);
    if (!k) {
      k = sharedKey(this.o.me, publicKey, this.o.room);
      if (this.keys.size >= MAX_KEYS2) this.keys.delete(this.keys.keys().next().value);
      this.keys.set(id, k);
    }
    return k;
  }
  async received(raw) {
    this.pingSentAt = 0;
    if (raw === "pong") return;
    let m;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    if (m.t === "presence" && Array.isArray(m.devices)) {
      this.peers = new Map(m.devices.map((d) => [d.device, d]));
      this.o.onPeers?.(this.present());
    } else if (m.t === "join" && m.device) {
      this.peers.set(m.device, { device: m.device, kind: m.kind, name: m.name ?? "", since: m.since ?? Date.now() });
      this.o.onPeers?.(this.present());
    } else if (m.t === "leave" && m.device) {
      this.peers.delete(m.device);
      this.o.onPeers?.(this.present());
    } else if (m.t === "msg" && m.from && typeof m.data === "string") {
      await this.data(m.from, m.data);
    }
  }
  async data(from, data) {
    if (data.startsWith("c.")) {
      if (!await this.o.keyFor(from)) return;
      const [, mid, i, n, ...rest] = data.split(".");
      const part = rest.join(".");
      const total = Number(n);
      const idx = Number(i);
      if (!mid || !Number.isInteger(total) || total < 1 || total * PART > MAX_PENDING_BYTES || !Number.isInteger(idx) || idx < 0 || idx >= total || part.length > PART) return;
      const slot = `${from}|${mid}`;
      const now = Date.now();
      for (const [k, v] of this.parts) if (now - v.at > 12e4) this.parts.delete(k);
      let bytes = part.length;
      for (const v of this.parts.values()) for (const g of v.got) bytes += g?.length ?? 0;
      const mine = [...this.parts.keys()].filter((k) => k.startsWith(`${from}|`)).length;
      if (bytes > MAX_PENDING_BYTES || !this.parts.has(slot) && mine >= MAX_PENDING_PER_PEER) return this.o.log?.(`relay: too much in parts from ${from}; dropped`);
      const entry = this.parts.get(slot) ?? { n: total, got: new Array(total), count: 0, at: now };
      if (entry.got[idx] === void 0) entry.count++;
      entry.got[idx] = part;
      this.parts.set(slot, entry);
      if (entry.count < entry.n) return;
      this.parts.delete(slot);
      data = entry.got.join("");
    }
    try {
      if (data.startsWith("s.")) {
        const pub = await this.o.keyFor(from);
        if (!pub) return this.o.log?.(`relay: a message from ${from}, who isn't known here`);
        const body = this.fromSender(from, await open(await this.key(from, pub), data.slice(2), this.guardFor(from)));
        this.o.onMessage(from, body, null);
      } else if (data.startsWith("p.")) {
        const dot = data.indexOf(".", 2);
        const pub = data.slice(2, dot);
        if (await idOf(pub) !== from) return this.o.log?.(`relay: ${from} introduced a key that isn't its own`);
        const known = await this.o.keyFor(from);
        if (!known && !this.o.acceptIntroductions) return;
        if (known && known !== pub) return this.o.log?.(`relay: ${from} introduced a different key from the one known here`);
        const body = this.fromSender(from, await open(await this.key(from, pub), data.slice(dot + 1), known ? this.guardFor(from) : this.strangers));
        this.o.onMessage(from, body, known ? null : pub);
      }
    } catch (e) {
      this.o.log?.(`relay: a message from ${from} didn't open (${e.message})`);
    }
  }
  /** What the sender sealed, which names the sender: both ends share one key, so a message can't be bounced back to who sent it. */
  fromSender(from, sealed) {
    const m = sealed;
    if (!m || m.f !== from) throw new Error("not from its sender");
    return m.b;
  }
  /**
   * Sends to one device. `theirKey`: its public key (else keyFor's). `introduce`: send this
   * device's key along, for one that doesn't know it yet. False when it couldn't go.
   */
  async send(to, body, opts = {}) {
    const ws = this.ws;
    if (!ws || ws.readyState !== 1) return false;
    const pub = opts.theirKey ?? await this.o.keyFor(to);
    if (!pub) return false;
    const sealed = await seal(await this.key(to, pub), { f: this.o.me.id, b: body });
    const data = opts.introduce ? `p.${this.o.me.publicKey}.${sealed}` : `s.${sealed}`;
    try {
      if (data.length <= PART) ws.send(JSON.stringify({ t: "send", to, data }));
      else {
        const mid = Math.random().toString(36).slice(2, 10);
        const n = Math.ceil(data.length / PART);
        for (let i = 0; i < n; i++) ws.send(JSON.stringify({ t: "send", to, data: `c.${mid}.${i}.${n}.${data.slice(i * PART, (i + 1) * PART)}` }));
      }
      return true;
    } catch {
      return false;
    }
  }
};

// src/main/remote/phone-link.ts
var log2 = (m) => log("phone", m);
var DEFAULT_RELAY_URL = "wss://conversations-relay.conversations-relay.workers.dev";
var REMOTE_CHANNELS = /* @__PURE__ */ new Set([
  "app:info",
  "list:sidebar",
  "list:conversations",
  "list:detail",
  "list:items",
  "list:markSeen",
  "list:search",
  "list:image",
  "edit:apply",
  "sync:status",
  "sync:now",
  "chat:send",
  "chat:stop",
  "chat:respond",
  "chat:answer",
  "chat:setModel",
  "chat:setEffort",
  "chat:commands",
  "chat:setPermissionMode",
  "chat:status",
  "chat:agent",
  "chat:stopAgent",
  "chat:models",
  "chat:pending",
  "chat:usage",
  // /mcp as a sheet; its sign-in opens on the phone and finishes by pasting the last address.
  "chat:mcp",
  "chat:mcpAction",
  // ChatGPT's plan usage, beside Claude's, in the phone's Settings.
  "codex:usage",
  "codex:account",
  // Its own copy: the bar, the review, merge and discard.
  "copy:can",
  "copy:get",
  "copy:diff",
  "copy:merge",
  "copy:discard",
  "settings:get",
  "composer:load",
  "workspace:list",
  "workspace:rename"
]);
function remoteRefusal(channel, args) {
  if (channel === "chat:commands" && args[2]) return "Commands in another folder are listed on the PC";
  if (channel === "chat:mcp" && args[2]) return "Servers for another folder are listed on the PC";
  if (channel === "copy:can" && args[1]) return "A chat in a new folder starts on the PC";
  if (channel === "chat:send") {
    const opts = args[2] ?? {};
    if (opts.shell) return "Shell commands only run from the PC";
    if (opts.folder) return "A chat in a new folder starts on the PC";
  }
  return null;
}
var REMOTE_EVENTS = /* @__PURE__ */ new Set(["index-changed", "sync-status", "chat-status", "chat-returned", "chat-pending", "usage", "alert", "settings-changed", "codex-usage", "codex-account", "model-switched", "copy-changed"]);
var phoneVersion = (channel) => `${channel}#phone`;
var settingsPath = () => path37.join(appDataDir(), "phone-link-settings.json");
function readJson2(p) {
  try {
    return JSON.parse(fs37.readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}
function thisPc() {
  const c = readJson2(path37.join(syncDir(), "config.json")) ?? {};
  return { name: c.machine || (process.env.COMPUTERNAME ?? "This PC"), slug: c.slug ?? null };
}
var devicesDir = () => path37.join(repoDir(), "_devices");
function readRelayConfig() {
  const c = readJson2(path37.join(devicesDir(), "relay.json"));
  return c && typeof c.url === "string" && typeof c.room === "string" ? c : null;
}
function readPhones() {
  const dir = path37.join(devicesDir(), "phones");
  const out = [];
  try {
    for (const f of fs37.readdirSync(dir)) {
      const r = f.endsWith(".json") ? readJson2(path37.join(dir, f)) : null;
      if (r && typeof r.id === "string" && typeof r.key === "string" && f === `${r.id}.json`) out.push(r);
    }
  } catch {
  }
  return out;
}
async function writeDevices(changes, message) {
  const b64 = Buffer.from(JSON.stringify(changes), "utf8").toString("base64");
  const r = await runEngineSerial(["devices-write", "--json", "--changes", b64, "--message", message]);
  return r.json ?? { ok: false, err: r.stderr.split("\n")[0] || "the sync engine didn't answer" };
}
async function readRequestFresh(id) {
  const r = await runEngineSerial(["devices-read", "--json", "--fresh", "--path", `requests/${id}.json`]);
  return r.json?.ok ? r.json.value ?? null : null;
}
var trustPath = () => path37.join(appDataDir(), "phone-link-trust.json");
function loadTrust() {
  const t = readJson2(trustPath());
  return { trusted: Array.isArray(t?.trusted) ? t.trusted : [], removed: Array.isArray(t?.removed) ? t.removed : [] };
}
function saveTrust(t) {
  fs37.writeFileSync(trustPath(), JSON.stringify(t, null, 2));
}
function cleanName(name) {
  const s = String(name ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40);
  return s || "Phone";
}
async function identity() {
  const p = path37.join(appDataDir(), "phone-link-key.json");
  let s = readJson2(p);
  if (!s || s.v !== 1) {
    s = await newIdentity();
    fs37.writeFileSync(p, JSON.stringify(s), { mode: 384 });
  }
  return loadIdentity(s);
}
var PhoneLink = class {
  constructor(o) {
    this.o = o;
  }
  o;
  link = null;
  me = null;
  phones = /* @__PURE__ */ new Map();
  listening = /* @__PURE__ */ new Set();
  asking = /* @__PURE__ */ new Map();
  /** One pairing (the check on GitHub and "Allow this phone?") at a time. */
  dialogOpen = false;
  trust = loadTrust();
  settings = { keepAwake: false, ...readJson2(settingsPath()) ?? {} };
  /** Phones allowed in the repository (by any PC); `phones` holds only those this PC trusts too. */
  allowedAnywhere = /* @__PURE__ */ new Map();
  /** When GitHub was last asked for requests (at most every 15 s), and phones it had none for. */
  lastRequestFetch = 0;
  noRequestUntil = /* @__PURE__ */ new Map();
  /** Each listening phone's session (from "welcome"): calls must carry it, so one recorded earlier can't be played again after a restart. */
  sessions = /* @__PURE__ */ new Map();
  peers = [];
  status = { state: "off", reason: "starting", phones: [] };
  config = null;
  current() {
    return this.status;
  }
  emit(state, reason) {
    const online = new Set(this.peers.map((p) => p.device));
    this.status = {
      state: state ?? this.status.state,
      reason: state === "off" ? reason : void 0,
      phones: [...this.phones.values()].map((p) => ({ id: p.id, name: p.name, allowedAt: p.allowedAt, online: online.has(p.id) }))
    };
    this.o.onStatus?.(this.status);
  }
  /** The allowed phones from the repository, keeping only those this PC trusts as well. */
  readTrusted() {
    this.allowedAnywhere = new Map(readPhones().map((p) => [p.id, p]));
    const mine = new Set(this.trust.trusted);
    const gone = new Set(this.trust.removed);
    return new Map([...this.allowedAnywhere].filter(([id]) => mine.has(id) && !gone.has(id)));
  }
  /** A phone's request on GitHub: fetched at most every 15 s; in between, the copy the last fetch brought. */
  async request(id) {
    if ((this.noRequestUntil.get(id) ?? 0) > Date.now()) return null;
    let req;
    if (Date.now() - this.lastRequestFetch < 15e3) req = readJson2(path37.join(devicesDir(), "requests", `${id}.json`));
    else {
      this.lastRequestFetch = Date.now();
      req = await readRequestFresh(id);
    }
    if (!req) this.noRequestUntil.set(id, Date.now() + 2e4);
    return req;
  }
  /** Re-reads the allowed phones (after a sync brought changes). */
  refresh() {
    const next = this.readTrusted();
    for (const id of this.phones.keys()) if (!next.has(id)) {
      this.listening.delete(id);
      this.link?.forget(id);
    }
    this.phones = next;
    const cfg = readRelayConfig();
    if (this.link && cfg && (cfg.url !== this.config?.url || cfg.room !== this.config?.room)) {
      log2("phone link: the relay's address or room changed; connecting again");
      this.stop();
      void this.start();
      return;
    }
    this.emit();
  }
  /** Whether to keep this PC awake for phones (applied by main.ts while plugged in). */
  keepAwake() {
    return this.settings.keepAwake;
  }
  setKeepAwake(on) {
    this.settings = { ...this.settings, keepAwake: on };
    fs37.writeFileSync(settingsPath(), JSON.stringify(this.settings, null, 2));
    this.o.onKeepAwake?.(on);
  }
  async start() {
    this.o.onKeepAwake?.(this.settings.keepAwake);
    try {
      this.me = await identity();
      const pc = thisPc();
      let cfg = readRelayConfig();
      const writes = [];
      if (!cfg) {
        const url = this.o.relayUrl();
        if (!url) return this.emit("off", "no relay address");
        cfg = { url, room: b64u(globalThis.crypto.getRandomValues(new Uint8Array(18))) };
        writes.push({ path: "relay.json", value: cfg });
      }
      if (pc.slug) {
        const mine = readJson2(path37.join(devicesDir(), "keys", `${pc.slug}.json`));
        if (mine?.key !== this.me.publicKey) writes.push({ path: `keys/${pc.slug}.json`, value: { name: pc.name, key: this.me.publicKey, device: this.me.id } });
      }
      if (writes.length) {
        const w = await writeDevices(writes, `Devices: phone link for ${pc.name}`);
        if (!w.ok) log2(`couldn't save ${writes.map((x) => x.path).join(", ")} (${w.err}); trying again at the next start`);
        cfg = readRelayConfig() ?? cfg;
      }
      this.config = cfg;
      this.phones = this.readTrusted();
      this.link = new RelayLink({
        url: cfg.url,
        room: cfg.room,
        me: this.me,
        kind: "pc",
        name: pc.name,
        acceptIntroductions: true,
        keyFor: (d) => this.phones.get(d)?.key ?? null,
        onMessage: (from, body, introduced) => void this.message(from, body, introduced),
        onPeers: (peers) => {
          this.peers = peers;
          for (const id of this.listening) if (!peers.some((p) => p.device === id)) this.listening.delete(id);
          this.emit();
        },
        onState: (s) => this.emit(s),
        log: (m) => log2(`${m}`)
      });
      this.link.start();
      log2(`connecting to ${cfg.url} as ${this.me.id}`);
    } catch (e) {
      log2(`couldn't start (${e.message})`);
      this.emit("off", e.message);
    }
  }
  stop() {
    this.link?.stop();
    this.link = null;
    this.listening.clear();
    this.emit("off", "stopped");
  }
  /** Something the window hears: phones that are listening hear it too. */
  broadcast(event, payload) {
    if (!this.link || !REMOTE_EVENTS.has(event)) return;
    for (const id of this.listening) void this.link.send(id, { k: "event", ev: event, payload });
  }
  /** Takes a phone off the allowed list, on every PC. */
  async removePhone(id) {
    const p = this.phones.get(id);
    if (!p) return { ok: true };
    this.trust = { trusted: this.trust.trusted.filter((x) => x !== id), removed: [.../* @__PURE__ */ new Set([...this.trust.removed, id])] };
    saveTrust(this.trust);
    const r = await writeDevices([{ path: `phones/${id}.json`, value: null }], `Devices: removed ${p.name}`);
    this.refresh();
    return r;
  }
  async message(from, body, introduced) {
    const link = this.link;
    if (!link || !body || typeof body !== "object") return;
    const m = body;
    if (introduced) {
      if (m.k === "pair") await this.pair(from, introduced, cleanName(m.name));
      return;
    }
    if (m.k === "pair") {
      await link.send(from, { k: "pair-result", ok: true });
    } else if (m.k === "hello") {
      this.listening.add(from);
      const session = b64u(globalThis.crypto.getRandomValues(new Uint8Array(12)));
      this.sessions.set(from, session);
      await link.send(from, { k: "welcome", pc: thisPc().name, session });
    } else if (m.k === "bye") {
      this.listening.delete(from);
      this.sessions.delete(from);
    } else if (m.k === "pc" && typeof m.id === "string" && this.sessions.has(from) && m.s === this.sessions.get(from)) {
      const op = m.op;
      const reply = (r) => link.send(from, { k: "ret", id: m.id, ...r });
      if (op === "status") return void reply({ ok: true, value: { keepAwake: this.settings.keepAwake, onBattery: this.o.onBattery?.() ?? false, running: this.o.runningChats?.() ?? [] } });
      if (op === "power") {
        const action = m.action;
        if (action !== "sleep" && action !== "shutdown" || !this.o.power) return void reply({ ok: false, err: "This PC can't do that" });
        log2(`the phone asked this PC to ${action === "sleep" ? "sleep" : "shut down"}`);
        await reply({ ok: true });
        setTimeout(() => void this.o.power(action), 1500);
        return;
      }
      if (op === "keep-awake") {
        this.setKeepAwake(m.on === true);
        return void reply({ ok: true, value: { keepAwake: this.settings.keepAwake } });
      }
      if (op === "forget-me") {
        const p = this.phones.get(from);
        this.trust = { trusted: this.trust.trusted.filter((x) => x !== from), removed: this.trust.removed };
        saveTrust(this.trust);
        this.listening.delete(from);
        this.sessions.delete(from);
        await reply({ ok: true });
        if (p) await writeDevices([{ path: `phones/${from}.json`, value: null }], `Devices: ${p.name} took itself off`);
        this.refresh();
        return;
      }
      return void reply({ ok: false, err: "unknown" });
    } else if (m.k === "call" && typeof m.id === "string" && typeof m.ch === "string") {
      const reply = (r) => link.send(from, { k: "ret", id: m.id, ...r });
      if (!this.sessions.has(from) || m.s !== this.sessions.get(from)) return void reply({ ok: false, err: "stale-session" });
      const fn = REMOTE_CHANNELS.has(m.ch) ? this.o.handlers.get(phoneVersion(m.ch)) ?? this.o.handlers.get(m.ch) : void 0;
      if (!fn) return void reply({ ok: false, err: `"${m.ch}" can't be used from a phone` });
      const args = Array.isArray(m.args) ? m.args : [];
      const refused = remoteRefusal(m.ch, args);
      if (refused) return void reply({ ok: false, err: refused });
      try {
        const value = await fn(...args);
        await reply({ ok: true, value: value === void 0 ? null : value });
      } catch (e) {
        await reply({ ok: false, err: e.message || String(e) });
      }
    }
  }
  async pair(from, key, name) {
    const cfg = this.config;
    const link = this.link;
    if (!cfg || !link) return;
    if (this.trust.removed.includes(from)) return void link.send(from, { k: "pair-result", ok: false, err: "Removed on this PC" }, { theirKey: key });
    let pending2 = this.asking.get(from);
    if (!pending2) {
      if (this.dialogOpen) {
        log2(`a phone asked to be allowed while another is being asked about; it asks again shortly`);
        return void link.send(from, { k: "pair-result", ok: false, pending: true, err: "busy" }, { theirKey: key });
      }
      this.dialogOpen = true;
      pending2 = (async () => {
        try {
          const elsewhere = readPhones().find((p) => p.id === from);
          const known = elsewhere?.key === key ? elsewhere : null;
          if (!known) {
            const req = await this.request(from);
            if (!req || req.key !== key) {
              log2(`a phone asked to be allowed with no matching request on GitHub; not asked`);
              return "no-request";
            }
          }
          const code = await pairingCode(key, cfg.room);
          log2(`"${name}" asks to be allowed (code ${code})${known ? `, allowed already on ${known.allowedBy}` : ""}`);
          if (!await this.o.askAllow({ name, code, allowedOn: known ? cleanName(known.allowedBy) : null })) return false;
          const pc = thisPc();
          const rec = known ?? { id: from, key, name, allowedBy: pc.name, allowedAt: (/* @__PURE__ */ new Date()).toISOString() };
          if (!known) {
            const w = await writeDevices([{ path: `phones/${from}.json`, value: rec }, { path: `requests/${from}.json`, value: null }], `Devices: ${pc.name} allowed ${name}`);
            if (!w.ok) {
              log2(`couldn't save the allowed phone (${w.err})`);
              return false;
            }
          }
          this.trust = { trusted: [.../* @__PURE__ */ new Set([...this.trust.trusted, from])], removed: this.trust.removed };
          saveTrust(this.trust);
          this.allowedAnywhere.set(from, rec);
          this.phones.set(from, rec);
          this.emit();
          return true;
        } finally {
          this.dialogOpen = false;
        }
      })().finally(() => setTimeout(() => this.asking.delete(from), 2e3));
      this.asking.set(from, pending2);
    }
    const ok = await pending2;
    await link.send(
      from,
      ok === true ? { k: "pair-result", ok: true } : ok === "no-request" ? { k: "pair-result", ok: false, pending: true, err: "no-request" } : { k: "pair-result", ok: false, err: "Not allowed on the PC" },
      { theirKey: key }
    );
  }
};

// src/main/main.ts
void useLoginShellPath(path38.join(appDataDir(), "login-path.json"));
process.on("uncaughtException", (e) => log("app", `uncaught exception: ${e?.stack || e}`));
process.on("unhandledRejection", (e) => log("app", `unhandled rejection: ${e?.stack || e}`));
var HERE = path38.dirname(fileURLToPath(import.meta.url));
var DIST = path38.resolve(HERE, "..");
var files = {
  preload: path38.join(DIST, "preload", "preload.cjs"),
  page: process.env.CONVERSATIONS_DEV_URL || path38.join(DIST, "renderer", "index.html")
};
var RESOURCES = app5.isPackaged ? process.resourcesPath : path38.resolve(DIST, "..", "resources");
var iconFile = (name) => {
  const own = path38.join(DIST, "icons", name);
  return !DIST.includes("app.asar") && fs38.existsSync(own) ? own : path38.join(RESOURCES, name);
};
files.icon = iconFile("icon.ico");
var APP_VERSION = (() => {
  try {
    return JSON.parse(fs38.readFileSync(path38.join(DIST, "app.json"), "utf8")).version || app5.getVersion();
  } catch {
    return app5.getVersion();
  }
})();
if (process.env.CONVERSATIONS_DATA_DIR || isMac2) app5.setPath("userData", path38.join(appDataDir(), "electron"));
if (!app5.requestSingleInstanceLock()) {
  app5.quit();
  process.exit(0);
}
if (process.argv.includes("--restart-for-update")) {
  app5.quit();
  process.exit(0);
}
var markingOpen = true;
markOpen(currentWorkspace().id);
{
  const home = codexHomeFor(currentWorkspace());
  if (home) {
    try {
      fs38.mkdirSync(home, { recursive: true });
    } catch {
    }
  }
  codexHub.env = { ...process.env, ...home ? { CODEX_HOME: home } : {} };
}
setInterval(() => markingOpen && markOpen(currentWorkspace().id), MARK_EVERY_MS).unref();
function closeMark() {
  markingOpen = false;
  unmarkOpen(currentWorkspace().id);
}
if (process.platform === "win32") app5.setAppUserModelId("com.samcan.conversations");
var mainWin = null;
var settingsWin = null;
var flyout = null;
var tray = null;
var quitting = false;
var index = new IndexService();
var overlay = new EditsOverlay();
var pending = overlay.pending;
function localTranscript(id) {
  if (!index.ready) return null;
  const p = index.db.prepare("SELECT local_path FROM conversations WHERE id = ?").get(id)?.local_path ?? null;
  if (p && fs38.existsSync(p)) return p;
  const c = copyFor(id);
  const moved = c ? path38.join(projectsDir(), encodeCwd(c.repo), `${id}.jsonl`) : null;
  return moved && fs38.existsSync(moved) ? moved : p;
}
function recordedCwdOnThisPc(id) {
  if (!index.ready) return null;
  const cwd = index.db.prepare("SELECT cwd FROM conversations WHERE id = ?").get(id)?.cwd ?? null;
  try {
    return cwd && fs38.statSync(cwd).isDirectory() ? cwd : null;
  } catch {
    return null;
  }
}
var pickedFolder = null;
async function prepareResume(id, projectFolder) {
  const recorded2 = recordedCwdOnThisPc(id);
  const pulled = await pullConversation(id, recorded2 ?? projectFolder);
  if (pulled?.live) {
    const procs = await sessionProcesses(id, { anyKind: true });
    if (procs?.length) return { refuse: OPEN_ON_THIS_PC };
  }
  const transcript = (pulled?.ok ? pulled.dest : null) ?? localTranscript(id);
  if (!transcript) return { refuse: NOT_HERE };
  let folder = folderForTranscript(transcript, [recorded2, projectFolder]);
  if (!folder) {
    const just = pickedFolder?.id === id && Date.now() - pickedFolder.at < 6 * 6e4 ? pickedFolder.folder : null;
    pickedFolder = null;
    const label = index.ready ? conversationDetail(index.db, id, ctx(), folders2())?.row.projectLabel ?? "this project" : "this project";
    const chosen = just ?? await chooseFolder(mainWin, label);
    if (!chosen) return { refuse: NEEDS_FOLDER };
    const moved = await pullConversation(id, chosen, true);
    if (moved?.ok && moved.dest) folder = folderForTranscript(moved.dest, [chosen]);
    else log("chat", `moving ${id.slice(0, 8)} to ${chosen} failed: ${moved?.live ? "it is open" : moved?.err ?? "no engine"}`);
  }
  return folder ? { cwd: folder } : { refuse: NO_FOLDER };
}
var chat = new ChatManager({
  claudePath: () => claudeInstall().path,
  machine: () => thisMachine(),
  localTranscript,
  syncBeforeResume: prepareResume,
  terminalHas: (id) => isOpenInTerminal(id)
});
var ownedFile = () => path38.join(appDataDir(), "app-owned.json");
var ownedMarked = null;
var ownedMarking = /* @__PURE__ */ new Set();
async function markAppOwned(id) {
  if (!ownedMarked) {
    try {
      const v = JSON.parse(fs38.readFileSync(ownedFile(), "utf8"));
      ownedMarked = new Set(Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
    } catch {
      ownedMarked = /* @__PURE__ */ new Set();
    }
  }
  if (ownedMarked.has(id) || ownedMarking.has(id)) return;
  if (await detectEngineVersion() < 3) return;
  ownedMarking.add(id);
  try {
    const r = await runEngineSerial(["edit", "--json", "--ops", JSON.stringify([{ session: id, field: "app", value: true }])]);
    if (r.ok && !r.json?.nothing) {
      ownedMarked.add(id);
      const tmp = `${ownedFile()}.${process.pid}.tmp`;
      fs38.writeFileSync(tmp, JSON.stringify([...ownedMarked]));
      fs38.renameSync(tmp, ownedFile());
    } else log("chat", `couldn't mark ${id.slice(0, 8)} as an app conversation: ${r.json?.nothing ? "the sync engine doesn't know the field yet" : r.stderr.split("\n")[0]}`);
  } catch (e) {
    log("chat", `marking ${id.slice(0, 8)} failed: ${e.message}`);
  } finally {
    ownedMarking.delete(id);
  }
}
function quickWrite(what, fn, retries = 2) {
  if (!index.ready) return;
  const db = index.db;
  const before = db.prepare("PRAGMA busy_timeout").get()?.timeout ?? 4e3;
  try {
    db.exec("PRAGMA busy_timeout = 150");
    fn();
  } catch (e) {
    if (retries > 0 && /busy|locked/i.test(e.message)) setTimeout(() => quickWrite(what, fn, retries - 1), 1e3);
    else log("index", `${what} failed: ${e.message}`);
  } finally {
    db.exec(`PRAGMA busy_timeout = ${Number(before) || 4e3}`);
  }
}
var scheduler;
var ctx = () => {
  if (index.ready && overlay.pending.size) overlay.settleMatching((id) => storedEdits(index.db, id));
  return { thisMachine: thisMachine(), now: Date.now(), running: chat.runningIds(), pending };
};
var devices = () => index.ready ? deviceSummaries(index.db, ctx(), readDevices(repoDir())) : [];
var folders2 = () => Object.fromEntries(Object.entries({ ...inferredFolders(), ...readSyncConfig()?.folders ?? {}, ...settings.get().folders }).filter(([id, f]) => id.startsWith("folder:") || !isGenericFolder(f)));
var inferred = null;
function inferredFolders() {
  if (inferred && Date.now() - inferred.at < 6e4) return inferred.map;
  const map = {};
  if (index.ready) {
    const rows = index.db.prepare("SELECT project_id AS p, cwd, COUNT(*) AS n, MAX(last_at) AS last FROM conversations WHERE item_count >= 0 AND cwd IS NOT NULL AND local_path IS NOT NULL GROUP BY project_id, cwd ORDER BY n DESC, last DESC").all();
    for (const r of rows) {
      if (map[r.p]) continue;
      try {
        if (fs38.statSync(r.cwd).isDirectory()) map[r.p] = r.cwd;
      } catch {
      }
    }
  }
  inferred = { at: Date.now(), map };
  return map;
}
var composer = new ComposerStore();
var shownId = null;
function liveConversationIds() {
  const ids = /* @__PURE__ */ new Set();
  const domain = thisPidDomain();
  for (const e of readRegistry2() ?? []) if (!e.pidDomain || e.pidDomain === domain) ids.add(e.sessionId);
  for (const id of chat.openIds?.() ?? []) ids.add(id);
  if (shownId) ids.add(shownId);
  return [...ids];
}
function broadcast(event, payload) {
  for (const w of BrowserWindow3.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(`event:${event}`, payload);
  phoneLink?.broadcast(event, payload);
}
var limits = new LimitSwitcher({
  // An automation's run follows its own switch; every other chat, Settings.
  enabled: (id) => automations.forChat(id)?.switchOnLimit ?? settings.get().switchOnLimit,
  models: () => chat.models(),
  openAiSignedIn: async () => (await codexAccount()).signedIn,
  status: (id) => chat.status(id),
  chosenModel: (id) => composer.get().prefs[id]?.model,
  saveModel: (id, model) => composer.save({ prefs: { [id]: { ...composer.get().prefs[id] ?? {}, model } } }),
  send: async (a) => {
    if (copyBusy.has(a.id)) return { ok: false, err: COPY_BUSY };
    copySending.add(a.id);
    try {
      return await chat.send({ ...a, permissionMode: isPermissionMode(a.permissionMode) ? a.permissionMode : "default" });
    } finally {
      copySending.delete(a.id);
    }
  },
  modelSwitched: (id, model) => {
    broadcast("model-switched", { conversationId: id, model });
    automations.runner.switched(id, model);
  },
  toast: (text) => broadcast("toast", { text }),
  log: (text) => log("chat", text)
});
function withOwnCopy(d) {
  const c = d ? openCopy(d.row.id) : null;
  if (!d || !c) return d;
  const parts = d.subtitle.split("  \xB7  ");
  parts.splice(1, 1, `Own copy of ${path38.basename(c.repo)}`, `branch ${c.branch}`);
  return { ...d, row: { ...d.row, ownCopy: true }, subtitle: parts.join("  \xB7  "), folder: c.path, canContinue: true };
}
var WORKING2 = /* @__PURE__ */ new Set(["starting", "thinking", "running-tool", "writing", "waiting-approval"]);
var copyBusy = /* @__PURE__ */ new Set();
var COPY_BUSY = "Its own copy is being merged or discarded. Send again in a moment.";
var copySending = /* @__PURE__ */ new Set();
async function withCopyHeld(id, busy, step) {
  if (copyBusy.has(id) || copySending.has(id)) return busy;
  copyBusy.add(id);
  try {
    return await step();
  } finally {
    copyBusy.delete(id);
  }
}
function moveTranscriptHome(id, c) {
  const from = path38.join(projectsDir(), encodeCwd(c.path));
  const to = path38.join(projectsDir(), encodeCwd(c.repo));
  try {
    fs38.mkdirSync(to, { recursive: true });
    for (const name of [`${id}.jsonl`, id]) {
      const src = path38.join(from, name);
      if (!fs38.existsSync(src) || fs38.existsSync(path38.join(to, name))) continue;
      fs38.renameSync(src, path38.join(to, name));
    }
    if (fs38.existsSync(from) && !fs38.readdirSync(from).length) fs38.rmdirSync(from);
  } catch (e) {
    log("copy", `couldn't move ${id.slice(0, 8)}'s transcript to ${c.repo}: ${e.message}`);
  }
}
async function freeCopy(id) {
  const st = chat.status(id);
  if (st && WORKING2.has(st.state)) return "Wait until it has finished, then try again.";
  await chat.release(id);
  return null;
}
function registerOwnCopy() {
  handle("copy:can", async (projectId, folder) => {
    const dir = typeof folder === "string" && isUsableFolder(folder) ? folder : isProjectId(projectId) ? folders2()[projectId] ?? null : null;
    if (!dir) return { ok: false, err: "Pick the project's folder first." };
    const why = await cannotCopy(dir);
    return why ? { ok: false, err: why } : { ok: true };
  });
  handle("copy:get", async (id) => {
    if (!isUuid(id)) return null;
    const c = copyFor(id);
    if (!c) return null;
    const base = { state: c.state, branch: c.branch, base: c.base, project: path38.basename(c.repo), endedAt: c.endedAt ?? null, fileCount: c.files ?? null };
    if (c.state !== "open" || !fs38.existsSync(c.path)) return { ...base, files: null, mergesCleanly: null, conflicts: [] };
    try {
      const [files2, check] = await Promise.all([copyChanges(c), checkMerge(c)]);
      return { ...base, files: files2, mergesCleanly: check.clean, conflicts: check.conflicts };
    } catch (e) {
      log("copy", `couldn't read ${c.branch}: ${e.message}`);
      return { ...base, files: null, mergesCleanly: null, conflicts: [] };
    }
  });
  handle("copy:diff#phone", async (id, file4) => {
    const c = isUuid(id) ? openCopy(id) : null;
    if (!c || typeof file4 !== "string" || !file4 || file4.length > 1e3) return "";
    const d = await copyFileDiff(c, file4).catch(() => "");
    if (Buffer.byteLength(JSON.stringify(d)) <= 25e4) return d;
    let cut2 = d.slice(0, 2e5);
    while (Buffer.byteLength(JSON.stringify(cut2)) > 25e4) cut2 = cut2.slice(0, Math.floor(cut2.length * 0.8));
    return `${cut2}
@@ The rest of this file's changes are too long for the phone: see them on the PC. @@`;
  });
  handle("copy:diff", async (id, file4) => {
    const c = isUuid(id) ? openCopy(id) : null;
    if (!c || typeof file4 !== "string" || !file4 || file4.length > 1e3) return "";
    return (await copyFileDiff(c, file4).catch(() => "")).slice(0, 2e6);
  });
  handle("copy:merge", (id) => isUuid(id) ? withCopyHeld(id, { ok: false, err: COPY_BUSY }, () => mergeHeld(id)) : { ok: false, err: BAD_ID });
  const mergeHeld = async (id) => {
    const c = openCopy(id);
    if (!c) return { ok: false, err: "This chat has no copy to merge." };
    const busy = await freeCopy(id);
    if (busy) return { ok: false, err: busy };
    const title = (index.ready ? conversationDetail(index.db, id, ctx(), folders2())?.row.title : null) ?? "";
    let r;
    try {
      r = await mergeCopy(c, title);
    } catch (e) {
      r = { ok: false, err: `Couldn't merge: ${e.message}` };
    }
    if (r.ok) {
      saveCopy(id, { ...c, state: "merged", endedAt: (/* @__PURE__ */ new Date()).toISOString(), files: r.files });
      moveTranscriptHome(id, c);
      log("copy", `${c.branch} merged into ${c.base} (${r.files} files)`);
    }
    broadcast("copy-changed", id);
    broadcast("index-changed", [id]);
    return r;
  };
  handle("copy:discard", (id) => isUuid(id) ? withCopyHeld(id, { ok: false, err: COPY_BUSY }, () => discardHeld(id)) : { ok: true });
  const discardHeld = async (id) => {
    const c = openCopy(id);
    if (!c) return { ok: true };
    const busy = await freeCopy(id);
    if (busy) return { ok: false, err: busy };
    try {
      await discardCopy(c);
    } catch (e) {
      return { ok: false, err: e.message };
    }
    saveCopy(id, { ...c, state: "discarded", endedAt: (/* @__PURE__ */ new Date()).toISOString() });
    moveTranscriptHome(id, c);
    log("copy", `${c.branch} discarded (its branch is kept)`);
    broadcast("copy-changed", id);
    broadcast("index-changed", [id]);
    return { ok: true };
  };
}
var browserPane = null;
function browser() {
  if (!browserPane) {
    browserPane = new BrowserPane(() => mainWin && !mainWin.isDestroyed() ? mainWin : null, currentWorkspace().id);
    browserPane.on("state", (s) => {
      if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("event:browser-state", s);
    });
    browserPane.on("shortcut", (k) => {
      if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("event:browser-shortcut", k);
    });
  }
  return browserPane;
}
function registerBrowser() {
  handle("browser:state", () => browser().state());
  handle("browser:open", (url) => typeof url === "string" && url.length <= 8e3 && isWebUrl(url) && browser().open(url) != null);
  handle("browser:navigate", (typed) => typeof typed === "string" && typed.length <= 8e3 && browser().navigate(typed));
  handle("browser:back", () => browser().back());
  handle("browser:forward", () => browser().forward());
  handle("browser:reload", () => browser().reload());
  handle("browser:select", (id) => typeof id === "number" ? browser().select(id) : void 0);
  handle("browser:close", (id) => typeof id === "number" ? browser().close(id) : void 0);
  handle("browser:setShown", (shown2) => browser().setShown(shown2 === true));
  handle("browser:takeOver", (id) => typeof id === "number" ? browser().takeOver(id) : void 0);
  handle("browser:handBack", (id) => typeof id === "number" ? browser().handBack(id) : void 0);
  handle("browser:stopAgent", async (id) => {
    const tab = typeof id === "number" ? browser().state().tabs.find((t) => t.id === id) : void 0;
    const chatId = tab?.agent?.conversationId;
    if (chatId) await chat.stop(chatId);
  });
  browserHooks.waiting = (key, waiting) => browserPane?.agentWaiting(key, waiting);
  browserHooks.released = (key) => browserPane?.releaseKey(key);
  browserHooks.describe = (key, tool, args) => browser().describe(key, tool, args);
  void startToolServer(() => browser(), ownerOf, APP_VERSION).then(
    (server) => {
      setToolServer((key) => server.urlFor(key));
      if (!app5.isPackaged && process.env.CONVERSATIONS_TEST_BROWSER_TOOLS === "1") {
        const links = /* @__PURE__ */ new Map();
        Object.assign(globalThis, {
          testBrowserChat: (model, conversationId) => {
            const link = registerChat(() => ({ model, conversationId }));
            links.set(conversationId, link);
            return link.url;
          },
          testBrowserRelease: (conversationId) => links.get(conversationId)?.release(),
          testBrowserWaiting: (conversationId, on) => browserHooks.waiting(links.get(conversationId)?.key ?? "", on),
          testBrowserDescribe: (conversationId, tool, args) => browserHooks.describe(links.get(conversationId)?.key ?? "", tool, args)
        });
      }
    },
    (e) => log("browser", `the browser's tools didn't start: ${e.message}`)
  );
  ipcMain.on("browser:bounds", (e, b) => {
    if (!mainWin || e.sender !== mainWin.webContents) return;
    const ok = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 2e4;
    const r = b;
    browser().setBounds(r && ok(r.x) && ok(r.y) && ok(r.width) && ok(r.height) ? { x: r.x, y: r.y, width: r.width, height: r.height } : null);
  });
}
async function startAutomation(a) {
  let cwd = a.folder && isUsableFolder(a.folder) ? a.folder : a.projectId ? folders2()[a.projectId] ?? null : null;
  if (!cwd || !fs38.existsSync(cwd)) return { ok: false, err: `${a.projectId?.split("/").pop() ?? "Its project"} has no folder on this ${PC}` };
  let copy = null;
  if (a.ownCopy) {
    try {
      copy = await createCopy(cwd, a.name);
      cwd = copy.path;
    } catch (e) {
      return { ok: false, err: e.message };
    }
  }
  const r = await chat.send({
    id: null,
    text: a.prompt,
    cwd,
    model: a.model,
    permissionMode: isPermissionMode(a.permissionMode) ? a.permissionMode : "default",
    effort: null,
    context: `[Conversations app: this is a scheduled run of the automation "${a.name}". Nobody may be watching, so don't ask questions you could settle yourself; anything that needs permission waits for the user.${copy ? ` You are working in your own copy of the project (branch ${copy.branch}); don't merge it.` : ""}]`
  });
  if (copy) {
    if (r.ok && r.conversationId) {
      saveCopy(r.conversationId, copy);
      broadcast("copy-changed", r.conversationId);
    } else await removeCopy(copy, "delete").catch(() => {
    });
  }
  return r;
}
function notifyRun(title, body, conversationId) {
  if (!Notification2.isSupported()) return;
  const n = new Notification2({ title, body: body.slice(0, 200), silent: false });
  n.on("click", () => {
    showMain();
    if (conversationId) broadcast("open-conversation", conversationId);
  });
  n.show();
}
var automations = {
  runner: new AutomationRunner({
    file: path38.join(appDataDir(), "automations.json"),
    machine: () => thisMachine(),
    start: (a) => startAutomation(a),
    status: (id) => chat.status(id),
    summary: (id) => lastReplyLine(localTranscript(id)),
    files: async (id) => {
      const c = openCopy(id);
      return c ? (await copyChanges(c)).length : null;
    },
    notify: notifyRun,
    changed: () => broadcast("automations-changed", null),
    log: (text) => log("auto", text),
    // Nothing runs until the welcome (licence and terms) is finished.
    ready: () => !needsWelcome()
  }),
  /** The automation a chat is a run of. */
  forChat(id) {
    const run3 = this.runner.list().runs.find((r) => r.conversationId === id);
    return run3 ? this.runner.get(run3.automationId) : null;
  }
};
var TELL = /* @__PURE__ */ new Set(["always", "needs", "never"]);
function cleanAutomation(v) {
  if (!v || typeof v !== "object") return "Nothing to save";
  const o = v;
  const name = typeof o.name === "string" ? o.name.trim().slice(0, 80) : "";
  const prompt = typeof o.prompt === "string" ? o.prompt.trim().slice(0, 2e4) : "";
  if (!name) return "Give it a name";
  if (!prompt) return "Say what it should do";
  if (!isSchedule(o.schedule)) return "Pick when it runs";
  if (!isModelName(o.model)) return "Pick a model";
  const projectId = isProjectId(o.projectId) ? o.projectId : null;
  const folder = typeof o.folder === "string" && isUsableFolder(o.folder) ? o.folder : null;
  if (!projectId && !folder) return "Pick its project";
  return {
    name,
    prompt,
    schedule: o.schedule,
    model: o.model,
    projectId,
    folder,
    ownCopy: o.ownCopy === true,
    switchOnLimit: o.switchOnLimit !== false,
    permissionMode: isPermissionMode(o.permissionMode) ? o.permissionMode : "default",
    tellMe: typeof o.tellMe === "string" && TELL.has(o.tellMe) ? o.tellMe : "needs",
    paused: o.paused === true
  };
}
function registerAutomations() {
  handle("auto:list", () => {
    const { automations: list, runs } = automations.runner.list();
    return { automations: list, runs, next: Object.fromEntries(list.map((a) => [a.id, automations.runner.next(a)?.toISOString() ?? null])), machine: thisMachine() };
  });
  handle("auto:create", (v) => {
    const a = cleanAutomation(v);
    if (typeof a === "string") return { ok: false, err: a };
    return { ok: true, automation: automations.runner.create(a) };
  });
  handle("auto:update", (id, v) => {
    if (!isUuid(id) || !automations.runner.get(id)) return { ok: false, err: "That automation is gone" };
    const a = cleanAutomation({ ...automations.runner.get(id), ...v && typeof v === "object" ? v : {} });
    if (typeof a === "string") return { ok: false, err: a };
    const before = automations.runner.get(id);
    const patch = { ...a };
    if (JSON.stringify(before.schedule) === JSON.stringify(a.schedule)) delete patch.schedule;
    return { ok: true, automation: automations.runner.update(id, patch) };
  });
  handle("auto:remove", (id) => {
    if (isUuid(id)) automations.runner.remove(id);
    return { ok: true };
  });
  handle("auto:run", async (id) => {
    const a = isUuid(id) ? automations.runner.get(id) : null;
    if (!a) return { ok: false, err: "That automation is gone" };
    const r = await automations.runner.run(a);
    return "err" in r ? { ok: false, err: r.err } : { ok: r.state !== "failed", run: r, err: r.state === "failed" ? r.summary ?? void 0 : void 0 };
  });
  handle("auto:reviewed", (runId) => {
    if (isUuid(runId)) automations.runner.markReviewed(runId);
    return { ok: true };
  });
}
codexHub.on("rateLimits", (snap) => broadcast("codex-usage", toCodexUsage(snap)));
codexHub.on("account", (p) => {
  forgetCodexModels();
  broadcast("codex-account", { ok: p?.success !== false, err: p?.error ?? null });
});
async function updateUsage(minGapMs = 6e4) {
  const before = lastUsage();
  const u = await refreshUsage(claudeInstall().path, minGapMs);
  if (u !== before) broadcast("usage", u);
  return u;
}
var welcomeWin = null;
var needsWelcome = () => !settings.get().welcomed;
function showWelcome() {
  if (welcomeWin && !welcomeWin.isDestroyed()) {
    if (welcomeWin.isMinimized()) welcomeWin.restore();
    if (welcomeWin.isVisible()) welcomeWin.focus();
    return;
  }
  welcomeWin = createWelcomeWindow(files);
  welcomeWin.on("closed", () => {
    welcomeWin = null;
    if (needsWelcome()) return userQuit();
    showMain();
  });
}
function ensureMain(show) {
  if (!mainWin || mainWin.isDestroyed()) mainWin = makeMain(show);
  return mainWin;
}
function showMain() {
  if (needsWelcome() || welcomeWin && !welcomeWin.isDestroyed()) return showWelcome();
  const w = ensureMain(true);
  if (w.isMinimized()) w.restore();
  w.show();
  w.focus();
  scheduler?.nudge();
}
function workspaceLabel() {
  const connected = listWorkspaces().workspaces.filter((w) => !w.disconnected);
  return connected.length > 1 ? currentWorkspace().name : null;
}
function appLabel() {
  const w = workspaceLabel();
  return w ? `${w} \xB7 Conversations` : "Conversations";
}
function refreshLabels() {
  if (mainWin && !mainWin.isDestroyed()) mainWin.setTitle(appLabel());
  updateTrayBadge();
  refreshTrayMenu();
}
function makeMain(show) {
  const w = createMainWindow(files, { show });
  w.setTitle(appLabel());
  w.on("page-title-updated", (e) => e.preventDefault());
  w.on("close", (e) => {
    if (!quitting) {
      e.preventDefault();
      stopDrawing(w);
      if (isMac2 && w.isFullScreen()) {
        w.once("leave-full-screen", () => w.hide());
        w.setFullScreen(false);
      } else w.hide();
    }
  });
  const state = () => broadcast("window-state", { maximized: w.isMaximized(), focused: w.isFocused() });
  w.on("maximize", state);
  w.on("unmaximize", state);
  w.on("focus", () => {
    state();
    scheduler?.nudge();
    void updateUsage(2 * 6e4);
  });
  w.on("blur", state);
  return w;
}
function appIcon(name) {
  const p = iconFile(name);
  return fs38.existsSync(p) ? nativeImage.createFromPath(p) : nativeImage.createEmpty();
}
function toggleFlyout() {
  if (!tray) return;
  if (needsWelcome()) return showWelcome();
  flyout ??= createFlyout(files);
  if (flyout.isVisible()) {
    flyout.hide();
    return;
  }
  placeFlyout(flyout, tray.getBounds(), 420);
  flyout.show();
  flyout.focus();
}
function trayMenuTemplate(paused) {
  return [
    ...updateReady ? [{ label: `Restart to update to ${updateReady}`, click: () => restartForUpdate() }, { type: "separator" }] : [],
    // Each workspace's window has its own tray icon: its menu says which one.
    { label: workspaceLabel() ? `Open ${workspaceLabel()}` : "Open Conversations", click: showMain },
    { label: "Sync now", click: () => void scheduler.syncNow() },
    { label: "Pause sync", type: "checkbox", checked: paused, click: (item) => scheduler.setPaused(item.checked) },
    { type: "separator" },
    { label: "Settings", click: () => openSettings() },
    { type: "separator" },
    { label: workspaceLabel() ? `Quit ${workspaceLabel()}` : "Quit Conversations", click: () => userQuit() }
  ];
}
var trayPaused = null;
var trayUpdate = null;
var trayName;
function refreshTrayMenu() {
  if (!tray) return;
  const paused = !settings.get().syncAutomatically;
  const name = workspaceLabel();
  if (paused === trayPaused && updateReady === trayUpdate && name === trayName) return;
  trayPaused = paused;
  trayUpdate = updateReady;
  trayName = name;
  trayMenu = Menu2.buildFromTemplate(trayMenuTemplate(paused));
  if (!isMac2) tray.setContextMenu(trayMenu);
}
var trayMenu = null;
function buildTray() {
  tray = new Tray(appIcon(trayIconFile(false)));
  tray.setToolTip(appLabel());
  tray.on("click", toggleFlyout);
  tray.on("double-click", showMain);
  if (isMac2) tray.on("right-click", () => trayMenu && tray?.popUpContextMenu(trayMenu));
  refreshTrayMenu();
}
function openSettings(section) {
  if (needsWelcome()) return showWelcome();
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show();
    settingsWin.focus();
    return;
  }
  settingsWin = createSettingsWindow(files, mainWin, section);
  settingsWin.on("closed", () => settingsWin = null);
}
var updateReady = null;
var newer = (a, b) => {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
};
var appRefreshAt = 0;
function refreshAppRepo() {
  if (engineOverridden() && !process.env.CONVERSATIONS_APP_HOME) return;
  if (Date.now() - appRefreshAt < 10 * 6e4) return;
  appRefreshAt = Date.now();
  const child = spawn13(process.execPath, [engineScriptPath(), "app", "--json"], { env: { ...baseEnv(), ELECTRON_RUN_AS_NODE: "1" }, windowsHide: true, stdio: "ignore" });
  child.on("error", (e) => log("app", `could not update the app's repository: ${e.message}`));
  child.on("exit", () => void retrySdk());
}
var sdkTriedAt = 0;
async function retrySdk() {
  if (sdkLoadedFrom() || Date.now() - sdkTriedAt < 3e4) return;
  sdkTriedAt = Date.now();
  const r = await loadSdk(app5.getAppPath(), app5.isPackaged ? process.resourcesPath : null);
  if (r.ok) log("app", `Agent SDK from ${r.from}`);
}
function checkForUpdate() {
  refreshAppRepo();
  void retrySdk();
  const source = fs38.existsSync(path38.join(appRepoDir(), ".git")) ? appRepoDir() : baseRepoDir();
  return new Promise(
    (done) => execFile4("git", ["-C", source, "show", "HEAD:_app/dist/app.json"], { windowsHide: true, timeout: 2e4 }, (err, stdout) => {
      done();
      if (err) return;
      try {
        const v = String(JSON.parse(stdout).version || "");
        if (v && newer(v, APP_VERSION) && v !== updateReady) {
          updateReady = v;
          log("app", `version ${v} is ready; it loads at the next start`);
          refreshTrayMenu();
          broadcast("update-ready", v);
        }
      } catch {
      }
    })
  );
}
function openWorkspaceWindow(id, extra = []) {
  const env = baseEnv();
  for (const k of ["CONVERSATIONS_RELAUNCH", "CONVERSATIONS_BASE_ENV", "CONVERSATIONS_CLAUDE_LAUNCHER", "ELECTRON_RUN_AS_NODE"]) delete env[k];
  try {
    const child = spawn13(process.execPath, startArgs(process.argv, id, extra), { env, detached: true, stdio: "ignore" });
    child.on("error", (e) => log("app", `could not open workspace ${id} in its own window: ${e.message}`));
    child.unref();
    return true;
  } catch (e) {
    log("app", `could not open workspace ${id} in its own window: ${e.message}`);
    return false;
  }
}
function restart({ into, others }) {
  const self = currentWorkspace().id;
  markRelaunch();
  const inSight = mainWin && !mainWin.isDestroyed() && mainWin.isVisible() || needsWelcome();
  const extra = [...inSight ? [] : ["--hidden"], ...others ? ["--restart-others"] : []];
  if (!process.env.CONVERSATIONS_TEST_NO_RELAUNCH) app5.relaunch({ args: startArgs(process.argv, into ?? self, extra) });
  quit();
}
function restartOthers() {
  const self = currentWorkspace().id;
  for (const w of listWorkspaces().workspaces) if (w.id !== self && openElsewhere(w.id)) openWorkspaceWindow(w.id, ["--restart-for-update"]);
}
var restartForUpdate = () => restart({ others: true });
function userQuit() {
  closeMark();
  quit();
}
function quit() {
  quitting = true;
  chat.closeAll();
  cancelAllLogins();
  codexHub.stop();
  scheduler?.stop();
  index.stop();
  app5.quit();
}
var loginChoiceFile = () => sharedDataFile("start-at-login.json");
function sharedStartAtLogin() {
  try {
    const v = JSON.parse(fs38.readFileSync(loginChoiceFile(), "utf8"))?.on;
    return typeof v === "boolean" ? v : null;
  } catch {
    return null;
  }
}
function saveStartAtLogin(on) {
  try {
    const f = loginChoiceFile();
    const tmp = `${f}.${process.pid}.tmp`;
    fs38.writeFileSync(tmp, JSON.stringify({ on }));
    fs38.renameSync(tmp, f);
  } catch (e) {
    log("app", `could not keep the start-at-login choice: ${e.message}`);
  }
}
function shareWithCodex(s) {
  codexSharing.instructions = s.shareInstructions;
  codexSharing.tools = s.shareTools;
}
function applySettings(s, patch) {
  if ("shareInstructions" in patch || "shareTools" in patch) shareWithCodex(s);
  if ("syncAutomatically" in patch) refreshTrayMenu();
  if ("theme" in patch) nativeTheme2.themeSource = s.theme;
  if ("startAtLogin" in patch) {
    saveStartAtLogin(s.startAtLogin);
    if (app5.isPackaged) setStartAtLogin(s.startAtLogin && !needsWelcome());
  }
  if ("theme" in patch) {
    for (const w of [mainWin, settingsWin]) if (w && !w.isDestroyed()) setTitleBarColors(w);
  }
  broadcast("settings-changed", s);
}
async function appInfo() {
  const claude = await refreshClaude();
  const cfg = readSyncConfig();
  return {
    version: APP_VERSION,
    machine: thisMachine(),
    platform: process.platform,
    claude: { found: claude.found, version: claude.version, path: claude.path, signedIn: claude.signedIn, defaultModel: claudeDefaultModel() },
    syncSetUp: !!cfg?.remote,
    // Shown in Settings: never the login a remote URL can carry.
    repo: displayRemote(cfg?.remote),
    firstRun: !settings.get().welcomed,
    windowsTerminal: hasWindowsTerminal()
  };
}
var EDIT_TEXT = {
  pinned: (v) => v ? "Pinned" : "Unpinned",
  title: () => "Renamed",
  archived: (v) => v ? "Archived" : "Unarchived",
  deleted: (v) => v ? "Deleted" : "Restored",
  tags: () => "Tagged",
  tagName: () => "Named a tag",
  tagColor: () => "Recoloured a tag",
  tagDeleted: (v) => v ? "Deleted a tag" : "Restored a tag"
};
async function applyEdit(id, field, value, more = []) {
  overlay.begin(id);
  try {
    return await saveEdits(id, [{ field, value }, ...more]);
  } finally {
    overlay.end(id);
  }
}
async function saveEdits(id, edits) {
  const [{ field, value }] = edits;
  let releasedAt = 0;
  if (field === "deleted" && value === true) {
    if (chat.isRunning(id)) return { ok: false, err: "Claude is still working in this conversation. Stop it first, then delete it." };
    if (chat.agentsRunning(id)) return { ok: false, err: "Claude's agents are still working in this conversation. Stop them first, then delete it." };
    if (await chat.openInTerminal(id)) return { ok: false, err: `This conversation is open in a terminal on this ${PC}. Close it there first, then delete it.` };
    if (chat.isOpenInApp(id)) await chat.release(id);
    releasedAt = Date.now();
  }
  const befores = edits.map((e) => ({ field: e.field, before: overlay.apply(id, e.field, e.value) }));
  const rollback = () => {
    for (const b of befores.reverse()) overlay.rollback(id, b.field, b.before);
  };
  broadcast("index-changed", [id]);
  let engine = await detectEngineVersion();
  if (engine < 4 && edits.some((e) => e.field.startsWith("tag"))) engine = await detectEngineVersion(true);
  if (engine < 4 && edits.some((e) => e.field.startsWith("tag"))) {
    rollback();
    broadcast("index-changed", [id]);
    return { ok: false, err: `Tags need the sync engine's update on this ${PC}. It updates by itself within ten minutes; try again then.` };
  }
  if (engine < 3) return { ok: true, queued: true, err: `Saved on this ${PC}; the sync engine on this ${PC} needs its update to share it` };
  const deleting = field === "deleted" && value === true;
  const args = ["edit", "--json", "--ops", JSON.stringify(edits.map((e) => ({ session: id, field: e.field, value: e.value }))), ...deleting ? ["--written-by", String(releasedAt)] : []];
  let r = await runEngineSerial(args);
  for (let i = 0; deleting && !r.ok && r.json?.code === "live" && i < 8; i++) {
    await new Promise((res) => setTimeout(res, 750));
    r = await runEngineSerial(args);
  }
  if (!r.ok) {
    rollback();
    broadcast("index-changed", [id]);
    return { ok: false, err: r.json?.err ?? r.stderr.split("\n")[0] ?? "The change couldn't be saved" };
  }
  const queued = !!r.json?.queued;
  scheduler.noteEdit(`${EDIT_TEXT[field](value)} a conversation${queued ? ` on this ${PC}` : ""}`, queued);
  index.scan("edit");
  return { ok: true, queued, err: r.json?.err };
}
var handlers = /* @__PURE__ */ new Map();
function handle(channel, fn) {
  handlers.set(channel, fn);
  ipcMain.handle(channel, (_e, ...args) => fn(...args));
}
var phoneLink = null;
function powerAction(action) {
  if (process.env.CONVERSATIONS_FAKE_POWER === "1") {
    log("phone", `(test) would ${action === "sleep" ? "sleep" : "shut down"} now`);
    return Promise.resolve({ ok: true });
  }
  const run3 = (cmd, args) => new Promise((resolve) => {
    execFile4(cmd, args, { windowsHide: true }, (e) => resolve(e ? { ok: false, err: e.message } : { ok: true }));
  });
  if (process.platform === "win32") {
    return action === "shutdown" ? run3("shutdown.exe", ["/s", "/t", "0"]) : run3("rundll32.exe", ["powrprof.dll,SetSuspendState", "0,1,0"]);
  }
  if (process.platform === "darwin") return action === "shutdown" ? run3("osascript", ["-e", 'tell application "System Events" to shut down']) : run3("pmset", ["sleepnow"]);
  return action === "shutdown" ? run3("systemctl", ["poweroff"]) : run3("systemctl", ["suspend"]);
}
var awakeBlocker = null;
function applyKeepAwake() {
  const want = !!phoneLink?.keepAwake() && !powerMonitor.onBatteryPower;
  if (want && awakeBlocker === null) {
    awakeBlocker = powerSaveBlocker.start("prevent-app-suspension");
    log("phone", "keeping this PC awake for the phone");
  } else if (!want && awakeBlocker !== null) {
    powerSaveBlocker.stop(awakeBlocker);
    awakeBlocker = null;
    log("phone", "no longer keeping this PC awake");
  }
}
async function askAllowPhone(req) {
  const win = mainWin && !mainWin.isDestroyed() ? mainWin : null;
  if (win) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
  const opts = {
    type: "question",
    title: "Allow this phone?",
    message: `Allow this phone?`,
    detail: `${req.allowedOn ? `You allowed "${req.name}" on ${req.allowedOn}. Each ${PC} asks once. ` : ""}"${req.name}" wants to read your chats in this workspace and run them on this ${PC} and your other ${PC}s, including answering Claude's questions and approvals.

Code on the phone: ${req.code.split("").join(" ")}

Only allow your own phone, and only if it shows the same code.`,
    buttons: ["Allow", "Don't allow"],
    defaultId: 1,
    cancelId: 1,
    noLink: true
  };
  const r = win ? await dialog3.showMessageBox(win, opts) : await dialog3.showMessageBox(opts);
  return r.response === 0;
}
var BAD_ID = "That conversation id isn't valid";
function isUsableFolder(p) {
  try {
    return path38.isAbsolute(p) && fs38.statSync(p).isDirectory();
  } catch {
    return false;
  }
}
var IMAGE_TYPES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };
var MAX_IMAGE_BASE64 = 5 * 1024 * 1024;
var MAX_PICKED_IMAGE_BYTES = 100 * 1024 * 1024;
var MAX_IMAGES = 10;
function validAttachments(raw) {
  if (raw === void 0 || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > MAX_IMAGES) return null;
  const types = new Set(Object.values(IMAGE_TYPES));
  const out = [];
  for (const a of raw) {
    if (!a || typeof a !== "object" || typeof a.data !== "string" || typeof a.mediaType !== "string" || !types.has(a.mediaType)) return null;
    if (a.data.length > MAX_IMAGE_BASE64 || !/^[A-Za-z0-9+/=]+$/.test(a.data)) return null;
    out.push({ name: String(a.name ?? "image").slice(0, 200), mediaType: a.mediaType, data: a.data });
  }
  return out;
}
var isProjectId = (v) => typeof v === "string" && v.length > 0 && v.length <= 400;
function registerIpc() {
  handle("app:info", appInfo);
  handle("app:openExternal", (url) => typeof url === "string" && /^https?:\/\//.test(url) ? shell2.openExternal(url) : void 0);
  handle("app:openPath", (p) => {
    try {
      if (typeof p === "string" && path38.isAbsolute(p) && fs38.statSync(p).isDirectory()) return shell2.openPath(p);
    } catch {
    }
    return "Only folders can be opened";
  });
  handle("app:updateReady", () => updateReady);
  handle("app:restart", () => restartForUpdate());
  handle("workspace:list", async () => {
    const r = workspacesForWindow();
    const all = listWorkspaces().workspaces;
    const claudePath = claudeInstall().path ?? null;
    refreshLabels();
    const workspaces = await Promise.all(
      r.workspaces.map(async (info) => {
        const w = all.find((x) => x.id === info.id);
        if (!w || !info.setUp || w.disconnected) return info;
        const s = await authStatus(w, claudePath);
        return s ? { ...info, signedIn: s.loggedIn, account: s.email } : info;
      })
    );
    return { ...r, workspaces };
  });
  handle("workspace:switch", (id, force) => {
    if (!isWorkspaceId(id) || !workspacesForWindow().workspaces.some((w) => w.id === id && w.setUp)) return { ok: false, err: `That workspace isn't set up on this ${PC}` };
    if (listWorkspaces().workspaces.some((w) => w.id === id && w.disconnected)) return { ok: false, err: `That workspace is disconnected on this ${PC}: reconnect it first` };
    if (id === currentWorkspace().id) return { ok: true };
    if (openElsewhere(id)) return { ok: openWorkspaceWindow(id), elsewhere: true };
    const running = chat.workingIds().size;
    if (running && force !== true) return { ok: false, running };
    log("app", `switching to workspace ${id}`);
    closeMark();
    prepareSwitch(id);
    restart({ into: id, others: false });
    return { ok: true };
  });
  handle("workspace:openWindow", (id) => {
    if (!isWorkspaceId(id) || !workspacesForWindow().workspaces.some((w) => w.id === id && w.setUp)) return { ok: false, err: `That workspace isn't set up on this ${PC}` };
    if (listWorkspaces().workspaces.some((w) => w.id === id && w.disconnected)) return { ok: false, err: `That workspace is disconnected on this ${PC}: reconnect it first` };
    if (id === currentWorkspace().id) {
      showMain();
      return { ok: true, already: true };
    }
    const already = openElsewhere(id);
    log("app", already ? `bringing workspace ${id}'s window forward` : `opening workspace ${id} in its own window`);
    return openWorkspaceWindow(id) ? { ok: true, already } : { ok: false, err: "Its window didn't open" };
  });
  handle("workspace:add", async (input) => {
    const i = input ?? {};
    if (typeof i.name !== "string" || !isRemote(i.remote)) return { ok: false, err: "Give it a name and the repository's address" };
    return setUpWorkspace({ id: isWorkspaceId(i.id) ? i.id : void 0, name: i.name, remote: i.remote });
  });
  handle("workspace:signIn", async (id) => {
    const w = id == null ? currentWorkspace() : listWorkspaces().workspaces.find((x) => x.id === id);
    if (!w) return { ok: false, err: "There's no such workspace" };
    const claudePath = claudeInstall().path;
    if (!claudePath) return { ok: false, err: `Claude Code isn't installed on this ${PC}` };
    const fake = app5.isPackaged ? void 0 : process.env.CONVERSATIONS_TEST_LOGIN?.split("|");
    const r = fake?.length === 2 ? await startLogin(w, fake[0], [fake[1]]) : await startLogin(w, claudePath);
    log("app", r.ok ? `sign-in started for workspace ${w.id}` : `sign-in for workspace ${w.id} didn't start: ${r.err}`);
    if (r.ok)
      void loginEnded(w.id)?.then(async ({ code, byCode, cancelled, out }) => {
        if (byCode || cancelled) return;
        if (code === 0) {
          const s = await authStatus(w, claudeInstall().path ?? null, true);
          log("app", `workspace ${w.id} signed in in the browser${s?.email ? ` as ${s.email}` : ""}`);
          broadcast("workspaces-changed", null);
          if (w.id === currentWorkspace().id) void chat.releaseIdle();
          if (s?.loggedIn === false && !fake) broadcast("signin-finished", { id: w.id, ok: false, err: "Claude Code still isn't signed in: try again" });
          else broadcast("signin-finished", { id: w.id, ok: true, email: s?.email ?? null });
        } else broadcast("signin-finished", { id: w.id, ok: false, err: out || null });
      });
    return { ...r, id: w.id, name: w.name };
  });
  handle("workspace:signInCode", async (id, code) => {
    const w = listWorkspaces().workspaces.find((x) => x.id === id);
    if (!w || typeof code !== "string") return { ok: false, err: "There's no such workspace" };
    const r = await submitLoginCode(w.id, code);
    if (!r.ok) return r;
    const s = await authStatus(w, claudeInstall().path ?? null, true);
    log("app", `workspace ${w.id} signed in${s?.email ? ` as ${s.email}` : ""}`);
    broadcast("workspaces-changed", null);
    if (w.id === currentWorkspace().id) void chat.releaseIdle();
    return { ok: true, email: s?.email ?? null };
  });
  handle("workspace:signInCancel", (id) => {
    if (typeof id === "string") cancelLogin(id);
  });
  handle("codex:account", () => codexAccount());
  handle("codex:signIn", async () => {
    const r = await startChatGptSignIn(() => broadcast("codex-account", { ok: false, err: "The ChatGPT sign-in timed out. Start it again." }));
    if (!r.ok || !r.url) return { ok: false, err: r.err ?? "Couldn't start the ChatGPT sign-in" };
    await shell2.openExternal(r.url);
    return { ok: true };
  });
  handle("codex:signOut", async () => {
    const r = await chatGptSignOut();
    broadcast("codex-account", { ok: r.ok });
    return r;
  });
  handle("codex:install", async () => {
    const r = await installCodex();
    log("app", r.ok ? "Codex installed" : `Codex install failed: ${r.err}`);
    broadcast("codex-account", { ok: r.ok, err: r.err ?? null });
    return r;
  });
  handle("codex:usage", () => codexUsage());
  handle("codex:claudeOnly", () => sharedServers(os22.homedir()).claudeOnly);
  const signingOut = /* @__PURE__ */ new Set();
  handle("workspace:signOut", async (id, confirmed) => {
    if (!isWorkspaceId(id)) return { ok: false, err: "There's no such workspace" };
    const w = listWorkspaces().workspaces.find((x) => x.id === id);
    if (!w || w.disconnected) return { ok: false, err: "There's no such workspace" };
    const running = w.id === currentWorkspace().id ? chat.runningIds().size : 0;
    if (confirmed !== true) return { ok: false, running };
    if (signingOut.has(w.id)) return { ok: false, err: "Already signing out" };
    const claudePath = claudeInstall().path;
    if (!claudePath) return { ok: false, err: `Claude Code isn't installed on this ${PC}` };
    signingOut.add(w.id);
    try {
      const r = await logout(w, claudePath);
      log("app", r.ok ? `workspace ${w.id} signed out` : `sign-out of workspace ${w.id} failed: ${r.err}`);
      await authStatus(w, claudePath, true);
      broadcast("workspaces-changed", null);
      return r;
    } finally {
      signingOut.delete(w.id);
    }
  });
  handle("workspace:disconnect", (id, force) => {
    const all = listWorkspaces().workspaces;
    const target = all.find((w) => w.id === id);
    if (!isWorkspaceId(id) || !target) return { ok: false, err: "There's no such workspace" };
    if (target.disconnected) return { ok: true };
    const forWindow = workspacesForWindow().workspaces;
    const next = all.find((w) => w.id !== id && !w.disconnected && forWindow.some((f) => f.id === w.id && f.setUp));
    if (!next) return { ok: false, err: "Add another workspace first: Conversations needs one to show" };
    if (id === "main" && !fs38.existsSync(path38.join(appRepoDir(), ".git"))) return { ok: false, err: `This ${PC} still gets the app's updates through this workspace: it can be disconnected after its next update` };
    if (id !== currentWorkspace().id) {
      if (openElsewhere(id)) return { ok: false, err: `${target.name} is open in another window. Quit it there first: right-click its tray icon, then Quit ${target.name}.` };
      setDisconnected(id, true);
      log("app", `disconnected workspace ${id}`);
      broadcast("workspaces-changed", null);
      return { ok: true };
    }
    const running = chat.workingIds().size;
    if (running && force !== true) return { ok: false, running };
    setDisconnected(id, true);
    closeMark();
    if (openElsewhere(next.id)) {
      log("app", `disconnected workspace ${id}; ${next.id} is open in its own window`);
      openWorkspaceWindow(next.id);
      setTimeout(() => quit(), 300);
      return { ok: true, switchedTo: next.name };
    }
    log("app", `disconnected workspace ${id}; switching to ${next.id}`);
    prepareSwitch(next.id);
    restart({ into: next.id, others: false });
    return { ok: true, switchedTo: next.name };
  });
  handle("workspace:reconnect", (id) => {
    if (!isWorkspaceId(id) || !listWorkspaces().workspaces.some((w2) => w2.id === id)) return { ok: false, err: "There's no such workspace" };
    setDisconnected(id, false);
    log("app", `reconnected workspace ${id}`);
    broadcast("workspaces-changed", null);
    const w = listWorkspaces().workspaces.find((x) => x.id === id);
    return { ok: true, synced: !!w && fs38.existsSync(path38.join(w.syncHome, "config.json")) };
  });
  handle("workspace:rename", (id, name) => {
    if (!isWorkspaceId(id) || typeof name !== "string" || !name.trim()) return;
    renameWorkspace(id, name.trim().slice(0, 40));
    broadcast("workspaces-changed", null);
    refreshLabels();
    const w = listWorkspaces().workspaces.find((x) => x.id === id);
    if (w && w.remote) void shareWorkspace({ id: w.id, name: w.name, remote: w.remote });
  });
  handle("app:pickFolder", async () => {
    const win = BrowserWindow3.getFocusedWindow() ?? mainWin;
    const opts = { title: "New chat in which folder?", buttonLabel: "Chat here", properties: ["openDirectory"] };
    await showPointer();
    const r = win ? await dialog3.showOpenDialog(win, opts) : await dialog3.showOpenDialog(opts);
    const p = r.filePaths[0];
    return p && isUsableFolder(p) ? p : null;
  });
  handle("app:pickFiles", async () => {
    const win = BrowserWindow3.getFocusedWindow() ?? mainWin;
    const opts = { title: "Attach", properties: ["openFile", "multiSelections"] };
    const r = win ? await dialog3.showOpenDialog(win, opts) : await dialog3.showOpenDialog(opts);
    const images = [];
    const paths = [];
    for (const p of r.filePaths) {
      const type = IMAGE_TYPES[path38.extname(p).toLowerCase()];
      let size = 0;
      try {
        size = fs38.statSync(p).size;
      } catch {
        continue;
      }
      if (type && size <= MAX_PICKED_IMAGE_BYTES) images.push({ name: path38.basename(p), mediaType: type, data: fs38.readFileSync(p).toString("base64") });
      else paths.push(p);
    }
    return { images, paths };
  });
  handle("app:showSettings", (section) => openSettings(typeof section === "string" && /^[a-z-]{1,32}$/.test(section) ? section : void 0));
  handle("app:toggleFlyout", () => toggleFlyout());
  handle("app:showMain", (conversationId) => {
    flyout?.hide();
    showMain();
    if (isUuid(conversationId)) mainWin?.webContents.send("event:open-conversation", conversationId);
  });
  handle("app:copyText", (text) => clipboard.writeText(String(text ?? "")));
  handle("app:checkClaude", async () => {
    const c = await refreshClaude(true);
    return { found: c.found, version: c.version, path: c.path, signedIn: c.signedIn, defaultModel: claudeDefaultModel() };
  });
  handle("app:finishWelcome", (acceptedTerms) => {
    if (acceptedTerms !== true) return;
    settings.set({ welcomed: true, termsAcceptedAt: (/* @__PURE__ */ new Date()).toISOString() });
    if (app5.isPackaged && !askedFor(process.argv)) setStartAtLogin(settings.get().startAtLogin);
    if (welcomeWin && !welcomeWin.isDestroyed()) welcomeWin.close();
  });
  handle("list:sidebar", () => index.ready ? { ...sidebarData(index.db, ctx(), readDevices(repoDir()), folders2()), pcCount: devices().length } : null);
  handle("list:conversations", (q) => {
    if (!index.ready || !q || typeof q !== "object") return { rows: [], counts: { all: 0, updated: 0, live: 0 } };
    const r = listConversations(index.db, q, ctx());
    const copies = readCopies();
    return { ...r, rows: r.rows.map((row) => copies[row.id]?.state === "open" ? { ...row, ownCopy: true } : row) };
  });
  handle("list:detail", (id) => {
    if (!index.ready || !isUuid(id)) return null;
    shownId = id;
    return withOwnCopy(conversationDetail(index.db, id, ctx(), folders2()));
  });
  handle("list:items", (id, before, limit) => {
    if (!index.ready || !isUuid(id)) return { items: [], firstSeq: 0, total: 0 };
    const b = typeof before === "number" && Number.isInteger(before) && before >= 0 ? before : null;
    const n = typeof limit === "number" && Number.isInteger(limit) && limit > 0 ? Math.min(500, limit) : 120;
    return itemsPage(index.db, id, b, n);
  });
  handle("list:markSeen", (id) => {
    if (!isUuid(id)) return;
    quickWrite("mark seen", () => markSeen(index.db, id));
    broadcast("index-changed", [id]);
  });
  handle("list:search", (text, opts) => {
    const q = String(text ?? "").slice(0, 500);
    if (!index.ready) return { query: q, hits: [], suggestion: null, searchedConversations: 0, pcCount: 0, tookMs: 0 };
    return search(index.db, q, ctx(), { includeTools: !!opts?.includeTools });
  });
  handle("list:image", (key) => typeof key === "string" && key.length <= 4e3 ? index.image(key) : null);
  handle("edit:apply", (id, field, value, more) => {
    if (!isUuid(id)) return { ok: false, err: BAD_ID };
    const edit = checkEdit(field, value);
    if (!edit) return { ok: false, err: "That change isn't valid" };
    const tagRecord = edit.field.startsWith("tag") && edit.field !== "tags";
    if (tagRecord && index.ready && index.db.prepare("SELECT 1 FROM conversations WHERE id = ?").get(id)) return { ok: false, err: "That change isn't valid" };
    const rest = [];
    if (more !== void 0 && more !== null) {
      if (!Array.isArray(more) || more.length > 3) return { ok: false, err: "That change isn't valid" };
      for (const m of more) {
        const e = checkEdit(m?.field, m?.value);
        if (!e || !e.field.startsWith("tag") || !edit.field.startsWith("tag") || e.field === "tags" || edit.field === "tags") return { ok: false, err: "That change isn't valid" };
        rest.push(e);
      }
    }
    return applyEdit(id, edit.field, edit.value, rest);
  });
  handle("sync:status", () => scheduler.status());
  handle("sync:now", () => scheduler.syncNow());
  handle("sync:signIn", () => isMac2 ? macGitHubSignIn() : scheduler.signIn());
  handle("sync:setPaused", (paused) => scheduler.setPaused(paused === true));
  handle("sync:openLog", () => shell2.openPath(path38.join(syncDir(), "sync.log")));
  handle("sync:setUploadQuiet", (seconds) => scheduler.setUploadQuiet(typeof seconds === "number" ? seconds : NaN));
  handle("cli:open", async (id) => {
    if (!isUuid(id)) return { ok: false, message: BAD_ID };
    const d = conversationDetail(index.db, id, ctx(), folders2());
    if (!d) return { ok: false, message: `That conversation isn't on this ${PC} yet` };
    if (chat.agentsRunning(id)) return { ok: false, message: "Claude's agents are still working in this chat. Stop them or let them finish, then open it in the CLI." };
    return openInCli({
      id,
      projectId: d.row.projectId,
      projectLabel: d.row.projectLabel,
      folder: d.folder,
      recordedCwd: d.row.cwd,
      win: mainWin,
      stopAppSession: (x) => chat.release(x),
      appLastWriteAt: (x) => chat.lastAppWriteAt(x),
      localTranscript
    });
  });
  handle("cli:newChat", async (projectId) => {
    const pid = isProjectId(projectId) ? projectId : null;
    const f = folders2();
    let folder = pid ? f[pid] : null;
    if (!folder && pid) {
      folder = await chooseFolder(mainWin, pid.split("/").pop() ?? "the project", false);
      if (folder && !isGenericFolder(folder)) settings.set({ folders: { ...settings.get().folders, [pid]: folder } });
    }
    return newChatInCli(folder ?? app5.getPath("home"));
  });
  handle("chat:send", async (rawId, text, opts) => {
    if (rawId !== null && !isUuid(rawId)) return { ok: false, err: BAD_ID };
    const id = rawId;
    if (id && copyBusy.has(id)) return { ok: false, err: COPY_BUSY };
    const value = String(text ?? "").trim();
    const attachments = validAttachments(opts?.attachments);
    if (attachments === null) return { ok: false, err: "Only PNG, JPEG, GIF or WebP images can be attached, at most 10 at a time" };
    if (!value && !attachments.length) return { ok: false, err: "Nothing to send" };
    if (value.length > 2e5) return { ok: false, err: "That message is too long to send" };
    let cwd = null;
    if (id) {
      const d = conversationDetail(index.db, id, ctx(), folders2());
      if (!d) return { ok: false, err: `That conversation isn't on this ${PC} yet` };
      const own = copyFor(id);
      cwd = openCopy(id)?.path ?? (own && fs38.existsSync(own.repo) ? own.repo : d.folder);
      if (!cwd || !fs38.existsSync(cwd)) {
        const local = localTranscript(id);
        cwd = local ? folderForTranscript(local, []) : null;
      }
      if (!cwd || !fs38.existsSync(cwd)) {
        cwd = await chooseFolder(mainWin, d.row.projectLabel);
        if (!cwd) return { ok: false, err: `Chat needs a folder to work in on this ${PC}` };
        pickedFolder = { id, folder: cwd, at: Date.now() };
        if (!isGenericFolder(cwd)) settings.set({ folders: { ...settings.get().folders, [d.row.projectId]: cwd } });
      }
    } else if (typeof opts?.folder === "string" && isUsableFolder(opts.folder)) {
      cwd = opts.folder;
    } else {
      const asked = opts?.projectId;
      const pid = isProjectId(asked) ? asked : null;
      cwd = pid ? folders2()[pid] ?? null : null;
      if (!cwd && pid && pid !== "folder:_home" && !pid.startsWith("folder:")) {
        cwd = await chooseFolder(mainWin, pid.split("/").pop() ?? "the project", false);
        if (cwd && !isGenericFolder(cwd)) settings.set({ folders: { ...settings.get().folders, [pid]: cwd } });
      }
      cwd ??= app5.getPath("home");
    }
    const askedMode = opts?.permissionMode;
    const askedModel = opts?.model;
    const mode = isPermissionMode(askedMode) ? askedMode : settings.get().defaultPermissionMode;
    const model = isModelName(askedModel) ? askedModel : settings.get().defaultModel;
    const effort = isEffort(opts?.effort) ? opts.effort : null;
    if (opts?.shell === true) {
      if (!value) return { ok: false, err: "Type a command after the !" };
      if (attachments.length) return { ok: false, err: "Images can't go with a ! command" };
      return chat.shell({ id, text: "", command: value, cwd, model, permissionMode: mode, effort, draftKey: isComposerKey(opts.draftKey) ? opts.draftKey : void 0 });
    }
    let copy = null;
    if (!id && opts?.asBranch === true) {
      try {
        copy = await createCopy(cwd, value);
      } catch (e) {
        return { ok: false, err: e.message };
      }
      log("copy", `new chat in its own copy: ${copy.branch} at ${copy.path}`);
      cwd = copy.path;
    }
    let context;
    try {
      context = prepareRefs(value, id, (ref) => chatForRef(index.db, ref, ctx()));
    } catch (e) {
      log("chat", `chat links: ${e.message}`);
    }
    if (id && copyBusy.has(id)) return { ok: false, err: COPY_BUSY };
    if (id) limits.sent(id);
    if (id) copySending.add(id);
    let sent;
    try {
      sent = await chat.send({ id, text: value || "(image)", cwd, model, permissionMode: mode, effort, attachments, context });
    } finally {
      if (id) copySending.delete(id);
    }
    if (copy) {
      if (sent.ok && sent.conversationId) {
        saveCopy(sent.conversationId, copy);
        broadcast("copy-changed", sent.conversationId);
      } else await removeCopy(copy, "delete").catch(() => {
      });
    }
    return sent;
  });
  registerOwnCopy();
  registerAutomations();
  registerBrowser();
  handle("chat:stop", (id) => isUuid(id) ? chat.stop(id) : void 0);
  handle("chat:stopShell", (key) => isComposerKey(key) ? chat.stopDraftShell(key) : void 0);
  handle("chat:answer", (requestId, answers) => {
    if (!isRequestId(requestId) || !answers || typeof answers !== "object" || Array.isArray(answers)) return false;
    const clean = {};
    for (const [q, a] of Object.entries(answers).slice(0, 8)) if (typeof a === "string" && q.length <= 8e3) clean[q] = a.slice(0, 4e3);
    clearApproval(requestId);
    const ok = chat.answer(requestId, clean);
    updateTrayBadge();
    return ok;
  });
  handle("chat:respond", (requestId, decision) => {
    if (!isRequestId(requestId)) return;
    clearApproval(requestId);
    chat.respond(requestId, isDecision(decision) ? decision : "deny");
    updateTrayBadge();
  });
  handle("chat:setModel", (id, model) => isUuid(id) && isModelName(model) ? chat.setModel(id, model) : void 0);
  handle("chat:setEffort", (id, level) => isUuid(id) && isEffort(level) ? chat.setEffort(id, level) : void 0);
  const chatFolder = (rawId, projectId, folder) => {
    let cwd = null;
    const id = isUuid(rawId) ? rawId : null;
    if (typeof folder === "string" && isUsableFolder(folder)) cwd = folder;
    else if (id && index.ready) {
      const d = conversationDetail(index.db, id, ctx(), folders2());
      cwd = d?.folder ?? d?.row.cwd ?? null;
    } else if (isProjectId(projectId)) cwd = folders2()[projectId] ?? null;
    if (!cwd || !fs38.existsSync(cwd)) cwd = app5.getPath("home");
    return { id, cwd };
  };
  handle("chat:commands", (rawId, projectId, folder) => {
    const { id, cwd } = chatFolder(rawId, projectId, folder);
    return chat.commands(id, cwd);
  });
  handle("chat:mcp", async (rawId, projectId, folder, opts) => {
    const { id, cwd } = chatFolder(rawId, projectId, folder);
    const model = isModelName(opts?.model) ? opts.model : settings.get().defaultModel;
    const effort = isEffort(opts?.effort) ? opts.effort : null;
    const permissionMode = isPermissionMode(opts?.permissionMode) ? opts.permissionMode : settings.get().defaultPermissionMode;
    try {
      return { ok: true, ...await chat.mcp(id, cwd, { model, effort, permissionMode }, { noStart: opts?.noStart === true }) };
    } catch (e) {
      return { ok: false, live: false, servers: [], err: e.message.slice(0, 300) };
    }
  });
  handle("chat:mcpAction#phone", async (rawId, name, action, opts) => {
    const r = await mcpAction(rawId, name, action, opts);
    const page = r.url;
    if (action === "signin" && r.ok && page) return openableSignIn(page) ? { ...r, opened: false, onPhone: true } : { ...r, opened: false };
    return r;
  });
  handle("chat:mcpAction", async (rawId, name, action, opts) => {
    const r = await mcpAction(rawId, name, action, opts);
    if (!r.ok) return r;
    const signInUrl = r.url;
    if (action === "signin" && signInUrl) {
      const page = openableSignIn(signInUrl);
      if (page) void shell2.openExternal(page).catch(() => {
      });
      return { ...r, opened: !!page };
    }
    return r;
  });
  const callbacks = /* @__PURE__ */ new Map();
  async function mcpAction(rawId, name, action, opts) {
    if (!isUuid(rawId)) return { ok: false, err: BAD_ID };
    if (typeof name !== "string" || !/^[^\u0000-\u001f]{1,200}$/.test(name)) return { ok: false, err: "That isn't a server name" };
    if (!["reconnect", "enable", "disable", "signin", "callback", "signout"].includes(action)) return { ok: false, err: "Unknown action" };
    const url = typeof opts?.url === "string" && /^https?:\/\/\S{1,4000}$/.test(opts.url.trim()) ? opts.url.trim() : void 0;
    if (action === "callback" && !url) return { ok: false, err: "Paste the whole address from the browser's address bar" };
    const startWith = {
      model: isModelName(opts?.model) ? opts.model : settings.get().defaultModel,
      effort: isEffort(opts?.effort) ? opts.effort : null,
      permissionMode: isPermissionMode(opts?.permissionMode) ? opts.permissionMode : settings.get().defaultPermissionMode
    };
    const r = await chat.mcpAction(rawId, name, action, chatFolder(rawId, null, null).cwd, startWith, url);
    const key = `${rawId}:${name}`;
    const authUrl = r.url;
    if (action === "signin" && r.ok && authUrl) callbacks.set(key, expectedCallback(authUrl));
    if (action === "callback" && !r.ok && url && /no address to finish/i.test(r.err ?? "")) {
      if (!isExpectedCallback(callbacks.get(key), url)) return { ok: false, err: "That isn't the address this sign-in comes back to. Paste the address the browser ended on, or try Sign in again." };
      callbacks.delete(key);
      return openCallback(url);
    }
    return r;
  }
  handle("chat:setPermissionMode", (id, mode) => isUuid(id) && isPermissionMode(mode) ? chat.setPermissionMode(id, mode) : void 0);
  handle("chat:status", (id) => isUuid(id) ? chat.status(id) : null);
  handle("chat:agent", (id, agentId) => isUuid(id) && isAgentId(agentId) ? chat.agentDetail(id, agentId) : null);
  handle("chat:stopAgent", (id, agentId) => isUuid(id) && isAgentId(agentId) ? chat.stopAgent(id, agentId) : false);
  handle("chat:models", () => chat.models());
  handle("composer:load", () => composer.get());
  handle("composer:save", (patch) => composer.save(patch));
  handle("chat:usage", async () => {
    const u = lastUsage();
    if (!u) return updateUsage(0);
    if (Date.now() - u.at > 3 * 6e4) void updateUsage();
    return u;
  });
  handle("chat:pending", () => chat.pendingPermissions());
  handle("settings:get", () => {
    const loginChoice = sharedStartAtLogin();
    if (loginChoice !== null && loginChoice !== settings.get().startAtLogin) settings.set({ startAtLogin: loginChoice });
    return settings.get();
  });
  handle("settings:set", (patch) => {
    const { patch: clean, rejected } = sanitizeSettingsPatch(patch);
    if (rejected.length) log("settings", `refused from the window: ${rejected.join(", ")}`);
    return Object.keys(clean).length ? settings.set(clean) : settings.get();
  });
  ipcMain.on("window:minimize", (e) => BrowserWindow3.fromWebContents(e.sender)?.minimize());
  ipcMain.on("window:toggleMaximize", (e) => {
    const w = BrowserWindow3.fromWebContents(e.sender);
    if (w) w.isMaximized() ? w.unmaximize() : w.maximize();
  });
  ipcMain.on("window:close", (e) => BrowserWindow3.fromWebContents(e.sender)?.close());
  ipcMain.on("window:flyoutHeight", (_e, height) => {
    if (flyout && tray && Number.isFinite(height)) placeFlyout(flyout, tray.getBounds(), Math.max(160, Math.min(640, Math.round(height))));
  });
  ipcMain.on("window:titleBarColors", (e, colors) => {
    const w = BrowserWindow3.fromWebContents(e.sender);
    if (w) setTitleBarColors(w, colors);
  });
}
var lastRaisedAt = 0;
var keyboardWait = null;
function takeKeyboardWhenIdle(w, minimized) {
  if (keyboardWait) clearInterval(keyboardWait);
  const t0 = Date.now();
  if (minimized) w.flashFrame(true);
  keyboardWait = setInterval(() => {
    const gone = w.isDestroyed() || !w.isVisible() || w.isMinimized() && !minimized || !!BrowserWindow3.getFocusedWindow() && !w.isFocused();
    const over = gone || w.isFocused() || Date.now() - t0 > 15e3;
    if (!over && powerMonitor.getSystemIdleTime() < 2) return;
    clearInterval(keyboardWait);
    keyboardWait = null;
    if (gone || w.isFocused()) return;
    if (Date.now() - t0 > 15e3) {
      w.flashFrame(true);
      w.once("focus", () => w.flashFrame(false));
    } else {
      if (w.isMinimized()) w.restore();
      w.flashFrame(false);
      if (isMac2) app5.focus({ steal: true });
      w.focus();
      setTimeout(() => {
        if (w.isDestroyed() || w.isFocused()) return;
        w.flashFrame(true);
        w.once("focus", () => w.flashFrame(false));
      }, 500);
    }
  }, 500);
}
var DRAW_FIRST_MS = 150;
var drawing = null;
function drawNow(w) {
  if (drawing && drawing.w !== w) drawing.done();
  if (!drawing) {
    const done = () => {
      if (drawing?.done !== done) return;
      const { w: win, timer, before } = drawing;
      drawing = null;
      if (timer) clearTimeout(timer);
      win.off("focus", done);
      win.off("hide", done);
      win.off("minimize", done);
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.setBackgroundThrottling(before);
    };
    drawing = { w, timer: null, done, before: w.webContents.getBackgroundThrottling() };
    w.once("focus", done);
    w.once("hide", done);
    w.once("minimize", done);
  }
  if (drawing.timer) clearTimeout(drawing.timer);
  drawing.timer = setTimeout(drawing.done, 3e4);
  drawing.timer.unref?.();
  const wc = w.webContents;
  const t0 = Date.now();
  const state = `window ${w.isVisible() ? "shown" : "hidden"}${w.isMinimized() ? ", minimized" : ""}`;
  const read = wc.executeJavaScript("document.visibilityState").then(
    (v) => `${v} (${state}, answered in ${Date.now() - t0} ms)`,
    () => `unknown (${state})`
  );
  void Promise.race([read, new Promise((r) => setTimeout(() => r(`unknown (${state}, no answer in 50 ms)`), 50))]).then((seen) => {
    log("app", `alert mode: the page was ${seen}`);
    if (wc.isDestroyed() || drawing?.w !== w) return;
    wc.setBackgroundThrottling(false);
    wc.invalidate();
  });
}
function stopDrawing(w) {
  if (drawing?.w === w) drawing.done();
}
var RAISE_GAP_MS = 8e3;
var lastRaisedId = null;
function alertChat(id, why, again = false) {
  if (!composer.get().prefs[id]?.alert || quitting) return;
  if (again && (why === "needs-you" ? !chat.pendingPermissions().some((p) => p.conversationId === id) : chat.isRunning(id))) return;
  const title = index.ready ? index.db.prepare("SELECT title FROM conversations WHERE id = ?").get(id)?.title ?? "A chat" : "A chat";
  const text = `\u201C${title}\u201D ${why === "finished" ? "finished" : why === "stopped" ? "stopped" : "needs you"}`;
  const w = ensureMain(false);
  const here = w.isVisible() && !w.isMinimized() && w.isFocused();
  const sinceRaised = Date.now() - lastRaisedAt;
  if (here || sinceRaised < RAISE_GAP_MS) {
    if (!again) w.webContents.send("event:alert", { id, raised: false, text, why });
    if (!here && !again) setTimeout(() => !w.isDestroyed() && !w.isFocused() && alertChat(id, why, true), RAISE_GAP_MS - sinceRaised + 100).unref();
    return;
  }
  lastRaisedAt = Date.now();
  lastRaisedId = id;
  log("app", `alert mode: bringing ${id.slice(0, 8)} forward (${why})`);
  const minimized = w.isMinimized();
  const wasVisible = w.isVisible();
  if (!minimized) drawNow(w);
  setTimeout(
    () => {
      if (w.isDestroyed() || quitting || wasVisible && !w.isVisible()) return;
      if (!w.isVisible()) w.showInactive();
      if (!minimized) {
        w.setAlwaysOnTop(true);
        w.moveTop();
        w.setAlwaysOnTop(false);
      }
      w.webContents.send("event:alert", { id, raised: true, text, why });
      if (!BrowserWindow3.getFocusedWindow()) takeKeyboardWhenIdle(w, minimized);
    },
    minimized ? 0 : DRAW_FIRST_MS
  );
}
var alerts = new AlertWatcher(alertChat);
function openConversation(id) {
  flyout?.hide();
  showMain();
  mainWin?.webContents.send("event:open-conversation", id);
}
var lastWaiting = "";
function updateTrayBadge(onlyIfChanged = false) {
  const waiting = chat.pendingPermissions();
  const key = waiting.map((p) => p.requestId).join(",");
  if (onlyIfChanged && key === lastWaiting) return;
  lastWaiting = key;
  pruneApprovals(new Set(waiting.map((p) => p.requestId)));
  if (!tray) return;
  tray.setImage(appIcon(trayIconFile(waiting.length > 0)));
  if (isMac2) app5.dock?.setBadge(waiting.length ? String(waiting.length) : "");
  tray.setToolTip(waiting.length ? `${appLabel()} \xB7 ${waiting.every((p) => p.questions) ? "Claude has a question" : "Claude needs your approval"}` : appLabel());
  broadcast("chat-pending", waiting);
}
var secondInstances = new StartupQueue((argv) => handleSecondInstance(argv));
function handleSecondInstance(argv) {
  if (argv.includes("--restart-for-update")) {
    void checkForUpdate().then(() => {
      const inUse = !!mainWin && !mainWin.isDestroyed() && mainWin.isFocused();
      if (updateReady && !chat.workingIds().size && !signingIn() && !inUse) restart({ others: false });
      else if (updateReady) log("app", `version ${updateReady} is ready; this window restarts for it when you choose`);
    });
    return;
  }
  if (argv.includes("--hidden")) return;
  if (askedFor(argv)) log("app", "another window brought this one forward");
  const parsed = parseProtocolArgs(argv);
  const action = parsed && isRequestId(parsed.requestId) ? parsed : null;
  if (action?.action === "deny") {
    clearApproval(action.requestId);
    chat.respond(action.requestId, "deny");
    updateTrayBadge();
    return;
  }
  if (action?.action === "review") {
    const p = chat.pendingPermissions().find((x) => x.requestId === action.requestId);
    if (p) return openConversation(p.conversationId);
  }
  showMain();
}
app5.on("second-instance", (_e, argv) => secondInstances.push(argv));
var startedAt = Date.now();
app5.on("activate", () => {
  if (process.argv.includes("--hidden") && Date.now() - startedAt < 5e3) return;
  secondInstances.push([]);
});
app5.on("open-url", (e, url) => {
  e.preventDefault();
  secondInstances.push([url]);
});
app5.on("window-all-closed", () => {
});
app5.on("before-quit", () => {
  if (isMac2 && !quitting) {
    chat.closeAll();
    scheduler?.stop();
    index.stop();
  }
  quitting = true;
  cancelAllLogins();
  void cancelChatGptSignIn();
  codexHub.stop();
  composer.closing = true;
  composer.flush();
});
var forwarderStage = process.env.CONVERSATIONS_FORWARDER_STAGE || null;
delete process.env.CONVERSATIONS_FORWARDER_STAGE;
void app5.whenReady().then(async () => {
  const sdk = await loadSdk(app5.getAppPath(), app5.isPackaged ? process.resourcesPath : null);
  if (sdk.ok) log("app", `Agent SDK from ${sdk.from}`);
  else log("app", `Agent SDK not found: ${sdk.err}`);
  const s = settings.load();
  nativeTheme2.themeSource = s.theme;
  nativeTheme2.on("updated", () => {
    for (const w of [mainWin, settingsWin]) if (w && !w.isDestroyed()) setTitleBarColors(w);
  });
  const loginChoice = sharedStartAtLogin();
  if (loginChoice !== null && loginChoice !== s.startAtLogin) settings.set({ startAtLogin: loginChoice });
  shareWithCodex(settings.get());
  void tidyCopies();
  automations.runner.start();
  settings.on("change", applySettings);
  if (app5.isPackaged && !askedFor(process.argv)) setStartAtLogin(settings.get().startAtLogin && !needsWelcome());
  if (isMac2) {
    Menu2.setApplicationMenu(macAppMenu({ settings: () => openSettings(), reportProblem: () => void shell2.openExternal(reportProblemUrl(APP_VERSION, "Mac")), quit: () => userQuit(), quitLabel: workspaceLabel() ? `Quit ${workspaceLabel()}` : "Quit Conversations" }));
    const dockIcon = appIcon("icon-mac.png");
    if (!dockIcon.isEmpty()) {
      try {
        app5.dock?.setIcon(dockIcon);
      } catch (e) {
        log("app", `could not set the Dock icon: ${e.message}`);
      }
    }
  }
  electronSession2.defaultSession.setPermissionRequestHandler((_wc, _permission, done) => done(false));
  electronSession2.defaultSession.setPermissionCheckHandler(() => false);
  void refreshClaude();
  registerIpc();
  log("app", `starting ${APP_VERSION} on ${thisMachine()}; data in ${appDataDir()}`);
  try {
    await index.start(path38.join(HERE, "index-worker.mjs"));
    index.watchLive(liveConversationIds);
  } catch (e) {
    log("index", `the index is not available: ${e.stack || e}`);
  }
  index.on("changed", (ids) => {
    overlay.settle(ids);
    broadcast("index-changed", ids);
  });
  scheduler = new SyncScheduler({
    isWindowVisible: () => !!mainWin && mainWin.isVisible() && !mainWin.isMinimized(),
    devices,
    pendingUploads: (sessions) => {
      if (!index.ready) return 0;
      const rows = index.db.prepare("SELECT id, local_mtime_ms FROM conversations WHERE local_mtime_ms IS NOT NULL AND item_count >= 0").all();
      return rows.filter((r) => {
        const pushed = sessions[r.id]?.pushedAt;
        return !!pushed && r.local_mtime_ms > Date.parse(pushed) + 5e3;
      }).length;
    },
    onDownloaded: () => index.scan("download"),
    appVersion: APP_VERSION,
    skipIds: () => [...chat.openIds()]
  });
  scheduler.on("status", (st) => broadcast("sync-status", st));
  void scheduler.start();
  phoneLink = new PhoneLink({
    handlers,
    askAllow: askAllowPhone,
    relayUrl: () => process.env.CONVERSATIONS_RELAY_URL || DEFAULT_RELAY_URL || null,
    onKeepAwake: () => applyKeepAwake(),
    onBattery: () => powerMonitor.onBatteryPower,
    runningChats: () => [...chat.runningIds()].map((id) => {
      const row = index.ready ? index.db.prepare("SELECT title FROM conversations WHERE id = ?").get(id) : void 0;
      return row?.title ?? "A chat";
    }),
    power: (action) => powerAction(action)
  });
  powerMonitor.on("on-ac", applyKeepAwake);
  powerMonitor.on("on-battery", applyKeepAwake);
  setTimeout(() => void phoneLink?.start(), Number(process.env.CONVERSATIONS_PHONE_LINK_DELAY_MS) || 2e4).unref();
  scheduler.on("status", () => phoneLink?.refresh());
  setTimeout(() => knownModels(claudeInstall().path), 2e4).unref();
  setTimeout(checkForUpdate, 15e3).unref();
  setInterval(checkForUpdate, 2 * 6e4).unref();
  const mainHere = listWorkspaces().workspaces[0];
  if (currentWorkspace().id !== "main" && !mainHere.disconnected && fs38.existsSync(path38.join(mainHere.syncHome, "config.json"))) {
    const keepMainCurrent = () => {
      const open2 = openNow();
      if (open2.includes("main") || open2.some((id) => id < currentWorkspace().id)) return;
      const child = spawn13(process.execPath, [baseEngine(), "pull-all", "--json"], { env: { ...baseEnv(), ELECTRON_RUN_AS_NODE: "1" }, windowsHide: true, stdio: "ignore" });
      child.on("error", (e) => log("sync", `main workspace sync could not start: ${e.message}`));
    };
    setTimeout(keepMainCurrent, 45e3).unref();
    setInterval(keepMainCurrent, 10 * 6e4).unref();
  }
  if (listWorkspaces().workspaces.length > 1) {
    const launcher = launcherPath(currentWorkspace());
    if (launcher && writeLauncher(currentWorkspace())) process.env.CONVERSATIONS_CLAUDE_LAUNCHER = launcher;
  }
  setTimeout(() => void updateUsage(0), 4e3).unref();
  setTimeout(() => sweepPidFiles(), 3e4).unref();
  setInterval(() => {
    if (mainWin?.isVisible() && !mainWin.isMinimized()) void updateUsage(4 * 6e4);
  }, 5 * 6e4).unref();
  registerProtocol();
  let lastBusy = /* @__PURE__ */ new Set();
  let usageAfterReply = null;
  chat.on("returned", (id, items) => broadcast("chat-returned", { conversationId: id, items }));
  chat.on("status", (st) => {
    broadcast("chat-status", st);
    alerts.note(st);
    automations.runner.onStatus(st.conversationId, st);
    const busy = chat.runningIds();
    if ([...lastBusy].some((x) => !busy.has(x))) {
      if (usageAfterReply) clearTimeout(usageAfterReply);
      usageAfterReply = setTimeout(() => void updateUsage(3e4), 4e3);
    }
    const flipped = [...busy].filter((x) => !lastBusy.has(x)).concat([...lastBusy].filter((x) => !busy.has(x)));
    lastBusy = busy;
    if (flipped.length) broadcast("index-changed", flipped);
    updateTrayBadge(true);
  });
  chat.on("rekeyed", (before, after) => {
    broadcast("index-changed", [before, after]);
    if (shownId !== before) return;
    let tries = 0;
    const open2 = () => {
      const have = index.ready && !!index.db.prepare("SELECT 1 FROM conversations WHERE id = ?").get(after);
      if (have) {
        if (shownId === before) mainWin?.webContents.send("event:open-conversation", after);
      } else if (tries++ < 30) setTimeout(open2, 500);
    };
    index.scan("rekey");
    open2();
  });
  chat.on("owned", (id, cwd) => {
    index.own(id, cwd);
    void markAppOwned(id);
  });
  chat.on("closed", () => scheduler?.retrySoon());
  chat.on("limit", (id, model, mode, cwd) => automations.runner.switchPending(id, limits.atLimit(id, model, mode, cwd)));
  chat.on("changed", () => updateTrayBadge());
  chat.on("permission", (p) => {
    updateTrayBadge();
    const watching = !!mainWin && mainWin.isVisible() && !mainWin.isMinimized() && mainWin.isFocused();
    const raisedNow = lastRaisedId === p.conversationId && Date.now() - lastRaisedAt < 2e3;
    if (!watching && !raisedNow) {
      const title = index.db.prepare("SELECT title FROM conversations WHERE id = ?").get(p.conversationId)?.title ?? "A conversation";
      const deny = () => {
        clearApproval(p.requestId);
        chat.respond(p.requestId, "deny");
        updateTrayBadge();
      };
      notifyApproval(p, title, () => openConversation(p.conversationId), currentWorkspace().id, deny, () => isMac2 && app5.dock?.bounce("informational"));
    }
  });
  buildTray();
  const hidden = process.argv.includes("--hidden");
  if (needsWelcome()) showWelcome();
  else ensureMain(!hidden);
  if (!askedFor(process.argv)) {
    const here = workspacesForWindow().workspaces;
    for (const id of leftOpen()) {
      const w = here.find((x) => x.id === id);
      if (id === currentWorkspace().id) continue;
      if (!w || !w.setUp || w.disconnected) {
        dropMark(id);
        continue;
      }
      log("app", `opening workspace ${id} again: its window was open when the app last stopped`);
      openWorkspaceWindow(id, hidden ? ["--hidden"] : []);
    }
  }
  void themeColors;
  const stageRoot = process.env.CONVERSATIONS_STAGE_ROOT;
  const appDist = process.env.CONVERSATIONS_APP_DIST;
  if (stageRoot && appDist) {
    try {
      writeRunningMark(stageRoot, appDist);
      const gone = cleanStages(stageRoot, appDist, void 0, forwarderStage ? [forwarderStage] : []);
      if (gone.length) log("app", `removed ${gone.length} old copy/copies of the app`);
    } catch (e) {
      log("app", `could not tidy old app copies: ${e.message}`);
    }
  }
  secondInstances.finish();
  powerMonitor.on("resume", () => markingOpen && markOpen(currentWorkspace().id));
  fs38.watchFile(registryPath(), { interval: 2e3 }, () => {
    broadcast("workspaces-changed", null);
    refreshLabels();
  });
  if (process.argv.includes("--restart-others")) restartOthers();
});
//# sourceMappingURL=main.mjs.map
