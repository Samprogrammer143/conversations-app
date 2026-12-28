// Settings > Connections > Apps, as one list of yours: what you connected in Pigeon, the servers of
// your Claude Code settings, and what your Claude and ChatGPT accounts hold. Every model and Percy
// can use every app, whichever way it is reached; which way that is, is picked here and never asked:
// Pigeon's own sign-in where the app lets it register, else the account of yours that may sign in.

import fs from "node:fs";
import path from "node:path";
import type { AppAccount, AppOffer, AppState, AppTools, ConnectedApp, ConnectResult, FoundApp, Suggestions } from "../../shared/connections";
import type { GuideCompany } from "../../shared/guide";
import type { AppView } from "../../percy/types";
import { appsPort, type ClaudeApp, type ClaudeSide, type Hub } from "../percy/apps";
import type { AppPort } from "../percy/ports";
import { writeWhole } from "../percy/sync";
import { discover } from "../mcp-hub/oauth";
import { OnlyKnownApps, type McpHub } from "../mcp-hub/hub";
import { access, hubbedFor } from "../mcp-hub";
import { ownApps } from "../codex/mcp";
import { log } from "../log";
import { Catalogue, COUNT, KNOWN, knownAt, knownNamed, type KnownApp } from "./catalogue";
import { slug, type ConnectionStore, type Way } from "./store";
import type { Logos } from "./around";

type Side = "claude" | "chatgpt";
/** What an account held when it was last asked: a chat that starts now is given that. */
interface Held {
  via: Side;
  name: string;
  state: AppState;
  /** From the account itself (not a server of Claude Code's settings). */
  account: boolean;
}
export interface ServiceDeps {
  store: ConnectionStore;
  hub: () => McpHub | null;
  /** How Percy reaches the same apps (main.ts). */
  apps: Hub;
  chatgpt: ClaudeSide;
  signedIn: (c: Side) => Promise<boolean | null>;
  /** Opens a sign-in page in the browser; false: it isn't one to open. */
  open: (url: string) => Promise<boolean>;
  programs: () => string[];
  logos: Logos;
  /** Where the servers of a project are used, by server name. */
  usedIn: () => Record<string, string[]>;
  /** The address of a server set up elsewhere, by name. */
  addresses: () => Record<string, string>;
  dir: string;
  home: () => string;
  changed: () => void;
  /** The list of servers is read again. */
  refresh: () => void;
  now?: () => number;
  catalogue?: Catalogue;
  waitMs?: number;
}
const STALE_MS = 6 * 60 * 60_000;
const WAIT_MS = 5 * 60_000;
/** Where an app is added to the account, when it can only be signed in to from there. */
const CLAUDE_PAGE = "https://claude.ai/customize/connectors";
const CHATGPT_PAGE: Record<string, string> = {
  asana: "https://chatgpt.com/apps/asana/asdk_app_69616780bd208191b4fb44ba44f72b61",
  github: "https://chatgpt.com/apps/github/connector_76869538009648d5b282a4bb21c3d157",
  gmail: "https://chatgpt.com/apps/gmail/connector_2128aebfecb84f64a069897515042a44",
  "google-calendar": "https://chatgpt.com/apps/google-calendar/connector_947e0d954944416db111db556030eea6",
  "google-drive": "https://chatgpt.com/apps/google-drive/connector_5f3c8c41a1e54ad7a76272c89e2554fa",
};
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
const pretty = (name: string) => name.replace(/[-_]+/g, " ").trim().replace(/^./, (c) => c.toUpperCase());
/** The name without what tells two of one name apart. */
const bareName = (name: string) => name.replace(/ \((?:Claude|[^()]*)\)$/, "");

export class Connections {
  private port: Required<AppPort>;
  private catalogue: Catalogue;
  private held: Held[] = [];
  private heldAt = 0;
  private looking: Promise<void> | null = null;
  /** Waiting for you to finish on an account's page: looked for now and then. */
  private waiting = new Map<string, { until: number; timer: NodeJS.Timeout }>();
  private stopped = false;

  constructor(private d: ServiceDeps) {
    this.catalogue = d.catalogue ?? new Catalogue();
    this.port = appsPort(d.apps, () => []) as Required<AppPort>;
    try {
      const v = JSON.parse(fs.readFileSync(this.heldFile, "utf8")) as { at?: number; held?: Held[] };
      if (Array.isArray(v.held)) this.held = v.held.filter((h) => h && typeof h.name === "string" && (h.via === "claude" || h.via === "chatgpt"));
      this.heldAt = Number(v.at) || 0;
    } catch {}
    ownApps.servers = () => d.store.servers();
    access.off = (c) => d.store.offFor(c);
    access.bridges = (c) => this.bridges(c);
    d.store.changed = () => {
      d.refresh();
      d.changed();
    };
  }
  stop() {
    this.stopped = true;
    for (const w of this.waiting.values()) clearInterval(w.timer);
    this.waiting.clear();
    this.port.stop();
    this.d.chatgpt.stop();
    this.d.store.stop();
    ownApps.servers = () => ({});
    access.off = () => new Set();
    access.bridges = () => [];
  }
  /** After a sync: what your other PCs added, and signed in to. */
  synced() {
    this.d.store.look();
    hubbedFor(this.d.home());
    this.d.hub()?.adopt();
  }

  // ------------------------------------------------------------------ what your accounts hold

  private get heldFile() {
    return path.join(this.d.dir, "connections", "accounts.json");
  }
  private side(via: Side): ClaudeSide | null {
    return via === "chatgpt" ? this.d.chatgpt : (this.d.apps.claude ?? null);
  }
  /** Asks the accounts again (each through its own program: a few seconds). One look at a time. */
  look(fresh = false): Promise<void> {
    return (this.looking ??= (async () => {
      const [claude, chatgpt] = await Promise.all([this.side("claude")?.list(fresh).catch(() => null) ?? null, this.d.chatgpt.list(fresh).catch(() => null)]);
      const as = (via: Side, list: ClaudeApp[] | null): Held[] => (list ? list.map((a) => ({ via, name: a.name, state: a.state, account: a.from === "account" })) : this.held.filter((h) => h.via === via));
      const next = [...as("claude", claude), ...as("chatgpt", chatgpt)];
      const same = JSON.stringify(next) === JSON.stringify(this.held);
      this.held = next;
      this.heldAt = (this.d.now ?? Date.now)();
      try {
        writeWhole(this.heldFile, { at: this.heldAt, held: next });
      } catch {}
      if (!same) this.d.changed();
    })().finally(() => (this.looking = null)));
  }
  /** A chat starts: it gets what is known now; what is old is looked at again, for the next one. */
  private stale() {
    if (!this.stopped && (this.d.now ?? Date.now)() - this.heldAt > STALE_MS) setTimeout(() => !this.stopped && void this.look(), 3000).unref?.();
  }
  /** What the other accounts hold for one model. (Its own account's apps it has by itself.) */
  private bridges(c: GuideCompany): { name: string; id: string }[] {
    const hub = this.d.hub();
    if (!hub) return [];
    this.stale();
    const own = new Set(this.held.filter((h) => h.via === c && h.account && h.state === "on").map((h) => norm(h.name)));
    const out: { name: string; id: string }[] = [];
    for (const h of this.held) {
      if (!h.account || h.state !== "on" || h.via === c || own.has(norm(h.name)) || out.some((o) => o.name === h.name)) continue;
      out.push({ name: h.name, id: this.bridge(hub, h) });
    }
    return out;
  }
  private bridge(hub: McpHub, h: Held) {
    const side = this.side(h.via)!;
    return hub.bridge({ name: h.name, tools: async () => (await side.list()).find((a) => a.name === h.name)?.tools ?? [], call: (tool, args) => side.call(h.name, tool, args) }, h.via);
  }
  /** What only ChatGPT holds, for Percy: he reaches it through the hub. */
  forPercy(): Record<string, { url: string }> {
    const hub = this.d.hub();
    if (!hub) return {};
    const claude = new Set(this.held.filter((h) => h.via === "claude").map((h) => norm(h.name)));
    return Object.fromEntries(
      this.held.flatMap((h) => {
        const url = h.via === "chatgpt" && !claude.has(norm(h.name)) ? hub.urlFor(this.bridge(hub, h)) : null;
        return url ? [[h.name, { url }]] : [];
      }),
    );
  }

  // ------------------------------------------------------------------ the list

  private known(name: string, url?: string): KnownApp | undefined {
    // ("linear-work" is an account of Linear, whatever program reaches it.)
    const plain = slug(bareName(name));
    return (url && knownAt(url)) || knownNamed(bareName(name)) || KNOWN.find((k) => plain.startsWith(`${k.id}-`));
  }
  /** The list as it is known now; what the accounts say comes after it (the window is told). */
  async list(): Promise<ConnectedApp[]> {
    if (!this.heldAt) await Promise.race([this.look(), new Promise((r) => setTimeout(r, 300))]);
    else if ((this.d.now ?? Date.now)() - this.heldAt > 60_000) void this.look();
    const views = await this.views();
    const saved = new Map(this.d.store.apps().map((a) => [a.name, a]));
    for (const a of saved.values()) if (!views.some((v) => v.name === a.name)) views.push({ name: a.name, from: "server", state: "unavailable", why: "Its key isn’t on this PC yet. It comes once this PC is let in, under PCs & phones." });
    const used = this.d.usedIn();
    const at = this.d.addresses();
    const groups = new Map<string, ConnectedApp & { plainNames: string[] }>();
    /** Held by an account of an AI model, by the name it goes by here. */
    const held = new Set(views.filter((v) => v.from === "account").map((v) => v.name));
    for (const v of views) {
      const mine = saved.get(v.name);
      const k = this.known(mine?.title ?? v.name, mine?.url ?? at[v.name]);
      const title = k?.title ?? mine?.title ?? pretty(bareName(v.name));
      const id = k?.id ?? (mine && !mine.account ? mine.name : norm(title));
      let g = groups.get(id);
      if (!g) groups.set(id, (g = { id, title, logo: mine?.icon ? this.d.logos.kept(mine.icon) : null, detail: "", state: "on", accounts: [], off: [], more: !!k?.url, mine: false, plainNames: [] }));
      const state: AppState = v.state === "off" ? "on" : v.state;
      const rest = pretty(bareName(v.name).replace(new RegExp(`^${title.replace(/[^a-z0-9]+/gi, "[^a-z0-9]*")}[-_ ]*`, "i"), ""));
      const where = used[v.name];
      const account: AppAccount = {
        name: v.name,
        label: mine?.account ?? (rest || title),
        detail: state === "sign-in" ? "Not signed in" : state === "unavailable" ? (v.why ?? "It can’t be reached.") : where?.length ? `Used in ${where.length > 2 ? `${where.slice(0, 2).join(", ")} and ${where.length - 2} more` : where.join(" and ")}` : "Connected",
        state,
        ...(v.why ? { why: v.why } : {}),
        mine: !!mine,
      };
      g.accounts.push(account);
      if (mine) g.mine = true;
    }
    const out: ConnectedApp[] = [];
    for (const { plainNames: _, ...g } of groups.values()) {
      // (One that works is enough: a second way in through a model's account, not signed in to, is no
      // account of yours that needs anything.)
      if (g.accounts.some((a) => a.state === "on")) g.accounts = g.accounts.filter((a) => a.state === "on" || !held.has(a.name));
      g.accounts.sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }));
      const bad = g.accounts.find((a) => a.state === "sign-in") ?? g.accounts.find((a) => a.state === "unavailable");
      g.state = bad?.state ?? "on";
      g.detail = g.accounts.length > 1 ? `${g.accounts.length} accounts${bad ? `, ${g.accounts.filter((a) => a.state !== "on").length} to look at` : ""}` : (g.accounts[0]?.detail ?? "");
      // (Off for a model when every account of it is.)
      g.off = (["chatgpt", "claude", "gemini"] as const).filter((c) => g.accounts.every((a) => this.d.store.off(a.name).includes(c)));
      out.push(g);
    }
    return out.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
  }
  /** Each app as it is reached, from what is known now: nothing is started for it. */
  private async views(): Promise<AppView[]> {
    const hub = this.d.apps.servers();
    const own = this.d.apps.own?.() ?? {};
    const out: AppView[] = [];
    const bad = this.lastSeen;
    for (const [name, s] of Object.entries(hub)) out.push({ name, from: "server", state: s.signIn ? "sign-in" : (bad.get(name)?.state ?? "on"), ...(!s.signIn && bad.get(name)?.why ? { why: bad.get(name)!.why } : {}) });
    for (const name of Object.keys(own)) if (!(name in hub)) out.push({ name, from: "server", state: bad.get(name)?.state ?? "on", ...(bad.get(name)?.why ? { why: bad.get(name)!.why } : {}) });
    for (const h of this.held) {
      if (h.via === "chatgpt" && out.some((v) => norm(bareName(v.name)) === norm(h.name))) continue;
      const name = out.some((v) => v.name === h.name) ? `${h.name} (Claude)` : h.name;
      out.push({ name, from: h.account ? "account" : "server", state: h.state, ...(h.state === "unavailable" ? { why: "It can’t be reached." } : {}) });
    }
    return out;
  }
  private lastSeen = new Map<string, AppView>();
  /** Each one is asked whether it is there. */
  async check(): Promise<ConnectedApp[]> {
    this.d.refresh();
    this.lastSeen = new Map((await this.port.check()).map((v) => [v.name, v]));
    await this.look();
    return this.list();
  }
  async again(name: string): Promise<ConnectedApp[]> {
    this.d.refresh();
    const seen = (await this.port.again(name)).find((v) => v.name === name);
    if (seen) this.lastSeen.set(name, seen);
    await this.look(false);
    return this.list();
  }
  async tools(name: string): Promise<AppTools[]> {
    return (await this.port.tools(name)).map((t) => ({ name: t.name, about: t.description.split(/(?<=[.!?])\s/)[0].slice(0, 160), reads: t.reads }));
  }
  setModel(names: string[], company: GuideCompany, on: boolean) {
    for (const n of names) this.d.store.setOff(n, company, !on);
  }

  // ------------------------------------------------------------------ finding and connecting

  async suggestions(): Promise<Suggestions> {
    const have = new Set((await this.list()).map((a) => a.id));
    return { popular: this.catalogue.suggest((k) => have.has(k.id), this.d.programs()), count: COUNT };
  }
  async search(text: string): Promise<{ found: FoundApp[]; offline: boolean }> {
    const r = await this.catalogue.search(text);
    return r;
  }
  /** What to offer when somebody names an app; a sentence: nothing, and why. */
  async offer(words: string, company: GuideCompany | null = null): Promise<AppOffer | string> {
    const n = norm(words);
    if (!n) return "Name the app.";
    const list = await this.list();
    const have = list.find((a) => norm(a.title) === n || a.id === words.toLowerCase() || a.accounts.some((x) => norm(x.name) === n || norm(bareName(x.name)) === n));
    if (have) {
      const bad = have.accounts.find((a) => a.state === "sign-in");
      if (bad) return { id: have.id, title: have.title, about: KNOWN.find((k) => k.id === have.id)?.about ?? "", signIn: bad.name };
      if (company && have.off.includes(company)) return `The user has turned ${have.title} off for you (Settings > Connections). Don’t ask for it again unless they bring it up.`;
      if (have.state === "unavailable") return `${have.title} is connected, but it can’t be reached right now${have.accounts[0]?.why ? `: ${have.accounts[0].why}` : "."}`;
      return `${have.title} is connected already. If you don’t have its tools, this chat started before it was: they are there from the user’s next message.`;
    }
    const known = KNOWN.find((k) => norm(k.title) === n || k.id === words.toLowerCase()) ?? KNOWN.find((k) => k.also?.some((a) => norm(a) === n));
    if (known) return { id: known.id, title: known.title, about: known.about };
    // (Only the app's own: one somebody else made is yours to look for and to trust.)
    const { found, offline } = await this.search(words);
    const own = found.find((f) => f.by === "app" && norm(f.title) === n) ?? found.find((f) => f.by === "app" && norm(f.title).startsWith(n));
    if (own) return { id: own.id, title: own.title, about: own.about };
    return offline ? `Pigeon couldn’t look for ${words} right now.` : `Pigeon knows no app of that name by its own maker. The user can look for others in Settings > Connections > Add app.`;
  }
  /** (A new PC) Your apps came over from this one of yours, and all of them work here. */
  async came(): Promise<string | null> {
    const from = this.d.store.cameFrom();
    return from && (await this.list()).every((a) => a.accounts.every((x) => !x.mine || x.state === "on")) ? from : null;
  }
  /** You connected some, here or on another PC. */
  any(): boolean {
    return this.d.store.apps().length > 0;
  }
  /** What was offered is there now. */
  async has(o: AppOffer): Promise<boolean> {
    const list = await this.list();
    if (o.signIn) return list.some((a) => a.accounts.some((x) => x.name === o.signIn && x.state === "on"));
    return list.some((a) => (a.id === o.id || norm(a.title) === norm(o.title)) && a.accounts.some((x) => x.state === "on"));
  }
  logo(id: string): Promise<string | null> {
    const icon = this.catalogue.source(id)?.icon;
    return icon ? this.d.logos.of(icon) : Promise.resolve(null);
  }

  /** Connects an app from the list or a search. `account`: another account of one you have, as you call it. */
  async connect(id: string, o: { keys?: Record<string, string>; account?: string } = {}): Promise<ConnectResult> {
    const known = KNOWN.find((k) => k.id === id);
    if (known && !known.url) return this.viaAccount(known);
    const source = known ? null : this.catalogue.source(id);
    if (!known && !source) return { ok: false, err: "That app isn’t in the list any more. Search for it again." };
    const headers: Record<string, string> = {};
    for (const k of source?.keys ?? []) {
      const v = o.keys?.[k.name]?.trim();
      if (!v || /[\r\n\0]/.test(v)) return { ok: false, err: `It needs your ${k.label.toLowerCase()}.` };
      headers[k.name] = `${k.before && !v.startsWith(k.before.trim()) ? k.before : ""}${v}`;
    }
    const account = o.account?.replace(/\s+/g, " ").trim().slice(0, 40) || undefined;
    if (source?.icon) void this.d.logos.of(source.icon);
    return this.add({ title: known?.title ?? source!.title, by: source?.by ?? "app", ...(account ? { account } : {}), ...(source?.icon ? { icon: source.icon } : {}) }, { url: known?.url ?? source!.url, ...(Object.keys(headers).length ? { headers } : {}) }, known);
  }
  /** "Something else": an address, or a command that starts it. */
  async addOther(what: string, title: string): Promise<ConnectResult> {
    const text = what.trim();
    const name = title.replace(/\s+/g, " ").trim().slice(0, 40);
    if (!name) return { ok: false, err: "Give it a name." };
    if (/^https?:/i.test(text)) {
      let u: URL;
      try {
        u = new URL(text);
      } catch {
        return { ok: false, err: "That isn’t a web address." };
      }
      if (u.protocol !== "https:" && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname)) return { ok: false, err: "The address has to start with https://." };
      return this.add({ title: name, by: "you" }, { url: u.toString() });
    }
    const words = splitCommand(text);
    if (!words.length) return { ok: false, err: "Paste its address or its command." };
    return this.add({ title: name, by: "you" }, { command: words[0], args: words.slice(1) });
  }

  private async add(app: Parameters<ConnectionStore["add"]>[0], way: Way, known?: KnownApp): Promise<ConnectResult> {
    const taken = new Set([...Object.keys(this.d.apps.servers()), ...Object.keys(this.d.apps.own?.() ?? {}), ...this.held.map((h) => h.name)]);
    if (way.url && !app.account && Object.entries(this.d.store.servers()).some(([n, s]) => s.url === way.url && !this.d.store.get(n)?.account)) return { ok: false, err: `${app.title} is connected already.` };
    let name: string;
    try {
      name = this.d.store.add(app, way, (n) => taken.has(n)).name;
    } catch (e) {
      return { ok: false, err: (e as Error).message.slice(0, 300) };
    }
    this.d.refresh();
    const gone = (err: string): ConnectResult => (this.d.store.remove(name), this.d.refresh(), { ok: false, err });
    try {
      const web = !!way.url && !way.headers;
      // One that says where to sign in is signed in to at once; one that doesn't is simply tried.
      const signs = web && (known ? true : await discover(way.url!).then((x) => !!x.server.registration_endpoint, () => false));
      if (!signs) {
        const seen = (await this.port.again(name)).find((v) => v.name === name);
        if (seen?.state === "on") return this.d.changed(), { ok: true, name, waiting: false };
        if (!web || seen?.state !== "sign-in") return gone(seen?.why ? `${app.title} didn’t answer: ${seen.why}` : `${app.title} didn’t answer.`);
      }
      const r = await this.signIn(name);
      if (!r.ok) return r.url ? r : gone(r.err);
      return { ok: true, name, waiting: true };
    } catch (e) {
      if (e instanceof OnlyKnownApps) {
        gone("");
        return known ? this.viaAccount(known) : { ok: false, err: `${app.title} only lets apps it knows sign in, and Pigeon isn’t one of them yet.` };
      }
      return gone((e as Error).message.slice(0, 300));
    }
  }

  /** One that only lets the big ones sign in: through the account of yours that may. */
  private async viaAccount(k: KnownApp): Promise<ConnectResult> {
    const [claude, chatgpt] = await Promise.all((["claude", "chatgpt"] as const).map((c) => this.d.signedIn(c).catch(() => null)));
    if (!claude && !chatgpt) return { ok: false, needsModel: true, err: `Connect Claude or ChatGPT first, then ${k.title} can be connected.` };
    await this.look(false);
    const there = this.held.find((h) => h.account && norm(h.name) === norm(k.title));
    if (there?.state === "on") return this.d.changed(), { ok: true, name: there.name, waiting: false };
    const via: Side = there?.via ?? (claude ? "claude" : "chatgpt");
    let page = via === "claude" ? CLAUDE_PAGE : (CHATGPT_PAGE[k.id] ?? "https://chatgpt.com/apps");
    if (there && via === "claude") page = (await this.side("claude")!.signIn(there.name).catch(() => null)) ?? page;
    if (!(await this.d.open(page))) return { ok: false, err: "Its sign-in page couldn’t be opened.", url: page };
    this.watch(k);
    return { ok: true, name: there?.name ?? k.title, waiting: true };
  }
  private watch(k: Pick<KnownApp, "id" | "title">) {
    const old = this.waiting.get(k.id);
    if (old) clearInterval(old.timer);
    const timer = setInterval(() => void this.seen(k), this.d.waitMs ?? 10_000);
    timer.unref?.();
    this.waiting.set(k.id, { until: (this.d.now ?? Date.now)() + WAIT_MS, timer });
  }
  private async seen(k: Pick<KnownApp, "id" | "title">) {
    const w = this.waiting.get(k.id);
    if (!w || this.looking) return;
    // (Claude Code hears of a new connector when it starts.)
    this.side("claude")?.stop();
    await this.look(true);
    if (this.held.some((h) => h.account && h.state === "on" && norm(h.name) === norm(k.title)) || (this.d.now ?? Date.now)() > w.until) this.endWait(k.id);
  }
  private endWait(id: string) {
    const w = this.waiting.get(id);
    if (w) clearInterval(w.timer);
    this.waiting.delete(id);
  }

  async signIn(name: string): Promise<ConnectResult> {
    const own = name in this.d.apps.servers() || name in (this.d.apps.own?.() ?? {});
    const h = own ? undefined : this.held.find((x) => x.name === bareName(name) && x.account);
    if (h) return this.signInHeld(h);
    let url: string | null;
    try {
      url = await this.port.signIn(name);
    } catch (e) {
      if (e instanceof OnlyKnownApps) throw e;
      return { ok: false, err: (e as Error).message.slice(0, 300) };
    }
    if (!url) return { ok: true, name, waiting: false };
    if (!(await this.d.open(url))) return { ok: false, err: "Its sign-in page isn’t a secure address.", url };
    return { ok: true, name, waiting: true };
  }
  /** One a model's account holds: signed in to by Pigeon itself where the app lets it, else on the account's page. */
  private async signInHeld(h: Held): Promise<ConnectResult> {
    const k = knownNamed(h.name);
    if (k?.url) return this.connect(k.id);
    const page = (await this.side(h.via)?.signIn(h.name).catch(() => null)) ?? (h.via === "claude" ? CLAUDE_PAGE : ((k && CHATGPT_PAGE[k.id]) ?? "https://chatgpt.com/apps"));
    if (!(await this.d.open(page))) return { ok: false, err: "Its sign-in page couldn’t be opened.", url: page };
    this.watch({ id: k?.id ?? norm(h.name), title: h.name });
    return { ok: true, name: h.name, waiting: true };
  }
  /** You closed the sheet before the sign-in was done: nothing is kept of it. */
  cancel(name: string) {
    const k = knownNamed(name);
    if (k) this.endWait(k.id);
    if (!this.d.store.get(name)) return;
    const h = hubbedFor(this.d.home())[name];
    if (h && this.d.hub()?.state(h.id) === "needs-sign-in") this.remove(name);
  }
  remove(name: string): boolean {
    if (!this.d.store.get(name)) return false;
    const h = hubbedFor(this.d.home())[name];
    if (h) this.d.hub()?.signOut(h.id);
    this.lastSeen.delete(name);
    const ok = this.d.store.remove(name);
    log("mcp", `${name}: removed`);
    return ok;
  }
}

/** A command line as written: words, with "quotes" round one that has spaces. */
export function splitCommand(text: string): string[] {
  return [...text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]).slice(0, 60);
}
