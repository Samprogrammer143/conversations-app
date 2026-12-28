// What only Android can do: notifications, a fingerprint, the widget (PigeonPlugin.java). In a
// browser (development) there is none of it: every call then says so instead of failing.
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

/** Where a tapped notification or the widget goes. */
export interface Opening {
  /** The PC it came from. */
  device?: string;
  chat?: string;
  percy?: string;
  screen?: "needs" | "usage" | "new" | "percy" | "call";
  /** He called, and you picked up; `locked`: the phone still is, so only the call may show. */
  ring?: string;
  locked?: boolean;
}
export interface PigeonNative {
  /** A fingerprint, a face or the phone's own lock. `none`: this phone has no lock at all. */
  confirm(o: { title: string; sub: string }): Promise<{ ok: boolean; none?: boolean }>;
  /** May it notify, and where a push goes (null: not set up in this build). */
  notifyState(): Promise<{ allowed: boolean; asked: boolean; token: string | null; /** Its widget is on the home screen. */ widget: boolean; /** His calls may light up a dark phone. */ fullScreen: boolean }>;
  askNotify(): Promise<{ allowed: boolean }>;
  openNotifySettings(): Promise<void>;
  openRingSettings(): Promise<void>;
  /** This phone's own key for what's pushed to it (only its PCs hear it, over their own encrypted connection). */
  pushKey(): Promise<{ key: string }>;
  /** A message from a PC (`PhoneMessage`), come over the app's connection: Android shows it unless the app is on the screen. */
  take(o: { message: string }): Promise<void>;
  /** Read or answered: its notification goes; `percy`: his whole conversation. */
  clear(o: { tags?: string[]; percy?: boolean }): Promise<void>;
  /** The PC the app works through: what another one says is a notification even with the app on the screen. */
  here(o: { device: string }): Promise<void>;
  /** This phone was removed: its push address, its key and everything it was told go. */
  forget(): Promise<void>;
  /** What the widget shows. */
  widget(o: { data: string }): Promise<void>;
  /** A call begins: Android lets the microphone go on behind another app, and says so in a notification. `answers`: he called. */
  callStart(o: { answers: boolean }): Promise<void>;
  /** He picked up: the notification counts from here. */
  callOn(o: { since: number }): Promise<void>;
  /** The loudspeaker, or held to the ear (a headset, when there is one). */
  callSpeaker(o: { on: boolean }): Promise<void>;
  callStop(): Promise<void>;
  /** Picked up with the phone locked: the call's screen is up, and nothing else shows. */
  callShown(): Promise<void>;
  /** Asks for the phone's own lock; then "open" says so, too. */
  unlock(): Promise<{ ok: boolean }>;
  /** What opened the app, once. */
  opened(): Promise<Opening>;
  /** "hang": from the notification; "hold", "back": another app took the sound, and gave it back; "open": the phone was unlocked. */
  addListener(event: "call", cb: (o: { do: "hang" | "hold" | "back" | "open" }) => void): Promise<PluginListenerHandle>;
  /** What this phone says of a ring ("ringing", "answer", "decline", "busy"), for the PC that calls. */
  addListener(event: "rang", cb: (o: { device: string; ring: string; what: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: "opened", cb: (o: Opening) => void): Promise<PluginListenerHandle>;
  addListener(event: "token", cb: (o: { token: string }) => void): Promise<PluginListenerHandle>;
}
const plugin = registerPlugin<PigeonNative>("Pigeon");
export const onAndroid = Capacitor.getPlatform() === "android";
export const native: PigeonNative | null = onAndroid ? plugin : null;
