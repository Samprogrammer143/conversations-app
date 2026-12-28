// The repositories Pigeon makes for you, and the question asked before anything goes up: is it
// still yours, and still private? GitHub is asked by the repository's own number (its name can be
// given to another), with the same sign-in git then uses. No clear yes, and nothing goes up.

export interface Answer {
  status: number;
  json: unknown;
  body?: Buffer;
  headers?: { get(name: string): string | null };
}
/** GitHub with your sign-in (setup/github-account.ts; a stand-in in tests). Throws when it can't be reached. */
export interface GitHub {
  request(method: string, url: string, o?: { json?: unknown; body?: Buffer; type?: string; accept?: string; raw?: boolean; signal?: AbortSignal; timeoutMs?: number }): Promise<Answer>;
  user(): Promise<{ id: number; login: string }>;
  /** What git needs to use that same sign-in, and no other. */
  gitEnv(): Promise<NodeJS.ProcessEnv>;
}

export interface Repo {
  id: number;
  owner: number;
  /** "you/name", as it was when last asked. */
  name: string;
  url: string;
}
type Info = { id?: number; full_name?: string; clone_url?: string; private?: boolean; archived?: boolean; owner?: { id?: number; type?: string }; permissions?: { push?: boolean }; created_at?: string };
export type Standing = "yours" | "public" | "not-yours" | "archived" | "gone" | "unknown";

const asRepo = (r: Info): Repo | null => (typeof r.id === "number" && typeof r.owner?.id === "number" && r.full_name && r.clone_url ? { id: r.id, owner: r.owner.id, name: r.full_name, url: r.clone_url } : null);

/** Slowed down by GitHub, not refused: when to ask again (ms), or null. */
export function slowedDown(a: Answer): number | null {
  if (a.status !== 403 && a.status !== 429) return null;
  const after = Number(a.headers?.get("retry-after"));
  if (after > 0) return after * 1000;
  if (a.headers?.get("x-ratelimit-remaining") === "0") return Math.max(1000, Number(a.headers.get("x-ratelimit-reset")) * 1000 - Date.now());
  return a.status === 429 || /rate limit|abuse/i.test(JSON.stringify(a.json ?? "")) ? 60_000 : null;
}

/** A name GitHub takes. */
export const slug = (s: string) => s.normalize("NFKD").replace(/[^\w.-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 60).toLowerCase() || "project";

export class Repos {
  private asked = new Map<number, { at: number; standing: Standing; repo: Repo }>();
  constructor(private gh: GitHub) {}

  /** `repo` is brought up to date when it was renamed. */
  async standing(repo: Repo, { fresh = false } = {}): Promise<{ standing: Standing; repo: Repo }> {
    const had = this.asked.get(repo.id);
    if (!fresh && had && had.standing === "yours" && Date.now() - had.at < 5 * 60_000) return { standing: had.standing, repo: had.repo };
    let out: { standing: Standing; repo: Repo } = { standing: "unknown", repo };
    try {
      const [me, a] = await Promise.all([this.gh.user(), this.gh.request("GET", `/repositories/${repo.id}`)]);
      if (a.status === 200) {
        const r = a.json as Info;
        const now = asRepo(r);
        if (!now || now.id !== repo.id) out = { standing: "unknown", repo };
        else if (r.private !== true) out = { standing: "public", repo: now };
        else if (now.owner !== me.id || me.id !== repo.owner) out = { standing: "not-yours", repo: now };
        else if (r.archived || r.permissions?.push === false) out = { standing: "archived", repo: now };
        else out = { standing: "yours", repo: now };
      } else if (a.status === 404) out = { standing: me.id === repo.owner ? "gone" : "not-yours", repo }; // (Another account can't see it at all.)
    } catch {
      // Not reached: unknown.
    }
    this.asked.set(repo.id, { at: Date.now(), ...out });
    return out;
  }

  /** A new private one of your own. `told` is given it before anything else is done with it, so a second is never made. */
  async make(name: string, description: string): Promise<{ ok: true; repo: Repo } | { ok: false; err: string }> {
    const me = await this.gh.user();
    for (let i = 1; i <= 30; i++) {
      const a = await this.gh.request("POST", "/user/repos", { json: { name: i === 1 ? name : `${name}-${i}`, private: true, description, has_issues: false, has_wiki: false, has_projects: false } });
      if (a.status === 422 && /already exists/i.test(JSON.stringify(a.json))) continue;
      const r = a.json as Info;
      const repo = a.status === 201 ? asRepo(r) : null;
      if (repo && r.private === true && repo.owner === me.id) return { ok: true, repo };
      const wait = slowedDown(a);
      if (wait !== null) return { ok: false, err: "GitHub asks to wait a little. Pigeon tries again by itself." };
      if (a.status === 403 || a.status === 404) return { ok: false, err: "That GitHub sign-in isn’t allowed to make repositories." };
      if (a.status === 401) return { ok: false, err: "GitHub didn’t accept the sign-in. Sign in again." };
      return { ok: false, err: "GitHub couldn’t make the repository. Try again in a moment." };
    }
    return { ok: false, err: `You already have many repositories called ${name}.` };
  }

  /** Your own private repositories whose name starts so (oldest first). */
  async named(start: string): Promise<Repo[]> {
    const me = await this.gh.user();
    const out: Repo[] = [];
    for (let page = 1; page <= 50; page++) {
      const a = await this.gh.request("GET", `/user/repos?affiliation=owner&visibility=private&per_page=100&page=${page}`);
      if (a.status !== 200 || !Array.isArray(a.json)) throw new Error("GitHub couldn’t say which repositories you have.");
      for (const r of a.json as Info[]) {
        const repo = asRepo(r);
        if (repo && repo.owner === me.id && r.private === true && repo.name.split("/")[1].toLowerCase().startsWith(start)) out.push(repo);
      }
      if (a.json.length < 100) break;
    }
    return out.sort((a, b) => a.id - b.id);
  }
}
