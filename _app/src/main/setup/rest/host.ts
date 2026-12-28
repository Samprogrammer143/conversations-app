// The rest of your setup in this copy of the app: this workspace's own Claude and Codex folders,
// this PC's programs, and what the windows can ask for.

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ConversationsApi } from "../../../shared/api";
import type { Protector } from "../../browser/vault";
import { claudeConfigFile } from "../../codex/mcp";
import { findTool, installTool } from "../../first-run/tools";
import { log } from "../../log";
import { appDataDir, claudeDir } from "../../paths";
import type { Shelf } from "../shelf";
import { RestOfSetup } from "./index";

type Rest = ConversationsApi["rest"];
/** Each answers what the window's side says it does (shared/api.ts). */
type Handlers = { [K in keyof Rest as `rest:${K}`]: (...args: unknown[]) => ReturnType<Rest[K]> };

export interface RestApp {
  shelf(): Shelf | null;
  pc(): string;
  /** Codex's folder for this workspace. */
  codexDir(): string;
  projects(): Record<string, string>;
  projectName(id: string): string;
  /** Claude Code's program, when it's here. */
  claude(): Promise<string | null>;
  codex(): string | null;
  protector: Protector;
  /** Opens a terminal with this running in it. */
  terminal(folder: string, exe: string, args: string[]): void;
  /** Says something in the windows. */
  tell(text: string): void;
}

/** (It goes on a command line, sometimes through cmd: nothing that means something there.) */
const SIGN_IN_NAME = /^[A-Za-z0-9_@][\w.@-]*$/;

const parts = (id: string): string[] => {
  try {
    return id.split("/").map(decodeURIComponent);
  } catch {
    return [];
  }
};

const isFile = (p: string) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};
/** A program in the folders this process looks in. (Installed while the app ran: Node is looked for in its usual place too.) */
function find(name: string): string | null {
  if (!/^[\w.+-]+$/.test(name)) return null;
  const win = process.platform === "win32";
  if (win && name === "node") return findTool("node");
  for (const d of (process.env.PATH ?? process.env.Path ?? "").split(path.delimiter).filter(Boolean))
    for (const ext of win ? ["", ".exe", ".cmd", ".bat"] : [""]) {
      const at = path.join(d, name + ext);
      // (Windows' own "python" only opens the Store.)
      if (isFile(at) && !(win && /\\Microsoft\\WindowsApps\\/i.test(at) && fs.statSync(at).size === 0)) return at;
    }
  return null;
}

/** Runs Claude Code with these words. What it says is never logged: it may quote a config. */
function run(exe: string, args: string[]): Promise<{ code: number | null; out: string }> {
  return new Promise((done) => {
    // (npm's .cmd goes through cmd: the words are all of kinds checked before, see plugins.ts.)
    const cmd = process.platform === "win32" && /\.(cmd|bat)$/i.test(exe);
    let out = "";
    const child = spawn(cmd ? "cmd.exe" : exe, cmd ? ["/d", "/c", exe, ...args] : args, { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    const timer = setTimeout(() => child.kill(), 5 * 60_000);
    child.stdout.on("data", (d) => (out = (out + d).slice(-20_000)));
    child.on("error", () => (clearTimeout(timer), done({ code: null, out: "" })));
    child.on("close", (code) => (clearTimeout(timer), done({ code: code ?? 1, out })));
  });
}

export function startRest(app: RestApp) {
  const sealed = app.protector;
  let made: RestOfSetup | null = null;
  const rest = () =>
    (made ??= new RestOfSetup({
      shelf: app.shelf,
      pc: app.pc,
      claudeDir: claudeDir(),
      claudeJson: claudeConfigFile(),
      codexDir: app.codexDir(),
      dataDir: appDataDir(),
      projects: app.projects,
      projectName: app.projectName,
      place: { home: os.homedir(), platform: process.platform, env: process.env, exists: fs.existsSync },
      find,
      ...(process.platform === "win32" ? { installNode: () => installTool("node", new AbortController().signal) } : {}),
      claude: async (args) => {
        const exe = await app.claude();
        return exe ? run(exe, args) : { code: null, out: "" };
      },
      ...(sealed.available() ? { lock: { seal: (t: string) => sealed.encrypt(t), open: (b: Buffer) => sealed.decrypt(b) } } : {}),
      log: (m) => log("setup", `the rest of the setup: ${m}`),
    }));
  const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 5000) : []);

  /** Signing in to a server is Claude Code's own (or Codex's): in a terminal, which opens the browser. */
  const signIn = async (list: string[]): Promise<{ ok: boolean; err?: string }> => {
    const servers = list.map(parts).filter(([kind, , name]) => (kind === "server" || kind === "codex-server") && SIGN_IN_NAME.test(name ?? ""));
    for (const [kind, project, name] of servers) {
      const exe = kind === "server" ? await app.claude() : app.codex();
      if (!exe) return { ok: false, err: `${kind === "server" ? "Claude Code" : "Codex"} isn’t here yet, so you can’t sign in. It’s asked for when you use it.` };
      const folder = project ? app.projects()[project] : os.homedir();
      if (folder) app.terminal(folder, exe, ["mcp", "login", name]);
    }
    return servers.length === list.length ? { ok: true } : { ok: false, err: "Sign in to the others from a chat: type /mcp." };
  };

  // Every half hour: what's new here goes out when you share, and what's new elsewhere is said once.
  const told = new Set<string>();
  const look = async () => {
    const r = await rest().offerNew();
    const news = r.fresh.filter((i) => !told.has(i.id));
    for (const i of news) told.add(i.id);
    if (news.length) app.tell(`${news[0].from} has ${news.length === 1 ? "something" : `${news.length} things`} this ${process.platform === "darwin" ? "Mac" : "PC"} doesn’t. See Settings > Sync & folders.`);
  };
  const quietly = (p: Promise<unknown>) => void p.catch((e) => log("setup", `the rest of the setup: stopped (${(e as Error).name})`));
  const first = setTimeout(() => quietly(rest().recover().then(look)), 60_000);
  const timer = setInterval(() => quietly(look()), 30 * 60_000);

  return {
    handlers: {
      "rest:compare": () => rest().compare(),
      "rest:bring": (v) => rest().bring(ids(v)),
      "rest:keepOff": (v, off) => rest().keepOff(ids(v), off !== false),
      "rest:different": (id) => rest().different(String(id)),
      "rest:choose": (id, which) => rest().choose(String(id), which === "theirs" ? "theirs" : "mine"),
      "rest:undo": () => rest().undo(),
      "rest:share": (on) => rest().share(on === true),
      "rest:signIn": (v) => signIn(ids(v)),
    } satisfies Handlers as Handlers,
    sharing: () => rest().sharing(),
    declined: () => rest().declined(),
    stop: () => (clearTimeout(first), clearInterval(timer)),
  };
}
