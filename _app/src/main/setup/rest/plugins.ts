// Claude Code's plugins: which ones, and the marketplace each is from. They're installed here by
// Claude Code itself: its own record of what is installed has that PC's folders in it.

import fs from "node:fs";
import path from "node:path";
import { maskUrl } from "./masks";

export interface PluginSource {
  /** What Claude Code takes to add the marketplace: an address, with "#branch" when it isn't the usual one. */
  address: string;
}
export interface Plugin {
  /** "figma@figma-marketplace" */
  name: string;
  market: string;
  source: PluginSource;
}
export type RunClaude = (args: string[]) => Promise<{ code: number | null; out: string }>;

const NAME = /^[A-Za-z0-9][\w.-]{0,99}@[A-Za-z0-9][\w.-]{0,99}$/;
const REPO = /^[A-Za-z0-9][\w.-]*\/[\w.-]+$/;
const REF = /^[A-Za-z0-9][\w./-]{0,199}$/;
/** Only addresses that can't be read as anything else, and hold no key. */
export const isAddress = (s: string) => /^(https:\/\/[A-Za-z0-9.-]+(:\d+)?\/[\w./~%+-]+|git@[A-Za-z0-9.-]+:[\w./~-]+)(#[A-Za-z0-9][\w./-]*)?$/.test(s) && maskUrl(s.replace(/#.*$/, "").replace(/^git@([^:]+):/, "https://$1/")) === s.replace(/#.*$/, "").replace(/^git@([^:]+):/, "https://$1/");
export const isPlugin = (v: unknown): v is Plugin => {
  const p = v as Plugin | null;
  return !!p && typeof p === "object" && typeof p.name === "string" && NAME.test(p.name) && p.name.split("@")[1] === p.market && typeof p.source?.address === "string" && isAddress(p.source.address);
};

const json = (f: string): Record<string, unknown> => {
  try {
    const v = JSON.parse(fs.readFileSync(f, "utf8").replace(/^\ufeff/, ""));
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
};
type Obj = Record<string, unknown>;

function sourceOf(raw: unknown): PluginSource | string {
  const s = (raw ?? {}) as { source?: string; repo?: string; url?: string; ref?: string; path?: string };
  if (s.source === "directory" || s.source === "file") return "Its marketplace is a folder on that PC.";
  const ref = typeof s.ref === "string" && s.ref ? s.ref : null;
  const base = s.source === "github" && typeof s.repo === "string" && REPO.test(s.repo) ? `https://github.com/${s.repo.replace(/\.git$/, "")}.git` : (s.source === "git" || s.source === "url") && typeof s.url === "string" ? s.url : null;
  const known = Object.keys(s).every((k) => ["source", "repo", "url", "ref", "autoUpdate"].includes(k));
  if (!base || !known || (ref && !REF.test(ref))) return "Its marketplace is of a kind Pigeon can’t add. Add it with /plugin.";
  const address = ref ? `${base}#${ref}` : base;
  return isAddress(address) ? { address } : "Its marketplace’s address has a key in it. Add it with /plugin.";
}

/** Yours (not a project's), turned on. */
export function readPlugins(claudeDir: string): { found: Plugin[]; left: { name: string; why: string }[]; markets: Record<string, string | null> } {
  const enabled = (json(path.join(claudeDir, "settings.json")).enabledPlugins ?? {}) as Obj;
  const installed = (json(path.join(claudeDir, "plugins", "installed_plugins.json")).plugins ?? {}) as Obj;
  const known = json(path.join(claudeDir, "plugins", "known_marketplaces.json"));
  const markets = Object.fromEntries(
    Object.entries(known).map(([k, v]) => {
      const s = sourceOf((v as Obj | null)?.source);
      return [k, typeof s === "string" ? null : s.address];
    }),
  );
  const out: ReturnType<typeof readPlugins> = { found: [], left: [], markets };
  for (const [name, list] of Object.entries(installed)) {
    if (enabled[name] !== true || !Array.isArray(list) || !list.some((e) => e && ((e as Obj).scope ?? "user") === "user")) continue;
    const market = name.split("@")[1] ?? "";
    const s = NAME.test(name) && known[market] ? sourceOf((known[market] as Obj).source) : "Its marketplace isn’t known any more.";
    if (typeof s === "string") out.left.push({ name: name.split("@")[0], why: s });
    else out.found.push({ name, market, source: s });
  }
  return out;
}

/** Null when it's installed; else why not. `added`: its marketplace came with it. */
export async function installPlugin(p: Plugin, claudeDir: string, run: RunClaude): Promise<{ why: string | null; added: boolean }> {
  if (!isPlugin(p)) return { why: "It isn’t one Pigeon can install.", added: false };
  const now = () => readPlugins(claudeDir);
  const known = now().markets;
  let added = false;
  if (p.market in known) {
    // The same name from somewhere else would be another plugin.
    if (known[p.market] !== p.source.address) return { why: "This PC has another marketplace with that name.", added };
  } else {
    const r = await run(["plugin", "marketplace", "add", p.source.address]);
    if (now().markets[p.market] !== p.source.address) return { why: r.code === null ? "Claude Code isn’t on this PC yet." : "Its marketplace couldn’t be added.", added };
    added = true;
  }
  const r = await run(["plugin", "install", p.name, "--scope", "user"]);
  if (now().found.some((x) => x.name === p.name)) return { why: null, added };
  // (One that runs a command of its own to install asks first, and Pigeon doesn't answer for you.)
  return { why: r.code === null ? "Claude Code isn’t on this PC yet." : "Claude Code couldn’t install it. Try it with /plugin.", added };
}

export async function removePlugin(p: Plugin, claudeDir: string, run: RunClaude, market: boolean): Promise<boolean> {
  if (!isPlugin(p)) return false;
  await run(["plugin", "uninstall", p.name, "--scope", "user"]);
  if (readPlugins(claudeDir).found.some((x) => x.name === p.name)) return false;
  // Its marketplace too if it came with it, unless you use another of its plugins.
  const installed = (json(path.join(claudeDir, "plugins", "installed_plugins.json")).plugins ?? {}) as Obj;
  if (market && !Object.keys(installed).some((n) => n.split("@")[1] === p.market)) await run(["plugin", "marketplace", "remove", p.market]);
  return true;
}
