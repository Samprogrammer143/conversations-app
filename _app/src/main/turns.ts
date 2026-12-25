// One person at a time in a chat: before a message goes out in a chat a team shares, this PC
// says so to the workspace's other PCs (through the relay, sealed like everything there) and
// waits a moment for their answers. While one PC's reply runs, the others can't send in that
// chat; when it ends, the chat goes up to GitHub at once and the others hear it's theirs to use.
//
// Each PC only ever speaks of its own turns, and always says all of them, so one lost message
// is put right by the next. What a chat is about is never sent: only its id.
//
// If the relay can't be reached nobody can tell, so sending is allowed and the window says so:
// two replies at once then make two parts of the chat, both kept (as sync always does).

export type Phase = "claiming" | "replying" | "saving";
export interface Turn {
  chat: string;
  /** When it was claimed. */
  at: number;
  phase: Phase;
}

export interface TurnsMessage {
  k: "turns";
  v: 1;
  /** Grows with every message of a PC: an older one that arrives late is left out. */
  n: number;
  turns: Turn[];
  /** Answer this one (with `re`). */
  ask?: string;
  re?: string;
  /** Chats whose reply has just gone up to GitHub. */
  saved?: string[];
}

export interface OtherTurn {
  device: string;
  saving: boolean;
}
export type TurnState = ({ state: "theirs" } & OtherTurn) | { state: "unknown" } | null;

interface Deps {
  /** This PC's device id on the relay; null while the link isn't up. */
  me(): string | null;
  /** The workspace's other PCs on the relay now. */
  online(): string[];
  open(): boolean;
  send(device: string, m: TurnsMessage): Promise<boolean>;
  /** Uploads a chat now. "never": it can't go up as things are, so there's no use in trying again. */
  save(chat: string): Promise<Saved>;
  /** Someone's turn in these chats began or ended (null: any chat, the link went or came back). */
  changed(chats: string[] | null): void;
  /** Another PC began replying in a chat, or its reply is on GitHub (`saved`). */
  moved(chat: string, saved: boolean): void;
  now?(): number;
  log?(text: string): void;
}

export type Saved = "saved" | "failed" | "never";

/** How long a claim waits for the other PCs' answers. */
export const ANSWER_MS = 1500;
/** A PC that went away in the middle of a reply: for this long nobody can tell. */
export const LOST_MS = 2 * 60_000;
/** The link may be down this long (it reconnects by itself) before the window says so. */
export const LINK_GRACE_MS = 30_000;
/** A reply that couldn't be uploaded is tried again after this. */
const SAVE_RETRIES = [3_000, 10_000];
/** And the others wait at most this long for it: then the chat is theirs to use, and the upload goes on. */
export const SAVE_MS = 90_000;
const MAX_TURNS = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Other {
  turns: Map<string, Turn>;
  n: number;
  /** When it left the relay with a turn going on. */
  lostAt: number | null;
}

export class Turns {
  private mine = new Map<string, Turn & { seenRunning: boolean; since: number; round?: number }>();
  private others = new Map<string, Other>();
  /** Claims being asked about: a second message meanwhile gets the same answer. */
  private claims = new Map<string, Promise<{ ok: true } | { ok: false; by: OtherTurn }>>();
  private asks = new Map<string, { waiting: Set<string>; done: () => void }>();
  private n = 0;
  private closedAt: number;
  /** The window was told that nobody can tell who is replying. */
  private saidClosed = false;
  private here = new Set<string>();
  /** Chats another PC has replied in since this one last did: their copy here is the older one. */
  private behind = new Set<string>();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private d: Deps) {
    this.closedAt = this.now();
  }

  private now() {
    return this.d.now?.() ?? Date.now();
  }

  private message(more: Partial<TurnsMessage> = {}): TurnsMessage {
    this.n = Math.max(this.n + 1, this.now());
    return { k: "turns", v: 1, n: this.n, turns: [...this.mine.values()].map(({ chat, at, phase }) => ({ chat, at, phase })), ...more };
  }

  private tell(more: Partial<TurnsMessage> = {}) {
    if (!this.d.open()) return;
    const m = this.message(more);
    for (const device of this.d.online()) void this.d.send(device, m);
  }

  /** The other PCs on the relay changed, or the link opened or closed. */
  link() {
    const open = this.d.open();
    if (open) {
      this.closedAt = 0;
      if (this.saidClosed) this.d.changed(null);
      this.saidClosed = false;
    } else if (!this.closedAt) this.closedAt = this.now();
    const online = new Set(open ? this.d.online() : []);
    const moved: string[] = [];
    for (const device of this.here) {
      if (online.has(device)) continue;
      const o = this.others.get(device);
      // (With the link itself down it's this PC that went away: that is said on its own.)
      if (o && open && [...o.turns.values()].some((t) => t.phase !== "claiming")) o.lostAt = this.now();
      moved.push(...(o?.turns.keys() ?? []));
      for (const a of this.asks.values()) if (a.waiting.delete(device) && !a.waiting.size) a.done();
    }
    // Newly there: told what goes on here, and asked the same.
    for (const device of online) if (!this.here.has(device)) void this.d.send(device, this.message({ ask: "hello" }));
    this.here = online;
    if (!this.timer) {
      this.timer = setInterval(() => this.tidy(), 5_000);
      this.timer.unref?.();
    }
    if (moved.length) this.d.changed([...new Set(moved)]);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Turns of PCs that never came back are forgotten, and a link that stays down is said. */
  tidy() {
    if (this.closedAt && !this.saidClosed && this.now() - this.closedAt > LINK_GRACE_MS) {
      this.saidClosed = true;
      this.d.changed(null);
    }
    const gone: string[] = [];
    for (const [device, o] of this.others) {
      if (o.lostAt === null || this.now() - o.lostAt < LOST_MS) continue;
      gone.push(...o.turns.keys());
      this.others.delete(device);
    }
    if (gone.length) this.d.changed([...new Set(gone)]);
  }

  /** What another PC of the workspace says (who it is was checked by the relay link, by its key). */
  received(device: string, body: unknown) {
    const m = body as Partial<TurnsMessage> | null;
    if (!m || m.k !== "turns" || !Array.isArray(m.turns) || typeof m.n !== "number") return;
    const before = this.others.get(device);
    const said = before?.turns ?? new Map<string, Turn>();
    const changed = new Set<string>();
    // ("hello": it has just come on. Its count begins again, wherever its clock is now.)
    if (!before || m.n > before.n || m.ask === "hello") {
      const turns = new Map<string, Turn>();
      for (const t of m.turns.slice(0, MAX_TURNS)) {
        if (typeof t?.chat !== "string" || !UUID.test(t.chat) || typeof t.at !== "number" || (t.phase !== "claiming" && t.phase !== "replying" && t.phase !== "saving")) continue;
        turns.set(t.chat.toLowerCase(), { chat: t.chat.toLowerCase(), at: t.at, phase: t.phase });
      }
      this.others.set(device, { turns, n: m.n, lostAt: null });
      for (const [chat, t] of turns) {
        const old = said.get(chat);
        if (old?.phase !== t.phase) changed.add(chat);
        if (t.phase !== "claiming" && (!old || old.phase === "claiming")) {
          this.behind.add(chat);
          this.d.moved(chat, false);
        }
      }
      for (const chat of said.keys()) if (!turns.has(chat)) changed.add(chat);
    }
    for (const chat of Array.isArray(m.saved) ? m.saved.slice(0, MAX_TURNS) : []) {
      if (typeof chat !== "string" || !UUID.test(chat)) continue;
      this.behind.add(chat.toLowerCase());
      this.d.moved(chat.toLowerCase(), true);
    }
    if (typeof m.ask === "string") void this.d.send(device, this.message({ re: m.ask }));
    if (typeof m.re === "string") {
      const a = this.asks.get(m.re);
      if (a?.waiting.delete(device) && !a.waiting.size) a.done();
    }
    if (changed.size) this.d.changed([...changed]);
  }

  /** Someone else's turn in this chat that stands before a claim of this PC made at `at`. */
  private rival(chat: string, at: number | null): OtherTurn | null {
    const me = this.d.me() ?? "";
    for (const [device, o] of this.others) {
      const t = o.turns.get(chat);
      if (!t || o.lostAt !== null || !this.here.has(device)) continue;
      if (t.phase !== "claiming") return { device, saving: t.phase === "saving" };
      // Two at the same moment: the earlier one, and with the same time, the lower device id.
      if (at !== null && (t.at < at || (t.at === at && device < me))) return { device, saving: false };
    }
    return null;
  }

  /**
   * Asks for a chat's turn before sending in it. ok: it's this PC's (a message sent while its own
   * reply runs has it already). Not ok: `by` is replying.
   */
  claim(id: string): Promise<{ ok: true } | { ok: false; by: OtherTurn }> {
    const chat = id.toLowerCase();
    const asking = this.claims.get(chat);
    if (asking) return asking;
    const p = this.ask(chat).finally(() => this.claims.delete(chat));
    this.claims.set(chat, p);
    return p;
  }

  private async ask(chat: string): Promise<{ ok: true } | { ok: false; by: OtherTurn }> {
    const have = this.mine.get(chat);
    // (Its last reply is still going up: the next one keeps the turn.)
    if (have && have.phase !== "claiming") {
      if (have.phase === "saving") {
        have.phase = "replying";
        have.seenRunning = false;
        have.since = this.now();
        this.tell();
      }
      return { ok: true };
    }
    const taken = this.rival(chat, null);
    if (taken) return { ok: false, by: taken };
    const at = this.now();
    const turn = { chat, at, phase: "claiming" as Phase, seenRunning: false, since: at };
    this.mine.set(chat, turn);
    // (Only those that have ever answered: an older app never will.)
    const waiting = new Set(this.d.open() ? this.d.online().filter((x) => this.others.has(x)) : []);
    if (this.d.open()) {
      const ask = `${chat.slice(0, 8)}-${at}-${++this.n}`;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, ANSWER_MS);
        const done = () => {
          clearTimeout(timer);
          resolve();
        };
        this.asks.set(ask, { waiting, done });
        this.tell({ ask });
        if (!waiting.size) done();
      });
      this.asks.delete(ask);
    }
    // (Made private, or dropped, while it waited.)
    if (this.mine.get(chat) !== turn) return { ok: true };
    const by = this.rival(chat, at);
    if (by) {
      this.mine.delete(chat);
      this.tell();
      return { ok: false, by };
    }
    turn.phase = "replying";
    turn.since = this.now();
    this.tell();
    return { ok: true };
  }

  /** The message didn't go after all, or the chat isn't shared any more. */
  drop(id: string) {
    if (this.mine.delete(id.toLowerCase())) this.tell();
  }

  /** The chats with a reply going on here now (this app's, and terminals'). Those that ended go up and are given back. */
  running(ids: Iterable<string>) {
    const now = new Set([...ids].filter((x) => UUID.test(x)).map((x) => x.toLowerCase()));
    let told = false;
    for (const chat of now) {
      const t = this.mine.get(chat);
      if (t) {
        t.seenRunning = true;
        if (t.phase === "saving") {
          t.phase = "replying";
          told = true;
        }
      } else {
        this.mine.set(chat, { chat, at: this.now(), phase: "replying", seenRunning: true, since: this.now() });
        told = true;
      }
    }
    if (told) this.tell();
    // (Sent, and never seen running for a while: it ended between two looks.)
    for (const t of this.mine.values()) if (t.phase === "replying" && !now.has(t.chat) && (t.seenRunning || this.now() - t.since > 10_000)) void this.finish(t);
  }

  private async finish(t: Turn & { round?: number }) {
    t.phase = "saving";
    this.tell();
    // (This very end of a reply: the next one's may be "saving" too by the time this one gives up.)
    const round = (t.round = (t.round ?? 0) + 1);
    const still = () => t.phase === "saving" && t.round === round && this.mine.get(t.chat) === t;
    const upload = (async () => {
      let r = await this.saved(t.chat);
      for (const wait of SAVE_RETRIES) {
        if (r !== "failed" || !still()) break;
        await new Promise((res) => setTimeout(res, wait));
        if (still()) r = await this.saved(t.chat);
      }
      return r === "saved";
    })();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ok = await Promise.race([upload, new Promise<null>((res) => (timer = setTimeout(() => res(null), SAVE_MS)))]);
    clearTimeout(timer);
    // Something was sent in it meanwhile: the turn goes on.
    if (!still()) return;
    this.mine.delete(t.chat);
    this.behind.delete(t.chat);
    this.tell(ok ? { saved: [t.chat] } : {});
    // A long upload that arrives after all: the others fetch it then.
    if (ok === null && (await upload) && !this.mine.has(t.chat)) this.tell({ saved: [t.chat] });
  }

  private async saved(chat: string): Promise<Saved> {
    try {
      return await this.d.save(chat);
    } catch (e) {
      this.d.log?.(`${chat.slice(0, 8)} didn't go up: ${(e as Error).message}`);
      return "failed";
    }
  }

  /** Another PC replied in it since this one last did, so its newest copy is on GitHub. */
  isBehind(id: string) {
    return this.behind.has(id.toLowerCase());
  }
  caughtUp(id: string) {
    this.behind.delete(id.toLowerCase());
  }

  /** What the window says above the message box. `shared`: someone else is in this chat. */
  state(id: string, shared: boolean): TurnState {
    const chat = id.toLowerCase();
    const by = this.rival(chat, null);
    if (by) return { state: "theirs", ...by };
    if (this.mine.has(chat)) return null;
    if ([...this.others.values()].some((o) => o.lostAt !== null && (o.turns.get(chat)?.phase ?? "claiming") !== "claiming")) return { state: "unknown" };
    return shared && this.closedAt && this.now() - this.closedAt > LINK_GRACE_MS ? { state: "unknown" } : null;
  }
}
