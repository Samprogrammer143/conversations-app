// The built-in browser (Figma: "Browser (for review)" B1-B12): web pages beside the chat, in a
// WebContentsView over the main window. One browser per workspace: its own profile
// (persist:browser-<workspace>), so sign-ins never mix between workspaces. The pages get nothing
// of the app: no preload, sandboxed, no device permissions, only http(s) pages.
//
// The window draws the browser's toolbar and a placeholder; it tells this module where the
// placeholder is (setBounds), and the page goes exactly there. null hides it (collapsed, another
// view, or a menu or sheet over that spot: a native view always draws above the window's DOM).

import { BrowserWindow, WebContentsView, session as electronSession, type Session, type WebContents } from "electron";
import { EventEmitter } from "node:events";
import { addressFor, isWebUrl } from "./address";

export { addressFor, isWebUrl };

export interface BrowserTab {
  id: number;
  url: string;
  title: string;
  loading: boolean;
}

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

export class BrowserPane extends EventEmitter {
  private tabs = new Map<number, { view: WebContentsView; tab: BrowserTab }>();
  private order: number[] = [];
  private activeId: number | null = null;
  private bounds: Bounds | null = null;
  private shown = false;
  private session: Session;

  constructor(
    private win: () => BrowserWindow | null,
    workspaceId: string,
  ) {
    super();
    this.session = electronSession.fromPartition(`persist:browser-${workspaceId}`);
    // No camera, microphone, location, notifications or the like for web pages here.
    this.session.setPermissionRequestHandler((_wc, _p, done) => done(false));
    this.session.setPermissionCheckHandler(() => false);
    // Downloads aren't part of this browser yet: refused, not saved anywhere.
    this.session.on("will-download", (e) => e.preventDefault());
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

  /** A new tab with this address, made the active one, and the pane shown. */
  open(url: string, opts: { show?: boolean } = {}): number | null {
    if (!isWebUrl(url)) return null;
    const view = new WebContentsView({ webPreferences: { session: this.session, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: true } });
    view.setBorderRadius?.(0);
    const wc = view.webContents;
    const id = wc.id;
    const tab: BrowserTab = { id, url, title: url, loading: true };
    this.tabs.set(id, { view, tab });
    this.order.push(id);
    this.guard(wc);
    wc.on("page-title-updated", (_e, title) => ((tab.title = title), this.changed()));
    wc.on("did-start-loading", () => ((tab.loading = true), this.changed()));
    wc.on("did-stop-loading", () => ((tab.loading = false), this.changed()));
    wc.on("did-navigate", (_e, u) => ((tab.url = u), this.changed()));
    wc.on("did-navigate-in-page", (_e, u) => ((tab.url = u), this.changed()));
    void wc.loadURL(url).catch(() => {});
    this.select(id);
    if (opts.show !== false) this.setShown(true);
    return id;
  }

  /** What a page may not do: open windows of its own (they open as tabs here), or leave the web. */
  private guard(wc: WebContents) {
    wc.setWindowOpenHandler(({ url }) => {
      if (isWebUrl(url)) setImmediate(() => this.open(url));
      return { action: "deny" };
    });
    wc.on("will-navigate", (e, url) => {
      if (!isWebUrl(url)) e.preventDefault();
    });
    wc.on("will-redirect", (e, url) => {
      if (!isWebUrl(url)) e.preventDefault();
    });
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
    this.place();
  }

  /** The active tab where the placeholder is; every other tab out of the window. */
  private place() {
    const win = this.win();
    if (!win || win.isDestroyed()) return;
    const zoom = win.webContents.getZoomFactor();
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
      }
    }
  }

  /** The window closed: every tab goes. */
  dispose() {
    for (const id of [...this.order]) this.close(id);
  }
}
