// Made-up chats, PCs and a Percy for the phone preview (nobody's own).
import type { ConversationRow, ChatStatus, TranscriptItem, Settings } from "../../src/shared/types";
import type { PercyState } from "../../src/percy/types";

const now = Date.now();
export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;
export const iso = (ago: number) => new Date(now - ago).toISOString();
export const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const row = (n: number, title: string, ago: number, more: Partial<ConversationRow> = {}): ConversationRow => ({
  id: uid(n), title, preview: "", projectId: "p1", projectLabel: "Harbour site", folderLabel: null, lastAt: iso(ago), startedAt: iso(ago + HOUR), lastPc: "Home PC", pcs: ["Home PC"], prompts: 3, bytes: 5000,
  pinned: false, archived: false, tags: [], updated: false, live: false, runningHere: false, onThisPc: true, cwd: "C:\\Code\\harbour", model: "claude-opus-5-6", ...more,
});
export const rows: ConversationRow[] = [
  row(1, "Fix the login page", 1 * MIN, { runningHere: true, live: true }),
  row(2, "Plan the autumn launch", 12 * MIN, { preview: "The plan is ready: three weeks, with a week kept free.", updated: true, projectId: "p2", projectLabel: "Autumn launch" }),
  row(3, "Newsletter for October", 50 * MIN, { preview: "Draft two is in the folder.", model: "gpt-6-terra", lastPc: "Uni PC" }),
  row(4, "Boat photos for the homepage", 3 * HOUR, { preview: "All 24 photos are resized.", pinned: true }),
  row(5, "Compare hosting prices", 26 * HOUR, { preview: "The second one is a third cheaper." }),
  row(6, "Rename the brochure files", 27 * HOUR, { preview: "Done: 41 files." }),
  row(7, "Weekly report", 30 * HOUR, { preview: "Report sent to the folder." }),
  row(8, "Tidy up the footer", 3 * DAY, { preview: "The footer has two columns now." }),
  row(9, "Why is the build slow?", 4 * DAY, { preview: "It compiled the same thing twice." }),
  row(10, "Translate the menu into Turkish", 5 * DAY, { preview: "All 60 dishes are translated." }),
];
export const ask1 = { requestId: "r1", conversationId: uid(1), toolName: "Bash", title: "Run a command", context: "Bash · in harbour · Home PC", body: "git push origin login-fix", consequence: null, destructive: false, allowAlways: true, createdAt: iso(MIN) };
export const ask2 = {
  requestId: "r2", conversationId: uid(3), toolName: "AskUserQuestion", title: "A question", context: "", body: null, consequence: null, destructive: false, allowAlways: false, createdAt: iso(4 * MIN),
  questions: [{ question: "Who should the newsletter go to?", header: "Readers", multiSelect: false, options: [{ label: "Everyone", description: "All 1,240 readers", preview: null }, { label: "Customers only", description: "The 310 who bought something", preview: null }] }],
};
export const status = (over: Partial<ChatStatus> = {}): ChatStatus => ({ conversationId: uid(1), state: "running-tool", activity: "Editing login.tsx", doing: "write", model: "claude-opus-5-6", permissionMode: "acceptEdits", contextPercent: 34, queued: [], error: null, permission: null, streamingText: "", turnTokens: 2300, agents: [], goal: null, ...over });
export const workflow = {
  id: "w1", description: "Check every page", type: "workflow", status: "running" as const, line: "Page 7 of 12", steps: 20, startedAt: now - 192_000, endedAt: null, canStop: true,
  workflow: {
    about: "Opens each page, checks its links and pictures, and fixes what it finds.",
    phases: [{ index: 0, title: "Read the pages" }, { index: 1, title: "Check and fix" }],
    agents: [
      { index: 0, id: "a0", label: "List the pages", phase: 0, model: "claude-haiku-5-5", status: "finished" as const, line: null, steps: 4, startedAt: now - 190_000, endedAt: now - 160_000 },
      { index: 1, id: "a1", label: "Home page", phase: 1, model: "claude-sonnet-5-6", status: "finished" as const, line: null, steps: 9, startedAt: now - 160_000, endedAt: now - 60_000 },
      { index: 2, id: "a2", label: "Prices page", phase: 1, model: "claude-sonnet-5-6", status: "running" as const, line: "Reading prices.tsx", steps: 5, startedAt: now - 58_000, endedAt: null },
      { index: 3, id: null, label: "Contact page", phase: 1, model: "claude-sonnet-5-6", status: "waiting" as const, line: null, steps: 0, startedAt: null, endedAt: null },
    ],
  },
};
const call = (id: string, name: string, kind: any, label: string, more = {}) => ({ id, name, kind, label, detail: null, resultPreview: null, isError: false, ...more });
export const items: TranscriptItem[] = [
  { kind: "day", seq: 1, date: iso(0).slice(0, 10) },
  { kind: "user", seq: 2, uuid: "u1", ts: iso(20 * MIN), text: "The login page jumps when you type a wrong password. Can you fix it?", images: [], pc: "Home PC" },
  { kind: "tools", seq: 3, uuid: "t1", ts: iso(19 * MIN), summary: "Read 3 files", icons: ["read"], calls: [call("c1", "Read", "read", "login.tsx"), call("c2", "Read", "read", "form.css"), call("c3", "Read", "read", "error.tsx")] as any, diffs: [] },
  { kind: "text", seq: 4, uuid: "x1", ts: iso(18 * MIN), markdown: "The error message only takes room once it appears, so everything under it moves down.\n\nTwo ways to fix it:\n\n- **Keep the room free** all the time\n- Show the message **over** the button\n\n```css\n.error {\n  min-height: 20px;\n  transition: opacity 120ms ease-out;\n}\n```\n\nI would do the first: it is one line in `form.css`." },
  { kind: "meta", seq: 5, ts: iso(18 * MIN), model: "claude-opus-5-6", pc: "Home PC", durationMs: 42_000 },
  { kind: "user", seq: 6, uuid: "u2", ts: iso(2 * MIN), text: "Yes, the first one", images: [], pc: "Phone" },
];
const usage = (session: number, week: number, plan: string) => ({ at: now, plan, meters: [{ key: "session", label: "Current session", percent: session, resetsAt: new Date(now + 2.2 * HOUR).toISOString() }, { key: "week", label: "Weekly", percent: week, resetsAt: new Date(now + 3.3 * DAY).toISOString() }] });
export const claudeUsage = usage(38, 62, "Max");
export const codexUsage = usage(12, 74, "Plus");
export const agyUsage = { at: now, plan: "Pro", meters: [{ key: "week", label: "Weekly", percent: 21, resetsAt: new Date(now + 5 * DAY).toISOString() }] };

export const words = {
  startedAt: now - 44 * MIN,
  seconds: 252,
  lines: [
    { who: "percy", text: "Hey! There you are. What’s up?", start: 600, end: 3000 },
    { who: "you", text: "Hi Percy. Did the newsletter go out?", start: 4000, end: 6500 },
    { who: "percy", text: "Hang on, let me look.", start: 7000, end: 8200 },
    { who: "percy", text: "Not yet. It stopped at two last night because ChatGPT ran out of room, and it carries on at eleven.", start: 14_000, end: 21_000 },
    { who: "you", text: "Okay, thanks. Tell me when it’s done?", start: 22_000, end: 25_000 },
    { who: "percy", text: "Course I will.", start: 25_400, end: 26_500 },
  ],
};
export const percy: PercyState = {
  settings: { on: true, model: null, cap: 1_000_000, most: 8, appsOff: [], plans: {} },
  bounds: { level: "small", apps: { Gmail: "look" } },
  orders: [{ id: "o1", at: now - 5 * DAY, text: "Never write to customers without asking me" }],
  away: null,
  messages: [
    { id: "m0", at: now - 26 * HOUR, kind: "you", text: "Keep an eye on the ferry prices for me", read: true },
    { id: "m1", at: now - 26 * HOUR + 40_000, kind: "answer", text: "Will do. I'll look every morning and tell you if they move by more than a tenth.", read: true },
    { id: "m2", at: now - 70 * MIN, kind: "said", text: "Morning. The newsletter chat stopped at 02:14 when ChatGPT ran out of room. It has room again from 11:00, so I'll carry it on then.", read: true },
    { id: "m3", at: now - 40 * MIN, kind: "you", text: "Good. Can you tell Anna the photos are ready?", read: true },
    { id: "m5", at: now - 39.5 * MIN, kind: "call", text: "", read: true, call: { startedAt: now - 44 * MIN, seconds: 252, lines: [], words: true } },
    { id: "m4", at: now - 39 * MIN, kind: "ask", text: "Here is what I'd send.", action: "a1", read: false },
  ],
  actions: { a1: { id: "a1", at: now - 39 * MIN, kind: "app", title: "Send an email with Gmail", what: "Tells Anna the photos are ready", why: "You asked", details: "To: anna@example.com\nSubject: The photos are ready\n\nHi Anna, all 24 photos are resized and in the shared folder.", args: {}, state: "waiting" } },
  jobs: [{ id: "j1", kind: "resume", title: "Newsletter for October", chat: uid(3), pc: "Home PC", model: "gpt-6-terra", company: "OpenAI", mode: "auto", cwd: "C:\\Code", order: 0, at: now + 2 * HOUR, checkAt: now + 2 * HOUR, createdAt: now - 5 * HOUR, state: "waiting", tries: 0 }],
  log: [
    { id: "l1", at: now - 70 * MIN, pc: "Home PC", what: "Named a chat “Compare hosting prices”", why: "It was called “hi”", chat: uid(5), by: "alone", outcome: "ok", undo: { kind: "rename", chat: uid(5), value: "hi" } },
    { id: "l2", at: now - 5 * HOUR, pc: "Home PC", what: "Planned to carry on “Newsletter for October”", why: "ChatGPT is at its limit until 11:00", chat: uid(3), by: "alone", outcome: "ok" },
    { id: "l3", at: now - 28 * HOUR, pc: "Home PC", what: "Looked at the ferry prices", why: "You asked for it", by: "you", outcome: "ok" },
  ],
  note: [
    { id: "n1", section: "work", text: "Runs a small boat charter company with Anna", at: now - 6 * DAY, from: "You said" },
    { id: "n2", section: "matters", text: "The autumn launch on 1 October", at: now - 2 * DAY, chat: uid(2) },
    { id: "n3", section: "people", text: "Anna takes the photos", at: now - DAY, from: "He noticed" },
  ],
  eyes: [
    { id: "e1", at: now - 26 * HOUR, what: "Ferry prices", why: "You want to book before they go up", how: "On the web", every: 1440, nextAt: now + 14 * HOUR, lastAt: now - 9 * HOUR, found: "Unchanged: €48", state: "on" },
    { id: "e2", at: now - 3 * DAY, what: "The autumn launch", why: "It has a date", how: "Your chats", every: 240, nextAt: now + HOUR, lastAt: now - 3 * HOUR, found: "Two tasks left", state: "on" },
  ],
  chats: { [uid(2)]: "Plan the autumn launch", [uid(3)]: "Newsletter for October", [uid(5)]: "Compare hosting prices" },
  used: { today: 212_000, days: [] },
  calls: { key: true, seconds: 2520 }, call: null, ringing: null,
  busy: null, watch: { here: true, pc: "Home PC" }, watching: 3, fixing: null, snoozedUntil: null, shared: false, phone: { step: "none" }, telegram: false, awake: true,
};
export const settings = { theme: "system", defaultModel: "claude-opus-5-6", defaultPermissionMode: "acceptEdits", switchOnLimit: false, carryOnAtReset: true, sortNewChats: true, switchHandover: "ask", folders: {}, projects: [], projectNames: {}, welcomed: true, agentsStartModels: true, goalTokenBudget: 0 } as unknown as Settings;

const app = (id: string, title: string, state = "on", accounts = 1) => ({
  id, title, logo: null, detail: accounts > 1 ? `${accounts} accounts` : "Connected", state, off: [], more: true, mine: true,
  accounts: Array.from({ length: accounts }, (_, i) => ({ name: `${id}${i || ""}`, label: accounts > 1 ? ["Shop", "Blog"][i] : title, detail: "Connected", state, mine: true })),
});
export const connected = [app("figma", "Figma"), app("gmail", "Gmail"), app("google-calendar", "Google Calendar", "sign-in"), app("linear", "Linear"), app("notion", "Notion"), app("supabase", "Supabase", "on", 2)];
const pop = (id: string, title: string, about: string) => ({ id, title, about, logo: null, by: "app", from: null, keys: [] });
export const popular = [pop("slack", "Slack", "Read channels and write messages"), pop("github", "GitHub", "Your code and pull requests"), pop("sentry", "Sentry", "Errors in your apps"), pop("stripe", "Stripe", "Payments and customers")];
