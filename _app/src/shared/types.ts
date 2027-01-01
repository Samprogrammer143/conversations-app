// Data shared between the main process and the window. Everything here crosses
// the IPC boundary as plain JSON.

export type Theme = "system" | "light" | "dark";

/** A project as the sidebar shows it: one per git repository, plus folders outside git. */
export interface ProjectSummary {
  id: string; // "github.com/owner/repo" or "folder:<key>"
  label: string;
  kind: "repo" | "home" | "folder";
  count: number;
  /** Where this project lives on this PC, if it does. */
  folder: string | null;
  /** Some of its conversations are in this PC's Claude folder. */
  onThisPc?: boolean;
  /** Added here (New project, Open a folder), so it shows with no chats too. */
  added: boolean;
  /** Shown on pointing at it: its folder ("Documents\Pigeon\Summer charters"), or that this PC doesn't have it. */
  where: string | null;
  /** Its own folder as it's shown; null when it has none here. */
  path: string | null;
  /** It is a folder on one of your servers. */
  server?: { id: string; name: string; gone: boolean };
  /** The group it's under in the sidebar (null: none). The same on all your PCs. */
  group?: string | null;
  /** Its folder isn't on this PC, and whether there is a repository to download it from. */
  away?: boolean;
  canDownload?: boolean;
  /** The projects that were combined with it. */
  combined?: { id: string; label: string }[];
}

/** Chats that aren't in a project, sorted by Pigeon's best guess (Figma P3): why they're together, and where they'd go. */
export interface SortGroup {
  why: "files" | "like" | "theme" | "claude" | "unsure";
  /** Why, in Claude's own words. */
  reason?: string;
  /** The project they'd go to (files, like). */
  projectId: string | null;
  /** What a theme is about, and the name of the project it would get. */
  about?: string;
  newName?: string;
  /** `from`: the project it is in now, when that isn't where it belongs. */
  chats: { id: string; title: string; from?: string }[];
}
/** Where one chat goes: a project's id, a new project's name, or neither (it stays). */
export interface SortChoice {
  chatId: string;
  projectId?: string;
  newName?: string;
}

/** Who made the suggestions: an AI (`who`: "Claude", "ChatGPT", "Gemini"), or Pigeon's own comparing of words and why no AI did. */
export interface SuggestedBy {
  by: "ai" | "words";
  who?: string;
  /** So many chats there was no room for: it never saw them. */
  unread?: number;
  problem?: string;
}
/** "Tidy up projects" (Figma T2): what could be done, a line each. Nothing is changed by it. */
export interface TidyLook extends SuggestedBy {
  /** Which look it was: given back with the choice. */
  look?: number;
  /** Projects that go into another (`to`), or into a new one. */
  combine: { projects: { id: string; label: string; count: number }[]; to?: string; newName?: string; reason: string }[];
  /** Chats that aren't in a project. */
  chats: SortGroup[];
  /** Projects you seem to have finished with: their chats would be archived. */
  archive: { id: string; label: string; count: number; reason: string }[];
  rename: { id: string; label: string; name: string; reason: string }[];
  /** Projects with nothing in them. */
  off: { id: string; label: string }[];
  /** Projects that belong under one name in the sidebar: ids, and names of new ones. */
  groups: { name: string; ids: string[]; news: string[] }[];
}
/** What was chosen of it. */
export interface TidyChoice {
  combine?: { id: string; to?: string; newName?: string }[];
  chats?: SortChoice[];
  /** Off the list; its chats, if it has any, are in no project then. */
  off?: string[];
  /** Off the list with their chats archived: still found by searching, and back when one is unarchived. */
  archive?: string[];
  rename?: { id: string; name: string }[];
  /** The look (TidyLook) it was chosen from. */
  look?: number;
  groups?: { name: string; ids: string[]; news: string[] }[];
}

export interface DeviceSummary {
  name: string;
  isThisPc: boolean;
  /** Last time this PC synced, as far as GitHub knows. */
  lastSeenAt: string | null;
  engine: number | null;
  app: string | null;
  claudeCode: string | null;
  /** "current" | "old-sync" (needs the upgrade) | "unknown" */
  status: "current" | "old-sync" | "unknown";
  color: TileColor;
  glyph: "monitor" | "laptop";
}

export type TileColor = "blue" | "indigo" | "purple" | "pink" | "orange" | "teal" | "green" | "graphite" | "brown";

export interface ConversationRow {
  id: string;
  title: string;
  /** Last line of Claude's latest reply (or the latest prompt), for the list. */
  preview: string;
  projectId: string;
  projectLabel: string;
  /** The folder name it was filed under on GitHub (e.g. a worktree folder). */
  folderLabel: string | null;
  /** Works in its own copy of the project (open). */
  ownCopy?: boolean;
  lastAt: string | null; // newest entry
  startedAt: string | null;
  lastPc: string | null;
  pcs: string[];
  prompts: number;
  bytes: number;
  pinned: boolean;
  archived: boolean;
  /** The ids of its tags (see TagInfo); a tag that was deleted may still be listed, so check it against the sidebar's tags. */
  tags: string[];
  /** Changed on another PC since you last opened it. */
  updated: boolean;
  /** Written to in the last two minutes (a session is running). */
  live: boolean;
  /** Running in this app right now. */
  runningHere: boolean;
  onThisPc: boolean;
  cwd: string | null;
  /** The model the conversation last used. */
  model: string | null;
  /** Its folder is on this server of yours. */
  server?: string;
  /** Kept on this PC only: never uploaded. */
  private?: boolean;
  /** You may keep it private (you started it, in a team's workspace). */
  canHide?: boolean;
  /** Who started it, in a team of more than one; null: nobody knows. */
  starter?: PersonRef | null;
  /** You follow it: someone else's chat whose news you hear. */
  followed?: boolean;
}

/** The message a copied one was copied from. */
export interface CopiedFrom {
  chat: string;
  uuid: string;
}

/** Someone in a team's workspace. */
export interface PersonRef {
  id: string;
  name: string;
  color: TagColor;
  /** It's you. */
  me: boolean;
}

/** A person as the sidebar and Settings list them. */
export interface PersonSummary extends PersonRef {
  /** Their PCs' names. */
  pcs: string[];
  /** Chats they started (not archived). */
  count: number;
}

/** Who uses the workspace (Settings > People, the first question of a new one). */
export interface TeamInfo {
  on: boolean;
  /** Names and people show: more than one person, and this PC knows whose it is. */
  active: boolean;
  /** Whose PC this is; null until you've said. */
  me: PersonRef | null;
  people: PersonSummary[];
  /** The repository's page on GitHub, to add someone. */
  repoUrl: string | null;
  /** The sync engine here knows people. */
  supported: boolean;
}

/** Someone replying in a chat right now, or that nobody can tell (Figma T9, T10). */
export type ChatTurn =
  /** `mine`: it's you, on another PC of yours. `saving`: the reply is done and on its way here. */
  | { state: "theirs"; name: string; pc: string; mine: boolean; saving: boolean }
  | { state: "unknown" };

export type ListFilter = "all" | "updated" | "live";

/** A tag's colour: one of the app's eight. */
export const TAG_COLORS = ["blue", "orange", "green", "purple", "red", "teal", "yellow", "grey"] as const;
export type TagColor = (typeof TAG_COLORS)[number];

/** A tag you made: its name and colour, and how many chats (not archived) have it. */
export interface TagInfo {
  id: string;
  name: string;
  color: TagColor;
  count: number;
}

export interface ListQuery {
  scope:
    | { kind: "all" }
    | { kind: "pinned" }
    | { kind: "project"; id: string }
    | { kind: "device"; name: string }
    | { kind: "tag"; id: string }
    | { kind: "person"; id: string }
    | { kind: "archived" };
  filter: ListFilter;
}

export interface ListResult {
  rows: ConversationRow[];
  counts: { all: number; updated: number; live: number };
}

export interface SidebarData {
  total: number;
  pinned: number;
  archived: number;
  projects: ProjectSummary[];
  /** Nothing is under it any more; phones with an older app still read it. */
  otherFolders: { count: number; ids: string[] };
  devices: DeviceSummary[];
  /** Every tag, by name. */
  tags: TagInfo[];
  pcCount: number;
  /** The team's people, you first; missing with only one. */
  people?: PersonSummary[];
}

// ------------------------------------------------------------------ transcript

export interface ImageRef {
  /** Opaque key the main process can resolve back to the image bytes. */
  key: string;
  mediaType: string;
}

/**
 * An image shown in the chat under a step or a reply: one kept in the transcript (a tool's
 * image, by `key`, as ImageRef) or a file on disk the turn made or named (by `path`).
 */
export interface InlineImage {
  /** For list:image: an image kept in the transcript. */
  key?: string;
  /** The file, whole (the main process decides whether it may be read). */
  path?: string;
  mediaType: string;
}

export type ToolKind =
  | "read"
  | "search"
  | "edit"
  | "write"
  | "command"
  | "web"
  | "mcp"
  | "agent"
  | "plan"
  | "skill"
  | "question"
  | "other";

export interface ToolCall {
  id: string;
  name: string;
  kind: ToolKind;
  /** Short human label, e.g. "lib/seasons.ts" or "npm test". */
  label: string;
  /** Plain-language detail (the command, the URL, the query). */
  detail: string | null;
  /** First part of the result, for the expanded view. */
  resultPreview: string | null;
  isError: boolean;
  /** You said no to it (in the app or in Claude Code). */
  denied?: boolean;
  /** Stopped while it ran (Esc or Stop). */
  interrupted?: boolean;
  /** No result yet: waiting for approval, running, or cut off. Never shown as done. */
  pending?: boolean;
  /** Server label for MCP tools ("Figma", "PostHog"). */
  server?: string;
  diff?: DiffBlock | null;
  question?: { question: string; answer: string | null } | null;
  /** A start_agent call (Pigeon's tool for starting another model): what it asked for and what came back. */
  agent?: { model: string; prompt: string; name: string | null; wait: boolean; result: string | null } | null;
  /** Images it made or named (a .png it wrote, a screenshot it returned), shown under it. */
  images?: InlineImage[];
}

export interface DiffLine {
  kind: "context" | "add" | "del";
  text: string;
}

export interface DiffBlock {
  path: string;
  additions: number;
  removals: number;
  lines: DiffLine[];
  /** True when lines were left out to keep the block short. */
  truncated: boolean;
  /** A new file rather than an edit. */
  created?: boolean;
}

export type TranscriptItem =
  | { kind: "day"; seq: number; date: string }
  | { kind: "user"; seq: number; uuid: string; ts: string | null; text: string; images: ImageRef[]; pc: string | null; queued?: boolean; by?: PersonRef; from?: CopiedFrom }
  /** `images`: image files the reply names (a path, a markdown image) that no step before it showed. */
  | { kind: "text"; seq: number; uuid: string; ts: string | null; markdown: string; images?: InlineImage[] }
  /** A slash command or skill you ran (/context, /mcp reconnect x, /simplify), and what Claude Code printed for it. */
  | { kind: "command"; seq: number; uuid: string; ts: string | null; name: string; args: string; output: string | null; pc: string | null; by?: PersonRef; from?: CopiedFrom }
  /** A "!" command you ran (in the app or a terminal) and what it printed. */
  | { kind: "shell"; seq: number; uuid: string; ts: string | null; command: string; stdout: string | null; stderr: string | null; pc: string | null; by?: PersonRef; from?: CopiedFrom }
  | { kind: "tools"; seq: number; uuid: string; ts: string | null; summary: string; icons: ToolKind[]; calls: ToolCall[]; diffs: DiffBlock[] }
  | { kind: "thinking"; seq: number; uuid: string; ts: string | null; durationMs: number | null }
  | { kind: "meta"; seq: number; ts: string | null; model: string | null; pc: string | null; durationMs: number | null }
  | { kind: "notice"; seq: number; ts: string | null; tone: "info" | "error"; title: string; body: string | null }
  /** A summary point: Claude Code's compaction, or a handoff brief written when you switched models. */
  | { kind: "compact"; seq: number; ts: string | null; handoff?: { from: string; brief: string } }
  | { kind: "parts"; seq: number; ts: string | null; label: string }
  | { kind: "part"; seq: number; ts: string | null; label: string };

/** An automation (Figma A1/A2): a prompt that runs on a schedule, on one PC. */
export interface Automation {
  id: string;
  name: string;
  prompt: string;
  schedule: import("./schedule").Schedule;
  model: string;
  projectId: string | null;
  folder: string | null;
  /** Each run works in its own copy (a git worktree) until you merge it. */
  ownCopy: boolean;
  /** At its plan's usage limit, the run carries on with the other company's matching model. */
  switchOnLimit: boolean;
  permissionMode: "default" | "acceptEdits" | "plan" | "auto";
  /** "needs": only when it needs you (an OK, or it stopped); "always": every run too; "never". */
  tellMe: "always" | "needs" | "never";
  paused: boolean;
  /** The PC it runs on. */
  machine: string;
  /** It is on another PC of yours: only to look at here. */
  away?: true;
  createdAt: string;
  /** The last time it was due (run or skipped). */
  lastAt: string | null;
}

export interface AutomationRun {
  id: string;
  automationId: string;
  at: string;
  endedAt: string | null;
  conversationId: string | null;
  state: "running" | "waiting" | "done" | "failed" | "skipped";
  /** "Fixed 2 failing tests", "Skipped: Home PC was off". */
  summary: string | null;
  files: number | null;
  durationMs: number | null;
  /** The model it moved to at a usage limit. */
  switchedTo: string | null;
  /** You opened it (runs to review). */
  reviewed: boolean;
}

/** A chat's own copy (Figma W1/W2): its merge bar, header and review. */
export interface OwnCopyState {
  state: "open" | "merged" | "discarded";
  branch: string;
  /** The branch it started from and merges into. */
  base: string;
  /** The project's folder name. */
  project: string;
  /** What it changed (open copies). */
  files: { file: string; added: number; removed: number; binary?: boolean }[] | null;
  /** Would it merge by itself now? null: can't tell. */
  mergesCleanly: boolean | null;
  conflicts: string[];
  endedAt: string | null;
  /** Files merged (merged copies). */
  fileCount: number | null;
}

export interface ConversationDetail {
  row: ConversationRow;
  /** "Last on Uni PC · website-home · 2 prompts" */
  subtitle: string;
  totalItems: number;
  /** Older items are still being read from disk. */
  partial: boolean;
  bytes: number;
  folder: string | null;
  canContinue: boolean;
  /** The project of the folder it runs in; its own (row.projectId) can be another, when you moved it there. */
  runsIn?: string;
  /** Another PC changed it in the last 2 minutes. */
  alsoOpenOn: { pc: string; at: string } | null;
  /** Someone else's chat, and nothing in it is from you yet (Figma T8). */
  theirs?: boolean;
  /** Someone is replying in it now, or nobody can tell. */
  turn?: ChatTurn | null;
  /** How full the context was at the last reply, when the model's window is known. */
  contextPercent: number | null;
}

export interface ItemsPage {
  items: TranscriptItem[];
  /** Sequence number of the first item returned; 0 means the start was reached. */
  firstSeq: number;
  total: number;
}

// ------------------------------------------------------------------ search

export interface SearchHit {
  id: string;
  title: string;
  projectLabel: string;
  lastPc: string | null;
  /** Who started it, in a team of more than one. */
  starter?: PersonRef | null;
  lastAt: string | null;
  /** Matched text with the match wrapped in \u0001 … \u0002. */
  snippet: string | null;
  field: "title" | "prompt" | "reply" | "tool";
}

export interface SearchResult {
  query: string;
  hits: SearchHit[];
  /** A close spelling that has hits, when this query has none. */
  suggestion: { text: string; count: number } | null;
  searchedConversations: number;
  pcCount: number;
  tookMs: number;
}

// ------------------------------------------------------------------ sync

export type SyncPhase = "idle" | "checking" | "downloading" | "uploading" | "offline" | "signin" | "attention" | "paused" | "not-set-up" | "public";

export interface SyncActivity {
  at: string;
  kind: "uploaded" | "downloaded" | "saved" | "kept-both" | "failed" | "edit";
  text: string;
}

export interface SyncStatus {
  /** "offline": GitHub isn't answering, for whatever reason (see noNetwork). "signin": GitHub refuses this PC's login. */
  phase: SyncPhase;
  /** This PC has no network at all, so Claude can't answer either. */
  noNetwork: boolean;
  /** Chats this PC can't upload: one entry in them is too big for GitHub even on its own. */
  tooBigIds?: string[];
  machine: string;
  /** "2 of 3 PCs up to date" */
  headline: string;
  /** "Laptop needs the new sync" / "Last synced 14:52" */
  detail: string;
  lastSyncAt: string | null;
  nextCheckInMs: number | null;
  pendingUploads: number;
  failingSince: string | null;
  lastError: string | null;
  repoSizeBytes: number | null;
  repoWebUrl: string | null;
  /** Seconds the hooks wait after a reply before uploading; null on an older sync engine. */
  uploadQuietSeconds: number | null;
  /** What this PC leaves out of its uploads; null on an older sync engine. */
  leaveOut: { images: boolean; logs: boolean } | null;
  /** The cloud folder (OneDrive or similar) this PC's ~/.claude is synced by, or null when it isn't. */
  cloudSyncedClaudeDir: string | null;
  devices: DeviceSummary[];
  recent: SyncActivity[];
  paused: boolean;
}

// ------------------------------------------------------------------ app

export interface AppInfo {
  version: string;
  machine: string;
  platform: string;
  claude: { found: boolean; version: string | null; path: string | null; signedIn: boolean | null; defaultModel: string | null };
  syncSetUp: boolean;
  repo: string | null;
  firstRun: boolean;
  windowsTerminal: boolean;
  /** The page a phone gets the app from (null: it isn't public yet, so nothing offers it). */
  phonePage: string | null;
}

export interface Settings {
  theme: Theme;
  windowMaterial: "mica" | "solid";
  syncAutomatically: boolean;
  checkWhileOpenSeconds: number;
  checkFromTraySeconds: number;
  uploadDelay: "after-quiet" | "fast";
  keepResumeUpToDate: boolean;
  startAtLogin: boolean;
  showArchived: boolean;
  defaultModel: string | null;
  defaultPermissionMode: "default" | "acceptEdits" | "plan" | "auto";
  /** Read-only. This workspace's confirmed choice on this PC for new personal chats. */
  readonly bypassNewChats?: true;
  /** When a plan's usage limit is reached, the chat carries on with the other company's matching model. */
  switchOnLimit: boolean;
  /** When every plan is at its limit, the chat carries on by itself when the first one resets. */
  carryOnAtReset: boolean;
  /** New and imported chats go to the project they are about by themselves (auto-sort.ts). */
  sortNewChats: boolean;
  /** Switching to another company's model: it reads the whole chat, starts from a handoff brief the model you leave writes, or you choose each time. */
  switchHandover: "whole" | "handoff" | "ask";
  /** Persistent mode: the most tokens one goal may use before it stops (0: no limit). */
  goalTokenBudget: number;
  /** Codex also follows your CLAUDE.md instructions (Settings > Chats). */
  shareInstructions: boolean;
  /** Codex also gets your Claude Code MCP servers (Settings > Chats). */
  shareTools: boolean;
  /** Chat agents may start agents on other models (Settings > Chats > Agents). */
  agentsStartModels: boolean;
  /** ...on Claude's models, on OpenAI's and on Google's (one switch per company). */
  agentsStartClaude: boolean;
  agentsStartOpenAI: boolean;
  agentsStartGoogle: boolean;
  folders: Record<string, string>;
  /** Projects added on this PC (New project, Open a folder), newest first: in the sidebar before their first chat. */
  projects: string[];
  /** Names given to projects here (project id -> name); the folder keeps its own. */
  projectNames: Record<string, string>;
  welcomed: boolean;
  /** When the licence and the Claude plan's terms were accepted on the welcome screen (null: not yet). */
  termsAcceptedAt: string | null;
  /** The Microsoft Store version's first screens have been gone through. */
  storeSetupDone: boolean;
  /** Just moved here from the website's version: the next start shows where to remove that one. */
  removeOther: boolean;
}

// ------------------------------------------------------------------ first screens (the Store's version)

/** What a company's models run on; Pigeon needs one of them. */
export type ChatToolId = "claude" | "codex" | "agy";
export type SetupToolId = "git" | "node" | ChatToolId;
/** Earlier chats on this PC, by the folder they were had in. */
export interface EarlierProject {
  others?: Partial<Record<import("./chat-import").OtherSource, number>>;
  folder: string;
  name: string;
  /** Its folder as it's shown ("Documents\Exclusive Gulets\project"). */
  shown: string;
  claude: number;
  codex: number;
}
export interface SetupTool {
  /** "parts": Pigeon's own, which a Store package can't bring (its updates, Claude's Agent SDK). */
  id: SetupToolId | "parts";
  state: "here" | "missing" | "waiting" | "installing" | "installed" | "failed";
  /** Why it didn't install. */
  why?: string;
}
export interface SetupState {
  screen: "other" | "tools" | "installing" | "failed" | "import" | "sync" | "done";
  tools: SetupTool[];
  /** Who you want to chat with, of those this PC lacks. */
  chosen: ChatToolId[];
  /** The chats already on this PC (null: still being looked for). */
  earlier: EarlierProject[] | null;
  earlierIssues?: import("./chat-import").OtherSource[];
  busy: "make" | "connect" | "restart" | "move" | "open" | "stopping" | "import" | null;
  error: string | null;
  /** How far the move from the website's version is, in percent. */
  progress: number | null;
  /** Opened again from Settings, to set up sync. */
  later: boolean;
}

// ------------------------------------------------------------------ chat

/** An image attached to a message: pasted, dropped or picked. Sent to Claude as an image block. */
export interface Attachment {
  name: string;
  mediaType: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
  /** Base64, without a data: prefix. */
  data: string;
}

export interface PermissionRequest {
  requestId: string;
  conversationId: string;
  toolName: string;
  title: string;
  /** "PowerShell · in website · Home PC" */
  context: string;
  /** Command or file contents to show in the card. */
  body: string | null;
  /** Plain-language consequence, e.g. "It can't be undone." */
  consequence: string | null;
  destructive: boolean;
  allowAlways: boolean;
  createdAt: string;
  /** Claude asks you something (AskUserQuestion): answered with the question card, not Allow/Deny. */
  questions?: ClaudeQuestion[];
  /** Starting an agent on another model: the card shows that company's mark. */
  mark?: "Anthropic" | "OpenAI" | "Google";
}

/** One of Claude's questions: pick an option (or several), or write your own answer. */
export interface ClaudeQuestion {
  /** Exactly as Claude asked it: the answer is filed under this text. */
  question: string;
  /** A short label, e.g. "Approach". */
  header: string;
  multiSelect: boolean;
  options: { label: string; description: string; preview: string | null }[];
}

/** What kind of work the tool in use is (files, looking things up, commands, a browser). */
export type Doing = "write" | "read" | "run" | "browse" | "other";

export type ChatState = "idle" | "starting" | "thinking" | "running-tool" | "writing" | "waiting-approval" | "stopped" | "error";

/** An agent Claude started in a chat, from what Claude Code reports while the app runs it. */
export interface AgentRun {
  id: string;
  /** Its task: "Göcek research". */
  description: string;
  type: string | null;
  status: "running" | "finished" | "failed" | "stopped";
  /** Running: what it is doing now. Failed: why. */
  line: string | null;
  steps: number;
  startedAt: number;
  endedAt: number | null;
  /** Started on a model of its own (start_agent, or Codex's own sub-agents): which one. */
  model?: string | null;
  modelLabel?: string | null;
  company?: "Anthropic" | "OpenAI" | "Google" | null;
  /** start_agent: what it was asked, and whether the caller waits for it. */
  prompt?: string | null;
  wait?: boolean;
  /** false: it can't be stopped from the app yet (a Codex sub-agent whose turn isn't known). */
  canStop?: boolean;
  /** Not one agent but a workflow: a script of Claude's that runs many, in stages. */
  workflow?: Workflow;
}

export interface Workflow {
  /** What it does, in Claude's words. */
  about: string | null;
  phases: { index: number; title: string }[];
  /** The ones it has started so far (how many there will be isn't known while it runs). */
  agents: WorkflowAgent[];
}

export interface WorkflowAgent {
  index: number;
  /** Its log's name (null until it has one). */
  id: string | null;
  label: string;
  phase: number | null;
  model: string | null;
  status: "waiting" | "running" | "finished" | "failed" | "stopped";
  /** Running: what it is doing now. Failed: why. */
  line: string | null;
  steps: number;
  startedAt: number | null;
  endedAt: number | null;
}

export interface AgentStep {
  id: string;
  kind: ToolKind;
  /** "Read", and "Reading" while it runs. */
  verb: string;
  verbNow: string;
  what: string;
  pending: boolean;
  error: boolean;
  seconds: number | null;
}

/** What an agent was asked, has done and found, from the log it keeps. */
export interface AgentDetail {
  brief: string | null;
  /** The newest steps (up to 500). */
  steps: AgentStep[];
  total: number;
  report: string | null;
}

export interface ChatStatus {
  conversationId: string;
  state: ChatState;
  /** "Reading lib/seasons.ts" */
  activity: string | null;
  /** While a tool runs: its kind. */
  doing?: Doing | null;
  model: string | null;
  permissionMode: string;
  contextPercent: number | null;
  queued: string[];
  /** kind "auth": Claude Code's sign-in has expired or is missing (the card offers Sign in); "limit": the plan's usage limit is reached. */
  error: { title: string; body: string; kind?: "auth" | "limit"; /** The chat's server, when the sign-in is needed there. */ server?: string } | null;
  permission: PermissionRequest | null;
  /** This PC was away from the chat's server between these two times, while the model carried on there. */
  away?: { since: string; until: string } | null;
  /** Text Claude is writing right now (streamed). */
  streamingText: string;
  /** Tokens Claude has written so far this turn, while it runs. */
  turnTokens: number | null;
  /** The agents this session has started, running or ended. */
  agents?: AgentRun[];
  /** Persistent mode (Codex goals): what the chat is working towards, and how far it has got. */
  goal?: ChatGoal | null;
}

/** A workspace: one Claude account, with its own conversations and sync repository. */
export interface WorkspaceInfo {
  id: string;
  name: string;
  /** Its conversations repository (none for the first workspace). */
  remote: string | null;
  /** Set up on this PC; otherwise only another PC has it (it can be set up here). */
  setUp: boolean;
  signedIn: boolean;
  /** Left out of Conversations on this PC (its Claude Code chats stay as they are). */
  disconnected: boolean;
  /** The Claude account it is signed in with, when Claude Code says. */
  account?: string | null;
  /** Open in another window on this PC (its own copy of the app). */
  openElsewhere?: boolean;
}

/** One MCP server as Claude Code reports it, for the /mcp panel. */
export interface McpServerInfo {
  name: string;
  status: "connected" | "failed" | "needs-auth" | "pending" | "disabled";
  /** "user", "project", "local", "claudeai", "plugin"… */
  scope: string | null;
  toolCount: number;
  error: string | null;
  /** "stdio", "http", "sse", "claudeai-proxy"...: http and sse servers (and claude.ai connectors) can use a sign-in. */
  transport: string | null;
  /** Its tools, for the server's details (connected servers only). */
  tools: { name: string; description: string | null }[];
}

/** What a /mcp panel action did. A sign-in gives the provider's page (already opened in the browser). */
export interface McpActionResult {
  ok: boolean;
  err?: string;
  servers?: McpServerInfo[];
  /** signin: the provider's sign-in page; null when the server needed nothing. */
  url?: string | null;
  /** signin: Claude Code on this PC waits for the browser to come back (otherwise the sign-in finishes on the provider's site). */
  callbackExpected?: boolean;
  /** signin: the page was opened in the browser (only secure https pages are opened by themselves). */
  opened?: boolean;
}

/** The /mcp panel's contents. `live`: the chat's Claude Code is running in the app, so servers can be reconnected. */
export interface McpPanelData {
  live: boolean;
  servers: McpServerInfo[];
  /** Why the chat's Claude Code couldn't be started (shown under the list). */
  note?: string;
}

/** The model, effort and permission mode picked for one chat. */
export interface ComposerPrefs {
  model?: string;
  effort?: Effort;
  mode?: "default" | "acceptEdits" | "plan" | "auto" | "bypassPermissions";
  /** Alert mode: this chat comes to the front of the screen when it finishes or needs you (on this PC). */
  alert?: boolean;
  /** A new chat works in its own copy (a git worktree on a new branch). */
  ownCopy?: boolean;
  /** Persistent mode (Codex models): the next message becomes a goal. */
  persistent?: boolean;
}

/** What the composer keeps per chat (conversation id, or "new:<folder or project>"). */
export interface ComposerState {
  /** Messages written and not sent yet. */
  drafts: Record<string, string>;
  prefs: Record<string, ComposerPrefs>;
}

/** One plan usage window under the sidebar, as Claude Code's /usage reports it. */
export interface UsageMeter {
  /** "session", "week", "week:fable" */
  key: string;
  /** "Current session", "Weekly · All models", "Weekly · Fable" */
  label: string;
  /** 0 to 100 */
  percent: number;
  /** ISO time the window resets, when known. */
  resetsAt: string | null;
}

/** The plan's usage meters; null when the account has no plan limits (an API key). */
export interface PlanUsage {
  /** When Claude Code reported them (ms). */
  at: number;
  plan: string | null;
  meters: UsageMeter[];
}

/** Codex on this PC and the ChatGPT account it is signed in with (Settings > Accounts). */
export interface CodexAccount {
  installed: boolean;
  version: string | null;
  path: string | null;
  signedIn: boolean;
  email: string | null;
  /** "plus", "pro", "free"… as Codex says. */
  plan: string | null;
  /** Codex couldn't be asked (it didn't start). */
  error?: string;
}

/** A Codex goal (Persistent mode): it keeps working towards the objective across turns, resting between checks. */
export interface ChatGoal {
  objective: string;
  /** "active" (working, or resting between checks), "paused", "blocked", "usageLimited", "budgetLimited", "complete". */
  status: string;
  /** A turn is running for it now (otherwise, while active, it is resting). */
  working: boolean;
  tokensUsed: number;
  tokenBudget: number | null;
  timeUsedSeconds: number;
}

/** Antigravity on this PC and the Google account it is signed in with (Settings > Accounts). */
export interface AgyAccount {
  installed: boolean;
  version: string | null;
  signedIn: boolean;
  /** It couldn't be asked: that isn't signed out. */
  unknown?: boolean;
  email: string | null;
}

/** A model in the composer's menu, as Claude Code offers it to this account. */
export interface ModelChoice {
  value: string;
  label: string;
  hint: string;
  current: boolean;
  /** Whose model it is, from the list it came in (Claude Code's or Codex's), not from its name. */
  company?: "Anthropic" | "OpenAI" | "Google";
  /** Effort levels the model takes; empty when it has none. */
  efforts?: Effort[];
}

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

/** A slash command or skill, as Claude Code offers it in a folder. */
export interface SlashCommandInfo {
  name: string;
  description: string;
  argumentHint: string;
  builtin: boolean;
  /** Other names that run it ("/cost" for "/usage"). */
  aliases?: string[];
}

// ------------------------------------------------------------------ your own servers

/** How Pigeon signs in to a server: with an SSH key (or whatever your SSH settings say), or a password. */
export type ServerAuth = "key" | "password";

/** The three programs Pigeon puts on a server: Claude Code, Codex and Antigravity. */
export type ServerTool = "claude" | "codex" | "agy";

/** A folder on a server that is a project here. */
export interface ServerFolder {
  /** Its project's id. */
  projectId: string;
  /** Its stand-in on this PC: what chats have as their folder. */
  dir: string;
  /** On the server: in full, and as it is shown ("~/code/api"). */
  path: string;
  shown: string;
  /** "api" */
  name: string;
}

/** One of your own servers, as the window shows it. */
export interface ServerInfo {
  id: string;
  name: string;
  /** What you typed ("sam@203.0.113.10"). */
  address: string;
  auth: ServerAuth;
  /** "lost": it was there and can't be reached now. */
  state: "off" | "connecting" | "on" | "lost";
  /** Since when it can't be reached. */
  lostAt: string | null;
  /** What it needs from you before it can connect. "password": it asked something nobody was there to answer. */
  needs: "confirm" | "changed" | "refused" | "password" | null;
  err: string | null;
  os: string | null;
  user: string | null;
  home: string | null;
  tools: Record<ServerTool, boolean> | null;
  setup: {
    /** What is being done now. */
    step: "node" | "helper" | "tools" | null;
    /** Tools that couldn't be installed, with the reason. */
    failed: Partial<Record<ServerTool, string>>;
    /** Null: not asked yet. */
    signedIn: Partial<Record<ServerTool, { in: boolean; who: string | null }>> | null;
  };
  folders: ServerFolder[];
}

export type ServerConnected =
  | { ok: true; id: string }
  /** Never seen before: check its fingerprint first. */
  | { ok: false; id: string; fingerprint: { type: string; sha256: string } }
  | { ok: false; id?: string; err: string; needs?: ServerInfo["needs"] };

/** Something ssh asks while it connects: a code, a passphrase. */
export interface ServerAsk {
  id: string;
  server: string;
  question: string;
  secret: boolean;
}

export interface ServerSignIn {
  ok: boolean;
  err?: string;
  /** The page to sign in on (it is opened). */
  url?: string;
  /** The code to type on that page. */
  code?: string;
  /** The page gives a code to paste into Pigeon. */
  takesCode?: boolean;
}

export type ServerFolders = { ok: true; path: string; shown: string; up: string | null; upShown: string | null; git: boolean; folders: { name: string; git: boolean }[] } | { ok: false; err: string };
