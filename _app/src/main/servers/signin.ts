// Signing in to Claude, ChatGPT and Google on a server: each one's own program there does it and
// keeps the sign-in there. It gives a page, opened in the browser on this PC; Claude's and
// Google's end on a code to paste here, ChatGPT's asks for a code shown here.

import type { ServerSignIn, ServerTool } from "../../shared/types";
import { isClaudeSignInUrl } from "../auth";
import { isChatGptSignInUrl } from "../codex/account";
import { log } from "../log";
import type { Run as Command } from "./connection";
import type { Server } from "./index";

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const isGoogleSignInUrl = (u: string) => {
  try {
    const x = new URL(u);
    return x.protocol === "https:" && x.hostname === "accounts.google.com";
  } catch {
    return false;
  }
};

const HOW: Record<ServerTool, { args: string[]; name: string; mine: (url: string) => boolean; code?: RegExp }> = {
  claude: { args: ["auth", "login", "--claudeai"], name: "Claude Code", mine: isClaudeSignInUrl },
  codex: { args: ["login", "--device-auth"], name: "Codex", mine: isChatGptSignInUrl, code: /^\s*([A-Z0-9]{4,5}-[A-Z0-9]{4,6})\s*$/m },
  agy: { args: ["login", "--no-browser"], name: "Antigravity", mine: isGoogleSignInUrl },
};

interface Login {
  run: Command;
  out: string;
  cancelled: boolean;
  timer: NodeJS.Timeout;
}
const logins = new Map<string, Login>();
const keyOf = (s: Server, tool: ServerTool) => `${s.id}:${tool}`;

/** What a program said last, for you. */
const lastWords = (out: string) =>
  out
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !/^paste /i.test(l))
    .pop()
    ?.replace(/^error:\s*/i, "")
    .slice(0, 300) ?? "";

/** Starts a sign-in there. `ended`: it finished (or you cancelled it, or it ran out of time). */
export async function signInOnServer(s: Server, tool: ServerTool, ended: () => void): Promise<ServerSignIn> {
  cancelSignIn(s, tool);
  const how = HOW[tool];
  try {
    await s.connect(true);
  } catch (e) {
    return { ok: false, err: (e as Error).message };
  }
  return new Promise((resolve) => {
    const l: Login = { run: null as unknown as Command, out: "", cancelled: false, timer: setTimeout(() => cancelSignIn(s, tool), 15 * 60_000) };
    let answered = false;
    const answer = (r: ServerSignIn) => {
      if (answered) return;
      answered = true;
      clearTimeout(slow);
      resolve(r);
      if (!r.ok) cancelSignIn(s, tool);
    };
    const slow = setTimeout(() => answer({ ok: false, err: `${how.name} didn’t start the sign-in.` }), 45_000);
    l.run = s.conn.run({ tool, args: how.args, input: true }, (_name, d) => {
      l.out = (l.out + d.replace(ANSI, "")).slice(-20_000);
      if (answered) return;
      // (The whole address: something follows it.)
      const url = /https:\/\/\S+(?=\s)/.exec(l.out)?.[0];
      const code = how.code?.exec(l.out)?.[1];
      if (!url || (how.code && !code)) return;
      if (!how.mine(url)) return answer({ ok: false, err: `${how.name} gave a sign-in page that isn’t its company’s.` });
      answer({ ok: true, url, ...(how.code ? { code } : { takesCode: true }) });
    });
    logins.set(keyOf(s, tool), l);
    void l.run.done.then(async ({ code, err }) => {
      clearTimeout(l.timer);
      if (logins.get(keyOf(s, tool)) === l) logins.delete(keyOf(s, tool));
      if (code !== 0 && !l.cancelled) log("servers", `${how.name}'s sign-in on ${s.name} ended with ${code ?? err}`);
      answer({ ok: false, err: err ?? (lastWords(l.out) || `${how.name} stopped (${code}).`) });
      await s.signedIn();
      ended();
    });
  });
}

/** The code its page ended on. Resolves once the program there has finished with it. */
export async function signInCode(s: Server, tool: ServerTool, code: string): Promise<{ ok: boolean; err?: string }> {
  const l = logins.get(keyOf(s, tool));
  if (!l) return { ok: false, err: "That sign-in has ended. Start it again." };
  const clean = code.trim();
  if (!clean || clean.length > 4000 || /[\r\n]/.test(clean)) return { ok: false, err: "That doesn’t look like the code from the sign-in page." };
  const before = l.out.length;
  l.run.write(`${clean}\n`);
  let slow: NodeJS.Timeout | undefined;
  const r = await Promise.race([l.run.done, new Promise<null>((ok) => (slow = setTimeout(() => ok(null), 60_000)))]).finally(() => clearTimeout(slow));
  if (r?.code === 0) return { ok: true };
  if (!r) {
    cancelSignIn(s, tool);
    return { ok: false, err: "It didn’t answer in time. Start the sign-in again." };
  }
  return { ok: false, err: r.err ?? (lastWords(l.out.slice(before)) || "The sign-in didn’t work. Start it again.") };
}

export function cancelSignIn(s: Server, tool: ServerTool) {
  const l = logins.get(keyOf(s, tool));
  if (!l) return;
  l.cancelled = true;
  logins.delete(keyOf(s, tool));
  l.run.stop();
}
