// What the setup's Accounts step does for each company, from the code the rest of the app signs in
// with (auth.ts, codex/account.ts, antigravity/account.ts). A check that got no answer says null.

import fs from "node:fs";
import { shell } from "electron";
import type { GuideCompany } from "../../shared/guide";
import { isStore } from "../../shared/dirs";
import { agyAccount } from "../antigravity/locate";
import { cancelAgySignIn, installAgy, startAgySignIn } from "../antigravity/account";
import { authStatus, cancelLogin } from "../auth";
import { claudeInstall, refreshClaude } from "../claude";
import { cancelChatGptSignIn, codexAccount, installCodex, startChatGptSignIn } from "../codex/account";
import { installTool } from "../first-run/tools";
import { PC } from "../words";
import { currentWorkspace } from "../workspace";
import type { Company } from "./accounts";

export interface CompaniesHost {
  broadcast(event: string, payload: unknown): void;
  /** Starts Claude Code's own sign-in for this window's workspace ("signin-finished" follows). */
  claudeSignIn(): Promise<{ ok: boolean; url?: string; err?: string }>;
}

export function companies(h: CompaniesHost): Record<GuideCompany, Company> {
  return {
    claude: {
      async check() {
        const c = claudeInstall().path ? claudeInstall() : await refreshClaude(true);
        if (!c.path) return { installed: false, version: null, signedIn: false, email: null };
        const s = await authStatus(currentWorkspace(), c.path, true, 15_000);
        return { installed: true, version: c.version, signedIn: s?.loggedIn ?? null, email: s?.email ?? null };
      },
      async signIn() {
        const r = await h.claudeSignIn();
        return { ok: r.ok, page: r.url ?? null, err: r.err };
      },
      cancel: () => cancelLogin(currentWorkspace().id),
      async install() {
        if (!isStore()) return { ok: false, err: `Claude Code isn’t on this ${PC} yet. Run this in ${process.platform === "darwin" ? "Terminal: curl -fsSL https://claude.ai/install.sh | bash" : "PowerShell: npm install -g @anthropic-ai/claude-code"}` };
        const r = await installTool("claude", new AbortController().signal);
        await refreshClaude(true);
        return r;
      },
    },
    chatgpt: {
      async check() {
        const a = await codexAccount();
        return { installed: a.installed, version: a.version, signedIn: a.error ? null : a.signedIn, email: a.email };
      },
      async signIn() {
        const r = await startChatGptSignIn(() => h.broadcast("codex-account", { ok: false, err: "The ChatGPT sign-in timed out. Start it again." }));
        if (!r.ok || !r.url) return { ok: false, err: r.err };
        // (A page that doesn't open is what "Open the page" is for.)
        await shell.openExternal(r.url).catch(() => {});
        return { ok: true, page: r.url };
      },
      cancel: () => void cancelChatGptSignIn(),
      install: () => installCodex(),
    },
    gemini: {
      async check() {
        const a = await agyAccount();
        return { installed: a.installed, version: a.version, signedIn: a.unknown ? null : a.signedIn, email: a.email };
      },
      // (It goes on in a terminal window: there is no page to hand over.)
      signIn: () => startAgySignIn((signedIn) => h.broadcast("agy-account", { ok: signedIn })),
      cancel: () => cancelAgySignIn(),
      install: () => installAgy(),
    },
  };
}

/**
 * Tests of the window (never the installed app): who's signed in comes from a file they write,
 * { "claude": { "installed": true, "signedIn": null, "email": "…" } }, and a sign-in waits for it to change.
 */
export function standInCompanies(file: string, broadcast: CompaniesHost["broadcast"]): Record<GuideCompany, Company> {
  const read = async (id: GuideCompany) => ({ installed: false, version: null, signedIn: false, email: null, ...JSON.parse(await fs.promises.readFile(file, "utf8"))[id] });
  const one = (id: GuideCompany, event: string): Company => {
    let timer: NodeJS.Timeout | undefined;
    const stop = () => clearInterval(timer);
    return {
      check: () => read(id),
      async signIn() {
        stop();
        timer = setInterval(async () => {
          if (!(await read(id)).signedIn) return;
          stop();
          broadcast(event, { ok: true, id: currentWorkspace().id });
        }, 200);
        return { ok: true, page: id === "gemini" ? null : `https://example.invalid/${id}` };
      },
      cancel: stop,
      install: async () => ({ ok: true }),
    };
  };
  return { chatgpt: one("chatgpt", "codex-account"), claude: one("claude", "signin-finished"), gemini: one("gemini", "agy-account") };
}
