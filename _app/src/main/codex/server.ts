// The app's one Codex app server (for the workspace this copy of the app is in), started on
// first use and again after it ends. Codex chats share it: its notifications and requests
// carry a thread id, and each goes to the chat with that thread. It also reports the ChatGPT
// plan's usage, kept here for the sidebar.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { AppServer } from "./rpc";
import { codexInstall } from "./locate";
import { copyAt, setAside } from "../tool-copies";
import { appDataDir } from "../paths";
import { log } from "../log";
import { chatKeys, codexServerKey } from "../chat-keys";
import type { RemoteProcess } from "../servers/remote-process";

/** What the app remembers of each chat's Codex thread: where Codex is up to in the transcript. */
export interface ThreadLink {
  threadId: string;
  /** The last transcript entry the thread has seen (its own, or one injected into it). */
  seenUuid: string | null;
}

const linksFile = () => path.join(appDataDir(), "codex-threads.json");

export function readLinks(): Record<string, ThreadLink> {
  try {
    const v = JSON.parse(fs.readFileSync(linksFile(), "utf8"));
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

export function linkFor(conversationId: string): ThreadLink | null {
  const l = readLinks()[conversationId];
  return l && typeof l.threadId === "string" ? l : null;
}

export function saveLink(conversationId: string, link: ThreadLink | null) {
  const all = readLinks();
  if (link) all[conversationId] = link;
  else delete all[conversationId];
  try {
    fs.mkdirSync(path.dirname(linksFile()), { recursive: true });
    fs.writeFileSync(linksFile(), JSON.stringify(all));
  } catch (e) {
    log("codex", `couldn't save the thread links: ${(e as Error).message}`);
  }
}

/** Routes the server's traffic by thread. Events: "rateLimits" (snapshot), "account" (). */
/** A chat's handlers for its thread's traffic, and whether it is working now. */
type ThreadHandlers = {
  onNote: (method: string, params: Record<string, unknown>) => void;
  onRequest: (id: number | string, method: string, params: Record<string, unknown>, server: AppServer) => void;
  busy?: () => boolean;
};

export class CodexHub extends EventEmitter {
  /** `there`: starts the one a chat has on your server (each chat there has its own), instead of this PC's. */
  constructor(private there?: () => RemoteProcess) {
    super();
  }
  private server: AppServer | null = null;
  private starting: Promise<AppServer> | null = null;
  private threads = new Map<string, ThreadHandlers>();
  /** Sub-agents' threads (Codex's own multi-agent work), by the chat thread that started them. */
  private children = new Map<string, string>();
  /** The environment Codex runs with (its folder for this workspace). Set when the app starts. */
  env: NodeJS.ProcessEnv = process.env;
  /** Tests run a scripted stand-in instead of Codex. */
  command: { exe: string; args: string[] } | null = null;
  /** While Codex is being installed nothing may start it (Windows would lock its program). */
  installing = false;
  /** The chat keys the running server started with: a change restarts it once no chat is working. */
  private keysAt = "";
  private keysStale = false;
  /** The program the running server was started from. */
  exe: string | null = null;
  /** When a chat last got the server: one may still be starting its thread (not attached yet). */
  private handedAt = 0;
  /** When Codex's MCP settings (config.toml) last changed, as the running server has them. */
  private configSeen: number | null = null;

  /** The running server, started when needed. Rejects when Codex isn't installed or won't start. */
  get(): Promise<AppServer> {
    if (this.there) {
      if (this.server?.alive) return Promise.resolve(this.server);
      return (this.starting ??= this.launch("codex", {})
        .then((s) => (this.server = s))
        .finally(() => (this.starting = null)));
    }
    if (this.installing) return Promise.reject(new Error("Codex is being installed"));
    // No chat working or starting for a minute, and a newer Codex is here or the keys aren't the ones it started with
    // (changed here, or synced in from another PC): started again. Checked only then (it decrypts them).
    if (this.server?.alive && this.threads.size === 0 && Date.now() - this.handedAt > 60_000 && (JSON.stringify(chatKeys()) !== this.keysAt || (!this.command && codexInstall().path !== this.exe))) this.stop();
    this.handedAt = Date.now();
    if (this.server?.alive) return Promise.resolve(this.server);
    if (this.starting) return this.starting;
    const exe = this.command?.exe ?? codexInstall().path;
    if (!exe) return Promise.reject(new Error("Codex isn't installed on this PC"));
    // The workspace's API keys for chats (Settings > Keys) come with it.
    const keys = chatKeys();
    const env = { ...this.env, ...Object.fromEntries(Object.entries(keys).filter(([k]) => codexServerKey(k))) };
    this.keysAt = JSON.stringify(keys);
    // A new server reads Codex's settings as they are now.
    this.configSeen = configChanged(this.env);
    delete env.ELECTRON_RUN_AS_NODE;
    const own = this.command ? null : codexInstall().own?.path;
    const copy = this.command ? null : copyAt(exe);
    this.starting = this.launch(exe, env)
      .catch(async (e: Error) => {
        // The app's own copy won't start: yours, then, and that copy isn't used again.
        if (!copy || !own) throw e;
        const s = await this.launch(own, env);
        setAside("codex", copy.version, "broken");
        log("codex", `Codex ${copy.version} doesn't start (${e.message}): using the one installed here`);
        return s;
      })
      .then((s) => (this.server = s))
      .finally(() => {
        this.starting = null;
      });
    return this.starting;
  }

  /** Starts one, and hands it over once it has answered. */
  private launch(exe: string, env: NodeJS.ProcessEnv): Promise<AppServer> {
    this.exe = exe;
    const s = new AppServer(exe, env, os.homedir(), this.command?.args, this.there?.());
    if (this.there) this.underWay = s;
    s.on("notification", (method: string, params: Record<string, unknown>) => this.onNote(method, params ?? {}));
    s.on("request", (id: number | string, method: string, params: Record<string, unknown>) => {
      const t = typeof params?.threadId === "string" ? this.handlersFor(params.threadId) : undefined;
      if (t) t.onRequest(id, method, params, s);
      // Nobody to ask (the chat has closed): no.
      else s.respondError(id, "Nobody is there to answer this request");
    });
    s.on("exit", (why: string) => {
      log("codex", `app server ended: ${why}`);
      if (this.server === s) this.server = null;
      for (const t of this.threads.values()) t.onNote("app/exited", { why });
    });
    return s.ready.then(
      () => s,
      (e) => {
        s.close();
        throw e;
      },
    );
  }

  private onNote(method: string, params: Record<string, unknown>) {
    if (method === "account/rateLimits/updated") this.emit("rateLimits", params.rateLimits);
    if (method === "account/updated" || method === "account/login/completed") this.emit("account", params);
    const id = typeof params.threadId === "string" ? params.threadId : typeof (params.thread as { id?: unknown })?.id === "string" ? (params.thread as { id: string }).id : null;
    if (!id) return;
    // A sub-agent's thread starting: it belongs to the chat whose thread started it.
    const parent = method === "thread/started" ? (params.thread as { parentThreadId?: unknown; source?: { subAgent?: { thread_spawn?: { parent_thread_id?: unknown } } } } | undefined) : undefined;
    const parentId = parent ? (typeof parent.parentThreadId === "string" ? parent.parentThreadId : parent.source?.subAgent?.thread_spawn?.parent_thread_id) : undefined;
    if (typeof parentId === "string" && !this.threads.has(id) && this.handlersFor(parentId)) this.adopt(id, parentId);
    this.handlersFor(id)?.onNote(method, params);
  }

  /** The handlers for a thread: its chat's, or (a sub-agent's thread) the chat that started it. */
  private handlersFor(id: string): ThreadHandlers | undefined {
    const own = this.threads.get(id);
    if (own) return own;
    const parent = this.children.get(id);
    if (parent) return this.handlersFor(parent);
    // (A chat's own Codex on a server: every thread it has is that chat's or its sub-agents'.)
    return this.there && this.threads.size === 1 ? [...this.threads.values()][0] : undefined;
  }

  /** A sub-agent's thread: what it says goes to the chat that started it. */
  adopt(child: string, parent: string) {
    if (child !== parent && !this.threads.has(child)) this.children.set(child, parent);
  }

  /** The server running now, if any. */
  current(): AppServer | null {
    return this.server?.alive ? this.server : null;
  }

  /** Threads chats have open (none while no Codex chat is working). */
  get openThreads() {
    return this.threads.size;
  }

  /** A chat listens to its thread's traffic. */
  attach(threadId: string, handlers: ThreadHandlers) {
    this.threads.set(threadId, handlers);
  }

  detach(threadId: string) {
    this.threads.delete(threadId);
    // Its sub-agents' threads go too, and theirs (any depth).
    const gone = new Set([threadId]);
    this.children.delete(threadId);
    for (let more = true; more; ) {
      more = false;
      for (const [child, parent] of [...this.children])
        if (gone.has(parent)) {
          gone.add(child);
          this.children.delete(child);
          more = true;
        }
    }
    if (this.keysStale && this.threads.size === 0) {
      this.keysStale = false;
      this.stop();
    }
  }

  /** The keys changed: the server starts again with them before the next chat, never under a working one. */
  keysChanged() {
    if (this.threads.size === 0) this.stop();
    else this.keysStale = true;
  }

  /**
   * Codex's MCP settings changed since the server read them (a server added with `codex mcp add`):
   * its servers are loaded again, once, before a turn. Not while another chat is working (it'd
   * lose its servers mid-turn): then a later turn does it.
   */
  async reloadServersIfChanged(s: AppServer, ownThread: string | null): Promise<void> {
    // One already under way: every chat's turn waits for it.
    if (this.there) return;
    if (this.reloading) return this.reloading;
    const changed = configChanged(this.env);
    if (s !== this.server || changed === null || changed === this.configSeen) return;
    if ([...this.threads].some(([t, h]) => t !== ownThread && h.busy?.())) return;
    // Tried once per change: one that fails isn't tried again before every turn.
    this.configSeen = changed;
    this.reloading = s
      .request("config/mcpServer/reload", {}, 30_000)
      .then(
        () => {},
        (e) => log("codex", `MCP servers weren't loaded again: ${(e as Error).message}`),
      )
      .finally(() => {
        this.reloading = null;
      });
    return this.reloading;
  }
  private reloading: Promise<void> | null = null;

  /** Ends the server (the app is quitting, or the workspace changed). */
  stop() {
    this.server?.close();
    this.underWay?.close();
    this.server = null;
    this.underWay = null;
  }
  /** On a server: one that hasn't answered its hello yet is ended too. */
  private underWay: AppServer | null = null;
}

export const codexHub = new CodexHub();

/** Whether a Codex answers, tried in an empty folder of its own (your sign-in and chats aren't opened by it). */
export async function codexWorks(exe: string): Promise<boolean> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "pigeon-codex-"));
  const env: NodeJS.ProcessEnv = { ...codexHub.env, CODEX_HOME: home };
  delete env.ELECTRON_RUN_AS_NODE;
  const s = new AppServer(exe, env, home);
  try {
    await s.ready;
    return true;
  } catch {
    return false;
  } finally {
    s.close();
    await new Promise((r) => setTimeout(r, 500));
    try {
      fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    } catch {} // a temporary folder
  }
}

/** When Codex's config.toml last changed (null: there isn't one). */
function configChanged(env: NodeJS.ProcessEnv): number | null {
  try {
    return fs.statSync(path.join(env.CODEX_HOME ?? path.join(os.homedir(), ".codex"), "config.toml")).mtimeMs;
  } catch {
    return null;
  }
}
