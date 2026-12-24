// Projects in the sidebar (Figma "First run & projects", A3 to A5): the + menu, a project's own
// menu, and the New project sheet. A project shows as soon as it's added, before its first chat.

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ProjectSummary } from "../../shared/types";
import { Icon } from "../components/Icon";
import { Button } from "../components/controls";
import { api } from "../lib/api";
import { isMac } from "../lib/keys";
import { pcWord } from "../lib/platform";
import { useStore } from "../lib/store";
import { openServerFolder } from "./Servers";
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
  run: () => void;
}

/** The menu beside "Projects" (id null), or the one a project opens with a right-click. */
export function ProjectMenu() {
  const menu = useStore((s) => s.projectMenu);
  const project = useStore((s) => (s.projectMenu?.id ? s.sidebar?.projects.find((p) => p.id === s.projectMenu!.id) : undefined));
  const servers = useStore((s) => s.servers);
  const close = useMemo(() => () => useStore.setState({ projectMenu: null }), []);
  if (!menu || (menu.id && !project)) return null;
  const onServers = (servers ?? []).map((s): MenuItem => ({ icon: "hard-drive", title: `Open a folder on ${s.name}…`, hint: "Its chats work on that server", run: () => openServerFolder(s) }));
  return <PopMenu key={menu.id ?? "add"} label={project ? project.label : "Add a project"} items={project ? projectItems(project) : [...ADD.slice(0, 2), ...onServers, ...ADD.slice(2)]} x={menu.x} y={menu.y} close={close} />;
}

/** A menu in the sidebar, where it was asked for. */
export function PopMenu({ label, items, x, y, close }: { label: string; items: MenuItem[]; x: number; y: number; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  useDismiss(ref, true, close);
  useEffect(() => {
    setActive(0);
    ref.current?.focus();
  }, [x, y]);
  const pick = (it: MenuItem) => {
    close();
    it.run();
  };
  const height = items.reduce((h, it) => h + (it.hint ? 44 : 28), 10);
  return (
    <div
      className="menu context project-menu"
      role="menu"
      aria-label={label}
      ref={ref}
      tabIndex={-1}
      style={{ left: Math.max(8, Math.min(x, window.innerWidth - 288)), top: Math.max(8, Math.min(y, window.innerHeight - height - 8)) }}
      onKeyDown={(e) => {
        // The menu's keys are its own: Delete or F2 here must never reach the selected chat.
        e.stopPropagation();
        if (e.key === "Escape" || e.key === "Tab") {
          e.preventDefault();
          close();
          document.querySelector<HTMLElement>(".sb-header-action")?.focus();
        } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          setActive((a) => (a + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length);
        } else if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          pick(items[active]);
        } else if (e.key === "F2") {
          const rename = items.find((it) => it.shortcut === "F2");
          if (rename) pick(rename);
        }
      }}
    >
      {items.map((it, i) => (
        <button key={it.title} type="button" role="menuitem" tabIndex={-1} className={`menu-item${it.hint ? " two-line" : ""}${it.destructive ? " destructive" : ""}`} data-active={i === active} onMouseEnter={() => setActive(i)} onClick={() => pick(it)}>
          <Icon name={it.icon} />
          {it.hint ? (
            <span className="text">
              <span>{it.title}</span>
              <span className="hint">{it.hint}</span>
            </span>
          ) : (
            it.title
          )}
          {it.shortcut && <span className="shortcut">{it.shortcut}</span>}
        </button>
      ))}
    </div>
  );
}

const ADD: MenuItem[] = [
  { icon: "plus", title: "New project…", hint: "Makes an empty folder for it", run: () => useStore.setState({ newProject: true }) },
  { icon: "folder-open", title: "Open a folder…", hint: `Use one that’s already on this ${pcWord()}`, run: () => void openProjectFolder() },
  { icon: "cloud-download", title: "Bring in earlier chats…", hint: "From Claude Code or Codex", run: () => useStore.setState({ importingChats: true }) },
];

function projectItems(p: ProjectSummary): MenuItem[] {
  // (One on a server has only a stand-in here: nothing to show.)
  const here = !!p.folder && p.kind !== "home" && !p.server;
  return [
    { icon: "square-pen", title: "New chat", run: () => useStore.getState().startDraft(p.id) },
    ...(p.kind === "home" ? [] : [{ icon: "pencil", title: "Rename…", shortcut: "F2", run: () => useStore.setState({ renamingProject: p.id }) }]),
    ...(here ? [{ icon: "folder-open", title: isMac() ? "Show in Finder" : "Show in File Explorer", run: () => void showProjectFolder(p.id) }] : []),
    // (Its folder and everything in it stay; one with chats stays for them.)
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
              void api.project.remove(p.id).then(() => s.toast({ text: `${p.label} is off the list. Its folder is still there.`, icon: "check" }));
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
      await useStore.getState().openProject(r.id, null);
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
