// Leaving pictures and helper logs out of what goes to GitHub, between two pretend PCs (a local
// bare repo stands in for GitHub; every chat here is made up). Also with an older engine on the
// other PC, taken from this repository's own history (left out where that isn't there).
// Run: node test-lean.mjs [parts, by number: 1,3]   (1 off and on, 3 round trips, 4 two copies, 5 big, 6 logs, 7 kept here)
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(HERE);
const T = path.join(os.tmpdir(), `conversation-sync-lean-${process.pid}`);
fs.mkdirSync(T, { recursive: true });
const wanted = process.argv[2]?.split(",");
const part = (n) => !wanted || wanted.includes(String(n));
let failed = 0;
let count = 0;
const check = (name, ok, detail = "") => {
  count++;
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n      ${String(detail).slice(0, 900)}`}`);
};
const git = (args, cwd = T, raw = false) => {
  const r = spawnSync("git", ["-c", "core.longpaths=true", ...args], { cwd, encoding: raw ? "buffer" : "utf8", maxBuffer: 2 ** 30 });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return raw ? r.stdout : r.stdout.trim();
};
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|CONVERSATIONS_)/.test(k)));

/** GitHub and two PCs of its own for each scenario. */
function world(name, { oldOn = null, env: extra = {} } = {}) {
  const W = path.join(T, name);
  fs.mkdirSync(W);
  const REMOTE = path.join(W, "remote.git");
  git(["init", "-q", "--bare", "-b", "main", REMOTE]);
  const seed = path.join(W, "seed");
  git(["clone", "-q", REMOTE, seed]);
  fs.writeFileSync(path.join(seed, ".gitattributes"), "* -text\n");
  git(["add", "."], seed);
  git(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init"], seed);
  git(["push", "-q", "origin", "HEAD:main"], seed);
  const pc = (n) => {
    const work = path.join(W, n, "work", "website");
    fs.mkdirSync(work, { recursive: true });
    git(["init", "-q"], work);
    git(["remote", "add", "origin", "https://github.com/Acme/Website"], work);
    const claude = path.join(W, n, ".claude");
    const sync = path.join(W, n, "sync");
    const dir = path.join(claude, "projects", path.resolve(work).replace(/[^A-Za-z0-9]/g, "-"));
    fs.mkdirSync(dir, { recursive: true });
    const tool = oldOn?.[n] ?? path.join(HERE, "sync.mjs");
    const env = { ...clean, CLAUDE_CONFIG_DIR: claude, CLAUDE_SYNC_HOME: sync, CLAUDE_SYNC_LIVE_WINDOW_MS: "1", ...extra };
    const run = (args, input) => spawnSync(process.execPath, [tool, ...args], { encoding: "utf8", env, input, maxBuffer: 2 ** 28 });
    const ok = (args, input) => {
      const r = run(args, input);
      if (r.status !== 0) check(`${n}: ${args.join(" ")}`, false, r.stdout + r.stderr);
      return r;
    };
    ok(["setup", "--remote", REMOTE, "--machine", n]);
    return {
      work, dir, sync, run, ok, env,
      file: (id) => path.join(dir, `${id}.jsonl`),
      push: (id) => ok(["push", "--session", id, "--cwd", work]),
      pull: (id) => ok(["pull", id, "--cwd", work]),
      set: (k, v) => ok(["config", "--json", "--set", `${k}=${v}`]),
    };
  };
  const has = (id, f) => spawnSync("git", ["cat-file", "-e", `main:website/${id}/${f}`], { cwd: REMOTE }).status === 0;
  const remote = (id, f = "transcript.jsonl") => git(["show", `main:website/${id}/${f}`], REMOTE, true).toString("utf8");
  const up = (id) => has(id, "transcript.parts.json") ? JSON.parse(remote(id, "transcript.parts.json")).parts.map((p) => remote(id, p.file ?? p.name)).join("") : remote(id);
  const files = (id) => git(["ls-tree", "-r", "--name-only", "main", `website/${id}/`], REMOTE).split("\n").map((f) => f.slice(`website/${id}/`.length));
  return { REMOTE, A: pc("PC-A"), B: pc("PC-B"), up, remote, files, has };
}

// ------------------------------------------------------------ made-up chats

const pic = (n = 3000) => crypto.randomBytes(n).toString("base64");
const uuid = () => crypto.randomUUID();
let clock = 1.7e12;
const entry = (id, type, content, more = {}) => ({ parentUuid: null, isSidechain: false, type, uuid: uuid(), message: { role: type, content }, timestamp: new Date((clock += 1000)).toISOString(), sessionId: id, version: "2.1.0", entrypoint: "cli", ...more });
const text = (id, who, t) => entry(id, who, [{ type: "text", text: t }]);
const lines = (list) => list.map((e) => JSON.stringify(e)).join("\n") + "\n";
const image = (data) => ({ type: "image", source: { type: "base64", media_type: "image/png", data } });

/** Every way a picture or document gets into a Claude Code chat, each with data of its own. */
function chatWithPictures(id, { secret = "" } = {}) {
  const data = Array.from({ length: 15 }, () => pic());
  const [pasted, read, readTwice, pdf, pdfTwice, mcp, mcpTwice, attached, queued, note, blob, loose, loose2, page, printed] = data;
  const upload = pic();
  const list = [
    entry(id, "user", [image(pasted), { type: "text", text: `What is in this picture? ${secret}` }]),
    entry(id, "assistant", [{ type: "tool_use", id: "t1", name: "Read", input: { file_path: "/x/a.png" } }]),
    entry(id, "user", [{ type: "tool_result", tool_use_id: "t1", content: [image(read)] }], { toolUseResult: { type: "image", file: { base64: readTwice, type: "image/png", originalSize: 3000 } } }),
    entry(id, "assistant", [{ type: "tool_use", id: "t2", name: "Read", input: { file_path: "/x/a.pdf" } }]),
    entry(id, "user", [{ type: "tool_result", tool_use_id: "t2", content: "PDF read" }], { toolUseResult: { type: "pdf", file: { filePath: "/x/a.pdf", base64: pdfTwice, originalSize: 3000 } } }),
    entry(id, "user", [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf } }], { isMeta: true }),
    entry(id, "assistant", [{ type: "tool_use", id: "t3", name: "mcp__shot__take", input: { base64: upload } }]),
    entry(id, "user", [{ type: "tool_result", tool_use_id: "t3", content: [{ type: "text", text: "Here" }, image(mcp)] }], { toolUseResult: [{ type: "text", text: "Here" }, { type: "image", data: mcpTwice, mimeType: "image/png" }, { type: "resource", resource: { uri: "x://y", mimeType: "application/pdf", blob } }] }),
    { type: "attachment", uuid: uuid(), sessionId: id, timestamp: new Date((clock += 1000)).toISOString(), attachment: { type: "file", filename: "/x/b.png", content: { type: "image", file: { base64: attached, type: "image/png", originalSize: 9 } } } },
    { type: "attachment", uuid: uuid(), sessionId: id, timestamp: new Date((clock += 1000)).toISOString(), attachment: { type: "queued_command", prompt: [{ type: "text", text: "and this" }, image(queued)] } },
    entry(id, "user", [{ type: "tool_result", tool_use_id: "t4", content: "cells" }], { toolUseResult: { type: "notebook", file: { cells: [{ outputs: [{ output_type: "display_data", text: "plot", image: { image_data: note, media_type: "image/png" } }] }] } } }),
    entry(id, "user", [{ type: "tool_result", tool_use_id: "t5", content: "pages" }], { toolUseResult: { type: "parts", file: { pages: [{ base64: page, mediaType: "image/png" }] } } }),
    entry(id, "user", [{ type: "tool_result", tool_use_id: "t6", content: [image(printed)] }], { toolUseResult: { stdout: `data:image/png;base64,${printed}`, stderr: "", interrupted: false, isImage: true } }),
    // Two entries with no uuid, the same but for their picture.
    { type: "queue-operation", operation: "enqueue", sessionId: id, content: [image(loose)] },
    { type: "queue-operation", operation: "enqueue", sessionId: id, content: [image(loose2)] },
    text(id, "assistant", "A boat. The field is called \"base64\" and an example is {\"type\":\"image\",\"source\":{\"type\":\"base64\",\"data\":\"QUJD\"}}."),
  ];
  return { list, data, upload };
}
const parse = (t) => t.split("\n").filter(Boolean).map((l) => JSON.parse(l));
const read = (f) => fs.readFileSync(f, "utf8");
const has = (t, data) => data.filter((d) => t.includes(d)).length;
/** Every entry once (by uuid, or as it reads without what was left out). */
const once = (t) => {
  const ids = parse(t).map((e) => e.uuid).filter(Boolean);
  return new Set(ids).size === ids.length;
};
/** Nothing left that Claude's API would refuse: an image or document with no data in it. */
const valid = (v) => Array.isArray(v) ? v.every(valid) : !v || typeof v !== "object" ? true
  : !(/^(image|document)$/.test(v.type) && v.source?.type === "base64" && !v.source.data) && !(/^(image|pdf)$/.test(v.type) && v.file && !v.file.base64) && Object.values(v).every(valid);

// ------------------------------------------------------------ 1. off unless you turn it on
if (part(1)) {
  const w = world("off");
  const id = uuid();
  const { list, data } = chatWithPictures(id);
  fs.writeFileSync(w.A.file(id), lines(list));
  w.A.push(id);
  check("off by default: the upload is the chat byte for byte", w.up(id) === lines(list));
  const s = JSON.parse(w.A.ok(["config", "--json"]).stdout).config;
  check("both settings say they are off", s.leaveOutImages === false && s.leaveOutHelperLogs === false, JSON.stringify(s));
  check("a setting takes only on or off", w.A.run(["config", "--json", "--set", "leaveOutImages=maybe"]).status !== 0 || /cannot be/.test(w.A.run(["config", "--json", "--set", "leaveOutImages=maybe"]).stdout));

  // ------------------------------------------- 2. one already on GitHub with its pictures
  w.B.pull(id);
  w.A.set("leaveOutImages", true);
  const more = pic();
  fs.appendFileSync(w.A.file(id), lines([entry(id, "user", [image(more), { type: "text", text: "and a new one" }])]));
  const local = read(w.A.file(id));
  w.A.push(id);
  let up = w.up(id);
  check("already on GitHub: what was there stays, the new message goes up without its picture", up.startsWith(lines(list)) && !up.includes(more) && up.includes("and a new one") && parse(up).length === list.length + 1, `${parse(up).length} entries`);
  w.B.pull(id);
  fs.appendFileSync(w.B.file(id), lines([text(id, "assistant", "from B")]));
  w.B.push(id);
  w.A.pull(id);
  check("  and it goes on both ways with nothing twice", once(read(w.A.file(id))) && parse(read(w.A.file(id))).length === list.length + 2 && read(w.A.file(id)).startsWith(local) && read(w.A.file(id)).includes("from B"));
  const before = git(["rev-parse", "main"], w.REMOTE);
  w.A.push(id);
  w.B.push(id);
  w.A.pull(id);
  check("  and then there is nothing to upload any more", w.up(id) === (up = w.up(id)) && parse(up).length === list.length + 2 && git(["diff", "--name-only", before, "main"], w.REMOTE).split("\n").filter((f) => /transcript/.test(f)).length === 0);
  w.A.set("leaveOutImages", false);
  w.A.push(id);
  check("  turned off again: nothing is uploaded twice", parse(w.up(id)).length === list.length + 2 && !w.up(id).includes(more));
  check("  the PC that made it has every picture", has(read(w.A.file(id)), [...data, more]) === data.length + 1);
}

// ------------------------------------------------------------ 3. A > GitHub > B > A
const olds = ["v0.5.94", "v0.5.98", "a6c0e84"].map((ref) => {
  const dir = path.join(T, `engine-${ref}`);
  fs.mkdirSync(dir);
  for (const f of ["engine.mjs", "sync.mjs"]) {
    const r = spawnSync("git", ["show", `${ref}:_sync/${f}`], { cwd: ROOT, encoding: "utf8", maxBuffer: 2 ** 26 });
    if (r.status !== 0) return null;
    fs.writeFileSync(path.join(dir, f), r.stdout);
  }
  return { ref, tool: path.join(dir, "sync.mjs") };
}).filter(Boolean);
if (!olds.length) console.log("(no older engine in this checkout: those tests are left out)");

for (const old of part(3) ? [null, ...olds] : []) {
  const who = old ? `B on ${old.ref}: ` : "";
  const w = world(old ? `trip-${old.ref}` : "trip", old ? { oldOn: { "PC-B": old.tool } } : {});
  const id = uuid();
  const token = `ghp_${"a".repeat(36)}`;
  const { list, data, upload } = chatWithPictures(id, { secret: token });
  const helper = pic();
  const logs = path.join(w.A.dir, id);
  fs.writeFileSync(w.A.file(id), lines(list));
  fs.mkdirSync(path.join(logs, "subagents"), { recursive: true });
  fs.mkdirSync(path.join(logs, "tool-results"), { recursive: true });
  fs.writeFileSync(path.join(logs, "subagents", "agent-a.jsonl"), lines([entry(id, "user", [{ type: "tool_result", tool_use_id: "s1", content: [image(helper)] }], { toolUseResult: { type: "image", file: { base64: helper, type: "image/png" } } })]));
  fs.writeFileSync(path.join(logs, "tool-results", "shot.png"), crypto.randomBytes(500));
  fs.writeFileSync(path.join(logs, "tool-results", "mcp.json"), JSON.stringify([{ type: "image", data: helper, mimeType: "image/png" }]));
  fs.writeFileSync(path.join(logs, "tool-results", "out.txt"), "plain output\n");
  const original = read(w.A.file(id));
  w.A.set("leaveOutImages", true);
  w.A.push(id);
  const up = w.up(id);
  check(`${who}no picture is in what goes up, nor a second copy of one`, has(up, data) === 0, `${has(up, data)} of ${data.length} left`);
  check(`${who}each entry is still there, and valid`, parse(up).length === list.length && parse(up).every((e, i) => e.uuid === list[i].uuid) && valid(parse(up)));
  check(`${who}what Claude gave a tool, and text about base64, stay as they were`, up.includes(upload) && up.includes(JSON.stringify(list.at(-1))));
  check(`${who}secrets are still taken out`, !up.includes(token) && up.includes("[REDACTED GitHub token"));
  check(`${who}the title isn't the note`, JSON.parse(w.remote(id, "meta.json")).title.startsWith("What is in this picture?"), w.remote(id, "meta.json"));
  check(`${who}helper logs go up without theirs, and saved pictures stay here`, w.files(id).includes("files/tool-results/out.txt") && !w.files(id).some((f) => /\.png$/.test(f)) && !w.remote(id, "files/subagents/agent-a.jsonl").includes(helper) && !w.remote(id, "files/tool-results/mcp.json").includes(helper), w.files(id).join());

  w.B.pull(id);
  check(`${who}B has GitHub's copy`, read(w.B.file(id)) === up);
  const onB = pic();
  fs.appendFileSync(w.B.file(id), lines([entry(id, "user", [image(onB), { type: "text", text: "carried on at B" }]), text(id, "assistant", "answer at B")]));
  w.B.push(id);
  const back = w.up(id);
  check(`${who}carried on at B: only the new messages are added`, back.startsWith(up) && parse(back).length === list.length + 2 && has(back, data) === 0);
  w.A.pull(id);
  const a = read(w.A.file(id));
  check(`${who}back on A: its own copy is untouched, the new messages are at its end`, a.startsWith(original) && parse(a).length === list.length + 2 && a.includes("answer at B") && has(a, data) === data.length, `${parse(a).length} entries`);
  fs.appendFileSync(w.A.file(id), lines([text(id, "user", "again at A")]));
  w.A.push(id);
  w.B.pull(id);
  w.B.push(id);
  w.A.pull(id);
  w.A.push(id);
  const end = [w.up(id), read(w.A.file(id)), read(w.B.file(id))];
  check(`${who}after another round trip: the same ${list.length + 3} entries everywhere, none twice`, end.every((t) => parse(t).length === list.length + 3 && once(t)), end.map((t) => parse(t).length).join());
  check(`${who}no picture came back to GitHub or B, and A still has its own`, has(end[0], data) === 0 && has(end[2], data) === 0 && end[1].startsWith(original));
  check(`${who}A's helper logs are as they were`, read(path.join(logs, "subagents", "agent-a.jsonl")).includes(helper) && parse(read(path.join(logs, "subagents", "agent-a.jsonl"))).length === 1);
}

// ------------------------------------------------------------ 4. two copies on one PC
if (part(4)) {
  const w = world("copies");
  const id = uuid();
  const { list, data } = chatWithPictures(id);
  fs.writeFileSync(w.A.file(id), lines(list));
  w.A.set("leaveOutImages", true);
  w.A.push(id);
  // The one with only the notes is the bigger one, so it's the one that stays.
  const extra = Array.from({ length: 900 }, (_, i) => text(id, "assistant", `long answer ${i} ${"x".repeat(200)}`));
  fs.writeFileSync(w.A.file(id), w.up(id) + lines(extra));
  const work2 = path.join(path.dirname(w.A.work), "website-old");
  fs.mkdirSync(work2);
  const other = path.join(path.dirname(w.A.dir), path.resolve(work2).replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(other);
  const own = text(id, "assistant", "only in the other copy");
  fs.writeFileSync(path.join(other, `${id}.jsonl`), lines([...list, own]));
  w.A.pull(id);
  const kept = read(w.A.file(id));
  check("two copies on one PC become one, with its pictures", !fs.existsSync(path.join(other, `${id}.jsonl`)) && has(kept, data) === data.length && once(kept) && parse(kept).length === list.length + 901 && !kept.includes("leftOutOfSync"), `${has(kept, data)} pictures, ${parse(kept).length} entries`);
  // The other way round: the one that stays has the pictures; the one put away gives nothing.
  fs.writeFileSync(path.join(other, `${id}.jsonl`), w.up(id));
  w.A.pull(id);
  check("  and a copy with only the notes changes nothing", read(w.A.file(id)) === kept);

  // Claude Code adds to the one that stays while it is being rewritten: not a line is lost.
  const deep = `{"type":"user","uuid":"${uuid()}","base64":${"[".repeat(60_000)}${"]".repeat(60_000)}}\n`;
  const lost = [];
  let swaps = 0;
  for (let round = 0; round < 6; round++) {
    const id2 = uuid();
    const { list: l2, data: d2 } = chatWithPictures(id2);
    const long = Array.from({ length: 12_000 }, (_, i) => text(id2, "assistant", `answer ${i} ${"y".repeat(900)}`));
    fs.writeFileSync(w.A.file(id2), lines(l2));
    w.A.push(id2);
    const file = w.A.file(id2);
    fs.writeFileSync(file, w.up(id2) + (round ? "" : deep) + lines(long));
    fs.writeFileSync(path.join(other, `${id2}.jsonl`), lines(l2));
    const writer = spawn(process.execPath, ["-e", `
      const fs = require("fs"); let n = 0; const end = Date.now() + 60000;
      const next = () => { if (Date.now() > end || fs.existsSync(process.argv[2])) { console.log(n); return; }
        fs.appendFileSync(process.argv[1], JSON.stringify({ type: "user", uuid: "w-" + n, sessionId: "x", message: { role: "user", content: "written meanwhile" } }) + "\\n"); n++; setTimeout(next, 25 + Math.random() * 25); };
      next();`, file, `${file}.stop`], { stdio: ["ignore", "pipe", "inherit"] });
    let said = "";
    writer.stdout.on("data", (x) => (said += x));
    const ended = new Promise((res) => writer.on("close", res));
    const pulled = spawn(process.execPath, [path.join(HERE, "sync.mjs"), "pull", id2, "--cwd", w.A.work], { env: w.A.env, stdio: "ignore" });
    await new Promise((res) => pulled.on("close", res));
    fs.writeFileSync(`${file}.stop`, "");
    await ended;
    fs.rmSync(`${file}.stop`);
    const n = Number(said);
    const after = read(file).split("\n").filter(Boolean);
    const audit = (stage, rows) => {
      const seen = rows.flatMap((x) => x.match(/"uuid":"w-\d+"/g) ?? []);
      const missing = Array.from({ length: n }, (_, i) => `"uuid":"w-${i}"`).filter((x) => !seen.includes(x));
      if (!missing.length && seen.length === n && rows.length === l2.length + long.length + n + (round ? 0 : 1)) return;
      const dir = path.join(w.A.sync, "backups", "replaced", id2);
      const backups = fs.existsSync(dir) ? fs.readdirSync(dir).map((name) => read(path.join(dir, name))) : [];
      const saved = missing.filter((x) => backups.some((v) => v.includes(x)));
      lost.push(`${stage}: ${seen.length} of ${n}, ${rows.length} lines, ${missing.length} missing, ${saved.length} in backup, ${seen.length - new Set(seen).size} duplicates`);
    };
    audit("first pull", after);
    if (has(after.join("\n"), d2) === d2.length) swaps++;
    // Whatever happened, once it's quiet the two become one, with the pictures.
    w.A.pull(id2);
    audit("next pull", read(file).split("\n").filter(Boolean));
    if (has(read(file), d2) !== d2.length || fs.existsSync(path.join(other, `${id2}.jsonl`))) lost.push("not merged");
  }
  check(`added to while its pictures go back: nothing lost or twice (${swaps} of 6 went through at the first try)`, !lost.length, lost.join("; "));
  check("  and no half-done files are left beside it", !fs.readdirSync(w.A.dir).some((f) => /\.(tmp|old|stop)$/.test(f)), fs.readdirSync(w.A.dir).join());

  // Force the writer to finish just after the first size check on the old file.
  // Unix lets an open descriptor survive rename. Windows can refuse that rename,
  // so there the writer addresses the same file through a second hard link.
  const late = uuid();
  const file = w.A.file(late);
  const picture = pic();
  const original = entry(late, "user", [image(picture)]);
  fs.writeFileSync(file, lines([original]));
  w.A.push(late);
  const before = Array.from({ length: 20 }, (_, i) => text(late, "user", "before " + i));
  const during = text(late, "user", "during replacement");
  const concurrent = text(late, "user", "meanwhile in the new file");
  const after = text(late, "user", "after replacement");
  const split = text(late, "user", "written in parts");
  const second = path.join(other, late + ".jsonl");
  fs.writeFileSync(file, w.up(late) + lines(before));
  fs.writeFileSync(second, lines([original]));
  for (const p of [file, second]) fs.utimesSync(p, 1, 1);
  const dir = path.join(w.A.sync, "repo", "website", late);
  const meta = JSON.parse(read(path.join(dir, "meta.json")));
  // Import the engine only after pointing it at this test's two temporary folders.
  const savedEnv = { ...process.env };
  process.env.CLAUDE_CONFIG_DIR = w.A.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_SYNC_HOME = w.A.sync;
  const engine = await import("./engine.mjs");
  for (const name of ["CLAUDE_CONFIG_DIR", "CLAUDE_SYNC_HOME"]) {
    if (savedEnv[name] === undefined) delete process.env[name];
    else process.env[name] = savedEnv[name];
  }
  const link = path.join(w.A.sync, "writer");
  if (process.platform === "win32") fs.linkSync(file, link);
  const writer = process.platform === "win32" ? link : fs.openSync(file, "a");
  const old = fs.statSync(file);
  const { renameSync, statSync, fstatSync } = fs;
  let swapped = false, fired = false, grew = false;
  const atSnapshot = (stat) => (...args) => {
    const st = stat(...args);
    if (swapped && !fired && st?.ino === old.ino && st.dev === old.dev) {
      fired = true;
      fs.appendFileSync(writer, lines([during]));
    } else if (fired && !grew && stat === fstatSync && st?.ino !== old.ino && st?.ino === statSync(file).ino) {
      // A second append lands on the new file between taking its snapshot
      // and replaying the first writer's line. Both must be visible now.
      grew = true;
      fs.appendFileSync(file, lines([concurrent]));
    }
    return st;
  };
  try {
    fs.renameSync = (a, b) => {
      renameSync(a, b);
      if (b === file) swapped = true;
    };
    fs.statSync = atSnapshot(statSync);
    fs.fstatSync = atSnapshot(fstatSync);
    engine.pullOne({ ...meta, sessionId: late, dir, key: "website" }, w.A.dir, new Set(), { known: engine.knownOwnedNames([w.A.work, work2]) });
  } finally {
    Object.assign(fs, { renameSync, statSync, fstatSync });
  }
  const exact = (contents, entries) => {
    const ids = parse(contents).map((e) => e.uuid);
    return ids.length === entries.length && entries.every((e) => ids.includes(e.uuid));
  };
  const first = [original, ...before, during, concurrent];
  check("a write through the old file after its size was read reaches the restored chat once", fired && read(file).includes(picture) && read(file).includes(during.uuid));
  check("the active chat gets both writers' messages once during the first pull", grew && exact(read(file), first),
    `${parse(read(file)).length - 1} of 22, old append present: ${read(file).includes(during.uuid)}, new append present: ${read(file).includes(concurrent.uuid)}`);
  const savedDir = path.join(w.A.sync, "backups", "replaced", late);
  check("the late line is still in the original file in backups", fs.readdirSync(savedDir).some((f) => read(path.join(savedDir, f)).includes(during.uuid)));
  w.A.ok(["pull-all", "--json"]);
  check("the next process finds all 22 without either writer repeating anything", exact(read(file), first));
  // A long-lived writer can finish even after the entire pull has returned.
  // The next process must notice despite an unchanged remote SHA and one local copy.
  fs.appendFileSync(writer, lines([during, after]) + lines([split]).slice(0, -1));
  const beforeSkip = read(file);
  w.A.ok(["pull-all", "--json", "--skip", late]);
  check("a chat the app has open is left alone even with a late write", read(file) === beforeSkip);
  w.A.ok(["pull-all", "--json"]);
  check("a late line is recovered across processes without doubling one or importing a fragment", exact(read(file), [...first, after]));
  fs.appendFileSync(writer, "\n");
  if (typeof writer === "number") fs.closeSync(writer);
  w.A.ok(["pull-all", "--json"]);
  w.A.ok(["pull-all", "--json"]);
  const final = [...first, after, split];
  check("once complete, a split write reaches the restored chat exactly once", exact(read(file), final));
  w.A.push(late);
  w.B.pull(late);
  check("the other PC receives every message once and no left-out picture", exact(read(w.B.file(late)), final) && !read(w.B.file(late)).includes(picture));
}

// ------------------------------------------------------------ 5. over GitHub's file limit
if (part(5)) {
  const w = world("big");
  const id = uuid();
  const data = [];
  const fd = fs.openSync(w.A.file(id), "w");
  const filler = "The tide table for Göcek, çok güzel 漢字. ".repeat(8000);
  for (let i = 0; i < 330; i++) {
    const e = i % 10 ? text(id, i % 2 ? "assistant" : "user", `${i} ${filler}`) : (data.push(pic(400_000)), entry(id, "user", [image(data.at(-1)), { type: "text", text: `picture ${i}` }]));
    fs.writeSync(fd, `${JSON.stringify(e)}\n`);
  }
  fs.closeSync(fd);
  const size = fs.statSync(w.A.file(id)).size;
  const sum = crypto.createHash("sha256").update(fs.readFileSync(w.A.file(id))).digest("hex");
  w.A.set("leaveOutImages", true);
  w.A.push(id);
  const up = w.up(id);
  check(`a chat of ${Math.round(size / 1e6)} MB goes up in parts without its pictures (${Math.round(Buffer.byteLength(up) / 1e6)} MB)`, Buffer.byteLength(up) > 95e6 && w.has(id, "transcript.parts.json") && has(up, data) === 0 && parse(up).length === 330);
  w.B.pull(id);
  fs.appendFileSync(w.B.file(id), lines([text(id, "user", "from B")]));
  w.B.push(id);
  w.A.pull(id);
  const a = fs.readFileSync(w.A.file(id));
  check("  and comes back to A with B's message, A's part as it was", crypto.createHash("sha256").update(a.subarray(0, size)).digest("hex") === sum && a.subarray(size).toString("utf8").includes("from B") && a.subarray(size).toString("utf8").trim().split("\n").length === 1);
}

// ------------------------------------------------------------ 6. helper logs left out
if (part(6)) {
  const w = world("logs");
  const id = uuid();
  const logs = path.join(w.A.dir, id, "subagents");
  fs.mkdirSync(logs, { recursive: true });
  fs.writeFileSync(w.A.file(id), lines([text(id, "user", "start a helper"), text(id, "assistant", "done")]));
  fs.writeFileSync(path.join(logs, "agent-a.jsonl"), lines([text(id, "user", "helper one")]));
  w.A.push(id);
  check("helper logs go up while the setting is off", w.files(id).includes("files/subagents/agent-a.jsonl"));
  w.A.set("leaveOutHelperLogs", true);
  fs.writeFileSync(path.join(logs, "agent-b.jsonl"), lines([text(id, "user", "helper two")]));
  fs.appendFileSync(path.join(logs, "agent-a.jsonl"), lines([text(id, "assistant", "more from helper one")]));
  fs.appendFileSync(w.A.file(id), lines([text(id, "user", "next")]));
  w.A.push(id);
  check("left out: the chat goes up, new logs don't, those there already stay", w.up(id).includes('"next"') && w.files(id).includes("files/subagents/agent-a.jsonl") && !w.files(id).some((f) => /agent-b/.test(f)) && !w.remote(id, "files/subagents/agent-a.jsonl").includes("more from"));
  const id2 = uuid();
  fs.mkdirSync(path.join(w.A.dir, id2, "tool-results"), { recursive: true });
  fs.writeFileSync(path.join(w.A.dir, id2, "tool-results", "out.txt"), "output");
  fs.writeFileSync(w.A.file(id2), lines([text(id2, "user", "with saved output")]));
  w.A.push(id2);
  w.B.pull(id2);
  fs.appendFileSync(w.B.file(id2), lines([text(id2, "assistant", "from B")]));
  w.B.push(id2);
  w.A.pull(id2);
  check("a chat without its logs opens on B, goes on, and comes back", !w.files(id2).some((f) => f.startsWith("files/")) && read(w.A.file(id2)).includes("from B") && fs.existsSync(path.join(w.A.dir, id2, "tool-results", "out.txt")));
  w.A.set("leaveOutHelperLogs", false);
  fs.appendFileSync(w.A.file(id), lines([text(id, "user", "last")]));
  w.A.push(id);
  check("on again: the logs follow with the chat's next upload", w.files(id).some((f) => /agent-b/.test(f)) && w.remote(id, "files/subagents/agent-a.jsonl").includes("more from"));
}

// ------------------------------------------------------------ 7. kept on this PC for now
if (part(7)) {
  const w = world("kept");
  const [a, b, c] = [uuid(), uuid(), uuid()];
  for (const id of [a, b, c]) fs.writeFileSync(w.A.file(id), lines([text(id, "user", `chat ${id}`)]));
  const settings = path.join(path.dirname(path.dirname(w.A.dir)), "settings.json");
  const list = () => JSON.parse(read(path.join(w.A.sync, "private.json"))).chats;
  const auto = (id, on = w.A) => on.ok(["push", "--auto", "--session", id, "--transcript", on.file(id), "--cwd", on.work]);
  const keep = (ids, on = w.A) => JSON.parse(on.run(["keep-here", "--json"], JSON.stringify(ids)).stdout);
  const send = (ids, on = w.A) => JSON.parse(on.run(["keep-here", "--send", "--json"], JSON.stringify(ids)).stdout);
  const edit = (id, field, value, on = w.A) => on.ok(["edit", "--json", "--ops", JSON.stringify([{ session: id, field, value }])]);
  const there = () => [a, b, c].filter((id) => w.has(id, "meta.json"));
  const everything = () => git(["log", "-p", "--all", "--text"], w.REMOTE);

  // Claude Code's own clean-up, which would delete them: this PC has the only copy.
  fs.writeFileSync(settings, JSON.stringify({ cleanupPeriodDays: 20, theme: "dark" }));
  let r = keep([a]);
  check("a short clean-up you chose yourself: nothing is kept, and it says why", !r.ok && /after 20 days/.test(r.err) && !fs.existsSync(path.join(w.A.sync, "private.json")) && JSON.parse(read(settings)).cleanupPeriodDays === 20, JSON.stringify(r));
  const refused = w.A.run(["config", "--json", "--set", "leaveOutImages=true"]);
  check("  nor are pictures left out", /after 20 days/.test(refused.stdout) && JSON.parse(w.A.ok(["config", "--json"]).stdout).config.leaveOutImages === false, refused.stdout);
  fs.writeFileSync(settings, "{ not json");
  check("  a settings file with a mistake in it is left alone", !keep([a]).ok && read(settings) === "{ not json");
  fs.writeFileSync(settings, `\uFEFF${JSON.stringify({ theme: "dark", hooks: { Stop: [] } })}`);
  r = keep([a, b, c]);
  const now = JSON.parse(read(settings));
  check("otherwise Claude Code is told to keep them, its other settings as they were", r.ok && r.kept === 3 && now.cleanupPeriodDays >= 3650 && now.theme === "dark" && !!now.hooks.Stop, JSON.stringify([r, now]));
  fs.rmSync(settings);
  w.A.set("leaveOutImages", true);
  check("  also where there were no settings yet, for pictures left out", JSON.parse(read(settings)).cleanupPeriodDays >= 3650);
  w.A.set("leaveOutImages", false);

  auto(a);
  w.A.ok(["upload-existing", "--json"]);
  w.A.run(["upload-imported", "--json"], JSON.stringify([a, b, c]));
  w.A.ok(["push-pending"]);
  check("kept on this PC: no upload by itself, whichever way", there().length === 0, there().join());
  check("  nor by hand, and it says where to send it from", /Settings > Sync/.test(w.A.run(["push", "--session", b, "--cwd", w.A.work]).stdout + w.A.run(["push", "--session", b, "--cwd", w.A.work]).stderr));
  edit(a, "title", "Secret name one");
  edit(b, "title", "Secret name two");
  edit(a, "tags", ["blue-tag"]);
  w.A.ok(["push-pending"]);
  check("renamed or tagged while kept: nothing of that goes up", !/Secret name|blue-tag/.test(everything()) && list()[a].edits.title === "Secret name one");
  // A branch of one, and the next part of one after /clear.
  const [branch, next] = [uuid(), uuid()];
  fs.writeFileSync(w.A.file(branch), lines([text(branch, "user", "branched")].map((e) => ({ ...e, forkedFrom: { sessionId: a, messageUuid: uuid() } }))));
  auto(branch);
  w.A.ok(["private", "--json", "--session", next, "--on", "--new", "--from", a]);
  // One with a message of a kept chat in it, and no word of where it came from.
  const copy = uuid();
  fs.writeFileSync(w.A.file(copy), read(w.A.file(c)).replaceAll(c, copy).replace(/"uuid":"[^"]+"/, /"uuid":"[^"]+"/.exec(read(w.A.file(c)))[0]));
  auto(copy);
  check("what is made from a kept chat is kept too", !w.has(branch, "meta.json") && !w.has(copy, "meta.json") && [branch, next, copy].every((id) => list()[id]?.kept === true), JSON.stringify(list()));

  r = send([a]);
  check("sent later: it stops being kept, and waits to go up", r.ok && r.sent === 1 && !list()[a] && list()[b].kept && list()[c].kept, JSON.stringify(r));
  w.A.ok(["push-pending"]);
  check("  the chosen one goes up with its name, the others stay", there().join() === a && /Secret name one/.test(everything()) && !/Secret name two/.test(everything()));
  fs.appendFileSync(w.A.file(a), lines([text(a, "assistant", "goes on")]));
  auto(a);
  check("  and from then on it syncs like any other", w.up(a).includes("goes on"));
  check("one GitHub has can't be kept back", keep([a]).kept === 0 && !list()[a]);
  check("sending one that isn't kept does nothing", send([uuid()]).sent === 0);

  // An import that stopped half way: a mark for a chat that never came must not keep it from coming from GitHub.
  const never = uuid();
  keep([never]);
  w.A.ok(["keep-here", "--tidy", "--json"]);
  check("a mark for a chat that never arrived goes, the others stay", !list()[never] && list()[b].kept && list()[next].kept);

  // Its folder away for a moment (another drive): that says nothing about the chats.
  const projects = path.dirname(w.A.dir);
  fs.renameSync(projects, `${projects}-away`);
  w.A.run(["keep-here", "--tidy", "--json"]);
  fs.mkdirSync(projects);
  w.A.run(["keep-here", "--tidy", "--json"]);
  fs.rmdirSync(projects);
  fs.renameSync(`${projects}-away`, projects);
  check("with the chats' folder away, none stops being kept", list()[c]?.kept === true && list()[b]?.kept === true);

  // Made from one kept for now and a private one: private, whichever comes first.
  const [hidden, mixed, mixed2] = [uuid(), uuid(), uuid()];
  fs.writeFileSync(w.A.file(hidden), lines([text(hidden, "user", "private words")]));
  w.A.ok(["private", "--json", "--session", hidden, "--on", "--new"]);
  const one = (id, as) => parse(read(w.A.file(id))).map((e) => ({ ...e, sessionId: as }));
  fs.writeFileSync(w.A.file(mixed), lines([...one(c, mixed), ...one(hidden, mixed)]));
  fs.writeFileSync(w.A.file(mixed2), lines([...one(c, mixed2).map((e) => ({ ...e, uuid: uuid(), forkedFrom: { sessionId: c, messageUuid: e.uuid } })), ...one(hidden, mixed2)]));
  for (const id of [mixed, mixed2]) auto(id);
  check("made from a kept chat and a private one: private, so it can't be sent with the kept ones", [mixed, mixed2].every((id) => list()[id] && !list()[id].kept) && send([mixed, mixed2]).sent === 0 && !/private words/.test(everything()), JSON.stringify([list()[mixed], list()[mixed2]]));

  // An older engine on this same PC (one that knows private chats).
  const old = olds.find((o) => o.ref === "a6c0e84");
  if (old) {
    const e = { ...clean, CLAUDE_CONFIG_DIR: path.dirname(path.dirname(w.A.dir)), CLAUDE_SYNC_HOME: w.A.sync, CLAUDE_SYNC_LIVE_WINDOW_MS: "1" };
    const oldRun = (args) => spawnSync(process.execPath, [old.tool, ...args], { encoding: "utf8", env: e });
    oldRun(["push", "--auto", "--session", b, "--transcript", w.A.file(b), "--cwd", w.A.work]);
    oldRun(["upload-existing", "--json"]);
    oldRun(["push-pending"]);
    oldRun(["edit", "--json", "--ops", JSON.stringify([{ session: b, field: "title", value: "Secret name three" }])]);
    check("an older Pigeon on the same PC doesn't upload it either, nor its name", !w.has(b, "meta.json") && !/Secret name three/.test(everything()) && list()[b].kept === true);
  }

  // A great many of them: a new chat is still looked at quickly.
  const many = Array.from({ length: 1000 }, uuid);
  keep(many);
  for (const id of many) fs.writeFileSync(w.A.file(id), lines([text(id, "user", "one of many")]));
  const fresh = uuid();
  fs.writeFileSync(w.A.file(fresh), lines([text(fresh, "user", "a new chat")]));
  let t = Date.now();
  auto(fresh);
  t = Date.now() - t;
  check(`a new chat beside 1,000 kept ones goes up as before (${t} ms)`, w.has(fresh, "meta.json") && t < 20_000);
  t = Date.now();
  r = send(many);
  check(`1,000 are let go at once (${Date.now() - t} ms)`, r.sent === 1000 && !many.some((id) => list()[id]));

  // A list nobody can read.
  for (const f of ["private.json", "private.json.bak"]) fs.writeFileSync(path.join(w.A.sync, f), "{");
  const last = uuid();
  fs.writeFileSync(w.A.file(last), lines([text(last, "user", "after")]));
  w.A.run(["push", "--auto", "--session", last, "--transcript", w.A.file(last), "--cwd", w.A.work]);
  check("a list that can't be read: nothing new goes up, and nothing is kept or sent", !w.has(last, "meta.json") && !w.has(b, "meta.json") && !keep([last]).ok && !send([b]).ok);
}

fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
console.log(failed ? `${failed} of ${count} failed` : `all ${count} passed`);
process.exit(failed ? 1 : 0);
