// Claude, ChatGPT and Google for the setup's Accounts step (Figma S2): who's signed in here, and a
// sign-in started from there, side by side. The sign-ins themselves are the ones the rest of the
// app uses (auth.ts, codex/account.ts, antigravity/account.ts); this only keeps where each one is.
//
// A check that got no answer is "unknown": never "signed in", and never "signed out" either.

import type { GuideAccount, GuideCompany } from "../../shared/guide";

/** As the app orders them everywhere: by name, so nobody leads. */
export const COMPANIES: GuideCompany[] = ["chatgpt", "claude", "gemini"];

export interface Company {
  /** Whether its program is here, and who's signed in (null: it couldn't be checked). */
  check(): Promise<{ installed: boolean; version: string | null; signedIn: boolean | null; email: string | null }>;
  /** `page`: the sign-in's page, already opened in the browser (none: it goes on in a window of its own). */
  signIn(): Promise<{ ok: boolean; page?: string | null; err?: string }>;
  cancel(): void;
  /** Puts its program on this PC (none: that's yours to do, `err` says how). */
  install(): Promise<{ ok: boolean; err?: string }>;
}

const LATE = 25_000;

export class AccountsBoard {
  private rows: Record<GuideCompany, GuideAccount>;
  /** Which try each sign-in is: what a cancelled or older one says later doesn't count. */
  private turn: Record<GuideCompany, number> = { chatgpt: 0, claude: 0, gemini: 0 };
  private asked: Record<GuideCompany, number> = { chatgpt: 0, claude: 0, gemini: 0 };

  constructor(
    private companies: Record<GuideCompany, Company>,
    private changed: (list: GuideAccount[]) => void,
    private lateMs = LATE,
  ) {
    const row = (id: GuideCompany): GuideAccount => ({ id, checked: false, installed: false, version: null, state: "unknown", email: null, busy: null, page: null, error: null });
    this.rows = { chatgpt: row("chatgpt"), claude: row("claude"), gemini: row("gemini") };
  }

  list = (): GuideAccount[] => COMPANIES.map((c) => ({ ...this.rows[c] }));
  /** Null while one couldn't be, or hasn't yet been, checked. */
  anySignedIn(): boolean | null {
    if (COMPANIES.some((c) => this.rows[c].state === "in")) return true;
    return COMPANIES.every((c) => this.rows[c].state === "out") ? false : null;
  }

  private set(id: GuideCompany, p: Partial<GuideAccount>) {
    this.rows[id] = { ...this.rows[id], ...p };
    this.changed(this.list());
  }

  async refresh(only?: GuideCompany): Promise<GuideAccount[]> {
    await Promise.all((only ? [only] : COMPANIES).map((c) => this.look(c)));
    return this.list();
  }

  private async look(id: GuideCompany) {
    const n = ++this.asked[id];
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<null>((r) => (timer = setTimeout(() => r(null), this.lateMs)));
    const a = await Promise.race([this.companies[id].check().catch(() => null), late]);
    clearTimeout(timer);
    // (A newer look has begun: its answer counts.)
    if (n !== this.asked[id]) return;
    if (!a) return this.set(id, { checked: true, state: "unknown", email: null });
    const state = !a.installed || a.signedIn === false ? "out" : a.signedIn === null ? "unknown" : "in";
    this.set(id, { checked: true, installed: a.installed, version: a.version, state, email: state === "in" ? a.email : null });
  }

  async signIn(id: GuideCompany): Promise<void> {
    const turn = ++this.turn[id];
    const mine = () => turn === this.turn[id];
    const c = this.companies[id];
    this.set(id, { error: null, page: null });
    if (!this.rows[id].installed) {
      this.set(id, { busy: "installing" });
      const r = await c.install().catch((e: Error) => ({ ok: false, err: e.message }));
      await this.look(id);
      if (!mine()) return;
      if (!r.ok) return this.set(id, { busy: null, error: r.err ?? "It didn’t install. Try again." });
      if (this.rows[id].state === "in") return this.set(id, { busy: null });
    }
    this.set(id, { busy: "browser" });
    const r = await c.signIn().catch((e: Error) => ({ ok: false, page: null, err: e.message }));
    if (!mine()) {
      // Called off while it started.
      if (r.ok && !this.rows[id].busy) c.cancel();
      return;
    }
    if (!r.ok) return this.set(id, { busy: null, error: r.err ?? "The sign-in didn’t start. Try again." });
    // (It may have landed already.)
    if (this.rows[id].busy) this.set(id, { busy: r.page ? "browser" : "terminal", page: r.page ?? null });
  }

  cancel(id: GuideCompany) {
    this.turn[id]++;
    this.companies[id].cancel();
    this.set(id, { busy: null, page: null, error: null });
  }

  /** A sign-in ended somewhere (here, in Settings, by itself): who's signed in is asked, never assumed. */
  async ended(id: GuideCompany, ok: boolean, err?: string | null) {
    const waiting = this.rows[id].busy === "browser" || this.rows[id].busy === "terminal";
    const turn = this.turn[id];
    await this.look(id);
    if (!waiting || turn !== this.turn[id]) return;
    this.turn[id]++;
    const said = this.rows[id].state;
    this.set(id, { busy: null, page: null, error: said === "in" ? null : !ok ? (err || "The sign-in didn’t finish. Try again.") : said === "out" ? "It still isn’t signed in. Try again." : null });
  }

  page = (id: GuideCompany) => this.rows[id].page;
}
