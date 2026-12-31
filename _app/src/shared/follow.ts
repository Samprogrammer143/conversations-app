// Your projects' files on every PC, as the windows see them (main/follow/ipc.ts answers;
// renderer/features/Follow.tsx shows it. Figma S4b, P2, P2b, P5, P5b).

export type FollowKind = "ordinary" | "private" | "big";
/** "in": brought back, after it was left out. */
export type FollowChoice = "ordinary" | "private" | "out" | "in";

export interface FollowProject {
  id: string;
  label: string;
  /** A folder available for transfers, shortened for the screen. */
  folder: string | null;
  /** Here for chat, without a folder authorised for file transfers. */
  hasChatFolder?: boolean;
  /**
   * off: Pigeon doesn't save it. own: it has its own repository. saving, saved: Pigeon keeps its
   * files. waiting: it goes on by itself. stopped: it needs you. coming: on its way here. away: it
   * can be downloaded. only: its files are only on another PC.
   */
  state: "off" | "own" | "saving" | "saved" | "waiting" | "stopped" | "coming" | "away" | "only";
  why: string | null;
  /** When it was last the same as on GitHub. */
  at: string | null;
  /** Its files (null: not counted yet). */
  size: { files: number; bytes: number; private: number; big: number; minutes: number; /** Hours of upload: asked about first. */ huge: boolean } | null;
  /** Why it can't be added. */
  cannot: string | null;
  /** On its way: how far (0 to 1) and about how many seconds still, when that's known. */
  progress: { part: number | null; left: number | null } | null;
  /** Private files that differ on two PCs: yours stays until you choose. */
  asks: { path: string; pc: string }[];
  /** So many files are gone that Pigeon asks first: from here, before removing them elsewhere, or from GitHub, before removing them here. */
  gone: number | null;
  goneFrom: "here" | "there";
  /** same: is this folder that project? again: GitHub's copy was changed by something else, or is gone, is it saved afresh from here? first: the other PC hasn't sent it yet, does it go up from here? */
  ask: "same" | "again" | "first" | null;
  /** Locked files here whose locked copy is damaged: this PC's version can be saved instead. */
  lost: string[];
  /** Another program keeps this folder in sync as well (OneDrive): two at once make copies of copies. */
  syncedBy: string | null;
  /** Files that aren't through yet, or can't be on this PC. */
  held: { path: string; why: string }[];
  /** Another PC's versions, put beside yours. */
  beside: string[];
  /** Work on another PC that its own repository doesn't have yet. */
  unsaved: { pc: string; changed: number; ahead: number } | null;
  /** Only private chats are in it: it's never kept by itself. */
  quiet: boolean;
  /** You said it stays on this PC. */
  unticked: boolean;
  /** Its files are on this PC and nowhere else you'd reach them from (never without another PC, or GitHub). */
  onlyHere: boolean;
  /** One whose files aren't here (F1, F2), or have just come (F3). */
  files: {
    /** The PC that has them, as far as is known. */
    pc: string | null;
    /** Someone else's PC in your team has them, and none of yours. */
    theirs: string | null;
    /** You asked for them here: they come by themselves. */
    asked: boolean;
    /** The other PC is sending them now. */
    sending: boolean;
    /** That PC can't send them before you've said so there. */
    no: "big" | "wide" | "off" | null;
    /** They're here: how many. */
    came: number | null;
  };
}
export interface FollowView {
  /** "Keep your projects on every PC?" (K1): offered once, when there is something to keep. */
  everyday: { answer: "yes" | "no" | null; offer: boolean };
  /** no-keys: this PC has to be let in first (or there are no keys yet at all). */
  state: "ready" | "no-keys" | "no-store" | "offline";
  problem: string | null;
  /** The private repository is gone, or isn't as Pigeon left it: it can be made again, or put right, from here (mend). */
  lost: "gone" | "changed" | null;
  projects: FollowProject[];
  /** Private files go up only once there are two ways in. */
  safe: boolean;
  /** The PC seen last of the others, for the words on the screens. */
  otherPc: string | null;
  /** A new project can be saved on every PC from the start. */
  canSaveNew: boolean;
  /** Key files (.env) of projects with their own repository, that come locked. */
  keyFiles: { files: number; projects: string[] } | null;
}

/** What goes up from a project (P5b). Lists are cut at 500; the counts are whole. */
export interface FollowLook {
  id: string;
  label: string;
  counts: { ordinary: number; private: number; big: number; out: number };
  bytes: number;
  files: { path: string; size: number; kind: FollowKind; why: string | null; chosen: boolean }[];
  out: { path: string; why: string; yours: boolean }[];
  held: { path: string; why: string }[];
}

/** A project on its way to this PC (S4b). */
export interface BringRow {
  id: string;
  label: string;
  /** here: it's on this PC already. git: from its own repository. saved: Pigeon keeps its files. none: only its chats come. */
  from: "here" | "git" | "saved" | "none";
  /** Where it is, or goes, shortened for the screen. */
  shown: string | null;
  to: string | null;
  unsaved: { pc: string; changed: number; ahead: number } | null;
}
export interface KeptFile {
  id: string;
  project: string;
  path: string;
  at: string;
  why: "changed" | "removed";
  size: number;
}

type Said = Promise<{ ok: boolean; err?: string }>;
export interface FollowApi {
  view(): Promise<FollowView>;
  /** Counts the files of the projects that could be added (the view is told as each is done). */
  count(): Promise<void>;
  look(id: string, choices?: Record<string, FollowChoice>): Promise<FollowLook | { err: string }>;
  add(list: { id: string; choices: Record<string, FollowChoice> }[]): Said;
  stop(id: string): Said;
  choose(id: string, choices: Record<string, FollowChoice | null>): Said;
  answer(id: string, path: string, how: "mine" | "theirs" | "separate"): Said;
  allowGone(id: string): Said;
  confirm(id: string, what: "same" | "again" | "first"): Said;
  mend(): Said;
  sync(id?: string): Promise<void>;
  bringList(): Promise<BringRow[]>;
  /** Asks for a folder: for one project (the one it's in already, or where it goes), or for all of them (null). */
  bringPick(id: string | null): Promise<BringRow[] | null>;
  bring(ids: string[]): Said;
  /** "Bring them here": downloads them, or asks the PC that has them; then they come by themselves. */
  askOther(id: string): Said;
  /** Not any more. */
  cancelAsk(id: string): Said;
  /** Your answer to K1: these, and new ones from now on, never the unticked ones; or not now. */
  everyday(yes: boolean, list: { id: string; choices: Record<string, FollowChoice> }[], unticked: string[]): Said;
  /** A new project you want on this PC only. */
  leave(id: string): Said;
  kept(id: string): Promise<KeptFile[]>;
  putBack(keptId: string): Said;
  open(id?: string): Promise<void>;
}
const NAMES = ["view", "count", "look", "add", "stop", "choose", "answer", "allowGone", "confirm", "mend", "sync", "bringList", "bringPick", "bring", "askOther", "cancelAsk", "everyday", "leave", "kept", "putBack", "open"] as const satisfies readonly (keyof FollowApi)[];
export const FOLLOW_CHANNELS = NAMES.map((n) => `follow:${n}` as const);
export const followApi = (invoke: (channel: string, ...args: unknown[]) => Promise<any>) => Object.fromEntries(NAMES.map((n) => [n, (...args: unknown[]) => invoke(`follow:${n}`, ...args)])) as unknown as FollowApi;
