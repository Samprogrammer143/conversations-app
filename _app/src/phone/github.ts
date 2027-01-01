// GitHub on the phone: signing in (GitHub's device flow, so the app keeps no secret) and
// finding the workspaces, which are the chat repositories with a _devices/relay.json.
//
// github.com's sign-in endpoints don't allow browser requests (CORS); in the Android app
// fetch goes through Capacitor's native HTTP (capacitor.config.ts), which isn't bound by it.

import type { WorkspaceLink } from "./session";

/** The Conversations OAuth app (device flow on, no secret; owned by Samprogrammer143). VITE_GITHUB_CLIENT_ID overrides it. */
export const GITHUB_CLIENT_ID: string = (import.meta as unknown as { env: Record<string, string | undefined> }).env.VITE_GITHUB_CLIENT_ID || "Ov23liiMg9KMRgLreQZV";

const STORE = "conversations.phone.github";

export interface DeviceCode {
  device_code: string;
  user_code: string;
  verification_uri: string;
  expires_in: number;
  interval: number;
}

export function savedToken(): string | null {
  return localStorage.getItem(STORE);
}

/** Every GitHub account signed in here: the first, then others added for workspaces under another account (M11). */
export function allTokens(): string[] {
  let more: string[] = [];
  try {
    more = JSON.parse(localStorage.getItem(`${STORE}.more`) ?? "[]");
  } catch {}
  const first = savedToken();
  return [...(first ? [first] : []), ...more.filter((t) => typeof t === "string" && t !== first)];
}

function keepToken(token: string) {
  if (!savedToken()) return localStorage.setItem(STORE, token);
  const more = allTokens().slice(1);
  if (!more.includes(token) && token !== savedToken()) localStorage.setItem(`${STORE}.more`, JSON.stringify([...more, token]));
}

export function signOut(token?: string) {
  if (!token || token === savedToken()) localStorage.removeItem(STORE);
  if (token) localStorage.setItem(`${STORE}.more`, JSON.stringify(allTokens().filter((t) => t !== token && t !== savedToken())));
}

/** The workspaces found last time, on every account (for the switcher). */
export function savedWorkspaces(): FoundWorkspace[] {
  try {
    return JSON.parse(localStorage.getItem("conversations.phone.workspaces") ?? "[]");
  } catch {
    return [];
  }
}

export type FoundWorkspace = WorkspaceLink & { repo: string; token?: string; login?: string };

/** Looks for workspaces on every signed-in account; remembers what it found. */
export async function findAllWorkspaces(): Promise<FoundWorkspace[]> {
  const out: FoundWorkspace[] = [];
  for (const token of allTokens()) {
    const login = await whoAmI(token).catch(() => "");
    // The account's own repositories first: that one is the default, before one it was only invited to.
    const own = (w: { repo: string }) => (login && w.repo.toLowerCase().startsWith(`${login.toLowerCase()}/`) ? 0 : 1);
    const ws = (await findWorkspaces(token)).sort((x, y) => own(x) - own(y));
    for (const w of ws) if (!out.some((x) => x.room === w.room)) out.push({ ...w, token, login });
  }
  localStorage.setItem("conversations.phone.workspaces", JSON.stringify(out));
  return out;
}

export async function startDeviceFlow(): Promise<DeviceCode> {
  if (!GITHUB_CLIENT_ID) throw new Error("This build has no GitHub app set (VITE_GITHUB_CLIENT_ID)");
  const r = await fetchAgain("https://github.com/login/device/code", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: GITHUB_CLIENT_ID, scope: "repo read:org" }).toString(),
  });
  if (!r.ok) throw new Error(`GitHub said ${r.status}`);
  return (await r.json()) as DeviceCode;
}

/** Waits `ms`, or less: until the app is in front again (Android pauses an app's network behind the browser). */
function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(t);
      document.removeEventListener("visibilitychange", back);
      resolve();
    };
    const back = () => document.visibilityState === "visible" && setTimeout(done, 400);
    const t = setTimeout(done, ms);
    document.addEventListener("visibilitychange", back);
  });
}

/** Waits until the code is entered on GitHub; resolves with the token. */
export async function waitForToken(code: DeviceCode, cancelled: () => boolean): Promise<string> {
  let interval = Math.max(5, code.interval) * 1000;
  const until = Date.now() + code.expires_in * 1000;
  while (Date.now() < until) {
    await pause(interval);
    if (cancelled()) throw new Error("cancelled");
    let j: { access_token?: string; error?: string; interval?: number };
    try {
      const r = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: GITHUB_CLIENT_ID, device_code: code.device_code, grant_type: "urn:ietf:params:oauth:grant-type:device_code" }).toString(),
      });
      j = (await r.json()) as typeof j;
    } catch {
      // No network for a moment (the app was behind GitHub's page): asked again shortly, not given up.
      continue;
    }
    if (j.access_token) {
      keepToken(j.access_token);
      return j.access_token;
    }
    if (j.error === "slow_down") interval = (j.interval ?? interval / 1000 + 5) * 1000;
    else if (j.error && j.error !== "authorization_pending") throw new Error(j.error === "access_denied" ? "Sign-in was cancelled on GitHub" : `GitHub: ${j.error}`);
  }
  throw new Error("The code ran out; start again");
}

/** fetch, tried again twice when the network isn't there (just back in front, or a moment's drop). */
/** Told when GitHub can't be reached and the app is waiting for the connection (and when it's back). */
export const connection = { waiting: false, listeners: new Set<(waiting: boolean) => void>() };
function setWaiting(w: boolean) {
  if (connection.waiting === w) return;
  connection.waiting = w;
  connection.listeners.forEach((l) => l(w));
}

/** Resolves after `ms`, or sooner when the network comes back or the app comes to the front. */
function untilBack(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(t);
      window.removeEventListener("online", done);
      document.removeEventListener("visibilitychange", seen);
      resolve();
    };
    const seen = () => document.visibilityState === "visible" && setTimeout(done, 300);
    const t = setTimeout(done, ms);
    window.addEventListener("online", done);
    document.addEventListener("visibilitychange", seen);
  });
}

/**
 * fetch, patient with the network: Android can hold an app's connection back for a few seconds
 * after it comes to the front (more with battery restrictions). Tried again for up to 30 s, sooner
 * when the network comes back; each try has its own 15 s limit.
 */
async function fetchAgain(url: string, init: RequestInit): Promise<Response> {
  const until = Date.now() + 30_000;
  for (let i = 0; ; i++) {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 15_000);
    try {
      const r = await fetch(url, { ...init, signal: stop.signal });
      setWaiting(false);
      return r;
    } catch (e) {
      if (Date.now() >= until) {
        setWaiting(false);
        throw new Error(`No connection to GitHub (${(e as Error).message})`);
      }
      setWaiting(true);
      await untilBack(Math.min(1000 * (i + 1), 5000));
    } finally {
      clearTimeout(timer);
    }
  }
}

async function gh<T>(token: string, url: string, raw = false): Promise<T | null> {
  const r = await fetchAgain(url.startsWith("http") ? url : `https://api.github.com${url}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
  });
  if (r.status === 404) return null;
  if (r.status === 401) throw new Error("signed-out");
  if (!r.ok) throw new Error(`GitHub said ${r.status}`);
  return (raw ? JSON.parse(await r.text()) : await r.json()) as T;
}

/** Writes this phone's request to be allowed into the workspace's chat repository (_devices/requests/<id>.json). */
export async function writeRequest(token: string, repo: string, req: { id: string; key: string; name: string }): Promise<void> {
  const url = `https://api.github.com/repos/${repo}/contents/_devices/requests/${req.id}.json`;
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
  const have = await fetchAgain(url, { headers });
  const sha = have.ok ? ((await have.json()) as { sha?: string }).sha : undefined;
  const content = btoa(unescape(encodeURIComponent(`${JSON.stringify({ id: req.id, key: req.key, name: req.name, at: new Date().toISOString() }, null, 2)}\n`)));
  const r = await fetchAgain(url, { method: "PUT", headers, body: JSON.stringify({ message: `Devices: ${req.name} asks to be allowed`, content, ...(sha ? { sha } : {}) }) });
  if (!r.ok) throw new Error(`GitHub said ${r.status}`);
}

/** The organisations an account belongs to (to say which one hasn't allowed the app yet). */
export async function userOrgs(token: string): Promise<string[]> {
  return ((await gh<{ login: string }[]>(token, "/user/orgs")) ?? []).map((o) => o.login);
}

export async function whoAmI(token: string): Promise<string> {
  return (await gh<{ login: string }>(token, "/user"))?.login ?? "";
}

interface Repo {
  full_name: string;
  name: string;
  owner: { login: string };
}

/** The chat repositories this account can see that have the phone link set up. */
/** Where an organisation's owner lets the Conversations app see its repositories (GitHub hides them until then). */
export const ORG_ACCESS_URL = `https://github.com/settings/connections/applications/${GITHUB_CLIENT_ID}`;

/**
 * The chat repositories with the phone link on one account. Bounded: those named like chat
 * repositories, and the 20 most recently changed others; every request has a time limit.
 * Both groups are always looked at: a chat repository can have any name, and
 * stopping at the first group hid it behind a shared one that was named the usual way.
 */
export async function findWorkspaces(token: string): Promise<(WorkspaceLink & { repo: string })[]> {
  const repos: Repo[] = [];
  for (let page = 1; page <= 3; page++) {
    const batch = await gh<Repo[]>(token, `/user/repos?per_page=100&page=${page}&sort=updated&affiliation=owner,collaborator,organization_member`);
    if (!batch?.length) break;
    repos.push(...batch);
    if (batch.length < 100) break;
  }
  // Chat repositories first (they're usually named so), then the 20 most recently changed others.
  const likely = repos.filter((r) => /conversation/i.test(r.name));
  const rest = repos.filter((r) => !/conversation/i.test(r.name)).slice(0, 20);
  const out: (WorkspaceLink & { repo: string })[] = [];
  for (const group of [likely, rest]) {
    for (let i = 0; i < group.length; i += 8) {
      const found = await Promise.all(group.slice(i, i + 8).map((r) => workspaceIn(token, r.full_name).catch(() => null)));
      for (const w of found) if (w) out.push(w);
    }
  }
  return out;
}

export async function workspaceIn(token: string, repo: string): Promise<(WorkspaceLink & { repo: string }) | null> {
  const relay = await gh<{ url: string; room: string; name?: string }>(token, `/repos/${repo}/contents/_devices/relay.json`, true);
  if (!relay?.url || !relay.room) return null;
  const list = (await gh<{ name: string; path: string }[]>(token, `/repos/${repo}/contents/_devices/keys`)) ?? [];
  const pcs = (
    await Promise.all(
      list
        .filter((f) => f.name.endsWith(".json"))
        .map(async (f) => {
          const k = await gh<{ name: string; key: string; device: string }>(token, `/repos/${repo}/contents/${f.path}`, true);
          return k?.key && k.device ? { slug: f.name.replace(/\.json$/, ""), name: k.name, key: k.key, device: k.device } : null;
        }),
    )
  ).filter((x): x is NonNullable<typeof x> => !!x);
  return { repo, name: relay.name || repo.split("/")[1], url: relay.url, room: relay.room, pcs };
}
