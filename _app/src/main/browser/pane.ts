// The built-in browser (Figma: "Browser (for review)" B1-B12): web pages beside the chat, in a
// WebContentsView over the main window. One browser per workspace: its own profile
// (persist:browser-<workspace>), so sign-ins never mix between workspaces. The pages get nothing
// of the app: no preload, sandboxed, no device permissions, only http(s) pages.
//
// The window draws the browser's toolbar and a placeholder; it tells this module where the
// placeholder is (setBounds), and the page goes exactly there. null hides it (collapsed, another
// view, or a menu or sheet over that spot: a native view always draws above the window's DOM).

import { app, BrowserWindow, WebContentsView, session as electronSession, type Session, type WebContents } from "electron";
import { EventEmitter } from "node:events";
import { addressFor, isFrameUrl, isPageUrl, isWebUrl } from "./address";
import { KEY_FOCUSED, LOCATE, NAME_OF, READ_PAGE, SHOW_ACTION, TYPE_FOCUSED } from "./page-script";

export { addressFor, isWebUrl };

/** A model using a tab: whose, and what it is doing (the glowing logo in the address bar). */
export interface TabAgent {
  company: "Anthropic" | "OpenAI";
  model: string;
  conversationId: string | null;
  /** working: acting now; waiting: needs your OK; paused: you took over; idle: open, not acting. */
  state: "working" | "waiting" | "paused" | "idle";
  /** What it is doing ("clicking Request indexing"), while working. */
  action: string | null;
}

export interface BrowserTab {
  id: number;
  url: string;
  title: string;
  loading: boolean;
  agent: TabAgent | null;
}

/** Who a model's tool call comes from (each chat has its own key), looked up when it acts. */
export interface AgentOwner {
  model: string;
  conversationId: string | null;
}

/** Thrown to a model's tool call: the reason goes back to it as the tool's error. */
export class AgentRefused extends Error {}

const OPENAI = /^(gpt-|o\d|codex)/i;
/** Tabs at most (each is a renderer process). */
const MAX_TABS = 12;
/** Sign-in popups open at once, at most. */
const MAX_POPUPS = 3;
/** Ctrl/Cmd + these reach the app even while a page has the keyboard. */
const APP_KEYS = new Set(["b", "k", "n", "f", "m", "1", "2", "3", ",", "w"]);
const IDLE_AFTER_MS = 4000;
const ISOLATED_WORLD = 1001;

export interface BrowserState {
  /** The browser has tabs (the chip or the pane shows). */
  open: boolean;
  /** Shown beside the chat (otherwise collapsed to the chip). */
  shown: boolean;
  tabs: BrowserTab[];
  activeId: number | null;
  canGoBack: boolean;
  canGoForward: boolean;
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

const PASSWORD_REFUSAL = "That's a password field: the app fills passwords in itself (Settings > Browser > Passwords). Ask the user to sign in, or to save the password, instead.";

export class BrowserPane extends EventEmitter {
  private tabs = new Map<number, { view: WebContentsView; tab: BrowserTab }>();
  private order: number[] = [];
  private activeId: number | null = null;
  private bounds: Bounds | null = null;
  private shown = false;
  private session: Session;
  private popups = 0;
  private lastPageTab = 0;
  private lastPopup = 0;
  private lastBounds: Bounds | null = null;
  private watched = new WeakSet<BrowserWindow>();

  constructor(
    private win: () => BrowserWindow | null,
    workspaceId: string,
  ) {
    super();
    this.session = electronSession.fromPartition(`persist:browser-${workspaceId}`);
    // No camera, microphone, location, notifications or the like for web pages here.
    this.session.setPermissionRequestHandler((_wc, _p, done) => done(false));
    this.session.setPermissionCheckHandler(() => false);
    // No USB, HID, serial or Bluetooth devices: asked for, never given.
    this.session.setDevicePermissionHandler(() => false);
    this.session.on("select-hid-device", (e, _d, done) => (e.preventDefault(), done()));
    this.session.on("select-serial-port", (e, _l, _wc, done) => (e.preventDefault(), done("")));
    this.session.on("select-usb-device", (e, _d, done) => (e.preventDefault(), done()));
    // Downloads aren't part of this browser yet: refused, not saved anywhere.
    this.session.on("will-download", (e) => e.preventDefault());
    // As plain Chrome: sites (Google's sign-in above all) refuse a browser that says Electron.
    this.session.setUserAgent(this.session.getUserAgent().replace(/\s(Electron|conversations)\/\S+/gi, ""));
  }

  get partition(): Session {
    return this.session;
  }

  state(): BrowserState {
    const active = this.activeId != null ? this.tabs.get(this.activeId) : undefined;
    const h = active?.view.webContents.navigationHistory;
    return {
      open: this.tabs.size > 0,
      shown: this.shown && this.tabs.size > 0,
      tabs: this.order.map((id) => ({ ...this.tabs.get(id)!.tab })),
      activeId: this.activeId,
      canGoBack: !!h?.canGoBack(),
      canGoForward: !!h?.canGoForward(),
    };
  }

  private changed() {
    this.emit("state", this.state());
  }

  /** A new tab with this address, made the active one (unless background), and the pane shown (unless show is false). */
  open(url: string, opts: { show?: boolean; background?: boolean } = {}): number | null {
    if (!isWebUrl(url) || this.tabs.size >= MAX_TABS) return null;
    const view = new WebContentsView({ webPreferences: { session: this.session, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: true } });
    view.setBorderRadius?.(0);
    // A size from the start: a page out of the window (collapsed to the chip, a model working in
    // it) still lays out, so it can be read and clicked.
    view.setBounds(this.offstage());
    const wc = view.webContents;
    const id = wc.id;
    const tab: BrowserTab = { id, url, title: url, loading: true, agent: null };
    this.tabs.set(id, { view, tab });
    this.order.push(id);
    this.guard(wc);
    wc.on("page-title-updated", (_e, title) => ((tab.title = title), this.changed()));
    wc.on("did-start-loading", () => ((tab.loading = true), this.changed()));
    wc.on("did-stop-loading", () => ((tab.loading = false), this.changed()));
    wc.on("did-navigate", (_e, u) => ((tab.url = u), this.changed()));
    wc.on("did-navigate-in-page", (_e, u) => ((tab.url = u), this.changed()));
    wc.on("did-fail-load", (_e, code, desc, u, main) => {
      if (!main || code === -3) return; // -3: replaced by another navigation
      tab.loading = false;
      tab.title = `Couldn't open ${hostOf(u)} (${desc})`;
      this.changed();
    });
    wc.on("render-process-gone", () => {
      tab.loading = false;
      tab.title = "This page stopped working. Reload it.";
      this.changed();
    });
    // The app's own shortcuts work while the page has the keyboard (Ctrl+Shift+B, Ctrl+K, Ctrl+N…).
    wc.on("before-input-event", (e, input) => {
      if (input.type !== "keyDown" || !(input.control || input.meta)) return;
      if (!APP_KEYS.has(input.key.toLowerCase())) return;
      e.preventDefault();
      this.emit("shortcut", { key: input.key, control: input.control, meta: input.meta, shift: input.shift, alt: input.alt });
    });
    void wc.loadURL(url).catch(() => {});
    if (!opts.background || this.activeId == null) this.select(id);
    else this.changed();
    if (opts.show !== false) this.setShown(true);
    return id;
  }

  /** What a page may not do: open windows of its own (they open as tabs here), or leave the web. */
  private guard(wc: WebContents) {
    wc.setWindowOpenHandler(({ url, disposition }) => {
      if (!isPageUrl(url)) return { action: "deny" };
      // A real popup (a sign-in window that reports back to the page): a small window of its
      // own, same profile, nothing of the app; a few at most.
      const now = Date.now();
      if (disposition === "new-window" && this.popups < MAX_POPUPS && now - this.lastPopup > 1000) {
        this.popups++;
        this.lastPopup = now;
        return { action: "allow", overrideBrowserWindowOptions: { width: 520, height: 680, autoHideMenuBar: true, parent: this.win() ?? undefined, webPreferences: { session: this.session, sandbox: true, contextIsolation: true, nodeIntegration: false } } };
      }
      // Anything else: a tab here, opened behind (a page can't force the browser open); at most
      // one a second from a page, and a cap on tabs.
      if (isWebUrl(url) && now - this.lastPageTab > 1000) {
        this.lastPageTab = now;
        setImmediate(() => this.open(url, { show: false, background: true }));
      }
      return { action: "deny" };
    });
    wc.on("did-create-window", (child) => {
      // A popup has no address bar: its title says which site it really is, whatever the page sets.
      const titled = () => {
        if (child.isDestroyed()) return;
        const u = child.webContents.getURL();
        const own = isWebUrl(u) ? hostOf(u) : u.startsWith("blob:") ? hostOf(u.slice(5)) : "";
        child.setTitle(own || `${hostOf(wc.getURL())} (a window it opened)`);
      };
      child.webContents.on("page-title-updated", (e) => (e.preventDefault(), titled()));
      child.webContents.on("did-navigate", titled);
      titled();
      child.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      this.guardNavigation(child.webContents);
      child.once("closed", () => (this.popups = Math.max(0, this.popups - 1)));
    });
    this.guardNavigation(wc);
  }

  /** Pages stay on the web: no file://, no app protocols, no other apps. */
  private guardNavigation(wc: WebContents) {
    wc.on("will-navigate", (e, url) => {
      if (!isPageUrl(url)) e.preventDefault();
    });
    wc.on("will-redirect", (e, url) => {
      if (!isPageUrl(url)) e.preventDefault();
    });
    // Frames inside a page may also be written by it (srcdoc, data:); a whole page may not.
    wc.on("will-frame-navigate", (e) => {
      if (!(e.isMainFrame ? isPageUrl(e.url) : isFrameUrl(e.url))) e.preventDefault();
    });
    wc.on("select-bluetooth-device", (e, _l, done) => (e.preventDefault(), done("")));
    // No prompts from pages to install, share the screen, or open other apps.
    wc.on("will-attach-webview", (e) => e.preventDefault());
  }

  select(id: number) {
    if (!this.tabs.has(id)) return;
    this.activeId = id;
    this.place();
    this.changed();
  }

  close(id: number) {
    const t = this.tabs.get(id);
    if (!t) return;
    this.win()?.contentView.removeChildView(t.view);
    t.view.webContents.close();
    this.tabs.delete(id);
    const o = this.owners.get(id);
    if (o?.idle) clearTimeout(o.idle);
    this.owners.delete(id);
    this.order = this.order.filter((x) => x !== id);
    if (this.activeId === id) this.activeId = this.order[this.order.length - 1] ?? null;
    if (!this.tabs.size) this.shown = false;
    this.place();
    this.changed();
  }

  navigate(typed: string): boolean {
    const url = addressFor(typed);
    if (!url) return false;
    const t = this.activeId != null ? this.tabs.get(this.activeId) : undefined;
    if (!t) return this.open(url) != null;
    void t.view.webContents.loadURL(url).catch(() => {});
    return true;
  }

  back() {
    this.active()?.navigationHistory.goBack();
  }
  forward() {
    this.active()?.navigationHistory.goForward();
  }
  reload() {
    this.active()?.reload();
  }

  private active(): WebContents | null {
    return this.activeId != null ? (this.tabs.get(this.activeId)?.view.webContents ?? null) : null;
  }

  /** Beside the chat, or collapsed to the chip. */
  setShown(shown: boolean) {
    this.shown = shown && this.tabs.size > 0;
    this.place();
    this.changed();
  }

  /** Where the window's placeholder is (CSS px); null: nowhere to show it right now. */
  setBounds(b: Bounds | null) {
    this.bounds = b && b.width > 0 && b.height > 0 ? b : null;
    if (this.bounds) this.lastBounds = this.bounds;
    this.place();
  }

  /** A tab's size while it's out of the window: the spot's last size, or a laptop's. */
  private offstage() {
    const zoom = this.win()?.webContents.getZoomFactor() ?? 1;
    const b = this.bounds ?? this.lastBounds;
    return { x: 0, y: 0, width: Math.round((b?.width ?? 1280) * zoom), height: Math.round((b?.height ?? 800) * zoom) };
  }

  /** The active tab where the placeholder is; every other tab out of the window. */
  private place() {
    const win = this.win();
    if (!win || win.isDestroyed()) return;
    const zoom = win.webContents.getZoomFactor();
    if (!this.watched.has(win)) {
      this.watched.add(win);
      for (const ev of ["hide", "show", "minimize", "restore"] as const) win.on(ev as "show", () => this.place());
    }
    // No sound from pages while the window is away (minimized or hidden to the tray).
    const away = !win.isVisible() || win.isMinimized();
    for (const { view } of this.tabs.values()) view.webContents.audioMuted = away;
    for (const [id, { view }] of this.tabs) {
      const on = id === this.activeId && this.shown && !!this.bounds;
      if (on) {
        if (!win.contentView.children.includes(view)) win.contentView.addChildView(view);
        const b = this.bounds!;
        view.setBounds({ x: Math.round(b.x * zoom), y: Math.round(b.y * zoom), width: Math.round(b.width * zoom), height: Math.round(b.height * zoom) });
        view.setVisible(true);
      } else if (win.contentView.children.includes(view)) {
        view.setVisible(false);
        win.contentView.removeChildView(view);
        view.setBounds(this.offstage());
      }
    }
  }

  // ------------------------------------------------------------ a model using the browser

  /** Which tab is whose (a chat's key), and whether you've taken it over. */
  private owners = new Map<number, { key: string; owner: AgentOwner; takenOver: boolean; idle: NodeJS.Timeout | null }>();
  /** Open a model's tabs beside the chat, or keep them to the chip (Settings > Browser). */
  showForModels = false;

  private ownTab(key: string): number | null {
    let found: number | null = null;
    for (const [id, o] of this.owners) if (o.key === key && this.tabs.has(id)) found = id;
    return found;
  }

  private agentState(id: number, state: TabAgent["state"], action: string | null = null) {
    const t = this.tabs.get(id), o = this.owners.get(id);
    if (!t || !o) return;
    t.tab.agent = { company: OPENAI.test(o.owner.model) ? "OpenAI" : "Anthropic", model: o.owner.model, conversationId: o.owner.conversationId, state: o.takenOver ? "paused" : state, action: o.takenOver ? null : action };
    if (o.idle) clearTimeout(o.idle);
    o.idle = state === "working" ? setTimeout(() => this.agentState(id, "idle"), IDLE_AFTER_MS) : null;
    this.changed();
  }

  /** The chat's tab, ready for it: none yet, taken over, or gone are reasons it can't act. */
  private usable(key: string, owner: AgentOwner): { id: number; wc: WebContents } {
    const id = this.ownTab(key);
    if (id == null) throw new AgentRefused("No page is open in the browser for this chat yet: open one with browser_open first.");
    const o = this.owners.get(id)!;
    o.owner = owner;
    if (o.takenOver) throw new AgentRefused("The user has taken over this browser tab. Wait until they hand it back, or ask them what they need.");
    return { id, wc: this.tabs.get(id)!.view.webContents };
  }

  /** Checked again right before input goes to the page: you may have taken over meanwhile. */
  private stillUsable(id: number) {
    const o = this.owners.get(id);
    if (!o || !this.tabs.has(id)) throw new AgentRefused("This browser tab was closed.");
    if (o.takenOver) throw new AgentRefused("The user has taken over this browser tab. Wait until they hand it back, or ask them what they need.");
  }

  private settled(wc: WebContents, ms = 15_000): Promise<void> {
    if (!wc.isLoading()) return Promise.resolve();
    return new Promise((ok) => {
      const t = setTimeout(done, ms);
      function done() {
        clearTimeout(t);
        wc.off("did-stop-loading", done);
        ok();
      }
      wc.on("did-stop-loading", done);
    });
  }

  /** Opens a page for a chat: in its own tab (made for it the first time). */
  async agentOpen(key: string, owner: AgentOwner, url: string): Promise<{ url: string; title: string }> {
    if (!isWebUrl(url)) throw new AgentRefused("Only http and https addresses can be opened.");
    let id = this.ownTab(key);
    if (id == null) {
      // Beside the chat only when you've chosen that (Settings > Browser); when the browser is
      // already open, behind the tab you're using.
      const made = this.open(url, { show: this.showForModels || this.shown, background: this.shown });
      if (made == null) throw new AgentRefused(`The browser has ${MAX_TABS} tabs open, its most. Ask the user to close some.`);
      id = made;
      this.owners.set(id, { key, owner, takenOver: false, idle: null });
    } else {
      this.usable(key, owner);
      void this.tabs.get(id)!.view.webContents.loadURL(url).catch(() => {});
    }
    this.agentState(id, "working", `opening ${hostOf(url)}`);
    const wc = this.tabs.get(id)!.view.webContents;
    await this.settled(wc);
    return { url: wc.getURL(), title: wc.getTitle() };
  }

  async agentRead(key: string, owner: AgentOwner) {
    const { id, wc } = this.usable(key, owner);
    this.agentState(id, "working", "reading the page");
    await this.settled(wc);
    return wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: READ_PAGE }]) as Promise<{ title: string; url: string; text: string; items: unknown[] }>;
  }

  private async locate(wc: WebContents, ref: number) {
    const at = (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: LOCATE(Math.floor(ref)) }])) as { x: number; y: number; left: number; top: number; width: number; height: number; name: string; password: boolean; editable: boolean } | null;
    if (!at) throw new AgentRefused(`Element ${ref} isn't on the page any more: read the page again (browser_read) for fresh numbers.`);
    return at;
  }

  private async show(id: number, wc: WebContents, at: { left: number; top: number; width: number; height: number; x: number; y: number }, verb: string, name: string) {
    const o = this.owners.get(id)!;
    const who = OPENAI.test(o.owner.model) ? "Codex" : "Claude";
    const color = OPENAI.test(o.owner.model) ? "#10a37f" : "#d97757";
    const action = `${verb}${name ? ` ${name}` : ""}`;
    this.agentState(id, "working", action);
    await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: SHOW_ACTION(at, `${who} · ${action}`, color) }]).catch(() => {});
  }

  private async clickAt(wc: WebContents, x: number, y: number) {
    const p = { x: Math.round(x), y: Math.round(y) };
    wc.sendInputEvent({ type: "mouseMove", ...p });
    wc.sendInputEvent({ type: "mouseDown", ...p, button: "left", clickCount: 1 });
    wc.sendInputEvent({ type: "mouseUp", ...p, button: "left", clickCount: 1 });
  }

  async agentClick(key: string, owner: AgentOwner, ref: number) {
    const { id, wc } = this.usable(key, owner);
    const at = await this.locate(wc, ref);
    await this.show(id, wc, at, "clicking", at.name);
    this.stillUsable(id);
    await this.clickAt(wc, at.x, at.y);
    await new Promise((r) => setTimeout(r, 400));
    await this.settled(wc);
    return { url: wc.getURL(), title: wc.getTitle() };
  }

  async agentType(key: string, owner: AgentOwner, ref: number, text: string, submit: boolean) {
    const { id, wc } = this.usable(key, owner);
    const at = await this.locate(wc, ref);
    // Passwords are filled by the app from your saved ones, never typed by a model.
    if (at.password) throw new AgentRefused(PASSWORD_REFUSAL);
    if (!at.editable) throw new AgentRefused(`Element ${ref} isn't a field you can type in.`);
    await this.show(id, wc, at, "typing in", at.name);
    this.stillUsable(id);
    await this.clickAt(wc, at.x, at.y);
    await new Promise((r) => setTimeout(r, 150));
    this.stillUsable(id);
    // Checked and typed in one step, in the app's own world of the page: the click may have put
    // the keyboard somewhere else (a page that moves focus on purpose), and it can't move it again
    // in between. Fields inside frames aren't typed into (their pages could hide a password field).
    const typed = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: TYPE_FOCUSED(text) }]).catch(() => "other");
    if (typed === "password") throw new AgentRefused(PASSWORD_REFUSAL);
    if (typed === "frame") throw new AgentRefused("That field is inside a frame from another page, which the browser doesn't type into for you. Ask the user to fill it in.");
    if (typed !== "ok") throw new AgentRefused(`Element ${ref} didn't take the typing. Read the page again, or ask the user to fill it in.`);
    if (submit) await this.agentKey(key, owner, "Enter");
    await new Promise((r) => setTimeout(r, 300));
    await this.settled(wc);
    return { url: wc.getURL(), title: wc.getTitle() };
  }

  async agentKey(key: string, owner: AgentOwner, keyName: string) {
    const { id, wc } = this.usable(key, owner);
    const allowed = ["Enter", "Tab", "Escape", "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End", "Space"];
    if (!allowed.includes(keyName)) throw new AgentRefused(`Only these keys: ${allowed.join(", ")}.`);
    this.agentState(id, "working", `pressing ${keyName}`);
    this.stillUsable(id);
    // Keys that change a field's text: checked and done in one step, never in a password field
    // (moving on from one with Tab or Enter is fine).
    if (keyName === "Backspace" || keyName === "Delete" || keyName === "Space") {
      const r = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: KEY_FOCUSED(keyName) }]).catch(() => "frame");
      if (r === "password") throw new AgentRefused(PASSWORD_REFUSAL);
      if (r === "frame") throw new AgentRefused("The keyboard is in a frame from another page, which the browser doesn't type into for you.");
      if (r === "ok") {
        await new Promise((r) => setTimeout(r, 100));
        return;
      }
      this.stillUsable(id);
    }
    const code = keyName === "Space" ? " " : keyName;
    wc.sendInputEvent({ type: "keyDown", keyCode: code });
    if (keyName === "Enter" || keyName === "Space") wc.sendInputEvent({ type: "char", keyCode: keyName === "Enter" ? "\r" : " " });
    wc.sendInputEvent({ type: "keyUp", keyCode: code });
    await new Promise((r) => setTimeout(r, 300));
    await this.settled(wc);
  }

  async agentScroll(key: string, owner: AgentOwner, direction: "up" | "down") {
    const { id, wc } = this.usable(key, owner);
    this.agentState(id, "working", `scrolling ${direction}`);
    await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: `window.scrollBy({ top: ${direction === "down" ? 1 : -1} * Math.round(innerHeight * 0.8) })` }]);
  }

  async agentBack(key: string, owner: AgentOwner) {
    const { id, wc } = this.usable(key, owner);
    this.agentState(id, "working", "going back");
    wc.navigationHistory.goBack();
    await new Promise((r) => setTimeout(r, 300));
    await this.settled(wc);
    return { url: wc.getURL(), title: wc.getTitle() };
  }

  async agentScreenshot(key: string, owner: AgentOwner): Promise<string> {
    const { id, wc } = this.usable(key, owner);
    this.agentState(id, "working", "looking at the page");
    const view = this.tabs.get(id)!.view;
    const win = this.win();
    const inWindow = !!win?.contentView.children.includes(view);
    // A tab out of the window paints nothing (capturePage would wait for ever): for the picture
    // it joins the window just past its left edge, where you can't see it, then leaves again.
    // Nothing may hang a model's call.
    const timeout = <T,>(p: Promise<T>) => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error("the page didn't draw in time")), 10_000))]);
    let img: Electron.NativeImage;
    if (inWindow || !win) img = await timeout(wc.capturePage());
    else {
      const size = this.offstage();
      win.contentView.addChildView(view, 0);
      view.setBounds({ x: -size.width - 50, y: 0, width: size.width, height: size.height });
      view.setVisible(true);
      try {
        await new Promise((r) => setTimeout(r, 150));
        img = await timeout(wc.capturePage());
      } finally {
        // Unless you opened it meanwhile, back out of the window.
        if (!(id === this.activeId && this.shown && this.bounds)) {
          view.setVisible(false);
          win.contentView.removeChildView(view);
          view.setBounds(size);
        } else this.place();
      }
    }
    if (img.getSize().width > 1280) img = img.resize({ width: 1280 });
    return img.toPNG().toString("base64");
  }

  /** A chat's question for you about this tab is waiting (its card), or answered. */
  agentWaiting(key: string, waiting: boolean) {
    const id = this.ownTab(key);
    if (id != null) this.agentState(id, waiting ? "waiting" : "idle");
  }

  /** The chat closed: its tab stays, as an ordinary tab. */
  releaseKey(key: string) {
    for (const [id, o] of [...this.owners]) {
      if (o.key !== key) continue;
      if (o.idle) clearTimeout(o.idle);
      this.owners.delete(id);
      const t = this.tabs.get(id);
      if (t) t.tab.agent = null;
    }
    this.changed();
  }

  /** What a tool call would do, in words for its approval card: the site, and the element's name. */
  async describe(key: string, tool: string, args: Record<string, unknown>): Promise<{ host: string | null; target: string | null }> {
    const id = this.ownTab(key);
    const wc = id != null ? this.tabs.get(id)!.view.webContents : null;
    const host = tool === "browser_open" ? hostOf(String(args.url ?? "")) : wc ? hostOf(wc.getURL()) : null;
    let target: string | null = null;
    if (wc && typeof args.ref === "number" && Number.isFinite(args.ref)) target = (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: NAME_OF(Math.floor(args.ref)) }]).catch(() => null)) as string | null;
    return { host, target };
  }

  /** You take the tab over: the model can't act in it until you hand it back. */
  takeOver(tabId: number) {
    const o = this.owners.get(tabId);
    if (!o) return;
    o.takenOver = true;
    this.agentState(tabId, "paused");
    this.select(tabId);
    this.setShown(true);
  }

  handBack(tabId: number) {
    const o = this.owners.get(tabId);
    if (!o) return;
    o.takenOver = false;
    this.agentState(tabId, "idle");
  }

  /** The window closed: every tab goes. */
  dispose() {
    for (const id of [...this.order]) this.close(id);
  }
}

const hostOf = (u: string) => {
  try {
    return new URL(u).host;
  } catch {
    return u;
  }
};
