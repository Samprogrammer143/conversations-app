// The window's whole view of the app: window.conversations, exposed by the
// preload script. Requests go through ipcRenderer.invoke; pushes arrive as events.

import type { ImportPlan, ImportSelection, ImportCounts, ImportSizes, KeptChats, OtherSource } from "./chat-import";
import type { AppTools, ChatAsk, ConnectedApp, ConnectResult, FoundApp, Suggestions } from "./connections";
import type { GuideCompany } from "./guide";
import type { PetInfo, PetSettings } from "../pet/settings.ts";
import type { Call } from "../percy/calls.ts";
import type { AppView, Level, PercyBrief, PercySettings, PercyState, PlanView, Section } from "../percy/types.ts";
import type { RestCompare, RestDone, RestUndone, RestView } from "./setup-rest";
import type {
  AgentDetail,
  Automation,
  AutomationRun,
  AgyAccount,
  CodexAccount,
  OwnCopyState,
  Attachment,
  Effort,
  SlashCommandInfo,
  ModelChoice,
  AppInfo,
  ChatStatus,
  ConversationDetail,
  ItemsPage,
  ListQuery,
  ListResult,
  PermissionRequest,
  PlanUsage,
  ComposerPrefs,
  ComposerState,
  WorkspaceInfo,
  McpPanelData,
  McpActionResult,
  McpServerInfo,
  SearchResult,
  ServerAsk,
  ServerAuth,
  ServerConnected,
  ServerFolders,
  ServerInfo,
  ServerSignIn,
  ServerTool,
  Settings,
  SetupState,
  ChatToolId, SetupToolId,
  SidebarData,
  SortChoice,
  SortGroup,
  SuggestedBy,
  TidyChoice,
  TidyLook,
  SyncStatus,
  TeamInfo,
} from "./types";
import { FOLLOW_CHANNELS, type FollowApi, type FollowView } from "./follow";
import { GUIDE_CHANNELS, type GuideAccount, type GuideApi, type GuideState, type Pairing } from "./guide";

/** A conversation's fields, and (tagName, tagColor, tagDeleted) a tag's, under the tag's id. */
export type EditField = "pinned" | "title" | "archived" | "deleted" | "tags" | "tagName" | "tagColor" | "tagDeleted" | "follow";
export type EditValue = boolean | string | string[] | null;

/** A phone that asks to be let in on this PC. */
export interface PhoneAsking {
  id: string;
  name: string;
  /** What the phone shows too. */
  code: string;
  /** It was allowed on another PC already: said in a sentence. */
  before: string | null;
  /** Other people use this workspace. */
  shared: boolean;
}

export interface ConversationsApi {
  app: {
    info(): Promise<AppInfo>;
    openExternal(url: string): Promise<void>;
    /** "" when the folder opened, otherwise why it didn't. */
    openPath(p: string): Promise<string>;
    /** The Attach button: images come back as attachments, other files as paths to mention. */
    pickFiles(): Promise<{ images: Attachment[]; paths: string[] }>;
    /** "New chat in a folder…": a folder picker. Null when cancelled. */
    pickFolder(): Promise<string | null>;
    /** A newer app version waiting for the next start, if any. */
    updateReady(): Promise<string | null>;
    /** Whether this PC updates the app by itself. */
    autoUpdates(): Promise<{ on: boolean; available: boolean }>;
    setAutoUpdates(on: boolean): Promise<{ on: boolean; available: boolean }>;
    /** Brings the app's code up to date now, whatever the setting: the version ready to load, if any, or why it couldn't check. */
    checkForUpdates(): Promise<{ ready: string | null; current: string; error?: string }>;
    /** Beta versions on this PC. `running`: this copy is one. `normal`: the version turning them off goes back to. */
    betas(): Promise<{ on: boolean; running: boolean; normal: string | null }>;
    /** Turns them on or off, and gets what that brings (its answer is a check for updates'). */
    setBetas(on: boolean): Promise<{ ready: string | null; current: string; error?: string }>;
    /** Restarts into the newer version. Chats running in the app end and can be carried on afterwards. */
    restart(): Promise<void>;
    showSettings(section?: string): Promise<void>;
    /** A phone that waits to be let in on this PC, and your answer. (No phone can ask either.) */
    phoneAsking(): Promise<PhoneAsking | null>;
    /** The phones that are let in. */
    phones(): Promise<{ id: string; name: string; online: boolean }[]>;
    /** Opens "Get the phone app" in the main window. */
    getPhoneApp(): Promise<void>;
    phoneAnswer(id: string, yes: boolean): Promise<void>;
    showMain(conversationId?: string): Promise<void>;
    toggleFlyout(): Promise<void>;
    copyText(text: string): Promise<void>;
    checkClaude(): Promise<AppInfo["claude"]>;
    /** Installs Claude Code with Anthropic's own installer (the Store's version). */
    installClaude(): Promise<{ ok: boolean; err?: string }>;
    /** Ends the welcome: only once the licence and the Claude plan's terms are accepted. */
    finishWelcome(acceptedTerms: true): Promise<void>;
    /** Window kind this page was opened as: "main" | "settings" | "flyout". */
    windowKind(): string;
    /** The operating system ("win32", "darwin"), known before the first paint. */
    platform(): string;
  };
  /** The Microsoft Store version's first screens (null from state: another version). */
  setup: {
    state(): Promise<SetupState | null>;
    install(only?: SetupToolId | "parts"): Promise<void>;
    cancel(): Promise<void>;
    next(): Promise<void>;
    /** Whether to install what a company's models run on. */
    choose(id: ChatToolId, on: boolean): Promise<void>;
    /** Brings in the earlier chats of these projects (folders), and leaves the others out. */
    bringIn(folders: string[], others?: OtherSource[]): Promise<void>;
    makeRepo(): Promise<void>;
    connect(remote: string): Promise<void>;
    skipSync(): Promise<void>;
    move(): Promise<void>;
    keepOther(): Promise<void>;
    /** Shows the sync screen again, from Settings. */
    openSync(): Promise<boolean>;
  };
  /** The guided setup (main/setup, features/setup). */
  guide: GuideApi;
  /** Your projects' files on every PC of yours. */
  follow: FollowApi;
  window: {
    /** The first-run window fits the screen it shows. */
    setWelcomeHeight(height: number): void;
    minimize(): void;
    toggleMaximize(): void;
    close(): void;
    /** The window buttons' colours (Windows); none: the theme's own. */
    setTitleBarColors(colors?: { background: string; symbols: string }): void;
    /** The built-in browser opened or closed beside the chat: the window buttons match its tab strip while it's open. */
    setBrowserCaption(open: boolean): void;
    setFlyoutHeight(height: number): void;
  };
  list: {
    sidebar(): Promise<SidebarData>;
    conversations(q: ListQuery): Promise<ListResult>;
    detail(id: string): Promise<ConversationDetail | null>;
    items(id: string, beforeSeq: number | null, limit: number): Promise<ItemsPage>;
    markSeen(id: string): Promise<void>;
    search(text: string, opts?: { includeTools?: boolean }): Promise<SearchResult>;
    image(key: string): Promise<string | null>;
    /** An image under a step or a reply (InlineImage), as a data: URL: a thumbnail, or the whole picture with `full`. Null when it can't be shown. */
    inlineImage(id: string, ref: { key?: string; path?: string }, full?: boolean): Promise<{ src: string; digest: string } | null>;
  };
  edit: {
    /** One edit; `more` are further edits of the same id, saved with it in one go (a new tag's name and colour). */
    apply(id: string, field: EditField, value: EditValue, more?: { field: EditField; value: EditValue }[]): Promise<{ ok: boolean; queued?: boolean; err?: string }>;
  };
  sync: {
    status(): Promise<SyncStatus>;
    now(): Promise<void>;
    /** Signs in to GitHub: Git Credential Manager's own window opens. */
    signIn(): Promise<{ ok: boolean; err?: string }>;
    setPaused(paused: boolean): Promise<void>;
    openLog(): Promise<void>;
    setUploadQuiet(seconds: number): Promise<{ ok: boolean; err?: string }>;
    /** Pictures, or helper logs, left out of what this PC uploads. */
    setLeaveOut(what: "images" | "logs", on: boolean): Promise<{ ok: boolean; err?: string }>;
  };
  cli: {
    newChat(projectId: string | null): Promise<{ ok: boolean; message: string }>;
  };
  chat: {
    send(id: string | null, text: string, opts: { projectId?: string | null; folder?: string | null; /** A new chat works in its own copy (a git worktree on a new branch). */ asBranch?: boolean; model?: string | null; permissionMode?: string; effort?: Effort | null; attachments?: Attachment[]; /** The text is a "!" shell command. */ shell?: boolean; /** A new chat's composer key, to stop its command by. */ draftKey?: string; /** Switching company with Ask each time: hand over a brief. */ handoff?: boolean; /** Persistent mode: the message becomes a goal (Codex). */ persistent?: boolean }): Promise<{ ok: boolean; conversationId?: string; err?: string; /** A "!" command ran: never offer it to run again. */ ran?: boolean; /** It set a goal (Persistent mode). */ goal?: boolean }>;
    /** Stops a "!" command running in a new chat (by its composer key). */
    stopShell(key: string): Promise<void>;
    /** /mcp: the chat's MCP servers (from its running session when there is one). */
    /** `noStart`: only ask a Claude Code already running for the chat (looking again while a sign-in waits). */
    mcp(id: string | null, projectId: string | null, folder: string | null, opts?: { model?: string | null; effort?: Effort | null; permissionMode?: string; noStart?: boolean }): Promise<McpPanelData & { ok: boolean; err?: string }>;
    /** Reconnect, enable or disable a server in the chat's running session. */
    /** signin opens the provider's sign-in page in the browser; callback takes the address it ended on (`opts.url`). */
    mcpAction(id: string, name: string, action: "reconnect" | "enable" | "disable" | "signin" | "callback" | "signout", opts?: { model?: string | null; effort?: Effort | null; permissionMode?: string; url?: string }): Promise<McpActionResult>;
    stop(id: string): Promise<void>;
    /** Keeps a chat on this PC only, or shares it again. code "uploaded": others may have it (`others`: who); ask, then send again with evenIfUploaded. */
    setPrivate(id: string, on: boolean, evenIfUploaded?: boolean): Promise<{ ok: boolean; err?: string; code?: string; others?: string[] }>;
    /** A new chat of your own with everything in this one. */
    copy(id: string): Promise<{ ok: boolean; err?: string; conversationId?: string }>;
    /** Calls off carrying on by itself at a usage limit's reset. */
    cancelResume(id: string): Promise<void>;
    /** Pause, resume or clear the chat's goal (Persistent mode). */
    goal(id: string, action: "pause" | "resume" | "clear"): Promise<void>;
    /** The chats that carry on by themselves at a reset now. */
    resumes(): Promise<{ conversationId: string; at: string; label: string | null }[]>;
    respond(requestId: string, decision: "allow" | "allow-always" | "deny"): Promise<void>;
    /** Answers to Claude's questions (question -> answer; several choices joined with ", "). */
    answer(requestId: string, answers: Record<string, string>): Promise<boolean>;
    setModel(id: string, model: string): Promise<void>;
    setEffort(id: string, level: Effort): Promise<void>;
    /** Slash commands and skills for a conversation's folder, or a new chat's project. */
    commands(id: string | null, projectId: string | null, folder?: string | null): Promise<SlashCommandInfo[]>;
    setPermissionMode(id: string, mode: string): Promise<void>;
    /** Why bypassing permissions can't be turned on here (a Claude Code setting), or null. */
    bypassBlocked(id: string | null): Promise<string | null>;
    status(id: string): Promise<ChatStatus | null>;
    /** What one of a chat's agents was asked, has done and found. */
    agent(id: string, agentId: string): Promise<AgentDetail | null>;
    /** Stops one agent; Claude and the others carry on. */
    stopAgent(id: string, agentId: string): Promise<boolean>;
    models(): Promise<ModelChoice[]>;
    pending(): Promise<PermissionRequest[]>;
    /** The plan usage meters (the last reading; a fresh one follows as a "usage" event). */
    usage(): Promise<PlanUsage | null>;
  };
  /** The rest of your setup, between your own PCs (Figma S4c, S4d; main/setup/rest). Ids are a list's own; keys are never in any of it. */
  rest: {
    compare(): Promise<RestView>;
    /** Only what the last list showed, as it was there. */
    bring(ids: string[]): Promise<RestDone>;
    keepOff(ids: string[], off?: boolean): Promise<void>;
    different(id: string): Promise<RestCompare | null>;
    choose(id: string, which: "mine" | "theirs"): Promise<RestDone>;
    undo(): Promise<RestUndone>;
    share(on: boolean): Promise<{ sent: number; err?: string }>;
    signIn(ids: string[]): Promise<{ ok: boolean; err?: string }>;
  };
  /** Projects: folders on this PC whose chats sit together (Figma A3 to A5). */
  project: {
    /** Where a new project's folder goes: the usual place, or one you choose (null: you cancelled). */
    place(choose: boolean): Promise<{ parent: string; shown: string } | null>;
    /** Makes the folder and adds the project. */
    create(name: string, parent: string): Promise<{ ok: boolean; err?: string; id?: string }>;
    /** Asks for a folder and adds its project. `folder`: set when a chat there must name it (another copy of a project this PC has). */
    open(): Promise<{ id: string; folder: string | null } | null>;
    /** Change this project's working folder on this PC. */
    changeFolder(id: string): Promise<{ ok: boolean; err?: string }>;
    /** Gives a project a name of its own, on all your PCs (empty: its folder's name again). */
    rename(id: string, name: string): Promise<{ ok: boolean; err?: string }>;
    /** Takes a project without chats out of the sidebar. Its folder stays. */
    remove(id: string): Promise<void>;
    /** Shows a project's folder in File Explorer. */
    show(id: string): Promise<{ ok: boolean; err?: string }>;
    /** Puts it in a group of the sidebar (a new name makes one; null: in none), on all your PCs. */
    group(id: string, group: string | null): Promise<{ ok: boolean; err?: string }>;
    /** One up or down among its neighbours. */
    move(id: string, delta: 1 | -1): Promise<void>;
    /** Shows the main window with the sheet that sorts them open, from any window. */
    sortOpen(): Promise<void>;
    /** Pigeon's best guess for the chats that aren't in a project (Figma P3). Nothing is changed by it. */
    sortLook(): Promise<{ total: number; groups: SortGroup[] } & SuggestedBy>;
    /** What could be done to the whole list (Figma T2): asks Claude once, with your sign-in, with the projects' names and the chats' titles. */
    tidyLook(): Promise<TidyLook>;
    /** Does what was chosen, in one go; sortUndo takes it back. */
    tidyApply(choice: TidyChoice): Promise<{ ok: boolean; err?: string; undo?: number }>;
    /** One that was combined with another is itself again, with its chats. */
    split(id: string): Promise<{ ok: boolean; err?: string }>;
    /** Gives a group another name (null: its projects are in none). */
    renameGroup(group: string, name: string | null): Promise<{ ok: boolean; err?: string }>;
    /** Puts them there, in one go; `undo` is what sortUndo takes. */
    sortApply(list: SortChoice[]): Promise<{ ok: boolean; err?: string; moved?: number; undo?: number }>;
    /** Puts back those that haven't been changed since. */
    sortUndo(undo: number | number[]): Promise<{ ok: boolean; err?: string; back?: number; kept?: number }>;
  };
  /** Your own servers, over SSH (Figma "Your own server"). */
  server: {
    list(): Promise<ServerInfo[]>;
    connect(s: { address: string; name: string; auth: ServerAuth; keyFile: string | null; password: string | null; remember: boolean }): Promise<ServerConnected>;
    /** The fingerprint shown is the server's. */
    confirm(id: string): Promise<ServerConnected>;
    /** The Connect screen was closed before the server was in. */
    cancel(id: string): Promise<void>;
    /** Connects now, with you there to answer what it asks. */
    retry(id: string): Promise<ServerConnected>;
    password(id: string, password: string, remember: boolean): Promise<ServerConnected>;
    /** Connects, and puts the programs there that it lacks. */
    setup(id: string): Promise<ServerConnected>;
    signIn(id: string, tool: ServerTool): Promise<ServerSignIn>;
    signInCode(id: string, tool: ServerTool, code: string): Promise<{ ok: boolean; err?: string }>;
    signInCancel(id: string, tool: ServerTool): Promise<void>;
    folders(id: string, path: string): Promise<ServerFolders>;
    /** Makes a folder there a project; `id`: the project's. */
    openFolder(id: string, path: string): Promise<{ ok: boolean; err?: string; id?: string }>;
    remove(id: string): Promise<void>;
    /** Your answer to a ServerAsk (null: you'd rather not). */
    answer(askId: string, text: string | null): Promise<void>;
    asked(): Promise<ServerAsk[]>;
    pickKey(): Promise<string | null>;
  };
  settings: {
    get(): Promise<Settings>;
    set(patch: Partial<Settings>): Promise<Settings>;
    /** Only the desktop Settings window, after the warning. Returns an explanation on failure. */
    confirmBypass(): Promise<string | null>;
  };
  /** Percy, the desktop pet (null: not on this system). */
  pet: {
    get(): Promise<PetInfo | null>;
    set(patch: Partial<Omit<PetSettings, "show">> & { show?: Partial<PetSettings["show"]> }): Promise<PetInfo | null>;
    /** The main window says which chat is open in it (null: none, a new one is being written). */
    open(id: string | null): Promise<void>;
  };
  /** The apps you connected (Settings > Connections): every model's and Percy's. */
  connections: {
    list(): Promise<ConnectedApp[]>;
    /** (A new PC) The PC of yours they came over from, while that is news. */
    came(): Promise<string | null>;
    /** The chats whose model needs an app: a card each. */
    asks(): Promise<ChatAsk[]>;
    /** That card is put away. */
    notNow(chat: string): Promise<void>;
    /** The same, once each has been asked whether it is there (it can take a while). */
    check(): Promise<ConnectedApp[]>;
    again(name: string): Promise<ConnectedApp[]>;
    suggestions(): Promise<Suggestions>;
    search(text: string): Promise<{ found: FoundApp[]; offline: boolean }>;
    /** A found app's own logo, as a data: URL. */
    logo(id: string): Promise<string | null>;
    /** Two things to ask once it's connected. */
    ideas(id: string): Promise<string[]>;
    connect(id: string, o?: { keys?: Record<string, string>; account?: string }): Promise<ConnectResult>;
    /** One by its address, or the command that starts it. */
    other(what: string, title: string): Promise<ConnectResult>;
    signIn(name: string): Promise<ConnectResult>;
    /** You left before its sign-in was done. */
    cancel(name: string): Promise<void>;
    remove(name: string): Promise<boolean>;
    tools(name: string): Promise<AppTools[]>;
    setModel(names: string[], company: GuideCompany, on: boolean): Promise<void>;
    /** A new chat, with this in its message box. */
    tryIt(text: string): Promise<void>;
  };
  /** Percy, the assistant (src/percy). */
  percy: {
    state(): Promise<PercyState | null>;
    brief(): Promise<PercyBrief>;
    set(patch: Partial<PercySettings>): Promise<PercyState | null>;
    /** With up to four pictures (or pictures only). */
    write(text: string, images?: Attachment[]): Promise<void>;
    /** A picture you sent him, as a data: URL: small for his chat, or whole (null: it isn't on this PC). */
    image(id: string, whole?: boolean): Promise<string | null>;
    /** Your reaction on one bubble of a message of his (null: taken off). False: it can't go there. */
    react(messageId: string, bubble: number, emoji: string | null): Promise<boolean>;
    /** Opens the page of his card number `n` (a website to sign in to) in the browser beside his chat. */
    signIn(messageId: string, n: number): Promise<{ ok: boolean; err?: string }>;
    retry(messageId: string): Promise<void>;
    decide(actionId: string, yes: boolean): Promise<void>;
    cancelJob(id: string): Promise<boolean>;
    startJob(id: string): Promise<{ ok: boolean; err?: string }>;
    undo(logId: string): Promise<{ ok: boolean; err?: string }>;
    /** `id` null: a new point; `change` null: removed. */
    editPoint(id: string | null, change: { text?: string; section?: Section } | null): Promise<void>;
    /** Off his list of things he keeps an eye on. */
    stopEye(id: string): Promise<void>;
    /** How far he may go, or one app's limit (null: as above). Only the page Boundaries calls this. */
    setBounds(change: { level?: Level; app?: { name: string; limit: "look" | "never" | null } }): Promise<boolean>;
    /** A rule he keeps to from now on, written by you on the page Permissions. */
    addOrder(text: string): Promise<{ ok: boolean; err?: string }>;
    /** Takes back something you told him to do from now on. */
    forgetOrder(id: string): Promise<void>;
    /** You are back: he no longer stands in for you ("page": taken away on the page Boundaries). */
    endAway(how: "said" | "page"): Promise<boolean>;
    /** Is this chat kept from him (null: he isn't on, or never sees it anyway)? And: keep it from him, or show it to him. */
    hidden(chat: string): Promise<boolean | null>;
    hide(chat: string, on: boolean): Promise<void>;
    plans(): Promise<PlanView[]>;
    apps(): Promise<AppView[]>;
    /** Why he can't use the built-in browser now, whatever you let him (null: he can). */
    browser(): Promise<string | null>;
    /** Telegram, so he can reach your phone: the token of a bot of your own. Then he waits for you to press Start in it. */
    phoneStart(token: string): Promise<{ ok: true; bot: string } | { ok: false; err: string }>;
    /** The one who pressed Start is you (or not: he goes on waiting). */
    phoneYes(): Promise<boolean>;
    phoneNo(): Promise<void>;
    phoneRemove(): Promise<void>;
    /** Sends a line from the app there, to see that it arrives. */
    phoneTest(): Promise<{ ok: boolean; err?: string }>;
    /** This PC stays awake for him while it is plugged in. */
    setAwake(on: boolean): Promise<void>;
    /** The same, once each has been connected to (it can take a while). */
    checkApps(): Promise<AppView[]>;
    againApp(name: string): Promise<AppView[]>;
    /** His chat is on the screen (what he says there is read). */
    open(on: boolean): Promise<void>;
    snooze(until: number | null): Promise<void>;
    /** A call with him: your phone's side of the connection (its SDP) goes in, OpenAI's comes back. */
    call(sdp: string): Promise<{ ok: true; call: string; sdp: string } | { ok: false; why: "no-key" | "failed"; err: string }>;
    /** You hung up (no id: also one that is only being set up). */
    callEnd(id?: string): Promise<void>;
    /** What was said on a call. */
    callWords(messageId: string): Promise<Call | null>;
    /** The OpenAI key his calls run on: tried, then kept encrypted (null: removed). */
    callKey(value: string | null): Promise<{ ok: boolean; err?: string }>;
  };
  /** Workspaces: one Claude account each. Switching restarts the app into the other one. */
  workspace: {
    list(): Promise<{ current: string; workspaces: WorkspaceInfo[] }>;
    /** `running`: chats still running here, which a switch would stop (switch again with force). */
    switch(id: string, force?: boolean): Promise<{ ok: boolean; err?: string; running?: number; elsewhere?: boolean }>;
    /** Opens a workspace in a window of its own, beside this one (`already`: it had one; it comes forward). */
    openWindow(id: string): Promise<{ ok: boolean; err?: string; already?: boolean }>;
    /** Sets up a workspace on this PC (a new one, or one another PC has: pass its id). */
    add(input: { id?: string; name: string; remote: string }): Promise<{ ok: boolean; id?: string; err?: string }>;
    /** (Signing in: signIn below, with the Sign in sheet.) */
    /** Starts the sign-in to a workspace's Claude account (no id: the one this window is in): Claude's sign-in page opens in the browser. */
    signIn(id: string | null): Promise<{ ok: boolean; err?: string; url?: string; id?: string; name?: string }>;
    /** Hands over the code the sign-in page ends on. */
    signInCode(id: string, code: string): Promise<{ ok: boolean; err?: string; email?: string | null }>;
    signInCancel(id: string): Promise<void>;
    /** Signs a workspace's Claude account out on this PC (Settings > Accounts). */
    /** Without `confirmed`, signs nothing out: says how many chats running here would stop. */
    signOut(id: string, confirmed?: boolean): Promise<{ ok: boolean; err?: string; running?: number }>;
    disconnect(id: string, force?: boolean): Promise<{ ok: boolean; err?: string; running?: number; switchedTo?: string }>;
    reconnect(id: string): Promise<{ ok: boolean; err?: string; synced?: boolean }>;
    /** Who uses a workspace (no id: this window's). `fresh`: nobody else's PC is in it. */
    team(id?: string | null): Promise<(TeamInfo & { fresh: boolean }) | null>;
    /** team: whether it's a team's. me: you're this person. name: a new person, or with rename this PC's person's new name. */
    setTeam(id: string | null, change: { team?: boolean; me?: string; name?: string; rename?: boolean }): Promise<{ ok: boolean; err?: string; code?: string }>;
    rename(id: string, name: string): Promise<void>;
    /** Whether a workspace's own Codex is signed in to ChatGPT (Figma W1). */
    codexStatus(id: string): Promise<{ installed: boolean; signedIn: boolean; email: string | null }>;
    /** Starts a workspace's ChatGPT sign-in for Codex: its page opens in the browser; "workspace-codex" follows when it ends. */
    codexSignIn(id: string): Promise<{ ok: boolean; err?: string }>;
    codexSignInCancel(id: string): Promise<void>;
    /** A preview of local chats, optionally including files from a native picker. */
    importPlan(id: string, pickFiles?: boolean): Promise<ImportPlan>;
    /** About what each project's chats add to GitHub (null: the workspace isn't synced). */
    importSizes(id: string): Promise<ImportSizes | null>;
    /** The chats kept on this PC for now (null: not synced, or its engine is older). */
    keptChats(id: string): Promise<KeptChats | null>;
    /** Sends those of these projects to GitHub, in the background. */
    syncKept(id: string, folders: string[]): Promise<{ ok: boolean; err?: string; chats?: number }>;
    /** Brings them over (only the projects in `folders`; all when null), then uploads them. */
    importChats(id: string, opts: ImportSelection): Promise<{ ok: boolean; err?: string } & Partial<ImportCounts>>;
  };
  /** API keys (Settings > Keys, Figma K1, K2): never their values, which only go to chats or the clipboard. */
  keys: {
    list(workspaceId: string): Promise<{ available: boolean; keys: (KeyInfo & { reserved: boolean })[]; error?: string }>;
    save(workspaceId: string, input: { name: string; value: string; chats: boolean }): Promise<KeyInfo>;
    setChats(workspaceId: string, keyId: string, chats: boolean): Promise<void>;
    remove(workspaceId: string, keyId: string): Promise<boolean>;
    /** Puts the key on the clipboard for a minute (Windows Hello first, as set). */
    copy(workspaceId: string, keyId: string): Promise<boolean>;
    /** Each NAME=value line of a .env file you choose becomes a key (null: you cancelled). */
    importEnv(workspaceId: string): Promise<{ saved: number; added: number; fileName: string } | null>;
  };
  /** Codex (OpenAI's models): its install, the ChatGPT sign-in for this workspace, and its usage. */
  codex: {
    account(): Promise<CodexAccount>;
    /** Starts the ChatGPT sign-in: its page opens in the browser; "codex-account" follows when it ends. */
    signIn(): Promise<{ ok: boolean; err?: string }>;
    signOut(): Promise<{ ok: boolean; err?: string }>;
    /** Installs Codex from npm (only after the window has said what it downloads). */
    install(): Promise<{ ok: boolean; err?: string }>;
    usage(): Promise<PlanUsage | null>;
    /** Your Claude Code MCP servers Codex can't use (Settings > Chats > Claude only), with why. */
    claudeOnly(): Promise<{ name: string; why: string }[]>;
  };
  /** Antigravity (Google's Gemini models): its install, the Google sign-in on this PC, and its usage. */
  agy: {
    account(): Promise<AgyAccount>;
    /** Opens `agy login` in a terminal window; "agy-account" follows when the sign-in lands. */
    signIn(): Promise<{ ok: boolean; err?: string }>;
    signOut(): Promise<{ ok: boolean; err?: string }>;
    /** Stops waiting for the sign-in (Cancel). */
    signInCancel(): Promise<void>;
    /** Runs Google's installer (only after the window has said what it downloads). */
    install(): Promise<{ ok: boolean; err?: string }>;
    usage(): Promise<PlanUsage | null>;
  };
  /** The built-in browser (Figma "Browser (for review)"): pages beside the chat, one profile per workspace. */
  browser: {
    state(): Promise<BrowserState>;
    focus(scope: string): Promise<BrowserState>;
    adopt(draft: string, conversationId: string): Promise<void>;
    preferences(workspaceId: string): Promise<BrowserPreferences>;
    configure(workspaceId: string, change: BrowserPreferenceChange): Promise<BrowserPreferences>;
    /** Settings > PCs & security: a workspace's saved sign-ins (no passwords), and removing one. */
    passwords(workspaceId: string): Promise<{ available: boolean; logins: SavedLoginInfo[]; lock?: "hello" | "os" | null; error?: string }>;
    /** Starts again with nothing saved (a file this PC can't open is kept aside). */
    resetPasswords(workspaceId: string): Promise<boolean>;
    /** Between the workspace's PCs (B13 to B16). Only the window's own workspace syncs; another says `elsewhere`. */
    passwordSync(workspaceId: string): Promise<PasswordSyncStatus>;
    /** This PC asks to be let in (B13); the code shows in `join` once a PC with the passwords answers. */
    passwordJoin(workspaceId: string): Promise<PasswordSyncStatus>;
    /** You've checked the other PC shows the same code. */
    passwordJoinConfirm(workspaceId: string, code: string): Promise<PasswordSyncStatus>;
    /** This PC answers a PC that asks (its card opened): both show a code soon after. */
    passwordAnswer(workspaceId: string, pcId: string): Promise<PasswordSyncStatus>;
    /** Someone replaced the workspace's keys in the repository: this PC's go back. */
    passwordRepublish(workspaceId: string): Promise<PasswordSyncStatus>;
    /** Import (B9a): you choose the file another browser exported; it's read in the main process (null: you cancelled). */
    importPick(workspaceId: string): Promise<PasswordImportPreview | null>;
    /** Import (B9b): saves them (skipping those already saved) and, if asked, moves the file to the Recycle Bin. */
    importRun(workspaceId: string, token: string, options: { signIn: boolean; deleteFile: boolean }): Promise<{ added: number; skipped: number; deleted: boolean }>;
    importCancel(workspaceId: string): Promise<void>;
    /** Export (B8): every saved password to a CSV you choose, after Windows Hello (null: you cancelled). */
    exportPasswords(workspaceId: string): Promise<{ count: number; damaged: number; fileName: string } | null>;
    /** The Google accounts signed in to in this workspace's built-in browser, first one first (B5b). */
    googleAccounts(workspaceId: string): Promise<{ accounts: { email: string; name: string }[]; error?: string }>;
    /** Opens Google's own sign-in in the main window's built-in browser: you sign in there yourself. */
    googleAdd(workspaceId: string): Promise<boolean>;
    /** Signs this workspace's browser out of Google (every account: Google keeps them together). */
    googleSignOut(workspaceId: string): Promise<boolean>;
    passwordApprove(workspaceId: string, pcId: string, code: string): Promise<PasswordSyncStatus>;
    passwordDecline(workspaceId: string, pcId: string): Promise<PasswordSyncStatus>;
    passwordRecoveryNew(workspaceId: string): Promise<string[]>;
    passwordRecoveryConfirm(workspaceId: string): Promise<PasswordSyncStatus>;
    passwordRecoveryCancel(workspaceId: string): Promise<void>;
    passwordRecoveryUse(workspaceId: string, words: string): Promise<PasswordSyncStatus>;
    forgetPassword(workspaceId: string, id: string): Promise<boolean>;
    /** Chats on this PC sign in with it without asking (turning it on asks Windows Hello once). Settings only. */
    quietSignIn(workspaceId: string, id: string, on: boolean): Promise<boolean>;
    /** One you type in yourself, or a change to a saved one (`id`; no password: the one it has stays). */
    /** `asksAgain`: chats could sign in with it without asking, and what changed turned that off. */
    savePassword(workspaceId: string, login: { id?: string; website: string; username: string; password: string }): Promise<{ asksAgain: boolean }>;
    /** The offer to save a password you just signed in with (B6): save it, never for this site, or not now. */
    answerSave(tabId: number, answer: "save" | "never" | "dismiss"): Promise<{ ok: boolean; err?: string }>;
    chooseLogin(tabId: number, key: string, index: number | null): Promise<{ ok: boolean; err?: string }>;
    open(url: string): Promise<boolean>;
    /** What was typed in the address bar: an address, or a search. */
    navigate(typed: string): Promise<boolean>;
    back(): Promise<void>;
    forward(): Promise<void>;
    reload(): Promise<void>;
    select(tabId: number): Promise<void>;
    close(tabId: number): Promise<void>;
    /** Beside the chat (true), or collapsed to the chip. */
    setShown(shown: boolean): Promise<void>;
    /** Stops the chat that is using this tab. */
    stopAgent(tabId: number): Promise<void>;
    /** Where the page goes in the window (CSS px); null: nowhere right now. */
    setBounds(bounds: { x: number; y: number; width: number; height: number } | null, scope: string): void;
  };
  /** Settings > PCs & phones: what may open this workspace. */
  devices: {
    list(workspaceId: string): Promise<DeviceList>;
    /** It stops syncing and drops its passwords and keys when it is next online. */
    removePc(workspaceId: string, slug: string): Promise<{ ok: boolean; err?: string }>;
    removePhone(workspaceId: string, id: string): Promise<{ ok: boolean; err?: string }>;
    /** This PC was removed, and takes part again. */
    rejoin(workspaceId: string): Promise<{ ok: boolean; err?: string }>;
  };
  /** "Its own copy": a chat's git worktree, its changes, merging and discarding. */
  copy: {
    /** Can a new chat in this project or folder have its own copy? */
    can(projectId: string | null, folder: string | null): Promise<{ ok: boolean; err?: string }>;
    get(id: string): Promise<OwnCopyState | null>;
    diff(id: string, file: string): Promise<string>;
    merge(id: string): Promise<{ ok: boolean; err?: string; conflicts?: string[] }>;
    discard(id: string): Promise<{ ok: boolean; err?: string }>;
  };
  /** Automations (Figma A1/A2): prompts that run on a schedule on one PC. */
  automations: {
    list(): Promise<{ automations: Automation[]; runs: AutomationRun[]; next: Record<string, string | null>; machine: string }>;
    create(a: AutomationInput): Promise<{ ok: boolean; err?: string; automation?: Automation }>;
    update(id: string, patch: Partial<AutomationInput>): Promise<{ ok: boolean; err?: string; automation?: Automation }>;
    remove(id: string): Promise<{ ok: boolean }>;
    /** Run now (or a test run). */
    run(id: string): Promise<{ ok: boolean; err?: string; run?: AutomationRun }>;
    reviewed(runId: string): Promise<{ ok: boolean }>;
  };
  /** Unsent messages and per-chat model, effort and mode, kept by the app. */
  composer: {
    load(): Promise<ComposerState>;
    /** A draft of "" and prefs of null remove the entry. */
    save(patch: { drafts?: Record<string, string>; prefs?: Record<string, ComposerPrefs | null> }): Promise<void>;
  };
  on(event: "index-changed", cb: (ids: string[] | null) => void): () => void;
  /** Null: there is none any more (betas were turned off again before a restart). */
  on(event: "update-ready", cb: (version: string | null) => void): () => void;
  on(event: "sync-status", cb: (s: SyncStatus) => void): () => void;
  on(event: "usage", cb: (u: PlanUsage | null) => void): () => void;
  on(event: "workspaces-changed", cb: () => void): () => void;
  /** The workspace's people changed (someone joined, a new name, Team on or off). */
  on(event: "team-changed", cb: () => void): () => void;
  /** Settings is open already: the page asked for. */
  on(event: "settings-section", cb: (section: string) => void): () => void;
  /** Codex's ChatGPT sign-in changed (signed in, out, or a sign-in ended). */
  on(event: "codex-account", cb: (r: { ok: boolean; err?: string | null }) => void): () => void;
  /** A workspace's ChatGPT sign-in for Codex ended (Add a workspace, Figma W1). */
  on(event: "workspace-codex", cb: (r: { id: string; ok: boolean }) => void): () => void;
  on(event: "codex-usage", cb: (u: PlanUsage | null) => void): () => void;
  on(event: "agy-account", cb: (r: { ok: boolean; err?: string | null }) => void): () => void;
  /** A chat now carries on by itself at a reset (`at`), or no longer does (null). */
  on(event: "servers", cb: (list: ServerInfo[]) => void): () => void;
  on(event: "server-ask", cb: (a: ServerAsk) => void): () => void;
  on(event: "server-asked", cb: (id: string) => void): () => void;
  on(event: "server-signed-in", cb: (r: { id: string; tool: ServerTool; ok: boolean }) => void): () => void;
  on(event: "chat-resume", cb: (r: { conversationId: string; at: string | null; label: string | null }) => void): () => void;
  /** A chat's own copy was made, merged or discarded. */
  on(event: "copy-changed", cb: (id: string) => void): () => void;
  /** The browser's tabs or what they show changed. */
  on(event: "browser-state", cb: (s: BrowserState) => void): () => void;
  /** An app shortcut pressed while a page had the keyboard. */
  on(event: "browser-shortcut", cb: (k: { key: string; control: boolean; meta: boolean; shift: boolean; alt: boolean }) => void): () => void;
  /** An automation or one of its runs changed. */
  on(event: "automations-changed", cb: () => void): () => void;
  /** The app moved a chat to another model (its plan's usage limit was reached). */
  on(event: "model-switched", cb: (r: { conversationId: string; model: string }) => void): () => void;
  /** A chat's permission mode was picked, in this window or another (or on the phone). */
  on(event: "mode-switched", cb: (r: { conversationId: string; mode: NonNullable<ComposerPrefs["mode"]> }) => void): () => void;
  /** A sign-in ended in the browser, without a code from the window. */
  on(event: "signin-finished", cb: (r: { id: string; ok: boolean; email?: string | null; err?: string | null }) => void): () => void;
  on(event: "setup", cb: (s: SetupState) => void): () => void;
  on(event: "follow", cb: (v: FollowView) => void): () => void;
  on(event: "follow-said", cb: (t: { text: string; project: string | null }) => void): () => void;
  on(event: "follow-open", cb: (t: { project: string | null }) => void): () => void;
  on(event: "guide", cb: (s: GuideState) => void): () => void;
  on(event: "guide-accounts", cb: (s: GuideAccount[]) => void): () => void;
  on(event: "pairing", cb: (s: Pairing) => void): () => void;
  /** A phone asks to be let in (null: it was answered). */
  on(event: "phones", cb: (all: { id: string; name: string; online: boolean }[]) => void): () => void;
  on(event: "get-phone-app", cb: (o: { chat: string | null }) => void): () => void;
  on(event: "phone-asking", cb: (q: PhoneAsking | null) => void): () => void;
  on(event: "chat-status", cb: (s: ChatStatus) => void): () => void;
  /** Messages Claude never read (Stop called them off, or its session ended): for the chat's message box. */
  on(event: "chat-returned", cb: (r: { conversationId: string; items: { text: string; attachments: Attachment[] }[] }) => void): () => void;
  on(event: "open-conversation", cb: (id: string) => void): () => void;
  /** Alert mode: `raised`, the window came forward for this chat; otherwise you are in another chat here. */
  on(event: "alert", cb: (a: { id: string; raised: boolean; text: string; why: "finished" | "stopped" | "needs-you" }) => void): () => void;
  on(event: "settings-changed", cb: (s: Settings) => void): () => void;
  /** Percy's settings changed, or he was hidden or came back. */
  on(event: "pet-changed", cb: (p: PetInfo) => void): () => void;
  /** Percy the assistant: all he shows, how many messages are unread, and "show him, at this message". */
  on(event: "percy", cb: (s: PercyState) => void): () => void;
  on(event: "percy-brief", cb: (b: PercyBrief) => void): () => void;
  /** Your connected apps changed: read them again. */
  on(event: "connections", cb: () => void): () => void;
  /** A new chat, with this in its message box. */
  on(event: "new-chat", cb: (text: string) => void): () => void;
  on(event: "open-percy", cb: (messageId: string | null) => void): () => void;
  on(event: "toast", cb: (t: { text: string; action?: string }) => void): () => void;
  on(event: "sort-chats", cb: () => void): () => void;
  /** New chats were put in their projects by themselves; `undo` is what sortUndo takes. */
  on(event: "chats-sorted", cb: (t: { text: string; undo: number[] }) => void): () => void;
  on(event: "window-state", cb: (s: { maximized: boolean; focused: boolean }) => void): () => void;
  on(event: "chat-pending", cb: (p: PermissionRequest[]) => void): () => void;
}

export const CHANNELS = [
  "app:info",
  "app:openExternal",
  "app:openPath",
  "app:pickFiles",
  "app:pickFolder",
  "app:updateReady",
  "app:autoUpdates",
  "app:setAutoUpdates",
  "app:checkForUpdates",
  "app:betas",
  "app:setBetas",
  "app:restart",
  "app:showSettings",
  "app:showMain",
  "app:toggleFlyout",
  "app:copyText",
  "app:checkClaude",
  "app:installClaude",
  "app:finishWelcome",
  "setup:state",
  "setup:install",
  "setup:cancel",
  "setup:next",
  "setup:choose",
  "setup:bringIn",
  "setup:makeRepo",
  "setup:connect",
  "setup:skipSync",
  "setup:move",
  "setup:keepOther",
  "setup:openSync",
  ...GUIDE_CHANNELS,
  ...FOLLOW_CHANNELS,
  "list:sidebar",
  "list:conversations",
  "list:detail",
  "list:items",
  "list:markSeen",
  "list:search",
  "list:image",
  "list:inlineImage",
  "edit:apply",
  "sync:status",
  "sync:now",
  "sync:signIn",
  "sync:setPaused",
  "sync:openLog",
  "sync:setUploadQuiet",
  "sync:setLeaveOut",
  "cli:newChat",
  "chat:send",
  "chat:stop",
  "chat:cancelResume",
  "chat:goal",
  "chat:resumes",
  "chat:stopShell",
  "chat:setPrivate",
  "chat:copy",
  "chat:mcp",
  "chat:mcpAction",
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
  "project:place",
  "project:create",
  "project:open",
  "project:changeFolder",
  "project:rename",
  "project:remove",
  "project:show",
  "rest:compare",
  "rest:bring",
  "rest:keepOff",
  "rest:different",
  "rest:choose",
  "rest:undo",
  "rest:share",
  "rest:signIn",
  "project:group",
  "project:move",
  "project:sortOpen",
  "project:sortLook",
  "project:tidyLook",
  "project:tidyApply",
  "project:split",
  "project:renameGroup",
  "project:sortApply",
  "project:sortUndo",
  "server:list",
  "server:connect",
  "server:confirm",
  "server:cancel",
  "server:retry",
  "server:password",
  "server:setup",
  "server:signIn",
  "server:signInCode",
  "server:signInCancel",
  "server:folders",
  "server:openFolder",
  "server:remove",
  "server:answer",
  "server:asked",
  "server:pickKey",
  "settings:get",
  "settings:set",
  "settings:confirmBypass",
  "pet:get",
  "pet:set",
  "pet:open",
  "connections:list",
  "connections:came",
  "connections:asks",
  "connections:notNow",
  "connections:check",
  "connections:again",
  "connections:suggestions",
  "connections:search",
  "connections:logo",
  "connections:ideas",
  "connections:connect",
  "connections:other",
  "connections:signIn",
  "connections:cancel",
  "connections:remove",
  "connections:tools",
  "connections:setModel",
  "connections:tryIt",
  "percy:state",
  "percy:brief",
  "percy:set",
  "percy:write",
  "percy:image",
  "percy:react",
  "percy:signIn",
  "percy:retry",
  "percy:decide",
  "percy:cancelJob",
  "percy:startJob",
  "percy:undo",
  "percy:editPoint",
  "percy:stopEye",
  "percy:setBounds",
  "percy:addOrder",
  "percy:forgetOrder",
  "percy:endAway",
  "percy:plans",
  "percy:apps",
  "percy:browser",
  "phone:asking",
  "phone:answer",
  "percy:phoneStart",
  "percy:phoneYes",
  "percy:phoneNo",
  "percy:phoneRemove",
  "percy:phoneTest",
  "percy:setAwake",
  "percy:checkApps",
  "percy:againApp",
  "percy:open",
  "percy:snooze",
  "percy:hidden",
  "percy:hide",
  "percy:call",
  "percy:callEnd",
  "percy:callWords",
  "percy:callKey",
  "workspace:list",
  "workspace:switch",
  "workspace:openWindow",
  "workspace:add",
  "workspace:signIn",
  "workspace:rename",
  "workspace:team",
  "workspace:setTeam",
  "workspace:signInCode",
  "workspace:signInCancel",
  "workspace:signOut",
  "workspace:codexStatus",
  "workspace:codexSignIn",
  "workspace:codexSignInCancel",
  "workspace:importPlan",
  "workspace:importSizes",
  "workspace:keptChats",
  "workspace:syncKept",
  "workspace:importChats",
  "keys:list",
  "keys:save",
  "keys:setChats",
  "keys:remove",
  "keys:copy",
  "keys:importEnv",
  "codex:account",
  "codex:signIn",
  "codex:signOut",
  "codex:install",
  "codex:usage",
  "codex:claudeOnly",
  "agy:account",
  "agy:signIn",
  "agy:signOut",
  "agy:signInCancel",
  "agy:install",
  "agy:usage",
  "browser:state",
  "browser:focus",
  "browser:adopt",
  "browser:preferences",
  "browser:configure",
  "browser:passwords",
  "browser:savePassword",
  "devices:list",
  "devices:removePc",
  "devices:removePhone",
  "devices:rejoin",
  "browser:forgetPassword",
  "browser:resetPasswords",
  "browser:passwordSync",
  "browser:passwordJoin",
  "browser:passwordJoinConfirm",
  "browser:passwordAnswer",
  "browser:passwordRepublish",
  "browser:importPick",
  "browser:importRun",
  "browser:importCancel",
  "browser:exportPasswords",
  "browser:googleAccounts",
  "browser:googleAdd",
  "browser:googleSignOut",
  "browser:passwordApprove",
  "browser:passwordDecline",
  "browser:passwordRecoveryNew",
  "browser:passwordRecoveryConfirm",
  "browser:passwordRecoveryCancel",
  "browser:passwordRecoveryUse",
  "browser:answerSave",
  "browser:chooseLogin",
  "browser:open",
  "browser:navigate",
  "browser:back",
  "browser:forward",
  "browser:reload",
  "browser:select",
  "browser:close",
  "browser:setShown",
  "browser:stopAgent",
  "copy:can",
  "copy:get",
  "copy:diff",
  "copy:merge",
  "copy:discard",
  "auto:list",
  "auto:create",
  "auto:update",
  "auto:remove",
  "auto:run",
  "auto:reviewed",
  "workspace:disconnect",
  "workspace:reconnect",
  "composer:load",
  "composer:save",
] as const;

export type Channel = (typeof CHANNELS)[number];

export const EVENTS = ["phone-asking", "phones", "get-phone-app", "mode-switched", "index-changed", "sync-status", "chat-status", "chat-returned", "open-conversation", "settings-changed", "settings-section", "pet-changed", "percy", "percy-brief", "open-percy", "connections", "new-chat", "toast", "window-state", "chat-pending", "update-ready", "usage", "workspaces-changed", "signin-finished", "alert", "codex-account", "workspace-codex", "codex-usage", "agy-account", "chat-resume", "model-switched", "copy-changed", "automations-changed", "browser-state", "browser-shortcut", "setup", "servers", "server-ask", "server-asked", "server-signed-in", "sort-chats", "chats-sorted", "team-changed", "follow", "follow-said", "follow-open", "guide", "guide-accounts", "pairing"] as const;

/** What you set for an automation (the app adds its id, PC and times). */
export type AutomationInput = Omit<Automation, "id" | "createdAt" | "lastAt" | "machine">;

/** The browser's tabs, for its toolbar (main/browser/pane.ts). */
export interface BrowserPreferences {
  enabled: boolean;
  showForModels: boolean;
  chromeForClaude: boolean;
  /** Offer to save a password after you sign in (B6). */
  savePasswords: boolean;
  /** The app signs in for models with a saved password (B7). */
  signInForModels: boolean;
  /** Windows Hello before the app signs in for a model. */
  helloFirst: boolean;
  /** API keys marked for chats go to this workspace's chats as environment variables (Settings > Keys). */
  keysToChats: boolean;
  /** Copying a key's value in Settings > Keys asks for Windows Hello first. */
  helloToCopyKeys: boolean;
  /** Models open and read any site without asking; they click and type only where allowed (Figma A1). */
  readAnySite: boolean;
  /** In a chat on Auto, clicks and typing on allowed sites go ahead without asking (the fixed rules still ask). */
  actOnAuto: boolean;
  /** Not recommended: models click and type on every site, not only allowed ones (A2). */
  actOnAnySite: boolean;
  /** Not recommended: models may run their own scripts in pages (always asked, never on sign-in or payment pages). */
  allowScripts: boolean;
  /** Models never ask first, on any site, in any mode (not even before paying, buying or deleting). Off unless you tick that you understand. */
  noRestrictions: boolean;
  sites: { origin: string; access: "allow" | "block" }[];
}

export interface DeviceList {
  /** Another workspace's: its own window knows. */
  elsewhere: boolean;
  /** This PC was taken off, by which one and when. */
  removed: { by: string | null; at: string | null } | null;
  pcs: { slug: string; name: string; here: boolean; lastSeenAt: string | null; added: string | null; passwords: boolean; person: string | null }[];
  phones: { id: string; name: string; allowedAt: string; online: boolean }[];
}

/** Where a workspace's saved passwords stand between its PCs (B13, B14). `elsewhere`: open that workspace's window to sync them. */
export interface PasswordSyncStatus {
  elsewhere?: boolean;
  joined: boolean;
  othersHave: boolean;
  pcs: string[];
  /** A PC asking: its code once both PCs' numbers are in (null: this PC hasn't answered yet, or still waiting). */
  requests: { pcId: string; name: string; code: string | null; answered: boolean; answeredElsewhere: boolean; person?: string }[];
  /** How many passwords and keys the repository holds (sealed). */
  there?: { passwords: number; keys: number };
  /** Requests left out for their time: old ones, or a clock is wrong. */
  untimely?: number;
  /** This PC's clock is this far off GitHub's, in ms (only said when it stands in the way). */
  clockOff?: number | null;
  recovery: string | null;
  /** The recovery phrase in the repository was made by one of the workspace's PCs (false: someone else's; null: none, or this PC can't tell). */
  recoveryOk?: boolean | null;
  waiting: number;
  /** The keys in the repository aren't the ones this PC has: someone changed them, and nothing syncs. */
  tampered?: boolean;
  /** This PC asking to be let in: the code once a PC answers, and whether you've said it matches. */
  join?: { code: string | null; answeredBy: string | null; confirmed: boolean; expires: number; declined?: boolean } | null;
  offline: boolean;
  at: string | null;
  error?: string;
}

/** A chosen password file, as the window may see it: counts and names, never a password. */
export interface PasswordImportPreview {
  token: string;
  fileName: string;
  folder: string;
  source: string;
  total: number;
  already: number;
  unreadable: number;
}

/** An API key as the window may see it: never its value. */
export interface KeyInfo {
  id: string;
  name: string;
  chats: boolean;
  hint: string;
  created: string;
  /** Only the app uses it, for this: no chat can get it. */
  use?: "calls";
}

export type { ChatSource } from "./chat-import";

/** A saved sign-in as the window may see it: never its password. */
export interface SavedLoginInfo {
  id: string;
  origin: string;
  username: string;
  created: string;
  used: string | null;
  /** Chats on this PC sign in with it without asking. */
  quiet?: boolean;
}

/** Sites chats may sign in to without asking: https, with a real name, never this PC itself or one beside it (a chat could run the site there, and read the password). */
export const quietSite = (origin: string) => {
  if (!/^https:\/\//.test(origin)) return false;
  const host = new URL(origin).hostname.replace(/\.$/, "");
  return host.includes(".") && !/^\d+(\.\d+){3}$|\.(localhost|local|lan|internal|home\.arpa)$/i.test(host);
};

export type BrowserPreferenceChange =
  | { setting: "enabled" | "showForModels" | "chromeForClaude" | "savePasswords" | "signInForModels" | "helloFirst" | "keysToChats" | "helloToCopyKeys" | "readAnySite" | "actOnAuto" | "actOnAnySite" | "allowScripts" | "noRestrictions"; value: boolean }
  | { site: string; access: "allow" | "block" | null };

export interface LoginOffer {
  key: string;
  origin: string;
  step: "username" | "password";
  usernames: string[];
}

export interface BrowserState {
  scope: string;
  open: boolean;
  shown: boolean;
  tabs: { id: number; url: string; title: string; loading: boolean; agent: { company: "Anthropic" | "OpenAI" | "Google"; model: string; conversationId: string | null; state: "working" | "waiting" | "idle"; action: string | null; /** Who it is, when it isn't a chat's model (Percy). */ name?: string } | null; fillOffer?: LoginOffer | null; saveOffer?: { host: string; username: string; update: boolean } | null; notice?: string | null }[];
  activeId: number | null;
  canGoBack: boolean;
  canGoForward: boolean;
}
