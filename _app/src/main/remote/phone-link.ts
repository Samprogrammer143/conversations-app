// The PC's end of the phone link. The app keeps one connection to the relay (see
// shared/relay-link.ts) and answers its workspace's allowed phones with the same handlers
// the window uses, so the phone can do what the window does, minus what only makes sense
// at this PC (REMOTE_CHANNELS). What the window hears (broadcast) the phones hear too.
//
// Shared through the chat repository, like everything else a workspace's PCs agree on:
//   _devices/relay.json         { url, room }: where the relay is, and this workspace's room
//   _devices/keys/<pc>.json     each PC's public key, which the phone encrypts to
//   _devices/phones/<id>.json   each phone a PC allowed: its key, name, who allowed it
// A phone asks every PC that's on; one Allow lets it in on all of them (they read the file).

import fs from "node:fs";
import path from "node:path";
import { appDataDir, repoDir, syncDir } from "../paths";
import { log as appLog } from "../log";

const log = (m: string) => appLog("phone", m);
/** A ring nobody could hear any more isn't kept for a phone that was off. */
const RING_TTL_S = 45;
import { runEngineSerial } from "../sync/engine-bridge";
import { RelayLink, type LinkState, type Peer } from "../../shared/relay-link";
import { namesPrivate, withoutPrivate } from "./private-guard";
import type { PhoneMessage } from "../../shared/phone-news";
import { b64u, idOf, loadIdentity, newIdentity, open, pairingCode, ReplayGuard, seal, unb64u, type Identity, type StoredIdentity } from "../../shared/relay-crypto";

/** The relay a workspace's first PC sets up its room on (relay/, on Cloudflare). Empty: the phone link stays off. */
export const DEFAULT_RELAY_URL = "wss://conversations-relay.conversations-relay.workers.dev";

/** What a phone can ask for. Not: pickers and folders on this PC, restarts, windows, workspace switching. */
export const REMOTE_CHANNELS = new Set([
  "app:info",
  "list:sidebar",
  "list:conversations",
  "list:detail",
  "list:items",
  "list:markSeen",
  "list:search",
  "list:image",
  // Images in a chat (only from its own project folders, its copy and Codex's, as on the PC).
  "list:inlineImage",
  "edit:apply",
  "sync:status",
  "sync:now",
  "chat:send",
  "chat:stop",
  "chat:respond",
  "chat:answer",
  "chat:setModel",
  "chat:setEffort",
  "chat:commands",
  "chat:setPermissionMode",
  "chat:bypassBlocked",
  "chat:status",
  "chat:agent",
  "chat:stopAgent",
  "chat:models",
  "chat:pending",
  "chat:usage",
  // /mcp as a sheet; its sign-in opens on the phone and finishes by pasting the last address.
  "chat:mcp",
  "chat:mcpAction",
  // ChatGPT's plan usage, beside Claude's, in the phone's Settings.
  "codex:usage",
  "codex:account",
  "agy:usage",
  "agy:account",
  "chat:cancelResume",
  "chat:goal",
  "chat:resumes",
  // Its own copy: the bar, the review, merge and discard.
  "copy:can",
  "copy:get",
  "copy:diff",
  "copy:merge",
  "copy:discard",
  "settings:get",
  "composer:load",
  "workspace:list",
  "workspace:rename",
  // Who is in the workspace, and the servers your chats run on (to look at).
  "workspace:team",
  "server:list",
  // Percy, whole: his chat, his page and its settings (his Telegram is set up on the PC).
  "percy:state",
  "percy:brief",
  "percy:set",
  "percy:write",
  // The pictures you sent him, for his chat.
  "percy:image",
  "percy:react",
  "percy:retry",
  "percy:decide",
  "percy:cancelJob",
  "percy:startJob",
  "percy:undo",
  "percy:editPoint",
  "percy:stopEye",
  "percy:setBounds",
  "percy:forgetOrder",
  "percy:endAway",
  "percy:plans",
  "percy:apps",
  "percy:browser",
  "percy:setAwake",
  "percy:checkApps",
  "percy:againApp",
  "percy:snooze",
  "percy:hidden",
  "percy:hide",
  // (Not percy:callKey: the key is put in at the PC, and no phone hears it.)
  "percy:call",
  "percy:callEnd",
  "percy:callWords",
  "percy:telegram",
  // Connections: your apps and who may use them. A sign-in opens on this PC. (Not connections:other,
  // which can start a program here, nor signing in to a model.)
  "connections:list",
  "connections:asks",
  "connections:notNow",
  "connections:again",
  "connections:suggestions",
  "connections:search",
  "connections:logo",
  "connections:connect",
  "connections:signIn",
  "connections:remove",
  "connections:tools",
  "connections:setModel",
  "guide:accounts",
  // Automations: look, run now, pause (made and changed on the PC).
  "auto:list",
  "auto:update",
  "auto:run",
  "auto:reviewed",
  // Which project a chat is in, and a project's files on this PC (where they go is picked on the PC).
  "project:sortApply",
  "project:sortUndo",
  "follow:view",
  "follow:count",
  "follow:look",
  "follow:add",
  "follow:stop",
  "follow:bring",
  "follow:askOther",
  "follow:cancelAsk",
  "follow:sync",
  // Another PC wants to join: you say so on the phone, with your fingerprint (Figma C1 to C5).
  "guide:pairing",
  "guide:answer",
  "guide:approve",
  "guide:decline",
  // "Needs you": what finished, and that you've seen it.
  "phone:news",
  "phone:newsSeen",
]);

/**
 * Why a phone can't make this call, though the channel is open to it; null when it can. A phone
 * can't run "!" shell commands, nor start a chat in any folder of this PC: new chats start in a
 * project the PC already has.
 */
export function remoteRefusal(channel: string, args: unknown[]): string | null {
  if (channel === "chat:commands" && args[2]) return "Commands in another folder are listed on the PC";
  if (channel === "chat:mcp" && args[2]) return "Servers for another folder are listed on the PC";
  if (channel === "copy:can" && args[1]) return "A chat in a new folder starts on the PC";
  if (channel === "auto:update") {
    // When it runs, on which model and how freely; what it does and where is changed on the PC.
    const patch = args[1];
    if (!patch || typeof patch !== "object" || Object.keys(patch).some((k) => !["paused", "schedule", "model", "permissionMode"].includes(k))) return "Automations are changed on the PC";
  }
  if (channel === "chat:send") {
    const opts = (args[2] ?? {}) as { shell?: unknown; folder?: unknown };
    if (opts.shell) return "Shell commands only run from the PC";
    if (opts.folder) return "A chat in a new folder starts on the PC";
  }
  return null;
}

/** What a phone hears. */
export const REMOTE_EVENTS = new Set(["index-changed", "sync-status", "chat-status", "chat-returned", "chat-pending", "usage", "alert", "settings-changed", "codex-usage", "codex-account", "agy-account", "chat-resume", "model-switched", "mode-switched", "copy-changed", "percy", "percy-brief", "automations-changed", "team-changed", "servers", "follow", "pairing", "phone-news", "connections"]);

/** A channel's phone version, when it has one (the same call, but nothing opens on the PC). */
export const phoneVersion = (channel: string) => `${channel}#phone`;

export interface PhoneRecord {
  id: string;
  key: string;
  name: string;
  allowedBy: string;
  allowedAt: string;
}

export interface RelayConfig {
  url: string;
  room: string;
}

export interface PhoneLinkStatus {
  state: LinkState | "off";
  /** Why it's off: no relay address yet, or it hasn't started. */
  reason?: string;
  phones: { id: string; name: string; allowedAt: string; online: boolean }[];
}

type Handler = (...args: unknown[]) => unknown;

interface Options {
  handlers: Map<string, Handler>;
  /** Shows "Allow this phone?"; true when allowed. */
  askAllow(req: { name: string; code: string; /** Allowed already on this PC of yours (asked here once too). */ allowedOn: string | null }): Promise<boolean>;
  /** In a team: whose PC this is (by its name), when it's someone else's than this one. Their phones aren't asked about here. */
  someoneElses?(pc: string): string | null;
  /** Other people's PCs are in this room too: a no here is only this PC's. */
  shared?(): boolean;
  /** The relay's address when this workspace has none yet (a first PC): settings, else the built-in one. */
  relayUrl(): string | null;
  /** (Tests) A relay on this PC instead of the workspace's own. */
  localRelay?(): string | null;
  onStatus?(s: PhoneLinkStatus): void;
  /** "Keep this PC awake for my phone" (Figma M12, D2): on or off, kept by the phone link. */
  onKeepAwake?(on: boolean): void;
  /** Whether this PC runs on its battery now (keeping awake only counts when plugged in). */
  onBattery?(): boolean;
  /** The chats Claude is working in on this PC now (their titles), for the phone's warning. */
  runningChats?(): string[];
  /** Sleep or shut down this PC (Figma M12a/b); resolves once it has been asked of the system. */
  power?(action: "sleep" | "shutdown"): Promise<{ ok: boolean; err?: string }>;
  /** The chats kept private on this PC (ids in lower case): a phone never hears of them. */
  privateChats?(): ReadonlySet<string>;
  /** What a phone wants to be told about, and where a push reaches it (phone-news.ts). */
  notify?(phone: string, v: Record<string, unknown>): void;
  /** The phones allowed here now. */
  allowed?(phones: string[]): void;
  /** What came of a push. */
  pushed?(phone: string, token: string, how: "ok" | "gone"): void;
  /** The key a phone seals with; and what it says of a ring of Percy's. */
  keyOf?(phone: string): string | null;
  rang?(ring: unknown, what: unknown): void;
  /** Where that phone is, for Percy (null: it no longer says). */
  placed?(phone: string, place: unknown): void;
  /** Percy's chat is on a phone's screen, or no longer on any. */
  percyOpen?(on: boolean): void;
  /** The link to the relay is open (again). */
  opened?(): void;
  /** In a team's workspace, its PCs talk to each other too (turns.ts); null: they don't. */
  pcs?: {
    on(): boolean;
    message(pc: LinkedPc, body: unknown): void;
    /** Who is there changed, or the link opened or closed. */
    changed(): void;
    /** Another PC may have joined: look at GitHub soon. */
    look(): void;
  };
}

/** Another PC of the workspace, known by the key it put in the repository. */
export interface LinkedPc {
  device: string;
  slug: string;
  name: string;
  key: string;
}

/** This PC's own phone-link settings (not the repository's: each PC decides for itself). */
interface LinkSettings {
  keepAwake: boolean;
}
const settingsPath = () => path.join(appDataDir(), "phone-link-settings.json");

function readJson<T>(p: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8")) as T;
  } catch {
    return null;
  }
}

/** This PC's name and file name in the repository, as the sync engine has them. */
function thisPc(): { name: string; slug: string | null } {
  const c = readJson<{ machine?: string; slug?: string }>(path.join(syncDir(), "config.json")) ?? {};
  return { name: c.machine || (process.env.COMPUTERNAME ?? "This PC"), slug: c.slug ?? null };
}

const devicesDir = () => path.join(repoDir(), "_devices");

export function readRelayConfig(): RelayConfig | null {
  const c = readJson<RelayConfig>(path.join(devicesDir(), "relay.json"));
  return c && typeof c.url === "string" && typeof c.room === "string" ? c : null;
}

export function readPhones(): PhoneRecord[] {
  const dir = path.join(devicesDir(), "phones");
  const out: PhoneRecord[] = [];
  try {
    for (const f of fs.readdirSync(dir)) {
      const r = f.endsWith(".json") ? readJson<PhoneRecord>(path.join(dir, f)) : null;
      if (r && typeof r.id === "string" && typeof r.key === "string" && f === `${r.id}.json`) out.push(r);
    }
  } catch {}
  return out;
}

export async function writeDevices(changes: { path: string; value: unknown; onlyIfAbsent?: boolean }[], message: string): Promise<{ ok: boolean; err?: string }> {
  const b64 = Buffer.from(JSON.stringify(changes), "utf8").toString("base64");
  const r = await runEngineSerial<{ ok: boolean; err?: string }>(["devices-write", "--json", "--changes", b64, "--message", message]);
  return r.json ?? { ok: false, err: r.stderr.split("\n")[0] || "the sync engine didn't answer" };
}

/** A phone's request to be allowed, as GitHub has it now (the phone writes it before asking). */
async function readRequestFresh(id: string): Promise<{ key?: string; name?: string } | null> {
  const r = await runEngineSerial<{ ok: boolean; value?: { key?: string; name?: string } | null }>(["devices-read", "--json", "--fresh", "--path", `requests/${id}.json`]);
  return r.json?.ok ? (r.json.value ?? null) : null;
}

/**
 * Which phones this PC itself trusts: ones you allowed here (in this PC's own dialog), and ones
 * you took off here. Kept on this PC, not in the repository: a phone (or anyone with the GitHub
 * sign-in) that writes itself back into _devices/phones isn't let in here without asking you.
 */
interface Trust {
  trusted: string[];
  removed: string[];
}
const trustPath = () => path.join(appDataDir(), "phone-link-trust.json");
function loadTrust(): Trust {
  const t = readJson<Trust>(trustPath());
  return { trusted: Array.isArray(t?.trusted) ? t.trusted : [], removed: Array.isArray(t?.removed) ? t.removed : [] };
}
function saveTrust(t: Trust) {
  fs.writeFileSync(trustPath(), JSON.stringify(t, null, 2));
}

/** A name from a phone, fit to show in a dialog: one line, no control characters. */
export function cleanName(name: unknown): string {
  const s = String(name ?? "")
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);
  return s || "Phone";
}

async function identity(): Promise<Identity> {
  const p = path.join(appDataDir(), "phone-link-key.json");
  let s = readJson<StoredIdentity>(p);
  if (!s || s.v !== 1) {
    s = await newIdentity();
    fs.writeFileSync(p, JSON.stringify(s), { mode: 0o600 });
  }
  return loadIdentity(s);
}

export class PhoneLink {
  private link: RelayLink | null = null;
  private me: Identity | null = null;
  private phones = new Map<string, PhoneRecord>();
  private listening = new Set<string>();
  private asking = new Map<string, Promise<boolean>>();
  /** One pairing (the check on GitHub and "Allow this phone?") at a time. */
  private dialogOpen = false;
  private trust = loadTrust();
  private settings: LinkSettings = { keepAwake: false, ...(readJson<LinkSettings>(settingsPath()) ?? {}) };
  /** Phones allowed in the repository (by any PC); `phones` holds only those this PC trusts too. */
  private allowedAnywhere = new Map<string, PhoneRecord>();
  /** When GitHub was last asked for requests (at most every 15 s), and phones it had none for. */
  private lastRequestFetch = 0;
  private noRequestUntil = new Map<string, number>();
  /** Each listening phone's session (from "welcome"): calls must carry it, so one recorded earlier can't be played again after a restart. */
  private sessions = new Map<string, string>();
  private peers: Peer[] = [];
  private status: PhoneLinkStatus = { state: "off", reason: "starting", phones: [] };
  private config: RelayConfig | null = null;
  private pcs = new Map<string, LinkedPc>();

  constructor(private o: Options) {}
  /** Phones with Percy's chat on their screen now. */
  private atPercy = new Set<string>();
  private percySeen(phone: string, on: boolean) {
    const before = this.atPercy.size > 0;
    if (on) this.atPercy.add(phone);
    else this.atPercy.delete(phone);
    // (Said again while it's open: what he wrote meanwhile is read.)
    if (on || before !== this.atPercy.size > 0) this.o.percyOpen?.(this.atPercy.size > 0);
  }
  /** A phone no longer listens. */
  private gone(phone: string) {
    this.listening.delete(phone);
    if (this.atPercy.has(phone)) this.percySeen(phone, false);
  }
  /** Phones said no to here since Pigeon started, in a team's workspace. */
  private refused = new Set<string>();

  current(): PhoneLinkStatus {
    return this.status;
  }

  private emit(state?: LinkState | "off", reason?: string) {
    const online = new Set(this.peers.map((p) => p.device));
    this.status = {
      state: state ?? this.status.state,
      reason: state === "off" ? reason : undefined,
      phones: [...this.phones.values()].map((p) => ({ id: p.id, name: p.name, allowedAt: p.allowedAt, online: online.has(p.id) })),
    };
    this.o.onStatus?.(this.status);
  }

  /** The allowed phones from the repository, keeping only those this PC trusts as well. */
  private readTrusted(): Map<string, PhoneRecord> {
    this.allowedAnywhere = new Map(readPhones().map((p) => [p.id, p]));
    const mine = new Set(this.trust.trusted);
    const gone = new Set(this.trust.removed);
    return new Map([...this.allowedAnywhere].filter(([id]) => mine.has(id) && !gone.has(id)));
  }

  /** A phone's request on GitHub: fetched at most every 15 s; in between, the copy the last fetch brought. */
  private async request(id: string): Promise<{ key?: string; name?: string } | null> {
    if ((this.noRequestUntil.get(id) ?? 0) > Date.now()) return null;
    let req: { key?: string; name?: string } | null;
    if (Date.now() - this.lastRequestFetch < 15_000) req = readJson(path.join(devicesDir(), "requests", `${id}.json`));
    else {
      this.lastRequestFetch = Date.now();
      req = await readRequestFresh(id);
    }
    if (!req) this.noRequestUntil.set(id, Date.now() + 20_000);
    return req;
  }

  /** This PC's id on the relay, once it has one. */
  device(): string | null {
    return this.me?.id ?? null;
  }
  isOpen(): boolean {
    return this.link?.state === "open";
  }
  /** The workspace's other PCs on the relay now. */
  pcsHere(): LinkedPc[] {
    const here = new Set(this.peers.map((p) => p.device));
    return [...this.pcs.values()].filter((p) => here.has(p.device));
  }
  pc(device: string): LinkedPc | null {
    return this.pcs.get(device) ?? null;
  }
  sendPc(device: string, body: unknown): Promise<boolean> {
    return this.pcs.has(device) && this.link ? this.link.send(device, body) : Promise.resolve(false);
  }

  /** The other PCs' keys from the repository, only in a team's workspace; each must match the id it goes by. */
  private async readPcs() {
    const next = new Map<string, LinkedPc>();
    if (this.o.pcs?.on()) {
      const dir = path.join(devicesDir(), "keys");
      const mine = thisPc().slug;
      let names: string[] = [];
      try {
        names = fs.readdirSync(dir).filter((f) => f.endsWith(".json"));
      } catch {}
      for (const f of names) {
        const slug = f.slice(0, -5);
        const r = readJson<{ name?: unknown; key?: unknown; device?: unknown }>(path.join(dir, f));
        if (slug === mine || typeof r?.key !== "string" || typeof r.device !== "string") continue;
        const known = this.pcs.get(r.device);
        const ok = known?.key === r.key || (await idOf(r.key).catch(() => null)) === r.device;
        if (ok && !this.phones.has(r.device)) next.set(r.device, { device: r.device, slug, name: cleanName(r.name), key: r.key });
      }
    }
    for (const [device, p] of this.pcs) if (next.get(device)?.key !== p.key) this.link?.forget(device);
    const same = next.size === this.pcs.size && [...next.keys()].every((d) => this.pcs.has(d));
    this.pcs = next;
    if (!same) this.o.pcs?.changed();
  }

  /** Someone not known here writes: in a team, a PC that has just joined, whose key a look at GitHub brings (at most every 30 s). */
  private strangerAt = 0;
  private stranger() {
    if (!this.o.pcs?.on() || Date.now() - this.strangerAt < 30_000) return;
    this.strangerAt = Date.now();
    this.o.pcs.look();
  }

  /** This PC's key isn't in the repository (saving it failed, or was undone): saved again, or no other PC would know it. */
  private keySavedAt = 0;
  private async keepKey() {
    const pc = thisPc();
    if (!this.me || !this.link || !pc.slug || Date.now() - this.keySavedAt < 60_000) return;
    if (!fs.existsSync(devicesDir()) || fs.existsSync(path.join(devicesDir(), "keys", `${pc.slug}.json`))) return;
    this.keySavedAt = Date.now();
    const w = await writeDevices([{ path: `keys/${pc.slug}.json`, value: { name: pc.name, key: this.me.publicKey, device: this.me.id } }], `Devices: phone link for ${pc.name}`);
    log(w.ok ? "saved this PC's key again" : `couldn't save this PC's key (${w.err})`);
  }

  /** Re-reads the allowed phones (after a sync brought changes). */
  refresh() {
    void this.keepKey();
    void this.readPcs();
    const next = this.readTrusted();
    for (const id of this.phones.keys()) if (!next.has(id)) {
      this.gone(id);
      this.link?.forget(id);
    }
    this.phones = next;
    this.o.allowed?.([...next.keys()]);
    const cfg = this.where();
    if (this.link && cfg && (cfg.url !== this.config?.url || cfg.room !== this.config?.room)) {
      log("phone link: the relay's address or room changed; connecting again");
      this.stop();
      void this.start();
      return;
    }
    this.emit();
  }

  /** Whether to keep this PC awake for phones (applied by main.ts while plugged in). */
  keepAwake(): boolean {
    return this.settings.keepAwake;
  }

  private setKeepAwake(on: boolean) {
    this.settings = { ...this.settings, keepAwake: on };
    fs.writeFileSync(settingsPath(), JSON.stringify(this.settings, null, 2));
    this.o.onKeepAwake?.(on);
  }

  private where(): RelayConfig | null {
    const c = readRelayConfig();
    const local = c && this.o.localRelay?.();
    return local ? { ...c, url: local } : c;
  }

  async start() {
    this.o.onKeepAwake?.(this.settings.keepAwake);
    try {
      this.me = await identity();
      const pc = thisPc();
      let cfg = this.where();
      const writes: { path: string; value: unknown; onlyIfAbsent?: boolean }[] = [];
      if (!cfg) {
        const url = this.o.relayUrl();
        if (!url) return this.emit("off", "no relay address");
        cfg = { url, room: b64u(globalThis.crypto.getRandomValues(new Uint8Array(18))) };
        writes.push({ path: "relay.json", value: cfg, onlyIfAbsent: true });
      }
      if (pc.slug) {
        const mine = readJson<{ key?: string }>(path.join(devicesDir(), "keys", `${pc.slug}.json`));
        if (mine?.key !== this.me.publicKey) writes.push({ path: `keys/${pc.slug}.json`, value: { name: pc.name, key: this.me.publicKey, device: this.me.id } });
      }
      if (writes.length) {
        const w = await writeDevices(writes, `Devices: phone link for ${pc.name}`);
        if (!w.ok) log(`couldn't save ${writes.map((x) => x.path).join(", ")} (${w.err}); trying again after a sync`);
        // Another PC may have made the room first: use the one GitHub has.
        cfg = this.where() ?? cfg;
      }
      this.config = cfg;
      this.phones = this.readTrusted();
      await this.readPcs();
      this.link = new RelayLink({
        url: cfg.url,
        room: cfg.room,
        me: this.me,
        kind: "pc",
        name: pc.name,
        acceptIntroductions: true,
        onStranger: () => this.stranger(),
        keyFor: (d) => this.phones.get(d)?.key ?? this.pcs.get(d)?.key ?? null,
        onMessage: (from, body, introduced) => void this.message(from, body, introduced),
        onPeers: (peers) => {
          this.peers = peers;
          for (const id of this.listening) if (!peers.some((p) => p.device === id)) this.gone(id);
          this.emit();
          this.o.pcs?.changed();
        },
        onState: (s) => {
          this.emit(s);
          this.o.pcs?.changed();
          if (s === "open") this.o.opened?.();
        },
        onPushed: (ref, how) => {
          const [phone, token] = this.pushes.get(ref) ?? [];
          this.pushes.delete(ref);
          if (phone && token && how !== "failed") this.o.pushed?.(phone, token, how);
          else if (how === "failed") log("a push didn't go out");
        },
        onSaid: (from, data) => void this.said(from, data),
        log: (m) => log(`${m}`),
      });
      this.link.start();
      log(`connecting to ${cfg.url} as ${this.me.id}`);
    } catch (e) {
      log(`couldn't start (${(e as Error).message})`);
      this.emit("off", (e as Error).message);
    }
  }

  stop() {
    this.link?.stop();
    this.link = null;
    for (const id of [...this.listening]) this.gone(id);
    this.emit("off", "stopped");
  }

  /** Pushes on their way, by number: which phone and address each went to. */
  private pushes = new Map<string, [phone: string, token: string]>();
  private pushNo = 0;
  /** Something for one phone's notifications: over the link when it's connected, and as a push (sealed for it alone) when it has an address. */
  async tellPhone(phone: string, to: { token: string | null; key: string | null }, m: PhoneMessage, urgent: boolean) {
    if (!this.link || !this.phones.has(phone)) return;
    if (m.k === "ring") m = { ...m, device: this.me?.id, say: this.sayAt(phone) };
    if (this.listening.has(phone)) void this.link.send(phone, { k: "push", m });
    if (!to.token || !to.key) return;
    try {
      const key = await globalThis.crypto.subtle.importKey("raw", unb64u(to.key) as BufferSource, "AES-GCM", false, ["encrypt"]);
      const ref = String(++this.pushNo);
      const full = m.k === "show" ? { ...m, news: { ...m.news, device: this.me?.id } } : m;
      const sealed = await seal(key, full);
      if (!this.link?.push(ref, to.token, sealed, urgent, m.k === "ring" || m.k === "hush" ? RING_TTL_S : undefined)) return;
      this.pushes.set(ref, [phone, to.token]);
      if (this.pushes.size > 200) this.pushes.delete(this.pushes.keys().next().value!);
    } catch (e) {
      log(`a push couldn't be made (${(e as Error).message})`);
    }
  }

  /** This phone's app is connected now. */
  here(phone: string): boolean {
    return this.listening.has(phone) && this.peers.some((p) => p.device === phone);
  }
  /** Where a phone's own code answers a ring while its app is closed. */
  private sayAt(phone: string): string | undefined {
    const c = this.config;
    return c && this.me ? `${c.url.replace(/^ws/, "http").replace(/\/+$/, "")}/room/${c.room}/say?to=${this.me.id}&from=${phone}` : undefined;
  }
  private saidBefore = new ReplayGuard(500);
  private async said(from: string, data: string) {
    const k = this.phones.has(from) ? this.o.keyOf?.(from) : null;
    if (!k) return;
    try {
      const key = await globalThis.crypto.subtle.importKey("raw", unb64u(k) as BufferSource, "AES-GCM", false, ["decrypt"]);
      const m = (await open(key, data, this.saidBefore)) as { ring?: unknown; what?: unknown; place?: unknown } | null;
      if (m && "place" in m) this.o.placed?.(from, m.place);
      else this.o.rang?.(m?.ring, m?.what);
    } catch (e) {
      log(`what a phone said didn't open (${(e as Error).message})`);
    }
  }

  /** Something the window hears: phones that are listening hear it too. */
  broadcast(event: string, payload: unknown) {
    if (!this.link || !this.listening.size || !REMOTE_EVENTS.has(event)) return;
    const seen = withoutPrivate(payload, this.o.privateChats?.() ?? new Set());
    if (seen === undefined && payload !== undefined) return;
    for (const id of this.listening) void this.link.send(id, { k: "event", ev: event, payload: seen });
  }

  /** Takes a phone off the allowed list, on every PC. */
  async removePhone(id: string): Promise<{ ok: boolean; err?: string }> {
    const p = this.phones.get(id);
    if (!p) return { ok: true };
    // Refused here for good, even if it writes itself back into the repository.
    this.trust = { trusted: this.trust.trusted.filter((x) => x !== id), removed: [...new Set([...this.trust.removed, id])] };
    saveTrust(this.trust);
    const r = await writeDevices([{ path: `phones/${id}.json`, value: null }], `Devices: removed ${p.name}`);
    this.refresh();
    return r;
  }

  private async message(from: string, body: unknown, introduced: string | null) {
    const link = this.link;
    if (!link || !body || typeof body !== "object") return;
    const m = body as { k?: string; id?: string; ch?: string; args?: unknown[]; name?: string };
    if (introduced) {
      // A phone that isn't allowed can only ask to be.
      if (m.k === "pair") await this.pair(from, introduced, cleanName(m.name));
      return;
    }
    // Another PC of the workspace: it takes turns with this one, and can't ask what a phone can.
    if (!this.phones.has(from)) {
      const pc = this.pcs.get(from);
      if (pc && this.o.pcs?.on()) this.o.pcs.message(pc, body);
      return;
    }
    if (m.k === "pair") {
      // Already allowed (another PC said yes, or a second ask).
      await link.send(from, { k: "pair-result", ok: true });
    } else if (m.k === "hello") {
      this.listening.add(from);
      const session = b64u(globalThis.crypto.getRandomValues(new Uint8Array(12)));
      this.sessions.set(from, session);
      await link.send(from, { k: "welcome", pc: thisPc().name, session });
    } else if (m.k === "bye") {
      this.gone(from);
      this.sessions.delete(from);
    } else if (m.k === "pc" && typeof m.id === "string" && this.sessions.has(from) && (m as { s?: unknown }).s === this.sessions.get(from)) {
      // The phone's settings for this PC (M12): keep awake, and taking the phone off.
      const op = (m as { op?: unknown }).op;
      const reply = (r: { ok: boolean; value?: unknown; err?: string }) => link.send(from, { k: "ret", id: m.id, ...r });
      if (op === "status") return void reply({ ok: true, value: { keepAwake: this.settings.keepAwake, onBattery: this.o.onBattery?.() ?? false, running: this.o.runningChats?.() ?? [] } });
      if (op === "power") {
        const action = (m as { action?: unknown }).action;
        if ((action !== "sleep" && action !== "shutdown") || !this.o.power) return void reply({ ok: false, err: "This PC can't do that" });
        log(`the phone asked this PC to ${action === "sleep" ? "sleep" : "shut down"}`);
        // Answered first: once the PC sleeps or shuts down, nothing more goes out.
        await reply({ ok: true });
        setTimeout(() => void this.o.power!(action), 1500);
        return;
      }
      if (op === "keep-awake") {
        this.setKeepAwake((m as { on?: unknown }).on === true);
        return void reply({ ok: true, value: { keepAwake: this.settings.keepAwake } });
      }
      if (op === "forget-me") {
        // The phone took itself off: gone from the repository and from this PC's trusted list (it may ask again).
        const p = this.phones.get(from);
        this.trust = { trusted: this.trust.trusted.filter((x) => x !== from), removed: this.trust.removed };
        saveTrust(this.trust);
        this.gone(from);
        this.sessions.delete(from);
        await reply({ ok: true });
        if (p) await writeDevices([{ path: `phones/${from}.json`, value: null }], `Devices: ${p.name} took itself off`);
        this.refresh();
        return;
      }
      if (op === "notify") {
        this.o.notify?.(from, m as Record<string, unknown>);
        return void reply({ ok: true });
      }
      if (op === "rang") {
        // (The same comes through the relay from the phone's own code: the first to arrive counts.)
        this.o.rang?.((m as { ring?: unknown }).ring, (m as { what?: unknown }).what);
        return void reply({ ok: true });
      }
      return void reply({ ok: false, err: "unknown" });
    } else if (m.k === "call" && typeof m.id === "string" && typeof m.ch === "string") {
      const reply = (r: { ok: boolean; value?: unknown; err?: string }) => link.send(from, { k: "ret", id: m.id, ...r });
      if (!this.sessions.has(from) || (m as { s?: unknown }).s !== this.sessions.get(from)) return void reply({ ok: false, err: "stale-session" });
      if (m.ch === "phone:percyOpen") {
        this.percySeen(from, (m.args as unknown[] | undefined)?.[0] === true);
        return void reply({ ok: true, value: null });
      }
      const fn = REMOTE_CHANNELS.has(m.ch) ? (this.o.handlers.get(phoneVersion(m.ch)) ?? this.o.handlers.get(m.ch)) : undefined;
      if (!fn) return void reply({ ok: false, err: `"${m.ch}" can't be used from a phone` });
      const args = Array.isArray(m.args) ? m.args : [];
      const refused = remoteRefusal(m.ch, args);
      if (refused) return void reply({ ok: false, err: refused });
      const secret = this.o.privateChats?.() ?? new Set<string>();
      if (namesPrivate(args, secret)) return void reply({ ok: false, err: "This chat is private: it's only on its PC" });
      try {
        const value = withoutPrivate(await fn(...args), secret);
        await reply({ ok: true, value: value === undefined ? null : value });
      } catch (e) {
        await reply({ ok: false, err: (e as Error).message || String(e) });
      }
    }
  }

  private async pair(from: string, key: string, name: string) {
    const cfg = this.config;
    const link = this.link;
    if (!cfg || !link) return;
    if (this.trust.removed.includes(from)) return void link.send(from, { k: "pair-result", ok: false, err: "Removed on this PC" }, { theirKey: key });
    // (A final no would stop the phone asking its owner's own PC; it isn't asked about here again.)
    const notHere = { k: "pair-result", ok: false, pending: true, err: "not-here" };
    if (this.refused.has(from)) return void link.send(from, notHere, { theirKey: key });
    let pending = this.asking.get(from);
    if (!pending) {
      if (this.dialogOpen) {
        log(`a phone asked to be allowed while another is being asked about; it asks again shortly`);
        return void link.send(from, { k: "pair-result", ok: false, pending: true, err: "busy" }, { theirKey: key });
      }
      this.dialogOpen = true;
      pending = (async () => {
        try {
          // Allowed on another PC (the repository says so, with this very key): asked here once too.
          // Otherwise only a phone that wrote its request into the chat repository (which the relay can't)
          // is asked about, and only with the key it wrote there: a relay can't swap in a key of its own.
          const elsewhere = readPhones().find((p) => p.id === from);
          const known = elsewhere?.key === key ? elsewhere : null;
          if (!known) {
            const req = await this.request(from);
            if (!req || req.key !== key) {
              log(`a phone asked to be allowed with no matching request on GitHub; not asked`);
              return "no-request" as const;
            }
          }
          // (Allowed by someone else on their own PC: it's their phone, and this PC isn't theirs.)
          const theirs = known ? this.o.someoneElses?.(known.allowedBy) : null;
          if (theirs) return "theirs" as const;
          const code = await pairingCode(key, cfg.room);
          log(`"${name}" asks to be allowed (code ${code})${known ? `, allowed already on ${known.allowedBy}` : ""}`);
          if (!(await this.o.askAllow({ name, code, allowedOn: known ? cleanName(known.allowedBy) : null }))) return false;
          // Its owner said yes on their PC while this was being asked.
          const since = readPhones().find((p) => p.id === from);
          if (since && this.o.someoneElses?.(since.allowedBy)) return "theirs" as const;
          const pc = thisPc();
          const rec: PhoneRecord = known ?? { id: from, key, name, allowedBy: pc.name, allowedAt: new Date().toISOString() };
          if (!known) {
            const w = await writeDevices([{ path: `phones/${from}.json`, value: rec }, { path: `requests/${from}.json`, value: null }], `Devices: ${pc.name} allowed ${name}`);
            if (!w.ok) {
              log(`couldn't save the allowed phone (${w.err})`);
              return "unsaved" as const;
            }
          }
          this.trust = { trusted: [...new Set([...this.trust.trusted, from])], removed: this.trust.removed };
          saveTrust(this.trust);
          this.allowedAnywhere.set(from, rec);
          this.phones.set(from, rec);
          this.emit();
          return true;
        } finally {
          this.dialogOpen = false;
        }
      })().finally(() => setTimeout(() => this.asking.delete(from), 2000)) as Promise<boolean>;
      this.asking.set(from, pending);
    }
    const ok = (await pending) as boolean | "no-request" | "theirs" | "unsaved";
    if (ok === false && this.o.shared?.()) {
      this.refused.add(from);
      return void link.send(from, notHere, { theirKey: key });
    }
    await link.send(
      from,
      ok === true ? { k: "pair-result", ok: true } : ok === "no-request" ? { k: "pair-result", ok: false, pending: true, err: "no-request" } : ok === "unsaved" ? { k: "pair-result", ok: false, pending: true, err: "not-saved" } : ok === "theirs" ? { k: "pair-result", ok: false, err: "This is someone else's PC. Your phone works with your own PCs." } : { k: "pair-result", ok: false, err: "Not allowed on the PC" },
      { theirKey: key },
    );
  }
}
