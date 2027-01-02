// End-to-end test of sync.mjs, engine.mjs and install.mjs, simulating several PCs against a
// local bare repo standing in for GitHub. Touches nothing outside a temp folder.
// Run: node test.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync, spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.join(HERE, "sync.mjs");
const INSTALL = path.join(HERE, "install.mjs");
const T = process.env.CST_ROOT || path.join(os.tmpdir(), "conversation-sync-test");
fs.rmSync(T, { recursive: true, force: true });
fs.mkdirSync(T, { recursive: true });

const results = [];
const check = (name, cond, detail = "") => results.push({ name, ok: !!cond, detail });
function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", ...opts });
  if (r.status !== 0 && !opts.allowFail) throw new Error(`${cmd} ${args.join(" ")} failed: ${r.stderr}`);
  return r;
}
const gitq = (args, cwd) => sh("git", args, { cwd });
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Stand-in for GitHub, seeded like the real repo: line-ending rule, an old snapshot folder, the tool.
const REMOTE = path.join(T, "remote.git");
gitq(["init", "-q", "--bare", "-b", "main", REMOTE], T);
gitq(["config", "core.longpaths", "true"], REMOTE);
const seed = path.join(T, "seed");
gitq(["-c", "core.longpaths=true", "clone", "--no-local", "-q", REMOTE, seed], T);
fs.writeFileSync(path.join(seed, ".gitattributes"), "* -text\n");
fs.mkdirSync(path.join(seed, "C--Users-Old-Path-website"), { recursive: true });
fs.writeFileSync(path.join(seed, "C--Users-Old-Path-website", "old.jsonl"), "{}\n");
fs.cpSync(HERE, path.join(seed, "_sync"), { recursive: true, filter: (p) => !p.includes("node_modules") });
gitq(["add", "."], seed);
gitq(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init"], seed);
gitq(["push", "-q", "origin", "main"], seed);

function project(rel, remoteUrl = "https://github.com/Acme/Website") {
  const d = path.join(T, rel);
  fs.mkdirSync(d, { recursive: true });
  gitq(["init", "-q"], d);
  gitq(["remote", "add", "origin", remoteUrl], d);
  return d;
}
const PA = project("pcA-work/Documents/Coding Projects/website");
const PB = project("pcB-work/Web Development/website");
const PB2 = project("pcB-work/Elsewhere/website-home");
const pc = (name) => ({ claude: path.join(T, name, ".claude"), sync: path.join(T, name, "sync") });
const A = pc("pcA");
const B = pc("pcB");
const enc = (p) => path.resolve(p).replace(/[^A-Za-z0-9]/g, "-");
const tpath = (m, proj, id) => {
  const d = path.join(m.claude, "projects", enc(proj));
  fs.mkdirSync(d, { recursive: true });
  return path.join(d, `${id}.jsonl`);
};
// Transcripts here are written moments before they sync, so the "written in the last two
// minutes" rule for live conversations is off unless a test sets the window itself.
// A clean environment: a Claude Code run inside the Conversations app carries
// CLAUDE_SYNC_INCLUDE_HEADLESS and other CLAUDE_SYNC_* settings, and inheriting
// them would change what the tests measure.
const baseEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("CLAUDE_SYNC_") && !k.startsWith("CONVERSATIONS_")));
const envFor = (m, extra = {}) => ({ ...baseEnv, CLAUDE_CONFIG_DIR: m.claude, CLAUDE_SYNC_HOME: m.sync, CLAUDE_SYNC_DEBOUNCE_MS: "4000", CLAUDE_SYNC_LIVE_WINDOW_MS: "1", ...extra });
const run = (m, args, extra = {}, input) => spawnSync(process.execPath, [TOOL, ...args], { encoding: "utf8", input, env: envFor(m, extra) });
const hook = (m, event, payload) => run(m, ["hook", event], {}, JSON.stringify(payload));
// A file as the stand-in for GitHub has it now, read straight from it (null: not there).
const remoteFile = (key, id, name = "transcript.jsonl") => {
  const at = ["main:", [key, id, name].filter(Boolean).join("/").split(path.sep).join("/")].join("");
  const r = spawnSync("git", ["cat-file", "blob", at], { cwd: REMOTE, maxBuffer: 512 * 1024 * 1024, windowsHide: true });
  if (r.error) throw r.error;
  return r.status === 0 ? r.stdout : null;
};
const commitsFor = (id) => Number(sh("git", ["rev-list", "--count", "main", "--", `website/${id}`], { cwd: REMOTE }).stdout.trim());
const waitFor = (fn, secs = 60) => {
  for (let i = 0; i < secs; i++) {
    const v = fn();
    if (v) return v;
    sleep(1000);
  }
  return null;
};

const ID = "11111111-2222-3333-4444-555555555555";
const FAKE_TOKEN = "ghp_" + "a".repeat(36);
const IMG = "iVBORw0KGgo/AIza" + "B".repeat(35) + "/moreimagedata==";
const line = (text, cwd, id = ID, extra = {}) =>
  JSON.stringify({ type: "user", promptSource: "typed", message: { role: "user", content: text }, timestamp: new Date().toISOString(), sessionId: id, cwd, ...extra }) + "\n";
const imageLine = (cwd) =>
  JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: IMG } }, { type: "text", text: "see image" }] }, sessionId: ID, cwd }) + "\n";
const has = (file, text) => fs.existsSync(file) && fs.readFileSync(file, "utf8").includes(text);

// ---- 1. first push: redaction, images, session files, working folder outside ~/.claude
const TA = tpath(A, PA, ID);
fs.writeFileSync(TA, JSON.stringify({ type: "ai-title", aiTitle: "Test chat about the login page", sessionId: ID }) + "\n" + line("hello from A, my token is " + FAKE_TOKEN, PA) + imageLine(PA));
fs.mkdirSync(path.join(A.claude, "projects", enc(PA), ID, "tool-results"), { recursive: true });
fs.writeFileSync(path.join(A.claude, "projects", enc(PA), ID, "tool-results", "out.txt"), "tool output with " + FAKE_TOKEN + "\n");
let r = run(A, ["setup", "--remote", REMOTE, "--machine", "PC-A"]);
check("setup puts the working folder outside the Claude folder", r.status === 0 && fs.existsSync(path.join(A.sync, "config.json")) && !fs.existsSync(path.join(A.claude, "conversation-sync")), r.stderr);
r = run(A, ["push", "--session", ID, "--cwd", PA, "--dry-run"]);
check("dry run uploads nothing", r.status === 0 && /Dry run/.test(r.stdout) && !remoteFile("website", ID), r.stdout + r.stderr);
r = run(A, ["push", "--session", ID, "--cwd", PA]);
check("first push uploads", r.status === 0 && /Uploaded/.test(r.stdout), r.stdout + r.stderr);
check("first push reports the redaction", /Redacted in the uploaded copy: 1 × GitHub token/.test(r.stdout), r.stdout);
let rem = remoteFile("website", ID);
check("token removed from the uploaded transcript", rem && !rem.includes(FAKE_TOKEN) && rem.includes("[REDACTED GitHub token"));
check("image data untouched", rem && rem.includes(IMG));
const remTool = remoteFile("website", ID, path.join("files", "tool-results", "out.txt"));
check("session files uploaded and redacted", remTool && !remTool.includes(FAKE_TOKEN) && remTool.includes("[REDACTED"));
check("local file untouched", has(TA, FAKE_TOKEN));
check("old snapshot folder untouched", !!remoteFile("C--Users-Old-Path-website", "", "old.jsonl"));

// ---- 2. a second PC at a different path gets it automatically when Claude starts
run(B, ["setup", "--remote", REMOTE, "--machine", "PC-B"]);
const TB = path.join(B.claude, "projects", enc(PB), `${ID}.jsonl`);
r = hook(B, "session-start", { session_id: "startup-b-1", cwd: PB, source: "startup" });
check("startup downloads the folder's conversations", r.status === 0 && fs.existsSync(TB) && fs.readFileSync(TB).equals(rem), r.stdout + r.stderr);
check("startup tells Claude what it downloaded", /downloaded the latest from GitHub: "Test chat about the login page" \(new on this PC/.test(r.stdout), r.stdout);
check("session files downloaded too", fs.existsSync(path.join(B.claude, "projects", enc(PB), ID, "tool-results", "out.txt")));

// ---- 3. continuing on B uploads after the reply; A picks it up at its next start
fs.appendFileSync(TB, line("more from B", PB));
const h0 = Date.now();
r = hook(B, "stop", { session_id: ID, transcript_path: TB, cwd: PB });
check("stop hook returns at once", r.status === 0 && Date.now() - h0 < 3000, `${Date.now() - h0} ms`);
check("reply uploaded in the background", !!waitFor(() => remoteFile("website", ID)?.includes("more from B")));
r = hook(A, "session-start", { session_id: "startup-a-1", cwd: PA, source: "startup" });
check("A's next start adds B's messages", has(TA, "more from B") && /updated, from PC-B/.test(r.stdout), r.stdout + r.stderr);
check("A keeps its own unredacted original text", has(TA, FAKE_TOKEN));

// ---- 4. nothing new means no commit
const before4 = commitsFor(ID);
r = run(A, ["push", "--session", ID, "--cwd", PA]);
check("push with nothing new makes no commit", r.status === 0 && /Already up to date/.test(r.stdout) && commitsFor(ID) === before4, r.stdout + r.stderr);

// ---- 5. both PCs continue the same conversation: merged, nothing refused, both converge
fs.appendFileSync(TA, line("A only", PA));
fs.appendFileSync(TB, line("B only", PB));
r = run(B, ["push", "--session", ID, "--cwd", PB]);
check("first PC's push goes through", r.status === 0, r.stdout + r.stderr);
r = run(A, ["push", "--session", ID, "--cwd", PA]);
check("second PC's push merges instead of refusing", r.status === 0 && /Updated/.test(r.stdout) && /newer entries from PC-B/.test(r.stdout), r.stdout + r.stderr);
rem = remoteFile("website", ID);
check("GitHub keeps both PCs' messages", rem.includes("A only") && rem.includes("B only"));
hook(A, "session-start", { session_id: "startup-a-2", cwd: PA, source: "startup" });
hook(B, "session-start", { session_id: "startup-b-2", cwd: PB, source: "startup" });
check("both PCs end up with everything", has(TA, "B only") && has(TB, "A only"));
const pa = run(A, ["push", "--session", ID, "--cwd", PA]);
const pb = run(B, ["push", "--session", ID, "--cwd", PB]);
check("after merging, both sides are stable", /Already up to date/.test(pa.stdout) && /Already up to date/.test(pb.stdout), pa.stdout + pb.stdout);

// ---- 6. resuming a stale copy fetches the newer part and says how to load it
fs.appendFileSync(TB, line("B new while A was away", PB));
run(B, ["push", "--session", ID, "--cwd", PB]);
r = hook(A, "session-start", { session_id: ID, transcript_path: TA, cwd: PA, source: "resume" });
check("resume adds the newer entries to the file", has(TA, "B new while A was away"), r.stdout + r.stderr);
check("resume tells Claude to have the user /resume again", /newer entries from PC-B/.test(r.stdout) && /\/resume/.test(r.stdout), r.stdout);
// In the Conversations app (which brought the newest copy first) there is no /resume to ask for.
fs.appendFileSync(TB, line("B newer again", PB));
run(B, ["push", "--session", ID, "--cwd", PB]);
r = run(A, ["hook", "session-start"], { CLAUDE_SYNC_IN_APP: "1" }, JSON.stringify({ session_id: ID, transcript_path: TA, cwd: PA, source: "resume" }));
check("in the app, resume still brings the newer entries, without telling anyone to /resume", has(TA, "B newer again") && !/\/resume/.test(r.stdout), r.stdout + r.stderr);

// ---- 6b. a slow download is finished in the background, never cut off (5 Oct 2026)
fs.appendFileSync(TB, line("B slow one", PB));
run(B, ["push", "--session", ID, "--cwd", PB]);
const IDN = "99999999-aaaa-bbbb-cccc-dddddddddddd";
const slow = { CLAUDE_SYNC_TEST_FETCH_DELAY_MS: "5000", CLAUDE_SYNC_STARTUP_WAIT_MS: "1000", CLAUDE_SYNC_RESUME_WAIT_MS: "30000" };
let s0 = Date.now();
r = spawnSync(process.execPath, [TOOL, "hook", "session-start"], { encoding: "utf8", input: JSON.stringify({ session_id: IDN, transcript_path: tpath(A, PA, IDN), cwd: PA, source: "startup" }), env: envFor(A, slow) });
check("startup returns quickly while a slow download carries on", r.status === 0 && Date.now() - s0 < 4000 && /still downloading/.test(r.stdout), `${Date.now() - s0} ms\n${r.stdout}${r.stderr}`);
// Picking the conversation in /resume while that download still holds the lock: the resume check waits for it.
s0 = Date.now();
r = spawnSync(process.execPath, [TOOL, "hook", "session-start"], { encoding: "utf8", input: JSON.stringify({ session_id: ID, transcript_path: TA, cwd: PA, source: "resume" }), env: envFor(A, { ...slow, CLAUDE_SYNC_TEST_FETCH_DELAY_MS: "0" }) });
check("resume during a running download still gets the newer entries", r.status === 0 && has(TA, "B slow one"), `${Date.now() - s0} ms\n${r.stdout}${r.stderr}`);
check("and the window is told it is behind", /newer entries/.test(r.stdout) && /\/resume/.test(r.stdout), r.stdout);
check("no sync error was logged for it", !/Another sync is still running|time budget/.test(fs.readFileSync(path.join(A.sync, "sync.log"), "utf8").split("\n").slice(-6).join("\n")));
// A lock left behind by a process that no longer exists does not block the next sync.
fs.writeFileSync(path.join(A.sync, "repo.lock"), JSON.stringify({ pid: 2147483646, at: Date.now() }));
s0 = Date.now();
r = run(A, ["pull", "list", "--cwd", PA]);
check("a dead process's lock is ignored", r.status === 0 && Date.now() - s0 < 20000, `${Date.now() - s0} ms\n${r.stdout}${r.stderr}`);

// ---- 7. uploads are debounced, and the last reply still gets uploaded
const ID2 = "22222222-3333-4444-5555-666666666666";
const TA2 = tpath(A, PA, ID2);
fs.writeFileSync(TA2, line("a brand new conversation", PA, ID2));
hook(A, "stop", { session_id: ID2, transcript_path: TA2, cwd: PA });
check("new conversation uploads after its first reply", !!waitFor(() => remoteFile("website", ID2)));
sleep(1500);
fs.appendFileSync(TA2, line("turn two", PA, ID2));
hook(A, "stop", { session_id: ID2, transcript_path: TA2, cwd: PA });
fs.appendFileSync(TA2, line("turn three", PA, ID2));
hook(A, "stop", { session_id: ID2, transcript_path: TA2, cwd: PA });
check("the last reply arrives after the quiet period", !!waitFor(() => remoteFile("website", ID2)?.includes("turn three"), 40));
check("quick replies were batched into one upload", commitsFor(ID2) === 2, `commits: ${commitsFor(ID2)}`);

// ---- 8/9. command-only and scripted sessions are not uploaded
const ID3 = "33333333-4444-5555-6666-777777777777";
const TA3 = tpath(A, PA, ID3);
fs.writeFileSync(TA3, JSON.stringify({ type: "user", message: { role: "user", content: "<command-name>/pull</command-name>" }, sessionId: ID3 }) + "\n" + JSON.stringify({ type: "user", isMeta: true, message: { role: "user", content: "Base directory for this skill: ..." }, sessionId: ID3 }) + "\n");
hook(A, "stop", { session_id: ID3, transcript_path: TA3, cwd: PA });
const ID4 = "44444444-5555-6666-7777-888888888888";
const TA4 = tpath(A, PA, ID4);
fs.writeFileSync(TA4, line("scripted", PA, ID4, { entrypoint: "sdk-cli" }));
hook(A, "stop", { session_id: ID4, transcript_path: TA4, cwd: PA });
sleep(8000);
check("command-only session skipped", !remoteFile("website", ID3));
check("scripted (claude -p) session skipped", !remoteFile("website", ID4));

// ---- 10. session end uploads straight away
fs.appendFileSync(TA2, line("last words", PA, ID2));
const e0 = Date.now();
r = hook(A, "session-end", { session_id: ID2, transcript_path: TA2, cwd: PA });
check("session-end hook returns within its 1.5 s budget", r.status === 0 && Date.now() - e0 < 1500, `${Date.now() - e0} ms`);
check("final state uploaded after the session ended", !!waitFor(() => remoteFile("website", ID2)?.includes("last words")));

// ---- 11. very large transcripts go up in parts and come back intact
const ID5 = "55555555-6666-7777-8888-999999999999";
const TA5 = tpath(A, PA, ID5);
fs.writeFileSync(TA5, line("big one " + "x".repeat(5000), PA, ID5));
r = run(A, ["push", "--session", ID5, "--cwd", PA], { CLAUDE_SYNC_GZIP_OVER_BYTES: "1000" });
check("large transcript stored in parts", r.status === 0 && !!remoteFile("website", ID5, "transcript.parts.json") && !!remoteFile("website", ID5, "transcript.001.jsonl") && !remoteFile("website", ID5, "transcript.jsonl"), r.stdout + r.stderr);
r = run(B, ["pull", ID5, "--cwd", PB]);
check("a transcript in parts pulls back intact", r.status === 0 && fs.readFileSync(path.join(B.claude, "projects", enc(PB), `${ID5}.jsonl`)).equals(fs.readFileSync(TA5)), r.stdout + r.stderr);

// ---- 12-16. listing, renamed folders, link line, current session, unconfigured PC
r = run(B, ["pull", "list", "--cwd", PB]);
check("list shows every conversation", r.status === 0 && (r.stdout.match(/^\s+\d+\. /gm) || []).length === 3, r.stdout);
tpath(B, PB2, "placeholder");
r = run(B, ["pull", "list", "--cwd", PB2]);
check("a folder with another name is matched by its git remote", r.status === 0 && /Test chat about the login page/.test(r.stdout), r.stdout + r.stderr);
r = hook(A, "session-start", { session_id: ID, transcript_path: TA, cwd: PA, source: "compact" });
check("session start prints the conversation's link", r.status === 0 && /Conversation sync is on/.test(r.stdout) && r.stdout.includes(`website/${ID}`), r.stdout);
r = run(B, ["pull", "list", "--cwd", PB, "--current", ID]);
check("the open conversation is not offered", r.status === 0 && !r.stdout.includes(ID), r.stdout);
r = run(pc("pcC"), ["hook", "stop"], {}, JSON.stringify({ session_id: ID, transcript_path: TA, cwd: PA }));
check("hooks are silent when sync is not set up", r.status === 0 && !r.stdout && !r.stderr);

// ---- 17. stale copies under another of this PC's folder names are merged in, then cleared away (H6)
const PBOLD = path.join(T, "pcB-work", "Old Path", "website");
fs.mkdirSync(PBOLD, { recursive: true });
const staleDir = path.join(B.claude, "projects", enc(PBOLD));
fs.mkdirSync(staleDir, { recursive: true });
fs.writeFileSync(path.join(staleDir, `${ID}.jsonl`), line("only in the copy under the old folder name", PBOLD) + fs.readFileSync(TB).subarray(0, 200).toString("utf8"));
fs.appendFileSync(TA, line("A again", PA));
run(A, ["push", "--session", ID, "--cwd", PA]);
hook(B, "session-start", { session_id: "startup-b-3", cwd: PB, source: "startup" });
const dupBackups = path.join(B.sync, "backups", "duplicates", enc(PBOLD));
check("stale duplicate moved out, one copy left", !fs.existsSync(path.join(staleDir, `${ID}.jsonl`)) && has(TB, "A again") && fs.existsSync(dupBackups) && fs.readdirSync(dupBackups).some((f) => f.startsWith(ID)));
check("H6: what only the stale copy had is kept in the copy that stays", has(TB, "only in the copy under the old folder name"));

// ---- 18. an old install inside ~/.claude keeps working, and install.mjs moves it out
const D = pc("pcD");
const legacy = path.join(D.claude, "conversation-sync");
fs.mkdirSync(legacy, { recursive: true });
fs.writeFileSync(path.join(legacy, "config.json"), JSON.stringify({ remote: REMOTE, machine: "PC-D" }));
gitq(["-c", "core.longpaths=true", "clone", "--no-local", "-q", REMOTE, path.join(legacy, "repo")], T);
r = run(D, ["where"]);
check("an old install is still found where it is", r.stdout.trim().toLowerCase() === legacy.toLowerCase(), r.stdout);
fs.writeFileSync(path.join(D.claude, "settings.json"), JSON.stringify({ model: "keep-me", hooks: { Stop: [{ hooks: [{ type: "command", command: `node "${legacy.replace(/\\/g, "/")}/repo/_sync/sync.mjs" hook stop` }] }] } }));
r = spawnSync(process.execPath, [INSTALL], { encoding: "utf8", env: envFor(D) });
const settingsD = JSON.parse(fs.readFileSync(path.join(D.claude, "settings.json"), "utf8"));
const cmds = Object.values(settingsD.hooks).flat().flatMap((g) => g.hooks.map((h) => h.command));
check("install moves the old folder out of the Claude folder", r.status === 0 && fs.existsSync(path.join(D.sync, "repo", ".git")) && !fs.existsSync(path.join(legacy, "config.json")), r.stdout + r.stderr);
const fwd = spawnSync(process.execPath, [path.join(legacy, "repo", "_sync", "sync.mjs"), "where"], { encoding: "utf8", env: envFor(D) });
check("hooks of sessions opened before the move still work", fwd.status === 0 && fwd.stdout.trim().toLowerCase() === D.sync.toLowerCase(), fwd.stdout + fwd.stderr);
// Hooks run the engine next to the installer that ran (the app repository's copy), not one inside the sync folder.
check("install points all three hooks at the installer's engine, once each", cmds.length === 3 && cmds.every((c) => c.includes(`${path.dirname(INSTALL).replace(/\\/g, "/")}/sync.mjs`)), cmds.join("\n"));
check("install keeps the other settings", settingsD.model === "keep-me");
check("install fills in the skills", !fs.readFileSync(path.join(D.claude, "skills", "push", "SKILL.md"), "utf8").includes("{{SYNC}}"));

// ======================================================================
// Version 3: projects by git remote, device registry, per-PC edit logs,
// the app's commands, and PCs still on version 2 working alongside.
// ======================================================================
const jsonOf = (r) => { try { return JSON.parse(r.stdout.trim().split("\n").pop()); } catch { return null; } };
const samePathT = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

// ---- 19. a worktree's chats reach the main folder even when it has chats of its own
const IDW = "66666666-7777-8888-9999-000000000000";
const TBW = tpath(B, PB2, IDW);
fs.writeFileSync(TBW, line("chat from a worktree folder", PB2, IDW));
r = run(B, ["push", "--session", IDW, "--cwd", PB2]);
check("v3: a worktree folder's chat uploads under its own folder name", r.status === 0 && !!remoteFile("website-home", IDW), r.stdout + r.stderr);
r = hook(A, "session-start", { session_id: "startup-a-v3", cwd: PA, source: "startup" });
check("v3: the main folder gets the worktree's chat at startup", has(path.join(A.claude, "projects", enc(PA), `${IDW}.jsonl`), "chat from a worktree folder"), r.stdout + r.stderr);

// ---- 20. device registry rides along with uploads
const devA = remoteFile("_devices", "pc-a.json", "");
const devAJ = devA ? JSON.parse(devA.toString("utf8")) : null;
check("v3: each PC's device file is on GitHub with its engine version", devAJ?.name === "PC-A" && devAJ?.engine === 6 && !!devAJ?.lastPushAt, devA?.toString());
const beforeNoop = commitsFor(ID);
r = run(A, ["push", "--session", ID, "--cwd", PA]);
check("v3: the device file never makes a commit on its own", commitsFor(ID) === beforeNoop && /Already up to date/.test(r.stdout), r.stdout + r.stderr);

// ---- 21. one project per repository
r = run(B, ["list", "--json"]);
let lj = jsonOf(r);
const keys21 = new Set((lj?.sessions || []).filter((s) => s.projectId === "github.com/acme/website").map((s) => s.key));
check("v3: list puts both folder names under one project id", keys21.has("website") && keys21.has("website-home") && lj.sessions.every((s) => s.projectLabel), r.stdout.slice(0, 400) + r.stderr);

// ---- 22. pins and renames from two PCs: the latest edit wins everywhere
r = run(A, ["edit", "--json", "--ops", JSON.stringify([{ session: ID, field: "pinned", value: true }, { session: ID, field: "title", value: "Renamed on A" }])]);
check("v3: an edit is appended to this PC's log and uploaded", r.status === 0 && jsonOf(r)?.pushed === true && remoteFile("_state", "pc-a.jsonl", "")?.toString().includes("Renamed on A"), r.stdout + r.stderr);
sleep(5);
r = run(B, ["edit", "--json", "--ops", JSON.stringify([{ session: ID, field: "title", value: "Renamed on B" }])]);
check("v3: the other PC writes its own log file, no conflict", r.status === 0 && jsonOf(r)?.pushed === true && !!remoteFile("_state", "pc-b.jsonl", ""), r.stdout + r.stderr);
run(A, ["pull-all", "--json", "--no-local"]);
lj = jsonOf(run(A, ["list", "--json"]));
check("v3: the later rename wins on both PCs and the pin survives", lj?.state?.[ID]?.title === "Renamed on B" && lj?.state?.[ID]?.pinned === true, JSON.stringify(lj?.state?.[ID]));
r = run(A, ["edit", "--json", "--ops", JSON.stringify([{ session: ID, field: "title", value: "Renamed on A again" }])]);
run(B, ["pull-all", "--json", "--no-local"]);
const lb = jsonOf(run(B, ["list", "--json"]));
const stA = JSON.parse(fs.readFileSync(path.join(A.sync, "state.json"), "utf8"));
check("v3: a later edit from the first PC wins again (hybrid clock)", lb?.state?.[ID]?.title === "Renamed on A again" && String(stA.hlc).endsWith("pc-a"), JSON.stringify(lb?.state?.[ID]));
// Tags: a tag's record under its own id, and a chat's list of tag ids; invalid values are refused.
const TAG22 = "12121212-3434-4565-8787-909090909090";
r = run(A, ["edit", "--json", "--ops", JSON.stringify([{ session: TAG22, field: "tagName", value: "Bugs" }, { session: TAG22, field: "tagColor", value: "red" }, { session: ID, field: "tags", value: [TAG22] }])]);
const bad22 = jsonOf(run(A, ["edit", "--json", "--ops", JSON.stringify([{ session: ID, field: "tags", value: ["not-an-id"] }, { session: TAG22, field: "tagColor", value: "red" }])]));
run(B, ["pull-all", "--json", "--no-local"]);
const lt = jsonOf(run(B, ["list", "--json"]));
check("v4: tags sync to the other PC", r.status === 0 && lt?.state?.[TAG22]?.tagName === "Bugs" && lt?.state?.[TAG22]?.tagColor === "red" && JSON.stringify(lt?.state?.[ID]?.tags) === JSON.stringify([TAG22]), JSON.stringify([lt?.state?.[TAG22], lt?.state?.[ID]]));
check("v4: an edit with a value the engine can't save is refused whole, not dropped", bad22?.ok === false && bad22?.code === "invalid", JSON.stringify(bad22));

// ---- 23. check: a cheap test for news on GitHub
let ck = jsonOf(run(B, ["check", "--json"]));
check("v3: check says nothing changed right after a sync", ck?.ok === true && ck.changed === false, JSON.stringify(ck));
fs.appendFileSync(TA, line("A posts while B is idle", PA));
run(A, ["push", "--session", ID, "--cwd", PA]);
ck = jsonOf(run(B, ["check", "--json"]));
check("v3: check notices another PC's upload without downloading it", ck?.ok === true && ck.changed === true, JSON.stringify(ck));

// ---- 24. pull-all: everything on this PC, in the right folders, live files left alone
const ID6 = "77777777-8888-9999-aaaa-bbbbbbbbbbbb";
const TA6 = tpath(A, PA, ID6);
fs.writeFileSync(TA6, line("a brand new chat for pull-all", PA, ID6));
run(A, ["push", "--session", ID6, "--cwd", PA]);
fs.utimesSync(TB, new Date(), new Date()); // B's copy of ID looks live
let pa24 = jsonOf(run(B, ["pull-all", "--json"], { CLAUDE_SYNC_LIVE_WINDOW_MS: String(60 * 60_000) }));
check("v3: pull-all downloads a new chat into its project's folder", pa24?.ok && pa24.downloaded.some((d) => d.id === ID6) && fs.existsSync(path.join(B.claude, "projects", enc(PB), `${ID6}.jsonl`)), JSON.stringify(pa24));
check("v3: pull-all leaves a transcript that is being written alone", pa24?.skippedLive?.includes(ID) && !has(TB, "A posts while B is idle"), JSON.stringify(pa24));
const past = new Date(Date.now() - 10 * 60_000);
fs.utimesSync(TB, past, past);
pa24 = jsonOf(run(B, ["pull-all", "--json"], { CLAUDE_SYNC_LIVE_WINDOW_MS: "60000" }));
check("v3: once quiet, pull-all brings it up to date", pa24?.updated?.some((u) => u.id === ID) && has(TB, "A posts while B is idle"), JSON.stringify(pa24));

// ---- 25. delete: a tombstone, gone from GitHub and from other PCs, never uploaded again
const TB6 = path.join(B.claude, "projects", enc(PB), `${ID6}.jsonl`);
if (fs.existsSync(TB6)) fs.utimesSync(TB6, past, past);
r = run(A, ["edit", "--json", "--ops", JSON.stringify([{ session: ID6, field: "deleted", value: true }])]);
check("v3: delete removes the chat from GitHub", jsonOf(r)?.pushed === true && !remoteFile("website", ID6), r.stdout + r.stderr);
pa24 = jsonOf(run(B, ["pull-all", "--json"], { CLAUDE_SYNC_LIVE_WINDOW_MS: "60000" }));
check("v3: other PCs move their copy to the backup folder", !fs.existsSync(TB6) && fs.existsSync(path.join(B.sync, "backups", "deleted", enc(PB), `${ID6}.jsonl`)), JSON.stringify(pa24));
fs.writeFileSync(TB6, line("resurrected copy", PB, ID6));
r = run(B, ["push", "--session", ID6, "--cwd", PB]);
check("v3: a deleted chat is not uploaded again from a stray copy", r.status === 0 && /deleted on another PC/.test(r.stdout) && !remoteFile("website", ID6), r.stdout + r.stderr);

// ---- 26. chats started in the app (Agent SDK) still sync
const ID7 = "88888888-9999-aaaa-bbbb-cccccccccccc";
const TA7 = tpath(A, PA, ID7);
fs.writeFileSync(TA7, line("typed in the Conversations app", PA, ID7, { entrypoint: "sdk-ts" }));
r = run(A, ["push", "--auto", "--session", ID7, "--transcript", TA7, "--cwd", PA], { CLAUDE_SYNC_INCLUDE_HEADLESS: "1" });
check("v3: an app chat uploads when the app marks it", !!waitFor(() => remoteFile("website", ID7), 20), r.stdout + r.stderr);

// ---- 27. status and folders for the app
const st27 = jsonOf(run(A, ["status", "--json"]));
check("v3: status reports engine, devices and nothing waiting to upload", st27?.engine === 6 && st27.devices.some((d) => d.name === "PC-B") && st27.unpushedCommits === 0 && !!st27.lastFetchAt, JSON.stringify(st27).slice(0, 400));
const fo27 = jsonOf(run(B, ["folders", "--json", "--refresh"]));
const pbFolder = fo27?.folders?.["github.com/acme/website"];
check("v3: folders finds where each project lives on this PC", !!pbFolder && (samePathT(pbFolder, PB) || samePathT(pbFolder, PB2)), JSON.stringify(fo27));

// ---- 28. offline: edits are kept and upload later
const remoteAway = REMOTE + ".away";
fs.renameSync(REMOTE, remoteAway);
r = run(A, ["edit", "--json", "--ops", JSON.stringify([{ session: ID, field: "archived", value: true }])]);
const queued = jsonOf(r);
fs.renameSync(remoteAway, REMOTE);
check("v3: an edit made offline is kept on this PC", queued?.ok === true && queued.queued === true, r.stdout + r.stderr);
const pp = jsonOf(run(A, ["push-pending", "--json"]));
check("v3: and uploads with the next sync", pp?.ok === true && remoteFile("_state", "pc-a.jsonl", "")?.toString().includes('"archived"'), JSON.stringify(pp));

// ---- 29. a PC still on version 2 keeps working next to version 3
const OLD = pc("pcOld");
const oldTool = path.join(T, "v2", "sync.mjs");
fs.mkdirSync(path.dirname(oldTool), { recursive: true });
fs.copyFileSync(path.join(HERE, "fixtures", "sync-v2.mjs"), oldTool); // the version 2 engine as shipped on 29 Sep 2026
const runOld = (args, extra = {}, input) => spawnSync(process.execPath, [oldTool, ...args], { encoding: "utf8", input, env: envFor(OLD, extra) });
runOld(["setup", "--remote", REMOTE, "--machine", "PC-Old"]);
const POLD = project("pcOld-work/website");
r = runOld(["hook", "session-start"], {}, JSON.stringify({ session_id: "startup-old", cwd: POLD, source: "startup" }));
check("v2 PC: still downloads with _devices and _state in the repo", r.status === 0 && fs.existsSync(path.join(OLD.claude, "projects", enc(POLD), `${ID}.jsonl`)), r.stdout + r.stderr);
const IDO = "99999999-0000-1111-2222-333333333333";
const TO = tpath(OLD, POLD, IDO);
fs.writeFileSync(TO, line("written on the old PC", POLD, IDO));
r = runOld(["push", "--session", IDO, "--cwd", POLD]);
check("v2 PC: still uploads", r.status === 0 && /Uploaded/.test(r.stdout), r.stdout + r.stderr);
run(A, ["pull-all", "--json", "--no-local"]);
lj = jsonOf(run(A, ["list", "--json"]));
check("v3 PC: sees the old PC's upload in its project", !!lj?.sessions?.some((s) => s.sessionId === IDO && s.projectId === "github.com/acme/website"), JSON.stringify(lj?.sessions?.map((s) => s.sessionId)));

// ---- 30. a chat uploaded without a git remote joins a repository only through the same PC and folder (M2)
const PNOGIT = path.join(T, "pcOld-nogit", "website");
fs.mkdirSync(PNOGIT, { recursive: true }); // same folder name, not a git checkout
const IDN2 = "aaaaaaaa-0000-1111-2222-333333333333";
fs.writeFileSync(tpath(OLD, PNOGIT, IDN2), line("no git remote here", PNOGIT, IDN2));
r = runOld(["push", "--session", IDN2, "--cwd", PNOGIT]);
const PLATER = path.join(T, "pcOld-later", "website");
fs.mkdirSync(PLATER, { recursive: true }); // not a repository yet
const IDN3 = "aaaaaaaa-0000-1111-2222-444444444444";
fs.writeFileSync(tpath(OLD, PLATER, IDN3), line("before this folder was a repository", PLATER, IDN3));
const r30b = runOld(["push", "--session", IDN3, "--cwd", PLATER]);
gitq(["init", "-q"], PLATER);
gitq(["remote", "add", "origin", "https://github.com/Acme/Website"], PLATER);
const IDN4 = "aaaaaaaa-0000-1111-2222-555555555555";
fs.writeFileSync(tpath(OLD, PLATER, IDN4), line("after git init", PLATER, IDN4));
runOld(["push", "--session", IDN4, "--cwd", PLATER]);
run(A, ["pull-all", "--json", "--no-local"]);
lj = jsonOf(run(A, ["list", "--json"]));
const n30 = lj?.sessions?.find((s) => s.sessionId === IDN2);
const n30b = lj?.sessions?.find((s) => s.sessionId === IDN3);
check("M2: a chat without a remote is not given a repository for its folder name alone", r.status === 0 && n30?.gitRemote == null && n30?.projectId === "folder:website", JSON.stringify(n30));
check("M2: it joins the repository another chat from the same PC and folder names", r30b.status === 0 && n30b?.gitRemote == null && n30b?.projectId === "github.com/acme/website", JSON.stringify(n30b));

// ======================================================================
// Review fixes (11 Oct 2026): each check is named after the finding it covers.
// ======================================================================
let uN = 0;
const uline = (text, cwd, id, extra = {}) =>
  JSON.stringify({ type: "user", promptSource: "typed", uuid: `${id.slice(0, 8)}-u${++uN}`, message: { role: "user", content: text }, timestamp: new Date().toISOString(), sessionId: id, cwd, ...extra }) + "\n";
const hostDomain = `${process.platform}:${os.hostname().toLowerCase()}`;
// A failed expectation is reported as a failed check, never as a crash of the whole run.
const readJsonT = (p) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; } };
const sameBytes = (p, buf) => fs.existsSync(p) && fs.readFileSync(p).equals(buf);
const listDir = (d) => (fs.existsSync(d) ? fs.readdirSync(d) : []);
// A Claude Code session running right now on this PC, recorded the way Claude Code records it.
const openIn = (m, id, extra = {}) => {
  const d = path.join(m.claude, "sessions");
  fs.mkdirSync(d, { recursive: true });
  const p = path.join(d, `${process.pid}.json`);
  fs.writeFileSync(p, JSON.stringify({ pid: process.pid, sessionId: id, cwd: PB, kind: "interactive", entrypoint: "cli", pidDomain: hostDomain, ...extra }));
  return () => fs.rmSync(p, { force: true });
};
const remoteGit = (args) => {
  remoteFile("x", "x");
  return sh("git", args, { cwd: REMOTE }).stdout;
};
const runAsync = (m, args, extra = {}) =>
  new Promise((resolve) => {
    const c = spawn(process.execPath, [TOOL, ...args], { env: envFor(m, extra) });
    let o = "";
    let e = "";
    c.stdout.on("data", (d) => (o += d));
    c.stderr.on("data", (d) => (e += d));
    c.on("close", (code) => resolve({ status: code, stdout: o, stderr: e }));
  });

// ---- 31. C1: other PCs' project folders (a cloud-synced ~/.claude) are never written to
const FOREIGN = path.join(B.claude, "projects", "C--Users-cst-other-pc-Documents-Coding-Projects-website");
fs.mkdirSync(FOREIGN, { recursive: true });
// Another PC's folder: a user that exists on no PC that runs this test.
const OTHER_CWD = "C:\\Users\\cst-other-pc\\Documents\\Coding Projects\\website";
const foreignCopy = path.join(FOREIGN, `${ID}.jsonl`);
fs.writeFileSync(foreignCopy, line("written on the Uni PC", OTHER_CWD));
const IDF1 = "f1f1f1f1-0000-4000-8000-000000000001";
fs.writeFileSync(tpath(A, PA, IDF1), line("only in another PC's folder here", PA, IDF1));
run(A, ["push", "--session", IDF1, "--cwd", PA]);
const foreignOnly = path.join(FOREIGN, `${IDF1}.jsonl`);
fs.writeFileSync(foreignOnly, line("Uni PC's copy", OTHER_CWD, IDF1));
const before31 = { a: fs.readFileSync(foreignCopy), b: fs.readFileSync(foreignOnly) };
fs.appendFileSync(TA, line("A writes after the Uni PC copy", PA));
run(A, ["push", "--session", ID, "--cwd", PA]);
let pa31 = jsonOf(run(B, ["pull-all", "--json"]));
hook(B, "session-start", { session_id: "startup-b-31", cwd: PB, source: "startup" });
check("C1: another PC's folder is never written to, moved or merged", sameBytes(foreignCopy, before31.a) && sameBytes(foreignOnly, before31.b), JSON.stringify(pa31));
check("C1: this PC's own copy is updated as usual", has(TB, "A writes after the Uni PC copy"), JSON.stringify(pa31));
check("C1: a conversation only in another PC's folder gets its own copy in this PC's folder", has(path.join(B.claude, "projects", enc(PB), `${IDF1}.jsonl`), "only in another PC's folder here"), JSON.stringify(pa31));
run(A, ["edit", "--json", "--ops", JSON.stringify([{ session: IDF1, field: "deleted", value: true }])]);
pa31 = jsonOf(run(B, ["pull-all", "--json"]));
check("C1: a delete moves only this PC's own copy to the backup folder", sameBytes(foreignOnly, before31.b) && !fs.existsSync(path.join(B.claude, "projects", enc(PB), `${IDF1}.jsonl`)) && pa31?.retired?.includes(IDF1), JSON.stringify(pa31));

// ---- 32. C1: status says when the Claude folder lives inside a cloud folder
const CLOUD = { claude: path.join(T, "cloud", "OneDrive", ".claude"), sync: path.join(T, "pcCloud", "sync") };
fs.mkdirSync(CLOUD.claude, { recursive: true });
const stCloud = jsonOf(run(CLOUD, ["status", "--json"]));
const stA32 = jsonOf(run(A, ["status", "--json"]));
check("C1: status --json reports a Claude folder inside OneDrive", typeof stCloud?.cloudSyncedClaudeDir === "string" && /OneDrive$/i.test(stCloud.cloudSyncedClaudeDir) && stA32?.cloudSyncedClaudeDir === null, JSON.stringify({ c: stCloud?.cloudSyncedClaudeDir, a: stA32?.cloudSyncedClaudeDir }));

// ---- 33. C2: a deleted conversation's backup is never overwritten
const D33 = "d3d3d3d3-0000-4000-8000-000000000001";
const TA33 = tpath(A, PA, D33);
fs.writeFileSync(TA33, line("the original, long conversation", PA, D33) + line("turn 2", PA, D33) + line("turn 3", PA, D33));
run(A, ["push", "--session", D33, "--cwd", PA]);
run(B, ["pull", D33, "--cwd", PB]);
const TB33 = path.join(B.claude, "projects", enc(PB), `${D33}.jsonl`);
fs.appendFileSync(TB33, line("B-only turn never uploaded", PB, D33));
run(A, ["edit", "--json", "--ops", JSON.stringify([{ session: D33, field: "deleted", value: true }])]);
run(B, ["pull-all", "--json"]);
const bk33 = path.join(B.sync, "backups", "deleted", enc(PB), `${D33}.jsonl`);
const first33 = has(bk33, "B-only turn never uploaded") && has(bk33, "turn 3");
// The conversation was still open in a terminal on B, which writes once more and so recreates the file.
fs.writeFileSync(TB33, line("next line from the terminal that still had it open", PB, D33));
fs.mkdirSync(path.join(path.dirname(TB33), D33, "tool-results"), { recursive: true });
fs.writeFileSync(path.join(path.dirname(TB33), D33, "tool-results", "late.txt"), "late output\n");
run(B, ["pull-all", "--json"]);
const show33 = () => (fs.existsSync(bk33) ? fs.readFileSync(bk33, "utf8") : "no backup");
check("C2: the first backup has everything, B's unuploaded turn included", first33, show33());
check("C2: a second retire adds to the backup instead of replacing it", has(bk33, "B-only turn never uploaded") && has(bk33, "the original, long conversation") && has(bk33, "next line from the terminal"), show33());
check("C2: the session folder is set aside too, under a name of its own", !fs.existsSync(path.join(path.dirname(TB33), D33)) && listDir(path.dirname(bk33)).some((f) => f.startsWith(D33) && !f.endsWith(".jsonl")));

// ---- 34. Live: a conversation open in Claude Code on this PC is never written to, moved or deleted
const L34 = "1c1c1c1c-0000-4000-8000-000000000001";
fs.writeFileSync(tpath(A, PA, L34), line("open on B", PA, L34));
run(A, ["push", "--session", L34, "--cwd", PA]);
run(B, ["pull", L34, "--cwd", PB]);
const TB34 = path.join(B.claude, "projects", enc(PB), `${L34}.jsonl`);
fs.appendFileSync(tpath(A, PA, L34), line("A adds while B has it open", PA, L34));
run(A, ["push", "--session", L34, "--cwd", PA]);
const close34 = openIn(B, L34);
const b34 = fs.readFileSync(TB34);
const pa34 = jsonOf(run(B, ["pull-all", "--json"]));
hook(B, "session-start", { session_id: "startup-b-34", cwd: PB, source: "startup" });
const pull34 = run(B, ["pull", L34, "--cwd", PB]);
check("live: pull-all, session start and /pull leave a conversation open in Claude Code alone", sameBytes(TB34, b34) && pa34?.skippedLive?.includes(L34) && pull34.status === 2 && /open in Claude Code/.test(pull34.stderr), JSON.stringify(pa34) + pull34.stdout + pull34.stderr);
const del34 = jsonOf(run(B, ["edit", "--json", "--ops", JSON.stringify([{ session: L34, field: "deleted", value: true }])]));
check("live: it cannot be deleted on the PC where it is open", del34?.ok === false && del34.code === "live", JSON.stringify(del34));
run(A, ["edit", "--json", "--ops", JSON.stringify([{ session: L34, field: "deleted", value: true }])]);
run(B, ["pull-all", "--json"]);
check("live: a delete from another PC waits until it is closed there", fs.existsSync(TB34));
close34();
const close34b = openIn(B, L34, { pidDomain: "win32:another-pc" }); // the same record from another PC (a shared Claude folder)
run(B, ["pull-all", "--json"]);
close34b();
check("live: once closed (another PC's sessions never count) it moves to the backup folder", !fs.existsSync(TB34) && fs.existsSync(path.join(B.sync, "backups", "deleted", enc(PB), `${L34}.jsonl`)));

// ---- 35. C3: two PCs uploading one conversation at the same moment both get through
const S35 = "c3c3c3c3-0000-4000-8000-000000000001";
const TA35 = tpath(A, PA, S35);
fs.writeFileSync(TA35, line("hello from A", PA, S35));
run(A, ["push", "--session", S35, "--cwd", PA]);
run(B, ["pull", S35, "--cwd", PB]);
const TB35 = path.join(B.claude, "projects", enc(PB), `${S35}.jsonl`);
fs.appendFileSync(TA35, line("A continues", PA, S35));
fs.appendFileSync(TB35, line("B continues", PB, S35));
const prePush = path.join(A.sync, "repo", ".git", "hooks", "pre-push");
fs.writeFileSync(prePush, "#!/bin/sh\nsleep 6\nexit 0\n", { mode: 0o755 }); // A's upload is slow; B's lands inside it
const pA35 = runAsync(A, ["push", "--session", S35, "--cwd", PA]);
sleep(2500);
const rB35 = run(B, ["push", "--session", S35, "--cwd", PB]);
const rA35 = await pA35;
fs.rmSync(prePush, { force: true });
const rem35 = remoteFile("website", S35)?.toString() ?? "";
check("C3: both uploads of one conversation at the same moment go through", rB35.status === 0 && rA35.status === 0 && rem35.includes("A continues") && rem35.includes("B continues"), rA35.stdout + rA35.stderr + rB35.stdout);
const stuck35 = sh("git", ["log", "--oneline", "origin/main..HEAD"], { cwd: path.join(A.sync, "repo") }).stdout.trim();
const S35b = "c3c3c3c3-0000-4000-8000-000000000002";
fs.writeFileSync(tpath(A, PA, S35b), line("an unrelated chat afterwards", PA, S35b));
const r35b = run(A, ["push", "--session", S35b, "--cwd", PA]);
check("C3: and syncing carries on afterwards, with nothing stuck", stuck35 === "" && r35b.status === 0 && /Uploaded/.test(r35b.stdout), stuck35 + r35b.stdout + r35b.stderr);

// ---- 36. C3: a delete made offline meets another PC's update of the same conversation
const S36 = "c3c3c3c3-0000-4000-8000-000000000036";
fs.writeFileSync(tpath(A, PA, S36), line("conversation to delete", PA, S36));
run(A, ["push", "--session", S36, "--cwd", PA]);
run(B, ["pull", S36, "--cwd", PB]);
fs.renameSync(REMOTE, remoteAway);
const off36 = jsonOf(run(A, ["edit", "--json", "--ops", JSON.stringify([{ session: S36, field: "deleted", value: true }])]));
fs.renameSync(remoteAway, REMOTE);
fs.appendFileSync(path.join(B.claude, "projects", enc(PB), `${S36}.jsonl`), line("B keeps going", PB, S36));
const up36 = run(B, ["push", "--session", S36, "--cwd", PB]);
const pp36 = jsonOf(run(A, ["push-pending", "--json"]));
const S36b = "c3c3c3c3-0000-4000-8000-000000000037";
fs.writeFileSync(tpath(A, PA, S36b), line("unrelated new chat on A", PA, S36b));
const r36 = run(A, ["push", "--session", S36b, "--cwd", PA]);
check("C3: the offline delete is uploaded although the conversation changed meanwhile", off36?.queued === true && /Updated/.test(up36.stdout) && pp36?.ok === true && !remoteFile("website", S36) && !!remoteFile("_state", "pc-a.jsonl", "")?.toString().includes(S36), JSON.stringify({ off36, pp36 }) + up36.stdout + up36.stderr);
check("C3: and nothing on that PC is stuck afterwards", r36.status === 0 && /Uploaded/.test(r36.stdout), r36.stdout + r36.stderr);

// ---- 37. H1: a session's own files are merged, never replaced
const F37 = "f7f7f7f7-0000-4000-8000-000000000001";
const TA37 = tpath(A, PA, F37);
fs.writeFileSync(TA37, line("files test", PA, F37));
const subA37 = path.join(path.dirname(TA37), F37, "subagents");
fs.mkdirSync(subA37, { recursive: true });
const TOKEN37 = "ghp_" + "b".repeat(36);
fs.writeFileSync(path.join(subA37, "agent-1.jsonl"), line("sub 1 uses " + TOKEN37, PA, F37) + line("sub 2", PA, F37));
fs.mkdirSync(path.join(path.dirname(TA37), F37, "tool-results"), { recursive: true });
fs.writeFileSync(path.join(path.dirname(TA37), F37, "tool-results", "x.txt"), "A's output\n");
run(A, ["push", "--session", F37, "--cwd", PA]);
fs.appendFileSync(path.join(subA37, "agent-1.jsonl"), line("sub 3, not uploaded yet", PA, F37));
run(B, ["pull", F37, "--cwd", PB]);
const TB37 = path.join(B.claude, "projects", enc(PB), `${F37}.jsonl`);
const xB37 = path.join(path.dirname(TB37), F37, "tool-results", "x.txt");
fs.mkdirSync(path.dirname(xB37), { recursive: true });
fs.writeFileSync(xB37, "B's own edited copy\n");
fs.appendFileSync(TB37, line("B continues the main thread", PB, F37));
run(B, ["push", "--session", F37, "--cwd", PB]);
hook(A, "session-start", { session_id: "startup-a-37", cwd: PA, source: "startup" });
const agentA37 = fs.existsSync(path.join(subA37, "agent-1.jsonl")) ? fs.readFileSync(path.join(subA37, "agent-1.jsonl"), "utf8") : "";
check("H1: a download keeps a subagent's lines that were not uploaded yet, and this PC's own text", agentA37.includes("sub 3, not uploaded yet") && agentA37.includes(TOKEN37) && has(TA37, "B continues the main thread"), agentA37);
run(A, ["push", "--session", F37, "--cwd", PA]);
const agentRemote37 = remoteFile("website", F37, path.join("files", "subagents", "agent-1.jsonl"))?.toString() ?? "";
const xRemote37 = remoteFile("website", F37, path.join("files", "tool-results", "x.txt"))?.toString() ?? "";
check("H1: an upload adds the new subagent lines to GitHub's copy, still redacted", agentRemote37.includes("sub 3, not uploaded yet") && agentRemote37.includes("sub 2") && !agentRemote37.includes(TOKEN37), agentRemote37);
hook(B, "session-start", { session_id: "startup-b-37", cwd: PB, source: "startup" });
check("H1: other saved files are never replaced on either side", (fs.existsSync(xB37) ? fs.readFileSync(xB37, "utf8") : "") === "B's own edited copy\n" && xRemote37 === "A's output\n", xRemote37);

// ---- 38. H2: a git lock left behind by a killed git never passes for a finished upload
const S38 = "e2e2e2e2-0000-4000-8000-000000000001";
const TA38 = tpath(A, PA, S38);
fs.writeFileSync(TA38, line("first", PA, S38));
run(A, ["push", "--session", S38, "--cwd", PA]);
const idxLock = path.join(A.sync, "repo", ".git", "index.lock");
fs.writeFileSync(idxLock, "");
fs.appendFileSync(TA38, line("second turn", PA, S38));
const r38 = run(A, ["push", "--session", S38, "--cwd", PA]);
const e38 = jsonOf(run(A, ["edit", "--json", "--ops", JSON.stringify([{ session: S38, field: "pinned", value: true }])]));
check("H2: with a fresh git lock an upload or edit reports failure, never success", r38.status !== 0 && !/Already up to date/.test(r38.stdout) && !remoteFile("website", S38)?.toString().includes("second turn") && e38?.ok === false, r38.stdout + r38.stderr + JSON.stringify(e38));
const old38 = new Date(Date.now() - 5 * 60_000);
fs.utimesSync(idxLock, old38, old38);
const r38b = run(A, ["push", "--session", S38, "--cwd", PA]);
check("H2: a git lock over a minute old is cleared and the upload goes through", r38b.status === 0 && !!remoteFile("website", S38)?.toString().includes("second turn") && !fs.existsSync(idxLock), r38b.stdout + r38b.stderr);

// ---- 39. M1: the sync lock is only taken over from a process that has gone
const lockA = path.join(A.sync, "repo.lock");
fs.writeFileSync(lockA, JSON.stringify({ pid: process.pid, at: Date.now() - 20 * 60_000 }));
const pinOps = JSON.stringify([{ session: ID, field: "pinned", value: false }]);
let e39 = jsonOf(run(A, ["edit", "--json", "--ops", pinOps], { CLAUDE_SYNC_LOCK_WAIT_MS: "1500" }));
check("M1: a lock held by a running process is respected, however long it has been held", e39?.ok === false && e39.code === "busy", JSON.stringify(e39));
fs.writeFileSync(lockA, "");
e39 = jsonOf(run(A, ["edit", "--json", "--ops", pinOps], { CLAUDE_SYNC_LOCK_WAIT_MS: "1500" }));
const blankBusy = e39?.ok === false && e39.code === "busy";
const minuteAgo = new Date(Date.now() - 60_000);
if (fs.existsSync(lockA)) fs.utimesSync(lockA, minuteAgo, minuteAgo);
e39 = jsonOf(run(A, ["edit", "--json", "--ops", pinOps], { CLAUDE_SYNC_LOCK_WAIT_MS: "5000" }));
check("M1: a lock file still being written is waited for, and taken over once clearly abandoned", blankBusy && e39?.ok === true && !fs.existsSync(lockA), JSON.stringify(e39));

// ---- 40. M2: a folder with the same name in another repository gets none of its chats
const PA40 = project("pcA-work/web/website", "https://github.com/sam/site-alpha");
const PB40 = project("pcB-work/other/website", "https://github.com/sam/site-beta");
const W40 = "b40b40b4-0000-4000-8000-000000000001";
fs.writeFileSync(tpath(B, PB40, W40), line("beta-only conversation", PB40, W40));
run(B, ["push", "--session", W40, "--cwd", PB40]);
tpath(A, PA40, "placeholder");
r = hook(A, "session-start", { session_id: "start-a-40", cwd: PA40, source: "startup" });
const pa40 = jsonOf(run(A, ["pull-all", "--json"]));
check("M2: a chat from another repository with the same folder name is not downloaded into it", !fs.existsSync(path.join(A.claude, "projects", enc(PA40), `${W40}.jsonl`)) && !r.stdout.includes("beta-only"), r.stdout + JSON.stringify(pa40));

// ---- 41. M3: a deleted conversation that a version 2 PC uploads again is taken out again
const R41 = "a41a41a4-0000-4000-8000-000000000001";
fs.writeFileSync(tpath(B, PB, R41), line("conversation B will delete", PB, R41));
run(B, ["push", "--session", R41, "--cwd", PB]);
runOld(["pull", R41, "--cwd", POLD]);
run(B, ["edit", "--json", "--ops", JSON.stringify([{ session: R41, field: "deleted", value: true }])]);
fs.appendFileSync(tpath(OLD, POLD, R41), line("old PC carries on", POLD, R41));
const old41 = runOld(["push", "--session", R41, "--cwd", POLD]);
const back41 = !!remoteFile("website", R41);
run(A, ["pull-all", "--json"]);
check("M3: a deleted chat a version 2 PC uploads again is removed by the next version 3 sync", /Uploaded|Updated/.test(old41.stdout) && back41 && !remoteFile("website", R41), old41.stdout + old41.stderr);

// ---- 42. M4: credentials never reach GitHub
const PCRED = project("pcA-work/credrepo", "https://sam:" + "s3cretPassw0rd" + "@github.com/sam/credrepo.git");
const C42 = "c42c42c4-0000-4000-8000-000000000001";
const secrets42 = ["sbp_" + "0123456789abcdef".repeat(3), "xkeysib-" + "a1".repeat(32) + "-AbCdEfGh12345678", "figd_" + "Z".repeat(40), "lin_api_" + "k".repeat(40), "npm_" + "N".repeat(36), "postgres://admin:hunter2pass@db.example.com:5432/app"];
fs.writeFileSync(tpath(A, PCRED, C42), line("keys: " + secrets42.join(" | "), PCRED, C42));
r = run(A, ["push", "--session", C42, "--cwd", PCRED]);
const meta42 = JSON.parse(remoteFile("credrepo", C42, "meta.json")?.toString() || "{}");
const rem42 = remoteFile("credrepo", C42)?.toString() ?? "";
check("M4: a remote URL's password is not stored in meta.json", meta42.gitRemote === "https://github.com/sam/credrepo.git" && !JSON.stringify(meta42).includes("s3cretPassw0rd") && meta42.projectId === "github.com/sam/credrepo", JSON.stringify(meta42));
check("M4: Supabase, Brevo, Figma, Linear and npm tokens and passwords in URLs are redacted", r.status === 0 && secrets42.every((s) => !rem42.includes(s)) && (rem42.match(/\[REDACTED /g) || []).length === secrets42.length && rem42.includes("db.example.com"), rem42);
// The same entry, redacted under older rules on GitHub, is not uploaded a second time.
const C42b = "c42c42c4-0000-4000-8000-000000000002";
const figd = "figd_" + "Q".repeat(40);
fs.writeFileSync(tpath(OLD, POLD, C42b), uline("old PC line with " + figd, POLD, C42b));
runOld(["push", "--session", C42b, "--cwd", POLD]); // version 2 has no Figma pattern
run(A, ["pull", C42b, "--cwd", PA]);
fs.appendFileSync(path.join(A.claude, "projects", enc(PA), `${C42b}.jsonl`), uline("A's reply", PA, C42b));
run(A, ["push", "--session", C42b, "--cwd", PA]);
const rem42b = remoteFile("website", C42b)?.toString() ?? "";
check("M4: an entry already on GitHub under other redaction rules is not added twice (same uuid)", rem42b.split("\n").filter((l) => l.includes("old PC line with")).length === 1 && rem42b.includes("A's reply"), rem42b);

// ---- 43. M11: a transcript too big for GitHub even compressed is never committed
const BIG = "b1b1b1b1-0000-4000-8000-000000000001";
const noise = Buffer.from(Array.from({ length: 6000 }, () => Math.floor(Math.random() * 256))).toString("base64");
fs.writeFileSync(tpath(A, PA, BIG), line("big " + noise, PA, BIG));
const commits43 = remoteGit(["rev-list", "--count", "HEAD"]).trim();
const r43 = run(A, ["push", "--session", BIG, "--cwd", PA], { CLAUDE_SYNC_GZIP_OVER_BYTES: "1000", CLAUDE_SYNC_MAX_FILE_BYTES: "3000" });
const commits43b = remoteGit(["rev-list", "--count", "HEAD"]).trim();
fs.appendFileSync(TA, line("A after the big one", PA));
const r43b = run(A, ["push", "--session", ID, "--cwd", PA]);
check("M11: a transcript too big even compressed is refused with a clear message and no commit", r43.status !== 0 && /too large to upload/.test(r43.stdout + r43.stderr) && commits43b === commits43 && !remoteFile("website", BIG, "transcript.jsonl.gz"), r43.stdout + r43.stderr);
check("M11: other conversations keep uploading", r43b.status === 0 && !!remoteFile("website", ID)?.toString().includes("A after the big one"), r43b.stdout + r43b.stderr);

// ---- 43b. a conversation too big for one file: in parts, only the newest changes, and older engines' files merge in
{
  const P = "b2b2b2b2-0000-4000-8000-000000000001";
  const TP = tpath(A, PA, P);
  const big = { CLAUDE_SYNC_GZIP_OVER_BYTES: "1000", CLAUDE_SYNC_PART_BYTES: "2000" };
  fs.writeFileSync(TP, Array.from({ length: 12 }, (_, i) => line(`part chat ${i} ` + "x".repeat(500), PA, P)).join(""));
  let rp = run(A, ["push", "--session", P, "--cwd", PA], big);
  const man = JSON.parse(remoteFile("website", P, "transcript.parts.json")?.toString() ?? "null");
  check("43b: kept in several parts, each a run of whole lines", rp.status === 0 && man?.parts?.length >= 3 && man.parts.every((p) => p.bytes <= 2000), rp.stdout + rp.stderr + JSON.stringify(man));
  const blob = (n) => remoteGit(["rev-parse", `HEAD:website/${P}/transcript.${n}.jsonl`]).trim();
  const first = blob("001");
  const second = blob("002");
  const lastName = man.parts[man.parts.length - 1].file.slice(11, 14);
  const lastBefore = blob(lastName);
  const commits = commitsFor(P);
  fs.appendFileSync(TP, line("part chat grew", PA, P));
  rp = run(A, ["push", "--session", P, "--cwd", PA], big);
  check("43b: growing, only the newest part is written again", rp.status === 0 && blob("001") === first && blob("002") === second && blob(lastName) !== lastBefore && commitsFor(P) === commits + 1, rp.stdout + rp.stderr);
  // An older engine's single file beside the parts (a PC not yet updated): merged in, then gone.
  const old = path.join(T, "oldpc");
  fs.rmSync(old, { recursive: true, force: true });
  gitq(["-c", "core.longpaths=true", "clone", "--no-local", "-q", REMOTE, old], T);
  fs.writeFileSync(path.join(old, "website", P, "transcript.jsonl"), line("from a PC on the old sync", PA, P));
  gitq(["add", "-A"], old);
  gitq(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "old engine"], old);
  gitq(["push", "-q", "origin", "main"], old);
  fs.appendFileSync(TP, line("part chat after the old PC", PA, P));
  rp = run(A, ["push", "--session", P, "--cwd", PA], big);
  check("43b: an older engine's file beside the parts is merged in and taken away", rp.status === 0 && !remoteFile("website", P, "transcript.jsonl"), rp.stdout + rp.stderr);
  const BP = path.join(B.claude, "projects", enc(PB), `${P}.jsonl`);
  rp = run(B, ["pull", P, "--cwd", PB]);
  const got = fs.existsSync(BP) ? fs.readFileSync(BP, "utf8") : "";
  check("43b: another PC gets all of it, the old PC's line too", rp.status === 0 && got.includes("part chat 0 ") && got.includes("part chat after the old PC") && got.includes("from a PC on the old sync"), rp.stdout + rp.stderr);
  // One an older engine left as too big for GitHub goes up in parts with the next sync, with no new message.
  const Q = "b2b2b2b2-0000-4000-8000-000000000002";
  fs.writeFileSync(tpath(A, PA, Q), Array.from({ length: 6 }, (_, i) => line(`left behind ${i} ` + "y".repeat(500), PA, Q)).join(""));
  const stPathA = path.join(A.sync, "state.json");
  const stA2 = JSON.parse(fs.readFileSync(stPathA, "utf8"));
  stA2.sessions[Q] = { skip: "too-big" };
  fs.writeFileSync(stPathA, JSON.stringify(stA2));
  rp = run(A, ["push-pending", "--json"], big);
  const stA3 = JSON.parse(fs.readFileSync(stPathA, "utf8"));
  // Its list of parts damaged on GitHub: the parts there are joined, so nothing only GitHub had is lost.
  const dmg = path.join(T, "dmgpc");
  fs.rmSync(dmg, { recursive: true, force: true });
  gitq(["-c", "core.longpaths=true", "clone", "--no-local", "-q", REMOTE, dmg], T);
  fs.appendFileSync(path.join(dmg, "website", P, man.parts[man.parts.length - 1].file.replace(/\d{3}/, String(man.parts.length).padStart(3, "0"))), line("only GitHub has this", PA, P));
  fs.writeFileSync(path.join(dmg, "website", P, "transcript.parts.json"), "{ not json");
  gitq(["add", "-A"], dmg);
  gitq(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "damaged"], dmg);
  gitq(["push", "-q", "origin", "main"], dmg);
  fs.appendFileSync(TP, line("after the damage", PA, P));
  rp = run(A, ["push", "--session", P, "--cwd", PA], big);
  rp = run(B, ["pull", P, "--cwd", PB]);
  const got2 = fs.existsSync(BP) ? fs.readFileSync(BP, "utf8") : "";
  check("43b: a damaged list of parts loses nothing GitHub had", rp.status === 0 && got2.includes("only GitHub has this") && got2.includes("after the damage") && !!JSON.parse(remoteFile("website", P, "transcript.parts.json")?.toString() ?? "null")?.parts, rp.stdout + rp.stderr);
  // Left as too big, then gone from this PC: not queued again at every sync.
  const G = "b2b2b2b2-0000-4000-8000-000000000003";
  const stG = JSON.parse(fs.readFileSync(path.join(A.sync, "state.json"), "utf8"));
  stG.sessions[G] = { skip: "too-big" };
  fs.writeFileSync(path.join(A.sync, "state.json"), JSON.stringify(stG));
  run(A, ["push-pending", "--json"], big);
  const stG2 = JSON.parse(fs.readFileSync(path.join(A.sync, "state.json"), "utf8"));
  check("43b: a too-big chat no longer on this PC loses the mark instead of being queued forever", !stG2.sessions[G]?.skip && !stG2.sessions[G]?.pending, JSON.stringify(stG2.sessions[G]));
  check("43b: a chat an older engine left as too big goes up in parts by itself", rp.status === 0 && !!remoteFile("website", Q, "transcript.parts.json") && !stA3.sessions[Q]?.skip && !stA3.sessions[Q]?.pending, rp.stdout + rp.stderr);
}

// ---- 44. Lows
const dev0 = Number(remoteGit(["rev-list", "--count", "HEAD"]).trim());
const an1 = jsonOf(run(A, ["announce", "--json"]));
const an2 = jsonOf(run(A, ["announce", "--json", "--app-version", "9.9.9"]));
const an3 = jsonOf(run(A, ["announce", "--json", "--app-version", "9.9.9"]));
const dev1 = Number(remoteGit(["rev-list", "--count", "HEAD"]).trim());
const devFile = JSON.parse(remoteFile("_devices", "pc-a.json", "")?.toString() || "{}");
check("device file: committed on its own only when a version changes", an1?.nothing === true && an2?.ok === true && !an2.nothing && an3?.nothing === true && dev1 === dev0 + 1 && devFile.app === "9.9.9", JSON.stringify({ an1, an2, an3, dev0, dev1 }));

const L1 = pc("pcL1");
const L2 = pc("pcL2");
run(L1, ["setup", "--remote", REMOTE, "--machine", "Laptop"]);
run(L2, ["setup", "--remote", REMOTE, "--machine", "laptop"]);
const X44 = "4a4a4a4a-0000-4000-8000-000000000001";
const s1 = jsonOf(run(L1, ["edit", "--json", "--ops", JSON.stringify([{ session: X44, field: "pinned", value: true }])]));
const s2 = jsonOf(run(L2, ["edit", "--json", "--ops", JSON.stringify([{ session: X44, field: "archived", value: true }])]));
const logs44 = listDir(path.join(L2.sync, "repo", "_state"));
const l2slug = readJsonT(path.join(L2.sync, "config.json"))?.slug;
const lj44 = jsonOf(run(L2, ["list", "--json"]));
check("slugs: PCs called Laptop and laptop keep separate edit logs", s1?.pushed && s2?.pushed && String(l2slug).startsWith("laptop-") && logs44.includes("laptop.jsonl") && logs44.includes(`${l2slug}.jsonl`) && lj44?.state?.[X44]?.pinned === true && lj44?.state?.[X44]?.archived === true, JSON.stringify({ s1, s2, l2slug, logs44 }));

const evilClone = path.join(T, "evil");
gitq(["-c", "core.longpaths=true", "clone", "--no-local", "-q", REMOTE, evilClone], T);
fs.mkdirSync(path.join(evilClone, "_state"), { recursive: true });
fs.writeFileSync(path.join(evilClone, "_state", "evil.jsonl"), JSON.stringify({ hlc: "999999999999999-0000-evil", pc: "evil", at: new Date().toISOString(), session: "..\\..\\history", field: "deleted", value: true }) + "\n");
gitq(["add", "."], evilClone);
gitq(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "crafted"], evilClone);
gitq(["push", "-q", "origin", "HEAD"], evilClone);
fs.writeFileSync(path.join(B.claude, "history.jsonl"), "{}\n");
const pa44 = jsonOf(run(B, ["pull-all", "--json"]));
check("ids: an edit for something that is not a conversation id is ignored", pa44?.ok === true && fs.existsSync(path.join(B.claude, "history.jsonl")) && !fs.existsSync(path.join(B.sync, "backups", "deleted", "history.jsonl")), JSON.stringify(pa44));

const N44 = pc("pcNew");
fs.mkdirSync(N44.sync, { recursive: true });
fs.writeFileSync(path.join(N44.sync, "config.json"), JSON.stringify({ remote: REMOTE, machine: "PC-New" }));
const [n1, n2] = await Promise.all([runAsync(N44, ["pull-all", "--json", "--no-local"]), runAsync(N44, ["pull-all", "--json", "--no-local"])]);
check("clone: two first syncs at once on a new PC both work, with one clean clone", jsonOf(n1)?.ok === true && jsonOf(n2)?.ok === true && !fs.readdirSync(N44.sync).some((f) => f.includes("incomplete")), n1.stdout + n1.stderr + n2.stdout + n2.stderr);

const X44r = "4e4e4e4e-0000-4000-8000-000000000001";
fs.writeFileSync(tpath(A, PA, X44r), line("to delete and restore", PA, X44r));
run(A, ["push", "--session", X44r, "--cwd", PA]);
run(B, ["pull", X44r, "--cwd", PB]);
const TB44 = path.join(B.claude, "projects", enc(PB), `${X44r}.jsonl`);
run(A, ["edit", "--json", "--ops", JSON.stringify([{ session: X44r, field: "deleted", value: true }])]);
fs.appendFileSync(TB44, line("B writes after the delete", PB, X44r));
const skip44 = run(B, ["push", "--session", X44r, "--cwd", PB]);
run(A, ["edit", "--json", "--ops", JSON.stringify([{ session: X44r, field: "deleted", value: false }])]);
run(B, ["pull-all", "--json", "--no-local"]);
hook(B, "stop", { session_id: X44r, transcript_path: TB44, cwd: PB });
check("restore: a conversation restored after a delete uploads again", /deleted on another PC/.test(skip44.stdout) && !!waitFor(() => remoteFile("website", X44r)?.toString().includes("B writes after the delete"), 30), skip44.stdout + skip44.stderr);

const NR = [
  ["https://github.com/Acme/Website", "github.com/acme/website"],
  ["git@github.com:Acme/Website.git", "github.com/acme/website"],
  ["ssh://git@github.com:2222/Owner/Repo.git", "github.com/owner/repo"],
  ["https://user:tok@github.com/Owner/Repo/", "github.com/owner/repo"],
  ["https://gitlab.com/group/subgroup/repo.git", "gitlab.com/group/subgroup/repo"],
  ["git@gitlab.com:group/subgroup/repo.git", "gitlab.com/group/subgroup/repo"],
  ["https://org@dev.azure.com/org/project/_git/repo", "dev.azure.com/org/project/repo"],
  ["git@ssh.dev.azure.com:v3/org/project/repo", "dev.azure.com/org/project/repo"],
  ["https://org.visualstudio.com/DefaultCollection/project/_git/repo", "dev.azure.com/org/project/repo"],
];
const nrCode = `const e = await import(${JSON.stringify(pathToFileURL(path.join(HERE, "engine.mjs")).href)}); console.log(JSON.stringify(${JSON.stringify(NR.map((x) => x[0]))}.map((u) => e.normaliseRemote(u))));`;
const nr = spawnSync(process.execPath, ["--input-type=module", "-e", nrCode], { encoding: "utf8", env: envFor(A) });
let nrOut = [];
try { nrOut = JSON.parse(nr.stdout.trim()); } catch {}
check("remotes: ssh ports, GitLab subgroups and Azure DevOps each get one spelling", NR.every(([, want], i) => nrOut[i] === want), JSON.stringify(nrOut) + nr.stderr);

// A public repository is refused for conversations: only GitHub's own "private": false counts.
const pubCode = `const e = await import(${JSON.stringify(pathToFileURL(path.join(HERE, "engine.mjs")).href)});
const answer = (status, body) => async () => ({ status, json: async () => body });
const ask = (url, f) => e.isPublicOnGitHub(url, { fetch: f });
const seen = (url, f) => e.githubVisibility(url, { fetch: f });
console.log(JSON.stringify({
  repos: ["https://github.com/Acme/Site.git", "git@github.com:Acme/Site.git", "ssh://git@ssh.github.com:443/Acme/Site.git", "https://gitlab.com/a/b", "file:///C:/x.git"].map((u) => e.githubRepoOf(u)),
  publicRepo: await ask("https://github.com/acme/site", answer(200, { private: false })),
  privateRepo: await ask("https://github.com/acme/site", answer(200, { private: true })),
  notFound: await ask("https://github.com/acme/site", answer(404, {})),
  offline: await ask("https://github.com/acme/site", async () => { throw new Error("offline"); }),
  elsewhere: await ask("https://gitlab.com/a/b", answer(200, { private: false })),
  visibility: [
    await seen("https://github.com/acme/site", answer(200, { private: false })),
    await seen("https://github.com/acme/site", answer(404, {})),
    await seen("https://github.com/acme/site", answer(403, {})),
    await seen("https://github.com/acme/site", async () => { throw new Error("offline"); }),
    await seen("https://gitlab.com/a/b", answer(200, { private: false })),
  ],
}));`;
const pub = spawnSync(process.execPath, ["--input-type=module", "-e", pubCode], { encoding: "utf8", env: envFor(A) });
let pubOut = {};
try { pubOut = JSON.parse(pub.stdout.trim()); } catch {}
check(
  "public repos: only GitHub saying a repository is public refuses it",
  JSON.stringify(pubOut.repos) === JSON.stringify(["acme/site", "acme/site", "acme/site", null, null]) && pubOut.publicRepo === true && pubOut.privateRepo === false && pubOut.notFound === false && pubOut.offline === false && pubOut.elsewhere === false
    && JSON.stringify(pubOut.visibility) === JSON.stringify(["public", "private", "unknown", "unknown", null]),
  pub.stdout + pub.stderr,
);

const P44 = "5a5a5a5a-0000-4000-8000-000000000001";
fs.writeFileSync(tpath(A, PA, P44), line("complete first line", PA, P44));
run(A, ["push", "--session", P44, "--cwd", PA]);
run(B, ["pull", P44, "--cwd", PB]);
const TB44p = path.join(B.claude, "projects", enc(PB), `${P44}.jsonl`);
fs.appendFileSync(TB44p, '{"type":"user","message":{"cont'); // a crash cut this line off
fs.appendFileSync(tpath(A, PA, P44), line("second line from A", PA, P44));
run(A, ["push", "--session", P44, "--cwd", PA]);
run(B, ["pull-all", "--json"]);
const lines44 = (fs.existsSync(TB44p) ? fs.readFileSync(TB44p, "utf8") : "").split("\n").filter(Boolean);
let last44 = null;
try { last44 = JSON.parse(lines44[2]).message.content; } catch {}
check("lines: entries added after a cut-off line stay whole", lines44.length === 3 && last44 === "second line from A", lines44.join("\n"));

// ---- 45. The app's contract: pull-all --skip, and the "app" edit field
const K45 = "6b6b6b6b-0000-4000-8000-000000000001";
fs.writeFileSync(tpath(A, PA, K45), line("app chat", PA, K45));
run(A, ["push", "--session", K45, "--cwd", PA]);
run(B, ["pull", K45, "--cwd", PB]);
fs.appendFileSync(tpath(A, PA, K45), line("newer from A", PA, K45));
run(A, ["push", "--session", K45, "--cwd", PA]);
const TB45 = path.join(B.claude, "projects", enc(PB), `${K45}.jsonl`);
const sk45 = jsonOf(run(B, ["pull-all", "--json", "--skip", `${K45},not-a-uuid`]));
const skipped45 = !has(TB45, "newer from A");
const nsk45 = jsonOf(run(B, ["pull-all", "--json"]));
check("app: pull-all --skip leaves the listed conversations alone", sk45?.ok === true && skipped45 && has(TB45, "newer from A"), JSON.stringify({ sk45, nsk45 }));
const app45 = jsonOf(run(A, ["edit", "--json", "--ops", JSON.stringify([{ session: K45, field: "app", value: true }])]));
run(B, ["pull-all", "--json", "--no-local"]);
const lj45 = jsonOf(run(B, ["list", "--json"]));
check("app: the app field is an edit like the others, merged on every PC", app45?.pushed === true && lj45?.state?.[K45]?.app === true && lj45.sessions.find((s) => s.sessionId === K45)?.edits?.app === true, JSON.stringify(lj45?.state?.[K45]));

// ---- 46. Hooks name the tool from $HOME, so a Claude folder shared between PCs works on each
// (The engine's usual place under a home folder: %LOCALAPPDATA% on Windows, Application Support on a Mac.)
const LOCAL_REL = process.platform === "darwin" ? ["Library", "Application Support"] : ["AppData", "Local"];
const HH = path.join(T, "pcH-home");
const HL = path.join(HH, ...LOCAL_REL);
const HS = path.join(HL, "claude-conversation-sync");
fs.mkdirSync(HS, { recursive: true });
gitq(["-c", "core.longpaths=true", "clone", "--no-local", "-q", REMOTE, path.join(HS, "repo")], T);
fs.writeFileSync(path.join(HS, "config.json"), JSON.stringify({ remote: REMOTE, machine: "PC-H" }));
const envH = { ...baseEnv, USERPROFILE: HH, HOME: HH, LOCALAPPDATA: HL, CLAUDE_CONFIG_DIR: path.join(HH, ".claude") };
delete envH.CLAUDE_SYNC_HOME;
r = spawnSync(process.execPath, [path.join(HS, "repo", "_sync", "install.mjs")], { encoding: "utf8", env: envH });
const sH = readJsonT(path.join(HH, ".claude", "settings.json")) ?? { hooks: {} };
const cmdsH = Object.values(sH.hooks ?? {}).flat().flatMap((g) => g.hooks.map((h) => h.command));
const skillH = fs.existsSync(path.join(HH, ".claude", "skills", "push", "SKILL.md")) ? fs.readFileSync(path.join(HH, ".claude", "skills", "push", "SKILL.md"), "utf8") : "";
const TOOL_H = `"$HOME/${LOCAL_REL.join("/")}/claude-conversation-sync/repo/_sync/sync.mjs"`;
// (A Mac runs it with conversations-node, which needs no Node of its own: see install.mjs.)
const RUN_H = process.platform === "darwin" ? '"$HOME/.local/bin/conversations-node"' : "node";
check("hooks: install names the tool from $HOME when it is in its usual place", r.status === 0 && cmdsH.length === 3 && cmdsH.every((c) => c.startsWith(`${RUN_H} ${TOOL_H} hook `)) && skillH.includes(TOOL_H), r.stdout + r.stderr + cmdsH.join("\n"));
if (process.platform === "darwin") {
  const shim = path.join(HH, ".local", "bin", "conversations-node");
  const st = fs.existsSync(shim) ? fs.statSync(shim) : null;
  check("hooks: on a Mac, conversations-node is written, runnable, and the skills may run only it", !!st && (st.mode & 0o111) !== 0 && fs.readFileSync(shim, "utf8").includes("ELECTRON_RUN_AS_NODE=1") && skillH.includes("allowed-tools: Bash(conversations-node:*)") && skillH.includes(`\`conversations-node ${TOOL_H}`) && !/\bnode:\*/.test(skillH.replace("conversations-node:*", "")), skillH.slice(0, 400));
}
const gitBash = (() => {
  if (process.platform !== "win32") return "sh";
  const ex = spawnSync("git", ["--exec-path"], { encoding: "utf8" }).stdout.trim();
  const b = path.resolve(ex, "..", "..", "..", "bin", "bash.exe");
  return fs.existsSync(b) ? b : null;
})();
if (gitBash) {
  const whereCmd = String(cmdsH[0] ?? "").replace(/ hook session-start$/, " where");
  const msysHome = process.platform === "win32" ? `/${HH[0].toLowerCase()}${HH.slice(2).replace(/\\/g, "/")}` : HH;
  const outs = [HH, msysHome].map((home) => spawnSync(gitBash, ["-c", whereCmd], { encoding: "utf8", env: { ...envH, HOME: home } }));
  check("hooks: Git Bash (the shell Claude Code runs hooks in) finds this PC's own tool from $HOME", outs.every((o) => o.status === 0 && samePathT(o.stdout.trim(), HS)), outs.map((o) => `${o.status} ${o.stdout}${o.stderr}`).join("\n"));
}

// ---- 47. "Upload after a reply" can be 1, 2 or 5 minutes (Settings > Sync)
const q1 = jsonOf(run(A, ["config", "--json", "--set", "uploadQuietSeconds=60"]));
const q2 = jsonOf(run(A, ["config", "--json", "--set", "uploadQuietSeconds=45"]));
const q3 = jsonOf(run(A, ["config", "--json", "--set", "remote=https://example.com/other.git"]));
const q4 = jsonOf(run(A, ["status", "--json"]));
const cfgA = JSON.parse(fs.readFileSync(path.join(A.sync, "config.json"), "utf8"));
check("quiet period: only 60, 120 or 300 seconds can be set, and status reports it", q1?.ok === true && q1.config?.uploadQuietSeconds === 60 && q2?.ok === false && q3?.ok === false && cfgA.uploadQuietSeconds === 60 && cfgA.remote === REMOTE && q4?.uploadQuietSeconds === 60, JSON.stringify({ q1, q2, q3, q4: q4?.uploadQuietSeconds }));
const Q47 = "7c7c7c7c-0000-4000-8000-000000000001";
const TA47 = tpath(A, PA, Q47);
fs.writeFileSync(TA47, line("quiet period test", PA, Q47));
run(A, ["push", "--session", Q47, "--cwd", PA]);
// Last upload 55 s ago: with a 60 s quiet period the next one waits about 5 s. With the
// test default of 4 s it would go at once, and with 120 s it would wait 65 s.
const stPath = path.join(A.sync, "state.json");
const st47 = readJsonT(stPath) ?? { sessions: {} };
st47.sessions[Q47] = { ...(st47.sessions[Q47] || {}), pushedAt: new Date(Date.now() - 55_000).toISOString() };
fs.writeFileSync(stPath, JSON.stringify(st47, null, 2));
fs.appendFileSync(TA47, line("after the reply", PA, Q47));
const t47 = Date.now();
hook(A, "stop", { session_id: Q47, transcript_path: TA47, cwd: PA });
const wait47 = (readJsonT(stPath)?.sessions?.[Q47]?.scheduledUntil ?? 0) - t47;
check("quiet period: the Stop hook waits the chosen period after the last upload", wait47 > 2000 && wait47 < 7000 && !!waitFor(() => remoteFile("website", Q47)?.toString().includes("after the reply"), 30), `waits ${wait47} ms`);
run(A, ["config", "--json", "--set", "uploadQuietSeconds=120"]);

// ======================================================================
// Second review (11 Oct 2026): each check is named after the finding it covers.
// ======================================================================
const stateOf = (m) => readJsonT(path.join(m.sync, "state.json")) ?? { sessions: {} };
const aheadOf = (m) => sh("git", ["rev-list", "--count", "origin/main..HEAD"], { cwd: path.join(m.sync, "repo") }).stdout.trim();
const PROC_START = Math.round(Date.now() - process.uptime() * 1000);
// A lock held by a process that is running right now (this test), written as the engine writes it.
const liveLock = (m, extra = {}) =>
  fs.writeFileSync(path.join(m.sync, "repo.lock"), JSON.stringify({ pid: process.pid, at: Date.now(), start: PROC_START, exe: path.basename(process.execPath).toLowerCase(), up: Math.round(os.uptime()), ...extra }));
const copiesOn = (m, id) => listDir(path.join(m.claude, "projects")).filter((d) => fs.existsSync(path.join(m.claude, "projects", d, `${id}.jsonl`)));

// ---- 48. N4: a commit a conflict sets aside is uploaded again by the same sync
const V48 = "a4a4a4a4-0000-4000-8000-000000000001";
const TA48 = tpath(A, PA, V48);
fs.writeFileSync(TA48, line("V from A", PA, V48));
run(A, ["push", "--session", V48, "--cwd", PA]);
run(B, ["pull", V48, "--cwd", PB]);
fs.writeFileSync(prePush, "#!/bin/sh\nexit 1\n", { mode: 0o755 }); // GitHub refuses A's push for now
fs.appendFileSync(TA48, line("A committed but not pushed", PA, V48));
const r48 = run(A, ["push", "--session", V48, "--cwd", PA]);
fs.rmSync(prePush, { force: true });
const queued48 = aheadOf(A);
fs.appendFileSync(path.join(B.claude, "projects", enc(PB), `${V48}.jsonl`), line("B line on V", PB, V48));
run(B, ["push", "--session", V48, "--cwd", PB]);
const pp48 = jsonOf(run(A, ["push-pending", "--json"]));
const rem48 = remoteFile("website", V48)?.toString() ?? "";
check("N4: an upload committed but refused, then set aside by a conflict, goes up with push-pending", r48.status !== 0 && queued48 !== "0" && pp48?.ok === true && aheadOf(A) === "0" && rem48.includes("A committed but not pushed") && rem48.includes("B line on V") && !stateOf(A).sessions[V48]?.pending, JSON.stringify({ queued48, pp48 }) + rem48);
const U48 = "a4a4a4a4-0000-4000-8000-000000000002";
const TA48u = tpath(A, PA, U48);
fs.writeFileSync(TA48u, line("U from A", PA, U48));
run(A, ["push", "--session", U48, "--cwd", PA]);
run(B, ["pull", U48, "--cwd", PB]);
fs.renameSync(REMOTE, remoteAway);
fs.appendFileSync(TA48u, line("A offline line", PA, U48));
const off48 = run(A, ["push", "--session", U48, "--cwd", PA]);
fs.renameSync(remoteAway, REMOTE);
const waiting48 = stateOf(A).sessions[U48]?.pending;
fs.appendFileSync(path.join(B.claude, "projects", enc(PB), `${U48}.jsonl`), line("B line on U", PB, U48));
run(B, ["push", "--session", U48, "--cwd", PB]);
const pa48 = jsonOf(run(A, ["pull-all", "--json"]));
const rem48u = remoteFile("website", U48)?.toString() ?? "";
check("N4: an upload made offline goes up with the next pull-all, with no new reply needed", off48.status !== 0 && waiting48?.reason === "offline" && pa48?.ok === true && (pa48.reuploaded || []).includes(U48) && rem48u.includes("A offline line") && rem48u.includes("B line on U") && has(TA48u, "B line on U") && !stateOf(A).sessions[U48]?.pending, JSON.stringify({ waiting48, pa48 }) + rem48u);

// ---- 49. N7: a chat that ran in Claude Code itself, or that the app claims, is never skipped as scripted
const X49 = "a7a7a7a7-0000-4000-8000-000000000001";
const T49 = tpath(A, PA, X49);
fs.writeFileSync(T49, line("started through the SDK", PA, X49, { entrypoint: "sdk-ts" }));
run(A, ["push", "--auto", "--session", X49, "--transcript", T49, "--cwd", PA]); // a hook without the app's environment
const skip49 = stateOf(A).sessions[X49]?.skip;
fs.appendFileSync(T49, line("continued in the terminal", PA, X49, { entrypoint: "cli" }));
hook(A, "stop", { session_id: X49, transcript_path: T49, cwd: PA });
const up49 = !!waitFor(() => remoteFile("website", X49)?.toString().includes("continued in the terminal"), 30);
check("N7: a scripted run is skipped until it is carried on in Claude Code itself, then uploads", skip49 === "headless" && up49 && !stateOf(A).sessions[X49]?.skip, JSON.stringify(stateOf(A).sessions[X49]));
const Z49 = "a7a7a7a7-0000-4000-8000-000000000002";
const T49z = tpath(A, PA, Z49);
fs.writeFileSync(T49z, line("an app chat whose first upload did not happen", PA, Z49, { entrypoint: "sdk-ts" }));
run(A, ["edit", "--json", "--ops", JSON.stringify([{ session: Z49, field: "app", value: true }])]);
const z49 = run(A, ["push", "--auto", "--session", Z49, "--transcript", T49z, "--cwd", PA]);
check("N7: a chat the app marked as its own is uploaded by any hook", !!remoteFile("website", Z49) && !stateOf(A).sessions[Z49]?.skip, z49.stdout + z49.stderr + JSON.stringify(stateOf(A).sessions[Z49]));

// ---- 50. N9: an upload that cannot get the lock is queued and retried, never lost
const S50 = "a9a9a9a9-0000-4000-8000-000000000001";
const T50 = tpath(A, PA, S50);
fs.writeFileSync(T50, line("first", PA, S50));
run(A, ["push", "--session", S50, "--cwd", PA]);
const before50 = jsonOf(run(A, ["status", "--json"]));
fs.appendFileSync(T50, line("written while a long download held the lock", PA, S50));
liveLock(A);
const b50 = run(A, ["push", "--auto", "--session", S50, "--transcript", T50, "--cwd", PA], { CLAUDE_SYNC_LOCK_WAIT_MS: "1500" });
const st50 = jsonOf(run(A, ["status", "--json"]));
fs.rmSync(path.join(A.sync, "repo.lock"), { force: true });
check("N9: a hook upload that cannot get the lock is queued, and status counts it as waiting", b50.status === 0 && stateOf(A).sessions[S50]?.pending?.reason === "busy" && st50?.pendingUploads === (before50?.pendingUploads ?? 0) + 1 && st50.unpushedCommits >= 1, JSON.stringify({ before: before50?.pendingUploads, p: st50?.pendingUploads, u: st50?.unpushedCommits }) + b50.stderr);
const pp50 = jsonOf(run(A, ["push-pending", "--json"]));
check("N9: push-pending uploads it once the lock is free", pp50?.ok === true && (pp50.reuploaded || []).includes(S50) && !!remoteFile("website", S50)?.toString().includes("written while a long download held the lock") && !stateOf(A).sessions[S50]?.pending, JSON.stringify(pp50));

// ---- 51. N11: flags without a value never take the next word
const j51 = jsonOf(run(B, ["pull", "--json", ID, "--cwd", PB]));
check("N11: pull --json <id> pulls that conversation, not the folder's newest", j51?.ok === true && j51.id === ID, JSON.stringify(j51));

// ---- 52. N12: install never replaces the first settings backup, and never runs git under a sync
const SH = path.join(HH, ".claude", "settings.json");
const bakFirst = `${SH}.backup-before-conversation-sync`;
const installH = (extra = {}) => spawnSync(process.execPath, [path.join(HS, "repo", "_sync", "install.mjs")], { encoding: "utf8", env: { ...envH, ...extra } });
const backupsH = () => listDir(path.join(HH, ".claude")).filter((f) => f.startsWith("settings.json.backup-"));
const v2Settings = (tag) => JSON.stringify({ model: `keep-${tag}`, hooks: { Stop: [{ hooks: [{ type: "command", command: `node "${HS.replace(/\\/g, "/")}/repo/_sync/sync.mjs" hook stop`, timeout: 15 }] }] } }, null, 2);
fs.rmSync(bakFirst, { force: true });
fs.writeFileSync(SH, v2Settings("one"));
const i52a = installH();
const bak52 = fs.existsSync(bakFirst) ? fs.readFileSync(bakFirst, "utf8") : "";
const i52b = installH();
const after52b = backupsH();
fs.writeFileSync(SH, v2Settings("two"));
const i52c = installH();
const after52c = backupsH();
const dated52 = after52c.filter((f) => f !== path.basename(bakFirst));
check("N12: running install again never replaces the first settings backup", i52a.status === 0 && i52b.status === 0 && bak52.includes("keep-one") && fs.readFileSync(bakFirst, "utf8") === bak52 && after52b.length === 1, after52b.join(", ") + i52b.stdout + i52b.stderr);
check("N12: a later change to the settings gets a dated backup of its own", i52c.status === 0 && dated52.length === 1 && fs.readFileSync(path.join(HH, ".claude", dated52[0]), "utf8").includes("keep-two") && readJsonT(SH)?.model === "keep-two", after52c.join(", "));
const other52 = path.join(T, "other52");
gitq(["-c", "core.longpaths=true", "clone", "--no-local", "-q", REMOTE, other52], T);
fs.writeFileSync(path.join(other52, "n12.txt"), "a newer version on GitHub\n");
gitq(["add", "."], other52);
gitq(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "n12"], other52);
gitq(["push", "-q", "origin", "HEAD"], other52);
const headH = () => sh("git", ["rev-parse", "HEAD"], { cwd: path.join(HS, "repo") }).stdout.trim();
const head52 = headH();
liveLock({ sync: HS });
const i52d = installH({ CLAUDE_SYNC_LOCK_WAIT_MS: "1500" });
const heldHead52 = headH();
fs.rmSync(path.join(HS, "repo.lock"), { force: true });
const i52e = installH();
check("N12: install waits for a sync that is running and never pulls under it", i52d.status !== 0 && /still running/i.test(i52d.stdout + i52d.stderr) && heldHead52 === head52 && i52e.status === 0 && headH() !== head52 && fs.existsSync(path.join(HS, "repo", "n12.txt")), i52d.stdout + i52d.stderr + i52e.stdout + i52e.stderr);

// ---- 53. N14: a lock is respected only while the process that took it still holds it
const tryEdit53 = () => jsonOf(run(A, ["edit", "--json", "--ops", JSON.stringify([{ session: ID, field: "pinned", value: true }])], { CLAUDE_SYNC_LOCK_WAIT_MS: "1500" }));
liveLock(A, { up: Math.round(os.uptime()) + 100_000 }); // taken before the PC last started
const e53a = tryEdit53();
liveLock(A, { at: Date.now() - 20 * 60_000, start: PROC_START - 3_600_000 }); // the id now belongs to a process that started later
const e53b = tryEdit53();
liveLock(A, { at: Date.now() - 20 * 60_000, exe: "notepad.exe" }); // ... or to another program
const e53c = tryEdit53();
liveLock(A, { at: Date.now() - 20 * 60_000 }); // still its own process, after a long time
const e53d = tryEdit53();
fs.rmSync(path.join(A.sync, "repo.lock"), { force: true });
check("N14: a lock taken before the PC restarted is taken over", e53a?.ok === true, JSON.stringify(e53a));
check("N14: a lock whose process id now belongs to another process is taken over", e53b?.ok === true && e53c?.ok === true, JSON.stringify({ e53b, e53c }));
check("N14: a lock its own process still holds is respected, however long", e53d?.ok === false && e53d.code === "busy", JSON.stringify(e53d));

// ---- 54. N5: a project folder that only holds downloaded conversations is still this PC's
const N5DIR = path.join(T, "pcB-work", "n5 project"); // a folder on this PC; no conversation was ever written from it
fs.mkdirSync(N5DIR, { recursive: true });
const N5ID = "a5a5a5a5-0000-4000-8000-000000000005";
const TA54 = tpath(A, PA, N5ID);
fs.writeFileSync(TA54, line("written on A", PA, N5ID));
run(A, ["push", "--session", N5ID, "--cwd", PA]);
const n5Folder = path.join(B.claude, "projects", enc(N5DIR));
fs.mkdirSync(n5Folder, { recursive: true });
const n5Copy = path.join(n5Folder, `${N5ID}.jsonl`);
fs.copyFileSync(TA54, n5Copy); // downloaded here earlier: every line in it was written on A
fs.appendFileSync(TA54, line("newer on A", PA, N5ID));
run(A, ["push", "--session", N5ID, "--cwd", PA]);
const pa54 = jsonOf(run(B, ["pull-all", "--json"]));
check("N5: a folder holding only downloaded conversations is updated in place, with no second copy", has(n5Copy, "newer on A") && copiesOn(B, N5ID).length === 1, JSON.stringify({ pa54, copies: copiesOn(B, N5ID) }));
// New downloads also go into such a folder when it is the only one this PC has for the project.
const PC54 = project("pcC-work/n5-only/site54", "https://github.com/sam/site54");
const C54 = pc("pcC54");
run(C54, ["setup", "--remote", REMOTE, "--machine", "PC-C54"]);
const D54a = "a5a5a5a5-0000-4000-8000-000000000054";
const D54b = "a5a5a5a5-0000-4000-8000-000000000055";
const PA54 = project("pcA-work/site54", "https://github.com/sam/site54");
fs.writeFileSync(tpath(A, PA54, D54a), line("first site54 chat", PA54, D54a));
run(A, ["push", "--session", D54a, "--cwd", PA54]);
const c54Folder = path.join(C54.claude, "projects", enc(PC54));
fs.mkdirSync(c54Folder, { recursive: true });
fs.copyFileSync(tpath(A, PA54, D54a), path.join(c54Folder, `${D54a}.jsonl`)); // only lines written on A
fs.writeFileSync(tpath(A, PA54, D54b), line("second site54 chat", PA54, D54b));
run(A, ["push", "--session", D54b, "--cwd", PA54]);
const pc54 = jsonOf(run(C54, ["pull-all", "--json"]));
check("N5: new conversations download into a project folder that only holds downloaded ones", has(path.join(c54Folder, `${D54b}.jsonl`), "second site54 chat"), JSON.stringify(pc54));

// ======================================================================
// Third review (11 Oct 2026): state writes, stranded uploads and commits.
// ======================================================================
const ENGINE_URL = pathToFileURL(path.join(HERE, "engine.mjs")).href;

// ---- 55. state.json: three processes writing 300 updates each lose nothing and never crash
const S55 = pc("pcS55");
fs.mkdirSync(S55.sync, { recursive: true });
fs.writeFileSync(path.join(S55.sync, "config.json"), JSON.stringify({ remote: REMOTE, machine: "PC-S55" }));
fs.writeFileSync(path.join(S55.sync, "state.json"), JSON.stringify({ sessions: { keep: { pushedAt: "x" } } }));
const N55 = 300;
const P55 = "55555555-0000-4000-8000-000000000055";
const child55 = `const e = await import(${JSON.stringify(ENGINE_URL)}); const key = process.argv[1]; let errs = 0;
for (let i = 0; i < ${N55}; i++) { try { if (key === "pending") e.markPending(${JSON.stringify(P55)}, { transcript: "t", cwd: "c", reason: "r" + i }); else e.patchSession(key, { n: i }); } catch (err) { errs++; } }
console.log(errs);`;
const kids55 = await Promise.all(
  ["sess-A", "sess-B", "pending"].map(
    (k) =>
      new Promise((resolve) => {
        const c = spawn(process.execPath, ["--input-type=module", "-e", child55, k], { env: envFor(S55) });
        let o = "";
        let e = "";
        c.stdout.on("data", (d) => (o += d));
        c.stderr.on("data", (d) => (e += d));
        c.on("close", () => resolve({ k, errs: Number(o.trim()), stderr: e }));
      }),
  ),
);
const st55 = readJsonT(path.join(S55.sync, "state.json")) ?? { sessions: {} };
check("state: three processes writing at once lose no update", st55.sessions["sess-A"]?.n === N55 - 1 && st55.sessions["sess-B"]?.n === N55 - 1 && st55.sessions[P55]?.pending?.reason === `r${N55 - 1}` && st55.sessions.keep?.pushedAt === "x", JSON.stringify(st55.sessions));
check("state: no writer ever fails on a rename over an open file", kids55.every((k) => k.errs === 0 && !k.stderr), JSON.stringify(kids55));

// ---- 56. install: a conflict found during the upgrade keeps the stranded upload for the next sync
const I56 = pc("pcI56");
const HI = path.join(T, "pcI56-home");
const HIL = path.join(HI, ...LOCAL_REL);
const HIS = path.join(HIL, "claude-conversation-sync");
fs.mkdirSync(HIS, { recursive: true });
gitq(["-c", "core.longpaths=true", "clone", "--no-local", "-q", REMOTE, path.join(HIS, "repo")], T);
gitq(["config", "user.name", "i"], path.join(HIS, "repo"));
gitq(["config", "user.email", "i@i"], path.join(HIS, "repo"));
fs.writeFileSync(path.join(HIS, "config.json"), JSON.stringify({ remote: REMOTE, machine: "PC-I56" }));
const PI56 = path.join(HI, "work", "website");
fs.mkdirSync(PI56, { recursive: true });
gitq(["init", "-q"], PI56);
gitq(["remote", "add", "origin", "https://github.com/Acme/Website"], PI56);
const envI = { ...baseEnv, USERPROFILE: HI, HOME: HI, LOCALAPPDATA: HIL, CLAUDE_CONFIG_DIR: path.join(HI, ".claude"), CLAUDE_SYNC_LIVE_WINDOW_MS: "1" };
delete envI.CLAUDE_SYNC_HOME;
const runI = (args, input) => spawnSync(process.execPath, [path.join(HIS, "repo", "_sync", "sync.mjs"), ...args], { encoding: "utf8", input, env: envI });
const X56 = "56565656-0000-4000-8000-000000000056";
const TI56 = path.join(HI, ".claude", "projects", enc(PI56), `${X56}.jsonl`);
fs.mkdirSync(path.dirname(TI56), { recursive: true });
fs.writeFileSync(TI56, line("X first on I", PI56, X56));
runI(["push", "--session", X56, "--cwd", PI56]);
run(B, ["pull", X56, "--cwd", PB]);
// GitHub refuses the push: the upload is committed on I but stranded. Then B changes the chat.
const deny56 = path.join(REMOTE, "hooks", "pre-receive");
fs.writeFileSync(deny56, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
fs.appendFileSync(TI56, line("stranded line on I", PI56, X56));
runI(["push", "--session", X56, "--cwd", PI56]);
fs.unlinkSync(deny56);
fs.appendFileSync(path.join(B.claude, "projects", enc(PB), `${X56}.jsonl`), line("B meanwhile", PB, X56));
run(B, ["push", "--session", X56, "--cwd", PB]);
// A wedged rebase, as an older engine left it, with no pending marker in state.json.
const reb56 = sh("git", ["pull", "--rebase", "-q"], { cwd: path.join(HIS, "repo"), allowFail: true });
const stI = readJsonT(path.join(HIS, "state.json")) ?? { sessions: {} };
delete stI.sessions[X56]?.pending;
fs.writeFileSync(path.join(HIS, "state.json"), JSON.stringify(stI));
const i56 = spawnSync(process.execPath, [path.join(HIS, "repo", "_sync", "install.mjs")], { encoding: "utf8", env: envI });
const pend56 = readJsonT(path.join(HIS, "state.json"))?.sessions?.[X56]?.pending;
const pp56 = jsonOf(runI(["push-pending", "--json"]));
const rem56 = remoteFile("website", X56)?.toString() ?? "";
check("install: a conflict found during the upgrade marks the stranded upload as waiting", reb56.status !== 0 && i56.status === 0 && pend56?.reason === "conflict", i56.stdout + i56.stderr + JSON.stringify(pend56));
check("install: ...and the next sync uploads it", pp56?.ok === true && rem56.includes("stranded line on I") && rem56.includes("B meanwhile"), JSON.stringify(pp56) + rem56);

// ---- 57. an upload that throws is remembered as waiting
const X57 = "57575757-0000-4000-8000-000000000057";
const TA57 = tpath(A, PA, X57);
fs.writeFileSync(TA57, line("X first", PA, X57));
run(A, ["push", "--session", X57, "--cwd", PA]);
fs.appendFileSync(TA57, line("X second", PA, X57));
// On GitHub, a folder sits where the conversation's meta.json should be (committed, so a
// clean-up of the working copy keeps it): writing the file throws in the middle of the upload.
const evil57 = path.join(T, "evil57");
fs.rmSync(evil57, { recursive: true, force: true });
gitq(["-c", "core.longpaths=true", "clone", "--no-local", "-q", REMOTE, evil57], T);
const metaDir57 = path.join(evil57, "website", X57, "meta.json");
fs.rmSync(metaDir57, { force: true });
fs.mkdirSync(metaDir57);
fs.writeFileSync(path.join(metaDir57, "x"), "x");
gitq(["add", "-A"], evil57);
gitq(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "meta.json is a folder"], evil57);
gitq(["push", "-q", "origin", "HEAD"], evil57);
const r57 = run(A, ["push", "--auto", "--session", X57, "--transcript", TA57, "--cwd", PA]);
const pend57 = stateOf(A).sessions[X57]?.pending;
fs.rmSync(metaDir57, { recursive: true, force: true });
gitq(["add", "-A"], evil57);
gitq(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "meta.json removed"], evil57);
gitq(["push", "-q", "origin", "HEAD"], evil57);
const pp57 = jsonOf(run(A, ["push-pending", "--json"]));
check("upload: an upload that throws is remembered and uploaded by the next sync", r57.status === 0 && pend57?.reason === "failed" && pp57?.ok === true && !!remoteFile("website", X57)?.toString().includes("X second"), r57.stderr + JSON.stringify({ pend57, pp57 }));

// ---- 58. a commit left between "git commit" and "git push" is pushed by any sync
const X58 = "58585858-0000-4000-8000-000000000058";
const TA58 = tpath(A, PA, X58);
fs.writeFileSync(TA58, line("X first", PA, X58));
run(A, ["push", "--session", X58, "--cwd", PA]);
fs.appendFileSync(TA58, line("X second, crash after commit", PA, X58));
const stBefore58 = fs.readFileSync(stPath, "utf8");
fs.writeFileSync(deny56, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
run(A, ["push", "--session", X58, "--cwd", PA]);
fs.unlinkSync(deny56);
fs.writeFileSync(stPath, stBefore58); // what a crash right after "git commit" leaves: no marker at all
const setup58 = aheadOf(A) === "1";
run(A, ["pull-all", "--json"]);
const afterPullAll58 = aheadOf(A);
fs.appendFileSync(TA58, line("X third, crash again", PA, X58));
fs.writeFileSync(deny56, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
run(A, ["push", "--session", X58, "--cwd", PA]);
fs.unlinkSync(deny56);
fs.writeFileSync(stPath, stBefore58);
hook(A, "session-start", { session_id: "58585858-0000-4000-8000-000000000059", cwd: PA, source: "startup" });
const afterStart58 = waitFor(() => (aheadOf(A) === "0" ? "0" : null), 20);
check("stranded commit: pull-all pushes it", setup58 && afterPullAll58 === "0" && !!remoteFile("website", X58)?.toString().includes("crash after commit"), `${setup58} ${afterPullAll58}`);
check("stranded commit: a session start's background worker pushes it", afterStart58 === "0" && !!remoteFile("website", X58)?.toString().includes("crash again"), aheadOf(A));

// ---- 59. a transcript dated in the future (the clock was set back) is not live for ever
const X59 = "59595959-0000-4000-8000-000000000059";
fs.writeFileSync(tpath(A, PA, X59), line("X from A", PA, X59));
run(A, ["push", "--session", X59, "--cwd", PA]);
run(B, ["pull", X59, "--cwd", PB]);
const TB59 = path.join(B.claude, "projects", enc(PB), `${X59}.jsonl`);
const future = new Date(Date.now() + 2 * 3600_000);
fs.utimesSync(TB59, future, future);
fs.appendFileSync(tpath(A, PA, X59), line("newer on A", PA, X59));
run(A, ["push", "--session", X59, "--cwd", PA]);
const pa59 = jsonOf(run(B, ["pull-all", "--json"], { CLAUDE_SYNC_LIVE_WINDOW_MS: "120000" }));
check("live: a transcript dated hours in the future is not treated as live", has(TB59, "newer on A") && !pa59?.skippedLive?.includes(X59), JSON.stringify(pa59));

// ---- shared rules: one file every chat on every PC reads
{
  const rulesA = path.join(A.sync, "repo", "_shared", "CLAUDE.md");
  fs.mkdirSync(path.dirname(rulesA), { recursive: true });
  fs.writeFileSync(rulesA, "# Rules\n\nAlways start Chrome yourself.\n");
  const st1 = jsonOf(run(A, ["rules", "--json"]));
  check("rules: status sees an edit that is not on GitHub yet", st1?.ok && st1.modified && st1.path.endsWith(path.join("_shared", "CLAUDE.md")), JSON.stringify(st1));
  const up = jsonOf(run(A, ["rules", "--push", "--json"]));
  const st2 = jsonOf(run(A, ["rules", "--json"]));
  check("rules: --push uploads it, and status is then clean", up?.ok && !up.nothing && st2?.ok && !st2.modified && !st2.unpushed, JSON.stringify({ up, st2 }));
  // Any sync on the other PC brings it: here a pull-all (a session start does the same in the background).
  const r60 = jsonOf(run(B, ["pull-all", "--json"]));
  const rulesB = path.join(B.sync, "repo", "_shared", "CLAUDE.md");
  check("rules: the other PC has the file after its next sync", r60?.ok && fs.existsSync(rulesB) && fs.readFileSync(rulesB, "utf8").includes("start Chrome"), JSON.stringify({ r60, up, exists: fs.existsSync(rulesB) }));
  // An edit goes up with an ordinary upload too, with no separate step.
  fs.mkdirSync(path.dirname(rulesB), { recursive: true });
  fs.appendFileSync(rulesB, "\nNever use em dashes.\n");
  const X60 = "66666666-7777-8888-9999-bbbbbbbbbbbb";
  fs.writeFileSync(tpath(B, PB, X60), line("rules ride along", PB, X60));
  run(B, ["push", "--session", X60, "--cwd", PB]);
  run(A, ["pull-all", "--json"]);
  check("rules: an edit rides along with the next conversation upload", fs.readFileSync(rulesA, "utf8").includes("em dashes"), fs.readFileSync(rulesA, "utf8"));
  check("rules: the _shared folder is never read as a project", !jsonOf(run(A, ["list", "--json"]))?.sessions?.some((s) => s.key === "_shared"));
  // The installer adds the import line to the global CLAUDE.md once.
  const globalH = path.join(HH, ".claude", "CLAUDE.md");
  const i60a = installH();
  const i60b = installH();
  const text60 = fs.existsSync(globalH) ? fs.readFileSync(globalH, "utf8") : "";
  const importLines = text60.split("\n").filter((l) => l.startsWith("@") && l.includes("_shared/CLAUDE.md"));
  check("rules: install adds one import line to the global CLAUDE.md, and only once", i60a.status === 0 && i60b.status === 0 && importLines.length === 1 && text60.includes("# Rules shared with my other PCs"), text60 + i60a.stderr + i60b.stderr);
  check("rules: the import names the file from ~ so it works under any user name", importLines[0]?.startsWith("@~/") || importLines[0]?.startsWith("@/") || /^@[A-Za-z]:\//.test(importLines[0] ?? ""), importLines[0] ?? "");
}

// ---- 60b. deleting a conversation the Conversations app just wrote to (and closed)
{
  const D62 = "62626262-0000-4000-8000-000000000062";
  fs.writeFileSync(tpath(A, PA, D62), line("written by the app just now", PA, D62));
  run(A, ["push", "--session", D62, "--cwd", PA]);
  const del = (extra = [], env = {}) => jsonOf(run(A, ["edit", "--json", "--ops", JSON.stringify([{ session: D62, field: "deleted", value: true }]), ...extra], env));
  // The two-minute "written just now" check is off in these tests unless asked for.
  const plainDel = del([], { CLAUDE_SYNC_LIVE_WINDOW_MS: "120000" });
  check("delete: refused right after a write (something may still have it open)", plainDel && !plainDel.ok && plainDel.code === "live", JSON.stringify(plainDel));
  // A Claude Code process that still has it open (its session file, a live pid) always stops it.
  const sessions = path.join(A.claude, "sessions");
  fs.mkdirSync(sessions, { recursive: true });
  const held = path.join(sessions, `${process.pid}.json`);
  fs.writeFileSync(held, JSON.stringify({ pid: process.pid, sessionId: D62 }));
  const heldDel = del(["--written-by", String(Date.now())]);
  check("delete: --written-by still refuses while a Claude Code process has it open", heldDel && !heldDel.ok && heldDel.code === "live", JSON.stringify(heldDel));
  fs.rmSync(held, { force: true });
  // Written after the app closed it (a terminal): still refused.
  const closedAt = Date.now() - 10_000;
  const laterDel = del(["--written-by", String(closedAt)], { CLAUDE_SYNC_LIVE_WINDOW_MS: "120000" });
  check("delete: a write after the app closed it still stops it", laterDel && !laterDel.ok && laterDel.code === "live", JSON.stringify(laterDel));
  // Only the app's own writes (before it closed it): deleted, the two-minute check on.
  const okDel = del(["--written-by", String(Date.now())], { CLAUDE_SYNC_LIVE_WINDOW_MS: "120000" });
  check("delete: when only the app wrote to it (before closing it), it deletes", okDel?.ok === true, JSON.stringify(okDel));
}

// ---- 61. workspaces: --sync-home, and the shared list of workspaces
{
  // A hook names its folder with an argument: it wins over the environment, in any shell.
  const other = path.join(T, "ws-sync-home");
  const w61 = run(A, ["where", "--sync-home", other]);
  check("workspaces: --sync-home chooses the sync folder", w61.stdout.trim() === other, w61.stdout + w61.stderr);
  // Two PCs add different workspaces at once: both are kept, one file each.
  const s1 = jsonOf(run(A, ["share-workspace", "--id", "work", "--name", "Work", "--remote", "https://github.com/you/work-conversations", "--json"]));
  const s2 = jsonOf(run(B, ["share-workspace", "--id", "other", "--name", "Other", "--remote", "https://github.com/you/other-conversations", "--json"]));
  run(A, ["pull-all", "--json"]);
  run(B, ["pull-all", "--json"]);
  const dirOf = (m) => path.join(m.sync, "repo", "_shared", "workspaces");
  const names = (m) => (fs.existsSync(dirOf(m)) ? fs.readdirSync(dirOf(m)).sort().join(",") : "");
  check("workspaces: two PCs sharing different workspaces keep both", s1?.ok && s2?.ok && names(A) === "other.json,work.json" && names(B) === "other.json,work.json", JSON.stringify({ s1, s2, a: names(A), b: names(B) }));
  const y = JSON.parse(fs.readFileSync(path.join(dirOf(B), "work.json"), "utf8"));
  check("workspaces: an entry holds its id, name and repository", y.id === "work" && y.name === "Work" && y.remote === "https://github.com/you/work-conversations", JSON.stringify(y));
  const bad = jsonOf(run(A, ["share-workspace", "--id", "../x", "--name", "X", "--remote", "https://github.com/you/x", "--json"]));
  check("workspaces: an id that isn't a plain name is refused", bad && !bad.ok && !fs.existsSync(path.join(T, "pcA", "sync", "repo", "_shared", "x.json")), JSON.stringify(bad));
  check("workspaces: the _shared folder is still never read as a project", !jsonOf(run(A, ["list", "--json"]))?.sessions?.some((s) => s.key === "_shared"));
}

// ---- a chat kept under a folder this PC doesn't use moves to the one chosen for it
{
  const IDM = "99999999-1111-4111-8111-999999999999";
  const TA = tpath(A, PA, IDM);
  fs.writeFileSync(TA, line("from the first PC", PA, IDM) + line("a second line", PA, IDM));
  check("move: the chat is on GitHub", jsonOf(run(A, ["push", "--session", IDM, "--cwd", PA, "--json"]))?.ok);
  // PC B has a copy under its usual folder, with an entry GitHub doesn't have yet, and a file beside it.
  const TB = tpath(B, PB, IDM);
  fs.writeFileSync(TB, fs.readFileSync(TA, "utf8") + line("only on this PC", PB, IDM));
  fs.mkdirSync(TB.replace(/\.jsonl$/, ""), { recursive: true });
  fs.writeFileSync(path.join(TB.replace(/\.jsonl$/, ""), "note.txt"), "keep me");
  const old = Date.now() - 10 * 60_000;
  fs.utimesSync(TB, old / 1000, old / 1000);
  const chosen = project("pcB-work/Downloads");
  const plain = jsonOf(run(B, ["pull", IDM, "--cwd", chosen, "--json"], { CLAUDE_SYNC_LIVE_WINDOW_MS: "1000" }));
  check("move: without being asked it stays where it is", plain?.ok && plain.dest === TB, JSON.stringify(plain));
  const r = jsonOf(run(B, ["pull", IDM, "--cwd", chosen, "--json", "--into-cwd"], { CLAUDE_SYNC_LIVE_WINDOW_MS: "1000" }));
  const dest = r?.dest ?? "";
  check("move: asked, it lands in the chosen folder's own place", r?.ok && path.basename(path.dirname(dest)) === chosen.replace(/[^A-Za-z0-9]/g, "-"), JSON.stringify(r));
  const text = dest && fs.existsSync(dest) ? fs.readFileSync(dest, "utf8") : "";
  check("move: nothing is lost, GitHub's entries and this PC's own", text.includes("from the first PC") && text.includes("a second line") && text.includes("only on this PC"), text.slice(0, 200));
  check("move: the old copy is gone (one writer)", !fs.existsSync(TB));
  check("move: the files beside it come along", fs.existsSync(path.join(dest.replace(/\.jsonl$/, ""), "note.txt")));
  const again = jsonOf(run(B, ["pull", IDM, "--cwd", chosen, "--json", "--into-cwd"], { CLAUDE_SYNC_LIVE_WINDOW_MS: "1000" }));
  check("move: asking again changes nothing", again?.ok && again.dest === dest && again.status === "same", JSON.stringify(again));
  // Right after a download: the file was just written, which only stops a move if something has it open.
  const IDN = "88888888-1111-4111-8111-888888888888";
  const TA2 = tpath(A, PA, IDN);
  fs.writeFileSync(TA2, line("first", PA, IDN));
  run(A, ["push", "--session", IDN, "--cwd", PA, "--json"]);
  const TB2 = tpath(B, PB, IDN);
  fs.writeFileSync(TB2, line("first", PA, IDN));
  const old2 = Date.now() - 10 * 60_000;
  fs.utimesSync(TB2, old2 / 1000, old2 / 1000);
  fs.appendFileSync(TA2, line("newer on GitHub", PA, IDN));
  run(A, ["push", "--session", IDN, "--cwd", PA, "--json"]);
  const live = { CLAUDE_SYNC_LIVE_WINDOW_MS: "120000" };
  const first = jsonOf(run(B, ["pull", IDN, "--cwd", chosen, "--json"], live));
  check("move: the download first writes to the old copy", first?.ok && first.status === "updated" && first.dest === TB2, JSON.stringify(first));
  const movedNow = jsonOf(run(B, ["pull", IDN, "--cwd", chosen, "--json", "--into-cwd"], live));
  check("move: straight after that download it still moves", movedNow?.ok && !fs.existsSync(TB2) && fs.readFileSync(movedNow.dest, "utf8").includes("newer on GitHub"), JSON.stringify(movedNow));
  check("move: no temporary file is left", !fs.readdirSync(path.dirname(movedNow?.dest ?? TB2)).some((f) => f.endsWith(".tmp")));
}

// ---- 60. Without npm (a Mac needs no Node), the run-time packages come straight from the
// registry address the lock file records, only when they match its hash
if (process.platform !== "win32") {
  const D = path.join(T, "no-npm");
  fs.rmSync(D, { recursive: true, force: true });
  const src = path.join(D, "src", "package");
  fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, "package.json"), JSON.stringify({ name: "@x/sdk", version: "1.0.0" }));
  fs.writeFileSync(path.join(src, "sdk.mjs"), "export const ok = 1;\n");
  const tgz = path.join(D, "sdk.tgz");
  spawnSync("tar", ["-czf", tgz, "-C", path.join(D, "src"), "package"]);
  const sum = `sha512-${(await import("node:crypto")).createHash("sha512").update(fs.readFileSync(tgz)).digest("base64")}`;
  const tryLock = (name, sdk) => {
    const dir = path.join(D, name);
    fs.mkdirSync(dir, { recursive: true });
    const optional = { optional: true, resolved: "https://registry.npmjs.org/@x/sdk-linux/-/sdk-linux-1.0.0.tgz", integrity: sum };
    fs.writeFileSync(path.join(dir, "package-lock.json"), JSON.stringify({ lockfileVersion: 3, packages: { "": {}, "node_modules/@x/sdk": sdk, "node_modules/@x/sdk-linux": optional } }));
    const code = `const e = await import(${JSON.stringify(ENGINE_URL)}); const fs = await import("node:fs"); const asked = [];
const r = e.installWithoutNpm(${JSON.stringify(dir)}, { fetch: (url, file) => { asked.push(url); fs.copyFileSync(${JSON.stringify(tgz)}, file); return { status: 0 }; } });
console.log(JSON.stringify({ ...r, asked }));`;
    const out = spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8" });
    let res = null;
    try { res = JSON.parse(out.stdout.trim()); } catch {}
    return { dir, res, err: out.stderr };
  };
  const good = tryLock("good", { version: "1.0.0", resolved: "https://registry.npmjs.org/@x/sdk/-/sdk-1.0.0.tgz", integrity: sum });
  check("no npm: the locked package is fetched, checked and unpacked, and nothing optional", good.res?.status === 0 && good.res.asked.length === 1 && fs.existsSync(path.join(good.dir, "node_modules", "@x", "sdk", "sdk.mjs")) && !fs.existsSync(path.join(good.dir, "node_modules", "@x", "sdk-linux")) && !fs.readdirSync(good.dir).some((f) => f.endsWith(".tgz")), JSON.stringify(good.res) + good.err);
  const bad = tryLock("bad", { version: "1.0.0", resolved: "https://registry.npmjs.org/@x/sdk/-/sdk-1.0.0.tgz", integrity: "sha512-AAAA" });
  check("no npm: a download that doesn't match the lock file's hash is refused", bad.res?.status === 1 && /hash/.test(bad.res.stderr) && !fs.existsSync(path.join(bad.dir, "node_modules", "@x", "sdk", "sdk.mjs")), JSON.stringify(bad.res) + bad.err);
  const elsewhere = tryLock("elsewhere", { version: "1.0.0", resolved: "https://example.com/sdk-1.0.0.tgz", integrity: sum });
  check("no npm: only the public registry is used", elsewhere.res?.status === 1 && elsewhere.res.asked.length === 0, JSON.stringify(elsewhere.res) + elsewhere.err);
}

// ---- 62. The release line: a PC's copy of the app follows the release branch (main as far as
// GitHub last tested it), and main only while there is no release branch
{
  const D = path.join(T, "app-release");
  const AR = path.join(D, "remote.git");
  fs.mkdirSync(D, { recursive: true });
  gitq(["init", "-q", "--bare", "-b", "main", AR], D);
  const W = path.join(D, "work");
  gitq(["clone", "-q", AR, W], D);
  const commit = (n) => {
    fs.writeFileSync(path.join(W, "version.txt"), `${n}\n`);
    gitq(["add", "."], W);
    gitq(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", `v${n}`], W);
    gitq(["push", "-q", "origin", "main"], W);
    return sh("git", ["rev-parse", "HEAD"], { cwd: W }).stdout.trim();
  };
  const release = (sha) => gitq(["push", "-q", "origin", sha ? `${sha}:refs/heads/release` : ":refs/heads/release"], W);
  const install = (name) => {
    const home = path.join(D, name);
    gitq(["clone", "-q", AR, home], D);
    return home;
  };
  const refresh = (home, force = true, background = false) => {
    const code = `const e = await import(${JSON.stringify(ENGINE_URL)}); console.log(JSON.stringify(e.refreshApp({ force: ${force}, background: ${background} })));`;
    const out = spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", env: envFor(A, { CONVERSATIONS_APP_HOME: home, CONVERSATIONS_APP_REPO_URL: AR }) });
    let r = null;
    try {
      r = JSON.parse(out.stdout.trim().split("\n").pop());
    } catch {}
    const v = fs.readFileSync(path.join(home, "version.txt"), "utf8").trim();
    const clean = sh("git", ["status", "--porcelain"], { cwd: home }).stdout.trim() === "" && sh("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: home }).stdout.trim() === "main";
    return { r, v, clean, detail: JSON.stringify(r) + out.stderr };
  };
  commit(1);
  const P1 = install("pc1");
  const c2 = commit(2);
  const a = refresh(P1, false);
  check("release line: with no release branch, a copy follows main", a.r?.ok && a.r.branch === "main" && a.v === "2" && a.clean, a.detail);
  commit(3);
  refresh(P1);
  // (Where every PC is when the release branch first appears: on main, ahead of it.)
  release(c2);
  const b = refresh(P1);
  check("release line: a copy already ahead of the release branch is never moved back", b.r?.ok && b.r.branch === "release" && b.v === "3" && b.clean, b.detail);
  const c4 = commit(4);
  const c = refresh(P1);
  check("release line: a push to main reaches nobody until the release branch has it", c.r?.ok && !c.r.updated && c.v === "3", c.detail);
  release(c4);
  const d = refresh(P1);
  check("release line: once the release branch moves on, every copy follows", d.r?.ok && d.r.updated && d.v === "4" && d.clean, d.detail);
  commit(5);
  const P2 = install("pc2");
  const e = refresh(P2, false);
  check("release line: a copy just made from main starts at the release branch, not on untested commits", e.r?.ok && e.r.branch === "release" && e.v === "4" && e.clean, e.detail);
  const f = refresh(P2);
  check("release line: and stays there", f.r?.ok && !f.r.updated && f.v === "4", f.detail);
  // A set-up whose first refresh fails (offline) and is run again still starts at the release branch.
  const P3 = install("pc3");
  gitq(["remote", "set-url", "origin", path.join(D, "nowhere.git")], P3);
  const offline = refresh(P3, false);
  gitq(["remote", "set-url", "origin", AR], P3);
  const again = refresh(P3, false);
  check("release line: a new copy whose first refresh failed starts at the release branch the next time", offline.r?.offline && again.r?.ok && again.r.branch === "release" && again.v === "4" && again.clean, offline.detail + again.detail);
  // A half set-up copy that can't reach GitHub isn't fetched again by every hook, only every ten minutes.
  const P5 = install("pc5");
  gitq(["remote", "set-url", "origin", path.join(D, "nowhere.git")], P5);
  const bg1 = refresh(P5, false, true);
  const bg2 = refresh(P5, false, true);
  const fg = refresh(P5, false);
  check("release line: a new copy that keeps failing is retried in the background only every ten minutes, at once otherwise", bg1.r?.offline && bg2.r?.skipped === "recent" && fg.r?.offline, bg1.detail + bg2.detail + fg.detail);
  // Only main and the release branch are downloaded.
  gitq(["push", "-q", "origin", "HEAD:refs/heads/experiment"], W);
  refresh(P1);
  check("release line: no other branch is downloaded", sh("git", ["branch", "-r"], { cwd: P1 }).stdout.split("\n").every((b) => !b.includes("experiment")));
  // Beta versions (Settings > About): the beta branch, on a PC that asked for it.
  const sha = (dir, ref = "HEAD") => sh("git", ["rev-parse", ref], { cwd: dir }).stdout.trim();
  const beta = (n, from) => {
    gitq(["checkout", "-q", "-B", "beta", from], W);
    fs.writeFileSync(path.join(W, "version.txt"), `${n}\n`);
    gitq(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", `beta ${n}`], W);
    gitq(["push", "-q", "-f", "origin", "beta"], W);
    const at = sha(W);
    gitq(["checkout", "-q", "main"], W);
    return at;
  };
  const wants = (home, on) => (on ? fs.writeFileSync(path.join(home, ".git", "conversations-beta"), "") : fs.rmSync(path.join(home, ".git", "conversations-beta"), { force: true }));
  const P6 = install("pc6");
  refresh(P6, false);
  wants(P6, true);
  const noBeta = refresh(P6);
  check("beta: with no beta branch, a PC that wants betas stays on the release branch", noBeta.r?.ok && noBeta.r.branch === "release" && noBeta.v === "4", noBeta.detail);
  const b1 = beta("b1", c4);
  const onBeta = refresh(P6);
  check("beta: a PC that asked for betas gets the beta", onBeta.r?.ok && onBeta.r.updated && onBeta.r.branch === "beta" && onBeta.v === "b1" && onBeta.clean, onBeta.detail);
  const other = refresh(P2);
  check("beta: another PC neither gets nor downloads it", other.v === "4" && other.r?.branch === "release" && !sh("git", ["branch", "-r"], { cwd: P2 }).stdout.includes("beta"), other.detail);
  beta("b2", b1);
  const next = refresh(P6);
  check("beta: the next beta follows", next.r?.updated && next.v === "b2" && next.clean, next.detail);
  beta("b3", c4);
  const anew = refresh(P6);
  check("beta: a beta made anew replaces the one before", anew.r?.ok && anew.v === "b3" && anew.clean, anew.detail);
  wants(P6, false);
  const left = refresh(P6);
  check("beta: turned off, the PC goes back to the release branch", left.r?.ok && left.r.updated && left.r.branch === "release" && left.v === "4" && left.clean, left.detail);
  const stays = refresh(P6);
  check("beta: and stays there", stays.r?.ok && !stays.r.updated && stays.v === "4", stays.detail);
  // Work of someone's own on top of a beta is never thrown away, committed or not.
  wants(P6, true);
  refresh(P6);
  fs.writeFileSync(path.join(P6, "version.txt"), "mine\n");
  wants(P6, false);
  const changed = refresh(P6);
  check("beta: turned off with changes in the copy, nothing is touched", changed.r?.skipped === "changed" && changed.v === "mine", changed.detail);
  gitq(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "mine"], P6);
  const own = sha(P6);
  const kept = refresh(P6);
  check("beta: turned off with commits of its own, the copy isn't moved back", sha(P6) === own && kept.v === "mine", kept.detail);
  // A fix released after the beta was made: a PC that already has it keeps to the release branch.
  const P7 = install("pc7");
  const c5 = sha(W, "origin/main");
  release(c5);
  refresh(P7, false);
  wants(P7, true);
  const behind = refresh(P7);
  check("beta: one that lacks what the PC already has isn't taken; releases go on", behind.r?.ok && behind.r.branch === "release" && behind.v === "5" && behind.clean, behind.detail);
  // The beta becomes the release: the PC follows releases again until there is a newer beta.
  const b4 = beta("b4", c5);
  const took = refresh(P7);
  release(b4);
  const same = refresh(P7);
  check("beta: once it is released, the PC is on the release branch", took.v === "b4" && same.r?.branch === "release" && !same.r.updated && same.v === "b4", took.detail + same.detail);
  gitq(["push", "-q", "-f", "origin", `${c5}:refs/heads/release`], W);
  const P8 = install("pc8");
  refresh(P8, false);
  wants(P8, true);
  refresh(P8);
  gitq(["push", "-q", "origin", ":refs/heads/beta"], W);
  const gone = refresh(P8);
  check("beta: withdrawn from GitHub, the PC goes back to the release branch", gone.r?.ok && gone.r.branch === "release" && gone.v === "5" && gone.clean, gone.detail);
  release(null);
  commit(6);
  const g = refresh(P1);
  check("release line: if the release branch goes, a copy that followed it waits instead of taking untested main", g.r?.ok && g.r.skipped === "no-release" && g.v === "4" && g.clean, g.detail);
  const P4 = install("pc4");
  const h = refresh(P4, false);
  check("release line: a copy that never saw a release branch follows main", h.r?.ok && h.r.branch === "main" && h.v === "6" && h.clean, h.detail);
}

// ---- 63. set-up's "Bring them into ...": the chats already on a PC upload at once, oldest first
{
  const write = (m, proj, id, body, ageMin) => {
    const p = tpath(m, proj, id);
    fs.writeFileSync(p, body);
    const t = new Date(Date.now() - ageMin * 60_000);
    fs.utimesSync(p, t, t);
    return p;
  };
  const json = (r) => { try { return JSON.parse(r.stdout); } catch { return null; } };
  const stateOf63 = (m) => readJsonT(path.join(m.sync, "state.json")) ?? { sessions: {} };
  const configOf63 = (m) => readJsonT(path.join(m.sync, "config.json")) ?? {};
  const commitsTo = (dir) => { return sh("git", ["log", "--format=%s", "--", dir], { cwd: REMOTE }).stdout.split("\n").filter(Boolean); };
  const holdLock = (m) => fs.writeFileSync(path.join(m.sync, "repo.lock"), JSON.stringify({ pid: process.pid, at: Date.now(), host: os.hostname() }));

  const E = pc("pcE63");
  const PE = project("pcE63-work/notes", "https://github.com/Acme/Notes");
  const PE2 = project("pcE63-work/notes-copy", "https://github.com/Acme/Notes-copy");
  const gone = path.join(T, "pcE63-work", "deleted-project"); // the folder these chats ran in is gone
  const ids = [1, 2, 3, 4].map((n) => `63636363-0000-4000-8000-00000000006${n}`);
  write(E, PE, ids[0], line("oldest chat on E, token " + FAKE_TOKEN, PE, ids[0]), 300);
  write(E, gone, ids[1], line("a chat from a folder that's gone", gone, ids[1]), 250);
  write(E, PE, ids[2], line("second chat on E", PE, ids[2]), 200);
  write(E, PE, ids[3], line("newest chat on E", PE, ids[3]), 10);
  const empty = "63636363-0000-4000-8000-000000000065";
  write(E, PE, empty, JSON.stringify({ type: "ai-title", aiTitle: "nothing typed", sessionId: empty }) + "\n", 100);
  const scripted = "63636363-0000-4000-8000-000000000066";
  write(E, PE, scripted, line("a scripted run", PE, scripted, { entrypoint: "sdk-ts" }), 100);
  // The same chat in two project folders: it goes up once, from the copy with more in it.
  const dup = "63636363-0000-4000-8000-000000000067";
  write(E, PE, dup, line("a chat kept twice", PE, dup) + line("only the bigger copy has this", PE, dup), 5);
  write(E, PE2, dup, line("a chat kept twice", PE2, dup), 5);
  const setE = run(E, ["setup", "--remote", REMOTE, "--machine", "PC-E"]);
  // A chat downloaded from GitHub isn't this PC's to upload.
  run(E, ["pull", ID, "--cwd", PE]);
  const pulledHere = stateOf63(E).sessions[ID]?.pulledAt;
  const e1 = run(E, ["upload-existing", "--json", "--batch", "2"]);
  const j1 = json(e1);
  check("earlier chats: set-up uploads every chat already on the PC, in batches", setE.status === 0 && j1?.ok && j1.total === 7 && j1.uploaded === 5 && j1.skipped === 2 && !j1.waiting, e1.stdout + e1.stderr);
  check("earlier chats: each is on GitHub, one from a folder that's gone under that folder's name", [0, 2, 3].every((k) => !!remoteFile("notes", ids[k])) && !!remoteFile("deleted-project", ids[1]));
  check("earlier chats: what a hook leaves out stays out (nothing typed, a scripted run)", !remoteFile("notes", empty) && !remoteFile("notes", scripted));
  check("earlier chats: a chat kept in two folders goes up once, from the fuller copy", commitsTo(`notes/${dup}`).length === 1 && !!remoteFile("notes", dup)?.toString().includes("only the bigger copy") && commitsTo(`notes-copy/${dup}`).length === 0, JSON.stringify(commitsTo(`notes/${dup}`)));
  check("earlier chats: a chat downloaded from GitHub isn't uploaded again from this PC", !!pulledHere && !commitsTo(`notes/${ID}`).length && !commitsTo("website").some((s) => s.includes("(PC-E)")), String(pulledHere));
  const up0 = remoteFile("notes", ids[0])?.toString() ?? "";
  check("earlier chats: redacted on the way like any upload, the local copy untouched", up0.includes("[REDACTED GitHub token") && !up0.includes(FAKE_TOKEN) && has(tpath(E, PE, ids[0]), FAKE_TOKEN));
  const order = sh("git", ["log", "--reverse", "--format=%s", "-n", "40"], { cwd: REMOTE }).stdout.split("\n").filter((x) => /^Add .*\(PC-E\)$/.test(x));
  check("earlier chats: oldest first (the nearest to Claude Code's clean-up)", order.length === 5 && order[0].includes("oldest chat") && order[1].includes("folder that's gone") && order[2].includes("second chat") && order[3].includes("newest chat") && order[4].includes("kept twice"), order.join(" | "));
  const stE = stateOf63(E);
  check("earlier chats: nothing left waiting once they're up", [...ids, dup, empty, scripted].every((id) => !stE.sessions[id]?.pending) && [...ids, dup].every((id) => stE.sessions[id]?.pushedAt), JSON.stringify(stE.sessions));
  const j2 = json(run(E, ["upload-existing", "--json"]));
  check("earlier chats: running it again uploads nothing more", j2?.ok && j2.uploaded === 0 && !j2.waiting, JSON.stringify(j2));

  // The import button must not trigger a repository-wide upload of old chats.
  const MI = pc("pcImport");
  const imported = [1, 2, 3, 4].map((n) => `63636363-0000-4000-8000-0000000000d${n}`);
  imported.forEach((id) => write(MI, PE, id, line("migration " + id, PE, id), 75));
  fs.mkdirSync(MI.sync, { recursive: true });
  fs.writeFileSync(path.join(MI.sync, "private.json"), JSON.stringify({ chats: { [imported[2]]: {} } }));
  fs.writeFileSync(path.join(MI.sync, "left-out.json"), JSON.stringify({ ids: [imported[3]] }));
  fs.writeFileSync(path.join(MI.sync, "chat-imports.json"), JSON.stringify({ ids: [imported[0]] }));
  run(MI, ["setup", "--remote", REMOTE, "--machine", "PC-Import"]);
  const send = (body) => run(MI, ["upload-imported", "--json"], {}, body);
  check("imports: invalid selection cannot upload anything", send("broken").status !== 0 && !remoteFile("notes", imported[0]));
  const which = JSON.stringify([imported[0], imported[2], imported[3]]);
  const sent = json(send(which));
  check("imports: only the selected, non-private chat is queued and uploaded", sent?.uploaded === 1 &&
    !!remoteFile("notes", imported[0]) && imported.slice(1).every((id) => !remoteFile("notes", id) && !stateOf63(MI).sessions[id]?.pending), JSON.stringify(sent));
  check("imports: repeating the same selection leaves the other chats alone", json(send(which))?.total === 0 && !remoteFile("notes", imported[1]));
  check("imports: other PCs are told it was copied in, and only of that one", JSON.parse(remoteFile("notes", imported[0], "meta.json")).chatImport === true && json(run(MI, ["push", "--session", imported[1], "--json"]))?.ok && JSON.parse(remoteFile("notes", imported[1], "meta.json")).chatImport === undefined);

  // Chats you chose not to bring in: never uploaded by themselves, at set-up or after a message.
  const LO = pc("pcLeft63");
  const LP = project("pcLeft63-work/notes", "https://github.com/Acme/Notes");
  const oids = ["63636363-0000-4000-8000-0000000000a1", "63636363-0000-4000-8000-0000000000a2"];
  oids.forEach((id, k) => write(LO, LP, id, line(`O chat ${k}`, LP, id), 40 - k));
  fs.mkdirSync(LO.sync, { recursive: true });
  fs.writeFileSync(path.join(LO.sync, "left-out.json"), JSON.stringify({ ids: [oids[0]] }));
  run(LO, ["setup", "--remote", REMOTE, "--machine", "PC-LO"]);
  const o1 = json(run(LO, ["upload-existing", "--json"]));
  run(LO, ["push", "--session", oids[0], "--cwd", LP, "--auto"]);
  check("left out: set-up uploads the others, never that one, and nor does a hook", o1?.ok && o1.total === 1 && !!remoteFile("notes", oids[1]) && !remoteFile("notes", oids[0]) && !stateOf63(LO).sessions[oids[0]]?.pending, JSON.stringify(o1));
  run(LO, ["push", "--session", oids[0], "--cwd", LP]);
  check("left out: uploading it yourself brings it in", !!remoteFile("notes", oids[0]) && json({ stdout: fs.readFileSync(path.join(LO.sync, "left-out.json"), "utf8").replace(/\s+/g, " ") })?.ids.length === 0);

  // One GitHub has already isn't left behind by the list (this PC was set up again).
  const LR = pc("pcLeftR63");
  write(LR, LP, oids[1], line("O chat 1", LP, oids[1]) + line("more, said here", LP, oids[1]), 5);
  fs.mkdirSync(LR.sync, { recursive: true });
  const listR = path.join(LR.sync, "left-out.json");
  fs.writeFileSync(listR, JSON.stringify({ ids: [oids[1]] }));
  run(LR, ["setup", "--remote", REMOTE, "--machine", "PC-LR"]);
  run(LR, ["push", "--session", oids[1], "--cwd", LP, "--auto"]);
  check("left out: a chat GitHub has goes on syncing", (remoteFile("notes", oids[1])?.toString() ?? "").includes("more, said here"));
  // A list that can't be read: nothing new goes up by itself, and it's known to wait.
  const lid = "63636363-0000-4000-8000-0000000000a3";
  write(LR, LP, lid, line("private", LP, lid), 1);
  fs.writeFileSync(listR, "\0\0\0");
  run(LR, ["push", "--session", lid, "--cwd", LP, "--auto"]);
  check("left out: an unreadable list keeps new chats here, waiting", !remoteFile("notes", lid) && !!stateOf63(LR).sessions[lid]?.pending);
  fs.writeFileSync(listR, JSON.stringify({ ids: [] }));
  run(LR, ["push-pending"]);
  check("left out: ...and they go up once it can be", !!remoteFile("notes", lid));

  // Folders with names of no a-z or 0-9 have a project each. A PC that remembers the one older
  // versions put them all in still gets what other PCs say there.
  const J1 = pc("pcJa63");
  const J2 = pc("pcJb63");
  const [jp1, jp2] = ["pcJa63-work", "pcJb63-work"].map((d) => path.join(T, d, "日本語"));
  for (const d of [jp1, jp2]) fs.mkdirSync(d, { recursive: true });
  const jaIds = ["63636363-0000-4000-8000-0000000000c1", "63636363-0000-4000-8000-0000000000c2"];
  write(J2, jp2, jaIds[1], line("J chat here", jp2, jaIds[1]), 5);
  run(J2, ["setup", "--remote", REMOTE, "--machine", "PC-JB"]);
  run(J2, ["pull-all", "--json"]);
  const stJ = path.join(J2.sync, "state.json");
  const oldJ = JSON.parse(fs.readFileSync(stJ, "utf8"));
  const cachedJ = Object.values(oldJ.folderCache ?? {}).filter((c) => /^folder:x-/.test(c.projectId));
  for (const c of cachedJ) c.projectId = "folder:_root";
  oldJ.folderCacheVersion = 3;
  fs.writeFileSync(stJ, JSON.stringify(oldJ));
  write(J1, jp1, jaIds[0], line("J chat there", jp1, jaIds[0]), 5);
  run(J1, ["setup", "--remote", REMOTE, "--machine", "PC-JA"]);
  run(J1, ["push", "--session", jaIds[0], "--cwd", jp1]);
  run(J2, ["pull-all", "--json"]);
  check("names in other scripts: a PC updated from an older version still gets new chats there", cachedJ.length === 1 && fs.existsSync(tpath(J2, jp2, jaIds[0])), JSON.stringify(cachedJ));

  // Pigeon's first screens not finished: a terminal uploads nothing, new chats or old.
  const HD = pc("pcHold63");
  const hids = ["63636363-0000-4000-8000-0000000000b1", "63636363-0000-4000-8000-0000000000b2"];
  hids.forEach((id, k) => write(HD, LP, id, line(`H chat ${k}`, LP, id), 5));
  run(HD, ["setup", "--remote", REMOTE, "--machine", "PC-HD"]);
  const cfgH = path.join(HD.sync, "config.json");
  fs.writeFileSync(cfgH, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfgH, "utf8")), uploadExistingDue: true }));
  fs.writeFileSync(path.join(HD.sync, "hold"), "");
  const payloadH = { session_id: hids[0], transcript_path: tpath(HD, LP, hids[0]), cwd: LP, source: "startup" };
  const heldOut = hook(HD, "session-start", payloadH);
  hook(HD, "session-end", payloadH);
  sleep(4000);
  check("hold: until the welcome is accepted, a terminal's hooks do nothing", !heldOut.stdout.trim() && !hids.some((id) => remoteFile("notes", id)) && configOf63(HD).uploadExistingDue === true, heldOut.stdout);
  fs.rmSync(path.join(HD.sync, "hold"));
  run(HD, ["push-pending"]);
  check("hold: ...and once it is, they go up", hids.every((id) => !!remoteFile("notes", id)));

  // GitHub refusing the push: they wait, and the next sync uploads them.
  const F = pc("pcF63");
  const PF = project("pcF63-work/notes", "https://github.com/Acme/Notes");
  const fids = [1, 2, 3].map((n) => `63636363-0000-4000-8000-00000000007${n}`);
  fids.forEach((id, k) => write(F, PF, id, line(`F chat ${k}`, PF, id), 100 - k));
  run(F, ["setup", "--remote", REMOTE, "--machine", "PC-F"]);
  fs.writeFileSync(deny56, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const f1 = json(run(F, ["upload-existing", "--json", "--batch", "2"]));
  fs.unlinkSync(deny56);
  const stF = stateOf63(F);
  check("earlier chats: when GitHub refuses, every one is left waiting", f1?.ok === false && f1.code === "push" && f1.waiting === 3 && fids.every((id) => stF.sessions[id]?.pending && !remoteFile("notes", id)), JSON.stringify(f1));
  run(F, ["push-pending", "--json"]);
  const stF2 = stateOf63(F);
  check("earlier chats: the next sync uploads the ones left waiting", fids.every((id) => !!remoteFile("notes", id) && !stF2.sessions[id]?.pending) && aheadOf(F) === "0", JSON.stringify(stF2.sessions));

  // What set-up shows.
  const G = pc("pcG63");
  const PG = project("pcG63-work/notes", "https://github.com/Acme/Notes");
  ["63636363-0000-4000-8000-000000000081", "63636363-0000-4000-8000-000000000082"].forEach((id, k) => write(G, PG, id, line(`G chat ${k}`, PG, id), 50 - k));
  run(G, ["setup", "--remote", REMOTE, "--machine", "PC-G"]);
  const g1 = run(G, ["upload-existing"]);
  check("earlier chats: set-up shows how many, how far it's got, and the result", g1.status === 0 && /Uploading this (PC|Mac)'s earlier chats: 2 to go through\./.test(g1.stdout) && /\b2 of 2\b/.test(g1.stdout) && /Done: 2 chats uploaded to GitHub\./.test(g1.stdout), g1.stdout + g1.stderr);

  // One too big for GitHub in the middle of a batch: the others go up, it stays here.
  const K = pc("pcK63");
  const PK = project("pcK63-work/notes", "https://github.com/Acme/Notes");
  const kids = [1, 2, 3].map((n) => `63636363-0000-4000-8000-00000000008${n + 2}`);
  kids.forEach((id, k) => write(K, PK, id, line(k === 1 ? "K big chat " + "x".repeat(6000) : `K chat ${k}`, PK, id), 30 - k));
  run(K, ["setup", "--remote", REMOTE, "--machine", "PC-K"]);
  const k1 = run(K, ["upload-existing"], { CLAUDE_SYNC_MAX_FILE_BYTES: "4000", CLAUDE_SYNC_GZIP_OVER_BYTES: "100000000" });
  const stK = stateOf63(K);
  check("earlier chats: one too big for GitHub stays here, the rest of its batch goes up", k1.status === 0 && /Done: 2 chats uploaded to GitHub\./.test(k1.stdout) && /1 chat is too large for GitHub/.test(k1.stdout) && !!remoteFile("notes", kids[0]) && !!remoteFile("notes", kids[2]) && !remoteFile("notes", kids[1]) && stK.sessions[kids[1]]?.skip === "too-big-entry" && !kids.some((id) => stK.sessions[id]?.pending), k1.stdout + k1.stderr);

  // Another sync holding the lock: it ends calmly, and they go up later.
  const L = pc("pcL63");
  const PL = project("pcL63-work/notes", "https://github.com/Acme/Notes");
  const lids = ["63636363-0000-4000-8000-000000000091", "63636363-0000-4000-8000-000000000092"];
  lids.forEach((id, k) => write(L, PL, id, line(`L chat ${k}`, PL, id), 20 - k));
  run(L, ["setup", "--remote", REMOTE, "--machine", "PC-L"]);
  holdLock(L);
  const l1 = run(L, ["upload-existing"], { CLAUDE_SYNC_LOCK_WAIT_MS: "1500" });
  fs.unlinkSync(path.join(L.sync, "repo.lock"));
  const stL = stateOf63(L);
  check("earlier chats: with another sync busy it says it's waiting, stops calmly and leaves them waiting", l1.status === 0 && /Waiting for another sync to finish/.test(l1.stdout) && /Another sync is busy right now, so 2 chats are still to upload\. Conversations uploads them by itself later\./.test(l1.stdout) && lids.every((id) => stL.sessions[id]?.pending && !remoteFile("notes", id)), l1.stdout + l1.stderr);
  run(L, ["push-pending", "--json"]);
  check("earlier chats: ...and the next sync uploads them", lids.every((id) => !!remoteFile("notes", id) && !stateOf63(L).sessions[id]?.pending));

  // Another PC's upload of the same chat lands just before this batch's push: the batch is
  // merged again on top of it and goes up, with both PCs' lines.
  const P = pc("pcP63");
  const PP = project("pcP63-work/notes", "https://github.com/Acme/Notes");
  const pa = "63636363-0000-4000-8000-000000000099";
  const pb = "63636363-0000-4000-8000-0000000000a0";
  write(P, PP, pa, line("P's own line", PP, pa), 12);
  write(P, PP, pb, line("P's other chat", PP, pb), 11);
  run(P, ["setup", "--remote", REMOTE, "--machine", "PC-P"]);
  const other = path.join(T, "other63");
  gitq(["-c", "core.longpaths=true", "clone", "--no-local", "-q", REMOTE, other], T);
  fs.mkdirSync(path.join(other, "notes", pa), { recursive: true });
  fs.writeFileSync(path.join(other, "notes", pa, "transcript.jsonl"), line("the other PC's line", PP, pa));
  gitq(["add", "."], other);
  gitq(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "the other PC's upload"], other);
  const mark = path.join(T, "other63.pushed");
  const prePush = path.join(P.sync, "repo", ".git", "hooks", "pre-push");
  const fwdT = (p) => p.replace(/\\/g, "/");
  fs.writeFileSync(prePush, `#!/bin/sh\n[ -f "${fwdT(mark)}" ] && exit 0\n: > "${fwdT(mark)}"\nunset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_PREFIX\ngit -C "${fwdT(other)}" push -q origin HEAD:main\nexit 0\n`, { mode: 0o755 });
  const p1 = json(run(P, ["upload-existing", "--json"]));
  fs.unlinkSync(prePush);
  const remPa = remoteFile("notes", pa)?.toString() ?? "";
  check("earlier chats: a batch that meets another PC's upload is merged again and goes up", fs.existsSync(mark) && p1?.ok && p1.uploaded === 2 && !p1.waiting && remPa.includes("P's own line") && remPa.includes("the other PC's line") && !!remoteFile("notes", pb) && ![pa, pb].some((id) => stateOf63(P).sessions[id]?.pending), JSON.stringify(p1));

  // GitHub out of reach from the start; a chat whose folder is gone keeps its folder's name
  // when the next sync uploads it.
  const M = pc("pcM63");
  const goneM = path.join(T, "pcM63-work", "old-site");
  const mid = "63636363-0000-4000-8000-000000000093";
  write(M, goneM, mid, line("M chat from a folder that's gone", goneM, mid), 15);
  run(M, ["setup", "--remote", REMOTE, "--machine", "PC-M"]);
  const repoM = path.join(M.sync, "repo");
  gitq(["remote", "set-url", "origin", path.join(T, "nowhere.git")], repoM);
  const m1 = run(M, ["upload-existing"]);
  gitq(["remote", "set-url", "origin", REMOTE], repoM);
  check("earlier chats: GitHub out of reach from the start, said once and in the singular", m1.status === 0 && /Couldn't reach GitHub, so 1 chat is still to upload\. Conversations uploads it by itself later\./.test(m1.stdout) && !!stateOf63(M).sessions[mid]?.pending, m1.stdout + m1.stderr);
  run(M, ["push-pending", "--json"]);
  check("earlier chats: a gone folder's chat uploaded later keeps that folder's name", !!remoteFile("old-site", mid) && !remoteFile("_home", mid) && !stateOf63(M).sessions[mid]?.pending);

  // The installer set-up runs does it by itself the first time, and never on a later run (an update's).
  const J = pc("pcJ63");
  const PJ = project("pcJ63-work/notes", "https://github.com/Acme/Notes");
  const jids = ["63636363-0000-4000-8000-000000000094", "63636363-0000-4000-8000-000000000095"];
  jids.forEach((id, k) => write(J, PJ, id, line(`J chat ${k}`, PJ, id), 60 - k));
  const ij = spawnSync(process.execPath, [INSTALL, "--remote", REMOTE, "--machine", "PC-J"], { encoding: "utf8", env: envFor(J) });
  check("earlier chats: a first install uploads them by itself, and says so before it's done", ij.status === 0 && /Done: 2 chats uploaded to GitHub\./.test(ij.stdout) && ij.stdout.indexOf("Done: 2 chats") < ij.stdout.indexOf("Restart Claude Code") && jids.every((id) => !!remoteFile("notes", id)) && !configOf63(J).uploadExistingDue, ij.stdout + ij.stderr);
  const later = "63636363-0000-4000-8000-000000000096";
  write(J, PJ, later, line("J chat after the install", PJ, later), 1);
  const ij2 = spawnSync(process.execPath, [INSTALL], { encoding: "utf8", env: envFor(J) });
  check("earlier chats: a later install uploads nothing in bulk", ij2.status === 0 && !/earlier chats:/.test(ij2.stdout) && !remoteFile("notes", later), ij2.stdout + ij2.stderr);

  // A set-up that stopped before the upload began: the next sync does it.
  const N = pc("pcN63");
  const PN = project("pcN63-work/notes", "https://github.com/Acme/Notes");
  const nid = "63636363-0000-4000-8000-000000000097";
  write(N, PN, nid, line("N chat, set-up stopped early", PN, nid), 40);
  fs.mkdirSync(N.claude, { recursive: true });
  fs.writeFileSync(path.join(N.claude, "settings.json"), "{ not json"); // the installer stops at its hooks step
  const in1 = spawnSync(process.execPath, [INSTALL, "--remote", REMOTE, "--machine", "PC-N"], { encoding: "utf8", env: envFor(N) });
  const dueN = configOf63(N).uploadExistingDue === true;
  run(N, ["push-pending", "--json"]);
  check("earlier chats: a set-up that stopped before the upload still has them uploaded by the next sync", in1.status !== 0 && dueN && !!remoteFile("notes", nid) && !configOf63(N).uploadExistingDue, in1.stdout + in1.stderr);
  // --no-upload-existing leaves them until each is carried on.
  const O = pc("pcO63");
  const PO = project("pcO63-work/notes", "https://github.com/Acme/Notes");
  const oid = "63636363-0000-4000-8000-000000000098";
  write(O, PO, oid, line("O chat, left for later", PO, oid), 40);
  const io = spawnSync(process.execPath, [INSTALL, "--remote", REMOTE, "--machine", "PC-O", "--no-upload-existing"], { encoding: "utf8", env: envFor(O) });
  check("earlier chats: --no-upload-existing leaves them until each is carried on", io.status === 0 && !/earlier chats:/.test(io.stdout) && !remoteFile("notes", oid) && !configOf63(O).uploadExistingDue, io.stdout + io.stderr);
}

// ---- The built-in browser's saved passwords (_browser): sealed files only, shared between PCs.
const loginFixture = (id) => ({
  id, updated: new Date().toISOString(), meta: Buffer.alloc(100, 1).toString("base64"),
  secret: Buffer.alloc(430, 2).toString("base64"), mac: Buffer.alloc(32, 3).toString("base64"),
});
{
  const changes = path.join(T, "browser-changes.json");
  const login = loginFixture("login-000001");
  for (const value of [{ ...login, password: "fixture" }, { ...login, secret: "fixture" }, { ...login, meta: "fixture" }]) {
    fs.writeFileSync(changes, JSON.stringify([{ path: "logins/login-000001.json", value }]));
    const bad = jsonOf(run(A, ["browser-write", "--file", changes, "--json"]));
    check("browser: an unsealed or extended login cannot enter git", bad?.ok === false && bad.err === "invalid sealed login" && !remoteFile("_browser", "logins", "login-000001.json"));
  }
  fs.writeFileSync(changes, JSON.stringify([{ path: "keys.json", value: { v: 1, pub: "PUBKEY" } }, { path: "logins/login-000001.json", value: login }]));
  const w = jsonOf(run(A, ["browser-write", "--file", changes, "--message", "a saved sign-in", "--json"]));
  check("browser: a PC writes sealed password files", w?.ok === true, JSON.stringify(w));
  const rb = jsonOf(run(B, ["browser-read", "--json"]));
  check("browser: another PC reads them from GitHub", rb?.ok === true && rb.files?.["keys.json"]?.pub === "PUBKEY" && rb.files?.["logins/login-000001.json"]?.secret === login.secret);
  fs.writeFileSync(changes, JSON.stringify([{ path: "logins/login-000001.json", value: null }, { path: "removed/login-000001.json", value: { id: "login-000001" } }]));
  run(B, ["browser-write", "--file", changes, "--json"]);
  const ra = jsonOf(run(A, ["browser-read", "--json"]));
  check("browser: a removal reaches the other PC", !ra?.files?.["logins/login-000001.json"] && !!ra?.files?.["removed/login-000001.json"], JSON.stringify(ra));
  fs.writeFileSync(changes, JSON.stringify([{ path: "../escape.json", value: {} }]));
  const bad = jsonOf(run(A, ["browser-write", "--file", changes, "--json"]));
  check("browser: nothing outside _browser can be written", bad?.ok === false && !fs.existsSync(path.join(A.sync, "repo", "escape.json")), JSON.stringify(bad));
  const listed = jsonOf(run(A, ["list", "--json"]));
  check("browser: _browser is never listed as a project", !JSON.stringify(listed ?? {}).includes("_browser"));
  // The workspace's keys are made once: a second PC's (written only if absent) never replaces them.
  fs.writeFileSync(changes, JSON.stringify([{ path: "keys.json", value: { v: 1, pub: "OTHER" }, onlyIfAbsent: true }, { path: "answers/pc-0000001.json", value: { pub: "P" } }, { path: "reveals/pc-0000001.json", value: { nonce: "N" } }]));
  const once = jsonOf(run(B, ["browser-write", "--file", changes, "--json"]));
  const rk = jsonOf(run(A, ["browser-read", "--json"]));
  check("browser: keys made once are never replaced by a write marked only-if-absent", once?.ok === true && once.skipped?.includes("keys.json") && rk?.files?.["keys.json"]?.pub === "PUBKEY", JSON.stringify(once));
  check("browser: pairing answers and reveals are carried", rk?.files?.["answers/pc-0000001.json"]?.pub === "P" && rk?.files?.["reveals/pc-0000001.json"]?.nonce === "N", JSON.stringify(rk));
  // A PC asking to be let in clears an old answer it never had: that removal is skipped, the request still goes up.
  fs.writeFileSync(changes, JSON.stringify([{ path: "answers/pc-0000002.json", value: null }, { path: "requests/pc-0000002.json", value: { name: "PC-B" } }]));
  const ask = jsonOf(run(B, ["browser-write", "--file", changes, "--message", "a PC asks for the saved passwords", "--json"]));
  const ra2 = jsonOf(run(A, ["browser-read", "--json"]));
  check("browser: removing a file that isn't there doesn't stop the rest of the write", ask?.ok === true && ra2?.files?.["requests/pc-0000002.json"]?.name === "PC-B" && !ra2?.files?.["answers/pc-0000002.json"], JSON.stringify(ask));
}

// ---- Percy: each PC's own file, and one PC at a time on watch.
{
  const f = path.join(T, "percy.json");
  const put = (P, who, value) => (fs.writeFileSync(f, JSON.stringify(value)), jsonOf(run(P, ["percy-write", "--path", who, "--file", f, "--json"])));
  const set = (P, value, expect) => (fs.writeFileSync(f, JSON.stringify(value)), jsonOf(run(P, ["percy-lease-set", "--who", "me", "--file", f, ...(expect ? ["--expect", expect] : []), "--json"])));
  const get = (P) => jsonOf(run(P, ["percy-lease", "--who", "me", "--json"]));
  check("percy: a PC writes its own file", put(A, "me/pc-a.json", { v: 1, entries: { a: 1 } })?.ok === true);
  run(B, ["pull-all", "--json"]);
  check("percy: another PC has it after a sync", JSON.parse(fs.readFileSync(path.join(B.sync, "repo", "_shared", "percy", "me", "pc-a.json"), "utf8")).entries.a === 1);
  const key = `sk-ant-${"a1B2".repeat(12)}`;
  put(A, "me/pc-a.json", { v: 1, entries: { a: { v: `it says ${key}` } } });
  const up = gitq(["show", "main:_shared/percy/me/pc-a.json"], REMOTE).stdout;
  check("percy: a key that turned up in a chat doesn't go up", up.includes("it says") && !up.includes(key), up);
  check("percy: nothing outside his folder can be written", put(A, "../../x.json", { v: 1 })?.ok === false && put(A, "me/../x.json", { v: 1 })?.ok === false);
  check("percy: his folder is never listed as a project", !JSON.stringify(jsonOf(run(A, ["list", "--json"])) ?? {}).includes("_shared"));
  const none = get(A);
  check("percy: nobody is on watch at first", none?.ok === true && none.rev === null && none.value === null, JSON.stringify(none));
  const a1 = set(A, { pc: "a", n: "it's 100% \"A\"" });
  const b1 = set(B, { pc: "b" });
  check("percy: of two PCs, one goes on watch", a1?.ok === true && b1?.ok === false && b1.code === "taken", JSON.stringify([a1, b1]));
  const seen = get(B);
  check("percy: the other sees who is", seen?.value?.pc === "a" && seen.value.n === "it's 100% \"A\"" && seen.rev === a1.rev, JSON.stringify(seen));
  const b2 = set(B, { pc: "b" }, seen.rev);
  const a2 = set(A, { pc: "a", again: true }, a1.rev);
  check("percy: it changes hands by the rev it was read at, and only once", b2?.ok === true && a2?.code === "taken" && get(A)?.value?.pc === "b", JSON.stringify([b2, a2]));
  // The app of the one on watch closes, after another PC wrote there: it lets go all the same.
  const leave = (P, pc, until, at) => jsonOf(run(P, ["percy-lease-leave", "--who", "me", "--pc", pc, "--until", String(until), "--at", String(at), "--json"]));
  const t = 1_800_000_000_000;
  const b3 = set(B, { pc: "b", until: t, want: { pc: "a", at: 1 }, claims: {}, pcs: { a: { at: 1, here: true }, b: { at: 1, here: true } } }, get(B).rev);
  set(A, { ...get(A).value, claims: { x: { pc: "a", until: t } } }, b3.rev);
  const other = [leave(A, "a", t, t - 5), leave(B, "b", t - 1, t - 5)];
  const left = leave(B, "b", t, t - 5);
  const now = get(A)?.value;
  check("percy: a PC that closes lets go of its own watch, and only that", other.every((r) => r?.code === "taken") && left?.ok === true && now?.until === t - 5 && now.want === null && now.claims.x.pc === "a" && Object.keys(now.pcs).join() === "a", JSON.stringify([other, left, now]));
  check("percy: it leaves no commit on the branch", !gitq(["log", "--format=%s", "main"], REMOTE).stdout.includes('"pc"'));
}

// ---- A repository made public after setup: while the app's marker is there, nothing goes up.
{
  const marker = path.join(A.sync, "repo-public.json");
  fs.writeFileSync(marker, JSON.stringify({ repo: "x/y" }));
  const changes = path.join(T, "public-changes.json");
  fs.writeFileSync(changes, JSON.stringify([{ path: "logins/login-000009.json", value: loginFixture("login-000009") }]));
  const refused = jsonOf(run(A, ["browser-write", "--file", changes, "--json"]));
  fs.rmSync(marker, { force: true });
  const rb = jsonOf(run(B, ["browser-read", "--json"]));
  check("public repository: nothing uploads while the marker is there", refused?.ok === false && refused.code === "public-repo" && !rb?.files?.["logins/login-000009.json"], JSON.stringify(refused));
  const again = jsonOf(run(A, ["browser-write", "--file", changes, "--json"]));
  check("public repository: once it's private (marker gone), uploads carry on", again?.ok === true, JSON.stringify(again));
}

// ---- A big upload goes up in steps: one cut off carries on from the last step that arrived.
{
  const S = "5e5e5e5e-1111-4222-8333-444444444444";
  const f = tpath(A, PA, S);
  const small = { CLAUDE_SYNC_GZIP_OVER_BYTES: "1000", CLAUDE_SYNC_PART_BYTES: "3000", CLAUDE_SYNC_STEP_BYTES: "6000" };
  fs.writeFileSync(f, Array.from({ length: 60 }, (_, i) => line(`step message ${i} ${"y".repeat(300)}`, PA, S)).join(""));
  // GitHub takes two pushes, then the line drops.
  const hooks = path.join(REMOTE, "hooks");
  const counter = path.join(T, "pushes").replace(/\\/g, "/");
  fs.mkdirSync(hooks, { recursive: true });
  fs.writeFileSync(path.join(hooks, "pre-receive"), `#!/bin/sh\necho x >> "${counter}"\n[ $(wc -l < "${counter}") -le 2 ]\n`, { mode: 0o755 });
  const cut = run(A, ["push", "--session", S, "--cwd", PA], small);
  const partsThere = () => gitq(["ls-tree", "--name-only", "main", `website/${S}/`], REMOTE).stdout.split("\n").filter((n) => /transcript\.\d{3}\.jsonl$/.test(n)).length;
  const kept = partsThere();
  check("steps: a cut-off big upload keeps the parts that arrived, and waits", cut.status !== 0 && kept >= 2 && !!JSON.parse(fs.readFileSync(path.join(A.sync, "state.json"), "utf8")).sessions[S]?.pending, `${kept} parts; ${cut.stdout}${cut.stderr}`);
  const seen = run(B, ["pull", S, "--cwd", PB]);
  check("steps: until it is complete, another PC isn't shown half of it", !fs.existsSync(path.join(B.claude, "projects", enc(PB), `${S}.jsonl`)), seen.stdout + seen.stderr);
  fs.rmSync(path.join(hooks, "pre-receive"));
  // Meanwhile another chat isn't held up, and the chat goes on.
  const O = "5e5e5e5e-1111-4222-8333-555555555555";
  fs.writeFileSync(tpath(A, PA, O), line("a small chat meanwhile", PA, O));
  fs.appendFileSync(f, line("written after the cut", PA, S));
  const other = run(A, ["push", "--session", O, "--cwd", PA], small);
  check("steps: another chat goes up meanwhile", other.status === 0 && !!remoteFile("website", O), other.stdout + other.stderr);
  // With no time left after its first step, it stops there and waits, instead of holding the others up.
  fs.appendFileSync(f, Array.from({ length: 60 }, (_, i) => line(`later ${i} ${"z".repeat(300)}`, PA, S)).join(""));
  const paused = run(A, ["push", "--session", S, "--cwd", PA], { ...small, CLAUDE_SYNC_STEPS_MS: "1" });
  check("steps: a long upload stops between steps and waits its turn", paused.status !== 0 && /carries on from there/.test(paused.stdout + paused.stderr) && !!JSON.parse(fs.readFileSync(path.join(A.sync, "state.json"), "utf8")).sessions[S]?.pending, paused.stdout + paused.stderr);
  const again = run(A, ["push", "--session", S, "--cwd", PA], small);
  check("steps: once finished, nothing is left waiting", !JSON.parse(fs.readFileSync(path.join(A.sync, "state.json"), "utf8")).sessions[S]?.pending, again.stdout + again.stderr);
  const down = run(B, ["pull", S, "--cwd", PB]);
  const got = path.join(B.claude, "projects", enc(PB), `${S}.jsonl`);
  check("steps: the next sync finishes it, whole on another PC", again.status === 0 && down.status === 0 && fs.existsSync(got) && fs.readFileSync(got).equals(fs.readFileSync(f)), again.stdout + again.stderr + down.stdout + down.stderr);
}

for (const x of results) console.log(`${x.ok ? "PASS" : "FAIL"}  ${x.name}${x.ok || !x.detail ? "" : `\n      ${String(x.detail).trim().slice(0, 500).replace(/\n/g, "\n      ")}`}`);
console.log(`\n${results.filter((x) => x.ok).length}/${results.length} passed`);
