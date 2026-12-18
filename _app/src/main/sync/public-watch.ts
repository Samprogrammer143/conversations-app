// A conversations repository made public after setup (setup itself refuses a public one). Every
// few hours GitHub is asked, without signing in, whether anyone can read it. While it can,
// a marker file in the sync folder tells the sync engine to upload nothing (terminal Claude
// Code on this PC included), and the app shows why. Made private again, both go.

import fs from "node:fs";
import path from "node:path";

export type Visibility = "public" | "private" | "unknown";

/** The marker the sync engine looks for before it uploads (engine.mjs, pushHead). */
export const PUBLIC_MARKER = "repo-public.json";

const EVERY_MS = 6 * 60 * 60_000;

/** owner/name of a github.com remote (https or ssh), or null. */
export function githubRepoOf(remote: string): string | null {
  const m = /github\.com[/:]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(remote.replace(/^https:\/\/[^@/]+@/, "https://"));
  return m ? `${m[1]}/${m[2]}` : null;
}

type Get = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{ status: number; json(): Promise<unknown> }>;

/**
 * What GitHub says without signing in: 404 is private (or missing); 200 says which; anything else
 * (rate limited, a proxy's page) is unknown. `get` is the app's own fetch (Electron's net.fetch,
 * which goes through this PC's proxy settings).
 */
export async function askGitHub(repo: string, get: Get = fetch as unknown as Get, timeoutMs = 10_000): Promise<Visibility> {
  try {
    const r = await get(`https://api.github.com/repos/${repo}`, { headers: { accept: "application/vnd.github+json", "user-agent": "conversations-sync" }, signal: AbortSignal.timeout(timeoutMs) });
    if (r.status === 404) return "private";
    if (r.status !== 200) return "unknown";
    const info = (await r.json()) as { private?: unknown } | null;
    return info?.private === false ? "public" : info?.private === true ? "private" : "unknown";
  } catch {
    return "unknown";
  }
}

export class PublicWatch {
  private checkedAt = 0;
  private remote = "";

  constructor(
    private syncDir: () => string,
    private ask: (repo: string) => Promise<Visibility> = (repo) => askGitHub(repo),
    private now: () => number = Date.now,
  ) {}

  private marker() {
    return path.join(this.syncDir(), PUBLIC_MARKER);
  }

  /** The repository the marker was left for (null: none, or one that can't be read). */
  private marked(): string | null {
    try {
      const m = JSON.parse(fs.readFileSync(this.marker(), "utf8")) as { repo?: unknown };
      return typeof m.repo === "string" ? m.repo : null;
    } catch {
      return null;
    }
  }

  /** Whether the repository is public now (asked again when it's time, or when the remote changed). */
  async isPublic(remote: string): Promise<boolean> {
    const repo = githubRepoOf(remote);
    // No GitHub repository, or a marker left for another one: never a reason to stop uploading.
    const markedFor = this.marked();
    if (!repo || (fs.existsSync(this.marker()) && markedFor !== repo)) {
      fs.rmSync(this.marker(), { force: true });
      if (!repo) return false;
    }
    const marked = this.marked() === repo;
    // While it's public it's asked again sooner, so making it private takes effect quickly.
    const due = remote !== this.remote || this.now() - this.checkedAt > (marked ? 5 * 60_000 : EVERY_MS);
    if (!due) return marked;
    const seen = await this.ask(repo);
    this.remote = remote;
    // GitHub didn't say: asked again in ten minutes, not hours.
    this.checkedAt = seen === "unknown" ? this.now() - (marked ? 0 : EVERY_MS - 10 * 60_000) : this.now();
    if (seen === "public") {
      fs.writeFileSync(this.marker(), JSON.stringify({ repo, at: new Date(this.now()).toISOString() }));
      return true;
    }
    if (seen === "private") fs.rmSync(this.marker(), { force: true });
    return seen === "private" ? false : marked;
  }
}
