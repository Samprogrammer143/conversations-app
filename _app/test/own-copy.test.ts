// "Its own copy": a chat's git worktree, against a real repository in a temp folder.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

process.env.CONVERSATIONS_DATA_DIR = path.join(os.tmpdir(), `conversations-test-copy-${process.pid}`);

const { branchSlug, cannotCopy, checkMerge, copyChanges, copyFileDiff, createCopy, discardCopy, mergeCopy, parseNumstat, removeCopy } = await import("../src/main/chat/own-copy");
const { projectIdForCwd } = await import("../src/main/sync/repo-read");

const sh = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", windowsHide: true });

function repo() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "copy-test-"));
  const dir = path.join(base, "season-site");
  fs.mkdirSync(dir);
  sh(dir, "init", "-q", "-b", "main");
  sh(dir, "config", "user.name", "Test");
  sh(dir, "config", "user.email", "t@example.com");
  sh(dir, "config", "core.autocrlf", "false");
  fs.writeFileSync(path.join(dir, "seasons.ts"), "export const start = 4;\nexport const end = 10;\n");
  fs.writeFileSync(path.join(dir, "readme.md"), "# site\n");
  sh(dir, "add", "-A");
  sh(dir, "commit", "-q", "-m", "first");
  return { dir, root: path.join(base, "copies") };
}

describe("a branch name from the first words", () => {
  it("keeps the meaning, drops filler, stays short", () => {
    expect(branchSlug("Please make the season picker roll over to next year after October")).toBe("make-season-picker-roll-over");
    expect(branchSlug("Fix: wizard's step 3!")).toBe("fix-wizard-s-step-3");
    expect(branchSlug("???")).toBe("chat");
  });
});

describe("numstat", () => {
  it("reads lines and binary files", () => {
    expect(parseNumstat("3\t1\ta.ts\n-\t-\timg.png\n")).toEqual([{ file: "a.ts", added: 3, removed: 1 }, { file: "img.png", added: 0, removed: 0, binary: true }]);
  });
});

describe("its own copy", () => {
  it("only for a git project with a commit on a branch", async () => {
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), "plain-"));
    expect(await cannotCopy(plain)).toMatch(/isn't a git project/);
    const { dir } = repo();
    expect(await cannotCopy(dir)).toBeNull();
    sh(dir, "checkout", "-q", "--detach");
    expect(await cannotCopy(dir)).toMatch(/detached/);
  });

  it("is a worktree on a new branch, outside the project, named like it, grouped with it", async () => {
    const { dir, root } = repo();
    const c = await createCopy(dir, "Make the season picker roll over", root);
    expect(c).toMatchObject({ repo: path.resolve(sh(dir, "rev-parse", "--show-toplevel").trim()), branch: "claude/make-season-picker-roll-over", base: "main", state: "open" });
    expect(path.basename(c.path)).toBe("season-site");
    expect(c.path.startsWith(root)).toBe(true);
    expect(fs.readFileSync(path.join(c.path, "seasons.ts"), "utf8")).toMatch(/start = 4/);
    expect(sh(dir, "status", "--porcelain").trim()).toBe("");
    expect(projectIdForCwd(c.path, os.homedir()).projectId).toBe(projectIdForCwd(dir, os.homedir()).projectId);
    // A second one with the same words gets its own branch.
    expect((await createCopy(dir, "Make the season picker roll over", root)).branch).toBe("claude/make-season-picker-roll-over-2");
  });

  it("lists every change, committed or not, new files too, without touching the copy's index", async () => {
    const { dir, root } = repo();
    const c = await createCopy(dir, "change", root);
    fs.writeFileSync(path.join(c.path, "seasons.ts"), "export const start = 4;\nexport const end = 11;\nexport const roll = true;\n");
    fs.writeFileSync(path.join(c.path, "new.test.ts"), "test\n");
    sh(c.path, "add", "readme.md");
    const files = await copyChanges(c);
    expect(files).toEqual([{ file: "new.test.ts", added: 1, removed: 0 }, { file: "seasons.ts", added: 2, removed: 1 }]);
    expect(sh(c.path, "diff", "--cached", "--name-only").trim()).toBe("");
    expect(await copyFileDiff(c, "seasons.ts")).toMatch(/\+export const end = 11;/);
  });

  it("merges into the branch it started from, then tidies itself away", async () => {
    const { dir, root } = repo();
    const c = await createCopy(dir, "roll over", root);
    fs.writeFileSync(path.join(c.path, "seasons.ts"), "export const start = 4;\nexport const end = 11;\n");
    // Main moved on elsewhere meanwhile: still merges.
    fs.writeFileSync(path.join(dir, "readme.md"), "# site\nmore\n");
    sh(dir, "commit", "-qam", "docs");
    expect(await checkMerge(c)).toEqual({ clean: true, conflicts: [] });
    const r = await mergeCopy(c, "Season picker rolls over");
    expect(r).toEqual({ ok: true, files: 1 });
    expect(fs.readFileSync(path.join(dir, "seasons.ts"), "utf8")).toMatch(/end = 11/);
    expect(fs.existsSync(c.path)).toBe(false);
    expect(sh(dir, "branch", "--list", c.branch).trim()).toBe("");
    expect(sh(dir, "log", "-1", "--format=%s")).toMatch(/Merge claude\/roll-over/);
  });

  it("stops before anything breaks when main changed the same lines", async () => {
    const { dir, root } = repo();
    const c = await createCopy(dir, "clash", root);
    fs.writeFileSync(path.join(c.path, "seasons.ts"), "export const start = 4;\nexport const end = 11;\n");
    fs.writeFileSync(path.join(dir, "seasons.ts"), "export const start = 4;\nexport const end = 12;\n");
    sh(dir, "commit", "-qam", "main's change");
    expect(await checkMerge(c)).toEqual({ clean: false, conflicts: ["seasons.ts"] });
    const head = sh(dir, "rev-parse", "HEAD");
    const r = await mergeCopy(c, "x");
    expect(r).toMatchObject({ ok: false, conflicts: ["seasons.ts"] });
    expect(sh(dir, "rev-parse", "HEAD")).toBe(head);
    expect(sh(dir, "status", "--porcelain").trim()).toBe("");
    expect(fs.existsSync(c.path)).toBe(true);
  });

  it("won't merge into another branch, or with nothing to merge", async () => {
    const { dir, root } = repo();
    const c = await createCopy(dir, "x", root);
    expect(await mergeCopy(c, "x")).toMatchObject({ ok: false, err: expect.stringMatching(/no changes/) });
    fs.writeFileSync(path.join(c.path, "readme.md"), "changed\n");
    sh(dir, "checkout", "-q", "-b", "other");
    expect(await mergeCopy(c, "x")).toMatchObject({ ok: false, err: expect.stringMatching(/on other now, not main/) });
  });

  it("says so when the project has uncommitted changes in the same file", async () => {
    const { dir, root } = repo();
    const c = await createCopy(dir, "x", root);
    fs.writeFileSync(path.join(c.path, "readme.md"), "copy\n");
    fs.writeFileSync(path.join(dir, "readme.md"), "local edit\n");
    const r = await mergeCopy(c, "x");
    expect(r).toMatchObject({ ok: false, err: expect.stringMatching(/not yet committed/) });
    expect(fs.readFileSync(path.join(dir, "readme.md"), "utf8")).toBe("local edit\n");
  });

  it("discarding removes the folder but keeps its work on its branch, in case", async () => {
    const { dir, root } = repo();
    const c = await createCopy(dir, "throwaway", root);
    fs.writeFileSync(path.join(c.path, "readme.md"), "kept for rescue\n");
    await discardCopy(c);
    expect(fs.existsSync(c.path)).toBe(false);
    expect(sh(dir, "worktree", "list").split("\n").filter(Boolean)).toHaveLength(1);
    expect(sh(dir, "show", `${c.branch}:readme.md`)).toBe("kept for rescue\n");
    // The project itself is untouched.
    expect(fs.readFileSync(path.join(dir, "readme.md"), "utf8")).toBe("# site\n");
  });

  it("a copy made for a chat that never started goes, branch and all", async () => {
    const { dir, root } = repo();
    const c = await createCopy(dir, "never", root);
    await removeCopy(c, "delete");
    expect(sh(dir, "branch", "--list", c.branch).trim()).toBe("");
  });

  it("the bar and the review asking at once share one snapshot", async () => {
    const { dir, root } = repo();
    const c = await createCopy(dir, "both", root);
    fs.writeFileSync(path.join(c.path, "a.txt"), "a\n");
    const [files, check, again] = await Promise.all([copyChanges(c), checkMerge(c), copyChanges(c, true)]);
    expect(files).toEqual([{ file: "a.txt", added: 1, removed: 0 }]);
    expect(again).toEqual(files);
    expect(check.clean).toBe(true);
  });

  it("merges on a PC where git has no name set", async () => {
    const { dir, root } = repo();
    sh(dir, "config", "--unset", "user.name");
    sh(dir, "config", "--unset", "user.email");
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "nohome-"));
    const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, GIT_CONFIG_NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM, GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL };
    Object.assign(process.env, { HOME: home, USERPROFILE: home, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: path.join(home, "none") });
    try {
      const c = await createCopy(dir, "anon", root);
      fs.writeFileSync(path.join(c.path, "readme.md"), "anon\n");
      expect(await mergeCopy(c, "anon")).toEqual({ ok: true, files: 1 });
    } finally {
      for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it("never copies an .env file git would commit", async () => {
    const { dir, root } = repo();
    fs.writeFileSync(path.join(dir, ".env.production"), "SECRET=1\n");
    const c = await createCopy(dir, "noenv", root);
    expect(fs.existsSync(path.join(c.path, ".env.production"))).toBe(false);
    expect(await copyChanges(c)).toEqual([]);
  });

  it("won't discard when its work can't be kept", async () => {
    const { dir, root } = repo();
    const c = await createCopy(dir, "keepme", root);
    fs.writeFileSync(path.join(c.path, "readme.md"), "precious\n");
    // A branch name git refuses to write: the rescue fails, so nothing is removed.
    await expect(discardCopy({ ...c, branch: "bad..name" })).rejects.toThrow(/nothing was discarded/);
    expect(fs.readFileSync(path.join(c.path, "readme.md"), "utf8")).toBe("precious\n");
  });

  it("copies the project's .env files git doesn't keep", async () => {
    const { dir, root } = repo();
    fs.writeFileSync(path.join(dir, ".env.local"), "KEY=1\n");
    fs.writeFileSync(path.join(dir, ".gitignore"), ".env*\n");
    sh(dir, "add", ".gitignore");
    sh(dir, "commit", "-qm", "ignore");
    const c = await createCopy(dir, "env", root);
    expect(fs.readFileSync(path.join(c.path, ".env.local"), "utf8")).toBe("KEY=1\n");
    expect(await copyChanges(c)).toEqual([]);
  });
});
