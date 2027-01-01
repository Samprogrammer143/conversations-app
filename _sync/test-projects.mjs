// End-to-end test of projects shared between PCs (PROJECT_FIELDS): two PCs against a local bare
// repo standing in for GitHub. Touches nothing outside a temp folder. Run: node test-projects.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.join(HERE, "sync.mjs");
const T = fs.mkdtempSync(path.join(os.tmpdir(), "conversation-sync-projects-test-"));
const results = [];
const check = (name, cond, detail = "") => results.push({ name, ok: !!cond, detail });
const git = (args, cwd) => {
  const r = spawnSync("git", args, { encoding: "utf8", cwd, windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout;
};
const REMOTE = path.join(T, "remote.git");
git(["init", "-q", "--bare", "-b", "main", REMOTE], T);
const seed = path.join(T, "seed");
git(["clone", "-q", REMOTE, seed], T);
fs.writeFileSync(path.join(seed, ".gitattributes"), "* -text\n");
git(["add", "."], seed);
git(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init"], seed);
git(["push", "-q", "origin", "main"], seed);

const baseEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("CLAUDE_SYNC_") && !k.startsWith("CONVERSATIONS_")));
const pc = (name) => ({ claude: path.join(T, name, ".claude"), sync: path.join(T, name, "sync") });
const run = (m, args) => spawnSync(process.execPath, [TOOL, ...args], { encoding: "utf8", windowsHide: true, env: { ...baseEnv, CLAUDE_CONFIG_DIR: m.claude, CLAUDE_SYNC_HOME: m.sync, CLAUDE_SYNC_LIVE_WINDOW_MS: "1" } });
const jsonOf = (r) => {
  try {
    return JSON.parse(r.stdout.trim().split("\n").pop());
  } catch {
    return null;
  }
};
const edit = (m, ops, ...flags) => jsonOf(run(m, ["edit", "--json", "--ops", JSON.stringify(ops), ...flags]));
const state = (m) => (run(m, ["pull-all", "--json", "--no-local"]), jsonOf(run(m, ["list", "--json"])).state);
const logOf = (m) => fs.readdirSync(path.join(m.sync, "repo", "_state")).map((f) => path.join(m.sync, "repo", "_state", f));
const team = (m, data) => jsonOf(run(m, ["team", "--data", Buffer.from(JSON.stringify(data)).toString("base64"), "--json"]));

try {
  const [A, B] = [pc("pcA"), pc("pcB")];
  run(A, ["setup", "--remote", REMOTE, "--machine", "PC-A"]);
  run(B, ["setup", "--remote", REMOTE, "--machine", "PC-B"]);
  const WEB = "aaaaaaaa-0000-5000-8000-000000000001";
  const CHAT = "bbbbbbbb-0000-4000-8000-000000000001";

  // What each field takes.
  const good = [["projId", "folder:web"], ["projName", "Web"], ["projGroup", "Work"], ["projOrder", 1.5], ["projPlace", ["Documents", "web"]], ["projRepo", "https://github.com/me/web.git"], ["projRepo", "git@github.com:me/web.git"], ["projRepo", "ssh://git@host.example:22/me/web"], ["projShown", true], ["projInto", "folder:other"], ["projInto", null], ["projName", null]];
  check("every project field is taken", edit(A, good.map(([field, value]) => ({ session: WEB, field, value })))?.ok === true);
  const bad = [["projId", ""], ["projName", " "], ["projName", "x".repeat(81)], ["projGroup", "x".repeat(41)], ["projOrder", "1"], ["projPlace", ["..", "web"]], ["projPlace", ["C:\\Users\\me\\web"]], ["projPlace", ["Documents", "a/b"]], ["projPlace", ["con"]], ["projPlace", []], ["projPlace", "Documents/web"], ["projRepo", "https://me:ghp_token@github.com/me/web"], ["projRepo", "https://ghp_token@github.com/me/web"], ["projRepo", "https://github.com/me/web?token=1"], ["projRepo", "ssh://git:secret@host/me/web"], ["projRepo", "C:\\repos\\web.git"], ["projShown", "yes"], ["projInto", ""], ["projInto", true], ["project", 5], ["project", "a\nb"]];
  for (const [field, value] of bad) check(`refused: ${field} ${JSON.stringify(value).slice(0, 50)}`, edit(A, [{ session: WEB, field, value }])?.code === "invalid");
  check("nothing refused reached the log", !/token|secret/.test(logOf(A).map((f) => fs.readFileSync(f, "utf8")).join("")));

  // Two PCs change different things of one project: both hold.
  state(B);
  edit(A, [{ session: WEB, field: "projName", value: "Website" }]);
  edit(B, [{ session: WEB, field: "projOrder", value: 7 }]);
  const [sa, sb] = [state(A), state(B)];
  check("a rename here and a new order there both hold, on both", [sa, sb].every((s) => s[WEB]?.projName === "Website" && s[WEB].projOrder === 7 && s[WEB].projPlace.join("/") === "Documents/web"), JSON.stringify([sa[WEB], sb[WEB]]));

  // A chat's project: an id, none, or worked out again.
  edit(A, [{ session: CHAT, field: "project", value: "folder:web" }]);
  const one = state(B)[CHAT];
  edit(B, [{ session: CHAT, field: "project", value: null }]);
  const none = state(A)[CHAT];
  edit(A, [{ session: CHAT, field: "project", value: "" }]);
  check("a chat's project goes to the other PC; not in one, and never chosen, are told apart", one?.project === "folder:web" && none && "project" in none && none.project === null && state(B)[CHAT].project === "", JSON.stringify([one, none]));

  // Filling in: only where there is nothing, and a real edit wins whenever it arrives.
  const P2 = "aaaaaaaa-0000-5000-8000-000000000002";
  edit(A, [{ session: P2, field: "projName", value: "Named by hand" }], "--no-push");
  edit(B, [{ session: P2, field: "projName", value: "from B's old list", fill: true }, { session: P2, field: "projGroup", value: "Work", fill: true }]);
  run(A, ["pull-all", "--json", "--no-local"]);
  run(A, ["push-pending", "--json"]);
  const [fa, fb] = [state(A)[P2], state(B)[P2]];
  check("moving an old list over never replaces a name given on another PC, also one that arrives later", [fa, fb].every((s) => s?.projName === "Named by hand" && s.projGroup === "Work"), JSON.stringify([fa, fb]));
  const lines = () => logOf(B).map((f) => fs.readFileSync(f, "utf8")).join("").split("\n").length;
  const before = lines();
  check("filling in what's there writes nothing", edit(B, [{ session: P2, field: "projName", value: "again", fill: true }])?.nothing === true && lines() === before);

  // A PC whose clock is far ahead: its entry is no reason for everyone's to go there, and can still be changed.
  const P3 = "aaaaaaaa-0000-5000-8000-000000000003";
  const far = Date.parse("2099-01-01");
  const bLog = path.join(B.sync, "repo", "_state", "pc-b.jsonl");
  fs.appendFileSync(bLog, JSON.stringify({ hlc: `${String(far).padStart(15, "0")}-9999-pc-b`, pc: "PC-B", at: "2099-01-01T00:00:00.000Z", session: P3, field: "projName", value: "from 2099" }) + "\n");
  edit(B, [{ session: P3, field: "projOrder", value: 1 }]);
  state(A);
  edit(A, [{ session: WEB, field: "projName", value: "Now" }]);
  const mine = () => fs.readFileSync(path.join(A.sync, "repo", "_state", "pc-a.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  check("a clock far ahead isn't the newest seen", Number(mine().at(-1).hlc.slice(0, 15)) < Date.now() + 60_000, mine().at(-1).hlc);
  edit(A, [{ session: P3, field: "projName", value: "put right" }]);
  check("what it wrote can still be changed", state(B)[P3].projName === "put right" && state(A)[P3].projName === "put right", JSON.stringify(state(A)[P3]));
  edit(A, [{ session: WEB, field: "projName", value: "After" }]);
  check("and the next edits have the right time again", Number(mine().at(-1).hlc.slice(0, 15)) < Date.now() + 60_000 && state(B)[WEB].projName === "After");

  // Many at once, from a file.
  const many = Array.from({ length: 1200 }, (_, i) => ({ session: `cccccccc-0000-4000-8000-${String(i).padStart(12, "0")}`, field: "project", value: "folder:web" }));
  const file = path.join(T, "ops.json");
  fs.writeFileSync(file, JSON.stringify(many));
  const t0 = Date.now();
  const r = jsonOf(run(A, ["edit", "--json", "--ops-file", file]));
  const sm = state(B);
  const stamps = mine().slice(-1200).map((x) => x.hlc);
  check("1200 chats sorted in one go", r?.ok === true && many.every((o) => sm[o.session]?.project === "folder:web") && new Set(stamps).size === 1200 && stamps.every((h, i) => !i || h > stamps[i - 1]), `${JSON.stringify(r)} in ${Date.now() - t0} ms`);

  // A private chat's project stays on its PC, and comes along when the chat is shared again.
  const cwd = path.join(T, "work", "notes");
  fs.mkdirSync(cwd, { recursive: true });
  const S = "dddddddd-0000-4000-8000-000000000001";
  const dir = path.join(A.claude, "projects", path.resolve(cwd).replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${S}.jsonl`), JSON.stringify({ type: "user", promptSource: "typed", uuid: `${S.slice(0, -1)}2`, message: { role: "user", content: "hello" }, timestamp: new Date().toISOString(), sessionId: S, cwd }) + "\n");
  run(A, ["private", "--session", S, "--on", "--json"]);
  const pr = edit(A, [{ session: S, field: "project", value: "folder:secret-plan" }]);
  const logs = () => logOf(A).map((f) => fs.readFileSync(f, "utf8")).join("");
  check("a private chat's project is kept on this PC only", pr?.private === true && !logs().includes("secret-plan") && JSON.parse(fs.readFileSync(path.join(A.sync, "private.json"), "utf8")).chats[S].edits.project === "folder:secret-plan", JSON.stringify(pr));
  run(A, ["private", "--session", S, "--off", "--json"]);
  check("shared again, its project goes with it", state(B)[S]?.project === "folder:secret-plan");
  edit(A, [{ session: S, field: "project", value: null }]);
  run(A, ["push", "--session", S, "--cwd", cwd]);
  run(A, ["private", "--session", S, "--on", "--even-if-uploaded", "--json"]);
  const kept = JSON.parse(fs.readFileSync(path.join(A.sync, "private.json"), "utf8")).chats[S]?.edits;
  check("made private, it keeps the project it had (also: none)", kept && "project" in kept && kept.project === null, JSON.stringify(kept));

  // A tool's working directory can change before the very first upload.
  const scratch = path.join(cwd, "assets", "drafts");
  fs.mkdirSync(scratch, { recursive: true });
  for (const [i, flags] of [[], ["--auto", "--cwd", scratch]].entries()) {
    const id = "cccccccc-0000-4000-8000-00000000000" + i;
    const file = path.join(dir, id + ".jsonl");
    const lines = [cwd, scratch].map((at, j) => JSON.stringify({ type: "user", promptSource: "typed", uuid: id.slice(0, -1) + (j + 4),
      sessionId: id, cwd: at, timestamp: new Date().toISOString(), message: { role: "user", content: "Test note" } }));
    fs.writeFileSync(file, lines.join("\n") + "\n");
    const result = run(A, ["push", "--transcript", file, "--json", ...flags]);
    const meta = path.join(A.sync, "repo", "notes", id, "meta.json");
    check(`a first ${i ? "automatic" : "manual"} upload uses the transcript's own folder after a directory change`,
      result.status === 0 && fs.existsSync(meta) && JSON.parse(fs.readFileSync(meta)).machines["PC-A"].cwd === cwd, result.stderr);
  }

  // A team's: each person's own, starting from what was there before the team.
  const alex = team(A, { team: true, name: "Alex" })?.me;
  run(B, ["pull-all", "--json", "--no-local"]);
  const nameless = edit(B, [{ session: WEB, field: "projName", value: "nobody's" }]);
  check("in a team, a PC without a name can't write projects that name nobody", nameless?.code === "no-person" && !logOf(B).some((f) => fs.readFileSync(f, "utf8").includes("nobody's")), JSON.stringify(nameless));
  const maya = team(B, { name: "Maya" })?.me;
  const [first, theirs] = [state(A), state(B)];
  check("in a team, what was there before is its owner's", first[WEB]?.projName === "After" && first[WEB].projPlace.join("/") === "Documents/web" && first[CHAT]?.project === "", JSON.stringify([first[WEB], first[CHAT]]));
  check("...and a new person sees none of it", !!maya && alex !== maya && !Object.values(theirs).some((s) => "projId" in s || "projName" in s || "project" in s), JSON.stringify(theirs[WEB]));
  edit(A, [{ session: WEB, field: "projName", value: "Alex's" }, { session: CHAT, field: "project", value: "folder:alex" }]);
  const [ta, tb] = [state(A), state(B)];
  check("in a team, a name and a chat's project are only that person's", ta[WEB].projName === "Alex's" && ta[CHAT].project === "folder:alex" && !tb[WEB]?.projName && tb[CHAT]?.project === undefined, JSON.stringify([ta[WEB], tb[WEB], tb[CHAT]]));
  check("in a team, an entry names its person", mine().at(-1).person === alex);
  edit(A, [{ session: WEB, field: "projGroup", value: "Mine", fill: true }]);
  check("in a team, filling in counts what was there before", state(A)[WEB].projGroup === "Work", state(A)[WEB].projGroup);

  // Told by the app that it's only for a workspace of your own: not where others can read it.
  const solo = edit(A, [{ session: WEB, field: "projName", value: "Divorce", solo: true }]);
  check("in a team, what is only for a workspace of your own is refused", solo?.code === "team-now" && !logs().includes("Divorce"), JSON.stringify(solo));

  // Turned off: one list, the same on every PC, also one that comes after.
  const M = "aaaaaaaa-0000-5000-8000-00000000000a";
  const theProjects = (s) => JSON.stringify(Object.entries(s).filter(([, f]) => Object.keys(f).some((k) => /^proj/.test(k))).map(([id, f]) => [id, Object.entries(f).filter(([k]) => /^proj/.test(k) && !/(At|By)$/.test(k)).sort()]).sort());
  edit(B, [{ session: M, field: "projId", value: "folder:maya" }, { session: M, field: "projName", value: "Maya's" }, { session: M, field: "projShown", value: true }, { session: WEB, field: "projId", value: "folder:web" }, { session: WEB, field: "projShown", value: true }]);
  state(A);
  team(A, { team: false });
  const C = pc("pcC");
  run(C, ["setup", "--remote", REMOTE, "--machine", "PC-C"]);
  const three = () => [state(A), state(B), state(C)];
  const same = (l) => l.every((s) => theProjects(s) === theProjects(l[0]));
  const off = three();
  check("a team no more: every PC has the same list, a new one too", same(off) && off[2][WEB]?.projName === "Alex's" && off[2][M]?.projName === "Maya's" && off[2][CHAT]?.project === "folder:alex", JSON.stringify(off.map((s) => [s[WEB], s[M], s[CHAT]])));
  edit(C, [{ session: WEB, field: "projName", value: "Named on C" }]);
  const r1 = three();
  edit(A, [{ session: M, field: "projName", value: "Named on A" }, { session: CHAT, field: "project", value: null }]);
  const r2 = three();
  check("...and a change on any of them is there on all", same(r1) && r1[0][WEB].projName === "Named on C" && same(r2) && r2[1][M].projName === "Named on A" && r2.every((s) => s[CHAT].project === null), JSON.stringify([r1, r2].map((l) => l.map((s) => [s[WEB], s[M]]))));
  check("...and names nobody", mine().at(-1).person === undefined);
  edit(C, [{ session: WEB, field: "projShown", value: false }, { session: WEB, field: "projName", value: null }]);
  const gone = three();
  check("...what is taken off the list is off it everywhere", same(gone) && gone.every((s) => s[WEB].projShown === false && s[WEB].projName === null), JSON.stringify(gone.map((s) => s[WEB])));

  // A team's again: each has their own from there, and nothing taken away is back.
  const N = "aaaaaaaa-0000-5000-8000-00000000000b";
  edit(C, [{ session: N, field: "projId", value: "folder:c" }, { session: N, field: "projName", value: "Made on C" }]);
  state(B);
  edit(B, [{ session: M, field: "projOrder", value: 42 }], "--no-push");
  state(A);
  team(A, { team: true });
  run(B, ["push-pending", "--json"]);
  const again = three();
  check("a team's again: what was taken away meanwhile stays away, for both", [again[0], again[1]].every((s) => s[WEB]?.projShown === false && s[WEB].projName === null), JSON.stringify(again.map((s) => s[WEB])));
  check("...each has their own, as last changed; an edit that comes in late counts", again[1][M]?.projName === "Named on A" && again[1][M].projOrder === 42 && !again[0][M]?.projId && !again[0][N], JSON.stringify([again[0][M], again[1][M]]));
  check("...and a PC that hasn't said whose it is sees nobody's", !Object.values(again[2]).some((s) => "projId" in s || "project" in s), JSON.stringify(again[2][WEB]));
  team(C, { me: alex });
  const named = three();
  check("...until it does: that person's, with what it made itself", named[2][N]?.projName === "Made on C" && theProjects(named[2]) === theProjects(named[0]) && !named[1][N], JSON.stringify(named.map((s) => s[N])));
  // Off once more, by the other one, and on: as it was.
  edit(A, [{ session: M, field: "projName", value: null }]); // (nothing of hers for Alex to keep up with)
  const before2 = three();
  team(B, { team: false });
  const last = three();
  team(B, { team: true });
  const end = three();
  check("off and on once more: the same for each, and one list between", same(last) && last[0][WEB].projShown === false && theProjects(end[1]) === theProjects(before2[1]) && end[0][WEB].projShown === false && theProjects(end[0]) === theProjects(end[2]) && !end[0][M]?.projId, JSON.stringify([before2[1][M], end[1][M], end[0][M]]));

  // One person with two PCs, who tries a team and thinks better of it, on a workspace of its own.
  const REMOTE2 = path.join(T, "remote2.git");
  git(["init", "-q", "--bare", "-b", "main", REMOTE2], T);
  git(["remote", "add", "two", REMOTE2], seed);
  git(["push", "-q", "two", "main"], seed);
  const [D, E] = [pc("pcD"), pc("pcE")];
  run(D, ["setup", "--remote", REMOTE2, "--machine", "PC-D"]);
  run(E, ["setup", "--remote", REMOTE2, "--machine", "PC-E"]);
  const sam = team(D, { team: true, name: "Sam" })?.me;
  edit(D, [{ session: WEB, field: "projId", value: "folder:web" }, { session: WEB, field: "projName", value: "Web" }, { session: WEB, field: "projShown", value: true }]);
  team(D, { team: false });
  state(E);
  edit(E, [{ session: WEB, field: "projName", value: "From E" }, { session: M, field: "projId", value: "folder:e" }, { session: M, field: "projName", value: "E's" }]);
  state(D);
  edit(D, [{ session: WEB, field: "projShown", value: false }]);
  team(D, { team: true });
  const lone = state(D);
  check("one person's team, off and on: the list as it was last, whichever PC wrote it", lone[WEB].projName === "From E" && lone[WEB].projShown === false && lone[M]?.projName === "E's", JSON.stringify([lone[WEB], lone[M]]));
  const kim = team(E, { name: "Kim" })?.me;
  const new1 = state(E);
  check("...and someone who joins with a PC that was Sam's sees none of it", !!sam && !!kim && !Object.values(new1).some((s) => "projId" in s || "projName" in s), JSON.stringify(new1));
} finally {
  fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
for (const x of results) console.log(`${x.ok ? "PASS" : "FAIL"}  ${x.name}${x.ok || !x.detail ? "" : `\n      ${String(x.detail).slice(0, 600)}`}`);
console.log(`\n${results.filter((x) => x.ok).length}/${results.length} passed`);
process.exit(results.every((x) => x.ok) ? 0 : 1);
