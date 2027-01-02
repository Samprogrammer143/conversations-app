// What Percy shows. Facts about the chats go in, one state comes out: which picture, whose colours,
// the line under the cursor and the chat a click opens. The time is passed in, and nothing here
// knows about Electron or how he is drawn.

import type { PoseName } from "./poses.ts";

export type Company = "claude" | "codex" | "gemini";
export const COMPANY_NAME: Record<Company, string> = { claude: "Claude", codex: "Codex", gemini: "Gemini" };

import type { Doing } from "../shared/types.ts";
export type { Doing };

export interface ChatFact {
  id: string;
  /** The workspace whose window has it. */
  ws: string;
  company: Company;
  /** Only filled in when "Name the chat" is on. */
  title?: string;
  /** Working now, and on what. */
  doing?: Doing | null;
  /** The companies of the agents it has running. */
  agents?: Company[];
  /** An approval or a question that waits for you (since: ms). */
  needs?: { kind: "approval" | "question"; at: number } | null;
  /** Gone wrong, and you haven't opened it since. */
  error?: { kind: "auth" | "other"; at: number } | null;
  /** Waits for its plan to reset (until null: nobody knows when). Once you've seen it, it no longer hides other chats' work. */
  limit?: { until: number | null; seen?: boolean } | null;
  /** Finished, and you haven't opened it since. */
  finishedAt?: number | null;
  /** Moved to another company at a limit. */
  moved?: { from: Company; to: Company; at: number } | null;
}

export interface Facts {
  chats: ChatFact[];
  /** How much of each plan is used: its fullest meter, 0 to 100. */
  usage: { ws: string; company: Company; percent: number }[];
  /** Uploading or downloading since (ms). */
  syncingSince: number | null;
  offline: boolean;
  update: boolean;
  /** What each workspace's assistant has to show (none: he is off there). */
  percy?: PercyFact[];
}
export interface PercyFact {
  ws: string;
  /** Unread messages: the oldest one, and how many. */
  letter: { id: string; count: number; at: number } | null;
  /** He is getting this chat going again. */
  fixing: { chat: string; at: number } | null;
  /** The next chat he resumes (null: when, nobody knows yet). */
  resume: { chat: string; at: number | null } | null;
}

export const NO_FACTS: Facts = { chats: [], usage: [], syncingSince: null, offline: false, update: false };

export type ShowKey = "needs" | "errors" | "limits" | "finished" | "work" | "usage" | "other" | "percy";
export type Show = Record<ShowKey, boolean>;
export const SHOW_ALL: Show = { needs: true, errors: true, limits: true, finished: true, work: true, usage: true, other: true, percy: true };

/** Most important first: the highest one that is true is shown. */
export const ORDER = ["needs-you", "error", "fixing", "message", "handoff", "limit", "finished", "agents", "working", "syncing", "offline", "update", "idle"] as const;
export type StateName = (typeof ORDER)[number];

export interface View {
  state: StateName;
  pose: PoseName;
  coat: Company | "percy";
  to?: Company;
  tired: boolean;
  time?: string;
  agents?: Company[];
  /** The short line shown while the cursor is on him. */
  line: string;
  /** The chats a click opens, one after the other (empty: a click opens the app). */
  chats: { ws: string; id: string }[];
  /** A click opens this message of the assistant's instead. */
  message?: { ws: string; id: string };
  asleep: boolean;
  /** When this can change without any new fact (ms), or null. */
  until: number | null;
}

export const HANDOFF_MS = 6000;
export const SYNC_AFTER_MS = 3000;
export const SLEEP_AFTER_MS = 45_000;
export const POKED_MS = 60_000;
/** A tool that takes a moment doesn't make him swap props twice a second. */
export const WORK_HOLD_MS = 1500;
export const TIRED_OVER = 80;
const NIGHT_FROM = 22;
const NIGHT_TO = 7;

const WORK_POSE: Record<Doing, PoseName> = { write: "typing", other: "typing", read: "reading", run: "running", browse: "browsing" };
const WORK_LINE: Record<Doing, string> = { write: "is working", other: "is working", read: "is reading", run: "is running a command", browse: "is using the browser" };

const two = (n: number) => String(n).padStart(2, "0");
export const clockTime = (at: number) => `${two(new Date(at).getHours())}:${two(new Date(at).getMinutes())}`;
const dayOf = (at: number, now: number) => (at - now > 20 * 3_600_000 ? `on ${new Date(at).toLocaleDateString("en-GB", { weekday: "long" })} at` : "at");
const isNight = (now: number) => {
  const h = new Date(now).getHours();
  return h >= NIGHT_FROM || h < NIGHT_TO;
};
/** The next time the clock reads `hour`:00. */
function nextHour(now: number, hour: number) {
  const d = new Date(now);
  d.setHours(hour, 0, 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}
const soonest = (...at: (number | null | undefined)[]) => {
  const real = at.filter((t): t is number => typeof t === "number");
  return real.length ? Math.min(...real) : null;
};

/** Remembers what a single look at the facts can't tell: how long he has been idle, and what he held last. */
export class Mind {
  private idleSince: number | null = null;
  private pokedAt = -Infinity;
  private work: { pose: PoseName; doing: Doing; id: string; at: number } | null = null;

  /** You picked him up or clicked him: he is awake for a while. */
  poke(now: number) {
    this.pokedAt = now;
    if (this.idleSince !== null) this.idleSince = now;
  }

  /** `opened`: a click has opened it already, so the next one is shown. */
  look(facts: Facts, show: Show, now: number, opened: (c: { ws: string; id: string }) => boolean = () => false): View {
    const v = this.pick(facts, show, now, opened);
    if (v.state !== "idle") this.idleSince = null;
    if (v.state !== "working") this.work = null;
    return v;
  }

  /** You asked him for quiet: he stays where he is and sleeps, whatever there would be to show. */
  snoozed(until: number): View {
    this.idleSince = null;
    this.work = null;
    return { state: "idle", pose: "sleep", coat: "percy", tired: false, line: `Snoozed until ${clockTime(until)}`, chats: [], asleep: true, until };
  }

  private pick(f: Facts, show: Show, now: number, opened: (c: { ws: string; id: string }) => boolean): View {
    const named = (line: string, c: ChatFact) => (c.title ? `${line}: ${c.title}` : line);
    const refs = (list: ChatFact[]) => list.map((c) => ({ ws: c.ws, id: c.id }));
    // (Each workspace has plans of its own; without one, any workspace's.)
    const used = (c: Company, ws?: string) => (show.usage ? Math.max(0, ...f.usage.filter((u) => u.company === c && (!ws || u.ws === ws)).map((u) => u.percent)) : 0);
    const isTired = (c: Company, ws?: string) => used(c, ws) > TIRED_OVER;
    // Timers of states that aren't shown yet, but will be.
    const moves = show.limits ? f.chats.filter((c) => c.moved && now - c.moved.at < HANDOFF_MS && now >= c.moved.at) : [];
    const syncAt = show.other && f.syncingSince !== null ? f.syncingSince + SYNC_AFTER_MS : null;
    const later = soonest(syncAt !== null && syncAt > now ? syncAt : null, ...moves.map((c) => c.moved!.at + HANDOFF_MS));
    const view = (v: Omit<View, "asleep" | "until" | "tired"> & Partial<View>): View => ({ asleep: false, until: later, tired: false, ...v });

    const needs = show.needs ? f.chats.filter((c) => c.needs).sort((a, b) => Number(opened(a)) - Number(opened(b)) || a.needs!.at - b.needs!.at) : [];
    if (needs.length) {
      const c = needs[0];
      const line = c.needs!.kind === "question" ? "has a question" : "needs your approval";
      return view({ state: "needs-you", pose: "needs-you", coat: c.company, tired: isTired(c.company, c.ws), line: named(`${COMPANY_NAME[c.company]} ${line}`, c), chats: refs(needs) });
    }

    const percy = show.percy ? (f.percy ?? []) : [];
    const fixing = percy.filter((p) => p.fixing).sort((a, b) => b.fixing!.at - a.fixing!.at)[0];
    // (One he is getting going again is no longer yours to look at.)
    const errors = show.errors ? f.chats.filter((c) => c.error && !percy.some((p) => p.ws === c.ws && p.fixing?.chat === c.id)).sort((a, b) => a.error!.at - b.error!.at) : [];
    if (errors.length) {
      const c = errors[0];
      const line = c.error!.kind === "auth" ? "is signed out" : "ran into an error";
      return view({ state: "error", pose: "error", coat: c.company, tired: isTired(c.company, c.ws), line: named(`${COMPANY_NAME[c.company]} ${line}`, c), chats: refs(errors) });
    }

    if (fixing) return view({ state: "fixing", pose: "fixing", coat: "percy", line: "Percy is getting a chat going again", chats: [{ ws: fixing.ws, id: fixing.fixing!.chat }] });

    const letters = percy.filter((p) => p.letter).sort((a, b) => a.letter!.at - b.letter!.at);
    if (letters.length) {
      const n = letters.reduce((sum, p) => sum + p.letter!.count, 0);
      return view({ state: "message", pose: "message", coat: "percy", line: n === 1 ? "Percy has a message" : `Percy has ${n} messages`, chats: [], message: { ws: letters[0].ws, id: letters[0].letter!.id } });
    }

    if (moves.length) {
      const c = moves.sort((a, b) => b.moved!.at - a.moved!.at)[0];
      const { from, to } = c.moved!;
      return view({ state: "handoff", pose: "handoff", coat: from, to, line: named(`${COMPANY_NAME[from]} hit its limit. ${COMPANY_NAME[to]} took over`, c), chats: refs([c]) });
    }

    const limits = show.limits ? f.chats.filter((c) => c.limit && (c.limit.until === null || c.limit.until > now)).sort((a, b) => (a.limit!.until ?? Infinity) - (b.limit!.until ?? Infinity)) : [];
    const waiting = (list: ChatFact[]) => {
      const c = list[0];
      const at = c.limit!.until;
      const who = COMPANY_NAME[c.company];
      return view({ state: "limit", pose: "limit", coat: c.company, time: at === null ? "--:--" : clockTime(at), line: named(at === null ? `${who} hit its limit` : `${who} is back ${dayOf(at, now)} ${clockTime(at)}`, c), chats: refs(list), until: soonest(later, at) });
    };
    const unseen = limits.filter((c) => !c.limit!.seen);
    if (unseen.length) return waiting(unseen);

    const finished = show.finished ? f.chats.filter((c) => c.finishedAt).sort((a, b) => a.finishedAt! - b.finishedAt!) : [];
    if (finished.length) {
      const c = finished[0];
      return view({ state: "finished", pose: "finished", coat: c.company, tired: isTired(c.company, c.ws), line: named(`${COMPANY_NAME[c.company]} finished`, c), chats: refs(finished) });
    }

    // A chat that waits for you isn't working, but the agents it started may be.
    const busy = show.work ? f.chats.filter((c) => (c.doing && !c.needs) || c.agents?.length) : [];
    const team = busy.flatMap((c) => [...(c.doing && !c.needs ? [c.company] : []), ...(c.agents ?? [])].map((company) => ({ company, ws: c.ws })));
    if (team.length > 1) {
      return view({ state: "agents", pose: "agents", coat: team[0].company, agents: team.map((a) => a.company), tired: team.some((a) => isTired(a.company, a.ws)), line: `${team.length} agents working`, chats: refs(busy) });
    }
    if (team.length === 1) {
      const c = busy[0];
      const { company } = team[0];
      let doing: Doing = c.doing ?? "other";
      let pose = WORK_POSE[doing];
      let hold: number | null = null;
      const last = this.work;
      if (last && last.id === c.id && last.pose !== pose && now - last.at < WORK_HOLD_MS) {
        ({ doing, pose } = last);
        hold = last.at + WORK_HOLD_MS;
      } else if (!last || last.id !== c.id || last.pose !== pose) this.work = { pose, doing, id: c.id, at: now };
      const tired = isTired(company, c.ws);
      return view({ state: "working", pose, coat: company, tired, line: `${named(`${COMPANY_NAME[company]} ${WORK_LINE[doing]}`, c)}${tired ? `. ${Math.round(used(company, c.ws))}% of its limit used` : ""}`, chats: refs([c]), until: soonest(later, hold) });
    }

    if (limits.length) return waiting(limits);

    // Planned by the assistant, and the chat itself has nothing to say (the app has started again since, say).
    const resume = show.limits ? (f.percy ?? []).filter((p) => p.resume && (p.resume.at === null || p.resume.at > now)).sort((a, b) => (a.resume!.at ?? Infinity) - (b.resume!.at ?? Infinity))[0] : undefined;
    if (resume) {
      const at = resume.resume!.at;
      return view({ state: "limit", pose: "limit", coat: "percy", time: at === null ? "--:--" : clockTime(at), line: at === null ? "Work goes on after a reset" : `Work goes on ${dayOf(at, now)} ${clockTime(at)}`, chats: [{ ws: resume.ws, id: resume.resume!.chat }], until: soonest(later, at) });
    }

    if (show.other) {
      if (syncAt !== null && now >= syncAt && !f.offline) return view({ state: "syncing", pose: "syncing", coat: "percy", line: "Syncing", chats: [] });
      if (f.offline) return view({ state: "offline", pose: "offline", coat: "percy", line: "Offline", chats: [] });
      if (f.update) return view({ state: "update", pose: "update", coat: "percy", line: "An update is ready", chats: [] });
    }

    this.idleSince ??= now;
    const sleepAt = Math.max(isNight(now) ? 0 : Math.min(this.idleSince + SLEEP_AFTER_MS, nextHour(now, NIGHT_FROM)), this.pokedAt + POKED_MS);
    const asleep = now >= sleepAt;
    const over = (Object.keys(COMPANY_NAME) as Company[]).filter((c) => isTired(c)).sort((a, b) => used(b) - used(a))[0];
    return view({
      state: "idle",
      pose: asleep ? "sleep" : "idle",
      coat: "percy",
      tired: !!over && !asleep,
      line: `Nothing running${over ? `. ${Math.round(used(over))}% of ${COMPANY_NAME[over]}'s limit used` : ""}`,
      chats: [],
      asleep,
      // Nothing wakes him but work or a hand: by seven he has been idle for long enough.
      until: soonest(later, asleep ? null : sleepAt),
    });
  }
}

const key = (c: { ws: string; id: string }) => `${c.ws}/${c.id}`;
/** Which chat the next click opens: each in turn, starting again after the last. */
export class Turns {
  private set = new Set<string>();
  /** The chats there are now: one dealt with starts afresh when it comes back. */
  see(chats: { ws: string; id: string }[]) {
    const here = new Set(chats.map(key));
    for (const k of this.set) if (!here.has(k)) this.set.delete(k);
  }
  opened = (c: { ws: string; id: string }) => this.set.has(key(c));
  next(chats: { ws: string; id: string }[]): { ws: string; id: string } | null {
    if (!chats.length) return null;
    this.see(chats);
    if (chats.every(this.opened)) this.set.clear();
    const c = chats.find((x) => !this.opened(x))!;
    this.set.add(key(c));
    return c;
  }
}
