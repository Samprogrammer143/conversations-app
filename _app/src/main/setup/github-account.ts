// Your GitHub account, for setting up Pigeon: which repositories you have, and making private
// ones. Git Credential Manager (part of Git for Windows) signs you in in the browser, the same
// sign-in the sync uses; on a Mac, the helper git already has. The sign-in is held here in
// memory only, for as long as this object lives, and never written, logged or put in an error.

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { log } from "../log";

export const GITHUB_API = "https://api.github.com";

export type GitHubTrouble =
  /** Nothing answered. */
  | "offline"
  /** GitHub asks to wait (`retryAt` says until when, if it said). */
  | "limit"
  /** The sign-in didn't finish, or there is none. */
  | "no-sign-in"
  /** GitHub doesn't take the sign-in saved on this PC. */
  | "refused"
  /** Signed in, but not allowed to do this. */
  | "no-access"
  | "not-found"
  | "other";

const SAYS: Record<GitHubTrouble, string> = {
  offline: "GitHub couldn't be reached. Check the internet connection, then try again.",
  limit: "GitHub asks to wait a little. Try again in a few minutes.",
  "no-sign-in": "The sign-in to GitHub didn't finish. Try again.",
  refused: "GitHub didn't accept the sign-in saved on this PC. Try again to sign in afresh.",
  "no-access": "That GitHub account isn't allowed to do this.",
  "not-found": "GitHub can't find that repository, or this account can't open it.",
  other: "GitHub couldn't do that. Try again in a moment.",
};

export class GitHubError extends Error {
  constructor(
    public kind: GitHubTrouble,
    public status = 0,
    public body: unknown = null,
    public retryAt: number | null = null,
  ) {
    super(SAYS[kind]);
  }
}

export interface Repository {
  /** GitHub's own number for it: stays the same when it's renamed or moved. */
  id: number;
  name: string;
  /** "owner/name". */
  fullName: string;
  owner: string;
  private: boolean;
  archived: boolean;
  /** You may upload to it. */
  canWrite: boolean;
  /** The address git uses. */
  remote: string;
  /** About how much there is to download. */
  bytes: number;
  pushedAt: string | null;
  createdAt: string | null;
  description: string;
}

export interface GitHubAnswer<T = any> {
  status: number;
  body: T;
  headers: Headers;
}

/** What was being made, written down before GitHub was asked: a lost answer never makes a second one. */
export interface Making {
  name: string;
  at: string;
}

interface Login {
  username: string;
  token: string;
}

export interface GitHubOptions {
  api?: string;
  /** git's credential helper ("manager"), or null for the ones this machine already has. */
  manager?: string | null;
  /** Tests stand in for GitHub here. */
  fetcher?: typeof fetch;
  /** Where the account chosen with "Use another account" is written down (its name and number, never a sign-in). */
  keep?: { read(): Chosen | null; write(c: Chosen | null): void };
}
export interface Chosen {
  login: string;
  id: number;
}
/** A chosen account as it was written down; null when it isn't one. */
export function chosenIn(v: unknown): Chosen | null {
  const c = v as Chosen | null;
  return typeof c?.login === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(c.login) && Number.isSafeInteger(c.id) ? { login: c.login, id: c.id } : null;
}
/** The account an address names ("https://maya@github.com/…"); null when it names none (a key in its place isn't one). */
export function namedIn(address: string): string | null {
  const who = /^https:\/\/([^/@:]+)@github\.com\//i.exec(address.trim())?.[1] ?? "";
  return /^[A-Za-z0-9_-]{1,100}$/.test(who) && !/^(git|x-access-token|gh[a-z]_.*|github_pat_.*|[0-9a-f]{40})$/i.test(who) ? who : null;
}
/** Where a workspace has the account chosen for it, in its own app data. */
export const accountFile = (dataDir: string) => path.join(dataDir, "github-account.json");
/** Kept in a small file of the workspace's own. */
export const keepIn = (file: () => string): NonNullable<GitHubOptions["keep"]> => ({
  read() {
    try {
      return chosenIn(JSON.parse(fs.readFileSync(file(), "utf8")));
    } catch {
      return null;
    }
  },
  write(c) {
    if (!c) return fs.rmSync(file(), { force: true });
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    const tmp = `${file()}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(c));
    fs.renameSync(tmp, file());
  },
});

function run(args: string[], input: string, timeoutMs: number, env: NodeJS.ProcessEnv = {}): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    const child = spawn("git", args, { windowsHide: true, stdio: ["pipe", "pipe", "ignore"], env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...env } });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.on("error", () => (clearTimeout(timer), resolve({ ok: false, out: "" })));
    child.on("close", (code) => (clearTimeout(timer), resolve({ ok: code === 0, out })));
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

const HOST = "protocol=https\nhost=github.com\n";
const same = (a: string, b: string | null) => a.toLowerCase() === (b ?? "").toLowerCase();

export class GitHubAccount {
  private api: string;
  private manager: string | null;
  private fetcher: typeof fetch;
  private login: Login | null = null;
  private asking: Promise<Login> | null = null;
  private me: { id: number; login: string; name: string } | null = null;
  /** The sign-in git's helper was told to keep. */
  private kept: Login | null = null;
  /** The account chosen with "Use another account": git is told, so it never uses the other one's. */
  private chosen: string | null = null;
  /** The number GitHub gave that account: a sign-in that turns out to be another one's isn't used by itself. */
  private chosenId: number | null = null;
  private keep: GitHubOptions["keep"];
  /** Sign-ins begun before the last sign-out or change of account don't count. */
  private turn = 0;
  /** GitHub's clock less this PC's at the last answer, in ms (null: none yet). */
  clockOff: number | null = null;

  constructor({ api = GITHUB_API, manager = process.platform === "win32" ? "manager" : null, fetcher = fetch, keep }: GitHubOptions = {}) {
    this.keep = keep;
    const c = keep?.read();
    if (c) [this.chosen, this.chosenId] = [c.login, c.id];
    this.api = api;
    this.manager = manager;
    this.fetcher = fetcher;
  }

  /** This PC's own helper, whatever else is set for GitHub (`gh` sets itself, for the account it is on). */
  private helper = () => (this.manager ? ["-c", "credential.helper=", "-c", "credential.https://github.com.helper=", "-c", `credential.https://github.com.helper=${this.manager}`] : []);
  private credential = (what: "fill" | "approve" | "reject", input: string, timeoutMs: number, env?: NodeJS.ProcessEnv) => run([...this.helper(), "credential", what], input, timeoutMs, env);

  /**
   * Signs in (in the browser, when this PC has no sign-in saved or GitHub no longer takes it), once
   * however many ask. Not knowing whether GitHub takes it (no internet) isn't a no.
   */
  async signIn(): Promise<void> {
    await this.user().catch((e) => {
      if (!this.login || !(e instanceof GitHubError) || e.kind === "refused" || e.kind === "no-sign-in") throw e;
    });
  }
  /** Which account this one is told to be (null: the one git takes by itself). */
  get choice(): Chosen | null {
    return this.chosen && this.chosenId !== null ? { login: this.chosen, id: this.chosenId } : null;
  }
  /** From now on this account, after a restart too. */
  use(c: Chosen | null) {
    if (c?.login !== this.choice?.login || c?.id !== this.choice?.id) this.forget();
    [this.chosen, this.chosenId] = [c?.login ?? null, c?.id ?? null];
    this.keep?.write(c);
  }
  private signedIn(): Promise<Login> {
    if (this.login) return Promise.resolve(this.login);
    const turn = this.turn;
    const asking = (this.asking ??= this.fill()
      .then((l) => {
        if (turn !== this.turn) throw new GitHubError("no-sign-in");
        return (this.login = l);
      })
      .finally(() => {
        if (this.asking === asking) this.asking = null;
      }));
    return asking;
  }
  /** `quiet`: only a sign-in that's here already; the browser is never opened. */
  private async fill(quiet = false): Promise<Login> {
    const r = await this.credential("fill", `${HOST}${this.chosen ? `username=${this.chosen}\n` : ""}\n`, quiet ? 30_000 : 6 * 60_000, quiet ? { GCM_INTERACTIVE: "never", GIT_ASKPASS: "" } : {});
    const field = (k: string) => new RegExp(`^${k}=(.*)$`, "m").exec(r.out)?.[1]?.trim() ?? "";
    const token = field("password");
    if (!r.ok || !token) throw new GitHubError("no-sign-in");
    return { username: field("username"), token };
  }

  private quiet: Promise<Login> | null = null;
  private signedInQuietly(): Promise<Login> {
    if (this.login) return Promise.resolve(this.login);
    const turn = this.turn;
    return (this.quiet ??= this.fill(true)
      .then((l) => (turn === this.turn ? (this.login = l) : l))
      .finally(() => (this.quiet = null)));
  }

  // ---- for what runs by itself (main/follow): never a window, any answer comes back whole

  async send(method: string, url: string, { json, body, type, accept, raw, signal, timeoutMs = 60_000 }: { json?: unknown; body?: Buffer; type?: string; accept?: string; raw?: boolean; signal?: AbortSignal; timeoutMs?: number } = {}): Promise<{ status: number; json: unknown; body?: Buffer; headers: Headers }> {
    const login = await this.signedInQuietly();
    // (Its sign-in goes to GitHub's two addresses and nowhere else.)
    if (!url.startsWith("/") && !url.startsWith("https://uploads.github.com/")) throw new Error("Not GitHub's address.");
    const at = url.startsWith("/") ? `${this.api}${url}` : this.api === GITHUB_API ? url : `${this.api}${url.slice("https://uploads.github.com".length)}`;
    const timeout = AbortSignal.timeout(timeoutMs);
    let res: Response;
    let got: Buffer;
    try {
      res = await this.fetcher(at, {
        method,
        headers: { authorization: `Bearer ${login.token}`, accept: accept ?? "application/vnd.github+json", "user-agent": "pigeon-setup", ...(json !== undefined ? { "content-type": "application/json" } : body ? { "content-type": type ?? "application/octet-stream" } : {}) },
        ...(json !== undefined ? { body: JSON.stringify(json) } : body ? { body: new Uint8Array(body.buffer as ArrayBuffer, body.byteOffset, body.length) } : {}),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      got = Buffer.from(await res.arrayBuffer());
    } catch {
      throw new GitHubError("offline");
    }
    // (Asked for again the next time; whether it's thrown away is only decided when you sign in.)
    if (res.status === 401 && this.login === login) this.forget();
    let parsed: unknown = null;
    if (!raw || res.status >= 300)
      try {
        parsed = JSON.parse(got.toString("utf8"));
      } catch {}
    return { status: res.status, json: parsed, body: got, headers: res.headers };
  }
  private who: { id: number; login: string } | null = null;
  async whoami(): Promise<{ id: number; login: string }> {
    if (this.who) return this.who;
    const { status, json } = await this.send("GET", "/user");
    const u = json as { id?: unknown; login?: unknown } | null;
    if (status !== 200 || typeof u?.id !== "number" || typeof u.login !== "string") throw new GitHubError(status === 401 ? "refused" : "other", status);
    if (this.chosenId !== null && u.id !== this.chosenId) {
      // (Never quietly somebody else's: what's yours would be made, or looked for, in the wrong account.)
      this.forget();
      throw new GitHubError("refused", 401);
    }
    return (this.who = { id: u.id, login: u.login });
  }
  /** Git with this very sign-in, and no other: in its surroundings, never on a command line or in a file. */
  async gitEnv(): Promise<NodeJS.ProcessEnv> {
    const l = await this.signedInQuietly();
    const basic = Buffer.from(`${l.username || "x-access-token"}:${l.token}`).toString("base64");
    return { GCM_INTERACTIVE: "never", GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "credential.helper", GIT_CONFIG_VALUE_0: "", GIT_CONFIG_KEY_1: "http.https://github.com/.extraheader", GIT_CONFIG_VALUE_1: `AUTHORIZATION: basic ${basic}` };
  }

  /** Whether anyone can see this repository, asked without a sign-in (null: GitHub didn't say). */
  async anyoneSees(fullName: string): Promise<boolean | null> {
    try {
      const r = await this.fetcher(`${this.api}/repos/${fullName}`, { headers: { accept: "application/vnd.github+json", "user-agent": "pigeon-setup" }, signal: AbortSignal.timeout(20_000) });
      return r.status === 200 ? true : r.status === 404 ? false : null;
    } catch {
      return null;
    }
  }

  /** Forgets the sign-in held here (git's own stays). */
  forget() {
    this.turn++;
    this.login = null;
    this.asking = null;
    this.me = null;
    this.who = null;
  }

  /** "Use another account": the browser asks which, and the one saved for the sync stays as it is. */
  async useAnother(): Promise<void> {
    const before = await this.accounts();
    const was = this.me?.login ?? this.login?.username ?? null;
    const r = await this.managerSays(["github", "login"], 6 * 60_000);
    if (!r.ok) throw new GitHubError("no-sign-in");
    const after = await this.accounts();
    const added = after.filter((a) => !before.some((b) => same(a, b)));
    const others = after.filter((a) => !same(a, was));
    const old = [this.chosen, this.chosenId, this.login, this.me, this.who] as const;
    this.forget();
    // (More than one it could be: the manager asks which.)
    this.chosen = added[0] ?? (others.length === 1 ? others[0] : null);
    this.chosenId = null;
    try {
      const me = await this.user();
      if (!this.chosen && same(this.login?.username ?? "", me.login)) this.chosen = me.login;
      this.chosenId = me.id;
    } catch (e) {
      // It didn't come to anything: as it was.
      this.forget();
      [this.chosen, this.chosenId, this.login, this.me, this.who] = old;
      throw e;
    }
    // From now on it's this one, after a restart too.
    this.keep?.write(this.choice);
  }
  /** The account an address names, to open it with (you're asked to sign in to it when this PC hasn't). */
  async as(login: string): Promise<void> {
    if (same(login, this.chosen)) return;
    this.forget();
    [this.chosen, this.chosenId] = [login, null];
    this.chosenId = (await this.user()).id;
  }
  /** Whether there's a sign-in window to ask (a Mac's keychain has none). */
  canUseAnother = () => this.manager !== null;
  private async accounts(): Promise<string[]> {
    const r = await this.managerSays(["github", "list"], 30_000);
    return r.out.split(/\r?\n/).map((s) => s.trim()).filter((s) => /^[A-Za-z0-9_-]{1,100}$/.test(s));
  }
  private managerSays(args: string[], timeoutMs: number) {
    if (!this.manager) return Promise.resolve({ ok: false, out: "" });
    const alias = this.manager.startsWith("!") ? this.manager : `!git credential-${this.manager}`;
    return run(["-c", `alias.pigeon-accounts=${alias}`, "pigeon-accounts", ...args], "", timeoutMs);
  }

  /** The address with the account's name in it, when it isn't the one git would take by itself. */
  addressFor(remote: string): string {
    if (!this.chosen || !/^https:\/\/github\.com\//i.test(remote)) return remote;
    return remote.replace(/^https:\/\//i, `https://${this.chosen}@`);
  }

  /** A sign-in that isn't any good: forgotten, by git's helper too, so the next one is new. */
  private async drop(login: Login) {
    if (this.login === login) this.forget();
    await this.credential("reject", `${HOST}username=${login.username}\npassword=${login.token}\n\n`, 30_000);
  }

  /**
   * One request, signed in; any answer comes back but these: no answer, wait, not signed in. You're
   * there when this one is used: a saved sign-in GitHub no longer takes is asked for again, once.
   */
  async request<T = any>(method: string, path: string, body?: unknown, o: { timeoutMs?: number } = {}): Promise<GitHubAnswer<T>> {
    const login = await this.signedIn();
    try {
      return await this.once<T>(login, method, path, body, o);
    } catch (e) {
      if (!(e instanceof GitHubError) || e.kind !== "refused") throw e;
      await this.drop(login);
      const again = await this.signedIn();
      // (The helper only has that very one.)
      if (again.token === login.token) this.forget();
      else
        try {
          return await this.once<T>(again, method, path, body, o);
        } catch (e2) {
          if (e2 instanceof GitHubError && e2.kind === "refused") await this.drop(again);
          throw e2;
        }
      throw e;
    }
  }
  private async once<T>(login: Login, method: string, path: string, body: unknown, { timeoutMs = 30_000 }: { timeoutMs?: number }): Promise<GitHubAnswer<T>> {
    let res: Response;
    let answer: T;
    try {
      res = await this.fetcher(`${this.api}${path}`, {
        method,
        headers: { authorization: `Bearer ${login.token}`, accept: "application/vnd.github+json", "user-agent": "pigeon-setup", ...(body === undefined ? {} : { "content-type": "application/json" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      answer = (await res.json().catch(() => ({}))) as T;
    } catch {
      throw new GitHubError("offline");
    }
    const theirs = Date.parse(res.headers.get("date") ?? "");
    if (Number.isFinite(theirs)) this.clockOff = theirs - Date.now();
    if (res.status === 401) throw new GitHubError("refused", 401, answer);
    const wait = throttled(res, answer);
    if (wait !== undefined) throw new GitHubError("limit", res.status, answer, wait);
    return { status: res.status, body: answer, headers: res.headers };
  }

  /** The same, for an answer that must be a good one. */
  async get<T = any>(path: string): Promise<GitHubAnswer<T>> {
    const r = await this.request<T>("GET", path);
    if (r.status >= 200 && r.status < 300) return r;
    throw new GitHubError(r.status === 403 ? "no-access" : r.status === 404 ? "not-found" : r.status >= 500 ? "offline" : "other", r.status, r.body);
  }

  /** Who's signed in; signs in first, where you're asked in the browser when it has to be (`whoami` never asks). */
  async user(): Promise<{ id: number; login: string; name: string }> {
    for (let again = false; ; again = true) {
      if (this.me) return this.me;
      const { body } = await this.get<{ id?: number; login?: string; name?: string | null }>("/user");
      if (!body.login) throw new GitHubError("other");
      const id = Number(body.id) || 0;
      const login = this.login;
      if (this.chosenId === null || id === this.chosenId) {
        if (id) this.who = { id, login: body.login };
        await this.keepSignIn();
        return (this.me = { id, login: body.login, name: body.name || body.login });
      }
      // Somebody else's, saved under the chosen account's name: that one is asked for again.
      if (login && same(login.username, this.chosen)) await this.drop(login);
      else this.forget();
      if (again) throw new GitHubError("refused", 401);
    }
  }
  /** Kept for the sync, by the same helper: it doesn't ask again. */
  private async keepSignIn() {
    const l = this.login;
    if (!l || this.kept?.token === l.token) return;
    this.kept = l;
    await this.credential("approve", `${HOST}username=${l.username}\npassword=${l.token}\n\n`, 30_000);
  }

  /**
   * Every repository you can open: yours, shared with you, and your organisations'. `complete`:
   * false when GitHub gave only some of them (so "none found" isn't said of a list cut short).
   */
  async repositories(): Promise<{ list: Repository[]; complete: boolean }> {
    const found = new Map<number, Repository>();
    const PAGE = 100;
    let complete = true;
    for (let page = 1; ; page++) {
      let r: GitHubAnswer<unknown>;
      try {
        r = await this.get<unknown>(`/user/repos?per_page=${PAGE}&page=${page}&sort=pushed&affiliation=owner,collaborator,organization_member`);
      } catch (e) {
        // What came before counts, but it isn't everything.
        if (page === 1) throw e;
        complete = false;
        break;
      }
      // (An organisation that wants its own sign-in is left out, and GitHub says so here.)
      if (/partial-results/i.test(r.headers.get("x-github-sso") ?? "")) complete = false;
      const rows = Array.isArray(r.body) ? r.body : [];
      for (const x of rows) {
        const repo = toRepository(x);
        if (repo) found.set(repo.id, repo);
      }
      const more = r.headers.get("link");
      if (more ? !/rel="next"/.test(more) : rows.length < PAGE) break;
      if (page >= 50) {
        complete = false;
        break;
      }
    }
    return { list: [...found.values()], complete };
  }

  /** One repository, by GitHub's number for it (it may have been renamed) or by "owner/name". */
  async repository(id: number | string): Promise<Repository> {
    const at = typeof id === "number" ? `/repositories/${id}` : `/repos/${id.split("/").map(encodeURIComponent).join("/")}`;
    const repo = toRepository((await this.get(at)).body);
    if (!repo) throw new GitHubError("other");
    return repo;
  }

  /**
   * A new private repository in your account. A name that's taken gets a number after it (up to
   * `name`-9). `before` hears what is about to be made, to write it down; `resume` is what was
   * written down last time: when GitHub made that one after all, it's taken, not a second made.
   */
  async makeRepository({ name, description, before, resume = null, numbered = true }: { name: string; description: string; before?: (m: Making) => void; resume?: Making | null; numbered?: boolean }): Promise<Repository> {
    if (resume) {
      const there = await this.madeBefore(resume, description);
      if (there) return there;
    }
    for (let i = 1; i <= (numbered ? 9 : 1); i++) {
      const making: Making = { name: i === 1 ? name : `${name}-${i}`, at: new Date().toISOString() };
      before?.(making);
      let r: GitHubAnswer;
      try {
        r = await this.request("POST", "/user/repos", { name: making.name, private: true, description });
      } catch (e) {
        // The answer got lost: it may be there all the same.
        if (e instanceof GitHubError && e.kind === "offline") {
          const there = await this.madeBefore(making, description).catch(() => null);
          if (there) return there;
        }
        throw e;
      }
      if (r.status === 201 && r.body?.clone_url && r.body.private === true) {
        await this.keepSignIn();
        return toRepository(r.body) ?? { id: 0, name: making.name, fullName: making.name, owner: "", private: true, archived: false, canWrite: true, remote: r.body.clone_url, bytes: 0, pushedAt: null, createdAt: null, description };
      }
      if (r.status === 422 && /already exists/i.test(JSON.stringify(r.body?.errors ?? ""))) continue;
      log("setup", `GitHub didn't make the repository: ${r.status}`);
      throw new GitHubError(r.status === 403 || r.status === 404 ? "no-access" : "other", r.status, r.body);
    }
    throw new GitHubError("other", 422);
  }

  /** The one an earlier try asked for, if GitHub made it then: yours, private, still empty, and from then. */
  private async madeBefore(m: Making, description: string): Promise<Repository | null> {
    const me = await this.user();
    let r: Repository;
    try {
      r = await this.repository(`${me.login}/${m.name}`);
    } catch (e) {
      if (e instanceof GitHubError && e.kind === "not-found") return null;
      throw e;
    }
    const made = Date.parse(r.createdAt ?? "");
    // (GitHub's clock and this PC's may differ a little.)
    const since = Date.parse(m.at) + (this.clockOff ?? 0) - 60_000;
    return r.private && r.bytes === 0 && r.description === description && made >= since ? r : null;
  }
}

/** Undefined: GitHub isn't asking to wait. Otherwise until when (null: it didn't say). */
function throttled(res: Response, body: unknown): number | null | undefined {
  if (res.status !== 429 && res.status !== 403) return undefined;
  const after = Number(res.headers.get("retry-after") || NaN);
  const left = res.headers.get("x-ratelimit-remaining");
  const said = /rate limit|abuse detection/i.test(String((body as { message?: unknown } | null)?.message ?? ""));
  if (res.status === 403 && !Number.isFinite(after) && left !== "0" && !said) return undefined;
  if (Number.isFinite(after)) return Date.now() + after * 1000;
  const reset = Number(res.headers.get("x-ratelimit-reset") || NaN);
  return Number.isFinite(reset) && left === "0" ? reset * 1000 : null;
}

export function toRepository(v: unknown): Repository | null {
  const r = v as Record<string, any> | null;
  if (!r || typeof r !== "object" || !Number.isSafeInteger(r.id) || typeof r.full_name !== "string" || typeof r.clone_url !== "string") return null;
  return {
    id: r.id,
    name: String(r.name ?? r.full_name.split("/").pop()),
    fullName: r.full_name,
    owner: String(r.owner?.login ?? r.full_name.split("/")[0]),
    private: r.private === true,
    archived: r.archived === true || r.disabled === true,
    canWrite: r.permissions ? r.permissions.push === true || r.permissions.admin === true : true,
    remote: r.clone_url,
    bytes: Math.max(0, Number(r.size) || 0) * 1024,
    pushedAt: typeof r.pushed_at === "string" ? r.pushed_at : null,
    createdAt: typeof r.created_at === "string" ? r.created_at : null,
    description: typeof r.description === "string" ? r.description : "",
  };
}
