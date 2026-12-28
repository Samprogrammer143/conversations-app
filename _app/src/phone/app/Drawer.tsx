// Your chats, behind the screen: it slides off to the right and leaves a strip to come back by.
// What's going on first, then the last few chats (each says which project it's in), then the
// projects, each with its own chats behind it. The whole list by day is one tap further.
import { useMemo, type ReactNode } from "react";
import type { ConversationRow } from "../../shared/types";
import { Icon } from "../../renderer/components/Icon";
import { groupLabel, plural, rowTime } from "../../renderer/lib/format";
import { useStore, visibleRows } from "../../renderer/lib/store";
import { Avatar } from "../../renderer/features/People";
import { usePhone, useWorkspaceName } from "../state";
import { Big, cls, Dot, PageOf, Round, useHold } from "./kit";
import { finished, liveRow, useLive } from "./live";
import { useNav } from "./nav";
import { newChat, openChat } from "./open";

/** Chats that are in no project. */
const NO_PROJECT = "folder:_home";
/** So many of the last chats, before the projects. */
const RECENT = 3;

function Row({ r, live, fresh, team, bare }: { r: ConversationRow; live: boolean; fresh: boolean; team: boolean; /** In its project's own list: no need to name it. */ bare?: boolean }) {
  const open = useStore((s) => s.selectedId === r.id);
  const lifted = useNav((s) => s.menu?.from === "row" && s.menu.chat === r.id);
  const hold = useHold((el) => {
    const b = el.getBoundingClientRect();
    useNav.setState({ menu: { chat: r.id, from: "row", top: b.top, bottom: b.bottom } });
  });
  const sub = [bare || r.projectId === NO_PROJECT ? null : r.projectLabel, live ? "Working now" : rowTime(r.lastAt)].filter(Boolean).join(" · ");
  return (
    <button type="button" className={cls("ph-row two", open && "open", lifted && "lifted", fresh && !live && "fresh")} aria-current={open || undefined} aria-haspopup="menu" {...hold.on} onClick={() => !hold.held() && openChat(r.id)}>
      {team && (r.starter ? <Avatar person={r.starter} /> : <span className="no-face" />)}
      <span className="t">
        <span className="ellipsis">{r.title}</span>
        <span className={cls("s ellipsis", live && "now")}>{sub}</span>
      </span>
      {live ? null : fresh ? <Dot label="Finished" /> : r.private ? <Icon name="lock" size={14} className="mark" label="Private" /> : r.pinned ? <Icon name="pin" size={16} className="mark" label="Pinned" /> : null}
    </button>
  );
}

const newest = (a: ConversationRow, b: ConversationRow) => String(b.lastAt).localeCompare(String(a.lastAt));
/** The chats, newest first, and how to draw one. */
function useChats() {
  const list = useStore((s) => s.list);
  const hidden = useStore((s) => s.hidden);
  const status = useLive((s) => s.status);
  const news = useLive((s) => s.news);
  const team = useStore((s) => (s.sidebar?.people?.length ?? 0) > 1);
  const rows = useMemo(() => visibleRows({ list, hidden }).filter((r) => !r.archived).sort(newest), [list, hidden]);
  const fresh = useMemo(() => new Set(finished(news, rows, status).map((n) => n.chat)), [news, rows, status]);
  const row = (r: ConversationRow, bare?: boolean) => <Row key={r.id} r={r} live={liveRow(r, status)} fresh={fresh.has(r.id)} team={team} bare={bare} />;
  return { loaded: !!list, rows, fresh, status, row };
}
function Days({ rows, row }: { rows: ConversationRow[]; row: (r: ConversationRow) => ReactNode }) {
  const days: { label: string; rows: ConversationRow[] }[] = [];
  for (const r of rows) {
    const label = groupLabel(r.lastAt);
    if (days.at(-1)?.label !== label) days.push({ label, rows: [] });
    days.at(-1)!.rows.push(r);
  }
  return (
    <div className="ph-days">
      {days.map((d) => (
        <section key={d.label} aria-label={d.label}>
          <h2>{d.label}</h2>
          {d.rows.map(row)}
        </section>
      ))}
    </div>
  );
}

/** A project's chats. */
export function ProjectPage({ id, title }: { id: string; title: string }) {
  const { rows, row } = useChats();
  const mine = rows.filter((r) => r.projectId === id);
  return (
    <PageOf title={title} sub={plural(mine.length, "chat")} foot={<Big onClick={() => newChat(id === NO_PROJECT ? null : id, true)}>New chat</Big>}>
      <Days rows={mine} row={(r) => row(r, true)} />
      {!mine.length && <p className="ph-none">No chats here yet.</p>}
    </PageOf>
  );
}
/** Every chat, by day. */
export function AllChats() {
  const { rows, row } = useChats();
  return (
    <PageOf title="All chats" sub={plural(rows.length, "chat")}>
      <Days rows={rows} row={(r) => row(r)} />
    </PageOf>
  );
}

export function Drawer() {
  const { session } = usePhone();
  const name = useWorkspaceName(session?.ws.room) ?? session?.ws.name ?? "Pigeon";
  const autos = useLive((s) => s.autos?.automations.length ?? null);
  const push = useNav((s) => s.push);
  const { loaded, rows, fresh, status, row } = useChats();
  const now = rows.filter((r) => liveRow(r, status) || fresh.has(r.id));
  const pinned = rows.filter((r) => r.pinned && !now.includes(r));
  const recent = rows.filter((r) => !now.includes(r) && !pinned.includes(r)).slice(0, RECENT);
  // (The one worked in last comes first; chats in no project last.)
  const projects = useMemo(() => {
    const by = new Map<string, { id: string; label: string; count: number }>();
    for (const r of rows) {
      const p = by.get(r.projectId);
      if (p) p.count++;
      else by.set(r.projectId, { id: r.projectId, label: r.projectId === NO_PROJECT ? "Not in a project" : r.projectLabel, count: 1 });
    }
    return [...by.values()].sort((a, b) => Number(a.id === NO_PROJECT) - Number(b.id === NO_PROJECT));
  }, [rows]);
  const part = (label: string, list: ConversationRow[]) =>
    list.length > 0 && (
      <section aria-label={label}>
        <h2>{label}</h2>
        {list.map((r) => row(r))}
      </section>
    );
  return (
    <nav className="ph-drawer" aria-label="Your chats">
      <button type="button" className="ws" onClick={() => useNav.getState().open({ k: "workspaces" })} aria-haspopup="dialog">
        <span className="ellipsis">{name}</span>
        <Icon name="chevron-down" size={18} />
      </button>
      <div className="list">
        {autos !== null && (
          <button type="button" className="ph-row go" onClick={() => push({ k: "automations" }, "chats")}>
            <Icon name="clock" size={20} />
            <span className="t">Automations</span>
            {autos > 0 && <span className="n">{autos}</span>}
          </button>
        )}
        {part("Now", now)}
        {part("Pinned", pinned)}
        {part("Recent", recent)}
        {rows.length > now.length + pinned.length + recent.length && (
          <button type="button" className="ph-row go" onClick={() => push({ k: "all-chats" }, "chats")}>
            <Icon name="messages-square" size={20} />
            <span className="t">All chats</span>
            <span className="n">{rows.length}</span>
          </button>
        )}
        {projects.some((p) => p.id !== NO_PROJECT) && (
          <section aria-label="Projects">
            <h2>Projects</h2>
            {projects.map((p) => (
              <button key={p.id} type="button" className="ph-row go" onClick={() => push({ k: "project", id: p.id, title: p.label }, "chats")}>
                <Icon name={p.id === NO_PROJECT ? "message-square" : "folder"} size={20} />
                <span className="t ellipsis">{p.label}</span>
                <span className="n">{p.count}</span>
              </button>
            ))}
          </section>
        )}
        {loaded && !rows.length && <p className="ph-none">Your chats show here.</p>}
      </div>
      <div className="foot">
        <Round icon="settings" label="Settings" onClick={() => push({ k: "settings" }, "chats")} />
        <button type="button" className="find" onClick={() => push({ k: "search" }, "chats")}>
          <Icon name="search" size={18} />
          Search
        </button>
        <Round icon="square-pen" label="New chat" onClick={() => newChat(null, true)} />
      </div>
    </nav>
  );
}
