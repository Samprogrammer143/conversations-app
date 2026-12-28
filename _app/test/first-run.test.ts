// The Store version's first screens: which downloads are taken, how a repository is made, and the
// last step of a move. (The windows themselves: test/e2e/first-run.e2e.mjs.)
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { finishMove, waitingDir } from "../src/main/first-run/finish-move";
import { makeRepository } from "../src/main/first-run/github";
import { findWorkspaces } from "../src/main/setup/find-workspaces";
import { GitHubAccount } from "../src/main/setup/github-account";
import { MadeNote } from "../src/main/setup/guide";
import { gitDownload, mergePath, nodeDownload, nodeVersion } from "../src/main/first-run/tools";

// (Set in some terminals: the stand-ins here answer by them.)
delete process.env.GCM_INTERACTIVE;
delete process.env.GIT_ASKPASS;
const SHA = "a".repeat(64);
const made: string[] = [];
const temp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "first-run-"));
  made.push(d);
  return d;
};
afterEach(() => {
  delete process.env.PIGEON_STORE_WORKER;
  delete process.env.PIGEON_STORE_HOME;
  for (const d of made.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe("The installers it downloads", () => {
  const url = "https://github.com/git-for-windows/git/releases/download/v2.60.0.windows.1/Git-2.60.0-64-bit.exe";
  it("take Git's 64-bit one, only with a hash and only from its own releases", () => {
    const asset = { name: "Git-2.60.0-64-bit.exe", browser_download_url: url, digest: `sha256:${SHA}` };
    const others = [{ name: "Git-2.60.0-arm64.exe" }, { name: "PortableGit-2.60.0-64-bit.7z.exe", digest: `sha256:${SHA}` }];
    expect(gitDownload({ assets: [...others, asset] })).toEqual({ url, sha256: SHA, file: "Git-2.60.0-64-bit.exe" });
    expect(gitDownload({ assets: [{ ...asset, digest: undefined }] })).toBeNull();
    expect(gitDownload({ assets: [{ ...asset, browser_download_url: "https://example.com/Git-2.60.0-64-bit.exe" }] })).toBeNull();
    expect(gitDownload({})).toBeNull();
  });

  it("take Node's newest long-term version that has an installer", () => {
    const files = ["win-x64-msi"];
    expect(nodeVersion([{ version: "v27.0.0", lts: false, files }, { version: "v26.9.0", lts: "X", files: [] }, { version: "v26.8.0", lts: "X", files }])).toBe("v26.8.0");
    expect(nodeVersion([{ version: "v26.8.0/../x", lts: "X", files }])).toBeNull();
    const sums = `${"b".repeat(64)}  node-v26.8.0-arm64.msi\n${SHA}  node-v26.8.0-x64.msi\n`;
    expect(nodeDownload("v26.8.0", sums)).toEqual({ url: "https://nodejs.org/dist/v26.8.0/node-v26.8.0-x64.msi", sha256: SHA, file: "node-v26.8.0-x64.msi" });
    expect(nodeDownload("v26.8.0", "")).toBeNull();
  });

  it("add their folders to PATH once, whatever the case or the last slash", () => {
    expect(mergePath("C:\\A;C:\\B\\", "c:\\b;C:\\C;;C:\\a\\")).toBe("C:\\A;C:\\B\\;C:\\C");
  });
});

describe("Make a new one", () => {
  // A stand-in for Git Credential Manager: git starts it with get, store or erase.
  const manager = (says: string) => {
    const dir = temp();
    const log = path.join(dir, "asked.txt");
    const f = path.join(dir, "manager.sh");
    fs.writeFileSync(f, `#!/bin/sh\necho "$1" >> "${log.replace(/\\/g, "/")}"\ncat > /dev/null\n[ "$1" = get ] && printf '${says}'\nexit 0\n`, { mode: 0o755 });
    return { manager: `!sh "${f.replace(/\\/g, "/")}"`, asked: () => fs.readFileSync(log, "utf8").trim().split(/\s+/) };
  };
  const signedIn = "username=me\\npassword=stand-in\\n";
  const github = (answers: [number, unknown][]) => {
    const names: string[] = [];
    const fetcher = (async (_: string, o: RequestInit) => {
      const b = JSON.parse(String(o.body));
      expect(b.private).toBe(true);
      names.push(b.name);
      const [status, body] = answers.shift()!;
      return new Response(JSON.stringify(body), { status });
    }) as unknown as typeof fetch;
    return { names, fetcher };
  };

  it("makes a private repository, under the next name when that one is taken, and keeps the sign-in", async () => {
    const m = manager(signedIn);
    const taken: [number, unknown] = [422, { errors: [{ message: "name already exists on this account" }] }];
    const g = github([taken, [201, { private: true, clone_url: "https://github.com/me/pigeon-chats-2.git" }]]);
    expect(await makeRepository({ manager: m.manager, fetcher: g.fetcher })).toEqual({ ok: true, remote: "https://github.com/me/pigeon-chats-2.git" });
    expect(g.names).toEqual(["pigeon-chats", "pigeon-chats-2"]);
    expect(m.asked()).toEqual(["get", "store"]);
  });

  it("never uses one GitHub made public", async () => {
    const g = github([[201, { private: false, clone_url: "https://github.com/me/pigeon-chats.git" }]]);
    expect((await makeRepository({ manager: manager(signedIn).manager, fetcher: g.fetcher })).ok).toBe(false);
  });

  it("forgets a sign-in GitHub refuses, and never says what it was", async () => {
    const m = manager(signedIn);
    const r = await makeRepository({ manager: m.manager, fetcher: github([[401, {}]]).fetcher });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain("stand-in");
    // (Asked for again once, with the browser open for it: see "signs in first".)
    expect(m.asked()).toEqual(["get", "erase", "get"]);
  });

  /** As Git Credential Manager is: with nothing saved it opens a window, unless it was told never to. */
  const likeGcm = (saved: string | null, { cancelled = false } = {}) => {
    const dir = temp().replace(/\\/g, "/");
    if (saved) fs.writeFileSync(`${dir}/saved`, saved);
    if (cancelled) fs.writeFileSync(`${dir}/cancelled`, "");
    fs.writeFileSync(`${dir}/m.sh`, `#!/bin/sh
IN=$(cat)
echo "$1" >> "${dir}/asked"
case "$1" in
get) if [ ! -f "${dir}/saved" ]; then
    [ "$GCM_INTERACTIVE" = never ] && exit 1
    echo window >> "${dir}/asked"
    [ -f "${dir}/cancelled" ] && rm "${dir}/cancelled" && exit 1
    printf 'username=me\\npassword=new\\n'; exit 0
  fi
  printf 'username=me\\npassword=%s\\n' "$(cat "${dir}/saved")";;
store) echo "$IN" | sed -n 's/^password=//p' | tr -d '\\n' > "${dir}/saved";;
erase) rm -f "${dir}/saved";;
esac
exit 0
`);
    return { manager: `!sh "${dir}/m.sh"`, windows: () => fs.readFileSync(`${dir}/asked`, "utf8").split("\n").filter((x) => x === "window").length };
  };
  const hub = () => {
    const made: string[] = [];
    const fetcher = (async (url: string, o: any) => {
      const j = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
      if (o.headers.authorization !== "Bearer new") return j({}, 401);
      if (url.endsWith("/user")) return j({ id: 1, login: "me" });
      if (o.method !== "POST") return j({}, 404);
      made.push(JSON.parse(o.body).name);
      return j({ id: 5, name: "pigeon-chats", full_name: "me/pigeon-chats", owner: { login: "me" }, private: true, clone_url: "https://github.com/me/pigeon-chats.git" }, 201);
    }) as unknown as typeof fetch;
    return { made, fetcher };
  };
  const note = () => new MadeNote(() => path.join(temp(), "made.json"));
  it("signs in first when nobody has on this PC, in one window", async () => {
    const [m, g] = [likeGcm(null), hub()];
    expect(await makeRepository({ manager: m.manager, fetcher: g.fetcher, note: note() })).toEqual({ ok: true, remote: "https://github.com/me/pigeon-chats.git" });
    expect(m.windows()).toBe(1);
  });
  it("asks for a new sign-in when GitHub no longer takes the saved one", async () => {
    const [m, g] = [likeGcm("old"), hub()];
    expect((await makeRepository({ manager: m.manager, fetcher: g.fetcher, note: note() })).ok).toBe(true);
    expect([m.windows(), g.made]).toEqual([1, ["pigeon-chats"]]);
  });
  it("after a sign-in you closed, the next press asks again", async () => {
    const [m, g] = [likeGcm(null, { cancelled: true }), hub()];
    // (The guide's: one account object for its list and its "Make it".)
    const account = new GitHubAccount({ manager: m.manager, fetcher: g.fetcher });
    expect((await findWorkspaces(account)).error).toMatch(/didn't finish/);
    expect((await makeRepository({ account, note: note() })).ok).toBe(true);
    expect(m.windows()).toBe(2);
  });

  it("asks GitHub for nothing when the sign-in didn't finish", async () => {
    const g = github([]);
    expect((await makeRepository({ manager: manager("").manager, fetcher: g.fetcher })).ok).toBe(false);
    expect(g.names).toEqual([]);
  });
});

describe("The end of a move", () => {
  const world = () => {
    process.env.PIGEON_STORE_WORKER = "1";
    process.env.PIGEON_STORE_HOME = temp();
    const data = path.join(process.env.PIGEON_STORE_HOME, "Conversations");
    const waiting = path.join(waitingDir(), "Conversations");
    fs.mkdirSync(data, { recursive: true });
    fs.mkdirSync(waiting, { recursive: true });
    fs.writeFileSync(path.join(data, "settings.json"), "here");
    fs.writeFileSync(path.join(waiting, "settings.json"), "moved");
    const kept = () => fs.readdirSync(process.env.PIGEON_STORE_HOME!).filter((n) => n.includes("before-move"));
    return { data, waiting, kept, settings: () => fs.readFileSync(path.join(data, "settings.json"), "utf8") };
  };

  it("takes only a whole copy", () => {
    const w = world();
    expect(finishMove()).toBe(false);
    expect(w.settings()).toBe("here");
    fs.writeFileSync(path.join(waitingDir(), "ready.json"), "{}");
    expect(finishMove()).toBe(true);
    expect(w.settings()).toBe("moved");
    expect(fs.existsSync(waitingDir())).toBe(false);
    expect(w.kept()).toEqual([]);
  });

  it("keeps what the app wrote after a try that stopped half way", () => {
    const w = world();
    fs.writeFileSync(path.join(waitingDir(), "ready.json"), "{}");
    fs.writeFileSync(path.join(waitingDir(), "claim"), "2147483646"); // a process that has gone
    expect(finishMove()).toBe(true);
    expect(w.settings()).toBe("moved");
    expect(fs.readFileSync(path.join(process.env.PIGEON_STORE_HOME!, w.kept()[0], "settings.json"), "utf8")).toBe("here");
  });

  it("is done by one start only", () => {
    const w = world();
    fs.writeFileSync(path.join(waitingDir(), "ready.json"), "{}");
    fs.writeFileSync(path.join(waitingDir(), "claim"), String(process.ppid)); // another, still at it
    const done = spawn(process.execPath, ["-e", "setTimeout(() => require('fs').rmSync(process.argv[1]), 700)", path.join(waitingDir(), "ready.json")]);
    expect(finishMove()).toBe(false);
    expect(w.settings()).toBe("here");
    done.kill();
  });

  it("is never done under an app that is open since a try that failed", () => {
    const w = world();
    fs.writeFileSync(path.join(waitingDir(), "ready.json"), "{}");
    const c = path.join(waitingDir(), "claim");
    fs.writeFileSync(c, String(process.ppid));
    fs.utimesSync(c, new Date(Date.now() - 600_000), new Date(Date.now() - 600_000));
    expect(finishMove()).toBe(false);
    expect(w.settings()).toBe("here");
  });

  it("clears away a waiting folder whose files are all in place", () => {
    const w = world();
    fs.writeFileSync(path.join(waitingDir(), "ready.json"), "{}");
    fs.rmSync(w.waiting, { recursive: true });
    expect(finishMove()).toBe(true);
    expect(w.settings()).toBe("here");
    expect(fs.existsSync(waitingDir())).toBe(false);
  });
});
