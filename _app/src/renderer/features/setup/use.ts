// Where the guided setup is, for the windows that show it (main/setup/guide-ipc.ts keeps it).
import { useEffect, useState } from "react";
import type { GuideAccount, GuideCompany, GuideState, Pairing } from "../../../shared/guide";
import { api } from "../../lib/api";

export function useLive<T>(ask: () => Promise<T>, event: "guide" | "guide-accounts" | "pairing" | "follow"): T | null {
  const [v, setV] = useState<T | null>(null);
  useEffect(() => {
    // (What was pushed meanwhile is newer than the answer.)
    let pushed = false;
    let n = 0;
    const off = (api.on as (e: string, cb: (x: T) => void) => () => void)(event, (x) => {
      pushed = true;
      setV(x);
    });
    // (A phone has no setup to show: nothing, then.)
    const read = () => {
      const mine = ++n;
      pushed = false;
      void Promise.resolve()
        .then(ask)
        .then((x) => !pushed && mine === n && setV(x))
        .catch(() => {});
    };
    read();
    // (On a phone: after a gap, or another PC answers now.)
    window.addEventListener("app:resync-chat", read);
    return () => {
      n++;
      off();
      window.removeEventListener("app:resync-chat", read);
    };
  }, []);
  return v;
}

export const useGuide = (): GuideState | null => useLive(() => api.guide.state(), "guide");
export const useAccounts = (): GuideAccount[] | null => useLive(() => api.guide.accounts(), "guide-accounts");
export const usePairing = (): Pairing | null => useLive(() => api.guide.pairing(), "pairing");

export const COMPANY: Record<GuideCompany, { name: string; logo: string; program: string; needs: string }> = {
  chatgpt: { name: "ChatGPT", logo: "logo-openai", program: "Codex", needs: "OpenAI’s Codex" },
  claude: { name: "Claude", logo: "logo-claude", program: "Claude Code", needs: "Claude Code" },
  gemini: { name: "Gemini", logo: "logo-gemini", program: "Antigravity", needs: "Google’s Antigravity" },
};
