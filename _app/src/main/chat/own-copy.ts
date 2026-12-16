// "Its own copy" (Figma W1/W2): a chat that works on a separate branch of the project, in a git
// worktree of its own, so several chats, on any model, can work on one project at once. You
// review what it changed, then merge it into the branch it started from, or discard it.
//
// The copies live in the app's data folder, not inside the project (nothing new shows up in
// the project's git status): <data>/copies/<n>/<project folder name>, so a copy's folder has
// the project's own name and its chats group with the project even once it is gone.

import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { appDataDir } from "../paths";
import { log } from "../log";

export interface OwnCopy {
  /** The project's working folder (the main worktree's top). */
  repo: string;
  /** The copy's folder. */
  path: string;
  branch: string;
  /** The branch it started from, and merges back into ("main"). */
  base: string;
  /** Where it started: what its changes are measured against. */
  baseCommit: string;
  createdAt: string;
  state: "open" | "merged" | "discarded";
  endedAt?: string;
  /** Files it changed, when it was merged. */
  files?: number;
}

export interface CopyFile {
  file: string;
  added: number;
  removed: number;
  /** A binary file: no line counts. */
  binary?: boolean;
}

export interface MergeCheck {
  /** null: this git can't tell before merging (older than 2.38). */
  clean: boolean | null;
  conflicts: string[];
}

// ------------------------------------------------------------------ git

export class GitError extends Error {
  constructor(
    message: string,
    readonly code: number | null,
    readonly stdout: string,
  ) {
    super(message);
  }
}

/** Runs git; rejects with its own words (stderr) when it fails. */
export function git(cwd: string, args: string[], opts: { env?: NodeJS.ProcessEnv; timeoutMs?: number } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("git", ["-C", cwd, ...args], { windowsHide: true, timeout: opts.timeoutMs ?? 60_000, maxBuffer: 32 * 1024 * 1024, env: opts.env ?? process.env }, (err, stdout, stderr) => {
      if (err) {
        const code = typeof (err as { code?: unknown }).code === "number" ? ((err as { code: number }).code) : null;
        reject(new GitError(String(stderr || err.message).trim().split(/\r?\n/).slice(0, 4).join(" "), code, String(stdout)));
      } else resolve(String(stdout));
    });
  });
}

/** The top of the git project a folder is in; null outside one. */
export async function gitTop(cwd: string): Promise<string | null> {
  try {
    return path.resolve((await git(cwd, ["rev-parse", "--show-toplevel"])).trim());
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ the record (copies.json)

const storeFile = () => path.join(appDataDir(), "own-copies.json");

export function readCopies(): Record<string, OwnCopy> {
  try {
    const v = JSON.parse(fs.readFileSync(storeFile(), "utf8"));
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

export function copyFor(conversationId: string): OwnCopy | null {
  return readCopies()[conversationId] ?? null;
}

/** The chat's copy while it is open (its folder still there). */
export function openCopy(conversationId: string): OwnCopy | null {
  const c = copyFor(conversationId);
  return c?.state === "open" && fs.existsSync(c.path) ? c : null;
}

export function saveCopy(conversationId: string, copy: OwnCopy | null) {
  try {
    const all = readCopies();
    if (copy) all[conversationId] = copy;
    else delete all[conversationId];
    fs.mkdirSync(path.dirname(storeFile()), { recursive: true });
    fs.writeFileSync(storeFile(), JSON.stringify(all, null, 2));
  } catch (e) {
    log("copy", `couldn't save the own copies: ${(e as Error).message}`);
  }
}

// ------------------------------------------------------------------ making one

/** A branch name from the chat's first words: "claude/season-picker-rolls-over". */
export function branchSlug(text: string): string {
  const words = text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, " ")
    .split(/[\s_]+/)
    .filter((w) => w && !/^(the|a|an|to|of|and|please|can|you|could|i|me|my)$/.test(w));
  return words.slice(0, 5).join("-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "chat";
}

/** Why a folder can't have its own copy, or null when it can. */
export async function cannotCopy(cwd: string): Promise<string | null> {
  const top = await gitTop(cwd);
  if (!top) return "This folder isn't a git project, so it can't have its own copy.";
  try {
    await git(top, ["rev-parse", "--verify", "HEAD"]);
  } catch {
    return "This project has no commits yet, so there is nothing to copy.";
  }
  try {
    await git(top, ["symbolic-ref", "-q", "--short", "HEAD"]);
  } catch {
    return "This project isn't on a branch right now (a detached HEAD), so its copy would have nothing to merge back into.";
  }
  return null;
}

/**
 * A new copy of the project the folder is in: a worktree on a new branch, from the last commit
 * of the branch the project is on (changes not yet committed stay in the project).
 */
export async function createCopy(cwd: string, firstWords: string, root = path.join(appDataDir(), "copies")): Promise<OwnCopy> {
  const why = await cannotCopy(cwd);
  if (why) throw new Error(why);
  const repo = (await gitTop(cwd))!;
  const base = (await git(repo, ["symbolic-ref", "--short", "HEAD"])).trim();
  const baseCommit = (await git(repo, ["rev-parse", "HEAD"])).trim();
  const slug = branchSlug(firstWords);
  const taken = new Set(
    (await git(repo, ["branch", "--list", "--format=%(refname:short)", `claude/${slug}*`]))
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean),
  );
  let branch = `claude/${slug}`;
  for (let n = 2; taken.has(branch); n++) branch = `claude/${slug}-${n}`;
  fs.mkdirSync(root, { recursive: true });
  const holder = fs.mkdtempSync(path.join(root, `${slug.slice(0, 20)}-`));
  const dir = path.join(holder, path.basename(repo));
  try {
    await git(repo, ["worktree", "add", "-b", branch, dir, baseCommit], { timeoutMs: 180_000 });
  } catch (e) {
    fs.rmSync(holder, { recursive: true, force: true });
    throw new Error(`Couldn't make its own copy: ${(e as Error).message}`);
  }
  await copyEnvFiles(repo, dir);
  return { repo, path: dir, branch, base, baseCommit, createdAt: new Date().toISOString(), state: "open" };
}

/**
 * The project's .env files that git doesn't keep (.env, .env.local…), so builds and tests run in
 * the copy too. Other ignored files (node_modules) aren't copied: the chat installs them.
 */
export async function copyEnvFiles(repo: string, dir: string) {
  try {
    for (const name of fs.readdirSync(repo)) {
      if (!/^\.env(\..+)?$/.test(name) || fs.existsSync(path.join(dir, name))) continue;
      const from = path.join(repo, name);
      if (!fs.statSync(from).isFile()) continue;
      // Only ones git ignores: anything else would be committed and merged with its secrets.
      const ignored = await git(repo, ["check-ignore", "-q", "--", name]).then(
        () => true,
        () => false,
      );
      if (ignored) fs.copyFileSync(from, path.join(dir, name));
    }
  } catch (e) {
    log("copy", `couldn't copy the .env files: ${(e as Error).message}`);
  }
}

// ------------------------------------------------------------------ what it changed

/** A snapshot being made, or made in the last second, is shared (the bar and the review ask at once). */
const snapshots = new Map<string, { done: number | null; tip: Promise<string> }>();

/** Its changes, committed or not, as one commit (in a throwaway index: the copy's own is left alone). */
function snapshot(copy: OwnCopy, fresh = false): Promise<string> {
  const hit = snapshots.get(copy.path);
  if (!fresh && hit && (hit.done === null || Date.now() - hit.done < 1000)) return hit.tip;
  const entry: { done: number | null; tip: Promise<string> } = { done: null, tip: takeSnapshot(copy) };
  snapshots.set(copy.path, entry);
  entry.tip.then(
    () => (entry.done = Date.now()),
    () => snapshots.get(copy.path) === entry && snapshots.delete(copy.path),
  );
  return entry.tip;
}

async function takeSnapshot(copy: OwnCopy): Promise<string> {
  const index = path.join(os.tmpdir(), `conversations-copy-${randomUUID()}.index`);
  const env = { ...process.env, GIT_INDEX_FILE: index };
  try {
    await git(copy.path, ["read-tree", "HEAD"], { env });
    await git(copy.path, ["add", "-A"], { env, timeoutMs: 120_000 });
    const tree = (await git(copy.path, ["write-tree"], { env })).trim();
    const head = (await git(copy.path, ["rev-parse", "HEAD"])).trim();
    if ((await git(copy.path, ["rev-parse", "HEAD^{tree}"])).trim() === tree) return head;
    return (await withName((e) => git(copy.path, ["commit-tree", tree, "-p", head, "-m", "Conversations: changes not yet committed"], { env: { ...e, GIT_INDEX_FILE: index } }))).trim();
  } finally {
    fs.rmSync(index, { force: true });
  }
}

/** Runs a git step that writes a commit: with the project's own name, or the app's when git has none. */
async function withName<T>(step: (env: NodeJS.ProcessEnv) => Promise<T>): Promise<T> {
  try {
    return await step(process.env);
  } catch (e) {
    if (!/identity|user\.name|user\.email|empty ident|tell me who you are/i.test((e as Error).message)) throw e;
    return step(withIdentity(process.env));
  }
}

/** commit-tree and commit need a name: the project's own, or the app's when git has none. */
function withIdentity(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return { GIT_AUTHOR_NAME: "Conversations", GIT_AUTHOR_EMAIL: "conversations@localhost", GIT_COMMITTER_NAME: "Conversations", GIT_COMMITTER_EMAIL: "conversations@localhost", ...env };
}

export function parseNumstat(out: string): CopyFile[] {
  return out
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => {
      const [a, r, ...rest] = l.split("\t");
      const file = rest.join("\t");
      return a === "-" ? { file, added: 0, removed: 0, binary: true } : { file, added: Number(a) || 0, removed: Number(r) || 0 };
    })
    .filter((f) => f.file);
}

/** Every file it changed since it started, with lines added and removed. */
export async function copyChanges(copy: OwnCopy, fresh = false): Promise<CopyFile[]> {
  const tip = await snapshot(copy, fresh);
  return parseNumstat(await git(copy.path, ["diff", "--numstat", "--no-renames", copy.baseCommit, tip]));
}

/** One file's diff since it started. */
export async function copyFileDiff(copy: OwnCopy, file: string): Promise<string> {
  const tip = await snapshot(copy);
  return git(copy.path, ["diff", "--no-renames", copy.baseCommit, tip, "--", file]);
}

/** Would it merge into its branch as it is now, or does the branch have changes to the same lines? */
export async function checkMerge(copy: OwnCopy, fresh = false): Promise<MergeCheck> {
  const tip = await snapshot(copy, fresh);
  const target = (await git(copy.repo, ["rev-parse", copy.base])).trim();
  try {
    await git(copy.repo, ["merge-tree", "--write-tree", "--name-only", "--no-messages", target, tip]);
    return { clean: true, conflicts: [] };
  } catch (e) {
    const err = e as GitError;
    // 1: conflicts (the tree's id, then the files); anything else: this git can't say.
    if (err.code === 1) return { clean: false, conflicts: err.stdout.split(/\r?\n/).slice(1).map((s) => s.trim()).filter(Boolean) };
    return { clean: null, conflicts: [] };
  }
}

// ------------------------------------------------------------------ merging and discarding

export type MergeResult = { ok: true; files: number } | { ok: false; err: string; conflicts?: string[] };

/**
 * Its changes committed in the copy, then merged into the branch it started from, in the
 * project's folder; nothing is merged when the same lines changed there too. The copy is then
 * removed (the chat's session must be stopped first: Windows keeps a folder in use).
 */
export async function mergeCopy(copy: OwnCopy, title: string): Promise<MergeResult> {
  const on = (await git(copy.repo, ["symbolic-ref", "-q", "--short", "HEAD"]).catch(() => "")).trim();
  if (on !== copy.base) return { ok: false, err: `${path.basename(copy.repo)} is on ${on || "no branch"} now, not ${copy.base}. Switch it back to ${copy.base} to merge.` };
  const files = (await copyChanges(copy, true)).length;
  if (!files) return { ok: false, err: "Its own copy has no changes to merge." };
  if ((await git(copy.path, ["status", "--porcelain"])).trim()) {
    await git(copy.path, ["add", "-A"], { timeoutMs: 120_000 });
    const msg = `${title.trim().slice(0, 72) || "Changes from its own copy"}`;
    try {
      await withName((env) => git(copy.path, ["commit", "-q", "-m", msg], { env, timeoutMs: 10 * 60_000 }));
    } catch (e) {
      // The project's own commit hooks (lint, tests) said no, or took too long.
      return { ok: false, err: `The project's commit checks stopped the commit in its own copy: ${(e as Error).message || "they took too long"}. Nothing has been merged.` };
    }
  }
  const check = await checkMerge(copy, true);
  if (check.clean === false) return { ok: false, err: `Can't merge by itself: ${check.conflicts.join(", ") || "some files"} changed on ${copy.base} too.`, conflicts: check.conflicts };
  try {
    await withName((env) => git(copy.repo, ["merge", "--no-ff", "--no-edit", "-m", `Merge ${copy.branch} (its own copy)`, copy.branch], { env, timeoutMs: 10 * 60_000 }));
  } catch (e) {
    // Leave the project as it was.
    const mergeHead = (await git(copy.repo, ["rev-parse", "--git-path", "MERGE_HEAD"]).catch(() => "")).trim();
    if (mergeHead && fs.existsSync(path.resolve(copy.repo, mergeHead))) await git(copy.repo, ["merge", "--abort"]).catch(() => {});
    const msg = (e as Error).message;
    if (/CONFLICT/.test(msg)) return { ok: false, err: `Can't merge by itself: files changed on ${copy.base} too. Nothing has been merged.`, conflicts: [] };
    if (/would be overwritten|commit your changes or stash/i.test(msg)) return { ok: false, err: `${path.basename(copy.repo)} has changes not yet committed in the same files. Commit or set them aside, then merge.` };
    return { ok: false, err: `Couldn't merge: ${msg}` };
  }
  await removeCopy(copy, "merged");
  return { ok: true, files };
}

/** The copy's folder and branch removed (merged: its branch is in the project now; discarded: gone). */
/**
 * Discarded: its work, committed or not, is kept on its branch (a rescue, nothing else changes);
 * only the folder goes.
 */
export async function discardCopy(copy: OwnCopy): Promise<void> {
  if (fs.existsSync(copy.path)) {
    // Its work goes onto its branch first; if that can't be done, nothing is removed.
    try {
      const tip = await snapshot(copy, true);
      await git(copy.repo, ["update-ref", `refs/heads/${copy.branch}`, tip]);
    } catch (e) {
      throw new Error(`Its changes couldn't be kept on ${copy.branch} (${(e as Error).message || "git failed"}), so nothing was discarded.`);
    }
  }
  await removeCopy(copy, "keep");
}

/**
 * The copy's folder removed, and its branch: "merged" (it is in the project now), "keep"
 * (discarded: kept as a rescue), or "delete" (a copy made for a chat that never started).
 */
export async function removeCopy(copy: OwnCopy, branch: "merged" | "keep" | "delete"): Promise<void> {
  snapshots.delete(copy.path);
  // A session that just stopped can hold the folder for a moment on Windows: a few tries.
  for (let i = 0; ; i++) {
    try {
      await git(copy.repo, ["worktree", "remove", "--force", copy.path], { timeoutMs: 120_000 });
      break;
    } catch (e) {
      // Half removed already (git dropped its record first): the files go below.
      if (i < 4 && fs.existsSync(copy.path) && !/is not a working tree/.test((e as Error).message)) {
        await new Promise((r) => setTimeout(r, 750));
        continue;
      }
      if (!/is not a working tree/.test((e as Error).message)) log("copy", `couldn't remove ${copy.path}: ${(e as Error).message}`);
      fs.rmSync(copy.path, { recursive: true, force: true, maxRetries: 3 });
      await git(copy.repo, ["worktree", "prune"]).catch(() => {});
      break;
    }
  }
  // Its holder folder (copies/<n>), now empty.
  try {
    fs.rmdirSync(path.dirname(copy.path));
  } catch {}
  if (branch !== "keep") await git(copy.repo, ["branch", branch === "delete" ? "-D" : "-d", copy.branch]).catch((e: Error) => log("copy", `branch ${copy.branch} kept: ${e.message}`));
}

/** Copies merged or discarded whose folder couldn't be removed then (it was in use): removed now. */
export async function tidyCopies() {
  for (const c of Object.values(readCopies())) if (c.state !== "open" && fs.existsSync(c.path)) await removeCopy(c, c.state === "discarded" ? "keep" : "merged").catch(() => {});
}
