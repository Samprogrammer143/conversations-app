// A Codex or Gemini chat's side of its server: its program there, the addresses of Pigeon's tools,
// what is kept for a Pigeon started again, and the server's copy of the chat. (Claude's Agent SDK
// has its own way in: see chat/session.ts.)

import fs from "node:fs";
import { log } from "../log";
import { PC } from "../words";
import { servers, type RemoteFolder, type Run } from "./index";
import { newKey, offer, withExists } from "./run";
import type { RemoteProcess } from "./remote-process";

/** How soon after the app wrote something the server's copy of the chat gets it. */
const MIRROR_MS = 400;
/** A shorter time away isn't worth a line in the chat. */
export const AWAY_MS = 60_000;

export class ServerSide {
  run: Run | null;
  proc: RemoteProcess | null = null;
  private offered = new Map<string, { from: string; url: string; release: () => void }>();
  private timer: NodeJS.Timeout | null = null;
  private lostSince: number | null = null;
  private over = false;

  constructor(
    readonly remote: RemoteFolder,
    private engine: "codex" | "agy",
    private o: { cwd: string; rejoin: Run | null; id: () => string | null; busy: () => boolean; settings: () => { model: string; mode: string; effort: string | null }; away: (since: number) => void },
  ) {
    this.run = o.rejoin;
    this.conn = remote.conn;
    this.conn.on("state", this.onLink);
  }

  /** The connection this side goes by. The server was taken out of Pigeon and connected again: the new one, and nothing of the old. */
  private conn: RemoteFolder["conn"];
  private current() {
    if (this.conn === this.remote.conn || this.over) return;
    this.conn.off("state", this.onLink);
    this.conn = this.remote.conn;
    this.conn.on("state", this.onLink);
    for (const x of this.offered.values()) x.release();
    this.offered.clear();
    this.lostSince = null;
  }

  private onLink = () => {
    const state = this.remote.conn.state;
    if (state === "lost") {
      if (this.o.busy()) this.lostSince ??= Date.now();
    } else if (state === "on") {
      if (this.lostSince) this.o.away(this.lostSince);
      this.lostSince = null;
      this.mirrorSoon();
    }
  };

  /** Its program there: the one that carried on, or a new one. */
  start(): RemoteProcess {
    this.current();
    const back = this.o.rejoin && !this.proc;
    if (!back) this.run = { key: newKey(this.engine), chatId: this.o.id(), server: this.remote.server.id, engine: this.engine, cwd: this.o.cwd, ...this.o.settings(), tokens: this.run?.tokens ?? {}, seen: Date.now() };
    servers.saveRun(this.run!);
    const key = this.run!.key;
    const p = this.remote.program({ key, kind: this.engine, tool: this.engine, args: [this.engine === "codex" ? "app-server" : "acp"], cwd: this.remote.path, from: back ? "acked" : undefined });
    p.direct = true;
    p.manualAck = this.engine === "agy";
    p.sayYes(this.run!.mode === "bypassPermissions");
    p.once("exit", () => servers.dropRun(key));
    return (this.proc = p);
  }

  keep(patch: Partial<Run>) {
    if (patch.mode) this.proc?.sayYes(patch.mode === "bypassPermissions");
    if (this.run && !this.over) servers.saveRun(Object.assign(this.run, patch));
  }

  /** One of Pigeon's own tools (its address here) as an address the program there can use. */
  tool(name: string, url: string | null): string | null {
    this.current();
    const had = this.offered.get(name);
    if (had?.from === url) return had.url;
    had?.release();
    this.offered.delete(name);
    const x = offer(this.remote, url, had ? undefined : this.run?.tokens[name]);
    if (!x) return null;
    this.offered.set(name, { from: url!, ...x });
    if (this.run) this.keep({ tokens: { ...this.run.tokens, [name]: x.token } });
    return x.url;
  }

  /** Before a turn: connected, and the chat here has what was written there (and the other way round). */
  async fresh(id: string | null) {
    this.current();
    await this.remote.ready();
    if (id) await this.remote.mirror(id).sync();
  }

  /** The app wrote to the chat: the server's copy gets it. */
  mirrorSoon() {
    this.timer ??= setTimeout(() => {
      this.timer = null;
      const id = this.o.id();
      if (id && this.remote.conn.state === "on") void this.remote.mirror(id).sync().catch((e: Error) => log("servers", `${id}: ${e.message}`));
    }, MIRROR_MS);
  }

  /** The chat was closed. */
  end() {
    if (this.over) return;
    this.over = true;
    this.conn.off("state", this.onLink);
    for (const x of this.offered.values()) x.release();
    this.offered.clear();
    if (this.run) servers.dropRun(this.run.key);
  }
}

/** Where an agent works, when its chat's folder is on a server: its program there ends with this app. */
export function agentSide(cwd: string) {
  const remote = servers.remoteFor(cwd);
  const offered: { release: () => void }[] = [];
  return {
    remote,
    /** The folder as the agent sees it, and as the cards say it. */
    at: remote?.path ?? cwd,
    folder: remote?.folder.name ?? cwd.split(/[\\/]/).pop() ?? cwd,
    /** "isn't installed on this PC" */
    pc: remote ? remote.server.name : `this ${PC}`,
    start(engine: "codex" | "agy"): RemoteProcess {
      const p = remote!.program({ key: newKey("agent"), kind: engine, tool: engine, args: [engine === "codex" ? "app-server" : "acp"], cwd: remote!.path }, () => remote!.ready());
      p.direct = true;
      return p;
    },
    url(url: string | null | undefined): string | null {
      if (!remote || !url) return url ?? null;
      const x = offer(remote, url)!;
      offered.push(x);
      return x.url;
    },
    judge: <T>(f: (exists: (p: string) => boolean) => T): Promise<T> => (remote ? withExists(remote, f) : Promise.resolve(f((p) => fs.existsSync(p)))),
    release: () => offered.splice(0).forEach((x) => x.release()),
  };
}

/** Why a program there couldn't start or stopped, for the chat's card. */
export const notThere = (why: string) => /isn't installed on the server/.test(why);

/** The card for what a server's own trouble stopped; null when it was something else. */
export function serverTrouble(remote: RemoteFolder, name: string, why: string, signedOut: boolean): { title: string; body: string; kind?: "auth"; server?: string } | null {
  const there = remote.server.name;
  if (signedOut) return { title: `${name} isn’t signed in on ${there}`, body: "Sign in there, then send your message again.", kind: "auth", server: remote.server.id };
  if (notThere(why)) return { title: `${name} isn’t installed on ${there}`, body: "Set it up there, then send your message again.", kind: "auth", server: remote.server.id };
  if (/^The folder .+ isn't on the server any more/.test(why)) return { title: `That folder isn’t on ${there} any more`, body: `The folder ${remote.path} isn’t on the server any more. Put it back, or open another folder there. The chat stays here.` };
  if (why.startsWith(remote.cant)) return { title: remote.cant, body: why.slice(remote.cant.length).replace(/^\.\s*/, "") || "Try again in a moment." };
  return null;
}
