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
import { log } from "../log";
import { appDataDir } from "../paths";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import type { BrowserPreferences } from "../../shared/api";
import { browserOrigin, browserSiteAccess } from "./preferences";
import { VaultLocked, type Vault } from "./vault";
import { addressFor, isFrameUrl, isPageUrl, isWebUrl } from "./address";
import { MARK_UPLOAD, POINT_TARGET } from "./page-script";
import { CAN_CAPTURE, FILL_LOGIN, HAS_LOGIN_FORM, SENSITIVE_FRAME_HOST, TAKE_LOGIN, WATCH_LOGIN, CLICK_TARGET, KEY_FOCUSED, LOCATE, PREPARE_TARGET, READ_PAGE, SHOW_ACTION, TYPE_FOCUSED } from "./page-script";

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
  /** You just signed in here: the offer to save (or update) the password (B6). Never the password itself. */
  saveOffer?: { host: string; username: string; update: boolean } | null;
  /** A line above the page: what the app did (B7, "Signed in for Claude with your saved password"). */
  notice?: string | null;
}

/** Who a model's tool call comes from (each chat has its own key), looked up when it acts. */
export interface BrowserApproval {
  title: string;
  body: string;
  /** Why it asks (shown under the address): on Auto, which rule held it. */
  why?: string;
}

export interface AgentOwner {
  model: string;
  conversationId: string | null;
  /** The chat is on Auto (or skips permissions): actions on allowed sites go ahead without asking. */
  auto?: boolean;
  signal: AbortSignal;
  confirm: (request: BrowserApproval, signal: AbortSignal) => Promise<boolean>;
}

// What always asks, even on Auto (Figma A1 "Still asks on Auto"): the words on the thing clicked,
// and the address of the page or where the action leads.
const HELD_WORDS: [RegExp, string][] = [
  [/\b(pay|payment|buy|purchase|check ?out|place (?:an |your )?order|order now|subscribe|upgrade|downgrade|renew|donate|tip|top ?up)\b/i, "this pays or buys"],
  [/\b(transfer|withdraw|deposit|send money)\b/i, "this moves money"],
  [/\b(delete|remove|erase|destroy|deactivate|close (?:my |the )?account|unsubscribe|cancel (?:my |the )?(?:plan|subscription|order|account))\b/i, "this deletes or cancels"],
  [/\b(send|reply|forward|post|publish|tweet|share|comment|invite)\b/i, "this sends or publishes"],
  [/\b(submit|confirm|approve|authori[sz]e|grant|allow access)\b/i, "this confirms or grants access"],
  // The same in a few other languages (German, French, Spanish, Italian, Turkish): a partial list.
  [/(senden|envoyer|enviar|inviare|gönder|löschen|supprimer|eliminar|borrar|elimina|sil\b|zahlen|bezahlen|kaufen|payer|acheter|pagar|comprar|paga\b|acquista|öde\b|satın al|bestätigen|confirmer|confirmar|onayla)/i, "this may send, pay or delete"],
  [/\b(download|install)\b/i, "this downloads"],
  [/\b(sign ?out|log ?out|change (?:your |my )?(?:password|email)|reset password|two-?factor|2fa|security)\b/i, "this changes the account"],
];
const HELD_PAGES: [RegExp, string][] = [
  [/(checkout|billing|payment|\/pay\b|purchase|\/cart\b|\/order|subscription|invoice)/i, "this page handles payments"],
  [/(\/settings|\/account|\/security|\/profile\/edit|oauth|\/authorize|consent)/i, "this page changes the account"],
  [/(compose|\/send\b|\/new\b|\/post\b|publish)/i, "this page sends or publishes"],
];
// Addresses that do something just by being opened (a link in an email, say).
const ACTION_ADDRESS = /(unsubscribe|opt-?out|log-?out|sign-?out|logoff|\/delete|\/remove|\/confirm|\/verify|\/approve|\/cancel|\/activate|\/reset|\/accept|\/decline|\/revoke)/i;
// Where a model searches: an address with a query there sends nothing worth asking about.
const SEARCH_HOSTS = /(^|\.)(google\.[a-z.]+|bing\.com|duckduckgo\.com|search\.brave\.com|wikipedia\.org|youtube\.com)$/i;

/** What the page says about the element besides its name (Auto looks at these). */
export interface TargetFacts {
  editor: boolean;
  rich: boolean;
  filled: boolean;
  formSends: boolean;
  formWords: string;
  link?: boolean;
  viewOnly?: boolean;
  toggles?: boolean;
  inForm?: boolean;
}

/** Typing, or pressing Enter, on Auto: why it asks, or null. */
export function heldTyping(f: TargetFacts | undefined, submit: boolean, name: string, pageUrl: string, destination: string): string | null {
  if (!f) return "the page didn't say what this field is";
  if (f.rich) return "this edits a document that saves itself";
  if (f.filled && !submit) return "this replaces what's already there";
  if (!submit) return heldOnAuto("", pageUrl, "");
  if (f.editor) return "Enter here may send a message";
  if (!name.trim()) return "it has no label to check";
  if (f.formSends) return "this sends a form";
  return heldOnAuto(`${name} ${f.formWords}`, pageUrl, destination);
}

/**
 * Opening an address (any site may be read without a card): why it asks first, or null. An
 * address that acts when opened, a payment or account page, or data carried to a site this chat
 * hasn't been to (the way a page could make a model send what it read elsewhere).
 */
export function heldOpening(url: string, visited: Set<string>, allowed: boolean): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "the address can't be read";
  }
  const where = u.pathname + u.search + u.hash;
  if (ACTION_ADDRESS.test(where)) return "opening this address may do something (unsubscribe, sign out, confirm)";
  // (Payment and account pages may be read: acting on them is what asks.)
  if (allowed || visited.has(u.host) || SEARCH_HOSTS.test(u.hostname)) return null;
  // Something that looks like a secret carried to a site this chat hasn't been allowed: a long,
  // random-looking value (a key or token) in the address, or an address far longer than a page's.
  // Ordinary addresses with a query (?id=42, ?ocid=…) open without asking.
  let decoded = where;
  try {
    decoded = decodeURIComponent(where);
  } catch {}
  const pieces = decoded.split(/[/?&#=;,+:\s]+/);
  const secretLike = pieces.some(
    (piece) => (piece.length >= 24 && /\d/.test(piece) && /[a-z]/i.test(piece) && !/^[a-z]+(-[a-z]+)*$/i.test(piece)) || /^\d{20,}$/.test(piece) || /^[a-z]{40,}$/i.test(piece),
  );
  if (secretLike || where.length > 600) return "its address carries something that looks like a key or private data to a site this chat hasn't been allowed";
  return null;
}

/** Why an action asks even on Auto, or null when it may go ahead. */
export function heldOnAuto(name: string, pageUrl: string, destination: string): string | null {
  const label = name.replace(/\s+/g, " ").trim().slice(0, 200);
  for (const [re, why] of HELD_WORDS) if (re.test(label)) return why;
  for (const address of [pageUrl, destination]) {
    if (!address) continue;
    let where = "";
    try {
      const u = new URL(address);
      where = u.pathname + u.search + u.hash;
    } catch {
      continue;
    }
    for (const [re, why] of HELD_PAGES) if (re.test(where)) return why;
  }
  if (destination) {
    try {
      if (new URL(destination).host !== new URL(pageUrl).host) return "this leaves the site";
    } catch {
      return "this leaves the site";
    }
  }
  return null;
}

/** Where the page is scrolled and how big it is: a screenshot's positions hold only while this is unchanged. */
const VIEW_STATE = "[Math.round(scrollX), Math.round(scrollY), innerWidth, innerHeight].join(',')";

/** The largest file a model may upload (GitHub's own limit for a release file is 2 GB). */
const MAX_UPLOAD = 2 * 1024 ** 3;

/** Where uploads are copied before the card (the page reads the copy, so the file can't change after you say yes). */
const SNAPSHOTS = path.join(os.tmpdir(), "conversations-uploads");

/** A file's SHA-256, read in the background. */
function fileHash(file: string): Promise<string> {
  return new Promise((ok, no) => {
    const h = createHash("sha256");
    fs.createReadStream(file).on("data", (c) => h.update(c)).on("error", no).on("end", () => ok(h.digest("hex")));
  });
}

/**
 * A private copy of the file under its own name, taken now in the background (a big one never
 * holds the app), read-only and fingerprinted; copies older than a day are cleared.
 */
async function uploadSnapshot(real: string): Promise<{ file: string; hash: string; drop: () => void }> {
  try {
    for (const d of fs.readdirSync(SNAPSHOTS)) {
      const full = path.join(SNAPSHOTS, d);
      if (Date.now() - fs.statSync(full).mtimeMs > 86_400_000) fs.rmSync(full, { recursive: true, force: true });
    }
  } catch {}
  const dir = path.join(SNAPSHOTS, randomBytes(8).toString("hex"));
  await fs.promises.mkdir(dir, { recursive: true });
  const file = path.join(dir, path.basename(real));
  const drop = () => {
    try {
      fs.chmodSync(file, 0o600);
    } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  };
  try {
    await fs.promises.copyFile(real, file, fs.constants.COPYFILE_EXCL);
    await fs.promises.chmod(file, 0o400);
    return { file, hash: await fileHash(file), drop };
  } catch (e) {
    drop();
    throw e;
  }
}

/**
 * Why a path may not even be looked at, or null. Only a plain local path: never a network share
 * (opening one sends the user's Windows sign-in to it), a device path, or a file's hidden stream.
 */
export function uploadPathRefused(file: string, platform = process.platform): string | null {
  if (platform === "win32") {
    const p = file.replace(/\//g, "\\");
    if (!/^[A-Za-z]:\\/.test(p)) return "only a file on this PC's own drives can be uploaded (a full path like C:\\Users\\...)";
    if (p.indexOf(":", 2) !== -1) return "that path names a hidden part of a file";
    return null;
  }
  return file.startsWith("/") && !file.startsWith("//") ? null : "give the file's full path";
}

/**
 * Why a file may never be uploaded by a model, or null: anything in a folder that holds keys,
 * sign-ins, browser profiles or the app's own data, and files that are keys or secrets by their
 * name. `real` is the file's real path (long names, links followed); `home` the same for the
 * home folder. A list can't know every secret: the card, naming the file, is what decides.
 */
export function uploadRefused(real: string, appData: string, home = os.homedir()): string | null {
  const lower = path.resolve(real).toLowerCase();
  const h = home.toLowerCase();
  const inside = (dir: string) => {
    const d = dir.toLowerCase();
    return lower === d || lower.startsWith(d + path.sep);
  };
  const under = (...parts: string[]) => path.join(h, ...parts);
  const folders = [
    under(".ssh"), under(".gnupg"), under(".aws"), under(".azure"), under(".kube"), under(".docker"), under(".terraform.d"), under(".m2"), under(".cargo"),
    under(".claude"), under(".codex"), under(".config", "gh"), under(".config", "gcloud"), under(".config", "google-chrome"), under(".config", "chromium"), under(".mozilla"),
    under("appdata", "roaming", "microsoft", "credentials"), under("appdata", "local", "microsoft", "credentials"), under("appdata", "roaming", "microsoft", "protect"),
    under("appdata", "local", "google", "chrome", "user data"), under("appdata", "local", "microsoft", "edge", "user data"), under("appdata", "local", "bravesoftware"),
    under("appdata", "roaming", "mozilla"), under("appdata", "roaming", "gcloud"), under("appdata", "roaming", "github cli"),
    under("appdata", "local", "claude-conversation-sync"), under("appdata", "local", "conversations-app"), under("appdata", "local", "conversations-app-runtime"),
    under("library", "keychains"), under("library", "application support", "google", "chrome"), under("library", "application support", "firefox"), under("library", "cookies"),
    appData,
  ];
  if (folders.some(inside) || /[\\/]\.claude-[^\\/]+([\\/]|$)/i.test(lower)) return "it is in a folder that holds keys, sign-ins or the app's own data";
  const name = path.basename(lower);
  if (/^(\.env(\..*)?|\.npmrc|\.netrc|\.pypirc|\.pgpass|\.vault-token|\.git-credentials|\.claude\.json|id_[a-z0-9]+(\.pub)?|known_hosts|wallet\.dat|login data|cookies|.*credential.*|.*secret.*|.*\.(pem|key|p12|pfx|kdbx|keychain|ppk|asc|gpg|ovpn))$/.test(name))
    return "its name says it holds a key or secret";
  return null;
}

/** A file name as the card shows it: no characters that could make it read as another (a reversed extension). */
const shownName = (name: string) => name.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "");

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

const PASSWORD_REFUSAL = "That's a password field: models never type or read passwords. Use browser_sign_in to have the app sign in with the user's saved password, or ask the user to sign in.";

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
  /** Each conversation's tab after its chat closed (it gets it back when it opens again). */
  private lastTab = new Map<string, number>();
  private permittedOrigins = new Map<number, Set<string>>();
  /** Each tab's last screenshot: its address and how many page pixels one of its pixels is. */
  private shots = new Map<number, { url: string; scale: number; view: string }>();
  /** Hosts each model's tab has opened (an address with data to a new one asks first). */
  private visitedHosts = new Map<number, Set<string>>();
  /** A sign-in you just made, waiting for your answer to the offer to save it (the password stays here). */
  private pendingSave = new Map<number, { origin: string; username: string; password: string }>();
  /** A sign-in you just sent, kept until the next page shows it worked (no sign-in form left). */
  private candidate = new Map<number, { origin: string; username: string; password: string; at: number; seq: number; url: string }>();
  private noticeTimers = new Map<number, NodeJS.Timeout>();
  /** For a little while after a fill: the password's forms in an address, and the site it may be posted to. */
  private fillGuards = new Map<number, { password: string; origin: string; until: number }>();
  /** A page load stopped because the model wasn't allowed there (said in its next result). */
  private blockedNav = new Map<number, string>();
  /** Tabs drawn just out of sight for screenshots: place() leaves them be. */
  private capturing = new Set<number>();
  private watched = new WeakSet<BrowserWindow>();

  constructor(
    private win: () => BrowserWindow | null,
    workspaceId: string,
    private preferences: () => BrowserPreferences,
    private vault: () => Vault | null = () => null,
  ) {
    super();
    this.session = electronSession.fromPartition(`persist:browser-${workspaceId}`);
    this.session.webRequest.onBeforeRequest((request, done) => {
      const id = request.webContentsId;
      const owner = id != null ? this.owners.get(id) : undefined;
      const controlled = request.resourceType === "mainFrame" && !!owner && !owner.takenOver;
      const cancel = controlled && !this.allowedForModel(id!, request.url);
      if (cancel) this.blockedNav.set(id!, request.url);
      // Just after the app filled a saved password in: nothing may carry it in an address, nor post to another site.
      done({ cancel: cancel || (id != null && this.carriesPassword(id, request.url, request.method)) });
    });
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
    // Chromium's graphics process restarting can leave a page's view with nothing to draw into
    // (it stays white, even reloaded): noted, and every tab joins the window again to reconnect.
    app.on("child-process-gone", (_e, d) => {
      if (d.type !== "GPU") return;
      log("browser", `the graphics process stopped (${d.reason}); tabs reconnect`);
      setTimeout(() => this.reattach(), 1000);
    });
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
  open(url: string, opts: { show?: boolean; background?: boolean; agent?: { key: string; owner: AgentOwner } } = {}): number | null {
    if (!isWebUrl(url) || this.tabs.size >= MAX_TABS) return null;
    // A model's tab: its site checked before anything is made, so a refusal leaves nothing behind.
    if (opts.agent) this.requireSite(url);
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
    if (opts.agent) {
      this.owners.set(id, { ...opts.agent, takenOver: false, idle: null, control: new AbortController() });
      // Read only, until you let it act there (when any site may be read without asking).
      if (!this.preferences().readAnySite) this.addOrigin(id, url);
    }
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
      if (input.type !== "keyDown") return;
      if ((input.control || input.meta) && APP_KEYS.has(input.key.toLowerCase())) {
        e.preventDefault();
        this.emit("shortcut", { key: input.key, control: input.control, meta: input.meta, shift: input.shift, alt: input.alt });
        return;
      }
      this.userActed(id);
      if (input.key === "Enter") this.lookForLogin(id, 1500, true);
    });
    // You clicked or typed in a model's tab: it's yours now. (A model's own presses, at a
    // position or dragging, are counted as they're sent and don't count as yours.)
    wc.on("before-mouse-event", (_e, mouse) => {
      if (mouse.type !== "mouseDown") return;
      const own = this.ownPresses.get(id);
      if (own && own.count > 0 && own.until > Date.now()) {
        own.count--;
        return;
      }
      this.userActed(id);
      this.lookForLogin(id, 1500, true);
    });
    // Sign-ins you make here: noticed in the page, offered for saving once you've sent them.
    wc.on("dom-ready", () => void wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: WATCH_LOGIN }]).catch(() => {}));
    wc.on("did-start-navigation", (e) => {
      if (e.isMainFrame && !e.isSameDocument) void this.gatherLogin(id);
    });
    wc.on("did-navigate-in-page", (_e, _u, main) => {
      if (main) this.lookForLogin(id, 1200, true);
    });
    wc.on("did-stop-loading", () => {
      if (this.candidate.has(id)) this.lookForLogin(id, 800, false);
    });
    void wc.loadURL(url).catch(() => {});
    if (!opts.background || this.activeId == null) this.select(id);
    else this.changed();
    if (opts.show !== false) this.setShown(true);
    return id;
  }

  /** What a page may not do: open windows of its own (they open as tabs here), or leave the web. */
  private guard(wc: WebContents) {
    // A tab whose page crashed shows white: noted, and loaded again (not after it was closed on purpose).
    // Twice a minute at most: a page that crashes as it loads isn't loaded for ever.
    const crashes: number[] = [];
    wc.on("render-process-gone", (_e, d) => {
      log("browser", `a tab's page stopped (${d.reason}, exit ${d.exitCode})`);
      const now = Date.now();
      while (crashes.length && now - crashes[0] > 60_000) crashes.shift();
      crashes.push(now);
      if (d.reason !== "clean-exit" && d.reason !== "killed" && crashes.length <= 2 && !wc.isDestroyed()) setTimeout(() => !wc.isDestroyed() && wc.reload(), 500);
    });
    wc.on("unresponsive", () => log("browser", "a tab's page isn't responding"));
    wc.setWindowOpenHandler(({ url, disposition }) => {
      const owner = this.owners.get(wc.id);
      if (!isPageUrl(url) || (owner && !owner.takenOver)) return { action: "deny" };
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
    o?.control.abort();
    if (o?.idle) clearTimeout(o.idle);
    this.owners.delete(id);
    this.permittedOrigins.delete(id);
    this.visitedHosts.delete(id);
    this.shots.delete(id);
    this.blockedNav.delete(id);
    this.pendingSave.delete(id);
    this.candidate.delete(id);
    this.fillGuards.delete(id);
    clearTimeout(this.noticeTimers.get(id));
    this.noticeTimers.delete(id);
    this.forgetTab(id);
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
    this.manualControl();
    void t.view.webContents.loadURL(url).catch(() => {});
    return true;
  }

  back() {
    this.manualControl();
    this.active()?.navigationHistory.goBack();
  }
  forward() {
    this.manualControl();
    this.active()?.navigationHistory.goForward();
  }
  reload() {
    this.manualControl();
    // Reload also reconnects the tab to the window, which mends a view left white by the graphics process.
    this.reattach();
    this.active()?.reload();
  }

  private forgetTab(id: number) {
    for (const [conversation, tab] of this.lastTab) {
      if (tab === id) this.lastTab.delete(conversation);
    }
  }

  private manualControl() {
    if (this.activeId == null) return;
    this.forgetTab(this.activeId);
    this.permittedOrigins.delete(this.activeId);
    this.visitedHosts.delete(this.activeId);
    this.takeOver(this.activeId);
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
  /** Every tab out of the window and back in, drawn again (after the graphics process restarted). */
  private reattach() {
    const win = this.win();
    if (!win || win.isDestroyed()) return;
    for (const { view } of this.tabs.values()) {
      if (win.contentView.children.includes(view)) win.contentView.removeChildView(view);
    }
    this.place(true);
    for (const { view } of this.tabs.values()) view.webContents.invalidate();
  }

  /** `redraw`: the window has just come back (its pages may have dropped their last picture while away). */
  private place(redraw = false) {
    const win = this.win();
    if (!win || win.isDestroyed()) return;
    const zoom = win.webContents.getZoomFactor();
    if (!this.watched.has(win)) {
      this.watched.add(win);
      for (const ev of ["hide", "show", "minimize", "restore"] as const) win.on(ev as "show", () => this.place(ev === "show" || ev === "restore"));
    }
    // No sound from pages while the window is away (minimized or hidden to the tray).
    const away = !win.isVisible() || win.isMinimized();
    for (const { view } of this.tabs.values()) view.webContents.audioMuted = away;
    for (const [id, { view }] of this.tabs) {
      const on = id === this.activeId && this.shown && !!this.bounds;
      if (on) {
        const joining = !win.contentView.children.includes(view);
        if (joining) win.contentView.addChildView(view);
        // Still where a screenshot put it, out of sight past the edge: drawn again as it moves in.
        const fromOffstage = view.getBounds().x < 0;
        const b = this.bounds!;
        view.setBounds({ x: Math.round(b.x * zoom), y: Math.round(b.y * zoom), width: Math.round(b.width * zoom), height: Math.round(b.height * zoom) });
        view.setVisible(true);
        // A page out of sight a while can have let its last picture go: drawn again as it comes back
        // (otherwise it shows white until something on it changes).
        if (joining || redraw || fromOffstage) view.webContents.invalidate();
      } else if (!this.capturing.has(id) && win.contentView.children.includes(view)) {
        view.setVisible(false);
        win.contentView.removeChildView(view);
        view.setBounds(this.offstage());
      }
    }
  }

  // ------------------------------------------------------------ a model using the browser

  /** Which tab is whose (a chat's key), and whether you've taken it over. */
  private owners = new Map<number, { key: string; owner: AgentOwner; takenOver: boolean; idle: NodeJS.Timeout | null; control: AbortController }>();
  private ownTab(key: string, owner?: AgentOwner): number | null {
    let found: number | null = null;
    for (const [id, o] of this.owners) if (o.key === key && this.tabs.has(id)) found = id;
    // The same conversation in a new session (resumed, the app restarted): its old tab again,
    // if no one else has it.
    const before = owner?.conversationId ? this.lastTab.get(owner.conversationId) : undefined;
    if (found == null && owner && before != null && this.tabs.has(before) && !this.owners.has(before)) {
      this.forgetTab(before);
      this.owners.set(before, { key, owner, takenOver: false, idle: null, control: new AbortController() });
      found = before;
    }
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

  /** The chat's tab and control signal for the current action. */
  private usable(key: string, owner: AgentOwner) {
    if (owner.signal.aborted) throw new AgentRefused("This browser request was cancelled.");
    const id = this.ownTab(key, owner);
    if (id == null) throw new AgentRefused("Open a page with browser_open first.");
    const o = this.owners.get(id)!;
    o.owner = owner;
    const signal = AbortSignal.any([owner.signal, o.control.signal]);
    this.stillUsable(key, id, signal);
    return { id, wc: this.tabs.get(id)!.view.webContents, signal };
  }

  private requireSite(url: string) {
    const preferences = this.preferences();
    if (!preferences.enabled) throw new AgentRefused("Browser access is disabled for this workspace.");
    if (browserSiteAccess(preferences, url) === "block") throw new AgentRefused("This address is blocked for models in this workspace. Ask the user to open it themselves.");
  }

  /** The model's tab may load this site from now on; the returned function takes that back. */
  private addOrigin(id: number, url: string): () => void {
    const origin = browserOrigin(url);
    if (!origin) return () => {};
    const granted = this.permittedOrigins.get(id) ?? new Set<string>();
    this.permittedOrigins.set(id, granted);
    if (granted.has(origin)) return () => {};
    granted.add(origin);
    return () => granted.delete(origin);
  }

  /** A page an approved action leads to may load (read only, when any site may be read: acting there is asked for). */
  private grantSite(id: number, url: string): () => void {
    if (!url) return () => {};
    this.requireSite(url);
    if (this.preferences().readAnySite) return () => {};
    return this.addOrigin(id, url);
  }

  /** An approved action that may take the page to `destination`: the grant goes again if it fails. */
  private async performTo(id: number, wc: WebContents, destination: string, code: string) {
    const revoke = this.grantSite(id, destination);
    try {
      await this.perform(wc, code);
    } catch (e) {
      revoke();
      throw e;
    }
  }

  /** After a moment: gather a sign-in you just sent (if `gather`), then offer it if it worked. */
  private lookForLogin(id: number, ms: number, gather: boolean) {
    setTimeout(async () => {
      if (gather) await this.gatherLogin(id);
      await this.offerIfSignedIn(id);
    }, ms);
  }

  /** Takes the sign-in the page noticed you send (if any) into the main process, until it's known to have worked. */
  private async gatherLogin(id: number) {
    const t = this.tabs.get(id);
    if (!t || !this.preferences().savePasswords) return;
    const got = (await t.view.webContents.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: TAKE_LOGIN }]).catch(() => null)) as { origin?: unknown; username?: unknown; password?: unknown; seq?: unknown } | null;
    if (!got || typeof got.password !== "string" || !got.password || got.password.length > 1000) return;
    const origin = browserOrigin(got.origin);
    if (!origin) return;
    this.candidate.set(id, { origin, username: typeof got.username === "string" ? got.username.slice(0, 200) : "", password: got.password, at: Date.now(), seq: typeof got.seq === "number" ? got.seq : 0, url: t.view.webContents.getURL() });
    // A sign-in that takes a while (a slow server) is looked at again before it's given up on.
    this.lookForLogin(id, 3000, false);
    this.lookForLogin(id, 8000, false);
  }

  /**
   * A sign-in you sent, offered for saving once it worked: the page has moved on and shows no
   * sign-in form any more (a wrong password leaves the form there, and is never offered). Not
   * offered when it's for a site you said never for, or the same username is saved there and the
   * app filled it in.
   */
  private async offerIfSignedIn(id: number) {
    const t = this.tabs.get(id);
    const c = this.candidate.get(id);
    if (!t || !c) return;
    if (Date.now() - c.at > 60_000) return void this.candidate.delete(id);
    const wc = t.view.webContents;
    if (wc.isLoading()) return;
    if (browserOrigin(wc.getURL()) !== c.origin && !wc.getURL().startsWith("http")) return;
    const now = (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: HAS_LOGIN_FORM }]).catch(() => null)) as { form?: unknown; seq?: unknown } | null;
    if (!now) return;
    // You've sent another sign-in on this same page since: that one is gathered first, never this.
    const samePage = wc.getURL().split("#")[0] === c.url.split("#")[0] || wc.getURL().startsWith(c.url.split("?")[0]);
    if (samePage && typeof now.seq === "number" && now.seq > c.seq) return void (await this.gatherLogin(id));
    // The sign-in form is still there: it didn't work (yet). Given up on after a while, never offered.
    if (now.form) {
      if (Date.now() - c.at > 7_000) this.candidate.delete(id);
      return;
    }
    this.candidate.delete(id);
    const vault = this.vault();
    if (!vault?.available) return;
    let update = false;
    try {
      if (vault.never(c.origin)) return;
      update = vault.forOrigin(c.origin).some((l) => l.username === c.username);
    } catch {
      return;
    }
    this.pendingSave.set(id, { origin: c.origin, username: c.username, password: c.password });
    t.tab.saveOffer = { host: hostOf(c.origin), username: c.username, update };
    this.changed();
  }

  /** Your answer to the offer to save (B6). Saving the very first one may ask for Windows Hello once. */
  async answerSave(id: number, answer: "save" | "never" | "dismiss"): Promise<{ ok: boolean; err?: string }> {
    const t = this.tabs.get(id);
    const pending = this.pendingSave.get(id);
    this.pendingSave.delete(id);
    if (t) t.tab.saveOffer = null;
    this.changed();
    if (!pending || answer === "dismiss") return { ok: true };
    const vault = this.vault();
    if (!vault) return { ok: false, err: "Passwords can't be saved in this workspace." };
    try {
      if (answer === "save") await vault.save(pending.origin, pending.username, pending.password, this.preferences().helloFirst);
      else vault.setNever(pending.origin, true);
      return { ok: true };
    } catch (e) {
      return { ok: false, err: (e as Error).message };
    }
  }

  private notify(id: number, text: string | null) {
    const t = this.tabs.get(id);
    if (!t) return;
    clearTimeout(this.noticeTimers.get(id));
    t.tab.notice = text;
    this.changed();
    if (text) this.noticeTimers.set(id, setTimeout(() => this.notify(id, null), 10_000));
  }

  /**
   * Signs in for a model with your saved password (B7): Windows Hello first (or, without it, the
   * chat's approval card), then the app fills the form in and sends it. The model never sees the
   * password, nor which one was used.
   */
  async agentSignIn(key: string, owner: AgentOwner) {
    const { id, wc, signal } = this.usable(key, owner);
    this.requireApprovedPage(id, wc);
    const prefs = this.preferences();
    if (!prefs.signInForModels) throw new AgentRefused("Signing in for models is off in this workspace's browser settings. Ask the user to sign in (they can take over the tab).");
    const origin = browserOrigin(wc.getURL());
    const host = origin ? hostOf(origin) : "this site";
    const vault = this.vault();
    let login: ReturnType<Vault["forOrigin"]>[number] | undefined;
    let lock: "hello" | "os" | null = null;
    try {
      login = origin && vault?.available ? vault.forOrigin(origin)[0] : undefined;
      lock = vault?.lock() ?? null;
    } catch {
      throw new AgentRefused("The saved passwords couldn't be opened. Ask the user to sign in.");
    }
    if (!login || !origin) throw new AgentRefused(`There's no saved password for ${host}. Ask the user to sign in (they can take over the tab); the app then offers to save it for next time.`);
    const who = OPENAI.test(owner.model) ? "Codex" : "Claude";
    // Without Windows Hello locking them (or with "Ask for Windows Hello first" off), the chat's approval card asks.
    // The app's own card always comes first and names the site and the model: Windows Hello's prompt
    // can't say either, and one that comes without this card isn't the app's.
    // Always asks, on every setting (Auto and "act on any site" included).
    await this.approve(key, owner, signal, { title: `Sign in to ${host} with your saved password?`, body: lock === "hello" ? `${wc.getURL()}\n\nWindows Hello asks next.` : wc.getURL(), why: "Signing in with a saved password always asks. The model never sees the password." });
    this.stillUsable(key, id, signal);
    let password: string;
    this.agentWaiting(key, true);
    try {
      password = await vault!.reveal(login.id, `Sign in to ${host} for ${who}`);
    } catch (e) {
      throw new AgentRefused(e instanceof VaultLocked ? `${e.message} The app didn't sign in.` : "The saved password couldn't be opened. Ask the user to sign in.");
    } finally {
      this.agentWaiting(key, false);
    }
    this.stillUsable(key, id, signal);
    this.requireApprovedPage(id, wc);
    if (browserOrigin(wc.getURL()) !== origin) throw new AgentRefused("The page moved to another site before the app signed in, so it didn't.");
    // The site named on the card (never wherever the page went meanwhile) may now be acted on in this chat.
    this.addOrigin(id, origin);
    this.blockedNav.delete(id);
    this.guardFill(id, origin, password);
    const r = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: FILL_LOGIN(origin, login.username, password) }]).catch(() => "error");
    password = "";
    if (r === "no-form") throw new AgentRefused("There's no sign-in form on this page. Open the site's sign-in page first.");
    if (r === "moved") throw new AgentRefused("The page moved to another site before the app signed in, so it didn't.");
    if (r === "unsafe") throw new AgentRefused("This sign-in form would send the password somewhere other than this site (or without https), so the app didn't fill it in. Ask the user to sign in.");
    if (r !== "ok" && r !== "username") throw new AgentRefused("The app couldn't fill in this sign-in form. Ask the user to sign in.");
    try {
      vault!.markUsed(login.id);
    } catch {}
    this.notify(id, `Signed in for ${who} with your saved password for ${host}`);
    await new Promise((res) => setTimeout(res, 600));
    await this.settled(wc);
    this.stillUsable(key, id, signal);
    return {
      ...this.result(id, wc),
      signedIn: r === "username" ? "The app entered the saved username. Press the site's Next (or Continue) button, then call browser_sign_in again on the password page." : "The app signed in with the user's saved password (you never see it). Read the page to check.",
    };
  }

  /** For ten seconds after a fill, requests from this tab can't carry the password in their address, nor post it elsewhere. */
  private guardFill(id: number, origin: string, password: string) {
    const guard = { password: password.length >= 4 ? password : "", origin, until: Date.now() + 10_000 };
    this.fillGuards.set(id, guard);
    // Requests are guarded for the full ten seconds (whatever pages come and go meanwhile); an
    // address that still shows a stopped request is blanked for a minute.
    setTimeout(() => this.fillGuards.get(id) === guard && this.fillGuards.delete(id), 60_000);
  }

  /** Whether an address carries the password in any form a browser writes it (decoded first, never guessed encodings). */
  private static carries(text: string, password: string): boolean {
    if (!password) return false;
    if (text.includes(password)) return true;
    const decoded = (s: string) => {
      try {
        return decodeURIComponent(s.replace(/\+/g, " "));
      } catch {
        return s;
      }
    };
    if (decoded(text).includes(password)) return true;
    try {
      const u = new URL(text);
      for (const v of u.searchParams.values()) if (v.includes(password)) return true;
      return decoded(u.pathname).includes(password) || decoded(u.hash).includes(password);
    } catch {
      return false;
    }
  }

  private carriesPassword(id: number, url: string, method: string): boolean {
    const g = this.fillGuards.get(id);
    if (!g || g.until < Date.now()) return false;
    if (BrowserPane.carries(url, g.password)) return true;
    return method.toUpperCase() === "POST" && browserOrigin(url) !== g.origin;
  }

  /** Presses a model sends with real input (a canvas, a drag), so they aren't taken for yours. */
  private ownPresses = new Map<number, { count: number; until: number }>();
  private press(id: number, wc: WebContents, event: Electron.MouseInputEvent) {
    const own = this.ownPresses.get(id);
    this.ownPresses.set(id, { count: (own && own.until > Date.now() ? own.count : 0) + 1, until: Date.now() + 500 });
    wc.sendInputEvent(event);
  }

  /** You clicked or typed in a model's tab. */
  private userActed(id: number) {
    const o = this.owners.get(id);
    if (o && !o.takenOver) this.takeOver(id);
  }

  /** What a model's action ended on, and a page load that was stopped because it wasn't allowed there. */
  private result(id: number, wc: WebContents) {
    const blocked = this.blockedNav.get(id);
    this.blockedNav.delete(id);
    return { url: this.redact(id, wc.getURL()), title: this.redact(id, wc.getTitle()), ...(blocked ? { stopped: `The page tried to go to ${this.redact(id, blocked)}, which this chat wasn't allowed to open. Open it with browser_open to ask the user.` } : {}) };
  }

  /** An address or title as a model may see it: a password just filled in never in it (a stopped request's address can still show). */
  private redact(id: number, text: string): string {
    const g = this.fillGuards.get(id);
    if (!g || !BrowserPane.carries(text, g.password)) return text;
    try {
      const u = new URL(text);
      return `${u.origin}${u.pathname} (the rest of this address is hidden: it held a password)`;
    } catch {
      return "(hidden: it held a password)";
    }
  }

  /** Whether the model's tab may load (and read) this page. */
  private allowedForModel(id: number, url: string): boolean {
    const preferences = this.preferences();
    if (!preferences.enabled) return false;
    const access = browserSiteAccess(preferences, url);
    if (access === "block") return false;
    return preferences.readAnySite || this.actable(id, url);
  }

  /** Whether the model may click, type and press keys on this page: an allowed site, or one you let it act on in this chat. */
  private actable(id: number, url: string): boolean {
    const preferences = this.preferences();
    if (!preferences.enabled) return false;
    const access = browserSiteAccess(preferences, url);
    if (access === "block") return false;
    const origin = browserOrigin(url);
    return access === "allow" || preferences.actOnAnySite || (!!origin && this.permittedOrigins.get(id)?.has(origin) === true);
  }

  private requireApprovedPage(id: number, wc: WebContents) {
    if (!this.allowedForModel(id, wc.getURL())) throw new AgentRefused("This site needs approval. Open its address with browser_open.");
  }

  /** Right before an action: still a page it may act on. */
  private requireActable(id: number, wc: WebContents) {
    if (!this.actable(id, wc.getURL())) throw new AgentRefused("The page moved to a site this chat may only read.");
  }

  /**
   * Before a click, typing or a key on a site it may only read: you're asked once to let it act
   * there (on every setting, Auto included); then it counts as allowed for the rest of this chat.
   */
  private async actHere(key: string, owner: AgentOwner, signal: AbortSignal, id: number, wc: WebContents, title?: string, grant = true) {
    this.requireApprovedPage(id, wc);
    if (this.actable(id, wc.getURL())) return;
    const url = wc.getURL();
    await this.approve(key, owner, signal, {
      title: title ?? "Click and type on " + hostOf(url) + "?",
      body: url,
      why: grant ? "It has only read this site so far. Once you allow it, it may act there for the rest of this chat." : "It has only read this site so far. This allows this once.",
    });
    this.stillUsable(key, id, signal);
    if (wc.getURL() !== url) throw new AgentRefused("The page changed while you were asked. Try again.");
    if (grant) this.addOrigin(id, url);
  }

  /** A click on Auto that only changes what's shown (a link it could open anyway, a tab, a section): no card for acting on a site it may only read. */
  private looking(id: number, owner: AgentOwner, target: { destination: string; facts?: TargetFacts }) {
    const preferences = this.preferences();
    if (!owner.auto || !preferences.actOnAuto || !preferences.readAnySite || !target.facts?.viewOnly) return false;
    if (!target.destination) return true;
    return heldOpening(target.destination, this.visitedHosts.get(id) ?? new Set(), this.actable(id, target.destination)) === null;
  }

  /**
   * An action on a site it may act on: on Auto it goes ahead, unless a fixed rule holds it
   * (`held`: paying, deleting, sending, leaving the site and the like), which asks and says why.
   */
  private async approveAct(key: string, owner: AgentOwner, signal: AbortSignal, request: BrowserApproval, held: string | null) {
    if (owner.auto && this.preferences().actOnAuto && !held) return;
    await this.approve(key, owner, signal, owner.auto && held ? { ...request, why: `Asks even on Auto: ${held}.` } : request);
  }

  private async approve(key: string, owner: AgentOwner, signal: AbortSignal, request: BrowserApproval) {
    if (signal.aborted) throw new AgentRefused("This browser request was cancelled.");
    this.agentWaiting(key, true);
    try {
      const allowed = await owner.confirm(request, signal);
      if (signal.aborted) throw new AgentRefused("This browser request was cancelled.");
      if (!allowed) throw new AgentRefused("The user did not allow this browser action.");
    } finally {
      this.agentWaiting(key, false);
    }
  }

  private async prepareTarget(wc: WebContents, ref: number | null) {
    const description = (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: PREPARE_TARGET(ref) }]).catch(() => null)) as { name: string; destination: string; type: string; secret: boolean; facts?: TargetFacts } | null;
    if (!description) throw new AgentRefused("The browser target changed. Read the page again.");
    return description;
  }

  private async perform(wc: WebContents, code: string) {
    const result = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code }]).catch(() => "changed");
    if (result === "ok") return;
    if (result === "password" || result === "sensitive") throw new AgentRefused(PASSWORD_REFUSAL);
    if (result === "frame") throw new AgentRefused("Ask the user to interact with that frame.");
    if (result === "covered") throw new AgentRefused("Something on the page is covering the approved element.");
    if (result === "unsupported") throw new AgentRefused("The approved field didn't accept typing.");
    throw new AgentRefused("The browser target changed after approval. Read the page again.");
  }

  private stillUsable(key: string, id: number, signal: AbortSignal) {
    const o = this.owners.get(id);
    if (!o || o.key !== key || !this.tabs.has(id)) throw new AgentRefused("This browser tab is no longer owned by this chat.");
    if (o.takenOver) throw new AgentRefused("The user has taken over this browser tab. Wait until they hand it back.");
    if (signal.aborted) throw new AgentRefused("This browser request was cancelled.");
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
    this.requireSite(url);
    const destination = new URL(url);
    let id = this.ownTab(key, owner);
    const existing = id == null ? null : this.usable(key, owner);
    // Read any site without asking (A1): opening and reading need no card; acting there does. An
    // address that acts by being opened, or carries data somewhere new, still asks (every mode).
    const held = this.preferences().readAnySite ? heldOpening(destination.href, (id != null && this.visitedHosts.get(id)) || new Set(), this.actable(id ?? -1, destination.href)) : "";
    if (held !== null)
      await this.approve(key, owner, existing?.signal ?? owner.signal, {
        title: "Open " + destination.host + "?",
        body: destination.href,
        ...(held ? { why: `Asks first: ${held}.` } : {}),
      });
    this.requireSite(url);
    if (id == null) {
      // Beside the chat only when you've chosen that (Settings > Browser); when the browser is
      // already open, behind the tab you're using.
      const made = this.open(url, { show: this.preferences().showForModels || this.shown, background: this.shown, agent: { key, owner } });
      if (made == null) throw new AgentRefused(`The browser has ${MAX_TABS} tabs open, its most. Ask the user to close some.`);
      id = made;
    } else {
      this.stillUsable(key, id, existing!.signal);
      this.grantSite(id, url);
      this.blockedNav.delete(id);
      void this.tabs.get(id)!.view.webContents.loadURL(url).catch(() => {});
    }
    // A site counts as been to only once you've approved a card for it (opening it plain doesn't).
    if (held !== null) {
      const seen = this.visitedHosts.get(id) ?? new Set<string>();
      seen.add(destination.host);
      this.visitedHosts.set(id, seen);
    }
    this.agentState(id, "working", `opening ${hostOf(url)}`);
    const { wc, signal } = this.usable(key, owner);
    await this.settled(wc);
    this.stillUsable(key, id, signal);
    return this.result(id, wc);
  }

  async agentRead(key: string, owner: AgentOwner) {
    const { id, wc, signal } = this.usable(key, owner);
    this.agentState(id, "working", "reading the page");
    await this.settled(wc);
    this.stillUsable(key, id, signal);
    this.requireApprovedPage(id, wc);
    const result = (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: READ_PAGE }])) as { title: string; url: string; text: string; items: unknown[] };
    this.stillUsable(key, id, signal);
    this.requireApprovedPage(id, wc);
    if (!this.allowedForModel(id, result.url)) throw new AgentRefused("The page moved to an unapproved address.");
    return result;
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

  async agentClick(key: string, owner: AgentOwner, ref: number, double = false) {
    const { id, wc, signal } = this.usable(key, owner);
    this.requireApprovedPage(id, wc);
    let target = await this.prepareTarget(wc, ref);
    // On Auto, following a link or opening a tab or section on a site it may only read is just
    // looking: no card to act there, and acting isn't granted. (A link's address is opened, as
    // browser_open would, rather than clicked, so none of the page's own code runs.)
    // A double-click is for plain items (a file in a list, a row, a button that sends nothing):
    // on a link, a form's button or a box it would act twice (a form sent twice, a box ticked
    // and unticked). A link is opened by its address instead.
    if (double && target.facts?.link && target.destination)
      throw new AgentRefused(`This is a link: open its address with browser_open instead (${this.redact(id, target.destination)}).`);
    if (double && (target.facts?.link || target.facts?.formSends || target.facts?.toggles || /^(a|checkbox|radio|select-one|select-multiple|file)$/i.test(target.type) || (target.facts?.inForm && /^(submit|image|reset)$/i.test(target.type))))
      throw new AgentRefused("Double-click is for plain items such as a file in a list. Use a single click for form buttons and boxes.");
    // A button named for an action (add, buy, like, follow, send…) would do it twice: a single click is meant.
    if (double && /^(add|buy|order|book|like|unlike|follow|unfollow|vote|upvote|downvote|send|post|reply|share|subscribe|join|submit|save|star|pin|apply|accept|confirm|pay|checkout)\b/i.test(target.name.trim()))
      throw new AgentRefused("This button does something when clicked: a double-click would do it twice. Use a single click.");
    const looking = !double && this.looking(id, owner, target);
    if (!looking) {
      await this.actHere(key, owner, signal, id, wc);
      target = await this.prepareTarget(wc, ref);
    }
    const at = await this.locate(wc, ref);
    if (target.destination) this.requireSite(target.destination);
    await this.approveAct(key, owner, signal, {
      title: (double ? "Double-click " : "Click ") + (target.name || "the " + target.type) + " on " + hostOf(wc.getURL()) + "?",
      body: target.destination ? wc.getURL() + "\n" + target.destination : wc.getURL(),
    }, target.name.trim() ? heldOnAuto(`${target.name} ${target.facts?.formSends && /submit|image/i.test(target.type) ? target.facts.formWords : ""}`, wc.getURL(), target.destination) ?? (target.facts?.formSends && /submit|image/i.test(target.type) ? "this sends a form" : null) : "it has no label to check");
    this.stillUsable(key, id, signal);
    await this.show(id, wc, at, double ? "double-clicking" : "clicking", at.name);
    this.stillUsable(key, id, signal);
    if (looking) this.requireApprovedPage(id, wc);
    else this.requireActable(id, wc);
    this.blockedNav.delete(id);
    if (looking && target.facts?.link && target.destination) {
      this.grantSite(id, target.destination);
      void wc.loadURL(target.destination).catch(() => {});
    } else await this.performTo(id, wc, target.destination, CLICK_TARGET(ref, double));
    await new Promise((r) => setTimeout(r, 400));
    await this.settled(wc);
    this.stillUsable(key, id, signal);
    return this.result(id, wc);
  }

  async agentType(key: string, owner: AgentOwner, ref: number, text: string, submit: boolean) {
    const { id, wc, signal } = this.usable(key, owner);
    await this.actHere(key, owner, signal, id, wc);
    const target = await this.prepareTarget(wc, ref);
    const at = await this.locate(wc, ref);
    if (target.secret || at.password) throw new AgentRefused(PASSWORD_REFUSAL);
    if (!at.editable) throw new AgentRefused("This element is not a field you can type in.");
    if (submit && target.destination) this.requireSite(target.destination);
    await this.approveAct(key, owner, signal, {
      title: "Type into " + (target.name || "the field") + " on " + hostOf(wc.getURL()) + (submit ? " and press Enter?" : "?"),
      body: [wc.getURL(), submit ? target.destination : "", text].filter(Boolean).join("\n\n"),
    }, heldTyping(target.facts, submit, target.name, wc.getURL(), target.destination));
    this.stillUsable(key, id, signal);
    await this.show(id, wc, at, "typing in", at.name);
    this.stillUsable(key, id, signal);
    this.requireActable(id, wc);
    this.blockedNav.delete(id);
    await this.perform(wc, TYPE_FOCUSED(text, ref));
    if (submit) {
      this.stillUsable(key, id, signal);
      this.requireActable(id, wc);
      await this.performTo(id, wc, target.destination, KEY_FOCUSED("Enter", ref));
    }
    await new Promise((r) => setTimeout(r, 300));
    await this.settled(wc);
    this.stillUsable(key, id, signal);
    return this.result(id, wc);
  }

  async agentKey(key: string, owner: AgentOwner, keyName: string) {
    const { id, wc, signal } = this.usable(key, owner);
    await this.actHere(key, owner, signal, id, wc);
    const allowed = ["Enter", "Tab", "Escape", "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End", "Space"];
    if (!allowed.includes(keyName)) throw new AgentRefused("Supported keys: " + allowed.join(", "));
    const target = await this.prepareTarget(wc, null);
    if (target.secret && ["Enter", "Backspace", "Delete", "Space"].includes(keyName)) throw new AgentRefused(PASSWORD_REFUSAL);
    const mayActivate = keyName === "Enter" || keyName === "Space";
    if (mayActivate && target.destination) this.requireSite(target.destination);
    await this.approveAct(key, owner, signal, {
      title: "Press " + keyName + " on " + hostOf(wc.getURL()) + (target.name ? " in " + target.name : "") + "?",
      body: [wc.getURL(), target.destination].filter(Boolean).join("\n"),
    }, keyName === "Enter" ? heldTyping(target.facts, true, target.name, wc.getURL(), target.destination) : keyName === "Space" ? (target.name.trim() ? heldOnAuto(target.name, wc.getURL(), target.destination) : "it has no label to check") : null);
    this.agentState(id, "working", "pressing " + keyName);
    this.stillUsable(key, id, signal);
    this.requireActable(id, wc);
    this.blockedNav.delete(id);
    await this.performTo(id, wc, mayActivate ? target.destination : "", KEY_FOCUSED(keyName));
    await new Promise((r) => setTimeout(r, 300));
    await this.settled(wc);
    this.stillUsable(key, id, signal);
    return this.result(id, wc);
  }

  /**
   * A point on the tab's last screenshot as page pixels: refused without one of this page as it
   * is now (scrolled or resized since, the picture no longer shows what's there).
   */
  private async pagePoint(id: number, wc: WebContents, x: number, y: number) {
    const shot = this.shots.get(id);
    if (!shot || shot.url !== wc.getURL()) throw new AgentRefused("Take a screenshot of this page first (browser_screenshot): positions are on that picture.");
    const now = (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: VIEW_STATE }]).catch(() => "")) as string;
    if (now !== shot.view) throw new AgentRefused("The page has scrolled or changed size since the screenshot: take a new one.");
    if (![x, y].every((n) => Number.isFinite(n) && n >= 0 && n < 20_000)) throw new AgentRefused("Give a position on the screenshot.");
    return { x: x * shot.scale, y: y * shot.scale };
  }

  /** A page point where the window's input goes (page zoom applied). */
  private inputPoint(wc: WebContents, p: { x: number; y: number }) {
    const z = wc.getZoomFactor() || 1;
    return { x: Math.round(p.x * z), y: Math.round(p.y * z) };
  }

  /** Clicks what's at a point of the last screenshot: the element there, with every check a numbered click gets. */
  async agentClickAt(key: string, owner: AgentOwner, x: number, y: number, double = false) {
    const { id, wc, signal } = this.usable(key, owner);
    this.requireApprovedPage(id, wc);
    const p = await this.pagePoint(id, wc, x, y);
    const hit = (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: POINT_TARGET(p.x, p.y) }]).catch(() => null)) as { ref: number; canvas: boolean } | null;
    if (!hit) throw new AgentRefused("There's nothing to click there (or it's inside another site's frame).");
    if (!hit.canvas) return this.agentClick(key, owner, hit.ref, double);
    // A canvas (a map, a drawing, a game): clicked at the point itself, asking as an unlabelled click does.
    await this.actHere(key, owner, signal, id, wc);
    const url = wc.getURL();
    await this.approveAct(key, owner, signal, { title: `${double ? "Double-click" : "Click"} the canvas on ${hostOf(url)} at ${Math.round(x)}, ${Math.round(y)}?`, body: url }, "it has no label to check");
    this.stillUsable(key, id, signal);
    this.requireActable(id, wc);
    if (wc.getURL() !== url) throw new AgentRefused("The page changed while you were asked. Try again.");
    await this.pagePoint(id, wc, x, y);
    const at = this.inputPoint(wc, p);
    this.agentState(id, "working", double ? "double-clicking" : "clicking");
    wc.sendInputEvent({ type: "mouseMove", ...at });
    // (A double-click's second press isn't checked again: it is one gesture, as a mouse sends it.)
    for (const clickCount of double ? [1, 2] : [1]) {
      this.press(id, wc, { type: "mouseDown", ...at, button: "left", clickCount });
      wc.sendInputEvent({ type: "mouseUp", ...at, button: "left", clickCount });
    }
    await new Promise((r) => setTimeout(r, 300));
    this.stillUsable(key, id, signal);
    return this.result(id, wc);
  }

  /** Moves the pointer over a point of the last screenshot (menus that open on hover), on a site it may act on. */
  async agentHover(key: string, owner: AgentOwner, x: number, y: number) {
    const { id, wc, signal } = this.usable(key, owner);
    this.requireApprovedPage(id, wc);
    if (!this.actable(id, wc.getURL())) throw new AgentRefused("Hovering works on sites it may act on: click something there first (you'll be asked), or read the page instead.");
    const p = await this.pagePoint(id, wc, x, y);
    this.agentState(id, "working", "pointing");
    wc.sendInputEvent({ type: "mouseMove", ...this.inputPoint(wc, p) });
    await new Promise((r) => setTimeout(r, 300));
    this.stillUsable(key, id, signal);
    return this.result(id, wc);
  }

  /** Drags from one point of the last screenshot to another (sliders, reordering): an action like a click. */
  async agentDrag(key: string, owner: AgentOwner, from: { x: number; y: number }, to: { x: number; y: number }) {
    const { id, wc, signal } = this.usable(key, owner);
    await this.actHere(key, owner, signal, id, wc);
    const a = await this.pagePoint(id, wc, from.x, from.y);
    const b = await this.pagePoint(id, wc, to.x, to.y);
    const src = (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: POINT_TARGET(a.x, a.y) }]).catch(() => null)) as { ref: number } | null;
    if (!src) throw new AgentRefused("There's nothing to drag there.");
    const target = await this.prepareTarget(wc, src.ref);
    if (target.secret) throw new AgentRefused(PASSWORD_REFUSAL);
    const dst = (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: POINT_TARGET(b.x, b.y) }]).catch(() => null)) as { ref: number } | null;
    const onto = dst ? await this.prepareTarget(wc, dst.ref) : null;
    const url = wc.getURL();
    // Always asks (Auto too), naming what's dragged and where it's dropped: a drop can move, file or delete.
    await this.approve(key, owner, signal, {
      title: `Drag ${target.name || "the " + target.type} onto ${onto?.name || "the spot at " + Math.round(to.x) + ", " + Math.round(to.y)} on ${hostOf(url)}?`,
      body: url,
      why: "Dragging always asks: where something is dropped decides what happens to it.",
    });
    this.stillUsable(key, id, signal);
    this.requireActable(id, wc);
    if (wc.getURL() !== url) throw new AgentRefused("The page changed while you were asked. Try again.");
    await this.pagePoint(id, wc, from.x, from.y);
    this.agentState(id, "working", "dragging");
    const at = (p: { x: number; y: number }) => this.inputPoint(wc, p);
    wc.sendInputEvent({ type: "mouseMove", ...at(a) });
    this.press(id, wc, { type: "mouseDown", ...at(a), button: "left", clickCount: 1 });
    for (let i = 1; i <= 10; i++) {
      wc.sendInputEvent({ type: "mouseMove", ...at({ x: a.x + ((b.x - a.x) * i) / 10, y: a.y + ((b.y - a.y) * i) / 10 }), button: "left" } as Electron.MouseInputEvent);
      await new Promise((r) => setTimeout(r, 16));
    }
    wc.sendInputEvent({ type: "mouseUp", ...at(b), button: "left", clickCount: 1 });
    await new Promise((r) => setTimeout(r, 300));
    await this.settled(wc);
    this.stillUsable(key, id, signal);
    return this.result(id, wc);
  }

  /**
   * Runs a model's script in the page (Settings > Browser > Advanced, off unless you turn it on):
   * only on a site it may act on, never on a page with a sign-in or payment field, a saved
   * password, or a payment or account address; always asks first, showing the script.
   */
  async agentScript(key: string, owner: AgentOwner, script: string) {
    const prefs = this.preferences();
    if (!prefs.allowScripts) throw new AgentRefused("Running scripts is off in this workspace's browser settings. Use the other browser tools, or ask the user.");
    const { id, wc, signal } = this.usable(key, owner);
    await this.actHere(key, owner, signal, id, wc);
    const url = wc.getURL();
    const origin = browserOrigin(url);
    let where = "";
    try {
      const u = new URL(url);
      where = u.pathname + u.search + u.hash;
    } catch {}
    if (HELD_PAGES.some(([re]) => re.test(where))) throw new AgentRefused("Scripts never run on payment, account or compose pages.");
    // Fails closed: if the saved passwords can't be checked, the script doesn't run.
    let saved = true;
    try {
      const v = this.vault();
      saved = !origin || !v || !v.available || v.forOrigin(origin).length > 0;
    } catch {}
    if (saved) throw new AgentRefused("Scripts never run on a site with a saved password (or when the saved passwords can't be checked).");
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/.test(script))
      throw new AgentRefused("The script has hidden or direction-changing characters, so it isn't shown or run. Write it in plain text.");
    const clean = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: CAN_CAPTURE }]).catch(() => false);
    if (clean !== true) throw new AgentRefused("Scripts never run on a page showing a sign-in or payment field.");
    await this.approve(key, owner, signal, {
      title: "Run a script on " + hostOf(url) + "?",
      body: `${url}\n\n${script}`,
      why: "A script can do anything this page can, signed in as you. Read all of it before allowing; it always asks, and the tab reloads after it.",
    });
    this.stillUsable(key, id, signal);
    if (!this.preferences().allowScripts) throw new AgentRefused("Running scripts was turned off meanwhile.");
    this.requireActable(id, wc);
    if (wc.getURL() !== url) throw new AgentRefused("The page changed while you were asked, so the script didn't run.");
    if ((await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: CAN_CAPTURE }]).catch(() => false)) !== true) throw new AgentRefused("The page now shows a sign-in or payment field, so the script didn't run.");
    this.agentState(id, "working", "running a script");
    let t: NodeJS.Timeout | undefined;
    let timedOut = false;
    try {
      const value = await Promise.race([
        // (No user gesture: a script can't open pop-ups or start what needs one.)
        wc.executeJavaScript(`(async () => {\n${script}\n})()`, false),
        new Promise<never>((_, no) => (t = setTimeout(() => ((timedOut = true), no(new Error("the script took longer than 20 seconds"))), 20_000))),
      ]);
      let out: string;
      try {
        out = value === undefined ? "(no value)" : typeof value === "string" ? value : JSON.stringify(value);
      } catch {
        out = String(value);
      }
      return { url: wc.getURL(), title: wc.getTitle(), result: out.length > 20_000 ? out.slice(0, 20_000) + "…" : out, note: "The tab was loaded again after the script." };
    } catch (e) {
      throw new AgentRefused(`The script failed: ${(e as Error).message}`);
    } finally {
      clearTimeout(t);
      // Nothing a script left behind (a timer, a watcher on a field) outlives it: the page is
      // loaded afresh (its address again, never a form sent twice), one still running stopped
      // first, and the answer waits until it has loaded.
      if (!wc.isDestroyed()) {
        const again = wc.getURL();
        if (timedOut) {
          wc.forcefullyCrashRenderer();
          await new Promise((r) => setTimeout(r, 300));
        }
        if (!wc.isDestroyed()) {
          await wc.loadURL(again).catch(() => {});
          await this.settled(wc);
        }
      }
    }
  }

  async agentScroll(key: string, owner: AgentOwner, direction: "up" | "down") {
    const { id, wc } = this.usable(key, owner);
    this.requireApprovedPage(id, wc);
    this.agentState(id, "working", `scrolling ${direction}`);
    await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: `window.scrollBy({ top: ${direction === "down" ? 1 : -1} * Math.round(innerHeight * 0.8) })` }]);
  }

  async agentBack(key: string, owner: AgentOwner) {
    const { id, wc, signal } = this.usable(key, owner);
    await this.actHere(key, owner, signal, id, wc, "Go back from " + hostOf(wc.getURL()) + "?", false);
    const history = wc.navigationHistory;
    const before = history.getActiveIndex();
    const destination = history.getEntryAtIndex(before - 1);
    if (!destination) return { url: wc.getURL(), title: wc.getTitle() };
    this.requireSite(destination.url);
    await this.approveAct(key, owner, signal, { title: "Go back to " + hostOf(destination.url) + "?", body: destination.url }, heldOnAuto("", wc.getURL(), destination.url));
    this.stillUsable(key, id, signal);
    if (history.getActiveIndex() !== before || history.getEntryAtIndex(before - 1)?.url !== destination.url)
      throw new AgentRefused("The browser history changed after approval.");
    this.grantSite(id, destination.url);
    this.blockedNav.delete(id);
    this.agentState(id, "working", "going back");
    history.goBack();
    await new Promise((r) => setTimeout(r, 300));
    await this.settled(wc);
    this.stillUsable(key, id, signal);
    return { url: wc.getURL(), title: wc.getTitle() };
  }

  /**
   * Puts a file from this PC into a page's file field (an upload). Always asks first, on every
   * setting (Auto and "act on any site" included), naming the file, its size and the site; never
   * a file from a folder of keys or sign-ins, or one named like a secret.
   */
  async agentUpload(key: string, owner: AgentOwner, ref: number, file: string) {
    const { id, wc, signal } = this.usable(key, owner);
    await this.actHere(key, owner, signal, id, wc);
    if (typeof file !== "string") throw new AgentRefused("Give the file's full path.");
    // Before anything touches the path: only a plain local file (never a share or a hidden stream).
    const bad = uploadPathRefused(file);
    if (bad) throw new AgentRefused(`That can't be uploaded: ${bad}.`);
    let real: string;
    let st: fs.Stats;
    try {
      // The real path, short names (CODING~1) made long and links followed, so no other name gets past the checks.
      real = fs.realpathSync.native(file);
      st = fs.statSync(real);
    } catch {
      throw new AgentRefused("There's no such file on this PC.");
    }
    if (!st.isFile()) throw new AgentRefused("That is a folder, not a file.");
    if (st.size > MAX_UPLOAD) throw new AgentRefused("That file is larger than 2 GB.");
    const home = fs.realpathSync.native(os.homedir());
    const no = uploadPathRefused(real) ?? [appDataDir(), app.getPath("userData")].map((d) => uploadRefused(real, fs.existsSync(d) ? fs.realpathSync.native(d) : d, home)).find(Boolean);
    if (no) throw new AgentRefused(`The app never uploads that file: ${no}. Ask the user to upload it themselves if they mean to.`);
    const target = await this.prepareTarget(wc, ref);
    const at = await this.locate(wc, ref);
    const found = (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: MARK_UPLOAD(ref, null) }]).catch(() => "changed")) as unknown;
    if (found === "changed") throw new AgentRefused("The page changed. Read it again.");
    if (!found) throw new AgentRefused("That isn't a file field, or a button that opens one. Read the page again and use the field or the attach button.");
    // A private copy, taken now: the page gets exactly the file the card names, even if it changes after.
    let snap: Awaited<ReturnType<typeof uploadSnapshot>>;
    try {
      snap = await uploadSnapshot(real);
    } catch (e) {
      throw new AgentRefused(`The file couldn't be read (${(e as Error).message}).`);
    }
    let handed = false;
    const mb = st.size >= 1024 * 1024 ? `${(st.size / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(st.size / 1024))} KB`;
    const shelf = ["documents", "downloads", "desktop"].some((d) => real.toLowerCase().startsWith(path.join(home, d).toLowerCase() + path.sep) || real.toLowerCase().startsWith(path.join(home, d).toLowerCase() + " "));
    // Always asks: a file leaves this PC. (The copy goes again unless the page got it.)
    try {
      await this.approve(key, owner, signal, {
        title: `Upload ${shownName(path.basename(real))} (${mb}) to ${hostOf(wc.getURL())}?`,
        body: `${shownName(real)}\n\n${wc.getURL()}`,
        why: `Uploading a file from this ${process.platform === "darwin" ? "Mac" : "PC"} always asks, on every setting.${shelf ? "" : " It isn't in Documents, Downloads or Desktop: check it's the file you mean."}`,
      });
    this.stillUsable(key, id, signal);
    this.requireActable(id, wc);
    await this.show(id, wc, at, "uploading to", target.name || "the file field");
    // Marked only now (the page can't have copied the mark onto a field of its own), and exactly one.
    const nonce = randomBytes(12).toString("hex");
    const marked = (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: MARK_UPLOAD(ref, nonce) }]).catch(() => "changed")) as unknown;
    if (!marked || marked === "changed") throw new AgentRefused("The page changed while you were asked. Read it again.");
    const dbg = wc.debugger;
    const attached = dbg.isAttached();
    const cdp = <T,>(method: string, params: object) => {
      let t: NodeJS.Timeout | undefined;
      return Promise.race([dbg.sendCommand(method, params) as Promise<T>, new Promise<never>((_, no) => (t = setTimeout(() => no(new Error("the page didn't answer")), 10_000)))]).finally(() => clearTimeout(t));
    };
    try {
      if (!attached) {
        try {
          dbg.attach("1.3");
        } catch (e) {
          throw new AgentRefused(`The file couldn't be given to the page: close the developer tools on this tab, then try again (${(e as Error).message}).`);
        }
      }
      const { root } = await cdp<{ root: { nodeId: number } }>("DOM.getDocument", { depth: 0 });
      const { nodeIds } = await cdp<{ nodeIds: number[] }>("DOM.querySelectorAll", { nodeId: root.nodeId, selector: `[data-cv-upload]` });
      if (nodeIds.length !== 1) throw new AgentRefused("The page has more than one field marked for this upload, so nothing was uploaded. Read it again.");
      const { nodeIds: ours } = await cdp<{ nodeIds: number[] }>("DOM.querySelectorAll", { nodeId: root.nodeId, selector: `input[type=file][data-cv-upload="${nonce}"]` });
      if (ours.length !== 1 || ours[0] !== nodeIds[0]) throw new AgentRefused("The file field changed. Read the page again.");
      this.stillUsable(key, id, signal);
      // The very copy the card was about: refused if anything changed it meanwhile.
      if ((await fileHash(snap.file)) !== snap.hash) throw new AgentRefused("The copy of the file changed after you said yes, so nothing was uploaded.");
      await cdp("DOM.setFileInputFiles", { nodeId: ours[0], files: [snap.file] });
      handed = true;
    } catch (e) {
      if (e instanceof AgentRefused) throw e;
      throw new AgentRefused(`The file couldn't be given to the page (${(e as Error).message}).`);
    } finally {
      if (!attached && dbg.isAttached()) dbg.detach();
      await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: `document.querySelectorAll("[data-cv-upload]").forEach((n) => n.removeAttribute("data-cv-upload"))` }]).catch(() => {});
    }
    } finally {
      // Declined, or anything else on the way: the copy goes (the page only reads one it was given).
      if (!handed) snap.drop();
    }
    await new Promise((r) => setTimeout(r, 400));
    this.stillUsable(key, id, signal);
    return this.result(id, wc);
  }

  async agentScreenshot(key: string, owner: AgentOwner): Promise<string> {
    const { id, wc, signal } = this.usable(key, owner);
    this.requireApprovedPage(id, wc);
    this.agentState(id, "working", "looking at the page");
    const refuse = () => new AgentRefused("This page shows a sign-in or payment field, so no screenshot is taken. Read the page instead (browser_read), or ask the user.");
    const canCapture = async () => {
      if (!(await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: CAN_CAPTURE }]).catch(() => false))) throw refuse();
      // Every frame where it is now (a frame can start on one site and go to another): a sign-in or
      // payment site, a credential field inside it, or a frame that can't be checked stops the picture.
      for (const frame of wc.mainFrame.framesInSubtree) {
        if (frame === wc.mainFrame || frame.url.startsWith("about:")) continue;
        // A frame not on any address yet can't be checked: no picture.
        if (!frame.url) throw refuse();
        // Hidden helper frames (Stripe's, Google sign-in's) show nothing: they don't stop the picture.
        // (This and the check below run in the frame's own world: a frame could lie about itself,
        // but only to show its own fields, so it is a courtesy check, not an isolated guarantee.)
        const size = (await frame.executeJavaScript("[innerWidth, innerHeight]").catch(() => null)) as [number, number] | null;
        if (!size) throw refuse();
        if (size[0] < 8 || size[1] < 8) continue;
        let host = "";
        try {
          host = new URL(frame.url).hostname;
        } catch {}
        if (!host || SENSITIVE_FRAME_HOST.test(host)) throw refuse();
        if ((await frame.executeJavaScript(CAN_CAPTURE).catch(() => false)) !== true) throw refuse();
      }
      this.stillUsable(key, id, signal);
      this.requireApprovedPage(id, wc);
    };
    await canCapture();
    const view = this.tabs.get(id)!.view;
    const win = this.win();
    const inWindow = !!win?.contentView.children.includes(view);
    // A tab out of the window paints nothing (capturePage would wait for ever): for the picture
    // it joins the window just past its left edge, where you can't see it, then leaves again.
    // Nothing may hang a model's call.
    const timeout = <T,>(p: Promise<T>): Promise<T> => {
      let t: NodeJS.Timeout | undefined;
      return Promise.race([p, new Promise<never>((_, no) => (t = setTimeout(() => no(new Error("the page didn't draw in time")), 10_000)))]).finally(() => clearTimeout(t));
    };
    // A page with no picture to hand ("UnknownVizError" after a while out of sight) is asked to
    // draw again, and tried once more.
    const capture = async () => {
      try {
        const first = await timeout(wc.capturePage());
        if (!first.isEmpty()) return first;
      } catch (e) {
        if (/didn't draw in time/.test((e as Error).message)) throw e;
      }
      wc.invalidate();
      await new Promise((r) => setTimeout(r, 250));
      return await timeout(wc.capturePage());
    };
    let img: Electron.NativeImage;
    if (inWindow || !win) img = await capture();
    else {
      const size = this.offstage();
      this.capturing.add(id);
      win.contentView.addChildView(view, 0);
      view.setBounds({ x: -size.width - 50, y: 0, width: size.width, height: size.height });
      view.setVisible(true);
      try {
        await new Promise((r) => setTimeout(r, 150));
        img = await capture();
      } finally {
        this.capturing.delete(id);
        // Unless you opened it meanwhile, back out of the window.
        if (this.tabs.has(id) && !win.isDestroyed() && !(id === this.activeId && this.shown && this.bounds)) {
          view.setVisible(false);
          win.contentView.removeChildView(view);
          view.setBounds(size);
        } else this.place(true);
      }
    }
    await canCapture();
    if (img.getSize().width > 1280) img = img.resize({ width: 1280 });
    // Positions on this picture, for browser_click_at and the rest, map back to the page with this.
    const seen = (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: VIEW_STATE }]).catch(() => "")) as string;
    const cssWidth = Number(seen.split(",")[2]);
    if (cssWidth > 0 && img.getSize().width > 0) this.shots.set(id, { url: wc.getURL(), scale: cssWidth / img.getSize().width, view: seen });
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
      o.control.abort();
      if (o.idle) clearTimeout(o.idle);
      this.owners.delete(id);
      if (o.owner.conversationId && !o.takenOver) this.lastTab.set(o.owner.conversationId, id);
      const t = this.tabs.get(id);
      if (t) t.tab.agent = null;
    }
    this.changed();
  }

  /** You take the tab over: the model can't act in it until you hand it back. */
  takeOver(tabId: number) {
    const o = this.owners.get(tabId);
    if (!o) return;
    o.control.abort();
    o.takenOver = true;
    this.agentState(tabId, "paused");
    this.select(tabId);
    this.setShown(true);
  }

  handBack(tabId: number) {
    const o = this.owners.get(tabId);
    if (!o) return;
    o.control = new AbortController();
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
