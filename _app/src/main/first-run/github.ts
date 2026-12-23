// "Make a new one": a private repository for your chats, in your own GitHub account. Git
// Credential Manager (part of Git for Windows) signs you in in the browser, the same sign-in the
// sync uses afterwards. It is held here only for the one request, and never written or logged.

import { spawn } from "node:child_process";
import { log } from "../log";

const NAME = "pigeon-chats";
const API = "https://api.github.com";

function git(args: string[], input: string, timeoutMs: number): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    const child = spawn("git", args, { windowsHide: true, stdio: ["pipe", "pipe", "ignore"], env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.on("error", () => (clearTimeout(timer), resolve({ ok: false, out: "" })));
    child.on("close", (code) => (clearTimeout(timer), resolve({ ok: code === 0, out })));
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

/** This PC's own helper, whatever else is set for GitHub (`gh` sets itself, for the account it is on). */
const helper = (name: string) => ["-c", "credential.helper=", "-c", "credential.https://github.com.helper=", "-c", `credential.https://github.com.helper=${name}`];

export interface MadeRepository {
  ok: boolean;
  remote?: string;
  err?: string;
}

export async function makeRepository({ api = API, manager = "manager", fetcher = fetch }: { api?: string; manager?: string; fetcher?: typeof fetch } = {}): Promise<MadeRepository> {
  const ask = "protocol=https\nhost=github.com\n\n";
  const r = await git([...helper(manager), "credential", "fill"], ask, 6 * 60_000);
  const field = (k: string) => new RegExp(`^${k}=(.*)$`, "m").exec(r.out)?.[1]?.trim() ?? "";
  const token = field("password");
  if (!r.ok || !token) return { ok: false, err: "The sign-in to GitHub didn't finish. Try again." };
  const login = `protocol=https\nhost=github.com\nusername=${field("username")}\npassword=${token}\n\n`;
  for (let i = 1; i <= 9; i++) {
    let res: Response;
    let body: { clone_url?: string; private?: boolean; message?: string; errors?: { message?: string }[] };
    try {
      res = await fetcher(`${api}/user/repos`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "pigeon-setup", "content-type": "application/json" },
        body: JSON.stringify({ name: i === 1 ? NAME : `${NAME}-${i}`, private: true, description: "My chats, kept in sync by Pigeon" }),
        signal: AbortSignal.timeout(30_000),
      });
      body = (await res.json().catch(() => ({}))) as typeof body;
    } catch {
      return { ok: false, err: "GitHub couldn't be reached. Check the internet connection, then try again." };
    }
    if (res.status === 201 && body.clone_url && body.private === true) {
      // Kept for the sync, by the same helper: it doesn't ask again.
      await git([...helper(manager), "credential", "approve"], login, 30_000);
      return { ok: true, remote: body.clone_url };
    }
    if (res.status === 422 && /already exists/i.test(JSON.stringify(body.errors ?? ""))) continue;
    log("setup", `GitHub didn't make the repository: ${res.status}`);
    // A saved sign-in GitHub no longer takes: forgotten, so the next try asks for a new one.
    if (res.status === 401) await git([...helper(manager), "credential", "reject"], login, 30_000);
    if (res.status === 401) return { ok: false, err: "GitHub didn't accept the sign-in saved on this PC. Try again to sign in afresh." };
    if (res.status === 403 || res.status === 404) return { ok: false, err: "That GitHub sign-in isn't allowed to make repositories. Make a private one on github.com, then choose Use one I have." };
    return { ok: false, err: "GitHub couldn't make the repository. Try again in a moment." };
  }
  return { ok: false, err: `You already have several repositories called ${NAME}. Choose Use one I have.` };
}
