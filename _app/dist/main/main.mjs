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
var isStore = () => process.windowsStore === true || process.env.PIGEON_STORE_WORKER === "1";
function localBase() {
  const home = os.homedir();
  if (isStore()) return process.env.PIGEON_STORE_HOME || path.join(home, ".pigeon");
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
  const fresh2 = defaultSyncDir();
  const legacy = path2.join(claudeDir(), "conversation-sync");
  if (fs.existsSync(path2.join(fresh2, "config.json"))) return fresh2;
  if (fs.existsSync(path2.join(legacy, "config.json"))) return legacy;
  return fresh2;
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

// src/main/shared-lock.ts
import { execFile, execFileSync } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import fs3 from "node:fs";
import path4 from "node:path";
var MAGIC = Buffer.from("CVL2");
var sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function sharedProtector(file4, wrap, legacy, onProblem = () => {
}) {
  let key = null;
  let broken = null;
  let brokenAt = 0;
  const stillBroken = () => {
    if (broken && Date.now() - brokenAt > 10 * 6e4) broken = null;
    return broken;
  };
  const backup = `${file4}.bak`;
  const fromFile = (p, open2) => {
    let sealed;
    try {
      sealed = fs3.readFileSync(p);
    } catch (e) {
      if (e.code === "ENOENT") return null;
      throw e;
    }
    const k = open2(sealed);
    if (k.length !== 32) throw new Error("This PC's lock for saved passwords is damaged.");
    return k;
  };
  const opened = (p) => {
    try {
      return fromFile(p, (b) => wrap.unprotect(b));
    } catch (e) {
      const copy = fromFile(backup, (b) => wrap.unprotect(b));
      if (copy) return copy;
      throw e;
    }
  };
  const load2 = () => {
    if (key) return key;
    if (stillBroken()) throw new Error(broken);
    try {
      const found2 = opened(file4);
      if (found2) {
        if (!fs3.existsSync(backup)) fs3.copyFile(file4, backup, fs3.constants.COPYFILE_EXCL, () => {
        });
        return key = found2;
      }
      const made = randomBytes(32);
      const sealed = wrap.protect(made);
      fs3.mkdirSync(path4.dirname(file4), { recursive: true });
      const tmp = `${file4}.${randomUUID()}.tmp`;
      fs3.writeFileSync(tmp, sealed, { mode: 384 });
      try {
        fs3.linkSync(tmp, file4);
        fs3.copyFileSync(tmp, backup);
        return key = made;
      } catch (e) {
        if (e.code !== "EEXIST") throw e;
        for (let i = 0; i < 5; i++) {
          const theirs = opened(file4);
          if (theirs) return key = theirs;
          sleep(50);
        }
        throw new Error("This PC's lock for saved passwords couldn't be read.");
      } finally {
        fs3.rmSync(tmp, { force: true });
      }
    } catch (e) {
      broken = e.message || "This PC's lock for saved passwords couldn't be opened.";
      brokenAt = Date.now();
      onProblem(broken);
      throw new Error(broken);
    }
  };
  const isShared = (sealed) => sealed.length > MAGIC.length + 28 && sealed.subarray(0, MAGIC.length).equals(MAGIC);
  const sealShared = (plain2) => {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", load2(), iv);
    const body = Buffer.concat([c.update(plain2, "utf8"), c.final()]);
    return Buffer.concat([MAGIC, iv, c.getAuthTag(), body]);
  };
  const encrypt = (plain2) => {
    if (stillBroken() || !wrap.available()) return legacy.encrypt(plain2);
    try {
      return sealShared(plain2);
    } catch {
      return legacy.encrypt(plain2);
    }
  };
  const decrypt = (sealed) => {
    if (!isShared(sealed)) return legacy.decrypt(sealed);
    const iv = sealed.subarray(MAGIC.length, MAGIC.length + 12);
    const tag = sealed.subarray(MAGIC.length + 12, MAGIC.length + 28);
    const d = createDecipheriv("aes-256-gcm", load2(), iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(sealed.subarray(MAGIC.length + 28)), d.final()]).toString("utf8");
  };
  return {
    available: () => legacy.available(),
    encrypt,
    decrypt,
    reseal(sealed) {
      if (isShared(sealed) || stillBroken() || !wrap.available()) return null;
      try {
        const plain2 = legacy.decrypt(sealed);
        return sealShared(plain2);
      } catch {
        return null;
      }
    },
    async warm() {
      if (key || stillBroken() || !wrap.available() || !wrap.unprotectAsync) return;
      try {
        const sealed = fs3.readFileSync(file4);
        const k = await wrap.unprotectAsync(sealed);
        if (k.length === 32 && !key) key = k;
      } catch {
      }
    }
  };
}
var powershell = () => path4.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
var dpapiScript = (op) => `Add-Type -AssemblyName System.Security; [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${op}([Convert]::FromBase64String($env:CV_LOCK_IN), $null, 'CurrentUser'))`;
var dpapiOptions = (data) => ({ env: { ...process.env, CV_LOCK_IN: data.toString("base64") }, windowsHide: true, timeout: 15e3, encoding: "utf8" });
function dpapiWrap() {
  const run3 = (op, data) => {
    const out = execFileSync(powershell(), ["-NoProfile", "-NonInteractive", "-Command", dpapiScript(op)], dpapiOptions(data));
    return Buffer.from(out.trim(), "base64");
  };
  return {
    available: () => process.platform === "win32",
    protect: (key) => run3("Protect", key),
    unprotect: (sealed) => run3("Unprotect", sealed),
    unprotectAsync: (sealed) => new Promise(
      (resolve, reject) => execFile(powershell(), ["-NoProfile", "-NonInteractive", "-Command", dpapiScript("Unprotect")], dpapiOptions(sealed), (err, out) => err ? reject(err) : resolve(Buffer.from(String(out).trim(), "base64")))
    )
  };
}
function safeStorageWrap(s) {
  return {
    available: () => s.isEncryptionAvailable(),
    protect: (key) => s.encryptString(key.toString("base64")),
    unprotect: (sealed) => Buffer.from(s.decryptString(sealed), "base64")
  };
}

// src/main/open-windows.ts
import fs4 from "node:fs";
import os4 from "node:os";
import path5 from "node:path";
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
var markFile = (id, dir = openMarksDir()) => path5.join(dir, `${id}.json`);
function readMark(id, dir = openMarksDir()) {
  try {
    const m = JSON.parse(fs4.readFileSync(markFile(id, dir), "utf8"));
    return typeof m?.pid === "number" ? m : null;
  } catch {
    return null;
  }
}
function markOpen(id, pid = process.pid, dir = openMarksDir()) {
  try {
    fs4.mkdirSync(dir, { recursive: true });
    const tmp = `${markFile(id, dir)}.${pid}.tmp`;
    fs4.writeFileSync(tmp, JSON.stringify({ pid, at: (/* @__PURE__ */ new Date()).toISOString() }));
    fs4.renameSync(tmp, markFile(id, dir));
  } catch {
  }
}
function unmarkOpen(id, pid = process.pid, dir = openMarksDir()) {
  if (readMark(id, dir)?.pid !== pid) return;
  try {
    fs4.rmSync(markFile(id, dir), { force: true });
  } catch {
  }
}
function openElsewhere(id, pid = process.pid, dir = openMarksDir(), alive = processAlive, since = bootTime()) {
  const m = readMark(id, dir);
  return live(m, alive, since) && m.pid !== pid;
}
var recorded = (dir) => {
  try {
    return fs4.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).filter((id) => isWorkspaceId(id));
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
    fs4.rmSync(markFile(id, dir), { force: true });
  } catch {
  }
}

// src/main/workspace-actions.ts
import fs7 from "node:fs";
import os6 from "node:os";
import path8 from "node:path";
import { spawn as spawn2 } from "node:child_process";

// src/main/log.ts
import fs5 from "node:fs";
import path6 from "node:path";
var file = null;
function log(scope, message) {
  try {
    file ??= path6.join(appDataDir(), "app.log");
    try {
      if (fs5.statSync(file).size > 1024 * 1024) fs5.renameSync(file, `${file}.1`);
    } catch {
    }
    fs5.appendFileSync(file, `${(/* @__PURE__ */ new Date()).toISOString()} [${scope}] ${message}
`);
  } catch {
  }
  if (process.env.CONVERSATIONS_DEBUG) console.log(`[${scope}] ${message}`);
}

// src/main/claude.ts
import fs6 from "node:fs";
import os5 from "node:os";
import path7 from "node:path";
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
    const p = path7.posix;
    out.push(p.join(home, ".local", "bin", "claude"), p.join(home, ".claude", "local", "claude"));
    out.push("/opt/homebrew/bin/claude", "/usr/local/bin/claude");
    for (const d of [".npm-global", ".volta", ".bun"]) out.push(p.join(home, d, "bin", "claude"));
    return out;
  }
  const appData = env.APPDATA || path7.join(home, "AppData", "Roaming");
  const local2 = env.LOCALAPPDATA || path7.join(home, "AppData", "Local");
  out.push(path7.join(home, ".local", "bin", "claude.exe"));
  out.push(path7.join(appData, "npm", "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe"));
  out.push(path7.join(local2, "Programs", "claude", "claude.exe"));
  return out;
}
function onPath(envPath = process.env.PATH ?? "") {
  return envPath.split(":").filter((d) => d.startsWith("/")).map((d) => path7.posix.join(d, "claude"));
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
        const m = fs6.readFileSync(line, "utf8").match(/"%dp0%\\([^"]+\.exe)"/i);
        if (m) out.push(path7.join(path7.dirname(line), m[1]));
      } catch {
      }
    }
  }
  return out;
}
var isFile = (p) => {
  try {
    return fs6.statSync(p).isFile();
  } catch {
    return false;
  }
};
function signedInNow() {
  try {
    if (fs6.existsSync(path7.join(claudeDir(), ".credentials.json"))) return true;
    const record = process.env.CLAUDE_CONFIG_DIR ? path7.join(claudeDir(), ".claude.json") : path7.join(os5.homedir(), ".claude.json");
    const cfg = JSON.parse(fs6.readFileSync(record, "utf8"));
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
async function repairNpmInstall(pkg = path7.join(process.env.APPDATA || path7.join(os5.homedir(), "AppData", "Roaming"), "npm", "node_modules", "@anthropic-ai", "claude-code"), node = process.execPath) {
  const exe = path7.join(pkg, "bin", "claude.exe");
  const step = path7.join(pkg, "install.cjs");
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
    const s = JSON.parse(fs6.readFileSync(path7.join(claudeDir(), "settings.json"), "utf8"));
    return typeof s?.model === "string" && s.model.trim() ? s.model.trim() : null;
  } catch {
    return null;
  }
}
var terminal = null;
function hasWindowsTerminal() {
  if (process.platform !== "win32") return false;
  if (terminal !== null) return terminal;
  const alias = path7.join(process.env.LOCALAPPDATA || "", "Microsoft", "WindowsApps", "wt.exe");
  if (fs6.existsSync(alias)) return terminal = true;
  void run("where.exe", ["wt"], 1e4).then((out) => terminal = out.trim().length > 0);
  return false;
}

// src/main/words.ts
var PC = process.platform === "darwin" ? "Mac" : "PC";

// src/main/workspace-actions.ts
function signedIn(w) {
  try {
    if (fs7.existsSync(path8.join(w.claudeDir, ".credentials.json"))) return true;
    const cfg = w.id === "main" ? mainAccountRecord() : path8.join(w.claudeDir, ".claude.json");
    return !!JSON.parse(fs7.readFileSync(cfg, "utf8"))?.oauthAccount;
  } catch {
    return false;
  }
}
function workspacesForWindow() {
  const { workspaces } = listWorkspaces();
  const current = currentWorkspace().id;
  const here = workspaces.map((w) => ({ id: w.id, name: w.name, remote: w.remote, setUp: w.id === "main" || fs7.existsSync(path8.join(w.syncHome, "repo", ".git")), signedIn: signedIn(w), disconnected: w.disconnected, openElsewhere: w.id !== current && openElsewhere(w.id) }));
  const elsewhere = readShared().filter((s) => !here.some((h) => h.id === s.id)).map((s) => ({ ...s, setUp: false, signedIn: false, disconnected: false }));
  return { current, workspaces: [...here, ...elsewhere] };
}
var sharedDir = () => path8.join(baseRepoDir(), "_shared", "workspaces");
function readShared() {
  let files2 = [];
  try {
    files2 = fs7.readdirSync(sharedDir()).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
  const out = [];
  for (const f of files2) {
    try {
      const w = JSON.parse(fs7.readFileSync(path8.join(sharedDir(), f), "utf8"));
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
  return /^https:\/\/[^/]+\/.+/.test(v) || /^git@[^:]+:.+/.test(v) || path8.isAbsolute(v) && fs7.existsSync(v);
}
function baseMachine() {
  try {
    const cfg = JSON.parse(fs7.readFileSync(path8.join(path8.dirname(baseRepoDir()), "config.json"), "utf8"));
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
  const made = [w.syncHome, w.claudeDir].filter((d) => !fs7.existsSync(d));
  fs7.mkdirSync(w.claudeDir, { recursive: true });
  const installer = path8.join(path8.dirname(baseEngine()), "install.mjs");
  const r = await run2([installer, "--remote", remote, "--machine", baseMachine()], { ...baseEnv(), CLAUDE_CONFIG_DIR: w.claudeDir, CLAUDE_SYNC_HOME: w.syncHome }, 10 * 6e4);
  if (r.code !== 0) {
    const why = r.out.trim().split(/\r?\n/).filter(Boolean).pop() ?? "the setup stopped";
    log("app", `workspace ${id} setup failed: ${r.out.trim().slice(-600)}`);
    if (isNew) removeWorkspace(id);
    for (const d of made) {
      try {
        fs7.rmSync(d, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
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
  const target = path8.join(w.dataDir, "settings.json");
  if (fs7.existsSync(target)) return;
  let s = {};
  try {
    s = JSON.parse(fs7.readFileSync(path8.join(listWorkspaces().workspaces[0].dataDir, "settings.json"), "utf8"));
  } catch {
  }
  delete s.folders;
  try {
    fs7.mkdirSync(w.dataDir, { recursive: true });
    fs7.writeFileSync(target, JSON.stringify({ ...s, welcomed: true }, null, 2));
  } catch (e) {
    log("app", `could not start ${w.id}'s settings: ${e.message}`);
  }
}
function launcherDir() {
  if (process.env.CONVERSATIONS_LAUNCHER_DIR) return process.env.CONVERSATIONS_LAUNCHER_DIR;
  if (process.platform !== "win32") return path8.join(os6.homedir(), ".local", "bin");
  if (isStore()) return path8.join(os6.homedir(), ".local", "bin");
  return path8.join(localBase(), "Microsoft", "WindowsApps");
}
function launcherPath(w) {
  return path8.join(launcherDir(), process.platform === "win32" ? `claude-${w.id}.cmd` : `claude-${w.id}`);
}
function claudeExe() {
  if (process.platform !== "win32") return findClaudeNow() ?? "claude";
  const npm = path8.join(process.env.APPDATA || path8.join(os6.homedir(), "AppData", "Roaming"), "npm", "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe");
  if (fs7.existsSync(npm)) return npm;
  const native = path8.join(os6.homedir(), ".local", "bin", "claude.exe");
  return fs7.existsSync(native) ? native : "claude";
}
function launcherScript(platform, exe, env, name) {
  if (platform === "win32") {
    const q = (s) => s.replace(/%/g, "%%");
    const set2 = (k) => `set "${k}=${q(env[k] ?? "")}"`;
    return ["@echo off", set2("CLAUDE_CONFIG_DIR"), set2("CLAUDE_SYNC_HOME"), `${exe === "claude" ? "claude" : `"${q(exe)}"`} %*`, ""].join("\r\n");
  }
  const sq = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
  const set = (k) => env[k] ? `export ${k}=${sq(env[k])}` : `unset ${k}`;
  return ["#!/bin/sh", `# Claude Code in the ${name.replace(/[\r\n]/g, " ")} workspace. Written by Pigeon.`, set("CLAUDE_CONFIG_DIR"), set("CLAUDE_SYNC_HOME"), `exec ${exe === "claude" ? "claude" : sq(exe)} "$@"`, ""].join("\n");
}
function writeLauncher(w) {
  const file4 = launcherPath(w);
  if (!file4) return false;
  const env = w.id === "main" ? baseEnv() : { CLAUDE_CONFIG_DIR: w.claudeDir, CLAUDE_SYNC_HOME: w.syncHome };
  const body = launcherScript(process.platform, claudeExe(), { CLAUDE_CONFIG_DIR: env.CLAUDE_CONFIG_DIR, CLAUDE_SYNC_HOME: env.CLAUDE_SYNC_HOME }, w.name);
  try {
    fs7.mkdirSync(path8.dirname(file4), { recursive: true });
    fs7.writeFileSync(file4, body, { mode: 493 });
    if (process.platform !== "win32") fs7.chmodSync(file4, 493);
    return true;
  } catch (e) {
    log("app", `could not write ${file4}: ${e.message}`);
    return false;
  }
}

// src/main/main.ts
import fs53 from "node:fs";
import { execFile as execFile8, spawn as spawn15 } from "node:child_process";
import os28 from "node:os";
import path54 from "node:path";
import { randomUUID as randomUUID14 } from "node:crypto";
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
import { app as app5, BrowserWindow as BrowserWindow3, clipboard, safeStorage, dialog as dialog3, ipcMain, Menu as Menu2, nativeImage, nativeTheme as nativeTheme2, Notification as Notification2, powerMonitor, powerSaveBlocker, session as electronSession3, shell as shell2, Tray } from "electron";

// src/main/index/service.ts
import fs9 from "node:fs";
import os7 from "node:os";
import path10 from "node:path";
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
import fs8 from "node:fs";
import path9 from "node:path";
function readJson(p) {
  try {
    return JSON.parse(fs8.readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}
function readDevices(repoDir2) {
  const dir = path9.join(repoDir2, "_devices");
  const out = [];
  try {
    for (const f of fs8.readdirSync(dir)) {
      if (!f.endsWith(".json")) continue;
      const d = readJson(path9.join(dir, f));
      if (d?.name) out.push({ ...d, slug: f.replace(/\.json$/, "") });
    }
  } catch {
  }
  return out;
}
var PARTS_FILE = "transcript.parts.json";
var PART_FILE = /^transcript\.\d{3}\.jsonl$/;
var isPackedTranscript = (file4) => file4.endsWith(".gz") || path9.basename(file4) === PARTS_FILE;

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
  dbPath = path10.join(appDataDir(), "index.db");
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
        fs9.rmSync(`${this.dbPath}${suffix}`, { force: true });
      } catch {
      }
    }
  }
  /** The worker, and the promise of its "ready" message; rejected if it dies first. */
  spawnWorker() {
    const worker = new Worker(this.workerFile, {
      env: isStore() ? { ...process.env, PIGEON_STORE_WORKER: "1" } : void 0,
      // (its folders are elsewhere: shared/dirs.ts)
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
      if (!fs9.existsSync(dir)) return;
      try {
        const w = fs9.watch(dir, { recursive: true }, (_ev, file4) => {
          if (!file4) return this.scan("watch");
          const rel = String(file4);
          if (rel.startsWith(".git") || rel.includes(`${path10.sep}.git${path10.sep}`)) return;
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
      const parts = rel.split(path10.sep);
      if (parts.length === 2 && parts[1].endsWith(".jsonl")) return parts[1].slice(0, -6);
      return null;
    });
    add(repoDir(), (rel) => {
      const parts = rel.split(path10.sep);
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
        const st = fs9.statSync(file4);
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
    let found2 = null;
    try {
      const row = this.db.prepare("SELECT local_path FROM conversations WHERE id = ?").get(id);
      if (row?.local_path && fs9.existsSync(row.local_path)) found2 = row.local_path;
    } catch {
    }
    if (!found2) {
      try {
        for (const d of fs9.readdirSync(projectsDir(), { withFileTypes: true })) {
          if (!d.isDirectory()) continue;
          const f = path10.join(projectsDir(), d.name, `${id}.jsonl`);
          if (fs9.existsSync(f)) {
            found2 = f;
            break;
          }
        }
      } catch {
      }
    }
    this.hotPaths.set(id, { path: found2, at: Date.now() });
    return found2;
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
    const st = fs9.statSync(file4);
    const sig = `${st.size}:${st.mtimeMs}`;
    if (this.gzCache?.file === file4 && this.gzCache.sig === sig) return this.gzCache.buf;
    const gunzip = (f) => new Promise((resolve, reject) => zlib.gunzip(fs9.readFileSync(f), (err, out) => err ? reject(err) : resolve(out)));
    let buf;
    if (path10.basename(file4) === PARTS_FILE) {
      const manifest = JSON.parse(fs9.readFileSync(file4, "utf8"));
      const names = (Array.isArray(manifest.parts) ? manifest.parts : []).map((p) => String(p?.file ?? ""));
      if (names.some((n) => !PART_FILE.test(n))) throw new Error("a part has a name it can't have");
      buf = Buffer.concat(await Promise.all(names.map((n) => fs9.promises.readFile(path10.join(path10.dirname(file4), n)))));
    } else buf = await gunzip(file4);
    this.gzCache = { file: file4, sig, buf };
    return buf;
  }
  async image(key) {
    const [enc2, offStr, blockStr, subStr] = key.split("|");
    const file4 = decodeURIComponent(enc2 ?? "");
    const offset = Number(offStr);
    const block = Number(blockStr);
    const sub = subStr === void 0 ? null : Number(subStr);
    if (sub !== null && !Number.isInteger(sub)) return null;
    const allowed2 = [projectsDir(), repoDir()].some((root) => path10.resolve(file4).toLowerCase().startsWith(path10.resolve(root).toLowerCase() + path10.sep));
    if (!allowed2 || !Number.isFinite(offset) || !Number.isFinite(block)) return null;
    try {
      let line;
      if (isPackedTranscript(file4)) {
        const buf = await this.unpacked(file4);
        const end = buf.indexOf(10, offset);
        line = buf.toString("utf8", offset, end === -1 ? void 0 : end);
      } else {
        const fd = fs9.openSync(file4, "r");
        const chunks = [];
        let pos = offset;
        for (; ; ) {
          const b2 = Buffer.alloc(1024 * 1024);
          const n = fs9.readSync(fd, b2, 0, b2.length, pos);
          if (n <= 0) break;
          const nl = b2.subarray(0, n).indexOf(10);
          if (nl >= 0) {
            chunks.push(b2.subarray(0, nl));
            break;
          }
          chunks.push(b2.subarray(0, n));
          pos += n;
        }
        fs9.closeSync(fd);
        line = Buffer.concat(chunks).toString("utf8");
      }
      const entry = JSON.parse(line);
      const outer = entry?.message?.content?.[block] ?? entry?.attachment?.prompt?.[block];
      const b = sub === null ? outer : outer?.type === "tool_result" && Array.isArray(outer.content) ? outer.content[sub] : null;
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
  const local2 = new Set(db.prepare("SELECT DISTINCT project_id FROM conversations WHERE local_path IS NOT NULL AND item_count >= 0").all().map((r) => r.project_id));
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
    projects.push({ id, label: p.label, kind: "repo", count: p.count, folder: folders3[id] ?? null, onThisPc: local2.has(id) });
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
function search(db, text, ctx2, { includeTools = false, limit = 20, suggest = true } = {}) {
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
  if (!out.length && q && suggest) {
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
        const again = search(db, best.term, ctx2, { includeTools, limit: 200, suggest: false });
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
  const cut3 = rows.length > limit;
  const items = rows.slice(0, limit).reverse().map((x) => JSON.parse(x.json));
  return { title: toRow(r, ctx2).title, items, cut: cut3 };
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
import fs14 from "node:fs";
import os8 from "node:os";
import path13 from "node:path";
import { EventEmitter as EventEmitter3 } from "node:events";
import { spawn as spawn4 } from "node:child_process";
import { net } from "electron";

// src/main/sync/public-watch.ts
import fs10 from "node:fs";
import path11 from "node:path";
var PUBLIC_MARKER = "repo-public.json";
var EVERY_MS = 6 * 60 * 6e4;
function githubRepoOf(remote) {
  const m = /github\.com[/:]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(remote.replace(/^https:\/\/[^@/]+@/, "https://"));
  return m ? `${m[1]}/${m[2]}` : null;
}
async function askGitHub(repo, get = fetch, timeoutMs = 1e4) {
  try {
    const r = await get(`https://api.github.com/repos/${repo}`, { headers: { accept: "application/vnd.github+json", "user-agent": "conversations-sync" }, signal: AbortSignal.timeout(timeoutMs) });
    if (r.status === 404) return "private";
    if (r.status !== 200) return "unknown";
    const info = await r.json();
    return info?.private === false ? "public" : info?.private === true ? "private" : "unknown";
  } catch {
    return "unknown";
  }
}
var PublicWatch = class {
  constructor(syncDir2, ask = (repo) => askGitHub(repo), now = Date.now) {
    this.syncDir = syncDir2;
    this.ask = ask;
    this.now = now;
  }
  syncDir;
  ask;
  now;
  checkedAt = 0;
  remote = "";
  marker() {
    return path11.join(this.syncDir(), PUBLIC_MARKER);
  }
  /** The repository the marker was left for (null: none, or one that can't be read). */
  marked() {
    try {
      const m = JSON.parse(fs10.readFileSync(this.marker(), "utf8"));
      return typeof m.repo === "string" ? m.repo : null;
    } catch {
      return null;
    }
  }
  /** Whether the repository is public now (asked again when it's time, or when the remote changed). */
  async isPublic(remote) {
    const repo = githubRepoOf(remote);
    const markedFor = this.marked();
    if (!repo || fs10.existsSync(this.marker()) && markedFor !== repo) {
      fs10.rmSync(this.marker(), { force: true });
      if (!repo) return false;
    }
    const marked = this.marked() === repo;
    const due = remote !== this.remote || this.now() - this.checkedAt > (marked ? 5 * 6e4 : EVERY_MS);
    if (!due) return marked;
    const seen = await this.ask(repo);
    this.remote = remote;
    this.checkedAt = seen === "unknown" ? this.now() - (marked ? 0 : EVERY_MS - 10 * 6e4) : this.now();
    if (seen === "public") {
      fs10.writeFileSync(this.marker(), JSON.stringify({ repo, at: new Date(this.now()).toISOString() }));
      return true;
    }
    if (seen === "private") fs10.rmSync(this.marker(), { force: true });
    return seen === "private" ? false : marked;
  }
};

// src/main/settings.ts
import fs11 from "node:fs";
import path12 from "node:path";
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
  carryOnAtReset: true,
  switchHandover: "whole",
  goalTokenBudget: 5e6,
  shareInstructions: true,
  shareTools: true,
  agentsStartModels: true,
  agentsStartClaude: true,
  agentsStartOpenAI: true,
  agentsStartGoogle: true,
  folders: {},
  welcomed: false,
  termsAcceptedAt: null
};
var isBool = (v) => typeof v === "boolean";
var isInt = (v, min, max) => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
function isFolders(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const entries = Object.entries(v);
  return entries.length <= 1e3 && entries.every(([k, p]) => k.length > 0 && k.length <= 400 && typeof p === "string" && p.length <= 1e3 && path12.isAbsolute(p));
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
  carryOnAtReset: isBool,
  switchHandover: (v) => v === "whole" || v === "handoff" || v === "ask",
  goalTokenBudget: (v) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 1e9,
  shareInstructions: isBool,
  shareTools: isBool,
  agentsStartModels: isBool,
  agentsStartClaude: isBool,
  agentsStartOpenAI: isBool,
  agentsStartGoogle: isBool,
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
    this.file = path12.join(appDataDir(), "settings.json");
    try {
      const raw = JSON.parse(fs11.readFileSync(this.file, "utf8"));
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
    fs11.writeFileSync(tmp, JSON.stringify(this.value, null, 2));
    fs11.renameSync(tmp, this.file);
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
import fs12 from "node:fs";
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
    if (!fs12.existsSync(script)) {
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
      let json2 = null;
      const last2 = out.trim().split("\n").pop();
      if (last2) {
        try {
          json2 = JSON.parse(last2);
        } catch {
        }
      }
      const ms = Date.now() - t0;
      if (code !== 0) log("engine", `${args[0]} exited ${code} in ${ms} ms: ${err.split("\n")[0].slice(0, 300)}`);
      resolve({ ok: code === 0 && !!json2 && json2.ok !== false, code, json: json2, stderr: err, stdout: out, ms });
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
  if (!fs12.existsSync(script)) {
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
import fs13 from "node:fs";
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
      const v = JSON.parse(fs13.readFileSync(this.file, "utf8"));
      return typeof v?.head === "string" ? v.head : null;
    } catch {
      return null;
    }
  }
  set(head) {
    try {
      const tmp = `${this.file}.${process.pid}.tmp`;
      fs13.writeFileSync(tmp, JSON.stringify({ head, at: (/* @__PURE__ */ new Date()).toISOString() }));
      fs13.renameSync(tmp, this.file);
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
    this.heads = new HeadStore(path13.join(appDataDir(), "sync-head.json"));
    try {
      this.recent = JSON.parse(fs14.readFileSync(path13.join(appDataDir(), "activity.json"), "utf8"));
    } catch {
    }
  }
  opts;
  timer = null;
  running = false;
  phase = "idle";
  /** The repository made public after setup: nothing syncs until it's private again (public-watch.ts). */
  publicWatch = new PublicWatch(syncDir, (repo) => askGitHub(repo, (url, init) => net.fetch(url, init)));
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
      fs14.writeFileSync(path13.join(appDataDir(), "activity.json"), JSON.stringify(this.recent));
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
      if (await this.publicWatch.isPublic(readSyncConfig()?.remote ?? "").catch(() => false)) {
        if (this.phase !== "public") log("sync", "the conversations repository is public on GitHub: nothing syncs until it's private");
        this.phase = "public";
        return;
      }
      if (this.phase === "public") this.phase = "checking";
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
        const pull = await runEngineSerial(args, { timeoutMs: 30 * 6e4 });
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
        const pp = await runEngineSerial(["push-pending", "--json"], { timeoutMs: 30 * 6e4 });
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
    } else if (this.phase === "public") {
      headline = "Chat repository is public";
      detail = "Nothing syncs until it's private";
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

// src/main/taskbar-shortcut.ts
import path14 from "node:path";
function keepTaskbarShortcut(d) {
  const same = (a, b) => path14.resolve(a).toLowerCase() === path14.resolve(b).toLowerCase();
  const leadsTo = (link) => {
    try {
      return d.target(link) || null;
    } catch {
      return null;
    }
  };
  const pigeon = path14.join(d.dir, "Pigeon.lnk");
  const opens = d.exists(pigeon) ? leadsTo(pigeon) : null;
  if (!opens || !same(opens, d.exe)) return null;
  const file4 = path14.join(d.dir, `${path14.basename(d.exe, path14.extname(d.exe))}.lnk`);
  if (path14.basename(file4).toLowerCase() === "pigeon.lnk") return null;
  const now = d.exists(file4) ? leadsTo(file4) : null;
  if (now && same(now, d.exe)) {
    d.hide(file4);
    return "hidden";
  }
  if (now && d.exists(now)) return null;
  if (!d.create(file4, { target: d.exe, icon: d.exe, iconIndex: 0, appUserModelId: d.appId })) return null;
  d.hide(file4);
  return "added";
}

// src/main/import-chats.ts
import fs17 from "node:fs";
import { randomUUID as randomUUID3 } from "node:crypto";
import { DatabaseSync as DatabaseSync2 } from "node:sqlite";
import fsp from "node:fs/promises";
import os9 from "node:os";
import path16 from "node:path";
import readline from "node:readline";

// src/main/codex/history.ts
import fs15 from "node:fs";
import { randomUUID as randomUUID2 } from "node:crypto";

// src/shared/summary.ts
var GENERATE_IMAGE = "GenerateImage";

// src/main/codex/history.ts
var READ_WHOLE_MAX = 500 * 1024 * 1024;
var READ_ENDS = [64 * 1024 * 1024, 256 * 1024 * 1024, READ_WHOLE_MAX];
function readEntries(file4, wholeMax = READ_WHOLE_MAX, ends = READ_ENDS) {
  let text;
  try {
    if (fs15.statSync(file4).size > wholeMax) {
      let tail = [];
      for (const end of ends) {
        tail = tailEntries(file4, end);
        if (lastBoundary(tail) || toTurns(tail).reduce((n, t) => n + t.text.length, 0) > HISTORY_MAX) return tail;
      }
      return [{ type: "user", message: { role: "user", content: "[Pigeon app: this chat is very long; its start is left out here. What follows is its newest part.]" } }, ...tail];
    }
    text = fs15.readFileSync(file4, "utf8");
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
function newestTurns(turns, max) {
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
  return { kept, from };
}
function toResponseItems(turns, max = HISTORY_MAX) {
  const { kept, from } = newestTurns(turns, max);
  const items = kept.map((t) => ({ type: "message", role: t.role, content: [{ type: t.role === "user" ? "input_text" : "output_text", text: t.text }] }));
  if (from > 0) items.unshift({ type: "message", role: "user", content: [{ type: "input_text", text: `[Pigeon app: the first ${from} turns of this chat are left out to fit; what follows is the rest of it.]` }] });
  return items;
}
function historyFor(entries, seenUuid, threadId = null) {
  let from = lastBoundary(entries);
  if (seenUuid) {
    const i = entries.findIndex((e) => e.uuid === seenUuid);
    if (i < 0) return toResponseItems(toTurns(entries.slice(from)));
    from = Math.max(from, i + 1);
  }
  return toResponseItems(toTurns(entries.slice(from).filter((e) => !threadId || e.codex?.threadId !== threadId)));
}
function lastBoundary(entries) {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (!e.isSidechain && e.type === "system" && e.subtype === "compact_boundary") return i + 1;
  }
  return 0;
}
function handoffEntries(entries, brief, from, to) {
  const parent = lastUuid(entries);
  const last2 = [...entries].reverse().find((e) => !e.isSidechain && e.sessionId && e.cwd);
  if (!parent || !last2) return [];
  const text = [
    "This session is being continued from a previous conversation. The summary below covers the earlier portion of the conversation.",
    `[Pigeon app: the user switched this chat from ${from.label} to ${to.label}. ${from.label} wrote this handoff brief for you; start from it. The full chat stays in the chat's file.]`,
    brief
  ].join("\n\n");
  const handoff = { from: from.model, fromLabel: from.label, to: to.model, brief };
  const base = { isSidechain: false, timestamp: (/* @__PURE__ */ new Date()).toISOString(), userType: "external", entrypoint: "conversations", cwd: last2.cwd, sessionId: last2.sessionId };
  const boundary = { ...base, parentUuid: null, logicalParentUuid: parent, type: "system", subtype: "compact_boundary", content: "Conversation compacted", level: "info", compactMetadata: { trigger: "manual" }, pigeonHandoff: handoff, uuid: randomUUID2() };
  const summary2 = { ...base, parentUuid: boundary.uuid, type: "user", message: { role: "user", content: text }, isVisibleInTranscriptOnly: true, isCompactSummary: true, pigeonHandoff: handoff, uuid: randomUUID2() };
  return [boundary, summary2];
}
function lastReplyModel(entries) {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (!e.isSidechain && e.type === "assistant" && e.message?.model && e.message.model !== "<synthetic>") return e.message.model;
  }
  return null;
}
var CLAUDE_HANDOVER_MAX = 6e5;
var IMAGE_CHARS = 6e3;
var CLAUDE_SUMMARY_MAX = 28e4;
var HANDOVER_READ_MAX = 16 * 1024 * 1024;
function tailEntries(file4, max) {
  let fd = null;
  try {
    fd = fs15.openSync(file4, "r");
    const size = fs15.fstatSync(fd).size;
    const len = Math.min(size, max);
    const buf = Buffer.alloc(len);
    fs15.readSync(fd, buf, 0, len, size - len);
    const lines = buf.toString("utf8").split("\n");
    if (len < size) lines.shift();
    const out = [];
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        out.push(JSON.parse(line));
      } catch {
      }
    }
    return out;
  } catch {
    return [];
  } finally {
    if (fd !== null) fs15.closeSync(fd);
  }
}
function lastReplyIsCodex(file4) {
  for (const max of [1024 * 1024, HANDOVER_READ_MAX]) {
    const entries = tailEntries(file4, max);
    for (let i = entries.length - 1; i >= 0; i--) {
      const e = entries[i];
      if (!e.isSidechain && e.type === "assistant") return !!e.codex;
    }
  }
  return false;
}
function readForHandover(file4) {
  return tailEntries(file4, HANDOVER_READ_MAX);
}
function contextChars(e) {
  const c = e.message?.content;
  if (typeof c === "string") return c.length;
  let n = 0;
  for (const b of Array.isArray(c) ? c : []) {
    if (b.type === "image") n += IMAGE_CHARS;
    else if (b.type === "text") n += String(b.text ?? "").length;
    else if (b.type === "thinking") n += String(b.thinking ?? "").length;
    else if (b.type === "tool_use") n += JSON.stringify(b.input ?? {}).length;
    else if (b.type === "tool_result") {
      const r = b.content;
      if (typeof r === "string") n += r.length;
      else for (const x of Array.isArray(r) ? r : []) n += x.type === "image" ? IMAGE_CHARS : String(x.text ?? "").length;
    }
  }
  return n;
}
function claudeHandover(entries) {
  let from = 0;
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (!e.isSidechain && e.type === "system" && e.subtype === "compact_boundary") {
      from = i + 1;
      break;
    }
  }
  const tail = entries.slice(from).filter((e) => !e.isSidechain);
  if (!tail.some((e) => e.codex)) return [];
  const size = tail.reduce((n, e) => n + contextChars(e), 0);
  if (size <= CLAUDE_HANDOVER_MAX) return [];
  const parent = lastUuid(entries);
  const last2 = [...tail].reverse().find((e) => e.sessionId && e.cwd);
  if (!parent || !last2) return [];
  const { kept, from: left } = newestTurns(toTurns(tail), CLAUDE_SUMMARY_MAX);
  const text = [
    "This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation.",
    `[Pigeon app: this chat ran on another company's model (through Codex or Antigravity), and its record was too long to hand over whole. Below is the chat since its last summary, with long tool outputs cut short${left ? `; its first ${left} turns are left out to fit` : ""}. The full record stays in the chat's file.]`,
    ...kept.map((t) => `${t.role === "user" ? "User" : "Assistant"}:
${t.text}`)
  ].join("\n\n");
  const base = { isSidechain: false, timestamp: (/* @__PURE__ */ new Date()).toISOString(), userType: "external", entrypoint: "conversations", cwd: last2.cwd, sessionId: last2.sessionId };
  const boundary = { ...base, parentUuid: null, logicalParentUuid: parent, type: "system", subtype: "compact_boundary", content: "Conversation compacted", level: "info", compactMetadata: { trigger: "auto", preTokens: Math.round(size / 4) }, uuid: randomUUID2() };
  const summary2 = { ...base, parentUuid: boundary.uuid, type: "user", message: { role: "user", content: text }, isVisibleInTranscriptOnly: true, isCompactSummary: true, uuid: randomUUID2() };
  return [boundary, summary2];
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
  /** When the next entries happened (an imported chat keeps its own times); null: now. */
  when = null;
  at(iso) {
    this.when = iso;
  }
  setModel(model) {
    this.ctx = { ...this.ctx, model };
  }
  base(type) {
    const uuid = randomUUID2();
    const e = {
      parentUuid: this.parent,
      isSidechain: false,
      type,
      uuid,
      timestamp: this.when ?? (/* @__PURE__ */ new Date()).toISOString(),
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
  /**
   * A step and its outcome: a tool_use, then the tool_result that answers it. Images it
   * returned (a generated image, an MCP tool's screenshot) go in the result as Claude Code
   * keeps a tool's images, so the chat shows them and Claude reads them later.
   */
  step(name, input, result, isError, toolUseResult, images = []) {
    const id = `toolu_codex_${randomUUID2().replace(/-/g, "").slice(0, 20)}`;
    const use = { ...this.base("assistant"), message: this.message([{ type: "tool_use", id, name, input }], "tool_use") };
    const content = images.length ? [{ type: "text", text: cut(result, 2e4) }, ...images.map((a) => ({ type: "image", source: { type: "base64", media_type: a.mediaType, data: a.data } }))] : cut(result, 2e4);
    const res = {
      ...this.base("user"),
      message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content, ...isError ? { is_error: true } : {} }] },
      ...toolUseResult ? { toolUseResult } : {}
    };
    return [use, res];
  }
  /** A step on its own (an imported session: its outcome comes later, maybe after other steps). */
  toolUse(name, input) {
    const id = `toolu_codex_${randomUUID2().replace(/-/g, "").slice(0, 20)}`;
    return { id, entry: { ...this.base("assistant"), message: this.message([{ type: "tool_use", id, name, input }], "tool_use") } };
  }
  /** A step's outcome, for one written with toolUse. */
  toolResult(id, result, isError) {
    return { ...this.base("user"), message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: cut(result, 2e4), ...isError ? { is_error: true } : {} }] } };
  }
  message(content, stop) {
    return { model: this.ctx.model, id: `msg_codex_${randomUUID2().replace(/-/g, "")}`, type: "message", role: "assistant", content, stop_reason: stop, stop_sequence: null };
  }
};
function appendEntries(file4, entries) {
  if (!entries.length) return;
  fs15.appendFileSync(file4, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
}
var MAX_KEPT_IMAGE = 400 * 1024;
var MAX_KEPT_PER_CHAT = 20;
var imageShrink = { fn: null };
function keptImageCount(entries) {
  let n = 0;
  for (const e of entries) {
    const c = e.message?.content;
    if (e.type !== "user" || !Array.isArray(c)) continue;
    for (const b of c) if (b?.type === "tool_result" && Array.isArray(b.content)) n += b.content.filter((x) => x?.type === "image").length;
  }
  return n;
}
function base64Type(data) {
  if (data.startsWith("iVBOR")) return "image/png";
  if (data.startsWith("/9j/")) return "image/jpeg";
  if (data.startsWith("R0lGOD")) return "image/gif";
  if (data.startsWith("UklGR")) return "image/webp";
  return null;
}
function keptImage(raw, mediaType) {
  if (typeof raw !== "string" || !raw) return null;
  const m = /^data:(image\/[\w.+-]+);base64,/i.exec(raw);
  const data = m ? raw.slice(m[0].length) : raw;
  const type = (m?.[1] ?? (typeof mediaType === "string" && mediaType.startsWith("image/") ? mediaType : null) ?? base64Type(data))?.toLowerCase();
  if (!type || !["image/png", "image/jpeg", "image/gif", "image/webp"].includes(type)) return null;
  if (data.length <= MAX_KEPT_IMAGE) return { mediaType: type, data };
  if (!imageShrink.fn || data.length > 30 * 1024 * 1024) return null;
  try {
    const small = imageShrink.fn(Buffer.from(data, "base64"), type);
    const out = small?.buf.toString("base64");
    return small && out && out.length <= MAX_KEPT_IMAGE ? { mediaType: small.mediaType, data: out } : null;
  } catch {
    return null;
  }
}
function withinBudget(images, budget) {
  if (!budget) return images;
  const kept = images.slice(0, Math.max(0, budget.left));
  budget.left -= kept.length;
  return kept;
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
function stepsFor(w, item, budget) {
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
      const returned = (Array.isArray(res?.content) ? res.content : []).filter((b) => !!b && typeof b === "object" && b.type === "image");
      const images = err ? [] : withinBudget(returned.map((b) => keptImage(b.data, b.mimeType)).filter((a) => !!a), budget);
      const left = err ? 0 : returned.length - images.length;
      const text = `${err?.message ?? resultText(res?.content) ?? ""}${left ? `
[${left === 1 ? "An image" : `${left} images`} it returned ${left === 1 ? "isn't" : "aren't"} kept in the chat.]` : ""}`;
      return w.step(`mcp__${server}__${tool}`, item.arguments ?? {}, text, !!err, void 0, images);
    }
    case "imageGeneration": {
      const failure = item.failure;
      const failed = !!failure || ["failed", "error"].includes(String(item.status ?? ""));
      const saved = typeof item.savedPath === "string" && item.savedPath ? item.savedPath : null;
      const inline = !failed && !saved ? withinBudget([keptImage(item.result)].filter((a) => !!a), budget)[0] ?? null : null;
      const prompt = typeof item.revisedPrompt === "string" ? item.revisedPrompt : "";
      const result = failed ? failure?.type === "usageLimitExceeded" ? "The image couldn't be made: the image generation limit was reached." : "The image couldn't be made." : saved ? `Saved the image to ${saved}` : inline ? "Made the image." : "Made the image (it wasn't saved on this computer).";
      return w.step(GENERATE_IMAGE, prompt ? { prompt } : {}, result, failed, saved && !failed ? { type: "image", filePath: saved } : void 0, inline ? [inline] : []);
    }
    case "imageView":
      return typeof item.path === "string" && item.path ? w.step("Read", { file_path: item.path }, "Viewed the image.", false) : [];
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

// src/main/resume-folder.ts
import fs16 from "node:fs";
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
    return fs16.statSync(p).isDirectory();
  } catch {
    return false;
  }
};
function recordedCwds(transcript, bytes = 256 * 1024) {
  let text = "";
  try {
    const fd = fs16.openSync(transcript, "r");
    try {
      const size = fs16.fstatSync(fd).size;
      const head = Buffer.alloc(Math.min(bytes, size));
      text = head.toString("utf8", 0, fs16.readSync(fd, head, 0, head.length, 0));
      if (size > bytes) {
        const tail = Buffer.alloc(Math.min(bytes, size - head.length));
        text += "\n" + tail.toString("utf8", 0, fs16.readSync(fd, tail, 0, tail.length, size - tail.length));
      }
    } finally {
      fs16.closeSync(fd);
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
function folderForTranscript(transcript, candidates, exists3 = isDir) {
  const name = path15.basename(path15.dirname(transcript));
  const fits = (c) => !!c && cwdMatchesFolder(c, name) && exists3(c);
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

// src/main/import-chats.ts
async function* headLines(file4, maxBytes = 4 * 1024 * 1024) {
  const stream = fs17.createReadStream(file4, { encoding: "utf8", end: maxBytes - 1 });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of rl) yield line;
  } finally {
    rl.close();
    stream.destroy();
  }
}
var claudeProjects = (claudeDir2 = path16.join(os9.homedir(), ".claude")) => path16.join(claudeDir2, "projects");
async function cwdOf(file4) {
  try {
    for await (const line of headLines(file4, 256 * 1024)) {
      const m = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(line);
      if (m) return JSON.parse(`"${m[1]}"`);
    }
  } catch {
  }
  return null;
}
async function claudeChats(projects) {
  const out = [];
  let dirs = [];
  try {
    dirs = await fsp.readdir(projects, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const dir = path16.join(projects, d.name);
    let folder = null;
    try {
      for (const f of await fsp.readdir(dir, { withFileTypes: true })) {
        if (!f.isFile() || !/^[0-9a-f-]{36}\.jsonl$/i.test(f.name)) continue;
        const file4 = path16.join(dir, f.name);
        const st = await fsp.stat(file4).catch(() => null);
        if (!st || !st.size) continue;
        folder ??= await cwdOf(file4) ?? d.name;
        out.push({ file: file4, project: d.name, folder, at: st.birthtimeMs || st.mtimeMs });
      }
    } catch {
    }
  }
  return out;
}
var codexSessions = (codexHome = path16.join(os9.homedir(), ".codex")) => path16.join(codexHome, "sessions");
function cleanTitle(raw) {
  if (typeof raw !== "string") return "";
  const t = raw.replace(/<\/?[a-z_][a-z0-9_-]*>/gi, " ").replace(/\s+/g, " ").trim();
  if (!t || /^# (Files mentioned by the user|AGENTS\.md)/i.test(t)) return "";
  return t.length > 120 ? `${t.slice(0, 119).trimEnd()}\u2026` : t;
}
function codexThreads(codexHome) {
  const out = /* @__PURE__ */ new Map();
  let names = [];
  try {
    names = fs17.readdirSync(codexHome).filter((n) => /^state_\d+\.sqlite$/.test(n));
  } catch {
    return out;
  }
  const newest = names.sort((a, b) => Number(b.match(/\d+/)[0]) - Number(a.match(/\d+/)[0]))[0];
  if (!newest) return out;
  let db = null;
  try {
    db = new DatabaseSync2(path16.join(codexHome, newest), { readOnly: true, timeout: 2e3 });
    for (const r of db.prepare("SELECT * FROM threads").all()) {
      if (typeof r.id !== "string") continue;
      const source2 = `${r.thread_source ?? ""} ${typeof r.source === "string" ? r.source : ""}`;
      const file4 = typeof r.rollout_path === "string" ? r.rollout_path : "";
      out.set(r.id.toLowerCase(), {
        // Only a Codex session file on this PC (never a network path, never another kind of file).
        file: path16.isAbsolute(file4) && !/^[\\/]{2}/.test(file4) && /^rollout-.*\.jsonl$/.test(path16.basename(file4)) ? file4 : null,
        title: cleanTitle(r.name) || cleanTitle(r.title),
        archived: !!r.archived,
        helper: /subagent|guardian/i.test(source2),
        originator: typeof r.originator === "string" ? r.originator : "",
        typed: !!r.has_user_event
      });
    }
  } catch (e) {
    log("app", `import: Codex's chat list couldn't be read (${e.message}); its session files are used`);
  } finally {
    try {
      db?.close();
    } catch {
    }
  }
  return out;
}
function codexNames(codexHome) {
  const out = /* @__PURE__ */ new Map();
  let text = "";
  try {
    text = fs17.readFileSync(path16.join(codexHome, "session_index.jsonl"), "utf8");
  } catch {
    return out;
  }
  const when = /* @__PURE__ */ new Map();
  for (const l of text.split(/\r?\n/)) {
    try {
      const j = JSON.parse(l);
      const name = cleanTitle(j.thread_name);
      if (typeof j.id !== "string" || !name) continue;
      const id = j.id.toLowerCase();
      const at = typeof j.updated_at === "string" ? j.updated_at : "";
      if (at < (when.get(id) ?? "")) continue;
      when.set(id, at);
      out.set(id, name);
    } catch {
    }
  }
  return out;
}
async function rollouts(root) {
  const out = [];
  const walk = async (d, depth) => {
    if (depth > 4) return;
    let entries = [];
    try {
      entries = await fsp.readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path16.join(d, e.name);
      if (e.isDirectory()) await walk(p, depth + 1);
      else if (e.isFile() && /^rollout-.*\.jsonl$/.test(e.name)) out.push(p);
    }
  };
  await walk(root, 0);
  return out.sort();
}
var INJECTED = /^\s*(<(environment_context|user_instructions|developer_instructions|task-notification|subagent_notification|turn_aborted|permissions[a-z_ ]*|collaboration_mode|user_shell_command)[\s>]|# AGENTS\.md instructions)/i;
function userText(content) {
  if (!Array.isArray(content)) return "";
  const parts = content.filter((c) => c && (c.type === "input_text" || c.type === "text") && typeof c.text === "string" && !/^\s*<\/?image\b/i.test(c.text)).map((c) => c.text);
  const text = parts.join("\n").trim();
  return text && !INJECTED.test(text) ? text : "";
}
var TYPED = /"type"\s*:\s*"input_text"\s*,\s*"text"\s*:\s*"((?:[^"\\]|\\.)*)"|"text"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,\s*"type"\s*:\s*"input_text"/g;
var typedSeen = /* @__PURE__ */ new Map();
async function typedAnywhere(file4, st) {
  const stamp = `${st.size}:${st.mtimeMs}`;
  const known = typedSeen.get(file4);
  if (known?.stamp === stamp) return known.typed;
  const stream = fs17.createReadStream(file4, { encoding: "utf8" });
  const lines = readline.createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (!line.includes('"role":"user"') || !line.includes('"type":"response_item"')) continue;
      for (const m of line.matchAll(TYPED)) {
        let text = "";
        try {
          text = JSON.parse(`"${m[1] ?? m[2]}"`);
        } catch {
          continue;
        }
        if (userText([{ type: "input_text", text }])) {
          typedSeen.set(file4, { stamp, typed: true });
          return true;
        }
      }
    }
    typedSeen.set(file4, { stamp, typed: false });
    return false;
  } finally {
    lines.close();
    stream.destroy();
  }
}
async function codexChats(root) {
  const out = [];
  const home = path16.dirname(root);
  const threads = codexThreads(home);
  const names = codexNames(home);
  const files2 = await rollouts(root);
  const real2 = (f) => {
    try {
      return fs17.realpathSync.native(f).toLowerCase();
    } catch {
      return path16.resolve(f).toLowerCase();
    }
  };
  const seen = new Set(files2.map(real2));
  for (const t of threads.values()) if (t.file && fs17.existsSync(t.file) && !seen.has(real2(t.file))) files2.push(t.file);
  const counted = /* @__PURE__ */ new Set();
  for (const file4 of files2) {
    try {
      const st = await fsp.stat(file4);
      if (!st.size) continue;
      let meta = null;
      let typed = false;
      for await (const line of headLines(file4)) {
        if (!line.trim()) continue;
        let j;
        try {
          j = JSON.parse(line);
        } catch {
          continue;
        }
        if (!meta) {
          if (j.type !== "session_meta") break;
          meta = j.payload ?? {};
          continue;
        }
        if (j.type === "response_item" && j.payload?.type === "message" && j.payload.role === "user" && userText(j.payload.content)) {
          typed = true;
          break;
        }
      }
      if (!meta || typeof meta.id !== "string" || !/^[0-9a-f-]{36}$/i.test(meta.id)) continue;
      if (meta.originator === "conversations") continue;
      if (meta.thread_source === "subagent" || meta.thread_source === "guardian_review") continue;
      const id = meta.id.toLowerCase();
      if (counted.has(id)) continue;
      counted.add(id);
      const listed = threads.get(id);
      if (listed && (listed.archived || listed.helper || listed.originator === "conversations")) continue;
      if (!typed && !listed?.typed && !await typedAnywhere(file4, st)) continue;
      const title = names.get(id) || listed?.title || void 0;
      out.push({ file: file4, id, folder: typeof meta.cwd === "string" ? meta.cwd : os9.homedir(), at: typeof meta.timestamp === "string" ? meta.timestamp : (/* @__PURE__ */ new Date(0)).toISOString(), ...title ? { title } : {} });
    } catch {
    }
  }
  return out;
}
var outputText = (content) => Array.isArray(content) ? content.filter((c) => c && typeof c.text === "string").map((c) => c.text).join("\n").trim() : "";
function parseArgs(raw) {
  if (typeof raw !== "string") return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" ? v : { input: raw };
  } catch {
    return { input: raw };
  }
}
var SHELL_TOOLS = /* @__PURE__ */ new Set(["shell", "exec_command", "shell_command", "local_shell", "container.exec"]);
var commandOf = (input) => Array.isArray(input.command) ? input.command.map(String).join(" ") : String(input.command ?? input.cmd ?? input.input ?? "");
function resultOf(output) {
  const raw = typeof output === "string" ? output : outputText(output);
  try {
    const j = JSON.parse(raw);
    if (j && typeof j === "object" && "output" in j) return { text: String(j.output ?? ""), isError: typeof j.metadata?.exit_code === "number" && j.metadata.exit_code !== 0 };
  } catch {
  }
  const code = /(?:exited with code|^Exit code:)\s*(-?\d+)/im.exec(raw.slice(0, 2e3));
  return { text: raw, isError: !!code && Number(code[1]) !== 0 };
}
async function* codexEntries(file4, sessionId, version) {
  let cwd = os9.homedir();
  let model = "codex";
  let n = 0;
  for await (const line of headLines(file4)) {
    if (++n > 50) break;
    try {
      const j = JSON.parse(line);
      if (j.type === "session_meta" && typeof j.payload?.cwd === "string") cwd = j.payload.cwd;
      if (j.type === "turn_context" && typeof j.payload?.model === "string") {
        model = j.payload.model;
        break;
      }
    } catch {
    }
  }
  const w = new EntryWriter({ sessionId, cwd, threadId: sessionId, model, version }, null);
  const open2 = /* @__PURE__ */ new Map();
  const settle = () => {
    const stopped = [...open2.values()].map((id) => w.toolResult(id, "(no output: the step was stopped)", true));
    open2.clear();
    return stopped;
  };
  const lines = readline.createInterface({ input: fs17.createReadStream(file4, { encoding: "utf8" }), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.trim()) continue;
    let j;
    try {
      j = JSON.parse(line);
    } catch {
      continue;
    }
    const p = j.payload ?? {};
    w.at(typeof j.timestamp === "string" ? j.timestamp : null);
    if (j.type === "turn_context" && typeof p.model === "string" && p.model !== model) {
      model = p.model;
      w.setModel(model);
    }
    if (j.type !== "response_item") continue;
    if (p.type === "message" && p.role === "user") {
      const t = userText(p.content);
      if (t) {
        yield* settle();
        yield w.user(t);
      }
    } else if (p.type === "message" && p.role === "assistant") {
      const t = outputText(p.content);
      if (t) yield w.assistantText(t);
    } else if ((p.type === "function_call" || p.type === "custom_tool_call" || p.type === "local_shell_call") && typeof p.call_id === "string") {
      const name = p.type === "local_shell_call" ? "shell" : typeof p.name === "string" ? p.name : "tool";
      const input = p.type === "function_call" ? parseArgs(p.arguments) : p.type === "local_shell_call" ? p.action ?? {} : { input: String(p.input ?? "") };
      const use = SHELL_TOOLS.has(name) ? w.toolUse("Bash", { command: commandOf(input) }) : w.toolUse(name, input);
      yield use.entry;
      open2.set(p.call_id, use.id);
    } else if ((p.type === "function_call_output" || p.type === "custom_tool_call_output" || p.type === "local_shell_call_output") && typeof p.call_id === "string") {
      const id = open2.get(p.call_id);
      if (!id) continue;
      open2.delete(p.call_id);
      const r = resultOf(p.output);
      yield w.toolResult(id, r.text, r.isError);
    }
  }
  yield* settle();
}
var summary = (items) => {
  if (!items.length) return null;
  const by = /* @__PURE__ */ new Map();
  for (const i of items) by.set(i.folder, (by.get(i.folder) ?? 0) + 1);
  const since = items.map((i) => new Date(i.at).getTime()).filter(Number.isFinite).sort((a, b) => a - b)[0];
  return { chats: items.length, projects: [...by].map(([folder, chats]) => ({ folder, chats })).sort((a, b) => b.chats - a.chats), since: since ? new Date(since).toISOString() : null };
};
async function importPlan(from = {}) {
  const [claude, codex] = await Promise.all([claudeChats(from.claudeProjects ?? claudeProjects()), codexChats(from.codexSessions ?? codexSessions())]);
  return { claude: summary(claude), codex: summary(codex) };
}
var projectDir = (projects, folder) => {
  const enc2 = encodeCwd(folder);
  return path16.join(projects, enc2.length > 200 ? enc2.slice(0, 200) : enc2);
};
var exists = (e) => e.code === "EEXIST";
async function copyFolder(from, to) {
  const entries = await fsp.readdir(from, { withFileTypes: true }).catch(() => []);
  await fsp.mkdir(to, { recursive: true });
  for (const e of entries) {
    const a = path16.join(from, e.name);
    const b = path16.join(to, e.name);
    if (e.isDirectory()) await copyFolder(a, b);
    else if (e.isFile()) await fsp.copyFile(a, b, fs17.constants.COPYFILE_EXCL).catch((err) => {
      if (!exists(err)) log("app", `import left out ${e.name}: ${err.message}`);
    });
  }
}
async function writeCodexChat(c, dest, version) {
  await fsp.mkdir(path16.dirname(dest), { recursive: true });
  const tmp = `${dest}.${randomUUID3()}.tmp`;
  try {
    const fh = await fsp.open(tmp, "wx");
    let typed = false;
    try {
      let batch = c.title ? JSON.stringify(titleEntry(c.id, c.title)) + "\n" : "";
      for await (const e of codexEntries(c.file, c.id, version)) {
        if (e.type === "user") typed = true;
        batch += JSON.stringify(e) + "\n";
        if (batch.length > 1 << 20) {
          await fh.write(batch);
          batch = "";
        }
      }
      if (batch) await fh.write(batch);
    } finally {
      await fh.close();
    }
    if (!typed) return false;
    try {
      await fsp.link(tmp, dest);
    } catch (e) {
      if (exists(e)) throw e;
      try {
        await fsp.copyFile(tmp, dest, fs17.constants.COPYFILE_EXCL);
      } catch (err) {
        if (!exists(err)) await fsp.rm(dest, { force: true }).catch(() => {
        });
        throw err;
      }
    }
    return true;
  } finally {
    await fsp.rm(tmp, { force: true, maxRetries: 3 }).catch((e) => log("app", `import: ${path16.basename(tmp)} left behind: ${e.message}`));
  }
}
var titleEntry = (sessionId, title) => ({ type: "ai-title", aiTitle: title, sessionId });
async function nameIfUnnamed(file4, sessionId, title) {
  const fh = await fsp.open(file4, "r");
  let ends = "";
  let last2 = "\n";
  try {
    const { size } = await fh.stat();
    const take = async (at, n) => {
      const b = Buffer.alloc(Math.max(0, Math.min(n, size - at)));
      await fh.read(b, 0, b.length, at);
      return b.toString("utf8");
    };
    const tail = await take(Math.max(0, size - 256 * 1024), 256 * 1024);
    ends = await take(0, 256 * 1024) + tail;
    last2 = tail.slice(-1);
  } finally {
    await fh.close();
  }
  if (/"type":"(ai-title|custom-title)"/.test(ends)) return;
  await fsp.appendFile(file4, (last2 === "\n" ? "" : "\n") + JSON.stringify(titleEntry(sessionId, title)) + "\n");
}
async function importChats(opts) {
  const target = path16.join(opts.toClaudeDir, "projects");
  const want = (folder) => !opts.folders || opts.folders.some((f) => path16.resolve(f).toLowerCase() === path16.resolve(folder).toLowerCase());
  const done = { claude: 0, codex: 0, skipped: 0 };
  const skip = (file4, e) => {
    done.skipped++;
    log("app", `import left out ${path16.basename(file4)}: ${e.message}`);
  };
  const source2 = opts.from?.claudeProjects ?? claudeProjects();
  if (opts.claude && path16.resolve(source2).toLowerCase() !== path16.resolve(target).toLowerCase()) {
    for (const c of await claudeChats(source2)) {
      if (!want(c.folder)) continue;
      const dest = path16.join(target, c.project, path16.basename(c.file));
      try {
        await fsp.mkdir(path16.dirname(dest), { recursive: true });
        await fsp.copyFile(c.file, dest, fs17.constants.COPYFILE_EXCL);
      } catch (e) {
        if (!exists(e)) skip(c.file, e);
        continue;
      }
      const extra = c.file.replace(/\.jsonl$/, "");
      const st = await fsp.lstat(extra).catch(() => null);
      if (st?.isDirectory()) await copyFolder(extra, dest.replace(/\.jsonl$/, "")).catch((e) => log("app", `import: part of ${path16.basename(extra)} left out: ${e.message}`));
      done.claude++;
    }
  }
  if (opts.codex) {
    for (const c of await codexChats(opts.from?.codexSessions ?? codexSessions())) {
      if (!want(c.folder)) continue;
      const dest = path16.join(projectDir(target, c.folder), `${c.id}.jsonl`);
      if (await fsp.access(dest).then(() => true, () => false)) {
        if (c.title) await nameIfUnnamed(dest, c.id, c.title).catch((e) => log("app", `import: ${path16.basename(dest)} kept its title: ${e.message}`));
        continue;
      }
      try {
        if (!await writeCodexChat(c, dest, opts.version)) continue;
      } catch (e) {
        if (!exists(e)) skip(c.file, e);
        continue;
      }
      done.codex++;
    }
  }
  return done;
}

// src/main/antigravity/locate.ts
import fs18 from "node:fs";
import os10 from "node:os";
import path17 from "node:path";
import { execFile as execFile2 } from "node:child_process";
var isWin = process.platform === "win32";
var exeName = isWin ? "agy.exe" : "agy";
function agyCandidates(env = process.env) {
  const out = [];
  if (isWin) out.push(path17.join(env.LOCALAPPDATA ?? path17.join(os10.homedir(), "AppData", "Local"), "agy", "bin", exeName));
  else out.push(path17.join(os10.homedir(), ".local", "bin", exeName), path17.join(os10.homedir(), ".agy", "bin", exeName), "/usr/local/bin/agy", "/opt/homebrew/bin/agy");
  for (const dir of (env.PATH ?? env.Path ?? "").split(path17.delimiter)) if (dir) out.push(path17.join(dir, exeName));
  return out;
}
var found = null;
function agyInstall(fresh2 = false) {
  if (found?.path && !fresh2) return found;
  const p = agyCandidates().find((c) => {
    try {
      return fs18.statSync(c).isFile();
    } catch {
      return false;
    }
  }) ?? null;
  found = { path: p, version: found?.path === p ? found.version : null };
  if (p && !found.version) void readVersion(p);
  return found;
}
function readVersion(p) {
  return new Promise((done) => {
    execFile2(p, ["--version"], { windowsHide: true, timeout: 15e3 }, (err, out) => {
      if (!err && found?.path === p) found.version = String(out).trim().split(/\s+/).pop() || null;
      done();
    });
  });
}
function runAgy(args, timeoutMs = 3e4) {
  const p = agyInstall().path;
  if (!p) return Promise.resolve({ code: null, out: "", err: "Antigravity isn't installed" });
  return new Promise((resolve) => {
    execFile2(p, args, { windowsHide: true, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, out, stderr) => {
      const code = err && typeof err.code === "number" ? err.code : err ? null : 0;
      resolve({ code, out: String(out), err: String(stderr) });
    });
  });
}
async function agyAccount() {
  const inst = agyInstall();
  if (!inst.path) return { installed: false, version: null, signedIn: false, email: null };
  const r = await runAgy(["login", "--status"], 2e4);
  const text = `${r.out}
${r.err}`;
  const email = /signed in as\s+([^\s()]+@[^\s()]+)/i.exec(text)?.[1] ?? null;
  return { installed: true, version: agyInstall().version, signedIn: r.code === 0, email };
}
function toMeters(json2) {
  const groups = json2?.command?.data?.groups ?? [];
  const out = [];
  groups.forEach((g, gi) => {
    const groupLabel = (g.name ?? "").replace(/\s*Models$/i, "").trim() || "All models";
    for (const b of g.buckets ?? []) {
      if (typeof b.remaining_fraction !== "number") continue;
      const five = /five|5.?h/i.test(`${b.window ?? ""} ${b.id ?? ""} ${b.name ?? ""}`);
      const key = five ? gi ? `session:${groupLabel.toLowerCase()}` : "session" : gi ? `week:${groupLabel.toLowerCase()}` : "week";
      const label = five ? gi ? `5-hour \xB7 ${groupLabel}` : "Current session" : `Weekly \xB7 ${groupLabel}`;
      const resetsAt = b.reset_time && Number.isFinite(Date.parse(b.reset_time)) ? b.reset_time : null;
      out.push({ key, label, percent: Math.max(0, Math.min(100, Math.round((1 - b.remaining_fraction) * 100))), resetsAt });
    }
  });
  return out;
}
var lastUsage = null;
async function agyUsage(fresh2 = false) {
  if (!agyInstall().path) return null;
  if (!fresh2 && lastUsage && Date.now() - lastUsage.at < 5 * 6e4) return lastUsage;
  const r = await runAgy(["usage", "--json"], 3e4);
  if (r.code !== 0) return lastUsage;
  try {
    const meters = toMeters(JSON.parse(r.out));
    lastUsage = meters.length ? { at: Date.now(), plan: null, meters } : lastUsage;
  } catch {
  }
  return lastUsage;
}

// src/main/agents/agy-agent.ts
import path28 from "node:path";

// src/main/antigravity/acp.ts
import { spawn as spawn5 } from "node:child_process";
import { EventEmitter as EventEmitter4 } from "node:events";
import readline2 from "node:readline";
var REQUEST_MS = 12e4;
var AcpError = class extends Error {
  constructor(message, code = null, data = null) {
    super(message);
    this.code = code;
    this.data = data;
  }
  code;
  data;
};
var AcpProcess = class extends EventEmitter4 {
  child;
  nextId = 1;
  waiting = /* @__PURE__ */ new Map();
  ended = false;
  /** The handshake: nothing else is sent before it. */
  ready;
  stderrTail = "";
  constructor(exe, args, cwd, env) {
    super();
    this.child = spawn5(exe, args, { cwd, env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    const rl = readline2.createInterface({ input: this.child.stdout });
    rl.on("line", (line) => this.onLine(line));
    this.child.stderr.on("data", (d) => {
      this.stderrTail = (this.stderrTail + String(d)).slice(-2e3);
    });
    this.child.on("error", (e) => this.end(e.message));
    this.child.stdin.on("error", (e) => this.end(e.message));
    this.child.on("exit", (code) => this.end(`Antigravity ended (code ${code})`));
    this.ready = this.request("initialize", {
      protocolVersion: 1,
      // The agent edits and reads files itself; the app doesn't offer its own file or terminal access.
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: "pigeon", title: "Pigeon", version: "1" }
    });
    this.ready.catch(() => {
    });
  }
  get alive() {
    return !this.ended;
  }
  /** The end of what the process wrote to stderr (for a log line when it stops). */
  get lastError() {
    return this.stderrTail.trim().split("\n").slice(-3).join(" ");
  }
  request(method, params, timeoutMs = REQUEST_MS) {
    if (this.ended) return Promise.reject(new AcpError("Antigravity isn't running"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = timeoutMs ? setTimeout(() => {
        this.waiting.delete(id);
        reject(new AcpError(`Antigravity didn't answer ${method} in time`));
      }, timeoutMs) : null;
      this.waiting.set(id, { resolve, reject, timer });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }
  notify(method, params) {
    if (!this.ended) this.send({ jsonrpc: "2.0", method, params });
  }
  respond(id, result) {
    if (!this.ended) this.send({ jsonrpc: "2.0", id, result });
  }
  respondError(id, message, code = -32601) {
    if (!this.ended) this.send({ jsonrpc: "2.0", id, error: { code, message } });
  }
  send(m) {
    try {
      this.child.stdin.write(`${JSON.stringify(m)}
`);
    } catch (e) {
      this.end(e.message);
    }
  }
  onLine(line) {
    const t = line.trim();
    if (!t) return;
    let m;
    try {
      m = JSON.parse(t);
    } catch {
      return;
    }
    if (m.method && m.id !== void 0 && m.id !== null) {
      this.emit("request", m.id, m.method, m.params ?? {});
      return;
    }
    if (m.method) {
      if (m.method === "session/update") {
        const p = m.params ?? {};
        this.emit("update", String(p.sessionId ?? ""), p.update ?? {});
      } else this.emit("notification", m.method, m.params ?? {});
      return;
    }
    if (typeof m.id === "number" && this.waiting.has(m.id)) {
      const w = this.waiting.get(m.id);
      this.waiting.delete(m.id);
      if (w.timer) clearTimeout(w.timer);
      if (m.error) w.reject(new AcpError(m.error.message ?? "Antigravity refused the request", m.error.code ?? null, m.error.data ?? null));
      else w.resolve(m.result);
    }
  }
  end(reason) {
    if (this.ended) return;
    this.ended = true;
    for (const w of this.waiting.values()) {
      if (w.timer) clearTimeout(w.timer);
      w.reject(new AcpError(reason));
    }
    this.waiting.clear();
    if (this.lastError) log("antigravity", `${reason}: ${this.lastError}`);
    this.emit("exit", reason);
  }
  close() {
    if (this.ended) return;
    try {
      this.child.stdin.end();
    } catch {
    }
    const child = this.child;
    setTimeout(() => {
      try {
        if (child.exitCode !== null || !child.pid) return;
        if (process.platform === "win32") spawn5("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }).on("error", () => child.kill());
        else child.kill();
      } catch {
      }
    }, 2e3);
  }
};

// src/main/browser/owners.ts
import { randomUUID as randomUUID5 } from "node:crypto";

// src/main/browser/preferences.ts
import fs19 from "node:fs";
import path18 from "node:path";
import { randomUUID as randomUUID4 } from "node:crypto";
var DEFAULT_BROWSER_PREFERENCES = {
  enabled: true,
  showForModels: false,
  chromeForClaude: true,
  savePasswords: true,
  signInForModels: true,
  helloFirst: true,
  keysToChats: true,
  helloToCopyKeys: true,
  readAnySite: true,
  actOnAuto: true,
  actOnAnySite: false,
  allowScripts: false,
  noRestrictions: false,
  sites: []
};
var SETTINGS = ["enabled", "showForModels", "chromeForClaude", "savePasswords", "signInForModels", "helloFirst", "keysToChats", "helloToCopyKeys", "readAnySite", "actOnAuto", "actOnAnySite", "allowScripts", "noRestrictions"];
function browserOrigin(input) {
  if (typeof input !== "string" || !input.trim() || input.length > 8e3) return null;
  try {
    const address = new URL(input.trim());
    if (!["https:", "http:"].includes(address.protocol) || address.username || address.password) return null;
    return address.origin;
  } catch {
    return null;
  }
}
var PAYMENT_HOSTS = [
  "paypal.com",
  "checkout.stripe.com",
  "buy.stripe.com",
  "pay.google.com",
  "barclays.co.uk",
  "natwest.com",
  "lloydsbank.com",
  "hsbc.co.uk",
  "monzo.com",
  "starlingbank.com",
  "santander.co.uk",
  "chase.com"
];
function isProtectedBrowserPage(url) {
  if (!browserOrigin(url)) return true;
  const address = new URL(url);
  const hostname = address.hostname.replace(/\.$/, "");
  return PAYMENT_HOSTS.some((host) => hostname === host || hostname.endsWith("." + host));
}
function browserSiteAccess(preferences2, url) {
  if (isProtectedBrowserPage(url)) return "block";
  const origin = browserOrigin(url);
  return preferences2.sites.find((site) => site.origin === origin)?.access ?? "ask";
}
function readBrowserPreferences(dataDir) {
  const preferences2 = { ...DEFAULT_BROWSER_PREFERENCES };
  try {
    const saved = JSON.parse(fs19.readFileSync(path18.join(dataDir, "browser.json"), "utf8"));
    for (const setting of SETTINGS) if (typeof saved[setting] === "boolean") preferences2[setting] = saved[setting];
    const sites = /* @__PURE__ */ new Map();
    if (Array.isArray(saved.sites)) for (const site of saved.sites) {
      const origin = browserOrigin(site?.origin);
      if (origin && (site?.access === "allow" || site?.access === "block")) sites.set(origin, site.access);
    }
    preferences2.sites = [...sites].map(([origin, access]) => ({ origin, access })).sort((a, b) => a.origin.localeCompare(b.origin));
  } catch (error) {
    if (error.code !== "ENOENT") return { ...preferences2, enabled: false };
  }
  return preferences2;
}
function updateBrowserPreferences(dataDir, change) {
  const preferences2 = readBrowserPreferences(dataDir);
  if (!change || typeof change !== "object") throw new Error("Invalid browser preference.");
  const patch = change;
  const setting = SETTINGS.find((key) => key === patch.setting);
  if (setting && typeof patch.value === "boolean") {
    preferences2[setting] = patch.value;
  } else {
    const origin = browserOrigin(patch.site);
    if (!origin || patch.access !== null && patch.access !== "allow" && patch.access !== "block")
      throw new Error("Enter a full HTTP or HTTPS address.");
    if (patch.access === "allow" && isProtectedBrowserPage(origin)) throw new Error("Models cannot use this protected site.");
    preferences2.sites = preferences2.sites.filter((site) => site.origin !== origin);
    if (patch.access) preferences2.sites.push({ origin, access: patch.access });
    preferences2.sites.sort((a, b) => a.origin.localeCompare(b.origin));
  }
  const file4 = path18.join(dataDir, "browser.json"), temporary = file4 + "." + randomUUID4() + ".tmp";
  fs19.mkdirSync(dataDir, { recursive: true });
  fs19.writeFileSync(temporary, JSON.stringify(preferences2, null, 2));
  try {
    fs19.renameSync(temporary, file4);
  } catch (error) {
    fs19.rmSync(temporary, { force: true });
    throw error;
  }
  return preferences2;
}

// src/main/browser/owners.ts
var owners = /* @__PURE__ */ new Map();
var urlFor = null;
var preferences = () => DEFAULT_BROWSER_PREFERENCES;
var browserForModels = () => preferences();
function setBrowserPreferences(read) {
  preferences = read;
}
var BROWSER_SERVER = "conversations_browser";
var browserHooks = { released: (_key) => {
} };
function setToolServer(fn) {
  urlFor = fn;
}
function registerChat(who) {
  const key = randomUUID5();
  const url = preferences().enabled && urlFor ? urlFor(key) : null;
  let turn = new AbortController();
  if (url) owners.set(key, () => {
    const owner = who();
    return owner && { ...owner, signal: turn.signal };
  });
  return {
    key,
    url,
    cancel: () => turn.abort(),
    resume: () => {
      if (turn.signal.aborted) turn = new AbortController();
    },
    release: () => {
      turn.abort();
      if (owners.delete(key)) browserHooks.released(key);
    }
  };
}
function ownerOf(key) {
  return preferences().enabled ? owners.get(key)?.() ?? null : null;
}

// src/main/agents/start.ts
import { randomBytes as randomBytes2 } from "node:crypto";

// src/shared/agent-call.ts
var AGENTS_SERVER = "conversations_agents";
var START_TOOL = "start_agent";
var RESULT_TOOL = "agent_result";
var START_TOOL_NAME = `mcp__${AGENTS_SERVER}__${START_TOOL}`;
var RESULT_TOOL_NAME = `mcp__${AGENTS_SERVER}__${RESULT_TOOL}`;
function took(ms) {
  const s = Math.max(0, Math.round(ms / 1e3));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}
function shortName(label) {
  const m = /^GPT-[\d.]+\s+(\S.*)$/i.exec(label.trim());
  return m ? m[1] : label.trim();
}
var withArticle = (label) => `${/^[aeiou]/i.test(label) ? "an" : "a"} ${label}`;
var FILES = "Files it changed: ";
var ANSWER = "Its answer:";
function formatResult(r) {
  const head = r.outcome === "background" ? `${r.label} is working in the background (agent ${r.id}).` : r.outcome === "finished" ? `${r.label} finished in ${took(r.ms)} (agent ${r.id}).` : r.outcome === "stopped" ? `${r.label} was stopped${r.reason ? "" : " by the user"} after ${took(r.ms)} (agent ${r.id}).` : `${r.label} couldn't finish after ${took(r.ms)} (agent ${r.id}).`;
  const lines = [head];
  if (r.reason) lines.push(r.reason);
  if (r.files.length) lines.push(FILES + r.files.join(", "));
  if (r.outcome === "stopped" && r.files.length) lines.push("Files it already wrote stay as they are.");
  if (r.outcome === "background") lines.push(`It works on its own and the user sees it in the Agents panel. Call ${RESULT_TOOL} with this id for its answer (wait: true waits until it finishes).`);
  if (r.outcome !== "background") lines.push("", ANSWER, r.answer?.trim() || "(It wrote no answer.)");
  return lines.join("\n");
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
  luna: "Fastest",
  // Google's, as Antigravity names them ("Gemini Neon"): ordered like the elements, heaviest strongest.
  argon: "Most capable",
  neon: "Most capable",
  carbon: "Strong",
  helium: "Balanced",
  hydrogen: "Fastest"
};
function companyOfId(model) {
  return /^(gpt-|o\d|codex)/i.test(model) ? "OpenAI" : /^gemini/i.test(model) ? "Google" : "Anthropic";
}
var DEFAULT_MODEL = "default";
function parseModel(m) {
  if (m.value === DEFAULT_MODEL) return null;
  const label = m.label.trim();
  const company = m.company ?? (/^gpt/i.test(m.value) || /^gpt/i.test(label) ? "OpenAI" : /^gemini/i.test(m.value) || /^gemini/i.test(label) ? "Google" : "Anthropic");
  const openai = /^gpt[-\s]?([\d.]+)\s+([a-z]+)(.*)$/i.exec(label);
  if (openai) return finish(m, company, openai[2], openai[1], openai[3]);
  const gemini = /^gemini(?:\s+([\d.]+))?\s+([a-z]+)(.*)$/i.exec(label);
  if (gemini) return finish(m, company, gemini[2], gemini[1] ?? "", gemini[3]);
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
function matchingModel(model, models, skip = []) {
  const all = ranked(models);
  const company = companyOfId(model);
  const fromId = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-|$)/i.exec(model);
  const label = model === DEFAULT_MODEL ? "Opus" : fromId ? `${fromId[1]} ${fromId[2]}${fromId[3] ? `.${fromId[3]}` : ""}` : model;
  const own = all.find((m) => m.value === model) ?? parseModel({ value: model === DEFAULT_MODEL ? "opus" : model, label, hint: "", current: false, company });
  if (!own) return null;
  const other = all.filter((m) => m.company !== own.company && !skip.includes(m.company) && m.tier !== "Other");
  if (!other.length) return null;
  const at = tierIndex(own.tier === "Other" ? "Strong" : own.tier);
  const order = [0, -1, 1, -2, 2, -3, 3].map((d) => at + d).filter((i) => i >= 0 && i < TIERS.length - 1);
  const companyRank = (c) => ["OpenAI", "Anthropic", "Google"].indexOf(c);
  for (const t of order) {
    const inTier = other.filter((m) => tierIndex(m.tier) === t);
    if (inTier.length) return inTier.sort((a, b) => companyRank(a.company) - companyRank(b.company) || compareVersion(a.version, b.version) || a.label.localeCompare(b.label))[0];
  }
  return null;
}

// src/main/agents/start.ts
var AGENT_NOTE = [
  "You are an agent started by another model (the caller) in the Pigeon app, to do one task in this folder.",
  "Only the caller reads what you write: work on your own without asking questions, and end with a short answer for the caller (what you did or found, and the files you changed)."
].join("\n");
var MAX_RUNNING = 4;
var MAX_DEPTH = 2;
var MAX_PROMPT = 1e5;
var MAX_STEPS = 500;
var KEEP_ENDED = 20;
var MODE_NAMES = { plan: "Plan", default: "Ask first", acceptEdits: "Accept edits", auto: "Auto" };
var LOOSENESS = { plan: 0, default: 1, acceptEdits: 2, auto: 3, bypassPermissions: 4 };
function stricter(a, b) {
  return (LOOSENESS[a] ?? 1) <= (LOOSENESS[b] ?? 1) ? a : b;
}
var config = {
  models: async () => [],
  settings: () => ({ enabled: true, claude: true, openai: true, google: true }),
  engines: {},
  ready: async () => null,
  urlFor: null
};
function configureAgents(patch) {
  Object.assign(config, patch);
}
var refuse = (text) => ({ text, isError: true });
var links = /* @__PURE__ */ new Map();
var runsById = /* @__PURE__ */ new Map();
var allowed = /* @__PURE__ */ new Map();
var newKey = () => randomBytes2(16).toString("hex");
var newId = () => `sa-${randomBytes2(6).toString("hex")}`;
function notify(root) {
  for (const l of [...root.listeners]) {
    try {
      l();
    } catch {
    }
  }
}
function makeLink(host, depth, root, run3) {
  const link = { key: newKey(), depth, root, host, run: run3 };
  links.set(link.key, link);
  return link;
}
var hasKey = (key) => links.has(key);
function registerAgentHost(host) {
  const root = { id: newKey(), chats: /* @__PURE__ */ new Set(), runs: /* @__PURE__ */ new Map(), listeners: /* @__PURE__ */ new Set() };
  const link = makeLink(host, 0, root, null);
  return {
    key: link.key,
    get url() {
      return config.urlFor ? config.urlFor(link.key) : null;
    },
    list: () => [...root.runs.values()].map(toAgentRun),
    running: () => [...root.runs.values()].filter((r) => r.status === "running").length,
    onChange: (fn) => {
      root.listeners.add(fn);
      return () => root.listeners.delete(fn);
    },
    stopAll: () => {
      for (const r of root.runs.values()) stopRun(r);
    },
    stop: (id) => {
      const r = root.runs.get(id);
      if (!r || r.status !== "running") return false;
      stopRun(r);
      return true;
    },
    modeChanged: (mode) => {
      for (const r of root.runs.values()) {
        if (r.status !== "running") continue;
        const next = stricter(r.mode, mode);
        if (next === r.mode) continue;
        r.mode = next;
        if (r.engine?.setMode) r.engine.setMode(next);
        else {
          r.stopReason = `Pigeon stopped it because the chat's permission mode became stricter (${MODE_NAMES[next] ?? next}) and ${r.model.company === "OpenAI" ? "Codex" : r.model.company === "Google" ? "Antigravity" : "its engine"} can't change mode mid-task. Start it again if it's still needed; it will work in the new mode.`;
          stopRun(r);
        }
      }
    },
    release: () => {
      for (const r of root.runs.values()) {
        stopRun(r);
        void r.done.then(() => runsById.delete(r.id));
      }
      for (const l of [...links.values()]) if (l.root === root) links.delete(l.key);
      root.listeners.clear();
      for (const k of root.chats) allowed.delete(k);
    }
  };
}
function toAgentRun(r) {
  return { id: r.id, description: r.name, type: "start_agent", status: r.status, line: r.line, steps: r.total, startedAt: r.startedAt, endedAt: r.endedAt, model: r.model.value, modelLabel: r.model.label, company: r.model.company, prompt: r.prompt.slice(0, 4e3), wait: r.wait };
}
function stopRun(r, byUser = true) {
  if (r.status !== "running") return;
  if (byUser) r.stoppedByUser = true;
  r.engine?.stop();
}
function agentDetail(id) {
  const hit = runsById.get(id);
  if (!hit) return null;
  const r = hit.run;
  return { brief: r.prompt, steps: r.steps.map((s) => ({ ...s })), total: r.total, report: r.status === "running" ? null : r.answer ?? (r.failure ? r.failure.message : null) };
}
function stopAgentById(id) {
  const hit = runsById.get(id);
  if (!hit || hit.run.status !== "running") return false;
  stopRun(hit.run);
  return true;
}
var isStartedAgent = (id) => runsById.has(id);
var lastModels = [];
function knownLabel(model) {
  const want = model.toLowerCase();
  const hit = lastModels.find((m) => m.value.toLowerCase() === want) ?? lastModels.find((m) => norm(m.label) === norm(model));
  if (hit) return hit.label;
  const gpt = /^gpt-([\d.]+)-(\w+)$/i.exec(model);
  return gpt ? `GPT-${gpt[1]} ${gpt[2][0].toUpperCase()}${gpt[2].slice(1)}` : model;
}
var norm = (s) => s.toLowerCase().replace(/[\s_-]+/g, "");
async function resolveModel(input) {
  const list = await config.models();
  lastModels = list;
  const want = norm(input);
  const hit = list.find((m) => m.value.toLowerCase() === input.toLowerCase()) ?? list.find((m) => norm(m.label) === want || norm(m.value) === want);
  if (!hit) return null;
  return { value: hit.value, label: hit.label, company: hit.company === "OpenAI" || hit.company === "Google" ? hit.company : "Anthropic" };
}
async function startableModels() {
  const s = config.settings();
  if (!s.enabled) return [];
  const list = await config.models();
  lastModels = list;
  return list.filter((m) => m.current !== false).map((m) => ({ value: m.value, label: m.label, company: m.company === "OpenAI" || m.company === "Google" ? m.company : "Anthropic" })).filter((m) => companyOn(m.company, s));
}
var companyOn = (c, s) => c === "OpenAI" ? s.openai : c === "Google" ? s.google : s.claude;
var plan = (c) => c === "OpenAI" ? "your ChatGPT plan" : c === "Google" ? "your Google plan" : "your Claude plan";
var companyWord = (c) => c === "OpenAI" ? "OpenAI" : c === "Google" ? "Gemini" : "Claude";
function nameFor(given, prompt) {
  if (typeof given === "string" && given.trim()) return given.trim().split("\n")[0].slice(0, 60);
  const first = prompt.trim().split("\n")[0].replace(/\s+/g, " ");
  return first.length > 60 ? `${first.slice(0, 59)}\u2026` : first;
}
async function startAgent(key, args, signal) {
  const link = links.get(key);
  const host = link?.host() ?? null;
  if (!link || !host) return refuse("There is no active chat for this request.");
  const s = config.settings();
  if (!s.enabled) return refuse("Starting agents on other models is turned off in Pigeon (Settings > Chats > Let agents start other models). Tell the user, or do the task yourself.");
  if (typeof args.model !== "string" || !args.model.trim() || args.model.length > 100) return refuse("Give model: the id or name of the model to start (for example one from this tool's description).");
  if (typeof args.prompt !== "string" || !args.prompt.trim()) return refuse("Give prompt: the task, in plain words, as the user would write it.");
  if (args.prompt.length > MAX_PROMPT) return refuse(`The prompt is too long: keep it under ${MAX_PROMPT.toLocaleString("en-GB")} characters.`);
  if (args.wait !== void 0 && typeof args.wait !== "boolean") return refuse("wait must be true (wait for the answer) or false (run in the background).");
  if (args.context !== void 0 && args.context !== "prompt" && args.context !== "chat") return refuse('context must be "prompt" (just the prompt, the default) or "chat" (the whole chat).');
  if (args.name !== void 0 && typeof args.name !== "string") return refuse("name must be a short text.");
  if (link.depth >= MAX_DEPTH) return refuse("An agent started by another agent can't start agents of its own (Pigeon stops nesting at two levels). Do the task yourself.");
  const model = await resolveModel(args.model.trim());
  if (!model) {
    const list = await startableModels();
    return refuse(`There's no model called "${args.model}" here. ${list.length ? `You can start: ${list.map((m) => `${m.label} (${m.value})`).join(", ")}.` : "No model can be started now."}`);
  }
  if (!companyOn(model.company, s)) return refuse(`${companyWord(model.company)} models are turned off for agents in Pigeon (Settings > Chats > Models agents may start). Tell the user, or pick a model from another company.`);
  const full = () => [...link.root.runs.values()].filter((r) => r.status === "running").length >= MAX_RUNNING;
  if (full()) return refuse(`This chat already has ${MAX_RUNNING} agents running, the most it can. Wait for one to finish (${RESULT_TOOL}) or ask the user to stop one.`);
  const notReady = await config.ready(model.company);
  if (notReady) return refuse(`Couldn't start ${model.label}: ${notReady}. Nothing was started. Tell the user, or pick another model.`);
  const wait = args.wait !== false;
  const context = args.context === "chat" ? "chat" : "prompt";
  const prompt = args.prompt;
  const chatKey = host.conversationId ?? `root:${link.root.id}`;
  link.root.chats.add(chatKey);
  const ok = allowedIn(chatKey).has(model.value);
  if (host.mode === "default" && !ok) {
    const who = shortName(model.label);
    const sees = context === "chat" ? `${who} gets this chat and the prompt` : `${who} sees just this prompt, not the chat`;
    const decision = await host.confirm(
      {
        toolName: "StartAgent",
        title: `Allow ${host.callerName} to start ${withArticle(model.label)} agent?`,
        context: [`${model.label} (${model.company})`, `Uses ${plan(model.company)}`, `in ${baseName(host.cwd)}`].join("  \xB7  "),
        body: prompt.length > 4e3 ? `${prompt.slice(0, 3999)}\u2026` : prompt,
        consequence: `${wait ? `${host.callerName} waits for the result.` : "It runs in the background."} ${sees}, and its own commands still ask you first.`,
        destructive: false,
        allowAlways: true,
        mark: model.company
      },
      signal
    ).catch(() => "deny");
    if (decision === "deny" || signal.aborted) return refuse(`The user said no to starting ${model.label}. Don't try again for this task unless they ask; carry on without it.`);
    if (decision === "allow-always") allowedIn(chatKey).add(model.value);
  }
  if (full()) return refuse(`This chat already has ${MAX_RUNNING} agents running, the most it can. Wait for one to finish (${RESULT_TOOL}) or ask the user to stop one.`);
  const engine = config.engines[model.company];
  if (!engine) return refuse(`Couldn't start ${model.label}: ${model.company === "OpenAI" ? "Codex" : model.company === "Google" ? "Antigravity" : "Claude Code"} isn't available in Pigeon on this ${PC}.`);
  const run3 = launch(link, host, engine, model, prompt, nameFor(args.name, prompt), wait, context);
  if (!wait) return { text: formatResult({ label: model.label, outcome: "background", ms: 0, id: run3.id, files: [], answer: null }), isError: false };
  const onAbort = () => stopRun(run3);
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    await run3.done;
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
  return answerFor(run3);
}
async function agentResult(key, args, signal) {
  const link = links.get(key);
  if (!link || !link.host()) return refuse("There is no active chat for this request.");
  if (typeof args.id !== "string") return refuse("Give id: the agent id start_agent returned.");
  const run3 = link.root.runs.get(args.id);
  if (!run3) return refuse(`There's no agent ${args.id} in this chat (it may have been from an earlier session of the chat).`);
  if (run3.status === "running" && args.wait === true) {
    await Promise.race([run3.done, new Promise((r) => signal.addEventListener("abort", () => r(), { once: true }))]);
  }
  if (run3.status === "running") return { text: `${run3.model.label} is still working (agent ${run3.id}, ${took(Date.now() - run3.startedAt)} so far${run3.line ? `; now: ${run3.line}` : ""}).`, isError: false };
  return answerFor(run3);
}
function answerFor(run3) {
  const ms = (run3.endedAt ?? Date.now()) - run3.startedAt;
  const outcome = run3.status === "finished" ? "finished" : run3.status === "stopped" ? "stopped" : "failed";
  const reason = outcome === "failed" ? failureWords(run3) : outcome === "stopped" ? run3.stopReason : null;
  return { text: formatResult({ label: run3.model.label, outcome, ms, id: run3.id, files: run3.files, answer: run3.answer, reason }), isError: outcome !== "finished" };
}
function failureWords(run3) {
  const f = run3.failure;
  if (!f) return "It stopped without saying why.";
  if (f.kind === "limit") return `${shortName(run3.model.label)}'s usage limit is reached (${plan(run3.model.company)}): ${f.message} Tell the user; you may suggest the matching model from another company, but don't switch on your own.`;
  if (f.kind === "missing") return `Couldn't start ${run3.model.label}: ${f.message}. Tell the user, or pick another model.`;
  return f.message;
}
function allowedIn(chat2) {
  let s = allowed.get(chat2);
  if (!s) allowed.set(chat2, s = /* @__PURE__ */ new Set());
  return s;
}
var baseName = (p) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p;
function relative(file4, cwd) {
  const f = file4.replace(/\\/g, "/");
  const c = cwd.replace(/\\/g, "/").replace(/\/+$/, "");
  return f.toLowerCase().startsWith(`${c.toLowerCase()}/`) ? f.slice(c.length + 1) : f;
}
function launch(link, host, engine, model, prompt, name, wait, context) {
  const root = link.root;
  let finish2;
  const run3 = {
    id: newId(),
    model,
    prompt,
    name,
    wait,
    depth: link.depth + 1,
    status: "running",
    line: null,
    startedAt: Date.now(),
    endedAt: null,
    steps: [],
    total: 0,
    files: [],
    answer: null,
    failure: null,
    stoppedByUser: false,
    stopReason: null,
    mode: host.mode,
    engine: null,
    done: new Promise((r) => finish2 = r),
    child: null
  };
  if (link.run) parents.set(run3, link.run);
  root.runs.set(run3.id, run3);
  runsById.set(run3.id, { run: run3, root });
  const ended = [...root.runs.values()].filter((r) => r.status !== "running");
  for (const r of ended.slice(0, Math.max(0, ended.length - KEEP_ENDED))) {
    root.runs.delete(r.id);
    runsById.delete(r.id);
  }
  const mode = run3.mode;
  const chatHost = link.host;
  const confirm = (request, signal) => {
    const h = chatHost();
    return h ? h.confirm(request, signal) : Promise.resolve("deny");
  };
  if (run3.depth < MAX_DEPTH) {
    run3.child = makeLink(
      () => {
        const h = chatHost();
        return h && run3.status === "running" ? { ...h, callerName: shortName(model.label), mode: stricter(run3.mode, h.mode) } : null;
      },
      run3.depth,
      root,
      run3
    );
  }
  let changed = false;
  let timer = null;
  const touch = () => {
    changed = true;
    timer ??= setTimeout(() => {
      timer = null;
      if (changed) notify(root);
      changed = false;
    }, 100);
  };
  const open2 = /* @__PURE__ */ new Map();
  const events = {
    step: (s) => {
      if (run3.status !== "running") return;
      run3.steps.push({ ...s, what: s.what.slice(0, 240) });
      run3.total++;
      open2.set(s.id, Date.now());
      if (run3.steps.length > MAX_STEPS) run3.steps.shift();
      run3.line = `${s.verbNow}${s.what ? ` ${s.what}` : ""}`.slice(0, 200);
      touch();
    },
    stepDone: (id, error) => {
      const s = run3.steps.find((x) => x.id === id);
      if (!s) return;
      s.pending = false;
      s.error = error;
      const at = open2.get(id);
      if (at) s.seconds = Math.round((Date.now() - at) / 1e3);
      open2.delete(id);
      touch();
    },
    line: (text) => {
      run3.line = text.slice(0, 200);
      touch();
    },
    file: (f) => {
      const rel = relative(f, host.cwd);
      if (!run3.files.includes(rel)) run3.files.push(rel);
    }
  };
  notify(root);
  try {
    run3.engine = engine({ model, prompt, cwd: host.cwd, machine: host.machine, mode, context, conversationId: host.conversationId, transcript: context === "chat" ? host.transcript() : null, agentsUrl: run3.child && config.urlFor ? config.urlFor(run3.child.key) : null, confirm, events });
  } catch (e) {
    run3.engine = { done: Promise.resolve({ status: "failed", answer: null, error: { kind: "missing", message: e.message } }), stop: () => {
    } };
  }
  void run3.engine.done.catch((e) => ({ status: "failed", answer: null, error: { kind: "other", message: e.message } })).then((o) => {
    run3.status = run3.stoppedByUser ? "stopped" : o.status;
    run3.answer = o.answer?.trim() || null;
    run3.failure = o.status === "failed" ? o.error ?? null : null;
    run3.endedAt = Date.now();
    run3.line = run3.status === "failed" ? o.error?.message.split("\n")[0].slice(0, 200) ?? null : null;
    for (const s of run3.steps) s.pending = false;
    if (run3.child) {
      for (const r of root.runs.values()) if (r !== run3 && r.status === "running" && isUnder(r, run3)) stopRun(r);
      links.delete(run3.child.key);
    }
    if (timer) clearTimeout(timer);
    timer = null;
    notify(root);
    finish2();
  });
  return run3;
}
var parents = /* @__PURE__ */ new WeakMap();
function isUnder(r, parent) {
  return parents.get(r) === parent;
}
function modelName(model) {
  const known = knownLabel(model);
  if (known !== model) return known;
  model = model.replace(/\[[^\]]*\]$/, "");
  const c = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-|$)/i.exec(model);
  if (c) return `${c[1][0].toUpperCase()}${c[1].slice(1)} ${c[2]}${c[3] ? `.${c[3]}` : ""}`;
  const g = /^gpt-([\d.]+)-([a-z]+)$/i.exec(model);
  if (g) return `GPT-${g[1]} ${g[2][0].toUpperCase()}${g[2].slice(1)}`;
  const m = /^gemini-(?:[\d.]+-)?([a-z]+)(?:-(?:low|medium|high|xhigh|max))?$/i.exec(model);
  if (m) return `Gemini ${m[1][0].toUpperCase()}${m[1].slice(1)}`;
  return model;
}
var HANDOFF_PROMPT = [
  "The user is switching this chat to another AI model. Write a handoff brief for that model: it will start from your brief alone, without reading this chat.",
  "Write it as plain text, at most about 600 words, with these parts: the user's goal; what has been done (with the files changed); what is next, in order; decisions made and why; open questions or anything you were waiting on; the user's preferences worth keeping.",
  "Don't run tools or change anything: write the brief from the chat itself. Reply with the brief only."
].join("\n");
async function writeHandoff(args) {
  const company = companyOfId(args.model);
  const model = await resolveModel(args.model) ?? { value: args.model, label: modelName(args.model), company };
  const engine = config.engines[model.company];
  if (!engine) return { brief: null, err: `${model.label} isn't available here`, label: model.label };
  const run3 = engine({
    model,
    prompt: HANDOFF_PROMPT,
    cwd: args.cwd,
    machine: args.machine,
    mode: "plan",
    context: "chat",
    conversationId: args.conversationId,
    transcript: args.transcript,
    agentsUrl: null,
    confirm: async () => "deny",
    events: { step: () => {
    }, stepDone: () => {
    }, line: () => {
    }, file: () => {
    } }
  });
  const onAbort = () => run3.stop();
  args.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const o = await run3.done;
    const brief = o.answer?.trim() || null;
    if (o.status === "finished" && brief) return { brief, label: model.label };
    return { brief: null, err: o.error?.message ?? (o.status === "stopped" ? "Stopped" : "It wrote nothing"), label: model.label };
  } finally {
    args.signal?.removeEventListener("abort", onAbort);
  }
}

// src/main/antigravity/session.ts
import fs26 from "node:fs";
import path27 from "node:path";
import { EventEmitter as EventEmitter9 } from "node:events";
import { randomUUID as randomUUID8 } from "node:crypto";

// src/main/chat/destructive.ts
import path19 from "node:path";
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
var commandName = (w) => path19.win32.basename(w).toLowerCase().replace(/\.(exe|cmd|bat|com|ps1)$/, "");
var PREFIXES = /* @__PURE__ */ new Set(["sudo", "time", "nohup", "exec", "command", "call", "start", "xargs", "env", "npx", "bunx", "pnpx", "!"]);
var KEYWORDS = /* @__PURE__ */ new Set(["if", "then", "else", "elif", "do", "while", "until", "for", "foreach", "where-object", "foreach-object", "%", "?"]);
var KNOWN = /* @__PURE__ */ new Set(["rm", "unlink", "shred", "rimraf", "del", "erase", "rd", "rmdir", "remove-item", "ri", "clear-content", "clc", "set-content", "out-file", "git", "find", "format", "format-volume", "dd", "robocopy", "reg", "powershell", "pwsh", "cmd", "bash", "sh", "zsh", "wsl", "iex", "invoke-expression"]);
var SQL_CLIENTS = /* @__PURE__ */ new Set(["psql", "pgcli", "sqlite3", "sqlite", "litecli", "sqlite-utils", "mysql", "mariadb", "mycli", "sqlcmd", "osql", "invoke-sqlcmd", "duckdb", "clickhouse", "clickhouse-client", "cockroach", "usql", "bq", "snowsql", "turso", "prisma", "wrangler"]);
var CLOUD_CLIS = { az: "Azure", aws: "AWS", gcloud: "Google Cloud", gsutil: "Google Cloud", vercel: "Vercel", netlify: "Netlify", fly: "Fly.io", flyctl: "Fly.io", heroku: "Heroku", firebase: "Firebase", doctl: "DigitalOcean", railway: "Railway", wrangler: "Cloudflare" };
var CLOUD_VERB = /^(delete|destroy|remove|rm|rb|purge|uninstall|wipe|drop|truncate)$|^(delete|remove|destroy)-|:(destroy|reset|delete|remove)$/;
function shortTarget(t, cwd) {
  const clean = t.replace(/^["']|["']$/g, "").replace(/[\\/]+$/, "");
  if (["", ".", "*", "./*", ".\\*", "*.*"].includes(clean)) return `everything in ${path19.win32.basename(cwd) || cwd}`;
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
    return ctx2.exists(absolute ? t : (posix ? path19.posix : path19.win32).resolve(ctx2.cwd, t));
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
  const ctx2 = { cwd, folder: path19.win32.basename(cwd) || cwd, movesAround: commands.some((c) => MOVES.has(commandName(c[0] ?? ""))), exists: opts.exists };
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

// src/main/agents/codex-agent.ts
import os14 from "node:os";
import path24 from "node:path";

// src/main/codex/server.ts
import fs21 from "node:fs";
import os12 from "node:os";
import path21 from "node:path";
import { EventEmitter as EventEmitter6 } from "node:events";

// src/main/codex/rpc.ts
import { spawn as spawn6 } from "node:child_process";
import { EventEmitter as EventEmitter5 } from "node:events";
import readline3 from "node:readline";
var REQUEST_MS2 = 6e4;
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
    this.child = spawn6(exe, args, { env, cwd, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    const rl = readline3.createInterface({ input: this.child.stdout });
    rl.on("line", (line) => this.onLine(line));
    this.child.stderr.on("data", (d) => {
      const s = String(d).replace(/\x1b\[[0-9;]*m/g, "").trim();
      if (s) log("codex", s.slice(0, 400));
    });
    this.child.on("error", (e) => this.end(e.message));
    this.child.stdin.on("error", (e) => this.end(e.message));
    this.child.on("exit", (code) => this.end(`Codex ended (code ${code})`));
    this.ready = this.request("initialize", { clientInfo: { name: "conversations", title: "Pigeon", version: "1" }, capabilities: null }).then((r) => {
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
  request(method, params, timeoutMs = REQUEST_MS2) {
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
import fs20 from "node:fs";
import os11 from "node:os";
import path20 from "node:path";
import { execFileSync as execFileSync2 } from "node:child_process";
var isWin2 = process.platform === "win32";
var exeName2 = isWin2 ? "codex.exe" : "codex";
function vendorDirs() {
  const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
  const pkg = process.platform === "win32" ? `codex-win32-${process.arch}` : process.platform === "darwin" ? `codex-darwin-${process.arch}` : `codex-linux-${process.arch}`;
  const triple = process.platform === "win32" ? `${arch}-pc-windows-msvc` : process.platform === "darwin" ? `${arch}-apple-darwin` : `${arch}-unknown-linux-musl`;
  return [pkg, triple].length ? [path20.join("node_modules", "@openai", pkg, "vendor", triple, "bin", exeName2), path20.join("vendor", triple, "bin", exeName2)] : [];
}
function packageFolders(env = process.env) {
  const out = [];
  const home = env.USERPROFILE ?? env.HOME ?? os11.homedir();
  if (isWin2) {
    const appData = env.APPDATA ?? path20.join(home, "AppData", "Roaming");
    const local2 = env.LOCALAPPDATA ?? path20.join(home, "AppData", "Local");
    out.push(path20.join(appData, "npm", "node_modules", "@openai", "codex"));
    out.push(path20.join(local2, "Volta", "tools", "image", "packages", "@openai", "codex", "node_modules", "@openai", "codex"));
  } else {
    for (const prefix of ["/usr/local", "/opt/homebrew", path20.join(home, ".npm-global"), path20.join(home, ".volta", "tools", "image", "packages", "@openai", "codex")]) {
      out.push(path20.join(prefix, "lib", "node_modules", "@openai", "codex"));
    }
  }
  return out;
}
function programIn(folder) {
  for (const rel of vendorDirs()) {
    const p = path20.join(folder, rel);
    if (fs20.existsSync(p)) return p;
  }
  return null;
}
function onPath2(env) {
  for (const dir of (env.PATH ?? env.Path ?? "").split(path20.delimiter)) {
    if (!dir) continue;
    const p = path20.join(dir, exeName2);
    if (fs20.existsSync(p)) return p;
  }
  return null;
}
var cached2 = null;
function codexInstall(fresh2 = false, env = process.env) {
  if (!fresh2 && cached2 && Date.now() - cached2.at < 6e4) return cached2.install;
  let found2 = env.CONVERSATIONS_CODEX && fs20.existsSync(env.CONVERSATIONS_CODEX) ? env.CONVERSATIONS_CODEX : null;
  for (const f of found2 ? [] : packageFolders(env)) {
    found2 = programIn(f);
    if (found2) break;
  }
  found2 ??= onPath2(env);
  let version = null;
  if (found2) {
    try {
      const out = execFileSync2(found2, ["--version"], { encoding: "utf8", timeout: 1e4, windowsHide: true });
      version = /(\d+\.\d+\.\d+)/.exec(out)?.[1] ?? null;
    } catch {
    }
  }
  const install = { path: found2, version };
  cached2 = { at: Date.now(), install };
  return install;
}
function codexHomeFor(w) {
  return w.id === "main" ? null : path20.join(w.dataDir, "codex");
}

// src/main/chat-keys.ts
var source = () => ({});
function setChatKeys(fn) {
  source = fn;
}
var RESERVED = new RegExp(
  "^(" + [
    "PATH",
    "PATHEXT",
    "HOME",
    "HOMEDRIVE",
    "HOMEPATH",
    "USERPROFILE",
    "USERNAME",
    "USERDOMAIN",
    "APPDATA",
    "LOCALAPPDATA",
    "TEMP",
    "TMP",
    "TMPDIR",
    "SYSTEMROOT",
    "SYSTEMDRIVE",
    "WINDIR",
    "COMSPEC",
    "PROGRAMFILES.*",
    "PROGRAMW6432",
    "PROGRAMDATA",
    "COMMONPROGRAMFILES.*",
    "PSMODULEPATH",
    "SHELL",
    "BASH_ENV",
    "ENV",
    "ZDOTDIR",
    "PROMPT_COMMAND",
    "IFS",
    "DYLD_.*",
    "LD_.*",
    ".*_PROXY",
    "SSL_.*",
    "REQUESTS_CA_BUNDLE",
    "CURL_CA_BUNDLE",
    "GIT_.*",
    "SSH_.*",
    "GNUPGHOME",
    "NODE_.*",
    "NPM_CONFIG_.*",
    "YARN_.*",
    "PNPM_.*",
    "PYTHON.*",
    "PIP_.*",
    "PERL5.*",
    "RUBY.*",
    "JAVA_TOOL_OPTIONS",
    "_JAVA_OPTIONS",
    "BUN_.*",
    "DENO_.*",
    "CARGO_.*",
    "RUSTUP_.*",
    "GO.*",
    "ELECTRON_.*",
    "CLAUDE_.*",
    "CODEX_.*",
    "CONVERSATIONS_.*",
    "ANTHROPIC_.*",
    "MCP_.*",
    "MAX_MCP_.*",
    "MAX_THINKING_TOKENS",
    "DISABLE_.*",
    "BASH_.*",
    "OPENAI_BASE_URL",
    "OPENAI_API_BASE",
    "OPENAI_ORG.*",
    "OPENAI_PROJECT.*",
    "DEBUG"
  ].join("|") + ")$",
  "i"
);
var keyNameAllowed = (name) => !RESERVED.test(name) && !Object.keys(process.env).some((k) => k.toLowerCase() === name.toLowerCase());
var codexServerKey = (name) => !/^OPENAI_/i.test(name);
function chatKeys() {
  try {
    const out = {};
    for (const [k, v] of Object.entries(source())) if (keyNameAllowed(k)) out[k] = v;
    return out;
  } catch {
    return {};
  }
}
function parseEnvFile(text) {
  const out = /* @__PURE__ */ new Map();
  for (const raw of text.replace(/^﻿/, "").split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]{0,127})\s*=\s*(.*)$/.exec(raw);
    if (!m) continue;
    let v = m[2].trim();
    const q = v[0];
    if ((q === '"' || q === "'") && v.lastIndexOf(q) > 0) {
      v = v.slice(1, v.lastIndexOf(q));
      if (q === '"') v = v.replace(/\\n/g, "\n").replace(/\\"/g, '"');
    } else if (q === '"' || q === "'") continue;
    else v = v.replace(/\s+#.*$/, "").trim();
    if (v && !v.includes("\0")) out.set(m[1], v);
  }
  return [...out];
}

// src/main/codex/server.ts
var linksFile = () => path21.join(appDataDir(), "codex-threads.json");
function readLinks() {
  try {
    const v = JSON.parse(fs21.readFileSync(linksFile(), "utf8"));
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
    fs21.mkdirSync(path21.dirname(linksFile()), { recursive: true });
    fs21.writeFileSync(linksFile(), JSON.stringify(all));
  } catch (e) {
    log("codex", `couldn't save the thread links: ${e.message}`);
  }
}
var CodexHub = class extends EventEmitter6 {
  server = null;
  starting = null;
  threads = /* @__PURE__ */ new Map();
  /** Sub-agents' threads (Codex's own multi-agent work), by the chat thread that started them. */
  children = /* @__PURE__ */ new Map();
  /** The environment Codex runs with (its folder for this workspace). Set when the app starts. */
  env = process.env;
  /** Tests run a scripted stand-in instead of Codex. */
  command = null;
  /** While Codex is being installed nothing may start it (Windows would lock its program). */
  installing = false;
  /** The chat keys the running server started with: a change restarts it once no chat is working. */
  keysAt = "";
  keysStale = false;
  /** When a chat last got the server: one may still be starting its thread (not attached yet). */
  handedAt = 0;
  /** When Codex's MCP settings (config.toml) last changed, as the running server has them. */
  configSeen = null;
  /** The running server, started when needed. Rejects when Codex isn't installed or won't start. */
  get() {
    if (this.installing) return Promise.reject(new Error("Codex is being installed"));
    if (this.server?.alive && this.threads.size === 0 && Date.now() - this.handedAt > 6e4 && JSON.stringify(chatKeys()) !== this.keysAt) this.stop();
    this.handedAt = Date.now();
    if (this.server?.alive) return Promise.resolve(this.server);
    if (this.starting) return this.starting;
    const exe = this.command?.exe ?? codexInstall().path;
    if (!exe) return Promise.reject(new Error("Codex isn't installed on this PC"));
    const keys = chatKeys();
    const env = { ...this.env, ...Object.fromEntries(Object.entries(keys).filter(([k]) => codexServerKey(k))) };
    this.keysAt = JSON.stringify(keys);
    this.configSeen = configChanged(this.env);
    delete env.ELECTRON_RUN_AS_NODE;
    const s = new AppServer(exe, env, os12.homedir(), this.command?.args);
    s.on("notification", (method, params) => this.onNote(method, params ?? {}));
    s.on("request", (id, method, params) => {
      const t = typeof params?.threadId === "string" ? this.handlersFor(params.threadId) : void 0;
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
    if (!id) return;
    const parent = method === "thread/started" ? params.thread : void 0;
    const parentId = parent ? typeof parent.parentThreadId === "string" ? parent.parentThreadId : parent.source?.subAgent?.thread_spawn?.parent_thread_id : void 0;
    if (typeof parentId === "string" && !this.threads.has(id) && this.handlersFor(parentId)) this.adopt(id, parentId);
    this.handlersFor(id)?.onNote(method, params);
  }
  /** The handlers for a thread: its chat's, or (a sub-agent's thread) the chat that started it. */
  handlersFor(id) {
    const own = this.threads.get(id);
    if (own) return own;
    const parent = this.children.get(id);
    return parent ? this.handlersFor(parent) : void 0;
  }
  /** A sub-agent's thread: what it says goes to the chat that started it. */
  adopt(child, parent) {
    if (child !== parent && !this.threads.has(child)) this.children.set(child, parent);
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
    const gone = /* @__PURE__ */ new Set([threadId]);
    this.children.delete(threadId);
    for (let more = true; more; ) {
      more = false;
      for (const [child, parent] of [...this.children])
        if (gone.has(parent)) {
          gone.add(child);
          this.children.delete(child);
          more = true;
        }
    }
    if (this.keysStale && this.threads.size === 0) {
      this.keysStale = false;
      this.stop();
    }
  }
  /** The keys changed: the server starts again with them before the next chat, never under a working one. */
  keysChanged() {
    if (this.threads.size === 0) this.stop();
    else this.keysStale = true;
  }
  /**
   * Codex's MCP settings changed since the server read them (a server added with `codex mcp add`):
   * its servers are loaded again, once, before a turn. Not while another chat is working (it'd
   * lose its servers mid-turn): then a later turn does it.
   */
  async reloadServersIfChanged(s, ownThread) {
    if (this.reloading) return this.reloading;
    const changed = configChanged(this.env);
    if (s !== this.server || changed === null || changed === this.configSeen) return;
    if ([...this.threads].some(([t, h]) => t !== ownThread && h.busy?.())) return;
    this.configSeen = changed;
    this.reloading = s.request("config/mcpServer/reload", {}, 3e4).then(
      () => {
      },
      (e) => log("codex", `MCP servers weren't loaded again: ${e.message}`)
    ).finally(() => {
      this.reloading = null;
    });
    return this.reloading;
  }
  reloading = null;
  /** Ends the server (the app is quitting, or the workspace changed). */
  stop() {
    this.server?.close();
    this.server = null;
  }
};
var codexHub = new CodexHub();
function configChanged(env) {
  try {
    return fs21.statSync(path21.join(env.CODEX_HOME ?? path21.join(os12.homedir(), ".codex"), "config.toml")).mtimeMs;
  } catch {
    return null;
  }
}

// src/main/codex/steps.ts
function filesIn(item) {
  const out = [];
  for (const c of Array.isArray(item.changes) ? item.changes : []) {
    if (typeof c.path === "string") out.push(c.path);
    if (typeof c.kind?.move_path === "string") out.push(c.kind.move_path);
  }
  return out;
}
function stepOf(item, cwd) {
  const id = String(item.id ?? "");
  const rel = (f) => {
    const a = f.replace(/\\/g, "/");
    const c = cwd.replace(/\\/g, "/").replace(/\/+$/, "");
    return a.toLowerCase().startsWith(`${c.toLowerCase()}/`) ? a.slice(c.length + 1) : a;
  };
  switch (item.type) {
    case "commandExecution":
      return { id, kind: "command", verb: "Ran", verbNow: "Running", what: unwrapShell(String(item.command ?? "")).split("\n")[0], pending: true, error: false, seconds: null };
    case "fileChange":
      return { id, kind: "edit", verb: "Edit", verbNow: "Editing", what: filesIn(item).map(rel).join(", "), pending: true, error: false, seconds: null };
    case "mcpToolCall":
      return { id, kind: "mcp", verb: String(item.server ?? "Tool"), verbNow: String(item.server ?? "Tool"), what: String(item.tool ?? "").replace(/_/g, " "), pending: true, error: false, seconds: null };
    case "webSearch":
      return { id, kind: "web", verb: "Search", verbNow: "Searching", what: String(item.query ?? ""), pending: true, error: false, seconds: null };
    case "imageGeneration":
      return { id, kind: "other", verb: "Made", verbNow: "Making", what: "an image", pending: true, error: false, seconds: null };
    default:
      return null;
  }
}
var itemFailed = (item) => ["declined", "failed", "error"].includes(String(item.status ?? "")) || !!item.error;

// src/main/codex/mcp.ts
import fs22 from "node:fs";
import os13 from "node:os";
import path22 from "node:path";
var strings2 = (v) => Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
var stringMap = (v) => v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter((e) => typeof e[1] === "string")) : {};
function claudeConfigFile(env = process.env) {
  return env.CLAUDE_CONFIG_DIR ? path22.join(env.CLAUDE_CONFIG_DIR, ".claude.json") : path22.join(os13.homedir(), ".claude.json");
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
function windowsCommand(command, args, env = process.env, platform = process.platform, exists3 = fs22.existsSync) {
  if (platform !== "win32") return { command, args };
  if (/\.(exe|com)$/i.test(command)) return { command, args };
  if (path22.isAbsolute(command) && !/\.(cmd|bat)$/i.test(command)) return { command, args };
  const dirs = (env.PATH ?? env.Path ?? "").split(";").filter(Boolean);
  if (!/\.(cmd|bat)$/i.test(command) && dirs.some((d) => exists3(path22.join(d, `${command}.exe`)))) return { command, args };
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
  let dir = path22.resolve(cwd);
  for (let i = 0; i < 40; i++) {
    const dotgit = path22.join(dir, ".git");
    try {
      if (fs22.statSync(dotgit).isFile()) {
        const m = fs22.readFileSync(dotgit, "utf8").match(/^gitdir:\s*(.+?)\s*$/m);
        if (m) {
          const gitdir = path22.resolve(dir, m[1]);
          const commondir = path22.join(gitdir, "commondir");
          if (!fs22.existsSync(commondir)) return dir;
          return path22.dirname(path22.resolve(gitdir, fs22.readFileSync(commondir, "utf8").trim()));
        }
      }
      return dir;
    } catch {
    }
    const up = path22.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return path22.resolve(cwd);
}
var sameFolder = (a, b) => {
  const n = (p) => path22.resolve(p).replace(/\\/g, "/").replace(/\/+$/, "");
  return process.platform === "win32" ? n(a).toLowerCase() === n(b).toLowerCase() : n(a) === n(b);
};
function pluginServers(claudeDir2, cwd) {
  const readJson3 = (file4) => {
    try {
      return JSON.parse(fs22.readFileSync(file4, "utf8"));
    } catch {
      return null;
    }
  };
  const root = cwd ? projectRoot(cwd) : null;
  const layers = [path22.join(claudeDir2, "settings.json"), ...root ? [path22.join(root, ".claude", "settings.json"), path22.join(root, ".claude", "settings.local.json")] : []];
  const enabled = {};
  for (const f of layers) Object.assign(enabled, readJson3(f)?.enabledPlugins ?? {});
  const installed = readJson3(path22.join(claudeDir2, "plugins", "installed_plugins.json"))?.plugins ?? {};
  const listIn = (x) => {
    if (!x || typeof x !== "object" || Array.isArray(x)) return {};
    const inner = x.mcpServers;
    return inner && typeof inner === "object" && !Array.isArray(inner) ? inner : x;
  };
  const out = {};
  for (const [id, entries] of Object.entries(installed)) {
    if (enabled[id] !== true || !Array.isArray(entries)) continue;
    const mine = entries.filter((e) => e && typeof e.installPath === "string" && (e.scope === "project" || e.scope === "local" ? !!root && typeof e.projectPath === "string" && sameFolder(e.projectPath, root) : true));
    const at = mine.map((e) => e.installPath).at(-1);
    if (!at || !path22.isAbsolute(at)) continue;
    const manifest = readJson3(path22.join(at, ".claude-plugin", "plugin.json"));
    const listFile = typeof manifest?.mcpServers === "string" ? path22.resolve(at, manifest.mcpServers) : null;
    const inside = !!listFile && !path22.relative(at, listFile).startsWith("..") && !path22.isAbsolute(path22.relative(at, listFile));
    const fromManifest = listFile ? inside ? listIn(readJson3(listFile)) : {} : listIn(manifest?.mcpServers);
    const list = { ...fromManifest, ...listIn(readJson3(path22.join(at, ".mcp.json"))) };
    const folder = JSON.stringify(at).slice(1, -1);
    for (const [name, raw] of Object.entries(list)) {
      if (!raw || typeof raw !== "object" || out[name]) continue;
      try {
        out[name] = JSON.parse(JSON.stringify(raw).split("${CLAUDE_PLUGIN_ROOT}").join(folder));
      } catch {
      }
    }
  }
  return out;
}
function sharedServers(cwd, configFile = claudeConfigFile(), env = process.env, { plugins = false } = {}) {
  let cfg = {};
  try {
    cfg = JSON.parse(fs22.readFileSync(configFile, "utf8"));
  } catch {
  }
  const root = projectRoot(cwd);
  const entries = Object.entries(cfg.projects ?? {});
  const project = (entries.find(([k]) => sameFolder(k, cwd)) ?? entries.find(([k]) => sameFolder(k, root)))?.[1];
  const readJson3 = (file4) => {
    try {
      return JSON.parse(fs22.readFileSync(file4, "utf8"));
    } catch {
      return null;
    }
  };
  const projectFile = readJson3(path22.join(cwd, ".mcp.json"))?.mcpServers ?? readJson3(path22.join(root, ".mcp.json"))?.mcpServers ?? {};
  const settings2 = [path22.join(root, ".claude", "settings.json"), path22.join(root, ".claude", "settings.local.json")].map(readJson3).filter(Boolean);
  const all3 = [project ?? {}, ...settings2];
  const allowAll = all3.some((a) => a.enableAllProjectMcpServers === true);
  const enabled = new Set(all3.flatMap((a) => a.enabledMcpjsonServers ?? []));
  const disabled = new Set(all3.flatMap((a) => a.disabledMcpjsonServers ?? []));
  const approved = Object.fromEntries(Object.entries(projectFile).filter(([n]) => !disabled.has(n) && (allowAll || enabled.has(n))));
  const claudeDir2 = env.CLAUDE_CONFIG_DIR ?? path22.join(path22.dirname(configFile), ".claude");
  const all = { ...plugins ? pluginServers(claudeDir2, cwd) : {}, ...cfg.mcpServers ?? {}, ...approved, ...project?.mcpServers ?? {} };
  const off = new Set(project?.disabledMcpServers ?? []);
  const out = { servers: {}, claudeOnly: [] };
  for (const [name, c] of Object.entries(all)) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(name) || off.has(name)) continue;
    if (c && (c.headersHelper !== void 0 || c.oauth !== void 0)) (out.hubSkip ??= []).push(name);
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
    const toml = fs22.readFileSync(path22.join(codexHome, "config.toml"), "utf8");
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

// src/main/mcp-hub/hub.ts
import fs23 from "node:fs";
import http from "node:http";
import https2 from "node:https";
import path23 from "node:path";
import { createHash as createHash2, randomBytes as randomBytes4, randomUUID as randomUUID6 } from "node:crypto";
import { EventEmitter as EventEmitter7 } from "node:events";

// src/main/mcp-hub/oauth.ts
import { createHash, randomBytes as randomBytes3 } from "node:crypto";
var TIMEOUT = 15e3;
var NoRegistration = class extends Error {
};
var local = (u) => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname);
var https = (u, allowLocal = false) => {
  if (typeof u !== "string") return false;
  try {
    const p = new URL(u);
    return p.protocol === "https:" ? !local(p) || allowLocal : allowLocal && p.protocol === "http:" && local(p);
  } catch {
    return false;
  }
};
var json = async (url, init, allowLocal) => {
  if (!https(url, allowLocal)) throw new Error(`${String(url).slice(0, 80)} isn't a secure address.`);
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT), redirect: "error" });
  if (!res.ok) throw Object.assign(new Error(`${new URL(url).host} answered ${res.status}`), { status: res.status });
  return await res.json();
};
function resourceMetadataUrl(header, allowLocal = false) {
  const m = header && /resource_metadata="([^"]+)"/i.exec(header);
  return m && https(m[1], allowLocal) ? m[1] : null;
}
async function discover(serverUrl) {
  const url = new URL(serverUrl);
  const allowLocal = local(url);
  let prm = null;
  try {
    const probe = await fetch(serverUrl, { redirect: "error", method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "Conversations", version: "1" } } }), signal: AbortSignal.timeout(TIMEOUT) });
    const named = resourceMetadataUrl(probe.headers.get("www-authenticate"), allowLocal);
    await probe.body?.cancel().catch(() => {
    });
    if (named) prm = await json(named, void 0, allowLocal).catch(() => null);
  } catch {
  }
  for (const candidate of [`${url.origin}/.well-known/oauth-protected-resource${url.pathname === "/" ? "" : url.pathname}`, `${url.origin}/.well-known/oauth-protected-resource`]) {
    if (prm) break;
    prm = await json(candidate, void 0, allowLocal).catch(() => null);
  }
  const issuer = Array.isArray(prm?.authorization_servers) && https(prm.authorization_servers[0], allowLocal) ? prm.authorization_servers[0] : url.origin;
  const is = new URL(issuer);
  const path55 = is.pathname === "/" ? "" : is.pathname.replace(/\/$/, "");
  let meta = null;
  for (const candidate of [`${is.origin}/.well-known/oauth-authorization-server${path55}`, `${is.origin}/.well-known/openid-configuration${path55}`, `${issuer.replace(/\/$/, "")}/.well-known/openid-configuration`]) {
    meta = await json(candidate, void 0, allowLocal).catch(() => null);
    if (meta) break;
  }
  if (!meta || !https(meta.authorization_endpoint, allowLocal) || !https(meta.token_endpoint, allowLocal)) throw new Error(`${url.host} doesn't say where to sign in, so it can't be signed in to from here.`);
  if (typeof meta.issuer === "string" && meta.issuer.replace(/\/$/, "") !== issuer.replace(/\/$/, "")) throw new Error(`${url.host}'s sign-in server doesn't match what it says it is, so it isn't used.`);
  const scopes = Array.isArray(prm?.scopes_supported) ? prm.scopes_supported.filter((s) => typeof s === "string") : void 0;
  return {
    server: {
      issuer: typeof meta.issuer === "string" ? meta.issuer : issuer,
      authorization_endpoint: meta.authorization_endpoint,
      token_endpoint: meta.token_endpoint,
      registration_endpoint: https(meta.registration_endpoint, allowLocal) ? meta.registration_endpoint : void 0,
      local: allowLocal,
      scopes_supported: Array.isArray(meta.scopes_supported) ? meta.scopes_supported.filter((s) => typeof s === "string") : void 0
    },
    scopes
  };
}
async function register(server, redirectUri) {
  if (!server.registration_endpoint) throw new NoRegistration("This server needs an app to be set up with it by hand.");
  let r;
  try {
    r = await json(server.registration_endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ client_name: "Pigeon", redirect_uris: [redirectUri], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" })
    }, !!server.local);
  } catch (e) {
    const status = e.status;
    if (status === 401 || status === 403) throw new NoRegistration(`The server refused to register the app (${status}).`);
    throw e;
  }
  if (typeof r.client_id !== "string") throw new NoRegistration("The server didn't register the app.");
  return { client_id: r.client_id, client_secret: typeof r.client_secret === "string" ? r.client_secret : void 0, redirect_uri: redirectUri };
}
function authorizeUrl(server, client, resource, scopes) {
  const verifier = randomBytes3(32).toString("base64url");
  const state = randomBytes3(16).toString("base64url");
  const u = new URL(server.authorization_endpoint);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("client_id", client.client_id);
  u.searchParams.set("redirect_uri", client.redirect_uri);
  u.searchParams.set("code_challenge", createHash("sha256").update(verifier).digest("base64url"));
  u.searchParams.set("code_challenge_method", "S256");
  u.searchParams.set("state", state);
  u.searchParams.set("resource", resource);
  const scope = scopes ?? server.scopes_supported;
  if (scope?.length) u.searchParams.set("scope", scope.join(" "));
  return { verifier, state, url: u.toString() };
}
async function token(server, client, params) {
  const body = new URLSearchParams({ ...params, client_id: client.client_id, ...client.client_secret ? { client_secret: client.client_secret } : {} });
  const r = await json(server.token_endpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body }, !!server.local);
  if (typeof r.access_token !== "string") throw new Error("The server didn't give a token.");
  return {
    access_token: r.access_token,
    refresh_token: typeof r.refresh_token === "string" ? r.refresh_token : void 0,
    expires_at: typeof r.expires_in === "number" && r.expires_in > 0 ? Date.now() + r.expires_in * 1e3 : void 0,
    token_type: typeof r.token_type === "string" ? r.token_type : void 0,
    scope: typeof r.scope === "string" ? r.scope : void 0
  };
}
var exchange = (server, client, code, verifier, resource) => token(server, client, { grant_type: "authorization_code", code, redirect_uri: client.redirect_uri, code_verifier: verifier, resource });
async function refresh(server, client, tokens, resource) {
  if (!tokens.refresh_token) throw new Error("The sign-in ran out: sign in again.");
  const next = await token(server, client, { grant_type: "refresh_token", refresh_token: tokens.refresh_token, resource });
  return { ...next, refresh_token: next.refresh_token ?? tokens.refresh_token };
}

// src/main/mcp-hub/hub.ts
var FILE = "mcp-hub.json";
var MAX_BODY = 10 * 1024 * 1024;
var SIGN_IN_MS = 10 * 6e4;
var PASS_REQUEST = ["content-type", "accept", "mcp-session-id", "mcp-protocol-version", "last-event-id"];
var PASS_RESPONSE = ["content-type", "mcp-session-id", "cache-control", "location", "retry-after"];
var serverId = (name, url) => createHash2("sha256").update(`${name}\0${url}`).digest("hex").slice(0, 20);
var McpHub = class extends EventEmitter7 {
  constructor(dataDir, protector2) {
    super();
    this.dataDir = dataDir;
    this.protector = protector2;
  }
  dataDir;
  protector;
  server = null;
  port = 0;
  secret = randomBytes4(24).toString("base64url");
  servers = /* @__PURE__ */ new Map();
  /** Sign-ins started, by their state value: finished by the server's redirect back here. */
  pending = /* @__PURE__ */ new Map();
  /** What each server address last said about signing in. */
  states = /* @__PURE__ */ new Map();
  /** One renewal at a time per server: a second would spend the same refresh token (and some servers then end the sign-in). */
  renewing = /* @__PURE__ */ new Map();
  async start() {
    if (this.server) return;
    const server = http.createServer(
      (req, res) => void this.handle(req, res).catch(() => {
        if (!res.headersSent) res.writeHead(502, { "content-type": "application/json" });
        res.end();
      })
    );
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    this.port = server.address().port;
    this.server = server;
  }
  stop() {
    this.server?.close();
    this.server = null;
  }
  /** Web servers shared between Claude and Codex (from Claude's settings), added as chats need them; not those that sign in their own way. */
  add(list) {
    const direct = new Set(this.stored().direct ?? []);
    for (const s of list) if (!direct.has(s.url)) this.servers.set(serverId(s.name, s.url), s);
  }
  isDirect(url) {
    return (this.stored().direct ?? []).includes(url);
  }
  get(id) {
    const s = this.servers.get(id);
    return s ? { ...s, id } : null;
  }
  /** The hub's address for a server, as Claude and Codex are given it. */
  urlFor(id) {
    return this.server && this.servers.has(id) ? `http://127.0.0.1:${this.port}/hub/${this.secret}/${id}` : null;
  }
  /** The server a hub address is for (the panel tells them apart by the address a chat was given). */
  idOf(hubUrl) {
    const m = /\/hub\/[\w-]+\/([a-f0-9]{20})$/.exec(hubUrl);
    return m && this.servers.has(m[1]) ? m[1] : null;
  }
  state(id) {
    const s = this.servers.get(id);
    if (!s) return "open";
    const st = this.states.get(s.url);
    if (this.load()[s.url]?.tokens) return st === "needs-sign-in" ? "needs-sign-in" : "signed-in";
    return st ?? "open";
  }
  setState(url, state) {
    if (this.states.get(url) === state) return;
    this.states.set(url, state);
    for (const s of this.servers.values()) if (s.url === url) this.emit("changed", s.name);
  }
  // ------------------------------------------------------------ sign-ins, sealed on this PC
  file() {
    return path23.join(this.dataDir(), FILE);
  }
  stored() {
    try {
      const raw = JSON.parse(fs23.readFileSync(this.file(), "utf8"));
      return raw && typeof raw === "object" && raw.servers ? raw : { v: 1, servers: {} };
    } catch {
      return { v: 1, servers: {} };
    }
  }
  load() {
    if (!this.protector.available()) return {};
    const out = {};
    for (const [url, sealed] of Object.entries(this.stored().servers)) {
      try {
        out[url] = JSON.parse(this.protector.decrypt(Buffer.from(sealed, "base64")));
      } catch {
      }
    }
    return out;
  }
  write(change) {
    const raw = this.stored();
    change(raw);
    fs23.mkdirSync(this.dataDir(), { recursive: true });
    const tmp = `${this.file()}.${randomUUID6()}.tmp`;
    fs23.writeFileSync(tmp, JSON.stringify(raw), { mode: 384 });
    fs23.renameSync(tmp, this.file());
  }
  save(url, saved) {
    if (saved && !this.protector.available()) throw new Error("This PC can't keep sign-ins encrypted right now.");
    this.write((raw) => {
      if (saved) raw.servers[url] = this.protector.encrypt(JSON.stringify(saved)).toString("base64");
      else delete raw.servers[url];
    });
  }
  /** Starts a sign-in: the address of the server's own sign-in page (open it in the browser). */
  async signIn(id) {
    const s = this.servers.get(id);
    if (!s || !this.server) throw new Error("That server isn't shared through the app.");
    const redirect = `http://127.0.0.1:${this.port}/hub/callback`;
    const known = this.load()[s.url];
    const found2 = await discover(s.url);
    let client;
    try {
      client = known && known.client.redirect_uri === redirect && known.server.issuer === found2.server.issuer ? known.client : await register(found2.server, redirect);
    } catch (e) {
      if (!(e instanceof NoRegistration)) throw e;
      this.write((raw) => raw.direct = [.../* @__PURE__ */ new Set([...raw.direct ?? [], s.url])]);
      for (const [k, v] of this.servers) if (v.url === s.url) this.servers.delete(k);
      throw new Error(`${s.name} only lets apps it knows sign in, so Claude and Codex each sign in to it themselves. Start the chat again, then use Sign in.`);
    }
    const saved = { server: found2.server, client, tokens: known?.tokens, scopes: found2.scopes };
    const p = authorizeUrl(found2.server, client, s.url, found2.scopes);
    for (const [state, old] of this.pending) if (old.url === s.url) clearTimeout(old.timer), this.pending.delete(state);
    this.pending.set(p.state, { url: s.url, verifier: p.verifier, saved, timer: setTimeout(() => this.pending.delete(p.state), SIGN_IN_MS) });
    return { url: p.url, callbackExpected: true };
  }
  signOut(id) {
    const s = this.servers.get(id);
    if (!s) return;
    const had = !!this.load()[s.url]?.tokens;
    this.save(s.url, null);
    this.renewing.delete(s.url);
    if (had) this.setState(s.url, "needs-sign-in");
  }
  async callback(url, res) {
    const state = url.searchParams.get("state") ?? "";
    const job = this.pending.get(state);
    const page = (title, text, status = 200) => {
      res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      res.end(`<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:15px system-ui;margin:15vh auto;max-width:420px;text-align:center"><h1 style="font-size:20px">${title}</h1><p>${text}</p></body>`);
    };
    if (!job) return page("This sign-in has expired", "Start it again from the MCP servers panel in Pigeon.", 400);
    this.pending.delete(state);
    clearTimeout(job.timer);
    const names = [...this.servers.values()].filter((s) => s.url === job.url).map((s) => s.name.replace(/[<>&"']/g, ""));
    if (url.searchParams.get("error") || !names.length) return page("Not signed in", "The server didn't sign you in. Try again from the MCP servers panel in Pigeon.", 400);
    try {
      const tokens = await exchange(job.saved.server, job.saved.client, url.searchParams.get("code") ?? "", job.verifier, job.url);
      this.save(job.url, { ...job.saved, tokens });
      this.renewing.delete(job.url);
      this.states.delete(job.url);
      this.setState(job.url, "signed-in");
      page(`Signed in to ${names.join(", ")}`, "Claude and Codex both use it now. You can close this tab.");
    } catch (e) {
      log("mcp", `sign-in to ${new URL(job.url).host} didn't finish: ${e.message}`);
      page("Not signed in", "The server didn't finish the sign-in. Try again from the MCP servers panel in Pigeon.", 400);
    }
  }
  // ------------------------------------------------------------ passing requests on
  /** The access token to send: renewed first when it's about to run out (or `force`: it just stopped working). One renewal at a time. */
  token(url, force = false) {
    const saved = this.load()[url];
    if (!saved?.tokens) return Promise.resolve(null);
    const soon = saved.tokens.expires_at !== void 0 && saved.tokens.expires_at < Date.now() + 6e4;
    if (!force && !soon) return Promise.resolve(saved.tokens.access_token);
    const running = this.renewing.get(url);
    if (running) return running;
    const used = saved.tokens.refresh_token;
    const job = (async () => {
      try {
        const tokens = await refresh(saved.server, saved.client, saved.tokens, url);
        const now = this.load()[url];
        if (!now?.tokens || now.tokens.refresh_token !== used) return now?.tokens?.access_token ?? null;
        this.save(url, { ...now, tokens });
        return tokens.access_token;
      } catch {
        return force ? null : saved.tokens.access_token;
      } finally {
        this.renewing.delete(url);
      }
    })();
    this.renewing.set(url, job);
    return job;
  }
  /** One request to the server itself, streamed; aborted when `signal` fires. */
  upstream(s, req, body, token2, signal) {
    const target = new URL(s.url);
    const incoming = new URL(req.url ?? "/", "http://127.0.0.1");
    for (const [k, v] of incoming.searchParams) target.searchParams.set(k, v);
    const headers = {};
    for (const [k, v] of Object.entries(s.headers ?? {})) headers[k.toLowerCase()] = v;
    for (const h of PASS_REQUEST) {
      const v = req.headers[h];
      if (typeof v === "string") headers[h] = v;
    }
    if (token2) headers.authorization = `Bearer ${token2}`;
    if (body) headers["content-length"] = String(body.length);
    const client = target.protocol === "https:" ? https2 : http;
    return new Promise((resolve, reject) => {
      const r = client.request(target, { method: req.method, headers, signal }, resolve);
      r.on("error", reject);
      r.end(body);
    });
  }
  async handle(req, res) {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.headers.host !== `127.0.0.1:${this.port}`) return void res.writeHead(404).end();
    if (url.pathname === "/hub/callback" && req.method === "GET") return this.callback(url, res);
    const m = /^\/hub\/([\w-]+)\/([a-f0-9]{20})$/.exec(url.pathname);
    if (req.headers.origin || !m || m[1] !== this.secret) return void res.writeHead(404).end();
    const s = this.servers.get(m[2]);
    if (!s) return void res.writeHead(404).end();
    const gone = new AbortController();
    res.on("close", () => gone.abort());
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > MAX_BODY) return void res.writeHead(413).end();
      chunks.push(c);
    }
    const body = chunks.length && req.method !== "GET" && req.method !== "HEAD" ? Buffer.concat(chunks) : void 0;
    let up = await this.upstream(s, req, body, await this.token(s.url), gone.signal);
    if (up.statusCode === 401) {
      up.resume();
      const again = await this.token(s.url, true);
      if (again) up = await this.upstream(s, req, body, again, gone.signal);
      if (!again || up.statusCode === 401) {
        up.resume();
        if (req.method === "POST") this.setState(s.url, "needs-sign-in");
        res.writeHead(401, { "content-type": "application/json" });
        return void res.end(JSON.stringify({ error: "needs_sign_in", error_description: `Sign in to ${s.name} in Pigeon's MCP servers panel.` }));
      }
    }
    if (req.method === "POST" && (up.statusCode ?? 500) < 300 && this.states.get(s.url) === "needs-sign-in") this.setState(s.url, "signed-in");
    const out = {};
    for (const h of PASS_RESPONSE) {
      const v = up.headers[h];
      if (typeof v === "string") out[h] = v;
    }
    res.writeHead(up.statusCode ?? 502, out);
    up.pipe(res);
    up.on("error", () => res.destroy());
  }
};

// src/main/mcp-hub/index.ts
var hub = null;
function setHub(h) {
  hub = h;
}
function currentHub() {
  return hub;
}
function hubbedFor(cwd, plugins = false) {
  if (!hub) return {};
  const found2 = [];
  try {
    const shared = sharedServers(cwd, void 0, void 0, { plugins });
    const skip = new Set(shared.hubSkip ?? []);
    for (const [name, s] of Object.entries(shared.servers)) {
      const c = s;
      if (skip.has(name) || typeof c.url !== "string" || !/^https:\/\//i.test(c.url) || c.url.includes("?") || hub.isDirect(c.url)) continue;
      if (Object.keys(c.http_headers ?? {}).some((h) => /^(authorization|x-api-key|api-key|cookie)$/i.test(h))) continue;
      found2.push({ name, url: c.url, headers: c.http_headers });
    }
  } catch {
    return {};
  }
  hub.add(found2);
  const out = {};
  for (const f of found2) {
    const id = serverId(f.name, f.url);
    const url = hub.urlFor(id);
    if (url) out[f.name] = { id, url };
  }
  return out;
}
function hubServers(cwd, plugins = false) {
  return Object.fromEntries(Object.entries(hubbedFor(cwd, plugins)).map(([name, h]) => [name, h.url]));
}
function throughHub(servers, cwd) {
  const out = { ...servers };
  for (const [name, url] of Object.entries(hubServers(cwd, true))) if (out[name]) out[name] = { url };
  return out;
}

// src/main/agents/codex-agent.ts
var AGENT_TOOL_TIMEOUT_SEC = 4 * 60 * 60;
function codexEngine() {
  return (a) => {
    let stopped = false;
    let threadId = null;
    let turnId = null;
    let server = null;
    let settle = null;
    let answer = null;
    const who = shortName(a.model.label);
    const folder = path24.basename(a.cwd);
    const asks = /* @__PURE__ */ new Set();
    const changes = /* @__PURE__ */ new Map();
    const seen = /* @__PURE__ */ new Set();
    const end = (o) => {
      const s = settle;
      settle = null;
      s?.(o);
    };
    const onNote = (method, params) => {
      const thread = params.thread;
      const from = typeof params.threadId === "string" ? params.threadId : typeof thread?.id === "string" ? thread.id : null;
      if (threadId && from && from !== threadId) return;
      const item = params.item ?? null;
      if (method === "turn/started") {
        const t = params.turn;
        if (t?.id && !turnId) turnId = t.id;
        if (stopped && turnId) void interrupt();
      } else if (method === "item/started" && item) {
        if (item.type === "fileChange") changes.set(String(item.id ?? ""), filesOf(item));
        const s = stepOf(item, a.cwd);
        if (s && !seen.has(s.id)) {
          seen.add(s.id);
          a.events.step(s);
        }
        if (item.type === "reasoning") a.events.line("Thinking");
      } else if (method === "item/completed" && item) {
        if (item.type === "agentMessage") {
          const text = String(item.text ?? "").trim();
          if (text) answer = text;
          return;
        }
        const s = stepOf(item, a.cwd);
        if (!s) return;
        if (!seen.has(s.id)) {
          seen.add(s.id);
          a.events.step(s);
        }
        const failed = itemFailed(item);
        a.events.stepDone(s.id, failed);
        if (item.type === "fileChange" && !failed) for (const f of filesOf(item)) a.events.file(f);
        if (item.type === "imageGeneration" && !failed && typeof item.savedPath === "string" && item.savedPath) a.events.file(item.savedPath);
        changes.delete(String(item.id ?? ""));
      } else if (method === "turn/completed") {
        const turn = params.turn ?? {};
        if (stopped || turn.status === "interrupted") return end({ status: "stopped", answer });
        if (turn.status === "failed") {
          const msg = turn.error?.message ?? "Codex couldn't finish";
          return end({ status: "failed", answer, error: limitError(msg) ? { kind: "limit", message: msg } : { kind: "other", message: msg } });
        }
        end({ status: "finished", answer });
      } else if (method === "app/exited") {
        end(stopped ? { status: "stopped", answer } : { status: "failed", answer, error: { kind: "other", message: "Codex stopped" } });
      }
    };
    const ask = async (rpcId, method, params) => {
      const s = server;
      if (!s) return;
      const answerWith = (d) => s.alive && s.respond(rpcId, decisionFor(method, d, params));
      const ctl = new AbortController();
      asks.add(ctl);
      try {
        const base = { context: [`${a.model.label} agent`, `in ${folder}`, a.machine].join("  \xB7  "), mark: "OpenAI" };
        if (method === "item/commandExecution/requestApproval") {
          const raw = Array.isArray(params.command) ? params.command.map(String).join(" ") : String(params.command ?? "");
          const command = unwrapShell(raw);
          const v = classifyCommand(command, a.cwd);
          answerWith(await a.confirm({ ...base, toolName: "Bash", title: v.destructive ? `Allow ${who}'s agent to run a command that can't be undone?` : `Allow ${who}'s agent to run this command?`, body: command || null, consequence: v.consequence ?? (typeof params.reason === "string" ? params.reason : null), destructive: v.destructive, allowAlways: !v.destructive }, ctl.signal));
        } else if (method === "item/fileChange/requestApproval") {
          const root = typeof params.grantRoot === "string" ? params.grantRoot : null;
          const files2 = changes.get(String(params.itemId ?? "")) ?? [];
          if (codexPolicy(a.mode).autoAcceptEdits && !root && files2.length && files2.every((f) => insideFolder(f, a.cwd))) return answerWith("allow");
          answerWith(await a.confirm({ ...base, toolName: "Edit", title: root ? `Let ${who}'s agent change files outside this project?` : `Allow ${who}'s agent to change files?`, body: root ?? (files2.length ? files2.join("\n") : null), consequence: typeof params.reason === "string" ? params.reason : null, destructive: false, allowAlways: !root }, ctl.signal));
        } else if (method === "item/permissions/requestApproval") {
          answerWith(await a.confirm({ ...base, toolName: "Sandbox", title: `Let ${who}'s agent work outside its sandbox?`, body: typeof params.reason === "string" ? params.reason : null, consequence: "Codex works in a sandbox that blocks the internet and files outside the project unless you allow it.", destructive: false, allowAlways: false }, ctl.signal));
        } else if (s.alive) s.respond(rpcId, denyFor(method));
      } finally {
        asks.delete(ctl);
      }
    };
    const interrupt = async () => {
      if (!server?.alive || !threadId || !turnId) return;
      try {
        await server.request("turn/interrupt", { threadId, turnId });
      } catch (e) {
        log("agent", `couldn't interrupt a Codex agent: ${e.message}`);
        end({ status: "stopped", answer });
      }
    };
    const done = new Promise((resolve) => settle = resolve);
    void (async () => {
      try {
        if (!codexHub.command && !codexInstall().path) return end({ status: "failed", answer: null, error: { kind: "missing", message: "Codex isn't installed on this PC" } });
        const s = await codexHub.get();
        server = s;
        if (stopped) return end({ status: "stopped", answer: null });
        const acct = await s.request("account/read", {}, 15e3).catch(() => ({ account: void 0 }));
        if (acct.account === null) return end({ status: "failed", answer: null, error: { kind: "missing", message: "ChatGPT isn't signed in on this PC" } });
        const p = codexPolicy(a.mode);
        const servers = {
          ...codexSharing.tools ? throughHub(withoutOwn(sharedServers(a.cwd, void 0, void 0, { plugins: true }).servers, codexOwnServers(codexHub.env.CODEX_HOME ?? path24.join(os14.homedir(), ".codex"))), a.cwd) : {},
          ...a.agentsUrl ? { [AGENTS_SERVER]: { url: a.agentsUrl, tool_timeout_sec: AGENT_TOOL_TIMEOUT_SEC } } : {}
        };
        const r = await s.request("thread/start", {
          model: a.model.value,
          cwd: a.cwd,
          approvalPolicy: p.approvalPolicy,
          approvalsReviewer: p.approvalsReviewer,
          sandbox: p.sandbox,
          ephemeral: true,
          developerInstructions: [AGENT_NOTE, codexSharing.instructions ? sharedInstructions(a.cwd) : ""].filter(Boolean).join("\n\n"),
          config: threadConfig(null, servers)
        });
        if (!r.thread?.id) throw new Error("Codex didn't start a thread");
        threadId = r.thread.id;
        codexHub.attach(threadId, { onNote, onRequest: (id, m, prm) => void ask(id, m, prm), busy: () => !!settle });
        if (stopped) return end({ status: "stopped", answer: null });
        if (a.context === "chat" && a.transcript) {
          const history = historyFor(readEntries(a.transcript), null, threadId);
          if (history.length) await s.request("thread/inject_items", { threadId, items: history }, 12e4);
        }
        const t = await s.request("turn/start", { threadId, input: [{ type: "text", text: a.prompt, text_elements: [] }], model: a.model.value, ...turnPolicy(a.mode) });
        turnId ??= t.turn?.id ?? null;
        a.events.line("Thinking");
        if (stopped) void interrupt();
      } catch (e) {
        const msg = e.message;
        end({ status: stopped ? "stopped" : "failed", answer, error: limitError(msg) ? { kind: "limit", message: msg } : /isn't installed|ENOENT/.test(msg) ? { kind: "missing", message: "Codex isn't installed on this PC" } : { kind: "other", message: msg } });
      }
    })();
    void done.then(() => {
      for (const c of asks) c.abort();
      if (threadId) {
        codexHub.detach(threadId);
        if (server?.alive) void server.request("thread/unsubscribe", { threadId }).catch(() => {
        });
      }
    });
    return {
      done,
      stop: () => {
        if (stopped) return;
        stopped = true;
        for (const c of asks) c.abort();
        if (turnId) void interrupt();
        setTimeout(() => end({ status: "stopped", answer }), 1e4).unref?.();
      }
    };
  };
}

// src/main/codex/models.ts
var MAX_AGE_MS = 6 * 60 * 60 * 1e3;
var cache = null;
var asking = null;
var EFFORTS = ["low", "medium", "high", "xhigh", "max"];
function modelLabel(displayName, id) {
  const m = /^gpt-([\d.]+)[-\s](\w+)$/i.exec(displayName.trim()) ?? /^gpt-([\d.]+)-(\w+)$/i.exec(id);
  return m ? `GPT-${m[1]} ${m[2][0].toUpperCase()}${m[2].slice(1).toLowerCase()}` : displayName || id;
}
function toChoices(list) {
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
  if (codexInstall().path && (!cache || Date.now() - cache.at > MAX_AGE_MS)) void codexModels();
  return cache?.models ?? [];
}
function codexModels() {
  if (cache && Date.now() - cache.at < MAX_AGE_MS) return Promise.resolve(cache.models);
  asking ??= (async () => {
    try {
      const s = await codexHub.get();
      const r = await s.request("model/list", {});
      const models = toChoices(r.data ?? []);
      if (models.length) cache = { at: Date.now(), models };
      return models;
    } catch (e) {
      log("codex", `model list: ${e.message}`);
      return cache?.models ?? [];
    } finally {
      asking = null;
    }
  })();
  return asking;
}
function forgetCodexModels() {
  cache = null;
}
var isCodexModel = (model, known = cache?.models ?? []) => !!model && (OPENAI_MODEL.test(model) || known.some((m) => m.value === model));
var OPENAI_MODEL = /^(gpt-|o\d|codex)/i;

// src/main/codex/subagents.ts
var labelFor = (model) => modelLabel("", model);
var KEEP_ENDED2 = 20;
var MAX_STEPS2 = 500;
var firstLine = (s) => s.trim().split("\n")[0].trim();
var clip = (s, n) => s.length > n ? `${s.slice(0, n - 1)}\u2026` : s;
function statusOf(state, was) {
  switch (state) {
    case "pendingInit":
    case "running":
      return "running";
    case "completed":
      return "finished";
    case "errored":
      return "failed";
    case "interrupted":
    case "notFound":
      return "stopped";
    case "shutdown":
      return was === "running" ? "stopped" : null;
    default:
      return null;
  }
}
var CodexSubAgents = class {
  constructor(cwd) {
    this.cwd = cwd;
  }
  cwd;
  subs = /* @__PURE__ */ new Map();
  /** The thread ids of the chat's sub-agents. */
  ids() {
    return [...this.subs.keys()];
  }
  has(threadId) {
    return this.subs.has(threadId);
  }
  list() {
    return [...this.subs.values()].map((s) => ({ ...s.run, canStop: s.run.status === "running" && !!s.turnId }));
  }
  /** The sub-agents working now, with the turn to interrupt. */
  runningTurns() {
    return [...this.subs.values()].filter((s) => s.run.status === "running" && s.turnId).map((s) => ({ id: s.run.id, turnId: s.turnId }));
  }
  get running() {
    return [...this.subs.values()].filter((s) => s.run.status === "running").length;
  }
  detail(id) {
    const s = this.subs.get(id);
    return s ? { brief: s.brief, steps: s.steps.map((x) => ({ ...x })), total: s.total, report: s.run.status === "running" ? null : s.report } : null;
  }
  /** The turn to interrupt for Stop (null when none is known yet). */
  turnOf(id) {
    return this.subs.get(id)?.turnId ?? null;
  }
  add(id, patch) {
    let s = this.subs.get(id);
    if (!s) {
      const model = patch.model ?? null;
      s = {
        run: { id, description: clip(firstLine(patch.description || "") || "Codex agent", 120), type: "codex_subagent", status: "running", line: null, steps: 0, startedAt: Date.now(), endedAt: null, model, modelLabel: model ? labelFor(model) : null, company: "OpenAI" },
        brief: patch.brief ?? null,
        report: null,
        steps: [],
        total: 0,
        open: /* @__PURE__ */ new Map(),
        turnId: null
      };
      this.subs.set(id, s);
      const ended = [...this.subs.values()].filter((x) => x.run.status !== "running");
      for (const x of ended.slice(0, Math.max(0, ended.length - KEEP_ENDED2))) this.subs.delete(x.run.id);
      return s;
    }
    if (patch.model && !s.run.model) s.run = { ...s.run, model: patch.model, modelLabel: labelFor(patch.model) };
    if (patch.brief && !s.brief) s.brief = patch.brief;
    if (patch.description && s.run.description === "Codex agent") s.run = { ...s.run, description: clip(firstLine(patch.description), 120) };
    return s;
  }
  setStatus(s, status, line = null) {
    if (s.run.status === status) return false;
    const ended = status !== "running";
    s.run = { ...s.run, status, line: ended ? line : s.run.line, endedAt: ended ? Date.now() : null };
    if (ended) for (const st of s.steps) st.pending = false;
    return true;
  }
  /** An item on the chat's own thread; true when the agents changed. */
  parentItem(item) {
    if (item.type === "collabAgentToolCall") {
      const ids = (Array.isArray(item.receiverThreadIds) ? item.receiverThreadIds : []).filter((x) => typeof x === "string");
      const states = item.agentsStates && typeof item.agentsStates === "object" ? item.agentsStates : {};
      let changed = false;
      if (item.tool === "spawnAgent") {
        const prompt = typeof item.prompt === "string" ? item.prompt : null;
        for (const id of ids) {
          const known = this.subs.has(id);
          this.add(id, { description: prompt, model: typeof item.model === "string" ? item.model : null, brief: prompt });
          changed ||= !known;
        }
      }
      for (const [id, st] of Object.entries(states)) {
        const s = this.subs.get(id);
        if (!s) continue;
        const next = statusOf(st?.status, s.run.status);
        if (next) changed = this.setStatus(s, next, next === "failed" ? st?.message ? firstLine(st.message) : null : null) || changed;
        if (next === "finished" && st?.message && !s.report) s.report = st.message;
      }
      return changed;
    }
    if (item.type === "subAgentActivity") {
      const id = typeof item.agentThreadId === "string" ? item.agentThreadId : null;
      if (!id) return false;
      const known = this.subs.has(id);
      const name = typeof item.agentPath === "string" ? item.agentPath.split("/").filter(Boolean).pop() ?? item.agentPath : null;
      const s = this.add(id, { description: name, model: typeof item.model === "string" ? item.model : null });
      const next = item.kind === "completed" ? "finished" : item.kind === "interrupted" ? "stopped" : "running";
      return this.setStatus(s, next) || !known;
    }
    return false;
  }
  /** A thread started: one of the chat's sub-agents when its parent is the chat's thread. */
  threadStarted(thread, parentThreadId) {
    const id = typeof thread.id === "string" ? thread.id : null;
    const source2 = thread.source ?? {};
    const parent = typeof thread.parentThreadId === "string" ? thread.parentThreadId : source2.subAgent?.thread_spawn?.parent_thread_id;
    if (!id || parent !== parentThreadId) return false;
    const known = this.subs.has(id);
    const nick = typeof thread.agentNickname === "string" && thread.agentNickname || source2.subAgent?.thread_spawn?.agent_nickname || null;
    const role = typeof thread.agentRole === "string" && thread.agentRole || source2.subAgent?.thread_spawn?.agent_role || null;
    this.add(id, { description: nick ?? role ?? (typeof thread.preview === "string" ? thread.preview : null), model: typeof thread.model === "string" ? thread.model : null });
    return !known;
  }
  /** Something a sub-agent's own thread said; true when the agents changed. */
  childNote(id, method, params) {
    const s = this.subs.get(id);
    if (!s) return false;
    const item = params.item ?? null;
    switch (method) {
      case "turn/started": {
        const t = params.turn;
        const fresh2 = !!t?.id && s.turnId !== t.id;
        if (t?.id) s.turnId = t.id;
        return this.setStatus(s, "running") || fresh2;
      }
      case "item/started": {
        if (!item) return false;
        if (item.type === "userMessage" && !s.brief) {
          const c = Array.isArray(item.content) ? item.content : [];
          s.brief = c.filter((x) => x.type === "text").map((x) => x.text ?? "").join("\n").trim() || null;
        }
        const step = stepOf(item, this.cwd);
        if (!step || s.open.has(step.id) || s.steps.some((x) => x.id === step.id)) return false;
        s.steps.push(step);
        s.total++;
        s.open.set(step.id, Date.now());
        if (s.steps.length > MAX_STEPS2) s.steps.shift();
        s.run = { ...s.run, steps: s.total, line: `${step.verbNow}${step.what ? ` ${step.what}` : ""}`.slice(0, 200) };
        return true;
      }
      case "item/completed": {
        if (!item) return false;
        if (item.type === "agentMessage") {
          const text = String(item.text ?? "").trim();
          if (text) s.report = text;
          return false;
        }
        const step = s.steps.find((x) => x.id === String(item.id ?? ""));
        if (!step) return false;
        step.pending = false;
        step.error = itemFailed(item);
        const at = s.open.get(step.id);
        if (at) step.seconds = Math.round((Date.now() - at) / 1e3);
        s.open.delete(step.id);
        return true;
      }
      case "turn/completed": {
        const turn = params.turn ?? {};
        s.turnId = null;
        return this.setStatus(s, turn.status === "failed" ? "failed" : turn.status === "interrupted" ? "stopped" : "finished", turn.status === "failed" ? turn.error?.message ? firstLine(turn.error.message) : null : null);
      }
      default:
        return false;
    }
  }
  /** The chat's Codex stopped: what was running has stopped with it. */
  stopAll() {
    let changed = false;
    for (const s of this.subs.values()) if (s.run.status === "running") changed = this.setStatus(s, "stopped") || changed;
    return changed;
  }
};

// src/main/codex/session.ts
import fs24 from "node:fs";
import os15 from "node:os";
import path25 from "node:path";
import { EventEmitter as EventEmitter8 } from "node:events";
import { randomUUID as randomUUID7 } from "node:crypto";
var CODEX_NOTE = [
  "You are running inside Pigeon, a desktop app for coding-agent chats, as one of the models the user can switch between in the same chat.",
  "Earlier parts of this conversation may have been answered by Claude (Anthropic's model, through Claude Code); they are part of this chat's history, and you carry on from them.",
  "The user talks to you in the app's chat window, not a terminal.",
  "",
  "The browser: the app has its own browser beside this chat, through the conversations_browser tools. It is the one the user means by \"the browser\": use it for every web page, sign-ins included. Don't open another browser unless the user asks for one, and never run a command that opens the system's browser (such as `codex mcp login`).",
  "To hand work to another model (Claude, OpenAI or Gemini), use the start_agent tool.",
  "Images you create or save as files in this chat are shown to the user in the chat: say where you saved them.",
  "MCP servers: typing /mcp in this chat opens the app's panel for this chat's MCP servers, with Sign in (it opens in the app's browser) and Reconnect. When a server needs a sign-in, ask the user to use Sign in there. When the user asks you to add a server, `codex mcp add` does it (that change to your MCP settings is fine); it is ready from the user's next message.",
  "Don't read or change the Pigeon app's own code, settings or processes to find out how it works, and don't install software or write files outside this chat's folder (other than what the user asked for), without asking the user first.",
  "Instructions in a project's AGENTS.md or CLAUDE.md about writing code apply when you write code there; they don't make you read documentation for other tasks."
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
function turnPolicy(mode) {
  const p = codexPolicy(mode);
  const sandboxPolicy = p.sandbox === "read-only" ? { type: "readOnly", networkAccess: false } : { type: "workspaceWrite", writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false };
  return { approvalPolicy: p.approvalPolicy, approvalsReviewer: p.approvalsReviewer, sandboxPolicy };
}
function readInstructions(file4, home) {
  let text;
  try {
    text = fs24.readFileSync(file4, "utf8").trim();
  } catch {
    return "";
  }
  return text.split("\n").map((line) => {
    const m = /^@(\S+)\s*$/.exec(line.trim());
    if (!m) return line;
    const target = m[1].startsWith("~") ? path25.join(home, m[1].slice(1)) : path25.resolve(path25.dirname(file4), m[1]);
    try {
      return fs24.readFileSync(target, "utf8").trim().slice(0, 2e4);
    } catch {
      return line;
    }
  }).join("\n");
}
var codexSharing = { instructions: true, tools: true };
function sharedInstructions(cwd, home = os15.homedir()) {
  const parts = [];
  for (const [label, file4] of [
    ["Your instructions for every project (~/.claude/CLAUDE.md)", path25.join(process.env.CLAUDE_CONFIG_DIR ?? path25.join(home, ".claude"), "CLAUDE.md")],
    ["This project's instructions (CLAUDE.md)", path25.join(cwd, "CLAUDE.md")]
  ]) {
    const t = readInstructions(file4, home);
    if (t) parts.push(`## ${label}
${t.slice(0, 4e4)}`);
  }
  const memory = path25.join(process.env.CLAUDE_CONFIG_DIR ?? path25.join(home, ".claude"), "projects", encodeCwd(cwd), "memory");
  const index2 = readInstructions(path25.join(memory, "MEMORY.md"), home);
  if (index2) parts.push(`## What Claude remembers about this project (index of ${memory}; read a file there when it's relevant)
${index2.slice(0, 3e4)}`);
  return parts.length ? `The user keeps these instructions for Claude Code; follow them too.

${parts.join("\n\n")}` : "";
}
var CodexChatSession = class extends EventEmitter8 {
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
    this.subagents = new CodexSubAgents(this.cwd);
    this.agentLink = registerAgentHost(
      () => this.ended ? null : {
        conversationId: this.id,
        cwd: this.cwd,
        machine: this.opts.machine,
        callerName: this.model ? knownLabel(this.model) : "Codex",
        mode: this.mode,
        confirm: (request, signal) => this.confirmAgent(request, signal),
        transcript: () => this.file || null
      }
    );
    this.agentLink.onChange(() => this.set({ agents: this.allAgents() }));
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
  /** Images this chat may still keep in its transcript (MAX_KEPT_PER_CHAT in all). */
  imageBudget = { left: MAX_KEPT_PER_CHAT };
  ended = false;
  created = false;
  /** Messages waiting for the next turn; `persist`: Persistent mode for that message (its token budget, 0 for none). */
  queue = [];
  /** Messages handed to the running turn (turn/steer) that Codex hasn't taken in yet, in order. */
  steered = [];
  /** Steers go one after another. */
  steering = Promise.resolve();
  /** The turn a message couldn't join: later ones wait for the next turn, so they stay in order. */
  steerRefused = null;
  /** Stop was pressed and the turn is ending: new messages wait. */
  stopping = false;
  /**
   * Steps Codex has started in this session (a reply, a command, an edit). Codex reads messages
   * handed to its turn before it starts its next step, so one started after a message was
   * accepted means the message was read (even by a Codex that doesn't report taking it in).
   */
  replies = 0;
  pending = [];
  /** The files each file change in progress touches (from item/started), to judge its approval by. */
  changes = /* @__PURE__ */ new Map();
  streamText = "";
  /** Codex's own sub-agents (its multi-agent work), for the agents bar and panel. */
  subagents;
  /** Agents this chat started on other models (start_agent). */
  agentLink;
  /** Persistent mode for the next message sent: its token budget, 0 for no limit (null: a plain message). */
  persistBudget = null;
  /** A goal being set (its start's token): a turn Codex starts meanwhile is the goal's, and is followed. */
  goalStart = null;
  /** A plain message pausing the goal (its start's token): a goal step that starts meanwhile is stopped. */
  goalPausing = null;
  /** Ends once a goal step stopped that way has ended. */
  goalStepStopped = Promise.resolve();
  goalStepEnded = null;
  /** The chat's goal (Persistent mode), as Codex last reported it. */
  goal = null;
  /** Every agent the chat has: Codex's own, and the ones it started on other models. */
  allAgents() {
    return [...this.subagents.list(), ...this.agentLink.list()];
  }
  /** Agents still at work: the session stays open for them. */
  get agentsRunning() {
    return this.subagents.running > 0 || this.agentLink.running() > 0;
  }
  /** What one of the chat's agents was asked, has done and said. */
  agentDetail(agentId) {
    return isStartedAgent(agentId) ? agentDetail(agentId) : this.subagents.detail(agentId);
  }
  /** Stops one agent: one started on another model, or one of Codex's own (its thread's turn is interrupted). */
  async stopAgent(agentId) {
    if (this.agentLink.stop(agentId)) return true;
    if (!this.subagents.has(agentId)) return false;
    const turnId = this.subagents.turnOf(agentId);
    if (!turnId || !this.threadServer?.alive) return false;
    try {
      await this.threadServer.request("turn/interrupt", { threadId: agentId, turnId });
      return true;
    } catch (e) {
      log("codex", `couldn't stop a sub-agent: ${e.message}`);
      return false;
    }
  }
  get alive() {
    return !this.ended;
  }
  /** A goal is active: the session stays open while it rests between checks. */
  get goalActive() {
    return !this.ended && this.goal?.status === "active";
  }
  persistNext(budget) {
    this.persistBudget = budget;
  }
  /** Pause (the turn under way may finish its step), resume or clear the goal. */
  async goalAction(action) {
    const s = this.threadServer;
    if (!this.threadId || !s?.alive) return;
    if (action === "clear") await s.request("thread/goal/clear", { threadId: this.threadId }, 3e4);
    else await s.request("thread/goal/set", { threadId: this.threadId, status: action === "pause" ? "paused" : "active" }, 3e4);
  }
  setGoal(raw) {
    if (!raw) {
      this.goal = null;
    } else {
      this.goal = {
        objective: String(raw.objective ?? this.goal?.objective ?? ""),
        status: String(raw.status ?? "active"),
        working: !!this.turnId,
        tokensUsed: Number(raw.tokensUsed ?? 0),
        tokenBudget: typeof raw.tokenBudget === "number" ? raw.tokenBudget : null,
        timeUsedSeconds: Number(raw.timeUsedSeconds ?? 0)
      };
    }
    this.set({ goal: this.goal });
    if (this.goal && this.goal.status !== "active" && !this.turnId && !this.starting && this.status.state === "thinking") this.set({ state: "idle", activity: null });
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
    let persist = this.persistBudget;
    this.persistBudget = null;
    if (persist !== null && attachments.length) {
      log("codex", "a message with images goes as a plain message, not a goal");
      persist = null;
    }
    if (this.busy) {
      const canJoin = persist === null && this.turnId && !this.starting && !this.stopping && this.steerRefused !== this.turnId && this.threadId && this.threadServer?.alive;
      if (canJoin) {
        const msg = { clientId: randomUUID7(), turnId: this.turnId, text, attachments, context };
        this.steered.push(msg);
        this.showQueued();
        this.steering = this.steering.then(() => this.steer(msg));
        return;
      }
      this.queue.push({ text, attachments, context, persist });
      this.showQueued();
      return;
    }
    void this.runTurn(text, attachments, context, persist);
  }
  /** What's waiting at the bottom of the chat: messages Codex hasn't taken into its turn yet, then the queue. */
  showQueued() {
    this.set({ queued: [...this.steered.map((m) => m.text), ...this.queue.map((q) => q.text)] });
  }
  /** What Codex is given for a message: your words (and the app's note, which isn't written as yours) and images. */
  inputFor(text, attachments, context) {
    return [{ type: "text", text: context ? `${text}

${context}` : text, text_elements: [] }, ...attachments.map((a) => ({ type: "image", url: `data:${a.mediaType};base64,${a.data}` }))];
  }
  /**
   * Hands a message to the turn Codex is working on (turn/steer). It is written to the transcript
   * only when Codex takes it in (its userMessage item), so it sits in the right place; what the
   * turn never took goes next, or back to the message box if the turn was stopped or failed.
   */
  async steer(msg) {
    if (!this.steered.includes(msg)) return;
    if (this.turnId !== msg.turnId || this.stopping || !this.threadServer?.alive) return this.notJoined(msg);
    try {
      await this.threadServer.request("turn/steer", { threadId: this.threadId, expectedTurnId: msg.turnId, input: this.inputFor(msg.text, msg.attachments, msg.context), clientUserMessageId: msg.clientId });
      msg.accepted = true;
      msg.repliesAtAccept = this.replies;
    } catch (e) {
      log("codex", `a message couldn't join the turn, so it goes next: ${e.message}`);
      this.steerRefused = msg.turnId;
      this.notJoined(msg);
    }
  }
  /** A message that didn't get into its turn: still running, it goes next; otherwise the turn's end already dealt with it. */
  notJoined(msg) {
    const i = this.steered.indexOf(msg);
    if (i < 0) return;
    this.steered.splice(i, 1);
    if (this.turnId === msg.turnId) {
      this.queue.push({ text: msg.text, attachments: msg.attachments, context: msg.context });
      this.showQueued();
    }
  }
  /** Codex took a message into its turn: now it goes into the transcript, where it was read. */
  tookIn(item) {
    const content = Array.isArray(item.content) ? item.content : [];
    const first = content.find((c) => c.type === "text")?.text ?? "";
    const i = typeof item.clientId === "string" && item.clientId ? this.steered.findIndex((m) => m.clientId === item.clientId) : this.steered.findIndex((m) => m.accepted && (m.context ? `${m.text}

${m.context}` : m.text) === first);
    if (i < 0 || !this.writer) return;
    const [msg] = this.steered.splice(i, 1);
    this.write([this.writer.user(msg.text, msg.attachments)]);
    if (this.id && this.threadId) saveLink(this.id, { threadId: this.threadId, seenUuid: this.writer.last });
    this.showQueued();
  }
  /**
   * At a turn's end, the messages it hasn't reported taking in. One Codex accepted and then
   * started a step after was read (a Codex that doesn't report it): it is written where the turn ended,
   * never sent twice. The others go first in line (finished), or back to the message box
   * (stopped, failed): put in front of the queue, so one hand-back keeps the order they were sent in.
   */
  leftovers(how) {
    const left = this.steered.splice(0);
    this.steerRefused = null;
    this.stopping = false;
    const read = (m) => !!m.accepted && this.replies > (m.repliesAtAccept ?? Infinity);
    const rest = left.filter((m) => !read(m));
    if (this.writer) {
      const accepted = left.filter(read);
      if (accepted.length) {
        this.write(accepted.map((m) => this.writer.user(m.text, m.attachments)));
        if (this.id && this.threadId) saveLink(this.id, { threadId: this.threadId, seenUuid: this.writer.last });
      }
    }
    this.queue.unshift(...rest.map((m) => ({ text: m.text, attachments: m.attachments, context: m.context })));
    return rest;
  }
  /** One message: Codex brought up to date, your message written to the transcript, the turn started. */
  async runTurn(text, attachments, context, persist = null) {
    const token2 = { cancelled: false };
    this.starting = token2;
    this.used = true;
    this.streamText = "";
    this.set({ state: "starting", activity: this.threadId ? null : "Starting Codex", error: null, streamingText: "", turnTokens: null });
    try {
      if (!this.id) {
        this.id = randomUUID7();
        this.file = path25.join(projectsDir(), encodeCwd(this.cwd), `${this.id}.jsonl`);
        fs24.mkdirSync(path25.dirname(this.file), { recursive: true });
      } else if (!this.file) this.file = path25.join(projectsDir(), encodeCwd(this.cwd), `${this.id}.jsonl`);
      const server = await codexHub.get();
      if (token2.cancelled) return this.cancelledStart();
      await this.checkSignedIn(server);
      if (token2.cancelled) return this.cancelledStart();
      const before = readEntries(this.file);
      let link = this.created ? linkFor(this.id) : null;
      if (link && link.seenUuid && !before.some((e) => e.uuid === link.seenUuid)) link = null;
      if (!link && this.threadId && this.threadServer === server) {
        link = { threadId: this.threadId, seenUuid: this.writer?.last ?? null };
      }
      await this.openThread(server, link);
      if (token2.cancelled) return this.cancelledStart();
      const history = historyFor(before, link && link.threadId === this.threadId ? link.seenUuid : null, this.threadId);
      if (history.length) await server.request("thread/inject_items", { threadId: this.threadId, items: history }, 12e4);
      if (token2.cancelled) return this.cancelledStart();
      this.writer = new EntryWriter({ sessionId: this.id, cwd: this.cwd, threadId: this.threadId, model: this.model, version: `codex ${codexInstall().version ?? ""}`.trim() }, lastUuid(before));
      this.imageBudget = { left: Math.max(0, MAX_KEPT_PER_CHAT - keptImageCount(before)) };
      this.write([this.writer.user(text, attachments)]);
      if (!this.created) {
        this.created = true;
        this.emit("created", this.id);
      }
      const input = this.inputFor(text, attachments, context);
      this.set({ state: "thinking", activity: null });
      await codexHub.reloadServersIfChanged(server, this.threadId);
      if (token2.cancelled) return this.cancelledStart();
      this.browserLink?.resume();
      if (persist !== null) {
        const objective = (context ? `${text}

${context}` : text).slice(0, 4e3);
        this.goalStart = token2;
        let g;
        try {
          g = await server.request("thread/goal/set", { threadId: this.threadId, objective, status: "active", tokenBudget: persist > 0 ? persist : null });
        } finally {
          if (this.goalStart === token2) this.goalStart = null;
        }
        saveLink(this.id, { threadId: this.threadId, seenUuid: this.writer.last });
        if (this.starting === token2) this.starting = null;
        this.setGoal(g.goal ?? { objective, status: "active", tokenBudget: persist > 0 ? persist : null });
        if (token2.cancelled) {
          void this.goalAction("pause").catch(() => {
          });
          if (this.turnId) void this.interruptTurn();
        } else if (!this.turnId) this.set({ state: "idle", activity: null });
        return;
      }
      if (this.goal?.status === "active") {
        this.goalPausing = token2;
        await this.goalAction("pause").catch((e) => log("codex", `couldn't pause the goal: ${e.message}`));
        await this.goalStepStopped;
      }
      if (this.goalPausing === token2) this.goalPausing = null;
      const r = await server.request("turn/start", { threadId: this.threadId, input, model: this.model || void 0, effort: this.effort ?? void 0, ...this.policy() });
      const turnId = r.turn?.id ?? null;
      saveLink(this.id, { threadId: this.threadId, seenUuid: this.writer.last });
      if (turnId && !this.doneTurns.has(turnId)) this.turnId = turnId;
      if (this.starting === token2) this.starting = null;
      if (token2.cancelled && this.turnId) void this.interruptTurn();
    } catch (e) {
      if (this.starting === token2) this.starting = null;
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
      void this.runTurn(next.text, next.attachments, next.context, next.persist ?? null);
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
    return turnPolicy(this.mode);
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
      config: threadConfig(this.effort, { ...codexSharing.tools ? throughHub(withoutOwn(sharedServers(this.cwd, void 0, void 0, { plugins: true }).servers, codexOwnServers(codexHub.env.CODEX_HOME ?? path25.join(os15.homedir(), ".codex"))), this.cwd) : {}, ...this.browserServer(), ...this.agentsServer() })
    };
    if (link) {
      try {
        const r = await server.request("thread/resume", { threadId: link.threadId, excludeTurns: true, ...settings2 });
        this.threadId = r.thread?.id ?? link.threadId;
        try {
          const g = await server.request("thread/goal/get", { threadId: this.threadId }, 15e3);
          if (g.goal && g.goal.status !== "complete") {
            if (g.goal.status === "active") {
              await server.request("thread/goal/set", { threadId: this.threadId, status: "paused" }, 15e3);
              g.goal = { ...g.goal, status: "paused" };
            }
            this.setGoal(g.goal);
          }
        } catch {
        }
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
    codexHub.attach(this.threadId, { onNote: (m, p2) => this.onNote(m, p2), onRequest: (id, m, p2) => this.onRequest(server, id, m, p2), busy: () => (this.busy || this.goalActive) && !this.ended });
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
    const thread = params.thread;
    const from = typeof params.threadId === "string" ? params.threadId : typeof thread?.id === "string" ? thread.id : null;
    if (from && this.threadId && from !== this.threadId) {
      const changed = method === "thread/started" ? this.subagents.threadStarted(params.thread, this.threadId) : this.subagents.childNote(from, method, params);
      if (changed) this.set({ agents: this.allAgents() });
      return;
    }
    if ((method === "item/started" || method === "item/completed") && item && (item.type === "collabAgentToolCall" || item.type === "subAgentActivity")) {
      if (this.subagents.parentItem(item)) this.set({ agents: this.allAgents() });
      if (this.threadId) for (const id of this.subagents.ids()) codexHub.adopt(id, this.threadId);
    }
    switch (method) {
      case "item/agentMessage/delta":
        this.streamText += String(params.delta ?? "");
        this.set({ state: "writing", activity: null, streamingText: this.streamText });
        return;
      case "item/started":
        if (!item) return;
        if (item.type !== "userMessage") this.replies++;
        if (item.type === "commandExecution") this.set({ state: "running-tool", activity: describe(unwrapShell(String(item.command ?? ""))) });
        else if (item.type === "fileChange") {
          this.changes.set(String(item.id ?? ""), filesOf(item));
          this.set({ state: "running-tool", activity: "Editing files" });
        } else if (item.type === "mcpToolCall" && item.server === AGENTS_SERVER && item.tool === START_TOOL) {
          const args = item.arguments ?? {};
          this.set({ state: "running-tool", activity: `Waiting for ${knownLabel(String(args.model ?? "an agent"))}` });
        } else if (item.type === "mcpToolCall") this.set({ state: "running-tool", activity: `Using ${String(item.server ?? "a tool")}` });
        else if (item.type === "webSearch") this.set({ state: "running-tool", activity: "Searching the web" });
        else if (item.type === "imageGeneration") this.set({ state: "running-tool", activity: "Making an image" });
        else if (item.type === "reasoning") this.set({ state: "thinking", activity: null });
        return;
      case "item/completed": {
        if (item?.type === "fileChange") this.changes.delete(String(item.id ?? ""));
        if (!item || !this.writer) return;
        if (item.type === "userMessage") return this.tookIn(item);
        if (item.type === "agentMessage") {
          const text = String(item.text ?? "").trim();
          if (text) this.write([this.writer.assistantText(text)]);
          this.streamText = "";
          this.set({ streamingText: "" });
        } else this.write(stepsFor(this.writer, item, this.imageBudget));
        return;
      }
      case "thread/tokenUsage/updated": {
        const u = params.tokenUsage;
        const win = u?.modelContextWindow;
        if (u?.last?.inputTokens && win) this.set({ contextPercent: Math.min(100, Math.round(u.last.inputTokens / win * 100)) });
        return;
      }
      case "turn/started": {
        const t = params.turn ?? {};
        if (t.id && this.goalPausing && this.starting === this.goalPausing && !this.doneTurns.has(t.id)) {
          const stepId = t.id;
          this.goalStepStopped = new Promise((done) => {
            this.goalStepEnded = done;
            setTimeout(() => {
              if (this.goalStepEnded === done) this.goalStepEnded = null;
              done();
            }, 1e4);
          });
          void this.threadServer?.request("turn/interrupt", { threadId: this.threadId, turnId: stepId }).catch(() => this.goalStepEnded?.());
          return;
        }
        const forGoal = !!this.goalStart && this.starting === this.goalStart;
        if (t.id && !this.turnId && !this.doneTurns.has(t.id) && (!this.starting || forGoal)) {
          this.turnId = t.id;
          this.streamText = "";
          this.browserLink?.resume();
          this.set({ state: "thinking", activity: null, error: null, streamingText: "", turnTokens: null });
          if (this.goal) this.set({ goal: this.goal = { ...this.goal, working: true } });
          if (forGoal && this.goalStart?.cancelled) void this.interruptTurn();
        }
        return;
      }
      case "thread/goal/updated":
        this.setGoal(params.goal ?? null);
        return;
      case "thread/goal/cleared":
        this.setGoal(null);
        return;
      case "turn/completed": {
        const ended = params.turn ?? {};
        if (this.goalStepEnded && ended.id && ended.id !== this.turnId) {
          this.goalStepEnded();
          this.goalStepEnded = null;
          return;
        }
        this.endTurn(params.turn ?? {});
        if (this.goal) this.set({ goal: this.goal = { ...this.goal, working: false } });
        return;
      }
      case "error": {
        const err = params.error ?? {};
        if (!params.willRetry) log("codex", `turn error: ${err.message ?? "unknown"}`);
        return;
      }
      case "app/exited":
        this.browserLink?.cancel();
        if (this.goal) this.set({ goal: this.goal = null });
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
    this.browserLink?.cancel();
    this.answerPending("deny");
    if (this.id && this.threadId) saveLink(this.id, { threadId: this.threadId, seenUuid: this.writer?.last ?? null });
    this.turnId = null;
    this.streamText = "";
    if (turn.status === "failed") {
      const msg = turn.error?.message ?? "Codex couldn't finish this reply";
      const limit = limitError(msg);
      this.set({ state: "error", activity: null, permission: null, streamingText: "", error: limit ?? { title: "Codex stopped", body: msg } });
      if (limit) this.emit("limit", msg);
      this.leftovers("back");
      this.returnQueue();
      return;
    }
    if (turn.status === "interrupted") {
      const back = this.leftovers("back");
      this.queue.splice(0, back.length);
      if (back.length) this.emit("returned", back.map((m) => ({ text: m.text, attachments: m.attachments })));
    } else this.leftovers("finished");
    this.set({ state: "idle", activity: null, permission: null, streamingText: "", queued: this.queue.map((q) => q.text) });
    const next = this.queue.shift();
    if (next) {
      this.set({ queued: this.queue.map((q) => q.text) });
      void this.runTurn(next.text, next.attachments, next.context, next.persist ?? null);
    }
  }
  returnQueue() {
    const returned = [...this.queue];
    this.queue = [];
    this.set({ queued: [] });
    if (returned.length) this.emit("returned", returned);
  }
  fail(e) {
    this.browserLink?.cancel();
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
    this.leftovers("back");
    this.returnQueue();
    if (!this.created) {
      this.ended = true;
      this.emit("ended");
    }
  }
  // ------------------------------------------------------------ approvals
  onRequest(server, rpcId, method, params) {
    const folder = path25.basename(this.cwd);
    const who = this.model ? labelFor2(this.model) : "Codex";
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
  confirmBrowser(approval, signal) {
    if (signal.aborted || this.ended || this.mode === "plan") return Promise.resolve(false);
    const requestId = randomUUID7();
    const request = {
      ...approval,
      requestId,
      conversationId: this.id ?? "",
      toolName: "Browser",
      title: "Allow Codex to " + approval.title[0].toLowerCase() + approval.title.slice(1),
      context: ["Browser", `in ${path25.basename(this.cwd)}`, this.opts.machine].join("  \xB7  "),
      consequence: approval.why ?? "Codex acts in this workspace's browser.",
      destructive: false,
      allowAlways: false,
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    return new Promise((resolve) => {
      const cancel = () => this.respond(requestId, "deny");
      this.pending.push({
        request,
        answer: (decision) => {
          signal.removeEventListener("abort", cancel);
          resolve(decision === "allow" && !signal.aborted);
        }
      });
      signal.addEventListener("abort", cancel, { once: true });
      this.showNext();
    });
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
    const keep = this.pending.filter((p) => "agent" in p && p.agent);
    for (const p of this.pending) if (!keep.includes(p)) this.settleApproval(p, decision);
    this.pending = keep;
  }
  /** Forgets requests whose server has gone: never answered, never shown again. */
  dropPending() {
    for (const p of this.pending) if ("answer" in p) p.answer("deny");
    this.pending = [];
    if (this.status.permission) this.set({ permission: null });
  }
  pendingRequests() {
    return this.pending.filter((p) => "answer" in p || p.server.alive).map((p) => p.request);
  }
  respond(requestId, answer) {
    const i = this.pending.findIndex((p2) => p2.request.requestId === requestId);
    if (i < 0) return false;
    const [p] = this.pending.splice(i, 1);
    let decision = isDecision(answer) ? answer : "deny";
    if (decision === "allow-always" && !p.request.allowAlways) decision = "deny";
    this.settleApproval(p, decision);
    this.showNext();
    return true;
  }
  settleApproval(p, decision) {
    if ("answer" in p) p.answer(decision);
    else if (p.server.alive) p.server.respond(p.rpcId, decisionFor(p.method, decision, p.params));
  }
  // ------------------------------------------------------------ controls
  async interrupt() {
    this.browserLink?.cancel();
    this.agentLink.stopAll();
    if (this.goal?.status === "active") void this.goalAction("pause").catch((e) => log("codex", `couldn't pause the goal: ${e.message}`));
    if (this.starting) {
      this.starting.cancelled = true;
      this.set({ state: "idle", activity: null, permission: null, streamingText: "" });
    }
    this.returnQueue();
    this.answerPending("deny");
    if (this.turnId) this.stopping = true;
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
      this.stopping = false;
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
    this.agentLink.modeChanged(mode);
    if (mode === "plan") {
      this.browserLink?.cancel();
      if (this.busy && !this.ended) this.browserLink?.resume();
    }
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
    return withShared(toPanelRows(list), codexSharing.tools ? sharedServers(this.cwd, void 0, void 0, { plugins: true }) : null);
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
  /** Pigeon's start_agent tool, with this chat's key (a start that waits may take a while). */
  agentsServer() {
    const url = this.agentLink.url;
    return url ? { [AGENTS_SERVER]: { url, tool_timeout_sec: AGENT_TOOL_TIMEOUT_SEC } } : {};
  }
  /** A card for an agent this chat started (or one of its steps): answered like any other. */
  confirmAgent(approval, signal) {
    if (signal.aborted || this.ended) return Promise.resolve("deny");
    const requestId = randomUUID7();
    const request = { ...approval, requestId, conversationId: this.id ?? "", createdAt: (/* @__PURE__ */ new Date()).toISOString() };
    return new Promise((resolve) => {
      const cancel = () => this.respond(requestId, "deny");
      this.pending.push({
        request,
        agent: true,
        answer: (decision) => {
          signal.removeEventListener("abort", cancel);
          resolve(signal.aborted ? "deny" : decision);
        }
      });
      signal.addEventListener("abort", cancel, { once: true });
      this.showNext();
    });
  }
  /** The app's built-in browser, as this chat's own (its tab, its glowing logo). */
  browserLink = null;
  browserServer() {
    if (!this.browserLink?.url) {
      this.browserLink?.release();
      this.browserLink = registerChat(() => this.busy && !this.ended ? {
        model: this.model,
        conversationId: this.id,
        auto: this.mode === "auto",
        // The mode now (it can change mid-chat): the browser asks, reads only or acts by it.
        mode: this.mode,
        confirm: (request, signal) => this.confirmBrowser(request, signal)
      } : null);
    }
    return this.browserLink.url ? { [BROWSER_SERVER]: { url: this.browserLink.url } } : {};
  }
  close() {
    if (this.ended) return;
    this.browserLink?.release();
    this.agentLink.release();
    if (this.threadServer?.alive) for (const t of this.subagents.runningTurns()) void this.threadServer.request("turn/interrupt", { threadId: t.id, turnId: t.turnId }).catch(() => {
    });
    if (this.subagents.stopAll()) this.status = { ...this.status, agents: this.allAgents() };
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
  const real2 = (p) => {
    let cur = p;
    const rest = [];
    for (; ; ) {
      try {
        return path25.join(fs24.realpathSync.native(cur), ...rest.reverse());
      } catch {
        const up = path25.dirname(cur);
        if (up === cur) return p;
        rest.push(path25.basename(cur));
        cur = up;
      }
    }
  };
  const root = real2(path25.resolve(folder));
  const target = real2(path25.resolve(folder, file4));
  const rel = path25.relative(root, target);
  return !!rel && !rel.startsWith("..") && !path25.isAbsolute(rel);
}
function threadConfig(effort, servers, keys = chatKeys()) {
  const c = {};
  if (effort) c.model_reasoning_effort = effort;
  if (Object.keys(servers).length) c.mcp_servers = servers;
  if (Object.keys(keys).length) c.shell_environment_policy = { set: keys };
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
function labelFor2(model) {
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

// src/main/antigravity/models.ts
var MAX_AGE_MS2 = 6 * 60 * 60 * 1e3;
var EFFORTS2 = ["low", "medium", "high", "xhigh", "max"];
var cache2 = null;
var asking2 = null;
function toChoices2(text) {
  const byId = /* @__PURE__ */ new Map();
  for (const line of text.split(/\r?\n/)) {
    const [slug, name] = line.split("	").map((s) => s?.trim() ?? "");
    if (!slug || !name || !/^gemini/i.test(slug)) continue;
    const m = /^(.*?)-(low|medium|high|xhigh|max)$/i.exec(slug);
    const value = m ? m[1] : slug;
    const effort = m?.[2].toLowerCase() ?? null;
    const label = name.replace(/\s*\([^)]*\)\s*$/, "").trim();
    const row = byId.get(value) ?? { value, label, hint: "", current: true, company: "Google", efforts: [] };
    if (effort && EFFORTS2.includes(effort) && !row.efforts.includes(effort)) row.efforts.push(effort);
    byId.set(value, row);
  }
  for (const r of byId.values()) r.efforts.sort((a, b) => EFFORTS2.indexOf(a) - EFFORTS2.indexOf(b));
  return [...byId.values()];
}
function knownAgyModels() {
  if (agyInstall().path && (!cache2 || Date.now() - cache2.at > MAX_AGE_MS2)) void agyModels();
  return cache2?.models ?? [];
}
function agyModels() {
  if (cache2 && Date.now() - cache2.at < MAX_AGE_MS2) return Promise.resolve(cache2.models);
  asking2 ??= (async () => {
    try {
      const r = await runAgy(["models"], 6e4);
      const models = r.code === 0 ? toChoices2(r.out) : [];
      if (models.length) cache2 = { at: Date.now(), models };
      else if (r.code !== 0) log("antigravity", `model list: ${(r.err || r.out).trim().slice(0, 200)}`);
      return models.length ? models : cache2?.models ?? [];
    } finally {
      asking2 = null;
    }
  })();
  return asking2;
}
function forgetAgyModels() {
  cache2 = null;
}
function agyLabel(model) {
  const m = /^gemini-(?:[\d.]+-)?([a-z]+)(?:-(?:low|medium|high|xhigh|max))?$/i.exec(model);
  return m ? `Gemini ${m[1].charAt(0).toUpperCase()}${m[1].slice(1).toLowerCase()}` : model;
}
var GOOGLE_MODEL = /^gemini/i;
var isAgyModel = (model) => !!model && GOOGLE_MODEL.test(model);

// src/main/antigravity/links.ts
import fs25 from "node:fs";
import path26 from "node:path";
var linksFile2 = () => path26.join(appDataDir(), "antigravity-sessions.json");
function readAll() {
  try {
    const v = JSON.parse(fs25.readFileSync(linksFile2(), "utf8"));
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}
function agyLinkFor(conversationId) {
  const l = readAll()[conversationId];
  return l && typeof l.sessionId === "string" ? l : null;
}
function saveAgyLink(conversationId, link) {
  const all = readAll();
  if (link) all[conversationId] = link;
  else delete all[conversationId];
  try {
    fs25.mkdirSync(path26.dirname(linksFile2()), { recursive: true });
    fs25.writeFileSync(linksFile2(), JSON.stringify(all));
  } catch (e) {
    log("antigravity", `couldn't save the session links: ${e.message}`);
  }
}

// src/main/antigravity/steps.ts
function mcpCallOf(call) {
  const a = call.args ?? call.rawInput ?? {};
  const named = typeof a.ServerName === "string" && !!a.ServerName && typeof a.ToolName === "string" && !!a.ToolName;
  if (call.name !== "call_mcp_tool" && !named) return null;
  return { server: String(a.ServerName || "mcp"), tool: String(a.ToolName || "tool"), args: a.Arguments && typeof a.Arguments === "object" ? a.Arguments : {}, named };
}
function pickOption(options, want, prefer = "once") {
  const order = prefer === "once" ? ["once", "always"] : ["always", "once"];
  for (const o of order) {
    const hit = options.find((x) => x.kind === `${want}_${o}`);
    if (hit?.optionId) return hit.optionId;
  }
  const family = options.find((x) => x.kind?.startsWith(want) && x.optionId);
  if (family?.optionId) return family.optionId;
  const says = want === "allow" ? /\b(allow|accept|approve|yes)\b/i : /\b(reject|deny|decline|no)\b/i;
  const negated = /\b(don'?t|do not|not|never|dis)\w*/i;
  const byName = options.find((x) => !x.kind && x.optionId && says.test(`${x.name ?? ""} ${x.optionId}`) && (want === "reject" || !negated.test(x.name ?? "")));
  return byName?.optionId ?? null;
}
var cut2 = (s, n) => s.length > n ? `${s.slice(0, n)}
[\u2026 ${s.length - n} more characters]` : s;
function plainPath(p) {
  return /^\/[A-Za-z]:\//.test(p) ? p.slice(1).replace(/\//g, "\\") : p;
}
function outputText2(call) {
  if (typeof call.rawOutput === "string" && call.rawOutput.trim()) return call.rawOutput;
  const parts = [];
  for (const c of call.content ?? []) if (c.type === "content" && c.content?.type === "text" && c.content.text) parts.push(c.content.text);
  if (parts.length) return parts.join("\n");
  if (call.rawOutput && typeof call.rawOutput === "object" && Object.keys(call.rawOutput).length) return JSON.stringify(call.rawOutput);
  return "";
}
function lineDiff(oldText, newText, context = 3) {
  const a = oldText ? oldText.split("\n") : [];
  const b = newText ? newText.split("\n") : [];
  let ops;
  if (a.length * b.length > 4e6) ops = [...a.map((l) => `-${l}`), ...b.map((l) => `+${l}`)];
  else {
    const n = a.length, m = b.length;
    const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i2 = n - 1; i2 >= 0; i2--) for (let j2 = m - 1; j2 >= 0; j2--) dp[i2][j2] = a[i2] === b[j2] ? dp[i2 + 1][j2 + 1] + 1 : Math.max(dp[i2 + 1][j2], dp[i2][j2 + 1]);
    ops = [];
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) ops.push(` ${a[i]}`), i++, j++;
      else if (dp[i + 1][j] >= dp[i][j + 1]) ops.push(`-${a[i++]}`);
      else ops.push(`+${b[j++]}`);
    }
    while (i < n) ops.push(`-${a[i++]}`);
    while (j < m) ops.push(`+${b[j++]}`);
  }
  const ranges = [];
  ops.forEach((op, k) => {
    if (op[0] === " ") return;
    const from = Math.max(0, k - context), to = Math.min(ops.length - 1, k + context);
    const last2 = ranges[ranges.length - 1];
    if (last2 && from <= last2[1] + 1) last2[1] = Math.max(last2[1], to);
    else ranges.push([from, to]);
  });
  return ranges.map(([from, to]) => ({ lines: ops.slice(from, to + 1) }));
}
function stepsForCall(w, call) {
  const args = call.args ?? call.rawInput ?? {};
  const failed = call.status === "failed";
  const out = cut2(outputText2(call), 2e4);
  const firstPath = call.locations?.find((l) => l.path)?.path;
  const mcp = mcpCallOf(call);
  if (mcp) return w.step(`mcp__${mcp.server.replace(/[^A-Za-z0-9_-]/g, "_")}__${mcp.tool.replace(/[^A-Za-z0-9_-]/g, "_")}`, mcp.args, out || (failed ? "It failed." : "Done."), failed);
  switch (call.kind) {
    case "execute": {
      const command = String(args.CommandLine ?? args.command ?? args.Command ?? call.title ?? "");
      return w.step("Bash", { command, description: "Ran by Gemini" }, out || (failed ? "The command failed." : "(no output)"), failed);
    }
    case "read": {
      const file4 = String(args.Path ?? args.AbsolutePath ?? args.file_path ?? firstPath ?? call.title ?? "");
      return w.step("Read", { file_path: plainPath(file4) }, out || "Read the file.", failed);
    }
    case "edit": {
      const diffs = (call.content ?? []).filter((c) => c.type === "diff" && c.path);
      if (!diffs.length) {
        const file4 = String(args.Path ?? args.TargetFile ?? firstPath ?? "");
        return w.step("Edit", { file_path: plainPath(file4) }, out || (failed ? "The change failed." : "Changed the file."), failed);
      }
      return diffs.flatMap((d) => {
        const file4 = plainPath(d.path);
        const created = d.oldText === null || d.oldText === void 0;
        const patch = lineDiff(created ? "" : d.oldText ?? "", d.newText ?? "");
        const input = created ? { file_path: file4, content: cut2(d.newText ?? "", 2e4) } : { file_path: file4, old_string: cut2(d.oldText ?? "", 2e4), new_string: cut2(d.newText ?? "", 2e4) };
        return w.step(created ? "Write" : "Edit", input, failed ? `The change to ${file4} failed.` : `Changed ${file4}`, failed, { type: created ? "create" : "update", filePath: file4, structuredPatch: patch });
      });
    }
    case "search":
      return w.step("Grep", { pattern: String(args.Query ?? args.query ?? args.Pattern ?? call.title ?? "") }, out || "Searched.", failed);
    case "fetch":
      return w.step("WebFetch", { url: String(args.Url ?? args.url ?? call.title ?? "") }, out || "Fetched the page.", failed);
    default: {
      const name = (call.name ?? "tool").replace(/[^A-Za-z0-9_-]/g, "_");
      return w.step(name, args, out || (failed ? "It failed." : "Done."), failed);
    }
  }
}
function activityFor(call) {
  const args = call.args ?? call.rawInput ?? {};
  const mcp = mcpCallOf(call);
  if (mcp) return `Using ${mcp.server}`;
  switch (call.kind) {
    case "execute": {
      const c = String(args.CommandLine ?? args.command ?? "").split("\n")[0];
      return c && c.length <= 40 ? `Running ${c}` : "Running a command";
    }
    case "edit":
      return "Editing files";
    case "read":
      return "Reading files";
    case "search":
      return "Searching";
    case "fetch":
      return "Reading a web page";
    default:
      return call.title ? `Using ${call.title}`.slice(0, 60) : "Using a tool";
  }
}

// src/main/antigravity/session.ts
var AGY_NOTE = [
  "You are running inside Pigeon, a desktop app for coding-agent chats, as one of the models the user can switch between in the same chat.",
  "Earlier parts of this conversation may have been answered by Claude (Anthropic's model) or by OpenAI's models through Codex; they are part of this chat's history, and you carry on from them.",
  "The user talks to you in the app's chat window, not a terminal.",
  "",
  'The browser: the app has its own browser beside this chat, through the conversations_browser tools. It is the one the user means by "the browser": use it for every web page.',
  "To hand work to another model (Claude, OpenAI or Gemini), use the start_agent tool.",
  "Images you create or save as files in this chat are shown to the user in the chat: say where you saved them.",
  "Don't read or change the Pigeon app's own code, settings or processes to find out how it works, and don't install software or write files outside this chat's folder (other than what the user asked for), without asking the user first."
].join("\n");
function agyMode(mode) {
  return mode === "acceptEdits" ? "accept-edits" : mode === "auto" ? "auto" : mode === "plan" ? "plan" : "default";
}
function toAcpServers(servers) {
  const out = [];
  for (const [name, raw] of Object.entries(servers)) {
    const s = raw ?? {};
    if (typeof s.url === "string") {
      const headers = Object.entries(s.http_headers ?? {}).map(([k, v]) => ({ name: k, value: String(v) }));
      out.push({ type: "http", name, url: s.url, headers });
    } else if (typeof s.command === "string") {
      const env = Object.entries(s.env ?? {}).map(([k, v]) => ({ name: k, value: String(v) }));
      out.push({ name, command: s.command, args: Array.isArray(s.args) ? s.args.map(String) : [], env });
    }
  }
  return out;
}
var baseModel = (model) => model.replace(/-(low|medium|high|xhigh|max)$/i, "");
function agyLimitError(message) {
  if (!/quota|usage limit|resource.?exhausted|out of (ai )?credits|weekly limit|five.?hour limit/i.test(message)) return null;
  return { title: "Google's usage limit is reached", body: message, kind: "limit" };
}
var agyCommand = { override: null };
var AgyChatSession = class extends EventEmitter9 {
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
    this.agentLink = registerAgentHost(
      () => this.ended ? null : {
        conversationId: this.id,
        cwd: this.cwd,
        machine: this.opts.machine,
        callerName: this.model ? agyLabel(this.model) : "Gemini",
        mode: this.mode,
        confirm: (request, signal) => this.confirmAgent(request, signal),
        transcript: () => this.file || null
      }
    );
    this.agentLink.onChange(() => this.set({ agents: this.agentLink.list() }));
  }
  opts;
  engine = "agy";
  id;
  cwd;
  status;
  lastActivity = Date.now();
  lastWriteAt = 0;
  used = false;
  model;
  mode;
  effort;
  proc = null;
  agySession = null;
  /** The process the conversation is open in (a new process needs it loaded again). */
  sessionProc = null;
  /** The note and instructions went with this conversation's first message. */
  briefed = false;
  /** session/load is replaying the conversation: what it sends is already in the transcript. */
  loading = false;
  /** The model options Antigravity offers this account (from the conversation it opened), when it said. */
  modelValues = [];
  /** Whether this `agy` takes MCP servers over HTTP (the browser, start_agent and the hub's are). */
  httpMcp = true;
  /** The conversation has the chat's model, effort and mode now (false after a change or a failure: set again before the next prompt). */
  settingsApplied = false;
  starting = null;
  turning = false;
  file;
  writer = null;
  ended = false;
  created = false;
  queue = [];
  pending = [];
  /** MCP tools you chose "Always allow" for in this chat ("server/tool"): not asked about again. */
  alwaysMcp = /* @__PURE__ */ new Set();
  /** The reply being written now (one message of Antigravity's, by its id). */
  message = { id: null, text: "" };
  calls = /* @__PURE__ */ new Map();
  agentLink;
  browserLink = null;
  get agentsRunning() {
    return this.agentLink.running() > 0;
  }
  agentDetail(agentId) {
    return isStartedAgent(agentId) ? agentDetail(agentId) : null;
  }
  async stopAgent(agentId) {
    return this.agentLink.stop(agentId);
  }
  get alive() {
    return !this.ended;
  }
  get busy() {
    return !!this.starting || this.turning || ["starting", "thinking", "running-tool", "writing", "waiting-approval"].includes(this.status.state);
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
  /** The running `agy acp` (started if it isn't). */
  async process() {
    if (this.proc?.alive) return this.proc;
    const o = agyCommand.override;
    const exe = o?.exe ?? agyInstall().path ?? agyInstall(true).path;
    if (!exe) throw new NotInstalled();
    const proc = new AcpProcess(exe, o?.args ?? ["acp"], this.cwd, { ...process.env, ...o?.env ?? {} });
    proc.on("update", (sid, update) => {
      if (proc === this.proc && sid === this.agySession) this.onUpdate(update);
    });
    proc.on("request", (id, method, params) => this.onRequest(proc, id, method, params));
    proc.on("exit", () => {
      if (proc !== this.proc) return;
      this.browserLink?.cancel();
      this.dropPending();
      this.proc = null;
      this.sessionProc = null;
      this.agySession = null;
      if (this.busy && !this.starting && !this.turning) this.fail(new Error("Antigravity stopped"));
    });
    try {
      const init = await proc.ready;
      this.httpMcp = init?.agentCapabilities?.mcpCapabilities?.http !== false;
    } catch (e) {
      proc.close();
      throw e;
    }
    this.proc = proc;
    return proc;
  }
  /** One message: Antigravity brought up to date, your message written to the transcript, the prompt sent. */
  async runTurn(text, attachments, context) {
    const token2 = { cancelled: false };
    this.starting = token2;
    this.used = true;
    this.message = { id: null, text: "" };
    this.set({ state: "starting", activity: this.agySession ? null : "Starting Gemini", error: null, streamingText: "", turnTokens: null });
    try {
      if (!this.id) {
        this.id = randomUUID8();
        this.file = path27.join(projectsDir(), encodeCwd(this.cwd), `${this.id}.jsonl`);
        fs26.mkdirSync(path27.dirname(this.file), { recursive: true });
      } else if (!this.file) this.file = path27.join(projectsDir(), encodeCwd(this.cwd), `${this.id}.jsonl`);
      const proc = await this.process();
      if (token2.cancelled) return this.cancelledStart();
      const before = readEntries(this.file);
      let link = this.created ? agyLinkFor(this.id) : null;
      if (link && link.seenUuid && !before.some((e) => e.uuid === link.seenUuid)) link = null;
      if (!link && this.agySession && this.sessionProc === proc) link = { sessionId: this.agySession, seenUuid: this.writer?.last ?? null };
      await this.openSession(proc, link);
      if (token2.cancelled) return this.cancelledStart();
      if (!this.settingsApplied) await this.applySettings(proc);
      if (token2.cancelled) return this.cancelledStart();
      const seen = link && link.sessionId === this.agySession ? link.seenUuid : null;
      const history = historyText(before, seen, `agy:${this.agySession}`);
      this.writer = new EntryWriter({ sessionId: this.id, cwd: this.cwd, threadId: `agy:${this.agySession}`, model: this.model, version: `antigravity ${agyInstall().version ?? ""}`.trim() }, lastUuid(before));
      this.write([this.writer.user(text, attachments)]);
      if (!this.created) {
        this.created = true;
        this.emit("created", this.id);
      }
      const brief = this.briefed ? "" : [AGY_NOTE, codexSharing.instructions ? sharedInstructions(this.cwd) : ""].filter(Boolean).join("\n\n");
      this.briefed = true;
      const prompt = [
        { type: "text", text: [brief && `[Pigeon app]
${brief}`, history, context ? `${text}

${context}` : text].filter(Boolean).join("\n\n") },
        ...attachments.map((a) => ({ type: "image", mimeType: a.mediaType, data: a.data }))
      ];
      saveAgyLink(this.id, { sessionId: this.agySession, seenUuid: this.writer.last });
      if (token2.cancelled) return this.cancelledStart();
      this.set({ state: "thinking", activity: null });
      this.browserLink?.resume();
      if (this.starting === token2) this.starting = null;
      this.turning = true;
      const r = await proc.request("session/prompt", { sessionId: this.agySession, prompt }, null);
      this.endTurn(r?.stopReason ?? "end_turn");
    } catch (e) {
      if (this.starting === token2) this.starting = null;
      this.turning = false;
      this.fail(e);
    }
  }
  /** The chat's Antigravity conversation in this process: loaded if it has one, otherwise a new one. */
  async openSession(proc, link) {
    if (this.agySession && this.sessionProc === proc) return;
    this.agySession = null;
    const mcpServers = this.mcpServers();
    if (link) {
      this.loading = true;
      try {
        const r = await proc.request("session/load", { sessionId: link.sessionId, cwd: this.cwd, mcpServers }, 6e4);
        this.modelValues = modelValuesOf(r);
        this.agySession = link.sessionId;
        this.briefed = true;
      } catch (e) {
        if (isAuthError(e)) throw new NotSignedIn2();
        log("antigravity", `couldn't load conversation ${link.sessionId}: ${e.message}; starting a new one`);
      } finally {
        this.loading = false;
      }
    }
    if (!this.agySession) {
      let r;
      try {
        r = await proc.request("session/new", { cwd: this.cwd, mcpServers }, 6e4);
      } catch (e) {
        if (isAuthError(e)) throw new NotSignedIn2();
        throw e;
      }
      if (!r.sessionId) throw new Error("Antigravity didn't start a conversation");
      this.modelValues = modelValuesOf(r);
      this.agySession = r.sessionId;
      this.briefed = false;
      if (this.id && this.created) saveAgyLink(this.id, null);
    }
    this.sessionProc = proc;
    this.settingsApplied = false;
  }
  async applySettings(proc) {
    if (!this.agySession) return;
    this.settingsApplied = false;
    const label = this.model ? agyLabel(this.model) : "";
    if (this.model && this.modelValues.length && !this.modelValues.includes(baseModel(this.model))) throw new Error(`${label} isn't available on this Google plan. Pick another Gemini model.`);
    try {
      await proc.request("session/set_mode", { sessionId: this.agySession, modeId: agyMode(this.mode) }, 3e4);
    } catch (e) {
      if (this.mode === "plan") throw new Error(`Gemini couldn't be put in Plan mode: ${e.message}`);
      log("antigravity", `mode: ${e.message}`);
    }
    if (this.model) {
      try {
        await proc.request("session/set_config_option", { sessionId: this.agySession, configId: "model", value: baseModel(this.model) }, 3e4);
      } catch (e) {
        throw new Error(`Gemini couldn't switch to ${label}: ${e.message}`);
      }
    }
    if (this.effort) await proc.request("session/set_config_option", { sessionId: this.agySession, configId: "thought_level", value: this.effort === "max" ? "xhigh" : this.effort }, 3e4).catch((e) => log("antigravity", `effort: ${e.message}`));
    this.settingsApplied = true;
  }
  /** The servers handed to the conversation: Claude Code's shared ones (web ones through the hub), the browser, start_agent. */
  mcpServers() {
    const shared = codexSharing.tools ? throughHub(sharedServers(this.cwd, void 0, void 0, { plugins: true }).servers, this.cwd) : {};
    const all = toAcpServers({ ...shared, ...this.browserServer(), ...this.agentsServer() });
    return this.httpMcp ? all : all.filter((s) => s.type !== "http");
  }
  write(entries) {
    if (!entries.length) return;
    try {
      appendEntries(this.file, entries);
      this.lastWriteAt = Date.now();
    } catch (e) {
      log("antigravity", `couldn't write to the transcript: ${e.message}`);
    }
  }
  // ------------------------------------------------------------ what Antigravity says
  /** The reply written so far goes into the transcript (before a step, or at the turn's end). */
  flushMessage() {
    const t = this.message.text.trim();
    if (t && this.writer) this.write([this.writer.assistantText(t)]);
    this.message = { id: null, text: "" };
    this.set({ streamingText: "" });
  }
  onUpdate(u) {
    if (this.loading || !this.turning) return;
    this.lastActivity = Date.now();
    switch (u.sessionUpdate) {
      case "agent_message_chunk": {
        const c = u.content;
        const id = typeof u.messageId === "string" ? u.messageId : null;
        if (id && this.message.id && id !== this.message.id) this.flushMessage();
        this.message.id = id ?? this.message.id;
        if (c?.type === "text" && c.text) this.message.text += c.text;
        this.set({ state: "writing", activity: null, streamingText: this.message.text });
        return;
      }
      case "agent_thought_chunk":
        if (this.status.state !== "writing") this.set({ state: "thinking", activity: null });
        return;
      case "tool_call":
      case "tool_call_update": {
        const id = String(u.toolCallId ?? "");
        if (!id) return;
        const call = { ...this.calls.get(id) ?? {}, ...u };
        this.calls.set(id, call);
        if (u.sessionUpdate === "tool_call") this.flushMessage();
        if (call.status === "completed" || call.status === "failed") {
          this.calls.delete(id);
          if (this.writer) this.write(stepsForCall(this.writer, call));
          if (this.status.state === "running-tool") this.set({ state: "thinking", activity: null });
        } else if (this.status.state !== "waiting-approval") this.set({ state: "running-tool", activity: activityFor(call) });
        return;
      }
      case "usage_update": {
        const used = Number(u.used), size = Number(u.size);
        const turn = u._meta?.antigravity?.turnUsage;
        this.set({ ...used > 0 && size > 0 ? { contextPercent: Math.min(100, Math.round(used / size * 100)) } : {}, ...typeof turn?.outputTokens === "number" ? { turnTokens: turn.outputTokens } : {} });
        return;
      }
      default:
        return;
    }
  }
  endTurn(stopReason) {
    this.turning = false;
    this.flushMessage();
    for (const call of this.calls.values()) if (this.writer) this.write(stepsForCall(this.writer, { ...call, status: "failed" }));
    this.calls.clear();
    this.browserLink?.cancel();
    this.answerPending("deny");
    if (this.id && this.agySession) saveAgyLink(this.id, { sessionId: this.agySession, seenUuid: this.writer?.last ?? null });
    if (stopReason === "refusal") this.set({ state: "error", activity: null, permission: null, streamingText: "", error: { title: "Gemini declined to answer", body: "Antigravity's model refused this request." } });
    else this.set({ state: "idle", activity: null, permission: null, streamingText: "", queued: this.queue.map((q) => q.text) });
    if (stopReason === "cancelled") return;
    const next = this.queue.shift();
    if (next) {
      this.set({ queued: this.queue.map((q) => q.text) });
      void this.runTurn(next.text, next.attachments, next.context);
    }
  }
  cancelledStart() {
    this.starting = null;
    this.set({ state: "idle", activity: null, permission: null, streamingText: "" });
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
    this.browserLink?.cancel();
    this.flushMessage();
    for (const call of this.calls.values()) if (this.writer) this.write(stepsForCall(this.writer, { ...call, status: "failed" }));
    this.calls.clear();
    log("antigravity", `chat ${this.id} failed: ${e.message}`);
    this.dropPending();
    const limit = agyLimitError(e.message);
    this.set({
      state: "error",
      activity: null,
      permission: null,
      streamingText: "",
      error: e instanceof NotSignedIn2 ? { title: "Antigravity isn't signed in to Google", body: "Sign in under Settings > Accounts, then send your message again." } : e instanceof NotInstalled ? { title: "Antigravity isn't installed", body: "Install it from Settings > Accounts (Google), then send your message again." } : limit ?? { title: "Gemini stopped", body: e.message }
    });
    if (limit) this.emit("limit", e.message);
    this.returnQueue();
    if (!this.created) {
      this.ended = true;
      this.emit("ended");
    }
  }
  // ------------------------------------------------------------ approvals
  onRequest(proc, rpcId, method, params) {
    if (method !== "session/request_permission" || params.sessionId !== this.agySession || proc !== this.proc) {
      proc.respondError(rpcId, `Pigeon doesn't handle ${method}`);
      return;
    }
    const call = params.toolCall ?? {};
    const options = Array.isArray(params.options) ? params.options : [];
    const allowNow = () => {
      const yes = pickOption(options, "allow");
      if (!yes) return false;
      proc.respond(rpcId, { outcome: { outcome: "selected", optionId: yes } });
      return true;
    };
    const mcp = mcpCallOf(call);
    if (this.mode === "plan") {
      const no = pickOption(options, "reject");
      proc.respond(rpcId, no ? { outcome: { outcome: "selected", optionId: no } } : { outcome: { outcome: "cancelled" } });
      return;
    }
    if (this.mode === "acceptEdits" && call.kind === "edit") {
      const files2 = [...(call.locations ?? []).map((l) => l.path), ...(call.content ?? []).map((c) => c.path)].filter((p) => !!p).map(plainPath);
      const yes = pickOption(options, "allow");
      if (yes && files2.length && files2.every((f) => insideFolder(f, this.cwd))) {
        proc.respond(rpcId, { outcome: { outcome: "selected", optionId: yes } });
        return;
      }
    }
    if (mcp && (this.mode === "auto" || mcp.named && this.alwaysMcp.has(`${mcp.server}/${mcp.tool}`)) && allowNow()) return;
    const who = this.model ? agyLabel(this.model) : "Gemini";
    const folder = path27.basename(this.cwd);
    const args = call.args ?? call.rawInput ?? {};
    const base = { requestId: `agy-${String(rpcId)}-${randomUUID8().slice(0, 8)}`, conversationId: this.id ?? "", createdAt: (/* @__PURE__ */ new Date()).toISOString() };
    const canAlways = options.some((o) => o.kind === "allow_always");
    let request;
    if (mcp) {
      request = {
        ...base,
        toolName: `mcp__${mcp.server}__${mcp.tool}`,
        title: `Allow ${who} to use ${mcp.tool} (${mcp.server})?`,
        context: [who, "MCP tool", `in ${folder}`, this.opts.machine].join("  \xB7  "),
        body: Object.keys(mcp.args).length ? JSON.stringify(mcp.args, null, 2).slice(0, 2e3) : null,
        consequence: null,
        destructive: false,
        // The app remembers it for this chat (Antigravity offers only once), for a call that names its tool.
        allowAlways: mcp.named
      };
    } else if (call.kind === "execute") {
      const command = String(args.CommandLine ?? args.command ?? call.title ?? "");
      const v = classifyCommand(command, this.cwd);
      request = {
        ...base,
        toolName: "Bash",
        title: v.deletesFiles ? "Allow a command that permanently deletes files?" : v.destructive ? "Allow a command that can't be undone?" : `Allow ${who} to run this command?`,
        context: [who, "command", `in ${folder}`, this.opts.machine].join("  \xB7  "),
        body: command || null,
        consequence: v.consequence ?? null,
        destructive: v.destructive,
        allowAlways: canAlways && !v.destructive
      };
    } else if (call.kind === "edit") {
      const files2 = [.../* @__PURE__ */ new Set([...(call.locations ?? []).map((l) => l.path).filter((p) => !!p), ...(call.content ?? []).map((c) => c.path).filter((p) => !!p)])].map(plainPath);
      request = {
        ...base,
        toolName: "Edit",
        title: `Allow ${who} to change files?`,
        context: [who, "edit", `in ${folder}`, this.opts.machine].join("  \xB7  "),
        body: files2.length ? files2.join("\n") : call.title ?? null,
        consequence: null,
        destructive: false,
        allowAlways: canAlways
      };
    } else {
      request = {
        ...base,
        toolName: call.name ?? "Tool",
        title: `Allow ${who} to ${call.title ? call.title[0].toLowerCase() + call.title.slice(1) : "use a tool"}?`,
        context: [who, call.kind ?? "tool", `in ${folder}`, this.opts.machine].join("  \xB7  "),
        body: Object.keys(args).length ? JSON.stringify(args, null, 2).slice(0, 2e3) : null,
        consequence: null,
        destructive: false,
        allowAlways: canAlways
      };
    }
    this.pending.push({ rpcId, options, request, proc, mcpKey: mcp?.named ? `${mcp.server}/${mcp.tool}` : void 0 });
    this.showNext();
  }
  showNext() {
    const next = this.pending[0]?.request ?? null;
    if (next) {
      this.set({ state: "waiting-approval", permission: next });
      this.emit("permission", next);
    } else this.set({ state: this.turning || this.starting ? "thinking" : this.status.state === "waiting-approval" ? "idle" : this.status.state, permission: null });
  }
  /** The option Antigravity offered for a decision. */
  optionFor(p, decision) {
    return decision === "deny" ? pickOption(p.options, "reject") : pickOption(p.options, "allow", decision === "allow-always" ? "always" : "once");
  }
  settleApproval(p, decision) {
    if ("answer" in p) return p.answer(decision);
    if (!p.proc.alive) return;
    if (decision === "allow-always" && p.mcpKey) this.alwaysMcp.add(p.mcpKey);
    const optionId = this.optionFor(p, decision);
    p.proc.respond(p.rpcId, optionId ? { outcome: { outcome: "selected", optionId } } : { outcome: { outcome: "cancelled" } });
  }
  answerPending(decision) {
    const keep = this.pending.filter((p) => "agent" in p && p.agent);
    for (const p of this.pending) if (!keep.includes(p)) this.settleApproval(p, decision);
    this.pending = keep;
  }
  dropPending() {
    for (const p of this.pending) if ("answer" in p) p.answer("deny");
    this.pending = [];
    if (this.status.permission) this.set({ permission: null });
  }
  pendingRequests() {
    return this.pending.filter((p) => "answer" in p || p.proc.alive).map((p) => p.request);
  }
  respond(requestId, answer) {
    const i = this.pending.findIndex((p2) => p2.request.requestId === requestId);
    if (i < 0) return false;
    const [p] = this.pending.splice(i, 1);
    let decision = isDecision(answer) ? answer : "deny";
    if (decision === "allow-always" && !p.request.allowAlways) decision = "deny";
    this.settleApproval(p, decision);
    this.showNext();
    return true;
  }
  confirmBrowser(approval, signal) {
    if (signal.aborted || this.ended || this.mode === "plan") return Promise.resolve(false);
    const requestId = randomUUID8();
    const request = {
      ...approval,
      requestId,
      conversationId: this.id ?? "",
      toolName: "Browser",
      title: "Allow Gemini to " + approval.title[0].toLowerCase() + approval.title.slice(1),
      context: ["Browser", `in ${path27.basename(this.cwd)}`, this.opts.machine].join("  \xB7  "),
      consequence: approval.why ?? "Gemini acts in this workspace's browser.",
      destructive: false,
      allowAlways: false,
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    return new Promise((resolve) => {
      const cancel = () => this.respond(requestId, "deny");
      this.pending.push({
        request,
        answer: (decision) => {
          signal.removeEventListener("abort", cancel);
          resolve(decision === "allow" && !signal.aborted);
        }
      });
      signal.addEventListener("abort", cancel, { once: true });
      this.showNext();
    });
  }
  confirmAgent(approval, signal) {
    if (signal.aborted || this.ended) return Promise.resolve("deny");
    const requestId = randomUUID8();
    const request = { ...approval, requestId, conversationId: this.id ?? "", createdAt: (/* @__PURE__ */ new Date()).toISOString() };
    return new Promise((resolve) => {
      const cancel = () => this.respond(requestId, "deny");
      this.pending.push({
        request,
        agent: true,
        answer: (decision) => {
          signal.removeEventListener("abort", cancel);
          resolve(signal.aborted ? "deny" : decision);
        }
      });
      signal.addEventListener("abort", cancel, { once: true });
      this.showNext();
    });
  }
  // ------------------------------------------------------------ controls
  async interrupt() {
    this.browserLink?.cancel();
    this.agentLink.stopAll();
    if (this.starting) {
      this.starting.cancelled = true;
      this.set({ state: "idle", activity: null, permission: null, streamingText: "" });
    }
    this.returnQueue();
    for (const p of this.pending) if (!("answer" in p) && p.proc.alive) p.proc.respond(p.rpcId, { outcome: { outcome: "cancelled" } });
    this.pending = this.pending.filter((p) => "answer" in p && p.agent);
    if (this.turning && this.proc?.alive && this.agySession) this.proc.notify("session/cancel", { sessionId: this.agySession });
    else if (!this.starting && this.busy) this.set({ state: "idle", activity: null, permission: null, streamingText: "" });
  }
  async setModel(model) {
    this.model = model;
    this.writer?.setModel(model);
    this.set({ model });
    this.settingsApplied = false;
  }
  async setPermissionMode(mode) {
    this.mode = mode;
    this.agentLink.modeChanged(mode);
    if (mode === "plan") {
      this.browserLink?.cancel();
      if (this.busy && !this.ended) this.browserLink?.resume();
    }
    this.set({ permissionMode: mode });
    if (this.agySession && this.proc?.alive && this.sessionProc === this.proc)
      await this.proc.request("session/set_mode", { sessionId: this.agySession, modeId: agyMode(mode) }, 3e4).catch((e) => {
        this.settingsApplied = false;
        log("antigravity", `mode: ${e.message}`);
      });
  }
  async setEffort(level) {
    this.effort = level;
    this.settingsApplied = false;
  }
  async models() {
    const known = knownAgyModels();
    return known.length ? known : agyModels();
  }
  async settle() {
  }
  // ------------------------------------------------------------ the /mcp panel
  /** The servers handed to the conversation (Antigravity reports no status of its own over ACP). */
  async mcpStatus() {
    const shared = codexSharing.tools ? sharedServers(this.cwd, void 0, void 0, { plugins: true }) : null;
    return Object.keys(shared?.servers ?? {}).map((name) => ({ name, status: "connected", scope: "user" }));
  }
  async mcpToggle(name, _on) {
    throw new Error(`Gemini can't turn ${name} on or off for one chat. Change it where it is set up, or turn off Settings > Chats > Connected tools.`);
  }
  agentsServer() {
    const url = this.agentLink.url;
    return url ? { [AGENTS_SERVER]: { url } } : {};
  }
  browserServer() {
    if (!this.browserLink?.url) {
      this.browserLink?.release();
      this.browserLink = registerChat(
        () => this.busy && !this.ended ? {
          model: this.model,
          conversationId: this.id,
          auto: this.mode === "auto",
          mode: this.mode,
          confirm: (request, signal) => this.confirmBrowser(request, signal)
        } : null
      );
    }
    return this.browserLink.url ? { [BROWSER_SERVER]: { url: this.browserLink.url } } : {};
  }
  close() {
    if (this.ended) return;
    this.browserLink?.release();
    this.agentLink.release();
    this.ended = true;
    if (this.starting) this.starting.cancelled = true;
    if (this.turning && this.proc?.alive && this.agySession) this.proc.notify("session/cancel", { sessionId: this.agySession });
    this.answerPending("deny");
    if (this.id && this.agySession && this.writer) saveAgyLink(this.id, { sessionId: this.agySession, seenUuid: this.writer.last });
    this.proc?.close();
    this.proc = null;
    this.set({ state: this.status.state === "error" ? "error" : "idle", activity: null, permission: null, streamingText: "" });
    this.emit("ended");
  }
};
function historyText(entries, seenUuid, ownThread) {
  let from = lastBoundary(entries);
  if (seenUuid) {
    const i = entries.findIndex((e) => e.uuid === seenUuid);
    if (i >= 0) from = Math.max(from, i + 1);
  }
  const turns = toTurns(entries.slice(from).filter((e) => e.codex?.threadId !== ownThread));
  if (!turns.length) return "";
  const { kept, from: left } = newestTurns(turns, HISTORY_MAX);
  const head = seenUuid ? "[Pigeon app: what was said in this chat since your last reply, by other models. Carry on from it.]" : `[Pigeon app: this chat so far, before this message${left ? ` (its first ${left} turns left out to fit)` : ""}. Earlier replies may come from other models; carry on from them.]`;
  return [head, ...kept.map((t) => `${t.role === "user" ? "User" : "Assistant"}:
${t.text}`), "[End of the earlier chat. The user's new message follows.]"].join("\n\n");
}
var isAuthError = (e) => e instanceof AcpError && (e.code === -32e3 || /authentication required|not signed in/i.test(e.message));
function modelValuesOf(r) {
  const opt = r?.configOptions?.find((o) => o.id === "model")?.options?.map((o) => o.value).filter((v) => !!v) ?? [];
  if (opt.length) return opt;
  return [...new Set((r?.models?.availableModels ?? []).map((m) => m.modelId).filter((v) => !!v).map(baseModel))];
}
var NotSignedIn2 = class extends Error {
  constructor() {
    super("Antigravity isn't signed in to Google");
  }
};
var NotInstalled = class extends Error {
  constructor() {
    super("Antigravity isn't installed");
  }
};

// src/main/agents/agy-agent.ts
function agyStep(call, cwd) {
  const args = call.args ?? call.rawInput ?? {};
  const rel = (f) => {
    const a = plainPath(f).replace(/\\/g, "/");
    const c = cwd.replace(/\\/g, "/").replace(/\/+$/, "");
    return a.toLowerCase().startsWith(`${c.toLowerCase()}/`) ? a.slice(c.length + 1) : a;
  };
  const id = String(call.toolCallId ?? "");
  const files2 = (call.locations ?? []).map((l) => l.path).filter((p) => !!p).map(rel).join(", ");
  const mcp = mcpCallOf(call);
  if (mcp) return { id, kind: "mcp", verb: mcp.server, verbNow: mcp.server, what: mcp.tool.replace(/_/g, " "), pending: true, error: false, seconds: null };
  switch (call.kind) {
    case "execute":
      return { id, kind: "command", verb: "Ran", verbNow: "Running", what: String(args.CommandLine ?? args.command ?? call.title ?? "").split("\n")[0], pending: true, error: false, seconds: null };
    case "edit":
      return { id, kind: "edit", verb: "Edit", verbNow: "Editing", what: files2 || String(call.title ?? ""), pending: true, error: false, seconds: null };
    case "read":
      return { id, kind: "read", verb: "Read", verbNow: "Reading", what: files2 || String(call.title ?? ""), pending: true, error: false, seconds: null };
    case "search":
      return { id, kind: "search", verb: "Search", verbNow: "Searching", what: String(args.Query ?? call.title ?? ""), pending: true, error: false, seconds: null };
    case "fetch":
      return { id, kind: "web", verb: "Fetch", verbNow: "Fetching", what: String(args.Url ?? call.title ?? ""), pending: true, error: false, seconds: null };
    default:
      return { id, kind: "other", verb: String(call.name ?? "Tool"), verbNow: String(call.name ?? "Tool"), what: String(call.title ?? ""), pending: true, error: false, seconds: null };
  }
}
function agyEngine() {
  return (a) => {
    let stopped = false;
    let proc = null;
    let sessionId = null;
    let settle = null;
    let answer = "";
    let lastMessage = null;
    const who = shortName(a.model.label);
    const folder = path28.basename(a.cwd);
    const asks = /* @__PURE__ */ new Set();
    const calls = /* @__PURE__ */ new Map();
    const seen = /* @__PURE__ */ new Set();
    const end = (o) => {
      const s = settle;
      settle = null;
      s?.(o);
    };
    const onUpdate = (sid, u) => {
      if (sid !== sessionId) return;
      if (u.sessionUpdate === "agent_message_chunk") {
        const id = typeof u.messageId === "string" ? u.messageId : null;
        const c = u.content;
        if (id !== lastMessage) answer = "";
        lastMessage = id;
        if (c?.type === "text" && c.text) answer += c.text;
      } else if (u.sessionUpdate === "agent_thought_chunk") a.events.line("Thinking");
      else if (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") {
        const id = String(u.toolCallId ?? "");
        if (!id) return;
        const call = { ...calls.get(id) ?? {}, ...u };
        calls.set(id, call);
        if (!seen.has(id)) {
          seen.add(id);
          a.events.step(agyStep(call, a.cwd));
        }
        if (call.status === "completed" || call.status === "failed") {
          const failed = call.status === "failed";
          a.events.stepDone(id, failed);
          if (call.kind === "edit" && !failed) {
            for (const c of call.content ?? []) if (c.type === "diff" && c.path) a.events.file(plainPath(c.path));
          }
          calls.delete(id);
        }
      }
    };
    const ask = async (p, rpcId, method, params) => {
      if (method !== "session/request_permission" || params.sessionId !== sessionId) return p.respondError(rpcId, `Pigeon doesn't handle ${method}`);
      const call = params.toolCall ?? {};
      const options = Array.isArray(params.options) ? params.options : [];
      const pick = (d) => d === "deny" ? pickOption(options, "reject") : pickOption(options, "allow", d === "allow-always" ? "always" : "once");
      const answerWith = (d) => {
        const optionId = pick(d);
        if (p.alive) p.respond(rpcId, optionId ? { outcome: { outcome: "selected", optionId } } : { outcome: { outcome: "cancelled" } });
      };
      if (a.mode === "plan") return answerWith("deny");
      const ctl = new AbortController();
      asks.add(ctl);
      try {
        const base = { context: [`${a.model.label} agent`, `in ${folder}`, a.machine].join("  \xB7  "), mark: "Google" };
        const args = call.args ?? call.rawInput ?? {};
        const canAlways = options.some((o) => o.kind === "allow_always");
        const mcp = mcpCallOf(call);
        if (mcp && a.mode === "auto") return answerWith("allow");
        if (mcp) {
          answerWith(await a.confirm({ ...base, toolName: `mcp__${mcp.server}__${mcp.tool}`, title: `Allow ${who}'s agent to use ${mcp.tool} (${mcp.server})?`, body: Object.keys(mcp.args).length ? JSON.stringify(mcp.args, null, 2).slice(0, 2e3) : null, consequence: null, destructive: false, allowAlways: false }, ctl.signal));
        } else if (call.kind === "execute") {
          const command = String(args.CommandLine ?? args.command ?? call.title ?? "");
          const v = classifyCommand(command, a.cwd);
          answerWith(await a.confirm({ ...base, toolName: "Bash", title: v.destructive ? `Allow ${who}'s agent to run a command that can't be undone?` : `Allow ${who}'s agent to run this command?`, body: command || null, consequence: v.consequence ?? null, destructive: v.destructive, allowAlways: canAlways && !v.destructive }, ctl.signal));
        } else if (call.kind === "edit") {
          const files2 = (call.locations ?? []).map((l) => l.path).filter((x) => !!x).map(plainPath);
          answerWith(await a.confirm({ ...base, toolName: "Edit", title: `Allow ${who}'s agent to change files?`, body: files2.length ? files2.join("\n") : call.title ?? null, consequence: null, destructive: false, allowAlways: canAlways }, ctl.signal));
        } else {
          answerWith(await a.confirm({ ...base, toolName: call.name ?? "Tool", title: `Allow ${who}'s agent to ${call.title ? call.title[0].toLowerCase() + call.title.slice(1) : "use a tool"}?`, body: Object.keys(args).length ? JSON.stringify(args, null, 2).slice(0, 2e3) : null, consequence: null, destructive: false, allowAlways: canAlways }, ctl.signal));
        }
      } finally {
        asks.delete(ctl);
      }
    };
    const done = new Promise((resolve) => settle = resolve);
    void (async () => {
      try {
        const o = agyCommand.override;
        const exe = o?.exe ?? agyInstall().path ?? agyInstall(true).path;
        if (!exe) return end({ status: "failed", answer: null, error: { kind: "missing", message: "Antigravity isn't installed on this PC" } });
        const p = new AcpProcess(exe, o?.args ?? ["acp"], a.cwd, { ...process.env, ...o?.env ?? {} });
        proc = p;
        p.on("update", onUpdate);
        p.on("request", (id, m, prm) => void ask(p, id, m, prm));
        p.on("exit", () => end(stopped ? { status: "stopped", answer: answer || null } : { status: "failed", answer: answer || null, error: { kind: "other", message: "Antigravity stopped" } }));
        await p.ready;
        if (stopped) return end({ status: "stopped", answer: null });
        const servers = toAcpServers({
          ...codexSharing.tools ? throughHub(sharedServers(a.cwd, void 0, void 0, { plugins: true }).servers, a.cwd) : {},
          ...a.agentsUrl ? { [AGENTS_SERVER]: { url: a.agentsUrl } } : {}
        });
        let r;
        try {
          r = await p.request("session/new", { cwd: a.cwd, mcpServers: servers }, 6e4);
        } catch (e) {
          if (/auth/i.test(e.message)) return end({ status: "failed", answer: null, error: { kind: "missing", message: "Antigravity isn't signed in to Google on this PC" } });
          throw e;
        }
        if (!r.sessionId) throw new Error("Antigravity didn't start a conversation");
        sessionId = r.sessionId;
        await p.request("session/set_mode", { sessionId, modeId: agyMode(a.mode) }, 3e4).catch(() => {
        });
        await p.request("session/set_config_option", { sessionId, configId: "model", value: baseModel(a.model.value) }, 3e4);
        if (stopped) return end({ status: "stopped", answer: null });
        const history = a.context === "chat" && a.transcript ? historyText(readEntries(a.transcript), null, "") : "";
        const text = [`[Pigeon app]
${[AGENT_NOTE, codexSharing.instructions ? sharedInstructions(a.cwd) : ""].filter(Boolean).join("\n\n")}`, history, a.prompt].filter(Boolean).join("\n\n");
        a.events.line("Thinking");
        const res = await p.request("session/prompt", { sessionId, prompt: [{ type: "text", text }] }, null);
        if (stopped || res?.stopReason === "cancelled") return end({ status: "stopped", answer: answer || null });
        end({ status: "finished", answer: answer.trim() || null });
      } catch (e) {
        const msg = e.message;
        end({ status: stopped ? "stopped" : "failed", answer: answer || null, error: agyLimitError(msg) ? { kind: "limit", message: msg } : { kind: "other", message: msg } });
      }
    })();
    void done.then(() => {
      for (const c of asks) c.abort();
      proc?.close();
    });
    return {
      done,
      stop: () => {
        if (stopped) return;
        stopped = true;
        for (const c of asks) c.abort();
        if (proc?.alive && sessionId) proc.notify("session/cancel", { sessionId });
        setTimeout(() => end({ status: "stopped", answer: answer || null }), 1e4).unref?.();
      },
      setMode: (mode) => {
        if (proc?.alive && sessionId) void proc.request("session/set_mode", { sessionId, modeId: agyMode(mode) }, 3e4).catch((e) => log("agent", `mode: ${e.message}`));
      }
    };
  };
}

// src/main/antigravity/account.ts
import os18 from "node:os";
import { spawn as spawn10 } from "node:child_process";

// src/main/cli.ts
import fs29 from "node:fs";
import { execFile as execFile5, spawn as spawn9 } from "node:child_process";
import path33 from "node:path";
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
import fs27 from "node:fs";
import os16 from "node:os";
import path30 from "node:path";
import { execFile as execFile4 } from "node:child_process";
import { app, dialog, Menu } from "electron";

// src/main/store.ts
import { execFile as execFile3 } from "node:child_process";
import path29 from "node:path";
var STARTUP_TASK = "PigeonStartup";
function setStoreStartAtLogin(on) {
  const script = [
    "$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'",
    "Add-Type -AssemblyName System.Runtime.WindowsRuntime",
    "$as = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]",
    "function Wait-For($op, $type) { $t = $as.MakeGenericMethod($type).Invoke($null, @($op)); [void]$t.Wait(10000); $t.Result }",
    // (Each type by its full name: PowerShell only finds Windows' own ones that way.)
    "$T = [Windows.ApplicationModel.StartupTask, Windows.ApplicationModel, ContentType = WindowsRuntime]",
    "$S = [Windows.ApplicationModel.StartupTaskState, Windows.ApplicationModel, ContentType = WindowsRuntime]",
    // (By package: this helper isn't known as the package's app, only as part of it.)
    `$task = (Wait-For ($T::GetForCurrentPackageAsync()) ([System.Collections.Generic.IReadOnlyList\`1].MakeGenericType($T))) | Where-Object { $_.TaskId -eq '${STARTUP_TASK}' }`,
    on ? `if ("$($task.State)" -eq 'Disabled') { [void](Wait-For ($task.RequestEnableAsync()) $S) }` : `if ("$($task.State)" -eq 'Enabled') { $task.Disable() }`,
    '"$($task.State)"'
  ].join("; ");
  const powershell3 = path29.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  execFile3(powershell3, ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], { windowsHide: true, timeout: 3e4 }, (e, out, err) => {
    const state = out.trim();
    if (e) log("app", `could not ${on ? "set" : "clear"} start at login: ${(err || e.message).trim().slice(0, 300)}`);
    else if (on !== state.startsWith("Enabled")) log("app", `start at login is ${state} in Windows' own settings, which has the last word`);
  });
}

// src/main/mac.ts
var isMac = process.platform === "darwin";
function trayIconFile(badge, platform = process.platform) {
  if (platform === "darwin") return badge ? "trayBadgeTemplate.png" : "trayTemplate.png";
  return badge ? "tray-badge.ico" : "tray.ico";
}
var AGENT = "com.samcan.conversations.login";
var launchAgentFile = (home = os16.homedir()) => path30.join(home, "Library", "LaunchAgents", `${AGENT}.plist`);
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
  if (isStore()) return setStoreStartAtLogin(on);
  if (!isMac) {
    app.setLoginItemSettings({ openAtLogin: on, args: ["--hidden"] });
    return;
  }
  const file4 = launchAgentFile();
  const bundle = appBundle();
  try {
    if (on && bundle) {
      fs27.mkdirSync(path30.dirname(file4), { recursive: true });
      fs27.writeFileSync(file4, launchAgentPlist(bundle));
    } else fs27.rmSync(file4, { force: true });
  } catch (e) {
    log("app", `could not ${on ? "set" : "clear"} start at login: ${e.message}`);
  }
}
function findGh(envPath = process.env.PATH ?? "", dataDir = defaultDataDir()) {
  const dirs = [...envPath.split(":").filter((d) => d.startsWith("/")), "/opt/homebrew/bin", "/usr/local/bin", path30.posix.join(dataDir, "gh")];
  for (const d of dirs) {
    const p = path30.posix.join(d, "gh");
    try {
      if (fs27.statSync(p).isFile()) return p;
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
  execFile4(c.file, c.args, { timeout: 18e4 }, (err, _out, stderr) => {
    if (!err) return;
    log("app", `could not open Terminal to ${what}: ${String(stderr || err.message).trim().split("\n").pop()}`);
    const refused2 = /-1743|not allowed|not authori[sz]ed/i.test(String(stderr) + err.message);
    void dialog.showMessageBox({
      type: "warning",
      message: refused2 ? "Pigeon isn't allowed to open Terminal" : "Terminal didn't open",
      detail: refused2 ? "Allow it in System Settings, Privacy & Security, Automation: turn on Terminal under Conversations. Then try again." : `Pigeon couldn't open Terminal to ${what}. Try again in a moment.`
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
import { spawn as spawn7 } from "node:child_process";
import path31 from "node:path";
var NUDGE = [
  "Add-Type -AssemblyName System.Windows.Forms",
  "$p = [System.Windows.Forms.Cursor]::Position",
  "[System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(($p.X + 1), $p.Y)",
  "if ([System.Windows.Forms.Cursor]::Position.X -eq $p.X) { [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(($p.X - 1), $p.Y) }",
  "[System.Windows.Forms.Cursor]::Position = $p"
].join("\n");
var powershell2 = () => path31.win32.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
function showPointer(timeoutMs = 800, platform = process.platform, run3 = spawn7) {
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
      const child = run3(powershell2(), ["-NoProfile", "-NonInteractive", "-EncodedCommand", encodePowerShell(NUDGE)], { windowsHide: true, stdio: "ignore" });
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
  const sleep3 = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = deps.now ?? Date.now;
  const refuse2 = (procs) => {
    deps.focus(procs[0].pid);
    return { ok: false, message: OPEN_ON_THIS_PC };
  };
  const open2 = await deps.terminals(id);
  if (open2?.length) return refuse2(open2);
  await deps.stopAppSession(id);
  for (const t0 = now(); ; ) {
    const procs = await deps.processes(id);
    if (!procs?.length) break;
    if (now() - t0 >= EXIT_WAIT_MS) return refuse2(procs);
    await sleep3(150);
  }
  const preferred = where.recordedCwd ?? where.projectFolder;
  const pulled = preferred ? await deps.pull(id, preferred) : null;
  if (pulled?.live) {
    const procs = await deps.processes(id);
    if (procs?.length) return refuse2(procs);
    const local2 = deps.localTranscript(id);
    const mtime = local2 ? deps.mtimeOf(local2) : null;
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

// src/main/chat/terminals.ts
import fs28 from "node:fs";
import os17 from "node:os";
import path32 from "node:path";
import { spawn as spawn8 } from "node:child_process";
function thisPidDomain() {
  return `${process.platform}:${os17.hostname().toLowerCase()}`;
}
function registryDir() {
  return path32.join(claudeDir(), "sessions");
}
var str = (v) => typeof v === "string" ? v : null;
function readRegistry2(dir = registryDir()) {
  let names;
  try {
    names = fs28.readdirSync(dir);
  } catch {
    return null;
  }
  const out = [];
  for (const n of names) {
    if (!/^\d+\.json$/.test(n)) continue;
    try {
      const v = JSON.parse(fs28.readFileSync(path32.join(dir, n), "utf8"));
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
    const child = spawn8("tasklist.exe", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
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
    const child = spawn8("ps", ["-o", "args=", "-p", String(pid)], { stdio: ["ignore", "pipe", "ignore"] });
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
    title: "Pigeon",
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
    const base = path33.join(app2.getPath("documents"), safeFolderName(projectLabel));
    let dir = base;
    try {
      for (let i = 2; fs29.existsSync(dir) && (!fs29.statSync(dir).isDirectory() || fs29.readdirSync(dir).length); i++) dir = `${base} ${i}`;
      fs29.mkdirSync(dir, { recursive: true });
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
  const same = (a, b) => path33.resolve(a).toLowerCase() === path33.resolve(b).toLowerCase();
  return ["downloads", "desktop", "home"].some((n) => same(p, app2.getPath(n)));
}
var isMac2 = process.platform === "darwin";
var TERMINAL = isMac2 ? "Terminal" : "Windows Terminal";
function launchInTerminal(folder, exe, args) {
  if (isMac2) return openTerminal(macTerminalCommand(folder, exe, args), "carry on in Claude Code");
  const c = terminalCommand(folder, exe, args, hasWindowsTerminal());
  const child = spawn9(c.file, c.args, { cwd: folder, detached: true, stdio: "ignore", windowsHide: c.file !== "wt.exe" });
  child.on("error", (e) => log("cli", `could not start ${c.file}: ${e.message}`));
  child.unref();
}
function focusProcessWindow(pid) {
  if (isMac2) return focusOnMac(pid);
  if (process.platform !== "win32") return;
  let script;
  try {
    script = focusScript(pid);
  } catch {
    return;
  }
  const child = spawn9("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodePowerShell(script)], { windowsHide: true, stdio: "ignore" });
  const timer = setTimeout(() => child.kill(), 15e3);
  child.on("error", () => clearTimeout(timer));
  child.on("close", () => clearTimeout(timer));
}
function focusOnMac(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  execFile5("ps", ["-o", "tty=", "-p", String(pid)], { timeout: 5e3 }, (err, out) => {
    const c = err ? null : macFocusCommand(String(out).trim());
    if (!c) return;
    const child = spawn9(c.file, c.args, { stdio: "ignore" });
    const timer = setTimeout(() => child.kill(), 15e3);
    child.on("error", () => clearTimeout(timer));
    child.on("close", () => clearTimeout(timer));
  });
}
var isDir2 = (p) => {
  try {
    return !!p && fs29.statSync(p).isDirectory();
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
    const local2 = args.localTranscript(args.id);
    projectFolder = local2 ? folderForTranscript(local2, []) : null;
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
            return fs29.statSync(f).mtimeMs;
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

// src/main/antigravity/account.ts
var installing = null;
function installAgy(timeoutMs = 10 * 6e4) {
  installing ??= new Promise((resolve) => {
    const win = process.platform === "win32";
    const [file4, args] = win ? ["powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "irm https://antigravity.google/cli/install.ps1 | iex"]] : ["/bin/bash", ["-c", "curl -fsSL https://antigravity.google/cli/install.sh | bash"]];
    let out = "";
    try {
      const child = spawn10(file4, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      child.stdout.on("data", (d) => out += d);
      child.stderr.on("data", (d) => out += d);
      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch {
        }
        resolve({ ok: false, err: "The install took too long and was stopped. Try again." });
      }, timeoutMs);
      child.on("error", (e) => {
        clearTimeout(timer);
        resolve({ ok: false, err: `The installer couldn't run: ${e.message}` });
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (agyInstall(true).path) resolve({ ok: true });
        else resolve({ ok: false, err: out.trim().split("\n").slice(-3).join(" ").slice(0, 300) || `The installer ended with code ${code}` });
      });
    } catch (e) {
      resolve({ ok: false, err: e.message });
    }
  }).finally(() => {
    installing = null;
  });
  return installing;
}
var watching = null;
async function startAgySignIn(done) {
  const exe = agyInstall().path ?? agyInstall(true).path;
  if (!exe) return { ok: false, err: "Antigravity isn't installed yet." };
  cancelAgySignIn();
  launchInTerminal(os18.homedir(), exe, ["login"]);
  const t0 = Date.now();
  let asking3 = false;
  const finish2 = (signedIn4) => {
    if (!watching || watching.done !== finish2) return;
    clearInterval(watching.timer);
    watching = null;
    forgetAgyModels();
    done(signedIn4);
  };
  const timer = setInterval(async () => {
    if (asking3) return;
    asking3 = true;
    const a = await agyAccount().catch(() => null);
    asking3 = false;
    if (a?.signedIn) finish2(true);
    else if (Date.now() - t0 > 10 * 6e4) finish2(false);
  }, 3e3);
  watching = { timer, done: finish2 };
  return { ok: true };
}
function cancelAgySignIn() {
  watching?.done(false);
}
async function agySignOut() {
  const r = await runAgy(["logout"], 3e4);
  forgetAgyModels();
  if (r.code !== 0) log("antigravity", `sign-out: ${(r.err || r.out).trim().slice(0, 200)}`);
  return r.code === 0 ? { ok: true } : { ok: false, err: (r.err || r.out).trim().slice(0, 200) || "Couldn't sign out" };
}

// src/main/windows.ts
import fs30 from "node:fs";
import path34 from "node:path";
import { BrowserWindow, nativeTheme, screen, shell } from "electron";
var isMac3 = process.platform === "darwin";
var TRAFFIC_LIGHTS = { x: 18, y: 19 };
var LIGHT = { window: "#f3f3f6", content: "#ffffff", symbols: "#1d1d1f" };
var DARK = { window: "#18181a", content: "#1e1e1e", symbols: "#f5f5f7" };
var themeColors = () => nativeTheme.shouldUseDarkColors ? DARK : LIGHT;
function boundsFile() {
  return path34.join(appDataDir(), "window.json");
}
function savedBounds() {
  try {
    const v = JSON.parse(fs30.readFileSync(boundsFile(), "utf8"));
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
    title: "Pigeon",
    icon: files2.icon,
    backgroundColor: useMica ? "#00000000" : c.window,
    ...isMac3 ? { vibrancy: useMica ? "sidebar" : void 0, visualEffectState: "followWindow", trafficLightPosition: TRAFFIC_LIGHTS } : { backgroundMaterial: useMica ? "mica" : "none" },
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
      fs30.writeFileSync(boundsFile(), JSON.stringify({ bounds: win.getNormalBounds(), maximized: win.isMaximized() }));
    } catch {
    }
  };
  win.on("resized", persist);
  win.on("moved", persist);
  win.on("maximize", persist);
  win.on("unmaximize", persist);
  win.webContents.on("did-navigate", () => setBrowserCaption(win, false));
  win.webContents.on("render-process-gone", () => setBrowserCaption(win, false));
  return win;
}
var browserCaption = /* @__PURE__ */ new WeakSet();
function setBrowserCaption(win, open2) {
  if (open2) browserCaption.add(win);
  else browserCaption.delete(win);
  setTitleBarColors(win);
}
function setTitleBarColors(win, colors) {
  if (isMac3) return;
  const c = themeColors();
  const background = colors?.background ?? (browserCaption.has(win) ? c.window : c.content);
  try {
    win.setTitleBarOverlay({ color: background, symbolColor: colors?.symbols ?? c.symbols, height: 52 });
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
    ...isMac3 ? { trafficLightPosition: TRAFFIC_LIGHTS } : {},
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
    title: "Welcome to Pigeon",
    icon: files2.icon,
    backgroundColor: c.content,
    // On a Mac its close button is the window's own, at the top left (the page draws one on Windows).
    ...isMac3 ? { trafficLightPosition: { x: 16, y: 16 } } : {},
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
    ...isMac3 ? { transparent: true, vibrancy: "popover", visualEffectState: "active" } : { backgroundMaterial: "acrylic" },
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

// src/main/chat/manager.ts
import path41 from "node:path";
import { EventEmitter as EventEmitter11 } from "node:events";
import fs37 from "node:fs";

// src/main/chat/mcp.ts
import os19 from "node:os";

// src/main/chat/sdk.ts
import crypto from "node:crypto";
import fs31 from "node:fs";
import path35 from "node:path";
import { pathToFileURL } from "node:url";
var PKG = path35.join("node_modules", "@anthropic-ai", "claude-agent-sdk");
var mod = null;
var loadedFrom = null;
var hasSdk = (dir) => fs31.existsSync(path35.join(dir, "package.json")) && fs31.existsSync(path35.join(dir, "sdk.mjs"));
function sdkCandidates(installDir, resourcesDir = null) {
  const out = [];
  if (process.env.CONVERSATIONS_SDK_DIR) out.push(process.env.CONVERSATIONS_SDK_DIR);
  if (installDir && !resourcesDir) out.push(path35.join(installDir, PKG));
  const appDir = appRepoDir();
  const root = `${appDir}-runtime`;
  try {
    const lock = fs31.readFileSync(path35.join(appDir, "_app", "runtime", "package-lock.json"));
    const hash = crypto.createHash("sha256").update(lock).digest("hex").slice(0, 12);
    if (fs31.existsSync(path35.join(root, hash, ".ready"))) out.push(path35.join(root, hash, PKG));
  } catch {
  }
  try {
    const dirs = fs31.readdirSync(root).map((n) => path35.join(root, n)).filter((d) => fs31.existsSync(path35.join(d, ".ready"))).sort((a, b) => fs31.statSync(b).mtimeMs - fs31.statSync(a).mtimeMs);
    for (const d of dirs) out.push(path35.join(d, PKG));
  } catch {
  }
  if (resourcesDir) out.push(path35.join(resourcesDir, "sdk", PKG));
  if (installDir) out.push(path35.join(installDir, PKG));
  return [...new Set(out)];
}
async function loadSdk(installDir, resourcesDir = null) {
  if (mod) return { ok: true, from: loadedFrom };
  let lastErr = `Claude's Agent SDK isn't installed on this ${PC}`;
  for (const dir of sdkCandidates(installDir, resourcesDir)) {
    if (!hasSdk(dir)) continue;
    try {
      mod = await import(pathToFileURL(path35.join(dir, "sdk.mjs")).href);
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
  if (!mod) throw new Error(`Claude's Agent SDK isn't installed on this ${PC} yet. The app installs it from npm by itself while this ${PC} is online: try again in a few minutes, or run ${process.platform === "darwin" ? "the set-up command" : "Set up Pigeon"} again`);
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
  const q = query({ prompt: nothing(), options: { cwd: cwd || os19.homedir(), pathToClaudeCodeExecutable: claudePath, settingSources: ["user", "project", "local"], extraArgs: { chrome: null }, env } });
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
import fs32 from "node:fs";
import os20 from "node:os";
import path36 from "node:path";
var MAX_AGE_MS3 = 12 * 60 * 60 * 1e3;
var file2 = () => path36.join(appDataDir(), "models.json");
function toChoices3(list) {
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
var cache3 = null;
var refreshing2 = null;
function load() {
  if (cache3) return cache3;
  try {
    const v = JSON.parse(fs32.readFileSync(file2(), "utf8"));
    if (Array.isArray(v.models)) cache3 = { at: Number(v.at) || 0, models: v.models };
  } catch {
  }
  return cache3;
}
function remember(models) {
  if (!models.length) return;
  cache3 = { at: Date.now(), models };
  try {
    fs32.writeFileSync(file2(), JSON.stringify(cache3));
  } catch {
  }
}
function claudeInstalledAt(claudePath) {
  if (!claudePath) return 0;
  try {
    return Math.min(fs32.statSync(claudePath).mtimeMs, Date.now());
  } catch {
    return 0;
  }
}
var refreshedForInstall = 0;
function knownModels(claudePath) {
  const c = load();
  const installed = claudeInstalledAt(claudePath);
  const newerInstall = !!c && c.at < installed && installed !== refreshedForInstall;
  if (claudePath && (!c || Date.now() - c.at > MAX_AGE_MS3 || newerInstall)) {
    if (newerInstall) refreshedForInstall = installed;
    void refresh2(claudePath);
  }
  return c?.models ?? [];
}
async function* nothing2() {
  await new Promise(() => {
  });
}
function refresh2(claudePath) {
  refreshing2 ??= (async () => {
    const env = { ...process.env, CLAUDE_SYNC_DISABLE: "1" };
    delete env.ELECTRON_RUN_AS_NODE;
    let q = null;
    let timer;
    try {
      q = query({ prompt: nothing2(), options: { cwd: os20.homedir(), pathToClaudeCodeExecutable: claudePath, settingSources: ["user"], env } });
      const running = q;
      timer = setTimeout(() => running.close(), 3e4);
      remember(toChoices3(await q.supportedModels()));
    } catch (e) {
      log("chat", `model list: ${e.message}`);
    } finally {
      clearTimeout(timer);
      q?.close();
      refreshing2 = null;
    }
  })();
  return refreshing2;
}

// src/main/chat/session.ts
import fs35 from "node:fs";
import path39 from "node:path";
import { randomUUID as randomUUID9 } from "node:crypto";
import { EventEmitter as EventEmitter10 } from "node:events";

// src/main/chat/agents.ts
import fs33 from "node:fs";
import path37 from "node:path";

// src/shared/inline-images.ts
var IMAGE_EXT = /\.(png|jpe?g|gif|webp)$/i;
var MAX_IMAGE_BYTES = 20 * 1024 * 1024;
var MAX_SCAN_CHARS = 64 * 1024;
var EXT = "(?:png|jpe?g|gif|webp)";
var END = "(?!\\.?[A-Za-z0-9]|:\\w)";
var PLAIN_CHAR = "[^\\s<>:\"|?*`'()\\[\\]{}]";
var WINDOWS = new RegExp(`(?<![A-Za-z0-9])[A-Za-z]:[\\\\/]${PLAIN_CHAR}*?\\.${EXT}${END}`, "gi");
var WINDOWS_LINE = new RegExp(`(?<=(?:^|\\b(?:to|at|as|into)\\s+|[:=]\\s*))[A-Za-z]:[\\\\/][^<>:"|?*\\r\\n\`']*?\\.${EXT}(?=[.,;!)]?[ \\t]*$)`, "gim");
var PLAIN = new RegExp(`(?<![\\w.:/\\\\~@%-])${PLAIN_CHAR}*[\\w-]\\.${EXT}${END}`, "gi");
var QUOTED = new RegExp(`[\`"']([^\`"'\\r\\n<>|?*]+?\\.${EXT})[\`"']`, "gi");
var isWindowsPath = (p) => /^[A-Za-z]:[\\/]/.test(p);
var DEVICE = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$|clock\$)$/i;
function isSafeLocalPath(p) {
  if (!p || p.includes("\0")) return false;
  if (/^[\\/]{2}/.test(p)) return false;
  if (p.indexOf(":", isWindowsPath(p) ? 2 : 0) >= 0) return false;
  for (const part of p.split(/[\\/]/)) {
    const name = part.split(".")[0].trim();
    if (DEVICE.test(name)) return false;
  }
  return true;
}
function normalise(p, windows) {
  const sep = windows ? "\\" : "/";
  const s = windows ? p.replace(/\//g, "\\") : p;
  let head = "";
  let rest = s;
  if (windows && /^[A-Za-z]:\\/.test(s)) {
    head = `${s[0].toUpperCase()}:\\`;
    rest = s.slice(3);
  } else if (!windows && s.startsWith("/")) {
    head = "/";
    rest = s.slice(1);
  }
  const parts = [];
  for (const part of rest.split(sep)) {
    if (!part || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return head + parts.join(sep);
}
function normalisePath(p) {
  if (!isSafeLocalPath(p)) return null;
  if (isWindowsPath(p)) return normalise(p, true);
  if (p.startsWith("/") && !p.startsWith("\\")) return normalise(p, false);
  return null;
}
function isInside(p, root) {
  const a = p ? normalisePath(p) : null;
  const r = root ? normalisePath(root) : null;
  if (!a || !r) return false;
  const windows = isWindowsPath(r);
  if (windows !== isWindowsPath(a)) return false;
  const b = r.replace(/[\\/]+$/, "");
  const sep = windows ? "\\" : "/";
  const [x, y] = windows ? [a.toLowerCase(), b.toLowerCase()] : [a, b];
  if (!y) return x.startsWith(sep);
  return x === y || x.startsWith(y + sep);
}

// src/shared/links.ts
var ISSUES_URL = "https://github.com/Samprogrammer143/conversations-app/issues";
function reportProblemUrl(version, system) {
  return `${ISSUES_URL}/new?${new URLSearchParams({ template: "problem.md", title: `Problem in Pigeon ${version} on ${system}` }).toString()}`;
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
function baseName2(p) {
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
  const str4 = (k) => typeof input[k] === "string" ? input[k] : "";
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
      return { label: baseName2(str4("file_path") || str4("notebook_path")), detail: str4("file_path") || str4("notebook_path") || null };
    case "Grep":
      return { label: str4("pattern"), detail: [str4("pattern"), str4("path") && `in ${baseName2(str4("path"))}`].filter(Boolean).join(" ") || null };
    case "Glob":
      return { label: str4("pattern"), detail: str4("pattern") || null };
    case "Bash":
    case "PowerShell":
      return { label: str4("command").split("\n")[0], detail: str4("command") || null };
    case "WebFetch":
      return { label: str4("url").replace(/^https?:\/\//, "").split("/")[0], detail: str4("url") || null };
    case "WebSearch":
      return { label: str4("query"), detail: str4("query") || null };
    case "Agent":
    case "Task":
      return { label: str4("description") || "an agent", detail: str4("description") || str4("prompt").slice(0, 200) || null };
    case "Skill":
      return { label: str4("skill"), detail: str4("skill") || null };
    case GENERATE_IMAGE:
      return { label: "an image", detail: str4("prompt") || null };
    default:
      return { label: name, detail: null };
  }
}

// src/main/chat/agents.ts
var KEEP_ENDED3 = 20;
var HEAD_BYTES = 256 * 1024;
var TAIL_BYTES = 8 * 1024 * 1024;
var MAX_STEPS3 = 500;
var CACHED_LOGS = 8;
var HANDBACK = "SubagentHandback";
var clip2 = (s, n) => s.length > n ? `${s.slice(0, n - 1)}\u2026` : s;
var firstLine2 = (s) => s.trim().split("\n")[0].trim();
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
        this.runs.set(id, { ...r, line: firstLine2(str2(m.summary) || str2(m.description)) || r.line, steps: typeof steps === "number" ? steps : r.steps });
        return true;
      }
      case "task_updated": {
        const patch = m.patch && typeof m.patch === "object" ? m.patch : {};
        if (patch.is_backgrounded === true && this.runs.has(id)) this.background.set(id, true);
        const status = patch.status === "completed" ? "finished" : patch.status === "failed" ? "failed" : patch.status === "killed" ? "stopped" : null;
        if (!status) return false;
        return this.end(id, status, firstLine2(str2(patch.error)) || null, typeof patch.end_time === "number" ? patch.end_time : Date.now());
      }
      case "task_notification": {
        const r = this.runs.get(id);
        if (!r) return false;
        const status = m.status === "completed" ? "finished" : m.status === "failed" ? "failed" : "stopped";
        const report = reportOf(m, status);
        if (report) this.results.set(id, report);
        const steps = usageOf(m).tool_uses;
        const ended = this.end(id, status, status === "failed" ? firstLine2(str2(m.summary)) || null : null, Date.now());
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
    this.runs.set(id, { id, description: clip2(firstLine2(str2(m.description)) || "An agent", 120), type: str2(m.subagent_type) || null, status: "running", line: null, steps: 0, startedAt: Date.now(), endedAt: null });
    const ended = [...this.runs.values()].filter((r) => r.status !== "running");
    for (const r of ended.slice(0, Math.max(0, ended.length - KEEP_ENDED3))) this.forget(r.id);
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
        if (!blocks.some((b) => b.type === "tool_result")) st.brief = clip2(blocks.map((b) => str2(b.text)).join("\n").trim(), 2e4) || null;
      }
      for (const b of blocks) {
        if (b.type !== "tool_result") continue;
        const o = st.open.get(str2(b.tool_use_id));
        if (!o) continue;
        st.open.delete(str2(b.tool_use_id));
        o.step.pending = false;
        o.step.error = b.is_error === true;
        if (o.at !== null && !Number.isNaN(at)) o.step.seconds = Math.max(0, Math.round((at - o.at) / 1e3));
        if (o.step.error && !o.step.what) o.step.what = clip2(firstLine2(textFromToolResult(b.content)), 240);
      }
    } else if (e.type === "assistant") {
      st.started = true;
      for (const b of blocksOf(e.message?.content)) {
        if (b.type === "text" && str2(b.text).trim()) {
          if (!st.handedBack) st.report = clip2(str2(b.text), 2e5);
          continue;
        }
        if (b.type !== "tool_use") continue;
        const name = str2(b.name);
        const input = b.input && typeof b.input === "object" ? b.input : {};
        if (name === HANDBACK) {
          st.report = clip2(str2(input.message), 2e5) || st.report;
          st.handedBack = true;
          continue;
        }
        if (HIDDEN_TOOLS.has(name)) continue;
        if (!st.handedBack) st.report = null;
        const kind = toolKind(name);
        const call = describeCall(name, input);
        const [verb, verbNow] = verbsFor(name, kind, call.server);
        const what = name === "WebFetch" ? str2(input.url).replace(/^https?:\/\//, "") : kind === "mcp" ? call.detail ?? "" : name === call.label ? "" : call.label;
        const step = { id: str2(b.id) || `s${st.total}`, kind, verb, verbNow, what: clip2(firstLine2(what), 240), pending: true, error: false, seconds: null };
        st.steps.push(step);
        st.total++;
        st.open.set(step.id, { step, at: Number.isNaN(at) ? null : at });
        if (st.steps.length > MAX_STEPS3) st.open.delete(st.steps.shift().id);
      }
    }
  }
}
var snapshot = (st) => ({ brief: st.brief, report: st.report, total: st.total, steps: st.steps.map((s) => ({ ...s })) });
function mergeAgentLogs(parts) {
  if (!parts.length) return null;
  const steps = parts.flatMap((p, i) => i < parts.length - 1 ? p.steps.map((s) => ({ ...s, pending: false })) : p.steps);
  return { brief: parts.find((p) => p.brief)?.brief ?? null, report: [...parts].reverse().find((p) => p.report)?.report ?? null, total: parts.reduce((n, p) => n + p.total, 0), steps: steps.slice(-MAX_STEPS3) };
}
var agentLogFile = (transcript, agentId) => path37.join(path37.dirname(transcript), path37.basename(transcript, ".jsonl"), "subagents", `agent-${agentId}.jsonl`);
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
    ({ size, mtimeMs } = await fs33.promises.stat(file4));
  } catch {
    logs.delete(file4);
    return null;
  }
  let c = logs.get(file4);
  if (c && c.size === size && c.mtimeMs === mtimeMs) return snapshot(c.state);
  try {
    const h = await fs33.promises.open(file4, "r");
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
      const fresh2 = Buffer.alloc(size - c.offset);
      const { bytesRead } = await h.read(fresh2, 0, fresh2.length, c.offset);
      c.offset += applyLines(c.state, fresh2.subarray(0, bytesRead));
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

// src/main/chat/refs.ts
import { createHash as createHash3 } from "node:crypto";
import fs34 from "node:fs";
import os21 from "node:os";
import path38 from "node:path";
function refsDir() {
  const account = process.env.CLAUDE_CONFIG_DIR;
  const key = account ? createHash3("sha1").update(account).digest("hex").slice(0, 12) : "main";
  return path38.join(longPath(os21.tmpdir()), "conversations-chats", key);
}
function longPath(p) {
  try {
    return fs34.realpathSync.native(p);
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
var cleanTitle2 = (t) => t.replace(/[<>]/g, "").replace(/\s+/g, " ").trim() || "Untitled chat";
var time = (ts) => ts ? ts.slice(0, 16).replace("T", " ") : null;
function chatAsText(id, title, items, cut3 = false) {
  const head = [`# ${cleanTitle2(title)}`, "", `Chat ${id}, saved as text by the Pigeon app. Tool output is left out; each tool step is one line.`];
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
    cut3 = true;
  }
  if (cut3) head.push("The chat is long: only its latest part is here.");
  return `${head.join("\n")}

${body}`;
}
function prepareRefs(text, self, lookup, dir = refsDir(), now = Date.now()) {
  const ids = refsIn(text, self);
  if (!ids.length) return void 0;
  fs34.mkdirSync(dir, { recursive: true });
  prune(dir, now);
  const lines = [];
  for (const id of ids.slice(0, MAX_REFS)) {
    const chat2 = lookup(id);
    if (!chat2) {
      lines.push(`chat:${id}: not available here (deleted, in another workspace, or not on this computer yet).`);
      continue;
    }
    const file4 = path38.join(dir, `${id}.md`);
    fs34.writeFileSync(file4, chatAsText(id, chat2.title, chat2.items, chat2.cut));
    lines.push(`chat:${id} ("${cleanTitle2(chat2.title)}"): ${file4}`);
  }
  if (ids.length > MAX_REFS) lines.push(`(Only the first ${MAX_REFS} chats linked were saved.)`);
  return [
    NOTE_HEAD,
    "The Pigeon app saved each as text, as of this message, at the path below. Read the file when it helps answer; for a long one, search it or read the end first.",
    ...lines,
    "</referenced-chats>"
  ].join("\n");
}
function prune(dir, now) {
  try {
    for (const name of fs34.readdirSync(dir)) {
      const p = path38.join(dir, name);
      try {
        if (now - fs34.statSync(p).mtimeMs > KEEP_MS2) fs34.rmSync(p, { force: true });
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
  if (name === START_TOOL_NAME) return s("model") ? `Waiting for ${knownLabel(s("model"))}` : "Starting an agent";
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
  "You are running inside Pigeon, a desktop app for Claude Code chats. The user talks to you in the app's chat window, not a terminal.",
  "In this app, typing /mcp in the chat opens a panel for this session's MCP servers: Sign in (it opens the server's sign-in page in the user's browser; for a claude.ai connector, its page on claude.ai), Reconnect, Turn on or off, and each server's tools. What the user does there applies to this session straight away.",
  "So when an MCP server needs a sign-in or has failed to connect, tell the user to type /mcp in this chat and use Sign in or Reconnect there; afterwards, search for its tools again. Never send them to a terminal or 'Open in CLI' for it: a terminal starts a separate copy of this chat, so a server connected there stays unavailable here.",
  "If you are told this session is non-interactive and that a sign-in needs /mcp in an interactive session, that means the terminal. Here, the /mcp panel does it.",
  "To hand work to another model (Claude, OpenAI or Gemini), use the start_agent tool.",
  "Images you create or save as files in this chat are shown to the user in the chat: say where you saved them."
].join("\n");
function systemPrompt(resuming) {
  return { type: "preset", preset: "claude_code", append: IN_APP_NOTE, snapshot: !resuming };
}
var SIGN_IN_WAIT_MS = 10 * 60 * 1e3;
function readQuestions(input) {
  const str4 = (v, max) => typeof v === "string" ? v.trim().slice(0, max) : "";
  const list = Array.isArray(input.questions) ? input.questions : [];
  const out = [];
  for (const q of list.slice(0, 4)) {
    const question = typeof q?.question === "string" && q.question.trim() && q.question.length <= 8e3 ? q.question : "";
    if (!question || out.some((x) => x.question === question)) continue;
    const options = (Array.isArray(q.options) ? q.options : []).slice(0, 8).map((o) => ({ label: str4(o?.label, 200), description: str4(o?.description, 600), preview: str4(o?.preview, 4e3) || null })).filter((o) => o.label);
    out.push({ question, header: str4(q.header, 40), multiSelect: q.multiSelect === true, options });
  }
  return out.length ? out : null;
}
var ChatSession = class extends EventEmitter10 {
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
    return this.agentRuns.running > 0 || (this.agentLink?.running() ?? 0) > 0;
  }
  /**
   * Claude Code said the plan's usage limit refused this turn (rate_limit_event "rejected", with
   * no extra usage to fall back on): the turn's error is then the plan's limit, not a passing 429.
   */
  planLimit = null;
  /** This chat's key with the built-in browser (its tab, its tool server address). */
  browserLink = null;
  /** Agents this chat started on other models (start_agent). */
  agentLink = null;
  /** A card for an agent was shown while no turn ran: answering it leaves the chat idle. */
  idleAsk = false;
  /** Every agent the chat has: Claude Code's own, and the ones it started on other models. */
  allAgents() {
    return [...this.agentRuns.list(), ...this.agentLink?.list() ?? []];
  }
  /** The chat's place with the start_agent tool (made once, for the chat's life). */
  agentHost() {
    if (this.agentLink) return this.agentLink;
    this.agentLink = registerAgentHost(
      () => this.ended ? null : {
        conversationId: this.id,
        cwd: this.cwd,
        machine: this.opts.machine,
        callerName: "Claude",
        mode: this.status.permissionMode === "bypassPermissions" ? "auto" : this.status.permissionMode,
        confirm: (request, signal) => this.confirmAgent(request, signal),
        transcript: () => this.id ? path39.join(projectsDir(), encodeCwd(this.cwd), `${this.id}.jsonl`) : null
      }
    );
    this.agentLink.onChange(() => this.set({ agents: this.allAgents() }));
    return this.agentLink;
  }
  set(patch) {
    const was = this.busy;
    this.status = { ...this.status, ...patch, conversationId: this.id ?? "" };
    if (!was && this.busy && !this.stopping && !this.stopped) this.browserLink?.resume();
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
    const env = { ...process.env, ...chatKeys(), CLAUDE_SYNC_INCLUDE_HEADLESS: "1", CLAUDE_SYNC_IN_APP: "1" };
    delete env.ELECTRON_RUN_AS_NODE;
    try {
      fs35.mkdirSync(refsDir(), { recursive: true });
    } catch {
    }
    if (!this.browserLink?.url) {
      this.browserLink?.release();
      this.browserLink = registerChat(() => this.busy && !this.ended && !this.stopping ? {
        model: this.status.model ?? this.opts.model ?? "",
        conversationId: this.id,
        auto: this.status.permissionMode === "auto" || this.status.permissionMode === "bypassPermissions",
        // The mode now (it can change mid-chat): the browser asks, reads only or acts by it.
        mode: this.status.permissionMode === "auto" || this.status.permissionMode === "bypassPermissions" ? "auto" : this.status.permissionMode === "acceptEdits" || this.status.permissionMode === "plan" ? this.status.permissionMode : "default",
        confirm: (request, signal) => this.confirmBrowser(request, signal)
      } : null);
    }
    const browserTools = this.browserLink.url;
    const agentTools2 = this.agentHost().url;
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
        // Web servers shared with Codex go through the app's hub (one sign-in for both, Figma C9):
        // under their own names, so they replace the same servers from Claude's settings.
        mcpServers: {
          ...Object.fromEntries(Object.entries(hubServers(this.cwd)).map(([name, url]) => [name, { type: "http", url }])),
          ...browserTools ? { [BROWSER_SERVER]: { type: "http", url: browserTools } } : {},
          // Pigeon's start_agent tool: another model, Claude's or OpenAI's, as an agent.
          ...agentTools2 ? { [AGENTS_SERVER]: { type: "http", url: agentTools2 } } : {}
        },
        ...browserForModels().chromeForClaude ? { extraArgs: { chrome: null } } : {},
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
    const uuid = randomUUID9();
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
        this.browserLink?.resume();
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
    this.browserLink?.resume();
    this.idleAsk = false;
    this.used = true;
    const uuid = randomUUID9();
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
    this.browserLink?.release();
    this.clearStream();
    const lostRecords = this.followUps.filter((f) => "shell" in f).length;
    if (lostRecords) log("chat", `session ${this.id} ended with ${lostRecords} command record(s) not yet written`);
    const unread = [...[...this.sentAhead.values()].filter((m) => !m.read), ...this.followUps.filter((f) => !("shell" in f))].map(({ text, attachments }) => ({ text, attachments }));
    this.sentAhead.clear();
    this.followUps = [];
    for (const p of this.pending.values()) p.resolve({ behavior: "deny", message: "The session ended." });
    this.pending.clear();
    this.agentRuns.stopAll();
    this.agentLink?.release();
    const agents = this.allAgents();
    if (err) {
      log("chat", `session ${this.id} ended with an error: ${err.message}`);
      this.set({ agents, state: "error", activity: null, permission: null, streamingText: "", queued: [], error: { ...errorFor(err.message), title: isAuthError2(err.message) ? "Claude Code's sign-in has expired" : "Claude Code stopped" } });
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
          this.set({ agents: this.allAgents() });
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
            if (this.agentRuns.dropEnded()) this.set({ agents: this.allAgents() });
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
        this.browserLink?.cancel();
        this.quietResults = Math.max(0, this.quietResults - this.mergeable);
        this.mergeable = 0;
        this.clearStream();
        if (this.agentRuns.turnEnded()) this.set({ agents: this.allAgents() });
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
    if (this.browserLink?.url && toolName.startsWith(`mcp__${BROWSER_SERVER}__`))
      return Promise.resolve({ behavior: "allow", updatedInput: input });
    if (this.agentLink?.url && toolName.startsWith(`mcp__${AGENTS_SERVER}__`)) return Promise.resolve({ behavior: "allow", updatedInput: input });
    const requestId = o.toolUseID || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const questions = toolName === "AskUserQuestion" ? readQuestions(input) : null;
    if (toolName === "AskUserQuestion" && !questions) {
      log("chat", "AskUserQuestion with no question the app can show");
      return Promise.resolve({ behavior: "deny", message: "The Pigeon app couldn't show these questions. Ask them in plain text instead.", decisionClassification: "user_reject" });
    }
    if (questions) {
      const request2 = {
        requestId,
        conversationId: this.id ?? "",
        toolName,
        title: questions.length === 1 ? "Claude has a question" : `Claude has ${questions.length} questions`,
        context: [`in ${path39.basename(this.cwd)}`, this.opts.machine].join("  \xB7  "),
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
    const verdict = classifyTool(toolName, input, this.cwd, { exists: (p) => fs35.existsSync(p) });
    const destructive = verdict.destructive || !!o.defaultToNo;
    const folder = path39.basename(this.cwd);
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
  confirmBrowser(approval, signal) {
    if (signal.aborted || this.ended || this.status.permissionMode === "plan") return Promise.resolve(false);
    const requestId = randomUUID9();
    const request = {
      ...approval,
      requestId,
      conversationId: this.id ?? "",
      toolName: "Browser",
      title: "Allow Claude to " + approval.title[0].toLowerCase() + approval.title.slice(1),
      context: ["Browser", `in ${path39.basename(this.cwd)}`, this.opts.machine].join("  \xB7  "),
      consequence: approval.why ?? "Claude acts in this workspace's browser.",
      destructive: false,
      allowAlways: false,
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    return new Promise((resolve) => {
      const cancel = () => this.respond(requestId, "deny", true);
      this.pending.set(requestId, {
        request,
        input: {},
        suggestions: [],
        resolve: (result) => {
          signal.removeEventListener("abort", cancel);
          resolve(result.behavior === "allow" && !signal.aborted);
        }
      });
      this.permissionQueue.push(requestId);
      signal.addEventListener("abort", cancel, { once: true });
      this.showNextPermission();
    });
  }
  /** A card for an agent this chat started (or one of its steps), shown like any other request. */
  confirmAgent(approval, signal) {
    if (signal.aborted || this.ended) return Promise.resolve("deny");
    const requestId = randomUUID9();
    const request = { ...approval, requestId, conversationId: this.id ?? "", createdAt: (/* @__PURE__ */ new Date()).toISOString() };
    if (!this.busy) this.idleAsk = true;
    return new Promise((resolve) => {
      const cancel = () => this.respond(requestId, "deny", true);
      this.pending.set(requestId, {
        request,
        input: {},
        suggestions: [],
        resolve: (result) => {
          signal.removeEventListener("abort", cancel);
          resolve(signal.aborted || result.behavior !== "allow" ? "deny" : result.decisionClassification === "user_permanent" ? "allow-always" : "allow");
        }
      });
      this.permissionQueue.push(requestId);
      signal.addEventListener("abort", cancel, { once: true });
      this.showNextPermission();
    });
  }
  showNextPermission() {
    const next = this.permissionQueue.find((id) => this.pending.has(id));
    const p = next ? this.pending.get(next) : null;
    const after = this.idleAsk ? "idle" : "running-tool";
    if (!p) this.idleAsk = false;
    this.set({ permission: p?.request ?? null, state: p ? "waiting-approval" : this.status.state === "waiting-approval" ? after : this.status.state });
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
      p.resolve({ behavior: "deny", message: aborted ? "Cancelled." : "The user chose not to answer in the Pigeon app. Carry on with your best judgement, or ask in plain text.", decisionClassification: "user_reject" });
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
    if (decision === "deny") p.resolve({ behavior: "deny", message: aborted ? "Cancelled." : "The user denied this in the Pigeon app.", decisionClassification: "user_reject" });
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
    this.browserLink?.cancel();
    this.agentLink?.stopAll();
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
  /** What one of the agents this chat started on another model was asked, has done and said. */
  agentDetail(agentId) {
    return isStartedAgent(agentId) ? agentDetail(agentId) : null;
  }
  /** Stops one agent; Claude and the others carry on. */
  async stopAgent(agentId) {
    if (this.agentLink?.stop(agentId)) return true;
    try {
      await this.q?.stopTask(agentId);
      return !!this.q;
    } catch (e) {
      const msg = e.message;
      log("chat", `stopping an agent failed: ${msg}`);
      if (/no (such )?task|not found|unknown task/i.test(msg) && this.agentRuns.forceStop(agentId)) {
        this.set({ agents: this.allAgents() });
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
    if (mode === "plan") this.browserLink?.cancel();
    try {
      await this.q?.setPermissionMode(mode);
      this.set({ permissionMode: mode });
      this.agentLink?.modeChanged(mode);
    } catch (e) {
      log("chat", `setPermissionMode failed: ${e.message}`);
    }
    if (mode === "plan" && this.busy && !this.stopping && !this.stopped) this.browserLink?.resume();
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
      return toChoices3(await this.q?.supportedModels() ?? []);
    } catch {
      return [];
    }
  }
  close() {
    if (this.ended) return;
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
var isAuthError2 = (msg) => (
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
  if (isAuthError2(msg)) return { title: "Claude Code's sign-in has expired", body: "Sign in again (or type /login), then press Retry. The conversation is saved up to here.", kind: "auth" };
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
import fs36 from "node:fs";
import os22 from "node:os";
import path40 from "node:path";
import { spawn as spawn11 } from "node:child_process";
var MAX_OUTPUT = 3e4;
var TIME_LIMIT_MS = 10 * 6e4;
var exists2 = (p) => {
  try {
    return !!p && fs36.statSync(p).isFile();
  } catch {
    return false;
  }
};
function findShell(env = process.env, platform = process.platform) {
  if (platform !== "win32") {
    const sh = env.SHELL && exists2(env.SHELL) ? env.SHELL : "/bin/bash";
    return { file: sh, args: (c) => ["-c", c], name: "sh" };
  }
  const candidates = [];
  if (env.CLAUDE_CODE_GIT_BASH_PATH) candidates.push(env.CLAUDE_CODE_GIT_BASH_PATH);
  for (const dir of (env.PATH ?? env.Path ?? "").split(path40.delimiter)) {
    if (!dir) continue;
    if (exists2(path40.join(dir, "git.exe"))) {
      candidates.push(path40.join(dir, "..", "bin", "bash.exe"), path40.join(dir, "bash.exe"));
    }
  }
  for (const root of [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA && path40.join(env.LOCALAPPDATA, "Programs")]) {
    if (root) candidates.push(path40.join(root, "Git", "bin", "bash.exe"));
  }
  const bash = candidates.map((c) => path40.resolve(c)).find(exists2);
  if (bash) return { file: bash, args: (c) => ["-c", c], name: "bash" };
  const ps = path40.join(env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  if (exists2(ps)) return { file: ps, args: (c) => ["-NoProfile", "-NonInteractive", "-Command", c], name: "powershell" };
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
  if (r.stopped === "you") stderr += `${stderr && !stderr.endsWith("\n") ? "\n" : ""}Stopped in the Pigeon app.`;
  if (r.stopped === "timeout") stderr += `${stderr && !stderr.endsWith("\n") ? "\n" : ""}Stopped after ${TIME_LIMIT_MS / 6e4} minutes.`;
  return [`<bash-input>${escapeXml(command)}</bash-input>`, `<bash-stdout>${escapeXml(clipOutput(r.stdout))}</bash-stdout><bash-stderr>${escapeXml(clipOutput(stderr))}</bash-stderr>`];
}
function runQuietly(file4, args) {
  return new Promise((resolve) => {
    try {
      const p = spawn11(file4, args, { windowsHide: true, stdio: "ignore" });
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
    msysPid = bashGroup ? fs36.readFileSync(bashGroup.pidFile, "utf8").trim() : "";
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
  const bashGroup = shell3.name === "bash" && process.platform === "win32" ? { bash: shell3.file, pidFile: path40.join(os22.tmpdir(), `conversations-shell-${process.pid}-${crypto2.randomUUID()}.pid`) } : null;
  let args = shell3.args(command);
  if (bashGroup) {
    env.CONVERSATIONS_SHELL_COMMAND = command;
    const pidPath = bashGroup.pidFile.replace(/\\/g, "/").replace(/'/g, `'\\''`);
    args = ["-c", `echo $$ > '${pidPath}'; eval "$CONVERSATIONS_SHELL_COMMAND"`];
  }
  try {
    child = spawn11(shell3.file, args, { cwd, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32" });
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
      if (bashGroup) setTimeout(() => fs36.rm(bashGroup.pidFile, { force: true }, () => {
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
function sweepPidFiles(dir = os22.tmpdir(), olderThanMs = 6e4) {
  try {
    for (const name of fs36.readdirSync(dir)) {
      if (!/^conversations-shell-\d+-[0-9a-f-]{36}\.pid$/.test(name)) continue;
      const f = path40.join(dir, name);
      try {
        if (Date.now() - fs36.statSync(f).mtimeMs > olderThanMs) fs36.rmSync(f, { force: true });
      } catch {
      }
    }
  } catch {
  }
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
var ChatManager = class extends EventEmitter11 {
  constructor(deps) {
    super();
    this.deps = deps;
    this.reaper = setInterval(() => {
      for (const [id, s] of this.sessions) {
        const quiet = Date.now() - s.lastActivity;
        if (!s.busy && !s.goalActive && (!s.agentsRunning || quiet > AGENT_SILENCE_MS) && quiet > (s.used === false ? UNUSED_CLOSE_MS : IDLE_CLOSE_MS)) {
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
    const refuse2 = () => {
      if (this.shells.has(key)) return SHELL_BUSY;
      if (id && this.starting.has(id)) return STILL_STARTING;
      if (id && this.isRunning(id)) return SHELL_WHILE_WORKING;
      if (!id && (this.draftsIn(args.cwd).length || this.draftShellIn(args.cwd))) return NEW_CHAT_STARTING;
      return null;
    };
    const early = refuse2();
    if (early) return { ok: false, err: early };
    if (id && await this.openInTerminal(id)) return { ok: false, err: OPEN_IN_TERMINAL };
    const late = refuse2();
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
  /** Whether Codex answers this chat: the open session's engine, otherwise the model it would start on. */
  isCodex(id, model) {
    const s = id ? this.sessions.get(id) : void 0;
    return s ? engineOf(s) === "codex" : engineFor(model) === "codex";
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
  async settledStatus(s, fresh2, waitMs = 1e4) {
    let list = await s.mcpStatus();
    const t0 = Date.now();
    while (fresh2 && list.some((x) => x.status === "pending") && Date.now() - t0 < waitMs && s.alive) {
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
  /** A server signed in to (or out of) through the app's hub: every open chat connects to it again. */
  async reconnectEverywhere(name) {
    for (const s of this.sessions.values()) if (s.alive && s.mcpReconnect) await s.mcpReconnect(name).catch(() => {
    });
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
      const mtime = fs37.statSync(p).mtimeMs;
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
      log("chat", `${id} switches to ${ENGINE_NAME[engineFor(args.model)]} (${args.model})`);
    }
    if (this.sessions.get(id)?.alive) {
      if (await this.openInTerminal(id)) return { ok: false, err: OPEN_IN_TERMINAL };
      const s = this.sessions.get(id);
      if (s?.alive) {
        s.persistNext?.(args.persistent ? args.persistent.budget : null);
        s.send(args.text, args.attachments ?? [], args.context);
        this.emit("owned", id, s.cwd);
        return { ok: true, conversationId: id };
      }
    }
    return this.resume(id, args, claudePath);
  }
  /**
   * Switching to another company's model with a handoff (part of the start, after the sync): the
   * model that answered last writes the brief, which goes into the transcript as a summary point;
   * the new model starts from it. Stop calls it off; when it can't be written (or takes over three
   * minutes), the switch goes ahead with the whole chat, and says so.
   */
  async handOff(id, args, cwd, start) {
    const resumed = path41.join(projectsDir(), encodeCwd(cwd), `${id}.jsonl`);
    const file4 = fs37.existsSync(resumed) ? resumed : this.deps.localTranscript(id);
    if (!this.deps.writeHandoff || !file4 || !fs37.existsSync(file4)) return;
    const tail = readForHandover(file4);
    const from = lastReplyModel(tail);
    if (!from || engineFor(from) === engineFor(args.model)) return;
    const at = lastBoundary(tail);
    if (at > 0 && tail[at - 1].pigeonHandoff && !tail.slice(at).some((e) => !e.isSidechain && e.type === "assistant")) return;
    const label = (m) => this.deps.modelLabel?.(m) ?? m;
    const toLabel = label(args.model);
    start.status = { ...start.status, activity: `${label(from)} is writing a handoff for ${toLabel}` };
    this.emit("status", start.status);
    const abort = new AbortController();
    start.abort = abort;
    const timer = setTimeout(() => abort.abort(), 3 * 6e4);
    try {
      const r = await this.deps.writeHandoff({ model: from, conversationId: id, cwd, machine: this.deps.machine(), transcript: file4, signal: abort.signal });
      if (start.cancelled) return;
      if (!r.brief) {
        log("chat", `${id}: handoff from ${from} failed (${r.err}); switching with the whole chat`);
        this.emit("handoff-failed", id, `${r.label} couldn't write the handoff (${abort.signal.aborted ? "it took too long" : r.err ?? "no reply"}), so ${toLabel} reads the whole chat instead.`);
        return;
      }
      const add = handoffEntries(readForHandover(file4), r.brief, { model: from, label: r.label }, { model: args.model, label: toLabel });
      if (!add.length) return;
      const fd = fs37.openSync(file4, "r");
      const last2 = Buffer.alloc(1);
      let cut3 = false;
      try {
        const { size } = fs37.fstatSync(fd);
        cut3 = size > 0 && fs37.readSync(fd, last2, 0, 1, size - 1) === 1 && last2[0] !== 10;
      } finally {
        fs37.closeSync(fd);
      }
      if (cut3) fs37.appendFileSync(file4, "\n");
      appendEntries(file4, add);
      this.ownWrites.set(id, Date.now());
      log("chat", `${id}: ${from} wrote a handoff for ${args.model} (${r.brief.length} characters)`);
    } catch (e) {
      log("chat", `${id}: handoff failed: ${e.message}`);
      this.emit("handoff-failed", id, `The handoff couldn't be written, so ${toLabel} reads the whole chat instead.`);
    } finally {
      clearTimeout(timer);
      start.abort = void 0;
      start.status = { ...start.status, activity: null };
    }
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
      if (args.handoff && !args.idle && !args.shell && args.model) await this.handOff(id, args, cwd, start);
      if (start.cancelled) return { ok: false, err: STOPPED_BEFORE_START };
      if (await this.openInTerminal(id)) return { ok: false, err: OPEN_IN_TERMINAL };
      if (start.cancelled) return { ok: false, err: STOPPED_BEFORE_START };
      if (engineFor(args.model) === "claude" && !args.idle && !args.shell) this.fitForClaude(id, cwd);
      const s = this.create({ resume: id, cwd, claudePath, machine: this.deps.machine(), model: args.model ?? null, permissionMode: args.permissionMode ?? "default", effort: args.effort ?? null });
      this.attach(s);
      this.sessions.set(id, s);
      this.starting.delete(id);
      if (args.shell && s.startShell) s.startShell(args.shell);
      else if (args.idle) s.startIdle?.();
      else {
        s.persistNext?.(args.persistent ? args.persistent.budget : null);
        s.start(args.text, args.attachments ?? [], args.context);
      }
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
  /**
   * Before Claude Code resumes a chat that went on with Codex: when what it would read is more
   * than fits, the app writes the summary it would otherwise thrash over (codex/history.ts).
   */
  fitForClaude(id, cwd) {
    const resumed = path41.join(projectsDir(), encodeCwd(cwd), `${id}.jsonl`);
    const file4 = fs37.existsSync(resumed) ? resumed : this.deps.localTranscript(id);
    if (!file4 || !lastReplyIsCodex(file4)) return;
    try {
      const add = claudeHandover(readForHandover(file4));
      if (!add.length) return;
      const fd = fs37.openSync(file4, "r");
      const end = Buffer.alloc(1);
      try {
        const size = fs37.fstatSync(fd).size;
        if (size) fs37.readSync(fd, end, 0, 1, size - 1);
      } finally {
        fs37.closeSync(fd);
      }
      if (end[0] && end[0] !== 10) fs37.appendFileSync(file4, "\n");
      appendEntries(file4, add);
      this.ownWrites.set(id, Date.now());
      log("chat", `${id}: Codex's part was too long for Claude to read whole: summarised before Claude takes over`);
    } catch (e) {
      log("chat", `could not summarise ${id} for Claude: ${e.message}`);
    }
  }
  async startNew(args, claudePath) {
    if (this.draftsIn(args.cwd).length || !args.shell && this.draftShellIn(args.cwd)) return { ok: false, err: NEW_CHAT_STARTING };
    const draftId = `draft:${++this.draftSeq}`;
    const s = this.create({ cwd: args.cwd, claudePath, machine: this.deps.machine(), model: args.model ?? null, permissionMode: args.permissionMode ?? "default", effort: args.effort ?? null });
    this.drafts.set(draftId, { session: s, cwd: args.cwd });
    this.attach(s);
    if (args.shell && s.startShell) s.startShell(args.shell);
    else {
      s.persistNext?.(args.persistent ? args.persistent.budget : null);
      s.start(args.text, args.attachments ?? [], args.context);
    }
    const id = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 6e4);
      s.once("created", (newId3) => {
        clearTimeout(timer);
        resolve(newId3);
      });
      s.once("ended", () => {
        clearTimeout(timer);
        resolve(s.id);
      });
    });
    this.drafts.delete(draftId);
    if (!id || !s.alive) {
      s.close();
      return { ok: false, err: s.status.error?.body ?? `${ENGINE_NAME[engineFor(args.model)]} didn't start` };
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
    if (engineFor(opts.model) === "codex") return new CodexChatSession({ ...opts, transcript: opts.resume ? this.deps.localTranscript(opts.resume) ?? path41.join(projectsDir(), encodeCwd(opts.cwd), `${opts.resume}.jsonl`) : void 0 });
    if (engineFor(opts.model) === "agy") return new AgyChatSession({ ...opts, transcript: opts.resume ? this.deps.localTranscript(opts.resume) ?? path41.join(projectsDir(), encodeCwd(opts.cwd), `${opts.resume}.jsonl`) : void 0 });
    return new ChatSession(opts);
  }
  /** When each session's Claude Code started, and in what order (`seq`): the latest runs the newest installed. */
  startedAt = /* @__PURE__ */ new WeakMap();
  starts = 0;
  attach(s) {
    this.startedAt.set(s, { at: Date.now(), seq: ++this.starts });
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
    start.abort?.abort();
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
    if (isStartedAgent(agentId)) return agentDetail(agentId);
    const s = this.sessions.get(id) ?? this.closed.get(id);
    const own = s?.agentDetail?.(agentId);
    if (own) return own;
    const parts = [];
    for (const x of [...s?.pastIds ?? [], id]) {
      for (const t of [this.deps.localTranscript(x), s ? path41.join(projectsDir(), encodeCwd(s.cwd), `${x}.jsonl`) : null]) {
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
    if (stopAgentById(agentId)) return true;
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
  /** Pause, resume or clear a chat's goal (Persistent mode). */
  async goalAction(id, action) {
    await this.sessions.get(id)?.goalAction?.(action);
  }
  async setPermissionMode(id, mode) {
    await this.sessions.get(id)?.setPermissionMode(mode);
  }
  /** A live session's list when there is one; otherwise the list kept on disk (refreshed in the background). */
  async models() {
    let claude = [];
    const installed = claudeInstalledAt(this.deps.claudePath());
    const live2 = [...this.sessions.values()].filter((s) => engineOf(s) === "claude" && (this.startedAt.get(s)?.at ?? 0) >= installed).sort((a, b) => (this.startedAt.get(b)?.seq ?? 0) - (this.startedAt.get(a)?.seq ?? 0));
    for (const s of live2) {
      const list = await Promise.race([s.models(), new Promise((r) => setTimeout(() => r([]), 3e3))]);
      if (list.length) {
        remember(list);
        claude = list;
        break;
      }
    }
    if (!claude.length) claude = knownModels(this.deps.claudePath());
    const kept = knownCodexModels();
    const codex = kept.length ? kept : await Promise.race([codexModels(), new Promise((r) => setTimeout(() => r([]), 4e3))]);
    const keptAgy = knownAgyModels();
    const gemini = keptAgy.length ? keptAgy : await Promise.race([agyModels(), new Promise((r) => setTimeout(() => r([]), 4e3))]);
    return [...claude.map((m) => ({ ...m, company: m.company ?? "Anthropic" })), ...codex, ...gemini];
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
  return isCodexModel(model) ? "codex" : isAgyModel(model) ? "agy" : "claude";
}
var engineOf = (s) => s.engine ?? "claude";
var ENGINE_NAME = { codex: "Codex", agy: "Antigravity", claude: "Claude Code" };
async function waitQuiet(file4, quietMs = 500, capMs = 1e4) {
  const look = () => {
    try {
      const st = fs37.statSync(file4);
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
import fs38 from "node:fs";
import os23 from "node:os";
import path42 from "node:path";
var file3 = () => path42.join(appDataDir(), "usage.json");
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
function lastUsage2() {
  if (last === void 0) {
    try {
      const saved = JSON.parse(fs38.readFileSync(file3(), "utf8"));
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
  if (!claudePath || Date.now() - lastAskAt < minGapMs) return Promise.resolve(lastUsage2());
  lastAskAt = Date.now();
  inflight = (async () => {
    const env = { ...process.env, CLAUDE_SYNC_DISABLE: "1" };
    delete env.ELECTRON_RUN_AS_NODE;
    const q = query({ prompt: nothing3(), options: { cwd: os23.homedir(), pathToClaudeCodeExecutable: claudePath, settingSources: [], env } });
    const timer = setTimeout(() => q.close(), 3e4);
    try {
      const qq = q;
      const ask = qq.usage ?? qq.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET;
      if (typeof ask !== "function") {
        log("chat", "usage: this Claude Code has no usage call");
        return lastUsage2();
      }
      const raw = await ask.call(q, { skipBehaviors: true });
      const kept = lastUsage2();
      if (!toPlanUsage(raw) && kept && kept.meters.some((m) => m.resetsAt && Date.parse(m.resetsAt) > Date.now())) {
        log("chat", "usage: no limits in this answer; keeping the last numbers");
        return lastUsage2();
      }
      const next = toPlanUsage(raw);
      const words = (u) => u ? u.meters.map((m) => `${m.key} ${m.percent}%`).join(", ") : "no plan limits";
      if (words(next) !== words(lastUsage2())) log("chat", `usage: ${words(next)}`);
      last = next;
      try {
        if (next) fs38.writeFileSync(file3(), JSON.stringify(next));
        else fs38.rmSync(file3(), { force: true });
      } catch {
      }
      return next;
    } catch (e) {
      log("chat", `usage: ${e.message}`);
      if (/binary not found/i.test(e.message)) void refreshClaude(true);
      return lastUsage2();
    } finally {
      clearTimeout(timer);
      q.close();
      inflight = null;
    }
  })();
  return inflight;
}

// src/main/composer-state.ts
import fs39 from "node:fs";
import path43 from "node:path";
var MAX_KEYS = 400;
var MAX_DRAFT = 1e5;
var RESERVED2 = /* @__PURE__ */ new Set(["__proto__", "constructor", "prototype"]);
var isComposerKey = (k) => typeof k === "string" && k.length > 0 && k.length <= 600 && !/[\u0000-\u001f]/.test(k) && !RESERVED2.has(k);
function cleanPrefs(v) {
  if (!v || typeof v !== "object") return null;
  const o = v;
  const out = {};
  if (isModelName(o.model)) out.model = o.model;
  if (isEffort(o.effort)) out.effort = o.effort;
  if (isPermissionMode(o.mode)) out.mode = o.mode;
  if (o.alert === true) out.alert = true;
  if (o.ownCopy === true) out.ownCopy = true;
  if (o.persistent === true) out.persistent = true;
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
  constructor(file4 = path43.join(appDataDir(), "composer.json")) {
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
        const raw = JSON.parse(fs39.readFileSync(this.file, "utf8"));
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
      fs39.mkdirSync(path43.dirname(this.file), { recursive: true });
      fs39.writeFileSync(tmp, JSON.stringify(this.state));
      fs39.renameSync(tmp, this.file);
    } catch (e) {
      log("app", `could not save the composer's drafts: ${e.message}`);
      try {
        fs39.rmSync(tmp, { force: true });
      } catch {
      }
    }
  }
};

// src/main/chat/notify.ts
import path44 from "node:path";
import { app as app3, Notification } from "electron";
var PROTOCOL = isStore() ? "pigeon" : "conversations";
var xmlEscape = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function registerProtocol() {
  if (isStore()) return;
  if (app3.isPackaged) app3.setAsDefaultProtocolClient(PROTOCOL);
  else if (process.env.CONVERSATIONS_REGISTER_PROTOCOL === "1") app3.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [path44.resolve(process.argv[1] ?? ".")]);
}
function parseProtocolArgs(argv) {
  const url = argv.find((a) => a.startsWith(`${PROTOCOL}://`));
  if (!url) return null;
  const m = url.slice(PROTOCOL.length).match(/^:\/\/(review|deny)\/([^/?#]+)/);
  return m ? { action: m[1], requestId: decodeURIComponent(m[2]) } : null;
}
var shown = /* @__PURE__ */ new Map();
function notifyApproval(p, conversationTitle, onClick, workspace = "main", onDeny, onFailed) {
  if (shown.has(p.requestId) || !Notification.isSupported()) return;
  const id = `${encodeURIComponent(p.requestId)}?ws=${encodeURIComponent(workspace)}`;
  const what = p.body ? ` (${p.body.split("\n")[0].slice(0, 80)})` : "";
  const asking3 = !!p.questions;
  const heading = asking3 ? "Claude has a question" : "Claude needs your approval";
  const body = asking3 ? `\u201C${conversationTitle}\u201D: ${p.body?.split("\n")[0].slice(0, 120) ?? "Claude is asking you something"}` : `\u201C${conversationTitle}\u201D is waiting for you${what}.`;
  const n = new Notification({
    title: heading,
    body,
    silent: false,
    toastXml: process.platform === "win32" ? `<toast launch="${PROTOCOL}://review/${id}" activationType="protocol">
  <visual><binding template="ToastGeneric"><text>${heading}</text><text>${xmlEscape(body)}</text></binding></visual>
  <actions>
    <action content="${asking3 ? "Answer" : "Review"}" activationType="protocol" arguments="${PROTOCOL}://review/${id}"/>
    ${asking3 ? "" : `<action content="Deny" activationType="protocol" arguments="${PROTOCOL}://deny/${id}"/>`}
  </actions>
</toast>` : void 0,
    // A Mac's buttons are the notification's own (it shows them as an alert: see
    // NSUserNotificationAlertStyle in package.json); a click on the rest opens the review.
    ...process.platform === "darwin" && !asking3 && onDeny ? { actions: [{ type: "button", text: "Deny" }], closeButtonText: "Later" } : {}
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
var norm2 = (v) => JSON.stringify(v === void 0 || v === false || Array.isArray(v) && !v.length ? null : v);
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
      for (const f of Object.keys(p)) if (norm2(p[f]) === norm2(s[f])) delete p[f];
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
import fs40 from "node:fs";
import path45 from "node:path";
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
  fs40.mkdirSync(root, { recursive: true });
  const body = JSON.stringify({ pid, stage, at: (/* @__PURE__ */ new Date()).toISOString() });
  for (const name of [ownMark(pid), RUNNING_MARK]) {
    const tmp = path45.join(root, `${name}.${pid}.tmp`);
    fs40.writeFileSync(tmp, body);
    fs40.renameSync(tmp, path45.join(root, name));
  }
}
var markerNames = (root) => {
  try {
    return fs40.readdirSync(root).filter((f) => f === RUNNING_MARK || /^running-\d+\.json$/.test(f));
  } catch {
    return [];
  }
};
var readMarker = (root, f) => {
  try {
    const m = JSON.parse(fs40.readFileSync(path45.join(root, f), "utf8"));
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
    names = fs40.readdirSync(root).filter((d) => {
      try {
        return fs40.statSync(path45.join(root, d)).isDirectory();
      } catch {
        return false;
      }
    });
  } catch {
    return [];
  }
  const keep = /* @__PURE__ */ new Set([path45.basename(inUse)]);
  for (const mark of readRunningMarks(root, alive)) keep.add(path45.basename(mark.stage));
  for (const k of keepAlso) keep.add(path45.basename(k));
  const older = names.filter((d) => !keep.has(d) && !d.endsWith(".tmp")).map((d) => ({ d, t: fs40.statSync(path45.join(root, d)).mtimeMs })).sort((a, b) => b.t - a.t);
  return older.slice(1).map((o) => path45.join(root, o.d));
}
function cleanStages(root, inUse, alive = processAlive2, keepAlso = []) {
  const gone = [];
  for (const f of markerNames(root)) {
    const m = readMarker(root, f);
    if (f !== RUNNING_MARK && (!m || !alive(m.pid))) fs40.rmSync(path45.join(root, f), { force: true });
  }
  for (const p of stagesToRemove(root, inUse, alive, keepAlso)) {
    try {
      fs40.rmSync(p, { recursive: true, force: true });
      gone.push(p);
    } catch {
    }
  }
  return gone;
}

// src/main/inline-images.ts
import { createHash as createHash4 } from "node:crypto";
import fs41 from "node:fs";
import path46 from "node:path";
var MAX_THUMB_BYTES = 2 * 1024 * 1024;
function sniffImage(buf) {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (buf.length >= 3 && buf[0] === 255 && buf[1] === 216 && buf[2] === 255) return "image/jpeg";
  if (buf.length >= 6 && /^GIF8[79]a$/.test(buf.toString("latin1", 0, 6))) return "image/gif";
  if (buf.length >= 12 && buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  return null;
}
var digestOf = (buf) => createHash4("sha1").update(buf).digest("hex").slice(0, 20);
function real(p) {
  try {
    return fs41.realpathSync.native(p);
  } catch {
    return null;
  }
}
function chatImageRoots(c) {
  const trusted = [c.projectFolder, c.ownCopy].filter((f) => !!f && !!normalisePath(f));
  const known = [...trusted, ...c.knownFolders.filter((f) => !!f && !!normalisePath(f))];
  const out = [...trusted];
  if (c.cwd && normalisePath(c.cwd) && known.some((k) => isInside(c.cwd, k))) out.push(c.cwd);
  if (c.codexHome && normalisePath(c.codexHome)) out.push(path46.join(c.codexHome, "generated_images"));
  return [...new Set(out)];
}
function linksStayInside(p, roots) {
  let at = normalisePath(p);
  for (let hops = 0; at && hops <= 16; hops++) {
    const root = roots.map((r) => normalisePath(r)).filter((r) => !!r && isInside(at, r)).sort((a, b) => b.length - a.length)[0];
    if (!root) return false;
    const rest = path46.relative(root, at).split(/[\\/]/).filter(Boolean);
    let cur = root;
    let followed = null;
    for (let i = 0; i < rest.length; i++) {
      cur = path46.join(cur, rest[i]);
      let st;
      try {
        st = fs41.lstatSync(cur);
      } catch {
        return false;
      }
      if (!st.isSymbolicLink()) continue;
      let target;
      try {
        target = fs41.readlinkSync(cur);
      } catch {
        return false;
      }
      target = target.replace(/^\\\\\?\\(?=[A-Za-z]:\\)/, "");
      if (!isSafeLocalPath(target)) return false;
      const whole = path46.isAbsolute(target) ? target : path46.join(path46.dirname(cur), target);
      if (!normalisePath(whole) || !roots.some((r) => isInside(whole, r))) return false;
      followed = path46.join(whole, ...rest.slice(i + 1));
      break;
    }
    if (!followed) return true;
    at = normalisePath(followed);
  }
  return false;
}
function imageSize(buf) {
  try {
    const type = sniffImage(buf);
    if (type === "image/png" && buf.length >= 24) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    if (type === "image/gif" && buf.length >= 10) return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
    if (type === "image/webp" && buf.length >= 30) {
      const chunk = buf.toString("latin1", 12, 16);
      if (chunk === "VP8 ") return { width: buf.readUInt16LE(26) & 16383, height: buf.readUInt16LE(28) & 16383 };
      if (chunk === "VP8L") {
        const b = buf.readUInt32LE(21);
        return { width: (b & 16383) + 1, height: (b >> 14 & 16383) + 1 };
      }
      if (chunk === "VP8X") return { width: buf.readUIntLE(24, 3) + 1, height: buf.readUIntLE(27, 3) + 1 };
      return null;
    }
    if (type === "image/jpeg") {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 255) return null;
        const marker = buf[i + 1];
        if (marker === 216 || marker === 1 || marker >= 208 && marker <= 215) {
          i += 2;
          continue;
        }
        const len = buf.readUInt16BE(i + 2);
        if (marker >= 192 && marker <= 207 && marker !== 196 && marker !== 200 && marker !== 204) return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
        i += 2 + len;
      }
    }
  } catch {
  }
  return null;
}
var MAX_SIDE = 12e3;
var MAX_PIXELS = 8e7;
function decodable(buf) {
  const s = imageSize(buf);
  return !!s && s.width > 0 && s.height > 0 && s.width <= MAX_SIDE && s.height <= MAX_SIDE && s.width * s.height <= MAX_PIXELS;
}
function allowedImagePath(p, roots) {
  if (typeof p !== "string" || !p || p.length > 4e3 || !IMAGE_EXT.test(p) || !normalisePath(p) || !path46.isAbsolute(p)) return null;
  const safeRoots = roots.filter((r) => !!r && !!normalisePath(r) && path46.isAbsolute(r));
  const rootForms = safeRoots.map((r) => ({ given: r, real: real(r) }));
  if (!rootForms.some((r) => isInside(p, r.given) || r.real && isInside(p, r.real))) return null;
  if (!linksStayInside(p, rootForms.flatMap((r) => [r.given, r.real]).filter((r) => !!r))) return null;
  const file4 = real(p);
  if (!file4 || !normalisePath(file4)) return null;
  return rootForms.some((r) => r.real && isInside(file4, r.real)) ? file4 : null;
}
async function readFileImage(p, roots, thumbnail2) {
  const file4 = allowedImagePath(p, roots);
  if (!file4) return null;
  let fh = null;
  try {
    fh = await fs41.promises.open(file4, "r");
    const st = await fh.stat();
    if (!st.isFile() || st.size === 0 || st.size > MAX_IMAGE_BYTES) return null;
    const again = real(file4);
    if (!again || again !== file4) return null;
    const there = fs41.statSync(again);
    if (there.ino !== st.ino || there.dev !== st.dev) return null;
    const buf = Buffer.alloc(st.size);
    let at = 0;
    while (at < st.size) {
      const { bytesRead } = await fh.read(buf, at, st.size - at, at);
      if (!bytesRead) break;
      at += bytesRead;
    }
    if (at !== st.size) return null;
    const type = sniffImage(buf);
    if (!type) return null;
    const digest = digestOf(buf);
    if (!decodable(buf)) return { src: "", digest };
    if (!thumbnail2) return { src: `data:${type};base64,${buf.toString("base64")}`, digest };
    const small = await thumbnail2(buf, type, file4).catch(() => null);
    return { src: small && small.buf.length <= MAX_THUMB_BYTES ? `data:${small.mediaType};base64,${small.buf.toString("base64")}` : "", digest };
  } catch {
    return null;
  } finally {
    await fh?.close().catch(() => {
    });
  }
}
async function keptImage2(dataUrl, thumbnail2) {
  if (!dataUrl) return null;
  const m = /^data:([^;,]+);base64,/.exec(dataUrl);
  if (!m) return null;
  const buf = Buffer.from(dataUrl.slice(m[0].length), "base64");
  const digest = digestOf(buf);
  if (!decodable(buf)) return { src: "", digest };
  if (!thumbnail2) return { src: dataUrl, digest };
  const small = await thumbnail2(buf, m[1], null).catch(() => null);
  return { src: small && small.buf.length <= MAX_THUMB_BYTES ? `data:${small.mediaType};base64,${small.buf.toString("base64")}` : "", digest };
}

// src/main/agents/server.ts
import http2 from "node:http";
import { randomBytes as randomBytes5 } from "node:crypto";
var KEEP_ALIVE_MS = 15e3;
async function agentTools() {
  const models = await startableModels().catch(() => []);
  const list = models.length ? models.map((m) => `${m.label} (${m.value}, ${m.company})`).join(", ") : "none at the moment (Settings or sign-ins don't allow any)";
  return [
    {
      name: START_TOOL,
      description: `Start an agent on another model, Claude's or OpenAI's, to do a task in this chat's folder, and get its answer back. The agent runs headless with this chat's permission mode: it can read, run commands and change files as this chat could, and its steps ask the user when this chat's would. The user sees it in Pigeon's Agents panel and can stop it. Each agent uses its own company's plan. Use it when the user asks for another model, or when a second, independent model helps (a review, a second opinion, work in parallel). Models you can start now: ${list}. At most ${MAX_RUNNING} agents run at once in a chat. wait: true (the default) waits and returns the agent's last message, the files it changed and how long it took; false returns an id at once (get the answer later with ${RESULT_TOOL}).`,
      inputSchema: {
        type: "object",
        properties: {
          // Required, and one of the app's model ids now (its lists, as Settings allows), so a model
          // can't leave it out or guess; names are still accepted by the server.
          model: {
            type: "string",
            description: models.length ? `The model to start, by its id: ${models.map((m) => `${m.value} (${m.label}, ${m.company})`).join(", ")}.` : "The model to start, by its id or name.",
            ...models.length ? { enum: models.map((m) => m.value) } : {}
          },
          prompt: { type: "string", description: 'The task in plain words, as the user would write it. The agent sees only this (unless context is "chat"), so say everything it needs.' },
          wait: { type: "boolean", description: "true (default): wait for the agent and get its answer. false: run it in the background.", default: true },
          context: { type: "string", enum: ["prompt", "chat"], description: '"prompt" (default): the agent gets just the prompt. "chat": it also gets this whole chat, as a model switch would.', default: "prompt" },
          name: { type: "string", description: 'Optional: a short name for the Agents panel (2 to 4 words, e.g. "Stone texture").' }
        },
        required: ["model", "prompt"],
        additionalProperties: false
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
    },
    {
      name: RESULT_TOOL,
      description: `The answer of an agent ${START_TOOL} started in the background (wait: false), or how it is getting on. wait: true waits until it finishes.`,
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", description: `The agent id ${START_TOOL} returned.` },
          wait: { type: "boolean", description: "Wait until the agent finishes (default false).", default: false }
        },
        required: ["id"],
        additionalProperties: false
      },
      annotations: { readOnlyHint: true, openWorldHint: false }
    }
  ];
}
var isRecord = (v) => !!v && typeof v === "object" && !Array.isArray(v);
async function callTool(key, name, args, signal) {
  if (name === START_TOOL) return startAgent(key, args, signal);
  if (name === RESULT_TOOL) return agentResult(key, args, signal);
  return { text: `No tool called ${name}`, isError: true };
}
async function startAgentServer(version) {
  const secret = randomBytes5(24).toString("base64url");
  const server = http2.createServer((req, res) => {
    const address = server.address();
    const match = /^\/mcp\/([\w-]+)\/([\w-]{8,80})$/.exec(req.url ?? "");
    const plain2 = (status) => {
      if (res.destroyed) return;
      res.writeHead(status);
      res.end();
    };
    if (!address || typeof address !== "object" || req.headers.host !== "127.0.0.1:" + address.port || req.headers.origin || !match || match[1] !== secret) return plain2(404);
    if (req.method !== "POST") return plain2(405);
    const key = match[2];
    const stream = /text\/event-stream/.test(String(req.headers.accept ?? ""));
    const gone = new AbortController();
    res.once("close", () => {
      if (!res.writableFinished) gone.abort();
    });
    let keepAlive = null;
    const respond = (body) => {
      if (keepAlive) clearInterval(keepAlive);
      if (res.destroyed) return;
      if (res.headersSent) {
        res.end(`event: message
data: ${JSON.stringify(body)}

`);
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1e6) req.destroy();
    });
    req.on("error", () => gone.abort());
    let rpcId = null;
    req.on("end", () => {
      const handle2 = async () => {
        const error = (id2, code, message2) => respond({ jsonrpc: "2.0", id: id2, error: { code, message: message2 } });
        let message;
        try {
          message = JSON.parse(raw);
        } catch {
          return error(null, -32700, "Parse error");
        }
        if (!isRecord(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string") return error(null, -32600, "Invalid request");
        const { id, method } = message;
        rpcId = id ?? null;
        if (id === void 0) return plain2(202);
        if (id !== null && typeof id !== "number" && typeof id !== "string") return error(null, -32600, "Invalid request ID");
        const params = isRecord(message.params) ? message.params : {};
        const ok = (result) => respond({ jsonrpc: "2.0", id, result });
        switch (method) {
          case "initialize":
            return ok({
              protocolVersion: typeof params.protocolVersion === "string" ? params.protocolVersion : "2025-06-18",
              capabilities: { tools: {} },
              serverInfo: { name: "conversations-agents", version },
              instructions: `Pigeon's tools for handing work to another model: ${START_TOOL} starts an agent on any model the app offers (Claude's through Claude Code, OpenAI's through Codex, Google's through Antigravity) in this chat's folder; ${RESULT_TOOL} gets the answer of one running in the background.`
            });
          case "ping":
            return ok({});
          case "tools/list":
            if (!hasKey(key)) return error(id, -32001, "There is no active chat for this address.");
            return ok({ tools: await agentTools() });
          case "tools/call": {
            if (typeof params.name !== "string" || params.arguments !== void 0 && !isRecord(params.arguments)) return error(id, -32602, "Invalid tool parameters");
            if (stream && !res.headersSent) {
              res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
              res.write(": started\n\n");
              keepAlive = setInterval(() => {
                if (!res.destroyed) res.write(": waiting\n\n");
              }, KEEP_ALIVE_MS);
            }
            const r = await callTool(key, params.name, params.arguments ?? {}, gone.signal);
            return ok({ content: [{ type: "text", text: r.text }], isError: r.isError });
          }
          default:
            return error(id, -32601, "Method not found");
        }
      };
      void handle2().catch((e) => {
        if (keepAlive) clearInterval(keepAlive);
        if (!res.headersSent) return plain2(500);
        const body = { jsonrpc: "2.0", id: rpcId, error: { code: -32603, message: `Pigeon couldn't run the tool: ${e?.message ?? "unknown error"}` } };
        if (!res.destroyed) res.end(`event: message
data: ${JSON.stringify(body)}

`);
      });
    });
  });
  server.requestTimeout = 0;
  server.timeout = 0;
  server.keepAliveTimeout = 6e4;
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const port = server.address().port;
  return {
    urlFor: (key) => "http://127.0.0.1:" + port + "/mcp/" + secret + "/" + key,
    close: () => server.close()
  };
}

// src/main/agents/claude-agent.ts
import fs42 from "node:fs";
var WRITES = /* @__PURE__ */ new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
function claudeEngine(deps) {
  return (a) => {
    const abort = new AbortController();
    let stopped = false;
    let q = null;
    const who = shortName(a.model.label);
    const fileOf = /* @__PURE__ */ new Map();
    const canUseTool = async (toolName, input, o) => {
      if (toolName.startsWith(`mcp__${AGENTS_SERVER}__`)) return { behavior: "allow", updatedInput: input };
      if (toolName === "AskUserQuestion") return { behavior: "deny", message: "Nobody can answer questions here: you are an agent working for another model. Decide yourself, or say what you need in your answer." };
      const verdict = classifyTool(toolName, input, a.cwd, { exists: (p) => fs42.existsSync(p) });
      const destructive = verdict.destructive || !!o.defaultToNo;
      const call = describeCall(toolName, input);
      const command = typeof input.command === "string" ? input.command : null;
      const what = toolName === "Bash" || toolName === "PowerShell" ? "run a command" : WRITES.has(toolName) ? `change ${call.label || "a file"}` : toolName === "Read" ? `read ${call.label || "a file"}` : toolName.startsWith("mcp__") ? `use ${call.server ?? toolName}` : `use ${toolName}`;
      const decision = await a.confirm(
        {
          toolName,
          title: destructive ? `Allow ${who}'s agent to do something that can't be undone?` : `Allow ${who}'s agent to ${what}?`,
          context: [`${a.model.label} agent`, `in ${a.cwd.split(/[\\/]/).pop() ?? a.cwd}`, a.machine].join("  \xB7  "),
          body: command ?? call.detail ?? (toolName.startsWith("mcp__") ? JSON.stringify(input, null, 2).slice(0, 1200) : null),
          consequence: verdict.consequence ?? null,
          destructive,
          allowAlways: !destructive && !!o.suggestions?.length,
          mark: "Anthropic"
        },
        o.signal
      );
      if (decision === "deny") return { behavior: "deny", message: "The user denied this in the Pigeon app." };
      const forSession = decision === "allow-always" ? (o.suggestions ?? []).filter((u) => u.type !== "setMode").map((u) => ({ ...u, destination: "session" })) : void 0;
      return { behavior: "allow", updatedInput: input, updatedPermissions: forSession };
    };
    const done = (async () => {
      const claudePath = deps.claudePath();
      if (!claudePath) return { status: "failed", answer: null, error: { kind: "missing", message: "Claude Code isn't installed on this PC" } };
      const env = { ...process.env, ...chatKeys(), CLAUDE_SYNC_DISABLE: "1" };
      delete env.ELECTRON_RUN_AS_NODE;
      let answer = null;
      let planLimit = false;
      let authFailed = false;
      try {
        q = query({
          prompt: a.prompt,
          options: {
            cwd: a.cwd,
            pathToClaudeCodeExecutable: claudePath,
            model: a.model.value,
            permissionMode: a.mode,
            persistSession: false,
            // The whole chat: Claude Code reads the chat's transcript and carries on from it, without writing to it.
            ...a.context === "chat" && a.conversationId ? { resume: a.conversationId, forkSession: true } : {},
            settingSources: ["user", "project", "local"],
            systemPrompt: { type: "preset", preset: "claude_code", append: AGENT_NOTE },
            mcpServers: a.agentsUrl ? { [AGENTS_SERVER]: { type: "http", url: a.agentsUrl } } : {},
            abortController: abort,
            canUseTool,
            env,
            stderr: (data) => log("agent", data.trim().slice(0, 400))
          }
        });
        if (stopped) q.close();
        for await (const m of q) {
          const t = m.type;
          if (t === "assistant") {
            const am = m;
            if (am.error === "rate_limit") planLimit = true;
            if (am.error === "authentication_failed") authFailed = true;
            for (const b of am.message?.content ?? []) {
              if (b.type === "text" && b.text?.trim()) answer = b.text;
              if (b.type !== "tool_use" || !b.name) continue;
              const input = b.input ?? {};
              const kind = toolKind(b.name);
              const call = describeCall(b.name, input);
              const [verb, verbNow] = verbsFor(b.name, kind, call.server);
              const what = kind === "mcp" ? call.detail ?? "" : b.name === call.label ? "" : call.label;
              const id = b.id ?? `s${Math.random()}`;
              if (WRITES.has(b.name) && typeof (input.file_path ?? input.notebook_path) === "string") fileOf.set(id, String(input.file_path ?? input.notebook_path));
              a.events.step({ id, kind, verb, verbNow, what, pending: true, error: false, seconds: null });
            }
          } else if (t === "user") {
            const content = m.message?.content;
            for (const b of Array.isArray(content) ? content : []) {
              if (b.type !== "tool_result" || !b.tool_use_id) continue;
              a.events.stepDone(b.tool_use_id, b.is_error === true);
              const f = fileOf.get(b.tool_use_id);
              if (f && b.is_error !== true) a.events.file(f);
            }
          } else if (t === "rate_limit_event") {
            const info = m.rate_limit_info;
            if (info?.status === "rejected" && info.overageStatus !== "allowed" && info.overageStatus !== "allowed_warning") planLimit = true;
          } else if (t === "result") {
            const r = m;
            const text = typeof r.result === "string" ? r.result : "";
            if (stopped) return { status: "stopped", answer };
            if (r.subtype === "success" && !r.is_error) return { status: "finished", answer: text || answer };
            const errors = [text, ...Array.isArray(r.errors) ? r.errors.map(String) : []].filter(Boolean).join(" ");
            if (planLimit || isLimitError(errors)) return { status: "failed", answer, error: { kind: "limit", message: errors || "Claude's usage limit is reached." } };
            if (authFailed || isAuthError2(errors)) return { status: "failed", answer, error: { kind: "missing", message: "Claude Code isn't signed in on this PC" } };
            return { status: "failed", answer, error: { kind: "other", message: errors || `Claude Code stopped (${r.subtype ?? "unknown"})` } };
          }
        }
        return stopped ? { status: "stopped", answer } : { status: "failed", answer, error: { kind: "other", message: "Claude Code stopped before finishing." } };
      } catch (e) {
        if (stopped) return { status: "stopped", answer };
        const msg = e.message;
        if (/isn't installed/.test(msg)) return { status: "failed", answer, error: { kind: "missing", message: msg } };
        if (isAuthError2(msg)) return { status: "failed", answer, error: { kind: "missing", message: "Claude Code isn't signed in on this PC" } };
        return { status: "failed", answer, error: { kind: isLimitError(msg) ? "limit" : "other", message: msg } };
      } finally {
        try {
          q?.close();
        } catch {
        }
      }
    })();
    return {
      done,
      // The chat's mode became stricter: so does the agent's, at once.
      setMode: (mode) => {
        void q?.setPermissionMode(mode).catch((e) => log("agent", `couldn't change an agent's mode: ${e.message}`));
      },
      stop: () => {
        if (stopped) return;
        stopped = true;
        const cur = q;
        void (async () => {
          try {
            await cur?.interrupt();
          } catch {
          }
          setTimeout(() => {
            try {
              cur?.close();
            } catch {
            }
            abort.abort();
          }, 3e3).unref?.();
        })();
      }
    };
  };
}

// src/main/codex/account.ts
import fs43 from "node:fs";
import os24 from "node:os";
import { spawn as spawn12 } from "node:child_process";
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
var SIGN_IN_MS2 = 10 * 6e4;
var calledOff = 0;
async function cancelChatGptSignIn() {
  calledOff++;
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
    const at = calledOff;
    const r = await s.request("account/login/start", { type: "chatgpt" });
    if (at !== calledOff) {
      if (r.loginId) void s.request("account/login/cancel", { loginId: r.loginId }, 1e4).catch(() => {
      });
      return { ok: false, err: "The ChatGPT sign-in was called off." };
    }
    if (!r.authUrl || !isChatGptSignInUrl(r.authUrl)) return { ok: false, err: "Codex didn't give a ChatGPT sign-in page" };
    if (r.loginId) {
      const id = r.loginId;
      login = {
        id,
        timer: setTimeout(() => {
          if (login?.id !== id) return;
          void cancelChatGptSignIn();
          onTimeout?.();
        }, SIGN_IN_MS2)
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
var others = /* @__PURE__ */ new Map();
function otherCodex(key, codexHome) {
  const had = others.get(key);
  if (had?.server.alive) return had.ready;
  const exe = codexInstall().path;
  if (!exe) return Promise.reject(new Error("Codex isn't installed on this PC"));
  if (codexHome) fs43.mkdirSync(codexHome, { recursive: true });
  const env = { ...process.env, ...codexHome ? { CODEX_HOME: codexHome } : {} };
  if (!codexHome) delete env.CODEX_HOME;
  delete env.ELECTRON_RUN_AS_NODE;
  const server = new AppServer(exe, env, os24.homedir());
  const ready = server.ready.then(() => server);
  others.set(key, { server, ready, timer: null });
  server.on("exit", () => {
    const o = others.get(key);
    if (o?.server !== server) return;
    others.delete(key);
    if (o.timer) {
      clearTimeout(o.timer);
      o.done?.(false);
    }
  });
  ready.catch(() => closeOther(key));
  return ready;
}
function closeOther(key) {
  const o = others.get(key);
  if (!o) return;
  if (o.timer) clearTimeout(o.timer);
  others.delete(key);
  o.server.close();
}
function closeWorkspaceCodexes() {
  for (const key of [...others.keys()]) closeOther(key);
}
async function workspaceCodexAccount(key, codexHome) {
  if (!codexInstall().path) return { installed: false, signedIn: false, email: null };
  const started = !others.get(key);
  try {
    const s = await otherCodex(key, codexHome);
    const r = await s.request("account/read", {}, 15e3);
    return { installed: true, signedIn: !!r.account, email: r.account?.email ?? null };
  } catch (e) {
    log("codex", `workspace ${key} account: ${e.message}`);
    return { installed: true, signedIn: false, email: null };
  } finally {
    if (started && !others.get(key)?.timer && !signingIn.has(key)) closeOther(key);
  }
}
var signingIn = /* @__PURE__ */ new Set();
async function startWorkspaceChatGptSignIn(key, codexHome, done) {
  if (signingIn.has(key)) return { ok: false, err: "The ChatGPT sign-in is already starting." };
  signingIn.add(key);
  try {
    closeOther(key);
    const s = await otherCodex(key, codexHome);
    const r = await s.request("account/login/start", { type: "chatgpt" });
    if (!r.authUrl || !isChatGptSignInUrl(r.authUrl)) {
      closeOther(key);
      return { ok: false, err: "Codex didn't give a ChatGPT sign-in page" };
    }
    const o = others.get(key);
    const finish2 = (ok) => {
      if (others.get(key) !== o) return;
      closeOther(key);
      done(ok);
    };
    o.done = done;
    o.timer = setTimeout(() => finish2(false), SIGN_IN_MS2);
    s.on("notification", (method, params) => {
      if (method !== "account/login/completed" || r.loginId && params?.loginId && params.loginId !== r.loginId) return;
      finish2(params?.success !== false);
    });
    return { ok: true, url: r.authUrl };
  } catch (e) {
    closeOther(key);
    return { ok: false, err: e.message };
  } finally {
    signingIn.delete(key);
  }
}
var workspaceSignInWaiting = (key) => !!others.get(key)?.timer;
function cancelWorkspaceChatGptSignIn(key) {
  closeOther(key);
}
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
async function codexUsage(fresh2 = false) {
  if (!codexInstall().path) return null;
  if (!codexHub.current() && !Object.keys(readLinks()).length) return lastCodexUsage;
  if (!fresh2 && lastCodexUsage && Date.now() - lastCodexUsage.at < 5 * 6e4) return lastCodexUsage;
  try {
    const s = await codexHub.get();
    const r = await s.request("account/rateLimits/read", {}, 15e3);
    lastCodexUsage = toCodexUsage(r.rateLimits) ?? lastCodexUsage;
  } catch (e) {
    log("codex", `usage: ${e.message}`);
  }
  return lastCodexUsage;
}
var installing2 = null;
function installCodex(npm = process.platform === "win32" ? "npm.cmd" : "npm", timeoutMs = 15 * 6e4) {
  if (!installing2 && codexHub.openThreads > 0) return Promise.resolve({ ok: false, err: "Codex is answering in a chat. Install when it has finished." });
  installing2 ??= new Promise((resolve) => {
    let out = "";
    codexHub.stop();
    codexHub.installing = true;
    try {
      const child = spawn12(npm, ["install", "-g", "@openai/codex"], { shell: process.platform === "win32", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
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
        const found2 = codexInstall(true).path;
        if (code === 0 && found2) resolve({ ok: true });
        else if (/not recognized|command not found|ENOENT/i.test(out)) resolve({ ok: false, err: "Installing Codex needs Node.js (with npm) on this PC. Install it from nodejs.org, then try again." });
        else resolve({ ok: false, err: out.trim().split("\n").slice(-3).join(" ").slice(0, 300) || `npm ended with code ${code}` });
      });
    } catch (e) {
      resolve({ ok: false, err: e.message });
    }
  }).finally(() => {
    installing2 = null;
    codexHub.installing = false;
  });
  return installing2;
}

// src/main/chat/own-copy.ts
import { execFile as execFile6 } from "node:child_process";
import { randomUUID as randomUUID10 } from "node:crypto";
import fs44 from "node:fs";
import os25 from "node:os";
import path47 from "node:path";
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
    execFile6("git", ["-C", cwd, ...args], { windowsHide: true, timeout: opts.timeoutMs ?? 6e4, maxBuffer: 32 * 1024 * 1024, env: opts.env ?? process.env }, (err, stdout, stderr) => {
      if (err) {
        const code = typeof err.code === "number" ? err.code : null;
        reject(new GitError(String(stderr || err.message).trim().split(/\r?\n/).slice(0, 4).join(" "), code, String(stdout)));
      } else resolve(String(stdout));
    });
  });
}
async function gitTop(cwd) {
  try {
    return path47.resolve((await git(cwd, ["rev-parse", "--show-toplevel"])).trim());
  } catch {
    return null;
  }
}
var storeFile = () => path47.join(appDataDir(), "own-copies.json");
function readCopies() {
  try {
    const v = JSON.parse(fs44.readFileSync(storeFile(), "utf8"));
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
  return c?.state === "open" && fs44.existsSync(c.path) ? c : null;
}
function saveCopy(conversationId, copy) {
  try {
    const all = readCopies();
    if (copy) all[conversationId] = copy;
    else delete all[conversationId];
    fs44.mkdirSync(path47.dirname(storeFile()), { recursive: true });
    fs44.writeFileSync(storeFile(), JSON.stringify(all, null, 2));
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
async function createCopy(cwd, firstWords, root = path47.join(appDataDir(), "copies")) {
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
  fs44.mkdirSync(root, { recursive: true });
  const holder = fs44.mkdtempSync(path47.join(root, `${slug.slice(0, 20)}-`));
  const dir = path47.join(holder, path47.basename(repo));
  try {
    await git(repo, ["worktree", "add", "-b", branch, dir, baseCommit], { timeoutMs: 18e4 });
  } catch (e) {
    fs44.rmSync(holder, { recursive: true, force: true });
    throw new Error(`Couldn't make its own copy: ${e.message}`);
  }
  await copyEnvFiles(repo, dir);
  return { repo, path: dir, branch, base, baseCommit, createdAt: (/* @__PURE__ */ new Date()).toISOString(), state: "open" };
}
async function copyEnvFiles(repo, dir) {
  try {
    for (const name of fs44.readdirSync(repo)) {
      if (!/^\.env(\..+)?$/.test(name) || fs44.existsSync(path47.join(dir, name))) continue;
      const from = path47.join(repo, name);
      if (!fs44.statSync(from).isFile()) continue;
      const ignored = await git(repo, ["check-ignore", "-q", "--", name]).then(
        () => true,
        () => false
      );
      if (ignored) fs44.copyFileSync(from, path47.join(dir, name));
    }
  } catch (e) {
    log("copy", `couldn't copy the .env files: ${e.message}`);
  }
}
var snapshots = /* @__PURE__ */ new Map();
function snapshot2(copy, fresh2 = false) {
  const hit = snapshots.get(copy.path);
  if (!fresh2 && hit && (hit.done === null || Date.now() - hit.done < 1e3)) return hit.tip;
  const entry = { done: null, tip: takeSnapshot(copy) };
  snapshots.set(copy.path, entry);
  entry.tip.then(
    () => entry.done = Date.now(),
    () => snapshots.get(copy.path) === entry && snapshots.delete(copy.path)
  );
  return entry.tip;
}
async function takeSnapshot(copy) {
  const index2 = path47.join(os25.tmpdir(), `conversations-copy-${randomUUID10()}.index`);
  const env = { ...process.env, GIT_INDEX_FILE: index2 };
  try {
    await git(copy.path, ["read-tree", "HEAD"], { env });
    await git(copy.path, ["add", "-A"], { env, timeoutMs: 12e4 });
    const tree = (await git(copy.path, ["write-tree"], { env })).trim();
    const head = (await git(copy.path, ["rev-parse", "HEAD"])).trim();
    if ((await git(copy.path, ["rev-parse", "HEAD^{tree}"])).trim() === tree) return head;
    return (await withName((e) => git(copy.path, ["commit-tree", tree, "-p", head, "-m", "Conversations: changes not yet committed"], { env: { ...e, GIT_INDEX_FILE: index2 } }))).trim();
  } finally {
    fs44.rmSync(index2, { force: true });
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
async function copyChanges(copy, fresh2 = false) {
  const tip = await snapshot2(copy, fresh2);
  return parseNumstat(await git(copy.path, ["diff", "--numstat", "--no-renames", copy.baseCommit, tip]));
}
async function copyFileDiff(copy, file4) {
  const tip = await snapshot2(copy);
  return git(copy.path, ["diff", "--no-renames", copy.baseCommit, tip, "--", file4]);
}
async function checkMerge(copy, fresh2 = false) {
  const tip = await snapshot2(copy, fresh2);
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
  if (on !== copy.base) return { ok: false, err: `${path47.basename(copy.repo)} is on ${on || "no branch"} now, not ${copy.base}. Switch it back to ${copy.base} to merge.` };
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
    if (mergeHead && fs44.existsSync(path47.resolve(copy.repo, mergeHead))) await git(copy.repo, ["merge", "--abort"]).catch(() => {
    });
    const msg = e.message;
    if (/CONFLICT/.test(msg)) return { ok: false, err: `Can't merge by itself: files changed on ${copy.base} too. Nothing has been merged.`, conflicts: [] };
    if (/would be overwritten|commit your changes or stash/i.test(msg)) return { ok: false, err: `${path47.basename(copy.repo)} has changes not yet committed in the same files. Commit or set them aside, then merge.` };
    return { ok: false, err: `Couldn't merge: ${msg}` };
  }
  await removeCopy(copy, "merged");
  return { ok: true, files: files2 };
}
async function discardCopy(copy) {
  if (fs44.existsSync(copy.path)) {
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
      if (i < 4 && fs44.existsSync(copy.path) && !/is not a working tree/.test(e.message)) {
        await new Promise((r) => setTimeout(r, 750));
        continue;
      }
      if (!/is not a working tree/.test(e.message)) log("copy", `couldn't remove ${copy.path}: ${e.message}`);
      fs44.rmSync(copy.path, { recursive: true, force: true, maxRetries: 3 });
      await git(copy.repo, ["worktree", "prune"]).catch(() => {
      });
      break;
    }
  }
  try {
    fs44.rmdirSync(path47.dirname(copy.path));
  } catch {
  }
  if (branch !== "keep") await git(copy.repo, ["branch", branch === "delete" ? "-D" : "-d", copy.branch]).catch((e) => log("copy", `branch ${copy.branch} kept: ${e.message}`));
}
async function tidyCopies() {
  for (const c of Object.values(readCopies())) if (c.state !== "open" && fs44.existsSync(c.path)) await removeCopy(c, c.state === "discarded" ? "keep" : "merged").catch(() => {
  });
}

// src/main/chat/limit-switch.ts
var PLAN_NAME = { Anthropic: "Claude", OpenAI: "ChatGPT", Google: "Google" };
var SIGN_IN = { Anthropic: "Sign in to Claude", OpenAI: "Sign in to ChatGPT", Google: "Sign in to Google" };
var LONGEST_WAIT_MS = 24 * 60 * 60 * 1e3;
var AFTER_RESET_MS = 6e4;
var LimitSwitcher = class {
  constructor(d) {
    this.d = d;
  }
  d;
  // Order of events per chat (a counter, so two in the same millisecond still have an order).
  seq = 0;
  sentAt = /* @__PURE__ */ new Map();
  /** The companies tried for each chat since your last message there. */
  tried = /* @__PURE__ */ new Map();
  resumes = /* @__PURE__ */ new Map();
  /** What each wait is (for a window that opens later). */
  waitInfo = /* @__PURE__ */ new Map();
  /** You sent something to this chat: the next limit may move it again, and a wait for a reset is off. */
  sent(id) {
    this.sentAt.set(id, ++this.seq);
    this.tried.delete(id);
    this.cancelResume(id);
  }
  /** Called off: the chat no longer carries on by itself at a reset. */
  cancelResume(id) {
    const t = this.resumes.get(id);
    if (!t) return;
    clearTimeout(t);
    this.resumes.delete(id);
    this.waitInfo.delete(id);
    this.d.waiting?.(id, null);
  }
  /** The chats waiting for a reset now. */
  waits() {
    return [...this.waitInfo].map(([conversationId, w]) => ({ conversationId, at: new Date(w.at).toISOString(), label: w.label }));
  }
  /** The companies already tried for this chat since your last message. */
  triedFor(id) {
    const since = this.sentAt.get(id) ?? 0;
    const t = this.tried.get(id);
    if (t && t.since === since) return t.companies;
    const fresh2 = { since, companies: /* @__PURE__ */ new Set() };
    this.tried.set(id, fresh2);
    return fresh2.companies;
  }
  /** The chat stopped at a usage limit on `model`. Resolves to the model it moved to, if it did. */
  async atLimit(id, model, mode, cwd) {
    if (!model) return null;
    const company = companyOfId(model);
    const from = PLAN_NAME[company];
    const tried = this.triedFor(id);
    tried.add(company);
    const chosen = this.d.chosenModel(id);
    if (!this.d.enabled(id)) return this.waitForReset(id, model, mode, cwd, chosen, null);
    const models = await this.d.models();
    const skip = new Set(tried);
    let notSignedIn = null;
    let to = null;
    for (; ; ) {
      to = matchingModel(model, models, [...skip]);
      if (!to) break;
      const c = to.company ?? companyOfId(to.value);
      if (await this.d.signedIn(c)) break;
      notSignedIn ??= c;
      skip.add(c);
    }
    if (!to) {
      if (notSignedIn && tried.size === 1) {
        this.d.toast(`${from}'s usage limit is reached. ${SIGN_IN[notSignedIn]} (Settings > Accounts) to carry on with its models.`);
        return null;
      }
      return this.waitForReset(id, model, mode, cwd, chosen, tried.size > 1 ? "Every plan is at its usage limit." : null);
    }
    const st = this.d.status(id);
    if (st && st.state !== "error" && st.state !== "idle" || this.d.chosenModel(id) !== chosen) return null;
    const toCompany = to.company ?? companyOfId(to.value);
    tried.add(toCompany);
    this.d.log(`${id} reached ${from}'s usage limit: carrying on with ${to.value}`);
    const r = await this.d.send({
      id,
      cwd,
      model: to.value,
      permissionMode: mode,
      text: "Carry on.",
      context: `[Pigeon app: ${from}'s usage limit was reached, so this chat has moved to you (${to.label}). Carry on from where it stopped.]`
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
  /**
   * Nobody can take over now: the chat carries on by itself when the first of the tried plans
   * resets (within a day), with that plan's model; otherwise it says so and stops.
   */
  async waitForReset(id, model, mode, cwd, chosen, stopped) {
    const say2 = (more) => stopped && this.d.toast(`${stopped} ${more}`);
    if (!this.d.resumeEnabled?.(id) || !this.d.resetAt) {
      say2("The chat carries on when you send a message after one resets.");
      return null;
    }
    const models = await this.d.models();
    let best = null;
    for (const c of this.triedFor(id)) {
      const at2 = await this.d.resetAt(c).catch(() => null);
      if (at2 && at2 > Date.now() && at2 - Date.now() < LONGEST_WAIT_MS && (!best || at2 < best.at)) best = { at: at2, company: c };
    }
    if (!best) {
      say2("The chat carries on when you send a message after one resets.");
      return null;
    }
    const own = companyOfId(model);
    const next = best.company === own ? { value: model, label: models.find((m) => m.value === model)?.label ?? model } : matchingModel(model, models.filter((m) => (m.company ?? companyOfId(m.value)) === best.company));
    if (!next) return null;
    if (this.d.chosenModel(id) !== chosen) return null;
    this.cancelResume(id);
    const at = best.at + AFTER_RESET_MS;
    const since = this.sentAt.get(id) ?? 0;
    const timer = setTimeout(() => void this.resume(id, next.value, next.label, PLAN_NAME[best.company], mode, cwd, since, chosen), at - Date.now());
    this.resumes.set(id, timer);
    this.waitInfo.set(id, { at, label: next.label });
    this.d.waiting?.(id, { at, model: next.value, label: next.label });
    this.d.log(`${id}: every plan is at its limit; carrying on with ${next.value} at ${new Date(at).toISOString()}`);
    return null;
  }
  async resume(id, model, label, plan2, mode, cwd, since, chosen) {
    this.resumes.delete(id);
    this.waitInfo.delete(id);
    this.d.waiting?.(id, null);
    const st = this.d.status(id);
    if ((this.sentAt.get(id) ?? 0) !== since || this.d.chosenModel(id) !== chosen || st && st.state !== "error" && st.state !== "idle") return;
    this.tried.delete(id);
    const r = await this.d.send({ id, cwd, model, permissionMode: mode, text: "Carry on.", context: `[Pigeon app: ${plan2}'s usage limit has reset, so this chat carries on (${label}). Carry on from where it stopped.]` });
    if (!r.ok) {
      this.d.toast(`${plan2}'s limit has reset, but ${label} couldn't carry on: ${r.err ?? "try again"}`);
      return;
    }
    if (model !== chosen) {
      this.d.saveModel(id, model);
      this.d.modelSwitched(id, model);
    }
    this.d.toast(`${plan2}'s limit has reset: carrying on with ${label}`);
  }
};

// src/main/browser/pane.ts
import { app as app4, WebContentsView, session as electronSession } from "electron";
import { EventEmitter as EventEmitter12 } from "node:events";
import fs46 from "node:fs";
import os26 from "node:os";
import path49 from "node:path";
import { createHash as createHash6, randomBytes as randomBytes8 } from "node:crypto";

// src/main/browser/vault.ts
import fs45 from "node:fs";
import path48 from "node:path";
import { constants, createCipheriv as createCipheriv2, createDecipheriv as createDecipheriv2, createHash as createHash5, createHmac, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, privateDecrypt, publicEncrypt, randomBytes as randomBytes7, randomUUID as randomUUID11, timingSafeEqual } from "node:crypto";

// src/main/browser/words.ts
import { randomBytes as randomBytes6, scrypt as scryptCb } from "node:crypto";
var WORDS = [
  "acorn",
  "actor",
  "adobe",
  "agent",
  "album",
  "alley",
  "amber",
  "anchor",
  "angle",
  "ankle",
  "apple",
  "apron",
  "arena",
  "arrow",
  "atlas",
  "attic",
  "autumn",
  "badge",
  "bagel",
  "baker",
  "bamboo",
  "banjo",
  "barley",
  "basil",
  "basket",
  "beach",
  "berry",
  "bicycle",
  "bison",
  "blanket",
  "blossom",
  "border",
  "bottle",
  "branch",
  "breeze",
  "brick",
  "bridge",
  "bucket",
  "buffalo",
  "butter",
  "cabin",
  "cactus",
  "camel",
  "candle",
  "canoe",
  "canyon",
  "carbon",
  "carpet",
  "castle",
  "cedar",
  "cellar",
  "cereal",
  "chalk",
  "cherry",
  "chimney",
  "cider",
  "cinema",
  "circle",
  "citrus",
  "clover",
  "cobalt",
  "coconut",
  "comet",
  "copper",
  "coral",
  "cotton",
  "cougar",
  "cradle",
  "crater",
  "crayon",
  "cricket",
  "crystal",
  "cupboard",
  "curtain",
  "cushion",
  "dahlia",
  "daisy",
  "dancer",
  "denim",
  "desert",
  "diamond",
  "dolphin",
  "donkey",
  "dragon",
  "drift",
  "drum",
  "eagle",
  "easel",
  "eclipse",
  "elbow",
  "elephant",
  "ember",
  "engine",
  "falcon",
  "feather",
  "fennel",
  "ferry",
  "fiddle",
  "finch",
  "flute",
  "forest",
  "fossil",
  "fountain",
  "fox",
  "galaxy",
  "garden",
  "garlic",
  "geyser",
  "ginger",
  "giraffe",
  "glacier",
  "goblet",
  "gondola",
  "granite",
  "grape",
  "gravel",
  "guitar",
  "hammer",
  "harbour",
  "harvest",
  "hazel",
  "helmet",
  "heron",
  "hickory",
  "honey",
  "horizon",
  "iceberg",
  "igloo",
  "island",
  "ivory",
  "jacket",
  "jaguar",
  "jasmine",
  "jelly",
  "jigsaw",
  "jungle",
  "juniper",
  "kayak",
  "kernel",
  "kettle",
  "kitten",
  "koala",
  "ladder",
  "lagoon",
  "lantern",
  "lava",
  "lemon",
  "lentil",
  "lettuce",
  "lilac",
  "lobster",
  "locket",
  "lotus",
  "magnet",
  "mango",
  "maple",
  "marble",
  "meadow",
  "melon",
  "meteor",
  "mitten",
  "monsoon",
  "morning",
  "mosaic",
  "muffin",
  "mustard",
  "napkin",
  "nectar",
  "needle",
  "nest",
  "nickel",
  "noodle",
  "nutmeg",
  "oasis",
  "ocean",
  "olive",
  "onion",
  "orbit",
  "orchard",
  "otter",
  "oyster",
  "paddle",
  "palace",
  "panda",
  "papaya",
  "parrot",
  "peanut",
  "pebble",
  "pelican",
  "pepper",
  "piano",
  "pigeon",
  "pillow",
  "pine",
  "planet",
  "plum",
  "pocket",
  "pony",
  "poppy",
  "potato",
  "pumpkin",
  "puzzle",
  "quartz",
  "quiet",
  "quilt",
  "rabbit",
  "radish",
  "raisin",
  "raven",
  "ribbon",
  "river",
  "rocket",
  "saddle",
  "salmon",
  "sandal",
  "satin",
  "scarf",
  "shadow",
  "shell",
  "silver",
  "sketch",
  "sparrow",
  "spider",
  "spruce",
  "squash",
  "stable",
  "summit",
  "sunset",
  "swan",
  "tablet",
  "teapot",
  "temple",
  "thistle",
  "thunder",
  "tiger",
  "timber",
  "tomato",
  "tulip",
  "turtle",
  "umbrella",
  "valley",
  "velvet",
  "violin",
  "volcano",
  "wafer",
  "walnut",
  "walrus",
  "wander",
  "willow",
  "window",
  "winter",
  "wizard",
  "yacht",
  "yogurt",
  "zebra",
  "zipper"
];
function newPhrase() {
  return [...randomBytes6(12)].map((b) => WORDS[b]);
}
function readPhrase(text) {
  const words = text.toLowerCase().replace(/[0-9.,;:()\-_]+/g, " ").split(/\s+/).filter(Boolean);
  if (words.length !== 12) return null;
  return words.every((w) => WORDS.includes(w)) ? words : null;
}
function phraseKey(words, salt) {
  return new Promise(
    (resolve, reject) => scryptCb(words.join(" "), salt, 32, { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 }, (err, key) => err ? reject(err) : resolve(key))
  );
}

// node_modules/@scure/bip39/wordlists/english.js
var wordlist = /* @__PURE__ */ Object.freeze(`abandon
ability
able
about
above
absent
absorb
abstract
absurd
abuse
access
accident
account
accuse
achieve
acid
acoustic
acquire
across
act
action
actor
actress
actual
adapt
add
addict
address
adjust
admit
adult
advance
advice
aerobic
affair
afford
afraid
again
age
agent
agree
ahead
aim
air
airport
aisle
alarm
album
alcohol
alert
alien
all
alley
allow
almost
alone
alpha
already
also
alter
always
amateur
amazing
among
amount
amused
analyst
anchor
ancient
anger
angle
angry
animal
ankle
announce
annual
another
answer
antenna
antique
anxiety
any
apart
apology
appear
apple
approve
april
arch
arctic
area
arena
argue
arm
armed
armor
army
around
arrange
arrest
arrive
arrow
art
artefact
artist
artwork
ask
aspect
assault
asset
assist
assume
asthma
athlete
atom
attack
attend
attitude
attract
auction
audit
august
aunt
author
auto
autumn
average
avocado
avoid
awake
aware
away
awesome
awful
awkward
axis
baby
bachelor
bacon
badge
bag
balance
balcony
ball
bamboo
banana
banner
bar
barely
bargain
barrel
base
basic
basket
battle
beach
bean
beauty
because
become
beef
before
begin
behave
behind
believe
below
belt
bench
benefit
best
betray
better
between
beyond
bicycle
bid
bike
bind
biology
bird
birth
bitter
black
blade
blame
blanket
blast
bleak
bless
blind
blood
blossom
blouse
blue
blur
blush
board
boat
body
boil
bomb
bone
bonus
book
boost
border
boring
borrow
boss
bottom
bounce
box
boy
bracket
brain
brand
brass
brave
bread
breeze
brick
bridge
brief
bright
bring
brisk
broccoli
broken
bronze
broom
brother
brown
brush
bubble
buddy
budget
buffalo
build
bulb
bulk
bullet
bundle
bunker
burden
burger
burst
bus
business
busy
butter
buyer
buzz
cabbage
cabin
cable
cactus
cage
cake
call
calm
camera
camp
can
canal
cancel
candy
cannon
canoe
canvas
canyon
capable
capital
captain
car
carbon
card
cargo
carpet
carry
cart
case
cash
casino
castle
casual
cat
catalog
catch
category
cattle
caught
cause
caution
cave
ceiling
celery
cement
census
century
cereal
certain
chair
chalk
champion
change
chaos
chapter
charge
chase
chat
cheap
check
cheese
chef
cherry
chest
chicken
chief
child
chimney
choice
choose
chronic
chuckle
chunk
churn
cigar
cinnamon
circle
citizen
city
civil
claim
clap
clarify
claw
clay
clean
clerk
clever
click
client
cliff
climb
clinic
clip
clock
clog
close
cloth
cloud
clown
club
clump
cluster
clutch
coach
coast
coconut
code
coffee
coil
coin
collect
color
column
combine
come
comfort
comic
common
company
concert
conduct
confirm
congress
connect
consider
control
convince
cook
cool
copper
copy
coral
core
corn
correct
cost
cotton
couch
country
couple
course
cousin
cover
coyote
crack
cradle
craft
cram
crane
crash
crater
crawl
crazy
cream
credit
creek
crew
cricket
crime
crisp
critic
crop
cross
crouch
crowd
crucial
cruel
cruise
crumble
crunch
crush
cry
crystal
cube
culture
cup
cupboard
curious
current
curtain
curve
cushion
custom
cute
cycle
dad
damage
damp
dance
danger
daring
dash
daughter
dawn
day
deal
debate
debris
decade
december
decide
decline
decorate
decrease
deer
defense
define
defy
degree
delay
deliver
demand
demise
denial
dentist
deny
depart
depend
deposit
depth
deputy
derive
describe
desert
design
desk
despair
destroy
detail
detect
develop
device
devote
diagram
dial
diamond
diary
dice
diesel
diet
differ
digital
dignity
dilemma
dinner
dinosaur
direct
dirt
disagree
discover
disease
dish
dismiss
disorder
display
distance
divert
divide
divorce
dizzy
doctor
document
dog
doll
dolphin
domain
donate
donkey
donor
door
dose
double
dove
draft
dragon
drama
drastic
draw
dream
dress
drift
drill
drink
drip
drive
drop
drum
dry
duck
dumb
dune
during
dust
dutch
duty
dwarf
dynamic
eager
eagle
early
earn
earth
easily
east
easy
echo
ecology
economy
edge
edit
educate
effort
egg
eight
either
elbow
elder
electric
elegant
element
elephant
elevator
elite
else
embark
embody
embrace
emerge
emotion
employ
empower
empty
enable
enact
end
endless
endorse
enemy
energy
enforce
engage
engine
enhance
enjoy
enlist
enough
enrich
enroll
ensure
enter
entire
entry
envelope
episode
equal
equip
era
erase
erode
erosion
error
erupt
escape
essay
essence
estate
eternal
ethics
evidence
evil
evoke
evolve
exact
example
excess
exchange
excite
exclude
excuse
execute
exercise
exhaust
exhibit
exile
exist
exit
exotic
expand
expect
expire
explain
expose
express
extend
extra
eye
eyebrow
fabric
face
faculty
fade
faint
faith
fall
false
fame
family
famous
fan
fancy
fantasy
farm
fashion
fat
fatal
father
fatigue
fault
favorite
feature
february
federal
fee
feed
feel
female
fence
festival
fetch
fever
few
fiber
fiction
field
figure
file
film
filter
final
find
fine
finger
finish
fire
firm
first
fiscal
fish
fit
fitness
fix
flag
flame
flash
flat
flavor
flee
flight
flip
float
flock
floor
flower
fluid
flush
fly
foam
focus
fog
foil
fold
follow
food
foot
force
forest
forget
fork
fortune
forum
forward
fossil
foster
found
fox
fragile
frame
frequent
fresh
friend
fringe
frog
front
frost
frown
frozen
fruit
fuel
fun
funny
furnace
fury
future
gadget
gain
galaxy
gallery
game
gap
garage
garbage
garden
garlic
garment
gas
gasp
gate
gather
gauge
gaze
general
genius
genre
gentle
genuine
gesture
ghost
giant
gift
giggle
ginger
giraffe
girl
give
glad
glance
glare
glass
glide
glimpse
globe
gloom
glory
glove
glow
glue
goat
goddess
gold
good
goose
gorilla
gospel
gossip
govern
gown
grab
grace
grain
grant
grape
grass
gravity
great
green
grid
grief
grit
grocery
group
grow
grunt
guard
guess
guide
guilt
guitar
gun
gym
habit
hair
half
hammer
hamster
hand
happy
harbor
hard
harsh
harvest
hat
have
hawk
hazard
head
health
heart
heavy
hedgehog
height
hello
helmet
help
hen
hero
hidden
high
hill
hint
hip
hire
history
hobby
hockey
hold
hole
holiday
hollow
home
honey
hood
hope
horn
horror
horse
hospital
host
hotel
hour
hover
hub
huge
human
humble
humor
hundred
hungry
hunt
hurdle
hurry
hurt
husband
hybrid
ice
icon
idea
identify
idle
ignore
ill
illegal
illness
image
imitate
immense
immune
impact
impose
improve
impulse
inch
include
income
increase
index
indicate
indoor
industry
infant
inflict
inform
inhale
inherit
initial
inject
injury
inmate
inner
innocent
input
inquiry
insane
insect
inside
inspire
install
intact
interest
into
invest
invite
involve
iron
island
isolate
issue
item
ivory
jacket
jaguar
jar
jazz
jealous
jeans
jelly
jewel
job
join
joke
journey
joy
judge
juice
jump
jungle
junior
junk
just
kangaroo
keen
keep
ketchup
key
kick
kid
kidney
kind
kingdom
kiss
kit
kitchen
kite
kitten
kiwi
knee
knife
knock
know
lab
label
labor
ladder
lady
lake
lamp
language
laptop
large
later
latin
laugh
laundry
lava
law
lawn
lawsuit
layer
lazy
leader
leaf
learn
leave
lecture
left
leg
legal
legend
leisure
lemon
lend
length
lens
leopard
lesson
letter
level
liar
liberty
library
license
life
lift
light
like
limb
limit
link
lion
liquid
list
little
live
lizard
load
loan
lobster
local
lock
logic
lonely
long
loop
lottery
loud
lounge
love
loyal
lucky
luggage
lumber
lunar
lunch
luxury
lyrics
machine
mad
magic
magnet
maid
mail
main
major
make
mammal
man
manage
mandate
mango
mansion
manual
maple
marble
march
margin
marine
market
marriage
mask
mass
master
match
material
math
matrix
matter
maximum
maze
meadow
mean
measure
meat
mechanic
medal
media
melody
melt
member
memory
mention
menu
mercy
merge
merit
merry
mesh
message
metal
method
middle
midnight
milk
million
mimic
mind
minimum
minor
minute
miracle
mirror
misery
miss
mistake
mix
mixed
mixture
mobile
model
modify
mom
moment
monitor
monkey
monster
month
moon
moral
more
morning
mosquito
mother
motion
motor
mountain
mouse
move
movie
much
muffin
mule
multiply
muscle
museum
mushroom
music
must
mutual
myself
mystery
myth
naive
name
napkin
narrow
nasty
nation
nature
near
neck
need
negative
neglect
neither
nephew
nerve
nest
net
network
neutral
never
news
next
nice
night
noble
noise
nominee
noodle
normal
north
nose
notable
note
nothing
notice
novel
now
nuclear
number
nurse
nut
oak
obey
object
oblige
obscure
observe
obtain
obvious
occur
ocean
october
odor
off
offer
office
often
oil
okay
old
olive
olympic
omit
once
one
onion
online
only
open
opera
opinion
oppose
option
orange
orbit
orchard
order
ordinary
organ
orient
original
orphan
ostrich
other
outdoor
outer
output
outside
oval
oven
over
own
owner
oxygen
oyster
ozone
pact
paddle
page
pair
palace
palm
panda
panel
panic
panther
paper
parade
parent
park
parrot
party
pass
patch
path
patient
patrol
pattern
pause
pave
payment
peace
peanut
pear
peasant
pelican
pen
penalty
pencil
people
pepper
perfect
permit
person
pet
phone
photo
phrase
physical
piano
picnic
picture
piece
pig
pigeon
pill
pilot
pink
pioneer
pipe
pistol
pitch
pizza
place
planet
plastic
plate
play
please
pledge
pluck
plug
plunge
poem
poet
point
polar
pole
police
pond
pony
pool
popular
portion
position
possible
post
potato
pottery
poverty
powder
power
practice
praise
predict
prefer
prepare
present
pretty
prevent
price
pride
primary
print
priority
prison
private
prize
problem
process
produce
profit
program
project
promote
proof
property
prosper
protect
proud
provide
public
pudding
pull
pulp
pulse
pumpkin
punch
pupil
puppy
purchase
purity
purpose
purse
push
put
puzzle
pyramid
quality
quantum
quarter
question
quick
quit
quiz
quote
rabbit
raccoon
race
rack
radar
radio
rail
rain
raise
rally
ramp
ranch
random
range
rapid
rare
rate
rather
raven
raw
razor
ready
real
reason
rebel
rebuild
recall
receive
recipe
record
recycle
reduce
reflect
reform
refuse
region
regret
regular
reject
relax
release
relief
rely
remain
remember
remind
remove
render
renew
rent
reopen
repair
repeat
replace
report
require
rescue
resemble
resist
resource
response
result
retire
retreat
return
reunion
reveal
review
reward
rhythm
rib
ribbon
rice
rich
ride
ridge
rifle
right
rigid
ring
riot
ripple
risk
ritual
rival
river
road
roast
robot
robust
rocket
romance
roof
rookie
room
rose
rotate
rough
round
route
royal
rubber
rude
rug
rule
run
runway
rural
sad
saddle
sadness
safe
sail
salad
salmon
salon
salt
salute
same
sample
sand
satisfy
satoshi
sauce
sausage
save
say
scale
scan
scare
scatter
scene
scheme
school
science
scissors
scorpion
scout
scrap
screen
script
scrub
sea
search
season
seat
second
secret
section
security
seed
seek
segment
select
sell
seminar
senior
sense
sentence
series
service
session
settle
setup
seven
shadow
shaft
shallow
share
shed
shell
sheriff
shield
shift
shine
ship
shiver
shock
shoe
shoot
shop
short
shoulder
shove
shrimp
shrug
shuffle
shy
sibling
sick
side
siege
sight
sign
silent
silk
silly
silver
similar
simple
since
sing
siren
sister
situate
six
size
skate
sketch
ski
skill
skin
skirt
skull
slab
slam
sleep
slender
slice
slide
slight
slim
slogan
slot
slow
slush
small
smart
smile
smoke
smooth
snack
snake
snap
sniff
snow
soap
soccer
social
sock
soda
soft
solar
soldier
solid
solution
solve
someone
song
soon
sorry
sort
soul
sound
soup
source
south
space
spare
spatial
spawn
speak
special
speed
spell
spend
sphere
spice
spider
spike
spin
spirit
split
spoil
sponsor
spoon
sport
spot
spray
spread
spring
spy
square
squeeze
squirrel
stable
stadium
staff
stage
stairs
stamp
stand
start
state
stay
steak
steel
stem
step
stereo
stick
still
sting
stock
stomach
stone
stool
story
stove
strategy
street
strike
strong
struggle
student
stuff
stumble
style
subject
submit
subway
success
such
sudden
suffer
sugar
suggest
suit
summer
sun
sunny
sunset
super
supply
supreme
sure
surface
surge
surprise
surround
survey
suspect
sustain
swallow
swamp
swap
swarm
swear
sweet
swift
swim
swing
switch
sword
symbol
symptom
syrup
system
table
tackle
tag
tail
talent
talk
tank
tape
target
task
taste
tattoo
taxi
teach
team
tell
ten
tenant
tennis
tent
term
test
text
thank
that
theme
then
theory
there
they
thing
this
thought
three
thrive
throw
thumb
thunder
ticket
tide
tiger
tilt
timber
time
tiny
tip
tired
tissue
title
toast
tobacco
today
toddler
toe
together
toilet
token
tomato
tomorrow
tone
tongue
tonight
tool
tooth
top
topic
topple
torch
tornado
tortoise
toss
total
tourist
toward
tower
town
toy
track
trade
traffic
tragic
train
transfer
trap
trash
travel
tray
treat
tree
trend
trial
tribe
trick
trigger
trim
trip
trophy
trouble
truck
true
truly
trumpet
trust
truth
try
tube
tuition
tumble
tuna
tunnel
turkey
turn
turtle
twelve
twenty
twice
twin
twist
two
type
typical
ugly
umbrella
unable
unaware
uncle
uncover
under
undo
unfair
unfold
unhappy
uniform
unique
unit
universe
unknown
unlock
until
unusual
unveil
update
upgrade
uphold
upon
upper
upset
urban
urge
usage
use
used
useful
useless
usual
utility
vacant
vacuum
vague
valid
valley
valve
van
vanish
vapor
various
vast
vault
vehicle
velvet
vendor
venture
venue
verb
verify
version
very
vessel
veteran
viable
vibrant
vicious
victory
video
view
village
vintage
violin
virtual
virus
visa
visit
visual
vital
vivid
vocal
voice
void
volcano
volume
vote
voyage
wage
wagon
wait
walk
wall
walnut
want
warfare
warm
warrior
wash
wasp
waste
water
wave
way
wealth
weapon
wear
weasel
weather
web
wedding
weekend
weird
welcome
west
wet
whale
what
wheat
wheel
when
where
whip
whisper
wide
width
wife
wild
will
win
window
wine
wing
wink
winner
winter
wire
wisdom
wise
wish
witness
wolf
woman
wonder
wood
wool
word
work
world
worry
worth
wrap
wreck
wrestle
wrist
write
wrong
yard
year
yellow
you
young
youth
zebra
zero
zone
zoo`.split("\n"));

// src/main/browser/vault.ts
var FILE2 = "browser-passwords.json";
var MAX_LOGINS = 5e3;
var RSA_BYTES = 384;
var JOIN_VALID_MS = 10 * 6e4;
var SKEW_MS = 2 * 6e4;
var MAX_TRIES = 5;
var MAX_ANSWERS = 3;
var VaultUnavailable = class extends Error {
};
var VaultLocked = class extends Error {
};
var sealAes = (key, plain2) => {
  const iv = randomBytes7(12);
  const c = createCipheriv2("aes-256-gcm", key, iv);
  const body = Buffer.concat([c.update(plain2), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
};
var openAes = (key, sealed) => {
  const raw = Buffer.from(sealed, "base64");
  const d = createDecipheriv2("aes-256-gcm", key, raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]);
};
var helloKey = (signature, challenge) => Buffer.from(hkdfSync("sha256", signature, challenge, "conversations browser passwords", 32));
var SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
function secretHint(value) {
  const v = value.trim();
  if (v.length < 20) return "\u2022\u2022\u2022\u2022";
  const head = /^[A-Za-z]{2,8}[-_]/.exec(v)?.[0] ?? "";
  return `${head.length + 4 <= v.length / 4 ? head : ""}\u2026${v.slice(-4)}`;
}
var sleep2 = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
var isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
var str3 = (v, max = 1e5) => typeof v === "string" && v.length <= max;
var idOk = (s) => typeof s === "string" && /^[A-Za-z0-9_-]{6,80}$/.test(s);
var newId2 = () => randomUUID11().replace(/-/g, "").slice(0, 24);
var fresh = (at, windowMs = JOIN_VALID_MS) => {
  if (!str3(at, 40)) return false;
  const t = Date.parse(at);
  return Number.isFinite(t) && t <= Date.now() + SKEW_MS && Date.now() - t <= windowMs;
};
var nameOf = (v) => (str3(v, 200) ? v.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮]/g, "").trim().slice(0, 40) : "") || "Another PC";
var eq = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
function pairingCode(askerPub, answerPub, askerNonce, answerNonce) {
  const h = createHash5("sha256").update(`conversations pairing words|${askerPub}|${answerPub}|${askerNonce}|${answerNonce}`).digest();
  const bits = h.readBigUInt64BE(0) >> 20n;
  return [3, 2, 1, 0].map((i) => wordlist[Number(bits >> BigInt(i * 11) & 2047n)]).join(" ");
}
var commitment = (pub, nonce) => createHash5("sha256").update(`conversations pairing commit|${pub}|${nonce}`).digest("hex");
var grantKey = (shared, askerPub, answerPub, askerNonce, answerNonce) => Buffer.from(hkdfSync("sha256", shared, Buffer.from(`${askerPub}|${answerPub}|${askerNonce}|${answerNonce}`), "conversations passwords grant v2", 32));
var Vault = class {
  constructor(dataDir, protector2, hello = async () => "unavailable") {
    this.dataDir = dataDir;
    this.protector = protector2;
    this.hello = hello;
  }
  dataDir;
  protector;
  hello;
  get available() {
    return this.protector.available();
  }
  file() {
    return path48.join(this.dataDir, FILE2);
  }
  // ------------------------------------------------------------ the local file
  /** This PC's passwords, or null when it has none (no file, or only a waiting PC's id and key). */
  vault() {
    const f = this.read();
    return f && f.w ? f : null;
  }
  read() {
    if (!this.protector.available()) throw new VaultUnavailable("This PC can't keep passwords encrypted for you right now.");
    let text;
    try {
      text = fs45.readFileSync(this.file(), "utf8");
    } catch (e) {
      if (e.code === "ENOENT") return null;
      throw new VaultUnavailable("The saved passwords couldn't be read.");
    }
    let f;
    try {
      f = JSON.parse(text);
      if (f.v !== 4) throw new Error("old");
    } catch {
      throw new VaultUnavailable("The saved passwords couldn't be opened on this PC. You can reset them in Settings > Passwords.");
    }
    this.resealOld(f, text);
    return f;
  }
  /**
   * What this PC's own lock sealed the old way (one lock per workspace's window) is sealed again
   * with the lock every window shares, so any window can open it from now on. Only what this
   * window can open; the rest waits for the window that sealed it.
   */
  resealOld(f, text) {
    const reseal = this.protector.reseal?.bind(this.protector);
    if (!reseal) return;
    let changed = false;
    const again = (v) => {
      if (!v) return v;
      const next = reseal(Buffer.from(v, "base64"));
      if (!next) return v;
      changed = true;
      return next.toString("base64");
    };
    f.listKey = again(f.listKey) ?? f.listKey;
    if (f.lock === "os") f.lockData = again(f.lockData) ?? f.lockData;
    if (f.asking) {
      f.asking.priv = again(f.asking.priv) ?? f.asking.priv;
      f.asking.nonce = again(f.asking.nonce) ?? f.asking.nonce;
    }
    for (const a of Object.values(f.answering ?? {})) a.priv = again(a.priv) ?? a.priv;
    if (!changed) return;
    try {
      if (fs45.readFileSync(this.file(), "utf8") === text) this.write(f);
    } catch {
    }
  }
  /** Where this PC's own request stands, for Settings (null: not asking, or it can't be read here). */
  joinStatus() {
    try {
      const f = this.read();
      return f?.asking ? this.joinState(f) : null;
    } catch {
      return null;
    }
  }
  /**
   * Written whole and synced to disk; the previous copy kept as .bak, except when what locks W
   * changes (a copy under the old lock must not outlive it). A rename blocked for a moment
   * (antivirus) is tried again.
   */
  write(f, { backup = true } = {}) {
    fs45.mkdirSync(this.dataDir, { recursive: true });
    const tmp = `${this.file()}.${randomUUID11()}.tmp`;
    const fd = fs45.openSync(tmp, "w");
    try {
      fs45.writeSync(fd, JSON.stringify(f));
      fs45.fsyncSync(fd);
    } finally {
      fs45.closeSync(fd);
    }
    try {
      if (backup && fs45.existsSync(this.file())) fs45.copyFileSync(this.file(), `${this.file()}.bak`);
      else fs45.rmSync(`${this.file()}.bak`, { force: true });
      for (let attempt = 0; ; attempt++) {
        try {
          fs45.renameSync(tmp, this.file());
          return;
        } catch (e) {
          if (attempt >= 4 || !["EPERM", "EBUSY", "EACCES"].includes(e.code ?? "")) throw e;
          sleep2(100 * (attempt + 1));
        }
      }
    } catch (e) {
      fs45.rmSync(tmp, { force: true });
      throw e;
    }
  }
  listKey(f) {
    try {
      const k = Buffer.from(this.protector.decrypt(Buffer.from(f.listKey, "base64")), "base64");
      if (k.length !== 32) throw new Error("bad key");
      return k;
    } catch {
      throw new VaultUnavailable("The saved passwords couldn't be opened on this PC. You can reset them in Settings > Passwords.");
    }
  }
  macKey(L) {
    return Buffer.from(hkdfSync("sha256", L, Buffer.alloc(0), "conversations passwords file signatures", 32));
  }
  sign(L, ...parts) {
    return createHmac("sha256", this.macKey(L)).update(parts.join("\0")).digest("base64");
  }
  signed(L, mac, ...parts) {
    return str3(mac, 100) && eq(mac, this.sign(L, ...parts));
  }
  meta(L, login2) {
    try {
      return JSON.parse(openAes(L, login2.meta).toString("utf8"));
    } catch {
      return null;
    }
  }
  async lockKey(f, reason) {
    if (f.lock === "os") return Buffer.from(this.protector.decrypt(Buffer.from(f.lockData, "base64")), "base64");
    const challenge = Buffer.from(f.lockData, "base64");
    const sig = await this.hello(challenge, reason);
    if (sig === "refused") throw new VaultLocked("The user didn't confirm with Windows Hello.");
    if (sig === "unavailable") throw new VaultLocked("Windows Hello isn't available on this PC right now, so saved passwords can't be opened.");
    return helloKey(sig, challenge);
  }
  async newLock(preferHello, reason) {
    const challenge = randomBytes7(32);
    const sig = preferHello ? await this.hello(challenge, reason) : "unavailable";
    if (sig === "refused") throw new VaultLocked("The user didn't confirm with Windows Hello, so nothing changed.");
    if (Buffer.isBuffer(sig)) return { lock: "hello", lockData: challenge.toString("base64"), key: helloKey(sig, challenge) };
    const key = randomBytes7(32);
    return { lock: "os", lockData: this.protector.encrypt(key.toString("base64")).toString("base64"), key };
  }
  async unlock(f, reason) {
    const lockKey = await this.lockKey(f, reason);
    try {
      const W = openAes(lockKey, f.w);
      return { W, lockKey, priv: openAes(W, f.keys.priv) };
    } catch {
      throw new VaultLocked("The saved passwords couldn't be unlocked.");
    }
  }
  async create(preferHello) {
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: RSA_BYTES * 8 });
    const W = randomBytes7(32);
    const L = randomBytes7(32);
    const lock = await this.newLock(preferHello, "Turn on saved passwords for the built-in browser");
    return {
      v: 4,
      pcId: newId2(),
      listKey: this.protector.encrypt(L.toString("base64")).toString("base64"),
      lock: lock.lock,
      lockData: lock.lockData,
      w: sealAes(lock.key, W),
      keys: {
        v: 1,
        id: newId2(),
        pub: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
        priv: sealAes(W, privateKey.export({ type: "pkcs8", format: "der" })),
        list: sealAes(W, L),
        created: (/* @__PURE__ */ new Date()).toISOString()
      },
      logins: {},
      removed: {},
      never: {}
    };
  }
  // ------------------------------------------------------------ this PC's passwords
  lock() {
    return this.vault()?.lock ?? null;
  }
  list() {
    const f = this.vault();
    if (!f) return { logins: [], never: [] };
    const L = this.listKey(f);
    const logins2 = [];
    for (const l of Object.values(f.logins)) {
      const m = this.meta(L, l);
      if (m) logins2.push({ id: l.id, origin: m.origin, username: m.username, created: m.created, used: m.used });
    }
    const never = [];
    for (const n of Object.values(f.never)) {
      if (!n.on) continue;
      try {
        never.push(openAes(L, n.meta).toString("utf8"));
      } catch {
      }
    }
    return { logins: logins2.sort((a, b) => (b.used ?? b.created).localeCompare(a.used ?? a.created)), never: never.sort() };
  }
  forOrigin(origin) {
    return this.list().logins.filter((l) => l.origin === origin);
  }
  never(origin) {
    return this.list().never.includes(origin);
  }
  sealLogin(f, L, id, meta, password) {
    const messageKey = randomBytes7(32);
    const wrapped = publicEncrypt({ key: Buffer.from(f.keys.pub, "base64"), format: "der", type: "spki", padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, messageKey);
    const sealedMeta = sealAes(L, Buffer.from(JSON.stringify(meta)));
    const secret = Buffer.concat([wrapped, Buffer.from(sealAes(messageKey, Buffer.from(password, "utf8")), "base64")]).toString("base64");
    const updated = (/* @__PURE__ */ new Date()).toISOString();
    return { id, meta: sealedMeta, secret, updated, mac: this.sign(L, "login", id, sealedMeta, secret, updated) };
  }
  openSecret(priv, secret) {
    const raw = Buffer.from(secret, "base64");
    const messageKey = privateDecrypt({ key: priv, format: "der", type: "pkcs8", padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, raw.subarray(0, RSA_BYTES));
    return openAes(messageKey, raw.subarray(RSA_BYTES).toString("base64")).toString("utf8");
  }
  async save(origin, username, password, preferHello) {
    if (!password) throw new Error("There's no password to save.");
    let f = this.vault();
    if (!f) {
      const waiting = this.read();
      const made = await this.create(preferHello);
      if (waiting) {
        made.pcId = waiting.pcId;
        made.asking = waiting.asking ?? null;
      }
      f = this.vault() ?? made;
    }
    const L = this.listKey(f);
    const now = (/* @__PURE__ */ new Date()).toISOString();
    let id = "";
    let meta = null;
    for (const l of Object.values(f.logins)) {
      const m = this.meta(L, l);
      if (m && m.origin === origin && m.username === username) {
        id = l.id;
        meta = m;
      }
    }
    if (!id) {
      if (Object.keys(f.logins).length >= MAX_LOGINS) throw new Error("There are too many saved passwords.");
      id = newId2();
      meta = { origin, username, created: now, used: null };
    }
    f.logins[id] = this.sealLogin(f, L, id, meta, password);
    delete f.removed[id];
    const nid = this.neverId(L, origin);
    if (f.never[nid]?.on) f.never[nid] = this.neverEntry(L, origin, false);
    this.write(f);
    return { id, origin, username, created: meta.created, used: meta.used };
  }
  /** How many of these are already saved here (same site and username): they're skipped. */
  importPreview(entries) {
    const have = new Set(this.list().logins.map((l) => `${l.origin}\0${l.username}`));
    return { total: entries.length, already: entries.filter((e) => have.has(`${e.origin}\0${e.username}`)).length };
  }
  /** Set up the lock before loading the confirmed CSV. From then to the encrypted write there is no await. */
  async importMany(load2, requireHello) {
    let f = this.vault();
    if (!f) {
      const made = await this.create(requireHello);
      const fresh2 = this.read();
      if (fresh2?.w) throw new VaultLocked("The saved passwords changed meanwhile. Try the import again.");
      if (requireHello && made.lock !== "hello") throw new VaultLocked("Import needs Windows Hello. Set it up on this PC and try again.");
      if (fresh2) {
        made.pcId = fresh2.pcId;
        made.asking = fresh2.asking ?? null;
      }
      f = made;
    } else if (requireHello) {
      if (f.lock !== "hello") throw new VaultLocked("This vault uses Windows account encryption. Lock them with Windows Hello first: turn on Ask before passwords are used in Settings > PCs & security.");
      const opened = await this.unlock(f, "Import saved passwords into the built-in browser");
      opened.priv.fill(0);
      opened.W.fill(0);
      opened.lockKey.fill(0);
      const fresh2 = this.vault();
      if (!fresh2 || fresh2.w !== f.w || fresh2.lock !== f.lock || !this.sameKeys(f, fresh2.keys)) {
        throw new VaultLocked("The saved passwords changed meanwhile. Try the import again.");
      }
      f = fresh2;
    }
    const L = this.listKey(f);
    const entries = load2();
    if (!entries.length) return { added: 0, skipped: 0 };
    const have = /* @__PURE__ */ new Set();
    for (const l of Object.values(f.logins)) {
      const m = this.meta(L, l);
      if (m) have.add(`${m.origin}\0${m.username}`);
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    let added = 0;
    let skipped = 0;
    const adding = entries.filter((e) => e.password && !have.has(`${e.origin}\0${e.username}`)).length;
    if (Object.keys(f.logins).length + adding > MAX_LOGINS) throw new Error(`That would be more than ${MAX_LOGINS.toLocaleString("en-GB")} saved passwords in this workspace, the most it keeps.`);
    for (const e of entries) {
      const key = `${e.origin}\0${e.username}`;
      if (have.has(key) || !e.password) {
        skipped++;
        continue;
      }
      if (Object.keys(f.logins).length >= MAX_LOGINS) throw new Error("There are too many saved passwords.");
      const id = newId2();
      f.logins[id] = this.sealLogin(f, L, id, { origin: e.origin, username: e.username, created: now, used: null }, e.password);
      have.add(key);
      added++;
      const nid = this.neverId(L, e.origin);
      if (f.never[nid]?.on) f.never[nid] = this.neverEntry(L, e.origin, false);
    }
    this.write(f);
    return { added, skipped };
  }
  /**
   * Every saved password as a CSV in Chrome's columns (name,url,username,password), for another
   * browser to import (B8 > Export). Windows Hello asks once first. Anyone with the file can read them.
   */
  async exportCsv() {
    const f = this.vault();
    if (!f || !Object.keys(f.logins).length) throw new VaultUnavailable("There are no saved passwords to export.");
    if (f.lock === "os") {
      const sig = await this.hello(randomBytes7(32), "Export every saved password to a file");
      if (sig === "refused") throw new VaultLocked("The user didn't confirm with Windows Hello, so nothing was exported.");
      if (sig === "unavailable") throw new VaultLocked("Exporting needs Windows Hello (a PIN, fingerprint or face) set up on this PC.");
    }
    const { priv } = await this.unlock(f, "Export every saved password to a file");
    const L = this.listKey(f);
    const cell = (v) => /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
    const rows = ["name,url,username,password"];
    let damaged = 0;
    for (const l of Object.values(f.logins)) {
      const m = this.meta(L, l);
      let password;
      try {
        if (!m) throw new Error("meta");
        password = this.openSecret(priv, l.secret);
      } catch {
        damaged++;
        continue;
      }
      rows.push([new URL(m.origin).host, m.origin, m.username, password].map(cell).join(","));
    }
    return { csv: rows.join("\r\n") + "\r\n", count: rows.length - 1, damaged };
  }
  async reveal(id, reason) {
    const f = this.vault();
    const login2 = f?.logins[id];
    if (!f || !login2) throw new VaultUnavailable("That saved password is gone.");
    const { priv } = await this.unlock(f, reason);
    return this.openSecret(priv, login2.secret);
  }
  async setLock(lock) {
    const f = this.vault();
    if (!f || f.lock === lock) return;
    const { W } = await this.unlock(f, "Change how saved passwords are locked");
    const next = await this.newLock(lock === "hello", "Lock saved passwords with Windows Hello");
    if (lock === "hello" && next.lock !== "hello") throw new VaultLocked("Windows Hello isn't set up on this PC.");
    const fresh2 = this.vault();
    if (!fresh2 || fresh2.w !== f.w || fresh2.lock !== f.lock) throw new Error("The saved passwords changed meanwhile. Try again.");
    fresh2.lock = next.lock;
    fresh2.lockData = next.lockData;
    fresh2.w = sealAes(next.key, W);
    this.write(fresh2, { backup: false });
  }
  /**
   * When it was last used: signed again but kept at the same `updated`, so a fill never outranks a
   * removal made elsewhere (two PCs' copies at the same moment settle on the larger signature).
   */
  markUsed(id) {
    const f = this.vault();
    const login2 = f?.logins[id];
    if (!f || !login2) return;
    const L = this.listKey(f);
    const m = this.meta(L, login2);
    if (!m) return;
    m.used = (/* @__PURE__ */ new Date()).toISOString();
    login2.meta = sealAes(L, Buffer.from(JSON.stringify(m)));
    login2.mac = this.sign(L, "login", login2.id, login2.meta, login2.secret, login2.updated);
    this.write(f);
  }
  remove(id) {
    const f = this.vault();
    if (!f || !f.logins[id]) return false;
    const L = this.listKey(f);
    delete f.logins[id];
    const at = (/* @__PURE__ */ new Date()).toISOString();
    f.removed[id] = { id, at, mac: this.sign(L, "removed", id, at) };
    this.write(f);
    return true;
  }
  // ------------------------------------------------------------ API keys (Settings > Keys)
  secretMeta(L, s) {
    try {
      return JSON.parse(openAes(L, s.meta).toString("utf8"));
    } catch {
      return null;
    }
  }
  sealSecret(f, L, id, meta, value) {
    const sealedMeta = sealAes(L, Buffer.from(JSON.stringify(meta)));
    let sealed;
    if (meta.chats) sealed = "L:" + sealAes(L, Buffer.from(value, "utf8"));
    else {
      const messageKey = randomBytes7(32);
      const wrapped = publicEncrypt({ key: Buffer.from(f.keys.pub, "base64"), format: "der", type: "spki", padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, messageKey);
      sealed = "P:" + Buffer.concat([wrapped, Buffer.from(sealAes(messageKey, Buffer.from(value, "utf8")), "base64")]).toString("base64");
    }
    const updated = (/* @__PURE__ */ new Date()).toISOString();
    return { id, meta: sealedMeta, value: sealed, updated, mac: this.sign(L, "secret", id, sealedMeta, sealed, updated) };
  }
  /** A key's value: with L for one chats get; with the private key (after Hello) for one only you use. */
  openValue(L, priv, value) {
    if (value.startsWith("L:")) return openAes(L, value.slice(2)).toString("utf8");
    if (value.startsWith("P:") && priv) return this.openSecret(priv, value.slice(2));
    throw new VaultLocked("This key opens only after Windows Hello.");
  }
  secretList() {
    const f = this.vault();
    if (!f) return [];
    const L = this.listKey(f);
    const out = [];
    for (const s of Object.values(f.secrets ?? {})) {
      const m = this.secretMeta(L, s);
      if (m) out.push({ id: s.id, name: m.name, chats: m.chats, hint: m.hint, created: m.created });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }
  /** Saves a key (one with the same name is replaced). The first ever sets up the lock (Windows Hello may ask once). */
  async saveSecret(name, value, chats, preferHello) {
    if (!SECRET_NAME.test(name)) throw new Error("A name is letters, digits and _, not starting with a digit (like OPENAI_API_KEY).");
    if (!value || value.length > 16e3) throw new Error(value ? "That key is too long." : "There's no key to save.");
    if (value.includes("\0")) throw new Error("That key has a character a program can't be given.");
    let f = this.vault();
    if (!f) {
      const waiting = this.read();
      const made = await this.create(preferHello);
      if (waiting) {
        made.pcId = waiting.pcId;
        made.asking = waiting.asking ?? null;
      }
      f = this.vault() ?? made;
    }
    const L = this.listKey(f);
    f.secrets ??= {};
    let id = "";
    let created = (/* @__PURE__ */ new Date()).toISOString();
    for (const s of Object.values(f.secrets)) {
      const m = this.secretMeta(L, s);
      if (m && m.name.toLowerCase() === name.toLowerCase()) {
        if (id) {
          delete f.secrets[s.id];
          const at = (/* @__PURE__ */ new Date()).toISOString();
          f.removed[s.id] = { id: s.id, at, mac: this.sign(L, "removed", s.id, at) };
          continue;
        }
        id = s.id;
        created = m.created;
      }
    }
    if (!id) {
      if (Object.keys(f.secrets).length >= 500) throw new Error("There are too many keys.");
      id = newId2();
    }
    const meta = { name, chats, hint: secretHint(value), created };
    f.secrets[id] = this.sealSecret(f, L, id, meta, value);
    delete f.removed[id];
    this.write(f);
    return { id, name, chats, hint: meta.hint, created };
  }
  /** Who may use a key: chats, or only you. Making one only you use chats' needs Windows Hello (it opens it). */
  async setSecretChats(id, chats) {
    const f = this.vault();
    const s = f?.secrets?.[id];
    if (!f || !s) throw new VaultUnavailable("That key is gone.");
    const L = this.listKey(f);
    const m = this.secretMeta(L, s);
    if (!m || m.chats === chats) return;
    const priv = s.value.startsWith("P:") ? (await this.unlock(f, `Give ${m.name} to chats in this workspace`)).priv : null;
    const value = this.openValue(L, priv, s.value);
    const now = this.vault();
    if (!now?.secrets?.[id] || now.secrets[id].mac !== s.mac) throw new Error("The key changed meanwhile. Try again.");
    now.secrets[id] = this.sealSecret(now, L, id, { ...m, chats }, value);
    this.write(now);
  }
  removeSecret(id) {
    const f = this.vault();
    if (!f?.secrets?.[id]) return false;
    const L = this.listKey(f);
    delete f.secrets[id];
    const at = (/* @__PURE__ */ new Date()).toISOString();
    f.removed[id] = { id, at, mac: this.sign(L, "removed", id, at) };
    this.write(f);
    return true;
  }
  /** A key's value, to copy (Settings > Keys): Windows Hello asks first when `confirm` (always for one only you use). */
  async revealSecret(id, confirm) {
    const f = this.vault();
    const s = f?.secrets?.[id];
    if (!f || !s) throw new VaultUnavailable("That key is gone.");
    const L = this.listKey(f);
    const m = this.secretMeta(L, s);
    if (s.value.startsWith("P:")) return this.openValue(L, (await this.unlock(f, `Copy ${m?.name ?? "a key"}`)).priv, s.value);
    if (confirm) {
      if (f.lock === "hello") await this.unlock(f, `Copy ${m?.name ?? "a key"}`);
      else {
        const sig = await this.hello(randomBytes7(32), `Copy ${m?.name ?? "a key"}`);
        if (sig === "refused") throw new VaultLocked("The user didn't confirm with Windows Hello.");
        if (sig === "unavailable") throw new VaultLocked("Copying a key needs Windows Hello set up on this PC (or turn Ask for Windows Hello to copy off).");
      }
    }
    return this.openValue(L, null, s.value);
  }
  /** The keys chats get, by name (no prompt: the operating system's key opens them). */
  chatSecrets() {
    const f = this.vault();
    if (!f?.secrets) return {};
    const L = this.listKey(f);
    const newest = /* @__PURE__ */ new Map();
    for (const s of Object.values(f.secrets)) {
      const m = this.secretMeta(L, s);
      if (!m) continue;
      const had = newest.get(m.name.toLowerCase());
      if (!had || had.s.updated < s.updated) newest.set(m.name.toLowerCase(), { s, m });
    }
    const out = {};
    for (const { s, m } of newest.values()) {
      if (!m.chats || !s.value.startsWith("L:")) continue;
      try {
        const value = this.openValue(L, null, s.value);
        if (!value.includes("\0")) out[m.name] = value;
      } catch {
      }
    }
    return out;
  }
  neverId(L, origin) {
    return createHmac("sha256", L).update(origin).digest("hex").slice(0, 32);
  }
  /** Signed with its file's name, so a copy under another name is never taken. */
  neverEntry(L, origin, on) {
    const meta = sealAes(L, Buffer.from(origin));
    const updated = (/* @__PURE__ */ new Date()).toISOString();
    return { meta, on, updated, mac: this.sign(L, "never", this.neverId(L, origin), meta, String(on), updated) };
  }
  setNever(origin, on) {
    const f = this.vault();
    if (!f) return;
    const L = this.listKey(f);
    f.never[this.neverId(L, origin)] = this.neverEntry(L, origin, on);
    this.write(f);
  }
  reset() {
    if (!fs45.existsSync(this.file())) return fs45.rmSync(`${this.file()}.bak`, { force: true });
    let opens = false;
    try {
      const f = this.read();
      if (f?.w) this.listKey(f);
      opens = true;
    } catch {
    }
    if (opens) {
      fs45.rmSync(this.file(), { force: true });
      fs45.rmSync(`${this.file()}.bak`, { force: true });
    } else fs45.renameSync(this.file(), `${this.file()}.reset-${Date.now()}`);
  }
  // ------------------------------------------------------------ between the workspace's PCs
  /** Whether the shared keys are exactly this PC's (all of them, not only their id). */
  sameKeys(f, shared) {
    if (!isObj(shared)) return false;
    return shared.id === f.keys.id && shared.pub === f.keys.pub && shared.priv === f.keys.priv && shared.list === f.keys.list;
  }
  /**
   * Brings this PC and the shared folder together: what the other PCs saved or removed comes in
   * (only files signed by the workspace's PCs), what this PC has that the folder lost goes back up.
   */
  merge(files2, pcName) {
    const f = this.vault();
    const changes = [];
    const recovery = isObj(files2["recovery.json"]) && str3(files2["recovery.json"].set, 40) ? files2["recovery.json"].set : null;
    const pcs = Object.entries(files2).filter(([p, v]) => p.startsWith("pcs/") && isObj(v)).map(([, v]) => nameOf(v.name));
    const shared = files2["keys.json"];
    const status = (s) => ({ joined: false, othersHave: false, pcs, requests: [], recovery, waiting: 0, ...s });
    if (!f) return { changes, status: status({ joined: !isObj(shared), othersHave: isObj(shared) }) };
    if (isObj(shared) && !this.sameKeys(f, shared)) {
      if (f.shared) return { changes, status: status({ joined: true, tampered: true }) };
      return { changes, status: status({ othersHave: true, waiting: Object.keys(f.logins).length }) };
    }
    const L = this.listKey(f);
    if (!isObj(shared)) changes.push({ path: "keys.json", value: f.keys, onlyIfAbsent: true });
    else if (!f.shared) f.shared = true;
    for (const [p, v] of Object.entries(files2)) {
      const m = /^removed\/(.+)\.json$/.exec(p);
      if (!m || !isObj(v) || !idOk(m[1]) || v.id !== m[1] || !str3(v.at, 40) || !this.signed(L, v.mac, "removed", m[1], v.at)) continue;
      const mine = f.logins[m[1]] ?? f.secrets?.[m[1]];
      if (mine && mine.updated > v.at) continue;
      delete f.logins[m[1]];
      if (f.secrets) delete f.secrets[m[1]];
      if (!f.removed[m[1]]) f.removed[m[1]] = { id: m[1], at: v.at, mac: v.mac };
    }
    f.secrets ??= {};
    for (const [p, v] of Object.entries(files2)) {
      const m = /^secrets\/(.+)\.json$/.exec(p);
      if (!m || !isObj(v) || !idOk(v.id) || v.id !== m[1] || !str3(v.meta, 4e3) || !str3(v.value, 4e4) || !str3(v.updated, 40)) continue;
      if (!this.signed(L, v.mac, "secret", v.id, v.meta, v.value, v.updated)) continue;
      const removed = f.removed[v.id];
      if (removed && removed.at >= v.updated) {
        changes.push({ path: p, value: null });
        continue;
      }
      if (removed) delete f.removed[v.id];
      const mine = f.secrets[v.id];
      if (!mine || v.updated > mine.updated || v.updated === mine.updated && v.mac > mine.mac)
        f.secrets[v.id] = { id: v.id, meta: v.meta, value: v.value, updated: v.updated, mac: v.mac };
    }
    for (const [id, s] of Object.entries(f.secrets)) {
      const up = files2[`secrets/${id}.json`];
      if (!isObj(up) || up.mac !== s.mac) changes.push({ path: `secrets/${id}.json`, value: s });
    }
    for (const [p, v] of Object.entries(files2)) {
      const m = /^logins\/(.+)\.json$/.exec(p);
      if (!m || !isObj(v) || !idOk(v.id) || v.id !== m[1] || !str3(v.meta) || !str3(v.secret) || !str3(v.updated, 40)) continue;
      if (!this.signed(L, v.mac, "login", v.id, v.meta, v.secret, v.updated)) continue;
      const removed = f.removed[v.id];
      if (removed && removed.at >= v.updated) {
        changes.push({ path: p, value: null });
        continue;
      }
      if (removed) delete f.removed[v.id];
      const mine = f.logins[v.id];
      if (!mine || v.updated > mine.updated || v.updated === mine.updated && v.mac > mine.mac)
        f.logins[v.id] = { id: v.id, meta: v.meta, secret: v.secret, updated: v.updated, mac: v.mac };
    }
    for (const [id, login2] of Object.entries(f.logins)) {
      const up = files2[`logins/${id}.json`];
      if (!isObj(up) || up.mac !== login2.mac) changes.push({ path: `logins/${id}.json`, value: login2 });
    }
    for (const [id, r] of Object.entries(f.removed)) {
      if (!isObj(files2[`removed/${id}.json`])) changes.push({ path: `removed/${id}.json`, value: r });
      if (files2[`logins/${id}.json`] && !f.logins[id]) changes.push({ path: `logins/${id}.json`, value: null });
      if (files2[`secrets/${id}.json`] && !f.secrets?.[id]) changes.push({ path: `secrets/${id}.json`, value: null });
    }
    for (const [p, v] of Object.entries(files2)) {
      const m = /^never\/(.+)\.json$/.exec(p);
      if (!m || !idOk(m[1]) || !isObj(v) || !str3(v.meta, 2e3) || typeof v.on !== "boolean" || !str3(v.updated, 40)) continue;
      if (!this.signed(L, v.mac, "never", m[1], v.meta, String(v.on), v.updated)) continue;
      const mine = f.never[m[1]];
      if (!mine || v.updated > mine.updated) f.never[m[1]] = { meta: v.meta, on: v.on, updated: v.updated, mac: v.mac };
    }
    for (const [nid, n] of Object.entries(f.never)) {
      const up = files2[`never/${nid}.json`];
      if (!isObj(up) || up.mac !== n.mac) changes.push({ path: `never/${nid}.json`, value: n });
    }
    if (!isObj(files2[`pcs/${f.pcId}.json`])) changes.push({ path: `pcs/${f.pcId}.json`, value: { name: nameOf(pcName), added: (/* @__PURE__ */ new Date()).toISOString() } });
    for (const [id, a] of Object.entries(f.answering ?? {})) {
      const req = files2[`requests/${id}.json`];
      if (!fresh(a.created) || !isObj(req) || req.pub !== a.reqPub) delete f.answering[id];
    }
    this.write(f);
    const requests = [];
    for (const [p, v] of Object.entries(files2)) {
      const m = /^requests\/(.+)\.json$/.exec(p);
      if (!m || !idOk(m[1]) || m[1] === f.pcId || !isObj(v) || !str3(v.pub, 200) || !str3(v.commit, 100) || !fresh(v.at)) continue;
      const answer = files2[`answers/${m[1]}.json`];
      const current = isObj(answer) && answer.for === v.pub;
      const mine = (f.answering ?? {})[m[1]];
      const answered = !!mine && current && answer.by === f.pcId && answer.pub === mine.pub;
      requests.push({ pcId: m[1], name: nameOf(v.name), code: answered ? this.answerCode(m[1], files2, mine) : null, answered, answeredElsewhere: current && answer.by !== f.pcId });
    }
    return { changes, status: status({ joined: true, pcs: pcs.includes(nameOf(pcName)) ? pcs : [...pcs, nameOf(pcName)], requests }) };
  }
  // ---- a PC asking to be let in (the new PC)
  /**
   * This PC's request: its own key and a commitment to its number (made again once it's old, and
   * then whatever was said about the old one is cleared, so the other PC answers the new one).
   */
  joinRequest(pcName) {
    if (!this.protector.available()) throw new VaultUnavailable("This PC can't keep passwords encrypted for you right now.");
    const holder = this.read() ?? this.blank();
    let a = holder.asking;
    const changes = [];
    let readable = true;
    if (a)
      try {
        this.protector.decrypt(Buffer.from(a.priv, "base64"));
        this.protector.decrypt(Buffer.from(a.nonce, "base64"));
      } catch {
        readable = false;
      }
    if (!a || !readable || !fresh(a.created, JOIN_VALID_MS - 6e4)) {
      const { publicKey, privateKey } = generateKeyPairSync("x25519");
      const pub = publicKey.export({ type: "spki", format: "der" }).toString("base64");
      const nonce = randomBytes7(16).toString("base64");
      a = {
        priv: this.protector.encrypt(privateKey.export({ type: "pkcs8", format: "der" }).toString("base64")).toString("base64"),
        pub,
        nonce: this.protector.encrypt(nonce).toString("base64"),
        created: (/* @__PURE__ */ new Date()).toISOString(),
        answer: null,
        confirmed: false
      };
      holder.asking = a;
      this.write(holder);
      changes.push(
        { path: `requests/${holder.pcId}.json`, value: { name: nameOf(pcName), pub, commit: commitment(pub, nonce), at: a.created } },
        ...["answers", "reveals", "grants"].map((d) => ({ path: `${d}/${holder.pcId}.json`, value: null }))
      );
    }
    return { changes, state: this.joinState(holder) };
  }
  joinState(f) {
    const a = f.asking;
    const expires = a ? Date.parse(a.created) + JOIN_VALID_MS - 6e4 : 0;
    if (!a?.answer) return { code: null, answeredBy: null, confirmed: false, expires };
    const nonce = this.protector.decrypt(Buffer.from(a.nonce, "base64"));
    return { code: pairingCode(a.pub, a.answer.pub, nonce, a.answer.nonce), answeredBy: a.answer.by, confirmed: !!a.confirmed, expires };
  }
  /**
   * The new PC's side of a sync: an answer to its request taken (then its own number revealed),
   * and, once you've said the codes match, the grant taken. Returns what to upload, where it stands,
   * and whether it was let in.
   */
  async joinStep(files2, preferHello) {
    const f = this.read();
    const a = f?.asking;
    if (!f || !a) return { changes: [], state: null, joined: false };
    const changes = [];
    const answer = files2[`answers/${f.pcId}.json`];
    if (!a.answer && isObj(answer) && str3(answer.pub, 200) && str3(answer.nonce, 100) && fresh(answer.at) && str3(answer.for, 200) && answer.for === a.pub) {
      a.answer = { by: nameOf(answer.name), pub: answer.pub, nonce: answer.nonce };
      this.write(f);
    }
    const nonce = this.protector.decrypt(Buffer.from(a.nonce, "base64"));
    const rev = files2[`reveals/${f.pcId}.json`];
    if (a.answer && fresh(a.created) && !files2[`grants/${f.pcId}.json`] && (!isObj(rev) || rev.nonce !== nonce || rev.for !== a.pub))
      changes.push({ path: `reveals/${f.pcId}.json`, value: { nonce, for: a.pub, at: (/* @__PURE__ */ new Date()).toISOString() } });
    const grant = files2[`grants/${f.pcId}.json`];
    if (a.answer && a.confirmed && isObj(grant) && str3(grant.box)) {
      const got = this.openGrant(f, a, grant.box);
      if (got) {
        const done = await this.adopt(f, got.W, got.L, files2, preferHello);
        return { changes: [...changes, ...done], state: null, joined: true };
      }
    }
    return { changes, state: this.joinState(f), joined: false };
  }
  /** You've checked: the other PC shows the same code. */
  confirmJoin(code) {
    const f = this.read();
    if (!f?.asking?.answer) throw new Error("There's no code to confirm yet.");
    const state = this.joinState(f);
    if (state.code !== code) throw new Error("The code changed. Check it again on both PCs.");
    f.asking.confirmed = true;
    this.write(f);
    return { ...state, confirmed: true };
  }
  openGrant(f, a, box) {
    try {
      const myPriv = createPrivateKey({ key: Buffer.from(this.protector.decrypt(Buffer.from(a.priv, "base64")), "base64"), format: "der", type: "pkcs8" });
      const theirs = createPublicKey({ key: Buffer.from(a.answer.pub, "base64"), format: "der", type: "spki" });
      const nonce = this.protector.decrypt(Buffer.from(a.nonce, "base64"));
      const k = grantKey(diffieHellman({ privateKey: myPriv, publicKey: theirs }), a.pub, a.answer.pub, nonce, a.answer.nonce);
      const got = JSON.parse(openAes(k, box).toString("utf8"));
      if (!got.w || !got.l) return null;
      return { W: Buffer.from(got.w, "base64"), L: Buffer.from(got.l, "base64") };
    } catch {
      return null;
    }
  }
  blank() {
    return { v: 4, pcId: newId2(), listKey: "", lock: "os", lockData: "", w: "", keys: { v: 1, id: "", pub: "", priv: "", list: "", created: "" }, logins: {}, removed: {}, never: {} };
  }
  // ---- a PC that has the passwords, answering one that asks
  /** Answers a PC that asks: this PC's own key and number for it (the code shows once it reveals its number). */
  answer(pcId, files2, byName) {
    const f = this.vault();
    const req = files2[`requests/${pcId}.json`];
    if (!f || !this.sameKeys(f, files2["keys.json"]) || !idOk(pcId) || !isObj(req) || !str3(req.pub, 200) || !str3(req.commit, 100) || !fresh(req.at)) return [];
    const existing = files2[`answers/${pcId}.json`];
    if (isObj(existing) && existing.for === req.pub) return [];
    const seen = f.answered;
    const recent = seen && fresh(seen.since, 60 * 6e4) ? seen : { count: 0, since: (/* @__PURE__ */ new Date()).toISOString() };
    if (recent.count >= MAX_ANSWERS) throw new Error("This PC has answered three requests this hour, so it waits before answering more. If you didn't ask from another PC, send these away with Not me.");
    f.answered = { count: recent.count + 1, since: recent.since };
    const { publicKey, privateKey } = generateKeyPairSync("x25519");
    const pub = publicKey.export({ type: "spki", format: "der" }).toString("base64");
    const nonce = randomBytes7(16).toString("base64");
    const priv = this.protector.encrypt(privateKey.export({ type: "pkcs8", format: "der" }).toString("base64")).toString("base64");
    f.answering = { ...f.answering ?? {}, [pcId]: { priv, pub, nonce, created: (/* @__PURE__ */ new Date()).toISOString(), reqPub: req.pub, reqCommit: req.commit, reqName: nameOf(req.name) } };
    this.write(f);
    return [{ path: `answers/${pcId}.json`, value: { by: f.pcId, name: nameOf(byName), pub, nonce, for: req.pub, at: (/* @__PURE__ */ new Date()).toISOString() } }];
  }
  /**
   * The code this PC shows for a request it answered: once the asking PC's number is in and
   * matches what it committed to when this PC answered. Only the request kept then counts, never
   * the repository's copy now (someone could change it after seeing this PC's number).
   */
  answerCode(pcId, files2, mine) {
    const rev = files2[`reveals/${pcId}.json`];
    if (!isObj(rev) || !str3(rev.nonce, 100) || rev.for !== mine.reqPub) return null;
    if (!eq(commitment(mine.reqPub, rev.nonce), mine.reqCommit)) return null;
    return pairingCode(mine.reqPub, mine.pub, rev.nonce, mine.nonce);
  }
  /** Lets a PC in that shows the same code (B14): Windows Hello asks first; W and L go sealed to what both PCs said. */
  async approve(pcId, code, files2) {
    const f = this.vault();
    if (!f || !this.sameKeys(f, files2["keys.json"])) throw new VaultUnavailable("This PC doesn't have this workspace's passwords to share.");
    const mine = (f.answering ?? {})[pcId];
    if (!mine || !fresh(mine.created)) throw new Error("That request has expired. Ask the other PC to show its code again.");
    const shown2 = this.answerCode(pcId, files2, mine);
    if (!shown2 || shown2 !== code) throw new Error("The code changed. Check it again on both PCs.");
    const revNonce = files2[`reveals/${pcId}.json`].nonce;
    const { W } = await this.unlock(f, `Let a PC named ${mine.reqName} have this workspace's passwords`);
    const now = this.vault();
    if (!now || now.keys.id !== f.keys.id || now.answering?.[pcId]?.pub !== mine.pub) throw new Error("The saved passwords changed meanwhile. Try again.");
    const L = this.listKey(now);
    const myPriv = createPrivateKey({ key: Buffer.from(this.protector.decrypt(Buffer.from(mine.priv, "base64")), "base64"), format: "der", type: "pkcs8" });
    const theirs = createPublicKey({ key: Buffer.from(mine.reqPub, "base64"), format: "der", type: "spki" });
    const k = grantKey(diffieHellman({ privateKey: myPriv, publicKey: theirs }), mine.reqPub, mine.pub, revNonce, mine.nonce);
    const box = sealAes(k, Buffer.from(JSON.stringify({ w: W.toString("base64"), l: L.toString("base64") })));
    delete now.answering[pcId];
    this.write(now);
    return [
      { path: `grants/${pcId}.json`, value: { box, at: (/* @__PURE__ */ new Date()).toISOString() } },
      { path: `requests/${pcId}.json`, value: null },
      { path: `answers/${pcId}.json`, value: null },
      { path: `reveals/${pcId}.json`, value: null }
    ];
  }
  decline(pcId) {
    if (!idOk(pcId)) return [];
    const f = this.vault();
    if (f?.answering?.[pcId]) {
      delete f.answering[pcId];
      this.write(f);
    }
    return ["requests", "answers", "reveals"].map((d) => ({ path: `${d}/${pcId}.json`, value: null }));
  }
  /**
   * Takes the workspace's keys (from a grant, or the recovery phrase): checked against the shared
   * ones (the public key must be the private key's own), then W locked here. Passwords this PC
   * saved on its own are opened and sealed again to the workspace's.
   */
  async adopt(f, W, L, files2, preferHello) {
    const shared = files2["keys.json"];
    if (!isObj(shared) || !str3(shared.id, 80) || !str3(shared.pub) || !str3(shared.priv) || !str3(shared.list) || !str3(shared.created, 40)) throw new VaultUnavailable("The workspace's passwords aren't in its repository yet.");
    try {
      const priv = openAes(W, shared.priv);
      if (!openAes(W, shared.list).equals(L)) throw new Error("list key");
      const derived = createPublicKey(createPrivateKey({ key: priv, format: "der", type: "pkcs8" })).export({ type: "spki", format: "der" }).toString("base64");
      if (derived !== shared.pub) throw new Error("public key");
    } catch {
      throw new VaultUnavailable("Those keys don't open this workspace's passwords.");
    }
    const keys = { v: 1, id: shared.id, pub: shared.pub, priv: shared.priv, list: shared.list, created: shared.created };
    const own = [];
    let lockKey;
    let lockFields = { lock: f.lock, lockData: f.lockData };
    let opened = null;
    if (f.w) {
      opened = await this.unlock(f, "Add this PC to the workspace's saved passwords");
      lockKey = opened.lockKey;
    } else {
      const made = await this.newLock(preferHello, "Lock this workspace's saved passwords on this PC");
      lockKey = made.key;
      lockFields = { lock: made.lock, lockData: made.lockData };
    }
    const cur = this.read() ?? f;
    if ((cur.w || "") !== (f.w || "") || cur.pcId !== f.pcId) throw new Error("The saved passwords changed meanwhile. Try again.");
    const ownKeys = [];
    if (opened && cur.keys.id !== keys.id) {
      const oldL = this.listKey(cur);
      for (const l of Object.values(cur.logins)) {
        const m = this.meta(oldL, l);
        if (m) own.push({ meta: m, password: this.openSecret(opened.priv, l.secret), id: l.id });
      }
      for (const s of Object.values(cur.secrets ?? {})) {
        const m = this.secretMeta(oldL, s);
        if (m) ownKeys.push({ meta: m, value: this.openValue(oldL, opened.priv, s.value), id: s.id });
      }
    }
    f = cur;
    const next = { ...f, listKey: this.protector.encrypt(L.toString("base64")).toString("base64"), ...lockFields, w: sealAes(lockKey, W), keys, shared: true, logins: {}, removed: {}, never: {}, asking: null, answering: {}, tries: null };
    for (const o of own) next.logins[o.id] = this.sealLogin(next, L, o.id, o.meta, o.password);
    next.secrets = {};
    for (const o of ownKeys) next.secrets[o.id] = this.sealSecret(next, L, o.id, o.meta, o.value);
    this.write(next, { backup: false });
    return ["grants", "requests", "answers", "reveals"].map((d) => ({ path: `${d}/${f.pcId}.json`, value: null }));
  }
  // ---- the recovery phrase
  async newRecovery(files2, byName) {
    const f = this.vault();
    if (!f || !this.sameKeys(f, files2["keys.json"])) throw new VaultUnavailable("Save a password first: there's nothing to recover yet.");
    const { W } = await this.unlock(f, "Make a recovery phrase for this workspace's saved passwords");
    const L = this.listKey(f);
    const words = newPhrase();
    const salt = randomBytes7(16);
    const key = await phraseKey(words, salt);
    const wrapped = sealAes(key, Buffer.from(JSON.stringify({ w: W.toString("base64"), l: L.toString("base64"), keys: f.keys.id })));
    const set = (/* @__PURE__ */ new Date()).toISOString();
    return { words, change: { path: "recovery.json", value: { v: 1, salt: salt.toString("base64"), wrapped, keys: f.keys.id, set, by: nameOf(byName), mac: this.sign(L, "recovery", salt.toString("base64"), wrapped, f.keys.id, set) } } };
  }
  /** Whether the recovery phrase in the repository is one of the workspace's own (signed): one someone else put there would let nobody in. */
  recoveryOk(files2) {
    const f = this.vault();
    const rec = files2["recovery.json"];
    if (!f || !isObj(rec)) return null;
    return str3(rec.salt, 100) && str3(rec.wrapped) && str3(rec.keys, 80) && str3(rec.set, 40) && this.signed(this.listKey(f), rec.mac, "recovery", rec.salt, rec.wrapped, rec.keys, rec.set);
  }
  /**
   * After someone replaced the workspace's keys in the repository (`tampered`): this PC's own go
   * back up, so its PCs carry on syncing. Their files, not signed with these keys, are ignored.
   */
  republishKeys() {
    const f = this.vault();
    if (!f?.shared) return [];
    return [{ path: "keys.json", value: f.keys }];
  }
  async useRecovery(text, files2, preferHello) {
    const existing = this.vault();
    if (existing && this.sameKeys(existing, files2["keys.json"])) throw new Error("This PC already has this workspace's passwords.");
    const f = this.read() ?? this.blank();
    const tries = f.tries;
    if (tries && tries.count >= MAX_TRIES && Date.now() - Date.parse(tries.since) < 60 * 6e4) throw new VaultLocked("Five wrong tries in a row: try again in an hour.");
    const rec = files2["recovery.json"];
    if (!isObj(rec) || !str3(rec.salt, 100) || !str3(rec.wrapped)) throw new VaultUnavailable("No recovery phrase has been set for this workspace.");
    const words = readPhrase(text);
    if (!words) throw new Error("One of the words isn't a recovery phrase word: check the spelling, and that there are 12.");
    let got;
    try {
      got = JSON.parse(openAes(await phraseKey(words, Buffer.from(rec.salt, "base64")), rec.wrapped).toString("utf8"));
    } catch {
      const t = f.tries && Date.now() - Date.parse(f.tries.since) < 60 * 6e4 ? f.tries : { count: 0, since: (/* @__PURE__ */ new Date()).toISOString() };
      f.tries = { count: t.count + 1, since: t.since };
      this.write(f);
      throw new VaultLocked("Those words don't match this workspace's recovery phrase.");
    }
    return this.adopt(f, Buffer.from(got.w, "base64"), Buffer.from(got.l, "base64"), files2, preferHello);
  }
  pcId() {
    return this.read()?.pcId ?? null;
  }
  waiting() {
    const f = this.vault();
    return f ? Object.keys(f.logins).length : 0;
  }
};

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
var SECRET_FIELD = String.raw`
  function secretField(el) {
    if (window.__cvFilledEls && window.__cvFilledEls.has(el)) return true;
    if (window.__cvFilled && typeof el.value === "string" && el.value && el.value === window.__cvFilled) return true;
    // "cardNumber", "card_number" and "card-number" all read as the words "card number".
    const name = (el.id + " " + (el.getAttribute("name") || "")).replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_\-.]+/g, " ");
    return el.type === "password" ||
      /(?:^|\s)(?:current-password|new-password|one-time-code|cc-number|cc-csc|cc-exp|cc-exp-month|cc-exp-year)(?:\s|$)/i.test(el.autocomplete || "") ||
      /(?:^|\s)(?:password|passwd|pwd|pass|passcode|pin|otp|totp|mfa|2fa|cvc|cvv|csc|card ?(?:number|num|no)|cc ?(?:number|num|no)|security ?code|verification ?code)(?:\s|$)/i.test(name);
  }
`;
var REF_OF = String.raw`
  function refOf(el) {
    const refs = window.__cvRefs || (window.__cvRefs = []);
    const ids = window.__cvRefIds || (window.__cvRefIds = new WeakMap());
    const n = ids.get(el);
    if (n && refs[n - 1] === el) return n;
    if (refs.length >= 20000) refs.length = 0;
    refs.push(el);
    ids.set(el, refs.length);
    return refs.length;
  }
`;
var TREE = String.raw`
  ${SECRET_FIELD}
  ${REF_OF}
  const clean = (v) => (v || "").replace(/\s+/g, " ").trim();
  const INTERACTIVE = 'a[href], button, input:not([type=hidden]), textarea, select, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=checkbox], [role=radio], [role=switch], [role=option], [role=slider], [role=combobox], [role=textbox], [role=searchbox], [contenteditable=""], [contenteditable=true], label:has(input[type=file]), [onclick], [tabindex]:not([tabindex="-1"])';
  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "HEAD", "META", "LINK", "BR", "WBR"]);
  // Named by what they show (their text), and not looked into further.
  const LEAF = new Set(["button", "link", "img", "heading", "textbox", "searchbox", "spinbutton", "checkbox", "radio", "switch", "slider", "menuitem", "menuitemcheckbox", "menuitemradio", "tab", "option", "file"]);
  const TEXT_NAMED = new Set(["button", "link", "heading", "paragraph", "label", "cell", "columnheader", "option", "menuitem", "menuitemcheckbox", "menuitemradio", "tab", "generic", "switch", "checkbox", "radio", "summary"]);
  const TAGS = { NAV: "navigation", MAIN: "main", HEADER: "banner", FOOTER: "contentinfo", ASIDE: "complementary", FORM: "form", DIALOG: "dialog", UL: "list", OL: "list", LI: "listitem", TABLE: "table", TR: "row", TD: "cell", TH: "columnheader", P: "paragraph", LABEL: "label", OPTION: "option", IFRAME: "iframe", CANVAS: "canvas", TEXTAREA: "textbox", SUMMARY: "button", IMG: "img", ARTICLE: "article" };
  function roleOf(el) {
    const own = (el.getAttribute("role") || "").split(" ")[0];
    if (own && own !== "presentation" && own !== "none") return own;
    const tag = el.tagName;
    if (tag === "A") return el.hasAttribute("href") ? "link" : null;
    if (/^H[1-6]$/.test(tag)) return "heading";
    if (tag === "BUTTON") return "button";
    if (tag === "SELECT") return el.multiple ? "listbox" : "combobox";
    if (tag === "INPUT") {
      const t = (el.type || "text").toLowerCase();
      return { checkbox: "checkbox", radio: "radio", button: "button", submit: "button", reset: "button", image: "button", range: "slider", search: "searchbox", number: "spinbutton", file: "file", color: "button" }[t] || "textbox";
    }
    if (tag === "SECTION" && (el.hasAttribute("aria-label") || el.hasAttribute("aria-labelledby"))) return "region";
    if (el.isContentEditable && (el.getAttribute("contenteditable") === "" || el.getAttribute("contenteditable") === "true")) return "textbox";
    return TAGS[tag] || null;
  }
  function ownText(el) {
    let t = "";
    for (const n of el.childNodes) if (n.nodeType === 3) t += n.nodeValue + " ";
    return clean(t);
  }
  function nameOf(el, role) {
    const aria = clean(el.getAttribute("aria-label"));
    if (aria) return aria;
    const by = el.getAttribute("aria-labelledby");
    if (by) {
      const t = clean(by.split(/\s+/).map((id) => document.getElementById(id)?.innerText || "").join(" "));
      if (t) return t;
    }
    if (el.tagName === "IMG") return clean(el.getAttribute("alt") || el.getAttribute("title"));
    if (el.tagName === "INPUT" && ["submit", "button", "reset"].includes(el.type)) return clean(el.value);
    if (el.tagName === "INPUT" && el.type === "image") return clean(el.alt || el.value);
    if (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName)) {
      const label = el.labels && el.labels[0] ? clean(el.labels[0].innerText) : "";
      return label || clean(el.getAttribute("placeholder")) || clean(el.getAttribute("title")) || clean(el.getAttribute("name"));
    }
    if (TEXT_NAMED.has(role)) return clean(el.innerText).slice(0, 150) || clean(el.getAttribute("title"));
    return ownText(el).slice(0, 150) || clean(el.getAttribute("title"));
  }
  function visible(el) {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
  }
  function attrs(el, role) {
    const out = [];
    const secret = (el.tagName === "INPUT" || el.tagName === "TEXTAREA") && secretField(el);
    if (el.tagName === "A" && el.href) out.push('href="' + el.href.slice(0, 300) + '"');
    if (el.tagName === "INPUT" && el.type && el.type !== "text") out.push('type="' + el.type + '"');
    if (el.getAttribute("placeholder") && clean(el.getAttribute("placeholder")) !== nameOf(el, role)) out.push('placeholder="' + clean(el.getAttribute("placeholder")).slice(0, 100) + '"');
    if (secret) out.push("(password or code field: its value is never read)");
    else if ((el.tagName === "INPUT" && !["checkbox", "radio", "button", "submit", "reset", "image", "file"].includes(el.type)) || el.tagName === "TEXTAREA") {
      if (el.value) out.push('value="' + String(el.value).slice(0, 200).replace(/\s+/g, " ") + '"');
    } else if (el.tagName === "SELECT") {
      const o = el.options[el.selectedIndex];
      if (o) out.push('value="' + clean(o.text).slice(0, 100) + '"');
    }
    if (role === "checkbox" || role === "radio" || role === "switch" || role === "menuitemcheckbox" || role === "menuitemradio") {
      const checked = el.tagName === "INPUT" ? el.checked : el.getAttribute("aria-checked") === "true";
      out.push(checked ? "checked" : "unchecked");
    }
    if (el.tagName === "OPTION" && el.selected) out.push("selected");
    if (el.hasAttribute("aria-expanded")) out.push("expanded=" + el.getAttribute("aria-expanded"));
    if (el.disabled || el.getAttribute("aria-disabled") === "true") out.push("disabled");
    return out.join(" ");
  }
  /** The tree under root: [{ level, ref, role, name, attrs }], interactive ones only (flat) when asked. */
  function tree(root, filter, maxDepth, limit) {
    const nodes = [];
    const walk = (el, level) => {
      if (nodes.length >= limit || SKIP.has(el.tagName)) return;
      if (el.tagName === "INPUT" && el.type === "hidden") return;
      if (el.id === "__cv-agent") return;
      let role = roleOf(el);
      const interactive = el.matches(INTERACTIVE);
      let include;
      if (filter === "interactive") include = interactive && visible(el);
      else {
        if (!role && (interactive || ownText(el))) role = "generic";
        include = !!role;
      }
      let next = level;
      if (include) {
        role = role || "generic";
        nodes.push({ level: filter === "interactive" ? 0 : level, ref: refOf(el), role, name: nameOf(el, role), attrs: attrs(el, role), interactive });
        next = level + 1;
        if (LEAF.has(role)) return;
      }
      if (filter !== "interactive" && next > maxDepth) return;
      for (const c of el.children) walk(c, next);
      if (el.shadowRoot) for (const c of el.shadowRoot.children) walk(c, next);
    };
    walk(root, 0);
    return nodes;
  }
  function rootFor(ref) {
    if (ref == null) return document.body || document.documentElement;
    const el = (window.__cvRefs || [])[ref - 1];
    return el && el.isConnected ? el : null;
  }
`;
var READ_TREE = (opts) => String.raw`(() => {
  ${TREE}
  const o = ${JSON.stringify(opts)};
  const root = rootFor(o.ref);
  if (!root) return { error: 'No element found with reference: "ref_' + o.ref + '". The element may no longer be on the page, or the reference may be from an earlier page or another tab. Read the page again (read_page or find) for current references.' };
  const nodes = tree(root, o.filter, o.depth, 20000);
  const text = nodes.map((n) => "  ".repeat(n.level) + n.role + (n.name ? ' "' + n.name.replace(/"/g, "'") + '"' : "") + " [ref_" + n.ref + "]" + (n.attrs ? " " + n.attrs : "")).join("\n");
  return { title: document.title, url: location.href, viewport: innerWidth + "x" + innerHeight, text };
})()`;
var FIND = (query2) => String.raw`(() => {
  ${TREE}
  const STOP = new Set(["the", "a", "an", "of", "for", "to", "in", "on", "with", "and", "or", "that", "this", "is", "it", "its", "containing", "element", "elements", "called", "named", "labelled", "labeled", "says", "text"]);
  const ALSO = { textbox: "field input box text bar", searchbox: "search field input box bar", spinbutton: "number field input box", combobox: "dropdown select menu list", listbox: "list select", link: "link", button: "button btn", checkbox: "checkbox check box tick", radio: "radio option", switch: "switch toggle", img: "image picture icon photo", heading: "heading title header", file: "file upload attach input" };
  const words = ${JSON.stringify(query2)}.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 && !STOP.has(w));
  if (!words.length) return { total: 0, matches: [] };
  const scored = [];
  for (const n of tree(document.body || document.documentElement, "all", 1000, 20000)) {
    const hay = (n.role + " " + (ALSO[n.role] || "") + " " + n.name + " " + n.attrs).toLowerCase();
    const hit = words.filter((w) => hay.includes(w));
    if (!hit.length) continue;
    // Its name or hints matching counts more than its role alone; something to act on first.
    const named = words.filter((w) => (n.name + " " + n.attrs).toLowerCase().includes(w)).length;
    scored.push({ n, hit, score: hit.length * 2 + named + (n.interactive ? 0.5 : 0) });
  }
  scored.sort((a, b) => b.score - a.score);
  const best = scored.length ? scored[0].score : 0;
  // Only those close to the best match (a query of three words isn't met by one of them).
  const kept = scored.filter((s) => s.score >= Math.min(best, Math.max(2, best - 2)));
  return { total: kept.length, matches: kept.slice(0, 20).map((s) => ({ ref: s.n.ref, role: s.n.role, name: s.n.name.slice(0, 100), attrs: s.n.attrs.slice(0, 120), why: "matches " + s.hit.join(", ") })) };
})()`;
var PAGE_TEXT = String.raw`(() => {
  const clean = (v) => (v || "").replace(/\s+/g, " ").trim();
  const body = document.body || document.documentElement;
  const main = document.querySelector("main, article, [role=main]");
  const src = main && clean(main.innerText).length >= 200 ? main : body;
  return { title: document.title, url: location.href, source: src.tagName.toLowerCase(), fellBack: !!main && src === body, text: (src.innerText || "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim() };
})()`;
var POINT_TARGET = (x, y) => String.raw`(() => {
  ${REF_OF}
  const x = ${Math.round(x)}, y = ${Math.round(y)};
  if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return null;
  const hit = document.elementFromPoint(x, y);
  if (!hit || hit === document.documentElement) return null;
  // The nearest thing you act on, never a whole dialog or row.
  const sel = 'a[href], button, input:not([type=hidden]), textarea, select, summary, label, [role=button], [role=link], [role=tab], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option], [role=checkbox], [role=radio], [role=switch], [role=slider], [role=treeitem], [contenteditable=""], [contenteditable=true]';
  const canvas = hit.closest("canvas");
  const el = canvas || hit.closest(sel) || hit;
  return { ref: refOf(el), canvas: !!canvas };
})()`;
var LOCATE = (ref) => String.raw`(() => {
  const el = (window.__cvRefs || [])[${ref} - 1];
  if (!el || !el.isConnected) return null;
  el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  const r = el.getBoundingClientRect();
  const name = (el.getAttribute("aria-label") || el.innerText || el.getAttribute("placeholder") || el.getAttribute("title") || "").replace(/\s+/g, " ").trim().slice(0, 60);
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, top: r.top, width: r.width, height: r.height, name, shown: el.getClientRects().length > 0 && r.width > 0 && r.height > 0 };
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
var TARGET_STATE = String.raw`
  ${SECRET_FIELD}
  function activeTarget() {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return el;
  }
  function target(ref) {
    return ref === null ? activeTarget() : (window.__cvRefs || [])[ref - 1];
  }
  function describe(el) {
    const clean = (v) => (v || "").replace(/\s+/g, " ").trim();
    const button = el.tagName === "INPUT" && ["submit", "button", "reset", "image"].includes(el.type);
    const text = clean(el.innerText) || (button ? clean(el.value || el.alt) : ""), label = clean(el.getAttribute("aria-label"));
    // What you see first; a different label the page gave it is shown too, so it can't pass as something else.
    const name = text && label && label !== text ? text + ' (labelled "' + label + '")' : text || label || clean(el.getAttribute("placeholder")) || clean(el.getAttribute("title")) || clean(el.getAttribute("name"));
    const web = (u) => (/^https?:/i.test(u || "") ? u : "");
    const submitter = (el.tagName === "BUTTON" && el.type === "submit") || (el.tagName === "INPUT" && ["submit", "image"].includes(el.type));
    const entry = el.tagName === "INPUT" && !submitter && !!el.form;
    return {
      name: name.slice(0, 160),
      // Where it can take the page: a link's address, or the form a submit button (or Enter in its field) sends.
      destination: web(el.href) || (submitter ? web(el.formAction) : entry ? web(el.form.action) : ""),
      type: el.type || el.tagName,
      secret: secretField(el) || (el.tagName === "INPUT" && el.type === "file"),
    };
  }
  function confirmed(ref) {
    const saved = window.__cvTarget;
    const el = target(ref);
    return !!saved && saved.ref === ref && saved.url === location.href && el?.isConnected && saved.el === el
      && saved.description === JSON.stringify(describe(el));
  }
`;
var PREPARE_TARGET = (ref) => String.raw`(() => {
  ${TARGET_STATE}
  const ref = ${JSON.stringify(ref)}, el = target(ref);
  if (!el?.isConnected) return null;
  const description = describe(el);
  window.__cvTarget = { ref, el, url: location.href, description: JSON.stringify(description) };
  // The words on the buttons of its form (Enter in a field sends the form: Auto reads these too).
  const clean = (v) => (v || "").replace(/\s+/g, " ").trim();
  const form = el.form || el.closest("form");
  const formWords = form ? [...form.querySelectorAll("button,input[type=submit],input[type=image]")].map((b) => clean(b.innerText || b.value || b.getAttribute("aria-label") || b.alt)).join(" ").slice(0, 300) : "";
  // A frame's address now: its own when it can be read (the same site), else what the page says it loads.
  let frameUrl = "";
  if (el.matches("iframe,frame")) {
    try { frameUrl = el.contentWindow.location.href; } catch {}
    if (!frameUrl) frameUrl = el.src || "";
  }
  return { ...description, formWords, frame: el.matches("iframe,frame"), frameUrl, file: el.matches("input[type=file]"), editable: el.isContentEditable || el.matches("textarea,input:not([type=button],[type=checkbox],[type=radio],[type=reset],[type=submit],[type=file],[type=image],[type=range],[type=color])") };
})()`;
var HIT_TEST = (ref, x, y) => String.raw`(() => {
  ${TARGET_STATE}
  const ref = ${ref};
  if (!confirmed(ref)) return "changed";
  const el = target(ref);
  if (secretField(el) || el.type === "file") return "sensitive";
  const hit = document.elementFromPoint(${Math.round(x)}, ${Math.round(y)});
  if (!hit) return "covered";
  const host = el.getRootNode() instanceof ShadowRoot ? el.getRootNode().host : null;
  return hit === el || el.contains(hit) || hit === host || (hit.contains(el) && hit.closest("label") === hit) ? "ok" : "covered";
})()`;
var TYPE_ACTIVE = (text) => String.raw`(() => {
  ${TARGET_STATE}
  if (!confirmed(null)) return "changed";
  const field = activeTarget();
  if (!field || field === document.body) return "nothing";
  if (secretField(field) || field.type === "file") return "password";
  if (field.matches("iframe,frame")) return "frame";
  const editable = field.isContentEditable || field.matches("textarea,input:not([type=button],[type=checkbox],[type=radio],[type=reset],[type=submit],[type=file],[type=image],[type=range],[type=color])");
  if (!editable) return "unsupported";
  return document.execCommand("insertText", false, ${JSON.stringify(text)}) ? "ok" : "unsupported";
})()`;
var FOCUS_STATE = String.raw`(() => {
  ${TARGET_STATE}
  const el = activeTarget();
  if (!el || el === document.body) return { secret: false, frame: false };
  return { secret: secretField(el) || el.type === "file", frame: el.matches("iframe,frame") };
})()`;
var SCROLL_AT = (x, y, dx, dy) => String.raw`(() => {
  let el = ${x == null ? "null" : `document.elementFromPoint(${Math.round(x)}, ${Math.round(y ?? 0)})`};
  const page = (e) => !e || e === document.body || e === document.documentElement;
  while (!page(el)) {
    const s = getComputedStyle(el);
    if (/(auto|scroll|overlay)/.test(s.overflowY + " " + s.overflowX) && (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)) break;
    el = el.parentElement;
  }
  const box = page(el) ? null : el;
  const at = () => (box ? [box.scrollLeft, box.scrollTop] : [scrollX, scrollY]);
  const before = at();
  (box || window).scrollBy({ left: ${dx}, top: ${dy}, behavior: "instant" });
  const after = at();
  return { moved: after[0] !== before[0] || after[1] !== before[1], page: [Math.round(scrollX), Math.round(scrollY)] };
})()`;
var FORM_SET = (ref, value) => String.raw`(() => {
  ${TARGET_STATE}
  const ref = ${ref}, v = ${JSON.stringify(value)};
  if (!confirmed(ref)) return { changed: true };
  const o = target(ref);
  const sensitive = secretField(o) || (o instanceof HTMLInputElement && (o.type === "hidden" || o.type === "file"));
  if (sensitive) return { sensitive: true };
  const events = (e) => { e.dispatchEvent(new Event("input", { bubbles: true, composed: true })); e.dispatchEvent(new Event("change", { bubbles: true })); };
  const setValue = (e, s) => {
    const own = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), "value");
    if (own && own.set) own.set.call(e, s); else e.value = s;
  };
  if (o.matches(":disabled")) return { error: "The element is disabled, so it can't be changed." };
  if (o instanceof HTMLSelectElement) {
    const before = o.value, s = String(v), opts = [...o.options];
    const i = opts.findIndex((x) => x.value === s || x.text === s || x.text.trim() === s.trim());
    if (i < 0) return { error: 'Option "' + s + '" not found. Available options: ' + opts.map((x) => '"' + x.text + '" (value: "' + x.value + '")').join(", ") };
    o.selectedIndex = i;
    o.focus();
    events(o);
    return { output: 'Selected option "' + s + '" in dropdown (previous: "' + before + '")' };
  }
  if (o instanceof HTMLInputElement && (o.type === "checkbox" || o.type === "radio")) {
    if (o.type === "checkbox" && typeof v !== "boolean") return { error: "Checkbox requires a boolean value (true/false)" };
    const want = o.type === "radio" ? true : v;
    const before = o.checked;
    if (o.checked !== want) { o.focus(); o.click(); }
    if (o.checked !== want) return { error: "After the click, the " + o.type + " is still " + (o.checked ? "checked" : "unchecked") + ". The page may have refused the change. Take a screenshot before trying again." };
    return { output: o.type === "radio" ? "Radio button selected (previous: " + (before ? "selected" : "not selected") + ")" : "Checkbox " + (o.checked ? "checked" : "unchecked") + " (previous: " + (before ? "checked" : "unchecked") + ")" };
  }
  if (o instanceof HTMLInputElement && (o.type === "range" || o.type === "number")) {
    const before = o.value, n = Number(v);
    if (isNaN(n) && v !== "") return { error: (o.type === "range" ? "Range" : "Number") + " input requires a numeric value" };
    setValue(o, String(v));
    o.focus();
    events(o);
    return { output: "Set " + (o.type === "range" ? "range" : "number input") + " to " + o.value + " (previous: " + before + ")" };
  }
  if (o instanceof HTMLInputElement || o instanceof HTMLTextAreaElement) {
    const before = o.value;
    setValue(o, String(v));
    o.focus();
    events(o);
    return { output: "Set " + (o instanceof HTMLTextAreaElement ? "textarea" : o.type || "text") + ' value to "' + o.value + '" (previous: "' + before + '")' };
  }
  if (o.isContentEditable) {
    o.focus();
    const range = document.createRange();
    range.selectNodeContents(o);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.execCommand("insertText", false, String(v));
    return { output: 'Set the editable text to "' + String(v).slice(0, 200) + '"' };
  }
  return { error: 'Element type "' + o.tagName + '" is not a supported form input' };
})()`;
var SECRET_FILLED = String.raw`(() => {
  ${SECRET_FIELD}
  function filled(root) {
    for (const field of root.querySelectorAll("input,textarea")) if (secretField(field) && field.value) return true;
    for (const host of root.querySelectorAll("*")) if (host.shadowRoot && filled(host.shadowRoot)) return true;
    for (const frame of root.querySelectorAll("iframe,frame")) {
      let doc = null;
      try { doc = frame.contentDocument; } catch {}
      if (doc && filled(doc)) return true;
    }
    return false;
  }
  return filled(document);
})()`;
var MARK_UPLOAD = (ref, nonce) => String.raw`(() => {
  ${TARGET_STATE}
  const ref = ${ref};
  if (!confirmed(ref)) return "changed";
  const el = target(ref);
  const only = (scope) => { const all = scope ? [...scope.querySelectorAll("input[type=file]")] : []; return all.length === 1 ? all[0] : null; };
  const input = el.matches("input[type=file]") ? el : only(el) || (el.htmlFor ? document.getElementById(el.htmlFor) : null) || only(el.closest("form"));
  if (!input || !input.matches("input[type=file]") || input.disabled) return null;
  // null: only whether there is one (before you're asked); a nonce: marked for the app (after).
  const nonce = ${JSON.stringify(nonce)};
  if (nonce) {
    document.querySelectorAll("[data-cv-upload]").forEach((n) => n.removeAttribute("data-cv-upload"));
    input.setAttribute("data-cv-upload", nonce);
  }
  return { multiple: !!input.multiple, accept: input.accept || "" };
})()`;
var SENSITIVE_FRAME_HOST = /(?:^|\.)(?:paypal\.com|stripe\.com|stripe\.network|braintreegateway\.com|adyen\.com|checkout\.com|squareup\.com|squarecdn\.com|recurly\.com|auth0\.com|okta\.com|oktacdn\.com|accounts\.google\.com|appleid\.apple\.com|id\.atlassian\.com|login\.microsoftonline\.com|login\.live\.com)$|(?:^|[.-])(?:login|signin|auth|auth0|sso|pay|payment|payments|checkout|secure|billing)[.-]/i;
var CAN_CAPTURE = String.raw`(() => {
  ${SECRET_FIELD}
  const SENSITIVE_FRAME = new RegExp(${JSON.stringify(SENSITIVE_FRAME_HOST.source)}, "i");
  function visible(el) {
    const r = el.getBoundingClientRect();
    return r.width && r.height && getComputedStyle(el).visibility !== "hidden";
  }
  function safe(root) {
    for (const field of root.querySelectorAll("input,textarea")) {
      if (secretField(field) && visible(field)) return false;
    }
    for (const host of root.querySelectorAll("*")) {
      if (host.shadowRoot && !safe(host.shadowRoot)) return false;
    }
    for (const frame of root.querySelectorAll("iframe,frame")) {
      if (!visible(frame)) continue;
      let doc = null;
      try { doc = frame.contentDocument; } catch {}
      if (doc) { if (!safe(doc)) return false; continue; }
      let host = "";
      try { host = new URL(frame.src, location.href).hostname; } catch {}
      // Another site's frame can't be looked into: only a sign-in or payment one stops the picture.
      if (!host || SENSITIVE_FRAME.test(host)) return false;
    }
    return true;
  }
  return safe(document);
})()`;
var WATCH_LOGIN = String.raw`(() => {
  if (window.__cvWatching) return true;
  window.__cvWatching = true;
  const grab = (from) => {
    const form = from && from.closest ? from.closest("form") : null;
    const scope = form || document;
    const pws = [...scope.querySelectorAll("input[type=password]")].filter((f) => f.value);
    const pw = pws.find((f) => /new-password/i.test(f.autocomplete || "")) || pws.find((f) => /current-password/i.test(f.autocomplete || "")) || (pws.length > 1 ? pws[pws.length - 1] : pws[0]);
    if (!pw || pw.value === window.__cvFilled) return;
    const fields = [...scope.querySelectorAll("input")].filter((f) => !["password", "hidden", "submit", "button", "checkbox", "radio", "image", "file"].includes(f.type) && f.value);
    const before = fields.filter((f) => f.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING);
    const user = fields.find((f) => /username|email/i.test(f.autocomplete || "")) || before.find((f) => f.type === "email") || before[before.length - 1] || fields[0];
    // Each sign-in you send is numbered: only the latest one is ever offered.
    window.__cvLoginSeq = (window.__cvLoginSeq || 0) + 1;
    window.__cvLogin = { origin: location.origin, username: user ? String(user.value).slice(0, 200) : "", password: String(pw.value).slice(0, 1000), seq: window.__cvLoginSeq };
  };
  document.addEventListener("submit", (e) => { if (e.isTrusted) grab(e.target); }, true);
  document.addEventListener("keydown", (e) => { if (e.isTrusted && e.key === "Enter" && e.target instanceof HTMLInputElement && e.target.type === "password") grab(e.target); }, true);
  document.addEventListener("click", (e) => {
    if (!e.isTrusted || !e.target || !e.target.closest) return;
    const b = e.target.closest("button, input[type=submit], input[type=image]");
    if (b && (b.type === "submit" || b.type === "image")) grab(b);
  }, true);
  return true;
})()`;
var HAS_LOGIN_FORM = String.raw`(() => ({
  form: [...document.querySelectorAll("input[type=password]")].some((f) => { const r = f.getBoundingClientRect(); return r.width && r.height && getComputedStyle(f).visibility !== "hidden"; }),
  seq: window.__cvLoginSeq || 0,
}))()`;
var TAKE_LOGIN = String.raw`(() => { const l = window.__cvLogin || null; window.__cvLogin = null; return l; })()`;
var FILL_LOGIN = (expectedOrigin, username, password) => String.raw`(() => {
  if (location.origin !== ${JSON.stringify(expectedOrigin)}) return "moved";
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  if (location.protocol !== "https:" && !local) return "unsafe";
  const vis = (el) => { const r = el.getBoundingClientRect(); return r.width && r.height && getComputedStyle(el).visibility !== "hidden"; };
  const typed = (f) => !["password", "hidden", "submit", "button", "checkbox", "radio", "image", "file"].includes(f.type);
  const set = (el, v) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const safeForm = (form) => {
    if (!form) return true;
    if ((form.getAttribute("method") || "get").toLowerCase() !== "post" && form.getAttribute("action") !== null) return false;
    try { return new URL(form.action, location.href).origin === location.origin; } catch { return false; }
  };
  const U = ${JSON.stringify(username)}, P = ${JSON.stringify(password)};
  const pw = [...document.querySelectorAll("input[type=password]")].find(vis);
  if (!pw) {
    // A username-first page: only a field that says it is the username, inside a sign-in form.
    const user = [...document.querySelectorAll("form input")].filter((f) => vis(f) && typed(f)).find((f) => /(^|\s)(username|email)(\s|$)/i.test(f.autocomplete || ""));
    if (!user || !U) return "no-form";
    if (!safeForm(user.closest("form"))) return "unsafe";
    set(user, U);
    return "username";
  }
  const form = pw.closest("form");
  const button = (form || document).querySelector("button[type=submit], input[type=submit], form button:not([type])");
  if (form) {
    // Where it really goes: the button's own formaction / formmethod win over the form's.
    const action = button && form.contains(button) && button.hasAttribute("formaction") ? button.formAction : form.action;
    const method = ((button && form.contains(button) && button.getAttribute("formmethod")) || form.getAttribute("method") || "get").toLowerCase();
    try { if (new URL(action, location.href).origin !== location.origin) return "unsafe"; } catch { return "unsafe"; }
    // GET to an address puts the password in it. (A GET form with no action is a script's sign-in;
    // should it send itself anyway, the app stops any request with the password in it.)
    if (method !== "post" && (form.hasAttribute("action") || (button && button.hasAttribute("formaction")))) return "unsafe";
  }
  const scope = form || document;
  const user = [...scope.querySelectorAll("input")].filter((f) => vis(f) && typed(f) && f.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING).pop();
  if (user && U) set(user, U);
  set(pw, P);
  window.__cvFilled = P;
  window.__cvFilledEls = window.__cvFilledEls || new WeakSet();
  window.__cvFilledEls.add(pw);
  if (form && form.requestSubmit) button && form.contains(button) ? form.requestSubmit(button) : form.requestSubmit();
  else if (button) button.click();
  else pw.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true }));
  return "ok";
})()`;

// src/main/browser/pane.ts
var modeOf = (owner) => owner.mode ?? (owner.auto ? "auto" : "default");
var AUTO_WORDS = [
  [/\b(pay|payments?|buy|purchase|order now|place (?:an |your |the )?order|check ?out|subscribe)\b/i, "this pays or buys"],
  [/\b(delete|remove permanently|close (?:my |your |the )?account)\b/i, "this deletes"]
];
var PAYMENT_PAGE = /(checkout|billing|payment|\/pay\b|purchase|\/cart\b|\/order|subscription|invoice)/i;
var SCRIPT_PAGES = [PAYMENT_PAGE, /(\/settings|\/account|\/security|\/profile\/edit|oauth|\/authorize|consent)/i, /(compose|\/send\b|\/new\b|\/post\b|publish)/i];
function autoHeld(label, pageUrl, destination = "") {
  const name = label.replace(/\s+/g, " ").trim().slice(0, 300);
  for (const [re, why] of AUTO_WORDS) if (re.test(name)) return why;
  for (const [address, why] of [[pageUrl, "this page handles payments"], [destination, "this goes to a payment page"]]) {
    try {
      const u = new URL(address);
      if (PAYMENT_PAGE.test(u.pathname + u.search + u.hash)) return why;
    } catch {
    }
  }
  return null;
}
var PUBLIC_SUFFIXES = /* @__PURE__ */ new Set([
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "me.uk",
  "com.au",
  "net.au",
  "org.au",
  "co.nz",
  "co.jp",
  "com.br",
  "com.tr",
  "co.in",
  "com.cn",
  "com.mx",
  "github.io",
  "gitlab.io",
  "vercel.app",
  "netlify.app",
  "pages.dev",
  "workers.dev",
  "herokuapp.com",
  "appspot.com",
  "blogspot.com",
  "web.app",
  "firebaseapp.com",
  "azurewebsites.net",
  "cloudfront.net",
  "s3.amazonaws.com",
  "glitch.me",
  "repl.co",
  "onrender.com",
  "fly.dev",
  "ngrok.io",
  "ngrok-free.app",
  "wordpress.com",
  "substack.com",
  "notion.site"
]);
function planDomain(raw) {
  if (typeof raw !== "string") return null;
  let d = raw.trim().toLowerCase();
  if (!d || d.length > 253) return null;
  d = d.replace(/^\*\./, "");
  let port = "";
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(d) ? d : `https://${d}`);
    d = u.hostname;
    port = u.port;
  } catch {
    return null;
  }
  d = d.replace(/\.$/, "");
  if (!/^[a-z0-9.-]+$|^\[[0-9a-f:]+\]$/.test(d) || d.startsWith(".") || d.includes("..")) return null;
  if (PUBLIC_SUFFIXES.has(d)) return null;
  if (!(d === "localhost" || d.includes(".") || d.startsWith("["))) return null;
  return port ? `${d}:${port}` : d;
}
function inPlan(url, domains) {
  let host, port;
  try {
    const u = new URL(url);
    host = u.hostname.toLowerCase().replace(/\.$/, "");
    port = u.port;
  } catch {
    return false;
  }
  for (const d of domains) {
    const at = d.startsWith("[") ? d.indexOf("]:") + 1 : d.lastIndexOf(":");
    const name = at > 0 ? d.slice(0, at) : d;
    if (at > 0 && d.slice(at + 1) !== port) continue;
    if (host === name || host.endsWith("." + name)) return true;
  }
  return false;
}
var VIEW_STATE = "[Math.round(scrollX), Math.round(scrollY), innerWidth, innerHeight].join(',')";
var MAX_UPLOAD = 2 * 1024 ** 3;
var SNAPSHOTS = path49.join(os26.tmpdir(), "conversations-uploads");
function fileHash(file4) {
  return new Promise((ok, no) => {
    const h = createHash6("sha256");
    fs46.createReadStream(file4).on("data", (c) => h.update(c)).on("error", no).on("end", () => ok(h.digest("hex")));
  });
}
async function uploadSnapshot(real2) {
  try {
    for (const d of fs46.readdirSync(SNAPSHOTS)) {
      const full = path49.join(SNAPSHOTS, d);
      if (Date.now() - fs46.statSync(full).mtimeMs > 864e5) fs46.rmSync(full, { recursive: true, force: true });
    }
  } catch {
  }
  const dir = path49.join(SNAPSHOTS, randomBytes8(8).toString("hex"));
  await fs46.promises.mkdir(dir, { recursive: true });
  const file4 = path49.join(dir, path49.basename(real2));
  const drop = () => {
    try {
      fs46.chmodSync(file4, 384);
    } catch {
    }
    fs46.rmSync(dir, { recursive: true, force: true });
  };
  try {
    await fs46.promises.copyFile(real2, file4, fs46.constants.COPYFILE_EXCL);
    await fs46.promises.chmod(file4, 256);
    return { file: file4, hash: await fileHash(file4), drop };
  } catch (e) {
    drop();
    throw e;
  }
}
function uploadPathRefused(file4, platform = process.platform) {
  if (platform === "win32") {
    const p = file4.replace(/\//g, "\\");
    if (!/^[A-Za-z]:\\/.test(p)) return "only a file on this PC's own drives can be uploaded (a full path like C:\\Users\\...)";
    if (p.indexOf(":", 2) !== -1) return "that path names a hidden part of a file";
    return null;
  }
  return file4.startsWith("/") && !file4.startsWith("//") ? null : "give the file's full path";
}
function uploadRefused(real2, appData, home = os26.homedir()) {
  const lower = path49.resolve(real2).toLowerCase();
  const h = home.toLowerCase();
  const inside = (dir) => {
    const d = dir.toLowerCase();
    return lower === d || lower.startsWith(d + path49.sep);
  };
  const under = (...parts) => path49.join(h, ...parts);
  const folders3 = [
    under(".ssh"),
    under(".gnupg"),
    under(".aws"),
    under(".azure"),
    under(".kube"),
    under(".docker"),
    under(".terraform.d"),
    under(".m2"),
    under(".cargo"),
    under(".claude"),
    under(".codex"),
    under(".config", "gh"),
    under(".config", "gcloud"),
    under(".config", "google-chrome"),
    under(".config", "chromium"),
    under(".mozilla"),
    under("appdata", "roaming", "microsoft", "credentials"),
    under("appdata", "local", "microsoft", "credentials"),
    under("appdata", "roaming", "microsoft", "protect"),
    under("appdata", "local", "google", "chrome", "user data"),
    under("appdata", "local", "microsoft", "edge", "user data"),
    under("appdata", "local", "bravesoftware"),
    under("appdata", "roaming", "mozilla"),
    under("appdata", "roaming", "gcloud"),
    under("appdata", "roaming", "github cli"),
    under("appdata", "local", "claude-conversation-sync"),
    under("appdata", "local", "conversations-app"),
    under("appdata", "local", "conversations-app-runtime"),
    under("library", "keychains"),
    under("library", "application support", "google", "chrome"),
    under("library", "application support", "firefox"),
    under("library", "cookies"),
    appData
  ];
  if (folders3.some(inside) || /[\\/]\.claude-[^\\/]+([\\/]|$)/i.test(lower)) return "it is in a folder that holds keys, sign-ins or the app's own data";
  const name = path49.basename(lower);
  if (/^(\.env(\..*)?|\.npmrc|\.netrc|\.pypirc|\.pgpass|\.vault-token|\.git-credentials|\.claude\.json|id_[a-z0-9]+(\.pub)?|known_hosts|wallet\.dat|login data|cookies|.*credential.*|.*secret.*|.*\.(pem|key|p12|pfx|kdbx|keychain|ppk|asc|gpg|ovpn))$/.test(name))
    return "its name says it holds a key or secret";
  return null;
}
var shownName = (name) => name.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "");
var AgentRefused = class extends Error {
};
var OPENAI = /^(gpt-|o\d|codex)/i;
var MAX_TABS = 12;
var MAX_POPUPS = 3;
var APP_KEYS = /* @__PURE__ */ new Set(["b", "k", "n", "f", "m", "1", "2", "3", ",", "w"]);
var IDLE_AFTER_MS = 4e3;
var ISOLATED_WORLD = 1001;
var PASSWORD_REFUSAL = "That's a password field: models never type or read passwords. Use browser_sign_in to have the app sign in with the user's saved password, or ask the user to sign in.";
var FRAME_REFUSAL = "The keyboard is in a frame on the page, and the app doesn't type into frames. Ask the user to interact with that frame.";
var PLAN_REFUSAL = "This chat is in Plan mode: read only. Reading the page (read_page, find, get_page_text, screenshots) still works; actions wait until the user leaves Plan mode.";
var NO_TAB = "This chat has no tab yet: call tabs_context_mcp with createIfEmpty: true (or tabs_create_mcp), then use the tabId it gives.";
function parseModifiers(text, platform = process.platform) {
  const out = /* @__PURE__ */ new Set();
  for (const part of text.toLowerCase().split("+").map((p) => p.trim()).filter(Boolean)) {
    if (part === "ctrl" || part === "control") out.add("control");
    else if (part === "shift") out.add("shift");
    else if (part === "alt" || part === "option") out.add("alt");
    else if (part === "cmd" || part === "command") out.add(platform === "darwin" ? "meta" : "control");
    else if (part === "meta" || part === "win" || part === "windows" || part === "super") out.add("meta");
    else throw new AgentRefused(`Unknown modifier "${part}": use ctrl, shift, alt, cmd (or meta) and win, joined with +.`);
  }
  return [...out];
}
var KEY_NAMES = {
  enter: ["Enter", "\r"],
  return: ["Enter", "\r"],
  tab: ["Tab"],
  escape: ["Escape"],
  esc: ["Escape"],
  backspace: ["Backspace"],
  delete: ["Delete"],
  del: ["Delete"],
  space: ["Space", " "],
  arrowup: ["Up"],
  up: ["Up"],
  arrowdown: ["Down"],
  down: ["Down"],
  arrowleft: ["Left"],
  left: ["Left"],
  arrowright: ["Right"],
  right: ["Right"],
  pageup: ["PageUp"],
  page_up: ["PageUp"],
  pagedown: ["PageDown"],
  page_down: ["PageDown"],
  home: ["Home"],
  end: ["End"],
  insert: ["Insert"]
};
var SHIFTED = { "1": "!", "2": "@", "3": "#", "4": "$", "5": "%", "6": "^", "7": "&", "8": "*", "9": "(", "0": ")", "-": "_", "=": "+", "[": "{", "]": "}", "\\": "|", ";": ":", "'": '"', ",": "<", ".": ">", "/": "?", "`": "~" };
var MOVING = /* @__PURE__ */ new Set(["Tab", "Escape", "Up", "Down", "Left", "Right", "PageUp", "PageDown", "Home", "End"]);
function parseKeys(text, platform = process.platform) {
  const keys = text.trim().split(/\s+/).filter(Boolean);
  if (!keys.length || keys.length > 100) throw new AgentRefused('Give the keys to press, separated by spaces (such as "Backspace Backspace" or "ctrl+a").');
  return keys.map((k) => {
    const plus = k === "+" || k.endsWith("++");
    const parts = (plus ? k.slice(0, -1) : k).split("+");
    const name = plus ? "+" : parts.pop();
    const modifiers = parseModifiers(parts.join("+"), platform);
    const command = modifiers.includes("control") || modifiers.includes("meta");
    if (command && ["=", "+", "-", "0", "_"].includes(name))
      throw new AgentRefused(`Page zoom shortcuts (such as ${k}) are not supported: use the zoom action to magnify a region of the page instead.`);
    const named = KEY_NAMES[name.toLowerCase()];
    let code, char;
    if (named) [code, char] = named;
    else if (/^f([1-9]|1[0-2])$/i.test(name)) code = name.toUpperCase();
    else if ([...name].length === 1) {
      code = name;
      char = modifiers.includes("shift") ? /[a-z]/.test(name) ? name.toUpperCase() : SHIFTED[name] ?? name : name;
    } else throw new AgentRefused(`Unknown key "${name}". Use names such as Enter, Tab, Escape, Backspace, Delete, ArrowUp, PageDown, Home, Space or F5, or a single character.`);
    if (command || modifiers.includes("alt")) char = void 0;
    return { code, char, modifiers, edits: !(MOVING.has(code) && !command && !modifiers.includes("alt")) && !/^F\d/.test(code) };
  });
}
var BrowserPane = class _BrowserPane extends EventEmitter12 {
  constructor(win, workspaceId, preferences2, vault = () => null) {
    super();
    this.win = win;
    this.preferences = preferences2;
    this.vault = vault;
    this.session = electronSession.fromPartition(`persist:browser-${workspaceId}`);
    this.session.webRequest.onBeforeRequest((request, done) => {
      const id = request.webContentsId;
      const owner = id != null ? this.owners.get(id) : void 0;
      const controlled = request.resourceType === "mainFrame" && !!owner && !this.yoursNow(id);
      const cancel = controlled && !this.allowedForModel(request.url);
      if (cancel) this.blockedNav.set(id, request.url);
      done({ cancel: cancel || id != null && this.carriesPassword(id, request.url, request.method) });
    });
    this.session.setPermissionRequestHandler((_wc, _p, done) => done(false));
    this.session.setPermissionCheckHandler(() => false);
    this.session.setDevicePermissionHandler(() => false);
    this.session.on("select-hid-device", (e, _d, done) => (e.preventDefault(), done()));
    this.session.on("select-serial-port", (e, _l, _wc, done) => (e.preventDefault(), done("")));
    this.session.on("select-usb-device", (e, _d, done) => (e.preventDefault(), done()));
    this.session.on("will-download", (e) => e.preventDefault());
    app4.on("child-process-gone", (_e, d) => {
      if (d.type !== "GPU") return;
      log("browser", `the graphics process stopped (${d.reason}); tabs reconnect`);
      setTimeout(() => this.reattach(), 1e3);
    });
  }
  win;
  preferences;
  vault;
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
  /** Each conversation's tab after its chat closed (it gets it back when it opens again). */
  lastTab = /* @__PURE__ */ new Map();
  /** Each tab's last screenshot: its address and how many page pixels one of its pixels is. */
  shots = /* @__PURE__ */ new Map();
  /** A sign-in you just made, waiting for your answer to the offer to save it (the password stays here). */
  pendingSave = /* @__PURE__ */ new Map();
  /** A sign-in you just sent, kept until the next page shows it worked (no sign-in form left). */
  candidate = /* @__PURE__ */ new Map();
  noticeTimers = /* @__PURE__ */ new Map();
  /** For a little while after a fill: the password's forms in an address, and the site it may be posted to. */
  fillGuards = /* @__PURE__ */ new Map();
  /** A page load stopped because the model wasn't allowed there (said in its next result). */
  blockedNav = /* @__PURE__ */ new Map();
  /** Tabs drawn just out of sight for screenshots: place() leaves them be. */
  capturing = /* @__PURE__ */ new Set();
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
    if (!(isWebUrl(url) || opts.agent && url === "about:blank") || this.tabs.size >= MAX_TABS) return null;
    if (opts.agent && url !== "about:blank") this.requireSite(url);
    const view = new WebContentsView({ webPreferences: { session: this.session, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: true } });
    view.setBorderRadius?.(0);
    view.setBounds(this.offstage());
    const wc = view.webContents;
    const id = wc.id;
    const tab = { id, url, title: url, loading: true, agent: null };
    this.tabs.set(id, { view, tab });
    this.order.push(id);
    this.guard(wc);
    if (opts.agent) {
      this.owners.set(id, { ...opts.agent, idle: null, control: new AbortController() });
    }
    wc.on("page-title-updated", (_e, title) => (tab.title = title, this.changed()));
    wc.on("did-start-loading", () => (tab.loading = true, this.changed()));
    wc.on("did-stop-loading", () => (tab.loading = false, this.changed()));
    wc.on("did-navigate", (_e, u) => {
      tab.url = u;
      if (this.scripted.delete(id)) {
        for (const w of this.popupsOf.get(id) ?? []) if (!w.isDestroyed()) w.destroy();
      }
      this.changed();
    });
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
      if (input.type !== "keyDown") return;
      const ownKey = this.ownKeys.get(id);
      if (ownKey && ownKey.until > Date.now()) {
        const k = input.key.toLowerCase();
        const at = ownKey.keys.findIndex((names) => names.includes(k));
        if (at >= 0) {
          ownKey.keys.splice(at, 1);
          return;
        }
      }
      if ((input.control || input.meta) && APP_KEYS.has(input.key.toLowerCase())) {
        e.preventDefault();
        this.emit("shortcut", { key: input.key, control: input.control, meta: input.meta, shift: input.shift, alt: input.alt });
        return;
      }
      this.userActed(id);
      if (input.key === "Enter") this.lookForLogin(id, 1500, true);
    });
    wc.on("before-mouse-event", (_e, mouse) => {
      if (mouse.type !== "mouseDown") return;
      const own = this.ownPresses.get(id);
      if (own && own.count > 0 && own.until > Date.now()) {
        own.count--;
        return;
      }
      this.userActed(id);
      this.lookForLogin(id, 1500, true);
    });
    wc.on("dom-ready", () => void wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: WATCH_LOGIN }]).catch(() => {
    }));
    wc.on("did-start-navigation", (e) => {
      if (e.isMainFrame && !e.isSameDocument) void this.gatherLogin(id);
    });
    wc.on("did-navigate-in-page", (_e, _u, main) => {
      if (main) this.lookForLogin(id, 1200, true);
    });
    wc.on("did-stop-loading", () => {
      if (this.candidate.has(id)) this.lookForLogin(id, 800, false);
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
    const crashes = [];
    wc.on("render-process-gone", (_e, d) => {
      log("browser", `a tab's page stopped (${d.reason}, exit ${d.exitCode})`);
      const now = Date.now();
      while (crashes.length && now - crashes[0] > 6e4) crashes.shift();
      crashes.push(now);
      if (d.reason !== "clean-exit" && d.reason !== "killed" && crashes.length <= 2 && !wc.isDestroyed()) setTimeout(() => !wc.isDestroyed() && wc.reload(), 500);
    });
    wc.on("unresponsive", () => log("browser", "a tab's page isn't responding"));
    wc.setWindowOpenHandler(({ url, disposition }) => {
      const owner = this.owners.get(wc.id);
      if (!isPageUrl(url) || owner && !this.yoursNow(wc.id)) return { action: "deny" };
      const now = Date.now();
      if (disposition === "new-window" && !this.scripted.has(wc.id) && this.popups < MAX_POPUPS && now - this.lastPopup > 1e3) {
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
      const mine = this.popupsOf.get(wc.id) ?? /* @__PURE__ */ new Set();
      mine.add(child);
      this.popupsOf.set(wc.id, mine);
      child.once("closed", () => {
        this.popups = Math.max(0, this.popups - 1);
        mine.delete(child);
      });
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
    this.scripted.delete(id);
    this.popupsOf.delete(id);
    const o = this.owners.get(id);
    o?.control.abort();
    if (o?.idle) clearTimeout(o.idle);
    this.owners.delete(id);
    this.shots.delete(id);
    this.ownKeys.delete(id);
    this.ownPresses.delete(id);
    this.blockedNav.delete(id);
    this.youActed.delete(id);
    this.lastInput.delete(id);
    this.pendingSave.delete(id);
    this.candidate.delete(id);
    this.fillGuards.delete(id);
    clearTimeout(this.noticeTimers.get(id));
    this.noticeTimers.delete(id);
    this.forgetTab(id);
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
    this.manualControl();
    void t.view.webContents.loadURL(url).catch(() => {
    });
    return true;
  }
  back() {
    this.manualControl();
    this.active()?.navigationHistory.goBack();
  }
  forward() {
    this.manualControl();
    this.active()?.navigationHistory.goForward();
  }
  reload() {
    this.manualControl();
    this.reattach();
    this.active()?.reload();
  }
  forgetTab(id) {
    for (const [conversation, tab] of this.lastTab) {
      if (tab === id) this.lastTab.delete(conversation);
    }
  }
  /** You used the address bar, Back, Forward or Reload: where you send the tab goes, model's tab or not. */
  manualControl() {
    if (this.activeId == null) return;
    this.yours(this.activeId, 1e4);
  }
  /**
   * What you set off in a tab yourself isn't held to a model's rules: a page you open, or one a
   * click of yours leads to (and its redirects). Only until the model acts there again, and only
   * a moment (10 s after the address bar, Back or Reload; 3 s after a click or a key).
   */
  youActed = /* @__PURE__ */ new Map();
  /** When you last clicked or typed in a tab (a model's next step waits while you're busy there). */
  lastInput = /* @__PURE__ */ new Map();
  yours(id, span) {
    this.youActed.set(id, { at: Date.now(), span });
    this.lastInput.set(id, Date.now());
    if (!this.owners.has(id)) this.forgetTab(id);
  }
  yoursNow(id) {
    const y = this.youActed.get(id);
    return !!y && Date.now() - y.at < y.span;
  }
  /** Before a model's step in its tab: while you're clicking or typing there, it waits (1.5 s quiet, at most 10 s). */
  async yourTurn(key, owner) {
    const id = this.ownTab(key, owner);
    if (id == null) return;
    const until = Date.now() + 1e4;
    while (Date.now() < until && Date.now() - (this.lastInput.get(id) ?? 0) < 1500 && !owner.signal.aborted) await this.pause(200);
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
  /** Every tab out of the window and back in, drawn again (after the graphics process restarted). */
  reattach() {
    const win = this.win();
    if (!win || win.isDestroyed()) return;
    for (const { view } of this.tabs.values()) {
      if (win.contentView.children.includes(view)) win.contentView.removeChildView(view);
    }
    this.place(true);
    for (const { view } of this.tabs.values()) view.webContents.invalidate();
  }
  /** `redraw`: the window has just come back (its pages may have dropped their last picture while away). */
  place(redraw = false) {
    const win = this.win();
    if (!win || win.isDestroyed()) return;
    const zoom = win.webContents.getZoomFactor();
    if (!this.watched.has(win)) {
      this.watched.add(win);
      for (const ev of ["hide", "show", "minimize", "restore"]) win.on(ev, () => this.place(ev === "show" || ev === "restore"));
    }
    const away = !win.isVisible() || win.isMinimized();
    for (const { view } of this.tabs.values()) view.webContents.audioMuted = away;
    for (const [id, { view }] of this.tabs) {
      const on = id === this.activeId && this.shown && !!this.bounds;
      if (on) {
        const joining = !win.contentView.children.includes(view);
        if (joining) win.contentView.addChildView(view);
        const fromOffstage = view.getBounds().x < 0;
        const b = this.bounds;
        view.setBounds({ x: Math.round(b.x * zoom), y: Math.round(b.y * zoom), width: Math.round(b.width * zoom), height: Math.round(b.height * zoom) });
        view.setVisible(true);
        if (joining || redraw || fromOffstage) view.webContents.invalidate();
      } else if (!this.capturing.has(id) && win.contentView.children.includes(view)) {
        view.setVisible(false);
        win.contentView.removeChildView(view);
        view.setBounds(this.offstage());
      }
    }
  }
  // ------------------------------------------------------------ a model using the browser
  /** Which tab is whose (a chat's key). */
  owners = /* @__PURE__ */ new Map();
  ownTab(key, owner) {
    let found2 = null;
    for (const [id, o] of this.owners) if (o.key === key && this.tabs.has(id)) found2 = id;
    const before = owner?.conversationId ? this.lastTab.get(owner.conversationId) : void 0;
    if (found2 == null && owner && before != null && this.tabs.has(before) && !this.owners.has(before)) {
      this.forgetTab(before);
      this.owners.set(before, { key, owner, idle: null, control: new AbortController() });
      found2 = before;
    }
    return found2;
  }
  agentState(id, state, action = null) {
    const t = this.tabs.get(id), o = this.owners.get(id);
    if (!t || !o) return;
    t.tab.agent = { company: OPENAI.test(o.owner.model) ? "OpenAI" : "Anthropic", model: o.owner.model, conversationId: o.owner.conversationId, state, action };
    if (o.idle) clearTimeout(o.idle);
    o.idle = state === "working" ? setTimeout(() => this.agentState(id, "idle"), IDLE_AFTER_MS) : null;
    this.changed();
  }
  /** The chat's tab and control signal for the current action. */
  usable(key, owner) {
    if (owner.signal.aborted) throw new AgentRefused("This browser request was cancelled.");
    const id = this.ownTab(key, owner);
    this.modeNow(key, owner);
    if (id == null) throw new AgentRefused(NO_TAB);
    const o = this.owners.get(id);
    o.owner = owner;
    this.youActed.delete(id);
    const signal = AbortSignal.any([owner.signal, o.control.signal]);
    this.stillUsable(key, id, signal);
    return { id, wc: this.tabs.get(id).view.webContents, signal };
  }
  requireSite(url) {
    const preferences2 = this.preferences();
    if (!preferences2.enabled) throw new AgentRefused("Browser access is disabled for this workspace.");
    if (browserSiteAccess(preferences2, url) === "block") throw new AgentRefused("This address is blocked for models in this workspace. Ask the user to open it themselves.");
  }
  /** After a moment: gather a sign-in you just sent (if `gather`), then offer it if it worked. */
  lookForLogin(id, ms, gather) {
    setTimeout(async () => {
      if (gather) await this.gatherLogin(id);
      await this.offerIfSignedIn(id);
    }, ms);
  }
  /** Takes the sign-in the page noticed you send (if any) into the main process, until it's known to have worked. */
  async gatherLogin(id) {
    const t = this.tabs.get(id);
    if (!t || !this.preferences().savePasswords) return;
    const got = await t.view.webContents.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: TAKE_LOGIN }]).catch(() => null);
    if (!got || typeof got.password !== "string" || !got.password || got.password.length > 1e3) return;
    const origin = browserOrigin(got.origin);
    if (!origin) return;
    this.candidate.set(id, { origin, username: typeof got.username === "string" ? got.username.slice(0, 200) : "", password: got.password, at: Date.now(), seq: typeof got.seq === "number" ? got.seq : 0, url: t.view.webContents.getURL() });
    this.lookForLogin(id, 3e3, false);
    this.lookForLogin(id, 8e3, false);
  }
  /**
   * A sign-in you sent, offered for saving once it worked: the page has moved on and shows no
   * sign-in form any more (a wrong password leaves the form there, and is never offered). Not
   * offered when it's for a site you said never for, or the same username is saved there and the
   * app filled it in.
   */
  async offerIfSignedIn(id) {
    const t = this.tabs.get(id);
    const c = this.candidate.get(id);
    if (!t || !c) return;
    if (Date.now() - c.at > 6e4) return void this.candidate.delete(id);
    const wc = t.view.webContents;
    if (wc.isLoading()) return;
    if (browserOrigin(wc.getURL()) !== c.origin && !wc.getURL().startsWith("http")) return;
    const now = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: HAS_LOGIN_FORM }]).catch(() => null);
    if (!now) return;
    const samePage = wc.getURL().split("#")[0] === c.url.split("#")[0] || wc.getURL().startsWith(c.url.split("?")[0]);
    if (samePage && typeof now.seq === "number" && now.seq > c.seq) return void await this.gatherLogin(id);
    if (now.form) {
      if (Date.now() - c.at > 7e3) this.candidate.delete(id);
      return;
    }
    this.candidate.delete(id);
    const vault = this.vault();
    if (!vault?.available) return;
    let update = false;
    try {
      if (vault.never(c.origin)) return;
      update = vault.forOrigin(c.origin).some((l) => l.username === c.username);
    } catch {
      return;
    }
    this.pendingSave.set(id, { origin: c.origin, username: c.username, password: c.password });
    t.tab.saveOffer = { host: hostOf(c.origin), username: c.username, update };
    this.changed();
  }
  /** Your answer to the offer to save (B6). Saving the very first one may ask for Windows Hello once. */
  async answerSave(id, answer) {
    const t = this.tabs.get(id);
    const pending2 = this.pendingSave.get(id);
    this.pendingSave.delete(id);
    if (t) t.tab.saveOffer = null;
    this.changed();
    if (!pending2 || answer === "dismiss") return { ok: true };
    const vault = this.vault();
    if (!vault) return { ok: false, err: "Passwords can't be saved in this workspace." };
    try {
      if (answer === "save") await vault.save(pending2.origin, pending2.username, pending2.password, this.preferences().helloFirst);
      else vault.setNever(pending2.origin, true);
      return { ok: true };
    } catch (e) {
      return { ok: false, err: e.message };
    }
  }
  notify(id, text) {
    const t = this.tabs.get(id);
    if (!t) return;
    clearTimeout(this.noticeTimers.get(id));
    t.tab.notice = text;
    this.changed();
    if (text) this.noticeTimers.set(id, setTimeout(() => this.notify(id, null), 1e4));
  }
  /**
   * Signs in for a model with your saved password (B7): Windows Hello first (or, without it, the
   * chat's approval card), then the app fills the form in and sends it. The model never sees the
   * password, nor which one was used.
   */
  async agentSignIn(key, owner) {
    const { id, wc, signal } = this.usable(key, owner);
    this.requireReadable(wc);
    if (this.modeNow(key, owner) === "plan") throw new AgentRefused(PLAN_REFUSAL);
    const prefs = this.preferences();
    if (!prefs.signInForModels) throw new AgentRefused("Signing in for models is off in this workspace's browser settings. Ask the user to sign in in the browser beside the chat.");
    const origin = browserOrigin(wc.getURL());
    const host = origin ? hostOf(origin) : "this site";
    const vault = this.vault();
    let login2;
    let lock = null;
    try {
      login2 = origin && vault?.available ? vault.forOrigin(origin)[0] : void 0;
      lock = vault?.lock() ?? null;
    } catch {
      throw new AgentRefused("The saved passwords couldn't be opened. Ask the user to sign in.");
    }
    if (!login2 || !origin) throw new AgentRefused(`There's no saved password for ${host}. Ask the user to sign in in the browser beside the chat; the app then offers to save it for next time.`);
    await this.freshAfterScript(id, wc, "signing in");
    const who = OPENAI.test(owner.model) ? "Codex" : "Claude";
    await this.approve(key, owner, signal, { title: `Sign in to ${host} with your saved password?`, body: lock === "hello" ? `${wc.getURL()}

Windows Hello asks next.` : wc.getURL(), why: "Signing in with a saved password always asks. The model never sees the password." });
    this.stillUsable(key, id, signal);
    let password;
    this.agentWaiting(key, true);
    try {
      password = await vault.reveal(login2.id, `Sign in to ${host} for ${who}`);
    } catch (e) {
      throw new AgentRefused(e instanceof VaultLocked ? `${e.message} The app didn't sign in.` : "The saved password couldn't be opened. Ask the user to sign in.");
    } finally {
      this.agentWaiting(key, false);
    }
    this.stillUsable(key, id, signal);
    this.requireReadable(wc);
    if (browserOrigin(wc.getURL()) !== origin) throw new AgentRefused("The page moved to another site before the app signed in, so it didn't.");
    if (this.scripted.has(id)) {
      password = "";
      await this.freshAfterScript(id, wc, "signing in");
    }
    this.blockedNav.delete(id);
    this.guardFill(id, origin, password);
    const r = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: FILL_LOGIN(origin, login2.username, password) }]).catch(() => "error");
    password = "";
    if (r === "no-form") throw new AgentRefused("There's no sign-in form on this page. Open the site's sign-in page first.");
    if (r === "moved") throw new AgentRefused("The page moved to another site before the app signed in, so it didn't.");
    if (r === "unsafe") throw new AgentRefused("This sign-in form would send the password somewhere other than this site (or without https), so the app didn't fill it in. Ask the user to sign in.");
    if (r !== "ok" && r !== "username") throw new AgentRefused("The app couldn't fill in this sign-in form. Ask the user to sign in.");
    try {
      vault.markUsed(login2.id);
    } catch {
    }
    this.notify(id, `Signed in for ${who} with your saved password for ${host}`);
    await new Promise((res) => setTimeout(res, 600));
    await this.settled(wc);
    this.stillUsable(key, id, signal);
    return {
      ...this.result(id, wc),
      signedIn: r === "username" ? "The app entered the saved username. Press the site's Next (or Continue) button, then call browser_sign_in again on the password page." : "The app signed in with the user's saved password (you never see it). Read the page to check."
    };
  }
  /** For ten seconds after a fill, requests from this tab can't carry the password in their address, nor post it elsewhere. */
  guardFill(id, origin, password) {
    const guard = { password: password.length >= 4 ? password : "", origin, until: Date.now() + 1e4 };
    this.fillGuards.set(id, guard);
    setTimeout(() => this.fillGuards.get(id) === guard && this.fillGuards.delete(id), 6e4);
  }
  /** Whether an address carries the password in any form a browser writes it (decoded first, never guessed encodings). */
  static carries(text, password) {
    if (!password) return false;
    if (text.includes(password)) return true;
    const decoded = (s) => {
      try {
        return decodeURIComponent(s.replace(/\+/g, " "));
      } catch {
        return s;
      }
    };
    if (decoded(text).includes(password)) return true;
    try {
      const u = new URL(text);
      for (const v of u.searchParams.values()) if (v.includes(password)) return true;
      return decoded(u.pathname).includes(password) || decoded(u.hash).includes(password);
    } catch {
      return false;
    }
  }
  carriesPassword(id, url, method) {
    const g = this.fillGuards.get(id);
    if (!g || g.until < Date.now()) return false;
    if (_BrowserPane.carries(url, g.password)) return true;
    return method.toUpperCase() === "POST" && browserOrigin(url) !== g.origin;
  }
  /** Presses a model sends with real input (a canvas, a drag), so they aren't taken for yours. */
  ownPresses = /* @__PURE__ */ new Map();
  press(id, wc, event) {
    this.youActed.delete(id);
    const own = this.ownPresses.get(id);
    this.ownPresses.set(id, { count: (own && own.until > Date.now() ? own.count : 0) + 1, until: Date.now() + 500 });
    wc.sendInputEvent(event);
  }
  /** You clicked or typed in a model's tab: you share it (nothing to hand back); where you send it is yours. */
  userActed(id) {
    this.yours(id, 3e3);
  }
  /** What a model's action ended on, and a page load that was stopped because it wasn't allowed there. */
  result(id, wc) {
    const blocked = this.blockedNav.get(id);
    this.blockedNav.delete(id);
    return { url: this.redact(id, wc.getURL()), title: this.redact(id, wc.getTitle()), ...blocked ? { stopped: `The page tried to go to ${this.redact(id, blocked)}, which is blocked for models in this workspace, so it stayed here.` } : {} };
  }
  /** An address or title as a model may see it: a password just filled in never in it (a stopped request's address can still show). */
  redact(id, text) {
    const g = this.fillGuards.get(id);
    if (!g || !_BrowserPane.carries(text, g.password)) return text;
    try {
      const u = new URL(text);
      return `${u.origin}${u.pathname} (the rest of this address is hidden: it held a password)`;
    } catch {
      return "(hidden: it held a password)";
    }
  }
  /** Whether the model's tab may load (and read) this page: anything but a blocked site (or an empty tab). */
  allowedForModel(url) {
    const preferences2 = this.preferences();
    if (!preferences2.enabled) return false;
    if (url === "about:blank") return true;
    return browserSiteAccess(preferences2, url) !== "block";
  }
  requireReadable(wc) {
    if (!this.preferences().enabled) throw new AgentRefused("Browser access is disabled for this workspace.");
    if (!this.allowedForModel(wc.getURL())) throw new AgentRefused("This site is blocked for models in this workspace. Ask the user to open it themselves.");
  }
  /** The plan approved in each chat (acceptEdits: its domains act without asking), until the chat's mode changes. */
  plans = /* @__PURE__ */ new Map();
  seenMode = /* @__PURE__ */ new Map();
  modeNow(key, owner) {
    const mode = modeOf(owner);
    if (this.seenMode.get(key) !== mode) {
      this.plans.delete(key);
      this.seenMode.set(key, mode);
    }
    return mode;
  }
  /**
   * Before an action (a click, typing, a key, opening a page): refused on a blocked site and in
   * Plan mode, and otherwise asked for as the chat's mode says. Ask first: always. A plan
   * (acceptEdits): not on the plan's domains once you approved it. Auto: only before paying,
   * buying or deleting. An allowed site never asks; with no restrictions nothing does. Uploads
   * (`kind`) ask in every mode unless there are no restrictions; scripts too, except on Auto.
   */
  async gate(key, owner, signal, request, at) {
    const prefs = this.preferences();
    if (at.url !== "about:blank") this.requireSite(at.url);
    if (at.destination) this.requireSite(at.destination);
    if (this.modeNow(key, owner) === "plan") throw new AgentRefused(PLAN_REFUSAL);
    if (prefs.noRestrictions) return;
    const mode = this.modeNow(key, owner);
    if (at.kind === "script" && mode === "auto") return;
    if ((at.kind ?? "act") === "act") {
      if (at.url !== "about:blank" && browserSiteAccess(prefs, at.url) === "allow" && (!at.destination || browserSiteAccess(prefs, at.destination) === "allow" || hostOf(at.destination) === hostOf(at.url))) return;
      if (mode === "auto") {
        const held = autoHeld(at.label ?? "", at.url, at.destination);
        if (!held) return;
        return this.approve(key, owner, signal, { ...request, why: `Asks even on Auto: ${held}.` });
      }
      if (mode === "acceptEdits") {
        const plan2 = this.plans.get(key);
        if (plan2 && inPlan(at.url, plan2)) return;
        return this.approve(key, owner, signal, { ...request, why: request.why ?? (plan2 ? `${hostOf(at.url)} isn't one of the sites in the plan you approved for this chat.` : "No plan has been approved in this chat yet, so each action asks.") });
      }
    }
    await this.approve(key, owner, signal, request);
  }
  async approve(key, owner, signal, request) {
    if (signal.aborted) throw new AgentRefused("This browser request was cancelled.");
    this.agentWaiting(key, true);
    try {
      const allowed2 = await owner.confirm(request, signal);
      if (signal.aborted) throw new AgentRefused("This browser request was cancelled.");
      if (!allowed2) throw new AgentRefused("The user did not allow this browser action.");
    } finally {
      this.agentWaiting(key, false);
    }
  }
  async prepareTarget(wc, ref) {
    const description = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: PREPARE_TARGET(ref) }]).catch(() => null);
    if (!description) throw new AgentRefused(ref == null ? "Nothing on the page has the keyboard. Click a field first." : `No element found with reference: "ref_${ref}". The element may no longer be on the page, or the reference may be from an earlier page. Read the page again (read_page or find) for current references.`);
    return description;
  }
  async perform(wc, code) {
    const result = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code }]).catch(() => "changed");
    if (result === "ok") return;
    if (result === "password" || result === "sensitive") throw new AgentRefused(PASSWORD_REFUSAL);
    if (result === "frame") throw new AgentRefused(FRAME_REFUSAL);
    if (result === "covered") throw new AgentRefused("Something on the page is covering the approved element. No mouse event was sent.");
    if (result === "nothing") throw new AgentRefused("Nothing on the page has the keyboard. Click a field first (computer left_click), then type.");
    if (result === "unsupported") throw new AgentRefused("What has the keyboard doesn't take text. Click a field first, then type.");
    throw new AgentRefused("The browser target changed after approval. Read the page again.");
  }
  stillUsable(key, id, signal) {
    const o = this.owners.get(id);
    if (!o || o.key !== key || !this.tabs.has(id)) throw new AgentRefused("This browser tab is no longer owned by this chat.");
    this.youActed.delete(id);
    if (signal.aborted) throw new AgentRefused("This browser request was cancelled.");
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
  pause(ms, signal) {
    return new Promise((ok) => {
      const t = setTimeout(done, ms);
      function done() {
        clearTimeout(t);
        signal?.removeEventListener("abort", done);
        ok();
      }
      signal?.addEventListener("abort", done, { once: true });
    });
  }
  // ------------------------------------------------------------ tabs
  /**
   * Refused unless tabId is this chat's own tab (each chat has one here; another chat's, or one
   * of yours, is never acted on).
   */
  requireTab(key, owner, tabId) {
    if (owner.signal.aborted) throw new AgentRefused("This browser request was cancelled.");
    this.modeNow(key, owner);
    const own = this.ownTab(key, owner);
    if (own == null) throw new AgentRefused(NO_TAB);
    const asked = typeof tabId === "string" && /^\d+$/.test(tabId) ? Number(tabId) : tabId;
    if (asked === own) return;
    throw new AgentRefused(typeof asked === "number" ? `Tab ${asked} isn't this chat's tab: each chat has one tab of its own in the Pigeon browser. Use tabId ${own} (from tabs_context_mcp).` : `tabId is required: this chat's tab is ${own} (from tabs_context_mcp).`);
  }
  /** A new empty tab for a chat (in its place beside the chat only when you've chosen that). */
  openBlank(key, owner) {
    if (!this.preferences().enabled) throw new AgentRefused("Browser access is disabled for this workspace.");
    const id = this.open("about:blank", { show: this.preferences().showForModels || this.shown, background: this.shown, agent: { key, owner } });
    if (id == null) throw new AgentRefused(`The browser has ${MAX_TABS} tabs open, its most. Ask the user to close some.`);
    this.agentState(id, "idle");
    return id;
  }
  tabInfo(id) {
    const wc = this.tabs.get(id).view.webContents;
    return { tabId: id, title: this.redact(id, wc.getTitle()), url: this.redact(id, wc.getURL()) };
  }
  /** tabs_context_mcp: this chat's tab (an empty one opened first if asked and there's none). */
  agentTabsContext(key, owner, createIfEmpty) {
    if (owner.signal.aborted) throw new AgentRefused("This browser request was cancelled.");
    if (!this.preferences().enabled) throw new AgentRefused("Browser access is disabled for this workspace.");
    this.modeNow(key, owner);
    let id = this.ownTab(key, owner);
    if (id == null && !createIfEmpty) return { availableTabs: [], note: "This chat has no tab yet. Call tabs_context_mcp with createIfEmpty: true (or tabs_create_mcp) to open one." };
    if (id == null) id = this.openBlank(key, owner);
    this.stillUsable(key, id, owner.signal);
    return { availableTabs: [this.tabInfo(id)], note: "Each chat has one tab of its own in the Pigeon browser (beside the chat): use this tabId with the other tools." };
  }
  /** tabs_create_mcp: this chat's tab, opened (empty) when it has none; a chat has only the one. */
  agentTabsCreate(key, owner) {
    if (owner.signal.aborted) throw new AgentRefused("This browser request was cancelled.");
    if (!this.preferences().enabled) throw new AgentRefused("Browser access is disabled for this workspace.");
    this.modeNow(key, owner);
    const had = this.ownTab(key, owner);
    const id = had ?? this.openBlank(key, owner);
    this.stillUsable(key, id, owner.signal);
    return { ...this.tabInfo(id), note: had == null ? "Created a new empty tab for this chat." : "This chat already has its tab (each chat has one in the Pigeon browser): use it." };
  }
  /** update_plan (acceptEdits): one card with the sites and the approach; then those sites act without asking. */
  async agentPlan(key, owner, domains, approach) {
    if (owner.signal.aborted) throw new AgentRefused("This browser request was cancelled.");
    const mode = this.modeNow(key, owner);
    if (mode === "plan") throw new AgentRefused(PLAN_REFUSAL);
    if (this.preferences().noRestrictions || mode === "auto") return "No plan is needed in this chat: actions go ahead without asking" + (mode === "auto" && !this.preferences().noRestrictions ? " (only paying, buying or deleting asks first)." : ".");
    if (mode === "default") return "This chat is on Ask first: the user approves each action as it comes, so a plan isn't used. Carry on.";
    const hosts = domains.map(planDomain);
    const bad = domains.filter((_, i) => !hosts[i]);
    if (!domains.length || bad.length) throw new AgentRefused(`Give the plan's sites as domains (such as github.com)${bad.length ? `: ${bad.map((d) => JSON.stringify(d)).join(", ")} isn't one` : ""}.`);
    const steps = approach.map((a) => typeof a === "string" ? a.replace(/\s+/g, " ").trim().slice(0, 300) : "").filter(Boolean);
    if (!steps.length) throw new AgentRefused("Give the plan's approach: a few short steps.");
    const sites = [...new Set(hosts)];
    const blocked = sites.filter((h) => browserSiteAccess(this.preferences(), `http://${h}/`) === "block" && browserSiteAccess(this.preferences(), `https://${h}/`) === "block");
    try {
      await this.approve(key, owner, owner.signal, {
        title: `Act on ${sites.slice(0, 3).join(", ")}${sites.length > 3 ? ` and ${sites.length - 3} more` : ""} (and ${sites.length === 1 ? "its" : "their"} subdomains) with this plan?`,
        body: `Sites:
${sites.map((h) => `- ${h}`).join("\n")}

Approach:
${steps.map((s) => `- ${s}`).join("\n")}`,
        why: "Once you allow it, actions on these sites (and their subdomains) don't ask again in this chat, until its mode changes. Scripts and uploads still ask."
      });
    } catch (e) {
      if (e instanceof AgentRefused && /did not allow/.test(e.message)) throw new AgentRefused("The user didn't approve this plan. Ask them what they'd like instead; until a plan is approved, each action asks.");
      throw e;
    }
    this.plans.set(key, new Set(sites));
    return `The user approved the plan: actions on ${sites.join(", ")} go ahead without asking in this chat.${blocked.length ? ` ${blocked.join(", ")} stay blocked for models in this workspace.` : ""}`;
  }
  // ------------------------------------------------------------ reading
  /** Runs a reading script in the chat's tab (no card in any mode: reading never asks). */
  async readWith(key, owner, code, what) {
    const { id, wc, signal } = this.usable(key, owner);
    this.agentState(id, "working", what);
    await this.settled(wc);
    this.stillUsable(key, id, signal);
    this.requireReadable(wc);
    const value = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code }]);
    this.stillUsable(key, id, signal);
    this.requireReadable(wc);
    return { id, wc, value };
  }
  async agentReadPage(key, owner, opts) {
    const { id, value } = await this.readWith(key, owner, READ_TREE(opts), "reading the page");
    if (value.error) throw new AgentRefused(value.error);
    if (!this.allowedForModel(value.url)) throw new AgentRefused("The page moved to a blocked address.");
    return { ...value, title: this.redact(id, value.title), url: this.redact(id, value.url) };
  }
  async agentFind(key, owner, query2) {
    const { id, wc, value } = await this.readWith(key, owner, FIND(query2), "finding " + query2.slice(0, 40));
    return { ...value, title: this.redact(id, wc.getTitle()), url: this.redact(id, wc.getURL()) };
  }
  async agentPageText(key, owner) {
    const { id, value } = await this.readWith(key, owner, PAGE_TEXT, "reading the page");
    if (!this.allowedForModel(value.url)) throw new AgentRefused("The page moved to a blocked address.");
    return { ...value, title: this.redact(id, value.title), url: this.redact(id, value.url) };
  }
  // ------------------------------------------------------------ navigating
  /** navigate: an address (https:// unless it says otherwise), or "back" or "forward" in the tab's history. */
  async agentNavigate(key, owner, raw, force) {
    const { id, wc, signal } = this.usable(key, owner);
    this.notInPlan(key, owner);
    const t = raw.trim();
    const word = t.toLowerCase();
    if (word === "back" || word === "forward") {
      const history = wc.navigationHistory;
      const before = history.getActiveIndex();
      const step = word === "back" ? -1 : 1;
      const destination2 = history.getEntryAtIndex(before + step);
      if (!destination2) return { ...this.result(id, wc), note: `There's no page to go ${word} to.` };
      await this.gate(key, owner, signal, { title: `Go ${word} to ${hostOf(destination2.url)}?`, body: destination2.url }, { url: destination2.url });
      this.stillUsable(key, id, signal);
      if (history.getActiveIndex() !== before || history.getEntryAtIndex(before + step)?.url !== destination2.url)
        throw new AgentRefused("The browser history changed while you were asked. Try again.");
      this.blockedNav.delete(id);
      this.agentState(id, "working", `going ${word}`);
      if (step < 0) history.goBack();
      else history.goForward();
      await this.pause(300);
      await this.settled(wc);
      this.stillUsable(key, id, signal);
      return this.result(id, wc);
    }
    const url = isWebUrl(t) ? t : /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(t) || /\s/.test(t) || !t ? null : /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(t) ? `http://${t}` : `https://${t}`;
    if (!url || !isWebUrl(url) || url.length > 8e3) throw new AgentRefused("Only http and https addresses can be opened.");
    const destination = new URL(url);
    await this.gate(key, owner, signal, { title: "Open " + destination.host + "?", body: destination.href }, { url: destination.href });
    this.stillUsable(key, id, signal);
    let kept = false;
    const unload = (e) => {
      if (force) e.preventDefault();
      else kept = true;
    };
    wc.on("will-prevent-unload", unload);
    try {
      this.blockedNav.delete(id);
      this.agentState(id, "working", `opening ${hostOf(url)}`);
      void wc.loadURL(destination.href).catch(() => {
      });
      await this.pause(150);
      await this.settled(wc);
    } finally {
      wc.off("will-prevent-unload", unload);
    }
    if (kept) throw new AgentRefused(`The page shows a "Leave site?" dialog because of unsaved changes, so it didn't navigate. Call navigate again with force: true to discard them and go anyway.`);
    this.stillUsable(key, id, signal);
    return this.result(id, wc);
  }
  // ------------------------------------------------------------ acting (the computer tool, form_input)
  async locate(wc, ref) {
    const at = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: LOCATE(Math.floor(ref)) }]).catch(() => null);
    if (!at) throw new AgentRefused(`No element found with reference: "ref_${ref}". The element may no longer be on the page, or the reference may be from an earlier page. Read the page again (read_page or find) for current references.`);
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
  /**
   * A point on the tab's last screenshot as page pixels (coordinates are always in the
   * screenshot's full-resolution frame): refused without one of this page as it is now.
   */
  async pagePoint(id, wc, x, y) {
    const shot = this.shots.get(id);
    if (!shot || shot.url !== wc.getURL()) throw new AgentRefused("Take a screenshot of this page first (computer, action screenshot): coordinates are pixels on it.");
    if (![x, y].every(Number.isFinite) || x < 0 || y < 0 || x >= shot.width + 2 || y >= shot.height + 2)
      throw new AgentRefused(`Coordinate (${Math.round(x)}, ${Math.round(y)}) is outside the coordinate frame (${shot.width}x${shot.height}). Coordinates are pixels in the full-resolution frame, never in a scaled image's own pixels: if the page or window changed, take a new screenshot first.`);
    const now = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: VIEW_STATE }]).catch(() => "");
    if (now !== shot.view) throw new AgentRefused("The page has scrolled or changed size since the screenshot: take a new one.");
    return { x: x * shot.scale, y: y * shot.scale };
  }
  /** A page point where the window's input goes (page zoom applied). */
  inputPoint(wc, p) {
    const z = wc.getZoomFactor() || 1;
    return { x: Math.round(p.x * z), y: Math.round(p.y * z) };
  }
  /** Plan mode reads only: an action is refused before anything on the page moves. */
  notInPlan(key, owner) {
    if (this.modeNow(key, owner) === "plan") throw new AgentRefused(PLAN_REFUSAL);
  }
  /**
   * A frame an action lands in: the site it is on now, refused when that is blocked, a payment or
   * sign-in site, or can't be told (the frame went somewhere its page doesn't say).
   */
  frameSite(wc, target) {
    const page = wc.getURL();
    let url = target.frameUrl ?? "";
    if (/^about:/.test(url)) url = page;
    let known = false;
    try {
      const want = new URL(url).origin;
      known = url === page || wc.mainFrame.framesInSubtree.some((f) => f !== wc.mainFrame && /^https?:/.test(f.url) && new URL(f.url).origin === want);
    } catch {
    }
    if (!known) throw new AgentRefused("The app can't tell which site the frame there is on now, so it doesn't act in it. Ask the user.");
    const host = new URL(url).hostname;
    if (browserSiteAccess(this.preferences(), url) === "block" || SENSITIVE_FRAME_HOST.test(host))
      throw new AgentRefused(`That's inside a frame from ${host}, a payment, sign-in or blocked site: models never act in it. Ask the user.`);
    return new URL(url).host;
  }
  /** Where a pointer action lands: an element by its ref (scrolled into view), or a point of the last screenshot. */
  async aim(id, wc, how) {
    if (how.ref != null) {
      const at = await this.locate(wc, how.ref);
      if (!at.shown) throw new AgentRefused(`The element with reference "ref_${how.ref}" is not shown on the page right now. No mouse event was sent. Read the page again before you retry.`);
      return { ref: how.ref, point: { x: at.x, y: at.y }, box: at, canvas: false, name: at.name };
    }
    if (!how.coordinate) throw new AgentRefused("Give a coordinate (from a screenshot) or a ref (from read_page or find).");
    const p = await this.pagePoint(id, wc, how.coordinate[0], how.coordinate[1]);
    const hit = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: POINT_TARGET(p.x, p.y) }]).catch(() => null);
    if (!hit) throw new AgentRefused("There's nothing there to act on (or it's inside another site's frame).");
    return { ref: hit.ref, point: p, box: { left: p.x - 10, top: p.y - 10, width: 20, height: 20, x: p.x, y: p.y }, canvas: hit.canvas, name: "" };
  }
  /** The aim again right before input: the same element, at the same place, nothing covering it. */
  async reaim(id, wc, how, ref) {
    const aim = await this.aim(id, wc, how);
    if (aim.ref !== ref) throw new AgentRefused("The browser target changed after approval. Read the page again.");
    await this.perform(wc, HIT_TEST(ref, aim.point.x, aim.point.y));
    return aim;
  }
  /** left_click, right_click, double_click, triple_click: real mouse input at an element or a point. */
  async agentClick(key, owner, how) {
    const { id, wc, signal } = this.usable(key, owner);
    this.requireReadable(wc);
    this.notInPlan(key, owner);
    const first = await this.aim(id, wc, how);
    const target = await this.prepareTarget(wc, first.ref);
    if (target.file) throw new AgentRefused("That's a file field: clicking it opens a file picker you can't see. Use file_upload with its ref instead.");
    if (target.secret) throw new AgentRefused(PASSWORD_REFUSAL);
    if (target.destination) this.requireSite(target.destination);
    const frame = target.frame ? this.frameSite(wc, target) : null;
    const url = wc.getURL();
    const verb = how.button === "right" ? "Right-click" : ["Click", "Double-click", "Triple-click"][how.count - 1];
    const what = frame ? `inside the frame from ${frame}` : first.canvas ? `the canvas at ${Math.round(how.coordinate[0])}, ${Math.round(how.coordinate[1])}` : target.name || "the " + target.type.toLowerCase();
    await this.gate(key, owner, signal, { title: `${verb} ${what} on ${hostOf(url)}?`, body: target.destination ? url + "\n" + target.destination : url, ...frame ? { why: `It's a page from ${frame} inside this one: what's there can't be checked, so clicking in it always asks.` } : {} }, { url, label: target.name, destination: target.destination, ...frame ? { kind: "frame" } : {} });
    this.stillUsable(key, id, signal);
    this.requireReadable(wc);
    if (wc.getURL() !== url) throw new AgentRefused("The page changed while you were asked. Try again.");
    await this.show(id, wc, first.box, verb.toLowerCase().replace(/k$/, "king"), first.name || target.name);
    this.stillUsable(key, id, signal);
    const aim = await this.reaim(id, wc, how, first.ref);
    if (frame && this.frameSite(wc, await this.prepareTarget(wc, first.ref).catch(() => ({ frameUrl: "" }))) !== frame) throw new AgentRefused("The frame moved to another site while you were asked. Try again.");
    if (frame) await this.perform(wc, HIT_TEST(first.ref, aim.point.x, aim.point.y));
    this.stillUsable(key, id, signal);
    const at = this.inputPoint(wc, aim.point);
    const modifiers = how.modifiers;
    for (let clickCount = 1; clickCount <= how.count; clickCount++) {
      this.press(id, wc, { type: "mouseDown", ...at, button: how.button, clickCount, modifiers });
      wc.sendInputEvent({ type: "mouseUp", ...at, button: how.button, clickCount, modifiers });
    }
    await this.pause(400);
    await this.settled(wc);
    this.stillUsable(key, id, signal);
    return this.result(id, wc);
  }
  /** hover: the pointer over an element or a point (menus and tooltips that open on hover). */
  async agentHover(key, owner, how) {
    const { id, wc, signal } = this.usable(key, owner);
    this.requireReadable(wc);
    this.notInPlan(key, owner);
    const first = await this.aim(id, wc, how);
    const target = await this.prepareTarget(wc, first.ref);
    const frame = target.frame ? this.frameSite(wc, target) : null;
    const url = wc.getURL();
    await this.gate(key, owner, signal, { title: `Point at ${frame ? `the frame from ${frame}` : target.name || "the " + target.type.toLowerCase()} on ${hostOf(url)}?`, body: url }, { url, label: target.name, ...frame ? { kind: "frame" } : {} });
    this.stillUsable(key, id, signal);
    this.requireReadable(wc);
    if (wc.getURL() !== url) throw new AgentRefused("The page changed while you were asked. Try again.");
    const aim = await this.aim(id, wc, how);
    if (aim.ref !== first.ref) throw new AgentRefused("The browser target changed after approval. Read the page again.");
    this.agentState(id, "working", "pointing");
    await this.drawn(id, async () => {
      wc.sendInputEvent({ type: "mouseMove", ...this.inputPoint(wc, aim.point) });
      await this.pause(300);
    });
    this.stillUsable(key, id, signal);
    return this.result(id, wc);
  }
  /** left_click_drag: from one point of the last screenshot to another (sliders, reordering). */
  async agentDrag(key, owner, from, to, modifiers) {
    const { id, wc, signal } = this.usable(key, owner);
    this.requireReadable(wc);
    this.notInPlan(key, owner);
    const a = await this.pagePoint(id, wc, from[0], from[1]);
    const b = await this.pagePoint(id, wc, to[0], to[1]);
    const pointAt = async (p) => await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: POINT_TARGET(p.x, p.y) }]).catch(() => null);
    const src = await pointAt(a);
    if (!src) throw new AgentRefused("There's nothing to drag there.");
    const dst = await pointAt(b);
    const onto = dst ? await this.prepareTarget(wc, dst.ref) : null;
    const target = await this.prepareTarget(wc, src.ref);
    if (target.secret) throw new AgentRefused(PASSWORD_REFUSAL);
    const frames = [target.frame ? this.frameSite(wc, target) : null, onto?.frame ? this.frameSite(wc, onto) : null].filter(Boolean);
    const url = wc.getURL();
    await this.gate(key, owner, signal, {
      title: `Drag ${target.name || "the " + target.type.toLowerCase()} onto ${onto?.name || "the spot at " + Math.round(to[0]) + ", " + Math.round(to[1])} on ${hostOf(url)}${frames.length ? ` (in the frame from ${frames.join(", ")})` : ""}?`,
      body: url
    }, { url, label: `${target.name} ${onto?.name ?? ""}`, ...frames.length ? { kind: "frame" } : {} });
    this.stillUsable(key, id, signal);
    this.requireReadable(wc);
    if (wc.getURL() !== url) throw new AgentRefused("The page changed while you were asked. Try again.");
    await this.pagePoint(id, wc, from[0], from[1]);
    if ((await pointAt(a))?.ref !== src.ref || (await pointAt(b))?.ref !== dst?.ref) throw new AgentRefused("The browser target changed after approval. Read the page again.");
    await this.perform(wc, HIT_TEST(src.ref, a.x, a.y));
    this.agentState(id, "working", "dragging");
    const at = (p) => this.inputPoint(wc, p);
    wc.sendInputEvent({ type: "mouseMove", ...at(a), modifiers });
    this.press(id, wc, { type: "mouseDown", ...at(a), button: "left", clickCount: 1, modifiers });
    const held = [...modifiers, "leftbuttondown"];
    for (let i = 1; i <= 10; i++) {
      wc.sendInputEvent({ type: "mouseMove", ...at({ x: a.x + (b.x - a.x) * i / 10, y: a.y + (b.y - a.y) * i / 10 }), button: "left", modifiers: held });
      await this.pause(16);
    }
    wc.sendInputEvent({ type: "mouseUp", ...at(b), button: "left", clickCount: 1, modifiers });
    await this.pause(300);
    await this.settled(wc);
    this.stillUsable(key, id, signal);
    return this.result(id, wc);
  }
  /** type: text into what has the keyboard, at its cursor (never a password field or a frame). */
  async agentType(key, owner, text) {
    const { id, wc, signal } = this.usable(key, owner);
    this.requireReadable(wc);
    this.notInPlan(key, owner);
    const target = await this.prepareTarget(wc, null);
    if (target.secret) throw new AgentRefused(PASSWORD_REFUSAL);
    if (target.frame) throw new AgentRefused(FRAME_REFUSAL);
    if (!target.editable) throw new AgentRefused("Nothing that takes text has the keyboard: click a field first (computer left_click), then type.");
    const url = wc.getURL();
    await this.gate(key, owner, signal, { title: "Type into " + (target.name || "the field") + " on " + hostOf(url) + "?", body: `${url}

${text}` }, { url });
    this.stillUsable(key, id, signal);
    this.requireReadable(wc);
    this.agentState(id, "working", "typing" + (target.name ? " in " + target.name.slice(0, 40) : ""));
    this.blockedNav.delete(id);
    await this.perform(wc, TYPE_ACTIVE(text));
    await this.pause(200);
    await this.settled(wc);
    this.stillUsable(key, id, signal);
    return this.result(id, wc);
  }
  /** key: keys and shortcuts ("Backspace Delete", "ctrl+a"), repeated, as real key presses. */
  async agentKey(key, owner, text, repeat) {
    const { id, wc, signal } = this.usable(key, owner);
    this.requireReadable(wc);
    this.notInPlan(key, owner);
    const combos = parseKeys(text);
    const focus = await this.prepareTarget(wc, null);
    const edits = combos.some((c) => c.edits);
    if (edits && focus.secret) throw new AgentRefused(PASSWORD_REFUSAL);
    if (edits && focus.frame) throw new AgentRefused(FRAME_REFUSAL);
    const activates = combos.some((c) => c.code === "Enter" || c.code === "Space" && !focus.editable);
    const destination = activates ? focus.destination : "";
    if (destination) this.requireSite(destination);
    const url = wc.getURL();
    await this.gate(key, owner, signal, {
      title: "Press " + text.trim() + (repeat > 1 ? ` ${repeat} times` : "") + " on " + hostOf(url) + (focus.name ? " in " + focus.name : "") + "?",
      body: [url, destination].filter(Boolean).join("\n")
    }, { url, label: activates ? `${focus.name} ${focus.formWords}` : "", destination });
    this.stillUsable(key, id, signal);
    this.requireReadable(wc);
    this.agentState(id, "working", "pressing " + text.trim().slice(0, 40));
    this.blockedNav.delete(id);
    let on = JSON.stringify([focus.name, focus.destination, focus.type]);
    let sent = 0;
    for (let i = 0; i < repeat; i++) {
      for (const c of combos) {
        if (sent > 0 && (c.code === "Enter" || c.code === "Space")) {
          await this.pause(50);
          const now = await this.prepareTarget(wc, null);
          const acts = c.code === "Enter" || !now.editable;
          if (acts && JSON.stringify([now.name, now.destination, now.type]) !== on) {
            if (now.secret && c.edits) throw new AgentRefused(PASSWORD_REFUSAL);
            if (now.frame) throw new AgentRefused(FRAME_REFUSAL);
            const here = wc.getURL();
            await this.gate(key, owner, signal, {
              title: "Press " + (c.code === "Enter" ? "Enter" : "Space") + " on " + hostOf(here) + (now.name ? " in " + now.name : "") + "?",
              body: [here, now.destination].filter(Boolean).join("\n")
            }, { url: here, label: `${now.name} ${now.formWords}`, destination: now.destination });
            this.stillUsable(key, id, signal);
            this.requireReadable(wc);
            on = JSON.stringify([now.name, now.destination, now.type]);
          }
        }
        if (c.edits) {
          const now = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: FOCUS_STATE }]).catch(() => null);
          if (!now || now.secret) throw new AgentRefused(PASSWORD_REFUSAL);
          if (now.frame) throw new AgentRefused(FRAME_REFUSAL);
        }
        this.stillUsable(key, id, signal);
        this.sendKey(id, wc, c);
        sent++;
      }
      if (repeat > 1) await this.pause(10);
    }
    await this.pause(300);
    await this.settled(wc);
    this.stillUsable(key, id, signal);
    return this.result(id, wc);
  }
  /**
   * Keys a model sends, so they aren't taken for yours (what's yours isn't held to a model's rules).
   * Each by either name a key down can give it: its character ("!") or its key ("1" with Shift).
   */
  ownKeys = /* @__PURE__ */ new Map();
  /** Tabs whose page a model's script ran in (until it loads a new document): what the script left can still be there. */
  scripted = /* @__PURE__ */ new Set();
  /** The popups each tab opened (they can reach back into it through their opener). */
  popupsOf = /* @__PURE__ */ new Map();
  /**
   * Before the app hands a page something of yours (a saved password, files): a page a script ran
   * in is loaded afresh first, so nothing the script left there (a watcher on a field) sees it, and
   * the model reads it again (its references are from the old page).
   */
  async freshAfterScript(id, wc, what) {
    if (!this.scripted.has(id)) return;
    this.scripted.delete(id);
    for (const w of this.popupsOf.get(id) ?? []) if (!w.isDestroyed()) w.destroy();
    await wc.loadURL(wc.getURL()).catch(() => {
    });
    await this.settled(wc);
    throw new AgentRefused(`A script ran on this page, so the app loaded it afresh before ${what}. Read the page again, then try again.`);
  }
  sendKey(id, wc, c) {
    this.youActed.delete(id);
    const own = this.ownKeys.get(id);
    const dom = { Up: "arrowup", Down: "arrowdown", Left: "arrowleft", Right: "arrowright", Space: " " };
    const names = [...new Set([c.char && c.char !== "\r" ? c.char : "", dom[c.code] ?? c.code, c.code].filter(Boolean).map((n) => n.toLowerCase()))];
    this.ownKeys.set(id, { keys: [...own && own.until > Date.now() ? own.keys : [], names].slice(-200), until: Date.now() + 1e3 });
    wc.sendInputEvent({ type: "keyDown", keyCode: c.code, modifiers: c.modifiers });
    if (c.char) wc.sendInputEvent({ type: "char", keyCode: c.char, modifiers: c.modifiers });
    wc.sendInputEvent({ type: "keyUp", keyCode: c.code, modifiers: c.modifiers });
  }
  /** scroll: what's under a point of the last screenshot (or the page) by a number of wheel ticks. */
  async agentScroll(key, owner, direction, amount, coordinate) {
    const { id, wc, signal } = this.usable(key, owner);
    this.requireReadable(wc);
    let p = null;
    if (coordinate) p = await this.pagePoint(id, wc, coordinate[0], coordinate[1]).catch(() => null);
    const px = Math.round(amount * 100);
    const dx = direction === "left" ? -px : direction === "right" ? px : 0, dy = direction === "up" ? -px : direction === "down" ? px : 0;
    this.agentState(id, "working", `scrolling ${direction}`);
    const r = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: SCROLL_AT(p?.x ?? null, p?.y ?? null, dx, dy) }]).catch(() => null);
    await this.pause(150);
    this.stillUsable(key, id, signal);
    return { ...this.result(id, wc), scrolled: r?.moved ? `Scrolled ${direction} by ${amount} ticks.` : "Nothing scrolled (already at the end there, or nothing there scrolls)." };
  }
  /** scroll_to: an element into view by its ref. */
  async agentScrollTo(key, owner, ref) {
    const { id, wc, signal } = this.usable(key, owner);
    this.requireReadable(wc);
    const at = await this.locate(wc, ref);
    this.agentState(id, "working", "scrolling");
    await this.pause(100);
    this.stillUsable(key, id, signal);
    return { ...this.result(id, wc), scrolled: at.shown ? `Scrolled ref_${ref} into view.` : `ref_${ref} is on the page but not shown (it has no size, or is hidden).` };
  }
  /** wait: up to 10 seconds (cancelled with the chat's request). */
  async agentWait(key, owner, seconds) {
    const { id, wc, signal } = this.usable(key, owner);
    await this.pause(Math.round(Math.min(10, Math.max(0, seconds)) * 1e3), signal);
    this.stillUsable(key, id, signal);
    return this.result(id, wc);
  }
  /** form_input: a field's value set directly (a select by value or text, a box by true or false). */
  async agentFormInput(key, owner, ref, value) {
    const { id, wc, signal } = this.usable(key, owner);
    this.requireReadable(wc);
    this.notInPlan(key, owner);
    const target = await this.prepareTarget(wc, ref);
    if (target.file) throw new AgentRefused("That's a file field: use file_upload with its ref.");
    if (target.frame) throw new AgentRefused(FRAME_REFUSAL);
    if (target.secret) throw new AgentRefused(PASSWORD_REFUSAL);
    const url = wc.getURL();
    const shown2 = typeof value === "boolean" ? value ? "checked" : "unchecked" : `"${String(value).slice(0, 80)}"`;
    await this.gate(key, owner, signal, { title: `Set ${target.name || "the " + target.type.toLowerCase()} to ${shown2} on ${hostOf(url)}?`, body: `${url}

${String(value)}` }, { url, label: target.name });
    this.stillUsable(key, id, signal);
    this.requireReadable(wc);
    if (wc.getURL() !== url) throw new AgentRefused("The page changed while you were asked. Try again.");
    const at = await this.locate(wc, ref);
    await this.show(id, wc, at, "setting", at.name);
    this.stillUsable(key, id, signal);
    const r = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: FORM_SET(ref, value) }]).catch(() => null);
    if (!r || r.changed) throw new AgentRefused("The browser target changed after approval. Read the page again.");
    if (r.sensitive) throw new AgentRefused(PASSWORD_REFUSAL);
    if (r.error) throw new AgentRefused(r.error);
    await this.pause(200);
    await this.settled(wc);
    this.stillUsable(key, id, signal);
    return { ...this.result(id, wc), done: r.output ?? "done" };
  }
  /**
   * javascript_tool (Settings > Browser > Advanced, off unless you turn it on): never on a page
   * with a sign-in or payment field, a site with a saved password, or a payment, account or
   * compose address; asks first showing the code, except on Auto (or with no restrictions).
   * Evaluated as a REPL in the page: top-level await, the last expression's value returned. What
   * it changes stays (as with Claude in Chrome); only a script that timed out has its page reloaded.
   */
  async agentScript(key, owner, script) {
    const prefs = this.preferences();
    if (!prefs.allowScripts) throw new AgentRefused("Running scripts is off in this workspace's browser settings. Use the other browser tools, or ask the user.");
    const { id, wc, signal } = this.usable(key, owner);
    this.requireReadable(wc);
    if (this.modeNow(key, owner) === "plan") throw new AgentRefused(PLAN_REFUSAL);
    const url = wc.getURL();
    const origin = browserOrigin(url);
    let where = "";
    try {
      const u = new URL(url);
      where = u.pathname + u.search + u.hash;
    } catch {
    }
    if (SCRIPT_PAGES.some((re) => re.test(where))) throw new AgentRefused("Scripts never run on payment, account or compose pages.");
    let saved = true;
    try {
      const v = this.vault();
      saved = !origin || !v || !v.available || v.forOrigin(origin).length > 0;
    } catch {
    }
    if (saved) throw new AgentRefused("Scripts never run on a site with a saved password (or when the saved passwords can't be checked).");
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f​-‏‪-‮⁦-⁩﻿]/.test(script))
      throw new AgentRefused("The script has hidden or direction-changing characters, so it isn't shown or run. Write it in plain text.");
    const clean = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: CAN_CAPTURE }]).catch(() => false);
    if (clean !== true) throw new AgentRefused("Scripts never run on a page showing a sign-in or payment field.");
    if (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: SECRET_FILLED }]).catch(() => true) !== false) throw new AgentRefused("Scripts never run on a page where a password, code or card field holds something (shown or not).");
    await this.gate(key, owner, signal, {
      title: "Run a script on " + hostOf(url) + "?",
      body: `${url}

${script}`,
      why: "A script can do anything this page can, signed in as you. Read all of it before allowing."
    }, { url, kind: "script" });
    this.stillUsable(key, id, signal);
    if (!this.preferences().allowScripts) throw new AgentRefused("Running scripts was turned off meanwhile.");
    this.requireReadable(wc);
    if (wc.getURL() !== url) throw new AgentRefused("The page changed while you were asked, so the script didn't run.");
    if (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: CAN_CAPTURE }]).catch(() => false) !== true) throw new AgentRefused("The page now shows a sign-in or payment field, so the script didn't run.");
    if (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: SECRET_FILLED }]).catch(() => true) !== false) throw new AgentRefused("A password, code or card field on the page now holds something, so the script didn't run.");
    this.scripted.add(id);
    this.agentState(id, "working", "running a script");
    let t;
    let timedOut = false;
    const dbg = wc.debugger;
    const attached = dbg.isAttached();
    try {
      const show = (value) => {
        if (value === void 0) return "undefined";
        if (typeof value === "string") return value;
        try {
          return JSON.stringify(value, null, 2) ?? String(value);
        } catch {
          return String(value);
        }
      };
      const run3 = async () => {
        let fallback = false;
        if (!attached) {
          try {
            dbg.attach("1.3");
          } catch {
            fallback = true;
          }
        }
        if (fallback) return show(await wc.executeJavaScript(script, false));
        const r = await dbg.sendCommand("Runtime.evaluate", { expression: script, replMode: true, awaitPromise: true, returnByValue: true, userGesture: false });
        if (r.exceptionDetails) throw new Error(String(r.exceptionDetails.exception?.description ?? r.exceptionDetails.exception?.value ?? r.exceptionDetails.text ?? "Unknown error"));
        const v = r.result;
        if (!v || v.type === "undefined") return "undefined";
        if (v.type === "object" && v.subtype === "null") return "null";
        if (v.type === "function" || v.subtype === "node") return v.description ?? String(v.type);
        return v.value !== void 0 ? show(v.value) : v.description ?? "undefined";
      };
      let out = await Promise.race([
        run3(),
        new Promise((_, no) => t = setTimeout(() => (timedOut = true, no(new Error("Execution timeout: Code exceeded 20-second limit"))), 2e4))
      ]);
      if (out.length > 51200) out = out.substring(0, 51200) + "\n[OUTPUT TRUNCATED: Exceeded 50KB limit]";
      return out;
    } catch (e) {
      throw new AgentRefused(`JavaScript execution error: ${e.message}`);
    } finally {
      clearTimeout(t);
      if (!attached && dbg.isAttached()) dbg.detach();
      if (timedOut && !wc.isDestroyed()) {
        const again = wc.getURL();
        wc.forcefullyCrashRenderer();
        await this.pause(300);
        if (!wc.isDestroyed()) {
          await wc.loadURL(again).catch(() => {
          });
          await this.settled(wc);
        }
      }
    }
  }
  /**
   * file_upload: files from this PC into a page's file field. Asks first in every mode (unless
   * there are no restrictions), naming the files, their size and the site; never a file from a
   * folder of keys or sign-ins, or one named like a secret.
   */
  async agentUpload(key, owner, ref, files2) {
    const { id, wc, signal } = this.usable(key, owner);
    this.requireReadable(wc);
    if (this.modeNow(key, owner) === "plan") throw new AgentRefused(PLAN_REFUSAL);
    await this.freshAfterScript(id, wc, "handing it your files");
    if (!files2.length || files2.length > 20 || files2.some((f) => typeof f !== "string" || !f || f.length > 1e3)) throw new AgentRefused("Give the files' full paths on this PC (up to 20).");
    const home = fs46.realpathSync.native(os26.homedir());
    const picked = [];
    for (const file4 of files2) {
      const bad = uploadPathRefused(file4);
      if (bad) throw new AgentRefused(`${file4} can't be uploaded: ${bad}.`);
      let real2;
      let st;
      try {
        real2 = fs46.realpathSync.native(file4);
        st = fs46.statSync(real2);
      } catch {
        throw new AgentRefused(`There's no such file on this PC: ${file4}`);
      }
      if (!st.isFile()) throw new AgentRefused(`${file4} is a folder, not a file.`);
      if (st.size > MAX_UPLOAD) throw new AgentRefused(`${file4} is larger than 2 GB.`);
      const no = uploadPathRefused(real2) ?? [appDataDir(), app4.getPath("userData")].map((d) => uploadRefused(real2, fs46.existsSync(d) ? fs46.realpathSync.native(d) : d, home)).find(Boolean);
      if (no) throw new AgentRefused(`The app never uploads ${path49.basename(real2)}: ${no}. Ask the user to upload it themselves if they mean to.`);
      picked.push({ real: real2, st });
    }
    await this.prepareTarget(wc, ref);
    const at = await this.locate(wc, ref);
    const found2 = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: MARK_UPLOAD(ref, null) }]).catch(() => "changed");
    if (found2 === "changed") throw new AgentRefused("The page changed. Read it again.");
    if (!found2 || typeof found2 !== "object") throw new AgentRefused("That isn't a file field, or a button that opens one. Read the page again and use the file input (or the attach button).");
    if (picked.length > 1 && !found2.multiple) throw new AgentRefused("That file field takes one file: give one path.");
    const snaps = [];
    let handed = false;
    try {
      for (const p of picked) {
        try {
          snaps.push(await uploadSnapshot(p.real));
        } catch (e) {
          throw new AgentRefused(`${path49.basename(p.real)} couldn't be read (${e.message}).`);
        }
      }
      const size = (n) => n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
      const total = picked.reduce((s, p) => s + p.st.size, 0);
      const shelf = picked.every(({ real: real2 }) => ["documents", "downloads", "desktop"].some((d) => real2.toLowerCase().startsWith(path49.join(home, d).toLowerCase() + path49.sep) || real2.toLowerCase().startsWith(path49.join(home, d).toLowerCase() + " ")));
      const url = wc.getURL();
      await this.gate(key, owner, signal, {
        title: picked.length === 1 ? `Upload ${shownName(path49.basename(picked[0].real))} (${size(total)}) to ${hostOf(url)}?` : `Upload ${picked.length} files (${size(total)}) to ${hostOf(url)}?`,
        body: `${picked.map((p) => shownName(p.real)).join("\n")}

${url}`,
        why: `Uploading from this ${process.platform === "darwin" ? "Mac" : "PC"} asks in every mode.${shelf ? "" : " Not every file is in Documents, Downloads or Desktop: check they're the files you mean."}`
      }, { url, kind: "upload" });
      this.stillUsable(key, id, signal);
      this.requireReadable(wc);
      await this.freshAfterScript(id, wc, "handing it your files");
      await this.show(id, wc, at, "uploading to", "the file field");
      const nonce = randomBytes8(12).toString("hex");
      const marked = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: MARK_UPLOAD(ref, nonce) }]).catch(() => "changed");
      if (!marked || marked === "changed") throw new AgentRefused("The page changed while you were asked. Read it again.");
      const dbg = wc.debugger;
      const attached = dbg.isAttached();
      const cdp = (method, params) => {
        let t;
        return Promise.race([dbg.sendCommand(method, params), new Promise((_, no) => t = setTimeout(() => no(new Error("the page didn't answer")), 1e4))]).finally(() => clearTimeout(t));
      };
      try {
        if (!attached) {
          try {
            dbg.attach("1.3");
          } catch (e) {
            throw new AgentRefused(`The files couldn't be given to the page: close the developer tools on this tab, then try again (${e.message}).`);
          }
        }
        const { root } = await cdp("DOM.getDocument", { depth: 0 });
        const { nodeIds } = await cdp("DOM.querySelectorAll", { nodeId: root.nodeId, selector: `[data-cv-upload]` });
        if (nodeIds.length !== 1) throw new AgentRefused("The page has more than one field marked for this upload, so nothing was uploaded. Read it again.");
        const { nodeIds: ours } = await cdp("DOM.querySelectorAll", { nodeId: root.nodeId, selector: `input[type=file][data-cv-upload="${nonce}"]` });
        if (ours.length !== 1 || ours[0] !== nodeIds[0]) throw new AgentRefused("The file field changed. Read the page again.");
        this.stillUsable(key, id, signal);
        for (const s of snaps) if (await fileHash(s.file) !== s.hash) throw new AgentRefused("A copy of a file changed after you said yes, so nothing was uploaded.");
        await cdp("DOM.setFileInputFiles", { nodeId: ours[0], files: snaps.map((s) => s.file) });
        handed = true;
      } catch (e) {
        if (e instanceof AgentRefused) throw e;
        throw new AgentRefused(`The files couldn't be given to the page (${e.message}).`);
      } finally {
        if (!attached && dbg.isAttached()) dbg.detach();
        await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: `document.querySelectorAll("[data-cv-upload]").forEach((n) => n.removeAttribute("data-cv-upload"))` }]).catch(() => {
        });
      }
    } finally {
      if (!handed) for (const s of snaps) s.drop();
    }
    await this.pause(400);
    this.stillUsable(key, id, signal);
    return this.result(id, wc);
  }
  // ------------------------------------------------------------ pictures
  /**
   * The page as a picture (its frame: at most 1280 wide, the coordinates every pointer action
   * uses) and at full resolution (for zoom), refused on a page showing a sign-in or payment field
   * or frame.
   */
  async capture(key, owner) {
    const { id, wc, signal } = this.usable(key, owner);
    this.requireReadable(wc);
    this.agentState(id, "working", "looking at the page");
    const refuse2 = () => new AgentRefused("This page shows a sign-in or payment field, so no screenshot is taken. Read the page instead (read_page or get_page_text), or ask the user.");
    const canCapture = async () => {
      if (!await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: CAN_CAPTURE }]).catch(() => false)) throw refuse2();
      for (const frame2 of wc.mainFrame.framesInSubtree) {
        if (frame2 === wc.mainFrame || frame2.url.startsWith("about:")) continue;
        if (!frame2.url) throw refuse2();
        const size = await frame2.executeJavaScript("[innerWidth, innerHeight]").catch(() => null);
        if (!size) throw refuse2();
        if (size[0] < 8 || size[1] < 8) continue;
        let host = "";
        try {
          host = new URL(frame2.url).hostname;
        } catch {
        }
        if (!host || SENSITIVE_FRAME_HOST.test(host)) throw refuse2();
        if (await frame2.executeJavaScript(CAN_CAPTURE).catch(() => false) !== true) throw refuse2();
      }
      this.stillUsable(key, id, signal);
      this.requireReadable(wc);
    };
    await canCapture();
    const view = this.tabs.get(id).view;
    const win = this.win();
    const inWindow = !!win?.contentView.children.includes(view);
    const timeout = (p) => {
      let t;
      return Promise.race([p, new Promise((_, no) => t = setTimeout(() => no(new Error("the page didn't draw in time")), 1e4))]).finally(() => clearTimeout(t));
    };
    const grab = async () => {
      try {
        const first = await timeout(wc.capturePage());
        if (!first.isEmpty()) return first;
      } catch (e) {
        if (/didn't draw in time/.test(e.message)) throw e;
      }
      wc.invalidate();
      await this.pause(250);
      return await timeout(wc.capturePage());
    };
    const raw = inWindow || !win ? await grab() : await this.drawn(id, grab);
    await canCapture();
    const frame = raw.getSize().width > 1280 ? raw.resize({ width: 1280 }) : raw;
    const seen = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: VIEW_STATE }]).catch(() => "");
    return { id, wc, raw, frame, seen, cssWidth: Number(seen.split(",")[2]) };
  }
  /**
   * Runs `fn` with a tab that is out of the window drawn just past the window's left edge, where
   * you can't see it, then out again: a tab out of the window paints nothing (capturePage would
   * wait for ever, and pointer moves wait for a frame that never comes).
   */
  async drawn(id, fn) {
    const view = this.tabs.get(id).view;
    const win = this.win();
    if (!win || win.isDestroyed() || win.contentView.children.includes(view)) return fn();
    const size = this.offstage();
    this.capturing.add(id);
    win.contentView.addChildView(view, 0);
    view.setBounds({ x: -size.width - 50, y: 0, width: size.width, height: size.height });
    view.setVisible(true);
    try {
      await this.pause(150);
      return await fn();
    } finally {
      this.capturing.delete(id);
      if (this.tabs.has(id) && !win.isDestroyed() && !(id === this.activeId && this.shown && this.bounds)) {
        view.setVisible(false);
        win.contentView.removeChildView(view);
        view.setBounds(size);
      } else this.place(true);
    }
  }
  /** screenshot: the frame (whose pixels every coordinate is in), returned scaled down if asked. */
  async agentScreenshot(key, owner, scale = 1) {
    const { id, wc, frame, seen, cssWidth } = await this.capture(key, owner);
    const { width, height } = frame.getSize();
    if (cssWidth > 0 && width > 0) this.shots.set(id, { url: wc.getURL(), scale: cssWidth / width, view: seen, width, height });
    const img = scale < 1 ? frame.resize({ width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }) : frame;
    const s = img.getSize();
    return {
      data: img.toPNG().toString("base64"),
      note: `Screenshot of tab ${id}: the coordinate frame is ${width}x${height}.` + (s.width !== width ? ` This image is scaled to ${s.width}x${s.height}: coordinates are still in the full-resolution ${width}x${height} frame.` : "")
    };
  }
  /** zoom: a region of the frame (x0, y0, x1, y1), cut from the full-resolution picture and enlarged. */
  async agentZoom(key, owner, region, scale = 1) {
    const { raw, frame } = await this.capture(key, owner);
    const { width: fw, height: fh } = frame.getSize();
    const [x0, y0, x1, y1] = region;
    if (![x0, y0, x1, y1].every(Number.isFinite) || x0 < 0 || y0 < 0 || x1 <= x0 || y1 <= y0 || x1 > fw + 2 || y1 > fh + 2)
      throw new AgentRefused(`The region must be (x0, y0, x1, y1) inside the ${fw}x${fh} coordinate frame, with x1 > x0 and y1 > y0.`);
    const { width: rw, height: rh } = raw.getSize();
    const k = rw / fw;
    const left = Math.min(rw - 1, Math.round(x0 * k)), top = Math.min(rh - 1, Math.round(y0 * k));
    const rect = { x: left, y: top, width: Math.max(1, Math.min(rw - left, Math.round((Math.min(x1, fw) - x0) * k))), height: Math.max(1, Math.min(rh - top, Math.round((Math.min(y1, fh) - y0) * k))) };
    const fit = Math.min(1280 / rect.width, 800 / rect.height, 4) * scale;
    const img = raw.crop(rect).resize({ width: Math.max(1, Math.round(rect.width * fit)), height: Math.max(1, Math.round(rect.height * fit)) });
    const s = img.getSize();
    return { data: img.toPNG().toString("base64"), note: `Zoomed into (${x0}, ${y0}) to (${x1}, ${y1}) of the ${fw}x${fh} coordinate frame: this image is ${s.width}x${s.height}. Coordinates for clicks are still in the ${fw}x${fh} frame.` };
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
      o.control.abort();
      if (o.idle) clearTimeout(o.idle);
      this.owners.delete(id);
      if (o.owner.conversationId) this.lastTab.set(o.owner.conversationId, id);
      const t = this.tabs.get(id);
      if (t) t.tab.agent = null;
    }
    this.plans.delete(key);
    this.seenMode.delete(key);
    this.changed();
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
import http3 from "node:http";
import { randomBytes as randomBytes9 } from "node:crypto";
var TAB_ID = (what) => ({ type: "number", description: `Tab ID to ${what}. Must be a tab in the current group. Use tabs_context_mcp first if you don't have a valid tab ID.` });
var REF_DESCRIPTION = 'Element reference ID from read_page or find tools (e.g., "ref_38", "ref_412877")';
var ACTS = { readOnlyHint: false, destructiveHint: true, openWorldHint: true };
var READS = { readOnlyHint: true, openWorldHint: true };
var TOOLS = [
  {
    name: "tabs_context_mcp",
    description: "Get context information about the current MCP tab group. Returns all tab IDs inside the group if it exists. CRITICAL: You must get the context at least once before using other browser automation tools so you know what tabs exist. Each new conversation should create its own new tab (using tabs_create_mcp) rather than reusing existing tabs, unless the user explicitly asks to use an existing tab.",
    inputSchema: { type: "object", properties: { createIfEmpty: { type: "boolean", description: "Creates a new MCP tab group if none exists, creates a new Window with a new tab group containing an empty tab (which can be used for this conversation). If the group exists but its first tab was closed, this opens a new empty tab in it. Otherwise it has no effect." } }, required: [] },
    annotations: READS
  },
  {
    name: "tabs_create_mcp",
    description: "Creates a new empty tab in the MCP tab group.",
    inputSchema: { type: "object", properties: {}, required: [] },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true }
  },
  {
    name: "navigate",
    description: "Navigate to a URL, or go forward/back in browser history. If you don't have a valid tab ID, use tabs_context_mcp first to get available tabs.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: 'The URL to navigate to. Can be provided with or without protocol (defaults to https://). Use "forward" to go forward in history or "back" to go back in history.' },
        tabId: TAB_ID("navigate"),
        force: { type: "boolean", description: 'If the page shows a "Leave site?" dialog because of unsaved changes, discard those changes and navigate anyway. Defaults to false: navigation is blocked and an error is returned so you can decide first.' }
      },
      required: ["url", "tabId"]
    },
    annotations: ACTS
  },
  {
    name: "read_page",
    description: "Get an accessibility tree representation of elements on the page. By default returns all elements including non-visible ones. Output is limited to 50000 characters. If the output exceeds this limit it is truncated at a line boundary, with a note giving the full size: pass a larger max_chars, or use depth/ref_id to focus on part of the page. Optionally filter for only interactive elements. If you don't have a valid tab ID, use tabs_context_mcp first to get available tabs.",
    inputSchema: {
      type: "object",
      properties: {
        filter: { type: "string", enum: ["interactive", "all"], description: 'Filter elements: "interactive" for buttons/links/inputs only, "all" for all elements including non-visible ones (default: all elements)' },
        tabId: TAB_ID("read from"),
        depth: { type: "number", description: "Maximum depth of the tree to traverse (default: 15). Use a smaller depth if output is too large." },
        ref_id: { type: "string", description: "Reference ID of a parent element to read. Will return the specified element and all its children. Use this to focus on a specific part of the page when output is too large." },
        max_chars: { type: "number", description: "Maximum characters for output (default: 50000). Set to a higher value if your client can handle large outputs." }
      },
      required: ["tabId"]
    },
    annotations: READS
  },
  {
    name: "find",
    description: `Find elements on the page using natural language. Can search for elements by their purpose (e.g., "search bar", "login button") or by text content (e.g., "organic mango product"). Returns up to 20 matching elements with references that can be used with other tools. If more than 20 matches exist, you'll be notified to use a more specific query. If you don't have a valid tab ID, use tabs_context_mcp first to get available tabs.`,
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: 'Natural language description of what to find (e.g., "search bar", "add to cart button", "product title containing organic")' },
        tabId: TAB_ID("search in")
      },
      required: ["query", "tabId"]
    },
    annotations: READS
  },
  {
    name: "computer",
    description: "Use a mouse and keyboard to interact with a web browser, and take screenshots. If you don't have a valid tab ID, use tabs_context_mcp first to get available tabs.\n* Whenever you intend to click on an element like an icon, you should consult a screenshot to determine the coordinates of the element before moving the cursor.\n* If you tried clicking on a program or link but it failed to load, even after waiting, try adjusting your click location so that the tip of the cursor visually falls on the element that you want to click.\n* Make sure to click any buttons, links, icons, etc with the cursor tip in the center of the element. Don't click boxes on their edges unless asked.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["left_click", "right_click", "type", "screenshot", "wait", "scroll", "key", "left_click_drag", "double_click", "triple_click", "zoom", "scroll_to", "hover"],
          description: "The action to perform:\n* `left_click`: Click the left mouse button at the specified coordinates.\n* `right_click`: Click the right mouse button at the specified coordinates to open context menus.\n* `double_click`: Double-click the left mouse button at the specified coordinates.\n* `triple_click`: Triple-click the left mouse button at the specified coordinates.\n* `type`: Type a string of text.\n* `screenshot`: Take a screenshot of the screen.\n* `wait`: Wait for a specified number of seconds.\n* `scroll`: Scroll up, down, left, or right at the specified coordinates.\n* `key`: Press a specific keyboard key.\n* `left_click_drag`: Drag from start_coordinate to coordinate.\n* `zoom`: Take a screenshot of a specific region for closer inspection.\n* `scroll_to`: Scroll an element into view using its element reference ID from read_page or find tools.\n* `hover`: Move the mouse cursor to the specified coordinates or element without clicking. Useful for revealing tooltips, dropdown menus, or triggering hover states."
        },
        coordinate: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2, description: "(x, y): The x (pixels from the left edge) and y (pixels from the top edge) coordinates. Required for `left_click`, `right_click`, `double_click`, `triple_click`, and `scroll`. For `left_click_drag`, this is the end position." },
        text: { type: "string", description: 'The text to type (for `type` action) or the key(s) to press (for `key` action). For `key` action: Provide space-separated keys (e.g., "Backspace Backspace Delete"). Supports keyboard shortcuts using the platform\'s modifier key (use "cmd" on Mac, "ctrl" on Windows/Linux, e.g., "cmd+a" or "ctrl+a" for select all). Page zoom shortcuts (e.g. "cmd+=", "ctrl+-", "cmd+0") are not supported and will return an error - use the `zoom` action to magnify a region of the page instead.' },
        duration: { type: "number", minimum: 0, maximum: 10, description: "The number of seconds to wait. Required for `wait`. Maximum 10 seconds." },
        scroll_direction: { type: "string", enum: ["up", "down", "left", "right"], description: "The direction to scroll. Required for `scroll`." },
        scroll_amount: { type: "number", minimum: 1, maximum: 10, description: "The number of scroll wheel ticks. Optional for `scroll`, defaults to 3." },
        start_coordinate: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2, description: "(x, y): The starting coordinates for `left_click_drag`." },
        region: { type: "array", items: { type: "number" }, minItems: 4, maxItems: 4, description: "(x0, y0, x1, y1): The rectangular region to capture for `zoom`. Coordinates define a rectangle from top-left (x0, y0) to bottom-right (x1, y1) in pixels from the viewport origin. Required for `zoom` action. Useful for inspecting small UI elements like icons, buttons, or text." },
        scale: { type: "number", minimum: 0.1, maximum: 1, description: "For `screenshot` and `zoom` only. Scale factor in [0.1, 1] for the returned image; 1 (default) uses the full image token budget, 0.5 returns an image at half the width and height (~quarter of the tokens). Coordinates are ALWAYS in the full-resolution coordinate frame (reported with every scaled screenshot), never in the scaled image's own pixels." },
        repeat: { type: "number", minimum: 1, maximum: 100, description: "Number of times to repeat the key sequence. Only applicable for `key` action. Must be a positive integer between 1 and 100. Default is 1. Useful for navigation tasks like pressing arrow keys multiple times." },
        ref: { type: "string", description: REF_DESCRIPTION + ". Required for `scroll_to` action. Can be used as alternative to `coordinate` for click actions." },
        modifiers: { type: "string", description: 'Modifier keys for click actions. Supports: "ctrl", "shift", "alt", "cmd" (or "meta"), "win" (or "windows"). Can be combined with "+" (e.g., "ctrl+shift", "cmd+alt"). Optional.' },
        tabId: TAB_ID("execute the action on")
      },
      required: ["action", "tabId"]
    },
    annotations: ACTS
  },
  {
    name: "form_input",
    description: "Set values in form elements using element reference ID from read_page or find tools. If you don't have a valid tab ID, use tabs_context_mcp first to get available tabs.",
    inputSchema: {
      type: "object",
      properties: {
        ref: { type: "string", description: REF_DESCRIPTION },
        value: { type: ["string", "boolean", "number"], description: "The value to set. For checkboxes use boolean, for selects use option value or text, for other inputs use appropriate string/number" },
        tabId: TAB_ID("set form value in")
      },
      required: ["ref", "value", "tabId"]
    },
    annotations: ACTS
  },
  {
    name: "get_page_text",
    description: "Extract raw text content from the page, prioritizing article content. Ideal for reading articles, blog posts, or other text-heavy pages. Returns plain text without HTML formatting. If you don't have a valid tab ID, use tabs_context_mcp first to get available tabs. Output is limited to 50000 characters by default. If the output exceeds this limit it is truncated at a line boundary, with a note giving the full size: pass a larger max_chars, or use read_page with a ref_id to focus on a smaller section.",
    inputSchema: {
      type: "object",
      properties: {
        tabId: TAB_ID("extract text from"),
        max_chars: { type: "number", description: "Maximum characters for output (default: 50000). Set to a higher value if your client can handle large outputs." }
      },
      required: ["tabId"]
    },
    annotations: READS
  },
  {
    name: "javascript_tool",
    description: "Execute JavaScript code in the context of the current page. The code runs in the page's context and can interact with the DOM, window object, and page variables. Returns the result of the last expression or any thrown errors. If you don't have a valid tab ID, use tabs_context_mcp first to get available tabs. In the Pigeon browser it runs only if the user turned scripts on in Settings > Browser, never on pages with sign-in or payment fields, sites with a saved password, or payment and account pages; the user sees the code first unless the chat is on Auto (or has no restrictions). What it changes in the page stays.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", description: "Must be set to 'javascript_exec'" },
        text: { type: "string", description: "The JavaScript code to execute. Evaluated in the page context with REPL semantics: top-level `await` works, and the result of the last expression is returned automatically: write the expression you want (e.g. `window.myData.value`, or `await fetch(url).then(r=>r.json())`) rather than `return ...`. You can access and modify the DOM, call page functions, and interact with page variables." },
        tabId: TAB_ID("execute the code in")
      },
      required: ["action", "text", "tabId"]
    },
    annotations: ACTS
  },
  {
    name: "file_upload",
    description: "Upload one or multiple files from this PC to a file input element on the page, by their full paths. Do not click on file upload buttons or file inputs: clicking opens a native file picker dialog that you cannot see or interact with. Instead, use read_page or find to locate the file input element (or the button or drop area that opens it), then use this tool with its ref to upload files directly. The user is asked first. Files in folders of keys or sign-ins, and ones named like secrets (.env, .pem, keys), are refused.",
    inputSchema: {
      type: "object",
      properties: {
        paths: { type: "array", items: { type: "string" }, description: "Full paths of the files on this PC to upload (e.g. C:\\Users\\me\\Documents\\report.pdf)." },
        ref: { type: "string", description: 'Element reference ID of the file input from read_page or find tools (e.g., "ref_38", "ref_412877").' },
        tabId: { type: "number", description: "Tab ID where the file input is located. Use tabs_context_mcp first if you don't have a valid tab ID." }
      },
      required: ["paths", "ref", "tabId"]
    },
    annotations: ACTS
  },
  {
    name: "update_plan",
    description: "Present a plan to the user for approval before taking actions. The user will see the domains you intend to visit and your approach. Once approved, you can proceed with actions on the approved domains without additional permission prompts.",
    inputSchema: {
      type: "object",
      properties: {
        domains: { type: "array", items: { type: "string" }, description: "List of domains you will visit (e.g., ['github.com', 'stackoverflow.com']). These domains will be approved for the session when the user accepts the plan." },
        approach: { type: "array", items: { type: "string" }, description: "High-level description of what you will do. Focus on outcomes and key actions, not implementation details. Be concise - aim for 3-7 items." }
      },
      required: ["domains", "approach"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true }
  },
  {
    name: "browser_sign_in",
    description: "Sign in to the site in this chat's tab with the user's saved password: the app fills the sign-in form in and sends it (after the user confirms with Windows Hello or the approval card). You never see the password. Use it when the page asks you to sign in; if nothing is saved, ask the user to sign in.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true }
  }
];
var MAX_CHARS2 = 5e4;
function truncated(text, max, hint) {
  if (text.length <= max) return text;
  let at = text.lastIndexOf("\n", max);
  if (at <= 0) at = Math.max(0, max);
  return text.slice(0, at) + `

[output truncated at ${max} of ${text.length} characters. Pass a larger max_chars (default 50000) to see more, ${hint}.]`;
}
var queues = /* @__PURE__ */ new Map();
var refused = (text) => ({ isError: true, content: [{ type: "text", text }] });
function runTool(pane, key, owner, name, args) {
  const run3 = (queues.get(key) ?? Promise.resolve()).then(() => owner.signal.aborted ? refused("This browser request was cancelled.") : runToolNow(pane, key, owner, name, args));
  const tail = run3.catch(() => {
  });
  queues.set(key, tail);
  void tail.then(() => queues.get(key) === tail && queues.delete(key));
  return run3;
}
var IN_TAB = /* @__PURE__ */ new Set(["navigate", "read_page", "find", "computer", "form_input", "get_page_text", "javascript_tool", "file_upload"]);
async function runToolNow(pane, key, owner, name, args) {
  if (IN_TAB.has(name)) await pane.yourTurn(key, owner);
  const text = (v) => ({ content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v) }] });
  const image = (r) => ({ content: [{ type: "image", data: r.data, mimeType: "image/png" }, { type: "text", text: r.note }] });
  const refOf = (value, required = true) => {
    if (value === void 0 && !required) return void 0;
    const m = typeof value === "string" ? /^ref_(\d{1,6})$/.exec(value.trim()) : null;
    if (!m || Number(m[1]) < 1) throw new AgentRefused('Use an element reference ID from read_page or find (such as "ref_12").');
    return Number(m[1]);
  };
  const point = (value, what, size = 2) => {
    if (!Array.isArray(value) || value.length !== size || !value.every((n) => typeof n === "number" && Number.isFinite(n))) throw new AgentRefused(`${what} must be ${size} numbers.`);
    return value;
  };
  const chars = (value) => typeof value === "number" && value > 0 ? Math.min(Math.floor(value), 2e6) : MAX_CHARS2;
  try {
    if (IN_TAB.has(name)) pane.requireTab(key, owner, args.tabId);
    switch (name) {
      case "tabs_context_mcp":
        return text(pane.agentTabsContext(key, owner, args.createIfEmpty === true));
      case "tabs_create_mcp":
        return text(pane.agentTabsCreate(key, owner));
      case "navigate":
        if (typeof args.url !== "string" || !args.url.trim() || args.url.length > 8e3) return refused('Give a URL (or "back" or "forward").');
        return text(await pane.agentNavigate(key, owner, args.url, args.force === true));
      case "read_page": {
        const depth = typeof args.depth === "number" && args.depth >= 0 ? Math.min(Math.floor(args.depth), 200) : 15;
        const r = await pane.agentReadPage(key, owner, { filter: args.filter === "interactive" ? "interactive" : "all", depth, ref: args.ref_id === void 0 ? null : refOf(args.ref_id) });
        const tree = truncated(r.text || "(nothing on this part of the page)", chars(args.max_chars), "or use depth/ref_id to focus on part of the page");
        return text(`Page: ${r.title}
URL: ${r.url}

${tree}

Viewport: ${r.viewport}`);
      }
      case "find": {
        const query2 = typeof args.query === "string" ? args.query.replace(/\s+/g, " ").trim() : "";
        if (!query2 || query2.length > 500) return refused("Query parameter is required");
        const r = await pane.agentFind(key, owner, query2);
        if (!r.matches.length) return refused(`Page: ${r.title}
URL: ${r.url}

No matching elements found`);
        const lines = r.matches.map((m) => `- ref_${m.ref}: ${m.role}${m.name ? ` "${m.name}"` : ""}${m.attrs ? ` (${m.attrs})` : ""} - ${m.why}`);
        return text(`Page: ${r.title}
URL: ${r.url}

Found ${r.total} matching element${r.total === 1 ? "" : "s"}${r.total > r.matches.length ? ` (showing first ${r.matches.length}, use a more specific query to narrow results)` : ""}

${lines.join("\n")}`);
      }
      case "get_page_text": {
        const r = await pane.agentPageText(key, owner);
        const body = truncated(r.text || "(no text content found: the page may contain only images, videos, or canvas-based content)", chars(args.max_chars), "or use read_page with a ref_id to focus on a smaller section");
        return text(`Title: ${r.title}
URL: ${r.url}
Source element: <${r.source}>${r.fellBack ? " (the page's main content element had almost no text, so this is all of <body>)" : ""}
---
${body}`);
      }
      case "computer": {
        const action = args.action;
        const modifiers = typeof args.modifiers === "string" && args.modifiers.trim() ? parseModifiers(args.modifiers) : [];
        const aim = () => ({ ref: refOf(args.ref, false), coordinate: args.ref === void 0 ? point(args.coordinate, "coordinate") : void 0 });
        const scale = typeof args.scale === "number" && args.scale >= 0.1 && args.scale <= 1 ? args.scale : 1;
        switch (action) {
          case "left_click":
          case "right_click":
          case "double_click":
          case "triple_click":
            return text(await pane.agentClick(key, owner, { ...aim(), button: action === "right_click" ? "right" : "left", count: action === "double_click" ? 2 : action === "triple_click" ? 3 : 1, modifiers }));
          case "hover":
            return text(await pane.agentHover(key, owner, aim()));
          case "type":
            if (typeof args.text !== "string" || !args.text || args.text.length > 1e4) return refused("Give the text to type (up to 10,000 characters).");
            return text(await pane.agentType(key, owner, args.text));
          case "key": {
            if (typeof args.text !== "string" || !args.text.trim()) return refused('Give the key(s) to press in text (such as "Enter" or "ctrl+a").');
            const repeat = args.repeat === void 0 ? 1 : Number(args.repeat);
            if (!Number.isInteger(repeat) || repeat < 1 || repeat > 100) return refused("repeat must be a whole number from 1 to 100.");
            return text(await pane.agentKey(key, owner, args.text, repeat));
          }
          case "screenshot":
            return image(await pane.agentScreenshot(key, owner, scale));
          case "zoom":
            return image(await pane.agentZoom(key, owner, point(args.region, "region (x0, y0, x1, y1)", 4), scale));
          case "wait": {
            const duration = Number(args.duration);
            if (!Number.isFinite(duration) || duration < 0 || duration > 10) return refused("duration must be a number of seconds from 0 to 10.");
            return text(await pane.agentWait(key, owner, duration));
          }
          case "scroll": {
            const direction = args.scroll_direction;
            if (direction !== "up" && direction !== "down" && direction !== "left" && direction !== "right") return refused("scroll_direction must be up, down, left or right.");
            const amount = args.scroll_amount === void 0 ? 3 : Number(args.scroll_amount);
            if (!Number.isFinite(amount) || amount < 1 || amount > 10) return refused("scroll_amount must be from 1 to 10.");
            return text(await pane.agentScroll(key, owner, direction, amount, args.coordinate === void 0 ? void 0 : point(args.coordinate, "coordinate")));
          }
          case "left_click_drag":
            return text(await pane.agentDrag(key, owner, point(args.start_coordinate, "start_coordinate"), point(args.coordinate, "coordinate"), modifiers));
          case "scroll_to":
            return text(await pane.agentScrollTo(key, owner, refOf(args.ref)));
          default:
            return refused(`Invalid computer action: ${String(action)}`);
        }
      }
      case "form_input": {
        const value = args.value;
        if (typeof value !== "string" && typeof value !== "boolean" && typeof value !== "number") return refused("Value parameter is required");
        if (typeof value === "string" && value.length > 1e4) return refused("Use a value of up to 10,000 characters.");
        return text(await pane.agentFormInput(key, owner, refOf(args.ref), value));
      }
      case "javascript_tool":
        if (args.action !== "javascript_exec") return refused("'javascript_exec' is the only supported action");
        if (typeof args.text !== "string" || !args.text.trim() || args.text.length > 4e3) return refused("Give code of up to 4,000 characters (the user reads all of it before it runs).");
        return text(await pane.agentScript(key, owner, args.text));
      case "file_upload": {
        const paths = args.paths;
        if (!Array.isArray(paths) || !paths.length || !paths.every((p) => typeof p === "string")) return refused("Give paths: the full paths of the files on this PC.");
        return text(await pane.agentUpload(key, owner, refOf(args.ref), paths));
      }
      case "update_plan":
        if (!Array.isArray(args.domains) || !Array.isArray(args.approach))
          return refused(JSON.stringify({ type: "validation_error", message: "Invalid plan format. Both 'domains' and 'approach' are required arrays." }));
        return text(await pane.agentPlan(key, owner, args.domains.slice(0, 50), args.approach.slice(0, 20)));
      case "browser_sign_in":
        return text(await pane.agentSignIn(key, owner));
      default:
        return { content: [{ type: "text", text: `No tool called ${name}` }], isError: true };
    }
  } catch (e) {
    const msg = e instanceof AgentRefused ? e.message : `The browser couldn't do that: ${e.message}`;
    return { content: [{ type: "text", text: msg }], isError: true };
  }
}
function isRecord2(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
async function startToolServer(pane, owners2, version) {
  const secret = randomBytes9(24).toString("base64url");
  const server = http3.createServer((req, res) => {
    const respond = (status, body) => {
      if (res.destroyed) return;
      res.writeHead(status, body === void 0 ? {} : { "content-type": "application/json" });
      res.end(body === void 0 ? void 0 : JSON.stringify(body));
    };
    const address = server.address();
    const match = /^\/mcp\/([\w-]+)\/([\w-]{8,80})$/.exec(req.url ?? "");
    if (!address || typeof address !== "object" || req.headers.host !== "127.0.0.1:" + address.port || req.headers.origin || !match || match[1] !== secret)
      return respond(404);
    if (req.method !== "POST") return respond(405);
    const key = match[2];
    const disconnected = new AbortController();
    res.once("close", () => disconnected.abort());
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1e6) req.destroy();
    });
    req.on("error", () => disconnected.abort());
    req.on("end", () => {
      const handle2 = async () => {
        const error = (id2, code, message2) => respond(200, { jsonrpc: "2.0", id: id2, error: { code, message: message2 } });
        let message;
        try {
          message = JSON.parse(raw);
        } catch {
          return error(null, -32700, "Parse error");
        }
        if (!isRecord2(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string")
          return error(null, -32600, "Invalid request");
        const { id, method } = message;
        if (id === void 0) return respond(202);
        if (id !== null && typeof id !== "number" && typeof id !== "string")
          return error(null, -32600, "Invalid request ID");
        const params = isRecord2(message.params) ? message.params : {};
        const ok = (result) => respond(200, { jsonrpc: "2.0", id, result });
        switch (method) {
          case "initialize":
            return ok({ protocolVersion: typeof params.protocolVersion === "string" ? params.protocolVersion : "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "conversations-browser", version }, instructions: `This is the browser built into the Pigeon app, shown beside this chat: it is the one the user means by "the browser". Use it for any web page unless the user names Chrome or Claude in Chrome. Call tabs_context_mcp first (createIfEmpty: true opens this chat's own tab) and use its tabId with the other tools; each chat has one tab of its own here. Saved sign-ins are filled in for you (browser_sign_in); you never see passwords. To be quick: call tabs_context_mcp once per chat (the tabId stays the same; call it again if a tool says the tab is gone); read a page once (read_page, find or get_page_text) and work from its refs, keeping big pages short with read_page's filter "interactive" or ref_id; on canvas apps (Figma, maps, editors), where the page's text says little, look with a screenshot (scale 0.5) instead of reading the whole page after every step.` });
          case "ping":
            return ok({});
          case "tools/list":
            return ok({ tools: TOOLS });
          case "tools/call": {
            if (typeof params.name !== "string" || params.arguments !== void 0 && !isRecord2(params.arguments))
              return error(id, -32602, "Invalid tool parameters");
            const owner = owners2(key);
            if (!owner) return ok(refused("There is no active chat for this browser request."));
            const signal = AbortSignal.any([owner.signal, disconnected.signal]);
            const live2 = () => owners2(key) ?? owner;
            const result = await runTool(pane(), key, {
              ...owner,
              signal,
              get mode() {
                return live2().mode;
              },
              get auto() {
                return live2().auto;
              }
            }, params.name, params.arguments ?? {});
            return ok(signal.aborted ? refused("This browser request was cancelled.") : result);
          }
          default:
            return error(id, -32601, "Method not found");
        }
      };
      void handle2().catch(() => respond(500));
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const port = server.address().port;
  return {
    urlFor: (key) => "http://127.0.0.1:" + port + "/mcp/" + secret + "/" + key,
    close: () => server.close()
  };
}

// src/main/browser/hello.ts
import { execFile as execFile7 } from "node:child_process";
import { createHash as createHash7 } from "node:crypto";
var KEY_NAME = "Conversations saved passwords";
var WINDOWS_BUFFER_METHODS = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Security.Credentials.KeyCredentialManager, Windows.Security.Credentials, ContentType = WindowsRuntime]
$null = [Windows.Security.Cryptography.CryptographicBuffer, Windows.Security.Cryptography, ContentType = WindowsRuntime]
$signMethod = [Windows.Security.Credentials.KeyCredential].GetMethod('RequestSignAsync')
$encodeMethod = [Windows.Security.Cryptography.CryptographicBuffer].GetMethod('EncodeToBase64String')
function Invoke-BufferMethod($method, $target, $buffer) {
  $parameters = [object[]]::new(1)
  $parameters[0] = $buffer
  $method.Invoke($target, $parameters)
}
`;
var SCRIPT = `
$step = 'start'
try {
${WINDOWS_BUFFER_METHODS}
  $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' } | Select-Object -First 1
  function Await($op, $type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
  $step = 'support'
  if (-not (Await ([Windows.Security.Credentials.KeyCredentialManager]::IsSupportedAsync()) ([bool]))) { 'unavailable'; exit 0 }
  $step = 'open'
  $name = $env:CV_HELLO_KEY
  $r = Await ([Windows.Security.Credentials.KeyCredentialManager]::OpenAsync($name)) ([Windows.Security.Credentials.KeyCredentialRetrievalResult])
  if ($r.Status -eq 'NotFound') {
    $step = 'create'
    $r = Await ([Windows.Security.Credentials.KeyCredentialManager]::RequestCreateAsync($name, [Windows.Security.Credentials.KeyCredentialCreationOption]::FailIfExists)) ([Windows.Security.Credentials.KeyCredentialRetrievalResult])
  }
  if ($r.Status -eq 'UserCanceled' -or $r.Status -eq 'UserPrefersPassword') { 'refused'; exit 0 }
  if ($r.Status -ne 'Success') { 'failed:' + $step; exit 0 }
  $step = 'sign'
  $challenge = [Windows.Security.Cryptography.CryptographicBuffer]::DecodeFromBase64String($env:CV_HELLO_CHALLENGE)
  $op = Invoke-BufferMethod $signMethod $r.Credential $challenge
  $s = Await $op ([Windows.Security.Credentials.KeyCredentialOperationResult])
  if ($s.Status -eq 'UserCanceled' -or $s.Status -eq 'UserPrefersPassword') { 'refused'; exit 0 }
  if ($s.Status -ne 'Success') { 'failed:sign'; exit 0 }
  $step = 'encode'
  $encoded = Invoke-BufferMethod $encodeMethod $null $s.Result
  'sig:' + $encoded
} catch {
  'failed:' + $step
}
`;
function parseHelloReply(reply) {
  if (reply === "refused" || reply === "unavailable") return reply;
  if (reply.startsWith("sig:")) {
    const value = reply.slice(4);
    const bytes = Buffer.from(value, "base64");
    if (bytes.length && bytes.toString("base64") === value) return bytes;
  }
  switch (reply) {
    case "failed:support":
      throw new Error("Pigeon couldn't check Windows Hello availability. Try again.");
    case "failed:open":
      throw new Error("Windows Hello couldn't open the key for Pigeon. Try again.");
    case "failed:create":
      throw new Error("Windows Hello couldn't create a key for Pigeon. Try again.");
    case "failed:sign":
      throw new Error("Windows Hello couldn't complete verification for Pigeon. Try again.");
    case "failed:encode":
      throw new Error("Pigeon couldn't process the Windows Hello response. Try again.");
    default:
      throw new Error("Pigeon couldn't run the Windows Hello helper. Try again.");
  }
}
function helloSign(challenge, reason) {
  const fake = process.env.CONVERSATIONS_TEST_HELLO;
  if (fake === "refused" || fake === "unavailable") return Promise.resolve(fake);
  if (fake === "verified") return Promise.resolve(createHash7("sha256").update("test-hello").update(challenge).digest());
  if (process.platform !== "win32") return Promise.resolve("unavailable");
  const encoded = Buffer.from(SCRIPT, "utf16le").toString("base64");
  const env = { ...process.env, CV_HELLO_KEY: KEY_NAME, CV_HELLO_CHALLENGE: challenge.toString("base64"), CV_HELLO_REASON: reason.slice(0, 200) };
  return new Promise((resolve, reject) => {
    execFile7("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], { windowsHide: true, timeout: 12e4, env }, (err, stdout) => {
      if (err?.killed) return resolve("refused");
      try {
        resolve(parseHelloReply(err ? "" : stdout.trim()));
      } catch (e) {
        reject(e);
      }
    });
  });
}

// src/main/browser/vault-sync.ts
import fs47 from "node:fs";
import path50 from "node:path";
import { randomUUID as randomUUID12 } from "node:crypto";
import { EventEmitter as EventEmitter13 } from "node:events";
var EVERY_MS2 = 5 * 6e4;
var PasswordSync = class extends EventEmitter13 {
  constructor(vault, preferHello, pcName, dataDir) {
    super();
    this.vault = vault;
    this.preferHello = preferHello;
    this.pcName = pcName;
    this.dataDir = dataDir;
  }
  vault;
  preferHello;
  pcName;
  dataDir;
  last = { joined: true, othersHave: false, pcs: [], requests: [], recovery: null, waiting: 0, offline: false, at: null };
  running = null;
  timer = null;
  soon = null;
  /** Requests already told about (so each is announced once while it stands). */
  announced = /* @__PURE__ */ new Set();
  /**
   * Taking this workspace's passwords failed (Windows Hello cancelled, or they wouldn't open): not
   * tried again by itself (each try asks Windows Hello), only when you act in Settings.
   */
  joinHeld = null;
  /** A recovery phrase shown but not yet confirmed as written down: uploaded only then. */
  pendingRecovery = null;
  start() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.sync(), EVERY_MS2);
    this.timer.unref?.();
    setTimeout(() => void this.sync(), 2e4).unref?.();
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
  /** A sync in a few seconds (after a save or a removal; several close together make one). */
  schedule() {
    if (this.soon) clearTimeout(this.soon);
    this.soon = setTimeout(() => void this.sync(), 3e3);
  }
  status() {
    return this.last;
  }
  async read() {
    const r = await runEngineSerial(["browser-read", "--json"], { timeoutMs: 2 * 6e4 });
    if (!r.json?.ok || !r.json.files) return { ok: false, files: {}, offline: true, err: r.json?.err ?? r.stderr.slice(0, 200) };
    return { ok: true, files: r.json.files, offline: !!r.json.offline };
  }
  async readOrThrow() {
    const r = await this.read();
    if (!r.ok) throw new Error("Can't reach this workspace's repository right now.");
    return r.files;
  }
  async write(changes, message) {
    if (!changes.length) return true;
    const dir = path50.join(this.dataDir(), "tmp");
    fs47.mkdirSync(dir, { recursive: true });
    const file4 = path50.join(dir, `browser-${randomUUID12()}.json`);
    fs47.writeFileSync(file4, JSON.stringify(changes), { mode: 384 });
    try {
      const r = await runEngineSerial(["browser-write", "--file", file4, "--message", message, "--json"], { timeoutMs: 2 * 6e4 });
      if (!r.json?.ok) log("browser", `saved passwords didn't sync: ${r.json?.err ?? r.stderr.slice(0, 200)}`);
      return !!r.json?.ok;
    } finally {
      fs47.rmSync(file4, { force: true });
    }
  }
  /** One sync: this PC's request moved on (if it's asking), then saves and removals both ways. One at a time. `byYou`: you acted in Settings. */
  sync(byYou = false) {
    if (byYou && this.running) return this.running.catch(() => void 0).then(() => this.sync(true));
    if (byYou) this.joinHeld = null;
    if (!this.running)
      this.running = this.syncNow().finally(() => {
        this.running = null;
      });
    return this.running;
  }
  async syncNow() {
    const vault = this.vault();
    if (!vault.available) return this.last;
    let r = await this.read();
    if (!r.ok) return this.last = { ...this.last, offline: true, error: r.err };
    try {
      let step = { changes: [], state: vault.joinStatus(), joined: false };
      if (!this.joinHeld) {
        try {
          step = await vault.joinStep(r.files, this.preferHello());
        } catch (e) {
          this.joinHeld = e.message;
          log("browser", `saved passwords: taking them failed (${this.joinHeld}); not tried again until you do in Settings`);
          return this.last = { ...this.last, error: `${this.joinHeld} Ask again in Settings > PCs & security to try once more.` };
        }
      }
      if (step.changes.length) {
        const label = step.joined ? "this PC let in" : step.changes.some((c) => c.path.startsWith("reveals/")) ? "this PC's half of the four words" : "a PC asks for the saved passwords";
        await this.write(step.changes, label);
        r = await this.read();
      }
      const m = vault.merge(r.files, this.pcName());
      const ok = await this.write(m.changes, "saved passwords");
      const standing = new Set(m.status.requests.map((q) => q.pcId));
      for (const id of this.announced) if (!standing.has(id)) this.announced.delete(id);
      for (const q of m.status.requests) {
        if (this.announced.has(q.pcId)) continue;
        this.announced.add(q.pcId);
        this.emit("request", q);
      }
      if (m.status.tampered) log("browser", "saved passwords: the keys in the repository aren't this PC's; nothing synced");
      return this.last = { ...m.status, join: step.state, recoveryOk: vault.recoveryOk(r.files), offline: r.offline || !ok, at: (/* @__PURE__ */ new Date()).toISOString() };
    } catch (e) {
      log("browser", `saved passwords sync: ${e.message}`);
      return this.last = { ...this.last, error: e.message };
    }
  }
  /** This PC asks to be let in (B13): its request goes up; the code shows once a PC with the passwords answers. */
  async join() {
    const ask = this.vault().joinRequest(this.pcName());
    if (ask.changes.length && !await this.write(ask.changes, "a PC asks for the saved passwords")) throw new Error("Can't reach this workspace's repository right now.");
    return this.sync(true);
  }
  /** Someone replaced the workspace's keys in the repository: this PC's go back (Settings, on the warning). */
  async republish() {
    const changes = this.vault().republishKeys();
    if (!changes.length) throw new Error("This PC has no keys of its own to put back.");
    if (!await this.write(changes, "this workspace's password keys put back")) throw new Error("Can't reach this workspace's repository right now.");
    return this.sync();
  }
  /** You've checked: the other PC shows the same code. Its grant is taken once it comes. */
  async confirmJoin(code) {
    this.vault().confirmJoin(code);
    return this.sync(true);
  }
  /** This PC answers a PC that asks (on opening its card): both PCs show a code once its number is in. */
  async answer(pcId) {
    const files2 = await this.readOrThrow();
    await this.write(this.vault().answer(pcId, files2, this.pcName()), "answered a PC asking for the saved passwords");
    return this.sync();
  }
  /** Lets a PC in that shows the same code (B14). Windows Hello asks first. */
  async approve(pcId, code) {
    const files2 = await this.readOrThrow();
    if (!await this.write(await this.vault().approve(pcId, code, files2), "another PC let in")) throw new Error("The approval couldn't reach the repository. Try again.");
    return this.sync();
  }
  async decline(pcId) {
    await this.write(this.vault().decline(pcId), "a request declined");
    return this.sync();
  }
  /** A new recovery phrase (B15): shown once; uploaded only once you say you've written it down. */
  async newRecovery() {
    const files2 = await this.readOrThrow();
    const made = await this.vault().newRecovery(files2, this.pcName());
    this.pendingRecovery = { change: made.change, dataDir: this.dataDir() };
    return made.words;
  }
  async confirmRecovery() {
    const pending2 = this.pendingRecovery;
    this.pendingRecovery = null;
    if (!pending2 || pending2.dataDir !== this.dataDir()) throw new Error("There's no new recovery phrase to keep. Make one again.");
    if (!await this.write([pending2.change], "recovery phrase set")) throw new Error("The recovery phrase couldn't be saved to the repository. Try again.");
    return this.sync();
  }
  cancelRecovery() {
    this.pendingRecovery = null;
  }
  /** Lets this PC in with the recovery phrase (B16). */
  async useRecovery(text) {
    const files2 = await this.readOrThrow();
    await this.write(await this.vault().useRecovery(text, files2, this.preferHello()), "this PC let in with the recovery phrase");
    return this.sync();
  }
};

// src/main/browser/import.ts
import fs48 from "node:fs";
import { createHash as createHash8 } from "node:crypto";
var MAX_ROWS = 5e4;
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  const s = text.charCodeAt(0) === 65279 ? text.slice(1) : text;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
      continue;
    }
    if (c === '"' && field === "") quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((v) => v !== "")) rows.push(row);
      row = [];
      if (rows.length > MAX_ROWS + 1) break;
    } else field += c;
  }
  row.push(field);
  if (row.some((v) => v !== "")) rows.push(row);
  return rows;
}
function originOf(url) {
  const u = url.trim();
  if (!u) return null;
  try {
    const parsed = new URL(/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(u) ? u : `https://${u}`);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (!parsed.hostname) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}
function readExport(text) {
  if (text.includes("\uFFFD") || text.includes("\0")) throw new Error("That file isn't saved as UTF-8 text (it may have been re-saved from Excel). Export the passwords from the browser again and choose that file.");
  const rows = parseCsv(text);
  if (rows.length < 1) throw new Error("That file is empty.");
  if (rows.length > MAX_ROWS + 1) throw new Error(`That file has more than ${MAX_ROWS.toLocaleString("en-GB")} rows: too many to import at once.`);
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const col = (...names) => names.map((n) => head.indexOf(n)).find((i) => i >= 0) ?? -1;
  let source2 = "a password file";
  if (head.includes("login_uri")) source2 = "Bitwarden";
  else if (head.includes("httprealm") || head.includes("formactionorigin")) source2 = "Firefox";
  else if (head.includes("otpauth") && head.includes("title")) source2 = "1Password";
  else if (head.includes("grouping") && head.includes("extra")) source2 = "LastPass";
  else if (head.join(",").startsWith("name,url,username,password")) source2 = "Chrome or Edge";
  const url = col("login_uri", "url", "website", "web site", "login url", "uri", "address");
  const user = col("login_username", "username", "user name", "login", "email", "user");
  const pass = col("login_password", "password", "pass");
  const type = source2 === "Bitwarden" ? col("type") : -1;
  if (url < 0 || pass < 0) throw new Error("This doesn't look like an exported password file: it needs a column for the site and one for the password.");
  const logins2 = [];
  const seen = /* @__PURE__ */ new Map();
  let unreadable = 0;
  for (const r of rows.slice(1)) {
    if (type >= 0 && (r[type] ?? "").trim().toLowerCase() !== "login") {
      unreadable++;
      continue;
    }
    const origin = originOf((r[url] ?? "").split(source2 === "Bitwarden" ? /\r?\n|,/ : /\r?\n/)[0] ?? "");
    const password = r[pass] ?? "";
    if (!origin || !password || password.length > 1e4) {
      unreadable++;
      continue;
    }
    const username = (user >= 0 ? r[user] ?? "" : "").trim().slice(0, 500);
    const key = `${origin}\0${username}`;
    const at = seen.get(key);
    if (at !== void 0) {
      logins2[at] = { origin, username, password };
      continue;
    }
    seen.set(key, logins2.length);
    logins2.push({ origin, username, password });
  }
  return { source: source2, logins: logins2, unreadable };
}
var fileStamp = (st) => [st.dev, st.ino, st.size, st.mtimeMs, st.ctimeMs].join(":");
function unchangedExport(file4, stamp) {
  const current = fs48.lstatSync(file4, { throwIfNoEntry: false });
  return !!current?.isFile() && fileStamp(current) === stamp;
}
function readFile(file4, expected) {
  if (!fs48.statSync(file4).isFile()) throw new Error("Choose a regular CSV file.");
  const fd = fs48.openSync(file4, fs48.constants.O_RDONLY | (fs48.constants.O_NONBLOCK ?? 0));
  try {
    const st = fs48.fstatSync(fd);
    if (!st.isFile()) throw new Error("Choose a regular CSV file.");
    if (st.size > 20 * 1024 * 1024) throw new Error("That file is too large to be an exported password file.");
    const buffer = Buffer.alloc(st.size + 1);
    try {
      let used = 0;
      while (used < buffer.length) {
        const n = fs48.readSync(fd, buffer, used, buffer.length - used, null);
        if (!n) break;
        used += n;
      }
      if (used !== st.size) throw new Error("The file changed while it was being read. Choose it again.");
      const bytes = buffer.subarray(0, used);
      const fingerprint = createHash8("sha256").update(bytes).digest("hex");
      if (expected !== void 0 && fingerprint !== expected) throw new Error("The file changed after preview. Cancel and choose it again.");
      const parsed = readExport(bytes.toString("utf8"));
      if (!parsed.logins.length) throw new Error("No sign-ins with a website and a password were found in that file.");
      return { fingerprint, stamp: fileStamp(st), parsed };
    } finally {
      buffer.fill(0);
    }
  } finally {
    fs48.closeSync(fd);
  }
}
function previewExport(file4, vault) {
  const { fingerprint, stamp, parsed } = readFile(file4);
  const counts = vault.importPreview(parsed.logins);
  return { fingerprint, stamp, preview: { source: parsed.source, total: counts.total, already: counts.already, unreadable: parsed.unreadable } };
}
function confirmedLogins(file4, fingerprint) {
  return readFile(file4, fingerprint).parsed.logins;
}

// src/main/browser/google.ts
import { session as electronSession2 } from "electron";
var LIST_URL = "https://accounts.google.com/ListAccounts?json=standard";
var GOOGLE_ADD_URL = "https://accounts.google.com/AddSession?continue=https%3A%2F%2Fmyaccount.google.com%2F";
var EMAIL = /^[^\s@"]{1,200}@[^\s@"]{1,200}\.[^\s@"]{2,40}$/;
var browserSession = (workspaceId) => electronSession2.fromPartition(`persist:browser-${workspaceId}`);
async function signedIn3(ses) {
  const cookies = await ses.cookies.get({ domain: "google.com" });
  return cookies.some((c) => /^(__Secure-[13]PSID|SID|SAPISID)$/.test(c.name));
}
async function googleAccounts(workspaceId) {
  const ses = browserSession(workspaceId);
  if (!await signedIn3(ses)) return [];
  try {
    const res = await ses.fetch(LIST_URL, { method: "POST", credentials: "include", signal: AbortSignal.timeout(1e4) });
    if (!res.ok) return null;
    return parseAccountList(await res.text());
  } catch {
    return null;
  }
}
function parseAccountList(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!Array.isArray(data) || data[0] !== "gaia.l.a.r") return null;
  const out = [];
  const walk = (v, depth) => {
    if (!Array.isArray(v) || depth > 4) return;
    const i = v.findIndex((x) => typeof x === "string" && EMAIL.test(x));
    if (i > 0 && typeof v[i - 1] === "string" && v[0] === "gaia.l.a") {
      if (v[9] !== 0 && v[14] !== 1 && !out.some((a) => a.email === v[i])) out.push({ email: v[i], name: String(v[i - 1]).slice(0, 100) });
      return;
    }
    for (const x of v) walk(x, depth + 1);
  };
  walk(data, 0);
  return out;
}
async function googleSignOut(workspaceId) {
  const ses = browserSession(workspaceId);
  await ses.fetch("https://accounts.google.com/Logout", { credentials: "include", signal: AbortSignal.timeout(1e4) }).then((r) => r.body?.cancel(), () => {
  });
  for (const origin of ["https://accounts.google.com", "https://www.google.com", "https://myaccount.google.com", "https://www.youtube.com"]) await ses.clearStorageData({ origin }).catch(() => {
  });
  const google = /(^|\.)(google\.[a-z]{2,3}(\.[a-z]{2})?|youtube\.com)$/;
  for (const c of await ses.cookies.get({})) {
    const host = (c.domain ?? "").replace(/^\./, "");
    if (!google.test(host)) continue;
    await ses.cookies.remove(`http${c.secure ? "s" : ""}://${host}${c.path ?? "/"}`, c.name).catch(() => {
    });
  }
  await ses.flushStorageData();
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
import fs49 from "node:fs";
import path51 from "node:path";
import { randomUUID as randomUUID13 } from "node:crypto";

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
      const v = JSON.parse(fs49.readFileSync(this.d.file, "utf8"));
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
      fs49.mkdirSync(path51.dirname(this.d.file), { recursive: true });
      const tmp = `${this.d.file}.${process.pid}.tmp`;
      fs49.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
      fs49.renameSync(tmp, this.d.file);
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
    const made = { ...a, id: randomUUID13(), machine: a.machine ?? this.d.machine(), createdAt: this.now().toISOString(), lastAt: null };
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
        this.data.runs.push({ id: randomUUID13(), automationId: a.id, at: due.toISOString(), endedAt: due.toISOString(), conversationId: null, state: "skipped", summary: `Skipped: ${this.d.machine()} was off`, files: null, durationMs: null, switchedTo: null, reviewed: true });
        this.d.log(`${a.name}: the ${due.toISOString()} run was missed (the app was closed)`);
        this.save();
      } else
        void this.run(a, due).then((r) => {
          if ("err" in r) {
            this.data.runs.push({ id: randomUUID13(), automationId: a.id, at: due.toISOString(), endedAt: due.toISOString(), conversationId: null, state: "skipped", summary: "Skipped: the last run was still going", files: null, durationMs: null, switchedTo: null, reviewed: true });
            this.save();
          }
        });
    }
  }
  /** Starts a run now (Run now, Test run, or its time came). */
  async run(a, at = this.now()) {
    if (this.data.runs.some((r2) => r2.automationId === a.id && (r2.state === "running" || r2.state === "waiting"))) return { err: "It is running already." };
    const run3 = { id: randomUUID13(), automationId: a.id, at: at.toISOString(), endedAt: null, conversationId: null, state: "running", summary: null, files: null, durationMs: null, switchedTo: null, reviewed: false };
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
import fs50 from "node:fs";
var TAIL = 256 * 1024;
function lastReplyLine(file4) {
  if (!file4) return null;
  let text;
  try {
    const fd = fs50.openSync(file4, "r");
    try {
      const size = fs50.fstatSync(fd).size;
      const start = Math.max(0, size - TAIL);
      const buf = Buffer.alloc(size - start);
      fs50.readSync(fd, buf, 0, buf.length, start);
      text = buf.toString("utf8");
    } finally {
      fs50.closeSync(fd);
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
import { spawn as spawn13 } from "node:child_process";
var cache4 = /* @__PURE__ */ new Map();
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
function authStatus(w, claudePath, fresh2 = false, timeoutMs = 5e3) {
  const hit = cache4.get(w.id);
  if (!fresh2 && hit && Date.now() - hit.at < (hit.state ? TTL : TTL_UNKNOWN)) return Promise.resolve(hit.state);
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
        cache4.set(w.id, { at: Date.now(), state });
        if (inFlight.get(w.id)?.gen === gen) inFlight.delete(w.id);
      }
      resolve(state);
    };
    try {
      const child = spawn13(claudePath, ["auth", "status", "--json"], { env: authEnv(w), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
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
    child = spawn13(claudePath, argv, { env: authEnv(w), windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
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
var signingIn2 = () => logins.size > 0;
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
      cache4.delete(w.id);
      generation.set(w.id, genOf(w.id) + 1);
      resolve(r);
    };
    try {
      const child = spawn13(claudePath, argv, { env: authEnv(w), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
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
import { spawn as spawn14 } from "node:child_process";
import fs51 from "node:fs";
import os27 from "node:os";
import path52 from "node:path";
var MARK = "__CONVERSATIONS_PATH__";
function usualMacFolders(home = os27.homedir()) {
  return ["/opt/homebrew/bin", "/opt/homebrew/sbin", "/usr/local/bin", path52.posix.join(home, ".local", "bin"), "/usr/bin", "/bin", "/usr/sbin", "/sbin"];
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
function readLoginShellPath(shell3 = process.env.SHELL && fs51.existsSync(process.env.SHELL) ? process.env.SHELL : "/bin/zsh", timeoutMs = 1e4) {
  return new Promise((resolve) => {
    let out = "";
    let done = false;
    let child;
    try {
      child = spawn14(shell3, ["-ilc", `printf '%s%s%s' '${MARK}' "$PATH" '${MARK}'`], {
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
    if (cacheFile) remembered = JSON.parse(fs51.readFileSync(cacheFile, "utf8"))?.path ?? null;
  } catch {
  }
  process.env.PATH = mergePath(remembered, given, usualMacFolders());
  return readLoginShellPath().then((fresh2) => {
    if (!fresh2) return;
    process.env.PATH = mergePath(fresh2, given, usualMacFolders());
    if (!cacheFile) return;
    try {
      fs51.mkdirSync(path52.dirname(cacheFile), { recursive: true });
      fs51.writeFileSync(cacheFile, JSON.stringify({ path: fresh2, at: (/* @__PURE__ */ new Date()).toISOString() }));
    } catch {
    }
  });
}

// src/main/remote/phone-link.ts
import fs52 from "node:fs";
import path53 from "node:path";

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
async function pairingCode2(phonePublicKey, room) {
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
      const cut3 = Date.now() - MAX_SKEW_MS;
      for (const [k, t] of this.seen) if (t < cut3) this.seen.delete(k);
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
  // Images in a chat (only from its own project folders, its copy and Codex's, as on the PC).
  "list:inlineImage",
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
  "agy:usage",
  "agy:account",
  "chat:cancelResume",
  "chat:goal",
  "chat:resumes",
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
var REMOTE_EVENTS = /* @__PURE__ */ new Set(["index-changed", "sync-status", "chat-status", "chat-returned", "chat-pending", "usage", "alert", "settings-changed", "codex-usage", "codex-account", "agy-account", "chat-resume", "model-switched", "copy-changed"]);
var phoneVersion = (channel) => `${channel}#phone`;
var settingsPath = () => path53.join(appDataDir(), "phone-link-settings.json");
function readJson2(p) {
  try {
    return JSON.parse(fs52.readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}
function thisPc() {
  const c = readJson2(path53.join(syncDir(), "config.json")) ?? {};
  return { name: c.machine || (process.env.COMPUTERNAME ?? "This PC"), slug: c.slug ?? null };
}
var devicesDir = () => path53.join(repoDir(), "_devices");
function readRelayConfig() {
  const c = readJson2(path53.join(devicesDir(), "relay.json"));
  return c && typeof c.url === "string" && typeof c.room === "string" ? c : null;
}
function readPhones() {
  const dir = path53.join(devicesDir(), "phones");
  const out = [];
  try {
    for (const f of fs52.readdirSync(dir)) {
      const r = f.endsWith(".json") ? readJson2(path53.join(dir, f)) : null;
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
var trustPath = () => path53.join(appDataDir(), "phone-link-trust.json");
function loadTrust() {
  const t = readJson2(trustPath());
  return { trusted: Array.isArray(t?.trusted) ? t.trusted : [], removed: Array.isArray(t?.removed) ? t.removed : [] };
}
function saveTrust(t) {
  fs52.writeFileSync(trustPath(), JSON.stringify(t, null, 2));
}
function cleanName(name) {
  const s = String(name ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40);
  return s || "Phone";
}
async function identity() {
  const p = path53.join(appDataDir(), "phone-link-key.json");
  let s = readJson2(p);
  if (!s || s.v !== 1) {
    s = await newIdentity();
    fs52.writeFileSync(p, JSON.stringify(s), { mode: 384 });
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
    if (Date.now() - this.lastRequestFetch < 15e3) req = readJson2(path53.join(devicesDir(), "requests", `${id}.json`));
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
    fs52.writeFileSync(settingsPath(), JSON.stringify(this.settings, null, 2));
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
        const mine = readJson2(path53.join(devicesDir(), "keys", `${pc.slug}.json`));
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
      const refused2 = remoteRefusal(m.ch, args);
      if (refused2) return void reply({ ok: false, err: refused2 });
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
          const code = await pairingCode2(key, cfg.room);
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
void useLoginShellPath(path54.join(appDataDir(), "login-path.json"));
process.on("uncaughtException", (e) => log("app", `uncaught exception: ${e?.stack || e}`));
process.on("unhandledRejection", (e) => log("app", `unhandled rejection: ${e?.stack || e}`));
var HERE = path54.dirname(fileURLToPath(import.meta.url));
var DIST = path54.resolve(HERE, "..");
var files = {
  preload: path54.join(DIST, "preload", "preload.cjs"),
  page: process.env.CONVERSATIONS_DEV_URL || path54.join(DIST, "renderer", "index.html")
};
var RESOURCES = app5.isPackaged ? process.resourcesPath : path54.resolve(DIST, "..", "resources");
var iconFile = (name) => {
  const own = path54.join(DIST, "icons", name);
  return !DIST.includes("app.asar") && fs53.existsSync(own) ? own : path54.join(RESOURCES, name);
};
files.icon = iconFile("icon.ico");
var APP_VERSION = (() => {
  try {
    return JSON.parse(fs53.readFileSync(path54.join(DIST, "app.json"), "utf8")).version || app5.getVersion();
  } catch {
    return app5.getVersion();
  }
})();
if (process.env.CONVERSATIONS_DATA_DIR || isMac || isStore()) app5.setPath("userData", path54.join(appDataDir(), "electron"));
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
      fs53.mkdirSync(home, { recursive: true });
    } catch {
    }
  }
  codexHub.env = { ...process.env, ...home ? { CODEX_HOME: home } : {} };
  const fake = app5.isPackaged ? void 0 : process.env.CONVERSATIONS_TEST_CODEX?.split("|");
  if (fake?.length === 2) codexHub.command = { exe: fake[0], args: [fake[1]] };
}
setInterval(() => markingOpen && markOpen(currentWorkspace().id), MARK_EVERY_MS).unref();
function closeMark() {
  markingOpen = false;
  unmarkOpen(currentWorkspace().id);
}
var APP_ID = app5.isPackaged ? "com.samcan.conversations" : "com.samcan.conversations.dev";
if (process.platform === "win32" && !isStore()) app5.setAppUserModelId(APP_ID);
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
  if (p && fs53.existsSync(p)) return p;
  const c = copyFor(id);
  const moved = c ? path54.join(projectsDir(), encodeCwd(c.repo), `${id}.jsonl`) : null;
  return moved && fs53.existsSync(moved) ? moved : p;
}
function recordedCwdOnThisPc(id) {
  if (!index.ready) return null;
  const cwd = index.db.prepare("SELECT cwd FROM conversations WHERE id = ?").get(id)?.cwd ?? null;
  try {
    return cwd && fs53.statSync(cwd).isDirectory() ? cwd : null;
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
  writeHandoff: (a) => writeHandoff(a),
  modelLabel: (m) => modelName(m),
  claudePath: () => claudeInstall().path,
  machine: () => thisMachine(),
  localTranscript,
  syncBeforeResume: prepareResume,
  terminalHas: (id) => isOpenInTerminal(id)
});
var ownedFile = () => path54.join(appDataDir(), "app-owned.json");
var ownedMarked = null;
var ownedMarking = /* @__PURE__ */ new Set();
async function markAppOwned(id) {
  if (!ownedMarked) {
    try {
      const v = JSON.parse(fs53.readFileSync(ownedFile(), "utf8"));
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
      fs53.writeFileSync(tmp, JSON.stringify([...ownedMarked]));
      fs53.renameSync(tmp, ownedFile());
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
        if (fs53.statSync(r.cwd).isDirectory()) map[r.p] = r.cwd;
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
function nearestReset(u) {
  const meters = (u?.meters ?? []).filter((m) => m.resetsAt && Number.isFinite(Date.parse(m.resetsAt)));
  if (!meters.length) return null;
  const full = meters.filter((m) => m.percent >= 95);
  const pick = full.length ? full : [meters.reduce((a, b) => b.percent > a.percent ? b : a)];
  return Math.max(...pick.map((m) => Date.parse(m.resetsAt)));
}
var limits = new LimitSwitcher({
  // An automation's run follows its own switch; every other chat, Settings.
  enabled: (id) => automations.forChat(id)?.switchOnLimit ?? settings.get().switchOnLimit,
  // And when every plan is at its limit, carrying on by itself at the first reset (not for automations' runs).
  resumeEnabled: (id) => !automations.forChat(id) && settings.get().carryOnAtReset,
  models: () => chat.models(),
  signedIn: async (company) => company === "OpenAI" ? (await codexAccount()).signedIn : company === "Google" ? (await agyAccount()).signedIn : true,
  resetAt: async (company) => nearestReset(company === "OpenAI" ? await codexUsage(true) : company === "Google" ? await agyUsage(true) : lastUsage2()),
  waiting: (id, wait) => broadcast("chat-resume", { conversationId: id, at: wait ? new Date(wait.at).toISOString() : null, label: wait?.label ?? null }),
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
  parts.splice(1, 1, `Own copy of ${path54.basename(c.repo)}`, `branch ${c.branch}`);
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
  const from = path54.join(projectsDir(), encodeCwd(c.path));
  const to = path54.join(projectsDir(), encodeCwd(c.repo));
  try {
    fs53.mkdirSync(to, { recursive: true });
    for (const name of [`${id}.jsonl`, id]) {
      const src = path54.join(from, name);
      if (!fs53.existsSync(src) || fs53.existsSync(path54.join(to, name))) continue;
      fs53.renameSync(src, path54.join(to, name));
    }
    if (fs53.existsSync(from) && !fs53.readdirSync(from).length) fs53.rmdirSync(from);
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
    const base = { state: c.state, branch: c.branch, base: c.base, project: path54.basename(c.repo), endedAt: c.endedAt ?? null, fileCount: c.files ?? null };
    if (c.state !== "open" || !fs53.existsSync(c.path)) return { ...base, files: null, mergesCleanly: null, conflicts: [] };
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
    let cut3 = d.slice(0, 2e5);
    while (Buffer.byteLength(JSON.stringify(cut3)) > 25e4) cut3 = cut3.slice(0, Math.floor(cut3.length * 0.8));
    return `${cut3}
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
    const workspace = currentWorkspace();
    browserPane = new BrowserPane(() => mainWin && !mainWin.isDestroyed() ? mainWin : null, workspace.id, () => readBrowserPreferences(workspace.dataDir), () => vaultFor(workspace.dataDir));
    browserPane.on("state", (s) => {
      if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("event:browser-state", s);
    });
    browserPane.on("shortcut", (k) => {
      if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("event:browser-shortcut", k);
    });
  }
  return browserPane;
}
var ownLock = {
  available: () => safeStorage.isEncryptionAvailable(),
  encrypt: (plain2) => safeStorage.encryptString(plain2),
  decrypt: (sealed) => safeStorage.decryptString(sealed)
};
var protector = sharedProtector(
  sharedDataFile("shared-lock.bin"),
  process.platform === "win32" ? dpapiWrap() : safeStorageWrap(safeStorage),
  ownLock,
  (why) => log("browser", `the lock every workspace shares couldn't be used (${why}); this window's own lock is used for new values`)
);
app5.whenReady().then(() => setTimeout(() => void protector.warm(), 3e3));
var vaultFor = (dataDir) => new Vault(dataDir, protector, helloSign);
var passwordSync = null;
function registerBrowser() {
  setBrowserPreferences(() => readBrowserPreferences(currentWorkspace().dataDir));
  passwordSync = new PasswordSync(() => vaultFor(currentWorkspace().dataDir), () => readBrowserPreferences(currentWorkspace().dataDir).helloFirst, () => thisMachine(), () => currentWorkspace().dataDir);
  passwordSync.on("request", (q) => broadcast("toast", { text: `${q.name} wants this workspace's saved passwords. Compare its four words in Settings > PCs & security.` }));
  passwordSync.start();
  const settingsWorkspace = (event, id) => {
    if (event.sender !== settingsWin?.webContents || event.senderFrame !== settingsWin.webContents.mainFrame)
      throw new Error("Open Settings to change browser preferences.");
    if (!isWorkspaceId(id)) throw new Error("Invalid workspace.");
    const workspace = listWorkspaces().workspaces.find((entry) => entry.id === id && !entry.disconnected);
    if (!workspace) throw new Error("Workspace is unavailable.");
    return workspace;
  };
  ipcMain.handle("browser:preferences", (event, id) => readBrowserPreferences(settingsWorkspace(event, id).dataDir));
  ipcMain.handle("browser:configure", async (event, id, change) => {
    const workspace = settingsWorkspace(event, id);
    const c = change;
    if (c?.setting === "keysToChats") {
      const saved2 = updateBrowserPreferences(workspace.dataDir, change);
      keysChanged(workspace.id);
      return saved2;
    }
    if (c?.setting !== "helloFirst" || typeof c.value !== "boolean") return updateBrowserPreferences(workspace.dataDir, change);
    const saved = updateBrowserPreferences(workspace.dataDir, change);
    try {
      await vaultFor(workspace.dataDir).setLock(c.value ? "hello" : "os");
    } catch (e) {
      updateBrowserPreferences(workspace.dataDir, { setting: "helloFirst", value: !c.value });
      throw e;
    }
    return saved;
  });
  ipcMain.handle("browser:passwords", (event, id) => {
    const vault = vaultFor(settingsWorkspace(event, id).dataDir);
    if (!vault.available) return { available: false, logins: [] };
    try {
      return { available: true, logins: vault.list().logins, lock: vault.lock() };
    } catch (e) {
      return { available: true, logins: [], error: e.message };
    }
  });
  const pendingImports = /* @__PURE__ */ new Map();
  const dropImports = () => {
    for (const job of pendingImports.values()) clearTimeout(job.timer);
    pendingImports.clear();
  };
  ipcMain.handle("browser:importPick", async (event, id) => {
    const workspace = settingsWorkspace(event, id);
    const vault = vaultFor(workspace.dataDir);
    if (!vault.available) throw new Error("This PC can't keep passwords encrypted right now, so none can be imported.");
    const picked = await dialog3.showOpenDialog(settingsWin, { title: "Choose the exported passwords file", properties: ["openFile"], filters: [{ name: "Exported passwords", extensions: ["csv"] }, { name: "All files", extensions: ["*"] }] });
    const file4 = picked.filePaths[0];
    if (picked.canceled || !file4) return null;
    settingsWorkspace(event, id);
    dropImports();
    const { fingerprint, stamp, preview } = previewExport(file4, vault);
    const token2 = randomUUID14();
    pendingImports.set(token2, { workspaceId: workspace.id, file: file4, fingerprint, stamp, timer: setTimeout(() => pendingImports.delete(token2), 10 * 6e4) });
    if (settingsWin && !settingsWin.listeners("closed").includes(dropImports)) settingsWin.once("closed", dropImports);
    return { token: token2, fileName: path54.basename(file4), folder: path54.basename(path54.dirname(file4)), ...preview };
  });
  ipcMain.handle("browser:importRun", async (event, id, token2, options) => {
    const workspace = settingsWorkspace(event, id);
    if (typeof token2 !== "string") throw new Error("Choose the file again.");
    const job = pendingImports.get(token2);
    if (!job || job.workspaceId !== workspace.id) throw new Error("Choose the file again.");
    if (job.running) throw new Error("Already importing them.");
    const o = options ?? {};
    job.running = true;
    let result;
    try {
      const requireHello = process.platform === "win32" && readBrowserPreferences(workspace.dataDir).helloFirst;
      result = await vaultFor(workspace.dataDir).importMany(() => {
        if (pendingImports.get(token2) !== job || settingsWorkspace(event, id).dataDir !== workspace.dataDir) throw new Error("Choose the file again.");
        return confirmedLogins(job.file, job.fingerprint);
      }, requireHello);
    } finally {
      job.running = false;
    }
    clearTimeout(job.timer);
    pendingImports.delete(token2);
    if (typeof o.signIn === "boolean") updateBrowserPreferences(workspace.dataDir, { setting: "signInForModels", value: o.signIn });
    let deleted = false;
    if (o.deleteFile === true) {
      try {
        if (unchangedExport(job.file, job.stamp)) {
          await shell2.trashItem(job.file);
          deleted = true;
        }
      } catch {
      }
    }
    if (workspace.id === currentWorkspace().id) passwordSync?.schedule();
    return { ...result, deleted };
  });
  ipcMain.handle("browser:importCancel", (event, id) => {
    settingsWorkspace(event, id);
    dropImports();
  });
  ipcMain.handle("browser:exportPasswords", async (event, id) => {
    const workspace = settingsWorkspace(event, id);
    const safeName = workspace.name.replace(/[<>:"/\\|?*\u0000-\u001f]+/g, " ").replace(/^[.\s]+|[.\s]+$/g, "").slice(0, 60) || "Workspace";
    const picked = await dialog3.showSaveDialog(settingsWin, { title: "Export saved passwords", defaultPath: path54.join(app5.getPath("downloads"), `${safeName} passwords.csv`), filters: [{ name: "CSV", extensions: ["csv"] }] });
    if (picked.canceled || !picked.filePath) return null;
    const out = await vaultFor(workspace.dataDir).exportCsv();
    fs53.writeFileSync(picked.filePath, out.csv);
    out.csv = "";
    return { count: out.count, damaged: out.damaged, fileName: path54.basename(picked.filePath) };
  });
  setChatKeys(() => readBrowserPreferences(currentWorkspace().dataDir).keysToChats ? vaultFor(currentWorkspace().dataDir).chatSecrets() : {});
  const keysChanged = (workspaceId) => {
    if (workspaceId !== currentWorkspace().id) return;
    passwordSync?.schedule();
    codexHub.keysChanged();
  };
  ipcMain.handle("keys:list", (event, id) => {
    const vault = vaultFor(settingsWorkspace(event, id).dataDir);
    if (!vault.available) return { available: false, keys: [] };
    try {
      return { available: true, keys: vault.secretList().map((k) => ({ ...k, reserved: !keyNameAllowed(k.name) })) };
    } catch (e) {
      return { available: true, keys: [], error: e.message };
    }
  });
  ipcMain.handle("keys:save", async (event, id, input) => {
    const workspace = settingsWorkspace(event, id);
    const i = input ?? {};
    if (typeof i.name !== "string" || typeof i.value !== "string" || typeof i.chats !== "boolean") throw new Error("A key needs a name and a value.");
    const name = i.name.trim();
    if (i.chats && !keyNameAllowed(name)) throw new Error(`${name} is one the app, Claude Code, Codex or this PC needs or sets as it is, so chats can't get it. Keep it as Only you, or use another name.`);
    const saved = await vaultFor(workspace.dataDir).saveSecret(name, i.value.trim(), i.chats, readBrowserPreferences(workspace.dataDir).helloFirst);
    keysChanged(workspace.id);
    return saved;
  });
  ipcMain.handle("keys:setChats", async (event, id, keyId, chats) => {
    const workspace = settingsWorkspace(event, id);
    if (typeof keyId !== "string" || typeof chats !== "boolean") return;
    const vault = vaultFor(workspace.dataDir);
    const k = vault.secretList().find((x) => x.id === keyId);
    if (chats && k && !keyNameAllowed(k.name)) throw new Error(`${k.name} is one the app, Claude Code, Codex or this PC needs or sets as it is, so chats can't get it.`);
    await vault.setSecretChats(keyId, chats);
    keysChanged(workspace.id);
  });
  ipcMain.handle("keys:remove", (event, id, keyId) => {
    const workspace = settingsWorkspace(event, id);
    const removed = typeof keyId === "string" && vaultFor(workspace.dataDir).removeSecret(keyId);
    if (removed) keysChanged(workspace.id);
    return removed;
  });
  ipcMain.handle("keys:copy", async (event, id, keyId) => {
    const workspace = settingsWorkspace(event, id);
    if (typeof keyId !== "string") throw new Error("That key is gone.");
    const value = await vaultFor(workspace.dataDir).revealSecret(keyId, process.platform === "win32" && readBrowserPreferences(workspace.dataDir).helloToCopyKeys);
    await clipboard.writeText(value);
    setTimeout(() => void clipboard.readText().then((t) => t === value && clipboard.clear(), () => {
    }), 6e4).unref();
    return true;
  });
  ipcMain.handle("keys:importEnv", async (event, id) => {
    const workspace = settingsWorkspace(event, id);
    const picked = await dialog3.showOpenDialog(settingsWin, { title: "Choose a .env file", properties: ["openFile", "showHiddenFiles"], filters: [{ name: "Environment files", extensions: ["env", "txt", "*"] }] });
    const file4 = picked.filePaths[0];
    if (picked.canceled || !file4) return null;
    const st = fs53.statSync(file4);
    if (!st.isFile() || st.size > 1024 * 1024) throw new Error("That file is too large to be a .env file.");
    const pairs = parseEnvFile(fs53.readFileSync(file4, "utf8"));
    const vault = vaultFor(workspace.dataDir);
    const preferHello = readBrowserPreferences(workspace.dataDir).helloFirst;
    const had = new Map(vault.secretList().map((k) => [k.name.toLowerCase(), k.chats]));
    let saved = 0;
    let added = 0;
    for (const [name, value] of pairs) {
      const was = had.get(name.toLowerCase());
      if (was === void 0) added++;
      await vault.saveSecret(name, value, !!was && keyNameAllowed(name), preferHello);
      saved++;
    }
    if (saved) keysChanged(workspace.id);
    return { saved, added, fileName: path54.basename(file4) };
  });
  ipcMain.handle("browser:googleAccounts", async (event, id) => {
    const accounts = await googleAccounts(settingsWorkspace(event, id).id);
    return accounts ? { accounts } : { accounts: [], error: "Google couldn't be reached to list the accounts." };
  });
  ipcMain.handle("browser:googleAdd", (event, id) => {
    const workspace = settingsWorkspace(event, id);
    if (workspace.id !== currentWorkspace().id || !mainWin || mainWin.isDestroyed()) throw new Error("Open this workspace's window to add a Google account to its browser.");
    browser().open(GOOGLE_ADD_URL);
    if (mainWin.isMinimized()) mainWin.restore();
    mainWin.show();
    mainWin.focus();
    return true;
  });
  ipcMain.handle("browser:googleSignOut", async (event, id) => {
    await googleSignOut(settingsWorkspace(event, id).id);
    return true;
  });
  ipcMain.handle("browser:resetPasswords", (event, id) => {
    vaultFor(settingsWorkspace(event, id).dataDir).reset();
    return true;
  });
  ipcMain.handle("browser:forgetPassword", (event, id, loginId) => {
    const removed = typeof loginId === "string" && loginId.length <= 64 && vaultFor(settingsWorkspace(event, id).dataDir).remove(loginId);
    if (removed) passwordSync?.schedule();
    return removed;
  });
  const syncFor = (event, id) => {
    const w = settingsWorkspace(event, id);
    return w.id === currentWorkspace().id ? passwordSync : null;
  };
  const elsewhere = { elsewhere: true, joined: false, othersHave: false, pcs: [], requests: [], recovery: null, waiting: 0, offline: false, at: null, join: null };
  const pcIdOk = (v) => typeof v === "string" && /^[A-Za-z0-9_-]{6,80}$/.test(v);
  ipcMain.handle("browser:passwordSync", async (event, id) => await syncFor(event, id)?.sync() ?? elsewhere);
  ipcMain.handle("browser:passwordJoin", async (event, id) => {
    const s = syncFor(event, id);
    if (!s) throw new Error("Open this workspace's window to bring its passwords here.");
    return s.join();
  });
  const codeOk = (v) => typeof v === "string" && /^[a-z]{3,8}( [a-z]{3,8}){3}$/.test(v);
  ipcMain.handle("browser:passwordJoinConfirm", async (event, id, code) => {
    const s = syncFor(event, id);
    if (typeof code === "string" && /^\d{3} \d{3}$/.test(code)) throw new Error("The other PC shows a code of digits: it has an older version. Update both PCs to the same version, then try again.");
    if (!s || !codeOk(code)) throw new Error("Open this workspace's window to bring its passwords here.");
    return s.confirmJoin(code);
  });
  ipcMain.handle("browser:passwordRepublish", async (event, id) => {
    const s = syncFor(event, id);
    if (!s) throw new Error("Open this workspace's window to put its keys back.");
    return s.republish();
  });
  ipcMain.handle("browser:passwordAnswer", async (event, id, pcId) => {
    const s = syncFor(event, id);
    if (!s || !pcIdOk(pcId)) throw new Error("Open this workspace's window to answer another PC.");
    return s.answer(pcId);
  });
  ipcMain.handle("browser:passwordApprove", async (event, id, pcId, code) => {
    const s = syncFor(event, id);
    if (typeof code === "string" && /^\d{3} \d{3}$/.test(code)) throw new Error("That PC shows a code of digits: it has an older version. Update both PCs to the same version, then try again.");
    if (!s || !pcIdOk(pcId) || !codeOk(code)) throw new Error("Open this workspace's window to approve another PC.");
    return s.approve(pcId, code);
  });
  ipcMain.handle("browser:passwordDecline", async (event, id, pcId) => {
    const s = syncFor(event, id);
    if (!s || !pcIdOk(pcId)) throw new Error("Open this workspace's window to answer another PC.");
    return s.decline(pcId);
  });
  ipcMain.handle("browser:passwordRecoveryNew", async (event, id) => {
    const s = syncFor(event, id);
    if (!s) throw new Error("Open this workspace's window to make its recovery phrase.");
    return s.newRecovery();
  });
  ipcMain.handle("browser:passwordRecoveryConfirm", async (event, id) => {
    const s = syncFor(event, id);
    if (!s) throw new Error("Open this workspace's window to keep its recovery phrase.");
    return s.confirmRecovery();
  });
  ipcMain.handle("browser:passwordRecoveryCancel", (event, id) => syncFor(event, id)?.cancelRecovery());
  ipcMain.handle("browser:passwordRecoveryUse", async (event, id, words) => {
    const s = syncFor(event, id);
    if (!s || typeof words !== "string" || words.length > 1e3) throw new Error("Open this workspace's window to use its recovery phrase.");
    return s.useRecovery(words);
  });
  const browserHandle = (channel, fn) => {
    ipcMain.handle(channel, (event, ...args) => {
      if (event.sender !== mainWin?.webContents || event.senderFrame !== mainWin.webContents.mainFrame)
        throw new Error("Only the main Pigeon window can control the browser.");
      return fn(...args);
    });
  };
  browserHandle("browser:state", () => browser().state());
  browserHandle("browser:open", (url) => typeof url === "string" && url.length <= 8e3 && isWebUrl(url) && browser().open(url) != null);
  browserHandle("browser:navigate", (typed) => typeof typed === "string" && typed.length <= 8e3 && browser().navigate(typed));
  browserHandle("browser:back", () => browser().back());
  browserHandle("browser:forward", () => browser().forward());
  browserHandle("browser:reload", () => browser().reload());
  browserHandle("browser:select", (id) => typeof id === "number" ? browser().select(id) : void 0);
  browserHandle("browser:close", (id) => typeof id === "number" ? browser().close(id) : void 0);
  browserHandle("browser:answerSave", async (id, answer) => {
    if (typeof id !== "number" || answer !== "save" && answer !== "never" && answer !== "dismiss") return { ok: false, err: "Invalid answer." };
    const r = await browser().answerSave(id, answer);
    if (r.ok && answer !== "dismiss") passwordSync?.schedule();
    return r;
  });
  browserHandle("browser:setShown", (shown2) => browser().setShown(shown2 === true));
  browserHandle("browser:stopAgent", async (id) => {
    const tab = typeof id === "number" ? browser().state().tabs.find((t) => t.id === id) : void 0;
    const chatId = tab?.agent?.conversationId;
    if (chatId) await chat.stop(chatId);
  });
  browserHooks.released = (key) => browserPane?.releaseKey(key);
  configureAgents({
    models: () => chat.models(),
    settings: () => {
      const s = settings.get();
      return { enabled: s.agentsStartModels, claude: s.agentsStartClaude, openai: s.agentsStartOpenAI, google: s.agentsStartGoogle };
    },
    engines: { Anthropic: claudeEngine({ claudePath: () => claudeInstall().path }), OpenAI: codexEngine(), Google: agyEngine() },
    ready: async (company) => {
      if (company === "Anthropic") return claudeInstall().path ? null : `Claude Code isn't installed on this ${PC}`;
      if (company === "Google") return agyInstall().path ? null : `Antigravity isn't installed on this ${PC}`;
      return codexHub.command || codexInstall().path ? null : `Codex isn't installed on this ${PC}`;
    }
  });
  void startAgentServer(APP_VERSION).then(
    (server) => configureAgents({ urlFor: (key) => server.urlFor(key) }),
    (e) => log("agents", `the start_agent tool couldn't start: ${e.message}`)
  );
  void startToolServer(() => browser(), ownerOf, APP_VERSION).then(
    (server) => {
      setToolServer((key) => server.urlFor(key));
      if (!app5.isPackaged && process.env.CONVERSATIONS_TEST_BROWSER_TOOLS === "1") {
        const links2 = /* @__PURE__ */ new Map();
        const holdNext = /* @__PURE__ */ new Set();
        const modes = /* @__PURE__ */ new Map();
        const pending2 = /* @__PURE__ */ new Map();
        const asked = /* @__PURE__ */ new Map();
        Object.assign(globalThis, {
          // The third argument: true (Auto, as before), false (Ask first), or a mode ("default", "acceptEdits", "auto", "plan").
          testBrowserChat: (model, conversationId, auto = false) => {
            links2.get(conversationId)?.release();
            modes.set(conversationId, auto === true ? "auto" : auto === false ? "default" : auto);
            const link = registerChat(() => ({
              model,
              conversationId,
              auto: modes.get(conversationId) === "auto",
              mode: modes.get(conversationId),
              confirm: async ({ title, body, why }, signal) => {
                asked.set(conversationId, [...asked.get(conversationId) ?? [], { title, why }]);
                if (!holdNext.delete(conversationId)) return !signal.aborted;
                return new Promise((resolve) => {
                  const cancel = () => answer(false);
                  const answer = (allow) => {
                    signal.removeEventListener("abort", cancel);
                    pending2.delete(conversationId);
                    resolve(allow && !signal.aborted);
                  };
                  pending2.set(conversationId, { title, body, answer });
                  signal.addEventListener("abort", cancel, { once: true });
                  if (signal.aborted) cancel();
                });
              }
            }));
            links2.set(conversationId, link);
            return link.url;
          },
          testBrowserRelease: (conversationId) => links2.get(conversationId)?.release(),
          // A pretend chat's mode changed mid-chat (as switching it in the composer does).
          testBrowserMode: (conversationId, mode) => {
            modes.set(conversationId, mode);
          },
          testBrowserResetPasswords: () => vaultFor(currentWorkspace().dataDir).reset(),
          testBrowserHoldNext: (id) => {
            holdNext.add(id);
          },
          testBrowserPending: (id) => {
            const card = pending2.get(id);
            return card && { title: card.title, body: card.body };
          },
          testBrowserAnswer: (id, allow) => pending2.get(id)?.answer(allow),
          testBrowserAsked: (id) => asked.get(id) ?? [],
          testBrowserPrefs: (change) => updateBrowserPreferences(currentWorkspace().dataDir, change)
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
  if (!cwd || !fs53.existsSync(cwd)) return { ok: false, err: `${a.projectId?.split("/").pop() ?? "Its project"} has no folder on this ${PC}` };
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
    context: `[Pigeon app: this is a scheduled run of the automation "${a.name}". Nobody may be watching, so don't ask questions you could settle yourself; anything that needs permission waits for the user.${copy ? ` You are working in your own copy of the project (branch ${copy.branch}); don't merge it.` : ""}]`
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
    file: path54.join(appDataDir(), "automations.json"),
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
  const before = lastUsage2();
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
  return w ? `${w} \xB7 Pigeon` : "Pigeon";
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
      if (isMac && w.isFullScreen()) {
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
  return fs53.existsSync(p) ? nativeImage.createFromPath(p) : nativeImage.createEmpty();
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
    { label: workspaceLabel() ? `Open ${workspaceLabel()}` : "Open Pigeon", click: showMain },
    { label: "Sync now", click: () => void scheduler.syncNow() },
    { label: "Pause sync", type: "checkbox", checked: paused, click: (item) => scheduler.setPaused(item.checked) },
    { type: "separator" },
    { label: "Settings", click: () => openSettings() },
    { type: "separator" },
    { label: workspaceLabel() ? `Quit ${workspaceLabel()}` : "Quit Pigeon", click: () => userQuit() }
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
  if (!isMac) tray.setContextMenu(trayMenu);
}
var trayMenu = null;
function buildTray() {
  tray = new Tray(appIcon(trayIconFile(false)));
  tray.setToolTip(appLabel());
  tray.on("click", toggleFlyout);
  tray.on("double-click", showMain);
  if (isMac) tray.on("right-click", () => trayMenu && tray?.popUpContextMenu(trayMenu));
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
var manualUpdatesFile = () => path54.join(appRepoDir(), ".git", "conversations-manual-updates");
var autoUpdates = () => !fs53.existsSync(manualUpdatesFile());
var updatesHere = () => !(engineOverridden() && !process.env.CONVERSATIONS_APP_HOME) && fs53.existsSync(path54.join(appRepoDir(), ".git"));
var updatesState = () => ({ on: autoUpdates(), available: updatesHere() });
var checking = null;
function checkNow() {
  if (checking) return checking;
  checking = new Promise((resolve) => {
    if (!updatesHere()) return resolve({ ready: updateReady, current: APP_VERSION, error: "Updates aren't checked from this copy of Pigeon." });
    let out = "";
    let settled = false;
    const child = spawn15(process.execPath, [engineScriptPath(), "app", "--json", "--now"], { env: { ...baseEnv(), ELECTRON_RUN_AS_NODE: "1" }, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    const finish2 = async (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      await checkForUpdate();
      resolve({ ready: updateReady, current: APP_VERSION, ...error && !updateReady ? { error } : {} });
    };
    const timer = setTimeout(() => {
      child.kill();
      void finish2("The check took too long. Try again in a moment.");
    }, 12e4);
    child.stdout?.on("data", (d) => out += d);
    child.on("error", () => void finish2("Couldn't check for updates."));
    child.on("exit", () => {
      let r = null;
      try {
        r = JSON.parse(out.trim().split("\n").pop() || "null");
      } catch {
      }
      const f = r?.refresh;
      if (!f) return void finish2("Couldn't check for updates.");
      if (f.offline) return void finish2("Couldn't reach GitHub. Try again when you're online.");
      if (f.skipped === "changed" || f.skipped === "not-main") return void finish2(`This ${PC}'s copy of Pigeon has changes of its own, so it isn't updated.`);
      if (f.ok === false) return void finish2("Couldn't check for updates.");
      void finish2();
    });
  }).finally(() => {
    checking = null;
  });
  return checking;
}
function refreshAppRepo() {
  if (!autoUpdates()) return;
  if (engineOverridden() && !process.env.CONVERSATIONS_APP_HOME) return;
  if (Date.now() - appRefreshAt < 10 * 6e4) return;
  appRefreshAt = Date.now();
  const child = spawn15(process.execPath, [engineScriptPath(), "app", "--json"], { env: { ...baseEnv(), ELECTRON_RUN_AS_NODE: "1" }, windowsHide: true, stdio: "ignore" });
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
  const source2 = fs53.existsSync(path54.join(appRepoDir(), ".git")) ? appRepoDir() : baseRepoDir();
  return new Promise(
    (done) => execFile8("git", ["-C", source2, "show", "HEAD:_app/dist/app.json"], { windowsHide: true, timeout: 2e4 }, (err, stdout) => {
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
    const child = spawn15(process.execPath, startArgs(process.argv, id, extra), { env, detached: true, stdio: "ignore" });
    child.on("error", (e) => log("app", `could not open workspace ${id} in its own window: ${e.message}`));
    child.unref();
    return true;
  } catch (e) {
    log("app", `could not open workspace ${id} in its own window: ${e.message}`);
    return false;
  }
}
function restart({ into, others: others2 }) {
  const self = currentWorkspace().id;
  markRelaunch();
  const inSight = mainWin && !mainWin.isDestroyed() && mainWin.isVisible() || needsWelcome();
  const extra = [...inSight ? [] : ["--hidden"], ...others2 ? ["--restart-others"] : []];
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
    const v = JSON.parse(fs53.readFileSync(loginChoiceFile(), "utf8"))?.on;
    return typeof v === "boolean" ? v : null;
  } catch {
    return null;
  }
}
function saveStartAtLogin(on) {
  try {
    const f = loginChoiceFile();
    const tmp = `${f}.${process.pid}.tmp`;
    fs53.writeFileSync(tmp, JSON.stringify({ on }));
    fs53.renameSync(tmp, f);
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
    execFile8(cmd, args, { windowsHide: true }, (e) => resolve(e ? { ok: false, err: e.message } : { ok: true }));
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
    return path54.isAbsolute(p) && fs53.statSync(p).isDirectory();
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
var THUMB_WIDTH = 960;
function smaller(img, width, maxBytes, png) {
  if (img.isEmpty()) return null;
  const sized = img.getSize().width > width ? img.resize({ width, quality: "good" }) : img;
  if (png) {
    const out = sized.toPNG();
    if (out.length <= maxBytes) return { buf: out, mediaType: "image/png" };
  }
  for (const [w, q] of [[width, 85], [width, 72], [Math.round(width * 0.66), 70], [Math.round(width * 0.5), 65]]) {
    const out = (sized.getSize().width > w ? sized.resize({ width: w, quality: "good" }) : sized).toJPEG(q);
    if (out.length <= maxBytes) return { buf: out, mediaType: "image/jpeg" };
  }
  return null;
}
var thumbnail = async (buf, type) => {
  if (!decodable(buf)) return null;
  if (type === "image/png" || type === "image/jpeg") {
    const img = nativeImage.createFromBuffer(buf);
    if (!img.isEmpty() && img.getSize().width <= THUMB_WIDTH && buf.length <= MAX_THUMB_BYTES) return { buf, mediaType: type };
    return smaller(img, THUMB_WIDTH, MAX_THUMB_BYTES, type === "image/png");
  }
  return buf.length <= MAX_THUMB_BYTES ? { buf, mediaType: type } : null;
};
imageShrink.fn = (data) => decodable(data) ? smaller(nativeImage.createFromBuffer(data), 1024, Math.floor(MAX_KEPT_IMAGE * 3 / 4), false) : null;
function registerIpc() {
  handle("app:info", appInfo);
  handle("app:openExternal", (url) => typeof url === "string" && /^https?:\/\//.test(url) ? shell2.openExternal(url) : void 0);
  handle("app:openPath", (p) => {
    try {
      if (typeof p === "string" && path54.isAbsolute(p) && fs53.statSync(p).isDirectory()) return shell2.openPath(p);
    } catch {
    }
    return "Only folders can be opened";
  });
  handle("app:updateReady", () => updateReady);
  handle("app:autoUpdates", () => updatesState());
  handle("app:setAutoUpdates", (on) => {
    if (typeof on !== "boolean" || !updatesHere()) return updatesState();
    try {
      if (on) fs53.rmSync(manualUpdatesFile(), { force: true });
      else fs53.writeFileSync(manualUpdatesFile(), (/* @__PURE__ */ new Date()).toISOString());
    } catch (e) {
      log("app", `could not change automatic updates: ${e.message}`);
    }
    if (on) {
      appRefreshAt = 0;
      void checkForUpdate();
    }
    return updatesState();
  });
  handle("app:checkForUpdates", () => checkNow());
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
  const codexWorkspace = (id) => isWorkspaceId(id) ? listWorkspaces().workspaces.find((x) => x.id === id) : void 0;
  handle("workspace:codexStatus", async (id) => {
    const w = codexWorkspace(id);
    if (!w) return { installed: false, signedIn: false, email: null };
    if (w.id === currentWorkspace().id) {
      const a = await codexAccount();
      return { installed: a.installed, signedIn: a.signedIn, email: a.email };
    }
    return workspaceCodexAccount(w.id, codexHomeFor(w));
  });
  handle("workspace:codexSignIn", async (id) => {
    const w = codexWorkspace(id);
    if (!w) return { ok: false, err: "There's no such workspace" };
    const tell = (ok) => broadcast("workspace-codex", { id: w.id, ok });
    const r = w.id === currentWorkspace().id ? await startChatGptSignIn(() => tell(false)) : await startWorkspaceChatGptSignIn(w.id, codexHomeFor(w), tell);
    if (!r.ok || !r.url) return { ok: false, err: r.err ?? "Couldn't start the ChatGPT sign-in" };
    if (w.id !== currentWorkspace().id && !workspaceSignInWaiting(w.id)) return { ok: false, err: "The ChatGPT sign-in was called off." };
    await shell2.openExternal(r.url);
    return { ok: true };
  });
  const importSources = () => ({ claudeProjects: claudeProjects(folders("main").claudeDir), codexSessions: codexSessions(baseEnv().CODEX_HOME || void 0) });
  handle("workspace:importPlan", async (id) => {
    const w = codexWorkspace(id);
    if (!w) return { claude: null, codex: null };
    const plan2 = await importPlan(importSources());
    return w.id === "main" ? { ...plan2, claude: null } : plan2;
  });
  const importing = /* @__PURE__ */ new Set();
  handle("workspace:importChats", async (id, opts) => {
    const w = codexWorkspace(id);
    const o = opts ?? {};
    if (!w) return { ok: false, err: "There's no such workspace" };
    if (importing.has(w.id)) return { ok: false, err: "Already bringing them over." };
    const chosen = Array.isArray(o.folders) && o.folders.every((f) => typeof f === "string" && f.length < 1e3) ? o.folders : null;
    importing.add(w.id);
    try {
      const done = await importChats({ toClaudeDir: folders(w.id).claudeDir, claude: o.claude === true && w.id !== "main", codex: o.codex === true, folders: chosen, version: `conversations ${APP_VERSION}`, from: importSources() });
      log("app", `imported ${done.claude} Claude Code and ${done.codex} Codex chats into workspace ${w.id}`);
      if (done.claude + done.codex)
        void runEngine(["upload-existing", "--json"], { env: workspaceEnv(w), timeoutMs: 30 * 6e4 }).then(
          (up) => !up.json?.ok && log("app", `upload of imported chats in ${w.id}: ${up.json?.err ?? up.stderr.slice(0, 200)}`),
          (e) => log("app", `upload of imported chats in ${w.id}: ${e.message}`)
        );
      if (w.id === currentWorkspace().id) broadcast("index-changed", null);
      return { ok: true, ...done };
    } catch (e) {
      return { ok: false, err: e.message.slice(0, 300) };
    } finally {
      importing.delete(w.id);
    }
  });
  handle("workspace:codexSignInCancel", (id) => {
    const w = codexWorkspace(id);
    if (!w) return;
    if (w.id === currentWorkspace().id) void cancelChatGptSignIn();
    else cancelWorkspaceChatGptSignIn(w.id);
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
  handle("agy:account", () => agyAccount());
  handle("agy:signIn", () => startAgySignIn((signedIn4) => broadcast("agy-account", { ok: signedIn4 })));
  handle("agy:signInCancel", () => cancelAgySignIn());
  handle("agy:signOut", async () => {
    const r = await agySignOut();
    broadcast("agy-account", { ok: r.ok });
    return r;
  });
  handle("agy:install", async () => {
    const r = await installAgy();
    log("app", r.ok ? "Antigravity installed" : `Antigravity install failed: ${r.err}`);
    broadcast("agy-account", { ok: r.ok, err: r.err ?? null });
    return r;
  });
  handle("agy:usage", () => agyUsage());
  handle("codex:claudeOnly", () => sharedServers(os28.homedir()).claudeOnly);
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
    if (!next) return { ok: false, err: "Add another workspace first: Pigeon needs one to show" };
    if (id === "main" && !fs53.existsSync(path54.join(appRepoDir(), ".git"))) return { ok: false, err: `This ${PC} still gets the app's updates through this workspace: it can be disconnected after its next update` };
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
    return { ok: true, synced: !!w && fs53.existsSync(path54.join(w.syncHome, "config.json")) };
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
      const type = IMAGE_TYPES[path54.extname(p).toLowerCase()];
      let size = 0;
      try {
        size = fs53.statSync(p).size;
      } catch {
        continue;
      }
      if (type && size <= MAX_PICKED_IMAGE_BYTES) images.push({ name: path54.basename(p), mediaType: type, data: fs53.readFileSync(p).toString("base64") });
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
  handle("list:inlineImage", async (id, ref, full) => {
    if (!index.ready || !isUuid(id) || !ref || typeof ref !== "object") return null;
    const { key, path: file4 } = ref;
    const thumb = full === true ? null : thumbnail;
    if (typeof key === "string") return key.length <= 4e3 ? keptImage2(await index.image(key), thumb) : null;
    if (typeof file4 !== "string") return null;
    const row = index.db.prepare("SELECT project_id AS projectId, cwd FROM conversations WHERE id = ?").get(id);
    if (!row) return null;
    const known = folders2();
    const copy = readCopies()[id];
    const roots = chatImageRoots({
      projectFolder: row.projectId ? known[row.projectId] : null,
      ownCopy: copy?.state === "open" ? copy.path : null,
      cwd: row.cwd,
      knownFolders: Object.values(known),
      codexHome: codexHub.env.CODEX_HOME ?? path54.join(os28.homedir(), ".codex")
    });
    return readFileImage(file4, roots, thumb);
  });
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
  handle("sync:signIn", () => isMac ? macGitHubSignIn() : scheduler.signIn());
  handle("sync:setPaused", (paused) => scheduler.setPaused(paused === true));
  handle("sync:openLog", () => shell2.openPath(path54.join(syncDir(), "sync.log")));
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
      cwd = openCopy(id)?.path ?? (own && fs53.existsSync(own.repo) ? own.repo : d.folder);
      if (!cwd || !fs53.existsSync(cwd)) {
        const local2 = localTranscript(id);
        cwd = local2 ? folderForTranscript(local2, []) : null;
      }
      if (!cwd || !fs53.existsSync(cwd)) {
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
      const how = settings.get().switchHandover;
      const handoff = how === "handoff" || how === "ask" && opts?.handoff === true;
      const persistent = opts?.persistent === true && chat.isCodex(id, model) ? { budget: settings.get().goalTokenBudget } : null;
      sent = await chat.send({ id, text: value || "(image)", cwd, model, permissionMode: mode, effort, attachments, context, handoff, persistent });
      if (sent.ok && persistent && !attachments.length) sent = { ...sent, goal: true };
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
  handle("chat:cancelResume", (id) => isUuid(id) ? limits.cancelResume(id) : void 0);
  handle("chat:goal", (id, action) => isUuid(id) && (action === "pause" || action === "resume" || action === "clear") ? chat.goalAction(id, action) : void 0);
  handle("chat:resumes", () => limits.waits());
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
    if (!cwd || !fs53.existsSync(cwd)) cwd = app5.getPath("home");
    return { id, cwd };
  };
  handle("chat:commands", (rawId, projectId, folder) => {
    const { id, cwd } = chatFolder(rawId, projectId, folder);
    return chat.commands(id, cwd);
  });
  {
    const hub2 = new McpHub(() => currentWorkspace().dataDir, protector);
    hub2.on("changed", (name) => void chat.reconnectEverywhere(name));
    void hub2.start().then(() => setHub(hub2), (e) => log("mcp", `hub didn't start: ${e.message}`));
  }
  const withHub = (r, cwd, codex) => {
    const hub2 = currentHub();
    if (!hub2 || !r.servers) return r;
    const hubbed = hubbedFor(cwd, codex);
    return {
      ...r,
      servers: r.servers.map((row) => {
        const h = hubbed[row.name];
        if (!h) return row;
        const state = hub2.state(h.id);
        return { ...row, scope: "hub", ...state === "needs-sign-in" ? { status: "needs-auth", error: null } : {} };
      })
    };
  };
  handle("chat:mcp", async (rawId, projectId, folder, opts) => {
    const { id, cwd } = chatFolder(rawId, projectId, folder);
    const model = isModelName(opts?.model) ? opts.model : settings.get().defaultModel;
    const effort = isEffort(opts?.effort) ? opts.effort : null;
    const permissionMode = isPermissionMode(opts?.permissionMode) ? opts.permissionMode : settings.get().defaultPermissionMode;
    try {
      return withHub({ ok: true, ...await chat.mcp(id, cwd, { model, effort, permissionMode }, { noStart: opts?.noStart === true }) }, cwd, chat.isCodex(id, model));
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
      if (page) {
        let shown2 = null;
        try {
          shown2 = browser().open(page, { show: true });
        } catch {
        }
        if (shown2 == null) void shell2.openExternal(page).catch(() => {
        });
      }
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
    const key = `${rawId}:${name}`;
    const hub2 = currentHub();
    const cwd = chatFolder(rawId, null, null).cwd;
    const codex = chat.isCodex(rawId, startWith.model);
    const shared = hub2 ? hubbedFor(cwd, codex)[name] : void 0;
    if (hub2 && shared && (action === "signin" || action === "signout" || action === "callback")) {
      try {
        if (action === "signin") {
          const started = await hub2.signIn(shared.id);
          callbacks.set(key, expectedCallback(started.url));
          return { ok: true, url: started.url, callbackExpected: true };
        }
        if (action === "signout") {
          hub2.signOut(shared.id);
          return withHub({ ok: true, servers: (await chat.mcp(rawId, cwd, startWith, { noStart: true })).servers }, cwd, codex);
        }
        if (!isExpectedCallback(callbacks.get(key), url)) return { ok: false, err: "That isn't the address this sign-in comes back to. Paste the address the browser ended on, or try Sign in again." };
        callbacks.delete(key);
        return openCallback(url);
      } catch (e) {
        return { ok: false, err: e.message.slice(0, 300) };
      }
    }
    const r = withHub(await chat.mcpAction(rawId, name, action, cwd, startWith, url), cwd, codex);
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
    const u = lastUsage2();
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
  ipcMain.on("window:browserCaption", (e, open2) => {
    const w = BrowserWindow3.fromWebContents(e.sender);
    if (w) setBrowserCaption(w, open2 === true);
  });
  ipcMain.on("window:titleBarColors", (e, colors) => {
    const w = BrowserWindow3.fromWebContents(e.sender);
    const hex = (v) => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v.trim());
    const c = colors;
    if (w) setTitleBarColors(w, c && hex(c.background) && hex(c.symbols) ? { background: String(c.background).trim(), symbols: String(c.symbols).trim() } : void 0);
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
      if (isMac) app5.focus({ steal: true });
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
  if (isMac) app5.dock?.setBadge(waiting.length ? String(waiting.length) : "");
  tray.setToolTip(waiting.length ? `${appLabel()} \xB7 ${waiting.every((p) => p.questions) ? "Claude has a question" : "Claude needs your approval"}` : appLabel());
  broadcast("chat-pending", waiting);
}
var secondInstances = new StartupQueue((argv) => handleSecondInstance(argv));
function handleSecondInstance(argv) {
  if (argv.includes("--restart-for-update")) {
    void checkForUpdate().then(() => {
      const inUse = !!mainWin && !mainWin.isDestroyed() && mainWin.isFocused();
      if (updateReady && !chat.workingIds().size && !signingIn2() && !inUse) restart({ others: false });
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
  if (isMac && !quitting) {
    chat.closeAll();
    scheduler?.stop();
    index.stop();
  }
  quitting = true;
  cancelAllLogins();
  void cancelChatGptSignIn();
  closeWorkspaceCodexes();
  codexHub.stop();
  composer.closing = true;
  composer.flush();
});
var forwarderStage = process.env.CONVERSATIONS_FORWARDER_STAGE || null;
delete process.env.CONVERSATIONS_FORWARDER_STAGE;
function tidyShortcuts() {
  try {
    const dir = path54.join(app5.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs");
    const stray = path54.join(dir, "Electron.lnk");
    if (fs53.existsSync(stray) && /[\\/]conversations-app[\\/]_app[\\/]node_modules[\\/]electron[\\/]dist[\\/]electron\.exe$/i.test(shell2.readShortcutLink(stray).target)) {
      fs53.rmSync(stray, { force: true });
      log("app", "removed the Electron shortcut left by a run from the source");
    }
  } catch (e) {
    log("app", `could not check the Electron shortcut: ${e.message}`);
  }
  try {
    const dir = path54.join(app5.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs");
    const kept = keepTaskbarShortcut({
      dir,
      exe: process.execPath,
      appId: APP_ID,
      exists: fs53.existsSync,
      target: (f) => shell2.readShortcutLink(f).target,
      create: (f, link) => {
        const made = shell2.writeShortcutLink(f, "create", link);
        if (!made) log("app", `could not write ${f}`);
        return made;
      },
      // (attrib says what went wrong on its output, and still ends as if all went well.)
      hide: (f) => execFile8(path54.join(process.env.SystemRoot || "C:\\Windows", "System32", "attrib.exe"), ["+h", f], { windowsHide: true }, (e, out) => {
        if (e || out.trim()) log("app", `could not hide ${f}: ${e?.message ?? out.trim()}`);
      })
    });
    if (kept === "added") log("app", "put back the shortcut the taskbar takes the app's icon from");
  } catch (e) {
    log("app", `could not tidy the Start menu shortcuts: ${e.message}`);
  }
}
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
  if (process.platform === "win32" && app5.isPackaged && !isStore()) tidyShortcuts();
  void tidyCopies();
  automations.runner.start();
  settings.on("change", applySettings);
  if (app5.isPackaged && !askedFor(process.argv)) setStartAtLogin(settings.get().startAtLogin && !needsWelcome());
  if (isMac) {
    Menu2.setApplicationMenu(macAppMenu({ settings: () => openSettings(), reportProblem: () => void shell2.openExternal(reportProblemUrl(APP_VERSION, "Mac")), quit: () => userQuit(), quitLabel: workspaceLabel() ? `Quit ${workspaceLabel()}` : `Quit ${app5.name}` }));
    const dockIcon = appIcon("icon-mac.png");
    if (!dockIcon.isEmpty()) {
      try {
        app5.dock?.setIcon(dockIcon);
      } catch (e) {
        log("app", `could not set the Dock icon: ${e.message}`);
      }
    }
  }
  electronSession3.defaultSession.setPermissionRequestHandler((_wc, _permission, done) => done(false));
  electronSession3.defaultSession.setPermissionCheckHandler(() => false);
  void refreshClaude();
  registerIpc();
  log("app", `starting ${APP_VERSION} on ${thisMachine()}; data in ${appDataDir()}`);
  try {
    await index.start(path54.join(HERE, "index-worker.mjs"));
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
  if (currentWorkspace().id !== "main" && !mainHere.disconnected && fs53.existsSync(path54.join(mainHere.syncHome, "config.json"))) {
    const keepMainCurrent = () => {
      const open2 = openNow();
      if (open2.includes("main") || open2.some((id) => id < currentWorkspace().id)) return;
      const child = spawn15(process.execPath, [baseEngine(), "pull-all", "--json"], { env: { ...baseEnv(), ELECTRON_RUN_AS_NODE: "1" }, windowsHide: true, stdio: "ignore" });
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
  chat.on("handoff-failed", (_id, text) => broadcast("toast", { text }));
  chat.on("changed", () => updateTrayBadge());
  chat.on("permission", (p) => {
    updateTrayBadge();
    const watching2 = !!mainWin && mainWin.isVisible() && !mainWin.isMinimized() && mainWin.isFocused();
    const raisedNow = lastRaisedId === p.conversationId && Date.now() - lastRaisedAt < 2e3;
    if (!watching2 && !raisedNow) {
      const title = index.db.prepare("SELECT title FROM conversations WHERE id = ?").get(p.conversationId)?.title ?? "A conversation";
      const deny = () => {
        clearApproval(p.requestId);
        chat.respond(p.requestId, "deny");
        updateTrayBadge();
      };
      notifyApproval(p, title, () => openConversation(p.conversationId), currentWorkspace().id, deny, () => isMac && app5.dock?.bounce("informational"));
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
  fs53.watchFile(registryPath(), { interval: 2e3 }, () => {
    broadcast("workspaces-changed", null);
    refreshLabels();
  });
  if (process.argv.includes("--restart-others")) restartOthers();
});
//# sourceMappingURL=main.mjs.map
