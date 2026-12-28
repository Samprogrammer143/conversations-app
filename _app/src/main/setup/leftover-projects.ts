// A project coming to a PC that may already have something in its place: an older copy, one with
// work of its own, a download that was cut off, or another folder of the same name. The rules:
// - nothing that's there is ever overwritten, moved or deleted, whatever it is;
// - a copy is only brought up to date when that loses nothing (no changes of its own, and
//   GitHub's version only adds to it);
// - a download is made beside its place and put there once it's whole.

import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { normaliseRemote } from "../sync/repo-read";
import { run } from "../follow/bare";
import { git } from "./git";

export type Found =
  /** Nothing there, or an empty folder. */
  | { kind: "free" }
  /** This project, as GitHub has it. */
  | { kind: "current" }
  /** This project, `behind` versions old, with nothing of its own: it can be brought up to date. */
  | { kind: "older"; behind: number }
  /** This project, with work GitHub doesn't have. Left as it is. */
  | { kind: "own-work"; changed: number; ahead: number; behind: number; busy: boolean }
  /** This project, but GitHub couldn't be asked. Used as it is. */
  | { kind: "unchecked"; why: string }
  /** Something else has the name. */
  | { kind: "taken"; by: "file" | "folder" | "other-project" | "unreadable" };

const same = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const real = (p: string) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
};

export async function lookAt(place: string, remote: string, { fetch = true }: { fetch?: boolean } = {}): Promise<Found> {
  let st: fs.Stats;
  try {
    st = fs.statSync(place);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") return { kind: "taken", by: "unreadable" };
    // (A link to a folder that's gone still has the name.)
    return fs.lstatSync(place, { throwIfNoEntry: false }) ? { kind: "taken", by: "unreadable" } : { kind: "free" };
  }
  if (!st.isDirectory()) return { kind: "taken", by: "file" };
  // A link to a folder somewhere else: bringing this one up to date would change that one.
  if (fs.lstatSync(place).isSymbolicLink()) return { kind: "taken", by: "folder" };
  try {
    if (!fs.readdirSync(place).length) return { kind: "free" };
  } catch {
    return { kind: "taken", by: "unreadable" };
  }
  if (!fs.existsSync(path.join(place, ".git"))) return { kind: "taken", by: "folder" };
  const top = await git(place, ["rev-parse", "--show-toplevel"]);
  // Damaged, or another Windows user's: git won't touch it, and neither does Pigeon.
  if (!top.ok || !same(real(top.out.trim()), real(place))) return { kind: "taken", by: "unreadable" };
  // The address as written in the folder, not as git's own settings rewrite it.
  const urls = (await git(place, ["config", "--local", "--get-regexp", "^remote\\..*\\.url$"])).out.split("\n").filter(Boolean);
  const wanted = normaliseRemote(remote);
  const mine = urls.map((l) => /^remote\.(.+)\.url (.*)$/.exec(l)).find((m) => m && normaliseRemote(m[2]) === wanted);
  if (!mine) return { kind: "taken", by: "other-project" };

  const status = await git(place, ["status", "--porcelain=v1", "-z", "--untracked-files=normal", "--ignore-submodules=none"], { timeoutMs: 2 * 60_000 });
  if (!status.ok) return { kind: "taken", by: "unreadable" };
  const changed = status.out.split("\0").filter(Boolean).length;
  const stashed = (await git(place, ["rev-parse", "--verify", "--quiet", "refs/stash"])).ok;
  const dir = path.resolve(place, (await git(place, ["rev-parse", "--git-dir"])).out.trim());
  // A merge or the like left half done, or a git that's working there right now.
  const busy = ["MERGE_HEAD", "rebase-merge", "rebase-apply", "CHERRY_PICK_HEAD", "REVERT_HEAD", "BISECT_LOG", "index.lock"].some((f) => fs.existsSync(path.join(dir, f)));
  if (fetch) {
    const f = await git(place, ["fetch", "--quiet", "--no-tags", "--no-recurse-submodules", mine[1]], { timeoutMs: 10 * 60_000, env: { GCM_INTERACTIVE: "never" } });
    if (!f.ok) return changed || busy ? { kind: "own-work", changed, ahead: 0, behind: 0, busy } : { kind: "unchecked", why: f.err.slice(-300) };
  }
  // Commits on any branch that GitHub has nowhere.
  const born = (await git(place, ["rev-parse", "--verify", "--quiet", "HEAD"])).ok;
  const only = await git(place, ["rev-list", "--count", "--branches", ...(born ? ["HEAD"] : []), "--not", "--remotes"]);
  // Git couldn't say: never taken for "nothing of its own".
  if (!only.ok) return { kind: "unchecked", why: only.err.slice(-300) };
  const ahead = Number(only.out.trim()) || 0;
  const up = await git(place, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"]);
  const behindOf = up.ok ? await git(place, ["rev-list", "--count", "HEAD..@{upstream}"]) : null;
  if (behindOf && !behindOf.ok) return { kind: "unchecked", why: behindOf.err.slice(-300) };
  const behind = behindOf?.ok ? Number(behindOf.out.trim()) || 0 : 0;
  if (changed || ahead || busy) return { kind: "own-work", changed, ahead, behind, busy };
  // A stash is work too, but it isn't touched by moving forward.
  if (stashed && behind) return { kind: "own-work", changed: 0, ahead: 0, behind, busy: false };
  return behind ? { kind: "older", behind } : { kind: "current" };
}

export type Brought =
  | { ok: true; folder: string; did: "downloaded" | "updated" | "used"; note?: "own-work" | "unchecked" | "not-updated"; missing?: ("submodules" | "lfs")[] }
  | { ok: false; why: "taken"; by: "file" | "folder" | "other-project" | "unreadable"; suggest: string }
  | { ok: false; why: "failed"; err: string; because: "access" | "gone" | "offline" | "names" | "disk" | "blocked" | "other" };

/** "web 2" beside a "web" that's something else. */
export function freeName(place: string): string {
  for (let i = 2; ; i++) if (!fs.lstatSync(`${place} ${i}`, { throwIfNoEntry: false })) return `${place} ${i}`;
}

const HOLDER = ".pigeon-download-";
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** Downloads an earlier Pigeon was cut off in. Only folders it made itself, with its note in them. */
export function clearCutOff(parent: string): number {
  let n = 0;
  let names: string[] = [];
  try {
    names = fs.readdirSync(parent).filter((f) => f.startsWith(HOLDER));
  } catch {}
  for (const f of names) {
    const at = path.join(parent, f);
    try {
      if (!fs.lstatSync(at).isDirectory()) continue;
      const note = JSON.parse(fs.readFileSync(path.join(at, "pigeon.json"), "utf8")) as { id?: string; pid?: number };
      if (note.id !== f.slice(HOLDER.length) || typeof note.pid !== "number" || (note.pid !== process.pid && alive(note.pid))) continue;
      if (note.pid === process.pid && running.has(at)) continue;
      fs.rmSync(at, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
      n++;
    } catch {
      // No note: not known to be Pigeon's, so it stays.
    }
  }
  return n;
}
const running = new Set<string>();

/** Why git couldn't, from what it said, so the person can be told what to do. */
export function because(err: string): Extract<Brought, { why: "failed" }>["because"] {
  if (/no space left|not enough space|disk full|ENOSPC/i.test(err)) return "disk";
  if (/invalid path|filename too long|unable to checkout working tree|ENAMETOOLONG/i.test(err)) return "names";
  if (/could not resolve host|failed to connect|timed? ?out|connection (was )?(reset|refused)|network is unreachable|early eof|unexpected disconnect|RPC failed/i.test(err)) return "offline";
  if (/authentication failed|could not read (username|password)|permission denied \(publickey|terminal prompts disabled|\b40[13]\b|access denied|SAML/i.test(err)) return "access";
  // (GitHub says "not found" for one you may not see, too.)
  if (/repository.*not found|does not appear to be a git repository|\b404\b/i.test(err)) return "gone";
  if (/EPERM|EBUSY|EACCES|permission denied|being used by another/i.test(err)) return "blocked";
  return "other";
}
const failed = (err: string): Brought => ({ ok: false, why: "failed", err: err.replace(/(:\/\/)[^/@\s]+@/g, "$1").slice(-300), because: because(err) });
/** An address without a sign-in written in it: it would be kept in the new copy's settings. */
export const cleanRemote = (u: string) => u.replace(/^(https?:\/\/)[^/@]+@/i, "$1");

/** Parts git leaves out of a plain download: said, never passed over. */
function leftOut(folder: string): ("submodules" | "lfs")[] {
  const out: ("submodules" | "lfs")[] = [];
  if (fs.existsSync(path.join(folder, ".gitmodules"))) out.push("submodules");
  try {
    // With LFS installed the files are the real ones already; without it they're small pointers.
    if (/filter=lfs/.test(fs.readFileSync(path.join(folder, ".gitattributes"), "utf8")) && !fs.existsSync(path.join(folder, ".git", "lfs"))) out.push("lfs");
  } catch {}
  return out;
}

/** Puts the project at `place`, or uses what's there. Safe to call again after anything. */
export async function bringProject(place: string, remote: string, { told, signal, env }: { /** How far, 0 to 1. */ told?: (part: number) => void; signal?: AbortSignal; env?: NodeJS.ProcessEnv } = {}): Promise<Brought> {
  const found = await lookAt(place, remote);
  if (found.kind === "taken") return { ok: false, why: "taken", by: found.by, suggest: freeName(place) };
  if (found.kind === "current") return { ok: true, folder: place, did: "used" };
  if (found.kind === "own-work" || found.kind === "unchecked") return { ok: true, folder: place, did: "used", note: found.kind };
  if (found.kind === "older") {
    // Git itself refuses this if anything there would be lost, files it's told to ignore (a .env) too.
    const r = await git(place, ["merge", "--ff-only", "--no-overwrite-ignore", "--quiet", "@{upstream}"], { timeoutMs: 10 * 60_000 });
    return r.ok ? { ok: true, folder: place, did: "updated" } : { ok: true, folder: place, did: "used", note: "not-updated" };
  }
  const parent = path.dirname(path.resolve(place));
  const id = randomUUID();
  const holder = path.join(parent, HOLDER + id);
  running.add(holder);
  try {
    fs.mkdirSync(parent, { recursive: true });
    clearCutOff(parent);
    fs.mkdirSync(holder);
    fs.writeFileSync(path.join(holder, "pigeon.json"), JSON.stringify({ id, pid: process.pid, for: path.basename(place) }));
    const made = path.join(holder, "files");
    // (Stopped when nothing comes for a while, never for taking long: a slow line can need hours.)
    const c = await run(parent, ["clone", "--progress", "--no-recurse-submodules", "--", cleanRemote(remote), made], {
      signal, yours: true, env: { GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? "ssh -o BatchMode=yes", ...env },
      onErr: (s) => {
        const got = [...s.matchAll(/Receiving objects:\s+(\d+)%/g)].at(-1)?.[1];
        const put = [...s.matchAll(/Updating files:\s+(\d+)%/g)].at(-1)?.[1];
        if (put) told?.(0.9 + Number(put) / 1000);
        else if (got) told?.((Number(got) / 100) * 0.9);
      },
    });
    if (!c.ok) return failed(c.err);
    for (let i = 0; ; i++) {
      // Looked at again: something may have come to be there while it downloaded.
      if (fs.lstatSync(place, { throwIfNoEntry: false })) {
        try {
          // Removes an empty folder only; one with anything in it throws.
          fs.rmdirSync(place);
        } catch {
          return { ok: false, why: "taken", by: "folder", suggest: freeName(place) };
        }
      }
      try {
        fs.renameSync(made, place);
        const missing = leftOut(place);
        return { ok: true, folder: place, did: "downloaded", ...(missing.length ? { missing } : {}) };
      } catch (e) {
        // (A virus scanner can still be reading the new files.)
        if (i >= 240 || !["EPERM", "EBUSY", "EACCES"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e;
        await new Promise((r) => setTimeout(r, 250));
      }
    }
  } catch (e) {
    return failed(`${(e as NodeJS.ErrnoException).code ?? ""} ${(e as Error).message}`);
  } finally {
    running.delete(holder);
    try {
      fs.rmSync(holder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // Cleared at the next download there.
    }
  }
}
