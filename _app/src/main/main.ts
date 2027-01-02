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
import { companyOfId } from "../shared/models";
import { limitsOf, widgetUsage } from "../shared/plan-limits";
import type { Pairing } from "../shared/guide";
import { PhoneNewsBox } from "./remote/phone-news";
import { PhoneTeller } from "./remote/phone-teller";
import { isPetWindow } from "./pet";
import { PetService } from "./pet/service";
import { PercyService } from "./percy/service";
import { allServers, type AllServers } from "./percy/all-servers";
import { claudeApps } from "./percy/claude-apps";
import type { CorePorts } from "./percy/ports";
import { browserPort, PERCY_TAB } from "./percy/browser-port";
import { Telegram } from "./percy/telegram";
import { MOST_IMAGES, type Company } from "../percy/types";
import { needsReading } from "../percy/plans";
import { isPictureId } from "./percy/pictures";
import { IMAGE_TYPES, MAX_PICKED_IMAGE_BYTES, validAttachments } from "./attachments";
import { app, BrowserWindow, clipboard, safeStorage, dialog, ipcMain, Menu, nativeImage, nativeTheme, net, Notification, powerMonitor, powerSaveBlocker, screen, session as electronSession, shell, Tray, type IpcMainInvokeEvent } from "electron";
import { quietSite, type EditField, type EditValue, type PhoneAsking } from "../shared/api";
import { readVersion, versionLabel, worthRestarting, type Version } from "../shared/versions";
import type { AppInfo, Attachment, Automation, ChatStatus, ChatTurn, ConversationDetail, ListQuery, McpServerInfo, OwnCopyState, PermissionRequest, PlanUsage, Settings, SetupToolId } from "../shared/types";
import { IndexService } from "./index/service";
import { chatForRef, storedEdits, conversationDetail, deviceSummaries, itemsPage, listConversations, markSeen, openProjects, search, sharedWithOthers, sidebarData, teamPeople, type PendingEdits, type QueryContext } from "./index/queries";
import { projectIdForCwd, readDevices, readEdits } from "./sync/repo-read";
import { NO_PROJECT, isFolderId, projectView, shownPath, type ProjectView } from "./projects";
import { registerProjects } from "./projects-ipc";
import { askClaude } from "./tidy-claude";
import { askCodex, askFirst, askGemini } from "./ask-ai";
import { AutoSort } from "./auto-sort";
import { SharedProjects, idsToShare, projectsHere } from "./shared-projects";
import { SyncScheduler } from "./sync/scheduler";
import { changeTeam, checkTeamChange, copyTranscript, forgetPrivate, forgetTeam, privateIds, team, teamAt } from "./team";
import { Turns, type OtherTurn } from "./turns";
import { detectEngineVersion, runEngine, runEngineAlone, runEngineSerial } from "./sync/engine-bridge";
import { readPrivate } from "./sync/team-read";
import { keepTaskbarShortcut } from "./taskbar-shortcut";
import { isStore } from "../shared/dirs";
import { startedAgainstYourWish } from "./store";
import { FirstRun } from "./first-run";
import { guideFact, lookAtLink, setupGitHub, startGuide } from "./setup/guide-ipc";
import { companies, standInCompanies } from "./setup/companies";
import { MadeNote } from "./setup/guide";
import { browserFolderLook } from "./browser/look";
import { clockOff } from "./browser/clock";
import { earlierChats } from "./first-run/earlier";
import { bringBack, LEFT_OUT, readLeftOut } from "./left-out";
import { claudeSize, codexSize } from "./upload-size";
import { folderKey, type LeaveOut, type UploadSize } from "../shared/upload-size";
import { ensureParts, partsHere } from "./first-run/parts";
import { findTool, installTool, TOOLS, useStandIn } from "./first-run/tools";
import { startRest } from "./setup/rest/host";
import { startFollow } from "./follow/app";
import { followLocation, type Follow } from "./follow";
import { personalShelf } from "./setup/shelf-instance";
import { isOtherSource } from "../shared/chat-import";
import { locations } from "./chat-import/reader";
import type { Preview } from "./chat-import/sources";
import { allowedClaudeChats, claudeChats, claudeProjects, codexChats, codexSessions, importChats, claudeImportIds, importPlan, rankedChatFolders, sameFolder } from "./import-chats";
import { mainRemote } from "./workspace";
import { sanitizeSettingsPatch, settings } from "./settings";
import { composerMode } from "../shared/chat-mode";
import { appDataDir, appRepoDir, engineScriptPath, projectsDir, readSyncConfig, repoDir, syncDir, thisMachine } from "./paths";
import { claudeDefaultModel, claudeInstall, hasWindowsTerminal, refreshClaude } from "./claude";
import { agyAccount, agyInstall, agyUsage, knownAgyUsage } from "./antigravity/locate";
import { agyEngine } from "./agents/agy-agent";
import { agySignOut, cancelAgySignIn, installAgy, startAgySignIn, updateAgy } from "./antigravity/account";
import { createFlyout, createMainWindow, createSettingsWindow, createWelcomeWindow, placeFlyout, setBrowserCaption, setTitleBarColors, themeColors, type WindowFiles } from "./windows";
import { chooseFolder, isGenericFolder, launchInTerminal, newChatInCli, pullConversation } from "./cli";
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
import { cwdMatchesFolder, encodeCwd, folderForTranscript } from "./resume-folder";
import { PHONE_PAGE } from "../shared/phone-app";
import { bringMade, bringTranscript, isWaiting, waitingFolder, waitingFor, waitingRoot } from "./follow/waiting";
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
import { cancelChatGptSignIn, cancelWorkspaceChatGptSignIn, closeWorkspaceCodexes, workspaceSignInWaiting, chatGptSignOut, codexAccount, codexUsage, installCodex, knownCodexUsage, startChatGptSignIn, startWorkspaceChatGptSignIn, toCodexUsage, workspaceCodexAccount } from "./codex/account";
import { forgetCodexModels, isCodexModel } from "./codex/models";
import { codexSharing } from "./codex/session";
import { sharedServers } from "./codex/mcp";
import { cannotCopy, checkMerge, copyChanges, copyFileDiff, copyFor, createCopy, discardCopy, mergeCopy, openCopy, readCopies, removeCopy, saveCopy, tidyCopies, type OwnCopy } from "./chat/own-copy";
import { cutOff, LimitSwitcher, unfinishedNote } from "./chat/limit-switch";
import { BrowserPane, isWebUrl } from "./browser/pane";
import { startToolServer } from "./browser/tools";
import { browserHooks, ownerOf, registerChat, setBrowserPreferences, setToolServer } from "./browser/owners";
import { isProtectedBrowserPage, readBrowserPreferences, updateBrowserPreferences } from "./browser/preferences";
import { Vault, type Protector } from "./browser/vault";
import { helloSign } from "./browser/hello";
import { PasswordSync } from "./browser/vault-sync";
import { confirmedLogins, previewExport, unchangedExport, originOf } from "./browser/import";
import { GOOGLE_ADD_URL, googleAccounts, googleSignOut } from "./browser/google";
import { keyNameAllowed, parseEnvFile, setChatKeys } from "./chat-keys";
import { McpHub } from "./mcp-hub/hub";
import { currentHub, hubbedFor, setHub } from "./mcp-hub";
import type { GuideCompany } from "../shared/guide";
import type { Hub as AppsHub } from "./percy/apps";
import { Logos, programs } from "./connections/around";
import { Catalogue, KNOWN } from "./connections/catalogue";
import { chatGptApps, type CodexSide } from "./connections/chatgpt-apps";
import { Asks } from "./connections/asks";
import { Connections } from "./connections/service";
import { ConnectionStore, type SharedSecrets } from "./connections/store";
import { expectedCallback, isExpectedCallback, openCallback } from "./chat/finish-signin";
import { AutomationRunner } from "./automations/runner";
import { SharedAutomations } from "./automations/shared";
import { lastReplyLine } from "./automations/last-reply";
import { isSchedule } from "../shared/schedule";
import { authStatus, cancelAllLogins, cancelLogin, loginEnded, logout, signingIn, startLogin, submitLoginCode } from "./auth";
import { isMac, macAppMenu, macGitHubSignIn, setStartAtLogin, trayIconFile } from "./mac";
import { keepPointer } from "./pointer";
import { useLoginShellPath } from "../shared/login-path";
import { reportProblemUrl } from "../shared/links";
import { PC } from "./words";
import { DEFAULT_RELAY_URL, PhoneLink, writeDevices } from "./remote/phone-link";

// A Mac app started from the Finder has only the system's folders on PATH (the installed
// app's shell has done this already; development and tests start here). In the background.
void useLoginShellPath(path.join(appDataDir(), "login-path.json"));

// A programming mistake must never take the tray agent (and sync) down with it.
// Logged, never shown as a dialog: the window shows nothing and the app carries on.
process.on("uncaughtException", (e) => log("app", `uncaught exception: ${(e as Error)?.stack || e}`));
process.on("unhandledRejection", (e) => log("app", `unhandled rejection: ${(e as Error)?.stack || e}`));

keepPointer(app.commandLine);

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
// (A test's pretend PC has a home folder of its own; Windows would still name the real one.)
if (!app.isPackaged && process.env.PIGEON_TEST_GITHUB)
  for (const [name, at] of [["home", ""], ["documents", "Documents"], ["desktop", "Desktop"], ["downloads", "Downloads"]] as const) app.setPath(name, path.join(os.homedir(), at));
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
  const settled = settledAt.get(id);
  if (settled && fs.existsSync(settled)) return settled;
  // Its own copy was merged or discarded: the transcript moved to the project's folder (before the index saw it).
  const c = copyFor(id);
  const moved = c ? path.join(projectsDir(), encodeCwd(c.repo), `${id}.jsonl`) : null;
  return moved && fs.existsSync(moved) ? moved : p;
}

/** Every folder a chat on this PC ran in. */
const chatFolders = () => (index.ready ? (index.db.prepare("SELECT DISTINCT cwd FROM conversations WHERE cwd IS NOT NULL AND local_path IS NOT NULL").all() as { cwd: string }[]).map((r) => r.cwd).filter((f) => !isWaiting(waitingDir(), f)) : []);

/** Where chats work while their project's files are still on another PC (Figma F1). */
const waitingDir = () => waitingRoot(currentWorkspace().dataDir);
/** Chats that went on in the project's own folder since: where their transcripts are now (the index hears a moment later). */
const settledAt = new Map<string, string>();
/** Chats that haven't been told yet that the files are here. */
const toldFile = () => path.join(waitingDir(), "arrived.json");
function arrivedChats(change?: (m: Record<string, true>) => void): Record<string, true> {
  let m: Record<string, true> = {};
  try {
    m = JSON.parse(fs.readFileSync(toldFile(), "utf8")) ?? {};
  } catch {}
  if (change) {
    change(m);
    fs.mkdirSync(waitingDir(), { recursive: true });
    fs.writeFileSync(toldFile(), JSON.stringify(m));
  }
  return m;
}
const settling = new Map<string, Promise<void>>();
const settleAgain = new Map<string, NodeJS.Timeout>();
/** The other PC of each project, as last worked out ("*": all their names). */
const theirPcs = new Map<string, { at: number; pc: string | null }>();
const someoneElsesPc = (pc: string) => {
  const view = team();
  const who = view.on && view.me ? view.owners.get(pc.toLowerCase()) : null;
  return !!who && who !== view.me;
};
const otherPcs = new Map<string, { at: number; pc: string | null; names?: string[] }>();
/**
 * The project's folder is here: its chats that worked in its empty stand-in go on in the folder
 * itself, and what was made meanwhile goes with them. One that is answering now follows when it's done.
 */
function settleWaiting(projectId: string): Promise<void> {
  const root = waitingDir();
  const own = waitingFor(root, projectId);
  if (!fs.existsSync(own)) return Promise.resolve();
  const was = settling.get(projectId);
  if (was) return was;
  clearTimeout(settleAgain.get(projectId));
  const again = () => void settleAgain.set(projectId, setTimeout(() => void settleWaiting(projectId), 60_000).unref());
  const run = (async () => {
    const folder = folders()[projectId];
    if (!folder || !fs.existsSync(folder) || isWaiting(root, folder)) return;
    let left = false;
    for (const name of fs.readdirSync(own)) {
      const from = path.join(own, name);
      const kept = path.join(projectsDir(), encodeCwd(from));
      if (chat.draftsIn(from).length) left = true;
      const ids = fs.existsSync(kept) ? fs.readdirSync(kept).filter((f) => f.endsWith(".jsonl")).map((f) => f.slice(0, -".jsonl".length)).filter(isUuid) : [];
      for (const id of ids) {
        // (Its agents may still be at work after it answered: they would be cut off.)
        if (chat.isRunning(id) || chat.agentsRunning(id) || copySending.has(id)) {
          left = true;
          continue;
        }
        await chat.release(id, { onlyIdle: true });
        try {
          if (bringTranscript(root, id, kept, path.join(projectsDir(), encodeCwd(folder))).aside) log("projects", `${id.slice(0, 8)} went on in two places: the older one is in ${path.join(root, "aside")}`);
        } catch (e) {
          // (It couldn't be moved just now: what it made stays with it until it can.)
          log("projects", `moving ${id.slice(0, 8)} to its project: ${(e as Error).message}`);
          left = true;
          continue;
        }
        const now = path.join(projectsDir(), encodeCwd(folder), `${id}.jsonl`);
        if (!fs.existsSync(now)) continue;
        settledAt.set(id, now);
        arrivedChats((m) => (m[id] = true));
      }
    }
    if (left) return again();
    const n = bringMade(root, projectId, folder);
    if (n) log("projects", `${n} files made while waiting are in the project now`);
    index.scan("project");
  })()
    .catch((e: Error) => {
      log("projects", `moving chats to their project: ${e.message}`);
      again();
    })
    .finally(() => settling.delete(projectId));
  settling.set(projectId, run);
  return run;
}
/** Every project whose folder has come. */
const settleAll = () => {
  if (fs.existsSync(waitingDir())) for (const [id, f] of Object.entries(folders())) if (fs.existsSync(waitingFor(waitingDir(), id)) && fs.existsSync(f)) void settleWaiting(id);
};
/** A folder to go on in without the project's files (null: they aren't on another PC, so you're asked where the project is). */
function standIn(projectId: string, label: string): string | null {
  if (!follow || projectId === NO_PROJECT || folders()[projectId] || servers.projects()[projectId] || !devices().some((d) => !d.isThisPc)) return null;
  return waitingFolder(waitingDir(), projectId, label);
}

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
    // (A stand-in it worked in before its project's files came isn't its folder any more.)
    const at = cwd && isWaiting(waitingDir(), cwd) ? localTranscript(id) : null;
    if (at && !cwdMatchesFolder(cwd!, path.basename(path.dirname(at)))) return null;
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
/** Percy doesn't get to see it: private, or hidden from him by you. */
const notForPercy = (id: string) => isSecret(id) || !!percy?.hidden(id);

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
  if (!projectsSeen || projectsSeen.settings !== s || Date.now() - projectsSeen.at > 5000) {
    // (From this PC's own settings only its servers' folders: the rest is the workspace's. In a
    // team's, also those it isn't told of: see idsToShare.)
    const there = servers.projects();
    const records = sharedProjects.records();
    const local = (id: string) => !!there[id] || (team().on && !records.has(id));
    const names = Object.fromEntries(Object.entries(s.projectNames).filter(([id]) => local(id)));
    projectsSeen = { at: Date.now(), settings: s, view: projectView({ added: s.projects.filter(local), names, folders: folders(), generic: isGenericFolder, servers: there, records }) };
    if (follow) projectsSeen.view.saved = follow.saved();
  }
  return projectsSeen.view;
};
/** The projects that are the same on every PC (shared-projects.ts), with what isn't on GitHub yet. */
const sharedProjects = new SharedProjects({
  file: path.join(appDataDir(), "project-edits.json"),
  overlay,
  db: () => (index.ready ? index.db : null),
  team,
  open: () => (index.ready ? openProjects(index.db, ctx(true), isSecret) : null),
  engineVersion: detectEngineVersion,
  run: async (file) => {
    const r = await runEngineSerial<{ ok: boolean; code?: string; err?: string; queued?: boolean }>(["edit", "--json", "--ops-file", file]);
    if (r.json?.code === "team-now") teamChanged();
    return { ok: r.ok, code: r.json?.code, err: r.json?.err ?? r.stderr.split("\n")[0], queued: r.json?.queued };
  },
  changed: () => projectsChanged(),
  saved: (ops, queued) => {
    const chats = ops.filter((o) => o.field === "project").length;
    scheduler?.noteEdit(chats ? `Moved ${chats === 1 ? "a conversation" : `${chats} conversations`} to a project` : "Changed a project", queued);
    index.scan("edit");
  },
  log: (m) => log("projects", m),
});
function projectsChanged() {
  projectsSeen = null;
  broadcast("index-changed", []);
}
const sidebarProjects = (forPhone = false) => (index.ready ? sidebarData(index.db, ctx(forPhone), [], folders()).projects : []);
/** For the rest of the app: every project as the workspace has it, and changing one. */
export const projectRecords = () => [...sharedProjects.records().values()];
export const saveProject = sharedProjects.saveProject.bind(sharedProjects);
/**
 * Writes down in the workspace the projects this PC has that aren't there yet: once its own list
 * and names from before, and from then on what appears here. Only what is missing, never over what's there.
 */
let filledAt = 0;
/** The folders known here at that time: a new one is written down at once, not in ten minutes (a PC you set up meanwhile would be told there are no projects). */
let filledFor = "";
function shareProjects() {
  if (!index.ready || needsWelcome()) return;
  const here = Object.keys(folders()).sort().join("\n");
  if (here === filledFor && Date.now() - filledAt < 10 * 60_000) return;
  const { on, me } = team();
  // (In a team's workspace a project is someone's: whose this PC is comes first.)
  if (on && !me) return;
  filledAt = Date.now();
  filledFor = here;
  const s = settings.get();
  const own: Pick<Settings, "projects" | "projectNames"> = sharedProjects.movedOver ? { projects: [], projectNames: {} } : s;
  const at = folders();
  // (A project only a private chat is in is nobody else's business.)
  const ids = idsToShare({ added: own.projects, named: Object.keys(own.projectNames) }, sidebarProjects(true), on, sidebarProjects());
  sharedProjects.fill(projectsHere({ ids, names: own.projectNames, labels: projects().labels, folders: at, servers: servers.projects(), home: app.getPath("home"), generic: isGenericFolder }));
  // (A team's: not all of it was. The list stays to be moved, should it be only yours again.)
  if (!sharedProjects.movedOver && !on) sharedProjects.setMovedOver();
}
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
let inferred: { at: number; chats: number; map: Record<string, string>; chatOnly: Set<string> } | null = null;
function inferredFolders(): Record<string, string> {
  // (A chat that has just come may be the first in its folder: a project isn't "somewhere else" for a minute.)
  const chats = index.ready ? (index.db.prepare("SELECT COUNT(*) AS n FROM conversations WHERE item_count >= 0 AND cwd IS NOT NULL AND local_path IS NOT NULL").get() as { n: number }).n : -1;
  if (inferred && inferred.chats === chats && Date.now() - inferred.at < 60_000) return inferred.map;
  const map: Record<string, string> = {};
  const chatOnly = new Set<string>();
  if (index.ready) {
    for (const r of rankedChatFolders(index.db, workspaceFolders(currentWorkspace().id).syncHome)) {
      if (map[r.p] || isWaiting(waitingDir(), r.cwd)) continue;
      try {
        if (fs.statSync(r.cwd).isDirectory()) {
          map[r.p] = r.cwd;
          if (r.chatOnly) chatOnly.add(r.p);
        }
      } catch {}
    }
  }
  inferred = { at: Date.now(), chats, map, chatOnly };
  return map;
}

/** Unsent messages and per-chat choices, kept for the window. */
const composer = new ComposerStore();

/** The conversation the window last opened: kept current even while another program writes it. */
let shownId: string | null = null;
/** The chat open in the main window now (null: a new one): `shownId` is also set by the tray's list and the phone. */
let openInWindow: string | null = null;

/** Conversations being written right now: in a Claude Code process on this PC (a terminal, this app, any SDK run), or on screen. */
function liveConversationIds(): string[] {
  const ids = new Set<string>();
  const domain = thisPidDomain();
  for (const e of readRegistry() ?? []) if (!e.pidDomain || e.pidDomain === domain) ids.add(e.sessionId);
  for (const id of chat.openIds?.() ?? []) ids.add(id);
  if (shownId) ids.add(shownId);
  return [...ids];
}

/** ChatGPT's usage, as last heard (for the phone's widget). */
let chatgptUsage: PlanUsage | null = null;
function broadcast(event: string, payload: unknown) {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed() && !isPetWindow(w)) w.webContents.send(`event:${event}`, payload);
  phoneLink?.broadcast(event, payload);
  guide?.heard(event, payload);
  if (event === "usage" || event === "codex-usage") {
    if (event === "codex-usage") chatgptUsage = payload as PlanUsage | null;
    phoneNews?.usage(widgetUsage([limitsOf("Anthropic", lastUsage()), limitsOf("OpenAI", chatgptUsage), limitsOf("Google", knownAgyUsage())]));
  }
  if (event === "pairing") phoneTeller?.pairing(payload as Pairing);
  pet?.event(event, payload);
}
/** For this PC's own windows, and your phones (not the pigeon, which is told apart). */
function tellWindows(event: string, payload: unknown) {
  phoneLink?.broadcast(event, payload);
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed() && !isPetWindow(w)) w.webContents.send(`event:${event}`, payload);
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
/** Puts new chats in the project they're about (auto-sort.ts); null until the window's calls are registered. */
let autoSort: AutoSort | null = null;
/** The list was read once since the start: what isn't in it is new. */
let listRead = false;
/** One question to the AI that's here (ask-ai.ts): sorting and tidying up projects. */
const askAi = (system: string, prompt: string) => {
  const dir = path.join(appDataDir(), "ask");
  const all: Parameters<typeof askFirst>[0] = [
    ["Anthropic", (s, p) => askClaude(claudeInstall().path ?? null, s, p)],
    ["OpenAI", (s, p) => askCodex(dir, s, p)],
    ["Google", (s, p) => askGemini(dir, s, p)],
  ];
  // (While developing and in tests only those named: nothing uses a real plan by itself.)
  const named = app.isPackaged ? null : (process.env.CONVERSATIONS_TEST_ASK ?? "").split(",");
  return askFirst(
    named ? all.filter(([c]) => named.includes(c)) : all,
    system,
    prompt,
    () => settings.get().switchOnLimit,
  );
};
const switchesOnLimit = (id: string | null) => (id ? automations.forChat(id)?.switchOnLimit : undefined) ?? settings.get().switchOnLimit;
const companySignedIn = async (company: "Anthropic" | "OpenAI" | "Google") => (company === "OpenAI" ? (await codexAccount()).signedIn : company === "Google" ? (await agyAccount()).signedIn : true);
const toolOf = (company: "Anthropic" | "OpenAI" | "Google") => (company === "OpenAI" ? "codex" : company === "Google" ? "agy" : "claude") as "claude" | "codex" | "agy";
/** The same where a chat works: on its server, or here. */
const signedInAt = async (company: "Anthropic" | "OpenAI" | "Google", there: RemoteFolder | null | undefined) => (there ? !!(await there.server.signedIn())?.[toolOf(company)]?.in : companySignedIn(company));
const limitResetAt = async (company: "Anthropic" | "OpenAI" | "Google", id: string) => (remoteOf(id) ? null : nearestReset(company === "OpenAI" ? await codexUsage(true) : company === "Google" ? await agyUsage(true) : lastUsage()));
/** A chat stopped at its plan's usage limit: carry on with the other company (chat/limit-switch.ts). */
const limits = new LimitSwitcher({
  enabled: switchesOnLimit,
  // And when every plan is at its limit, carrying on by itself at the first reset (not for automations' runs).
  resumeEnabled: (id) => !automations.forChat(id) && settings.get().carryOnAtReset,
  models: () => chat.models(),
  signedIn: (company, id) => signedInAt(company, remoteOf(id)),
  // (A server's sign-in may be another account's: when that one has room again isn't known here.)
  resetAt: (company, id) => limitResetAt(company, id),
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
    browserPane = new BrowserPane(() => (mainWin && !mainWin.isDestroyed() ? mainWin : null), workspace.id, () => readBrowserPreferences(workspace.dataDir), () => vaultFor(workspace.dataDir), path.join(DIST, "preload", "page.cjs"));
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
  passwordSync = new PasswordSync(() => vaultFor(currentWorkspace().dataDir), () => readBrowserPreferences(currentWorkspace().dataDir).helloFirst, () => thisMachine(), () => currentWorkspace().dataDir, {
    look: browserFolderLook(() => repoDir()),
    clock: () => clockOff({ url: testGitHub()?.api }),
    person: () => (team().on && team().me && team().people.get(team().me!)?.name) || null,
  });
  // Another PC asks for this workspace's passwords: its card is in the window (features/setup/PairingCard), and a notification says so when that isn't in sight.
  passwordSync.on("request", (q: { name: string }) => !(mainWin && !mainWin.isDestroyed() && mainWin.isVisible() && !mainWin.isMinimized()) && notifyRun(`${q.name} wants your passwords and keys`, "Is that you, setting it up? Open Pigeon to answer.", null));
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
  // Another workspace's own window keeps the sign-ins chats may use without asking in its memory:
  // those are changed there only, so what you take away is gone at once.
  const otherWindow = (id: string) => id !== currentWorkspace().id;
  const openFirst = (name: string) => `Chats may sign in without asking there. Open ${name} in Pigeon first, then change this in its Settings.`;
  /** (A file that can't be read has none, and can still be started again.) */
  const quietOnes = (vault: Vault): string[] => {
    try {
      return vault.list().logins.filter((l) => l.quiet).map((l) => l.id);
    } catch {
      return [];
    }
  };
  ipcMain.handle("browser:resetPasswords", (event, id: unknown) => {
    const workspace = settingsWorkspace(event, id);
    const vault = vaultFor(workspace.dataDir);
    if (otherWindow(workspace.id) && quietOnes(vault).length) throw new Error(openFirst(workspace.name));
    vault.reset();
    return true;
  });
  // Typed in by you (H8), or changed (H9: no password: the one that is there stays).
  ipcMain.handle("browser:savePassword", async (event, id: unknown, input: unknown) => {
    const workspace = settingsWorkspace(event, id);
    const o = (input && typeof input === "object" ? input : {}) as { id?: unknown; website?: unknown; username?: unknown; password?: unknown };
    const typed = typeof o.website === "string" ? o.website.trim().slice(0, 2000) : "";
    const origin = originOf(/^https?:\/\//i.test(typed) ? typed : `https://${typed}`);
    if (!typed || !origin) throw new Error("That isn't a website's address.");
    const username = typeof o.username === "string" ? o.username.trim().slice(0, 500) : "";
    const password = typeof o.password === "string" ? o.password.slice(0, 5000) : "";
    const vault = vaultFor(workspace.dataDir);
    const quiet = quietOnes(vault);
    const same = (l: { id: string; origin: string; username: string }) => (typeof o.id === "string" ? l.id === o.id : l.origin === origin && l.username === username);
    if (otherWindow(workspace.id) && vault.list().logins.some((l) => same(l) && quiet.includes(l.id))) throw new Error(openFirst(workspace.name));
    if (typeof o.id === "string") vault.edit(o.id.slice(0, 64), { origin, username, password: password || null });
    else if (!password) throw new Error("Type the password.");
    else await vault.add(origin, username, password, readBrowserPreferences(workspace.dataDir).helloFirst);
    if (workspace.id === currentWorkspace().id) passwordSync?.schedule();
    // (It was on, and what changed turned it off.)
    const left = quietOnes(vault);
    return { asksAgain: quiet.some((x) => !left.includes(x)) };
  });
  // Chats sign in with it without asking (only you, only here in Settings; turning it on asks Windows Hello).
  ipcMain.handle("browser:quietSignIn", async (event, id: unknown, loginId: unknown, on: unknown) => {
    const workspace = settingsWorkspace(event, id);
    // (Only this window's: another workspace's own window keeps what is open in its memory.)
    if (workspace.id !== currentWorkspace().id) throw new Error(`Open ${workspace.name} in Pigeon first, then change this in its Settings.`);
    const vault = vaultFor(workspace.dataDir);
    const login = typeof loginId === "string" && typeof on === "boolean" ? vault.list().logins.find((l) => l.id === loginId) : undefined;
    if (!login) throw new Error("That password isn't saved any more.");
    if (on && (isProtectedBrowserPage(login.origin) || !quietSite(login.origin))) throw new Error("Chats can't sign in to this site without asking.");
    await vault.setQuiet(login.id, on === true, `Let chats sign in to ${new URL(login.origin).host} without asking`);
    return true;
  });
  // PCs & phones: this window's own workspace only, and only from Settings.
  const deviceState = async () => {
    const r = await runEngineSerial<{ ok?: boolean; slug?: string; removed?: { by: string | null; at: string | null } | null; devices?: { slug: string; name: string; pcId: string | null; lastSeenAt: string | null; person: string | null }[] }>(["devices", "--json"], { timeoutMs: 60_000 });
    return r.json?.ok ? { slug: r.json.slug ?? "", removed: r.json.removed ?? null, devices: r.json.devices ?? [] } : null;
  };
  const here = (event: IpcMainInvokeEvent, id: unknown) => settingsWorkspace(event, id).id === currentWorkspace().id;
  ipcMain.handle("devices:list", async (event, id: unknown) => {
    if (!here(event, id)) return { elsewhere: true, removed: null, pcs: [], phones: [] };
    const d = await deviceState();
    const pass = passwordSync?.status();
    const owners = team();
    return {
      elsewhere: false,
      removed: d?.removed ?? null,
      pcs: (d?.devices ?? [])
        .map((x) => ({ slug: x.slug, name: x.name, here: x.slug === d?.slug, lastSeenAt: x.lastSeenAt, added: pass?.added?.[x.name] ?? null, passwords: x.slug === d?.slug ? !!pass?.joined : !!pass?.pcs.includes(x.name), person: x.person && x.person !== owners.me ? (owners.people.get(x.person)?.name ?? null) : null }))
        .sort((a, b) => Number(b.here) - Number(a.here) || (b.lastSeenAt ?? "").localeCompare(a.lastSeenAt ?? "")),
      phones: phoneLink?.current().phones ?? [],
    };
  });
  ipcMain.handle("devices:removePc", async (event, id: unknown, slug: unknown) => {
    if (!here(event, id)) return { ok: false, err: "Open this workspace's own window to remove one of its PCs." };
    const d = await deviceState();
    const pc = d?.devices.find((x) => x.slug === slug);
    if (!d || d.removed) return { ok: false, err: "The PCs couldn't be read just now." };
    if (!pc) return { ok: true };
    if (pc.slug === d.slug) return { ok: false, err: `This is the ${PC} you're on.` };
    if (!pc.pcId) return { ok: false, err: `${pc.name} has an older version of Pigeon. Update it there first, then remove it.` };
    try {
      // Its passwords first: once it knows it's off, it only reads this and stops.
      await passwordSync?.drop(pc.name);
    } catch (e) {
      return { ok: false, err: (e as Error).message };
    }
    const r = await writeDevices([{ path: `removed/${pc.slug}.json`, value: { pcId: pc.pcId, name: pc.name, by: d.devices.find((x) => x.slug === d.slug)?.name ?? null, at: new Date().toISOString() } }, { path: `keys/${pc.slug}.json`, value: null }, { path: `${pc.slug}.json`, value: null }], `Devices: removed ${pc.name}`);
    if (r.ok) log("app", `${pc.name} was taken off the workspace`);
    return r;
  });
  ipcMain.handle("devices:rejoin", async (event, id: unknown) => {
    if (!here(event, id)) return { ok: false, err: "Open this workspace's own window first." };
    const r = await runEngineSerial<{ ok?: boolean; err?: string }>(["rejoin", "--json"], { timeoutMs: 2 * 60_000 });
    if (r.json?.ok) (void passwordSync?.sync(true), scheduler?.retrySoon());
    return r.json?.ok ? { ok: true } : { ok: false, err: r.json?.err ?? "Can't reach this workspace's repository right now." };
  });
  ipcMain.handle("devices:removePhone", async (event, id: unknown, phone: unknown) => {
    if (!here(event, id) || typeof phone !== "string") return { ok: false, err: "Open this workspace's own window first." };
    return (await phoneLink?.removePhone(phone)) ?? { ok: false, err: "The phones couldn't be reached just now." };
  });
  ipcMain.handle("browser:forgetPassword", (event, id: unknown, loginId: unknown) => {
    const workspace = settingsWorkspace(event, id);
    const vault = vaultFor(workspace.dataDir);
    if (otherWindow(workspace.id) && quietOnes(vault).includes(String(loginId))) throw new Error(openFirst(workspace.name));
    const removed = typeof loginId === "string" && loginId.length <= 64 && vault.remove(loginId);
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
    await s.approve(pcId, code);
    if (s === passwordSync) shareRest?.();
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
  browserHandle("browser:focus", (scope) => {
    if (typeof scope !== "string" || scope.length > 32768 ||
        !(scope === "home" || scope === PERCY_TAB || scope.startsWith("new:") || isUuid(scope))) throw new Error(BAD_ID);
    return browser().focus(scope);
  });
  browserHandle("browser:adopt", (draft, id) => {
    if (typeof draft === "string" && draft.startsWith("new:") && isUuid(id)) browserPane?.adopt(draft, id);
  });
  browserHandle("browser:open", (url: unknown) => typeof url === "string" && url.length <= 8000 && isWebUrl(url) && browser().open(url) != null);
  browserHandle("browser:navigate", (typed: unknown) => typeof typed === "string" && typed.length <= 8000 && browser().navigate(typed));
  browserHandle("browser:back", () => browser().back());
  browserHandle("browser:forward", () => browser().forward());
  browserHandle("browser:reload", () => browser().reload());
  browserHandle("browser:select", (id: unknown) => (typeof id === "number" ? browser().select(id) : undefined));
  browserHandle("browser:close", (id: unknown) => (typeof id === "number" && browser().belongs(id) ? browser().close(id) : undefined));
  browserHandle("browser:chooseLogin", async (id: unknown, key: unknown, index: unknown) => {
    if (typeof id !== "number" || typeof key !== "string" || !(index === null || (typeof index === "number" && Number.isInteger(index)))) return { ok: false, err: "Invalid choice." };
    if (!browser().belongs(id)) return { ok: false, err: "This tab is in another chat." };
    return browser().chooseLogin(id, key, index);
  });
  browserHandle("browser:answerSave", async (id: unknown, answer: unknown) => {
    if (typeof id !== "number" || (answer !== "save" && answer !== "never" && answer !== "dismiss")) return { ok: false, err: "Invalid answer." };
    if (!browser().belongs(id)) return { ok: false, err: "This tab is in another chat." };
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
    // (Percy's own tab: it closes, and with it whatever he was doing there.)
    else if (tab?.agent?.name) browserPane?.closeOwn(PERCY_TAB);
  });
  browserHooks.released = (key) => browserPane?.releaseKey(key);
  browserHooks.identified = (key, id) => browserPane?.adopt("starting:" + key, id);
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
    phoneApp: phonePage()
      ? (id) => {
          if (!id) return { text: "This chat can't show a button yet. Tell the user it's under Devices in the sidebar: Get the phone app.", isError: true };
          broadcast("get-phone-app", { chat: id });
          return { text: "The user now sees a button in this chat that opens a code to scan. Say in one short sentence that they can get the app with it, and end your turn. Don't explain the steps.", isError: false };
        }
      : null,
    connect: async (id, by, app) => (id && remoteOf(id) ? { text: "This chat works on a server, and the user’s apps are only used on their own PC. Say so in a few words.", isError: true } : appAsks.ask(id, app, by)),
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
        const asked = new Map<string, { title: string; why?: string; body: string }[]>();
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
                asked.set(conversationId, [...(asked.get(conversationId) ?? []), { title, why, body }]);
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
          testBrowserTrim: () => browser().trim(Date.now() + 3600000),
          testPercyWeb: browserPort({ pane: browser, existing: () => browserPane, preferences: () => readBrowserPreferences(currentWorkspace().dataDir) }, 1800),
          testBrowserScope: (scope: string) => browser().focus(scope),
          testBrowserState: (scope: string) => browser().stateFor(scope),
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
  ipcMain.on("browser:bounds", (e, b: unknown, scope: unknown) => {
    if (!mainWin || e.sender !== mainWin.webContents || e.senderFrame !== mainWin.webContents.mainFrame || scope !== browserPane?.scope) return;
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
  if (a.ownCopy && remoteFor(cwd)) return { ok: false, err: "Chats on a server work in the folder itself. Turn off “Its own copy” for this automation." };
  return startOwn(cwd, a.ownCopy ? a.name : null, {
    text: a.prompt,
    model: a.model,
    permissionMode: isStartingMode(a.permissionMode) ? a.permissionMode : "default",
    context: `[Pigeon app: this is a scheduled run of the automation "${a.name}". Nobody may be watching, so don't ask questions you could settle yourself; anything that needs permission waits for the user.]`,
  });
}

/** A new chat nobody typed: in a folder, or (`copyName`) in its own copy of the project there. */
async function startOwn(folder: string, copyName: string | null, a: { text: string; model: string; permissionMode: PermissionMode; context: string }): Promise<{ ok: boolean; conversationId?: string; chat?: string; err?: string }> {
  let cwd = folder;
  let copy: OwnCopy | null = null;
  if (copyName && remoteFor(cwd)) return { ok: false, err: "Chats on a server work in the folder itself, without a copy of their own." };
  if (copyName) {
    try {
      copy = await createCopy(cwd, copyName);
      cwd = copy.path;
    } catch (e) {
      return { ok: false, err: (e as Error).message };
    }
  }
  const context = copy ? `${a.context} [You are working in your own copy of the project (branch ${copy.branch}); don't merge it.]` : a.context;
  const r = await chat.send({ id: null, text: a.text, cwd, model: a.model, permissionMode: a.permissionMode, effort: null, context });
  if (copy) {
    if (r.ok && r.conversationId) {
      saveCopy(r.conversationId, copy);
      broadcast("copy-changed", r.conversationId);
    } else await removeCopy(copy, "delete").catch(() => {});
  }
  return { ...r, ...(r.conversationId ? { chat: r.conversationId } : {}) };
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

/** Yours on your other PCs, to look at (automations/shared.ts). */
let sharedAutomations: SharedAutomations | null = null;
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
    changed: () => {
      sharedAutomations?.tell();
      broadcast("automations-changed", null);
    },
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
    const away = sharedAutomations?.others() ?? { automations: [], runs: [], next: {} };
    return { automations: [...list, ...away.automations], runs: [...away.runs, ...runs], next: { ...Object.fromEntries(list.map((a) => [a.id, automations.runner.next(a)?.toISOString() ?? null])), ...away.next }, machine: thisMachine() };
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
  if (p?.success === true) autoSort?.again();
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

/** Tests of the window: a stand-in for GitHub, never in the installed app. */
const testGitHub = () => (!app.isPackaged && process.env.PIGEON_TEST_GITHUB ? { api: process.env.PIGEON_TEST_GITHUB, manager: process.env.PIGEON_TEST_MANAGER } : undefined);
const madeNote = new MadeNote(() => path.join(workspaceFolders("main").dataDir, "setup-made.json"));

// The guided setup (setup/guide-ipc.ts), in the welcome's window: at a first start, or opened again.
let guide: ReturnType<typeof startGuide> | null = null;
/** Your projects' files on every PC (main/follow). */
let follow: Follow | null = null;
let registerFollowing: (() => void) | null = null;
/** You let another PC of yours in: it gets the rest of your setup as well (Settings > Sync & folders turns it off). */
let shareRest: (() => void) | null = null;
/** The setup's window is open for someone who has accepted already: the app itself stays within reach. */
let guideOpen = false;
function registerGuide() {
  guide = startGuide({
    ours: (e) => [mainWin, welcomeWin, settingsWin].some((w) => w && !w.isDestroyed() && e.sender === w.webContents && e.senderFrame === w.webContents.mainFrame),
    broadcast,
    accepted: () => settings.get().welcomed,
    accept: () => {
      if (settings.get().welcomed) return;
      guideOpen = true;
      firstRun?.skipSync();
      settings.set({ welcomed: true, termsAcceptedAt: new Date().toISOString() });
      if (!needsWelcome()) releaseHold();
      if (app.isPackaged && !askedFor(process.argv)) setStartAtLogin(settings.get().startAtLogin);
    },
    open: () => {
      if (!needsWelcome()) guideOpen = true;
      showWelcome();
    },
    close: () => welcomeWin && !welcomeWin.isDestroyed() && welcomeWin.close(),
    openWorkspace: (id) => void (listWorkspaces().workspaces.some((w) => w.id === id && !w.disconnected) && openWorkspaceWindow(id)),
    connected: () => {
      void scheduler?.syncNow();
      index.scan("download");
      void passwordSync?.sync(true);
      broadcast("workspaces-changed", null);
    },
    companies: testGitHub() && process.env.PIGEON_TEST_ACCOUNTS ? standInCompanies(process.env.PIGEON_TEST_ACCOUNTS, broadcast) : companies({ broadcast, claudeSignIn: async () => (await handlers.get("workspace:signIn")!(null)) as { ok: boolean; url?: string; err?: string } }),
    signInCode: async (code) => (await handlers.get("workspace:signInCode")!(currentWorkspace().id, code)) as { ok: boolean; err?: string },
    passwords: passwordSync!,
    approved: () => shareRest?.(),
    made: madeNote,
    github: testGitHub(),
  });
  for (const [channel, fn] of Object.entries(guide.fromPhone)) handlers.set(channel, fn);
}

// A chat marked private in one workspace must not reach another through
// rediscovery of the original. Keep deleted chats out of the destination too.
function importExclusions(destination: string) {
  const blocked = new Set<string>();
  for (const w of listWorkspaces().workspaces) {
    const list = readPrivate(w.syncHome);
    if (!list) throw new Error("The private chat list couldn't be read.");
    // (One only kept on this PC for now may go where you say: importing it is saying so.)
    for (const [id, chat] of Object.entries(list)) if (!chat?.kept) blocked.add(id.toLowerCase());
  }
  const repo = path.join(workspaceFolders(destination).syncHome, "repo");
  for (const [id, edits] of readEdits(repo)) if (edits.deleted) blocked.add(id.toLowerCase());
  return blocked;
}

const chatPreview = (): Preview => ({
  roots: locations(os.homedir(), baseEnv()),
  workerFile: path.join(HERE, "import-worker.mjs"),
  chats: new Map(),
});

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
      if (s.screen === "done" && settings.get().welcomed && !guideOpen && welcomeWin && !welcomeWin.isDestroyed()) welcomeWin.close();
    },
    restart: () => restart({ others: false }),
    quit: () => userQuit(),
    working: () => chat.workingIds().size,
    earlier: earlierChats({
      preview: chatPreview(),
      blocked: () => importExclusions("main"),
      claudeDir: workspaceFolders("main").claudeDir,
      codexSessions: codexSessions(baseEnv().CODEX_HOME || undefined),
      syncHome: workspaceFolders("main").syncHome,
      version: `conversations ${APP_VERSION}`,
      // (One the index hasn't come to yet counts as a chat.)
      isChat: (id) => !index.ready || (index.db.prepare("SELECT item_count AS n FROM conversations WHERE id = ?").get(id) as { n?: number } | undefined)?.n !== -1,
      changed: () => { inferred = null; index.scan("chosen"); },
    }),
    refresh: async () => {
      sdkTriedAt = 0;
      await Promise.all([refreshClaude(true), retrySdk()]);
    },
    github: testGitHub(),
    made: madeNote,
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
    guideOpen = false;
    // Closed without accepting (app:finishWelcome sets welcomed): the app doesn't start,
    // and the welcome asks again next time.
    if (needsWelcome()) return userQuit();
    if (!quitting) showMain();
  });
}

/** The one main window: made on first use, reused after (never two). */
function ensureMain(show: boolean): BrowserWindow {
  if (!mainWin || mainWin.isDestroyed()) mainWin = makeMain(show);
  return mainWin;
}

function showMain() {
  if (needsWelcome() || (welcomeWin && !welcomeWin.isDestroyed() && !firstRun?.state().later && !guideOpen)) return showWelcome();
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
  pet?.stop();
  percy?.stop();
  percyPhone?.stop();
  phoneNews?.stop();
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

/** What Claude Code itself says (null: it didn't answer. Its files, which stay after a sign-out, would say "signed in"). */
async function claudeSignedIn(c: { path: string | null; signedIn: boolean | null }, fresh = false): Promise<boolean | null> {
  return (await authStatus(currentWorkspace(), c.path, fresh))?.loggedIn ?? null;
}

// (Tests see the screens with an address of their own; never a packaged app.)
const phonePage = () => PHONE_PAGE ?? ((!app.isPackaged && process.env.CONVERSATIONS_TEST_PHONE_PAGE) || null);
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
    phonePage: phonePage(),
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
  if (deleting) browserPane?.removeChat(id);
  const queued = !!r.json?.queued;
  scheduler.noteEdit(`${EDIT_TEXT[field](value)} a conversation${queued ? ` on this ${PC}` : ""}`, queued);
  index.scan("edit");
  return { ok: true, queued, err: r.json?.err };
}

/**
 * A chat nobody has seen yet, kept private from its start: only a line in this PC's own list, so
 * neither GitHub nor another sync at work is waited for. False when that couldn't be written.
 */
async function hideNew(id: string, from: string): Promise<boolean> {
  const r = await runEngine<{ ok: boolean; err?: string }>(["private", "--json", "--session", id, "--on", "--new", "--from", from], { timeoutMs: 60_000 });
  forgetPrivate();
  if (r.ok) index.scan("private");
  else log("sync", `keeping ${id.slice(0, 8)} private failed: ${r.json?.err ?? r.stderr.split("\n")[0]}`);
  return r.ok;
}
/** The same for a chat Claude Code has moved on already: tried until it's done, and said at once when it isn't. */
async function keepHiding(id: string, from: string) {
  for (let i = 0; !(await hideNew(id, from)); i++) {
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
  // (Whose the projects are goes by it.)
  if (index.ready) index.scan("edits");
  projectsSeen = null;
  sharedProjects.look();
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
const phonesHere = () => (phoneLink?.current().phones ?? []).map((p) => ({ id: p.id, name: p.name, online: p.online }));
// What your phone is told about (remote/phone-news.ts), and what happens here that it hears of.
let phoneNews: PhoneNewsBox | null = null;
let phoneTeller: PhoneTeller | null = null;
function startPhoneNews() {
  const box = (phoneNews = new PhoneNewsBox({
    file: path.join(currentWorkspace().dataDir, "phone-news.json"),
    idle: () => powerMonitor.getSystemIdleTime(),
    // (A chat made private since it was kept: not a word of it.)
    deliver: (phone, to, m, urgent) => void (m.k === "show" && m.news.chat && isSecret(m.news.chat) ? null : phoneLink?.tellPhone(phone, to, m, urgent)),
    connected: () => phoneLink?.current().state === "open",
    here: (phone) => phoneLink?.here(phone) ?? false,
    changed: (news) => phoneLink?.broadcast("phone-news", news.filter((n) => !isSecret(n.chat))),
    // (Percy hears how he reaches you now.)
    reach: () => percy?.phoneChanged(),
    log: (text) => log("phone", text),
  }));
  phoneTeller = new PhoneTeller({
    box,
    looking: (id) => id === openInWindow && mainInUse(),
    hidden: isSecret,
    title: (id) => (index.ready ? ((index.db.prepare("SELECT title FROM conversations WHERE id = ?").get(id) as { title?: string } | undefined)?.title ?? null) : null),
    line: (id) => lastReplyLine(localTranscript(id)),
    status: (id) => chat.status(id),
    tellMe: (id) => automations.forChat(id)?.tellMe ?? null,
    room: (id) => limitResetAt(companyOfId(chat.status(id)?.model ?? composer.get().prefs[id]?.model ?? "opus"), id),
    percyWrote: (m) => percy?.core.wrote(m) ?? false,
  });
  // For phones only: the window has no use for them.
  handlers.set("phone:news", () => box.list().filter((n) => !isSecret(n.chat)));
  handlers.set("phone:newsSeen", (ids) => box.seen((Array.isArray(ids) ? ids : []).filter(isUuid).slice(0, 100)));
  handlers.set("percy:telegram", (on) => box.setTelegram(on === true));
  app.on("browser-window-focus", (_e, w) => {
    if (w === mainWin && openInWindow) box.seen([openInWindow]);
  });
}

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
  const want = (!!phoneLink?.keepAwake() || !!percy?.awake()) && !powerMonitor.onBatteryPower;
  if (want && awakeBlocker === null) {
    awakeBlocker = powerSaveBlocker.start("prevent-app-suspension");
    log("phone", "keeping this PC awake (for the phone, or for Percy)");
  } else if (!want && awakeBlocker !== null) {
    powerSaveBlocker.stop(awakeBlocker);
    awakeBlocker = null;
    log("phone", "no longer keeping this PC awake");
  }
}

/** "Allow this phone?" on this PC: a card over the window. */
async function askAllowPhone(req: { name: string; code: string; allowedOn: string | null }): Promise<boolean> {
  const view = team();
  const shared = view.on && view.people.size > 1;
  // (Only a PC known to be yours: anything else was somebody's yes, perhaps not yours.)
  const yours = !shared || (!!view.me && view.owners.get((req.allowedOn ?? "").toLowerCase()) === view.me);
  showMain();
  phoneQuestion?.answer(false);
  const q: PhoneAsking = {
    id: randomUUID(),
    name: req.name,
    code: req.code,
    before: req.allowedOn ? `${yours ? "You allowed it" : "It was allowed"} on ${req.allowedOn} already: each ${PC} asks once.` : null,
    shared,
  };
  return new Promise((done) => {
    phoneQuestion = {
      q,
      answer: (yes) => {
        phoneQuestion = null;
        tellWindows("phone-asking", null);
        done(yes);
      },
    };
    tellWindows("phone-asking", q);
  });
}
/** The phone being asked about in the window (renderer/features/PhoneAsk.tsx); a window opened later asks for it. */
let phoneQuestion: { q: PhoneAsking; answer: (yes: boolean) => void } | null = null;
function registerPhoneAsk() {
  handle("phone:asking", () => phoneQuestion?.q ?? null);
  handle("phone:answer", (id: unknown, yes: unknown) => {
    if (phoneQuestion && phoneQuestion.q.id === id) phoneQuestion.answer(yes === true);
  });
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

const isProjectId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 400;
const without = (o: Record<string, string>, key: string) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key));

/** A picture on this PC as a model is shown it. */
function pictureFor(file: string): { data: string; mimeType: string } | null {
  const buf = fs.readFileSync(file);
  const out = decodable(buf) ? smaller(nativeImage.createFromBuffer(buf), 1568, 1_500_000, /\.png$/i.test(file)) : null;
  return out && { data: out.buf.toString("base64"), mimeType: out.mediaType };
}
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
  handle("phone:list", () => phonesHere());
  handle("phone:getApp", () => {
    if (!phonePage()) return;
    showMain();
    mainWin?.webContents.send("event:get-phone-app", { chat: null });
  });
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
    if (typeof i.name !== "string" || typeof i.remote !== "string" || i.remote.length > 400) return { ok: false, err: "Give it a name and the repository's address" };
    // One on GitHub is looked at first, as in the setup: private, yours to write to, and a workspace or empty.
    let at: Awaited<ReturnType<typeof lookAtLink>>;
    try {
      at = await lookAtLink(i.remote.trim());
    } catch (e) {
      return { ok: false, err: (e as Error).message };
    }
    if (!isRemote(at.remote)) return { ok: false, err: "Give it a name and the repository's address" };
    return setUpWorkspace({ id: isWorkspaceId(i.id) ? i.id : undefined, name: i.name, remote: at.remote, account: at.account });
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
          else {
            autoSort?.again();
            broadcast("signin-finished", { id: w.id, ok: true, email: s?.email ?? null });
          }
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
  // File names and preview fingerprints stay in the main process. Each window
  // has to submit the exact preview it saw, even when two windows scan at once.
  const previews = new Map<string, { workspace: string; preview: Preview }>();
  const importSources = () => ({ claudeProjects: claudeProjects(workspaceFolders("main").claudeDir), codexSessions: codexSessions(baseEnv().CODEX_HOME || undefined) });
  handle("workspace:importPlan", async (id: unknown, pickFiles: unknown) => {
    const w = codexWorkspace(id);
    if (!w) return { claude: null, codex: null };
    const preview = chatPreview();
    if (pickFiles === true) {
      const picked = await dialog.showOpenDialog({
        title: "Choose exported chats",
        properties: ["openFile", "multiSelections"],
        filters: [{ name: "Chat exports", extensions: ["json", "jsonl", "md"] }],
      });
      if (picked.canceled) return { claude: null, codex: null };
      preview.roots.exports = picked.filePaths;
    }
    const excluded = importExclusions(w.id);
    const only = w.id === "main" ? readLeftOut(leftOutFile()) ?? new Set<string>() : undefined;
    const plan = await importPlan({ ...importSources(), preview, destination: workspaceFolders(w.id).claudeDir }, only, excluded);
    const previewId = randomUUID();
    if (previews.size >= 8) previews.delete(previews.keys().next().value!);
    previews.set(previewId, { workspace: w.id, preview });
    const syncs = isSynced(w);
    return { ...plan, previewId, syncs, leaveOut: syncs ? await leavesOut(w.id) : null };
  });
  const isSynced = (w: { id: string; remote?: string | null }) => !!(w.remote || (w.id === "main" && mainRemote()));
  const engineFor = (id: string) => {
    const f = workspaceFolders(id);
    return { CLAUDE_CONFIG_DIR: f.claudeDir, CLAUDE_SYNC_HOME: f.syncHome };
  };
  /** What a workspace's sync leaves out; null when its engine is older and can't (nor keep chats back). */
  const leavesOut = async (id: string): Promise<LeaveOut | null> => {
    const r = await runEngine<{ config?: { leaveOutImages?: unknown; leaveOutHelperLogs?: unknown } }>(["config", "--json"], { env: engineFor(id), timeoutMs: 30_000 });
    const c = r.json?.config;
    return typeof c?.leaveOutImages === "boolean" && typeof c.leaveOutHelperLogs === "boolean" ? { images: c.leaveOutImages, logs: c.leaveOutHelperLogs } : null;
  };
  /** By project: these files' folders, each measured once. */
  const byFolder = async (chats: { file: string; folder: string }[], measure: (files: string[]) => Promise<UploadSize>) => {
    const files = new Map<string, string[]>();
    for (const c of chats) files.set(folderKey(c.folder), [...(files.get(folderKey(c.folder)) ?? []), c.file]);
    const out: Record<string, UploadSize> = {};
    for (const [key, list] of files) out[key] = await measure(list);
    return out;
  };
  // About what each project's chats would add to GitHub (asked for after the list is on screen: it takes a while with many).
  handle("workspace:importSizes", async (id: unknown) => {
    const w = codexWorkspace(id);
    if (!w || !isSynced(w)) return null;
    const except = importExclusions(w.id);
    const from = importSources();
    const only = w.id === "main" ? readLeftOut(leftOutFile()) ?? new Set<string>() : null;
    const claude = only && !only.size ? [] : (await allowedClaudeChats(await claudeChats(from.claudeProjects), except)).filter((c) => !only || only.has(path.basename(c.file, ".jsonl").toLowerCase()));
    const codex = (await codexChats(from.codexSessions)).filter((c) => !except.has(c.id));
    return { claude: await byFolder(claude, claudeSize), codex: await byFolder(codex, codexSize) };
  });
  /** This workspace's chats kept on this PC for now. */
  const keptChats = async (id: string) => {
    const f = workspaceFolders(id);
    const kept = new Set(Object.entries(readPrivate(f.syncHome) ?? {}).filter(([, chat]) => chat?.kept).map(([x]) => x.toLowerCase()));
    if (!kept.size) return [];
    const chats = (await claudeChats(path.join(f.claudeDir, "projects"))).filter((c) => kept.has(path.basename(c.file, ".jsonl").toLowerCase()));
    // (An import that stopped half way left marks for chats that never came.)
    if (chats.length < kept.size) tidyKept(id);
    return chats;
  };
  const tidyKept = (id: string) => {
    if (!importing.has(id)) void runEngine(["keep-here", "--tidy", "--json"], { env: engineFor(id), timeoutMs: 60_000 }).catch(() => {});
  };
  /** Marked as kept here before any of them is; nothing is brought over when that can't be done. */
  const keepHere = async (id: string, ids: string[]) => {
    const r = await runEngine<{ ok?: boolean; err?: string }>(["keep-here", "--json"], { env: engineFor(id), input: JSON.stringify(ids), timeoutMs: 60_000 });
    if (!r.json?.ok) throw new Error(r.json?.err ?? `They couldn't be marked as kept on this ${PC}, so they weren't brought over.`);
    if (id === currentWorkspace().id) forgetPrivate();
  };
  handle("workspace:keptChats", async (id: unknown) => {
    const w = codexWorkspace(id);
    const leaveOut = w && isSynced(w) ? await leavesOut(w.id) : null;
    if (!w || !leaveOut) return null;
    const chats = await keptChats(w.id);
    const sizes = await byFolder(chats, claudeSize);
    const projects = new Map<string, { folder: string; chats: number; size: UploadSize }>();
    for (const c of chats) {
      const key = folderKey(c.folder);
      const p = projects.get(key) ?? { folder: c.folder, chats: 0, size: sizes[key] };
      p.chats++;
      projects.set(key, p);
    }
    return { leaveOut, projects: [...projects.values()].sort((a, b) => b.chats - a.chats) };
  });
  handle("workspace:syncKept", async (id: unknown, rawFolders: unknown) => {
    const w = codexWorkspace(id);
    if (!w || !isSynced(w)) return { ok: false, err: "This workspace isn't synced." };
    if (!Array.isArray(rawFolders) || !rawFolders.every((f) => typeof f === "string" && f.length < 1000)) return { ok: false, err: "Choose the projects again." };
    const ids = (await keptChats(w.id)).filter((c) => rawFolders.some((f) => sameFolder(f, c.folder))).map((c) => path.basename(c.file, ".jsonl").toLowerCase());
    if (!ids.length) return { ok: true, chats: 0 };
    const r = await runEngine<{ ok?: boolean; sent?: number; err?: string }>(["keep-here", "--send", "--json"], { env: engineFor(w.id), input: JSON.stringify(ids), timeoutMs: 5 * 60_000 });
    if (w.id === currentWorkspace().id) {
      forgetPrivate();
      index.scan("private");
    }
    if (!r.json?.ok) return { ok: false, err: r.json?.err ?? "They couldn't be sent. Try again." };
    // Up in the background; whatever isn't finished goes up with the next sync.
    void runEngine<{ ok?: boolean; err?: string }>(["push-pending", "--json"], { env: engineFor(w.id), timeoutMs: 60 * 60_000 }).then(
      (up) => !up.json?.ok && log("app", `upload of kept chats in ${w.id}: ${up.json?.err ?? up.stderr.slice(0, 200)}`),
      (e) => log("app", `upload of kept chats in ${w.id}: ${(e as Error).message}`),
    );
    return { ok: true, chats: r.json.sent ?? 0 };
  });
  /** Up in the background; whatever isn't finished goes up with the next sync. */
  const uploadImported = (id: string, ids: string[]) =>
    void runEngine<{ ok?: boolean; err?: string }>(["upload-imported", "--json"], { env: engineFor(id), input: JSON.stringify(ids), timeoutMs: 30 * 60_000 }).then(
      (up) => !up.json?.ok && log("app", `upload of imported chats in ${id}: ${up.json?.err ?? up.stderr.slice(0, 200)}`),
      (e) => log("app", `upload of imported chats in ${id}: ${(e as Error).message}`),
    );
  const leftOutFile = () => path.join(workspaceFolders("main").syncHome, LEFT_OUT);
  /** Left-out chats of these projects (all: null) are wanted after all; how many. */
  const bringBackLeftOut = async (chosen: string[] | null, added: Set<string>, excluded: Set<string>, keep: boolean) => {
    const left = readLeftOut(leftOutFile()) ?? new Set();
    const ids = !left.size ? [] : (await allowedClaudeChats(await claudeChats(importSources().claudeProjects), excluded)).filter((c) => !chosen || chosen.some((f) => sameFolder(f, c.folder))).map((c) => path.basename(c.file, ".jsonl").toLowerCase()).filter((x) => left.has(x) && !excluded.has(x));
    // (On the one list before it's off the other: at no moment on neither.)
    if (keep && ids.length) await keepHere("main", ids);
    bringBack(leftOutFile(), ids);
    for (const id of ids) added.add(id);
    return ids.length;
  };
  const importing = new Set<string>();
  handle("workspace:importChats", async (id: unknown, opts: unknown) => {
    const w = codexWorkspace(id);
    const o = (opts ?? {}) as { claude?: unknown; codex?: unknown; folders?: unknown; others?: unknown; previewId?: unknown; keepHere?: unknown };
    if (!w) return { ok: false, err: "There's no such workspace" };
    if (importing.has(w.id)) return { ok: false, err: "Already bringing them over." };
    if (o.folders != null && (!Array.isArray(o.folders) || !o.folders.every((f) => typeof f === "string" && f.length < 1000))) {
      return { ok: false, err: "Choose the projects to import again." };
    }
    const chosen = Array.isArray(o.folders) ? o.folders as string[] : null;
    const others = Array.isArray(o.others) ? o.others.filter(isOtherSource) : [];
    const saved = typeof o.previewId === "string" ? previews.get(o.previewId) : undefined;
    if (others.length && saved?.workspace !== w.id) return { ok: false, err: "This preview expired. Reopen the importer to scan again." };
    const keep = o.keepHere === true && isSynced(w);
    if (keep && !(await leavesOut(w.id))) return { ok: false, err: `Keeping chats on this ${PC} needs the sync engine's update. It updates by itself within ten minutes; try again then.` };
    if (importing.has(w.id)) return { ok: false, err: "Already bringing them over." };
    importing.add(w.id);
    const added = new Set<string>();
    try {
      const except = importExclusions(w.id);
      const done = await importChats({
        toClaudeDir: workspaceFolders(w.id).claudeDir, claude: o.claude === true && w.id !== "main", codex: o.codex === true,
        folders: chosen, others, version: `conversations ${APP_VERSION}`, from: { ...importSources(), preview: saved?.preview },
        except, added, syncHome: workspaceFolders(w.id).syncHome,
        ...(keep ? { beforeCopy: (ids: string[]) => keepHere(w.id, ids) } : {}),
      });
      if (typeof o.previewId === "string") previews.delete(o.previewId);
      if (o.claude === true && w.id === "main") done.claude = await bringBackLeftOut(chosen, added, except, keep);
      log("app", `imported ${done.claude} Claude Code, ${done.codex} Codex and ${done.other ?? 0} other chats into workspace ${w.id}`);
      return { ok: true, ...done };
    } catch (e) {
      return { ok: false, err: (e as Error).message.slice(0, 300) };
    } finally {
      importing.delete(w.id);
      if (keep) tidyKept(w.id);
      // Earlier sources may have finished even if another reader stopped.
      // Keep the background upload scoped to these successful copies.
      if (added.size && !keep && isSynced(w)) uploadImported(w.id, [...added]);
      if (w.id === currentWorkspace().id) {
        inferred = null;
        index.scan("imported");
        broadcast("index-changed", null);
      }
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
  handle("agy:signIn", () => startAgySignIn((signedIn) => {
    if (signedIn) autoSort?.again();
    broadcast("agy-account", { ok: signedIn });
  }));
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
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    const p = r.filePaths[0];
    return p && isUsableFolder(p) ? p : null;
  };
  handle("app:pickFolder", () => pickFolder({ title: "New chat in which folder?", buttonLabel: "Chat here", properties: ["openDirectory"] }));

  // Projects (Figma A3 to A5, P1 to P4): projects-ipc.ts.
  const setSettings = (patch: Partial<Settings>) => {
    settings.set(patch);
    projectsChanged();
  };
  const firstPrompt = (id: string) => ((index.db.prepare("SELECT first_prompt AS t FROM conversations WHERE id = ?").get(id) as { t: string | null } | undefined)?.t ?? "").slice(0, 1000);
  const { addProject, places, apply: applySort } = registerProjects({
    handle,
    shared: sharedProjects,
    home: () => app.getPath("home"),
    documents: () => app.getPath("documents"),
    generic: isGenericFolder,
    folders,
    setFolder: (id, folder) => setSettings({ folders: folder ? { ...settings.get().folders, [id]: folder } : without(settings.get().folders, id) }),
    folderChanged: (id) => {
      follow?.folderChanged(id);
      void settleWaiting(id);
    },
    view: projects,
    pickFolder,
    openFolder: async (folder) => {
      const err = await shell.openPath(folder);
      return err ? { ok: false, err } : { ok: true };
    },
    serverProjects: {
      add: (id) => setSettings({ projects: [id, ...settings.get().projects.filter((x) => x !== id)].slice(0, 1000) }),
      remove: (id) => setSettings({ projects: settings.get().projects.filter((x) => x !== id), projectNames: without(settings.get().projectNames, id) }),
      rename: (id, n) => setSettings({ projectNames: n ? { ...settings.get().projectNames, [id]: n } : without(settings.get().projectNames, id) }),
    },
    chats: () => (index.ready ? listConversations(index.db, { scope: { kind: "all" }, filter: "all" }, ctx()).rows.map((r) => ({ id: r.id, title: r.title, projectId: r.projectId, private: r.private || isSecret(r.id), lastAt: r.lastAt, began: firstPrompt(r.id), keep: r.runningHere || (!!r.starter && !r.starter.me), theirs: !!r.starter && !r.starter.me })) : []),
    secretlyUsed: () => new Set(index.ready ? listConversations(index.db, { scope: { kind: "archived" }, filter: "all" }, ctx()).rows.filter((r) => r.private || isSecret(r.id)).map((r) => r.projectId) : []),
    listed: () => sidebarProjects().map((p) => ({ id: p.id, label: p.label, group: p.group ?? null })),
    sort: (ask) => index.sort(ask),
    worked: (ids) => index.worked(ids),
    ask: askAi,
    openSort: () => {
      showMain();
      mainWin?.webContents.send("event:sort-chats", null);
    },
  });
  autoSort = new AutoSort({
    file: path.join(currentWorkspace().dataDir, "auto-sort.json"),
    on: () => settings.get().sortNewChats,
    fresh: () => Date.now() - Date.parse(settings.get().termsAcceptedAt ?? "") < 24 * 60 * 60_000,
    chats: () => {
      if (!index.ready || !listRead || needsWelcome()) return null;
      const open = chat.openIds();
      return listConversations(index.db, { scope: { kind: "all" }, filter: "all" }, ctx()).rows.map((r) => ({
        id: r.id,
        title: r.title,
        projectId: r.projectId,
        prompts: r.prompts,
        settled: !r.runningHere && (open.has(r.id) || !r.live),
        skip: !!r.private || isSecret(r.id),
        never: !!r.server || !r.onThisPc || (!!r.starter && !r.starter.me) || (!!r.lastPc && r.lastPc !== thisMachine()) || !!automations.forChat(r.id),
      }));
    },
    chosen: (id) => sharedProjects.chosen(id),
    projects: places,
    said: (id) => {
      const all = (index.db.prepare("SELECT json FROM items WHERE conversation_id = ? AND json LIKE '{\"kind\":\"user\"%' ORDER BY seq").all(id) as { json: string }[]).map((r) => JSON.parse(r.json) as { text?: string; queued?: boolean }).flatMap((x) => (x.text?.trim() && !x.queued ? [x.text] : []));
      return all.length > 8 ? [...all.slice(0, 2), ...all.slice(-6)] : all;
    },
    worked: (ids) => index.worked(ids),
    ask: askAi,
    apply: applySort,
    label: (id) => projects().labels[id] ?? id.replace(/^folder:/, ""),
    watched: () => !!mainWin && !mainWin.isDestroyed() && mainWin.isFocused(),
    tell: (t) => mainWin?.webContents.send("event:chats-sorted", t),
    log: (text) => log("projects", text),
  });
  setInterval(() => autoSort?.soon(0), 5 * 60_000).unref();
  app.on("will-quit", () => autoSort?.stop());
  app.on("browser-window-focus", () => autoSort?.say());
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
  handle("app:showSettings", (section?: unknown) => openSettings(typeof section === "string" && /^[a-z-]{1,32}(\/[a-z-]{1,32})?$/.test(section) ? section : undefined));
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
  handle("setup:bringIn", (folders: unknown, others: unknown) => firstRun?.bringIn(folders, others));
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

  // The rest of your setup, between your own PCs only (main/setup/rest): Settings > Sync & folders, and setting up a PC.
  const rest = startRest({
    shelf: personalShelf,
    pc: thisMachine,
    codexDir: () => codexHub.env.CODEX_HOME ?? path.join(os.homedir(), ".codex"),
    projects: folders,
    projectName: (id) => projects().labels[id] ?? id.replace(/^folder:/, "").split("/").pop()!,
    claude: async () => (await refreshClaude()).path,
    codex: () => codexInstall().path,
    protector,
    terminal: launchInTerminal,
    tell: (text) => broadcast("toast", { text }),
  });
  // (Turned on where nothing was kept yet: its locked place is made first.)
  const share = async (on: unknown, quiet = false) => {
    const err = on === true ? await follow?.prepare(quiet) : null;
    if (err) return { sent: 0, err };
    const r = (await rest.handlers["rest:share"](on)) as { sent: number; err?: string };
    // Key files of projects with their own repository go with it: now, not at the next look in ten minutes.
    if (on === true && !r.err) void follow?.all();
    return r;
  };
  for (const [channel, fn] of Object.entries({ ...rest.handlers, "rest:share": (on: unknown) => share(on) })) handle(channel, fn);
  app.on("will-quit", rest.stop);

  // Your projects' files on every PC (main/follow): begun once the passwords and the setup are (registerFollowing).
  registerFollowing = () => {
    follow = startFollow({
      handle, broadcast, dataDir: currentWorkspace().dataDir, account: setupGitHub(), protector, passwords: passwordSync!,
      vault: () => vaultFor(currentWorkspace().dataDir),
      preferHello: () => readBrowserPreferences(currentWorkspace().dataDir).helloFirst,
      team: () => team().on,
      connected: () => /github\.com[/:]/i.test(readSyncConfig()?.remote ?? "") || !!testGitHub(),
      workspace: () => readSyncConfig()?.remote ?? null,
      projects: () => {
        const records = sharedProjects.records();
        // (One that was combined with another keeps its folder, so its files still follow.)
        const at = folders();
        const combined = [...records.values()].filter((r) => r.into && !(at[r.id] && isGenericFolder(at[r.id]))).map((r) => ({ id: r.id, label: projects().labels[r.id] ?? r.id.split("/").pop()!, folder: at[r.id] ?? null }));
        // (Nor one whose only chats in sight were brought in from elsewhere: one of those sorted into it says nothing about its files.)
        const shared = new Set((index.ready ? sidebarData(index.db, { ...ctx(true), noImports: claudeImportIds(workspaceFolders(currentWorkspace().id).syncHome) }, [], folders()).projects : []).map((p) => p.id));
        const explicit = { ...(readSyncConfig()?.folders ?? {}), ...settings.get().folders };
        return [...sidebarProjects().filter((p) => p.kind !== "home" && !p.server), ...combined].map((p) => {
          const r = records.get(p.id);
          // Don't offer an inferred path from a chat to any file transfer,
          // including key files or an existing record on a different PC.
          const chatOnly = !explicit[p.id] && !!inferred?.chatOnly.has(p.id);
          const location = followLocation("away" in p && p.away ? null : p.folder, chatOnly);
          const quiet = chatOnly || (!shared.has(p.id) && !r?.into);
          return { id: p.id, label: p.label, ...location, place: r?.place ?? null, repo: isFolderId(p.id) ? null : (r?.repo ?? `https://${p.id}`), quiet };
        });
      },
      setFolder: (id, folder) => {
        setSettings({ folders: { ...settings.get().folders, [id]: folder } });
        projectsChanged();
        void settleWaiting(id);
      },
      settled: () => !needsWelcome() && !guideOpen,
      savedChanged: projectsChanged,
      working: () => [...chat.workingIds()].flatMap((id) => chat.folderOf(id) ?? []),
      pc: thisMachine,
      otherPc: (id) => {
        // (Asked for every project at once, each time the list is drawn: worked out now and then.)
        const was = otherPcs.get(id ?? "");
        if (was && Date.now() - was.at < 10_000) return was.pc;
        const found = (pc: string | null) => (otherPcs.set(id ?? "", { at: Date.now(), pc }), pc);
        // (Only PCs that say themselves they're here: a name from an old chat may be no PC any more.)
        const all = otherPcs.get("*");
        const others = all && Date.now() - all.at < 10_000 ? all.names! : devices().filter((d) => !d.isThisPc && d.engine !== null && !someoneElsesPc(d.name)).map((d) => d.name);
        otherPcs.set("*", { at: all?.names === others ? all.at : Date.now(), pc: null, names: others });
        // The one its newest chat elsewhere ran on: with three PCs, that's where its files are.
        const pcs = id && index.ready ? (index.db.prepare("SELECT last_pc AS pc FROM conversations WHERE project_id = ? AND last_pc IS NOT NULL ORDER BY last_at DESC").all(id) as { pc: string }[]).map((r) => r.pc) : [];
        return found(pcs.find((pc) => others.includes(pc)) ?? others[0] ?? null);
      },
      theirPc: (id) => {
        if (!team().on || !index.ready) return null;
        const was = theirPcs.get(id);
        if (was && Date.now() - was.at < 10_000) return was.pc;
        const pcs = (index.db.prepare("SELECT last_pc AS pc FROM conversations WHERE project_id = ? AND last_pc IS NOT NULL ORDER BY last_at DESC").all(id) as { pc: string }[]).map((r) => r.pc);
        const pc = pcs.some((x) => x !== thisMachine() && !someoneElsesPc(x)) ? null : (pcs.find((x) => someoneElsesPc(x)) ?? null);
        theirPcs.set(id, { at: Date.now(), pc });
        return pc;
      },
      sharing: rest.sharing,
      home: () => app.getPath("home"),
      documents: () => app.getPath("documents"),
      shown: (f) => shownPath(f),
      pickFolder: (title) => pickFolder({ title, buttonLabel: "Use this folder", properties: ["openDirectory", "createDirectory"] }),
      open: (project) => {
        showMain();
        mainWin?.webContents.send("event:follow-open", { project });
      },
    });
    app.on("will-quit", () => follow?.stop());
    // (Closed before the chats of a project that had just come went on there.)
    setTimeout(settleAll, 15_000).unref();
  };
  shareRest = () => {
    // (Turned off by you once: letting a PC in doesn't turn it on again.)
    if (rest.sharing() || rest.declined() || team().on) return;
    void share(true, true).then((r) => {
      log("setup", `the rest of the setup goes to your other PCs: ${r.err ?? "on"}`);
      if (!r.err) broadcast("toast", { text: "Your servers, skills and Claude’s memory go to that PC too, locked. Settings > Sync & folders turns it off." });
    }, () => {});
  };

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
    phoneNews?.seen([id]);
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
  handle("sync:setLeaveOut", (what: unknown, on: unknown) => (what === "images" || what === "logs") && typeof on === "boolean" ? scheduler.setLeaveOut(what, on) : { ok: false, err: "No such setting" });
  handle("sync:setUploadQuiet", (seconds: unknown) => scheduler.setUploadQuiet(typeof seconds === "number" ? seconds : NaN));

  handle("cli:newChat", async (projectId: unknown) => {
    const pid = isProjectId(projectId) ? projectId : null;
    const f = folders();
    let folder = pid ? f[pid] : null;
    if (!folder && pid) {
      folder = await chooseFolder(mainWin, pid.split("/").pop() ?? "the project", false);
      if (folder && !isGenericFolder(folder)) settings.set({ folders: { ...settings.get().folders, [pid]: folder } });
    }
    const there = remoteFor(folder);
    return there ? openOnServer(there) : newChatInCli(folder ?? app.getPath("home"));
  });
  /** A new chat on a server, in a terminal here: ssh there, in its folder, with the server's Claude Code. */
  const openOnServer = async (there: NonNullable<ReturnType<typeof remoteFor>>) => {
    try {
      await there.ready(true);
      const name = `open-${randomUUID().slice(0, 8)}.sh`;
      await there.conn.ask("put", { name, d: Buffer.from(terminalScript(there.path, [])).toString("base64") });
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
    // Its project's files are still on their way, or your other PC saved newer ones: those first.
    // (The one whose folder it runs in, which may have been combined with another.)
    const its = id && index.ready ? conversationDetail(index.db, id, ctx(), folders()) : null;
    const at = folders();
    const about = id ? (its?.runsIn && (at[its.runsIn] || its.folder !== at[its.row.projectId]) ? its.runsIn : (its?.row.projectId ?? null)) : typeof opts?.folder !== "string" && isProjectId(opts?.projectId) ? opts.projectId : null;
    const wait = about && about !== NO_PROJECT && !(id && chat.isRunning(id)) ? await follow?.ready(about) : null;
    if (about && about !== NO_PROJECT) {
      follow?.seen(about);
      if (!(id && chat.isRunning(id))) await settleWaiting(about);
    }
    // (They couldn't be downloaded just now: the chat goes on without them, as before you asked for them.)
    const without = () => (about && about !== NO_PROJECT && !(typeof opts?.folder === "string") ? standIn(about, its?.row.projectLabel ?? projects().labels[about] ?? about.split("/").pop()!.replace(/^folder:/, "")) : null);
    if (wait && !without()) return { ok: false, err: wait.err };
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
        const empty = without();
        cwd = empty ?? (await chooseFolder(mainWin, d.row.projectLabel));
        if (!cwd) return { ok: false, err: `Chat needs a folder to work in on this ${PC}` };
        pickedFolder = { id, folder: cwd, at: Date.now() };
        if (!empty && !isGenericFolder(cwd)) settings.set({ folders: { ...settings.get().folders, [d.runsIn ?? d.row.projectId]: cwd } });
      }
    } else if (typeof opts?.folder === "string" && isUsableFolder(opts.folder)) {
      // A folder you picked for this chat.
      cwd = opts.folder;
    } else {
      const asked = opts?.projectId;
      const pid = isProjectId(asked) ? asked : null;
      cwd = pid ? folders()[pid] ?? null : null;
      if (!cwd && pid && pid !== NO_PROJECT) {
        // (Also a folder project whose folder is only on another PC: never a chat in your home folder instead.)
        const empty = without();
        cwd = empty ?? (await chooseFolder(mainWin, projects().labels[pid] ?? pid.split("/").pop() ?? "the project", false));
        if (!cwd) return { ok: false, err: `Chat needs a folder to work in on this ${PC}` };
        if (!empty && !isGenericFolder(cwd)) settings.set({ folders: { ...settings.get().folders, [pid]: cwd } });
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
    const mode = askedMode === undefined || isPermissionMode(askedMode)
      ? composerMode(settings.get(), id, askedMode)
      : settings.get().defaultPermissionMode;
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
    // Its project's files are on another PC, or have come since its last message: Claude is told.
    const inWaiting = isWaiting(waitingDir(), cwd);
    const cameNow = !!id && !inWaiting && !!arrivedChats()[id];
    const away = inWaiting ? (await follow?.view())?.projects.find((p) => p.id === about)?.files : null;
    const theirs = away?.theirs;
    if (inWaiting) context = [context, `<system-reminder>\nThe files of this project aren't on this computer yet: they are on ${theirs ?? away?.pc ?? "the user's other computer"}. The folder you are in is an empty stand-in. Don't recreate the project's files or guess what is in them. Do what can be done without them; when you need them, say so${theirs ? "" : ', and that "Bring them here" above the message box gets them'}. What you make here is moved into the project when it comes, never over its own files.\n</system-reminder>`].filter(Boolean).join("\n\n");
    else if (cameNow) context = [context, `<system-reminder>\nThe files of this project are on this computer now, in ${cwd}. The empty stand-in folder this chat worked in before is no longer used; what was made in it is in the project's folder (beside a file of the same name, with "(made while waiting)" in its name).\n</system-reminder>`].filter(Boolean).join("\n\n");
    // A merge or discard may have started while this one was getting ready: it waits for that.
    if (id && copyBusy.has(id)) return { ok: false, err: COPY_BUSY };
    // In a team, one person at a time: someone else's reply in this chat finishes first.
    const busy = await takeTurn(id);
    if (busy) return { ok: false, err: busy };
    if (id && copyBusy.has(id)) return turns.drop(id), { ok: false, err: COPY_BUSY };
    // You sent something: the app may move this chat at a limit again.
    if (id) limits.sent(id);
    if (id && !notForPercy(id)) percy?.sent(id);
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
    if (id && sent.ok && cameNow) arrivedChats((m) => delete m[id]);
    if (id && sent.ok && inWaiting && about && projectIdForCwd(cwd, app.getPath("home")).projectId !== about) sharedProjects.putChats([{ chatId: id, to: about }]);
    // A new chat in a project whose folder here has another name is that project's all the same.
    if (!id && sent.ok && sent.conversationId && isProjectId(opts?.projectId) && !there && opts.projectId !== NO_PROJECT && projectIdForCwd(cwd, app.getPath("home")).projectId !== opts.projectId) sharedProjects.putChats([{ chatId: sent.conversationId, to: opts.projectId }]);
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
  registerPhoneAsk();
  registerBrowser();
  registerGuide();
  registerFollowing!();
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
    if (r.ok) phoneNews?.forget(id);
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
      if (!isGenericFolder(folder)) settings.set({ folders: { ...settings.get().folders, [d.runsIn ?? d.row.projectId]: folder } });
    }
    const source = (index.db.prepare("SELECT primary_path AS p FROM conversations WHERE id = ?").get(id) as { p?: string | null } | undefined)?.p;
    try {
      if (!source) throw new Error("There's nothing in this chat to copy yet");
      // (Its original is private: so is the copy, before there is anything of it to upload.)
      const next = randomUUID();
      if (isSecret(id) && !(await hideNew(next, id))) throw new Error("The copy couldn't be kept private, so it wasn't made. Try again in a moment.");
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
  handle("chat:cancelResume", (id: unknown) => (isUuid(id) ? (limits.cancelResume(id), percy?.cancelResume(id)) : undefined));
  handle("chat:goal", (id: unknown, action: unknown) => (isUuid(id) && (action === "pause" || action === "resume" || action === "clear") ? chat.goalAction(id, action) : undefined));
  handle("chat:resumes", () => [...limits.waits(), ...(percy?.resumes() ?? [])]);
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
    const hub = new McpHub(() => currentWorkspace().dataDir, protector, appSecrets);
    hub.on("changed", (name: string) => {
      void chat.reconnectEverywhere(name);
      tellWindows("connections", null);
      void appAsks.look();
    });
    startConnections();
    void hub.start().then(() => (setHub(hub), connections?.synced()), (e) => log("mcp", `hub didn't start: ${(e as Error).message}`));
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
          shown = browser().open(page, { show: true, scope: isUuid(rawId) ? rawId : undefined });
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
  handle("chat:status", (id: unknown) => (isUuid(id) ? visibleStatus(chat.status(id)) : null));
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
  handle("chat:pending", userRequests);

  handle("settings:get", () => {
    // Start at login may have changed in another workspace's window since this one started.
    const loginChoice = sharedStartAtLogin();
    if (loginChoice !== null && loginChoice !== settings.get().startAtLogin) settings.set({ startAtLogin: loginChoice });
    return settings.get();
  });
  // Deliberately outside the phone/agent dispatch table. Only the trusted
  // Settings frame can confirm, and a later ordinary choice always wins.
  ipcMain.handle("settings:confirmBypass", async (event) => {
    const win = settingsWin;
    if (!win || win.isDestroyed() || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame || !win.isFocused())
      return "Confirm in Settings.";
    const before = settings.get();
    if (await bypassBlocked()) return BYPASS_BLOCKED;
    if (win !== settingsWin || win.isDestroyed() || before !== settings.get()) return "Settings changed. Please try again.";
    try {
      settings.confirmBypass();
      return null;
    } catch {
      return "Couldn't save the confirmation securely on this computer. The default hasn't changed.";
    }
  });
  handle("settings:set", (patch: unknown) => {
    const { patch: clean, rejected } = sanitizeSettingsPatch(patch);
    if (rejected.length) log("settings", `refused from the window: ${rejected.join(", ")}`);
    return Object.keys(clean).length ? settings.set(clean) : settings.get();
  });

  handle("pet:get", () => pet?.info() ?? null);
  handle("pet:open", (id: unknown) => {
    openInWindow = isUuid(id) ? id : null;
    pet?.seen(openInWindow);
    if (openInWindow && mainInUse()) phoneNews?.seen([openInWindow]);
  });
  handle("pet:set", (patch: unknown) => pet?.set(patch) ?? null);
  registerPercy();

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
  if (again && (why === "needs-you" ? !userRequests().some((p) => p.conversationId === id) : chat.isRunning(id))) return;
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

// Percy, the desktop pet on the taskbar (src/pet, src/main/pet): Windows only, off until you
// switch him on. Never in the way of the app: without him everything goes on.
let pet: PetService | null = null;
function startPet() {
  if (process.platform !== "win32" || pet) return;
  const companies = { claude: "Anthropic", codex: "OpenAI", gemini: "Google" } as const;
  try {
    pet = new PetService({
      dist: DIST,
      dir: sharedDataFile("percy"),
      ws: currentWorkspace().id,
      looking: (id) => id === openInWindow && !!mainWin && !mainWin.isDestroyed() && mainWin.isVisible() && mainWin.isFocused(),
      status: (id) => chat.status(id),
      title: (id) => (index.ready ? ((index.db.prepare("SELECT title FROM conversations WHERE id = ?").get(id) as { title?: string } | undefined)?.title ?? null) : null),
      resetAt: (company, id) => limitResetAt(companies[company], id),
      exists: (id) => !index.ready || !!index.db.prepare("SELECT 1 FROM conversations WHERE id = ?").get(id),
      geminiUsage: () => knownAgyUsage(),
      online: () => net.isOnline(),
      open: (c) => {
        if (!c) showMain();
        else if (c.ws === currentWorkspace().id) openFromPigeon(c.id);
        else openWorkspaceWindow(c.ws, [`--open-chat=${c.id}`]);
      },
      openPercy: (ws, message) => (ws === currentWorkspace().id ? openPercy(message) : void openWorkspaceWindow(ws, [`--open-percy=${message}`])),
      openSettings: () => openSettings("percy"),
      changed: (info) => {
        broadcast("pet-changed", info);
        percy?.refresh();
      },
      log: (text) => log("percy", text),
    });
    // Back in the window: the chat that is open in it has been seen (a moment later: a click on
    // Percy opens another one first).
    app.on("browser-window-focus", (_e, w) => {
      if (w === mainWin) setTimeout(() => pet?.seen(openInWindow), 600).unref();
    });
  } catch (e) {
    log("percy", `could not start: ${(e as Error).message}`);
  }
}
// Percy, the assistant (src/percy, src/main/percy): off until you switch him on. The pigeon only
// shows what he says.
let percy: PercyService | null = null;
/** The way to your phone (Telegram), as this PC keeps it. */
let percyPhone: Telegram | null = null;
const mainInUse = () => !!mainWin && !mainWin.isDestroyed() && mainWin.isVisible() && !mainWin.isMinimized() && mainWin.isFocused();
/** Without a pigeon (a Mac), the snooze is kept here. */
let snoozedHere: number | null = null;
function openPercy(message: string | null) {
  flyout?.hide();
  showMain();
  mainWin?.webContents.send("event:open-percy", message);
}
/** A click on the pigeon: what Percy said about the chat, if he did; otherwise the chat. */
function openFromPigeon(id: string) {
  const m = percy?.messageAbout(id);
  if (m) openPercy(m);
  else openConversation(id);
}
/** Where a chat goes on here without asking you anything, or null. */
function folderHere(id: string, projectId: string): string | null {
  const remote = remoteOf(id);
  if (remote) return remote.dir;
  const own = copyFor(id);
  const there = (p: string | null | undefined): p is string => !!p && fs.existsSync(p);
  const folder = openCopy(id)?.path ?? (own && there(own.repo) ? own.repo : folders()[projectId]);
  const transcript = localTranscript(id);
  if (transcript) return folderForTranscript(transcript, [folder, recordedCwdOnThisPc(id)]);
  return there(folder) ? folder : null;
}
let googleAsked: { at: number; signedIn: boolean } | null = null;
function startPercy() {
  if (percy) return;
  try {
    // (Tests, never a packaged app: a made-up Telegram at another address.)
    const phone = (percyPhone = new Telegram({
      file: path.join(currentWorkspace().dataDir, "percy-phone.json"),
      seal: protector,
      base: app.isPackaged ? undefined : process.env.CONVERSATIONS_TEST_TELEGRAM || undefined,
      changed: () => percy?.phoneChanged(),
      log: (text) => log("percy", text),
    }));
    percy = new PercyService({
      phone: { state: () => phone.state(), send: (text) => phone.send(text) },
      telegram: () => phoneNews?.telegram() ?? true,
      phoneApp: () => phoneNews?.reaches("percy") ?? false,
      phones: { can: () => phoneNews?.canRing() ?? false, ring: (r) => phoneNews?.ring(r) ?? 0, hush: (id, taken) => phoneNews?.hush(id, taken) },
      callKey: () => vaultFor(currentWorkspace().dataDir).usedFor("calls"),
      openai: app.isPackaged ? undefined : process.env.CONVERSATIONS_TEST_OPENAI || undefined,
      battery: () => powerMonitor.onBatteryPower,
      awake: () => applyKeepAwake(),
      version: APP_VERSION,
      files: {
        dir: currentWorkspace().dataDir,
        repo: repoDir(),
        config: () => readSyncConfig(),
        machine: () => thisMachine(),
        engine: (args, serial) => (serial ? runEngineSerial : runEngine)(args, { timeoutMs: 3 * 60_000 }) as Promise<{ ok: boolean; json: any }>,
        engineAlone: runEngineAlone,
      },
      chats: {
        db: () => (index.ready ? index.db : null),
        // (Private chats stay on this PC, and his notes don't.)
        ctx: () => ctx(true),
        hidden: notForPercy,
        folders,
        chat,
        looking: (id) => id === openInWindow && mainInUse(),
        folderFor: (id, row) => folderHere(id, row.projectId),
        picked: (id) => composer.get().prefs[id] ?? {},
        usual: () => ({ model: settings.get().defaultModel ?? claudeDefaultModel() ?? "opus", mode: settings.get().defaultPermissionMode }),
        deliver: async (a) => {
          if (!a.id) return startOwn(a.cwd, a.ownCopy ? a.text : null, a);
          if (copyBusy.has(a.id)) return { ok: false, err: COPY_BUSY };
          // (In a team he waits for someone else's reply, as you do.)
          const busy = await takeTurn(a.id);
          if (busy) return { ok: false, err: busy };
          copySending.add(a.id);
          try {
            const r = await chat.send({ ...a, id: a.id, effort: null });
            if (!r.ok && !chat.isRunning(a.id)) turns.drop(a.id);
            return r;
          } catch (e) {
            if (!chat.isRunning(a.id)) turns.drop(a.id);
            throw e;
          } finally {
            copySending.delete(a.id);
          }
        },
        moved: (id, model) => {
          composer.save({ prefs: { [id]: { ...(composer.get().prefs[id] ?? {}), model } } });
          broadcast("model-switched", { conversationId: id, model });
          automations.runner.switched(id, model);
        },
        refs: (text, id, lookup) => prepareRefs(text, id, lookup),
        cutOff: (id) => unfinishedNote(cutOff(chat.status(id)?.agents, Date.now() - 30 * 60_000)),
        edit: (id, field, value) => applyEdit(id, field, value),
        mayMove: (id) => switchesOnLimit(id || null),
        mayResume: (id) => !automations.forChat(id) && settings.get().carryOnAtReset,
        // (The same steps as your own click on the card.)
        respond: (requestId, allow) => {
          const ok = chat.respond(requestId, allow ? "allow" : "deny");
          if (ok) clearApproval(requestId);
          updateTrayBadge();
          return ok;
        },
      },
      plans: {
        cached: (c) => c === "Anthropic" ? lastUsage() : c === "OpenAI" ? knownCodexUsage() : knownAgyUsage(),
        read: async (fresh) => {
          const claude = claudeInstall();
          const google = async () => {
            if (fresh || !googleAsked || Date.now() - googleAsked.at > 5 * 60_000) googleAsked = { at: Date.now(), signedIn: (await agyAccount()).signedIn };
            return googleAsked.signedIn;
          };
          // The window may be minimised, with no sidebar refresh. Use the same usage-only calls.
          const ask = (u: PlanUsage | null) => fresh || needsReading(u, Date.now());
          const signedIn = claudeSignedIn(claude).catch(() => null);
          const [own, own2, chatgpt, chatgpt2, g, g2] = await Promise.all([
            signedIn.then((yes) => yes && ask(lastUsage()) ? updateUsage(fresh ? 20_000 : 60_000).catch(() => lastUsage()) : lastUsage()),
            signedIn,
            codexUsage(ask(knownCodexUsage())).catch(() => null),
            codexAccount().catch(() => null),
            agyUsage(ask(knownAgyUsage())).catch(() => null),
            google().catch(() => null),
          ]);
          const one = (company: Company, usage: PlanUsage | null, name: string | null, signedIn: boolean | null) => ({ company, usage: signedIn === false ? null : usage, name, signedIn });
          return [one("Anthropic", own, own?.plan ?? null, own2), one("OpenAI", chatgpt, chatgpt2?.plan ?? chatgpt?.plan ?? null, chatgpt2?.signedIn ?? null), one("Google", g, g?.plan ?? null, g2)];
        },
      },
      // (His own tab in this window's browser, opened when he first needs it.)
      browser: browserPort({ pane: browser, existing: () => browserPane, preferences: () => readBrowserPreferences(currentWorkspace().dataDir) }),
      hub: appsHub,
      claudePath: () => claudeInstall().path,
      picture: pictureFor,
      retrySync: async () => {
        await scheduler.syncNow();
        return !["attention", "signin", "public"].includes(scheduler.status().phase);
      },
      online: () => net.isOnline(),
      windowInUse: mainInUse,
      idle: () => powerMonitor.getSystemIdleTime(),
      snooze: { get: () => (pet ? pet.snoozedUntil : snoozedHere), set: (until) => (pet ? void pet.set({ snoozeUntil: until }) : (snoozedHere = until)) },
      notify: (title, body, message) => {
        if (!Notification.isSupported()) return;
        const n = new Notification({ title, body, silent: true });
        n.on("click", () => openPercy(message));
        n.show();
      },
      state: (s) => {
        tellWindows("percy", s);
        phoneTeller?.percy(s);
      },
      brief: (b) => tellWindows("percy-brief", b),
      facts: (f) => pet?.percy(f),
      resume: (id, at, label) => broadcast("chat-resume", { conversationId: id, at: at ? new Date(at).toISOString() : null, label }),
      log: (text) => log("percy", text),
      ...percyTest(),
    });
    app.on("browser-window-focus", (_e, w) => {
      if (w === mainWin) percy?.focused();
    });
    powerMonitor.on("resume", () => setTimeout(() => percy?.beat(), 5000).unref());
    applyKeepAwake();
  } catch (e) {
    percy = null;
    log("percy", `the assistant could not start: ${(e as Error).stack ?? e}`);
  }
}
// ---------------------------------------------------------------- the apps you connected
/** Every app of yours, whichever way it is reached: Percy's and the Connections page's. */
const appsHub: AppsHub = {
  servers: () => Object.fromEntries(Object.entries(percyServers().hub).map(([name, h]) => [name, { url: h.url, signIn: currentHub()?.state(h.id) === "needs-sign-in" }])),
  own: () => ({ ...connections?.forPercy(), ...percyServers().own }),
  signIn: async (name) => {
    const h = percyServers().hub[name];
    return h ? ((await currentHub()?.signIn(h.id))?.url ?? null) : null;
  },
  offer: async (words) => connections?.offer(words) ?? "Apps can’t be connected right now.",
  claude: claudeApps({ claudePath: () => claudeInstall().path, signedIn: () => claudeSignedIn(claudeInstall()), cwd: () => os.homedir(), servers: () => percyServers().claude, file: () => path.join(currentWorkspace().dataDir, "percy", "account-tools.json") }),
};
/** The apps' sign-ins and keys, sealed with the saved passwords, so your other PCs have them too. */
const appSecrets: SharedSecrets = {
  read: (name) => {
    try {
      return vaultFor(currentWorkspace().dataDir).appSecret(name);
    } catch {
      return null;
    }
  },
  write: (name, value) => {
    // (In a workspace shared with other people they stay on this PC: the apps are yours.)
    if (value !== null && team().on) return;
    if (vaultFor(currentWorkspace().dataDir).setAppSecret(name, value)) passwordSync?.schedule();
  },
  pull: async () => {
    await passwordSync?.sync();
  },
};
let connections: Connections | null = null;
/** The cards in chats whose model needs an app. */
const appAsks = new Asks({
  offer: async (app, by) => connections?.offer(app, by) ?? "Apps can’t be connected right now.",
  on: async (o) => connections?.has(o) ?? false,
  running: (id) => chat.isRunning(id) || chat.agentsRunning(id),
  release: (id) => chat.release(id, { onlyIdle: true }),
  send: async (id, text) => (await handlers.get("chat:send")!(id, text, {})) as { ok: boolean; err?: string },
  changed: () => tellWindows("connections", null),
  log: (text) => log("mcp", text),
});
function startConnections() {
  const dir = currentWorkspace().dataDir;
  try {
    const test = app.isPackaged ? undefined : process.env.CONVERSATIONS_TEST_REGISTRY;
    connections = new Connections({
      store: new ConnectionStore({ dir, repo: repoDir(), config: () => readSyncConfig(), machine: () => thisMachine(), engine: (args, serial) => (serial ? runEngineSerial : runEngine)(args, { timeoutMs: 3 * 60_000 }) as Promise<{ ok: boolean; json: any }>, log: (t) => log("mcp", t), protector, secrets: appSecrets }),
      hub: currentHub,
      apps: appsHub,
      chatgpt: chatGptApps({ codex: codexHub as unknown as CodexSide, signedIn: async () => (await codexAccount()).signedIn, cwd: () => os.homedir() }),
      signedIn: async (c) => (c === "claude" ? claudeSignedIn(claudeInstall()) : (await codexAccount()).signedIn),
      open: async (url) => {
        const page = openableSignIn(url);
        if (page && !test) await shell.openExternal(page);
        else if (page) Object.assign(globalThis, { openedSignIn: page });
        return !!page;
      },
      programs: () => programs(),
      logos: new Logos(() => dir),
      usedIn: () => percyServers().places,
      addresses: () => {
        const s = percyServers();
        const at = (o: Record<string, { url?: string }>) => Object.entries(o).flatMap(([n, x]) => (x.url ? [[n, x.url] as const] : []));
        return Object.fromEntries([...Object.entries(s.hub).flatMap(([n, h]) => ((u) => (u ? [[n, u] as const] : []))(currentHub()?.get(h.id)?.url)), ...at(s.own), ...at(s.claude)]);
      },
      dir,
      home: () => os.homedir(),
      refresh: () => (percySeen = null),
      changed: () => {
        tellWindows("connections", null);
        void appAsks.look();
      },
      ...(test ? { catalogue: new Catalogue({ registry: test }) } : {}),
    });
    // (The setup: those that came over from another PC are there already.)
    guideFact("apps", () => connections?.any() || undefined);
    passwordSync?.on("status", () => currentHub()?.adopt());
    app.on("will-quit", () => connections?.stop());
  } catch (e) {
    log("mcp", `the connected apps couldn't be read: ${(e as Error).stack ?? e}`);
  }
}
function registerConnections() {
  const text = (v: unknown, max: number) => (typeof v === "string" && v.length <= max && !/[\u0000-\u0008]/.test(v) ? v : "");
  const name = (v: unknown) => text(v, 200);
  const company = (v: unknown): GuideCompany | null => (v === "chatgpt" || v === "claude" || v === "gemini" ? v : null);
  const need = () => {
    if (!connections) throw new Error("Your apps can’t be read right now. Start Pigeon again.");
    return connections;
  };
  handle("connections:list", () => connections?.list() ?? []);
  // (Tests: what a chat's model would ask for, without one.)
  if (!app.isPackaged && process.env.CONVERSATIONS_TEST_REGISTRY) Object.assign(globalThis, { testAsks: appAsks });
  handle("connections:came", () => connections?.came() ?? null);
  handle("connections:asks", () => appAsks.list().filter((a) => !isSecret(a.chat)));
  handle("connections:notNow", (id: unknown) => (isUuid(id) ? appAsks.forget(id) : undefined));
  handle("connections:check", () => need().check());
  handle("connections:again", (n: unknown) => need().again(name(n)));
  handle("connections:suggestions", () => need().suggestions());
  handle("connections:search", (q: unknown) => need().search(text(q, 100)));
  handle("connections:logo", (id: unknown) => connections?.logo(name(id)) ?? null);
  handle("connections:ideas", (id: unknown) => KNOWN.find((k) => k.id === id)?.ask ?? []);
  handle("connections:tryIt", (t: unknown) => {
    showMain();
    mainWin?.webContents.send("event:new-chat", text(t, 300));
  });
  handle("connections:connect", (id: unknown, o: unknown) => {
    const x = (o && typeof o === "object" ? o : {}) as { keys?: unknown; account?: unknown };
    const keys = x.keys && typeof x.keys === "object" ? Object.fromEntries(Object.entries(x.keys).flatMap(([k, v]) => (typeof v === "string" && v.length < 8000 ? [[k, v]] : []))) : undefined;
    return need().connect(name(id), { keys, account: text(x.account, 80) || undefined });
  });
  handle("connections:other", (what: unknown, title: unknown) => need().addOther(text(what, 4000), text(title, 80)));
  handle("connections:signIn", (n: unknown) => need().signIn(name(n)).catch((e: Error) => ({ ok: false, err: e.message.slice(0, 300) })));
  handle("connections:cancel", (n: unknown) => need().cancel(name(n)));
  handle("connections:remove", (n: unknown) => need().remove(name(n)));
  handle("connections:tools", (n: unknown) => need().tools(name(n)));
  handle("connections:setModel", (names: unknown, c: unknown, on: unknown) => {
    const who = company(c);
    if (who && Array.isArray(names)) need().setModel(names.slice(0, 50).map(name).filter(Boolean), who, on === true);
  });
}
/** Every MCP server on this PC: yours for all projects, and each project's own (read again after half a minute). */
let percySeen: { at: number; all: AllServers } | null = null;
function percyServers(): AllServers {
  if (percySeen && Date.now() - percySeen.at < 30_000) return percySeen.all;
  const labels = projects().labels;
  // (A test of the Connections page starts from none.)
  const none = !app.isPackaged && !!process.env.CONVERSATIONS_TEST_REGISTRY;
  const places = [{ cwd: os.homedir(), label: null }, ...Object.entries(none ? {} : folders()).map(([id, cwd]) => ({ cwd, label: labels[id] ?? path.basename(cwd) }))];
  const all = allServers(places, { shared: (cwd) => sharedServers(cwd, undefined, undefined, { plugins: true, asWritten: true }), hubbed: (cwd) => hubbedFor(cwd, true), direct: (url) => currentHub()?.isDirect(url) ?? false, claude: () => !!claudeInstall().path });
  percySeen = { at: Date.now(), all };
  return all;
}
/** Tests only (never a packaged app): the test sets the clock, the model, the plans and the apps. */
function percyTest() {
  if (app.isPackaged || process.env.CONVERSATIONS_TEST_PERCY !== "1") return {};
  const t = { ahead: 0, ports: {} as Partial<CorePorts>, service: () => percy };
  Object.assign(globalThis, { percyTest: t });
  const now = () => Date.now() + t.ahead;
  return { test: { now, windows: process.env.PIGEON_TEST_WINDOWS_STATE ?? null, ports: (real: CorePorts) => new Proxy(real, { get: (o, k) => (t.ports as Record<string | symbol, unknown>)[k] ?? (o as unknown as Record<string | symbol, unknown>)[k] }) } };
}
/** What the key for his calls is called in Settings > Passwords & keys. */
const CALLS_KEY = "OPENAI_KEY_FOR_CALLS";
function registerPercy() {
  const id = (v: unknown) => (isUuid(v) ? v : "");
  registerConnections();
  handle("percy:state", () => percy?.state() ?? null);
  handle("percy:brief", () => percy?.brief() ?? { on: false, unread: 0 });
  handle("percy:set", (patch: unknown) => percy?.setSettings(patch) ?? null);
  // (With pictures or without. Pictures that can't be taken are refused whole: nothing of it is sent.)
  handle("percy:write", (text: unknown, images?: unknown) => {
    const pictures = validAttachments(images, MOST_IMAGES);
    if (pictures === null) throw new Error(`Only PNG, JPEG, GIF or WebP images can be sent, at most ${MOST_IMAGES} at a time`);
    if (typeof text === "string") void percy?.core.write(text, pictures);
  });
  // A picture you sent him, for his chat: small, or whole when it is opened (null: it isn't on this PC).
  handle("percy:image", async (v: unknown, whole: unknown) => {
    const a = isPictureId(v) ? (percy?.core.picture(v) ?? null) : null;
    const buf = a && Buffer.from(a.data, "base64");
    if (!a || !buf || !decodable(buf)) return null;
    const shown = whole === true ? { buf, mediaType: a.mediaType } : await thumbnail(buf, a.mediaType, null).catch(() => null);
    return shown && `data:${shown.mediaType};base64,${shown.buf.toString("base64")}`;
  });
  handle("percy:react", (m: unknown, n: unknown, emoji: unknown) => percy?.core.react("you", id(m), n, emoji) ?? false);
  // A website to sign in to: in a tab of yours, which Percy has no way into.
  const signInTabs = new Map<string, number>();
  handle("percy:signIn", (m: unknown, n: unknown) => {
    const key = `${id(m)}/${String(n)}`;
    return (
      percy?.core.signIn(id(m), n, (url) => {
        const tab = browser().bringUp(PERCY_TAB, url, signInTabs.get(key));
        if (tab !== null) signInTabs.set(key, tab);
        return tab !== null;
      }) ?? { ok: false, err: "Percy isn’t here now." }
    );
  });
  handle("percy:retry", (m: unknown) => void percy?.core.retry(id(m)));
  handle("percy:decide", async (a: unknown, yes: unknown) => void (await percy?.core.decide(id(a), yes === true)));
  handle("percy:cancelJob", (j: unknown) => percy?.core.cancelJob(id(j)) ?? false);
  handle("percy:startJob", (j: unknown) => percy?.core.startJob(id(j)) ?? { ok: false });
  handle("percy:undo", (l: unknown) => percy?.core.undo(id(l)) ?? { ok: false });
  handle("percy:editPoint", (p: unknown, change: unknown) => percy?.core.editPoint(p === null ? null : id(p), change as Parameters<PercyService["core"]["editPoint"]>[1]));
  handle("percy:stopEye", (e: unknown) => percy?.core.stopEye(id(e)));
  // Your boundaries and what you told him: only these change them, and only a window of the app calls them.
  handle("percy:setBounds", (change: unknown) => percy?.core.setBounds(change) ?? false);
  handle("percy:addOrder", (text: unknown) => percy?.core.addOrder(text) ?? { ok: false, err: "Percy isn’t here now." });
  handle("percy:forgetOrder", (o: unknown) => percy?.core.forgetOrder(id(o)));
  handle("percy:endAway", (how: unknown) => percy?.core.endAway(how === "page" ? "page" : "said") ?? false);
  handle("percy:plans", () => percy?.plans() ?? []);
  handle("percy:apps", () => percy?.appList() ?? []);
  handle("percy:browser", () => percy?.browserOff() ?? null);
  handle("percy:phoneStart", async (token: unknown) => (percyPhone && typeof token === "string" ? percyPhone.start(token.trim().slice(0, 200)) : { ok: false, err: "Percy isn't running." }));
  handle("percy:phoneYes", () => percyPhone?.yes() ?? false);
  handle("percy:phoneNo", () => void percyPhone?.no());
  handle("percy:phoneRemove", () => void percyPhone?.remove());
  // (Your own click: the app's line, not one of his.)
  handle("percy:phoneTest", async () => (await percyPhone?.send("A test from Pigeon. This is where Percy’s messages will reach you.")) ?? { ok: false, err: "Percy isn't running." });
  handle("percy:setAwake", (on: unknown) => void percy?.setAwake(on === true));
  const appName = (v: unknown) => (typeof v === "string" && /^[^\u0000-\u001f]{1,200}$/.test(v) ? v : "");
  handle("percy:checkApps", () => ((percySeen = null), percy?.appCheck() ?? []));
  handle("percy:againApp", (name: unknown) => ((percySeen = null), percy?.appAgain(appName(name)) ?? []));
  handle("percy:open", (on: unknown) => percy?.setOpen(on === true));
  handle("percy:call", (sdp: unknown) => (percy && typeof sdp === "string" ? percy.startCall(sdp) : { ok: false, why: "failed", err: "Percy isn't running." }));
  handle("percy:callEnd", (c: unknown) => void percy?.calls.end(isUuid(c) ? c : undefined));
  handle("percy:callWords", (m: unknown) => percy?.core.callWords(id(m)) ?? null);
  handle("percy:callKey", async (value: unknown) => {
    const { dataDir } = currentWorkspace();
    const vault = vaultFor(dataDir);
    try {
      if (value === null) for (const k of vault.secretList()) k.use === "calls" && vault.removeSecret(k.id);
      else {
        const key = typeof value === "string" ? value.trim() : "";
        const no = percy ? await percy.calls.tryKey(key) : "Percy isn't running.";
        if (no) return { ok: false, err: no };
        await vault.saveSecret(CALLS_KEY, key, false, readBrowserPreferences(dataDir).helloFirst, "calls");
      }
      passwordSync?.schedule();
      percy?.keyChanged();
      return { ok: true };
    } catch (e) {
      return { ok: false, err: (e as Error).message };
    }
  });
  // (Whether a chat is kept from him; null: he isn't on here, or the chat is private and he never sees it.)
  handle("percy:hidden", (c: unknown) => (percy?.on && !isSecret(id(c)) ? percy.hidden(id(c)) : null));
  handle("percy:hide", (c: unknown, on: unknown) => void percy?.hide(id(c), on === true));
  handle("percy:snooze", (until: unknown) => percy?.snooze(typeof until === "number" && Number.isFinite(until) ? until : null));
}

/** The hidden demo: --percy-demo, or --percy-demo=<ms for each state>. */
function petDemo(argv: string[]): boolean {
  const a = argv.find((x) => /^--percy-demo(=\d+)?$/.test(x));
  if (!a) return false;
  pet?.demo(Math.min(60_000, Math.max(300, Number(a.split("=")[1]) || 5000)));
  return true;
}

function openConversation(id: string) {
  flyout?.hide();
  showMain();
  mainWin?.webContents.send("event:open-conversation", id);
}

function userRequests() {
  const waiting = chat.pendingPermissions();
  return percy?.core.reviews.userRequests(waiting) ?? waiting;
}

function visibleStatus(st: ChatStatus | null) {
  return st && percy ? percy.core.reviews.status(st) : st;
}

function showStatus(st: ChatStatus) {
  broadcast("chat-status", st);
  alerts.note(st);
  phoneTeller?.status(st);
  automations.runner.onStatus(st.conversationId, st);
}

// The session emits status before permission. Review before either reaches a
// window or phone, and on hand-back replay only the still-current request.
function reviewFirst(st: ChatStatus) {
  const p = st.permission;
  if (!p || !percy?.on || notForPercy(p.conversationId) || remoteOf(p.conversationId)) return;
  percy.review(p, () => {
    const current = chat.status(p.conversationId);
    if (current?.permission !== p || !chat.pendingPermissions().includes(p)) return;
    showStatus(current);
    showApproval(p);
  });
}

const announced = new WeakSet<PermissionRequest>();
function showApproval(p: PermissionRequest) {
  updateTrayBadge(true);
  if (percy?.core.reviews.checking(p) || announced.has(p)) return;
  announced.add(p);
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
}

let lastWaiting = "";
function updateTrayBadge(onlyIfChanged = false) {
  const waiting = userRequests();
  const key = waiting.map((p) => p.requestId).join(",");
  if (onlyIfChanged && key === lastWaiting) return;
  lastWaiting = key;
  phoneTeller?.asks(waiting);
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
  if (petDemo(argv)) return;
  // A click on Percy, shown by another workspace's window: the chat is here.
  const toOpen = argv.find((a) => a.startsWith("--open-chat="))?.slice(12);
  if (isUuid(toOpen)) {
    log("app", "another window opened a chat here");
    return openFromPigeon(toOpen);
  }
  const message = argv.find((a) => a.startsWith("--open-percy="))?.slice(13);
  if (isUuid(message)) return openPercy(message);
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
  pet?.stop();
  if (isMac && !quitting) {
    percy?.core.watch.close();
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
  const s = settings.load(process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text" ? undefined : ownLock);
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
    projectsSeen = null;
    listRead = true;
    autoSort?.soon(15_000);
    broadcast("index-changed", ids);
    percy?.listChanged();
    shareProjects();
    sharedProjects.look();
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
  scheduler.on("status", (st) => {
    broadcast("sync-status", st);
    percy?.syncStatus(st);
  });
  void scheduler.start();
  // The phone link starts once sync has had a moment to bring the repository up to date.
  startPhoneNews();
  phoneLink = new PhoneLink({
    handlers,
    onStatus: () => tellWindows("phones", phonesHere()),
    askAllow: askAllowPhone,
    shared: () => team().on && team().people.size > 1,
    someoneElses: (pc) => {
      const view = team();
      const who = view.on && view.me ? view.owners.get(pc.toLowerCase()) : null;
      return who && who !== view.me ? (view.people.get(who)?.name ?? "someone else") : null;
    },
    relayUrl: () => process.env.CONVERSATIONS_RELAY_URL || DEFAULT_RELAY_URL || null,
    localRelay: () => (app.isPackaged ? null : process.env.CONVERSATIONS_TEST_RELAY || null),
    onKeepAwake: () => applyKeepAwake(),
    onBattery: () => powerMonitor.onBatteryPower,
    runningChats: () =>
      [...chat.runningIds()].filter((id) => !isSecret(id)).map((id) => {
        const row = index.ready ? (index.db.prepare("SELECT title FROM conversations WHERE id = ?").get(id) as { title?: string } | undefined) : undefined;
        return row?.title ?? "A chat";
      }),
    power: (action) => powerAction(action),
    privateChats: secretIds,
    notify: (phone, v) => phoneNews?.subscribe(phone, v),
    allowed: (phones) => {
      phoneNews?.keep(phones);
      percy?.keepPlaces(phones);
    },
    pushed: (phone, token, how) => phoneNews?.pushed(phone, token, how),
    percyOpen: (on) => percy?.setOnPhone(on),
    keyOf: (phone) => phoneNews?.keyOf(phone) ?? null,
    rang: (ring, what) => percy?.rang(ring, what),
    placed: (phone, place) => percy?.placed(phone, place),
    opened: () => phoneNews?.opened(),
    pcs: { on: () => team().active, message: (pc, body) => turns.received(pc.device, body), changed: () => turns.link(), look: () => void scheduler?.retrySoon() },
  });
  powerMonitor.on("on-ac", applyKeepAwake);
  powerMonitor.on("on-battery", applyKeepAwake);
  const startPhoneLink = (ms: number) => void setTimeout(() => (needsWelcome() ? startPhoneLink(5000) : void phoneLink?.start()), ms).unref();
  startPhoneLink(Number(process.env.CONVERSATIONS_PHONE_LINK_DELAY_MS) || 20_000);
  // A download may have brought a newly allowed (or removed) phone.
  scheduler.on("status", () => phoneLink?.refresh());
  // Apps connected on your other PCs.
  scheduler.on("status", (st) => st.phase !== "syncing" && connections?.synced());
  // Your automations on your other PCs.
  try {
    sharedAutomations = new SharedAutomations(
      { dir: currentWorkspace().dataDir, repo: repoDir(), config: () => readSyncConfig(), machine: () => thisMachine(), engine: (args, serial) => (serial ? runEngineSerial : runEngine)(args, { timeoutMs: 3 * 60_000 }) as Promise<{ ok: boolean; json: any }>, log: (t) => log("auto", t) },
      () => automations.runner.list(),
      () => broadcast("automations-changed", null),
    );
  } catch (e) {
    log("auto", `the other PCs' automations can't be read: ${(e as Error).message}`);
  }
  scheduler.on("status", (st) => st.phase !== "syncing" && sharedAutomations?.look());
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
  // With more than one workspace, a terminal starts Claude Code through the workspace's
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
    reviewFirst(st);
    showStatus(visibleStatus(st)!);
    void appAsks.look();
    if (!st.conversationId || !notForPercy(st.conversationId)) percy?.status(st);
    // The list's Live marks follow the app's own running chats.
    const busy = chat.runningIds();
    // A reply just finished: its project is saved, and the meters moved.
    for (const x of lastBusy) if (!busy.has(x)) {
      const folder = chat.folderOf(x);
      if (folder && isWaiting(waitingDir(), folder)) settleAll();
      else if (folder) follow?.replied(folder);
    }
    if ([...lastBusy].some((x) => !busy.has(x))) {
      autoSort?.soon(4_000);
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
    pet?.rekey(before);
    // The same chat goes on under another id: in the mode you picked.
    const mode = composer.mode(before);
    if (mode) keepMode(after, mode);
    // Private stays private: before anything of the new file can go up.
    if (isSecret(before)) void keepHiding(after, before);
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
  chat.on("limit", (id: string, model: string | null, mode: string, cwd: string) => automations.runner.switchPending(id, percy?.on && model && !remoteOf(id) && !notForPercy(id) ? percy.atLimit(id, model, mode, cwd) : limits.atLimit(id, model, mode, cwd)));
  chat.on("handoff-failed", (_id: string, text: string) => broadcast("toast", { text }));
  chat.on("changed", () => updateTrayBadge());
  chat.on("permission", showApproval);

  buildTray();
  startPet();
  startPercy();
  petDemo(process.argv);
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
