// A cheap look at whether anything changed in the workspace's shared passwords folder on GitHub,
// for a PC that waits for another one's answer: it asks for the newest commit only, and fetches
// it (into a name of its own) when it's a new one. The working copy, and the lock the chats' sync
// holds, aren't touched, so neither waits for the other.
import { git } from "../setup/git";

const REF = "refs/pigeon/look";
// Never a sign-in window for this: the sync says when one is needed.
const quiet = { env: { GCM_INTERACTIVE: "never" }, timeoutMs: 30_000 };

/** Returns the look: what the folder is now (any change to it changes this), or null when GitHub can't be asked. */
export function browserFolderLook(repo: () => string): () => Promise<string | null> {
  let last: { repo: string; head: string; tree: string } | null = null;
  return async () => {
    const dir = repo();
    const asked = await git(dir, ["ls-remote", "origin", "HEAD"], quiet);
    const head = /^([0-9a-f]{40,64})\s+HEAD/m.exec(asked.out)?.[1];
    if (!asked.ok || !head) return null;
    if (last?.repo === dir && last.head === head) return last.tree;
    // (The chats' sync may have it already.)
    let at = head;
    if (!(await git(dir, ["cat-file", "-e", `${head}^{commit}`])).ok) {
      const got = await git(dir, ["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "origin", `+HEAD:${REF}`], { ...quiet, timeoutMs: 2 * 60_000 });
      if (!got.ok) return null;
      at = REF;
    }
    const tree = await git(dir, ["rev-parse", "--verify", "--quiet", `${at}:_browser`]);
    last = { repo: dir, head, tree: tree.ok ? tree.out.trim() : "none" };
    return last.tree;
  };
}
