// The guided setup, as its windows see it (main/setup/guide-ipc.ts answers; features/setup shows it).
import type { PasswordSyncStatus } from "./api";

export const GUIDE_STEPS = ["accounts", "chats", "apps", "keys", "projects", "rest"] as const;
export type GuideStepId = (typeof GUIDE_STEPS)[number];
export type GuideStepState = "done" | "skipped" | "waiting";
/** What brings you here (S1). */
export type GuideWhy = "new" | "another" | "invited";
export type GuideCompany = "claude" | "chatgpt" | "gemini";

export interface GuideAccount {
  id: GuideCompany;
  /** It was looked at (until then it's just not known yet). */
  checked: boolean;
  /** The program it runs on is here (Claude Code, Codex, Antigravity). */
  installed: boolean;
  version: string | null;
  /** "unknown": it couldn't be checked, which isn't signed out. */
  state: "in" | "out" | "unknown";
  email: string | null;
  /** A sign-in or an install under way, started here. */
  busy: "installing" | "browser" | "terminal" | null;
  /** The sign-in's page, to open again or copy (it's only good for this sign-in). */
  page: string | null;
  error: string | null;
}

/** A workspace found in your GitHub account (S3, S6). */
export interface FoundWorkspace {
  /** The repository's number, or the invitation's ("invite:12"). */
  key: string;
  name: string;
  /** Someone else's: who shared it. */
  from: string | null;
  invited: boolean;
  pcs: string[];
  people: number | null;
  chats: number | null;
  bytes: number;
  /** Why it can't be used, in words (null: it can). */
  no: string | null;
}
export interface FoundWorkspaces {
  /** Who's signed in to GitHub (null: nobody). */
  account: string | null;
  list: FoundWorkspace[];
  /** GitHub gave everything there is (false: something may be missing). */
  complete: boolean;
  /** There's a sign-in window that can ask for another account. */
  canChange: boolean;
  error: string | null;
}

/** The chats on their way here (S4). */
export interface GuideDownload {
  name: string;
  /** "waiting": it stopped, and tries again by itself. */
  phase: "looking" | "downloading" | "unpacking" | "connecting" | "waiting" | "failed" | "done";
  done: number;
  /** About how much there is (null: not known yet). */
  total: number | null;
  /** About how long still, in seconds. */
  left: number | null;
  error: string | null;
  /** It's another workspace of this PC: it opens in a window of its own when it's here. */
  workspace: string;
}

export interface GuideState {
  /** The setup was begun on this PC. */
  begun: boolean;
  why: GuideWhy | null;
  at: GuideStepId | null;
  /** Those that apply here, in order. */
  steps: { id: GuideStepId; state: GuideStepState }[];
  away: boolean;
  download: GuideDownload | null;
  /** A repository is connected on this PC. */
  connected: boolean;
  /** The licence and the plans' terms: accepted before anything goes up. */
  accepted: boolean;
  /** Whoever is signed in here, for the card. */
  signedIn: GuideCompany[];
}

/** "owner/name" when an address is a repository's on github.com, as git takes it or as the browser shows it. "" when it's GitHub's but no repository. */
export function onGitHub(address: string): string | null {
  const m = /^(?:https?:\/\/|ssh:\/\/|git:\/\/)?(?:[^/@]*@)?(?:www\.|ssh\.)?github\.com\.?(?::\d+(?=\/))?[/:]+(.*)$/i.exec(address.trim());
  if (!m) return null;
  const [owner, name] = m[1].split(/[?#]/)[0].split("/").filter(Boolean);
  return owner && name ? `${owner}/${name.replace(/\.git$/i, "")}` : "";
}

/** The passwords' sync as the setup and the main window see it. */
export type Pairing = PasswordSyncStatus & {
  /** The other PC to go to: the one seen last of those that have them. */
  otherPc: string | null;
  /** When that one last uploaded something (it may be on, with nothing to upload). */
  otherSeen?: string | null;
  /** Its Pigeon is from before the question came up by itself on its screen. */
  otherOlder?: boolean;
  thisPc: string;
};

type Said = Promise<{ ok: boolean; err?: string }>;
export interface GuideApi {
  state(): Promise<GuideState>;
  begin(why: GuideWhy): Promise<void>;
  mark(step: GuideStepId, as: GuideStepState): Promise<void>;
  /** The step shown now: where the setup opens again. */
  show(step: GuideStepId): Promise<void>;
  /** Takes the card out of the sidebar. */
  putAway(): Promise<void>;
  /** Opens the setup's window (at a step). */
  open(step?: GuideStepId): Promise<void>;
  /** The licence and terms were accepted on the setup's own screen. */
  accept(): Promise<void>;
  close(): Promise<void>;
  /** The workspaces in your GitHub account; `another`: signs in to a different one first. */
  workspaces(another?: boolean): Promise<FoundWorkspaces>;
  take(key: string): Said;
  takeAddress(remote: string): Said;
  makeNew(): Said;
  retry(): Promise<void>;
  leaveDownload(): Promise<void>;
  openWorkspace(id: string): Promise<void>;
  accounts(again?: boolean): Promise<GuideAccount[]>;
  signIn(c: GuideCompany): Promise<void>;
  cancelSignIn(c: GuideCompany): Promise<void>;
  /** The code Claude's sign-in page ends on, when the browser doesn't finish it by itself. */
  signInCode(code: string): Said;
  openPage(c: GuideCompany): Promise<void>;
  copyPage(c: GuideCompany): Promise<boolean>;
  /** `on`: this window shows it now (looked at every few seconds), or no longer. */
  pairing(on?: boolean): Promise<Pairing>;
  ask(): Said;
  stopAsking(): Said;
  wordsMatch(code: string): Said;
  recovery(words: string): Said;
  answer(pcId: string): Said;
  approve(pcId: string, code: string): Said;
  decline(pcId: string): Said;
}

const NAMES = ["state", "begin", "mark", "show", "putAway", "open", "accept", "close", "workspaces", "take", "takeAddress", "makeNew", "retry", "leaveDownload", "openWorkspace", "accounts", "signIn", "cancelSignIn", "signInCode", "openPage", "copyPage", "pairing", "ask", "stopAsking", "wordsMatch", "recovery", "answer", "approve", "decline"] as const satisfies readonly (keyof GuideApi)[];
export const GUIDE_CHANNELS = NAMES.map((n) => `guide:${n}` as const);
export const guideApi = (invoke: (channel: string, ...args: unknown[]) => Promise<any>) => Object.fromEntries(NAMES.map((n) => [n, (...args: unknown[]) => invoke(`guide:${n}`, ...args)])) as unknown as GuideApi;
