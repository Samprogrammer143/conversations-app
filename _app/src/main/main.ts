// Conversations: every Claude Code conversation from all your PCs, in one place.
//
// One process: a tray agent that starts at login and keeps everything current,
// and a window that is a view over the local index (so it opens instantly).

// Before anything: a move from the website's version puts its folders in place.
import "./first-run/finish-move";
// Then: the workspace this app runs in decides every folder the rest of it reads.
import { askedFor, baseEngine, baseEnv, baseRepoDir, currentWorkspace, engineOverridden, folders as workspaceFolders, isWorkspaceId, listWorkspaces, markRelaunch, prepareSwitch, registryPath, renameWorkspace, setDisconnected, sharedDataFile } from "./workspace";
import { dpapiWrap, safeStorageWrap, sharedProtector } from "./shared-lock";
import { dropMark, leftOpen, MARK_EVERY_MS, markOpen, openElsewhere, openNow, startArgs, unmarkOpen } from "./open-windows";
import { shareWorkspace, isRemote, launcherPath, setUpWorkspace, workspacesForWindow, writeLauncher } from "./workspace-actions";
import fs from "node:fs";
import { execFile, spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { AlertWatcher, type AlertWhy } from "./alert";
import { app, BrowserWindow, clipboard, safeStorage, dialog, ipcMain, Menu, nativeImage, nativeTheme, Notification, powerMonitor, powerSaveBlocker, screen, session as electronSession, shell, Tray, type IpcMainInvokeEvent } from "electron";
import type { EditField, EditValue } from "../shared/api";
import { readVersion, versionLabel, worthRestarting, type Version } from "../shared/versions";
import type { AppInfo, Attachment, Automation, ChatTurn, ConversationDetail, ListQuery, McpServerInfo, OwnCopyState, PlanUsage, Settings, SetupToolId } from "../shared/types";
import { IndexService } from "./index/service";
import { chatForRef, storedEdits, conversationDetail, deviceSummaries, itemsPage, listConversations, markSeen, search, sharedWithOthers, sidebarData, teamPeople, type PendingEdits, type QueryContext } from "./index/queries";
import { readDevices } from "./sync/repo-read";
import { createProject, projectFor, projectView, shownPath, type ProjectView } from "./projects";
import { SyncScheduler } from "./sync/scheduler";
import { changeTeam, checkTeamChange, copyTranscript, forgetPrivate, forgetTeam, privateIds, team, teamAt } from "./team";
import { Turns, type OtherTurn } from "./turns";
import { detectEngineVersion, runEngine, runEngineSerial } from "./sync/engine-bridge";
import { readPrivate } from "./sync/team-read";
import { keepTaskbarShortcut } from "./taskbar-shortcut";
import { isStore } from "../shared/dirs";
import { startedAgainstYourWish } from "./store";
import { FirstRun } from "./first-run";
import { earlierChats } from "./first-run/earlier";
import { bringBack, LEFT_OUT, readLeftOut } from "./left-out";
import { ensureParts, partsHere } from "./first-run/parts";
import { findTool, installTool, TOOLS, useStandIn } from "./first-run/tools";
import { claudeChats, claudeProjects, codexSessions, importChats, importPlan, sameFolder } from "./import-chats";
import { workspaceEnv } from "./workspace";
import { sanitizeSettingsPatch, settings } from "./settings";
import { appDataDir, appRepoDir, engineScriptPath, projectsDir, readSyncConfig, repoDir, syncDir, thisMachine } from "./paths";
import { claudeDefaultModel, claudeInstall, hasWindowsTerminal, refreshClaude } from "./claude";
import { agyAccount, agyInstall, agyUsage } from "./antigravity/locate";
import { agyEngine } from "./agents/agy-agent";
import { agySignOut, cancelAgySignIn, installAgy, startAgySignIn, updateAgy } from "./antigravity/account";
import { createFlyout, createMainWindow, createSettingsWindow, createWelcomeWindow, placeFlyout, setBrowserCaption, setTitleBarColors, themeColors, type WindowFiles } from "./windows";
import { chooseFolder, isGenericFolder, launchInTerminal, newChatInCli, openInCli, pullConversation } from "./cli";
import { ChatManager, type McpAction, type ResumePrep } from "./chat/manager";
import { claudeWorks, knownModels, refresh as refreshModels } from "./chat/models";
import { allowCopies, claudeIn, copiesRoot } from "./tool-copies";
import { ToolUpdater, updatesOff, type ToolId } from "./tool-updates";
import { prepareRefs, refsDir, refsIn } from "./chat/refs";
import { lastUsage, refreshUsage } from "./chat/usage";
import { ComposerStore, isComposerKey } from "./composer-state";
import { sweepPidFiles } from "./chat/shell";
import { clearApproval, notifyApproval, parseProtocolArgs, pruneApprovals, registerProtocol } from "./chat/notify";
import { isOpenInTerminal, readRegistry, sessionProcesses, thisPidDomain } from "./chat/terminals";
import { NEEDS_FOLDER, NO_FOLDER, NOT_HERE, OPEN_ON_THIS_PC } from "./handover";
import { encodeCwd, folderForTranscript } from "./resume-folder";
import { displayRemote } from "./remote-display";
import { isAgentId } from "./chat/agents";
import { checkEdit, isDecision, isEffort, isModelName, openableSignIn, isPermissionMode, isRequestId, isStartingMode, isUuid, type PermissionMode } from "./validate";
import { BYPASS_BLOCKED, bypassBlocked, bypassBlockedNow, modeFor } from "./bypass";
import { EditsOverlay, type Overlay } from "./edits-overlay";
import { StartupQueue } from "./startup-queue";
import { cleanStages, writeRunningMark } from "../shell/stages";
import { log, logPath } from "./log";
import { loadSdk, sdkLoadedFrom } from "./chat/sdk";
import { codexHub, codexWorks } from "./codex/server";
import { remoteFor, servers, type Program, type RemoteFolder, type Run } from "./servers";
import { registerServers } from "./servers/ipc";
import { terminalScript, terminalSsh } from "./servers/ssh";
import { chatImageRoots, decodable, keptImage, MAX_THUMB_BYTES, readFileImage, type Thumbnail } from "./inline-images";
import { imageShrink, MAX_KEPT_IMAGE } from "./codex/history";
import { codexInstall, programIn } from "./codex/locate";
import { configureAgents, modelName, writeHandoff } from "./agents/start";
import { startAgentServer } from "./agents/server";
import { claudeEngine } from "./agents/claude-agent";
import { codexEngine } from "./agents/codex-agent";
import { codexHomeFor } from "./codex/locate";
import { cancelChatGptSignIn, cancelWorkspaceChatGptSignIn, closeWorkspaceCodexes, workspaceSignInWaiting, chatGptSignOut, codexAccount, codexUsage, installCodex, startChatGptSignIn, startWorkspaceChatGptSignIn, toCodexUsage, workspaceCodexAccount } from "./codex/account";
import { forgetCodexModels, isCodexModel } from "./codex/models";
import { codexSharing } from "./codex/session";
import { sharedServers } from "./codex/mcp";
import { cannotCopy, checkMerge, copyChanges, copyFileDiff, copyFor, createCopy, discardCopy, mergeCopy, openCopy, readCopies, removeCopy, saveCopy, tidyCopies, type OwnCopy } from "./chat/own-copy";
import { LimitSwitcher } from "./chat/limit-switch";
import { BrowserPane, isWebUrl } from "./browser/pane";
import { startToolServer } from "./browser/tools";
import { browserHooks, ownerOf, registerChat, setBrowserPreferences, setToolServer } from "./browser/owners";
import { readBrowserPreferences, updateBrowserPreferences } from "./browser/preferences";
import { Vault, type Protector } from "./browser/vault";
import { helloSign } from "./browser/hello";
import { PasswordSync } from "./browser/vault-sync";
import { confirmedLogins, previewExport, unchangedExport } from "./browser/import";
import { GOOGLE_ADD_URL, googleAccounts, googleSignOut } from "./browser/google";
import { keyNameAllowed, parseEnvFile, setChatKeys } from "./chat-keys";
import { McpHub } from "./mcp-hub/hub";
import { currentHub, hubbedFor, setHub } from "./mcp-hub";
import { expectedCallback, isExpectedCallback, openCallback } from "./chat/finish-signin";
import { AutomationRunner } from "./automations/runner";
import { lastReplyLine } from "./automations/last-reply";
import { isSchedule } from "../shared/schedule";
import { authStatus, cancelAllLogins, cancelLogin, loginEnded, logout, signingIn, startLogin, submitLoginCode } from "./auth";
import { isMac, macAppMenu, macGitHubSignIn, setStartAtLogin, trayIconFile } from "./mac";
import { showPointer } from "./pointer";
import { useLoginShellPath } from "../shared/login-path";
import { reportProblemUrl } from "../shared/links";
import { PC } from "./words";
import { DEFAULT_RELAY_URL, PhoneLink } from "./remote/phone-link";

// A Mac app started from the Finder has only the system's folders on PATH (the installed
// app's shell has done this already; development and tests start here). In the background.
void useLoginShellPath(path.join(appDataDir(), "login-path.json"));

// A programming mistake must never take the tray agent (and sync) down with it.
// Logged, never shown as a dialog: the window shows nothing and the app carries on.
process.on("uncaughtException", (e) => log("app", `uncaught exception: ${(e as Error)?.stack || e}`));
process.on("unhandledRejection", (e) => log("app", `unhandled rejection: ${(e as Error)?.stack || e}`));

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(HERE, "..");
const files: WindowFiles = {
  preload: path.join(DIST, "preload", "preload.cjs"),
  page: process.env.CONVERSATIONS_DEV_URL || path.join(DIST, "renderer", "index.html"),
};
const RESOURCES = app.isPackaged ? process.resourcesPath : path.resolve(DIST, "..", "resources");
// The icons come with the app's code (dist/icons, from the build), so an update changes them on
// every PC; the installer's own copies are for the code it came with (inside app.asar: the same
// files, read straight from disk) and for a build without them.
const iconFile = (name: string) => {
  const own = path.join(DIST, "icons", name);
  return !DIST.includes("app.asar") && fs.existsSync(own) ? own : path.join(RESOURCES, name);
};
files.icon = iconFile("icon.ico");
// The app code's own version (it can be newer than the installer, via the repository).
const RUNNING: Version = (() => {
  try {
    return readVersion(fs.readFileSync(path.join(DIST, "app.json"), "utf8")) ?? { version: app.getVersion() };
  } catch {
    return { version: app.getVersion() };
  }
})();
const APP_VERSION = versionLabel(RUNNING);

// A sandbox (development, tests) keeps its own Electron profile too, so its
// single-instance lock never collides with the installed app's. On a Mac the profile always
// goes inside the app's data folder: Electron's own place for it is that same folder.
// (The Store's version too: in the usual folder it would find a normal Pigeon already open, and leave.)
if (process.env.CONVERSATIONS_DATA_DIR || isMac || isStore()) app.setPath("userData", path.join(appDataDir(), "electron"));
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}
// A start that only asks a running copy to restart for an update finds none: nothing to do.
if (process.argv.includes("--restart-for-update")) {
  app.quit();
  process.exit(0);
}
// This copy has its workspace open, from now (another window asking while it starts up
// brings it forward rather than switching to it), and says so again every minute.
let markingOpen = true;
markOpen(currentWorkspace().id);
// Codex for this workspace: the first one uses this PC's ~/.codex, each other its own folder.
{
  const home = codexHomeFor(currentWorkspace());
  if (home) {
    try {
      fs.mkdirSync(home, { recursive: true });
    } catch {}
  }
  codexHub.env = { ...process.env, ...(home ? { CODEX_HOME: home } : {}) };
  // Tests only (never a packaged app): a scripted stand-in for Codex ("<node>|<script>").
  const fake = app.isPackaged ? undefined : process.env.CONVERSATIONS_TEST_CODEX?.split("|");
  if (fake?.length === 2) codexHub.command = { exe: fake[0], args: [fake[1]] };
}
setInterval(() => markingOpen && markOpen(currentWorkspace().id), MARK_EVERY_MS).unref();
/** This copy no longer has its workspace open (Quit, or a switch to another). */
function closeMark() {
  markingOpen = false;
  unmarkOpen(currentWorkspace().id);
}
// Windows shows a running app with the icon of the Start menu shortcut that has its id. Runs
// from the source (development, tests, screenshots) use an id of their own: Electron leaves an
// "Electron" shortcut behind for the id it runs with, which would otherwise give the installed
// app Electron's icon on the taskbar.
const APP_ID = app.isPackaged ? "com.samcan.conversations" : "com.samcan.conversations.dev";
// (The Store's version has its id from its package: another one would cut it off from its icon and notifications.)
if (process.platform === "win32" && !isStore()) app.setAppUserModelId(APP_ID);

let mainWin: BrowserWindow | null = null;
let settingsWin: BrowserWindow | null = null;
let flyout: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
const index = new IndexService();
const overlay = new EditsOverlay();
const pending: PendingEdits = overlay.pending as PendingEdits;

/** The conversation's transcript on this PC, from the index. */
function localTranscript(id: string): string | null {
  if (!index.ready) return null;
  const p = (index.db.prepare("SELECT local_path FROM conversations WHERE id = ?").get(id) as { local_path?: string } | undefined)?.local_path ?? null;
  if (p && fs.existsSync(p)) return p;
  // Its own copy was merged or discarded: the transcript moved to the project's folder (before the index saw it).
  const c = copyFor(id);
  const moved = c ? path.join(projectsDir(), encodeCwd(c.repo), `${id}.jsonl`) : null;
  return moved && fs.existsSync(moved) ? moved : p;
}

/** Every folder a chat on this PC ran in. */
const chatFolders = () => (index.ready ? (index.db.prepare("SELECT DISTINCT cwd FROM conversations WHERE cwd IS NOT NULL AND local_path IS NOT NULL").all() as { cwd: string }[]).map((r) => r.cwd) : []);

/** What a chat's file was like when the last download from GitHub wrote it (its time, ms), as the engine remembers it. */
let pulls: { at: number; sessions: Record<string, { pulledAs?: string }> } = { at: -1, sessions: {} };
function pulledAs(id: string): number | null {
  const file = path.join(syncDir(), "state.json");
  const at = fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;
  if (at !== pulls.at) {
    try {
      pulls = { at, sessions: at ? (JSON.parse(fs.readFileSync(file, "utf8")).sessions ?? {}) : {} };
    } catch {} // (being written: the last one read stands)
  }
  return Number(pulls.sessions[id]?.pulledAs?.split(":")[0]) || null;
}

/** The folder the conversation itself ran in, when that folder is on this PC. */
function recordedCwdOnThisPc(id: string): string | null {
  if (!index.ready) return null;
  const cwd = (index.db.prepare("SELECT cwd FROM conversations WHERE id = ?").get(id) as { cwd?: string | null } | undefined)?.cwd ?? null;
  try {
    return cwd && fs.statSync(cwd).isDirectory() ? cwd : null;
  } catch {
    return null;
  }
}

/** The folder just picked for a chat's message (the download before the move can take minutes). */
let pickedFolder: { id: string; folder: string; at: number } | null = null;

/**
 * Before the app continues a conversation: the newest copy from GitHub, and the
 * folder Claude Code must start in for --resume to find it (where the conversation
 * ran, when that is on this PC; otherwise the project's folder).
 */
async function prepareResume(id: string, projectFolder: string): Promise<ResumePrep> {
  // On a server: that first (it may need your password), then as ever, then both copies the same.
  const remote = remoteFor(projectFolder) ?? remoteOf(id);
  if (!remote) return prepareHere(id, projectFolder);
  try {
    await remote.ready(true);
    const r = await prepareHere(id, remote.dir);
    const at = r?.cwd ? remoteFor(r.cwd) : null;
    if (at) await at.mirror(id).sync();
    return r;
  } catch (e) {
    return { refuse: (e as Error).message };
  }
}
/** The server folder a chat works in, by its transcript here. */
// (A new chat on a server has no copy here for its first moment.)
const remoteOf = (id: string) => servers.forTranscript(localTranscript(id)) ?? remoteFor(chat.folderOf(id));

async function prepareHere(id: string, projectFolder: string): Promise<ResumePrep> {
  const recorded = recordedCwdOnThisPc(id);
  // Someone else replied since this PC did: GitHub's copy is the newer one, however recently this
  // one was written. (Into the folder it's in, where only a program that has it open stops it.)
  const mine = turns.isBehind(id) ? localTranscript(id) : null;
  const home = mine ? folderForTranscript(mine, [recorded, projectFolder]) : null;
  const pulled = await pullConversation(id, home ?? recorded ?? projectFolder, !!home);
  if (pulled?.ok) {
    turns.caughtUp(id);
    // (Whether a terminal has it open was asked before this.)
    if (pulled.wrote) chat.noteWrite(id);
  }
  if (pulled?.live) {
    // Left alone by the download because it is in use here. Something still has it open: no.
    const procs = await sessionProcesses(id, { anyKind: true });
    if (procs?.length) return { refuse: OPEN_ON_THIS_PC };
    // Otherwise it was only written to in the last two minutes: carry on with this PC's copy.
  }
  const transcript = (pulled?.ok ? pulled.dest : null) ?? localTranscript(id);
  if (!transcript) return { refuse: NOT_HERE };
  // (Someone else's chat names only their folders: the ones this PC's other chats ran in are asked too.)
  let folder = folderForTranscript(transcript, [recorded, projectFolder]) ?? folderForTranscript(transcript, chatFolders());
  if (!folder) {
    // Kept under a folder this PC doesn't use. It moves, but only to a folder you chose for it:
    // the one just picked for this message, otherwise you are asked now.
    const just = pickedFolder?.id === id && Date.now() - pickedFolder.at < 6 * 60_000 ? pickedFolder.folder : null;
    pickedFolder = null;
    const label = index.ready ? (conversationDetail(index.db, id, ctx(), folders())?.row.projectLabel ?? "this project") : "this project";
    const chosen = just ?? (await chooseFolder(mainWin, label));
    if (!chosen) return { refuse: NEEDS_FOLDER };
    const moved = await pullConversation(id, chosen, true);
    if (moved?.ok && moved.dest) folder = folderForTranscript(moved.dest, [chosen]);
    else log("chat", `moving ${id.slice(0, 8)} to ${chosen} failed: ${moved?.live ? "it is open" : (moved?.err ?? "no engine")}`);
  }
  return folder ? { cwd: folder } : { refuse: NO_FOLDER };
}

/** A chat's mode, kept in its one place; every window and phone hears. */
const keepMode = (id: string, mode: PermissionMode) => {
  composer.setMode(id, mode);
  broadcast("mode-switched", { conversationId: id, mode });
};
const chat = new ChatManager({
  writeHandoff: (a) => writeHandoff(a),
  modelLabel: (m) => modelName(m),
  claudePath: () => claudeInstall().path,
  machine: () => thisMachine(),
  localTranscript,
  pulledAs,
  syncBeforeResume: prepareResume,
  modeFor: (id, asked) => modeFor(composer.mode(id), asked, bypassBlockedNow() || !!remoteOf(id)?.server.info?.bypassBlocked),
  bypassing: (id) => keepMode(id, "bypassPermissions"),
  terminalHas: async (id) => {
    const remote = remoteOf(id);
    if (!remote) return isOpenInTerminal(id);
    return remote.conn.state === "on" ? remote.conn.ask<boolean>("inTerminal", { id }, 5000).catch(() => false) : false;
  },
});

// Conversations the app has chatted in are marked for every PC (the _state log's
// "app" field), so other PCs' indexes show them although Claude Code ran them
// through the SDK. Each is marked once; the list of marked ones is kept here.
const ownedFile = () => path.join(appDataDir(), "app-owned.json");
let ownedMarked: Set<string> | null = null;
const ownedMarking = new Set<string>();
async function markAppOwned(id: string) {
  if (!ownedMarked) {
    try {
      const v = JSON.parse(fs.readFileSync(ownedFile(), "utf8"));
      ownedMarked = new Set(Array.isArray(v) ? v.filter((x: unknown) => typeof x === "string") : []);
    } catch {
      ownedMarked = new Set();
    }
  }
  if (ownedMarked.has(id) || ownedMarking.has(id)) return;
  if ((await detectEngineVersion()) < 3) return;
  ownedMarking.add(id);
  try {
    const r = await runEngineSerial<{ ok: boolean; nothing?: boolean }>(["edit", "--json", "--ops", JSON.stringify([{ session: id, field: "app", value: true }])]);
    // "nothing" means this engine doesn't know the field yet: try again next time.
    if (r.ok && !r.json?.nothing) {
      ownedMarked.add(id);
      const tmp = `${ownedFile()}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify([...ownedMarked]));
      fs.renameSync(tmp, ownedFile());
    } else log("chat", `couldn't mark ${id.slice(0, 8)} as an app conversation: ${r.json?.nothing ? "the sync engine doesn't know the field yet" : r.stderr.split("\n")[0]}`);
  } catch (e) {
    log("chat", `marking ${id.slice(0, 8)} failed: ${(e as Error).message}`);
  } finally {
    ownedMarking.delete(id);
  }
}

/** Index writes from the main thread wait at most a moment for the index worker, then try again later. */
function quickWrite(what: string, fn: () => void, retries = 2) {
  if (!index.ready) return;
  const db = index.db;
  const before = (db.prepare("PRAGMA busy_timeout").get() as { timeout?: number } | undefined)?.timeout ?? 4000;
  try {
    db.exec("PRAGMA busy_timeout = 150");
    fn();
  } catch (e) {
    if (retries > 0 && /busy|locked/i.test((e as Error).message)) setTimeout(() => quickWrite(what, fn, retries - 1), 1000);
    else log("index", `${what} failed: ${(e as Error).message}`);
  } finally {
    db.exec(`PRAGMA busy_timeout = ${Number(before) || 4000}`);
  }
}
let scheduler: SyncScheduler;

/** Chats kept private on this PC. */
const secretIds = () => privateIds(() => (index.ready ? (index.db.prepare("SELECT conversation_id AS id FROM edits WHERE private = 1").all() as { id: string }[]).map((r) => r.id) : []));
const isSecret = (id: string) => secretIds().has(id.toLowerCase());

// One person at a time in a chat (turns.ts), through the same link the phone uses.
const turns = new Turns({
  me: () => phoneLink?.device() ?? null,
  online: () => (team().active ? (phoneLink?.pcsHere() ?? []).map((p) => p.device) : []),
  open: () => !!phoneLink?.isOpen(),
  send: (device, m) => phoneLink?.sendPc(device, m) ?? Promise.resolve(false),
  save: async (id) => {
    if (isSecret(id)) return "saved";
    // (One nobody else can have yet goes up as every new chat does, a couple of minutes later.)
    const r = await runEngineSerial<{ ok?: boolean; tooBig?: boolean; private?: boolean; code?: string }>(["push", "--session", id, "--if-uploaded", "--json"], { timeoutMs: 5 * 60_000 });
    if (r.ok) return "saved";
    return r.json?.tooBig || r.json?.private || r.json?.code === "auth" || r.json?.code === "public-repo" ? "never" : "failed";
  },
  changed: (ids) => broadcast("index-changed", ids),
  moved: (id, saved) => {
    // This PC's own Claude Code for it, idle since before their reply, would carry on without it.
    if (chat.isOpenInApp(id) && !chat.isRunning(id) && !chat.agentsRunning(id)) void chat.release(id, { onlyIdle: true });
    if (saved) scheduler?.retrySoon();
  },
  log: (m) => log("turns", m),
});
/** Chats with a reply going on here: this app's, and those a terminal has written to in the last two minutes. */
function repliesHere(): string[] {
  const secret = secretIds();
  const open = chat.openIds();
  const ids = new Set(chat.workingIds());
  const domain = thisPidDomain();
  for (const e of readRegistry() ?? []) {
    if ((e.pidDomain && e.pidDomain !== domain) || open.has(e.sessionId) || ids.has(e.sessionId) || !index.ready) continue;
    const at = index.db.prepare("SELECT local_path AS file FROM conversations WHERE id = ? AND item_count >= 0").get(e.sessionId) as { file?: string | null } | undefined;
    const st = at?.file ? fs.statSync(at.file, { throwIfNoEntry: false }) : undefined;
    if (st && Date.now() - st.mtimeMs < 2 * 60_000) ids.add(e.sessionId);
  }
  return [...ids].filter((id) => !secret.has(id.toLowerCase()));
}
const noteReplies = () => {
  if (team().active) turns.running(repliesHere());
};
const pcOfTurn = (by: OtherTurn) => {
  const pc = phoneLink?.pc(by.device);
  const who = pc ? team().owners.get((readDevices(repoDir()).find((d) => d.slug === pc.slug)?.name ?? pc.name).toLowerCase()) : null;
  return { pc: pc?.name ?? "another PC", mine: !!who && who === team().me, name: (who && team().people.get(who)?.name) || "Someone" };
};
function turnOf(id: string): ChatTurn | null {
  const view = team();
  if (!view.active || !index.ready || isSecret(id)) return null;
  const s = turns.state(id, sharedWithOthers(index.db, id, view));
  return s?.state === "theirs" ? { state: "theirs", saving: s.saving, ...pcOfTurn(s) } : s;
}
/** Takes a chat's turn before something is sent in it; why not, when someone else is replying. */
async function takeTurn(id: string | null): Promise<string | null> {
  if (!id || !team().active || isSecret(id)) return null;
  const r = await turns.claim(id);
  if (r.ok) return null;
  const by = pcOfTurn(r.by);
  if (r.by.saving) return `${by.mine ? "Your" : `${by.name}'s`} reply on ${by.pc} is still uploading. You can send in a moment.`;
  return `${by.mine ? "You're" : `${by.name} is`} replying on ${by.pc}. You can send when the reply is finished.`;
}

const ctx = (forPhone = false): QueryContext => {
  // Overlaid edits the index has caught up with stop masking it (and a later change from another PC).
  if (index.ready && overlay.pending.size) overlay.settleMatching((id) => storedEdits(index.db, id, team()) as Overlay);
  return { thisMachine: thisMachine(), now: Date.now(), running: chat.runningIds(), pending, projects: projects(), team: team(), pulledAs, noPrivate: forPhone };
};
/** The projects as this PC knows them, kept a few seconds (it looks at every project's folder). */
let projectsSeen: { at: number; settings: Settings; view: ProjectView } | null = null;
const projects = (): ProjectView => {
  const s = settings.get();
  if (!projectsSeen || projectsSeen.settings !== s || Date.now() - projectsSeen.at > 5000)
    projectsSeen = { at: Date.now(), settings: s, view: projectView({ added: s.projects, names: s.projectNames, folders: folders(), generic: isGenericFolder, servers: servers.projects() }) };
  return projectsSeen.view;
};
const devices = () => (index.ready ? deviceSummaries(index.db, ctx(), readDevices(repoDir())) : []);
// (Downloads, the Desktop or home is never a repository's folder, however it got here. Chats
// grouped by the folder itself, "folder:…", are in that folder.)
const folders = (): Record<string, string> =>
  Object.fromEntries(Object.entries({ ...inferredFolders(), ...(readSyncConfig()?.folders ?? {}), ...settings.get().folders }).filter(([id, f]) => id.startsWith("folder:") || !isGenericFolder(f)));

/**
 * Where each project lives on this PC, worked out from its conversations: the
 * existing folder its conversations here ran in most often (the newest on a tie).
 * A folder you chose, or one set in the sync config, always wins over this.
 */
let inferred: { at: number; map: Record<string, string> } | null = null;
function inferredFolders(): Record<string, string> {
  if (inferred && Date.now() - inferred.at < 60_000) return inferred.map;
  const map: Record<string, string> = {};
  if (index.ready) {
    const rows = index.db
      .prepare("SELECT project_id AS p, cwd, COUNT(*) AS n, MAX(last_at) AS last FROM conversations WHERE item_count >= 0 AND cwd IS NOT NULL AND local_path IS NOT NULL GROUP BY project_id, cwd ORDER BY n DESC, last DESC")
      .all() as { p: string; cwd: string }[];
    for (const r of rows) {
      if (map[r.p]) continue;
      try {
        if (fs.statSync(r.cwd).isDirectory()) map[r.p] = r.cwd;
      } catch {}
    }
  }
  inferred = { at: Date.now(), map };
  return map;
}

/** Unsent messages and per-chat choices, kept for the window. */
const composer = new ComposerStore();

/** The conversation the window last opened: kept current even while another program writes it. */
let shownId: string | null = null;

/** Conversations being written right now: in a Claude Code process on this PC (a terminal, this app, any SDK run), or on screen. */
function liveConversationIds(): string[] {
  const ids = new Set<string>();
  const domain = thisPidDomain();
  for (const e of readRegistry() ?? []) if (!e.pidDomain || e.pidDomain === domain) ids.add(e.sessionId);
  for (const id of chat.openIds?.() ?? []) ids.add(id);
  if (shownId) ids.add(shownId);
  return [...ids];
}

function broadcast(event: string, payload: unknown) {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(`event:${event}`, payload);
  phoneLink?.broadcast(event, payload);
}

/** When a plan at its limit has room again: the latest reset among its full meters (or its fullest meter's). */
function nearestReset(u: PlanUsage | null): number | null {
  const meters = (u?.meters ?? []).filter((m) => m.resetsAt && Number.isFinite(Date.parse(m.resetsAt)));
  if (!meters.length) return null;
  const full = meters.filter((m) => m.percent >= 95);
  const pick = full.length ? full : [meters.reduce((a, b) => (b.percent > a.percent ? b : a))];
  // Room again only once every full window has reset (a 5-hour one first and a weekly one later: the weekly).
  return Math.max(...pick.map((m) => Date.parse(m.resetsAt!)));
}

/** Does this chat (or an agent of it) move to another company's model at a limit? An automation's run follows its own switch; every other chat, Settings. */
const switchesOnLimit = (id: string | null) => (id ? automations.forChat(id)?.switchOnLimit : undefined) ?? settings.get().switchOnLimit;
const companySignedIn = async (company: "Anthropic" | "OpenAI" | "Google") => (company === "OpenAI" ? (await codexAccount()).signedIn : company === "Google" ? (await agyAccount()).signedIn : true);
const toolOf = (company: "Anthropic" | "OpenAI" | "Google") => (company === "OpenAI" ? "codex" : company === "Google" ? "agy" : "claude") as "claude" | "codex" | "agy";
/** The same where a chat works: on its server, or here. */
const signedInAt = async (company: "Anthropic" | "OpenAI" | "Google", there: RemoteFolder | null | undefined) => (there ? !!(await there.server.signedIn())?.[toolOf(company)]?.in : companySignedIn(company));
/** A chat stopped at its plan's usage limit: carry on with the other company (chat/limit-switch.ts). */
const limits = new LimitSwitcher({
  enabled: switchesOnLimit,
  // And when every plan is at its limit, carrying on by itself at the first reset (not for automations' runs).
  resumeEnabled: (id) => !automations.forChat(id) && settings.get().carryOnAtReset,
  models: () => chat.models(),
  signedIn: (company, id) => signedInAt(company, remoteOf(id)),
  // (A server's sign-in may be another account's: when that one has room again isn't known here.)
  resetAt: async (company, id) => remoteOf(id) ? null : nearestReset(company === "OpenAI" ? await codexUsage(true) : company === "Google" ? await agyUsage(true) : lastUsage()),
  waiting: (id, wait) => broadcast("chat-resume", { conversationId: id, at: wait ? new Date(wait.at).toISOString() : null, label: wait?.label ?? null }),
  status: (id) => chat.status(id),
  chosenModel: (id) => composer.get().prefs[id]?.model,
  saveModel: (id, model) => composer.save({ prefs: { [id]: { ...(composer.get().prefs[id] ?? {}), model } } }),
  send: async (a) => {
    if (copyBusy.has(a.id)) return { ok: false, err: COPY_BUSY };
    const busy = await takeTurn(a.id);
    if (busy) return { ok: false, err: busy };
    // Held like a message of yours: a merge waits for it.
    copySending.add(a.id);
    try {
      return await chat.send({ ...a, permissionMode: isPermissionMode(a.permissionMode) ? a.permissionMode : "default" });
    } finally {
      copySending.delete(a.id);
    }
  },
  modelSwitched: (id, model) => {
    broadcast("model-switched", { conversationId: id, model });
    automations.runner.switched(id, model);
  },
  toast: (text) => broadcast("toast", { text }),
  log: (text) => log("chat", text),
});

// ------------------------------------------------------------------ its own copy (git worktrees)

/** The chat's header while it works in its own copy: "Live on this PC · Own copy of site · branch claude/x · 3 prompts". */
function withOwnCopy(d: ConversationDetail | null): ConversationDetail | null {
  const c = d ? openCopy(d.row.id) : null;
  if (!d || !c) return d;
  const parts = d.subtitle.split("  ·  ");
  parts.splice(1, 1, `Own copy of ${path.basename(c.repo)}`, `branch ${c.branch}`);
  return { ...d, row: { ...d.row, ownCopy: true }, subtitle: parts.join("  ·  "), folder: c.path, canContinue: true };
}

const WORKING = new Set(["starting", "thinking", "running-tool", "writing", "waiting-approval"]);

/** Chats whose copy is being merged or discarded: nothing is sent to them meanwhile. */
const copyBusy = new Set<string>();
const COPY_BUSY = "Its own copy is being merged or discarded. Send again in a moment.";
/** Chats with a message on its way (between the check and the session taking it). */
const copySending = new Set<string>();

/** One merge or discard at a time per chat, with sending held off while it runs. */
async function withCopyHeld<T>(id: string, busy: T, step: () => Promise<T>): Promise<T> {
  if (copyBusy.has(id) || copySending.has(id)) return busy;
  copyBusy.add(id);
  try {
    return await step();
  } finally {
    copyBusy.delete(id);
  }
}

/**
 * The chat's transcript lives in Claude Code's folder for the copy: when the copy goes, it moves
 * to the project's, so the chat carries on there without asking for a folder.
 */
function moveTranscriptHome(id: string, c: OwnCopy) {
  const from = path.join(projectsDir(), encodeCwd(c.path));
  const to = path.join(projectsDir(), encodeCwd(c.repo));
  try {
    fs.mkdirSync(to, { recursive: true });
    for (const name of [`${id}.jsonl`, id]) {
      const src = path.join(from, name);
      if (!fs.existsSync(src) || fs.existsSync(path.join(to, name))) continue;
      fs.renameSync(src, path.join(to, name));
    }
    if (fs.existsSync(from) && !fs.readdirSync(from).length) fs.rmdirSync(from);
  } catch (e) {
    log("copy", `couldn't move ${id.slice(0, 8)}'s transcript to ${c.repo}: ${(e as Error).message}`);
  }
}

/** The copy's chat, idle and with its session stopped (Windows won't remove a folder in use). */
async function freeCopy(id: string): Promise<string | null> {
  const st = chat.status(id);
  if (st && WORKING.has(st.state)) return "Wait until it has finished, then try again.";
  await chat.release(id);
  return null;
}

function registerOwnCopy() {
  handle("copy:can", async (projectId: unknown, folder: unknown) => {
    const dir = typeof folder === "string" && isUsableFolder(folder) ? folder : isProjectId(projectId) ? (folders()[projectId] ?? null) : null;
    if (!dir) return { ok: false, err: "Pick the project's folder first." };
    if (remoteFor(dir)) return { ok: false, err: "Chats on a server work in the folder itself." };
    const why = await cannotCopy(dir);
    return why ? { ok: false, err: why } : { ok: true };
  });
  handle("copy:get", async (id: unknown): Promise<OwnCopyState | null> => {
    if (!isUuid(id)) return null;
    const c = copyFor(id);
    if (!c) return null;
    const base = { state: c.state, branch: c.branch, base: c.base, project: path.basename(c.repo), endedAt: c.endedAt ?? null, fileCount: c.files ?? null };
    if (c.state !== "open" || !fs.existsSync(c.path)) return { ...base, files: null, mergesCleanly: null, conflicts: [] };
    try {
      const [files, check] = await Promise.all([copyChanges(c), checkMerge(c)]);
      return { ...base, files, mergesCleanly: check.clean, conflicts: check.conflicts };
    } catch (e) {
      log("copy", `couldn't read ${c.branch}: ${(e as Error).message}`);
      return { ...base, files: null, mergesCleanly: null, conflicts: [] };
    }
  });
  // The relay carries at most 1 MB a message: the phone gets a diff cut short, saying so.
  handle("copy:diff#phone", async (id: unknown, file: unknown) => {
    const c = isUuid(id) ? openCopy(id) : null;
    if (!c || typeof file !== "string" || !file || file.length > 1000) return "";
    const d = await copyFileDiff(c, file).catch(() => "");
    // Measured in bytes as sent (JSON), well under the relay's 1 MB with encryption's overhead.
    if (Buffer.byteLength(JSON.stringify(d)) <= 250_000) return d;
    let cut = d.slice(0, 200_000);
    while (Buffer.byteLength(JSON.stringify(cut)) > 250_000) cut = cut.slice(0, Math.floor(cut.length * 0.8));
    return `${cut}\n@@ The rest of this file's changes are too long for the phone: see them on the PC. @@`;
  });
  handle("copy:diff", async (id: unknown, file: unknown) => {
    const c = isUuid(id) ? openCopy(id) : null;
    if (!c || typeof file !== "string" || !file || file.length > 1000) return "";
    return (await copyFileDiff(c, file).catch(() => "")).slice(0, 2_000_000);
  });
  handle("copy:merge", (id: unknown) => (isUuid(id) ? withCopyHeld(id, { ok: false, err: COPY_BUSY }, () => mergeHeld(id)) : { ok: false, err: BAD_ID }));
  const mergeHeld = async (id: string) => {
    const c = openCopy(id);
    if (!c) return { ok: false, err: "This chat has no copy to merge." };
    const busy = await freeCopy(id as string);
    if (busy) return { ok: false, err: busy };
    const title = (index.ready ? conversationDetail(index.db, id as string, ctx(), folders())?.row.title : null) ?? "";
    let r: Awaited<ReturnType<typeof mergeCopy>>;
    try {
      r = await mergeCopy(c, title);
    } catch (e) {
      r = { ok: false, err: `Couldn't merge: ${(e as Error).message}` };
    }
    if (r.ok) {
      saveCopy(id as string, { ...c, state: "merged", endedAt: new Date().toISOString(), files: r.files });
      moveTranscriptHome(id as string, c);
      log("copy", `${c.branch} merged into ${c.base} (${r.files} files)`);
    }
    broadcast("copy-changed", id);
    broadcast("index-changed", [id]);
    return r;
  };
  handle("copy:discard", (id: unknown) => (isUuid(id) ? withCopyHeld(id, { ok: false, err: COPY_BUSY }, () => discardHeld(id)) : { ok: true }));
  const discardHeld = async (id: string) => {
    const c = openCopy(id);
    if (!c) return { ok: true };
    const busy = await freeCopy(id as string);
    if (busy) return { ok: false, err: busy };
    try {
      await discardCopy(c);
    } catch (e) {
      return { ok: false, err: (e as Error).message };
    }
    saveCopy(id as string, { ...c, state: "discarded", endedAt: new Date().toISOString() });
    moveTranscriptHome(id as string, c);
    log("copy", `${c.branch} discarded (its branch is kept)`);
    broadcast("copy-changed", id);
    broadcast("index-changed", [id]);
    return { ok: true };
  };
}

// ------------------------------------------------------------------ the built-in browser

/** The main window's browser: this workspace's own profile (persist:browser-<workspace>). */
let browserPane: BrowserPane | null = null;
function browser(): BrowserPane {
  if (!browserPane) {
    const workspace = currentWorkspace();
    browserPane = new BrowserPane(() => (mainWin && !mainWin.isDestroyed() ? mainWin : null), workspace.id, () => readBrowserPreferences(workspace.dataDir), () => vaultFor(workspace.dataDir));
    browserPane.on("state", (s) => { if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("event:browser-state", s); });
    // A shortcut pressed while a page had the keyboard: the window handles it as its own.
    browserPane.on("shortcut", (k) => { if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("event:browser-shortcut", k); });
  }
  return browserPane;
}

/** The operating system's encryption for this user (Windows: DPAPI), which seals each workspace's password key. */
/** This window's own lock (the old way: each workspace's window had its own). */
const ownLock: Protector = {
  available: () => safeStorage.isEncryptionAvailable(),
  encrypt: (plain) => safeStorage.encryptString(plain),
  decrypt: (sealed) => safeStorage.decryptString(sealed),
};
/** The lock every workspace's window on this PC shares (see shared-lock.ts). */
const protector = sharedProtector(sharedDataFile("shared-lock.bin"), process.platform === "win32" ? dpapiWrap() : safeStorageWrap(safeStorage), ownLock, (why) =>
  log("browser", `the lock every workspace shares couldn't be used (${why}); this window's own lock is used for new values`),
);
// Ready before anything needs it (opening it asks Windows, which takes a moment): never on the way.
app.whenReady().then(() => setTimeout(() => void protector.warm(), 3000));
const vaultFor = (dataDir: string) => new Vault(dataDir, protector, helloSign);
/** This window's workspace's saved passwords, kept in step with its other PCs. */
let passwordSync: PasswordSync | null = null;

function registerBrowser() {
  setBrowserPreferences(() => readBrowserPreferences(currentWorkspace().dataDir));
  passwordSync = new PasswordSync(() => vaultFor(currentWorkspace().dataDir), () => readBrowserPreferences(currentWorkspace().dataDir).helloFirst, () => thisMachine(), () => currentWorkspace().dataDir);
  // Another PC asks for this workspace's passwords: said here; approved in Settings once its code matches.
  passwordSync.on("request", (q: { name: string }) => broadcast("toast", { text: `${q.name} wants this workspace's saved passwords. Compare its four words in Settings > PCs & security.` }));
  passwordSync.start();
  const settingsWorkspace = (event: IpcMainInvokeEvent, id: unknown) => {
    if (event.sender !== settingsWin?.webContents || event.senderFrame !== settingsWin.webContents.mainFrame)
      throw new Error("Open Settings to change browser preferences.");
    if (!isWorkspaceId(id)) throw new Error("Invalid workspace.");
    const workspace = listWorkspaces().workspaces.find((entry) => entry.id === id && !entry.disconnected);
    if (!workspace) throw new Error("Workspace is unavailable.");
    return workspace;
  };
  ipcMain.handle("browser:preferences", (event, id: unknown) => readBrowserPreferences(settingsWorkspace(event, id).dataDir));
  ipcMain.handle("browser:configure", async (event, id: unknown, change: unknown) => {
    const workspace = settingsWorkspace(event, id);
    // "Ask for Windows Hello first" also changes what locks the saved passwords (Hello may ask once).
    const c = change as { setting?: unknown; value?: unknown } | null;
    if (c?.setting === "keysToChats") {
      const saved = updateBrowserPreferences(workspace.dataDir, change);
      keysChanged(workspace.id);
      return saved;
    }
    if (c?.setting !== "helloFirst" || typeof c.value !== "boolean") return updateBrowserPreferences(workspace.dataDir, change);
    const saved = updateBrowserPreferences(workspace.dataDir, change);
    try {
      await vaultFor(workspace.dataDir).setLock(c.value ? "hello" : "os");
    } catch (e) {
      updateBrowserPreferences(workspace.dataDir, { setting: "helloFirst", value: !c.value });
      throw e;
    }
    return saved;
  });
  ipcMain.handle("browser:passwords", (event, id: unknown) => {
    const vault = vaultFor(settingsWorkspace(event, id).dataDir);
    if (!vault.available) return { available: false, logins: [] };
    try {
      return { available: true, logins: vault.list().logins, lock: vault.lock() };
    } catch (e) {
      return { available: true, logins: [], error: (e as Error).message };
    }
  });
  // Import (B9a, B9b). Retain no CSV rows between preview and confirmation.
  const pendingImports = new Map<string, { workspaceId: string; file: string; fingerprint: string; stamp: string; running?: boolean; timer: NodeJS.Timeout }>();
  const dropImports = () => {
    for (const job of pendingImports.values()) clearTimeout(job.timer);
    pendingImports.clear();
  };
  ipcMain.handle("browser:importPick", async (event, id: unknown) => {
    const workspace = settingsWorkspace(event, id);
    const vault = vaultFor(workspace.dataDir);
    if (!vault.available) throw new Error("This PC can't keep passwords encrypted right now, so none can be imported.");
    const picked = await dialog.showOpenDialog(settingsWin!, { title: "Choose the exported passwords file", properties: ["openFile"], filters: [{ name: "Exported passwords", extensions: ["csv"] }, { name: "All files", extensions: ["*"] }] });
    const file = picked.filePaths[0];
    if (picked.canceled || !file) return null;
    settingsWorkspace(event, id);
    dropImports();
    const { fingerprint, stamp, preview } = previewExport(file, vault);
    const token = randomUUID();
    pendingImports.set(token, { workspaceId: workspace.id, file, fingerprint, stamp, timer: setTimeout(() => pendingImports.delete(token), 10 * 60_000) });
    if (settingsWin && !settingsWin.listeners("closed").includes(dropImports)) settingsWin.once("closed", dropImports);
    return { token, fileName: path.basename(file), folder: path.basename(path.dirname(file)), ...preview };
  });
  ipcMain.handle("browser:importRun", async (event, id: unknown, token: unknown, options: unknown) => {
    const workspace = settingsWorkspace(event, id);
    if (typeof token !== "string") throw new Error("Choose the file again.");
    const job = pendingImports.get(token);
    if (!job || job.workspaceId !== workspace.id) throw new Error("Choose the file again.");
    if (job.running) throw new Error("Already importing them.");
    const o = (options ?? {}) as { signIn?: unknown; deleteFile?: unknown };
    job.running = true;
    let result: { added: number; skipped: number };
    try {
      const requireHello = process.platform === "win32" && readBrowserPreferences(workspace.dataDir).helloFirst;
      result = await vaultFor(workspace.dataDir).importMany(() => {
        // The settings window may have closed, or the request expired, during Hello.
        if (pendingImports.get(token) !== job || settingsWorkspace(event, id).dataDir !== workspace.dataDir) throw new Error("Choose the file again.");
        return confirmedLogins(job.file, job.fingerprint);
      }, requireHello);
    } finally {
      job.running = false;
    }
    clearTimeout(job.timer);
    pendingImports.delete(token);
    // A setting for the whole workspace, as the dialog says: on or off.
    if (typeof o.signIn === "boolean") updateBrowserPreferences(workspace.dataDir, { setting: "signInForModels", value: o.signIn });
    let deleted = false;
    if (o.deleteFile === true) {
      try {
        if (unchangedExport(job.file, job.stamp)) {
          await shell.trashItem(job.file);
          deleted = true;
        }
      } catch {}
    }
    if (workspace.id === currentWorkspace().id) passwordSync?.schedule();
    return { ...result, deleted };
  });
  ipcMain.handle("browser:importCancel", (event, id: unknown) => {
    settingsWorkspace(event, id);
    dropImports();
  });
  // Export (B8): every saved password to a CSV you choose, after Windows Hello. Written only where you say.
  ipcMain.handle("browser:exportPasswords", async (event, id: unknown) => {
    const workspace = settingsWorkspace(event, id);
    // Where first (nothing is opened for a cancel), then Windows Hello, then the file.
    const safeName = workspace.name.replace(/[<>:"/\\|?*\u0000-\u001f]+/g, " ").replace(/^[.\s]+|[.\s]+$/g, "").slice(0, 60) || "Workspace";
    const picked = await dialog.showSaveDialog(settingsWin!, { title: "Export saved passwords", defaultPath: path.join(app.getPath("downloads"), `${safeName} passwords.csv`), filters: [{ name: "CSV", extensions: ["csv"] }] });
    if (picked.canceled || !picked.filePath) return null;
    const out = await vaultFor(workspace.dataDir).exportCsv();
    fs.writeFileSync(picked.filePath, out.csv);
    out.csv = "";
    return { count: out.count, damaged: out.damaged, fileName: path.basename(picked.filePath) };
  });
  // API keys (Settings > Keys, Figma K1, K2): kept in the workspace's saved-password store, so
  // they're encrypted the same way and go to its other PCs the same way. Values never reach the
  // window: copying one puts it on the clipboard from here.
  setChatKeys(() => (readBrowserPreferences(currentWorkspace().dataDir).keysToChats ? vaultFor(currentWorkspace().dataDir).chatSecrets() : {}));
  const keysChanged = (workspaceId: string) => {
    if (workspaceId !== currentWorkspace().id) return;
    passwordSync?.schedule();
    // Codex's server took the keys when it started: started again for the next chat (never under a working one).
    codexHub.keysChanged();
  };
  ipcMain.handle("keys:list", (event, id: unknown) => {
    const vault = vaultFor(settingsWorkspace(event, id).dataDir);
    if (!vault.available) return { available: false, keys: [] };
    try {
      return { available: true, keys: vault.secretList().map((k) => ({ ...k, reserved: !keyNameAllowed(k.name) })) };
    } catch (e) {
      return { available: true, keys: [], error: (e as Error).message };
    }
  });
  ipcMain.handle("keys:save", async (event, id: unknown, input: unknown) => {
    const workspace = settingsWorkspace(event, id);
    const i = (input ?? {}) as { name?: unknown; value?: unknown; chats?: unknown };
    if (typeof i.name !== "string" || typeof i.value !== "string" || typeof i.chats !== "boolean") throw new Error("A key needs a name and a value.");
    const name = i.name.trim();
    if (i.chats && !keyNameAllowed(name)) throw new Error(`${name} is one the app, Claude Code, Codex or this PC needs or sets as it is, so chats can't get it. Keep it as Only you, or use another name.`);
    const saved = await vaultFor(workspace.dataDir).saveSecret(name, i.value.trim(), i.chats, readBrowserPreferences(workspace.dataDir).helloFirst);
    keysChanged(workspace.id);
    return saved;
  });
  ipcMain.handle("keys:setChats", async (event, id: unknown, keyId: unknown, chats: unknown) => {
    const workspace = settingsWorkspace(event, id);
    if (typeof keyId !== "string" || typeof chats !== "boolean") return;
    const vault = vaultFor(workspace.dataDir);
    const k = vault.secretList().find((x) => x.id === keyId);
    if (chats && k && !keyNameAllowed(k.name)) throw new Error(`${k.name} is one the app, Claude Code, Codex or this PC needs or sets as it is, so chats can't get it.`);
    await vault.setSecretChats(keyId, chats);
    keysChanged(workspace.id);
  });
  ipcMain.handle("keys:remove", (event, id: unknown, keyId: unknown) => {
    const workspace = settingsWorkspace(event, id);
    const removed = typeof keyId === "string" && vaultFor(workspace.dataDir).removeSecret(keyId);
    if (removed) keysChanged(workspace.id);
    return removed;
  });
  ipcMain.handle("keys:copy", async (event, id: unknown, keyId: unknown) => {
    const workspace = settingsWorkspace(event, id);
    if (typeof keyId !== "string") throw new Error("That key is gone.");
    // Windows Hello asks first where there is one (a Mac copies without).
    const value = await vaultFor(workspace.dataDir).revealSecret(keyId, process.platform === "win32" && readBrowserPreferences(workspace.dataDir).helloToCopyKeys);
    await clipboard.writeText(value);
    // Off the clipboard again in a minute, if it's still there.
    setTimeout(() => void clipboard.readText().then((t) => t === value && clipboard.clear(), () => {}), 60_000).unref();
    return true;
  });
  ipcMain.handle("keys:importEnv", async (event, id: unknown) => {
    const workspace = settingsWorkspace(event, id);
    const picked = await dialog.showOpenDialog(settingsWin!, { title: "Choose a .env file", properties: ["openFile", "showHiddenFiles"], filters: [{ name: "Environment files", extensions: ["env", "txt", "*"] }] });
    const file = picked.filePaths[0];
    if (picked.canceled || !file) return null;
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > 1024 * 1024) throw new Error("That file is too large to be a .env file.");
    const pairs = parseEnvFile(fs.readFileSync(file, "utf8"));
    const vault = vaultFor(workspace.dataDir);
    const preferHello = readBrowserPreferences(workspace.dataDir).helloFirst;
    // New ones are Only you until you choose (a .env holds more than keys); one already saved keeps who gets it.
    const had = new Map(vault.secretList().map((k) => [k.name.toLowerCase(), k.chats]));
    let saved = 0;
    let added = 0;
    for (const [name, value] of pairs) {
      const was = had.get(name.toLowerCase());
      if (was === undefined) added++;
      await vault.saveSecret(name, value, !!was && keyNameAllowed(name), preferHello);
      saved++;
    }
    if (saved) keysChanged(workspace.id);
    return { saved, added, fileName: path.basename(file) };
  });
  // Google accounts (B5b): signed in to by you, on Google's own page, in this workspace's browser.
  ipcMain.handle("browser:googleAccounts", async (event, id: unknown) => {
    const accounts = await googleAccounts(settingsWorkspace(event, id).id);
    return accounts ? { accounts } : { accounts: [], error: "Google couldn't be reached to list the accounts." };
  });
  ipcMain.handle("browser:googleAdd", (event, id: unknown) => {
    const workspace = settingsWorkspace(event, id);
    if (workspace.id !== currentWorkspace().id || !mainWin || mainWin.isDestroyed()) throw new Error("Open this workspace's window to add a Google account to its browser.");
    browser().open(GOOGLE_ADD_URL);
    if (mainWin.isMinimized()) mainWin.restore();
    mainWin.show();
    mainWin.focus();
    return true;
  });
  ipcMain.handle("browser:googleSignOut", async (event, id: unknown) => {
    await googleSignOut(settingsWorkspace(event, id).id);
    return true;
  });
  ipcMain.handle("browser:resetPasswords", (event, id: unknown) => {
    vaultFor(settingsWorkspace(event, id).dataDir).reset();
    return true;
  });
  ipcMain.handle("browser:forgetPassword", (event, id: unknown, loginId: unknown) => {
    const removed = typeof loginId === "string" && loginId.length <= 64 && vaultFor(settingsWorkspace(event, id).dataDir).remove(loginId);
    if (removed) passwordSync?.schedule();
    return removed;
  });
  // Between the workspace's PCs: only this window's own workspace (its sync engine) can do it.
  const syncFor = (event: IpcMainInvokeEvent, id: unknown) => {
    const w = settingsWorkspace(event, id);
    return w.id === currentWorkspace().id ? passwordSync : null;
  };
  const elsewhere = { elsewhere: true, joined: false, othersHave: false, pcs: [], requests: [], recovery: null, waiting: 0, offline: false, at: null, join: null };
  const pcIdOk = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{6,80}$/.test(v);
  ipcMain.handle("browser:passwordSync", async (event, id: unknown) => (await syncFor(event, id)?.sync()) ?? elsewhere);
  ipcMain.handle("browser:passwordJoin", async (event, id: unknown) => {
    const s = syncFor(event, id);
    if (!s) throw new Error("Open this workspace's window to bring its passwords here.");
    return s.join();
  });
  // The four-word pairing code (BIP39 words, lower case, one space between).
  const codeOk = (v: unknown): v is string => typeof v === "string" && /^[a-z]{3,8}( [a-z]{3,8}){3}$/.test(v);
  ipcMain.handle("browser:passwordJoinConfirm", async (event, id: unknown, code: unknown) => {
    const s = syncFor(event, id);
    if (typeof code === "string" && /^\d{3} \d{3}$/.test(code)) throw new Error("The other PC shows a code of digits: it has an older version. Update both PCs to the same version, then try again.");
    if (!s || !codeOk(code)) throw new Error("Open this workspace's window to bring its passwords here.");
    return s.confirmJoin(code);
  });
  ipcMain.handle("browser:passwordRepublish", async (event, id: unknown) => {
    const s = syncFor(event, id);
    if (!s) throw new Error("Open this workspace's window to put its keys back.");
    return s.republish();
  });
  ipcMain.handle("browser:passwordAnswer", async (event, id: unknown, pcId: unknown) => {
    const s = syncFor(event, id);
    if (!s || !pcIdOk(pcId)) throw new Error("Open this workspace's window to answer another PC.");
    return s.answer(pcId);
  });
  ipcMain.handle("browser:passwordApprove", async (event, id: unknown, pcId: unknown, code: unknown) => {
    const s = syncFor(event, id);
    if (typeof code === "string" && /^\d{3} \d{3}$/.test(code)) throw new Error("That PC shows a code of digits: it has an older version. Update both PCs to the same version, then try again.");
    if (!s || !pcIdOk(pcId) || !codeOk(code)) throw new Error("Open this workspace's window to approve another PC.");
    return s.approve(pcId, code);
  });
  ipcMain.handle("browser:passwordDecline", async (event, id: unknown, pcId: unknown) => {
    const s = syncFor(event, id);
    if (!s || !pcIdOk(pcId)) throw new Error("Open this workspace's window to answer another PC.");
    return s.decline(pcId);
  });
  ipcMain.handle("browser:passwordRecoveryNew", async (event, id: unknown) => {
    const s = syncFor(event, id);
    if (!s) throw new Error("Open this workspace's window to make its recovery phrase.");
    return s.newRecovery();
  });
  ipcMain.handle("browser:passwordRecoveryConfirm", async (event, id: unknown) => {
    const s = syncFor(event, id);
    if (!s) throw new Error("Open this workspace's window to keep its recovery phrase.");
    return s.confirmRecovery();
  });
  ipcMain.handle("browser:passwordRecoveryCancel", (event, id: unknown) => syncFor(event, id)?.cancelRecovery());
  ipcMain.handle("browser:passwordRecoveryUse", async (event, id: unknown, words: unknown) => {
    const s = syncFor(event, id);
    if (!s || typeof words !== "string" || words.length > 1000) throw new Error("Open this workspace's window to use its recovery phrase.");
    return s.useRecovery(words);
  });

  const browserHandle = (channel: string, fn: (...args: unknown[]) => unknown) => {
    ipcMain.handle(channel, (event, ...args) => {
      if (event.sender !== mainWin?.webContents || event.senderFrame !== mainWin.webContents.mainFrame)
        throw new Error("Only the main Pigeon window can control the browser.");
      return fn(...args);
    });
  };
  browserHandle("browser:state", () => browser().state());
  browserHandle("browser:open", (url: unknown) => typeof url === "string" && url.length <= 8000 && isWebUrl(url) && browser().open(url) != null);
  browserHandle("browser:navigate", (typed: unknown) => typeof typed === "string" && typed.length <= 8000 && browser().navigate(typed));
  browserHandle("browser:back", () => browser().back());
  browserHandle("browser:forward", () => browser().forward());
  browserHandle("browser:reload", () => browser().reload());
  browserHandle("browser:select", (id: unknown) => (typeof id === "number" ? browser().select(id) : undefined));
  browserHandle("browser:close", (id: unknown) => (typeof id === "number" ? browser().close(id) : undefined));
  browserHandle("browser:answerSave", async (id: unknown, answer: unknown) => {
    if (typeof id !== "number" || (answer !== "save" && answer !== "never" && answer !== "dismiss")) return { ok: false, err: "Invalid answer." };
    const r = await browser().answerSave(id, answer);
    // A save (or a never) goes to the workspace's other PCs soon.
    if (r.ok && answer !== "dismiss") passwordSync?.schedule();
    return r;
  });
  browserHandle("browser:setShown", (shown: unknown) => browser().setShown(shown === true));
  // The glowing logo's menu: stop the chat using the tab.
  browserHandle("browser:stopAgent", async (id: unknown) => {
    const tab = typeof id === "number" ? browser().state().tabs.find((t) => t.id === id) : undefined;
    const chatId = tab?.agent?.conversationId;
    if (chatId) await chat.stop(chatId);
  });
  browserHooks.released = (key) => browserPane?.releaseKey(key);
  // Another model as an agent (start_agent): the app's own model lists, Settings > Chats, and the
  // two engines the chats already use.
  configureAgents({
    models: () => chat.models(),
    settings: () => {
      const s = settings.get();
      return { enabled: s.agentsStartModels, claude: s.agentsStartClaude, openai: s.agentsStartOpenAI, google: s.agentsStartGoogle };
    },
    engines: { Anthropic: claudeEngine({ claudePath: () => claudeInstall().path }), OpenAI: codexEngine(), Google: agyEngine() },
    ready: async (company, cwd) => {
      // (A chat on a server: what is there counts, not what is on this PC.)
      const there = remoteFor(cwd);
      if (there) return there.has(toolOf(company)) ? null : `${company === "Anthropic" ? "Claude Code" : company === "Google" ? "Antigravity" : "Codex"} isn't installed on ${there.server.name}`;
      if (company === "Anthropic") return claudeInstall().path ? null : `Claude Code isn't installed on this ${PC}`;
      if (company === "Google") return agyInstall().path ? null : `Antigravity isn't installed on this ${PC}`;
      return codexHub.command || codexInstall().path ? null : `Codex isn't installed on this ${PC}`;
    },
    // At a usage limit an agent moves on as a chat does, by the same switch.
    switchOnLimit: switchesOnLimit,
    signedIn: (company, cwd) => signedInAt(company, remoteFor(cwd)),
    moved: (text) => {
      log("agents", text);
      broadcast("toast", { text });
    },
  });
  void startAgentServer(APP_VERSION).then(
    (server) => configureAgents({ urlFor: (key) => server.urlFor(key) }),
    (e) => log("agents", `the start_agent tool couldn't start: ${(e as Error).message}`),
  );
  // The models' tools: a server on this PC only; each chat connects with its own key.
  void startToolServer(() => browser(), ownerOf, APP_VERSION).then(
    (server) => {
      setToolServer((key) => server.urlFor(key));
      // Tests only (never a packaged app): a pretend chat's tool address, to drive the tools as a model would.
      if (!app.isPackaged && process.env.CONVERSATIONS_TEST_BROWSER_TOOLS === "1") {
        const links = new Map<string, ReturnType<typeof registerChat>>();
        const holdNext = new Set<string>();
        const modes = new Map<string, "default" | "acceptEdits" | "auto" | "plan">();
        const pending = new Map<string, { title: string; body: string; answer: (allow: boolean) => void }>();
        // Every card a pretend chat was shown (title and why), to tell what asked from what went ahead.
        const asked = new Map<string, { title: string; why?: string }[]>();
        Object.assign(globalThis, {
          // The third argument: true (Auto, as before), false (Ask first), or a mode ("default", "acceptEdits", "auto", "plan").
          testBrowserChat: (model: string, conversationId: string, auto: boolean | "default" | "acceptEdits" | "auto" | "plan" = false) => {
            links.get(conversationId)?.release();
            modes.set(conversationId, auto === true ? "auto" : auto === false ? "default" : auto);
            const link = registerChat(() => ({
              model,
              conversationId,
              auto: modes.get(conversationId) === "auto",
              mode: modes.get(conversationId),
              confirm: async ({ title, body, why }, signal) => {
                asked.set(conversationId, [...(asked.get(conversationId) ?? []), { title, why }]);
                if (!holdNext.delete(conversationId)) return !signal.aborted;
                return new Promise<boolean>((resolve) => {
                  const cancel = () => answer(false);
                  const answer = (allow: boolean) => {
                    signal.removeEventListener("abort", cancel);
                    pending.delete(conversationId);
                    resolve(allow && !signal.aborted);
                  };
                  pending.set(conversationId, { title, body, answer });
                  signal.addEventListener("abort", cancel, { once: true });
                  if (signal.aborted) cancel();
                });
              },
            }));
            links.set(conversationId, link);
            return link.url;
          },
          testBrowserRelease: (conversationId: string) => links.get(conversationId)?.release(),
          // A pretend chat's mode changed mid-chat (as switching it in the composer does).
          testBrowserMode: (conversationId: string, mode: "default" | "acceptEdits" | "auto" | "plan") => { modes.set(conversationId, mode); },
          testBrowserResetPasswords: () => vaultFor(currentWorkspace().dataDir).reset(),
          testBrowserHoldNext: (id: string) => { holdNext.add(id); },
          testBrowserPending: (id: string) => {
            const card = pending.get(id);
            return card && { title: card.title, body: card.body };
          },
          testBrowserAnswer: (id: string, allow: boolean) => pending.get(id)?.answer(allow),
          testBrowserAsked: (id: string) => asked.get(id) ?? [],
          testBrowserPrefs: (change: Parameters<typeof updateBrowserPreferences>[1]) => updateBrowserPreferences(currentWorkspace().dataDir, change),
        });
      }
    },
    (e) => log("browser", `the browser's tools didn't start: ${(e as Error).message}`),
  );
  // Only the main window places the page (never another window's renderer).
  ipcMain.on("browser:bounds", (e, b: unknown) => {
    if (!mainWin || e.sender !== mainWin.webContents) return;
    const ok = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 20000;
    const r = b as { x?: unknown; y?: unknown; width?: unknown; height?: unknown } | null;
    browser().setBounds(r && ok(r.x) && ok(r.y) && ok(r.width) && ok(r.height) ? { x: r.x, y: r.y, width: r.width, height: r.height } : null);
  });
}

// ------------------------------------------------------------------ automations

/** An automation's run: a new chat, in the project or its own copy, told it may be unattended. */
async function startAutomation(a: Automation): Promise<{ ok: boolean; conversationId?: string; err?: string }> {
  let cwd = a.folder && isUsableFolder(a.folder) ? a.folder : a.projectId ? (folders()[a.projectId] ?? null) : null;
  if (!cwd || !fs.existsSync(cwd)) return { ok: false, err: `${a.projectId?.split("/").pop() ?? "Its project"} has no folder on this ${PC}` };
  let copy: OwnCopy | null = null;
  if (a.ownCopy && remoteFor(cwd)) return { ok: false, err: "Chats on a server work in the folder itself. Turn off “Its own copy” for this automation." };
  if (a.ownCopy) {
    try {
      copy = await createCopy(cwd, a.name);
      cwd = copy.path;
    } catch (e) {
      return { ok: false, err: (e as Error).message };
    }
  }
  const r = await chat.send({
    id: null,
    text: a.prompt,
    cwd,
    model: a.model,
    permissionMode: isStartingMode(a.permissionMode) ? a.permissionMode : "default",
    effort: null,
    context: `[Pigeon app: this is a scheduled run of the automation "${a.name}". Nobody may be watching, so don't ask questions you could settle yourself; anything that needs permission waits for the user.${copy ? ` You are working in your own copy of the project (branch ${copy.branch}); don't merge it.` : ""}]`,
  });
  if (copy) {
    if (r.ok && r.conversationId) {
      saveCopy(r.conversationId, copy);
      broadcast("copy-changed", r.conversationId);
    } else await removeCopy(copy, "delete").catch(() => {});
  }
  return r;
}

/** An OS notification; clicking it opens the run's chat. */
function notifyRun(title: string, body: string, conversationId: string | null) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body: body.slice(0, 200), silent: false });
  n.on("click", () => {
    showMain();
    if (conversationId) broadcast("open-conversation", conversationId);
  });
  n.show();
}

const automations = {
  runner: new AutomationRunner({
    file: path.join(appDataDir(), "automations.json"),
    machine: () => thisMachine(),
    start: (a) => startAutomation(a),
    status: (id) => chat.status(id),
    summary: (id) => lastReplyLine(localTranscript(id)),
    files: async (id) => {
      const c = openCopy(id);
      return c ? (await copyChanges(c)).length : null;
    },
    notify: notifyRun,
    changed: () => broadcast("automations-changed", null),
    log: (text) => log("auto", text),
    // Nothing runs until the welcome (licence and terms) is finished.
    ready: () => !needsWelcome(),
  }),
  /** The automation a chat is a run of. */
  forChat(id: string): Automation | null {
    const run = this.runner.list().runs.find((r) => r.conversationId === id);
    return run ? this.runner.get(run.automationId) : null;
  },
};

const TELL = new Set(["always", "needs", "never"]);
/** Only what an automation can be: anything else is refused. */
function cleanAutomation(v: unknown): Omit<Automation, "id" | "createdAt" | "lastAt" | "machine"> | string {
  if (!v || typeof v !== "object") return "Nothing to save";
  const o = v as Record<string, unknown>;
  const name = typeof o.name === "string" ? o.name.trim().slice(0, 80) : "";
  const prompt = typeof o.prompt === "string" ? o.prompt.trim().slice(0, 20_000) : "";
  if (!name) return "Give it a name";
  if (!prompt) return "Say what it should do";
  if (!isSchedule(o.schedule)) return "Pick when it runs";
  if (!isModelName(o.model)) return "Pick a model";
  const projectId = isProjectId(o.projectId) ? o.projectId : null;
  const folder = typeof o.folder === "string" && isUsableFolder(o.folder) ? o.folder : null;
  if (!projectId && !folder) return "Pick its project";
  return {
    name,
    prompt,
    schedule: o.schedule,
    model: o.model,
    projectId,
    folder,
    ownCopy: o.ownCopy === true,
    switchOnLimit: o.switchOnLimit !== false,
    permissionMode: isStartingMode(o.permissionMode) ? o.permissionMode : "default",
    tellMe: typeof o.tellMe === "string" && TELL.has(o.tellMe) ? (o.tellMe as Automation["tellMe"]) : "needs",
    paused: o.paused === true,
  };
}

function registerAutomations() {
  handle("auto:list", () => {
    const { automations: list, runs } = automations.runner.list();
    return { automations: list, runs, next: Object.fromEntries(list.map((a) => [a.id, automations.runner.next(a)?.toISOString() ?? null])), machine: thisMachine() };
  });
  handle("auto:create", (v: unknown) => {
    const a = cleanAutomation(v);
    if (typeof a === "string") return { ok: false, err: a };
    return { ok: true, automation: automations.runner.create(a) };
  });
  handle("auto:update", (id: unknown, v: unknown) => {
    if (!isUuid(id) || !automations.runner.get(id)) return { ok: false, err: "That automation is gone" };
    const a = cleanAutomation({ ...automations.runner.get(id), ...(v && typeof v === "object" ? v : {}) });
    if (typeof a === "string") return { ok: false, err: a };
    const before = automations.runner.get(id)!;
    const patch: Partial<Automation> = { ...a };
    // Only a changed schedule restarts its clock.
    if (JSON.stringify(before.schedule) === JSON.stringify(a.schedule)) delete patch.schedule;
    return { ok: true, automation: automations.runner.update(id, patch) };
  });
  handle("auto:remove", (id: unknown) => {
    if (isUuid(id)) automations.runner.remove(id);
    return { ok: true };
  });
  handle("auto:run", async (id: unknown) => {
    const a = isUuid(id) ? automations.runner.get(id) : null;
    if (!a) return { ok: false, err: "That automation is gone" };
    const r = await automations.runner.run(a);
    return "err" in r ? { ok: false, err: r.err } : { ok: r.state !== "failed", run: r, err: r.state === "failed" ? (r.summary ?? undefined) : undefined };
  });
  handle("auto:reviewed", (runId: unknown) => {
    if (isUuid(runId)) automations.runner.markReviewed(runId);
    return { ok: true };
  });
}

// Codex's news for every window: its plan's usage after each reply, and sign-in changes.
codexHub.on("rateLimits", (snap) => broadcast("codex-usage", toCodexUsage(snap)));
codexHub.on("account", (p: { success?: boolean; error?: string | null } | undefined) => {
  forgetCodexModels();
  broadcast("codex-account", { ok: p?.success !== false, err: p?.error ?? null });
});

// The usage meters: fresh numbers on start, on focus, after a reply, and every five
// minutes while the window is on screen. Each ask costs nothing but a short process.
async function updateUsage(minGapMs = 60_000) {
  const before = lastUsage();
  const u = await refreshUsage(claudeInstall().path, minGapMs);
  if (u !== before) broadcast("usage", u);
  return u;
}

let welcomeWin: BrowserWindow | null = null;

/**
 * Until the welcome is finished (the licence and the Claude plan's terms accepted), every
 * way into the app (the tray, the flyout, Settings, a start at login, a restart) leads to
 * the welcome window instead.
 */
const needsWelcome = () => !settings.get().welcomed || !!firstRun?.pending();
/** There until then: Claude Code in a terminal uploads nothing meanwhile (onHold in _sync/engine.mjs). */
const holdFile = () => path.join(workspaceFolders("main").syncHome, "hold");
/** (One that can't be removed now is at the next look at the sync.) */
const releaseHold = () => {
  try {
    fs.rmSync(holdFile(), { force: true });
  } catch (e) {
    log("sync", `the hold on the sync couldn't be removed yet: ${(e as Error).message}`);
  }
};

/** The Store version's first screens, in the welcome's window (made once the settings are read). */
let firstRun: FirstRun | null = null;
function startFirstRun() {
  // Tests of the window: stand-ins for the installers and for GitHub, never in the installed app.
  const test = app.isPackaged ? undefined : process.env.PIGEON_TEST_SETUP;
  if (test) useStandIn(test, process.env.PIGEON_TEST_PROGRAM_FILES ?? null);
  firstRun = new FirstRun({
    isDone: () => settings.get().storeSetupDone,
    setDone: () => void settings.set({ storeSetupDone: true }),
    hold: () => {
      if (settings.get().welcomed) return;
      fs.mkdirSync(path.dirname(holdFile()), { recursive: true });
      fs.writeFileSync(holdFile(), "");
    },
    changed: (s) => {
      broadcast("setup", s);
      // The newest Claude Code now, not at the next hourly look (which is all a start without the app's parts leaves).
      if (s.screen === "done" && !test) void updateTools();
      // Opened from Settings, or nothing left to accept: the window has done its work.
      if (s.screen === "done" && settings.get().welcomed && welcomeWin && !welcomeWin.isDestroyed()) welcomeWin.close();
    },
    restart: () => restart({ others: false }),
    quit: () => userQuit(),
    working: () => chat.workingIds().size,
    earlier: earlierChats({
      claudeDir: workspaceFolders("main").claudeDir,
      codexSessions: codexSessions(baseEnv().CODEX_HOME || undefined),
      syncHome: workspaceFolders("main").syncHome,
      version: `conversations ${APP_VERSION}`,
      // (One the index hasn't come to yet counts as a chat.)
      isChat: (id) => !index.ready || (index.db.prepare("SELECT item_count AS n FROM conversations WHERE id = ?").get(id) as { n?: number } | undefined)?.n !== -1,
      changed: () => index.scan("chosen"),
    }),
    refresh: async () => {
      sdkTriedAt = 0;
      await Promise.all([refreshClaude(true), retrySdk()]);
    },
    github: test ? { api: process.env.PIGEON_TEST_GITHUB, manager: process.env.PIGEON_TEST_MANAGER } : undefined,
  });
}

/** First run: the welcome window alone; the main window opens when it closes. */
function showWelcome() {
  if (welcomeWin && !welcomeWin.isDestroyed()) {
    // (Not shown yet: it shows itself once it has drawn.)
    if (welcomeWin.isMinimized()) welcomeWin.restore();
    if (welcomeWin.isVisible()) welcomeWin.focus();
    return;
  }
  welcomeWin = createWelcomeWindow(files);
  // Closing it quits the app, and a move or a first download would stop half way: out of the way instead.
  welcomeWin.on("close", (e) => {
    const s = firstRun?.state();
    if (quitting || !s || !(s.busy === "move" || (s.busy === "connect" && !s.later))) return;
    e.preventDefault();
    welcomeWin?.minimize();
  });
  welcomeWin.on("closed", () => {
    welcomeWin = null;
    // Closed without accepting (app:finishWelcome sets welcomed): the app doesn't start,
    // and the welcome asks again next time.
    if (needsWelcome()) return userQuit();
    showMain();
  });
}

/** The one main window: made on first use, reused after (never two). */
function ensureMain(show: boolean): BrowserWindow {
  if (!mainWin || mainWin.isDestroyed()) mainWin = makeMain(show);
  return mainWin;
}

function showMain() {
  if (needsWelcome() || (welcomeWin && !welcomeWin.isDestroyed() && !firstRun?.state().later)) return showWelcome();
  const w = ensureMain(true);
  if (w.isMinimized()) w.restore();
  w.show();
  w.focus();
  scheduler?.nudge();
}

/** With more than one workspace here, the workspace this window is in (null: just the one). */
function workspaceLabel(): string | null {
  const connected = listWorkspaces().workspaces.filter((w) => !w.disconnected);
  return connected.length > 1 ? currentWorkspace().name : null;
}
/** "Pigeon", or "<workspace> · Pigeon" with more than one workspace here. */
function appLabel(): string {
  const w = workspaceLabel();
  return w ? `${w} · Pigeon` : "Pigeon";
}
/** The window's title (the taskbar shows it) and the tray icon's name and menu, after a rename or a new workspace. */
function refreshLabels() {
  if (mainWin && !mainWin.isDestroyed()) mainWin.setTitle(appLabel());
  updateTrayBadge();
  refreshTrayMenu();
}

function makeMain(show: boolean): BrowserWindow {
  const w = createMainWindow(files, { show });
  w.setTitle(appLabel());
  // The page's own title ("Pigeon") would take the workspace's name off the taskbar.
  w.on("page-title-updated", (e) => e.preventDefault());
  w.on("close", (e) => {
    // Closing the window keeps the tray agent (and sync) running.
    if (!quitting) {
      e.preventDefault();
      stopDrawing(w);
      // (A Mac window in full screen leaves full screen first, or its empty Space stays behind.)
      if (isMac && w.isFullScreen()) {
        w.once("leave-full-screen", () => w.hide());
        w.setFullScreen(false);
      } else w.hide();
    }
  });
  const state = () => broadcast("window-state", { maximized: w.isMaximized(), focused: w.isFocused() });
  w.on("maximize", state);
  w.on("unmaximize", state);
  w.on("focus", () => {
    state();
    scheduler?.nudge();
    void updateUsage(2 * 60_000);
  });
  w.on("blur", state);
  return w;
}

function appIcon(name: string) {
  const p = iconFile(name);
  return fs.existsSync(p) ? nativeImage.createFromPath(p) : nativeImage.createEmpty();
}

function toggleFlyout() {
  if (!tray) return;
  if (needsWelcome()) return showWelcome();
  flyout ??= createFlyout(files);
  if (flyout.isVisible()) {
    flyout.hide();
    return;
  }
  placeFlyout(flyout, tray.getBounds(), 420);
  flyout.show();
  flyout.focus();
}

/** The tray's menu, rebuilt whenever "Pause sync" changes (in Settings, the popover or the menu itself). */
function trayMenuTemplate(paused: boolean): Electron.MenuItemConstructorOptions[] {
  return [
    ...(updateReady ? ([{ label: `Restart to update to ${updateReady}`, click: () => restartForUpdate() }, { type: "separator" }] as Electron.MenuItemConstructorOptions[]) : []),
    // Each workspace's window has its own tray icon: its menu says which one.
    { label: workspaceLabel() ? `Open ${workspaceLabel()}` : "Open Pigeon", click: showMain },
    { label: "Sync now", click: () => void scheduler.syncNow() },
    { label: "Pause sync", type: "checkbox", checked: paused, click: (item) => scheduler.setPaused(item.checked) },
    { type: "separator" },
    { label: "Settings", click: () => openSettings() },
    { type: "separator" },
    { label: workspaceLabel() ? `Quit ${workspaceLabel()}` : "Quit Pigeon", click: () => userQuit() },
  ];
}

let trayPaused: boolean | null = null;
let trayUpdate: string | null = null;
let trayName: string | null | undefined;
function refreshTrayMenu() {
  if (!tray) return;
  const paused = !settings.get().syncAutomatically;
  const name = workspaceLabel();
  if (paused === trayPaused && updateReady === trayUpdate && name === trayName) return;
  trayPaused = paused;
  trayUpdate = updateReady;
  trayName = name;
  trayMenu = Menu.buildFromTemplate(trayMenuTemplate(paused));
  // A Mac opens a tray icon's menu on any click: there it waits for a right-click, so a
  // click still opens the popover.
  if (!isMac) tray.setContextMenu(trayMenu);
}
let trayMenu: Menu | null = null;

function buildTray() {
  tray = new Tray(appIcon(trayIconFile(false)));
  tray.setToolTip(appLabel());
  tray.on("click", toggleFlyout);
  tray.on("double-click", showMain);
  if (isMac) tray.on("right-click", () => trayMenu && tray?.popUpContextMenu(trayMenu));
  refreshTrayMenu();
}

function openSettings(section?: string) {
  if (needsWelcome()) return showWelcome();
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show();
    settingsWin.focus();
    if (section) settingsWin.webContents.send("event:settings-section", section);
    return;
  }
  settingsWin = createSettingsWindow(files, mainWin, section);
  settingsWin.on("closed", () => (settingsWin = null));
}

// A newer version of the app code, committed in the sync repository, loads at
// the next start. The app says so, in the window and the tray, instead of
// leaving it to a restart nobody knows they need.
let updateReady: string | null = null;
// This PC's copy of the app's repository is brought up to date (and set up, the first
// time) by the engine's `app` command, every ten minutes; not while developing or testing,
// unless the test names its own copy.
let appRefreshAt = 0;
// Automatic updates off on this PC: a file in the app's repository's .git, which the sync
// engine reads too (its hooks refresh the app's code in the background otherwise).
const manualUpdatesFile = () => path.join(appRepoDir(), ".git", "conversations-manual-updates");
const autoUpdates = () => !fs.existsSync(manualUpdatesFile());
// The setting means something only where this app updates from its own copy of the repository
// (not while developing or testing, nor on a PC still on the old layout).
const updatesHere = () => !(engineOverridden() && !process.env.CONVERSATIONS_APP_HOME) && fs.existsSync(path.join(appRepoDir(), ".git"));
// Beta versions on this PC: a file beside it, which the engine reads (it follows the beta branch then).
const betaFile = () => path.join(appRepoDir(), ".git", "conversations-beta");
const betasOn = () => fs.existsSync(betaFile());
const updatesState = () => ({ on: autoUpdates(), available: updatesHere() });
/** Claude Code, Codex and Antigravity: their newest models come only with their newest versions. */
const toolsOff = (id: ToolId) => !autoUpdates() || updatesOff(id, baseEnv() as NodeJS.ProcessEnv);
// (Asked every time a program is chosen: the answer is kept a few seconds.)
const offNow = new Map<ToolId, { at: number; off: boolean }>();
allowCopies((id) => {
  let o = offNow.get(id);
  if (!o || Date.now() - o.at > 5_000) offNow.set(id, (o = { at: Date.now(), off: toolsOff(id) }));
  return !o.off;
});
const toolUpdater = new ToolUpdater({
  root: copiesRoot(),
  env: () => baseEnv() as NodeJS.ProcessEnv,
  off: toolsOff,
  log: (text) => log("tools", text),
  agy: () => (!agyInstall().path || chat.workingIds().size ? null : updateAgy()),
  tools: [
    { id: "claude", pkg: "@anthropic-ai/claude-code", own: async () => (await refreshClaude()).own, exeIn: claudeIn, works: claudeWorks },
    { id: "codex", pkg: "@openai/codex", own: async () => codexInstall().own, exeIn: programIn, works: codexWorks },
  ],
});
/** Only where the app keeps itself current too (not while developing or testing); with updates off it only clears old copies. */
async function updateTools(minAgeMs?: number) {
  if (!updatesHere() || quitting) return;
  const before = claudeInstall().path;
  await toolUpdater.check(minAgeMs);
  // A newer one is here (this window brought it, or another did): its models, for the next time the menu opens.
  codexInstall(true);
  const c = await refreshClaude(true);
  if (c.path && c.path !== before) await refreshModels(c.path);
}
type UpdateCheck = { ready: string | null; current: string; error?: string };
let checking: Promise<UpdateCheck> | null = null;
/** Brings the app's code up to date now, whatever the setting, and says what happened. */
function checkNow(): Promise<UpdateCheck> {
  if (checking) return checking;
  checking = new Promise<UpdateCheck>((resolve) => {
    if (!updatesHere()) return resolve({ ready: updateReady, current: APP_VERSION, error: "Updates aren't checked from this copy of Pigeon." });
    let out = "";
    let settled = false;
    const child = spawn(process.execPath, [engineScriptPath(), "app", "--json", "--now"], { env: { ...baseEnv(), ELECTRON_RUN_AS_NODE: "1" }, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    const finish = async (error?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      await checkForUpdate();
      resolve({ ready: updateReady, current: APP_VERSION, ...(error && !updateReady ? { error } : {}) });
    };
    const timer = setTimeout(() => {
      child.kill();
      void finish("The check took too long. Try again in a moment.");
    }, 120_000);
    child.stdout?.on("data", (d) => (out += d));
    child.on("error", () => void finish("Couldn't check for updates."));
    child.on("exit", () => {
      let r: { refresh?: { ok?: boolean; offline?: boolean; skipped?: string } | null } | null = null;
      try {
        r = JSON.parse(out.trim().split("\n").pop() || "null");
      } catch {}
      const f = r?.refresh;
      if (!f) return void finish("Couldn't check for updates.");
      if (f.offline) return void finish("Couldn't reach GitHub. Try again when you're online.");
      if (f.skipped === "changed" || f.skipped === "not-main") return void finish(`This ${PC}'s copy of Pigeon has changes of its own, so it isn't updated.`);
      if (f.ok === false) return void finish("Couldn't check for updates.");
      void finish();
    });
  }).finally(() => {
    checking = null;
  });
  return checking;
}
function refreshAppRepo() {
  // The Store's version brings its own copy, as soon as this PC has git (after "I'll do it myself", say).
  if (isStore() && !partsHere() && !engineOverridden() && !needsWelcome() && findTool("git")) return void ensureParts().then(() => retrySdk()).then(() => updateTools());
  if (!autoUpdates()) return;
  // (A workspace sets CONVERSATIONS_ENGINE for everything it starts: what counts is how the app was started.)
  if (engineOverridden() && !process.env.CONVERSATIONS_APP_HOME) return;
  if (Date.now() - appRefreshAt < 10 * 60_000) return;
  appRefreshAt = Date.now();
  const child = spawn(process.execPath, [engineScriptPath(), "app", "--json"], { env: { ...baseEnv(), ELECTRON_RUN_AS_NODE: "1" }, windowsHide: true, stdio: "ignore" });
  child.on("error", (e) => log("app", `could not update the app's repository: ${e.message}`));
  // Claude's Agent SDK may only now be installed on this PC (a first start right after the move).
  child.on("exit", () => void retrySdk());
}
let sdkTriedAt = 0;
async function retrySdk() {
  if (sdkLoadedFrom() || Date.now() - sdkTriedAt < 30_000) return;
  sdkTriedAt = Date.now();
  const r = await loadSdk(app.getAppPath(), app.isPackaged ? process.resourcesPath : null);
  if (r.ok) log("app", `Agent SDK from ${r.from}`);
}
function checkForUpdate(): Promise<void> {
  refreshAppRepo();
  void retrySdk();
  // The app's code comes from the app's own repository (on a PC still on the old layout,
  // from the first workspace's conversations repository), whichever workspace this is.
  const source = fs.existsSync(path.join(appRepoDir(), ".git")) ? appRepoDir() : baseRepoDir();
  return new Promise((done) =>
    execFile("git", ["-C", source, "show", "HEAD:_app/dist/app.json"], { windowsHide: true, timeout: 20_000 }, (err, stdout) => {
      done();
      if (err) return;
      const found = readVersion(stdout);
      if (!found) return;
      // (None any more: betas were turned off again before a restart.)
      const v = worthRestarting(found, RUNNING) ? versionLabel(found) : null;
      if (v === updateReady) return;
      updateReady = v;
      if (v) log("app", `version ${v} is ready; it loads at the next start`);
      refreshTrayMenu();
      broadcast("update-ready", v);
    }),
  );
}


/**
 * Another copy of the app, for a workspace of its own (its window, tray icon and sync).
 * When that workspace is open already, its window comes forward instead (the new copy
 * hands over and stops). From the launch environment, as a restart is.
 */
function openWorkspaceWindow(id: string, extra: string[] = []): boolean {
  const env = baseEnv();
  for (const k of ["CONVERSATIONS_RELAUNCH", "CONVERSATIONS_BASE_ENV", "CONVERSATIONS_CLAUDE_LAUNCHER", "ELECTRON_RUN_AS_NODE"]) delete env[k];
  try {
    const child = spawn(process.execPath, startArgs(process.argv, id, extra), { env, detached: true, stdio: "ignore" });
    child.on("error", (e) => log("app", `could not open workspace ${id} in its own window: ${e.message}`));
    child.unref();
    return true;
  } catch (e) {
    log("app", `could not open workspace ${id} in its own window: ${(e as Error).message}`);
    return false;
  }
}

/**
 * Restarts this copy of the app: in the same workspace (an update), or in another one (a
 * switch). After an update restart, the copy that comes back asks the other workspaces'
 * windows to restart too, each once it is idle: by then the new version is in place, so
 * no two copies set it up at once.
 */
function restart({ into, others }: { into?: string; others: boolean }) {
  const self = currentWorkspace().id;
  // The restart starts from the launch environment: the shell finds the app's code in
  // the app's repository, and the copy stays in its workspace (or goes to the one switched to).
  markRelaunch();
  // A window that was out of sight (in the tray) comes back out of sight; the welcome always comes back.
  const inSight = (mainWin && !mainWin.isDestroyed() && mainWin.isVisible()) || needsWelcome();
  const extra = [...(inSight ? [] : ["--hidden"]), ...(others ? ["--restart-others"] : [])];
  // Tests start the app again themselves (their runner can't follow a relaunch).
  if (!process.env.CONVERSATIONS_TEST_NO_RELAUNCH) app.relaunch({ args: startArgs(process.argv, into ?? self, extra) });
  quit();
}

/** Asks the other workspaces' windows to restart for the update this copy has just loaded. */
function restartOthers() {
  const self = currentWorkspace().id;
  for (const w of listWorkspaces().workspaces) if (w.id !== self && openElsewhere(w.id)) openWorkspaceWindow(w.id, ["--restart-for-update"]);
}
const restartForUpdate = () => restart({ others: true });

/** (Never in the way of quitting: a full disk, say, must not keep Pigeon open.) */
function leaveServers() {
  try {
    servers.leave();
  } catch (e) {
    log("servers", `leaving: ${(e as Error).message}`);
  }
}

/** Quit from the tray: this workspace is no longer open, so a later start doesn't open it again. */
function userQuit() {
  closeMark();
  quit();
}

function quit() {
  quitting = true;
  // First: what runs on your servers carries on without this app.
  leaveServers();
  chat.closeAll();
  cancelAllLogins();
  codexHub.stop();
  scheduler?.stop();
  index.stop();
  app.quit();
}

// Start at login is one Windows entry for the app, whichever workspace's window changes it:
// the choice is kept where every workspace's copy reads it.
const loginChoiceFile = () => sharedDataFile("start-at-login.json");
function sharedStartAtLogin(): boolean | null {
  try {
    const v = JSON.parse(fs.readFileSync(loginChoiceFile(), "utf8"))?.on;
    return typeof v === "boolean" ? v : null;
  } catch {
    return null;
  }
}
function saveStartAtLogin(on: boolean) {
  try {
    const f = loginChoiceFile();
    const tmp = `${f}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ on }));
    fs.renameSync(tmp, f);
  } catch (e) {
    log("app", `could not keep the start-at-login choice: ${(e as Error).message}`);
  }
}

/** What Codex is given of your Claude Code setup: taken by each Codex thread as it starts. */
function shareWithCodex(s: Settings) {
  codexSharing.instructions = s.shareInstructions;
  codexSharing.tools = s.shareTools;
}

function applySettings(s: Settings, patch: Partial<Settings>) {
  if ("shareInstructions" in patch || "shareTools" in patch) shareWithCodex(s);
  if ("syncAutomatically" in patch) refreshTrayMenu();
  if ("theme" in patch) nativeTheme.themeSource = s.theme;
  if ("startAtLogin" in patch) {
    saveStartAtLogin(s.startAtLogin);
    if (app.isPackaged) setStartAtLogin(s.startAtLogin && !needsWelcome());
  }
  if ("theme" in patch) for (const w of [mainWin, settingsWin]) if (w && !w.isDestroyed()) setTitleBarColors(w);
  broadcast("settings-changed", s);
}

/** What Claude Code itself says; its files (which stay after a sign-out) only when it doesn't answer. */
async function claudeSignedIn(c: { path: string | null; signedIn: boolean | null }, fresh = false): Promise<boolean | null> {
  return (await authStatus(currentWorkspace(), c.path, fresh))?.loggedIn ?? c.signedIn;
}

async function appInfo(): Promise<AppInfo> {
  const claude = await refreshClaude();
  const cfg = readSyncConfig();
  return {
    version: APP_VERSION,
    machine: thisMachine(),
    platform: process.platform,
    // (Only the welcome shows it, so only then is Claude Code itself asked.)
    claude: { found: claude.found, version: claude.version, path: claude.path, signedIn: needsWelcome() ? await claudeSignedIn(claude) : claude.signedIn, defaultModel: claudeDefaultModel() },
    syncSetUp: !!cfg?.remote,
    // Shown in Settings: never the login a remote URL can carry.
    repo: displayRemote(cfg?.remote),
    firstRun: !settings.get().welcomed,
    windowsTerminal: hasWindowsTerminal(),
  };
}

const EDIT_TEXT: Record<EditField, (v: unknown) => string> = {
  pinned: (v) => (v ? "Pinned" : "Unpinned"),
  title: () => "Renamed",
  archived: (v) => (v ? "Archived" : "Unarchived"),
  deleted: (v) => (v ? "Deleted" : "Restored"),
  tags: () => "Tagged",
  tagName: () => "Named a tag",
  tagColor: () => "Recoloured a tag",
  tagDeleted: (v) => (v ? "Deleted a tag" : "Restored a tag"),
  follow: (v) => (v ? "Followed" : "Unfollowed"),
};

async function applyEdit(id: string, field: EditField, value: EditValue, more: { field: EditField; value: EditValue }[] = []) {
  overlay.begin(id);
  try {
    return await saveEdits(id, [{ field, value }, ...more]);
  } finally {
    overlay.end(id);
  }
}

async function saveEdits(id: string, edits: { field: EditField; value: EditValue }[]) {
  const [{ field, value }] = edits;
  let releasedAt = 0;
  if (field === "deleted" && value === true) {
    // Never delete under a writer: Claude would recreate the file a moment later.
    if (chat.isRunning(id)) return { ok: false, err: "Claude is still working in this conversation. Stop it first, then delete it." };
    if (chat.agentsRunning(id)) return { ok: false, err: "Claude's agents are still working in this conversation. Stop them first, then delete it." };
    if (await chat.openInTerminal(id)) return { ok: false, err: `This conversation is open in a terminal on this ${PC}. Close it there first, then delete it.` };
    // An idle chat in the app is simply closed first.
    if (chat.isOpenInApp(id)) await chat.release(id);
    releasedAt = Date.now();
  }
  // Shown at once; GitHub catches up in the background. Taken back if the engine refuses it.
  const befores = edits.map((e) => ({ field: e.field, before: overlay.apply(id, e.field, e.value) }));
  const rollback = () => {
    for (const b of befores.reverse()) overlay.rollback(id, b.field, b.before);
  };
  broadcast("index-changed", [id]);
  let engine = await detectEngineVersion();
  // The engine updates by itself while the app runs: look again before refusing.
  if (engine < 4 && edits.some((e) => e.field.startsWith("tag"))) engine = await detectEngineVersion(true);
  if (engine < 4 && edits.some((e) => e.field.startsWith("tag"))) {
    rollback();
    broadcast("index-changed", [id]);
    return { ok: false, err: `Tags need the sync engine's update on this ${PC}. It updates by itself within ten minutes; try again then.` };
  }
  if (engine < 5 && field === "follow") {
    rollback();
    broadcast("index-changed", [id]);
    return { ok: false, err: `Following needs the sync engine's update on this ${PC}. It updates by itself within ten minutes; try again then.` };
  }
  // Pins are each person's own, once this PC knows whose it is.
  const saveAs = (f: EditField) => (f === "pinned" && engine >= 5 && team().on && team().me ? "myPin" : f);
  if (engine < 3) return { ok: true, queued: true, err: `Saved on this ${PC}; the sync engine on this ${PC} needs its update to share it` };
  const deleting = field === "deleted" && value === true;
  // Writes up to now were the app's own (it has just closed its session): they don't stop the delete.
  const args = ["edit", "--json", "--ops", JSON.stringify(edits.map((e) => ({ session: id, field: saveAs(e.field), value: e.value }))), ...(deleting ? ["--written-by", String(releasedAt)] : [])];
  let r = await runEngineSerial<{ ok: boolean; queued?: boolean; pushed?: boolean; err?: string; code?: string }>(args);
  // The app's own session for it was just closed: its Claude Code can take a moment to exit.
  for (let i = 0; deleting && !r.ok && r.json?.code === "live" && i < 8; i++) {
    await new Promise((res) => setTimeout(res, 750));
    r = await runEngineSerial(args);
  }
  if (!r.ok) {
    rollback();
    broadcast("index-changed", [id]);
    return { ok: false, err: r.json?.err ?? r.stderr.split("\n")[0] ?? "The change couldn't be saved" };
  }
  const queued = !!r.json?.queued;
  scheduler.noteEdit(`${EDIT_TEXT[field](value)} a conversation${queued ? ` on this ${PC}` : ""}`, queued);
  index.scan("edit");
  return { ok: true, queued, err: r.json?.err };
}

/**
 * A chat nobody has seen yet, kept private from its start: only a line in this PC's own list, so
 * neither GitHub nor another sync at work is waited for. False when that couldn't be written.
 */
async function hideNew(id: string): Promise<boolean> {
  const r = await runEngine<{ ok: boolean; err?: string }>(["private", "--json", "--session", id, "--on", "--new"], { timeoutMs: 60_000 });
  forgetPrivate();
  if (r.ok) index.scan("private");
  else log("sync", `keeping ${id.slice(0, 8)} private failed: ${r.json?.err ?? r.stderr.split("\n")[0]}`);
  return r.ok;
}
/** The same for a chat Claude Code has moved on already: tried until it's done, and said at once when it isn't. */
async function keepHiding(id: string) {
  for (let i = 0; !(await hideNew(id)); i++) {
    if (i === 1) broadcast("toast", { text: "This chat couldn't be kept private yet. Don't go on in it for now; Pigeon keeps trying." });
    await new Promise((res) => setTimeout(res, Math.min(15_000, 1000 * (i + 1))));
  }
}

let teamSeen = "";
/** The workspace's people may have changed: the window, and who this PC takes turns with, follow. */
function teamChanged() {
  forgetTeam();
  const v = team();
  const sig = JSON.stringify([v.on, v.me, [...v.people.values()], [...v.owners].sort()]);
  if (sig === teamSeen) return;
  teamSeen = sig;
  phoneLink?.refresh();
  broadcast("team-changed", null);
  broadcast("index-changed", null);
}

/** Every window request's handler, by channel: the phone link answers phones with the same ones. */
const handlers = new Map<string, (...args: unknown[]) => unknown>();

function handle(channel: string, fn: (...args: any[]) => unknown) {
  handlers.set(channel, fn);
  ipcMain.handle(channel, (_e: IpcMainInvokeEvent, ...args: unknown[]) => fn(...args));
}

// The phone link (remote/phone-link.ts): off until there is a relay to use.
let phoneLink: PhoneLink | null = null;

/** Sleep or shut down, asked from the phone (Windows: rundll32 / shutdown; a Mac: pmset / System Events). */
function powerAction(action: "sleep" | "shutdown"): Promise<{ ok: boolean; err?: string }> {
  // Tests: only said, never done (the end-to-end test runs a real app on a real PC).
  if (process.env.CONVERSATIONS_FAKE_POWER === "1") {
    log("phone", `(test) would ${action === "sleep" ? "sleep" : "shut down"} now`);
    return Promise.resolve({ ok: true });
  }
  const run = (cmd: string, args: string[]) =>
    new Promise<{ ok: boolean; err?: string }>((resolve) => {
      execFile(cmd, args, { windowsHide: true }, (e) => resolve(e ? { ok: false, err: e.message } : { ok: true }));
    });
  if (process.platform === "win32") {
    // Shut down: Windows closes the apps (this one included) as it does from the Start menu.
    return action === "shutdown" ? run("shutdown.exe", ["/s", "/t", "0"]) : run("rundll32.exe", ["powrprof.dll,SetSuspendState", "0,1,0"]);
  }
  if (process.platform === "darwin") return action === "shutdown" ? run("osascript", ["-e", 'tell application "System Events" to shut down']) : run("pmset", ["sleepnow"]);
  return action === "shutdown" ? run("systemctl", ["poweroff"]) : run("systemctl", ["suspend"]);
}

// "Keep this PC awake for my phone": Windows doesn't sleep while it's on and the PC is plugged in
// (a laptop on its battery still sleeps).
let awakeBlocker: number | null = null;
function applyKeepAwake() {
  const want = !!phoneLink?.keepAwake() && !powerMonitor.onBatteryPower;
  if (want && awakeBlocker === null) {
    awakeBlocker = powerSaveBlocker.start("prevent-app-suspension");
    log("phone", "keeping this PC awake for the phone");
  } else if (!want && awakeBlocker !== null) {
    powerSaveBlocker.stop(awakeBlocker);
    awakeBlocker = null;
    log("phone", "no longer keeping this PC awake");
  }
}

/** "Allow this phone?" on this PC. */
async function askAllowPhone(req: { name: string; code: string; allowedOn: string | null }): Promise<boolean> {
  const view = team();
  const shared = view.on && view.people.size > 1;
  // (Only a PC known to be yours: anything else was somebody's yes, perhaps not yours.)
  const yours = !shared || (!!view.me && view.owners.get((req.allowedOn ?? "").toLowerCase()) === view.me);
  const win = mainWin && !mainWin.isDestroyed() ? mainWin : null;
  if (win) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
  const opts: Electron.MessageBoxOptions = {
    type: "question",
    title: "Allow this phone?",
    message: `Allow this phone?`,
    detail: `${req.allowedOn ? `${yours ? `You allowed "${req.name}"` : "It was allowed"} on ${req.allowedOn}. Each ${PC} asks once. ` : ""}"${req.name}" wants to read the chats in this workspace and run them on this ${PC}, with your sign-ins, including answering Claude's questions and approvals.\n\nCode on the phone: ${req.code.split("").join(" ")}\n\n${shared ? "Other people use this workspace, so this can be someone else's phone. Only allow it if it's yours, it's in your hand, and it shows the same code." : "Only allow your own phone, and only if it shows the same code."}`,
    buttons: ["Allow", "Don't allow"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  };
  const r = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
  return r.response === 0;
}

const BAD_ID = "That conversation id isn't valid";

/** An absolute path to an existing folder on this PC. */
function isUsableFolder(p: string): boolean {
  try {
    return path.isAbsolute(p) && fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

// Images a message can carry: the types the API accepts, 5 MB each counted as base64 (the
// window makes bigger ones fit), ten at a time. From the picker, up to 100 MB to make fit.
const IMAGE_TYPES: Record<string, Attachment["mediaType"]> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };
const MAX_IMAGE_BASE64 = 5 * 1024 * 1024;
const MAX_PICKED_IMAGE_BYTES = 100 * 1024 * 1024;
const MAX_IMAGES = 10;

/** The attachments from the window, checked; null when any of them is not acceptable. */
function validAttachments(raw: unknown): Attachment[] | null {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > MAX_IMAGES) return null;
  const types = new Set(Object.values(IMAGE_TYPES));
  const out: Attachment[] = [];
  for (const a of raw as Record<string, unknown>[]) {
    if (!a || typeof a !== "object" || typeof a.data !== "string" || typeof a.mediaType !== "string" || !types.has(a.mediaType as Attachment["mediaType"])) return null;
    if (a.data.length > MAX_IMAGE_BASE64 || !/^[A-Za-z0-9+/=]+$/.test(a.data)) return null;
    out.push({ name: String(a.name ?? "image").slice(0, 200), mediaType: a.mediaType as Attachment["mediaType"], data: a.data });
  }
  return out;
}
const isProjectId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 400;
const without = (o: Record<string, string>, key: string) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key));

/** A thumbnail's width: twice the chat's 480 px, for sharp pictures on high-DPI screens. */
const THUMB_WIDTH = 960;
/** A picture made smaller, as PNG when that is small enough, else JPEG (null when it can't be read or made small enough). */
function smaller(img: Electron.NativeImage, width: number, maxBytes: number, png: boolean): { buf: Buffer; mediaType: string } | null {
  if (img.isEmpty()) return null;
  const sized = img.getSize().width > width ? img.resize({ width, quality: "good" }) : img;
  if (png) {
    const out = sized.toPNG();
    if (out.length <= maxBytes) return { buf: out, mediaType: "image/png" };
  }
  for (const [w, q] of [[width, 85], [width, 72], [Math.round(width * 0.66), 70], [Math.round(width * 0.5), 65]] as const) {
    const out = (sized.getSize().width > w ? sized.resize({ width: w, quality: "good" }) : sized).toJPEG(q);
    if (out.length <= maxBytes) return { buf: out, mediaType: "image/jpeg" };
  }
  return null;
}
/**
 * A picture's thumbnail for the chat (2 MB at most; the whole picture is read when it's opened).
 * PNG and JPEG are made smaller here; a GIF or WebP small enough goes as it is (a GIF keeps
 * moving), a bigger one shows its name instead (nothing reads the file again by its path).
 * Nothing is decoded whose header says it is over 12,000 px a side or 80 megapixels.
 */
const thumbnail: Thumbnail = async (buf, type) => {
  if (!decodable(buf)) return null;
  if (type === "image/png" || type === "image/jpeg") {
    const img = nativeImage.createFromBuffer(buf);
    if (!img.isEmpty() && img.getSize().width <= THUMB_WIDTH && buf.length <= MAX_THUMB_BYTES) return { buf, mediaType: type };
    return smaller(img, THUMB_WIDTH, MAX_THUMB_BYTES, type === "image/png");
  }
  return buf.length <= MAX_THUMB_BYTES ? { buf, mediaType: type } : null;
};
// Images Codex's tools return (browser screenshots) are kept in the transcript, which syncs:
// as a copy at most 1024 px wide and about 300 KB.
imageShrink.fn = (data) => (decodable(data) ? smaller(nativeImage.createFromBuffer(data), 1024, Math.floor((MAX_KEPT_IMAGE * 3) / 4), false) : null);

function registerIpc() {
  handle("app:info", appInfo);
  handle("app:openExternal", (url: unknown) => (typeof url === "string" && /^https?:\/\//.test(url) ? shell.openExternal(url) : undefined));
  // Folders only ("Show in folder"): opening a file would run it.
  handle("app:openPath", (p: unknown) => {
    try {
      if (typeof p === "string" && path.isAbsolute(p) && fs.statSync(p).isDirectory()) return shell.openPath(p);
    } catch {}
    return "Only folders can be opened";
  });
  handle("app:updateReady", () => updateReady);
  handle("app:autoUpdates", () => updatesState());
  handle("app:setAutoUpdates", (on: unknown) => {
    if (typeof on !== "boolean" || !updatesHere()) return updatesState();
    try {
      if (on) fs.rmSync(manualUpdatesFile(), { force: true });
      else fs.writeFileSync(manualUpdatesFile(), new Date().toISOString());
    } catch (e) {
      log("app", `could not change automatic updates: ${(e as Error).message}`);
    }
    if (on) {
      appRefreshAt = 0;
      void checkForUpdate();
    }
    return updatesState();
  });
  handle("app:checkForUpdates", () => checkNow());
  handle("app:betas", async () => {
    // What turning them off goes back to: the release branch as this PC last saw it.
    const normal = await new Promise<string | null>((done) =>
      execFile("git", ["-C", appRepoDir(), "show", "origin/release:_app/dist/app.json"], { windowsHide: true, timeout: 20_000 }, (err, out) => done(err ? null : (readVersion(out)?.version ?? null))),
    );
    return { on: betasOn(), running: !!RUNNING.beta, normal };
  });
  handle("app:setBetas", async (on: unknown) => {
    if (typeof on !== "boolean" || !updatesHere()) return { ready: updateReady, current: APP_VERSION, error: "Updates aren't checked from this copy of Pigeon." };
    // (A check under way was for the other setting: this one's comes after it.)
    await checking?.catch(() => {});
    try {
      if (on) fs.writeFileSync(betaFile(), new Date().toISOString());
      else fs.rmSync(betaFile(), { force: true });
    } catch (e) {
      log("app", `could not change beta versions: ${(e as Error).message}`);
      return { ready: updateReady, current: APP_VERSION, error: "That couldn't be saved." };
    }
    log("app", `beta versions ${on ? "on" : "off"}`);
    return checkNow();
  });
  handle("app:restart", () => restartForUpdate());
  // Workspaces: one Claude account each; switching restarts the app into the other one.
  // Each workspace's Claude account as Claude Code reports it (cached for a minute).
  handle("workspace:list", async () => {
    const r = workspacesForWindow();
    const all = listWorkspaces().workspaces;
    const claudePath = claudeInstall().path ?? null;
    // A workspace added or renamed (here or in another window): the window's title follows.
    refreshLabels();
    const workspaces = await Promise.all(
      r.workspaces.map(async (info) => {
        const w = all.find((x) => x.id === info.id);
        if (!w || !info.setUp || w.disconnected) return info;
        const s = await authStatus(w, claudePath);
        return s ? { ...info, signedIn: s.loggedIn, account: s.email } : info;
      }),
    );
    return { ...r, workspaces };
  });
  handle("workspace:switch", (id: unknown, force: unknown) => {
    if (!isWorkspaceId(id) || !workspacesForWindow().workspaces.some((w) => w.id === id && w.setUp)) return { ok: false, err: `That workspace isn't set up on this ${PC}` };
    if (listWorkspaces().workspaces.some((w) => w.id === id && w.disconnected)) return { ok: false, err: `That workspace is disconnected on this ${PC}: reconnect it first` };
    if (id === currentWorkspace().id) return { ok: true };
    // Open in a window of its own already: that window comes forward, and this one stays as it is.
    if (openElsewhere(id)) return { ok: openWorkspaceWindow(id), elsewhere: true };
    const running = chat.workingIds().size;
    if (running && force !== true) return { ok: false, running };
    log("app", `switching to workspace ${id}`);
    closeMark();
    prepareSwitch(id);
    restart({ into: id, others: false });
    return { ok: true };
  });
  // Opens another workspace in a window of its own, beside this one (or brings its window forward).
  handle("workspace:openWindow", (id: unknown) => {
    if (!isWorkspaceId(id) || !workspacesForWindow().workspaces.some((w) => w.id === id && w.setUp)) return { ok: false, err: `That workspace isn't set up on this ${PC}` };
    if (listWorkspaces().workspaces.some((w) => w.id === id && w.disconnected)) return { ok: false, err: `That workspace is disconnected on this ${PC}: reconnect it first` };
    if (id === currentWorkspace().id) {
      showMain();
      return { ok: true, already: true };
    }
    const already = openElsewhere(id);
    log("app", already ? `bringing workspace ${id}'s window forward` : `opening workspace ${id} in its own window`);
    return openWorkspaceWindow(id) ? { ok: true, already } : { ok: false, err: "Its window didn't open" };
  });
  handle("workspace:add", async (input: unknown) => {
    const i = (input ?? {}) as { id?: unknown; name?: unknown; remote?: unknown };
    if (typeof i.name !== "string" || !isRemote(i.remote)) return { ok: false, err: "Give it a name and the repository's address" };
    return setUpWorkspace({ id: isWorkspaceId(i.id) ? i.id : undefined, name: i.name, remote: i.remote });
  });
  // Its people (Figma T1, T2, T11): this window's workspace, or one just added.
  const workspaceAt = (id: unknown) => {
    const w = id == null ? currentWorkspace() : listWorkspaces().workspaces.find((x) => x.id === id);
    return w ? { here: w.id === currentWorkspace().id, at: { syncHome: w.id === currentWorkspace().id ? syncDir() : w.syncHome, claudeDir: w.claudeDir, remote: w.remote ?? null } } : null;
  };
  handle("workspace:team", async (id: unknown) => {
    const w = workspaceAt(id);
    if (!w) return null;
    const info = teamAt(w.here ? { ...w.at, remote: readSyncConfig()?.remote ?? w.at.remote } : w.at);
    return { ...info, people: w.here && index.ready ? teamPeople(index.db, ctx(), readDevices(repoDir())) : info.people, supported: (await detectEngineVersion()) >= 5 };
  });
  handle("workspace:setTeam", async (id: unknown, change: unknown) => {
    const w = workspaceAt(id);
    const c = checkTeamChange(change);
    if (!w || !c) return { ok: false, err: "That change isn't valid" };
    if ((await detectEngineVersion(true)) < 5) return { ok: false, err: `This needs the sync engine's update on this ${PC}. It updates by itself within ten minutes; try again then.` };
    const r = await changeTeam(w.here ? null : w.at, c);
    if (w.here) teamChanged();
    return r;
  });
  // Signs a workspace's Claude Code in (or into another account), with no terminal:
  // `claude auth login` for its Claude folder, run by the app. It opens Claude's sign-in in
  // the browser; the window asks for the code the page ends on (signInCode). Once signed
  // in, idle chats in this workspace start again with the login. (No id: the workspace
  // this window is in.)
  handle("workspace:signIn", async (id: unknown) => {
    const w = id == null ? currentWorkspace() : listWorkspaces().workspaces.find((x) => x.id === id);
    if (!w) return { ok: false, err: "There's no such workspace" };
    const claudePath = claudeInstall().path;
    if (!claudePath) return { ok: false, err: `Claude Code isn't installed on this ${PC}` };
    // Tests sign in with a stand-in ("<node>|<script>"), never with a real browser sign-in.
    const fake = app.isPackaged ? undefined : process.env.CONVERSATIONS_TEST_LOGIN?.split("|");
    const r = fake?.length === 2 ? await startLogin(w, fake[0], [fake[1]]) : await startLogin(w, claudePath);
    log("app", r.ok ? `sign-in started for workspace ${w.id}` : `sign-in for workspace ${w.id} didn't start: ${r.err}`);
    // Mostly the browser finishes the sign-in itself (no code to paste): the window hears so.
    if (r.ok)
      void loginEnded(w.id)?.then(async ({ code, byCode, cancelled, out }) => {
        if (byCode || cancelled) return;
        if (code === 0) {
          const s = await authStatus(w, claudeInstall().path ?? null, true);
          log("app", `workspace ${w.id} signed in in the browser${s?.email ? ` as ${s.email}` : ""}`);
          broadcast("workspaces-changed", null);
          if (w.id === currentWorkspace().id) void chat.releaseIdle();
          // Only what Claude Code then says counts (a clean exit alone isn't proof); a test's stand-in signs nothing in.
          if (s?.loggedIn === false && !fake) broadcast("signin-finished", { id: w.id, ok: false, err: "Claude Code still isn't signed in: try again" });
          else broadcast("signin-finished", { id: w.id, ok: true, email: s?.email ?? null });
        } else broadcast("signin-finished", { id: w.id, ok: false, err: out || null });
      });
    return { ...r, id: w.id, name: w.name };
  });
  handle("workspace:signInCode", async (id: unknown, code: unknown) => {
    const w = listWorkspaces().workspaces.find((x) => x.id === id);
    if (!w || typeof code !== "string") return { ok: false, err: "There's no such workspace" };
    const r = await submitLoginCode(w.id, code);
    if (!r.ok) return r;
    const s = await authStatus(w, claudeInstall().path ?? null, true);
    log("app", `workspace ${w.id} signed in${s?.email ? ` as ${s.email}` : ""}`);
    broadcast("workspaces-changed", null);
    // Sessions started before the sign-in still run without it.
    if (w.id === currentWorkspace().id) void chat.releaseIdle();
    return { ok: true, email: s?.email ?? null };
  });
  handle("workspace:signInCancel", (id: unknown) => {
    if (typeof id === "string") cancelLogin(id);
  });
  // Codex: its install, the ChatGPT sign-in, its usage (Settings > Accounts, the sidebar).
  handle("codex:account", () => codexAccount());
  handle("codex:signIn", async () => {
    const r = await startChatGptSignIn(() => broadcast("codex-account", { ok: false, err: "The ChatGPT sign-in timed out. Start it again." }));
    if (!r.ok || !r.url) return { ok: false, err: r.err ?? "Couldn't start the ChatGPT sign-in" };
    await shell.openExternal(r.url);
    return { ok: true };
  });
  // A workspace's own Codex sign-in, from the Add a workspace sheet (Figma W1): this window's
  // workspace through its running Codex, another one through a Codex started for it.
  const codexWorkspace = (id: unknown) => (isWorkspaceId(id) ? listWorkspaces().workspaces.find((x) => x.id === id) : undefined);
  handle("workspace:codexStatus", async (id: unknown) => {
    const w = codexWorkspace(id);
    if (!w) return { installed: false, signedIn: false, email: null };
    if (w.id === currentWorkspace().id) {
      const a = await codexAccount();
      return { installed: a.installed, signedIn: a.signedIn, email: a.email };
    }
    return workspaceCodexAccount(w.id, codexHomeFor(w));
  });
  handle("workspace:codexSignIn", async (id: unknown) => {
    const w = codexWorkspace(id);
    if (!w) return { ok: false, err: "There's no such workspace" };
    const tell = (ok: boolean) => broadcast("workspace-codex", { id: w.id, ok });
    const r = w.id === currentWorkspace().id
      ? await startChatGptSignIn(() => tell(false))
      : await startWorkspaceChatGptSignIn(w.id, codexHomeFor(w), tell);
    if (!r.ok || !r.url) return { ok: false, err: r.err ?? "Couldn't start the ChatGPT sign-in" };
    // Called off while it started (the sheet closed or skipped): no page opened for nothing.
    if (w.id !== currentWorkspace().id && !workspaceSignInWaiting(w.id)) return { ok: false, err: "The ChatGPT sign-in was called off." };
    await shell.openExternal(r.url);
    return { ok: true };
  });
  // Earlier chats into a workspace (Figma W2): this PC's Claude Code and Codex ones, from the
  // folders the first workspace (and a terminal) uses. Then the workspace's sync uploads them.
  const importSources = () => ({ claudeProjects: claudeProjects(workspaceFolders("main").claudeDir), codexSessions: codexSessions(baseEnv().CODEX_HOME || undefined) });
  handle("workspace:importPlan", async (id: unknown) => {
    const w = codexWorkspace(id);
    if (!w) return { claude: null, codex: null };
    // The first workspace already lists this PC's Claude Code chats, but those you left out at first.
    return importPlan(importSources(), w.id === "main" ? (readLeftOut(leftOutFile()) ?? new Set()) : undefined, privateThere());
  });
  const leftOutFile = () => path.join(workspaceFolders("main").syncHome, LEFT_OUT);
  /** The chats kept private in the first workspace: they never come along. null: nobody can say which. */
  const privateThere = () => {
    const list = readPrivate(workspaceFolders("main").syncHome);
    return list && new Set(Object.keys(list).map((x) => x.toLowerCase()));
  };
  /** Left-out chats of these projects (all: null) are wanted after all; how many. */
  const bringBackLeftOut = async (chosen: string[] | null) => {
    const left = readLeftOut(leftOutFile()) ?? new Set();
    const ids = !left.size ? [] : (await claudeChats(importSources().claudeProjects)).filter((c) => !chosen || chosen.some((f) => sameFolder(f, c.folder))).map((c) => path.basename(c.file, ".jsonl").toLowerCase()).filter((x) => left.has(x));
    bringBack(leftOutFile(), ids);
    return ids.length;
  };
  const importing = new Set<string>();
  handle("workspace:importChats", async (id: unknown, opts: unknown) => {
    const w = codexWorkspace(id);
    const o = (opts ?? {}) as { claude?: unknown; codex?: unknown; folders?: unknown };
    if (!w) return { ok: false, err: "There's no such workspace" };
    if (importing.has(w.id)) return { ok: false, err: "Already bringing them over." };
    const chosen = Array.isArray(o.folders) && o.folders.every((f) => typeof f === "string" && f.length < 1000) ? (o.folders as string[]) : null;
    importing.add(w.id);
    try {
      const done = await importChats({ toClaudeDir: workspaceFolders(w.id).claudeDir, claude: o.claude === true && w.id !== "main", codex: o.codex === true, folders: chosen, version: `conversations ${APP_VERSION}`, from: importSources(), except: w.id === "main" ? new Set() : privateThere() });
      if (o.claude === true && w.id === "main") done.claude = await bringBackLeftOut(chosen);
      if (w.id === currentWorkspace().id) index.scan("imported");
      log("app", `imported ${done.claude} Claude Code and ${done.codex} Codex chats into workspace ${w.id}`);
      // Up to the workspace's repository, so its other PCs get them (its own sync folder), in the
      // background: a large upload never holds the sheet. Its own sync carries on if this one stops.
      if (done.claude + done.codex)
        void runEngine<{ ok?: boolean; err?: string }>(["upload-existing", "--json"], { env: workspaceEnv(w), timeoutMs: 30 * 60_000 }).then(
          (up) => !up.json?.ok && log("app", `upload of imported chats in ${w.id}: ${up.json?.err ?? up.stderr.slice(0, 200)}`),
          (e) => log("app", `upload of imported chats in ${w.id}: ${(e as Error).message}`),
        );
      if (w.id === currentWorkspace().id) broadcast("index-changed", null);
      return { ok: true, ...done };
    } catch (e) {
      return { ok: false, err: (e as Error).message.slice(0, 300) };
    } finally {
      importing.delete(w.id);
    }
  });
  handle("workspace:codexSignInCancel", (id: unknown) => {
    const w = codexWorkspace(id);
    if (!w) return;
    if (w.id === currentWorkspace().id) void cancelChatGptSignIn();
    else cancelWorkspaceChatGptSignIn(w.id);
  });
  handle("codex:signOut", async () => {
    const r = await chatGptSignOut();
    broadcast("codex-account", { ok: r.ok });
    return r;
  });
  handle("codex:install", async () => {
    const r = await installCodex();
    log("app", r.ok ? "Codex installed" : `Codex install failed: ${r.err}`);
    broadcast("codex-account", { ok: r.ok, err: r.err ?? null });
    return r;
  });
  handle("codex:usage", () => codexUsage());
  // Antigravity: its install, the Google sign-in, its usage (Settings > Accounts, the sidebar).
  handle("agy:account", () => agyAccount());
  handle("agy:signIn", () => startAgySignIn((signedIn) => broadcast("agy-account", { ok: signedIn })));
  handle("agy:signInCancel", () => cancelAgySignIn());
  handle("agy:signOut", async () => {
    const r = await agySignOut();
    broadcast("agy-account", { ok: r.ok });
    return r;
  });
  handle("agy:install", async () => {
    const r = await installAgy();
    log("app", r.ok ? "Antigravity installed" : `Antigravity install failed: ${r.err}`);
    broadcast("agy-account", { ok: r.ok, err: r.err ?? null });
    return r;
  });
  // Shown as soon as Antigravity is signed in here (a reading every few minutes; agyUsage keeps it five).
  handle("agy:usage", () => agyUsage());
  handle("codex:claudeOnly", () => sharedServers(os.homedir()).claudeOnly);
  // One sign-out per workspace at a time (two windows may ask).
  const signingOut = new Set<string>();
  handle("workspace:signOut", async (id: unknown, confirmed: unknown) => {
    if (!isWorkspaceId(id)) return { ok: false, err: "There's no such workspace" };
    const w = listWorkspaces().workspaces.find((x) => x.id === id);
    if (!w || w.disconnected) return { ok: false, err: "There's no such workspace" };
    // First, only what it would stop: chats running in this copy of the app.
    const running = w.id === currentWorkspace().id ? chat.runningIds().size : 0;
    if (confirmed !== true) return { ok: false, running };
    if (signingOut.has(w.id)) return { ok: false, err: "Already signing out" };
    const claudePath = claudeInstall().path;
    if (!claudePath) return { ok: false, err: `Claude Code isn't installed on this ${PC}` };
    signingOut.add(w.id);
    try {
      const r = await logout(w, claudePath);
      log("app", r.ok ? `workspace ${w.id} signed out` : `sign-out of workspace ${w.id} failed: ${r.err}`);
      // What Claude Code says now, so the window doesn't show the old sign-in.
      await authStatus(w, claudePath, true);
      broadcast("workspaces-changed", null);
      return r;
    } finally {
      signingOut.delete(w.id);
    }
  });
  // Leaves a workspace out of Conversations on this PC (its Claude Code chats stay as they
  // are). The one the app is in can go only when another one is there to switch to.
  handle("workspace:disconnect", (id: unknown, force: unknown) => {
    const all = listWorkspaces().workspaces;
    const target = all.find((w) => w.id === id);
    if (!isWorkspaceId(id) || !target) return { ok: false, err: "There's no such workspace" };
    if (target.disconnected) return { ok: true };
    const forWindow = workspacesForWindow().workspaces;
    const next = all.find((w) => w.id !== id && !w.disconnected && forWindow.some((f) => f.id === w.id && f.setUp));
    if (!next) return { ok: false, err: "Add another workspace first: Pigeon needs one to show" };
    // On a PC still on the old layout the app's updates come through the first workspace's
    // repository, which only its sync brings: it stays until this PC has the app's own.
    if (id === "main" && !fs.existsSync(path.join(appRepoDir(), ".git"))) return { ok: false, err: `This ${PC} still gets the app's updates through this workspace: it can be disconnected after its next update` };
    if (id !== currentWorkspace().id) {
      // Its own window would carry on in a workspace that is no longer here.
      if (openElsewhere(id)) return { ok: false, err: `${target.name} is open in another window. Quit it there first: right-click its tray icon, then Quit ${target.name}.` };
      setDisconnected(id, true);
      log("app", `disconnected workspace ${id}`);
      broadcast("workspaces-changed", null);
      return { ok: true };
    }
    const running = chat.workingIds().size;
    if (running && force !== true) return { ok: false, running };
    setDisconnected(id, true);
    closeMark();
    if (openElsewhere(next.id)) {
      // The workspace to go to has a window of its own already: this one comes to an end.
      log("app", `disconnected workspace ${id}; ${next.id} is open in its own window`);
      openWorkspaceWindow(next.id);
      setTimeout(() => quit(), 300);
      return { ok: true, switchedTo: next.name };
    }
    log("app", `disconnected workspace ${id}; switching to ${next.id}`);
    prepareSwitch(next.id);
    restart({ into: next.id, others: false });
    return { ok: true, switchedTo: next.name };
  });
  handle("workspace:reconnect", (id: unknown) => {
    if (!isWorkspaceId(id) || !listWorkspaces().workspaces.some((w) => w.id === id)) return { ok: false, err: "There's no such workspace" };
    setDisconnected(id, false);
    log("app", `reconnected workspace ${id}`);
    broadcast("workspaces-changed", null);
    // A first workspace that never synced here (a PC set up keeping its earlier chats out):
    // the window says so before going to it.
    const w = listWorkspaces().workspaces.find((x) => x.id === id);
    return { ok: true, synced: !!w && fs.existsSync(path.join(w.syncHome, "config.json")) };
  });
  handle("workspace:rename", (id: unknown, name: unknown) => {
    if (!isWorkspaceId(id) || typeof name !== "string" || !name.trim()) return;
    renameWorkspace(id, name.trim().slice(0, 40));
    broadcast("workspaces-changed", null);
    refreshLabels();
    // The other PCs see the new name too.
    const w = listWorkspaces().workspaces.find((x) => x.id === id);
    if (w && w.remote) void shareWorkspace({ id: w.id, name: w.name, remote: w.remote });
  });
  const pickFolder = async (opts: Electron.OpenDialogOptions): Promise<string | null> => {
    const win = BrowserWindow.getFocusedWindow() ?? mainWin;
    // (Often opened with Enter in the search box: see pointer.ts.)
    await showPointer();
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    const p = r.filePaths[0];
    return p && isUsableFolder(p) ? p : null;
  };
  handle("app:pickFolder", () => pickFolder({ title: "New chat in which folder?", buttonLabel: "Chat here", properties: ["openDirectory"] }));

  // Projects (Figma A3 to A5). One is in the sidebar as soon as it's added, chats or not.
  const addProject = (id: string, folder: string | null) => {
    const s = settings.get();
    settings.set({ projects: [id, ...s.projects.filter((x) => x !== id)].slice(0, 1000), ...(folder ? { folders: { ...s.folders, [id]: folder } } : {}) });
    broadcast("index-changed", []);
  };
  handle("project:place", async (choose: unknown) => {
    const usual = path.join(app.getPath("documents"), "Pigeon");
    const parent = choose === true ? await pickFolder({ title: "Where should the project’s folder go?", buttonLabel: "Use this place", defaultPath: fs.existsSync(usual) ? usual : app.getPath("documents"), properties: ["openDirectory", "createDirectory"] }) : usual;
    return parent ? { parent, shown: shownPath(parent) } : null;
  });
  handle("project:create", (name: unknown, parent: unknown) => {
    if (typeof parent !== "string" || parent.length > 1000 || !path.isAbsolute(parent)) return { ok: false, err: "Choose where its folder goes." };
    const r = createProject(parent, name, folders(), projects().labels);
    if (!r.ok) return r;
    // (A name given to an earlier project with the same id isn't this one's.)
    if (settings.get().projectNames[r.id]) settings.set({ projectNames: without(settings.get().projectNames, r.id) });
    addProject(r.id, r.folder);
    return { ok: true, id: r.id };
  });
  handle("project:open", async () => {
    const folder = await pickFolder({ title: "Open a folder as a project", buttonLabel: "Open", properties: ["openDirectory"] });
    if (!folder) return null;
    const known = folders();
    const p = projectFor(folder, known);
    // (A repository whose top is Downloads, the Desktop or home is never remembered as in there.)
    const at = known[p.id] && fs.existsSync(known[p.id]) ? null : p.id.startsWith("folder:") || !isGenericFolder(p.top) ? p.top : null;
    addProject(p.id, at);
    return { id: p.id, folder: p.other ? folder : null };
  });
  handle("project:rename", (id: unknown, name: unknown) => {
    if (!isProjectId(id) || typeof name !== "string") return { ok: false, err: "That name can’t be used." };
    const n = name.replace(/\s+/g, " ").trim().slice(0, 80);
    const names = without(settings.get().projectNames, id);
    settings.set({ projectNames: n ? { ...names, [id]: n } : names });
    broadcast("index-changed", []);
    return { ok: true };
  });
  handle("project:remove", (id: unknown) => {
    if (!isProjectId(id)) return;
    const s = settings.get();
    settings.set({ projects: s.projects.filter((x) => x !== id), projectNames: without(s.projectNames, id), folders: without(s.folders, id) });
    broadcast("index-changed", []);
  });
  handle("project:show", async (id: unknown) => {
    const folder = isProjectId(id) ? folders()[id] : null;
    if (remoteFor(folder)) return { ok: false, err: "Its folder is on your server." };
    if (!folder || !fs.existsSync(folder)) return { ok: false, err: "Its folder isn’t there any more." };
    const err = await shell.openPath(folder);
    return err ? { ok: false, err } : { ok: true };
  });
  handle("app:pickFiles", async () => {
    const win = BrowserWindow.getFocusedWindow() ?? mainWin;
    const opts: Electron.OpenDialogOptions = { title: "Attach", properties: ["openFile", "multiSelections"] };
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    const images: Attachment[] = [];
    const paths: string[] = [];
    for (const p of r.filePaths) {
      const type = IMAGE_TYPES[path.extname(p).toLowerCase()];
      let size = 0;
      try {
        size = fs.statSync(p).size;
      } catch {
        continue;
      }
      if (type && size <= MAX_PICKED_IMAGE_BYTES) images.push({ name: path.basename(p), mediaType: type, data: fs.readFileSync(p).toString("base64") });
      else paths.push(p);
    }
    return { images, paths };
  });
  handle("app:showSettings", (section?: unknown) => openSettings(typeof section === "string" && /^[a-z-]{1,32}$/.test(section) ? section : undefined));
  handle("app:toggleFlyout", () => toggleFlyout());
  handle("app:showMain", (conversationId?: unknown) => {
    flyout?.hide();
    showMain();
    if (isUuid(conversationId)) mainWin?.webContents.send("event:open-conversation", conversationId);
  });
  handle("app:copyText", (text: unknown) => clipboard.writeText(String(text ?? "")));
  handle("app:checkClaude", async () => {
    const c = await refreshClaude(true);
    return { found: c.found, version: c.version, path: c.path, signedIn: await claudeSignedIn(c, true), defaultModel: claudeDefaultModel() };
  });
  // Settings > Installed on this PC, in the Store's version (the website's has its set-up program).
  handle("app:installClaude", async () => {
    if (!isStore()) return { ok: false, err: "Install it with npm install -g @anthropic-ai/claude-code" };
    const r = await installTool("claude", new AbortController().signal);
    await refreshClaude(true);
    if (r.ok) broadcast("workspaces-changed", null);
    return r;
  });
  handle("app:finishWelcome", (acceptedTerms: unknown) => {
    // Only with the box ticked: the welcome can't be finished without accepting.
    if (acceptedTerms !== true) return;
    settings.set({ welcomed: true, termsAcceptedAt: new Date().toISOString() });
    if (!needsWelcome()) releaseHold();
    // Only now does the app start at login (when that's chosen).
    if (app.isPackaged && !askedFor(process.argv)) setStartAtLogin(settings.get().startAtLogin);
    if (welcomeWin && !welcomeWin.isDestroyed()) welcomeWin.close();
  });

  handle("setup:state", () => (isStore() ? (firstRun?.state() ?? null) : null));
  handle("setup:install", (only: unknown) => firstRun?.install(only === "parts" || TOOLS.includes(only as SetupToolId) ? (only as SetupToolId | "parts") : undefined));
  handle("setup:choose", (id: unknown, on: unknown) => firstRun?.choose(id, on));
  handle("setup:bringIn", (folders: unknown) => firstRun?.bringIn(folders));
  handle("setup:cancel", () => firstRun?.cancel());
  handle("setup:next", () => firstRun?.next());
  handle("setup:makeRepo", () => firstRun?.makeRepo());
  handle("setup:connect", (remote: unknown) => firstRun?.connect(remote));
  handle("setup:skipSync", () => firstRun?.skipSync());
  handle("setup:move", () => firstRun?.move());
  handle("setup:keepOther", () => firstRun?.keepOther());
  handle("setup:openSync", () => {
    if (!firstRun?.openSync()) return false;
    showWelcome();
    return true;
  });

  // (Each has a version for the phone, which never hears of a chat kept private here.)
  const forBoth = (channel: string, fn: (phone: boolean, ...args: any[]) => unknown) => {
    handle(channel, (...args: unknown[]) => fn(false, ...args));
    handle(`${channel}#phone`, (...args: unknown[]) => fn(true, ...args));
  };
  forBoth("list:sidebar", (phone) => (index.ready ? { ...sidebarData(index.db, ctx(phone), readDevices(repoDir()), folders()), pcCount: devices().length } : null));
  forBoth("list:conversations", (phone, q: ListQuery) => {
    if (!index.ready || !q || typeof q !== "object") return { rows: [], counts: { all: 0, updated: 0, live: 0 } };
    const r = listConversations(index.db, q, ctx(phone));
    // Chats working in their own copy say so in the list ("saltandlateen · own copy").
    const copies = readCopies();
    return { ...r, rows: r.rows.map((row) => (copies[row.id]?.state === "open" ? { ...row, ownCopy: true } : row)) };
  });
  forBoth("list:detail", (phone, id: unknown) => {
    if (!index.ready || !isUuid(id)) return null;
    shownId = id;
    // On a server: what another PC (or a terminal there) added to it since.
    const there = remoteOf(id);
    if (there?.conn.state === "on" && !chat.isOpenInApp(id)) void there.mirror(id).sync().catch((e: Error) => log("servers", `${id}: ${e.message}`));
    const d = withOwnCopy(conversationDetail(index.db, id, ctx(phone), folders()));
    const turn = d ? turnOf(id) : null;
    return d && turn ? { ...d, turn } : d;
  });
  forBoth("list:items", (phone, id: unknown, before: unknown, limit: unknown) => {
    if (!index.ready || !isUuid(id)) return { items: [], firstSeq: 0, total: 0 };
    const b = typeof before === "number" && Number.isInteger(before) && before >= 0 ? before : null;
    const n = typeof limit === "number" && Number.isInteger(limit) && limit > 0 ? Math.min(500, limit) : 120;
    return itemsPage(index.db, id, b, n, ctx(phone));
  });
  handle("list:markSeen", (id: unknown) => {
    if (!isUuid(id)) return;
    quickWrite("mark seen", () => markSeen(index.db, id));
    broadcast("index-changed", [id]);
  });
  forBoth("list:search", (phone, text: unknown, opts?: { includeTools?: boolean }) => {
    const q = String(text ?? "").slice(0, 500);
    if (!index.ready) return { query: q, hits: [], suggestion: null, searchedConversations: 0, pcCount: 0, tookMs: 0 };
    return search(index.db, q, ctx(phone), { includeTools: !!opts?.includeTools });
  });
  handle("list:image", (key: unknown) => (typeof key === "string" && key.length <= 4000 ? index.image(key) : null));
  // An image under a step or a reply: one kept in the transcript, or a file in this chat's own
  // folders or Codex's generated images (only those: see inline-images.ts). A thumbnail unless `full`.
  handle("list:inlineImage", async (id: unknown, ref: unknown, full: unknown) => {
    if (!index.ready || !isUuid(id) || !ref || typeof ref !== "object") return null;
    const { key, path: file } = ref as { key?: unknown; path?: unknown };
    const thumb = full === true ? null : thumbnail;
    if (typeof key === "string") return key.length <= 4000 ? keptImage(await index.image(key), thumb) : null;
    if (typeof file !== "string") return null;
    const row = index.db.prepare("SELECT project_id AS projectId, cwd FROM conversations WHERE id = ?").get(id) as { projectId?: string; cwd?: string | null } | undefined;
    if (!row) return null;
    const known = folders();
    const copy = readCopies()[id];
    const roots = chatImageRoots({
      projectFolder: row.projectId ? known[row.projectId] : null,
      ownCopy: copy?.state === "open" ? copy.path : null,
      cwd: row.cwd,
      knownFolders: Object.values(known),
      codexHome: codexHub.env.CODEX_HOME ?? path.join(os.homedir(), ".codex"),
    });
    return readFileImage(file, roots, thumb);
  });

  handle("edit:apply", (id: unknown, field: unknown, value: unknown, more?: unknown) => {
    if (!isUuid(id)) return { ok: false, err: BAD_ID };
    const edit = checkEdit(field, value);
    if (!edit) return { ok: false, err: "That change isn't valid" };
    // A tag's own fields go under a tag's id, never a conversation's (its edits would be read as a tag's).
    const tagRecord = edit.field.startsWith("tag") && edit.field !== "tags";
    if (tagRecord && index.ready && index.db.prepare("SELECT 1 FROM conversations WHERE id = ?").get(id)) return { ok: false, err: "That change isn't valid" };
    // Further edits of the same id, saved in the same go: only a tag's own fields (a new tag's name and colour).
    const rest: { field: EditField; value: EditValue }[] = [];
    if (more !== undefined && more !== null) {
      if (!Array.isArray(more) || more.length > 3) return { ok: false, err: "That change isn't valid" };
      for (const m of more as { field?: unknown; value?: unknown }[]) {
        const e = checkEdit(m?.field, m?.value);
        if (!e || !e.field.startsWith("tag") || !edit.field.startsWith("tag") || e.field === "tags" || edit.field === "tags") return { ok: false, err: "That change isn't valid" };
        rest.push(e);
      }
    }
    return applyEdit(id, edit.field, edit.value, rest);
  });

  handle("sync:status", () => scheduler.status());
  handle("sync:now", () => scheduler.syncNow());
  // (A Mac signs in with GitHub's own tool, in Terminal: it has no Git Credential Manager.)
  handle("sync:signIn", () => (isMac ? macGitHubSignIn() : scheduler.signIn()));
  handle("sync:setPaused", (paused: unknown) => scheduler.setPaused(paused === true));
  handle("sync:openLog", () => shell.openPath(path.join(syncDir(), "sync.log")));
  handle("sync:setUploadQuiet", (seconds: unknown) => scheduler.setUploadQuiet(typeof seconds === "number" ? seconds : NaN));

  handle("cli:open", async (id: unknown) => {
    if (!isUuid(id)) return { ok: false, message: BAD_ID };
    const d = conversationDetail(index.db, id, ctx(), folders());
    if (!d) return { ok: false, message: `That conversation isn't on this ${PC} yet` };
    if (chat.agentsRunning(id)) return { ok: false, message: "Claude's agents are still working in this chat. Stop them or let them finish, then open it in the CLI." };
    const there = remoteOf(id) ?? remoteFor(d.folder);
    if (there) return openOnServer(there, id);
    return openInCli({
      id,
      projectId: d.row.projectId,
      projectLabel: d.row.projectLabel,
      folder: d.folder,
      recordedCwd: d.row.cwd,
      win: mainWin,
      stopAppSession: (x) => chat.release(x),
      appLastWriteAt: (x) => chat.lastAppWriteAt(x),
      localTranscript,
    });
  });
  handle("cli:newChat", async (projectId: unknown) => {
    const pid = isProjectId(projectId) ? projectId : null;
    const f = folders();
    let folder = pid ? f[pid] : null;
    if (!folder && pid) {
      folder = await chooseFolder(mainWin, pid.split("/").pop() ?? "the project", false);
      if (folder && !isGenericFolder(folder)) settings.set({ folders: { ...settings.get().folders, [pid]: folder } });
    }
    const there = remoteFor(folder);
    return there ? openOnServer(there, null) : newChatInCli(folder ?? app.getPath("home"));
  });
  /** A chat on a server, in a terminal here: ssh there, in its folder, with the server's Claude Code. */
  const openOnServer = async (there: NonNullable<ReturnType<typeof remoteFor>>, id: string | null) => {
    try {
      await there.ready(true);
      if (id) {
        await chat.release(id);
        await there.mirror(id).sync();
      }
      const name = `open-${randomUUID().slice(0, 8)}.sh`;
      await there.conn.ask("put", { name, d: Buffer.from(terminalScript(there.path, id ? ["--resume", id] : [])).toString("base64") });
      const dir = path.join(appDataDir(), "servers", there.server.id);
      const { exe, args } = terminalSsh(there.server.stored, `.pigeon-server/files/${name}`, dir);
      launchInTerminal(dir, exe, args);
      return { ok: true, message: `Claude Code started on ${there.server.name}` };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  };

  handle("chat:send", async (rawId: unknown, text: unknown, opts?: { projectId?: unknown; folder?: unknown; asBranch?: unknown; model?: unknown; permissionMode?: unknown; effort?: unknown; attachments?: unknown; shell?: unknown; draftKey?: unknown; handoff?: unknown; persistent?: unknown }) => {
    if (rawId !== null && !isUuid(rawId)) return { ok: false, err: BAD_ID };
    const id = rawId as string | null;
    if (id && copyBusy.has(id)) return { ok: false, err: COPY_BUSY };
    const value = String(text ?? "").trim();
    const attachments = validAttachments(opts?.attachments);
    if (attachments === null) return { ok: false, err: "Only PNG, JPEG, GIF or WebP images can be attached, at most 10 at a time" };
    if (!value && !attachments.length) return { ok: false, err: "Nothing to send" };
    if (value.length > 200_000) return { ok: false, err: "That message is too long to send" };
    // What a linked chat says goes into this one, and this one may go up to GitHub.
    if (!(id && isSecret(id)) && refsIn(value, id).some(isSecret)) return { ok: false, err: "That links to a private chat, and what's in it would go into this one. Share that chat first, or take the link out." };
    let cwd: string | null = null;
    if (id) {
      const d = conversationDetail(index.db, id, ctx(), folders());
      // (A new one you are quicker than the list with: it is open, so its folder is known.)
      const open = d ? null : chat.folderOf(id);
      if (!d && !open) return { ok: false, err: `That conversation isn't on this ${PC} yet` };
      // Working in its own copy: there, whatever the project's folder is. Its copy merged or
      // discarded: back in the project, by the path its transcript was moved under.
      const own = copyFor(id);
      // (On a server: always its folder there, whatever the lists say.)
      cwd = remoteOf(id)?.dir ?? openCopy(id)?.path ?? (own && fs.existsSync(own.repo) ? own.repo : d ? d.folder : open);
      // Last used in a folder only another PC has (or a project this PC has no folder for):
      // the chat's own file on this PC says which folder it belongs to here.
      if (!cwd || !fs.existsSync(cwd)) {
        const local = localTranscript(id);
        cwd = local ? folderForTranscript(local, []) : null;
      }
      if (!cwd || !fs.existsSync(cwd)) {
        if (!d) return { ok: false, err: `That conversation isn't on this ${PC} yet` };
        cwd = await chooseFolder(mainWin, d.row.projectLabel);
        if (!cwd) return { ok: false, err: `Chat needs a folder to work in on this ${PC}` };
        pickedFolder = { id, folder: cwd, at: Date.now() };
        if (!isGenericFolder(cwd)) settings.set({ folders: { ...settings.get().folders, [d.row.projectId]: cwd } });
      }
    } else if (typeof opts?.folder === "string" && isUsableFolder(opts.folder)) {
      // A folder you picked for this chat.
      cwd = opts.folder;
    } else {
      const asked = opts?.projectId;
      const pid = isProjectId(asked) ? asked : null;
      cwd = pid ? folders()[pid] ?? null : null;
      if (!cwd && pid && pid !== "folder:_home" && !pid.startsWith("folder:")) {
        cwd = await chooseFolder(mainWin, pid.split("/").pop() ?? "the project", false);
        if (cwd && !isGenericFolder(cwd)) settings.set({ folders: { ...settings.get().folders, [pid]: cwd } });
      }
      // Its folder was moved or deleted: said, never a chat somewhere else instead.
      if (cwd && !fs.existsSync(cwd)) return { ok: false, err: `The folder ${cwd} isn’t there any more. Choose another with Change folder.` };
      cwd ??= app.getPath("home");
    }
    // On a server: connected first (a chat that goes on does it while it starts, where Stop works).
    const there = remoteFor(cwd);
    if (there && !id) {
      try {
        await there.ready(true);
      } catch (e) {
        return { ok: false, err: (e as Error).message };
      }
    }
    // Only the modes the app offers; anything else (dontAsk) falls back to the setting.
    const askedMode = opts?.permissionMode;
    const askedModel = opts?.model;
    const mode = isPermissionMode(askedMode) ? askedMode : settings.get().defaultPermissionMode;
    if (mode === "bypassPermissions" && ((await bypassBlocked()) || there?.server.info?.bypassBlocked)) return { ok: false, err: `${BYPASS_BLOCKED} Pick another mode.` };
    const model = isModelName(askedModel) ? askedModel : settings.get().defaultModel;
    const effort = isEffort(opts?.effort) ? opts.effort : null;
    // "!" in the composer: the text is a shell command to run in the conversation's folder.
    if (opts?.shell === true) {
      if (!value) return { ok: false, err: "Type a command after the !" };
      if (attachments.length) return { ok: false, err: "Images can't go with a ! command" };
      const busy = await takeTurn(id);
      if (busy) return { ok: false, err: busy };
      return chat.shell({ id, text: "", command: value, cwd, model, permissionMode: mode, effort, draftKey: isComposerKey(opts.draftKey) ? opts.draftKey : undefined });
    }
    // A new chat in its own copy: a worktree on a new branch, made now.
    let copy: OwnCopy | null = null;
    if (!id && opts?.asBranch === true) {
      try {
        copy = await createCopy(cwd, value);
      } catch (e) {
        return { ok: false, err: (e as Error).message };
      }
      log("copy", `new chat in its own copy: ${copy.branch} at ${copy.path}`);
      cwd = copy.path;
    }
    // Chats the message links to (chat:<id>): saved as text for Claude to read.
    let context: string | undefined;
    try {
      context = prepareRefs(value, id, (ref) => chatForRef(index.db, ref, ctx()));
      // (Their copies go to the server the chat is on.)
      if (context && there) {
        await there.ready(true);
        const files = refsIn(value, id).map((ref) => path.join(refsDir(), `${ref}.md`)).filter((f) => context!.includes(f));
        for (const [from, to] of (await there.put(files)).at) context = context.replaceAll(from, to);
      }
    } catch (e) {
      log("chat", `chat links: ${(e as Error).message}`);
    }
    // A merge or discard may have started while this one was getting ready: it waits for that.
    if (id && copyBusy.has(id)) return { ok: false, err: COPY_BUSY };
    // In a team, one person at a time: someone else's reply in this chat finishes first.
    const busy = await takeTurn(id);
    if (busy) return { ok: false, err: busy };
    if (id && copyBusy.has(id)) return turns.drop(id), { ok: false, err: COPY_BUSY };
    // You sent something: the app may move this chat at a limit again.
    if (id) limits.sent(id);
    if (id) copySending.add(id);
    let sent: Awaited<ReturnType<typeof chat.send>>;
    try {
      // Switching to another company's model: a handoff brief, as Settings > Chats says (or as you chose this time).
      const how = settings.get().switchHandover;
      const handoff = how === "handoff" || (how === "ask" && opts?.handoff === true);
      // Persistent mode (Codex models): the message becomes a goal, within Settings' token budget.
      // (0: no limit.) Codex models only: the chat's own engine decides, as the message box's chip does.
      const persistent = opts?.persistent === true && chat.isCodex(id, model) ? { budget: settings.get().goalTokenBudget } : null;
      sent = await chat.send({ id, text: value || "(image)", cwd, model, permissionMode: mode, effort, attachments, context, handoff, persistent });
      // Whether this message set a goal (the message box's chip turns off only then).
      if (sent.ok && persistent && !attachments.length) sent = { ...sent, goal: true };
      if (id && !sent.ok && !chat.isRunning(id)) turns.drop(id);
    } catch (e) {
      if (id && !chat.isRunning(id)) turns.drop(id);
      throw e;
    } finally {
      if (id) copySending.delete(id);
    }
    if (copy) {
      if (sent.ok && sent.conversationId) {
        saveCopy(sent.conversationId, copy);
        broadcast("copy-changed", sent.conversationId);
      } else await removeCopy(copy, "delete").catch(() => {});
    }
    return sent;
  });
  registerServers({
    handle,
    broadcast,
    window: () => mainWin,
    isPc: (name) => devices().some((d) => d.name.toLowerCase() === name.toLowerCase()),
    addProject,
  });
  registerOwnCopy();
  registerAutomations();
  registerBrowser();
  // Kept on this PC only, or shared again (Figma T5 to T7).
  handle("chat:setPrivate", async (rawId: unknown, on: unknown, evenIfUploaded: unknown) => {
    if (!isUuid(rawId) || typeof on !== "boolean") return { ok: false, err: BAD_ID };
    const id = rawId;
    if ((await detectEngineVersion()) < 5 && (await detectEngineVersion(true)) < 5) return { ok: false, err: `Private chats need the sync engine's update on this ${PC}. It updates by itself within ten minutes; try again then.` };
    const row = conversationDetail(index.db, id, ctx(), folders())?.row;
    if (!row) return { ok: false, err: `That conversation isn't on this ${PC} yet` };
    const done = () => {
      forgetPrivate();
      index.scan("private");
      broadcast("index-changed", [id]);
    };
    if (!on) {
      if (!isSecret(id)) return { ok: true };
      const r = await runEngineSerial<{ ok: boolean; err?: string }>(["private", "--json", "--session", id, "--off"], { timeoutMs: 5 * 60_000 });
      done();
      if (!r.ok) return { ok: false, err: r.json?.err ?? "This chat couldn't be shared" };
      // Up now; without GitHub, with the next sync.
      void runEngineSerial(["push", "--session", id, "--json"], { timeoutMs: 10 * 60_000 }).then(done);
      return { ok: true };
    }
    if (!row.canHide) return { ok: false, err: "Only the person who started a chat can keep it private." };
    if (evenIfUploaded === true && !localTranscript(id)) {
      // Only GitHub has it so far: here first, or it would be nowhere.
      const cwd = recordedCwdOnThisPc(id) ?? folders()[row.projectId] ?? app.getPath("home");
      const p = await pullConversation(id, cwd);
      if (!p?.ok) return { ok: false, err: `This chat couldn't be downloaded to this ${PC} first, so nothing was changed. Try again in a moment.` };
    }
    const r = await runEngineSerial<{ ok: boolean; err?: string; code?: string }>(["private", "--json", "--session", id, "--on", ...(evenIfUploaded === true ? ["--even-if-uploaded"] : [])], { timeoutMs: 5 * 60_000 });
    done();
    const code = r.json?.code;
    if (!r.ok) {
      const others = [...team().people.values()].filter((p) => p.id !== team().me).map((p) => p.name);
      return { ok: false, code: code === "not-here" ? "uploaded" : code, others, err: r.json?.err ?? "This chat couldn't be made private" };
    }
    turns.drop(id);
    return { ok: true };
  });
  // "Work on a copy" (Figma T9): a chat of your own with everything in this one so far.
  handle("chat:copy", async (id: unknown) => {
    if (!isUuid(id) || !index.ready) return { ok: false, err: BAD_ID };
    const d = conversationDetail(index.db, id, ctx(), folders());
    if (!d) return { ok: false, err: `That conversation isn't on this ${PC} yet` };
    if (remoteOf(id)) return { ok: false, err: "A chat on a server can't be copied yet." };
    let folder = d.folder && fs.existsSync(d.folder) ? d.folder : null;
    if (!folder) {
      folder = await chooseFolder(mainWin, d.row.projectLabel);
      if (!folder) return { ok: false, err: `Chat needs a folder to work in on this ${PC}` };
      if (!isGenericFolder(folder)) settings.set({ folders: { ...settings.get().folders, [d.row.projectId]: folder } });
    }
    const source = (index.db.prepare("SELECT primary_path AS p FROM conversations WHERE id = ?").get(id) as { p?: string | null } | undefined)?.p;
    try {
      if (!source) throw new Error("There's nothing in this chat to copy yet");
      // (Its original is private: so is the copy, before there is anything of it to upload.)
      const next = randomUUID();
      if (isSecret(id) && !(await hideNew(next))) throw new Error("The copy couldn't be kept private, so it wasn't made. Try again in a moment.");
      const made = copyTranscript(source, id, projectsDir(), folder, next);
      index.own(made.id, folder);
      void markAppOwned(made.id);
      void applyEdit(made.id, "title", `${d.row.title} (copy)`.slice(0, 200));
      for (let i = 0; i < 40 && !index.db.prepare("SELECT 1 FROM conversations WHERE id = ? AND item_count > 0").get(made.id); i++) await new Promise((r) => setTimeout(r, 150));
      return { ok: true, conversationId: made.id };
    } catch (e) {
      return { ok: false, err: (e as Error).message };
    }
  });
  handle("chat:stop", (id: unknown) => (isUuid(id) ? chat.stop(id) : undefined));
  handle("chat:cancelResume", (id: unknown) => (isUuid(id) ? limits.cancelResume(id) : undefined));
  handle("chat:goal", (id: unknown, action: unknown) => (isUuid(id) && (action === "pause" || action === "resume" || action === "clear") ? chat.goalAction(id, action) : undefined));
  handle("chat:resumes", () => limits.waits());
  // A "!" command in a new chat has no conversation id yet: it is stopped by the composer's key.
  handle("chat:stopShell", (key: unknown) => (isComposerKey(key) ? chat.stopDraftShell(key) : undefined));
  // Answers to Claude's questions: question text -> answer, strings only.
  handle("chat:answer", (requestId: unknown, answers: unknown) => {
    if (!isRequestId(requestId) || !answers || typeof answers !== "object" || Array.isArray(answers)) return false;
    const clean: Record<string, string> = {};
    // Keys stay exactly as sent (they must match Claude's question); too long ones are left out.
    for (const [q, a] of Object.entries(answers as Record<string, unknown>).slice(0, 8)) if (typeof a === "string" && q.length <= 8000) clean[q] = a.slice(0, 4000);
    clearApproval(requestId);
    const ok = chat.answer(requestId, clean);
    updateTrayBadge();
    return ok;
  });
  handle("chat:respond", (requestId: unknown, decision: unknown) => {
    if (!isRequestId(requestId)) return;
    clearApproval(requestId);
    // Anything but a known answer is a No.
    chat.respond(requestId, isDecision(decision) ? decision : "deny");
    updateTrayBadge();
  });
  handle("chat:setModel", (id: unknown, model: unknown) => (isUuid(id) && isModelName(model) ? chat.setModel(id, model) : undefined));
  handle("chat:setEffort", (id: unknown, level: unknown) => (isUuid(id) && isEffort(level) ? chat.setEffort(id, level) : undefined));
  // The folder Claude Code runs in for this conversation (or new chat): it decides the skills and MCP servers.
  const chatFolder = (rawId: unknown, projectId: unknown, folder: unknown): { id: string | null; cwd: string } => {
    let cwd: string | null = null;
    const id = isUuid(rawId) ? rawId : null;
    if (typeof folder === "string" && isUsableFolder(folder)) cwd = folder;
    else if (id && index.ready) {
      const d = conversationDetail(index.db, id, ctx(), folders());
      cwd = d?.folder ?? d?.row.cwd ?? null;
    } else if (isProjectId(projectId)) cwd = folders()[projectId] ?? null;
    if (!cwd || !fs.existsSync(cwd)) cwd = app.getPath("home");
    return { id, cwd };
  };
  handle("chat:commands", (rawId: unknown, projectId: unknown, folder: unknown) => {
    const { id, cwd } = chatFolder(rawId, projectId, folder);
    return chat.commands(id, cwd);
  });
  // The MCP hub (Figma C9): one sign-in per shared web server, kept on this PC, for Claude and
  // Codex both. A sign-in finished (or a server asking for one) reconnects it in every open chat.
  {
    const hub = new McpHub(() => currentWorkspace().dataDir, protector);
    hub.on("changed", (name: string) => void chat.reconnectEverywhere(name));
    void hub.start().then(() => setHub(hub), (e) => log("mcp", `hub didn't start: ${(e as Error).message}`));
  }
  /**
   * The panel's rows with the hub's say for the servers shared through it (those of the chat's own
   * folder; for a Codex chat, your Claude Code plugins' too).
   */
  const withHub = <T extends { servers?: McpServerInfo[] }>(r: T, cwd: string, codex: boolean): T => {
    const hub = currentHub();
    if (!hub || !r.servers || remoteFor(cwd)) return r;
    const hubbed = hubbedFor(cwd, codex);
    return {
      ...r,
      servers: r.servers.map((row) => {
        const h = hubbed[row.name];
        if (!h) return row;
        const state = hub.state(h.id);
        return { ...row, scope: "hub", ...(state === "needs-sign-in" ? { status: "needs-auth" as const, error: null } : {}) };
      }),
    };
  };
  // /mcp: the chat's MCP servers, and reconnect / enable / disable in its running session.
  handle("chat:mcp", async (rawId: unknown, projectId: unknown, folder: unknown, opts?: { model?: unknown; effort?: unknown; permissionMode?: unknown; noStart?: unknown }) => {
    const { id, cwd } = chatFolder(rawId, projectId, folder);
    // A chat started for /mcp starts as the next message would: the chat's model, effort and mode.
    const model = isModelName(opts?.model) ? opts.model : settings.get().defaultModel;
    const effort = isEffort(opts?.effort) ? opts.effort : null;
    const permissionMode = isPermissionMode(opts?.permissionMode) ? opts.permissionMode : settings.get().defaultPermissionMode;
    try {
      return withHub({ ok: true, ...(await chat.mcp(id, cwd, { model, effort, permissionMode }, { noStart: opts?.noStart === true })) }, cwd, chat.isCodex(id, model));
    } catch (e) {
      return { ok: false, live: false, servers: [], err: (e as Error).message.slice(0, 300) };
    }
  });
  // From the phone: the sign-in page opens there, not on this PC; it finishes by pasting its last address.
  handle("chat:mcpAction#phone", async (rawId: unknown, name: unknown, action: unknown, opts?: { model?: unknown; effort?: unknown; permissionMode?: unknown; url?: unknown }) => {
    const r = await mcpAction(rawId, name, action, opts);
    const page = (r as { url?: string | null }).url;
    // Only a secure page (or the PC's own) opens on the phone by itself, as on the PC.
    if (action === "signin" && r.ok && page) return openableSignIn(page) ? { ...r, opened: false, onPhone: true } : { ...r, opened: false };
    return r;
  });
  handle("chat:mcpAction", async (rawId: unknown, name: unknown, action: unknown, opts?: { model?: unknown; effort?: unknown; permissionMode?: unknown; url?: unknown }) => {
    const r = await mcpAction(rawId, name, action, opts);
    if (!r.ok) return r;
    const signInUrl = (r as { url?: string | null }).url;
    // The provider's sign-in page opens in the app's own browser, beside the chat (the system's
    // browser only if it can't): a secure page, or one on this PC (a local server's own).
    if (action === "signin" && signInUrl) {
      const page = openableSignIn(signInUrl);
      if (page) {
        let shown: number | null = null;
        try {
          shown = browser().open(page, { show: true });
        } catch {}
        if (shown == null) void shell.openExternal(page).catch(() => {});
      }
      return { ...r, opened: !!page };
    }
    return r;
  });
  /** Each sign-in's way back (its redirect_uri), by chat and server. */
  const callbacks = new Map<string, string | null>();
  async function mcpAction(rawId: unknown, name: unknown, action: unknown, opts?: { model?: unknown; effort?: unknown; permissionMode?: unknown; url?: unknown }) {
    if (!isUuid(rawId)) return { ok: false, err: BAD_ID };
    if (typeof name !== "string" || !/^[^\u0000-\u001f]{1,200}$/.test(name)) return { ok: false, err: "That isn't a server name" };
    if (!["reconnect", "enable", "disable", "signin", "callback", "signout"].includes(action as string)) return { ok: false, err: "Unknown action" };
    // A sign-in's last address (when the browser couldn't hand it back): only a web address.
    const url = typeof opts?.url === "string" && /^https?:\/\/\S{1,4000}$/.test(opts.url.trim()) ? opts.url.trim() : undefined;
    if (action === "callback" && !url) return { ok: false, err: "Paste the whole address from the browser's address bar" };
    // If it has to start the chat again, it starts as the next message would.
    const startWith = {
      model: isModelName(opts?.model) ? opts.model : settings.get().defaultModel,
      effort: isEffort(opts?.effort) ? opts.effort : null,
      permissionMode: isPermissionMode(opts?.permissionMode) ? opts.permissionMode : settings.get().defaultPermissionMode,
    };
    const key = `${rawId}:${name}`;
    // A server shared through the hub: its sign-in is the hub's, for Claude and Codex both.
    const hub = currentHub();
    const cwd = chatFolder(rawId, null, null).cwd;
    const codex = chat.isCodex(rawId, startWith.model);
    const shared = hub && !remoteFor(cwd) ? hubbedFor(cwd, codex)[name] : undefined;
    if (hub && shared && (action === "signin" || action === "signout" || action === "callback")) {
      try {
        if (action === "signin") {
          const started = await hub.signIn(shared.id);
          callbacks.set(key, expectedCallback(started.url));
          return { ok: true, url: started.url, callbackExpected: true };
        }
        if (action === "signout") {
          // Every open chat reconnects it (the hub says it changed); this one's list comes back.
          hub.signOut(shared.id);
          return withHub({ ok: true, servers: (await chat.mcp(rawId, cwd, startWith, { noStart: true })).servers }, cwd, codex);
        }
        if (!isExpectedCallback(callbacks.get(key), url!)) return { ok: false, err: "That isn't the address this sign-in comes back to. Paste the address the browser ended on, or try Sign in again." };
        callbacks.delete(key);
        return openCallback(url!);
      } catch (e) {
        return { ok: false, err: (e as Error).message.slice(0, 300) };
      }
    }
    const r = withHub(await chat.mcpAction(rawId, name, action as McpAction, cwd, startWith, url), cwd, codex);
    // Where this sign-in will come back to: the only address the PC will open for it later.
    const authUrl = (r as { url?: string | null }).url;
    if (action === "signin" && r.ok && authUrl) callbacks.set(key, expectedCallback(authUrl));
    // A session that can't take the address itself (Codex listens on this PC for it): the PC opens
    // that address here, where the sign-in waits, which finishes it. Only that sign-in's own way back.
    if (action === "callback" && !r.ok && url && /no address to finish/i.test(r.err ?? "")) {
      if (!isExpectedCallback(callbacks.get(key), url)) return { ok: false, err: "That isn't the address this sign-in comes back to. Paste the address the browser ended on, or try Sign in again." };
      callbacks.delete(key);
      return openCallback(url);
    }
    return r;
  }
  const cantBypass = async (id: unknown) => (await bypassBlocked()) || (isUuid(id) && !!remoteOf(id)?.server.info?.bypassBlocked);
  const picks = new Map<string, number>();
  handle("chat:setPermissionMode", async (id: unknown, mode: unknown) => {
    if (!isUuid(id) || !isPermissionMode(mode)) return;
    const pick = (picks.get(id) ?? 0) + 1;
    picks.set(id, pick);
    if (mode === "bypassPermissions") {
      const no = await cantBypass(id);
      // You picked another meanwhile: that one stands.
      if (picks.get(id) !== pick) return;
      if (no) return void broadcast("mode-switched", { conversationId: id, mode: composer.mode(id) ?? "default" });
    }
    keepMode(id, mode);
    return chat.setPermissionMode(id, mode);
  });
  handle("chat:bypassBlocked", async (id: unknown) => ((await cantBypass(id)) ? BYPASS_BLOCKED : null));
  handle("chat:status", (id: unknown) => (isUuid(id) ? chat.status(id) : null));
  handle("chat:agent", (id: unknown, agentId: unknown) => (isUuid(id) && isAgentId(agentId) ? chat.agentDetail(id, agentId) : null));
  handle("chat:stopAgent", (id: unknown, agentId: unknown) => (isUuid(id) && isAgentId(agentId) ? chat.stopAgent(id, agentId) : false));
  handle("chat:models", () => chat.models());
  handle("composer:load", () => composer.get());
  handle("composer:save", (patch: unknown) => composer.saveFromWindow(patch));
  handle("chat:usage", async () => {
    // The last reading at once (a fresh one follows as an event when it is a few
    // minutes old); with no reading yet, the first one, so a window that asks
    // before it arrives never misses it.
    const u = lastUsage();
    if (!u) return updateUsage(0);
    if (Date.now() - u.at > 3 * 60_000) void updateUsage();
    return u;
  });
  handle("chat:pending", () => chat.pendingPermissions());

  handle("settings:get", () => {
    // Start at login may have changed in another workspace's window since this one started.
    const loginChoice = sharedStartAtLogin();
    if (loginChoice !== null && loginChoice !== settings.get().startAtLogin) settings.set({ startAtLogin: loginChoice });
    return settings.get();
  });
  handle("settings:set", (patch: unknown) => {
    const { patch: clean, rejected } = sanitizeSettingsPatch(patch);
    if (rejected.length) log("settings", `refused from the window: ${rejected.join(", ")}`);
    return Object.keys(clean).length ? settings.set(clean) : settings.get();
  });

  ipcMain.on("window:minimize", (e) => BrowserWindow.fromWebContents(e.sender)?.minimize());
  ipcMain.on("window:toggleMaximize", (e) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (w) w.isMaximized() ? w.unmaximize() : w.maximize();
  });
  ipcMain.on("window:close", (e) => BrowserWindow.fromWebContents(e.sender)?.close());
  ipcMain.on("window:flyoutHeight", (_e, height: number) => {
    if (flyout && tray && Number.isFinite(height)) placeFlyout(flyout, tray.getBounds(), Math.max(160, Math.min(640, Math.round(height))));
  });
  ipcMain.on("window:welcomeHeight", (_e, height: unknown) => {
    if (!welcomeWin || welcomeWin.isDestroyed() || typeof height !== "number" || !Number.isFinite(height)) return;
    // Its middle stays where it is.
    const b = welcomeWin.getContentBounds();
    const area = screen.getDisplayMatching(b).workArea;
    const h = Math.max(320, Math.min(area.height, Math.round(height)));
    if (h !== b.height) welcomeWin.setContentBounds({ ...b, y: Math.max(area.y, Math.round(b.y + (b.height - h) / 2)), height: h });
  });
  ipcMain.on("window:browserCaption", (e, open: unknown) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (w) setBrowserCaption(w, open === true);
  });
  ipcMain.on("window:titleBarColors", (e, colors: unknown) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    // Two colours as #rrggbb, or nothing (the theme's own again).
    const hex = (v: unknown) => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v.trim());
    const c = colors as { background?: unknown; symbols?: unknown } | null;
    if (w) setTitleBarColors(w, c && hex(c.background) && hex(c.symbols) ? { background: String(c.background).trim(), symbols: String(c.symbols).trim() } : undefined);
  });
}

// Alert mode. The window comes forward at once, but takes the keyboard only once you've
// paused: what you are typing in another program must not land in the chat (or send it).
let lastRaisedAt = 0;
let keyboardWait: NodeJS.Timeout | null = null;
function takeKeyboardWhenIdle(w: BrowserWindow, minimized: boolean) {
  if (keyboardWait) clearInterval(keyboardWait);
  const t0 = Date.now();
  // A minimized window can only come back with the keyboard: until then the taskbar says so.
  if (minimized) w.flashFrame(true);
  keyboardWait = setInterval(() => {
    // (Hidden or minimized by you meanwhile: you've seen it.)
    const gone = w.isDestroyed() || !w.isVisible() || (w.isMinimized() && !minimized) || (!!BrowserWindow.getFocusedWindow() && !w.isFocused());
    const over = gone || w.isFocused() || Date.now() - t0 > 15_000;
    if (!over && powerMonitor.getSystemIdleTime() < 2) return;
    clearInterval(keyboardWait!);
    keyboardWait = null;
    if (gone || w.isFocused()) return;
    if (Date.now() - t0 > 15_000) {
      // Busy elsewhere all this time: the taskbar says so, and the window stays in view.
      w.flashFrame(true);
      w.once("focus", () => w.flashFrame(false));
    } else {
      if (w.isMinimized()) w.restore();
      w.flashFrame(false);
      // (A Mac gives a window the keyboard only once its app is the active one.)
      if (isMac) app.focus({ steal: true });
      w.focus();
      // Windows can refuse a program the front while you use another: then the taskbar says so.
      setTimeout(() => {
        if (w.isDestroyed() || w.isFocused()) return;
        w.flashFrame(true);
        w.once("focus", () => w.flashFrame(false));
      }, 500);
    }
  }, 500);
}
// A window that sat behind another program stops being drawn, and brought forward without the
// keyboard it can go on showing the picture from before for a while, until a click (a finished
// reply missing: photos of the screen showed the chat as it was a minute earlier). So it is told
// to draw again, and comes forward a moment later; the usual saving is back once you're in the
// window, or it is hidden or minimized, or after half a minute.
const DRAW_FIRST_MS = 150;
let drawing: { w: BrowserWindow; timer: NodeJS.Timeout | null; done: () => void; before: boolean } | null = null;
function drawNow(w: BrowserWindow) {
  if (drawing && drawing.w !== w) drawing.done();
  if (!drawing) {
    const done = () => {
      if (drawing?.done !== done) return;
      const { w: win, timer, before } = drawing;
      drawing = null;
      if (timer) clearTimeout(timer);
      win.off("focus", done);
      win.off("hide", done);
      win.off("minimize", done);
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.setBackgroundThrottling(before);
    };
    drawing = { w, timer: null, done, before: w.webContents.getBackgroundThrottling() };
    w.once("focus", done);
    w.once("hide", done);
    w.once("minimize", done);
  }
  if (drawing.timer) clearTimeout(drawing.timer);
  drawing.timer = setTimeout(drawing.done, 30_000);
  drawing.timer.unref?.();
  // (For the log: whether Chromium had the covered page as hidden, read before it is shown again,
  // but never waited on for long: a busy page mustn't hold up the drawing.)
  const wc = w.webContents;
  const t0 = Date.now();
  const state = `window ${w.isVisible() ? "shown" : "hidden"}${w.isMinimized() ? ", minimized" : ""}`;
  const read = wc.executeJavaScript("document.visibilityState").then(
    (v) => `${v} (${state}, answered in ${Date.now() - t0} ms)`,
    () => `unknown (${state})`,
  );
  void Promise.race([read, new Promise<string>((r) => setTimeout(() => r(`unknown (${state}, no answer in 50 ms)`), 50))]).then((seen) => {
    log("app", `alert mode: the page was ${seen}`);
    // Ended meanwhile (you came into the window, it was hidden, or it's another window now): nothing to switch.
    if (wc.isDestroyed() || drawing?.w !== w) return;
    wc.setBackgroundThrottling(false);
    wc.invalidate();
  });
}
/** Back to the usual saving before a window is hidden (hidden first, Chromium would keep drawing it). */
function stopDrawing(w: BrowserWindow) {
  if (drawing?.w === w) drawing.done();
}
const RAISE_GAP_MS = 8000;
let lastRaisedId: string | null = null;
function alertChat(id: string, why: AlertWhy, again = false) {
  // Only chats you turned it on for, on this PC (composer.json never syncs).
  if (!composer.get().prefs[id]?.alert || quitting) return;
  // Come back to after a gap: only if it is still what it was (answered, or carried on, meanwhile: nothing to do).
  if (again && (why === "needs-you" ? !chat.pendingPermissions().some((p) => p.conversationId === id) : chat.isRunning(id))) return;
  const title = index.ready ? ((index.db.prepare("SELECT title FROM conversations WHERE id = ?").get(id) as { title?: string } | undefined)?.title ?? "A chat") : "A chat";
  const text = `“${title}” ${why === "finished" ? "finished" : why === "stopped" ? "stopped" : "needs you"}`;
  const w = ensureMain(false);
  const here = w.isVisible() && !w.isMinimized() && w.isFocused();
  const sinceRaised = Date.now() - lastRaisedAt;
  // In the window already (the window drops this if it is the chat on screen), or it just came
  // forward for another chat: you stay where you are, and are told. Out of the window by the
  // time that gap is over, this chat comes forward then.
  if (here || sinceRaised < RAISE_GAP_MS) {
    if (!again) w.webContents.send("event:alert", { id, raised: false, text, why });
    if (!here && !again) setTimeout(() => !w.isDestroyed() && !w.isFocused() && alertChat(id, why, true), RAISE_GAP_MS - sinceRaised + 100).unref();
    return;
  }
  lastRaisedAt = Date.now();
  lastRaisedId = id;
  log("app", `alert mode: bringing ${id.slice(0, 8)} forward (${why})`);
  const minimized = w.isMinimized();
  const wasVisible = w.isVisible();
  // (A minimized window draws again as it comes back.)
  if (!minimized) drawNow(w);
  setTimeout(
    () => {
      // (Closed in that moment: it stays closed.)
      if (w.isDestroyed() || quitting || (wasVisible && !w.isVisible())) return;
      if (!w.isVisible()) w.showInactive();
      if (!minimized) {
        w.setAlwaysOnTop(true);
        w.moveTop();
        w.setAlwaysOnTop(false);
      }
      w.webContents.send("event:alert", { id, raised: true, text, why });
      // Settings or the tray popup in use: the chat comes into view, but the keyboard stays there.
      if (!BrowserWindow.getFocusedWindow()) takeKeyboardWhenIdle(w, minimized);
    },
    minimized ? 0 : DRAW_FIRST_MS,
  );
}
const alerts = new AlertWatcher(alertChat);

function openConversation(id: string) {
  flyout?.hide();
  showMain();
  mainWin?.webContents.send("event:open-conversation", id);
}

let lastWaiting = "";
function updateTrayBadge(onlyIfChanged = false) {
  const waiting = chat.pendingPermissions();
  const key = waiting.map((p) => p.requestId).join(",");
  if (onlyIfChanged && key === lastWaiting) return;
  lastWaiting = key;
  // Notifications for requests that ended without an answer here come down too.
  pruneApprovals(new Set(waiting.map((p) => p.requestId)));
  if (!tray) return;
  tray.setImage(appIcon(trayIconFile(waiting.length > 0)));
  // A Mac's Dock icon says it too: how many are waiting.
  if (isMac) app.dock?.setBadge(waiting.length ? String(waiting.length) : "");
  tray.setToolTip(waiting.length ? `${appLabel()} · ${waiting.every((p) => p.questions) ? "Claude has a question" : "Claude needs your approval"}` : appLabel());
  broadcast("chat-pending", waiting);
}

// Requests from a second instance arriving while this one is still starting up
// are kept and replayed once the windows exist, so none makes a second window.
const secondInstances = new StartupQueue<string[]>((argv) => handleSecondInstance(argv));

function handleSecondInstance(argv: string[]) {
  // Another window's update restart: this one restarts too when nothing is going on in it
  // (no chat running, no sign-in, not the window in use); otherwise its own banner offers it.
  if (argv.includes("--restart-for-update")) {
    void checkForUpdate().then(() => {
      const inUse = !!mainWin && !mainWin.isDestroyed() && mainWin.isFocused();
      if (updateReady && !chat.workingIds().size && !signingIn() && !inUse && !firstRun?.state().busy && !firstRun?.pending()) restart({ others: false });
      else if (updateReady) log("app", `version ${updateReady} is ready; this window restarts for it when you choose`);
    });
    return;
  }
  // A start at login while this one runs already: it stays in the tray.
  if (argv.includes("--hidden")) return;
  if (askedFor(argv)) log("app", "another window brought this one forward");
  // A button on the approval notification, or simply starting the app again.
  const parsed = parseProtocolArgs(argv);
  const action = parsed && isRequestId(parsed.requestId) ? parsed : null;
  if (action?.action === "deny") {
    clearApproval(action.requestId);
    chat.respond(action.requestId, "deny");
    updateTrayBadge();
    return;
  }
  if (action?.action === "review") {
    const p = chat.pendingPermissions().find((x) => x.requestId === action.requestId);
    if (p) return openConversation(p.conversationId);
  }
  showMain();
}

app.on("second-instance", (_e, argv) => secondInstances.push(argv));
// A Mac never starts a second copy: opening the app again (Finder, Spotlight, the Dock)
// activates this one, and a conversations:// link arrives as an event, not in argv.
const startedAt = Date.now();
app.on("activate", () => {
  // (A start out of sight is activated once too, as it launches: it stays out of sight.)
  if (process.argv.includes("--hidden") && Date.now() - startedAt < 5000) return;
  secondInstances.push([]);
});
app.on("open-url", (e, url) => {
  e.preventDefault();
  secondInstances.push([url]);
});
app.on("window-all-closed", () => {
  /* the tray keeps running */
});
// (Windows shutting down says so to the windows only.)
if (process.platform === "win32") app.on("browser-window-created", (_e, w) => w.on("session-end", leaveServers));
app.on("before-quit", () => {
  // A Mac can quit the app from outside it (the Dock's Quit, logging out): it tidies up as
  // the app's own Quit does, but the workspace stays marked open, as after a Windows shutdown.
  // What runs on your servers carries on, however the app is ended.
  leaveServers();
  if (isMac && !quitting) {
    chat.closeAll();
    scheduler?.stop();
    index.stop();
  }
  quitting = true;
  cancelAllLogins();
  void cancelChatGptSignIn();
  closeWorkspaceCodexes();
  codexHub.stop();
  composer.closing = true;
  composer.flush();
});

// The forwarder an older shell runs first names its own staged copy: kept when tidying,
// and not passed on to the chats and terminals this app starts.
const forwarderStage = process.env.CONVERSATIONS_FORWARDER_STAGE || null;
delete process.env.CONVERSATIONS_FORWARDER_STAGE;

/**
 * The Start menu's shortcuts: the one Windows' taskbar takes the icon from is kept, hidden (see
 * taskbar-shortcut.ts), and the one a run from the source left is removed.
 */
function tidyShortcuts() {
  try {
    const dir = path.join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs");
    // Runs from this app's source before 0.5.82 left an "Electron" shortcut with the app's id
    // (see setAppUserModelId above): the taskbar showed the installed app with Electron's icon.
    const stray = path.join(dir, "Electron.lnk");
    if (fs.existsSync(stray) && /[\\/]conversations-app[\\/]_app[\\/]node_modules[\\/]electron[\\/]dist[\\/]electron\.exe$/i.test(shell.readShortcutLink(stray).target)) {
      fs.rmSync(stray, { force: true });
      log("app", "removed the Electron shortcut left by a run from the source");
    }
  } catch (e) {
    log("app", `could not check the Electron shortcut: ${(e as Error).message}`);
  }
  try {
    const dir = path.join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs");
    const kept = keepTaskbarShortcut({
      dir,
      exe: process.execPath,
      appId: APP_ID,
      exists: fs.existsSync,
      target: (f) => shell.readShortcutLink(f).target,
      create: (f, link) => {
        const made = shell.writeShortcutLink(f, "create", link);
        if (!made) log("app", `could not write ${f}`);
        return made;
      },
      // (attrib says what went wrong on its output, and still ends as if all went well.)
      hide: (f) =>
        execFile(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "attrib.exe"), ["+h", f], { windowsHide: true }, (e, out) => {
          if (e || out.trim()) log("app", `could not hide ${f}: ${e?.message ?? out.trim()}`);
        }),
    });
    if (kept === "added") log("app", "put back the shortcut the taskbar takes the app's icon from");
  } catch (e) {
    log("app", `could not tidy the Start menu shortcuts: ${(e as Error).message}`);
  }
}

void app.whenReady().then(async () => {
  // Claude's Agent SDK lives on this PC, not in the app's code (see chat/sdk.ts).
  const sdk = await loadSdk(app.getAppPath(), app.isPackaged ? process.resourcesPath : null);
  // Known from the start, for chats that go on by themselves.
  void bypassBlocked();
  if (sdk.ok) log("app", `Agent SDK from ${sdk.from}`);
  else log("app", `Agent SDK not found: ${sdk.err}`);
  const s = settings.load();
  nativeTheme.themeSource = s.theme;
  nativeTheme.on("updated", () => {
    for (const w of [mainWin, settingsWin]) if (w && !w.isDestroyed()) setTitleBarColors(w);
  });
  // Start at login as last chosen in any workspace's window; only a plain start (the one
  // Windows starts at login) writes Windows' entry, never another workspace's window.
  const loginChoice = sharedStartAtLogin();
  if (loginChoice !== null && loginChoice !== s.startAtLogin) settings.set({ startAtLogin: loginChoice });
  shareWithCodex(settings.get());
  startFirstRun();
  if (isStore() && startedAgainstYourWish(process.argv, settings.get().startAtLogin && !needsWelcome())) return app.exit(0);
  if (process.platform === "win32" && app.isPackaged && !isStore()) tidyShortcuts();
  // Copies merged or discarded while their folder was in use: removed now.
  void tidyCopies();
  // Automations run while the app is open (or in the tray) on their PC.
  automations.runner.start();
  settings.on("change", applySettings);
  // Not before the welcome is finished: a PC whose user didn't accept the terms doesn't start it at login.
  if (app.isPackaged && !askedFor(process.argv)) setStartAtLogin(settings.get().startAtLogin && !needsWelcome());
  if (isMac) {
    Menu.setApplicationMenu(macAppMenu({ settings: () => openSettings(), reportProblem: () => void shell.openExternal(reportProblemUrl(APP_VERSION, "Mac")), quit: () => userQuit(), quitLabel: workspaceLabel() ? `Quit ${workspaceLabel()}` : `Quit ${app.name}` }));
    // The Dock shows the icon that came with the app's code while it runs (the bundle's own,
    // from its install, is what Finder shows when it isn't running). Never in the way of starting.
    const dockIcon = appIcon("icon-mac.png");
    if (!dockIcon.isEmpty()) {
      try {
        app.dock?.setIcon(dockIcon);
      } catch (e) {
        log("app", `could not set the Dock icon: ${(e as Error).message}`);
      }
    }
  }
  // The window never needs the camera, microphone, notifications API and so on.
  electronSession.defaultSession.setPermissionRequestHandler((_wc, _permission, done) => done(false));
  electronSession.defaultSession.setPermissionCheckHandler(() => false);
  void refreshClaude();
  servers.load(protector, fs.readFileSync(path.join(HERE, "server-helper.mjs"), "utf8").replace(/\r\n/g, "\n"));
  registerIpc();
  log("app", `starting ${APP_VERSION} on ${thisMachine()}; data in ${appDataDir()}`);

  // A damaged index is rebuilt (see IndexService.start); if even that fails the
  // app still comes up, with the tray and sync, and says so in the log.
  try {
    await index.start(path.join(HERE, "index-worker.mjs"));
    index.watchLive(liveConversationIds);
  } catch (e) {
    log("index", `the index is not available: ${(e as Error).stack || e}`);
  }
  index.on("changed", (ids: string[]) => {
    // Edits GitHub now knows about no longer need the local overlay.
    overlay.settle(ids);
    broadcast("index-changed", ids);
  });
  index.on("team", teamChanged);
  setInterval(noteReplies, 5_000).unref();

  scheduler = new SyncScheduler({
    isWindowVisible: () => !!mainWin && mainWin.isVisible() && !mainWin.isMinimized(),
    devices,
    pendingUploads: (sessions) => {
      if (!index.ready) return 0;
      const rows = index.db.prepare("SELECT id, local_mtime_ms FROM conversations WHERE local_mtime_ms IS NOT NULL AND item_count >= 0").all() as { id: string; local_mtime_ms: number }[];
      // Only conversations that sync knows: older local-only files are not waiting for anything.
      return rows.filter((r) => {
        const pushed = sessions[r.id]?.pushedAt;
        return !!pushed && r.local_mtime_ms > Date.parse(pushed) + 5000;
      }).length;
    },
    onDownloaded: () => index.scan("download"),
    appVersion: APP_VERSION,
    skipIds: () => [...chat.openIds()],
    ready: () => {
      if (needsWelcome()) return false;
      releaseHold();
      return true;
    },
  });
  scheduler.on("status", (st) => broadcast("sync-status", st));
  void scheduler.start();
  // The phone link starts once sync has had a moment to bring the repository up to date.
  phoneLink = new PhoneLink({
    handlers,
    askAllow: askAllowPhone,
    shared: () => team().on && team().people.size > 1,
    someoneElses: (pc) => {
      const view = team();
      const who = view.on && view.me ? view.owners.get(pc.toLowerCase()) : null;
      return who && who !== view.me ? (view.people.get(who)?.name ?? "someone else") : null;
    },
    relayUrl: () => process.env.CONVERSATIONS_RELAY_URL || DEFAULT_RELAY_URL || null,
    onKeepAwake: () => applyKeepAwake(),
    onBattery: () => powerMonitor.onBatteryPower,
    runningChats: () =>
      [...chat.runningIds()].filter((id) => !isSecret(id)).map((id) => {
        const row = index.ready ? (index.db.prepare("SELECT title FROM conversations WHERE id = ?").get(id) as { title?: string } | undefined) : undefined;
        return row?.title ?? "A chat";
      }),
    power: (action) => powerAction(action),
    privateChats: secretIds,
    pcs: { on: () => team().active, message: (pc, body) => turns.received(pc.device, body), changed: () => turns.link(), look: () => void scheduler?.retrySoon() },
  });
  powerMonitor.on("on-ac", applyKeepAwake);
  powerMonitor.on("on-battery", applyKeepAwake);
  const startPhoneLink = (ms: number) => void setTimeout(() => (needsWelcome() ? startPhoneLink(5000) : void phoneLink?.start()), ms).unref();
  startPhoneLink(Number(process.env.CONVERSATIONS_PHONE_LINK_DELAY_MS) || 20_000);
  // A download may have brought a newly allowed (or removed) phone.
  scheduler.on("status", () => phoneLink?.refresh());
  // The model menu's list, fetched quietly once the app has settled.
  setTimeout(() => knownModels(claudeInstall().path), 20_000).unref();
  setTimeout(() => void updateTools(), 4_000).unref();
  setInterval(() => void updateTools(3 * 60 * 60_000), 60 * 60_000).unref();
  setTimeout(checkForUpdate, 15_000).unref();
  setInterval(checkForUpdate, 2 * 60_000).unref();
  // In another workspace, the first one still syncs now and then: it brings the
  // app's updates and keeps its own conversations current for /resume.
  // (Not when the first workspace is disconnected on this PC, or was never set up here.)
  const mainHere = listWorkspaces().workspaces[0];
  if (currentWorkspace().id !== "main" && !mainHere.disconnected && fs.existsSync(path.join(mainHere.syncHome, "config.json"))) {
    const keepMainCurrent = () => {
      // Open in a window of its own, it syncs itself; with other workspaces open too, one of them does it.
      const open = openNow();
      if (open.includes("main") || open.some((id) => id < currentWorkspace().id)) return;
      const child = spawn(process.execPath, [baseEngine(), "pull-all", "--json"], { env: { ...baseEnv(), ELECTRON_RUN_AS_NODE: "1" }, windowsHide: true, stdio: "ignore" });
      child.on("error", (e) => log("sync", `main workspace sync could not start: ${e.message}`));
    };
    setTimeout(keepMainCurrent, 45_000).unref();
    setInterval(keepMainCurrent, 10 * 60_000).unref();
  }
  // With more than one workspace, Open in CLI starts Claude Code through the workspace's
  // own command, which sets its folders: a Windows Terminal window another workspace
  // opened keeps that workspace's environment for its new tabs.
  if (listWorkspaces().workspaces.length > 1) {
    const launcher = launcherPath(currentWorkspace());
    if (launcher && writeLauncher(currentWorkspace())) process.env.CONVERSATIONS_CLAUDE_LAUNCHER = launcher;
  }
  setTimeout(() => void updateUsage(0), 4_000).unref();
  setTimeout(() => sweepPidFiles(), 30_000).unref();
  setInterval(() => {
    if (mainWin?.isVisible() && !mainWin.isMinimized()) void updateUsage(4 * 60_000);
  }, 5 * 60_000).unref();

  registerProtocol();
  let lastBusy = new Set<string>();
  let usageAfterReply: NodeJS.Timeout | null = null;
  chat.on("returned", (id: string, items: unknown) => broadcast("chat-returned", { conversationId: id, items }));
  chat.on("status", (st) => {
    broadcast("chat-status", st);
    alerts.note(st);
    automations.runner.onStatus(st.conversationId, st);
    // The list's Live marks follow the app's own running chats.
    const busy = chat.runningIds();
    // A reply just finished: the meters moved.
    if ([...lastBusy].some((x) => !busy.has(x))) {
      if (usageAfterReply) clearTimeout(usageAfterReply);
      usageAfterReply = setTimeout(() => void updateUsage(30_000), 4_000);
    }
    const flipped = [...busy].filter((x) => !lastBusy.has(x)).concat([...lastBusy].filter((x) => !busy.has(x)));
    lastBusy = busy;
    if (flipped.length) broadcast("index-changed", flipped);
    noteReplies();
    updateTrayBadge(true);
  });
  // Claude Code moved a chat to a new conversation (/clear): the window follows it.
  chat.on("rekeyed", (before: string, after: string) => {
    // The same chat goes on under another id: in the mode you picked.
    const mode = composer.mode(before);
    if (mode) keepMode(after, mode);
    // Private stays private: before anything of the new file can go up.
    if (isSecret(before)) void keepHiding(after);
    broadcast("index-changed", [before, after]);
    if (shownId !== before) return;
    // Opened once the index has it (Claude Code writes the new file a moment later), for up to 15 s.
    let tries = 0;
    const open = () => {
      const have = index.ready && !!index.db.prepare("SELECT 1 FROM conversations WHERE id = ?").get(after);
      if (have) {
        if (shownId === before) mainWin?.webContents.send("event:open-conversation", after);
      } else if (tries++ < 30) setTimeout(open, 500);
    };
    index.scan("rekey");
    open();
  });
  // Every conversation the app chats in (new or continued) stays visible, here and on the other PCs.
  chat.on("owned", (id: string, cwd: string) => {
    index.own(id, cwd);
    void markAppOwned(id);
  });
  // pull-all leaves conversations the app has open alone; once one closes, it is brought up to date.
  // Your servers: connected once the chats can be gone on with. What ran there meanwhile is.
  servers.on("rejoin", (r: Run, p: Program) => {
    // (Codex's and Antigravity's have nothing to go on with once they are done: the chat has it all.)
    if (!(r.engine === "claude" || p.busy || p.waiting || r.goal) || !chat.adopt(r)) servers.end(r);
  });
  servers.connectAll();
  chat.on("closed", () => scheduler?.retrySoon());
  chat.on("limit", (id: string, model: string | null, mode: string, cwd: string) => automations.runner.switchPending(id, limits.atLimit(id, model, mode, cwd)));
  chat.on("handoff-failed", (_id: string, text: string) => broadcast("toast", { text }));
  chat.on("changed", () => updateTrayBadge());
  chat.on("permission", (p) => {
    updateTrayBadge();
    const watching = !!mainWin && mainWin.isVisible() && !mainWin.isMinimized() && mainWin.isFocused();
    // (Not when alert mode has just brought this very chat forward.)
    const raisedNow = lastRaisedId === p.conversationId && Date.now() - lastRaisedAt < 2000;
    if (!watching && !raisedNow) {
      const title = (index.db.prepare("SELECT title FROM conversations WHERE id = ?").get(p.conversationId) as { title?: string } | undefined)?.title ?? "A conversation";
      // (On a Mac the notification's own Deny button answers here. If the Mac won't show
      // the notification, the Dock icon bounces once: its badge already counts what's waiting.)
      const deny = () => {
        clearApproval(p.requestId);
        chat.respond(p.requestId, "deny");
        updateTrayBadge();
      };
      notifyApproval(p, title, () => openConversation(p.conversationId), currentWorkspace().id, deny, () => isMac && app.dock?.bounce("informational"));
    }
  });

  buildTray();
  const hidden = process.argv.includes("--hidden");
  // The welcome shows even on a start out of sight: nothing else opens until it's finished.
  if (needsWelcome()) showWelcome();
  else ensureMain(!hidden);
  // Moved here from the website's version: where Windows lets you remove that one.
  if (settings.get().removeOther) {
    settings.set({ removeOther: false });
    void shell.openExternal("ms-settings:appsfeatures");
  }
  // A plain start (the Start menu, at login) also opens again the workspaces whose windows
  // were still open when the app last stopped.
  if (!askedFor(process.argv)) {
    const here = workspacesForWindow().workspaces;
    for (const id of leftOpen()) {
      const w = here.find((x) => x.id === id);
      if (id === currentWorkspace().id) continue;
      if (!w || !w.setUp || w.disconnected) {
        dropMark(id);
        continue;
      }
      log("app", `opening workspace ${id} again: its window was open when the app last stopped`);
      openWorkspaceWindow(id, hidden ? ["--hidden"] : []);
    }
  }
  void themeColors;

  // This is the primary instance (it holds the lock): record which staged copy it
  // runs from, then tidy old copies. A second instance never does either.
  const stageRoot = process.env.CONVERSATIONS_STAGE_ROOT;
  const appDist = process.env.CONVERSATIONS_APP_DIST;
  if (stageRoot && appDist) {
    try {
      writeRunningMark(stageRoot, appDist);
      const gone = cleanStages(stageRoot, appDist, undefined, forwarderStage ? [forwarderStage] : []);
      if (gone.length) log("app", `removed ${gone.length} old copy/copies of the app`);
    } catch (e) {
      log("app", `could not tidy old app copies: ${(e as Error).message}`);
    }
  }

  // Start-up is done: anything a second instance asked for in the meantime happens now.
  secondInstances.finish();
  // Back from sleep: this window's record is current again at once (it went quiet meanwhile).
  powerMonitor.on("resume", () => markingOpen && markOpen(currentWorkspace().id));
  powerMonitor.on("resume", () => servers.check());
  app.on("browser-window-focus", () => servers.check());
  // Another window may add, rename or switch workspaces: this one's menu, title and tray follow.
  fs.watchFile(registryPath(), { interval: 2000 }, () => {
    broadcast("workspaces-changed", null);
    refreshLabels();
  });
  // Back from an update restart: the other windows follow, now the new version is set up.
  if (process.argv.includes("--restart-others")) restartOthers();
});
