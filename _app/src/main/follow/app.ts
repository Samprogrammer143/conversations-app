// Your projects' files on every PC, in this copy of the app: this workspace's own folder for it, its
// password keys, and the GitHub sign-in the setup uses too.

import path from "node:path";
import type { Protector, Vault } from "../browser/vault";
import type { PasswordSync } from "../browser/vault-sync";
import { log } from "../log";
import type { GitHubAccount } from "../setup/github-account";
import { setPersonalShelf } from "../setup/shelf-instance";
import { Follow, type KnownProject } from "./index";
import { registerFollow } from "./ipc";
import type { GitHub } from "./repos";
import { PersonalStore } from "./store";

export interface FollowApp {
  handle: (channel: string, fn: (...args: any[]) => unknown) => void;
  broadcast(event: string, payload: unknown): void;
  /** The workspace's own app data. */
  dataDir: string;
  account: GitHubAccount;
  protector: Protector;
  vault(): Vault;
  preferHello(): boolean;
  passwords: PasswordSync;
  /** Others are in this workspace: their PCs are no way in for you. */
  team(): boolean;
  /** This workspace is kept on GitHub. */
  connected(): boolean;
  /** The address it's kept at: the same on each of its PCs. */
  workspace(): string | null;
  projects(): KnownProject[];
  setFolder(id: string, folder: string): void;
  working(): string[];
  pc(): string;
  otherPc(project?: string): string | null;
  theirPc(project: string): string | null;
  sharing(): boolean;
  settled(): boolean;
  home(): string;
  documents(): string;
  shown(folder: string): string;
  pickFolder(title: string): Promise<string | null>;
  open(project: string | null): void;
  /** Which projects Pigeon keeps is different now. */
  savedChanged(): void;
}

export function startFollow(a: FollowApp): Follow {
  // (Quiet: whatever runs by itself never opens the browser to sign in. Only your own click does, in `keys`.)
  const gh: GitHub = { request: (m, url, o) => a.account.send(m, url, o), user: () => a.account.whoami(), gitEnv: () => a.account.gitEnv() };
  const dir = path.join(a.dataDir, "follow");
  const say = (s: string) => log("projects", s);
  const store = new PersonalStore({ dir, gh, protector: a.protector, vaultKey: () => a.vault().personalKey(), workspace: a.workspace, pc: a.pc, log: say });
  setPersonalShelf(store);
  let telling: NodeJS.Timeout | null = null;
  let was = "";
  const follow: Follow = new Follow({
    dir, store, gh, log: say,
    projects: a.projects, setFolder: a.setFolder, working: a.working, pc: a.pc, otherPc: a.otherPc, theirPc: a.theirPc, sharing: a.sharing, settled: a.settled, home: a.home, documents: a.documents, shown: a.shown, connected: a.connected,
    safe: () => {
      const s = a.passwords.status();
      return (!!s.recovery && s.recoveryOk !== false) || (!a.team() && s.joined && !s.tampered && new Set(s.pcs).size > 1);
    },
    keys: async () => {
      await a.account.signIn();
      if (a.vault().personalKey() && !a.passwords.status().othersHave) return;
      const s = await a.passwords.sync(true);
      if (s.othersHave) throw new Error("Let this PC in from your other PC first, in Settings > PCs & phones.");
      if (s.offline) throw new Error("This workspace’s repository couldn’t be reached. Try again in a moment.");
      await a.vault().ensure(a.preferHello());
      a.passwords.schedule();
    },
    // (Several at once make one.)
    changed: () => {
      telling ??= setTimeout(() => {
        telling = null;
        const now = [...follow.saved()].sort().join("\n");
        if (now !== was) a.savedChanged();
        was = now;
        void follow.view().then((v) => a.broadcast("follow", v), () => {});
      }, 150);
    },
    tell: (text, project) => a.broadcast("follow-said", { text, project }),
  });
  registerFollow({ handle: a.handle, follow, pickFolder: a.pickFolder, open: a.open });
  follow.start();
  return follow;
}
