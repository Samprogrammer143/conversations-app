// An installer to try a version on another PC before anyone else gets it: the same download as
// dist-public.mjs, with the app's code beside it: the beta branch exactly as it is on GitHub. That PC
// gets beta versions from then on (Settings > About). Nothing is published.
//   node scripts/dist-trial.mjs <folder to put Pigeon-Trial.zip in>
// Run from the beta, or from a branch whose app is the same (with a mended set-up, say).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repo = path.resolve(root, "..");
const to = path.resolve(process.argv[2] ?? path.join(root, "release-trial"));
const run = (cmd, args, cwd = repo) => {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", windowsHide: true, maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")}: ${(r.stderr || r.stdout).slice(-2000)}`);
  return r.stdout.trim();
};
run("git", ["fetch", "--quiet", "origin", "+refs/heads/beta:refs/remotes/origin/beta"]);
const beta = run("git", ["rev-parse", "origin/beta"]);
run(process.execPath, [path.join(root, "scripts", "dist-public.mjs")], root);
// (The build is committed: what goes along must be that very build, but for the time it was made.)
run("git", ["checkout", "--", "_app/dist/app.json"]);
if (run("git", ["status", "--porcelain"])) throw new Error("There are changes that aren't committed.");
if (run("git", ["rev-parse", "HEAD:_app/dist"]) !== run("git", ["rev-parse", `${beta}:_app/dist`])) throw new Error("The app here isn't the beta's.");

const stage = path.join(root, "release-public", "download");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pigeon-trial-"));
try {
  // The beta alone, as "main": what every copy is on.
  run("git", ["init", "-q", "--bare", tmp]);
  run("git", ["push", "-q", tmp, `${beta}:refs/heads/main`]);
  run("git", ["--git-dir", tmp, "symbolic-ref", "HEAD", "refs/heads/main"]);
  run("git", ["--git-dir", tmp, "bundle", "create", path.join(stage, "app.bundle"), "HEAD", "main"]);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
const file = path.join(stage, "setup.ps1");
const clone = "git -c core.longpaths=true clone --quiet $AppRepo $AppDir";
const was = fs.readFileSync(file, "utf8");
if (was.split(clone).length !== 2) throw new Error("setup.ps1 downloads the code in another way now.");
// (As the switch in Settings > About leaves it, and the engine once it is at a beta: refreshApp.)
fs.writeFileSync(file, was.replace(clone, [
  'git -c core.longpaths=true clone --quiet -b main (Join-Path $Here "app.bundle") $AppDir',
  "  if ($LASTEXITCODE -eq 0) {",
  "    git -C $AppDir remote set-url origin $AppRepo",
  '    [IO.File]::WriteAllText((Join-Path $AppDir ".git\\conversations-beta"), "trial")',
  `    git -C $AppDir config conversations.betaAt ${beta}`,
  "  }",
].join("\r\n")));
fs.mkdirSync(to, { recursive: true });
const zip = path.join(to, "Pigeon-Trial.zip");
const q = (s) => `'${s.replace(/'/g, "''")}'`;
run("powershell", ["-NoProfile", "-Command", `Compress-Archive -Path (Join-Path ${q(stage)} '*') -DestinationPath ${q(zip)} -Force`]);
// Never mistaken for the public one.
for (const f of ["Pigeon-Setup.zip", "Conversations-Setup.zip"]) fs.rmSync(path.join(root, "release-public", f), { force: true });
console.log(`${zip} (${(fs.statSync(zip).size / 1048576).toFixed(1)} MB), ${run("git", ["log", "-1", "--format=%h %s", beta])}`);
