// What ssh asks (a password, a key's passphrase, a code from your phone): it runs a program with
// the question, and that program prints the answer. Here the program is the app itself, run as
// plain Node with a few lines (ask.cjs) that pass the question to the app over a private pipe.
// Never a script file as the program: a server can choose the words of a question, and Windows
// would run parts of them as commands.

import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";

// ssh gives the question as the only argument, where Node expects a file to run: the first line
// stops it from looking for one.
// (An old ssh passes a server's words as they are: were they an option of Node's, it would obey
// them. Options it was given beside this file: nothing is run, and nothing answered.)
const ASK = `if (process.execArgv.length) process.exit(1);
require("node:module").runMain = () => {};
const s = require("node:net").connect(process.env.PIGEON_ASK_PIPE);
const no = () => process.exit(1);
s.on("connect", () => s.write(JSON.stringify({ key: process.env.PIGEON_ASK_KEY, q: String(process.argv[1] || "") }) + "\\n"));
let b = "";
s.on("data", (d) => (b += d));
s.on("error", no);
s.on("end", () => { let r = {}; try { r = JSON.parse(b); } catch {} if (typeof r.a !== "string") return no(); process.stdout.write(r.a + "\\n", () => process.exit(0)); });
setInterval(() => {}, 1000);
`;

type Answer = (question: string) => Promise<string | null>;
const askers = new Map<string, { answer: Answer; cwd: string }>();
let pipe: string | null = null;
let starting: Promise<string> | null = null;

/** The program ssh runs: the app (tests: plain Node). */
export const askProgram = { exe: process.execPath };

function listen(): Promise<string> {
  starting ??= new Promise<string>((resolve, reject) => {
    const name = `pigeon-ask-${randomBytes(12).toString("hex")}`;
    const at = process.platform === "win32" ? `\\\\.\\pipe\\${name}` : path.join(os.tmpdir(), name.slice(0, 30));
    const server = net.createServer((s) => {
      let b = "";
      s.on("error", () => {});
      s.on("data", async (d) => {
        b += d;
        if (b.length > 20_000) return void s.destroy();
        if (!b.endsWith("\n")) return;
        let m: { key?: string; q?: string } = {};
        try {
          m = JSON.parse(b);
        } catch {}
        const who = askers.get(String(m.key));
        const q = String(m.q ?? "");
        const a = who ? await who.answer((q.startsWith(who.cwd + path.sep) ? q.slice(who.cwd.length + 1) : q).trim()).catch(() => null) : null;
        s.end(JSON.stringify(a === null ? {} : { a }));
      });
    });
    server.on("error", reject);
    server.listen(at, () => {
      if (process.platform !== "win32") fs.chmodSync(at, 0o600);
      server.unref();
      resolve((pipe = at));
    });
  });
  return starting;
}

/** The environment that brings ssh's questions to `answer`, until release(). `dir`: the folder ssh runs in. */
export async function askEnv(dir: string, answer: Answer): Promise<{ env: NodeJS.ProcessEnv; release: () => void }> {
  const at = pipe ?? (await listen());
  const file = path.join(dir, "ask.cjs");
  if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== ASK) fs.writeFileSync(file, ASK);
  const key = randomBytes(24).toString("hex");
  askers.set(key, { answer, cwd: path.resolve(dir) });
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SSH_ASKPASS: askProgram.exe,
    SSH_ASKPASS_REQUIRE: "force",
    DISPLAY: process.env.DISPLAY || "pigeon",
    ELECTRON_RUN_AS_NODE: "1",
    NODE_OPTIONS: `--require "${file.replace(/\\/g, "/")}"`,
    PIGEON_ASK_PIPE: at,
    PIGEON_ASK_KEY: key,
  };
  return { env, release: () => void askers.delete(key) };
}
