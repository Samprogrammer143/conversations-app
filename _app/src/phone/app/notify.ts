// What this phone wants to be told about, and telling its PCs: they decide what is sent, as only
// they know whether you've read it there already.
import { create } from "zustand";
import { useEffect } from "react";
import { DEFAULT_WANTS, type PhoneWants, type WantKey } from "../../shared/phone-news";
import { tellRang } from "../call";
import { native } from "../native";
import { session } from "../state";

export const NOTIFY: [WantKey, string][] = [
  ["finished", "A chat finishes"],
  ["question", "A chat asks a question"],
  ["approval", "A command needs approval"],
  ["joining", "A new PC wants to join"],
  ["percy", "Percy writes to you"],
];
const KEY = "conversations.phone.notify";
function saved(): PhoneWants {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<PhoneWants>;
    return Object.fromEntries(Object.entries(DEFAULT_WANTS).map(([k, d]) => [k, typeof v[k as WantKey] === "boolean" ? v[k as WantKey] : d])) as unknown as PhoneWants;
  } catch {
    return DEFAULT_WANTS;
  }
}
interface State {
  prefs: PhoneWants;
  /** null: no notifications here at all (a browser). */
  allowed: boolean | null;
  asked: boolean;
  /** His calls may light up a dark phone. */
  fullScreen: boolean;
}
const useState_ = create<State>(() => ({ prefs: saved(), allowed: null, asked: false, fullScreen: true }));

let token: string | null = null;
let key: string | null = null;
let widget = false;
/** Android has said what's allowed here: before that there is nothing to tell. */
let known = false;
/** Every PC that's on hears where to push to, and what (each keeps it for when this app is closed). */
export function tellPcs() {
  const s = session();
  if (!s || !native || !known) return;
  const { prefs, allowed } = useState_.getState();
  const body = { wants: allowed ? prefs : null, key, widget, rings: true, ...(token ? { token } : {}) };
  for (const p of s.state.pcs) if (p.online && p.allowed) void s.pcCall(p.device, "notify", body).catch(() => {});
}
async function look() {
  if (!native) return;
  const n = await native.notifyState().catch(() => null);
  if (!n) return;
  // (Google is slow to answer now and then: the address from before still holds.)
  token = n.token ?? token;
  widget = n.widget;
  key ??= (await native.pushKey().catch(() => null))?.key ?? null;
  known = true;
  useState_.setState({ allowed: n.allowed, asked: n.asked, fullScreen: n.fullScreen !== false });
  tellPcs();
}
let started = false;
export function startNotify() {
  if (started || !native) return;
  started = true;
  void look();
  const s = session();
  if (s) s.beforeForget = () => native!.forget();
  if (s) s.onPush = (from, m) => void native!.take({ message: JSON.stringify(m.k === "show" ? { ...m, news: { ...m.news, device: from } } : m) }).catch(() => {});
  void native.addListener("rang", (r) => tellRang(r.device, r.ring, r.what));
  void native.addListener("token", (t) => {
    token = t.token;
    tellPcs();
  });
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && void look());
  let on = "";
  let here = "";
  const hereNow = (d: string | null) => d && d !== here && void native!.here({ device: (here = d) }).catch(() => {});
  hereNow(s?.state.current ?? null);
  session()?.onState((s) => {
    hereNow(s.current);
    const now = s.pcs.filter((p) => p.online && p.allowed).map((p) => p.device).join();
    if (now !== on) {
      on = now;
      setTimeout(tellPcs, 800);
    }
  });
}

/** Android asks once; after a no, only its own settings can turn them on. */
export async function allow() {
  if (!native) return;
  const n = await native.notifyState();
  if (n.asked && !n.allowed) await native.openNotifySettings();
  else await native.askNotify();
  await look();
}
export function useNotify() {
  const s = useState_();
  useEffect(() => void look(), []);
  return {
    ...s,
    allow,
    set: (k: WantKey, on: boolean) => {
      const prefs = { ...useState_.getState().prefs, [k]: on };
      localStorage.setItem(KEY, JSON.stringify(prefs));
      useState_.setState({ prefs });
      tellPcs();
    },
  };
}
