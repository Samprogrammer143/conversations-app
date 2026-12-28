// A chat's top (its title, where it runs, its plan's usage, a new chat) and what its title opens:
// the menu, and the sheets for its project, its tags, its name and where it runs.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ChatStatus, ConversationDetail, ConversationRow, ProjectSummary } from "../../shared/types";
import { Icon } from "../../renderer/components/Icon";
import { companyFor } from "../../renderer/features/AgentCall";
import { createTag, TagDot, toggleTag, useTags } from "../../renderer/features/Tags";
import { groupsOf } from "../../renderer/features/Projects";
import { nameOf } from "../../renderer/features/People";
import { api } from "../../renderer/lib/api";
import { useStore } from "../../renderer/lib/store";
import { useBack, usePhone } from "../state";
import { Big, Cell, cls, Group, MenuButton, pcIcon, Sheet, Working } from "./kit";
import { ask, useLive } from "./live";
import { useNav } from "./nav";
import { newChat } from "./open";
import { Rings, said, useLimits } from "./Usage";

const NO_PROJECT = "folder:_home";
const BYPASS = "bypassPermissions";

/** A chat by its id: the open one, else its row. */
export function useRow(id: string | null): ConversationRow | null {
  return useStore((s) => (id ? (s.detail?.row.id === id ? s.detail.row : (s.list?.rows.find((r) => r.id === id) ?? null)) : null));
}

/** The PC messages go to. */
export function useHere(): { device: string; name: string; online: boolean } | null {
  const { state } = usePhone();
  return state?.pcs.find((p) => p.device === state.current) ?? null;
}

/** On the card of a project this PC doesn't have: the other PC that's on, to work there instead. */
export function OtherPc() {
  const { session, state } = usePhone();
  const p = state?.pcs.find((p) => p.device !== state.current && p.online && p.allowed);
  return p ? (
    <button type="button" className="btn btn-plain" onClick={() => session!.usePc(p.device)}>
      Use {p.name}
    </button>
  ) : null;
}

export function ChatHeader({ detail, status, running }: { detail: ConversationDetail; status: ChatStatus | null; running: boolean }) {
  const { row } = detail;
  const here = useHere();
  const picked = useStore((s) => s.composer.prefs[row.id]);
  const fallback = useStore((s) => s.settings?.defaultPermissionMode ?? "default");
  const limits = useLimits();
  const company = companyFor(picked?.model ?? status?.model ?? row.model);
  const mine = limits.find((l) => l.company === company);
  const title = useRef<HTMLButtonElement>(null);
  const bypass = (picked?.mode ?? status?.permissionMode ?? fallback) === BYPASS;
  const elsewhere = !running && row.live && !row.runningHere;
  const at = row.server ?? (elsewhere ? row.lastPc : (here?.name ?? row.lastPc)) ?? "a PC";
  const theirs = row.starter && !row.starter.me ? row.starter : null;
  const live = running || elsewhere;
  const sub = bypass ? (
    <span className="bypass">
      <Icon name="shield-alert" size={12} /> Never asks · {at}
    </span>
  ) : live ? (
    <span className="live">
      <Icon name={row.server ? "hard-drive" : pcIcon(at)} size={12} /> Live on {at}
    </span>
  ) : theirs ? (
    <span>
      Started by {nameOf(theirs)}
      {row.lastPc ? `, on ${row.lastPc}` : ""}
    </span>
  ) : (
    <span>
      <Icon name={row.server ? "hard-drive" : pcIcon(at)} size={12} /> On {at}
    </span>
  );
  return (
    <header className="ph-header chat">
      <div className="side">
        <MenuButton />
      </div>
      <button
        type="button"
        ref={title}
        className="mid"
        aria-haspopup="menu"
        onClick={() => {
          const b = title.current!.getBoundingClientRect();
          useNav.setState({ menu: { chat: row.id, from: "title", top: b.top, bottom: b.bottom } });
        }}
      >
        <span className="h1">
          <span className="ellipsis">{row.title}</span>
          <Icon name="chevron-down" size={14} />
        </span>
        <span className="sub ellipsis">{sub}</span>
      </button>
      <div className="side right">
        <div className="ph-joined">
          {mine && (
            <button type="button" aria-label={`Usage. ${said(mine)}`} onClick={() => useNav.getState().open({ k: "usage" })}>
              <Rings l={mine} size={28} />
            </button>
          )}
          <button type="button" aria-label="New chat" onClick={() => newChat(null, true)}>
            <Icon name="square-pen" size={20} />
          </button>
        </div>
      </div>
    </header>
  );
}

// ---------------------------------------------------------------- its menu

interface Item {
  icon: string;
  label: string;
  value?: string | null;
  sub?: boolean;
  danger?: boolean;
  run: () => void;
}

export function ChatMenu() {
  const menu = useNav((s) => s.menu);
  const row = useRow(menu?.chat ?? null);
  return menu && row ? <MenuOf key={menu.chat} menu={menu} row={row} /> : null;
}

function MenuOf({ menu, row }: { menu: NonNullable<ReturnType<typeof useNav.getState>["menu"]>; row: ConversationRow }) {
  const close = useCallback(() => useNav.setState({ menu: null }), []);
  useBack(close);
  const box = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState<number | null>(null);
  const here = useHere();
  const tags = useTags().filter((t) => row.tags.includes(t.id));
  const groupless = row.projectId === NO_PROJECT;
  const pcs = row.pcs.length;
  const open = useNav.getState().open;
  const s = useStore.getState();
  // Under what it belongs to; over it when there's no room below.
  useLayoutEffect(() => {
    const h = box.current!.offsetHeight;
    const under = menu.bottom + 8;
    setTop(under + h < window.innerHeight - 24 ? under : Math.max(48, menu.top - 8 - h));
    box.current!.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  }, [menu]);
  const items: (Item | null)[] = [
    { icon: row.pinned ? "pin-off" : "pin", label: row.pinned ? "Unpin" : "Pin", run: () => void s.togglePin(row.id) },
    { icon: "pencil", label: "Rename", run: () => open({ k: "rename", chat: row.id }) },
    { icon: "tag", label: "Tags", value: tags.length ? tags.map((t) => t.name).join(", ") : null, sub: true, run: () => open({ k: "tags", chat: row.id }) },
    ...(row.server ? [] : [{ icon: "folder", label: "Project", value: groupless ? "None" : row.projectLabel, sub: true, run: () => open({ k: "move" as const, chat: row.id }) }]),
    ...(menu.from === "title" && !groupless && !row.server ? [{ icon: "file-text", label: "Files", value: pcs > 1 ? `On ${pcs} PCs` : null, sub: true, run: () => useNav.getState().push({ k: "files", project: row.projectId, title: row.projectLabel }) }] : []),
    ...(row.server ? [] : [{ icon: pcIcon(here?.name ?? ""), label: "Runs on", value: here?.name ?? "No PC is on", sub: true, run: () => open({ k: "run-on" as const }) }]),
    null,
    // (Keeping it private is done on the PC it then stays on: private chats don't come to a phone.)
    { icon: row.archived ? "archive-restore" : "archive", label: row.archived ? "Unarchive" : "Archive", run: () => void s.archive(row.id, !row.archived) },
    { icon: "trash-2", label: row.private ? "Delete from this PC" : row.starter !== undefined ? "Delete for everyone" : "Delete from all PCs", danger: true, run: () => s.remove(row.id) },
  ];
  return (
    <div className={cls("ph-menu-wrap", menu.from)} onClick={close}>
      <div className="ph-scrim" />
      <div className="ph-menu" role="menu" aria-label={row.title} ref={box} style={{ top: top ?? 0, visibility: top === null ? "hidden" : undefined }} onClick={(e) => e.stopPropagation()}>
        {items.map((it, i) =>
          it ? (
            <button
              key={it.label}
              type="button"
              role="menuitem"
              className={cls(it.danger && "danger")}
              onClick={() => {
                close();
                it.run();
              }}
            >
              <Icon name={it.icon} size={20} />
              <span className="t">{it.label}</span>
              {it.value && <span className="v ellipsis">{it.value}</span>}
              {it.sub && <Icon name="chevron-right" size={16} className="go" />}
            </button>
          ) : (
            <hr key={i} />
          ),
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- its sheets

/** "Move to": the projects by their group, or none at all. */
export function MoveSheet({ chat, onClose }: { chat: string; onClose: () => void }) {
  const row = useRow(chat);
  const projects = useStore((s) => s.sidebar?.projects ?? NONE);
  const toast = useStore((s) => s.toast);
  if (!row) return null;
  const all = projects.filter((p) => p.kind !== "home" && !p.server);
  const groups = groupsOf(all);
  const loose = all.filter((p) => !p.group);
  const move = (projectId: string, label: string) => {
    onClose();
    if (projectId === row.projectId) return;
    void api.project.sortApply([{ chatId: row.id, projectId }]).then(
      (r) =>
        toast(
          r.ok
            ? { text: projectId === NO_PROJECT ? "Taken out of its project" : `Moved to ${label}`, icon: "check", ...(r.undo !== undefined ? { actionLabel: "Undo", onAction: () => void api.project.sortUndo(r.undo!) } : {}) }
            : { text: r.err ?? "It couldn’t be moved", icon: "alert" },
        ),
      () => toast({ text: "It couldn’t be moved. Pigeon on your PC may need updating.", icon: "alert" }),
    );
  };
  const one = (p: ProjectSummary) => <Cell key={p.id} title={p.label} icon="folder" end={p.id === row.projectId ? "check" : null} onClick={() => move(p.id, p.label)} />;
  return (
    <Sheet title="Move to" sub={row.title} onClose={onClose}>
      {loose.length > 0 && <Group>{loose.map(one)}</Group>}
      {groups.map((g) => (
        <Group key={g.name} label={g.name}>
          {g.projects.map(one)}
        </Group>
      ))}
      <Group label={all.length ? "Or" : undefined}>
        <Cell title="Not in a project" icon="messages-square" end={row.projectId === NO_PROJECT ? "check" : null} onClick={() => move(NO_PROJECT, "")} />
      </Group>
    </Sheet>
  );
}
const NONE: ProjectSummary[] = [];

export function TagsSheet({ chat, onClose }: { chat: string; onClose: () => void }) {
  const row = useRow(chat);
  const tags = useTags();
  const [name, setName] = useState("");
  // (Ticked at once; the list says the same a moment later.)
  const [on, setOn] = useState<string[]>(row?.tags ?? []);
  useEffect(() => setOn(row?.tags ?? []), [row?.tags]);
  if (!row) return null;
  const add = () => {
    if (!name.trim()) return;
    void createTag(chat, name);
    setName("");
  };
  return (
    <Sheet title="Tags" sub={row.title} onClose={onClose}>
      {tags.length > 0 && (
        <Group>
          {tags.map((t) => (
            <Cell
              key={t.id}
              title={t.name}
              lead={
                <span className="lead">
                  <TagDot color={t.color} />
                </span>
              }
              end={on.includes(t.id) ? "check" : null}
              onClick={() => {
                setOn(on.includes(t.id) ? on.filter((x) => x !== t.id) : [...on, t.id]);
                void toggleTag(chat, t.id);
              }}
            />
          ))}
        </Group>
      )}
      <form
        className="ph-field"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New tag" aria-label="New tag" maxLength={40} enterKeyHint="done" />
        <button type="submit" disabled={!name.trim()}>
          Add
        </button>
      </form>
    </Sheet>
  );
}

export function RenameSheet({ chat, onClose }: { chat: string; onClose: () => void }) {
  const row = useRow(chat);
  const [name, setName] = useState(row?.title ?? "");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const t = window.setTimeout(() => {
      input.current?.focus();
      input.current?.select();
    }, 60);
    return () => window.clearTimeout(t);
  }, []);
  if (!row) return null;
  const save = () => {
    const next = name.trim();
    if (next && next !== row.title) void useStore.getState().rename(chat, next);
    onClose();
  };
  return (
    <Sheet
      title="Rename chat"
      onClose={onClose}
      foot={
        <>
          <Big onClick={onClose}>Cancel</Big>
          <Big kind="accent" onClick={save} disabled={!name.trim()}>
            Save
          </Big>
        </>
      }
    >
      <form
        className="ph-field"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <input ref={input} value={name} onChange={(e) => setName(e.target.value)} aria-label="Name of the chat" maxLength={200} enterKeyHint="done" />
      </form>
    </Sheet>
  );
}

/** Which PC new messages go to; or a folder on one of your servers, for a new chat. */
export function RunOnSheet({ onClose }: { onClose: () => void }) {
  const { session, state } = usePhone();
  const pairing = useLive((s) => s.pairing);
  const draft = useStore((s) => !!s.draft && !s.detail);
  const projects = useStore((s) => s.sidebar?.projects ?? NONE);
  const at = useStore((s) => s.draft?.projectId ?? null);
  if (!session || !state) return null;
  const servers = [...new Map(projects.filter((p) => p.server && !p.server.gone).map((p) => [p.server!.id, p])).values()];
  const joining = pairing?.joined ? pairing.requests : [];
  const onServer = projects.find((p) => p.id === at)?.server?.id ?? null;
  return (
    <Sheet title={draft ? "New chats run on" : "Runs on"} sub={draft ? undefined : "Your messages go to this PC."} onClose={onClose}>
      <Group>
        {state.pcs.map((p) => (
          <Cell
            key={p.device}
            icon={pcIcon(p.name)}
            title={p.name}
            sub={!p.online ? "Off" : p.allowed ? <span className="on">On</span> : "On, but hasn’t let this phone in yet"}
            end={p.device === state.current && !(draft && onServer) ? "check" : null}
            disabled={!p.online || !p.allowed}
            onClick={() => {
              if (draft && onServer) useStore.getState().startDraft(null);
              if (p.device !== state.current) session.usePc(p.device);
              onClose();
            }}
          />
        ))}
        {joining
          .filter((r) => !state.pcs.some((p) => p.name === r.name))
          .map((r) => (
            <Cell key={r.pcId} icon={pcIcon(r.name)} title={r.name} sub="Setting up" quiet trailing={<Working />} />
          ))}
        {draft &&
          servers.map((p) => (
            <Cell
              key={p.server!.id}
              icon="hard-drive"
              title={p.server!.name}
              sub="Your server"
              end={onServer === p.server!.id ? "check" : null}
              onClick={() => {
                useStore.getState().startDraft(p.id);
                onClose();
              }}
            />
          ))}
      </Group>
    </Sheet>
  );
}

/** The workspace's name as the PC has it (renamed there or here), read once a PC answers. */
export const readWorkspace = () => ask<{ current: string; workspaces: { id: string; name: string }[] }>("workspace:list").then((r) => r.workspaces.find((w) => w.id === r.current)?.name ?? null, () => null);
