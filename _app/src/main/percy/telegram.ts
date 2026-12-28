// The way to your phone (see ../../percy/telegram.ts): keeps the bot's token on this PC, sealed for
// you by the operating system, finds out who pressed Start when you set it up, and sends. Nothing
// else is ever read from Telegram, and the token goes nowhere but to Telegram.

import fs from "node:fs";
import { botOf, FIND_MS, PHONE_MAX, tokenOk, whoWrote, whyNot, type PhoneState, type PhoneTo } from "../../percy/telegram.ts";

export interface TelegramDeps {
  /** Where it is kept on this PC. */
  file: string;
  /** The operating system's lock for this user. */
  seal: { available(): boolean; encrypt(plain: string): Buffer; decrypt(sealed: Buffer): string };
  /** (Tests) Another address than Telegram's, and another way there. */
  base?: string;
  fetch?: typeof fetch;
  now?: () => number;
  /** How long Telegram is asked to hold a question open, in seconds. */
  hold?: number;
  changed?: () => void;
  log?: (text: string) => void;
}
interface Kept {
  /** Sealed, base64. */
  token: string;
  bot: string;
  chat?: number;
  name?: string;
  at?: number;
}
type Answer = { ok: true; result: unknown } | { ok: false; err: string; status: number };

export class Telegram {
  private kept: Kept | null = null;
  private finding: { until: number; abort: AbortController; found: { chat: number; name: string } | null } | null = null;
  /** What Telegram has told of already: not heard again, so a Start that wasn't yours isn't found twice. */
  private offset: number | null = null;
  private readonly now: () => number;

  constructor(private readonly d: TelegramDeps) {
    this.now = d.now ?? Date.now;
    try {
      const o = JSON.parse(fs.readFileSync(d.file, "utf8")) as Kept;
      if (o && typeof o.token === "string" && typeof o.bot === "string") this.kept = o;
      // (The app closed before anyone had pressed Start: that token is no use, so it isn't left lying there.)
      if (this.kept && typeof this.kept.chat !== "number") {
        this.kept = null;
        fs.rmSync(d.file, { force: true });
      }
    } catch {
      /* nothing set up */
    }
  }

  state(): PhoneState {
    const to = this.to();
    if (to) return { step: "on", to };
    if (this.finding && this.kept) return this.finding.found ? { step: "found", bot: this.kept.bot, name: this.finding.found.name } : { step: "waiting", bot: this.kept.bot, until: this.finding.until };
    return { step: "none" };
  }
  /** Who his messages reach (null: nobody yet). */
  to(): PhoneTo | null {
    const k = this.kept;
    return k && typeof k.chat === "number" ? { bot: k.bot, name: k.name ?? "You", at: k.at ?? 0 } : null;
  }

  /** The token you got from BotFather: asked of Telegram whose it is, kept, and then it waits for your Start. */
  async start(token: string): Promise<{ ok: true; bot: string } | { ok: false; err: string }> {
    const t = token.trim();
    if (!tokenOk(t)) return { ok: false, err: "That doesn't look like a bot's token. It is the long line BotFather gives you, with a colon in it." };
    if (!this.d.seal.available()) return { ok: false, err: "This PC can't keep the token safe, so it isn't kept." };
    const me = await this.call(t, "getMe", {});
    if (!me.ok) return { ok: false, err: me.err };
    const bot = botOf(me.result);
    if (!bot) return { ok: false, err: "Telegram's answer made no sense." };
    this.stopFinding();
    this.offset = null;
    this.keep({ token: this.d.seal.encrypt(t).toString("base64"), bot });
    void this.find(t);
    return { ok: true, bot };
  }
  /** The one who pressed Start is you. */
  yes(): boolean {
    const f = this.finding?.found;
    if (!f || !this.kept) return false;
    this.keep({ ...this.kept, chat: f.chat, name: f.name, at: this.now() });
    this.stopFinding();
    return true;
  }
  /** It wasn't you: it waits for the next one. */
  no() {
    const token = this.token();
    if (!this.finding?.found || !token) return;
    this.stopFinding();
    void this.find(token);
  }
  remove() {
    this.stopFinding();
    this.kept = null;
    try {
      fs.rmSync(this.d.file, { force: true });
    } catch {
      /* gone already */
    }
    this.d.changed?.();
  }
  stop() {
    this.stopFinding(false);
  }

  async send(text: string): Promise<{ ok: boolean; err?: string }> {
    const token = this.token();
    const chat = this.kept?.chat;
    if (!token || typeof chat !== "number") return { ok: false, err: "No phone is set up." };
    const r = await this.call(token, "sendMessage", { chat_id: chat, text: text.slice(0, PHONE_MAX), disable_web_page_preview: true });
    if (!r.ok) this.d.log?.(`a message didn't get to the phone: ${r.err}`);
    return r.ok ? { ok: true } : { ok: false, err: r.err };
  }

  // ------------------------------------------------------------ inside

  private token(): string | null {
    if (!this.kept) return null;
    try {
      return this.d.seal.decrypt(Buffer.from(this.kept.token, "base64"));
    } catch {
      return null;
    }
  }
  private keep(k: Kept) {
    this.kept = k;
    fs.writeFileSync(this.d.file, JSON.stringify(k, null, 2));
    this.d.changed?.();
  }
  private stopFinding(tell = true) {
    const f = this.finding;
    this.finding = null;
    f?.abort.abort();
    if (f && tell) this.d.changed?.();
  }
  /** Asks Telegram again and again who has written to the bot since now, until someone has or the time is up. */
  private async find(token: string) {
    const mine = { until: this.now() + FIND_MS, abort: new AbortController(), found: null as { chat: number; name: string } | null };
    this.finding = mine;
    this.d.changed?.();
    const since = Math.floor(this.now() / 1000) - 5;
    while (this.finding === mine && this.now() < mine.until) {
      const r = await this.call(token, "getUpdates", { timeout: this.d.hold ?? 20, allowed_updates: ["message"], ...(this.offset === null ? {} : { offset: this.offset }) }, mine.abort.signal, ((this.d.hold ?? 20) + 10) * 1000);
      if (this.finding !== mine) return;
      if (!r.ok) {
        // (The token no longer counts: nothing to wait for.)
        if (r.status === 401 || r.status === 404) break;
        await new Promise((ok) => setTimeout(ok, 2000));
        continue;
      }
      const { next, who } = whoWrote(r.result, since);
      if (next !== null) this.offset = next;
      if (who) {
        mine.found = who;
        this.d.changed?.();
        return;
      }
    }
    if (this.finding === mine) {
      // Nobody pressed Start in time: the token isn't kept for nothing.
      this.finding = null;
      this.remove();
    }
  }
  private async call(token: string, method: string, body: Record<string, unknown>, signal?: AbortSignal, ms = 20_000): Promise<Answer> {
    const f = this.d.fetch ?? fetch;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), ms);
    const gone = () => abort.abort();
    signal?.addEventListener("abort", gone);
    try {
      const res = await f(`${this.d.base ?? "https://api.telegram.org"}/bot${token}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: abort.signal });
      const o = (await res.json().catch(() => null)) as { ok?: boolean; result?: unknown; description?: unknown } | null;
      return res.ok && o?.ok ? { ok: true, result: o.result } : { ok: false, err: whyNot(res.status, o?.description), status: res.status };
    } catch (e) {
      // (Never the address: the token is in it.)
      return { ok: false, err: abort.signal.aborted ? "Telegram didn't answer in time." : `Telegram can't be reached: ${(e as Error).name}.`, status: 0 };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", gone);
    }
  }
}
