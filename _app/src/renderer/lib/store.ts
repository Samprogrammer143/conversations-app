// The window's state. Everything here is a view over the local index, so each
// action shows its result immediately; sync happens behind it.

import type { BrowserState } from "../../shared/api";
import { create } from "zustand";
import type { Attachment, ServerAsk, ServerInfo, WorkspaceInfo } from "../../shared/types";
import type { ServerSheet } from "../features/Servers";
import type { AppInfo, ComposerPrefs, ComposerState, ConversationDetail, ConversationRow, ListFilter, ListQuery, ListResult, PlanUsage, SearchResult, Settings, SidebarData, SyncStatus } from "../../shared/types";
import { api } from "./api";
import { pcWord } from "./platform";

export interface Toast {
  id: number;
  text: string;
  actionLabel?: string;
  onAction?: () => void;
  onExpire?: () => void;
  icon?: "check" | "terminal" | "alert";
  durationMs: number;
}

type Scope = ListQuery["scope"];

interface State {
  info: AppInfo | null;
  settings: Settings | null;
  sidebar: SidebarData | null;
  scope: Scope;
  /** Percy's chat is open (instead of a list of conversations); `percyAt`: the message to show. */
  percy: boolean;
  /** What he knows, what he keeps an eye on, his log, settings or apps, in the chat's place (null: the chat). */
  percyPage: "knows" | "eyes" | "log" | null;
  percyAt: { id: string; n: number } | null;
  /** The browser stands beside his chat: opened from a card of his there. */
  percyBrowser: boolean;
  setPercy(open: boolean, message?: string | null): void;
  /** Out of Percy's or the Automations view, to a chat. */
  openChat(id: string): void;
  /** The Automations view is open (instead of a list of conversations). */
  automations: boolean;
  setAutomations(open: boolean): void;
  /** The automation open in the Automations view. */
  automationId: string | null;
  selectAutomation(id: string | null): void;
  filter: ListFilter;
  list: ListResult | null;
  selectedId: string | null;
  detail: ConversationDetail | null;
  sync: SyncStatus | null;
  /** The plan usage meters under the sidebar. */
  usage: PlanUsage | null;
  /** The built-in browser's tabs (null until known). */
  browser: BrowserState | null;
  /**
   * Until when Enter and Esc do nothing, and no card takes the keyboard: alert mode has just
   * brought a chat forward and you may still be typing what you meant for another program.
   */
  alertGuardUntil: number;
  /** Focus mode (Ctrl+F): only the chat, with the usage meters under it. */
  focus: boolean;
  /** Workspaces (one Claude account each), and which one this window is. */
  workspaces: { current: string; workspaces: WorkspaceInfo[] } | null;
  loadWorkspaces(): Promise<void>;
  /** The Add workspace sheet: open (for a new one, or one another PC has), or closed. */
  addWorkspace: { prefill: WorkspaceInfo | null } | null;
  openAddWorkspace(prefill: WorkspaceInfo | null): void;
  /** Set while the app restarts into another workspace. */
  switchingTo: string | null;
  renamingWorkspace: boolean;
  /** The workspace the Sign in sheet signs in (id null: the one this window is in). */
  signingIn: { id: string | null; name: string } | null;
  /** Making a chat private that others may have, or sharing a private one: asked first. */
  privacy: { id: string; ask: "hide" | "share"; others: string[] } | null;
  /** The workspace the Disconnect sheet asks about. */
  disconnectingWorkspace: WorkspaceInfo | null;
  /** Unsent messages and per-chat model, effort and mode (kept by the app across restarts). */
  composer: ComposerState;
  setDraft(key: string, text: string): void;
  setPrefs(key: string, patch: ComposerPrefs): void;
  /** A new chat got its id: what was picked for it moves to the conversation, also a mode other than the one it was sent in (`sentMode`), picked while it was starting. */
  adoptComposer(fromKey: string, toId: string, sentMode: string): void;
  /** Chats (composer keys) with a "!" command running, so every composer for them knows. */
  runningShells: Record<string, true>;
  setShellRunning(key: string, on: boolean): void;
  hidden: Set<string>; // deleted in this window, waiting out the Undo toast
  search: { open: boolean; text: string; result: SearchResult | null; active: number; includeTools: boolean };
  toasts: Toast[];
  popover: "sync" | null;
  sidebarOpen: boolean; // only used when the window is too narrow for the sidebar
  showShortcuts: boolean;
  renaming: string | null;
  menu: { x: number; y: number; id: string } | null;
  /** The Tags picker for a chat (from its menu's Tags…), where it opens. */
  tagPicker: { chatId: string; x: number; y: number; tags: string[] } | null;
  /** A tag's own menu in the sidebar. */
  tagMenu: { id: string; x: number; y: number } | null;
  /** The tag being renamed in the sidebar. */
  renamingTag: string | null;
  /** The + menu beside Projects (id null), or one project's own menu. */
  /** `group`: a group's own menu; `chat`: where to move that chat. */
  projectMenu: { id: string | null; x: number; y: number; group?: string; chat?: string } | null;
  renamingProject: string | null;
  /** Your own servers (null: not known, or this is the phone, which isn't told). */
  servers: ServerInfo[] | null;
  serverSheet: ServerSheet | null;
  serverMenu: { id: string; x: number; y: number } | null;
  /** What ssh asks while it connects, the oldest first. */
  serverAsks: ServerAsk[];
  /** The New project sheet, and the one that brings in earlier chats. */
  newProject: boolean;
  /** The sheet with the projects that follow you, at one of them (id) or all. */
  following: { id: string | null } | null;
  /** "Get the phone app" is open; and the chats it was asked for in. */
  phoneApp: boolean;
  phoneOffers: string[];
  importingChats: boolean;
  /** Sorting the chats that aren't in a project (Figma P3): its sheet. */
  sorting: boolean;
  /** "Tidy up projects" is open. */
  tidying: boolean;
  openSort(): void;
  /** Shows a project just added, with a new chat ready in it (`folder`: the folder it must run in, when that isn't the project's own). */
  openProject(id: string, folder: string | null): Promise<void>;
  welcome: boolean;
  /** A new chat being written, before Claude Code has given it an id. */
  draft: { projectId: string | null; label: string; folder?: string | null } | null;
  /** Prompts sent from this window that the transcript hasn't caught up with yet. */
  sent: Record<string, string[]>;
  startDraft(projectId: string | null, folder?: string | null): void;
  noteSent(id: string, text: string): void;
  clearSent(id: string, texts: string[]): void;
  /** Messages Claude never read, back into a chat's message box: their words now, their images when it shows. */
  takeBack(id: string, items: { text: string; attachments: Attachment[] }[]): void;
  /** Images handed back to a chat's message box, waiting for it (seq: one handing back from the next). */
  returned: Record<string, { seq: number; images: Attachment[] }>;
  consumeReturned(key: string): void;

  init(): Promise<void>;
  refresh(ids?: string[]): Promise<void>;
  setScope(scope: Scope): void;
  setFilter(filter: ListFilter): void;
  select(id: string | null): Promise<void>;
  setSearchText(text: string): void;
  setSearchOpen(open: boolean): void;
  moveSearch(delta: number): void;
  setIncludeTools(v: boolean): void;
  toast(t: Omit<Toast, "id" | "durationMs"> & { durationMs?: number }): number;
  dismissToast(id: number): void;
  togglePin(id: string): Promise<void>;
  archive(id: string, archived?: boolean): Promise<void>;
  remove(id: string): void;
  rename(id: string, title: string): Promise<void>;
  setPopover(p: "sync" | null): void;
  /** Signing in to GitHub from the app: Git Credential Manager's own window is open. */
  githubSigningIn: boolean;
  signInToGitHub(): Promise<void>;
  /** Ended agents you've looked at or closed: the bar stops mentioning them. */
  seenAgents: Record<string, true>;
  markAgentsSeen(ids: string[]): void;
  openMenu(id: string, x: number, y: number): void;
  closeMenu(): void;
}

let toastSeq = 1;
let returnSeq = 0;

/** How a message you sent shows until it reaches the conversation: its words, or what it attached. */
export const sentLabel = (text: string, images: number) => text.trim() || `(${images === 1 ? "image" : `${images} images`})`;
let searchTimer: number | undefined;
let refreshTimer: number | undefined;

// Drafts go to the app half a second after you stop typing (and when the window
// loses focus or closes), not on every key.
let unsavedDrafts: Record<string, string> = {};
let draftTimer: number | undefined;
function flushDrafts() {
  window.clearTimeout(draftTimer);
  if (!Object.keys(unsavedDrafts).length) return;
  const drafts = unsavedDrafts;
  unsavedDrafts = {};
  void api.composer.save({ drafts }).catch(() => {});
}

const onPhone = () => typeof document !== "undefined" && document.body?.dataset.platform === "android";
const rowsOf = (s: State) => s.list?.rows ?? [];

let githubSignInToast = 0;

export const useStore = create<State>((set, get) => ({
  info: null,
  settings: null,
  sidebar: null,
  scope: { kind: "all" },
  percy: false,
  percyPage: null,
  percyAt: null,
  percyBrowser: false,
  automations: false,
  automationId: null,
  filter: "all",
  list: null,
  selectedId: null,
  detail: null,
  sync: null,
  usage: null,
  browser: null,
  composer: { drafts: {}, prefs: {} },
  workspaces: null,
  addWorkspace: null,
  switchingTo: null,
  alertGuardUntil: 0,
  focus: false,
  renamingWorkspace: false,
  disconnectingWorkspace: null,
  signingIn: null,
  privacy: null,
  async loadWorkspaces() {
    try {
      set({ workspaces: await api.workspace.list() });
    } catch {}
  },
  openAddWorkspace(prefill) {
    set({ addWorkspace: { prefill } });
  },
  runningShells: {},
  hidden: new Set(),
  search: { open: false, text: "", result: null, active: 0, includeTools: false },
  toasts: [],
  popover: null,
  seenAgents: {},
  markAgentsSeen(ids) {
    if (ids.some((id) => !get().seenAgents[id])) set({ seenAgents: { ...get().seenAgents, ...Object.fromEntries(ids.map((id) => [id, true as const])) } });
  },
  githubSigningIn: false,
  async signInToGitHub() {
    if (get().githubSigningIn) return;
    get().dismissToast(githubSignInToast);
    set({ githubSigningIn: true });
    const r = await api.sync.signIn().catch(() => ({ ok: false, err: undefined as string | undefined }));
    set({ githubSigningIn: false });
    if (!r.ok) githubSignInToast = get().toast({ text: r.err ?? "The sign-in to GitHub didn't finish", icon: "alert", durationMs: 10_000 });
  },
  sidebarOpen: false,
  showShortcuts: false,
  renaming: null,
  menu: null,
  tagPicker: null,
  tagMenu: null,
  renamingTag: null,
  projectMenu: null,
  renamingProject: null,
  servers: null,
  serverSheet: null,
  serverMenu: null,
  serverAsks: [],
  newProject: false,
  following: null,
  phoneApp: false,
  phoneOffers: [],
  importingChats: false,
  sorting: false,
  tidying: false,
  openSort: () => set({ sorting: true }),
  welcome: false,
  // (The phone's home is a new chat, from its first moment.)
  draft: onPhone() ? { projectId: null, label: "" } : null,
  sent: {},

  startDraft(projectId, folder = null) {
    const s = get();
    const label = folder
      ? folder.split(/[\\/]/).filter(Boolean).pop() ?? folder
      : projectId && projectId !== "folder:_home"
        ? s.sidebar?.projects.find((p) => p.id === projectId)?.label ?? projectId.replace(/^folder:/, "").split("/").pop() ?? "this project"
        : "your home folder";
    set({ draft: { projectId, label, folder }, selectedId: null, detail: null, percy: false });
    // Bypassing picked for a new chat that was never sent isn't for the next one there.
    const c = get().composer;
    const prefs = Object.fromEntries(Object.entries(c.prefs).map(([k, p]) => [k, k.startsWith("new:") && p.mode === "bypassPermissions" ? { ...p, mode: undefined } : p]));
    set({ composer: { ...c, prefs } });
    // (On a phone the keyboard would jump up by itself: it comes when the message box is tapped.)
    if (!onPhone()) window.setTimeout(() => window.dispatchEvent(new Event("app:focus-composer")), 50);
  },

  noteSent(id, text) {
    set((s) => ({ sent: { ...s.sent, [id]: [...(s.sent[id] ?? []), text] } }));
  },

  clearSent(id, texts) {
    set((s) => {
      const left = (s.sent[id] ?? []).filter((t) => !texts.includes(t));
      return { sent: { ...s.sent, [id]: left } };
    });
  },

  returned: {},
  takeBack(id, items) {
    if (!items.length) return;
    // Each one's bubble, as the composer showed it, goes: it was never read.
    get().clearSent(id, items.map((i) => sentLabel(i.text, i.attachments.length)));
    const words = items.map((i) => i.text.trim()).filter(Boolean).join("\n\n");
    const now = get().composer.drafts[id] ?? "";
    get().setDraft(id, [words, now.trim()].filter(Boolean).join("\n\n"));
    const before = get().returned[id]?.images ?? [];
    set({ returned: { ...get().returned, [id]: { seq: ++returnSeq, images: [...items.flatMap((i) => i.attachments), ...before] } } });
    const n = items.length;
    // Said of another chat than the one on screen, it names it.
    const title = get().detail?.row.id === id ? null : (rowsOf(get()).find((r) => r.id === id)?.title ?? "another chat");
    const where = title ? ` in “${title.length > 40 ? `${title.slice(0, 39)}…` : title}”` : "";
    get().toast({ text: n === 1 ? `Claude hadn't read your message${where} yet, so it's back in the message box` : `Claude hadn't read ${n} of your messages${where} yet, so they're back in the message box`, icon: "alert", durationMs: 8000 });
  },
  consumeReturned(key) {
    if (!get().returned[key]) return;
    const next = { ...get().returned };
    delete next[key];
    set({ returned: next });
  },

  setDraft(key, text) {
    const c = get().composer;
    const keep = text.trim() ? text : "";
    if ((c.drafts[key] ?? "") === keep) return;
    const drafts = { ...c.drafts };
    if (keep) drafts[key] = keep;
    else delete drafts[key];
    set({ composer: { ...c, drafts } });
    unsavedDrafts[key] = keep;
    window.clearTimeout(draftTimer);
    draftTimer = window.setTimeout(flushDrafts, 500);
  },

  setPrefs(key, patch) {
    const c = get().composer;
    const next: ComposerPrefs = { ...c.prefs[key], ...patch };
    set({ composer: { ...c, prefs: { ...c.prefs, [key]: next } } });
    void api.composer.save({ prefs: { [key]: next } }).catch(() => {});
  },

  setShellRunning(key, on) {
    const cur = get().runningShells;
    if (!!cur[key] === on) return;
    const next = { ...cur };
    if (on) next[key] = true;
    else delete next[key];
    set({ runningShells: next });
  },

  adoptComposer(fromKey, toId, sentMode) {
    const c = get().composer;
    const picked = c.prefs[fromKey];
    if (!picked) return;
    const prefs = { ...c.prefs, [toId]: { ...picked, ...c.prefs[toId] } };
    // (What the chat has by now is what it was sent in, or was picked in the chat itself: that one stands.)
    const has = c.prefs[toId]?.mode ?? sentMode;
    if (picked.mode && picked.mode !== sentMode && has === sentMode) {
      prefs[toId].mode = picked.mode;
      void api.chat.setPermissionMode(toId, picked.mode).catch(() => {});
    }
    delete prefs[fromKey];
    set({ composer: { ...c, prefs } });
    void api.composer.save({ prefs: { [toId]: prefs[toId], [fromKey]: null } }).catch(() => {});
  },

  async init() {
    const [info, settings, sidebar, sync, composer] = await Promise.all([api.app.info(), api.settings.get(), api.list.sidebar(), api.sync.status(), api.composer.load().catch(() => ({ drafts: {}, prefs: {} }))]);
    set({ info, settings, sidebar, sync, welcome: info.firstRun, composer: { drafts: { ...composer.drafts, ...get().composer.drafts }, prefs: { ...composer.prefs, ...get().composer.prefs } } });
    window.addEventListener("beforeunload", flushDrafts);
    void get().loadWorkspaces();
    if (document.body.dataset.platform !== "android") {
      const heard = (a: ServerAsk) => !get().serverAsks.some((x) => x.id === a.id) && set({ serverAsks: [...get().serverAsks, a] });
      api.on("servers", (servers) => set({ servers }));
      api.on("server-ask", heard);
      api.on("server-asked", (id) => set({ serverAsks: get().serverAsks.filter((a) => a.id !== id) }));
      void api.server.list().then((servers) => set({ servers }), () => {});
      void api.server.asked().then((all) => all.forEach(heard), () => {});
    }
    api.on("workspaces-changed", () => {
      void get().loadWorkspaces();
      // (Claude Code may just have been installed from Settings.)
      if (!get().info?.claude.found) void api.app.info().then((i) => set({ info: i }));
    });
    window.addEventListener("blur", flushDrafts);
    const list = await api.list.conversations({ scope: get().scope, filter: get().filter });
    set({ list });
    // (The phone starts on its home, a new chat, not in the last one.)
    if (onPhone()) {
      if (!get().selectedId) get().startDraft(null);
    } else if (list.rows[0] && !get().selectedId) void get().select(list.rows[0].id);
    // Changes that come close together are read together: none of the chats is left out.
    // (null, after an import: everything, the open chat too.)
    let changedIds: string[] | undefined = [];
    api.on("index-changed", (ids) => {
      changedIds = ids && changedIds ? [...changedIds, ...ids] : undefined;
      window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => {
        const all = changedIds;
        changedIds = [];
        void get().refresh(all);
      }, 60);
    });
    api.on("sync-status", (s) => set({ sync: s }));
    api.on("chat-returned", (r) => get().takeBack(r.conversationId, r.items));
    // The network comes and goes between the sync's looks; Send follows it at once.
    const networkChanged = () => {
      const read = () => void api.sync.status().then((s) => set({ sync: s }));
      read();
      setTimeout(read, 2000); // the main process can see it a moment after this window does
      if (navigator.onLine && !get().sync?.paused) void api.sync.now();
    };
    window.addEventListener("online", networkChanged);
    window.addEventListener("offline", networkChanged);
    api.on("usage", (u) => set({ usage: u }));
    void api.browser.state().then((b) => set({ browser: b })).catch(() => {});
    api.on("browser-state", (b) => set({ browser: b }));
    void api.chat.usage().then((u) => {
      if (u && (!get().usage || u.at > get().usage!.at)) set({ usage: u });
    });
    api.on("settings-changed", (s) => set({ settings: s }));
    api.on("open-conversation", (id) => (set({ percy: false }), void get().select(id)));
    api.on("new-chat", (text) => {
      get().startDraft(null);
      get().setDraft("new:home", text);
    });
    api.on("open-percy", (message) => get().setPercy(true, message));
    // Keys in the first moments after alert mode took the window change nothing that matters.
    window.addEventListener(
      "keydown",
      (e) => {
        if ((e.key === "Enter" || e.key === "Escape") && Date.now() < get().alertGuardUntil) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
      },
      true,
    );
    window.addEventListener("focus", () => {
      if (Date.now() < get().alertGuardUntil) set({ alertGuardUntil: Date.now() + 3000 });
    });
    api.on("alert", ({ id, raised, text, why }) => {
      const tell = () => get().toast({ text, icon: why === "finished" ? "check" : "alert", actionLabel: "Open", onAction: () => (set({ percy: false }), void get().select(id)), durationMs: 15_000 });
      // A sheet is open, or a chat is being renamed: that isn't taken away from you.
      const busy = !!document.querySelector(".scrim") || !!get().renaming;
      // Into the message box, never onto a card's Allow button: a stray key must not approve anything.
      if (raised) set({ alertGuardUntil: Date.now() + 20_000 });
      if (!raised || busy) {
        if (get().selectedId !== id || get().percy) tell();
        return;
      }
      (document.activeElement as HTMLElement | null)?.blur();
      set({ percy: false });
      void Promise.resolve(get().select(id)).finally(() => {
        window.dispatchEvent(new Event("app:show-chat"));
        for (const ms of [0, 300, 900]) window.setTimeout(() => window.dispatchEvent(new Event("app:focus-composer")), ms);
      });
    });
    api.on("toast", (t) => void get().toast({ text: t.text }));
    api.on("follow-said", (t) => void get().toast({ text: t.text, ...(t.project ? { actionLabel: "See", onAction: () => set({ following: { id: t.project } }), durationMs: 20_000 } : {}) }));
    api.on("get-phone-app", (o) => set(o.chat ? { phoneOffers: [...get().phoneOffers.filter((x) => x !== o.chat), o.chat] } : { phoneApp: true }));
    api.on("follow-open", (t) => set({ following: { id: t.project } }));
    api.on("sort-chats", () => get().openSort());
    // The app moved a chat to another model (a usage limit): the model chip follows.
    api.on("model-switched", (r) => get().setPrefs(r.conversationId, { model: r.model }));
    // (Kept already, where it was picked: only shown here.)
    api.on("mode-switched", (r) => {
      const c = get().composer;
      set({ composer: { ...c, prefs: { ...c.prefs, [r.conversationId]: { ...c.prefs[r.conversationId], mode: r.mode } } } });
    });
    // A phone that was away hears of the modes picked meanwhile.
    window.addEventListener("app:resync-chat", () => {
      void api.composer.load().then((kept) => {
        const c = get().composer;
        const modes = Object.fromEntries(Object.entries(kept.prefs).filter(([k, p]) => !k.startsWith("new:") && p.mode).map(([k, p]) => [k, { ...c.prefs[k], mode: p.mode }]));
        set({ composer: { ...c, prefs: { ...c.prefs, ...modes } } });
      }, () => {});
    });
    // An update stays on screen until you act on it.
    const offerUpdate = (v: string | null) => {
      const text = `Pigeon ${v} is ready to install`;
      // One offer at a time, and none for a version that isn't coming any more.
      const shown = get().toasts.filter((t) => /^Pigeon .* is ready to install$/.test(t.text));
      if (v && shown.some((t) => t.text === text)) return;
      for (const t of shown) get().dismissToast(t.id);
      if (!v) return;
      get().toast({ text, icon: "check", actionLabel: "Restart", onAction: () => void api.app.restart(), durationMs: 24 * 60 * 60 * 1000 });
    };
    api.on("update-ready", offerUpdate);
    void api.app.updateReady().then(offerUpdate);
  },

  async refresh(ids) {
    const { scope, filter, selectedId } = get();
    const [sidebar, list] = await Promise.all([api.list.sidebar(), api.list.conversations({ scope, filter })]);
    // (Looking at one person's chats, and people don't show any more: back to all.)
    if (scope.kind === "person" && get().scope === scope && sidebar && !sidebar.people?.some((p) => p.id === scope.id)) {
      set({ sidebar });
      return get().setScope({ kind: "all" });
    }
    set({ sidebar, list });
    if (selectedId && (!ids || ids.includes(selectedId))) {
      const detail = await api.list.detail(selectedId);
      if (get().selectedId === selectedId) set({ detail });
    }
    if (get().search.open && get().search.text) get().setSearchText(get().search.text);
  },

  setAutomations(open) {
    set({ automations: open, percy: false, sidebarOpen: false });
  },

  setPercy(open, message = null) {
    set({ percy: open, percyPage: null, percyAt: message ? { id: message, n: Date.now() } : null, automations: false, sidebarOpen: false, focus: open ? false : get().focus });
    if (open) window.dispatchEvent(new Event("app:show-chat"));
  },

  openChat(id) {
    set({ percy: false, automations: false });
    void get().select(id);
    window.dispatchEvent(new Event("app:show-chat"));
  },

  selectAutomation(id) {
    set({ automationId: id });
  },

  async openProject(id, folder) {
    const scope: Scope = { kind: "project", id };
    set({ scope, filter: "all", sidebarOpen: false, automations: false, percy: false });
    const [sidebar, list] = await Promise.all([api.list.sidebar(), api.list.conversations({ scope, filter: "all" })]);
    set({ sidebar });
    if (get().scope !== scope) return;
    set({ list });
    get().startDraft(id, folder);
  },

  setScope(scope) {
    set({ scope, sidebarOpen: false, automations: false, percy: false });
    void api.list.conversations({ scope, filter: get().filter }).then((list) => {
      if (get().scope !== scope) return;
      set({ list });
      // A project with no chats yet: a new one, ready to type in (Figma A5).
      if (scope.kind === "project" && !list.counts.all && document.body.dataset.platform !== "android") return get().startDraft(scope.id);
      const sel = get().selectedId;
      if (!sel || !list.rows.some((r) => r.id === sel)) void get().select(list.rows[0]?.id ?? null);
    });
  },

  setFilter(filter) {
    set({ filter });
    void api.list.conversations({ scope: get().scope, filter }).then((list) => set({ list }));
  },

  async select(id) {
    set({ selectedId: id, renaming: null, draft: id ? null : get().draft });
    if (!id) {
      set({ detail: null });
      return;
    }
    const detail = await api.list.detail(id);
    if (get().selectedId !== id) return;
    set({ detail });
    if (detail?.row.updated) void api.list.markSeen(id);
  },

  setSearchText(text) {
    set((s) => ({ search: { ...s.search, text, open: true, active: 0 } }));
    window.clearTimeout(searchTimer);
    if (!text.trim()) {
      set((s) => ({ search: { ...s.search, result: null } }));
      return;
    }
    // Titles answer as you type; the debounce only keeps up with fast typists.
    searchTimer = window.setTimeout(async () => {
      const result = await api.list.search(text, { includeTools: get().search.includeTools });
      if (get().search.text === text) set((s) => ({ search: { ...s.search, result } }));
    }, 40);
  },

  setSearchOpen(open) {
    set((s) => ({ search: { ...s.search, open } }));
  },

  moveSearch(delta) {
    set((s) => ({ search: { ...s.search, active: Math.max(0, s.search.active + delta) } }));
  },

  setIncludeTools(v) {
    set((s) => ({ search: { ...s.search, includeTools: v } }));
    get().setSearchText(get().search.text);
  },

  toast(t) {
    const id = toastSeq++;
    const toast: Toast = { durationMs: t.actionLabel ? 6000 : 3500, ...t, id };
    const all = [...get().toasts, toast];
    set({ toasts: all.slice(-3) });
    // (One with no room left: its time is up.)
    for (const x of all.slice(0, -3)) x.onExpire?.();
    window.setTimeout(() => {
      const still = get().toasts.find((x) => x.id === id);
      if (!still) return;
      still.onExpire?.();
      get().dismissToast(id);
    }, toast.durationMs);
    return id;
  },

  dismissToast(id) {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },

  async togglePin(id) {
    const row = rowsOf(get()).find((r) => r.id === id) ?? get().detail?.row;
    if (!row) return;
    const r = await api.edit.apply(id, "pinned", !row.pinned);
    if (!r.ok) {
      get().toast({ text: r.err ?? "Couldn't change the pin", icon: "alert" });
      return;
    }
    get().toast({ text: row.pinned ? `Unpinned “${row.title}”` : `Pinned “${row.title}”`, icon: "check" });
  },

  async archive(id, archived = true) {
    const row = rowsOf(get()).find((r) => r.id === id) ?? get().detail?.row;
    if (!row) return;
    if (archived && get().selectedId === id) selectNeighbour(get(), id);
    const r = await api.edit.apply(id, "archived", archived);
    if (!r.ok) {
      get().toast({ text: r.err ?? "Couldn't archive it", icon: "alert" });
      return;
    }
    if (archived)
      get().toast({
        text: `Archived “${row.title}”`,
        icon: "check",
        actionLabel: "Undo",
        onAction: () => void api.edit.apply(id, "archived", false),
      });
  },

  remove(id) {
    // Delete waits out the Undo toast before anything leaves this PC.
    const row = rowsOf(get()).find((r) => r.id === id) ?? get().detail?.row;
    if (!row) return;
    // Never two writers: a conversation still open here is left alone (the main
    // process checks again before anything is deleted).
    if (row.runningHere) {
      get().toast({ text: `It's open in Claude Code on this ${pcWord()}. Close it there first, then delete.`, icon: "alert" });
      return;
    }
    if (get().selectedId === id) selectNeighbour(get(), id);
    set((s) => ({ hidden: new Set([...s.hidden, id]) }));
    let undone = false;
    get().toast({
      text: `Deleted “${row.title}”`,
      icon: "check",
      actionLabel: "Undo",
      onAction: () => {
        undone = true;
        set((s) => {
          const hidden = new Set(s.hidden);
          hidden.delete(id);
          return { hidden };
        });
      },
      onExpire: () => {
        if (undone) return;
        void api.edit.apply(id, "deleted", true).then((r) => {
          set((s) => {
            const hidden = new Set(s.hidden);
            hidden.delete(id);
            return { hidden };
          });
          if (!r.ok) get().toast({ text: r.err ?? `Couldn't delete “${row.title}”`, icon: "alert" });
        });
      },
    });
  },

  async rename(id, title) {
    set({ renaming: null });
    const clean = title.trim();
    const row = rowsOf(get()).find((r) => r.id === id) ?? get().detail?.row;
    if (!row || !clean || clean === row.title) return;
    const r = await api.edit.apply(id, "title", clean);
    if (!r.ok) get().toast({ text: r.err ?? "Couldn't rename it", icon: "alert" });
  },

  setPopover(popover) {
    set({ popover });
  },

  openMenu(id, x, y) {
    set({ menu: { id, x, y } });
  },

  closeMenu() {
    set({ menu: null });
  },
}));

function selectNeighbour(s: State, id: string) {
  // (On the phone the list isn't beside the chat: an archived or deleted one leaves you at home.)
  if (onPhone()) return s.startDraft(null);
  const rows = rowsOf(s).filter((r) => !s.hidden.has(r.id));
  const i = rows.findIndex((r) => r.id === id);
  const next = rows[i + 1] ?? rows[i - 1] ?? null;
  void s.select(next?.id ?? null);
}

export const visibleRows = (s: { list: ListResult | null; hidden: Set<string> }): ConversationRow[] => (s.list?.rows ?? []).filter((r) => !s.hidden.has(r.id));
