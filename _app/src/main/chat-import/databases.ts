import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { zstdDecompressSync } from "node:zlib";
import { documentLimit, hasTable, list, message, parse, Reader, str, textOf, type Row } from "./reader";

// V2 copies V1 on upgrade. Use the new version for every overlapping thread,
// including deleted/archived threads, even if state.sqlite still lists it.
export async function t3(reader: Reader) {
  const known = new Set<string>();
  for (const name of ["statev2.sqlite", "state.sqlite"]) {
    const complete = await reader.database(path.join(reader.roots.home, ".t3", "userdata", name), async (db) => {
      const v2 = hasTable(db, "orchestration_v2_projection_threads");
      const threads = v2 ? "orchestration_v2_projection_threads" : "projection_threads";
      const messages = v2 ? "orchestration_v2_projection_messages" : "projection_thread_messages";
      const select = db.prepare(`SELECT * FROM ${messages} WHERE thread_id=? ORDER BY created_at, rowid`);
      const projects = new Map<string, Row>();
      if (hasTable(db, "projection_projects")) {
        for (const row of db.prepare("SELECT * FROM projection_projects").iterate()) projects.set(str(row.project_id), row);
      }
      for (const thread of db.prepare(`SELECT * FROM ${threads}`).iterate()) {
        const id = str(thread.thread_id);
        if (known.has(id)) continue;
        known.add(id);
        const project = projects.get(str(thread.project_id));
        if (thread.archived_at || thread.deleted_at || project?.deleted_at) continue;
        await reader.attempt(async () => {
          const info = v2 ? parse(thread.payload_json) : {};
          if (info.parentThreadId || info.deletedAt || info.archivedAt) return;
          const folder = thread.worktree_path || info.worktreePath || project?.workspace_root || info.workspaceRoot;
          const turns = [];
          for (const row of select.iterate(id)) {
            const payload = v2 ? parse(row.payload_json) : row;
            if (row.is_streaming || payload.streaming || payload.isStreaming) throw new Error("Busy thread");
            turns.push(...message(row.role, payload.text, row.created_at, payload.model || info.modelSelection?.model || thread.model));
          }
          await reader.add(id, folder, turns, thread.title, thread.created_at);
        });
      }
    });
    if (!complete) break; // The newer store may hide threads in the old one.
  }
}

function journal(db: DatabaseSync, id: string, epoch: string) {
  const latest = new Map<string, Row>();
  for (const row of db.prepare("SELECT seq, ts, row_json FROM journal_rows WHERE session_id=? AND epoch=? ORDER BY seq").iterate(id, epoch)) {
    const item = parse(row.row_json);
    const key = item.itemId || row.seq;
    if ((latest.get(key)?.revision ?? -1) <= (item.revision ?? 0)) latest.set(key, { observedAt: row.ts, ...item });
  }
  return [...latest.values()];
}

function domain(db: DatabaseSync, id: string, epoch: string) {
  const deleted = hasTable(db, "journal_item_tombstones") ?
    "AND NOT EXISTS (SELECT 1 FROM journal_item_tombstones t WHERE t.session_id=i.session_id AND t.epoch=i.epoch AND t.item_id=i.item_id AND t.revision>=i.revision)" : "";
  const tails = hasTable(db, "journal_text_tail") ?
    db.prepare("SELECT text FROM journal_text_tail WHERE session_id=? AND epoch=? AND item_id=? AND seq>? ORDER BY seq") : null;
  const rows = db.prepare(`SELECT * FROM journal_items i WHERE session_id=? AND epoch=? AND coalesce(hidden,0)=0
    ${deleted} ORDER BY sequence, sequence_index, ordinal`);
  return rows.all(id, epoch).map((row): Row => {
    const tail = tails?.all(id, epoch, row.item_id, row.revision).map((part) => part.text).join("");
    return { ...parse(row.payload_json), tail };
  });
}

export async function orca(reader: Reader) {
  const known = new Set<string>();
  for (const name of ["agent-session-domain.db", "agent-session-journal.db"]) {
    const complete = await reader.database(path.join(reader.roots.config, "orca", name), async (db) => {
      if (hasTable(db, "agent_session_store_meta")) {
        const prefix = "journal.forgotten-chat:";
        for (const row of db.prepare("SELECT key FROM agent_session_store_meta WHERE key LIKE ?").iterate(prefix + "%")) {
          known.add(str(row.key).slice(prefix.length));
        }
      }
      const modern = hasTable(db, "journal_items");
      const state = modern ? "journal_chat_state" : "journal_sessions";
      const sessions = db.prepare(`SELECT r.session_id, r.record_json, s.epoch FROM agent_session_records r
        LEFT JOIN ${state} s ON s.session_id=r.session_id`);
      for (const row of sessions.iterate()) {
        const id = str(row.session_id);
        if (known.has(id)) continue;
        known.add(id);
        if (!row.epoch) continue;
        await reader.attempt(async () => {
          const meta = parse(row.record_json);
          if (meta.archivedAt || meta.deletedAt || meta.parentSessionId || meta.hidden) return;
          const items = (modern ? domain : journal)(db, id, str(row.epoch));
          const turns = items.flatMap((item) => {
            const body = item.body;
            if (item.hidden || item.deleted || body?.kind !== "message") return [];
            const suffix = body.role === "assistant" ? str(item.tail) : "";
            return message(body.role, textOf(body.blocks) + suffix, item.observedAt, body.model || meta.model);
          });
          await reader.add(id, meta.launchDirectory || meta.cwd || meta.location?.workspaceId, turns, meta.conversationName || meta.title, meta.createdAt);
        });
      }
    });
    if (!complete) break;
  }
}

export async function openCode(reader: Reader) {
  const name = reader.source === "kilo" ? "kilo" : "opencode";
  await reader.database(path.join(reader.roots.data, name, name + ".db"), async (db) => {
    const known = new Set<string>();
    for (const version of ["session_v2", "session"]) {
      if (!hasTable(db, version)) continue;
      const v2 = version === "session_v2";
      const messages = v2 ? db.prepare("SELECT * FROM session_message WHERE session_id=? ORDER BY seq")
        : db.prepare("SELECT * FROM message WHERE session_id=? ORDER BY time_created, id");
      const parts = v2 ? null : db.prepare("SELECT data FROM part WHERE message_id=? ORDER BY id");
      for (const row of db.prepare(`SELECT * FROM ${version}`).iterate()) {
        const id = str(row.id);
        if (known.has(id)) continue;
        if (row.parent_id || row.time_archived || row.time_deleted) {
          known.add(id);
          continue;
        }
        await reader.attempt(async () => {
          const turns = [];
          for (const record of messages.iterate(id)) {
            if (record.time_deleted) continue;
            const data = parse(record.data);
            const blocks = parts ? parts.all(record.id).map((p) => parse(p.data)) : data.text ?? data.content;
            turns.push(...message(record.type ?? data.role, blocks, record.time_created, data.modelID || data.model?.modelID));
          }
          if (turns.length) known.add(id);
          await reader.add(id, row.directory, turns, row.title, row.time_created);
        });
      }
    }
    if (!hasTable(db, "session") && !hasTable(db, "session_v2")) throw new Error("Unknown OpenCode version");
  });
}

export async function goose(reader: Reader) {
  for (const folder of [path.join(reader.roots.data, "goose"), path.join(reader.roots.config, "Block", "goose", "data")]) {
    await reader.database(path.join(folder, "sessions", "sessions.db"), async (db) => {
      const messages = db.prepare("SELECT * FROM messages WHERE session_id=? ORDER BY created_timestamp, id");
      for (const session of db.prepare("SELECT * FROM sessions").iterate()) {
        if ((session.session_type && session.session_type !== "user") || session.archived_at || session.deleted_at || session.archived || session.is_archived) continue;
        await reader.attempt(async () => {
          const turns = messages.all(session.id).flatMap((row) => {
            const meta = row.metadata_json ? parse(row.metadata_json) : {};
            if (row.deleted_at || row.hidden || row.user_visible === 0 || meta.userVisible === false || meta.user_visible === false) return [];
            return message(row.role, parse(row.content_json), row.created_timestamp);
          });
          await reader.add(session.id, session.working_dir, turns, session.name || session.description, session.created_at);
        });
      }
    });
  }
}

export async function zed(reader: Reader) {
  await reader.database(path.join(reader.roots.local, process.platform === "linux" ? "zed" : "Zed", "threads", "threads.db"), async (db) => {
    for (const row of db.prepare("SELECT * FROM threads").iterate()) {
      if (row.parent_id) continue;
      await reader.attempt(async () => {
        if (row.data_type !== "zstd" && row.data_type !== "json") throw new Error("Unknown encoding");
        const data = parse(row.data_type === "zstd" ? zstdDecompressSync(row.data as Uint8Array, { maxOutputLength: documentLimit }) : row.data);
        const turns = list(data.messages).flatMap((m) => {
          if (m.User) return message("user", m.User.content, m.User.timestamp);
          if (m.Agent) return message("assistant", m.Agent.content, m.Agent.timestamp);
          return message(m.role, m.content || m.segments, m.timestamp);
        });
        const folders = row.folder_paths ? parse(row.folder_paths) : data.folder_paths;
        await reader.add(row.id, folders?.[0], turns, row.summary || data.title, row.created_at || row.updated_at);
      });
    }
  });
}
