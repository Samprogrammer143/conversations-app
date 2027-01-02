// Your chats, as Percy sees them and acts on them: through the same doors as you, without any of
// the windows that would ask you something (at night nobody answers those).

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { ConversationRow, ModelChoice, TranscriptItem } from "../../shared/types";
import type { LiveChat } from "../../percy/checks";
import { gotInto } from "../../percy/apps";
import { isBusy, plain } from "../../percy/checks";
import { companyOfId } from "../../shared/models";
import type { ChatManager } from "../chat/manager";
import { insideFolder } from "../codex/session";
import { chatForRef, itemsPage, listConversations, passages, search, sidebarData, tagList, type QueryContext } from "../index/queries";
import { isStartingMode, type PermissionMode } from "../validate";
import type { Asking, ChatInfo, ChatPort, Done } from "./ports";

const WRITES = ["Edit", "MultiEdit", "Write", "NotebookEdit"];
/** Does this only write files in the chat's own folder, and none a program keeps its settings or keys in? */
export function ownFiles(input: Record<string, unknown>, cwd: string): boolean {
  const changes = Array.isArray(input.changes) ? (input.changes as { path?: unknown; to?: unknown }[]) : null;
  const files = changes ? changes.flatMap((c) => [c.path, ...(c.to === undefined ? [] : [c.to])]) : [input.file_path ?? input.notebook_path];
  // (A whole home folder, or a drive, is nobody's project.)
  const root = path.resolve(cwd);
  const home = path.relative(root, os.homedir());
  if (root === path.parse(root).root || !(home.startsWith("..") || path.isAbsolute(home))) return false;
  return files.length > 0 && files.every((f) => typeof f === "string" && insideFolder(f, root) && !path.relative(root, path.resolve(root, f)).split(/[\\/]/).some((part) => part.startsWith(".")));
}

export interface ChatDeps {
  db: () => DatabaseSync | null;
  ctx: () => QueryContext;
  /** Kept on this PC only (private: what he writes down goes to GitHub), or hidden from him by you: for him there is no such chat. */
  hidden?: (id: string) => boolean;
  folders: () => Record<string, string>;
  chat: ChatManager;
  looking: (id: string) => boolean;
  /** Where a chat goes on here, or null (no folder of it on this PC, or only after asking you). */
  folderFor: (id: string, row: ConversationRow) => string | null;
  /** The model and mode picked in its message box. */
  picked: (id: string) => { model?: string; mode?: string };
  lastMode?: (id: string) => string | undefined;
  rememberMode?: (id: string, mode: PermissionMode) => void;
  usual: () => { model: string; mode: PermissionMode };
  /** Sends with the same holds as your own messages (its own copy being merged, say). */
  deliver: (a: { id: string | null; text: string; cwd: string; model: string; permissionMode: PermissionMode; context: string; ownCopy?: boolean }) => Promise<Done>;
  /** It goes on with another model: the message box follows. */
  moved: (id: string, model: string) => void;
  /** The text of the chats a message mentions, for the model to read. */
  refs: (text: string, id: string | null, lookup: (id: string) => ReturnType<typeof chatForRef>) => string | undefined;
  cutOff: (id: string) => string;
  edit: (id: string, field: "title" | "tags" | "archived", value: string | string[] | boolean) => Promise<{ ok: boolean; err?: string }>;
  mayMove: (id: string) => boolean;
  mayResume: (id: string) => boolean;
  /** Answers a permission request, as your own click does. */
  respond: (request: string, allow: boolean) => boolean;
}

const ROWS_MS = 3000;
const ITEMS = 80;
/** So far back a chat's tools are looked through. */
const GOT_ITEMS = 600;
const words = (x: TranscriptItem): string | null => {
  switch (x.kind) {
    case "user":
      return `User: ${x.text}`;
    case "text":
      return `Assistant: ${x.markdown}`;
    case "tools":
      return `(${x.summary})`;
    case "notice":
      return `(${x.title})`;
    default:
      return null;
  }
};

export class Chats implements ChatPort {
  private rows: { at: number; list: ConversationRow[]; by: Map<string, ConversationRow> } | null = null;
  /** Since when each chat's turn runs, and its last sign of life. */
  /** What each chat got into, as it was at its item `seq`. */
  private got = new Map<string, { seq: number; names: string[] }>();
  private life = new Map<string, { startedAt: number; changedAt: number; busy: boolean; needsAt: number | null }>();

  constructor(private d: ChatDeps) {}

  /** The list changed. */
  stale() {
    this.rows = null;
  }
  private all() {
    const db = this.d.db();
    if (this.rows && Date.now() - this.rows.at < ROWS_MS) return this.rows;
    const ctx = this.d.ctx();
    const list = (db ? [...listConversations(db, { scope: { kind: "all" }, filter: "all" }, ctx).rows, ...listConversations(db, { scope: { kind: "archived" }, filter: "all" }, ctx).rows] : []).filter((r) => !this.d.hidden?.(r.id));
    return (this.rows = { at: Date.now(), list, by: new Map(list.map((r) => [r.id, r])) });
  }

  /** Something came from a chat. Returns how long its turn took, when it has just ended. */
  note(st: { conversationId: string; state: LiveChat["state"] }, now = Date.now()): number | null {
    const was = this.life.get(st.conversationId);
    const busy = isBusy(st.state) || st.state === "waiting-approval";
    const startedAt = busy && !was?.busy ? now : (was?.startedAt ?? now);
    this.life.set(st.conversationId, { startedAt, changedAt: now, busy, needsAt: st.state === "waiting-approval" ? (was?.needsAt ?? now) : null });
    return was?.busy && !busy ? now - startedAt : null;
  }

  live(): LiveChat[] {
    const { chat, hidden } = this.d;
    const db = this.d.db();
    const asks = chat.pendingPermissions();
    const now = Date.now();
    const open = [...chat.openIds()].filter((id) => !hidden?.(id));
    // (One whose program died isn't open any more, but it stopped with an error: it is here, too.)
    for (const id of this.life.keys()) if (!open.includes(id)) !hidden?.(id) && chat.status(id)?.state === "error" && this.all().by.has(id) ? open.push(id) : this.life.delete(id);
    return open.flatMap((id) => {
      const st = chat.status(id);
      const row = this.all().by.get(id);
      if (!st) return [];
      const life = this.life.get(id) ?? { startedAt: now, changedAt: now };
      const ask = asks.filter((p) => p.conversationId === id).sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
      const agents = (st.agents ?? []).filter((a) => a.status === "running").length;
      return [{
        id,
        title: row?.title ?? "A new chat",
        company: companyOfId(st.model ?? row?.model ?? ""),
        cwd: chat.folderOf(id) ?? row?.cwd ?? "",
        state: st.state,
        error: st.error ? { title: st.error.title, body: st.error.body, ...(st.error.kind ? { kind: st.error.kind } : {}) } : null,
        needs: ask ? { question: !!ask.questions, at: Date.parse(ask.createdAt) || now } : null,
        doing: st.doing ?? null,
        agents,
        startedAt: life.startedAt,
        changedAt: life.changedAt,
        items: db ? itemsPage(db, id, null, ITEMS).items : [],
      }];
    });
  }

  looking(id: string) {
    return this.d.looking(id);
  }
  private toInfo(r: ConversationRow): ChatInfo {
    const d = this.d;
    const db = d.db();
    const st = d.chat.status(r.id);
    const picked = d.picked(r.id);
    const info: ChatInfo = {
      id: r.id,
      title: r.title,
      project: r.projectLabel,
      cwd: null,
      model: picked.model ?? st?.model ?? r.model,
      mode: picked.mode ?? st?.permissionMode ?? this.fallback(r.id),
      pinned: r.pinned,
      archived: r.archived,
      tags: r.tags,
      lastAt: Date.parse(r.lastAt ?? "") || 0,
      lastUserAt: null,
      here: false,
      busy: d.chat.isRunning(r.id),
      size: r.bytes,
    };
    // (Looked up only when asked for: a list of two hundred chats needs none of these.)
    let cwd: string | null | undefined;
    const folder = () => (cwd === undefined ? (cwd = d.folderFor(r.id, r)) : cwd);
    return Object.defineProperties(info, {
      cwd: { get: folder, enumerable: true },
      here: { get: () => !!folder(), enumerable: true },
      lastUserAt: {
        get: () => {
          const x = db?.prepare("SELECT json_extract(json, '$.ts') AS ts FROM items WHERE conversation_id = ? AND json LIKE '{\"kind\":\"user\"%' ORDER BY seq DESC LIMIT 1").get(r.id) as { ts: string | null } | undefined;
          return x?.ts ? Date.parse(x.ts) || null : null;
        },
        enumerable: true,
      },
    });
  }
  info(id: string): ChatInfo | null {
    const r = this.all().by.get(id);
    return r ? this.toInfo(r) : null;
  }
  title(id: string): string | null {
    return this.all().by.get(id)?.title ?? null;
  }
  recent(limit: number): ChatInfo[] {
    return [...this.all().list].sort((a, b) => (b.lastAt ?? "").localeCompare(a.lastAt ?? "")).slice(0, limit).map((r) => this.toInfo(r));
  }
  search(text: string, limit: number): ChatInfo[] {
    const db = this.d.db();
    return db ? search(db, text, this.d.ctx(), { limit, suggest: false }).hits.flatMap((h) => this.info(h.id) ?? []) : [];
  }
  find(text: string, limit: number, chat?: string) {
    const db = this.d.db();
    if (!db || (chat && this.d.hidden?.(chat))) return [];
    const when = db.prepare("SELECT json_extract(json, '$.ts') AS ts FROM items WHERE conversation_id = ? AND seq = ?");
    return passages(db, text, this.d.ctx(), { chat, limit, hidden: this.d.hidden }).map((h) => ({ chat: h.id, place: h.seq, at: Date.parse((when.get(h.id, h.seq) as { ts: string | null } | undefined)?.ts ?? "") || null, yours: h.who === "prompt", text: h.text }));
  }
  read(id: string, at: { before?: number; around?: number }, max: number) {
    const none = { text: "", from: 0, to: 0, earlier: false, later: false };
    const db = this.d.hidden?.(id) ? null : this.d.db();
    if (!db) return none;
    const rows = (where: string, order: "ASC" | "DESC", seq: number) => (db.prepare(`SELECT json FROM items WHERE conversation_id = ? AND seq ${where} ? ORDER BY seq ${order}`).iterate(id, seq) as Iterable<{ json: string }>);
    const said = (json: string) => {
      const x = JSON.parse(json) as TranscriptItem;
      const t = words(x);
      const ts = t !== null && (x.kind === "user" || x.kind === "text") && x.ts ? Date.parse(x.ts) : NaN;
      return t === null ? null : { seq: x.seq, text: Number.isFinite(ts) ? `${new Date(ts).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}, ${t}` : t };
    };
    /** As much as fits, from there on; and whether there is more. (One message is longer than all of it: a part of it.) */
    const take = (from: Iterable<{ json: string }>, room: number, first: boolean) => {
      const got: { seq: number; text: string }[] = [];
      let more = false;
      for (const r of from) {
        const s = said(r.json);
        if (!s) continue;
        if (s.text.length + 1 > room) {
          if (got.length || !first) {
            more = true;
            break;
          }
          const half = Math.max(0, Math.floor(room / 2) - 40);
          s.text = `${s.text.slice(0, half)}\n[the middle of this message is left out: it has ${s.text.length} characters]\n${half ? s.text.slice(-half) : ""}`;
          room = 0;
        }
        room -= s.text.length + 1;
        got.push(s);
      }
      return { got, more, room };
    };
    const out = (list: { seq: number; text: string }[], earlier: boolean, later: boolean) => (list.length ? { text: list.map((x) => x.text).join("\n"), from: list[0].seq, to: list.at(-1)!.seq, earlier, later } : none);
    if (at.around !== undefined) {
      const back = take(rows("<=", "DESC", at.around), Math.ceil(max / 2), true);
      const on = take(rows(">", "ASC", at.around), Math.max(0, back.room) + Math.floor(max / 2), false);
      return out([...back.got.reverse(), ...on.got], back.more, on.more);
    }
    const back = take(rows("<", "DESC", at.before ?? Number.MAX_SAFE_INTEGER), max, true);
    return out(back.got.reverse(), back.more, at.before !== undefined);
  }
  text(id: string, max: number) {
    const db = this.d.hidden?.(id) ? null : this.d.db();
    const items = db ? itemsPage(db, id, null, 400).items : [];
    const last = (list: string[]) => {
      let out = "";
      for (let i = list.length - 1; i >= 0 && out.length < max; i--) out = `${list[i].slice(-max)}\n${out}`;
      return out.slice(-max).trim();
    };
    return { all: last(items.flatMap((x) => words(x) ?? [])), yours: last(items.flatMap((x) => (x.kind === "user" && !x.queued ? [x.text] : []))) };
  }
  steps(id: string, max: number) {
    const db = this.d.hidden?.(id) ? null : this.d.db();
    const calls = (db ? itemsPage(db, id, null, 200).items : []).flatMap((x) => (x.kind === "tools" ? x.calls : []));
    const out: string[] = [];
    let room = max;
    for (const c of calls.reverse()) {
      // (What is still to come is the request itself.)
      if (c.pending) continue;
      const end = c.denied ? "it was refused" : c.interrupted ? "stopped" : c.isError ? "it failed" : "done";
      const line = `- ${plain(c.name, 60)}: ${plain(c.detail ?? c.label, 300)} (${end})${c.resultPreview && c.kind !== "read" ? `\n  ${plain(c.resultPreview.slice(-400), 400)}` : ""}`;
      if ((room -= line.length + 1) < 0) break;
      out.push(line);
    }
    return out.reverse().join("\n");
  }
  /** What its tools really got into, the most used first: names only. */
  reach(id: string): string[] {
    const db = this.d.hidden?.(id) ? null : this.d.db();
    if (!db) return [];
    const last = (db.prepare("SELECT max(seq) AS seq FROM items WHERE conversation_id = ?").get(id) as { seq: number | null } | undefined)?.seq ?? -1;
    const had = this.got.get(id);
    if (had?.seq === last) return had.names;
    const rows = db.prepare("SELECT json FROM items WHERE conversation_id = ? AND json LIKE '{\"kind\":\"tools\"%' ORDER BY seq DESC LIMIT ?").all(id, GOT_ITEMS) as { json: string }[];
    const names = gotInto(rows.flatMap((r) => (JSON.parse(r.json) as Extract<TranscriptItem, { kind: "tools" }>).calls));
    this.got.set(id, { seq: last, names });
    return names;
  }
  projects() {
    const db = this.d.db();
    return db ? sidebarData(db, this.d.ctx(), [], this.d.folders()).projects.filter((p) => p.folder && fs.existsSync(p.folder)).map((p) => ({ id: p.id, label: p.label })) : [];
  }
  tags() {
    const db = this.d.db();
    return db ? tagList(db, this.d.ctx(), []).map((t) => ({ id: t.id, name: t.name })) : [];
  }
  models(): Promise<ModelChoice[]> {
    return this.d.chat.models();
  }
  usualModel() {
    return this.d.usual().model;
  }

  private withRefs(text: string, id: string | null, context: string): string {
    const db = this.d.db();
    let refs: string | undefined;
    try {
      refs = db ? this.d.refs(text, id, (ref) => (this.d.hidden?.(ref) ? null : chatForRef(db, ref, this.d.ctx()))) : undefined;
    } catch {}
    return refs ? `${refs}\n${context}` : context;
  }
  private fallback(id: string, resume?: string) {
    const mode = resume ?? this.d.lastMode?.(id);
    return isStartingMode(mode) ? mode : "default";
  }
  private remember(id: string, mode: PermissionMode) {
    // Don't manufacture a composer pick, or ever restore bypass from a job or this cache.
    const actual = this.d.picked(id).mode ?? this.d.chat.status(id)?.permissionMode ?? mode;
    this.d.rememberMode?.(id, isStartingMode(actual) ? actual : "default");
  }
  async send(a: Parameters<ChatPort["send"]>[0]): Promise<Done> {
    const row = this.all().by.get(a.id);
    const cwd = (row && this.d.folderFor(a.id, row)) ?? (a.cwd && fs.existsSync(a.cwd) && this.d.chat.isOpenInApp(a.id) ? a.cwd : null);
    if (!cwd) return { ok: false, err: "Its folder isn’t on this PC" };
    const now = this.info(a.id);
    const before = now?.model ?? this.d.usual().model;
    const model = a.model ?? before;
    const permissionMode = (this.d.picked(a.id).mode ?? a.mode ?? this.d.chat.status(a.id)?.permissionMode ?? this.fallback(a.id, a.fallbackMode)) as PermissionMode;
    const r = await this.d.deliver({ id: a.id, text: a.text, cwd, model, permissionMode, context: this.withRefs(a.text, a.id, a.context) });
    if (r.ok) this.remember(a.id, permissionMode);
    if (r.ok && model !== before) this.d.moved(a.id, model);
    return r;
  }
  cutOff(id: string) {
    return this.d.cutOff(id);
  }
  async start(a: Parameters<ChatPort["start"]>[0]): Promise<Done> {
    const like = a.like ? this.all().by.get(a.like) : null;
    const cwd = a.project ? this.d.folders()[a.project] : like ? this.d.folderFor(like.id, like) : null;
    if (!cwd || !fs.existsSync(cwd)) return { ok: false, err: "That project’s folder isn’t on this PC" };
    const { mode } = this.d.usual();
    const permissionMode = a.mode ?? (a.asks && (mode === "auto" || mode === "bypassPermissions") ? "default" : mode);
    const r = await this.d.deliver({ id: null, text: a.text, cwd, model: a.model, permissionMode, context: this.withRefs(a.text, null, a.context), ownCopy: a.ownCopy });
    if (r.ok && r.chat) this.remember(r.chat, permissionMode);
    return r;
  }
  asking(id: string): Asking | null {
    const { chat } = this.d;
    if (this.d.hidden?.(id)) return null;
    const p = chat.pendingPermissions().filter((x) => x.conversationId === id).sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
    if (!p) return null;
    const input = p.questions ? null : chat.pendingInput(p.requestId);
    const cwd = input && WRITES.includes(p.toolName) ? this.info(id)?.cwd : null;
    return { id: p.requestId, tool: p.toolName, input, destructive: p.destructive, question: !!p.questions, inside: !!input && !!cwd && ownFiles(input, cwd) };
  }
  reply(request: string, allow: boolean) {
    return this.d.respond(request, allow);
  }
  close(id: string) {
    return this.d.chat.release(id);
  }
  stop(id: string) {
    return this.d.chat.stop(id);
  }
  async edit(id: string, field: "title" | "tags" | "archived", value: string | string[] | boolean) {
    const r = await this.d.edit(id, field, value);
    this.stale();
    return r;
  }
  mayMove(id: string) {
    return this.d.mayMove(id);
  }
  mayResume(id: string) {
    return this.d.mayResume(id);
  }
}
