// The GitHub account the setup uses (main/setup/github-account.ts) and the workspaces found in it
// (find-workspaces.ts), with a stand-in for GitHub and for the sign-in helper.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const logged: string[] = [];
vi.mock("../src/main/log", () => ({ log: (_: string, s: string) => logged.push(s) }));
const { GitHubAccount, GitHubError, keepIn, namedIn } = await import("../src/main/setup/github-account");
const { countIn, findWorkspaces, isWorkspaceRoot, takeLink, takeWorkspace } = await import("../src/main/setup/find-workspaces");
const { chatsRepository } = await import("../src/main/first-run/github");
const { MadeNote } = await import("../src/main/setup/guide");

const made: string[] = [];
afterEach(() => {
  for (const d of made.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
/** A stand-in for Git Credential Manager: says who's asked for, and keeps what it was asked. */
function manager(script = `[ "$1" = get ] && printf 'username=me\\npassword=stand-in\\n'`) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gh-acc-"));
  made.push(dir);
  const at = (f: string) => path.join(dir, f).replace(/\\/g, "/");
  fs.writeFileSync(at("m.sh"), `#!/bin/sh\necho "$*" >> "${at("asked")}"\nD="${at("")}"\ncase "$1" in get|store|erase) cat > "${at("input")}";; esac\n${script}\nexit 0\n`, { mode: 0o755 });
  return { manager: `!sh "${at("m.sh")}"`, asked: () => (fs.existsSync(at("asked")) ? fs.readFileSync(at("asked"), "utf8").trim().split("\n") : []), input: () => fs.readFileSync(at("input"), "utf8"), dir };
}
type Answer = { status?: number; body?: unknown; headers?: Record<string, string> } | "gone";
function hub(answer: (method: string, at: string, body: any) => Answer) {
  const calls: string[] = [];
  const fetcher = (async (url: string, o: RequestInit) => {
    const at = url.replace("https://api.github.com", "");
    calls.push(`${o.method} ${at}`);
    const a = answer(String(o.method), at, o.body ? JSON.parse(String(o.body)) : null);
    if (a === "gone") throw new TypeError("fetch failed");
    return new Response(a.status === 204 ? null : JSON.stringify(a.body ?? {}), { status: a.status ?? 200, headers: a.headers });
  }) as unknown as typeof fetch;
  return { calls, fetcher };
}
const repo = (id: number, full: string, more: Record<string, unknown> = {}) => ({ id, name: full.split("/")[1], full_name: full, owner: { login: full.split("/")[0] }, private: true, clone_url: `https://github.com/${full}.git`, size: 100, description: "", permissions: { push: true }, ...more });
const kind = (p: Promise<unknown>) => p.then(() => "fine", (e) => (e instanceof GitHubError ? e.kind : String(e)));
const account = (h: { fetcher: typeof fetch }, m = manager()) => new GitHubAccount({ manager: m.manager, fetcher: h.fetcher });

describe("the GitHub account", () => {
  it("signs in once, however many ask, and keeps the sign-in out of the log and its errors", async () => {
    const m = manager();
    const h = hub((_, at) => (at === "/user" ? { body: { login: "me", name: "Me" } } : { status: 500 }));
    const gh = account(h, m);
    await Promise.all([gh.user(), gh.repositories().catch(() => {}), gh.request("GET", "/x")]);
    // (And has it kept, so the sync's own git doesn't ask again.)
    expect(m.asked()).toEqual(["get", "store"]);
    const e = await gh.get("/x").catch((x) => x);
    expect(JSON.stringify([e, String(e), logged])).not.toContain("stand-in");
  });

  it("tells no internet, wait, a refused sign-in, not allowed and not there apart", async () => {
    const h = hub((_, at): Answer => {
      if (at === "/offline") return "gone";
      if (at === "/slow") return { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "2000000000" } };
      if (at === "/abuse") return { status: 403, headers: { "retry-after": "60" } };
      if (at === "/many") return { status: 429 };
      if (at === "/no") return { status: 403, body: { message: "Must have admin rights" } };
      return { status: 404 };
    });
    const gh = account(h);
    expect(await kind(gh.get("/offline"))).toBe("offline");
    const slow = await gh.get("/slow").catch((e) => e);
    expect([slow.kind, slow.retryAt]).toEqual(["limit", 2_000_000_000_000]);
    expect(await kind(gh.get("/abuse"))).toBe("limit");
    expect(await kind(gh.get("/many"))).toBe("limit");
    expect(await kind(gh.get("/no"))).toBe("no-access");
    expect(await kind(gh.get("/gone"))).toBe("not-found");
  });

  it("a refused sign-in is dropped, and the next try asks again; none at all is said as such", async () => {
    const m = manager();
    let n = 0;
    const gh = account(hub(() => (n++ ? { body: { login: "me" } } : { status: 401 })), m);
    expect(await kind(gh.user())).toBe("refused");
    expect((await gh.user()).login).toBe("me");
    // (Asked again at once; this helper only has the very same one, so that was all.)
    expect(m.asked()).toEqual(["get", "erase", "get", "get", "store"]);
    expect(await kind(account(hub(() => ({})), manager(":")).user())).toBe("no-sign-in");
  });

  it("reads every page, and says when GitHub gave only some", async () => {
    const page = (n: number, from: number) => Array.from({ length: n }, (_, i) => repo(from + i, `me/r${from + i}`));
    const pages = [page(100, 1), page(100, 101), page(7, 201)];
    const all = await account(hub((_, at) => ({ body: pages[Number(/[?&]page=(\d+)/.exec(at)![1]) - 1] }))).repositories();
    expect([all.list.length, all.complete]).toEqual([207, true]);
    const cut = await account(hub((_, at) => (/[?&]page=2/.test(at) ? { status: 502 } : { body: pages[0] }))).repositories();
    expect([cut.list.length, cut.complete]).toEqual([100, false]);
    const sso = await account(hub(() => ({ body: pages[2], headers: { "x-github-sso": "partial-results; organizations=1" } }))).repositories();
    expect(sso.complete).toBe(false);
  });

  it("a lost answer never makes a second repository, now or after a restart", async () => {
    const there: any[] = [];
    let lose = true;
    const h = hub((method, at, body) => {
      if (at === "/user") return { body: { login: "me" } };
      if (method === "POST") {
        there.push(repo(9, `me/${body.name}`, { size: 0, description: body.description, created_at: new Date().toISOString() }));
        return "gone";
      }
      if (lose) return "gone";
      const r = there.find((x) => at === `/repos/${x.full_name}`);
      return r ? { body: r } : { status: 404 };
    });
    let note: any = null;
    const ask = { name: "pigeon-chats", description: "d", before: (m: any) => (note = m) };
    expect(await kind(account(h).makeRepository(ask))).toBe("offline");
    expect(note.name).toBe("pigeon-chats");
    lose = false;
    // The app was started again: only what it wrote down is known.
    const r = await account(h).makeRepository({ ...ask, resume: note });
    expect(r.fullName).toBe("me/pigeon-chats");
    expect(there).toHaveLength(1);
    // And with GitHub back at once, the same try finds it.
    there.length = 0;
    expect((await account(h).makeRepository(ask)).fullName).toBe("me/pigeon-chats");
    expect(there).toHaveLength(1);
  });

  it("one with the same name that was there before isn't taken for it", async () => {
    const names: string[] = [];
    const old = repo(1, "me/pigeon-chats", { size: 0, description: "d", created_at: "2020-01-01T00:00:00Z" });
    const h = hub((method, at, body) => {
      if (at === "/user") return { body: { login: "me" } };
      if (method !== "POST") return { body: old };
      names.push(body.name);
      return body.name === "pigeon-chats" ? { status: 422, body: { errors: [{ message: "name already exists on this account" }] } } : { status: 201, body: repo(2, `me/${body.name}`) };
    });
    const r = await account(h).makeRepository({ name: "pigeon-chats", description: "d", resume: { name: "pigeon-chats", at: new Date().toISOString() } });
    expect(r.name).toBe("pigeon-chats-2");
    expect(names).toEqual(["pigeon-chats", "pigeon-chats-2"]);
  });

  it("another account: the one just added is used, and git is told which", async () => {
    const m = manager(`case "$1 $2" in
"github list") cat "$D/list" 2>/dev/null; echo old ;;
"github login") echo new > "$D/list" ;;
"get "*) grep -q username=new "$D/input" && printf 'username=new\\npassword=n\\n' || printf 'username=old\\npassword=o\\n' ;;
esac`);
    let id = 2;
    const keep = keepIn(() => path.join(m.dir, "account.json"));
    const fetcher = (async (_: string, o: any) => new Response(JSON.stringify(o.headers.authorization === "Bearer n" ? { login: "new", id } : { login: "old", id: 1 }))) as unknown as typeof fetch;
    const gh = new GitHubAccount({ manager: m.manager, fetcher, keep });
    expect((await gh.user()).login).toBe("old");
    expect(gh.addressFor("https://github.com/a/b.git")).toBe("https://github.com/a/b.git");
    await gh.useAnother();
    expect((await gh.user()).login).toBe("new");
    expect(gh.addressFor("https://github.com/a/b.git")).toBe("https://new@github.com/a/b.git");
    // The one the sync uses stays saved.
    expect(m.asked().some((a) => a.startsWith("erase"))).toBe(false);
    // After a restart it's still that one; one that turns out to be somebody else's isn't used.
    const again = () => new GitHubAccount({ manager: m.manager, fetcher, keep });
    expect((await again().whoami()).login).toBe("new");
    expect(fs.readFileSync(path.join(m.dir, "account.json"), "utf8")).toBe('{"login":"new","id":2}');
    id = 3;
    expect(await kind(again().whoami())).toBe("refused");
  });

  it("another account that isn't signed in to after all changes nothing", async () => {
    const m = manager(`case "$1 $2" in
"github list") cat "$D/list" 2>/dev/null; echo old ;;
"github login") echo new > "$D/list" ;;
"get "*) grep -q username=new "$D/input" && exit 1; printf 'username=old\\npassword=o\\n' ;;
esac`);
    const keep = { read: () => null, write: vi.fn() };
    const gh = new GitHubAccount({ manager: m.manager, fetcher: hub(() => ({ body: { login: "old", id: 1 } })).fetcher, keep });
    await gh.user();
    expect(await kind(gh.useAnother())).toBe("no-sign-in");
    expect((await gh.user()).login).toBe("old");
    expect(gh.addressFor("https://github.com/a/b.git")).toBe("https://github.com/a/b.git");
    expect(keep.write).not.toHaveBeenCalled();
  });

  it("asked for by you, a sign-in GitHub no longer takes is asked for again, once", async () => {
    const m = manager(`D2="$D"; case "$1" in
get) [ -f "$D2/fresh" ] && printf 'username=me\\npassword=new\\n' || printf 'username=me\\npassword=old\\n' ;;
erase) touch "$D2/fresh" ;;
esac`);
    let good = "Bearer new";
    const fetcher = (async (_: string, o: any) => new Response(JSON.stringify({ login: "me", id: 1 }), { status: o.headers.authorization === good ? 200 : 401 })) as unknown as typeof fetch;
    const make = () => new GitHubAccount({ manager: m.manager, fetcher });
    // What runs by itself only says so.
    expect(await kind(make().whoami())).toBe("refused");
    expect(m.asked()).toEqual(["get"]);
    const gh = make();
    await gh.signIn();
    expect((await gh.whoami()).login).toBe("me");
    good = "none";
    expect(await kind(make().signIn())).toBe("refused");
  });

  it("the account an address names; never a key in its place", () => {
    expect(["https://maya@github.com/m/x.git", "https://github.com/m/x", "https://ghp_abcdef@github.com/m/x", "https://x-access-token@github.com/m/x", "https://me:pw@github.com/m/x", "git@github.com:m/x.git", "https://maya@gitlab.com/m/x"].map(namedIn)).toEqual(["maya", null, null, null, null, null, null]);
  });

  it("what runs by itself never opens the browser, and its sign-in goes to GitHub's two addresses only", async () => {
    const m = manager(`[ "$GCM_INTERACTIVE" = never ] || exit 1; [ "$1" = get ] && printf 'username=me\\npassword=stand-in\\n'`);
    const asked: { at: string; auth: string }[] = [];
    let status = 200;
    const gh = new GitHubAccount({ manager: m.manager, fetcher: (async (at: string, o: any) => (asked.push({ at, auth: o.headers.authorization }), new Response(JSON.stringify({ id: 7, login: "me" }), { status }))) as unknown as typeof fetch });
    expect(await gh.whoami()).toEqual({ id: 7, login: "me" });
    await expect(gh.send("GET", "https://example.com/x")).rejects.toThrow("Not GitHub");
    await expect(gh.send("GET", "https://uploads.github.com.example.com/x")).rejects.toThrow("Not GitHub");
    await gh.send("POST", "https://uploads.github.com/repos/me/a/releases/1/assets?name=x", { body: Buffer.from("x") });
    expect(asked.map((x) => x.at)).toEqual(["https://api.github.com/user", "https://uploads.github.com/repos/me/a/releases/1/assets?name=x"]);
    const env = await gh.gitEnv();
    expect(env.GIT_CONFIG_KEY_1).toBe("http.https://github.com/.extraheader");
    expect(env.GIT_CONFIG_VALUE_1).toBe(`AUTHORIZATION: basic ${Buffer.from("me:stand-in").toString("base64")}`);
    // A refused one is asked for again, not used for ever.
    status = 401;
    expect((await gh.send("GET", "/user/repos")).status).toBe(401);
    const before = m.asked().length;
    await gh.send("GET", "/user/repos");
    expect(m.asked().length).toBe(before + 1);
  });

  it("knows how far GitHub's clock is from this PC's", async () => {
    const gh = account(hub(() => ({ body: { login: "me" }, headers: { date: new Date(Date.now() + 14 * 60_000).toUTCString() } })));
    await gh.user();
    expect(Math.round(gh.clockOff! / 60_000)).toBe(14);
  });
});

describe("the workspaces in it", () => {
  it("are told by what's in them, never by their name", () => {
    expect(isWorkspaceRoot(["_devices", "_state", "site"])).toBe(true);
    expect(isWorkspaceRoot([".pigeon-workspace"])).toBe(true);
    expect(isWorkspaceRoot(["_sync", "_shared"])).toBe(true);
    // Pigeon's own code, and any other project.
    expect(isWorkspaceRoot(["_sync", "_app", "README.md"])).toBe(false);
    expect(isWorkspaceRoot(["src", "package.json"])).toBe(false);
    expect(countIn(["site/a1/meta.json", "site/a1/transcript.jsonl", "_home/b/meta.json", "_shared/people/x.json", "_shared/skills/meta.json", "_devices/home-pc.json", "_devices/relay.json", "_devices/keys/home.json"])).toEqual({ chats: 2, people: 1, devices: ["_devices/home-pc.json"] });
  });

  const world = () => {
    const repos = [repo(1, "me/pigeon-chats"), repo(2, "me/my-notes", { size: 5000 }), repo(3, "maya/studio", { size: 2000 }), repo(4, "me/chats-old", { archived: true }), repo(5, "me/open", { private: false })];
    const roots: Record<string, string[]> = { "me/pigeon-chats": ["src"], "me/my-notes": ["_devices"], "maya/studio": ["_state"], "me/chats-old": ["_devices"] };
    const device = (name: string, at: string) => ({ body: { content: Buffer.from(JSON.stringify({ name, lastSeenAt: at })).toString("base64") } });
    return hub((method, at) => {
      if (at === "/user") return { body: { login: "me" } };
      if (at.startsWith("/user/repos?")) return { body: repos };
      if (method === "PATCH") return { status: 204 };
      if (at.startsWith("/user/repository_invitations")) return { body: [{ id: 12, inviter: { login: "leo" }, repository: repo(3, "maya/studio") }] };
      if (at === "/users/maya") return { body: { name: "Maya" } };
      const id = /^\/repositories\/(\d+)$/.exec(at);
      if (id) return { body: repos.find((r) => r.id === Number(id[1])) };
      const m = /^\/repos\/([^/]+\/[^/]+)\/(.*)$/.exec(at)!;
      if (m[2] === "contents/") return roots[m[1]] ? { body: roots[m[1]].map((name) => ({ name })) } : { status: 404 };
      if (m[2].startsWith("git/trees")) return { body: { tree: ["a/1/meta.json", "a/2/meta.json", "_devices/laptop.json", "_devices/home.json", ...(m[1] === "maya/studio" ? ["_shared/people/1.json", "_shared/people/2.json"] : [])].map((path) => ({ path })) } };
      return m[2].endsWith("home.json") ? device("Home PC", "2026-12-20") : device("Laptop", "2026-12-01");
    });
  };

  it("come with their PCs, who shares them, and why one can't be used", async () => {
    const h = world();
    const r = await findWorkspaces(account(h));
    expect(r).toMatchObject({ account: "me", complete: true, error: null });
    expect(r.list.map((w) => [w.name, w.from, w.invited, w.no !== null])).toEqual([["studio", "leo", true, false], ["my-notes", null, false, false], ["studio", "Maya", false, false], ["chats-old", null, false, true]]);
    expect(r.list[1]).toMatchObject({ pcs: ["Home PC", "Laptop"], chats: 2, people: null, bytes: 5000 * 1024 });
    expect(r.list[2]).toMatchObject({ people: 2, chats: 2 });
    expect(h.calls.some((c) => c.includes("me/open"))).toBe(false);
  });

  it("nothing found and couldn't look are told apart", async () => {
    const none = await findWorkspaces(account(hub((_, at) => (at === "/user" ? { body: { login: "me" } } : { body: [] }))));
    expect(none).toMatchObject({ account: "me", list: [], complete: true, error: null });
    const off = await findWorkspaces(account(hub(() => "gone")));
    expect(off.list).toEqual([]);
    expect(off.complete).toBe(false);
    expect(off.error).toMatch(/couldn't be reached/);
  });

  it("are looked at again before one is used; an invitation is accepted first", async () => {
    const h = world();
    expect((await takeWorkspace(account(h), "invite:12")).fullName).toBe("maya/studio");
    expect(h.calls).toContain("PATCH /user/repository_invitations/12");
    await expect(takeWorkspace(account(h), "1")).rejects.toThrow(/isn’t a Pigeon workspace/);
    await expect(takeWorkspace(account(h), "4")).rejects.toThrow(/archived/);
    await expect(takeWorkspace(account(h), "5")).rejects.toThrow(/Anyone can read it/);
    await expect(takeWorkspace(account(h), "invite:99")).rejects.toThrow(/invitation is gone/);
  });

  it("isn't used while GitHub doesn't say what's in it; an invitation accepted by then still counts", async () => {
    let contents: Answer = { status: 502 };
    let open = true;
    const h = hub((method, at) => {
      if (method === "PATCH") return (open = false), { status: 204 };
      if (at.startsWith("/user/repository_invitations")) return { body: open ? [{ id: 77, repository: repo(7, "maya/team") }] : [] };
      return at === "/repositories/7" ? { body: repo(7, "maya/team") } : at.endsWith("/contents/") ? contents : { status: 404 };
    });
    await expect(takeWorkspace(account(h), "7")).rejects.toThrow(/didn’t say what is in that repository/);
    contents = { body: { message: "odd" } };
    await expect(takeWorkspace(account(h), "7")).rejects.toThrow(/didn’t say/);
    await expect(takeWorkspace(account(h), "invite:77")).rejects.toThrow(/didn’t say/);
    contents = { body: [{ name: "_devices" }] };
    expect((await takeWorkspace(account(h), "invite:77")).fullName).toBe("maya/team");
  });
});

describe("a new one for your chats", () => {
  /** GitHub with two accounts; `on` is the one signed in. */
  function github() {
    const there = new Map<number, any>();
    const s = { on: { id: 1, login: "a" }, there, h: null as unknown as ReturnType<typeof hub> };
    s.h = hub((method, at, body) => {
      if (at === "/user") return { body: s.on };
      if (method === "POST") {
        if ([...there.values()].some((r) => r.full_name === `${s.on.login}/${body.name}`)) return { status: 422, body: { errors: [{ message: "name already exists on this account" }] } };
        const r = repo(100 + there.size + 1, `${s.on.login}/${body.name}`, { size: 0, description: body.description, created_at: new Date().toISOString() });
        there.set(r.id, r);
        return { status: 201, body: r };
      }
      const r = [...there.values()].find((x) => (at === `/repositories/${x.id}` || at === `/repos/${x.full_name}`) && x.owner.login === s.on.login);
      return r && !r.gone ? { body: r } : { status: 404 };
    });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gh-note-"));
    made.push(dir);
    // (Each is the app started again: only the note is known.)
    const ask = (inUse?: (r: string) => boolean) => chatsRepository(account(s.h), new MadeNote(() => path.join(dir, "made.json")), inUse);
    return { ...s, s, ask };
  }
  it("is the same one when it wasn't connected yet", async () => {
    const g = github();
    const first = await g.ask();
    expect(await g.ask()).toBe(first);
    expect(g.there.size).toBe(1);
  });
  it("is another in another account", async () => {
    const g = github();
    await g.ask();
    g.s.on = { id: 2, login: "b" };
    expect(await g.ask()).toBe("https://github.com/b/pigeon-chats.git");
  });
  it("is another when that one was deleted, made public, or is in use here already", async () => {
    const g = github();
    await g.ask();
    g.there.get(101).gone = true;
    expect(await g.ask()).toBe("https://github.com/a/pigeon-chats-2.git");
    g.there.get(102).private = false;
    const third = await g.ask();
    expect(third).toBe("https://github.com/a/pigeon-chats-3.git");
    expect(await g.ask((r) => r === third)).toBe("https://github.com/a/pigeon-chats-4.git");
  });
  it("GitHub not answering makes none, and forgets nothing", async () => {
    const g = github();
    const first = await g.ask();
    const quiet = account(hub((_, at) => (at === "/user" ? { body: g.s.on } : "gone")));
    const note = { read: () => ({ making: null, made: { repository: 101, account: 1 } }), asking: vi.fn(), made: vi.fn() } as any;
    expect(await kind(chatsRepository(quiet, note))).toBe("offline");
    expect(note.asking).not.toHaveBeenCalled();
    expect(await g.ask()).toBe(first);
  });
});

describe("a pasted link", () => {
  const world = (contents: Answer, more: Record<string, unknown> = {}) => hub((_, at) => (at === "/repos/me/x" ? { body: repo(1, "me/x", more) } : at === "/repos/me/x/contents/" ? contents : { status: 404 }));
  const files = (...n: string[]): Answer => ({ body: n.map((name) => ({ name })) });
  const take = (h: ReturnType<typeof hub>, link = "https://github.com/me/x") => takeLink(account(h), link);
  it("to a workspace or an empty repository is taken", async () => {
    expect(await take(world(files("_devices", "_sync")))).toEqual({ name: "x", remote: "https://github.com/me/x.git", bytes: 100 * 1024 });
    expect((await take(world({ status: 404 }), "https://www.github.com/me/x/tree/main?tab=1")).remote).toBe("https://github.com/me/x.git");
    expect((await take(world(files("_devices")), "git@github.com:me/x.git")).remote).toBe("git@github.com:me/x.git");
  });
  it("to code, to one anyone can read, or to one you can't write to isn't", async () => {
    await expect(take(world(files("package.json", "src")))).rejects.toThrow(/holds something else/);
    await expect(take(world(files("_devices"), { private: false }))).rejects.toThrow(/Anyone can read it/);
    await expect(take(world(files("_devices"), { permissions: { push: false } }))).rejects.toThrow(/only read it/);
    await expect(take(world(files()), "https://github.com/me/other")).rejects.toThrow(/can’t open that repository/);
    await expect(take(world(files()), "https://github.com/me")).rejects.toThrow(/repository address/);
  });
  it("by its git@ address on a PC that has only a key: git opens it, unless anyone can read it", async () => {
    const none = (status: number) => new GitHubAccount({ manager: "!false", fetcher: (async (url: string, o: any) => {
      expect([String(url).endsWith("/repos/me/x"), o.headers.authorization]).toEqual([true, undefined]);
      return new Response("{}", { status });
    }) as unknown as typeof fetch });
    expect(await takeLink(none(404), "git@github.com:me/x.git")).toEqual({ name: "x", remote: "git@github.com:me/x.git", bytes: 0 });
    await expect(takeLink(none(200), "ssh://git@github.com/me/x")).rejects.toThrow(/Anyone can read it/);
    await expect(takeLink(none(403), "git@github.com:me/x.git")).rejects.toThrow(/didn’t say/);
    expect(await kind(takeLink(none(404), "https://github.com/me/x"))).toBe("no-sign-in");
  });
  it("isn't when GitHub doesn't answer", async () => {
    expect(await kind(take(hub(() => "gone")))).toBe("offline");
    await expect(take(world({ status: 500 }))).rejects.toThrow();
  });
  it("to another site works as before, and asks GitHub nothing", async () => {
    const h = world(files());
    expect(await take(h, "https://git.example.com/me/chats.git")).toEqual({ name: "chats", remote: "https://git.example.com/me/chats.git", bytes: 0 });
    expect((await take(h, "https://example.com/github.com/x")).remote).toBe("https://example.com/github.com/x");
    expect(h.calls).toEqual([]);
  });
});
