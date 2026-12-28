// "Tidy up your projects" (Figma T2): what the AI suggests for the whole list, a line for each idea.
// Any line, or one project or chat in it, can go another way or stay; nothing changes until the button.

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ProjectSummary, TidyChoice, TidyLook } from "../../shared/types";
import { Icon } from "../components/Icon";
import { Picker, type PickerOption } from "../components/Picker";
import { Button, Spinner } from "../components/controls";
import { api } from "../lib/api";
import { useStore } from "../lib/store";
import { NONE, chats, errorText, read, simpler, undo, why } from "./SortChats";

// What a picker holds: what happens to a project or a chat.
const KEEP = "keep";
const ARCHIVE = "archive";
const OFF = "off";
const INTO = "into:";
const NEW = "new:";
const NAME = "name:";
const GROUP = "group:";

interface Item {
  id: string;
  title: string;
  sub?: string;
  /** (chat) The project it is in now. */
  from?: string;
}
interface Line {
  kind: "project" | "chat" | "rename" | "group";
  title: string;
  sub: string;
  items: Item[];
  value: string;
  /** (group) New projects in it, by name. */
  news?: string[];
}

export function TidyProjects() {
  const open = useStore((s) => s.tidying);
  return open ? <Sheet /> : null;
}

const projects = (n: number) => `${n} ${n === 1 ? "project" : "projects"}`;
const icon = (v: string) => (v === KEEP ? "check" : v === ARCHIVE ? "archive" : v === OFF ? "x" : v === NONE ? "messages-square" : v.startsWith(NEW) ? "plus" : v.startsWith(NAME) ? "pencil" : v.startsWith(GROUP) ? "layers" : "folder");

function linesOf(l: TidyLook, label: (id: string) => string): Line[] {
  const of = (list: { id: string; label: string; count?: number; reason?: string }[]) => list.map((p) => ({ id: p.id, title: p.label, sub: [p.count ? chats(p.count) : "", p.reason ?? ""].filter(Boolean).join(" · ") }));
  const many = (value: string, items: Item[], sub: string): Line[] => (items.length ? [{ kind: "project", title: items.length === 1 ? items[0].title : projects(items.length), sub: items.length === 1 ? (items[0].sub || sub) : sub, items, value }] : []);
  return [
    ...l.combine.flatMap((c) => many(c.to ? INTO + c.to : NEW + c.newName, of(c.projects), c.reason || "They belong together").map((x) => ({ ...x, sub: c.reason || x.sub }))),
    ...l.chats.map((g): Line => ({ kind: "chat", title: g.chats.length === 1 ? g.chats[0].title : chats(g.chats.length), sub: why(g, label), items: g.chats.map((c) => ({ id: c.id, title: c.title, ...(c.from ? { from: c.from, sub: `Now in ${label(c.from)}` } : {}) })), value: g.projectId === NONE || !(g.projectId || g.newName) ? NONE : g.projectId ? INTO + g.projectId : NEW + g.newName })),
    ...l.rename.map((r): Line => ({ kind: "rename", title: r.label, sub: r.reason || "A clearer name", items: [{ id: r.id, title: r.label }], value: NAME + r.name })),
    ...many(ARCHIVE, of(l.archive), "You seem to have finished with these"),
    ...many(OFF, of(l.off), "No chats in them").map((x) => ({ ...x, sub: x.items.length === 1 ? "No chats in it" : x.sub })),
    ...l.groups.map((g): Line => ({ kind: "group", title: [...g.ids.map(label), ...g.news].join(", "), sub: "Together under one name", items: g.ids.map((id) => ({ id, title: label(id) })), news: g.news, value: GROUP + g.name })),
  ];
}

function Sheet() {
  const id = useId();
  // (As the list was when it was looked at: the suggestions are about that one.)
  const [listed] = useState(() => (useStore.getState().sidebar?.projects ?? []).filter((p: ProjectSummary) => p.kind !== "home" && !p.server));
  const [found, setFound] = useState<TidyLook | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asked, setAsked] = useState(0);
  const [to, setTo] = useState<string[]>([]);
  const [own, setOwn] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const close = () => useStore.setState({ tidying: false });
  const label = (pid: string) => listed.find((p) => p.id === pid)?.label ?? pid.replace(/^folder:/, "").split("/").pop() ?? pid;

  useEffect(() => {
    let live = true;
    box.current?.focus();
    api.project.tidyLook().then(
      (r) => {
        if (!live) return;
        setTo(linesOf(r, label).map((l) => l.value));
        setFound(r);
      },
      (e) => live && setError(errorText(e)),
    );
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && close();
    window.addEventListener("keydown", onKey);
    return () => {
      live = false;
      window.removeEventListener("keydown", onKey);
    };
  }, [asked]);
  const again = () => {
    setFound(null);
    setError(null);
    setOwn({});
    setOpen({});
    setAsked((n) => n + 1);
  };

  const lines = useMemo(() => (found ? linesOf(found, label) : []), [found]);
  const options = (l: Line): PickerOption<string>[] => {
    if (l.kind === "rename") return [{ value: l.value, label: l.value.slice(NAME.length) }, { value: KEEP, label: "Keep its name" }];
    if (l.kind === "group") return [{ value: l.value, label: `Group: ${l.value.slice(GROUP.length)}` }, { value: KEEP, label: "No group" }];
    const news = [...new Set(lines.flatMap((x) => (x.value.startsWith(NEW) ? [x.value] : [])))].map((v) => ({ value: v, label: `New: ${v.slice(NEW.length)}` }));
    const mine = new Set(l.kind === "project" ? l.items.map((x) => x.id) : []);
    return [
      ...(l.kind === "chat" ? [...(l.items.some((x) => x.from) ? [{ value: KEEP, label: l.items.length > 1 ? "Leave where they are" : "Leave where it is" }] : []), { value: NONE, label: "Not in a project" }] : [{ value: KEEP, label: "Leave as it is" }, { value: ARCHIVE, label: "Archive" }, { value: OFF, label: "Take off the list" }]),
      ...news,
      ...listed.filter((p) => !mine.has(p.id) || l.items.length > 1).map((p) => ({ value: INTO + p.id, label: p.label })),
    ];
  };

  const choice = useMemo(() => {
    const c = { combine: [], chats: [], off: [], archive: [], rename: [], groups: [] } as Omit<Required<TidyChoice>, "look">;
    lines.forEach((l, i) => {
      if (l.kind === "group") return void (to[i] !== KEEP && c.groups.push({ name: to[i].slice(GROUP.length), ids: l.items.map((x) => x.id), news: l.news ?? [] }));
      for (const x of l.items) {
        const v = own[x.id] ?? to[i];
        const where = v.startsWith(NEW) ? { newName: v.slice(NEW.length) } : null;
        if (v === KEEP || v === INTO + x.id || (v === NONE && !x.from)) continue;
        if (v === NONE) c.chats.push({ chatId: x.id, projectId: NONE });
        else if (l.kind === "chat") c.chats.push({ chatId: x.id, ...(where ?? { projectId: v.slice(INTO.length) }) });
        else if (v === ARCHIVE) c.archive.push(x.id);
        else if (v === OFF) c.off.push(x.id);
        else if (v.startsWith(NAME)) c.rename.push({ id: x.id, name: v.slice(NAME.length) });
        else c.combine.push({ id: x.id, ...(where ?? { to: v.slice(INTO.length) }) });
      }
    });
    return c;
  }, [lines, to, own]);
  const none = !Object.values(choice).some((x) => x.length);
  const news = new Set([...choice.combine, ...choice.chats].flatMap((x) => (x.newName ? [x.newName] : [])));
  const after = listed.length - new Set([...choice.combine.map((x) => x.id), ...choice.off, ...choice.archive]).size + news.size;

  const go = async () => {
    if (busy || none) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.project.tidyApply({ ...choice, look: found?.look });
      if (!r.ok) return setError(r.err ?? "They couldn’t be changed.");
      close();
      useStore.getState().toast({ text: `Tidied up. ${after === listed.length ? "" : `${projects(listed.length)} became ${after}. `}No files moved.`, icon: "check", actionLabel: "Undo", onAction: () => void undo(r.undo!, true), durationMs: 60_000 });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const where = (l: Line, value: string, onChange: (v: string) => void, name: string) => (
    <>
      <Icon name="arrow-right" size={14} className="sort-arrow" />
      <Picker className="sort-to" label={name} value={value} options={options(l)} onChange={onChange} disabled={busy} leading={<Icon name={icon(value)} size={14} />} />
    </>
  );
  // Tab stays inside (it's modal).
  const trap = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab") return;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled)")];
    const at = all.indexOf(document.activeElement as HTMLElement);
    e.preventDefault();
    all[(at + (e.shiftKey ? (at < 0 ? 0 : -1) : 1) + all.length) % all.length]?.focus();
  };
  const sub = !found
    ? error
      ? ""
      : "Reading through your projects and chats. It can take a minute or two."
    : !lines.length
      ? found.by === "ai" ? (found.unread ? `${read(found)}There’s nothing to change among them.` : "They look tidy already.") : `${simpler(found)} It found nothing to change.`
      : `${read(found)}${after < listed.length ? `${projects(listed.length)} become ${after}. ` : ""}${found.by === "ai" ? `${found.who ?? "Pigeon"} suggested this from what your chats are about.` : simpler(found)}`;

  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && !busy && close()}>
      <div className="s-dialog sort-chats tidy" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={`${id}-sub`} tabIndex={-1} ref={box} onKeyDown={trap}>
        <div>
          <h2 id={`${id}-title`}>Tidy up your projects</h2>
          <p className="s-detail" id={`${id}-sub`} role="status">
            {sub}
          </p>
        </div>
        {!found && !error && (
          <div className="sort-wait">
            <Spinner />
          </div>
        )}
        {!!lines.length && (
          <div className="sort-list scroll">
            {lines.map((l, i) => {
              const more = l.kind !== "group" && l.items.length > 1;
              const text = (
                <span className="text">
                  <span className="t1 ellipsis" title={l.title}>{l.title}</span>
                  <span className="t2 ellipsis" title={l.sub}>{l.sub}</span>
                </span>
              );
              return (
                <div key={i} role="group" aria-label={`${l.title}. ${l.sub}`}>
                  <div className="sort-row">
                    {more ? (
                      <button type="button" className="sort-open" aria-expanded={!!open[i]} onClick={() => setOpen((o) => ({ ...o, [i]: !o[i] }))}>
                        <Icon name={open[i] ? "chevron-down" : "chevron-right"} size={12} />
                        {text}
                      </button>
                    ) : (
                      <div className="sort-open only">{text}</div>
                    )}
                    {where(
                      l,
                      to[i],
                      (v) => {
                        // The whole line: also what went its own way.
                        setTo((x) => x.map((y, k) => (k === i ? v : y)));
                        setOwn((o) => Object.fromEntries(Object.entries(o).filter(([c]) => !l.items.some((x) => x.id === c))));
                      },
                      `What happens to ${l.title}`,
                    )}
                  </div>
                  {more &&
                    open[i] &&
                    l.items.map((x) => (
                      <div key={x.id} className="sort-row one">
                        <Icon name={l.kind === "chat" ? "message-square" : "folder"} size={14} />
                        <span className="text">
                          <span className="t1 ellipsis" title={x.title}>{x.title}</span>
                          {x.sub && <span className="t2 ellipsis" title={x.sub}>{x.sub}</span>}
                        </span>
                        {where(l, own[x.id] ?? to[i], (v) => setOwn((o) => ({ ...o, [x.id]: v })), `What happens to ${x.title}`)}
                      </div>
                    ))}
                </div>
              );
            })}
          </div>
        )}
        {error && (
          <p className="s-detail" role="alert" data-error="true">
            {error}
          </p>
        )}
        {!!lines.length && <p className="s-detail">Nothing is deleted and no files move. Archived chats can still be searched, and you can undo it all.</p>}
        <div className="s-actions-row">
          <Button kind="plain" onClick={close}>
            {found && !lines.length ? "Close" : "Not now"}
          </Button>
          {(found ? found.by !== "ai" : !!error) && (
            <Button kind="plain" onClick={again} disabled={busy}>
              Ask again
            </Button>
          )}
          {!!lines.length && (
            <button type="button" className="btn btn-primary" disabled={busy || none} onClick={() => void go()}>
              Tidy up
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
