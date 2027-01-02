// The phone app with a made-up PC behind it, to look at every screen without one (not shipped).
//   npx vite -c test/phone-preview/vite.config.ts   then http://127.0.0.1:5311/test/phone-preview/?home (see SCREENS)
//   node test/phone-preview/shots.mjs <dir>         photographs them all
import { createRoot } from "react-dom/client";
import "../../src/renderer/styles/tokens.css";
import "../../src/renderer/styles/base.css";
import "../../src/renderer/styles/layout.css";
import "../../src/renderer/styles/detail.css";
import "../../src/renderer/styles/overlays.css";
import "../../src/renderer/styles/percy.css";
import "../../src/renderer/styles/setup.css";
import "../../src/phone/app/setup.css";
import "../../src/phone/app/app.css";
import "../../src/phone/app/chat.css";
import { makeApi } from "../../src/shared/make-api";
import { setSession } from "../../src/phone/state";
import * as d from "./data";

const on = new URLSearchParams(location.search);
const has = (k: string) => on.has(k);
const heard = new Map<string, Set<(p: unknown) => void>>();
const tell = (event: string, p: unknown) => heard.get(event)?.forEach((cb) => cb(p));

const chat = () => d.rows.find((r) => r.id === d.uid(1))!;
const statusNow = () =>
  d.status({
    ...(has("workflow") ? { agents: [d.workflow] as any } : {}),
    ...(has("failed") ? { state: "idle", activity: null, agents: [{ ...d.workflow, status: "failed", endedAt: Date.now() - 5000, line: "Two pages couldn't be read" }] as any } : {}),
    ...(has("idle") || has("bypass") ? { state: "idle", activity: null } : {}),
    ...(has("bypass") ? { permissionMode: "bypassPermissions" } : {}),
    ...(has("allow") ? { state: "waiting-approval", permission: d.ask1 } : {}),
    ...(has("question") ? { state: "waiting-approval", permission: { ...d.ask2, conversationId: d.uid(1) } } : {}),
    ...(has("limit") ? { state: "error", activity: null, error: { title: "Claude's limit is reached", body: "It has room again at 14:00.", kind: "limit" } } : {}),
  });
const projects = [
  { id: "p1", label: "Harbour site", kind: "repo", count: 7, folder: "C:\\Code\\harbour", added: true, where: "Code\\harbour", path: "C:\\Code\\harbour" },
  { id: "p2", label: "Autumn launch", kind: "folder", count: 2, folder: "C:\\Code\\launch", added: true, where: "Code\\launch", path: "C:\\Code\\launch" },
  ...(has("away") ? [{ id: "p3", label: "Field notes", kind: "repo", count: 1, folder: null, added: false, where: "Not on Home PC", path: null, away: true, canDownload: true }] : []),
];
const pcs = [
  { name: "Home PC", isThisPc: true, lastSeenAt: d.iso(0), engine: 9, app: "0.5.100", claudeCode: "2.1", status: "current", color: "blue", glyph: "monitor" },
  { name: "Uni PC", isThisPc: false, lastSeenAt: d.iso(d.DAY), engine: 9, app: "0.5.100", claudeCode: "2.1", status: "current", color: "orange", glyph: "laptop" },
];
const me = { id: "u1", name: "Alex", color: "blue", me: true, pcs: ["Home PC", "Uni PC"], count: 8 };
const anna = { id: "u2", name: "Anna", color: "orange", me: false, pcs: ["Anna's MacBook"], count: 2 };
const team = { on: has("team"), active: has("team"), me: has("team") ? me : null, people: has("team") ? [me, anna] : [], repoUrl: "https://github.com/example/chats", supported: true, fresh: false };
const autos = {
  machine: "Home PC",
  automations: has("none")
    ? []
    : [
        { id: "a1", name: "Weekly report", prompt: "Write the report for last week and put it in the folder.", schedule: { kind: "weekly", day: 1, time: "08:00" }, model: "claude-opus-5-6", projectId: "p1", folder: null, ownCopy: false, switchOnLimit: true, permissionMode: "acceptEdits", tellMe: "needs", paused: false, machine: "Home PC", createdAt: d.iso(30 * d.DAY), lastAt: d.iso(30 * d.HOUR) },
        { id: "a2", name: "Check the links", prompt: "Open every page and check its links.", schedule: { kind: "weekdays", time: "18:00" }, model: "claude-sonnet-5-6", projectId: "p1", folder: null, ownCopy: false, switchOnLimit: false, permissionMode: "auto", tellMe: "always", paused: true, machine: "Uni PC", away: true, createdAt: d.iso(9 * d.DAY), lastAt: null },
      ],
  runs: [
    { id: "x1", automationId: "a1", at: d.iso(has("autorun") ? 130_000 : 30 * d.HOUR), endedAt: has("autorun") ? null : d.iso(30 * d.HOUR - 200_000), conversationId: has("autorun") ? d.uid(1) : d.uid(7), state: has("autorun") ? "running" : "done", summary: has("autorun") ? null : "Report sent to the folder", files: 1, durationMs: 200_000, switchedTo: null, reviewed: false },
    { id: "x2", automationId: "a1", at: d.iso(8 * d.DAY), endedAt: d.iso(8 * d.DAY), conversationId: d.uid(6), state: "skipped", summary: "Skipped: Home PC was off", files: null, durationMs: null, switchedTo: null, reviewed: true },
  ],
  next: { a1: new Date(Date.now() + 5 * d.DAY).toISOString(), a2: null },
};
const model = (value: string, label: string, hint: string, company: string) => ({ value, label, hint, current: false, company, efforts: ["low", "medium", "high", "xhigh"] });
const answers: Record<string, (...a: any[]) => unknown> = {
  "app:info": () => ({ version: "0.5.100", machine: "Home PC", platform: "win32", claude: { found: true, version: "2.1", path: "", signedIn: true, defaultModel: "claude-opus-5-6" }, syncSetUp: true, repo: "example/chats", firstRun: false, windowsTerminal: true }),
  "settings:get": () => d.settings,
  "settings:set": (p) => Object.assign(d.settings, p),
  "list:sidebar": () => ({ total: 10, pinned: 1, archived: 2, projects, otherFolders: { count: 0, ids: [] }, devices: pcs, tags: [{ id: "t1", name: "Clients", color: "blue", count: 2 }, { id: "t2", name: "Later", color: "orange", count: 1 }], pcCount: 2, ...(has("team") ? { people: [me, anna] } : {}) }),
  "list:conversations": () => ({ rows: has("empty") ? [] : d.rows.map((r, i) => ({ ...r, ...(has("idle") ? { live: false, runningHere: false } : {}), ...(has("team") ? { starter: i % 4 === 1 ? anna : me } : {}) })), counts: { all: 10, updated: 1, live: 1 } }),
  "list:detail": (id) => { const r = d.rows.find((x) => x.id === id) ?? chat(); return { row: r, subtitle: "Home PC · Harbour site", totalItems: d.items.length, partial: false, bytes: 5000, folder: r.cwd, canContinue: true, alsoOpenOn: null, contextPercent: 34 }; },
  "list:items": () => ({ items: d.items, firstSeq: 0, total: d.items.length }),
  "list:search": (q) => ({ query: q, hits: d.rows.slice(1, 4).map((r) => ({ id: r.id, title: r.title, projectLabel: r.projectLabel, lastPc: r.lastPc, lastAt: r.lastAt, snippet: "the \u0001launch\u0002 is in three weeks", field: "reply" })), suggestion: null, searchedConversations: 10, pcCount: 2, tookMs: 12 }),
  "sync:status": () => ({ phase: "idle", noNetwork: false, machine: "Home PC", headline: "2 PCs up to date", detail: "", lastSyncAt: d.iso(0), nextCheckInMs: null, pendingUploads: 0, failingSince: null, lastError: null, repoSizeBytes: 1, repoWebUrl: null, uploadQuietSeconds: 60, cloudSyncedClaudeDir: null, devices: pcs, recent: [], paused: false }),
  "composer:load": () => ({ drafts: {}, prefs: has("bypass") ? { [d.uid(1)]: { mode: "bypassPermissions" } } : {} }),
  "chat:models": () => [model("claude-fable-5-2", "Fable 5.2", "The strongest", "Anthropic"), model("claude-opus-5-6", "Opus 5.6", "For hard work", "Anthropic"), model("claude-sonnet-5-6", "Sonnet 5.6", "Quick and good", "Anthropic"), model("gpt-6-terra", "GPT-6 Terra", "", "OpenAI"), model("gemini-3-pro", "Gemini 3 Pro", "", "Google")],
  "chat:status": (id) => (id === d.uid(1) && !has("idle") ? statusNow() : id === d.uid(1) ? statusNow() : null),
  "chat:pending": () => (has("nothing") || has("idle") ? [] : [d.ask1, d.ask2]),
  "chat:usage": () => (has("nousage") ? null : d.claudeUsage),
  "codex:usage": () => (has("nousage") ? null : d.codexUsage),
  "agy:usage": () => (has("nousage") ? null : d.agyUsage),
  "codex:account": () => ({ installed: true, version: "1", path: "", signedIn: true, email: "alex@example.com", plan: "plus" }),
  "agy:account": () => ({ installed: true, version: "1", signedIn: true, email: "alex@example.com" }),
  "chat:resumes": () => [],
  "chat:commands": () => [{ name: "compact", description: "Make the chat shorter, keeping what matters" }, { name: "review", description: "Look over the changes" }, { name: "mcp", description: "The servers this chat uses" }],
  "chat:bypassBlocked": () => null,
  "chat:mcp": () => ({ ok: true, live: true, servers: [{ name: "Figma", status: "connected", scope: "user", toolCount: 12, error: null, transport: "http", tools: [] }, { name: "Calendar", status: "needs-auth", scope: "claudeai", toolCount: 0, error: null, transport: "claudeai-proxy", tools: [] }] }),
  "chat:agent": () => ({ brief: "Check the prices page: its links and pictures.", steps: [{ id: "s1", kind: "read", verb: "Read", verbNow: "Reading", what: "prices.tsx", pending: false, error: false, seconds: 2 }], total: 1, report: null }),
  "workspace:list": () => ({ current: "w1", workspaces: [{ id: "w1", name: "Harbour", remote: null, setUp: true, signedIn: true, disconnected: false }] }),
  "workspace:team": () => team,
  "auto:list": () => autos,
  "percy:state": () => (has("percyoff") ? { ...d.percy, settings: { ...d.percy.settings, on: false } } : has("offers") ? { ...d.percy, actions: {}, messages: [{ id: "o1", at: Date.now() - 60_000, kind: "you", text: "What’s on my launch list in Notion?", read: true }, { id: "o2", at: Date.now() - 30_000, kind: "answer", text: "I can’t see your Notion yet. Connect it and I’ll look.", read: true, offers: [{ id: "coda", title: "Coda", about: "Read and write your docs" }] }] } : has("nothing") ? { ...d.percy, messages: d.percy.messages.slice(0, 4), actions: {} } : { ...d.percy, ...(has("nokey") ? { calls: { key: false, seconds: 0 } } : {}), ...(on.get("call") === "looking" ? { call: { id: "c1", at: Date.now(), thinking: true } } : {}) }),
  "percy:callWords": () => d.words,
  "percy:plans": () => [{ company: "Anthropic", signedIn: true, name: "Max", kind: "paid", corrected: false, left: 38, meters: [], resetsAt: null, at: Date.now() }],
  "percy:apps": () => [{ name: "Gmail", from: "account", state: "on" }, { name: "Calendar", from: "account", state: "sign-in" }, { name: "Figma", from: "server", state: "on" }],
  "percy:browser": () => null,
  "connections:list": () => (has("none") ? [] : d.connected),
  "connections:asks": () => (has("appask") ? [{ chat: d.uid(1), app: { id: "notion", title: "Notion", about: "" } }] : []),
  "connections:notNow": () => null,
  "connections:suggestions": () => ({ popular: d.popular, count: 15000 }),
  "connections:search": () => ({ found: [d.popular[0], { id: "r:x", title: "Notes for teams", about: "", logo: null, by: "community", from: "toolmaker.example", keys: [{ name: "Authorization", label: "API key" }] }], offline: false }),
  "connections:logo": () => null,
  "connections:connect": (id) => ({ ok: true, name: id, waiting: true }),
  "connections:signIn": (n) => ({ ok: true, name: n, waiting: true }),
  "connections:setModel": () => null,
  "connections:remove": () => true,
  "connections:tools": () => [{ name: "list_issues", about: "Your issues, newest first", reads: true }, { name: "create_issue", about: "Makes a new issue", reads: false }],
  "guide:accounts": () => ["chatgpt", "claude", "gemini"].map((id) => ({ id, checked: true, installed: true, version: "1", state: id === "gemini" ? "out" : "in", email: id === "gemini" ? null : "alex@example.com", busy: null, page: null, error: null })),
  "phone:news": () => (has("nothing") ? [] : [{ chat: d.uid(2), kind: "finished", title: "Plan the autumn launch", line: "The plan is ready: three weeks, with a week kept free.", at: Date.now() - 12 * d.MIN }, { chat: d.uid(7), kind: "stopped", title: "Weekly report", line: "It stopped: the folder wasn't there.", at: Date.now() - 50 * d.MIN }]),
  "guide:pairing": () => (has("join") || has("words") ? { state: "ready", otherPc: null, thisPc: "Home PC", waiting: 0, joined: true, othersHave: true, pcs: [], recovery: null, offline: false, at: null, requests: [{ pcId: "x", name: "Studio PC", answeredElsewhere: false, answered: has("words"), code: has("words") ? "maple river candle orbit" : null, person: null }] } : null),
  "follow:count": () => 42,
  "percy:checkApps": () => answers["percy:apps"](),
  "follow:view": () => ({ state: "ready", problem: null, lost: null, projects: has("notthere") ? [{ id: "p1", label: "Harbour site", folder: null, state: has("getting") ? "coming" : "away", progress: { left: 90 } }] : [], safe: true, otherPc: "Uni PC", canSaveNew: true, keyFiles: null }),
  "server:list": () => [{ id: "s1", name: "Build server", address: "alex@203.0.113.10", auth: "key", state: "on", lostAt: null, needs: null, err: null, os: "Ubuntu 24.04", user: "alex", home: "/home/alex", tools: { claude: true, codex: true, agy: false }, setup: { step: null, failed: {}, signedIn: { claude: { in: true, who: null } } }, folders: [{ projectId: "p9", dir: "", path: "/home/alex/api", shown: "~/api", name: "api" }] }],
  "browser:state": () => ({ tabs: [], shown: false }),
  "copy:get": () => null,
  "copy:can": () => ({ ok: true }),
};
const unknown = new Set<string>();
const session = {
  ws: { name: "Harbour", url: "", room: "demo", pcs: [] },
  me: { deviceId: "phone", publicKey: "k" },
  state: { link: "open", pairing: "allowed", code: "", current: has("offline") ? null : "home", error: null, pcs: [{ device: "home", name: "Home PC", online: !has("offline"), allowed: true }, { device: "uni", name: "Uni PC", online: has("two"), allowed: true }] },
  ready: () => !has("offline"),
  whenReady: async () => undefined,
  callOn: async () => undefined,
  usePc() {},
  nudge() {},
  rehello() {},
  onCatchUp() {},
  onState: () => () => {},
  on(event: string, cb: (p: unknown) => void) {
    if (!heard.has(event)) heard.set(event, new Set());
    heard.get(event)!.add(cb);
    return () => heard.get(event)!.delete(cb);
  },
  async call(channel: string, args: unknown[]) {
    if (has("old") && /^(percy|auto|guide|phone|server|connections):/.test(channel)) throw new Error(`"${channel}" can't be used from a phone`);
    if (channel in answers) return structuredClone(answers[channel](...args));
    if (!unknown.has(channel)) console.log("not answered:", channel), unknown.add(channel);
    return null;
  },
  async pcCall(_: string, op: string) {
    return op === "status" ? { keepAwake: true, onBattery: false, running: ["Fix the login page"] } : { ok: true };
  },
};
window.conversations = makeApi({ invoke: (c, ...a) => (c === "app:copyText" ? Promise.resolve() : session.call(c, a)), send() {}, on: session.on, windowKind: "main", platform: "android" });
document.body.dataset.window = "main";
document.body.dataset.platform = "android";
if (!has("hint")) localStorage.setItem("conversations.phone.swiped", "1");
else localStorage.removeItem("conversations.phone.swiped");
localStorage.setItem("conversations.phone.wsname.demo", "Harbour");
setSession(session as any);

await import("../../src/phone/app/slots");
const { useCall } = await import("../../src/phone/call");
const [{ PhoneApp }, { useNav }, { openChat }, { useStore }] = await Promise.all([import("../../src/phone/app/PhoneApp"), import("../../src/phone/app/nav"), import("../../src/phone/app/open"), import("../../src/renderer/lib/store")]);
if (has("setup")) {
  const { Setup } = await import("../../src/phone/Setup");
  const w = { name: "Harbour", repo: "example/chats", url: "", room: "demo", pcs: [{}, {}] } as any;
  const at = on.get("setup");
  if (at !== "sign-in") localStorage.setItem("conversations.phone.workspace", JSON.stringify(w));
  else localStorage.removeItem("conversations.phone.workspace");
  createRoot(document.getElementById("root")!).render(<Setup workspace={at === "sign-in" ? null : w} state={at === "sign-in" ? null : ({ ...session.state, pairing: at, code: "482913" } as any)} onWorkspace={() => {}} />);
} else createRoot(document.getElementById("root")!).render(<PhoneApp />);
Object.assign(window, { nav: useNav, store: useStore, openChat, tell, d });
setTimeout(() => !has("idle") && tell("chat-status", statusNow()), 300);
setTimeout(() => {
  const n = useNav.getState();
  if (has("chat")) openChat(d.uid(1));
  if (on.get("tab")) n.goTab(on.get("tab") as any);
  if (has("drawer")) n.setDrawer(true);
  if (on.get("page")) n.push({ k: on.get("page"), id: on.get("id") ?? "", project: "p1", title: "Harbour site" } as any);
  if (on.get("sheet")) n.open({ k: on.get("sheet"), chat: d.uid(1) } as any);
  if (has("called")) localStorage.setItem("conversations.phone.called", "1");
  else localStorage.removeItem("conversations.phone.called");
  const c = on.get("call");
  if (c) useCall.setState({ phase: c === "calling" ? "calling" : "on", since: Date.now() - 134_000, muted: c === "muted", speaker: c === "muted", open: c !== "bar" });
  setTimeout(() => document.body.classList.add("shown"), 700);
}, 500);
