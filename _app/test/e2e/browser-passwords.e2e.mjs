// node test/e2e/browser-passwords.e2e.mjs from _app. Isolated Chromium profile,
// local sites on different ports, real browser pane and vault, stand-in OS prompts.
import { build } from "esbuild";
import electron from "electron";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "forms-"));
const outfile = path.join(dir, "test.cjs");
await build({ entryPoints: ["test/e2e/browser-passwords.fixture.mjs"], outfile, bundle: true, platform: "node", target: "node24", external: ["electron"] });
const env = { ...process.env, CONVERSATIONS_DATA_DIR: dir };
delete env.ELECTRON_RUN_AS_NODE;
// Bound the whole process separately from the individual form deadlines.
const run = spawnSync(electron, [`--user-data-dir=${dir}`, outfile], { env, windowsHide: true, stdio: "inherit", timeout: 240_000 });
process.exitCode = run.status ?? 1;
