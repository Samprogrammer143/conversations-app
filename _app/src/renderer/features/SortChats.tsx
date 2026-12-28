// "Where should these chats go?" (Figma P3): the chats that aren't in a project, grouped by
// the AI's suggestion (or, without one, Pigeon's guess by words and files). A whole group or a single chat can go elsewhere, and nothing changes
// until the button.

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ProjectSummary, SortChoice, SortGroup, SuggestedBy } from "../../shared/types";
import { Icon } from "../components/Icon";
import { Picker, type PickerOption } from "../components/Picker";
import { Button, Spinner } from "../components/controls";
import { api } from "../lib/api";
import { useStore } from "../lib/store";

export const NONE = "folder:_home";
/** A project that would be made: its name after this. */
export const NEW = "new:";
const FIRST = 2;
const MORE = 100;

export const chats = (n: number) => `${n.toLocaleString("en")} ${n === 1 ? "chat" : "chats"}`;
export const errorText = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': Error: /, "");

export function SortChats() {
  const open = useStore((s) => s.sorting);
  // (New chats that went to their project by themselves: main/auto-sort.ts.)
  useEffect(() => api.on("chats-sorted", (t) => void useStore.getState().toast({ text: t.text, icon: "check", actionLabel: "Undo", onAction: () => void undo(t.undo), durationMs: 20_000 })), []);
  return open ? <Sheet /> : null;
}

const guess = (g: SortGroup) => g.projectId ?? (g.newName ? NEW + g.newName : NONE);

export function why(g: SortGroup, label: (id: string) => string): string {
  if (g.why === "files") return `They changed files in ${label(g.projectId!)}`;
  if (g.why === "like") return `Similar to the chats in ${label(g.projectId!)}`;
  if (g.why === "claude") return g.reason || "They belong there";
  if (g.why === "theme") return `All about ${g.about}, which has no project yet`;
  return "Not sure, so they stay where they are";
}

function Sheet() {
  const id = useId();
  const projects = useStore((s) => s.sidebar?.projects) as ProjectSummary[] | undefined;
  const [found, setFound] = useState<({ total: number; groups: SortGroup[] } & SuggestedBy) | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Where each group goes, and the chats that go somewhere else than their group.
  const [to, setTo] = useState<string[]>([]);
  const [own, setOwn] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<Record<number, boolean>>({ 0: true });
  const [shown, setShown] = useState<Record<number, number>>({});
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const close = () => useStore.setState({ sorting: false });

  useEffect(() => {
    let live = true;
    box.current?.focus();
    api.project.sortLook().then(
      (r) => {
        if (!live) return;
        setTo(r.groups.map(guess));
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
  }, []);

  const label = (pid: string) => projects?.find((p) => p.id === pid)?.label ?? pid.replace(/^folder:/, "").split("/").pop() ?? pid;
  const options = useMemo((): PickerOption<string>[] => {
    const list = (projects ?? []).filter((p) => p.kind !== "home" && !p.server);
    const news = [...new Set((found?.groups ?? []).flatMap((g) => (g.newName ? [g.newName] : [])))];
    return [
      { value: NONE, label: "Not in a project" },
      ...news.map((n) => ({ value: NEW + n, label: `New: ${n}` })),
      ...list.filter((p) => !p.group).map((p) => ({ value: p.id, label: p.label })),
      ...[...new Set(list.flatMap((p) => (p.group ? [p.group] : [])))].flatMap((group) => list.filter((p) => p.group === group).map((p) => ({ value: p.id, label: p.label, group }))),
    ];
  }, [projects, found]);

  const choices: SortChoice[] = (found?.groups ?? []).flatMap((g, i) =>
    g.chats.flatMap((c) => {
      const v = own[c.id] ?? to[i];
      return v === NONE ? [] : [v.startsWith(NEW) ? { chatId: c.id, newName: v.slice(NEW.length) } : { chatId: c.id, projectId: v }];
    }),
  );

  const move = async () => {
    if (busy || !choices.length) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.project.sortApply(choices);
      if (!r.ok) return setError(r.err ?? "They couldn’t be moved.");
      close();
      useStore.getState().toast({ text: `Moved ${chats(r.moved ?? 0)}`, icon: "check", actionLabel: "Undo", onAction: () => void undo(r.undo!), durationMs: 20_000 });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const where = (value: string, onChange: (v: string) => void, name: string) => (
    <>
      <Icon name="arrow-right" size={14} className="sort-arrow" />
      <Picker className="sort-to" label={name} value={value} options={options} onChange={onChange} disabled={busy} leading={<Icon name={value === NONE ? "messages-square" : value.startsWith(NEW) ? "plus" : "folder"} size={14} />} />
    </>
  );

  // Tab stays inside (it's modal).
  const trap = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab") return;
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled)")];
    const at = items.indexOf(document.activeElement as HTMLElement);
    e.preventDefault();
    items[(at + (e.shiftKey ? (at < 0 ? 0 : -1) : 1) + items.length) % items.length]?.focus();
  };

  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="s-dialog sort-chats" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={`${id}-sub`} tabIndex={-1} ref={box} onKeyDown={trap}>
        <div>
          <h2 id={`${id}-title`}>Where should these chats go?</h2>
          <p className="s-detail" id={`${id}-sub`}>
            {!found ? (error ? "" : "Looking through them. It can take a minute.") : !found.total ? "Every chat is in a project already." : `${chats(found.total)} ${found.total === 1 ? "isn’t" : "aren’t"} in a project. ${found.by === "ai" ? `${found.who ?? "Pigeon"} suggests where they go. ${read(found)}` : simpler(found)}`}
          </p>
        </div>
        {!found && !error && (
          <div className="sort-wait">
            <Spinner />
          </div>
        )}
        {!!found?.groups.length && (
          <div className="sort-list scroll">
            {found.groups.map((g, i) => {
              const n = shown[i] ?? FIRST;
              const rest = g.chats.length - n;
              return (
                <div key={i} role="group" aria-label={`${chats(g.chats.length)}. ${why(g, label)}`}>
                  <div className="sort-row">
                    <button type="button" className="sort-open" aria-expanded={!!open[i]} onClick={() => setOpen((o) => ({ ...o, [i]: !o[i] }))}>
                      <Icon name={open[i] ? "chevron-down" : "chevron-right"} size={12} />
                      <span className="text">
                        <span className="t1">{chats(g.chats.length)}</span>
                        <span className="t2 ellipsis">{why(g, label)}</span>
                      </span>
                    </button>
                    {where(
                      to[i],
                      (v) => {
                        // The whole group: also the ones that went their own way.
                        setTo((l) => l.map((x, k) => (k === i ? v : x)));
                        setOwn((o) => Object.fromEntries(Object.entries(o).filter(([c]) => !g.chats.some((x) => x.id === c))));
                      },
                      `Where these ${chats(g.chats.length)} go`,
                    )}
                  </div>
                  {open[i] &&
                    g.chats.slice(0, n).map((c) => (
                      <div key={c.id} className="sort-row one">
                        <Icon name="message-square" size={14} />
                        <span className="t1 ellipsis" title={c.title}>
                          {c.title}
                        </span>
                        {where(own[c.id] ?? to[i], (v) => setOwn((o) => ({ ...o, [c.id]: v })), `Where “${c.title}” goes`)}
                      </div>
                    ))}
                  {open[i] && rest > 0 && (
                    <div className="sort-row more">
                      <button type="button" onClick={() => setShown((s) => ({ ...s, [i]: n + MORE }))}>
                        Show {Math.min(rest, MORE)} more
                      </button>
                    </div>
                  )}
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
        {!!found?.total && <p className="s-detail">Change a whole group, or open it to change one chat. No files move, and you can undo it.</p>}
        <div className="s-actions-row">
          <Button kind="plain" onClick={close}>
            {found && !found.total ? "Close" : "Not now"}
          </Button>
          {!!found?.total && (
            <button type="button" className="btn btn-primary" disabled={busy || !choices.length} onClick={() => void move()}>
              Move {chats(choices.length)}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Said when there were too many for the AI to read. */
export const read = (s: SuggestedBy) => (s.unread ? `Only your newest chats were read: ${chats(s.unread)} didn’t fit. ` : "");

/** Said when no AI could be asked. */
export const simpler = (s: SuggestedBy) => `${s.problem ?? "The AI didn’t answer"}, so this is a simpler guess from words and files.`;

/** `whole`: it was a tidy-up, with more in it than chats that moved. */
export async function undo(which: number | number[], whole = false) {
  const say = useStore.getState().toast;
  try {
    const r = await api.project.sortUndo(which);
    if (!r.ok) return void say({ text: r.err ?? "That couldn’t be undone.", icon: "alert" });
    if (!r.kept && (whole || !r.back)) return void say({ text: "Everything is back as it was", icon: "check" });
    say({ text: `${chats(r.back ?? 0)} back where ${r.back === 1 ? "it was" : "they were"}${r.kept ? `. ${chats(r.kept)} you changed since ${r.kept === 1 ? "stays" : "stay"}` : ""}`, icon: "check" });
  } catch (e) {
    say({ text: errorText(e), icon: "alert" });
  }
}
