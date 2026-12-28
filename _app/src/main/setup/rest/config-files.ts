// The two config files servers are written in: Claude Code's .claude.json and Codex's
// config.toml. Both are written to by others while Pigeon runs, and hold much more than servers. So:
// read, change only the servers, make sure nobody wrote meanwhile, put it in place in one step, and
// look again. What goes wrong never quotes the file: it holds keys.

import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { FIELDS, type Def, type Provider } from "./servers";
import { parseToml, tomlKey, tomlValue, type Statement } from "./toml";

/** Why a change isn't made, in words that can be shown. */
export class Refused extends Error {}
export type Wrote = { ok: true } | { ok: false; err: string };

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const read = (file: string): Buffer | null => {
  try {
    return fs.readFileSync(file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Refused("Its settings file can’t be read.");
  }
};

/** Claude Code's own lock on its config: a folder beside it, kept fresh while it's held. */
async function locked<T>(lock: string | null, fn: () => Promise<T>): Promise<T> {
  if (!lock) return fn();
  const until = Date.now() + 8000;
  for (;;) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw new Refused("Its settings can’t be changed here.");
    }
    const st = fs.statSync(lock, { throwIfNoEntry: false });
    // Left by one that ended (it's touched every few seconds by one that hasn't): an empty folder.
    if (st && Date.now() - st.mtimeMs > 20_000) {
      try {
        fs.rmdirSync(lock);
        continue;
      } catch {}
    }
    if (Date.now() > until) throw new Refused("Claude Code is using its settings right now. Try again in a moment.");
    await wait(60);
  }
  try {
    return await fn();
  } finally {
    try {
      fs.rmdirSync(lock);
    } catch {}
  }
}

/**
 * `edit` gives the new text (null: no file yet), or throws Refused. `holds`: whether what was
 * wanted is in there. Tried again when someone wrote at the same time.
 */
export async function rewrite(file: string, o: { edit(text: string | null): string; holds(text: string): boolean; lock?: boolean; backup(was: Buffer): void; settleMs?: number }): Promise<Wrote> {
  try {
    // (A link to where you keep it, dotfiles say, stays a link.)
    let real = file;
    try {
      real = fs.realpathSync.native(file);
    } catch {}
    let kept = false;
    for (let round = 0; round < 5; round++) {
      const wrote = await locked(o.lock ? `${file}.lock` : null, async () => {
        const was = read(real);
        const text = was?.toString("utf8") ?? null;
        if (was && !Buffer.from(text!, "utf8").equals(was)) throw new Refused("Its settings file can’t be read.");
        const next = o.edit(text);
        if (next === text) return true;
        if (was && !kept) {
          o.backup(was);
          kept = true;
        }
        const tmp = path.join(path.dirname(real), `.${path.basename(real)}.pigeon-${process.pid}-${Date.now()}`);
        fs.mkdirSync(path.dirname(real), { recursive: true });
        try {
          const fd = fs.openSync(tmp, "wx", was ? fs.statSync(real).mode & 0o777 : 0o600);
          try {
            fs.writeSync(fd, next);
            fs.fsyncSync(fd);
          } finally {
            fs.closeSync(fd);
          }
          const now = read(real);
          if (was ? !now || !now.equals(was) : now) return false;
          for (let i = 0; ; i++) {
            try {
              fs.renameSync(tmp, real);
              return true;
            } catch (e) {
              // (Open in another program for a moment. Never written over in place instead: cut off, that would lose it.)
              if (i >= 8 || !["EPERM", "EBUSY", "EACCES"].includes((e as NodeJS.ErrnoException).code ?? "")) throw new Refused("Its settings file is in use. Try again in a moment.");
              await wait(40 * (i + 1));
              const again = read(real);
              if (was ? !again || !again.equals(was) : again) return false;
            }
          }
        } finally {
          fs.rmSync(tmp, { force: true });
        }
      });
      if (wrote) {
        // Someone who had read it before may write their older one over it: looked at again.
        await wait(o.settleMs ?? 250);
        const now = read(real);
        if (now && o.holds(now.toString("utf8"))) return { ok: true };
      }
      await wait(50 * (round + 1));
    }
    return { ok: false, err: "Its settings keep changing. Try again when your chats have finished." };
  } catch (e) {
    return { ok: false, err: e instanceof Refused || (e as Error).name === "TomlError" ? (e as Error).message : "Its settings couldn’t be changed." };
  }
}

/** One server to put in (`def` null: to take out). `scope`: a project's folder, or null for yours everywhere. */
export interface Put {
  name: string;
  scope: string | null;
  def: Def | null;
}
type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
/** What of an entry isn't the definition stays (this PC's approvals and the like). */
const merged = (p: Provider, was: unknown, def: Def): Obj => ({ ...(isObject(was) ? Object.fromEntries(Object.entries(was).filter(([k]) => !FIELDS[p].includes(k))) : {}), ...def });
const holdsDef = (p: Provider, now: unknown, def: Def | null) => (def ? isObject(now) && isDeepStrictEqual(Object.fromEntries(Object.entries(now).filter(([k]) => FIELDS[p].includes(k))), { ...def }) : now === undefined);
const get = (o: Obj, k: string) => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
const put = (o: Obj, k: string, v: unknown) => Object.defineProperty(o, k, { value: v, enumerable: true, configurable: true, writable: true });

// ------------------------------------------------------------ Claude Code's

export function readClaude(file: string): Obj | null {
  const b = read(file);
  if (!b) return {};
  try {
    const o = JSON.parse(b.toString("utf8").replace(/^\ufeff/, ""));
    return isObject(o) ? o : null;
  } catch {
    return null;
  }
}
/** A project's entry goes by its folder, written with forward slashes. */
const slashes = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
export function projectKey(cfg: Obj, folder: string, platform: NodeJS.Platform = process.platform): string {
  const want = slashes(folder);
  const same = (a: string) => (platform === "win32" ? slashes(a).toLowerCase() === want.toLowerCase() : slashes(a) === want);
  return Object.keys(isObject(cfg.projects) ? cfg.projects : {}).find(same) ?? want;
}
export function claudeServers(cfg: Obj, scope: string | null, platform?: NodeJS.Platform): Obj {
  const at = scope === null ? cfg : isObject(cfg.projects) ? get(cfg.projects, projectKey(cfg, scope, platform)) : null;
  return isObject(at) && isObject(at.mcpServers) ? at.mcpServers : {};
}

export function writeClaude(file: string, puts: Put[], o: { backup(was: Buffer): void; platform?: NodeJS.Platform; settleMs?: number }): Promise<Wrote> {
  const parse = (text: string | null): Obj => {
    if (text === null || !text.trim()) return {};
    try {
      const v = JSON.parse(text.replace(/^\ufeff/, ""));
      if (isObject(v)) return v;
    } catch {}
    throw new Refused("Claude Code’s settings file is damaged, so nothing was changed in it.");
  };
  const serversIn = (cfg: Obj, scope: string | null): Obj => {
    let at = cfg;
    if (scope !== null) {
      if (!isObject(cfg.projects)) cfg.projects = {};
      const all = cfg.projects as Obj;
      const key = projectKey(cfg, scope, o.platform);
      // (As Claude Code makes one for a folder it hasn't been in: nothing allowed, nothing trusted.)
      if (!isObject(get(all, key))) put(all, key, { allowedTools: [], mcpContextUris: [], mcpServers: {}, enabledMcpjsonServers: [], disabledMcpjsonServers: [], hasTrustDialogAccepted: false });
      at = get(all, key) as Obj;
    }
    if (!isObject(at.mcpServers)) at.mcpServers = {};
    return at.mcpServers as Obj;
  };
  return rewrite(file, {
    lock: true,
    backup: o.backup,
    settleMs: o.settleMs,
    holds: (text) => {
      const cfg = parse(text);
      return puts.every((p) => holdsDef("claude", get(claudeServers(cfg, p.scope, o.platform), p.name), p.def));
    },
    edit: (text) => {
      const cfg = parse(text);
      let changed = false;
      for (const p of puts) {
        if (holdsDef("claude", get(claudeServers(cfg, p.scope, o.platform), p.name), p.def)) continue;
        const list = serversIn(cfg, p.scope);
        if (p.def) put(list, p.name, merged("claude", get(list, p.name), p.def));
        else delete list[p.name];
        changed = true;
      }
      if (!changed && text !== null) return text;
      const indent = /^\s*\{\r?\n([ \t]+)"/.exec(text ?? "")?.[1] ?? (text && !text.trim().includes("\n") ? undefined : "  ");
      return JSON.stringify(cfg, null, indent) + (text?.endsWith("\n") ? "\n" : "");
    },
  });
}

// ------------------------------------------------------------ Codex's

export function readCodex(file: string): Obj | null {
  try {
    const t = parseToml(read(file)?.toString("utf8") ?? "").root.mcp_servers;
    return t === undefined ? {} : isObject(t) ? t : null;
  } catch {
    return null;
  }
}

function editCodex(text: string, p: Put): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const before = parseToml(text);
  const servers = before.root.mcp_servers;
  const was = isObject(servers) ? get(servers, p.name) : undefined;
  if (holdsDef("codex", was, p.def)) return text;
  const lines = p.def ? Object.entries(p.def).map(([k, v]) => `${tomlKey(k)} = ${tomlValue(v)}${eol}`).join("") : "";
  const mine = (s: Statement) => s.path[0] === "mcp_servers" && s.path[1] === p.name;
  let next: string;
  if (was === undefined) {
    const gap = !text || text.endsWith(`${eol}${eol}`) ? "" : text.endsWith("\n") ? eol : `${eol}${eol}`;
    next = `${text}${gap}[mcp_servers.${tomlKey(p.name)}]${eol}${lines}`;
  } else {
    const all = before.statements;
    const head = all.find((s) => mine(s) && s.kind === "table" && s.path.length === 2);
    if (!head) throw new Refused("It’s written in Codex’s settings in a way Pigeon can’t change.");
    // Out: what defines it. This PC's own lines about it (tools turned off, say) stay, unless all of it goes.
    const cut = all.filter((s) => mine(s) && s !== head && (!p.def || FIELDS.codex.includes(s.path[2])));
    if (!p.def) cut.push(head);
    const parts: string[] = [];
    let at = 0;
    for (const s of [...new Set([...cut, head])].sort((a, b) => a.start - b.start)) {
      parts.push(text.slice(at, s.start));
      if (s === head && p.def) parts.push(text.slice(s.start, s.end), text.slice(s.start, s.end).endsWith("\n") ? "" : eol, lines);
      at = s.end;
    }
    next = parts.join("") + text.slice(at);
  }
  // Read again before it's used: this server as wanted, and nothing else different.
  const after = parseToml(next).root;
  const rest = (r: Obj) => ({ ...r, mcp_servers: Object.fromEntries(Object.entries(isObject(r.mcp_servers) ? r.mcp_servers : {}).filter(([k]) => k !== p.name)) });
  if (!holdsDef("codex", get((after.mcp_servers ?? {}) as Obj, p.name), p.def) || !isDeepStrictEqual(rest(after), rest(before.root))) throw new Refused("It’s written in Codex’s settings in a way Pigeon can’t change.");
  return next;
}

export function writeCodex(file: string, puts: Put[], o: { backup(was: Buffer): void; settleMs?: number }): Promise<Wrote> {
  return rewrite(file, {
    backup: o.backup,
    settleMs: o.settleMs,
    edit: (text) => {
      try {
        return puts.reduce(editCodex, text ?? "");
      } catch (e) {
        if (e instanceof Refused) throw e;
        throw new Refused("Codex’s settings are written in a way Pigeon can’t add to, so nothing was changed in them.");
      }
    },
    holds: (text) => {
      try {
        const s = parseToml(text).root.mcp_servers;
        return puts.every((p) => holdsDef("codex", isObject(s) ? get(s, p.name) : undefined, p.def));
      } catch {
        return false;
      }
    },
  });
}
