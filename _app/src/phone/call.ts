// A call with Percy, from the phone: the microphone and his voice go straight between here and OpenAI.
// The PC sets it up (the key is there) and does his thinking. It outlives the screens: you can go on
// using the app, or another one, while you talk.
import { create } from "zustand";
import { api } from "../renderer/lib/api";
import { useStore } from "../renderer/lib/store";
import { Named } from "./named";
import { native } from "./native";
import { session } from "./state";

interface CallState {
  phase: "off" | "calling" | "on";
  /** When he picked up. */
  since: number;
  muted: boolean;
  speaker: boolean;
  /** You are on a real phone call meanwhile: he hears nothing and is quiet. */
  held: boolean;
  /** He called you. */
  his: boolean;
  /** Picked up with the phone locked: nothing but the call shows. */
  locked: boolean;
  /** The call's own screen is up (otherwise a bar says that it goes on). */
  open: boolean;
}
const OFF: CallState = { phase: "off", since: 0, muted: false, speaker: false, held: false, his: false, locked: false, open: false };
export const useCall = create<CallState>(() => OFF);
const set = useCall.setState;

interface Going {
  /** The PC that set it up, and the call's id there. */
  pc: string;
  id: string | null;
  /** He called: his ring's id. */
  ring: string | null;
  mic: MediaStream | null;
  peer: RTCPeerConnection | null;
  events: RTCDataChannel | null;
  sound: HTMLAudioElement;
  ears: AudioContext | null;
  loud: (() => number) | null;
  watch: number;
  named: Named;
}
let now: Going | null = null;

/** How loud he is right now, 0 to 1. */
export const loudness = () => now?.loud?.() ?? 0;

const FAILED = "The call didn’t go through";
const say = (text: string) => useStore.getState().toast({ text, icon: "alert" });
/** Without a word from the network for this long, the line is dead. */
const LOST_MS = 12_000;
const GATHER_MS = 4_000;
/** The app has just started, maybe: the PC that calls has this long to be there. */
const REACH_MS = 25_000;

class Known extends Error {}

/** The PC that calls is the one the app works through from here on. */
async function reach(pc: string): Promise<void> {
  const s = session()!;
  for (const end = Date.now() + REACH_MS; ; await new Promise((r) => setTimeout(r, 200))) {
    const p = s.state.pcs.find((x) => x.device === pc);
    if (p?.online && p.allowed) {
      if (s.state.current !== pc) s.usePc(pc);
      return s.whenReady(10_000);
    }
    if (Date.now() > end) throw new Error("not there");
  }
}

/** You call him; or, with his `ring`, you pick up. */
export async function call(his?: { ring: string; device?: string; locked?: boolean }): Promise<void> {
  const s = session();
  const pc = his?.device ?? s?.state.current;
  if (now || !s || !pc) return shown();
  const me: Going = (now = { pc, id: null, ring: his?.ring ?? null, mic: null, peer: null, events: null, sound: new Audio(), ears: null, loud: null, watch: 0, named: new Named() });
  const mine = () => now === me;
  set({ ...OFF, phase: "calling", open: true, his: !!his, locked: !!his?.locked });
  if (his?.locked) document.body.classList.add("locked");
  shown();
  const near = his ? reach(pc) : null;
  near?.catch(() => {});
  try {
    const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).catch((e: Error) => {
      throw new Known(e.name === "NotAllowedError" ? "Pigeon may not use the microphone. You can allow it in your phone’s settings." : "The microphone can’t be used right now.");
    });
    if (!mine()) return stop(mic);
    me.mic = mic;
    mute(useCall.getState().muted);
    // (Android keeps an app's microphone on behind another app only while it says so in a notification.)
    await native?.callStart({ answers: !!his }).catch(() => {});
    if (!mine()) return void native?.callStop().catch(() => {});
    void native?.callSpeaker({ on: useCall.getState().speaker }).catch(() => {});
    const peer = (me.peer = new RTCPeerConnection());
    peer.ontrack = (e) => {
      if (!mine()) return;
      const his = new MediaStream([e.track]);
      me.sound.srcObject = his;
      void me.sound.play().catch(() => {});
      listen(me, his);
    };
    let lost = 0;
    peer.onconnectionstatechange = () => {
      window.clearTimeout(lost);
      if (!mine()) return;
      if (peer.connectionState === "failed") over(me, "The connection was lost");
      if (peer.connectionState === "disconnected") lost = window.setTimeout(() => mine() && peer.connectionState === "disconnected" && over(me, "The connection was lost"), LOST_MS);
    };
    for (const t of mic.getAudioTracks()) {
      peer.addTrack(t, mic);
      t.onended = () => mine() && over(me, "The microphone was taken away");
    }
    const events = (me.events = peer.createDataChannel("oai-events"));
    events.onmessage = ({ data }) => mine() && typeof data === "string" && heard(me, data);
    events.onclose = () => mine() && over(me);
    await peer.setLocalDescription(await peer.createOffer());
    if (peer.iceGatheringState !== "complete")
      await Promise.race([new Promise<void>((r) => (peer.onicegatheringstatechange = () => peer.iceGatheringState === "complete" && r())), new Promise((r) => setTimeout(r, GATHER_MS))]);
    if (!mine()) return;
    await near?.catch(() => {
      throw new Known("Your PC didn’t answer.");
    });
    if (!mine()) return;
    const r = await api.percy.call(peer.localDescription!.sdp).catch((e: Error) => {
      throw new Known(/can't be used/.test(e.message) ? "Update Pigeon on your PC to call Percy." : "Your PC didn’t answer.");
    });
    if (!r.ok) throw new Known(r.err);
    if (!mine()) return void s.callOn(pc, "percy:callEnd", [r.call]).catch(() => {});
    me.id = r.call;
    if (me.named.is(r.call)) return over(me);
    await peer.setRemoteDescription({ type: "answer", sdp: r.sdp });
    me.watch = window.setInterval(() => thinks(me), 5_000);
  } catch (e) {
    if (mine()) over(me, e instanceof Known ? e.message : FAILED);
  }
}

function heard(me: Going, data: string) {
  let e: { type?: string; reason?: string };
  try {
    e = JSON.parse(data);
  } catch {
    return;
  }
  if (e.type === "session.started") {
    if (useCall.getState().phase !== "calling") return;
    set({ phase: "on", since: Date.now() });
    navigator.vibrate?.(20);
    void native?.callOn({ since: Date.now() }).catch(() => {});
  } else if (e.type === "session.closed") over(me, e.reason === "content" ? "OpenAI’s safety filter ended the call" : e.reason === "expired" ? "The call reached its longest" : undefined);
}

/** His voice would go on without him if the PC that thinks for it were gone, or knew of no call. */
let gone = 0;
let missing = 0;
function thinks(me: Going) {
  const s = session()?.state;
  const off = s?.link === "open" && s.pcs.some((p) => p.device === me.pc && !p.online);
  gone = off ? gone + 1 : 0;
  if (gone >= 4 && now === me) return over(me, "Your PC went off, so Percy had to go");
  missing = s?.link === "open" && s.current === me.pc && me.named.missing ? missing + 1 : 0;
  if (missing >= 2 && now === me) over(me);
}

const stop = (mic: MediaStream | null) => mic?.getTracks().forEach((t) => ((t.onended = null), t.stop()));

/** It's over: `why`, when that isn't plain. */
function over(me: Going, why?: string) {
  if (now !== me) return;
  now = null;
  gone = missing = 0;
  window.clearInterval(me.watch);
  stop(me.mic);
  // (OpenAI is told by the line itself, and by the PC: whichever gets through first.)
  if (me.events?.readyState === "open") me.events.send(JSON.stringify({ type: "session.close", event_id: crypto.randomUUID() }));
  void session()?.callOn(me.pc, "percy:callEnd", me.id ? [me.id] : []).catch(() => {});
  me.sound.pause();
  me.sound.srcObject = null;
  void me.ears?.close().catch(() => {});
  setTimeout(() => me.peer?.close(), 500);
  void native?.callStop().catch(() => {});
  set(OFF);
  if (why) say(why);
}

export function hangUp() {
  if (!now) return;
  // (Before it came to a call: that's a no.)
  if (now.ring && !now.id) tellRang(now.pc, now.ring, "decline");
  over(now);
}
/** False: the phone is locked still, and stays with the call. */
export async function showCall(open: boolean): Promise<boolean> {
  const { phase, locked } = useCall.getState();
  if (phase === "off") return true;
  if (!open && locked && !(await native?.unlock().catch(() => null))?.ok) return false;
  if (useCall.getState().phase !== "off") set({ open });
  return true;
}

export const tellRang = (device: string, ring: string, what: string) => void session()?.pcCall(device, "rang", { ring, what }).catch(() => {});
/** Two frames on, what is drawn is on the screen. */
const shown = () => void requestAnimationFrame(() => requestAnimationFrame(() => void native?.callShown().catch(() => {})));
/** The rest of the app is back once the phone is unlocked, or once the lock screen hides it. */
const unlocked = () => {
  document.body.classList.remove("locked");
  set({ locked: false });
};
document.addEventListener("visibilitychange", () => !now && unlocked());

export function mute(muted: boolean) {
  set({ muted });
  for (const t of now?.mic?.getAudioTracks() ?? []) t.enabled = !muted && !useCall.getState().held;
}
export function speaker(on: boolean) {
  set({ speaker: on });
  void native?.callSpeaker({ on }).catch(() => {});
}

/** The circles around him move with his voice. */
function listen(me: Going, his: MediaStream) {
  try {
    const ears = (me.ears = new AudioContext());
    const a = ears.createAnalyser();
    a.fftSize = 512;
    ears.createMediaStreamSource(his).connect(a);
    const buf = new Float32Array(a.fftSize);
    me.loud = () => {
      a.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const x of buf) sum += x * x;
      return Math.min(1, Math.sqrt(sum / buf.length) * 6);
    };
  } catch {
    // (They stay still, then.)
  }
}

/** The PC says that the call is over (nobody spoke for long, or Pigeon was closed there): then it is here, too. */
api.on("percy", (p) => {
  if (now && session()?.state.current === now.pc && now.named.got(p.call?.id ?? null, p.callEnded)) over(now);
});

/** Hung up from the notification; or another app takes the sound (a real call), and gives it back. */
void native
  ?.addListener("call", ({ do: what }) => {
    if (what === "hang") return void hangUp();
    if (what === "open") return unlocked();
    if (!now) return;
    const held = what === "hold";
    set({ held });
    now.sound.muted = held;
    mute(useCall.getState().muted);
  })
  .catch(() => {});
window.addEventListener("pagehide", () => hangUp());
