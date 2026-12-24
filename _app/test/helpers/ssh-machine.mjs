// The throwaway SSH machine of the server tests, and an app of its own for them. The machine is a
// WSL distro made with ssh-machine.sh: sshd on 127.0.0.1:2222, a user "sam", ~/code/api. Claude Code
// on it is the real one with a pretend API; Codex and Antigravity are stand-ins.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";
import { launchEnv } from "../../scripts/dev-sandbox.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const zz = (n) => new Promise((r) => setTimeout(r, n));
export const until = async (f, ms = 20_000) => {
  for (const t = Date.now(); Date.now() - t < ms; await zz(100)) {
    const v = await f();
    if (v) return v;
  }
  return null;
};

/** A stand-in that signs in as the real program does (its page, its code), or runs the fake. */
const standIn = (tool) => `#!/bin/sh
if [ "$1" = login ]; then
  case "$2" in
    status|--status) test -f ~/fakes/${tool}-in; exit $?;;
    --device-auth) printf 'Open this link:\\n\\n   https://auth.openai.com/codex/device\\n\\nEnter this one-time code:\\n\\n   ABCD-12345\\n\\n'
      while [ ! -f ~/fakes/said-yes ]; do sleep 0.2; done;;
    *) printf 'Go to:\\nhttps://accounts.google.com/o/oauth2/auth?client_id=pretend\\n\\nPaste the code: '
      read code; [ "$code" = good-code ] || { echo 'error: That code is wrong.'; exit 1; };;
  esac
  touch ~/fakes/${tool}-in; exit 0
fi
exec ~/.pigeon-server/node/bin/node ~/fakes/fake-${tool}.mjs "$@"
`;

export function machine(name) {
  const [distro, shotsArg, ...only] = process.argv.slice(2);
  if (!distro || !shotsArg) throw new Error(`usage: ${name} <wsl distro> <screenshot folder>`);
  const shots = path.resolve(shotsArg);
  fs.mkdirSync(shots, { recursive: true });
  const password = process.env.PIGEON_TEST_PASSWORD ?? "only-a-test-1";
  let failed = 0;
  const check = (what, ok, detail = "") => {
    if (!ok) failed++;
    console.log(`${ok ? "PASS" : "FAIL"}  ${what}${ok ? "" : `  ${String(detail).slice(0, 700)}`}`);
  };
  const env0 = { ...process.env, MSYS_NO_PATHCONV: "1" };
  const there = (script, user = "sam") => execFileSync("wsl.exe", ["-d", distro, "-u", user, "--exec", "bash", "-c", script], { encoding: "utf8", env: env0 }).trim();
  const put = (file, text) => execFileSync("wsl.exe", ["-d", distro, "-u", "sam", "--exec", "bash", "-c", `mkdir -p "$(dirname ${file})" && cat > ${file}`], { input: text, env: env0 });

  // (Each in a call of its own: pkill -f would find its own shell by the other names in it.)
  there("pkill -f '[h]elper-'; true");
  there("pkill -f '[p]retend-api'; true");
  // KEEP_TOOLS=1: the programs installed there by an earlier run stay (quicker).
  there(`rm -rf ${process.env.KEEP_TOOLS === "1" ? "~/.pigeon-server/files ~/.pigeon-server/run ~/.pigeon-server/helper-*" : "~/.pigeon-server"} ~/.claude ~/code/api/made-on-server*; mkdir -p ~/code/api`);
  put("~/pretend-api.mjs", fs.readFileSync(path.join(root, "test", "helpers", "pretend-api.mjs"), "utf8"));
  put("~/.claude/settings.json", JSON.stringify({ env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:8765", ANTHROPIC_API_KEY: "pretend" } }));
  for (const f of ["fake-codex.mjs", "fake-agy.mjs", "png.mjs"]) put(`~/fakes/${f}`, fs.readFileSync(path.join(root, "test", "helpers", f), "utf8"));
  for (const t of ["codex", "agy"]) put(`~/fakes/${t}`, standIn(t));
  there(`chmod +x ~/fakes/codex ~/fakes/agy; grep -q PIGEON_TOOLS ~/.bashrc || sed -i '1i export PIGEON_TOOLS='"'"'{"codex":"/home/sam/fakes/codex","agy":"/home/sam/fakes/agy"}'"'"' FAKE_AGY_STORE=/home/sam/fakes/agy-store.json FAKE_CODEX_LOG=/home/sam/fakes/codex.log FAKE_AGY_LOG=/home/sam/fakes/agy.log' ~/.bashrc; rm -f ~/fakes/*.log ~/fakes/agy-store.json ~/fakes/*-in ~/fakes/said-yes`);
  // (Held by this test: gone when it ends.)
  const api = spawn("wsl.exe", ["-d", distro, "-u", "sam", "--exec", "bash", "-c", `for i in $(seq 100); do N=$(ls ~/.pigeon-server/node/bin/node 2>/dev/null) && break; sleep 1; done; exec "$N" ~/pretend-api.mjs`], { env: env0, stdio: ["ignore", "ignore", "inherit"] });

  const T = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "pigeon-server-e2e-")));
  const claudeDir = path.join(T, "claude");
  fs.mkdirSync(claudeDir, { recursive: true });
  fs.mkdirSync(path.join(T, "data"), { recursive: true });
  // Somebody who keeps the whole home folder in Git (dotfiles), with an address of its own.
  execFileSync("git", ["init", "-q", T]);
  execFileSync("git", ["-C", T, "remote", "add", "origin", "https://github.com/someone/dotfiles.git"]);
  fs.writeFileSync(path.join(T, "data", "settings.json"), JSON.stringify({ welcomed: true, termsAcceptedAt: new Date().toISOString() }));
  const env = () => launchEnv({ CONVERSATIONS_DATA_DIR: path.join(T, "data"), CLAUDE_CONFIG_DIR: claudeDir, CLAUDE_SYNC_HOME: path.join(T, "sync"), CONVERSATIONS_RELAY_URL: "http://127.0.0.1:9", CONVERSATIONS_TEST_CODEX: `${process.execPath}|${path.join(root, "test", "helpers", "fake-codex.mjs")}`, FAKE_CODEX_MORE_MODELS: "1" });

  const m = { app: null, win: null };
  const start = async () => {
    m.app = await electron.launch({ args: [root], cwd: root, env: env(), colorScheme: "light", timeout: 60_000 });
    m.win = await m.app.firstWindow();
    m.win.on("pageerror", (e) => (failed++, console.log(`FAIL  the page: ${e.message}`)));
    await m.app.evaluate(({ BrowserWindow, shell }) => {
      // Pages open nowhere: only noted.
      globalThis.opened = [];
      shell.openExternal = async (u) => void globalThis.opened.push(u);
      const w = BrowserWindow.getAllWindows()[0];
      w.setContentSize(1440, 900);
      w.showInactive();
    });
    await m.win.waitForFunction(() => !!window.conversations);
    return m;
  };
  const call = (f, a) => m.win.evaluate(f, a);
  const status = (id) => call((id) => window.conversations.chat.status(id), id);
  return {
    m,
    password,
    check,
    zz,
    until,
    there,
    start,
    call,
    status,
    close: () => m.app.close(),
    wants: (x) => !only.length || only.includes(x),
    shot: (n) => m.win.screenshot({ path: path.join(shots, `${n}.png`) }),
    /** The chat's file on this PC. */
    local: (id) => {
      const dir = path.join(claudeDir, "projects");
      const f = fs.readdirSync(dir).map((d) => path.join(dir, d, `${id}.jsonl`)).find((x) => fs.existsSync(x));
      return f ? fs.readFileSync(f, "utf8") : "";
    },
    texts: (id) => call((id) => window.conversations.list.items(id, null, 200).then((d) => JSON.stringify(d)), id),
    servers: () => call(() => window.conversations.server.list()),
    done: (id, ms = 15_000) => until(async () => ((s) => (s && (s.state === "idle" || s.state === "error") ? s : null))(await status(id)), ms),
    asked: (id, ms = 15_000) => until(async () => (await status(id))?.permission, ms),
    allow: (p, d = "allow") => call(({ rid, d }) => window.conversations.chat.respond(rid, d), { rid: p.requestId, d }),
    /** The network between this PC and the server goes (only this app's own connections)... */
    cut: () => there("pkill -f '[s]shd: sam@notty' ; true", "root"),
    /** ...and stays gone until sshd is back. */
    down: () => {
      there("pkill -o -x sshd; true", "root");
      there("pkill -f '[s]shd: sam@notty' ; true", "root");
    },
    up: () => there("pgrep -x sshd >/dev/null || /usr/sbin/sshd -p 2222 -o ListenAddress=127.0.0.1 -o PasswordAuthentication=yes -o KbdInteractiveAuthentication=no", "root"),
    finish: async () => {
      await m.app?.close().catch(() => {});
      api.kill();
      there("pkill -f '[p]retend-api'; true");
      if (!failed) fs.rmSync(T, { recursive: true, force: true });
      else console.log(`left for a look: ${T}`);
      console.log(failed ? `${failed} failed` : "all passed");
      process.exit(failed ? 1 : 0);
    },
  };
}
