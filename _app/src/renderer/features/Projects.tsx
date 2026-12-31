// Projects in the sidebar (Figma "First run & projects", A3 to A5): the + menu, a project's own
// menu, and the New project sheet. A project shows as soon as it's added, before its first chat.

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { FollowProject } from "../../shared/follow";
import type { ProjectSummary, TidyChoice } from "../../shared/types";
import { Icon } from "../components/Icon";
import { Button, Toggle } from "../components/controls";
import { api } from "../lib/api";
import { isMac } from "../lib/keys";
import { pcWord } from "../lib/platform";
import { useStore } from "../lib/store";
import { openServerFolder } from "./Servers";
import { sizeOf, useFollow } from "./setup/Projects";
import { plural } from "../lib/format";
import { undo } from "./SortChats";
import { useDismiss } from "./Tags";

const errorText = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': Error: /, "");

/** "Open a folder…": its project is in the sidebar at once, with a new chat ready in it. */
export async function openProjectFolder() {
  try {
    const r = await api.project.open();
    if (r) await useStore.getState().openProject(r.id, r.folder);
  } catch (e) {
    useStore.getState().toast({ text: errorText(e), icon: "alert" });
  }
}

export async function showProjectFolder(id: string) {
  const r = await api.project.show(id);
  if (!r.ok) useStore.getState().toast({ text: r.err ?? "Its folder couldn’t be opened.", icon: "alert" });
}

export interface MenuItem {
  icon: string;
  title: string;
  hint?: string;
  shortcut?: string;
  destructive?: boolean;
  /** A menu of its own, beside it (Figma P4). */
  sub?: MenuItem[];
  /** Ticked: what it is now. */
  checked?: boolean;
  /** Asks for a name first, in its own place. */
  ask?: string;
  /** What's in the box already. */
  given?: string;
  run: (name?: string) => void;
}

/** The menu beside "Projects" (id null), or the one a project opens with a right-click. */
export function ProjectMenu() {
  const menu = useStore((s) => s.projectMenu);
  const project = useStore((s) => (s.projectMenu?.id ? s.sidebar?.projects.find((p) => p.id === s.projectMenu!.id) : undefined));
  const all = useStore((s) => s.sidebar?.projects);
  const view = useFollow();
  const servers = useStore((s) => s.servers);
  const close = useMemo(() => () => useStore.setState({ projectMenu: null }), []);
  const row = useStore((s) => (s.projectMenu?.chat ? (s.list?.rows.find((r) => r.id === s.projectMenu!.chat) ?? (s.detail?.row.id === s.projectMenu.chat ? s.detail.row : undefined)) : undefined));
  if (!menu || (menu.id && !project) || (menu.chat && !row)) return null;
  if (menu.chat) return <PopMenu key={menu.chat} label="Move to a project" items={chatItems(row!, all ?? [])} x={menu.x} y={menu.y} close={close} />;
  if (menu.group) return <PopMenu key={menu.group} label={menu.group} items={groupItems(menu.group)} x={menu.x} y={menu.y} close={close} />;
  const onServers = (servers ?? []).map((s): MenuItem => ({ icon: "hard-drive", title: `Open a folder on ${s.name}…`, hint: "Its chats work on that server", run: () => openServerFolder(s) }));
  return <PopMenu key={menu.id ?? "add"} label={project ? project.label : "Add a project"} items={project ? projectItems(project, all ?? [], view?.projects.find((x) => x.id === project.id)) : [...ADD.slice(0, 2), ...onServers, ...ADD.slice(2)]} x={menu.x} y={menu.y} close={close} />;
}

const heightOf = (items: MenuItem[]) => items.reduce((h, it) => h + (it.hint ? 44 : 28), 10);
const MENU_WIDTH = 272;

function Row({ it, active, open, ticks, onEnter, onPick }: { it: MenuItem; active: boolean; open?: boolean; ticks?: boolean; onEnter: () => void; onPick: () => void }) {
  return (
    <button
      type="button"
      role={it.checked === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={it.checked}
      aria-haspopup={it.sub ? "menu" : undefined}
      aria-expanded={it.sub ? !!open : undefined}
      tabIndex={-1}
      className={`menu-item${it.hint ? " two-line" : ""}${it.destructive ? " destructive" : ""}`}
      data-active={active}
      data-open={open || undefined}
      onMouseEnter={onEnter}
      onClick={onPick}
    >
      {it.checked ? <Icon name="check" /> : it.icon ? <Icon name={it.icon} /> : ticks ? <span className="menu-tick" /> : null}
      {it.hint ? (
        <span className="text">
          <span className="ellipsis">{it.title}</span>
          <span className="hint ellipsis">{it.hint}</span>
        </span>
      ) : (
        <span className="ellipsis">{it.title}</span>
      )}
      {it.shortcut && <span className="shortcut">{it.shortcut}</span>}
      {it.sub && <Icon name="chevron-right" size={14} className="menu-more" />}
    </button>
  );
}

/** A menu in the sidebar, where it was asked for. One of its items can open a second one beside it. */
export function PopMenu({ label, items, x, y, close }: { label: string; items: MenuItem[]; x: number; y: number; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  // Which item's own menu is open, where the keys are in it (null: still in the first), and the name being typed.
  const [open, setOpen] = useState<number | null>(null);
  const [inSub, setInSub] = useState<number | null>(null);
  const [asking, setAsking] = useState<MenuItem | null>(null);
  useDismiss(ref, true, close);
  useEffect(() => {
    setActive(0);
    setOpen(null);
    setInSub(null);
    setAsking(null);
    main.current?.focus();
  }, [x, y]);
  const pick = (it: MenuItem, i: number) => {
    if (it.sub) {
      setOpen(i);
      return setInSub(0);
    }
    if (it.ask) return setAsking(it);
    close();
    it.run();
  };
  const back = () => {
    setAsking(null);
    setInSub(null);
    main.current?.focus();
  };
  const left = Math.max(8, Math.min(x, window.innerWidth - MENU_WIDTH - 16));
  const top = Math.max(8, Math.min(y, window.innerHeight - heightOf(items) - 8));
  const sub = open === null ? null : (items[open]?.sub ?? null);
  // Beside its item, on the side with room.
  const subLeft = left + MENU_WIDTH * 2 + 12 <= window.innerWidth ? left + MENU_WIDTH + 4 : Math.max(8, left - MENU_WIDTH - 4);
  const subTop = sub ? Math.max(8, Math.min(top + heightOf(items.slice(0, open!)) - 10, window.innerHeight - heightOf(sub) - 8)) : 0;
  const list = inSub === null || !sub ? items : sub;
  const at = inSub ?? active;
  const go = (i: number) => {
    if (inSub !== null) return setInSub(i);
    setActive(i);
    setOpen(null);
  };
  return (
    <div
      ref={ref}
      onKeyDown={(e) => {
        // The menu's keys are its own: Delete or F2 here must never reach the selected chat.
        e.stopPropagation();
        if (asking) {
          if (e.key === "Escape") {
            e.preventDefault();
            setAsking(null);
            main.current?.focus();
          }
          return;
        }
        if ((e.key === "Escape" || e.key === "ArrowLeft") && inSub !== null) {
          e.preventDefault();
          back();
        } else if (e.key === "Escape" || e.key === "Tab") {
          e.preventDefault();
          close();
          document.querySelector<HTMLElement>(".sb-header-action")?.focus();
        } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          go((at + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length);
        } else if (e.key === "ArrowRight" && list[at].sub) {
          e.preventDefault();
          pick(list[at], at);
        } else if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          pick(list[at], at);
        } else if (e.key === "F2") {
          const rename = items.findIndex((it) => it.shortcut === "F2");
          if (rename >= 0) pick(items[rename], rename);
        }
      }}
    >
      <div className="menu context project-menu" role="menu" aria-label={label} ref={main} tabIndex={-1} style={{ left, top }}>
        {items.map((it, i) =>
          asking === it ? (
            <NameRow
              key={it.title}
              it={it}
              done={(name) => {
                close();
                if (name) it.run(name);
              }}
            />
          ) : (
          <Row
            key={it.title}
            ticks={items.some((x) => x.checked !== undefined)}
            it={it}
            active={inSub === null && i === active}
            open={i === open}
            onEnter={() => {
              if (asking) return;
              setActive(i);
              setInSub(null);
              setOpen(it.sub ? i : null);
            }}
            onPick={() => pick(it, i)}
          />
          ),
        )}
      </div>
      {sub && (
        <div className="menu context project-menu project-submenu" role="menu" aria-label={items[open!].title} style={{ left: subLeft, top: subTop }}>
          {sub.map((it, i) =>
            asking === it ? (
              <NameRow
                key={it.title}
                it={it}
                done={(name) => {
                  close();
                  if (name) it.run(name);
                }}
              />
            ) : (
              <Row key={it.title} it={it} ticks active={!asking && i === inSub} onEnter={() => !asking && setInSub(i)} onPick={() => pick(it, i)} />
            ),
          )}
        </div>
      )}
    </div>
  );
}

/** An item that asks for a name, while it's being typed. */
function NameRow({ it, done }: { it: MenuItem; done: (name: string) => void }) {
  const [name, setName] = useState(it.given ?? "");
  return (
    <div className="menu-item menu-name">
      <Icon name={it.icon} />
      <input className="rename-input" autoFocus value={name} maxLength={40} placeholder={it.ask} aria-label={it.ask} spellCheck={false} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && name.trim() && done(name.trim())} />
    </div>
  );
}

const ADD: MenuItem[] = [
  { icon: "plus", title: "New project…", hint: "Makes an empty folder for it", run: () => useStore.setState({ newProject: true }) },
  { icon: "folder-open", title: "Open a folder…", hint: `Use one that’s already on this ${pcWord()}`, run: () => void openProjectFolder() },
  { icon: "layers", title: "Tidy up projects…", hint: "AI suggests, you decide", run: () => useStore.setState({ tidying: true }) },
  { icon: "cloud-download", title: "Bring in earlier chats…", hint: "From coding tools or exported files", run: () => useStore.setState({ importingChats: true }) },
];

/** The groups there are, in the sidebar's order, with what's in each. */
export function groupsOf(projects: ProjectSummary[]): { name: string; projects: ProjectSummary[] }[] {
  const groups = new Map<string, ProjectSummary[]>();
  for (const p of projects) if (p.group) groups.set(p.group, [...(groups.get(p.group) ?? []), p]);
  return [...groups].map(([name, list]) => ({ name, projects: list }));
}

/** "Work, Personal": two names, and how many more there are. */
const some = (names: string[], n = 3) => (names.length > n ? `${names.slice(0, n).join(", ")} and ${names.length - n} more` : names.join(", "));

const count = (n: number) => `${n.toLocaleString("en")} ${n === 1 ? "chat" : "chats"}`;

/** Changes the list at once, and offers to put it back. */
async function change(choice: TidyChoice, text: string) {
  const { toast } = useStore.getState();
  try {
    const r = await api.project.tidyApply(choice);
    if (!r.ok) return toast({ text: r.err ?? "It couldn’t be changed.", icon: "alert" });
    toast({ text, icon: "check", actionLabel: "Undo", onAction: () => void undo(r.undo!), durationMs: 20_000 });
  } catch (e) {
    toast({ text: errorText(e), icon: "alert" });
  }
}

/** Where a chat can go (Figma T4). */
function chatItems(row: { id: string; title: string; projectId: string }, all: ProjectSummary[]): MenuItem[] {
  const to = (where: { projectId?: string; newName?: string }, label: string) => void change({ chats: [{ chatId: row.id, ...where }] }, `Moved “${row.title}” to ${label}`);
  return [
    ...all.filter((p) => p.kind !== "home" && !p.server).map((p) => ({ icon: "", title: p.label, ...(p.group ? { hint: p.group } : {}), checked: p.id === row.projectId, run: () => p.id !== row.projectId && to({ projectId: p.id }, p.label) })),
    { icon: "messages-square", title: "Not in a project", checked: row.projectId === "folder:_home", run: () => row.projectId !== "folder:_home" && to({ projectId: "folder:_home" }, "“Not in a project”") },
    { icon: "plus", title: "New project…", hint: "Name it anything", ask: "Name of the project", run: (name?: string) => name && to({ newName: name }, name) },
  ];
}

function groupItems(group: string): MenuItem[] {
  const save = (name: string | null) => void api.project.renameGroup(group, name).then((r) => !r.ok && useStore.getState().toast({ text: r.err ?? "It couldn’t be changed.", icon: "alert" }));
  return [
    { icon: "pencil", title: "Rename…", hint: "Changes on all your PCs", ask: "Name of the group", given: group, run: (name?: string) => name && save(name) },
    { icon: "x", title: "Remove the group", hint: "Its projects stay in the list", run: () => save(null) },
  ];
}

/** "84 GB, about 11 hours to upload" */
function uploadHint(f: FollowProject): string {
  if (!f.size) return "See what goes up first";
  const { files, bytes, minutes } = f.size;
  return [files > 20_000 && bytes < 2e9 ? plural(files, "file") : sizeOf(bytes), minutes >= 100 ? `about ${plural(Math.round(minutes / 60), "hour")} to upload` : minutes >= 5 ? `about ${minutes} minutes to upload` : null].filter(Boolean).join(", ");
}

function projectItems(p: ProjectSummary, all: ProjectSummary[], files?: FollowProject): MenuItem[] {
  const failed = (r: { ok: boolean; err?: string }) => void (!r.ok && useStore.getState().toast({ text: r.err ?? "It couldn’t be changed.", icon: "alert" }));
  if (p.kind === "home")
    return [
      { icon: "square-pen", title: "New chat", hint: "Starts in your home folder", run: () => useStore.getState().startDraft(p.id) },
      ...(p.count ? [{ icon: "layers", title: "Sort these chats…", hint: "AI suggests, you decide", run: () => useStore.getState().openSort() }] : []),
    ];
  // (One on a server has only a stand-in here: nothing to show.)
  const here = !!p.folder && !p.server;
  const groups = groupsOf(all);
  const beside = all.filter((x) => x.kind !== "home" && !x.server && (x.group ?? null) === (p.group ?? null));
  const at = beside.findIndex((x) => x.id === p.id);
  const group = (name: string | null) => void api.project.group(p.id, name).then(failed);
  const others = groups.map((g) => g.name);
  const into = p.server ? [] : all.filter((x) => x.kind !== "home" && !x.server && x.id !== p.id);
  const keep = !!files && files.state === "off" && !files.cannot;
  return [
    ...(keep ? [{ icon: "cloud-upload", title: `Keep it on every ${pcWord()}…`, hint: uploadHint(files!), run: () => useStore.setState({ following: { id: p.id } }) }] : []),
    { icon: "square-pen", title: "New chat here", hint: p.server ? `Starts in its folder on ${p.server.name}` : p.away ? "You can chat before its files are here" : "Starts in its folder", run: () => useStore.getState().startDraft(p.id) },
    // (A server's folder is this PC's own to list: no group on the others.)
    ...(p.server
      ? []
      : [
          {
            icon: "layers",
            title: "Move to a group",
            hint: others.length ? (others.length > 2 ? `${others.slice(0, 2).join(", ")}, another or a new one` : `${others.join(", ")} or a new one`) : "Make the first one",
            run: () => {},
            sub: [
              ...groups.map((g) => ({ icon: "", title: g.name, hint: some(g.projects.map((x) => x.label)), checked: g.name === p.group, run: () => group(g.name) })),
              { icon: "plus", title: "New group…", hint: "Name it anything", ask: "Name of the group", run: (name?: string) => name && group(name) },
              ...(p.group ? [{ icon: "x", title: `Take out of ${p.group}`, hint: "Stays in the sidebar, in no group", run: () => group(null) }] : []),
            ],
          },
        ]),
    ...(into.length
      ? [{ icon: "folder", title: "Combine with", hint: "Puts its chats in another project", run: () => {}, sub: into.map((x) => ({ icon: "folder", title: x.label, hint: [x.group, count(x.count)].filter(Boolean).join(", "), run: () => void change({ combine: [{ id: p.id, to: x.id }] }, `${p.label} is in ${x.label} now`) })) }]
      : []),
    ...(p.combined?.length
      ? [{ icon: "layers", title: "Take out again", hint: some(p.combined.map((c) => c.label)), run: () => {}, sub: p.combined.map((c) => ({ icon: "folder", title: c.label, hint: "A project of its own again, with its chats", run: () => void api.project.split(c.id).then(failed) })) }]
      : []),
    { icon: "pencil", title: "Rename…", hint: p.server ? `Only on this ${pcWord()}` : "Changes on all your PCs", shortcut: "F2", run: () => useStore.setState({ renamingProject: p.id }) },
    ...(at > 0 ? [{ icon: "arrow-up", title: "Move up", run: () => void api.project.move(p.id, -1) }] : []),
    ...(at >= 0 && at < beside.length - 1 ? [{ icon: "arrow-down", title: "Move down", run: () => void api.project.move(p.id, 1) }] : []),
    ...(here ? [{ icon: "folder-open", title: isMac() ? "Show in Finder" : "Show in File Explorer", run: () => void showProjectFolder(p.id) }] : []),
    ...(p.server ? [] : [{
      icon: "folder-open", title: "Change folder…", hint: `Choose where this project lives on this ${pcWord()}`,
      run: () => void api.project.changeFolder(p.id).then(failed, (e) => failed({ ok: false, err: errorText(e) })),
    }]),
    ...(p.away && !p.server
      ? [
          {
            icon: "folder-open",
            title: `It’s already on this ${pcWord()}…`,
            hint: "Choose its folder",
            run: () =>
              void api.follow.bringPick(p.id).then((r) => {
                const at = r?.find((x) => x.id === p.id);
                if (at?.from === "git" || at?.from === "saved") void api.follow.bring([p.id]);
              }, (e) => useStore.getState().toast({ text: errorText(e), icon: "alert" })),
          },
        ]
      : []),
    ...(p.server || keep || p.away ? [] : [{ icon: "cloud-upload", title: `Files on every ${pcWord()}…`, hint: "What goes up, and what stays here", run: () => useStore.setState({ following: { id: p.id } }) }]),
    ...(p.count && !p.server
      ? [
          { icon: "archive", title: "Archive", hint: `Its ${count(p.count)} can still be searched`, run: () => void change({ archive: [p.id] }, `Archived ${p.label}`) },
          { icon: "x", title: "Take off the list", hint: `Its ${count(p.count)} ${p.count === 1 ? "goes" : "go"} to “Not in a project”`, run: () => void change({ off: [p.id] }, `${p.label} is off the list. Its folder is still there.`) },
        ]
      : []),
    // (Its folder and everything in it stay.)
    ...(p.added && !p.count
      ? [
          {
            icon: "x",
            title: "Remove from the list",
            destructive: true,
            run: () => {
              const s = useStore.getState();
              if (s.scope.kind === "project" && s.scope.id === p.id) {
                useStore.setState({ draft: null });
                s.setScope({ kind: "all" });
              }
              void api.project.remove(p.id).then(() => s.toast({ text: `${p.label} is off the list.${p.away ? "" : " Its folder is still there."}`, icon: "check" }));
            },
          },
        ]
      : []),
  ];
}

/** A project's name in the sidebar while it is being renamed. */
export function ProjectRenameInput({ project }: { project: ProjectSummary }) {
  const [name, setName] = useState(project.label);
  const done = useRef(false);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    useStore.setState({ renamingProject: null });
    if (save && name.trim() !== project.label) void api.project.rename(project.id, name).then((r) => !r.ok && useStore.getState().toast({ text: r.err ?? "It couldn’t be renamed.", icon: "alert" }));
  };
  return (
    <input
      className="rename-input"
      autoFocus
      value={name}
      maxLength={80}
      aria-label="Project name"
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setName(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") finish(true);
        if (e.key === "Escape") finish(false);
      }}
      onBlur={() => finish(true)}
    />
  );
}

/** New project (Figma A4): a name, and where its empty folder goes. */
export function NewProjectSheet() {
  const open = useStore((s) => s.newProject);
  return open ? <Sheet /> : null;
}

function Sheet() {
  const id = useId();
  const [name, setName] = useState("");
  const [place, setPlace] = useState<{ parent: string; shown: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [everywhere, setEverywhere] = useState(true);
  const canSave = !!useFollow()?.canSaveNew;
  const input = useRef<HTMLInputElement>(null);
  const close = () => useStore.setState({ newProject: false });
  useEffect(() => {
    void api.project.place(false).then(setPlace);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const clean = name.replace(/\s+/g, " ").trim();
  const create = async () => {
    if (!clean || !place || busy) return;
    setBusy(true);
    try {
      const r = await api.project.create(clean, place.parent);
      if (!r.ok || !r.id) {
        setError(r.err ?? "It couldn’t be made.");
        input.current?.focus();
        return;
      }
      close();
      const made = r.id;
      if (!everywhere) void api.follow.leave(made).catch(() => {});
      if (canSave && everywhere) void api.follow.add([{ id: made, choices: {} }]).then((a) => !a.ok && useStore.getState().toast({ text: a.err ?? "Its files stay on this computer for now.", icon: "alert", actionLabel: "See", onAction: () => useStore.setState({ following: { id: made } }) }), () => {});
      await useStore.getState().openProject(made, null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const sep = place?.parent.includes("\\") ? "\\" : "/";
  const shown = place ? `${place.shown}${clean ? `${place.shown.endsWith(sep) ? "" : sep}${clean}` : ""}` : "";
  // Tab stays inside (it's modal).
  const trap = (e: React.KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== "Tab") return;
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>("input:not([readonly]), button:not(:disabled)")];
    const at = items.indexOf(document.activeElement as HTMLElement);
    e.preventDefault();
    items[(at + (e.shiftKey ? items.length - 1 : 1) + items.length) % items.length]?.focus();
  };
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <form
        className="s-dialog new-project"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-why`}
        onKeyDown={trap}
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <h2 id={`${id}-title`}>New project</h2>
        <p className="s-detail" id={`${id}-why`}>{`A project is a folder on this ${pcWord()}. Its chats sit together, and their files go there.`}</p>
        <div className="s-field">
          <label className="s-label" htmlFor={`${id}-name`}>
            Name
          </label>
          <input
            id={`${id}-name`}
            ref={input}
            autoFocus
            value={name}
            maxLength={80}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={!!error}
            aria-describedby={`${id}-hint`}
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
          />
          <span className="s-detail" id={`${id}-hint`} role={error ? "alert" : undefined} data-error={!!error}>
            {error ?? "You can rename it later without moving the folder."}
          </span>
        </div>
        <div className="s-field">
          <label className="s-label" htmlFor={`${id}-where`}>
            Where
          </label>
          <div className="new-project-where">
            <input id={`${id}-where`} readOnly tabIndex={-1} value={shown} title={shown} />
            <Button
              onClick={() =>
                void api.project.place(true).then((p) => {
                  if (p) {
                    setPlace(p);
                    setError(null);
                  }
                  input.current?.focus();
                })
              }
            >
              Change…
            </Button>
          </div>
        </div>
        {canSave && (
          <div className="new-project-keep">
            <div className="s-text">
              <div className="s-label">Keep it on every PC</div>
              <div className="s-detail">Its files go to a private place on your GitHub.</div>
            </div>
            <Toggle label="Keep it on every PC" checked={everywhere} onChange={setEverywhere} />
          </div>
        )}
        <div className="s-actions-row">
          <Button kind="plain" onClick={close}>
            Cancel
          </Button>
          <button type="submit" className="btn btn-primary" disabled={!clean || !place || busy}>
            Create
          </button>
        </div>
      </form>
    </div>
  );
}
