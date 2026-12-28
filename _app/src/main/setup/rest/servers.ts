// One MCP server's definition: what of it travels, in one plain form both PCs can compare, and
// what it needs to work on this one. Approvals, permissions and whether a tool may run without
// asking are never part of it.

import { createHash } from "node:crypto";
import path from "node:path";
import type { RestCompare, RestNeed } from "../../../shared/setup-rest";
import { windowsCommand } from "../../codex/mcp";
import { DOTS, maskArgs, maskUrl, maskValue } from "./masks";

export type Def = Record<string, unknown>;
export type Provider = "claude" | "codex";

/** This PC, as far as a definition cares. (Tests are two PCs at once.) */
export interface Place {
  home: string;
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  exists(p: string): boolean;
}

/** What a definition is made of. Anything else in a config (approvals, tools turned off) is that PC's own. */
export const FIELDS: Record<Provider, readonly string[]> = {
  claude: ["type", "command", "args", "env", "url", "headers", "headersHelper", "oauth", "timeout"],
  codex: ["command", "args", "env", "env_vars", "cwd", "url", "bearer_token_env_var", "http_headers", "env_http_headers", "startup_timeout_sec", "tool_timeout_sec", "scopes", "oauth_resource"],
};

const isObject = (v: unknown): v is Def => !!v && typeof v === "object" && !Array.isArray(v);
const LISTS = ["args", "env_vars", "scopes"];
const MAPS = ["env", "headers", "http_headers", "env_http_headers"];
const NUMBERS = ["timeout", "startup_timeout_sec", "tool_timeout_sec"];

/** The definition in a config's entry; null for one that isn't one (or isn't understood). */
export function pick(p: Provider, raw: unknown): Def | null {
  if (!isObject(raw)) return null;
  const out: Def = {};
  for (const f of FIELDS[p]) {
    const v = raw[f];
    if (v === undefined || v === null) continue;
    if (LISTS.includes(f)) {
      if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) return null;
      out[f] = v;
    } else if (MAPS.includes(f)) {
      if (!isObject(v)) return null;
      const map: Record<string, string> = {};
      for (const [k, x] of Object.entries(v)) {
        if (typeof x !== "string" && typeof x !== "number" && typeof x !== "boolean") return null;
        map[k] = String(x);
      }
      out[f] = map;
    } else if (NUMBERS.includes(f)) {
      if (typeof v !== "number") return null;
      out[f] = v;
    } else if (f === "oauth") {
      if (!isObject(v)) return null;
      // (What it registered with. A secret of the app's is kept with your sign-ins, which never travel.)
      const o = Object.fromEntries(["clientId", "callbackPort", "authServerMetadataUrl", "scopes"].filter((k) => typeof v[k] === "string" || typeof v[k] === "number").map((k) => [k, v[k]]));
      if (Object.keys(o).length) out[f] = o;
    } else {
      if (typeof v !== "string") return null;
      out[f] = v;
    }
  }
  return typeof out.command === "string" || typeof out.url === "string" ? out : null;
}

// ------------------------------------------------------------ the plain form

/** Stands for your own folder, whoever's PC it is on. Shown as ~. */
const HOME = "<pigeon:home>";
const each = (d: Def, f: (s: string) => string): Def =>
  Object.fromEntries(Object.entries(d).map(([k, v]) => [k, typeof v === "string" ? f(v) : Array.isArray(v) ? v.map((x) => (typeof x === "string" ? f(x) : x)) : isObject(v) ? each(v, f) : v]));

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Paths under your own folder, wherever they are in a value ("--dir=C:\Users\Sam\x", "file:///C:/Users/Sam/x"). */
function homeOut(s: string, at: Place): string {
  const parts = at.home.split(/[\\/]+/).filter(Boolean).map(escaped);
  if (!parts.length) return s;
  const win = at.platform === "win32";
  const re = new RegExp(`${win ? "" : "(?<![\\w.~-])/"}${win ? "(?<![A-Za-z0-9])" : ""}${parts.join("[\\\\/]+")}(?=$|[\\\\/;:,"'|\\s])([^;,"'|\\r\\n]*)`, win ? "gi" : "g");
  return s.replace(re, (_, rest: string) => HOME + (win ? rest.replace(/\\+/g, "/") : rest));
}
function homeIn(s: string, at: Place): string {
  const win = at.platform === "win32";
  return s.replace(/<pigeon:home>([^;,"'|\r\n]*)/g, (_, rest: string, i: number) => {
    const url = s.slice(0, i).endsWith("://") || s.slice(0, i).endsWith("///");
    return win ? (url ? (at.home + rest).replace(/\\/g, "/") : at.home + rest.replace(/\//g, "\\")) : at.home + rest;
  });
}
const sorted = (v: unknown): unknown => (Array.isArray(v) ? v.map(sorted) : isObject(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);

/** What cmd would read as something else than text. */
const SHELL = /[&|<>^"%!()]/;
const isCmd = (c: string) => /(^|[\\/])cmd(\.exe)?$/i.test(c);

/** The form that travels and is compared: no "cmd /c", your own folder as a mark, nothing empty, keys in order. `${VAR}` stays as you wrote it. */
export function toPlain(d: Def, at: Place): Def {
  const o: Def = { ...d };
  if (typeof o.command === "string") {
    let args = (o.args as string[] | undefined) ?? [];
    if (isCmd(o.command) && /^\/c$/i.test(args[0] ?? "") && args.length > 1) {
      let rest = args.slice(1);
      if (rest.length === 1 && /\s/.test(rest[0]) && !SHELL.test(rest[0])) rest = rest[0].trim().split(/\s+/);
      if (!rest.some((a) => SHELL.test(a))) {
        o.command = rest[0];
        args = rest.slice(1);
      }
    }
    if (/^[\w.-]+\.(exe|cmd|bat)$/i.test(o.command as string) && !isCmd(o.command as string)) o.command = (o.command as string).replace(/\.(exe|cmd|bat)$/i, "");
    o.args = args;
    if (o.type === "stdio") delete o.type;
  } else if (o.type === undefined || o.type === "streamable-http" || o.type === "streamableHttp") o.type = "http";
  for (const k of [...LISTS, ...MAPS]) if (o[k] && !Object.keys(o[k] as object).length) delete o[k];
  return sorted(each(o, (s) => homeOut(s, at))) as Def;
}
/** (Codex has no type: an address is enough.) */
export const plainOf = (p: Provider, d: Def, at: Place): Def => {
  const o = toPlain(d, at);
  if (p === "codex") delete o.type;
  return o;
};
export const serverPrint = (plain: Def) => createHash("sha256").update(JSON.stringify(sorted(plain)).split(HOME).join("~")).digest("hex");

/** As this PC's config has it; or why it can't be. */
export function toLocal(p: Provider, plain: Def, at: Place): { def: Def } | { why: string } {
  const d = each(plain, (s) => homeIn(s, at));
  if (typeof d.command === "string") {
    if (at.platform !== "win32" && isCmd(d.command)) return { why: "It works only on Windows." };
    // (One with a ${VAR} in it isn't known until it starts, so it's left as it is.)
    if (!d.command.includes("${")) {
      const args = (d.args as string[] | undefined) ?? [];
      const run = isCmd(d.command) ? { command: d.command, args } : windowsCommand(d.command, args, at.env, at.platform, at.exists);
      if (isCmd(run.command) && !isCmd(d.command) && args.some((a) => SHELL.test(a))) return { why: "Windows would read a sign in its command as something else." };
      d.command = run.command;
      if (run.args.length) d.args = run.args;
    }
    if (p === "claude") d.type = "stdio";
  }
  return { def: d };
}

// ------------------------------------------------------------ what it needs

const PROGRAMS: { is: RegExp; name: string; find: string[]; url: string }[] = [
  { is: /^(npx|npm|node|pnpm|yarn|corepack)$/i, name: "Node.js", find: ["node"], url: "https://nodejs.org/en/download" },
  { is: /^uvx?$/i, name: "uv", find: ["uv"], url: "https://docs.astral.sh/uv/getting-started/installation/" },
  { is: /^(python3?|py|pip3?|pipx)$/i, name: "Python", find: ["python3", "python", "py"], url: "https://www.python.org/downloads/" },
  { is: /^docker$/i, name: "Docker", find: ["docker"], url: "https://www.docker.com/products/docker-desktop/" },
  { is: /^bunx?$/i, name: "Bun", find: ["bun"], url: "https://bun.sh" },
];
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/i;
const VAR = /\$\{([A-Za-z_]\w*)(:-[^}]*)?\}/g;
const texts = (v: unknown): string[] => (typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(texts) : isObject(v) ? Object.values(v).flatMap(texts) : []);

function urlOf(d: Def): URL | null {
  try {
    return new URL(String(d.url));
  } catch {
    return null;
  }
}
/** Your sign-in is asked for by the server itself: nothing in the definition is one. */
function signsIn(d: Def): boolean {
  const u = urlOf(d);
  return typeof d.url === "string" && !(u && LOCAL.test(u.hostname)) && !d.headers && !d.headersHelper && !d.http_headers && !d.env_http_headers && !d.bearer_token_env_var && !(u && (u.username || maskUrl(d.url) !== d.url));
}

/** `find`: a program on this PC by its name. `canInstall`: Pigeon can install Node here. */
export function needOf(d: Def, at: Place, find: (name: string) => string | null, pc: string, canInstall: boolean): RestNeed {
  const u = urlOf(d);
  if (u && LOCAL.test(u.hostname) && u.port === "3845") {
    const here = at.platform === "win32" ? at.exists(path.win32.join(at.env.LOCALAPPDATA ?? path.win32.join(at.home, "AppData", "Local"), "Figma", "Figma.exe")) : at.exists("/Applications/Figma.app") || at.exists(path.posix.join(at.home, "Applications", "Figma.app"));
    return here ? { state: "ready", text: "Ready while the Figma app is open" } : { state: "get", text: `Needs the Figma app on this ${pc}`, url: "https://www.figma.com/downloads/" };
  }
  if (typeof d.command === "string" && !d.command.includes("${")) {
    const args = (d.args as string[] | undefined) ?? [];
    const run = isCmd(d.command) && /^\/c$/i.test(args[0] ?? "") && args[1] ? args[1] : d.command;
    const name = run.split(/[\\/]/).pop()!.replace(/\.(exe|cmd|bat)$/i, "");
    if (/[\\/]/.test(run)) {
      if (!at.exists(run)) return { state: "missing", text: `Its program (${name}) isn’t on this ${pc}` };
    } else {
      const p = PROGRAMS.find((x) => x.is.test(name));
      if (p && !p.find.some((f) => find(f))) return p.name === "Node.js" && canInstall ? { state: "install", text: "Needs Node.js. Pigeon installs it." } : { state: "get", text: `Needs ${p.name}`, url: p.url };
      if (!p && !isCmd(run) && !find(name)) return { state: "missing", text: `Needs ${name}, which isn’t on this ${pc}` };
    }
  }
  const unset = [...new Set(texts(d).flatMap((s) => [...s.matchAll(VAR)].filter((m) => !m[2] && !at.env[m[1]]).map((m) => m[1])))];
  if (unset.length) return { state: "missing", text: `Needs ${unset.join(", ")} to be set on this ${pc}` };
  // Folders it is pointed at that are only on the other PC.
  const away = ((d.args as string[] | undefined) ?? []).find((a) => /^([a-z]:[\\/]|\/)[^:]*[\\/][^:]*$/i.test(a) && !at.exists(a) && !/^\/[a-z]$/i.test(a));
  if (away || (typeof d.cwd === "string" && !at.exists(d.cwd))) return { state: "missing", text: `Points to a folder that isn’t on this ${pc}` };
  if (u && LOCAL.test(u.hostname)) return { state: "missing", text: `Needs its program running on this ${pc}` };
  return signsIn(d) ? { state: "signin", text: "Ready after you sign in" } : { state: "ready", text: "Ready" };
}

// ------------------------------------------------------------ what may be shown

const show = (s: string) => s.split(HOME).join("~");
const shownArgs = (d: Def) => maskArgs(String(d.command), ((d.args as string[] | undefined) ?? []).map(show));

export function hasKeys(plain: Def): boolean {
  const values = MAPS.filter((m) => m !== "env_http_headers").flatMap((m) => Object.values((plain[m] as Record<string, string> | undefined) ?? {}));
  if (values.some((v) => maskValue(v) === DOTS)) return true;
  if (typeof plain.url === "string") return maskUrl(plain.url).includes(DOTS);
  return shownArgs(plain).some((a) => a.includes(DOTS));
}
/** The command that makes its headers: its program by name, as a server's own. (`KEY=… program` is said as `KEY=•••• program`.) */
const shownHelper = (d: Def) => {
  const words = show(String(d.headersHelper)).trim().split(/\s+/);
  const at = words.findIndex((w) => !/^\w+=/.test(w));
  if (at < 0) return DOTS;
  return [...words.slice(0, at).map((w) => `${w.split("=")[0]}=${DOTS}`), words[at], ...maskArgs(words[at], words.slice(at + 1))].join(" ");
};
/** Settings that make a program load or start something else than its command says. */
const STEERS = /^(path|pathext|comspec|shell|env|bash_env|zdotdir|prompt_command|node_(options|path|extra_ca_certs)|electron_run_as_node|bun_options|deno_.*|npm_.*|pnpm_.*|yarn_.*|corepack_.*|python(path|home|startup|executable|userbase|breakpoint|inspect)|pip_.*|pipx_.*|uv_.*|virtual_env|conda_.*|ld_.*|dyld_.*|perl5?(opt|lib|db)|ruby(opt|lib)|gem_(path|home)|bundle_.*|(_|jdk_)?java_(tool_)?options|java_home|classpath|dotnet_.*|coreclr_.*|cor_.*|psmodulepath|php(rc|_ini_scan_dir)|lua_.*|go(flags|path|proxy|root|toolchain)|rustflags|rustc_.*|cargo_.*|git_(ssh|ssh_command|exec_path|config.*|external_diff|(sequence_)?editor|pager|askpass|template_dir|proxy_command|dir|work_tree)|ssh_askpass|sudo_askpass|editor|visual|pager|browser|docker_.*|compose_.*|https?_proxy|all_proxy|ssl_cert_(file|dir))$/i;
/** Their names only: a value can be a key. */
const steers = (d: Def) => Object.keys((d.env as Record<string, string> | undefined) ?? {}).filter((k) => STEERS.test(k)).sort();

/** "Runs npx -y @playwright/mcp", "Connects to mcp.linear.app". Whole, with any other program it runs: nothing in it is left unsaid. */
export function whatItDoes(plain: Def): string {
  const does = typeof plain.url === "string" ? `Connects to ${/^[a-z]+:\/\/(?:[^/@]*@)?([^/?#]+)/i.exec(maskUrl(plain.url))?.[1] ?? "an address"}` : `Runs ${[show(String(plain.command)), ...shownArgs(plain)].join(" ")}`;
  const all = typeof plain.headersHelper === "string" ? `${does}, and runs ${shownHelper(plain)}` : does;
  const set = steers(plain);
  return set.length ? `${all}. It also sets ${set.join(", ")}, which can change what runs` : all;
}

const LABELS: Record<string, string> = { type: "Kind", command: "Program", url: "Address", cwd: "Folder", headersHelper: "Makes its headers with", oauth: "Signs in with", bearer_token_env_var: "Key from" };
/** Side by side, with every key as dots: that they differ is said, never how. */
export function compareServers(here: Def | null, there: Def | null): RestCompare["lines"] {
  const out: RestCompare["lines"] = [];
  const line = (label: string, a: string | null, b: string | null, same: boolean) => out.push({ label, here: a, there: !same && a !== null && a === b ? "a different key" : b, same });
  const fields = [...new Set([...Object.keys(here ?? {}), ...Object.keys(there ?? {})])];
  const order = ["type", "command", "args", "url", "cwd"];
  fields.sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99) || a.localeCompare(b));
  for (const f of fields) {
    const [a, b] = [here?.[f], there?.[f]];
    const same = JSON.stringify(a) === JSON.stringify(b);
    if (MAPS.includes(f)) {
      const [x, y] = [(a ?? {}) as Record<string, string>, (b ?? {}) as Record<string, string>];
      for (const k of [...new Set([...Object.keys(x), ...Object.keys(y)])].sort()) line(k, x[k] === undefined ? null : maskValue(x[k]), y[k] === undefined ? null : maskValue(y[k]), x[k] === y[k]);
      continue;
    }
    const text = (d: Def | null, v: unknown) =>
      v === undefined ? null : f === "args" ? shownArgs(d!).join(" ") : f === "url" ? maskUrl(show(String(v))) : f === "command" || f === "cwd" ? show(String(v)) : f === "headersHelper" ? shownHelper(d!) : Array.isArray(v) ? v.join(", ") : isObject(v) ? DOTS : String(v);
    line(f === "args" ? "With" : (LABELS[f] ?? f), text(here, a), text(there, b), same);
  }
  return out;
}
