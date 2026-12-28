// A stand-in for GitHub: repositories are folders, releases are in memory. One account per person,
// any number of PCs signed in as them.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Answer, GitHub } from "../../src/main/follow/repos";

interface R {
  id: number;
  owner: number;
  name: string;
  private: boolean;
  archived: boolean;
  dir: string;
}
export class FakeGitHub {
  repos: R[] = [];
  assets = new Map<number, { release: number; body: Buffer; created_at: string }>();
  releases: { id: number; tag_name: string; repo: number }[] = [];
  people = new Map<string, number>();
  /** Every request, "METHOD path". */
  asked: string[] = [];
  offline = false;
  /** Called before each: may answer instead, or throw. */
  hook: ((method: string, url: string) => Answer | void) | null = null;
  private n = 100;
  constructor(private root: string) {
    fs.mkdirSync(root, { recursive: true });
  }
  private git = (dir: string, ...a: string[]) => execFileSync("git", a, { cwd: dir, encoding: "buffer", stdio: ["ignore", "pipe", "ignore"] });

  as(login: string): GitHub {
    if (!this.people.has(login)) this.people.set(login, ++this.n);
    const me = this.people.get(login)!;
    const info = (r: R) => ({ id: r.id, full_name: `${[...this.people].find(([, i]) => i === r.owner)![0]}/${r.name}`, clone_url: r.dir, name: r.name, size: 10, description: "", default_branch: "main", private: r.private, archived: r.archived, owner: { id: r.owner, login: [...this.people].find(([, i]) => i === r.owner)![0] }, permissions: { push: r.owner === me } });
    const ans = (status: number, json: unknown = {}, body?: Buffer): Answer => ({ status, json, body, headers: { get: () => null } });
    const may = (r: R | undefined) => (r && (!r.private || r.owner === me) ? r : undefined);
    return {
      user: async () => {
        if (this.offline) throw new Error("fetch failed");
        return { id: me, login };
      },
      gitEnv: async () => ({}),
      request: async (method, url, o = {}) => {
        if (this.offline) throw new Error("fetch failed");
        this.asked.push(`${method} ${url}`);
        const h = this.hook?.(method, url);
        if (h) return h;
        const u = new URL(url, "https://api.github.com");
        const p = u.pathname;
        const page = Number(u.searchParams.get("page") ?? 1);
        const cut = <T>(a: T[]) => a.slice((page - 1) * 100, page * 100);
        let m: RegExpExecArray | null;
        if (method === "POST" && p === "/user/repos") {
          const j = o.json as { name: string; private: boolean };
          if (this.repos.some((r) => r.owner === me && r.name === j.name)) return ans(422, { errors: [{ message: "name already exists on this account" }] });
          const r: R = { id: ++this.n, owner: me, name: j.name, private: j.private, archived: false, dir: path.join(this.root, `${login}-${j.name}-${this.n}.git`) };
          fs.mkdirSync(r.dir);
          this.git(r.dir, "init", "-q", "--bare", "--initial-branch=main");
          this.repos.push(r);
          return ans(201, info(r));
        }
        if (method === "GET" && p === "/user/repos") return ans(200, cut(this.repos.filter((r) => r.owner === me).map(info)));
        if ((m = /^\/repositories\/(\d+)(?:\/contents\/(.+))?$/.exec(p))) {
          const r = may(this.repos.find((x) => x.id === Number(m![1])));
          if (!r) return ans(404);
          if (!m[2]) return ans(200, info(r));
          try {
            return ans(200, { content: this.git(r.dir, "show", `main:${m[2]}`).toString("base64") });
          } catch {
            return ans(404);
          }
        }
        if ((m = /^\/repos\/[^/]+\/([^/]+)\/releases(?:\/(assets\/)?(\d+)(\/assets)?)?$/.exec(p))) {
          const r = this.repos.find((x) => x.owner === me && x.name === m![1]);
          if (!r) return ans(404);
          if (!m[3]) {
            if (method === "POST") {
              const rel = { id: ++this.n, tag_name: (o.json as { tag_name: string }).tag_name, repo: r.id };
              this.releases.push(rel);
              return ans(201, rel);
            }
            return ans(200, cut(this.releases.filter((x) => x.repo === r.id)));
          }
          const id = Number(m[3]);
          if (m[2]) {
            const a = this.assets.get(id);
            if (!a) return ans(404);
            if (method === "DELETE") return this.assets.delete(id), ans(204);
            return ans(200, null, a.body);
          }
          if (method === "POST") {
            if ([...this.assets.values()].filter((a) => a.release === id).length >= 1000) return ans(422);
            const a = ++this.n;
            this.assets.set(a, { release: id, body: Buffer.from(o.body!), created_at: new Date().toISOString() });
            return ans(201, { id: a, size: o.body!.length, state: "uploaded" });
          }
          return ans(200, cut([...this.assets].filter(([, a]) => a.release === id).map(([i, a]) => ({ id: i, created_at: a.created_at }))));
        }
        return ans(404);
      },
    };
  }

  /** A repository made elsewhere (the chats' own). */
  has(login: string, name: string, dir: string) {
    this.as(login);
    this.repos.push({ id: ++this.n, owner: this.people.get(login)!, name, private: true, archived: false, dir });
  }
  repo = (name: string) => this.repos.find((r) => r.name === name)!;
  files = (name: string) => {
    try {
      return this.git(this.repo(name).dir, "ls-tree", "-r", "--name-only", "-z", "main").toString("utf8").split("\0").filter(Boolean).sort();
    } catch {
      return [];
    }
  };
  read = (name: string, file: string) => this.git(this.repo(name).dir, "show", `main:${file}`);
  /** Every byte ever stored in it, unpacked: nothing secret may be anywhere in here. */
  everything(name: string): string {
    const dir = this.repo(name).dir;
    const ids = this.git(dir, "cat-file", "--batch-all-objects", "--batch-check=%(objectname) %(objecttype)").toString().trim().split("\n").filter(Boolean);
    return ids.map((l) => l.split(" ")).map(([id, type]) => this.git(dir, "cat-file", type === "tree" ? "-p" : type, id).toString("latin1")).join("\n");
  }
}
