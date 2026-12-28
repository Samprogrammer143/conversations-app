// Opens this checkout's Pigeon beside the installed one, in the sandbox, to try Percy by hand.
//   node scripts/pet-try.mjs               the app (switch him on in Settings, Percy)
//   node scripts/pet-try.mjs --demo [ms]   only his demo: every state, `ms` each (5000)
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import electronPath from "electron";
import { launchEnv } from "./dev-sandbox.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const demo = process.argv[2] === "--demo";
const ms = Number(process.argv[3]) || 5000;
const child = spawn(electronPath, [root, ...(demo ? ["--hidden", `--percy-demo=${ms}`] : [])], { env: launchEnv(), stdio: "inherit" });
console.log(demo ? "The demo starts in a few seconds, and this ends after it." : "Ctrl+C here closes it.");
// (All steps together are 24 times one; and some seconds to start.)
if (demo) setTimeout(() => child.kill(), ms * 25 + 15_000);
process.on("SIGINT", () => child.kill());
child.on("exit", (code) => process.exit(code ?? 0));
