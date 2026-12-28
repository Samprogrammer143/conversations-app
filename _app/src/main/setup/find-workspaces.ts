// The Pigeon workspaces in a GitHub account (Figma S3 and S6): told by what is in a repository,
// never by its name (anyone can call one pigeon-chats, and yours may be called anything).

import { onGitHub, type FoundWorkspace, type FoundWorkspaces } from "../../shared/guide";
import { log } from "../log";
import { GitHubError, type GitHubAccount, type Repository } from "./github-account";

/** A small file that says so, for a repository without the folders yet. */
export const MARKER = ".pigeon-workspace";

/** What's at the top of a repository → is it a workspace's? (The app's own code has `_sync` too, beside `_app`.) */
export function isWorkspaceRoot(names: string[]): boolean {
  const has = new Set(names);
  return has.has(MARKER) || has.has("_devices") || has.has("_state") || (has.has("_sync") && !has.has("_app"));
}

/** Counts from a repository's whole list of files: a chat is <project>/<id>/meta.json. */
export function countIn(paths: string[]): { chats: number; people: number; devices: string[] } {
  let chats = 0;
  let people = 0;
  const devices: string[] = [];
  for (const p of paths) {
    if (/^[^_/][^/]*\/[^/]+\/meta\.json$/.test(p) || /^_(root|home)\/[^/]+\/meta\.json$/.test(p)) chats++;
    else if (/^_shared\/people\/[^/]+\.json$/.test(p)) people++;
    else if (/^_devices\/[^/]+\.json$/.test(p) && p !== "_devices/relay.json") devices.push(p);
  }
  return { chats, people, devices };
}

/** At most `n` at a time, in order; one that fails is undefined. */
async function each<A, B>(items: A[], n: number, fn: (a: A) => Promise<B>): Promise<(B | undefined)[]> {
  const out: (B | undefined)[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]).catch((e) => {
          // Told to wait, or signed out: the rest would only be told the same.
          if (e instanceof GitHubError && (e.kind === "limit" || e.kind === "refused" || e.kind === "offline")) throw e;
          return undefined;
        });
      }
    }),
  );
  return out;
}

const names = (body: unknown) => (Array.isArray(body) ? body.map((x) => String((x as { name?: unknown })?.name ?? "")) : []);

/** What this repository holds (null: it couldn't be looked at). */
async function holds(gh: GitHubAccount, r: Repository): Promise<"workspace" | "nothing" | "other" | null> {
  const a = await gh.request("GET", `/repos/${r.fullName}/contents/`);
  // (An empty repository has no contents, and GitHub answers 404.)
  if (a.status === 404) return "nothing";
  if (a.status !== 200 || !Array.isArray(a.body)) return null;
  return isWorkspaceRoot(names(a.body)) ? "workspace" : "other";
}
/** Whether this repository is a workspace's (null: it couldn't be looked at). An empty one isn't. */
export const isWorkspace = async (gh: GitHubAccount, r: Repository): Promise<boolean | null> => {
  const has = await holds(gh, r);
  return has && has === "workspace";
};

/** Why a repository can't be used, in words. */
export function whyNot(r: Repository): string | null {
  if (!r.private) return "Anyone can read it, so Pigeon doesn’t use it. Make it private on github.com first.";
  if (r.archived) return "It’s archived on GitHub, so nothing can be added to it.";
  if (!r.canWrite) return "You can only read it. Ask its owner to let you write to it.";
  return null;
}

async function details(gh: GitHubAccount, r: Repository, me: string): Promise<FoundWorkspace> {
  const mine = r.owner.toLowerCase() === me.toLowerCase();
  const out: FoundWorkspace = { key: String(r.id), name: r.name, from: null, invited: false, pcs: [], people: null, chats: null, bytes: r.bytes, no: whyNot(r) };
  if (!mine) out.from = await gh.get<{ name?: string | null }>(`/users/${r.owner}`).then((a) => a.body.name || r.owner, () => r.owner);
  try {
    const tree = await gh.request<{ tree?: { path?: string }[]; truncated?: boolean }>("GET", `/repos/${r.fullName}/git/trees/HEAD?recursive=1`, undefined, { timeoutMs: 60_000 });
    if (tree.status !== 200) return out;
    const c = countIn((tree.body.tree ?? []).map((x) => String(x.path ?? "")));
    // (Cut short: the counts would be wrong, so they aren't said. The PCs come early in the list.)
    if (!tree.body.truncated) {
      out.chats = c.chats;
      if (c.people > 1) out.people = c.people;
    }
    const devices = await each(c.devices.slice(0, 8), 4, async (p) => {
      const f = await gh.request<{ content?: string }>("GET", `/repos/${r.fullName}/contents/${p}`);
      return JSON.parse(Buffer.from(f.body.content ?? "", "base64").toString("utf8")) as { name?: string; lastSeenAt?: string };
    });
    out.pcs = devices
      .filter((d): d is { name: string; lastSeenAt?: string } => typeof d?.name === "string" && !!d.name)
      .sort((a, b) => (b.lastSeenAt ?? "").localeCompare(a.lastSeenAt ?? ""))
      .map((d) => d.name.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").slice(0, 40));
  } catch (e) {
    // The row does without them.
    log("setup", `a workspace's details: ${(e as Error).message}`);
  }
  return out;
}

/** Every workspace the signed-in account can open, yours first, and what it's invited to. */
export async function findWorkspaces(gh: GitHubAccount): Promise<FoundWorkspaces> {
  const none = { list: [], complete: false, canChange: gh.canUseAnother() };
  let account: string | null = null;
  try {
    account = (await gh.user()).login;
    const { list, complete } = await gh.repositories();
    let all = complete;
    // Likely ones first, so a long list shows what matters even if GitHub asks to wait half way.
    const likely = (r: Repository) => (/pigeon|chats|conversations/i.test(`${r.name} ${r.description}`) ? 0 : 1);
    const look = [...list].sort((a, b) => likely(a) - likely(b));
    const found: Repository[] = [];
    // (Not those anyone can read, unless they look like yours to fix: nobody keeps chats in them.)
    await each(look.filter((r) => r.private || likely(r) === 0), 6, async (r) => {
      const is = await isWorkspace(gh, r);
      if (is === null) all = false;
      if (is) found.push(r);
    }).catch((e) => {
      if (!found.length) throw e;
      all = false;
    });
    const me = account;
    const known: (FoundWorkspace | undefined)[] = await each(found, 3, (r) => details(gh, r, me)).catch(() => []);
    const rows = known.filter((r): r is FoundWorkspace => !!r);
    if (rows.length < found.length) all = false;
    const invites = await invitations(gh);
    if (!invites) all = false;
    rows.sort((a, b) => Number(!!a.no) - Number(!!b.no) || Number(!!a.from) - Number(!!b.from) || b.bytes - a.bytes);
    return { account, list: [...(invites ?? []), ...rows], complete: all, canChange: gh.canUseAnother(), error: null };
  } catch (e) {
    if (!(e instanceof GitHubError)) throw e;
    return { ...none, account, error: e.message };
  }
}

/** Invitations not accepted yet: GitHub shows only the name until then. */
async function invitations(gh: GitHubAccount): Promise<FoundWorkspace[] | null> {
  try {
    const { body } = await gh.get<any[]>("/user/repository_invitations?per_page=100");
    return (Array.isArray(body) ? body : [])
      .filter((i) => Number.isSafeInteger(i?.id) && i.repository?.private === true && !i.expired)
      .map((i) => ({ key: `invite:${i.id}`, name: String(i.repository.name), from: String(i.inviter?.login ?? i.repository.owner?.login ?? "someone"), invited: true, pcs: [], people: null, chats: null, bytes: 0, no: i.permissions === "read" ? "You’d only be able to read it. Ask its owner to let you write to it." : null }));
  } catch {
    return null;
  }
}

const UNSAID = "GitHub didn’t say what is in that repository. Try again in a moment.";
/** Invitations accepted here, and the repository each was for: GitHub's list has them no more, and something can still go wrong after. */
const accepted = new Map<string, number>();

/** The repository a row stands for, looked at again before it's used; an invitation is accepted. Throws in words. */
export async function takeWorkspace(gh: GitHubAccount, key: string): Promise<Repository> {
  const invite = /^invite:(\d+)$/.exec(key);
  let repo: Repository;
  if (invite && accepted.has(invite[1])) repo = await gh.repository(accepted.get(invite[1])!);
  else if (invite) {
    const { body } = await gh.get<any[]>("/user/repository_invitations?per_page=100");
    const at = (Array.isArray(body) ? body : []).find((i) => String(i?.id) === invite[1]);
    if (!at) throw new Error("That invitation is gone. Ask to be invited again.");
    const r = await gh.request("PATCH", `/user/repository_invitations/${invite[1]}`);
    if (r.status !== 204 && r.status !== 200) throw new Error("GitHub didn’t accept the invitation. Open it on github.com, then look again.");
    accepted.set(invite[1], Number(at.repository.id));
    repo = await gh.repository(Number(at.repository.id));
  } else repo = await gh.repository(Number(key));
  const no = whyNot(repo);
  if (no) throw new Error(no);
  // (Not known is a no.)
  const is = await isWorkspace(gh, repo);
  if (is !== true) throw new Error(is === null ? UNSAID : "That repository isn’t a Pigeon workspace.");
  return repo;
}

/**
 * The repository a pasted link stands for. One on GitHub is looked at as those in the list are:
 * private, yours to write to, and a workspace, or empty to begin one. Not known is a no. Pigeon
 * can't look at one kept elsewhere, and takes it as it is. Throws in words.
 */
export async function takeLink(gh: GitHubAccount, address: string): Promise<{ name: string; remote: string; bytes: number }> {
  const at = onGitHub(address);
  if (at === null) return { name: address.replace(/[\\/]+$/, "").replace(/\.git$/i, "").split(/[\\/:]/).pop() || "Chats", remote: address, bytes: 0 };
  if (!at) throw new Error("That doesn’t look like a repository address (https://github.com/you/repo).");
  const byKey = /^(ssh:\/\/)?git@/i.test(address);
  const r = await gh.repository(at).catch(async (e) => {
    // A PC that reaches GitHub with a key has no sign-in to look with: git can open it, or says why
    // not. All there is to see from here is that it isn't everybody's.
    if (byKey && e instanceof GitHubError && e.kind === "no-sign-in") {
      const open = await gh.anyoneSees(at);
      if (open === null) throw new Error(UNSAID);
      if (open) throw new Error("Anyone can read it, so Pigeon doesn’t use it. Make it private on github.com first.");
      return null;
    }
    if (e instanceof GitHubError && e.kind === "not-found") throw new Error("Your GitHub account can’t open that repository. Check the link, or use another account.");
    throw e;
  });
  if (!r) return { name: at.split("/")[1], remote: `git@github.com:${at}.git`, bytes: 0 };
  const no = whyNot(r);
  if (no) throw new Error(no);
  const has = await holds(gh, r);
  if (!has) throw new Error(UNSAID);
  if (has === "other") throw new Error("That repository holds something else, not Pigeon’s chats. Use one Pigeon made, or an empty private one.");
  // (A git@ address stays one: that PC signs in to git with a key.)
  return { name: r.name, remote: byKey ? `git@github.com:${r.fullName}.git` : gh.addressFor(r.remote), bytes: r.bytes };
}
