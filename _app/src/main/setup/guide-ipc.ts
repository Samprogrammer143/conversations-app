// The guided setup for the windows that show it (Figma S1 to S9; features/setup): where it is, the
// workspaces found on GitHub, the chats on their way, the accounts, and letting this PC in. The
// parts are in files of their own beside this one; main.ts only hands over what the app has.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { app, clipboard, ipcMain, shell, type IpcMainInvokeEvent } from "electron";
import type { FoundWorkspaces, GuideCompany, GuideDownload, GuideState, GuideStepId, Pairing } from "../../shared/guide";
import { isStore } from "../../shared/dirs";
import type { PasswordSync } from "../browser/vault-sync";
import { ensureParts, partsHere } from "../first-run/parts";
import { CHATS_NAME, chatsRepository } from "../first-run/github";
import { log } from "../log";
import { readSyncConfig, repoDir, thisMachine } from "../paths";
import { readDevices } from "../sync/repo-read";
import { PC } from "../words";
import { baseEngine, baseEnv, currentWorkspace, folders, listWorkspaces, mainRemote, newWorkspaceId } from "../workspace";
import { isRemote, repoKey, runTool, setUpWorkspace, setupError } from "../workspace-actions";
import { AccountsBoard, COMPANIES, type Company } from "./accounts";
import { downloadChats, DownloadStopped } from "./chats-download";
import { findWorkspaces, takeLink, takeWorkspace } from "./find-workspaces";
import { accountFile, type Chosen, GitHubAccount, GitHubError, type GitHubOptions, keepIn, namedIn } from "./github-account";
import { Guide, type GuideChats, type MadeNote } from "./guide";

/** The sync engine's version that came with the question on the other PC's screen (PairingCard). */
const ASKS_BY_ITSELF = 6;

export interface GuideHost {
  /** Asked by one of the app's own windows. */
  ours(e: IpcMainInvokeEvent): boolean;
  broadcast(event: string, payload: unknown): void;
  accepted(): boolean;
  /** The licence and the plans' terms accepted: the app may start from here on. */
  accept(): void;
  /** The setup's window, at a step (null: where it was). */
  open(): void;
  close(): void;
  openWorkspace(id: string): void;
  /** A repository was just connected: the sync and the list look now. */
  connected(): void;
  companies: Record<GuideCompany, Company>;
  signInCode(code: string): Promise<{ ok: boolean; err?: string }>;
  passwords: PasswordSync;
  /** You let another PC of yours in. */
  approved?(): void;
  made: MadeNote;
  github?: GitHubOptions;
}

/**
 * Whether a step is done, for the steps built elsewhere (projects, rest): true or false as this PC
 * sees it, null when it doesn't apply here, undefined when it can't tell.
 */
const facts = new Map<GuideStepId, () => boolean | null | undefined>();
export const guideFact = (step: GuideStepId, fn: () => boolean | null | undefined) => void facts.set(step, fn);

let account: GitHubAccount | null = null;
let options: GitHubOptions = {};
/** This workspace's GitHub account, for all that is kept there. */
export const setupGitHub = () => (account ??= new GitHubAccount({ keep: keepIn(() => accountFile(currentWorkspace().dataDir)), ...options }));

/**
 * One to look for a workspace with. It begins as this workspace's; choosing another in it is nobody
 * else's business: it goes to the workspace it was chosen for, once that's connected (giveAccount).
 */
function anotherGitHub(from: Chosen | null = setupGitHub().choice): GitHubAccount {
  const gh = new GitHubAccount(options);
  gh.use(from);
  return gh;
}
function giveAccount(workspace: string, chosen: Chosen | null) {
  if (workspace === currentWorkspace().id) setupGitHub().use(chosen);
  else keepIn(() => accountFile(folders(workspace).dataDir)).write(chosen);
}
/** The repository a link stands for, looked at first, with the account to open it with. Throws in words. */
export async function lookAtLink(address: string, gh = anotherGitHub()): Promise<Awaited<ReturnType<typeof takeLink>> & { account: Chosen | null }> {
  // (One of another PC's workspaces says whose it is.)
  const who = namedIn(address);
  if (who && who.toLowerCase() !== gh.choice?.login.toLowerCase()) await (gh = anotherGitHub(null)).as(who);
  return { ...(await takeLink(gh, address)), account: gh.choice };
}

let live: GuideSetup | null = null;
/** Something a step goes by changed: the card and the setup look again. */
export const guideChanged = () => live?.tell();

class GuideSetup {
  private guide = new Guide(() => currentWorkspace().dataDir);
  private board: AccountsBoard;
  private down: GuideDownload | null = null;
  private stop: AbortController | null = null;
  private quiet = new Map<number, () => void>();
  private checkedAt = 0;
  private later: NodeJS.Timeout | null = null;
  /** "What brings you here?" is asked again. */
  private fresh = false;
  /** The GitHub account a workspace is being looked for with, for as long as that window is open. */
  private choosing: GitHubAccount | null = null;

  constructor(private h: GuideHost) {
    this.board = new AccountsBoard(h.companies, (l) => {
      h.broadcast("guide-accounts", l);
      this.tell();
    });
    h.passwords.on("status", () => {
      h.broadcast("pairing", this.pairing());
      this.tell();
    });
    // Something begun by mistake isn't gone on with by itself: "new" is asked again until you've accepted.
    const s = this.guide.read();
    if (s?.why === "new" && !h.accepted() && !this.connected()) this.fresh = true;
  }
  private connected = () => !!readSyncConfig()?.remote;

  state(): GuideState {
    const saved = this.guide.read();
    const p = this.h.passwords.status();
    const connected = this.connected();
    const seen: Partial<Record<GuideStepId, boolean | null>> = {};
    const know = (id: GuideStepId, v: boolean | null | undefined) => v !== undefined && (seen[id] = v);
    know("accounts", this.board.anySignedIn() ?? undefined);
    know("chats", connected);
    // Nobody else has passwords or keys here: there is nothing to get.
    if (connected && p.at) know("keys", p.joined ? (p.pcs.length > 1 ? true : null) : p.othersHave ? false : null);
    else if (!connected && saved?.why === "new") know("keys", null);
    for (const [id, fn] of facts) know(id, fn());
    return {
      begun: !!saved,
      why: this.fresh ? null : (saved?.why ?? null),
      at: saved?.at ?? null,
      steps: this.guide.steps(seen),
      away: saved?.away ?? false,
      download: this.down,
      connected,
      accepted: this.h.accepted(),
      signedIn: this.board.list().filter((a) => a.state === "in").map((a) => a.id),
    };
  }

  /** The windows hear of it, a few times a second at most. */
  tell() {
    if (this.later) return;
    this.later = setTimeout(() => {
      this.later = null;
      this.h.broadcast("guide", this.state());
    }, 100);
  }

  pairing(): Pairing {
    const s = this.h.passwords.status();
    const me = thisMachine();
    // The one that was on last: where you're sent to say yes.
    const devices = readDevices(repoDir());
    const seen = new Map(devices.map((d) => [d.name, d.lastSeenAt ?? ""]));
    const others = s.pcs.filter((n) => n !== me).sort((a, b) => (seen.get(b) ?? "").localeCompare(seen.get(a) ?? ""));
    const engine = devices.find((d) => d.name === others[0])?.engine;
    return { ...s, otherPc: others[0] ?? null, otherSeen: seen.get(others[0]) || null, otherOlder: typeof engine === "number" && engine < ASKS_BY_ITSELF, thisPc: me };
  }

  // ------------------------------------------------------------ the chats

  /** Goes on with a download the app was closed during. */
  resume() {
    const c = this.guide.read()?.chats;
    if (c && !c.error) void this.bring(c);
    else if (c?.error) this.down = this.at(c, { phase: "failed", error: c.error });
  }

  private at = (c: GuideChats, p: Partial<GuideDownload>): GuideDownload => ({ name: c.name, phase: "looking", done: 0, total: null, left: null, error: null, workspace: c.workspace, ...p });

  /** Where a repository goes: the first workspace when it has none, else one of its own. */
  private target(name: string): string {
    return mainRemote() ? newWorkspaceId(name) : "main";
  }

  /** The workspace on this PC that has this repository. */
  private known = (remote: string) => listWorkspaces().workspaces.find((w) => (w.remote ?? (w.id === "main" ? mainRemote() : null)) && repoKey((w.remote ?? mainRemote())!) === repoKey(remote));

  private chooser(e: IpcMainInvokeEvent): GitHubAccount {
    if (this.choosing) return this.choosing;
    const gh = (this.choosing = anotherGitHub(this.guide.read()?.chats?.account));
    e.sender.once("destroyed", () => this.choosing === gh && (this.choosing = null));
    return gh;
  }

  /** Starts bringing it here, written down first. Throws in words. */
  private begin(name: string, remote: string, bytes: number, account: Chosen | null) {
    if (this.stop) throw new Error("Your chats are on their way already.");
    if (!isRemote(remote)) throw new Error("That doesn’t look like a repository address (https://github.com/you/repo).");
    const known = this.known(remote);
    if (known) throw new Error(`That one is on this ${PC} already: it’s your ${known.name} workspace.`);
    const chats: GuideChats = { workspace: this.target(name), name, remote, bytes, account, error: null };
    this.guide.chats(chats);
    void this.bring(chats);
  }

  private async bring(c: GuideChats) {
    const stop = (this.stop = new AbortController());
    this.down = this.at(c, {});
    this.tell();
    const { syncHome } = folders(c.workspace);
    try {
      await downloadChats({
        syncHome,
        remote: c.remote,
        bytes: c.bytes,
        signal: stop.signal,
        progress: (p) => {
          this.down = this.at(c, { ...p, total: p.total ?? (p.phase === "looking" ? null : (this.down?.total ?? null)) });
          this.tell();
        },
      });
      if (stop.signal.aborted) return;
      this.down = this.at(c, { phase: "connecting" });
      this.tell();
      const err = await this.connect(c);
      if (stop.signal.aborted) return;
      if (err) throw new DownloadStopped(err);
      if (c.workspace === "main" && c.account !== undefined) giveAccount("main", c.account);
      this.choosing = null;
      this.guide.chats(null);
      this.down = this.at(c, { phase: "done" });
      this.h.made.clear();
      if (c.workspace === "main") {
        this.guide.mark("chats", "done");
        this.h.connected();
      } else {
        // The rest of its setup is asked in its own window.
        const its = new Guide(() => folders(c.workspace).dataDir);
        its.begin(this.guide.read()?.why ?? "another");
        this.h.broadcast("workspaces-changed", null);
      }
      log("setup", `the chats are here (${c.workspace})`);
    } catch (e) {
      if (stop.signal.aborted) return;
      const error = e instanceof DownloadStopped ? e.message : "Something went wrong. Try again.";
      if (!(e instanceof DownloadStopped)) log("setup", `bringing the chats stopped: ${(e as Error).stack}`);
      this.guide.chats({ ...c, error });
      this.down = this.at(c, { phase: "failed", error });
    } finally {
      if (this.stop === stop) this.stop = null;
      this.tell();
    }
  }

  /** The sync set up on what was downloaded; what went wrong, in words. */
  private async connect(c: GuideChats): Promise<string | null> {
    if (c.workspace !== "main") {
      const r = await setUpWorkspace({ id: c.workspace, name: c.name, remote: c.remote, account: c.account });
      return r.ok ? null : (r.err ?? "The set-up stopped. Try again.");
    }
    if (isStore()) {
      const parts = await ensureParts();
      if (!partsHere()) return parts.err ?? "Pigeon’s own parts couldn’t be downloaded. Try again.";
    }
    const r = await runTool([path.join(path.dirname(baseEngine()), "install.mjs"), "--remote", c.remote, "--machine", (!app.isPackaged && process.env.PIGEON_TEST_MACHINE) || os.hostname(), "--upload-later"], baseEnv(), 60 * 60_000);
    if (r.code === 0) return null;
    log("setup", `connecting the repository didn't work: ${r.out.trim().slice(-600)}`);
    return setupError(r.out);
  }

  /** Another one is wanted, or none: what came so far is cleared away. */
  private async leave() {
    const c = this.guide.read()?.chats;
    this.stop?.abort();
    this.stop = null;
    this.guide.chats(null);
    this.down = null;
    this.tell();
    if (!c) return;
    // (Only what this download made: never a folder that's in use.)
    const home = folders(c.workspace).syncHome;
    await new Promise((r) => setTimeout(r, 300));
    await fs.promises.rm(path.join(home, "repo.arriving"), { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {});
    if (!fs.existsSync(path.join(home, "config.json"))) await fs.promises.rm(path.join(home, "repo"), { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {});
  }

  quit() {
    this.stop?.abort();
    for (const off of this.quiet.values()) off();
  }

  /** Watches for as long as the window that asked is on that screen. */
  private watch(e: IpcMainInvokeEvent, on: boolean) {
    const id = e.sender.id;
    this.quiet.get(id)?.();
    this.quiet.delete(id);
    if (!on) return;
    const off = this.h.passwords.watch();
    this.quiet.set(id, off);
    e.sender.once("destroyed", () => {
      if (this.quiet.get(id) !== off) return;
      off();
      this.quiet.delete(id);
    });
  }

  /** What your phone can answer for another PC that wants to join (the same as the buttons here). */
  fromPhone: Record<string, (...args: unknown[]) => unknown> = {};

  register() {
    const handle = (channel: string, fn: (e: IpcMainInvokeEvent, ...args: any[]) => unknown) =>
      ipcMain.handle(channel, (e, ...args) => {
        if (!this.h.ours(e)) throw new Error("Not from this window.");
        return fn(e, ...args);
      });
    /** Done, or what went wrong in words. */
    const said = async (fn: () => unknown): Promise<{ ok: boolean; err?: string }> => {
      try {
        await fn();
        return { ok: true };
      } catch (e) {
        if (!(e instanceof Error)) return { ok: false, err: "Something went wrong. Try again." };
        return { ok: false, err: e.message };
      }
    };
    const agreed = () => {
      if (!this.h.accepted()) throw new Error("Accept the licence and terms first.");
    };
    handle("guide:state", () => {
      if (Date.now() - this.checkedAt > 60_000) {
        this.checkedAt = Date.now();
        void this.board.refresh();
      }
      return this.state();
    });
    handle("guide:begin", (_e, why: unknown) => (this.guide.begin(why), (this.fresh = false), this.tell()));
    handle("guide:mark", (_e, step: unknown, as: unknown) => (this.guide.mark(step, as), this.tell()));
    handle("guide:show", (_e, step: unknown) => this.guide.show(step));
    handle("guide:putAway", () => (this.guide.putAway(), this.tell()));
    handle("guide:open", (_e, step: unknown) => {
      this.guide.begin(null);
      if (step) this.guide.show(step);
      this.tell();
      this.h.open();
    });
    handle("guide:accept", () => (this.h.accept(), this.tell()));
    handle("guide:close", () => this.h.close());

    handle("guide:workspaces", async (e, another: unknown): Promise<FoundWorkspaces> => {
      const gh = this.chooser(e);
      if (another === true)
        try {
          await gh.useAnother();
        } catch (err) {
          if (!(err instanceof GitHubError)) throw err;
          return { account: null, list: [], complete: false, canChange: gh.canUseAnother(), error: err.message };
        }
      return findWorkspaces(gh);
    });
    handle("guide:take", (e, key: unknown) =>
      said(async () => {
        agreed();
        if (typeof key !== "string" || !/^(invite:)?\d{1,15}$/.test(key)) throw new Error("That isn’t one of them.");
        const gh = this.chooser(e);
        const r = await takeWorkspace(gh, key);
        this.begin(r.name, gh.addressFor(r.remote), r.bytes, gh.choice);
      }),
    );
    handle("guide:takeAddress", (e, remote: unknown) =>
      said(async () => {
        agreed();
        const r = await lookAtLink(String(remote ?? "").trim(), this.chooser(e));
        this.begin(r.name, r.remote, r.bytes, r.account);
      }),
    );
    handle("guide:makeNew", (e) =>
      said(async () => {
        agreed();
        if (this.stop) throw new Error("Your chats are on their way already.");
        const gh = this.chooser(e);
        this.begin(CHATS_NAME, await chatsRepository(gh, this.h.made, (r) => !!this.known(r)), 0, gh.choice);
      }),
    );
    handle("guide:retry", () => {
      const c = this.guide.read()?.chats;
      if (!c || this.stop) return;
      this.guide.chats({ ...c, error: null });
      void this.bring({ ...c, error: null });
    });
    handle("guide:leaveDownload", () => this.leave());
    handle("guide:openWorkspace", (_e, id: unknown) => typeof id === "string" && this.h.openWorkspace(id));

    const company = (v: unknown): v is GuideCompany => COMPANIES.includes(v as GuideCompany);
    handle("guide:accounts", (_e, again: unknown) => {
      if (again === true) return this.board.refresh();
      void this.board.refresh();
      return this.board.list();
    });
    handle("guide:signIn", (_e, c: unknown) => void (company(c) && this.board.signIn(c)));
    handle("guide:cancelSignIn", (_e, c: unknown) => void (company(c) && this.board.cancel(c)));
    handle("guide:signInCode", (_e, code: unknown) => (typeof code === "string" ? this.h.signInCode(code) : { ok: false }));
    // (The address stays here: the window only says which.)
    handle("guide:openPage", (_e, c: unknown) => {
      const page = company(c) && this.board.page(c);
      if (page) void shell.openExternal(page);
    });
    handle("guide:copyPage", (_e, c: unknown) => {
      const page = company(c) && this.board.page(c);
      if (page) clipboard.writeText(page);
      return !!page;
    });

    const pw = this.h.passwords;
    const pcId = (v: unknown) => {
      if (typeof v !== "string" || !/^[A-Za-z0-9_-]{6,80}$/.test(v)) throw new Error("That PC isn’t asking any more.");
      return v;
    };
    const words = (v: unknown) => {
      if (typeof v !== "string" || !/^[a-z]{3,8}( [a-z]{3,8}){3}$/.test(v)) throw new Error("The other PC has an older version. Update both, then try again.");
      return v;
    };
    handle("guide:pairing", (e, on: unknown) => {
      if (typeof on === "boolean") this.watch(e, on);
      return this.pairing();
    });
    handle("guide:ask", () => said(() => (agreed(), pw.join())));
    handle("guide:stopAsking", () => said(() => pw.withdraw()));
    handle("guide:wordsMatch", (_e, code: unknown) => said(() => pw.confirmJoin(words(code))));
    handle("guide:recovery", (_e, text: unknown) => said(() => (agreed(), typeof text === "string" && text.length < 1000 ? pw.useRecovery(text) : null)));
    const both = (channel: string, fn: (...args: unknown[]) => unknown) => {
      handle(channel, (_e, ...args) => fn(...args));
      this.fromPhone[channel] = fn;
    };
    both("guide:answer", (id) => said(() => pw.answer(pcId(id))));
    both("guide:approve", (id, code) => said(async () => {
      await pw.approve(pcId(id), words(code));
      this.h.approved?.();
    }));
    both("guide:decline", (id) => said(() => pw.decline(pcId(id))));
    this.fromPhone["guide:pairing"] = () => this.pairing();
    // (To look at. A sign-in that is under way here has a page that is only for this PC.)
    this.fromPhone["guide:accounts"] = async () => (await this.board.refresh()).map((a) => ({ ...a, page: null }));
  }

  /** What the rest of the app says of sign-ins, wherever they were started. */
  heard(event: string, payload: any) {
    if (event === "codex-account") void this.board.ended("chatgpt", payload?.ok !== false, payload?.err);
    else if (event === "agy-account") void this.board.ended("gemini", payload?.ok !== false, payload?.err);
    else if (event === "signin-finished" && payload?.id === currentWorkspace().id) void this.board.ended("claude", payload?.ok !== false, payload?.err);
  }
}

export function startGuide(h: GuideHost) {
  options = h.github ?? {};
  const g = (live = new GuideSetup(h));
  g.register();
  g.resume();
  app.on("before-quit", () => g.quit());
  return { heard: (event: string, payload: unknown) => g.heard(event, payload), begun: () => g.state().begun, fromPhone: g.fromPhone };
}
