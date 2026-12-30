// Everything the window asks of the index. Reads only; all of it runs in well
// under the 100 ms budget because it touches nothing but SQLite.

import type { DatabaseSync } from "node:sqlite";
import { TAG_COLORS, type ConversationDetail, type ConversationRow, type DeviceSummary, type ItemsPage, type ListQuery, type ListResult, type PersonRef, type PersonSummary, type ProjectSummary, type SearchHit, type SearchResult, type SidebarData, type TagColor, type TagInfo, type TranscriptItem } from "../../shared/types";
import { projectLabel, type DeviceRecord, type ProjectFields } from "../sync/repo-read";
import { sentBy, type TeamView } from "../sync/team-read";
import { PC } from "../words";
import { NO_PROJECT, isFolderId, leadsTo, shownPath, type ProjectView } from "../projects";
import path from "node:path";
import fs from "node:fs";

export const LIVE_MS = 2 * 60 * 1000;

interface Row {
  id: string;
  primary_path: string | null;
  local_path: string | null;
  repo_dir: string | null;
  folder_key: string | null;
  project_id: string;
  project_label: string;
  title: string;
  preview: string;
  first_prompt: string | null;
  last_prompt: string | null;
  started_at: string | null;
  last_at: string | null;
  prompts: number;
  bytes: number;
  last_pc: string | null;
  pcs: string;
  cwd: string | null;
  model: string | null;
  context_tokens: number | null;
  local_mtime_ms: number | null;
  item_count: number;
  e_pinned: number | null;
  e_title: string | null;
  e_archived: number | null;
  e_deleted: number | null;
  e_tags: string | null;
  e_pinned_by: string | null;
  e_private: number | null;
  o_my_pin: number | null;
  o_follow: number | null;
  s_started_by: string | null;
  s_machines: string | null;
  s_uploaded_to: string | null;
  s_last_by: string | null;
  s_last_ts: string | null;
  chosen_project: string | null;
  seen_last_at: string | null;
}

/** Edits made in this window that GitHub has not confirmed yet. They win until it does. */
export type PendingEdits = Map<string, { pinned?: boolean; title?: string | null; archived?: boolean; deleted?: boolean; tags?: string[] | null; tagName?: string | null; tagColor?: string | null; tagDeleted?: boolean; follow?: boolean; project?: string }>;

export interface QueryContext {
  thisMachine: string;
  now: number;
  running: Set<string>;
  pending: PendingEdits;
  /** Projects as this PC knows them: added ones, names, and which folders have a row of their own. */
  projects?: ProjectView;
  /** The people of the workspace, when it is a team's. */
  team?: TeamView;
  /** A chat's file as the last download wrote it (its time, ms): that isn't someone using it here. */
  pulledAs?: (id: string) => number | null;
  /** For a phone: private chats aren't there. */
  noPrivate?: boolean;
  /** Without chats brought in from elsewhere and not carried on since: these Claude Code ones too (null: nobody can say which, so none at all). */
  noImports?: string[] | null;
}

/** A folder with no row of its own in the sidebar (Downloads, a temporary one): its chats aren't in a project. */
const noRow = (id: string, ctx: QueryContext) => isFolderId(id) && !ctx.projects?.own.has(id);

// (Whose pins: this PC's person, then what a private chat here has of its own. In a team's
// workspace a project someone chose without a name on it is nobody's.)
const base = (ctx: QueryContext) => `
  SELECT c.*, e.pinned AS e_pinned, e.title AS e_title, e.archived AS e_archived, e.deleted AS e_deleted, e.tags AS e_tags, e.pinned_by AS e_pinned_by, e.private AS e_private,
    COALESCE(mine.my_pin, o.my_pin) AS o_my_pin, COALESCE(mine.follow, o.follow) AS o_follow,
    sn.started_by AS s_started_by, sn.machines AS s_machines, sn.uploaded_to AS s_uploaded_to, sn.last_by AS s_last_by, sn.last_ts AS s_last_ts, s.seen_last_at,
    COALESCE(o.project, ${ctx.team?.on ? "CASE WHEN e.private = 1 THEN e.project END" : "e.project"}) AS chosen_project
  FROM conversations c
  LEFT JOIN edits e ON e.conversation_id = c.id
  LEFT JOIN personal o ON o.person = '${personOf(ctx)}' AND o.conversation_id = c.id
  LEFT JOIN personal mine ON mine.person = 'me' AND mine.conversation_id = c.id
  LEFT JOIN senders sn ON sn.conversation_id = c.id
  LEFT JOIN local_state s ON s.conversation_id = c.id
  WHERE c.item_count >= 0${ctx.noPrivate ? " AND e.private IS NULL" : ""}${ctx.noImports === undefined ? "" : !ctx.noImports ? " AND 0" : ` AND NOT c.chat_import AND lower(c.id) NOT IN (${ctx.noImports.filter((x) => /^[0-9a-f-]{36}$/i.test(x)).map((x) => `'${x.toLowerCase()}'`).join(",")})`}`;
/** (Goes into the query as it is: an id, or nothing.) */
const personOf = (ctx: QueryContext) => (/^[0-9a-f-]{36}$/i.test(ctx.team?.me ?? "") ? ctx.team!.me! : "");

/** Your own pin; one from before pins were each person's counts as yours when your PC (or nobody's yet) made it. */
function pinnedFor(r: { e_pinned: number | null; e_pinned_by: string | null; o_my_pin: number | null }, team: TeamView | undefined): boolean {
  // (Not a team's: one list, as it always was.)
  if (!team?.me || !team.on) return r.e_pinned === 1;
  if (r.o_my_pin !== null) return r.o_my_pin === 1;
  if (r.e_pinned !== 1) return false;
  const owner = r.e_pinned_by ? team.owners.get(r.e_pinned_by.toLowerCase()) : undefined;
  return owner === undefined || owner === team.me;
}

export const personRef = (team: TeamView, id: string | null | undefined): PersonRef | null => {
  const p = id ? team.people.get(id) : undefined;
  return p ? { ...p, me: p.id === team.me } : null;
};
const machinesOf = (json: string | null): string[] => {
  try {
    const v = JSON.parse(json ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};
const ownerOf = (team: TeamView, pc: string | null | undefined) => (pc ? (team.owners.get(pc.toLowerCase()) ?? null) : null);

/** The PC something came from, by the folder it ran in, unless that names a PC of someone other than its sender: then theirs. */
function pcOf(team: TeamView, by: string | null | undefined, pc: string | null, machines: string | null): string | null {
  const owner = ownerOf(team, pc);
  if (!by || !owner || owner === by) return pc;
  return machinesOf(machines).filter((m) => ownerOf(team, m) === by).at(-1) ?? null;
}

/** Who started a chat: what its first upload says, else whose PC uploaded it first. One that never went up is yours. */
function starterOf(r: Row, team: TeamView): string | null {
  if (r.s_started_by && team.people.has(r.s_started_by)) return r.s_started_by;
  if (r.e_private || !r.repo_dir) return team.me;
  return ownerOf(team, machinesOf(r.s_machines)[0]);
}

/** Who sent a message people.json doesn't say (`known`: what it says). */
function senderOf(known: string | null, ts: string | null | undefined, pc: string | null, r: Pick<Row, "repo_dir" | "e_private" | "s_machines" | "s_uploaded_to">, team: TeamView): string | null {
  if (known) return known;
  // Not on GitHub yet: only you can have sent it from here.
  if (r.e_private || !r.repo_dir || (r.s_uploaded_to && ts && ts > r.s_uploaded_to)) return team.me;
  const owners = new Set(machinesOf(r.s_machines).map((m) => ownerOf(team, m)));
  if (owners.size === 1) return [...owners][0];
  return ownerOf(team, pc);
}

/** A chat's project: the one you chose for it, else the one of the folder it ran in; or the one that was combined with. */
function projectOf(r: Pick<Row, "id" | "project_id" | "project_label" | "chosen_project">, ctx: QueryContext): { id: string; label: string; chosen: boolean } {
  const chosen = ctx.pending.get(r.id)?.project ?? r.chosen_project;
  const id = leadsTo(chosen || r.project_id, ctx.projects?.records);
  const label = id === NO_PROJECT ? projectLabel(id) : (ctx.projects?.labels[id] ?? (id === r.project_id ? r.project_label : projectLabel(id)));
  return { id, label, chosen: !!chosen || id !== r.project_id };
}

function toRow(r: Row, ctx: QueryContext): ConversationRow {
  const p = ctx.pending.get(r.id) ?? {};
  const team = ctx.team;
  const pinned = p.pinned ?? pinnedFor(r, team);
  const archived = p.archived ?? r.e_archived === 1;
  const title = (p.title !== undefined ? p.title : r.e_title) || r.title;
  let tags: string[] = [];
  if (p.tags !== undefined) tags = p.tags ?? [];
  else if (r.e_tags) {
    try {
      const v = JSON.parse(r.e_tags);
      if (Array.isArray(v)) tags = v.filter((x): x is string => typeof x === "string");
    } catch {}
  }
  const live = !!r.local_mtime_ms && ctx.now - r.local_mtime_ms < LIVE_MS && ctx.pulledAs?.(r.id) !== r.local_mtime_ms;
  const starter = team?.on && team.me ? starterOf(r, team) : null;
  // (Two people whose PCs have the same user folder: the last message says whose PC it was.)
  const lastPc = team?.active ? pcOf(team, r.s_last_by, r.last_pc, r.s_machines) : r.last_pc;
  const followed = p.follow ?? r.o_follow === 1;
  let elsewhere = !!lastPc && lastPc !== ctx.thisMachine;
  if (team?.active) {
    // In a team: only your own chats and those you follow, for what someone else (or another PC of yours) did.
    const by = r.s_last_ts ? senderOf(r.s_last_by, r.s_last_ts, lastPc, r, team) : null;
    elsewhere = (starter === team.me || followed) && (elsewhere || (!!by && by !== team.me));
  }
  const updated = elsewhere && !!r.last_at && (!r.seen_last_at || r.last_at > r.seen_last_at);
  let pcs: string[] = [];
  try {
    pcs = JSON.parse(r.pcs);
  } catch {}
  // (A chat on one of your servers is that server's, whichever PC asked.)
  const server = ctx.projects?.servers?.[r.project_id]?.server;
  const its = projectOf(r, ctx);
  const loose = noRow(its.id, ctx);
  const project = loose ? { id: NO_PROJECT, label: projectLabel(NO_PROJECT) } : its;
  return {
    id: r.id,
    title,
    preview: r.preview || r.last_prompt || r.first_prompt || "",
    projectId: project.id,
    projectLabel: project.label,
    folderLabel: loose ? its.label : !its.chosen && r.folder_key && r.folder_key !== r.project_label && !r.folder_key.startsWith("_") ? r.folder_key : null,
    lastAt: r.last_at,
    startedAt: r.started_at,
    lastPc: server ?? lastPc,
    ...(server ? { server } : {}),
    ...(r.e_private ? { private: true } : {}),
    ...(team?.on && !r.e_private && starter && starter === team.me ? { canHide: true } : {}),
    ...(team?.active ? { starter: personRef(team, starter), followed } : {}),
    pcs,
    prompts: r.prompts,
    bytes: r.bytes,
    pinned,
    archived,
    tags,
    updated,
    live,
    runningHere: ctx.running.has(r.id),
    onThisPc: !!r.local_path,
    cwd: r.cwd,
    model: r.model,
  };
}

function allRows(db: DatabaseSync, ctx: QueryContext): ConversationRow[] {
  const rows = db.prepare(`${base(ctx)} ORDER BY c.last_at DESC`).all() as unknown as Row[];
  return rows.filter((r) => !(ctx.pending.get(r.id)?.deleted ?? r.e_deleted === 1)).map((r) => toRow(r, ctx));
}

export function listConversations(db: DatabaseSync, q: ListQuery, ctx: QueryContext): ListResult {
  let rows = allRows(db, ctx);
  const scope = q.scope;
  if (scope.kind === "archived") rows = rows.filter((r) => r.archived);
  else {
    rows = rows.filter((r) => !r.archived);
    if (scope.kind === "pinned") rows = rows.filter((r) => r.pinned);
    else if (scope.kind === "project") {
      rows = rows.filter((r) => r.projectId === scope.id);
    } else if (scope.kind === "device") rows = rows.filter((r) => r.lastPc === scope.name || (!r.lastPc && scope.name === ctx.thisMachine));
    else if (scope.kind === "tag") rows = rows.filter((r) => r.tags.includes(scope.id));
    else if (scope.kind === "person") rows = rows.filter((r) => r.starter?.id === scope.id);
  }
  const counts = { all: rows.length, updated: rows.filter((r) => r.updated).length, live: rows.filter((r) => r.live || r.runningHere).length };
  if (q.filter === "updated") rows = rows.filter((r) => r.updated);
  else if (q.filter === "live") rows = rows.filter((r) => r.live || r.runningHere);
  return { rows, counts };
}

/** Where a project is, in words. */
function whereabouts(folder: string | null): { where: string; path: string | null } {
  if (!folder) return { where: `Not on this ${PC}`, path: null };
  const at = shownPath(folder);
  return { where: fs.existsSync(folder) ? at : `Its folder is gone: ${at}`, path: at };
}

export function sidebarData(db: DatabaseSync, ctx: QueryContext, devices: DeviceRecord[], folders: Record<string, string>): SidebarData {
  const rows = allRows(db, ctx);
  const visible = rows.filter((r) => !r.archived);
  const byProject = new Map<string, { label: string; count: number }>();
  for (const r of visible) {
    const p = byProject.get(r.projectId) ?? { label: r.projectLabel, count: 0 };
    p.count++;
    byProject.set(r.projectId, p);
  }
  const local = new Set(rows.filter((r) => r.onThisPc).map((r) => r.projectId));
  const projects: ProjectSummary[] = [];
  // Those added here show before their first chat (Figma A5).
  const added = ctx.projects?.added ?? [];
  for (const id of added) if (!byProject.has(id)) byProject.set(id, { label: ctx.projects?.labels[id] ?? projectLabel(id), count: 0 });
  // Which ones were combined with each.
  const joined = new Map<string, { id: string; label: string }[]>();
  for (const r of ctx.projects?.records?.values() ?? []) if (r.into && r.into !== NO_PROJECT) joined.set(r.into, [...(joined.get(r.into) ?? []), { id: r.id, label: ctx.projects?.labels[r.id] ?? projectLabel(r.id) }]);
  for (const [id, p] of byProject) {
    if (id === NO_PROJECT) continue;
    const s = ctx.projects?.servers?.[id];
    const shared = ctx.projects?.records?.get(id);
    const at: Pick<ProjectSummary, "where" | "path" | "server"> = s ? { where: `${s.shown} on ${s.server}${s.gone ? " (no longer in Pigeon)" : ""}`, path: null, server: { id: s.id, name: s.server, gone: s.gone } } : whereabouts(folders[id] ?? null);
    const combined = joined.get(id);
    projects.push({ id, label: p.label, ...(combined ? { combined } : {}), kind: isFolderId(id) ? "folder" : "repo", count: p.count, folder: folders[id] ?? null, onThisPc: local.has(id), added: added.includes(id), group: shared?.group ?? null, away: !s && !(folders[id] && fs.existsSync(folders[id])), canDownload: !isFolderId(id) || !!shared?.repo || !!ctx.projects?.saved?.has(id), ...at });
  }
  // As you put them, on every PC. Those nobody has put anywhere yet come after: the newest one with
  // no chats first (you've just made it), then the busiest.
  const place = (p: ProjectSummary) => ctx.projects?.records?.get(p.id)?.order ?? Infinity;
  projects.sort((a, b) => (place(a) === place(b) ? 0 : place(a) - place(b)) || Number(!b.count) - Number(!a.count) || (!a.count ? added.indexOf(a.id) - added.indexOf(b.id) : b.count - a.count) || a.label.localeCompare(b.label));
  // Those in a group sit together, where the group's first one is, under the ones in no group.
  const groups = [...new Set(projects.map((p) => p.group))].sort((a, b) => Number(!!a) - Number(!!b));
  projects.splice(0, projects.length, ...groups.flatMap((g) => projects.filter((p) => p.group === g)));
  const home = byProject.get(NO_PROJECT);
  if (home) projects.push({ id: NO_PROJECT, label: projectLabel(NO_PROJECT), kind: "home", count: home.count, folder: folders[NO_PROJECT] ?? null, added: added.includes(NO_PROJECT), where: null, path: null, group: null });
  return {
    total: visible.length,
    pinned: visible.filter((r) => r.pinned).length,
    archived: rows.filter((r) => r.archived).length,
    projects,
    otherFolders: { count: 0, ids: [] },
    devices: deviceSummaries(db, ctx, devices, rows),
    tags: tagList(db, ctx, visible),
    pcCount: 0,
    ...(ctx.team?.active ? { people: peopleSummaries(ctx.team, visible, devices) } : {}),
  };
}

/** Everyone in the workspace, you first, with their PCs and how many chats they started. */
export function peopleSummaries(team: TeamView, rows: ConversationRow[], devices: DeviceRecord[]): PersonSummary[] {
  return [...team.people.values()]
    .map((p) => ({
      ...p,
      me: p.id === team.me,
      pcs: devices.filter((d) => team.owners.get(d.name.toLowerCase()) === p.id).map((d) => d.name),
      count: rows.filter((r) => r.starter?.id === p.id).length,
    }))
    .sort((a, b) => Number(b.me) - Number(a.me) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

/** Everything Settings > People counts with (also while names don't show yet). */
export const teamPeople = (db: DatabaseSync, ctx: QueryContext, devices: DeviceRecord[]): PersonSummary[] =>
  !ctx.team ? [] : peopleSummaries(ctx.team, ctx.team.active ? allRows(db, ctx).filter((r) => !r.archived) : [], devices);

/** A tag with no colour of its own gets one from its id, so every PC shows the same. */
export function fallbackColor(id: string): TagColor {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TAG_COLORS[h % TAG_COLORS.length];
}

/** Every tag that isn't deleted, by name, with how many of `rows` have it. Edits not yet read back from GitHub count. */
export function tagList(db: DatabaseSync, ctx: QueryContext, rows: ConversationRow[]): TagInfo[] {
  const defs = new Map<string, { name: string | null; color: string | null; deleted: boolean }>();
  for (const d of db.prepare("SELECT id, name, color, deleted FROM tag_defs").all() as { id: string; name: string | null; color: string | null; deleted: number }[]) {
    defs.set(d.id, { name: d.name, color: d.color, deleted: d.deleted === 1 });
  }
  for (const [id, p] of ctx.pending) {
    if (p.tagName === undefined && p.tagColor === undefined && p.tagDeleted === undefined) continue;
    const d = defs.get(id) ?? { name: null, color: null, deleted: false };
    if (p.tagName !== undefined) d.name = p.tagName;
    if (p.tagColor !== undefined) d.color = p.tagColor;
    if (p.tagDeleted !== undefined) d.deleted = p.tagDeleted;
    defs.set(id, d);
  }
  const counts = new Map<string, number>();
  for (const r of rows) for (const t of r.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
  const out: TagInfo[] = [];
  for (const [id, d] of defs) {
    if (d.deleted || !d.name) continue;
    const color = (TAG_COLORS as readonly string[]).includes(d.color ?? "") ? (d.color as TagColor) : fallbackColor(id);
    out.push({ id, name: d.name, color, count: counts.get(id) ?? 0 });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

export function deviceSummaries(db: DatabaseSync, ctx: QueryContext, devices: DeviceRecord[], rows?: ConversationRow[]): DeviceSummary[] {
  const names = new Set<string>([ctx.thisMachine]);
  for (const m of db.prepare("SELECT name FROM machines").all() as { name: string }[]) names.add(m.name);
  const pushed = new Map((db.prepare("SELECT name, last_push_at FROM machine_activity").all() as { name: string; last_push_at: string }[]).map((r) => [r.name, r.last_push_at]));
  for (const n of pushed.keys()) names.add(n);
  for (const d of devices) names.add(d.name);
  const list = rows ?? allRows(db, ctx);
  const lastSeen = new Map<string, string>();
  for (const r of list) {
    if (!r.lastPc || !r.lastAt) continue;
    if (!lastSeen.has(r.lastPc) || r.lastAt > lastSeen.get(r.lastPc)!) lastSeen.set(r.lastPc, r.lastAt);
  }
  const seenOf = (name: string) => {
    const d = devices.find((x) => x.name === name);
    return [d?.lastSeenAt, d?.lastPushAt, pushed.get(name), lastSeen.get(name)].filter(Boolean).sort().pop() ?? null;
  };
  // This PC first, then the PC seen most recently.
  return [...names]
    .sort((a, b) => (a === ctx.thisMachine ? -1 : b === ctx.thisMachine ? 1 : String(seenOf(b) ?? "").localeCompare(String(seenOf(a) ?? "")) || a.localeCompare(b)))
    .map((name) => {
      const d = devices.find((x) => x.name === name);
      const seen = seenOf(name);
      const status: DeviceSummary["status"] = name === ctx.thisMachine ? "current" : d && (d.engine ?? 0) >= 3 ? "current" : "old-sync";
      return {
        name,
        isThisPc: name === ctx.thisMachine,
        lastSeenAt: seen,
        engine: d?.engine ?? null,
        app: d?.app ?? null,
        claudeCode: d?.claudeCode ?? null,
        status,
        color: "graphite" as const,
        glyph: /laptop|book|surface/i.test(name) ? ("laptop" as const) : ("monitor" as const),
      };
    });
}

export function conversationDetail(db: DatabaseSync, id: string, ctx: QueryContext, folders: Record<string, string>): ConversationDetail | null {
  const r = db.prepare(`${base(ctx)} AND c.id = ?`).get(id) as unknown as Row | undefined;
  if (!r) return null;
  const row = toRow(r, ctx);
  const where = row.server ? row.projectLabel : (row.folderLabel ?? row.projectLabel);
  const notMine = !!row.starter && !row.starter.me;
  const who = row.private ? `Private  ·  only on this ${PC}` : notMine ? `Started by ${row.starter!.name}` : row.server ? row.server : row.runningHere || (row.live && row.lastPc === ctx.thisMachine) ? `Live on this ${PC}` : `Last on ${row.lastPc === ctx.thisMachine ? `this ${PC}` : row.lastPc ?? "another PC"}`;
  const subtitle = [who, where, `${row.prompts} prompt${row.prompts === 1 ? "" : "s"}`].join("  ·  ");
  // (Where it runs is its own folder's, whatever project you put it in; that one's when this PC has no other.)
  const folder = folders[r.project_id] ?? (r.cwd && r.local_path ? r.cwd : null) ?? (row.projectId === NO_PROJECT ? null : folders[row.projectId]) ?? null;
  const recentElsewhere = !row.server && row.lastPc && row.lastPc !== ctx.thisMachine && row.lastAt && ctx.now - Date.parse(row.lastAt) < LIVE_MS ? { pc: row.lastPc, at: row.lastAt } : null;
  return {
    row,
    subtitle,
    totalItems: r.item_count,
    partial: false,
    bytes: r.bytes,
    folder,
    canContinue: !!folder,
    runsIn: r.project_id,
    alsoOpenOn: recentElsewhere,
    contextPercent: contextPercent(db, r),
    ...(notMine && !repliedIn(db, r, ctx.team!) ? { theirs: true } : {}),
  };
}

/**
 * "38% of context used" for a conversation that isn't running: the tokens in
 * context at its last reply, over the model's window. The window is only ever
 * inferred from evidence: a model seen above 200,000 tokens has the 1M window;
 * Haiku has 200,000. Otherwise nothing is shown rather than a guess.
 */
function contextPercent(db: DatabaseSync, r: Row): number | null {
  if (!r.context_tokens || !r.model) return null;
  const peak = (db.prepare("SELECT MAX(peak_context_tokens) AS p FROM conversations WHERE model = ?").get(r.model) as { p: number | null }).p ?? 0;
  const window = peak > 200_000 && peak <= 1_000_000 ? 1_000_000 : /haiku/i.test(r.model) ? 200_000 : null;
  if (!window) return null;
  return Math.max(1, Math.min(100, Math.round((r.context_tokens / window) * 100)));
}

type WrittenItem = Extract<TranscriptItem, { kind: "user" | "command" | "shell" }>;
const isWritten = (it: TranscriptItem): it is WrittenItem => it.kind === "user" || it.kind === "command" || it.kind === "shell";
const sentIn = (db: DatabaseSync, id: string): Record<string, string[]> => {
  try {
    return JSON.parse((db.prepare("SELECT sent FROM senders WHERE conversation_id = ?").get(id) as { sent?: string } | undefined)?.sent ?? "{}");
  } catch {
    return {};
  }
};

/** Whether something in someone else's chat is from you. */
function repliedIn(db: DatabaseSync, r: Row, team: TeamView): boolean {
  const sent = sentIn(db, r.id);
  if (team.me && sent[team.me]?.length) return true;
  const newest = db.prepare("SELECT json FROM items WHERE conversation_id = ? ORDER BY seq DESC LIMIT 400").all(r.id) as { json: string }[];
  return newest.map((x) => JSON.parse(x.json) as TranscriptItem).some((it) => isWritten(it) && senderOf(sentBy(sent, it.uuid), it.ts, it.pc, r, team) === team.me);
}

/** Who sent a message that came here with a copy of another chat; nobody, when that isn't known. */
function copiedBy(db: DatabaseSync, from: { chat: string; uuid: string }, team: TeamView): string | null {
  const who = sentBy(sentIn(db, from.chat), from.uuid);
  if (who) return who;
  // (Copied from a chat that never went up: yours.)
  const orig = db.prepare("SELECT repo_dir FROM conversations WHERE id = ?").get(from.chat) as { repo_dir: string | null } | undefined;
  return orig && !orig.repo_dir ? team.me : null;
}

/** Puts who sent it on each message, in a team of more than one. */
function signed(db: DatabaseSync, id: string, items: TranscriptItem[], ctx: QueryContext | undefined): TranscriptItem[] {
  const team = ctx?.team;
  if (!ctx || !team?.active || !items.some(isWritten)) return items;
  const r = db.prepare(`${base(ctx)} AND c.id = ?`).get(id) as unknown as Row | undefined;
  if (!r) return items;
  const sent = sentIn(db, id);
  let turn: string | null = null; // whose message the replies after it answer
  return items.map((it) => {
    if (!isWritten(it)) return "pc" in it && turn ? ({ ...it, pc: pcOf(team, turn, it.pc ?? null, r.s_machines) } as TranscriptItem) : it;
    const known = sentBy(sent, it.uuid);
    turn = !known && it.from ? copiedBy(db, it.from, team) : senderOf(known, it.ts, it.pc, r, team);
    const by = personRef(team, turn);
    return by ? ({ ...it, by, pc: pcOf(team, turn, it.pc, r.s_machines) } as TranscriptItem) : it;
  });
}

export function itemsPage(db: DatabaseSync, id: string, beforeSeq: number | null, limit: number, ctx?: QueryContext): ItemsPage {
  if (ctx?.noPrivate && isPrivateChat(db, id)) return { items: [], firstSeq: 0, total: 0 };
  const total = (db.prepare("SELECT COUNT(*) AS n FROM items WHERE conversation_id = ?").get(id) as { n: number }).n;
  const rows = (beforeSeq == null
    ? db.prepare("SELECT json FROM items WHERE conversation_id = ? ORDER BY seq DESC LIMIT ?").all(id, limit)
    : db.prepare("SELECT json FROM items WHERE conversation_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?").all(id, beforeSeq, limit)) as { json: string }[];
  const items = signed(db, id, rows.map((r) => JSON.parse(r.json) as TranscriptItem).reverse(), ctx);
  return { items, firstSeq: items.length ? items[0].seq : 0, total };
}

/** Whether anyone but you has written in it, or started it. */
export function sharedWithOthers(db: DatabaseSync, id: string, team: TeamView): boolean {
  const r = db.prepare("SELECT started_by, sent, machines FROM senders WHERE conversation_id = ?").get(id) as { started_by: string | null; sent: string; machines: string } | undefined;
  if (!r) return false;
  if (r.started_by && r.started_by !== team.me) return true;
  if (Object.keys(sentIn(db, id)).some((who) => who !== team.me)) return true;
  return machinesOf(r.machines).some((m) => ownerOf(team, m) !== team.me);
}

/** Kept on this PC only. */
export const isPrivateChat = (db: DatabaseSync, id: string) => !!db.prepare("SELECT 1 FROM edits WHERE conversation_id = ? AND private = 1").get(id);

export function markSeen(db: DatabaseSync, id: string) {
  const r = db.prepare("SELECT last_at FROM conversations WHERE id = ?").get(id) as { last_at?: string } | undefined;
  db.prepare("INSERT OR REPLACE INTO local_state (conversation_id, seen_at, seen_last_at) VALUES (?, ?, ?)").run(id, new Date().toISOString(), r?.last_at ?? null);
}

// ------------------------------------------------------------------ search

/** User text to an FTS5 query: every word must appear, each as a prefix. */
export function ftsQuery(text: string): string | null {
  const words = text
    .normalize("NFKC")
    .split(/[^\p{L}\p{N}_]+/u)
    .filter((w) => w.length > 0)
    .slice(0, 8);
  if (!words.length) return null;
  return words.map((w) => `"${w.replace(/"/g, '""')}"*`).join(" ");
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

export function search(db: DatabaseSync, text: string, ctx: QueryContext, { includeTools = false, limit = 20, suggest = true } = {}): SearchResult {
  const t0 = performance.now();
  const q = ftsQuery(text);
  const rows = allRows(db, ctx);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const hits: SearchHit[] = [];
  const seen = new Set<string>();
  if (q) {
    try {
      const titleHits = db.prepare("SELECT conversation_id AS id, bm25(fts_title) AS score FROM fts_title WHERE fts_title MATCH ? ORDER BY score LIMIT 50").all(q) as { id: string }[];
      for (const h of titleHits) {
        const r = byId.get(h.id);
        if (!r || seen.has(h.id)) continue;
        seen.add(h.id);
        hits.push({ id: r.id, title: r.title, projectLabel: r.projectLabel, lastPc: r.lastPc, starter: r.starter, lastAt: r.lastAt, snippet: null, field: "title" });
      }
    } catch {}
    try {
      const roles = includeTools ? "('prompt','reply','tool')" : "('prompt','reply')";
      const bodyHits = db
        .prepare(`SELECT conversation_id AS id, role, snippet(fts, 0, char(1), char(2), '…', 10) AS snip, bm25(fts) AS score FROM fts WHERE fts MATCH ? AND role IN ${roles} ORDER BY score LIMIT 400`)
        .all(q) as { id: string; role: string; snip: string }[];
      for (const h of bodyHits) {
        const r = byId.get(h.id);
        if (!r) continue;
        if (seen.has(h.id)) {
          const existing = hits.find((x) => x.id === h.id);
          if (existing && !existing.snippet && existing.field === "title") continue;
          continue;
        }
        seen.add(h.id);
        hits.push({ id: r.id, title: r.title, projectLabel: r.projectLabel, lastPc: r.lastPc, starter: r.starter, lastAt: r.lastAt, snippet: h.snip.replace(/\s+/g, " "), field: h.role === "prompt" ? "prompt" : h.role === "tool" ? "tool" : "reply" });
      }
    } catch {}
  }
  // Titles first; then the rest by how recent they are.
  const titleFirst = hits.filter((h) => h.field === "title");
  const rest = hits.filter((h) => h.field !== "title").sort((a, b) => String(b.lastAt).localeCompare(String(a.lastAt)));
  const out = [...titleFirst, ...rest].slice(0, limit);

  let suggestion: SearchResult["suggestion"] = null;
  if (!out.length && q && suggest) {
    const word = text.trim().toLowerCase().split(/\s+/).pop() ?? "";
    if (word.length >= 3) {
      const candidates = db.prepare("SELECT term, doc FROM fts_vocab WHERE term >= ? AND term < ? AND length(term) BETWEEN ? AND ?").all(word[0], String.fromCharCode(word.charCodeAt(0) + 1), word.length - 2, word.length + 2) as { term: string; doc: number }[];
      let best: { term: string; doc: number; d: number } | null = null;
      for (const c of candidates) {
        const d = levenshtein(word, c.term);
        if (d === 0 || d > 2) continue;
        if (!best || d < best.d || (d === best.d && c.doc > best.doc)) best = { term: c.term, doc: c.doc, d };
      }
      if (best) {
        // (A suggestion is tried once: one that finds nothing either doesn't suggest another.)
        const again = search(db, best.term, ctx, { includeTools, limit: 200, suggest: false });
        if (again.hits.length) suggestion = { text: best.term, count: again.hits.length };
      }
    }
  }
  const pcs = new Set(rows.flatMap((r) => (r.lastPc ? [r.lastPc] : [])));
  return { query: text, hits: out, suggestion, searchedConversations: rows.length, pcCount: pcs.size, tookMs: Math.round(performance.now() - t0) };
}

/** Where words were said: the message itself, not only its chat. */
export interface Passage {
  id: string;
  seq: number;
  who: "prompt" | "reply";
  /** The words around the match. */
  text: string;
}
/** The messages in which all the words are, the best match first. `chat`: only in this one. */
export function passages(db: DatabaseSync, text: string, ctx: QueryContext, { chat = null, limit = 20, hidden = () => false }: { chat?: string | null; limit?: number; hidden?: (id: string) => boolean } = {}): Passage[] {
  const q = ftsQuery(text);
  if (!q) return [];
  const known = new Set(allRows(db, ctx).map((r) => r.id));
  const rows = db
    .prepare(`SELECT conversation_id AS id, seq, role AS who, snippet(fts, 0, '', '', '…', 40) AS text FROM fts WHERE fts MATCH ? AND role IN ('prompt','reply')${chat ? " AND conversation_id = ?" : ""} ORDER BY bm25(fts) LIMIT 400`)
    .all(...(chat ? [q, chat] : [q])) as unknown as Passage[];
  return rows
    .filter((r) => known.has(r.id) && !hidden(r.id))
    .slice(0, limit)
    .map((r) => ({ ...r, seq: Number(r.seq), text: r.text.replace(/\s+/g, " ").trim() }));
}

/**
 * A chat link's chat: its title and its latest items, in order; null when it isn't here or
 * was deleted. At most `limit` items, so a huge chat can't hold up a send.
 */
export function chatForRef(db: DatabaseSync, id: string, ctx: QueryContext, limit = 4000): { title: string; items: TranscriptItem[]; cut: boolean } | null {
  const r = db.prepare(`${base(ctx)} AND c.id = ?`).get(id) as unknown as Row | undefined;
  if (!r || (ctx.pending.get(id)?.deleted ?? r.e_deleted === 1)) return null;
  const rows = db.prepare("SELECT json FROM items WHERE conversation_id = ? ORDER BY seq DESC LIMIT ?").all(id, limit + 1) as { json: string }[];
  const cut = rows.length > limit;
  const items = rows.slice(0, limit).reverse().map((x) => JSON.parse(x.json) as TranscriptItem);
  return { title: toRow(r, ctx).title, items, cut };
}

/** What others in the workspace can see of the projects. */
export interface OpenProjects {
  /** Those with a chat that has gone up, archived ones too. */
  projects: ReadonlySet<string>;
  /** The chats whose own project can be handed to the engine: gone up, or private (it keeps those on this PC). */
  chats: ReadonlySet<string>;
}
/** `hidden`: kept private on this PC, also one the index hasn't heard about yet. */
export function openProjects(db: DatabaseSync, ctx: QueryContext, hidden: (id: string) => boolean = () => false): OpenProjects {
  const [projects, chats] = [new Set<string>(), new Set<string>()];
  for (const r of db.prepare(base({ ...ctx, noPrivate: false })).all() as unknown as Row[]) {
    const secret = r.e_private === 1 || hidden(r.id);
    if (!secret && !r.repo_dir) continue;
    chats.add(r.id);
    if (!secret && !(ctx.pending.get(r.id)?.deleted ?? r.e_deleted === 1)) for (const id of [ctx.pending.get(r.id)?.project || r.chosen_project || r.project_id, projectOf(r, ctx).id]) projects.add(id);
  }
  return { projects, chats };
}

/** What the index holds for an id's edits (a conversation's, or a tag's), as the overlay keeps them. */
const stmts = new WeakMap<DatabaseSync, { edit: ReturnType<DatabaseSync["prepare"]>; tag: ReturnType<DatabaseSync["prepare"]>; own: ReturnType<DatabaseSync["prepare"]>; project: ReturnType<DatabaseSync["prepare"]>; chosen: ReturnType<DatabaseSync["prepare"]> }>();

/** Whose project records count here: yours in a team's workspace, in any other the one list (which names nobody: see readAllEdits). */
const projectsOf = (team: TeamView | undefined): [string, string] => [team?.on ? "-" : "", team?.me ?? "-"];

/** Every project's record as it's saved. */
export function storedProjects(db: DatabaseSync, team?: TeamView): Map<string, ProjectFields> {
  const out = new Map<string, ProjectFields>();
  for (const r of db.prepare("SELECT id, json FROM project_defs WHERE person IN (?, ?) ORDER BY person").all(...projectsOf(team)) as { id: string; json: string }[]) out.set(r.id, { ...out.get(r.id), ...(JSON.parse(r.json) as ProjectFields) });
  return out;
}

export function storedEdits(db: DatabaseSync, id: string, team?: TeamView): Record<string, string | number | boolean | string[] | null | undefined> {
  let q = stmts.get(db);
  if (!q) {
    q = { edit: db.prepare("SELECT pinned, pinned_by, title, archived, deleted, tags, project, private FROM edits WHERE conversation_id = ?"), own: db.prepare("SELECT my_pin, follow FROM personal WHERE person IN (?, 'me') AND conversation_id = ? ORDER BY person = 'me' DESC LIMIT 1"), tag: db.prepare("SELECT name, color, deleted FROM tag_defs WHERE id = ?"), project: db.prepare("SELECT p.json FROM project_defs p WHERE p.person IN (?, ?) AND p.id = ? ORDER BY p.person"), chosen: db.prepare("SELECT project FROM personal WHERE person = ? AND conversation_id = ?") };
    stmts.set(db, q);
  }
  const e = q.edit.get(id) as { pinned: number | null; pinned_by: string | null; title: string | null; archived: number | null; deleted: number | null; tags: string | null; project: string | null; private: number | null } | undefined;
  const t = q.tag.get(id) as { name: string | null; color: string | null; deleted: number } | undefined;
  const chosen = q.chosen.get(team?.me ?? "", id) as { project: string | null } | undefined;
  const record = Object.assign({}, ...(q.project.all(...projectsOf(team), id) as { json: string }[]).map((r) => JSON.parse(r.json))) as ProjectFields;
  const own = q.own.get(team?.me ?? "", id) as { my_pin: number | null; follow: number | null } | undefined;
  let tags: string[] | null = null;
  try {
    tags = e?.tags ? JSON.parse(e.tags) : null;
  } catch {}
  return {
    pinned: pinnedFor({ e_pinned: e?.pinned ?? null, e_pinned_by: e?.pinned_by ?? null, o_my_pin: own?.my_pin ?? null }, team),
    follow: own?.follow === 1,
    title: e?.title ?? null,
    archived: e?.archived === 1,
    deleted: e?.deleted === 1,
    tags,
    tagName: t?.name ?? null,
    tagColor: t?.color ?? null,
    tagDeleted: t?.deleted === 1,
    project: chosen?.project ?? (team?.on && !e?.private ? null : e?.project) ?? null,
    projId: record.projId ?? null,
    projName: record.projName ?? null,
    projGroup: record.projGroup ?? null,
    projOrder: record.projOrder ?? null,
    projPlace: record.projPlace ?? null,
    projRepo: record.projRepo ?? null,
    // (Never said is not the same as taken off the list.)
    projShown: record.projShown ?? "unsaid",
    projInto: record.projInto ?? null,
  };
}
