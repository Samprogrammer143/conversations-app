// A pretend PC for the rest of the setup: folders of its own in temp, its own platform and user.
import fs from "node:fs";
import path from "node:path";
import { RestOfSetup, type RestHost } from "../../src/main/setup/rest/index";
import type { MemoryShelf } from "./memory-shelf";

export const put = (f: string, s: string | Buffer) => (fs.mkdirSync(path.dirname(f), { recursive: true }), fs.writeFileSync(f, s));
export const encoded = (p: string) => path.resolve(p).replace(/[^A-Za-z0-9]/g, "-");

export interface Pc {
  dir: string;
  claude: string;
  host: RestHost;
  rest: RestOfSetup;
  logs: string[];
  /** What was asked of the pretend Claude Code. */
  asked: string[][];
  /** Programs that are on it. */
  programs: Set<string>;
  config: () => any;
  /** Started again (as after a restart of the app). */
  again(): RestOfSetup;
  project(id: string): string;
}

export function makePc(root: string, name: string, shelf: MemoryShelf | null, o: { platform?: NodeJS.Platform; home?: string } = {}): Pc {
  const dir = path.join(root, name.replace(/\W/g, "-"));
  const claude = path.join(dir, ".claude");
  const projects: Record<string, string> = {};
  const logs: string[] = [];
  const asked: string[][] = [];
  const programs = new Set(["node", "uv"]);
  const platform = o.platform ?? "win32";
  const json = (f: string) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : {});
  const plug = (f: string, change: (v: any) => void) => {
    const at = path.join(claude, f);
    const v = json(at);
    change(v);
    put(at, JSON.stringify(v));
  };
  // Enough of Claude Code's plugin commands to see what they were asked.
  const run = async (args: string[]) => {
    asked.push(args);
    const [, a, b, c] = args;
    if (a === "marketplace" && b === "add") {
      const m = /github\.com\/([^/]+)\/([^/#]+?)\.git/.exec(c)!;
      plug("plugins/known_marketplaces.json", (v) => (v[m[2]] = { source: { source: "github", repo: `${m[1]}/${m[2]}` } }));
    } else if (a === "marketplace") plug("plugins/known_marketplaces.json", (v) => delete v[c]);
    else {
      plug("plugins/installed_plugins.json", (v) => (a === "install" ? ((v.plugins ??= {})[b] = [{ scope: "user", installPath: path.join(dir, "x") }]) : delete v.plugins[b]));
      plug("settings.json", (v) => ((v.enabledPlugins ??= {})[b] = a === "install"));
    }
    return { code: 0, out: "" };
  };
  const host: RestHost = {
    shelf: () => shelf,
    pc: () => name,
    claudeDir: claude,
    claudeJson: path.join(dir, ".claude.json"),
    codexDir: path.join(dir, ".codex"),
    dataDir: path.join(dir, "pigeon"),
    projects: () => projects,
    projectName: (id) => id.split(/[/:]/).pop()!,
    place: { home: o.home ?? (platform === "win32" ? "C:\\Users\\sam" : "/Users/sam"), platform, env: { PATH: "" }, exists: (p) => platform !== "win32" || p.startsWith("C:\\Users\\sam\\") },
    find: (p) => (programs.has(p) ? p : null),
    ...(platform === "win32" ? { installNode: async () => (programs.add("node"), asked.push(["(node installed)"]), { ok: true }) } : {}),
    claude: run,
    // (Turned over is enough to see that nothing is written plainly.)
    lock: { seal: (t) => Buffer.from(Buffer.from(t, "utf8").toString("base64")), open: (b) => Buffer.from(b.toString(), "base64").toString("utf8") },
    log: (m) => void logs.push(m),
    settleMs: 1,
  };
  fs.mkdirSync(claude, { recursive: true });
  const pc: Pc = {
    dir, claude, host, logs, asked, programs,
    rest: new RestOfSetup(host),
    config: () => json(host.claudeJson),
    again: () => (pc.rest = new RestOfSetup(host)),
    project: (id) => {
      const at = path.join(dir, "work", id.split(/[/:]/).pop()!);
      fs.mkdirSync(at, { recursive: true });
      return (projects[id] = at);
    },
  };
  return pc;
}
