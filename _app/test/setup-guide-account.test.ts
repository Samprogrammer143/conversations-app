// Which workspace a GitHub account chosen in the guided setup belongs to (main/setup/guide-ipc.ts):
// the one it was chosen for, never the one whose window it is. Stand-ins for GitHub and the sign-in.
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  const [fs, os, path] = [require("node:fs"), require("node:os"), require("node:path")];
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "guide-account-"));
  Object.assign(process.env, { CONVERSATIONS_DATA_DIR: path.join(root, "data"), CLAUDE_SYNC_HOME: path.join(root, "sync"), CLAUDE_CONFIG_DIR: path.join(root, "claude"), GIT_CONFIG_GLOBAL: path.join(root, "gitconfig"), CONVERSATIONS_ENGINE: path.join(root, "tools", "sync.mjs"), CONVERSATIONS_LAUNCHER_DIR: path.join(root, "bin") });
  // (This PC's own git settings can name an account.)
  fs.writeFileSync(path.join(root, "gitconfig"), "");
  return { root, handlers: new Map<string, any>(), setUp: [] as any[], fails: false, tool: { code: 0, out: "" } };
});
vi.mock("electron", () => ({ app: { isPackaged: false, on: () => {}, getPath: () => h.root, getVersion: () => "0" }, clipboard: {}, shell: {}, ipcMain: { handle: (c: string, f: any) => h.handlers.set(c, f) } }));
vi.mock("../src/main/log", () => ({ log: () => {} }));
vi.mock("../src/main/setup/chats-download", () => ({
  downloadChats: async () => {
    if (h.fails) throw new Error("cut off");
  },
  DownloadStopped: class extends Error {},
}));
vi.mock("../src/main/workspace-actions", async (o) => ({ ...((await o()) as any), setUpWorkspace: async (w: any) => (h.setUp.push(w), { ok: true, id: w.id }), runTool: async () => h.tool }));

const slash = (p: string) => p.replace(/\\/g, "/");
const D = slash(h.root);
// (As the credential manager with two accounts: git's own is "a", unless it's told another name.)
fs.writeFileSync(`${D}/m.sh`, `#!/bin/sh
L="${D}/accounts"
case "$1" in
get) U=$(sed -n 's/^username=//p'); [ -z "$U" ] && U=a; [ -f "${D}/closed" ] && [ "$U" != a ] && exit 1; printf "username=$U\\npassword=tok-$U\\n";;
github) if [ "$2" = login ]; then [ -f "${D}/closed" ] && exit 1; printf 'a\\nb\\n' > "$L"; else cat "$L" 2>/dev/null || echo a; fi;;
*) cat >/dev/null;;
esac
exit 0
`);
const team = { id: 9, name: "team-chats", full_name: "maya/team-chats", owner: { login: "maya" }, private: true, clone_url: "https://github.com/maya/team-chats.git", permissions: { push: true }, size: 1 };
const fetcher = (async (url: string, o: any) => {
  const who = /tok-(\w)/.exec(o.headers.authorization)![1];
  const at = url.replace("https://api.github.com", "");
  const j = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
  if (at === "/user") return j({ id: who === "a" ? 1 : 2, login: who });
  if (who !== "b") return at.startsWith("/user/repos?") ? j([]) : j({}, 404);
  if (at === "/repositories/9" || at === "/repos/maya/team-chats") return j(team);
  if (at.endsWith("/contents/")) return j([{ name: "_devices" }]);
  return at.startsWith("/user/repos?") ? j([team]) : j([], 404);
}) as unknown as typeof fetch;

const { startGuide, setupGitHub, lookAtLink } = await import("../src/main/setup/guide-ipc");
const { folders } = await import("../src/main/workspace");
const { GitHubAccount, accountFile, keepIn } = await import("../src/main/setup/github-account");
const { Guide } = await import("../src/main/setup/guide");
const github = { manager: `!sh "${D}/m.sh"`, fetcher };
const company = { check: async () => null };
startGuide({ ours: () => true, broadcast: () => {}, accepted: () => true, companies: { chatgpt: company, claude: company, gemini: company }, passwords: { on: () => {}, status: () => ({ pcs: [], requests: [] }) }, made: { read: () => ({ making: null, made: null }), clear: () => {} }, connected: () => {}, github } as any);

/** The setup's window; `close` as when it goes away. */
function win() {
  let gone = () => {};
  const sender = { id: 1, once: (_: string, f: () => void) => void (gone = f) };
  return { call: (c: string, ...a: unknown[]) => h.handlers.get(c)({ sender }, ...a), close: () => gone() };
}
const saved = (id: string) => keepIn(() => accountFile(folders(id).dataDir)).read();
/** Whose repositories that workspace uses after its app starts again. */
const uses = async (id: string) => (await new GitHubAccount({ ...github, keep: keepIn(() => accountFile(folders(id).dataDir)) }).whoami()).login;
const connected = (remote: string | null) => {
  fs.mkdirSync(path.join(h.root, "sync"), { recursive: true });
  if (remote) fs.writeFileSync(path.join(h.root, "sync", "config.json"), JSON.stringify({ remote, machine: "PC" }));
  else fs.rmSync(path.join(h.root, "sync", "config.json"), { force: true });
};
const settled = async (w: ReturnType<typeof win>) => {
  for (let i = 0; i < 200; i++) {
    const d = (await w.call("guide:state")).download;
    if (d?.phase === "done" || d?.phase === "failed") return d.phase;
    await new Promise((r) => setTimeout(r, 20));
  }
};
let w: ReturnType<typeof win>;
beforeEach(async () => {
  w?.close();
  await h.handlers.get("guide:leaveDownload")();
  setupGitHub().use(null);
  for (const f of ["accounts", "closed", "data"]) fs.rmSync(path.join(h.root, f), { recursive: true, force: true });
  Object.assign(h, { setUp: [], fails: false });
  w = win();
});
afterAll(() => fs.rmSync(h.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

describe("another GitHub account, chosen in the setup", () => {
  it("is the new workspace's, and this one keeps its own", async () => {
    connected("https://github.com/a/pigeon-chats.git");
    expect((await setupGitHub().whoami()).login).toBe("a");
    const list = await w.call("guide:workspaces", true);
    expect([list.account, list.list.map((x: any) => x.name)]).toEqual(["b", ["team-chats"]]);
    expect(await w.call("guide:take", "9")).toEqual({ ok: true });
    expect(await settled(w)).toBe("done");
    // (setUpWorkspace writes it down: see below.)
    expect(h.setUp).toMatchObject([{ name: "team-chats", remote: "https://b@github.com/maya/team-chats.git", account: { login: "b", id: 2 } }]);
    expect([(await setupGitHub().whoami()).login, await uses("main"), saved("main")]).toEqual(["a", "a", null]);
    // The next one is looked for with this workspace's again.
    expect((await w.call("guide:workspaces")).account).toBe("a");
  });

  it("is this one's when it's this one that is connected, and only then", async () => {
    connected(null);
    await w.call("guide:workspaces", true);
    h.fails = true;
    await w.call("guide:take", "9");
    expect(await settled(w)).toBe("failed");
    expect(saved("main")).toBeNull();
    // (The app started again: what is on its way still knows.)
    expect(new Guide(() => folders("main").dataDir).read()?.chats).toMatchObject({ workspace: "main", account: { login: "b", id: 2 } });
    h.fails = false;
    await w.call("guide:retry");
    expect(await settled(w)).toBe("done");
    expect([saved("main"), (await setupGitHub().whoami()).login, await uses("main")]).toEqual([{ login: "b", id: 2 }, "b", "b"]);
  });

  it("not signed in to after all, or left at that, changes nothing", async () => {
    connected(null);
    fs.writeFileSync(path.join(h.root, "closed"), "");
    expect((await w.call("guide:workspaces", true)).error).toMatch(/didn't finish/);
    expect((await w.call("guide:workspaces")).account).toBe("a");
    fs.rmSync(path.join(h.root, "closed"));
    expect((await w.call("guide:workspaces", true)).account).toBe("b");
    w.close();
    expect([saved("main"), (await setupGitHub().whoami()).login]).toEqual([null, "a"]);
    expect((await win().call("guide:workspaces")).account).toBe("a");
  });

  it("is written down for the new workspace as it's set up, and not when that fails", async () => {
    connected("https://github.com/a/pigeon-chats.git");
    const { setUpWorkspace } = await vi.importActual<typeof import("../src/main/workspace-actions")>("../src/main/workspace-actions");
    fs.mkdirSync(path.join(h.root, "tools"), { recursive: true });
    fs.mkdirSync(path.join(h.root, "theirs.git"), { recursive: true });
    fs.writeFileSync(path.join(h.root, "tools", "sync.mjs"), "");
    const install = (code: number) => fs.writeFileSync(path.join(h.root, "tools", "install.mjs"), `process.exit(${code})`);
    const add = () => setUpWorkspace({ id: "team", name: "Team", remote: path.join(h.root, "theirs.git"), account: { login: "b", id: 2 } });
    install(1);
    expect((await add()).ok).toBe(false);
    expect(saved("team")).toBeNull();
    install(0);
    expect(await add()).toEqual({ ok: true, id: "team" });
    expect([saved("team"), await uses("team"), saved("main")]).toEqual([{ login: "b", id: 2 }, "b", null]);
  });

  it("named in a link (another PC's workspace has it) is the one it's opened with", async () => {
    connected("https://github.com/a/pigeon-chats.git");
    expect(await lookAtLink("https://b@github.com/maya/team-chats.git")).toMatchObject({ remote: "https://b@github.com/maya/team-chats.git", account: { login: "b", id: 2 } });
    await expect(lookAtLink("https://github.com/maya/team-chats")).rejects.toThrow(/can’t open that repository/);
    expect(await w.call("guide:takeAddress", "https://b@github.com/maya/team-chats")).toEqual({ ok: true });
    expect(await settled(w)).toBe("done");
    expect(h.setUp[0].account).toEqual({ login: "b", id: 2 });
    expect([saved("main"), (await setupGitHub().whoami()).login]).toEqual([null, "a"]);
    // One kept elsewhere isn't GitHub's to look at.
    expect(await lookAtLink("https://git.example.com/x/y.git")).toMatchObject({ remote: "https://git.example.com/x/y.git", account: null });
  });
});
