// Keeps the local index in step with the transcripts on disk: this PC's own
// (~/.claude/projects) and every PC's copies in the sync repository. Runs in a
// worker thread; a full scan only re-reads conversations whose files changed.

import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { parseTranscript } from "./parse";
import { tx } from "./db";
import { readLeftOut } from "../left-out";
import { folderForTranscript } from "../resume-folder";
import { PARTS_FILE, REPO_TRANSCRIPT_NAMES, encodeCwd, folderKeyOf, isNameKey, isPackedTranscript, lastPartFile, listRemoteSessions, normaliseRemote, projectIdForCwd, projectLabel, readAllEdits, readRepoTranscript, type Edits, type PersonalEdits, type RemoteSession } from "../sync/repo-read";
import { cleanSent, readPrivate, readSent, sentBy, type PrivateChat } from "../sync/team-read";

export interface IndexerOptions {
  projectsDir: string;
  repoDir: string;
  home: string;
  thisMachine: string;
  /** The sync engine's folder on this PC: its private chats are listed there. */
  syncDir?: string;
  /** Chats on this PC you chose not to bring in (left-out.ts). */
  leftOutFile?: string;
  /** Your own servers and the folders on them (servers/index.ts writes it). */
  serversFile?: string;
}

interface Source {
  path: string;
  id: string;
  kind: "local" | "repo";
  size: number;
  mtimeMs: number;
  meta?: RemoteSession;
}

export interface ScanResult {
  changed: string[];
  removed: string[];
  total: number;
  ms: number;
  /** The projects' names, groups or order changed (on another PC). */
  projects?: boolean;
}

const PROFILE_RE = /^([a-z]:\\users\\[^\\]+)/i;
// A Mac's (or Linux's) home folder: /Users/<name>, /home/<name>.
const POSIX_PROFILE_RE = /^(\/(?:Users|home)\/[^/]+)/;
/** The user folder a working folder is in ("c:\users\alex", "/users/alex"), lowercased: it tells which PC wrote an entry. */
export const profilePrefix = (cwd: string | null | undefined): string | null => {
  if (!cwd) return null;
  const s = String(cwd);
  const posix = s.match(POSIX_PROFILE_RE)?.[1];
  if (posix) return posix.toLowerCase();
  return s.replace(/\//g, "\\").match(PROFILE_RE)?.[1]?.toLowerCase() ?? null;
};

export class Indexer {
  private machines = new Map<string, string>(); // user folder -> PC name
  private keyRemote = new Map<string, string>(); // repo folder key -> project id

  constructor(private db: DatabaseSync, private opts: IndexerOptions) {}

  private longPrefix = new Map<string, string | null>();

  /** Which PC wrote an entry, from its working folder's user folder. */
  machineForCwd = (cwd: string | null | undefined): string | null => {
    const p = profilePrefix(cwd);
    if (!p) return null;
    const hit = this.machines.get(p);
    if (hit) return hit;
    // An 8.3 short name ("C:\Users\ALEXAN~1") exists only on the PC that made it:
    // resolve it here to the long name the other entries use.
    if (!p.includes("~")) return null;
    if (!this.longPrefix.has(p)) {
      let long: string | null = null;
      try {
        long = fs.realpathSync.native(p).toLowerCase();
      } catch {}
      this.longPrefix.set(p, long);
    }
    const long = this.longPrefix.get(p);
    return long ? this.machines.get(long) ?? null : null;
  };

  private learnMachines(remote: RemoteSession[]) {
    const m = new Map<string, string>();
    for (const s of remote) {
      for (const [pc, v] of Object.entries(s.machines || {})) {
        const p = profilePrefix(v?.cwd);
        if (p && !m.has(p)) m.set(p, pc);
      }
    }
    const mine = profilePrefix(this.opts.home);
    if (mine) m.set(mine, this.opts.thisMachine);
    this.machines = m;
    // Each PC's latest upload, as its conversations' meta files record it.
    const lastPush = new Map<string, string>();
    for (const s of remote) {
      for (const [pc, v] of Object.entries(s.machines || {})) {
        if (v?.lastPushAt && (!lastPush.has(pc) || v.lastPushAt > lastPush.get(pc)!)) lastPush.set(pc, v.lastPushAt);
      }
    }
    tx(this.db, () => {
      this.db.exec("DELETE FROM machines");
      const ins = this.db.prepare("INSERT INTO machines (prefix, name) VALUES (?, ?)");
      for (const [p, n] of m) ins.run(p, n);
      this.db.exec("DELETE FROM machine_activity");
      const act = this.db.prepare("INSERT INTO machine_activity (name, last_push_at) VALUES (?, ?)");
      for (const [n, at] of lastPush) act.run(n, at);
    });
    const votes: Record<string, Record<string, number>> = {};
    for (const s of remote) {
      const r = normaliseRemote(s.gitRemote);
      if (!r) continue;
      const v = (votes[s.key] ??= {});
      v[r] = (v[r] || 0) + 1;
    }
    this.keyRemote = new Map(Object.entries(votes).map(([k, v]) => [k, Object.entries(v).sort((a, b) => b[1] - a[1])[0][0]]));
  }

  private localSources(remote: RemoteSession[]): Source[] {
    const out: Source[] = [];
    const left = this.opts.leftOutFile ? readLeftOut(this.opts.leftOutFile) : null;
    // One GitHub has is listed anyway: then with what is new in it here, as the engine uploads it too.
    if (left?.size) for (const s of remote) left.delete(s.sessionId.toLowerCase());
    let dirs: string[] = [];
    try {
      dirs = fs.readdirSync(this.opts.projectsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    } catch {
      return out;
    }
    for (const d of dirs) {
      const dir = path.join(this.opts.projectsDir, d);
      let files: string[] = [];
      try {
        files = fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl"));
      } catch {
        continue;
      }
      for (const f of files) {
        if (left?.has(f.slice(0, -6).toLowerCase())) continue;
        const p = path.join(dir, f);
        try {
          const st = fs.statSync(p);
          out.push({ path: p, id: f.slice(0, -6), kind: "local", size: st.size, mtimeMs: Math.floor(st.mtimeMs) });
        } catch {}
      }
    }
    return out;
  }

  private repoSources(remote: RemoteSession[]): Source[] {
    const out: Source[] = [];
    for (const s of remote) {
      // (In parts first: a single file beside them is an older engine's, and the engine merges it in.)
      for (const name of REPO_TRANSCRIPT_NAMES) {
        const p = path.join(s.dir, name);
        try {
          const st = fs.statSync(p);
          out.push({ path: p, id: s.sessionId, kind: "repo", size: st.size, mtimeMs: Math.floor(st.mtimeMs), meta: s });
          break;
        } catch {}
      }
    }
    return out;
  }

  /** Scans everything; re-reads only what changed. */
  scan({ only }: { only?: Set<string> } = {}): ScanResult {
    const t0 = Date.now();
    const { secret, moved } = this.readPrivateChats();
    // (A private chat is this PC's own: what GitHub may still have of it doesn't count.)
    const remote = listRemoteSessions(this.opts.repoDir).filter((s) => !secret.has(s.sessionId.toLowerCase()));
    this.learnMachines(remote);
    const sources = [...this.localSources(remote), ...this.repoSources(remote)];
    const byId = new Map<string, Source[]>();
    for (const s of sources) {
      const list = byId.get(s.id) ?? [];
      list.push(s);
      byId.set(s.id, list);
    }
    // First: it says which chats are the app's own, and those are kept where a script's would be left out.
    const sorted = this.syncEdits(secret);
    // Once: folders with names like "日本語" shared one project, and each has its own now.
    if (!this.db.prepare("SELECT 1 FROM meta WHERE key = 'named-folders'").get()) {
      this.db.prepare("UPDATE conversations SET sig = '' WHERE project_id = 'folder:_root'").run();
      this.db.prepare("INSERT INTO meta (key, value) VALUES ('named-folders', '1')").run();
    }
    const known = new Map((this.db.prepare("SELECT id, sig FROM conversations").all() as { id: string; sig: string }[]).map((r) => [r.id, r.sig]));
    const changed: string[] = [];
    for (const [id, list] of byId) {
      if (only && !only.has(id)) continue;
      const sig = list.map((s) => `${s.kind}:${s.path}:${s.size}:${s.mtimeMs}${s.meta?.chatImport ? ":import" : ""}`).sort().join("|");
      if (known.get(id) === sig) continue;
      try {
        if (this.reindex(id, list, sig)) changed.push(id);
      } catch (e) {
        console.error(`[indexer] ${id}: ${(e as Error).message}`);
      }
    }
    const removed: string[] = [];
    if (!only) {
      for (const id of known.keys()) {
        if (byId.has(id)) continue;
        this.remove(id);
        removed.push(id);
      }
    }
    const said = new Set([...changed, ...removed]);
    for (const id of new Set([...moved, ...sorted.chats, ...this.syncSenders(remote, secret)])) if (!said.has(id)) changed.push(id);
    return { changed, removed, total: byId.size, ms: Date.now() - t0, projects: sorted.records };
  }

  /** The chats kept private here, and those that became so or stopped since the last look. */
  private readPrivateChats(): { secret: Map<string, PrivateChat>; moved: string[] } {
    const before = this.db.prepare("SELECT conversation_id AS id FROM edits WHERE private = 1").all() as { id: string }[];
    const list = this.opts.syncDir ? readPrivate(this.opts.syncDir) : {};
    // It can't be read just now: the ones known stay private.
    if (!list) return { secret: this.secretBefore.size ? this.secretBefore : new Map(before.map((r) => [r.id.toLowerCase(), {}])), moved: [] };
    const secret = new Map(Object.entries(list).map(([id, c]) => [id.toLowerCase(), c ?? {}]));
    this.secretBefore = secret;
    const was = new Set(before.map((r) => r.id.toLowerCase()));
    return { secret, moved: [...before.filter((r) => !secret.has(r.id.toLowerCase())).map((r) => r.id), ...[...secret.keys()].filter((id) => !was.has(id))] };
  }
  private secretBefore = new Map<string, PrivateChat>();

  /** Who sent what in each chat; only in a workspace that is (or was) a team's. The ids it changed for. */
  private syncSenders(remote: RemoteSession[], secret: Map<string, PrivateChat>): string[] {
    const known = new Map((this.db.prepare("SELECT conversation_id AS id, sig FROM senders").all() as { id: string; sig: string }[]).map((r) => [r.id, r.sig]));
    if (!known.size && !fs.existsSync(path.join(this.opts.repoDir, "_shared", "team.json"))) return [];
    const sigs = new Map((this.db.prepare("SELECT id, sig FROM conversations WHERE item_count >= 0").all() as { id: string; sig: string }[]).map((r) => [r.id, r.sig]));
    const changed: string[] = [];
    const last = this.db.prepare("SELECT json FROM items WHERE conversation_id = ? AND (json LIKE '{\"kind\":\"user\"%' OR json LIKE '{\"kind\":\"command\"%' OR json LIKE '{\"kind\":\"shell\"%') ORDER BY seq DESC LIMIT 1");
    const put = this.db.prepare("INSERT OR REPLACE INTO senders (conversation_id, sig, started_by, sent, machines, uploaded_to, last_by, last_ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
    const rows: { id: string; sig: string; read: () => { startedBy: string | null; sent: Record<string, string[]> }; machines: string[]; to: string | null }[] = [];
    for (const s of remote) {
      const conv = sigs.get(s.sessionId);
      if (conv === undefined) continue;
      const st = fs.statSync(path.join(s.dir, "people.json"), { throwIfNoEntry: false });
      rows.push({ id: s.sessionId, sig: `${conv}|${st ? `${st.size}:${st.mtimeMs}` : "-"}|${s.updatedAt ?? ""}`, read: () => readSent(s.dir), machines: Object.keys(s.machines ?? {}), to: s.lastMessageAt ?? null });
    }
    for (const [id, c] of secret) if (sigs.has(id) && c.people) rows.push({ id, sig: `private|${sigs.get(id)}`, read: () => cleanSent(c.people), machines: [], to: null });
    const now = new Set(rows.map((r) => r.id));
    tx(this.db, () => {
      for (const r of rows) {
        if (known.get(r.id) === r.sig) continue;
        const { startedBy, sent } = r.read();
        const json = (last.get(r.id) as { json: string } | undefined)?.json;
        const item = json ? (JSON.parse(json) as { uuid?: string; ts?: string | null }) : null;
        put.run(r.id, r.sig, startedBy, JSON.stringify(sent), JSON.stringify(r.machines), r.to, sentBy(sent, item?.uuid), item?.ts ?? null);
        changed.push(r.id);
      }
      const drop = this.db.prepare("DELETE FROM senders WHERE conversation_id = ?");
      for (const id of known.keys()) if (!now.has(id)) drop.run(id);
    });
    return changed;
  }

  private lastTimestamp(file: string, gz: boolean): string {
    try {
      if (gz) return ""; // compressed copies are only ever the older kind; prefer the plain copy
      const fd = fs.openSync(file, "r");
      const size = fs.fstatSync(fd).size;
      const len = Math.min(size, 256 * 1024);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, size - len);
      fs.closeSync(fd);
      const all = [...buf.toString("utf8").matchAll(/"timestamp":"([^"]+)"/g)];
      return all.length ? all[all.length - 1][1] : "";
    } catch {
      return "";
    }
  }

  private standInsRead: { at: number; map: Map<string, string> } = { at: -1, map: new Map() };
  /** The stand-in folders of folders on your servers, by the name Claude Code gives their chats' folder. */
  private standIns(): Map<string, string> {
    const file = this.opts.serversFile;
    const at = (file && fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs) || 0;
    if (at !== this.standInsRead.at) {
      const map = new Map<string, string>();
      try {
        if (at) for (const f of (JSON.parse(fs.readFileSync(file!, "utf8")) as { folders?: { dir: string }[] }).folders ?? []) map.set(encodeCwd(f.dir).toLowerCase(), f.dir);
      } catch {
        return map;
      }
      this.standInsRead = { at, map };
    }
    return this.standInsRead.map;
  }

  private reindex(id: string, list: Source[], sig: string): boolean {
    const local = list.filter((s) => s.kind === "local").sort((a, b) => b.size - a.size)[0];
    const repo = list.find((s) => s.kind === "repo");
    // The copy with the newest entry is shown; on a tie, this PC's own copy.
    let primary = local ?? repo!;
    if (local && repo) {
      const lt = this.lastTimestamp(local.path, false);
      // In parts, the newest part is plain text: its last lines say how recent GitHub's copy is.
      const newest = path.basename(repo.path) === PARTS_FILE ? lastPartFile(repo.path) : null;
      const rt = newest ? this.lastTimestamp(newest, false) : this.lastTimestamp(repo.path, isPackedTranscript(repo.path));
      if (rt > lt) primary = repo;
    }
    const buf = primary.kind === "repo" ? readRepoTranscript(primary.path) : fs.readFileSync(primary.path);
    const parsed = parseTranscript(buf, { machineForCwd: this.machineForCwd, sourcePath: primary.path });
    // A chat on one of your servers belongs to the folder it was started in, by where its copy here
    // is: what its lines say (Claude went into a subfolder, or a server says what it likes) never
    // makes it a chat of some folder of this PC.
    const standIn = local ? this.standIns().get(path.basename(path.dirname(local.path)).toLowerCase()) : undefined;
    if (standIn) parsed.info.cwd = standIn;
    else if (local) {
      // A shell step can end in a subfolder, another checkout or even a temporary folder.
      // Use the same folder as resume. Keep the parsed path when there's no local match.
      const session = this.db.prepare("SELECT cwd FROM app_sessions WHERE conversation_id = ?").get(id) as { cwd: string } | undefined;
      parsed.info.cwd = folderForTranscript(local.path, [session?.cwd, parsed.info.cwd]) ?? parsed.info.cwd;
    }
    // Chats started or carried on in the app are shown although they ran through
    // the SDK; the app marks them on this PC and, through _state, on every PC.
    const appOwned = !!this.db.prepare("SELECT 1 FROM app_sessions WHERE conversation_id = ? UNION ALL SELECT 1 FROM edits WHERE conversation_id = ? AND app = 1").get(id, id);
    // A chat the app started stays even before it has a typed prompt (one begun with "!" or a command).
    if ((parsed.info.prompts === 0 && !appOwned) || (parsed.info.headless && !appOwned)) {
      // Command-only sessions and scripted runs stay out of the list, as they stay out of sync.
      this.remove(id);
      this.db.prepare("INSERT OR REPLACE INTO conversations (id, sig, project_id, project_label, title, indexed_at, item_count) VALUES (?, ?, '', '', '', ?, -1)").run(id, sig, new Date().toISOString());
      return false;
    }

    const meta = standIn ? undefined : repo?.meta;
    let projectId: string;
    let folderKey: string | null = meta?.key ?? null;
    if (meta) projectId = meta.projectId;
    else {
      const cwd = parsed.info.cwd;
      if (cwd && fs.existsSync(cwd)) {
        const p = projectIdForCwd(cwd, this.opts.home);
        projectId = p.projectId;
        folderKey = p.folderKey;
      } else {
        const key = cwd ? folderKeyOf(path.basename(cwd)) : "unknown";
        folderKey = key;
        projectId = this.keyRemote.get(key) ?? `folder:${key}`;
      }
    }
    // (Filed under "_root" by an older engine, but its folder has a name.)
    if (folderKey === "_root" && projectId.startsWith("folder:x-")) folderKey = projectId.slice("folder:".length);
    let label = meta && projectId === meta.projectId ? meta.projectLabel : projectLabel(projectId);
    const base = path.basename(parsed.info.cwd ?? "");
    if (!meta && isNameKey(folderKey ?? "") && folderKeyOf(base) === folderKey) label = base;
    if (projectId.startsWith("folder:") && folderKey && this.keyRemote.has(folderKey)) projectId = this.keyRemote.get(folderKey)!;

    const lastPc = parsed.info.lastPc ?? repo?.meta?.lastPushedFrom ?? null;
    const pcs = new Set(parsed.info.pcs);
    for (const pc of Object.keys(repo?.meta?.machines ?? {})) pcs.add(pc);
    const now = new Date().toISOString();

    tx(this.db, () => {
      this.clearContent(id);
      const insItem = this.db.prepare("INSERT INTO items (conversation_id, seq, json) VALUES (?, ?, ?)");
      for (const it of parsed.items) insItem.run(id, it.seq, JSON.stringify(it));
      const insFts = this.db.prepare("INSERT INTO fts (body, conversation_id, seq, role) VALUES (?, ?, ?, ?)");
      const insRow = this.db.prepare("INSERT INTO fts_rows (conversation_id, row) VALUES (?, ?)");
      for (const f of parsed.fts) {
        const r = insFts.run(f.body, id, f.seq, f.role);
        insRow.run(id, Number(r.lastInsertRowid));
      }
      const t = this.db.prepare("INSERT INTO fts_title (title, conversation_id) VALUES (?, ?)").run(parsed.info.title, id);
      insRow.run(id, -Number(t.lastInsertRowid)); // negative: a title row
      this.db
        .prepare(
          `INSERT OR REPLACE INTO conversations
           (id, sig, primary_path, local_path, repo_dir, folder_key, project_id, project_label, title, first_prompt, last_prompt, preview,
            started_at, last_at, prompts, bytes, last_pc, pcs, cwd, git_branch, model, version, context_tokens, peak_context_tokens, local_mtime_ms, item_count, indexed_at, chat_import)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          sig,
          primary.path,
          local?.path ?? null,
          repo?.meta?.dir ?? null,
          folderKey,
          projectId,
          projectId === `folder:${folderKey}` ? label : projectLabel(projectId),
          parsed.info.title,
          parsed.info.firstPrompt,
          parsed.info.lastPrompt,
          parsed.info.preview,
          parsed.info.startedAt,
          parsed.info.lastAt,
          parsed.info.prompts,
          buf.length,
          lastPc,
          JSON.stringify([...pcs]),
          parsed.info.cwd,
          parsed.info.gitBranch,
          parsed.info.model,
          parsed.info.version,
          parsed.info.contextTokens,
          parsed.info.peakContextTokens,
          local?.mtimeMs ?? null,
          parsed.items.length,
          now,
          Number(repo?.meta?.chatImport === true || parsed.info.chatImport === true),
        );
      const delSrc = this.db.prepare("DELETE FROM sources WHERE conversation_id = ?");
      delSrc.run(id);
      const insSrc = this.db.prepare("INSERT OR REPLACE INTO sources (path, conversation_id, kind, size, mtime_ms) VALUES (?, ?, ?, ?, ?)");
      for (const s of list) insSrc.run(s.path, id, s.kind, s.size, s.mtimeMs);
    });
    return true;
  }

  private clearContent(id: string) {
    const rows = this.db.prepare("SELECT row FROM fts_rows WHERE conversation_id = ?").all(id) as { row: number }[];
    const delFts = this.db.prepare("DELETE FROM fts WHERE rowid = ?");
    const delTitle = this.db.prepare("DELETE FROM fts_title WHERE rowid = ?");
    for (const r of rows) (r.row < 0 ? delTitle : delFts).run(Math.abs(r.row));
    this.db.prepare("DELETE FROM fts_rows WHERE conversation_id = ?").run(id);
    this.db.prepare("DELETE FROM items WHERE conversation_id = ?").run(id);
  }

  private remove(id: string) {
    tx(this.db, () => {
      this.clearContent(id);
      this.db.prepare("DELETE FROM conversations WHERE id = ?").run(id);
      this.db.prepare("DELETE FROM sources WHERE conversation_id = ?").run(id);
    });
  }

  /** Every chat's chosen project, and the projects' records, to tell what changed. */
  private projectState() {
    const chats = new Map<string, string>();
    for (const r of this.db.prepare("SELECT conversation_id AS id, project AS p, '' AS who FROM edits WHERE project IS NOT NULL UNION ALL SELECT conversation_id, project, person FROM personal WHERE project IS NOT NULL ORDER BY 1, 3").all() as { id: string; p: string; who: string }[]) chats.set(r.id, `${chats.get(r.id) ?? ""}|${r.who}=${r.p}`);
    return { chats, records: JSON.stringify(this.db.prepare("SELECT person, id, json FROM project_defs ORDER BY person, id").all()) };
  }

  /** Pins, renames, archive, delete and projects from every PC's log. The chats whose project changed, and whether the projects' own records did. */
  syncEdits(secret: Map<string, PrivateChat> = this.readPrivateChats().secret): { chats: string[]; records: boolean } {
    const { edits, personal, projects } = readAllEdits(this.opts.repoDir);
    const before = this.projectState();
    for (const [id, c] of secret) {
      const e = (c.edits ?? {}) as Edits & PersonalEdits;
      edits.set(id, { ...e, deleted: e.deleted === true, pinnedBy: this.opts.thisMachine });
    }
    tx(this.db, () => {
      this.db.exec("DELETE FROM edits");
      this.db.exec("DELETE FROM tag_defs");
      this.db.exec("DELETE FROM personal");
      this.db.exec("DELETE FROM project_defs");
      const insProject = this.db.prepare("INSERT OR REPLACE INTO project_defs (person, id, json) VALUES (?, ?, ?)");
      for (const [at, f] of projects) insProject.run(...(at.split(" ") as [string, string]), JSON.stringify(f));
      // (Kept as text: not in a project is home's id, never chosen is nothing at all.)
      const chosen = (v: string | null | undefined) => (v === undefined ? null : (v ?? "folder:_home"));
      const insOwn = this.db.prepare("INSERT OR REPLACE INTO personal (person, conversation_id, my_pin, follow, project) VALUES (?, ?, ?, ?, ?)");
      const flag = (v: unknown) => (v === undefined || v === null ? null : v === true ? 1 : 0);
      for (const [at, e] of personal) {
        const [person, id] = at.split(" ");
        if (!secret.has(id.toLowerCase())) insOwn.run(person, id, flag(e.myPin), flag(e.follow), chosen(e.project));
      }
      // (A private chat's own pin and follow: whoever this PC belongs to, by the name "me".)
      for (const [id, c] of secret) if (c.edits && ("myPin" in c.edits || "follow" in c.edits)) insOwn.run("me", id, flag(c.edits.myPin), flag(c.edits.follow), null);
      const ins = this.db.prepare("INSERT INTO edits (conversation_id, pinned, title, archived, deleted, app, tags, pinned_by, private, project) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
      const insTag = this.db.prepare("INSERT INTO tag_defs (id, name, color, deleted) VALUES (?, ?, ?, ?)");
      for (const [id, e] of edits) {
        // A tag's own record (its name, colour, deletion), not a conversation's.
        if (e.tagName !== undefined || e.tagColor !== undefined || e.tagDeleted !== undefined) insTag.run(id, e.tagName ?? null, e.tagColor ?? null, e.tagDeleted ? 1 : 0);
        // (Both, should an id ever carry both: a conversation's own edits are never hidden.)
        const hidden = secret.has(id.toLowerCase());
        if (!hidden && e.pinned === undefined && e.title === undefined && e.archived === undefined && e.deleted === undefined && e.app === undefined && e.tags === undefined && e.project === undefined) continue;
        ins.run(id, e.pinned === undefined ? null : e.pinned ? 1 : 0, e.title ?? null, e.archived === undefined ? null : e.archived ? 1 : 0, e.deleted ? 1 : 0, e.app ? 1 : 0, e.tags?.length ? JSON.stringify(e.tags) : null, e.pinnedBy ?? null, hidden ? 1 : null, chosen(e.project));
      }
      // A chat another PC's app marked as its own after this PC left it out:
      // forget the "left out" record so this scan reads it again.
      this.db.exec("DELETE FROM conversations WHERE item_count = -1 AND id IN (SELECT conversation_id FROM edits WHERE app = 1)");
    });
    const after = this.projectState();
    return { chats: [...new Set([...before.chats.keys(), ...after.chats.keys()])].filter((id) => before.chats.get(id) !== after.chats.get(id)), records: before.records !== after.records };
  }

  /** First run: everything already here counts as read, so only later changes show as Updated. */
  markAllSeen() {
    tx(this.db, () => {
      this.db.exec(`INSERT OR IGNORE INTO local_state (conversation_id, seen_at, seen_last_at)
                    SELECT id, strftime('%Y-%m-%dT%H:%M:%fZ','now'), last_at FROM conversations WHERE item_count >= 0`);
    });
  }
}
