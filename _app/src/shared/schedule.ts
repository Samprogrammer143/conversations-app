// When an automation runs (Figma A1/A2): every day, on weekdays, one day a week, one date a
// month, or every few hours, in this PC's local time. Shared by main (the scheduler) and the
// window (the words: "Weekdays at 08:00", "next run tomorrow at 08:00").

export type Schedule =
  | { kind: "daily"; time: string }
  | { kind: "weekdays"; time: string }
  /** day: 0 Sunday … 6 Saturday. */
  | { kind: "weekly"; day: number; time: string }
  /** date: 1–28, so every month has it. */
  | { kind: "monthly"; date: number; time: string }
  /** From midnight: every 2 hours runs at 00:00, 02:00, 04:00… */
  | { kind: "hours"; every: number };

export const HOUR_STEPS = [1, 2, 3, 4, 6, 8, 12];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isSchedule(v: unknown): v is Schedule {
  if (!v || typeof v !== "object") return false;
  const s = v as Record<string, unknown>;
  const time = typeof s.time === "string" && TIME.test(s.time);
  switch (s.kind) {
    case "daily":
    case "weekdays":
      return time;
    case "weekly":
      return time && Number.isInteger(s.day) && (s.day as number) >= 0 && (s.day as number) <= 6;
    case "monthly":
      return time && Number.isInteger(s.date) && (s.date as number) >= 1 && (s.date as number) <= 28;
    case "hours":
      return HOUR_STEPS.includes(s.every as number);
    default:
      return false;
  }
}

const hm = (time: string) => time.split(":").map(Number) as [number, number];

/** Does this day (local) have a run, and when? */
function runOn(s: Exclude<Schedule, { kind: "hours" }>, d: Date): boolean {
  const wd = d.getDay();
  if (s.kind === "weekdays") return wd >= 1 && wd <= 5;
  if (s.kind === "weekly") return wd === s.day;
  if (s.kind === "monthly") return d.getDate() === s.date;
  return true;
}

/** The first run strictly after `after`. */
export function nextRun(s: Schedule, after: Date): Date {
  if (s.kind === "hours") {
    const t = new Date(after);
    t.setMinutes(0, 0, 0);
    do t.setHours(t.getHours() + 1);
    while (t.getHours() % s.every !== 0);
    return t;
  }
  const [h, m] = hm(s.time);
  const d = new Date(after);
  d.setHours(h, m, 0, 0);
  if (d <= after) d.setDate(d.getDate() + 1);
  // At most a year and a bit of days to look through (monthly).
  for (let i = 0; i < 400 && !runOn(s, d); i++) d.setDate(d.getDate() + 1);
  d.setHours(h, m, 0, 0);
  return d;
}

/** The last run due at or before `now`, not before `since` (null: none in between). */
export function lastDue(s: Schedule, since: Date, now: Date): Date | null {
  let t = nextRun(s, new Date(since.getTime() - 1));
  if (t > now) return null;
  for (;;) {
    const n = nextRun(s, t);
    if (n > now) return t;
    t = n;
  }
}

const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;

/** "Weekdays at 08:00", "Mondays at 09:00", "Every 2 hours", "1st of the month at 08:00". */
export function describeSchedule(s: Schedule): string {
  switch (s.kind) {
    case "daily":
      return `Every day at ${s.time}`;
    case "weekdays":
      return `Weekdays at ${s.time}`;
    case "weekly":
      return `${DAYS[s.day]}s at ${s.time}`;
    case "monthly":
      return `${ordinal(s.date)} of the month at ${s.time}`;
    case "hours":
      return s.every === 1 ? "Every hour" : `Every ${s.every} hours`;
  }
}

/** "today at 08:00", "tomorrow at 08:00", "Mon 22 Dec at 08:00". */
export function describeWhen(at: Date, now = new Date()): string {
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const time = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
  const diff = Math.round((day(at) - day(now)) / 86_400_000);
  if (diff === 0) return `today at ${time}`;
  if (diff === 1) return `tomorrow at ${time}`;
  return `${at.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })} at ${time}`;
}
