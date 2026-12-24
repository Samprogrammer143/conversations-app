// Your own servers: which there are, the folders on them that are projects here, and one
// connection for each. A folder on a server has a small stand-in folder on this PC
// ("api @ cloud-worker"): chats have that as their folder, so the list, search and sync treat
// them like any other chat's, and remoteFor() says where they really run.

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import type { ServerAsk, ServerAuth, ServerConnected, ServerFolder, ServerFolders, ServerInfo, ServerTool } from "../../shared/types";
import { appDataDir, projectsDir } from "../paths";
import { folderKeyOf, projectIdForCwd } from "../sync/repo-read";
import { encodeCwd } from "../resume-folder";
import { log } from "../log";
import { ConnectError, ServerConnection, type ConnectFailure } from "./connection";
import { foldersOf, infoOf, installedOf, programsOf, putOf, signedInOf, type Program } from "./answers";
import { Mirror, standInMark, type Files, type Place } from "./mirror";
import { asksForSecret, forgetKey, parseAddress, resolved, trustKey, type Address } from "./ssh";
import type { ProgramStart, RemoteProcess } from "./remote-process";

export type { Program };
export const SERVER_TOOLS: ServerTool[] = ["claude", "codex", "agy"];
/** How long a chat waits for its server before it says it can't be reached. */
const READY_MS = 30_000;
/** Pigeon's copies of the three programs on a server are brought up to date this often. */
const UPDATE_MS = 24 * 3_600_000;

interface StoredServer {
  id: string;
  name: string;
  /** As it was typed. */
  typed: string;
  address: Address;
  auth: ServerAuth;
  keyFile: string | null;
  /** The password, sealed for this user of this PC, when you had it remembered. */
  sealed?: string | null;
  info?: { os: string; user: string; home: string; claudeDir: string; tools: Record<ServerTool, boolean>; /** Its Claude Code settings rule out bypassing permissions. */ bypassBlocked?: boolean } | null;
  updatedAt?: number;
  /** What its confirmed key is kept under in known-servers. */
  knownAs?: string;
  /** Taken out of Pigeon: its chats still say where they were. */
  removed?: true;
}

interface StoredFolder {
  dir: string;
  server: string;
  path: string;
  name: string;
}

interface Store {
  /** This Pigeon, among the others that use a server. */
  client: string;
  servers: StoredServer[];
  folders: StoredFolder[];
  /** The computers whose key you confirmed ("host|port"), by what known-servers calls them: also of one that never got in. */
  known?: Record<string, string>;
}
const doorOf = (a: Address) => `${a.host.toLowerCase()}|${a.port ?? ""}`;

/** A chat's program on a server: kept, so that a Pigeon started again can go on with it. */
export interface Run {
  key: string;
  chatId: string | null;
  server: string;
  engine: ServerTool;
  /** The stand-in folder. */
  cwd: string;
  model: string | null;
  mode: string;
  effort: string | null;
  /** The addresses of Pigeon's own tools the program was given (their secrets), by name. */
  tokens: Record<string, string>;
  /** Codex's thread or Antigravity's session, the turn under way, and the next number for a request. */
  thread?: string | null;
  turn?: string | null;
  request?: number;
  /** Codex works towards a goal (Persistent mode): it goes on by itself between turns. */
  goal?: boolean;
  /** When this app last heard from it. */
  seen: number;
}


export interface Lock {
  available(): boolean;
  encrypt(plain: string): Buffer;
  decrypt(sealed: Buffer): string;
}

export interface NewServer {
  address: string;
  name: string;
  auth: ServerAuth;
  keyFile: string | null;
  password: string | null;
  remember: boolean;
}

function readJson<T>(file: string, or: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return or;
  }
}

function writeJson(file: string, v: unknown) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(v, null, 1));
  fs.renameSync(tmp, file);
}

/** A project that is a folder on a server, as the lists say it. */
export interface OnServer {
  id: string;
  server: string;
  name: string;
  shown: string;
  /** The server was taken out of Pigeon. */
  gone: boolean;
}

const same = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const safeName = (s: string) => s.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "").replace(/\s+/g, " ").trim().slice(0, 40).replace(/[. ]+$/, "");

/** Something ssh asks that only you know (not a password it was given already). */
type Asker = (server: Server, question: string) => Promise<string | null>;

export class Server {
  conn: ServerConnection;
  /** Known for this run of the app only, unless you had the password remembered. */
  private secret: string | null = null;
  /** You are there: ssh's questions come to the window. */
  private asking = 0;
  setup: ServerInfo["setup"] = { step: null, failed: {}, signedIn: null };
  private known: Promise<void> | null = null;

  constructor(
    readonly stored: StoredServer,
    private all: Servers,
  ) {
    const dir = path.join(appDataDir(), "servers", stored.id);
    fs.mkdirSync(dir, { recursive: true });
    this.conn = new ServerConnection({
      client: all.client,
      address: stored.address,
      auth: stored.auth,
      keyFile: stored.keyFile,
      helper: all.helper,
      dir,
      answer: (q, nth) => this.answer(q, nth),
    });
    this.conn.on("state", () => all.changed());
    this.conn.on("step", (s: string) => {
      if (s === "node" || s === "helper") this.setup = { ...this.setup, step: s };
      all.changed();
    });
    this.conn.on("up", () => {
      this.setup = { ...this.setup, step: null };
      this.known = this.look();
      void this.known.catch((e: Error) => log("servers", `${this.name}: ${e.message}`));
    });
  }

  get id() {
    return this.stored.id;
  }
  get name() {
    return this.stored.name;
  }
  get info() {
    return this.stored.info ?? null;
  }

  private given = false;
  /** What ssh asks: the password or passphrase it was given first (once), anything else by asking you. */
  private async answer(question: string, nth: number): Promise<string | null> {
    if (nth === 0) this.given = false;
    // (On the way through another server, that one's question is not for this one's password.)
    const { address, auth, keyFile } = this.stored;
    const its = await asksForSecret(question, address, auth, () => resolved(address, { kind: auth, keyFile }));
    const secret = this.secretNow();
    if (its && secret && !this.given) {
      this.given = true;
      return secret;
    }
    if (!this.asking) return null;
    const a = await this.all.ask(this, question);
    // A key's passphrase, or the password: not asked again while the app runs.
    if (a && its) this.secret = a;
    return a;
  }

  private secretNow(): string | null {
    if (this.secret) return this.secret;
    if (!this.stored.sealed) return null;
    try {
      return this.all.lock.decrypt(Buffer.from(this.stored.sealed, "base64"));
    } catch (e) {
      log("servers", `the password of ${this.name} couldn't be opened: ${(e as Error).message}`);
      return null;
    }
  }

  /** `remember`: kept, sealed for this user of this PC; else only while the app runs. */
  setPassword(password: string | null, remember: boolean) {
    this.secret = password;
    this.stored.sealed = password && remember && this.all.lock.available() ? this.all.lock.encrypt(password).toString("base64") : null;
  }

  /** Connects now. `interactive`: you asked for it, and are there to answer what ssh asks. */
  async connect(interactive: boolean): Promise<void> {
    if (this.stored.removed) throw new Error(this.gone());
    if (interactive) this.asking++;
    try {
      // (One under way with nobody to answer: this one asks.)
      await this.conn.connect().catch((e) => {
        if (interactive && e instanceof ConnectError && e.failure.kind === "asked" && this.conn.state !== "on") return this.conn.connect();
        throw e;
      });
    } catch (e) {
      // A wrong one isn't tried again and again (servers lock people out for that).
      if (e instanceof ConnectError && e.failure.kind === "refused" && this.stored.auth === "password") this.secret = null;
      throw e;
    } finally {
      if (interactive) this.asking--;
    }
    await this.known;
  }

  gone() {
    return `This chat’s folder is on ${this.name}, which is no longer in Pigeon. Add it again to carry on.`;
  }

  /** Right after connecting: what is there, and what went on without this app. */
  private async look() {
    this.stored.info = infoOf(await this.conn.ask("info"));
    this.all.save();
    await this.all.met(this);
  }

  refresh(): Promise<void> {
    return this.conn.ask("info").then((i) => {
      this.stored.info = infoOf(i);
      this.all.save();
      this.all.changed();
    });
  }

  private preparing: Promise<void> | null = null;
  /** Puts the missing programs there, and asks who is signed in. (Asked twice at once: done once.) */
  prepare(): Promise<void> {
    return (this.preparing ??= this.putThere(SERVER_TOOLS).finally(() => (this.preparing = null)));
  }

  private async putThere(tools: ServerTool[]) {
    const missing = tools.filter((t) => !this.info?.tools[t]);
    if (missing.length) {
      this.setup = { ...this.setup, step: "tools", failed: {} };
      this.all.changed();
      try {
        const r = installedOf(await this.conn.ask("install", { tools: missing }, 12 * 60_000));
        this.setup.failed = r.failed;
        if (this.stored.info) this.stored.info.tools = r.tools;
        this.stored.updatedAt = Date.now();
        this.all.save();
      } catch (e) {
        for (const t of missing) this.setup.failed[t] = (e as Error).message;
      } finally {
        this.setup = { ...this.setup, step: null };
        this.all.changed();
      }
    }
    await this.signedIn();
  }

  async signedIn() {
    const r = await this.conn.ask("signedIn", {}, 60_000).then(signedInOf, () => null);
    if (r) this.setup = { ...this.setup, signedIn: r };
    this.all.changed();
    return r;
  }

  /** Pigeon's own copies there: brought up to date now and then, when nothing runs. */
  async updateTools() {
    if (Date.now() - (this.stored.updatedAt ?? 0) < UPDATE_MS || !this.info) return;
    if (programsOf(await this.conn.ask("programs")).some((p) => !p.ended)) return;
    this.stored.updatedAt = Date.now();
    this.all.save();
    const tools = SERVER_TOOLS.filter((t) => t !== "agy" && this.info!.tools[t]);
    if (tools.length) await this.conn.ask("install", { tools }, 12 * 60_000);
  }

  /** "~/code/api" */
  shown(p: string): string {
    const home = this.info?.home;
    if (!home) return p;
    return p === home ? "~" : p.startsWith(`${home}/`) ? `~${p.slice(home.length)}` : p;
  }

  view(): Omit<ServerInfo, "folders"> {
    const f = this.conn.failure;
    const s = this.conn.state;
    const needs: Record<ConnectFailure["kind"], ServerInfo["needs"]> = { unknown: "confirm", changed: "changed", refused: "refused", asked: "password", failed: null };
    return {
      id: this.id,
      name: this.name,
      address: this.stored.typed,
      auth: this.stored.auth,
      state: s === "stopped" ? "off" : s,
      lostAt: this.conn.lostAt ? new Date(this.conn.lostAt).toISOString() : null,
      needs: f && s !== "on" ? needs[f.kind] : null,
      err: f && s !== "on" ? (f.kind === "unknown" ? "Its fingerprint hasn’t been confirmed yet." : f.text) : null,
      os: this.info?.os ?? null,
      user: this.info?.user ?? null,
      home: this.info?.home ?? null,
      tools: this.info?.tools ?? null,
      setup: this.setup,
    };
  }
}

/**
 * Makes a stand-in folder. It has a repository of its own (an empty one): somebody who keeps their
 * whole home folder in Git would otherwise have every folder on every server in that one project.
 * (The app and the sync both go up to the nearest .git.)
 */
export function makeStandIn(dir: string) {
  const git = path.join(dir, ".git");
  if (fs.existsSync(path.join(git, "HEAD"))) return;
  for (const d of ["objects", "refs"]) fs.mkdirSync(path.join(git, d), { recursive: true });
  fs.writeFileSync(path.join(git, "HEAD"), "ref: refs/heads/main\n");
}

/** A folder on a server, for the chats that work there. */
export class RemoteFolder {
  constructor(
    private from: Server,
    readonly folder: StoredFolder,
    private all: Servers,
  ) {}

  /** (Taken out and connected again, it is another connection: a chat goes on with that one.) */
  get server(): Server {
    return this.all.get(this.from.id) ?? this.from;
  }

  /** On the server. */
  get path() {
    return this.folder.path;
  }
  get dir() {
    return this.folder.dir;
  }
  get conn() {
    return this.server.conn;
  }
  /** "Can't reach cloud-worker" */
  get cant() {
    return `Can’t reach ${this.server.name}`;
  }

  /** Connected, or an error with the reason in words. */
  async ready(interactive = false, ms = READY_MS): Promise<void> {
    if (this.server.stored.removed) throw new Error(this.server.gone());
    if (this.conn.state === "on" && this.server.info) return;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_r, no) => (timer = setTimeout(() => no(new Error("It didn’t answer in time.")), interactive ? 5 * 60_000 : ms)));
    late.catch(() => {});
    try {
      await Promise.race([this.server.connect(interactive), late]);
    } catch (e) {
      throw new Error(`${this.cant}. ${(e as Error).message}`);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Is this program on the server? */
  has(tool: ServerTool): boolean {
    return this.server.info?.tools[tool] !== false;
  }

  /** The transcripts of this folder's chats, there and here. */
  get remoteTranscripts() {
    return `${this.server.info?.claudeDir ?? `${this.server.info?.home ?? "~"}/.claude`}/projects/${this.path.replace(/[^A-Za-z0-9]/g, "-")}`;
  }
  get localTranscripts() {
    return path.join(projectsDir(), encodeCwd(this.dir));
  }

  mirror(id: string): Mirror {
    return this.all.mirrorFor(this, id);
  }

  /** Starts a program for a chat (or comes back to one), once `before` is done. */
  program(start: ProgramStart, before?: () => Promise<void>): RemoteProcess {
    return this.conn.program(start, before);
  }

  exists(p: string): Promise<boolean> {
    return this.conn.ask("exists", { path: p, cwd: this.path }, 5000).then((r) => r !== false, () => true);
  }

  /** Are all of these files inside the folder there, links followed? (Not known: no.) */
  inside(files: string[]): Promise<boolean> {
    return this.conn.ask("inside", { files, folder: this.path }, 5000).then((r) => r === true, () => false);
  }

  /** Copies small files there; gives where they are, by their path here, and their folder. */
  async put(files: string[]): Promise<{ at: Map<string, string>; dir: string | null }> {
    const at = new Map<string, string>();
    let dir: string | null = null;
    for (const f of files) {
      const r = putOf(await this.conn.ask("put", { name: path.basename(f), d: fs.readFileSync(f).toString("base64") }, 60_000));
      at.set(f, r.path);
      dir = r.dir;
    }
    return { at, dir };
  }
}

/** Events: "changed" (the window's list), "ask" (ServerAsk), "asked" (id: no longer asked), "wrote" (a transcript here grew), "rejoin" (see met). */
export class Servers extends EventEmitter {
  client = "";
  lock!: Lock;
  helper!: { version: string; source: string };
  private store: Store = { client: "", servers: [], folders: [] };
  private open = new Map<string, Server>();
  private places = new Map<string, Place>();
  private placesTimer: NodeJS.Timeout | null = null;
  private mirrors = new Map<string, Mirror>();
  private asks = new Map<string, { ask: ServerAsk; resolve: (a: string | null) => void }>();
  private runs = new Map<string, Run>();
  /** Servers whose programs were gone through once in this run of the app. */
  private seen = new Set<string>();
  private changeTimer: NodeJS.Timeout | null = null;
  private leaving = false;
  /** Servers taken out of Pigeon, for the chats that were on them. */
  private goneOnes = new Map<string, Server>();

  private file(name: string) {
    return path.join(appDataDir(), name);
  }

  load(lock: Lock, helperSource: string) {
    this.lock = lock;
    this.helper = { version: crypto.createHash("sha256").update(helperSource).digest("hex").slice(0, 12), source: helperSource };
    const s = readJson<Partial<Store>>(this.file("servers.json"), {});
    this.store = { client: s.client ?? "", servers: s.servers ?? [], folders: s.folders ?? [], known: s.known ?? {} };
    this.client = this.store.client || crypto.randomBytes(9).toString("base64url");
    this.store.client = this.client;
    this.places = new Map(Object.entries(readJson<Record<string, Place>>(this.file("server-places.json"), {})));
    for (const r of readJson<Run[]>(this.file("server-runs.json"), [])) this.runs.set(r.key, r);
    for (const x of this.store.servers) if (!x.removed) this.open.set(x.id, new Server(x, this));
    for (const f of this.store.folders) makeStandIn(f.dir);
  }

  /** Connects to those that are set up, by themselves (nobody is asked anything). */
  connectAll() {
    for (const s of this.open.values()) if (s.info) s.conn.keepTrying();
  }

  /** The PC woke up, the window came to the front: is each still there? */
  check() {
    for (const s of this.open.values()) if (s.info) s.conn.check();
  }

  save() {
    writeJson(this.file("servers.json"), this.store);
  }

  /** The window's list, at most a few times a second. */
  changed() {
    this.changeTimer ??= setTimeout(() => {
      this.changeTimer = null;
      this.emit("changed");
    }, 60);
  }

  // ------------------------------------------------------------ servers

  list(): ServerInfo[] {
    return [...this.open.values()].map((s) => ({ ...s.view(), folders: this.store.folders.filter((f) => f.server === s.id && fs.existsSync(f.dir)).map((f) => this.folderInfo(s, f)) }));
  }

  private folderInfo(s: Server, f: StoredFolder): ServerFolder {
    return { projectId: projectIdForCwd(f.dir, os.homedir()).projectId, dir: f.dir, path: f.path, shown: s.shown(f.path), name: f.name };
  }

  get(id: unknown): Server | null {
    return typeof id === "string" ? (this.open.get(id) ?? null) : null;
  }

  /** A server from the Connect screen. */
  async add(n: NewServer): Promise<ServerConnected> {
    const address = parseAddress(n.address);
    if (!address) return { ok: false, err: "That isn’t an address. Type what you’d type after ssh, such as sam@203.0.113.10." };
    const name = safeName(n.name) || safeName(address.host);
    const sameServer = (x: StoredServer) => x.address.host.toLowerCase() === address.host.toLowerCase() && x.address.user === address.user && x.address.port === address.port;
    // Tried before and never finished, or taken out earlier: the same one again, with its folders.
    const old = this.store.servers.find(sameServer);
    if (old && !old.removed && old.info) return { ok: false, id: old.id, err: `That server is already in Pigeon, as ${old.name}.` };
    const taken = this.store.servers.some((x) => x !== old && !x.removed && x.name.toLowerCase() === name.toLowerCase());
    if (taken) return { ok: false, err: `There’s already a server called ${name}. Choose another name.` };
    const stored: StoredServer = old ?? { id: crypto.randomBytes(4).toString("hex"), name, typed: "", address, auth: n.auth, keyFile: null };
    const had = this.store.folders.some((f) => f.server === stored.id);
    // (Its folders here are named after it.)
    if (!had) stored.name = name;
    Object.assign(stored, { typed: n.address.trim().replace(/^ssh\s+/i, ""), address, auth: n.auth, keyFile: n.auth === "key" ? n.keyFile : null, info: null });
    delete stored.removed;
    stored.knownAs ??= this.store.known?.[doorOf(address)];
    if (!old) this.store.servers.push(stored);
    this.open.get(stored.id)?.conn.stop(true);
    const s = new Server(stored, this);
    this.open.set(stored.id, s);
    this.seen.delete(stored.id);
    this.goneOnes.delete(stored.id);
    this.dropMirrors(stored.id); // (It may have been set up anew, with its chats elsewhere.)
    s.setPassword(n.auth === "password" ? n.password : null, n.remember);
    return this.tryConnect(s);
  }

  /** You asked for it: connects, and says what is in the way. */
  async tryConnect(s: Server): Promise<ServerConnected> {
    try {
      await s.connect(true);
      this.save();
      return { ok: true, id: s.id };
    } catch (e) {
      const f = e instanceof ConnectError ? e.failure : null;
      if (f?.kind === "unknown") return { ok: false, id: s.id, fingerprint: { type: f.type, sha256: f.sha256 } };
      return { ok: false, id: s.id, err: (e as Error).message, needs: s.view().needs };
    } finally {
      this.changed();
    }
  }

  /** The fingerprint shown is your server's: remembered, and connected. */
  async confirm(id: string): Promise<ServerConnected> {
    const s = this.open.get(id);
    const f = s?.conn.failure;
    if (!s || f?.kind !== "unknown") return { ok: false, err: "There’s nothing to confirm. Connect again." };
    trustKey(f.line);
    s.stored.knownAs = f.line.split(/\s+/)[0];
    (this.store.known ??= {})[doorOf(s.stored.address)] = s.stored.knownAs;
    return this.tryConnect(s);
  }

  /** The Connect screen was closed before the server was ever in: nothing of it stays. */
  forgetUnfinished(id: string) {
    const s = this.open.get(id);
    if (!s || s.info) return;
    // (Another key than the one confirmed once: the next try asks about it.)
    if (s.conn.failure?.kind === "changed" && !this.sharesDoor(s)) this.forgetKeyOf(s);
    s.conn.stop(false);
    this.open.delete(id);
    if (!this.store.folders.some((f) => f.server === id)) this.store.servers = this.store.servers.filter((x) => x.id !== id);
    else s.stored.removed = true;
    this.save();
    this.changed();
  }

  /** Is another sign-in on the same computer in Pigeon? It goes by the same key. */
  private sharesDoor(s: Server) {
    return this.store.servers.some((x) => x.id !== s.id && !x.removed && !!x.info && doorOf(x.address) === doorOf(s.stored.address));
  }

  private forgetKeyOf(s: Server) {
    if (s.stored.knownAs) forgetKey(s.stored.knownAs);
    delete s.stored.knownAs;
    delete this.store.known?.[doorOf(s.stored.address)];
  }

  /** Takes a server out of Pigeon. Its chats stay in the list; what is on the server stays there. */
  async remove(id: string) {
    const s = this.open.get(id);
    if (!s) return;
    // What runs there for this Pigeon ends: nobody would see it.
    const changed = s.conn.failure?.kind === "changed";
    if (s.conn.state === "on") {
      const last = async () => {
        // (A chat that has only just begun has no copy here yet.)
        for (const r of this.runs.values()) if (r.server === id && r.chatId) this.remoteFor(r.cwd)?.mirror(r.chatId);
        for (const p of await s.conn.ask("programs").then(programsOf, () => [])) s.conn.endProgram(p.key);
        // The last of its chats' words come here first: afterwards nothing can fetch them.
        await Promise.allSettled(this.mirrorsOf(id).map(([, m]) => m.sync()));
      };
      await Promise.race([last().catch((e: Error) => log("servers", `the last of ${s.name}: ${e.message}`)), new Promise((r) => setTimeout(r, 10_000))]);
    }
    s.conn.stop(false);
    this.dropMirrors(id);
    // Connected again, its fingerprint is asked about again (it may have been set up anew). Another
    // sign-in on that computer goes on with it, unless you took this one out because it changed.
    if (changed || !this.sharesDoor(s)) this.forgetKeyOf(s);
    else delete s.stored.knownAs;
    this.open.delete(id);
    for (const r of [...this.runs.values()]) if (r.server === id) this.runs.delete(r.key);
    this.saveRuns();
    if (this.store.folders.some((f) => f.server === id)) {
      s.stored.removed = true;
      s.stored.sealed = null;
    } else this.store.servers = this.store.servers.filter((x) => x.id !== id);
    this.save();
    this.changed();
  }

  // ------------------------------------------------------------ folders

  async folders(id: string, p: string): Promise<ServerFolders> {
    const s = this.open.get(id);
    if (!s) return { ok: false, err: "That server isn’t in Pigeon any more." };
    try {
      await s.connect(true);
      const r = foldersOf(await s.conn.ask("folders", { path: p || "~" }));
      return { ok: true, ...r, shown: s.shown(r.path), upShown: r.up };
    } catch (e) {
      const code = (e as Error).message;
      return { ok: false, err: /ENOENT/.test(code) ? "There’s no folder there." : /ENOTDIR/.test(code) ? "That’s a file, not a folder." : /EACCES/.test(code) ? "You can’t open that folder with this sign-in." : code };
    }
  }

  /** Makes a folder on a server a project here: its stand-in, and the project's id. */
  async openFolder(id: string, p: string): Promise<{ ok: true; folder: ServerFolder } | { ok: false; err: string }> {
    const s = this.open.get(id);
    if (!s) return { ok: false, err: "That server isn’t in Pigeon any more." };
    const r = await this.folders(id, p);
    if (!r.ok) return r;
    if (r.path.replace(/[^A-Za-z0-9]/g, "-").length > 200) return { ok: false, err: "That folder’s path is too long for Claude Code. Choose one nearer the top." };
    let f = this.store.folders.find((x) => x.server === id && x.path === r.path);
    if (!f) {
      const name = r.path === s.info?.home ? "home" : path.posix.basename(r.path) || "root";
      const parent = path.posix.basename(path.posix.dirname(r.path));
      const mine = this.store.folders;
      // Two folders of the same name are two projects.
      const free = (n: string) => !mine.some((x) => folderKeyOf(path.basename(x.dir)) === folderKeyOf(`${n} @ ${s.name}`));
      const first = safeName(name) || "folder";
      let label = first;
      if (!free(label) && parent) label = safeName(`${label} (${parent})`);
      for (let n = 2; !free(label); n++) label = `${first.slice(0, 40).trim()} ${n}`;
      f = { server: id, path: r.path, name: label, dir: path.join(appDataDir(), "servers", id, standInMark(r.path), `${label} @ ${s.name}`) };
      mine.push(f);
    }
    makeStandIn(f.dir);
    this.save();
    this.changed();
    return { ok: true, folder: this.folderInfo(s, f) };
  }

  /** Where a chat in this folder really runs; null for a folder of this PC. */
  remoteFor(cwd: string | null | undefined): RemoteFolder | null {
    if (!cwd || !this.store.folders.length) return null;
    const f = this.store.folders.find((x) => same(x.dir, cwd));
    if (!f) return null;
    const s = this.open.get(f.server);
    if (s) return new RemoteFolder(s, f, this);
    const gone = this.store.servers.find((x) => x.id === f.server);
    if (!gone) return null;
    let g = this.goneOnes.get(gone.id);
    if (!g) this.goneOnes.set(gone.id, (g = new Server({ ...gone, removed: true }, this)));
    return new RemoteFolder(g, f, this);
  }

  /** The folder a chat's copy here belongs to, by where that copy is. */
  forTranscript(file: string | null): RemoteFolder | null {
    if (!file || !this.store.folders.length) return null;
    const dir = path.basename(path.dirname(file)).toLowerCase();
    const f = this.store.folders.find((x) => encodeCwd(x.dir).toLowerCase() === dir);
    return f ? this.remoteFor(f.dir) : null;
  }

  /** The names of the servers, by the ids of the projects on them. */
  projects(): Record<string, OnServer> {
    const out: Record<string, OnServer> = {};
    for (const f of this.store.folders) {
      const x = this.store.servers.find((y) => y.id === f.server);
      if (!x) continue;
      const home = x.info?.home;
      out[projectIdForCwd(f.dir, os.homedir()).projectId] = { id: x.id, server: x.name, name: f.name, shown: home && f.path.startsWith(`${home}/`) ? `~${f.path.slice(home.length)}` : f.path, gone: !!x.removed };
    }
    return out;
  }

  // ------------------------------------------------------------ transcripts

  mirrorFor(r: RemoteFolder, id: string): Mirror {
    const key = `${r.dir}|${id}`;
    let m = this.mirrors.get(key);
    if (!m) {
      const files: Files = {
        sizes: (dir, prefix) => r.conn.ask("sizes", { dir, prefix }),
        read: (p, from, max) => r.conn.ask("read", { path: p, from, max }, 60_000),
        add: (p, at, d) => r.conn.ask("add", { path: p, at, d }, 60_000),
      };
      const places = {
        get: (k: string) => this.places.get(k),
        set: (k: string, p: Place) => {
          this.places.set(k, p);
          this.savePlaces();
        },
      };
      m = new Mirror(files, r.remoteTranscripts, r.localTranscripts, r.path, r.dir, id, places, () => this.emit("wrote", id));
      this.mirrors.set(key, m);
      if (this.mirrors.size > 200) this.mirrors.delete(this.mirrors.keys().next().value!);
    }
    return m;
  }

  private mirrorsOf(server: string) {
    const dirs = this.store.folders.filter((f) => f.server === server).map((f) => `${f.dir}|`);
    return [...this.mirrors].filter(([key]) => dirs.some((d) => key.startsWith(d)));
  }
  private dropMirrors(server: string) {
    for (const [key] of this.mirrorsOf(server)) this.mirrors.delete(key);
  }

  private savePlaces(now = false) {
    if (this.placesTimer && !now) return;
    if (this.placesTimer) clearTimeout(this.placesTimer);
    this.placesTimer = null;
    const write = () => {
      this.placesTimer = null;
      writeJson(this.file("server-places.json"), Object.fromEntries(this.places));
    };
    if (now) write();
    else this.placesTimer = setTimeout(write, 500);
  }

  // ------------------------------------------------------------ what runs there

  saveRun(r: Run) {
    if (this.leaving) return;
    r.seen = Date.now();
    this.runs.set(r.key, r);
    this.saveRuns();
  }

  dropRun(key: string) {
    // (While the app closes, what runs there stays on the list: that is what the next start goes by.)
    if (this.leaving || !this.runs.delete(key)) return;
    this.saveRuns();
  }

  /** A program nobody goes on with: it ends, and so does what was kept of it. */
  end(r: Run) {
    this.open.get(r.server)?.conn.endProgram(r.key);
    this.dropRun(r.key);
  }

  private saveRuns() {
    writeJson(this.file("server-runs.json"), [...this.runs.values()]);
  }

  /** The chats that went on (or ended) on a server while this app was closed. */
  runsOn(server: string): Run[] {
    return [...this.runs.values()].filter((r) => r.server === server);
  }

  /**
   * The first connection of this run of the app: programs left there are gone on with ("rejoin", with
   * the run and what the server says of it), or ended when nobody can use them any more.
   */
  async met(s: Server) {
    this.changed();
    if (!this.seen.has(s.id)) {
      const there = new Map(programsOf(await s.conn.ask("programs")).map((p) => [p.key, p]));
      this.seen.add(s.id);
      const runs = this.runsOn(s.id);
      for (const p of there.values()) if (!runs.some((r) => r.key === p.key)) s.conn.endProgram(p.key);
      for (const r of runs) {
        const p = there.get(r.key);
        const remote = this.remoteFor(r.cwd);
        const again = p && remote && r.chatId && (!p.ended || p.waiting) ? p : null;
        if (!again) {
          if (p) s.conn.endProgram(p.key);
          this.runs.delete(r.key);
        }
        if (r.chatId && remote) await remote.mirror(r.chatId).sync().catch((e: Error) => log("servers", `${r.chatId}: ${e.message}`));
        if (again) this.emit("rejoin", r, again);
      }
      this.saveRuns();
    }
    void s.updateTools().catch((e: Error) => log("servers", `updating ${s.name}: ${e.message}`));
  }

  /** The app is closing: what runs on the servers carries on, and nothing said from here on reaches it. */
  leave() {
    if (this.leaving) return;
    if (!this.store.servers.length) return void (this.leaving = true);
    const now = Date.now();
    for (const r of this.runs.values()) {
      const c = this.open.get(r.server)?.conn;
      r.seen = c?.lostAt ?? now;
    }
    // (Written before too, as things went: letting go of the programs matters more.)
    for (const write of [() => this.saveRuns(), () => this.savePlaces(true)])
      try {
        write();
      } catch (e) {
        log("servers", `not saved on leaving: ${(e as Error).message}`);
      }
    this.leaving = true;
    // (An agent's program has nobody to answer to without this app.)
    const keep = new Set(this.runs.keys());
    for (const s of this.open.values()) {
      s.conn.endOthers(keep);
      s.conn.stop(true);
    }
  }

  // ------------------------------------------------------------ questions

  ask: Asker = (server, question) => {
    const id = crypto.randomUUID();
    const q = question.trim().slice(0, 500);
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.answer(id, null), 3 * 60_000);
      this.asks.set(id, { ask: { id, server: server.name, question: q, secret: !/yes\/no|\(y\/n\)/i.test(q) }, resolve: (a) => (clearTimeout(timer), resolve(a)) });
      this.emit("ask", this.asks.get(id)!.ask);
    });
  };

  answer(id: string, a: string | null) {
    const x = this.asks.get(id);
    if (!x) return;
    this.asks.delete(id);
    x.resolve(a);
    this.emit("asked", id);
  }

  asked(): ServerAsk[] {
    return [...this.asks.values()].map((a) => a.ask);
  }
}

export const servers = new Servers();
export const remoteFor = (cwd: string | null | undefined) => servers.remoteFor(cwd);
