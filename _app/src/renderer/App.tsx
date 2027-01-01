import { FollowSheet } from "./features/setup/Projects";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { LEAVE_MS } from "./lib/motion";
import { Sidebar, UsageMeters } from "./features/Sidebar";
import { ConversationList } from "./features/ConversationList";
import { composerKey, Detail } from "./features/Detail";
import { AutomationDetail, AutomationList } from "./features/Automations";
import { PercyDetail } from "./features/Percy";
import { PairingCard } from "./features/setup/PairingCard";
import { PhoneAppSheet } from "./features/PhoneApp";
import { PhoneAsk } from "./features/PhoneAsk";
import { ContextMenu, SearchResults, ShortcutOverlay, SyncPopover, Toasts, Welcome, copyResumeCommand } from "./features/Overlays";
import { AddWorkspaceSheet, DisconnectWorkspaceSheet, RenameWorkspaceSheet, SignInSheet, SwitchingOverlay, switchWorkspace } from "./features/Workspaces";
import { useStore } from "./lib/store";
import { TagMenu, TagPicker } from "./features/Tags";
import { PrivacySheet, WhoPrompt } from "./features/People";
import { NewProjectSheet, ProjectMenu } from "./features/Projects";
import { SortChats } from "./features/SortChats";
import { TidyProjects } from "./features/TidyProjects";
import { ServerMenu, ServerSheets } from "./features/Servers";
import { ImportEarlierChats } from "./features/ImportChats";
import { api } from "./lib/api";
import { isBack, isDelete, mod, modKey } from "./lib/keys";

/** Full three panes from 1100 px; the sidebar folds away below that; list and conversation stack below 900 px. (Focus mode's usage meters follow the same 1100 px line: layout.css .focus-usage.) */
function useWidth() {
  const [w, setW] = useState(window.innerWidth);
  useEffect(() => {
    const on = () => setW(window.innerWidth);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return w;
}

export function App() {
  const width = useWidth();
  const init = useStore((s) => s.init);
  const sidebarOpen = useStore((s) => s.sidebarOpen);
  const focus = useStore((s) => s.focus);
  const automations = useStore((s) => s.automations);
  const percy = useStore((s) => s.percy);
  const browserScope = useStore((s) => s.percy && !s.focus ? "percy" :
    s.draft ? composerKey(null, s.draft.projectId, s.draft.folder ?? null) : s.selectedId ?? "home");
  useLayoutEffect(() => {
    // Ignore a late state or an old placeholder when cycling through chats.
    let current = true;
    useStore.setState({ browser: null });
    const accept = (browser: import("../shared/api").BrowserState) => {
      if (current && browser.scope === browserScope) useStore.setState({ browser });
    };
    const off = api.on("browser-state", accept);
    void api.browser.focus(browserScope).then(accept).catch(() => {});
    return () => { current = false; off(); };
  }, [browserScope]);
  const usage = useStore((s) => s.usage);
  const settings = useStore((s) => s.settings);
  const [hidden, setHidden] = useState(false); // sidebar hidden by choice at full width
  const [showDetail, setShowDetail] = useState(false); // stacked layout: which pane

  const wide = width >= 1100;
  const stacked = width < 900;
  const sidebarInline = wide && !hidden;

  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    document.body.classList.toggle("solid", settings?.windowMaterial === "solid");
  }, [settings?.windowMaterial]);

  // Sidebar toggle: inline at full width, as an overlay when the window is narrow.
  useEffect(() => {
    const toggle = () => {
      if (wide) setHidden((h) => !h);
      else useStore.setState((s) => ({ sidebarOpen: !s.sidebarOpen }));
    };
    window.addEventListener("app:toggle-sidebar", toggle);
    return () => window.removeEventListener("app:toggle-sidebar", toggle);
  }, [wide]);

  // Keyboard: every action has a shortcut; holding Ctrl (Cmd on a Mac) shows them all.
  useEffect(() => {
    let holdTimer: number | undefined;
    const s = () => useStore.getState();
    const hold = modKey();
    const onDown = (e: KeyboardEvent) => {
      // (The agent panel keeps its keys too: Delete, arrows and Enter there aren't for the chat list.)
      const typing = (e.target as HTMLElement)?.closest("input, textarea, [contenteditable], .agent-panel");
      if (e.key === hold && !e.repeat) {
        holdTimer = window.setTimeout(() => useStore.setState({ showShortcuts: true }), 650);
        return;
      }
      window.clearTimeout(holdTimer);
      if (s().showShortcuts) useStore.setState({ showShortcuts: false });
      // (In Percy's chat no key acts on the chat you came from.)
      const id = s().percy && !s().focus ? null : s().selectedId;
      const key = e.key.toLowerCase();
      if (mod(e) && !e.shiftKey && key === "f") {
        // Focus mode: only the chat, and the usage meters. The same key comes back.
        e.preventDefault();
        if (e.repeat) return;
        // What floats over the sidebar closes with it; a narrow window comes back to the chat.
        useStore.setState({ focus: !s().focus, sidebarOpen: false, popover: null, search: { ...s().search, open: false } });
        if (stacked && id) setShowDetail(true);
      } else if (mod(e) && !e.shiftKey && key === "k") {
        e.preventDefault();
        // Search lives in the sidebar: it comes back for it.
        if (s().focus) {
          useStore.setState({ focus: false });
          setHidden(false);
        }
        if (!wide && !s().sidebarOpen) useStore.setState({ sidebarOpen: true });
        window.setTimeout(() => window.dispatchEvent(new Event("app:focus-search")), 0);
      } else if (mod(e) && !e.shiftKey && key === "n") {
        e.preventDefault();
        s().startDraft(s().detail?.row.projectId ?? null);
      } else if (mod(e) && !e.shiftKey && key === "b") {
        e.preventDefault();
        if (s().focus) {
          useStore.setState({ focus: false, sidebarOpen: !wide });
          setHidden(false);
        } else window.dispatchEvent(new Event("app:toggle-sidebar"));
      } else if (e.ctrlKey && e.shiftKey && /^Digit[1-9]$/.test(e.code)) {
        // Ctrl+Shift+1, 2, …: the workspaces set up on this PC, in the switcher's order.
        // Control on a Mac too: Cmd+Shift+3, 4 and 5 are the Mac's screenshots.
        e.preventDefault();
        const ws = s().workspaces;
        const w = ws?.workspaces.filter((x) => x.setUp && !x.disconnected)[Number(e.code.slice(5)) - 1];
        if (w && w.id !== ws?.current) void switchWorkspace(w);
      } else if (mod(e) && ["1", "2", "3"].includes(e.key) && !s().focus && !s().automations && !s().percy) {
        e.preventDefault();
        s().setFilter((["all", "updated", "live"] as const)[Number(e.key) - 1]);
      } else if (mod(e) && !e.shiftKey && key === "d" && id) {
        e.preventDefault();
        void s().togglePin(id);
      } else if (mod(e) && !e.shiftKey && key === "e" && id) {
        e.preventDefault();
        void s().archive(id, true);
      } else if (mod(e) && e.shiftKey && key === "b") {
        // The browser: beside the chat, or collapsed to the chip (a first one opens on Google).
        e.preventDefault();
        if (e.repeat) return;
        if (stacked && (id || s().draft)) setShowDetail(true);
        const b = s().browser;
        if (!b?.open) void api.browser.open("https://www.google.com/");
        else void api.browser.setShown(!b.shown);
      } else if (mod(e) && e.shiftKey && key === "c" && id && !typing) {
        e.preventDefault();
        copyResumeCommand(id);
      } else if (mod(e) && e.shiftKey && key === "s") {
        e.preventDefault();
        void api.sync.now();
      } else if (mod(e) && e.key === ",") {
        // (A Mac's app menu takes Cmd+, before it gets here.)
        e.preventDefault();
        void api.app.showSettings();
      } else if (!typing && e.key === "F2" && id) {
        e.preventDefault();
        useStore.setState({ renaming: id });
      } else if (!typing && isDelete(e) && id) {
        e.preventDefault();
        s().remove(id);
      } else if (!s().focus && (isBack(e) || (!typing && e.key === "Escape" && stacked && showDetail))) {
        if (stacked) setShowDetail(false);
      } else if (!typing && (e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
        // Left and Right, with nothing being typed: the workspace before or after this one.
        if ((e.target as HTMLElement)?.closest(".menu, .popover, .sheet, [role=dialog]") || document.querySelector(".scrim, .menu")) return;
        const ws = s().workspaces;
        const setUp = ws?.workspaces.filter((x) => x.setUp && !x.disconnected) ?? [];
        const i = setUp.findIndex((x) => x.id === ws?.current);
        if (setUp.length < 2 || i < 0) return;
        e.preventDefault();
        if (e.repeat) return;
        void switchWorkspace(setUp[(i + (e.key === "ArrowRight" ? 1 : setUp.length - 1)) % setUp.length]);
      } else if (!typing && e.key === "Enter" && id && !(e.target as HTMLElement)?.closest("button, .menu")) {
        if (stacked) setShowDetail(true);
        window.dispatchEvent(new Event("app:focus-composer"));
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.key === hold) {
        window.clearTimeout(holdTimer);
        useStore.setState({ showShortcuts: false });
      }
    };
    const onBlur = () => {
      window.clearTimeout(holdTimer);
      useStore.setState({ showShortcuts: false });
    };
    window.addEventListener("keydown", onDown);
    // A shortcut pressed while a page in the browser had the keyboard: handled as if pressed here.
    // (On the body, so it reaches onDown with an element as its target, as a real key press does.)
    const offBrowserKeys = api.on("browser-shortcut", (k) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: k.key, ctrlKey: k.control, metaKey: k.meta, shiftKey: k.shift, altKey: k.alt, bubbles: true, cancelable: true })));
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onDown);
    offBrowserKeys();
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [wide, stacked, showDetail]);

  // Alert mode brought a chat forward: a narrow window shows the chat, not the list.
  useEffect(() => {
    const show = () => setShowDetail(true);
    window.addEventListener("app:show-chat", show);
    return () => window.removeEventListener("app:show-chat", show);
  }, []);

  // Stacked layout: choosing a conversation moves to it.
  const selectedId = useStore((s) => s.selectedId);
  useEffect(() => {
    if (selectedId && (!stacked || document.activeElement?.closest(".list-col"))) setShowDetail(true);
  }, [selectedId, stacked]);

  // Leaving Automations: the chats come back with a short slide, not an instant swap.
  const [back, setBack] = useState(false);
  const wasAutomations = useRef(automations);
  useEffect(() => {
    if (wasAutomations.current && !automations) {
      setBack(true);
      const t = setTimeout(() => setBack(false), LEAVE_MS + 40);
      wasAutomations.current = automations;
      return () => clearTimeout(t);
    }
    wasAutomations.current = automations;
  }, [automations]);

  return (
    <>
      <div className={`app${sidebarInline && !focus ? "" : " collapsed"}${focus ? " focus" : ""}`}>
        {sidebarInline && !focus && <Sidebar />}
        <main className={`content${stacked || focus ? " stacked" : ""}${percy && !focus && !stacked ? " no-list" : ""}${back ? " view-back" : ""}`}>
          {!focus && !percy && (!stacked || !showDetail) && (automations ? <AutomationList showSidebarToggle={!sidebarInline} onOpen={() => stacked && setShowDetail(true)} /> : <ConversationList showSidebarToggle={!sidebarInline} onOpen={() => stacked && setShowDetail(true)} />)}
          {(focus || percy || !stacked || showDetail) && (percy && !focus ? <PercyDetail sidebarToggle={!sidebarInline} /> : automations && !focus ? <AutomationDetail narrow={!wide} onBack={stacked ? () => setShowDetail(false) : undefined} /> : <Detail narrow={!wide && !focus} onBack={stacked && !focus ? () => setShowDetail(false) : undefined} />)}
        </main>
        {focus && (
          <div className="focus-usage">
            <UsageMeters usage={usage} />
          </div>
        )}
        {!focus && !sidebarInline && sidebarOpen && (
          <>
            <div style={{ position: "fixed", inset: 0, zIndex: 39 }} onMouseDown={() => useStore.setState({ sidebarOpen: false })} />
            <Sidebar overlay />
          </>
        )}
      </div>
      <SearchResults />
      <SyncPopover />
      <ContextMenu />
      <TagPicker />
      <TagMenu />
      <ProjectMenu />
      <NewProjectSheet />
      <FollowSheet />
      <PhoneAppSheet />
      <SortChats />
      <TidyProjects />
      <ServerMenu />
      <ServerSheets />
      <ImportEarlierChats />
      <Toasts />
      <PairingCard />
      <PhoneAsk />
      <AddWorkspaceSheet />
      <RenameWorkspaceSheet />
      <DisconnectWorkspaceSheet />
      <SignInSheet />
      <PrivacySheet />
      <WhoPrompt />
      <SwitchingOverlay />
      <ShortcutOverlay />
      <Welcome />
    </>
  );
}
