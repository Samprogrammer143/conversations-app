// End-to-end test of a team's workspace (people, who sent what, private chats, personal pins),
// simulating two people's PCs against a local bare repo standing in for GitHub. Touches nothing
// outside a temp folder. Run: node test-team.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync, spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.join(HERE, "sync.mjs");
const INSTALL = path.join(HERE, "install.mjs");
const T = process.env.CST_TEAM_ROOT || path.join(os.tmpdir(), "conversation-sync-team-test");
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

const jsonOf = (r) => {
  try {
    return JSON.parse(r.stdout.trim().split("\n").pop());
  } catch {
    return null;
  }
};

// ---- A team's workspace: people, who sent what, private chats, and each person's own pins.
{
  const b64 = (v) => Buffer.from(JSON.stringify(v)).toString("base64");
  const team = (m, data) => jsonOf(run(m, ["team", ...(data ? ["--data", b64(data)] : []), "--json"]));
  // (Never whole in this file: it is in the stand-in repository's history itself.)
  const word = (w) => `${w}-${w.length * 7919}`;
  const priv = (m, id, ...flags) => jsonOf(run(m, ["private", "--session", id, ...flags, "--json"]));
  const edit = (m, ops) => jsonOf(run(m, ["edit", "--json", "--ops", JSON.stringify(ops)]));
  const cfg = (m) => JSON.parse(fs.readFileSync(path.join(m.sync, "config.json"), "utf8"));
  const uid = (n) => `${String(n).padStart(8, "0")}-aaaa-4bbb-8ccc-dddddddddddd`;
  const msg = (n, text, id, extra = {}) => line(text, PA, id, { uuid: uid(n), ...extra });
  const sentOf = (id) => JSON.parse(remoteFile("website", id, "people.json")?.toString() ?? "null");
  const inHistory = (text) => gitq(["log", "--all", "--format=%h", `-S${text}`], REMOTE).stdout.trim().length > 0;
  const localOf = (m, id) => fs.readdirSync(path.join(m.claude, "projects"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(m.claude, "projects", d.name, `${id}.jsonl`)).filter((p) => fs.existsSync(p));

  run(A, ["setup", "--remote", REMOTE, "--machine", "PC-A"]);
  run(B, ["setup", "--remote", REMOTE, "--machine", "PC-B"]);

  // Before it is a team's, nothing about people goes up.
  const S0 = "7ea00000-0000-4000-8000-000000000000";
  fs.writeFileSync(tpath(A, PA, S0), msg(1, "before the team", S0));
  run(A, ["push", "--session", S0, "--cwd", PA]);
  check("team: with one person nothing about people is uploaded", !!remoteFile("website", S0) && !remoteFile("website", S0, "people.json"));

  const t1 = team(A, { team: true, name: "  Alex\u202e  Example " });
  check("team: the first person is added, their name tidied", t1?.ok && t1.team === true && t1.people.length === 1 && t1.people[0].name === "Alex Example" && t1.me === t1.people[0].id, JSON.stringify(t1));
  run(B, ["pull-all", "--json", "--no-local"]);
  const t2 = team(B);
  check("team: another PC sees the team and has no name in it yet", t2?.team === true && t2.people.length === 1 && t2.me === null, JSON.stringify(t2));
  const same = team(B, { name: "alex example" });
  check("team: a second person can't take a name that's there", same?.ok === false && same.code === "taken" && !cfg(B).person, JSON.stringify(same));
  const t3 = team(B, { name: "Maya" });
  const [alex, maya] = [t1.me, t3?.me];
  check("team: the second person gets a name and a colour of their own", t3?.ok && t3.people.length === 2 && maya !== alex && new Set(t3.people.map((p) => p.color)).size === 2, JSON.stringify(t3));
  check("team: each PC's device file says whose it is", JSON.parse(remoteFile("_devices", "", "pc-b.json")).person === maya && JSON.parse(remoteFile("_devices", "", "pc-a.json")).person === alex);
  const ren = team(A, { name: "Alexandra", rename: true });
  check("team: renaming keeps the person", ren?.me === alex && ren.people.find((p) => p.id === alex)?.name === "Alexandra", JSON.stringify(ren));

  // Who sent what.
  const S1 = "7ea00000-0000-4000-8000-000000000001";
  const fA = tpath(A, PA, S1);
  const toolAnswer = JSON.stringify({ type: "user", uuid: uid(13), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "x" }] }, sessionId: S1, cwd: PA }) + "\n";
  fs.writeFileSync(fA, msg(11, "alex asks", S1) + msg(12, "a subagent's prompt", S1, { isSidechain: true }) + toolAnswer);
  run(A, ["push", "--session", S1, "--cwd", PA]);
  const p1 = sentOf(S1);
  check("team: the chat says who started it and who sent what, tool answers and subagents left out", p1?.startedBy === alex && JSON.stringify(p1.sent) === JSON.stringify({ [alex]: ["00000011"] }), JSON.stringify(p1));
  run(B, ["pull", S1, "--cwd", PB]);
  fs.appendFileSync(localOf(B, S1)[0], msg(14, "maya carries on", S1));
  run(B, ["push", "--session", S1, "--cwd", PB]);
  const p2 = sentOf(S1);
  check("team: a reply from someone else is theirs, and the chat stays its starter's", p2?.startedBy === alex && p2.sent[alex]?.join() === "00000011" && p2.sent[maya]?.join() === "00000014", JSON.stringify(p2));
  run(A, ["pull", S1, "--cwd", PA]);
  run(A, ["push", "--session", S1, "--cwd", PA]);
  check("team: messages that came from someone else aren't claimed on the way back", JSON.stringify(sentOf(S1)) === JSON.stringify(p2));
  const S2 = "7ea00000-0000-4000-8000-000000000002";
  fs.writeFileSync(tpath(B, PB, S2), msg(21, "alex asks", S2, { forkedFrom: { sessionId: S1, messageUuid: uid(11) } }) + msg(22, "unknown", S2, { forkedFrom: { sessionId: S0, messageUuid: uid(1) } }) + msg(23, "maya's copy goes on", S2));
  run(B, ["push", "--session", S2, "--cwd", PB]);
  const p3 = sentOf(S2);
  check("team: in a copy of a chat, the earlier messages keep their senders", p3?.startedBy === maya && p3.sent[alex]?.join() === "00000021" && p3.sent[maya]?.join() === "00000023" && !JSON.stringify(p3).includes("00000022"), JSON.stringify(p3));

  // A reply that has just come in from GitHub doesn't count as someone using the chat here.
  fs.appendFileSync(localOf(B, S2)[0], msg(24, "one more from maya", S2));
  run(B, ["push", "--session", S2, "--cwd", PB]);
  run(A, ["pull", S2, "--cwd", PA]);
  fs.appendFileSync(localOf(B, S2)[0], msg(25, "and right after it", S2));
  run(B, ["push", "--session", S2, "--cwd", PB]);
  const again = jsonOf(run(A, ["pull", S2, "--cwd", PA, "--json"], { CLAUDE_SYNC_LIVE_WINDOW_MS: "120000" }));
  check("team: two replies in a row both come in", again?.status === "updated" && has(localOf(A, S2)[0], "and right after it"), JSON.stringify(again));
  fs.appendFileSync(localOf(A, S2)[0], msg(26, word("alextypeshere"), S2));
  const typing = jsonOf(run(A, ["pull", S2, "--cwd", PA, "--json"], { CLAUDE_SYNC_LIVE_WINDOW_MS: "120000" }));
  check("team: one written here just now is still left alone", typing?.code === "live", JSON.stringify(typing));
  run(A, ["push", "--session", S2]);
  check("a chat uploaded without its folder is filed from its own", !!remoteFile("website", S2) && inHistory(word("alextypeshere")));
  const S7 = "7ea00000-0000-4000-8000-000000000077";
  fs.writeFileSync(tpath(A, PA, S7), msg(71, "a new one", S7));
  run(A, ["push", "--session", S7]);
  check("…a new one too, not under wherever the app was started", !!remoteFile("website", S7));

  // Both PCs save their key, and make the relay's room, at the same moment.
  const save = (m, room, slug) =>
    new Promise((resolve) => {
      let out = "";
      const p = spawn(process.execPath, [TOOL, "devices-write", "--json", "--changes", b64([{ path: "relay.json", value: { room }, onlyIfAbsent: true }, { path: `keys/${slug}.json`, value: { key: room } }])], { env: envFor(m) });
      p.stdout.on("data", (d) => (out += d));
      p.on("close", () => resolve(jsonOf({ stdout: out })));
    });
  const [k1, k2] = await Promise.all([save(A, "of-a", "pc-a"), save(B, "of-b", "pc-b")]);
  const dev = (f) => JSON.parse(remoteFile("_devices", "", f)?.toString() ?? "null");
  check("devices: saved at the same moment, one room stands and both keys are there", k1?.ok && k2?.ok && /^of-[ab]$/.test(dev("relay.json")?.room) && dev("keys/pc-a.json")?.key === "of-a" && dev("keys/pc-b.json")?.key === "of-b", JSON.stringify([k1, k2]));

  // Each person's own pins and follows.
  check("team: a personal pin is saved", edit(A, [{ session: S1, field: "myPin", value: true }, { session: S1, field: "follow", value: true }])?.ok === true);
  run(B, ["pull-all", "--json", "--no-local"]);
  const log = remoteFile("_state", "", "pc-a.jsonl").toString().trim().split("\n").map((l) => JSON.parse(l)).filter((o) => o.session === S1);
  check("team: it names the person, and is nobody's shared pin", log.every((o) => o.person === alex) && jsonOf(run(B, ["list", "--json"])).state[S1]?.pinned === undefined, JSON.stringify(log));

  // Private before it was ever uploaded.
  const S3 = "7ea00000-0000-4000-8000-000000000003";
  const f3 = tpath(A, PA, S3);
  fs.writeFileSync(f3, msg(31, word("secretnevergoes"), S3));
  const h1 = priv(A, S3, "--on");
  check("private: a chat GitHub never had", h1?.ok === true && h1.wasUploaded === false, JSON.stringify(h1));
  const byHand = jsonOf(run(A, ["push", "--session", S3, "--cwd", PA, "--json"]));
  hook(A, "session-end", { session_id: S3, transcript_path: f3, cwd: PA });
  const late = run(A, ["push", "--auto", "--session", S3, "--transcript", f3, "--cwd", PA, "--after", "50"]);
  run(A, ["push-pending", "--json"]);
  run(A, ["upload-existing", "--json"]);
  edit(A, [{ session: S3, field: "title", value: word("secrettitle") }, { session: S3, field: "pinned", value: true }, { session: S3, field: "app", value: true }]);
  sleep(3000);
  check("private: no upload takes it, by hand or by itself", byHand?.ok === false && byHand.code === "private" && late.status === 0 && !remoteFile("website", S3) && !inHistory(word("secretnevergoes")), JSON.stringify(byHand) + late.stderr);
  check("private: its name and pin stay on this PC too", !inHistory(word("secrettitle")) && !remoteFile("_state", "", "pc-a.jsonl").includes(S3) && jsonOf(run(A, ["list", "--json"])).state[S3]?.title === word("secrettitle"));
  check("private: the session hook doesn't tell Claude it syncs", !/syncs to/.test(hook(A, "session-start", { session_id: S3, cwd: PA, source: "resume" }).stdout));
  const s3 = priv(A, S3, "--off");
  run(A, ["push", "--session", S3, "--cwd", PA]);
  const st3 = jsonOf(run(B, ["pull-all", "--json", "--no-local"])) && jsonOf(run(B, ["list", "--json"])).state[S3];
  check("private: shared again, it goes up with its name and pin", s3?.ok === true && !!remoteFile("website", S3) && st3?.title === word("secrettitle") && st3.pinned === true, JSON.stringify([s3, st3]));

  // Private after it was uploaded.
  run(B, ["pull", S1, "--cwd", PB]);
  fs.appendFileSync(localOf(B, S1)[0], msg(15, "maya adds more", S1));
  run(B, ["push", "--session", S1, "--cwd", PB]);
  const ask = priv(A, S1, "--on");
  check("private: one that was uploaded isn't hidden without saying so", ask?.ok === false && ask.code === "uploaded" && !!remoteFile("website", S1), JSON.stringify(ask));
  const h2 = priv(A, S1, "--on", "--even-if-uploaded");
  check("private: then it leaves GitHub, and this PC keeps all of it", h2?.ok === true && h2.wasUploaded === true && !remoteFile("website", S1) && has(fA, "maya adds more"), JSON.stringify(h2));
  run(A, ["pull-all", "--json"]);
  run(B, ["pull-all", "--json"]);
  check("private: it stays here through a sync; the other PC's copy goes to its backup", fs.existsSync(fA) && !localOf(B, S1).length && fs.readdirSync(path.join(B.sync, "backups", "deleted"), { recursive: true }).some((f) => String(f).includes(S1)));
  fs.appendFileSync(fA, msg(16, word("onlyalexseesthis"), S1));
  run(A, ["push", "--session", S1, "--cwd", PA]);
  check("private: what is written after that never goes up", !inHistory(word("onlyalexseesthis")));
  priv(A, S1, "--off");
  run(A, ["push", "--session", S1, "--cwd", PA]);
  const p4 = sentOf(S1);
  check("private: shared again, everyone's messages are still theirs", p4?.startedBy === alex && p4.sent[maya]?.join() === "00000014,00000015" && p4.sent[alex]?.join() === "00000011,00000016", JSON.stringify(p4));
  run(B, ["pull", S1, "--cwd", PB]);
  check("private: and the other PC has it again", localOf(B, S1).length === 1 && has(localOf(B, S1)[0], word("onlyalexseesthis")));

  // Committed while GitHub was out of reach, then made private: the waiting commit loses it.
  const S5 = "7ea00000-0000-4000-8000-000000000005";
  fs.writeFileSync(tpath(A, PA, S5), msg(51, word("waitingsecret"), S5));
  const hooks = path.join(REMOTE, "hooks");
  fs.writeFileSync(path.join(hooks, "pre-receive"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  run(A, ["push", "--session", S5, "--cwd", PA]);
  edit(A, [{ session: S0, field: "title", value: "an edit that waits too" }]);
  const h5 = priv(A, S5, "--on");
  fs.rmSync(path.join(hooks, "pre-receive"));
  run(A, ["push-pending", "--json"]);
  check("private: an upload that hadn't left yet never does, and the edit beside it still goes", h5?.ok === true && h5.wasUploaded === false && !inHistory(word("waitingsecret")) && remoteFile("_state", "", "pc-a.jsonl").includes("an edit that waits too"), JSON.stringify(h5));

  // Renamed, then made private: the name doesn't go up either, and one that has is said.
  const S8 = "7ea00000-0000-4000-8000-000000000008";
  fs.writeFileSync(tpath(A, PA, S8), msg(81, word("namedsecret"), S8));
  const block = () => fs.writeFileSync(path.join(hooks, "pre-receive"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const unblock = () => fs.rmSync(path.join(hooks, "pre-receive"));
  block();
  edit(A, [{ session: S8, field: "title", value: word("waitingname") }]);
  edit(A, [{ session: S0, field: "title", value: "another edit that waits" }]);
  const h8 = priv(A, S8, "--on");
  unblock();
  run(A, ["push-pending", "--json"]);
  const l8 = jsonOf(run(A, ["list", "--json"])).state[S8];
  check("private: a name given just before never leaves, and is kept here", h8?.ok === true && h8.wasUploaded === false && !inHistory(word("waitingname")) && l8?.title === word("waitingname") && remoteFile("_state", "", "pc-a.jsonl").includes("another edit that waits"), JSON.stringify([h8, l8]));
  const S9 = "7ea00000-0000-4000-8000-000000000009";
  fs.writeFileSync(tpath(A, PA, S9), msg(91, word("bodyneverseen"), S9));
  edit(A, [{ session: S9, field: "title", value: "a name that went up" }]);
  const h9 = priv(A, S9, "--on");
  check("private: one whose name is on GitHub already isn't hidden without saying so", h9?.ok === false && h9.code === "uploaded", JSON.stringify(h9));
  const h9b = priv(A, S9, "--on", "--even-if-uploaded");
  check("private: and then it is, without its messages ever going", h9b?.ok === true && h9b.wasUploaded === true && !inHistory(word("bodyneverseen")), JSON.stringify(h9b));
  // A name taken away while private stays away.
  edit(A, [{ session: S9, field: "title", value: null }]);
  priv(A, S9, "--off");
  run(B, ["pull-all", "--json", "--no-local"]);
  check("private: a name taken away meanwhile doesn't come back when it's shared", !jsonOf(run(B, ["list", "--json"])).state[S9]?.title);

  // A big upload cut off part way: some of it is on GitHub, with no meta.json yet.
  const S10 = "7ea00000-0000-4000-8000-000000000010";
  fs.writeFileSync(tpath(A, PA, S10), msg(101, word("bigchatpart"), S10));
  const half = path.join(T, "half");
  gitq(["-c", "core.longpaths=true", "clone", "-q", REMOTE, half], T);
  const partOf = (root) => {
    fs.mkdirSync(path.join(root, "website", S10), { recursive: true });
    fs.writeFileSync(path.join(root, "website", S10, "transcript.jsonl.001.gz"), word("bigchatpart"));
  };
  partOf(half);
  gitq(["add", "."], half);
  gitq(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "Add website: x (PC-A) [step 1]"], half);
  gitq(["push", "-q", "origin", "main"], half);
  const h10 = priv(A, S10, "--on");
  check("private: part of a big upload on GitHub counts as uploaded", h10?.ok === false && h10.code === "uploaded", JSON.stringify(h10));
  const h10b = priv(A, S10, "--on", "--even-if-uploaded");
  check("private: and that part is taken off", h10b?.ok === true && !remoteFile("website", S10, "transcript.jsonl.001.gz"), JSON.stringify(h10b));
  // The same, with the step still waiting on this PC.
  const S11 = "7ea00000-0000-4000-8000-000000000011";
  fs.writeFileSync(tpath(A, PA, S11), msg(111, "big too", S11));
  const repoA = path.join(A.sync, "repo");
  fs.mkdirSync(path.join(repoA, "website", S11), { recursive: true });
  fs.writeFileSync(path.join(repoA, "website", S11, "transcript.jsonl.001.gz"), word("stepthatwaits"));
  gitq(["add", "."], repoA);
  gitq(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "Add website: y (PC-A) [step 1]"], repoA);
  const h11 = priv(A, S11, "--on");
  run(A, ["push-pending", "--json"]);
  check("private: a step of a big upload that hadn't left never does", h11?.ok === true && h11.wasUploaded === false && !inHistory(word("stepthatwaits")), JSON.stringify(h11));

  // What is made from a private chat is private too.
  const branched = (n, text, id, from, was) => msg(n, text, id, { forkedFrom: { sessionId: from, messageUuid: uid(was) } });
  const [F1, F2, F3, F4] = [1, 2, 3, 4].map((n) => `7ea00000-0000-4000-8000-0000000000f${n}`);
  fs.writeFileSync(tpath(A, PA, F1), branched(201, word("branchedsecret"), F1, S8, 81) + msg(202, "and on", F1));
  fs.writeFileSync(tpath(A, PA, F2), branched(203, word("branchedsecret"), F2, F1, 201));
  // (With the same messages and nothing that says so.)
  fs.writeFileSync(tpath(A, PA, F3), msg(81, word("namedsecret"), F3) + msg(204, "goes on", F3));
  edit(A, [{ session: F2, field: "title", value: word("branchname") }]);
  hook(A, "stop", { session_id: F1, transcript_path: tpath(A, PA, F1), cwd: PA });
  for (const f of [F1, F2, F3]) run(A, ["push", "--auto", "--session", f, "--transcript", tpath(A, PA, f), "--cwd", PA]);
  run(A, ["upload-existing", "--json"]);
  const pf = Object.keys(JSON.parse(fs.readFileSync(path.join(A.sync, "private.json"), "utf8")).chats);
  check("private: a branch of a private chat, and a branch of that, stay here too", [F1, F2, F3].every((f) => pf.includes(f) && !remoteFile("website", f)) && !inHistory(word("branchedsecret")) && !inHistory(word("namedsecret")) && !inHistory(word("branchname")), JSON.stringify(pf));
  fs.writeFileSync(tpath(A, PA, F4), msg(205, "it said: \"forkedFrom\":{\"sessionId\":\"" + S8 + "\"}", F4));
  run(A, ["push", "--auto", "--session", F4, "--transcript", tpath(A, PA, F4), "--cwd", PA]);
  check("private: a chat that only quotes one isn't", !!remoteFile("website", F4));
  priv(A, F1, "--off");
  run(A, ["push", "--session", F1, "--cwd", PA]);
  check("private: a branch you share yourself is shared", !!remoteFile("website", F1));

  // A copy of a chat everyone has isn't secret because another copy of it is.
  const [C1, C2, C3] = [1, 2, 3].map((n) => `7ea00000-0000-4000-8000-0000000000c${n}`);
  const copied = (id) => msg(21, "alex asks", id, { forkedFrom: { sessionId: S2, messageUuid: uid(21) } });
  fs.writeFileSync(tpath(A, PA, C1), copied(C1) + msg(211, word("mineonly"), C1));
  priv(A, C1, "--on");
  fs.writeFileSync(tpath(A, PA, C2), copied(C2) + msg(212, "for everyone", C2));
  run(A, ["push", "--auto", "--session", C2, "--transcript", tpath(A, PA, C2), "--cwd", PA]);
  fs.writeFileSync(tpath(A, PA, C3), msg(21, "alex asks", C3) + msg(211, word("mineonly"), C3));
  const dry = run(A, ["push", "--dry-run", "--session", C3, "--cwd", PA]);
  const dryKept = !fs.readFileSync(path.join(A.sync, "private.json"), "utf8").includes(C3);
  run(A, ["push", "--auto", "--session", C3, "--transcript", tpath(A, PA, C3), "--cwd", PA]);
  check("private: another copy of a chat everyone has goes up; one with the private copy's own messages doesn't", !!remoteFile("website", C2) && !remoteFile("website", C3) && !inHistory(word("mineonly")), dry.stdout);
  check("private: a dry run changes nothing", dryKept);
  // P is made private after Q, a copy of it, went up: a copy of Q is still for everyone.
  const [P1, Q1, Q2] = [4, 5, 6].map((n) => `7ea00000-0000-4000-8000-0000000000c${n}`);
  fs.writeFileSync(tpath(A, PA, P1), msg(221, "for all, then", P1));
  run(A, ["push", "--session", P1, "--cwd", PA]);
  fs.writeFileSync(tpath(A, PA, Q1), msg(221, "for all, then", Q1, { forkedFrom: { sessionId: P1, messageUuid: uid(221) } }));
  run(A, ["push", "--session", Q1, "--cwd", PA]);
  priv(A, P1, "--on", "--even-if-uploaded");
  fs.writeFileSync(tpath(A, PA, Q2), msg(221, "for all, then", Q2, { forkedFrom: { sessionId: Q1, messageUuid: uid(221) } }));
  run(A, ["push", "--session", Q2, "--cwd", PA]);
  check("private: a copy of a copy everyone has goes up, though the first one is private now", !remoteFile("website", P1) && !!remoteFile("website", Q2));

  // Made private with a refresh cut off between its fetch and the rest: nothing of the others' is undone.
  const [M1, S14] = ["7ea00000-0000-4000-8000-0000000000d1", "7ea00000-0000-4000-8000-000000000014"];
  fs.writeFileSync(tpath(B, PB, M1), msg(301, "maya's own chat", M1));
  run(B, ["push", "--session", M1, "--cwd", PB]);
  gitq(["fetch", "-q", "origin"], repoA);
  fs.renameSync(REMOTE, `${REMOTE}.away`);
  fs.writeFileSync(tpath(A, PA, S14), msg(141, "x", S14));
  edit(A, [{ session: S14, field: "title", value: word("cutoffname") }]);
  edit(A, [{ session: S0, field: "title", value: "waits through a cut off refresh" }]);
  // (And with the PC's own git refusing commits: nothing that waits is lost.)
  const commitHook = path.join(repoA, ".git", "hooks", "pre-commit");
  fs.mkdirSync(path.dirname(commitHook), { recursive: true });
  fs.writeFileSync(commitHook, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const h14 = priv(A, S14, "--on");
  fs.rmSync(commitHook);
  fs.renameSync(`${REMOTE}.away`, REMOTE);
  run(A, ["push-pending", "--json"]);
  check("private: with a refresh cut off half way, the others' chats stay on GitHub and other edits still go", h14?.ok === true && !!remoteFile("website", M1) && !inHistory(word("cutoffname")) && remoteFile("_state", "", "pc-a.jsonl").includes("waits through a cut off refresh"), JSON.stringify(h14));
  check("private: and the sync folder is clean after it", gitq(["status", "--porcelain"], repoA).stdout.trim() === "", gitq(["status", "--porcelain"], repoA).stdout);

  // One being made now is marked before it has a file, GitHub or not.
  const S12 = "7ea00000-0000-4000-8000-000000000012";
  const h12 = priv(A, S12, "--on", "--new");
  fs.writeFileSync(tpath(A, PA, S12), msg(121, word("bornprivate"), S12));
  const p12 = jsonOf(run(A, ["push", "--session", S12, "--cwd", PA, "--json"]));
  check("private: a chat marked before its first line never goes up", h12?.ok === true && p12?.code === "private" && !inHistory(word("bornprivate")), JSON.stringify([h12, p12]));

  // At the end of a reply: only a chat GitHub has goes up at once.
  const S13 = "7ea00000-0000-4000-8000-000000000013";
  fs.writeFileSync(tpath(A, PA, S13), msg(131, "a first reply", S13));
  const later = jsonOf(run(A, ["push", "--session", S13, "--cwd", PA, "--if-uploaded", "--json"]));
  const notYet = !remoteFile("website", S13);
  run(A, ["push", "--session", S13, "--cwd", PA]);
  fs.appendFileSync(tpath(A, PA, S13), msg(132, word("asecondreply"), S13));
  const now = jsonOf(run(A, ["push", "--session", S13, "--cwd", PA, "--if-uploaded", "--json"]));
  check("a new chat waits for its usual upload; one the others have goes up at once", later?.ok === true && later.later === true && notYet && now?.ok === true && inHistory(word("asecondreply")), JSON.stringify([later, now]));

  // The list damaged: nobody can say which chats are private, so nothing goes up.
  for (const f of ["private.json", "private.json.bak"]) fs.writeFileSync(path.join(A.sync, f), "{ damaged");
  const S6 = "7ea00000-0000-4000-8000-000000000006";
  fs.writeFileSync(tpath(A, PA, S6), msg(61, "while damaged", S6));
  const dam = run(A, ["push", "--session", S6, "--cwd", PA]);
  check("private: with the list unreadable, no chat uploads", dam.status !== 0 && !remoteFile("website", S6), dam.stdout + dam.stderr);
  for (const f of ["private.json", "private.json.bak"]) fs.rmSync(path.join(A.sync, f));
  // Deleting a private one.
  priv(A, S6, "--on");
  const del = edit(A, [{ session: S6, field: "deleted", value: true }]);
  check("private: deleting one moves it to the backup, and tells nobody", del?.ok === true && !localOf(A, S6).length && !remoteFile("_state", "", "pc-a.jsonl").includes(S6), JSON.stringify(del));

  // Not a team's any more: everyone's own pins are in the one list again.
  edit(B, [{ session: S2, field: "myPin", value: true }]);
  run(A, ["pull-all", "--json", "--no-local"]);
  const off = team(A, { team: false });
  const pins = () => jsonOf(run(B, ["pull-all", "--json", "--no-local"])) && jsonOf(run(B, ["list", "--json"])).state;
  const s = pins();
  check("team: turned off, both people's pins are the workspace's", off?.team === false && s[S1]?.pinned === true && s[S2]?.pinned === true, JSON.stringify([off, s?.[S1], s?.[S2]]));
}

for (const x of results) console.log(`${x.ok ? "PASS" : "FAIL"}  ${x.name}${x.ok || !x.detail ? "" : `\n      ${String(x.detail).trim().slice(0, 500).replace(/\n/g, "\n      ")}`}`);
console.log(`\n${results.filter((x) => x.ok).length}/${results.length} passed`);
process.exit(results.every((x) => x.ok) ? 0 : 1);
