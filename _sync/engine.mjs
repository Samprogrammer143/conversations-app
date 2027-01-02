// Claude conversation sync engine, version 3.
//
// The library behind sync.mjs (Claude Code's hooks and the /push and /pull
// commands) and the Conversations app. There is exactly one sync system: a
// private git repository on GitHub, kept in a working copy on each PC.
//
// Repo layout (version 2, still written; version 3 only adds files):
//   <key>/<session id>/transcript.jsonl   the conversation; above 90 MB, in parts:
//                     /transcript.parts.json  the parts, in order (each well under GitHub's limit)
//                     /transcript.001.jsonl ...  (older engines wrote one transcript.jsonl.gz)
//                     /files/...          subagent transcripts and saved tool outputs
//                     /meta.json          title, PCs, sizes, git remote
//   _devices/<pc>.json                    one file per PC: versions, last push and pull
//   _state/<pc>.jsonl                     one append-only log per PC: pins, renames,
//                                         archive and delete, ordered by a hybrid clock
// <key> is the folder name a conversation was first uploaded from. Version 3
// identifies a project by its normalised git remote instead, so worktrees and
// renamed folders of one repository are one project.
//
// Nothing in here exits the process or prints: callers get return values or a
// SyncError. Needs Node 18+ and git.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import os from "node:os";
import crypto from "node:crypto";
import zlib from "node:zlib";
import https from "node:https";
import { spawnSync } from "node:child_process";

// 4: tags (STATE_FIELDS). The app saves tags only through an engine of 4 or later.
// 5: people (who a PC belongs to, who sent what), private chats, and each person's own pins and follows.
// 6: projects shared between the PCs (PROJECT_FIELDS).
export const ENGINE_VERSION = 6;

// A workspace's hooks name its sync folder with `--sync-home <folder>`: an argument
// works in every shell Claude Code may run a hook in, an environment prefix does not.
// It goes into the environment, so the background uploads it starts use it too.
{
  const i = process.argv.indexOf("--sync-home");
  if (i > 1 && process.argv[i + 1]) process.env.CLAUDE_SYNC_HOME = process.argv[i + 1];
}

export const HOME = os.homedir();
export const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR || path.join(HOME, ".claude");
export const PROJECTS_DIR = path.join(CLAUDE_DIR, "projects");
export const LEGACY_SYNC_DIR = path.join(CLAUDE_DIR, "conversation-sync");

/**
 * The Microsoft Store's version of the app keeps this engine, with everything else, in
 * ~/.pigeon (src/shared/dirs.ts says why). An engine that sits there uses the folders beside it,
 * whoever runs it: the app, or Claude Code's hooks in a terminal.
 */
function storeBase() {
  const app = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const base = path.dirname(app);
  if (path.basename(app).toLowerCase() !== "conversations-app") return null;
  if (path.basename(base).toLowerCase() === ".pigeon") return base;
  // (~/.pigeon may be a link to another disk: Node sees where it leads, not its name.)
  const usual = path.join(HOME, ".pigeon");
  try {
    if (fs.realpathSync.native(usual).toLowerCase() === fs.realpathSync.native(base).toLowerCase()) return usual;
  } catch {}
  return null;
}

export function defaultSyncDir() {
  if (process.env.CLAUDE_SYNC_HOME) return process.env.CLAUDE_SYNC_HOME;
  if (storeBase()) return path.join(storeBase(), "claude-conversation-sync");
  if (process.platform === "win32") return path.join(process.env.LOCALAPPDATA || path.join(HOME, "AppData", "Local"), "claude-conversation-sync");
  if (process.platform === "darwin") return path.join(HOME, "Library", "Application Support", "claude-conversation-sync");
  return path.join(process.env.XDG_DATA_HOME || path.join(HOME, ".local", "share"), "claude-conversation-sync");
}

// Use the new location; fall back to an older install inside ~/.claude until
// install.mjs has moved it.
export const SYNC_DIR = (() => {
  const fresh = defaultSyncDir();
  if (fs.existsSync(path.join(fresh, "config.json"))) return fresh;
  if (fs.existsSync(path.join(LEGACY_SYNC_DIR, "config.json"))) return LEGACY_SYNC_DIR;
  return fresh;
})();
export const REPO_DIR = path.join(SYNC_DIR, "repo");
export const CONFIG_PATH = path.join(SYNC_DIR, "config.json");
export const STATE_PATH = path.join(SYNC_DIR, "state.json");

/**
 * Chats on this PC you chose not to bring into Pigeon (its first screens write the file: _app's
 * main/left-out.ts). Never uploaded by themselves; uploading one yourself (push) brings it in.
 */
const LEFT_OUT_PATH = path.join(SYNC_DIR, "left-out.json");
function leftOut() {
  if (!fs.existsSync(LEFT_OUT_PATH) && !fs.existsSync(`${LEFT_OUT_PATH}.bak`)) return new Set();
  // (One that's damaged or gone has a second copy beside it.)
  const ids = readJson(LEFT_OUT_PATH, null)?.ids ?? readJson(`${LEFT_OUT_PATH}.bak`, null)?.ids;
  // null: the list is there and can't be read, so nobody can say which chats are meant.
  return Array.isArray(ids) ? new Set(ids.map((x) => String(x).toLowerCase())) : null;
}
/**
 * One that isn't to be uploaded by itself. Never one GitHub has already (from before this PC was
 * set up again, or from another PC): leaving that out would only leave its new messages behind.
 */
export function isLeftOut(id, left = leftOut()) {
  if (left && !left.has(id.toLowerCase())) return false;
  const s = loadState().sessions[id];
  return !s?.pushedAt && !s?.pulledAt && !findSessionKey(id);
}
/** Claude Code chats copied into this workspace from another (the app writes the file: _app's main/import-chats.ts). */
function importedChats() {
  const file = path.join(SYNC_DIR, "chat-imports.json");
  const ids = readJson(file, null)?.ids ?? readJson(`${file}.bak`, null)?.ids;
  return new Set(Array.isArray(ids) ? ids.map((x) => String(x).toLowerCase()) : []);
}
const LEFT_OUT_UNREADABLE = `the list of chats left out of the sync (${LEFT_OUT_PATH}) can't be read, so no new chat is uploaded`;

/**
 * Chats kept private on this PC: nothing of them is ever uploaded, by itself or by hand, and
 * nothing on GitHub changes them. Their pins, titles and tags stay in this file too, instead of
 * the edit log every PC reads. { chats: { <id>: { at, edits: { <field>: value }, kept? } } }, by id
 * in lower case. kept: brought in with "Keep on this PC for now", to be sent up later (sendKept). null: the file is there and can't be read, so nobody can say which chats are
 * meant, and no chat is uploaded until it can.
 */
const PRIVATE_PATH = path.join(SYNC_DIR, "private.json");
export function privateChats() {
  if (!fs.existsSync(PRIVATE_PATH) && !fs.existsSync(`${PRIVATE_PATH}.bak`)) return {};
  for (const p of [PRIVATE_PATH, `${PRIVATE_PATH}.bak`]) {
    const chats = readJson(p, null)?.chats;
    if (chats && typeof chats === "object" && !Array.isArray(chats)) return chats;
  }
  return null;
}
export const isPrivate = (id, chats = privateChats()) => !chats || Object.hasOwn(chats, String(id).toLowerCase());
const KEPT_MESSAGE = "This chat is kept on this PC for now. Send it to GitHub from Settings > Sync & folders in Pigeon, or with Share it on the chat.";
const PRIVATE_UNREADABLE = `the list of private chats (${PRIVATE_PATH}) can't be read, so no chat is uploaded`;
/**
 * A chat carried over from a private one here is private too: a branch made in Claude Code (each
 * line says where it came from), or one with messages of its in it. Marked as such when it is
 * (mark), unless it was shared by hand or is on GitHub already.
 */
export function goesWithPrivate(id, transcript, chats = privateChats(), { mark = true } = {}) {
  const secret = Object.keys(chats ?? {});
  if (!secret.length || !isUuid(id) || !transcript || Object.hasOwn(chats, id.toLowerCase())) return false;
  const s = loadState().sessions[id];
  if (s?.pushedAt || s?.pulledAt || s?.sharedAt || repoFoldersOf(id).length) return false;
  const known = knownOwnedNames();
  // (One with words of a private chat in it is private, also when some are of one only kept here for now.)
  let from = null;
  for (const forNow of [false, true]) {
    const these = secret.filter((x) => !!chats[x]?.kept === forNow);
    if (these.length && (from = cameFrom(id, transcript, 0, new Set(these)))) break;
  }
  if (!from) return false;
  if (!mark) return true;
  changePrivate((c) => { c[id.toLowerCase()] ??= { at: new Date().toISOString(), from, ...(c[from]?.kept ? { kept: true } : {}) }; });
  log(`${id} is private: it was made from ${from}, which is`);
  return true;

  function cameFrom(chat, file, depth, those) {
    let raw;
    try { raw = readBig(file); } catch { return null; }
    const sources = forkSources(raw);
    const direct = sources.find((x) => those.has(x));
    if (direct) return direct;
    // (All of it from chats everyone has: nothing in it is a secret, whatever was made private since.)
    if (sources.length && sources.every((x) => repoFoldersOf(x).length || loadState().sessions[x]?.sharedAt)) return null;
    // (A branch of a branch: the one between may never have been looked at.)
    for (const x of depth < 5 ? sources : []) {
      const copies = x === chat.toLowerCase() ? [] : ownedLocalTranscripts(x, known);
      const up = copies.length ? cameFrom(x, biggest(copies), depth + 1, those) : null;
      if (up) return up;
    }
    // (Its own first message: what a private copy has from the chat it was made from isn't secret.
    // There can be a thousand of them, kept here for now: each is looked for once, in one pass here.)
    const has = messageIds(raw);
    const at = [...those].some((x) => !firstOwns.has(x)) ? transcriptsById(known) : null;
    for (const x of those) {
      if (!firstOwns.has(x)) {
        const copies = at.get(x);
        if (!copies) continue;
        let own = null;
        try { own = firstOwnOf(biggest(copies)); } catch {}
        if (!own) continue;
        firstOwns.set(x, own);
      }
      if (has.has(firstOwns.get(x))) return x;
    }
    return null;
  }
}
const firstOwns = new Map(); // a private chat's first own message, by its id: it never changes
/** This PC's own transcripts, by chat (in lower case). */
function transcriptsById(known) {
  const out = new Map();
  let dirs = [];
  try { dirs = fs.readdirSync(PROJECTS_DIR, { withFileTypes: true }); } catch {}
  for (const d of dirs) {
    const dir = path.join(PROJECTS_DIR, d.name);
    if (!d.isDirectory() || !ownsProjectDir(dir, known)) continue;
    let files = [];
    try { files = fs.readdirSync(dir); } catch {}
    for (const f of files) {
      if (!f.endsWith(".jsonl")) continue;
      const id = f.slice(0, -".jsonl".length).toLowerCase();
      out.set(id, [...(out.get(id) ?? []), path.join(dir, f)]);
    }
  }
  return out;
}
/** Every message a transcript's lines name as their own. */
function messageIds(raw) {
  const out = new Set();
  for (let at = raw.indexOf(UUID_MARK); at >= 0; at = raw.indexOf(UUID_MARK, at + UUID_MARK.length)) out.add(raw.toString("latin1", at, at + UUID_MARK.length + 37));
  return out;
}
/** firstOwn of a file, reading no more of it than it takes. */
function firstOwnOf(file) {
  for (let size = 1 << 16; ; size *= 16) {
    const fd = fs.openSync(file, "r");
    let head;
    try {
      const total = fs.fstatSync(fd).size;
      if (size >= total) return firstOwn(readBig(file));
      head = Buffer.allocUnsafeSlow(size);
      head = head.subarray(0, fs.readSync(fd, head, 0, size, 0));
    } finally {
      fs.closeSync(fd);
    }
    const own = firstOwn(head.subarray(0, head.lastIndexOf(10) + 1)); // whole lines only
    if (own) return own;
  }
}
/** The first message a transcript didn't have from another chat, as its line names it. */
function firstOwn(raw) {
  for (let at = 0; at < raw.length; ) {
    let end = raw.indexOf(10, at);
    if (end < 0) end = raw.length;
    const line = raw.subarray(at, end);
    at = end + 1;
    const u = line.includes(FORK_MARK) ? -1 : line.indexOf(UUID_MARK);
    if (u >= 0) return line.toString("latin1", u, u + UUID_MARK.length + 37);
  }
  return null;
}
const UUID_MARK = Buffer.from('"uuid":"');
const FORK_MARK = Buffer.from('"forkedFrom":{');
/** The chats a transcript's lines say they came from. (In a message's text these quotes are escaped, so they never match.) */
function forkSources(raw) {
  const out = new Set();
  for (let at = raw.indexOf(FORK_MARK); at >= 0; at = raw.indexOf(FORK_MARK, at + FORK_MARK.length)) {
    const m = /^"forkedFrom":\{[^{}]*?"sessionId":"([0-9a-f-]{36})"/i.exec(raw.subarray(at, at + 300).toString("latin1"));
    if (m) out.add(m[1].toLowerCase());
  }
  return [...out];
}
const PRIVATE_MESSAGE = "This chat is private: it stays on this PC and is never uploaded. Share it in Pigeon first.";
function changePrivate(fn) {
  return withStateLock(() => {
    const chats = privateChats();
    if (!chats) throw new SyncError(PRIVATE_UNREADABLE, "private-unreadable");
    fn(chats);
    // (The copy first: whichever is being written when the power goes, the other one is whole.)
    for (const p of [`${PRIVATE_PATH}.bak`, PRIVATE_PATH]) writeJson(p, { v: 1, chats });
    return chats;
  });
}

/**
 * There while Pigeon's first screens aren't finished (it writes and removes the file): Claude Code
 * in a terminal uploads nothing meanwhile.
 */
export const onHold = () => fs.existsSync(path.join(SYNC_DIR, "hold"));
export const LOG_PATH = path.join(SYNC_DIR, "sync.log");
export const LOCK_PATH = path.join(SYNC_DIR, "repo.lock");
export const BACKUP_DIR = path.join(SYNC_DIR, "backups");
export const RESULT_DIR = path.join(SYNC_DIR, "results");

// The app's own repository: the Conversations app and this engine, code only, public.
// Every PC keeps one read-only clone of it, shared by all its workspaces; the
// conversations live in their own repositories (one per workspace).
export const APP_REPO_URL = process.env.CONVERSATIONS_APP_REPO_URL || "https://github.com/Samprogrammer143/conversations-app.git";
export function defaultAppDir() {
  if (process.env.CONVERSATIONS_APP_HOME) return process.env.CONVERSATIONS_APP_HOME;
  if (storeBase()) return path.join(storeBase(), "conversations-app");
  if (process.platform === "win32") return path.join(process.env.LOCALAPPDATA || path.join(HOME, "AppData", "Local"), "conversations-app");
  if (process.platform === "darwin") return path.join(HOME, "Library", "Application Support", "conversations-app");
  return path.join(process.env.XDG_DATA_HOME || path.join(HOME, ".local", "share"), "conversations-app");
}
export const APP_DIR = defaultAppDir();
const APP_REFRESH_MS = Number(process.env.CONVERSATIONS_APP_REFRESH_MS) || 10 * 60 * 1000;

function appGit(args, cwd = APP_DIR) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" }, timeout: 5 * 60_000 });
  return { ok: r.status === 0, out: (r.stdout || "").trim(), err: (r.stderr || r.error?.message || "").trim() };
}

/** Clones the app's repository when this PC has none yet (it is public: no sign-in). */
export function ensureAppClone() {
  if (fs.existsSync(path.join(APP_DIR, ".git"))) return { ok: true, existed: true, dir: APP_DIR };
  fs.mkdirSync(path.dirname(APP_DIR), { recursive: true });
  // Into a temporary folder first: a clone cut off half way never looks like a finished one.
  const tmp = `${APP_DIR}.${process.pid}.tmp`;
  fs.rmSync(tmp, { recursive: true, force: true });
  const c = appGit(["-c", "core.longpaths=true", "clone", "--quiet", APP_REPO_URL, tmp], path.dirname(APP_DIR));
  if (!c.ok) {
    fs.rmSync(tmp, { recursive: true, force: true });
    return { ok: false, offline: true, err: c.err };
  }
  appGit(["config", "core.autocrlf", "false"], tmp);
  appGit(["config", "core.longpaths", "true"], tmp);
  try {
    fs.renameSync(tmp, APP_DIR);
  } catch (e) {
    fs.rmSync(tmp, { recursive: true, force: true });
    // Another process finished the same clone first.
    if (fs.existsSync(path.join(APP_DIR, ".git"))) return { ok: true, existed: true, dir: APP_DIR };
    return { ok: false, err: e.message };
  }
  log(`cloned the app's repository into ${APP_DIR}`);
  return { ok: true, cloned: true, dir: APP_DIR, runtime: ensureRuntime() };
}

// What every installed copy follows: the release branch, which is main as far as the newest
// commit every test passed on (GitHub's workflow moves it there, never back), so a push to
// main reaches nobody until it has been tested. Main itself for a copy that has never seen
// the release branch (it didn't exist yet); a copy that has follows nothing while the branch
// is gone (deleted by mistake, say) rather than main's untested commits. Null: wait.
const FOLLOWS_RELEASE = "conversations.followsRelease";
/** In the app's repository's .git: this PC gets beta versions (Settings > About). */
export const BETA_UPDATES = "conversations-beta";
const wantsBeta = (cwd = APP_DIR) => fs.existsSync(path.join(cwd, ".git", BETA_UPDATES));
// The commit of the beta branch this copy was last put at (git config): only from exactly there is a
// copy ever moved any way but forward (to a beta made anew, or back to the release branch), so
// commits of someone's own are never left behind.
const BETA_AT = "conversations.betaAt";
export function appUpdateBranch(cwd = APP_DIR) {
  // A PC that asked for betas follows the beta branch, until the release branch has all of it.
  if (wantsBeta(cwd) && appGit(["rev-parse", "--verify", "--quiet", "refs/remotes/origin/beta"], cwd).ok && !appGit(["merge-base", "--is-ancestor", "origin/beta", "origin/release"], cwd).ok) return "origin/beta";
  if (appGit(["rev-parse", "--verify", "--quiet", "refs/remotes/origin/release"], cwd).ok) return "origin/release";
  return appGit(["config", "--get", FOLLOWS_RELEASE], cwd).out === "true" ? null : "origin/main";
}

/** In the app's repository's .git: this PC updates the app only when asked (Settings > About). */
export const MANUAL_UPDATES = "conversations-manual-updates";

/**
 * Brings this PC's copy of the app's repository up to date: fast-forward only, at
 * most every ten minutes (force: now), and only a clean clone on main. A folder
 * someone works in, or one with commits of its own, is left alone.
 */
export function refreshApp({ force = false, background = false } = {}) {
  if (!fs.existsSync(path.join(APP_DIR, ".git"))) return { ok: true, skipped: "no-clone" };
  // Automatic updates turned off on this PC (Settings > About): only a check asked for now updates.
  if (!force && fs.existsSync(path.join(APP_DIR, ".git", MANUAL_UPDATES))) return { ok: true, skipped: "manual" };
  const stamp = path.join(APP_DIR, ".git", "conversations-refreshed");
  // A copy never refreshed before has only just been made (by the set-up, or ensureAppClone).
  // Its stamp is written only once it has reached the branch it follows, so a first refresh
  // that fails (offline, say) is tried again from the start: by the set-up or the app at
  // once, from a hook's background work at most every ten minutes (the "tried" stamp).
  const first = !fs.existsSync(stamp);
  const tried = path.join(APP_DIR, ".git", "conversations-tried");
  const last = first ? (background ? tried : null) : stamp;
  if (!force && last) {
    try {
      if (Date.now() - fs.statSync(last).mtimeMs < APP_REFRESH_MS) return { ok: true, skipped: "recent" };
    } catch {}
  }
  if (first && background) {
    try {
      fs.writeFileSync(tried, new Date().toISOString());
    } catch {}
  }
  const stampNow = () => {
    try {
      fs.writeFileSync(stamp, new Date().toISOString());
    } catch {}
  };
  if (!first) stampNow();
  if (appGit(["rev-parse", "--abbrev-ref", "HEAD"]).out !== "main") return { ok: true, skipped: "not-main" };
  const dirty = appGit(["status", "--porcelain", "--untracked-files=no"]);
  if (!dirty.ok || dirty.out) return { ok: true, skipped: "changed" };
  const before = appGit(["rev-parse", "HEAD"]).out;
  // Only main and the release branch (and the beta branch, where it was asked for), and the release
  // branch noticed as gone if it goes: a pattern matches nothing rather than failing.
  const f = appGit(["fetch", "--quiet", "--prune", "origin", "+refs/heads/main:refs/remotes/origin/main", "+refs/heads/release*:refs/remotes/origin/release*", ...(wantsBeta() ? ["+refs/heads/beta*:refs/remotes/origin/beta*"] : [])]);
  if (!f.ok) return { ok: false, offline: true, err: f.err };
  let target = appUpdateBranch();
  if (!target) {
    log("the app's release branch is gone from GitHub: waiting for it before updating the app again");
    return { ok: true, skipped: "no-release" };
  }
  // A copy just made from main can be ahead of the release branch, on commits not tested yet:
  // it starts at the release branch instead. From then on it only ever moves forward.
  // The one exception: a copy that is at a beta, which goes back when betas are turned off.
  const atBeta = appGit(["config", "--get", BETA_AT]).out === before;
  let forward = appGit(["merge-base", "--is-ancestor", "HEAD", target]).ok;
  // A beta that lacks something this copy already has (a fix released since, say) isn't taken: the
  // release branch goes on being followed until there is one that has it.
  if (target === "origin/beta" && !forward && !atBeta && appGit(["rev-parse", "--verify", "--quiet", "refs/remotes/origin/release"]).ok) {
    target = "origin/release";
    forward = appGit(["merge-base", "--is-ancestor", "HEAD", target]).ok;
  }
  const back = (atBeta && !forward) || (first && target === "origin/release" && appGit(["merge-base", "--is-ancestor", target, "HEAD"]).ok);
  const m = back ? appGit(["reset", "--keep", "--quiet", target]) : appGit(["merge", "--ff-only", "--quiet", target]);
  if (!m.ok) return { ok: false, err: m.err };
  if (target === "origin/release" && appGit(["config", "--get", FOLLOWS_RELEASE]).out !== "true") appGit(["config", FOLLOWS_RELEASE, "true"]);
  if (first) stampNow();
  const after = appGit(["rev-parse", "HEAD"]).out;
  if (target === "origin/beta") appGit(["config", BETA_AT, after]);
  else if (appGit(["config", "--get", BETA_AT]).ok) appGit(["config", "--unset-all", BETA_AT]);
  if (before !== after) log(`the app's repository ${back ? `moved to ${target.slice("origin/".length)} at` : "updated to"} ${after.slice(0, 12)}`);
  const runtime = ensureRuntime();
  return { ok: true, updated: before !== after, from: before, to: after, branch: target.slice("origin/".length), runtime };
}

// What the app needs at run time that is not its own code (Claude's Agent SDK), as
// npm packages. They are installed on each PC from npm, never kept in the repository,
// into one folder per version of the list, so an update never touches the files a
// running app uses: <app folder>-runtime/<hash of the lock file>/.
export const RUNTIME_ROOT = `${APP_DIR}-runtime`;
const runtimeLock = (appDir = APP_DIR) => path.join(appDir, "_app", "runtime", "package-lock.json");
export function runtimeDirFor(appDir = APP_DIR) {
  try {
    const hash = crypto.createHash("sha256").update(fs.readFileSync(runtimeLock(appDir))).digest("hex").slice(0, 12);
    return path.join(RUNTIME_ROOT, hash);
  } catch {
    return null;
  }
}

/**
 * npm, run directly (Node's own npm-cli.js beside node.exe on Windows) rather than
 * through a shell, so a timeout stops npm itself and not just the shell around it.
 * Null on a Windows PC without it (the Microsoft Store's version works without Node).
 */
function npmCommand() {
  if (process.platform === "win32") {
    for (const dir of (process.env.PATH || process.env.Path || "").split(path.delimiter).filter(Boolean)) {
      const cli = path.join(dir, "node_modules", "npm", "bin", "npm-cli.js");
      const node = path.join(dir, "node.exe");
      if (fs.existsSync(cli) && fs.existsSync(node)) return { cmd: node, pre: [cli], shell: false };
      if (fs.existsSync(path.join(dir, "npm.cmd"))) return { cmd: "npm", pre: [], shell: true };
    }
    return null;
  }
  return { cmd: "npm", pre: [], shell: false };
}

/** Windows' own curl and tar, not Git's (its tar takes "C:" for another computer's name). */
const systemTool = (name) => {
  const own = path.join(process.env.SystemRoot || "C:\\Windows", "System32", `${name}.exe`);
  return process.platform === "win32" && fs.existsSync(own) ? own : name;
};

/**
 * What `npm ci` above does, without npm: each package the lock file needs (not the dev,
 * optional or peer ones npm leaves out there) is fetched from the registry address the
 * lock records, checked against the hash it records, and unpacked into node_modules.
 * curl and tar come with macOS and Windows. Answers in spawnSync's shape.
 */
export function installWithoutNpm(dir, { fetch = (url, file) => spawnSync(systemTool("curl"), ["-fsSL", "--retry", "2", "-o", file, url], { encoding: "utf8", windowsHide: true, timeout: 5 * 60_000 }) } = {}) {
  const fail = (stderr) => ({ status: 1, stderr });
  let lock;
  try {
    lock = JSON.parse(fs.readFileSync(path.join(dir, "package-lock.json"), "utf8"));
  } catch (e) {
    return fail(`could not read the lock file: ${e.message}`);
  }
  const wanted = Object.entries(lock.packages || {}).filter(([k, v]) => k.startsWith("node_modules/") && !v.dev && !v.optional && !v.peer && !v.link);
  for (const [key, v] of wanted) {
    // Only the public registry, only with a hash to check, and only into node_modules.
    if (!/^https:\/\/registry\.npmjs\.org\/\S+\.tgz$/.test(v.resolved || "") || !/^sha512-[A-Za-z0-9+/=]+$/.test(v.integrity || "") || key.split("/").some((p) => p === ".." || p === "")) return fail(`${key} has no registry address and hash in the lock file`);
    const file = path.join(dir, `pkg-${crypto.randomUUID()}.tgz`);
    const got = fetch(v.resolved, file);
    if (got.status !== 0 || !fs.existsSync(file)) return fail(`could not download ${key}: ${String(got.stderr || got.error?.message || "").trim()}`);
    const sum = `sha512-${crypto.createHash("sha512").update(fs.readFileSync(file)).digest("base64")}`;
    if (sum !== v.integrity) {
      fs.rmSync(file, { force: true });
      return fail(`${key} isn't what the lock file says it should be (its hash differs)`);
    }
    const dest = path.join(dir, ...key.split("/"));
    fs.mkdirSync(dest, { recursive: true });
    // npm's tarballs keep everything in a "package" folder.
    const x = spawnSync(systemTool("tar"), ["-xzf", file, "-C", dest, "--strip-components=1"], { encoding: "utf8", windowsHide: true, timeout: 2 * 60_000 });
    fs.rmSync(file, { force: true });
    if (x.status !== 0) return fail(`could not unpack ${key}: ${String(x.stderr || x.error?.message || "").trim()}`);
  }
  return { status: 0, stderr: "" };
}

/** Installs the run-time packages for the app's current lock file, when they are not yet. */
export function ensureRuntime() {
  const dir = runtimeDirFor();
  if (!dir) return { ok: true, skipped: "no-runtime-list" };
  if (fs.existsSync(path.join(dir, ".ready"))) return { ok: true, dir };
  // What an install that was stopped half way left behind.
  try {
    for (const n of fs.readdirSync(RUNTIME_ROOT)) {
      const p = path.join(RUNTIME_ROOT, n);
      if (n.endsWith(".tmp") && Date.now() - fs.statSync(p).mtimeMs > 3600_000) fs.rmSync(p, { recursive: true, force: true });
    }
  } catch {}
  const tmp = `${dir}.${process.pid}.tmp`;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  for (const f of ["package.json", "package-lock.json"]) fs.copyFileSync(path.join(path.dirname(runtimeLock()), f), path.join(tmp, f));
  // Exactly the locked versions, no install scripts, and no optional platform builds of
  // Claude Code: the app always runs the claude this PC already has.
  const npm = npmCommand();
  let r = !npm ? installWithoutNpm(tmp) : spawnSync(npm.cmd, [...npm.pre, "ci", "--omit=dev", "--omit=optional", "--legacy-peer-deps", "--ignore-scripts", "--no-audit", "--no-fund", "--loglevel=error"], { cwd: tmp, encoding: "utf8", windowsHide: true, shell: npm.shell, env: { ...process.env, npm_config_update_notifier: "false" }, timeout: 10 * 60_000 });
  // No npm on this Mac (it needs no Node: the app runs this engine itself). (Windows' set-up installs Node.)
  if (r.error?.code === "ENOENT" && process.platform !== "win32") r = installWithoutNpm(tmp);
  if (r.status !== 0) {
    fs.rmSync(tmp, { recursive: true, force: true });
    const err = ((r.stderr || "") + (r.error?.message || "")).trim().split(/\r?\n/).slice(-3).join(" ");
    log(`could not install the app's run-time packages: ${err}`);
    return { ok: false, offline: /ENOTFOUND|ETIMEDOUT|EAI_AGAIN|ECONNRE|Could not resolve host|Failed to connect|timed out/i.test(err), err };
  }
  fs.writeFileSync(path.join(tmp, ".ready"), new Date().toISOString());
  try {
    fs.renameSync(tmp, dir);
  } catch {
    fs.rmSync(tmp, { recursive: true, force: true });
    if (!fs.existsSync(path.join(dir, ".ready"))) return { ok: false, err: "could not finish the run-time folder" };
  }
  log(`installed the app's run-time packages in ${dir}`);
  // Older versions go, except the newest few: an app started before the update may still use one.
  try {
    const old = fs
      .readdirSync(RUNTIME_ROOT)
      .map((n) => path.join(RUNTIME_ROOT, n))
      .filter((p) => p !== dir && fs.existsSync(path.join(p, ".ready")))
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    for (const p of old.slice(2)) fs.rmSync(p, { recursive: true, force: true });
  } catch {}
  return { ok: true, installed: true, dir };
}

export const GZIP_OVER_BYTES = Number(process.env.CLAUDE_SYNC_GZIP_OVER_BYTES) || 90 * 1024 * 1024; // GitHub rejects files over 100 MB
export const SKIP_FILE_OVER_BYTES = Number(process.env.CLAUDE_SYNC_MAX_FILE_BYTES) || 95 * 1024 * 1024;
/**
 * A big transcript is kept in parts of up to this much: only the newest changes as it grows.
 * As plain text, so git stores each change to it as a small difference, not a new copy; and
 * under the 50 MB GitHub warns about. (CLAUDE_SYNC_GZIP_OVER_BYTES is where parts begin.)
 */
export const PART_BYTES = Number(process.env.CLAUDE_SYNC_PART_BYTES) || 16 * 1024 * 1024; // small: each change is a small download on the other PCs too
const PARTS_FILE = "transcript.parts.json";
/**
 * An upload bigger than this goes up in steps of about this much, each its own commit and push:
 * one that is cut off (a slow line, a closed laptop) carries on from the last step that arrived,
 * and never comes near the 2 GB GitHub takes in one push.
 */
const STEP_BYTES = Number(process.env.CLAUDE_SYNC_STEP_BYTES) || 64 * 1024 * 1024;
const STEP_COMMIT = /\[step \d+\]$/;
/** For git on many or big files (staging, checking out): as long as a slow disk may need. */
const BIG_GIT_MS = 30 * 60_000;
/** How long one upload goes on sending steps before it lets this PC's other syncs in. */
const STEPS_MS = Number(process.env.CLAUDE_SYNC_STEPS_MS) || 10 * 60_000;
const PART_FILE = /^transcript\.(\d{3})\.jsonl$/;
const partName = (i) => `transcript.${String(i + 1).padStart(3, "0")}.jsonl`;
export const PUSH_DEBOUNCE_MS = Number(process.env.CLAUDE_SYNC_DEBOUNCE_MS) || 2 * 60 * 1000;
// Session start never downloads in the hook itself: a detached worker does,
// and the hook waits this long for it before letting Claude start. A slow or
// large download then finishes in the background instead of being cut off.
export const STARTUP_WAIT_MS = Number(process.env.CLAUDE_SYNC_STARTUP_WAIT_MS) || 12 * 1000;
export const RESUME_WAIT_MS = Number(process.env.CLAUDE_SYNC_RESUME_WAIT_MS) || 40 * 1000; // the hook's own limit is 60 s
export const WORKER_LOCK_WAIT_MS = 10 * 60 * 1000;
export const GC_EVERY_PUSHES = 15;
// A transcript written to this recently may belong to a running Claude session,
// so background downloads leave it alone until it goes quiet.
export const LIVE_WINDOW_MS = Number(process.env.CLAUDE_SYNC_LIVE_WINDOW_MS) || 2 * 60 * 1000;
const TEXT_FILE = /\.(txt|json|jsonl|md|log|csv|html?|xml|ya?ml|m?js|ts|tsx|py|sh|env|ini|toml|sql)$/i;

// Top-level folders in the repo that never hold conversations.
const NOT_PROJECTS = new Set(["_sync", "_app", "_devices", "_state", "_tools", "_shared", "_browser"]);
export const isProjectFolder = (name) => !name.startsWith(".") && !name.startsWith("C--") && !name.startsWith("-") && !NOT_PROJECTS.has(name);

// The rules file every chat on every PC reads (each PC's global CLAUDE.md imports it).
export const SHARED_DIR = path.join(REPO_DIR, "_shared");
export const RULES_PATH = path.join(SHARED_DIR, "CLAUDE.md");
/** Staged with every commit, so an edit to the shared rules goes up with the next upload. */
const sharedPaths = () => (fs.existsSync(SHARED_DIR) ? [SHARED_DIR] : []);

export const GIT_ENV = {
  ...process.env,
  GIT_TERMINAL_PROMPT: "0", // never hang a background push on a password prompt
  GCM_INTERACTIVE: "never",
};

export class SyncError extends Error {
  constructor(message, code = "error") {
    super(message);
    this.code = code;
  }
}

let lockHeld = false;
process.on("exit", () => {
  if (lockHeld) releaseLock();
});

// ---------------------------------------------------------------- utilities

export const argText = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
export const sleep = (ms) => { if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

// Session ids from files (the repo, edit logs, meta.json) are only trusted when they
// are UUIDs: they become file names, and a crafted one must never reach outside a folder.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (id) => typeof id === "string" && UUID.test(id);

const isDir = (p) => {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
};

const stamp = () => new Date().toISOString().replace(/[-:]/g, "").replace(/\..*$/, "");

/** p itself when nothing is there yet, otherwise a sibling name no file has: never write over a backup. */
export function uniquePath(p) {
  if (!fs.existsSync(p)) return p;
  const ext = p.endsWith(".jsonl") ? ".jsonl" : path.extname(p);
  const base = ext ? p.slice(0, -ext.length) : p;
  for (let i = 0; ; i++) {
    const q = `${base}.${stamp()}-${process.pid}${i ? `-${i}` : ""}${ext}`;
    if (!fs.existsSync(q)) return q;
  }
}

// ----------------------------------------------- cloud-synced Claude folder
//
// Some PCs keep ~/.claude inside OneDrive (or Dropbox, Google Drive, iCloud), which
// copies every PC's project folders onto every other PC. The engine then only ever
// writes to folders that belong to this PC (see ownedDirs); this tells the app and
// the log that the Claude folder is shared that way.

const CLOUD_PARTS = /^(onedrive|onedrive - .+|dropbox|dropbox \(.+\)|google ?drive|my drive|icloud ?drive|icloud~.+|mobile documents|cloudstorage)$/i;

/** The cloud folder ~/.claude really lives in, or null. */
export function cloudSyncedClaudeDir(dir = CLAUDE_DIR) {
  let real;
  try { real = fs.realpathSync.native(dir); } catch { return null; }
  const roots = [process.env.OneDrive, process.env.OneDriveConsumer, process.env.OneDriveCommercial].filter(Boolean);
  for (const r of roots) {
    const rel = path.relative(path.resolve(r), real);
    if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) return path.resolve(r);
  }
  const parts = real.split(/[\\/]+/);
  for (let i = parts.length - 1; i >= 0; i--) {
    if (CLOUD_PARTS.test(parts[i])) return parts.slice(0, i + 1).join(path.sep) || null;
  }
  return null;
}

let cloudWarned = false;
function warnIfCloudSynced() {
  if (cloudWarned) return;
  cloudWarned = true;
  const cloud = cloudSyncedClaudeDir();
  if (!cloud) return;
  const st = loadState();
  if (st.cloudWarnedAt && Date.now() - Date.parse(st.cloudWarnedAt) < 24 * 3600_000) return;
  log(`warning: the Claude folder ${CLAUDE_DIR} is inside ${cloud}, which copies other PCs' project folders here. Sync only writes to this PC's own folders; moving the Claude folder out of ${cloud} is recommended.`);
  try { updateState((s) => { s.cloudWarnedAt = new Date().toISOString(); }); } catch {}
}

// ------------------------------------------- conversations open right now
//
// Claude Code records each running session in ~/.claude/sessions/<pid>.json, with
// the conversation id and the PC ("pidDomain"). A conversation is live when such a
// session on this PC is still running, or when its transcript was written in the
// last LIVE_WINDOW_MS. Nothing live is ever pulled into, merged into, moved,
// retired or deleted.

const thisPidDomain = () => `${process.platform}:${os.hostname().toLowerCase()}`;

/** Map of conversation id -> number of running Claude Code processes on this PC that have it open. */
export function openSessions() {
  const out = new Map();
  const dir = path.join(CLAUDE_DIR, "sessions");
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => /^\d+\.json$/.test(f)); } catch { return out; }
  const domain = thisPidDomain();
  for (const f of files) {
    const s = readJson(path.join(dir, f), null);
    if (!s || !isUuid(s.sessionId) || !Number.isInteger(s.pid)) continue;
    // ~/.claude can be shared between PCs by a cloud folder: only this PC's processes count.
    if (s.pidDomain && String(s.pidDomain).toLowerCase() !== domain) continue;
    if (!processAlive(s.pid)) continue;
    out.set(s.sessionId.toLowerCase(), (out.get(s.sessionId.toLowerCase()) || 0) + 1);
  }
  return out;
}

// A file dated in the future (the clock was set back) counts as written now, not as
// written for ever: beyond five minutes of skew it is treated as old.
const writtenRecently = (p) => {
  try {
    const age = Date.now() - fs.statSync(p).mtimeMs;
    return age < LIVE_WINDOW_MS && age > -5 * 60_000;
  } catch { return false; }
};

/** Is this conversation being used on this PC: open in Claude Code, or one of its copies written to just now? */
export function isLive(id, copies, open = openSessions(), { allowOpen = 0 } = {}) {
  if ((open.get(String(id).toLowerCase()) || 0) > allowOpen) return true;
  const recent = copies.filter(writtenRecently);
  if (!recent.length) return false;
  // As the last download left it: someone else's reply just came in, nobody here is writing.
  const pulled = loadState().sessions[id]?.pulledAs;
  return recent.some((p) => stampOf(p) !== pulled);
}
const stampOf = (p) => {
  try {
    const st = fs.statSync(p);
    return `${Math.floor(st.mtimeMs)}:${st.size}`;
  } catch {
    return "";
  }
};

/** Git's messages quote the remote, and a login in its address comes with it: never kept. */
const stripLogin = (text) => String(text).replace(/(https?:\/\/)[^\s/@'"]+@/gi, "$1");

export function log(msg) {
  try {
    fs.mkdirSync(SYNC_DIR, { recursive: true });
    try {
      if (fs.statSync(LOG_PATH).size > 1024 * 1024) fs.renameSync(LOG_PATH, `${LOG_PATH}.1`);
    } catch {}
    fs.appendFileSync(LOG_PATH, `${new Date().toISOString()} [${process.pid}] ${stripLogin(msg)}\n`);
  } catch {}
}

export function readJson(p, fallback) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return fallback;
  }
}

// Written aside, then renamed into place, so a reader never sees half a file. On Windows
// the rename fails (EPERM) while another process has the file open for reading, so it is
// tried again for a moment.
export function writeJson(p, value) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n");
  const deadline = Date.now() + 10_000;
  for (;;) {
    try {
      fs.renameSync(tmp, p);
      return;
    } catch (e) {
      if (Date.now() > deadline || !["EPERM", "EACCES", "EBUSY"].includes(e.code)) {
        try { fs.unlinkSync(tmp); } catch {}
        throw e;
      }
      sleep(5 + Math.floor(Math.random() * 30));
    }
  }
}

// state.json is read, changed and written back by every hook, worker and the app at
// once. A small lock of its own (never the repo lock, which a download can hold for
// minutes) makes each change atomic, so no update is lost.
const STATE_LOCK_PATH = `${STATE_PATH}.lock`;
let stateLockDepth = 0;
function withStateLock(fn) {
  if (stateLockDepth > 0) {
    stateLockDepth++;
    try { return fn(); } finally { stateLockDepth--; }
  }
  fs.mkdirSync(SYNC_DIR, { recursive: true });
  const deadline = Date.now() + 30_000;
  for (;;) {
    try {
      fs.writeFileSync(STATE_LOCK_PATH, String(process.pid), { flag: "wx" });
      break;
    } catch (e) {
      // Windows answers EPERM, not EEXIST, when the file is being removed at that very moment.
      if (!["EEXIST", "EPERM", "EACCES", "EBUSY"].includes(e.code)) throw e;
      let st = null;
      try { st = fs.statSync(STATE_LOCK_PATH); } catch {}
      // A lock older than a few seconds was left by a process that died holding it.
      if (st && Date.now() - st.mtimeMs > 5_000) {
        try { fs.unlinkSync(STATE_LOCK_PATH); } catch {}
        continue;
      }
      if (Date.now() > deadline) throw new SyncError("The sync state file is busy.", "busy");
      sleep(5 + Math.floor(Math.random() * 20));
    }
  }
  stateLockDepth = 1;
  try {
    return fn();
  } finally {
    stateLockDepth = 0;
    try { fs.unlinkSync(STATE_LOCK_PATH); } catch {}
  }
}

export const loadConfig = () => readJson(CONFIG_PATH, null);

// Settings the app may change in config.json, with the values each one accepts.
export const UPLOAD_QUIET_CHOICES = [60, 120, 300];
const onOff = (v) => (v === true || v === "true" ? true : v === false || v === "false" ? false : undefined);
const SETTABLE = {
  uploadQuietSeconds: (v) => (UPLOAD_QUIET_CHOICES.includes(Number(v)) ? Number(v) : undefined),
  leaveOutImages: onOff,
  leaveOutHelperLogs: onOff,
};
/** The settings above as they are now. Both kinds of leaving out are off unless you turn them on. */
export const syncSettings = (config = loadConfig()) => ({
  uploadQuietSeconds: uploadQuietMs(config) / 1000,
  leaveOutImages: config?.leaveOutImages === true,
  leaveOutHelperLogs: config?.leaveOutHelperLogs === true,
});

/** How long the Stop hook waits after a reply before uploading (Settings > Sync, "Upload after a reply"). */
export function uploadQuietMs(config = loadConfig()) {
  const v = Number(config?.uploadQuietSeconds);
  return UPLOAD_QUIET_CHOICES.includes(v) ? v * 1000 : PUSH_DEBOUNCE_MS;
}

/** Sets whitelisted config values: { key: value }. Throws a SyncError for anything else. */
export function setConfigValues(values) {
  const patch = {};
  for (const [k, raw] of Object.entries(values)) {
    if (!Object.hasOwn(SETTABLE, k)) throw new SyncError(`${k} cannot be set here.`, "usage");
    const v = SETTABLE[k](raw);
    if (v === undefined) throw new SyncError(`${k} cannot be ${raw}. Allowed: ${k === "uploadQuietSeconds" ? UPLOAD_QUIET_CHOICES.join(", ") : "true, false"}.`, "usage");
    patch[k] = v;
  }
  // (With anything left out on GitHub, a chat's copy here is the only whole one.)
  if (patch.leaveOutImages || patch.leaveOutHelperLogs) {
    const safe = keepOldChats();
    if (!safe.ok) throw new SyncError(safe.err, safe.code);
  }
  const config = saveConfig(patch);
  return syncSettings(config);
}

export function saveConfig(patch) {
  return withStateLock(() => {
    const config = { ...(loadConfig() || {}), ...patch };
    for (const [k, v] of Object.entries(config)) if (v === undefined || v === null) delete config[k];
    writeJson(CONFIG_PATH, config);
    return config;
  });
}

// A read that fails while another process renames the file into place is tried again,
// so a momentary error never comes back as an empty state (and gets written back as such).
export function loadState() {
  let s = null;
  for (let i = 0; i < 20 && s === null; i++) {
    if (!fs.existsSync(STATE_PATH)) break;
    s = readJson(STATE_PATH, null);
    if (s === null) sleep(5 + Math.floor(Math.random() * 20));
  }
  s ??= {};
  s.sessions ??= {};
  return s;
}

export function updateState(fn) {
  return withStateLock(() => {
    const s = loadState();
    fn(s);
    writeJson(STATE_PATH, s);
    return s;
  });
}

export function patchSession(id, patch) {
  return updateState((s) => {
    const cur = { ...(s.sessions[id] || {}), ...patch };
    for (const [k, v] of Object.entries(cur)) if (v === undefined) delete cur[k];
    s.sessions[id] = cur;
  });
}

export function git(args, opts = {}) {
  const run = () => {
    const r = spawnSync("git", args, {
      cwd: opts.cwd ?? REPO_DIR,
      env: GIT_ENV,
      input: opts.input,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      timeout: opts.timeout ?? 120_000,
      windowsHide: true,
    });
    return { ok: r.status === 0, code: r.status, out: (r.stdout || "").trim(), err: (r.stderr || r.error?.message || "").trim(), timedOut: r.error?.code === "ETIMEDOUT" };
  };
  let res = run();
  // Refused for want of a login: put right once if it can be, then the same command again.
  // Only commands that talk to GitHub: others' errors can quote a chat's title.
  if (!res.ok && !opts.cwd && TALKS_TO_GITHUB.has(args[0]) && isAuthError(res.err) && repairGitLogin()) res = run();
  if (!res.ok && !opts.quiet) log(`git ${args.join(" ")} failed (${res.code}): ${res.err}`);
  return res;
}

// Windows limits the whole command line to about 32K UTF-16 characters. Allow for
// quoting and the fixed arguments, including a few unusually long folder names.
function* pathBatches(paths) {
  let batch = [], size = 0;
  for (const p of paths) {
    const cost = 2 * p.length + 3;
    if (batch.length && (batch.length >= 100 || size + cost > 28000)) {
      yield batch;
      batch = [];
      size = 0;
    }
    batch.push(p);
    size += cost;
  }
  if (batch.length) yield batch;
}

// A single index update, even for thousands of paths. Keep the ordinary small
// command for older git versions. Never broaden an empty list to the whole repo.
function stagePaths(paths) {
  const rels = paths.map(toGitPath);
  if (!rels.length) return { ok: true };
  if (rels.length <= 100 && rels.every((p) => p.length <= 130))
    return git(["add", "-A", "--", ...rels], { timeout: BIG_GIT_MS });
  return git(["--literal-pathspecs", "add", "-A", "--pathspec-from-file=-", "--pathspec-file-nul"], {
    input: rels.join("\0") + "\0", timeout: BIG_GIT_MS,
  });
}

// ------------------------------------------------- the login to GitHub
//
// The sync signs in however git on this PC does. That can change under it: `gh auth login`
// makes `gh` git's only way of signing in to github.com, for whichever account gh is on, and
// a login saved in Windows is then no longer used. So when GitHub refuses the login, the
// login saved in Windows is tried for this repository alone, and kept for it if it can
// upload. The PC's own git settings, which something else may rely on, are left as they are.

const TALKS_TO_GITHUB = new Set(["fetch", "push", "ls-remote"]);
const AUTH_ERROR = /could not read (username|password)|authentication failed|invalid username or (password|token)|repository not found|returned error: 40[13]|permission to \S+ denied/i;
/**
 * Git's words for a login it lacks or GitHub refused (GitHub says "not found" of a private
 * repository to someone without access). Not an SSH key refused: signing in can't put that right.
 */
export const isAuthError = (err) => AUTH_ERROR.test(String(err ?? ""));

const loginHelper = () => process.env.CLAUDE_SYNC_TEST_LOGIN_HELPER || "manager"; // Git Credential Manager, part of Git for Windows

/** The git setting for how this repository's host is signed in to; null for a remote that isn't over http(s). */
function loginKey() {
  const r = spawnSync("git", ["remote", "get-url", "origin"], { cwd: REPO_DIR, env: GIT_ENV, encoding: "utf8", windowsHide: true });
  try {
    const u = new URL((r.stdout || "").trim());
    return /^https?:$/.test(u.protocol) ? `credential.${u.protocol}//${u.host}.helper` : null;
  } catch {
    return null;
  }
}

const loginConfig = (...a) => spawnSync("git", ["config", "--local", ...a], { cwd: REPO_DIR, env: GIT_ENV, encoding: "utf8", windowsHide: true });
/** What this repository alone says about signing in. */
const localLogin = (key) => (loginConfig("--get-all", key).stdout || "").split(/\r?\n/).slice(0, -1);

/** This repository signs in with the helper from now on: the empty value clears any set for the whole PC. */
function pinLogin(key, helper) {
  loginConfig("--unset-all", key);
  loginConfig("--add", key, "");
  loginConfig("--add", key, helper);
  const set = localLogin(key);
  const cleared = set.lastIndexOf("");
  if (cleared >= 0 && set.slice(cleared + 1).includes(helper)) return true;
  loginConfig("--unset-all", key); // half written (git config doesn't wait for its lock): as if never tried
  return false;
}

/**
 * Can this login upload? A dry run asks GitHub for the right to upload and sends nothing;
 * being told to download first still means yes. With a helper, in place of what the
 * settings say; without one, as they stand.
 */
function tryLogin(key, helper, env, timeout) {
  const using = helper ? ["-c", `${key}=`, "-c", `${key}=${helper}`] : [];
  const r = spawnSync("git", [...using, "push", "--dry-run", "--no-verify", "origin", "HEAD"], { cwd: REPO_DIR, env, encoding: "utf8", windowsHide: true, timeout });
  return { ok: r.status === 0 || /\[rejected\]/.test(r.stderr || ""), err: (r.stderr || r.error?.message || "").trim(), timedOut: r.error?.code === "ETIMEDOUT" };
}

let loginRepairTried = false;
function repairGitLogin() {
  if (loginRepairTried) return false;
  loginRepairTried = true;
  const key = loginKey();
  if (!key) return false;
  const helper = loginHelper();
  const set = localLogin(key);
  if (set.includes(helper)) {
    // Moved to the saved login earlier, and that is what was refused: the PC's own may work again.
    loginConfig("--unset-all", key);
    if (tryLogin(key, null, GIT_ENV, 30_000).ok) {
      log("GitHub refused the login saved in Windows; this repository is back on this PC's usual GitHub login");
      return true;
    }
    pinLogin(key, helper);
    return false;
  }
  if (set.some((v) => v !== "")) return false; // set by hand: only Sign in replaces it, because you asked
  if (!tryLogin(key, helper, GIT_ENV, 30_000).ok || !pinLogin(key, helper)) return false;
  log("GitHub refused this PC's usual GitHub login; this repository now uses the login saved in Windows");
  return true;
}

/** What to tell you when signing in didn't work. Fixed words: git's own can quote a login. */
function signInProblem(r) {
  if (r.ok) return "The sign-in to GitHub didn't finish";
  if (r.timedOut) return "The sign-in to GitHub timed out";
  if (/'credential-\S+' is not a git command/i.test(r.err)) return "This PC has no Git Credential Manager to sign in with";
  if (/repository not found|returned error: 403|permission to \S+ denied/i.test(r.err)) return "That GitHub account can't upload to these chats. Give it access on GitHub.";
  return isAuthError(r.err) ? "The sign-in to GitHub didn't finish" : "GitHub didn't answer, so the sign-in didn't finish";
}

/** Signs in from the app: the one time a window may open (Git Credential Manager's own), because you asked. */
export function signInToGitHub() {
  if (!loadConfig()?.remote || !fs.existsSync(path.join(REPO_DIR, ".git"))) return { ok: false, err: "Sync isn't set up on this PC" };
  const key = loginKey();
  if (!key) return { ok: false, err: "These chats don't sign in through GitHub's website" };
  const helper = loginHelper();
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "true" };
  let r = tryLogin(key, helper, env, 5 * 60_000);
  // A saved login that has expired is only dropped when GitHub refuses it; the window opens on the next try.
  if (!r.ok && /authentication failed|invalid username or/i.test(r.err)) r = tryLogin(key, helper, env, 5 * 60_000);
  if (!r.ok || !pinLogin(key, helper)) {
    log(`sign-in to GitHub didn't finish: ${r.err.split("\n").pop()}`);
    return { ok: false, err: signInProblem(r) };
  }
  noteSyncResult({ ok: true });
  log("signed in to GitHub from the app");
  return { ok: true };
}

export const toGitPath = (p) => p.split(path.sep).join("/");
// Files and buffers of any size. Node reads, writes and hashes at most 2 GB in one call, and one
// string holds at most 512 MB: a conversation can be bigger than either, so it is only ever
// handled as bytes, a piece at a time, and never turned into one string.
const PIECE = 256 * 1024 * 1024;

export function sha(data) {
  const h = crypto.createHash("sha256");
  if (typeof data === "string" || data.length <= PIECE) h.update(data);
  else for (let i = 0; i < data.length; i += PIECE) h.update(data.subarray(i, i + PIECE));
  return h.digest("hex");
}

/** A whole file, whatever its size (as long as it was when opened: one still being written may grow). */
export function readBig(file) {
  return readFrom(file, 0);
}

function readFrom(file, start) {
  const fd = fs.openSync(file, "r");
  try {
    const size = Math.max(0, fs.fstatSync(fd).size - start);
    const buf = Buffer.allocUnsafeSlow(size);
    let at = 0;
    while (at < size) {
      const n = fs.readSync(fd, buf, at, Math.min(PIECE, size - at), start + at);
      if (!n) break; // cut shorter meanwhile
      at += n;
    }
    return at === size ? buf : buf.subarray(0, at);
  } finally {
    fs.closeSync(fd);
  }
}

/** Writes a buffer of any size as the whole file. */
function writeBig(file, buf) {
  const fd = fs.openSync(file, "w");
  try {
    for (let at = 0; at < buf.length; ) at += fs.writeSync(fd, buf, at, Math.min(PIECE, buf.length - at));
  } finally {
    fs.closeSync(fd);
  }
}
export const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

export function webUrl(remote) {
  const m = String(remote).match(/github\.com[:/]([^/]+)\/([^/]+?)(\.git)?\/?$/i);
  return m ? `https://github.com/${m[1]}/${m[2]}` : null;
}

export function sessionUrl(config, key, id) {
  const base = webUrl(config.remote);
  return base ? `${base}/tree/main/${encodeURIComponent(key)}/${id}` : `${key}/${id}`;
}

export function humanBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function ago(iso) {
  if (!iso) return "?";
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 90) return "just now";
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 129600) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

export const machineName = (config) => config?.machine || os.hostname();
export const deviceSlug = (name) => String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "pc";

// ------------------------------------------------------------ lock (repo)

export function processAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM"; // exists, owned by someone else
  }
}

// The lock file is created complete in one step (written aside, then hard-linked into
// place), so nobody ever reads it half-written. A lock is only taken over when its
// process has gone (or after LOCK_MAX_AGE_MS, far beyond any git timeout, in case the
// process id was reused), and only by one process at a time: taking over needs a
// second, short-lived lock.
const LOCK_MAX_AGE_MS = 3 * 3600_000;
const LOCK_BLANK_GRACE_MS = 30_000; // an empty lock file from an older engine, still being written
// A lock held this long by a running process is checked once more: is that still the
// process that took it? Windows reuses process ids quickly.
const LOCK_VERIFY_AFTER_MS = 10 * 60_000;

// What a lock says about its holder: the process, when it started (ms since 1970), its
// program, and how long the PC had been up (s). Uptime only grows while the PC runs, so
// a lock written at a higher uptime than now was left before a restart.
const PROC_START_MS = Math.round(Date.now() - process.uptime() * 1000);
const PROC_EXE = path.basename(process.execPath).toLowerCase();
const lockContent = () => JSON.stringify({ pid: process.pid, at: Date.now(), host: os.hostname(), start: PROC_START_MS, exe: PROC_EXE, up: Math.round(os.uptime()) });

// The program and start time of a running process, from the system (null when it
// cannot tell). Only asked for a lock held a long time, and remembered per process.
const procInfoCache = new Map();
export function processInfo(pid) {
  pid = Number(pid);
  if (!Number.isInteger(pid) || pid <= 0) return null;
  if (procInfoCache.has(pid)) return procInfoCache.get(pid);
  let info = null;
  try {
    if (process.platform === "win32") {
      const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `$p = Get-Process -Id ${pid} -ErrorAction Stop; $p.ProcessName; try { $p.StartTime.ToFileTimeUtc() } catch { '' }`], { encoding: "utf8", timeout: 20_000, windowsHide: true });
      const [name = "", ft = ""] = r.status === 0 ? r.stdout.trim().split(/\r?\n/).map((s) => s.trim()) : [];
      if (name) info = { name: name.toLowerCase(), start: /^\d+$/.test(ft) ? Number(BigInt(ft) / 10000n) - 11644473600000 : null };
    } else if (process.platform === "linux") {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
      const name = stat.slice(stat.indexOf("(") + 1, stat.lastIndexOf(")")).toLowerCase();
      const ticks = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]); // field 22: start time after boot
      const btime = Number(fs.readFileSync("/proc/stat", "utf8").match(/^btime (\d+)/m)?.[1]);
      info = { name, start: Number.isFinite(ticks) && Number.isFinite(btime) ? btime * 1000 + ticks * 10 : null }; // 100 ticks a second
    } else {
      const r = spawnSync("ps", ["-o", "comm=,lstart=", "-p", String(pid)], { encoding: "utf8", timeout: 10_000, env: { ...process.env, LC_ALL: "C" } });
      const m = r.status === 0 ? r.stdout.trim().match(/^(.*?)\s+(\w{3} \w{3}\s+\d+ [\d:]+ \d{4})$/) : null;
      if (m) info = { name: path.basename(m[1]).toLowerCase(), start: Date.parse(m[2]) || null };
    }
  } catch {}
  procInfoCache.set(pid, info);
  return info;
}

/** Is the running process with the holder's id still the holder? false when it is clearly another one. */
function sameProcess(held) {
  const info = processInfo(held.pid);
  if (!info) return true; // cannot tell: trust the process id
  if (held.exe && info.name && info.name !== String(held.exe).toLowerCase().replace(/\.exe$/, "") && info.name !== String(held.exe).toLowerCase()) return false;
  if (Number.isFinite(held.start) && Number.isFinite(info.start) && Math.abs(info.start - held.start) > 10_000) return false;
  return true;
}

function tryCreateLock(p, content) {
  const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, content);
  try {
    fs.linkSync(tmp, p);
    return true;
  } catch (e) {
    // Taken (EEXIST), or being removed at that very moment (Windows says EPERM then).
    if (["EEXIST", "EPERM", "EACCES", "EBUSY"].includes(e.code)) return false;
    // A file system without hard links: fall back to exclusive create.
    try {
      fs.writeFileSync(p, content, { flag: "wx" });
      return true;
    } catch {
      return false;
    }
  } finally {
    try { fs.unlinkSync(tmp); } catch {}
  }
}

function lockIsStale(p, { verify = true } = {}) {
  let st;
  try { st = fs.statSync(p); } catch { return false; } // gone already
  const held = readJson(p, null);
  if (!held) return Date.now() - st.mtimeMs > LOCK_BLANK_GRACE_MS;
  if (held.pid === process.pid && !lockHeld) return true; // our own, left over from an interrupted call
  if (!processAlive(held.pid)) return true;
  if (Number.isFinite(held.up) && os.uptime() + 60 < held.up) return true; // taken before the PC restarted
  const age = Date.now() - (Number(held.at) || 0);
  if (age > LOCK_MAX_AGE_MS) return true;
  // A process with that id is running, but is it the one that took the lock?
  if (verify && age > LOCK_VERIFY_AFTER_MS && (Number.isFinite(held.start) || held.exe) && !sameProcess(held)) return true;
  return false;
}

function takeOverStaleLock() {
  const steal = `${LOCK_PATH}.takeover`;
  if (!tryCreateLock(steal, JSON.stringify({ pid: process.pid, at: Date.now() }))) {
    if (lockIsStale(steal) || Date.now() - (readJson(steal, {}).at || 0) > 30_000) {
      try { fs.unlinkSync(steal); } catch {}
    }
    return;
  }
  try {
    // Checked again now that no one else can be taking it over.
    if (lockIsStale(LOCK_PATH)) {
      const held = readJson(LOCK_PATH, null);
      try { fs.unlinkSync(LOCK_PATH); } catch {}
      log(`took over a stale sync lock${held ? ` from process ${held.pid}` : ""}`);
    }
  } finally {
    try { fs.unlinkSync(steal); } catch {}
  }
}

function releaseLock() {
  try {
    const held = readJson(LOCK_PATH, null);
    if (!held || held.pid === process.pid) fs.unlinkSync(LOCK_PATH);
  } catch {}
  lockHeld = false;
}

/** Runs fn holding the repo lock. Re-entrant within one process. */
export function withLock(fn, waitMs = 60_000) {
  if (lockHeld) return fn();
  fs.mkdirSync(SYNC_DIR, { recursive: true });
  const cap = Number(process.env.CLAUDE_SYNC_LOCK_WAIT_MS); // tests: give up sooner
  const deadline = Date.now() + (cap > 0 ? Math.min(cap, waitMs) : waitMs);
  for (;;) {
    if (tryCreateLock(LOCK_PATH, lockContent())) {
      lockHeld = true;
      break;
    }
    if (lockIsStale(LOCK_PATH)) {
      takeOverStaleLock();
      continue;
    }
    if (Date.now() > deadline) throw new SyncError("Another sync is still running. Try again in a minute.", "busy");
    sleep(300);
  }
  try {
    return fn();
  } finally {
    releaseLock();
  }
}

/** Who holds the repo lock right now, if anyone (for status displays: never asks the system about the holder). */
export function lockHolder() {
  const held = readJson(LOCK_PATH, null);
  if (!held || lockIsStale(LOCK_PATH, { verify: false })) return null;
  return held;
}

// ------------------------------------------------------- project identity

export function gitTopLevel(cwd) {
  const r = git(["rev-parse", "--show-toplevel"], { cwd, quiet: true, timeout: 10_000 });
  return r.ok && r.out ? path.resolve(r.out) : null;
}

export function gitRemoteOf(dir) {
  const r = git(["config", "--get", "remote.origin.url"], { cwd: dir, quiet: true, timeout: 10_000 });
  return r.ok && r.out ? r.out : null;
}

/**
 * One spelling per repository, whatever the URL form: "host/owner/repo" (lower case).
 * Handles https and ssh URLs (with ports and user names), scp-style "git@host:path",
 * GitLab subgroups (every path segment is kept) and Azure DevOps's three URL forms.
 * Anything else (a local path) is returned lower-cased as it is.
 */
export function normaliseRemote(url) {
  if (!url) return null;
  let s = String(url).trim();
  if (!s) return null;
  let host = null;
  let rest = null;
  const scheme = s.match(/^([a-z][a-z0-9+.-]*):\/\/(.*)$/i);
  if (scheme && scheme[1].toLowerCase() !== "file") {
    // [user[:password]@]host[:port]/path
    const m = scheme[2].match(/^(?:[^@/]*@)?([^/:?#]+)(?::\d+)?(\/[^?#]*)?/);
    if (m) {
      host = m[1];
      rest = m[2] || "";
    }
  } else if (!scheme) {
    const m = s.match(/^(?:[^@/\\\s]+@)?([A-Za-z0-9.-]+\.[A-Za-z]{2,}|[A-Za-z0-9-]{2,}):(?!\\|\/\/)(.+)$/);
    if (m && !/^[A-Za-z]$/.test(m[1])) {
      host = m[1];
      rest = m[2];
    }
  }
  if (host === null) return s.toLowerCase();
  host = host.toLowerCase().replace(/^www\./, "");
  let parts = String(rest).split("/").filter(Boolean);
  if (parts.length) parts[parts.length - 1] = parts[parts.length - 1].replace(/\.git$/i, "");
  parts = parts.filter(Boolean);
  // Azure DevOps: dev.azure.com/org/project/_git/repo, org.visualstudio.com/project/_git/repo,
  // ssh.dev.azure.com:v3/org/project/repo -> dev.azure.com/org/project/repo
  if (host === "ssh.dev.azure.com" || host === "vs-ssh.visualstudio.com") {
    host = "dev.azure.com";
    if (parts[0]?.toLowerCase() === "v3") parts = parts.slice(1);
  } else if (host.endsWith(".visualstudio.com")) {
    parts = [host.slice(0, -".visualstudio.com".length), ...parts.filter((p) => p.toLowerCase() !== "defaultcollection")];
    host = "dev.azure.com";
  }
  if (host === "dev.azure.com") parts = parts.filter((p) => p.toLowerCase() !== "_git");
  if (!parts.length) return host;
  return `${host}/${parts.join("/")}`.toLowerCase();
}

/** A remote URL fit to store: user names, passwords and tokens in it are dropped. */
export function remoteWithoutCredentials(url) {
  if (!url) return url ?? null;
  const s = String(url);
  const m = s.match(/^([a-z][a-z0-9+.-]*:\/\/)([^@/]*@)(.*)$/i);
  if (!m) return s;
  // ssh://git@host keeps its (non-secret) login name; anything with a password goes.
  if (/^ssh:\/\//i.test(m[1]) && !m[2].includes(":")) return s;
  return m[1] + m[3];
}

/** "owner/name" of a repository on github.com (ssh.github.com too), from any form of its address; null anywhere else. */
export function githubRepoOf(url) {
  const n = normaliseRemote(url);
  const m = n && /^(?:ssh\.)?github\.com\/([^/]+)\/([^/]+)$/.exec(n);
  return m ? `${m[1]}/${m[2]}` : null;
}

/**
 * Whether anyone can read this repository, as GitHub answers without signing in: "public";
 * "private" (GitHub says "not found", which a missing repository gets too); "unknown"
 * (offline, rate limited, behind a proxy, or an answer that says neither); or null for a
 * repository that isn't on github.com.
 */
export async function githubVisibility(url, { fetch: get = getOnce, timeoutMs = 10_000 } = {}) {
  const repo = githubRepoOf(url);
  if (!repo) return null;
  if (typeof get !== "function") return "unknown";
  try {
    const r = await get(`https://api.github.com/repos/${repo}`, { headers: { accept: "application/vnd.github+json", "user-agent": "conversations-sync" }, timeoutMs });
    if (r.status === 404) return "private";
    if (r.status !== 200) return "unknown";
    const info = await r.json();
    return info?.private === false ? "public" : info?.private === true ? "private" : "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * One GET over a connection of its own, closed when it's done ({ status, json() }, as fetch
 * gives). Not fetch: it keeps its connection open, and the process.exit() an installer makes
 * just after (refusing a public repository) then aborts Node on Windows.
 */
function getOnce(url, { headers = {}, timeoutMs = 10_000 } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { agent: false, headers, timeout: timeoutMs }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        if (body.length < 1_000_000) body += chunk;
      });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, json: async () => JSON.parse(body) }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("timed out")));
    req.on("error", reject);
  });
}

/** Whether GitHub says anyone can read this repository (see githubVisibility). */
export async function isPublicOnGitHub(url, opts) {
  return (await githubVisibility(url, opts)) === "public";
}

/** What install.mjs and setup say when a repository for conversations is public. */
export const PUBLIC_REPO_MESSAGE = "That repository is public, so anyone could read your conversations in it. Make it private on github.com (its Settings, then Change visibility), or make a new private one, then try again.";

/** Version 3 project identity: the normalised git remote, or the folder key for folders outside git. */
export function projectIdOf(remote, key) {
  return normaliseRemote(remote) ?? `folder:${key}`;
}

/**
 * The project of a conversation filed under "_root". Older engines put every folder whose name has
 * no a-z or 0-9 there; the folder it was had in, on any PC, says which one it is.
 */
function rootFolderOf(meta) {
  for (const v of Object.values(meta.machines || {})) {
    const name = String(v?.cwd ?? "").split(/[\\/]+/).filter(Boolean).pop() ?? "";
    const key = keyOfName(name);
    if (/^x-[0-9a-f]{10}$/.test(key) && key !== name.toLowerCase()) return { key, name };
  }
  return null;
}

/** Display name for a project id: the repository name, "Not in a project", or the folder name. */
export function projectLabel(projectId) {
  if (projectId === "folder:_home") return "Not in a project";
  if (projectId.startsWith("folder:")) return projectId.slice("folder:".length);
  return projectId.split("/").pop();
}

export function folderKey(top) {
  if (samePath(top, HOME)) return "_home";
  return keyOfName(path.basename(top));
}

function keyOfName(base) {
  const name = base.toLowerCase();
  const key = name.replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  if (key || !name) return key || "_root";
  // A name with no letter or digit of those (Japanese, Greek ...): a key of its own, or all such
  // folders would be one project. (The app has the same rule: folderKeyOf in repo-read.ts.)
  return `x-${crypto.createHash("sha256").update(name.normalize("NFC")).digest("hex").slice(0, 10)}`;
}

export function projectInfo(cwd) {
  const abs = path.resolve(cwd);
  const top = gitTopLevel(abs) ?? abs;
  const key = folderKey(top);
  const remote = gitRemoteOf(top);
  return { key, root: top, remote, id: projectIdOf(remote, key) };
}

// Claude Code keeps a folder's sessions in ~/.claude/projects/<encoded path>: every
// character that is not a letter or digit becomes "-", and names over 200
// characters are cut to 200 plus a hash.
export function projectDirFor(cwd) {
  const enc = path.resolve(cwd).replace(/[^A-Za-z0-9]/g, "-");
  const direct = path.join(PROJECTS_DIR, enc);
  if (fs.existsSync(direct)) return direct;
  try {
    const names = fs.readdirSync(PROJECTS_DIR);
    const hit =
      names.find((d) => d.toLowerCase() === enc.toLowerCase()) ||
      (enc.length > 200 ? names.find((d) => d.toLowerCase().startsWith(enc.slice(0, 200).toLowerCase())) : null);
    if (hit) return path.join(PROJECTS_DIR, hit);
  } catch {}
  return direct;
}

export function findLocalTranscripts(id) {
  const out = [];
  if (!isUuid(id)) return out;
  try {
    for (const d of fs.readdirSync(PROJECTS_DIR)) {
      const p = path.join(PROJECTS_DIR, d, `${id}.jsonl`);
      if (fs.existsSync(p)) out.push(p);
    }
  } catch {}
  return out;
}

// ------------------------------------------------- folders this PC owns
//
// A ~/.claude/projects folder belongs to this PC when its working folder exists
// here: its name decodes to a folder on this PC, or a conversation in it was written
// from one. With ~/.claude in a cloud folder, other PCs' folders appear here too; the
// engine reads them but never writes to, appends to, moves or retires anything in them.

const ownCache = new Map();

/** Encoded names (lower case) of the project folders known to be this PC's. */
export function knownOwnedNames(extraCwds = []) {
  const names = new Set();
  const add = (cwd) => { if (cwd && isDir(cwd)) names.add(encodeCwd(cwd)); };
  add(HOME);
  for (const f of Object.values(loadConfig()?.folders || {})) add(f);
  for (const c of extraCwds) add(c);
  for (const [d, v] of Object.entries(loadState().folderCache || {})) if (v?.folder && isDir(v.folder)) names.add(d.toLowerCase());
  return names;
}

// The working folder a projects folder name stands for, when that folder exists here.
// Claude Code names the folder after its working folder: every character that is not a
// letter or digit becomes "-". That is not reversible ("a b" and "a-b" give one name), so
// the folders on this PC are walked from the drive down, following every entry whose own
// name encodes to the next part. Windows short names (ALEXAN~1, written ALEXAN-1) are
// tried as well. Names over 200 characters are cut and hashed by Claude Code, and are
// never matched this way.
const decodeCache = new Map();
export function localDirForProjectName(name) {
  if (decodeCache.has(name)) return decodeCache.get(name);
  let root = null;
  let rest = "";
  if (name.length <= 200) {
    if (process.platform === "win32") {
      const m = name.match(/^([A-Za-z])--(.*)$/);
      if (m) {
        root = `${m[1].toUpperCase()}:\\`;
        rest = m[2];
      }
    } else if (name.startsWith("-")) {
      root = "/";
      rest = name.slice(1);
    }
  }
  const fold = process.platform === "linux" ? (s) => s : (s) => s.toLowerCase();
  let budget = 300; // folders read, at most
  const walk = (dir, r) => {
    if (!r) return dir;
    if (--budget < 0) return null;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
    const fr = fold(r);
    for (const e of entries) {
      const enc = fold(e.name.replace(/[^A-Za-z0-9]/g, "-"));
      if (!enc || (fr !== enc && !fr.startsWith(`${enc}-`))) continue;
      const p = path.join(dir, e.name);
      if (!e.isDirectory() && !(e.isSymbolicLink() && isDir(p))) continue;
      const hit = fr === enc ? p : walk(p, r.slice(enc.length + 1));
      if (hit) return hit;
    }
    const s = process.platform === "win32" ? r.match(/^([A-Za-z0-9]{1,6})-(\d{1,6})(?=-|$)/) : null;
    if (s && isDir(path.join(dir, `${s[1]}~${s[2]}`))) {
      const p = path.join(dir, `${s[1]}~${s[2]}`);
      const hit = r.length === s[0].length ? p : walk(p, r.slice(s[0].length + 1));
      if (hit) return hit;
    }
    return null;
  };
  const found = root && isDir(root) ? walk(root, rest) : null;
  decodeCache.set(name, found);
  return found;
}

export function ownsProjectDir(dir, known = knownOwnedNames()) {
  const name = path.basename(dir).toLowerCase();
  if (known.has(name)) return true;
  for (const n of known) if (n.length > 200 && name.startsWith(n.slice(0, 200))) return true;
  const k = path.resolve(dir).toLowerCase();
  if (!ownCache.has(k)) {
    // Its name stands for a folder that exists here (also when it only holds downloaded
    // conversations), or a conversation in it was written here.
    let owned = !!localDirForProjectName(path.basename(dir));
    if (!owned) {
      const cwd = ownCwdOf(dir);
      owned = !!cwd && isDir(cwd);
    }
    ownCache.set(k, owned);
  }
  return ownCache.get(k);
}

/** This PC's own copies of a conversation (other PCs' cloud-synced copies left out). */
export const ownedLocalTranscripts = (id, known = knownOwnedNames()) => findLocalTranscripts(id).filter((p) => ownsProjectDir(path.dirname(p), known));

export function resolveSession({ session, transcript, cwd }) {
  if (argText(transcript) && fs.existsSync(transcript)) {
    return { id: path.basename(transcript, ".jsonl"), transcript, guessed: false };
  }
  const id = argText(session) || process.env.CLAUDE_SYNC_SESSION_ID || process.env.CLAUDE_SESSION_ID;
  if (id) {
    const inDir = path.join(projectDirFor(cwd), `${id}.jsonl`);
    const p = fs.existsSync(inDir) ? inDir : ownedLocalTranscripts(id)[0] ?? findLocalTranscripts(id)[0];
    if (!p) throw new SyncError(`No local transcript found for session ${id}.`, "not-found");
    return { id, transcript: p, guessed: false };
  }
  // Last resort: the transcript in this folder written to most recently is the
  // conversation that is running right now.
  const dir = projectDirFor(cwd);
  let best = null;
  try {
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith(".jsonl")) continue;
      const st = fs.statSync(path.join(dir, f));
      if (!best || st.mtimeMs > best.mtimeMs) best = { f, mtimeMs: st.mtimeMs };
    }
  } catch {}
  if (!best) throw new SyncError(`No conversations found for ${cwd}.`, "not-found");
  return { id: best.f.replace(/\.jsonl$/, ""), transcript: path.join(dir, best.f), guessed: true };
}

// ------------------------------------------------------ transcript reading

const LINK_NOTE_HEAD = "<referenced-chats>\nThe user's message links to other conversations of theirs.";

export function textOf(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    if (content.some((c) => c?.type === "tool_result")) return null;
    // Not the app's note on the chats a message links to (the app's refs.ts NOTE_HEAD): it isn't what you typed.
    return content.filter((c) => c?.type === "text" && !String(c.text ?? "").startsWith(LINK_NOTE_HEAD)).map((c) => c.text).join("\n");
  }
  return null;
}

export function inspectTranscript(buf) {
  const info = { title: null, firstPrompt: null, prompts: 0, firstAt: null, lastAt: null, lines: 0, headless: false, version: null, cwd: null };
  let customTitle = null;
  let sawSdk = false;
  let sawInteractive = false;
  for (const line of eachLine(buf)) {
    info.lines++;
    let j;
    try { j = JSON.parse(line); } catch { continue; }
    if (j.timestamp) {
      info.firstAt ??= j.timestamp;
      info.lastAt = j.timestamp;
    }
    if (typeof j.version === "string") info.version = j.version;
    if (typeof j.cwd === "string") info.cwd = j.cwd;
    // Headless means it only ever ran through the Agent SDK or `claude -p` ("sdk-..."):
    // a conversation that ran in an interactive Claude Code at any point is not, whichever
    // came first (the same rule as the app's parser).
    if (typeof j.entrypoint === "string") {
      if (j.entrypoint.startsWith("sdk")) sawSdk = true;
      else sawInteractive = true;
    }
    if (j.type === "custom-title" && (j.customTitle || j.title)) customTitle = j.customTitle || j.title;
    else if (j.type === "ai-title" && j.aiTitle) info.title = j.aiTitle;
    else if (j.type === "summary" && j.summary && !info.title) info.title = j.summary;
    if (j.type === "user" && !j.isMeta && !j.isCompactSummary && !j.isSidechain) {
      const body = withoutNotes(textOf(j.message?.content))?.trimStart() ?? "";
      if (body && !body.startsWith("<") && !body.startsWith("Base directory for this skill")) {
        info.prompts++;
        info.firstPrompt ??= body.trim().replace(/\s+/g, " ").slice(0, 160);
      }
    }
  }
  info.title = customTitle || info.title || info.firstPrompt || "(untitled)";
  info.headless = sawSdk && !sawInteractive;
  return info;
}

// ------------------------------------------------------------ line merging
//
// A transcript is an append-only log of JSON lines. Syncing two copies means
// appending to each side the lines it lacks. A final line without a newline is
// still being written by Claude and is left for the next sync.

const NL = 10;
/** Text is made of at most about this much of a transcript at a time (whole lines; a longer line on its own). */
const TEXT_BYTES = 16 * 1024 * 1024;

// Buffer.indexOf and lastIndexOf take any position past 2 GB as 2 GB: past it they'd look in the
// wrong place (and a loop over lines would never end). So they look in a piece that starts there.
/** Where the next newline is, from `from` on, or -1. */
function nextNewline(buf, from) {
  for (let at = from; at < buf.length; at += PIECE) {
    const i = buf.subarray(at, at + PIECE).indexOf(NL);
    if (i !== -1) return at + i;
  }
  return -1;
}

/** Where the last newline before `before` is, or -1. */
function lastNewline(buf, before = buf.length) {
  for (let end = before; end > 0; end -= PIECE) {
    const start = Math.max(0, end - PIECE);
    const i = buf.subarray(start, end).lastIndexOf(NL);
    if (i !== -1) return start + i;
  }
  return -1;
}

/** Where each complete line with something in it starts and ends (its newline left out), from `from` on. */
function* lineSpans(buf, from = 0) {
  for (let start = from; start < buf.length; ) {
    const end = nextNewline(buf, start);
    if (end === -1) return; // an unfinished last line
    // (Nearly every line is a JSON object: only another one is looked at for being blank.)
    if (end > start && (buf[start] === 0x7b || buf.subarray(start, end).toString("utf8").trim())) yield [start, end];
    start = end + 1;
  }
}

/** Its complete lines as text, one after another, without ever holding them all. */
export function* eachLine(buf) {
  for (const [start, end] of lineSpans(buf)) yield buf.subarray(start, end).toString("utf8");
}

export const completeLines = (buf) => [...eachLine(buf)];

/** The same bytes without blank lines or an unfinished last one (the buffer itself when there are none). */
export function wholeLines(buf) {
  const pieces = [];
  let start = 0; // of the run being kept
  let at = 0;
  for (const [s, e] of lineSpans(buf)) {
    if (s !== at) {
      if (at > start) pieces.push(buf.subarray(start, at));
      start = s;
    }
    at = e + 1;
  }
  if (at > start) pieces.push(buf.subarray(start, at));
  return pieces.length === 1 ? pieces[0] : Buffer.concat(pieces);
}

// The top-level "uuid" of a transcript line, or null.
function lineUuid(line) {
  if (!line.includes('"uuid"')) return null;
  try {
    const j = JSON.parse(line);
    return typeof j?.uuid === "string" ? j.uuid : null;
  } catch {
    return null;
  }
}

/** How many bytes both begin with, in whole lines. */
function commonStart(a, b) {
  const max = Math.min(a.length, b.length);
  const step = 1024 * 1024;
  let at = 0;
  while (at < max && a.subarray(at, Math.min(at + step, max)).equals(b.subarray(at, Math.min(at + step, max)))) at = Math.min(at + step, max);
  const stop = Math.min(at + step, max);
  while (at < stop && a[at] === b[at]) at++;
  return lastNewline(a, at) + 1;
}

/**
 * The complete lines of `from` that `into` lacks, in order, as bytes (each without its
 * newline). Two copies nearly always begin the same, so only what follows is compared, by
 * hash: neither copy's lines are ever all held as text.
 */
export function missingLines(from, into) {
  const news = [];
  for (const [s, e] of lineSpans(from, into ? commonStart(from, into) : 0)) news.push(from.subarray(s, e));
  if (!news.length) return news;
  const lengths = new Set(news.map((l) => l.length));
  const have = new Set();
  if (into) for (const [s, e] of lineSpans(into)) if (lengths.has(e - s)) have.add(sha(into.subarray(s, e)));
  const left = [];
  for (const line of news) {
    const hash = sha(line);
    if (have.has(hash)) continue;
    have.add(hash); // the same line twice goes over once
    left.push({ line, id: lineUuid(line.toString("utf8")) });
  }
  // One entry can read differently in two copies (redacted under other rules, or allowed
  // on one PC only). An entry that is already there under its uuid is not added again.
  const wanted = new Set(left.map((l) => l.id).filter(Boolean));
  const seenIds = new Set();
  // One without a uuid is the same entry with its pictures or with their notes, whichever copy has which.
  const bare = new Map(left.filter((l) => !l.id && mayHaveLeftOut(l.line)).map((l) => [l, sha(withoutPictures(l.line))]));
  const seenBare = new Set();
  if (into && bare.size) for (const [s, e] of lineSpans(into)) {
    const line = into.subarray(s, e);
    if (mayHaveLeftOut(line)) seenBare.add(sha(withoutPictures(line)));
  }
  if (into && wanted.size) {
    for (const text of eachLine(into)) {
      // Only a line that names one of them is parsed (most of a long conversation doesn't).
      if (![...text.matchAll(/"uuid"\s*:\s*"([^"\\]+)"/g)].some((m) => wanted.has(m[1]))) continue;
      const id = lineUuid(text);
      if (id) seenIds.add(id);
    }
  }
  const out = [];
  for (const l of left) {
    const { line, id } = l;
    if (bare.has(l)) {
      if (seenBare.has(bare.get(l))) continue;
      seenBare.add(bare.get(l));
    }
    if (id) {
      if (seenIds.has(id)) continue;
      seenIds.add(id);
    }
    out.push(line);
  }
  return out;
}

/** Lines (bytes or text) as they go into a file: each with its newline. */
const NEWLINE = Buffer.from("\n");
const asLines = (lines) => lines.flatMap((l) => [typeof l === "string" ? Buffer.from(l, "utf8") : l, NEWLINE]);

export function withLinesAppended(buf, lines) {
  let base = buf ?? Buffer.alloc(0);
  if (base.length && base[base.length - 1] !== NL) base = base.subarray(0, lastNewline(base) + 1); // drop an unfinished line
  return lines.length ? Buffer.concat([base, ...asLines(lines)]) : base;
}

// ------------------------------------------------- pictures left out of the synced copy
//
// With "Leave pictures out" on, what goes up has a note where each picture or embedded document
// was. Only the copy for GitHub is changed, never this PC's own. An entry keeps its uuid, so every
// comparison (also an older engine's) knows it for the same one; one without a uuid is compared
// with its pictures taken out on both sides (missingLines), whatever this PC's setting is.

const NOTES = { image: "[Image left out of the synced copy]", document: "[Document left out of the synced copy]", other: "[Attachment left out of the synced copy]" };
const NOTE_TEXTS = new Set(Object.values(NOTES));
/** On an entry with notes in it: the start of each left out one's hash, so two different pictures never pass for one. */
const LEFT_OUT_MARK = "leftOutOfSync";
const MARK_BYTES = Buffer.from(`"${LEFT_OUT_MARK}":[`);
// (Quotes inside a message's text are escaped, so these only ever match an entry's own fields.)
const PICTURE_BYTES = ['"base64"', '"image_data"', '"blob"', '"mimeType"', '"data:'].map((s) => Buffer.from(s));
const DATA_URL = /^\s*data:(image\/[\w.+-]+|application\/pdf);base64,[A-Za-z0-9+/=\s]+$/;
const mayHavePictures = (line) => PICTURE_BYTES.some((b) => line.includes(b));
const mayHaveLeftOut = (line) => line.includes(MARK_BYTES) || mayHavePictures(line);

/** A message's text without the notes that stand for pictures (for titles). */
const withoutNotes = (text) => (typeof text === "string" && text.includes("left out of the synced copy]") ? [...NOTE_TEXTS].reduce((t, n) => t.replaceAll(n, ""), text) : text);

const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const filled = (v) => typeof v === "string" && v.length > 0;
const kindOf = (type, media) => (/^image/.test(media ?? "") || type === "image" ? "image" : type === "document" || type === "pdf" || /pdf/.test(media ?? "") ? "document" : "other");

/** A value with every picture and embedded document in it replaced (hashes gets one of each). The same object when there are none. */
function lean(v, hashes, inList = false) {
  if (Array.isArray(v)) {
    let out = v;
    v.forEach((x, i) => {
      const y = lean(x, hashes, true);
      if (y !== x) (out === v ? (out = [...v]) : out)[i] = y;
    });
    return out;
  }
  if (!isObject(v)) return v;
  // What Claude gave a tool is the call itself: never changed.
  if (v.type === "tool_use" || v.type === "server_tool_use" || v.type === "mcp_tool_use") return v;
  const gone = (data, kind) => {
    hashes.push(sha(data).slice(0, 16));
    return NOTES[kind];
  };
  const block = (data, kind) => ({ type: "text", text: gone(data, kind) });
  // A block of a message or of a tool's result.
  if (isObject(v.source) && v.source.type === "base64" && filled(v.source.data)) {
    const kind = kindOf(v.type, v.source.media_type);
    // (A document that is the content of something, not one of a list, has to stay a document.)
    return v.type === "document" && !inList ? { ...v, source: { type: "text", media_type: "text/plain", data: gone(v.source.data, kind) } } : block(v.source.data, kind);
  }
  // As an MCP server returns them.
  if ((v.type === "image" || v.type === "audio") && filled(v.data)) return block(v.data, kindOf(v.type, v.mimeType));
  if (v.type === "resource" && filled(v.resource?.blob)) return block(v.resource.blob, kindOf(null, v.resource.mimeType));
  // A file Claude read (its second copy in toolUseResult, or one you attached): a text file saying so.
  if ((v.type === "image" || v.type === "pdf") && filled(v.file?.base64)) {
    return { type: "text", file: { filePath: v.file.filePath ?? "", content: gone(v.file.base64, kindOf(v.type)), numLines: 1, startLine: 1, totalLines: 1 } };
  }
  let out = v;
  const change = () => (out === v ? (out = { ...v }) : out);
  if (isObject(v.image) && filled(v.image.image_data)) { // a notebook's output
    const note = gone(v.image.image_data, "image");
    delete change().image;
    out.text = filled(v.text) ? `${v.text}\n${note}` : note;
  }
  if (filled(v.base64)) {
    gone(v.base64, "other");
    change().base64 = "";
  }
  for (const [k, x] of Object.entries(out)) {
    // A whole picture as a data: URL (a command that printed one). Never a message's own words.
    const url = typeof x === "string" && k !== "text" && k !== "content" && k !== "thinking" && x.slice(0, 40).includes("data:") ? DATA_URL.exec(x) : null;
    const y = url ? gone(x, kindOf(null, url[1])) : lean(x, hashes);
    if (y !== x) change()[k] = y;
    if (url && out.isImage === true) out.isImage = false;
  }
  return out;
}

/** One transcript line without its pictures (the same bytes when it has none). */
function withoutPictures(line) {
  if (!mayHavePictures(line)) return line;
  let j;
  try { j = JSON.parse(line.toString("utf8")); } catch { return line; }
  if (!isObject(j)) return line;
  const hashes = [];
  try {
    const out = lean(j, hashes);
    return hashes.length ? Buffer.from(JSON.stringify({ ...out, [LEFT_OUT_MARK]: [...(Array.isArray(j[LEFT_OUT_MARK]) ? j[LEFT_OUT_MARK] : []), ...hashes] }), "utf8") : line;
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    return line; // (nested too deep to go through: it stays as it is)
  }
}

/** A transcript as it goes up with pictures left out (the buffer itself when it has none). */
export function leanJsonl(buf) {
  const pieces = [];
  let start = 0; // of the run that stays as it is
  for (const [s, e] of lineSpans(buf)) {
    const line = buf.subarray(s, e);
    const out = withoutPictures(line);
    if (out === line) continue;
    if (s > start) pieces.push(buf.subarray(start, s));
    pieces.push(out);
    start = e; // (its newline goes with what follows)
  }
  if (!pieces.length) return buf;
  if (start < buf.length) pieces.push(buf.subarray(start));
  return Buffer.concat(pieces);
}

/** A saved picture or PDF in a chat's own folder. */
const PICTURE_FILE = /\.(png|jpe?g|gif|webp|bmp|tiff?|heic|heif|avif|ico|pdf)$/i;

/** One of a chat's saved files with pictures left out. */
function leanFile(file, buf) {
  if (file.endsWith(".jsonl")) return leanJsonl(buf);
  if (!/\.(json|txt)$/i.test(file) || !mayHavePictures(buf)) return buf;
  // A tool's output saved as it came: a list of blocks.
  try {
    const hashes = [];
    const out = lean(JSON.parse(buf.toString("utf8")), hashes);
    return hashes.length ? Buffer.from(JSON.stringify(out), "utf8") : buf;
  } catch {
    return buf;
  }
}

/**
 * This PC's copy `into` with the pictures back in the entries that have only their notes, from
 * another copy here that still has them; null when it has nothing to give.
 */
function withPicturesFrom(into, from) {
  if (!into.includes(MARK_BYTES)) return null;
  const wanted = new Map(); // an entry with notes: where it is
  for (const [s, e] of lineSpans(into)) {
    const line = into.subarray(s, e);
    if (line.includes(MARK_BYTES)) wanted.set(lineUuid(line.toString("utf8")) ?? sha(line), [s, e]);
  }
  const back = [];
  for (const [s, e] of lineSpans(from)) {
    const line = from.subarray(s, e);
    if (!mayHavePictures(line) || line.includes(MARK_BYTES)) continue;
    const bare = withoutPictures(line);
    if (bare === line) continue;
    const key = lineUuid(line.toString("utf8")) ?? sha(bare);
    if (wanted.has(key)) back.push([...wanted.get(key), line]);
    wanted.delete(key);
  }
  if (!back.length) return null;
  const pieces = [];
  let at = 0;
  for (const [s, e, line] of back.sort((a, b) => a[0] - b[0])) {
    pieces.push(into.subarray(at, s), line);
    at = e;
  }
  return Buffer.concat([...pieces, into.subarray(at)]);
}

// ---------------------------------------------------------------- redaction

export const SECRET_PATTERNS = [
  ["GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/g],
  ["Anthropic key", /\bsk-ant-[A-Za-z0-9_-]{30,}/g],
  ["OpenAI key", /\bsk-(?:proj-)?[A-Za-z0-9_-]{40,}/g],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/g],
  ["Google OAuth client secret", /\bGOCSPX-[A-Za-z0-9_-]{20,}/g],
  ["Google refresh token", /\b1\/\/0[0-9A-Za-z_-]{40,}/g],
  ["AWS access key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ["Slack token", /\bxox[abprs]-[A-Za-z0-9-]{20,}/g],
  ["Stripe live key", /\b(?:sk|rk)_live_[0-9A-Za-z]{20,}/g],
  ["Telegram bot token", /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/g],
  ["PostHog personal key", /\bphx_[A-Za-z0-9]{30,}/g],
  ["Supabase secret key", /\bsb_secret_[A-Za-z0-9_-]{20,}/g],
  ["Supabase access token", /\bsbp_(?:v0_)?[A-Za-z0-9]{30,}/g],
  ["Brevo key", /\bx(?:keysib|smtpsib)-[A-Za-z0-9]{32,}(?:-[A-Za-z0-9]{8,})?/g],
  ["Figma token", /\bfig[dou]_[A-Za-z0-9_-]{30,}/g],
  ["Linear key", /\blin_(?:api|oauth)_[A-Za-z0-9]{30,}/g],
  ["npm token", /\bnpm_[A-Za-z0-9]{36}\b/g],
  ["Password in a URL", /\b[A-Za-z][A-Za-z0-9+.-]{1,20}:\/\/[^\s:@\/"'<>\\]{1,64}:[^\s@\/"'<>\\]{3,200}@(?=[A-Za-z0-9.-])/g],
  ["Private key", /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----[\s\S]{0,8000}?-----END (?:[A-Z]+ )*PRIVATE KEY-----/g],
  ["JWT", /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{20,}/g],
];
const ANY_SECRET = new RegExp(SECRET_PATTERNS.map(([, re]) => `(?:${re.source})`).join("|"));

export function redactString(str, ctx) {
  let out = str;
  for (const [kind, re] of SECRET_PATTERNS) {
    re.lastIndex = 0;
    out = out.replace(re, (m) => {
      const fp = sha(m).slice(0, 12);
      if (ctx.allow.has(fp)) return m;
      ctx.found.set(fp, kind);
      ctx.hits++;
      return `[REDACTED ${kind} ${fp}]`;
    });
  }
  return out;
}

// Walks a parsed JSONL entry and redacts string values, skipping base64 payloads
// (images, PDFs) so their data can never be corrupted.
function redactValue(v, ctx, key, parent) {
  if (typeof v === "string") {
    if (key === "data" && parent?.type === "base64") return v;
    return ANY_SECRET.test(v) ? redactString(v, ctx) : v;
  }
  if (Array.isArray(v)) return v.map((x) => redactValue(x, ctx, null, v));
  if (v && typeof v === "object") {
    const o = {};
    for (const [k, x] of Object.entries(v)) o[k] = redactValue(x, ctx, k, v);
    return o;
  }
  return v;
}

export function redactJsonl(raw, ctx) {
  const buf = ctx.lean ? leanJsonl(raw) : raw;
  const pieces = chunkAtLines(buf, TEXT_BYTES);
  let changed = false;
  for (let i = 0; i < pieces.length; i++) {
    const piece = redactLines(pieces[i], ctx);
    if (piece !== pieces[i]) changed = true;
    pieces[i] = piece;
  }
  return changed ? Buffer.concat(pieces) : buf;
}

function redactLines(buf, ctx) {
  const text = buf.toString("utf8");
  if (!ANY_SECRET.test(text)) return buf;
  const lines = text.split("\n");
  let changed = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || !ANY_SECRET.test(line)) continue;
    const before = ctx.hits;
    let replaced;
    try {
      replaced = JSON.stringify(redactValue(JSON.parse(line), ctx, null, null));
    } catch {
      replaced = redactString(line, ctx);
    }
    if (ctx.hits !== before) {
      lines[i] = replaced;
      changed = true;
    }
  }
  return changed ? Buffer.from(lines.join("\n"), "utf8") : buf;
}

export function redactFile(file, raw, ctx) {
  if (file.endsWith(".jsonl")) return redactJsonl(raw, ctx);
  const buf = ctx.lean ? leanFile(file, raw) : raw;
  if (!TEXT_FILE.test(file)) return buf;
  const text = buf.toString("utf8");
  if (!ANY_SECRET.test(text)) return buf;
  const out = redactString(text, ctx);
  return out === text ? buf : Buffer.from(out, "utf8");
}

/** leanToo: pictures are left out as well (what goes up, when this PC's setting says so). */
export const newRedactionCtx = (allow, leanToo = false) => ({ allow, found: new Map(), hits: 0, lean: leanToo });

export function redactionSummary(ctx) {
  if (!ctx.found.size) return null;
  const byKind = {};
  for (const kind of ctx.found.values()) byKind[kind] = (byKind[kind] || 0) + 1;
  return Object.entries(byKind).map(([k, n]) => `${n} × ${k}`).join(", ");
}

// ------------------------------------------------------------ repo access

export function ensureRepo() {
  const config = loadConfig();
  if (!config?.remote) throw new SyncError("Conversation sync is not set up on this PC.", "not-set-up");
  if (!fs.existsSync(path.join(REPO_DIR, ".git"))) {
    fs.mkdirSync(SYNC_DIR, { recursive: true });
    withLock(() => {
      if (fs.existsSync(path.join(REPO_DIR, ".git"))) return; // another process cloned it meanwhile
      // What an interrupted clone left behind is set aside, never mixed in.
      if (fs.existsSync(REPO_DIR)) fs.renameSync(REPO_DIR, uniquePath(`${REPO_DIR}.incomplete`));
      // A new PC downloads today's files, not every old version of them.
      const r = git(["-c", "core.longpaths=true", "clone", "--filter=blob:none", config.remote, REPO_DIR], { cwd: SYNC_DIR, timeout: 30 * 60_000 });
      if (!r.ok) throw new SyncError(`Could not clone ${config.remote}: ${r.err}`, "clone-failed");
    }, 30 * 60_000);
  }
  git(["config", "core.autocrlf", "false"], { quiet: true });
  git(["config", "core.safecrlf", "false"], { quiet: true });
  git(["config", "core.longpaths", "true"], { quiet: true }); // Windows: allow paths over 260 characters
  if (!git(["config", "user.email"], { quiet: true }).out) {
    const machine = machineName(config);
    git(["config", "user.email", `${machine.toLowerCase().replace(/[^a-z0-9]+/g, "-")}@conversation-sync.local`], { quiet: true });
    git(["config", "user.name", `Conversation sync (${machine})`], { quiet: true });
  }
  return config;
}

// Last contact with GitHub, kept in state.json for the app's status line.
function noteSyncResult({ ok, error, fetched, pushed }) {
  try {
    updateState((s) => {
      const now = new Date().toISOString();
      if (ok) {
        if (fetched) s.lastFetchAt = now;
        if (pushed) s.lastPushAt = now;
        s.lastOkAt = now;
        delete s.lastError;
        delete s.failingSince;
      } else {
        s.lastError = { at: now, message: stripLogin(error || "unknown error").split("\n")[0].slice(0, 300) };
        s.failingSince ??= now;
      }
    });
  } catch {}
}

// git's own lock files, left behind by a git process that was killed (a timeout, a
// shutdown in the middle of an upload). Only called while holding the repo lock, so no
// git command of this tool can be using them; a minute's age rules out anyone else.
const GIT_LOCK_STALE_MS = Number(process.env.CLAUDE_SYNC_GIT_LOCK_STALE_MS) || 60_000;
function clearStaleGitLocks() {
  const gitDir = path.join(REPO_DIR, ".git");
  const rels = ["index.lock", "HEAD.lock", "ORIG_HEAD.lock", "packed-refs.lock", "config.lock", "shallow.lock"];
  for (const sub of ["refs/heads", "refs/remotes/origin"]) {
    try {
      for (const f of fs.readdirSync(path.join(gitDir, sub))) if (f.endsWith(".lock")) rels.push(`${sub}/${f}`);
    } catch {}
  }
  for (const rel of rels) {
    const p = path.join(gitDir, rel);
    try {
      if (Date.now() - fs.statSync(p).mtimeMs < GIT_LOCK_STALE_MS) continue;
      fs.unlinkSync(p);
      log(`removed a stale git lock file: .git/${rel}`);
    } catch {}
  }
}

const currentBranch = () => git(["rev-parse", "--abbrev-ref", "HEAD"], { quiet: true }).out || "main";

// Another PC changed what this PC's unpushed commits change: both carried on one
// conversation at once, or a delete made offline met another PC's update. Rather than
// stopping for good, start again from GitHub's version and re-apply what only this PC
// knows: the lines of its own edit log and its deletes. The conversations those commits
// uploaded are marked as waiting, so the same sync uploads them again from ~/.claude.
export function recoverFromConflict(branch = currentBranch()) {
  const config = loadConfig() || {};
  const rel = toGitPath(path.relative(REPO_DIR, statePath(config)));
  const mine = git(["show", `HEAD:${rel}`], { quiet: true });
  const theirs = git(["show", `origin/${branch}:${rel}`], { quiet: true });
  const onGitHub = new Set(theirs.ok ? theirs.out.split("\n").filter((l) => l.trim()) : []);
  const unpushed = mine.ok ? mine.out.split("\n").filter((l) => l.trim() && !onGitHub.has(l)) : [];
  const dropped = git(["log", "--format=%s", `origin/${branch}..HEAD`], { quiet: true }).out.split("\n").filter(Boolean);
  // The conversations the set-aside commits uploaded, and where each one was uploaded from.
  const touched = new Map();
  for (const f of git(["-c", "core.quotepath=false", "log", "--name-only", "--format=", `origin/${branch}..HEAD`], { quiet: true }).out.split("\n")) {
    const [key, id] = f.trim().split("/");
    if (!key || !isProjectFolder(key) || !isUuid(id) || touched.has(id)) continue;
    const meta = git(["show", `HEAD:${key}/${id}/meta.json`], { quiet: true });
    let cwd = null;
    try { cwd = JSON.parse(meta.out).machines?.[machineName(config)]?.cwd ?? null; } catch {}
    touched.set(id, cwd);
  }
  // Rules edited here and on another PC at once: GitHub's version wins, this PC's is kept as a copy.
  const rulesRel = toGitPath(path.relative(REPO_DIR, RULES_PATH));
  const myRules = git(["show", `HEAD:${rulesRel}`], { quiet: true });
  const theirRules = git(["show", `origin/${branch}:${rulesRel}`], { quiet: true });
  if (myRules.ok && myRules.out !== theirRules.out) {
    const copy = path.join(SYNC_DIR, `rules-from-this-pc-${new Date().toISOString().replace(/[-:]/g, "").replace(/\..*$/, "")}.md`);
    try { fs.writeFileSync(copy, myRules.out); log(`shared rules were edited on two PCs at once; this PC's version is kept at ${copy}`); } catch {}
  }
  const reset = git(["reset", "--quiet", "--hard", `origin/${branch}`], { timeout: BIG_GIT_MS });
  if (!reset.ok) return { ok: false, err: reset.err };
  git(["clean", "-fdq"], { quiet: true });
  for (const [id, cwd] of touched) markPending(id, { cwd, reason: "conflict" });
  log(`conflict with GitHub resolved: started again from GitHub's version, setting aside ${dropped.length} unpushed commit(s) [${dropped.join("; ").slice(0, 300)}], re-applying ${unpushed.length} edit(s) and uploading ${touched.size} conversation(s) again`);
  if (!unpushed.length) return { ok: true, dropped };
  const p = statePath(config);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  let cur = "";
  try { cur = fs.readFileSync(p, "utf8"); } catch {}
  fs.writeFileSync(p, `${cur && !cur.endsWith("\n") ? `${cur}\n` : cur}${unpushed.join("\n")}\n`);
  const paths = [rel];
  for (const l of unpushed) {
    let op;
    try { op = JSON.parse(l); } catch { continue; }
    if (op?.field !== "deleted" || op.value !== true || !isUuid(op.session)) continue;
    const key = findSessionKey(op.session);
    if (!key) continue;
    fs.rmSync(path.join(REPO_DIR, key, op.session), { recursive: true, force: true });
    paths.push(toGitPath(path.join(key, op.session)));
  }
  const add = stagePaths(paths);
  if (!add.ok) return { ok: false, err: add.err };
  const c = git(["commit", "--quiet", "-m", `Edit: ${unpushed.length} edit(s) re-applied after a conflict (${machineName(config)})`]);
  if (!c.ok) return { ok: false, err: c.err };
  return { ok: true, dropped };
}

// The clone belongs to this tool, so anything uncommitted in it is left over from
// an interrupted run and can be discarded; unpushed commits are kept and replayed.
// The shared rules file is the one thing a person edits inside the clone. An edit there
// is committed before anything uncommitted is discarded, so it rides along with the
// rebase and goes up with the next push.
function commitSharedEdits() {
  if (!fs.existsSync(SHARED_DIR)) return;
  const st = git(["status", "--porcelain", "--", "_shared"], { quiet: true });
  if (!st.ok || !st.out.trim()) return;
  const add = git(["add", "-A", "--", "_shared"]);
  if (!add.ok) return;
  const c = git(["commit", "--quiet", "-m", `Rules: shared CLAUDE.md (${machineName(loadConfig() || {})})`]);
  if (c.ok) log("shared rules edited on this PC: committed, going up with the next upload");
}

// A PC taken off the workspace on another one (Settings > PCs & phones): _devices/removed/<pc>.json,
// with that PC's own id. From when it reads that, it neither downloads nor uploads, until it is
// asked to join again (rejoin). It is a PC's own engine that keeps to it: only GitHub can keep one out.
const REMOVED_MESSAGE = "This PC was removed from the workspace, so it no longer syncs. Settings > PCs & phones lets it sync again.";
let joiningAgain = false;
export function removedHere(config = loadConfig() || {}) {
  if (joiningAgain || !config.pcId) return null;
  const r = readJson(path.join(REPO_DIR, "_devices", "removed", `${pcSlug(config)}.json`), null);
  return r && r.pcId === config.pcId ? { by: typeof r.by === "string" ? r.by.slice(0, 80) : null, at: typeof r.at === "string" ? r.at : null } : null;
}
function stopRemoved() {
  if (!removedHere()) return null;
  noteSyncResult({ ok: false, error: REMOVED_MESSAGE });
  return { ok: false, code: "removed", err: REMOVED_MESSAGE };
}

/** This PC takes part again after it was removed: you said so on it. */
export function rejoin() {
  ensureRepo();
  return withLock(() => {
    const config = loadConfig() || {};
    joiningAgain = true;
    try {
      const rf = refreshRepo();
      if (!rf.ok) return rf;
      const p = path.join(REPO_DIR, "_devices", "removed", `${pcSlug(config)}.json`);
      const rels = [writeDevice(config)];
      if (there(p)) {
        fs.rmSync(p, { force: true });
        rels.push(path.relative(REPO_DIR, p));
      }
      return commitAndPush(`Devices: ${machineName(config)} syncs again`, rels, { redo: true });
    } finally {
      joiningAgain = false;
    }
  });
}

/** What Settings shows: this PC's file name, whether it was removed, and when each PC joined or was last here. */
export function devicesStatus() {
  const config = loadConfig() || {};
  return { ok: true, slug: pcSlug(config), removed: removedHere(config), devices: readDevices().map((d) => ({ slug: d.slug, name: d.name, pcId: d.pcId ?? null, lastSeenAt: d.lastSeenAt ?? null, person: d.person ?? null })) };
}

export function refreshRepo() {
  const stopped = stopRemoved();
  if (stopped) return stopped;
  const r = refreshNow();
  return (r.ok && stopRemoved()) || r;
}
function refreshNow() {
  sleep(Number(process.env.CLAUDE_SYNC_TEST_FETCH_DELAY_MS) || 0); // tests only: a slow download
  clearStaleGitLocks();
  git(["rebase", "--abort"], { quiet: true });
  commitSharedEdits();
  const clean = git(["reset", "--quiet", "--hard", "HEAD"], { timeout: BIG_GIT_MS });
  if (!clean.ok) {
    noteSyncResult({ ok: false, error: clean.err });
    return { ok: false, err: `the sync folder is busy: ${clean.err}`, code: "git-busy" };
  }
  git(["clean", "-fdq"], { quiet: true });
  const f = git(["fetch", "--quiet", "origin"], { timeout: BIG_GIT_MS });
  if (!f.ok) {
    noteSyncResult({ ok: false, error: f.err });
    return { ok: false, err: f.err, ...(isAuthError(f.err) ? { code: "auth" } : {}) };
  }
  const branch = currentBranch();
  if (!git(["rev-parse", "--verify", "--quiet", `origin/${branch}`], { quiet: true }).ok) {
    noteSyncResult({ ok: true, fetched: true });
    return { ok: true, branch };
  }
  const r = git(["rebase", "--quiet", `origin/${branch}`], { timeout: BIG_GIT_MS });
  if (!r.ok && r.timedOut) {
    // Too slow (big chats still downloading) is not a conflict: nothing is set aside, the next sync tries again.
    git(["rebase", "--abort"], { quiet: true, timeout: BIG_GIT_MS });
    const err = "downloading from GitHub took too long; the next sync tries again";
    noteSyncResult({ ok: false, error: err });
    return { ok: false, err };
  }
  if (!r.ok) {
    git(["rebase", "--abort"], { quiet: true });
    const rec = recoverFromConflict(branch);
    if (!rec.ok) {
      noteSyncResult({ ok: false, error: rec.err || r.err });
      return { ok: false, err: rec.err || r.err };
    }
    noteSyncResult({ ok: true, fetched: true });
    return { ok: true, branch, recovered: true, dropped: rec.dropped };
  }
  noteSyncResult({ ok: true, fetched: true });
  return { ok: true, branch };
}

/**
 * A big transcript's parts, joined; null when it isn't kept in parts. Its list of parts
 * unreadable, the part files there are joined in order, so lines only GitHub has are never
 * taken for gone.
 */
function readRemoteParts(dir) {
  const manifest = readJson(path.join(dir, PARTS_FILE), null);
  let names;
  if (Array.isArray(manifest?.parts)) {
    names = manifest.parts.map((p) => String(p?.file ?? ""));
    const bad = names.find((n) => !PART_FILE.test(n));
    if (bad !== undefined) throw new Error(`a part of ${path.basename(dir)} has a name it can't have: ${bad}`);
  }
  // A part it lists that isn't there: the parts that are, in order, as for a list that can't be read.
  if (names && names.some((n) => !fs.existsSync(path.join(dir, n)))) {
    log(`a part ${path.basename(dir)}'s list names isn't there; joining the parts that are`);
    names = null;
  }
  if (!names) {
    let entries = [];
    try {
      entries = fs.readdirSync(dir);
    } catch {}
    names = entries.filter((n) => PART_FILE.test(n)).sort();
    if (!names.length) return null;
    if (!manifest) log(`the parts list of ${path.basename(dir)} can't be read; joining its ${names.length} parts in order`);
  }
  const bufs = names.map((n) => fs.readFileSync(path.join(dir, n)));
  if (names.length === manifest?.parts?.length) manifest.parts.forEach((p, i) => {
    if (p?.sha256 && sha(bufs[i]) !== p.sha256) log(`part ${names[i]} of ${path.basename(dir)} isn't what its list says; using it as it is`);
  });
  return Buffer.concat(bufs);
}

/**
 * The conversation as GitHub has it: one file, or its parts. Kept in parts with an older
 * engine's single file beside them (written by a PC not yet updated), it is both together.
 */
export function readRemoteTranscript(dir) {
  const plain = path.join(dir, "transcript.jsonl");
  const gz = path.join(dir, "transcript.jsonl.gz");
  const single = fs.existsSync(plain) ? readBig(plain) : fs.existsSync(gz) ? zlib.gunzipSync(fs.readFileSync(gz)) : null;
  const parts = readRemoteParts(dir);
  if (!parts) return single;
  if (!single) return parts;
  const extra = missingLines(single, parts);
  return extra.length ? withLinesAppended(parts, extra) : parts;
}

/** Whole lines, in runs of at most max bytes (a single longer line is a run of its own). */
export function chunkAtLines(buf, max) {
  const out = [];
  let start = 0;
  while (start < buf.length) {
    let end = Math.min(start + max, buf.length);
    if (end < buf.length) {
      const nl = lastNewline(buf.subarray(start, end));
      end = nl !== -1 ? start + nl + 1 : nextNewline(buf, end) + 1 || buf.length;
    }
    out.push(buf.subarray(start, end));
    start = end;
  }
  return out;
}

/**
 * How a transcript goes into the repo: as one file up to GZIP_OVER_BYTES, in parts above it.
 * A part GitHub already has (the same lines) is left as it is, so a growing conversation only
 * uploads its newest part. tooBig: a file that would still be over GitHub's limit (one line
 * that big), with its size.
 */
export function planRemoteTranscript(dir, buf) {
  if (buf.length <= GZIP_OVER_BYTES) {
    return { write: [["transcript.jsonl", buf]], keep: ["transcript.jsonl"], tooBig: buf.length > SKIP_FILE_OVER_BYTES ? buf.length : null, whole: true };
  }
  const before = readJson(path.join(dir, PARTS_FILE), null);
  const had = Array.isArray(before?.parts) ? before.parts : [];
  const write = [];
  const parts = [];
  let tooBig = null;
  chunkAtLines(buf, PART_BYTES).forEach((chunk, i) => {
    const file = partName(i);
    const hash = sha(chunk);
    parts.push({ file, bytes: chunk.length, sha256: hash });
    if (had[i]?.file === file && had[i]?.sha256 === hash && sizeOf(path.join(dir, file)) === chunk.length) return;
    if (chunk.length > SKIP_FILE_OVER_BYTES) tooBig = Math.max(tooBig ?? 0, chunk.length);
    write.push([file, chunk]);
  });
  const manifest = { version: 1, bytes: buf.length, sha256: sha(buf), parts };
  write.push([PARTS_FILE, Buffer.from(JSON.stringify(manifest, null, 2) + "\n")]);
  return { write, keep: [PARTS_FILE, ...parts.map((p) => p.file)], tooBig };
}

/** Writes what the plan says, and takes away the transcript files it no longer has. */
export function writeRemoteTranscript(dir, buf, plan = planRemoteTranscript(dir, buf)) {
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, data] of plan.write) fs.writeFileSync(path.join(dir, name), data);
  const keep = new Set(plan.keep);
  for (const name of fs.readdirSync(dir)) {
    if (/^transcript(\.jsonl(\.gz)?|\.parts\.json|\.\d{3}\.jsonl)$/.test(name) && !keep.has(name)) fs.unlinkSync(path.join(dir, name));
  }
}

export function listFiles(root) {
  const out = [];
  const walk = (d) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) out.push(p);
    }
  };
  walk(root);
  return out;
}

// A session's own folder holds subagent transcripts (.jsonl, append-only like the
// conversation itself) and saved tool outputs (written once). Neither direction ever
// replaces a file: logs are merged line by line, and any other file is only added
// when the other side does not have it yet.

function writeNew(dst, buf) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  const tmp = `${dst}.${process.pid}.tmp`;
  writeBig(tmp, buf);
  fs.renameSync(tmp, dst);
}

// A writer which opened the transcript before rename still writes to the old
// file. Keep that file itself as the backup. The number in its name is the
// byte offset up to which we have accounted for it, even across restarts.
const replacedDir = (id) => path.join(BACKUP_DIR, "replaced", id.toLowerCase());

function pendingTails(id) {
  const pending = [];
  if (!isUuid(id)) return pending;
  const dir = replacedDir(id);
  if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return pending;
  for (const name of fs.readdirSync(dir)) {
    const m = /^([1-9]\d*)\.([a-f0-9-]{36})\.jsonl$/.exec(name);
    if (!m || !isUuid(m[2])) continue;
    const file = path.join(dir, name);
    const start = Number(m[1]);
    const st = fs.lstatSync(file, { throwIfNoEntry: false });
    if (st?.isFile() && st.size > start) pending.push({ file, start });
  }
  return pending;
}

// A backup that can't be inspected shouldn't stop the entire batch here.
// Let pullOne report the problem for this chat under its usual error handler.
function hasPendingTail(id) {
  try { return pendingTails(id).length > 0; } catch { return true; }
}

function collectTail(dst, { file, start }, wait = false) {
  let tail = readFrom(file, start);
  // The writer may finish after the first fstat, even when our snapshot
  // ended neatly on a newline. Check again after the swap in all cases.
  for (let i = 0; wait && i < 20; i++) {
    sleep(25);
    if ((!tail.length || tail[tail.length - 1] === NL) && fs.statSync(file).size === start + tail.length) break;
    tail = readFrom(file, start);
  }
  const end = lastNewline(tail) + 1;
  if (!end) return 0;
  const current = readBig(dst);
  if (current.length && current[current.length - 1] !== NL) return 0;
  let extra = missingLines(tail.subarray(0, end), current);
  let expectedSize = current.length;
  // A writer may already be appending to the replacement while we scan it.
  // Reconcile just that growth, so even a large chat can catch up. Keep the
  // checkpoint unchanged on truncation, a partial line or continued churn.
  for (let attempt = 0; !appendLines(dst, extra, { expectedSize }); attempt++) {
    if (attempt >= 20) return 0;
    const growth = readFrom(dst, expectedSize);
    if (!growth.length || growth[growth.length - 1] !== NL) return 0;
    extra = missingLines(Buffer.concat(asLines(extra)), growth);
    expectedSize += growth.length;
  }
  // Advance only after appending complete lines. If interrupted here the
  // next pass checks the same bytes against the chat and cannot double them.
  const next = path.basename(file).replace(/^\d+/, String(start + end));
  fs.renameSync(file, path.join(path.dirname(file), next));
  return extra.length;
}

/** Never rewrite an unfinished or changed transcript. If the original
 * cannot be kept by hard link, leave both copies in place for a later pull. */
function replaceCopy(dst, buf, was) {
  if (was[was.length - 1] !== NL) return false; // (a line still being written)
  const tmp = `${dst}.${process.pid}.tmp`;
  const dir = replacedDir(path.basename(dst, ".jsonl"));
  const old = path.join(dir, `${was.length}.${crypto.randomUUID()}.jsonl`);
  let linked = false;
  try {
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.lstatSync(dir).isDirectory() || !fs.lstatSync(dst).isFile()) return false;
    writeBig(tmp, buf);
    fs.linkSync(dst, old);
    linked = true;
    if (fs.statSync(old).size !== was.length) throw new Error("it was added to meanwhile");
    fs.renameSync(tmp, dst);
  } catch (e) {
    for (const p of linked ? [tmp, old] : [tmp]) try { fs.rmSync(p, { force: true }); } catch {}
    log(`left ${dst} as it is for now: ${e.message}`);
    return false;
  }
  collectTail(dst, { file: old, start: was.length }, true);
  return true;
}

function appendLines(dst, lines, { expectedSize } = {}) {
  if (!lines.length) return true;
  const fd = fs.openSync(dst, "r");
  let open = false; // its last line has no newline yet
  try {
    const { size } = fs.fstatSync(fd);
    // A new message may itself be the one we are about to replay.
    if (expectedSize !== undefined && size !== expectedSize) return false;
    const last = Buffer.alloc(1);
    open = size > 0 && fs.readSync(fd, last, 0, 1, size - 1) === 1 && last[0] !== NL;
    if (expectedSize !== undefined && open) return false;
  } finally {
    fs.closeSync(fd);
  }
  // In one write each (up to a few MB), so a stop half way never leaves part of a line behind the others.
  let batch = open ? [NEWLINE] : [];
  let bytes = 0;
  for (const piece of asLines(lines)) {
    batch.push(piece);
    bytes += piece.length;
    if (bytes >= TEXT_BYTES && piece === NEWLINE) {
      fs.appendFileSync(dst, Buffer.concat(batch));
      batch = [];
      bytes = 0;
    }
  }
  if (batch.length) fs.appendFileSync(dst, Buffer.concat(batch));
  return true;
}

// Local session folder -> repo, redacting on the way. Returns changed files.
export function pushFiles(from, to, ctx, dryRun) {
  const changed = [];
  for (const src of listFiles(from)) {
    if (fs.statSync(src).size > SKIP_FILE_OVER_BYTES) continue;
    const rel = path.relative(from, src);
    if (ctx.lean && PICTURE_FILE.test(rel)) continue;
    const buf = redactFile(src, fs.readFileSync(src), ctx);
    const dst = path.join(to, rel);
    if (!fs.existsSync(dst)) {
      changed.push(rel);
      if (!dryRun) writeNew(dst, buf);
      continue;
    }
    if (!rel.endsWith(".jsonl")) continue; // already uploaded once; never overwritten
    const remote = fs.readFileSync(dst);
    const missing = missingLines(buf, remote);
    if (!missing.length) continue;
    changed.push(rel);
    if (!dryRun) fs.writeFileSync(dst, withLinesAppended(remote, missing));
  }
  return changed;
}

// Repo -> local session folder. Adds files and appends missing log lines; never
// replaces or deletes a local file, so nothing this PC has not uploaded yet is lost
// and its own unredacted text stays as it is.
export function pullFiles(from, to, allow = new Set()) {
  for (const src of listFiles(from)) {
    const dst = path.join(to, path.relative(from, src));
    const buf = fs.readFileSync(src);
    if (!fs.existsSync(dst)) {
      writeNew(dst, src.endsWith(".jsonl") ? wholeLines(buf) : buf);
      continue;
    }
    if (!dst.endsWith(".jsonl")) continue;
    appendLines(dst, missingLines(buf, redactJsonl(fs.readFileSync(dst), newRedactionCtx(allow))));
  }
}

// Pushes HEAD, replaying it on top of whatever another PC pushed first. When that
// replay hit a conflict, refreshRepo started again from GitHub's version: edit-log
// commits were re-applied (so pushing again is right), but an upload's own commit was
// set aside, and with redo the caller is told so it can merge again.
function pushHead({ redo = false } = {}) {
  // The repository was made public after setup (the app checks, and leaves this marker until it's
  // private again): nothing goes up, from the app or from Claude Code in a terminal.
  if (fs.existsSync(path.join(SYNC_DIR, "repo-public.json"))) {
    noteSyncResult({ ok: false, error: PUBLIC_REPO_MESSAGE });
    return { ok: false, code: "public-repo", err: PUBLIC_REPO_MESSAGE };
  }
  const stopped = stopRemoved();
  if (stopped) return stopped;
  let lastErr = "";
  for (let attempt = 0; attempt < 4; attempt++) {
    const p = pushSteps();
    if (p.ok) {
      noteSyncResult({ ok: true, pushed: true });
      return { ok: true };
    }
    lastErr = p.err;
    if (isAuthError(p.err)) {
      noteSyncResult({ ok: false, error: p.err });
      return { ok: false, code: "auth", err: p.err }; // trying again won't change GitHub's mind
    }
    if (p.timedOut || p.paused) {
      // Straight on would keep every other sync waiting: what arrived stays, the rest goes next time.
      const err = p.paused ? "a big conversation is still going up; the next sync carries on from there" : "uploading to GitHub took too long; the next sync carries on from there";
      noteSyncResult({ ok: false, error: err });
      return { ok: false, err };
    }
    const rf = refreshRepo();
    if (!rf.ok) return { ok: false, err: rf.err || p.err, ...(rf.code === "auth" ? { code: "auth" } : {}) };
    if (rf.recovered && redo) return { ok: false, recovered: true, err: "another PC changed it at the same time" };
  }
  noteSyncResult({ ok: false, error: lastErr });
  return { ok: false, err: `push kept being rejected: ${lastErr}` };
}

/** Pushes HEAD: first up to each step of a big upload, one push each, so every step that arrives is kept. */
function pushSteps() {
  const branch = currentBranch();
  const since = Date.now();
  let ahead = git(["log", "--reverse", "--format=%H %s", `origin/${branch}..HEAD`], { quiet: true });
  if (!ahead.ok) ahead = git(["log", "--reverse", "--format=%H %s", "HEAD"], { quiet: true }); // nothing on GitHub yet
  for (const l of ahead.ok ? ahead.out.split("\n") : []) {
    if (!STEP_COMMIT.test(l)) continue;
    if (Date.now() - since > STEPS_MS) return { ok: false, paused: true, err: "" };
    const p = git(["push", "--quiet", "origin", `${l.split(" ")[0]}:refs/heads/${branch}`], { timeout: 20 * 60_000 });
    if (!p.ok) return p;
  }
  return git(["push", "--quiet", "origin", "HEAD"], { timeout: 20 * 60_000 });
}

/**
 * Commits all but the last of these files (written already, in the order they should arrive) in
 * steps of about STEP_BYTES. The last, and whatever says the upload is complete (the list of
 * parts, meta.json), is left to the upload's own commit: until that arrives, other PCs read the
 * conversation as it was, or, when it's new, don't list it.
 */
function commitSteps(message, files) {
  let step = 0;
  let batch = [];
  let bytes = 0;
  for (const f of files.slice(0, -1)) {
    batch.push(f);
    bytes += Math.max(0, sizeOf(f));
    if (bytes < STEP_BYTES) continue;
    for (const paths of pathBatches(batch.map((p) => toGitPath(path.relative(REPO_DIR, p))))) {
      const add = git(["add", "--", ...paths], { timeout: BIG_GIT_MS });
      // (One this PC's own git settings ignore, *.log say, is left out, as the upload's own commit leaves it out.)
      if (!add.ok && !/ignored by one of your/.test(add.err)) return { ok: false, err: `git add failed: ${add.err}` };
    }
    // (Steps an upload cut off earlier committed already leave nothing to commit here.)
    if (git(["diff", "--cached", "--quiet"], { quiet: true }).code === 1) {
      const c = git(["commit", "--quiet", "-m", `${message} [step ${++step}]`], { timeout: BIG_GIT_MS });
      if (!c.ok) return { ok: false, err: `git commit failed: ${c.err}` };
    }
    batch = [];
    bytes = 0;
  }
  return { ok: true, steps: step };
}

/** Unpushed commits in the working copy. */
export function aheadCount() {
  const a = git(["rev-list", "--count", `origin/${currentBranch()}..HEAD`], { quiet: true });
  return a.ok ? Number(a.out) || 0 : 0;
}

/**
 * Stages paths, commits and pushes. Every git step is checked: a stale git lock or
 * any other failure is reported, never mistaken for "nothing to upload".
 * hold: commit only; the caller pushes a batch of commits at once (uploadMany).
 */
export function commitAndPush(message, paths, { redo = false, hold = false } = {}) {
  const add = stagePaths([...paths, ...sharedPaths()]);
  if (!add.ok) return { ok: false, err: `git add failed: ${add.err}`, code: "git-error" };
  const d = git(["diff", "--cached", "--quiet"], { quiet: true });
  if (d.code !== 0 && d.code !== 1) return { ok: false, err: `git diff failed: ${d.err}`, code: "git-error" };
  if (d.code === 0) {
    // Nothing new to commit, but an earlier commit may still be waiting to go up.
    if (hold || !aheadCount()) return { ok: true, nothing: true };
    const p = pushHead({ redo });
    return p.ok ? { ok: true, nothing: true } : { ok: false, err: p.err, ...(p.code ? { code: p.code } : {}), committed: !p.recovered, recovered: !!p.recovered };
  }
  const c = git(["commit", "--quiet", "-m", message], { timeout: BIG_GIT_MS });
  if (!c.ok) return { ok: false, err: `git commit failed: ${c.err}`, code: "git-error" };
  if (hold) return { ok: true, held: true };
  const p = pushHead({ redo });
  return p.ok ? { ok: true } : { ok: false, err: p.err, ...(p.code ? { code: p.code } : {}), committed: !p.recovered, recovered: !!p.recovered };
}

export function findSessionKey(id) {
  try {
    for (const d of fs.readdirSync(REPO_DIR, { withFileTypes: true })) {
      if (!d.isDirectory() || !isProjectFolder(d.name)) continue;
      if (fs.existsSync(path.join(REPO_DIR, d.name, id, "meta.json"))) return d.name;
    }
  } catch {}
  return null;
}

/** Every folder of a conversation in the working copy, also one whose upload never finished (no meta.json yet). */
function repoFoldersOf(id) {
  const out = [];
  try {
    for (const d of fs.readdirSync(REPO_DIR, { withFileTypes: true })) if (d.isDirectory() && isProjectFolder(d.name) && fs.existsSync(path.join(REPO_DIR, d.name, id))) out.push(path.join(d.name, id));
  } catch {}
  return out;
}

// ------------------------------------------------- conversations in the repo

// "PC|working folder" pairs a conversation was uploaded from, from its meta.json.
const placesOf = (meta) => Object.entries(meta.machines || {}).map(([pc, v]) => `${pc}|${String(v?.cwd ?? "").toLowerCase()}`);

/**
 * Every conversation in the working copy, from every PC, with its version 3 project
 * id. A conversation uploaded without a git remote (older engines, or a folder that
 * was not a repository yet) joins a repository only when another conversation
 * uploaded from the same PC and the same working folder names that repository. A
 * folder name alone proves nothing: two repositories can share one.
 */
export function listRemoteSessions() {
  const out = [];
  let keys = [];
  try { keys = fs.readdirSync(REPO_DIR, { withFileTypes: true }); } catch { return out; }
  const placeRemote = new Map(); // "PC|cwd" -> { remote, at } of the newest conversation there that has one
  for (const d of keys) {
    if (!d.isDirectory() || !isProjectFolder(d.name)) continue;
    const kdir = path.join(REPO_DIR, d.name);
    let ids = [];
    try { ids = fs.readdirSync(kdir); } catch { continue; }
    for (const id of ids) {
      if (!isUuid(id)) continue;
      const meta = readJson(path.join(kdir, id, "meta.json"), null);
      if (!meta || meta.sessionId !== id) continue;
      const remote = normaliseRemote(meta.gitRemote);
      if (remote) {
        const at = String(meta.updatedAt ?? "");
        for (const p of placesOf(meta)) {
          const cur = placeRemote.get(p);
          if (!cur || at > cur.at || (at === cur.at && remote < cur.remote)) placeRemote.set(p, { remote, at });
        }
      }
      out.push({ ...meta, key: d.name, dir: path.join(kdir, id) });
    }
  }
  for (const s of out) {
    s.projectId = normaliseRemote(s.gitRemote) ?? placesOf(s).map((p) => placeRemote.get(p)?.remote).filter(Boolean).sort()[0] ?? `folder:${s.key}`;
    s.projectLabel = projectLabel(s.projectId);
    const named = s.projectId === "folder:_root" || s.projectId.startsWith("folder:x-") ? rootFolderOf(s) : null;
    if (named && (s.projectId === "folder:_root" || s.projectId === `folder:${named.key}`)) {
      s.projectId = `folder:${named.key}`;
      s.projectLabel = named.name;
    }
  }
  return out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

/** The conversations that belong with a folder: everything with its project id (its repository, or its folder outside git). */
export function remoteSessions(project) {
  const want = projectIdOf(project.remote, project.key);
  return listRemoteSessions().filter((s) => s.projectId === want);
}

// ------------------------------------------------------------ device registry
//
// _devices/<pc>.json says which engine, app and Claude Code each PC runs and
// when it last synced. It only changes as part of a commit that is being made
// anyway, or when this PC's versions change.

/**
 * This PC's file name in _devices and _state. Two PCs whose names only differ in case
 * or punctuation ("Laptop", "laptop") would share one; the second PC to arrive then
 * gets its own, and keeps it (saved in config.json).
 */
export function pcSlug(config) {
  if (config?.slug) return config.slug;
  // Read again from disk: another sync on this PC may have settled it a moment ago.
  const saved = loadConfig() || {};
  if (saved.slug) {
    if (config) config.slug = saved.slug;
    return saved.slug;
  }
  const base = deviceSlug(machineName(config));
  let pcId = saved.pcId ?? config?.pcId;
  if (!pcId) {
    pcId = crypto.randomUUID();
    try { saveConfig({ pcId }); } catch {}
  }
  if (config) config.pcId = pcId;
  const taken = readJson(path.join(REPO_DIR, "_devices", `${base}.json`), null);
  // Its own file: the same id, or (written before ids existed, or with a lost config) the same PC and name.
  const mine = !taken || taken.pcId === pcId || (taken.hostname === os.hostname() && taken.name === machineName(config));
  const slug = mine ? base : `${base}-${pcId.slice(0, 6)}`;
  if (!mine) log(`another PC already uses the name "${base}" in the sync repo; this PC is "${slug}"`);
  // Only remembered once the repo has been read, so a PC that has not cloned yet decides later.
  if (fs.existsSync(path.join(REPO_DIR, ".git"))) {
    try { saveConfig({ slug }); } catch {}
    if (config) config.slug = slug;
  }
  return slug;
}

export const devicePath = (config) => path.join(REPO_DIR, "_devices", `${pcSlug(config)}.json`);

export function readDevices() {
  const dir = path.join(REPO_DIR, "_devices");
  const out = [];
  try {
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith(".json")) continue;
      const d = readJson(path.join(dir, f), null);
      if (d?.name) out.push({ ...d, slug: f.replace(/\.json$/, "") });
    }
  } catch {}
  return out;
}

function deviceRecord(config, patch = {}) {
  const prev = readJson(devicePath(config), {});
  const st = loadState();
  return {
    name: machineName(config),
    pcId: config.pcId ?? prev.pcId ?? null,
    engine: ENGINE_VERSION,
    app: config.appVersion ?? prev.app ?? null,
    claudeCode: patch.claudeCode ?? st.claudeCodeVersion ?? prev.claudeCode ?? null,
    platform: process.platform,
    hostname: os.hostname(),
    lastPushAt: patch.lastPushAt ?? prev.lastPushAt ?? null,
    lastPullAt: st.lastPullAt ?? prev.lastPullAt ?? null,
    lastSeenAt: new Date().toISOString(),
    // Whose PC it is, in a workspace shared by a team.
    ...(isUuid(config.person ?? prev.person) ? { person: config.person ?? prev.person } : {}),
  };
}

/** Writes this PC's device file into the working copy; returns its repo-relative path. */
export function writeDevice(config, patch = {}) {
  const p = devicePath(config);
  writeJson(p, deviceRecord(config, patch));
  // (A conflict can have set aside the commit that added this person: put back, it goes up with this one.)
  if (myPersonMissing(config)) writeJson(personPath(config.person), { id: config.person, name: config.personName, color: config.personColor });
  return path.relative(REPO_DIR, p);
}

/** Whether this PC's device file is missing or names other versions than it runs now. */
export function deviceOutOfDate(config) {
  const prev = readJson(devicePath(config), null);
  if (!prev) return true;
  return prev.engine !== ENGINE_VERSION || (!!config.appVersion && prev.app !== config.appVersion) || prev.name !== machineName(config) || (!!config.person && prev.person !== config.person) || myPersonMissing(config);
}

// ---------------------------------------------------------------- people
//
// A workspace can be a team's: _shared/team.json says so, and _shared/people/<id>.json is each
// person (their name and colour). Which person a PC belongs to is in its config.json and in its
// own _devices file, so one person's PCs all go by one name.

export const TEAM_PATH = path.join(SHARED_DIR, "team.json");
export const PEOPLE_DIR = path.join(SHARED_DIR, "people");
const personPath = (id) => path.join(PEOPLE_DIR, `${id}.json`);
const PERSON_COLORS = ["blue", "purple", "orange", "green", "red", "teal", "yellow", "grey"];
const cleanName = (v) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40) : "");
const myPersonMissing = (config) => isUuid(config?.person) && !!cleanName(config.personName) && !fs.existsSync(personPath(config.person));

export function readPeople() {
  const out = [];
  let files = [];
  try { files = fs.readdirSync(PEOPLE_DIR); } catch {}
  for (const f of files) {
    const id = f.endsWith(".json") ? f.slice(0, -5) : null;
    if (!isUuid(id)) continue;
    const p = readJson(path.join(PEOPLE_DIR, f), null);
    const name = cleanName(p?.name);
    if (p?.id === id && name) out.push({ id, name, color: PERSON_COLORS.includes(p.color) ? p.color : "grey" });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export const isTeam = () => readJson(TEAM_PATH, null)?.team === true;

/** The workspace's people, whether it is a team's, and who this PC belongs to. */
export function teamStatus() {
  const person = loadConfig()?.person ?? null;
  return { ok: true, team: isTeam(), people: readPeople(), me: isUuid(person) ? person : null };
}

/**
 * Changes who uses the workspace. team: true or false. me: the id of someone already in it (this
 * PC is theirs too). name: a new person's name, or with rename the new name of this PC's person.
 */
export function setTeam({ team = null, me = null, name = null, rename = false } = {}) {
  const wanted = name === null ? null : cleanName(name);
  if (name !== null && !wanted) return { ok: false, code: "bad-args", err: "Type a name first." };
  if (me !== null && !isUuid(me)) return { ok: false, code: "bad-args", err: "That isn't a person in this workspace." };
  ensureRepo();
  return withLock(() => {
    // (A few tries: another PC can change the same file at the same moment.)
    for (let attempt = 0; ; attempt++) {
      const rf = refreshRepo();
      if (!rf.ok && rf.code === "git-busy") return { ok: false, code: rf.code, err: rf.err };
      const config = loadConfig();
      const people = readPeople();
      const paths = [];
      let person = null;
      if (me !== null) {
        person = people.find((p) => p.id === me) ?? null;
        if (!person) return { ok: false, code: "gone", err: "That person isn't in this workspace any more." };
      } else if (wanted && rename) {
        if (!isUuid(config.person)) return { ok: false, code: "no-person", err: "This PC has no name in this workspace yet." };
        const cur = people.find((p) => p.id === config.person);
        person = { id: config.person, name: wanted, color: cur?.color ?? config.personColor ?? "grey" };
      } else if (wanted) {
        const used = new Set(people.map((p) => p.color));
        person = { id: attempt && isUuid(config.person) ? config.person : crypto.randomUUID(), name: wanted, color: PERSON_COLORS.find((c) => !used.has(c)) ?? PERSON_COLORS[people.length % PERSON_COLORS.length] };
      }
      // Two people with one name couldn't be told apart anywhere.
      if (wanted && person && people.some((p) => p.id !== person.id && p.name.toLowerCase() === person.name.toLowerCase()))
        return { ok: false, code: "taken", err: `Someone in this workspace is already called ${person.name}. If that's you, pick that name instead.` };
      if (typeof team === "boolean" && team !== isTeam()) {
        writeJson(TEAM_PATH, { team });
        paths.push(TEAM_PATH);
      }
      if (person) {
        const saved = saveConfig({ person: person.id, personName: person.name, personColor: person.color });
        if (wanted) writeJson(personPath(person.id), person);
        paths.push(PEOPLE_DIR, path.join(REPO_DIR, writeDevice(saved)));
      }
      if (!paths.length) return teamStatus();
      const r = commitAndPush(`People: ${person ? person.name : team ? "a team's workspace" : "one person's workspace"} (${machineName(config)})`, paths.map((p) => path.relative(REPO_DIR, p)), { redo: true });
      if (!r.ok && r.recovered && attempt < 3) continue;
      // Offline, the commit waits for the next upload.
      if (!r.ok && !r.committed) return { ok: false, code: r.code, err: r.err };
      if (paths.includes(TEAM_PATH)) movePins(team);
      // (Just begun, or its first person: what was there is theirs.)
      if (isTeam() && (paths.includes(TEAM_PATH) || (person && !people.length))) ownProjects();
      return { ...teamStatus(), ...(r.ok ? {} : { queued: true }) };
    }
  });
}

/**
 * Pins are each person's own in a team's workspace, and one list otherwise. Turned off, everyone's
 * pins join that list. Turned on again by its only person, theirs are that list as it is now.
 */
function movePins(team) {
  const { sessions, personal } = readStateLogs();
  const alone = readPeople().length < 2;
  const me = loadConfig()?.person;
  const ops = [];
  const add = (session, own, pinned) => {
    if (typeof own !== "boolean") return;
    if (!team && own !== pinned && (own || alone)) ops.push({ session, field: "pinned", value: own });
    if (team && alone && own !== pinned) ops.push({ session, field: "myPin", value: pinned });
  };
  for (const [at, f] of personal) {
    const [who, session] = at.split(" ");
    if (!isPrivate(session) && (!team || who === me)) add(session, f.myPin?.value, sessions.get(session)?.pinned?.value === true);
  }
  for (const [session, c] of Object.entries(privateChats() ?? {})) if (isUuid(session)) add(session, c?.edits?.myPin, c?.edits?.pinned === true);
  const unique = [...new Map(ops.map((o) => [`${o.session} ${o.field}`, o])).values()];
  if (!unique.length) return;
  const r = appendStateOps(unique);
  if (!r.ok) log(`the pins couldn't follow the change of who uses the workspace: ${r.err}`);
}

/**
 * The workspace has just become a team's (again): what was written while the projects were one list,
 * and names nobody, gets its person. With one person that's them, whichever PC wrote it. With more
 * it's whoever's PC wrote it, and whoever has that project already goes by it too: what was changed
 * or taken off the one list meanwhile doesn't come back. The time of each stays as it was, so an
 * edit that arrives later still falls where it belongs. (One that was given to someone when it
 * became a team's before is from before that: it stays theirs alone.)
 */
function ownProjects() {
  const people = readPeople().map((p) => p.id);
  if (!people.length) return;
  const whose = peopleByPc();
  const has = new Map(); // "<person> <record>" -> { field: the newest one's stamp }
  const given = new Set();
  const nobodys = [];
  for (const op of stateOps()) {
    if (!PROJECT_FIELDS.has(op.field)) continue;
    if (op.person === undefined) {
      nobodys.push(op);
      continue;
    }
    const at = `${op.person} ${op.session}`;
    const theirs = has.get(at) ?? {};
    if (!theirs[op.field] || op.hlc > theirs[op.field]) theirs[op.field] = op.hlc;
    has.set(at, theirs);
    given.add(`${op.session} ${op.field} ${op.hlc}`);
  }
  const ops = [];
  for (const op of nobodys) {
    if (isPrivate(op.session) || given.has(`${op.session} ${op.field} ${op.hlc}`)) continue;
    const owner = people.length === 1 ? people[0] : whose.get(nodeOf(op.hlc));
    for (const person of people) {
      const theirs = has.get(`${person} ${op.session}`);
      if (person !== owner && !(theirs && !(theirs[op.field] >= op.hlc))) continue;
      ops.push({ hlc: op.hlc, pc: op.pc, at: op.at, person, session: op.session, field: op.field, value: op.value ?? null });
    }
  }
  if (!ops.length) return;
  const r = appendStateOps(ops, { asWritten: true });
  if (!r.ok) log(`the projects couldn't follow the change of who uses the workspace: ${r.err}`);
}

/**
 * Who sent which message of a conversation: people.json, beside its transcript. Each upload adds
 * the messages GitHub didn't have, as this PC's person. { v, startedBy, sent: { <person>: [the
 * first 8 characters of each message's uuid] } }. Never a word of the messages.
 */
export const PEOPLE_FILE = "people.json";
const SENT_PREFIX = 8;
function readSent(dir) {
  const p = readJson(path.join(dir, PEOPLE_FILE), null);
  const sent = {};
  for (const [who, ids] of Object.entries(p?.sent ?? {})) if (isUuid(who) && Array.isArray(ids)) sent[who] = ids.filter((x) => typeof x === "string" && /^[0-9a-f]{8}$/.test(x));
  return { v: 1, startedBy: isUuid(p?.startedBy) ? p.startedBy : null, sent };
}
/** What a person typed (not a tool's answer, a subagent's prompt or a note Claude Code adds), by uuid. */
function typedIn(lines) {
  const out = [];
  for (const line of lines) {
    let j;
    try { j = JSON.parse(line.toString("utf8")); } catch { continue; }
    if (j?.type !== "user" || j.isMeta || j.isSidechain || j.isCompactSummary || typeof j.uuid !== "string" || !/^[0-9a-f]{8}/i.test(j.uuid)) continue;
    const c = j.message?.content;
    if (Array.isArray(c) && c.some((b) => b?.type === "tool_result")) continue;
    // (A copy of someone's chat: its earlier messages are still theirs.)
    out.push({ uuid: j.uuid.slice(0, SENT_PREFIX).toLowerCase(), from: isUuid(j.forkedFrom?.sessionId) && typeof j.forkedFrom?.messageUuid === "string" ? { id: j.forkedFrom.sessionId, uuid: j.forkedFrom.messageUuid.slice(0, SENT_PREFIX).toLowerCase() } : null });
  }
  return out;
}
/** people.json as this upload leaves it, or null when it changes nothing. */
function sentAfter(dir, lines, { person, isNew, before }) {
  if (!isUuid(person) || !isTeam()) return null;
  const now = isNew && before ? before : readSent(dir);
  let changed = isNew && !!before;
  if (isNew && !now.startedBy) {
    now.startedBy = person;
    changed = true;
  }
  const known = new Set(Object.values(now.sent).flat());
  const sources = new Map();
  const senderIn = (from) => {
    if (!sources.has(from.id)) {
      const key = findSessionKey(from.id);
      sources.set(from.id, key ? readSent(path.join(REPO_DIR, key, from.id)) : null);
    }
    const src = sources.get(from.id);
    return Object.keys(src?.sent ?? {}).find((who) => src.sent[who].includes(from.uuid)) ?? null;
  };
  for (const { uuid, from } of typedIn(lines)) {
    if (known.has(uuid)) continue;
    // A copied message nobody is known to have sent stays without a name, never this person's.
    const who = from ? senderIn(from) : person;
    if (!who) continue;
    known.add(uuid);
    (now.sent[who] ??= []).push(uuid);
    changed = true;
  }
  return changed ? now : null;
}

/** Records this PC's versions on GitHub when they changed (an engine or app upgrade). */
export function announceDevice() {
  const config = ensureRepo();
  // A PC that has not settled its file name yet decides it after fetching (pcSlug).
  if (config.slug && !deviceOutOfDate(config)) return { ok: true, nothing: true };
  return withLock(() => {
    const rf = refreshRepo();
    if (!rf.ok) return { ok: false, offline: !rf.code, code: rf.code, err: rf.err };
    if (!deviceOutOfDate(config)) return { ok: true, nothing: true };
    const rel = writeDevice(config);
    return commitAndPush(`Device: ${machineName(config)} runs engine ${ENGINE_VERSION}${config.appVersion ? `, app ${config.appVersion}` : ""}`, [rel]);
  });
}

// Phones and the relay (the app's phone link): _devices/relay.json (the relay's address and
// the workspace's room), _devices/keys/<pc>.json (each PC's public key) and
// _devices/phones/<id>.json (each phone a PC has allowed). Only these names can be written; and
// for a PC taken off the workspace, removed/<pc>.json (its own file, <pc>.json, can only be removed).
const DEVICES_FILE = /^(relay\.json|(keys|removed)\/[a-z0-9-]{1,80}\.json|(phones|requests)\/[A-Za-z0-9_-]{6,64}\.json)$/;

/** Whether anything (a file, or a link even to nowhere) is at this path. */
function there(p) {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Writes (value) or removes (null) files under _devices, then commits and pushes them. One marked
 * onlyIfAbsent is left alone when GitHub has it already (the relay's room: whoever made it first).
 */
export function writeDevicesFiles(changes, message) {
  if (!Array.isArray(changes) || !changes.length) return { ok: false, err: "nothing to write" };
  for (const c of changes) if (!c || typeof c.path !== "string" || !(DEVICES_FILE.test(c.path) || (c.value === null && /^[a-z0-9-]{1,80}\.json$/.test(c.path)))) return { ok: false, err: `can't write _devices/${c?.path}` };
  ensureRepo();
  const write = () => {
    const rf = refreshRepo();
    if (!rf.ok) return { ok: false, offline: !rf.code, code: rf.code, err: rf.err };
    const rels = [];
    for (const c of changes) {
      const p = path.join(REPO_DIR, "_devices", ...c.path.split("/"));
      if (c.onlyIfAbsent && there(p)) continue;
      if (c.value === null || c.value === undefined) {
        // Removing what isn't there changes nothing (and git refuses to add a path it never had).
        if (!there(p)) continue;
        fs.rmSync(p, { force: true });
      } else {
        fs.mkdirSync(path.dirname(p), { recursive: true });
        writeJson(p, c.value);
      }
      rels.push(path.relative(REPO_DIR, p));
    }
    if (!rels.length) return { ok: true };
    return commitAndPush(typeof message === "string" && message ? message.slice(0, 200) : "Devices: phone link", rels, { redo: true });
  };
  // Another PC wrote the same file at the same moment: again, on top of what it wrote.
  return withLock(() => {
    let r = write();
    for (let i = 0; i < 3 && !r.ok && r.recovered; i++) r = write();
    return r;
  });
}

// Percy's own file on each PC (the app, src/main/percy/sync.ts): his chat, his notes and his plans.
// Every PC writes only its own, so two of them never touch the same one. (Under _shared, which every
// version of the engine knows isn't a project.)
const PERCY_FILE = /^[a-z0-9][a-z0-9-]{0,63}\/[a-z0-9][a-z0-9-]{0,63}\.json$/;
const PERCY_MAX = 6 * 1024 * 1024;

export function writePercyFile(rel, value) {
  if (typeof rel !== "string" || !PERCY_FILE.test(rel)) return { ok: false, err: `can't write _shared/percy/${rel}` };
  if (!value || typeof value !== "object" || JSON.stringify(value).length > PERCY_MAX) return { ok: false, err: "not something to write, or too large" };
  ensureRepo();
  return withLock(() => {
    const rf = refreshRepo();
    if (!rf.ok) return { ok: false, offline: !rf.code, code: rf.code, err: rf.err };
    let dir = REPO_DIR;
    for (const part of ["_shared", "percy", ...rel.split("/")]) {
      dir = path.join(dir, part);
      try {
        if (fs.lstatSync(dir).isSymbolicLink()) return { ok: false, err: `_shared/percy/${rel} goes through a link` };
      } catch {}
    }
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    // (Keys that turned up in a chat never go up, here as in the chats themselves.)
    writeJson(dir, redactValue(value, newRedactionCtx(new Set()), null, null));
    return commitAndPush(`Percy (${machineName(loadConfig() || {})})`, [path.relative(REPO_DIR, dir)]);
  });
}

// Which PC Percy is on watch on, and the chats and jobs he has taken: one small ref of its own,
// refs/percy/<person>, whose commit message is the JSON. It is replaced by compare-and-set (git's
// --force-with-lease), so of two PCs exactly one gets it. It has no history, isn't on the branch,
// and needs neither the working copy nor its lock.
const PERCY_WHO = /^[a-z0-9][a-z0-9-]{0,63}$/;
const isRev = (v) => /^[0-9a-f]{40,64}$/.test(String(v ?? ""));

export function readPercyLease(who) {
  if (!PERCY_WHO.test(String(who ?? ""))) return { ok: false, err: "bad name" };
  ensureRepo();
  const ref = `refs/percy/${who}`;
  const ls = git(["ls-remote", "origin", ref], { quiet: true, timeout: 30_000 });
  if (!ls.ok) return { ok: false, offline: !isAuthError(ls.err), err: ls.err };
  const rev = ls.out.split(/\s/)[0] || null;
  if (!rev) return { ok: true, rev: null, value: null };
  if (!git(["cat-file", "-e", `${rev}^{commit}`], { quiet: true }).ok) {
    const f = git(["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "origin", `+${ref}:refs/percy-seen/${who}`], { quiet: true, timeout: 30_000 });
    if (!f.ok) return { ok: false, offline: true, err: f.err };
  }
  const m = git(["log", "-1", "--format=%B", rev], { quiet: true });
  let value = null;
  try {
    value = JSON.parse(m.out);
  } catch {}
  return m.ok ? { ok: true, rev, value } : { ok: false, offline: true, err: m.err };
}

/** `expect`: the rev it was read at (null: there was none). Someone else was quicker: { ok: false, code: "taken" }. */
export function writePercyLease(who, value, expect) {
  if (!PERCY_WHO.test(String(who ?? "")) || !value || typeof value !== "object" || JSON.stringify(value).length > 20_000) return { ok: false, err: "bad lease" };
  if (expect !== null && !isRev(expect)) return { ok: false, err: "bad rev" };
  ensureRepo();
  if (fs.existsSync(path.join(SYNC_DIR, "repo-public.json"))) return { ok: false, code: "public-repo", err: PUBLIC_REPO_MESSAGE };
  const ref = `refs/percy/${who}`;
  const tree = git(["mktree"], { quiet: true });
  if (!tree.ok) return { ok: false, err: tree.err };
  const c = git(["-c", "user.name=Percy", "-c", "user.email=percy@localhost", "-c", "commit.gpgsign=false", "commit-tree", tree.out, "-m", JSON.stringify(value)], { quiet: true });
  if (!c.ok) return { ok: false, err: c.err };
  const p = git(["push", "--quiet", "--no-verify", `--force-with-lease=${ref}:${expect ?? ""}`, "origin", `${c.out}:${ref}`], { quiet: true, timeout: 30_000 });
  if (p.ok) {
    git(["update-ref", `refs/percy-seen/${who}`, c.out], { quiet: true });
    return { ok: true, rev: c.out };
  }
  if (/stale info|rejected|failed to push|cannot lock ref|already exists/i.test(p.err) && !isAuthError(p.err) && !/could not resolve|unable to access|timed? ?out/i.test(p.err)) return { ok: false, code: "taken", err: p.err };
  return { ok: false, offline: !isAuthError(p.err), err: p.err };
}

/**
 * A PC's app closes: it lets go of the watch, so that another PC needn't wait for it to run out.
 * `until`: what it last wrote there. Anything else there now (another PC's, or its own since it was
 * opened again) stands. `at`: the watch ends then.
 */
export function leavePercyLease(who, pc, until, at) {
  for (let i = 0; i < 4; i++) {
    const r = readPercyLease(who);
    if (!r.ok) return r;
    if (!r.value || r.value.pc !== pc || r.value.until !== until || !Number.isFinite(at) || at > until) return { ok: false, code: "taken" };
    const { [pc]: _gone, ...pcs } = r.value.pcs ?? {};
    const w = writePercyLease(who, { ...r.value, until: at, want: null, pcs }, r.rev);
    if (w.code !== "taken") return w;
  }
  return { ok: false, code: "taken" };
}

// The built-in browser's saved passwords, shared between a workspace's PCs (Conversations app,
// browser/vault-sync.ts). Everything here is encrypted by the app before it arrives: the engine
// only ever moves sealed files, and never sees a password or a key. One small file per saved
// sign-in (and per removal), so two PCs saving different ones never touch the same file.
const BROWSER_DIR = path.join(REPO_DIR, "_browser");
const BROWSER_FILE = /^(keys|recovery)\.json$|^(logins|secrets|removed|never|pcs|requests|answers|reveals|grants|dropped)\/[A-Za-z0-9_-]{6,80}\.json$/;
const BROWSER_MAX = 64 * 1024;
const BROWSER_MAX_FILES = 20_000;
const BROWSER_MAX_TOTAL = 64 * 1024 * 1024;

// The vault authenticates the records. Independently refuse a clear-text or
// extended login object at the last boundary before it can enter git.
function sealedLogin(rel, v) {
  const encoded = (s, min) => {
    if (typeof s !== "string") return false;
    const bytes = Buffer.from(s, "base64");
    return bytes.length >= min && bytes.toString("base64") === s;
  };
  return v && typeof v.id === "string" && rel === `logins/${v.id}.json` &&
    Object.keys(v).length === 5 &&
    typeof v.updated === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v.updated) &&
    encoded(v.meta, 12 + 16 + 1) && encoded(v.secret, 384 + 12 + 16 + 1) &&
    encoded(v.mac, 32) && Buffer.byteLength(v.mac, "base64") === 32;
}

/** Every file under _browser (as GitHub has it, when fresh: fetched first), by its path there. */
export function readBrowserFiles({ fresh = true } = {}) {
  ensureRepo();
  return withLock(() => {
    const rf = fresh ? refreshRepo() : { ok: true };
    const files = {};
    let walked = [];
    try {
      walked = fs.readdirSync(BROWSER_DIR, { recursive: true, withFileTypes: true });
    } catch {}
    let total = 0;
    for (const d of walked) {
      // Links are never followed (one could point anywhere on this PC).
      if (!d.isFile() || d.isSymbolicLink()) continue;
      if (Object.keys(files).length >= BROWSER_MAX_FILES) break;
      const full = path.join(d.parentPath ?? d.path, d.name);
      const rel = toGitPath(path.relative(BROWSER_DIR, full));
      if (!BROWSER_FILE.test(rel)) continue;
      try {
        const st = fs.lstatSync(full);
        if (!st.isFile() || st.size > BROWSER_MAX || total + st.size > BROWSER_MAX_TOTAL) continue;
        total += st.size;
        files[rel] = JSON.parse(fs.readFileSync(full, "utf8"));
      } catch {}
    }
    return { ok: true, offline: !rf.ok, files };
  });
}

/**
 * Writes (value) or removes (null) files under _browser, then uploads them in one commit. A change
 * marked onlyIfAbsent is skipped when the file is already there (as GitHub has it now): the
 * workspace's keys are made once, by whichever PC gets there first.
 */
export function writeBrowserFiles(changes, message) {
  if (!Array.isArray(changes) || !changes.length || changes.length > 1000) return { ok: false, err: "nothing to write" };
  for (const c of changes) {
    if (!c || typeof c.path !== "string" || !BROWSER_FILE.test(c.path)) return { ok: false, err: `can't write _browser/${c?.path}` };
    if (c.value != null && JSON.stringify(c.value).length > BROWSER_MAX) return { ok: false, err: `_browser/${c.path} is too large` };
    if (c.value != null && c.path.startsWith("logins/") && !sealedLogin(c.path, c.value)) return { ok: false, err: "invalid sealed login" };
  }
  ensureRepo();
  return withLock(() => {
    const rf = refreshRepo();
    if (!rf.ok) return { ok: false, offline: !rf.code, code: rf.code, err: rf.err };
    // A folder on the way that is a link (it could point anywhere on this PC): nothing is written.
    for (const c of changes) {
      let dir = REPO_DIR;
      for (const part of ["_browser", ...c.path.split("/").slice(0, -1)]) {
        dir = path.join(dir, part);
        try {
          if (fs.lstatSync(dir).isSymbolicLink()) return { ok: false, err: `_browser/${c.path} goes through a link` };
        } catch {}
      }
    }
    const rels = [];
    const skipped = [];
    for (const c of changes) {
      const p = path.join(BROWSER_DIR, ...c.path.split("/"));
      if (c.onlyIfAbsent && fs.existsSync(p)) {
        skipped.push(c.path);
        continue;
      }
      const was = there(p);
      try {
        if (fs.lstatSync(p).isSymbolicLink()) fs.rmSync(p, { force: true });
      } catch {}
      if (c.value === null || c.value === undefined) {
        // Removing what isn't there changes nothing (and git refuses to add a path it never had).
        if (!was) continue;
        fs.rmSync(p, { force: true });
      } else {
        fs.mkdirSync(path.dirname(p), { recursive: true });
        writeJson(p, c.value);
      }
      rels.push(path.relative(REPO_DIR, p));
    }
    if (!rels.length) return { ok: true, skipped };
    const r = commitAndPush(`Browser: ${typeof message === "string" && message ? message.slice(0, 120) : "saved passwords"} (${machineName(loadConfig() || {})})`, rels);
    return skipped.length ? { ...r, skipped } : r;
  });
}

/** Reads a file under _devices as GitHub has it now: fetched first (a phone's request, just written). */
export function readDevicesFileFresh(rel) {
  ensureRepo();
  return withLock(() => {
    const rf = refreshRepo();
    if (!rf.ok) return { ok: false, offline: !rf.code, code: rf.code, err: rf.err };
    return { ok: true, value: readDevicesFile(rel) };
  });
}

/** Reads a file under _devices (null when it isn't there). */
export function readDevicesFile(rel) {
  if (typeof rel !== "string" || !DEVICES_FILE.test(rel) && !/^(keys|phones)$/.test(rel)) return null;
  const p = path.join(REPO_DIR, "_devices", ...rel.split("/"));
  try {
    if (fs.statSync(p).isDirectory()) return fs.readdirSync(p).filter((f) => f.endsWith(".json")).map((f) => ({ file: f, value: readJson(path.join(p, f), null) })).filter((x) => x.value);
  } catch {
    return null;
  }
  return readJson(p, null);
}

// ----------------------------------------------------- per-PC edit logs
//
// Pins, renames, archive and delete are appended to _state/<pc>.jsonl. Each PC
// writes only its own file, so git never sees a conflict. Readers merge every
// log and, per conversation and field, the entry with the highest hybrid
// logical clock wins.

// app: the conversation was started or carried on in the Conversations app, so the
// app shows it on every PC although Claude Code ran it through the Agent SDK.
// Tags: a conversation's "tags" is a list of tag ids. A tag is a record of its own, under
// its id: "tagName", "tagColor" and "tagDeleted".
export const STATE_FIELDS = new Set(["pinned", "title", "archived", "deleted", "app", "tags", "tagName", "tagColor", "tagDeleted"]);
// Each person's own: the entry names the person, and only their PCs go by it.
export const PERSONAL_FIELDS = new Set(["myPin", "follow"]);
// Projects, the same on every PC. On a chat, "project": the project you chose for it (its id;
// null: not in a project; "": the one worked out from its folder again, as when it was never
// chosen). The rest are on a project's own record, whose id is made from the project's. In a
// team's workspace these are each person's own, and the entry names them; one that names nobody is
// theirs whose PC wrote it, unless it was given to someone when the team began (ownProjects).
// Otherwise there is one list for every PC, whoever an entry names: the newest wins.
export const PROJECT_FIELDS = new Set(["project", "projId", "projName", "projGroup", "projOrder", "projPlace", "projRepo", "projShown", "projInto"]);
const lineOfText = (v, max) => typeof v === "string" && v.trim().length > 0 && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v);
/** Where a project's folder is, as names under your own folder: never a way out of it, or another PC's full path. */
const validPlace = (v) => Array.isArray(v) && v.length > 0 && v.length <= 40 && v.join("/").length <= 1000
  && v.every((n) => lineOfText(n, 255) && !/[<>:"/\\|?*]/.test(n) && !/[. ]$/.test(n) && !/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(n));
/** A repository's address, and never a sign-in in it. */
function validRepo(v) {
  if (!lineOfText(v, 400) || /\s/.test(v)) return false;
  const m = v.match(/^(https?|ssh|git):\/\/([^/?#]+)\/[^?#]+$/i);
  if (m) return m[1].toLowerCase() === "ssh" ? /^([^@:]+@)?[^@]+$/.test(m[2]) : !m[2].includes("@");
  return /^([A-Za-z0-9._-]+@)?[A-Za-z0-9.-]{2,}:[^\\:@?#]+$/.test(v) && !v.includes("//");
}
const TAG_COLORS = new Set(["red", "orange", "yellow", "green", "teal", "blue", "purple", "grey"]);
const validValue = (field, v) => {
  if (v === null) return true;
  if (field === "title") return typeof v === "string" && v.length <= 500;
  if (field === "tags") return Array.isArray(v) && v.length <= 30 && v.every(isUuid);
  if (field === "tagName") return typeof v === "string" && v.trim().length > 0 && v.length <= 40;
  if (field === "tagColor") return TAG_COLORS.has(v);
  if (field === "project") return v === "" || lineOfText(v, 400);
  if (field === "projId") return lineOfText(v, 400);
  if (field === "projName") return lineOfText(v, 80);
  if (field === "projGroup") return lineOfText(v, 40);
  if (field === "projOrder") return typeof v === "number" && Number.isFinite(v);
  if (field === "projPlace") return validPlace(v);
  if (field === "projRepo") return validRepo(v);
  if (field === "projInto") return lineOfText(v, 400);
  return typeof v === "boolean";
};
const stateDir = () => path.join(REPO_DIR, "_state");
export const statePath = (config) => path.join(stateDir(), `${pcSlug(config)}.jsonl`);

const parseHlc = (h) => {
  const [ms = "0", count = "0"] = String(h || "").split("-");
  return { ms: Number(ms) || 0, count: Number(count) || 0 };
};

// A clock further ahead than this is a wrong one: it isn't what the next edits follow, or one PC
// set to 2099 would put every PC's edits there.
const CLOCK_AHEAD_MS = 24 * 60 * 60_000;
const tooFarAhead = (h) => parseHlc(h).ms > Date.now() + CLOCK_AHEAD_MS;
const hlcStamp = (ms, count, node) => (count > 9999 ? hlcStamp(ms + 1, 0, node) : `${String(ms).padStart(15, "0")}-${String(count).padStart(4, "0")}-${node}`);
/** Just later than one entry: what an edit of that very field gets when a wrong clock made the one it replaces. */
const stampAfter = (hlc, node) => hlcStamp(parseHlc(hlc).ms, parseHlc(hlc).count + 1, node);
/** What a PC only fills in (its list from before projects were shared): any real edit is later, whenever it arrives. */
const fillStamp = (node) => hlcStamp(0, 0, node);

/** Hybrid logical clock stamp: sortable as a string, unique per PC, later than anything seen (but for a clock that's wrong). */
export function nextHlc(config, seenMax = "") {
  const node = pcSlug(config);
  let stamp;
  updateState((s) => {
    const last = parseHlc(tooFarAhead(s.hlc) ? "" : s.hlc);
    const seen = parseHlc(tooFarAhead(seenMax) ? "" : seenMax);
    const prev = last.ms > seen.ms || (last.ms === seen.ms && last.count >= seen.count) ? last : seen;
    const ms = Math.max(Date.now(), prev.ms);
    const count = ms === prev.ms ? prev.count + 1 : 0;
    stamp = hlcStamp(ms, count, node);
    s.hlc = stamp;
  });
  return stamp;
}

/** The PC that wrote an entry, by its stamp. */
const nodeOf = (hlc) => hlc.replace(/^\d+-\d+-/, "");
/** Whose each PC is, by its slug, as the PCs' own files say. */
function peopleByPc() {
  const out = new Map();
  let files = [];
  try { files = fs.readdirSync(path.join(REPO_DIR, "_devices")).filter((f) => f.endsWith(".json")); } catch {}
  for (const f of files) {
    const who = readJson(path.join(REPO_DIR, "_devices", f), null)?.person;
    if (isUuid(who)) out.set(f.slice(0, -5), who);
  }
  return out;
}

/** Every entry of every PC's log that this engine knows, as it was written. */
function* stateOps() {
  let files = [];
  try { files = fs.readdirSync(stateDir()).filter((f) => f.endsWith(".jsonl")); } catch {}
  for (const f of files) {
    let text = "";
    try { text = fs.readFileSync(path.join(stateDir(), f), "utf8"); } catch { continue; }
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      let op;
      try { op = JSON.parse(line); } catch { continue; }
      const own = PERSONAL_FIELDS.has(op?.field) || (PROJECT_FIELDS.has(op?.field) && op.person !== undefined);
      if (!isUuid(op?.session) || !(own || STATE_FIELDS.has(op.field) || PROJECT_FIELDS.has(op.field)) || typeof op.hlc !== "string" || !validValue(op.field, op.value ?? null)) continue;
      if (own && !isUuid(op.person)) continue;
      yield op;
    }
  }
}

/**
 * Reads every PC's log. Returns { sessions: Map(id -> {field: {value, hlc, pc, at}}), personal,
 * maxHlc }; personal has each person's own fields, by "<person> <id>": in a team's workspace the
 * projects' too. (sessions then has those that are nobody's; in any other, all of them. The app
 * reads them the same way: repo-read.ts readAllEdits.)
 */
export function readStateLogs() {
  const sessions = new Map();
  const personal = new Map();
  let maxHlc = "";
  const team = isTeam();
  const nobodys = [];
  const given = new Set();
  const put = (op, who) => {
    const into = who ? personal : sessions;
    const at = who ? `${who} ${op.session}` : op.session;
    const cur = into.get(at) || {};
    if (!cur[op.field] || op.hlc > cur[op.field].hlc) cur[op.field] = { value: op.value, hlc: op.hlc, pc: op.pc, at: op.at };
    into.set(at, cur);
  };
  for (const op of stateOps()) {
    if (op.hlc > maxHlc && !tooFarAhead(op.hlc)) maxHlc = op.hlc;
    if (!PROJECT_FIELDS.has(op.field)) put(op, PERSONAL_FIELDS.has(op.field) ? op.person : null);
    else if (!team) put(op, null);
    else if (op.person === undefined) nobodys.push(op);
    else {
      given.add(`${op.session} ${op.field} ${op.hlc}`);
      put(op, op.person);
    }
  }
  const whose = nobodys.length ? peopleByPc() : null;
  for (const op of nobodys) put(op, given.has(`${op.session} ${op.field} ${op.hlc}`) ? null : whose.get(nodeOf(op.hlc)));
  return { sessions, personal, maxHlc };
}

/** What a chat or a project's record has in a project field: in a team's workspace, for whoever this PC belongs to. */
const projectEntry = (logs, me, id, field) => (isTeam() ? logs.personal.get(`${me} ${id}`) : logs.sessions.get(id))?.[field];

/**
 * Plain merged view: { [id]: { pinned, title, archived, deleted, <field>At, <field>By } }.
 * A chat kept private here goes by its own edits instead (private.json); goneOnGitHub says it
 * was taken off GitHub when it was made private.
 */
export function mergedState() {
  const { sessions, personal } = readStateLogs();
  const out = {};
  const put = (id, fields) => {
    const o = (out[id] ??= {});
    for (const [field, e] of fields) {
      o[field] = e.value;
      o[`${field}At`] = e.at;
      o[`${field}By`] = e.pc;
    }
  };
  // In a team's workspace, only your own projects.
  const team = isTeam();
  for (const [id, fields] of sessions) {
    const shown = Object.entries(fields).filter(([f]) => !team || !PROJECT_FIELDS.has(f));
    if (shown.length) put(id, shown);
  }
  const me = loadConfig()?.person;
  if (me) for (const [at, fields] of personal) {
    const [who, id] = at.split(" ");
    const own = who === me ? Object.entries(fields).filter(([f]) => PROJECT_FIELDS.has(f)) : [];
    if (own.length) put(id, own);
  }
  for (const [id, p] of Object.entries(privateChats() ?? {})) {
    if (!isUuid(id)) continue;
    const gone = out[id]?.deleted === true;
    out[id] = { ...(p?.edits ?? {}), deleted: p?.edits?.deleted === true, private: true, ...(gone ? { goneOnGitHub: true } : {}) };
  }
  return out;
}

export const isDeleted = (state, id) => state?.[id]?.deleted === true;

/**
 * Appends edits to this PC's log and uploads them. ops: [{ session, field, value }].
 * Edits are committed even when GitHub cannot be reached; they upload with the next sync.
 * A project field with fill: true is only added where there is nothing, and any real edit wins
 * over it, also one another PC made before that hasn't arrived here yet. With solo: true it isn't
 * for others to read: it's refused where the workspace turns out to be a team's by now.
 * asWritten: entries from the logs that get a person, with the time and PC they have.
 */
export function appendStateOps(ops, { push = true, writtenBy = null, evenPrivate = false, asWritten = false } = {}) {
  const config = ensureRepo();
  const mayBe = (o) => STATE_FIELDS.has(o.field) || PROJECT_FIELDS.has(o.field) || (PERSONAL_FIELDS.has(o.field) && isUuid(config.person));
  let clean = (ops || []).filter((o) => o && isUuid(o.session) && mayBe(o) && validValue(o.field, o.value ?? null));
  // An edit this engine can't save is refused, not dropped quietly: the app would show it until a restart.
  if (clean.length !== (ops || []).length) return { ok: false, code: "invalid", err: "This PC's sync engine can't save that change. It needs its update." };
  if (!clean.length) return { ok: true, nothing: true };
  // (evenPrivate: setPrivate itself, taking a chat off GitHub or sharing it again.)
  const secret = evenPrivate ? {} : privateChats();
  if (!secret) return { ok: false, code: "private-unreadable", err: `Couldn't save that: ${PRIVATE_UNREADABLE}.` };
  // A conversation that is open on this PC is never deleted from under it. (Made private, it stays here.)
  const open = openSessions();
  // writtenBy (ms): the caller (the Conversations app) wrote to it last and closed it then.
  // Its writes don't count; anything written after that (a terminal) still does.
  const after = (p) => {
    try {
      return fs.statSync(p).mtimeMs > writtenBy + 2000 && writtenRecently(p);
    } catch {
      return false;
    }
  };
  const live = (id) => !evenPrivate && (writtenBy ? (open.get(String(id).toLowerCase()) || 0) > 0 || ownedLocalTranscripts(id).some(after) : isLive(id, ownedLocalTranscripts(id), open));
  if (clean.some((o) => o.field === "deleted" && o.value === true && live(o.session))) {
    return { ok: false, code: "live", err: "That conversation is open in Claude Code on this PC, or was written to in the last two minutes. Close it first, then delete it." };
  }
  // A private chat's edits stay on this PC with it.
  const own = clean.filter((o) => isPrivate(o.session, secret) || (!evenPrivate && goesWithPrivate(o.session, biggest(ownedLocalTranscripts(o.session)), secret)));
  if (own.length) {
    changePrivate((chats) => {
      for (const o of own) {
        const c = (chats[o.session.toLowerCase()] ??= { at: new Date().toISOString() });
        c.edits = { ...(c.edits ?? {}), [o.field]: o.value ?? null };
      }
    });
    // Deleting it moves it to the backup folder, as a delete does everywhere.
    for (const o of own) if (o.field === "deleted" && o.value === true) for (const p of ownedLocalTranscripts(o.session)) retireCopy(p, "deleted");
    clean = clean.filter((o) => !own.includes(o));
    if (!clean.length) return { ok: true, private: true };
  }
  return withLock(() => {
    const rf = refreshRepo();
    if (!rf.ok && rf.code === "git-busy") return { ok: false, code: "git-error", err: rf.err };
    const logs = readStateLogs();
    const team = isTeam();
    if (team && clean.some((o) => o.solo === true)) return { ok: false, code: "team-now", err: "This workspace is a team's now." };
    // (Not a team's: one list for every PC, so nobody's name is on it.)
    const me = team && isUuid(config.person) ? config.person : null;
    // (Without a name on it, it would be nobody's: it waits until this PC says whose it is.)
    if (!me && team && clean.some((o) => PROJECT_FIELDS.has(o.field))) return { ok: false, code: "no-person", err: "This PC has no name in this workspace yet." };
    const machine = machineName(config);
    const now = new Date().toISOString();
    const lines = [];
    const filled = new Set();
    let last = null;
    for (const o of clean) {
      if (asWritten) {
        lines.push(JSON.stringify({ hlc: o.hlc, pc: o.pc, at: o.at, person: o.person, session: o.session, field: o.field, value: o.value ?? null }));
        continue;
      }
      const shared = PROJECT_FIELDS.has(o.field);
      const person = PERSONAL_FIELDS.has(o.field) || (shared && me) ? { person: config.person } : {};
      let hlc;
      if (shared && o.fill === true) {
        const at = `${o.session} ${o.field}`;
        if (filled.has(at) || projectEntry(logs, me, o.session, o.field)) continue;
        filled.add(at);
        hlc = fillStamp(pcSlug(config));
      } else {
        // (Many at once: each just after the one before.)
        hlc = last ? stampAfter(last, pcSlug(config)) : nextHlc(config, logs.maxHlc);
        last = hlc;
        const cur = (person.person ? logs.personal.get(`${config.person} ${o.session}`) : logs.sessions.get(o.session))?.[o.field]?.hlc;
        if (cur && cur >= hlc) hlc = stampAfter(cur, pcSlug(config));
      }
      lines.push(JSON.stringify({ hlc, pc: machine, at: now, ...person, session: o.session, field: o.field, value: o.value ?? null }));
    }
    if (!lines.length) return { ok: true, nothing: true };
    if (last) updateState((s) => { if (last > String(s.hlc || "")) s.hlc = last; });
    const p = statePath(config);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    let cur = "";
    try { cur = fs.readFileSync(p, "utf8"); } catch {}
    fs.appendFileSync(p, (cur && !cur.endsWith("\n") ? "\n" : "") + lines.join("\n") + "\n");
    const paths = [path.relative(REPO_DIR, p)];
    for (const o of clean) {
      // Delete takes the conversation's files out of the repo; git history keeps a copy.
      if (o.field === "deleted" && o.value === true) {
        for (const rel of repoFoldersOf(o.session)) {
          fs.rmSync(path.join(REPO_DIR, rel), { recursive: true, force: true });
          paths.push(rel);
        }
      }
    }
    const state = mergedState();
    clearRestoredSkips(state);
    paths.push(...pruneResurrected(state));
    if (deviceOutOfDate(config)) paths.push(writeDevice(config));
    const label = clean.map((o) => `${o.field} ${o.session.slice(0, 8)}`).join(", ").slice(0, 80);
    // Every git step is checked: an edit that did not make it into a commit would be
    // wiped by the next sync, so it is reported as failed instead.
    const add = stagePaths([...paths, ...sharedPaths()]);
    if (!add.ok) return { ok: false, code: "git-error", err: `git add failed: ${add.err}` };
    const d = git(["diff", "--cached", "--quiet"], { quiet: true });
    if (d.code === 0) return { ok: true, nothing: true };
    if (d.code !== 1) return { ok: false, code: "git-error", err: `git diff failed: ${d.err}` };
    const c = git(["commit", "--quiet", "-m", `Edit: ${label} (${machine})`]);
    if (!c.ok) return { ok: false, code: "git-error", err: `git commit failed: ${c.err}` };
    if (!push || !rf.ok) return { ok: true, queued: true, err: rf.ok ? undefined : rf.err };
    const pr = pushHead();
    if (pr.ok) uploadPending({ limit: PENDING_ALONGSIDE }); // uploads waiting on this PC go up while GitHub is reachable
    return pr.ok ? { ok: true, pushed: true } : { ok: true, queued: true, err: pr.err };
  });
}

/**
 * Keeps a chat private on this PC, or shares it again.
 *
 * Private: marked first, so nothing that is about to upload it still can. One GitHub already has
 * is refused with code "uploaded" unless evenIfUploaded says you know: it is then taken off
 * GitHub (the other PCs' copies go to their backup folders; git's history keeps it) and only this
 * PC has it. "Has" is any of it: a name you gave it, or part of a big upload that was cut off. What
 * was committed here and never left goes from the waiting commits too.
 * isNew: one that is only being made now, by the caller: it is marked, and there's nothing to ask GitHub.
 */
export function setPrivate(id, on, { evenIfUploaded = false, isNew = false, from = null } = {}) {
  if (!isUuid(id)) return { ok: false, code: "usage", err: "That isn't a chat." };
  ensureRepo();
  const at = String(id).toLowerCase();
  const chats = privateChats();
  if (!chats) return { ok: false, code: "private-unreadable", err: `Couldn't change that: ${PRIVATE_UNREADABLE}.` };
  return on ? hide() : share();

  function hide() {
    if (Object.hasOwn(chats, at)) return { ok: true, nothing: true };
    // (One nobody has seen yet can be marked before its first line is written: a private chat that
    // goes on under a new id after /clear.)
    const seen = loadState().sessions[id];
    if (!ownedLocalTranscripts(id).length && (findSessionKey(id) || seen?.pushedAt || seen?.pulledAt)) return { ok: false, code: "not-here", err: "This chat isn't on this PC yet, so it can't be kept private here." };
    // (The next part of one kept here for now is kept for now as well.)
    const forNow = isNew && !!chats[String(from).toLowerCase()]?.kept;
    changePrivate((c) => { c[at] = { at: new Date().toISOString(), ...(forNow ? { kept: true, from: String(from).toLowerCase() } : {}) }; });
    if (isNew && !seen?.pushedAt && !seen?.pulledAt && !repoFoldersOf(id).length) return { ok: true, wasUploaded: false };
    let r;
    try {
      r = withLock(() => leaveGitHub(), WORKER_LOCK_WAIT_MS);
    } catch (e) {
      r = { ok: false, code: e.code ?? "error", err: String(e.message || e) };
    }
    if (!r.ok) changePrivate((c) => { delete c[at]; });
    return r;
  }

  function leaveGitHub() {
    const rf = refreshRepo();
    if (!rf.ok && rf.code === "git-busy") return { ok: false, code: rf.code, err: rf.err };
    const branch = `origin/${currentBranch()}`;
    const key = findSessionKey(id);
    const known = loadState().sessions[id];
    const there = foldersAt(branch).length > 0 || namedAt(branch);
    // (Offline, what this PC last knew of GitHub counts: a chat that came from there or went there.)
    const uploaded = there || (!rf.ok && !!(known?.pulledAt || (known?.pushedAt && !key)));
    if (uploaded && !evenIfUploaded) return { ok: false, code: "uploaded", err: "This chat has been uploaded already." };
    const { sessions, personal } = readStateLogs();
    const mine = loadConfig()?.person;
    const edits = {};
    for (const f of ["title", "pinned", "archived", "tags", "app"]) if (sessions.get(id)?.[f]) edits[f] = sessions.get(id)[f].value;
    for (const f of PERSONAL_FIELDS) if (personal.get(`${mine} ${id}`)?.[f]) edits[f] = personal.get(`${mine} ${id}`)[f].value;
    const chosen = projectEntry({ sessions, personal }, mine, id, "project");
    if (chosen) edits.project = chosen.value;
    let people = null;
    // What other PCs added goes into this PC's copy before GitHub's goes.
    if (key) {
      const copies = ownedLocalTranscripts(id);
      const dir = path.join(REPO_DIR, key, id);
      if (fs.existsSync(path.join(dir, PEOPLE_FILE))) people = readSent(dir);
      const p = pullOne({ ...readJson(path.join(dir, "meta.json"), {}), key, dir, sessionId: id }, path.dirname(biggest(copies)), new Set(loadConfig()?.allow || []), { evenPrivate: true });
      if (p.status === "live" && missingLines(readRemoteTranscript(dir) ?? Buffer.alloc(0), redactJsonl(readBig(biggest(copies)), newRedactionCtx(new Set(loadConfig()?.allow || [])))).length)
        return { ok: false, code: "live", err: "This chat is running right now, and another PC has added to it. Wait for the reply to finish, then try again." };
    }
    if (!takeOutOfWaiting(branch)) return { ok: false, code: "git-error", err: "Couldn't take this chat out of what's waiting to upload. Connect to the internet, then try again." };
    if (uploaded) {
      const r = appendStateOps([{ session: id, field: "deleted", value: true }], { evenPrivate: true });
      if (!r.ok) return r;
    }
    changePrivate((c) => { c[at] = { ...c[at], edits, ...(people ? { people } : {}) }; });
    updateState((s) => { delete s.sessions[id]; });
    log(`${id} is private now${uploaded ? "; taken off GitHub" : ""}`);
    return { ok: true, wasUploaded: uploaded };
  }

  /** The chat's folders in a commit, finished uploads and cut off ones. */
  function foldersAt(ref) {
    const r = git(["ls-tree", "-r", "-d", "-z", "--name-only", ref], { quiet: true });
    return r.ok ? r.out.split("\0").filter((p) => p.endsWith(`/${id}`) && p.split("/").length === 2) : [];
  }

  /** Whether a name you gave it is in the edit logs of a commit. */
  function namedAt(ref) {
    const r = git(["grep", "-h", "-F", id, ref, "--", "_state"], { quiet: true });
    return r.ok && r.out.split("\n").some((l) => {
      try {
        const o = JSON.parse(l);
        return o.session === id && o.field === "title" && !!o.value;
      } catch {
        return false;
      }
    });
  }

  /** This PC's edit logs without the chat's lines a commit hasn't got: [file, text], those that change. */
  function logsWithout(base) {
    const out = [];
    let files = [];
    try { files = fs.readdirSync(stateDir()).filter((f) => f.endsWith(".jsonl")); } catch {}
    for (const f of files) {
      const lines = fs.readFileSync(path.join(stateDir(), f), "utf8").split("\n");
      if (!lines.some((l) => l.includes(id))) continue;
      const theirs = base ? git(["show", `${base}:_state/${f}`], { quiet: true }) : { ok: false };
      const there = new Set(theirs.ok ? theirs.out.split("\n").map((l) => l.trim()) : []);
      const kept = lines.filter((l) => !l.includes(`"session":"${id}"`) || there.has(l.trim()));
      if (kept.length !== lines.length) out.push([f, kept.join("\n")]);
    }
    return out;
  }

  /** Commits that never left this PC and have the chat, or an edit of it, in them become one that doesn't. */
  function takeOutOfWaiting(branch) {
    const slashed = (p) => p.split(path.sep).join("/");
    const rels = [...new Set([...foldersAt("HEAD"), ...repoFoldersOf(id).map(slashed)])];
    // Where this PC's commits left GitHub's. Not GitHub's newest: a refresh that stopped half way has
    // fetched what this copy doesn't hold yet, and on top of that these files would undo it.
    const base = git(["merge-base", "HEAD", branch], { quiet: true }).out || null;
    const logs = logsWithout(base);
    if (!rels.length && !logs.length) return true;
    if (!base || !git(["symbolic-ref", "-q", "HEAD"], { quiet: true }).ok) return false;
    let waiting = logs.length > 0;
    for (const batch of pathBatches(rels)) {
      const ahead = git(["log", "--format=%h", `${base}..HEAD`, "--", ...batch], { quiet: true });
      if (!ahead.ok) return false;
      if (ahead.out.trim()) waiting = true;
    }
    if (!waiting) return true;
    // GitHub's own version of it, or none: taking that off is the delete's work.
    const onGitHub = foldersAt(base).filter((rel) => rels.includes(rel));
    const old = git(["rev-parse", "HEAD"], { quiet: true }).out;
    const next = waitingWithout(base, rels, onGitHub, logs);
    // One step: whatever fails or stops before it leaves everything as it was.
    if (!next || !git(["update-ref", "-m", "private chat", "HEAD", next, old]).ok) return false;
    // The files follow. (Should one be held by another program, the next sync's own reset does it.)
    try {
      for (const batch of pathBatches([...rels, ...logs.map(([f]) => `_state/${f}`)])) git(["reset", "--quiet", "--", ...batch], { quiet: true });
      for (const rel of rels) fs.rmSync(path.join(REPO_DIR, rel), { recursive: true, force: true });
      for (const batch of pathBatches(onGitHub)) git(["checkout", "--quiet", "--", ...batch]);
      for (const [f, text] of logs) fs.writeFileSync(path.join(stateDir(), f), text);
    } catch (e) {
      log(`${id} is out of the waiting uploads; a file of it is still in the sync folder: ${e.message}`);
    }
    return true;
  }

  /** A commit on `base` with all that waits in HEAD but the chat's; made beside the working copy, which it doesn't touch. */
  function waitingWithout(base, rels, onGitHub, logs) {
    const index = path.join(SYNC_DIR, `private-${process.pid}.index`);
    const run = (args, input) => {
      const r = spawnSync("git", args, { cwd: REPO_DIR, env: { ...GIT_ENV, GIT_INDEX_FILE: index }, input, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: BIG_GIT_MS, windowsHide: true });
      if (r.status !== 0) throw new Error(`git ${args[0]}: ${(r.stderr || r.error?.message || "").trim()}`);
      return r.stdout;
    };
    try {
      run(["read-tree", "HEAD"]);
      for (const batch of pathBatches(rels)) run(["rm", "-r", "--quiet", "--cached", "--ignore-unmatch", "--", ...batch]);
      for (const batch of pathBatches(onGitHub)) run(["update-index", "-z", "--index-info"], run(["ls-tree", "-r", "-z", base, "--", ...batch]));
      for (const [f, text] of logs) run(["update-index", "--add", "--cacheinfo", `100644,${run(["hash-object", "-w", "--no-filters", "--stdin"], text).trim()},_state/${f}`]);
      const tree = run(["write-tree"]).trim();
      if (tree === run(["rev-parse", `${base}^{tree}`]).trim()) return base;
      return run(["commit-tree", tree, "-p", base, "-m", `Waiting changes (${machineName(loadConfig() || {})})`]).trim();
    } catch (e) {
      log(`couldn't take ${id} out of the waiting uploads: ${e.message}`);
      return null;
    } finally {
      for (const p of [index, `${index}.lock`]) try { fs.rmSync(p, { force: true }); } catch {}
    }
  }

  function share() {
    if (!Object.hasOwn(chats, at)) return { ok: true, nothing: true };
    const { people = null } = chats[at] ?? {};
    // Still marked as private while its edits go up: were it not, a delete made when it was taken
    // off GitHub would send this PC's only copy to the backup folder.
    const ops = heldEdits(id, chats[at], readStateLogs().sessions, mergedState());
    if (ops.length) {
      const r = appendStateOps(ops, { evenPrivate: true });
      if (!r.ok) return r;
    }
    changePrivate((c) => { delete c[at]; });
    // (Who sent what before it was private goes back up with it.)
    patchSession(id, { sharedAt: new Date().toISOString(), ...(people ? { people } : {}) });
    // Shared by hand, so it goes up like any chat, now or (GitHub out of reach) with the next sync.
    markPending(id, { transcript: biggest(ownedLocalTranscripts(id)) ?? null, reason: "shared" });
    log(`${id} is shared again`);
    return { ok: true };
  }
}

/** What was changed on a private chat while it was one, as edits for everybody. */
function heldEdits(id, chat, sessions, merged) {
  const person = loadConfig()?.person;
  // (Nothing where there was something, a name taken away say, is an edit as well.)
  const ops = Object.entries(chat?.edits ?? {}).filter(([f, v]) => f !== "deleted" && (v !== null || f === "project" || (sessions.get(id)?.[f]?.value ?? null) !== null) && (STATE_FIELDS.has(f) || PROJECT_FIELDS.has(f) || (PERSONAL_FIELDS.has(f) && person))).map(([field, value]) => ({ session: id, field, value }));
  if (merged[id.toLowerCase()]?.goneOnGitHub) ops.unshift({ session: id, field: "deleted", value: false });
  return ops;
}

// ------------------------------------------------- kept on this PC for now
//
// Chats brought in with "Keep on this PC for now" are private ones (so nothing of them goes up,
// whatever happens to them here, and no PC's older engine sends them either) that are to be sent
// to GitHub later, many at once.

/** Marks chats as kept here, before they are copied in. One GitHub has already isn't. */
export function keepHere(ids) {
  ensureRepo();
  if (!privateChats()) return { ok: false, code: "private-unreadable", err: `Couldn't keep them on this PC: ${PRIVATE_UNREADABLE}.` };
  const safe = keepOldChats();
  if (!safe.ok) return safe;
  const st = loadState().sessions;
  const there = new Set();
  for (const d of fs.readdirSync(REPO_DIR, { withFileTypes: true })) if (d.isDirectory() && isProjectFolder(d.name)) for (const f of fs.readdirSync(path.join(REPO_DIR, d.name))) there.add(f.toLowerCase());
  const mine = [...new Set(ids.map((x) => x.toLowerCase()))].filter((id) => !there.has(id) && !st[id]?.pushedAt && !st[id]?.pulledAt);
  const at = new Date().toISOString();
  if (mine.length) changePrivate((c) => { for (const id of mine) c[id] ??= { at, kept: true, edits: {} }; });
  return { ok: true, kept: mine.length };
}

/**
 * Takes the mark off those that never arrived (an import that stopped half way), so they can still
 * come from GitHub. (Not off one made from another kept here: its first line may be on its way.)
 */
export function tidyKept() {
  const kept = Object.entries(privateChats() ?? {}).filter(([, v]) => v?.kept && !v.from && !Object.keys(v.edits ?? {}).length).map(([id]) => id);
  if (!kept.length) return { ok: true, dropped: 0 };
  const here = localChatIds();
  if (!here.size) return { ok: true, dropped: 0 }; // (its folder isn't there just now: that says nothing about them)
  const gone = kept.filter((id) => !here.has(id));
  if (gone.length) changePrivate((c) => { for (const id of gone) if (c[id]?.kept) delete c[id]; });
  return { ok: true, dropped: gone.length };
}
/** Every chat with a file here (ids in lower case). A folder that can't be read is an error, not an empty one. */
function localChatIds() {
  const out = new Set();
  for (const d of fs.readdirSync(PROJECTS_DIR, { withFileTypes: true })) if (d.isDirectory()) for (const f of fs.readdirSync(path.join(PROJECTS_DIR, d.name))) if (f.endsWith(".jsonl")) out.add(f.slice(0, -".jsonl".length).toLowerCase());
  return out;
}

/**
 * Chats kept here are to go to GitHub: from now on they are like any other, and wait to be uploaded
 * (pushPending, or the next sync). An id that isn't one of them is left alone.
 */
export function sendKept(ids) {
  ensureRepo();
  const secret = privateChats();
  if (!secret) return { ok: false, code: "private-unreadable", err: `Couldn't send them: ${PRIVATE_UNREADABLE}.` };
  const wanted = new Set(ids.map((x) => x.toLowerCase()).filter((id) => secret[id]?.kept && secret[id].edits?.deleted !== true));
  const found = existingLocalChats(wanted, { evenKept: true });
  // Their names and tags first, while they are still marked: see setPrivate's share.
  const { sessions } = readStateLogs();
  const merged = mergedState();
  const ops = found.flatMap((c) => heldEdits(c.id, secret[c.id.toLowerCase()], sessions, merged));
  if (ops.length) {
    const r = appendStateOps(ops, { evenPrivate: true });
    if (!r.ok) return r;
  }
  // Waiting to go up before they stop being marked: at no moment neither.
  let chats = [];
  withStateLock(() => {
    chats = queueExistingChats(new Set(found.map((c) => c.id.toLowerCase())), { evenKept: true });
    changePrivate((c) => { for (const x of chats) delete c[x.id.toLowerCase()]; });
  });
  const at = new Date().toISOString();
  updateState((s) => { for (const c of chats) s.sessions[c.id] = { ...s.sessions[c.id], sharedAt: at }; });
  const left = leftOut();
  if (left && chats.some((c) => left.has(c.id.toLowerCase()))) {
    const sent = new Set(chats.map((c) => c.id.toLowerCase()));
    for (const p of [LEFT_OUT_PATH, `${LEFT_OUT_PATH}.bak`]) writeJson(p, { ids: [...left].filter((x) => !sent.has(x)) });
  }
  log(`${chats.length} chat(s) kept on this PC go to GitHub`);
  return { ok: true, sent: chats.length };
}

const CLAUDE_SETTINGS = path.join(CLAUDE_DIR, "settings.json");
const KEEP_DAYS = 3650;
/**
 * Claude Code deletes chats nobody has used for 30 days, by its own setting (cleanupPeriodDays).
 * Where this PC has the only whole copy (a chat kept here, one whose pictures or helper logs don't go up), that
 * is set to ten years, in this workspace's own Claude settings. A number you chose stays: with a
 * short one the answer is no, and why.
 */
export function keepOldChats() {
  const no = (err) => ({ ok: false, code: "clean-up", err });
  let raw = null;
  let settings = {};
  try {
    raw = fs.readFileSync(CLAUDE_SETTINGS, "utf8");
  } catch (e) {
    if (e.code !== "ENOENT") return no(`Claude Code's settings (${CLAUDE_SETTINGS}) can't be read, so it can't be told to keep old chats.`);
  }
  if (raw?.trim()) {
    try { settings = JSON.parse(raw.replace(/^\uFEFF/, "")); } catch { settings = null; }
    if (!isObject(settings)) return no(`Claude Code's settings (${CLAUDE_SETTINGS}) have a mistake in them, so it can't be told to keep old chats. Mend the file first.`);
  }
  const days = settings.cleanupPeriodDays;
  if (typeof days === "number" && days >= 365) return { ok: true };
  if (days !== undefined && days !== null) return no(`Claude Code is set to delete chats on this PC after ${days} days, and these would be their only full copies. Take cleanupPeriodDays out of ${CLAUDE_SETTINGS} first.`);
  try {
    fs.mkdirSync(CLAUDE_DIR, { recursive: true });
    if (raw !== null) try { fs.writeFileSync(`${CLAUDE_SETTINGS}.backup-before-keeping-chats`, raw, { flag: "wx" }); } catch (e) { if (e.code !== "EEXIST") throw e; }
    let to = CLAUDE_SETTINGS;
    try { to = fs.realpathSync(CLAUDE_SETTINGS); } catch {} // (a link stays one)
    writeJson(to, { ...settings, cleanupPeriodDays: KEEP_DAYS });
  } catch (e) {
    return no(`Claude Code's settings (${CLAUDE_SETTINGS}) couldn't be changed, so it can't be told to keep old chats: ${e.message}`);
  }
  log(`Claude Code keeps chats for ${KEEP_DAYS} days now (${CLAUDE_SETTINGS})`);
  return { ok: true, changed: true };
}

/**
 * Uploads what is waiting on this PC: commits made while GitHub could not be reached,
 * and conversations whose upload did not finish (or that a conflict set aside).
 */
export function pushPending() {
  ensureRepo();
  return withLock(() => {
    const rf = refreshRepo();
    if (!rf.ok) return { ok: false, offline: !rf.code, code: rf.code, err: rf.err };
    const up = uploadPending();
    const extra = up.uploaded.length || up.failed.length ? { reuploaded: up.uploaded, stillWaiting: up.failed } : {};
    if (!aheadCount()) return up.failed.length ? { ok: false, err: "some conversations could not be uploaded yet", ...extra } : { ok: true, nothing: !up.uploaded.length, ...extra };
    return { ...pushHead(), ...extra };
  });
}

/** Where the shared rules file is, and whether this PC has changes to it that GitHub lacks. */
export function rulesStatus() {
  const exists = fs.existsSync(RULES_PATH);
  const rel = toGitPath(path.relative(REPO_DIR, RULES_PATH));
  const st = git(["status", "--porcelain", "--", rel], { quiet: true });
  const modified = st.ok && st.out.trim().length > 0;
  const unpushed = aheadCount() > 0 && git(["log", "--format=%h", `origin/${currentBranch()}..HEAD`, "--", rel], { quiet: true }).out.trim().length > 0;
  return { ok: true, path: RULES_PATH, exists, modified, unpushed };
}

/** Uploads the shared rules now rather than with the next conversation upload. */
export function pushRules() {
  ensureRepo();
  return withLock(() => {
    const rf = refreshRepo();
    if (!rf.ok) return { ok: false, offline: !rf.code, code: rf.code, err: rf.err };
    if (!fs.existsSync(RULES_PATH)) return { ok: false, err: `no shared rules file at ${RULES_PATH}` };
    // The refresh above already committed any edit; "nothing" means there was nothing to push either.
    const ahead = aheadCount();
    const r = commitAndPush(`Rules: shared CLAUDE.md (${machineName(loadConfig() || {})})`, [SHARED_DIR]);
    return { ...r, nothing: !!r.nothing && ahead === 0, ...rulesStatus() };
  });
}

// Workspaces this person has, so every PC can offer to set them up: one small file
// each (two PCs adding different ones never touch the same file), under the lock.
export const WORKSPACES_DIR = path.join(SHARED_DIR, "workspaces");
const WORKSPACE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
export function shareWorkspace({ id, name, remote }) {
  if (!WORKSPACE_ID.test(String(id)) || id === "main" || !String(name || "").trim() || !String(remote || "").trim()) return { ok: false, code: "bad-args", err: "a workspace needs an id, a name and a repository" };
  ensureRepo();
  return withLock(() => {
    const rf = refreshRepo();
    if (!rf.ok && rf.code === "git-busy") return { ok: false, code: rf.code, err: rf.err };
    fs.mkdirSync(WORKSPACES_DIR, { recursive: true });
    const file = path.join(WORKSPACES_DIR, `${id}.json`);
    fs.writeFileSync(file, JSON.stringify({ id, name: String(name).trim().slice(0, 40), remote: String(remote).trim() }, null, 2) + "\n");
    // Offline, the commit waits for the next upload.
    return { ...commitAndPush(`Workspaces: ${String(name).trim().slice(0, 40)} (${machineName(loadConfig() || {})})`, [WORKSPACES_DIR]), offline: !rf.ok };
  });
}

// A conversation skipped as deleted is uploaded again once it is restored.
function clearRestoredSkips(state) {
  const ids = Object.entries(loadState().sessions).filter(([id, v]) => v?.skip === "deleted" && !isDeleted(state, id)).map(([id]) => id);
  if (!ids.length) return;
  updateState((s) => {
    for (const id of ids) if (s.sessions[id]) delete s.sessions[id].skip;
  });
  log(`restored conversation(s) will upload again: ${ids.join(", ")}`);
}

// A PC still on version 2 does not know about deletes, and can upload a deleted
// conversation again. Its folder goes again with the next commit this PC makes.
function pruneResurrected(state) {
  const paths = [];
  for (const [id, f] of Object.entries(state)) {
    if ((f.deleted !== true && !f.goneOnGitHub) || !isUuid(id)) continue;
    const rels = repoFoldersOf(id);
    if (!rels.length) continue;
    for (const rel of rels) fs.rmSync(path.join(REPO_DIR, rel), { recursive: true, force: true });
    paths.push(...rels);
    log(`removed deleted conversation ${id} that an older PC uploaded again`);
  }
  return paths;
}

// Moves a file or folder, also across drives.
function move(from, to) {
  try {
    fs.renameSync(from, to);
  } catch (e) {
    if (e.code !== "EXDEV") throw e;
    fs.cpSync(from, to, { recursive: true });
    fs.rmSync(from, { recursive: true, force: true });
  }
}

/**
 * Moves one of this PC's copies of a conversation (and its session folder) into
 * backups/<kind>/<project folder>/. An earlier backup of the same conversation is
 * never replaced: it gets the lines it lacks, or the copy is kept under its own name.
 */
function retireCopy(p, kind) {
  const destDir = path.join(BACKUP_DIR, kind, path.basename(path.dirname(p)));
  fs.mkdirSync(destDir, { recursive: true });
  let to = path.join(destDir, path.basename(p));
  const raw = fs.existsSync(to) ? readBig(p) : null; // (a first backup is a move: nothing to read)
  if (raw?.length && raw[raw.length - 1] === NL) {
    const whole = withPicturesFrom(readBig(to), raw);
    if (whole) writeNew(to, whole);
    appendLines(to, missingLines(raw, readBig(to)));
    fs.unlinkSync(p);
  } else {
    to = uniquePath(to);
    move(p, to);
  }
  const sibling = p.replace(/\.jsonl$/, "");
  if (fs.existsSync(sibling)) move(sibling, uniquePath(to.replace(/\.jsonl$/, "")));
  log(`moved ${kind} copy ${p} -> ${to}`);
  return to;
}

// This PC's copies of a deleted conversation go to the backup folder, so a delete on
// one PC removes it everywhere and nothing is ever lost for good. A copy that is open
// in Claude Code here is left until it closes.
function retireDeletedCopies(state, open = openSessions(), known = knownOwnedNames()) {
  const moved = new Set();
  // (One of them may be private, and this PC's its only copy.)
  if (!privateChats()) return [];
  for (const [id, fields] of Object.entries(state)) {
    if (fields.deleted !== true || !isUuid(id)) continue;
    const copies = ownedLocalTranscripts(id, known);
    if (!copies.length) continue;
    if (isLive(id, copies, open)) {
      log(`deleted conversation ${id} is still open on this PC; it moves to the backup folder once it closes`);
      continue;
    }
    for (const p of copies) {
      try {
        retireCopy(p, "deleted");
        moved.add(id);
      } catch (e) {
        log(`could not move deleted conversation ${p}: ${e.message}`);
      }
    }
  }
  return [...moved];
}

// ------------------------------------------------------------------- push

/**
 * Uploads one conversation. Returns { ok, auto, id, key, msg, ... }, or undefined
 * when an automatic upload decided there was nothing to do.
 */
export function pushSession(args, { hold = false } = {}) {
  // hold: part of a batch (uploadMany). The caller holds the lock, has just brought the copy
  // up to date, and pushes the batch's commits together, so this only commits.
  const auto = !!args.auto;
  const dryRun = !!args["dry-run"];
  const config = ensureRepo();
  const at = path.resolve(argText(args.cwd) ?? process.cwd());
  const { id, transcript, guessed } = resolveSession({ session: args.session, transcript: args.transcript, cwd: at });
  // A chat named without its folder is filed from its own, never from wherever this was started.
  const cwd = guessed || (!auto && argText(args.cwd)) ? at : path.resolve(uploadCwdFor(transcript, argText(args.cwd)));
  // A private chat is never uploaded, by itself or by hand. (Asked again after any wait below, and
  // once the lock is held: it can be made private meanwhile.)
  const keptPrivate = () => {
    const secret = privateChats();
    if (!secret) {
      if (!dryRun) markPending(id, { transcript, cwd, reason: "failed" });
      throw new Error(PRIVATE_UNREADABLE);
    }
    if (!isPrivate(id, secret) && !goesWithPrivate(id, transcript, secret, { mark: !dryRun })) return false;
    if (!dryRun && loadState().sessions[id]?.pending) clearPending(id);
    return true;
  };
  const privateAnswer = { ok: false, auto, id, private: true, code: "private", msg: privateChats()?.[id.toLowerCase()]?.kept ? KEPT_MESSAGE : PRIVATE_MESSAGE };
  if (keptPrivate()) return auto ? undefined : privateAnswer;
  // (The app, at the end of a reply others may be waiting for: only a chat they can have. Any other
  // goes up as a hook's upload does, with its skips and its wait.)
  if (args["if-uploaded"]) {
    const s = loadState().sessions[id];
    if (!s?.pushedAt && !s?.pulledAt && !findSessionKey(id)) return { ok: true, auto, id, nothing: true, later: true };
  }
  const left = leftOut();
  if (auto && isLeftOut(id, left)) {
    if (left) return;
    if (!dryRun) markPending(id, { transcript, cwd, reason: "failed" });
    throw new Error(LEFT_OUT_UNREADABLE);
  }
  if (!auto && !dryRun && left?.has(id.toLowerCase())) for (const p of [LEFT_OUT_PATH, `${LEFT_OUT_PATH}.bak`]) writeJson(p, { ids: [...left].filter((x) => x !== id.toLowerCase()) });

  sleep(Number(args.after) || 0); // trailing debounce: upload whatever the conversation looks like by then
  if (args.after && keptPrivate()) return auto ? undefined : privateAnswer;

  const project = projectInfo(cwd);
  const allow = new Set(config.allow || []);
  const known = loadState().sessions[id];
  // Whatever goes wrong before the upload itself (a transcript that can't be read or gone
  // through) is remembered as well, so the app says it waits instead of nobody knowing.
  const remembered = (fn) => {
    try {
      return fn();
    } catch (e) {
      if (!dryRun) try { markPending(id, { transcript, cwd, reason: "failed" }); } catch {}
      throw e;
    }
  };
  let raw = remembered(() => readBig(transcript));
  // One entry too big even to be read as text (none is anywhere near GitHub's limit): said once, not tried at every sync.
  for (const [s, e] of raw.length > PIECE ? lineSpans(raw) : []) {
    if (e - s <= PIECE) continue;
    if (!dryRun) patchSession(id, { skip: "too-big-entry" });
    log(`not uploading ${id}: one entry is ${humanBytes(e - s)}, over GitHub's limit`);
    return { ok: false, auto, id, tooBig: true, msg: `This conversation has one entry too large to upload (${humanBytes(e - s)} on its own); GitHub accepts files up to 100 MB. It stays on this PC only. Other conversations keep syncing.` };
  }

  // Scripted runs (only ever the Agent SDK or `claude -p`) are not uploaded, unless the
  // Conversations app ran them (it says so in the environment, or with its "app" edit).
  const includeHeadless = () => process.env.CLAUDE_SYNC_INCLUDE_HEADLESS === "1" || mergedState()[id]?.app === true;

  if (auto) {
    if (known?.skip) {
      // A skip is final, except a delete that was undone, and a scripted run that has
      // since been carried on in Claude Code itself or claimed by the app.
      // ("too-big" was an older engine's: it couldn't upload a big conversation in parts.)
      const lifted =
        known.skip === "too-big" ||
        (known.skip === "deleted" && !isDeleted(mergedState(), id)) ||
        (known.skip === "headless" && (includeHeadless() || !inspectTranscript(raw).headless));
      if (!lifted) return;
      patchSession(id, { skip: undefined });
      log(`${id} is no longer skipped (${known.skip})`);
    }
    if (!known?.pushedAt && !known?.pulledAt) {
      if ((config.exclude || []).includes(project.key)) {
        patchSession(id, { skip: "excluded" });
        log(`skip ${id}: project ${project.key} is excluded`);
        return;
      }
      const first = inspectTranscript(raw);
      if (first.headless && !includeHeadless()) {
        patchSession(id, { skip: "headless" });
        log(`skip ${id}: headless run`);
        return;
      }
      if (first.prompts === 0) {
        log(`skip ${id}: no typed prompts yet`);
        return;
      }
    }
  }

  const ctx = newRedactionCtx(allow, config.leaveOutImages === true);
  const local = remembered(() => redactJsonl(raw, ctx));
  raw = null; // (a big conversation: one copy less in memory from here on)
  const localSha = sha(local);
  // Nothing new since the last upload (an upload waiting to be retried always goes).
  if (auto && !args.retry && known?.pushedAt && known.sha256 === localSha && !known.pending) return;

  let res;
  try {
    // Hooks upload in the background, so they can wait for a long download to finish.
    res = withLock(() => uploadOne(), auto ? WORKER_LOCK_WAIT_MS : 60_000);
  } catch (e) {
    // Whatever went wrong (the lock held too long, a file that could not be written, a
    // damaged archive), the upload is remembered and tried again by the next sync.
    if (!dryRun) {
      try { markPending(id, { transcript, cwd, reason: e?.code === "busy" ? "busy" : "failed" }); } catch {}
    }
    if (e?.code !== "busy" || dryRun) throw e;
    res = { ok: false, auto, id, busy: true, pending: true, msg: "Another sync is still running. This conversation uploads with the next sync." };
  }
  // Anything but a finished upload (out of reach, the lock held too long, a git problem)
  // is retried by the next sync on this PC, from the transcript as it is then.
  if (res && !res.ok && !res.dryRun && !res.tooBig && !res.pending && !res.private) {
    markPending(id, { transcript, cwd, reason: res.busy ? "busy" : res.offline ? "offline" : "failed" });
    res.pending = true;
  }
  return res;

  function uploadOne() {
    for (let attempt = 0; ; attempt++) {
      const rf = hold ? { ok: true } : refreshRepo();
      if (!rf.ok && rf.code === "git-busy") return { ok: false, auto, id, msg: `Could not upload: ${rf.err}`, code: "git-error" };
      if (!rf.ok && rf.code === "auth") return { ok: false, auto, id, msg: `GitHub refused this PC's login: ${stripLogin(rf.err)}`, code: "auth" };
      if (!rf.ok) return { ok: false, auto, id, msg: `Could not reach GitHub: ${stripLogin(rf.err)}`, offline: true };
      if (keptPrivate()) return privateAnswer;

      const state = mergedState();
      if (isDeleted(state, id)) {
        patchSession(id, { skip: "deleted" });
        return { ok: true, auto, id, deleted: true, msg: "This conversation was deleted on another PC, so it is not uploaded again." };
      }
      clearRestoredSkips(state);

      // Keep a conversation in one project folder even if it is later opened from
      // a folder with another name.
      const key = findSessionKey(id) ?? project.key;
      const dir = path.join(REPO_DIR, key, id);
      const metaPath = path.join(dir, "meta.json");
      const meta = readJson(metaPath, {});
      const remote = readRemoteTranscript(dir);
      const toAdd = remote ? missingLines(local, remote) : null;
      const remoteOnly = remote ? missingLines(remote, local).length : 0;

      const siblingDir = transcript.replace(/\.jsonl$/, "");
      const changedFiles = !config.leaveOutHelperLogs && fs.existsSync(siblingDir) ? pushFiles(siblingDir, path.join(dir, "files"), ctx, dryRun) : [];
      const redacted = redactionSummary(ctx);
      const transcriptChanged = remote === null || toAdd.length > 0;
      const merged = remote === null ? wholeLines(local) : withLinesAppended(remote, toAdd);
      const info = inspectTranscript(merged);

      if (dryRun) {
        const what = remote === null ? "not on GitHub yet" : toAdd.length ? `${toAdd.length} new entries to upload` : "transcript already on GitHub";
        return { ok: true, auto, id, key, dryRun: true, msg: `Dry run, nothing uploaded. "${info.title}" (${humanBytes(merged.length)}, ${info.prompts} prompts): ${what}, ${changedFiles.length} session files to update.${redacted ? `\nWould redact: ${redacted}` : ""}\nTarget: ${sessionUrl(config, key, id)}` };
      }

      // GitHub refuses any file over 100 MB, and one refused commit would hold back
      // every later upload from this PC. A big conversation goes up in parts; only one
      // with a single entry that big can't, and it is never committed.
      const stored = transcriptChanged ? planRemoteTranscript(dir, merged) : null;
      if (stored?.tooBig) {
        git(["checkout", "--", "."], { quiet: true });
        git(["clean", "-fdq"], { quiet: true });
        patchSession(id, { skip: "too-big-entry" });
        const what = stored.whole ? `is too large to upload (${humanBytes(stored.tooBig)})` : `has one entry too large to upload (${humanBytes(stored.tooBig)} on its own)`;
        log(`not uploading ${id}: ${stored.whole ? "the transcript" : "one entry"} is ${humanBytes(stored.tooBig)}, over GitHub's limit`);
        return { ok: false, auto, id, key, tooBig: true, msg: `"${info.title}" ${what}; GitHub accepts files up to 100 MB. It stays on this PC only. Other conversations keep syncing.` };
      }

      if (stored) writeRemoteTranscript(dir, merged, stored);
      const senders = transcriptChanged ? sentAfter(dir, remote === null ? eachLine(local) : toAdd, { person: loadConfig()?.person, isNew: remote === null, before: loadState().sessions[id]?.people }) : null;
      if (senders) writeJson(path.join(dir, PEOPLE_FILE), senders);
      const machine = machineName(config);
      const now = new Date().toISOString();
      const changed = transcriptChanged || changedFiles.length > 0;
      const paths = [path.join(key, id)];
      if (changed || !meta.machines?.[machine]) {
        const gitRemote = remoteWithoutCredentials(project.remote ?? meta.gitRemote ?? null);
        writeJson(metaPath, {
          sessionId: id,
          project: key,
          title: info.title,
          firstPrompt: info.firstPrompt,
          prompts: info.prompts,
          startedAt: info.firstAt,
          lastMessageAt: info.lastAt,
          bytes: merged.length,
          sha256: sha(merged),
          gitRemote,
          projectId: projectIdOf(gitRemote, key),
          createdAt: meta.createdAt ?? now,
          updatedAt: changed ? now : meta.updatedAt ?? now,
          lastPushedFrom: changed ? machine : meta.lastPushedFrom ?? machine,
          // (Copied in from another workspace on some PC: on no PC does its folder make a project's files follow.)
          ...(meta.chatImport || importedChats().has(id.toLowerCase()) ? { chatImport: true } : {}),
          machines: { ...(meta.machines || {}), [machine]: { cwd, lastPushAt: now } },
        });
        // The device file rides along with a commit that is being made anyway.
        if (info.version) updateState((s) => { s.claudeCodeVersion = info.version; });
        paths.push(writeDevice(config, { lastPushAt: now, claudeCode: info.version ?? undefined }));
      }
      paths.push(...pruneResurrected(state));

      const message = `${remote ? "Update" : "Add"} ${key}: ${info.title.replace(/\s+/g, " ").slice(0, 60)} (${machine})`;
      // (Who sent what goes in the first step, so one cut off later still has it.)
      const files = [...(senders ? [path.join(dir, PEOPLE_FILE)] : []), ...changedFiles.map((f) => path.join(dir, "files", f)), ...(stored?.write ?? []).filter(([f]) => PART_FILE.test(f)).map(([f]) => path.join(dir, f))];
      // In steps: remembered first, so one stopped between two of them is finished by the next sync.
      if (files.reduce((n, f) => n + Math.max(0, sizeOf(f)), 0) >= STEP_BYTES) markPending(id, { transcript, cwd, reason: "steps" });
      const steps = commitSteps(message, files);
      if (!steps.ok) return { ok: false, auto, id, key, msg: `Upload failed: ${steps.err}` };
      const res = commitAndPush(message, paths, { redo: true, hold });
      // Another PC uploaded the same conversation at the same moment: merge again on top of it.
      if (!res.ok && res.recovered && attempt < 3) {
        log(`upload of ${id} met another PC's upload of it; merging again`);
        continue;
      }
      if (!res.ok) return { ok: false, auto, id, key, msg: `Upload failed: ${res.err}`, offline: !!res.committed };

      const st = updateState((s) => {
        // Only mark GitHub's copy as already on this PC when nothing came from elsewhere;
        // otherwise the next start must still download the other PC's entries.
        s.sessions[id] = { ...(s.sessions[id] || {}), key, sha256: localSha, remoteSha: remoteOnly ? undefined : sha(merged), pushedAt: now };
        if (remoteOnly) delete s.sessions[id].remoteSha;
        delete s.sessions[id].people;
        // (Held for a batch, it is only committed: it waits until the batch is pushed.)
        if (!hold) delete s.sessions[id].pending;
        if (s.sessions[id].skip === "too-big" || s.sessions[id].skip === "too-big-entry") delete s.sessions[id].skip;
        s.pushCount = (s.pushCount || 0) + 1;
      });
      if (auto && !hold && st.pushCount % GC_EVERY_PUSHES === 0) git(["gc", "--quiet"], { quiet: true, timeout: 30 * 60_000 });

      const what = res.nothing ? "Already up to date" : remote ? "Updated" : "Uploaded";
      const lines = [`${what}: "${info.title}" (${humanBytes(merged.length)}, ${info.prompts} prompts)${guessed ? " [detected as the most recently active conversation in this folder]" : ""}`];
      if (redacted) lines.push(`Redacted in the uploaded copy: ${redacted}`);
      if (remoteOnly) lines.push(`GitHub also has ${remoteOnly} newer entries from ${meta.lastPushedFrom ?? "another PC"} that this window does not show. Both are kept. To see them here: exit, reopen Claude in this folder, and /resume this conversation.`);
      lines.push(sessionUrl(config, key, id));
      // Other conversations waiting to upload again go up with this one (a batch does its own).
      const others = hold ? { uploaded: [] } : uploadPending({ exclude: id, limit: PENDING_ALONGSIDE });
      if (others.uploaded.length) log(`also uploaded ${others.uploaded.length} conversation(s) that were waiting: ${others.uploaded.join(", ")}`);
      return { ok: true, auto, id, key, nothing: !!res.nothing, uploaded: !res.nothing, remoteOnly, title: info.title, msg: lines.join("\n") };
    }
  }
}

// ------------------------------------------------------- uploads waiting
//
// An upload that could not finish (GitHub out of reach, another sync holding the lock
// too long, a git problem, or a conflict with another PC that set this PC's queued
// commit aside) is remembered in state.json as pending, with where its transcript is.
// The next sync of any kind on this PC (an upload, push-pending, pull-all, an edit, a
// session start) uploads it again from the transcript as it is then.

export function markPending(id, { transcript = null, cwd = null, reason = "failed" } = {}) {
  if (!isUuid(id)) return;
  updateState((s) => {
    const cur = s.sessions[id] || {};
    s.sessions[id] = { ...cur, pending: { at: new Date().toISOString(), reason, transcript: transcript ?? cur.pending?.transcript ?? null, cwd: cwd ?? cur.pending?.cwd ?? null } };
  });
}

function clearPending(id) {
  updateState((s) => {
    if (s.sessions[id]) delete s.sessions[id].pending;
  });
}

/** Conversations waiting to be uploaded again. */
export const pendingIds = (st = loadState()) => Object.entries(st.sessions || {}).filter(([id, v]) => v?.pending && isUuid(id)).map(([id]) => id);

let drainingPending = false;

// How many waiting uploads go up alongside another job (an upload, an edit): two batches, so a
// long list left by set-up never keeps the app's next edit waiting for minutes. The rest go up
// with the next sync that is for them (the hooks' worker, push-pending, pull-all).
const PENDING_ALONGSIDE = 50;

/**
 * Uploads the conversations waiting to go up again (at most limit of them), a batch at a time
 * (uploadMany). Returns the ids uploaded, failed (kept for next time) and dropped (nothing
 * left to upload: no transcript here, deleted, skipped, or too big for GitHub).
 */
export function uploadPending({ exclude = null, limit = Infinity } = {}) {
  const out = { uploaded: [], failed: [], dropped: [] };
  if (drainingPending) return out;
  queueExistingIfDue();
  const ids = pendingIds().filter((x) => x !== exclude).slice(0, limit);
  if (!ids.length) return out;
  drainingPending = true;
  try {
    return withLock(() => {
      const known = knownOwnedNames();
      const items = [];
      for (const id of ids) {
        const p = loadState().sessions[id]?.pending;
        if (!p) continue;
        const transcript = (p.transcript && fs.existsSync(p.transcript) ? p.transcript : null) ?? ownedLocalTranscripts(id, known)[0] ?? null;
        if (!transcript) {
          clearPending(id);
          out.dropped.push(id);
          log(`pending upload of ${id} dropped: its transcript is no longer on this PC`);
          continue;
        }
        items.push({ id, transcript, cwd: p.cwd });
      }
      const r = uploadMany(items);
      out.uploaded.push(...r.uploaded);
      out.dropped.push(...r.dropped, ...r.tooBig);
      out.failed.push(...r.failed);
      return out;
    });
  } finally {
    drainingPending = false;
  }
}

/** Prefer the recorded folder that owns this transcript. Keep the last cwd as a fallback. */
function transcriptCwd(file, name) {
  let fd;
  let last = null;
  try {
    fd = fs.openSync(file, "r");
    const size = fs.fstatSync(fd).size;
    const span = Math.min(size, 1024 * 1024);
    const read = (pos) => {
      const b = Buffer.alloc(span);
      return b.subarray(0, fs.readSync(fd, b, 0, span, pos)).toString("utf8");
    };
    for (const text of size > span ? [read(size - span), read(0)] : [read(0)]) {
      const lines = text.split("\n");
      for (let i = lines.length - 1; i >= 0; i--) {
        if (!lines[i].includes('"cwd"')) continue;
        try {
          const c = JSON.parse(lines[i]).cwd;
          if (typeof c !== "string" || !c) continue;
          last ??= c;
          if (matchesProjectDir(c, name) && isDir(c)) return c;
        } catch {} // a line cut by the window read
      }
    }
  } catch {} finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch {}
  }
  return last;
}

/**
 * A hook or queued upload can report a tool's latest directory. File the first upload
 * under the chat's own folder, as the app does, even while that tool is elsewhere.
 */
function uploadCwdFor(transcript, hint = null) {
  const name = path.basename(path.dirname(transcript)).toLowerCase();
  if (hint && matchesProjectDir(hint, name) && isDir(hint)) return hint;
  const written = transcriptCwd(transcript, name);
  if (written && matchesProjectDir(written, name) && isDir(written)) return written;
  const local = localDirForProjectName(path.basename(path.dirname(transcript)));
  if (local) return local;
  if (hint && isDir(hint)) return hint;
  if (written && isDir(written)) return written;
  return hint ?? written ?? HOME;
}

/**
 * Uploads these conversations a batch at a time: up to batchChats of them, or about
 * batchBytes with their session files, with one refresh and one push for the batch. Each
 * goes up as a hook's upload would (pushSession: the same skips, redaction and size limit).
 * Each must already be marked as waiting, and stays so until its batch is on GitHub, so
 * whatever this leaves behind (GitHub out of reach, the lock busy, the window closed) goes up
 * with the next sync. Unless the caller holds the lock already, it is taken a batch at a time,
 * so a hook's upload gets in between. items: { id, transcript, cwd? }. onProgress({ done,
 * total }) after each; onWait() when another sync has the lock and this waits for it.
 */
function uploadMany(items, { onProgress = () => {}, onWait = () => {}, batchChats = 25, batchBytes = 50 * 1024 * 1024 } = {}) {
  const out = { uploaded: [], tooBig: [], dropped: [], failed: [], stopped: null };
  const logs = !loadConfig()?.leaveOutHelperLogs;
  const bytesOf = (t) => [t, ...(logs ? listFiles(t.replace(/\.jsonl$/, "")) : [])].reduce((n, f) => n + Math.max(0, sizeOf(f)), 0);
  for (let i = 0; i < items.length; ) {
    const start = i;
    const batch = [];
    for (let bytes = 0; i < items.length && batch.length < batchChats; i++) {
      const b = bytesOf(items[i].transcript);
      if (batch.length && bytes + b > batchBytes) break;
      bytes += b;
      batch.push(items[i]);
    }
    let r;
    // Another PC's upload at the same moment sets the batch's commits aside: it goes again.
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        if (!lockHeld && lockHolder()) onWait();
        r = withLock(() => uploadBatch(batch, start), WORKER_LOCK_WAIT_MS);
      } catch (e) {
        if (e?.code !== "busy") throw e;
        r = { ok: false, code: "busy", err: e.message, held: [], tooBig: [], dropped: [], failed: [] };
      }
      if (!r.recovered) break;
      log(`a batch of ${batch.length} uploads met another PC's upload; uploading it again`);
    }
    out.tooBig.push(...r.tooBig);
    out.dropped.push(...r.dropped);
    if (!r.ok) {
      const settled = new Set([...r.tooBig, ...r.dropped]);
      out.failed.push(...items.slice(start).map((x) => x.id).filter((id) => !settled.has(id)));
      out.stopped = { offline: !!r.offline, code: r.code ?? null, err: r.err ?? null };
      break;
    }
    out.uploaded.push(...r.held);
    out.failed.push(...r.failed);
  }
  return out;

  function uploadBatch(batch, start) {
    const rf = refreshRepo();
    if (!rf.ok) return { ok: false, offline: !rf.code, code: rf.code, err: rf.err, held: [], tooBig: [], dropped: [], failed: [] };
    const res = { ok: true, held: [], tooBig: [], dropped: [], failed: [] };
    let committed = false;
    batch.forEach((c, k) => {
      let r;
      try {
        r = pushSession({ session: c.id, transcript: c.transcript, cwd: c.cwd, auto: true, retry: true }, { hold: true });
      } catch (e) {
        r = { ok: false, msg: String(e?.message || e) };
      }
      if (r?.ok && !r.deleted) {
        res.held.push(c.id);
        if (r.uploaded) committed = true;
      } else if (r?.tooBig) {
        res.tooBig.push(c.id);
        clearPending(c.id);
      } else if (!r || r.ok || r.private) {
        res.dropped.push(c.id); // private, left out, as a hook leaves it out, or deleted on another PC
        clearPending(c.id);
      } else res.failed.push(c.id); // still waiting
      onProgress({ done: start + k + 1, total: items.length });
    });
    // (Pushed whenever something was committed: with no branch on GitHub yet, aheadCount says 0.)
    if (committed || aheadCount()) {
      const p = pushHead({ redo: true });
      if (!p.ok) return { ...res, ok: false, recovered: !!p.recovered, code: p.recovered ? "conflict" : p.code ?? "push", err: p.err };
    }
    for (const id of res.held) clearPending(id);
    return res;
  }
}

/** Retries waiting uploads, if any (a background worker, after its own job). */
export function drainPendingUploads() {
  if (!loadConfig()?.remote || !fs.existsSync(path.join(REPO_DIR, ".git"))) return null;
  // Also a commit left between "git commit" and "git push" by a process that died.
  if (!pendingIds().length && !aheadCount() && !loadConfig()?.uploadExistingDue) return null;
  return withLock(() => {
    const rf = refreshRepo();
    if (!rf.ok) return { ok: false, offline: !rf.code, err: rf.err };
    const up = uploadPending();
    if (aheadCount()) pushHead();
    return { ok: true, ...up };
  }, WORKER_LOCK_WAIT_MS);
}

// ------------------------------------------------ chats already on this PC
//
// When a PC joins with chats Claude Code already has (set-up's "Bring them into ..."),
// they are uploaded straight away, not only when each is next continued: until then
// Claude Code's clean-up (chats unused for 30 days, by default) could delete them first.
// They are all marked as waiting at once, then go up through uploadMany; set-up notes in
// config.json that this is due (uploadExistingDue) until then, so a set-up that stopped
// before it began still has them uploaded by the next sync.

/**
 * The chats on this PC that have never been uploaded or downloaded, oldest first. With
 * ~/.claude in a cloud folder, only this PC's own project folders: the rest are other PCs'.
 */
export function existingLocalChats(only, { evenKept = false } = {}) {
  const known = loadState().sessions || {};
  const left = evenKept ? new Set() : leftOut();
  if (!left) throw new Error(LEFT_OUT_UNREADABLE);
  const secret = evenKept ? {} : privateChats();
  if (!secret) throw new Error(PRIVATE_UNREADABLE);
  const owned = cloudSyncedClaudeDir() ? knownOwnedNames() : null;
  const copies = new Map();
  let dirs = [];
  try { dirs = fs.readdirSync(PROJECTS_DIR, { withFileTypes: true }); } catch {}
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const dir = path.join(PROJECTS_DIR, d.name);
    if (owned && !ownsProjectDir(dir, owned)) continue;
    let files = [];
    try { files = fs.readdirSync(dir); } catch { continue; }
    for (const f of files) {
      const id = f.endsWith(".jsonl") ? f.slice(0, -".jsonl".length) : null;
      if (!isUuid(id) || (only && !only.has(id.toLowerCase()))) continue;
      const s = known[id];
      if (s?.pushedAt || s?.pulledAt || s?.skip || isPrivate(id, secret)) continue;
      if (left.has(id.toLowerCase()) && isLeftOut(id, left)) continue;
      copies.set(id, [...(copies.get(id) || []), path.join(dir, f)]);
    }
  }
  return [...copies].map(([id, list]) => {
    const transcript = biggest(list);
    return { id, transcript, mtimeMs: mtimeOf(transcript) };
  }).sort((a, b) => a.mtimeMs - b.mtimeMs);
}

/**
 * Marks every chat existingLocalChats finds as waiting to upload, in one write, and clears
 * set-up's note that this is due: from then on any sync on this PC uploads them.
 */
function queueExistingChats(only, opts) {
  const chats = existingLocalChats(only, opts);
  if (chats.length) {
    const at = new Date().toISOString();
    updateState((s) => {
      for (const c of chats) {
        const cur = s.sessions[c.id] || {};
        // (One already waiting keeps the folder its hook recorded.)
        s.sessions[c.id] = { ...cur, pending: { at, reason: "existing", transcript: c.transcript, cwd: cur.pending?.cwd ?? null } };
      }
    });
  }
  if (!only && loadConfig()?.uploadExistingDue) saveConfig({ uploadExistingDue: undefined });
  return chats;
}

/** Set-up asked for this PC's chats to go up, and that never began (it stopped first). */
function queueExistingIfDue() {
  if (loadConfig()?.uploadExistingDue) {
    // (Still due when it can't be done: the rest of the sync goes on.)
    try { queueExistingChats(); } catch (e) { log(e.message); }
  }
  requeueTooBig();
}

/**
 * Conversations an older engine left on this PC as too big for GitHub: they go up in parts now,
 * without waiting for their next message.
 */
function requeueTooBig() {
  const candidates = Object.entries(loadState().sessions || {}).filter(([id, v]) => v?.skip === "too-big" && !v.pending && isUuid(id)).map(([id]) => id);
  if (!candidates.length) return;
  // Only those still here: one whose transcript has gone loses the mark, or it would be queued at every sync.
  const known = knownOwnedNames();
  const ids = candidates.filter((id) => ownedLocalTranscripts(id, known).length);
  const gone = candidates.filter((id) => !ids.includes(id));
  if (gone.length)
    updateState((s) => {
      for (const id of gone) if (s.sessions[id]?.skip === "too-big") delete s.sessions[id].skip;
    });
  if (!ids.length) return;
  for (const id of ids) markPending(id, { reason: "parts" });
  log(`${ids.length} conversation(s) too big for one file go up in parts now: ${ids.join(", ")}`);
}

/**
 * Set-up's "Bring them into ...": every chat existingLocalChats finds goes up now, oldest
 * first, through uploadMany. onProgress({ done, total }), first with done 0. Returns the
 * counts: total, uploaded, too big for GitHub, left out (nothing typed in it, a scripted run,
 * an excluded project, deleted on another PC) and still waiting; with ok false when it
 * stopped, and why: offline, or code "busy", "auth", "push" or "conflict".
 */
export function uploadExisting({ onProgress = () => {}, onWait = () => {}, batchChats, batchBytes, only } = {}) {
  ensureRepo();
  const chats = queueExistingChats(only);
  onProgress({ done: 0, total: chats.length });
  const sizes = { ...(batchChats ? { batchChats } : {}), ...(batchBytes ? { batchBytes } : {}) };
  const queued = loadState().sessions || {};
  const items = chats.map((c) => ({ id: c.id, transcript: c.transcript, cwd: queued[c.id]?.pending?.cwd ?? null }));
  const r = uploadMany(items, { onProgress, onWait, ...sizes });
  const waiting = new Set(pendingIds());
  const out = { ok: !r.stopped, total: chats.length, uploaded: r.uploaded.length, tooBig: r.tooBig.length, skipped: r.dropped.length, waiting: chats.filter((c) => waiting.has(c.id)).length };
  if (r.stopped) Object.assign(out, r.stopped);
  log(`earlier chats: ${out.uploaded} uploaded, ${out.tooBig} too big, ${out.skipped} left out, ${out.waiting} waiting${r.stopped ? ` (stopped: ${r.stopped.code ?? "offline"})` : ""}`);
  return out;
}

// ------------------------------------------------------------------- pull

const sizeOf = (p) => {
  try { return fs.statSync(p).size; } catch { return -1; }
};
const mtimeOf = (p) => {
  try { return fs.statSync(p).mtimeMs; } catch { return 0; }
};
/** The copy with the most in it (the newest on a tie). */
const biggest = (copies) => [...copies].sort((a, b) => sizeOf(b) - sizeOf(a) || mtimeOf(b) - mtimeOf(a))[0];

/**
 * Brings this PC's copy of one conversation up to date with GitHub by appending the
 * entries it lacks, or creates it in targetDir. Only this PC's own project folders
 * are touched (see ownsProjectDir), and a conversation that is live here is left
 * alone. When this PC has more than one copy (an old folder name, a short-path
 * spelling), whatever the others have that the one staying lacks is added to it, and
 * they go to the backup folder, so `claude --resume <id>` finds exactly one.
 *
 * opts.allowOpen: how many running Claude Code processes may have it open (1 when the
 * process resuming it right now asks); with it, recent writes do not count as live.
 */
export function pullOne(s, targetDir, allow, { open = openSessions(), known = knownOwnedNames(), allowOpen = 0, intoTarget = false, evenPrivate = false } = {}) {
  // Nothing from GitHub goes into a chat kept private here (one that can't be told counts as private).
  if (!evenPrivate && isUuid(s.sessionId) && isPrivate(s.sessionId)) return { status: "private" };
  const remote = readRemoteTranscript(s.dir);
  if (!remote) return { status: "missing" };
  if (!isUuid(s.sessionId)) return { status: "missing" };
  const copies = ownedLocalTranscripts(s.sessionId, known);
  // (Moving, only a process that has it open counts: the download just before it wrote the file.)
  const live = allowOpen || intoTarget ? (open.get(s.sessionId.toLowerCase()) || 0) > allowOpen : isLive(s.sessionId, copies, open);
  if (live) return { status: "live" };
  const inUse = isLive(s.sessionId, copies, new Map());
  if (!copies.length && !ownsProjectDir(targetDir, known)) return { status: "no-folder" };
  // intoTarget: you chose this folder for the chat on this PC, so its copy moves there
  // (Claude Code only finds a conversation under the folder it starts in). Copies elsewhere
  // are merged in and retired below, like any duplicate.
  const inTarget = copies.find((p) => samePath(path.dirname(p), targetDir));
  const dest = inTarget ?? (intoTarget || !copies.length ? path.join(targetDir, `${s.sessionId}.jsonl`) : biggest(copies));
  if (intoTarget && !inTarget && copies.length) {
    fs.mkdirSync(targetDir, { recursive: true });
    // Complete or not there at all: a stop half way must not leave a cut-off line to upload.
    const tmp = `${dest}.${process.pid}.tmp`;
    fs.copyFileSync(biggest(copies), tmp);
    fs.renameSync(tmp, dest);
  }
  let status = "same";
  let added = 0;
  // A writer can hold the original file open beyond the entire previous
  // pull. Recover only its new bytes, only into an existing, idle local copy.
  if (!allowOpen && !inUse && fs.existsSync(dest)) {
    for (const tail of pendingTails(s.sessionId)) added += collectTail(dest, tail);
    if (added) status = "updated";
  }
  for (const other of copies) {
    if (samePath(other, dest)) continue;
    try {
      const was = readBig(dest);
      const whole = withPicturesFrom(was, readBig(other));
      // (One that is open, or written to right now, isn't rewritten: both copies stay as they are until the next time.)
      if (whole && (allowOpen || inUse || !replaceCopy(dest, whole, was))) continue;
      if (whole) status = "updated";
      const extra = missingLines(readBig(other), readBig(dest));
      if (extra.length) {
        appendLines(dest, extra);
        added += extra.length;
        status = "updated";
      }
      const otherFiles = other.replace(/\.jsonl$/, "");
      if (fs.existsSync(otherFiles)) pullFiles(otherFiles, dest.replace(/\.jsonl$/, ""), allow);
      retireCopy(other, "duplicates");
    } catch (e) {
      log(`could not merge duplicate ${other}: ${e.message}`);
    }
  }
  if (!fs.existsSync(dest)) {
    writeNew(dest, wholeLines(remote));
    status = "downloaded";
  } else {
    const missing = missingLines(remote, redactJsonl(readBig(dest), newRedactionCtx(allow)));
    if (missing.length) {
      appendLines(dest, missing); // append-only, like Claude itself
      added += missing.length;
      status = "updated";
    }
  }
  const files = path.join(s.dir, "files");
  if (fs.existsSync(files)) pullFiles(files, dest.replace(/\.jsonl$/, ""), allow);
  const st = fs.statSync(dest);
  const nowIso = new Date().toISOString();
  // pulledAs: the file as this download wrote it (not when a program here was writing it too).
  const pulledAs = status !== "same" && !allowOpen && !inUse ? { pulledAs: stampOf(dest) } : {};
  // grewAt: when a download last changed this PC's copy, so a window opened just before it can be told it is behind.
  patchSession(s.sessionId, { key: s.key, remoteSha: s.sha256, pulledAt: nowIso, localSize: st.size, ...pulledAs, ...(status !== "same" ? { grewAt: nowIso } : {}) });
  return { status, added, dest };
}

// Every conversation for this folder, brought up to date. Used when Claude starts.
export function autoPull(cwd, currentId) {
  const config = loadConfig();
  if (!config?.remote || !fs.existsSync(path.join(REPO_DIR, ".git"))) return [];
  const results = [];
  withLock(() => {
    const rf = refreshRepo();
    if (!rf.ok) return log(`auto-pull: could not reach GitHub: ${rf.err}`);
    warnIfCloudSynced();
    updateState((s) => { s.lastPullAt = new Date().toISOString(); });
    const project = projectInfo(cwd);
    const targetDir = projectDirFor(cwd);
    const allow = new Set(config.allow || []);
    const known = knownOwnedNames([cwd]);
    const open = openSessions();
    const st = loadState();
    const state = mergedState();
    clearRestoredSkips(state);
    retireDeletedCopies(state, open, known);
    for (const s of remoteSessions(project)) {
      if (s.sessionId === currentId || isDeleted(state, s.sessionId)) continue;
      const knownS = st.sessions[s.sessionId];
      const copies = ownedLocalTranscripts(s.sessionId, known);
      // Nothing new on GitHub since this PC last synced it, and one copy in the right place.
      if (knownS?.remoteSha === s.sha256 && copies.length === 1 && samePath(path.dirname(copies[0]), targetDir) && !hasPendingTail(s.sessionId)) continue;
      let r;
      try {
        r = pullOne(s, targetDir, allow, { open, known });
      } catch (e) {
        log(`auto-pull: couldn't bring ${s.sessionId} down: ${e.message}`);
        continue;
      }
      if (r.status === "live") log(`auto-pull: left ${s.sessionId} alone, it is open on this PC`);
      if (r.status === "downloaded" || r.status === "updated") results.push({ ...r, title: s.title, from: s.lastPushedFrom, updatedAt: s.updatedAt });
    }
  }, WORKER_LOCK_WAIT_MS);
  return results;
}

// The conversation being resumed right now, checked against GitHub. The Claude
// process resuming it has it open; any other process having it open makes it live.
export function refreshCurrent(cwd, id) {
  const config = loadConfig();
  if (!config?.remote || !fs.existsSync(path.join(REPO_DIR, ".git"))) return null;
  let result = null;
  withLock(() => {
    const rf = refreshRepo();
    if (!rf.ok) return log(`resume check: could not reach GitHub: ${rf.err}`);
    const key = findSessionKey(id);
    if (!key) return;
    const dir = path.join(REPO_DIR, key, id);
    const meta = readJson(path.join(dir, "meta.json"), null);
    if (!meta) return;
    const known = loadState().sessions[id];
    if (known?.remoteSha === meta.sha256) return;
    const r = pullOne({ ...meta, key, dir, sessionId: id }, projectDirFor(cwd), new Set(config.allow || []), { known: knownOwnedNames([cwd]), allowOpen: 1 });
    if (r.status === "live") log(`resume check: ${id} is also open in another Claude Code window on this PC; not adding to it`);
    if (r.added) result = { added: r.added, from: meta.lastPushedFrom, updatedAt: meta.updatedAt };
  }, WORKER_LOCK_WAIT_MS);
  return result;
}

// ------------------------------------------------- project folders on this PC

// The working folder a ~/.claude/projects folder belongs to. Transcripts can hold
// other PCs' paths (a conversation downloaded from elsewhere, or a folder another
// sync tool copied here), so only a cwd whose encoded name is this folder counts.
const encodeCwd = (cwd) => path.resolve(cwd).replace(/[^A-Za-z0-9]/g, "-").toLowerCase();
function matchesProjectDir(cwd, name) {
  const enc = encodeCwd(cwd);
  return enc === name || (enc.length > 200 && name.startsWith(enc.slice(0, 200)));
}
function ownCwdOf(dir) {
  const name = path.basename(dir).toLowerCase();
  let files = [];
  try {
    files = fs.readdirSync(dir)
      .filter((f) => f.endsWith(".jsonl"))
      .map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t)
      .slice(0, 30)
      .map((x) => x.f);
  } catch { return null; }
  for (const f of files) {
    try {
      const fd = fs.openSync(path.join(dir, f), "r");
      const buf = Buffer.alloc(256 * 1024);
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      fs.closeSync(fd);
      for (const m of buf.subarray(0, n).toString("utf8").matchAll(/"cwd":"((?:[^"\\]|\\.)*)"/g)) {
        let cwd;
        try { cwd = JSON.parse(`"${m[1]}"`); } catch { continue; }
        if (matchesProjectDir(cwd, name)) return cwd;
      }
    } catch {}
  }
  return null;
}

/**
 * Where each project lives on this PC: { [projectId]: folder }. Folders chosen in
 * the app (config.folders) win; otherwise every local transcript folder whose
 * working folder exists here is asked for its git remote. Cached in state.json.
 */
const FOLDER_CACHE_VERSION = 4;

export function localProjectFolders({ refresh = false } = {}) {
  const config = loadConfig() || {};
  const st = loadState();
  // Project ids are recomputed when the way remotes or folder keys are spelled changes (FOLDER_CACHE_VERSION).
  const fresh = refresh || st.folderCacheVersion !== FOLDER_CACHE_VERSION;
  const cache = fresh ? {} : { ...(st.folderCache || {}) };
  let dirs = [];
  try { dirs = fs.readdirSync(PROJECTS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch {}
  let changed = false;
  const counts = {};
  for (const d of dirs) {
    // How many transcripts, and when the newest was written: an unidentified folder is
    // looked at again whenever that changes (a count alone can come back to where it was).
    let sig = "";
    try {
      const files = fs.readdirSync(path.join(PROJECTS_DIR, d)).filter((f) => f.endsWith(".jsonl"));
      counts[d] = files.length;
      sig = `${files.length}:${Math.max(0, ...files.map((f) => mtimeOf(path.join(PROJECTS_DIR, d, f))))}`;
    } catch {
      counts[d] = 0;
    }
    // Known folders are trusted; unidentified ones are looked at again when their contents change.
    if (cache[d]?.folder || (cache[d] && cache[d].sig === sig)) continue;
    changed = true;
    cache[d] = { folder: null, n: counts[d], sig };
    // The working folder a conversation in it was written from, or else the folder on this
    // PC that its name stands for (it may hold only conversations downloaded from elsewhere).
    let cwd = ownCwdOf(path.join(PROJECTS_DIR, d));
    if (!cwd || !fs.existsSync(cwd)) cwd = localDirForProjectName(d);
    if (!cwd || !fs.existsSync(cwd)) continue;
    const top = gitTopLevel(cwd) ?? cwd;
    // Keep the folder spelled as Claude Code saw it (git may answer with the long
    // form of a short 8.3 path), so downloads land in this very projects folder.
    cache[d] = { folder: cwd, projectId: projectIdOf(gitRemoteOf(top), folderKey(top)), n: counts[d], sig };
  }
  if (changed || fresh) updateState((s) => {
    s.folderCache = cache;
    s.folderCacheVersion = FOLDER_CACHE_VERSION;
  });
  // Several folders can hold one repository (worktrees, a second checkout). The one
  // with the most conversations is normally the main checkout, so new chats go there.
  const best = {};
  for (const [d, v] of Object.entries(cache)) {
    if (!v?.folder || !fs.existsSync(v.folder)) continue;
    const count = counts[d] ?? 0;
    if (!best[v.projectId] || count > best[v.projectId].count) best[v.projectId] = { folder: v.folder, count };
  }
  const out = {};
  for (const [id, v] of Object.entries(best)) out[id] = v.folder;
  out["folder:_home"] ??= HOME;
  return { ...out, ...(config.folders || {}) };
}

/**
 * Brings every conversation on GitHub up to date on this PC (the app's background
 * download). This PC's copies are updated where they are; new ones go into their
 * project's folder when this PC has one. Live conversations (open in Claude Code
 * here, or written in the last two minutes) and the ids in skip are left alone.
 */
export function pullAll({ intoLocal = true, lockWaitMs = 60_000, skip = [] } = {}) {
  const config = ensureRepo();
  const skipIds = new Set((skip || []).filter(isUuid).map((x) => x.toLowerCase()));
  const summary = { ok: true, downloaded: [], updated: [], skippedLive: [], noFolder: 0, retired: [] };
  return withLock(() => {
    const rf = refreshRepo();
    if (!rf.ok) return { ok: false, offline: !rf.code, code: rf.code, err: rf.err };
    warnIfCloudSynced();
    updateState((s) => { s.lastPullAt = new Date().toISOString(); });
    const state = mergedState();
    clearRestoredSkips(state);
    // Deleted conversations a PC on version 2 uploaded again are taken out again.
    const resurrected = pruneResurrected(state);
    if (resurrected.length) {
      const r = commitAndPush(`Remove ${resurrected.length} deleted conversation(s) uploaded again by an older PC (${machineName(config)})`, resurrected);
      if (!r.ok) log(`could not remove re-uploaded deleted conversations: ${r.err}`);
    }
    const folders = localProjectFolders();
    const known = knownOwnedNames(Object.values(folders));
    const open = openSessions();
    summary.retired = retireDeletedCopies(state, open, known);
    // Uploads that did not finish (or that a conflict set aside) go up now.
    const reupload = () => {
      const up = uploadPending();
      if (up.uploaded.length) summary.reuploaded = up.uploaded;
      if (up.failed.length) summary.stillWaiting = up.failed;
    };
    if (!intoLocal) {
      reupload();
      return summary;
    }
    const allow = new Set(config.allow || []);
    const st = loadState();
    for (const s of listRemoteSessions()) {
      if (isDeleted(state, s.sessionId) || skipIds.has(s.sessionId.toLowerCase())) continue;
      const knownS = st.sessions[s.sessionId];
      const copies = ownedLocalTranscripts(s.sessionId, known);
      if (copies.length === 1 && knownS?.remoteSha === s.sha256 && !hasPendingTail(s.sessionId)) continue;
      let targetDir;
      if (copies.length) targetDir = path.dirname(biggest(copies));
      else if (folders[s.projectId]) targetDir = projectDirFor(folders[s.projectId]);
      else {
        summary.noFolder++;
        continue;
      }
      let r;
      try {
        r = pullOne(s, targetDir, allow, { open, known });
      } catch (e) {
        log(`pull-all: couldn't bring ${s.sessionId} down: ${e.message}`);
        continue;
      }
      if (r.status === "live") summary.skippedLive.push(s.sessionId);
      else if (r.status === "downloaded") summary.downloaded.push({ id: s.sessionId, title: s.title, from: s.lastPushedFrom });
      else if (r.status === "updated") summary.updated.push({ id: s.sessionId, title: s.title, from: s.lastPushedFrom, added: r.added });
      else if (r.status === "no-folder") summary.noFolder++;
    }
    reupload();
    // A commit left between "git commit" and "git push" by a process that died goes up too.
    if (aheadCount()) {
      const p = pushHead();
      if (!p.ok) log(`could not push commits left behind: ${p.err}`);
    }
    const head = git(["rev-parse", `origin/${currentBranch()}`], { quiet: true }).out || null;
    updateState((s) => { s.pullAllHead = head; });
    return summary;
  }, lockWaitMs);
}

/**
 * Has GitHub's branch moved? Cheap: one ls-remote, no lock. changed compares with the
 * last fetch (by anything, hooks included); changedSincePullAll with the last pull-all,
 * which is what tells the app its local copies may be behind.
 */
export function checkRemote() {
  const config = loadConfig();
  if (!config?.remote || !fs.existsSync(path.join(REPO_DIR, ".git"))) return { ok: false, err: "not set up" };
  const branch = currentBranch();
  const r = git(["ls-remote", "origin", `refs/heads/${branch}`], { quiet: true, timeout: 30_000 });
  if (!r.ok) {
    noteSyncResult({ ok: false, error: r.err });
    return isAuthError(r.err) ? { ok: false, code: "auth", err: r.err } : { ok: false, offline: true, err: r.err };
  }
  const remoteHead = r.out.split(/\s+/)[0] || null;
  const localHead = git(["rev-parse", `origin/${branch}`], { quiet: true }).out || null;
  let pullAllHead = null;
  try {
    const st = updateState((s) => {
      s.lastCheckAt = new Date().toISOString();
      s.lastOkAt = s.lastCheckAt;
      delete s.lastError;
      delete s.failingSince;
    });
    pullAllHead = st.pullAllHead ?? null;
  } catch {}
  return { ok: true, changed: !!remoteHead && remoteHead !== localHead, changedSincePullAll: !!remoteHead && remoteHead !== pullAllHead, remoteHead, localHead };
}

// ------------------------------------------------------------------ status

/** Everything the app shows about sync, read from local files and git (no network). */
export function status() {
  const config = loadConfig();
  const st = loadState();
  const repoReady = fs.existsSync(path.join(REPO_DIR, ".git"));
  let ahead = 0;
  let head = null;
  if (repoReady) {
    head = git(["rev-parse", "HEAD"], { quiet: true }).out || null;
    ahead = aheadCount();
  }
  return {
    engine: ENGINE_VERSION,
    setUp: !!config?.remote,
    remote: config?.remote ?? null,
    webUrl: config?.remote ? webUrl(config.remote) : null,
    machine: machineName(config),
    syncDir: SYNC_DIR,
    repoDir: REPO_DIR,
    projectsDir: PROJECTS_DIR,
    repoReady,
    head,
    // Commits not on GitHub yet, plus conversations whose upload waits to be retried
    // (both go up with push-pending).
    unpushedCommits: ahead + pendingIds(st).length,
    pendingUploads: pendingIds(st).length,
    lastFetchAt: st.lastFetchAt ?? null,
    lastPushAt: st.lastPushAt ?? null,
    lastPullAt: st.lastPullAt ?? null,
    lastCheckAt: st.lastCheckAt ?? null,
    lastOkAt: st.lastOkAt ?? null,
    lastError: st.lastError ?? null,
    failingSince: st.failingSince ?? null,
    busy: lockHolder(),
    cloudSyncedClaudeDir: cloudSyncedClaudeDir(),
    ...syncSettings(config),
    sessions: st.sessions,
    devices: repoReady ? readDevices() : [],
    config: config ? { exclude: config.exclude || [], folders: config.folders || {}, appVersion: config.appVersion ?? null } : null,
  };
}

// ------------------------------------------------------------------ setup

export function setup({ remote, machine }) {
  if (!argText(remote)) throw new SyncError("Usage: setup --remote <git url of your private conversations repo> [--machine <name>]", "usage");
  const existing = loadConfig() || {};
  const config = { ...existing, remote, machine: argText(machine) || existing.machine || os.hostname() };
  writeJson(CONFIG_PATH, config);
  ensureRepo();
  return config;
}
