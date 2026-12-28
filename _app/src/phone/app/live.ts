// What the phone's screens share: running chats, what waits for an answer, Percy, the automations,
// a PC that wants to join and each plan's usage. Read once, then kept fresh by the PC's events.
// A PC on an older Pigeon doesn't have all of it: what it can't say stays null, and its screens do without.
import { create } from "zustand";
import { unread } from "../../percy/messages";
import type { PercyState } from "../../percy/types";
import type { Pairing } from "../../shared/guide";
import type { PhoneNews } from "../../shared/phone-news";
import type { AutomationRun, Automation, ChatStatus, ConversationRow, PermissionRequest, PlanUsage } from "../../shared/types";
import { api } from "../../renderer/lib/api";
import { useStore } from "../../renderer/lib/store";
import { native } from "../native";
import { session } from "../state";

export interface Autos {
  automations: Automation[];
  runs: AutomationRun[];
  next: Record<string, string | null>;
  machine: string;
}
interface Live {
  status: Record<string, ChatStatus>;
  pending: PermissionRequest[];
  percy: PercyState | null;
  /** false: this PC's Pigeon has no Percy for a phone (it is older). */
  percyHere: boolean | null;
  autos: Autos | null;
  news: PhoneNews[] | null;
  pairing: Pairing | null;
  chatgpt: PlanUsage | null;
  google: PlanUsage | null;
  /** When the usage was last read. */
  usageAt: number;
}
export const useLive = create<Live>(() => ({ status: {}, pending: [], percy: null, percyHere: null, autos: null, news: null, pairing: null, chatgpt: null, google: null, usageAt: 0 }));
const set = useLive.setState;

/** A request of the phone's own (not in the window's api). */
export const ask = <T,>(channel: string, ...args: unknown[]): Promise<T> => {
  const s = session();
  return s ? (s.call(channel, args) as Promise<T>) : Promise.reject(new Error("Not connected to a PC yet"));
};

export const BUSY = ["starting", "thinking", "running-tool", "writing", "waiting-approval"];
export const isBusy = (s: ChatStatus | undefined) => !!s && BUSY.includes(s.state);

const loadUsage = () => {
  void api.codex.usage().then((chatgpt) => set({ chatgpt, usageAt: Date.now() }), () => {});
  void api.agy.usage().then((google) => set({ google, usageAt: Date.now() }), () => {});
  void api.chat.usage().then((u) => u && useStore.setState((s) => (!s.usage || u.at >= s.usage.at ? { usage: u } : {})), () => {});
};
const loadAutos = () => void api.automations.list().then((autos) => set({ autos }), () => {});
const loadNews = () => void ask<PhoneNews[]>("phone:news").then((news) => set({ news }), () => set({ news: null }));
const loadPercy = () => void api.percy.state().then((percy) => set({ percy, percyHere: true }), (e: Error) => /can't be used/.test(e.message) && set({ percy: null, percyHere: false }));
function loadAll() {
  void api.chat.pending().then((pending) => set({ pending }), () => {});
  loadPercy();
  loadAutos();
  loadNews();
  loadUsage();
  void api.server.list().then((servers) => useStore.setState({ servers }), () => {});
  void api.guide.pairing().then((pairing) => set({ pairing }), () => {});
}

let started = false;
export function startLive() {
  if (started) return;
  started = true;
  loadAll();
  api.on("chat-status", (st) => {
    if (!st.conversationId) return;
    set((l) => {
      const status = { ...l.status };
      if (isBusy(st)) status[st.conversationId] = st;
      else delete status[st.conversationId];
      return { status };
    });
  });
  api.on("chat-pending", (pending) => set({ pending }));
  api.on("percy", (percy) => set({ percy, percyHere: true }));
  api.on("automations-changed", loadAutos);
  api.on("servers", (servers) => useStore.setState({ servers }));
  api.on("pairing", (pairing) => set({ pairing }));
  api.on("codex-usage", (u) => u && set({ chatgpt: u, usageAt: Date.now() }));
  api.on("codex-account", loadUsage);
  api.on("agy-account", loadUsage);
  session()?.on("phone-news", (news) => set({ news: news as PhoneNews[] }));
  // Back after a gap, or another PC answers now: everything again (nothing running is known yet).
  window.addEventListener("app:resync-chat", () => (set({ status: {} }), loadAll()));
  let on = session()?.state.current ?? null;
  session()?.onState((s) => {
    if (s.current && s.current !== on) {
      on = s.current;
      set({ status: {}, percy: null, percyHere: null, autos: null, news: null });
      // (It's all read again once that PC is ready: app:resync-chat.)
    }
  });
  setInterval(() => document.visibilityState === "visible" && (loadUsage(), loadAutos()), 5 * 60_000);
}

export const percyUnread = (p: PercyState | null) => (p?.settings.on ? unread(p.messages) : []);
export const percyAsks = (p: PercyState | null) => (p?.settings.on ? Object.values(p.actions).filter((a) => a.state === "waiting").sort((a, b) => b.at - a.at) : []);

/** Finished chats: what the PC says; and chats another PC changed since you last looked. */
export function finished(news: PhoneNews[] | null, rows: ConversationRow[], status: Record<string, ChatStatus>): PhoneNews[] {
  const said = (news ?? []).filter((n) => !isBusy(status[n.chat]));
  const have = new Set(said.map((n) => n.chat));
  const recent = Date.now() - 3 * 86_400_000;
  const elsewhere = rows
    .filter((r) => r.updated && !r.live && !r.archived && !have.has(r.id) && !isBusy(status[r.id]) && !!r.lastAt && Date.parse(r.lastAt) > recent)
    .map((r): PhoneNews => ({ chat: r.id, kind: "finished", title: r.title, line: r.preview, at: Date.parse(r.lastAt!) }));
  return [...said, ...elsewhere].sort((a, b) => b.at - a.at);
}

/** Looked at: gone from "Needs you" here, and from the PC's list. */
export function seen(chats: string[]) {
  if (!chats.length) return;
  set((l) => ({ news: l.news ? l.news.filter((n) => !chats.includes(n.chat)) : l.news }));
  void native?.clear({ tags: chats.map((c) => `chat:${c}`) }).catch(() => {});
  void ask("phone:newsSeen", chats).catch(() => {});
  for (const id of chats) if (useStore.getState().list?.rows.find((r) => r.id === id)?.updated) void api.list.markSeen(id);
}

/** Is a chat at work: in this PC's Pigeon, or anywhere (its row says so). */
export const liveRow = (r: ConversationRow, status: Record<string, ChatStatus>) => isBusy(status[r.id]) || r.live || r.runningHere;
