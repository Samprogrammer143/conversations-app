// The built-in browser (Figma: "Browser (for review)" B1-B12): web pages beside the chat, in a
// WebContentsView over the main window. One browser per workspace: its own profile
// (persist:browser-<workspace>), so sign-ins never mix between workspaces. The pages get nothing
// of the app but an answer to prompt() (src/preload/page.ts), sandboxed, no device permissions, only http(s) pages.
//
// The window draws the browser's toolbar and a placeholder; it tells this module where the
// placeholder is (setBounds), and the page goes exactly there. null hides it (collapsed, another
// view, or a menu or sheet over that spot: a native view always draws above the window's DOM).

import { app, BaseWindow, BrowserWindow, WebContentsView, session as electronSession, type Session, type WebContents } from "electron";
import { EventEmitter } from "node:events";
import { log } from "../log";
import { appDataDir } from "../paths";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import type { BrowserPreferences, LoginOffer } from "../../shared/api";
import { manualLogin, type LoginForm } from "./manual-login";
import { allowedLoginPosts } from "./login-destination";
import { browserOrigin, browserSiteAccess } from "./preferences";
import { VaultLocked, type Vault } from "./vault";
import { addressFor, isFrameUrl, isPageUrl, isWebUrl } from "./address";
import { DESCRIBE, FIND, FOCUS_STATE, FORM_SET, HIT_TEST, MARK_UPLOAD, PAGE_TEXT, POINT_TARGET, READ_TREE, SCROLL_AT, SECRET_FILLED, TYPE_ACTIVE } from "./page-script";
import { CAN_CAPTURE, FILL_LOGIN, HAS_LOGIN_FORM, SENSITIVE_FRAME_HOST, TAKE_LOGIN, WATCH_LOGIN, LOCATE, PREPARE_TARGET, SHOW_ACTION } from "./page-script";

export { addressFor, isWebUrl };

/** A model using a tab: whose, and what it is doing (the glowing logo in the address bar). */
export interface TabAgent {
  company: "Anthropic" | "OpenAI" | "Google";
  model: string;
  conversationId: string | null;
  /** working: acting now; waiting: needs your OK; idle: open, not acting. */
  state: "working" | "waiting" | "idle";
  /** What it is doing ("clicking Request indexing"), while working. */
  action: string | null;
  /** Who it is, when it isn't a chat's model (Percy). */
  name?: string;
}

export interface BrowserTab {
  id: number;
  url: string;
  title: string;
  loading: boolean;
  agent: TabAgent | null;
  /** You just signed in here: the offer to save (or update) the password (B6). Never the password itself. */
  saveOffer?: { host: string; username: string; update: boolean } | null;
  fillOffer?: LoginOffer | null;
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

/** A chat's permission mode, as the browser reads it (as Claude in Chrome's: ask first, a plan, act, read only). */
export type BrowserMode = "default" | "acceptEdits" | "auto" | "plan";

export interface AgentOwner {
  model: string;
  conversationId: string | null;
  /** The chat's permission mode now (read at each call: it can change mid-chat). */
  mode?: BrowserMode;
  /** The chat is on Auto (older callers; `mode` wins when both are given). */
  auto?: boolean;
  /** Who it is, when it isn't a chat's model (Percy): shown in place of the model's name. */
  name?: string;
  /** Its tab never opens the browser beside the chat by itself (it works out of sight). */
  quiet?: boolean;
  /** So many tabs at most, its own and those its clicks open (not said: OWN_TABS). */
  tabs?: number;
  signal: AbortSignal;
  confirm: (request: BrowserApproval, signal: AbortSignal) => Promise<boolean>;
}

/** The mode an owner is in (an owner without one is on Ask first, or Auto when it says so). */
export const modeOf = (owner: AgentOwner): BrowserMode => owner.mode ?? (owner.auto ? "auto" : "default");

// What asks even on Auto: a click (or Enter) on something whose label reads like paying, buying
// or deleting, and acting on a payment or checkout page. A short list, as Claude in Chrome's.
const AUTO_WORDS: [RegExp, string][] = [
  [/\b(pay|payments?|buy|purchase|order now|place (?:an |your |the )?order|check ?out|subscribe)\b/i, "this pays or buys"],
  [/\b(delete|remove permanently|close (?:my |your |the )?account)\b/i, "this deletes"],
];
// A page that handles payments: the address of the page acted on, or where the action goes (a
// link's address, the form a button or Enter sends).
const PAYMENT_PAGE = /(checkout|billing|payment|\/pay\b|purchase|\/cart\b|\/order|subscription|invoice)/i;
// Scripts never run on payment, account or compose pages.
const SCRIPT_PAGES = [PAYMENT_PAGE, /(\/settings|\/account|\/security|\/profile\/edit|oauth|\/authorize|consent)/i, /(compose|\/send\b|\/new\b|\/post\b|publish)/i];

/** Why an action asks even on Auto (its label, the page's address, where it goes), or null when it may go ahead. */
export function autoHeld(label: string, pageUrl: string, destination = ""): string | null {
  const name = label.replace(/\s+/g, " ").trim().slice(0, 300);
  for (const [re, why] of AUTO_WORDS) if (re.test(name)) return why;
  for (const [address, why] of [[pageUrl, "this page handles payments"], [destination, "this goes to a payment page"]]) {
    try {
      const u = new URL(address);
      if (PAYMENT_PAGE.test(u.pathname + u.search + u.hash)) return why;
    } catch {}
  }
  return null;
}

// Suffixes anyone can have a site under: a plan may never name one of these (all their sites at once).
const PUBLIC_SUFFIXES = new Set(["co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk", "com.au", "net.au", "org.au", "co.nz", "co.jp", "com.br", "com.tr", "co.in", "com.cn", "com.mx",
  "github.io", "gitlab.io", "vercel.app", "netlify.app", "pages.dev", "workers.dev", "herokuapp.com", "appspot.com", "blogspot.com", "web.app", "firebaseapp.com",
  "azurewebsites.net", "cloudfront.net", "s3.amazonaws.com", "glitch.me", "repl.co", "onrender.com", "fly.dev", "ngrok.io", "ngrok-free.app", "wordpress.com", "substack.com", "notion.site"]);

/**
 * A domain as a plan names it ("github.com", "https://www.github.com/x", "*.github.com",
 * "localhost:5173"), as the host it stands for (with its port, when it gives one), or null: a host
 * with a dot (or localhost), never a bare suffix such as "com" or one anyone has sites under.
 */
export function planDomain(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let d = raw.trim().toLowerCase();
  if (!d || d.length > 253) return null;
  d = d.replace(/^\*\./, "");
  let port = "";
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(d) ? d : `https://${d}`);
    d = u.hostname;
    port = u.port;
  } catch {
    return null;
  }
  d = d.replace(/\.$/, "");
  if (!/^[a-z0-9.-]+$|^\[[0-9a-f:]+\]$/.test(d) || d.startsWith(".") || d.includes("..")) return null;
  if (PUBLIC_SUFFIXES.has(d)) return null;
  if (!(d === "localhost" || d.includes(".") || d.startsWith("["))) return null;
  return port ? `${d}:${port}` : d;
}

/** Whether an address is on one of a plan's domains (the same host, or one under it; only its port, when it names one). */
export function inPlan(url: string, domains: Iterable<string>): boolean {
  let host: string, port: string;
  try {
    const u = new URL(url);
    host = u.hostname.toLowerCase().replace(/\.$/, "");
    port = u.port;
  } catch {
    return false;
  }
  for (const d of domains) {
    const at = d.startsWith("[") ? d.indexOf("]:") + 1 : d.lastIndexOf(":");
    const name = at > 0 ? d.slice(0, at) : d;
    if (at > 0 && d.slice(at + 1) !== port) continue;
    if (host === name || host.endsWith("." + name)) return true;
  }
  return false;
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

const realDir = (d: string) => {
  try {
    return fs.realpathSync.native(d);
  } catch {
    return d;
  }
};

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
    under(".pigeon"), // the Store version's (shared/dirs.ts)
    realDir(path.join(home, ".pigeon")), // (it may be a link to another disk)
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
/** A model's tabs at most: its own, and those its clicks opened. */
const OWN_TABS = 4;
/** A tab a model works in goes on being drawn this long after its last step. */
const AWAKE_MS = 20_000;
/** Resolves once the page has been drawn (twice: the first can be the one under way). */
const DRAWN_TWICE = "new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok(true))))";
/** Notes, in the app's own world of the page, that real input reached it. */
const LISTEN = `(() => { window.__cvCame = false; for (const t of ["pointerdown", "mousedown", "keydown"]) addEventListener(t, (e) => { if (e.isTrusted) window.__cvCame = true; }, { capture: true, once: true }); return true; })()`;
/** Sign-ins to one site without asking in ten minutes, at most (a sign-in over two pages counts twice). */
const QUIET_SIGN_INS = 8;
/** On a card: one short line, whatever is in it. */
export const oneLine = (s: string) => ((t) => (t.length > 60 ? `${t.slice(0, 59)}…` : t))(s.replace(/[\p{C}\p{Z}]+/gu, " ").trim());
/** The sign-ins a card can name so that you see each: this one first, the same site and username once, five at most. */
export function namedOnce<T extends { origin: string; username: string }>(all: T[], origin: string, username: string): T[] {
  const mine = (a: T) => a.origin === origin && a.username === username;
  const seen = new Set<string>();
  return [...all.filter(mine), ...all.filter((a) => !mine(a))].filter((a) => ((k) => !seen.has(k) && !!seen.add(k))(`${a.origin} ${oneLine(a.username)}`)).slice(0, 5);
}
/** What a press of a model's leads to comes within this long. */
const PRESS_MS = 5000;
/** Sign-in popups open at once, at most. */
const MAX_POPUPS = 3;
/** Ctrl/Cmd + these reach the app even while a page has the keyboard. */
const APP_KEYS = new Set(["b", "k", "n", "f", "m", "1", "2", "3", ",", "w"]);
const IDLE_AFTER_MS = 4000;
const ISOLATED_WORLD = 1001;

export interface BrowserState {
  scope: string;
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
const FRAME_REFUSAL = "The keyboard is in a frame on the page, and the app doesn't type into frames. Ask the user to interact with that frame.";
const PLAN_REFUSAL = "This chat is in Plan mode: read only. Reading the page (read_page, find, get_page_text, screenshots) still works; actions wait until the user leaves Plan mode.";
const NO_TAB = "This chat has no tab yet: call tabs_context_mcp with createIfEmpty: true (or tabs_create_mcp), then use the tabId it gives.";

/** Modifier keys as input events name them. */
export type Modifier = "shift" | "control" | "alt" | "meta";

/** "ctrl+shift", "cmd+alt": the modifiers a click or key is sent with (cmd is Ctrl off a Mac, as shortcuts there are). */
export function parseModifiers(text: string, platform = process.platform): Modifier[] {
  const out = new Set<Modifier>();
  for (const part of text.toLowerCase().split("+").map((p) => p.trim()).filter(Boolean)) {
    if (part === "ctrl" || part === "control") out.add("control");
    else if (part === "shift") out.add("shift");
    else if (part === "alt" || part === "option") out.add("alt");
    else if (part === "cmd" || part === "command") out.add(platform === "darwin" ? "meta" : "control");
    else if (part === "meta" || part === "win" || part === "windows" || part === "super") out.add("meta");
    else throw new AgentRefused(`Unknown modifier "${part}": use ctrl, shift, alt, cmd (or meta) and win, joined with +.`);
  }
  return [...out];
}

/** One key press: the key as input events name it, the character it types (if any), and whether it edits text. */
export interface KeyPress {
  code: string;
  char?: string;
  modifiers: Modifier[];
  edits: boolean;
}

const KEY_NAMES: Record<string, [string, string?]> = {
  enter: ["Enter", "\r"], return: ["Enter", "\r"], tab: ["Tab"], escape: ["Escape"], esc: ["Escape"], backspace: ["Backspace"], delete: ["Delete"], del: ["Delete"],
  space: ["Space", " "], arrowup: ["Up"], up: ["Up"], arrowdown: ["Down"], down: ["Down"], arrowleft: ["Left"], left: ["Left"], arrowright: ["Right"], right: ["Right"],
  pageup: ["PageUp"], page_up: ["PageUp"], pagedown: ["PageDown"], page_down: ["PageDown"], home: ["Home"], end: ["End"], insert: ["Insert"],
};
// What shift makes of a digit or symbol (a US keyboard).
const SHIFTED: Record<string, string> = { "1": "!", "2": "@", "3": "#", "4": "$", "5": "%", "6": "^", "7": "&", "8": "*", "9": "(", "0": ")", "-": "_", "=": "+", "[": "{", "]": "}", "\\": "|", ";": ":", "'": '"', ",": "<", ".": ">", "/": "?", "`": "~" };
// Keys that only move (the focus, the cursor, the page): sent even with a password field focused.
const MOVING = new Set(["Tab", "Escape", "Up", "Down", "Left", "Right", "PageUp", "PageDown", "Home", "End"]);

/** The key action's text ("Backspace Delete", "ctrl+a", "shift+Tab"): space-separated keys, each with its modifiers. */
export function parseKeys(text: string, platform = process.platform): KeyPress[] {
  const keys = text.trim().split(/\s+/).filter(Boolean);
  if (!keys.length || keys.length > 100) throw new AgentRefused("Give the keys to press, separated by spaces (such as \"Backspace Backspace\" or \"ctrl+a\").");
  return keys.map((k) => {
    // "+" itself (or "ctrl++"): the last part is the key.
    const plus = k === "+" || k.endsWith("++");
    const parts = (plus ? k.slice(0, -1) : k).split("+");
    const name = plus ? "+" : parts.pop()!;
    const modifiers = parseModifiers(parts.join("+"), platform);
    const command = modifiers.includes("control") || modifiers.includes("meta");
    if (command && ["=", "+", "-", "0", "_"].includes(name))
      throw new AgentRefused(`Page zoom shortcuts (such as ${k}) are not supported: use the zoom action to magnify a region of the page instead.`);
    const named = KEY_NAMES[name.toLowerCase()];
    let code: string, char: string | undefined;
    if (named) [code, char] = named;
    else if (/^f([1-9]|1[0-2])$/i.test(name)) code = name.toUpperCase();
    else if ([...name].length === 1) {
      code = name;
      char = modifiers.includes("shift") ? (/[a-z]/.test(name) ? name.toUpperCase() : SHIFTED[name] ?? name) : name;
    } else throw new AgentRefused(`Unknown key "${name}". Use names such as Enter, Tab, Escape, Backspace, Delete, ArrowUp, PageDown, Home, Space or F5, or a single character.`);
    // A shortcut sends no character (ctrl+a selects all, it doesn't type "a").
    if (command || modifiers.includes("alt")) char = undefined;
    return { code, char, modifiers, edits: !(MOVING.has(code) && !command && !modifiers.includes("alt")) && !/^F\d/.test(code) };
  });
}

interface TabGroup {
  scope: string;
  activeId: number | null;
  shown: boolean;
  order: number[];
}

// One window and one Chromium session per workspace. Only the tab strip and
// its selection belong to a conversation. Never register a second set of
// session-wide request/permission handlers when changing conversations.
export class BrowserPane extends EventEmitter {
  private tabs = new Map<number, { view: WebContentsView; tab: BrowserTab }>();
  private groups = new Map<string, TabGroup>();
  private membership = new Map<number, TabGroup>();
  private front = this.group("home");
  get scope() { return this.front.scope; }
  private get activeId() { return this.front.activeId; }
  private get shown() { return this.front.shown; }
  private bounds: Bounds | null = null;
  private session: Session;
  private popups = 0;
  private lastPageTab = 0;
  private lastPopup = 0;
  private lastBounds: Bounds | null = null;
  /** Each conversation's tab after its chat closed (it gets it back when it opens again). */
  private lastTab = new Map<string, number>();
  /** Each tab's last screenshot: its address and how many page pixels one of its pixels is. */
  private shots = new Map<number, { url: string; scale: number; view: string; width: number; height: number }>();
  /** A sign-in you just made, waiting for your answer to the offer to save it (the password stays here). */
  private pendingSave = new Map<number, { origin: string; username: string; password: string }>();
  private formTimer?: NodeJS.Timeout;
  private forms = new Map<number, { key: string; ids: string[]; posts: string[]; busy: boolean }>();
  private usernameFirst = new Map<number, { origin: string; id: string; until: number }>();
  /** A sign-in you just sent, kept until the next page shows it worked (no sign-in form left). */
  private candidate = new Map<number, { origin: string; username: string; password: string; at: number; seq: number; page: number }>();
  /** When chats signed in to a site without asking, lately. */
  private quietSignIns = new Map<string, number[]>();
  private noticeTimers = new Map<number, NodeJS.Timeout>();
  /** For a little while after a fill: the password's forms in an address, and the site it may be posted to. */
  private fillGuards = new Map<number, { password: string; origin: string; until: number }>();
  // Pin the destination for as long as this document can submit the filled
  // form, even after the short-lived credential guard has been discarded.
  private loginPosts = new Map<number, { origin: string; posts: string[] }>();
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
    pageBridge?: string,
  ) {
    super();
    this.session = electronSession.fromPartition(`persist:browser-${workspaceId}`);
    if (pageBridge) this.session.registerPreloadScript({ type: "frame", filePath: pageBridge });
    this.session.webRequest.onBeforeRequest((request, done) => {
      const id = request.webContentsId;
      const owner = id != null ? this.owners.get(id) : undefined;
      // A model's tab keeps to the model's rules, except where you just sent it yourself.
      const controlled = request.resourceType === "mainFrame" && !!owner && !this.yoursNow(id!);
      const cancel = controlled && !this.allowedForModel(request.url);
      const unsafe = id != null && this.carriesPassword(id, request.url, request.method, request.resourceType);
      if (cancel && !unsafe) this.blockedNav.set(id!, request.url);
      done({ cancel: cancel || unsafe });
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

  private group(scope: string): TabGroup {
    let g = this.groups.get(scope);
    if (!g) {
      g = { scope, activeId: null, shown: false, order: [] };
      this.groups.set(scope, g);
    }
    return g;
  }

  private forAgent(key: string, owner: AgentOwner) {
    // No id yet: never borrow whichever chat the user happens to be reading.
    const pending = key === "percy" ? key : "starting:" + key;
    if (key !== "percy" && owner.conversationId && this.groups.has(pending)) this.adopt(pending, owner.conversationId);
    return this.group(owner.conversationId ?? pending);
  }

  belongs(id: number) { return this.membership.get(id) === this.front; }

  // The session and history never leave this workspace. Save Chromium's stack
  // in memory only. Live model leases (including pending approvals), edited
  // documents and windows that depend on their opener cannot be discarded.
  private parked = new Map<number, { tab: BrowserTab; history: Electron.RestoreOptions }>();
  private edited = new Set<number>();
  private stalled = new Set<number>();
  private touched = new Map<number, number>();
  private trimTimer?: NodeJS.Timeout;
  private trimSoon() {
    if (this.trimTimer || !this.tabs.size) return;
    this.trimTimer = setTimeout(() => {
      this.trimTimer = undefined;
      this.trim();
      this.trimSoon();
    }, 60_000);
    this.trimTimer.unref();
  }

  trim(now = Date.now()) {
    const byAge = [...this.touched].sort((a, b) => a[1] - b[1]);
    for (const [id, at] of byAge) {
      if (now - at < (this.tabs.size > MAX_TABS ? 60_000 : 10 * 60_000)) break;
      const t = this.tabs.get(id);
      if (!t || (id === this.activeId && this.shown) || this.owners.has(id) || this.awake.has(id) ||
          this.edited.has(id) || this.pendingSave.has(id) || this.candidate.has(id) || this.fillGuards.has(id) ||
          this.popupsOf.get(id)?.size || this.boxes.has(id) || this.tiedTo(id).length || this.scripted.has(id)) continue;
      const wc = t.view.webContents;
      if (wc.isDestroyed() || wc.isLoading() || wc.isCurrentlyAudible() || wc.isDevToolsOpened() || wc.mainFrame.frames.length) continue;
      const entries = wc.navigationHistory.getAllEntries();
      const index = wc.navigationHistory.getActiveIndex();
      if (!entries[index] || !entries.every((e) => isWebUrl(e.url))) continue;
      this.parked.set(id, { tab: { ...t.tab, fillOffer: null, notice: null }, history: { entries, index } });
      this.releaseView(id, t.view);
    }
  }

  private restoreTab(id: number, agent?: { key: string; owner: AgentOwner }): number {
    const asleep = this.parked.get(id);
    const group = this.membership.get(id);
    if (!asleep || !group) return id;
    const url = asleep.history.entries[asleep.history.index!]!.url;
    const next = this.open(url, { scope: group.scope, show: false, background: true, restore: asleep.history, agent });
    if (next == null) return id;
    group.order.pop();
    group.order[group.order.indexOf(id)] = next;
    if (group.activeId === id) group.activeId = next;
    for (const [chat, old] of this.lastTab) if (old === id) this.lastTab.set(chat, next);
    this.membership.delete(id);
    this.parked.delete(id);
    return next;
  }

  focus(scope: string) {
    if (scope === this.front.scope) return this.state();
    if (this.activeId != null && this.tabs.has(this.activeId)) this.touched.set(this.activeId, Date.now());
    if (!this.front.order.length) this.groups.delete(this.front.scope);
    this.front = this.group(scope);
    this.bounds = null; // Wait for this chat's own placeholder.
    if (this.shown && this.activeId != null) this.restoreTab(this.activeId);
    this.place();
    this.checkFormSoon();
    this.changed();
    this.trimSoon();
    return this.state();
  }

  /** A draft or model that received its id after opening a tab. */
  adopt(from: string, id: string) {
    const g = this.groups.get(from);
    if (!g || from === id) return;
    const target = this.group(id);
    for (const tab of g.order) {
      this.membership.set(tab, target);
      const owner = this.owners.get(tab)?.owner;
      if (owner && !owner.conversationId) owner.conversationId = id;
    }
    target.order.unshift(...g.order);
    if (g.activeId != null && (target.activeId == null || from.startsWith("new:"))) target.activeId = g.activeId;
    target.shown ||= g.shown;
    this.groups.delete(from);
    if (this.front === g) {
      this.front = target;
      this.bounds = null;
    }
    this.place();
    this.changed();
  }

  removeChat(id: string) {
    const g = this.groups.get(id);
    if (!g) return;
    // Closing the whole group must not restore a sleeping neighbour.
    g.shown = false;
    for (const tab of [...g.order]) this.close(tab);
    if (g !== this.front) this.groups.delete(id);
  }

  stateFor(scope: string) { return this.state(this.group(scope)); }

  state(g = this.front): BrowserState {
    const active = g.activeId != null ? this.tabs.get(g.activeId) : undefined;
    const h = active?.view.webContents.navigationHistory;
    return {
      scope: g.scope,
      open: g.order.length > 0,
      shown: g.shown && g.order.length > 0,
      tabs: g.order.map((id) => ({ ...(this.tabs.get(id) ?? this.parked.get(id))!.tab })),
      activeId: g.activeId,
      canGoBack: !!h?.canGoBack(),
      canGoForward: !!h?.canGoForward(),
    };
  }

  private lastSent = "";
  private changed() {
    const state = this.state();
    const signature = JSON.stringify(state);
    if (signature === this.lastSent) return;
    this.lastSent = signature;
    this.emit("state", state);
  }

  /** A new tab with this address, made the active one (unless background), and the pane shown (unless show is false). */
  open(url: string, opts: { scope?: string; show?: boolean; background?: boolean; agent?: { key: string; owner: AgentOwner }; made?: WebContents; restore?: Electron.RestoreOptions } = {}): number | null {
    // (A model may also have an empty tab: its chat's own, before it opens a page. `made`: the page itself,
    // which another one of its tabs opened, with whatever that one sends it.)
    const group = opts.agent ? this.forAgent(opts.agent.key, opts.agent.owner) : opts.scope ? this.group(opts.scope) : this.front;
    if (!(isWebUrl(url) || (opts.agent && url === "about:blank")) || (!opts.restore && group.order.length >= MAX_TABS)) return null;
    // A model's tab: its site checked before anything is made, so a refusal leaves nothing behind.
    if (opts.agent && url !== "about:blank") this.requireSite(url);
    const view = new WebContentsView({ webPreferences: { session: this.session, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: true }, ...(opts.made ? { webContents: opts.made } : {}) });
    view.setBorderRadius?.(0);
    // A size from the start: a page out of the window (collapsed to the chip, a model working in
    // it) still lays out, so it can be read and clicked.
    view.setBounds(this.offstage());
    const wc = view.webContents;
    const id = wc.id;
    const tab: BrowserTab = { id, url, title: url, loading: true, agent: null };
    this.tabs.set(id, { view, tab });
    group.order.push(id);
    this.membership.set(id, group);
    wc.ipc.on("page:edited", () => this.edited.add(id));
    this.touched.set(id, Date.now());
    this.trimSoon();
    this.guard(wc);
    if (opts.agent) {
      this.owners.set(id, { ...opts.agent, idle: null, control: new AbortController() });
    }
    wc.on("page-title-updated", (_e, title) => ((tab.title = title), this.changed()));
    wc.on("did-start-loading", () => ((tab.loading = true), this.changed()));
    wc.on("did-stop-loading", () => ((tab.loading = false), this.changed()));
    wc.on("did-navigate", (_e, u) => {
      this.loginPosts.delete(id);
      tab.url = u;
      const origin = browserOrigin(u);
      if (this.usernameFirst.get(id)?.origin !== origin) this.usernameFirst.delete(id);
      if (this.candidate.get(id)?.origin !== origin) this.candidate.delete(id);
      if (this.pendingSave.get(id)?.origin !== origin) {
        this.pendingSave.delete(id);
        tab.saveOffer = null;
      }
      // A new document: nothing a script left behind is in it, nor in a popup that could reach it.
      // (A tab that is tied to this one could still reach it: then it stays marked.)
      if (!this.tiedTo(id).length && this.scripted.delete(id)) for (const w of this.popupsOf.get(id) ?? []) if (!w.isDestroyed()) w.destroy();
      this.boxes.delete(id);
      this.changed();
    });
    wc.on("did-navigate-in-page", (_e, u) => ((tab.url = u), this.changed()));
    wc.on("did-fail-load", (_e, code, desc, u, main) => {
      if (!main || code === -3) return; // -3: replaced by another navigation
      tab.loading = false;
      tab.title = `Couldn't open ${hostOf(u)} (${desc})`;
      this.changed();
    });
    // A page can close a window it opened.
    wc.once("destroyed", () => this.tabs.has(id) && this.close(id));
    this.popUps(id, wc);
    wc.on("render-process-gone", () => {
      this.boxes.delete(id);
      tab.loading = false;
      tab.title = "This page stopped working. Reload it.";
      this.changed();
    });
    // The app's own shortcuts work while the page has the keyboard (Ctrl+Shift+B, Ctrl+K, Ctrl+N…).
    wc.on("before-input-event", (e, input) => {
      if (input.type !== "keyDown") return;
      // A model's own key presses (each noted as it's sent, by its key): neither the app's shortcuts nor yours.
      const ownKey = this.ownKeys.get(id);
      if (ownKey && ownKey.until > Date.now()) {
        const k = input.key.toLowerCase();
        const at = ownKey.keys.findIndex((names) => names.includes(k));
        if (at >= 0) {
          ownKey.keys.splice(at, 1);
          return;
        }
      }
      if ((input.control || input.meta) && APP_KEYS.has(input.key.toLowerCase())) {
        e.preventDefault();
        this.emit("shortcut", { key: input.key, control: input.control, meta: input.meta, shift: input.shift, alt: input.alt });
        return;
      }
      this.userActed(id);
      if (input.key === "Enter") this.lookForLogin(id, 1500, true);
    });
    // You clicked or typed in a model's tab: noted as yours. (A model's own presses, at a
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
    wc.on("dom-ready", () => {
      void this.gatherLogin(id, true);
      if (id === this.activeId) this.checkFormSoon();
    });
    wc.on("did-start-navigation", (e) => {
      if (e.isMainFrame) {
        this.clearForm(id);
        if (!e.isSameDocument) void this.gatherLogin(id);
      }
    });
    wc.on("did-navigate-in-page", (_e, _u, main) => {
      if (main) this.lookForLogin(id, 1200, true);
    });
    wc.on("did-stop-loading", () => {
      if (this.candidate.has(id)) this.lookForLogin(id, 800, false);
    });
    wc.audioMuted = group !== this.front;
    if (opts.restore) {
      void wc.navigationHistory.restore(opts.restore).catch(() => {});
      return id;
    }
    if (!opts.made) void wc.loadURL(url).catch(() => {});
    if (opts.show !== false) group.shown = true;
    if (!opts.background || group.activeId == null) group.activeId = id;
    if (group === this.front) {
      this.checkFormSoon();
      this.place();
      this.changed();
    }
    return id;
  }

  /** A page you asked for: in the tab it was opened in before, if that is still there, else in a new one of yours. Null: no more fit. */
  bringUp(scope: string, url: string, before?: number): number | null {
    const group = this.group(scope);
    if (before === undefined || this.membership.get(before) !== group) return this.open(url, { scope });
    group.shown = true;
    group.activeId = this.restoreTab(before);
    this.place();
    this.changed();
    return group.activeId;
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
    wc.setWindowOpenHandler(({ url, disposition, postBody }) => {
      if ((postBody && this.loginPosts.has(wc.id)) || this.carriesPassword(wc.id, url, "GET", "mainFrame")) return { action: "deny" };
      const owner = this.owners.get(wc.id);
      if (owner && !this.yoursNow(wc.id)) return this.opensForModel(wc.id, url, !!postBody);
      if (!isPageUrl(url)) return { action: "deny" };
      // A real popup (a sign-in window that reports back to the page): a small window of its
      // own, same profile, nothing of the app; a few at most.
      const now = Date.now();
      // Never from a page a script ran in: a popup holds on to it (its opener) through a reload.
      if (disposition === "new-window" && !this.scripted.has(wc.id) && this.popups < MAX_POPUPS && now - this.lastPopup > 1000) {
        this.popups++;
        this.lastPopup = now;
        return { action: "allow", overrideBrowserWindowOptions: { width: 520, height: 680, autoHideMenuBar: true, parent: this.win() ?? undefined, webPreferences: { session: this.session, sandbox: true, contextIsolation: true, nodeIntegration: false } } };
      }
      // Anything else: a tab here, opened behind (a page can't force the browser open); at most
      // one a second from a page, and a cap on tabs.
      if (isWebUrl(url) && now - this.lastPageTab > 1000) {
        this.lastPageTab = now;
        const opener = wc.id;
        setImmediate(() => {
          const source = this.membership.get(opener);
          if (source) this.open(url, { scope: source.scope, show: false, background: true });
        });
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
      child.webContents.ipc.on("page:prompt", (e) => (e.returnValue = null));
      this.guardNavigation(child.webContents);
      const mine = this.popupsOf.get(wc.id) ?? new Set<BrowserWindow>();
      mine.add(child);
      this.popupsOf.set(wc.id, mine);
      if (!this.belongs(wc.id)) child.hide();
      child.once("closed", () => {
        this.popups = Math.max(0, this.popups - 1);
        mine.delete(child);
      });
    });
    this.guardNavigation(wc);
  }

  /** Each key's tab at work, when it has more than one. */
  private current = new Map<string, number>();
  /** When a model last pressed something in a tab: the one new tab that may come of it is its own. */
  private pressedAt = new Map<number, number>();
  /**
   * A page in a model's tab wants a new one. If a press of the model's led to it, that is a tab of its
   * own, with the same rules, and the one it works in from then on. It is the very window the page asked
   * for (what it sends there goes along, and one opened empty can be filled in later). Anything that
   * doesn't open is said to the model: a press never just comes to nothing.
   */
  private opensForModel(from: number, url: string, sends: boolean): Electron.WindowOpenHandlerResponse {
    const no = { action: "deny" } as const;
    const o = this.owners.get(from)!;
    const at = url && url !== "about:blank" ? this.redact(from, url).slice(0, 300) : "an empty page";
    if (Date.now() - (this.pressedAt.get(from) ?? 0) > PRESS_MS) {
      this.say(from, `The page tried to open a new tab by itself (${at}). Only one that follows from a press of yours opens, so it was blocked.`);
      return no;
    }
    this.pressedAt.delete(from);
    if (url && url !== "about:blank" && !isWebUrl(url)) {
      this.say(from, `The page tried to open ${at} in a new tab, which isn't a web page, so it was blocked.`);
      return no;
    }
    if (!this.allowedForModel(url || "about:blank")) return void this.blockedNav.set(from, url), no;
    const { key } = o;
    const mine = this.ownTabs(key, o.owner);
    // Too many: the oldest it isn't in goes, but never one you have been in yourself.
    const oldest = mine.length >= (o.owner.tabs ?? OWN_TABS) ? mine.find((id) => id !== from && !this.lastInput.has(id) && !this.edited.has(id) && !this.stalled.has(id)) : undefined;
    if (this.membership.get(from)!.order.length >= MAX_TABS || (oldest === undefined && mine.length >= (o.owner.tabs ?? OWN_TABS))) {
      this.say(from, `The page tried to open a new tab (${at}), but there are too many open, so it was blocked. Ask the user to close some.`);
      return no;
    }
    const opened = (id: number) => {
      const guard = this.fillGuards.get(from);
      if (guard) this.fillGuards.set(id, guard);
      this.current.set(key, id);
      this.say(from, `That opened a new tab: tabId ${id} (${at}). The page it was opened from is still there, in tabId ${from}.`);
      this.wake(id);
      this.agentState(id, "idle");
      if (oldest !== undefined) setImmediate(() => this.tabs.has(oldest) && this.close(oldest));
    };
    // In front only where you were looking at the one it came from.
    const parent = this.membership.get(from)!;
    const how = { show: false, background: !!o.owner.quiet || parent.activeId !== from, agent: { key, owner: o.owner } };
    // A page a script ran in must not hold on to another: that one is opened afresh, by its address.
    if (this.scripted.has(from)) {
      if (sends || !isWebUrl(url)) {
        this.say(from, `The page tried to open a new tab (${at}), which isn't possible after a script has run in it, so it was blocked. Load the page again and press it once more.`);
        return no;
      }
      setImmediate(() => {
        const id = this.owners.get(from)?.key === key ? this.open(url, how) : null;
        if (id != null) opened(id);
      });
      return no;
    }
    return {
      action: "allow",
      outlivesOpener: true,
      createWindow: (options) => {
        const made = (options as { webContents?: WebContents }).webContents;
        const id = this.open(isWebUrl(url) ? url : "about:blank", { ...how, ...(made ? { made } : {}) })!;
        this.tied.set(id, from);
        opened(id);
        return this.tabs.get(id)!.view.webContents;
      },
    };
  }
  /** Which tab each was opened by: those two can reach each other. */
  private tied = new Map<number, number>();
  /** The tabs a tab can be reached from, through those that opened each other. */
  private tiedTo(id: number): number[] {
    const all = new Set([id]);
    for (let n = 0; n !== all.size; ) {
      n = all.size;
      for (const [a, b] of this.tied) if (all.has(a) || all.has(b)) all.add(a).add(b);
    }
    return [...all].filter((x) => x !== id && this.tabs.has(x));
  }
  /** What a model is told with its next answer, by tab. */
  private said = new Map<number, string[]>();
  private say(id: number, text: string) {
    this.said.set(id, [...(this.said.get(id) ?? []), text].slice(-4));
  }
  /** What there is to say about a tab, once. */
  takeSaid(id: number): string {
    const all = this.said.get(id) ?? [];
    this.said.delete(id);
    return all.join(" ");
  }

  // ------------------------------------------------------------ a page's pop-up boxes

  /** The last question a page asked in a box of its own (prompt), by tab, and the page it was on. */
  private question = new Map<number, { text: string; url: string }>();
  /** A model's answer to it, for the press it was approved with. */
  private reply = new Map<number, { question: string; text: string; until: number }>();
  /** The box a page is showing you now (confirm, alert): until you answer, the page does nothing else. */
  private boxes = new Map<number, string>();
  private popUps(id: number, wc: WebContents) {
    wc.ipc.on("page:prompt", (e, message: unknown, preset: unknown) => {
      e.returnValue = this.prompted(id, String(message ?? "").slice(0, 2000), String(preset ?? "").slice(0, 2000));
    });
    wc.ipc.on("page:box", (_e, open: unknown, message: unknown) => {
      if (open === true) this.boxes.set(id, String(message ?? "").slice(0, 500));
      else this.boxes.delete(id);
    });
  }
  private prompted(id: number, text: string, preset: string): string | null {
    const asked = `“${text.replace(/\s+/g, " ").trim().slice(0, 300)}”`;
    if (!this.owners.has(id) || this.yoursNow(id)) {
      this.notify(id, `This page asked ${asked} in a pop-up box. Pigeon can't show those yet, so it was cancelled.`);
      return null;
    }
    const reply = this.reply.get(id);
    this.reply.delete(id);
    // Only the very question it was given for.
    if (reply && reply.until > Date.now() && reply.question === text) {
      this.say(id, `The page asked ${asked} and was given your answer.`);
      return reply.text;
    }
    this.question.set(id, { text, url: this.tabs.get(id)?.view.webContents.getURL() ?? "" });
    this.say(id, `The page asked for text in a pop-up box: ${asked}${preset ? ` (it suggests “${preset.slice(0, 200)}”)` : ""}. The box can't be shown here, so it was cancelled, as pressing Cancel would. To answer it, do the same press again and give your answer with it (prompt_answer).`);
    return null;
  }
  /** The question a page in this tab asked, if it is still the page it was asked on. */
  private questionOn(id: number): string | null {
    const q = this.question.get(id);
    return q && q.url === this.tabs.get(id)?.view.webContents.getURL() ? q.text : null;
  }
  /** The question an answer would be given to (null: none was asked on this page). */
  agentQuestion(key: string, owner: AgentOwner): string | null {
    const id = this.ownTab(key, owner);
    return id == null ? null : this.questionOn(id);
  }
  private boxNote(id: number): string {
    const text = this.boxes.get(id);
    return text === undefined ? "" : `The page is showing the user a box: “${text.replace(/\s+/g, " ").trim().slice(0, 300)}”. It waits for them to answer it on their screen, and does nothing else until then. Tell them.`;
  }

  private ownTabs(key: string, owner?: AgentOwner): number[] {
    const group = owner && this.forAgent(key, owner);
    return [...this.owners].filter(([id, o]) => o.key === key && (!group || this.membership.get(id) === group)).map(([id]) => id);
  }
  /** Every tab a key has, and which it works in. */
  agentTabs(key: string, owner: AgentOwner) {
    const now = this.ownTab(key, owner);
    return this.ownTabs(key, owner).map((id) => ({ ...this.tabInfo(id), current: id === now }));
  }
  /** Works in another of its own tabs from now on, or closes one (never the last). */
  agentTurnTo(key: string, owner: AgentOwner, id: number, shut: boolean) {
    if (owner.signal.aborted) throw new AgentRefused("This browser request was cancelled.");
    const mine = this.ownTabs(key, owner);
    if (!mine.includes(id)) throw new AgentRefused("That is none of your own tabs.");
    if (!shut) return void this.current.set(key, id);
    if (mine.length === 1) throw new AgentRefused("It is your only tab: it stays.");
    this.close(id);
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
    if (!this.belongs(id)) return;
    this.front.activeId = this.restoreTab(id);
    this.touched.set(this.front.activeId, Date.now());
    this.checkFormSoon();
    this.place();
    this.changed();
  }

  close(id: number) {
    const group = this.membership.get(id);
    if (!group) return;
    this.membership.delete(id);
    group.order = group.order.filter((x) => x !== id);
    if (group.activeId === id) group.activeId = group.order.at(-1) ?? null;
    if (!group.order.length) group.shown = false;
    if (group === this.front && group.activeId != null && group.shown && this.parked.has(group.activeId)) this.restoreTab(group.activeId);
    if (this.parked.delete(id)) {
      this.forgetTab(id);
      this.changed();
      return;
    }
    const t = this.tabs.get(id);
    if (!t) return;
    this.releaseView(id, t.view);
    this.forgetTab(id);
    this.checkFormSoon();
    this.place();
    this.changed();
  }

  private releaseView(id: number, view: WebContentsView) {
    this.stalled.delete(id);
    this.edited.delete(id);
    this.touched.delete(id);
    this.putDown(id);
    const win = this.win();
    if (win?.contentView.children.includes(view)) win.contentView.removeChildView(view);
    // (Off the list before anything looks through it: a page that closed itself has nothing left to place.)
    this.tabs.delete(id);
    this.sleep(id);
    // (A page that closed itself is gone already.)
    if (view.webContents && !view.webContents.isDestroyed()) view.webContents.close();
    this.tied.delete(id);
    for (const [a, b] of this.tied) if (b === id) this.tied.delete(a);
    for (const m of [this.said, this.question, this.reply, this.boxes]) m.delete(id);
    this.scripted.delete(id);
    for (const child of this.popupsOf.get(id) ?? []) if (!child.isDestroyed()) child.destroy();
    this.popupsOf.delete(id);
    this.pressedAt.delete(id);
    const o = this.owners.get(id);
    if (o && this.current.get(o.key) === id) this.current.delete(o.key);
    o?.control.abort();
    if (o?.idle) clearTimeout(o.idle);
    this.owners.delete(id);
    this.shots.delete(id);
    this.ownKeys.delete(id);
    this.ownPresses.delete(id);
    this.blockedNav.delete(id);
    this.youActed.delete(id);
    this.lastInput.delete(id);
    this.pendingSave.delete(id);
    this.forms.delete(id);
    this.usernameFirst.delete(id);
    this.candidate.delete(id);
    this.fillGuards.delete(id);
    this.loginPosts.delete(id);
    clearTimeout(this.noticeTimers.get(id));
    this.noticeTimers.delete(id);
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

  /** You used the address bar, Back, Forward or Reload: where you send the tab goes, model's tab or not. */
  private manualControl() {
    if (this.activeId == null) return;
    this.yours(this.activeId, 10_000);
  }

  /**
   * What you set off in a tab yourself isn't held to a model's rules: a page you open, or one a
   * click of yours leads to (and its redirects). Only until the model acts there again, and only
   * a moment (10 s after the address bar, Back or Reload; 3 s after a click or a key).
   */
  private youActed = new Map<number, { at: number; span: number }>();
  /** When you last clicked or typed in a tab (a model's next step waits while you're busy there). */
  private lastInput = new Map<number, number>();
  private yours(id: number, span: number) {
    this.youActed.set(id, { at: Date.now(), span });
    this.lastInput.set(id, Date.now());
    // A tab no chat owns any more is yours: no chat takes it back later.
    if (!this.owners.has(id)) this.forgetTab(id);
  }
  private yoursNow(id: number) {
    const y = this.youActed.get(id);
    return !!y && Date.now() - y.at < y.span;
  }

  /** Before a model's step in its tab: while you're clicking or typing there, it waits (1.5 s quiet, at most 10 s). */
  async yourTurn(key: string, owner: AgentOwner) {
    const id = this.ownTab(key, owner);
    if (id == null) return;
    const until = Date.now() + 10_000;
    while (Date.now() < until && Date.now() - (this.lastInput.get(id) ?? 0) < 1500 && !owner.signal.aborted) await this.pause(200);
  }

  private active(): WebContents | null {
    return this.activeId != null ? (this.tabs.get(this.activeId)?.view.webContents ?? null) : null;
  }

  /** Beside the chat, or collapsed to the chip. */
  setShown(shown: boolean) {
    if (this.shown === shown || !this.front.order.length) return;
    if (!shown && this.activeId != null) this.touched.set(this.activeId, Date.now());
    this.front.shown = shown;
    if (shown && this.activeId != null) this.restoreTab(this.activeId);
    this.checkFormSoon();
    this.place();
    this.changed();
  }

  /** Where the window's placeholder is (CSS px); null: nowhere to show it right now. */
  setBounds(b: Bounds | null) {
    const old = this.bounds;
    this.bounds = b && b.width > 0 && b.height > 0 ? b : null;
    if (this.bounds) this.lastBounds = this.bounds;
    // Resizing a visible page does not change any other tab or its audio.
    if (old && this.bounds && this.activeId != null) {
      const win = this.win();
      const view = this.tabs.get(this.activeId)?.view;
      if (win && view && win.contentView.children.includes(view)) {
        this.fit(view, this.bounds, win.webContents.getZoomFactor());
        return;
      }
    }
    this.place();
  }

  private fit(view: WebContentsView, b: Bounds, zoom: number) {
    const x = Math.round(b.x * zoom), y = Math.round(b.y * zoom);
    view.setBounds({ x, y, width: Math.round((b.x + b.width) * zoom) - x, height: Math.round((b.y + b.height) * zoom) - y });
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
    for (const id of this.awake.keys()) this.putDown(id);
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
    for (const [id, { view }] of this.tabs) view.webContents.audioMuted = away || !this.belongs(id);
    for (const [id, children] of this.popupsOf) for (const child of children) {
      if (child.isDestroyed()) continue;
      if (!this.belongs(id) && child.isVisible()) child.hide();
      else if (this.belongs(id) && !away && !child.isVisible()) child.showInactive();
    }
    for (const [id, { view }] of this.tabs) {
      // (In a hidden window nothing is drawn: a tab a model works in is better off out of it.)
      const on = id === this.activeId && this.shown && !!this.bounds && !(this.awake.has(id) && !win.isVisible());
      if (on) {
        this.putDown(id);
        const joining = !win.contentView.children.includes(view);
        this.fit(view, this.bounds!, zoom);
        if (joining) {
          win.contentView.addChildView(view);
          view.setVisible(true);
        }
        // A page out of sight a while can have let its last picture go: drawn again as it comes back
        // (otherwise it shows white until something on it changes).
        if (joining || redraw) view.webContents.invalidate();
      } else {
        if (win.contentView.children.includes(view)) {
          view.setVisible(false);
          win.contentView.removeChildView(view);
        }
        if (this.awake.has(id)) this.putUp(id);
      }
    }
  }

  // ------------------------------------------------------------ a model using the browser

  /** Which tab is whose (a chat's key). */
  private owners = new Map<number, { key: string; owner: AgentOwner; idle: NodeJS.Timeout | null; control: AbortController }>();
  private ownTab(key: string, owner?: AgentOwner): number | null {
    const group = owner && this.forAgent(key, owner);
    const current = this.current.get(key);
    const matches = (id: number) => !group || this.membership.get(id) === group;
    if (current != null && matches(current) && this.tabs.has(current) && this.owners.get(current)?.key === key) return current;
    let found: number | null = null;
    for (const [id, o] of this.owners) if (o.key === key && matches(id) && this.tabs.has(id)) found = id;
    // The same conversation in a new session (resumed, the app restarted): its old tab again,
    // if no one else has it.
    const before = owner?.conversationId ? this.lastTab.get(owner.conversationId) : undefined;
    if (found == null && owner && before != null && this.membership.get(before) === group && !this.owners.has(before)) {
      found = this.restoreTab(before, { key, owner });
      this.forgetTab(found);
      this.owners.set(found, { key, owner, idle: null, control: new AbortController() });
    }
    return found;
  }

  private agentState(id: number, state: TabAgent["state"], action: string | null = null) {
    const t = this.tabs.get(id), o = this.owners.get(id);
    if (!t || !o) return;
    t.tab.agent = { company: OPENAI.test(o.owner.model) ? "OpenAI" : "Anthropic", model: o.owner.model, conversationId: o.owner.conversationId, state, action, ...(o.owner.name ? { name: o.owner.name } : {}) };
    if (o.idle) clearTimeout(o.idle);
    o.idle = state === "working" ? setTimeout(() => this.agentState(id, "idle"), IDLE_AFTER_MS) : null;
    this.changed();
  }

  /** The chat's tab and control signal for the current action. */
  private usable(key: string, owner: AgentOwner) {
    if (owner.signal.aborted) throw new AgentRefused("This browser request was cancelled.");
    const id = this.ownTab(key, owner);
    this.modeNow(key, owner);
    if (id == null) throw new AgentRefused(NO_TAB);
    if (this.stalled.has(id)) throw new AgentRefused("This tab stopped answering. Open an address to continue in a fresh tab.");
    const o = this.owners.get(id)!;
    o.owner = owner;
    // The model acts here again: what you set off yourself no longer leaves its rules aside.
    this.youActed.delete(id);
    const signal = AbortSignal.any([owner.signal, o.control.signal]);
    this.stillUsable(key, id, signal);
    // (While it shows a box, nothing on the page answers: not even a look at it.)
    const box = this.boxNote(id);
    if (box) throw new AgentRefused(box);
    this.wake(id);
    return { id, wc: this.tabs.get(id)!.view.webContents, signal };
  }

  private requireSite(url: string) {
    const preferences = this.preferences();
    if (!preferences.enabled) throw new AgentRefused("Browser access is disabled for this workspace.");
    if (browserSiteAccess(preferences, url) === "block") throw new AgentRefused("This address is blocked for models in this workspace. Ask the user to open it themselves.");
  }

  // A personal tab only. Neither a model nor a window it controls may watch
  // the form. Rechecked after Hello and again in the document before filling.
  private personalOrigin(id: number) {
    const t = this.tabs.get(id);
    if (!t || id !== this.activeId || !this.shown || this.owners.has(id) || this.scripted.has(id) ||
        this.tiedTo(id).length || this.boxes.has(id) || t.tab.saveOffer || t.view.webContents.isDestroyed()) return null;
    return browserOrigin(t.view.webContents.getURL());
  }

  private clearForm(id: number) {
    this.forms.delete(id);
    const tab = this.tabs.get(id)?.tab;
    if (tab?.fillOffer) {
      tab.fillOffer = null;
      this.changed();
    }
  }

  // The active page may build or replace its form well after load (including
  // username then password at the same address). Never poll a background tab.
  private checkFormSoon(delay = 200) {
    clearTimeout(this.formTimer);
    if (!this.shown || this.activeId === null) return;
    const id = this.activeId;
    const timer = this.formTimer = setTimeout(async () => {
      try {
        await this.checkForm(id);
      } catch {
        this.clearForm(id);
      } finally {
        if (timer === this.formTimer) this.checkFormSoon(1500);
      }
    }, delay);
    timer.unref();
  }

  private async checkForm(id: number) {
    const origin = this.personalOrigin(id);
    const t = this.tabs.get(id);
    if (!origin || !t) return this.clearForm(id);
    const wc = t.view.webContents;
    if (wc.isLoadingMainFrame() || this.forms.get(id)?.busy) return;
    const form: LoginForm | null = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: manualLogin(origin) }]);
    if (origin !== this.personalOrigin(id) || this.forms.get(id)?.busy) return;
    if (!form || !allowedLoginPosts(origin, form.posts)) {
      if (t.tab.fillOffer) this.clearForm(id);
      return;
    }
    if (this.forms.get(id)?.key === form.key) return;
    const vault = this.vault();
    const accounts = vault?.available ? vault.forOrigin(origin).filter((l) => l.username || form.step === "password") : [];
    const first = this.usernameFirst.get(id);
    if (form.step === "password" && first?.origin === origin && first.until > Date.now())
      accounts.sort((a, b) => Number(b.id === first.id) - Number(a.id === first.id));
    this.forms.set(id, { key: form.key, posts: form.posts, ids: accounts.map((l) => l.id), busy: false });
    t.tab.fillOffer = accounts.length ? { key: form.key, origin, step: form.step, usernames: accounts.map((l) => l.username) } : null;
    this.changed();
  }

  async chooseLogin(id: number, key: string, index: number | null): Promise<{ ok: boolean; err?: string }> {
    const t = this.tabs.get(id);
    const form = this.forms.get(id);
    const offer = t?.tab.fillOffer;
    const changed = { ok: false, err: "The sign-in form changed. Choose the login again." };
    if (!t || !form || !offer || form.busy || form.key !== key || offer.key !== key || this.personalOrigin(id) !== offer.origin) return changed;
    if (index === null) {
      t.tab.fillOffer = null;
      this.changed();
      return { ok: true };
    }
    const login = form.ids[index];
    const vault = this.vault();
    if (!login || !vault?.available) return changed;
    form.busy = true;
    this.forgetTab(id);
    const wc = t.view.webContents;
    const { origin, step } = offer;
    const username = offer.usernames[index];
    const hello = process.platform === "win32" && this.preferences().helloFirst;
    try {
      const password = await vault.forForm(login, origin, username, step === "password", hello);
      if (this.forms.get(id) !== form || this.personalOrigin(id) !== origin || wc.isLoadingMainFrame() ||
          (process.platform === "win32" && this.preferences().helloFirst !== hello)) return changed;
      if (password) this.guardFill(id, origin, password, form.posts);
      else if (form.posts.length) this.loginPosts.set(id, { origin, posts: form.posts });
      const result = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: manualLogin(origin, { key, username, password }) }]);
      if (result !== step || this.forms.get(id) !== form) return changed;
      if (step === "username") this.usernameFirst.set(id, { id: login, origin, until: Date.now() + 120_000 });
      else {
        this.usernameFirst.delete(id);
        try { vault.markUsed(login); } catch {}
      }
      t.tab.fillOffer = null;
      this.changed();
      return { ok: true };
    } catch (e) {
      // Neither script errors nor the source of the isolated script may leave here.
      return { ok: false, err: e instanceof VaultLocked ? e.message : "The saved login couldn’t be filled." };
    } finally {
      form.busy = false;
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
  private async gatherLogin(id: number, watch = false) {
    const t = this.tabs.get(id);
    if (!t || !this.preferences().savePasswords) return;
    const url = t.view.webContents.getURL();
    const got = (await t.view.webContents.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: watch ? WATCH_LOGIN : TAKE_LOGIN }]).catch(() => null)) as {
      origin?: unknown; username?: unknown; password?: unknown; seq?: unknown; page?: unknown;
    } | null;
    if (!got || typeof got.password !== "string" || !got.password || got.password.length > 1000) return;
    if (typeof got.page !== "number" || typeof got.seq !== "number") return;
    const origin = browserOrigin(got.origin);
    if (!origin || origin !== browserOrigin(url) || this.tabs.get(id) !== t || origin !== browserOrigin(t.view.webContents.getURL()) || !this.preferences().savePasswords) return;
    if (watch) void this.gatherLogin(id, true);
    const at = Date.now();
    this.candidate.set(id, { origin, username: typeof got.username === "string" ? got.username.slice(0, 200) : "", password: got.password, at, seq: got.seq, page: got.page });
    // Slow sign-ins can leave the form in place well past the first few checks.
    // Stop on replacement, success or expiry. The timer holds no credentials.
    const retry = async () => {
      if (this.candidate.get(id)?.at !== at) return;
      await this.offerIfSignedIn(id);
      if (this.candidate.get(id)?.at === at) setTimeout(retry, 3000).unref();
    };
    setTimeout(retry, 3000).unref();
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
    if (Date.now() - c.at >= 60_000 || !this.preferences().savePasswords) return void this.candidate.delete(id);
    const wc = t.view.webContents;
    if (wc.isLoading()) return;
    if (browserOrigin(wc.getURL()) !== c.origin) return;
    const now = (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: HAS_LOGIN_FORM }]).catch(() => null)) as { form?: unknown; seq?: unknown; page?: unknown } | null;
    if (!now || this.candidate.get(id) !== c || this.tabs.get(id) !== t || wc.isLoading() || browserOrigin(wc.getURL()) !== c.origin || !this.preferences().savePasswords) return;
    // Changing the address with pushState doesn't reset the document's counter.
    // Any new attempt or correction on a later document also supersedes this one.
    if (typeof now.page !== "number" || typeof now.seq !== "number") return;
    if (now.seq > (now.page === c.page ? c.seq : 0)) {
      this.candidate.delete(id);
      return void (await this.gatherLogin(id));
    }
    // The sign-in form is still there: it didn't work (yet). Given up on after a while, never offered.
    if (now.form !== false) return;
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
    if (!t || browserOrigin(t.view.webContents.getURL()) !== pending.origin || !this.preferences().savePasswords) return { ok: false, err: "This sign-in is no longer available." };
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
   * password, nor which one was used. Where you let chats sign in without asking (Settings >
   * Passwords & keys, for that sign-in), neither asks; all the rest is the same.
   */
  async agentSignIn(key: string, owner: AgentOwner) {
    const { id, wc, signal } = this.usable(key, owner);
    this.requireReadable(wc);
    if (this.modeNow(key, owner) === "plan") throw new AgentRefused(PLAN_REFUSAL);
    const prefs = this.preferences();
    if (!prefs.signInForModels) throw new AgentRefused("Signing in for models is off in this workspace's browser settings. Ask the user to sign in in the browser beside the chat.");
    const origin = browserOrigin(wc.getURL());
    const host = origin ? hostOf(origin) : "this site";
    const vault = this.vault();
    let logins: ReturnType<Vault["forOrigin"]>;
    let lock: "hello" | "os" | null = null;
    try {
      logins = origin && vault?.available ? vault.forOrigin(origin) : [];
      lock = vault?.lock() ?? null;
    } catch {
      throw new AgentRefused("The saved passwords couldn't be opened. Ask the user to sign in.");
    }
    // The last used; below, one it may use without asking comes first.
    let login = logins.find((l) => l.quiet) ?? logins[0];
    if (!login || !origin) throw new AgentRefused(`There's no saved password for ${host}. Ask the user to sign in in the browser beside the chat; the app then offers to save it for next time.`);
    await this.freshAfterScript(id, wc, "signing in");
    // No credentials leave the main process until the document and every
    // possible submitter have been checked. The handle pins them across Hello.
    const form: LoginForm | string = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: FILL_LOGIN(origin) }]).catch(() => "error");
    if (form === "no-form") throw new AgentRefused("There's no sign-in form on this page. Open the site's sign-in page first.");
    if (!form || typeof form === "string" || !allowedLoginPosts(origin, form.posts) || form.posts.some(url => !this.allowedForModel(url)))
      throw new AgentRefused("This sign-in form could send the password somewhere other than a verified HTTPS address on this site. The app didn't fill it in.");
    this.stillUsable(key, id, signal);
    const who = OPENAI.test(owner.model) ? "Codex" : "Claude";
    // Without Windows Hello locking them (or with "Ask for Windows Hello first" off), the chat's approval card asks.
    // The app's own card always comes first and names the site and the model: Windows Hello's prompt
    // can't say either, and one that comes without this card isn't the app's.
    // Always asks, on every setting (Auto and "act on any site" included), but for a sign-in you
    // let chats use without asking.
    const mayQuiet = this.quietAllowed(origin);
    let quiet: string | null = null;
    if (mayQuiet)
      for (const l of logins.filter((x) => x.quiet)) {
        quiet = await vault!.openQuietly(l.id, origin).catch(() => null);
        if (quiet !== null) {
          login = l;
          break;
        }
      }
    // Pigeon started again since you let chats sign in without asking: the card names every site it opens again.
    const again = quiet === null && lock === "hello" && mayQuiet && login.quiet ? namedOnce(vault!.quietWaiting(), origin, login.username) : [];
    if (quiet === null) {
      // (The page's address comes last and short: a long one would push the names out of sight.)
      const page = `${origin}${new URL(wc.getURL()).pathname}`;
      const lines = [...(login.username ? [`Username: ${oneLine(login.username)}`] : []), ...(lock === "hello" ? ["Windows Hello asks next."] : [])];
      if (again.length) lines.push("", "After that, and until Pigeon restarts, chats sign in here without asking:", ...again.map((a) => `${hostOf(a.origin)}${a.username ? ` (${oneLine(a.username)})` : ""}`));
      if (lines.length) lines.push("");
      lines.push(page.length > 120 ? `${page.slice(0, 119)}…` : page);
      await this.approve(key, owner, signal, { title: `Sign in to ${host} with your saved password?`, body: lines.join("\n"), why: "Signing in with a saved password always asks. The model never sees the password." });
    }
    this.stillUsable(key, id, signal);
    let password: string;
    if (quiet !== null) password = quiet;
    else {
      this.agentWaiting(key, true);
      try {
        password = await vault!.reveal(login.id, `Sign in to ${host} for ${who}`, again);
      } catch (e) {
        throw new AgentRefused(e instanceof VaultLocked ? `${e.message} The app didn't sign in.` : "The saved password couldn't be opened. Ask the user to sign in.");
      } finally {
        this.agentWaiting(key, false);
      }
    }
    this.stillUsable(key, id, signal);
    this.requireReadable(wc);
    if (browserOrigin(wc.getURL()) !== origin) throw new AgentRefused("The page moved to another site before the app signed in, so it didn't.");
    // A script that ran while you were asked: the page is loaded afresh, the password not filled.
    if (this.scripted.has(id)) {
      password = "";
      await this.freshAfterScript(id, wc, "signing in");
    }
    // Turned off, or removed, in the meantime.
    if (quiet !== null && (await vault!.openQuietly(login.id, origin).catch(() => null)) === null) throw new AgentRefused("The user just stopped chats from signing in here without asking, so the app didn't. Try again to ask them.");
    this.stillUsable(key, id, signal);
    if (!this.preferences().signInForModels || this.modeNow(key, owner) === "plan" ||
        this.scripted.has(id) || browserOrigin(wc.getURL()) !== origin)
      throw new AgentRefused("The page or sign-in permissions changed. The app didn't fill the form.");
    this.blockedNav.delete(id);
    if (form.posts.some(url => !this.allowedForModel(url))) throw new AgentRefused("The sign-in destination is blocked for models.");
    this.guardFill(id, origin, password, form.posts);
    if (quiet !== null) {
      this.quietSignIns.set(origin, [...(this.quietSignIns.get(origin) ?? []), Date.now()].slice(-QUIET_SIGN_INS));
      log("browser", `signed in to ${host} for ${who} without asking, as you set`);
    }
    const r = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: FILL_LOGIN(origin, {
      key: form.key, username: login.username, password: form.step === "password" ? password : null,
    }) }]).catch(() => "error");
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
      // (For the chat's own line about it.)
      ...(r === "ok" ? { site: host } : {}),
      signedIn: r === "username" ? "The app entered the saved username. Press the site's Next (or Continue) button, then call browser_sign_in again on the password page." : "The app signed in with the user's saved password (you never see it). Read the page to check.",
    };
  }

  /** A model trying over and over (a password the site no longer takes) comes back to asking, before the site locks you out. */
  private quietAllowed(origin: string): boolean {
    const lately = (this.quietSignIns.get(origin) ?? []).filter((at) => Date.now() - at < 10 * 60_000);
    return lately.length < QUIET_SIGN_INS;
  }

  /** For ten seconds after a fill, requests from this tab can't carry the password in their address, nor post it elsewhere. */
  private guardFill(id: number, origin: string, password: string, posts: string[]) {
    this.loginPosts.set(id, { origin, posts });
    const guard = { password, origin, until: Date.now() + 10_000 };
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

  private carriesPassword(id: number, url: string, method: string, resource: string): boolean {
    const g = this.fillGuards.get(id);
    const live = this.loginPosts.get(id);
    const recent = g && g.until >= Date.now();
    if (g && (recent || live) && BrowserPane.carries(url, g.password)) return true;
    if (method.toUpperCase() !== "POST") return false;
    // The exception is only for the checked top-level POST. Never extend it
    // to a fetch, frame, popup, redirect to another URL or subsequent page.
    if (live && resource === "mainFrame" && live.posts.length)
      return !live.posts.includes(url.split("#")[0]) || !allowedLoginPosts(live.origin, live.posts);
    const origin = live?.origin ?? (recent ? g.origin : null);
    return !!origin && browserOrigin(url) !== origin;
  }

  /** Presses a model sends with real input (a canvas, a drag), so they aren't taken for yours. */
  private ownPresses = new Map<number, { count: number; until: number }>();
  private press(id: number, wc: WebContents, event: Electron.MouseInputEvent) {
    this.youActed.delete(id);
    this.pressedAt.set(id, Date.now());
    const own = this.ownPresses.get(id);
    this.ownPresses.set(id, { count: (own && own.until > Date.now() ? own.count : 0) + 1, until: Date.now() + 500 });
    wc.sendInputEvent(event);
  }

  /** You clicked or typed in a model's tab: you share it (nothing to hand back); where you send it is yours. */
  private userActed(id: number) {
    this.yours(id, 3000);
  }

  /** What a model's action ended on, and a page load that was stopped because it wasn't allowed there. */
  private result(id: number, wc: WebContents) {
    const blocked = this.blockedNav.get(id);
    this.blockedNav.delete(id);
    const note = [this.takeSaid(id), this.boxNote(id)].filter(Boolean).join(" ");
    return { url: this.redact(id, wc.getURL()), title: this.redact(id, wc.getTitle()), ...(blocked ? { stopped: `The page tried to go to ${this.redact(id, blocked)}, which is blocked for models in this workspace, so it stayed here.` } : {}), ...(note ? { note } : {}) };
  }

  /** An address or title as a model may see it: a password just filled in never in it (a stopped request's address can still show). */
  private redact(id: number, text: string): string {
    const g = this.fillGuards.get(id);
    if (!g || !BrowserPane.carries(text, g.password)) return text;
    return "(hidden: it held a password)";
  }

  /** Whether the model's tab may load (and read) this page: anything but a blocked site (or an empty tab). */
  private allowedForModel(url: string): boolean {
    const preferences = this.preferences();
    if (!preferences.enabled) return false;
    if (url === "about:blank") return true;
    return browserSiteAccess(preferences, url) !== "block";
  }

  private requireReadable(wc: WebContents) {
    if (!this.preferences().enabled) throw new AgentRefused("Browser access is disabled for this workspace.");
    if (!this.allowedForModel(wc.getURL())) throw new AgentRefused("This site is blocked for models in this workspace. Ask the user to open it themselves.");
  }

  /** The plan approved in each chat (acceptEdits: its domains act without asking), until the chat's mode changes. */
  private plans = new Map<string, Set<string>>();
  private seenMode = new Map<string, BrowserMode>();
  private modeNow(key: string, owner: AgentOwner): BrowserMode {
    const mode = modeOf(owner);
    if (this.seenMode.get(key) !== mode) {
      this.plans.delete(key);
      this.seenMode.set(key, mode);
    }
    return mode;
  }

  /**
   * Before an action (a click, typing, a key, opening a page): refused on a blocked site and in
   * Plan mode, and otherwise asked for as the chat's mode says. Ask first: always. A plan
   * (acceptEdits): not on the plan's domains once you approved it. Auto: only before paying,
   * buying or deleting. An allowed site never asks; with no restrictions nothing does. Uploads
   * (`kind`) ask in every mode unless there are no restrictions; scripts too, except on Auto.
   */
  private async gate(key: string, owner: AgentOwner, signal: AbortSignal, request: BrowserApproval, at: { url: string; label?: string; destination?: string; kind?: "act" | "script" | "upload" | "frame" }) {
    const prefs = this.preferences();
    if (at.url !== "about:blank") this.requireSite(at.url);
    if (at.destination) this.requireSite(at.destination);
    if (this.modeNow(key, owner) === "plan") throw new AgentRefused(PLAN_REFUSAL);
    if (prefs.noRestrictions) return;
    const mode = this.modeNow(key, owner);
    // A script on Auto runs as clicks and typing do (its own checks, sign-in and payment pages,
    // saved passwords, have already refused what never runs); the other modes show its code first.
    if (at.kind === "script" && mode === "auto") return;
    if ((at.kind ?? "act") === "act") {
      if (at.url !== "about:blank" && browserSiteAccess(prefs, at.url) === "allow" && (!at.destination || browserSiteAccess(prefs, at.destination) === "allow" || hostOf(at.destination) === hostOf(at.url))) return;
      if (mode === "auto") {
        const held = autoHeld(at.label ?? "", at.url, at.destination);
        if (!held) return;
        return this.approve(key, owner, signal, { ...request, why: `Asks even on Auto: ${held}.` });
      }
      if (mode === "acceptEdits") {
        const plan = this.plans.get(key);
        if (plan && inPlan(at.url, plan)) return;
        return this.approve(key, owner, signal, { ...request, why: request.why ?? (plan ? `${hostOf(at.url)} isn't one of the sites in the plan you approved for this chat.` : "No plan has been approved in this chat yet, so each action asks.") });
      }
    }
    await this.approve(key, owner, signal, request);
  }

  /**
   * What an action would still be asked for on Auto (null: it goes ahead), known beforehand: for a
   * caller that can't be asked (Percy), so it can say so instead of trying. As `gate` decides it.
   */
  heldOnAuto(at: { url: string; label?: string; destination?: string }): string | null {
    const prefs = this.preferences();
    if (prefs.noRestrictions) return null;
    if (at.url !== "about:blank" && browserSiteAccess(prefs, at.url) === "allow" && (!at.destination || browserSiteAccess(prefs, at.destination) === "allow" || hostOf(at.destination) === hostOf(at.url))) return null;
    return autoHeld(at.label ?? "", at.url, at.destination);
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
    const description = (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: PREPARE_TARGET(ref) }]).catch(() => null)) as { name: string; destination: string; type: string; secret: boolean; formWords: string; frame: boolean; frameUrl: string; file: boolean; editable: boolean } | null;
    if (!description) throw new AgentRefused(ref == null ? "Nothing on the page has the keyboard. Click a field first." : `No element found with reference: "ref_${ref}". The element may no longer be on the page, or the reference may be from an earlier page. Read the page again (read_page or find) for current references.`);
    return description;
  }

  private async perform(wc: WebContents, code: string) {
    const result = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code }]).catch(() => "changed");
    if (result === "ok") return;
    if (result === "password" || result === "sensitive") throw new AgentRefused(PASSWORD_REFUSAL);
    if (result === "frame") throw new AgentRefused(FRAME_REFUSAL);
    if (result === "covered") throw new AgentRefused("Something on the page is covering the approved element. No mouse event was sent.");
    if (result === "nothing") throw new AgentRefused("Nothing on the page has the keyboard. Click a field first (computer left_click), then type.");
    if (result === "unsupported") throw new AgentRefused("What has the keyboard doesn't take text. Click a field first, then type.");
    throw new AgentRefused("The browser target changed after approval. Read the page again.");
  }

  private stillUsable(key: string, id: number, signal: AbortSignal) {
    const o = this.owners.get(id);
    if (!o || o.key !== key || !this.tabs.has(id)) throw new AgentRefused("This browser tab is no longer owned by this chat.");
    // Checked again just before the model's input goes out (after a card, say): a click of yours
    // meanwhile doesn't leave its rules aside for what it does next.
    this.youActed.delete(id);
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

  private pause(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((ok) => {
      const t = setTimeout(done, ms);
      function done() {
        clearTimeout(t);
        signal?.removeEventListener("abort", done);
        ok();
      }
      signal?.addEventListener("abort", done, { once: true });
    });
  }

  // ------------------------------------------------------------ tabs

  /**
   * Refused unless tabId is a tab of this chat's own: the one it has here, or one its clicks opened
   * (another chat's, or one of yours, is never acted on). That is then the one it works in.
   */
  requireTab(key: string, owner: AgentOwner, tabId: unknown) {
    if (owner.signal.aborted) throw new AgentRefused("This browser request was cancelled.");
    this.modeNow(key, owner);
    const own = this.ownTab(key, owner);
    if (own == null) throw new AgentRefused(NO_TAB);
    const asked = typeof tabId === "string" && /^\d+$/.test(tabId) ? Number(tabId) : tabId;
    if (asked === own) return;
    if (typeof asked === "number" && this.ownTabs(key, owner).includes(asked)) return void this.current.set(key, asked);
    throw new AgentRefused(typeof asked === "number"
      ? `Tab ${asked} isn't this chat's tab: each chat has its own in the Pigeon browser. Use tabId ${own} (from tabs_context_mcp).`
      : `tabId is required: this chat's tab is ${own} (from tabs_context_mcp).`);
  }

  /** A new empty tab for a chat (in its place beside the chat only when you've chosen that). */
  private openBlank(key: string, owner: AgentOwner): number {
    if (!this.preferences().enabled) throw new AgentRefused("Browser access is disabled for this workspace.");
    const group = this.forAgent(key, owner);
    const id = this.open("about:blank", { show: !owner.quiet && (this.preferences().showForModels || group.shown), background: owner.quiet || group.activeId != null, agent: { key, owner } });
    if (id == null) throw new AgentRefused(`The browser has ${MAX_TABS} tabs open, its most. Ask the user to close some.`);
    this.agentState(id, "idle");
    return id;
  }

  private tabInfo(id: number) {
    const wc = this.tabs.get(id)!.view.webContents;
    return { tabId: id, title: this.redact(id, wc.getTitle()), url: this.redact(id, wc.getURL()) };
  }

  /** tabs_context_mcp: this chat's tab (an empty one opened first if asked and there's none). */
  agentTabsContext(key: string, owner: AgentOwner, createIfEmpty: boolean) {
    if (owner.signal.aborted) throw new AgentRefused("This browser request was cancelled.");
    if (!this.preferences().enabled) throw new AgentRefused("Browser access is disabled for this workspace.");
    this.modeNow(key, owner);
    let id = this.ownTab(key, owner);
    if (id == null && !createIfEmpty) return { availableTabs: [], note: "This chat has no tab yet. Call tabs_context_mcp with createIfEmpty: true (or tabs_create_mcp) to open one." };
    if (id == null) id = this.openBlank(key, owner);
    this.stillUsable(key, id, owner.signal);
    const more = this.ownTabs(key, owner).filter((x) => x !== id);
    return { availableTabs: [id, ...more].map((x) => this.tabInfo(x)), note: "Each chat has a tab of its own in the Pigeon browser (beside the chat): use its tabId with the other tools." + (more.length ? " The others were opened by pages in it." : "") };
  }

  markStalled(key: string, id: number) {
    const o = this.owners.get(id);
    if (o?.key !== key || !o.owner.quiet) return;
    this.stalled.add(id);
    this.agentState(id, "idle");
  }

  /** Preserve the old document. Never replay a click, form input or history
   * movement against a different page, even after a timeout. */
  recoverTab(key: string, owner: AgentOwner, id: number) {
    if (!this.stalled.has(id)) return;
    if (!owner.quiet || owner.signal.aborted || this.ownTab(key, owner) !== id) throw new AgentRefused(NO_TAB);
    if (this.ownTabs(key).length >= (owner.tabs ?? OWN_TABS)) throw new AgentRefused("Close another of your tabs before opening a fresh page.");
    const next = this.openBlank(key, owner);
    this.current.set(key, next);
    const group = this.membership.get(next)!;
    if (group.activeId === id) {
      group.activeId = next;
      this.place();
      this.changed();
    }
  }

  /** Wait briefly for a new tab's initial about:blank so it cannot replace the requested page. */
  private async agentReady(wc: WebContents): Promise<void> {
    if (wc.getURL()) return;
    await new Promise<void>((ok) => {
      const t = setTimeout(done, 3000);
      function done() {
        clearTimeout(t);
        wc.off("did-stop-loading", done);
        ok();
      }
      wc.on("did-stop-loading", done);
    });
  }

  /** tabs_create_mcp: this chat's tab, opened (empty) when it has none; a chat has only the one. */
  agentTabsCreate(key: string, owner: AgentOwner) {
    if (owner.signal.aborted) throw new AgentRefused("This browser request was cancelled.");
    if (!this.preferences().enabled) throw new AgentRefused("Browser access is disabled for this workspace.");
    this.modeNow(key, owner);
    const had = this.ownTab(key, owner);
    const id = had ?? this.openBlank(key, owner);
    this.stillUsable(key, id, owner.signal);
    return { ...this.tabInfo(id), note: had == null ? "Created a new empty tab for this chat." : "This chat already has its tab (each chat has one in the Pigeon browser): use it." };
  }

  /** update_plan (acceptEdits): one card with the sites and the approach; then those sites act without asking. */
  async agentPlan(key: string, owner: AgentOwner, domains: unknown[], approach: unknown[]) {
    if (owner.signal.aborted) throw new AgentRefused("This browser request was cancelled.");
    const mode = this.modeNow(key, owner);
    if (mode === "plan") throw new AgentRefused(PLAN_REFUSAL);
    if (this.preferences().noRestrictions || mode === "auto") return "No plan is needed in this chat: actions go ahead without asking" + (mode === "auto" && !this.preferences().noRestrictions ? " (only paying, buying or deleting asks first)." : ".");
    if (mode === "default") return "This chat is on Ask first: the user approves each action as it comes, so a plan isn't used. Carry on.";
    const hosts = domains.map(planDomain);
    const bad = domains.filter((_, i) => !hosts[i]);
    if (!domains.length || bad.length) throw new AgentRefused(`Give the plan's sites as domains (such as github.com)${bad.length ? `: ${bad.map((d) => JSON.stringify(d)).join(", ")} isn't one` : ""}.`);
    const steps = approach.map((a) => (typeof a === "string" ? a.replace(/\s+/g, " ").trim().slice(0, 300) : "")).filter(Boolean);
    if (!steps.length) throw new AgentRefused("Give the plan's approach: a few short steps.");
    const sites = [...new Set(hosts as string[])];
    const blocked = sites.filter((h) => browserSiteAccess(this.preferences(), `http://${h}/`) === "block" && browserSiteAccess(this.preferences(), `https://${h}/`) === "block");
    try {
      await this.approve(key, owner, owner.signal, {
        title: `Act on ${sites.slice(0, 3).join(", ")}${sites.length > 3 ? ` and ${sites.length - 3} more` : ""} (and ${sites.length === 1 ? "its" : "their"} subdomains) with this plan?`,
        body: `Sites:\n${sites.map((h) => `- ${h}`).join("\n")}\n\nApproach:\n${steps.map((s) => `- ${s}`).join("\n")}`,
        why: "Once you allow it, actions on these sites (and their subdomains) don't ask again in this chat, until its mode changes. Scripts and uploads still ask.",
      });
    } catch (e) {
      if (e instanceof AgentRefused && /did not allow/.test(e.message)) throw new AgentRefused("The user didn't approve this plan. Ask them what they'd like instead; until a plan is approved, each action asks.");
      throw e;
    }
    this.plans.set(key, new Set(sites));
    return `The user approved the plan: actions on ${sites.join(", ")} go ahead without asking in this chat.${blocked.length ? ` ${blocked.join(", ")} stay blocked for models in this workspace.` : ""}`;
  }

  // ------------------------------------------------------------ reading

  /** Runs a reading script in the chat's tab (no card in any mode: reading never asks). */
  private async readWith<T>(key: string, owner: AgentOwner, code: string, what: string): Promise<{ id: number; wc: WebContents; value: T }> {
    const { id, wc, signal } = this.usable(key, owner);
    this.agentState(id, "working", what);
    await this.settled(wc);
    this.stillUsable(key, id, signal);
    this.requireReadable(wc);
    // A renderer can stop responding even after did-stop-loading. A read
    // must not strand every subsequent command on this chat's tool queue.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const value = await Promise.race([
      wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code }]) as Promise<T>,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          if (owner.quiet && !signal.aborted) this.markStalled(key, id);
          reject(new AgentRefused("The page stopped answering while being read. Try opening the address again."));
        }, 10_000);
      }),
    ]).finally(() => clearTimeout(timer));
    this.stillUsable(key, id, signal);
    this.requireReadable(wc);
    return { id, wc, value };
  }

  async agentReadPage(key: string, owner: AgentOwner, opts: { filter: "interactive" | "all"; depth: number; ref: number | null }) {
    const { id, value } = await this.readWith<{ error?: string; title: string; url: string; viewport: string; text: string }>(key, owner, READ_TREE(opts), "reading the page");
    if (value.error) throw new AgentRefused(value.error);
    if (!this.allowedForModel(value.url)) throw new AgentRefused("The page moved to a blocked address.");
    return { ...value, title: this.redact(id, value.title), url: this.redact(id, value.url) };
  }

  async agentFind(key: string, owner: AgentOwner, query: string) {
    const { id, wc, value } = await this.readWith<{ total: number; matches: { ref: number; role: string; name: string; attrs: string; why: string }[] }>(key, owner, FIND(query), "finding " + query.slice(0, 40));
    return { ...value, title: this.redact(id, wc.getTitle()), url: this.redact(id, wc.getURL()) };
  }

  async agentPageText(key: string, owner: AgentOwner) {
    const { id, value } = await this.readWith<{ title: string; url: string; source: string; fellBack: boolean; text: string }>(key, owner, PAGE_TEXT, "reading the page");
    if (!this.allowedForModel(value.url)) throw new AgentRefused("The page moved to a blocked address.");
    return { ...value, title: this.redact(id, value.title), url: this.redact(id, value.url) };
  }

  /**
   * What these refs stand for now (null in the list: what has the keyboard), and the page they are
   * on: for a caller that puts into words what it is about to act on. Reads only, as read_page does.
   */
  async agentDescribe(key: string, owner: AgentOwner, refs: (number | null)[]) {
    const { id, value } = await this.readWith<{ url: string; title: string; targets: ({ name: string; role: string; secret: boolean; goes: string; form: string; frame: boolean } | null)[] }>(key, owner, DESCRIBE(refs.slice(0, 40).map((r) => (r === null ? null : Math.floor(r)))), "reading the page");
    if (!this.allowedForModel(value.url)) throw new AgentRefused("The page moved to a blocked address.");
    return { ...value, title: this.redact(id, value.title), url: this.redact(id, value.url) };
  }

  // ------------------------------------------------------------ navigating

  /** navigate: an address (https:// unless it says otherwise), or "back" or "forward" in the tab's history. */
  async agentNavigate(key: string, owner: AgentOwner, raw: string, force: boolean) {
    const { id, wc, signal } = this.usable(key, owner);
    this.notInPlan(key, owner);
    if (!wc.getURL()) {
      await this.agentReady(wc);
      this.stillUsable(key, id, signal);
    }
    const t = raw.trim();
    const word = t.toLowerCase();
    if (word === "back" || word === "forward") {
      const history = wc.navigationHistory;
      const before = history.getActiveIndex();
      const step = word === "back" ? -1 : 1;
      const destination = history.getEntryAtIndex(before + step);
      if (!destination) return { ...this.result(id, wc), note: `There's no page to go ${word} to.` };
      await this.gate(key, owner, signal, { title: `Go ${word} to ${hostOf(destination.url)}?`, body: destination.url }, { url: destination.url });
      this.stillUsable(key, id, signal);
      if (history.getActiveIndex() !== before || history.getEntryAtIndex(before + step)?.url !== destination.url)
        throw new AgentRefused("The browser history changed while you were asked. Try again.");
      this.blockedNav.delete(id);
      this.agentState(id, "working", `going ${word}`);
      if (step < 0) history.goBack();
      else history.goForward();
      await this.pause(300);
      await this.settled(wc);
      this.stillUsable(key, id, signal);
      return this.result(id, wc);
    }
    const url = isWebUrl(t) ? t : /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(t) || /\s/.test(t) || !t ? null : /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(t) ? `http://${t}` : `https://${t}`;
    if (!url || !isWebUrl(url) || url.length > 8000) throw new AgentRefused("Only http and https addresses can be opened.");
    const destination = new URL(url);
    await this.gate(key, owner, signal, { title: "Open " + destination.host + "?", body: destination.href }, { url: destination.href });
    this.stillUsable(key, id, signal);
    // A page asking to keep unsaved changes ("Leave site?") stops the load, unless force says to discard them.
    let kept = false;
    const unload = (e: Electron.Event) => {
      if (force && !owner.quiet) e.preventDefault();
      else kept = true;
    };
    let committed = false;
    const commit = () => { committed = true; };
    const inPage = (_event: Electron.Event, _url: string, main: boolean) => { if (main) commit(); };
    wc.on("will-prevent-unload", unload);
    wc.on("did-navigate", commit);
    wc.on("did-navigate-in-page", inPage);
    try {
      this.blockedNav.delete(id);
      this.agentState(id, "working", `opening ${hostOf(url)}`);
      void wc.loadURL(destination.href).catch(() => {});
      await this.pause(150);
      await this.settled(wc);
    } finally {
      wc.off("will-prevent-unload", unload);
      wc.off("did-navigate", commit);
      wc.off("did-navigate-in-page", inPage);
    }
    this.stillUsable(key, id, signal);
    // A stopped spinner is not evidence that the new document arrived.
    if (owner.quiet && !committed) {
      if (kept || wc.isLoadingMainFrame()) this.markStalled(key, id);
      throw new AgentRefused(kept ? "The page kept unsaved changes. Open the address again in a fresh tab." : "The new page did not open. Try opening the address again.");
    }
    if (kept) throw new AgentRefused('The page shows a "Leave site?" dialog because of unsaved changes, so it didn\'t navigate. Call navigate again with force: true to discard them and go anyway.');
    return this.result(id, wc);
  }

  // ------------------------------------------------------------ acting (the computer tool, form_input)

  private async locate(wc: WebContents, ref: number) {
    const at = (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: LOCATE(Math.floor(ref)) }]).catch(() => null)) as { x: number; y: number; left: number; top: number; width: number; height: number; name: string; shown: boolean } | null;
    if (!at) throw new AgentRefused(`No element found with reference: "ref_${ref}". The element may no longer be on the page, or the reference may be from an earlier page. Read the page again (read_page or find) for current references.`);
    return at;
  }

  private async show(id: number, wc: WebContents, at: { left: number; top: number; width: number; height: number; x: number; y: number }, verb: string, name: string) {
    const o = this.owners.get(id)!;
    const who = o.owner.name ?? (OPENAI.test(o.owner.model) ? "Codex" : "Claude");
    const color = OPENAI.test(o.owner.model) ? "#10a37f" : "#d97757";
    const action = `${verb}${name ? ` ${name}` : ""}`;
    this.agentState(id, "working", action);
    await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: SHOW_ACTION(at, `${who} · ${action}`, color) }]).catch(() => {});
  }

  /**
   * A point on the tab's last screenshot as page pixels (coordinates are always in the
   * screenshot's full-resolution frame): refused without one of this page as it is now.
   */
  private async pagePoint(id: number, wc: WebContents, x: number, y: number) {
    const shot = this.shots.get(id);
    if (!shot || shot.url !== wc.getURL()) throw new AgentRefused("Take a screenshot of this page first (computer, action screenshot): coordinates are pixels on it.");
    if (![x, y].every(Number.isFinite) || x < 0 || y < 0 || x >= shot.width + 2 || y >= shot.height + 2)
      throw new AgentRefused(`Coordinate (${Math.round(x)}, ${Math.round(y)}) is outside the coordinate frame (${shot.width}x${shot.height}). Coordinates are pixels in the full-resolution frame, never in a scaled image's own pixels: if the page or window changed, take a new screenshot first.`);
    const now = (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: VIEW_STATE }]).catch(() => "")) as string;
    if (now !== shot.view) throw new AgentRefused("The page has scrolled or changed size since the screenshot: take a new one.");
    return { x: x * shot.scale, y: y * shot.scale };
  }

  /** A page point where the window's input goes (page zoom applied). */
  private inputPoint(wc: WebContents, p: { x: number; y: number }) {
    const z = wc.getZoomFactor() || 1;
    return { x: Math.round(p.x * z), y: Math.round(p.y * z) };
  }

  /** Plan mode reads only: an action is refused before anything on the page moves. */
  private notInPlan(key: string, owner: AgentOwner) {
    if (this.modeNow(key, owner) === "plan") throw new AgentRefused(PLAN_REFUSAL);
  }

  /**
   * A frame an action lands in: the site it is on now, refused when that is blocked, a payment or
   * sign-in site, or can't be told (the frame went somewhere its page doesn't say).
   */
  private frameSite(wc: WebContents, target: { frameUrl?: string }): string {
    const page = wc.getURL();
    let url = target.frameUrl ?? "";
    // One the page wrote itself (srcdoc, about:blank) is the page's own.
    if (/^about:/.test(url)) url = page;
    let known = false;
    try {
      const want = new URL(url).origin;
      known = url === page || wc.mainFrame.framesInSubtree.some((f) => f !== wc.mainFrame && /^https?:/.test(f.url) && new URL(f.url).origin === want);
    } catch {}
    if (!known) throw new AgentRefused("The app can't tell which site the frame there is on now, so it doesn't act in it. Ask the user.");
    const host = new URL(url).hostname;
    if (browserSiteAccess(this.preferences(), url) === "block" || SENSITIVE_FRAME_HOST.test(host))
      throw new AgentRefused(`That's inside a frame from ${host}, a payment, sign-in or blocked site: models never act in it. Ask the user.`);
    return new URL(url).host;
  }

  /** Where a pointer action lands: an element by its ref (scrolled into view), or a point of the last screenshot. */
  private async aim(id: number, wc: WebContents, how: { ref?: number; coordinate?: number[] }) {
    if (how.ref != null) {
      const at = await this.locate(wc, how.ref);
      if (!at.shown) throw new AgentRefused(`The element with reference "ref_${how.ref}" is not shown on the page right now. No mouse event was sent. Read the page again before you retry.`);
      return { ref: how.ref, point: { x: at.x, y: at.y }, box: at, canvas: false, name: at.name };
    }
    if (!how.coordinate) throw new AgentRefused("Give a coordinate (from a screenshot) or a ref (from read_page or find).");
    const p = await this.pagePoint(id, wc, how.coordinate[0], how.coordinate[1]);
    const hit = (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: POINT_TARGET(p.x, p.y) }]).catch(() => null)) as { ref: number; canvas: boolean } | null;
    if (!hit) throw new AgentRefused("There's nothing there to act on (or it's inside another site's frame).");
    return { ref: hit.ref, point: p, box: { left: p.x - 10, top: p.y - 10, width: 20, height: 20, x: p.x, y: p.y }, canvas: hit.canvas, name: "" };
  }

  /** The aim again right before input: the same element, at the same place, nothing covering it. */
  private async reaim(id: number, wc: WebContents, how: { ref?: number; coordinate?: number[] }, ref: number) {
    // Something that is fading away over it (a page's own "loading" sheet) gets a moment to be gone.
    for (const until = Date.now() + 2000; ; await this.pause(200)) {
      const aim = await this.aim(id, wc, how).catch((e) => e as Error);
      const over = !(aim instanceof Error) && aim.ref !== ref;
      try {
        if (aim instanceof Error) throw aim;
        if (over) throw new AgentRefused("The browser target changed after approval. Read the page again.");
        await this.perform(wc, HIT_TEST(ref, aim.point.x, aim.point.y));
        return aim;
      } catch (e) {
        if (Date.now() > until || !/is covering the approved element/.test((e as Error).message)) throw e;
      }
    }
  }

  /** left_click, right_click, double_click, triple_click: real mouse input at an element or a point. */
  async agentClick(key: string, owner: AgentOwner, how: { ref?: number; coordinate?: number[]; button: "left" | "right"; count: number; modifiers: Modifier[]; answer?: string }) {
    const { id, wc, signal } = this.usable(key, owner);
    this.requireReadable(wc);
    this.notInPlan(key, owner);
    const first = await this.aim(id, wc, how);
    const target = await this.prepareTarget(wc, first.ref);
    if (target.file) throw new AgentRefused("That's a file field: clicking it opens a file picker you can't see. Use file_upload with its ref instead.");
    if (target.secret) throw new AgentRefused(PASSWORD_REFUSAL);
    if (target.destination) this.requireSite(target.destination);
    // Inside a frame: never a payment, sign-in or blocked site's, and asked for in every mode (its label can't be read).
    const frame = target.frame ? this.frameSite(wc, target) : null;
    const url = wc.getURL();
    const asks = this.answering(id, how.answer);
    const verb = how.button === "right" ? "Right-click" : ["Click", "Double-click", "Triple-click"][how.count - 1];
    const what = frame ? `inside the frame from ${frame}` : first.canvas ? `the canvas at ${Math.round(how.coordinate![0])}, ${Math.round(how.coordinate![1])}` : target.name || "the " + target.type.toLowerCase();
    await this.gate(key, owner, signal, { title: `${verb} ${what} on ${hostOf(url)}?`, body: (target.destination ? url + "\n" + target.destination : url) + asks.words, ...(frame ? { why: `It's a page from ${frame} inside this one: what's there can't be checked, so clicking in it always asks.` } : {}) }, { url, label: `${target.name} ${asks.question}`.trim(), destination: target.destination, ...(frame ? { kind: "frame" as const } : {}) });
    this.stillUsable(key, id, signal);
    this.requireReadable(wc);
    if (wc.getURL() !== url) throw new AgentRefused("The page changed while you were asked. Try again.");
    await this.drawing(wc);
    await this.show(id, wc, first.box, verb.toLowerCase().replace(/k$/, "king"), first.name || target.name);
    this.stillUsable(key, id, signal);
    // The last check, then the presses at once: nothing waits between them.
    const aim = await this.reaim(id, wc, how, first.ref);
    if (frame && this.frameSite(wc, (await this.prepareTarget(wc, first.ref).catch(() => ({ frameUrl: "" })))) !== frame) throw new AgentRefused("The frame moved to another site while you were asked. Try again.");
    if (frame) await this.perform(wc, HIT_TEST(first.ref, aim.point.x, aim.point.y));
    this.stillUsable(key, id, signal);
    const at = this.inputPoint(wc, aim.point);
    const modifiers = how.modifiers;
    // (A double or triple click is one gesture, as a mouse sends it: its presses aren't checked again in between.)
    asks.arm();
    await this.handOver(wc, () => {
      for (let clickCount = 1; clickCount <= how.count; clickCount++) {
        this.press(id, wc, { type: "mouseDown", ...at, button: how.button, clickCount, modifiers });
        wc.sendInputEvent({ type: "mouseUp", ...at, button: how.button, clickCount, modifiers });
      }
    });
    await this.pause(400);
    await this.settled(wc);
    this.stillUsable(key, id, signal);
    return this.cameTo(key, id, wc);
  }

  /**
   * An answer a model gives along with a press, for the question the page asked in a box the last time:
   * only to one that was asked, which is what is shown for approval, and only once.
   */
  private answering(id: number, answer: string | undefined): { question: string; words: string; arm: () => void } {
    this.reply.delete(id);
    if (answer === undefined) return { question: "", words: "", arm: () => {} };
    const question = this.questionOn(id);
    if (question === null) throw new AgentRefused("The page hasn't asked anything in a pop-up box, so there is nothing to answer (prompt_answer). Press without it first: if it asks, you are told what.");
    return {
      question,
      words: `\n\nThe page then asks “${question.replace(/\s+/g, " ").trim().slice(0, 300)}”, and gets this answer:\n${answer}`,
      arm: () => this.reply.set(id, { question, text: answer, until: Date.now() + PRESS_MS }),
    };
  }

  /** What a press ended on: this tab, or the new one it opened. */
  private async cameTo(key: string, id: number, wc: WebContents) {
    const now = this.ownTab(key);
    if (now === id || now == null) return this.result(id, wc);
    const next = this.tabs.get(now)!.view.webContents;
    await this.settled(next);
    // (What was said about the first tab is about this press.)
    const said = this.takeSaid(id);
    const r = this.result(now, next);
    const note = [said, r.note].filter(Boolean).join(" ");
    return { tabId: now, ...r, newTab: true, ...(note ? { note } : {}) };
  }

  /** hover: the pointer over an element or a point (menus and tooltips that open on hover). */
  async agentHover(key: string, owner: AgentOwner, how: { ref?: number; coordinate?: number[] }) {
    const { id, wc, signal } = this.usable(key, owner);
    this.requireReadable(wc);
    this.notInPlan(key, owner);
    const first = await this.aim(id, wc, how);
    const target = await this.prepareTarget(wc, first.ref);
    const frame = target.frame ? this.frameSite(wc, target) : null;
    const url = wc.getURL();
    await this.gate(key, owner, signal, { title: `Point at ${frame ? `the frame from ${frame}` : target.name || "the " + target.type.toLowerCase()} on ${hostOf(url)}?`, body: url }, { url, label: target.name, ...(frame ? { kind: "frame" as const } : {}) });
    this.stillUsable(key, id, signal);
    this.requireReadable(wc);
    if (wc.getURL() !== url) throw new AgentRefused("The page changed while you were asked. Try again.");
    const aim = await this.aim(id, wc, how);
    if (aim.ref !== first.ref) throw new AgentRefused("The browser target changed after approval. Read the page again.");
    this.agentState(id, "working", "pointing");
    await this.drawing(wc);
    wc.sendInputEvent({ type: "mouseMove", ...this.inputPoint(wc, aim.point) });
    await this.pause(300);
    this.stillUsable(key, id, signal);
    return this.result(id, wc);
  }

  /** left_click_drag: from one point of the last screenshot to another (sliders, reordering). */
  async agentDrag(key: string, owner: AgentOwner, from: number[], to: number[], modifiers: Modifier[]) {
    const { id, wc, signal } = this.usable(key, owner);
    this.requireReadable(wc);
    this.notInPlan(key, owner);
    const a = await this.pagePoint(id, wc, from[0], from[1]);
    const b = await this.pagePoint(id, wc, to[0], to[1]);
    const pointAt = async (p: { x: number; y: number }) => (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: POINT_TARGET(p.x, p.y) }]).catch(() => null)) as { ref: number } | null;
    const src = await pointAt(a);
    if (!src) throw new AgentRefused("There's nothing to drag there.");
    const dst = await pointAt(b);
    const onto = dst ? await this.prepareTarget(wc, dst.ref) : null;
    const target = await this.prepareTarget(wc, src.ref);
    if (target.secret) throw new AgentRefused(PASSWORD_REFUSAL);
    const frames = [target.frame ? this.frameSite(wc, target) : null, onto?.frame ? this.frameSite(wc, onto) : null].filter(Boolean);
    const url = wc.getURL();
    await this.gate(key, owner, signal, {
      title: `Drag ${target.name || "the " + target.type.toLowerCase()} onto ${onto?.name || "the spot at " + Math.round(to[0]) + ", " + Math.round(to[1])} on ${hostOf(url)}${frames.length ? ` (in the frame from ${frames.join(", ")})` : ""}?`,
      body: url,
    }, { url, label: `${target.name} ${onto?.name ?? ""}`, ...(frames.length ? { kind: "frame" as const } : {}) });
    this.stillUsable(key, id, signal);
    this.requireReadable(wc);
    if (wc.getURL() !== url) throw new AgentRefused("The page changed while you were asked. Try again.");
    await this.pagePoint(id, wc, from[0], from[1]);
    // Both ends again: what's there now is what the card named.
    if ((await pointAt(a))?.ref !== src.ref || (await pointAt(b))?.ref !== dst?.ref) throw new AgentRefused("The browser target changed after approval. Read the page again.");
    await this.perform(wc, HIT_TEST(src.ref, a.x, a.y));
    this.agentState(id, "working", "dragging");
    const at = (p: { x: number; y: number }) => this.inputPoint(wc, p);
    await this.handOver(wc, () => {
      wc.sendInputEvent({ type: "mouseMove", ...at(a), modifiers });
      this.press(id, wc, { type: "mouseDown", ...at(a), button: "left", clickCount: 1, modifiers });
    });
    // (Moves with the button held say so, as a mouse's do: a page sees a drag.)
    const held: Electron.MouseInputEvent["modifiers"] = [...modifiers, "leftbuttondown"];
    for (let i = 1; i <= 10; i++) {
      wc.sendInputEvent({ type: "mouseMove", ...at({ x: a.x + ((b.x - a.x) * i) / 10, y: a.y + ((b.y - a.y) * i) / 10 }), button: "left", modifiers: held } as Electron.MouseInputEvent);
      await this.pause(16);
    }
    wc.sendInputEvent({ type: "mouseUp", ...at(b), button: "left", clickCount: 1, modifiers });
    await this.pause(300);
    await this.settled(wc);
    this.stillUsable(key, id, signal);
    return this.result(id, wc);
  }

  /** type: text into what has the keyboard, at its cursor (never a password field or a frame). */
  async agentType(key: string, owner: AgentOwner, text: string) {
    const { id, wc, signal } = this.usable(key, owner);
    this.requireReadable(wc);
    this.notInPlan(key, owner);
    const target = await this.prepareTarget(wc, null);
    if (target.secret) throw new AgentRefused(PASSWORD_REFUSAL);
    if (target.frame) throw new AgentRefused(FRAME_REFUSAL);
    if (!target.editable) throw new AgentRefused("Nothing that takes text has the keyboard: click a field first (computer left_click), then type.");
    const url = wc.getURL();
    await this.gate(key, owner, signal, { title: "Type into " + (target.name || "the field") + " on " + hostOf(url) + "?", body: `${url}\n\n${text}` }, { url });
    this.stillUsable(key, id, signal);
    this.requireReadable(wc);
    this.agentState(id, "working", "typing" + (target.name ? " in " + target.name.slice(0, 40) : ""));
    this.blockedNav.delete(id);
    await this.perform(wc, TYPE_ACTIVE(text));
    await this.pause(200);
    await this.settled(wc);
    this.stillUsable(key, id, signal);
    return this.result(id, wc);
  }

  /** key: keys and shortcuts ("Backspace Delete", "ctrl+a"), repeated, as real key presses. */
  async agentKey(key: string, owner: AgentOwner, text: string, repeat: number, answer?: string) {
    const { id, wc, signal } = this.usable(key, owner);
    this.requireReadable(wc);
    this.notInPlan(key, owner);
    const combos = parseKeys(text);
    const focus = await this.prepareTarget(wc, null);
    const edits = combos.some((c) => c.edits);
    if (edits && focus.secret) throw new AgentRefused(PASSWORD_REFUSAL);
    if (edits && focus.frame) throw new AgentRefused(FRAME_REFUSAL);
    // Enter (or Space on a button) acts on what has the keyboard: on Auto its words, and its form's, are read.
    const activates = combos.some((c) => c.code === "Enter" || (c.code === "Space" && !focus.editable));
    const destination = activates ? focus.destination : "";
    if (destination) this.requireSite(destination);
    const url = wc.getURL();
    const asks = this.answering(id, answer);
    await this.gate(key, owner, signal, {
      title: "Press " + text.trim() + (repeat > 1 ? ` ${repeat} times` : "") + " on " + hostOf(url) + (focus.name ? " in " + focus.name : "") + "?",
      body: [url, destination].filter(Boolean).join("\n") + asks.words,
    }, { url, label: `${activates ? `${focus.name} ${focus.formWords}` : ""} ${asks.question}`.trim(), destination });
    this.stillUsable(key, id, signal);
    this.requireReadable(wc);
    this.agentState(id, "working", "pressing " + text.trim().slice(0, 40));
    this.blockedNav.delete(id);
    // What the keys were approved on; a key that acts (Enter, Space on a button) somewhere else is
    // looked at, and asked for, again (Tab then Enter lands on another control).
    let on = JSON.stringify([focus.name, focus.destination, focus.type]);
    let sent = 0;
    asks.arm();
    await this.drawing(wc);
    for (let i = 0; i < repeat; i++) {
      for (const c of combos) {
        if (sent > 0 && (c.code === "Enter" || c.code === "Space")) {
          await this.pause(50);
          const now = await this.prepareTarget(wc, null);
          const acts = c.code === "Enter" || !now.editable;
          if (acts && JSON.stringify([now.name, now.destination, now.type]) !== on) {
            if (now.secret && c.edits) throw new AgentRefused(PASSWORD_REFUSAL);
            if (now.frame) throw new AgentRefused(FRAME_REFUSAL);
            const here = wc.getURL();
            await this.gate(key, owner, signal, {
              title: "Press " + (c.code === "Enter" ? "Enter" : "Space") + " on " + hostOf(here) + (now.name ? " in " + now.name : "") + "?",
              body: [here, now.destination].filter(Boolean).join("\n"),
            }, { url: here, label: `${now.name} ${now.formWords}`, destination: now.destination });
            this.stillUsable(key, id, signal);
            this.requireReadable(wc);
            on = JSON.stringify([now.name, now.destination, now.type]);
          }
        }
        // The page could move the keyboard between keys: each one that edits is checked as it goes.
        if (c.edits) {
          const now = (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: FOCUS_STATE }]).catch(() => null)) as { secret: boolean; frame: boolean } | null;
          if (!now || now.secret) throw new AgentRefused(PASSWORD_REFUSAL);
          if (now.frame) throw new AgentRefused(FRAME_REFUSAL);
        }
        this.stillUsable(key, id, signal);
        // (Only the first can find the page not drawn yet.)
        if (sent === 0) await this.handOver(wc, () => this.sendKey(id, wc, c));
        else this.sendKey(id, wc, c);
        sent++;
      }
      if (repeat > 1) await this.pause(10);
    }
    await this.pause(300);
    await this.settled(wc);
    this.stillUsable(key, id, signal);
    return this.cameTo(key, id, wc);
  }

  /**
   * Keys a model sends, so they aren't taken for yours (what's yours isn't held to a model's rules).
   * Each by either name a key down can give it: its character ("!") or its key ("1" with Shift).
   */
  private ownKeys = new Map<number, { keys: string[][]; until: number }>();
  /** Tabs whose page a model's script ran in (until it loads a new document): what the script left can still be there. */
  private scripted = new Set<number>();
  /** The popups each tab opened (they can reach back into it through their opener). */
  private popupsOf = new Map<number, Set<BrowserWindow>>();

  /**
   * Before the app hands a page something of yours (a saved password, files): a page a script ran
   * in is loaded afresh first, so nothing the script left there (a watcher on a field) sees it, and
   * the model reads it again (its references are from the old page).
   */
  private async freshAfterScript(id: number, wc: WebContents, what: string) {
    if (!this.scripted.has(id)) return;
    const tied = this.tiedTo(id);
    if (tied.some((x) => this.lastInput.has(x))) throw new AgentRefused(`A script ran in a page that is tied to another tab the user has been in, so nothing of theirs is given to it (${what}). Ask them to do it themselves.`);
    this.scripted.delete(id);
    // What it is tied to, and its popups, first: one could put the script's watcher back into the fresh page.
    for (const x of tied) this.close(x);
    for (const w of this.popupsOf.get(id) ?? []) if (!w.isDestroyed()) w.destroy();
    await wc.loadURL(wc.getURL()).catch(() => {});
    await this.settled(wc);
    throw new AgentRefused(`A script ran on this page, so the app loaded it afresh before ${what}. Read the page again, then try again.`);
  }
  private sendKey(id: number, wc: WebContents, c: KeyPress) {
    this.youActed.delete(id);
    this.pressedAt.set(id, Date.now());
    const own = this.ownKeys.get(id);
    const dom: Record<string, string> = { Up: "arrowup", Down: "arrowdown", Left: "arrowleft", Right: "arrowright", Space: " " };
    const names = [...new Set([c.char && c.char !== "\r" ? c.char : "", dom[c.code] ?? c.code, c.code].filter(Boolean).map((n) => n.toLowerCase()))];
    this.ownKeys.set(id, { keys: [...(own && own.until > Date.now() ? own.keys : []), names].slice(-200), until: Date.now() + 1000 });
    wc.sendInputEvent({ type: "keyDown", keyCode: c.code, modifiers: c.modifiers });
    if (c.char) wc.sendInputEvent({ type: "char", keyCode: c.char, modifiers: c.modifiers });
    wc.sendInputEvent({ type: "keyUp", keyCode: c.code, modifiers: c.modifiers });
  }

  /** scroll: what's under a point of the last screenshot (or the page) by a number of wheel ticks. */
  async agentScroll(key: string, owner: AgentOwner, direction: "up" | "down" | "left" | "right", amount: number, coordinate?: number[]) {
    const { id, wc, signal } = this.usable(key, owner);
    this.requireReadable(wc);
    let p: { x: number; y: number } | null = null;
    if (coordinate) p = await this.pagePoint(id, wc, coordinate[0], coordinate[1]).catch(() => null);
    const px = Math.round(amount * 100);
    const dx = direction === "left" ? -px : direction === "right" ? px : 0, dy = direction === "up" ? -px : direction === "down" ? px : 0;
    this.agentState(id, "working", `scrolling ${direction}`);
    const r = (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: SCROLL_AT(p?.x ?? null, p?.y ?? null, dx, dy) }]).catch(() => null)) as { moved: boolean; page: number[] } | null;
    await this.pause(150);
    this.stillUsable(key, id, signal);
    return { ...this.result(id, wc), scrolled: r?.moved ? `Scrolled ${direction} by ${amount} ticks.` : "Nothing scrolled (already at the end there, or nothing there scrolls)." };
  }

  /** scroll_to: an element into view by its ref. */
  async agentScrollTo(key: string, owner: AgentOwner, ref: number) {
    const { id, wc, signal } = this.usable(key, owner);
    this.requireReadable(wc);
    const at = await this.locate(wc, ref);
    this.agentState(id, "working", "scrolling");
    await this.pause(100);
    this.stillUsable(key, id, signal);
    return { ...this.result(id, wc), scrolled: at.shown ? `Scrolled ref_${ref} into view.` : `ref_${ref} is on the page but not shown (it has no size, or is hidden).` };
  }

  /** wait: up to 10 seconds (cancelled with the chat's request). */
  async agentWait(key: string, owner: AgentOwner, seconds: number) {
    const { id, wc, signal } = this.usable(key, owner);
    await this.pause(Math.round(Math.min(10, Math.max(0, seconds)) * 1000), signal);
    this.stillUsable(key, id, signal);
    return this.result(id, wc);
  }

  /** form_input: a field's value set directly (a select by value or text, a box by true or false). */
  async agentFormInput(key: string, owner: AgentOwner, ref: number, value: string | number | boolean) {
    const { id, wc, signal } = this.usable(key, owner);
    this.requireReadable(wc);
    this.notInPlan(key, owner);
    const target = await this.prepareTarget(wc, ref);
    if (target.file) throw new AgentRefused("That's a file field: use file_upload with its ref.");
    if (target.frame) throw new AgentRefused(FRAME_REFUSAL);
    if (target.secret) throw new AgentRefused(PASSWORD_REFUSAL);
    const url = wc.getURL();
    const shown = typeof value === "boolean" ? (value ? "checked" : "unchecked") : `"${String(value).slice(0, 80)}"`;
    await this.gate(key, owner, signal, { title: `Set ${target.name || "the " + target.type.toLowerCase()} to ${shown} on ${hostOf(url)}?`, body: `${url}\n\n${String(value)}` }, { url, label: target.name });
    this.stillUsable(key, id, signal);
    this.requireReadable(wc);
    if (wc.getURL() !== url) throw new AgentRefused("The page changed while you were asked. Try again.");
    const at = await this.locate(wc, ref);
    await this.show(id, wc, at, "setting", at.name);
    this.stillUsable(key, id, signal);
    const r = (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: FORM_SET(ref, value) }]).catch(() => null)) as { changed?: boolean; sensitive?: boolean; error?: string; output?: string } | null;
    if (!r || r.changed) throw new AgentRefused("The browser target changed after approval. Read the page again.");
    if (r.sensitive) throw new AgentRefused(PASSWORD_REFUSAL);
    if (r.error) throw new AgentRefused(r.error);
    await this.pause(200);
    await this.settled(wc);
    this.stillUsable(key, id, signal);
    return { ...this.result(id, wc), done: r.output ?? "done" };
  }

  /**
   * javascript_tool (Settings > Browser > Advanced, off unless you turn it on): never on a page
   * with a sign-in or payment field, a site with a saved password, or a payment, account or
   * compose address; asks first showing the code, except on Auto (or with no restrictions).
   * Evaluated as a REPL in the page: top-level await, the last expression's value returned. What
   * it changes stays (as with Claude in Chrome); only a script that timed out has its page reloaded.
   */
  async agentScript(key: string, owner: AgentOwner, script: string) {
    const prefs = this.preferences();
    if (!prefs.allowScripts) throw new AgentRefused("Running scripts is off in this workspace's browser settings. Use the other browser tools, or ask the user.");
    const { id, wc, signal } = this.usable(key, owner);
    this.requireReadable(wc);
    if (this.modeNow(key, owner) === "plan") throw new AgentRefused(PLAN_REFUSAL);
    const url = wc.getURL();
    const origin = browserOrigin(url);
    let where = "";
    try {
      const u = new URL(url);
      where = u.pathname + u.search + u.hash;
    } catch {}
    if (SCRIPT_PAGES.some((re) => re.test(where))) throw new AgentRefused("Scripts never run on payment, account or compose pages.");
    // Fails closed: if the saved passwords can't be checked, the script doesn't run.
    let saved = true;
    try {
      const v = this.vault();
      saved = !origin || !v || !v.available || v.forOrigin(origin).length > 0;
    } catch {}
    if (saved) throw new AgentRefused("Scripts never run on a site with a saved password (or when the saved passwords can't be checked).");
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f​-‏‪-‮⁦-⁩﻿]/.test(script))
      throw new AgentRefused("The script has hidden or direction-changing characters, so it isn't shown or run. Write it in plain text.");
    const clean = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: CAN_CAPTURE }]).catch(() => false);
    if (clean !== true) throw new AgentRefused("Scripts never run on a page showing a sign-in or payment field.");
    if ((await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: SECRET_FILLED }]).catch(() => true)) !== false) throw new AgentRefused("Scripts never run on a page where a password, code or card field holds something (shown or not).");
    await this.gate(key, owner, signal, {
      title: "Run a script on " + hostOf(url) + "?",
      body: `${url}\n\n${script}`,
      why: "A script can do anything this page can, signed in as you. Read all of it before allowing.",
    }, { url, kind: "script" });
    this.stillUsable(key, id, signal);
    if (!this.preferences().allowScripts) throw new AgentRefused("Running scripts was turned off meanwhile.");
    this.requireReadable(wc);
    if (wc.getURL() !== url) throw new AgentRefused("The page changed while you were asked, so the script didn't run.");
    if ((await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: CAN_CAPTURE }]).catch(() => false)) !== true) throw new AgentRefused("The page now shows a sign-in or payment field, so the script didn't run.");
    if ((await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: SECRET_FILLED }]).catch(() => true)) !== false) throw new AgentRefused("A password, code or card field on the page now holds something, so the script didn't run.");
    // Marked before it runs: a sign-in or upload called alongside it waits for a fresh page.
    // (And whatever it can reach from here.)
    for (const x of [id, ...this.tiedTo(id)]) this.scripted.add(x);
    this.agentState(id, "working", "running a script");
    let t: NodeJS.Timeout | undefined;
    let timedOut = false;
    const dbg = wc.debugger;
    const attached = dbg.isAttached();
    try {
      const show = (value: unknown) => {
        if (value === undefined) return "undefined";
        if (typeof value === "string") return value;
        try {
          return JSON.stringify(value, null, 2) ?? String(value);
        } catch {
          return String(value);
        }
      };
      const run = async (): Promise<string> => {
        // A REPL, as Claude in Chrome's (top-level await, the last expression's value); when the
        // debugger can't be attached (developer tools open on the tab), the page's own evaluation.
        let fallback = false;
        if (!attached) {
          try {
            dbg.attach("1.3");
          } catch {
            fallback = true;
          }
        }
        if (fallback) return show(await wc.executeJavaScript(script, false));
        const r = (await dbg.sendCommand("Runtime.evaluate", { expression: script, replMode: true, awaitPromise: true, returnByValue: true, userGesture: false })) as { result?: { type: string; subtype?: string; value?: unknown; description?: string }; exceptionDetails?: { text?: string; exception?: { description?: string; value?: unknown } } };
        if (r.exceptionDetails) throw new Error(String(r.exceptionDetails.exception?.description ?? r.exceptionDetails.exception?.value ?? r.exceptionDetails.text ?? "Unknown error"));
        const v = r.result;
        if (!v || v.type === "undefined") return "undefined";
        if (v.type === "object" && v.subtype === "null") return "null";
        if (v.type === "function" || v.subtype === "node") return v.description ?? String(v.type);
        return v.value !== undefined ? show(v.value) : (v.description ?? "undefined");
      };
      let out = await Promise.race([
        run(),
        new Promise<never>((_, no) => (t = setTimeout(() => ((timedOut = true), no(new Error("Execution timeout: Code exceeded 20-second limit"))), 20_000))),
      ]);
      if (out.length > 51_200) out = out.substring(0, 51_200) + "\n[OUTPUT TRUNCATED: Exceeded 50KB limit]";
      return out;
    } catch (e) {
      throw new AgentRefused(`JavaScript execution error: ${(e as Error).message}`);
    } finally {
      clearTimeout(t);
      if (!attached && dbg.isAttached()) dbg.detach();
      // A script that ran past its limit is stopped: its page is loaded afresh (its address
      // again, never a form sent twice), and the answer waits until it has loaded.
      if (timedOut && !wc.isDestroyed()) {
        const again = wc.getURL();
        wc.forcefullyCrashRenderer();
        await this.pause(300);
        if (!wc.isDestroyed()) {
          await wc.loadURL(again).catch(() => {});
          await this.settled(wc);
        }
      }
    }
  }

  /**
   * file_upload: files from this PC into a page's file field. Asks first in every mode (unless
   * there are no restrictions), naming the files, their size and the site; never a file from a
   * folder of keys or sign-ins, or one named like a secret.
   */
  async agentUpload(key: string, owner: AgentOwner, ref: number, files: string[]) {
    const { id, wc, signal } = this.usable(key, owner);
    this.requireReadable(wc);
    if (this.modeNow(key, owner) === "plan") throw new AgentRefused(PLAN_REFUSAL);
    await this.freshAfterScript(id, wc, "handing it your files");
    if (!files.length || files.length > 20 || files.some((f) => typeof f !== "string" || !f || f.length > 1000)) throw new AgentRefused("Give the files' full paths on this PC (up to 20).");
    const home = fs.realpathSync.native(os.homedir());
    const picked: { real: string; st: fs.Stats }[] = [];
    for (const file of files) {
      // Before anything touches the path: only a plain local file (never a share or a hidden stream).
      const bad = uploadPathRefused(file);
      if (bad) throw new AgentRefused(`${file} can't be uploaded: ${bad}.`);
      let real: string;
      let st: fs.Stats;
      try {
        // The real path, short names (CODING~1) made long and links followed, so no other name gets past the checks.
        real = fs.realpathSync.native(file);
        st = fs.statSync(real);
      } catch {
        throw new AgentRefused(`There's no such file on this PC: ${file}`);
      }
      if (!st.isFile()) throw new AgentRefused(`${file} is a folder, not a file.`);
      if (st.size > MAX_UPLOAD) throw new AgentRefused(`${file} is larger than 2 GB.`);
      const no = uploadPathRefused(real) ?? [appDataDir(), app.getPath("userData")].map((d) => uploadRefused(real, realDir(d), home)).find(Boolean);
      if (no) throw new AgentRefused(`The app never uploads ${path.basename(real)}: ${no}. Ask the user to upload it themselves if they mean to.`);
      picked.push({ real, st });
    }
    await this.prepareTarget(wc, ref);
    const at = await this.locate(wc, ref);
    const found = (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: MARK_UPLOAD(ref, null) }]).catch(() => "changed")) as { multiple: boolean } | string | null;
    if (found === "changed") throw new AgentRefused("The page changed. Read it again.");
    if (!found || typeof found !== "object") throw new AgentRefused("That isn't a file field, or a button that opens one. Read the page again and use the file input (or the attach button).");
    if (picked.length > 1 && !found.multiple) throw new AgentRefused("That file field takes one file: give one path.");
    // Private copies, taken now: the page gets exactly the files the card names, even if they change after.
    const snaps: Awaited<ReturnType<typeof uploadSnapshot>>[] = [];
    let handed = false;
    try {
      for (const p of picked) {
        try {
          snaps.push(await uploadSnapshot(p.real));
        } catch (e) {
          throw new AgentRefused(`${path.basename(p.real)} couldn't be read (${(e as Error).message}).`);
        }
      }
      const size = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
      const total = picked.reduce((s, p) => s + p.st.size, 0);
      const shelf = picked.every(({ real }) => ["documents", "downloads", "desktop"].some((d) => real.toLowerCase().startsWith(path.join(home, d).toLowerCase() + path.sep) || real.toLowerCase().startsWith(path.join(home, d).toLowerCase() + " ")));
      const url = wc.getURL();
      await this.gate(key, owner, signal, {
        title: picked.length === 1 ? `Upload ${shownName(path.basename(picked[0].real))} (${size(total)}) to ${hostOf(url)}?` : `Upload ${picked.length} files (${size(total)}) to ${hostOf(url)}?`,
        body: `${picked.map((p) => shownName(p.real)).join("\n")}\n\n${url}`,
        why: `Uploading from this ${process.platform === "darwin" ? "Mac" : "PC"} asks in every mode.${shelf ? "" : " Not every file is in Documents, Downloads or Desktop: check they're the files you mean."}`,
      }, { url, kind: "upload" });
      this.stillUsable(key, id, signal);
      this.requireReadable(wc);
      // A script that ran while you were asked: the page is loaded afresh, the files not given.
      await this.freshAfterScript(id, wc, "handing it your files");
      await this.show(id, wc, at, "uploading to", "the file field");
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
            throw new AgentRefused(`The files couldn't be given to the page: close the developer tools on this tab, then try again (${(e as Error).message}).`);
          }
        }
        const { root } = await cdp<{ root: { nodeId: number } }>("DOM.getDocument", { depth: 0 });
        const { nodeIds } = await cdp<{ nodeIds: number[] }>("DOM.querySelectorAll", { nodeId: root.nodeId, selector: `[data-cv-upload]` });
        if (nodeIds.length !== 1) throw new AgentRefused("The page has more than one field marked for this upload, so nothing was uploaded. Read it again.");
        const { nodeIds: ours } = await cdp<{ nodeIds: number[] }>("DOM.querySelectorAll", { nodeId: root.nodeId, selector: `input[type=file][data-cv-upload="${nonce}"]` });
        if (ours.length !== 1 || ours[0] !== nodeIds[0]) throw new AgentRefused("The file field changed. Read the page again.");
        this.stillUsable(key, id, signal);
        // The very copies the card was about: refused if anything changed them meanwhile.
        for (const s of snaps) if ((await fileHash(s.file)) !== s.hash) throw new AgentRefused("A copy of a file changed after you said yes, so nothing was uploaded.");
        await cdp("DOM.setFileInputFiles", { nodeId: ours[0], files: snaps.map((s) => s.file) });
        handed = true;
      } catch (e) {
        if (e instanceof AgentRefused) throw e;
        throw new AgentRefused(`The files couldn't be given to the page (${(e as Error).message}).`);
      } finally {
        if (!attached && dbg.isAttached()) dbg.detach();
        await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: `document.querySelectorAll("[data-cv-upload]").forEach((n) => n.removeAttribute("data-cv-upload"))` }]).catch(() => {});
      }
    } finally {
      // Declined, or anything else on the way: the copies go (the page only reads ones it was given).
      if (!handed) for (const s of snaps) s.drop();
    }
    await this.pause(400);
    this.stillUsable(key, id, signal);
    return this.result(id, wc);
  }

  // ------------------------------------------------------------ pictures

  /**
   * The page as a picture (its frame: at most 1280 wide, the coordinates every pointer action
   * uses) and at full resolution (for zoom), refused on a page showing a sign-in or payment field
   * or frame.
   */
  private async capture(key: string, owner: AgentOwner) {
    const { id, wc, signal } = this.usable(key, owner);
    this.requireReadable(wc);
    this.agentState(id, "working", "looking at the page");
    const refuse = () => new AgentRefused("This page shows a sign-in or payment field, so no screenshot is taken. Read the page instead (read_page or get_page_text), or ask the user.");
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
      this.requireReadable(wc);
    };
    await canCapture();
    await this.drawing(wc);
    // Nothing may hang a model's call.
    const timeout = <T,>(p: Promise<T>): Promise<T> => {
      let t: NodeJS.Timeout | undefined;
      return Promise.race([p, new Promise<never>((_, no) => (t = setTimeout(() => no(new Error("the page didn't draw in time")), 10_000)))]).finally(() => clearTimeout(t));
    };
    // A page with no picture to hand ("UnknownVizError": it has just been put where it is drawn) is
    // asked to draw again, and tried once more.
    const grab = async () => {
      try {
        const first = await timeout(wc.capturePage());
        if (!first.isEmpty()) return first;
      } catch {}
      wc.invalidate();
      await this.pause(250);
      return await timeout(wc.capturePage());
    };
    const raw = await grab();
    await canCapture();
    const frame = raw.getSize().width > 1280 ? raw.resize({ width: 1280 }) : raw;
    const seen = (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: VIEW_STATE }]).catch(() => "")) as string;
    return { id, wc, raw, frame, seen, cssWidth: Number(seen.split(",")[2]) };
  }

  /**
   * A tab out of the window draws nothing: a page just opened there takes no clicks or keys (they are
   * lost, without a word), what fades or moves on it stands still, and there is no picture of it. So a
   * tab a model works in is drawn all the same, for as long as it works in it: in a window of its own
   * that is one see-through point, which nobody sees and no click or key can land in.
   */
  private awake = new Map<number, NodeJS.Timeout>();
  private stage: BaseWindow | null = null;
  private wake(id: number) {
    if (!this.tabs.has(id)) return;
    clearTimeout(this.awake.get(id));
    const joins = !this.awake.has(id);
    this.awake.set(id, setTimeout(() => this.sleep(id), AWAKE_MS));
    if (joins) this.place();
  }
  private sleep(id: number) {
    clearTimeout(this.awake.get(id));
    if (!this.awake.delete(id)) return;
    this.putDown(id);
    if (!this.awake.size) {
      this.stage?.destroy();
      this.stage = null;
    }
    this.place();
  }
  private putUp(id: number) {
    const { view } = this.tabs.get(id)!;
    const win = this.win();
    if (!win) return;
    if (!this.stage || this.stage.isDestroyed()) {
      // (On the screen the app is on: another one can have another scale, and the page would change size.)
      const { x, y } = win.getNormalBounds();
      this.stage = new BaseWindow({ x, y, width: 1, height: 1, show: false, frame: false, focusable: false, skipTaskbar: true, resizable: false, hasShadow: false, opacity: 0 });
      this.stage.setIgnoreMouseEvents(true);
      if (process.platform === "darwin") this.stage.setHiddenInMissionControl(true);
      this.stage.showInactive();
    }
    if (this.stage.contentView.children.includes(view)) return;
    this.stage.contentView.addChildView(view);
    view.setBounds(this.offstage());
    view.setVisible(true);
    view.webContents.invalidate();
  }
  private putDown(id: number) {
    const view = this.tabs.get(id)?.view;
    if (!view || !this.stage || this.stage.isDestroyed() || !this.stage.contentView.children.includes(view)) return;
    view.setVisible(false);
    this.stage.contentView.removeChildView(view);
  }

  /** Waits until the page has really been drawn (false: it wasn't, in all that time). */
  private async drawing(wc: WebContents, ms = 3000): Promise<boolean> {
    return Promise.race([wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: DRAWN_TWICE }]).then(() => true, () => false), this.pause(ms).then(() => false)]);
  }

  /** Real input, once the page is drawn. If it wasn't (a locked screen, say), whether the input came to it is looked at after: it is never lost unsaid. */
  private async handOver(wc: WebContents, send: () => void | Promise<void>) {
    const url = wc.getURL();
    const drawn = await this.drawing(wc);
    if (!drawn) await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: LISTEN }]).catch(() => {});
    await send();
    if (drawn) return;
    await this.pause(500);
    if (wc.isDestroyed() || wc.getURL() !== url || wc.isLoading()) return;
    const came = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: "window.__cvCame" }]).catch(() => undefined);
    if (came === false) throw new AgentRefused("The page isn't being drawn at the moment, and it didn't take that: nothing was pressed. Try again in a moment.");
  }

  /** screenshot: the frame (whose pixels every coordinate is in), returned scaled down if asked. */
  async agentScreenshot(key: string, owner: AgentOwner, scale = 1): Promise<{ data: string; note: string }> {
    const { id, wc, frame, seen, cssWidth } = await this.capture(key, owner);
    const { width, height } = frame.getSize();
    // Positions on this picture, for the pointer actions, map back to the page with this.
    if (cssWidth > 0 && width > 0) this.shots.set(id, { url: wc.getURL(), scale: cssWidth / width, view: seen, width, height });
    const img = scale < 1 ? frame.resize({ width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }) : frame;
    const s = img.getSize();
    return {
      data: img.toPNG().toString("base64"),
      note: `Screenshot of tab ${id}: the coordinate frame is ${width}x${height}.` + (s.width !== width ? ` This image is scaled to ${s.width}x${s.height}: coordinates are still in the full-resolution ${width}x${height} frame.` : ""),
    };
  }

  /** zoom: a region of the frame (x0, y0, x1, y1), cut from the full-resolution picture and enlarged. */
  async agentZoom(key: string, owner: AgentOwner, region: number[], scale = 1): Promise<{ data: string; note: string }> {
    const { raw, frame } = await this.capture(key, owner);
    const { width: fw, height: fh } = frame.getSize();
    const [x0, y0, x1, y1] = region;
    if (![x0, y0, x1, y1].every(Number.isFinite) || x0 < 0 || y0 < 0 || x1 <= x0 || y1 <= y0 || x1 > fw + 2 || y1 > fh + 2)
      throw new AgentRefused(`The region must be (x0, y0, x1, y1) inside the ${fw}x${fh} coordinate frame, with x1 > x0 and y1 > y0.`);
    const { width: rw, height: rh } = raw.getSize();
    const k = rw / fw;
    const left = Math.min(rw - 1, Math.round(x0 * k)), top = Math.min(rh - 1, Math.round(y0 * k));
    const rect = { x: left, y: top, width: Math.max(1, Math.min(rw - left, Math.round((Math.min(x1, fw) - x0) * k))), height: Math.max(1, Math.min(rh - top, Math.round((Math.min(y1, fh) - y0) * k))) };
    const fit = Math.min(1280 / rect.width, 800 / rect.height, 4) * scale;
    const img = raw.crop(rect).resize({ width: Math.max(1, Math.round(rect.width * fit)), height: Math.max(1, Math.round(rect.height * fit)) });
    const s = img.getSize();
    return { data: img.toPNG().toString("base64"), note: `Zoomed into (${x0}, ${y0}) to (${x1}, ${y1}) of the ${fw}x${fh} coordinate frame: this image is ${s.width}x${s.height}. Coordinates for clicks are still in the ${fw}x${fh} frame.` };
  }

  /** A chat's question for you about this tab is waiting (its card), or answered. */
  agentWaiting(key: string, waiting: boolean) {
    const id = this.ownTab(key);
    if (id != null) this.agentState(id, waiting ? "waiting" : "idle");
  }

  /** Closes the tabs a key has (Percy's, when he is switched off). */
  closeOwn(key: string) {
    for (const id of this.ownTabs(key)) this.close(id);
    this.plans.delete(key);
    this.seenMode.delete(key);
  }

  /** The chat closed: its tab stays, as an ordinary tab. */
  releaseKey(key: string) {
    const current = this.current.get(key);
    this.current.delete(key);
    for (const [id, o] of [...this.owners]) {
      if (o.key !== key) continue;
      o.control.abort();
      if (o.idle) clearTimeout(o.idle);
      this.owners.delete(id);
      const scope = this.membership.get(id)?.scope;
      if (scope && !scope.startsWith("starting:") && (current == null || current === id)) this.lastTab.set(scope, id);
      const t = this.tabs.get(id);
      if (t) t.tab.agent = null;
    }
    this.plans.delete(key);
    this.seenMode.delete(key);
    this.changed();
  }

  /** The window closed: every tab goes. */
  dispose() {
    clearTimeout(this.trimTimer);
    this.front.shown = false;
    for (const id of [...this.membership.keys()]) this.close(id);
  }
}

const hostOf = (u: string) => {
  try {
    return new URL(u).host;
  } catch {
    return u;
  }
};
