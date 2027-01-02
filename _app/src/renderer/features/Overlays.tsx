import { WhatBringsYou, GuideSteps } from "./setup/Guide";
import { Terms, TERMS } from "./setup/Terms";
import { useGuide } from "./setup/use";
import { welcomeScreen } from "./setup/which";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import type { AgyAccount, AppInfo, CodexAccount, SearchHit } from "../../shared/types";
import { type Company, LOGO } from "../../shared/models";
import { chatLink } from "../../shared/links";
import { AppMark } from "../components/AppMark";
import { Icon } from "../components/Icon";
import { Button, IconButton, Kbd, Spinner, Tile } from "../components/controls";
import { api } from "../lib/api";
import { openProjectFolder } from "./Projects";
import { askShare, makePrivate } from "./People";
import { useStore, type Toast } from "../lib/store";
import { FirstRun, useFittedWindow, useSetup } from "./FirstRun";
import { SignInSheet, signInWorkspace } from "./Workspaces";
import { SEP, agoLong, bytes, plural, rowTime, time24 } from "../lib/format";
import { isMac, keyLabel } from "../lib/keys";
import { computerWord, installClaudeCommand, pcWord } from "../lib/platform";

/** Conversations shown before "Show all", as in the design: the actions stay in view. */
const TOP_HITS = 3;

// ------------------------------------------------------------------ search results

function Highlighted({ text }: { text: string }) {
  const parts = text.split(/(\u0001[^\u0002]*\u0002)/g);
  return (
    <>
      {parts.map((p, i) => (p.startsWith("\u0001") ? <mark key={i}>{p.slice(1, -1)}</mark> : <Fragment key={i}>{p}</Fragment>))}
    </>
  );
}

function titleMarks(title: string, query: string) {
  const words = query.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return title;
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "ig");
  return title.replace(re, "\u0001$1\u0002");
}

export function SearchResults() {
  const search = useStore((s) => s.search);
  const select = useStore((s) => s.select);
  const setOpen = useStore((s) => s.setSearchOpen);
  const setText = useStore((s) => s.setSearchText);
  const setIncludeTools = useStore((s) => s.setIncludeTools);
  const toast = useStore((s) => s.toast);
  const detail = useStore((s) => s.detail);
  const sync = useStore((s) => s.sync);
  const ref = useRef<HTMLDivElement>(null);
  const [showAll, setShowAll] = useState(false);
  useEffect(() => setShowAll(false), [search.text, search.includeTools]);
  const allHits = search.result?.hits ?? [];
  const hits = showAll ? allHits : allHits.slice(0, TOP_HITS);
  const hiddenHits = allHits.length - hits.length;
  const project = detail?.row.projectId === "folder:_home" ? undefined : detail?.row.projectLabel;
  const folderName = detail?.folder?.split(/[\\/]/).filter(Boolean).pop() ?? project;

  const actions = useMemo(() => {
    const q = search.text.trim();
    const list: { id: string; icon: string; title: string; sub: string; key: string; run: () => void }[] = [];
    if (!hits.length && q) list.push({ id: "tools", icon: "file-code", title: "Search tool output and code too", sub: "Looks inside commands, file reads and diffs", key: "", run: () => setIncludeTools(true) });
    list.push({
      id: "new",
      icon: "plus",
      title: hits.length || !q ? `New chat${project ? ` in ${project}` : ""}` : `Start a chat about “${q}”`,
      sub: folderName ? `In ${folderName} on this ${pcWord()}` : `On this ${pcWord()}`,
      key: "Ctrl+N",
      run: () => useStore.getState().startDraft(detail?.row.projectId ?? null),
    });
    list.push({ id: "folder", icon: "folder-open", title: "Open a folder…", sub: `Pick any folder on this ${pcWord()}; it becomes a project in the sidebar`, key: "", run: () => void openProjectFolder() });
    list.push({ id: "project", icon: "plus", title: "New project…", sub: "Makes an empty folder for it", key: "", run: () => useStore.setState({ newProject: true }) });
    list.push({ id: "sync", icon: "refresh-cw", title: "Sync now", sub: hits.length ? `Last synced ${sync?.lastSyncAt ? agoLong(sync.lastSyncAt) : "a while ago"}` : "A chat from another PC may not be here yet", key: "Ctrl+Shift+S", run: () => void api.sync.now() });
    return list;
  }, [search.text, hits.length, detail, project, folderName, sync?.lastSyncAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const suggestion = search.result?.suggestion;
  const rows: ({ kind: "hit"; hit: SearchHit } | { kind: "more" } | { kind: "suggest" } | { kind: "action"; a: (typeof actions)[number] })[] = [
    ...hits.map((hit) => ({ kind: "hit" as const, hit })),
    ...(hiddenHits > 0 ? [{ kind: "more" as const }] : []),
    ...(suggestion && !hits.length ? [{ kind: "suggest" as const }] : []),
    ...actions.map((a) => ({ kind: "action" as const, a })),
  ];
  const active = Math.min(search.active, rows.length - 1);

  const run = (i: number) => {
    const r = rows[i];
    if (!r) return;
    if (r.kind === "hit") {
      useStore.setState({ percy: false });
      void select(r.hit.id);
      setOpen(false);
    } else if (r.kind === "more") setShowAll(true);
    else if (r.kind === "suggest" && suggestion) setText(suggestion.text);
    else if (r.kind === "action") {
      r.a.run();
      if (r.a.id !== "tools") setOpen(false);
    }
  };

  useEffect(() => {
    const on = () => run(active);
    window.addEventListener("app:search-enter", on);
    return () => window.removeEventListener("app:search-enter", on);
  });
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest(".search-field")) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [setOpen]);
  useEffect(() => {
    ref.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active]);

  if (!search.open || !search.text.trim()) return null;
  let i = -1;
  return (
    <div className="popover search-results" id="search-results" role="listbox" aria-label="Search results" ref={ref}>
      <div className="scroller">
        {hits.length > 0 && <div className="section-label">Conversations</div>}
        {!hits.length && search.result && (
          <div className="no-results">
            <div className="t1">No conversations match “{search.text.trim()}”</div>
            <div className="t2">
              Searched titles, prompts and replies{search.includeTools ? ", tool output and code" : ""} in {plural(search.result.searchedConversations, "conversation")} from {plural(search.result.pcCount, "PC")}.
            </div>
          </div>
        )}
        {rows.map((r) => {
          i++;
          const idx = i;
          const selected = idx === active;
          if (r.kind === "hit")
            return (
              <button key={r.hit.id} type="button" role="option" aria-selected={selected} className="palette-row" onMouseEnter={() => useStore.setState((s) => ({ search: { ...s.search, active: idx } }))} onClick={() => run(idx)}>
                <Tile glyph="message-square" />
                <span className="text">
                  <span className="title ellipsis">
                    <Highlighted text={titleMarks(r.hit.title, search.text)} />
                  </span>
                  <span className="sub ellipsis">
                    {r.hit.snippet ? (
                      <>
                        “<Highlighted text={r.hit.snippet} />”{SEP}
                      </>
                    ) : (
                      `${r.hit.projectLabel}${SEP}`
                    )}
                    {[r.hit.starter ? (r.hit.starter.me ? "You" : r.hit.starter.name) : r.hit.lastPc, rowTime(r.hit.lastAt)].filter(Boolean).join(SEP)}
                  </span>
                </span>
                {selected && <Kbd>↵</Kbd>}
              </button>
            );
          if (r.kind === "more")
            return (
              <button key="more" type="button" role="option" aria-selected={selected} className="palette-row more" onMouseEnter={() => useStore.setState((s) => ({ search: { ...s.search, active: idx } }))} onClick={() => run(idx)}>
                <span className="more-pad" aria-hidden />
                <span className="text">
                  <span className="title link">Show all {plural(allHits.length, "conversation")}</span>
                </span>
                {selected && <Kbd>↵</Kbd>}
              </button>
            );
          if (r.kind === "suggest" && suggestion)
            return (
              <Fragment key="suggest">
                <div className="section-label">Did you mean</div>
                <button type="button" role="option" aria-selected={selected} className="palette-row" onClick={() => run(idx)}>
                  <Tile glyph="search" />
                  <span className="text">
                    <span className="title">{suggestion.text}</span>
                    <span className="sub">{plural(suggestion.count, "conversation")}</span>
                  </span>
                  {selected && <Kbd>↵</Kbd>}
                </button>
              </Fragment>
            );
          if (r.kind === "action")
            return (
              <Fragment key={r.a.id}>
                {r.a === actions[0] && <div className="section-label">Actions</div>}
                <button type="button" role="option" aria-selected={selected} className="palette-row" onClick={() => run(idx)}>
                  <Tile glyph={r.a.icon} />
                  <span className="text">
                    <span className="title">{r.a.title}</span>
                    <span className="sub ellipsis">{r.a.sub}</span>
                  </span>
                  {r.a.key && <Kbd>{keyLabel(r.a.key)}</Kbd>}
                </button>
              </Fragment>
            );
          return null;
        })}
      </div>
      <div className="key-hints">
        <span>
          <b>↑ ↓</b>Move
        </span>
        <span>
          <b>↵</b>Open here
        </span>
        <span>
          <b>Hold {keyLabel("Ctrl")}</b>Show all shortcuts
        </span>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ sync popover

export function SyncPopover() {
  const popover = useStore((s) => s.popover);
  const setPopover = useStore((s) => s.setPopover);
  const sync = useStore((s) => s.sync);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (popover !== "sync") return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest(".sync-status")) setPopover(null);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setPopover(null);
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", esc);
    };
  }, [popover, setPopover]);
  const githubSigningIn = useStore((s) => s.githubSigningIn);
  const signInToGitHub = useStore((s) => s.signInToGitHub);
  if (popover !== "sync" || !sync) return null;

  const behind = sync.devices.filter((d) => d.status === "old-sync" && !d.isThisPc);
  const next = sync.nextCheckInMs != null ? Math.round(sync.nextCheckInMs / 1000) : null;
  const headIcon = sync.phase === "signin" ? "lock" : sync.phase === "attention" ? "cloud-off" : sync.phase === "offline" ? (sync.noNetwork ? "wifi-off" : "cloud-off") : "cloud";
  const iconFor = (k: string) => ({ uploaded: "cloud-upload", downloaded: "cloud-download", saved: "hard-drive", "kept-both": "git-fork", failed: "cloud-off", edit: "pencil" })[k] ?? "cloud";

  return (
    <div className="popover from-bottom sync-popover" role="dialog" aria-label="Sync" ref={ref}>
      <div className="sync-head">
        <Icon name={headIcon} />
        <div>
          <div className="t1">{sync.headline}</div>
          <div className="t2">
            {sync.phase === "attention"
              ? `Last upload ${sync.lastSyncAt ? time24(sync.lastSyncAt) : "a while ago"}${SEP}trying again${next != null ? ` in ${next} s` : ""}`
              : `This ${pcWord()} synced ${sync.lastSyncAt ? agoLong(sync.lastSyncAt) : "not yet"}${next != null && !sync.paused ? `${SEP}next check in ${next} s` : ""}`}
          </div>
        </div>
      </div>
      <div className="device-list">
        {sync.devices.map((d) => (
          <div className="device-row" key={d.name}>
            <Tile glyph={d.glyph} />
            <div className="text">
              <div className="t1">{d.name}</div>
              <div className="t2">
                {d.isThisPc
                  ? `This ${pcWord()}${SEP}${sync.pendingUploads ? `${plural(sync.pendingUploads, "change")} waiting to upload` : `synced ${sync.lastSyncAt ? agoLong(sync.lastSyncAt) : "not yet"}`}`
                  : `Seen ${agoLong(d.lastSeenAt)}`}
              </div>
            </div>
            {d.status === "old-sync" && <span className="status-dot warning" aria-label="Needs the new sync" />}
          </div>
        ))}
      </div>
      {sync.phase === "public" ? (
        <div className="sync-note" role="alert">
          <Icon name="triangle-alert" className="danger" />
          <div className="text">
            <div className="t1">This workspace's chat repository is public</div>
            <div className="t2">Anyone could read the chats in it, so nothing syncs until it's private again on github.com.</div>
          </div>
        </div>
      ) : sync.phase === "signin" ? (
        <div className="sync-note">
          <Icon name="info" className="info" />
          <div className="text">
            <div className="t1">GitHub refused this {pcWord()}'s login</div>
            <div className="t2">Your chats are safe here and Claude still works. They sync again once you sign in.</div>
          </div>
          <Button kind="plain" disabled={githubSigningIn} onClick={() => void signInToGitHub()}>
            {githubSigningIn ? "Signing in…" : "Sign in"}
          </Button>
        </div>
      ) : sync.phase === "attention" || sync.phase === "offline" ? (
        <div className="sync-note">
          <Icon name="info" className="info" />
          <div className="text">
            <div className="t1">Your changes are safe on this {pcWord()}</div>
            <div className="t2">They upload by themselves once GitHub answers. Nothing needs doing.</div>
          </div>
        </div>
      ) : (
        behind.length > 0 && (
          <div className="sync-note">
            <Icon name="triangle-alert" className="warn" />
            <div className="text">
              <div className="t1">{behind.length === 1 ? `${behind[0].name} still runs the old sync` : `${behind.length} PCs still run the old sync`}</div>
              <div className="t2">{behind.length === 1 ? "Run the one-line upgrade on it, or install Pigeon there." : "Run the one-line upgrade on each of them, or install Pigeon there."}</div>
            </div>
            <Button kind="plain" onClick={() => void api.app.openExternal("https://github.com/Samprogrammer143/conversations-app#upgrade-a-pc-that-already-has-it")}>
              How
            </Button>
          </div>
        )
      )}
      {(sync.tooBigIds?.length ?? 0) > 0 && (
        <div className="sync-note">
          <Icon name="triangle-alert" className="warn" />
          <div className="text">
            <div className="t1">{sync.tooBigIds!.length === 1 ? "1 chat can't sync" : `${sync.tooBigIds!.length} chats can't sync`}</div>
            <div className="t2">One entry in {sync.tooBigIds!.length === 1 ? "it" : "each"} is too big for GitHub, even on its own. {sync.tooBigIds!.length === 1 ? "It stays" : "They stay"} on this PC; other chats keep syncing.</div>
          </div>
        </div>
      )}
      {sync.cloudSyncedClaudeDir && (
        <div className="sync-note">
          <Icon name="triangle-alert" className="warn" />
          <div className="text">
            <div className="t1">Your Claude folder is inside {cloudName(sync.cloudSyncedClaudeDir)}</div>
            <div className="t2">It copies every PC’s Claude Code files here as well. Sync only changes this {pcWord()}’s own folders, but moving the Claude folder out of {cloudName(sync.cloudSyncedClaudeDir)} is safest.</div>
          </div>
        </div>
      )}
      {sync.recent.length > 0 && (
        <>
          <div className="section-label">Recent</div>
          {sync.recent.slice(0, 4).map((r, i) => (
            <div className="recent-row" key={i}>
              <Icon name={iconFor(r.kind)} size={14} />
              <span className="ellipsis">{r.text}</span>
              <span className="when">{rowTime(r.at)}</span>
            </div>
          ))}
        </>
      )}
      <div className="sync-actions">
        <Button onClick={() => void api.sync.now()}>{sync.phase === "attention" ? "Retry now" : "Sync now"}</Button>
        <Button kind="plain" onClick={() => void api.sync.setPaused(!sync.paused).catch(() => {})}>
          {sync.paused ? "Resume" : "Pause"}
        </Button>
        {sync.phase === "attention" ? (
          <Button kind="plain" className="size" onClick={() => void api.app.openExternal("https://www.githubstatus.com")}>
            GitHub status
          </Button>
        ) : (
          sync.repoSizeBytes != null && <span className="size">Repository {bytes(sync.repoSizeBytes)}</span>
        )}
      </div>
    </div>
  );
}

/** "OneDrive", "Dropbox", "Google Drive" or "iCloud Drive", from the folder the engine reported. */
function cloudName(dir: string): string {
  if (/onedrive/i.test(dir)) return "OneDrive";
  if (/dropbox/i.test(dir)) return "Dropbox";
  if (/google ?drive|my drive/i.test(dir)) return "Google Drive";
  if (/icloud/i.test(dir)) return "iCloud Drive";
  return "a cloud folder";
}

// ------------------------------------------------------------------ context menu

export function copyResumeCommand(id: string) {
  void api.app.copyText(`claude --resume ${id}`);
  useStore.getState().toast({ text: "Copied the claude --resume command", icon: "check" });
}

/** A link to paste into another chat's message: the app gives Claude this chat to read. */
export function copyChatLink(id: string, title: string) {
  void api.app.copyText(chatLink(id, title));
  useStore.getState().toast({ text: "Copied. Paste it into another chat to let Claude read this one.", icon: "check" });
}

export function ContextMenu() {
  const menu = useStore((s) => s.menu);
  const close = useStore((s) => s.closeMenu);
  const rows = useStore((s) => s.list?.rows);
  const detail = useStore((s) => s.detail);
  const toast = useStore((s) => s.toast);
  const ref = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  // Whether Percy is kept from this chat (null: no Percy here, or he never sees it).
  const [hidden, setHidden] = useState<boolean | null>(null);
  const chatId = menu?.id;
  useEffect(() => {
    setHidden(null);
    if (!chatId) return;
    let on = true;
    void api.percy.hidden(chatId).then((h) => on && setHidden(h), () => {});
    return () => void (on = false);
  }, [chatId]);
  const row = rows?.find((r) => r.id === menu?.id) ?? (detail?.row.id === menu?.id ? detail?.row : undefined);

  useEffect(() => {
    if (!menu) return;
    setActive(0);
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && close();
    window.addEventListener("mousedown", onDown);
    window.addEventListener("blur", close);
    ref.current?.focus();
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("blur", close);
    };
  }, [menu, close]);

  if (!menu || !row) return null;
  const s = useStore.getState();
  // Figma: Context Menu / Conversation.
  // On the phone, what only works at the PC (a terminal, a folder) isn't offered.
  const atPc = document.body.dataset.platform !== "android";
  const items: ({ sep: true } | { label: string; icon: string; key?: string; destructive?: boolean; run: () => void })[] = [
    ...(atPc
      ? [
          { label: "Copy resume command", icon: "copy", key: "Ctrl+Shift+C", run: () => copyResumeCommand(row.id) },
        ]
      : []),
    { label: "Copy chat link", icon: "copy", run: () => copyChatLink(row.id, row.title) },
    { label: row.pinned ? "Unpin" : "Pin", icon: row.pinned ? "pin-off" : "pin", key: "Ctrl+D", run: () => void s.togglePin(row.id) },
    { label: "Rename…", icon: "pencil", key: "F2", run: () => useStore.setState({ renaming: row.id }) },
    // The picker opens beside the menu, level with this item.
    { label: "Tags…", icon: "tag", key: "T", run: () => useStore.setState({ tagPicker: { chatId: row.id, x: x + 304, y: y + tagsTop, tags: row.tags } }) },
    ...(atPc && !row.server ? [{ label: "Move to a project…", icon: "folder", run: () => useStore.setState({ projectMenu: { id: null, chat: row.id, x, y } }) }] : []),
    { sep: true },
    ...(row.cwd && atPc
      ? [
          {
            label: "Show in folder",
            icon: "folder-open",
            run: () =>
              void api.app.openPath(row.cwd!).then((err: unknown) => {
                if (typeof err === "string" && err) toast({ text: err === "Only folders can be opened" ? `That folder isn't on this ${pcWord()}` : err, icon: "alert" });
              }),
          },
        ]
      : []),
    ...(atPc && row.canHide ? [{ label: `Keep private on this ${pcWord()}`, icon: "lock", run: () => void makePrivate(row.id) }] : []),
    ...(atPc && row.private ? [{ label: "Share it…", icon: "users", run: () => askShare(row.id) }] : []),
    ...(hidden !== null ? [{ label: hidden ? "Show to Percy" : "Hide from Percy", icon: hidden ? "eye" : "eye-off", run: () => void api.percy.hide(row.id, !hidden).then(() => toast({ text: hidden ? "Percy can see this chat again" : "Percy no longer sees this chat" })) }] : []),
    { label: row.archived ? "Unarchive" : "Archive", icon: row.archived ? "archive-restore" : "archive", key: "Ctrl+E", run: () => void s.archive(row.id, !row.archived) },
    { label: row.private ? `Delete from this ${pcWord()}` : row.starter !== undefined ? "Delete for everyone" : "Delete from all PCs", icon: "x", destructive: true, run: () => s.remove(row.id) },
  ];
  const actionable = items.filter((x): x is Exclude<(typeof items)[number], { sep: true }> => !("sep" in x));
  const x = Math.min(menu.x, window.innerWidth - 316);
  const y = Math.min(menu.y, window.innerHeight - (actionable.length * 28 + (items.length - actionable.length) * 9 + 16));
  // Where "Tags…" sits in the menu (5 px padding, 28 px items, 9 px separators), less the picker's search field.
  const tagsAt = items.findIndex((it) => "label" in it && it.label === "Tags…");
  const tagsTop = 5 + items.slice(0, tagsAt).reduce((h, it) => h + ("sep" in it ? 9 : 28), 0) - 42;
  return (
    <div
      className="menu context"
      role="menu"
      ref={ref}
      tabIndex={-1}
      style={{ left: x, top: y }}
      onKeyDown={(e) => {
        // The menu's keys are its own, not the app's shortcuts for the selected chat.
        e.stopPropagation();
        if (e.key === "Escape") close();
        if (e.key.toLowerCase() === "t" && !e.ctrlKey && !e.metaKey && !e.altKey) {
          // Not typed into the picker's search, which takes the focus at once.
          e.preventDefault();
          actionable.find((it) => it.label === "Tags…")?.run();
          close();
        }
        if (e.key === "ArrowDown") setActive((a) => (a + 1) % actionable.length);
        if (e.key === "ArrowUp") setActive((a) => (a - 1 + actionable.length) % actionable.length);
        if (e.key === "Enter") {
          actionable[active].run();
          close();
        }
      }}
    >
      {items.map((it, i) =>
        "sep" in it ? (
          <div key={i} className="menu-sep" role="separator" />
        ) : (
          <button
            key={it.label}
            type="button"
            role="menuitem"
            className={`menu-item${it.destructive ? " destructive" : ""}`}
            data-active={actionable[active] === it}
            onMouseEnter={() => setActive(actionable.indexOf(it))}
            onClick={() => {
              it.run();
              close();
            }}
          >
            <Icon name={it.icon} />
            {it.label}
            {it.key && <span className="shortcut">{keyLabel(it.key)}</span>}
          </button>
        ),
      )}
    </div>
  );
}

// ------------------------------------------------------------------ toasts

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <ToastRow key={t.id} t={t} />
      ))}
    </div>
  );
}

/** From this far (or a quick flick) it goes; anything less and it slides back. */
const AWAY_PX = 70;
const FLICK_PX = 16;
const FLICK_SPEED = 0.5; // px a ms

/** Dragged away in any direction it goes at once, as if its time were up (a Delete goes ahead then). */
function ToastRow({ t }: { t: Toast }) {
  const dismiss = useStore((s) => s.dismissToast);
  const box = useRef<HTMLDivElement>(null);
  const dragged = useRef(false);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  const expire = () => {
    // (Its time may have run out while it flew off.)
    if (!useStore.getState().toasts.some((x) => x.id === t.id)) return;
    dismiss(t.id);
    t.onExpire?.();
  };
  const down = (e: React.PointerEvent) => {
    const el = box.current;
    if (e.button !== 0 || !el || stop.current) return;
    const id = e.pointerId;
    const from = { x: e.clientX, y: e.clientY };
    let at = [{ ...from, t: e.timeStamp }];
    dragged.current = false;
    // (A click on the button that slips a little is still a click.)
    const button = !!(e.target as Element).closest("button");
    const place = (x: number, y: number) => {
      el.style.transform = `translate(${x}px, ${y}px)`;
      el.style.opacity = String(Math.max(0.35, 1 - Math.hypot(x, y) / 260));
    };
    const move = (m: PointerEvent) => {
      if (m.pointerId !== id) return;
      const [x, y] = [m.clientX - from.x, m.clientY - from.y];
      if (!dragged.current && Math.hypot(x, y) < (button ? 16 : 5)) return;
      if (!dragged.current) {
        dragged.current = true;
        el.dataset.drag = "on";
      }
      at = [...at.filter((p) => m.timeStamp - p.t < 100), { x: m.clientX, y: m.clientY, t: m.timeStamp }];
      place(x, y);
    };
    const end = (m: PointerEvent) => {
      if (m.pointerId !== id) return;
      stop.current?.();
      if (!dragged.current) return;
      // (After the click that ends a drag on the button.)
      window.setTimeout(() => (dragged.current = false), 0);
      const [x, y] = [m.clientX - from.x, m.clientY - from.y];
      const far = Math.hypot(x, y);
      const past = at.filter((p) => m.timeStamp - p.t < 100)[0];
      const speed = past ? Math.hypot(m.clientX - past.x, m.clientY - past.y) / Math.max(1, m.timeStamp - past.t) : 0;
      el.dataset.drag = "off";
      if (m.type === "pointerup" && (far >= AWAY_PX || (!button && far >= FLICK_PX && speed >= FLICK_SPEED))) {
        place((x / far) * (far + 160), (y / far) * (far + 160));
        el.style.opacity = "0";
        window.setTimeout(expire, 160);
      } else {
        el.style.transform = "";
        el.style.opacity = "";
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    stop.current = () => {
      stop.current = null;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
  };
  return (
    <div
      ref={box}
      className="toast"
      title="Drag away to close"
      onPointerDown={down}
      onClickCapture={(e) => {
        // A drag that began on the button isn't a click on it.
        if (dragged.current) e.stopPropagation(), e.preventDefault();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        expire();
      }}
    >
      <Icon name={t.icon === "terminal" ? "square-terminal" : t.icon === "alert" ? "info" : "check"} />
      <span className="label">{t.text}</span>
      {t.actionLabel && (
        <button
          type="button"
          className="action"
          onClick={() => {
            t.onAction?.();
            dismiss(t.id);
          }}
        >
          {t.actionLabel}
        </button>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ hold Ctrl (Cmd on a Mac)

type Place = "left" | "right" | "below-right" | "above" | "above-right";
// Keys written the Windows way; keyLabel shows them as a Mac does there.
const BADGES: { selector: string; keys: string; label: string; place: Place }[] = [
  { selector: '.sb-titlebar [aria-label^="Hide sidebar"], .list-toolbar [aria-label^="Show sidebar"]', keys: "Ctrl+B", label: "Sidebar", place: "left" },
  { selector: ".search-field", keys: "Ctrl+K", label: "Search", place: "below-right" },
  { selector: ".focus-usage", keys: "Ctrl+F", label: "Leave focus", place: "above" },
  { selector: '.list-toolbar [aria-label^="New chat"]', keys: "Ctrl+N", label: "New chat", place: "left" },
  { selector: ".filters .segmented", keys: "Ctrl+1 2 3", label: "Filters", place: "right" },
  { selector: ".detail-title .title-text", keys: "Ctrl+D", label: "Pin", place: "right" },
  { selector: ".sync-status", keys: "Ctrl+Shift+S", label: "Sync", place: "above" },
  { selector: '.sb-footer [aria-label^="Settings"]', keys: "Ctrl+,", label: "Settings", place: "above-right" },
];

/** Where each badge goes, next to the control it belongs to. */
function badgeStyle(place: Place, r: DOMRect): React.CSSProperties {
  const vw = window.innerWidth;
  // Badges above the sidebar footer share one line: the top of the sync status.
  const footerTop = document.querySelector(".sync-status")?.getBoundingClientRect().top ?? r.top;
  switch (place) {
    case "left":
      return { right: vw - r.left + 6, top: r.top + r.height / 2 - 11 };
    case "right":
      return { left: r.right + 6, top: r.top + r.height / 2 - 11 };
    case "below-right":
      return { right: vw - r.right, top: r.bottom + 6 };
    case "above":
      return { left: r.left, top: footerTop - 28 };
    case "above-right":
      return { right: vw - r.right, top: footerTop - 28 };
  }
}

/** "Release Ctrl" ("Release ⌘" on a Mac) sits centred over the conversation, 8 px above the composer. */
function releaseHintStyle(): React.CSSProperties {
  const pane = document.querySelector(".detail")?.getBoundingClientRect();
  const composer = document.querySelector(".detail .composer")?.getBoundingClientRect();
  if (!pane || !composer) return {};
  return { left: pane.left + pane.width / 2, top: composer.top - 8 - 34, bottom: "auto" };
}

export function ShortcutOverlay() {
  const show = useStore((s) => s.showShortcuts);
  const [, force] = useState(0);
  useEffect(() => {
    if (!show) return;
    force((n) => n + 1);
    document.body.classList.add("dim-for-badges");
    return () => document.body.classList.remove("dim-for-badges");
  }, [show]);
  if (!show) return null;
  return (
    <>
      {BADGES.map((b) => {
        const el = document.querySelector(b.selector);
        if (!el) return null;
        return (
          <span key={b.keys} className="kbd-badge" style={badgeStyle(b.place, el.getBoundingClientRect())}>
            <b>{keyLabel(b.keys)}</b> {b.label}
          </span>
        );
      })}
      <span className="release-hint" style={releaseHintStyle()}>
        Release {keyLabel("Ctrl")} to hide shortcuts
      </span>
    </>
  );
}

// ------------------------------------------------------------------ welcome (S6)

/** In the main window: only if the welcome window was never shown (an older shell). */
export function Welcome() {
  const welcome = useStore((s) => s.welcome);
  const info = useStore((s) => s.info);
  const sidebar = useStore((s) => s.sidebar);
  if (!welcome || !info) return null;
  return (
    <div className="scrim">
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="welcome-title">
        <WelcomeContent
          info={info}
          pcs={sidebar?.devices.length ?? 1}
          total={sidebar?.total ?? 0}
          onDone={() => {
            void api.app.finishWelcome(true);
            useStore.setState({ welcome: false });
          }}
        />
      </div>
    </div>
  );
}

/** The welcome window (S6): its own 560 × 715 window on first run. */
export function WelcomeApp() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [counts, setCounts] = useState<{ pcs: number; total: number }>({ pcs: 1, total: 0 });
  useEffect(() => {
    void api.app.info().then(setInfo);
    const load = () => void api.list.sidebar().then((s) => setCounts({ pcs: s.devices.length || 1, total: s.total }));
    load();
    return api.on("index-changed", load);
  }, []);
  // The Store's version asks a few things first, in this same window.
  const setup = useSetup();
  const first = !!setup && setup.screen !== "done";
  useEffect(() => {
    if (setup?.screen !== "done") return;
    // What the first screens changed (the tools now here).
    void api.app.info().then(setInfo);
  }, [setup]);
  // The guided setup (features/setup): what brings you here, and its steps.
  const guide = useGuide();
  const [finished, setFinished] = useState(false);
  /** Back to "What brings you here?". */
  const [again, setAgain] = useState(false);
  useEffect(() => {
    if (guide?.connected) void api.app.info().then(setInfo);
  }, [guide?.connected]);
  const show = !info || setup === undefined || !guide ? null : welcomeScreen(setup, guide, finished, again);
  const win = useFittedWindow(show !== "welcome");
  // The usual welcome next, with the terms: what's left stays on the sidebar's card.
  const toWelcome = () => {
    if (first) void api.setup.skipSync();
    setFinished(true);
  };
  if (show === "first") return <FirstRun s={setup!} />;
  if (show === "why") return <WhatBringsYou chosen={() => setAgain(false)} skip={() => void api.guide.begin("new").then(toWelcome)} />;
  if (show === "steps") return <GuideSteps state={guide!} finish={() => (guide!.accepted ? window.close() : toWelcome())} restart={guide!.accepted ? undefined : () => setAgain(true)} />;
  if (!info || show === null) return <div className="welcome-window" />;
  return (
    <div className="welcome-window">
      <div className="welcome-drag drag" />
      <div className="fitted" ref={win}>
        <WelcomeContent
          info={info}
          pcs={counts.pcs}
          total={counts.total}
          store={!!setup}
          onDone={() => {
            void api.app.finishWelcome(true).then(() => window.close());
          }}
          onClose={() => window.close()}
        />
      </div>
      <SignInSheet />
    </div>
  );
}

/** "owner/name" for GitHub; a folder name for anything else (a local stand-in). */
const repoLabel = (repo: string | null) => (!repo ? "" : /[\\:]/.test(repo) ? repo.split(/[\\/]/).filter(Boolean).pop()!.replace(/\.git$/, "") : repo);

function WelcomeContent({ info, pcs, total, store = false, onDone, onClose }: { info: AppInfo; pcs: number; total: number; store?: boolean; onDone: () => void; onClose?: () => void }) {
  const [claude, setClaude] = useState<AppInfo["claude"] | null>(info.claude);
  const [codex, setCodex] = useState<CodexAccount | null>(null);
  const [agy, setAgy] = useState<AgyAccount | null>(null);
  const [signingIn, setSigningIn] = useState<Company | null>(null);
  const [signInError, setSignInError] = useState<{ company: Company; text: string } | null>(null);
  const [checking, setChecking] = useState(false);
  // The licence and the plans' terms: nothing goes on until they're accepted.
  const [accepted, setAccepted] = useState(false);
  useEffect(() => setClaude(info.claude), [info]);
  // Signed in from here (the sheet over this window): the row follows.
  useEffect(() => api.on("workspaces-changed", () => void api.app.checkClaude().then(setClaude)), []);
  const others = () => Promise.all([api.codex.account().then(setCodex), api.agy.account().then(setAgy)]).catch(() => {});
  useEffect(() => {
    void others();
    const ended = (company: Company) => (r: { ok: boolean; err?: string | null }) => {
      setSigningIn((was) => (was === company ? null : was));
      if (!r.ok && r.err) setSignInError({ company, text: r.err });
      void others();
    };
    const off = [api.on("codex-account", ended("OpenAI")), api.on("agy-account", ended("Google"))];
    return () => off.forEach((f) => f());
  }, []);
  const done = () => accepted && onDone();
  const recheck = async () => {
    setChecking(true);
    await Promise.all([api.app.checkClaude().then(setClaude), others()]);
    setChecking(false);
  };
  const signIn = async (company: "OpenAI" | "Google") => {
    setSignInError(null);
    setSigningIn(company);
    const r = await (company === "OpenAI" ? api.codex : api.agy).signIn();
    if (r.ok) return;
    setSigningIn(null);
    setSignInError({ company, text: r.err ?? "The sign-in didn't start" });
  };
  const stopSignIn = (company: "OpenAI" | "Google") => {
    setSigningIn(null);
    if (company === "Google") void api.agy.signInCancel();
  };
  /** (Known once the two others have answered.) */
  const none = !claude?.found && codex?.installed === false && agy?.installed === false;
  /** Whoever's program is here, and whether you're signed in with them. */
  const here: { company: Company; signedIn: boolean; unknown: boolean; email: string | null }[] = [
    ...(claude?.found ? [{ company: "Anthropic" as const, signedIn: claude.signedIn === true, unknown: claude.signedIn === null, email: null }] : []),
    ...(codex?.installed ? [{ company: "OpenAI" as const, signedIn: codex.signedIn, unknown: !!codex.error, email: codex.email }] : []),
    ...(agy?.installed ? [{ company: "Google" as const, signedIn: agy.signedIn, unknown: !!agy.unknown, email: agy.email }] : []),
  ];
  return (
    <>
        {onClose && <IconButton icon="x" label={accepted ? "Close" : "Close: Pigeon won't start until you accept"} className="close" onClick={accepted ? done : onClose} />}
        <div className="welcome-icon">
          <AppMark size={72} />
        </div>
        <h1 id="welcome-title">Welcome to Pigeon</h1>
        <p className="lede">Your Claude, ChatGPT and Gemini chats from all your {computerWord()}s, in one place.</p>
        <div className="checklist">
          {here.map(({ company, signedIn, unknown, email }) => (
            <div className="check-row" key={company}>
              <Icon name={LOGO[company]} className={`logo ${LOGO[company]}`} />
              <div className="text" style={{ flex: 1 }}>
                <div className="t1">{TERMS[company].name}</div>
                <div className="t2">
                  {signInError?.company === company
                    ? signInError?.text
                    : signingIn === company
                      ? company === "Google"
                        ? "Finish signing in in Antigravity’s window"
                        : "Finish signing in in your browser"
                      : signedIn
                        ? email
                          ? `Signed in as ${email}`
                          : "Signed in, so chats here use your own plan"
                        : unknown
                          ? "It couldn’t be checked whether you’re signed in"
                          : "Sign in to chat on your own plan"}
                </div>
              </div>
              {signedIn ? (
                <Icon name="circle-check" className="ok" label="Signed in" />
              ) : company === "Anthropic" ? (
                <Button onClick={() => signInWorkspace({ id: null, name: "Pigeon" })}>Sign in</Button>
              ) : signingIn === company ? (
                <Button kind="plain" onClick={() => stopSignIn(company)}>
                  Cancel
                </Button>
              ) : (
                <Button onClick={() => void signIn(company)}>Sign in</Button>
              )}
            </div>
          ))}
          {none && (
            <div className="check-row">
              <Icon name="triangle-alert" className="bad" />
              <div className="text" style={{ flex: 1 }}>
                <div className="t1">Nothing to chat with yet</div>
                <div className="t2">{store ? "Chatting needs Claude Code, Codex or Antigravity. Settings can install them." : `Chatting needs Claude Code, Codex or Antigravity. For Claude Code, run this in ${isMac() ? "Terminal" : "PowerShell"}, then check again.`}</div>
                {!store && (
                  <div className="cmd">
                    <span style={{ flex: 1 }}>{installClaudeCommand()}</span>
                    <IconButton icon="copy" label="Copy command" onClick={() => void api.app.copyText(installClaudeCommand())} />
                  </div>
                )}
              </div>
            </div>
          )}
          <div className="check-row">
            <Icon name={info.syncSetUp ? "circle-check" : store ? "circle-dashed" : "triangle-alert"} className={info.syncSetUp ? "ok" : store ? "wait" : "bad"} />
            <div>
              <div className="t1">{info.syncSetUp ? "Sync repository connected" : `Sync isn't set up on this ${pcWord()}`}</div>
              <div className="t2">{info.syncSetUp ? `${repoLabel(info.repo)}${SEP}private` : store ? "Turn it on any time in Settings" : isMac() ? "Run the set-up command from pigeoncode.dev in Terminal, with your conversations repository" : `Run Set up Pigeon on this ${pcWord()}, with your conversations repository`}</div>
            </div>
          </div>
          <div className="check-row">
            <Icon name="circle-check" className="ok" />
            <div>
              <div className="t1">
                {plural(total, "conversation")} from {plural(pcs, computerWord())}
              </div>
              <div className="t2">Each one sits in the project whose folder it worked in</div>
            </div>
          </div>

        </div>
        <Terms here={here.map((h) => h.company)} accepted={accepted} onChange={setAccepted} />
        <div className="terms-note" id="welcome-terms-note">
          Pigeon is free under the MIT licence and comes with no warranty. Chats run on your own accounts.
        </div>
        {!none ? (
          <>
            <Button kind="primary" className="btn-lg" disabled={!accepted} aria-describedby={accepted ? undefined : "welcome-terms-note"} onClick={done}>
              Get started
            </Button>
            <div className="foot">{store && info.syncSetUp ? "The chats already on this PC upload in the background." : "Nothing new is uploaded until you start a chat."}</div>
          </>
        ) : (
          <>
            <div className="row-actions">
              <Button kind="primary" className="btn-lg" icon={checking ? undefined : "refresh-cw"} onClick={() => void recheck()}>
                {checking ? <Spinner /> : null}
                Check again
              </Button>
              <Button kind="plain" disabled={!accepted} aria-describedby={accepted ? undefined : "welcome-terms-note"} onClick={done}>
                Continue without chat
              </Button>
            </div>
            <div className="foot">You can read your chats now, and start new ones once one of the three is here.</div>
          </>
        )}
    </>
  );
}
