// Where the guided setup is (Figma "Setup" S1 to S9), kept for each workspace on this PC, so it
// carries on after a restart. A step is done, skipped, or still waiting; what this PC can see for
// itself (signed in, connected, the passwords here) counts whatever was written down.

import fs from "node:fs";
import path from "node:path";
import { GUIDE_STEPS, type GuideStepId, type GuideStepState, type GuideWhy } from "../../shared/guide";
import { chosenIn, type Chosen, type Making } from "./github-account";

/** The chats being brought here: kept, so a restart goes on with the same ones. */
export interface GuideChats {
  /** The workspace they go to ("main", or the id of one being added). */
  workspace: string;
  name: string;
  remote: string;
  /** What GitHub said there is, before git has counted. */
  bytes: number;
  /** The GitHub account chosen for that workspace: it gets it once it's connected (null: the one this PC uses by itself). */
  account?: Chosen | null;
  /** Connecting failed for good, in words (null: under way, or done). */
  error: string | null;
}

export interface GuideSaved {
  v: 1;
  why: GuideWhy | null;
  /** The step shown last: where it opens again. */
  at: GuideStepId | null;
  steps: Partial<Record<GuideStepId, "done" | "skipped">>;
  /** The card in the sidebar was put away. */
  away: boolean;
  chats: GuideChats | null;
  /** Begun since there is a step for the apps: whoever went through it before isn't asked again. */
  apps?: true;
}

const EMPTY: GuideSaved = { v: 1, why: null, at: null, steps: {}, away: false, chats: null };
const isStep = (v: unknown): v is GuideStepId => (GUIDE_STEPS as readonly unknown[]).includes(v);
const isWhy = (v: unknown): v is GuideWhy => v === "new" || v === "another" || v === "invited";

function writeJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

export class Guide {
  /** `dataDir`: the workspace's own app data. */
  constructor(private dataDir: () => string) {}

  private file = () => path.join(this.dataDir(), "setup-guide.json");

  /** Null: the setup was never begun here (a PC set up before there was one: nothing is asked of it). */
  read(): GuideSaved | null {
    let raw: Record<string, any>;
    try {
      raw = JSON.parse(fs.readFileSync(this.file(), "utf8"));
    } catch {
      return null;
    }
    if (!raw || typeof raw !== "object") return null;
    const steps: GuideSaved["steps"] = {};
    for (const s of GUIDE_STEPS) if (raw.steps?.[s] === "done" || raw.steps?.[s] === "skipped") steps[s] = raw.steps[s];
    const c = raw.chats;
    const chats = c && typeof c.remote === "string" && typeof c.workspace === "string" ? { workspace: c.workspace, name: String(c.name ?? ""), remote: c.remote, bytes: Number(c.bytes) || 0, ...(c.account === undefined ? {} : { account: chosenIn(c.account) }), error: typeof c.error === "string" ? c.error : null } : null;
    return { v: 1, why: isWhy(raw.why) ? raw.why : null, at: isStep(raw.at) ? raw.at : null, steps, away: raw.away === true, chats, ...(raw.apps === true ? { apps: true as const } : {}) };
  }

  private write(p: Partial<GuideSaved>): GuideSaved {
    const next = { ...(this.read() ?? EMPTY), ...p };
    writeJson(this.file(), next);
    return next;
  }

  /** You said what brings you here (or opened the setup again): the card is back too. */
  begin(why: unknown) {
    this.write({ ...(isWhy(why) ? { why } : {}), away: false, apps: true });
  }

  /** Done, skipped, or (waiting) to be asked again. */
  mark(step: unknown, as: unknown) {
    if (!isStep(step) || (as !== "done" && as !== "skipped" && as !== "waiting")) return;
    const steps = { ...(this.read()?.steps ?? {}) };
    if (as === "waiting") delete steps[step];
    else steps[step] = as;
    this.write({ steps });
  }

  show(step: unknown) {
    if (isStep(step)) this.write({ at: step });
  }

  chats(c: GuideChats | null) {
    this.write({ chats: c });
  }

  putAway() {
    this.write({ away: true });
  }

  /** Each step as it stands. `seen`: what this PC sees for itself (undefined: it can't tell; null: it doesn't apply here). */
  steps(seen: Partial<Record<GuideStepId, boolean | null>>): { id: GuideStepId; state: GuideStepState }[] {
    const saved = this.read();
    const out: { id: GuideStepId; state: GuideStepState }[] = [];
    for (const id of GUIDE_STEPS) {
      const fact = seen[id];
      if (fact === null || (id === "apps" && saved && !saved.apps)) continue;
      const kept = saved?.steps[id];
      // (Signed out, or disconnected since: what was done then isn't now. "Skipped" was your choice, and stays.)
      out.push({ id, state: fact === true ? "done" : fact === false && kept === "done" ? "waiting" : (kept ?? "waiting") });
    }
    return out;
  }
}

/** A repository made for the chats: GitHub's number for it, and for the account it was made in. */
export interface Made {
  repository: number;
  account: number;
}
/** The repository being made or just made, written down until it's connected: a restart never makes a second one. */
export class MadeNote {
  constructor(private file: () => string) {}
  read(): { making: Making | null; made: Made | null } {
    try {
      const r = JSON.parse(fs.readFileSync(this.file(), "utf8"));
      const m = r?.making;
      return { making: m && typeof m.name === "string" && typeof m.at === "string" ? { name: m.name, at: m.at } : null, made: Number.isSafeInteger(r?.made?.repository) && Number.isSafeInteger(r.made.account) ? { repository: r.made.repository, account: r.made.account } : null };
    } catch {
      return { making: null, made: null };
    }
  }
  asking = (making: Making) => writeJson(this.file(), { making, made: null });
  made = (made: Made) => writeJson(this.file(), { making: null, made });
  clear() {
    fs.rmSync(this.file(), { force: true });
  }
}
