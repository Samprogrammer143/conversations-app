// The Store version's first screens (Figma: Store first run): the website's version found on the
// PC, the tools Pigeon needs, and whether to sync. Then the usual welcome.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ChatToolId, SetupState, SetupTool, SetupToolId } from "../../shared/types";
import { isStore } from "../../shared/dirs";
import { log } from "../log";
import { baseEngine, baseEnv, baseRepoDir, mainRemote } from "../workspace";
import { isRemote, runTool, setupError } from "../workspace-actions";
import { makeRepository } from "./github";
import { finishHooks, moveFromOther, openOther, otherHere } from "./move";
import { ensureParts, partsHere } from "./parts";
import type { Earlier } from "./earlier";
import { isOtherSource } from "../../shared/chat-import";
import { findTool, installTool, isChatTool, TOOLS } from "./tools";
import type { MadeNote } from "../setup/guide";

export interface FirstRunHost {
  isDone(): boolean;
  setDone(): void;
  /** The sync does nothing by itself until the welcome is accepted, in a terminal either. */
  hold?(): void;
  changed(s: SetupState): void;
  /** Starts the app again (from the folders and PATH as they are now). */
  restart(): void;
  quit(): void;
  /** The tools or parts have changed: Claude Code and its SDK are looked for again. */
  refresh(): Promise<unknown>;
  /** Chats that are working now: a restart would cut them off. */
  working(): number;
  /** The chats already on this PC, to bring in or not. */
  earlier?: Earlier;
  github?: { api?: string; manager?: string };
  /** The repository being made or just made, kept across a restart until it's connected. */
  made?: MadeNote;
}

export class FirstRun {
  private s: SetupState;
  private stop: AbortController | null = null;

  constructor(private host: FirstRunHost) {
    this.s = { screen: "done", tools: [], chosen: [], earlier: null, busy: null, error: null, progress: null, later: false };
    if (!isStore()) return;
    // At every start: this also puts the ones missing from this app's PATH on it, for all it starts.
    this.s.tools = this.look();
    if (host.isDone()) {
      void finishHooks();
      return;
    }
    if (otherHere()) this.s.screen = "other";
    else this.toTools();
  }

  state = () => this.s;
  /** The first screens still have to be gone through. */
  pending = () => this.s.screen !== "done" && !this.s.later;

  private set(p: Partial<SetupState>) {
    this.s = { ...this.s, ...p };
    this.host.changed(this.s);
  }
  private tool(id: SetupTool["id"], p: Partial<SetupTool>) {
    this.set({ tools: this.s.tools.map((t) => (t.id === id ? { ...t, ...p } : t)) });
  }
  private look(): SetupTool[] {
    return TOOLS.map((id) => ({ id, state: findTool(id) ? "here" : "missing" }));
  }

  private toTools() {
    const tools = this.look();
    // Closed while it was connecting, which went on and finished: nothing is left to ask.
    if (tools.some((t) => isChatTool(t.id) && t.state === "here") && partsHere() && mainRemote()) {
      this.host.setDone();
      return;
    }
    this.s = { ...this.s, screen: "tools", tools, error: null, busy: null };
  }

  /** Whose models you want, of those this PC lacks. */
  choose(id: unknown, on: unknown) {
    if (typeof id !== "string" || !isChatTool(id) || this.stop) return;
    this.set({ chosen: [...this.s.chosen.filter((x) => x !== id), ...(on === true ? [id] : [])] });
  }
  /** One that's still to be installed: what Pigeon itself needs, and whoever you chose. */
  private wanted = (t: SetupTool) => t.state === "missing" && (!isChatTool(t.id) || this.s.chosen.includes(t.id as ChatToolId));

  /** "Install 2 tools", and "Try again" for the one that didn't. */
  async install(only?: SetupTool["id"]): Promise<void> {
    if (this.stop) return;
    // Everything is here already: straight on.
    if (this.s.screen === "tools" && partsHere() && !this.s.tools.some(this.wanted)) return this.next();
    const stop = (this.stop = new AbortController());
    const list = this.s.tools.filter((t) => t.id !== "parts");
    const parts: SetupTool = this.s.tools.find((t) => t.id === "parts") ?? { id: "parts", state: partsHere() ? "here" : "missing" };
    const due = (t: SetupTool) => this.wanted(t) || (t.state === "failed" && (!only || only === t.id || t.id === "parts"));
    this.set({ screen: "installing", error: null, tools: [...list, parts].map((t) => (due(t) ? { id: t.id, state: "waiting" } : t)) });
    try {
      // One at a time, each with Windows' own prompt.
      for (const t of this.s.tools.filter((x) => x.state === "waiting")) {
        if (stop.signal.aborted) break;
        if (t.id === "parts" && !findTool("git")) {
          this.tool("parts", { state: "failed", why: "They need Git first." });
          continue;
        }
        this.tool(t.id, { state: "installing" });
        const r = t.id === "parts" ? await ensureParts() : await installTool(t.id as SetupToolId, stop.signal);
        if (r.ok) this.tool(t.id, { state: "installed" });
        else if (!stop.signal.aborted) this.tool(t.id, { state: "failed", why: r.err });
      }
    } catch (e) {
      log("setup", `installing stopped: ${(e as Error).stack}`);
      this.set({ tools: this.s.tools.map((t) => (t.state === "installing" || t.state === "waiting" ? { ...t, state: "failed", why: "Something went wrong. Try again." } : t)) });
    } finally {
      this.stop = null;
    }
    // The screen first: looking for Claude Code again takes a while, and you may have gone on by then.
    if (stop.signal.aborted) this.set({ screen: "tools", tools: this.look(), busy: null });
    else if (this.s.tools.some((t) => t.state === "failed")) this.set({ screen: "failed", busy: null });
    else this.set({ busy: null });
    await this.host.refresh();
    this.set({}); // (the welcome, if you are there by now, looks again)
  }

  /** Stops after the one being installed. */
  cancel() {
    this.stop?.abort();
    if (this.stop) this.set({ busy: "stopping" });
  }

  /** "Continue", "Continue without it", "I'll do it myself". */
  next() {
    if (this.stop) return;
    const e = this.host.earlier;
    if (!e || this.s.later || e.decided()) return this.toSync();
    this.set({ screen: "import", earlier: null, busy: null, error: null });
    void e
      .find()
      .then((earlier) => {
        if (this.s.screen !== "import" || this.s.earlier) return;
        const earlierIssues = e.issues?.() ?? [];
        if (earlier.length || earlierIssues.length) this.set({ earlier, earlierIssues });
        else this.toSync();
      })
      // Never on to the sync without having asked: they could be uploaded.
      .catch((err) => {
        log("setup", `earlier chats couldn't be looked for: ${(err as Error).message}`);
        if (this.s.screen === "import" && !this.s.earlier) this.set({ error: "Pigeon couldn’t look for earlier chats." });
      });
  }

  private toSync() {
    // Sync is git's work: without it there's nothing to choose yet.
    if (!findTool("git") || mainRemote()) return this.finish();
    this.set({ screen: "sync", busy: null, error: null });
  }

  /** The projects you want here (none: "Not now"). Nothing has been uploaded before this. */
  async bringIn(folders: unknown, others?: unknown) {
    const all = this.s.earlier;
    if (this.s.screen !== "import" || !all || !this.host.earlier) return;
    const chosen = all.map((p) => p.folder).filter((f) => Array.isArray(folders) && folders.includes(f));
    await this.work("import", {}, async () => {
      if (Array.isArray(others)) await this.host.earlier!.choose(chosen, others.filter(isOtherSource));
      else await this.host.earlier!.choose(chosen);
      log("setup", `earlier chats: ${chosen.length} of ${all.length} projects brought in`);
      this.toSync();
    });
  }

  /** Later, from Settings. */
  openSync(): boolean {
    if (!isStore()) return false;
    // (Closed while it was still working: the same screen again, never a second try beside it.)
    if (this.s.busy || this.stop) {
      this.set({ later: true });
      return true;
    }
    if (mainRemote()) return false;
    this.set({ screen: findTool("git") ? "sync" : "tools", tools: this.look(), later: true, busy: null, error: null });
    return true;
  }

  /** Whatever goes wrong, the screen can be used again. */
  private async work(busy: SetupState["busy"], p: Partial<SetupState>, fn: () => Promise<void>) {
    if (this.s.busy) return;
    this.set({ busy, error: null, ...p });
    try {
      await fn();
    } catch (e) {
      log("setup", `${busy} stopped: ${(e as Error).stack}`);
      this.set({ busy: null, progress: null, error: "Something went wrong. Try again." });
    }
  }

  makeRepo = () => this.work("make", {}, async () => {
    // (Made already, but connecting to it didn't work, or the app closed first: the same one again, not a second.)
    const r = await makeRepository({ ...this.host.github, note: this.host.made });
    if (!r.ok || !r.remote) return this.set({ busy: null, error: r.err ?? "GitHub couldn't make the repository." });
    await this.connectTo(r.remote);
  });

  async connect(remote: unknown) {
    if (this.s.busy) return;
    const at = String(remote ?? "").trim();
    if (!isRemote(at)) return this.set({ error: "That doesn't look like a repository address (https://github.com/you/repo)." });
    await this.work("connect", {}, () => this.connectTo(at));
  }

  private async connectTo(remote: string) {
    const claude = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
    if (inOneDrive(claude)) return this.set({ busy: null, error: "Claude Code's folder is inside OneDrive, which would copy every PC's chats over each other. Move it out of OneDrive first." });
    const parts = await ensureParts();
    if (!partsHere()) return this.set({ busy: null, error: parts.err ?? "Pigeon's own parts couldn't be downloaded." });
    const repo = baseRepoDir();
    const fresh = !fs.existsSync(repo);
    // Claude Code in a terminal uploads nothing either, until the welcome is accepted.
    if (!this.s.later) this.host.hold?.();
    // The chats already here go up in the background afterwards, not while you wait.
    const r = await runTool([path.join(path.dirname(baseEngine()), "install.mjs"), "--remote", remote, "--machine", os.hostname(), "--upload-later"], baseEnv(), 2 * 60 * 60_000);
    if (r.code !== 0) {
      log("setup", `connecting the repository didn't work: ${r.out.trim().slice(-600)}`);
      // What this try downloaded, or the next one couldn't take another repository.
      if (fresh && !mainRemote()) fs.rmSync(repo, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
      return this.set({ busy: null, error: setupError(r.out) });
    }
    log("setup", "sync is set up");
    this.host.made?.clear();
    this.host.setDone();
    // From Settings, chats may be working: the restart waits for them.
    if (this.host.working()) this.set({ busy: "restart" });
    while (this.host.working()) await new Promise((r) => setTimeout(r, 1000));
    this.host.restart();
  }

  skipSync() {
    if (this.s.busy) return;
    this.finish();
  }

  move = async () => {
    if (this.s.screen === "other") await this.work("move", { progress: 0 }, () => this.moveHere());
  };
  private async moveHere() {
    let shown = 0;
    const r = await moveFromOther((share) => {
      const p = Math.floor(share * 100);
      if (p > shown) this.set({ progress: (shown = p) });
    });
    if (!r.ok) return this.set({ busy: null, progress: null, error: r.err ?? null });
    this.host.restart();
  }

  keepOther = () => this.work("open", {}, async () => {
    if (await openOther()) return this.host.quit();
    this.set({ busy: null, error: "The other Pigeon didn't open. Open it from the Start menu, and close this one." });
  });

  private finish() {
    this.host.setDone();
    this.set({ screen: "done", busy: null, error: null });
  }
}

function inOneDrive(dir: string): boolean {
  const one = process.env.OneDrive;
  if (!one) return false;
  let real = dir;
  try {
    real = fs.realpathSync.native(dir);
  } catch {}
  const rel = path.relative(one, real);
  return !rel.startsWith("..") && !path.isAbsolute(rel);
}
