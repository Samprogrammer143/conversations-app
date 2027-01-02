// The phone app (Figma "Phone update"): three tabs over one bar at the bottom, your chats behind
// the screen on the left, and pages and sheets over them. The chat itself is the desktop's own.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "../../renderer/components/Icon";
import { Detail } from "../../renderer/features/Detail";
import { Toasts } from "../../renderer/features/Overlays";
import { PhotoSheet } from "./PhotoSheet";
import { PrivacySheet } from "../../renderer/features/People";

import { useStore } from "../../renderer/lib/store";
import { native, type Opening } from "../native";
import { savedWorkspaces } from "../github";
import { control, session, setWorkspaceName, useBack, usePhone } from "../state";
import { AutomationPage, AutomationsPage, RunSheet } from "./Autos";
import { CallBar, CallPage, CallScreen, CallsPage } from "./Call";
import { call, showCall, useCall } from "../call";
import { ChatMenu, MoveSheet, readWorkspace, RenameSheet, RunOnSheet, TagsSheet } from "./Chat";
import { AllChats, Drawer, ProjectPage } from "./Drawer";
import { JoiningSheet } from "./Joining";
import { cls } from "./kit";
import { percyAsks, percyUnread, seen, startLive, useLive } from "./live";
import { useNav, type Page, type Tab } from "./nav";
import { Needs, useNeeds } from "./Needs";
import { allow, startNotify } from "./notify";
import { PlacePage, startPlace } from "./Place";
import { goHome, openChat } from "./open";
import { ConnectionPage, ConnectionsPage, ConnectionTools } from "./Connections";
import { FilesPage, PcsPage, PeoplePage, SearchPage, ServerPage, SettingsPage, WorkspacesSheet } from "./Pages";
import { PercyAbout, PercyBounds, PercyEyes, PercyKnows, PercyLog, PercyPixels, PercySettingsPage, PercyTab } from "./Percy";
import { UsageSheet } from "./Usage";
import { startWidget } from "./widget";

/** The strip of the screen that stays beside your chats. */
const STRIP = 68;
const SWIPED = "conversations.phone.swiped";

function PageView({ p }: { p: Page }) {
  switch (p.k) {
    case "search":
      return <SearchPage />;
    case "settings":
      return <SettingsPage />;
    case "connections":
      return <ConnectionsPage />;
    case "connection":
      return <ConnectionPage id={p.id} />;
    case "connection-tools":
      return <ConnectionTools id={p.id} />;
    case "pcs":
      return <PcsPage />;
    case "people":
      return <PeoplePage />;
    case "server":
      return <ServerPage id={p.id} />;
    case "files":
      return <FilesPage project={p.project} title={p.title} />;
    case "project":
      return <ProjectPage id={p.id} title={p.title} />;
    case "all-chats":
      return <AllChats />;
    case "automations":
      return <AutomationsPage />;
    case "automation":
      return <AutomationPage id={p.id} />;
    case "percy":
      return <PercyAbout />;
    case "percy-eyes":
      return <PercyEyes />;
    case "percy-knows":
      return <PercyKnows />;
    case "percy-log":
      return <PercyLog />;
    case "percy-bounds":
      return <PercyBounds />;
    case "percy-settings":
      return <PercySettingsPage />;
    case "percy-place":
      return <PlacePage />;
    case "percy-calls":
      return <CallsPage />;
    case "percy-call":
      return <CallPage id={p.id} />;
  }
}

function Sheets() {
  const sheet = useNav((s) => s.sheet);
  const close = () => useNav.getState().open(null);
  switch (sheet?.k) {
    case "usage":
      return <UsageSheet onClose={close} />;
    case "run-on":
      return <RunOnSheet onClose={close} />;
    case "workspaces":
      return <WorkspacesSheet onClose={close} />;
    case "move":
      return <MoveSheet chat={sheet.chat} onClose={close} />;
    case "tags":
      return <TagsSheet chat={sheet.chat} onClose={close} />;
    case "rename":
      return <RenameSheet chat={sheet.chat} onClose={close} />;
    case "automation":
      return <RunSheet chat={sheet.chat} onClose={close} />;
    default:
      return null;
  }
}

function Bar() {
  const tab = useNav((s) => s.tab);
  const goTab = useNav((s) => s.goTab);
  const needs = useNeeds();
  const percy = useLive((s) => s.percy);
  const letter = percyUnread(percy).length + percyAsks(percy).length > 0;
  const tap = (t: Tab) => () => {
    // Chats, tapped while in a chat: home.
    if (t === "chats" && tab === "chats") return goHome();
    goTab(t);
  };
  return (
    <nav className="ph-bar" aria-label="Pigeon">
      <button type="button" aria-label="Chats" aria-current={tab === "chats" ? "page" : undefined} onClick={tap("chats")}>
        <Icon name="messages-square" size={24} />
      </button>
      <button type="button" aria-label={needs.any ? "Needs you: something waits" : "Needs you"} aria-current={tab === "needs" ? "page" : undefined} onClick={tap("needs")}>
        <Icon name="tray" size={24} />
        {needs.any && <span className="dot" />}
      </button>
      <button type="button" aria-label={letter ? "Percy: he wrote to you" : "Percy"} aria-current={tab === "percy" ? "page" : undefined} onClick={tap("percy")}>
        <PercyPixels />
        {letter && <span className="dot" />}
      </button>
    </nav>
  );
}

/** Can this be scrolled sideways, that way? Then a swipe over it is its own. */
function ownsSwipe(t: EventTarget | null, dx: number): boolean {
  for (let el = t as HTMLElement | null; el && el !== document.body; el = el.parentElement) {
    if (el.scrollWidth <= el.clientWidth + 1) continue;
    const o = getComputedStyle(el).overflowX;
    if ((o === "auto" || o === "scroll") && (dx > 0 ? el.scrollLeft > 0 : el.scrollLeft + el.clientWidth < el.scrollWidth - 1)) return true;
  }
  return false;
}

/** The drawer follows the finger; let go, it goes where it was heading. */
function useSwipe(app: React.RefObject<HTMLDivElement | null>, stage: React.RefObject<HTMLDivElement | null>) {
  const open = useNav((s) => s.drawer);
  const at = useRef({ open });
  at.current.open = open;
  const settle = useRef(0);
  const place = (x: number | null) => {
    const el = stage.current;
    const w = window.innerWidth - STRIP;
    if (!el) return;
    const to = x ?? (at.current.open ? w : 0);
    window.clearTimeout(settle.current);
    // The list stays in sight until the screen is all the way back over it.
    if (to > 0 || x !== null) el.classList.add("aside");
    else settle.current = window.setTimeout(() => el.classList.remove("aside"), 340);
    el.style.setProperty("--x", `${to}px`);
    for (const both of [el, el.previousElementSibling as HTMLElement]) {
      both.classList.toggle("dragging", x !== null);
      both.style.setProperty("--part", String(to / w));
    }
  };
  useLayoutEffect(() => {
    place(null);
    const on = () => place(null);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, [open]);
  useEffect(() => {
    const el = app.current!;
    let d: { x: number; y: number; on: boolean; last: number; lastAt: number; startAt: number; speed: number; target: EventTarget | null } | null = null;
    const start = (e: TouchEvent) => {
      const { tab, pages, menu, sheet } = useNav.getState();
      const t = e.target as HTMLElement;
      d = null;
      // (While it shows the swipe, the screen holds still under a finger: a tap lands on what it was aimed at.)
      document.body.classList.add("held");
      if (e.touches.length !== 1 || menu || sheet || pages[tab].length || t.closest(".menu, .ph-sheet-wrap, .agent-panel, .scrim, input[type=range]")) return;
      const p = e.touches[0];
      d = { x: p.clientX, y: p.clientY, on: false, last: p.clientX, lastAt: e.timeStamp, startAt: e.timeStamp, speed: 0, target: e.target };
    };
    const move = (e: TouchEvent) => {
      if (!d) return;
      const p = e.touches[0] ?? e.changedTouches[0];
      const dx = p.clientX - d.x;
      const dy = p.clientY - d.y;
      if (!d.on) {
        if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) return void (d = null);
        if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
        // (Text being selected, or something that scrolls that way: not ours.)
        if (dx > 0 === at.current.open || ownsSwipe(d.target, dx) || !window.getSelection()?.isCollapsed) return void (d = null);
        d.on = true;
        (document.activeElement as HTMLElement | null)?.blur?.();
      }
      if (e.cancelable) e.preventDefault();
      const w = window.innerWidth - STRIP;
      if (e.timeStamp > d.lastAt) d.speed = (p.clientX - d.last) / (e.timeStamp - d.lastAt);
      d.last = p.clientX;
      d.lastAt = e.timeStamp;
      place(Math.max(0, Math.min(w, (at.current.open ? w : 0) + dx)));
    };
    const end = (e: TouchEvent) => {
      setTimeout(() => document.body.classList.remove("held"), 60);
      // (A flick can be over before one move of it was heard.)
      if (d && !d.on && e.type === "touchend") move(e);
      if (!d?.on) return void (d = null);
      const w = window.innerWidth - STRIP;
      // (Where it was let go: a quick flick can end well past its last move.)
      const p = e.type === "touchend" ? e.changedTouches[0].clientX : d.last;
      const x = (at.current.open ? w : 0) + p - d.x;
      const since = e.timeStamp - d.lastAt;
      const quick = e.timeStamp - d.startAt < 300 ? (p - d.x) / Math.max(1, e.timeStamp - d.startAt) : 0;
      const speed = quick || (p !== d.last && since > 0 ? (p - d.last) / since : since < 80 ? d.speed : 0);
      const to = speed > 0.4 ? true : speed < -0.4 ? false : x > w * 0.4;
      d = null;
      if (to === at.current.open) place(null);
      else useNav.getState().setDrawer(to);
    };
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end);
    el.addEventListener("touchcancel", end);
    return () => {
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", end);
      el.removeEventListener("touchcancel", end);
    };
  }, []);
}

/** The keyboard is up: the bar gives its room to what you write. */
function useKeyboard() {
  useEffect(() => {
    let tall = window.innerHeight;
    let wide = window.innerWidth;
    const look = () => {
      if (window.innerWidth !== wide) [tall, wide] = [window.innerHeight, window.innerWidth];
      tall = Math.max(tall, window.innerHeight);
      document.body.classList.toggle("kb", tall - (window.visualViewport?.height ?? window.innerHeight) > 120);
    };
    look();
    window.addEventListener("resize", look);
    window.visualViewport?.addEventListener("resize", look);
    return () => {
      window.removeEventListener("resize", look);
      window.visualViewport?.removeEventListener("resize", look);
      document.body.classList.remove("kb");
    };
  }, []);
  // The focus ring shows once a real keyboard moves about, until the next touch (app.css, .keys).
  useEffect(() => {
    const key = (e: KeyboardEvent) => void (/^(Tab|Arrow)/.test(e.key) && document.body.classList.add("keys"));
    const touch = () => document.body.classList.remove("keys");
    window.addEventListener("keydown", key, true);
    window.addEventListener("pointerdown", touch, true);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("pointerdown", touch, true);
      touch();
    };
  }, []);
}

/** The first time in the app: the screen leans aside to show what's behind it, until you've swiped once. */
function SwipeHint() {
  const [show, setShow] = useState(() => !localStorage.getItem(SWIPED));
  const drawer = useNav((s) => s.drawer);
  const home = useNav((s) => s.tab === "chats" && !s.pages.chats.length && !s.sheet);
  const draft = useStore((s) => !!s.draft && !s.detail);
  useEffect(() => {
    if (!drawer || !show) return;
    localStorage.setItem(SWIPED, "1");
    setShow(false);
  }, [drawer, show]);
  const on = show && home && draft;
  useEffect(() => {
    document.body.classList.toggle("teach", on);
    return () => document.body.classList.remove("teach");
  }, [on]);
  return on ? (
    <p className="ph-hint" role="note">
      <Icon name="chevron-right" size={16} />
      Swipe right for your chats
    </p>
  ) : null;
}

/** A notification or the widget was tapped. */
function goTo(o: Opening) {
  const go = () => {
    if (o.ring) void call({ ring: o.ring, locked: o.locked, ...(there() ? { device: o.device } : {}) });
    else if (o.screen === "call") void showCall(true);
    else if (o.chat) openChat(o.chat);
    else if (o.percy || o.screen === "percy") {
      useNav.setState((n) => ({ tab: "percy", pages: { ...n.pages, percy: [] }, drawer: false, menu: null, sheet: null }));
      if (o.percy) useStore.setState({ percyAt: { id: o.percy, n: Date.now() } });
    } else if (o.screen === "needs") useNav.setState((n) => ({ tab: "needs", pages: { ...n.pages, needs: [] }, drawer: false, menu: null, sheet: null, joinHidden: null }));
    else if (o.screen === "usage") useNav.setState({ tab: "chats", drawer: false, menu: null, sheet: { k: "usage" } });
    else if (o.screen === "new") goHome();
  };
  const mine = ++tapped;
  const last = () => mine === tapped && go();
  const s = session();
  const there = () => s?.state.pcs.find((p) => p.device === o.device);
  if (!o.device || !s || s.state.current === o.device) return go();
  if (!there()) {
    // Another workspace's PC: the app starts again in that one, and goes there then.
    const ws = savedWorkspaces().find((w) => w.room !== s.ws.room && w.pcs.some((p) => p.device === o.device));
    if (!ws) return go();
    sessionStorage.setItem(OPENING, JSON.stringify(o));
    return control.switchTo(ws);
  }
  // (You are waiting on the line: the call itself waits for that PC.)
  if (o.ring) return go();
  // (Just started, that PC may not have answered yet: a moment for it, then with the one there is.)
  const until = Date.now() + 8_000;
  const look = () => {
    if (mine !== tapped) return;
    const p = there();
    if (p?.online && p.allowed) {
      s.usePc(o.device!);
      void s.whenReady(10_000).then(last, last);
    } else if (Date.now() > until) last();
    else setTimeout(look, 250);
  };
  look();
}
let tapped = 0;
const OPENING = "conversations.phone.opening";
/** Where a notification of another workspace was going, before the app started again in it. */
function wasGoing(): Opening | null {
  try {
    return JSON.parse(sessionStorage.getItem(OPENING) ?? "null") as Opening | null;
  } catch {
    return null;
  } finally {
    sessionStorage.removeItem(OPENING);
  }
}

export function PhoneApp() {
  const app = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const tab = useNav((s) => s.tab);
  const pages = useNav((s) => s.pages[s.tab]);
  const drawer = useNav((s) => s.drawer);
  const percyOn = useLive((s) => !!s.percy?.settings.on);
  const detail = useStore((s) => s.detail?.row.id ?? null);
  const { session: ses, state } = usePhone();
  useSwipe(app, stage);
  useKeyboard();
  useEffect(() => {
    // Whatever in the window opens a chat, Percy or the automations goes to its tab here.
    useStore.setState({
      openChat,
      setPercy: (open) => open && useNav.getState().goTab("percy"),
      setAutomations: (open) => open && useNav.getState().push({ k: "automations" }, "chats"),
    });
    void useStore.getState().init();
    startLive();
    startNotify();
    startPlace();
    startWidget();
    const going = wasGoing();
    if (going) goTo(going);
    void native?.opened().then((o) => (o.chat || o.percy || o.screen) && goTo(o), () => {});
    const l = native?.addListener("opened", goTo);
    return () => void l?.then((x) => x.remove());
  }, []);
  // The workspace's name as the PC has it.
  const ready = !!state?.current && !!ses?.ready();
  useEffect(() => {
    if (ready && ses) void readWorkspace().then((n) => n && setWorkspaceName(ses.ws.room, n));
  }, [ready, ses]);
  // The chat on the screen is read as it finishes.
  const news = useLive((s) => s.news);
  useEffect(() => {
    if (tab === "chats" && !pages.length && detail && document.visibilityState === "visible" && news?.some((n) => n.chat === detail && n.kind !== "limit")) seen([detail]);
  }, [tab, pages.length, detail, news]);
  // Android's back, when nothing is open over the tab: a chat goes home, another tab to Chats.
  useEffect(() => {
    control.back = () => {
      const { tab } = useNav.getState();
      if (tab !== "chats") return useNav.getState().goTab("chats"), true;
      if (useStore.getState().detail) return goHome(), true;
      return false;
    };
    return () => void (control.back = () => false);
  }, []);
  const over = pages.length > 0;
  // A call goes on: its bar stands over the message box, or over the tabs where there is none.
  const calling = useCall((c) => c.phase !== "off" && !c.open);
  const boxless = over || tab === "needs" || (tab === "percy" && !percyOn);
  const tabClass = (t: Tab) => cls("ph-tab", t, (tab !== t || over) && "away");
  return (
    <>
      <div className={cls("ph-app", drawer && "drawer-open")} ref={app}>
        <div className="ph-behind" inert={!drawer}>
          <Drawer />
        </div>
        <div className="ph-stage" ref={stage}>
          <div className={cls("ph-main", calling && boxless && "on-call")} inert={drawer}>
            <div className={tabClass("chats")} inert={tab !== "chats" || over}>
              <Detail narrow />
              {tab === "chats" && <SwipeHint />}
            </div>
            <div className={tabClass("needs")} inert={tab !== "needs" || over}>
              {tab === "needs" && <Needs />}
            </div>
            <div className={tabClass("percy")} inert={tab !== "percy" || over}>
              <PercyTab shown={tab === "percy" && !over} />
            </div>
            {pages.map((p, i) => (
              <div key={`${tab}${i}${p.k}`} className={cls("ph-over", i < pages.length - 1 && "away")} inert={i < pages.length - 1}>
                <PageView p={p} />
              </div>
            ))}
            {calling && boxless && (
              <div className="ph-callfloat">
                <CallBar />
              </div>
            )}
            <Bar />
          </div>
          {drawer && <CloseDrawer />}
        </div>
      </div>
      <CallScreen />
      <ChatMenu />
      <Sheets />
      <JoiningSheet />
      <AskNotify />
      <PhotoSheet />
      <Toasts />
      <PrivacySheet />
    </>
  );
}

const closeDrawer = () => useNav.getState().setDrawer(false);
function CloseDrawer() {
  useBack(closeDrawer);
  return <button type="button" className="ph-close" aria-label="Back to the app" onClick={closeDrawer} />;
}

/** Android's own question, once you've looked around: on another tab, or back from a chat (never over one). */
function AskNotify() {
  const tab = useNav((s) => s.tab);
  const chat = useStore((s) => !!s.detail);
  const read = useRef(false);
  useEffect(() => {
    if (chat) read.current = true;
    if (!native || (tab === "chats" && (chat || !read.current))) return;
    void native.notifyState().then((n) => !n.asked && !n.allowed && void allow(), () => {});
  }, [tab, chat]);
  return null;
}

