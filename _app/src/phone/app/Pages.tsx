// The pages behind the drawer: search, settings, your PCs, people, a server, a project's files;
// and the workspaces' sheet.
import { useEffect, useMemo, useRef, useState } from "react";
import type { FollowProject, FollowView } from "../../shared/follow";
import type { ServerInfo, TeamInfo } from "../../shared/types";
import { Icon } from "../../renderer/components/Icon";
import { Avatar } from "../../renderer/features/People";
import { sizeOf } from "../../renderer/features/setup/Projects";
import { api } from "../../renderer/lib/api";
import { ago, plural } from "../../renderer/lib/format";
import { useStore, visibleRows } from "../../renderer/lib/store";
import { allTokens, findAllWorkspaces, savedWorkspaces, whoAmI, type FoundWorkspace } from "../github";
import { GITHUB_MARK } from "../Setup";
import { AddAccountSheet, PcSheet, type PcStatus } from "../screens";
import { control, setWorkspaceName, usePhone, useWorkspaceName } from "../state";
import { useHere } from "./Chat";
import { AskSheet, Big, Cell, cls, Group, Header, PageOf, pcIcon, Round, Sheet, Small, Switch, Working } from "./kit";
import { ask, finished, useLive } from "./live";
import { toFix, useMyApps } from "./Connections";
import { RecentChat } from "./Home";
import { useNav } from "./nav";
import { NOTIFY, useNotify } from "./notify";
import { openChat } from "./open";
import { AddPcNote } from "./Joining";

const toast = (text: string, ok = false) => useStore.getState().toast({ text, icon: ok ? "check" : "alert" });

// ---------------------------------------------------------------- search

const SEARCHES = "conversations.phone.searches.";
function pastSearches(room: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(SEARCHES + room) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, 4) : [];
  } catch {
    return [];
  }
}

/** Before you type: what you looked for last, and your newest chats. */
function BeforeSearch({ room, onPick }: { room: string; onPick: (text: string) => void }) {
  const [past, setPast] = useState(() => pastSearches(room));
  const list = useStore((s) => s.list);
  const hidden = useStore((s) => s.hidden);
  const status = useLive((s) => s.status);
  const news = useLive((s) => s.news);
  const rows = useMemo(() => visibleRows({ list, hidden }).filter((r) => !r.archived), [list, hidden]);
  const newest = useMemo(() => [...rows].sort((a, b) => String(b.lastAt).localeCompare(String(a.lastAt))).slice(0, 8), [rows]);
  const fresh = useMemo(() => new Set(finished(news, rows, status).map((n) => n.chat)), [news, rows, status]);
  return (
    <>
      {past.length > 0 && (
        <div className="ph-group">
          <div className="ph-again">
            <h2>Recent searches</h2>
            <button type="button" onClick={() => (localStorage.removeItem(SEARCHES + room), setPast([]))}>
              Clear
            </button>
          </div>
          <div className="ph-card">
            {past.map((t) => (
              <Cell key={t} icon="clock" title={t} onClick={() => onPick(t)} />
            ))}
          </div>
        </div>
      )}
      {newest.length > 0 && (
        <Group label="Recent chats">
          {newest.map((r) => (
            <RecentChat key={r.id} r={r} st={status} fresh={fresh.has(r.id)} />
          ))}
        </Group>
      )}
    </>
  );
}

export function SearchPage() {
  const search = useStore((s) => s.search);
  const room = usePhone().session?.ws.room ?? "";
  const type = (text: string) => {
    useStore.getState().setSearchText(text);
    // (These results are the phone's own; the window's floating list stays shut.)
    useStore.getState().setSearchOpen(false);
  };
  // A search that found the chat you wanted is one to offer again.
  const keep = () => {
    const text = search.text.trim();
    if (text) localStorage.setItem(SEARCHES + room, JSON.stringify([text, ...pastSearches(room).filter((t) => t.toLowerCase() !== text.toLowerCase())].slice(0, 4)));
  };
  const pop = useNav((s) => s.pop);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const t = window.setTimeout(() => input.current?.focus(), 260);
    return () => {
      window.clearTimeout(t);
      useStore.getState().setSearchOpen(false);
    };
  }, []);
  const hits = search.result?.hits ?? [];
  const mark = (s: string) => s.split(/(\u0001[^\u0002]*\u0002)/).map((part, i) => (part.startsWith("\u0001") ? <mark key={i}>{part.slice(1, -1)}</mark> : <span key={i}>{part}</span>));
  return (
    <PageOf
      title="Search"
      className="search"
      onBack={pop}
      foot={
        <label className="ph-find">
          <Icon name="search" size={18} />
          <input
            ref={input}
            type="search"
            placeholder="Search every chat"
            aria-label="Search every chat"
            value={search.text}
            enterKeyHint="search"
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            onChange={(e) => type(e.target.value)}
          />
        </label>
      }
    >
      {!search.text.trim() && <BeforeSearch room={room} onPick={type} />}
      {search.text.trim() && search.result && !hits.length && <p className="ph-none">No chats match “{search.text.trim()}”.</p>}
      {hits.length > 0 && (
        <Group>
          {hits.map((h) => (
            <button key={`${h.id}-${h.field}`} type="button" className="ph-cell hit" onClick={() => (keep(), openChat(h.id))}>
              <span className="text">
                <span className="t">{mark(h.title)}</span>
                {h.snippet && <span className="s">{mark(h.snippet)}</span>}
                <span className="m">{[h.projectLabel, h.lastPc].filter(Boolean).join(" · ")}</span>
              </span>
            </button>
          ))}
        </Group>
      )}
    </PageOf>
  );
}

// ---------------------------------------------------------------- settings

export function SettingsPage() {
  const { session, state } = usePhone();
  const push = useNav((s) => s.push);
  const { prefs, set, allowed, allow } = useNotify();
  const people = useStore((s) => s.sidebar?.people?.length ?? 0);
  const servers = useStore((s) => s.servers);
  const name = useWorkspaceName(session?.ws.room) ?? session?.ws.name;
  const [login, setLogin] = useState("");
  const [removing, setRemoving] = useState<"ask" | "now" | null>(null);
  useEffect(() => {
    const t = (session?.ws as { token?: string } | undefined)?.token ?? allTokens()[0];
    if (t) void whoAmI(t).then(setLogin, () => {});
  }, [session]);
  const on = state?.pcs.filter((p) => p.online).length ?? 0;
  const apps = useMyApps();
  const fix = Array.isArray(apps) ? toFix(apps) : 0;
  return (
    <PageOf title="Settings">
      <Group label="Notify me when" note={allowed === false ? undefined : allowed === null ? "Notifications work in the app on your phone." : undefined}>
        {allowed === false && <Cell icon="bell" title="Notifications are off" sub="Android isn’t letting Pigeon show any." trailing={<Small onClick={() => void allow()}>Turn on</Small>} />}
        {NOTIFY.map(([k, label]) => (
          <Cell key={k} title={label} trailing={<Switch label={label} on={prefs[k]} onChange={(v) => set(k, v)} />} />
        ))}
      </Group>
      <Group label={name}>
        <Cell icon="plug" title="Connections" value={fix ? `${fix} to fix` : undefined} end="go" onClick={() => push({ k: "connections" })} />
        <Cell icon="monitor" title="Your PCs" value={on ? `${on} on` : "None on"} end="go" onClick={() => push({ k: "pcs" })} />
        <Cell icon="users" title="People" value={people > 1 ? people : undefined} end="go" onClick={() => push({ k: "people" })} />
        {servers?.map((s) => <Cell key={s.id} icon="hard-drive" title={s.name} value={s.state === "on" ? "Connected" : s.state === "connecting" ? "Connecting" : "Not reached"} end="go" onClick={() => push({ k: "server", id: s.id })} />)}
      </Group>
      <Group label="This phone">
        <Cell lead={<span className="lead">{GITHUB_MARK}</span>} title="Signed in to GitHub" value={login || undefined} end="go" onClick={() => window.open("https://github.com/settings/applications", "_blank")} />
        <Cell icon="x" title={removing === "now" ? "Removing…" : "Remove this phone"} danger disabled={removing === "now"} onClick={() => setRemoving("ask")} />
      </Group>
      {removing === "ask" && (
        <AskSheet
          title="Remove this phone?"
          why="It’s taken off your PCs that are on, and signed out here. To end its GitHub access too, revoke Pigeon on GitHub."
          yes="Remove"
          onClose={() => setRemoving((r) => (r === "ask" ? null : r))}
          onYes={() => {
            setRemoving("now");
            void Promise.resolve(session?.forgetMe()).catch(() => {}).then(() => control.restart());
          }}
        />
      )}
    </PageOf>
  );
}

// ---------------------------------------------------------------- your PCs

export function PcsPage() {
  const { session, state } = usePhone();
  const pcs = state?.pcs ?? [];
  const [said, setSaid] = useState<Record<string, PcStatus | "error">>({});
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    if (!session) return;
    for (const p of pcs)
      if (p.online && p.allowed && !said[p.device])
        void session.pcCall(p.device, "status").then(
          (v) => setSaid((a) => ({ ...a, [p.device]: v as PcStatus })),
          () => setSaid((a) => ({ ...a, [p.device]: "error" })),
        );
  }, [session, pcs.map((p) => `${p.device}${p.online}${p.allowed}`).join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const awake = (device: string, st: PcStatus, on: boolean) => {
    setSaid((a) => ({ ...a, [device]: { ...st, keepAwake: on } }));
    void session?.pcCall(device, "keep-awake", { on }).then(
      (r) => setSaid((a) => ({ ...a, [device]: { ...st, ...(r as { keepAwake: boolean }) } })),
      () => {
        setSaid((a) => ({ ...a, [device]: st }));
        toast("That didn’t reach it");
      },
    );
  };
  const pc = pcs.find((p) => p.device === open);
  const st = open ? said[open] : undefined;
  return (
    <PageOf title="Your PCs">
      <Group note="Tap one to keep it awake for your phone, or to put it to sleep.">
        {pcs.map((p) => {
          const s = said[p.device];
          const known = s && s !== "error" ? s : null;
          const n = known?.running?.length ?? 0;
          return (
            <Cell
              key={p.device}
              icon={pcIcon(p.name)}
              title={p.name}
              sub={!p.online ? "Off" : !p.allowed ? "On, but hasn’t let this phone in yet" : s === "error" ? "On, but it didn’t answer" : n ? <span className="on">{`Working in ${plural(n, "chat")}`}</span> : <span className="on">{known?.keepAwake ? "On, stays awake" : "On"}</span>}
              end={known ? "go" : null}
              onClick={known ? () => setOpen(p.device) : undefined}
            />
          );
        })}
      </Group>
      <AddPcNote />
      {pc && st && st !== "error" && <PcSheet name={pc.name} status={st} onClose={() => setOpen(null)} onKeepAwake={(v) => awake(pc.device, st, v)} onPower={(action) => session!.pcCall(pc.device, "power", { action })} />}
    </PageOf>
  );
}

// ---------------------------------------------------------------- people

export function PeoplePage() {
  const [team, setTeam] = useState<TeamInfo | null | "old">(null);
  useEffect(() => {
    const load = () => void api.workspace.team().then(setTeam, () => setTeam("old"));
    load();
    return api.on("team-changed", load);
  }, []);
  if (team === "old" || !team)
    return (
      <PageOf title="People">
        <p className="ph-none">{team ? "Update Pigeon on your PC to see who’s here." : "Looking…"}</p>
      </PageOf>
    );
  const url = team.repoUrl;
  return (
    <PageOf title="People">
      {team.people.length > 0 && (
        <Group>
          {team.people.map((p) => (
            <Cell key={p.id} lead={<Avatar person={p} />} title={p.me ? `${p.name} (you)` : p.name} sub={[p.pcs.join(", "), plural(p.count, "chat")].filter(Boolean).join(" · ")} />
          ))}
        </Group>
      )}
      <Group note="Only share it with people you trust with everything in it. They get every chat that isn’t private.">
        <Cell icon="users" title="Share this workspace" sub="Add someone to its repository on GitHub" end={url ? "go" : null} onClick={url ? () => window.open(`${url}/settings/access`, "_blank") : undefined} />
      </Group>
    </PageOf>
  );
}

// ---------------------------------------------------------------- a server

const TOOL = { claude: "Claude Code", codex: "Codex", agy: "Antigravity" } as const;
export function ServerPage({ id }: { id: string }) {
  const s = useStore((x) => x.servers?.find((y) => y.id === id)) as ServerInfo | undefined;
  const rows = useStore((x) => x.list?.rows ?? []);
  if (!s)
    return (
      <PageOf title="Server">
        <p className="ph-none">It isn’t there any more.</p>
      </PageOf>
    );
  const live = rows.filter((r) => r.server === s.name && (r.live || r.runningHere));
  const tools = (Object.keys(TOOL) as (keyof typeof TOOL)[]).filter((t) => s.tools?.[t]);
  return (
    <PageOf title={s.name} sub={s.state === "on" ? "Connected" : s.state === "connecting" ? "Connecting" : "Can’t be reached now"}>
      <Group label="Running now">
        {live.map((r) => (
          <Cell key={r.id} lead={<span className="lead"><Working /></span>} title={r.title} end="go" onClick={() => openChat(r.id)} />
        ))}
        {!live.length && <Cell title="Nothing" quiet />}
      </Group>
      {tools.length > 0 && (
        <Group label="Signed in on it" note="You sign in from Pigeon on your PC.">
          {tools.map((t) => (
            <Cell key={t} title={TOOL[t]} value={s.setup.signedIn?.[t]?.in ? (s.setup.signedIn[t]!.who ?? "Signed in") : s.setup.signedIn ? "Signed out" : ""} />
          ))}
        </Group>
      )}
    </PageOf>
  );
}

// ---------------------------------------------------------------- a project's files

export function FilesPage({ project, title }: { project: string; title: string }) {
  const [view, setView] = useState<FollowView | null | "old">(null);
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState<{ on: boolean; text: string } | null>(null);
  const here = useHere();
  useEffect(() => {
    void api.follow.view().then(setView, () => setView("old"));
    void api.follow.count().catch(() => {});
    return api.on("follow", setView);
  }, []);
  const p = view && view !== "old" ? view.projects.find((x) => x.id === project) : undefined;
  const pc = here?.name ?? "your PC";
  const work = (fn: () => Promise<{ ok: boolean; err?: string }>) => {
    setBusy(true);
    void fn()
      .then((r) => !r.ok && toast(r.err ?? "That didn’t work"), () => toast("That didn’t reach your PC"))
      .finally(() => setBusy(false));
  };
  if (!p)
    return (
      <PageOf title="Files" sub={title}>
        <p className="ph-none">{view === "old" ? "Update Pigeon on your PC to see a project’s files here." : view ? "Pigeon knows no folder for this project." : "Looking…"}</p>
      </PageOf>
    );
  const kept = ["saving", "saved", "waiting", "stopped"].includes(p.state);
  const can = !!p.folder && !p.cannot && p.state !== "own";
  // What goes up is said before anything does.
  const turnOn = async () => {
    setBusy(true);
    try {
      const l = await api.follow.look(project);
      if ("err" in l) return toast(l.err);
      const n = l.counts.ordinary + l.counts.private + l.counts.big;
      setSure({ on: true, text: `${plural(n, "file")}, ${sizeOf(l.bytes)}, go to your own GitHub, where only you can see them.${l.counts.private ? ` ${plural(l.counts.private, "private file")} ${l.counts.private === 1 ? "is" : "are"} locked first.` : ""}${l.counts.out ? ` ${l.counts.out} left out.` : ""}` });
    } catch {
      toast("That didn’t reach your PC");
    } finally {
      setBusy(false);
    }
  };
  return (
    <PageOf title="Files" sub={[title, p.size && `${plural(p.size.files, "file")}, ${sizeOf(p.size.bytes)}`].filter(Boolean).join(" · ")}>
      {p.state === "own" ? (
        <Group note="Its files are on GitHub in a repository of its own. Your changes go there as you save them.">
          <Cell icon="folder-git-2" title="It has its own repository" />
        </Group>
      ) : (
        <Group note={p.cannot ?? "Only you can see them."}>
          <Cell title="Keep on every PC" sub="Saved to your own GitHub" trailing={<Switch label="Keep on every PC" on={kept || p.state === "away" || p.state === "coming"} disabled={busy || (!can && !kept)} onChange={(on) => (on ? void turnOn() : setSure({ on: false, text: "They stay on the PCs that have them, and no longer go to the others." }))} />} />
        </Group>
      )}
      <Group label="Where they are">
        <Cell
          icon={pcIcon(pc)}
          title={pc}
          sub={whereSays(p)}
          trailing={p.state === "coming" ? <Working /> : p.state === "away" || (p.state === "waiting" && !p.folder) ? <Small disabled={busy} onClick={() => work(() => api.follow.bring([project]))}>Download</Small> : p.state === "only" ? <Small disabled={busy} onClick={() => work(() => api.follow.askOther(project))}>Ask for them</Small> : undefined}
        />
        {p.unsaved && <Cell icon={pcIcon(p.unsaved.pc)} title={p.unsaved.pc} sub={`Has ${p.unsaved.changed ? plural(p.unsaved.changed, "change") : plural(p.unsaved.ahead, "version")} that ${(p.unsaved.changed || p.unsaved.ahead) === 1 ? "isn’t" : "aren’t"} on GitHub yet`} />}
      </Group>
      {(p.size?.private || p.asks.length > 0 || p.held.length > 0) && (
        <Group>
          {!!p.size?.private && <Cell icon="lock" title="Private files" sub="Locked, so only your PCs can open them" value={p.size.private} />}
          {p.asks.length > 0 && <Cell icon="triangle-alert" title={`${plural(p.asks.length, "private file")} differ on two PCs`} sub="Choose which to use on your PC" />}
          {p.held.length > 0 && <Cell icon="triangle-alert" title={`${plural(p.held.length, "file")} couldn’t go yet`} sub={p.held[0].why} />}
        </Group>
      )}
      {sure && <AskSheet title={sure.on ? "Keep them on every PC?" : "Stop keeping them on every PC?"} why={sure.text} yes={sure.on ? "Keep them" : "Stop"} danger={!sure.on} onYes={() => work(() => (sure.on ? api.follow.add([{ id: project, choices: {} }]) : api.follow.stop(project)))} onClose={() => setSure(null)} />}
    </PageOf>
  );
}
const whereSays = (p: FollowProject): string =>
  p.state === "coming" ? (p.progress?.part != null ? `On their way, ${Math.round(p.progress.part * 100)}%` : "On their way") : p.state === "away" ? "Not there yet" : p.state === "only" ? "Not there. They’re on another PC only." : p.state === "saving" ? "Saving now" : p.state === "stopped" || p.state === "waiting" ? (p.why ?? "Waiting") : p.state === "saved" ? `Up to date${p.at ? `, ${ago(p.at)}` : ""}` : "All of them are there";

// ---------------------------------------------------------------- the workspaces

export function WorkspacesSheet({ onClose }: { onClose: () => void }) {
  const { session, state } = usePhone();
  const [found, setFound] = useState<FoundWorkspace[]>(() => savedWorkspaces());
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [name, setName] = useState<string | null>(null);
  const hereName = useWorkspaceName(session?.ws.room);
  useEffect(() => void findAllWorkspaces().then(setFound, () => {}), []);
  if (adding)
    return (
      <AddAccountSheet
        onClose={() => setAdding(false)}
        onAdded={(text) => {
          setFound(savedWorkspaces());
          setNote(text);
          setAdding(false);
        }}
      />
    );
  // The workspace this phone is in always shows (also before GitHub has answered).
  const here = session?.ws as FoundWorkspace | undefined;
  const list = here && !found.some((w) => w.room === here.room) ? [here, ...found] : found;
  const on = state?.pcs.filter((p) => p.online).length ?? 0;
  const was = hereName ?? here?.name ?? "";
  const rename = () => {
    const next = name?.trim().slice(0, 40);
    setName(null);
    if (!session || !next || next === was) return;
    setWorkspaceName(session.ws.room, next);
    // (Kept on the phone when no PC answers.)
    void ask<{ current: string }>("workspace:list").then((r) => ask("workspace:rename", r.current, next)).catch(() => {});
  };
  if (name !== null)
    return (
      <Sheet key="name" title="Rename workspace" onClose={() => setName(null)} foot={<><Big onClick={() => setName(null)}>Cancel</Big><Big kind="accent" disabled={!name.trim()} onClick={rename}>Save</Big></>}>
        <form className="ph-field" onSubmit={(e) => (e.preventDefault(), rename())}>
          <input autoFocus value={name} maxLength={40} aria-label="Name of the workspace" onChange={(e) => setName(e.target.value)} enterKeyHint="done" />
        </form>
      </Sheet>
    );
  return (
    <Sheet key="list" title="Workspaces" onClose={onClose}>
      <Group>
        {list.map((w) => {
          const current = w.room === session?.ws.room;
          return (
            <Cell
              key={w.room}
              lead={<span className={cls("ws-tile", current && "current")}>{(current ? was : w.name).slice(0, 1).toUpperCase()}</span>}
              title={current ? was : w.name}
              sub={[w.login || (w.repo ?? "").split("/")[0] || "GitHub", current && on ? `${on} of ${plural(state!.pcs.length, "PC")} on` : plural(w.pcs.length, "PC")].join(" · ")}
              end={current ? "check" : null}
              onClick={() => {
                if (!current) control.switchTo(w);
                onClose();
              }}
            />
          );
        })}
      </Group>
      <Group>
        <Cell icon="pencil" title="Rename this workspace" onClick={() => setName(was)} />
        <Cell icon="plus" title="Add another GitHub account" onClick={() => setAdding(true)} />
      </Group>
      {note && <p className="ph-note">{note}</p>}
    </Sheet>
  );
}
