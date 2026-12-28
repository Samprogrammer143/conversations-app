// "Make a new one": a private repository for your chats, in your own GitHub account (see
// setup/github-account.ts for the sign-in: held in memory only, never written or logged).

import { whyNot } from "../setup/find-workspaces";
import { GitHubAccount, GitHubError, type GitHubOptions } from "../setup/github-account";
import type { MadeNote } from "../setup/guide";

export const CHATS_NAME = "pigeon-chats";
export const CHATS_ABOUT = "My chats, kept in sync by Pigeon";

export interface MadeRepository {
  ok: boolean;
  remote?: string;
  err?: string;
}

/**
 * The address of a repository for your chats: the one made last time when it wasn't connected yet
 * (`note`), and otherwise a new one. The old one only if it's still there to be used, and in the
 * account that's signed in now. `inUse`: connected on this PC already, so not that one. You asked
 * for it, so it signs in first, in the browser where it has to.
 */
export async function chatsRepository(gh: GitHubAccount, note?: MadeNote, inUse: (remote: string) => boolean = () => false): Promise<string> {
  const { making, made } = note?.read() ?? { making: null, made: null };
  const account = note ? (await gh.user()).id : 0;
  if (made?.account === account) {
    const r = await gh.repository(made.repository).catch((e) => {
      if (e instanceof GitHubError && e.kind === "not-found") return null;
      throw e;
    });
    if (r && !whyNot(r) && !inUse(r.remote)) return gh.addressFor(r.remote);
  }
  const r = await gh.makeRepository({ name: CHATS_NAME, description: CHATS_ABOUT, before: note?.asking, resume: making });
  note?.made({ repository: r.id, account });
  return gh.addressFor(r.remote);
}

/** `account`: one signed in already. */
export async function makeRepository({ account, note, ...options }: GitHubOptions & { account?: GitHubAccount; note?: MadeNote } = {}): Promise<MadeRepository> {
  try {
    return { ok: true, remote: await chatsRepository(account ?? new GitHubAccount(options), note) };
  } catch (e) {
    if (!(e instanceof GitHubError)) throw e;
    if (e.kind === "no-access") return { ok: false, err: "That GitHub sign-in isn't allowed to make repositories. Make a private one on github.com, then choose Use one I have." };
    if (e.kind === "other") return { ok: false, err: e.status === 422 ? `You already have several repositories called ${CHATS_NAME}. Choose Use one I have.` : "GitHub couldn't make the repository. Try again in a moment." };
    return { ok: false, err: e.message };
  }
}
