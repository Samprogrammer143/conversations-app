// Read-only view of the sync repository's working copy, matching the rules in
// _sync/engine.mjs (version 3). The engine is the only writer; the app reads
// the same files directly so opening and listing never wait for a process.
// test/repo-read.test.ts checks these against the engine's own output.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

export interface RemoteSession {
  sessionId: string;
  key: string;
  dir: string;
  projectId: string;
  projectLabel: string;
  title?: string;
  firstPrompt?: string;
  prompts?: number;
  startedAt?: string;
  lastMessageAt?: string;
  bytes?: number;
  sha256?: string;
  gitRemote?: string | null;
  updatedAt?: string;
  lastPushedFrom?: string;
  machines?: Record<string, { cwd?: string; lastPushAt?: string }>;
}

const NOT_PROJECTS = new Set(["_sync", "_app", "_devices", "_state", "_tools", "_shared", "_browser"]);
export const isProjectFolder = (name: string) => !name.startsWith(".") && !name.startsWith("C--") && !name.startsWith("-") && !NOT_PROJECTS.has(name);

// Session ids from files are only trusted when they are UUIDs (the engine's rule too).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (id: unknown): id is string => typeof id === "string" && UUID.test(id);

/**
 * One spelling per repository, whatever the URL form: "host/owner/repo" (lower case).
 * https and ssh URLs (ports and user names dropped), scp-style "git@host:path", GitLab
 * subgroups and Azure DevOps's three URL forms. Anything else is lower-cased as it is.
 */
export function normaliseRemote(url: string | null | undefined): string | null {
  if (!url) return null;
  const s = String(url).trim();
  if (!s) return null;
  let host: string | null = null;
  let rest: string | null = null;
  const scheme = s.match(/^([a-z][a-z0-9+.-]*):\/\/(.*)$/i);
  if (scheme && scheme[1].toLowerCase() !== "file") {
    const m = scheme[2].match(/^(?:[^@/]*@)?([^/:?#]+)(?::\d+)?(\/[^?#]*)?/);
    if (m) {
      host = m[1];
      rest = m[2] || "";
    }
  } else if (!scheme) {
    const m = s.match(/^(?:[^@/\\\s]+@)?([A-Za-z0-9.-]+\.[A-Za-z]{2,}|[A-Za-z0-9-]{2,}):(?!\\|\/\/)(.+)$/);
    if (m && !/^[A-Za-z]$/.test(m[1])) {
      host = m[1];
      rest = m[2];
    }
  }
  if (host === null) return s.toLowerCase();
  host = host.toLowerCase().replace(/^www\./, "");
  let parts = String(rest).split("/").filter(Boolean);
  if (parts.length) parts[parts.length - 1] = parts[parts.length - 1].replace(/\.git$/i, "");
  parts = parts.filter(Boolean);
  if (host === "ssh.dev.azure.com" || host === "vs-ssh.visualstudio.com") {
    host = "dev.azure.com";
    if (parts[0]?.toLowerCase() === "v3") parts = parts.slice(1);
  } else if (host.endsWith(".visualstudio.com")) {
    parts = [host.slice(0, -".visualstudio.com".length), ...parts.filter((p) => p.toLowerCase() !== "defaultcollection")];
    host = "dev.azure.com";
  }
  if (host === "dev.azure.com") parts = parts.filter((p) => p.toLowerCase() !== "_git");
  if (!parts.length) return host;
  return `${host}/${parts.join("/")}`.toLowerCase();
}

export function projectLabel(projectId: string): string {
  if (projectId === "folder:_home") return "Home folder";
  if (projectId.startsWith("folder:")) return projectId.slice("folder:".length);
  return projectId.split("/").pop() || projectId;
}

/** The folder (and its key) a conversation filed under "_root" was had in: rootFolderOf in the engine. */
function rootFolderOf(meta: RemoteSession): { key: string; name: string } | null {
  for (const v of Object.values(meta.machines || {})) {
    const name = String(v?.cwd ?? "").split(/[\\/]+/).filter(Boolean).pop() ?? "";
    const key = folderKeyOf(name);
    if (isNameKey(key) && key !== name.toLowerCase()) return { key, name };
  }
  return null;
}
/** A key that stands for a name instead of spelling it (folderKeyOf). */
export const isNameKey = (key: string) => /^x-[0-9a-f]{10}$/.test(key);

function readJson<T>(p: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8")) as T;
  } catch {
    return null;
  }
}

// "PC|working folder" pairs a conversation was uploaded from, from its meta.json.
const placesOf = (meta: RemoteSession) => Object.entries(meta.machines || {}).map(([pc, v]) => `${pc}|${String(v?.cwd ?? "").toLowerCase()}`);

/**
 * Every conversation in the working copy, with version 3 project ids. A conversation
 * uploaded without a git remote joins a repository only when another conversation
 * uploaded from the same PC and working folder names it (the newest such one); a
 * folder name alone proves nothing.
 */
export function listRemoteSessions(repoDir: string): RemoteSession[] {
  const out: RemoteSession[] = [];
  let keys: fs.Dirent[] = [];
  try {
    keys = fs.readdirSync(repoDir, { withFileTypes: true });
  } catch {
    return out;
  }
  const placeRemote = new Map<string, { remote: string; at: string }>();
  for (const d of keys) {
    if (!d.isDirectory() || !isProjectFolder(d.name)) continue;
    const kdir = path.join(repoDir, d.name);
    let ids: string[] = [];
    try {
      ids = fs.readdirSync(kdir);
    } catch {
      continue;
    }
    for (const id of ids) {
      if (!isUuid(id)) continue;
      const meta = readJson<RemoteSession>(path.join(kdir, id, "meta.json"));
      if (!meta || meta.sessionId !== id) continue;
      const remote = normaliseRemote(meta.gitRemote);
      if (remote) {
        const at = String(meta.updatedAt ?? "");
        for (const p of placesOf(meta)) {
          const cur = placeRemote.get(p);
          if (!cur || at > cur.at || (at === cur.at && remote < cur.remote)) placeRemote.set(p, { remote, at });
        }
      }
      out.push({ ...meta, key: d.name, dir: path.join(kdir, id), projectId: "", projectLabel: "" });
    }
  }
  for (const s of out) {
    const inherited = placesOf(s).map((p) => placeRemote.get(p)?.remote).filter((r): r is string => !!r).sort()[0];
    s.projectId = normaliseRemote(s.gitRemote) ?? inherited ?? `folder:${s.key}`;
    s.projectLabel = projectLabel(s.projectId);
    const named = s.projectId === "folder:_root" || s.projectId.startsWith("folder:x-") ? rootFolderOf(s) : null;
    if (named && (s.projectId === "folder:_root" || s.projectId === `folder:${named.key}`)) {
      s.projectId = `folder:${named.key}`;
      s.projectLabel = named.name;
    }
  }
  return out;
}

export interface DeviceRecord {
  name: string;
  slug: string;
  pcId?: string | null;
  engine?: number;
  /** Whose PC it is, in a team's workspace. */
  person?: string;
  app?: string | null;
  claudeCode?: string | null;
  lastPushAt?: string | null;
  lastPullAt?: string | null;
  lastSeenAt?: string | null;
}

export function readDevices(repoDir: string): DeviceRecord[] {
  const dir = path.join(repoDir, "_devices");
  const out: DeviceRecord[] = [];
  try {
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith(".json")) continue;
      const d = readJson<DeviceRecord>(path.join(dir, f));
      if (d?.name) out.push({ ...d, slug: f.replace(/\.json$/, "") });
    }
  } catch {}
  return out;
}

export interface Edits {
  pinned?: boolean;
  /** The PC that last pinned or unpinned it. */
  pinnedBy?: string;
  title?: string | null;
  archived?: boolean;
  deleted?: boolean;
  /** Started or carried on in the Conversations app (shown although Claude Code ran it through the SDK). */
  app?: boolean;
  /** Its tags' ids. */
  tags?: string[] | null;
  /** On a tag's own record (keyed by the tag's id): its name, colour, and whether it was deleted. */
  tagName?: string | null;
  tagColor?: string | null;
  tagDeleted?: boolean;
}

// The same rules as the sync engine's (engine.mjs STATE_FIELDS).
const FIELDS = new Set(["pinned", "title", "archived", "deleted", "app", "tags", "tagName", "tagColor", "tagDeleted"]);
/** Each person's own (the entry names them): only their PCs go by it. */
export const PERSONAL = new Set(["myPin", "follow"]);
export interface PersonalEdits {
  myPin?: boolean;
  follow?: boolean;
}
const COLORS = new Set(["red", "orange", "yellow", "green", "teal", "blue", "purple", "grey"]);
const validValue = (field: string, v: unknown) => {
  if (v === null) return true;
  if (field === "title") return typeof v === "string" && v.length <= 500;
  if (field === "tags") return Array.isArray(v) && v.length <= 30 && v.every(isUuid);
  if (field === "tagName") return typeof v === "string" && v.trim().length > 0 && v.length <= 40;
  if (field === "tagColor") return typeof v === "string" && COLORS.has(v);
  return typeof v === "boolean";
};

/** Merges every PC's _state log: per conversation and field, the highest hybrid clock wins. */
export const readEdits = (repoDir: string): Map<string, Edits> => readAllEdits(repoDir).edits;

/** The same, and each person's own pins and follows, by "<person> <conversation>". */
export function readAllEdits(repoDir: string): { edits: Map<string, Edits>; personal: Map<string, PersonalEdits> } {
  type Best = Map<string, Record<string, { value: unknown; hlc: string; pc?: string }>>;
  const best: Best = new Map();
  const own: Best = new Map();
  const dir = path.join(repoDir, "_state");
  let files: string[] = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl"));
  } catch {}
  for (const f of files) {
    let text = "";
    try {
      text = fs.readFileSync(path.join(dir, f), "utf8");
    } catch {
      continue;
    }
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      let op: { session?: string; field?: string; value?: unknown; hlc?: string; pc?: unknown; person?: unknown };
      try {
        op = JSON.parse(line);
      } catch {
        continue;
      }
      const personal = PERSONAL.has(op?.field ?? "");
      if (!isUuid(op?.session) || !op.field || !(personal || FIELDS.has(op.field)) || typeof op.hlc !== "string" || !validValue(op.field, op.value ?? null)) continue;
      if (personal && !isUuid(op.person)) continue;
      const into = personal ? own : best;
      const at = personal ? `${op.person} ${op.session}` : op.session;
      const cur = into.get(at) ?? {};
      if (!cur[op.field] || op.hlc > cur[op.field].hlc) cur[op.field] = { value: op.value, hlc: op.hlc, ...(typeof op.pc === "string" ? { pc: op.pc } : {}) };
      into.set(at, cur);
    }
  }
  const out = new Map<string, Edits>();
  for (const [id, fields] of best) {
    const e: Edits = {};
    for (const [k, v] of Object.entries(fields)) (e as Record<string, unknown>)[k] = v.value;
    if (fields.pinned?.pc) e.pinnedBy = fields.pinned.pc;
    out.set(id, e);
  }
  const personal = new Map<string, PersonalEdits>();
  for (const [at, fields] of own) personal.set(at, { ...(fields.myPin ? { myPin: fields.myPin.value === true } : {}), ...(fields.follow ? { follow: fields.follow.value === true } : {}) });
  return { edits: out, personal };
}

// ------------------------------------------------------------ local git, no spawning

/** The git folder for a working folder (handles worktrees and submodules, whose .git is a file). */
function gitDirOf(dir: string): string | null {
  const dotgit = path.join(dir, ".git");
  try {
    const st = fs.statSync(dotgit);
    if (st.isDirectory()) return dotgit;
    const m = fs.readFileSync(dotgit, "utf8").match(/^gitdir:\s*(.+)\s*$/m);
    if (m) return path.resolve(dir, m[1].trim());
  } catch {}
  return null;
}

/** Top of the repository a folder is in, and its origin URL, by reading .git directly. */
export function gitInfo(start: string): { top: string; remote: string | null } | null {
  let dir = path.resolve(start);
  for (let i = 0; i < 40; i++) {
    const gd = gitDirOf(dir);
    if (gd) {
      let configDir = gd;
      try {
        // Worktrees keep their config in the main repository: <gitdir>/commondir points there.
        const common = fs.readFileSync(path.join(gd, "commondir"), "utf8").trim();
        if (common) configDir = path.resolve(gd, common);
      } catch {}
      let remote: string | null = null;
      try {
        const cfg = fs.readFileSync(path.join(configDir, "config"), "utf8");
        const sec = cfg.match(/\[remote "origin"\]([\s\S]*?)(?=\n\[|$)/);
        const url = sec?.[1].match(/^\s*url\s*=\s*(.+?)\s*$/m);
        remote = url ? url[1] : null;
      } catch {}
      return { top: dir, remote };
    }
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}

/** A folder's key by its name, as the engine makes it (folderKey in _sync/engine.mjs). */
export function folderKeyOf(base: string): string {
  const name = base.toLowerCase();
  const key = name.replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  if (key || !name) return key || "_root";
  return `x-${crypto.createHash("sha256").update(name.normalize("NFC")).digest("hex").slice(0, 10)}`;
}

/** Version 3 project id for a local working folder (no git process). */
export function projectIdForCwd(cwd: string, home: string): { projectId: string; folderKey: string; top: string } {
  const g = gitInfo(cwd);
  const top = g?.top ?? path.resolve(cwd);
  const key = path.resolve(top).toLowerCase() === path.resolve(home).toLowerCase()
    ? "_home"
    : folderKeyOf(path.basename(top));
  const remote = normaliseRemote(g?.remote);
  return { projectId: remote ?? `folder:${key}`, folderKey: key, top };
}

/** Claude Code's folder name for a working folder under ~/.claude/projects. */
export const encodeCwd = (cwd: string) => path.resolve(cwd).replace(/[^A-Za-z0-9]/g, "-");

/** Where a big conversation lists its parts (the engine keeps one over 90 MB in parts, each under GitHub's limit). */
export const PARTS_FILE = "transcript.parts.json";

/** A part of a big conversation (plain text). */
export const PART_FILE = /^transcript\.\d{3}\.jsonl$/;

/** The newest part of a conversation kept in parts, or null. */
export function lastPartFile(manifestPath: string): string | null {
  try {
    const parts = (JSON.parse(fs.readFileSync(manifestPath, "utf8")) as { parts?: { file?: unknown }[] }).parts ?? [];
    const name = String(parts[parts.length - 1]?.file ?? "");
    return PART_FILE.test(name) ? path.join(path.dirname(manifestPath), name) : null;
  } catch {
    return null;
  }
}

/** A conversation's transcript in the repo, in the order to look for it: in parts, compressed, as it is. */
export const REPO_TRANSCRIPT_NAMES = [PARTS_FILE, "transcript.jsonl.gz", "transcript.jsonl"];

/** Reads a repo transcript, whichever way it is kept (a parts file reads all its parts, joined). */
export function readRepoTranscript(file: string): Buffer {
  if (path.basename(file) === PARTS_FILE) {
    const manifest = JSON.parse(fs.readFileSync(file, "utf8")) as { parts?: { file?: unknown }[] };
    const parts = Array.isArray(manifest.parts) ? manifest.parts : [];
    return Buffer.concat(
      parts.map((p) => {
        const name = String(p?.file ?? "");
        if (!PART_FILE.test(name)) throw new Error(`a part has a name it can't have: ${name}`);
        return fs.readFileSync(path.join(path.dirname(file), name));
      }),
    );
  }
  const buf = fs.readFileSync(file);
  return file.endsWith(".gz") ? zlib.gunzipSync(buf) : buf;
}

/** Not one plain file (compressed, or in parts): reading it means putting all of it together. */
export const isPackedTranscript = (file: string) => file.endsWith(".gz") || path.basename(file) === PARTS_FILE;
